/* Milestones, the weekly challenge and the week in short (18.1). Pure: a
   snapshot in, plain values out. Nothing is counted anywhere else — a
   milestone is a fact his log already holds, with the day it became true.
   No points, nothing for opening the app, and nothing that can be lost. */
(function () {
  'use strict';

  const E = () => (typeof window !== 'undefined' ? window.BelaLifeEngine : require('./life-engine.js'));
  const list = (a) => (Array.isArray(a) ? a : []);
  const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
  const r1 = (n) => Math.round(n * 10) / 10;
  const say = (n) => (Math.round(n * 100) / 100).toLocaleString('en-US');
  const many = (n, one, more) => say(n) + ' ' + (n === 1 ? one : more || one + 's');
  const call = (S, name, ...a) => { try { return typeof S[name] === 'function' ? S[name](...a) : null; } catch (e) { return null; } };
  const plain = (name) => String(name || 'Lift').replace(/^Barbell (Back )?/, '');

  const ROUND = { kg: [40, 60, 80, 100, 120, 140, 160, 180, 200, 220, 240, 260, 280, 300], lb: [95, 135, 185, 225, 275, 315, 365, 405, 455, 495, 545, 585, 635] };
  const GAIN = { kg: [10, 20, 30, 40, 60, 80, 100], lb: [20, 45, 70, 90, 135, 180, 225] };
  const RATIO = { 'bench-press': ['Bench', [1, 1.25, 1.5, 2]], squat: ['Squat', [1, 1.5, 2, 2.5]], deadlift: ['Deadlift', [1.5, 2, 2.5, 3]] };
  const SESSIONS = [10, 25, 50, 100, 150, 200, 300, 400, 500, 750, 1000, 1500, 2000];
  const LIFTED = [50000, 100000, 250000, 500000, 1e6, 2e6, 5e6];
  const FOOD = [10, 30, 50, 100, 200, 365, 500, 730, 1000];
  const HABIT = [30, 100, 200, 365, 500, 730, 1000];
  const FOCUS = [10, 50, 100, 250, 500];
  const WINS = [5, 10, 25, 50, 100];

  // the days before today, walked once: a tap on today does not change them
  let past = null;
  function daysCount(S, keep) {
    if (keep && past && past.today === S.today && past.begun === S.begun) return past;
    const out = { today: S.today, begun: S.begun, protein: 0, habits: {}, marks: [] };
    if (S.begun) for (let k = S.begun < E().addDays(S.today, -1500) ? E().addDays(S.today, -1500) : S.begun; k < S.today; k = E().addDays(k, 1)) addDay(out, S.day(k), k);
    return (past = out);
  }
  function addDay(out, d, key) {
    if (!isObj(d)) return;
    if (d.logged && d.proteinOk && d.proteinTarget) {
      out.protein++;
      if (FOOD.includes(out.protein)) out.marks.push({ id: 'protein:' + out.protein, date: key, kind: 'food', title: out.protein + ' days of protein', sub: 'Goal reached on every one' });
    }
    list(d.habits).forEach((h) => {
      if (!h.done || h.source === 'workout' || h.source === 'protein') return;      // those two have milestones of their own
      const x = out.habits[h.id] || (out.habits[h.id] = { n: 0, name: h.name });
      x.n++; x.name = h.name;
      if (HABIT.includes(x.n)) out.marks.push({ id: 'habit:' + h.id + ':' + x.n, date: key, kind: 'habit', title: h.name + ', ' + x.n + ' days', sub: 'Days it got done' });
    });
  }
  function days(S, keep) {
    const p = daysCount(S, keep), out = { protein: p.protein, habits: {}, marks: p.marks.slice() };
    Object.keys(p.habits).forEach((id) => { out.habits[id] = Object.assign({}, p.habits[id]); });
    addDay(out, S.day(S.today), S.today);
    return out;
  }

  /* The weight on the bar, not an estimate. The first session is where he
     started, so it is never an achievement in itself. */
  function lifts(S) {
    const u = S.unit === 'lb' ? 'lb' : 'kg', log = call(S, 'liftLog') || {}, marks = [], next = [];
    const weights = list(S.weights), bwOn = (key) => { let v = null; for (const w of weights) { if (w.date > key) break; v = w.value; } return v; };
    Object.keys(log).map((id) => Object.assign({ id }, log[id])).filter((x) => x.sessions.length > 1)
      .sort((a, b) => b.sessions.length - a.sessions.length).slice(0, 8).forEach((x) => {
        const first = x.sessions[0].top, name = plain(x.name);
        let max = first, best = 0;
        const rat = RATIO[x.id];
        if (rat) { const bw = bwOn(x.sessions[0].date); best = bw ? first / bw : 0; }
        x.sessions.slice(1).forEach((s) => {
          const was = max, today = [];
          max = Math.max(max, s.top);
          if (rat) {
            const bw = bwOn(s.date), q = bw ? s.top / bw : 0;
            if (q && !best) best = q;              // the first time his weight is known: a start, not a step
            const hit = rat[1].filter((n) => best < n && q >= n).pop();
            if (hit) today.push({ id: 'ratio:' + x.id + ':' + hit, title: hit === 1 ? rat[0] + ' your bodyweight' : rat[0] + ' ' + hit + '× bodyweight', sub: say(s.top) + ' ' + u + ' at ' + say(bw) + ' ' + u });
            best = Math.max(best, q);
          }
          if (max > was) {
            const round = x.barbell ? ROUND[u].filter((n) => was < n && max >= n).pop() : null;
            if (round) today.push({ id: 'lift:' + x.id + ':' + round, title: round + ' ' + u + ' ' + name, sub: 'First time' + (s.reps ? ', ' + say(s.top) + ' × ' + s.reps : '') });
            const gain = GAIN[u].filter((n) => was - first < n && max - first >= n && n >= first * 0.1).pop();
            if (gain && !today.length) today.push({ id: 'gain:' + x.id + ':' + gain, title: '+' + gain + ' ' + u + ' on ' + name, sub: 'From ' + say(first) + ' to ' + say(max) + ' ' + u });
          }
          today.forEach((m) => marks.push(Object.assign(m, { date: s.date, kind: 'lift' })));
        });
        const steps = x.barbell ? ROUND[u] : GAIN[u].map((n) => first + n), to = steps.find((n) => n > max);
        if (to) {
          const from = Math.max(first, steps.filter((n) => n <= max).pop() || 0);
          next.push({ kind: 'lift', title: x.barbell ? to + ' ' + u + ' ' + name : '+' + say(to - first) + ' ' + u + ' on ' + name, pct: to > from ? (max - from) / (to - from) : 0, near: 1 - (to - max) / to, text: say(to - max) + ' ' + u + ' to go' });
        }
      });
    return { marks, next };
  }

  function counted(steps, n, make) {
    const to = steps.find((x) => x > n), from = steps.filter((x) => x <= n).pop() || 0;
    return to ? Object.assign({ pct: (n - from) / (to - from), near: n / to }, make(to, to - n)) : null;
  }

  /* Everything reached so far, oldest first, and what is close. */
  function milestones(S, opt) {
    const u = S.unit === 'lb' ? 'lb' : 'kg', L = isObj(S.life) ? S.life : {}, lift = lifts(S), d = days(S, opt && opt.keep), out = lift.marks.concat(d.marks);
    const sessions = list(call(S, 'sessions'));
    let vol = 0;
    sessions.forEach((s, i) => {
      if (SESSIONS.includes(i + 1)) out.push({ id: 'sessions:' + (i + 1), date: s.date, kind: 'train', title: (i + 1) + ' workouts', sub: s.name || '' });
      const was = vol; vol += s.volume || 0;
      const hit = LIFTED.filter((n) => was < n && vol >= n).pop();
      if (hit) out.push({ id: 'lifted:' + hit, date: s.date, kind: 'train', title: say(hit) + ' ' + u + ' lifted', sub: 'All your sets together' });
    });
    // towards the weight he wants, on a three-day average so one light morning is not a milestone
    const w = list(S.weights), aim = Number(S.goalWeight) || 0;
    if (w.length > 3 && aim) {
      const from = w[0].value, down = aim < from, seen = {};
      for (let i = 2; i < w.length; i++) {
        const avg = (w[i].value + w[i - 1].value + w[i - 2].value) / 3, by = down ? from - avg : avg - from;
        (u === 'lb' ? [10, 20, 30, 50, 75, 100] : [5, 10, 15, 20, 30, 40]).forEach((n) => { if (by >= n && !seen[n]) { seen[n] = 1; out.push({ id: 'weight:' + n, date: w[i].date, kind: 'weight', title: n + ' ' + u + (down ? ' down' : ' gained'), sub: 'From ' + say(from) + ' ' + u }); } });
      }
    }
    list(L.goals).forEach((g) => { if (isObj(g) && g.doneAt) out.push({ id: 'goal:' + g.id, date: keyOf(g.doneAt), kind: 'goal', title: g.title, sub: 'Goal reached' }); });
    let min = 0;
    list(L.focus).slice().sort((a, b) => (a.date < b.date ? -1 : 1)).forEach((f) => {
      const was = min / 60; min += Number(f.min) || 0;
      const hit = FOCUS.filter((n) => was < n && min / 60 >= n).pop();
      if (hit) out.push({ id: 'focus:' + hit, date: f.date, kind: 'focus', title: hit + ' hours of focus', sub: '' });
    });
    let wins = 0;
    const C = isObj(L.challenges) ? L.challenges : {};
    Object.keys(C).sort().forEach((mon) => {
      if (C[mon].skip) return;
      const p = progress(S, mon, C[mon]);
      if (p.done && WINS.includes(++wins)) out.push({ id: 'wins:' + wins, date: p.doneOn, kind: 'week', title: wins + ' weekly challenges', sub: 'Done, one week at a time' });
    });
    // what was earned before a fresh start stays earned
    const by = {};
    out.concat(list(L.kept)).forEach((m) => { if (E().isKey(m.date) && m.date <= S.today && (!by[m.id] || m.date < by[m.id].date)) by[m.id] = m; });
    const all = Object.keys(by).map((id) => by[id]).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

    const near = (a) => a.filter(Boolean).sort((x, y) => y.near - x.near);
    const next = [
      near(lift.next)[0],
      sessions.length ? counted(SESSIONS, sessions.length, (to, left) => ({ kind: 'train', title: to + ' workouts', text: left + ' to go' })) : null,
      near([d.protein ? counted(FOOD, d.protein, (to, left) => ({ kind: 'food', title: to + ' days of protein', text: many(left, 'day') + ' to go' })) : null]
        .concat(Object.keys(d.habits).map((id) => counted(HABIT, d.habits[id].n, (to, left) => ({ kind: 'habit', title: d.habits[id].name + ', ' + to + ' days', text: many(left, 'day') + ' to go' })))))[0],
      // earned before a fresh start: it is not coming up again
    ].filter((n) => n && !all.some((m) => m.title === n.title));
    return { all, next };
  }
  function keyOf(ms) { const d = new Date(ms); return Number.isNaN(d.getTime()) ? '' : d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }

  /* ---------------- one challenge a week ----------------
     Offered from the weakest spot of the last two weeks and a step above what
     he really did, never the ideal at once. He takes it, swaps it or skips it. */
  const HIT = { protein: (d) => d.proteinOk && d.logged, food: (d) => d.logged, weigh: (d) => d.weighed, workouts: (d) => d.trained };
  const hitBy = (c) => (c.kind === 'habit' ? (d) => list(d.habits).some((h) => String(h.id) === String(c.ref) && h.done) : HIT[c.kind] || (() => false));

  function progress(S, monday, c) {
    const out = { have: 0, target: Number(c.target) || 1, days: [], left: 0, done: false, doneOn: null };
    const hit = hitBy(c);
    for (let i = 0; i < 7; i++) {
      const k = E().addDays(monday, i), future = k > S.today;
      let on = false;
      if (!future) {
        const d = S.day(k) || {};
        if (c.kind === 'muscle') { const was = out.have; out.have = r1(((call(S, 'muscles', monday, k) || {})[c.ref]) || 0); on = out.have > was; }
        else { on = !!hit(d); if (on) out.have++; }
        if (out.have >= out.target && !out.doneOn) out.doneOn = k;
      }
      if (future || (k === S.today && !on)) out.left++;
      out.days.push({ key: k, on, future, today: k === S.today });
    }
    out.done = !!out.doneOn;
    return out;
  }

  function offers(S, monday) {
    const e = E(), from = e.addDays(monday, -14), L = isObj(S.life) ? S.life : {}, open = list(L.goals).filter((g) => isObj(g) && !g.doneAt && !g.archived);
    if (S.today >= e.addDays(monday, 6)) return [];      // on Sunday a week's challenge comes too late
    const begun = S.begun || S.today, back = [];
    for (let i = 0; i < 14; i++) { const k = e.addDays(from, i); if (k >= begun && k < S.today) back.push(k); }
    const weeks = back.length / 7, per = (fn) => (weeks ? back.filter((k) => fn(S.day(k) || {})).length / weeks : 0);
    const goalOf = (test) => { const g = open.find(test); return g ? g.title : ''; };
    const out = [];
    const add = (o) => {
      const target = Math.min(o.most, Math.max(o.least, Math.floor(o.avg + 0.01) + o.step)), gap = 1 - o.avg / o.most;
      if (gap < 0.12 && !o.always) return;
      const c = { kind: o.kind, ref: o.ref || null, target, title: o.title(target), why: typeof o.why === 'function' ? o.why(target) : o.why, goal: o.goal || '', rank: (Math.max(gap, 0.01)) * o.weight * (o.goal ? 1.4 : 1) };
      const p = progress(S, monday, c);
      if (p.done || (o.kind === 'muscle' ? p.left < 1 : p.have + p.left < target)) return;      // done already, or out of reach this week
      out.push(c);
    };
    const lately = (n, word) => (weeks >= 1 ? 'Lately about ' + many(Math.round(n), word) + ' a week.' : '');
    const train = per(HIT.workouts), food = per(HIT.food), plan = Math.min(7, Number(S.plannedPerWeek) || 0);
    if (plan) add({ kind: 'workouts', most: plan, least: Math.min(2, plan), step: 1, avg: train, weight: 3, always: true, title: (n) => many(n, 'workout') + ' this week', why: weeks >= 1 ? 'You plan ' + plan + ' and lately did about ' + Math.round(train) + '.' : (n) => (n === plan ? 'As many as you planned.' : 'A first step to the ' + plan + ' you plan.'), goal: goalOf((g) => g.metric === 'workouts' || g.metric === 'e1rm') });
    if (S.proteinTarget && food >= 2) { const n = per(HIT.protein); add({ kind: 'protein', most: 7, least: 3, step: 2, avg: n, weight: 3, title: (t) => 'Protein in on ' + t + ' days', why: lately(n, 'day'), goal: goalOf((g) => g.metric === 'protein' || g.metric === 'weight') }); }
    if (food < 5) add({ kind: 'food', most: 7, least: 3, step: 2, avg: food, weight: 1.6, title: (t) => 'Log your food on ' + t + ' days', why: food >= 0.5 ? lately(food, 'day') : 'So the coach can see what you eat.' });
    const goalW = goalOf((g) => g.metric === 'weight');
    if (goalW || S.goalWeight) { const n = per(HIT.weigh); if (n < 3) add({ kind: 'weigh', most: 4, least: 2, step: 1, avg: n, weight: 1.2, title: (t) => 'Weigh in on ' + t + ' mornings', why: 'Enough to see where your weight is really going.', goal: goalW }); }
    list((S.day(S.today) || {}).habits).forEach((h) => {
      if (['workout', 'protein', 'kcal'].includes(h.source)) return;
      const mine = (d) => list(d.habits).find((x) => x.id === h.id), n = per((d) => { const x = mine(d); return x && x.done; }), due = weeks ? per((d) => { const x = mine(d); return x && x.due; }) : 7;
      if (due < 1) return;
      add({ kind: 'habit', ref: h.id, most: Math.min(7, Math.max(1, Math.round(due))), least: Math.min(3, Math.max(1, Math.round(due))), step: 2, avg: Math.min(n, due), weight: 2, title: (t) => h.name + ' on ' + many(t, 'day'), why: lately(n, 'day'), goal: goalOf((g) => g.metric === 'habit' && g.ref === String(h.id)) });
    });
    // the muscle he trains but shorts the most
    const goalSets = Number(S.weeklySets) || 10, sets = weeks >= 1 && call(S, 'muscles', back[0], back[back.length - 1]);
    if (sets) {
      const low = Object.keys(sets).map((m) => [m, sets[m] / weeks]).filter((x) => x[1] >= 1 && x[1] < goalSets * 0.8).sort((a, b) => a[1] - b[1])[0];
      if (low) { const name = String(call(S, 'muscleName', low[0]) || low[0]).toLowerCase(); add({ kind: 'muscle', ref: low[0], most: goalSets, least: 4, step: 3, avg: low[1], weight: 2, title: (t) => t + ' sets for ' + name, why: 'Lately about ' + many(Math.round(low[1]), 'set') + ' a week.', goal: '' }); }
    }
    return out.sort((a, b) => b.rank - a.rank);
  }

  /* ---------------- the week in short ---------------- */
  function bestLift(S, monday) {
    const end = E().addDays(monday, 6), log = call(S, 'liftLog') || {}, u = S.unit === 'lb' ? 'lb' : 'kg';
    const all = Object.keys(log).map((id) => {
      const mine = log[id].sessions.filter((s) => s.date >= monday && s.date <= end), was = log[id].sessions.filter((s) => s.date < monday);
      if (!mine.length) return null;
      const s = mine.reduce((a, b) => (b.e1rm > a.e1rm ? b : a)), prev = Math.max(0, ...was.map((x) => x.e1rm)), top = Math.max(0, ...was.map((x) => x.top));
      return { id, name: log[id].name, weight: s.weight, reps: s.weightReps, date: s.date, e1rm: s.e1rm, gain: prev ? s.e1rm / prev - 1 : 0,
        note: !prev ? 'Your first time logging it' : s.weight > top ? '+' + say(s.weight - top) + ' ' + u + ', the heaviest you have gone' : s.e1rm > prev * 1.001 ? 'Your strongest set of it yet' : 'Your strongest set of the week', record: !!prev && s.e1rm > prev * 1.001 };
    }).filter(Boolean);
    return all.sort((a, b) => (b.record - a.record) || (a.record ? b.gain - a.gain : b.e1rm - a.e1rm))[0] || null;
  }

  const api = { milestones, offers, progress, bestLift };
  if (typeof window !== 'undefined') window.BelaLifeMarks = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
