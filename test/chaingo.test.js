// 12-16 실사용 점검: 이어서 가는 일정(회사에서 바로 저녁 약속)에서 '지금 출발'을 누르면 실제로 나간 기록이 남아야
// 홈 카드가 '지금 나가면 … 8분 늦어요' 대신 '이동 중'으로 바뀜
// node test/chaingo.test.js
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
const D = '2030-12-11'; // 수요일
const office = { name: '광화문 회사', lat: 37.5711, lng: 126.9790 };
const bbq = { name: '익선동 고깃집', lat: 37.5740, lng: 126.9895 };
const home = { name: '집', lat: 37.6570, lng: 127.0690 };
const sub = min => ({ travelMin: min, source: 'odsay', steps: [{ type: 'subway', label: '지하철', min }] });
const work = { id: 'work', title: '출근', date: D, arriveBy: '09:00', endBy: '18:00', mode: 'transit', prepMin: 50, bufferMin: 10,
  origin: home, dest: office, route: sub(50), repeat: { type: 'none', days: [] } };
const dinner = { id: 'dinner', title: '송년회', date: D, arriveBy: '19:00', mode: 'transit', prepMin: 0, bufferMin: 10,
  origin: office, dest: bbq, chained: { from: 'work' }, route: sub(19), repeat: { type: 'none', days: [] } };
State.schedules = [work, dinner];
const plan = Planner.compute(dinner);
assert.strictEqual(plan.chained, true);
const realNow = Date.now;
Date.now = () => plan.departAt.getTime() + 60000;   // 출발 알람 1분 뒤
try {
  // 알람을 그냥 끈 것(src 없음)은 이어서 가는 일정에서 기록하지 않음 (예전과 같음)
  Alarm.habitMark('dinner', 'go');
  assert.ok(!(Alarm.habitAll().dinner || []).length, '알람만 끈 건 기록 안 함');
  // '지금 출발 · 길안내' 버튼 → 실제로 나간 기록
  Alarm.habitMark('dinner', 'go', 'btn');
  const rec = (Alarm.habitAll().dinner || [])[0];
  assert.ok(rec && rec.go && rec.goSrc === 'btn' && rec.day === D, JSON.stringify(rec));
  // 기상 기록은 없으니 준비 시간 제안에는 쓰이지 않음
  assert.strictEqual(Alarm.prepSuggest(Alarm.habitAll().dinner, 0), null);
  // 이어서 가는 일정의 '일어났어요'는 여전히 기록 안 함
  Alarm.habitMark('dinner', 'up');
  assert.ok(!Alarm.habitAll().dinner[0].up);
} finally { Date.now = realNow; }
console.log('✓ 이어서 가는 일정도 지금 출발을 누르면 나간 기록 → 홈이 이동 중으로');
console.log('이어서 출발 기록 테스트 완료');
