// 차에 타면 자동 길안내 (안드로이드 앱이 폰에 넘기는 구간): node test/carnav.test.js
const assert = require('assert');
global.U = {
  pad: n => String(n).padStart(2, '0'),
  ymd: d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
  hm: d => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
};
global.Weather = undefined;
global.Planner = require('../js/planner.js');
global.Recur = require('../js/recur.js');
const fs = require('fs');
global.Routes = new Function(fs.readFileSync(__dirname + '/../js/routes.js', 'utf8') + '; return Routes;')();
global.window = {};
global.State = { schedules: [], settings: {}, save() {} };
const AutoNav = new Function(fs.readFileSync(__dirname + '/../js/autonav.js', 'utf8') + '; return AutoNav;')();

const D = '2030-11-05';
const home = { name: '집', lat: 37.5446, lng: 126.9516 };
const cc = { name: '더헤븐CC', lat: 37.2, lng: 126.6 };
const golf = { id: 'g1', title: '라운딩', date: D, mode: 'car', prepMin: 60, bufferMin: 10, origin: home, dest: cc, arriveBy: '11:00', route: { travelMin: 42, steps: [] } };
const bus = { id: 'b1', title: '병원', date: D, mode: 'transit', prepMin: 30, bufferMin: 10, origin: home, dest: { name: '병원', lat: 37.5, lng: 127 }, arriveBy: '15:00', route: { travelMin: 30, steps: [] } };
State.schedules = [golf, bus];

// 1) 자가용 구간만, 약속 시각·장소·내비 주소가 채워짐
const at = new Date(2030, 10, 5, 9, 0);
let list = AutoNav.carDrives(at);
assert.strictEqual(list.length, 1);
const l = list[0];
assert.strictEqual(l.id, 'g1');
assert.strictEqual(U.hm(new Date(l.due)), '11:00');
assert.ok(l.dep < l.due && l.until > l.due);
assert.strictEqual(l.ask, '더헤븐CC로 출발할까요?');
assert.ok(l.tmap.startsWith('tmap://route?') && l.kakao.startsWith('kakaomap://route?') && l.web.startsWith('https://'));
assert.ok(!l.tmap.includes('startx'));   // 출발지는 넘기지 않음 → 지금 위치에서 안내
console.log('✓ 자가용 구간만 · 약속 시각 · 티맵/카카오맵 주소');

// 2) 약속 45분 뒤가 지나면 빠짐
assert.strictEqual(AutoNav.carDrives(new Date(2030, 10, 5, 11, 50)).length, 0);
console.log('✓ 지난 구간은 넘기지 않음');

// 3) 받침에 따라 로/으로
assert.strictEqual(AutoNav._ro('공덕역'), '으로');
assert.strictEqual(AutoNav._ro('서울'), '로');
assert.strictEqual(AutoNav._ro('회사'), '로');
console.log('✓ 로/으로');

// 4) 첫 자가용 일정이면 묻지 않고 켜짐 (안드로이드 앱만, 한 번만)
assert.strictEqual(AutoNav.carFirstOn(golf), false);   // 앱이 아님
global.window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android' };
assert.strictEqual(AutoNav.carFirstOn(bus), false);    // 대중교통 일정은 그대로
assert.strictEqual(State.settings.carAutoNav, undefined);
assert.strictEqual(AutoNav.carFirstOn(golf), true);
assert.strictEqual(State.settings.carAutoNav, true);
State.settings.carAutoNav = false;                      // 사용자가 끈 뒤에는 다시 켜지 않음
assert.strictEqual(AutoNav.carFirstOn(golf), false);
assert.strictEqual(AutoNav.carPayload().on, false);
assert.deepStrictEqual(AutoNav.carPayload().drives, []);
State.settings.carAutoNav = true; State.settings.navApp = 'kakaomap';
assert.strictEqual(AutoNav.carPayload().pref, 'kakaomap');
State.settings.navApp = undefined;
assert.strictEqual(AutoNav.carPayload().pref, 'choice');
global.window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios' };
assert.strictEqual(AutoNav.carPayload(), undefined);    // 아이폰은 단축어 방식 그대로
console.log('✓ 첫 자가용 일정에서 자동 켜기 · 끈 뒤 유지 · 아이폰 제외');
console.log('\n차에 타면 자동 길안내 확인 완료');
