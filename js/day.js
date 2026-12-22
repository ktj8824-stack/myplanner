/* =========================================
   MyPlanner — 하루 동선
   같은 날 일정이 여러 개면 순서대로 이어서 보여 주고,
   일정 사이 여유 시간·겹침을 알려 주고, '앞 일정 장소에서 바로 출발'로 바꿀 수 있게 함
   - DayPlan: 화면과 무관한 계산 (test/day.test.js)
   - DayView: 하루 동선 화면
   ========================================= */

const DayPlan = {
  /** 일정이 시작되는 시각 (약속 시각 / 기차·비행기 출발) */
  startOf({ s, plan }) {
    if (Planner.isTrip(s.mode) && s.trip && s.trip.departTime) return Planner.at(s.date, s.trip.departTime);
    return s.arriveBy ? Planner.at(s.date, s.arriveBy) : plan.arriveAt;
  },
  /** 일정이 끝나는 시각 (끝나는 시간을 넣은 경우만, 기차·비행기는 도착) */
  endOf(x) {
    const { s, plan } = x;
    if (Planner.isTrip(s.mode)) return plan.arriveAt;
    const hm = Planner.endHM(s);   // 12/03: 끝나는 시간을 안 넣었어도 머무는 시간(고른 값·종류 기본값)으로
    if (!hm) return null;
    let end = Planner.at(s.date, hm);
    const start = this.startOf(x);
    if (end <= start) end = Planner.addMin(end, 24 * 60);
    return end;
  },
  /** 일정이 끝나고 있는 곳 */
  placeOf({ s }) {
    if (s.dest) return Planner.endPlace(s) || s.dest;   // 골프 라운딩 후 다른 식당이면 그 식당에서 끝남
    if (Planner.isTrip(s.mode) && s.trip) return s.trip.arriveStation || null;
    return null;
  },
  near(a, b) {
    if (!a || !b || a.lat == null || b.lat == null) return false;
    return Math.abs(a.lat - b.lat) < 0.002 && Math.abs(a.lng - b.lng) < 0.0025; // 약 200m
  },
  /** 두 곳 사이 직선거리(m). 좌표가 없으면 null */
  distM(a, b) {
    if (!a || !b || a.lat == null || b.lat == null || a.lng == null || b.lng == null) return null;
    const R = 6371000, rad = x => x * Math.PI / 180;
    const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  },
  NEAR_HOME_M: 300,
  /** a와 b가 m미터 안 (좌표를 모르면 false) */
  within(a, b, m = this.NEAR_HOME_M) {
    const x = this.distM(a, b);
    return x != null && x <= m;
  },

  /* ---------- 집이 아닌 곳에서 출발 (11-23 점검: 회사에서 바로 가는데 준비 알람이 회사에서 울림) ---------- */
  /** 출발지가 집에서 300m보다 멀면 true (집 주소가 없거나 좌표를 모르면 false) */
  awayFromHome(origin, home = State.settings && State.settings.home) {
    const x = this.distM(origin, home);
    return x != null && x > this.NEAR_HOME_M;
  },
  /** 집이 아닌 곳에서 출발로 고르면: 준비 '바로 출발'(0) + 준비(기상) 알람 끔. 바꿨으면 true */
  applyAway(d, home = State.settings && State.settings.home) {
    if (!d || d.chained || d.startNow || !this.awayFromHome(d.origin, home)) return false;
    d.prepMin = 0;
    d.alarm = { ...(d.alarm || {}), wake: false };
    return true;
  },

  /**
   * [{s, plan}] → 출발 순서대로 [{ s, plan, start, end, prev?, gapMin?, knownEnd?, conflict?, canChain? }]
   * gapMin: 앞 일정이 끝난(모르면 시작한) 뒤 이 일정 출발까지 남는 시간
   * conflict: 앞 일정이 시작(또는 끝나기) 전에 출발해야 함
   * canChain: 앞 일정 장소에서 바로 출발로 바꿀 수 있음 (지금은 다른 곳 — 보통 집 — 에서 출발)
   */
  build(entries) {
    const list = entries.slice().sort((a, b) => a.plan.departAt - b.plan.departAt);
    return list.map((x, i) => {
      const r = { ...x, start: this.startOf(x), end: this.endOf(x) };
      const prev = list[i - 1];
      if (prev) {
        const pStart = this.startOf(prev);
        let pEnd = this.endOf(prev);
        // 끝을 정하지 않은 앞 일정(기본 머무는 시간)이 다음 출발보다 늦게 끝나면 잠깐 들르는 일정으로 봄 → 끝 모름 (12-04 점검 M23)
        const firm = Planner.isTrip(prev.s.mode) || !!Planner.explicitEndHM(prev.s);
        if (pEnd && !firm && x.plan.departAt < pEnd) pEnd = null;
        const ref = pEnd || pStart;
        r.prev = prev;
        r.knownEnd = !!pEnd;
        r.gapMin = Math.round((x.plan.departAt - ref) / 60000);
        r.conflict = x.plan.departAt < pStart || (!!pEnd && x.plan.departAt < pEnd);
        // 이어서 출발: 출발은 앞 일정 끝으로 미뤘지만(Planner.compute) 그래서 약속에 늦으면 겹침으로 알림 (숫자는 plan.lateMin 그대로)
        if (x.plan.heldByPrev && x.plan.lateMin > 0) { r.conflict = true; r.lateMin = x.plan.lateMin; }
        const place = this.placeOf(prev);
        r.prevPlace = place;
        r.canChain = !!place && !x.plan.chained && !x.s._shared && !this.near(x.s.origin, place);
      }
      return r;
    });
  },

  /* ---------- 집에 들렀다 가요 (12/03) ---------- */
  ASSUME_STAY_MIN: 60, // 앞 일정이 끝나는 시간을 모르면 1시간 있다가 나온다고 보고 계산
  /**
   * 앞 일정 → 집 → 이 일정. { from, leaveAt, homeAt, legMin, slack(집에서 머무는 분, 음수면 늦음), lateMin, assumed, pending }
   * pending: 집으로 가는 길을 아직 못 찾음
   */
  homeDetour(x, home) {
    const { s, plan, prev } = x;
    if (!prev || !s.homeFirst || !s.origin) return null;   // 12/03: 집뿐 아니라 고른 곳(s.origin)에 들렀다 감
    const from = this.placeOf(prev);
    if (!from) return null;
    const pEnd = this.endOf(prev);
    const leaveAt = pEnd || Planner.addMin(this.startOf(prev), this.ASSUME_STAY_MIN);
    const leg = s.homeLeg && s.homeLeg.route;
    if (!leg) return { from, leaveAt, assumed: !pEnd, pending: true };
    const legMin = Math.round(leg.travelMin || 0);
    const homeAt = Planner.addMin(leaveAt, legMin);
    const slack = Math.round((plan.departAt - homeAt) / 60000);
    // 집에서 바로 다시 나가도 늦으면: 실제 도착 시각과 약속보다 몇 분 늦는지 (여유 시간 안이면 늦지는 않음)
    const arriveAt = slack < 0 ? Planner.addMin(plan.arriveAt, -slack) : plan.arriveAt;
    const lateMin = Math.max(0, Math.round((arriveAt - this.startOf(x)) / 60000));
    return { from, leaveAt, homeAt, legMin, slack, arriveAt, lateMin, assumed: !pEnd, pending: false };
  },

  /* ---------- 같은 날 앞뒤 약속 자동 연결 ---------- */
  CHAIN_MAX_GAP_MIN: 180, // 앞 약속이 끝나고 3시간 안이면 집에 안 들르고 바로 가는 것으로 봄

  /** 일정 d(초안)의 시작 시각 (도착 약속 / 기차·비행기 출발) */
  startOfDraft(d) {
    if (Planner.isTrip(d.mode)) return d.trip && d.trip.departTime ? Planner.at(d.date, d.trip.departTime) : null;
    return d.arriveBy ? Planner.at(d.date, d.arriveBy) : null;
  },

  /** 같은 날 d보다 먼저 끝나는 바로 앞 약속 { s, place, end } (끝나는 시간을 아는 것만). 없으면 null */
  prevFor(d, extra = []) {
    const start = this.startOfDraft(d);
    if (!start || !d.date) return null;
    const list = State.byDate(d.date).concat(extra.filter(x => x && x.date === d.date))
      .filter(o => (o.baseId || o.id) !== (d.baseId || d.id) && !o._shared)
      .map(o => { try { return { s: o, plan: Planner.compute(o) }; } catch (e) { return null; } })
      .filter(x => x && !x.plan.invalid)
      .map(x => ({ s: x.s, start: this.startOf(x), end: this.endOf(x), place: this.placeOf(x) }))
      .filter(x => x.end && x.place && x.start < start && x.end <= start)
      .sort((a, b) => b.end - a.end);
    return list[0] || null;
  },

  /**
   * 집(300m 안)으로 가는 일정: 같은 날 바로 앞 약속 { s, place, end } — 앞 약속이 끝나는 시간을 몰라도 시작 기준으로 (11-23 점검:
   * 잠실역에서 아이를 태우고 바로 옆 집으로 가는데 '집에서 준비 60분 → 1분 이동'으로 잡힘). 없으면 null
   */
  prevForHome(d, extra = []) {
    const home = State.settings && State.settings.home;
    if (!d || !d.dest || !home || !this.within(d.dest, home)) return null;
    const start = this.startOfDraft(d);
    if (!start || !d.date) return null;
    const list = State.byDate(d.date).concat(extra.filter(x => x && x.date === d.date))
      .filter(o => (o.baseId || o.id) !== (d.baseId || d.id) && !o._shared)
      .map(o => { try { return { s: o, plan: Planner.compute(o) }; } catch (e) { return null; } })
      .filter(x => x && !x.plan.invalid)
      .map(x => { const st = this.startOf(x), end = this.endOf(x); return { s: x.s, start: st, end: end || st, place: this.placeOf(x) }; })
      .map(x => ({ ...x, end: x.end > start ? start : x.end }))   // 12/03: 머무는 시간 기본값이 다음 약속을 넘으면 다음 약속 시각까지로 (픽업처럼 짧게 들르는 일정)
      .filter(x => x.place && x.start < start)
      .sort((a, b) => b.end - a.end);
    const p = list[0];
    if (!p || (start - p.end) / 60000 > this.CHAIN_MAX_GAP_MIN) return null;
    return p;
  },

  /** 앞 약속 장소에서 이어서 출발로 바꿈 (기상·준비 없이 출발 알람만) */
  chainTo(d, prev) {
    const p = prev.place;
    d.origin = { name: p.name, address: p.address || '', lat: p.lat, lng: p.lng };
    d.chained = { from: prev.s.baseId || prev.s.id };
    d.prepMin = 0;
    d.alarm = { ...(d.alarm || {}), wake: false, nightBefore: false };
    d.route = null;
    return prev;
  },

  /**
   * 시간·날짜를 바꾼 뒤에도 '앞 일정에서 이어서 출발'이 말이 되는지.
   * 앞 일정이 그날 없거나, 이 일정이 앞 일정이 끝나기 전에 시작하면 true (연결을 풀어야 함)
   */
  chainBroken(d) {
    if (!d || !d.chained || d.startNow) return false;
    const p = State.get(d.chained.from);
    if (!p || !d.date || !Recur.occursOn(p, d.date)) return true;
    const po = Recur.isRepeating(p) ? Recur.instance(p, d.date) : p;
    let plan;
    try { plan = Planner.compute(po); } catch (e) { return true; }
    const end = this.endOf({ s: po, plan }) || this.startOf({ s: po, plan });
    const start = this.startOfDraft(d);
    return !end || !start || end > start;
  },

  /**
   * 앞 일정이 없어진(삭제된) '앞 일정에서 이어서 출발' 일정을 집에서 출발로 되돌림 (12/03).
   * 반복 일정의 날짜별 연결(overrides)도 같이. 바꾼 일정들의 원래 값을 돌려줌 (삭제 되돌리기용)
   */
  async fixOrphans() {
    const has = id => !!State.get(id);
    const changed = [];
    for (const s of [...State.schedules]) {
      if (s._shared) continue;
      let dirty = false, bak = null;
      const keep = () => { if (!bak) bak = JSON.parse(JSON.stringify(s)); };
      if (s.chained && s.chained.from && !has(s.chained.from)) {
        keep();
        try { Object.assign(s, await this.unchainPatch(s)); } catch (e) { Object.assign(s, { chained: false, origin: State.settings.home ? { ...State.settings.home } : s.origin, prepMin: +State.settings.prepMin || 60 }); }
        s.alarm = { ...(s.alarm || {}), wake: true };
        dirty = true;
      }
      const ovs = s.overrides || {};
      for (const ymd of Object.keys(ovs)) {
        const ov = ovs[ymd];
        if (!ov || !ov.chained || !ov.chained.from || has(ov.chained.from)) continue;
        keep();
        let patch;
        try { patch = await this.unchainPatch(Recur.instance(s, ymd)); } catch (e) { patch = { origin: State.settings.home ? { ...State.settings.home } : undefined, prepMin: +State.settings.prepMin || 60 }; }
        const nov = { ...ov, ...patch };
        delete nov.chained;   // 이 날 연결 풀기 → 기본(집에서 출발)으로
        if (nov.origin === undefined) delete nov.origin;
        s.overrides = { ...(s.overrides || {}), [ymd]: nov };
        dirty = true;
      }
      if (dirty) { State.upsert(s); changed.push(bak); }
    }
    return changed;
  },

  /** 연결을 풀 때 바꿀 값: 집에서 출발(경로도 집 기준으로 다시) + 준비 시간·기상 알람 복구 */
  async unchainPatch(d) {
    const st = State.settings;
    const home = st.home ? { ...st.home } : null;
    let rp = null;
    if (home && d.dest && !Planner.isTrip(d.mode)) {
      try { rp = await Routes.routeFor(d, home, Planner.goTo(d), d.arriveBy ? Planner.at(d.date, d.arriveBy) : null); } catch (e) {}
    }
    // 가까우면 도보로 (집 → 유치원 300m에 '정류장·역 대기'가 붙지 않게), 자동 도보였는데 멀어지면 버스·지하철로
    const mp = home && rp && rp.mode !== d.mode ? { mode: rp.mode, walkAuto: rp.walkAuto } : {};
    return { chained: false, origin: home || d.origin, route: home ? (rp && rp.route) || null : d.route, prepMin: +st.prepMin || 60, ...mp };
  },

  /**
   * 새 일정: 앞 약속이 끝나고 얼마 안 돼 시작하면 출발지를 앞 약속 장소로 (기상 없이 출발 알람만).
   * 사용자가 '집에서 출발'을 고른 일정(homeFirst)·지금 위치 출발·이미 연결된 일정은 그대로. 바뀌면 앞 약속을 돌려줌
   */
  applyAuto(d, extra = []) {
    // 반복 일정은 첫날 앞 약속 하나 때문에 매일 그 장소에서 출발로 바뀌면 안 됨 (수동 연결 버튼도 반복은 뺌)
    if (!d || d.startNow || d.homeFirst || d.chained || Planner.isTrip(d.mode) || (typeof Recur !== 'undefined' && Recur.isRepeating(d))) return null;
    // 집 근처로 가는 일정은 앞 약속 장소가 집 바로 옆이어도 이어서 출발 (집에서 준비할 일이 없음)
    const hp = this.prevForHome(d, extra);
    if (hp) return this.chainTo(d, hp);
    const prev = this.prevFor(d, extra);
    if (!prev) return null;
    const start = this.startOfDraft(d);
    if ((start - prev.end) / 60000 > this.CHAIN_MAX_GAP_MIN) return null;
    if (this.near(d.origin, prev.place)) return null;
    return this.chainTo(d, prev);
  },

  /**
   * 12/03 하루 동선 자동 연결: 같은 날 일정은 두 번째부터 '앞 일정 장소에서 출발'.
   * 약속 시각에 맞춰 그날 그 시간 기준 걸리는 시간으로 경로를 다시 찾아 출발 시각을 정함 (기상·준비 알람 없음).
   * 빼는 것: 기차·비행기, 지금 위치에서 바로 출발, '집에 들렀다 가요'(homeFirst), 이 날만 연결을 푼 날, 가족에게 받은 일정, 앞 일정과 같은 장소.
   * 경로를 못 찾으면(인터넷 등) 그 일정은 그대로 두고 다음에 다시. 바꾼 일정 이름들을 돌려줌
   */
  async autoChainDay(ymd) {
    if (!ymd || this._chaining) return [];
    this._chaining = true;
    const changed = [];
    try {
      const list = State.byDate(ymd).filter(o => !o._shared)
        .map(o => { try { return { s: o, plan: Planner.compute(o) }; } catch (e) { return null; } })
        .filter(x => x && !x.plan.invalid)
        .sort((a, b) => this.startOf(a) - this.startOf(b));
      for (let i = 1; i < list.length; i++) {
        const x = list[i], s = x.s, prev = list[i - 1];
        if (Planner.isTrip(s.mode) || s.startNow || s.homeFirst || s.chained === false || !s.dest || !s.arriveBy) continue;
        const place = this.placeOf(prev), prevId = prev.s.baseId || prev.s.id;
        if (!place || place.lat == null || this.near(place, s.dest)) continue;
        if (s.chained && s.chained.from === prevId && this.near(s.origin, place) && s.route) continue;   // 이미 맞음
        const origin = { name: place.name, address: place.address || '', lat: place.lat, lng: place.lng };
        let rp = null;
        try { rp = await Routes.routeFor(s, origin, Planner.goTo(s), Planner.at(ymd, s.arriveBy)); } catch (e) {}
        if (!rp || !rp.route) continue;
        const base = State.get(s.baseId || s.id);
        if (!base) continue;
        const patch = { origin, route: rp.route, chained: { from: prevId }, prepMin: 0, ...(rp.mode && rp.mode !== s.mode ? { mode: rp.mode, walkAuto: rp.walkAuto } : {}) };
        if (Recur.isRepeating(base)) base.overrides = { ...(base.overrides || {}), [ymd]: { ...((base.overrides || {})[ymd] || {}), ...patch } };
        else { Object.assign(base, patch); base.alarm = { ...(base.alarm || {}), wake: false }; }
        State.upsert(base);
        changed.push(s.title || (s.dest && s.dest.name) || '일정');
      }
      if (changed.length && typeof Alarm !== 'undefined') { try { await Alarm.rescheduleAll(); } catch (e) {} }
    } finally { this._chaining = false; }
    return changed;
  },

  /**
   * x를 저장한 뒤: 같은 날 x 바로 다음 약속이 x의 앞 약속(또는 집)에서 출발로 되어 있으면 x 장소에서 출발로 바꿈.
   * (사이에 끼워 넣은 경우) 경로를 다시 찾아 저장. 바뀐 일정 이름을 돌려줌
   */
  async rechainNext(x) {
    if (!x || !x.date) return null;
    const xs = Recur.resolve((x.baseId || x.id) + (Recur.isRepeating(x) ? '@' + x.date : '')) || x;
    let xp;
    try { xp = Planner.compute(xs); } catch (e) { return null; }
    const xEnd = this.endOf({ s: xs, plan: xp }), xPlace = this.placeOf({ s: xs });
    if (!xEnd || !xPlace) return null;
    const xStart = this.startOf({ s: xs, plan: xp });
    const xId = xs.baseId || xs.id;
    const nexts = State.byDate(x.date).filter(o => (o.baseId || o.id) !== xId && !o._shared && !Planner.isTrip(o.mode))
      .map(o => ({ o, plan: Planner.compute(o) })).filter(n => !n.plan.invalid)
      .map(n => ({ ...n, start: this.startOf({ s: n.o, plan: n.plan }) }))
      .filter(n => n.start > xStart).sort((a, b) => a.start - b.start);
    const n = nexts[0];
    if (!n || n.o.startNow || (n.o.homeFirst && !n.o.chained) || n.start < xEnd) return null;
    if ((n.start - xEnd) / 60000 > this.CHAIN_MAX_GAP_MIN) return null;
    if (n.o.chained && n.o.chained.from === xId) return null;
    const prevOfX = xs.chained ? xs.chained.from : null;
    // 다음 약속이 집에서 출발이거나, x의 앞 약속에서 이어서 가던 경우만 바꿈 (사용자가 일부러 고른 다른 출발지는 존중)
    const fromHome = !n.o.chained && State.settings.home && this.near(n.o.origin, State.settings.home);
    const fromPrevOfX = n.o.chained && (n.o.chained.from === prevOfX || !State.get(n.o.chained.from));
    if (!fromHome && !fromPrevOfX && n.o.chained) return null;
    if (!fromHome && !n.o.chained) return null;
    const origin = { name: xPlace.name, address: xPlace.address || '', lat: xPlace.lat, lng: xPlace.lng };
    let rp = null;
    try { rp = await Routes.routeFor(n.o, origin, Planner.goTo(n.o), n.o.arriveBy ? Planner.at(x.date, n.o.arriveBy) : null); } catch (e) {}
    const base = State.get(n.o.baseId || n.o.id);
    if (!base) return null;
    const patch = { origin, route: rp ? rp.route : null, chained: { from: xId }, prepMin: 0, ...(rp && rp.mode !== n.o.mode ? { mode: rp.mode, walkAuto: rp.walkAuto } : {}) };
    if (Recur.isRepeating(base)) base.overrides = { ...(base.overrides || {}), [x.date]: { ...((base.overrides || {})[x.date] || {}), ...patch } };
    else { Object.assign(base, patch); base.alarm = { ...(base.alarm || {}), wake: false, nightBefore: false }; }
    State.upsert(base);
    return n.o.title;
  }
};

