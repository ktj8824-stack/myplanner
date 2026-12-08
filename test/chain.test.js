// 같은 날 약속 자동 연결·끼워 넣기 확인: node test/chain.test.js
const assert = require('assert');
const fs = require('fs');
global.window = {}; global.navigator = { onLine: true };
global.localStorage = { _: {}, getItem(k) { return this._[k] ?? null; }, setItem(k, v) { this._[k] = String(v); }, removeItem(k) { delete this._[k]; } };
global.document = { addEventListener() {}, getElementById() { return null; } };
const load = (f, name) => new Function(fs.readFileSync(__dirname + '/../js/' + f, 'utf8') + `; return ${name};`)();
global.U = load('core.js', 'U'); global.State = load('core.js', 'State');
global.Planner = require('../js/planner.js'); global.Recur = require('../js/recur.js');
global.Cloud = undefined;
let routeCalls = [];
// 실제 Routes(가까우면 도보로 바꾸는 routeFor 포함)에 경로 조회만 가짜로
global.Routes = Object.assign(load('routes.js', 'Routes'), { options: async (o, d, m) => { routeCalls.push([o.name, d.name, m]); return [{ travelMin: 30, source: 'odsay', steps: [{ type: 'subway', label: '지하철', min: 30 }] }]; } });
const { DayPlan } = require('../js/day.js');
const D = '2030-12-10';
const home = { name: '집', lat: 37.5446, lng: 126.9516 };
State.settings.home = home; State.settings.prepMin = 60; State.settings.alarm = { wake: true, preDepart: true, depart: true, nightBefore: true };
const P = { gangnam: { name: '강남 약속', lat: 37.4979, lng: 127.0276 }, ilsan: { name: '일산 약속', lat: 37.6584, lng: 126.7700 }, cafe: { name: '성수 카페', lat: 37.5445, lng: 127.0560 } };
const mk = (id, title, arriveBy, endBy, dest, extra = {}) => ({ id, title, date: D, arriveBy, endBy, mode: 'transit', dest, origin: { ...home }, prepMin: 60, bufferMin: 10,
  route: { travelMin: 40, source: 'odsay', steps: [{ type: 'subway', label: '지하철', min: 40 }] }, alarm: { ...State.settings.alarm }, repeat: { type: 'none', days: [] }, ...extra });

