/* B.E.L.A — the thinking behind Ascent (17.0).
   Vision → goals → tasks → today's moves → one step a day on the trail.
   Pure: a snapshot of the logs goes in, plain figures and sentences come out.
   No DOM, no clock (the snapshot says what day and hour it is), and nothing it
   works out is ever stored, so an edit or an undo always agrees with the map. */
(function () {
  'use strict';

  const AREAS = [
    { id: 'body', name: 'Body' }, { id: 'fuel', name: 'Fuel' }, { id: 'rest', name: 'Recovery' },
    { id: 'mind', name: 'Mind' }, { id: 'work', name: 'Work' }, { id: 'people', name: 'People' },
  ];
  const AREA_IDS = AREAS.map((a) => a.id);
  const METRICS = ['weight', 'e1rm', 'workouts', 'protein', 'habit', 'number', 'tasks', 'done', 'focus'];
  const METRES_PER_DAY = 12;
  const WON = 0.5;         // a day that went well: at least half of what he set out to do
  const MISSED = 0.4;      // under this the day is a miss; between the two it is simply a partial day
  /* Tuned on 200 simulated seasons: a man who trains 3 or 4 times a week, writes
     his food down half the days and ticks 2 of 4 habits reaches 55 to 65% of the
     camps; one who does most of it reaches nearly all, one who barely starts almost
     none. The test holds it there, so change these and that together. */
  const CAMP_NEED = 5;     // good days out of seven that reach a camp
  const WEIGHT = { train: 3, rest: 1, protein: 3, habit: 2, task: 2, keyTask: 3 };
  const DAYNAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

  /* ---------------- small helpers ---------------- */
  const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
  const list = (x) => (Array.isArray(x) ? x : []);
  const str = (x) => (typeof x === 'string' ? x : '');
  const num = (x) => {
    if (x === null || x === undefined || x === '' || typeof x === 'boolean') return null;
    const n = Number(x);
    return Number.isFinite(n) ? n : null;
  };
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  // a sentence joined to another keeps its "I" and its capitals (TV, PhD)
  const lowFirst = (s) => (/^(I\b|[^\s]*[A-Z].*?[A-Z])/.test(s.split(/\s/)[0]) ? s : s.charAt(0).toLowerCase() + s.slice(1));
  const r1 = (x) => Math.round(x * 10) / 10;
  const fmt = (x) => (Math.round(x * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 });
  const plural = (n, one, many) => fmt(n) + ' ' + (n === 1 ? one : many || one + 's');

  /* ---------------- days ----------------
     A day is its key. The sums run in UTC, so a 23- or 25-hour day in March
     or October is still one day. */
  const pad = (n) => String(n).padStart(2, '0');
  function toUTC(key) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key));
    if (!m) return NaN;
    const t = Date.UTC(+m[1], +m[2] - 1, +m[3]);
    return fromUTC(t) === key ? t : NaN;   // 31 February is not a day
  }
  function fromUTC(t) { const d = new Date(t); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }
  const isKey = (k) => typeof k === 'string' && !Number.isNaN(toUTC(k));
  function addDays(key, n) { const t = toUTC(key); return Number.isNaN(t) ? null : fromUTC(t + Math.round(n) * 864e5); }
  /* whole days from a to b: positive when b is later */
  function diffDays(a, b) { const d = (toUTC(b) - toUTC(a)) / 864e5; return Number.isNaN(d) ? 0 : Math.round(d); }
  const dow = (key) => (new Date(toUTC(key)).getUTCDay() + 6) % 7;   // Monday is 0
  function mondayOf(key) { return isKey(key) ? addDays(key, -dow(key)) : null; }
  // a tap is stored as a time; the day it belongs to is the phone's own
  function keyOfMs(ms) {
    const n = num(ms);
    if (!n || n < 0) return null;
    const d = new Date(n);
    return Number.isNaN(d.getTime()) ? null : d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  /* ---------------- the document ---------------- */
  function emptyLife() {
    return { v: 1, vision: { statement: '', why: '', at: 0, areas: {} }, season: null, past: [], goals: [], tasks: [], reflections: {}, reviews: {}, habitArea: {}, focus: [], focusRun: null };
  }
  function hash(s) { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h % 1000000; }
  const cleanWeeks = (w) => { const n = num(w); return n === null || n < 1 ? 12 : Math.min(52, Math.round(n)); };

  function cleanSeason(s) {
    if (!isObj(s) || !isKey(s.start)) return null;
    s.id = s.id ? String(s.id) : 'season-' + s.start;
    s.name = str(s.name);
    s.weeks = cleanWeeks(s.weeks);
    const seed = num(s.seed);
    s.seed = seed === null ? hash(s.id + s.start) : Math.abs(Math.round(seed));
    return s;
  }
  function cleanGoal(g, i) {
    g.id = g.id ? String(g.id) : 'goal-' + i;
    g.title = str(g.title);
    if (!AREA_IDS.includes(g.area)) g.area = g.metric === 'focus' ? 'work' : 'body';
    if (!METRICS.includes(g.metric)) g.metric = num(g.target) !== null ? 'number' : 'done';
    g.ref = g.ref === undefined || g.ref === null || g.ref === '' ? null : String(g.ref);
    ['start', 'target', 'value'].forEach((k) => { g[k] = num(g[k]); });
    g.unit = str(g.unit) || (g.metric === 'focus' ? 'h' : '');
    if (!isKey(g.due)) g.due = null;
    g.obstacle = str(g.obstacle);
    g.plan = str(g.plan);
    g.createdAt = num(g.createdAt) || 0;
    g.doneAt = num(g.doneAt) || null;
    g.archived = !!g.archived;
    return g;
  }
  function cleanTask(x, i) {
    x.id = x.id ? String(x.id) : 'task-' + i;
    x.title = str(x.title);
    x.goalId = x.goalId ? String(x.goalId) : null;
    if (!isKey(x.date)) x.date = null;
    x.key = !!x.key;
    x.doneAt = num(x.doneAt) || null;
    x.createdAt = num(x.createdAt) || 0;
    return x;
  }
  // a focus session that has a day and at least a minute, or nothing
  function cleanFocus(f, i) {
    if (!isObj(f)) return null;
    f.min = Math.min(1440, Math.round(num(f.min) || 0));
    f.at = num(f.at) || 0;
    if (!isKey(f.date)) f.date = keyOfMs(f.at);
    if (!f.date || f.min < 1) return null;
    f.id = f.id ? String(f.id) : 'focus-' + f.date + '-' + i;
    f.taskId = f.taskId ? String(f.taskId) : null;
    f.goalId = f.goalId ? String(f.goalId) : null;
    return f;
  }
  // the session running now: fixed times, so half of one is no session
  function cleanRun(f) {
    if (!isObj(f) || !(num(f.startedAt) > 0) || !(num(f.endAt) > num(f.startedAt))) return null;
    f.startedAt = num(f.startedAt); f.endAt = num(f.endAt);
    f.min = clamp(Math.round(num(f.min) || (f.endAt - f.startedAt) / 6e4), 1, 1440);
    f.taskId = f.taskId ? String(f.taskId) : null;
    f.goalId = f.goalId ? String(f.goalId) : null;
    f.pausedLeft = num(f.pausedLeft) === null ? null : Math.max(0, num(f.pausedLeft));
    return f;
  }
  function keyed(o, clean) {
    const out = isObj(o) ? o : {};
    Object.keys(out).forEach((k) => { if (!isKey(k) || !isObj(out[k])) delete out[k]; else clean(out[k]); });
    return out;
  }
  /* Fills the gaps in place and hands the same object back, so a goal or task
     someone is holding stays the one in the document. Fields it does not know
     (a newer version on the other device) are left alone. */
  function normalize(life) {
    if (!isObj(life)) return emptyLife();
    const L = life;
    L.v = 1;
    if (!isObj(L.vision)) L.vision = {};
    L.vision.statement = str(L.vision.statement);
    L.vision.why = str(L.vision.why);
    L.vision.at = num(L.vision.at) || 0;
    if (!isObj(L.vision.areas)) L.vision.areas = {};
    Object.keys(L.vision.areas).forEach((k) => { if (!AREA_IDS.includes(k) || !str(L.vision.areas[k]).trim()) delete L.vision.areas[k]; });
    L.season = cleanSeason(L.season);
    L.past = list(L.past).filter((p) => isObj(p) && isKey(p.start)).map((p) => {
      cleanSeason(p);
      if (!isKey(p.end)) p.end = addDays(p.start, p.weeks * 7 - 1);
      p.scores = list(p.scores).map((v) => clamp(num(v) || 0, 0, 1));
      p.won = num(p.won) === null ? p.scores.filter((v) => v >= WON).length : p.won;
      p.metres = num(p.metres) === null ? p.scores.reduce((n, v) => n + metres(v), 0) : p.metres;
      p.goalsReached = num(p.goalsReached) || 0;
      return p;
    });
    L.goals = list(L.goals).filter(isObj).map(cleanGoal);
    L.tasks = list(L.tasks).filter(isObj).map(cleanTask);
    L.reflections = keyed(L.reflections, (r) => {
      r.mood = num(r.mood) === null ? null : clamp(Math.round(num(r.mood)), 1, 5);
      r.line = str(r.line); r.at = num(r.at) || 0;
    });
    L.reviews = keyed(L.reviews, (r) => { r.win = str(r.win); r.lesson = str(r.lesson); r.focus = str(r.focus); r.at = num(r.at) || 0; });
    L.focus = list(L.focus).map(cleanFocus).filter(Boolean);
    L.focusRun = cleanRun(L.focusRun);
    if (!isObj(L.habitArea)) L.habitArea = {};
    Object.keys(L.habitArea).forEach((k) => { if (!AREA_IDS.includes(L.habitArea[k])) delete L.habitArea[k]; });
    return L;
  }

  /* ---------------- reading the snapshot ----------------
     One reader per public call. Each day is asked for once and then
     remembered for the length of that call only. */
  const NO_DAY = { habits: [] };
  function reader(S) {
    const s = isObj(S) ? S : {};
    const L = isObj(s.life) ? s.life : {};
    const seen = {};
    const goals = list(L.goals).filter(isObj);
    return {
      S: s, L, goals,
      today: isKey(s.today) ? s.today : '1970-01-01',
      hour: num(s.hour) === null ? 12 : num(s.hour),
      unit: str(s.unit) || 'kg',
      tasks: list(L.tasks).filter(isObj),
      focus: list(L.focus).filter((f) => isObj(f) && isKey(f.date) && num(f.min) > 0),
      active: goals.filter((g) => !g.archived && !g.doneAt),
      day(key) {
        if (seen[key]) return seen[key];
        let d = null;
        try { d = typeof s.day === 'function' ? s.day(key) : null; } catch (e) { d = null; }
        return (seen[key] = isObj(d) ? d : NO_DAY);
      },
      weights() { return clean(s.weights); },
      e1rm(id) { try { return clean(typeof s.e1rm === 'function' ? s.e1rm(id) : []); } catch (e) { return []; } },
      lifts() {
        try { return list(typeof s.lifts === 'function' ? s.lifts() : s.lifts).map((x) => (isObj(x) ? x.id : x)).filter(Boolean); } catch (e) { return []; }
      },
      exName(id) { try { return str(s.exName && s.exName(id)) || 'Lift'; } catch (e) { return 'Lift'; } },
      habitName(id) { try { return str(s.habitName && s.habitName(id)) || 'Habit'; } catch (e) { return 'Habit'; } },
    };
  }
  const clean = (a) => list(a).filter((x) => isObj(x) && isKey(x.date) && num(x.value) !== null)
    .map((x) => ({ date: x.date, value: num(x.value) })).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  /* ---------------- the season ---------------- */
  function season(life, today) {
    const s = isObj(life) ? life.season : null;
    if (!isObj(s) || !isKey(s.start) || !isKey(today)) return null;
    const weeks = cleanWeeks(s.weeks), total = weeks * 7;
    const end = addDays(s.start, total - 1);
    const at = diffDays(s.start, today);
    const state = at < 0 ? 'before' : at >= total ? 'over' : 'active';
    const day = state === 'before' ? 0 : Math.min(at + 1, total);
    return Object.assign({}, s, {
      weeks, total, end, state, day,
      week: Math.max(1, Math.ceil(day / 7)),
      left: state === 'over' ? 0 : state === 'before' ? total : total - day,   // days after today
      daysUntil: Math.max(0, -at),
    });
  }

  /* ---------------- today's moves ---------------- */
  // the goal a move serves: the closest match first, then the next best reason to do it
  function serves(R, tests) {
    for (const test of tests) { const g = R.active.find(test); if (g) return g.id; }
    return null;
  }
  const SELF_COUNTED = ['workout', 'protein', 'kcal'];   // habits that only mirror a move already on the list
  const areaOf = (R, h) => {
    const own = isObj(R.L.habitArea) ? R.L.habitArea[h.id] : null;
    return AREA_IDS.includes(own) ? own : AREA_IDS.includes(h.area) ? h.area : 'mind';
  };

  const ateLogged = (d) => !!d.logged || num(d.kcal) > 0 || num(d.protein) > 0;
  function movesFor(R, key) {
    const d = R.day(key), out = [];
    const isToday = key === R.today, ahead = key > R.today;

    // training: what he did wins over what was planned; a rest day is done by itself
    if (d.trained) {
      const name = str(d.workoutName) || str(d.planned) || 'Workout';
      out.push({ id: 'train', kind: 'train', title: name, sub: d.planned && d.planned !== name ? 'Done instead of ' + d.planned : 'Done',
        area: 'body', done: true, weight: WEIGHT.train, ref: d.plannedId || null, goalId: trainGoal(R) });
    } else if (d.rest) {
      out.push({ id: 'rest', kind: 'rest', title: 'Rest day', sub: 'Counts by itself', area: 'rest', done: !ahead, weight: WEIGHT.rest, ref: null, goalId: null });
    } else if (d.planned) {
      out.push({ id: 'train', kind: 'train', title: str(d.planned) || 'Workout', sub: isToday ? 'Planned for today' : 'Planned',
        area: 'body', done: false, weight: WEIGHT.train, ref: d.plannedId || null, goalId: trainGoal(R) });
    }

    const target = num(d.proteinTarget) || 0, eaten = num(d.protein) || 0;
    if (target > 0) {
      const left = Math.max(0, Math.round(target - eaten));
      const unknown = !isToday && !ahead && !d.proteinOk && !ateLogged(d);
      out.push({ id: 'protein', kind: 'protein', title: 'Protein ' + fmt(Math.round(target)) + ' g',
        sub: unknown ? 'No food logged' : d.proteinOk ? Math.round(eaten) + ' g eaten' : isToday ? left + ' g to go' : ahead ? 'Planned' : Math.round(eaten) + ' g eaten',
        area: 'fuel', done: !!d.proteinOk, weight: WEIGHT.protein, part: target > 0 ? Math.min(0.9, Math.max(0, eaten / target)) : 0, unknown, ref: null,
        goalId: serves(R, [(g) => g.metric === 'protein', (g) => g.metric === 'weight']) });
    }

    list(d.habits).forEach((h) => {
      if (!isObj(h) || SELF_COUNTED.includes(h.source)) return;
      if (!h.due && !h.done) return;     // not asked for today; done anyway still counts
      const v = num(h.value), want = num(h.target);
      out.push({ id: 'habit:' + h.id, kind: 'habit', title: str(h.name) || R.habitName(h.id),
        sub: h.done ? 'Done' : want > 1 ? fmt(v || 0) + ' of ' + fmt(want) + (h.unit ? ' ' + h.unit : '') : '',
        area: areaOf(R, h), done: !!h.done, weight: WEIGHT.habit, ref: h.id,
        goalId: serves(R, [(g) => g.metric === 'habit' && g.ref === String(h.id)]) });
    });

    /* A finished task counts on the day it was finished. An open one stays on
       its own day; today it is also offered again, at no cost, so an old list
       never drags a new day down. */
    R.tasks.forEach((x) => {
      const doneKey = keyOfMs(x.doneAt), late = isToday && !doneKey && x.date && x.date < key;
      if (doneKey ? doneKey !== key : !(x.date === key || late)) return;
      const goal = R.goals.find((g) => g.id === x.goalId);
      out.push({ id: 'task:' + x.id, kind: 'task', title: str(x.title) || 'Task', sub: doneKey ? 'Done' : late ? 'Still open' : x.key ? 'Key task' : 'Task',
        area: goal && AREA_IDS.includes(goal.area) ? goal.area : 'work', done: !!doneKey,
        weight: late ? 0 : x.key ? WEIGHT.keyTask : WEIGHT.task, ref: x.id, goalId: goal ? goal.id : null, key: !!x.key, late: !!late });
    });

    const ref = isObj(R.L.reflections) ? R.L.reflections[key] : null;
    if (isToday || ref) {
      out.push({ id: 'reflect', kind: 'reflect', title: 'Close the day', sub: ref ? 'Written' : 'One line, optional', area: 'mind',
        done: !!ref, weight: 0, ref: key, goalId: null });
    }
    // food he did not write down is not known, which is not the same as missed
    if (out.some((m) => m.weight && !m.unknown)) out.forEach((m) => { if (m.unknown) m.weight = 0; });
    return out;
  }
  const trainGoal = (R) => serves(R, [(g) => g.metric === 'workouts', (g) => g.metric === 'e1rm', (g) => g.metric === 'weight']);
  function moves(S, key) { const R = reader(S); return isKey(key || R.today) ? movesFor(R, key || R.today) : []; }

  // did he write anything at all down that day
  function anyLog(R, key) {
    const d = R.day(key);
    return !!d.trained || ateLogged(d) || !!d.weighed || list(d.habits).some((h) => isObj(h) && h.done) ||
      R.tasks.some((x) => keyOfMs(x.doneAt) === key) || R.focus.some((f) => f.date === key) || !!(isObj(R.L.reflections) && R.L.reflections[key]);
  }
  /* A rest day counts by itself, but not as proof of a day he never opened the
     app: with other things due and nothing written down, the day is a 0.
     `done` and `total` are weights; `items` is the plain count to show. */
  function scoreFor(R, key) {
    const all = movesFor(R, key), due = all.filter((m) => m.weight > 0);
    let done = 0, total = 0;
    /* protein eaten counts for what it is: 146 of 180 g is most of the way, and
       logging a poor day must never score below not logging it */
    due.forEach((m) => { total += m.weight; done += m.done ? m.weight : m.weight * (m.part || 0); });
    const silent = key <= R.today && all.some((m) => m.kind !== 'rest' && (m.weight || m.unknown)) && !anyLog(R, key);
    if (silent) done = 0;
    const value = total ? done / total : null;
    return { value, done, total, won: value !== null && value >= WON - 1e-9, silent,
      items: { done: due.filter((m) => m.done).length, total: due.length } };
  }
  function score(S, key) {
    const R = reader(S);
    return isKey(key || R.today) ? scoreFor(R, key || R.today) : { value: null, done: 0, total: 0, won: false, silent: false, items: { done: 0, total: 0 } };
  }
  function metres(value) { return Math.round(METRES_PER_DAY * clamp(num(value) || 0, 0, 1)); }

  /* ---------------- the trail ---------------- */
  /* how a step is drawn: by size and fill, never by colour. A rest day is a calm dash */
  function markOf(d, value, silent) {
    if (silent || value === null || (value === 0 && !d.rest)) return 'none';
    if (d.rest && !d.trained) return 'rest';
    return value < 0.4 ? 'small' : value <= 0.75 ? 'medium' : 'large';
  }
  const EMPTY_TRAIL = () => ({ days: [], camps: [], won: 0, metres: 0, summit: 0, back: false, missed: false, passed: 0, text: '' });

  function trailFor(R) {
    const s = season(R.L, R.today);
    if (!s) return EMPTY_TRAIL();
    const days = [];
    let won = 0, high = 0, passed = 0;
    for (let i = 0; i < s.total; i++) {
      const key = addDays(s.start, i), week = Math.floor(i / 7) + 1;
      if (key > R.today) { days.push({ key, i, state: 'future', value: null, won: false, week, rest: false, mark: 'none' }); continue; }
      const sc = scoreFor(R, key), d = R.day(key);
      days.push({ key, i, state: key === R.today ? 'today' : 'past', value: sc.value, won: sc.won, week, rest: !!d.rest && !d.trained, mark: markOf(d, sc.value, sc.silent && key < R.today) });
      high += metres(sc.value);
      if (sc.won) won++;
      if (key < R.today || sc.won) passed++;      // today only counts against him once it is over
    }
    const camps = [];
    for (let w = 1; w <= s.weeks; w++) {
      const of = days.slice((w - 1) * 7, w * 7), n = of.filter((d) => d.won).length;
      camps.push({ week: w, won: n, need: CAMP_NEED, reached: n >= CAMP_NEED, from: of[0].key, to: of[6].key,
        state: of[6].key < R.today ? 'past' : of[0].key > R.today ? 'future' : 'today' });
    }
    const now = days.findIndex((d) => d.state === 'today');
    const before = now > 0 ? days[now - 1] : null;
    const missed = !!before && before.value !== null && before.value < MISSED && !R.day(before.key).trained;
    return { days, camps, won, metres: high, summit: s.total * METRES_PER_DAY, back: missed && days[now].won, missed, passed,
      text: passed ? won + ' of ' + plural(passed, 'day') : '' };
  }
  function trail(S) { return trailFor(reader(S)); }

  /* ---------------- areas ---------------- */
  function areasFor(R, from, to) {
    const sum = {};
    AREA_IDS.forEach((id) => { sum[id] = { done: 0, total: 0 }; });
    const last = to > R.today ? R.today : to;
    for (let k = from, n = 0; k && k <= last && n < 400; k = addDays(k, 1), n++) {
      movesFor(R, k).forEach((m) => {
        if (!m.weight || (k === R.today && !m.done)) return;    // what is still open today is not missed yet
        sum[m.area].total += m.weight;
        if (m.done) sum[m.area].done += m.weight;
      });
    }
    return AREAS.map((a) => ({ id: a.id, name: a.name, value: sum[a.id].total ? sum[a.id].done / sum[a.id].total : null }));
  }
  function areas(S, from, to) {
    const R = reader(S);
    return areasFor(R, isKey(from) ? from : addDays(R.today, -6), isKey(to) ? to : R.today);
  }

  /* ---------------- goals ---------------- */
  const COUNTS = { workouts: ['session'], protein: ['day'], habit: ['day'] };
  function counted(R, g, key) {
    const d = R.day(key);
    if (g.metric === 'workouts') return !!d.trained;
    if (g.metric === 'protein') return !!d.proteinOk;
    return list(d.habits).some((h) => isObj(h) && String(h.id) === String(g.ref) && h.done);
  }
  function countDays(R, g, from, to) {
    let n = 0;
    for (let k = from, i = 0; k && k <= to && i < 1100; k = addDays(k, 1), i++) if (counted(R, g, k)) n++;
    return n;
  }

  // minutes of focus for a goal: tied to it, or to one of its tasks; 'all' takes every session
  function focusMin(R, g, from, to) {
    return R.focus.filter((f) => f.date >= from && f.date <= to && (g.ref === 'all' || (g.id && (f.goalId ? f.goalId === g.id
      : R.tasks.some((x) => x.id === f.taskId && x.goalId === g.id))))).reduce((n, f) => n + num(f.min), 0);
  }

  function goalFor(R, g) {
    g = isObj(g) ? g : {};
    const born = keyOfMs(g.createdAt) || R.today;
    const from = born > R.today ? R.today : born;
    const unit = str(g.unit), target = num(g.target);
    let current = null, start = num(g.start), pct = 0, reached = false, text = '', left = '', recent = null;

    if (g.metric === 'weight' || g.metric === 'e1rm') {
      const all = (g.metric === 'weight' ? R.weights() : R.e1rm(g.ref)).filter((x) => x.date <= R.today);
      const since = all.filter((x) => x.date >= from), prior = all.filter((x) => x.date < from);
      const u = unit || R.unit;
      if (start === null) start = prior.length ? prior[prior.length - 1].value : since.length ? since[0].value : null;
      if (g.metric === 'weight') current = all.length ? all[all.length - 1].value : null;
      // a lift is as strong as its best day since the goal was set; a light session takes nothing back
      else current = since.length ? Math.max(...since.map((x) => x.value).concat(start === null ? [] : [start])) : start;
      if (current === null) { text = g.metric === 'weight' ? 'No weigh-in yet' : 'Not trained yet'; }
      else if (target !== null) {
        const down = g.metric === 'weight' && start !== null && start > target;
        const gap = down ? current - target : target - current;
        reached = start !== null && start === target && g.metric === 'weight' ? Math.abs(gap) < 0.5 : gap <= 0;
        pct = reached ? 1 : start === null || start === target ? 0 : clamp((current - start) / (target - start), 0, 1);
        text = fmt(r1(current)) + ' of ' + fmt(target) + ' ' + u;
        left = reached ? '' : fmt(r1(Math.abs(gap))) + ' ' + u + ' to go';
      }
    } else if (COUNTS[g.metric]) {
      const word = unit || COUNTS[g.metric][0] + 's';
      current = countDays(R, g, from, R.today);
      if (diffDays(from, R.today) < 14) recent = countDays(R, g, addDays(from, -14), addDays(from, -1));
      if (target > 0) {
        reached = current >= target; pct = clamp(current / target, 0, 1);
        text = current + ' of ' + fmt(target) + ' ' + word;
        left = reached ? '' : fmt(target - current) + ' to go';
      } else text = current + ' ' + word;
    } else if (g.metric === 'tasks') {
      const own = R.tasks.filter((x) => x.goalId && x.goalId === g.id);
      const of = target > 0 ? target : own.length;
      current = own.filter((x) => x.doneAt).length;
      reached = of > 0 && current >= of; pct = of ? clamp(current / of, 0, 1) : 0;
      text = of ? current + ' of ' + plural(of, 'task') : 'No tasks yet';
      left = of && !reached ? fmt(of - current) + ' to go' : '';
    } else if (g.metric === 'focus') {
      const u = unit || 'h', hours = (a, b) => r1(focusMin(R, g, a, b) / 60);
      current = hours(from, R.today);
      if (diffDays(from, R.today) < 14) recent = hours(addDays(from, -14), addDays(from, -1));
      if (target > 0) {
        reached = current >= target; pct = clamp(current / target, 0, 1);
        text = fmt(current) + ' of ' + fmt(target) + ' ' + u;
        left = reached ? '' : fmt(r1(target - current)) + ' ' + u + ' to go';
      } else text = fmt(current) + ' ' + u;
    } else if (g.metric === 'number') {
      current = num(g.value) === null ? start : num(g.value);
      if (target === null) text = current === null ? 'No figure yet' : (fmt(current) + ' ' + unit).trim();
      else {
        const s0 = start === null ? 0 : start, c = current === null ? s0 : current, gap = s0 > target ? c - target : target - c;
        current = c;
        reached = gap <= 0 && s0 !== target; pct = reached ? 1 : s0 === target ? 0 : clamp((c - s0) / (target - s0), 0, 1);
        text = (fmt(c) + ' of ' + fmt(target) + ' ' + unit).trim();
        left = reached ? '' : (fmt(Math.abs(gap)) + ' ' + unit).trim() + ' to go';
      }
    } else { current = g.doneAt ? 1 : 0; text = g.doneAt ? 'Done' : 'Not done yet'; }

    if (g.doneAt) { reached = true; pct = 1; left = ''; }
    const p = paceOf(R, g, { from, pct, reached, current, start, target, left, unit: unit || (g.metric === 'focus' ? 'h' : R.unit) });
    return { pct, current, target, text, left, reached, pace: p.pace, paceText: p.paceText, eta: p.eta,
      recent, recentText: recent ? 'Already ' + fmt(recent) + (g.metric === 'focus' ? ' h' : '') + ' in the last two weeks' : '' };
  }

  /* Pace is a straight line from the day the goal was set to its date. The
     first week says nothing: one good Monday is not a trend. */
  function paceOf(R, g, x) {
    if (x.reached) return { pace: 'reached', paceText: 'Reached', eta: null };
    const s = season(R.L, R.today);
    const due = isKey(g.due) ? g.due : s && s.end >= x.from ? s.end : null;
    const gone = diffDays(x.from, R.today) + 1;
    let eta = null;
    if (gone >= 14 && x.pct > 0 && ['done', 'tasks'].indexOf(g.metric) < 0) {
      const togo = Math.ceil((1 - x.pct) / (x.pct / gone));
      if (togo <= 730) eta = addDays(R.today, togo);
    }
    const left = due ? diffDays(R.today, due) : null;
    if (due && left < 0) return { pace: g.metric === 'done' ? 'none' : 'behind', eta,
      paceText: isKey(g.due) ? 'The date has passed. Move it or keep going' : 'That climb is over. Carry it into the next one' };
    const days = !due ? '' : left ? plural(left, 'day') + ' left' : 'Due today';
    if (!due || g.metric === 'done') return { pace: 'none', paceText: days, eta };

    /* a weight that has moved away from its target is said so, cut or gain,
       once it is more than a day's water */
    const scale = g.metric === 'weight' && x.start !== null && x.target !== null && x.current !== null;
    const hold = scale && x.start === x.target;
    if (hold) return { pace: 'none', paceText: fmt(r1(Math.abs(x.current - x.target))) + ' ' + x.unit + (x.current > x.target ? ' above' : ' below') + ' the weight you chose', eta: null };
    const away = scale ? (x.start > x.target ? x.current - x.start : x.start - x.current) : 0;
    if (gone > 7 && away >= (R.unit === 'lb' ? 1 : 0.5)) return { pace: 'behind', eta: null,
      paceText: fmt(r1(away)) + ' ' + x.unit + (x.start > x.target ? ' up' : ' down') + ' since you set this. ' + days };

    // what can no longer fit in the days that remain is not on pace, however close it looks
    const count = COUNTS[g.metric] && x.target > 0;
    const more = count ? x.target - x.current : 0;
    const open = left + (counted(R, g, R.today) ? 0 : 1);     // today is still open until it is done
    if (count && more > open) return { pace: 'behind', paceText: 'More than the days left. Move the date or lower the target', eta };
    if (gone <= 7 || x.current === null) return { pace: 'none', paceText: days, eta };
    if (!left) return { pace: 'on', paceText: days, eta };
    const expected = clamp(gone / Math.max(1, diffDays(x.from, due) + 1), 0, 1);
    if (x.pct > 0 && x.pct >= expected + 0.08) return { pace: 'ahead', paceText: 'Ahead of pace', eta };
    if (x.pct > 0 && x.pct >= expected - 0.08) return { pace: 'on', paceText: 'On pace', eta };
    if (count) {
      const need = Math.ceil(more / open * 7);
      return { pace: 'behind', eta, paceText: open < 7 ? fmt(more) + ' more in ' + plural(open, 'day') + ' gets there'
        : need >= 7 ? 'Every day from here gets there' : need + ' a week from here gets there' };
    }
    if (g.metric === 'focus' && x.target > 0) {
      const need = r1((x.target - x.current) / (left + 1) * 7);
      return { pace: 'behind', eta, paceText: need > 40 ? 'A lot for the days left. Move the date or lower the target'
        : left < 6 ? fmt(r1(x.target - x.current)) + ' h more in ' + plural(left + 1, 'day') + ' gets there' : fmt(need) + ' h a week from here gets there' };
    }
    if (!x.pct && expected <= 0.25) return { pace: 'none', paceText: (g.metric === 'tasks' ? 'Not started yet. ' : 'No change yet. ') + days, eta };
    return { pace: 'behind', paceText: 'A little behind. ' + days, eta };
  }
  function goal(S, g) { return goalFor(reader(S), g); }

  /* the if-then line of a goal, when it has one */
  function ifThen(g) {
    if (!isObj(g) || !str(g.plan).trim()) return '';
    const cut = (s) => s.trim().replace(/[.\s]+$/, '');
    const o = cut(str(g.obstacle)).replace(/^(if|when)\s+/i, ''), p = cut(str(g.plan)).replace(/^(then\s+)?(i will|i'll)\s+/i, '');
    return (o ? 'If ' + lowFirst(o) + ', then I will ' : 'I will ') + lowFirst(p);
  }

  /* ---------------- goals from what he already does ---------------- */
  function suggestGoals(S) {
    const R = reader(S), out = [];
    const s = season(R.L, R.today);
    const live = s && s.state !== 'over';
    const from = live && s.start > R.today ? s.start : R.today;
    const due = live ? s.end : addDays(R.today, 83);
    const span = diffDays(from, due) + 1, weeks = Math.max(1, Math.round(span / 7));
    const has = (metric, ref) => R.active.some((g) => g.metric === metric && (ref === undefined || g.ref === String(ref)));
    const add = (g) => out.push(Object.assign({ ref: null, start: null, target: null, unit: '', value: null, due, obstacle: '', plan: '' }, g));
    const share = (n) => Math.min(span, Math.max(1, Math.round(span * n / 7)));

    // how often he trained and what habits did over the last four weeks, today left out because it is not over
    let trained = 0;
    const hab = {};
    for (let i = 1; i <= 28; i++) {
      const d = R.day(addDays(R.today, -i));
      if (d.trained) trained++;
      list(d.habits).forEach((h) => {
        if (!isObj(h) || SELF_COUNTED.includes(h.source) || !h.due) return;
        const x = hab[h.id] || (hab[h.id] = { id: h.id, name: str(h.name) || R.habitName(h.id), area: areaOf(R, h), due: 0, done: 0 });
        x.due++; if (h.done) x.done++;
      });
    }

    const w = R.weights(), goalW = num(R.S.goalWeight);
    if (goalW > 0 && w.length && !has('weight')) {
      const now = w[w.length - 1].value;
      if (Math.abs(now - goalW) >= 0.3) add({ title: 'Bodyweight ' + fmt(goalW) + ' ' + R.unit, area: 'body', metric: 'weight', start: now, target: goalW, unit: R.unit,
        reason: 'You weigh ' + fmt(now) + ' ' + R.unit + ' now' });
    }

    const lift = R.lifts().find((id) => !has('e1rm', id) && R.e1rm(id).length);
    if (lift !== undefined) {
      const all = R.e1rm(lift), since = addDays(R.today, -90);
      const near = all.filter((x) => x.date >= since);
      const best = Math.max(...(near.length ? near : all.slice(-5)).map((x) => x.value));
      const step = R.unit === 'lb' ? 5 : 2.5;
      let to = Math.round(best * 1.05 / step) * step;
      if (to <= best) to = Math.floor(best / step) * step + step;
      if (best > 0) add({ title: R.exName(lift) + ' ' + fmt(to) + ' ' + R.unit, area: 'body', metric: 'e1rm', ref: String(lift), start: r1(best), target: to, unit: R.unit,
        reason: 'Your best estimated max is ' + fmt(r1(best)) + ' ' + R.unit });
    }

    if (!has('workouts')) {
      // his own plan if he has one, four otherwise
      const plan = num(R.S.plannedPerWeek), per = plan >= 2 ? clamp(Math.round(plan), 2, 6) : 4;
      add({ title: 'Train ' + per + ' times a week', area: 'body', metric: 'workouts', start: 0, target: per * weeks, unit: 'sessions',
        reason: trained ? plural(trained, 'session') + ' in the last four weeks' : 'A steady week is the base of the rest' });
    }
    const protein = num(R.S.proteinTarget) || num(R.day(R.today).proteinTarget) || 0;
    if (protein > 0 && !has('protein')) add({ title: 'Protein on ' + share(5) + ' of ' + span + ' days', area: 'fuel', metric: 'protein', start: 0, target: share(5), unit: 'days',
      reason: fmt(protein) + ' g, five days out of seven' });

    const weak = Object.keys(hab).map((k) => hab[k]).filter((h) => h.due >= 5 && h.done / h.due < 0.85 && !has('habit', h.id))
      .sort((a, b) => a.done / a.due - b.done / b.due || b.due - a.due)[0];
    if (weak) {
      // asked for as often as he does it, plus a fair step, but never more than it is due
      const perWeek = Math.max(1, Math.round(Math.min(weak.due / 4, weak.done / 4 + 2)));
      add({ title: weak.name + ' ' + perWeek + (perWeek === 1 ? ' time' : ' times') + ' a week', area: weak.area, metric: 'habit', ref: String(weak.id), start: 0, target: share(perWeek), unit: 'days',
        reason: weak.done + ' of ' + weak.due + ' days in the last four weeks' });
    }
    /* hours of focus only once he already uses them: a goal to begin a habit he
       never asked for would be ours, not his */
    const deep = R.focus.filter((f) => f.date > addDays(R.today, -28) && f.date <= R.today);
    if (deep.length >= 3 && !R.active.some((g) => g.metric === 'focus')) {
      const h = deep.reduce((n, f) => n + num(f.min), 0) / 60, per = Math.max(1, Math.round(h / 4) + 1);
      add({ title: plural(per, 'hour') + ' of focus a week', area: 'work', metric: 'focus', ref: 'all', start: 0, target: per * weeks, unit: 'h',
        reason: plural(deep.length, 'session') + ', ' + fmt(r1(h)) + ' h in the last four weeks' });
    }
    return out.slice(0, 5);
  }

  /* ---------------- the next step ----------------
     One thing. Each kind has its hours: food around meals, training in the
     afternoon and evening, small habits at the edges of the day, key tasks
     while the head is fresh. A workout is not asked for at eleven at night. */
  function urge(m, h) {
    if (m.late) return m.key ? 34 : 24;
    if (m.kind === 'train') return h < 5 || h >= 22 ? 6 : h < 11 ? 56 : h < 15 ? 60 : h < 21 ? 90 : 40;
    if (m.kind === 'protein') return h < 5 ? 2 : h < 9 ? 44 : h < 11 ? 30 : h < 14 ? 66 : h < 18 ? 42 : h < 23 ? 72 : 20;
    if (m.kind === 'task') return m.key ? (h < 5 ? 10 : h < 12 ? 80 : h < 17 ? 64 : h < 21 ? 58 : 30) : (h < 5 ? 8 : h < 12 ? 46 : h < 17 ? 50 : h < 21 ? 44 : 16);
    if (m.kind === 'habit') return h < 5 ? 12 : h < 9 ? 48 : h < 18 ? 32 : h < 21 ? 40 : 54;
    return 0;
  }
  const SMALL = { train: 'Or just the first two exercises', protein: 'Or one good portion now', habit: 'Or two minutes of it', task: 'Or only the first step' };
  function nextMove(S) {
    const R = reader(S);
    const open = movesFor(R, R.today).filter((m) => !m.done && SMALL[m.kind]);
    if (!open.length) return null;
    const m = open.map((x, i) => ({ x, i, u: urge(x, R.hour) + (x.goalId ? 4 : 0) })).sort((a, b) => b.u - a.u || a.i - b.i)[0].x;
    // the day after a miss the same step comes with a smaller way in
    const y = addDays(R.today, -1), s = season(R.L, R.today);
    let missed = false;
    if (s && y >= s.start && y <= s.end) { const v = scoreFor(R, y).value; missed = v !== null && v < MISSED && !R.day(y).trained; }
    /* The if-then he wrote belongs to one goal. It is shown only with a move that
       is that goal's own work: a plan about evening snacks says nothing to a workout. */
    const own = { train: ['workouts', 'e1rm'], protein: ['protein', 'weight'], habit: ['habit'] }[m.kind];
    const g = R.active.find((x) => x.id === m.goalId && (!own || own.includes(x.metric)));
    return Object.assign({}, m, {
      cta: m.kind === 'train' ? 'Start ' + m.title : m.kind === 'protein' ? 'Log a meal' : m.kind === 'habit' && m.sub ? 'Log it' : 'Mark done',
      missed, note: missed ? 'Pick up from here' : '', small: missed ? SMALL[m.kind] : '',
      plan: missed && g ? ifThen(g) : '',
    });
  }

  /* ---------------- the week ---------------- */
  function week(S, monday) {
    const R = reader(S), mon = mondayOf(isKey(monday) ? monday : R.today), sun = addDays(mon, 6);
    const out = { monday: mon, won: 0, days: 0, workouts: 0, planned: 0, proteinDays: 0, proteinDue: 0, habitPct: null, tasksDone: 0, tasksOpen: 0, metres: 0,
      best: null, weak: null, line: '', suggestion: '' };
    const hab = {}, missed = [];
    let hd = 0, ht = 0, any = false, noFood = 0;
    for (let i = 0; i < 7; i++) {
      const k = addDays(mon, i);
      if (k > R.today) break;
      const d = R.day(k), sc = scoreFor(R, k), over = k < R.today;
      if (over || sc.won) out.days++;           // today counts once it is over, or already good
      if (sc.won) out.won++;
      out.metres += metres(sc.value);
      if (d.trained) out.workouts++;
      if (anyLog(R, k)) any = true;
      movesFor(R, k).forEach((m) => {
        if (m.kind === 'train' && (m.done || over)) { out.planned++; if (!m.done) missed.push({ name: m.title, day: DAYNAMES[i] }); }
        if (m.unknown) noFood++;
        else if (m.kind === 'protein' && (m.done || over)) { out.proteinDue++; if (m.done) out.proteinDays++; }
        if (m.kind === 'habit' && (m.done || over)) {
          const h = hab[m.ref] || (hab[m.ref] = { name: m.title, done: 0, due: 0 });
          h.due++; ht++; if (m.done) { h.done++; hd++; }
        }
        if (m.kind === 'task') { if (m.done) out.tasksDone++; else if (over) out.tasksOpen++; }
      });
    }
    if (ht) out.habitPct = Math.round(hd / ht * 100);

    const rated = areasFor(R, mon, sun).filter((a) => a.value !== null && a.id !== 'rest').sort((a, b) => b.value - a.value);
    if (rated.length && rated[0].value > 0) out.best = { id: rated[0].id, name: rated[0].name, value: rated[0].value };
    const low = rated[rated.length - 1];
    if (low && low.value < 0.75 && (!out.best || low.id !== out.best.id)) out.weak = { id: low.id, name: low.name, value: low.value };

    if (mon > R.today) { out.line = 'This week has not started yet.'; return out; }
    if (!any) {
      out.line = 'Nothing is logged for this week' + (sun < R.today ? '.' : ' yet.');
      out.suggestion = 'Start with one thing you can do in ten minutes, and log it.';
      return out;
    }
    const facts = [];
    if (out.workouts) facts.push(plural(out.workouts, 'workout'));
    if (out.proteinDays) facts.push('protein on ' + plural(out.proteinDays, 'day'));
    if (out.habitPct) facts.push(out.habitPct + '% of habits');
    if (out.tasksDone && facts.length < 3) facts.push(plural(out.tasksDone, 'task') + ' done');
    out.line = (out.days && !out.won ? 'A quiet ' + (sun < R.today ? 'week' : 'start') : out.days ? out.won + ' of ' + plural(out.days, 'day') + ' went well' : 'The week has started') + (facts.length ? ', with ' + join(facts) : '') + '.';

    /* one change: whatever cost the most this week, in the same weights the days are scored by */
    const days = out.proteinDue + noFood;
    const thin = Object.keys(hab).map((k) => hab[k]).sort((a, b) => (b.due - b.done) - (a.due - a.done))[0];
    const costs = [
      { cost: missed.length * WEIGHT.train, say: () => missed[0].name + ' on ' + missed[0].day + ' did not happen. Give it another day, or plan a shorter version.' },
      { cost: (out.proteinDue - out.proteinDays) * WEIGHT.protein, say: () => 'Protein landed on ' + out.proteinDays + ' of ' + plural(out.proteinDue, 'day') + '. Put a high-protein meal earlier in the day.' },
      { cost: thin ? (thin.due - thin.done) * WEIGHT.habit : 0, say: () => thin.name + ' happened ' + thin.done + ' of ' + plural(thin.due, 'time') + '. Do it right after something you already do every day.' },
      { cost: out.tasksOpen * WEIGHT.task, say: () => (out.tasksOpen === 1 ? '1 task is still open. Give it a day, or let it go.' : out.tasksOpen + ' tasks are still open. Pick one, and give it a day.') },
      { cost: noFood, say: () => 'Food was logged on ' + (days - noFood) + ' of ' + plural(days, 'day') + '. Save a meal you eat often, and logging it takes one tap.' },
    ].sort((a, b) => b.cost - a.cost);
    out.suggestion = costs[0].cost > 1 ? costs[0].say() : out.won >= Math.max(1, out.days / 2) ? 'Keep the week as it is. It is working.' : '';
    return out;
  }
  const join = (a) => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);

  /* ---------------- camp plates ----------------
     One small numbered plate per week that has begun, with one true thing
     from the logs on it: a lift that went up, else the work that was done. */
  function plates(S) {
    const R = reader(S), t = trailFor(R);
    const begun = t.camps.filter((c) => c.state !== 'future');
    if (!begun.length) return [];
    const ids = [];
    R.active.concat(R.goals).forEach((g) => { if (g.metric === 'e1rm' && g.ref && !ids.includes(g.ref)) ids.push(g.ref); });
    R.lifts().slice(0, 6).forEach((id) => { if (!ids.includes(id)) ids.push(id); });
    const logs = ids.map((id) => ({ id, all: R.e1rm(id) }));
    const min = R.unit === 'lb' ? 2 : 1;
    return begun.map((c) => {
      const plate = { week: c.week, reached: c.reached, state: c.state, from: c.from, to: c.to, won: c.won, fact: '' };
      const best = (a) => (a.length ? Math.max(...a.map((x) => x.value)) : null);
      let top = null;
      logs.forEach((l) => {
        const was = best(l.all.filter((x) => x.date < c.from)), now = best(l.all.filter((x) => x.date >= c.from && x.date <= c.to && x.date <= R.today));
        const up = was && now ? Math.round((now - was) * 2) / 2 : 0;
        if (up >= min && (!top || up > top.up)) top = { up, id: l.id };
      });
      if (top) { plate.fact = R.exName(top.id) + ' +' + fmt(top.up) + ' ' + R.unit; return plate; }
      let trained = 0, protein = 0;
      const hab = {};
      for (let k = c.from; k <= c.to && k <= R.today; k = addDays(k, 1)) {
        const d = R.day(k);
        if (d.trained) trained++;
        if (d.proteinOk) protein++;
        list(d.habits).forEach((h) => { if (isObj(h) && h.done && !SELF_COUNTED.includes(h.source)) hab[h.id] = (hab[h.id] || 0) + 1; });
      }
      const h = Object.keys(hab).sort((a, b) => hab[b] - hab[a])[0];
      plate.fact = trained >= 2 ? plural(trained, 'session') : protein >= 3 ? 'Protein on ' + plural(protein, 'day')
        : h && hab[h] >= 3 ? R.habitName(h) + ' on ' + plural(hab[h], 'day') : trained ? plural(trained, 'session') : c.won ? plural(c.won, 'good day') : '';
      return plate;
    });
  }

  /* the finished (or replaced) season as it goes into `past`: the one place
     figures are written down, because the season they came from is gone */
  function archive(S) {
    const R = reader(S), s = season(R.L, R.today);
    if (!s) return null;
    const t = trailFor(R);
    return { id: s.id, name: s.name, start: s.start, end: s.state === 'active' ? R.today : s.end, weeks: s.weeks, seed: s.seed,
      scores: t.days.filter((d) => d.state !== 'future').map((d) => Math.round((d.value || 0) * 100) / 100),
      won: t.won, metres: t.metres, goalsReached: R.goals.filter((g) => !g.archived && goalFor(R, g).reached).length };
  }

  const api = { AREAS, METRICS, METRES_PER_DAY, WON, CAMP_NEED, addDays, diffDays, mondayOf, isKey, emptyLife, normalize, season, moves, score, metres, trail, areas,
    goal, ifThen, suggestGoals, nextMove, week, plates, archive };
  if (typeof window !== 'undefined') window.BelaLifeEngine = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
