/* =========================================
   MyPlanner — 공통 도구(U) · 저장소(State)
   ========================================= */

const U = {
  /** 경로 요약에서 맨 앞 'N분 · '을 뺀 나머지 (시간을 이미 따로 보여 줄 때) */
  routeRest(summary) { return String(summary || '').replace(/^\s*(?:\d+\s*시간\s*)?\d+\s*분\s*·\s*/, ''); },
  /** 날씨는 잠깐(기본 2.5초)만 기다리고, 늦게 오면 받는 대로 알람을 다시 맞춤 */
  async quickWeather(ms = 2500) {
    if (typeof Weather === 'undefined') return;
    const p = Promise.resolve().then(() => Weather.refresh()).catch(() => 0);
    const done = await Promise.race([p.then(() => true), new Promise(r => setTimeout(() => r(false), ms))]);
    if (!done && typeof Alarm !== 'undefined') p.then(() => Alarm.rescheduleAll()).catch(() => {});
  },
  pad: n => String(n).padStart(2, '0'),
  hm(d) { return d ? `${U.pad(d.getHours())}:${U.pad(d.getMinutes())}` : ''; },
  ymd(d) { return `${d.getFullYear()}-${U.pad(d.getMonth() + 1)}-${U.pad(d.getDate())}`; },
  today() { return U.ymd(new Date()); },
  DOW: ['일', '월', '화', '수', '목', '금', '토'],
  dateLabel(ymd) {
    const [y, m, d] = ymd.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    const diff = Math.round((dt - new Date(new Date().toDateString())) / 86400000);
    const rel = { 0: '오늘', 1: '내일', 2: '모레', [-1]: '어제' }[diff];
    return `${m}월 ${d}일 (${U.DOW[dt.getDay()]})` + (rel ? ` · ${rel}` : '');
  },
  /** 기상 시각 같은 '전날' 표시용: 일정 날짜와 다르면 앞에 '전날' */
  hmRel(d, ymd) {
    const day = ymd ? Planner.at(ymd, '12:00').toDateString() : null;
    return (day && d.toDateString() !== day ? '전날 ' : '') + U.hm(d);
  },
  esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  },
  /** fetch + 시간 제한 (네트워크가 멈춰도 화면이 계속 기다리지 않게). 시간이 지나면 예외 */
  fetchT(url, opts = {}, ms = 12000) {
    if (typeof AbortController === 'undefined') return fetch(url, opts);
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), ms);
    return fetch(url, { ...opts, signal: ac.signal }).finally(() => clearTimeout(t));
  },
  /**
   * 밖에서 들어온 일정(공유 링크·가족 공유·서버)을 안전한 모양으로 정리.
   * 날짜·시각 형식, 숫자, id 글자, 길이를 맞추고 모르는 값은 버림. 날짜가 없으면 null.
   */
  cleanSchedule(o, { keepId = true } = {}) {
    if (!o || typeof o !== 'object') return null;
    const str = (v, n) => (typeof v === 'string' || typeof v === 'number') ? String(v).slice(0, n) : '';
    const num = (v, lo, hi, d) => { const x = Number(v); return isFinite(x) ? Math.max(lo, Math.min(hi, Math.round(x))) : d; };
    const YMD = /^\d{4}-\d{2}-\d{2}$/, HM = /^\d{2}:\d{2}$/;
    const ymd = v => (typeof v === 'string' && YMD.test(v) ? v : '');
    const hm = v => (typeof v === 'string' && HM.test(v) && +v.slice(0, 2) < 24 && +v.slice(3) < 60 ? v : '');
    const modes = typeof Planner !== 'undefined' ? Planner.MODES : { transit: 1, car: 1, taxi: 1, walk: 1, train: 1, flight: 1 };
    const mode = (v, d) => (typeof v === 'string' && modes[v] ? v : d);
    const word = v => str(v, 20).replace(/[^a-z_]/gi, '');
    const place = p => {
      if (!p || typeof p !== 'object') return null;
      const lat = Number(p.lat), lng = Number(p.lng);
      return { name: str(p.name, 80) || '장소', address: str(p.address, 160), ...(p.jibun ? { jibun: str(p.jibun, 160) } : {}), lat: isFinite(lat) ? lat : null, lng: isFinite(lng) ? lng : null };
    };
    const step = st => (st && typeof st === 'object' ? {
      type: word(st.type) || 'walk', label: str(st.label, 80), from: str(st.from, 80), to: str(st.to, 80),
      min: num(st.min, 0, 1440, 0), ...(st.stops != null ? { stops: num(st.stops, 0, 200, 0) } : {}), ...(st.way ? { way: str(st.way, 40) } : {}),
      ...(st.stationId != null ? { stationId: str(st.stationId, 20).replace(/[^0-9]/g, '') } : {}),
      ...(Array.isArray(st.routeIds) ? { routeIds: st.routeIds.slice(0, 10).map(x => str(x, 20).replace(/[^0-9]/g, '')) } : {}),
      ...(Array.isArray(st.routeNos) ? { routeNos: st.routeNos.slice(0, 10).map(x => str(x, 20)) } : {}),
      ...(st.fromArs != null ? { fromArs: str(st.fromArs, 12).replace(/[^0-9-]/g, '') } : {}), ...(st.toArs != null ? { toArs: str(st.toArs, 12).replace(/[^0-9-]/g, '') } : {}),
      ...(st.busLocalBlID != null ? { busLocalBlID: str(st.busLocalBlID, 12).replace(/[^0-9]/g, '') } : {}), ...(st.cityCode != null ? { cityCode: str(st.cityCode, 8).replace(/[^0-9]/g, '') } : {})
    } : null);
    const route = r => (r && typeof r === 'object' ? {
      travelMin: num(r.travelMin, 0, 1440, 0), source: word(r.source) || 'estimate', summary: str(r.summary, 100),
      steps: Array.isArray(r.steps) ? r.steps.slice(0, 30).map(step).filter(Boolean) : [],
      ...(r.arsChecked ? { arsChecked: true } : {}),
      ...(r.fare != null ? { fare: num(r.fare, 0, 1e6, 0) } : {}), ...(r.transfers != null ? { transfers: num(r.transfers, 0, 20, 0) } : {})
    } : null);
    const date = ymd(o.date);
    if (!date) return null;
    const t = o.trip && typeof o.trip === 'object' ? o.trip : {};
    const r = o.repeat && typeof o.repeat === 'object' ? o.repeat : {};
    const id = str(o.id, 120);
    const out = {
      ...(keepId && /^[\w\-:@.]{1,120}$/.test(id) ? { id } : {}),
      title: str(o.title, 80) || '일정', date, arriveBy: hm(o.arriveBy), mode: mode(o.mode, 'transit'),
      prepMin: num(o.prepMin, 0, 300, 60), bufferMin: num(o.bufferMin, 0, 120, 10),
      origin: place(o.origin), dest: place(o.dest), route: route(o.route), accessRoute: route(o.accessRoute), egressRoute: route(o.egressRoute),
      trip: { accessMode: mode(t.accessMode, 'transit'), egressMode: mode(t.egressMode, 'transit'), departTime: hm(t.departTime), arriveTime: hm(t.arriveTime),
        number: str(t.number, 30), seat: str(t.seat, 30), from: str(t.from, 30), to: str(t.to, 30), international: !!t.international,
        departStation: place(t.departStation), arriveStation: place(t.arriveStation), ...(t.marginMin != null ? { marginMin: num(t.marginMin, 0, 300, 15) } : {}) },
      memo: str(o.memo, 1000),
      repeat: { type: ['none', 'daily', 'weekdays', 'weekly'].includes(r.type) ? r.type : 'none',
        days: Array.isArray(r.days) ? [...new Set(r.days.map(Number).filter(d => d >= 0 && d <= 6))] : [], until: ymd(r.until), skipHolidays: r.skipHolidays !== false },
      skips: Array.isArray(o.skips) ? o.skips.map(ymd).filter(Boolean).slice(0, 400) : [],
      overrides: {}
    };
    if (o.overrides && typeof o.overrides === 'object') Object.keys(o.overrides).slice(0, 400).forEach(k => {
      const v = o.overrides[k];
      if (!ymd(k) || !v || typeof v !== 'object') return;
      const ov = {};
      if (v.arriveBy != null) ov.arriveBy = hm(v.arriveBy);
      if (v.endBy != null) ov.endBy = hm(v.endBy);
      if (v.prepMin != null) ov.prepMin = num(v.prepMin, 0, 300, 60);
      if (v.bufferMin != null) ov.bufferMin = num(v.bufferMin, 0, 120, 10);
      if (v.alarmOff != null) ov.alarmOff = !!v.alarmOff;
      if (v.rainEarly) ov.rainEarly = true; // 비 예보로 '이 날만 10분 일찍'을 이미 누름
      if (v.trip && typeof v.trip === 'object') ov.trip = { ...out.trip, departTime: hm(v.trip.departTime) || out.trip.departTime };
      if (v.origin) ov.origin = place(v.origin);
      if (v.route) ov.route = route(v.route);
      // 이 날만 이동 수단 (기차·비행기는 일정 자체가 달라서 빼고 버스·지하철/자가용/택시/도보만)
      if (typeof v.mode === 'string' && ['transit', 'car', 'taxi', 'walk'].includes(v.mode)) ov.mode = v.mode;
      if (v.walkAuto) ov.walkAuto = true;
      if (v.chained) ov.chained = { from: str(v.chained.from, 120) };
      else if (v.chained === false) ov.chained = false; // 이 날만 연결 풀기
      if (v.homeFirst) ov.homeFirst = true; // 이 날만 집에 들렀다 가요 (12/03)
      if (v.homeLeg && typeof v.homeLeg === 'object') ov.homeLeg = { route: route(v.homeLeg.route), from: place(v.homeLeg.from) };
      out.overrides[k] = ov;
    });
    if (hm(o.endBy)) out.endBy = hm(o.endBy);
    if (o.alarm && typeof o.alarm === 'object') { out.alarm = {}; ['wake', 'preDepart', 'depart', 'nightBefore', 'goHome'].forEach(k => { if (k in o.alarm) out.alarm[k] = !!o.alarm[k]; }); }
    if (o.alarmOff != null) out.alarmOff = !!o.alarmOff;
    if (o.chained && typeof o.chained === 'object') out.chained = { from: str(o.chained.from, 120) };
    if (o.startNow) out.startNow = true;
    const la = Number(o.leftAt); if (o.startNow && isFinite(la) && la > 0) out.leftAt = la;
    if (o.homeFirst) out.homeFirst = true;
    // 12/03 종류·머무는 시간·골프 (가족 공유·서버로 오가도 유지)
    if (o.kind) out.kind = str(o.kind, 10);
    if (o.kindSet) out.kindSet = true;
    if (o.titleAuto) out.titleAuto = true;
    if (o.stayMin != null && Number(o.stayMin) > 0) out.stayMin = num(o.stayMin, 0, 1440, 60);
    if (o.golf && typeof o.golf === 'object' && hm(o.golf.teeOff)) out.golf = { teeOff: hm(o.golf.teeOff), mealBefore: !!o.golf.mealBefore, mealAfter: !!o.golf.mealAfter, meetSet: !!o.golf.meetSet, ...(o.golf.pre && typeof o.golf.pre === 'object' ? { pre: { where: o.golf.pre.where === 'rest' ? 'rest' : 'club', min: [40, 60, 90].includes(+o.golf.pre.min) ? +o.golf.pre.min : 60, legMin: Math.max(0, Math.min(180, Math.round(+o.golf.pre.legMin || 0))), ...(o.golf.pre.place && isFinite(+o.golf.pre.place.lat) && isFinite(+o.golf.pre.place.lng) ? { place: { name: str(o.golf.pre.place.name, 80), address: str(o.golf.pre.place.address || '', 160), lat: +o.golf.pre.place.lat, lng: +o.golf.pre.place.lng } } : {}) } } : {}), ...(o.golf.post && typeof o.golf.post === 'object' ? { post: { where: o.golf.post.where === 'rest' ? 'rest' : 'club', min: [40, 60, 90, 120].includes(+o.golf.post.min) ? +o.golf.post.min : 60, legMin: Math.max(0, Math.min(180, Math.round(+o.golf.post.legMin || 0))), ...(hm(o.golf.post.start) ? { start: hm(o.golf.post.start) } : {}), ...(o.golf.post.place && isFinite(+o.golf.post.place.lat) && isFinite(+o.golf.post.place.lng) ? { place: { name: str(o.golf.post.place.name, 80), address: str(o.golf.post.place.address || '', 160), lat: +o.golf.post.place.lat, lng: +o.golf.post.place.lng } } : {}) } } : {}) };
    if (o.homeLeg && typeof o.homeLeg === 'object') out.homeLeg = { route: route(o.homeLeg.route), from: place(o.homeLeg.from) }; // 앞 일정 → 집 구간 (하루 동선 '집에 들렀다 가요')
    if (o.modeSet) out.modeSet = true;   // 사용자가 직접 고른 수단 (가까워도 도보로 바꾸지 않음)
    if (o.walkAuto) out.walkAuto = true; // 가까운 거리라 자동으로 도보
    if (o.goHome && typeof o.goHome === 'object') out.goHome = { on: !!o.goHome.on, mode: mode(o.goHome.mode, 'transit'), lastTime: hm(o.goHome.lastTime), route: route(o.goHome.route), to: place(o.goHome.to) };
    if (o.pack && typeof o.pack === 'object') out.pack = { add: (o.pack.add || []).slice(0, 50).map(x => str(x, 30)).filter(Boolean), removed: (o.pack.removed || []).slice(0, 50).map(x => str(x, 30)).filter(Boolean) };
    if (o.packDone && typeof o.packDone === 'object') { out.packDone = {}; Object.keys(o.packDone).slice(0, 30).forEach(k => { if (ymd(k) && Array.isArray(o.packDone[k])) out.packDone[k] = o.packDone[k].slice(0, 50).map(x => str(x, 30)); }); }
    const ua = Number(o.updatedAt); if (isFinite(ua) && ua > 0) out.updatedAt = ua;
    return out;
  },
  uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); },
  toast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(U._t);
    U._t = setTimeout(() => el.classList.remove('show'), 2600);
  },
  /** 아래쪽 띠 + [되돌리기] (ms 동안). 누르면 fn 실행 */
  undoBar(msg, fn, ms = 5000) {
    let el = document.getElementById('undoBar');
    if (!el) { el = document.createElement('div'); el.id = 'undoBar'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
    el.innerHTML = `<span></span><button type="button">되돌리기</button>`;
    el.firstChild.textContent = msg;
    clearTimeout(U._ub);
    const hide = () => el.classList.remove('show');
    el.querySelector('button').onclick = () => { clearTimeout(U._ub); hide(); fn(); };
    requestAnimationFrame(() => el.classList.add('show'));
    U._ub = setTimeout(hide, ms);
  },
  /** 입체 아이콘 (img/icons) — 같은 뜻이면 앱 어디서나 같은 그림 */
  /** 글자 사이 작은 아이콘은 선 아이콘으로 통일. 큰 그림(이동수단 고르기·목록 그림)만 cls에 '3d'를 넣어 입체 그림으로 */
  icon(name, cls = '') {
    if (!/\b3d\b/.test(cls) && typeof Icons !== 'undefined') {
      const svg = Icons.svg({ group: 'users' }[name] || name, cls);
      if (svg) return svg;
    }
    return `<img class="emo ${cls}" src="img/icons/${name}.png" alt="">`;
  },
  MODE_ICON: { transit: 'bus', bus: 'bus', subway: 'subway', car: 'car', taxi: 'taxi', walk: 'walk', train: 'train', flight: 'plane' },
  modeIcon(mode, cls = '') { return U.icon(U.MODE_ICON[mode] || 'bus', cls); },
  /** 일정 이름에 장소 이름이 이미 들어 있으면 true — '강남파이낸스센터 · 강남파이낸스센터'처럼 두 번 안 쓰려고 (12/05 실사용 점검) */
  hasPlace(title, place) {
    const k = v => String(v || '').replace(/\s+/g, '');
    return !!k(place) && k(title).includes(k(place));
  },

  durLabel(min) {
    min = Math.round(min);
    if (min < 60) return `${min}분`;
    return `${Math.floor(min / 60)}시간` + (min % 60 ? ` ${min % 60}분` : '');
  }
};

