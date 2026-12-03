// 역산 엔진 확인: node test/planner.test.js
global.U = { hm: d => `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}` };
const Planner = require('../js/planner.js');
const assert = require('assert');
const hm = U.hm;

// 1) 버스·지하철: 09:00 도착, 이동 52분(+대기 5), 여유 10, 준비 60
let s = { title: '미팅', date: '2030-03-04', arriveBy: '09:00', mode: 'transit', prepMin: 60, bufferMin: 10,
  origin: { name: '집' }, dest: { name: '강남역' },
  route: { travelMin: 52, source: 'odsay', steps: [
    { type: 'walk', label: '도보', min: 7 }, { type: 'bus', label: '7714번 버스', from: 'A', to: 'B', min: 20, stops: 9 },
    { type: 'subway', label: '2호선', from: 'B', to: '강남', min: 20 }, { type: 'walk', label: '도보', min: 5 }] } };
let p = Planner.compute(s);
assert.strictEqual(hm(p.departAt), '07:42');   // 09:00 - 10 - 52 - 5 - 출근길 보정 11 (버스 20→26, 걷기 7→10, 5→7)
assert.strictEqual(hm(p.wakeAt), '06:42');
assert.strictEqual(hm(p.arriveAt), '08:50');
assert.strictEqual(p.items[0].kind, 'wake');
assert.strictEqual(p.items[1].kind, 'depart');
console.log('✓ 대중교통', hm(p.wakeAt), hm(p.departAt), hm(p.arriveAt));

// 2) 자가용: 주차 10분은 도착 직전
s = { ...s, mode: 'car', route: { travelMin: 40, source: 'tmap', steps: [{ type: 'car', label: '자가용', min: 40 }] } };
p = Planner.compute(s);
assert.strictEqual(hm(p.departAt), '08:00');   // 09:00 - 10 - 40 - 10
console.log('✓ 자가용', hm(p.wakeAt), hm(p.departAt));

// 3) 기차: KTX 08:00 출발, 역까지 택시 25분(+호출 10), 승강장 여유 15, 여유 10, 준비 45
s = { title: '부산 출장', date: '2030-03-04', arriveBy: '', mode: 'train', prepMin: 45, bufferMin: 10,
  origin: { name: '집' }, dest: null,
  trip: { number: 'KTX 101', departStation: { name: '서울역' }, departTime: '08:00', arriveStation: { name: '부산역' }, arriveTime: '10:40', accessMode: 'taxi' },
  accessRoute: { travelMin: 25, source: 'tmap', steps: [{ type: 'taxi', label: '택시', min: 25 }] } };
p = Planner.compute(s);
assert.strictEqual(hm(p.departAt), '07:00');   // 08:00 - 15 - 10 - 25 - 10
assert.strictEqual(hm(p.wakeAt), '06:15');
assert.strictEqual(hm(p.arriveAt), '10:40');
assert.strictEqual(hm(p.stationAt), '07:35'); // 출발역 도착 (출발 알람 화면 '지금 나가면 …쯤 역에 도착')
console.log('✓ 기차', hm(p.wakeAt), hm(p.departAt), hm(p.arriveAt));

// 4) 국제선: 수속 150분
s = { ...s, mode: 'flight', trip: { ...s.trip, departTime: '10:00', arriveTime: '13:00', international: true, accessMode: 'transit' },
  accessRoute: { travelMin: 70, source: 'odsay', steps: [{ type: 'subway', label: '공항철도', min: 70 }] } };
p = Planner.compute(s);
assert.strictEqual(hm(p.departAt), '06:05');   // 10:00 - 150 - 10 - 70 - 5
console.log('✓ 국제선', hm(p.wakeAt), hm(p.departAt));

// 5) 늦는 기차 경고
s = { ...s, mode: 'train', arriveBy: '10:00', trip: { ...s.trip, departTime: '08:00', arriveTime: '10:40' } };
p = Planner.compute(s);
assert.ok(p.warnings.some(w => w.includes('늦게')));
console.log('✓ 지각 경고');

