/* The Planner's week and its milestones (18.1): the challenge card, the list of
   milestones with their flags for the range, and the weekly recap with its
   picture. The thinking is js/life-marks.js; this only draws and listens. */
(function () {
  'use strict';

  const svg = (p) => '<svg viewBox="0 0 24 24" aria-hidden="true">' + p + '</svg>';
  const I = {
    lift: svg('<path d="M8 12h8M8 8v8M5 9.500v5M2.800 11v2M16 8v8M19 9.500v5M21.200 11v2"/>'),
    train: svg('<path d="M4 19 10 7l4 7 2-3.200L20.500 19Z"/>'),
    food: svg('<path d="M12 4c3.300 0 5.800 5.200 5.800 9.300A5.800 5.800 0 0 1 12 19.500a5.800 5.800 0 0 1-5.800-6.200C6.200 9.200 8.700 4 12 4Z"/>'),
    habit: svg('<circle cx="12" cy="12" r="8"/><path d="m8.500 12.300 2.500 2.500 4.700-5.300"/>'),
    goal: svg('<path d="M6 21V4M6 5h12l-3 4 3 4H6"/>'),
    weight: svg('<rect x="4" y="4.500" width="16" height="15" rx="4"/><path d="M8.500 10a4.600 4.600 0 0 1 7 0M12 10.500l1.200-2.300"/>'),
    focus: svg('<circle cx="12" cy="12.500" r="7.500"/><path d="M12 8.500v4l2.600 1.800"/>'),
    week: svg('<path d="M4.500 6.500h15v13h-15ZM4.500 10.500h15M8.500 4v3.500M15.500 4v3.500"/>'),
    right: svg('<path d="m9.500 6 6 6-6 6"/>'),
    tick: svg('<path d="M5 12.600 10 17.600 19 6.800"/>'),
    share: svg('<path d="M12 15V3.500M7.500 8 12 3.500 16.500 8M5 12.500V19a1.500 1.500 0 0 0 1.500 1.500h11A1.500 1.500 0 0 0 19 19v-6.500"/>'),
  };
  const DAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

  function create(ctx) {
    const { $, $$, esc } = ctx;
    const M = window.BelaLifeMarks, E = () => ctx.engine;
    const at = (key) => new Date(key + 'T12:00:00');
    const date = (key, o) => at(key).toLocaleDateString('en-GB', o || { day: 'numeric', month: 'long' });
    const many = (n, one) => n + ' ' + one + (n === 1 ? '' : 's');
    const say = (n) => (Math.round(n * 10) / 10).toLocaleString('en-US');
    const box = () => { const l = ctx.life(); return l.challenges || (l.challenges = {}); };

    /* ---------------- milestones ---------------- */
    let memo = null;
    function marks(S, fresh) {
      if (memo && memo.S === S && (!fresh || memo.fresh)) return memo.got;
      const got = M.milestones(S, { keep: !fresh });
      memo = { S, fresh: !!fresh, got };
      return got;
    }
    const flags = (S) => marks(S).all.map((m) => ({ key: m.date, goal: m.kind === 'goal' }));
    const row = (m, sub) => '<button class="pw-mark' + (m.kind === 'goal' ? ' is-goal' : '') + '" data-mark="' + m.date + '"><span class="pw-ico">' + (I[m.kind] || I.goal) + '</span><span class="pw-t"><b>' + esc(m.title) + '</b>' + (sub ? '<i>' + esc(sub) + '</i>' : '') + '</span>';
    let all = false;
    function listHTML(S, year) {
      const got = marks(S, true), mine = got.all.filter((m) => m.date.slice(0, 4) === String(year)).reverse(), now = String(year) === S.today.slice(0, 4);
      if (!mine.length && !(now && got.next.length)) return '';
      const cut = mine.length > 6 && !all, shown = cut ? mine.slice(0, 5) : mine;
      return '<h3 class="pg-h" id="pwMarks">Milestones' + (mine.length ? ' <small>' + mine.length + '</small>' : '') + '</h3>' +
        (mine.length ? '<div class="pw-list">' + shown.map((m) => row(m, m.sub) + '<em>' + date(m.date, { day: 'numeric', month: 'short' }) + '</em></button>').join('') +
          (cut ? '<button class="pg-quiet" id="pwAll">Show all ' + mine.length + '</button>' : '') + '</div>'
          : '<p class="pg-lead">The first one is on its way.</p>') +
        (now && got.next.length ? '<h3 class="pg-h">Coming up</h3><div class="pw-next">' + got.next.map((n) => '<div class="pw-near"><p><b>' + esc(n.title) + '</b><i>' + esc(n.text) + '</i></p><span class="pg-bar"><span style="width:' + Math.round(Math.max(0, Math.min(1, n.pct)) * 100) + '%"></span></span></div>').join('') + '</div>' : '');
    }
    function wireList(root, go) {
      const a = $('#pwAll', root);
      if (a) a.addEventListener('click', () => { all = true; ctx.haptic('tap'); ctx.render(); });
      $$('[data-mark]', root).forEach((b) => b.addEventListener('click', () => { ctx.haptic('tap'); go(b.dataset.mark); }));
    }
    // Profile: the two latest and the one that is closest, the rest is in the Year
    function shortHTML() {
      const S = ctx.snapshot(), got = marks(S, true), last = got.all.slice(-2).reverse(), n = got.next.slice().sort((a, b) => b.pct - a.pct)[0];
      if (!last.length && !n) return '';
      return '<section class="card pw-short"><button class="bt-head" id="pwAllMarks"><b>Milestones' + (got.all.length ? ' <small>' + got.all.length + '</small>' : '') + '</b><em>See all</em>' + I.right + '</button>' +
        last.map((m) => '<div class="pw-mark' + (m.kind === 'goal' ? ' is-goal' : '') + '"><span class="pw-ico">' + (I[m.kind] || I.goal) + '</span><span class="pw-t"><b>' + esc(m.title) + '</b>' + (m.sub ? '<i>' + esc(m.sub) + '</i>' : '') + '</span><em>' + date(m.date, { day: 'numeric', month: 'short' }) + '</em></div>').join('') +
        (n ? '<div class="pw-near"><p><b>Next: ' + esc(n.title) + '</b><i>' + esc(n.text) + '</i></p><span class="pg-bar"><span style="width:' + Math.round(Math.max(0, Math.min(1, n.pct)) * 100) + '%"></span></span></div>' : '') + '</section>';
    }
    // a day that holds a milestone says so
    function dayHTML(S, key) {
      const mine = marks(S).all.filter((m) => m.date === key);
      return mine.length ? '<section class="pln-sec pw-day" id="plnMarks">' + mine.map((m) => '<div class="pw-mark' + (m.kind === 'goal' ? ' is-goal' : '') + '"><span class="pw-ico">' + (I[m.kind] || I.goal) + '</span><span class="pw-t"><b>' + esc(m.title) + '</b>' + (m.sub ? '<i>' + esc(m.sub) + '</i>' : '') + '</span></div>').join('') + '</section>' : '';
    }
    // what the session just saved brought with it
    function afterWorkout(w) {
      const S = ctx.snapshot(), key = ctx.dateKey(new Date(w.startedAt)), names = new Set(w.exercises.map((x) => x.exerciseId));
      const mine = marks(S, true).all.filter((m) => m.date === key && (m.kind === 'train' || (m.kind === 'lift' && names.has(m.id.split(':')[1]))));
      const c = current(S), p = c && M.progress(S, E().mondayOf(S.today), c);
      const line = c && (c.kind === 'workouts' || c.kind === 'muscle') && key >= E().mondayOf(S.today)
        ? '<div class="asc-afterbox"><div class="asc-after' + (p.done ? ' is-reached' : '') + '"><span>' + esc(c.title) + '</span><b>' + (p.done ? 'Done' : say(p.have) + ' of ' + p.target) + '</b></div></div>' : '';
      return (mine.length ? '<div class="pw-new"><div class="micro">' + (mine.length === 1 ? 'Milestone' : 'Milestones') + '</div>' + mine.map((m) => '<div class="pw-mark"><span class="pw-ico">' + I[m.kind] + '</span><span class="pw-t"><b>' + esc(m.title) + '</b>' + (m.sub ? '<i>' + esc(m.sub) + '</i>' : '') + '</span></div>').join('') + '</div>' : '') + line;
    }
    /* Workouts or a habit about to be deleted for good: what they earned stays. */
    function keep(test) {
      const l = ctx.life(), have = new Set((l.kept || []).map((m) => m.id));
      l.kept = (l.kept || []).concat(M.milestones(ctx.snapshot()).all.filter((m) => test(m) && !have.has(m.id)));
      memo = null;
    }

    /* ---------------- the challenge ---------------- */
    let turn = 0;
    const current = (S) => { const c = box()[E().mondayOf(S.today)]; return c && !c.skip ? c : null; };
    const dots = (p) => '<span class="pw-dots" aria-hidden="true">' + p.days.map((d, i) => '<i class="' + (d.on ? 'is-on' : '') + (d.today ? ' is-today' : '') + (d.future ? ' is-next' : '') + '"><u></u>' + DAYS[i] + '</i>').join('') + '</span>';
    const unit = (c) => (c.kind === 'muscle' ? ' sets' : '');
    function cardHTML(S) {
      const mon = E().mondayOf(S.today), c = box()[mon];
      if (c && c.skip) return '';
      if (c) {
        const p = M.progress(S, mon, c);
        const far = !p.done && c.kind !== 'muscle' && p.have + p.left < p.target;
        return '<section class="pln-sec"><button class="card pw-card' + (p.done ? ' is-done' : '') + '" id="pwCard"><span class="pw-top"><small class="micro">This week</small><em>' + (p.done ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.600 10 17.600 19 6.800"/></svg>Done' : say(p.have) + ' of ' + p.target + unit(c)) + '</em></span><b>' + esc(c.title) + '</b>' + dots(p) +
          (far ? '<i class="pw-note">Every one still counts. A new one comes on Monday.</i>' : '') + '</button></section>';
      }
      const list = M.offers(S, mon);
      if (!list.length) return '';
      const o = list[turn % list.length];
      return '<section class="pln-sec"><div class="card pw-card is-offer"><span class="pw-top"><small class="micro">A challenge for this week</small></span><b>' + esc(o.title) + '</b>' + (o.goal || o.why ? '<p>' + esc(((o.goal ? 'For ' + o.goal + '. ' : '') + o.why).trim()) + '</p>' : '') +
        '<div class="pw-acts"><button class="pw-take" id="pwTake">Take it</button>' + (list.length > 1 ? '<button id="pwSwap">Another</button>' : '') + '<button id="pwSkip">Skip</button></div></div></section>';
    }
    const store = (S, o) => { box()[E().mondayOf(S.today)] = { kind: o.kind, ref: o.ref, target: o.target, title: o.title, why: o.why, at: Date.now() }; };
    function wireCard(root, S) {
      const mon = E().mondayOf(S.today), on = (s, fn) => { const b = $(s, root); if (b) b.addEventListener('click', fn); };
      on('#pwTake', () => { const l = M.offers(S, mon), o = l[turn % l.length]; if (o) ctx.undoable('Yours until Sunday', () => store(S, o)); });
      on('#pwSwap', () => { ctx.haptic('tap'); turn++; ctx.render(); });
      on('#pwSkip', () => ctx.undoable('No challenge this week', () => { box()[mon] = { skip: true, at: Date.now() }; }));
      on('#pwCard', () => openCard(S));
    }
    function openCard(S) {
      const mon = E().mondayOf(S.today), c = box()[mon];
      if (!c) return;
      ctx.haptic('tap');
      const p = M.progress(S, mon, c), rest = p.done ? [] : M.offers(S, mon).filter((o) => o.kind !== c.kind || o.ref !== c.ref).slice(0, 4);
      ctx.openSheet('This week', '<div class="pw-sheet"><h2>' + esc(c.title) + '</h2><p class="pw-big' + (p.done ? ' is-done' : '') + '"><b>' + say(p.have) + '</b> of ' + p.target + unit(c) + '</p>' + dots(p) +
        '<p class="pw-why">' + (p.done ? 'Done on ' + date(p.doneOn, { weekday: 'long' }) + '. A new one comes on Monday.' : esc(c.why || '') + ' It counts from what you log, from Monday to Sunday.') + '</p>' +
        (rest.length ? '<div class="micro pw-or">Change it for</div>' + rest.map((o, i) => '<button class="pw-opt" data-opt="' + i + '"><b>' + esc(o.title) + '</b>' + I.right + '</button>').join('') : '') +
        (p.done ? '' : '<button class="pw-drop" id="pwDrop">Drop it this week</button>') + '</div>', (body) => {
        $$('[data-opt]', body).forEach((b) => b.addEventListener('click', () => { ctx.closeSheet(); ctx.undoable('Challenge changed', () => store(S, rest[Number(b.dataset.opt)])); }));
        const d = $('#pwDrop', body);
        if (d) d.addEventListener('click', () => { ctx.closeSheet(); ctx.undoable('No challenge this week', () => { box()[mon] = { skip: true, at: Date.now() }; }); });
      });
    }
    // the same challenge where it is worked on: Workouts and Nutrition
    function lineHTML(kinds) {
      const S = ctx.snapshot(), c = current(S);
      if (!c || !kinds.includes(c.kind)) return '';
      const p = M.progress(S, E().mondayOf(S.today), c);
      return '<button class="nx-goal pw-line" data-challenge><span>This week: <b>' + esc(c.title) + '</b></span><i>' + (p.done ? 'Done' : say(p.have) + ' of ' + p.target) + '</i></button>';
    }

    /* ---------------- the recap ----------------
       The week as a few pages, read from the log. The last page leads to
       planning the next one. */
    function week(S, monday) {
      const e = E(), keys = [0, 1, 2, 3, 4, 5, 6].map((i) => e.addDays(monday, i)), w = e.week(S, monday);
      const c = box()[monday], coach = ctx.coachFocus ? ctx.coachFocus() : null, over = keys[6] < S.today || (keys[6] === S.today && S.hour >= 17);
      return { monday, w, over, days: keys.map((k) => { const f = k > S.today, sc = f ? null : e.score(S, k); return { key: k, value: sc && sc.value !== null ? sc.value : 0, won: !!(sc && sc.won), future: f }; }),
        lift: M.bestLift(S, monday), marks: marks(S, true).all.filter((m) => m.date >= monday && m.date <= keys[6]),
        moves: ctx.flows && ctx.flows.movement ? ctx.flows.movement(S, monday).filter((g) => g.word && g.word !== 'No change') : [],
        challenge: c && !c.skip ? Object.assign({ c }, { p: M.progress(S, monday, c) }) : null,
        fix: coach && coach.title ? { title: coach.title, body: coach.body || '' } : w.suggestion ? { title: w.suggestion, body: '' } : null };
    }
    const span = (monday) => { const a = at(monday), b = at(E().addDays(monday, 6)); return a.getDate() + (a.getMonth() === b.getMonth() ? '' : ' ' + a.toLocaleDateString('en-GB', { month: 'long' })) + ' to ' + b.getDate() + ' ' + b.toLocaleDateString('en-GB', { month: 'long' }); };

    /* seven peaks, the way the range draws a day */
    function ridge(days, W, H, foot) {
      const step = W / 7, pts = [[0, foot]];
      days.forEach((d, i) => {
        const x = step * (i + 0.5), h = d.future ? 0 : (0.06 + 0.94 * d.value) * H, n = days[i + 1], hn = n && !n.future ? (0.06 + 0.94 * n.value) * H : 0;
        pts.push([x - step * 0.2, foot - h * 0.62], [x, foot - h]);
        pts.push([x + step * 0.24, foot - h * 0.5], [x + step * 0.5, foot - Math.min(h, hn || h) * 0.26]);
      });
      pts[pts.length - 1] = [W, foot];
      return pts;
    }
    const path = (pts) => pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('');
    function ridgeSVG(days) {
      const pts = ridge(days, 336, 92, 118), line = path(pts);
      return '<svg class="pw-ridge" viewBox="0 0 336 140" role="img" aria-label="' + days.filter((d) => d.won).length + ' good days"><defs><linearGradient id="pwFade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="currentColor" stop-opacity="0.26"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>' +
        '<path class="pw-fill" d="' + line + 'Z" fill="url(#pwFade)"/><path class="pw-crest" pathLength="1" d="' + line + '"/>' +
        days.map((d, i) => { const x = 48 * (i + 0.5); return (d.won ? '<circle class="pw-star" style="animation-delay:' + (500 + i * 90) + 'ms" cx="' + x + '" cy="' + (118 - (0.06 + 0.94 * d.value) * 92 - 9).toFixed(1) + '" r="1.900"/>' : '') + '<text x="' + x + '" y="136">' + DAYS[i] + '</text>'; }).join('') + '</svg>';
    }

    function openRecap(monday) {
      const S = ctx.snapshot(), e = E(), f = ctx.flows;
      monday = monday || (e.mondayOf(S.today) === S.today ? e.addDays(S.today, -7) : e.mondayOf(S.today));
      const r = week(S, monday), w = r.w, won = r.days.filter((d) => d.won).length, u = S.unit, passed = r.days.filter((d) => !d.future).length;
      const facts = [w.workouts ? [w.workouts, w.workouts === 1 ? 'workout' : 'workouts'] : null, w.proteinDays ? [w.proteinDays, (w.proteinDays === 1 ? 'day' : 'days') + ' with protein in'] : null,
        w.habitPct ? [w.habitPct + '%', 'of habits kept'] : null, w.tasksDone ? [w.tasksDone, (w.tasksDone === 1 ? 'task' : 'tasks') + ' finished'] : null].filter(Boolean);
      const pages = [() => ({
        q: won ? many(won, 'good day') : 'A quiet week', sub: span(monday) + (r.over ? '' : ', so far'),
        html: ridgeSVG(r.days) + (facts.length ? '<div class="flw-figs">' + facts.map((x) => '<div><b>' + x[0] + '</b><span>' + x[1] + '</span></div>').join('') + '</div>' : '<p class="flw-sub">Nothing was logged. Next week starts clean.</p>'),
      })];
      if (r.lift) pages.push(() => ({
        q: r.lift.name, sub: 'Best lift of the week, ' + date(r.lift.date, { weekday: 'long' }),
        html: '<div class="pw-lift"><b>' + say(r.lift.weight) + '<small>' + u + '</small></b><span>× ' + r.lift.reps + '</span></div><p class="pw-say' + (r.lift.record ? ' is-up' : '') + '">' + esc(r.lift.note) + '.</p>',
      }));
      if (r.moves.length || r.challenge) pages.push(() => ({
        q: r.moves.length ? 'What moved' : 'Your challenge',
        html: (r.moves.length ? '<div class="flw-facts flw-moves">' + r.moves.map((g) => '<div class="flw-fact' + g.cls + '"><span>' + esc(g.title) + (g.text ? '<small>' + esc(g.text) + '</small>' : '') + '</span><em>' + esc(g.word) + '</em></div>').join('') + '</div>' : '') +
          (r.challenge ? '<div class="pw-rc' + (r.challenge.p.done ? ' is-done' : '') + '"><div class="micro">Challenge</div><p><b>' + esc(r.challenge.c.title) + '</b><em>' + (r.challenge.p.done ? 'Done' : say(r.challenge.p.have) + ' of ' + r.challenge.p.target) + '</em></p>' + dots(r.challenge.p) + '</div>' : ''),
      }));
      if (r.marks.length) pages.push(() => ({
        q: r.marks.length === 1 ? 'A milestone' : many(r.marks.length, 'milestone'), sub: 'On your range for good.',
        html: '<div class="pw-list pw-rm">' + r.marks.slice(0, 6).map((m) => '<div class="pw-mark' + (m.kind === 'goal' ? ' is-goal' : '') + '"><span class="pw-ico">' + (I[m.kind] || I.goal) + '</span><span class="pw-t"><b>' + esc(m.title) + '</b>' + (m.sub ? '<i>' + esc(m.sub) + '</i>' : '') + '</span></div>').join('') + (r.marks.length > 6 ? '<p class="flw-hint">And ' + (r.marks.length - 6) + ' more in your year.</p>' : '') + '</div>',
      }));
      const close = () => {
        // the week counts as looked at; what he wrote about it before is left alone
        const l = ctx.life();
        if (r.over && !l.reviews[monday]) { l.reviews[monday] = { win: '', lesson: '', focus: '', at: Date.now() }; ctx.save(); }
        ctx.closeSheet(); ctx.render();
      };
      pages.push(() => ({
        q: r.fix ? 'One thing to change' : 'Keep it as it is',
        html: (r.fix ? '<div class="pw-fix"><b>' + esc(r.fix.title) + '</b>' + (r.fix.body ? '<p>' + esc(r.fix.body) + '</p>' : '') + '</div>' : '<p class="flw-sub">Nothing stands out. The week is working.</p>') +
          '<button type="button" class="pw-share" id="pwShare">' + I.share + 'Share the week as a picture</button>',
        next: 'Plan next week', alt: 'Done',
        wire(root) { $('#pwShare', root).addEventListener('click', () => { picture(S, r).then((cv) => ctx.shareCanvas(cv, 'bela-week-' + monday + '.png', 'My week')).catch(() => ctx.toast('Could not draw the picture')); }); },
        onNext: () => f.openReview(monday, true), onAlt: close,
      }));
      f.stage('Weekly recap', pages, { swipe: true });
    }

    /* 1080 × 1350, the shape a feed shows whole */
    async function picture(S, r) {
      await (document.fonts && document.fonts.ready);
      const W = 1080, H = 1350, pad = 84, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
      const g = cv.getContext('2d'), font = (w, px) => w + ' ' + px + 'px Inter, system-ui, sans-serif', ink = (a) => 'rgba(255,255,255,' + a + ')';
      const text = (t, x, y, w, px, a, right) => { g.font = font(w, px); g.fillStyle = typeof a === 'string' ? a : ink(a); g.textAlign = right ? 'right' : 'left'; g.fillText(t, x, y); const n = g.measureText(t).width; g.textAlign = 'left'; return n; };
      const fit = (t, max, w, px) => { g.font = font(w, px); if (g.measureText(t).width <= max) return t; while (t.length > 2 && g.measureText(t + '…').width > max) t = t.slice(0, -1); return t.trim() + '…'; };
      g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
      text('B.E.L.A', pad, 118, 700, 30, 1); text(span(r.monday), W - pad, 118, 500, 28, 0.55, true);
      const won = r.days.filter((d) => d.won).length, big = text(String(won), pad - 6, 330, 700, 190, 1);
      text('good ' + (won === 1 ? 'day' : 'days'), pad + big + 14, 330, 600, 52, 0.62);
      // the range
      const foot = 760, pts = ridge(r.days, W, 300, foot);
      g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath();
      const f = g.createLinearGradient(0, foot - 300, 0, foot); f.addColorStop(0, ink(0.3)); f.addColorStop(1, ink(0)); g.fillStyle = f; g.fill();
      g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.strokeStyle = ink(0.95); g.lineWidth = 4; g.lineJoin = 'round'; g.stroke();
      r.days.forEach((d, i) => { const x = W / 7 * (i + 0.5); if (d.won) { g.beginPath(); g.arc(x, foot - (0.06 + 0.94 * d.value) * 300 - 30, 6, 0, 7); g.fillStyle = '#fff'; g.fill(); } g.textAlign = 'center'; g.font = font(600, 24); g.fillStyle = ink(0.45); g.fillText(DAYS[i], x, foot + 48); });
      const rows = [];
      if (r.lift) rows.push([r.lift.name, say(r.lift.weight) + ' ' + S.unit + ' × ' + r.lift.reps, false]);
      if (r.w.workouts) rows.push(['Workouts', String(r.w.workouts), false]);
      if (r.w.proteinDays) rows.push(['Protein in', many(r.w.proteinDays, 'day'), false]);
      if (r.challenge && r.challenge.p.done) rows.push([r.challenge.c.title, 'Done', true]);
      r.marks.slice(-2).forEach((m) => rows.push([m.title, 'Milestone', m.kind === 'goal']));
      r.moves.slice(0, 1).forEach((m) => rows.push([m.title, m.word, m.word === 'Reached']));
      let y = 900;
      rows.slice(0, 6).forEach((x) => {
        const v = fit(x[1], 380, 650, 36), n = text(v, W - pad, y, 650, 36, x[2] ? '#86efac' : 1, true);
        text(fit(x[0], W - pad * 2 - n - 40, 500, 36), pad, y, 500, 36, 0.68);
        g.fillStyle = ink(0.1); g.fillRect(pad, y + 26, W - pad * 2, 2); y += 74;
      });
      return cv;
    }

    return { flags, listHTML, shortHTML, wireList, dayHTML, afterWorkout, keep, cardHTML, wireCard, openCard: () => openCard(ctx.snapshot()), lineHTML, openRecap, week, picture };
  }

  window.BelaPlannerWeek = { create };
})();
