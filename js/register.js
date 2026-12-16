/* =========================================
   MyPlanner — 일정 등록 · 수정
   도착 시간 + 이동수단 → 경로 조회 → 역산 미리보기
   ========================================= */

const Register = {
  d: null,          // 작성 중인 일정
  opts: [],         // 경로 후보 (일반 이동)
  accessOpts: [],   // 역·공항까지 경로 후보
  loading: false,

  QUICK: ['출근', '회의', '미팅', '병원', '약속', '모임', '픽업', '골프', '여행', '면접'],

  render(params = {}) {
    this._seq = (this._seq || 0) + 1; // 이전 화면에서 찾던 경로 결과는 버림
    this.loading = false;
    this._keepArrive = null;
    this._awayAuto = false;
    this.backTo = params.back || null;  // 수정 화면을 연 곳 (반복 일정의 그 회차 등)
    if (params.id && State.get(params.id) && State.get(params.id)._shared) {
      U.toast('가족이 공유한 일정은 보낸 사람만 고칠 수 있어요');
      return App.navigate('timeline', { id: params.id });
    }
    if (params.draft) {
      // 링크로 받은 일정 → 새 일정으로 확인·저장
      this.d = JSON.parse(JSON.stringify(params.draft));
      this.editing = false;
      this.opts = []; this.accessOpts = [];
      this.draw();
      if (!this.ready()) this.fetchRoutes();
      U.toast('받은 일정이에요. 확인하고 저장하세요');
      return;
    }
    if (params.id && State.get(params.id)) {
      this.d = JSON.parse(JSON.stringify(State.get(params.id)));
      this.d.repeat = this.d.repeat || { type: 'none', days: [], until: '', skipHolidays: true };
      this.d.alarm = this.d.alarm || { wake: true, nightBefore: true, preDepart: true, depart: true };
      this.editing = true;
      this.opts = []; this.accessOpts = [];
    } else if (!params.keep) {
      const st = State.settings;
      const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
      this.d = {
        id: U.uid(), title: '', titleAuto: true, date: params.date || U.ymd(tomorrow), arriveBy: '09:00',
        origin: st.home ? { ...st.home } : null, dest: null,
        mode: st.defaultMode || 'transit', prepMin: st.prepMin, bufferMin: st.bufferMin,
        route: null, trip: { accessMode: 'transit', egressMode: 'transit', departTime: '08:00', arriveTime: '10:30', international: false },
        accessRoute: null, egressRoute: null, alarm: { wake: true, nightBefore: true, preDepart: true, depart: true }, memo: '',
        repeat: { type: 'none', days: [], until: '', skipHolidays: true }, skips: [], overrides: {}
      };
      this.editing = false;
      this.opts = []; this.accessOpts = [];
    }
    if (params.insert && this.d && !params.id) {
      // 하루 동선의 빈 시간에서 '끼워 넣기': 앞 약속 끝 + 1시간을 도착 시간으로 제안 (장소를 고르면 앞 약속에서 출발로 자동 연결)
      const [h, m] = String(params.insert.end || '12:00').split(':').map(Number);
      const tot = Math.ceil((h * 60 + m + 60) / 10) * 10;
      this.d.date = params.date || this.d.date;
      this.d.arriveBy = `${U.pad(Math.floor(tot / 60) % 24)}:${U.pad(tot % 60)}`;
      U.toast('어디로 가는지 고르면 앞 약속 장소에서 출발로 맞춰 드려요');
    }
    if (params.chainFrom && this.d) { this.applyChain(params.chainFrom.place, params.chainFrom.from); U.toast('앞 일정 장소에서 출발하도록 바꿨어요. 경로를 확인하고 저장하세요'); }
    this.draw();
    if (params.id) this.fetchRoutes({ keep: true }); // 수정: 고른 경로는 그대로 두고 후보만 채움
    if (params.paste) PasteImport.open(params.text || '');
  },

  draw() {
    this.syncKind();
    const d = this.d, isTrip = Planner.isTrip(d.mode);
    const placeBtn = (field, title, emptyText, icon) => {
      const p = d[field];
      return `<button class="input place-btn ${p ? '' : 'empty'}" onclick="Register.pick('${field}','${title}')">${U.icon(icon)} ${p ? U.esc(p.name) : emptyText}</button>`;
    };
    App.setMain(`
      <header class="subhead"><button class="back" onclick="Register.back()" aria-label="뒤로"></button><h1>${this.editing ? '일정 수정' : '새 일정'}</h1><span></span></header>
      ${this.editing && Recur.isRepeating(State.get(d.id)) ? `<p class="muted small" style="margin:0 4px 12px">🔁 반복되는 모든 날에 적용돼요 · 오늘만 바꾸려면 일정 화면의 「이 날만」</p>` : ''}
      ${this.editing ? '' : `<button class="paste-cta" onclick="PasteImport.open()">
        <span class="paste-ic"><img src="img/icons/message.png" alt=""></span><span><b>받은 문자로 채우기</b><small>KTX·항공권·병원 예약 문자 붙여넣기</small></span><span class="chev">›</span>
      </button>
      <button class="paste-cta" onclick="App.navigate('multiplan',{date:'${d.date}',from:'register',fresh:true})">
        <span class="paste-ic"><img src="img/icons/timeline.png" alt=""></span><span><b>하루 일정 한 번에 짜기</b><small>갈 곳 여러 개를 순서대로 · 출발·도착 시각 자동 계산</small></span><span class="chev">›</span>
      </button>`}

      <div class="card">
        <div class="q${isTrip ? ' q-row' : ''}">${isTrip ? `<span>언제 어디로 가세요?</span>${this.kindBtn()}` : '어디로 가세요?'}</div>
        ${isTrip ? '' : `<div class="title-row">${placeBtn('dest', '목적지', '장소 검색', 'pin')}${this.kindBtn()}</div>`}
        ${isTrip ? `<div class="grid2 mt">
          <div><label class="lbl">${Recur.isRepeating(d) ? '시작 날짜' : '날짜'}</label>${this.whenBtn(true)}</div>
          <div><label class="lbl">목적지 도착 희망 (선택)</label><input type="time" class="input" value="${d.arriveBy || ''}" onchange="Register.set('arriveBy',this.value)"></div>
        </div>` : `<label class="lbl">${Recur.isRepeating(d) ? '약속 시간 (첫날)' : '약속 시간'}${Planner.isGolf(d) ? ` <small class="muted">· ${d.golf.mealBefore ? (Planner.golfPre(d.golf).rest ? '식당 도착 (식사 시작)' : '클럽하우스 도착 (식사 시작)') : '골프장 도착'}</small>` : ''}</label>${this.whenBtn(false)}
        ${d.endBy ? `<div class="end-old">끝나는 시간 ${U.esc(d.endBy)} <button class="link" onclick="Register.setEnd('')">지우기</button></div>` : (Planner.isGolf(d) ? this.golfForm() : this.stayRow())}`}
        <label class="lbl">출발할 곳${d.chained ? ' · 앞 일정에서 바로 출발' : ''}</label>
        ${this.originRow(isTrip)}
        ${d.startNow
          ? `<div class="now-on"><span><b>📍 지금 위치에서 바로 출발</b><small>기상·준비 없이 출발 알람만 울려요</small></span><button class="link" onclick="Register.stopNow()">취소</button></div>`
          : placeBtn('origin', '출발지', '출발지 검색', d.origin && State.settings.home && d.origin.name === State.settings.home.name ? 'home' : 'pin')}
        ${d.startNow ? '' : this.stayChips()}
        ${d.startNow ? '' : this.chainChips()}
        ${d.chained && !d.startNow ? `<button class="link" style="padding:8px 2px 0" onclick="Register.homeFirst()">🏠 집에 들렀다 가요 (집에서 출발로)</button>` : ''}
        ${isTrip ? `<label class="lbl">내린 뒤 갈 곳 (선택)</label>${placeBtn('dest', '목적지', '목적지 검색', 'pin')}` : ''}
      </div>

      <div class="card">
        <div class="q">어떻게 가세요?</div>
        <div class="modes one-row">${Object.entries(Planner.MODES).map(([k, m]) =>
          `<button class="mode ${d.mode === k ? 'on' : ''}" onclick="Register.set('mode','${k}')">${U.modeIcon(k, '3d')}<span>${m.short || m.label}</span></button>`).join('')}</div>
        ${isTrip && !this.editing ? `<button class="paste-cta trip-paste" onclick="PasteImport.open()">
          <span class="paste-ic"><img src="img/icons/message.png" alt=""></span><span><b>예매 문자로 바로 채우기</b><small>${d.mode === 'flight' ? '항공권' : '코레일·SRT'} 예매 문자를 붙여넣으면 역·시각이 들어가요</small></span><span class="chev">›</span>
        </button>` : ''}
        ${isTrip ? this.tripForm() : ''}
        <div id="routeBox">${this.routeBox()}</div>
        <div id="preview">${this.preview()}</div>
      </div>

      <div class="card">
        <div class="q">준비는 얼마나 걸려요?</div>
        <div class="seg one-row">${(d.chained || d.startNow || this.away() ? [0, 20, 30, 45, 60, 90, 120] : [20, 30, 45, 60, 90, 120]).map(v => `<button class="${+d.prepMin === v ? 'on' : ''}" onclick="Register.set('prepMin',${v})">${v ? (v < 60 || v % 60 ? v + '분' : `${v / 60}시간`) : '바로'}</button>`).join('')}</div>
        <label class="lbl">약속보다 일찍 도착 (여유)</label>
        <div class="seg one-row">${[0, 5, 10, 20, 30].map(v => `<button class="${+d.bufferMin === v ? 'on' : ''}" onclick="Register.set('bufferMin',${v})">${v ? v + '분' : '없음'}</button>`).join('')}</div>
        ${this.repeatForm()}
      </div>

      <div class="card">
        <label class="lbl q-lbl">메모</label>
        <textarea class="input" rows="2" placeholder="챙길 것, 참고할 내용" oninput="Register.d.memo=this.value">${U.esc(d.memo || '')}</textarea>
      </div>

      <div class="cta-bar"><button class="btn primary big" id="regSave" onclick="Register.save()">⏰ 저장하고 알람 켜기</button></div>
    `);
  },

  /* ---------- 끝나고 집에 가는 길 · 막차 ---------- */
  HOME_MODES: ['transit', 'car', 'taxi', 'walk'],

  goHomeForm() {
    const d = this.d;
    if (Planner.isTrip(d.mode)) return '';
    const gh = d.goHome || {};
    const home = State.settings.home;
    const can = !!d.endBy && !!d.dest;
    let body = '';
    if (gh.on && can) {
      const r = gh.route;
      let plan = null;
      try { if (this.ready()) plan = Planner.compute(d); } catch (e) {}
      body = `
        <div class="seg">${this.HOME_MODES.map(k => `<button class="${(gh.mode || 'transit') === k ? 'on' : ''}" onclick="Register.setHome('mode','${k}')">${U.modeIcon(k)} ${Planner.MODES[k].label}</button>`).join('')}</div>
        <div class="gh-res">${this.homeLoading ? '🔎 집까지 경로를 찾는 중…'
          : r ? `${U.esc((d.dest && d.dest.name) || '')} → 집 <b>${U.durLabel(r.travelMin)}</b>${U.routeRest(r.summary) ? ` <small>${U.esc(U.routeRest(r.summary))}</small>` : ''}${plan && plan.homeAt ? `<br>${U.esc(d.endBy)}에 끝나면 <b>${U.hm(plan.homeAt)}</b> 집 도착` : ''}`
          : `<button class="link" onclick="Register.fetchHome()">🔎 집까지 경로 찾기</button>`}</div>
        ${(gh.mode || 'transit') === 'transit' ? `
          <div class="grid2 mt">
            <div><label class="lbl">막차 시간 (선택)</label><input type="time" class="input" value="${gh.lastTime || ''}" onchange="Register.setHome('lastTime',this.value)"></div>
            <div class="end-hint"><button class="link" style="padding:0" onclick="Register.checkLast()">🗺️ 카카오맵에서<br>막차 확인하기</button></div>
          </div>
          ${plan && plan.lastLeaveAt ? `<div class="gh-res">🚇 막차를 타려면 늦어도 <b>${U.hm(plan.lastLeaveAt)}</b>에 나서야 해요 · 15분 전에 알람</div>` : ''}` : ''}`;
    }
    return `<div class="card">
      <div class="q">끝나고 집에 갈 때</div>
      <label class="toggle-row"><span class="tr-2">집에 가는 시간도 알려 주기<small>${!d.endBy ? '위에서 끝나는 시간을 넣으면 켤 수 있어요' : !home ? '마이에서 집 주소를 넣으면 정확해요' : '일정이 끝나면 집 도착 시각과 함께 알려 드려요'}</small></span>
        <input type="checkbox" ${gh.on && can ? 'checked' : ''} ${can ? '' : 'disabled'} onchange="Register.toggleHome(this.checked)"></label>
      ${body}
    </div>`;
  },

  setEnd(v) {
    this.d.endBy = v;
    if (!v && this.d.goHome) this.d.goHome.on = false;
    this.draw();
  },

  toggleHome(on) {
    const d = this.d;
    d.goHome = { mode: d.mode === 'car' ? 'car' : 'transit', route: null, lastTime: '', ...(d.goHome || {}), on };
    this.draw();
    if (on && !d.goHome.route) this.fetchHome();
  },

  setHome(k, v) {
    const gh = this.d.goHome;
    gh[k] = v;
    this.draw();
    if (k === 'mode') { gh.route = null; this.fetchHome(); }
  },

  homePlace() {
    return State.settings.home || (this.d.chained ? null : this.d.origin);
  },

  async fetchHome() {
    const d = this.d, gh = d.goHome, home = this.homePlace();
    if (!gh || !d.dest) return;
    if (!home) return U.toast('마이에서 집 주소를 먼저 넣어 주세요.');
    this.homeLoading = true; this.draw();
    try {
      const list = await Routes.options(Planner.endPlace(d) || d.dest, home, gh.mode || 'transit', null);
      gh.route = list[0] || null;
      gh.to = { name: home.name, address: home.address || '', lat: home.lat, lng: home.lng };
    } catch (e) { U.toast('집까지 경로를 찾지 못했어요.'); }
    this.homeLoading = false;
    this.draw();
  },

  checkLast() {
    const home = this.homePlace();
    if (!this.d.dest || !home) return;
    Routes.openNav('kakao', 'transit', this.d.dest, home);
  },

  back() {
    // 새 일정을 쓰다가 뒤로 가면 한 번 묻기 (입력이 말없이 사라지지 않게)
    if (!this.editing && this.d && (this.d.dest || (this.d.title || '').trim()) && !confirm('작성 중인 일정을 버릴까요?')) return;
    const to = this.backTo;
    if (to && to.screen) return App.navigate(to.screen, to.params || {});
    if (this.editing && this.d) return App.navigate('timeline', { id: this.d.id });
    App.navigate('home');
  },

  /** 같은 날 앞 일정이 있으면 '그 장소에서 바로 출발' 버튼 */
  chainChips() {
    const d = this.d;
    if (!d || !d.date || typeof DayPlan === 'undefined' || Recur.isRepeating(d)) return ''; // 반복 전체에 적용되면 안 됨 (하루 동선에서 그날만)
    const mine = Planner.isTrip(d.mode) ? (d.trip.departTime || '23:59') : (d.arriveBy || '23:59');
    const before = State.byDate(d.date).filter(o => (o.baseId || o.id) !== d.id).map(o => ({ s: o, plan: Planner.compute(o) }))
      .filter(x => DayPlan.placeOf(x) && U.hm(DayPlan.startOf(x)) < mine && !DayPlan.near(DayPlan.placeOf(x), d.origin));
    if (!before.length) return '';
    return `<div class="chips">${before.slice(-2).map(x => `<button class="chip" onclick="Register.chainFrom('${x.s.occId || x.s.id}')">${U.icon('pin')} ${U.esc(DayPlan.placeOf(x).name)}에서 <small style="opacity:.7">(${U.hasPlace(x.s.title, DayPlan.placeOf(x).name) ? '앞 일정' : U.esc(x.s.title)} 뒤)</small></button>`).join('')}</div>`;
  },

  chainFrom(occId) {
    const o = Recur.resolve(occId);
    const place = o && DayPlan.placeOf({ s: o });
    if (!place) return;
    this.applyChain(place, o.baseId || o.id);
    U.toast('앞 일정에서 바로 출발해요. 기상 알람 대신 출발 알람만 울려요');
    this.draw();
    this.fetchRoutes();
  },

  applyChain(place, fromId) {
    const d = this.d;
    d.origin = { name: place.name, address: place.address || '', lat: place.lat, lng: place.lng };
    d.chained = { from: fromId };
    d.prepMin = 0;
    d.alarm = { ...d.alarm, wake: false, nightBefore: false };
    d.route = null; d.accessRoute = null; this.opts = []; this.accessOpts = [];
  },

  /* ---------- 일정 종류 (12/02 개편) ----------
     '무슨 일정이에요?' 이름 칸은 없앰 → 장소 검색 오른쪽 [종류 ▾] 하나로.
     고르면 버튼 글자가 그 종류로 바뀌고, 일정 이름은 '장소 + 종류'로 자동 (예: 더헤븐CC 라운딩).
     장소·이름을 보고 종류를 알아서 맞춤 (골프장 → 골프, 병원·의원 → 병원, '연말 파티' → 모임). 직접 고르면 그게 우선 */
  KIND_TITLE: { 출근: '출근', 등교: '등교', 회의: '회의', 미팅: '미팅', 병원: '진료', 약속: '약속', 모임: '모임', 골프: '라운딩', 여행: '여행', 면접: '면접', 픽업: '픽업' },
  KIND_RULES: [
    ['골프', /골프|라운딩|티업|티오프|컨트리\s*클럽|country\s*club|\bC\.?C\b|CC$|\bG\.?C\b/i],
    ['면접', /면접/],
    ['병원', /병원|의원|클리닉|치과|한의원|내과|외과|소아과|피부과|안과|이비인후과|산부인과|정형외과|비뇨|검진|진료|의료|보건소/],
    ['모임', /모임|파티|회식|동창회|송년|망년|신년회|연말|생일|돌잔치|결혼식|웨딩|연회|뷔페|술집|호프|이자카야|컨벤션/],
    ['회의', /회의|워크숍|세미나|컨퍼런스/],
    ['미팅', /미팅|거래처|상담/],
    ['여행', /여행|공항|호텔|리조트|펜션|캠핑/],
    // 12/05: 잠깐 들르는 일정 → 기본 머무는 시간 10분 (Planner.KIND_STAY)
    ['픽업', /픽업|하원|마중|데리러|유치원|어린이집/]
  ],
  /** 이름·장소로 종류 추측 ('' = 모름) */
  guessKind(d) {
    const st = State.settings, w = (st.places || {})['회사'];
    if (d.dest && w && Math.abs(d.dest.lat - w.lat) < 0.0005 && Math.abs(d.dest.lng - w.lng) < 0.0005) return '출근';
    const text = [d.titleAuto ? '' : d.title, d.dest && d.dest.name, d.dest && d.dest.cat].filter(Boolean).join(' ');
    const hit = this.KIND_RULES.find(([, re]) => re.test(text));
    return hit ? hit[0] : '';
  },
  /** 자동 이름: '더헤븐CC 라운딩', '서울대병원 진료', 출근·등교는 그대로 */
  autoTitle(d) {
    const place = d.dest ? String(d.dest.name || '').replace(/\s*\d+번\s*출구$/, '').trim()
      : (d.trip && d.trip.arriveStation && d.trip.arriveStation.name) || '';
    const k = d.kind, w = k ? this.KIND_TITLE[k] || k : '';
    if (k === '출근' || k === '등교') return w;
    if (!place) return w || (Planner.isTrip(d.mode) ? (d.mode === 'flight' ? '비행기' : '기차') : '');
    if (Planner.isTrip(d.mode) && !d.dest) return `${place}${w ? ' ' + w : (d.mode === 'flight' ? ' 비행기' : ' 기차')}`;
    return w ? `${place} ${w}` : place;
  },
  /** 종류·이름 다시 맞춤: 직접 고른 종류는 그대로, 이름은 자동 이름일 때만 바꿈 */
  syncKind() {
    const d = this.d;
    if (!d) return;
    if (!d.kindSet) { const g = this.guessKind(d); if (g) d.kind = g; else if (d.kindAuto !== false) delete d.kind; }
    if (!d.title || d.titleAuto) { d.title = this.autoTitle(d); d.titleAuto = true; }
    // 골프: 티오프·식사 칸 준비 (제목에 '티오프 12:20'이 있으면 그 시각)
    if (d.kind === '골프' && !Planner.isTrip(d.mode) && !(d.golf && d.golf.teeOff)) {
      const m = String(d.title || '').match(/티\s*(?:오프|업)\s*(\d{1,2})[:시]\s*(\d{2})?/);
      const fromTitle = m ? `${String(m[1]).padStart(2, '0')}:${m[2] || '00'}` : '';
      d.golf = { teeOff: fromTitle || Planner.hmAdd(d.arriveBy || '09:00', Planner.GOLF_EARLY_MIN), mealBefore: false, mealAfter: false, meetSet: !!fromTitle };
    }
  },

  /* ---------- 머무는 시간 · 골프 (12/03) ---------- */
  STAYS: [30, 60, 90, 120, 180, 300],
  durShort(v) { return v < 60 ? v + '분' : v % 60 ? `${Math.floor(v / 60)}시간 ${v % 60}분`.replace(/^1시간 30분$/, '1.5시간') : v / 60 + '시간'; },
  /** '얼마나 있다 나와요?' — 안 고르면 종류 기본값 (출근 9시간 · 모임 2시간 · 나머지 1시간) */
  stayRow() {
    const d = this.d, picked = Number(d.stayMin) > 0 ? Number(d.stayMin) : 0, auto = Planner.KIND_STAY[d.kind] || Planner.DEFAULT_STAY;
    const end = d.arriveBy ? Planner.hmAdd(d.arriveBy, picked || auto) : '';
    return `<label class="lbl">머무는 시간 <small class="muted">${picked ? `· ${end}까지` : `· 안 고르면 ${this.durShort(auto)}${end ? ` (${end}까지)` : ''}`}</small></label>
      <div class="seg one-row">${this.STAYS.map(v => `<button class="${picked === v ? 'on' : ''}" onclick="Register.setStayMin(${v})">${this.durShort(v)}</button>`).join('')}</div>`;
  },
  setStayMin(v) { this.d.stayMin = Number(this.d.stayMin) === v ? 0 : v; this.draw(); },
  /** 골프: 티오프 · 라운딩 전/후 식사 → 약속(도착) 시간 자동 */
  golfForm() {
    const d = this.d, g = d.golf, end = Planner.endHM(d);
    return `<div class="golf-box">
      <div class="golf-row">
        <div><label class="lbl">티오프</label><input type="time" class="input" value="${U.esc(g.teeOff)}" onchange="Register.setGolf('teeOff', this.value)"></div>
        <div><label class="lbl">끝나는 시간 (예상)</label><div class="input ro">${end || '-'}</div></div>
      </div>
      <label class="lbl">식사</label>
      <div class="seg one-row">
        <button class="${g.mealBefore ? 'on' : ''}" onclick="Register.setGolf('mealBefore', ${!g.mealBefore})">라운딩 전 식사</button>
        <button class="${g.mealAfter ? 'on' : ''}" onclick="Register.setGolf('mealAfter', ${!g.mealAfter})">라운딩 후 식사</button>
      </div>
      ${g.mealBefore ? this.preMealForm() : ''}
      ${g.mealAfter ? this.postMealForm() : ''}
      <p class="muted small" style="margin:6px 2px 0">라운딩 ${Planner.GOLF_ROUND_MIN / 60}시간 기준 · ${g.mealBefore ? '약속 시간은 식사 시작 시각 · 바꾸면 위 약속 시간도 같이 바뀌어요' : g.meetSet ? '약속 시간은 직접 고른 시각' : '약속 시간은 티오프 1시간 전으로 자동'}</p>
    </div>`;
  },
  /** 라운딩 전 식사: 어디서(클럽하우스/다른 식당) · 식사 시작 · 식사 시간 (12/03) */
  preMealForm() {
    const d = this.d, g = d.golf, raw = g.pre || {}, p = Planner.golfPre(g);
    const start = d.arriveBy || Planner.golfMeet(g), mealEnd = Planner.hmAdd(start, p.min);
    const flow = p.rest
      ? `<b>${start}</b> 식당 도착·식사 → <b>${mealEnd}</b> 식당 출발 → <b>${Planner.hmAdd(mealEnd, p.legMin)}</b> 골프장 도착 (${p.legMin}분) → <b>${g.teeOff}</b> 티오프`
      : `<b>${start}</b> 클럽하우스 도착·식사 → <b>${mealEnd}</b> 식사 끝 → <b>${g.teeOff}</b> 티오프`;
    const late = (p.rest ? Planner.hmAdd(mealEnd, p.legMin) : mealEnd) > g.teeOff && start < g.teeOff;
    return `<div class="pre-meal">
      <b class="pm-t">라운딩 전 식사</b>
      <label class="lbl">어디서 먹어요?</label>
      <div class="seg one-row"><button class="${raw.where !== 'rest' ? 'on' : ''}" onclick="Register.setPre('where','club')">골프장 클럽하우스</button><button class="${raw.where === 'rest' ? 'on' : ''}" onclick="Register.setPre('where','rest')">다른 식당</button></div>
      ${raw.where === 'rest' ? `<button class="input pm-place" onclick="Register.pickPreMeal()">${raw.place ? `📍 <b>${U.esc(raw.place.name)}</b>${raw.legMin ? `<small>골프장까지 ${raw.legMin}분</small>` : ''}` : '<span class="muted">📍 식당 고르기 (골프장 근처 먼저)</span>'}</button>` : ''}
      <div class="pm-row">
        <div><label class="lbl">식사 시작</label><input type="time" class="input" value="${U.esc(start)}" onchange="Register.setPre('start', this.value)"></div>
        <div><label class="lbl">식사 시간</label><div class="seg pm-min">${[40, 60, 90].map(m => `<button class="${p.min === m ? 'on' : ''}" onclick="Register.setPre('min', ${m})">${m}분</button>`).join('')}</div></div>
      </div>
      <div class="pm-flow${late ? ' warn' : ''}">${flow}${late ? '<br>⚠️ 티오프에 늦어요. 식사 시작을 앞당겨 주세요.' : ''}</div>
    </div>`;
  },
  /** 라운딩 후 식사: 어디서 · 식사 시작 · 식사 시간 (12/03) */
  postMealForm() {
    const g = this.d.golf, raw = g.post || {}, p = Planner.golfPost(g);
    const end = Planner.hmAdd(p.start, p.min);
    const go = p.rest ? Planner.hmAdd(p.start, -p.legMin) : '';
    const tight = p.rest ? go < p.roundEnd : p.start < p.roundEnd;
    const flow = p.rest
      ? `<b>${p.roundEnd}</b> 라운딩 끝 → <b>${tight ? p.roundEnd : go}</b> 식당으로 출발 (${p.legMin}분) → <b>${p.start}</b> 식사 → <b>${end}</b> 식사 끝`
      : `<b>${p.roundEnd}</b> 라운딩 끝 → <b>${p.start}</b> 클럽하우스 식사 → <b>${end}</b> 식사 끝`;
    return `<div class="pre-meal">
      <b class="pm-t">라운딩 후 식사</b>
      <label class="lbl">어디서 먹어요?</label>
      <div class="seg one-row"><button class="${raw.where !== 'rest' ? 'on' : ''}" onclick="Register.setPost('where','club')">골프장 클럽하우스</button><button class="${raw.where === 'rest' ? 'on' : ''}" onclick="Register.setPost('where','rest')">다른 식당 (뒤풀이)</button></div>
      ${raw.where === 'rest' ? `<button class="input pm-place" onclick="Register.pickPostMeal()">${raw.place ? `📍 <b>${U.esc(raw.place.name)}</b>${raw.legMin ? `<small>골프장에서 ${raw.legMin}분</small>` : ''}` : '<span class="muted">📍 식당 고르기 (골프장 근처 먼저)</span>'}</button>` : ''}
      <div class="pm-row">
        <div><label class="lbl">식사 시작 <small class="muted">${p.startSet ? '· 직접 고른 시각' : '· 라운딩 끝나는 대로'}</small></label><input type="time" class="input" value="${U.esc(p.start)}" onchange="Register.setPost('start', this.value)"></div>
        <div><label class="lbl">식사 시간</label><div class="seg pm-min">${[60, 90, 120].map(m => `<button class="${p.min === m ? 'on' : ''}" onclick="Register.setPost('min', ${m})">${m < 120 ? m + '분' : '2시간'}</button>`).join('')}</div></div>
      </div>
      <div class="pm-flow${tight ? ' warn' : ''}">${flow}${tight ? '<br>⚠️ 라운딩이 끝나기 전이에요. 식사 시작을 늦춰 주세요.' : ''}</div>
    </div>`;
  },
  setPost(k, v) {
    const d = this.d, g = d.golf = { ...(d.golf || {}) };
    const post = g.post = { ...(g.post || {}), [k]: v };
    if (k === 'start' && !/^\d\d:\d\d$/.test(v || '')) delete post.start;
    if (k === 'where' && v === 'rest' && !post.place) { this.draw(); return this.pickPostMeal(); }
    if (k === 'where') { delete post.start; if (d.goHome && d.goHome.on) { d.goHome.route = null; this.fetchHome(); } }
    this.draw();
  },
  pickPostMeal() {
    const d = this.d, c = d.dest;
    PlacePicker.open('라운딩 후 식당', async p => {
      const g = d.golf = { ...(d.golf || {}) };
      g.post = { ...(g.post || {}), where: 'rest', place: { name: p.name, address: p.address || '', lat: p.lat, lng: p.lng } };
      delete g.post.start;
      let leg = 0;
      if (c && c.lat) {
        try { const r = await Routes.options(c, p, 'car', null); leg = r && r[0] && r[0].travelMin ? Math.round(r[0].travelMin) : 0; } catch (e) {}
        if (!leg) leg = Math.max(5, Math.round(DayPlan.distM(p, c) / 1000 * 1.3 / 40 * 60) + 3);
      }
      g.post.legMin = leg || 20;
      this.draw();
      if (d.goHome && d.goHome.on) { d.goHome.route = null; this.fetchHome(); }
    }, { allowHome: false, near: c && c.lat ? { lat: c.lat, lng: c.lng, address: c.address || '', label: '골프장' } : null });
  },
  setPre(k, v) {
    const d = this.d, g = d.golf = { ...(d.golf || {}) };
    const pre = g.pre = { ...(g.pre || {}), [k]: v };
    if (k === 'start') {
      if (!/^\d\d:\d\d$/.test(v || '')) return this.draw();
      g.meetSet = true;
      return this.set('arriveBy', v);
    }
    if (k === 'where' && v === 'rest' && !pre.place) { this.draw(); return this.pickPreMeal(); }
    if (k === 'where') { d.route = null; this.opts = []; }
    if (!g.meetSet) { const meet = Planner.golfMeet(g); if (meet !== d.arriveBy) { this.set('arriveBy', meet); return k === 'where' ? this.fetchRoutes() : undefined; } }
    this.draw();
    if (k === 'where') this.fetchRoutes();
  },
  pickPreMeal() {
    const d = this.d, c = d.dest;
    PlacePicker.open('라운딩 전 식당', async p => {
      const g = d.golf = { ...(d.golf || {}) };
      g.pre = { ...(g.pre || {}), where: 'rest', place: { name: p.name, address: p.address || '', lat: p.lat, lng: p.lng } };
      // 식당 → 골프장 (자가용): 경로를 찾고, 안 되면 거리로 어림
      let leg = 0;
      if (c && c.lat) {
        try { const r = await Routes.options(p, c, 'car', null); leg = r && r[0] && r[0].travelMin ? Math.round(r[0].travelMin) : 0; } catch (e) {}
        if (!leg) leg = Math.max(5, Math.round(DayPlan.distM(p, c) / 1000 * 1.3 / 40 * 60) + 3);
      }
      g.pre.legMin = leg || 20;
      d.route = null; this.opts = [];
      if (!g.meetSet) d.arriveBy = Planner.golfMeet(g);
      this.draw(); this.fetchRoutes();
    }, { allowHome: false, near: c && c.lat ? { lat: c.lat, lng: c.lng, address: c.address || '', label: '골프장' } : null });
  },
  setGolf(k, v) {
    const d = this.d, g = d.golf = { ...(d.golf || {}), [k]: v };
    // 라운딩 전 식사를 켜거나 끄면 약속 시간을 식사 시작(또는 티오프 1시간 전)으로 다시 맞춤 — 직접 골라 둔 시각이 식사와 안 맞을 수 있어서
    if (k === 'mealBefore') { g.meetSet = false; if (g.pre && g.pre.where === 'rest') { d.route = null; this.opts = []; const meet = Planner.golfMeet(g); d.arriveBy = meet; this.draw(); return this.fetchRoutes(); } }
    if (k === 'teeOff' && !/^\d\d:\d\d$/.test(v || '')) { g.teeOff = Planner.hmAdd(d.arriveBy || '09:00', 60); return this.draw(); }
    if (!g.meetSet) { const meet = Planner.golfMeet(g); if (meet !== d.arriveBy) return this.set('arriveBy', meet); }
    this.draw();
  },

  kindBtn() {
    const k = this.d.kind;
    return `<button type="button" class="input kind-btn${k ? ' on' : ''}" onclick="Register.kindMenu(this)" aria-haspopup="listbox" aria-label="일정 종류">${k ? U.esc(k) : '종류'} <span aria-hidden="true">▾</span></button>`;
  },


  kindMenu(btn) {
    const old = document.getElementById('kindMenu');
    if (old) { old.remove(); return; }
    const m = document.createElement('div');
    m.id = 'kindMenu'; m.className = 'kind-menu'; m.setAttribute('role', 'listbox');
    m.innerHTML = this.QUICK.map(q => `<button type="button" role="option" class="${this.d.kind === q ? 'on' : ''}" onclick="document.getElementById('kindMenu').remove();Register.quick('${q}')">${q}</button>`).join('');
    btn.parentElement.appendChild(m);
    // 종류가 10개(모임·골프 추가)라 아래쪽 '저장하고 알람 켜기' 버튼에 마지막 줄이 가려짐 → 다 보이게 살짝 올림 (12/02)
    try {
      const bar = document.querySelector('.save-bar, .cta-bar, .bottom-bar, .fixed-bottom');
      const limit = bar ? bar.getBoundingClientRect().top - 8 : window.innerHeight - 100;
      const over = m.getBoundingClientRect().bottom - limit;
      if (over > 0) window.scrollBy({ top: over, behavior: 'smooth' });
    } catch (e) {}
    setTimeout(() => document.addEventListener('click', function off(e) {
      if (!m.contains(e.target) && e.target !== btn) { m.remove(); document.removeEventListener('click', off, true); }
    }, true), 0);
  },

  /** 출발할 곳 한 줄: 집 · 회사 · 지정한 곳 · 바로 출발 (11-24) */
  originRow(isTrip) {
    const d = this.d, st = State.settings, places = st.places || {};
    const near = (a, b) => a && b && isFinite(a.lat) && Math.abs(a.lat - b.lat) < 0.0005 && Math.abs(a.lng - b.lng) < 0.0005;
    const isHome = !d.startNow && near(d.origin, st.home), isWork = !d.startNow && near(d.origin, places['회사']);
    const isMine = !d.startNow && !isHome && !isWork && Object.keys(places).some(k => k !== '회사' && near(d.origin, places[k]));
    const b = (on, act, ic, label) => `<button type="button" class="${on ? 'on' : ''}" onclick="${act}"><span aria-hidden="true">${ic}</span>${label}</button>`;
    return `<div class="origin-row">
      ${b(isHome, "Register.originHome()", '🏠', '집')}
      ${b(isWork, "Register.originSaved('회사')", '🏢', '회사')}
      ${b(isMine, 'Register.originMine()', '⭐', '지정한 곳')}
      ${isTrip ? '' : b(!!d.startNow, 'Register.startNow()', '📍', '바로 출발')}
    </div>`;
  },
  _useOrigin(p) {
    const d = this.d;
    if (d.startNow) { d.startNow = false; delete d.leftAt; const st = State.settings; d.prepMin = st.prepMin; d.alarm = { ...d.alarm, wake: true, nightBefore: true }; }
    d.origin = { ...p };
    d.route = null; d.accessRoute = null; this.opts = []; this.accessOpts = []; this.taxiAlt = null;
    this.unchain(); this.awayCheck();
    this.draw(); this.fetchRoutes();
  },
  originHome() {
    const h = State.settings.home;
    if (h) return this._useOrigin(h);
    PlacePicker.open('집 주소', p => { State.settings.home = { name: p.name, address: p.address || '', lat: p.lat, lng: p.lng }; State.save(); U.toast('집으로 저장했어요'); this._useOrigin(p); });
  },
  originSaved(name) {
    const p = (State.settings.places || {})[name];
    if (p) return this._useOrigin(p);
    PlacePicker.open(`${name} 주소`, q => { this._savePlace(name, q); U.toast(`${name}(으)로 저장했어요`); this._useOrigin(q); });
  },
  _savePlace(name, p) {
    State.settings.places = State.settings.places || {};
    State.settings.places[name] = { name: p.name, address: p.address || '', lat: p.lat, lng: p.lng };
    State.save();
  },
  /** 지정한 곳: 저장해 둔 곳(회사 말고) 목록 + 새로 지정하기 */
  originMine() {
    const places = State.settings.places || {}, names = Object.keys(places).filter(k => k !== '회사');
    Sheet.open(`<div class="sheet-head"><b>지정한 곳에서 출발</b><button class="x" aria-label="닫기" onclick="Sheet.close()">✕</button></div>
      ${names.map(n => `<button class="input place-btn" style="margin-bottom:8px" onclick="Sheet.close();Register.originSaved('${U.esc(n).replace(/'/g, '&#39;')}')">⭐ <b>${U.esc(n)}</b> <small class="muted">${U.esc(places[n].name || '')}</small></button>`).join('')}
      <button class="btn big" style="width:100%" onclick="Sheet.close();Register.addMine()">+ 새로 지정하기</button>
      <p class="muted small" style="margin-top:8px">예: 친구 집, 부모님 댁, 단골 카페</p>`);
  },
  addMine() {
    PlacePicker.open('지정할 곳', p => {
      Sheet.open(`<div class="sheet-head"><b>이름을 붙여 주세요</b><button class="x" aria-label="닫기" onclick="Sheet.close()">✕</button></div>
        <p class="muted small">📍 ${U.esc(p.name)}</p>
        <input class="input" id="mineName" maxlength="12" placeholder="예: 친구 집" value="">
        <button class="btn primary big" style="width:100%;margin-top:10px" onclick="Register._addMineSave()">저장하고 여기서 출발</button>`);
      this._minePlace = p;
      setTimeout(() => { const i = document.getElementById('mineName'); if (i) i.focus(); }, 50);
    });
  },
  _addMineSave() {
    const i = document.getElementById('mineName'), p = this._minePlace;
    const name = ((i && i.value) || '').trim() || (p && p.name) || '';
    if (!p || !name) return;
    if (/^(집|home|회사)$/i.test(name)) return U.toast('집·회사는 위 버튼으로 바꿔 주세요');
    this._savePlace(name, p);
    Sheet.close();
    U.toast(`'${name}'(으)로 저장했어요`);
    this._useOrigin(p);
  },

  /** '도착 일시' 한 칸: 날짜(월·일·요일)와 시간을 한 창에서 고름 (11-24 시안 1·2). 기차·비행기는 날짜만 */
  whenBtn(dateOnly) {
    const d = this.d, lab = TimePick.whenLabel(d.date, dateOnly ? '' : d.arriveBy);
    const [tag, rest] = lab.includes(' · ') ? lab.split(' · ') : ['', lab];
    return `<button type="button" class="input when-btn" onclick="Register.pickWhen(${dateOnly})">
      <span>${tag ? `<small>${tag}</small>` : ''}<b>${U.esc(rest)}</b></span><span class="when-ic" aria-hidden="true">🗓</span></button>`;
  },
  pickWhen(dateOnly) {
    const d = this.d;
    TimePick.openWhen({ date: d.date, time: d.arriveBy, dateOnly, fresh: !this.editing, title: dateOnly ? '날짜' : '도착 일시',
      preview: dateOnly ? null : v => this.whenPreview(v),
      onPick: ({ date, time }) => {
        if (!dateOnly && time && time !== d.arriveBy) { d.arriveBy = time; if (d.golf) d.golf = { ...d.golf, meetSet: true }; }   // 골프: 약속 시간을 직접 고르면 티오프로 다시 안 바꿈
        if (date !== d.date) this.set('date', date);
        else this.set('arriveBy', d.arriveBy);
      } });
  },

  /** 경로 칸 숫자: 홈·타임라인과 같은 값 (그 시각 출퇴근 걷기·버스 보정 반영). 계산 못 하면 원래 값 */
  shownMin(r, isTrip) {
    const d = this.d;
    try {
      if (!isTrip && d && d.mode === 'transit' && d.date && /^\d{1,2}:\d{2}$/.test(d.arriveBy || '')) {
        const a = Planner.transitAdjust(r, Planner.at(d.date, d.arriveBy), { ...d, route: r });
        if (a && Number(a.travelMin) > 0) return a.travelMin;
      }
    } catch (e) {}
    return r.travelMin;
  },

  /** 도착 일시 바퀴 아래 한 줄: '기상 06:31 · 출발 07:01 · 07:50 도착 (버스·지하철 44분)' (11-25 시안 5)
   *  지금 고르는 날짜·시각으로 바꾼 사본으로 계산 (저장 값은 그대로). 경로가 아직 없으면 '' → 줄 숨김.
   *  기상 알람을 껐거나 준비 0분·앞 일정에서 이어서면 기상 없이 '출발 · 도착'만 */
  whenPreview({ date, time } = {}) {
    const d = this.d;
    if (!d || Planner.isTrip(d.mode) || !time || !date) return '';
    const c = { ...d, date, arriveBy: time };
    if (!(c.origin && c.dest && c.route)) return '';
    let plan;
    try { plan = Planner.compute(c); } catch (e) { return ''; }
    if (!plan || plan.invalid || !plan.departAt || !plan.arriveAt) return '';
    // 12/05: 괄호 안은 홈·타임라인과 같은 '이동 시간'(경로 시간)으로 — 주차·여유까지 더한 값이면 숫자가 달라 보임
    // 12-16: 홈과 같은 숫자 — 출퇴근 시간 걷기·버스 보정까지 한 값(plan.route) (등록 '19분' → 홈 '23분'이던 문제)
    const rt = (plan.route && Number(plan.route.travelMin) > 0) ? plan.route : c.route;
    const min = Number(rt.travelMin) > 0 ? Math.round(Number(rt.travelMin)) : Math.max(0, Math.round((plan.arriveAt - plan.departAt) / 60000));
    const mode = (Planner.MODES[d.mode] || {}).label || '';
    const wake = !plan.chained && !(d.alarm && d.alarm.wake === false) && +d.prepMin > 0 && plan.wakeAt < plan.departAt;
    return `${wake ? `<b>${Planner.wakeWord(plan)} ${U.hm(plan.wakeAt)}</b> · ` : ''}출발 ${U.hm(plan.departAt)} · ${U.hm(plan.arriveAt)} 도착${mode ? ` <span>(${U.esc(mode)} ${min}분)</span>` : ''}`;
  },

  /** 날짜 칸 옆 '오늘'·'내일' (오전 11시가 지나 새 일정을 열면 '오늘'을 살짝 강조 — 값은 그대로 내일) */
  dateChips() {
    const d = this.d, today = U.today(), tmr = Recur.shift(today, 1);
    const hint = !this.editing && d.date === tmr && new Date().getHours() >= 11;
    const chip = (v, label, extra = '') => `<button class="chip ${d.date === v ? 'on' : extra}" onclick="Register.set('date','${v}')">${label}</button>`;
    return `<div class="date-chips">${chip(today, '오늘', hint ? 'hint' : '')}${chip(tmr, '내일')}</div>`;
  },

  /** 출발지가 집(300m)에서 먼 곳인지 — 준비 '바로 출발' 칸을 보여 줌 */
  away() {
    return typeof DayPlan !== 'undefined' && !this.d.chained && !this.d.startNow && DayPlan.awayFromHome(this.d.origin);
  },

  /** 출발지·목적지가 거의 같을 때 이어서 갈 앞 일정 */
  samePrev() {
    const d = this.d;
    if (!d || Recur.isRepeating(d)) return null;
    return DayPlan.prevForHome(d) || DayPlan.prevFor(d);
  },
  chainSame() {
    const prev = this.samePrev();
    if (!prev) return U.toast('이어서 갈 앞 일정이 없어요');
    DayPlan.chainTo(this.d, prev);
    this.opts = []; this.accessOpts = []; this._awayAuto = false;
    U.toast(`'${prev.s.title}' 끝나고 ${prev.place.name}에서 바로 출발로 맞췄어요`);
    this.draw(); this.fetchRoutes();
  },

  /** 출발지를 직접 고르면 '이어서 출발'을 풀고 기본값으로 */
  /** 급한 약속: 지금 있는 곳(휴대폰 위치)에서 바로 출발 — 기상·준비·전날 안내 없이 출발 알람만 */
  startNow() {
    if (!navigator.geolocation) return U.toast('위치를 쓸 수 없어요. 출발지를 직접 골라 주세요.');
    U.toast('지금 위치를 찾는 중…');
    const d = this.d;
    navigator.geolocation.getCurrentPosition(pos => {
      if (d !== this.d) return;
      d.origin = { name: '지금 위치', address: '', lat: pos.coords.latitude, lng: pos.coords.longitude };
      delete d.chained;
      d.startNow = true;
      delete d.leftAt;
      d.prepMin = 0;
      d.alarm = { ...d.alarm, wake: false, nightBefore: false, depart: true };
      // '지금 위치에서 바로 출발'은 지금 나가는 것 → 새 일정이면 날짜를 오늘로 (기본값이 내일이라 급한 약속이 내일로 저장되던 문제)
      if (!d.date || d.date < U.today() || !this.editing) d.date = U.today();
      d.route = null; this.opts = []; this.taxiAlt = null;
      this.draw(); this.fetchRoutes();
    }, () => U.toast('위치 권한을 허용해 주세요. 또는 출발지를 직접 골라 주세요.'), { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
  },

  /** 앞 약속에서 바로 가지 않고 집에서 출발 (자동 연결 다시 안 함) */
  homeFirst() {
    const d = this.d, st = State.settings;
    this.unchain();
    d.homeFirst = true;
    d.origin = st.home ? { ...st.home } : d.origin;
    d.route = null; this.opts = [];
    this.draw(); this.fetchRoutes();
  },

  stopNow() {
    const d = this.d, st = State.settings;
    d.startNow = false;
    delete d.leftAt;
    d.origin = st.home ? { ...st.home } : null;
    d.prepMin = st.prepMin;
    d.alarm = { ...d.alarm, wake: true, nightBefore: true };
    d.route = null; this.opts = []; this.taxiAlt = null;
    this.draw(); this.fetchRoutes();
  },

  unchain() {
    const d = this.d, st = State.settings;
    if (d.startNow) { d.startNow = false; delete d.leftAt; d.prepMin = st.prepMin; d.alarm = { ...d.alarm, wake: true, nightBefore: true }; return; }
    if (!d.chained) return;
    delete d.chained;
    d.prepMin = st.prepMin;
    d.alarm = { ...d.alarm, wake: true, nightBefore: true };
  },

  repeatForm() {
    const r = this.d.repeat;
    return `
      <label class="lbl">반복</label>
      <div class="seg one-row">${Object.entries(Recur.TYPES).map(([k, l]) => `<button class="${r.type === k ? 'on' : ''}" onclick="Register.setRepeat('type','${k}')">${k === 'weekdays' ? '평일<small>월~금</small>' : k === 'none' ? '안 함' : l}</button>`).join('')}</div>
      ${r.type === 'weekly' ? `<div class="dow-pick">${U.DOW.map((n, i) => `<button class="${(r.days || []).includes(i) ? 'on' : ''} ${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}" onclick="Register.toggleDay(${i})">${n}</button>`).join('')}</div>` : ''}
      ${r.type !== 'none' ? `
        <label class="toggle-row"><span>공휴일에는 쉬기</span><input type="checkbox" ${r.skipHolidays ? 'checked' : ''} onchange="Register.d.repeat.skipHolidays=this.checked;Register.refreshParts()"></label>
        <label class="lbl">반복 종료 <small class="muted">비우면 계속</small></label>
        <input type="date" class="input" value="${r.until || ''}" onchange="Register.d.repeat.until=this.value">
        <p class="muted small">반복 일정은 앞으로 2주치 알람을 자동으로 맞추고, 앱을 열 때마다 다음 회차를 이어서 예약해요.</p>` : ''}`;
  },

  setRepeat(k, v) {
    const r = this.d.repeat;
    r[k] = v;
    if (k === 'type' && v === 'weekly' && !(r.days || []).length) r.days = [Planner.at(this.d.date, '12:00').getDay()];
    this.draw();
  },

  toggleDay(i) {
    const r = this.d.repeat;
    r.days = (r.days || []).includes(i) ? r.days.filter(x => x !== i) : [...(r.days || []), i];
    this.draw();
  },

  tripForm() {
    const t = this.d.trip, isFlight = this.d.mode === 'flight';
    const word = isFlight ? '공항' : '역';
    return `
      <div class="sub">
        <label class="lbl">${isFlight ? '항공편' : '열차'} (선택)</label>
        <input class="input" placeholder="${isFlight ? '예: KE1203' : '예: KTX 101'}" value="${U.esc(t.number || '')}" oninput="Register.d.trip.number=this.value">
        <div class="grid2">
          <div><label class="lbl">출발 ${word}</label>
            <button class="input place-btn" onclick="Register.pickTrip('departStation','출발 ${word}')">${t.departStation ? U.esc(t.departStation.name) : word + ' 검색'}</button></div>
          <div><label class="lbl">출발 시각</label><input type="time" class="input" value="${t.departTime || ''}" onchange="Register.setTrip('departTime',this.value)"></div>
          <div><label class="lbl">도착 ${word}</label>
            <button class="input place-btn" onclick="Register.pickTrip('arriveStation','도착 ${word}')">${t.arriveStation ? U.esc(t.arriveStation.name) : word + ' 검색'}</button></div>
          <div><label class="lbl">도착 시각</label><input type="time" class="input" value="${t.arriveTime || ''}" onchange="Register.setTrip('arriveTime',this.value)"></div>
        </div>
        ${isFlight ? `<label class="toggle-row"><span>국제선 (수속 ${Planner.MODES.flight.intlMarginMin}분 전 도착)</span><input type="checkbox" ${t.international ? 'checked' : ''} onchange="Register.setTrip('international',this.checked)"></label>` : ''}
        <label class="lbl">${word}까지 어떻게 가세요?</label>
        <div class="seg">${Planner.ACCESS_MODES.map(k => `<button class="${t.accessMode === k ? 'on' : ''}" onclick="Register.setTrip('accessMode','${k}')">${U.modeIcon(k)} ${Planner.MODES[k].label}</button>`).join('')}</div>
        <p class="muted small">${isFlight ? '항공 시간표는 항공사 앱' : '열차 시간표는 코레일톡·SRT 앱'}에서 예매한 시각을 그대로 넣어 주세요.</p>
      </div>`;
  },

  routeBox() {
    const d = this.d, isTrip = Planner.isTrip(d.mode);
    const from = d.origin, to = isTrip ? d.trip.departStation : Planner.goTo(d);
    if (!from || !to) return `<p class="muted small" style="margin:12px 2px 0">출발지와 ${isTrip ? '출발 역·공항을' : '목적지를'} 고르면 경로와 시각을 계산해 드려요.</p>`;
    if (this.loading) return '<div class="muted pad">🔎 경로를 찾는 중…</div>';
    const list = isTrip ? this.accessOpts : this.opts;
    const chosen = isTrip ? d.accessRoute : d.route;
    if (!list.length && !chosen) return `<button class="btn ghost" onclick="Register.fetchRoutes()">🔎 경로 찾기</button>`;
    const shown = list.length ? list : [chosen];
    const auto = !isTrip && d.mode === 'walk' && d.walkAuto && !d.modeSet
      ? `<p class="walk-auto">🚶 가까운 거리라 도보로 바꿨어요 · <button class="link" onclick="Register.set('mode','transit')">바꾸기</button></p>` : '';
    return `${auto}
      <label class="lbl" style="margin-top:16px">${isTrip ? (d.mode === 'flight' ? '공항' : '역') + '까지 ' : ''}경로 ${shown.length > 1 ? '· 하나를 고르세요' : ''}</label>
      ${shown.map((r, i) => `
        <button class="route-opt ${chosen && JSON.stringify(chosen.steps) === JSON.stringify(r.steps) ? 'on' : ''}" onclick="Register.chooseRoute(${i})">
          <div class="route-top"><b>${U.durLabel(this.shownMin(r, isTrip))}</b><small>${U.esc(U.routeRest(r.summary))}</small>${r.source === 'estimate' ? '<span class="badge warn">추정</span>' : ''}</div>
          <div class="route-steps">${r.steps.filter(s => s.type !== 'walk' || s.min >= 3).map(s => `<span class="step ${s.type}">${U.modeIcon(s.type)} ${U.esc(s.type === 'walk' ? s.min + '분' : s.label.replace(/ \(또는.*\)/, ''))}</span>`).join('<i>›</i>')}</div>
        </button>`).join('')}
      <button class="link" onclick="Register.fetchRoutes()">↻ 다시 찾기</button>`;
  },

  preview() {
    const d = this.d;
    if (!this.ready()) return '';
    let plan;
    try { plan = Planner.compute(d); } catch (e) { return ''; }
    const now = Date.now(), trip = Planner.isTrip(d.mode);
    const travelMs = plan.arriveAt - plan.departAt;
    let nowBox = '';
    // 수정 중인데 약속 시각이 이미 지났으면 그 장소에 있는 것 → '지금 출발하면 … 늦어요' 대신 회색 한 줄 (11-20 점검)
    const there = this.editing && !trip && d.date === U.today() && d.arriveBy && Planner.at(d.date, d.arriveBy).getTime() <= now;
    if (there) nowBox = !d.endBy || d.endBy <= d.arriveBy || Planner.at(d.date, d.endBy).getTime() > now ? `<p class="muted small" style="margin:12px 2px 0">약속 중이에요 · 끝나는 시간만 바꿔도 돼요</p>` : '';
    else if (!trip && d.date === U.today() && d.arriveBy) {
      const late = plan.departAt.getTime() < now;
      if (d.startNow || late) {
        // 홈 큰 카드 '지금 나가면 …'과 같은 계산 (Planner.leaveNow)
        const ln = Planner.leaveNow(d, plan, now);
        const arriveNow = ln.at, lateMin = ln.lateMin;
        const tx = this.taxiAlt;
        const txArrive = tx ? new Date(now + (Planner.totalMin(tx, 'taxi')) * 60000) : null;
        nowBox = `<div class="now-box ${late ? 'late' : ''}">
          <b>${late ? `지금 출발하면 ${U.hm(arriveNow)} 도착${lateMin > 0 ? ` · 약 ${lateMin}분 늦어요` : ''}` : `${U.hm(plan.departAt)}까지 출발하면 돼요 (${Math.max(0, Math.round((plan.departAt - now) / 60000))}분 남음)`}</b>
          ${late && txArrive && d.mode !== 'taxi' && txArrive < arriveNow ? `<span>🚕 택시면 ${U.hm(txArrive)} 도착 <button class="link" onclick="Routes.openNav('kakaot')">카카오T 부르기 ›</button></span>` : ''}
        </div>`;
      }
      // 이미 기상 시간이 지났는데 집에서 출발로 되어 있으면: 밖이냐고 물어봄
      if (!d.startNow && !d.chained && plan.wakeAt.getTime() < now) {
        nowBox = `<div class="now-ask"><span>${Planner.wakeWord(plan)} 시간이 이미 지났어요. <b>지금 밖에 계세요?</b></span><button class="btn small primary" onclick="Register.startNow()">📍 지금 위치에서 출발</button></div>` + nowBox;
      }
    }
    // 출발지와 목적지가 거의 같으면 (집 앞에서 집으로 등) 앞 일정에서 이어서 가자고 물어봄 (11-23 점검)
    if (!trip && !d.chained && !d.startNow && !d.homeFirst && typeof DayPlan !== 'undefined' && DayPlan.within(d.origin, d.dest) && this.samePrev()) {
      nowBox += `<div class="now-ask"><span>출발지와 목적지가 거의 같아요 — <b>앞 일정에서 이어서 갈까요?</b></span><button class="btn small primary" onclick="Register.chainSame()">이어서</button></div>`;
    }
    return `
      ${nowBox}
      <div class="result">
        <div class="tri">
          ${plan.chained ? `<div class="on"><small>${d.startNow ? '지금 위치' : '앞 일정'}에서</small><b>바로</b></div>` : `<div class="on"><small>${Planner.wakeWord(plan)}${U.hmRel(plan.wakeAt, d.date).startsWith('전날') ? ' · 전날' : ''}</small><b>${U.hm(plan.wakeAt)}</b></div>`}
          ${d.startNow && plan.departAt.getTime() < now
            ? `<div><small>출발</small><b>지금</b></div><div><small>도착 예상</small><b>${U.hm(new Date(now + travelMs))}</b></div>`
            : `<div><small>출발</small><b>${U.hm(plan.departAt)}</b></div>
          <div><small>${Planner.isTrip(d.mode) ? '탑승' : '도착'}</small><b>${Planner.isTrip(d.mode) ? d.trip.departTime : U.hm(plan.arriveAt)}</b></div>`}
        </div>
        ${plan.warnings.map(w => `<div class="warn-line">⚠️ ${U.esc(w)}</div>`).join('')}
      </div>`;
  },

  ready() {
    const d = this.d;
    if (Planner.isTrip(d.mode)) return d.origin && d.trip.departStation && d.trip.departTime && d.accessRoute;
    return d.origin && d.dest && d.arriveBy && d.route;
  },

  refreshParts() {
    const rb = document.getElementById('routeBox'), pv = document.getElementById('preview');
    if (rb) rb.innerHTML = this.routeBox();
    if (pv) pv.innerHTML = this.preview();
  },

  quick(q) {
    const d = this.d;
    d.kind = q; d.kindSet = true;
    this.syncKind();
    // 골프장은 대부분 차로 감 → 이동 수단을 직접 고르지 않았으면 자가용으로
    if (q === '골프' && d.golf && !d.golf.meetSet) d.arriveBy = Planner.golfMeet(d.golf);
    if (q === '골프' && !d.modeSet && d.mode === 'transit') return this.set('mode', 'car');
    if (q === '출근' || q === '등교') {
      if (d.repeat.type === 'none') d.repeat = { type: 'weekdays', days: [], until: '', skipHolidays: true };
      return this.set('arriveBy', '09:00');
    }
    this.draw();
  },

  set(k, v) {
    // 아이폰 날짜칸의 '지우기'로 빈 날짜가 들어오면 이전 날짜를 그대로 둠 (빈 날짜로 저장되면 알람이 모두 사라짐)
    if (k === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(v || '')) { U.toast('날짜를 골라 주세요.'); return this.draw(); }
    const prevPrep = this.d.prepMin;
    this.d[k] = v;
    // 11/24: 준비 '바로'(0)에서 시간을 다시 고르면 꺼져 있던 기상 알람도 다시 켬 (수정 화면 포함)
    if (k === 'prepMin' && +v > 0 && !(+prevPrep > 0) && this.d.alarm && this.d.alarm.wake === false && !this._awayAuto) {
      this.d.alarm = { ...this.d.alarm, wake: true };
      this.d.stay = this.away() ? true : this.d.stay;
      U.toast('기상 알람을 다시 켰어요');
    }
    if (k === 'prepMin' && this._awayAuto && +v > 0) {
      // 집이 아닌 곳 출발로 껐던 준비 알람: 사용자가 준비 시간을 다시 고르면 그 선택대로 (알람도 기본값으로)
      this._awayAuto = false;
      this.d.alarm = { ...this.d.alarm, wake: true };
      if (this.away()) this.d.stay = true;
      U.toast('기상 알람을 다시 켰어요');
    }
    if (k === 'mode') {
      // 직접 고른 수단은 그대로 (가까워도 다시 도보로 바꾸지 않음)
      this.d.modeSet = true; delete this.d.walkAuto;
      this.opts = []; this.accessOpts = []; this.d.route = null; this.d.accessRoute = null;
      // 기차·비행기는 탑승 시각이 기준이라 '도착 희망'은 비워 둠 (넣으면 늦을 때 경고)
      // 기차·비행기로 바꿀 때 지운 도착 시간은 기억해 두었다가 일반 수단으로 돌아오면 되살림 (말없이 09:00으로 바뀌지 않게)
      if (Planner.isTrip(v) && !this.editing) { if (this.d.arriveBy) this._keepArrive = this.d.arriveBy; this.d.arriveBy = ''; }
      else if (!Planner.isTrip(v) && !this.d.arriveBy) this.d.arriveBy = this._keepArrive || '09:00';
      this.draw();
      this.fetchRoutes();
      return;
    }
    if ((k === 'date' || k === 'arriveBy') && typeof DayPlan !== 'undefined' && DayPlan.chainBroken(this.d)) {
      // 앞 약속보다 이르게 바꿨으면 '이어서 출발'을 풀고 집에서 출발로 (기상 알람 복구)
      const st = State.settings;
      this.unchain();
      this.d.origin = st.home ? { ...st.home } : null;
      this.d.route = null; this.opts = [];
      U.toast('앞 일정보다 먼저라 집에서 출발로 바꿨어요');
      this.draw();
      return this.fetchRoutes();
    }
    if ((k === 'date' || k === 'arriveBy') && !this.editing && !this.d.chained && this.d.dest && typeof DayPlan !== 'undefined') {
      // 목적지를 먼저 고르고 시간을 나중에 넣어도, 같은 날 앞 약속 바로 뒤면 '이어서 출발'로 자동 연결
      const prev = DayPlan.applyAuto(this.d);
      if (prev) { this.opts = []; U.toast(`'${prev.s.title}' 끝나고 ${prev.place.name}에서 바로 출발로 맞췄어요`); this.draw(); return this.fetchRoutes(); }
    }
    if (k === 'date' || k === 'arriveBy') {
      // 자가용·택시는 도착 시각 기준 예측이라 다시 조회
      if (['car', 'taxi'].includes(this.d.mode)) { this.d.route = null; this.opts = []; this.draw(); return this.fetchRoutes(); }   // 12/02: 먼저 다시 그려야 날짜 칸이 바로 바뀜 (경로 조회가 끝날 때까지 '내일 12월 3일'로 남던 문제)
    }
    this.draw();
  },

  setTrip(k, v) {
    this.d.trip[k] = v;
    if (k === 'accessMode' || k === 'departTime') { this.d.accessRoute = null; this.accessOpts = []; this.draw(); return this.fetchRoutes(); }
    this.draw();
  },

  pick(field, title) {
    PlacePicker.open(title, p => {
      const prevDest = field === 'dest' ? this.d.dest : null;
      this.d[field] = p;
      this.d.route = null; this.d.accessRoute = null; this.opts = []; this.accessOpts = []; // 장소가 바뀌면 경로 새로
      if (field === 'origin') { this.unchain(); this.awayCheck(); }
      if (field === 'dest') {
        // 12/03: 장소를 바꾸면 이름도 따라 바꿈 (이름 칸이 없어서 '국가건강검진 (루카스…)'이 365월곶한의원 일정에 남아 있던 문제)
        // 이름에서 알던 종류(예: '연말 파티' → 모임)는 그대로 지킴
        if (prevDest && this.d.title && !this.d.titleAuto && !(prevDest.lat === p.lat && prevDest.lng === p.lng)) {
          const fromTitle = (this.KIND_RULES.find(([, re]) => re.test(this.d.title)) || [])[0];
          if (fromTitle && !this.d.kindSet) { this.d.kind = fromTitle; this.d.kindSet = true; }
          this.d.titleAuto = true;
        }
        this.syncKind();   // 골프장·병원 등 고르면 종류 자동
        if (this.d.kind === '골프' && !this.d.modeSet && this.d.mode === 'transit') this.d.mode = 'car';   // 골프장은 보통 차로
      }
      this.draw(); this.fetchRoutes();
      if (field === 'dest' && this.d.goHome && this.d.goHome.on) { this.d.goHome.route = null; this.fetchHome(); }
    });
  },
  /** 출발지를 집이 아닌 곳(300m 밖)으로 고르면 준비 '바로 출발'·준비 알람 끔. 다시 집 근처로 고르면 되돌림 */
  awayCheck() {
    const d = this.d, st = State.settings;
    if (typeof DayPlan === 'undefined' || Planner.isTrip(d.mode)) return;
    // 11/24: 숙소(호텔·리조트 등)에서 오전에 출발하면 자고 일어나서 나가는 것 → 기상 알람 그대로
    if (DayPlan.awayFromHome && DayPlan.awayFromHome(d.origin) && !d.chained && !d.startNow && this.stayLike(d)) {
      d.stay = true; this._awayAuto = false;
      if (!(+d.prepMin > 0)) d.prepMin = st.prepMin || 60;
      d.alarm = { ...d.alarm, wake: true };
      U.toast('숙소에서 출발이라 기상 알람을 켰어요');
      return;
    }
    d.stay = false;
    if (DayPlan.applyAway(d)) { this._awayAuto = true; U.toast('집이 아닌 곳에서 출발이라 준비 알람은 껐어요'); return; }
    if (this._awayAuto) { // 회사로 골랐다가 다시 집으로
      this._awayAuto = false;
      d.prepMin = st.prepMin;
      d.alarm = { ...d.alarm, wake: true };
    }
  },

  /** 숙소처럼 보이는 출발지 + 오전(12시 전) 약속 */
  stayLike(d) {
    const n = String((d.origin && (d.origin.name + ' ' + (d.origin.addr || d.origin.address || ''))) || '');
    const am = !d.arriveBy || String(d.arriveBy) < '12:00';
    return am && /호텔|숙소|리조트|모텔|펜션|게스트하우스|레지던스|스테이|콘도|hotel|inn/i.test(n);
  },
  /** 출발지가 집이 아닐 때: 숙소에서 자고 출발(기상 알람 켬) / 밖에서 바로 출발 */
  stayChips() {
    const d = this.d;
    if (Planner.isTrip(d.mode) || !this.away()) return '';
    const on = d.stay != null ? !!d.stay : !!(d.alarm && d.alarm.wake !== false && +d.prepMin > 0);
    return `<div class="seg" style="margin-top:8px; display:grid; grid-template-columns:1fr 1fr; overflow:visible">
      <button type="button" class="${on ? 'on' : ''}" style="justify-content:center" onclick="Register.setStay(true)">🛏 숙소에서 자고 출발</button>
      <button type="button" class="${on ? '' : 'on'}" style="justify-content:center" onclick="Register.setStay(false)">밖에서 바로 출발</button>
    </div>
    <p class="muted small" style="margin:6px 2px 0">${on ? '기상 알람이 울려요' : '기상 알람 없이 출발 알람만 울려요'}</p>`;
  },
  setStay(on) {
    const d = this.d, st = State.settings;
    d.stay = !!on;
    if (on) { this._awayAuto = false; if (!(+d.prepMin > 0)) d.prepMin = st.prepMin || 60; d.alarm = { ...d.alarm, wake: true }; U.toast('기상 알람을 켰어요'); }
    else { this._awayAuto = true; d.prepMin = 0; d.alarm = { ...d.alarm, wake: false }; U.toast('기상 알람 없이 출발 알람만 울려요'); }
    this.draw();
  },

  pickTrip(field, title) {
    PlacePicker.open(title, p => {
      this.d.trip[field] = p;
      if (field === 'departStation') { this.d.accessRoute = null; this.accessOpts = []; } else this.d.egressRoute = null;
      this.draw(); this.fetchRoutes();
    }, { allowHome: false });
  },

  chooseRoute(i) {
    if (Planner.isTrip(this.d.mode)) this.d.accessRoute = this.accessOpts[i] || this.d.accessRoute;
    else this.d.route = this.opts[i] || this.d.route;
    this.refreshParts();
  },

  /**
   * 경로 후보 찾기. keep: 이미 고른 경로가 있으면 그대로 두고 후보 목록만 채움 (수정 화면)
   * 늦게 도착한 이전 요청 결과(다른 일정·다른 수단)는 버림
   */
  async fetchRoutes({ keep = false } = {}) {
    const d = this.d;
    // 새 일정: 같은 날 앞 약속이 끝나고 바로면 그 장소에서 출발로 자동 연결
    if (!this.editing && typeof DayPlan !== 'undefined' && d.dest) {
      const prev = DayPlan.applyAuto(d);
      if (prev) { U.toast(`'${prev.s.title}' 끝나고 ${prev.place.name}에서 바로 출발로 맞췄어요`); this.draw(); }
    }
    const seq = this._seq = (this._seq || 0) + 1;
    const stale = () => seq !== this._seq || d !== this.d;
    // 가까워서 자동으로 도보가 된 일정: 장소를 바꿔 다시 찾을 때는 버스·지하철부터 (멀어지면 그대로 버스·지하철)
    if (!keep && d.mode === 'walk' && d.walkAuto && !d.modeSet) { d.mode = 'transit'; delete d.walkAuto; }
    const isTrip = Planner.isTrip(d.mode);
    const mode0 = d.mode, access0 = d.trip && d.trip.accessMode;
    const from = d.origin, to = isTrip ? d.trip.departStation : Planner.goTo(d);
    if (!from || !to) return this.refreshParts();
    const same = (a, b) => a && b && JSON.stringify((a.steps || []).map(s => s.label)) === JSON.stringify((b.steps || []).map(s => s.label));
    const withChosen = (list, chosen) => (chosen && !list.some(r => same(r, chosen)) ? [chosen, ...list] : list);
    this.loading = true; this.refreshParts();
    try {
      if (isTrip) {
        const dep = d.trip.departTime ? Planner.at(d.date, d.trip.departTime) : null;
        const list = await Routes.options(from, to, access0, dep);
        let eg = null;
        if (d.trip.arriveStation && d.dest && !(keep && d.egressRoute)) eg = (await Routes.options(d.trip.arriveStation, d.dest, d.trip.egressMode || 'transit', null))[0] || null;
        if (stale() || d.mode !== mode0 || d.trip.accessMode !== access0) return;
        if (keep && d.accessRoute) this.accessOpts = withChosen(list, d.accessRoute);
        else { this.accessOpts = list; d.accessRoute = list[0] || null; }
        if (eg) d.egressRoute = eg;
        else if (!(d.trip.arriveStation && d.dest)) d.egressRoute = null;
      } else {
        const due = d.arriveBy ? Planner.at(d.date, d.arriveBy) : null;
        const list = await Routes.options(from, to, mode0, due);
        if (stale() || d.mode !== mode0) return;
        // 걷기만 있는 경로이거나 700m 안쪽이면 도보로 ('정류장·역 대기 5분'이 붙지 않게)
        const walk = await Routes.shortWalk(d, from, to, keep && d.route ? d.route : list[0]);
        if (stale() || d.mode !== mode0) return;
        if (walk) { d.mode = 'walk'; d.walkAuto = true; d.route = walk; this.opts = [walk]; this.loading = false; return this.draw(); }
        if (keep && d.route) this.opts = withChosen(list, d.route);
        else { this.opts = list; d.route = list[0] || null; }
        // 급한 약속이면 택시로 가면 언제 도착하는지도 (늦을 때 보여 줌)
        if (d.startNow && mode0 !== 'taxi' && d.date === U.today()) {
          Routes.options(from, to, 'taxi', due).then(t => { if (!stale()) { this.taxiAlt = t[0] || null; this.refreshParts(); } }).catch(() => {});
        }
      }
    } catch (e) {
      console.error(e);
      if (!stale()) U.toast('경로를 찾지 못했어요.');
    }
    if (stale()) return;
    this.loading = false;
    this.refreshParts();
  },

  async save() {
    if (this._saving) return;
    this._saving = true;
    const btn = document.getElementById('regSave');
    const label = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 알람 맞추는 중…'; }
    try { await this._save(); } finally {
      this._saving = false;
      if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = label; }
    }
  },

  /** 빠진 칸: 화면 가운데로 내려 주고 잠깐 빨간 테두리 */
  mark(sel) {
    const el = document.querySelector('#app ' + sel) || document.querySelector(sel);
    if (!el) return;
    try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { el.scrollIntoView(); }
    el.classList.add('need');
    if (el.id === 'rTitle') setTimeout(() => { try { el.focus({ preventScroll: true }); } catch (e) {} }, 350);
    clearTimeout(this._needT);
    this._needT = setTimeout(() => el.classList.remove('need'), 2600);
  },

  /** 이 일정에서 바로 이어서 출발하는 다음 일정이 늦어지면 '다음 강남역 미팅 16:06 도착(6분 늦어요)' — 홈 카드와 같은 계산(Planner.compute 의 lateMin)
      늦지 않으면 '' */
  nextLateLine(d, near) {
    try {
      const day = near && near.at ? U.ymd(near.at) : d.date;
      const nx = Recur.between(State.schedules, day, day).filter(o => o.chained && o.chained.from === d.id && !o.alarmOff);
      for (const o of nx) {
        const plan = Planner.compute(o);
        if (plan.invalid || !plan.prevEndAt || !(plan.lateMin > 0)) continue;
        const name = (o.title || (o.dest && o.dest.name) || '일정').trim();
        if (Planner.isTrip(o.mode)) {
          const label = (Planner.MODES[o.mode] || {}).label || '';
          return `다음 ${name} ${U.hm(plan.stationAt)} ${o.mode === 'flight' ? '공항' : '역'} 도착(${plan.missTrip ? `${o.trip.departTime} ${label}를 놓칠 수 있어요` : `${o.mode === 'flight' ? '수속' : '승강장'} 여유 ${plan.lateMin}분 모자라요`})`;
        }
        return `다음 ${name} ${U.hm(plan.arriveAt)} 도착(${plan.lateMin}분 늦어요)`;
      }
    } catch (e) { }
    return '';
  },

  async _save() {
    const d = this.d;
    const isNew = !this.editing;   // 새 일정일 때만 전면 광고 (버디플래너와 같게)
    this.syncKind();
    d.title = (d.title || '').trim() || (d.dest && d.dest.name) || '일정';
    // 화면 위에서부터 순서대로 확인하고, 빠진 칸으로 내려가 표시 (2026-11-14 점검: 이름부터 묻던 순서)
    const need = (sel, msg) => { this.mark(sel); return U.toast(msg); };
    if (Planner.isTrip(d.mode)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date || '')) return need('input[type=date]', '날짜를 골라 주세요.');
      if (!d.origin) return need(`[onclick^="Register.pick('origin'"]`, '출발지를 골라 주세요.');
      if (!d.trip.departStation) return need(`[onclick*="departStation"]`, d.mode === 'flight' ? '출발 공항을 골라 주세요.' : '출발 역을 골라 주세요.');
      if (!d.trip.departTime) return need(`[onchange*="departTime"]`, '출발 시각을 넣어 주세요.');
    } else {
      if (!d.dest) return need(`[onclick^="Register.pick('dest'"]`, '어디로 가는지 골라 주세요.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date || '')) return need('input[type=date]', '날짜를 골라 주세요.');
      if (!d.arriveBy) return need(`[onchange^="Register.set('arriveBy'"]`, '도착 시간을 넣어 주세요.');
      if (!d.origin) return need(`[onclick^="Register.pick('origin'"]`, '출발지를 골라 주세요.');
    }
    if (d.repeat.type === 'weekly' && !(d.repeat.days || []).length) return U.toast('반복할 요일을 골라 주세요.');
    if (d.repeat.until && d.repeat.until < d.date) return U.toast('반복 종료일이 시작일보다 빨라요.');
    // 반복이 아닌데 약속(탑승) 시각이 이미 지났으면 한 번 확인
    if (!Recur.isRepeating(d) && !d.startNow) {
      const at = Planner.at(d.date, Planner.isTrip(d.mode) ? d.trip.departTime : d.arriveBy);
      if (at.getTime() < Date.now() && !confirm('이미 지난 시간이에요. 알람은 울리지 않아요. 그래도 저장할까요?')) return;
    }
    if (!this.ready()) await this.fetchRoutes();
    if (!this.ready()) return U.toast('경로를 먼저 찾아 주세요.');
    // 지금 위치에서 출발인데 원래 출발 시각이 이미 지났으면: 지금 나서는 것으로 기록 (화면·도착 예상이 지금 기준)
    if (d.startNow) {
      delete d.leftAt;
      try { if (Planner.compute(d).departAt.getTime() < Date.now()) d.leftAt = Date.now(); } catch (e) {}
    }
    d.updatedAt = Date.now();
    const fromShare = !!d._fromShare;
    delete d._fromShare;
    State.upsert(d);
    // 안드로이드 앱: 첫 자가용 일정이면 '차에 타면 자동 길안내'를 바로 켬 (묻지 않음, 끄기는 홈 스위치 · 12-08)
    const carFirst = typeof AutoNav !== 'undefined' && AutoNav.carFirstOn ? AutoNav.carFirstOn(d) : false;
    // 저장하자마자 날씨까지 반영해서 알람·안내 시각이 처음부터 맞도록
    await U.quickWeather();
    const list = await Alarm.rescheduleAll();
    const mine = list.filter(a => (a.s.baseId || a.s.id) === d.id);
    const firstWake = mine.find(a => a.key === 'wake');
    const dep = mine.find(a => a.key === 'depart');
    if (d.startNow) U.toast(d.leftAt ? `지금 출발하면 ${U.hm(Planner.compute(d).arriveAt)}쯤 도착해요. 길안내를 눌러 보세요.`
      : dep ? `${U.hm(dep.at)}에 출발 알람을 울려 드릴게요.` : '지금 바로 출발하세요! 길안내를 눌러 보세요.');
    else {
      // 끝나는 시간을 늘려 '앞 일정에서 바로 출발'하는 다음 일정이 늦어지면 저장 알림에 같이 (2026-11-21 점검)
      const late = this.nextLateLine(d, firstWake || dep);
      U.toast(late ? `저장했어요 · ${late}`
        : firstWake ? `${U.dateLabel(U.ymd(firstWake.at)).split(' · ')[0]} ${U.hm(firstWake.at)}에 ${Planner.isDayPrep(firstWake.plan) ? '준비 알람을 울려 드릴게요' : '깨워 드릴게요'}.`
        : mine.length ? '저장하고 알림을 맞췄어요.' : '저장했어요.');
    }
    // 사이에 끼워 넣은 일정이면 다음 약속도 여기서 출발로 (기다리지 않음)
    // 12/03: 같은 날 일정은 두 번째부터 앞 일정 장소에서 출발로 자동 (경로·출발 시각도 그 시간 기준으로 다시)
    if (typeof DayPlan !== 'undefined') DayPlan.autoChainDay(d.date).then(names => {
      if (!names.length) return;
      U.toast(names.length === 1 ? `'${names[0]}'은 앞 일정 장소에서 바로 출발로 맞췄어요` : `같은 날 일정 ${names.length}개를 앞 일정 장소에서 출발로 맞췄어요`);
      if (App.current === 'timeline' && typeof Timeline !== 'undefined') Timeline.render();
    }).catch(() => {});
    // 반복 일정이면 가장 가까운 회차로 이동
    const next = Recur.isRepeating(d) ? State.upcoming().find(x => x.s.baseId === d.id) : null;
    App.navigate('timeline', { id: next ? next.s.occId : d.id });
    if (carFirst) setTimeout(() => AutoNav.carSheet(true), 900);
    // 링크로 받아 저장한 사람(웹)에게: 앱 설치 · 홈 화면에 추가 (버디플래너와 같은 저장 후 창)
    if (fromShare && !(window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform())) setTimeout(() => Share.offer(d.id), 700);
    // 새 일정을 만들면 전면 광고 (12/08 · 버디플래너와 같게). 고칠 때·플러스 이상·웹은 없음
    else if (isNew && typeof Ads !== 'undefined' && Ads.afterCreate) Ads.afterCreate();
  }
};

