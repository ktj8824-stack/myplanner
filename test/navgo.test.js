// 12-23 실사용 점검: 출발 알람을 놓치고(회의 연장) 타임라인 '길안내 시작'으로 나가면 실제로 나간 기록이 남아
// 지하철 안에서 홈이 '지금 나가면 … 43분 늦어요'가 아니라 '이동 중 · 몇 시 도착 예정'이 되어야 함
// node test/navgo.test.js
const assert = require('assert');
const fs = require('fs');
global.window = {}; global.navigator = { onLine: true };
global.localStorage = { _: {}, getItem(k) { return this._[k] ?? null; }, setItem(k, v) { this._[k] = String(v); }, removeItem(k) { delete this._[k]; } };
global.document = { addEventListener() {}, getElementById() { return null; } };
const load = (f, name) => new Function(fs.readFileSync(__dirname + '/../js/' + f, 'utf8') + `; return ${name};`)();
global.U = load('core.js', 'U'); global.State = load('core.js', 'State');
global.Planner = require('../js/planner.js'); global.Recur = require('../js/recur.js');
global.Cloud = undefined;
const Alarm = load('alarm.js', 'Alarm');
const D = '2030-12-24';
const office = { name: '광화문 회사', lat: 37.5709, lng: 126.9768 };
const bakery = { name: '정자동 빵집', lat: 37.3670, lng: 127.1080 };
const home = { name: '집', lat: 37.3618, lng: 127.1060 };
const sub = min => ({ travelMin: min, source: 'odsay', steps: [{ type: 'subway', label: '지하철', min }] });
const work = { id: 'work', title: '광화문 출근', date: D, arriveBy: '09:00', mode: 'transit', prepMin: 50, bufferMin: 10,
  origin: home, dest: office, route: sub(66), repeat: { type: 'none', days: [] } };
const cake = { id: 'cake', title: '정자동 빵집 픽업', date: D, arriveBy: '19:30', mode: 'transit', prepMin: 0, bufferMin: 10,
  origin: office, dest: bakery, chained: { from: 'work' }, route: sub(66), repeat: { type: 'none', days: [] } };
const solo = { id: 'solo', title: '저녁 약속', date: D, arriveBy: '21:30', mode: 'transit', prepMin: 30, bufferMin: 10,
  origin: home, dest: bakery, route: sub(10), repeat: { type: 'none', days: [] } };
State.schedules = [work, cake, solo];
const realNow = Date.now;
try {
  // 출발 1시간 전에 경로만 보려고 누른 건 나간 기록이 아님
  Date.now = () => Planner.compute(cake).departAt.getTime() - 60 * 60000;
  Alarm.navGo(State.get('cake'));
  assert.ok(!(Alarm.habitAll().cake || []).length, '한참 전에 누른 건 기록 안 함');
  // 출발 알람 23분 뒤(회의 연장) 타임라인 '길안내 시작' → 나간 기록 (이어서 가는 일정)
  Date.now = () => Planner.compute(cake).departAt.getTime() + 23 * 60000;
  Alarm.navGo(State.get('cake'));
  const rec = (Alarm.habitAll().cake || [])[0];
  assert.ok(rec && rec.go === Date.now() && rec.goSrc === 'btn' && rec.day === D, JSON.stringify(rec));
  // 집에서 나가는 보통 일정도 같음
  Date.now = () => Planner.compute(solo).departAt.getTime() + 2 * 60000;
  Alarm.navGo(State.get('solo'));
  assert.ok(((Alarm.habitAll().solo || [])[0] || {}).goSrc === 'btn');
} finally { Date.now = realNow; }
console.log('✓ 타임라인 길안내 시작(출발 15분 전부터) = 나간 기록 → 홈 이동 중');
console.log('길안내 시작 출발 기록 테스트 완료');
