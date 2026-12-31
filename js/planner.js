/* B.E.L.A — the Planner (18.0): one page for the day, the month, the goals and
   the year. This file is the frame (title, the four views, the drawn range at
   the top) and the Day and Month views; Goals and Year are js/planner-goals.js,
   the range itself js/planner-scene.js. Nothing here is stored except tasks:
   every figure is read off the logs through js/life-engine.js, so an undo or an
   edited workout can never leave this page wrong. */
(function () {
  'use strict';

  const VIEWS = [['day', 'Day'], ['month', 'Month'], ['goals', 'Goals'], ['year', 'Year']];
  const HEIGHT = { day: 230, month: 170, goals: 260, year: 380 };
  const svg = (d, extra) => '<svg viewBox="0 0 24 24" aria-hidden="true"' + (extra || '') + '>' + d + '</svg>';
  const I = {
    check: svg('<path pathLength="1" d="M6 12.4l4.1 4.1L18.2 8"/>'),
    left: svg('<path d="M14.5 6 8.5 12l6 6"/>'), right: svg('<path d="M9.5 6l6 6-6 6"/>'),
    plus: svg('<path d="M12 5.5v13M5.5 12h13"/>'), x: svg('<path d="M7.5 7.5l9 9M16.5 7.5l-9 9"/>'),
    up: svg('<path d="M12 18.5v-12M6.8 11.5 12 6.3l5.2 5.2"/>'),
    train: svg('<path d="M8 12h8M6 7.5v9M3.5 9.5v5M18 7.5v9M20.5 9.5v5M8.2 8.5v7M15.8 8.5v7"/>'),
    protein: svg('<path d="M12 4c3.3 0 5.8 4.4 5.8 8.6A5.8 5.8 0 0 1 12 18.8a5.8 5.8 0 0 1-5.8-6.2C6.2 8.4 8.7 4 12 4Z"/><path d="M9.2 12.8a2.9 2.9 0 0 0 2.6 2.9"/>'),
    rest: svg('<path d="M18.8 14.2A7.4 7.4 0 0 1 9.8 5.2a7.4 7.4 0 1 0 9 9Z"/>'),
  };

  /* ---------------- plain words → a day and a time ----------------
     "dentist tomorrow 15:00", "call mum fri", "kirpykla pirmadienį 9 val".
     English and Lithuanian, matched without diacritics. Short names (fri, sat)
     are also ordinary words, so they only count at the end or before a time. */
  const fold = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const DAYS_FULL = [/^(monday|mondays|pirmadien\w*)$/, /^(tuesday|antradien\w*)$/, /^(wednesday|treciadien\w*)$/, /^(thursday|ketvirtadien\w*)$/, /^(friday|penktadien\w*)$/, /^(saturday|sestadien\w*)$/, /^(sunday|sekmadien\w*)$/];
  const DAYS_SHORT = [/^(mon|pirm)$/, /^(tue|tues|antr)$/, /^(wed|trec)$/, /^(thu|thur|thurs|ketv)$/, /^(fri|penkt)$/, /^(sat|sest)$/, /^(sun|sekm)$/];
  const MONTHS = [/^(jan|january|saus\w*)$/, /^(feb|february|vasario)$/, /^(mar|march|kovo)$/, /^(apr|april|balandzio)$/, /^(may|geguzes)$/, /^(jun|june|birzelio)$/, /^(jul|july|liepos)$/, /^(aug|august|rugpjucio)$/, /^(sep|sept|september|rugsejo)$/, /^(oct|october|spalio)$/, /^(nov|november|lapkricio)$/, /^(dec|december|gruodzio)$/];
  const two = (n) => String(n).padStart(2, '0');
  const keyOf = (d) => d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate());
  const at = (key) => new Date(key + 'T12:00:00');
  const plus = (key, n) => { const d = at(key); d.setDate(d.getDate() + n); return keyOf(d); };
  const dow = (key) => (at(key).getDay() + 6) % 7;
  const clock = (h, m) => (h >= 0 && h < 24 && m >= 0 && m < 60 ? two(h) + ':' + two(m) : null);

  function parse(text, today) {
    const words = String(text || '').trim().split(/\s+/).filter(Boolean);
    const w = words.map((x) => fold(x).replace(/[,;.!?]+$/, ''));
    const used = new Array(w.length).fill(false);
    const out = { title: words.join(' '), date: null, time: null };
    const take = (from, n) => { for (let i = from; i < from + n; i++) used[i] = true; };
    const before = (i, re) => { if (i > 0 && !used[i - 1] && re.test(w[i - 1])) used[i - 1] = true; };

    for (let i = 0; i < w.length && !out.time; i++) {          // the time first: a number next to a month is a date
      let m, t = null, n = 1;
      const next = w[i + 1] || '', prev = w[i - 1] || '';
      if ((m = w[i].match(/^(\d{1,2}):(\d{2})(am|pm)?$/)) || (m = w[i].match(/^(\d{1,2})()(am|pm)$/))) {
        const ap = m[3] || (/^(am|pm)$/.test(next) ? (n = 2, next) : '');
        t = clock(ap ? (Number(m[1]) % 12) + (ap === 'pm' ? 12 : 0) : Number(m[1]), Number(m[2] || 0));
      } else if ((m = w[i].match(/^(\d{1,2})$/)) && /^(am|pm|val|h|oclock|o'clock)$/.test(next)) {
        t = clock(/^(am|pm)$/.test(next) ? (Number(m[1]) % 12) + (next === 'pm' ? 12 : 0) : Number(m[1]), 0); n = 2;
      } else if ((m = w[i].match(/^(\d{1,2})(val|h)$/))) t = clock(Number(m[1]), 0);
      else if ((m = w[i].match(/^(\d{1,2})(?:\.(\d{2}))?$/)) && prev === 'at') t = clock(Number(m[1]), Number(m[2] || 0));
      if (t) { out.time = t; take(i, n); before(i, /^(at|@)$/); }
    }
    const onlyWhenAfter = (i) => { for (let k = i + 1; k < w.length; k++) if (!used[k] && !/^(at|@|morning|evening)$/.test(w[k])) return false; return true; };
    for (let i = 0; i < w.length && !out.date; i++) {
      if (used[i]) continue;
      const x = w[i], next = w[i + 1] || '', num = Number(next), prev = w[i - 1] || '';
      let d = null, n = 1, m;
      if (/^(today|tonight|siandien)$/.test(x)) d = today;
      else if (/^(tomorrow|tmr|tmrw|tomorow|rytoj)$/.test(x)) d = plus(today, 1);
      else if (x === 'poryt') d = plus(today, 2);
      else if ((m = x.match(/^(\d{4})-(\d{2})-(\d{2})$/)) && keyOf(at(x)) === x) d = x;
      else if (/^(in|po|uz)$/.test(x) && num > 0 && num < 366 && /^(day|days|dien\w*)$/.test(w[i + 2] || '')) { d = plus(today, num); n = 3; }
      else if (/^(in|po|uz)$/.test(x) && num > 0 && num < 53 && /^(week|weeks|savai\w*)$/.test(w[i + 2] || '')) { d = plus(today, num * 7); n = 3; }
      else {
        let k = DAYS_FULL.findIndex((re) => re.test(x));
        if (k < 0 && (prev === 'on' || onlyWhenAfter(i))) k = DAYS_SHORT.findIndex((re) => re.test(x));
        if (k >= 0) {
          d = plus(today, ((k - dow(today) + 6) % 7) + 1);       // the next one; on a Friday, "fri" is a week away
          if (/^(next|kita)$/.test(prev) && at(d) < at(plus(today, 7 - dow(today)))) d = plus(d, 7);
        } else {
          const mo = MONTHS.findIndex((re) => re.test(x)), mo2 = MONTHS.findIndex((re) => re.test(next));
          const dayOf = (month, day) => { const y = Number(today.slice(0, 4)); for (const yy of [y, y + 1]) { const c = yy + '-' + two(month + 1) + '-' + two(day); if (keyOf(at(c)) === c && c >= today) return c; } return null; };
          const dn = (s) => { const q = String(s).match(/^(\d{1,2})(st|nd|rd|th|d)?$/); return q ? Number(q[1]) : 0; };
          if (mo >= 0 && dn(next)) { d = dayOf(mo, dn(next)); n = 2; } else if (mo2 >= 0 && dn(x)) { d = dayOf(mo2, dn(x)); n = 2; }
        }
      }
      if (d) { out.date = d; take(i, n); before(i, /^(on|next|kita|by|iki)$/); }
    }
    if (out.date || out.time) out.title = words.filter((_, i) => !used[i]).join(' ').replace(/[\s,;–-]+$/, '');
    return out;
  }

  /* ---------------- the page ---------------- */
  function create(ctx, life) {
    const { esc } = ctx;
    const $ = (s, r) => (r || document).querySelector(s), $$ = (s, r) => [...(r || document).querySelectorAll(s)];
    const eng = () => ctx.engine;
    const goalsUI = window.BelaPlannerGoals.create(ctx, life);
    const quiet = () => ctx.reducedMotion();
    let view = 'day', sel = null, month = null;       // sel null = today, and it stays today past midnight
    let host = null, scene = null, hostH = 0, shownView = null;
    let slide = '', before = null, refocus = false, swallow = 0;
    const open = new Set();                           // lists he opened with "Show all"
    const draft = { text: '', date: undefined, time: undefined, key: false, goalId: null, plain: false };
    const long = (key, o) => at(key).toLocaleDateString('en-GB', o);
    const many = (n, one) => n + ' ' + one + (n === 1 ? '' : 's');

    function show(v, o) {
      if (VIEWS.some((x) => x[0] === v)) view = v;
      if (o && o.key) goDay(o.key);
      if (o && o.goal && goalsUI.look) goalsUI.look(o.goal);
    }
    function goDay(key) {
      const today = ctx.snapshot().today, from = sel || today;
      slide = key > from ? 'l' : key < from ? 'r' : '';
      sel = key === today ? null : key;
      month = null;
      Object.assign(draft, { date: undefined });
    }
    function pick(key) { ctx.haptic('tap'); goDay(key); view = 'day'; ctx.render(); }
    function commit() { ctx.save(); ctx.render(); }

    /* ---- the day's figures, once per save ---- */
    let memoS = null, memo = null;
    const score = (S, key) => {
      if (memoS !== S) { memoS = S; memo = {}; }
      return memo[key] || (memo[key] = eng().score(S, key));
    };
    // days before this month hardly change: counted once, again when a past day is edited here
    let starKeep = { sig: '', n: 0 };
    function stars(S) {
      const y = S.today.slice(0, 4), sig = y + S.today + '|' + S.weights.length;
      const edge = S.today.slice(0, 8) + '01';
      if (starKeep.sig !== sig || starKeep.life !== S.life) {
        let n = 0;
        for (let k = y + '-01-01'; k < edge; k = plus(k, 1)) if (score(S, k).won) n++;
        starKeep = { sig, life: S.life, n };
      }
      let n = starKeep.n;
      for (let k = edge; k <= S.today; k = plus(k, 1)) if (score(S, k).won) n++;
      return n;
    }
    const monthDays = (S, first) => {
      const out = [], m = first.slice(0, 7);
      for (let k = m + '-01'; k.slice(0, 7) === m; k = plus(k, 1)) {
        const f = k > S.today, sc = f ? null : score(S, k);
        out.push({ key: k, value: sc ? sc.value : null, won: !!(sc && sc.won), future: f });
      }
      return out;
    };
    function sceneData(S) {
      if (view === 'goals') return goalsUI.goalsScene(S);
      if (view === 'year') return goalsUI.yearScene(S);
      const date = view === 'month' ? (monthKey(S) === (sel || S.today).slice(0, 7) ? sel || S.today : monthKey(S) + '-01') : sel || S.today;
      const sc = score(S, date), now = new Date(), fut = date > S.today;
      return { date, today: S.today, hour: now.getHours() + now.getMinutes() / 60, score: fut ? null : sc.value, done: sc.items.done, total: sc.items.total, marks: ctx.week ? ctx.week.flags(S) : [],
        days: monthDays(S, date), stars: stars(S), full: !fut && sc.items.total > 0 && sc.items.done === sc.items.total };
    }

    function placeScene(root, S) {
      const slot = $('#plnSlot', root);
      if (!host) {
        host = document.createElement('div');
        host.id = 'plnScene';
        host.setAttribute('aria-hidden', 'true');
        host.setAttribute('data-swipe-own', '');
        // along the range is along time: a day in Day, a month in Month
        swipe(host, (n) => {
          if (view === 'day') pick(plus(sel || S0().today, n));
          else if (view === 'month') turnMonth(n);
        }, true);
      }
      const h = HEIGHT[view], moved = shownView && shownView !== view;
      host.style.height = (hostH || h) + 'px';
      slot.appendChild(host);
      if (moved) void host.offsetHeight;
      host.style.height = h + 'px';
      hostH = h;
      try {
        if (!scene && window.BelaPlanScene) {
          scene = window.BelaPlanScene.mount(host, { reduced: quiet, onPick(hit) {
            if (!hit || swallowed()) return;
            if (hit.kind === 'day' && hit.key) pick(hit.key);
            else if (hit.kind === 'month') goMonth(Number(S0().today.slice(0, 4)), hit.m);
            else if (hit.kind === 'step') { ctx.haptic('tap'); goalsUI.pick(hit.i); }
          } });
          host.addEventListener('transitionend', (e) => { if (e.target === host && scene.resize) scene.resize(); });
        }
        if (scene) scene.set(view, sceneData(S), { animate: !!shownView && !quiet() });
      } catch (e) { console.error(e); }
      shownView = view;
    }
    const S0 = () => ctx.snapshot();
    function goMonth(y, m) { ctx.haptic('tap'); month = y + '-' + two(m + 1); view = 'month'; ctx.render(); }
    const monthKey = (S) => month || (sel || S.today).slice(0, 7);

    /* ---------------- render ---------------- */
    function render(root) {
      const S = ctx.snapshot(), key = sel || S.today;
      const was = document.activeElement, typing = was && was.id === 'plnIn' ? was.selectionStart : null;
      const rects = {};
      if (!slide && shownView === view) $$('[data-flip]', root).forEach((el) => { rects[el.dataset.flip] = el.getBoundingClientRect().top; });

      const head = view === 'day' ? dayHead(S, key) : view === 'month' ? monthHead(S) : view === 'goals' ? headHTML('Goals', '', goalsLine(S)) : headHTML('Your year', '', 'Every day, as high as it went');
      // the page must not collapse while it is rebuilt, or the scroll jumps
      root.style.minHeight = root.offsetHeight + 'px';
      root.innerHTML = '<div class="pln" data-view="' + view + '">' + head +
        '<div class="seg pln-seg" id="plnSeg" role="group" aria-label="View">' + VIEWS.map(([v, n]) => '<button data-v="' + v + '" class="' + (v === view ? 'is-on' : '') + '" aria-pressed="' + (v === view) + '">' + n + '</button>').join('') + '</div>' +
        '<div id="plnSlot"></div><div id="plnBody"' + (slide ? ' class="from-' + slide + '"' : shownView && shownView !== view ? ' class="is-new"' : '') + '></div></div>';
      const body = $('#plnBody', root);
      $$('#plnSeg [data-v]', root).forEach((b) => b.addEventListener('click', () => {
        if (b.dataset.v === view) { if (view === 'day' && sel) pick(S.today); return; }
        ctx.haptic('tap'); view = b.dataset.v; if (view === 'month') month = null; ctx.render();
      }));
      placeScene(root, S);
      if (view === 'day') renderDay(root, body, S, key);
      else if (view === 'month') renderMonth(root, body, S);
      else if (view === 'goals') { body.innerHTML = goalsUI.goalsHTML(S); goalsUI.wireGoals(body, S); }
      else { body.innerHTML = goalsUI.yearHTML(S); goalsUI.wireYear(body, S, { goMonth, goDay(key) { pick(key); window.scrollTo(0, 0); }, play() { if (scene) scene.set('year', Object.assign({}, goalsUI.yearScene(S), { play: true }), { animate: true }); } }); }

      root.style.minHeight = '';
      slide = '';
      settle(root, rects);
      if (view === 'day' && (refocus || typing !== null)) {
        const f = $('#plnIn', root);
        if (f) { f.focus({ preventScroll: true }); if (typing !== null && !refocus) f.setSelectionRange(typing, typing); paintAdd(f.closest('form')); if (refocus) f.scrollIntoView({ block: 'nearest' }); }
      }
      refocus = false;
      const cal = ctx.calendar();
      if (cal.paired && Date.now() - cal.at > 60000) ctx.refreshCalendar();
    }
    // rows that changed place glide there
    function settle(root, rects) {
      if (quiet()) return;
      $$('[data-flip]', root).forEach((el) => {
        const from = rects[el.dataset.flip];
        if (from === undefined) return;
        const dy = from - el.getBoundingClientRect().top;
        if (Math.abs(dy) > 2 && Math.abs(dy) < 700 && el.animate) el.animate([{ transform: 'translateY(' + dy + 'px)' }, { transform: 'none' }], { duration: 380, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
      });
    }
    function goalsLine(S) {
      const g = S.life.goals.filter((x) => !x.archived), done = g.filter((x) => x.doneAt).length, on = Math.min(3, g.length - done);
      return [on ? on + ' under way' : '', done ? done + ' reached' : ''].filter(Boolean).join(', ') || 'Pick where the steps lead';
    }
    const headHTML = (a, b, line, right) => '<div class="page-head pln-head"><div><h2>' + esc(a) + (b ? ' <span>' + esc(b) + '</span>' : '') + '</h2>' + (line ? '<p class="subtitle">' + line + '</p>' : '') + '</div>' + (right ? '<div class="ph-actions">' + right + '</div>' : '') + '</div>';

    /* ---------------- Day ---------------- */
    function dayHead(S, key) {
      const it = score(S, key).items, fut = key > S.today, all = it.total > 0 && it.done === it.total;
      const gap = eng().diffDays(S.today, key), waits = calOn(key).length + openOn(S, key).length;
      const line = fut ? (gap === 1 ? 'Tomorrow' : 'In ' + gap + ' days') + (waits ? ' · ' + waits + ' planned' : '')
        : all ? 'All ' + it.total + ' done' : it.total ? it.done + ' of ' + it.total + ' done' : 'Nothing planned yet';
      return headHTML(long(key, { weekday: 'long' }), long(key, { day: 'numeric', month: key === S.today ? 'long' : 'short' }), '<span id="plnState" class="' + (all && !fut ? 'all-done' : '') + '">' + line + '</span>',
        key === S.today ? '' : '<button class="btn-mini" id="plnToday">Today</button>');
    }
    // a day as a small peak: its height is how much of the day was done
    function peak(v, won, cls) {
      const h = Math.max(0, Math.min(1, v || 0)) * 15, y = 18 - h;
      return '<svg class="pln-peak' + (won ? ' is-won' : '') + (cls || '') + '" viewBox="0 0 34 20" aria-hidden="true">' + (v ? '<path class="f" d="M2 18C10 18 13 ' + y + ' 17 ' + y + 'S24 18 32 18Z"/>' : '') +
        '<path d="M2 18C10 18 13 ' + y + ' 17 ' + y + 'S24 18 32 18"/></svg>';
    }
    const calOn = (key) => ctx.calendar().items.filter((i) => i && i.date === key);
    const openOn = (S, key) => S.life.tasks.filter((t) => !t.doneAt && t.date === key);

    function stripHTML(S, key) {
      const mon = plus(key, -dow(key));
      return '<div class="pln-week" id="plnWeek" data-swipe-own>' + Array.from({ length: 7 }, (_, i) => {
        const k = plus(mon, i), f = k > S.today, sc = f ? null : score(S, k), n = f ? calOn(k).length + openOn(S, k).length : 0;
        return '<button data-key="' + k + '" class="' + (k === key ? 'is-on' : '') + (k === S.today ? ' is-today' : '') + (f ? ' is-future' : '') + '" aria-pressed="' + (k === key) + '" aria-label="' + long(k, { weekday: 'long', day: 'numeric', month: 'long' }) + (sc ? ', ' + sc.items.done + ' of ' + sc.items.total + ' done' : n ? ', ' + n + ' planned' : '') + '">' +
          '<i>' + 'MTWTFSS'[i] + '</i><b>' + Number(k.slice(8)) + '</b>' + (f ? '<span class="pln-dots">' + '<u></u>'.repeat(Math.min(3, n)) + '</span>' : peak(sc.value, sc.won)) + '</button>';
      }).join('') + '</div>';
    }

    const iconOf = (id) => { const h = ctx.habits().find((x) => x.id === id); return h ? h.iconHTML : I.check; };
    function tiles(S, key) {
      const d = S.day(key) || {}, mon = plus(key, -dow(key));
      return eng().moves(S, key).filter((m) => ['train', 'rest', 'protein', 'habit'].includes(m.kind)).map((m) => {
        const h = m.kind === 'habit' ? (d.habits || []).find((x) => String(x.id) === String(m.ref)) || {} : null;
        const goal = m.goalId && S.life.goals.find((g) => g.id === m.goalId);
        let sub = m.sub, lv = m.done ? 1 : m.part || 0;
        if (h) {
          const want = Number(h.target) || 1;
          const u = h.unit && !m.title.toLowerCase().includes(String(h.unit).toLowerCase()) ? ' ' + h.unit : '';
          if (want > 1) { sub = m.done ? num(h.value) + u : key > S.today ? num(want) + u : num(h.value) + ' of ' + num(want) + u; lv = m.done ? 1 : Math.min(0.95, (h.value || 0) / want); }
          else {
            let n = 0;
            for (let k = mon; k <= key && k <= S.today; k = plus(k, 1)) if (((S.day(k) || {}).habits || []).some((x) => x.id === h.id && x.done)) n++;
            sub = goal ? goal.title : n ? n + ' this week' : key > S.today ? '' : 'Tap when done';
          }
        }
        return { id: m.id, kind: m.kind, ref: m.ref, title: m.title, sub, done: m.done && key <= S.today, lv: key > S.today ? 0 : lv, source: h && h.source };
      });
    }
    const num = (n) => (Math.round((Number(n) || 0) * 10) / 10).toLocaleString('en');

    const litHTML = (v) => '<span class="pln-lit" data-lv="' + v.toFixed(3) + '"></span><span class="pln-lv' + (v > 0 && v < 1 ? '' : ' is-off') + '"></span>';
    function tilesHTML(S, key, list) {
      const past = key < S.today, fut = key > S.today, all = list.length && list.every((t) => t.done);
      const lead = list.find((t) => t.kind === 'train' || t.kind === 'rest');
      let small = list.filter((t) => t !== lead);
      const cut = small.length > 8 && !open.has('tiles');
      const total = small.length;
      if (cut) small = small.slice(0, 7);
      const tile = (t) => '<button class="pln-tile' + (t.done ? ' is-done' : '') + '" data-tile="' + esc(t.id) + '" aria-pressed="' + t.done + '" aria-label="' + esc(t.title + ', ' + (t.done ? 'done' : t.sub || 'not done')) + '">' +
        litHTML(t.lv) +
        '<span class="pln-ico">' + (t.kind === 'protein' ? I.protein : iconOf(t.ref)) + '<em>' + I.check + '</em></span>' +
        '<span class="pln-tt"><b>' + esc(t.title) + '</b>' + (t.sub ? '<i>' + esc(t.sub) + '</i>' : '') + '</span></button>';
      const leadHTML = () => {
        const run = !past && !fut && ctx.running();      // one is under way: say so, and lead back to it
        const t = run ? { id: 'train', kind: 'train', title: run, sub: 'In progress', done: false, lv: lead && lead.lv || 0 }
          : lead || { id: 'train', kind: 'none', title: 'No workout planned', sub: past ? 'Nothing was logged' : '', done: false, lv: 0 };
        const go = !past && !t.done && t.kind === 'train' && !fut;
        return '<div class="pln-tile is-lead' + (t.done && t.kind === 'train' ? ' is-done' : '') + '" data-lead="' + t.kind + '">' + litHTML(t.kind === 'train' ? t.lv : 0) +
          '<button class="pln-lead-main" id="plnPlan" aria-label="' + esc(t.title + (past || t.done ? ', see the day' : ', change the plan')) + '"><span class="pln-ico">' + (t.kind === 'rest' ? I.rest : I.train) + '<em>' + I.check + '</em></span>' +
          '<span class="pln-tt"><b>' + esc(t.title) + '</b>' + (t.sub ? '<i>' + esc(fut && t.kind === 'rest' ? 'Planned' : t.sub) + '</i>' : '') + '</span></button>' +
          (go ? '<button class="pln-go" id="plnStart">' + (run ? 'Resume' : 'Start') + '</button>' : past || t.done ? '' : '<button class="pln-link" id="plnChange">' + (t.kind === 'none' ? 'Plan one' : 'Change') + '</button>') + '</div>';
      };
      const none = !list.length;
      return (none && !past ? '<div class="card pln-sec pln-start"><b>Start with one small thing</b><p>Pick something you want to do most days. When it is done it lights up here, and the day grows with it.</p><button class="btn btn-primary" id="plnFirst">Add your first habit</button></div>' : '') +
        '<section class="pln-sec" id="plnTiles"><div class="pln-sh"><h3>Daily</h3><button class="pln-link" id="hbAll">History</button>' + (none || past || fut ? '' : '<button class="pln-link" id="plnNewHabit">New habit</button>') + '</div>' +
        '<div class="pln-tiles' + (all && !fut ? ' is-full' : '') + '">' + leadHTML() + small.map(tile).join('') +
        (cut ? '<button class="pln-tile is-more" id="plnMoreTiles">Show all ' + total + '</button>' : '') + '</div>' +
'' + '</section>';
    }

    /* ---- tasks ---- */
    function taskSets(S, key) {
      const mine = [], later = [];
      S.life.tasks.forEach((t) => {
        if (t.doneAt) { if (ctx.dateKey(new Date(t.doneAt)) === key) mine.push(t); return; }
        if (t.date === key || (key === S.today && t.date && t.date < key)) mine.push(t);
        else if (key === S.today) later.push(t);
      });
      const by = (a, b) => (!!a.doneAt - !!b.doneAt) || (a.time || '99').localeCompare(b.time || '99') || a.createdAt - b.createdAt;
      const top = mine.filter((t) => t.key).sort(by).slice(0, 3);
      return { top, rest: mine.filter((t) => !top.includes(t)).sort(by), later: later.sort((a, b) => (a.date || '9').localeCompare(b.date || '9') || a.createdAt - b.createdAt) };
    }
    const canFocus = () => !!(ctx.focus && ctx.focus.open);
    function taskHTML(S, key, t, where) {
      const g = t.goalId && S.life.goals.find((x) => x.id === t.goalId), bits = [];
      if (t.time) bits.push(t.time);
      if (!t.doneAt && t.date && t.date !== key) bits.push(where === 'later' ? long(t.date, { weekday: 'short', day: 'numeric', month: 'short' }) : 'From ' + long(t.date, { weekday: 'short', day: 'numeric', month: 'short' }));
      if (g) bits.push(g.title);
      const act = t.doneAt ? '' : where === 'later' ? '<button class="pln-link" data-now aria-label="' + esc('Do ' + t.title + ' today') + '">Today</button>'
        : where === 'top' ? (canFocus() && key === S.today ? '<button class="pln-link" data-focus aria-label="' + esc('Focus on ' + t.title) + '">Focus</button>' : '')
        : '<button class="pln-up" data-up aria-label="' + esc('Move ' + t.title + ' to the top three') + '">' + I.up + '</button>';
      return '<div class="pln-task' + (t.doneAt ? ' is-done' : '') + (where === 'top' ? ' is-key' : '') + '" data-task="' + esc(t.id) + '" data-flip="t:' + esc(t.id) + '">' +
        '<button class="pln-tick" data-tick aria-pressed="' + !!t.doneAt + '" aria-label="' + esc((t.doneAt ? 'Not done: ' : 'Done: ') + t.title) + '">' + I.check + '</button>' +
        '<button class="pln-task-main" data-open><b><span>' + esc(t.title) + '</span></b>' + (bits.length ? '<i>' + esc(bits.join(' · ')) + '</i>' : '') + '</button>' + act + '</div>';
    }
    function tasksHTML(S, key) {
      const { top, rest, later } = taskSets(S, key), past = key < S.today;
      if (past && !top.length && !rest.length) return '';
      const cut = rest.length > 6 && !open.has('tasks'), shown = cut ? rest.slice(0, 5) : rest;
      const any = top.length + rest.length;
      return '<section class="pln-sec" id="plnTasks">' +
        (top.length ? '<div class="pln-sh"><h3>Top three</h3></div><div class="pln-list" id="plnTop">' + top.map((t) => taskHTML(S, key, t, 'top')).join('') +
          (top.length < 3 && !past && top.some((t) => !t.doneAt) ? '<button class="pln-slot" id="plnSlotAdd"><span class="pln-tick"></span>' + (top.length === 1 ? 'Room for two more' : 'Room for one more') + '</button>' : '') + '</div>' : '') +
        (top.length ? (rest.length || !past ? '<div class="pln-sh is-sub"><h3>Also</h3></div>' : '') : '<div class="pln-sh"><h3>Tasks</h3></div>') +
        '<div class="pln-list">' + shown.map((t) => taskHTML(S, key, t, 'rest')).join('') +
        (cut ? '<button class="pln-more" data-more="tasks">Show all ' + rest.length + '</button>' : '') + (past ? '' : addHTML(S, key, any)) + '</div>' +
        (later.length ? '<button class="pln-fold" data-fold="later" aria-expanded="' + open.has('later') + '"><b>Later</b><i>' + later.length + '</i>' + I.right + '</button>' +
          (open.has('later') ? '<div class="pln-list">' + later.map((t) => taskHTML(S, key, t, 'later')).join('') + '</div>' : '') : '') + '</section>';
    }

    /* ---- the add line ---- */
    function resolved(S, key) {
      const p = draft.plain ? { title: draft.text.trim(), date: null, time: null } : parse(draft.text, S.today);
      const base = key > S.today ? key : S.today;
      return { title: p.title, date: draft.date !== undefined ? draft.date : p.date || base, time: draft.time !== undefined ? draft.time : p.time,
        said: { date: draft.date === undefined && !!p.date, time: draft.time === undefined && !!p.time } };
    }
    const dayWord = (S, k) => (k === null ? 'Some day' : k === S.today ? 'Today' : k === plus(S.today, 1) ? 'Tomorrow' : long(k, { weekday: 'short', day: 'numeric', month: 'short' }));
    function chipsHTML(S, key) {
      const r = resolved(S, key);
      const pickChip = (kind, label, on, said, val) => '<span class="pln-chip' + (on ? ' is-on' : '') + (said ? ' is-said' : '') + '" data-chip="' + kind + '"><span>' + esc(label) + '</span>' +
        '<input type="' + kind + '" aria-label="' + (kind === 'date' ? 'Day' : 'Time') + '" value="' + (val || '') + '"' + (kind === 'date' ? ' min="' + S.today + '"' : '') + '>' +
        (on && (said || kind === 'time' || draft.date !== undefined) ? '<button type="button" data-clear="' + kind + '" aria-label="Clear the ' + (kind === 'date' ? 'day' : 'time') + '">' + I.x + '</button>' : '') + '</span>';
      const tog = (attr, label, on) => '<button type="button" class="pln-chip' + (on ? ' is-on' : '') + '" ' + attr + ' aria-pressed="' + on + '">' + esc(label) + '</button>';
      return pickChip('date', dayWord(S, r.date), draft.date !== undefined || r.said.date, r.said.date, r.date) + pickChip('time', r.time || 'Time', !!r.time, r.said.time, r.time) +
        tog('data-key', 'Top three', draft.key) + (r.date === null ? '' : tog('data-some', 'Some day', false)) +
        S.life.goals.filter((g) => !g.archived && !g.doneAt).slice(0, 3).map((g) => tog('data-for="' + esc(g.id) + '"', g.title, draft.goalId === g.id)).join('');
    }
    function addHTML(S, key, any) {
      return '<form class="pln-add" id="plnAdd" autocomplete="off"><div class="pln-addline"><span class="pln-tick is-plus">' + I.plus + '</span>' +
        '<input id="plnIn" type="text" maxlength="120" enterkeyhint="done" aria-label="Add a task" placeholder="' + (any ? 'Add a task' : key > S.today ? 'Add something for this day' : 'What matters today?') + '" value="' + esc(draft.text) + '">' +
        '<button type="submit" class="pln-addgo">Add</button></div>' +
        '<div class="pln-chips" id="plnChips" data-swipe-own>' + chipsHTML(S, key) + '</div><p class="pln-hint">Write it the way you say it: “dentist tomorrow 15:00”</p></form>';
    }
    function paintAdd(form) {
      const on = !!draft.text || form.contains(document.activeElement);
      form.classList.toggle('is-open', on);
      form.classList.toggle('has-text', !!draft.text.trim());
    }
    function wireAdd(root, S, key) {
      const form = $('#plnAdd', root);
      if (!form) return;
      const input = $('#plnIn', form), chips = $('#plnChips', form);
      const redraw = () => { const html = chipsHTML(S, key); if (chips.dataset.h !== html) { const x = chips.scrollLeft; chips.innerHTML = html; chips.dataset.h = html; chips.scrollLeft = x; } paintAdd(form); };
      input.addEventListener('input', () => { draft.text = input.value; if (!draft.text) draft.plain = false; redraw(); });
      input.addEventListener('focus', () => paintAdd(form));
      form.addEventListener('focusout', () => setTimeout(() => { if (form.isConnected) paintAdd(form); }, 200));
      form.addEventListener('pointerdown', (e) => { if (e.target.closest('button')) e.preventDefault(); });   // the keyboard stays
      chips.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        const inp = e.target.closest('input');
        if (inp && inp.showPicker) { try { inp.showPicker(); } catch (x) { /* the field opens by itself */ } }
        if (!b) return;
        ctx.haptic('tap');
        if (b.dataset.clear) {
          // taking back what was read out of the sentence leaves the words in the title
          if (b.parentNode.classList.contains('is-said')) draft.plain = true;
          draft[b.dataset.clear] = undefined;
        } else if ('key' in b.dataset) draft.key = !draft.key;
        else if ('some' in b.dataset) draft.date = null;
        else draft.goalId = draft.goalId === b.dataset.for ? null : b.dataset.for;
        redraw();
      });
      chips.addEventListener('change', (e) => { if (e.target.type === 'date' || e.target.type === 'time') { draft[e.target.type] = e.target.value || undefined; redraw(); input.focus({ preventScroll: true }); } });
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const r = resolved(S, key), title = r.title || draft.text.trim();
        if (!title) { input.focus(); return; }
        const L = ctx.life(), full = draft.key && r.date && L.tasks.filter((t) => t.key && !t.doneAt && t.date === r.date).length >= 3;
        const t = { id: ctx.uid(), title: title[0].toUpperCase() + title.slice(1), goalId: draft.goalId, date: r.date, key: draft.key && !full, doneAt: null, createdAt: Date.now() };
        if (r.time) t.time = r.time;
        L.tasks.push(t);
        Object.assign(draft, { text: '', date: undefined, time: undefined, key: false, goalId: null, plain: false });
        refocus = true;                                   // the next one is usually right behind
        ctx.haptic('tick');
        commit();
        if (full) ctx.toast('Three is the most, so it went under Also');
        else if (r.date !== (key > S.today ? key : S.today)) ctx.toast(r.date ? 'Added for ' + dayWord(S, r.date).replace(/^To/, 'to') + (r.time ? ', ' + r.time : '') : 'Kept under Later');
      });
      paintAdd(form);
    }

    function wireTasks(root, S, key) {
      const task = (row) => ctx.life().tasks.find((x) => x.id === row.dataset.task);
      $$('.pln-task', root).forEach((row) => {
        $('[data-tick]', row).addEventListener('click', () => {
          const t = task(row);
          if (!t || row.classList.contains('is-busy')) return;
          if (key < S.today) starKeep.sig = '';
          t.doneAt = t.doneAt ? null : key < S.today ? at(key).getTime() : Date.now();
          ctx.haptic(t.doneAt ? 'done' : 'tap');
          if (!t.doneAt || quiet()) return commit();
          // saved at once; the row strikes itself out first, then finds its place
          ctx.save();
          row.classList.add('is-done', 'just-done', 'is-busy');
          setTimeout(() => ctx.render(), 460);
        });
        $('[data-open]', row).addEventListener('click', () => { ctx.haptic('tap'); life.openTask(row.dataset.task); });
        const on = (s, fn) => { const b = $(s, row); if (b) b.addEventListener('click', () => { const t = task(row); if (t) fn(t); }); };
        on('[data-focus]', (t) => { ctx.haptic('tap'); ctx.focus.open({ taskId: t.id, goalId: t.goalId || null }); });
        on('[data-now]', (t) => { t.date = S.today; ctx.haptic('tick'); commit(); });
        on('[data-up]', (t) => {
          if (taskSets(S, key).top.filter((x) => !x.doneAt).length >= 3) { ctx.haptic('tap'); ctx.toast('Three is the most. Finish one first'); return; }
          t.key = true; if (t.date !== key) t.date = key; ctx.haptic('tick'); commit();
        });
      });
      const s = $('#plnSlotAdd', root);
      if (s) s.addEventListener('click', () => { draft.key = true; const i = $('#plnIn', root); $('#plnChips', root).innerHTML = chipsHTML(S, key); i.focus(); });
    }

    /* ---- what the day holds, by the clock ---- */
    function schedule(S, key) {
      const d = S.day(key) || {}, rows = [];
      calOn(key).forEach((i) => rows.push({ time: i.time || '', title: i.title, sub: [i.label, i.detail].filter(Boolean).join(' · '), kind: 'cal', big: /exam|payment|deadline/.test(i.kind || '') }));
      S.life.tasks.filter((t) => t.time && (t.date === key) ).forEach((t) => rows.push({ time: t.time, title: t.title, sub: 'Task', kind: 'task', id: t.id, done: !!t.doneAt }));
      if (rows.length && d.planned && !d.trained && key >= S.today) rows.push({ time: '', title: d.planned, sub: 'Workout, any time', kind: 'train' });
      return rows.sort((a, b) => (a.time || '00').localeCompare(b.time || '00'));
    }
    function scheduleHTML(S, key) {
      const rows = schedule(S, key), cal = ctx.calendar(), isToday = key === S.today;
      const soon = isToday ? cal.items.filter((i) => i && i.date > key && i.date <= plus(key, 21) && /exam|deadline|payment|assignment/.test(i.kind || '')).slice(0, 3) : [];
      if (!rows.length && !soon.length) return '';
      const now = new Date(), t = two(now.getHours()) + ':' + two(now.getMinutes());
      let lined = !isToday;
      const nowLine = '<div class="pln-now" aria-hidden="true"><span>' + t + '</span></div>';
      const html = rows.map((r) => {
        const pre = !lined && r.time && r.time > t ? (lined = true, nowLine) : '';
        const past = key < S.today || r.done || (isToday && r.time && r.time <= t);
        const inner = '<span class="pln-ev-t">' + (r.time || (r.kind === 'train' ? '' : 'All day')) + '</span><span class="pln-ev-m' + (r.big ? ' is-big' : '') + ' is-' + r.kind + '"></span><span class="pln-ev-b"><b>' + esc(r.title) + '</b>' + (r.sub ? '<i>' + esc(r.sub) + '</i>' : '') + '</span>';
        return pre + (r.kind === 'cal' ? '<div class="pln-ev' + (past ? ' is-past' : '') + '">' + inner + '</div>' : '<button class="pln-ev' + (past ? ' is-past' : '') + '" data-ev="' + (r.id ? esc(r.id) : 'train') + '">' + inner + I.right + '</button>');
      }).join('') + (!lined && rows.some((r) => r.time) ? nowLine : '');
      return '<section class="pln-sec" id="plnSched">' + (rows.length ? '<div class="pln-sh"><h3>Schedule</h3></div><div class="pln-line">' + html + '</div>' : '') +
        (soon.length ? '<div class="pln-sh' + (rows.length ? ' is-sub' : '') + '"><h3>Coming up</h3></div><div class="pln-line">' + soon.map((i) => { const n = eng().diffDays(key, i.date); return '<button class="pln-ev" data-day="' + i.date + '"><span class="pln-ev-t">' + (n === 1 ? '1 day' : n + ' days') + '</span><span class="pln-ev-m is-big"></span><span class="pln-ev-b"><b>' + esc(i.title) + '</b><i>' + long(i.date, { weekday: 'long', day: 'numeric', month: 'long' }) + '</i></span>' + I.right + '</button>'; }).join('') + '</div>' : '') + '</section>';
    }

    function pcHTML(S, key) {
      const cal = ctx.calendar();
      if (key !== S.today) return '';
      return (!cal.paired || !cal.items.length ? '<div class="card pln-slim" id="plnPair"><span><b>Calendar</b><i>' + (!cal.paired ? 'Classes and deadlines from your PC' : cal.at ? 'Nothing in the next three weeks' : 'Open B.E.L.A on the PC, same Wi-Fi') + '</i></span><button class="btn-mini">' + (cal.paired ? 'Refresh' : 'Pair') + '</button></div>' : '');
    }
    function briefHTML(b) {
      const txt = String(b.body || b.title || ''), longish = txt.split('\n').length > 5 || txt.length > 260;
      return '<section class="card pln-brief' + (b.read ? '' : ' is-new') + '" id="plnBrief"><div class="pln-bh"><b>Morning brief</b><i>' + esc(new Date(b.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })) + '</i></div>' +
        '<p class="' + (longish && !open.has('brief') ? 'is-cut' : '') + '">' + esc(txt).replace(/\n/g, '<br>') + '</p>' + (longish && !open.has('brief') ? '<button class="pln-link" data-more="brief">Read all of it</button>' : '') + '</section>';
    }
    function pastHTML(S, key) {
      const r = S.life.reflections[key], d = S.day(key) || {}, w = S.weights.find((x) => x.date === key), f = [];
      if (d.logged) f.push(['Food', num(d.kcal) + ' kcal, ' + num(d.protein) + ' g protein']);
      if (w) f.push(['Weight', num(w.value) + ' ' + S.unit]);
      const late = !r && eng().diffDays(key, S.today) <= 2 && ctx.flows && ctx.flows.openReflect;
      return '<section class="pln-sec" id="plnPast">' + (r && r.line ? '<blockquote class="pln-quote">' + esc(r.line) + '</blockquote>' : '') +
        '<div class="pln-list">' + f.map(([a, b]) => '<div class="pln-fact"><span>' + a + '</span><b>' + esc(b) + '</b></div>').join('') +
        '<button class="pln-fold" id="plnFull"><b>The whole day</b>' + I.right + '</button>' + (late ? '<button class="pln-fold" id="plnLate"><b>Write a line about it</b>' + I.right + '</button>' : '') + '</div></section>';
    }

    function renderDay(root, body, S, key) {
      const isToday = key === S.today, past = key < S.today, list = tiles(S, key);
      const due = isToday && ctx.flows && ctx.flows.dueCard ? (() => { try { return ctx.flows.dueCard(); } catch (e) { return null; } })() : null;
      const dueTop = due && (S.hour >= 17 || dow(key) === 0);
      const dueHTML = due ? '<div class="pln-sec pln-due">' + due.html + '</div>' : '';
      const brief = isToday ? ctx.brief() : null;
      body.innerHTML = stripHTML(S, key) + '<div id="plnDay">' + (dueTop ? dueHTML : '') + tilesHTML(S, key, list) + (ctx.week ? ctx.week.dayHTML(S, key) + (isToday ? ctx.week.cardHTML(S) : '') : '') + tasksHTML(S, key) + scheduleHTML(S, key) + (dueTop ? '' : dueHTML) +
        (past ? pastHTML(S, key) : '') + (isToday ? '<section class="pln-sec pln-pc">' + (brief ? briefHTML(brief) : '') + pcHTML(S, key) + '<div id="plnFeed"></div></section>' : '') + '</div>';
      if (due) due.wire(body);
      const on = (s, fn) => { const el = $(s, root); if (el) el.addEventListener('click', fn); };

      if (ctx.week) ctx.week.wireCard(body, S);
      wireStrip(root, S, key);
      wireTiles(body, S, key, list);
      wireTasks(body, S, key);
      wireAdd(body, S, key);
      on('#plnToday', () => pick(S.today));
      on('#hbAll', () => { ctx.haptic('tap'); ctx.habitPage(); });
      on('#plnNewHabit', () => { ctx.haptic('tap'); ctx.habitNew(); });
      on('#plnFirst', () => { ctx.haptic('tap'); ctx.habitNew(); });
      on('#plnMoreTiles', () => { open.add('tiles'); ctx.render(); });
      on('#plnPair button', () => { ctx.haptic('tap'); if (ctx.calendar().paired) ctx.refreshCalendar(); else ctx.pairCalendar(); });
      on('#plnFull', () => ctx.openDay(key));
      on('#plnLate', () => ctx.flows.openReflect(key));
      $$('[data-more]', body).forEach((b) => b.addEventListener('click', () => { ctx.haptic('tap'); open.add(b.dataset.more); ctx.render(); }));
      $$('[data-fold]', body).forEach((b) => b.addEventListener('click', () => { ctx.haptic('tap'); const k = b.dataset.fold; if (!open.delete(k)) open.add(k); ctx.render(); }));
      $$('[data-ev]', body).forEach((b) => b.addEventListener('click', () => { ctx.haptic('tap'); if (b.dataset.ev === 'train') planSheet(S, key); else life.openTask(b.dataset.ev); }));
      $$('[data-day]', body).forEach((b) => b.addEventListener('click', () => pick(b.dataset.day)));
      if (isToday) feed(body, brief);

      // what changed since he last looked at this day: the range answers it
      const it = score(S, key).items, full = it.total > 0 && it.done === it.total;
      if (before && before.key === key && it.done > before.done && scene && scene.pulse) {
        const x = (Number(key.slice(8)) - 0.5) / 31;
        try { scene.pulse('done', x); if (full && !before.full) { scene.pulse('full', x); ctx.haptic('done'); } } catch (e) { console.error(e); }
      }
      before = { key, done: it.done, full };
    }

    function feed(body, brief) {
      const box = $('#plnFeed', body);
      ctx.feedInto(box, brief ? brief.id : null);
      if ($('.td-slim', box)) { box.classList.add('card', 'pln-slimbox'); return; }
      box.insertAdjacentHTML('afterbegin', '<div class="pln-sh is-sub"><h3>From the PC</h3></div>');
      const items = $$('.bela-item', box);
      if (items.length > 4 && !open.has('feed')) {
        let seen = 0;
        $$('.bela-item, .bela-day', box).forEach((el) => { if (el.classList.contains('bela-item')) seen++; if (seen > 3 || (seen === 3 && el.classList.contains('bela-day'))) el.hidden = true; });
        box.insertAdjacentHTML('beforeend', '<button class="pln-more" id="plnMoreFeed">Show all ' + items.length + '</button>');
        $('#plnMoreFeed', box).addEventListener('click', () => { open.add('feed'); ctx.render(); });
      }
    }

    /* ---- hands ---- */
    function hold(el, fn) {
      let t = null, x = 0, y = 0, fired = false;
      const stop = () => { clearTimeout(t); t = null; };
      const fire = () => { stop(); if (fired) return; fired = true; swallow = Date.now(); ctx.haptic('tick'); fn(); };
      el.addEventListener('pointerdown', (e) => { x = e.clientX; y = e.clientY; fired = false; stop(); t = setTimeout(fire, 480); });
      el.addEventListener('pointermove', (e) => { if (Math.hypot(e.clientX - x, e.clientY - y) > 9) stop(); });
      ['pointerup', 'pointercancel', 'pointerleave'].forEach((n) => el.addEventListener(n, () => { stop(); if (fired) swallow = Date.now(); }));
      el.addEventListener('touchend', (e) => { if (fired) e.preventDefault(); });      // the lift must not land on the sheet
      el.addEventListener('contextmenu', (e) => { e.preventDefault(); fire(); });
    }
    function swipe(el, fn, still) {
      let x = 0, y = 0, live = false;
      // `data-swipe-own` on the element keeps the app's own tab swipe out of it
      el.addEventListener('touchstart', (e) => { x = e.touches[0].clientX; y = e.touches[0].clientY; live = e.touches.length === 1; }, { passive: true });
      el.addEventListener('touchmove', (e) => {
        if (!live) return;
        const dx = e.touches[0].clientX - x, dy = e.touches[0].clientY - y;
        if (Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx)) { live = false; if (!still) el.style.transform = ''; return; }
        if (!still && !quiet() && Math.abs(dx) > 6) el.style.transform = 'translateX(' + dx * 0.35 + 'px)';
      }, { passive: true });
      el.addEventListener('touchend', (e) => {
        if (!still) el.style.transform = '';
        const dx = e.changedTouches[0].clientX - x;
        if (live && Math.abs(dx) > 44) { swallow = Date.now(); fn(dx < 0 ? 1 : -1); }
        live = false;
      });
    }
    const swallowed = () => Date.now() - swallow < 500;

    function wireStrip(root, S, key) {
      const w = $('#plnWeek', root);
      w.addEventListener('click', (e) => { const b = e.target.closest('[data-key]'); if (b && !swallowed() && b.dataset.key !== key) pick(b.dataset.key); });
      swipe(w, (n) => pick(plus(key, n * 7)));
      if (lastWeek && lastWeek !== plus(key, -dow(key))) w.classList.add(lastWeek < key ? 'from-l' : 'from-r');
      lastWeek = plus(key, -dow(key));
    }
    let lastWeek = null, lit = { key: '', lv: {} };
    function wireTiles(body, S, key, list) {
      const was = lit.key === key ? lit.lv : null, now = {};
      $$('.pln-tile', body).forEach((el) => {
        const id = el.dataset.tile || (el.dataset.lead ? 'train' : null), fill = $('.pln-lit', el), bar = $('.pln-lv', el);
        if (!id || !fill) return;
        const to = Number(fill.dataset.lv), from = was && was[id] !== undefined ? was[id] : to;
        now[id] = to;
        const put = (v) => { fill.style.transform = 'scaleY(' + v + ')'; bar.style.transform = 'scaleX(' + v + ')'; };
        put(from);
        if (from !== to) { void fill.offsetHeight; requestAnimationFrame(() => put(to)); if (to >= 1) el.classList.add('just-on'); }
      });
      lit = { key, lv: now };
      $$('[data-tile]', body).forEach((el) => {
        const t = list.find((x) => x.id === el.dataset.tile);
        el.addEventListener('click', () => {
          if (swallowed()) return;
          if (key > S.today) { ctx.haptic('tap'); if (t.kind === 'habit') ctx.habitDetail(t.ref); return; }
          if (key < S.today && (t.kind === 'protein' || t.source)) { ctx.haptic('tap'); ctx.openDay(key); return; }
          if (t.kind === 'protein') { ctx.haptic('tap'); ctx.go('protein'); return; }
          if (key < S.today) starKeep.sig = '';            // a past day changed: count the stars again
          ctx.habitTap(t.ref, key);
        });
        if (t.kind === 'habit') hold(el, () => ctx.habitDetail(t.ref));
      });
      const lead = $('[data-lead]', body), kind = lead.dataset.lead, done = lead.classList.contains('is-done');
      const change = () => { ctx.haptic('tap'); if (key < S.today) ctx.openDay(key); else if (done) ctx.go('workout'); else planSheet(S, key); };
      $('#plnPlan', lead).addEventListener('click', change);
      const c = $('#plnChange', lead), s = $('#plnStart', lead);
      if (c) c.addEventListener('click', change);
      if (s) s.addEventListener('click', () => { const t = list.find((x) => x.kind === kind); ctx.go('train', t && t.ref); });
    }
    function planSheet(S, key) {
      const d = S.day(key) || {}, cur = d.rest ? 'rest' : d.plannedId || '';
      const row = (v, name) => '<button class="pln-opt' + (v === cur ? ' is-on' : '') + '" data-plan="' + esc(v) + '"><b>' + esc(name) + '</b><span>' + (v === cur ? I.check : '') + '</span></button>';
      ctx.openSheet(key === S.today ? 'Train today' : long(key, { weekday: 'long', day: 'numeric', month: 'long' }), '<div class="pln-opts">' + ctx.routines().map((r) => row(r.id, r.name)).join('') + row('rest', 'Rest day') + row('', 'Nothing planned') + '</div><p class="sheet-note pln-note">Changes this day only. Your weekly plan stays as it is.</p>', (b) => {
        $$('[data-plan]', b).forEach((x) => x.addEventListener('click', () => { ctx.closeSheet(); if (x.dataset.plan !== cur) ctx.planDay(key, x.dataset.plan || null); }));
      });
    }

    /* ---------------- Month ---------------- */
    function monthHead(S) {
      const m = monthKey(S), now = S.today.slice(0, 7), won = m > now ? 0 : monthDays(S, m + '-01').filter((d) => d.won).length;
      const line = m > now ? 'Still ahead' : won ? many(won, 'good day') + (m === now ? ' so far' : '') : m === now ? 'Tap a day to open it' : 'Nothing written down';
      return headHTML(long(m + '-01', { month: 'long' }), m.slice(0, 4), line,
        '<button class="icon-btn" id="plnPrev" aria-label="Previous month">' + I.left + '</button><button class="icon-btn" id="plnNext" aria-label="Next month">' + I.right + '</button>');
    }
    const shiftMonth = (m, n) => { const d = at(m + '-01'); d.setMonth(d.getMonth() + n); return keyOf(d).slice(0, 7); };
    function turnMonth(n) { ctx.haptic('tap'); slide = n > 0 ? 'l' : 'r'; month = shiftMonth(monthKey(S0()), n); ctx.render(); }
    function renderMonth(root, body, S) {
      const m = monthKey(S), days = monthDays(S, m + '-01'), first = dow(m + '-01'), cal = ctx.calendar().items;
      const flags = new Set(ctx.week ? ctx.week.flags(S).map((f) => f.key) : []);
      const cell = (d) => {
        const p = d.future || d.key === S.today ? S.day(d.key) || {} : {}, n = calOn(d.key).length, t = openOn(S, d.key).length;
        const plan = d.future && p.planned ? p.planned.split(/\s+/)[0].slice(0, 5) : '';
        const says = [d.value !== null ? Math.round(d.value * 100) + '% of the day' : '', plan ? p.planned : '', n ? n + ' in the calendar' : '', t ? many(t, 'open task') : '', flags.has(d.key) ? 'milestone' : ''].filter(Boolean).join(', ');
        return '<button class="pln-cell' + (d.key === S.today ? ' is-today' : '') + (d.future ? ' is-future' : '') + (d.won ? ' is-won' : '') + (d.key === sel ? ' is-on' : '') + '" data-day="' + d.key + '" aria-label="' + long(d.key, { weekday: 'long', day: 'numeric', month: 'long' }) + (says ? ': ' + says : '') + '">' +
          '<b>' + Number(d.key.slice(8)) + '</b>' + (d.future ? '<i>' + esc(plan) + '</i>' : peak(d.value, d.won)) +
          '<span class="pln-dots">' + (n ? '<u></u>' : '') + (t ? '<u class="is-task"></u>' : '') + '</span>' + (flags.has(d.key) ? '<svg class="pln-flag" viewBox="0 0 10 12" aria-hidden="true"><path d="M2 11.500V1"/><path class="f" d="M2 1l6.500 2.500L2 6Z"/></svg>' : '') + '</button>';
      };
      const past = days.filter((d) => !d.future), sessions = past.filter((d) => (S.day(d.key) || {}).trained).length, wrote = past.filter((d) => d.value), protein = past.filter((d) => (S.day(d.key) || {}).proteinOk).length;
      const best = wrote.slice().sort((a, b) => b.value - a.value)[0];
      const ahead = cal.filter((i) => i && i.date.slice(0, 7) === m && i.date >= S.today).map((i) => ({ date: i.date, time: i.time || '', title: i.title, cal: true, big: /exam|payment|deadline/.test(i.kind || '') }))
        .concat(S.life.tasks.filter((t) => !t.doneAt && t.date && t.date.slice(0, 7) === m && t.date >= S.today).map((t) => ({ date: t.date, time: t.time || '', title: t.title })))
        .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
      const cut = ahead.length > 6 && !open.has('ahead'), shown = cut ? ahead.slice(0, 5) : ahead;
      const anyCal = days.some((d) => calOn(d.key).length), anyTask = days.some((d) => openOn(S, d.key).length);
      body.innerHTML = '<div class="pln-grid" id="plnGrid" data-swipe-own><div class="pln-dow">' + [...'MTWTFSS'].map((x) => '<span>' + x + '</span>').join('') + '</div><div class="pln-cells">' + '<span></span>'.repeat(first) + days.map(cell).join('') + '</div></div>' +
        (anyCal || anyTask ? '<p class="pln-key">' + (anyCal ? '<span><u></u>Calendar</span>' : '') + (anyTask ? '<span><u class="is-task"></u>Open task</span>' : '') + '</p>' : '') +
        (sessions || best ? '<div class="pln-figs"><div><b>' + sessions + '</b><span>' + (sessions === 1 ? 'session' : 'sessions') + '</span></div><div><b>' + protein + '</b><span>protein days</span></div>' + (best ? '<button data-day="' + best.key + '"><b>' + long(best.key, { weekday: 'short' }) + ' ' + Number(best.key.slice(8)) + '</b><span>best day</span></button>' : '') + '</div>' : '') +
        (ahead.length ? '<section class="pln-sec"><div class="pln-sh"><h3>Ahead</h3></div><div class="pln-line">' + shown.map((i) => '<button class="pln-ev" data-day="' + i.date + '"><span class="pln-ev-t">' + (i.date === S.today ? 'Today' : long(i.date, { weekday: 'short', day: 'numeric' })) + '</span><span class="pln-ev-m ' + (i.big ? 'is-big' : i.cal ? '' : 'is-task') + '"></span><span class="pln-ev-b"><b>' + esc(i.title) + '</b>' + (i.time ? '<i>' + i.time + '</i>' : '') + '</span>' + I.right + '</button>').join('') + (cut ? '<button class="pln-more" data-more="ahead">Show all ' + ahead.length + '</button>' : '') + '</div></section>' : '');
      $('#plnPrev', root).addEventListener('click', () => turnMonth(-1));
      $('#plnNext', root).addEventListener('click', () => turnMonth(1));
      swipe($('#plnGrid', body), turnMonth);
      $$('[data-day]', body).forEach((b) => b.addEventListener('click', () => { if (!swallowed()) { pick(b.dataset.day); window.scrollTo(0, 0); } }));
      $$('[data-more]', body).forEach((b) => b.addEventListener('click', () => { open.add(b.dataset.more); ctx.render(); }));
    }

    return { render, show };
  }

  window.BelaPlanner = { create, parse };
})();