/* ---------- 문자로 등록: 붙여넣기 → 해석 → 미리보기 → 폼 채우기 ---------- */
const PasteImport = {
  result: null,

  open(text = '') {
    Sheet.open(`
      <div class="sheet-head"><b>받은 문자로 채우기</b><button class="x" aria-label="닫기" onclick="Sheet.close()">✕</button></div>
      <textarea id="pasteText" class="input paste-area" rows="3" placeholder="예) [코레일] 11월 5일 KTX 101열차 서울(08:00)→부산(10:40)&#10;예) [OO병원] 11월 6일 오후 2시 30분 진료 예약&#10;예) 내일 오전 10시 판교역 2번 출구에서 미팅"
        oninput="PasteImport.preview()">${U.esc(text)}</textarea>
      <div class="paste-row">
        <button class="btn" onclick="PasteImport.fromClipboard()">📋 복사한 내용 붙여넣기</button>
      </div>
      <div id="pastePreview" class="paste-preview"></div>
      <button id="pasteApply" class="btn primary big" onclick="PasteImport.apply()" disabled>이대로 채우기</button>
      <p class="muted small center">문자 내용은 휴대폰 안에서만 읽고 어디에도 보내지 않아요.</p>`);
    if (text) this.preview();
  },

  async fromClipboard() {
    try {
      const t = await navigator.clipboard.readText();
      if (!t) return U.toast('복사한 내용이 없어요.');
      document.getElementById('pasteText').value = t;
      this.preview();
    } catch (e) {
      U.toast('입력칸을 길게 눌러 붙여넣기 해 주세요.');
      document.getElementById('pasteText').focus();
    }
  },

  preview() {
    const text = document.getElementById('pasteText').value;
    const box = document.getElementById('pastePreview'), btn = document.getElementById('pasteApply');
    if (!text.trim()) { box.innerHTML = ''; btn.disabled = true; this.result = null; return; }
    const shared = Share.detect(text);
    if (shared) { Sheet.close(); return Share.openImport(shared); }
    const r = Parse.parse(text);
    this.result = r;
    const kindLbl = { train: '🚄 기차', flight: '✈️ 비행기', event: '📍 약속·예약' }[r.kind];
    const ok = r.found.length > 1 || (r.found.length === 1 && r.kind !== 'event');
    box.innerHTML = `
      <div class="pp-kind">${kindLbl}${r.title ? ' · <b>' + U.esc(r.title) + '</b>' : ''}</div>
      ${r.found.map(f => `<div class="pp-ok">✔ ${U.esc(/^\d{4}-\d{2}-\d{2}$/.test(f) ? U.dateLabel(f) : f)}</div>`).join('')}
      ${r.missing.map(f => `<div class="pp-miss">✎ ${U.esc(f)} — 채운 뒤 직접 골라 주세요</div>`).join('')}`;
    btn.disabled = !ok;
  },

  /** 역·공항·장소 이름 → 첫 검색 결과 (못 찾으면 null) */
  async lookup(q) {
    if (!q) return null;
    try {
      const list = await Routes.searchPlace(q);
      return list && list[0] ? list[0] : null;
    } catch (e) { return null; }
  },

  async apply() {
    const r = this.result;
    if (!r) return;
    const d = Register.d;
    Sheet.close();
    if (r.title) { d.title = r.title; d.titleAuto = false; }
    if (r.date) d.date = r.date;
    const unresolved = [];

    if (r.kind === 'train' || r.kind === 'flight') {
      d.mode = r.kind;
      d.arriveBy = '';
      d.route = null;
      d.trip = { ...d.trip, number: r.trip.number || '', departTime: r.trip.departTime || d.trip.departTime,
        arriveTime: r.trip.arriveTime || '', international: !!r.trip.international };
      U.toast('역·공항을 찾는 중…');
      const [from, to] = await Promise.all([this.lookup(r.trip.from), this.lookup(r.trip.to)]);
      d.trip.departStation = from || null;
      d.trip.arriveStation = to || null;
      if (r.trip.from && !from) unresolved.push(['departStation', r.trip.from, true]);
      if (r.trip.to && !to && r.kind === 'train') unresolved.push(['arriveStation', r.trip.to, true]);
      if (r.trip.seat) d.memo = [d.memo, `좌석 ${r.trip.seat}`].filter(Boolean).join('\n');
    } else {
      if (Planner.isTrip(d.mode)) d.mode = State.settings.defaultMode || 'transit';
      if (r.time) d.arriveBy = r.time;
      if (r.bufferMin) d.bufferMin = r.bufferMin;
      if (r.place) {
        U.toast('장소를 찾는 중…');
        const p = await this.lookup(r.place);
        if (p) d.dest = p; else unresolved.push(['dest', r.place, false]);
      }
    }
    Register.opts = []; Register.accessOpts = [];
    Register.draw();
    Register.fetchRoutes();

    // 못 찾은 장소는 검색어를 넣은 채로 장소 검색창을 열어 줌
    if (unresolved.length) {
      const [field, q, isTrip] = unresolved[0];
      PlacePicker.open(`'${q}' 장소 고르기`, p => {
        if (isTrip) d.trip[field] = p; else d[field] = p;
        Register.draw(); Register.fetchRoutes();
      }, { query: q.replace(/\s*\d+번 출구$/, ''), allowHome: false });
    } else {
      U.toast(r.missing.length ? `${r.missing.join('·')}만 확인해 주세요` : '문자 내용으로 채웠어요. 확인 후 저장하세요');
    }
  }
};
