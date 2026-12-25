/* =========================================================================
   하루 일정 한 번에 짜기 (12-14 · 세일즈플래너 '하루 일정 한 번에 짜기'와 같은 규칙)
   갈 곳을 순서대로 고르고, 장소마다 '약속 시간'이나 '머무는 시간' 중 하나를 넣으면
   기상 · 출발 · 이동 · 도착 · 끝나는 시각을 자동으로 계산해서 일정 여러 개를 한 번에 등록.
   - 약속 시간이 정해진 곳을 기준으로 앞은 거꾸로, 뒤는 앞으로 계산
   - 구간 사이 간격(출발 → 약속 시각)은 Planner.compute로 계산 → 일정 화면·알람과 같은 출발 시각
   - 이동 시간은 실제 길찾기(그 시각 교통 예상)로 두 번까지 다시 맞춤
   - 등록하면 두 번째 일정부터 '앞 일정 장소에서 바로 출발'로 이어짐 (하루 동선과 같음)
   ========================================================================= */
const MultiPlan = {
  toMin(hm) { const m = /^(\d{1,2}):(\d{2})$/.exec(String(hm || '').trim()); return m ? Number(m[1]) * 60 + Number(m[2]) : null; },
  /** '14:00' → '오후 2:00' */
  hmKo(v) { const m = this.toMin(String(v || '').slice(0, 5)); if (m == null) return ''; const h = Math.floor(m / 60); return `${h < 12 ? '오전' : '오후'} ${(h % 12) || 12}:${String(m % 60).padStart(2, '0')}`; },
  hm(min) { const m = ((Math.round(min) % 1440) + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; },
  up5(m) { return Math.ceil(m / 5) * 5; },
  down5(m) { return Math.floor(m / 5) * 5; },
  DEFAULT_START: '10:00',

  /**
   * 시간표 계산 (화면·서버 없음 — 시험 가능)
   * stops: [{ fixed: 'HH:MM' | '', stay: 분 | null, autoStay: 분 }]  (순서대로 · autoStay = 머무는 시간을 안 넣었을 때 쓰는 값)
   * gaps:  [집→1, 1→2, ...] 앞 장소를 떠나서 다음 약속 시각까지 필요한 분 (이동 + 주차 + 여유)
   * opts:  { firstStart: 약속이 하나도 없을 때 첫 장소 도착, prepMin }
   * 반환: { ok, errors: [{ i, msg }], rows: [{ start, end, stay, assumed, fixed, leave, gap, slack, late }], leaveHome, wake, warns }
   */
  solve(stops, gaps, opts = {}) {
    const errors = [], warns = [];
    if (!stops || !stops.length) return { ok: false, errors: [{ i: -1, msg: '갈 곳을 하나 이상 넣어 주세요' }], rows: [], warns };
    const fixed = stops.map(s => this.toMin(s.fixed));
    const stay = stops.map(s => Number(s.stay) > 0 ? Math.round(Number(s.stay)) : null);
    stops.forEach((s, i) => { if (fixed[i] == null && stay[i] == null) errors.push({ i, msg: '약속 시간이나 머무는 시간 중 하나는 넣어 주세요' }); });
    let prevFix = null;
    fixed.forEach((f, i) => { if (f == null) return; if (prevFix != null && f <= prevFix) errors.push({ i, msg: '앞 약속보다 늦은 시간이어야 해요' }); prevFix = f; });
    if (errors.length) return { ok: false, errors, rows: [], warns };

    const G = stops.map((_, i) => Math.max(0, Math.round(Number(gaps && gaps[i]) || 0)));
    const st = stay.map((x, i) => x == null ? (Number(stops[i].autoStay) > 0 ? Number(stops[i].autoStay) : 60) : x);
    const S = new Array(stops.length).fill(null);
    let k = fixed.findIndex(f => f != null);
    if (k < 0) { k = 0; S[0] = this.toMin(opts.firstStart) ?? this.toMin(this.DEFAULT_START); } else S[k] = fixed[k];
    for (let i = k - 1; i >= 0; i--) S[i] = this.down5(S[i + 1] - G[i + 1] - st[i]);   // 기준 약속 앞: 거꾸로

    const rows = [];
    for (let i = 0; i < stops.length; i++) {
      if (i > k) S[i] = fixed[i] != null ? fixed[i] : this.up5(S[i - 1] + st[i - 1] + G[i]);   // 뒤: 앞으로
      const row = { start: S[i], end: S[i] + st[i], stay: st[i], assumed: stay[i] == null, fixed: fixed[i] != null, gap: G[i], leave: S[i] - G[i] };
      if (i > 0) {
        row.slack = row.leave - rows[i - 1].end;   // 앞 장소 끝나고 남는 시간 (음수면 모자람)
        if (row.slack < 0) { row.late = -row.slack; warns.push({ i, kind: 'late', min: -row.slack }); }
      }
      rows.push(row);
    }
    const leaveHome = rows[0].leave;
    const wake = leaveHome - Number(opts.prepMin ?? 60);
    if (rows[rows.length - 1].end > 24 * 60) errors.push({ i: rows.length - 1, msg: '자정을 넘어가요. 머무는 시간을 줄이거나 장소를 빼 주세요' });
    if (leaveHome < 0) errors.push({ i: 0, msg: '출발이 전날로 넘어가요. 약속 시간을 늦춰 주세요' });
    else if (wake < 5 * 60) warns.push({ i: 0, kind: 'early', min: wake });
    return { ok: !errors.length, errors, rows, leaveHome, wake, warns };
  },

  /** 일정 한 개 모양 (계산·저장 같이 씀) */
  draft(st, i, startMin, route) {
    const S = State.settings, x = st.stops[i];
    const origin = i === 0 ? st.origin : st.stops[i - 1].place;
    const d = {
      id: 'mp' + i, title: '', titleAuto: true, date: st.date, arriveBy: this.hm(startMin),
      origin: origin ? { ...origin } : null, dest: x.place ? { ...x.place } : null, mode: st.mode,
      prepMin: i === 0 ? Number(S.prepMin ?? 60) : 0, bufferMin: Number(S.bufferMin ?? 10), route: route || null,
      alarm: { wake: i === 0, nightBefore: i === 0, preDepart: true, depart: true },
      repeat: { type: 'none', days: [], until: '', skipHolidays: true }, skips: [], overrides: {}, memo: '',
    };
    if (Number(x.stay) > 0) d.stayMin = Number(x.stay);
    if (typeof Register !== 'undefined' && d.dest) {
      const k = Register.guessKind(d);
      if (k && k !== '골프') d.kind = k;   // 골프는 티오프 칸이 따로 있어 한 번에 짜기에서는 일반 일정으로
      d.title = Register.autoTitle(d);
    }
    if (!d.title) d.title = (d.dest && d.dest.name) || `장소 ${i + 1}`;
    return d;
  },
  /** 그 일정의 '앞 장소를 떠나서 약속 시각까지' 분 (Planner와 같은 규칙: 이동 + 주차 + 여유 + 날씨) */
  gapOf(d) {
    try {
      const p = Planner.compute(d);
      const due = Planner.at(d.date, d.arriveBy);
      return Math.max(0, Math.round((due - p.departAt) / 60000));
    } catch (e) { return (d.route && d.route.travelMin || 30) + 10; }
  },
  /** 화면에 보일 이동 시간: 저장 뒤 하루 동선과 같은 값 (출퇴근 시간 버스·걷기 보정 등 Planner 보정 반영) — 12/24 점검: 미리보기 27분, 하루 동선 34분 */
  shownTravel(st, i, start, rt) {
    if (!rt) return null;
    try {
      const d = this.draft(st, i, start, { ...rt });
      if (rt._mode) d.mode = rt._mode;
      const p = Planner.compute(d);
      return p.route && p.route.travelMin != null ? p.route.travelMin : rt.travelMin;
    } catch (e) { return rt.travelMin; }
  },
  autoStay(st, i) {
    const x = st.stops[i];
    if (!x.place) return 60;
    const d = this.draft(st, i, 600, null);
    return Planner.KIND_STAY[d.kind] || Planner.DEFAULT_STAY;
  },

  _cache: {},
  /** 구간 경로 (같은 구간·비슷한 시각이면 다시 찾지 않음) */
  async leg(st, i, startMin) {
    const a = i === 0 ? st.origin : st.stops[i - 1].place, b = st.stops[i].place;
    if (!a || !b || a.lat == null || b.lat == null) return null;
    const key = [st.mode, st.date, a.lat, a.lng, b.lat, b.lng, Math.round(startMin / 30)].join('|');
    if (this._cache[key]) return this._cache[key];
    let route = null;
    try {
      const r = await Routes.routeFor({ mode: st.mode }, a, b, Planner.at(st.date, this.hm(startMin)));
      route = r && r.route;
      if (route && r.mode && r.mode !== st.mode) route = { ...route, _mode: r.mode };   // 아주 가까우면 걸어서
    } catch (e) { }
    if (!route) route = Routes.estimate(a, b, st.mode);
    this._cache[key] = route;
    return route;
  },
  guessRoutes(st) {
    return st.stops.map((x, i) => {
      const a = i === 0 ? st.origin : st.stops[i - 1].place, b = x.place;
      return a && b && a.lat != null && b.lat != null ? Routes.estimate(a, b, st.mode) : null;
    });
  },
  gapsFor(st, routes, rows) {
    return st.stops.map((x, i) => {
      const start = rows && rows[i] ? rows[i].start : 600;
      if (!routes[i]) return 30 + 10;
      const d = this.draft(st, i, start, routes[i]);
      if (routes[i]._mode) d.mode = routes[i]._mode;
      return this.gapOf(d);
    });
  },
  stopsIn(st) { return st.stops.map((x, i) => ({ fixed: x.fixed, stay: x.stay, autoStay: this.autoStay(st, i) })); },
  /** 실제 길찾기로 두 번까지 맞춤 (출발 시각에 따라 이동 시간이 달라서) */
  async build(st) {
    const opts = { firstStart: st.firstStart, prepMin: Number(State.settings.prepMin ?? 60) };
    const stops = this.stopsIn(st);
    let routes = this.guessRoutes(st);
    let r = this.solve(stops, this.gapsFor(st, routes, null), opts);
    if (!r.ok) return { ...r, routes };
    for (let round = 0; round < 2; round++) {
      const next = await Promise.all(r.rows.map((row, i) => this.leg(st, i, row.start)));
      routes = next.map((x, i) => x || routes[i]);
      const r2 = this.solve(stops, this.gapsFor(st, routes, r.rows), opts);
      const same = r2.ok && r2.rows.every((row, i) => row.start === r.rows[i].start);
      r = r2;
      if (!r.ok || same) break;
    }
    return { ...r, routes };
  },
};

/* ---------- 화면 ---------- */
const MultiPlanView = {
  MAX: 6,
  STAYS: [30, 60, 90, 120, 180],

  render(params = {}) {
    if (!this.st || params.date || params.fresh) {
      const S = State.settings, td = U.today();
      const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
      const date = params.date && params.date >= td ? params.date : U.ymd(tomorrow);
      this.st = {
        date, mode: S.defaultMode === 'walk' ? 'transit' : (S.defaultMode || 'car'), firstStart: '10:00',
        origin: S.home ? { ...S.home } : null,
        stops: [{ place: null, fixed: '', stay: null }, { place: null, fixed: '', stay: null }],
        result: null, from: params.from || 'home',
      };
    }
    this.draw();
  },

  back() {
    const f = this.st && this.st.from;
    this.st = null;
    if (f === 'day') App.navigate('day'); else if (f === 'register') App.navigate('register', { keep: true }); else App.navigate('home');
  },

  draw() {
    const s = this.st, dur = v => Register.durShort(v);
    const modes = [['car', '자가용'], ['transit', '대중교통'], ['taxi', '택시']];
    // 12/25: 시간 칸 글자를 '오후 2:00'처럼 직접 보여 줌 (12/24 점검: 칸이 좁아 오전/오후가 잘리고 '02:00'만 보였음)
    const tFace = (v, attrs) => `<span class="tp-face"><input class="input" type="time" data-tp value="${U.esc(v || '')}" ${attrs}><span class="tp-lab${v ? '' : ' empty'}" aria-hidden="true">${v ? MultiPlan.hmKo(v) : '시간 고르기'}</span></span>`;
    const placeBtn = (p, onclick, ph, icon) => `<button class="input place-btn mp-place ${p ? '' : 'empty'}" onclick="${onclick}">${U.icon(icon)} <span>${p ? `<b>${U.esc(p.name)}</b>${p.address ? `<small>${U.esc(p.address)}</small>` : ''}` : `<span class="muted">${ph}</span>`}</span></button>`;
    App.setMain(`
      <header class="subhead"><button class="back" onclick="MultiPlanView.back()" aria-label="뒤로"></button><h1>하루 일정 한 번에</h1><span></span></header>
      <p class="mp-lead">갈 곳을 순서대로 넣고 <b>약속 시간</b>이나 <b>머무는 시간</b>을 적으면, 출발·도착 시각을 자동으로 계산해요.</p>
      <div class="card mp-top">
        <label class="lbl">날짜</label>
        <input class="input" type="date" value="${s.date}" min="${U.today()}" onchange="MultiPlanView.set('date', this.value)">
        <label class="lbl">이동</label>
        <div class="seg">${modes.map(([v, l]) => `<button class="${s.mode === v ? 'on' : ''}" onclick="MultiPlanView.set('mode','${v}')">${l}</button>`).join('')}</div>
        <label class="lbl">출발지</label>
        ${placeBtn(s.origin, 'MultiPlanView.pickOrigin()', '어디서 출발해요?', s.origin && State.settings.home && s.origin.name === State.settings.home.name ? 'home' : 'pin')}
      </div>
      <ol class="mp-stops">
        ${s.stops.map((x, i) => `<li class="card mp-stop" data-i="${i}">
          <div class="mp-sh"><span class="mp-n">${i + 1}</span>${placeBtn(x.place, `MultiPlanView.pickStop(${i})`, '갈 곳 검색', 'pin')}</div>
          <div class="mp-tm">
            <label class="mp-fx"><span>약속 시간 <em>(선택)</em></span>
              <span class="mp-fxin">${tFace(x.fixed, `aria-label="${i + 1}번 약속 시간" onchange="MultiPlanView.setStop(${i},'fixed',this.value)"`)}${x.fixed ? `<button class="mp-x" onclick="MultiPlanView.setStop(${i},'fixed','')" aria-label="약속 시간 지우기">✕</button>` : ''}</span></label>
          </div>
          <div class="mp-stay"><span>머무는 시간</span>
            <div class="seg one-row">${this.STAYS.map(v => `<button class="${Number(x.stay) === v ? 'on' : ''}" onclick="MultiPlanView.setStop(${i},'stay',${v})">${dur(v)}</button>`).join('')}</div></div>
          <div class="mp-mv">
            <button onclick="MultiPlanView.move(${i},-1)" ${i === 0 ? 'disabled' : ''}>▲ 위로</button>
            <button onclick="MultiPlanView.move(${i},1)" ${i === s.stops.length - 1 ? 'disabled' : ''}>▼ 아래로</button>
            ${s.stops.length > 1 ? `<button onclick="MultiPlanView.remove(${i})">빼기</button>` : ''}
          </div>
          <p class="mp-err" id="mpErr${i}"></p>
        </li>`).join('')}
      </ol>
      ${s.stops.length < this.MAX ? `<button class="btn mp-add" onclick="MultiPlanView.add()">＋ 갈 곳 추가</button>` : ''}
      <div class="card mp-first" id="mpFirst" hidden>
        <label class="lbl">약속 시간이 하나도 없어요 · 첫 장소 도착</label>
        ${tFace(s.firstStart, `aria-label="첫 장소 도착 시간" onchange="MultiPlanView.set('firstStart', this.value || '10:00')"`)}
      </div>
      <div id="mpResult" class="mp-result" aria-live="polite"></div>
      <div class="cta-bar"><button id="mpSave" class="btn primary big" onclick="MultiPlanView.save()" disabled>일정 ${s.stops.length}개 등록</button></div>
    `);
    this.calc();
  },

  set(k, v) { this.st[k] = v; if (k === 'mode') this.draw(); else this.calc(); },
  setStop(i, k, v) {
    const x = this.st.stops[i];
    if (k === 'stay') x.stay = Number(x.stay) === v ? null : v;   // 한 번 더 누르면 풀림
    else x[k] = v;
    this.draw();
  },
  add() { this.st.stops.push({ place: null, fixed: '', stay: null }); this.draw(); },
  remove(i) { this.st.stops.splice(i, 1); this.draw(); },
  move(i, dir) { const s = this.st.stops, j = i + dir; if (j < 0 || j >= s.length) return; [s[i], s[j]] = [s[j], s[i]]; this.draw(); },
  pickOrigin() { PlacePicker.open('출발지', p => { this.st.origin = p; this.draw(); }); },
  pickStop(i) {
    const prev = i === 0 ? this.st.origin : this.st.stops[i - 1].place;
    PlacePicker.open(`${i + 1}번째 갈 곳`, p => { this.st.stops[i].place = p; this.draw(); }, { allowHome: true, near: prev && prev.lat ? { ...prev, label: prev.name } : null });
  },

  calc() { clearTimeout(this._t); this._t = setTimeout(() => this._calc(), 200); },
  async _calc() {
    const s = this.st, box = document.getElementById('mpResult');
    if (!s || !box) return;
    const anyFixed = s.stops.some(x => MultiPlan.toMin(x.fixed) != null);
    const first = document.getElementById('mpFirst');
    if (first) first.hidden = anyFixed;
    const missing = s.stops.findIndex(x => !x.place);
    const seq = (this._seq = (this._seq || 0) + 1);
    box.classList.add('busy');
    if (!box.innerHTML) box.innerHTML = '<p class="muted pad">계산하는 중…</p>';
    const r = await MultiPlan.build(s);
    if (seq !== this._seq || !document.getElementById('mpResult')) return;
    box.classList.remove('busy');
    s.result = r;
    s.stops.forEach((_, i) => { const el = document.getElementById('mpErr' + i); if (el) el.textContent = ''; });
    r.errors.forEach(e => { const el = document.getElementById('mpErr' + e.i); if (el) el.textContent = e.msg; });
    if (missing >= 0) { const el = document.getElementById('mpErr' + missing); if (el && !el.textContent) el.textContent = '갈 곳을 골라 주세요'; }
    const noOrigin = !s.origin;
    box.innerHTML = r.ok ? this.resultHtml(r) : (r.errors.find(e => e.i < 0) ? `<p class="muted pad">${U.esc(r.errors[0].msg)}</p>` : '');
    const btn = document.getElementById('mpSave');
    if (btn) {
      btn.disabled = !(r.ok && missing < 0 && !noOrigin);
      btn.textContent = noOrigin ? '출발지를 골라 주세요' : `일정 ${s.stops.length}개 등록`;
    }
  },

  resultHtml(r) {
    const s = this.st, H = m => MultiPlan.hm(m), dur = v => U.durLabel(v);
    const name = i => U.esc((s.stops[i].place && s.stops[i].place.name) || `${i + 1}번 장소`);
    const ex = (State.byDate ? State.byDate(s.date) : []).filter(x => !x._shared);
    const move = i => {
      const rt = r.routes[i], row = r.rows[i];
      const m = rt && rt._mode === 'walk' ? 'walk' : s.mode;
      const src = !rt ? '어림' : rt.source === 'estimate' ? '거리로 어림' : rt.source === 'tmap' ? '그 시각 교통 예상' : '';
      const tm = MultiPlan.shownTravel(s, i, row.start, rt);
      return `<li class="mp-mvl">${U.modeIcon(m)} ${Planner.MODES[m] ? Planner.MODES[m].label : ''} <b>${tm != null ? dur(tm) : '?'}</b>${src ? ` <small>${src}</small>` : ''}<small> · 여유 포함 ${dur(row.gap)} 전 출발</small></li>`;
    };
    let h = `<div class="card"><h3 class="mp-h">이렇게 움직이면 돼요</h3>`;
    if (ex.length) h += `<p class="mp-note warn">이 날 이미 있는 일정 ${ex.length}개: ${ex.slice(0, 3).map(x => `${U.esc(x.arriveBy || '')} ${U.esc(x.title)}`).join(' · ')}${ex.length > 3 ? ' …' : ''} — 등록하면 하루 동선에서 앞뒤 이동을 다시 맞춰요</p>`;
    h += `<ol class="mp-tl">`;
    h += `<li class="mp-ev"><span class="t">${H(r.wake)}</span><span>${Number(State.settings.prepMin ?? 60) > 0 ? `기상·준비 <small>준비 ${dur(Number(State.settings.prepMin ?? 60))}</small>` : '준비'}</span></li>`;
    h += `<li class="mp-ev go"><span class="t">${H(r.leaveHome)}</span><span>${U.esc(s.origin ? s.origin.name : '출발지')}에서 출발</span></li>`;
    r.rows.forEach((row, i) => {
      if (i > 0) {
        if (row.late) h += `<li class="mp-warn">⚠️ 이동 시간이 <b>${dur(row.late)}</b> 모자라요 — ${i + 1}번 약속을 ${H(row.start + row.late)} 뒤로 옮기거나 ${i}번 머무는 시간을 줄여 주세요</li>`;
        else h += `<li class="mp-ev go"><span class="t">${H(row.leave)}</span><span>${name(i - 1)}에서 출발${row.slack >= 10 ? ` <small>끝나고 ${dur(row.slack)} 여유</small>` : ''}</span></li>`;
      }
      h += move(i);
      h += `<li class="mp-stopl"><span class="t">${H(row.start)}</span><div><b>${i + 1}. ${name(i)}</b><small>${H(row.start)}–${H(row.end)} · ${dur(row.stay)}${row.assumed ? '으로 잡음' : ''}${row.fixed ? ' · 약속' : ''}</small></div></li>`;
    });
    h += `<li class="mp-ev end"><span class="t">${H(r.rows[r.rows.length - 1].end)}</span><span>마지막 일정 끝</span></li></ol>`;
    if (r.warns.some(w => w.kind === 'early')) h += `<p class="mp-note warn">기상이 ${H(r.wake)}로 너무 일러요. 첫 약속을 늦추거나 장소를 빼 보세요</p>`;
    h += `<p class="mp-note">출발 시각에는 이동 시간에 ${s.mode === 'car' ? '주차 시간과 ' : ''}여유 ${State.settings.bufferMin ?? 10}분을 넣었어요 (일정 화면과 같은 계산)</p></div>`;
    return h;
  },

  async save() {
    const s = this.st, r = s.result;
    if (!r || !r.ok || !s.origin || s.stops.some(x => !x.place)) return;
    const btn = document.getElementById('mpSave'); if (btn) btn.disabled = true;
    const list = [];
    s.stops.forEach((x, i) => {
      const row = r.rows[i], rt = r.routes[i];
      const d = MultiPlan.draft(s, i, row.start, rt ? { ...rt } : null);
      if (rt && rt._mode) { d.mode = rt._mode; delete d.route._mode; if (rt._mode === 'walk') d.walkAuto = true; }
      d.id = U.uid();
      if (i > 0) d.chained = { from: list[i - 1].id };   // 앞 일정 장소에서 바로 출발 (하루 동선과 같음)
      if (row.assumed) delete d.stayMin; else d.stayMin = row.stay;
      d.updatedAt = Date.now();
      list.push(d);
    });
    list.forEach(d => State.upsert(d));
    try { await U.quickWeather(); } catch (e) { }
    try { await Alarm.rescheduleAll(); } catch (e) { }
    const date = s.date;
    this.st = null;
    U.toast(`${list.length}곳 일정을 넣었어요 · ${MultiPlan.hm(r.leaveHome)} 출발`);
    App.navigate('day', { date, from: 'home' });
    if (typeof AutoNav !== 'undefined' && AutoNav.carFirstOn && AutoNav.carFirstOn(list[0])) setTimeout(() => AutoNav.carSheet(true), 900);
  },
};
window.MultiPlan = MultiPlan;
window.MultiPlanView = MultiPlanView;
if (typeof module !== 'undefined') module.exports = { MultiPlan, MultiPlanView };
