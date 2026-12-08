/* =========================================
   MyPlanner — 하단 배너 · 전면 광고 (버디플래너 방식)
   - 전면 광고: 새 일정을 저장할 때마다 (고칠 때는 안 나옴, 플러스·프리미엄은 없음)
   - 아이폰·안드로이드 앱: 구글 애드몹 배너를 아래 메뉴 바로 위에 띄움
   - 웹: 카카오 애드핏 (광고 단위 ID가 있을 때만)
   - 플러스·프리미엄 회원, 시작·일정 추가·AI 비서·PRO 화면, 알람 화면·아래 시트가 열렸을 때는 숨김
   - 광고 단위 ID가 없으면 구글 공식 '테스트 광고'(Test Ad 표시)로 나옴 → 실제 수익 없음, 정책 위반 없음
   ========================================= */
const Ads = {
  // 구글이 공개한 테스트 광고 단위 (출시 전 마이플래너 애드몹 앱의 실제 ID로 교체)
  TEST_BANNER: { ios: 'ca-app-pub-3940256099942544/2934735716', android: 'ca-app-pub-3940256099942544/6300978111' },
  HIDDEN: ['welcome', 'start', 'register', 'assistant', 'pro'],
  GAP: 8,          // 메뉴와 광고 사이 간격(px)
  HEIGHT: 50,      // 애드몹 BANNER 320×50
  state: 'off',    // off | loading | shown | hidden
  pending: null,

  cfg(k) { const c = Object.assign({}, window.APP_DEFAULTS || {}, window.APP_CONFIG || {}); return c[k] || ''; },
  native() { const C = window.Capacitor; return !!(C && C.isNativePlatform && C.isNativePlatform()); },
  plugin() {
    const C = window.Capacitor;
    if (!this.native() || !(C.isPluginAvailable && C.isPluginAvailable('AdMob'))) return null; // 플러그인을 아직 안 넣은 앱에서는 아무것도 안 함
    return C.Plugins.AdMob || (C.Plugins.AdMob = C.registerPlugin('AdMob'));
  },
  platform() { const C = window.Capacitor; return (C && C.getPlatform && C.getPlatform()) === 'android' ? 'android' : 'ios'; },
  isPro() { return !!(typeof Pro !== 'undefined' && Pro.adFree && Pro.adFree()); }, // 플러스 이상이면 광고 없음
  /** 실제 광고 단위 ID가 있으면 실제 광고, 없거나 시험 모드면 테스트 광고 */
  bannerId() {
    const p = this.platform();
    const real = this.cfg(p === 'android' ? 'ADMOB_BANNER_ANDROID' : 'ADMOB_BANNER_IOS');
    // 시험 모드(ADS_TEST_MODE, 비공개 테스트 빌드)면 구글 테스트 광고 — 테스터 기기의 반복 노출로 애드몹 계정이 제한되지 않게
    const test = !real || this.cfg('ADS_TEST_MODE') === true;
    return { id: test ? this.TEST_BANNER[p] : real, testing: test };
  },
  wanted() {
    if (this.isPro()) return false;
    if (this.HIDDEN.includes(App.current)) return false;
    if (document.body.classList.contains('guide-open')) return false;   // 자동 길안내 가이드를 보는 중
    const ring = document.getElementById('ringing'), sheet = document.getElementById('sheet');
    if (ring && ring.classList.contains('show')) return false;
    if (sheet && sheet.classList.contains('show')) return false;
    return true;
  },

  /** 화면 아래에서 메뉴 윗변까지 거리 (아이폰 홈 막대 영역 제외, 애드몹 margin 기준) */
  margin() {
    let safe = 0, navTop = 0;
    try {
      const probe = document.createElement('div');
      probe.style.cssText = 'position:fixed;visibility:hidden;height:env(safe-area-inset-bottom,0px)';
      document.body.appendChild(probe); safe = probe.getBoundingClientRect().height || 0; probe.remove();
      const nav = document.getElementById('nav').getBoundingClientRect();
      navTop = window.innerHeight - nav.top;
    } catch (e) {}
    if (!navTop) navTop = Math.max(10, safe - 12) + 66;
    return Math.max(0, Math.round(navTop + this.GAP - safe));
  },

  /** 아이폰: 앱을 켜면 바로(화면이 활성화된 뒤) '추적 허용' 여부를 먼저 물음 — 애플 심사 2.1 (12/05)
   *  예전엔 첫 광고 화면에서만 물어서, 시작·로그인 화면에 머문 심사관(아이패드)은 창을 못 봤음.
   *  알림 권한 같은 다른 시스템 창과 겹치면 iOS가 이 창을 띄우지 않으므로 알림 준비보다 먼저 부름 */
  async askTracking() {
    if (this._attAsked || !this.native() || this.platform() !== 'ios') return;
    const A = this.plugin();
    if (!A || !A.trackingAuthorizationStatus || !A.requestTrackingAuthorization) return;
    this._attAsked = true;
    try {
      const capApp = window.Capacitor.Plugins && window.Capacitor.Plugins.App;
      // 앱이 아직 활성 상태가 아니면 iOS가 창을 무시함 → 활성이 될 때까지 (최대 5초) 기다림
      for (let i = 0; i < 20 && capApp && capApp.getState; i++) {
        const st = await capApp.getState().catch(() => null);
        if (!st || st.isActive) break;
        await new Promise(r => setTimeout(r, 250));
      }
      await new Promise(r => setTimeout(r, 600));   // 첫 화면이 그려진 뒤
      const t = await A.trackingAuthorizationStatus();
      if (t && t.status === 'notDetermined') await A.requestTrackingAuthorization();
    } catch (e) { console.warn('[Ads] ATT', e && e.message); }
  },

  /** 애드몹 준비 (한 번만). 아이폰은 처음 광고 전에 '추적 허용' 여부를 물음 (애플 ATT, 개인정보처리방침 2-2)
   *  허용하지 않아도 광고는 나오고, 광고 ID만 쓰지 않음 */
  async initOnce(A) {
    if (this._init) return;
    if (this.platform() === 'ios' && A.trackingAuthorizationStatus && A.requestTrackingAuthorization) {
      try {
        const t = await A.trackingAuthorizationStatus();
        if (t && t.status === 'notDetermined') await A.requestTrackingAuthorization();
      } catch (e) { console.warn('[Ads] ATT', e && e.message); }
    }
    await A.initialize({});
    this._init = true;
  },

  /** 화면이 바뀔 때마다 부름 */
  async sync() {
    const want = this.wanted();
    document.body.classList.toggle('ad-on', want && (this.state === 'shown' || this.state === 'loading' || !!this.webOn));
    const A = this.plugin();
    if (!A) return this.web(want);
    try {
      if (want) {
        if (this.state === 'off') {
          this.state = 'loading';
          await this.initOnce(A);
          const b = this.bannerId();
          await A.showBanner({ adId: b.id, adSize: 'BANNER', position: 'BOTTOM_CENTER', margin: this.margin(), isTesting: b.testing });
          this.state = 'shown';
          this.prepareInterstitial();   // 전면 광고도 미리 준비 (새 일정 저장 때 바로 나오게)
          if (!this.wanted()) { await A.hideBanner(); this.state = 'hidden'; } // 준비하는 사이 광고 없는 화면으로 갔으면
        } else if (this.state === 'hidden') { await A.resumeBanner(); this.state = 'shown'; }
      } else if (this.state === 'shown') { await A.hideBanner(); this.state = 'hidden'; }
    } catch (e) { console.warn('[Ads] 배너', e && e.message); if (this.state === 'loading') this.state = 'off'; }
    document.body.classList.toggle('ad-on', this.wanted() && this.state === 'shown');
  },

  /* ---------- 보상형 광고 (끝까지 보면 포인트, 하루 10번 — 한도는 서버가 판단) ---------- */
  TEST_REWARD: { ios: 'ca-app-pub-3940256099942544/1712485313', android: 'ca-app-pub-3940256099942544/5224354917' },
  rewardId() {
    const p = this.platform(), real = this.cfg(p === 'android' ? 'ADMOB_REWARD_ANDROID' : 'ADMOB_REWARD_IOS');
    // 시험 모드(ADS_TEST_MODE, 비공개 테스트 빌드)면 구글 테스트 광고 — 테스터 기기의 반복 노출로 애드몹 계정이 제한되지 않게
    const test = !real || this.cfg('ADS_TEST_MODE') === true;
    return { id: test ? this.TEST_REWARD[p] : real, testing: test };
  },
  async reward() {
    if (typeof Points === 'undefined' || !Points.canWatchAd()) return;
    const A = this.plugin();
    if (!A) return U.toast(this.native() ? '광고 기능을 준비하고 있어요. 다음 업데이트에서 열려요' : '광고 보고 포인트 받기는 아이폰·안드로이드 앱에서 할 수 있어요');
    if (this._rewarding) return;
    this._rewarding = true;
    try {
      await this.initOnce(A);
      if (!this._rewardHooked) {
        // 끝까지 본 경우에만 불림 → 서버에 적립 요청 (포인트는 서버 장부가 기준)
        A.addListener('onRewardedVideoAdReward', () => { this._gotReward = true; Points.onAdRewarded(); });
        this._rewardHooked = true;
      }
      this._gotReward = false;
      const r = this.rewardId(), uid = Cloud.userId();
      await A.prepareRewardVideoAd({ adId: r.id, isTesting: r.testing, ssv: uid ? { userId: uid, customData: 'mp' } : undefined });
      if (this.state === 'shown') { try { await A.hideBanner(); this.state = 'hidden'; } catch (e) {} }
      await A.showRewardVideoAd();
    } catch (e) {
      console.warn('[Ads] 보상형', e && e.message);
      U.toast('광고를 불러오지 못했어요. 잠시 뒤 다시 해 주세요');
    }
    this._rewarding = false;
    setTimeout(() => this.sync(), 600);
  },

  /* ---------- 전면 광고 (버디플래너와 같게: 새 일정을 만들 때마다, 일정을 고칠 때는 안 나옴) ---------- */
  TEST_INTERSTITIAL: { ios: 'ca-app-pub-3940256099942544/4411468910', android: 'ca-app-pub-3940256099942544/1033173712' },
  interstitialId() {
    const p = this.platform(), real = this.cfg(p === 'android' ? 'ADMOB_INTERSTITIAL_ANDROID' : 'ADMOB_INTERSTITIAL_IOS');
    const test = !real || this.cfg('ADS_TEST_MODE') === true;
    return { id: test ? this.TEST_INTERSTITIAL[p] : real, testing: test };
  },
  /** 미리 불러 두기 (보여 준 뒤에도 다음 번을 위해 다시 부름) */
  async prepareInterstitial() {
    const A = this.plugin();
    if (!A || this.isPro() || this._preparingI || this._readyI) return;
    this._preparingI = true;
    try {
      await this.initOnce(A);
      const r = this.interstitialId();
      await A.prepareInterstitial({ adId: r.id, isTesting: r.testing });
      this._readyI = true;
    } catch (e) { console.warn('[Ads] 전면 준비', e && e.message); }
    this._preparingI = false;
  },
  /** 새 일정 저장 직후 부름. 저장 안내가 먼저 보이도록 잠깐 뒤에 */
  afterCreate() {
    if (this.isPro() || !this.plugin()) return;
    setTimeout(() => this.showInterstitial(), 900);
  },
  async showInterstitial() {
    const A = this.plugin();
    if (!A || this.isPro()) return;
    const ring = document.getElementById('ringing');
    if (ring && ring.classList.contains('show')) return;   // 알람이 울리는 중이면 건너뜀
    try {
      if (!this._readyI) await this.prepareInterstitial();
      if (!this._readyI) return;
      this._readyI = false;
      await A.showInterstitial();
    } catch (e) { console.warn('[Ads] 전면', e && e.message); }
    setTimeout(() => { this.prepareInterstitial(); this.sync(); }, 600);
  },

  /** 플러스·프리미엄이 되면 광고를 아예 지움 */
  async applyPro() {
    if (!this.isPro()) return this.sync();
    const A = this.plugin();
    if (A && this.state !== 'off') { try { await A.removeBanner(); } catch (e) {} this.state = 'off'; }
    const w = document.getElementById('adfit-wrap'); if (w) w.remove(); this.webOn = false;
    document.body.classList.remove('ad-on');
  },

  /** 웹: 카카오 애드핏 (광고 단위 ID가 있을 때만) */
  web(want) {
    const unit = this.cfg('ADFIT_UNIT_ID');
    if (!unit) { document.body.classList.remove('ad-on'); return; }
    let w = document.getElementById('adfit-wrap');
    if (!w && want) {
      w = document.createElement('div'); w.id = 'adfit-wrap';
      w.innerHTML = `<ins class="kakao_ad_area" style="display:none" data-ad-unit="${unit.replace(/[^A-Za-z0-9-]/g, '')}" data-ad-width="320" data-ad-height="50"></ins>`;
      const s = document.createElement('script'); s.async = true; s.src = 'https://t1.daumcdn.net/kas/static/ba.min.js';
      w.appendChild(s); document.body.appendChild(w);
    }
    if (w) w.style.display = want ? '' : 'none';
    this.webOn = !!w && want;
    document.body.classList.toggle('ad-on', this.webOn);
  },
};
