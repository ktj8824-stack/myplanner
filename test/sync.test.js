// 로그인 동기화 확인 (가짜 서버): node test/sync.test.js
const assert = require('assert');
const fs = require('fs'), vm = require('vm');
function make() {
  const store = {};
  const ctx = { console, Date, JSON, Math, Promise, setTimeout: () => 0, clearTimeout() {}, URLSearchParams, atob: s => Buffer.from(s, 'base64').toString('binary'), escape,
    localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } },
    navigator: { onLine: true }, document: { addEventListener() {}, getElementById() { return null; } }, window: {}, location: { hash: '' },
    Routes: { key: k => ({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'k' })[k] || '' },
    Alarm: { rescheduleAll: async () => [] }, App: { current: 'x' }, Settings: { cloudCard() {} }, AbortController: undefined };
  ctx.server = []; ctx.hook = null; ctx.refreshStatus = 200;
  ctx.fetch = async (url, o) => {
    if (url.includes('grant_type=refresh_token')) return { ok: ctx.refreshStatus === 200, status: ctx.refreshStatus, json: async () => ({}) };
    if (url.includes('mp_schedules?select')) return { ok: true, status: 200, text: async () => JSON.stringify(ctx.server) };
    if (url.includes('mp_schedules?on_conflict')) {
      if (ctx.hook) { const h = ctx.hook; ctx.hook = null; await h(); }
      JSON.parse(o.body).forEach(r => { const i = ctx.server.findIndex(x => x.id === r.id); if (i >= 0) ctx.server[i] = r; else ctx.server.push(r); });
      return { ok: true, status: 201, text: async () => '' };
    }
    return { ok: true, status: 200, text: async () => '[]' };
  };
  vm.createContext(ctx);
  vm.runInContext(['core.js', 'planner.js', 'recur.js', 'cloud.js'].map(f => fs.readFileSync(__dirname + '/../js/' + f, 'utf8')).join('\n') + '\n;this.State=State;this.Cloud=Cloud;', ctx);
  return ctx;
}
const signIn = (c, user = { id: 'me' }, exp = Date.now() + 3600e3) => c.localStorage.setItem('mp_cloud_session', JSON.stringify({ access_token: 'a', refresh_token: 'r', expires_at: exp, user }));
const S = { id: 'abc', title: 't', date: '2030-01-01', arriveBy: '09:00', mode: 'walk', updatedAt: 1000 };
const row = (data, extra = {}) => ({ owner_id: 'me', id: data.id, data, deleted: false, updated_at: new Date(data.updatedAt).toISOString(), ...extra });

