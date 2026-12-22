// 12-16 실사용 점검 고침 확인: node test/fix1216.test.js
// 1) 저녁 약속이 남았으면 홈 맨 위 '집으로' 카드 숨김  2) 한 번에 짜기 경고 숫자를 하루 동선과 같게
const assert = require('assert');
const fs = require('fs');
global.window = {}; global.navigator = { onLine: true, userAgent: 'x' };
global.localStorage = { _: {}, getItem(k) { return this._[k] ?? null; }, setItem(k, v) { this._[k] = String(v); }, removeItem(k) { delete this._[k]; } };
global.document = { addEventListener() {}, getElementById() { return null; }, querySelectorAll() { return []; } };
global.location = { protocol: 'https:', hostname: 'x', search: '', href: 'https://x/' };
const load = (f, name) => new Function(fs.readFileSync(__dirname + '/../js/' + f, 'utf8') + `; return ${name};`)();
global.U = load('core.js', 'U'); global.State = load('core.js', 'State');
global.Planner = require('../js/planner.js'); global.Recur = require('../js/recur.js');
global.Icons = { svg: () => '' }; global.Cloud = undefined;
const AutoNav = load('autonav.js', 'AutoNav');
const D = U.today();
const office = { name: '회사', lat: 37.5711, lng: 126.9790 }, bbq = { name: '고깃집', lat: 37.5740, lng: 126.9895 };
State.settings.home = { name: '집', lat: 37.657, lng: 127.069 };
State.settings.homeWin = { on: true, from: '00:00', to: '23:59' };
const dinner = { id: 'dn', title: '송년회', date: D, arriveBy: '23:58', mode: 'transit', prepMin: 0, bufferMin: 10, origin: office, dest: bbq,
  route: { travelMin: 19, steps: [] }, repeat: { type: 'none', days: [] } };
State.schedules = [dinner];
const at = hm => Planner.at(D, hm);
assert.strictEqual(AutoNav.pendingToday(at('00:01')), true, '저녁 약속이 남음');
assert.strictEqual(AutoNav.pendingToday(at('23:59')), false, '다 지남');
State.schedules = [];
assert.strictEqual(AutoNav.pendingToday(at('12:00')), false, '일정 없음');
console.log('✓ 오늘 남은 일정이 있으면 집으로 카드를 숨김');

// 2) 한 번에 짜기: 여유 10분 포함 22분 모자람 → 첫 줄 '12:42 도착 · 12분 늦어요'
global.Register = { durShort: v => v + '분' };
global.MultiPlan = { hm: m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` };
const MultiPlanView = load('multiplan.js', 'MultiPlanView');
State.settings.bufferMin = 10;
MultiPlanView.st = { date: D, mode: 'car', origin: State.settings.home, stops: [{ place: { name: '홈플러스' } }, { place: { name: '시댁' } }] };
const r = { routes: [{ travelMin: 9, source: 'tmap' }, { travelMin: 32, source: 'tmap' }], wake: 8 * 60 + 32, leaveHome: 9 * 60 + 32, warns: [],
  rows: [{ start: 660, end: 720, stay: 60, gap: 29, slack: 0 }, { start: 750, end: 810, stay: 60, gap: 52, slack: -22, late: 22, fixed: true }] };
const html = MultiPlanView.resultHtml(r);
assert.ok(html.includes('이대로면 12:42 도착') && html.includes('12분 늦어요'), html.match(/mp-warn[^<]*<[^]*?<\/li>/)?.[0]);
assert.ok(html.includes('22분 모자라요'));
console.log('✓ 한 번에 짜기 경고: 하루 동선과 같은 늦음 숫자');
console.log('12-16 점검 고침 테스트 완료');
