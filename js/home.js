/* =========================================
   MyPlanner — 홈 · 캘린더
   ========================================= */

/** 선 아이콘 (이모지 대신) */
const Ico = n => Icons.svg(n);

const Home = {
  render() {
    const name = State.settings.name;
    const h = new Date().getHours();
    const greet = h < 5 ? '늦은 밤이에요' : h < 11 ? '좋은 아침이에요' : h < 17 ? '좋은 오후예요' : '좋은 저녁이에요';
    let up = State.upcoming();
    // 2주보다 먼 일정만 있어도 홈에 보이게: 가까운 게 적으면 1년 안까지 넓혀서 찾기
    if (up.length < 5) {
      const have = new Set(up.map(x => x.s.occId || x.s.id));
      up = up.concat(State.upcoming(365).filter(x => !have.has(x.s.occId || x.s.id)));
    }
    // 도착 시각이 지난 일정(약속 중·끝남)은 다음 일정이 있으면 홈 큰 카드에서 비켜 줌
    // (State.upcoming 은 알람·비서도 같이 써서 도착 뒤 30분까지 남겨 두므로 홈에서만 거름, 11-16 점검)
    const nowMs = Date.now();
    const ahead = up.filter(x => x.plan.arriveAt.getTime() > nowMs);
    if (ahead.length) up = ahead;
    const next = up[0];
    // 다가오는 일정: 다음 일정은 위 카드에 있으니 빼고, 반복 일정은 가장 가까운 회차 하나만
    const seen = new Set(next ? [next.s.baseId || next.s.id] : []);
    const list = up.slice(1).filter(x => { const k = x.s.baseId || x.s.id; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 4);
    const today = new Date();

    App.setMain(`
      <header class="hello">
        <div><small>${today.getMonth() + 1}월 ${today.getDate()}일 ${U.DOW[today.getDay()]}요일</small><b>${name ? U.esc(name) + '님, ' : ''}${greet}</b></div>
        <button class="avatar" onclick="App.navigate('settings')" aria-label="마이">${name ? U.esc(name.length >= 3 ? name.slice(-2) : name) : Ico('smile')}</button>
      </header>

      ${Demo.bar()}
      ${typeof AutoNav !== 'undefined' && AutoNav.homeCardHtml ? AutoNav.homeCardHtml() : ''}
      ${this.snoozeStrip()}
      ${next ? this.nextCard(next) : this.emptyCard()}
      ${next ? this.dayStrip(next.s.date, 'home') : ''}
      <div id="notes" class="notes">
        <div id="permNotice"></div>
        ${next ? this.prepTip(next.s) : ''}
        ${!State.settings.home ? `<button class="notice" onclick="App.navigate('settings')">${U.icon('home')} 집 주소를 등록하면 출발지가 자동으로 들어가요</button>` : ''}
        ${typeof AutoNav !== 'undefined' && AutoNav.promoHtml ? AutoNav.promoHtml() : ''}
      </div>

      <div class="acts">
        <button class="act" onclick="App.navigate('register')"><span class="ic-box bg-blue"><img src="img/icons/register.png" alt=""></span><b>일정 추가</b><small>도착 시간만 넣으면 끝</small></button>
        <button class="act" onclick="App.navigate('assistant')"><span class="ic-box ai-orb">${App.micSvg()}</span><b class="ai-name">AI 비서</b><small><span class="pro">${Pro.promo() ? `${Pro.promoWhen(true)} 무료` : '프리미엄'}</span> 말로 일정 등록</small></button>
      </div>
      ${Points.homeStrip()}
      <div class="card mini">
        <button onclick="App.navigate('register',{paste:true})"><span class="ic-box bg-purple"><img src="img/icons/message.png" alt=""></span>받은 문자</button>
        <button onclick="App.navigate('raffle')"><span class="ic-box bg-green"><img src="img/icons/raffle.png" alt=""></span>럭키드로우</button>
        <button onclick="App.navigate('market')"><span class="ic-box bg-cyan"><img src="img/icons/market.png" alt=""></span>마켓</button>
        <button onclick="App.navigate('settings')"><span class="ic-box bg-orange"><img src="img/icons/group.png" alt=""></span>가족 공유</button>
      </div>

      <div class="card up" style="padding:16px 18px 6px">
        <div class="ct"><b>다가오는 일정</b><button onclick="App.navigate('calendar')">전체보기</button></div>
        <div class="list">${list.length ? list.map(x => this.row(x.s, x.plan)).join('') : `<div class="empty-line">${next ? '그다음 일정은 아직 없어요.' : '아직 일정이 없어요.'}</div>`}</div>
      </div>

      ${this.week()}
      ${Briefing.card()}
    `);
    this.foldNotes();
    this.checkPermission().then(() => this.foldNotes());   // 12/03: 아래 '예약된 알람 N개' 줄은 없애고 그 자리에 하루 동선 띠
    if (next) Bus.renderInto('heroBus', next.s, next.plan);
  },

  /** 안내 카드는 한 번에 하나만: 중요한 순서(권한 → 준비시간 → 집 주소 → 자동 길안내)로 첫 장만 보이고 나머지는 접기 */
  foldNotes(open) {
    const box = document.getElementById('notes');
    if (!box) return;
    const old = box.querySelector('.notes-more'); if (old) old.remove();
    const items = [...box.children].filter(el => el.id !== 'permNotice' || el.innerHTML.trim());
    box.querySelectorAll('#permNotice:empty').forEach(el => el.hidden = true);
    items.forEach((el, i) => { el.hidden = !open && i > 0; });
    if (!open && items.length > 1) {
      box.insertAdjacentHTML('beforeend', `<button class="notes-more" onclick="Home.foldNotes(true)">안내 ${items.length - 1}개 더 보기</button>`);
    }
  },

  /** 남색 '다음 일정' 카드 */
  nextCard({ s, plan }) {
    const now = Date.now();
    // 앞 일정에서 이어서·지금 위치에서 바로 출발이면 기상 단계가 없음 → '기상까지 0분' 대신 '출발까지'
    // 11/24: 준비 '바로'·기상 알람 끔(밖에서 바로 출발 등)이면 기상 칸 대신 출발·도착·약속
    const noWake = !plan.chained && !s.startNow && (+s.prepMin === 0 || !!(s.alarm && s.alarm.wake === false));
    const wakePassed = !!plan.chained || noWake || plan.wakeAt.getTime() < now;
    const moving = plan.departAt.getTime() < now || !!s.startNow; // 지금 위치에서 바로 출발 = 이미 나감
    // 실제로 나갔는지('지금 출발' 버튼·차에서 자동 길안내 기록). 기록이 없으면 '이동 중'이라고 단정하지 않고 지난 시간을 알려 줌
    let hasLeft = false;
    try {
      const recs = (Alarm.habitAll()[s.baseId || s.id] || []);
      hasLeft = recs.some(r => r && r.day === s.date && r.go && r.goSrc);
    } catch (e) { hasLeft = false; }
    // '지금 위치에서 바로 출발'로 만든 일정은 만들 때 이미 나간 것 → '출발 시각 N분 지났어요'가 아니라 '이동 중'
    if (s.startNow) hasLeft = true;
    const left = Math.max(0, Math.round(((wakePassed ? plan.departAt : plan.wakeAt) - now) / 60000));
    const m = Planner.MODES[s.mode];
    const trip = Planner.isTrip(s.mode);
    const dday = Math.round((Planner.at(s.date, '12:00') - Planner.at(U.today(), '12:00')) / 86400000);
    const far = dday > Alarm.HORIZON_DAYS;
    const rel = far ? U.dateLabel(s.date) : (U.dateLabel(s.date).split(' · ')[1] || U.dateLabel(s.date).split(' · ')[0]);
    const wakePrev = U.hmRel(plan.wakeAt, s.date).startsWith('전날');
    const route = plan.live ? null : (plan.route || (trip ? s.accessRoute : s.route));   // 일정 화면과 같은 숫자 (12/05 실사용 점검: 홈 1시간 6분 · 일정 화면 1시간 10분)
    const info = [];
    if (plan.weather) info.push(`${Icons.svg(Icons.EMOJI[plan.weather.icon] || Icons.EMOJI[String(plan.weather.icon).replace(/\uFE0F/g, '')] || '') || plan.weather.icon} ${U.esc(plan.weather.label)}${plan.weather.extraMin ? ' +' + plan.weather.extraMin + '분' : ''}`);
    const lv = plan.live ? Planner.liveFor(s) : null;
    if (lv) info.push(`실시간 교통 ${lv.prevMin && lv.travelMin !== lv.prevMin ? (lv.travelMin > lv.prevMin ? '+' : '') + (lv.travelMin - lv.prevMin) + '분' : lv.travelMin + '분'}`);
    else if (route && route.travelMin) info.push(`${U.modeIcon(trip ? s.trip.accessMode : s.mode)} ${U.durLabel(route.travelMin)}${route.summary && /환승|원/.test(route.summary) ? ' · ' + U.esc(U.routeRest(route.summary)) : ''}`);
    const packLeft = Pack.left(s, plan).length;
    if (packLeft) info.push(`챙길 것 ${packLeft}개`);
    if (Recur.isRepeating(s)) info.push(U.icon('calendar') + ' ' + U.esc(Recur.label(s)).replace(/ · .*/, ''));
    if (s._shared) info.push(U.icon('group') + ' ' + U.esc(s._shared.from));
    // 약속 중(도착 시각이 지났는데 다음 일정이 없을 때 홈에 남겨 둔 경우): 끝나고 집에 가는 시각·막차를 한 줄로
    const startAt = !trip && s.arriveBy ? Planner.at(s.date, s.arriveBy) : null;
    const during = !!startAt && now >= startAt.getTime();
    const notes = [];
    if (during) {
      const endItem = plan.items.find(i => i.kind === 'end');
      if (plan.homeDepartAt) notes.push(`${Ico('home')} 끝나고 집으로 ${U.hm(plan.homeDepartAt)}${plan.lastLeaveAt ? ` · 막차 타려면 ${U.hm(plan.lastLeaveAt)}까지` : ''}`);
      else if (endItem) notes.push(`${Ico('clock')} ${U.hm(endItem.at)}에 끝나요`);
    } else if (plan.lateMin > 0 && plan.prevEndAt && !moving) {
      // 앞 약속이 끝나야 나갈 수 있어 늦는 경우 (이어서 출발)
      notes.push(`${Ico('alert')} ${U.esc(Planner.chainLateLine(plan, s))}`);
    }
    // 출발 시각이 지났는데 아직 안 나갔으면: 지금 나가면 몇 시에 닿는지 (등록 화면 '지금 출발하면 …'과 같은 계산)
    let goTxt;
    if (far) goTxt = Ico('calendar') + ' D-' + dday;
    else if (during) {
      // 집에 갈 시각이 지났으면: 아직 나갔는지 모르니 '집 도착 예정' 대신 지금 나가면 몇 시인지 · 막차까지 몇 분 (11-19 점검 M5)
      if (plan.homeDepartAt && now >= plan.homeDepartAt.getTime()) {
        const homeAtNow = plan.homeAt ? new Date(now + Math.max(0, plan.homeAt - plan.homeDepartAt)) : null;
        const lastMs = plan.lastLeaveAt ? plan.lastLeaveAt.getTime() : 0;
        if (lastMs && now >= lastMs) goTxt = `${Ico('alert')} 막차 시간(${U.hm(plan.lastLeaveAt)})이 지났어요 · 택시 등 다른 길을 찾아 주세요`;
        else if (lastMs) goTxt = `${Ico('alarm')} 막차까지 ${U.durLabel(Math.max(1, Math.round((lastMs - now) / 60000)))} · 지금 나가면 집 ${homeAtNow ? U.hm(homeAtNow) : ''}`;
        else goTxt = `${Ico('home')} 지금 나가면 집 도착 ${homeAtNow ? U.hm(homeAtNow) : '--:--'}`;
      } else {
        // 아직 끝나기 전인데 막차 마감이 지났거나(약속이 늘어남) 끝나기 전에 나서야 할 때 (12-02 점검 M22)
        const lt = Planner.lastTrainState(plan, now);
        if (lt && lt.kind === 'gone') goTxt = `${Ico('alert')} 막차 시간(${U.hm(plan.lastLeaveAt)})이 지났어요 · 택시 등 다른 길을 찾아 주세요`;
        else if (lt && lt.kind === 'early') goTxt = `${Ico('alarm')} 막차까지 ${U.durLabel(lt.min)} · 끝나기 전에 나서야 해요`;
        else goTxt = `${Ico('clock')} 약속 중이에요`;
      }
    }
    else if (moving && hasLeft) goTxt = Ico('walk') + ' 이동 중이에요';
    else if (moving) {
      const ln = Planner.leaveNow(s, plan, now);
      goTxt = Ico('alarm') + (trip
        ? ` 지금 나가면 ${s.mode === 'flight' ? '공항' : '역'} ${U.hm(ln.at)} 도착${ln.lateMin > 0 ? ` · ${U.esc(s.trip.departTime)} ${m.label}를 놓칠 수 있어요` : ''}`
        : ` 지금 나가면 ${U.hm(ln.at)} 도착${ln.lateMin > 0 ? ` · ${U.durLabel(ln.lateMin)} 늦어요` : ''}`);
    } else if (left >= 24 * 60) {
      // 실사용 2차 ④: 하루 넘게 남으면 '기상까지 82시간 3분' 대신 '월요일 07:03 기상'
      const at = wakePassed ? plan.departAt : plan.wakeAt;
      goTxt = Ico('alarm') + ` ${'일월화수목금토'[at.getDay()]}요일 ${U.hm(at)} ${wakePassed ? '출발' : Planner.wakeWord(plan)}` + (noWake && !Planner.isTrip(s.mode) ? ' · 기상 알람 없음' : '');
    } else goTxt = Ico('alarm') + ' ' + (wakePassed ? '출발까지 ' : Planner.wakeWord(plan) + '까지 ') + U.durLabel(left) + (noWake && !Planner.isTrip(s.mode) ? ' · 기상 알람 없음' : '');
    // 실사용 2차 ④: 반복 일정이 공휴일 · 건너뛰는 날이라 쉬면 '내일(25일)은 크리스마스라 알람이 쉬어요'
    let restLine = '';
    try {
      const base = s.baseId ? State.get(s.baseId) : null;
      if (base && Recur.isRepeating(base)) {
        const raw = { ...base, repeat: { ...base.repeat, skipHolidays: false } };
        for (let n = 0; n <= 3; n++) {
          const ymd = U.ymd(new Date(Planner.at(U.today(), '12:00').getTime() + n * 86400000));
          if (ymd >= s.date) break;
          if (n === 0 && Recur.occursOn(raw, ymd, true) && Planner.at(ymd, base.arriveBy || '23:59').getTime() < now) continue;
          if (Recur.occursOn(raw, ymd, true) && !Recur.occursOn(base, ymd)) {
            const d = Planner.at(ymd, '12:00');
            const when = n === 0 ? '오늘' : n === 1 ? `내일(${d.getDate()}일)` : `${d.getMonth() + 1}/${d.getDate()}(${'일월화수목금토'[d.getDay()]})`;
            const hn = Recur.holiday(ymd); const bc = hn ? (hn.charCodeAt(hn.length - 1) - 0xAC00) % 28 : 0;
            const why = hn ? `${hn}${bc > 0 ? '이라' : '라'}` : '건너뛰는 날이라';
            restLine = `${when}은 ${why} ${U.esc(base.title)} 알람이 쉬어요`;
            break;
          }
        }
      }
    } catch (e) { restLine = ''; }
    if (restLine) notes.unshift(`${Ico('calendar')} ${restLine}`);
    // 비·눈 예보인 반복 일정: 그날만 10분 일찍 (출발 전, 아직 안 눌렀을 때만)
    const rainChip = !far && !moving && !during && Recur.isRepeating(s) && s.isOccurrence && !s.rainEarly && typeof Weather !== 'undefined' && Weather.isWet(plan);
    // 12/05: 큰 카드 어디를 눌러도 타임라인으로 (안쪽 버튼은 각자 동작)
    return `
      <div class="card next tap" onclick="if (!event.target.closest('button,a,input')) App.navigate('timeline',{id:'${s.occId || s.id}'})">
        <div class="lb"><span>${during ? '지금 일정' : '다음 일정'} · ${U.esc(rel)}</span><span>${U.modeIcon(s.mode)} ${m.label}</span></div>
        <div class="tt">${U.esc(s.title)}</div>
        <div class="tri">
          ${plan.chained ? `<div class="${moving ? 'dim' : 'on'}"><small>출발 · ${U.esc((s.origin && s.origin.name) || '앞 일정')}</small><b>${U.hm(plan.departAt)}</b></div>
          <div><small>시작</small><b>${s.arriveBy || U.hm(plan.arriveAt)}</b></div>` : noWake && !trip ? `<div class="${moving ? 'dim' : 'on'}"><small>출발</small><b>${U.hm(plan.departAt)}</b></div>
          <div><small>도착</small><b>${U.hm(plan.arriveAt)}</b></div>` : `<div class="${wakePassed ? 'dim' : 'on'}"><small>${Planner.wakeWord(plan)}${wakePrev ? ' · 전날' : ''}</small><b>${U.hm(plan.wakeAt)}</b></div>
          <div class="${moving ? 'dim' : ''}"><small>출발</small><b>${U.hm(plan.departAt)}</b></div>`}
          ${plan.chained ? `<div><small>끝</small><b>${s.endBy || Planner.endHM(s) || '--:--'}</b></div>` : `<div><small>${trip ? '탑승' : '약속'}</small><b>${trip ? s.trip.departTime : s.arriveBy}</b></div>`}
        </div>
        ${info.length ? `<div class="info">${info.map(t => `<span>${t}</span>`).join('')}</div>` : ''}
        ${notes.length ? `<div class="info">${notes.map(t => `<span>${t}</span>`).join('')}</div>` : ''}
        ${rainChip ? `<div class="chips"><button class="chip" onclick="Home.rainEarly('${s.occId}')">${Ico('rain')} ${U.esc(rel)} 10분 일찍</button></div>` : ''}
        <div id="heroBus"></div>
        ${far ? `<div class="info"><span>${Ico('alarm')} 알람은 일정 2주 전부터 자동으로 맞춰져요</span></div>` : ''}
        <button class="go" onclick="App.navigate('timeline',{id:'${s.occId || s.id}'})"><span>${goTxt}</span><span>타임라인 ›</span></button>
      </div>`;
  },

  /** 비 예보 아침: 그 회차만 여유 +10분 → 알람 다시 맞춤 */
  async rainEarly(occId) {
    const o = Recur.resolve(occId);
    const b = o && State.get(o.baseId || o.id);
    if (!b || !Recur.isRepeating(b) || o.rainEarly) return;
    const ov = { ...((b.overrides || {})[o.date] || {}) };
    ov.bufferMin = Math.min(120, Number(ov.bufferMin ?? b.bufferMin ?? 10) + 10);
    ov.rainEarly = true;
    b.overrides = { ...(b.overrides || {}), [o.date]: ov };
    State.upsert(b);
    try { await Alarm.rescheduleAll(); } catch (e) {}
    const rel = o.date === U.today() ? '오늘' : (U.dateLabel(o.date).split(' · ')[1] || '그날');
    U.toast(`${rel}만 10분 일찍 깨워 드릴게요`);
    this.render();
  },

  emptyCard() {
    return `
      <div class="card next empty">
        <div class="lb"><span>다음 일정</span></div>
        <div class="tt">도착 시간만 넣으면<br>언제 일어나고 나갈지 계산해 드려요</div>
        <div class="tri"><div class="on"><small>기상</small><b>--:--</b></div><div><small>출발</small><b>--:--</b></div><div><small>도착</small><b>--:--</b></div></div>
        <button class="go" onclick="App.navigate('register')"><span>＋ 첫 일정 만들기</span><span>›</span></button>
      </div>
      <button class="notice" onclick="Demo.add()">${Ico('sparkles')} 예시 일정 3개로 먼저 둘러보기</button>`;
  },

  /** 이번 주 (일~토) */
  week() {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay());
    const days = [...Array(7)].map((_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
    const has = new Set(Recur.between(State.schedules, U.ymd(days[0]), U.ymd(days[6])).map(s => s.date));
    return `
      <div class="card">
        <div class="ct"><b>이번 주</b><span>${now.getMonth() + 1}월</span></div>
        <div class="wk">${days.map((d, i) => {
          const k = U.ymd(d);
          return `<div class="${k === U.today() ? 'td' : ''}" onclick="${has.has(k) ? `App.navigate('day',{date:'${k}',from:'home'})` : `CalendarView.selected='${k}';CalendarView.month=new Date(${d.getFullYear()},${d.getMonth()},1);App.navigate('calendar')`}"><small class="${i === 0 || Recur.holiday(k) ? 'sun' : i === 6 ? 'sat' : ''}">${U.DOW[i]}</small><b>${d.getDate()}</b><i class="${has.has(k) ? '' : 'n'}"></i></div>`;
        }).join('')}</div>
      </div>`;
  },

  /** '14:30 약속 · 14:00 도착' — 약속 시각과 실제 도착(여유만큼 일찍)이 다르면 둘 다. 예전엔 약속 시각에 '도착'을 붙여
   *  병원 14:30 진료가 '14:30 도착'으로 보였어요 (12/05 실사용 점검) */
  whenLabel(s, plan) {
    const arr = plan && plan.arriveAt ? U.hm(plan.arriveAt) : '';
    return arr && arr !== s.arriveBy ? `${U.esc(s.arriveBy)} 약속 · ${arr} 도착` : `${U.esc(s.arriveBy)} 도착`;
  },

  row(s, plan) {
    plan = plan || Planner.compute(s);
    const m = Planner.MODES[s.mode];
    const trip = Planner.isTrip(s.mode);
    const lb = U.dateLabel(s.date);
    const day = s.date === U.today() ? '오늘' : (lb.split(' · ')[1] || lb.replace(/^(\d+)월 (\d+)일/, '$1/$2'));
    const timeLabel = trip ? `${s.trip.number ? U.esc(s.trip.number) + ' ' : ''}${s.trip.departTime} 탑승` : Home.whenLabel(s, plan);
    const extra = Recur.isRepeating(s) ? ' · ' + U.esc(Recur.label(s)).replace(/ · .*/, '') : '';
    return `
      <button class="row" onclick="App.navigate('timeline',{id:'${s.occId || s.id}'})">
        <div class="row-time"><b>${U.hm(plan.chained ? plan.departAt : plan.wakeAt)}</b><small>${plan.chained ? '출발' : Planner.wakeWord(plan)}</small></div>
        <div class="row-main">
          <b>${U.esc(s.title)}${s.hasOverride ? ' <span class="tag">변경됨</span>' : ''}${s.demo ? ' <span class="tag demo">예시</span>' : ''}</b>
          <small>${day} · ${timeLabel}${extra}</small>
        </div>
        <div class="row-ic">${s._shared ? U.icon('group', '3d') : U.modeIcon(s.mode, '3d')}</div>
      </button>`;
  },

  async checkPermission() {
    const el = document.getElementById('permNotice');
    if (!el) return;
    const st = await Alarm.permissionState();
    if (st !== 'granted' && st !== 'unsupported') {
      el.innerHTML = `<button class="notice warn" onclick="Alarm.requestPermission().then(()=>Home.render())">${Ico('bell')} 알림이 꺼져 있어요. 눌러서 허용해 주세요</button>`;
      return false;
    }
    const ns = await Alarm.nativeStatus();
    if (ns && Alarm.problems(st, ns).some(k => Alarm.CRITICAL.includes(k))) {
      el.innerHTML = `<button class="notice warn" onclick="App.navigate('settings')">${Ico('alarm')} 알람이 정확히 울리려면 권한 설정이 필요해요</button>`;
      return false;
    }
    return true;
  },

  /** '5분 뒤 다시' 대기 중이면 맨 위에 띠 + 끄기 */
  snoozeStrip() {
    const v = Alarm.pendingSnooze();
    if (!v) return '';
    clearTimeout(this._snzT);
    this._snzT = setTimeout(() => { if (App.current === 'home') this.render(); }, v.at - Date.now() + 1000);
    return `<div class="snz-strip">${Ico('alarm')}<span><b>${U.hm(new Date(v.at))}</b> 알림 예정${v.title ? ' · ' + U.esc(v.title) : ''}</span>${Alarm.canCancelSnooze() ? `<button onclick="Alarm.cancelSnooze().then(()=>Home.render())">끄기</button>` : ''}</div>`;
  },

  /** 하루 동선 띠 (12/03): 그날 일정들을 시간순으로 한 줄 미리 보여 주고, 누르면 하루 동선 화면.
      홈(다음 일정 카드 아래)·일정 화면·캘린더에서 같이 씀 */
  dayStrip(ymd, from) {
    if (!ymd) return '';
    const list = State.byDate(ymd);
    if (!list.length) return '';
    const d = new Date(ymd + 'T00:00:00'), diff = Math.round((d - new Date(U.today() + 'T00:00:00')) / 86400000), lbl = ['오늘', '내일', '모레'][diff] || '';
    const when = `${d.getMonth() + 1}월 ${d.getDate()}일 (${U.DOW[d.getDay()]})`;
    const stops = list.slice(0, 4).map(s => `<span><b>${U.esc(s.arriveBy || (s.trip && s.trip.departTime) || '')}</b> ${U.esc(String(s.title || '').replace(/\s*\([^)]*\)\s*/g, ' ').trim())}</span>`).join('<i>›</i>');   // 괄호 안(장소·티오프)은 빼고 짧게
    return `<button class="day-strip" onclick="App.navigate('day',{date:'${ymd}',from:'${U.esc(from || 'home')}'})">
      <span class="ds-ic">${U.icon('map')}</span>
      <span class="ds-body"><b>하루 동선${lbl ? ' · ' + lbl : ''} <small>${when} · 일정 ${list.length}개</small></b><span class="ds-stops">${stops}${list.length > 4 ? '<i>…</i>' : ''}</span></span>
      <span class="chev">›</span></button>`;
  },

  /** 알람이 실제로 어디까지 맞춰져 있는지 한 줄 */
  async alarmLine() {
    const el = document.getElementById('alarmLine');
    if (!el) return;
    const r = await Alarm.summary();
    if (!r || !document.getElementById('alarmLine')) return;
    if (!r.count) { el.innerHTML = ''; return; }
    const d = r.last, DOW = U.DOW;
    el.innerHTML = `<div class="alarm-line">${Ico('checkCircle')}<span>예약된 알람 ${r.count}개 · 마지막 알람 ${d.getMonth() + 1}월 ${d.getDate()}일 (${DOW[d.getDay()]})${r.web ? ' · 이 창이 열려 있을 때만 울려요' : ''}</span></div>`;
  },

  /** 실제 준비 시간이 설정과 다르면 바꾸자고 제안 */
  prepTip(s) {
    const t = Alarm.prepFor(s);
    if (!t) return '';
    const cur = Number(s.prepMin ?? 60);
    return `<div class="card prep-tip"><div>${Ico('clock')}<span>최근 ${t.n}번은 일어나서 나가기까지 <b>${t.min}분</b> 정도 걸렸어요. 지금 준비 시간은 ${cur}분이에요.</span></div>
      <div class="prep-btns"><button class="btn small" onclick="Alarm.skipPrep('${t.base}',${t.min});Home.render()">그대로 둘게요</button><button class="btn small primary" onclick="Alarm.applyPrep('${t.base}',${t.min});Home.render()">${t.min}분으로 바꾸기</button></div></div>`;
  }
};

const CalendarView = {
  month: null,
  selected: null,
  view: null,        // 'month' | 'week'

  getView() {
    if (!this.view) { try { this.view = localStorage.getItem('mp_cal_view') || 'month'; } catch (e) { this.view = 'month'; } }
    return this.view;
  },
  setView(v) {
    this.view = v;
    try { localStorage.setItem('mp_cal_view', v); } catch (e) {}
    this.render();
  },

  /** 'YYYY-MM-DD' 범위 안 날짜별 일정 { date: [s] } (출발 순) */
  byDay(from, to) {
    const map = {};
    Recur.between(State.schedules, from, to).forEach(s => { (map[s.date] = map[s.date] || []).push(s); });
    Object.values(map).forEach(l => l.sort((a, b) => (a.arriveBy || (a.trip && a.trip.departTime) || '').localeCompare(b.arriveBy || (b.trip && b.trip.departTime) || '')));
    return map;
  },
  short(t) { const x = String(t || '').split(/\s*[·|]\s*/)[0]; return x.length > 6 ? x.slice(0, 5) + '…' : x; },
  dowCls(key) { const w = Planner.at(key, '12:00').getDay(); return w === 0 || Recur.holiday(key) ? 'sun' : w === 6 ? 'sat' : ''; },

  render(params = {}) {
    const now = new Date();
    if (params.date) this.selected = params.date;
    if (!this.selected) this.selected = U.today();
    if (params.date || !this.month) { const d = Planner.at(this.selected, '12:00'); this.month = new Date(d.getFullYear(), d.getMonth(), 1); }
    const view = this.getView();
    const body = view === 'week' ? this.weekHtml() : this.monthHtml();
    const list = State.byDate(this.selected);
    const isToday = this.selected === U.today();
    App.setMain(`
      <header class="top cal-top"><h1>${U.icon('calendar')} 캘린더</h1>
        <div class="cal-switch"><button class="${view === 'month' ? 'on' : ''}" onclick="CalendarView.setView('month')">월</button><button class="${view === 'week' ? 'on' : ''}" onclick="CalendarView.setView('week')">주</button></div>
      </header>
      ${body}
      ${view === 'month' ? `
      <div class="sec-row"><h2 class="sec">${U.dateLabel(this.selected)}${Recur.holiday(this.selected) ? ` <span class="holiday">${Recur.holiday(this.selected)}</span>` : ''}</h2>
        <button class="btn small primary" onclick="App.navigate('register',{date:'${this.selected}'})">＋ 추가</button></div>
      ${list.length > 1 ? Home.dayStrip(this.selected, 'calendar') : ''}
      <div class="list">${list.length ? list.map(s => Home.row(s)).join('') : `<button class="empty-add" onclick="App.navigate('register',{date:'${this.selected}'})"><b>이 날은 일정이 없어요</b><small>눌러서 ${isToday ? '오늘' : U.dateLabel(this.selected).split(' · ')[0]} 일정 추가</small></button>`}</div>` : ''}
    `);
  },

  monthHtml() {
    const y = this.month.getFullYear(), m = this.month.getMonth();
    const first = new Date(y, m, 1).getDay();
    const days = new Date(y, m + 1, 0).getDate();
    const map = this.byDay(`${y}-${U.pad(m + 1)}-01`, `${y}-${U.pad(m + 1)}-${U.pad(days)}`);
    const today = U.today();
    let cells = '';
    for (let i = 0; i < first; i++) cells += '<div></div>';
    for (let d = 1; d <= days; d++) {
      const key = `${y}-${U.pad(m + 1)}-${U.pad(d)}`;
      const l = map[key] || [];
      const hol = Recur.holiday(key);
      cells += `<button class="cal-day ${key === today ? 'today' : ''} ${key === this.selected ? 'sel' : ''} ${key < today ? 'gone' : ''} ${this.dowCls(key)}"
        onclick="CalendarView.select('${key}')" aria-label="${m + 1}월 ${d}일${l.length ? ` 일정 ${l.length}개` : ''}">
        <span class="n">${d}</span>
        ${hol ? `<em class="hol">${U.esc(hol.length > 4 ? hol.slice(0, 3) + '…' : hol)}</em>` : ''}
        ${l.slice(0, 2).map(s => `<em class="ev ${s.mode}">${U.esc(this.short(s.title))}</em>`).join('')}
        ${l.length > 2 ? `<em class="more">+${l.length - 2}</em>` : ''}
      </button>`;
    }
    const isThis = y === new Date().getFullYear() && m === new Date().getMonth();
    return `<div class="card cal">
        <div class="cal-head">
          <button onclick="CalendarView.shift(-1)" aria-label="이전 달">‹</button>
          <b>${y}년 ${m + 1}월</b>
          <button onclick="CalendarView.shift(1)" aria-label="다음 달">›</button>
        </div>
        ${isThis && this.selected === today ? '' : `<button class="cal-today" onclick="CalendarView.goToday()">오늘</button>`}
        <div class="cal-grid dow">${U.DOW.map(d => `<div>${d}</div>`).join('')}</div>
        <div class="cal-grid month">${cells}</div>
      </div>`;
  },

  /** 주간: 선택한 날이 있는 주(일~토)를 날짜별로 */
  weekHtml() {
    const sel = Planner.at(this.selected, '12:00');
    const start = new Date(sel); start.setDate(sel.getDate() - sel.getDay());
    const keys = [...Array(7)].map((_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return U.ymd(d); });
    const map = this.byDay(keys[0], keys[6]);
    const today = U.today();
    const a = Planner.at(keys[0], '12:00'), b = Planner.at(keys[6], '12:00');
    const title = a.getMonth() === b.getMonth() ? `${a.getMonth() + 1}월 ${a.getDate()}일 ~ ${b.getDate()}일` : `${a.getMonth() + 1}/${a.getDate()} ~ ${b.getMonth() + 1}/${b.getDate()}`;
    const total = keys.reduce((n, k) => n + (map[k] || []).length, 0);
    const days = keys.map(k => {
      const d = Planner.at(k, '12:00');
      const l = (map[k] || []).map(s => ({ s, plan: Planner.compute(s) }));
      const hol = Recur.holiday(k);
      const items = l.map(({ s, plan }) => {
        const trip = Planner.isTrip(s.mode);
        return `<button class="wk-ev" onclick="App.navigate('timeline',{id:'${s.occId || s.id}'})">
          <span class="wk-t"><b>${U.hm(plan.chained ? plan.departAt : plan.wakeAt)}</b><small>${plan.chained ? '출발' : Planner.wakeWord(plan)}</small></span>
          <span class="wk-m"><b>${U.esc(s.title)}</b><small>${trip ? `${U.esc(s.trip.departTime)} 탑승` : Home.whenLabel(s, plan)}${s.endBy && !trip ? ` · ${U.esc(s.endBy)} 끝` : ''}${plan.homeAt ? ` · ${U.hm(plan.homeAt)} 집` : ''}</small></span>
          ${U.modeIcon(s.mode, 'wk-ic 3d')}
        </button>`;
      }).join('');
      return `<div class="wk-day ${k === today ? 'today' : ''} ${k < today ? 'gone' : ''}">
        <div class="wk-date ${this.dowCls(k)}"><small>${U.DOW[d.getDay()]}</small><b>${d.getDate()}</b></div>
        <div class="wk-list">
          ${hol ? `<div class="wk-hol">${U.esc(hol)}</div>` : ''}
          ${items || `<button class="wk-empty" onclick="App.navigate('register',{date:'${k}'})">＋ 일정 추가</button>`}
          ${l.length > 1 ? `<button class="wk-day-link" onclick="App.navigate('day',{date:'${k}',from:'calendar'})">하루 동선 보기 ›</button>` : ''}
        </div>
      </div>`;
    }).join('');
    return `<div class="card cal wkv">
        <div class="cal-head">
          <button onclick="CalendarView.shiftWeek(-1)" aria-label="이전 주">‹</button>
          <b>${title}</b>
          <button onclick="CalendarView.shiftWeek(1)" aria-label="다음 주">›</button>
        </div>
        <div class="wk-sub">${total ? `이번 주 일정 ${total}개` : '이 주에는 일정이 없어요'}${keys.includes(today) ? '' : ` · <button class="link" onclick="CalendarView.goToday()">오늘로</button>`}</div>
        ${days}
      </div>`;
  },

  select(d) {
    if (d === this.selected && !State.byDate(d).length) return App.navigate('register', { date: d });
    this.selected = d; this.render();
  },
  shift(n) { this.month = new Date(this.month.getFullYear(), this.month.getMonth() + n, 1); this.render(); },
  shiftWeek(n) {
    const d = Planner.at(this.selected, '12:00'); d.setDate(d.getDate() + 7 * n);
    this.selected = U.ymd(d); this.month = new Date(d.getFullYear(), d.getMonth(), 1); this.render();
  },
  goToday() { this.selected = U.today(); this.month = null; this.render({ date: this.selected }); }
};
