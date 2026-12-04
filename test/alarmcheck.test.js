// 알람 점검 판단 확인: node test/alarmcheck.test.js
const assert = require('assert');
global.window = {}; global.document = { addEventListener() {} };
const src = require('fs').readFileSync(__dirname + '/../js/alarm.js', 'utf8');
const Alarm = new Function(src + '; return Alarm;')();
const good = { exact: true, fullScreen: true, notifications: true, battery: true, alarmChannel: true, alarmVolume: 5 };
assert.deepStrictEqual(Alarm.problems('granted', good), []);
assert.deepStrictEqual(Alarm.problems('denied', null), ['notifications']);
assert.deepStrictEqual(Alarm.problems('unsupported', null), []);
const p = Alarm.problems('granted', { ...good, alarmChannel: false, battery: false, alarmVolume: 0 });
assert.deepStrictEqual(p, ['alarmChannel', 'battery', 'volume']);
assert.ok(p.some(k => Alarm.CRITICAL.includes(k)));                 // 알람 알림이 꺼짐 → 홈 경고
assert.ok(!['battery', 'volume'].some(k => Alarm.CRITICAL.includes(k))); // 배터리·소리는 설정에서만
// 예전 앱(새 항목 없음)도 문제로 잡지 않음
assert.deepStrictEqual(Alarm.problems('granted', { exact: true, fullScreen: true, notifications: true }), []);
console.log('✓ 알람 점검 항목 · 홈 경고 기준');
console.log('알람 점검 테스트 완료');
// 준비 시간 제안: 5번 이상 기록, 지금과 10분 이상 차이 날 때만
{
  const T = 1794380000000, rec = m => ({ up: T, go: T + m * 60000 });
  assert.strictEqual(Alarm.prepSuggest([rec(80), rec(82), rec(78), rec(81)], 60), null);          // 4번 → 아직
  assert.strictEqual(Alarm.prepSuggest([rec(40), rec(42), rec(38), rec(41), rec(39)], 60), null);              // 줄이자는 제안은 안 함 (늦게 일어난 날일 수 있음)
  assert.deepStrictEqual(Alarm.prepSuggest([rec(75), rec(72), rec(78), rec(74), rec(76)], 60), { min: 75, n: 5 }); // 더 걸리면 늘리기 제안
  assert.strictEqual(Alarm.prepSuggest([rec(55), rec(57), rec(53), rec(56), rec(54)], 60), null); // 차이 작음
  assert.strictEqual(Alarm.prepSuggest([rec(40), rec(2), rec(400), { up: T }, rec(41)], 60), null); // 이상한 값·짝 없는 기록은 뺌
  console.log('✓ 준비 시간 제안 기준');
}
// 실제로 나간 시각(지금 출발·차 자동 길안내) 기록이 5번이면 그것만 쓰고, 줄이는 제안도 함
{
  const T = 1794380000000, real = m => ({ up: T, go: T + m * 60000, goSrc: 'btn' }), est = m => ({ up: T, go: T + m * 60000 });
  assert.deepStrictEqual(Alarm.prepSuggest([real(40), real(42), real(38), real(41), real(39)], 60), { min: 40, n: 5, real: true });
  assert.strictEqual(Alarm.prepSuggest([real(40), real(42), est(38), est(41), est(39)], 60), null); // 실제 기록 2번뿐 → 추정치는 줄이기 제안 안 함
  assert.strictEqual(Alarm.prepSuggest([real(58), real(62), real(60), real(57), real(61)], 60), null);
  console.log('✓ 준비 시간 제안: 실제로 나간 시각 기준');
}
// 도착하면 알림 끄기 (12/04): 구역 만들기 · 안에 있는지
{
  global.U = { hm: d => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` };
  const Planner = require('../js/planner.js');
  const home = { name: '집', lat: 37.5000, lng: 127.0300 }, club = { name: '레이크골프장', lat: 37.3000, lng: 127.3000 };
  const plan = { departAt: new Date('2030-03-04T05:00:00'), arriveAt: new Date('2030-03-04T06:20:00'), items: [] };
  const golf = { title: '라운딩', kind: '골프', golf: { teeOff: '07:00' }, mode: 'car', origin: home, dest: club };
  const z = Planner.arriveZone(golf, plan);
  assert.ok(z && z.r === 1000, '골프장은 넓게 1km');
  assert.strictEqual(z.from, plan.departAt.getTime() - 90 * 60000);
  const at = new Date('2030-03-04T04:40:00').getTime();
  assert.ok(Planner.inZone(z, { lat: 37.3030, lng: 127.3020, acc: 30 }, at));          // 주차장(약 400m)
  assert.ok(!Planner.inZone(z, { lat: 37.3030, lng: 127.3020, acc: 1500 }, at));       // 위치가 부정확 → 울림
  assert.ok(!Planner.inZone(z, { lat: home.lat, lng: home.lng, acc: 10 }, at));       // 집 → 울림
  assert.ok(!Planner.inZone(z, { lat: 37.3, lng: 127.3, acc: 10 }, new Date('2030-03-03T21:00:00').getTime())); // 전날 밤엔 상관없음
  // 집 바로 옆(1km 안) 목적지는 '도착'으로 착각할 수 있어 끔
  assert.strictEqual(Planner.arriveZone({ ...golf, kind: '', golf: null, dest: { lat: 37.5050, lng: 127.0320 } }, plan), null);
  // 출발지 좌표 없으면 끔
  assert.strictEqual(Planner.arriveZone({ ...golf, origin: { name: '집' } }, plan), null);
  // 일반 일정은 반경 600m까지
  const z2 = Planner.arriveZone({ ...golf, kind: '병원', golf: null }, plan);
  assert.strictEqual(z2.r, 600);
  console.log('✓ 도착하면 알림 끄기 구역');
}
