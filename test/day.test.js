// 하루 동선 확인: node test/day.test.js
const assert = require('assert');
global.U = { hm: d => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` };
global.Weather = undefined;
const Planner = require('../js/planner.js'); global.Planner = Planner;
const { DayPlan } = require('../js/day.js');
const D = '2030-11-05';
const home = { name: '집', lat: 37.5446, lng: 126.9516 };
const hosp = { name: '서울아산병원', lat: 37.5266, lng: 127.1081 };
const office = { name: '회사', lat: 37.4979, lng: 127.0276 };
const mk = (o) => ({ date: D, mode: 'transit', prepMin: 60, bufferMin: 10, origin: home, route: { travelMin: 50, steps: [] }, ...o });
const E = s => ({ s, plan: Planner.compute(s) });

// 1) 병원 10:00~11:30 → 회사 14:00 (집에서 출발로 되어 있음)
const a = mk({ title: '병원', arriveBy: '10:00', endBy: '11:30', dest: hosp });
const b = mk({ title: '회사', arriveBy: '14:00', dest: office, route: { travelMin: 30, steps: [] } });
let l = DayPlan.build([E(b), E(a)]);
assert.strictEqual(l[0].s.title, '병원');
assert.strictEqual(l[1].knownEnd, true);
assert.strictEqual(l[1].gapMin, 105);          // 14:00 - 10분 여유 - 5분 대기 - 30분 이동 = 13:15 출발, 11:30부터 1시간 45분
assert.strictEqual(l[1].conflict, false);
assert.strictEqual(l[1].canChain, true);       // 병원에서 바로 갈 수 있음
console.log('✓ 순서 정렬 · 끝나는 시간 기준 여유 · 이어서 출발 제안');

// 2) 이어서 출발로 바꾸면: 기상 없이 출발부터, 제안 사라짐
const b2 = { ...b, origin: hosp, chained: { from: 'a' }, prepMin: 0, route: { travelMin: 40, steps: [] } };
const p2 = Planner.compute(b2);
assert.strictEqual(p2.wakeAt.getTime(), p2.departAt.getTime());
assert.ok(!p2.items.find(i => i.kind === 'wake'));
assert.ok(p2.items.find(i => i.kind === 'depart').title.includes('이어서'));
assert.ok(!p2.warnings.find(w => w.includes('기상')));
l = DayPlan.build([E(a), E(b2)]);
assert.strictEqual(l[1].canChain, false);
console.log('✓ 이어서 출발: 기상 없음, 제안 없음');

// 3) 겹침: 앞 일정이 끝나기 전에 출발해야 함 / 끝나는 시간 없으면 시작 기준
const c = mk({ title: '점심', arriveBy: '12:00', dest: office, route: { travelMin: 40, steps: [] } });
l = DayPlan.build([E(a), E(c)]);
assert.strictEqual(l[1].conflict, true);       // 11:05 출발 < 11:30 끝
const a3 = { ...a, endBy: '' };
l = DayPlan.build([E(a3), E(c)]);
assert.strictEqual(l[1].knownEnd, true);        // 12/03: 끝나는 시간이 없으면 머무는 시간 기본 1시간 → 11:00 끝
assert.strictEqual(l[1].conflict, false);
assert.strictEqual(l[1].gapMin, 5);            // 11:00 끝부터 11:05 출발
l = DayPlan.build([E({ ...a3, stayMin: 90 }), E(c)]);   // 머무는 시간을 1시간 30분으로 고르면 11:30 끝 → 겹침
assert.strictEqual(l[1].conflict, true);
// 12-04 점검 M23: 머무는 시간을 안 고르면(기본 1시간) 짧게 들르는 일정으로 보고 겹침이라 하지 않음 (10:00 시작 → 10:30 출발)
const c2 = mk({ title: '점심', arriveBy: '11:00', dest: office, route: { travelMin: 20, steps: [] } });
l = DayPlan.build([E(a3), E(c2)]);
assert.strictEqual(l[1].conflict, false);
l = DayPlan.build([E({ ...a3, stayMin: 60 }), E(c2)]);   // 직접 1시간을 고르면 겹침
assert.strictEqual(l[1].conflict, true);
console.log('✓ 겹침 감지 · 끝나는 시간 대신 머무는 시간');

// 4) 끝나는 시간이 일정 타임라인에 들어감, 자정 넘김
const night = mk({ title: '야간', arriveBy: '22:00', endBy: '01:00', dest: hosp });
const pn = Planner.compute(night);
const end = pn.items.find(i => i.kind === 'end');
assert.ok(end && end.at.getDate() === 6 && end.at.getHours() === 1);
console.log('✓ 끝나는 시간 표시 (자정 넘김)');

// 12/03 집에 들렀다 가요: 앞 일정(끝 모르면 1시간) → 집 → 다음 일정, 늦는지 계산
{
  const golf = { name: '더헤븐CC', lat: 37.2, lng: 126.6 };
  const prevS = mk({ id: 'h', title: '한의원', arriveBy: '09:15', dest: hosp, mode: 'car' });
  const mkG = leg => mk({ id: 'g', title: '골프', arriveBy: '11:40', dest: golf, mode: 'car', origin: home, homeFirst: true, prepMin: 0, route: { travelMin: 50, steps: [] }, homeLeg: { route: { travelMin: leg, steps: [] }, from: hosp } });
  const L = s => DayPlan.build([E(prevS), E(s)])[1];
  // 출발(집) = 11:40 - 10 여유 - 10 주차 - 50 = 10:30. 한의원 10:15에 나와 30분 → 10:45 집 → 15분 늦게 나감 → 11:45 도착 = 5분 늦음 (여유 10분은 먹고)
  let d = DayPlan.homeDetour(L(mkG(30)), home);
  assert.strictEqual(U.hm(d.leaveAt), '10:15'); assert.strictEqual(d.assumed, false);   // 머무는 시간 기본 1시간
  assert.strictEqual(U.hm(d.homeAt), '10:45'); assert.strictEqual(d.slack, -15); assert.strictEqual(d.lateMin, 5);
  // 집까지 60분이면 11:15 집 → 45분 늦게 나감 → 12:15 도착 = 35분 늦음
  d = DayPlan.homeDetour(L(mkG(60)), home);
  assert.strictEqual(d.lateMin, 35); assert.strictEqual(U.hm(d.arriveAt), '12:15');
  // 집까지 25분이면 10분 늦게 나감 → 11:40 딱 도착: 늦지 않지만 여유 없음
  d = DayPlan.homeDetour(L(mkG(25)), home); assert.strictEqual(d.slack, -10); assert.strictEqual(d.lateMin, 0);
  // 집까지 10분이면 10:25 집 → 5분 머물고 출발
  d = DayPlan.homeDetour(L(mkG(10)), home);
  assert.strictEqual(d.slack, 5); assert.strictEqual(d.lateMin, 0);
  // 길을 아직 못 찾음
  assert.strictEqual(DayPlan.homeDetour(L({ ...mkG(10), homeLeg: null }), home).pending, true);
  console.log('✓ 집에 들렀다 가요 · 늦는지 계산');
}

// 12/03 하루 동선 자동 연결: 두 번째 일정부터 앞 일정 장소에서 출발, 그 시간 기준 경로로 출발 시각
(async () => {
  const golf = { name: '더헤븐CC', lat: 37.2, lng: 126.6 };
  const store = [
    mk({ id: 'h', title: '한의원', arriveBy: '09:15', dest: hosp, mode: 'car' }),
    mk({ id: 'g', title: '골프', arriveBy: '11:40', dest: golf, mode: 'car', route: { travelMin: 70, steps: [] } }),
    mk({ id: 'x', title: '집에 들렀다', arriveBy: '20:00', dest: office, homeFirst: true })];
  global.Recur = { isRepeating: () => false, occursOn: () => true };
  global.State = { byDate: () => store.slice(), get: id => store.find(s => s.id === id), upsert: s => { const i = store.findIndex(o => o.id === s.id); store[i] = s; } };
  const asked = [];
  global.Routes = { routeFor: async (s, from, to, at) => { asked.push([from.name, U.hm(at)]); return { route: { travelMin: 58, steps: [] }, mode: s.mode }; } };
  const ch = await DayPlan.autoChainDay(D);
  assert.deepStrictEqual(ch, ['골프']);
  assert.deepStrictEqual(asked, [['서울아산병원', '11:40']]);   // 앞 일정 장소에서, 그 약속 시각 기준
  const g = store.find(s => s.id === 'g');
  assert.strictEqual(g.origin.name, '서울아산병원');
  assert.deepStrictEqual(g.chained, { from: 'h' });
  assert.strictEqual(g.prepMin, 0);
  const pg = Planner.compute(g);
  assert.strictEqual(U.hm(pg.departAt), '10:22');               // 11:40 - 10분 여유 - 주차 10분 - 58분
  assert.ok(!pg.items.find(i => i.kind === 'wake'));
  assert.strictEqual(store.find(s => s.id === 'x').origin.name, '집');   // '집에 들렀다 가요'는 그대로
  assert.deepStrictEqual(await DayPlan.autoChainDay(D), []);        // 이미 맞으면 다시 안 바꿈
  // 경로를 못 찾으면 그대로 둠
  store.push(mk({ id: 'y', title: '저녁', arriveBy: '15:00', dest: office }));
  global.Routes = { routeFor: async () => null };
  assert.deepStrictEqual(await DayPlan.autoChainDay(D), []);
  assert.strictEqual(store.find(s => s.id === 'y').origin.name, '집');
  console.log('✓ 하루 동선 자동 연결 (앞 일정 장소에서 출발 · 그 시간 기준 경로)');
})().catch(e => { console.error(e); process.exit(1); });
console.log('\n하루 동선 확인 완료');

// 12/03 머무는 시간 · 골프 티오프
{
  const base = mk({ title: 'x', arriveBy: '10:00', dest: hosp });
  assert.strictEqual(Planner.endHM(base), '11:00');                                  // 기본 1시간
  assert.strictEqual(Planner.endHM({ ...base, kind: '모임' }), '12:00');             // 모임 2시간
  assert.strictEqual(Planner.endHM({ ...base, kind: '출근' }), '19:00');             // 출근 9시간
  assert.strictEqual(Planner.endHM({ ...base, kind: '모임', stayMin: 30 }), '10:30'); // 고른 값이 먼저
  assert.strictEqual(Planner.endHM({ ...base, endBy: '13:15' }), '13:15');           // 끝나는 시간을 넣었으면 그것
  const g = { teeOff: '12:20', mealBefore: false, mealAfter: false };
  assert.strictEqual(Planner.golfMeet(g), '11:20');
  assert.strictEqual(Planner.golfMeet({ ...g, mealBefore: true }), '10:20');
  const golfS = { ...base, kind: '골프', arriveBy: '11:20', golf: g };
  assert.strictEqual(Planner.endHM(golfS), '17:20');                                  // 티오프 + 5시간
  assert.strictEqual(Planner.endHM({ ...golfS, golf: { ...g, mealAfter: true } }), '18:20');
  const it = Planner.compute(golfS).items.map(i => i.title);
  assert.ok(it.includes('티오프') && it.includes('라운딩 끝'));
  console.log('✓ 머무는 시간 · 골프 티오프 기준');
}
