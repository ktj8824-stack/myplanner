// 하루 일정 한 번에 짜기 — 시간 계산: node test/multiplan.test.js
const assert = require('assert');
global.window = {};
const { MultiPlan } = require('../js/multiplan.js');
const H = m => MultiPlan.hm(m), M = s => MultiPlan.toMin(s);

// 1) 말씀하신 예: ① 1시간 → ② 14:00 약속 2시간 → ③ 시간 없음(1시간)
//    간격(이동+여유): 집→① 40, ①→② 50, ②→③ 35 · 준비 60
let r = MultiPlan.solve([{ fixed: '', stay: 60 }, { fixed: '14:00', stay: 120 }, { fixed: '', stay: 60 }], [40, 50, 35], { prepMin: 60 });
assert.ok(r.ok);
assert.deepStrictEqual(r.rows.map(x => H(x.start)), ['12:10', '14:00', '16:35']);   // ①은 14:00-50-60 = 12:10, ③은 16:00+35
assert.strictEqual(H(r.rows[0].end), '13:10');
assert.strictEqual(H(r.leaveHome), '11:30');
assert.strictEqual(H(r.wake), '10:30');
assert.strictEqual(H(r.rows[2].leave), '16:00');   // ② 끝나자마자 출발
console.log('✓ 약속 기준 앞은 거꾸로 · 뒤는 앞으로');

// 2) 약속 시간이 하나도 없으면 첫 장소 도착 시각부터
r = MultiPlan.solve([{ fixed: '', stay: 30 }, { fixed: '', stay: 90 }], [20, 25], { firstStart: '09:00', prepMin: 30 });
assert.deepStrictEqual(r.rows.map(x => H(x.start)), ['09:00', '09:55']);
assert.strictEqual(H(r.leaveHome), '08:40');
console.log('✓ 약속이 없으면 첫 도착 시각 기준');

// 3) 둘 다 비면 그 장소에 오류
r = MultiPlan.solve([{ fixed: '', stay: null }, { fixed: '15:00', stay: 60 }], [30, 30]);
assert.ok(!r.ok);
assert.deepStrictEqual(r.errors.map(e => e.i), [0]);
console.log('✓ 약속 시간·머무는 시간 둘 다 없으면 오류');

// 4) 약속 시간만 있고 머무는 시간 없으면 기본값(autoStay)으로 잡고 표시
r = MultiPlan.solve([{ fixed: '10:00', stay: null, autoStay: 120 }, { fixed: '', stay: 30 }], [30, 20]);
assert.ok(r.ok && r.rows[0].assumed && r.rows[0].stay === 120);
assert.strictEqual(H(r.rows[1].start), '12:20');
console.log('✓ 머무는 시간 안 넣으면 종류 기본값');

// 5) 정해진 약속 둘 사이 시간이 모자라면 몇 분 모자란지
r = MultiPlan.solve([{ fixed: '10:00', stay: 120 }, { fixed: '12:30', stay: 60 }], [30, 45]);
assert.ok(r.ok);
assert.strictEqual(r.rows[1].late, 15);
assert.deepStrictEqual(r.warns.map(w => w.kind), ['late']);
console.log('✓ 모자란 시간 경고');

// 6) 순서가 뒤바뀐 약속 · 자정 넘김
assert.ok(!MultiPlan.solve([{ fixed: '15:00', stay: 60 }, { fixed: '14:00', stay: 60 }], [10, 10]).ok);
assert.ok(!MultiPlan.solve([{ fixed: '22:00', stay: 180 }], [10]).ok);
console.log('✓ 약속 순서 · 자정 넘김 막음');
console.log('\n하루 일정 한 번에 짜기 계산 확인 완료');
