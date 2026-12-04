/* =========================================
   MyPlanner — 로그인 · 동기화 · 가족 공유 (Supabase)
   - 라이브러리 없이 Supabase REST(Auth/PostgREST/RPC)를 직접 호출 (버디플래너 cloud.js 방식)
   - 오프라인 우선: 일정은 계속 기기에 저장하고, 로그인하면 바뀐 일정만 서버로 올림
   - 일정 하나 = mp_schedules 한 줄. 충돌은 '나중에 수정한 쪽'(data.updatedAt)이 이김
   - 가족에게 공유받은 일정은 읽기 전용으로 내 목록에 들어와 내 폰에서도 알람이 울림
   - 계정은 버디플래너와 같은 Supabase 프로젝트를 함께 씀 (카카오 로그인)
   ========================================= */

const Cloud = {
  SESSION_KEY: 'mp_cloud_session',
  DIRTY_KEY: 'mp_sync_dirty',      // 아직 못 올린 내 변경 { id: { at, del } } (로그아웃 중에도 기록)
  LAST_KEY: 'mp_sync_last',
  OWNER_KEY: 'mp_data_owner',     // 이 폰의 일정이 어느 계정 것인지 (다른 계정으로 로그인하면 섞지 않게 — 12/04)
  status: 'off',                   // off | signed_out | syncing | synced | offline | error | no_server
  families: [],                    // [{ id, name, invite_code, members: [{ user_id, display_name, role }] }]
  shares: [],                      // 내가 보낸 공유 [{ schedule_id, target_id }]
  _syncing: null,

  /* ---------- 설정 ---------- */
  cfg() {
    let url = Routes.key('SUPABASE_URL');
    if (!url) {
      // 경로 서버 주소(https://xxx.supabase.co/functions/v1/…)에서 프로젝트 주소를 알아냄
      const m = Routes.key('ROUTE_PROXY_URL').match(/^(https:\/\/[^/]+\.supabase\.co)/);
      if (m) url = m[1];
    }
    return { url: url.replace(/\/+$/, ''), key: Routes.key('SUPABASE_ANON_KEY') };
  },
  isConfigured() { const c = this.cfg(); return !!(c.url && c.key); },
  session() { try { return JSON.parse(localStorage.getItem(this.SESSION_KEY) || 'null'); } catch (e) { return null; } },
  isSignedIn() { return !!this.session(); },
  userId() { const s = this.session(); return s && s.user && s.user.id; },
  myName() { const s = this.session(); return (State.settings.name || (s && s.user && s.user.name) || '나').slice(0, 30); },
  /** 계정 카드에 보이는 로그인 종류 · 계정 번호 끝 4자리 (두 기기가 같은 계정인지 눈으로 비교) */
  providerName() { const s = this.session() || {}; return s.provider === 'apple' ? 'Apple' : s.provider === 'kakao' ? '카카오' : (s.provider || '카카오'); },
  shortId() { const id = this.userId() || ''; return id ? id.replace(/-/g, '').slice(-4).toUpperCase() : ''; },
  isNative() { const C = window.Capacitor; return !!(C && C.isNativePlatform && C.isNativePlatform()); },

  async init() {
    if (!this.isConfigured()) { this.status = 'off'; return; }
    const back = (await this._consumeKakaoCode()) || this._consumeRedirect();
    this.status = this.isSignedIn() ? 'synced' : 'signed_out';
    if (back) U.toast('카카오 로그인 완료 — 일정을 맞추는 중…');
    if (this.isSignedIn()) this.sync().catch(() => {});
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && this.isSignedIn() && Date.now() - (+localStorage.getItem(this.LAST_KEY) || 0) > 60000) this.sync().catch(() => {});
    });
    window.addEventListener('online', () => this.isSignedIn() && this.sync().catch(() => {}));
  },

  /* ---------- 인증 ---------- */
  _save(data, user) {
    if (!data || !data.access_token) throw new Error('세션 정보가 없어요');
    const prev = this.session() || {};
    let u = data.user || user;
    // 웹 카카오 로그인 직후처럼 사용자 정보가 아직 없으면 토큰 안의 사용자 id(sub)를 바로 씀
    if (!u && !(prev.user && prev.user.id)) { const sub = this._jwtSub(data.access_token); if (sub) u = { id: sub }; }
    const s = {
      access_token: data.access_token,
      refresh_token: data.refresh_token || prev.refresh_token,
      expires_at: data.expires_at ? data.expires_at * 1000 : Date.now() + (data.expires_in || 3600) * 1000,
      user: u ? { id: u.id, name: (u.user_metadata && (u.user_metadata.name || u.user_metadata.full_name || u.user_metadata.nickname)) || '' } : prev.user,
      // 어떤 로그인인지 (애플이면 계정 삭제 때 애플 연결도 끊어야 함)
      provider: (u && u.app_metadata && u.app_metadata.provider) || data.provider || prev.provider || ''
    };
    localStorage.setItem(this.SESSION_KEY, JSON.stringify(s));
    return s;
  },

  _jwtSub(t) {
    try {
      const p = String(t).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      return JSON.parse(decodeURIComponent(escape(atob(p + '==='.slice((p.length + 3) % 4))))).sub || null;
    } catch (e) { return null; }
  },

  async _auth(path, body) {
    const { url, key } = this.cfg();
    const res = await U.fetchT(`${url}/auth/v1/${path}`, { method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(data.msg || data.error_description || data.message || `로그인 실패 (${res.status})`); e.status = res.status; throw e; }
    return data;
  },

  async _kakaoLogin(idToken, web) {
    const { url, key } = this.cfg();
    const res = await U.fetchT(`${url}/functions/v1/myplanner-kakao-login`, { method: 'POST',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(web || { id_token: idToken }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `로그인 실패 (${res.status})`);
    return data;
  },

  /** 카카오 로그인: 앱은 카카오 SDK → ID 토큰, 웹은 카카오 로그인 페이지로 이동 */
  async signInKakao() {
    if (!this.isConfigured()) return U.toast('서버 설정이 없어요 (마이 > 개발자 설정)');
    const K = this.isNative() && window.Capacitor.Plugins && (window.Capacitor.Plugins.CapacitorKakaoLogin
      || (window.Capacitor.registerPlugin && window.Capacitor.registerPlugin('CapacitorKakaoLogin')));
    if (K && K.login) {
      try {
        if (K.initialize && !this._kakaoReady) {
          await K.initialize({ appKey: Routes.key('KAKAO_NATIVE_APP_KEY') });
          this._kakaoReady = true;
        }
        const r = await K.login();
        if (!r || !r.idToken) throw new Error('카카오 ID 토큰이 없어요 (카카오 디벨로퍼스에서 OpenID Connect를 켜 주세요)');
        // 마이플래너 앱 키로 받은 토큰은 전용 서버 함수가 확인 (Supabase 카카오 설정 칸은 버디플래너 키 하나만 받음)
        const data = await this._kakaoLogin(r.idToken);
        this._save(data);
        this.status = 'synced';
        U.toast('로그인했어요');
        this._afterLogin();
      } catch (e) { U.toast('카카오 로그인 실패: ' + (e.message || e)); }
      return;
    }
    const back = location.origin + location.pathname;
    // 로그인하고 돌아오면 누른 화면(예: AI 비서)으로 바로 돌아가게
    try { if (typeof App !== 'undefined' && App.current && !['start', 'welcome'].includes(App.current)) sessionStorage.setItem('mp_after_login', App.current); } catch (e) {}
    const rest = Routes.key('KAKAO_LOGIN_REST_KEY');
    if (rest) {
      // 웹: 앱과 같은 '마이플래너' 카카오 앱으로 로그인 → 돌아온 code를 서버 함수가 ID 토큰으로 바꿔 확인 (앱과 같은 계정)
      const rnd = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
      const state = rnd(), nonce = rnd();
      // 홈 화면에 추가한 앱은 …/index.html로 열림 → 카카오·서버에 등록한 …/ 주소로 맞춤
      const webBack = location.origin + location.pathname.replace(/index\.html$/, '');
      try { sessionStorage.setItem('mp_kakao_state', JSON.stringify({ state, nonce, back: webBack })); } catch (e) {}
      location.href = `https://kauth.kakao.com/oauth/authorize?client_id=${encodeURIComponent(rest)}&redirect_uri=${encodeURIComponent(webBack)}`
        + `&response_type=code&state=${state}&nonce=${nonce}`;
      return;
    }
    // 웹용 카카오 키(KAKAO_LOGIN_REST_KEY)가 아직 없으면 로그인하지 않음.
    // (예전에는 Supabase 카카오 설정으로 로그인했는데, 그건 다른 카카오 앱이라 앱과 다른 '빈 계정'이 새로 생겼음 — my-kakao-account-split)
    void back;
    U.toast('웹 카카오 로그인은 곧 열려요. 지금은 마이플래너 앱에서 로그인해 주세요.');
  },

  /** 웹: 카카오 로그인에서 ?code=…&state=…로 돌아온 경우 → 서버 함수로 로그인 */
  /* ---------- Apple 로그인 (아이폰 앱에서만) ----------
     애플 심사 지침 4.8: 카카오 같은 다른 회사 로그인이 있으면 Apple 로그인도 함께 있어야 함.
     버디플래너와 같은 방식(@capgo/capacitor-social-login) → Supabase 에 Apple 토큰으로 로그인 */
  socialPlugin() {
    const C = window.Capacitor;
    if (!C || !C.Plugins) return null;
    if (!C.Plugins.SocialLogin && C.registerPlugin) C.Plugins.SocialLogin = C.registerPlugin('SocialLogin');
    return C.Plugins.SocialLogin || null;
  },
  appleOn() {
    const C = window.Capacitor;
    return this.isNative() && !!(C.getPlatform && C.getPlatform() === 'ios') && this.isConfigured();
  },
  /** 카카오 버튼 아래에 붙이는 Apple 버튼 (아이폰 앱이 아니면 빈 글자) */
  appleBtn(cls = 'apple-btn') {
    if (!this.appleOn()) return '';
    return `<button class="${cls}" onclick="Cloud.signInApple()"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16.37 12.6c-.02-2.2 1.8-3.26 1.88-3.31-1.03-1.5-2.62-1.7-3.18-1.73-1.35-.14-2.64.8-3.33.8-.69 0-1.74-.78-2.87-.76-1.47.02-2.83.86-3.59 2.18-1.53 2.66-.39 6.6 1.1 8.76.73 1.06 1.6 2.24 2.73 2.2 1.1-.04 1.51-.71 2.84-.71 1.32 0 1.7.71 2.86.69 1.18-.02 1.93-1.07 2.65-2.13.84-1.22 1.18-2.41 1.2-2.47-.03-.01-2.3-.88-2.33-3.52zM14.2 6.13c.6-.73 1.01-1.75.9-2.76-.87.04-1.92.58-2.54 1.31-.56.65-1.05 1.68-.92 2.67.97.08 1.96-.49 2.56-1.22z"/></svg>Apple로 계속하기</button>`;
  },
  _randomNonce() {
    const a = new Uint8Array(24); crypto.getRandomValues(a);
    return Array.from(a, b => b.toString(16).padStart(2, '0')).join('');
  },
  async _sha256Hex(t) {
    const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t));
    return Array.from(new Uint8Array(h), b => b.toString(16).padStart(2, '0')).join('');
  },
  async _appleReadyP(P) {
    if (!this._appleReady) this._appleReady = P.initialize({ apple: {} }).catch(e => { this._appleReady = null; throw e; });
    return this._appleReady;
  },
  async signInApple() {
    if (!this.isConfigured()) return U.toast('서버 설정이 없어요 (마이 > 개발자 설정)');
    const P = this.socialPlugin();
    if (!P) return U.toast('Apple 로그인을 쓸 수 없어요. 앱을 업데이트해 주세요.');
    if (this._appleBusy) return;
    this._appleBusy = true;
    try {
      await this._appleReadyP(P);
      // 애플에는 해시한 값을, 서버(Supabase)에는 원래 값을 보내 토큰 재사용을 막음
      const raw = this._randomNonce();
      const res = await P.login({ provider: 'apple', options: { scopes: ['email', 'name'], nonce: await this._sha256Hex(raw) } });
      const r = (res && res.result) || {};
      const idToken = r.idToken || '';
      if (!idToken) throw new Error('애플 확인 값이 없어요');
      const data = await this._auth('token?grant_type=id_token', { provider: 'apple', id_token: idToken, nonce: raw });
      data.provider = 'apple';
      const s = this._save(data);
      // 애플은 이름을 처음 로그인 때 한 번만 알려 줌 → 비어 있으면 그 이름으로 (가족에게 보이는 이름)
      const p = r.profile || {};
      const name = [p.familyName, p.givenName].filter(Boolean).join('') || p.name || '';
      if (s && s.user && !s.user.name && name) { s.user.name = name; localStorage.setItem(this.SESSION_KEY, JSON.stringify(s)); }
      this.status = 'synced';
      U.toast('로그인했어요');
      this._afterLogin();
    } catch (e) {
      const msg = String((e && (e.message || e.code)) || e || '');
      if (/cancel|1001/i.test(msg)) U.toast('Apple 로그인을 취소했어요');
      else { console.warn('Apple login', e); U.toast('Apple 로그인 실패: ' + msg); }
    } finally { this._appleBusy = false; }
  },
  /** 계정 삭제 때 Apple 연결 끊기 (애플 심사 지침 5.1.1(v)). 'ok' | 'cancel' | 'fail' */
  async _revokeApple() {
    const P = this.socialPlugin();
    if (!P) return 'fail';
    let code = '';
    try {
      await this._appleReadyP(P);
      const res = await P.login({ provider: 'apple', options: { scopes: [] } });
      const r = (res && res.result) || {};
      code = r.authorizationCode || (r.accessToken && r.accessToken.token) || '';
    } catch (e) {
      if (/cancel|1001/i.test(String((e && (e.message || e.code)) || e || ''))) return 'cancel';
      console.warn('Apple revoke login', e); return 'fail';
    }
    if (!code) return 'fail';
    try {
      const { url, key } = this.cfg();
      const res = await U.fetchT(`${url}/functions/v1/apple-revoke`, { method: 'POST',
        headers: { apikey: key, Authorization: `Bearer ${await this._token()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, client_id: 'kr.myplanner.app' }) });
      return res.ok ? 'ok' : 'fail';
    } catch (e) { console.warn('apple-revoke', e); return 'fail'; }
  },

  async _consumeKakaoCode() {
    const q = new URLSearchParams(location.search);
    if (!q.has('state') || !(q.has('code') || q.has('error'))) return false;
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem('mp_kakao_state') || 'null'); sessionStorage.removeItem('mp_kakao_state'); } catch (e) {}
    const code = q.get('code'), err = q.get('error'), state = q.get('state');
    ['code', 'state', 'error', 'error_description'].forEach(k => q.delete(k));
    history.replaceState(null, document.title, location.pathname + (q.toString() ? '?' + q : '') + location.hash);
    const fail = (msg) => { try { localStorage.removeItem('mp_start_seen'); } catch (e) {} setTimeout(() => U.toast(msg), 300); return false; };
    if (err) return fail(err === 'access_denied' ? '카카오 로그인을 취소했어요.' : '카카오 로그인이 안 됐어요. 다시 눌러 주세요.');
    if (!saved || saved.state !== state) return fail('카카오 로그인이 안 됐어요. 다시 눌러 주세요.'); // 다른 곳에서 시작된 로그인은 받지 않음
    try {
      const data = await this._kakaoLogin(null, { code, redirect_uri: saved.back, nonce: saved.nonce, client_id: Routes.key('KAKAO_LOGIN_REST_KEY') });
      this._save(data);
      return true;
    } catch (e) { return fail('카카오 로그인 실패: ' + (e.message || e)); }
  },

  _consumeRedirect() {
    const h = location.hash || '';
    if (/[#&]error=/.test(h)) { // 카카오·서버 로그인 실패로 돌아온 경우: 말없이 넘어가지 않고 로그인 화면으로
      history.replaceState(null, document.title, location.pathname + location.search);
      try { localStorage.removeItem('mp_start_seen'); } catch (e) {}
      setTimeout(() => U.toast('카카오 로그인이 안 됐어요. 다시 눌러 주세요.'), 300);
      return false;
    }
    if (h.indexOf('access_token=') < 0) return false;
    const p = new URLSearchParams(h.slice(1));
    try {
      this._save({ access_token: p.get('access_token'), refresh_token: p.get('refresh_token'),
        expires_at: +p.get('expires_at') || null, expires_in: +p.get('expires_in') || 3600 });
      history.replaceState(null, document.title, location.pathname + location.search);
      this._api('auth/v1/user').then(u => { if (u) this._save({ ...this.session(), expires_at: this.session().expires_at / 1000 }, u); }).catch(() => {});
      return true;
    } catch (e) { return false; }
  },

  /** 로그인 직후: 지금 보고 있는 화면(포인트·마이 등)을 로그인한 모습으로 바로 다시 그림.
   *  동기화는 뒤에서 (동기화가 늦거나 실패해도 '로그인 실패'로 보이지 않게) — 12/02 포인트 화면이 계속 '로그인하세요'로 남던 문제 */
  _afterLogin() {
    const redraw = () => {
      if (typeof App === 'undefined') return;
      if (typeof StartScreen !== 'undefined' && App.current === 'start') { StartScreen.seen(); App.navigate(StartScreen.next()); }
      else if (App.current) App.navigate(App.current, App.params || {});
    };
    redraw();
    if (typeof Pro !== 'undefined') Pro.refresh();
    if (typeof Points !== 'undefined') Promise.resolve(Points.refresh()).then(() => { if (App.current === 'points' || App.current === 'home') redraw(); }).catch(() => {});
    this.sync().catch(() => {});
  },

  async _token() {
    const s = this.session();
    if (!s) throw new Error('로그인이 필요해요');
    if (Date.now() < s.expires_at - 60000) return s.access_token;
    // 앱을 오랜만에 열면 동기화·포인트·이용권 조회가 한꺼번에 토큰을 새로 받으려 함 → 한 번만 받고 같이 씀
    // (같은 refresh 토큰을 여러 번 쓰면 서버가 '이미 쓴 토큰'으로 보고 로그인을 끊어 버릴 수 있음)
    if (this._refreshing) return (await this._refreshing).access_token;
    this._refreshing = (async () => {
      try {
        return this._save(await this._auth('token?grant_type=refresh_token', { refresh_token: s.refresh_token }));
      } catch (e) {
        // 서버가 '이 로그인은 더 못 씀'이라고 답한 경우만 로그아웃 (느린 인터넷·서버 오류로는 로그인 유지)
        // 다른 곳에서 이미 새 토큰을 받아 둔 경우(세션이 바뀜)는 로그아웃하지 않음
        const now = this.session();
        if ((e.status === 400 || e.status === 401) && now && now.refresh_token === s.refresh_token) { localStorage.removeItem(this.SESSION_KEY); this.status = 'signed_out'; }
        throw e;
      } finally { this._refreshing = null; }
    })();
    return (await this._refreshing).access_token;
  },

  async _api(path, opts = {}) {
    const { url, key } = this.cfg();
    const headers = Object.assign({ apikey: key, Authorization: `Bearer ${await this._token()}` }, opts.headers || {});
    let body = opts.body;
    if (body !== undefined && typeof body !== 'string') { headers['Content-Type'] = 'application/json'; body = JSON.stringify(body); }
    const res = await U.fetchT(`${url}/${path}`, { method: opts.method || 'GET', headers, body });
    const text = await res.text();
    if (res.status === 401 && !path.startsWith('auth/v1/logout')) {
      const s = this.session();
      if (s && !opts._retried) { localStorage.setItem(this.SESSION_KEY, JSON.stringify({ ...s, expires_at: 0 })); return this._api(path, { ...opts, _retried: true }); }
      if (s) {
        localStorage.removeItem(this.SESSION_KEY); this.status = 'signed_out';
        if (typeof U !== 'undefined') U.toast('로그인이 풀렸어요. 다시 로그인해 주세요');
      }
    }
    if (!res.ok) {
      let msg = text;
      try { const j = JSON.parse(text); msg = j.message || j.msg || text; } catch (e) {}
      const err = new Error(msg.slice(0, 200)); err.status = res.status;
      // 테이블이 아직 없음 (서버 설정 전)
      if (res.status === 404 || /does not exist|schema cache/i.test(msg)) { err.noServer = true; if (!opts.quiet) this.status = 'no_server'; }
      throw err;
    }
    return text ? JSON.parse(text) : null;
  },

  rpc(fn, args) { return this._api(`rest/v1/rpc/${fn}`, { method: 'POST', body: args || {}, quiet: true }); }, // 함수 호출 실패는 동기화 상태를 바꾸지 않음

  async signOut() {
    try { if (this.isSignedIn()) await this._api('auth/v1/logout', { method: 'POST' }); } catch (e) {}
    localStorage.removeItem(this.SESSION_KEY);
    // 다음에 로그인하면 '처음 로그인'처럼 기기 일정을 다시 맞춤. 못 올린 변경(지운 일정 포함)은 남겨 둠
    localStorage.removeItem(this.LAST_KEY);
    // 공유받은 일정은 이 계정 것이라 지움 (내 일정은 기기에 남김)
    State.schedules = State.schedules.filter(s => !s._shared);
    State.save();
    this.families = []; this.shares = [];
    this.status = 'signed_out';
    // 앞 사람의 이용권·포인트 표시가 다음 사람에게 남지 않게 (2026-11-11 점검)
    if (typeof Pro !== 'undefined') Pro.status = null;
    try { ['mp_points', 'mp_points_meta', 'mp_tier'].forEach(k => localStorage.removeItem(k)); } catch (e) {}
    if (typeof Ads !== 'undefined') Promise.resolve().then(() => Ads.sync()).catch(() => {});
    await Alarm.rescheduleAll();
  },

  /** 로그아웃 뒤(설정 화면): 못 올린 변경이 없으면 이 계정 일정을 폰에서 치우고 '이 폰 일정의 주인'도 지움.
   *  주인을 남겨 두면 로그아웃 상태에서 새로 만든 일정이 앞 계정 것으로 여겨져, 다른 계정으로 로그인할 때 올라가지도 않고 지워짐 (12-04 점검).
   *  못 올린 변경이 있으면 그대로 둠(같은 계정으로 다시 로그인하면 올라감). 치웠으면 true */
  forgetDevice() {
    let left = 0; try { left = Object.keys(this._dirty() || {}).length; } catch (e) {}
    if (left) return false;
    State.schedules = State.schedules.filter(s => s.demo);
    State.save();
    try { localStorage.removeItem(this.OWNER_KEY); } catch (e) {}
    return true;
  },

  /* ---------- 동기화 ---------- */
  /** 바뀐 일정 기록: 그 일정의 수정 시각(지웠으면 지운 시각)을 함께 저장 → 올리는 중에 또 고쳐도 놓치지 않음 */
  markDirty(id) {
    const d = this._dirty();
    const s = State.get(id);
    d[id] = s ? { at: s.updatedAt || Date.now() } : { at: Date.now(), del: true };
    this._setDirty(d);
    if (!this.isSignedIn()) return; // 로그아웃 중이면 기록만 → 다음 로그인 때 올림
    clearTimeout(this._t);
    this._t = setTimeout(() => this.push().catch(e => { this.lastError = String((e && e.message) || e).slice(0, 80); this.status = 'error'; }), 1500);
  },
  /** { id: { at, del } } — 예전 형식(id 배열)도 읽음 */
  _dirty() {
    try {
      const v = JSON.parse(localStorage.getItem(this.DIRTY_KEY) || '{}');
      if (Array.isArray(v)) { const o = {}; v.forEach(id => { o[id] = { at: 0 }; }); return o; }
      return v && typeof v === 'object' ? v : {};
    } catch (e) { return {}; }
  },
  _setDirty(d) { localStorage.setItem(this.DIRTY_KEY, JSON.stringify(d)); },

  /** 서버로 보낼 일정 (기기 전용 값은 뺌: 실시간 교통·날씨) */
  _wire(s) {
    const { live, weather, _shared, ...rest } = s;
    return rest;
  },

  /* ---------- 내 설정(집·회사·자주 가는 곳·이름·기본값)도 계정에 (12/02) ----------
     폰에서 집을 등록하고 다른 기기에서 같은 계정으로 들어가면 집이 비어 있던 문제.
     새 표 없이 로그인 계정의 내 정보(user_metadata.mp_prefs)에 보관 — 나만 읽고 쓸 수 있음 (가족에게도 안 보임) */
  PREF_KEYS: ['name', 'home', 'places', 'defaultMode', 'prepMin', 'bufferMin', 'homeWin'],
  PREFS_AT: 'mp_prefs_at', PREFS_SNAP: 'mp_prefs_snap',
  _prefs() { const o = {}; this.PREF_KEYS.forEach(k => { if (State.settings[k] !== undefined) o[k] = State.settings[k]; }); return o; },
  _empty(v) { return v == null || v === '' || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length); },
  /** State.save 때마다: 설정이 바뀌었으면 바뀐 시각 기록 → 다음 동기화 때 올림 */
  notePrefs() {
    try {
      const snap = JSON.stringify(this._prefs());
      const before = localStorage.getItem(this.PREFS_SNAP);
      if (snap === before) return;
      localStorage.setItem(this.PREFS_SNAP, snap);
      // 처음 보는 기기(업데이트 직후·새 폰)는 '바꾼 것'으로 치지 않음 → 기본값(준비 60분 등)이 다른 폰의 설정을 덮지 않게
      if (before == null || this._applyingPrefs) return;   // 서버에서 받아 넣은 것도 다시 올리지 않음
      localStorage.setItem(this.PREFS_AT, String(Date.now()));
      if (!this.isSignedIn()) return;
      clearTimeout(this._pt);
      this._pt = setTimeout(() => this.syncPrefs().catch(() => {}), 2000);
    } catch (e) {}
  },
  /** 서버 ↔ 기기 설정 맞추기. 더 최근에 바꾼 쪽을 따르되, 한쪽만 값이 있는 칸(예: 새 폰의 빈 집)은 값 있는 쪽을 씀. 기기 설정이 바뀌었으면 true */
  async syncPrefs() {
    if (!this.isSignedIn()) return false;
    const u = await this._api('auth/v1/user', { quiet: true });
    const remote = (u && u.user_metadata && u.user_metadata.mp_prefs) || null;
    const rAt = (remote && +remote.at) || 0, lAt = +localStorage.getItem(this.PREFS_AT) || 0;
    const rv = (remote && remote.v) || {}, lv = this._prefs();
    const merged = {};
    let localChanged = false, push = !remote;
    this.PREF_KEYS.forEach(k => {
      const L = lv[k], R = rv[k];
      let v;
      if (this._empty(R)) v = L;
      else if (this._empty(L)) v = R;
      else if (k === 'places') v = rAt > lAt ? { ...L, ...R } : { ...R, ...L };   // 자주 가는 곳은 합침 (같은 이름은 최근 쪽)
      else v = rAt > lAt ? R : L;
      if (v === undefined) return;
      merged[k] = v;
      if (JSON.stringify(v) !== JSON.stringify(L)) localChanged = true;
      if (JSON.stringify(v) !== JSON.stringify(R)) push = true;
    });
    if (localChanged) {
      this._applyingPrefs = true;
      try { Object.assign(State.settings, merged); State.save(); } finally { this._applyingPrefs = false; }
    }
    const at = Math.max(rAt, lAt, push ? Date.now() : 0);
    localStorage.setItem(this.PREFS_AT, String(at));
    if (push) await this._api('auth/v1/user', { method: 'PUT', body: { data: { mp_prefs: { at, v: merged } } }, quiet: true });
    return localChanged;
  },

  sync() {
    if (!this.isConfigured() || !this.isSignedIn()) return Promise.resolve(false);
    if (this._syncing) return this._syncing;
    this.status = 'syncing';
    this._syncing = (async () => {
      try {
        const changed = await this.pull();
        await this.push();
        const prefsChanged = await this.syncPrefs().catch(e => { console.warn('[Cloud] 설정 맞추기 실패', e); return false; });
        if (this._firstUp) { U.toast(`이 폰의 일정 ${this._firstUp}개를 계정에 올렸어요`); this._firstUp = 0; }
        await this.loadFamilies();
        localStorage.setItem(this.LAST_KEY, String(Date.now()));
        this.status = 'synced'; this.lastError = '';
        if (changed) await Alarm.rescheduleAll();
        if ((changed || prefsChanged) && ['home', 'calendar', 'timeline', 'settings'].includes(App.current)) App.navigate(App.current, App.params);
        return true;
      } catch (e) {
        this._firstUp = 0;
        this.lastError = String((e && e.message) || e).slice(0, 80);
        if (!this.session()) this.status = 'signed_out';   // 로그인이 풀린 경우 '동기화 오류' 대신 다시 로그인 안내
        else if (!e.noServer) this.status = navigator.onLine === false ? 'offline' : 'error';
        console.warn('[Cloud] 동기화 실패', e);
        throw e;
      } finally { this._syncing = null; if (App.current === 'settings') Settings.cloudCard(); }
    })();
    return this._syncing;
  },

  /** 서버 → 기기: 내 일정(더 최신만) + 공유받은 일정(통째로 교체). 바뀌었으면 true */
  async pull() {
    const me = this.userId();
    const rows = await this._api('rest/v1/mp_schedules?select=owner_id,id,data,deleted,updated_at') || [];
    const firstTime = !localStorage.getItem(this.LAST_KEY);
    let changed = false;
    if (!me) throw new Error('로그인 정보를 다시 확인하는 중이에요');
    // 이 폰의 일정이 다른 계정 것이면(카카오로 쓰다가 Apple로 로그인 등) 새 계정에 올리지 않고 폰에서 치움.
    // 앞 계정 일정은 서버에 그대로 있어서 그 계정으로 다시 로그인하면 돌아와요. 로그인 없이 쓰던 일정(주인 없음)은 처음 로그인한 계정으로 올려요
    const owner = localStorage.getItem(this.OWNER_KEY);
    if (owner && owner !== me) {
      State.schedules = State.schedules.filter(s => s.demo);
      this._setDirty({});
      changed = true;
    }
    localStorage.setItem(this.OWNER_KEY, me);
    const mine = rows.filter(r => r.owner_id === me);
    const dirty = this._dirty();
    let dirtyChanged = false;
    for (const r of mine) {
      const local = State.get(r.id);
      if (local && local._shared) continue;
      // 지운 줄은 지운 시각, 아니면 마지막 수정 시각 — '나중에 바꾼 쪽'이 이김
      const remoteAt = r.deleted ? (Date.parse(r.updated_at) || 0) : ((r.data && r.data.updatedAt) || Date.parse(r.updated_at) || 0);
      const q = dirty[r.id];
      if (q) {
        if (q.at && remoteAt <= q.at) continue;          // 아직 못 올린 내 변경이 더 최신
        if (!q.at && (r.deleted || !local)) continue;     // 예전 형식 기록: 내 변경 우선
        if (q.at) { delete dirty[r.id]; dirtyChanged = true; } // 다른 기기에서 더 나중에 바꿈 → 그쪽으로
        else continue;
      }
      if (r.deleted) {
        if (local) { State.schedules = State.schedules.filter(s => s.id !== r.id); changed = true; }
        continue;
      }
      if (!local || remoteAt > (local.updatedAt || 0)) {
        const data = U.cleanSchedule({ ...r.data, id: r.id });
        if (!data || data.id !== r.id) continue; // 깨진 줄은 건너뜀
        const keep = local ? { live: local.live, weather: local.weather } : {};
        State.putRaw({ ...data, ...keep, id: r.id });
        changed = true;
      }
    }
    // 처음 로그인: 기기에만 있던 일정을 모두 올림
    if (firstTime) {
      const onServer = new Set(mine.filter(r => !r.deleted).map(r => r.id));
      State.schedules.filter(s => !s._shared && !s.demo && !onServer.has(s.id) && !dirty[s.id])
        .forEach(s => { dirty[s.id] = { at: s.updatedAt || Date.now() }; dirtyChanged = true; this._firstUp = (this._firstUp || 0) + 1; });
    }
    if (dirtyChanged) this._setDirty(dirty);
    // 공유받은 일정: 서버에 있는 그대로 (내 폰의 알람 끄기·실시간 값은 유지)
    const sharedRows = rows.filter(r => r.owner_id !== me && !r.deleted);
    const prevShared = new Map(State.schedules.filter(s => s._shared).map(s => [s.id, s]));
    const names = await this._names(sharedRows.map(r => r.owner_id));
    const SAFE = /^[\w\-.]{1,120}$/;
    const nextShared = sharedRows.filter(r => SAFE.test(String(r.owner_id)) && SAFE.test(String(r.id))).map(r => {
      const p = prevShared.get(r.owner_id + ':' + r.id);
      const data = U.cleanSchedule(r.data, { keepId: false });
      if (!data) return null;
      return { ...data, id: r.owner_id + ':' + r.id, alarmOff: p ? p.alarmOff : false, live: p && p.live, weather: p && p.weather,
        _shared: { ownerId: r.owner_id, scheduleId: r.id, from: String(names[r.owner_id] || '가족').slice(0, 20) } };
    }).filter(Boolean);
    const sig = a => JSON.stringify(a.map(s => [s.id, s.updatedAt]).sort());
    if (sig([...prevShared.values()]) !== sig(nextShared)) changed = true;
    State.schedules = State.schedules.filter(s => !s._shared).concat(nextShared);
    State.save(true);
    return changed;
  },

  async _names(ids) {
    ids = [...new Set(ids)];
    if (!ids.length) return {};
    const out = {};
    try {
      const rows = await this._api(`rest/v1/mp_family_members?select=user_id,display_name&user_id=in.(${ids.join(',')})`) || [];
      rows.forEach(r => { if (r.display_name) out[r.user_id] = r.display_name; });
    } catch (e) {}
    return out;
  },

  /** 기기 → 서버: 바뀐 내 일정만 (지운 일정은 deleted 표시) */
  async push() {
    const dirty = this._dirty();
    const ids = Object.keys(dirty);
    if (!ids.length || !this.isSignedIn()) return;
    const me = this.userId();
    if (!me) return;
    const rows = ids.map(id => {
      const s = State.get(id);
      if (s && (s._shared || s.demo)) return null; // 예시 일정은 서버에 올리지 않음
      if (!s && String(id).includes(':')) return null; // 공유받은 일정 id
      const at = dirty[id].at || Date.now();
      return s ? { owner_id: me, id, data: this._wire(s), deleted: false, updated_at: new Date(s.updatedAt || at).toISOString() }
        : { owner_id: me, id, data: { id, updatedAt: at }, deleted: true, updated_at: new Date(at).toISOString() };
    }).filter(Boolean);
    if (rows.length) {
      await this._api('rest/v1/mp_schedules?on_conflict=owner_id,id', {
        method: 'POST', body: rows, headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }
      });
      // 새 일정이면 서버가 포인트를 줌 (하루 2번까지) → 늘었으면 알려 줌
      if (rows.some(r => !r.deleted) && typeof Points !== 'undefined') Points.noticeEarned('새 일정 등록').catch(() => {});
    }
    // 올린 그 버전 그대로인 것만 지움 (올리는 동안 또 고친 일정은 다음에 다시 올림)
    const now = this._dirty();
    ids.forEach(id => { if (now[id] && dirty[id] && now[id].at === dirty[id].at && !!now[id].del === !!dirty[id].del) delete now[id]; });
    this._setDirty(now);
  },

  /* ---------- 가족 ---------- */
  async loadFamilies() {
    this.families = await this._api('rest/v1/mp_families?select=id,name,invite_code,mp_family_members(user_id,display_name,role)&order=created_at') || [];
    this.families.forEach(f => { f.members = f.mp_family_members || []; delete f.mp_family_members; });
    this.shares = await this._api(`rest/v1/mp_schedule_shares?select=schedule_id,target_id&owner_id=eq.${this.userId()}`) || [];
    return this.families;
  },

  /** 나 말고 가족 구성원 (여러 가족이면 합쳐서) */
  familyPeople() {
    const me = this.userId(), map = new Map();
    this.families.forEach(f => f.members.forEach(m => { if (m.user_id !== me && !map.has(m.user_id)) map.set(m.user_id, { ...m, family: f.name }); }));
    return [...map.values()];
  },

  async createFamily(name) {
    const r = await this.rpc('mp_create_family', { p_name: name, p_display: this.myName() });
    await this.loadFamilies();
    return r;
  },
  async joinFamily(code) {
    const r = await this.rpc('mp_join_family', { p_code: code, p_display: this.myName() });
    await this.loadFamilies();
    if (typeof Points !== 'undefined') Points.noticeEarned('가족 연결').catch(() => {});
    return r;
  },
  async leaveFamily(id) {
    await this.rpc('mp_leave_family', { p_family: id });
    await this.loadFamilies();
  },

  sharedTargets(scheduleId) { return this.shares.filter(x => x.schedule_id === scheduleId).map(x => x.target_id); },

  /** 일정을 고른 가족에게 공유 (targets = 공유할 사람 전체 목록) */
  async setShares(scheduleId, targets) {
    await this.push(); // 일정이 서버에 먼저 있어야 공유 가능
    const s = State.get(scheduleId);
    if (s && !s._shared) {
      await this._api('rest/v1/mp_schedules?on_conflict=owner_id,id', { method: 'POST',
        body: [{ owner_id: this.userId(), id: scheduleId, data: this._wire(s), deleted: false, updated_at: new Date().toISOString() }],
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' } });
    }
    const now = this.sharedTargets(scheduleId);
    const add = targets.filter(t => !now.includes(t)), del = now.filter(t => !targets.includes(t));
    if (add.length) await this._api('rest/v1/mp_schedule_shares', { method: 'POST',
      body: add.map(t => ({ owner_id: this.userId(), schedule_id: scheduleId, target_id: t })), headers: { Prefer: 'return=minimal' } });
    if (add.length && typeof Points !== 'undefined') Points.noticeEarned('가족에게 일정 공유').catch(() => {});
    for (const t of del) await this._api(`rest/v1/mp_schedule_shares?owner_id=eq.${this.userId()}&schedule_id=eq.${encodeURIComponent(scheduleId)}&target_id=eq.${t}`, { method: 'DELETE' });
    await this.loadFamilies();
  },

  /** 마이플래너 서버 데이터 모두 삭제 (일정·공유·가족 참여) 후 로그아웃. 기기 일정은 남김
      ※ 카카오 계정 자체는 버디플래너와 함께 쓰므로 여기서는 지우지 않음 */
  async deleteMyData() {
    const me = this.userId();
    await this._api(`rest/v1/mp_schedule_shares?owner_id=eq.${me}`, { method: 'DELETE' });
    await this._api(`rest/v1/mp_schedule_shares?target_id=eq.${me}`, { method: 'DELETE' });
    await this._api(`rest/v1/mp_schedules?owner_id=eq.${me}`, { method: 'DELETE' });
    for (const f of this.families) await this.rpc('mp_leave_family', { p_family: f.id });
    localStorage.removeItem(this.LAST_KEY);
    await this.signOut();
  },

  /** 계정 삭제 (구글 플레이 요건): 서버(myplanner-account)가 일정·공유·가족·포인트·응모·AI 기록·프로필을 모두 지움.
      결제 기록은 법에 따라 5년 남음. 카카오 로그인은 다른 플래너 앱과 같이 쓰므로 로그인 연결만 끊음 */
  async deleteAccount() {
    // 애플로 로그인한 계정은 애플 확인을 한 번 더 받아 애플 쪽 연결도 끊음
    const ss = this.session() || {};
    if (ss.provider === 'apple' && this.appleOn()) {
      const r = await this._revokeApple();
      if (r === 'cancel') { const e = new Error("Apple 확인 창을 닫아서 삭제하지 않았어요. 다시 눌러서 Apple 창에서 '계속'을 눌러 주세요."); e.userCancel = true; throw e; }
    }
    const { url, key } = this.cfg();
    const res = await U.fetchT(`${url}/functions/v1/myplanner-account`, { method: 'POST',
      headers: { apikey: key, Authorization: `Bearer ${await this._token()}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'delete' }) }, 30000);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) throw new Error((data.error && data.error.message) || '지우지 못했어요');
    localStorage.removeItem(this.LAST_KEY);
    try { localStorage.removeItem('mp_tier'); } catch (e) {}
    await this.signOut();
    return data;
  },

  /** 공유받은 일정 그만 받기 */
  async declineShare(s) {
    await this._api(`rest/v1/mp_schedule_shares?owner_id=eq.${s._shared.ownerId}&schedule_id=eq.${encodeURIComponent(s._shared.scheduleId)}&target_id=eq.${this.userId()}`, { method: 'DELETE' });
    State.schedules = State.schedules.filter(x => x.id !== s.id);
    State.save(true);
    await Alarm.rescheduleAll();
  }
};