(async () => {
  // 1) 오프라인에서 지운 일정이 되살아나지 않음
  let c = make(); signIn(c); c.localStorage.setItem('mp_sync_last', '1');
  c.State.schedules = [{ ...S }]; c.server = [row(S)];
  c.State.remove('abc');
  await c.Cloud.sync();
  assert.deepStrictEqual(c.State.schedules.map(x => x.id), []);
  assert.strictEqual(c.server[0].deleted, true);
  console.log('✓ 오프라인 삭제 유지');

  // 2) 로그아웃 중에 지운 일정도 다시 로그인하면 지워짐
  c = make(); c.State.schedules = [{ ...S }]; c.server = [row(S)];
  c.State.remove('abc'); signIn(c);
  await c.Cloud.sync();
  assert.deepStrictEqual(c.State.schedules.map(x => x.id), []);
  assert.strictEqual(c.server[0].deleted, true);
  console.log('✓ 로그아웃 중 삭제 → 다시 로그인해도 유지');

  // 3) 올리는 도중 또 고친 내용은 다음에 올라감
  c = make(); signIn(c); c.localStorage.setItem('mp_sync_last', '1');
  c.State.schedules = [{ ...S }]; c.State.upsert({ ...S, arriveBy: '10:00' });
  c.hook = async () => { await new Promise(r => setImmediate(r)); c.State.upsert({ ...c.State.get('abc'), arriveBy: '11:00', updatedAt: 0 }); };
  await c.Cloud.push();
  assert.strictEqual(c.server[0].data.arriveBy, '10:00');
  assert.ok(JSON.parse(c.localStorage.getItem('mp_sync_dirty')).abc);
  await c.Cloud.push();
  assert.strictEqual(c.server[0].data.arriveBy, '11:00');
  assert.deepStrictEqual(JSON.parse(c.localStorage.getItem('mp_sync_dirty')), {});
  console.log('✓ 올리는 중 수정도 놓치지 않음');

  // 4) 다른 기기에서 더 나중에 고친 내용이 이김 (오래된 오프라인 수정이 덮어쓰지 않음)
  c = make(); signIn(c); c.localStorage.setItem('mp_sync_last', '1');
  c.State.schedules = [{ ...S, arriveBy: '08:00', updatedAt: 2000 }];
  c.localStorage.setItem('mp_sync_dirty', JSON.stringify({ abc: { at: 2000 } }));
  c.server = [row({ ...S, arriveBy: '12:00', updatedAt: 5000 })];
  await c.Cloud.sync();
  assert.strictEqual(c.State.get('abc').arriveBy, '12:00');
  assert.strictEqual(c.server[0].data.arriveBy, '12:00');
  //    반대로 내 수정이 더 나중이면 내 것이 올라감
  c.State.upsert({ ...c.State.get('abc'), arriveBy: '07:00' });
  await c.Cloud.sync();
  assert.strictEqual(c.server[0].data.arriveBy, '07:00');
  console.log('✓ 나중에 바꾼 쪽이 이김');

  // 5) 사용자 정보 없이 토큰만 있으면 토큰 안의 id를 씀 (내 일정을 공유 일정으로 착각하지 않음)
  c = make();
  const jwt = 'x.' + Buffer.from(JSON.stringify({ sub: 'me' })).toString('base64url') + '.y';
  c.Cloud._save({ access_token: jwt, expires_in: 3600 });
  assert.strictEqual(c.Cloud.userId(), 'me');
  c.State.schedules = [{ ...S }]; c.server = [row(S)]; c.localStorage.setItem('mp_sync_last', '1');
  await c.Cloud.sync();
  assert.deepStrictEqual(c.State.schedules.map(x => x.id), ['abc']);
  console.log('✓ 웹 로그인 직후 사용자 id');

  // 6) 토큰 갱신이 느리거나 서버 오류면 로그인 유지, 거절(401)이면 로그아웃
  c = make(); signIn(c, { id: 'me' }, Date.now() - 1000); c.refreshStatus = 503;
  await c.Cloud.sync().catch(() => {});
  assert.ok(c.Cloud.isSignedIn());
  c.refreshStatus = 401;
  await c.Cloud.sync().catch(() => {});
  assert.ok(!c.Cloud.isSignedIn());
  console.log('✓ 일시 오류로 로그아웃되지 않음');

  // 7) 예전 형식(배열) 기록도 읽음
  c = make(); signIn(c); c.localStorage.setItem('mp_sync_last', '1');
  c.State.schedules = [{ ...S, arriveBy: '06:00' }]; c.localStorage.setItem('mp_sync_dirty', JSON.stringify(['abc']));
  c.server = [row(S)];
  await c.Cloud.sync();
  assert.strictEqual(c.server[0].data.arriveBy, '06:00');
  console.log('✓ 예전 동기화 기록 호환');
  // 8) 오랜만에 열어 여러 곳이 동시에 토큰을 새로 받아도 한 번만 받음 (같은 토큰 두 번 쓰면 로그인이 끊김 — 12/02)
  c = make(); signIn(c, { id: 'me' }, Date.now() - 1000);
  let n = 0; const f0 = c.fetch;
  c.fetch = async (url, o) => url.includes('grant_type=refresh_token')
    ? (n++, await null, { ok: true, status: 200, json: async () => ({ access_token: 'a2', refresh_token: 'r2', expires_in: 3600 }) }) : f0(url, o);
  const toks = await Promise.all([c.Cloud._token(), c.Cloud._token(), c.Cloud._token()]);
  assert.strictEqual(n, 1); assert.deepStrictEqual(toks, ['a2', 'a2', 'a2']);
  assert.ok(c.Cloud.isSignedIn());
  console.log('✓ 토큰 새로 받기는 한 번만');
  // 9) 집·자주 가는 곳도 계정 따라옴: A폰에서 등록한 집이 B폰(빈 집)에 들어오고, B폰 기본값(준비 60분)이 A폰 설정(45분)을 덮지 않음 (12/02)
  {
    let meta = null; const put = [];
    const withUser = cc => { const f = cc.fetch; cc.fetch = async (url, o) => {
      if (url.endsWith('/auth/v1/user')) {
        if (o && o.method === 'PUT') { const b = JSON.parse(o.body); meta = { ...(meta || {}), ...b.data }; put.push(b.data.mp_prefs); }
        return { ok: true, status: 200, text: async () => JSON.stringify({ id: 'me', user_metadata: meta || {} }) };
      }
      return f(url, o); }; return cc; };
    const home = { name: '우리집', address: '인천', lat: 37.4, lng: 126.7 };
    const A = withUser(make()); signIn(A); A.localStorage.setItem('mp_sync_last', '1');
    A.State.save(); A.State.settings.home = home; A.State.settings.prepMin = 45; A.State.settings.places = { 회사: { name: '회사', lat: 37.5, lng: 127 } }; A.State.save();
    await A.Cloud.sync();
    assert.strictEqual(meta.mp_prefs.v.home.name, '우리집');
    const B = withUser(make()); signIn(B); B.localStorage.setItem('mp_sync_last', '1');
    B.State.save();   // 새 폰: 기본값만 있음
    await B.Cloud.sync();
    assert.strictEqual(B.State.settings.home && B.State.settings.home.name, '우리집');
    assert.strictEqual(B.State.settings.prepMin, 45);
    assert.ok(B.State.settings.places['회사']);
    // B폰에서 집을 바꾸면 A폰에도
    B.State.settings.home = { ...home, name: '새집' }; B.State.save();
    await new Promise(r => setTimeout(r, 2));
    await B.Cloud.syncPrefs();
    await A.Cloud.syncPrefs();
    assert.strictEqual(A.State.settings.home.name, '새집');
    console.log('✓ 집·자주 가는 곳·기본값도 계정 따라옴');
  }
  { // 10) 12-04 점검: A 계정으로 쓰다 로그아웃(다 올라감) → 로그인 없이 새 일정 → B 계정으로 로그인하면 그 일정이 B로 올라감 (지워지지 않음)
    const c = make(); signIn(c, { id: 'A' }); c.server = [];
    c.State.schedules = [{ ...S, id: 'a1' }]; c.State.upsert(c.State.schedules[0]);
    await c.Cloud.sync();
    assert.strictEqual(c.localStorage.getItem('mp_data_owner'), 'A');
    await c.Cloud.signOut();
    assert.strictEqual(c.Cloud.forgetDevice(), true);                       // 못 올린 변경 없음 → 폰에서 치움
    assert.deepStrictEqual(c.State.schedules.map(x => x.id), []);
    assert.strictEqual(c.localStorage.getItem('mp_data_owner'), null);
    const n = { ...S, id: 'n1', title: '로그아웃 중 새 일정', updatedAt: Date.now() };
    c.State.upsert(n);
    signIn(c, { id: 'B' });
    await c.Cloud.sync();
    assert.ok(c.State.schedules.some(x => x.id === 'n1'), '로그아웃 중 만든 일정이 사라짐');
    assert.ok(c.server.some(r => r.id === 'n1' && r.owner_id === 'B'), 'B 계정에 안 올라감');
    // 못 올린 변경이 남아 있으면 치우지 않음 (같은 계정으로 다시 로그인할 때 올라감)
    const d = make(); d.State.upsert({ ...S, id: 'x1' });
    assert.strictEqual(d.Cloud.forgetDevice(), false); assert.strictEqual(d.State.schedules.length, 1);
    console.log('✓ 로그아웃 뒤 새로 만든 일정은 다음에 로그인한 계정으로');
  }
  console.log('동기화 테스트 완료');
})().catch(e => { console.error(e); process.exit(1); });