(async () => {
  // 1) 12:00~15:00 강남 → 18:00 일산 새로 등록: 출발지 자동으로 강남 약속 장소, 기상 없음
  State.schedules = [mk('a', '강남 점심', '12:00', '15:00', P.gangnam)];
  const b = mk('b', '일산 저녁', '18:00', '', P.ilsan);
  const prev = DayPlan.applyAuto(b);
  assert.ok(prev);
  assert.strictEqual(b.origin.name, '강남 약속');
  assert.strictEqual(b.chained.from, 'a');
  assert.strictEqual(b.prepMin, 0);
  assert.strictEqual(b.route, null);                         // 경로는 새로 찾아야 함
  console.log('✓ 앞 약속 장소에서 자동 출발');

  // 2) 끝나는 시간을 모르면·3시간 넘게 비면·집에서 출발을 골랐으면 그대로
  State.schedules = [mk('a', '강남 점심', '12:00', '', P.gangnam)];
  assert.strictEqual(DayPlan.applyAuto(mk('b', 'x', '18:00', '', P.ilsan)), null);
  State.schedules = [mk('a', '강남 점심', '09:00', '10:00', P.gangnam)];
  assert.strictEqual(DayPlan.applyAuto(mk('b', 'x', '18:00', '', P.ilsan)), null);
  State.schedules = [mk('a', '강남 점심', '12:00', '15:00', P.gangnam)];
  assert.strictEqual(DayPlan.applyAuto(mk('b', 'x', '18:00', '', P.ilsan, { homeFirst: true })), null);
  console.log('✓ 끝 시간 모름·오래 빔·집에서 출발 선택은 그대로');
  // 2-1) 반복 일정은 첫날 앞 약속이 있어도 자동 연결하지 않음 (매일 그 장소에서 출발로 바뀌면 안 됨)
  State.schedules = [mk('a', '치과', '08:00', '09:00', P.gangnam)];
  const rep = mk('r', '출근', '10:00', '', P.ilsan, { repeat: { type: 'weekdays', days: [] } });
  assert.strictEqual(DayPlan.applyAuto(rep), null);
  assert.strictEqual(rep.origin.name, '집');
  assert.strictEqual(rep.alarm.wake, true);
  console.log('✓ 반복 일정은 자동 연결 안 함');

  // 3) 사이에 끼워 넣기: 12~15 강남, 18 일산(강남에서 출발) 사이에 16~17 성수 카페 → 일산은 카페에서 출발로 바뀜
  const b2 = mk('b', '일산 저녁', '18:00', '', P.ilsan); DayPlan.applyAuto(b2); b2.route = { travelMin: 50, source: 'odsay', steps: [] };
  State.schedules = [mk('a', '강남 점심', '12:00', '15:00', P.gangnam), b2];
  const c = mk('c', '성수 카페', '16:00', '17:00', P.cafe);
  DayPlan.applyAuto(c);
  assert.strictEqual(c.origin.name, '강남 약속');               // 카페는 강남에서 출발
  c.route = { travelMin: 25, source: 'odsay', steps: [] };
  State.schedules.push(c);
  routeCalls = [];
  const changed = await DayPlan.rechainNext(c);
  assert.strictEqual(changed, '일산 저녁');
  const nb = State.get('b');
  assert.strictEqual(nb.origin.name, '성수 카페');
  assert.strictEqual(nb.chained.from, 'c');
  assert.deepStrictEqual(routeCalls[0], ['성수 카페', '일산 약속', 'transit']);
  console.log('✓ 끼워 넣으면 다음 약속 출발지·경로 자동 변경');

  // 4) 다음 약속이 직접 고른 다른 곳에서 출발이면 건드리지 않음
  State.schedules = [mk('a', '강남 점심', '12:00', '15:00', P.gangnam), mk('b', '일산 저녁', '18:00', '', P.ilsan, { origin: { name: '사무실', lat: 37.56, lng: 126.97 } })];
  const c2 = mk('c', '성수 카페', '16:00', '17:00', P.cafe); State.schedules.push(c2);
  assert.strictEqual(await DayPlan.rechainNext(c2), null);
  console.log('✓ 사용자가 고른 출발지는 존중');

  // 5) 이어서 가는 일정을 앞 약속보다 이르게(08:00) 바꾸면 연결이 깨진 것으로 보고, 기상 알람을 다시 켬
  State.schedules = [mk('a', '강남 오전', '10:00', '12:00', P.gangnam)];
  const nx = mk('b', '성수 카페', '13:00', '', P.cafe);
  DayPlan.applyAuto(nx); State.schedules.push(nx);
  assert.strictEqual(nx.chained.from, 'a');
  assert.strictEqual(DayPlan.chainBroken(nx), false);
  assert.strictEqual(Planner.compute(nx).chained, true);
  const moved = { ...nx, arriveBy: '08:00' };
  assert.strictEqual(DayPlan.chainBroken(moved), true);
  const pl = Planner.compute(moved);
  assert.strictEqual(pl.chained, false);                                   // 계산도 안전하게: 이어서 출발 아님
  assert.ok(pl.warnings[0].includes('앞 일정보다 먼저'));
  assert.ok(Planner.alarms(moved, pl).some(a => a.key === 'wake'));        // 기상 알람 복구
  routeCalls = [];
  const patch = await DayPlan.unchainPatch(moved);
  assert.strictEqual(patch.chained, false);
  assert.strictEqual(patch.origin.name, '집');
  assert.strictEqual(patch.prepMin, 60);
  assert.deepStrictEqual(routeCalls[0], ['집', '성수 카페', 'transit']);  // 집 기준 경로 다시
  // 반복 일정의 그 날만 푼 경우(chained:false)도 기상 알람이 울림
  const ovOcc = { ...nx, ...patch, route: patch.route };
  const pl2 = Planner.compute(ovOcc);
  assert.ok(!pl2.chained && Planner.alarms(ovOcc, pl2).some(a => +a.at === +pl2.wakeAt));   // 낮 일정이면 기상 알람 대신 준비 시작 알림
  // 앞 약속 사이(11:00)로 당겨도 깨짐
  assert.strictEqual(DayPlan.chainBroken({ ...nx, arriveBy: '11:00' }), true);
  console.log('✓ 시간을 앞 약속보다 이르게 바꾸면 연결 풀고 집에서 출발·기상 알람 복구');

  // 6) 지금 위치에서 출발: 원래 출발 시각이 지난 뒤 저장하면 실제 나선 시각 기준으로
  const due = Planner.at(D, '15:00').getTime();
  const urgent = mk('u', '급한 약속', '15:00', '', P.cafe, { startNow: true, prepMin: 0, origin: { name: '지금 위치', lat: 37.5, lng: 127 } });
  const normal = Planner.compute(urgent);
  const travel = (normal.arriveAt - normal.departAt) / 60000;
  urgent.leftAt = due - 20 * 60000;                                         // 14:40에 나섬
  const nowPlan = Planner.compute(urgent);
  assert.strictEqual(U.hm(nowPlan.departAt), '14:40');
  assert.strictEqual((nowPlan.arriveAt - nowPlan.departAt) / 60000, travel);
  const late = travel - 20;
  assert.ok(nowPlan.warnings.some(w => w.includes(`약 ${late}분 늦으니`)));
  assert.ok(nowPlan.items.find(i => i.kind === 'arrive').detail.includes(`${late}분 늦게`));
  assert.ok(nowPlan.items.every(i => i.at >= nowPlan.departAt));           // 지난 시각 줄 없음
  assert.strictEqual(U.cleanSchedule(urgent).leftAt, urgent.leftAt);       // 동기화해도 유지
  assert.ok(!U.cleanSchedule({ ...urgent, startNow: false }).leftAt);
  console.log('✓ 급한 약속은 지금 나선 시각 기준으로 화면·도착 예상');
  // 앞 일정을 지우면 '이어서 출발'하던 다음 일정은 집에서 출발로 (12/03)
  State.schedules = [mk('a', '강남 점심', '12:00', '15:00', P.gangnam), mk('b', '일산 저녁', '18:00', '', P.ilsan, { origin: { ...P.gangnam }, chained: { from: 'a' }, prepMin: 0, alarm: { ...State.settings.alarm, wake: false } }),
    mk('r', '매주 저녁', '19:00', '', P.cafe, { repeat: { type: 'weekly', days: [new Date(D).getDay()] }, overrides: { [D]: { origin: { ...P.gangnam }, chained: { from: 'a' }, prepMin: 0 } } })];
  State.remove('a');
  const orphaned = await DayPlan.fixOrphans();
  const orphB = State.get('b');
  assert.strictEqual(orphaned.length, 2);
  assert.ok(!orphB.chained);
  assert.strictEqual(orphB.origin.name, '집');
  assert.strictEqual(orphB.prepMin, 60);
  assert.strictEqual(orphB.alarm.wake, true);
  const orphOv = State.get('r').overrides[D];
  assert.ok(!orphOv.chained); assert.strictEqual(orphOv.origin.name, '집');
  assert.strictEqual(orphaned.find(x => x.id === 'b').chained.from, 'a');   // 되돌리기용 원래 값
  assert.strictEqual((await DayPlan.fixOrphans()).length, 0);             // 두 번 해도 그대로
  console.log('✓ 앞 일정을 지우면 다음 일정은 집에서 출발로');
  { // 골프 라운딩 전 식사 정보는 저장(동기화)해도 그대로 (12/03)
    const g = mk('g', '골프', '10:00', '', P.cafe, { kind: '골프', golf: { teeOff: '12:20', mealBefore: true, mealAfter: false, meetSet: false, pre: { where: 'rest', min: 90, legMin: 12, place: { name: '진미해장국', address: 'x', lat: 37.3, lng: 126.6 } } } });
    const c = U.cleanSchedule(g);
    assert.strictEqual(c.golf.pre.where, 'rest'); assert.strictEqual(c.golf.pre.min, 90); assert.strictEqual(c.golf.pre.legMin, 12); assert.strictEqual(c.golf.pre.place.name, '진미해장국');
    assert.ok(!U.cleanSchedule(mk('h', '골프', '10:00', '', P.cafe, { kind: '골프', golf: { teeOff: '12:20', mealBefore: false } })).golf.pre);
    console.log('✓ 골프 라운딩 전 식사 저장');
  }
  { // 12-04 점검 M23: 18:00 유치원 픽업(머무는 시간 안 고름 = 기본 1시간) → 18:30 저녁을 픽업 장소에서 이어서 출발
    const pick = mk('pk', '유치원 픽업', '18:00', '', P.cafe, { stayMin: 0 });
    const din = mk('dn', '가족 저녁', '18:30', '', P.gangnam, { origin: { ...P.cafe }, chained: { from: 'pk' }, prepMin: 0, route: { travelMin: 13, source: 'tmap', steps: [{ type: 'subway', label: '지하철', min: 13 }] } });
    State.schedules = [pick, din];
    let st = Planner.chainState(din);
    assert.strictEqual(st.chained, true);                                   // 기본 머무는 시간으로는 끊지 않음
    let p = Planner.compute(din);
    assert.ok(!p.warnings.some(w => /먼저 시작해서/.test(w)), p.warnings.join(' / '));
    assert.ok(p.departAt >= Planner.at(D, '18:00'), '픽업 시각보다 먼저 픽업 장소에서 출발하면 안 됨: ' + p.departAt);
    assert.ok(!Planner.alarms(din, p).some(a => a.key === 'wake' || a.key === 'prep'));   // 준비·기상 알람 없음
    // 머무는 시간을 직접 1시간으로 고르면 19:00 끝 → 18:30 과 겹친다고 알려 줌 ('먼저 시작해서'가 아니라 '겹쳐요')
    pick.stayMin = 60;
    st = Planner.chainState(din);
    assert.strictEqual(st.broken, true); assert.strictEqual(st.why, 'overlap');
    assert.ok(Planner.compute(din).warnings.some(w => /19:00에 끝나서/.test(w)));
    console.log('✓ 잠깐 들르는 앞 일정(기본 머무는 시간)에서 이어서 출발 · 직접 고른 머무는 시간이 겹치면 안내');
  }
  { // 12/05 결정: '픽업' 종류 → 기본 머무는 시간 10분, 끝(18:10)에 맞춰 이어서 출발
    const pick = mk('pk2', '유치원 픽업', '18:00', '', P.cafe, { kind: '픽업' });
    const din = mk('dn2', '가족 저녁', '18:30', '', P.gangnam, { origin: { ...P.cafe }, chained: { from: 'pk2' }, prepMin: 0, route: { travelMin: 13, source: 'tmap', steps: [{ type: 'subway', label: '지하철', min: 13 }] } });
    State.schedules = [pick, din];
    assert.strictEqual(Planner.stayMin(pick), 10);
    assert.strictEqual(Planner.endHM(pick), '18:10');
    assert.strictEqual(Planner.explicitEndHM(pick), '18:10');
    const st = Planner.chainState(din);
    assert.strictEqual(st.chained, true);
    const p = Planner.compute(din);
    assert.ok(!p.warnings.some(w => /겹쳐|먼저 시작해서/.test(w)), p.warnings.join(' / '));
    assert.ok(p.departAt >= Planner.at(D, '18:10'), '픽업이 끝나기(18:10) 전에 출발하면 안 됨: ' + p.departAt);
    // 다른 종류의 기본값(1시간)은 그대로
    assert.strictEqual(Planner.stayMin({ kind: '약속' }), 60);
    assert.strictEqual(Planner.explicitEndHM(mk('x', '점심', '12:00', '', P.cafe)), '');
    console.log('✓ 픽업 종류는 기본 10분 · 끝에 맞춰 이어서 출발');
  }
  { // 12-09 실사용 점검: 18:00 픽업 → 18:30 저녁. 픽업하러 가기도 전(17:13)에 저녁 '1시간 전 · 나갈 때 눌러서 바로 길안내'가 오면 안 됨
    const pick = mk('pk3', '어린이집 픽업', '18:00', '', P.cafe, { kind: '픽업' });
    const din = mk('dn3', '가족 저녁', '18:30', '', P.gangnam, { origin: { ...P.cafe }, chained: { from: 'pk3' }, prepMin: 0, route: { travelMin: 7, source: 'tmap', steps: [{ type: 'walk', label: '도보', min: 7 }] } });
    State.schedules = [pick, din];
    const plan = Planner.compute(din);
    assert.strictEqual(plan.chained, true);
    const al = Planner.alarms(din, plan);
    const prevAt = Planner.at(D, '18:00').getTime();
    assert.ok(al.some(a => a.key === 'depart'), '출발 알람은 그대로');
    assert.ok(!al.some(a => (a.key === 'next' || a.key === 'pre') && a.at.getTime() < prevAt), '앞 일정(18:00) 전에 울리는 1시간·30분 전 알림: ' + al.map(a => a.key + ' ' + U.hm(a.at)).join(', '));
    // 앞 일정이 길어 그 사이에 오는 알림(12:00 점심 → 18:00 일산, 1시간 전 16:xx)은 그대로
    const a1 = mk('lu', '강남 점심', '12:00', '15:00', P.gangnam);
    const b1 = mk('ev', '일산 저녁', '18:00', '', P.ilsan, { origin: { ...P.gangnam }, chained: { from: 'lu' }, prepMin: 0 });
    State.schedules = [a1, b1];
    const al1 = Planner.alarms(b1, Planner.compute(b1));
    assert.ok(al1.some(a => a.key === 'next') && al1.some(a => a.key === 'pre'), al1.map(a => a.key).join(','));
    console.log('✓ 이어서 가는 일정: 앞 일정 장소에 닿기 전에는 1시간·30분 전 알림을 보내지 않음');
  }
  console.log('약속 자동 연결 테스트 완료');
})().catch(e => { console.error(e); process.exit(1); });