const DayView = {
  date: null,
  from: 'calendar',

  /** 그날 일정 회차 + 계산 */
  entries(ymd) {
    return State.byDate(ymd).map(s => ({ s, plan: Planner.compute(s) }));
  },

  render(params = {}) {
    if (params.date) { this.date = params.date; this.from = params.from || 'calendar'; }
    const ymd = this.date || U.today();
    if (this._swept !== ymd) {
      this._swept = ymd;
      DayPlan.autoChainDay(ymd).then(ch => { if (ch.length && App.current === 'day' && this.date === ymd) { U.toast('앞 일정 장소에서 바로 출발하도록 맞췄어요'); this.render(); } }).catch(() => {});
    }
    const list = DayPlan.build(this.entries(ymd));
    const now = Date.now();
    const first = list.find(x => !x.plan.chained);
    const last = list[list.length - 1];
    const hol = Recur.holiday(ymd);
    this._list = list;
    const next = list.find(x => x.start.getTime() > now); // 아직 도착 전인 첫 일정 = 지금 갈 곳
    const back = this.from === 'home' ? "App.navigate('home')" : this.from.startsWith('timeline:') ? `App.navigate('timeline',{id:'${this.from.slice(9)}'})` : "App.navigate('calendar')";

    const rows = list.map((x, i) => {
      const { s, plan } = x;
      const trip = Planner.isTrip(s.mode);
      const id = s.occId || s.id;
      const past = t => (t.getTime() < now ? 'past' : '');
      let h = '';
      const home = State.settings.home, baseId = s.baseId || s.id;
      const canStop = !!(x.prev && !trip && !s._shared && !s.startNow && x.prevPlace && x.start.getTime() > now);
      let freeShown = false;
      if (x.prev) {
        if (x.conflict && x.lateMin) {
          h += `<div class="dv-gap bad">⚠️ ${U.esc(Planner.chainLateLine(plan, s))}</div>`;
        } else if (x.conflict) {
          h += `<div class="dv-gap bad">⚠️ 앞 일정 ${x.knownEnd ? '끝나기' : '시작하기'} 전에 출발해야 해요${x.canChain ? ' · 앞 일정 장소에서 출발하면 줄어들 수 있어요' : ''}</div>`;
        } else if (x.knownEnd && x.gapMin < 5) {
          // 12/05: 앞 일정이 끝나자마자 출발(예: 픽업 10분 → 바로 저녁)이면 '빈 시간 0분' 상자를 띄우지 않음
          freeShown = true;
        } else if (x.knownEnd) {
          // 빈 시간: 앞 약속이 끝나고 이 약속으로 출발하기 전까지 (이동 시간은 이미 빠짐)
          // 12/04: 빈 시간 카드를 줄 전체 폭으로 키우고, '끼워 넣기'와 '경유지 등록'을 '채우기' 버튼 하나로 합침
          const endHM = U.hm(DayPlan.endOf(x.prev));
          const canFill = canStop || x.gapMin >= 30;
          freeShown = true;
          h += `<div class="dv-free wide">
            <div><b>빈 시간 ${U.durLabel(x.gapMin)}</b><small>${endHM} ~ ${U.hm(plan.departAt)} · 다음 약속까지 이동 시간은 빼고 계산했어요</small></div>
            ${canFill ? `<button class="btn small" onclick="event.stopPropagation();DayView.fill('${U.esc(baseId)}','${endHM}',${canStop})">＋ 채우기</button>` : ''}
          </div>`;
        }
        // 12/03: '앞 일정 시작부터 … 뒤 출발 · 앞 약속 끝나는 시간 넣기'·'○○에서 바로 출발로 바꾸기'는 없앰 (자동으로 앞 일정 장소에서 출발)
      }
      const detour = x.prev ? DayPlan.homeDetour(x, home) : null;
      if (detour) h += this.detourRows(x, i, detour, next, past);
      else if (canStop && !freeShown) {
        // 앞 일정 끝나는 시간을 몰라 빈 시간 카드가 없을 때: 같은 '채우기'를 긴 줄 버튼으로
        const endHM = U.hm(DayPlan.endOf(x.prev) || Planner.addMin(DayPlan.startOf(x.prev), DayPlan.ASSUME_STAY_MIN));
        h += `<button class="dv-home-btn via" onclick="event.stopPropagation();DayView.fill('${U.esc(baseId)}','${endHM}',true)"><span class="plus">＋</span> 사이에 일정 채우기</button>`;
      }
      if (!plan.chained && !detour) h += `<div class="tl-item wake ${past(plan.wakeAt)}" onclick="App.navigate('timeline',{id:'${id}'})"><div class="tl-time">${U.hm(plan.wakeAt)}</div><div class="tl-dot"></div><div class="tl-body"><b>${Planner.isDayPrep(plan) ? '준비 시작' : '기상 · 준비'}</b><small>준비 ${s.prepMin}분${i ? ' · 집에 들렀다 가는 일정' : ''}</small></div></div>`;
      const depAt = detour && !detour.pending && detour.slack < 0 ? detour.homeAt : plan.departAt;   // 집에 늦게 도착하면 실제로 나가는 시각
      h += `<div class="tl-item depart ${past(depAt)}" onclick="App.navigate('timeline',{id:'${id}'})"><div class="tl-time">${U.hm(depAt)}</div><div class="tl-dot"></div><div class="tl-body"><b>${U.esc((s.origin && s.origin.name) || '집')}에서 출발</b><small>${U.modeIcon(trip ? s.trip.accessMode : s.mode)} ${Planner.MODES[trip ? s.trip.accessMode : s.mode].label}${(plan.route || (trip ? s.accessRoute : s.route)) ? ' · ' + U.durLabel((plan.route || (trip ? s.accessRoute : s.route)).travelMin) : ''}${depAt !== plan.departAt ? ` · 원래 ${U.hm(plan.departAt)} 출발` : ''}</small></div></div>`;
      if (x.start.getTime() > now) h += this.navBtn(i, x === next);
      h += `<div class="tl-item event ${past(x.start)}" onclick="App.navigate('timeline',{id:'${id}'})"><div class="tl-time">${U.hm(x.start)}</div><div class="tl-dot"></div><div class="tl-body"><b>${U.esc(s.title)}</b><small>${trip ? `${U.esc(s.trip.number || Planner.MODES[s.mode].label)} 탑승 · ${U.esc((s.trip.departStation && s.trip.departStation.name) || '')}` : U.esc((s.dest && s.dest.name) || '')}${Planner.isGolf(s) ? ` · 티오프 ${s.golf.teeOff}` : ''}${x.end ? ` · ${U.hm(x.end)}까지` : ''}</small></div></div>`;
      if (plan.homeAt && i === list.length - 1) {
        if (plan.lastLeaveAt) h += `<div class="tl-item last ${past(plan.lastLeaveAt)}"><div class="tl-time">${U.hm(plan.lastLeaveAt)}</div><div class="tl-dot"></div><div class="tl-body"><b>막차 타려면 늦어도 출발</b><small>막차 ${U.esc(s.goHome.lastTime)}</small></div></div>`;
        h += `<div class="tl-item home ${past(plan.homeAt)}"><div class="tl-time">${U.hm(plan.homeAt)}</div><div class="tl-dot"></div><div class="tl-body"><b>집 도착</b><small>${U.modeIcon(s.goHome.mode || 'transit')} ${Planner.MODES[s.goHome.mode || 'transit'].label}${s.goHome.route ? ' · ' + U.durLabel(s.goHome.route.travelMin) : ''}</small></div></div>`;
      }
      return h;
    }).join('');

    App.setMain(`
      <header class="subhead"><button class="back" onclick="${back}" aria-label="뒤로"></button><h1>하루 동선</h1><span></span></header>
      <div class="card next">
        <div class="lb"><span>${U.dateLabel(ymd)}${hol ? ' · ' + hol : ''}</span><span>일정 ${list.length}개</span></div>
        <div class="tt">${list.length ? list.map(x => U.esc(x.s.title)).join(' → ') : '일정이 없어요'}</div>
        ${list.length ? `<div class="tri">
          <div class="on"><small>첫 ${first ? Planner.wakeWord(first.plan) : '기상'}</small><b>${first ? U.hm(first.plan.wakeAt) : '--:--'}</b></div>
          <div><small>첫 출발</small><b>${U.hm(list[0].plan.departAt)}</b></div>
          ${last.plan.homeAt ? `<div><small>집 도착</small><b>${U.hm(last.plan.homeAt)}</b></div>` : `<div><small>${last.end ? '마지막 끝' : '마지막 일정'}</small><b>${U.hm(last.end || last.start)}</b></div>`}
        </div>` : ''}
        ${next ? `<button class="dv-go" onclick="DayView.nav(${list.indexOf(next)})">${this.navLabel(next).icon} <span>${U.esc(this.navLabel(next).text)}<small>${U.esc(this.destOf(next.s).name || next.s.title)} · ${U.hm(next.plan.departAt)} 출발</small></span></button>` : ''}
        ${list.some(x => x.conflict) ? '<div class="info"><span>⚠️ 시간이 겹치는 일정이 있어요</span></div>' : ''}
      </div>
      ${list.length ? `<div class="card" style="padding:12px 18px"><div class="tl">${rows}</div></div>` : ''}
      <p class="muted small" style="margin:0 4px 12px">일정에 <b>끝나는 시간</b>을 넣으면 사이 여유 시간을 더 정확히 계산해요.</p>
      <button class="btn primary big" onclick="App.navigate('register',{date:'${ymd}'})">＋ 이 날 일정 추가</button>
      <button class="btn big mp-entry" onclick="App.navigate('multiplan',{date:'${ymd}',from:'day',fresh:true})"><span>🗺️ 여러 곳 한 번에 짜기</span><small>갈 곳만 순서대로 넣으면 출발·도착 자동 계산</small></button>
    `);
  },

  /* ---------- 길안내 (하루 동선에서도 일정마다 바로 내비) ---------- */
  modeOf(s) { return Planner.isTrip(s.mode) ? (s.trip && s.trip.accessMode) || 'transit' : s.mode; },
  destOf(s) { return (Planner.isTrip(s.mode) ? s.trip && s.trip.departStation : s.dest) || {}; },
  navLabel(x) {
    const m = this.modeOf(x.s);
    if (m === 'taxi') return { app: 'kakaot', icon: '🚕', text: '카카오T 부르기' };
    if (m === 'car') { const app = Routes.carNavApp(); return { app, icon: '🚗', text: Routes.navName(app) + ' 길안내' }; }   // 선호 내비 따라 (12/03)
    return { app: 'kakaomap', icon: m === 'walk' ? '🚶' : '🗺️', text: m === 'walk' ? '걷기 길안내' : '길안내 시작' };
  },
  /** 출발 줄 아래 작은 길안내 버튼 (지금 갈 일정은 진하게) */
  navBtn(i, isNext) {
    const x = this._list[i], n = this.navLabel(x);
    return `<button class="dv-nav${isNext ? ' on' : ''}" onclick="event.stopPropagation();DayView.nav(${i})">${n.icon} ${n.text} ›</button>`;
  },
  nav(i) {
    const x = this._list && this._list[i];
    if (!x) return;
    const n = this.navLabel(x);
    if (typeof AutoNav !== 'undefined') AutoNav.navStarted(x.s);
    if (typeof Alarm !== 'undefined' && Alarm.navGo) Alarm.navGo(x.s);   // 12-23: 타임라인 '길안내 시작'과 같게
    if (n.app === 'kakaot') return Routes.openNav('kakaot');
    Routes.openNav(n.app, this.modeOf(x.s), x.s.origin, this.destOf(x.s));
  },

  /** 집에 들렀다 가는 일정: 앞 일정 → 집 줄 + 집으로 길안내 + 늦는지 안내 */
  detourRows(x, i, d, next, past) {
    const s = x.s, baseId = s.baseId || s.id, m = this.modeOf(s), def = Planner.MODES[m] || {};
    const stopName = (s.origin && s.origin.name) || '집';
    let h = `<div class="tl-item home-depart ${past(d.leaveAt)}"><div class="tl-time">${U.hm(d.leaveAt)}</div><div class="tl-dot"></div><div class="tl-body"><b>${U.esc(d.from.name || '앞 일정')}에서 ${U.esc(stopName)}${this.ro(stopName)} 출발</b><small>${d.pending ? '가는 길을 찾는 중…' : `${U.modeIcon(m)} ${def.label || ''} · ${U.durLabel(d.legMin)}`}${d.assumed ? ' · 앞 일정 1시간 기준' : ''}</small></div></div>`;
    if (d.leaveAt.getTime() > Date.now() - 3 * 3600000) {
      const n = this.navLabel(x);
      h += `<button class="dv-nav${x === next ? ' on' : ''}" onclick="event.stopPropagation();DayView.navHome(${i})">${n.icon} ${n.app === 'kakaot' ? '카카오T 부르기' : (n.app === 'kakaomap' && m !== 'car' ? '길안내 시작' : Routes.navName(n.app) + ' 길안내')} ›</button>`;
    }
    if (!d.pending) {
      h += `<div class="tl-item home ${past(d.homeAt)}"><div class="tl-time">${U.hm(d.homeAt)}</div><div class="tl-dot"></div><div class="tl-body"><b>${U.esc(stopName)} 도착</b><small>${d.slack >= 0 ? `${U.durLabel(d.slack)} 있다가 출발` : '도착하자마자 다시 출발해야 해요'}</small></div></div>`;
      // 12/03 사용자 요청: '○○에 N분 늦어요 (HH:MM 도착)'만 짧게, 'N분 늦어요'만 빨간색, 글씨 크기는 '도착하자마자…'와 같게. 끝나는 시간 넣기 링크는 뺌
      const late = d.lateMin, arrive = d.arriveAt;
      if (late > 0) h += `<div class="dv-note">${U.esc(s.title)}에 <span class="late">${U.durLabel(late)} 늦어요</span> (${U.hm(arrive)} 도착)</div>`;
      else if (d.slack < 0) h += `<div class="dv-note">${U.esc(s.title)}에 여유 없이 ${U.hm(arrive)} 도착</div>`;
      else h += `<div class="dv-note">${U.esc(s.title)}에 늦지 않아요 (${U.hm(x.plan.arriveAt)} 도착)</div>`;
    }
    h += `<button class="dv-home-btn undo" onclick="event.stopPropagation();DayView.homeFirst('${U.esc(baseId)}', false)">↩ 경유지 빼기</button>`;
    return h;
  },

  /** 받침에 맞춰 '로'/'으로' (집으로, 회사로, 스타벅스로) */
  ro(w) {
    const c = String(w || '').trim().slice(-1).charCodeAt(0);
    if (!(c >= 0xAC00 && c <= 0xD7A3)) return '(으)로';
    const jong = (c - 0xAC00) % 28;
    return jong === 0 || jong === 8 ? '로' : '으로';
  },

  /** 앞 일정 장소 → 들르는 곳 길안내 */
  navHome(i) {
    const x = this._list && this._list[i], home = x && x.s.origin;   // 들르는 곳 (집·회사·고른 곳)
    if (!x || !home) return;
    const n = this.navLabel(x);
    if (n.app === 'kakaot') return Routes.openNav('kakaot');
    Routes.openNav(n.app, this.modeOf(x.s), null, home);
  },

  /** 12/04 빈 시간 '채우기': 새 일정으로 넣기(머무는 일정) · 잠깐 들렀다 가기(경유) 중 고르기 */
  fill(id, endHM, canStop) {
    const ymd = this.date;
    Sheet.open(`<div class="sheet-head"><b>빈 시간 어떻게 채울까요?</b><button class="x" aria-label="닫기" onclick="Sheet.close()">✕</button></div>
      <button class="input place-btn" style="margin-bottom:8px;height:auto;padding:12px 14px;text-align:left;white-space:normal" onclick="Sheet.close();App.navigate('register',{date:'${ymd}',insert:{end:'${U.esc(endHM)}'}})">📅 <span><b>새 일정 넣기</b><br><small class="muted">카페·미팅처럼 머무는 일정을 넣어요</small></span></button>
      ${canStop ? `<button class="input place-btn" style="height:auto;padding:12px 14px;text-align:left;white-space:normal" onclick="Sheet.close();DayView.pickStop('${U.esc(id)}')">📍 <span><b>잠깐 들렀다 가기</b><br><small class="muted">집·회사 등을 거쳐서 다음 일정으로 바로 가요</small></span></button>` : ''}`);
  },

  /** 들를 곳 고르기: 집 · 회사 · 지정한 곳 · 다른 곳 찾기 */
  pickStop(id) {
    const st = State.settings, places = st.places || {};
    const opts = [];
    if (st.home) opts.push(['home', '🏠', '집', st.home]);
    Object.keys(places).forEach(k => opts.push(['p:' + k, k === '회사' ? '🏢' : '⭐', k, places[k]]));
    this._stopOpts = opts;
    Sheet.open(`<div class="sheet-head"><b>어디를 경유하세요?</b><button class="x" aria-label="닫기" onclick="Sheet.close()">✕</button></div>
      ${opts.map(([k, ic, n, p], j) => `<button class="input place-btn" style="margin-bottom:8px" onclick="Sheet.close();DayView.homeFirst('${U.esc(id)}', true, ${j})">${ic} <b>${U.esc(n)}</b> <small class="muted">${U.esc(p.name && p.name !== n ? p.name : (p.address || ''))}</small></button>`).join('')}
      <button class="btn big" style="width:100%" onclick="Sheet.close();DayView.stopSearch('${U.esc(id)}')">🔍 다른 곳 찾기</button>
      <p class="muted small" style="margin-top:8px">경유해도 다음 일정에 늦지 않는지 바로 알려 드려요</p>`);
  },
  stopSearch(id) {
    PlacePicker.open('경유지', p => { this._stopOpts = [['x', '📍', p.name, p]]; this.homeFirst(id, true, 0); });
  },

  /** '들렀다 가요' 켜기/끄기 → 경로를 다시 찾아 하루 동선이 바로 바뀜. j: pickStop 목록 번호 (없으면 집) */
  async homeFirst(id, on, j) {
    const b = State.get(id), ymd = this.date;
    if (!b) return;
    const pick = on && j != null && this._stopOpts ? this._stopOpts[j] : null;
    const home = pick ? { ...pick[3], name: pick[0] === 'home' || pick[0] === 'x' ? pick[3].name : pick[2] } : State.settings.home;
    if (on && !home) return U.toast('경유지를 골라 주세요');
    const rep = Recur.isRepeating(b), occ = rep ? Recur.instance(b, ymd) : b;
    if (on) {
      U.toast(`${home.name || '경유지'}을(를) 거쳐 가는 길을 찾는 중…`);
      const x = DayPlan.build(this.entries(ymd)).find(e => (e.s.baseId || e.s.id) === id);
      const from = x && x.prev ? DayPlan.placeOf(x.prev) : null;
      let rp = null, hl = null;
      try { rp = await Routes.routeFor(occ, home, Planner.goTo(occ), Planner.at(ymd, occ.arriveBy)); } catch (e) {}
      if (!rp || !rp.route) return U.toast('길을 찾지 못했어요. 잠시 뒤 다시 눌러 주세요');
      if (from) {
        const leave = DayPlan.endOf(x.prev) || Planner.addMin(DayPlan.startOf(x.prev), DayPlan.ASSUME_STAY_MIN);
        try { hl = await Routes.routeFor({ ...occ, dest: home }, from, home, Planner.addMin(leave, 40)); } catch (e) {}
      }
      const patch = { homeFirst: true, origin: { ...home }, route: rp.route, prepMin: 0,
        homeLeg: hl && hl.route ? { route: hl.route, from: { name: from.name, address: from.address || '', lat: from.lat, lng: from.lng } } : null };
      if (rep) b.overrides = { ...(b.overrides || {}), [ymd]: { ...((b.overrides || {})[ymd] || {}), ...patch, chained: false } };
      else { Object.assign(b, patch); delete b.chained; b.alarm = { ...(b.alarm || {}), wake: false }; }
    } else {
      if (rep) { const ov = { ...((b.overrides || {})[ymd] || {}) }; delete ov.homeFirst; delete ov.homeLeg; delete ov.chained; b.overrides = { ...(b.overrides || {}), [ymd]: ov }; }
      else { delete b.homeFirst; delete b.homeLeg; }
    }
    State.upsert(b);
    if (!on) { this._swept = null; await DayPlan.autoChainDay(ymd).catch(() => {}); }
    try { await Alarm.rescheduleAll(); } catch (e) {}
    U.toast(on ? `${home.name || '경유지'} 경유로 바꿨어요` : '경유지를 뺐어요. 앞 일정에서 바로 가요');
    this.render();
  },

  /** 앞 약속이 몇 시에 끝나는지 물어서 저장 (빈 시간·이어서 출발 계산용). 반복 일정은 이 날만 */
  askEnd(id) {
    const b = State.get(id);
    if (!b) return;
    const occ = Recur.isRepeating(b) ? Recur.instance(b, this.date) : b;
    Sheet.open(`
      <div class="sheet-head"><b>'${U.esc(b.title)}' 몇 시에 끝나요?</b><button class="x" aria-label="닫기" onclick="Sheet.close()">✕</button></div>
      <p class="muted small">끝나는 시간을 알면 다음 약속까지 남는 시간과 이동을 정확히 계산해요.</p>
      <input type="time" id="endIn" class="input" value="${U.esc(occ.endBy || '')}">
      <button class="btn primary big" style="margin-top:14px" onclick="DayView.saveEnd('${U.esc(id)}')">저장</button>`);
  },
  async saveEnd(id) {
    const v = (document.getElementById('endIn') || {}).value || '';
    if (!/^\d\d:\d\d$/.test(v)) return U.toast('끝나는 시간을 골라 주세요');
    const b = State.get(id);
    if (!b) return;
    if (Recur.isRepeating(b)) b.overrides = { ...(b.overrides || {}), [this.date]: { ...((b.overrides || {})[this.date] || {}), endBy: v } };
    else b.endBy = v;
    State.upsert(b);
    Sheet.close();
    const name = await DayPlan.rechainNext(Recur.isRepeating(b) ? Recur.instance(b, this.date) : b).catch(() => null);
    await Alarm.rescheduleAll();
    U.toast(name ? `다음 약속 '${name}'은 여기서 바로 출발로 바꿨어요` : '저장했어요');
    this.render();
  },

  /** 다음 일정을 '앞 일정 장소에서 바로 출발'로 바꾸고, 경로를 다시 찾도록 수정 화면으로 */
  chain(id, prevId) {
    const b = State.get(id), p = State.get(prevId);
    if (!b || !p) return;
    const prevOcc = Recur.resolve(prevId + (Recur.isRepeating(p) ? '@' + this.date : ''));
    const place = DayPlan.placeOf({ s: prevOcc || p });
    if (!place) return;
    if (Recur.isRepeating(b)) return this.chainDay(b, place, prevId);
    App.navigate('register', { id, chainFrom: { place, from: prevId } });
  },

  /** 반복 일정은 '이 날만' 앞 일정 장소에서 출발로 (다른 날 출근은 그대로 집에서) */
  async chainDay(b, place, prevId) {
    const ymd = this.date;
    const occ = Recur.instance(b, ymd);
    U.toast('이 날만 앞 일정 장소에서 출발하도록 경로를 찾는 중…');
    const origin = { name: place.name, address: place.address || '', lat: place.lat, lng: place.lng };
    let rp = null;
    try { rp = await Routes.routeFor(occ, origin, Planner.goTo(occ), occ.arriveBy ? Planner.at(ymd, occ.arriveBy) : null); } catch (e) {}
    const route = rp && rp.route;
    if (!route) return U.toast('경로를 찾지 못했어요. 잠시 후 다시 해 주세요');
    const ov = { ...((b.overrides || {})[ymd] || {}), origin, route, chained: { from: prevId }, prepMin: 0, ...(rp.mode !== occ.mode ? { mode: rp.mode, walkAuto: rp.walkAuto } : {}) };
    b.overrides = { ...(b.overrides || {}), [ymd]: ov };
    State.upsert(b);
    await Alarm.rescheduleAll();
    U.toast(`이 날만 ${place.name}에서 바로 출발해요. 다른 날은 그대로예요`);
    this.render();
  }
};

if (typeof module !== 'undefined') module.exports = { DayPlan };
