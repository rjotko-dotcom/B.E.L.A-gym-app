/* You vs you (18.2): the last four weeks next to an earlier four of his own.
   `compare` is pure (the Planner's snapshot in, rows out); `create` draws it.
   Both windows are the same length and the same weekdays, a figure is left out
   when the earlier window has too little to be fair, and being behind is said
   as plainly as being ahead. */
(function (root) {
  'use strict';
  const list = (x) => (Array.isArray(x) ? x : []);
  const r1 = (n) => Math.round(n * 10) / 10;

  /* What there is to compare with. `span` is four weeks once the log is eight
     weeks long; before that, half of it in whole weeks (two at least). */
  function bases(S, E) {
    if (!S.begun) return { list: [], wait: 28 };
    const age = E.diffDays(S.begun, S.today) + 1;
    if (age < 29) return { list: [], wait: 29 - age };
    const span = Math.min(28, Math.floor((age - 1) / 14) * 7), out = [{ id: 'before', back: span, span }];
    if (age >= 91 + 28) out.push({ id: 'quarter', back: 91, span: 28 });
    if (age >= 364 + 28) out.push({ id: 'year', back: 364, span: 28 });
    // the first four weeks he logged, once they are not one of the others
    if (age >= 28 * 3 && ![91, 364].some((b) => Math.abs(age - 29 - b) < 28)) out.push({ id: 'start', back: age - 29, span: 28 });
    return { list: out, wait: 0 };
  }

  function compare(S, E, id) {
    const all = bases(S, E), base = all.list.find((b) => b.id === id) || all.list[0];
    if (!base) return { base: null, bases: [], wait: all.wait, rows: [], lifts: [], up: 0, of: 0 };
    const log = S.liftLog(), sessions = list(S.sessions());
    // today counts once it holds something: a morning is not a missed day
    const trained = sessions.length > 0 && sessions[sessions.length - 1].date === S.today, late = S.hour >= 20;
    const win = (end) => ({ now: [E.addDays(end, 1 - base.span), end], was: [E.addDays(end, 1 - base.span - base.back), E.addDays(end, -base.back)] });
    const yesterday = E.addDays(S.today, -1), W = win(trained || late ? S.today : yesterday), D = win(late ? S.today : yesterday);
    const inside = (k, w) => k >= w[0] && k <= w[1];
    const keys = (w) => { const out = []; for (let k = w[0]; k && k <= w[1]; k = E.addDays(k, 1)) out.push(k); return out; };
    const rows = [];
    const add = (o) => {
      const diff = o.now - o.was, tol = o.tol || 0;
      rows.push(Object.assign({ diff, state: o.aim === 0 ? 'none' : Math.abs(diff) <= tol ? 'same' : diff * (o.aim || 1) > 0 ? 'up' : 'down' }, o));
    };

    /* strength: lifts done in both windows, his most trained first */
    const lifts = Object.keys(log).map((key) => {
      const x = log[key], best = (w) => list(x.sessions).filter((s) => inside(s.date, w)).reduce((a, s) => (!a || s.e1rm > a.e1rm ? s : a), null);
      const now = best(W.now), was = best(W.was);
      if (!now || !was) return null;
      const pct = r1((now.e1rm / was.e1rm - 1) * 100);
      return { id: key, name: x.name, n: x.sessions.length, now, was, pct, state: Math.abs(pct) < 0.5 ? 'same' : pct > 0 ? 'up' : 'down' };
    }).filter(Boolean).sort((a, b) => b.n - a.n).slice(0, 8);
    if (lifts.length) {
      const top = lifts.slice(0, 5), pct = r1(top.reduce((n, l) => n + l.pct, 0) / top.length);
      add({ id: 'strength', name: 'Strength', was: 100, now: 100 + pct, tol: 0.5, pct, sub: top.length === 1 ? top[0].name : 'your ' + top.length + ' main lifts' });
    }

    // training that began halfway through the earlier window would make now look better than it is
    if (sessions.length && sessions[0].date <= E.addDays(W.was[0], 6)) {
      const days = (w) => new Set(sessions.filter((s) => inside(s.date, w)).map((s) => s.date)).size;
      const vol = (w) => sessions.filter((s) => inside(s.date, w)).reduce((n, s) => n + (s.volume || 0), 0);
      add({ id: 'workouts', name: 'Workouts', was: days(W.was), now: days(W.now) });
      const a = Math.round(vol(W.was)), b = Math.round(vol(W.now));
      if (a && b) add({ id: 'volume', name: 'Weight lifted', unit: S.unit, was: a, now: b, tol: a * 0.02 });
    }

    const now = keys(D.now).map((k) => S.day(k)), was = keys(D.was).map((k) => S.day(k));
    const count = (days, fn) => days.filter((d) => d && fn(d)).length;
    if (S.proteinTarget && count(was, (d) => d.logged) >= base.span / 2) add({ id: 'protein', name: 'Days with protein in', was: count(was, (d) => d.proteinOk), now: count(now, (d) => d.proteinOk) });

    /* habits he already kept back then, so a new one does not look like progress or the lack of it */
    const kept = {};
    was.forEach((d, i) => list(d && d.habits).forEach((h) => { if (h.done && !(h.id in kept)) kept[h.id] = i; }));
    const rate = (days) => { let n = 0, of = 0; days.forEach((d, i) => list(d && d.habits).forEach((h) => { if (h.id in kept && (days === now || i >= kept[h.id]) && (h.due || h.done)) { of++; if (h.done) n++; } })); return of ? Math.round(n / of * 100) : null; };
    if (Object.keys(kept).length && rate(now) !== null) add({ id: 'habits', name: 'Habits kept', unit: '%', was: rate(was), now: rate(now), tol: 1 });

    const good = (w) => keys(w).map((k) => E.score(S, k)), gw = good(D.was);
    if (gw.filter((x) => x.done > 0).length >= base.span / 2) add({ id: 'good', name: 'Good days', was: gw.filter((x) => x.won).length, now: good(D.now).filter((x) => x.won).length });

    const mean = (w) => { const v = list(S.weights).filter((x) => inside(x.date, w)).map((x) => Number(x.value)); return v.length > 1 ? r1(v.reduce((a, b) => a + b, 0) / v.length) : null; };
    const wa = mean(W.was), wb = mean(W.now);
    if (wa && wb) add({ id: 'weight', name: 'Bodyweight', unit: S.unit, was: wa, now: wb, tol: 0.2, sub: 'on average', aim: S.goalWeight ? (Math.abs(S.goalWeight - wa) <= 0.5 ? 0 : S.goalWeight < wa ? -1 : 1) : 0 });

    const counted = rows.filter((r) => r.state !== 'none');
    return { base, bases: all.list, wait: 0, rows, lifts, windows: W, up: counted.filter((r) => r.state === 'up').length, down: counted.filter((r) => r.state === 'down').length, of: counted.length };
  }

  /* ---------------- drawing ---------------- */
  function create(ctx) {
    const { $, $$, esc } = ctx, E = () => ctx.engine;
    const num = (n) => (Math.round(n * 10) / 10).toLocaleString('en-US');
    const sign = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + num(Math.abs(n));
    const weeks = (b) => (b.span / 7 === 4 ? '4' : String(b.span / 7));
    const THEN = { quarter: '3 months ago', year: 'a year ago', start: 'when you started' };
    const TAB = { quarter: '3 months ago', year: 'A year ago', start: 'The start' };
    const tab = (b) => TAB[b.id] || weeks(b) + ' weeks before';
    const next = (b) => (b.id === 'before' ? 'the ' + weeks(b) + ' weeks before' : b.id === 'start' ? 'your first 4 weeks' : 'the same 4 weeks ' + THEN[b.id]);
    const RIGHT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9.500 6 6 6-6 6"/></svg>';
    let memo = null, base = 'before';
    function get(id) {
      const S = ctx.snapshot();
      if (!memo || memo.S !== S) memo = { S, by: {} };
      return memo.by[id] || (memo.by[id] = compare(S, E(), id));
    }
    const usable = (c) => c.of >= 3;      // fewer is not an answer; Profile then keeps its older figures

    function title(c) {
      if (!c.up && !c.down) return 'Level with yourself';
      return 'Ahead of yourself on ' + c.up + ' of ' + c.of;
    }
    const value = (r, v) => (r.id === 'strength' ? '' : num(v) + (r.unit === '%' ? '%' : ''));
    const change = (r) => (r.state === 'same' ? 'Same' : r.id === 'strength' ? sign(r.pct) + '%' : sign(r.diff) + (r.unit ? (r.unit === '%' ? '%' : ' ' + r.unit) : ''));
    /* two bars, then and now. Bodyweight has none: longer would not mean better */
    function row(r) {
      const top = Math.max(r.was, r.now) || 1, w = (v) => Math.max(1.5, v / top * 100).toFixed(1);
      const word = r.state === 'up' ? 'ahead' : r.state === 'down' ? 'behind' : '';
      return '<div class="vs-row is-' + r.state + '" data-vs="' + r.id + '"><div class="vs-top"><b>' + esc(r.name) + '</b>' +
        '<span class="vs-nums">' + (r.id === 'strength' ? esc(r.sub) : value(r, r.was) + ' <i aria-label="to">→</i> <u>' + value(r, r.now) + '</u>') + '</span>' +
        '<em>' + change(r) + (word ? '<span class="vh"> ' + word + '</span>' : '') + '</em></div>' +
        (r.id === 'weight' ? '' : '<div class="vs-bars" aria-hidden="true"><i style="width:' + w(r.was) + '%"></i><i class="is-now" style="width:' + w(r.now) + '%"></i></div>') + '</div>';
    }
    const key = (c) => '<p class="vs-key"><span><i></i>' + esc(next(c.base).replace(/^the /, 'The ').replace(/^your /, 'Your ')) + '</span><span><i class="is-now"></i>Last ' + weeks(c.base) + ' weeks</span></p>';

    // Profile's first card: the answer, then the four figures that say most
    function cardHTML() {
      const c = get('before');
      if (!c.base) return c.wait && c.wait < 28 ? '<section class="card vs-card vs-wait" id="vsWait"><h3>You vs you</h3><p>In ' + c.wait + (c.wait === 1 ? ' day' : ' days') + ' this compares your last two weeks with the two before.</p></section>' : '';
      if (!usable(c)) return '';
      const pick = ['strength', 'workouts', 'protein', 'weight', 'habits', 'good', 'volume'].map((id) => c.rows.find((r) => r.id === id)).filter(Boolean).slice(0, 4);
      return '<button class="card vs-card" data-versus aria-label="You vs you. Open all of it"><span class="micro">You vs you</span><h3>' + title(c) + '</h3>' + key(c) + pick.map(row).join('') +
        '<span class="vs-more">See everything' + (c.lifts.length > 1 ? ' and every lift' : '') + RIGHT + '</span></button>';
    }
    // one line for the other pages: Workouts says strength, the rest say the whole
    function lineHTML(kind) {
      const c = get('before');
      if (!usable(c)) return '';
      const s = c.rows.find((r) => r.id === 'strength');
      const say = kind === 'lift' && s ? (s.state === 'up' ? 'Stronger, ' + sign(s.pct) + '%' : s.state === 'same' ? 'As strong' : 'Strength ' + sign(s.pct) + '%') : title(c);
      return '<button class="vs-line" data-versus><span><i>You vs you</i><b>' + say + '</b><small>against ' + esc(next(c.base)) + '</small></span>' + RIGHT + '</button>';
    }
    // for Home, and only when there is something good to say
    function good() {
      const c = get('before');
      return usable(c) && c.up > c.down && c.up >= 2 ? title(c) : '';
    }

    const HELP = { strength: 'Keep the coach\'s weights and log how many reps were left.', workouts: 'One more session a week closes it.', volume: 'It follows the number of sessions and sets.',
      protein: 'Plan the first meal around protein and the day gets easier.', habits: 'Pick the easiest one and do it first.', good: 'Half of what is due already makes a good day.', weight: 'The coach shows the calories that fit your goal.' };
    const set = (s) => num(s.weight) + ' × ' + s.weightReps;
    function bodyHTML(c) {
      const behind = c.rows.filter((r) => r.state === 'down').sort((a, b) => a.diff / (a.was || 1) - b.diff / (b.was || 1));
      const first = behind.find((r) => r.id !== 'volume' && r.id !== 'good') || behind[0];
      const lift = (l) => '<button class="vs-lift is-' + l.state + '" data-lift="' + esc(l.id) + '"><b>' + esc(l.name) + '</b><span>' + set(l.was) + ' <i aria-label="to">→</i> <u>' + set(l.now) + '</u></span><em>' + (l.state === 'same' ? 'Same' : sign(l.pct) + '%') + '</em></button>';
      return '<h2 class="vs-title">' + (c.of ? title(c) : 'Not enough logged back then') + '</h2>' + key(c) + c.rows.map(row).join('') +
        (first ? '<div class="vs-back"><span class="micro">Most to win back</span><b>' + esc(first.name) + '</b><p>' + HELP[first.id] + '</p></div>' : '') +
        (c.lifts.length ? '<h4 class="vs-h">Every lift <small>best set, ' + esc(ctx.snapshot().unit) + '</small></h4><div class="vs-lifts">' + c.lifts.map(lift).join('') + '</div>' : '') +
        '<p class="vs-foot">Both sides have the same number of days. Figures you did not log enough of back then are left out.</p>';
    }
    function open() {
      ctx.haptic('tap');
      const all = get('before').bases;
      if (!all.length) return;
      if (!all.some((b) => b.id === base)) base = 'before';
      ctx.openSheet('You vs you', '<div class="vs-sheet">' + (all.length > 1 ? '<div class="seg vs-seg" id="vsSeg">' + all.map((b) => '<button data-base="' + b.id + '"' + (b.id === base ? ' class="on"' : '') + '>' + tab(b) + '</button>').join('') + '</div>' : '') + '<div id="vsBody"></div></div>', (body) => {
        const draw = () => {
          const box = $('#vsBody', body);
          box.innerHTML = bodyHTML(get(base));
          $$('[data-lift]', box).forEach((b) => b.addEventListener('click', () => ctx.openLift(b.dataset.lift)));
        };
        draw();
        $$('[data-base]', body).forEach((b) => b.addEventListener('click', () => {
          base = b.dataset.base; ctx.haptic('tap');
          $$('[data-base]', body).forEach((x) => x.classList.toggle('on', x === b));
          draw();
        }));
      });
    }
    const wire = (el) => $$('[data-versus]', el).forEach((b) => b.addEventListener('click', open));
    return { cardHTML, lineHTML, good, open, wire };
  }

  const api = { bases, compare, create };
  root.BelaVersus = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
}(typeof window !== 'undefined' ? window : globalThis));