// 6) 알람: 기상·출발 알람 포함
const al = Planner.alarms({ ...s, date: '2099-01-02' }, Planner.compute({ ...s, date: '2099-01-02' }));
// 준비 45분: '출발 1시간 전'(06:00)은 기상(06:15)보다 먼저라 빠짐 (11-25 점검, test/wakeorder.test.js)
assert.deepStrictEqual(al.map(a => a.key), ['night', 'wake', 'pre', 'depart']);
console.log('✓ 알람', al.map(a => `${a.key} ${hm(a.at)}`).join(', '));
{ // 골프 라운딩 전 식사: 클럽하우스 / 다른 식당 (12/03)
  const g = { teeOff: '12:20', mealBefore: true, mealAfter: false };
  assert.strictEqual(Planner.golfMeet(g), '10:20');                                   // 티오프 1시간 전 + 식사 60분
  const gr = { ...g, pre: { where: 'rest', min: 60, legMin: 12, place: { name: '진미해장국', lat: 37.3, lng: 126.6 } } };
  assert.strictEqual(Planner.golfMeet(gr), '10:08');                                  // + 식당 → 골프장 12분
  assert.strictEqual(Planner.golfMeet({ ...g, pre: { where: 'rest', min: 40 } }), '10:40'); // 식당을 아직 안 골랐으면 클럽하우스처럼
  const course = { name: '더헤븐CC', lat: 37.25, lng: 126.6 };
  const gs = { id: 'g', title: '골프', kind: '골프', date: '2099-01-03', arriveBy: '10:00', mode: 'car', dest: course, origin: { name: '집', lat: 37.5, lng: 127 }, prepMin: 60, bufferMin: 10,
    route: { travelMin: 50, source: 'tmap', steps: [{ type: 'car', label: '자가용', min: 50 }] }, golf: gr, alarm: {}, repeat: { type: 'none', days: [] } };
  assert.strictEqual(Planner.goTo(gs).name, '진미해장국');
  const pl = Planner.compute(gs), t = pl.items.map(i => `${hm(i.at)} ${i.title}`);
  assert.ok(t.includes('09:50 진미해장국 도착'), t.join(' / '));
  assert.ok(t.includes('10:00 진미해장국에서 식사'));
  assert.ok(t.includes('11:00 골프장으로 출발'));
  assert.ok(t.includes('11:12 더헤븐CC 도착'));
  assert.ok(t.includes('12:20 티오프'));
  assert.strictEqual(Planner.goTo({ ...gs, golf: { ...gr, mealBefore: false } }).name, '더헤븐CC');
  const late = Planner.compute({ ...gs, arriveBy: '11:30' });
  assert.ok(late.warnings.some(w => w.includes('티오프보다')));
  console.log('✓ 골프 라운딩 전 식사 (클럽하우스·다른 식당)');
  // 라운딩 후 식사: 클럽하우스면 라운딩 끝(17:20)부터, 다른 식당이면 + 이동, 직접 고른 시각이면 그 시각
  const ga = { teeOff: '12:20', mealBefore: false, mealAfter: true };
  assert.strictEqual(Planner.endHM({ ...gs, golf: ga }), '18:20');
  const gp = { ...ga, post: { where: 'rest', min: 90, legMin: 15, place: { name: '대부도 칼국수', lat: 37.24, lng: 126.58 } } };
  assert.strictEqual(Planner.golfPost(gp).start, '17:35');
  assert.strictEqual(Planner.endHM({ ...gs, golf: gp }), '19:05');
  assert.strictEqual(Planner.endPlace({ ...gs, golf: gp }).name, '대부도 칼국수');
  assert.strictEqual(Planner.endPlace({ ...gs, golf: ga }).name, '더헤븐CC');
  const t2 = Planner.compute({ ...gs, golf: { ...gp, post: { ...gp.post, start: '18:30' } } }).items.map(i => `${hm(i.at)} ${i.title}`);
  assert.ok(t2.includes('17:20 라운딩 끝') && t2.includes('18:15 식당으로 출발') && t2.includes('18:30 대부도 칼국수에서 식사') && t2.includes('20:00 식사 끝'), t2.join(' / '));
  assert.ok(Planner.compute({ ...gs, golf: { ...gp, post: { ...gp.post, start: '17:00' } } }).warnings.some(w => w.includes('빠듯')));
  console.log('✓ 골프 라운딩 후 식사 (클럽하우스·다른 식당)');
}
console.log('\n모든 계산 확인 완료');