const State = {
  schedules: [],
  settings: {
    name: '',
    home: null,            // { name, address, lat, lng }
    defaultMode: 'transit',
    prepMin: 60,
    bufferMin: 10,
    alarm: { wake: true, preDepart: true, depart: true, nightBefore: true },
    homeWin: { on: true, from: '18:00', to: '23:00' }   // 홈 '집으로' 버튼이 보이는 시간대
  },

  load() {
    try { this.schedules = JSON.parse(localStorage.getItem('mp_schedules') || '[]'); } catch (e) { this.schedules = []; }
    try { Object.assign(this.settings, JSON.parse(localStorage.getItem('mp_settings') || '{}')); } catch (e) {}
  },
  save() {
    try {
      localStorage.setItem('mp_schedules', JSON.stringify(this.schedules));
      localStorage.setItem('mp_settings', JSON.stringify(this.settings));
    } catch (e) { U.toast('저장 공간이 부족해요.'); }
    if (typeof Cloud !== 'undefined' && Cloud.notePrefs) Cloud.notePrefs();   // 집·자주 가는 곳 등이 바뀌면 계정에도 (12/02)
  },
  get(id) { return this.schedules.find(s => s.id === id); },
  /** 사용자가 바꾼 일정 저장 → 로그인 상태면 서버에도 올림 (공유받은 일정은 내 폰에만) */
  upsert(s) {
    if (!s._shared) { const prev = this.get(s.id); s.updatedAt = Math.max(Date.now(), ((prev && prev.updatedAt) || 0) + 1); } // 같은 순간 두 번 고쳐도 순서가 구분되게
    this.putRaw(s);
    this.save();
    if (!s._shared && typeof Cloud !== 'undefined') Cloud.markDirty(s.id);
  },
  /** 서버에서 받은 일정 넣기 (다시 올리지 않음) */
  putRaw(s) {
    const i = this.schedules.findIndex(x => x.id === s.id);
    if (i >= 0) this.schedules[i] = s; else this.schedules.push(s);
    this.schedules.sort((a, b) => (a.date + (a.arriveBy || a.trip?.departTime || '')).localeCompare(b.date + (b.arriveBy || b.trip?.departTime || '')));
  },
  remove(id) {
    const s = this.get(id);
    this.schedules = this.schedules.filter(x => x.id !== id);
    this.save();
    if (s && !s._shared && typeof Cloud !== 'undefined') Cloud.markDirty(id);
  },
  /** 그 날짜의 일정 (반복 일정은 그날 회차로 펼침) */
  byDate(ymd) {
    return Recur.between(this.schedules, ymd, ymd)
      .sort((a, b) => Planner.compute(a).wakeAt - Planner.compute(b).wakeAt);
  },
  /** 앞으로 days일 동안의 일정 회차 + 계산 결과 (지난 일정 제외) */
  upcoming(days = 14) {
    const now = Date.now();
    const from = U.ymd(new Date(now - 86400000));
    const to = Recur.shift(U.today(), days);
    return Recur.between(this.schedules, from, to)
      .map(s => ({ s, plan: Planner.compute(s) }))
      .filter(x => State.keepUntil(x.plan) > now)
      .sort((a, b) => a.plan.wakeAt - b.plan.wakeAt);
  },
  /** 일정을 '지난 일정'으로 빼는 시각(ms): 도착+30분, 끝나는 시간·집 도착·막차 출발 중 가장 늦은 것
      (밤 약속 중에 홈이 '첫 일정 만들기'로 비지 않게, 11-18 점검) */
  keepUntil(plan) {
    const endItem = (plan.items || []).find(i => i.kind === 'end');
    return Math.max(plan.arriveAt.getTime() + 30 * 60000, endItem ? endItem.at.getTime() : 0,
      plan.homeAt ? plan.homeAt.getTime() : 0, plan.lastLeaveAt ? plan.lastLeaveAt.getTime() : 0);
  },
  /** 반복 일정 중 '단발 일정이 아닌' 원본 목록 */
  repeating() { return this.schedules.filter(s => Recur.isRepeating(s) && !s._shared); }
};
