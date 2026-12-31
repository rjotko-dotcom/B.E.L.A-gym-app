/* ============================================================
   B.E.L.A Gym — app logic
   Workouts + nutrition. Data lives in localStorage ("bela-gym-v1").
   ============================================================ */
(() => {
  'use strict';

  const STORE_KEY = 'bela-gym-v1';
  const APP_VERSION = '18.2';

  /* ---------------- state ---------------- */

  const defaultState = () => ({
    settings: { unit: 'kg', appearance: 'system', name: '' },
    nutrition: {
      targets: { kcal: 2800, protein: 180, carbs: 300, fat: 70 },
      meals: [],        // { id, date:'YYYY-MM-DD', time, name, kcal, protein, carbs, fat }
      weights: [],      // { date:'YYYY-MM-DD', value }
      water: [],        // { date:'YYYY-MM-DD', glasses }
      measurements: [], // { date:'YYYY-MM-DD', key, value }  key: waist|chest|arm|thigh|hips
    },
    savedMeals: [],   // { id, name, slot, items:[{name,kcal,protein,carbs,fat}] }
    foods: [],        // your own foods: { id, name, unit:'g'|'ml'|'piece', per, serving, kcal, protein, carbs, fat, used }
    schedule: [null, null, null, null, null, null, null],  // Mon..Sun: template id, 'rest', or null
    habits: [],       // { id, name, icon, type:'check'|'count', target, unit, step }
    habitLog: {},     // { 'YYYY-MM-DD': { habitId: value } }
    customExercises: [],
    exPrefs: {},      // how you do a given exercise: { id: { wu, wt } }
    templates: [],
    tplHidden: [],    // built-in routines you removed
    tplOrder: [],     // the order you put them in, if you have
    planWeeks: {},    // a week moved around, kept under its Monday
    workouts: [],          // finished workouts, newest first
    activeWorkout: null,
  });

  /* A picture of the document as it was at the last save, so the next one
     can tell what moved. See js/sync.js. */
  let syncShadow = null;
  let state = load();
  if (window.BelaSync) syncShadow = BelaSync.snapshot(state);
  /* Pure parts live in their own files, loaded before this one:
     js/format.js (formatting), js/motion.js (animation), js/charts.js (SVG). */
  const { esc, dateKey, fmtDate, fmtShortDate, fmtClock, fmtDuration, fmtElapsed, fmtNum, WEIGHT_STEP, roundWeight } = window.BelaFormat;
  const { CH, niceTicks, lineChartSVG, attachLineHover, barChartSVG, attachBarHover } = window.BelaCharts;
  // motion keys what it remembers by the tab showing
  const { reducedMotion, rollNumbers, animateProgress, markJustDone, staggerIn, moveTabIndicator, burst } =
    window.BelaMotion.create({ scope: () => currentTab });
  let renderedTab = null;
  // the 3D body fetches its library and model with the app's version
  if (window.BelaBody3D) BelaBody3D.setVersion(APP_VERSION);

  let currentTab = 'home';
  /* Pull-to-refresh reloads the page, and the app used to come back on Home.
     The tab is parked in sessionStorage instead: a refresh returns to the page
     you were on, while opening the app fresh still starts at Home. */
  const TAB_KEY = 'bela-gym-tab';
  const rememberTab = (tab) => { try { sessionStorage.setItem(TAB_KEY, tab); } catch (e) { /* private mode */ } };
  const lastTab = (() => { try { return sessionStorage.getItem(TAB_KEY); } catch (e) { return null; } })();
  let workoutOpen = !!state.activeWorkout;   // full-screen logger visible?

  /* ---------------- hardware back-button navigation ----------------
     We push one history entry per UI layer (tab, workout overlay, sheet)
     so the Android back button peels layers instead of exiting the app.
     skipPop swallows the popstate events our own history.back() calls fire. */
  let skipPop = 0;
  let tabHasEntry = false;
  let wkHasEntry = false;
  let sheetHasEntry = false;

  function goTab(tab, view, at) {
    if (tab === 'ascent') { tab = 'today'; view = view || 'goals'; }      // 17.x: Ascent was a tab of its own
    if (tab === 'plan' || tab === 'bela') tab = 'today';     // old routes land on the Planner
    if (tab === 'today') plannerGo(view, at);
    if (tab !== 'habits' && tab !== 'today') habitReorder = false;
    if (tab !== 'workout') planWeekOffset = 0;
    currentTab = tab;
    rememberTab(tab);
    if (tab === 'home') {
      if (tabHasEntry) { tabHasEntry = false; skipPop++; history.back(); }
    } else if (!tabHasEntry) {
      history.pushState({ t: 'tab' }, '');
      tabHasEntry = true;
    }
    render();
  }
  function openWkEntry() {
    if (!wkHasEntry) { history.pushState({ t: 'wk' }, ''); wkHasEntry = true; }
  }
  function closeWkEntry() {
    if (wkHasEntry) { wkHasEntry = false; skipPop++; history.back(); }
  }
  addEventListener('popstate', () => {
    if (skipPop > 0) { skipPop--; return; }
    if (lifeCtx.flows && lifeCtx.flows.handleBack && lifeCtx.flows.handleBack()) return;   // one step back inside a flow
    if ($('#sheetRoot').children.length) { sheetHasEntry = false; sheetOut(); return; }
    if (routineDraft) { rbHasEntry = false; closeRoutineBuilder(); return; }
    if (homeRun) { history.pushState({ t: 'home' }, ''); askEndHomeRun(); return; }
    if (lifeCtx.focus && lifeCtx.focus.handleBack && lifeCtx.focus.handleBack()) return;
    if (workoutOpen && pad) { history.pushState({ t: 'wk' }, ''); closePad(); return; }     // back puts the keys away first
    if (workoutOpen) { wkHasEntry = false; workoutOpen = false; render(); return; }
    if (currentTab !== 'home') { tabHasEntry = false; currentTab = 'home'; rememberTab('home'); render(); return; }
    // nothing left to close — the next back press exits normally
  });
  let progressSeg = 'week';        // week | trends | history | library
  let expandedHistoryId = null;
  let progressExerciseId = null;
  let librarySearch = '';
  let mealDayOffset = 0;           // 0 = today, -1 = yesterday…
  let planWeekOffset = 0;          // the same, for the weekly plan card on workouts

  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      const d = defaultState();
      // migrate the old theme setting: an explicit dark choice is kept,
      // the old implicit light default becomes "follow the device"
      if (parsed.settings && !parsed.settings.appearance) {
        parsed.settings.appearance = parsed.settings.theme === 'dark' ? 'dark' : 'system';
      }
      return normalize(parsed, d);
    } catch {
      return defaultState();
    }
  }
  /* A full storage box used to throw here and take the tap with it — the
     button simply did nothing. Say so instead, once, and keep the app usable
     with what is already saved. */
  let saveFailed = false;
  let saveCount = 0;          // anything kept from the logs is good until this moves
  function save() {
    saveCount++;
    attachLife();
    try {
      /* Before writing, note which rows changed since the last write. That
         record is what lets the PC copy tell an edit from something it has
         simply never seen. */
      if (window.BelaSync) syncShadow = BelaSync.stamp(state, syncShadow, Date.now()).shadow;
      localStorage.setItem(STORE_KEY, JSON.stringify(state));
      saveFailed = false;
      return true;
    } catch (e) {
      if (!saveFailed) {
        saveFailed = true;
        toast('Could not save — this phone is out of storage. Export a backup from Settings.');
      }
      return false;
    }
  }

  /* Brings a saved (or imported) document up to the current shape: fills in
     anything added since it was written, without touching what it already has. */
  function normalize(parsed, d = defaultState()) {
    if (!Array.isArray(parsed.savedMeals)) parsed.savedMeals = [];
    if (!Array.isArray(parsed.foods)) parsed.foods = [];
    if (!Array.isArray(parsed.tplHidden)) parsed.tplHidden = [];
    if (!Array.isArray(parsed.tplOrder)) parsed.tplOrder = [];
    if (!parsed.planWeeks || typeof parsed.planWeeks !== 'object') parsed.planWeeks = {};
    /* How an exercise is done — the machine's pounds, the belt you hang off
       it — used to be written on each copy of it, so an ad-hoc workout forgot
       what a routine knew. It belongs to the exercise. Anything a routine
       already carries is moved across once. */
    if (!parsed.exPrefs || typeof parsed.exPrefs !== 'object') parsed.exPrefs = {};
    (parsed.templates || []).forEach((t) => (t.exercises || []).forEach((e) => {
      if (!e.wu && !e.wt) return;
      const at = parsed.exPrefs[e.exerciseId] || (parsed.exPrefs[e.exerciseId] = {});
      if (e.wu && at.wu == null) at.wu = e.wu;
      if (e.wt && at.wt == null) at.wt = true;
    }));
    if (!Array.isArray(parsed.schedule) || parsed.schedule.length !== 7) parsed.schedule = [null, null, null, null, null, null, null];
    if (!parsed.habits) parsed.habits = starterHabits();
    /* Water is gone; a habit that filled itself from it becomes one you tick
       yourself, keeping its name, icon and target rather than disappearing. */
    (parsed.habits || []).forEach((h) => {
      if (h.source !== 'water') return;
      delete h.source;
      h.type = h.type || 'count';
      h.unit = h.unit || 'glasses';
      h.target = h.target || 8;
      h.step = h.step || 1;
    });
    if (!parsed.habitLog) parsed.habitLog = {};
    (parsed.nutrition?.meals || []).forEach((m) => { if (!m.slot) m.slot = slotFromTime(m.time); });
    return {
      ...d, ...parsed,
      settings: { ...d.settings, ...(parsed.settings || {}) },
      nutrition: {
        ...d.nutrition, ...(parsed.nutrition || {}),
        targets: { ...d.nutrition.targets, ...(parsed.nutrition?.targets || {}) },
      },
    };
  }

  function starterHabits() {
    return [
      { id: 'h_train', name: 'Train', icon: 'dumbbell', type: 'check', target: 1, unit: '', step: 1, source: 'workout' },
      { id: 'h_steps', name: 'Steps', icon: 'steps', type: 'count', target: 10000, unit: 'steps', step: 1000 },
      { id: 'h_read', name: 'Read', icon: 'book', type: 'count', target: 20, unit: 'pages', step: 5 },
      { id: 'h_sleep', name: 'Sleep 8h', icon: 'sleep', type: 'check', target: 1, unit: '', step: 1 },
    ];
  }
  // legacy meals carry only a clock time — place them in a sensible slot
  function slotFromTime(time) {
    const h = Number(String(time || '').slice(0, 2));
    if (!Number.isFinite(h)) return 'snack';
    if (h < 11) return 'breakfast';
    if (h < 15) return 'lunch';
    if (h < 21) return 'dinner';
    return 'snack';
  }

  function applyTheme() {
    const a = state.settings.appearance;
    if (a === 'dark' || a === 'light') document.documentElement.dataset.theme = a;
    else delete document.documentElement.dataset.theme;
    // set every theme-color variant so Android honors it in system dark mode
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
      const mediaDark = (m.getAttribute('media') || '').includes('dark');
      m.content = a === 'system' ? (mediaDark ? '#000000' : '#f7f7f6') : (a === 'dark' ? '#000000' : '#f7f7f6');
    });
  }
  applyTheme();

  /* ---------------- helpers ---------------- */

  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];

  const nowTime = () => new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  function allExercises() { return [...EXERCISE_LIBRARY, ...state.customExercises]; }
  function exerciseById(id) { return allExercises().find((e) => e.id === id); }
  function unit() { return state.settings.unit; }

  function dayWithOffset(offset) {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return d;
  }

  // Epley estimated 1RM; for reps === 1 it's just the weight.
  function est1RM(weight, reps) {
    if (!weight || !reps) return 0;
    return reps === 1 ? weight : weight * (1 + reps / 30);
  }

  function isCardio(exerciseId) {
    return exerciseById(exerciseId)?.muscle === 'Cardio';
  }
  /* A pull-up has no weight to write down, so it is not asked for. Some are
     done with a belt on, and the exercise's menu turns the column back on. */
  function isBodyweight(exerciseId) {
    return !isCardio(exerciseId) && exerciseById(exerciseId)?.equipment === 'Bodyweight';
  }
  /* A plank is held, not counted. A hold keeps its seconds in `secs`, the field
     the home sessions have always used, and asks for seconds instead of reps.
     Rows that already carry reps stay as they were logged. */
  const HOLD = /\bplank$|\bhold$|\bwall sit\b|\bdead hang\b|\bl-?sit\b/i;
  function isTimed(ex) {
    if (isCardio(ex.exerciseId) || !ex.sets) return false;
    if (ex.sets.some((s) => s.secs)) return true;
    return HOLD.test(exerciseById(ex.exerciseId)?.name || '') && !ex.sets.some((s) => s.reps);
  }
  // seconds last time: older sessions wrote them down as reps
  const heldSecs = (s) => (s ? s.secs ?? s.reps ?? null : null);
  /* what to hold for: the plan, the same set last time, else the one before it today */
  function holdAim(ex, i, prev = previousSets(ex.exerciseId)) {
    return ex.sets[i].target ?? heldSecs(prevSetFor(ex, i, prev)) ?? ex.sets.slice(0, i).reverse().find((s) => s.secs)?.secs ?? heldSecs(prev[prev.length - 1]);
  }
  /* ticking an empty hold takes the faint figure, the way reps do */
  function takeSecs(ex, set, prev = previousSets(ex.exerciseId)) {
    if (set.secs) return true;
    const v = holdAim(ex, ex.sets.indexOf(set), prev);
    if (!v) return false;
    set.secs = Number(v);
    return true;
  }
  /* the set as it would be logged, in words: "72.5 kg × 8", "40 s", "25 min" */
  function setFigures(ex, i) {
    const st = ex.sets[i];
    const prev = previousSets(ex.exerciseId);
    const p = prevSetFor(ex, i, prev) || prev[prev.length - 1];
    if (isCardio(ex.exerciseId)) {
      return cardioText({ reps: st.reps ?? st.target ?? p?.reps, kmh: st.kmh ?? st.targetKmh ?? p?.kmh });
    }
    if (isTimed(ex)) { const v = st.secs ?? holdAim(ex, i, prev); return v ? v + ' s' : ''; }
    const wt = st.weight ?? st.targetW ?? p?.weight;
    const reps = st.reps ?? st.targetR ?? st.target ?? p?.reps;
    return wt ? fmtNum(toExUnit(wt, ex)) + ' ' + exUnit(ex) + (reps ? ' × ' + reps : '') : reps ? reps + ' reps' : '';
  }
  const showsWeight = (ex) => !isBodyweight(ex.exerciseId) || !!(exPref(ex.exerciseId).wt ?? ex.wt);

  /* ---------------- cardio ----------------
     A treadmill is not a barbell. What you set on it is a time, a speed and
     an incline; the distance is what comes out of the other end. All four are
     kept per set — reps holds the minutes and weight the kilometres, as they
     always have, so nothing already logged has to change. */
  function cardioDistance(min, kmh) {
    if (!(min > 0) || !(kmh > 0)) return null;
    return Math.round((kmh * min / 60) * 100) / 100;
  }
  function cardioSpeed(min, km) {
    if (!(min > 0) || !(km > 0)) return null;
    return Math.round((km / (min / 60)) * 10) / 10;
  }
  // what a cardio set came to, in words
  function cardioText(s) {
    const bits = [];
    if (s.reps) bits.push(s.reps + ' min');
    else if (s.secs) bits.push(s.secs + ' s');
    if (s.kmh) bits.push(fmtNum(s.kmh) + ' km/h');
    if (s.incl) bits.push(fmtNum(s.incl) + '%');
    if (s.weight) bits.push(fmtNum(s.weight) + ' km');
    return bits.join(' · ');
  }
  function cardioLastLine(prev) {
    const last = [...prev].reverse().find((s) => s && (s.reps || s.weight));
    if (!last) return '';
    return '<div class="ex-line cardio-last">Last time · ' + esc(cardioText(last)) + '</div>';
  }
  // set.type: 'N' normal (default), 'W' warm-up, 'D' drop set, 'F' failure
  function isWorkingSet(s) {
    return s.done && (s.type || 'N') !== 'W';
  }
  function loggedSets(workout) {
    return workout.exercises.flatMap((ex) => ex.sets.filter((s) => s.done));
  }

  /* A session you walked away from without finishing. The clock keeps running,
     so by the next evening it reads 48:00:01 and the duration saved would be
     nonsense. Eight hours without a set is the line: nobody trains that long,
     and it is long enough not to catch a genuinely slow session. */
  const WORKOUT_STALE = 8 * 3600e3;
  function lastSetAt(w) {
    const stamps = loggedSets(w || { exercises: [] }).map((s) => s.at).filter(Boolean);
    return stamps.length ? Math.max(...stamps) : null;
  }
  function workoutIdle(w) {
    if (!w || w.editingId) return 0;
    return Date.now() - (lastSetAt(w) ?? w.startedAt);
  }
  const workoutStale = (w) => workoutIdle(w) > WORKOUT_STALE;
  // where it really ended: the last set, or an hour after it started
  const workoutEndedAt = (w) => lastSetAt(w) ?? Math.min(Date.now(), w.startedAt + 3600e3);
  function workoutVolume(workout) {
    return workout.exercises.reduce((sum, ex) => {
      if (isCardio(ex.exerciseId)) return sum;
      return sum + ex.sets.filter(isWorkingSet).reduce((t, s) => t + (s.weight || 0) * (s.reps || 0), 0);
    }, 0);
  }
  function workoutPRs(workout) {
    return workout.exercises.flatMap((ex) =>
      ex.sets.filter((s) => s.done && s.pr).map((s) => ({ exerciseId: ex.exerciseId, weight: s.weight, reps: s.reps }))
    );
  }
  /* What a record is: the most weight actually moved in one set — the bar
     times the reps. Estimated 1RM used to decide it, which let a light set
     with a lot of reps beat a heavy one and made the crown hard to believe. */
  /* Weight times reps, and where there is no weight, the reps themselves —
     otherwise a pull-up could never be a record, because every set of them
     scored nothing. A set with a belt on outscores one without, which is the
     right way round. */
  const setMass = (s) => {
    const w = Number(s.weight) || 0, r = Number(s.reps) || 0;
    return w > 0 ? w * r : r;
  };

  /* Some machines are marked in pounds even where everything else is in kilos.
     An exercise can be typed in the other unit: what you type is what the
     plate says, what is kept is the app's own unit, and the conversion sits
     under the box in small type so it is never a guess. */
  const exPref = (id) => (state.exPrefs && state.exPrefs[id]) || {};
  function setExPref(id, patch) {
    if (!state.exPrefs || typeof state.exPrefs !== 'object') state.exPrefs = {};
    const at = state.exPrefs[id] || (state.exPrefs[id] = {});
    Object.assign(at, patch);
    Object.keys(at).forEach((k) => { if (at[k] == null || at[k] === false) delete at[k]; });
    if (!Object.keys(at).length) delete state.exPrefs[id];
  }
  const exUnit = (ex) => {
    const wu = ex ? (exPref(ex.exerciseId).wu ?? ex.wu) : null;
    return (wu === 'lb' || wu === 'kg') ? wu : unit();
  };
  const OTHER_UNIT = () => (unit() === 'kg' ? 'lb' : 'kg');
  function toExUnit(v, ex) {
    if (v == null || v === '') return v;
    const from = unit(), to = exUnit(ex);
    if (from === to) return Number(v);
    return Math.round((to === 'lb' ? Number(v) * LB_PER_KG : Number(v) / LB_PER_KG) * 10) / 10;
  }
  function fromExUnit(v, ex) {
    if (v == null || v === '') return v;
    const to = unit(), from = exUnit(ex);
    if (from === to) return Number(v);
    return Math.round((from === 'lb' ? Number(v) / LB_PER_KG : Number(v) * LB_PER_KG) * 100) / 100;
  }

  function bestSetFor(exerciseId) {
    if (isCardio(exerciseId)) return null;
    let best = null;
    const editing = state.activeWorkout?.editingId;      // a saved session is not held against itself
    for (const w of state.workouts) {
      if (editing && w.id === editing) continue;
      for (const ex of w.exercises) {
        if (ex.exerciseId !== exerciseId) continue;
        for (const s of ex.sets) {
          if (!isWorkingSet(s) || !(s.weight || s.reps)) continue;
          if (!best || setMass(s) > setMass(best)) best = s;
        }
      }
    }
    return best;
  }
  // weekly streak: consecutive weeks (counting back from this or last week) with >= 1 workout
  function streakWeeks() {
    const weekKey = (t) => {
      const d = new Date(t);
      const m = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
      return dateKey(m);
    };
    const weeks = new Set([...state.workouts.map((w) => weekKey(w.startedAt)), ...restDays().map((k) => weekKey(new Date(k + 'T12:00:00').getTime()))]);
    let streak = 0;
    const cur = new Date();
    cur.setDate(cur.getDate() - ((cur.getDay() + 6) % 7));
    if (!weeks.has(dateKey(cur))) cur.setDate(cur.getDate() - 7); // current week may still be in progress
    while (weeks.has(dateKey(cur))) {
      streak += 1;
      cur.setDate(cur.getDate() - 7);
    }
    return streak;
  }
  function previousSets(exerciseId) {
    // editing an old session: "last time" is the one before it, not itself
    const live = state.activeWorkout;
    const before = live && live.editingId ? live.startedAt : Infinity;
    for (const w of state.workouts) {
      if (w.home || w.startedAt >= before) continue;
      const ex = w.exercises.find((e) => e.exerciseId === exerciseId);
      if (ex) {
        const done = ex.sets.filter((s) => s.done);
        if (done.length) return done;
      }
    }
    return [];
  }

  /* Last time's set that answers set i of this exercise: warm-ups are held
     against warm-ups and working sets against working sets, so warm-ups the
     coach adds do not push every figure down a row. Null = no such set. */
  function prevSetFor(ex, i, prev = previousSets(ex.exerciseId)) {
    const warm = (s) => (s.type || 'N') === 'W', w = warm(ex.sets[i]);
    return prev.filter((s) => warm(s) === w)[ex.sets.slice(0, i).filter((s) => warm(s) === w).length] || null;
  }
  // a set in words: "Set 2", "Warm-up", "Drop set"
  const setWord = (n) => ({ W: 'Warm-up', D: 'Drop set', F: 'Failure set' }[n] || 'Set ' + n);

  /* What to aim for this session, from how the last one actually went:
     every working set hit the target -> add weight; otherwise chase a rep. */
  /* What to try today, read off what the plan asks for and what you managed
     last time. Working in a range is the whole point of one: reach the top of
     it on every set and the weight goes up and the reps go back to the
     bottom. Without a range it is the plain thing — hit the target on every
     set, add the smallest jump. */
  function overloadHint(ex) {
    if (isCardio(ex.exerciseId)) return null;
    const prev = previousSets(ex.exerciseId).filter((s) => (s.type || 'N') !== 'W' && s.weight);
    if (!prev.length) return null;

    // the plan for this exercise today, if it came from a routine
    const planned = ex.sets.filter((s) => (s.type || 'N') !== 'W');
    const lo = planned.find((s) => s.target)?.target ?? null;
    const hi = planned.find((s) => s.targetMax)?.targetMax ?? null;
    const goal = hi ?? lo ?? ex.targetReps ?? Math.max(...prev.map((s) => s.reps || 0)) ?? 8;

    // the heaviest thing you actually moved, judged the way records are
    const top = prev.reduce((a, b) => (setMass(b) > setMass(a) ? b : a));
    const allHit = prev.every((s) => (s.reps || 0) >= goal);
    const inc = unit() === 'kg' ? 2.5 : 5;
    return {
      allHit,
      ranged: !!(hi && lo && hi !== lo),
      low: lo, high: hi,
      prevWeight: top.weight,
      prevReps: prev.map((s) => s.reps || 0).join(','),
      weight: allHit ? Math.round((top.weight + inc) * 2) / 2 : top.weight,
      // back to the bottom of the range on a heavier bar; otherwise one more rep
      reps: allHit ? (hi && lo ? lo : goal) : Math.min(goal, (top.reps || 0) + 1),
    };
  }


  /* ---- switching kg <-> lb ----
     Changing the unit used to relabel every number, so 80 kg silently became
     "80 lb" across sets, records, volume, the goal and every chart. Switching
     now converts what is stored. Cardio rows keep km, and body measurements
     stay in cm. */

  const LB_PER_KG = 2.2046226218;
  function convertWeights(from, to) {
    if (from === to) return 0;
    const f = to === 'lb' ? LB_PER_KG : 1 / LB_PER_KG;
    const lift = (v) => (v == null ? v : Math.round(v * f * 2) / 2);     // nearest 0.5
    const body = (v) => (v == null ? v : roundWeight(v * f));            // nearest 0.05
    let touched = 0;

    const doWorkout = (w) => {
      if (!w) return;
      w.exercises.forEach((ex) => {
        if (isCardio(ex.exerciseId)) return;    // that column holds km, not weight
        ex.sets.forEach((st) => {
          if (st.targetW != null) st.targetW = lift(st.targetW);
          if (st.weight == null) return;
          st.weight = lift(st.weight);
          touched++;
        });
        if (ex.coach && ex.coach.weight != null) ex.coach.weight = lift(ex.coach.weight);
        if (ex.coach && ex.coach.text) ex.coach.text = ex.coach.text.replace(/([\d.]+) (kg|lb)\b/g, (m, v, u) => (u === from ? fmtNum(lift(Number(v))) + ' ' + to : m));
      });
    };
    state.workouts.forEach(doWorkout);
    doWorkout(state.activeWorkout);
    // what a routine or a program plans to lift
    state.templates.forEach((t) => (t.exercises || []).forEach((e) => {
      if (!isCardio(e.exerciseId) && Array.isArray(e.sets)) e.sets.forEach((st) => { if (st.weight != null) st.weight = lift(st.weight); });
    }));
    const tm = state.settings.program && state.settings.program.tm;
    if (tm) Object.keys(tm).forEach((k) => { tm[k] = lift(tm[k]); });

    state.nutrition.weights.forEach((w) => { w.value = body(w.value); touched++; });
    if (state.settings.goalWeight) state.settings.goalWeight = body(state.settings.goalWeight);

    // photos carry the bodyweight of the day they were taken
    if (typeof photoAll === 'function') {
      photoAll().then((list) => list.forEach((r) => {
        if (r.weight != null) photoPut({ ...r, weight: body(r.weight) });
      })).catch(() => {});
    }
    return touched;
  }

  /* -------- weekly plan -------- */

  const DOW_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const DAY_FULL = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  function todayIndex() { return (new Date().getDay() + 6) % 7; }   // 0 = Monday
  /* The four routines the app ships with are yours to change. Editing one
     keeps its id and saves your version alongside, which then stands in its
     place; deleting one puts its id here and the original steps aside. Nothing
     is lost either way — the originals are in the code, so they can come
     back. */
  const isBuiltinId = (id) => BUILTIN_TEMPLATES.some((b) => b.id === id);

  /* A routine used to say "3 sets" and one target for all of them. It now
     keeps a row per set, the way the logger does, so a routine can ask for
     12, 10, 8. Older routines — and the built-in ones — still say a number,
     and are read as that many identical rows. */
  function tplSets(e) {
    if (Array.isArray(e.sets)) return e.sets;
    const n = Math.max(1, Number(e.sets) || 1);
    return Array.from({ length: n }, () => (e.targetReps ? { reps: e.targetReps } : {}));
  }
  const tplSetCount = (e) => (Array.isArray(e.sets) ? e.sets.length : Math.max(1, Number(e.sets) || 1));
  function allTemplates() {
    const hidden = new Set(state.tplHidden || []);
    const mine = (state.templates || []).filter((t) => !hidden.has(t.id));
    const byId = new Map(mine.map((t) => [t.id, t]));
    const out = [];
    BUILTIN_TEMPLATES.forEach((t) => {
      if (hidden.has(t.id)) return;
      out.push(byId.get(t.id) || t);      // your version of it, if you changed one
      byId.delete(t.id);
    });
    mine.forEach((t) => { if (byId.has(t.id)) out.push(t); });
    // an order you arranged by hand wins; anything new falls in at the end
    const order = state.tplOrder || [];
    if (order.length) {
      out.sort((a, b) => {
        const ia = order.indexOf(a.id), ib = order.indexOf(b.id);
        return (ia < 0 ? 1e6 : ia) - (ib < 0 ? 1e6 : ib);
      });
    }
    return out;
  }
  /* Moving one is moving it within what is on screen, built-in or not. */
  function moveTemplate(id, dir) {
    const list = allTemplates().map((t) => t.id);
    const at = list.indexOf(id);
    const to = at + dir;
    if (at < 0 || to < 0 || to >= list.length) return false;
    list.splice(to, 0, list.splice(at, 1)[0]);
    state.tplOrder = list;
    return true;
  }
  function duplicateTemplate(id) {
    const src = templateById(id);
    if (!src) return null;
    const { builtin, ...clean } = JSON.parse(JSON.stringify(src));
    clean.id = uid();
    clean.name = (src.name || 'Routine') + ' copy';
    if (!Array.isArray(state.templates)) state.templates = [];
    state.templates.push(clean);
    // sits straight under the one it came from
    const list = allTemplates().map((t) => t.id).filter((x) => x !== clean.id);
    const at = list.indexOf(id);
    list.splice(at < 0 ? list.length : at + 1, 0, clean.id);
    state.tplOrder = list;
    return clean;
  }
  const templateById = (id) => allTemplates().find((t) => t.id === id)
    || BUILTIN_TEMPLATES.find((t) => t.id === id)
    || (state.templates || []).find((t) => t.id === id)
    || null;
  /* The weekly plan is what you usually do. A week can also be moved around
     without changing the usual: get in late on Thursday, put a rest day there
     and push the rest along, and next Thursday is a Push day again. Those
     changes are kept per week, under the Monday they belong to. */
  const EMPTY_WEEK = () => [null, null, null, null, null, null, null];
  function weekMondayKey(offset = 0) {
    const n = new Date();
    const m = new Date(n.getFullYear(), n.getMonth(), n.getDate() - ((n.getDay() + 6) % 7) + offset * 7);
    return dateKey(m);
  }
  const weekOverride = (offset = 0) => (state.planWeeks || {})[weekMondayKey(offset)] || null;
  function planFor(offset = 0) {
    const own = weekOverride(offset);
    return Array.isArray(own) ? own : (state.schedule || EMPTY_WEEK());
  }
  function setWeekPlan(offset, days) {
    if (!state.planWeeks || typeof state.planWeeks !== 'object') state.planWeeks = {};
    state.planWeeks[weekMondayKey(offset)] = days.slice(0, 7);
    prunePlanWeeks();
  }
  function clearWeekPlan(offset) {
    if (state.planWeeks) delete state.planWeeks[weekMondayKey(offset)];
  }
  /* A week that has been and gone is not worth carrying around. */
  function prunePlanWeeks() {
    if (!state.planWeeks) return;
    const cut = weekMondayKey(-8);
    Object.keys(state.planWeeks).forEach((k) => { if (k < cut) delete state.planWeeks[k]; });
  }

  function planEntry(id) {
    if (!id) return null;
    if (id === 'rest') return { rest: true, name: 'Rest' };
    return allTemplates().find((t) => t.id === id) || null;
  }
  function plannedOn(i, offset = 0) { return planEntry(planFor(offset)[i]); }
  function plannedFor(i) { return plannedOn(i, 0); }
  // a short label that survives a 48px column
  function planShort(t) {
    if (!t) return '—';
    if (t.rest) return 'Rest';
    const w = t.name.split(' ')[0];
    return w.length > 6 ? w.slice(0, 5) + '…' : w;
  }

  /* ---- what was done, not what was planned (16.18) ----
     He did Push on a Pull day and the plan still said Pull. A day that has
     been trained shows the session that was done; when it was not the planned
     one and that routine is still ahead this week, the plan offers to swap
     the two for this week only (yesterday's Pull becomes Thursday's). */
  function workoutRoutine(w) {
    if (!w) return null;
    return (w.tplId && allTemplates().find((t) => t.id === w.tplId)) || allTemplates().find((t) => t.name === w.name) || null;
  }
  function doneOnDay(key) {
    const ws = state.workouts.filter((x) => dateKey(new Date(x.startedAt)) === key);
    return ws.find((x) => !x.home) || ws[0] || null;
  }
  function doneShort(w) {
    const t = workoutRoutine(w);
    if (t) return planShort(t);
    return w.home ? 'Home' : planShort({ name: w.name || 'Workout' });
  }
  function planSwap() {
    const days = planFor(0);
    const mon = new Date(weekStart());
    const todayIdx = todayIndex();
    const no = Array.isArray(state.settings.planSwapNo) ? state.settings.planSwapNo : [];
    for (let i = 0; i <= todayIdx; i++) {
      const d = new Date(mon); d.setDate(d.getDate() + i);
      const key = dateKey(d);
      const did = workoutRoutine(doneOnDay(key));
      const planned = planEntry(days[i]);
      if (!did || !planned || planned.rest || did.id === planned.id) continue;
      if (no.includes(key)) continue;
      for (let j = todayIdx + 1; j < 7; j++) {
        if (days[j] === did.id) return { i, j, key, did, planned };
      }
    }
    return null;
  }
  function planSwapHTML() {
    const s = planSwap();
    if (!s) return '';
    return '<div class="plan-swap">' +
      '<span>You did <b>' + esc(s.did.name) + '</b> on ' + esc(DAY_FULL[s.i]) + ' instead of ' + esc(s.planned.name) + '. ' +
        'Make ' + esc(DAY_FULL[s.j]) + ' ' + esc(s.planned.name) + '?</span>' +
      '<div class="ps-acts"><button class="ps-yes" id="planSwapYes">Swap</button><button class="ps-no" id="planSwapNo">Keep</button></div>' +
    '</div>';
  }
  function wirePlanSwap(root) {
    const s = planSwap();
    if (!s) return;
    $('#planSwapYes', root)?.addEventListener('click', () => {
      undoable(DAY_FULL[s.j] + ' is ' + s.planned.name + ' this week', () => {
        const days = planFor(0).slice();
        days[s.i] = s.did.id;             // the plan now says what was done
        days[s.j] = s.planned.id;
        setWeekPlan(0, days);
      });
    });
    $('#planSwapNo', root)?.addEventListener('click', () => {
      const cut = dateKey(dayWithOffset(-14));
      state.settings.planSwapNo = [...(state.settings.planSwapNo || []).filter((k) => k >= cut), s.key];
      haptic('tap');
      save(); render();
    });
  }

  const planDayKey = (dayIdx, offset = 0) => { const d = new Date(weekStart()); d.setDate(d.getDate() + offset * 7 + dayIdx); return dateKey(d); };
  function openPlanPicker(dayIdx, offset = 0) {
    const current = planFor(offset)[dayIdx] || null;
    const moved = !!weekOverride(offset);
    /* Changing a day changes the usual week unless you say otherwise; moving
       one around is always just this week, because that is what moving means. */
    let justThis = moved;
    const rowFor = (id, name, sub) =>
      '<div class="lib-item ' + (current === id ? 'is-on' : '') + '" data-pick="' + esc(id) + '" role="button" tabindex="0">' +
        '<div><div class="li-name">' + esc(name) + '</div>' + (sub ? '<div class="li-sub">' + esc(sub) + '</div>' : '') + '</div>' +
        '<span class="li-best">' + (current === id ? '✓' : '') + '</span>' +
      '</div>';
    openSheet(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][dayIdx] + (offset ? ' · ' + (offset > 0 ? 'in ' + offset + ' week' + (offset === 1 ? '' : 's') : Math.abs(offset) + ' week' + (offset === -1 ? '' : 's') + ' ago') : ''), '' +
      '<div class="seg" id="planScope">' +
        '<button data-scope="every" class="' + (justThis ? '' : 'is-on') + '">Every week</button>' +
        '<button data-scope="this" class="' + (justThis ? 'is-on' : '') + '">Just this week</button>' +
      '</div>' +
      '<div class="lib-group-title">Routine</div>' +
      allTemplates().map((t) => rowFor(t.id, t.name, t.exercises.length + ' exercises')).join('') +
      '<div class="lib-group-title">Other</div>' +
      rowFor('rest', 'Rest day', 'No session planned') +
      '<button class="btn btn-quiet" id="planClear" style="margin-top:10px">Leave empty</button>' +
      '<div class="lib-group-title">Move this week around</div>' +
      '<button class="btn btn-quiet" id="planPush">Rest here, push the rest back</button>' +
      '<button class="btn btn-quiet" id="planPull" style="margin-top:10px">Skip this day, pull the rest forward</button>' +
      (moved ? '<button class="btn btn-quiet" id="planReset" style="margin-top:10px">Back to the usual week</button>' : '') +
      '<div class="lib-group-title">The whole day</div>' +
      '<button class="btn btn-quiet" id="planDay">Open ' + DAY_FULL[dayIdx] + ' in the Planner</button>',
    (body) => {
      $('#planDay', body).addEventListener('click', () => { closeSheetNow(); openPlannerDay(planDayKey(dayIdx, offset)); });
      $$('#planScope button', body).forEach((b) => b.addEventListener('click', () => {
        justThis = b.dataset.scope === 'this';
        $$('#planScope button', body).forEach((x) => x.classList.toggle('is-on', x === b));
      }));
      const set = (val) => {
        if (justThis) {
          const days = planFor(offset).slice();
          days[dayIdx] = val;
          setWeekPlan(offset, days);
        } else {
          if (!Array.isArray(state.schedule)) state.schedule = EMPTY_WEEK();
          state.schedule[dayIdx] = val;
        }
        haptic('tick');
        save(); closeSheet(); render();
      };
      body.addEventListener('click', (e) => {
        const item = e.target.closest('[data-pick]');
        if (item) set(item.dataset.pick);
      });
      $('#planClear', body).addEventListener('click', () => set(null));

      /* Everything from here on slides a day later and a rest takes its place;
         whatever fell off the end of the week is gone, which is what happens
         when a week only has seven days in it. */
      $('#planPush', body).addEventListener('click', () => {
        const days = planFor(offset).slice();
        const dropped = days[6];
        for (let i = 6; i > dayIdx; i--) days[i] = days[i - 1];
        days[dayIdx] = 'rest';
        setWeekPlan(offset, days);
        haptic('tick');
        save(); closeSheet(); render();
        const name = planEntry(dropped);
        toast(name && !name.rest ? name.name + ' fell off the end of the week' : 'Pushed back — just this week');
      });
      $('#planPull', body).addEventListener('click', () => {
        const days = planFor(offset).slice();
        for (let i = dayIdx; i < 6; i++) days[i] = days[i + 1];
        days[6] = null;
        setWeekPlan(offset, days);
        haptic('tick');
        save(); closeSheet(); render();
        toast('Pulled forward — just this week');
      });
      $('#planReset', body)?.addEventListener('click', () => {
        clearWeekPlan(offset);
        haptic('tap');
        save(); closeSheet(); render();
        toast('Back to the usual week');
      });
    });
  }


  /* -------- quiet nudges: the app should notice when something slips -------- */
  function daysSince(ts) { return Math.floor((Date.now() - ts) / 864e5); }
  function lastWeighInDays() {
    const w = latestWeight();
    if (!w) return null;
    return daysSince(new Date(w.date + 'T12:00:00').getTime());
  }
  function lastSessionDays() {
    if (!state.workouts.length) return null;
    return daysSince(state.workouts[0].startedAt);
  }
  // a streak worth protecting that hasn't been kept today
  function streakAtRisk() {
    let best = null;
    for (const h of habitsList()) {
      if (!habitDueOn(h)) continue;
      if (habitDone(h, dateKey())) continue;
      const st = habitStreak(h);
      if (st >= 3 && (!best || st > best.streak)) best = { habit: h, streak: st };
    }
    return best;
  }

  /* -------- daily score, goal projection, day summary -------- */

  /* One number for a day: training 30, nutrition 30, habits 30, weigh-in 10.
     A planned rest day counts as training done — resting is part of the plan. */
  function dayScore(key) {
    const d = new Date(key + 'T12:00:00');
    const idx = (d.getDay() + 6) % 7;
    const planned = plannedFor(idx);
    const trained = state.workouts.some((w) => dateKey(new Date(w.startedAt)) === key);
    const t = state.nutrition.targets;
    const tot = dayTotals(key);
    const list = habitsList();
    const parts = {
      training: trained ? 30 : ((planned && planned.rest) || isRestDay(key) ? 30 : 0),
      nutrition: 0,
      habits: (() => {
        const due = habitsDueOn(key);
        if (!due.length) return 30;                      // nothing was owed today
        return Math.round((due.filter((h) => habitDone(h, key)).length / due.length) * 30);
      })(),
      weight: weightOn(key) ? 10 : 0,
    };
    if (t.kcal && tot.kcal) {
      const ratio = tot.kcal / t.kcal;
      parts.nutrition += kcalOnTarget(tot.kcal, tot.protein) ? 20 : ratio >= 0.75 && ratio <= 1.25 ? 10 : 0;
    }
    if (t.protein && tot.protein >= t.protein * 0.9) parts.nutrition += 10;
    const total = parts.training + parts.nutrition + parts.habits + parts.weight;
    return { total, parts, trained, planned };
  }

  /* What the ring is still waiting for. The score is out of 100 and the day
     rarely ends on a round number, so it helps to say which part is short
     rather than leave a gap in a circle. */
  function scoreGaps(key = dateKey()) {
    const sc = dayScore(key);
    const t = state.nutrition.targets;
    const tot = dayTotals(key);
    const gaps = [];
    if (sc.parts.training < 30 && !isRestDay(key)) gaps.push(sc.planned && !sc.planned.rest ? esc(sc.planned.name) + ' not logged' : 'no session logged');
    if (t.kcal && !kcalOnTarget(tot.kcal, tot.protein)) {
      const off = Math.round(t.kcal - tot.kcal);
      gaps.push(off > 0 ? off.toLocaleString() + ' kcal short of the goal' : Math.abs(off).toLocaleString() + ' kcal past the goal');
    }
    if (t.protein && tot.protein < t.protein * 0.9) gaps.push(Math.round(t.protein - tot.protein) + ' g of protein to go');
    const due = habitsDueOn(key).filter((h) => !habitDone(h, key));
    if (due.length) gaps.push(due.length + ' habit' + (due.length === 1 ? '' : 's') + ' left');
    if (!weightOn(key)) gaps.push('no weigh-in today');
    return { score: sc, gaps };
  }

  /* where the goal weight lands at the current rate */
  function goalProjection() {
    const goal = state.settings.goalWeight;
    const lw = latestWeight();
    if (!goal || !lw) return null;
    const cutoff = dateKey(dayWithOffset(-30));
    const recent = state.nutrition.weights.filter((w) => w.date >= cutoff).sort((a, b) => a.date.localeCompare(b.date));
    const togo = roundWeight(lw.value - goal);
    if (recent.length < 2) return { togo, rate: null };
    const first = recent[0], last = recent[recent.length - 1];
    const days = Math.max(1, (new Date(last.date) - new Date(first.date)) / 864e5);
    const rate = ((last.value - first.value) / days) * 7;         // kg per week
    const closing = (togo > 0 && rate < 0) || (togo < 0 && rate > 0);
    let eta = null;
    if (closing && Math.abs(rate) > 0.02) {
      const weeks = Math.abs(togo / rate);
      if (weeks < 130) {
        const d = new Date();
        d.setDate(d.getDate() + Math.round(weeks * 7));
        eta = d;
      }
    }
    return { togo, rate: Math.round(rate * 100) / 100, closing, eta };
  }

  /* everything that happened on one date */
  /* ---- rest days (16.17) ----
     He wanted to say "today is a rest day" so a day without training is not
     counted as a missed workout. Kept in settings (so it syncs) as date keys.
     A rest day excuses the workout habit (not due, so no streak breaks),
     gives the day score its training part, keeps the weekly streak, and
     shows as Rest on the plan and the home week. */
  const restDays = () => (Array.isArray(state.settings.restDays) ? state.settings.restDays : []);
  const isRestDay = (key) => restDays().includes(key);
  function setRestDay(key, on) {
    const cutoff = dateKey(dayWithOffset(-180));
    const list = restDays().filter((k) => k !== key && k >= cutoff);
    if (on) list.push(key);
    state.settings.restDays = list.sort();
    if (!state.settings.restDays.length) delete state.settings.restDays;
  }
  function toggleRestDay(key) {
    const on = !isRestDay(key);
    undoable(on ? (key === dateKey() ? 'Today is a rest day' : 'Marked as a rest day') : 'Rest day removed', () => setRestDay(key, on));
  }

  // the Planner's tasks of a day: finished on it, or meant for it
  function dayTasksHTML(key) {
    let list = [];
    try { list = life().tasks.filter((t) => (t.doneAt ? dateKey(new Date(t.doneAt)) === key : t.date === key)); } catch (e) { return ''; }
    return list.length ? '<div class="ds-head"><div class="section-title">Tasks</div></div>' + list.map((t) => '<div class="ds-line"><span>' + esc(t.title) + '</span><b>' + (t.doneAt ? '<span class="ds-tick" role="img" aria-label="Done"><svg viewBox="0 0 24 24"><path d="M5 12.6 10 17.6 19 6.8"/></svg></span>' : '<i>Open</i>') + '</b></div>').join('') : '';
  }
  function openDaySummary(key) {
    const d = new Date(key + 'T12:00:00');
    const isToday = key === dateKey();
    const sc = dayScore(key);
    const sessions = state.workouts.filter((w) => dateKey(new Date(w.startedAt)) === key);
    const meals = mealsForDay(key);
    const tot = dayTotals(key);
    const t = state.nutrition.targets;
    const list = habitsList();
    const wt = weightOn(key);
    const line = (label, value) => '<div class="ds-line"><span>' + label + '</span><b>' + value + '</b></div>';
    const title = isToday ? 'Today' : d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
    // a head that leads to where the day can be changed
    const head = (name, id, label) => '<div class="ds-head"><div class="section-title">' + name + '</div>' +
      (id ? '<button class="ds-go" id="' + id + '">' + label + '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9.5 6 6 6-6 6"/></svg></button>' : '') + '</div>';
    const note = (text) => '<p class="ds-note">' + text + '</p>';

    // a day to come has a plan, not a score
    if (key > dateKey()) {
      const off = Math.round((weekStart(d) - weekStart()) / (7 * DAY));
      const plan = plannedOn((d.getDay() + 6) % 7, off);
      openSheet(title, head('Training') + note(plan && plan.rest ? 'Planned rest day.' : plan ? esc(plan.name) + ' is planned.' : 'Nothing planned.') +
        (dayTasksHTML(key) || head('Tasks') + note('No tasks yet.')));
      return;
    }

    const part = (name, val, max) => '<div class="ds-part"><span>' + name + '</span><b>' + val + '<i>/' + max + '</i></b>' +
      '<div class="ds-bar"><div class="' + (val >= max ? 'is-full' : '') + '" style="width:' + (val / max) * 100 + '%"></div></div></div>';
    const due = habitsDueOn(key);
    openSheet(title, '' +
      '<div class="ds-score"><div class="ds-num">' + sc.total + '<i>/100</i></div>' +
        '<div class="ds-parts">' + part('Training', sc.parts.training, 30) + part('Nutrition', sc.parts.nutrition, 30) +
          part('Habits', sc.parts.habits, 30) + part('Weigh-in', sc.parts.weight, 10) + '</div></div>' +

      head('Training') +
      (sessions.length
        ? sessions.map((w) => '<button class="ds-line ds-open" data-session="' + esc(w.id) + '"><span>' + esc(w.name) + '</span><b>' + (loggedSets(w).length ? loggedSets(w).length + ' sets · ' + Math.round(workoutVolume(w)).toLocaleString() + ' ' + esc(unit()) : 'Done') +
            '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9.5 6 6 6-6 6"/></svg></b></button>').join('')
        : '<div class="ds-rest-row">' + note(isRestDay(key) ? 'Marked as a rest day.' : sc.planned && sc.planned.rest ? 'Planned rest day.' : sc.planned ? esc(sc.planned.name) + (isToday ? ' is planned.' : ' was planned.') : 'Nothing logged.') +
          (isRestDay(key) || !(sc.planned && sc.planned.rest) ? '<button class="chip-btn" id="dsRest">' + (isRestDay(key) ? 'Not a rest day' : 'Mark as rest day') + '</button>' : '') + '</div>') +

      head('Nutrition', 'dsMeals', meals.length ? 'Open meals' : 'Add meals') +
      (meals.length
        ? line('Calories', Math.round(tot.kcal).toLocaleString() + (t.kcal ? ' / ' + t.kcal.toLocaleString() : '') + ' kcal') +
          line('Protein', Math.round(tot.protein) + (t.protein ? ' / ' + t.protein : '') + ' g') +
          line('Carbs · Fat', Math.round(tot.carbs) + ' g · ' + Math.round(tot.fat) + ' g') +
          '<p class="ds-meals">' + meals.map((m) => esc(baseName(m.name))).join(', ') + '</p>'
        : note('Nothing logged.')) +

      (list.length
        ? head('Habits', 'dsHabits', 'Edit') + list.map((h) => line(esc(h.name), habitDone(h, key) ? '<span class="ds-tick" role="img" aria-label="Done"><svg viewBox="0 0 24 24"><path d="M5 12.6 10 17.6 19 6.8"/></svg></span>' :
            !due.includes(h) ? '<i>Not due</i>' : habitType(h) === 'check' ? '<i>Not done</i>' : habitFull(habitValue(h.id, key)) + ' / ' + habitFull(habitTarget(h)))).join('')
        : '') +

      dayTasksHTML(key) +
      (wt ? head('Bodyweight') + line(isToday ? 'Today' : 'Weigh-in', fmtNum(wt.value) + ' ' + esc(unit())) : '') +
      (currentTab === 'today' ? '' : '<button class="btn btn-quiet ds-rest" id="dsPlanner">Open in the Planner</button>'),
    (body) => {
      $('#dsPlanner', body)?.addEventListener('click', () => { closeSheetNow(); openPlannerDay(key); });
      $('#dsRest', body)?.addEventListener('click', () => { closeSheet(); toggleRestDay(key); });
      $('#dsMeals', body).addEventListener('click', () => { closeSheet(); goMealDay(key); });
      $('#dsHabits', body)?.addEventListener('click', () => { closeSheetNow(); queueMicrotask(() => openDaySheet(key)); });
      $$('[data-session]', body).forEach((b) => b.addEventListener('click', () => {
        closeSheet(); progressSeg = 'history'; expandedHistoryId = b.dataset.session; goTab('profile');
      }));
    });
  }
  // the Nutrition page on a given day, today or earlier
  function goMealDay(key) {
    mealDayOffset = Math.min(0, Math.round((new Date(key + 'T12:00:00') - new Date(dateKey() + 'T12:00:00')) / DAY));
    goTab('meals');
  }

  /* -------- nutrition helpers -------- */

  function mealsForDay(key) {
    return state.nutrition.meals.filter((m) => m.date === key);
  }
  function dayTotals(key) {
    return mealsForDay(key).reduce(
      (t, m) => ({
        kcal: t.kcal + (m.kcal || 0),
        protein: t.protein + (m.protein || 0),
        carbs: t.carbs + (m.carbs || 0),
        fat: t.fat + (m.fat || 0),
      }),
      { kcal: 0, protein: 0, carbs: 0, fat: 0 }
    );
  }
  function latestWeight() {
    const ws = [...state.nutrition.weights].sort((a, b) => a.date.localeCompare(b.date));
    return ws[ws.length - 1] ?? null;
  }
  function weightOn(key) {
    return state.nutrition.weights.find((w) => w.date === key) ?? null;
  }
  function weekDelta() {
    const ws = [...state.nutrition.weights].sort((a, b) => a.date.localeCompare(b.date));
    if (ws.length < 2) return null;
    const last = ws[ws.length - 1];
    const mondayKey = dateKey(new Date(weekStart()));
    // the last weigh-in before this Monday, else the oldest
    let ref = ws[0];
    for (const w of ws) if (w.date < mondayKey) ref = w;
    if (ref === last) ref = ws[ws.length - 2];
    return roundWeight(last.value - ref.value);
  }

  const MEASURE_LABELS = { waist: 'Waist', chest: 'Chest', arm: 'Arm', thigh: 'Thigh', hips: 'Hips' };

  // working sets per muscle group over the last 7 days
  function muscleSets7d() {
    const cutoff = weekStart();
    const counts = {};
    for (const w of state.workouts) {
      if (w.startedAt < cutoff) continue;
      for (const ex of w.exercises) {
        const info = exerciseById(ex.exerciseId);
        if (!info || info.muscle === 'Cardio') continue;
        counts[info.muscle] = (counts[info.muscle] || 0) + ex.sets.filter(isWorkingSet).length;
      }
    }
    return counts;
  }

  /* ---- the muscle map ----
     What each exercise works comes from js/exercise-guide.js: a set counts
     whole for a muscle that does the work and half for one that helps. Your
     own exercises have no guide entry, so their group stands in for them. */
  const GROUP_MUSCLES = {
    Chest: { p: ['chest'], s: ['triceps', 'front-delt'] },
    Back: { p: ['lats', 'upper-back'], s: ['biceps'] },
    Legs: { p: ['quads', 'glutes', 'hamstrings'], s: [] },
    Shoulders: { p: ['front-delt', 'side-delt'], s: ['triceps'] },
    Arms: { p: ['biceps', 'triceps'], s: ['forearms'] },
    Core: { p: ['abs'], s: ['obliques'] },
  };
  function exerciseMuscles(id) {
    const g = typeof EXERCISE_GUIDE !== 'undefined' && EXERCISE_GUIDE[id];
    if (g) return g;
    const info = exerciseById(id);
    return (info && GROUP_MUSCLES[info.muscle]) || { p: [], s: [] };
  }
  function muscleLoad(workouts) {
    const load = {};
    for (const w of workouts) {
      for (const ex of w.exercises) {
        if (isCardio(ex.exerciseId)) continue;
        const n = ex.sets.filter(isWorkingSet).length;
        if (!n) continue;
        const m = exerciseMuscles(ex.exerciseId);
        m.p.forEach((k) => { load[k] = (load[k] || 0) + n; });
        m.s.forEach((k) => { load[k] = (load[k] || 0) + n / 2; });
      }
    }
    return load;
  }
  /* A week's sets on one muscle: ten or more is the usual target for growth,
     so that is where it turns green — "reached", like everywhere else. */
  const weekLevel = (n) => (n >= 10 ? 'l4' : n >= 6 ? 'l3' : n >= 3 ? 'l2' : n > 0 ? 'l1' : 'l0');
  const sessionLevel = (n) => (n >= 4 ? 'l3' : n >= 2 ? 'l2' : n > 0 ? 'l1' : 'l0');
  const fmtSets = (n) => (Math.round(n * 2) / 2).toLocaleString();
  /* ---- recovery: what is ready to train again ----
     For each muscle, when it last did real work and how much. The big ones
     (legs, lower back) take about three days after a hard session, the rest
     about two, the small ones a day and a half; a light session counts for
     less. Ready = rested at least that long. A muscle not trained in a
     fortnight is simply "rested", not "ready", so the figure does not light
     up green for things you never do. */
  const RECOVER_H = { quads: 72, hamstrings: 72, glutes: 72, 'lower-back': 72, adductors: 60, lats: 60, 'upper-back': 60, chest: 60, traps: 48,
    'front-delt': 48, 'side-delt': 42, 'rear-delt': 42, triceps: 48, biceps: 42, forearms: 36, abs: 36, obliques: 36, calves: 36 };
  function muscleRecovery(now = Date.now()) {
    const out = {};
    for (const m of Object.keys(MUSCLE_NAMES)) out[m] = { last: null, sets: 0 };
    // newest first: the first session that touched a muscle is its last one
    const ws = [...state.workouts].sort((a, b) => b.startedAt - a.startedAt);
    for (const w of ws) {
      if (now - w.startedAt > 14 * DAY) break;
      const load = muscleLoad([w]);
      Object.keys(load).forEach((m) => { if (out[m] && out[m].last == null && load[m] >= 1) { out[m].last = w.startedAt; out[m].sets = load[m]; } });
    }
    Object.keys(out).forEach((m) => {
      const r = out[m];
      if (r.last == null) { r.state = 'rested'; r.ratio = 1; return; }
      const need = (RECOVER_H[m] || 48) * 3600e3 * (r.sets >= 6 ? 1 : r.sets >= 3 ? 0.8 : 0.6);
      r.hours = (now - r.last) / 3600e3;
      r.ratio = Math.min(1, (now - r.last) / need);
      r.readyAt = r.last + need;
      r.state = r.ratio >= 1 ? 'ready' : r.ratio >= 0.5 ? 'recovering' : 'fresh';
    });
    return out;
  }
  // the figure: just worked bright, recovering dimmer, ready green, rested plain
  const recoveryLevel = (r) => (r.state === 'fresh' ? 'l3' : r.state === 'recovering' ? (r.ratio >= 0.75 ? 'l1' : 'l2') : r.state === 'ready' ? 'l4' : 'l0');
  const agoText = (h) => (h < 20 ? 'today' : h < 44 ? 'yesterday' : Math.round(h / 24) + ' days ago');
  function recoveryWords(m, r) {
    if (r.state === 'rested') return MUSCLE_NAMES[m] + ' · not trained in two weeks';
    const left = Math.max(0, Math.ceil((r.readyAt - Date.now()) / 3600e3));
    return MUSCLE_NAMES[m] + ' · trained ' + agoText(r.hours) + ' · ' +
      (r.state === 'ready' ? 'ready to train' : 'ready in about ' + (left >= 24 ? Math.round(left / 24) + ' day' + (Math.round(left / 24) === 1 ? '' : 's') : left + ' h'));
  }
  /* What fits today: each routine scored by how ready the muscles it leans
     on are. The day's plan stays first unless what it trains is still
     recovering; then the routine that fits best is offered instead. */
  function routineFit(tpl, rec) {
    const prim = new Set();
    (tpl.exercises || []).forEach((e) => { if (!isCardio(e.exerciseId)) exerciseMuscles(e.exerciseId).p.forEach((m) => prim.add(m)); });
    const list = [...prim].filter((m) => rec[m]);
    if (!list.length) return null;
    const score = list.reduce((t, m) => t + rec[m].ratio, 0) / list.length;
    const notReady = list.filter((m) => rec[m].state === 'fresh' || rec[m].state === 'recovering');
    return { tpl, score, notReady, muscles: list };
  }
  function todaysAdvice() {
    if (state.activeWorkout || !state.workouts.length || isRestDay(dateKey())) return null;
    const rec = muscleRecovery();
    const planned = plannedFor(todayIndex());
    const trained = state.workouts.some((w) => dateKey(new Date(w.startedAt)) === dateKey());
    if (trained) return null;
    const fits = allTemplates().map((t) => routineFit(t, rec)).filter(Boolean).sort((a, b) => b.score - a.score);
    if (!fits.length) return null;
    const best = fits[0];
    const names = (ms) => ms.slice(0, 2).map((m) => MUSCLE_NAMES[m].toLowerCase()).join(' and ');
    if (planned && !planned.rest) {
      const mine = fits.find((f) => f.tpl.id === planned.id);
      if (mine && mine.notReady.length && best.tpl.id !== planned.id && best.score - mine.score > 0.2) {
        // the routine first: on a narrow screen the end of the line is what gets cut
        return { id: best.tpl.id, text: best.tpl.name + ' fits better, ' + names(mine.notReady.slice(0, 1)) + ' needs rest', alt: true };
      }
      if (mine && !mine.notReady.length) return { id: planned.id, text: planned.name + ' · ' + names(mine.muscles) + ' ready', alt: false };
      return null;
    }
    if (planned && planned.rest) return null;
    if (best.score < 0.75) return null;
    return { id: best.tpl.id, text: best.tpl.name + ' · ' + names(best.muscles) + ' rested', alt: true };
  }

  /* The figure: the 3D hologram (js/body3d.js) where the device can draw
     it, the flat map until then and wherever it cannot. The flat one is in
     the markup so there is never an empty card; the 3D one replaces it in
     the same frame once the model has loaded. */
  function muscleMapHTML(load, level, caption, key = 'week') {
    if (!window.BelaMuscleMap) return '';
    return '<div class="mm-wrap" data-caption="' + esc(caption) + '" data-key="' + esc(key) + '">' +
      '<div class="mm-stage">' + BelaMuscleMap.svg((m) => level(load[m] || 0), { label: 'Muscles worked' }) + '</div>' +
      '<div class="seg mm-face" id="mmFace-' + esc(key) + '" hidden>' +
        '<button class="on" data-face="front">Front</button><button data-face="back">Back</button></div>' +
      '<div class="mm-cap">' + esc(caption) + '</div>' +
      '<div class="mm-credit" hidden>' + (window.BelaBody3D ? esc(BelaBody3D.CREDIT) : '') + '</div>' +
    '</div>';
  }
  function muscleCaption(wrap, m, load, suffix, describe) {
    const cap = $('.mm-cap', wrap);
    if (!m) { cap.textContent = wrap.dataset.caption; return; }
    if (describe) { cap.textContent = describe(m); return; }
    cap.textContent = MUSCLE_NAMES[m] + ' · ' + fmtSets(load[m] || 0) + ' set' + ((load[m] || 0) === 1 ? '' : 's') + suffix;
  }
  /* tap a muscle and the line under the map names it and its sets */
  function wireMuscleMap(root, load, suffix, level, describe) {
    $$('.mm-wrap', root).forEach((wrap) => {
      wrap.addEventListener('click', (e) => {
        if (wrap.classList.contains('is-3d')) return;
        const part = e.target.closest('[data-m]');
        $$('.mm-m.is-picked', wrap).forEach((x) => x.classList.remove('is-picked'));
        if (!part) { muscleCaption(wrap, null); return; }
        const m = part.dataset.m;
        $$('[data-m="' + m + '"]', wrap).forEach((x) => x.classList.add('is-picked'));
        muscleCaption(wrap, m, load, suffix, describe);
        haptic('tap');
      });
      mountBody(wrap, load, suffix, level, describe);
    });
  }
  function mountBody(wrap, load, suffix, level, describe) {
    if (!window.BelaBody3D || !BelaBody3D.supported()) return;
    const stage = $('.mm-stage', wrap);
    const faceSeg = $('.mm-face', wrap);
    const levels = {};
    Object.keys(MUSCLE_NAMES).forEach((m) => { levels[m] = level(load[m] || 0); });
    let tip = null;
    BelaBody3D.mount(stage, {
      key: wrap.dataset.key,
      levels,
      onPick: (m) => { muscleCaption(wrap, m, load, suffix, describe); if (m) haptic('tap'); },
      onHover: (label, m, e) => {
        if (!label) { tip && tip.remove(); tip = null; return; }
        if (!tip) { tip = document.createElement('div'); tip.className = 'mm-tip'; stage.appendChild(tip); }
        const r = stage.getBoundingClientRect();
        tip.textContent = label;
        tip.style.left = (e.clientX - r.left) + 'px';
        tip.style.top = (e.clientY - r.top) + 'px';
      },
      // turned by hand: neither face is the one showing any more
      onTurn: () => $$('button', faceSeg).forEach((b) => b.classList.remove('on')),
    }).then((body) => {
      if (!wrap.isConnected) return;
      $('svg', stage)?.remove();
      wrap.classList.add('is-3d');
      faceSeg.hidden = false;
      $('.mm-credit', wrap).hidden = false;
      $$('button', faceSeg).forEach((b) => {
        b.addEventListener('click', () => {
          $$('button', faceSeg).forEach((x) => x.classList.toggle('on', x === b));
          body.face(b.dataset.face);
          haptic('tap');
        });
      });
      // the thumb measures the buttons, which were hidden until now
      const on = $('button.on', faceSeg);
      if (on) { on.classList.remove('on'); on.classList.add('on'); }
    }).catch(() => { /* this device keeps the flat map */ });
  }

  /* Where the week's work went. The app has always counted this and never
     said it: a muscle you have not touched in seven days is worth seeing
     before you plan the next session, not after. */
  let mbView = 'week';      // the Sets this week card: 'week' or 'recovery'
  function muscleBalanceHTML() {
    const counts = muscleSets7d();
    const groups = MUSCLE_GROUPS.filter((g) => g !== 'Cardio');
    const total = groups.reduce((t, g) => t + (counts[g] || 0), 0);
    if (!total) return '';
    const most = Math.max(...groups.map((g) => counts[g] || 0));
    const cutoff = weekStart();
    const load = muscleLoad(state.workouts.filter((w) => w.startedAt >= cutoff));
    const untouched = Object.keys(MUSCLE_NAMES).filter((m) => !load[m]).length;
    const recov = mbView === 'recovery';
    let map, legend;
    if (recov) {
      const rec = muscleRecovery();
      const lv = {};
      Object.keys(rec).forEach((m) => { lv[m] = recoveryLevel(rec[m]); });
      const healing = Object.keys(rec).filter((m) => rec[m].state === 'fresh' || rec[m].state === 'recovering');
      map = muscleMapHTML(lv, (x) => x || 'l0', healing.length
        ? (healing.length === 1 ? MUSCLE_NAMES[healing[0]] + ' is' : healing.length + ' muscles are') + ' still recovering — tap one'
        : 'Everything is rested — tap a muscle');
      legend = '<div class="mm-legend"><span><i class="l3"></i>Just trained</span><span><i class="l2"></i>Recovering</span><span><i class="l4"></i>Ready</span></div>';
    } else {
      map = muscleMapHTML(load, weekLevel, untouched ? untouched + ' muscle' + (untouched === 1 ? '' : 's') + ' not trained this week — tap one' : 'Every muscle trained this week');
      legend = '<div class="mm-legend"><span><i class="l1"></i>1–2</span><span><i class="l2"></i>3–5</span><span><i class="l3"></i>6–9</span><span><i class="l4"></i>10+ sets</span></div>';
    }
    return '<div class="card mb-card">' +
      '<div class="mb-head"><span class="micro">' + (recov ? 'Recovery' : 'Sets this week') + '</span>' +
        '<span class="wv-sub">' + plural(total, 'working set') + '</span></div>' +
      '<div class="seg mb-view" id="mbView"><button data-v="week" class="' + (recov ? '' : 'on') + '">This week</button>' +
        '<button data-v="recovery" class="' + (recov ? 'on' : '') + '">Recovery</button></div>' +
      map + legend +
      '<div class="mb-rows">' + groups.map((g) => {
        const n = counts[g] || 0;
        return '<div class="mb-row' + (n ? '' : ' is-none') + '">' +
          '<span class="mb-name">' + esc(g) + '</span>' +
          '<div class="mb-track"><div class="mb-fill" style="width:' + (most ? (n / most) * 100 : 0) + '%"></div></div>' +
          '<b class="mb-n">' + n + '</b></div>';
      }).join('') + '</div>' +
    '</div>';
  }

  /* ---- bodyweight stats & weekly chart ---- */
  function weightStats() {
    const ws = [...state.nutrition.weights].sort((a, b) => a.date.localeCompare(b.date));
    if (!ws.length) return null;
    const latest = ws[ws.length - 1];
    const since = (days) => {
      const d = new Date(); d.setDate(d.getDate() - days);
      return dateKey(d);
    };
    const last7 = ws.filter((w) => w.date >= since(6));
    const avg7 = last7.length ? last7.reduce((t, w) => t + w.value, 0) / last7.length : null;
    const range = (days) => {
      const rows = ws.filter((w) => w.date >= since(days));
      return rows.length >= 2 ? latest.value - rows[0].value : null;
    };
    return { latest, avg7, week: range(6), month: range(29) };
  }

  // 7-day line chart for the bodyweight card
  function weightWeekChart(week, u) {
    const pts = week.map((x, i) => (x.entry ? { i, v: x.entry.value } : null)).filter(Boolean);
    if (pts.length < 2) {
      return '<p class="bw-chart-empty">Log two or more days to see your trend.</p>';
    }
    const W = 300, H = 150, padL = 38, padR = 8, padT = 14, padB = 30;
    const vals = pts.map((p) => p.v);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    const span = Math.max(0.8, hi - lo);
    lo = lo - span * 0.25; hi = hi + span * 0.25;
    const x = (i) => padL + (i / 6) * (W - padL - padR);
    const y = (v) => padT + (1 - (v - lo) / (hi - lo)) * (H - padT - padB);
    const ticks = [hi, (hi + lo) / 2, lo];
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
    const area = `${line} L${x(pts[pts.length - 1].i).toFixed(1)},${(H - padB).toFixed(1)} L${x(pts[0].i).toFixed(1)},${(H - padB).toFixed(1)} Z`;
    const last = pts[pts.length - 1];
    return `
      <svg class="bw-chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Bodyweight this week">
        <defs><linearGradient id="bwFill" x1="0" y1="0" x2="0" y2="1">
          <stop class="bwf-a" offset="0%"/><stop class="bwf-b" offset="100%"/>
        </linearGradient></defs>
        ${ticks.map((t) => `
          <line class="bw-grid" x1="${padL}" x2="${W - padR}" y1="${y(t).toFixed(1)}" y2="${y(t).toFixed(1)}" stroke-dasharray="3 4"/>
          <text class="bw-ytick" x="${padL - 6}" y="${(y(t) + 3.5).toFixed(1)}" text-anchor="end">${t.toFixed(1)}</text>`).join('')}
        <path d="${area}" fill="url(#bwFill)"/>
        <path d="${line}" class="bw-line" fill="none"/>
        ${pts.slice(0, -1).map((p) => `<circle class="bw-pt" cx="${x(p.i).toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="3"/>`).join('')}
        <circle class="bw-pt-last-halo" cx="${x(last.i).toFixed(1)}" cy="${y(last.v).toFixed(1)}" r="7"/>
        <circle class="bw-pt-last" cx="${x(last.i).toFixed(1)}" cy="${y(last.v).toFixed(1)}" r="4"/>
        ${week.map((d, i) => `<text class="bw-xtick" x="${x(i).toFixed(1)}" y="${H - 6}" text-anchor="middle">${d.letter}</text>`).join('')}
      </svg>`;
  }

  // Profile picture: stored as a small square JPEG data URI in settings.avatar
  function avatarHTML(cls) {
    const name = (state.settings.name || '').trim();
    const initial = (name.charAt(0) || 'B').toUpperCase();
    return state.settings.avatar
      ? `<span class="${cls} has-photo"><img src="${esc(state.settings.avatar)}" alt="Profile picture"></span>`
      : `<span class="${cls}">${esc(initial)}</span>`;
  }
  function readAvatarFile(file, done) {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const size = 240;                       // square, plenty for a 46px circle
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = size;
        const ctx = canvas.getContext('2d');
        const scale = Math.max(size / img.width, size / img.height);
        const w = img.width * scale, h = img.height * scale;
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
        done(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = () => done(null);
      img.src = reader.result;
    };
    reader.onerror = () => done(null);
    reader.readAsDataURL(file);
  }

  /* a record marker in the app's own line style, not a colour emoji */
  const prIcon = (cls = 'pr-mark') =>
    '<span class="' + cls + '" aria-label="Personal record">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true">' +
        '<path d="M3.2 8.4l4.4 3.1L12 4.6l4.4 6.9 4.4-3.1-1.9 10.1H5.1Z"/>' +
      '</svg></span>';

  function toast(msg, html = false, action = null) {
    const root = $('#toastRoot');
    // one at a time: deleting a few things in a row used to stack a message
    // for each one until they filled the screen
    root.replaceChildren();
    const el = document.createElement('div');
    el.className = 'toast' + (html ? ' toast-rich' : '') + (action ? ' toast-action' : '');
    if (html) el.innerHTML = msg; else el.textContent = msg;
    let timer;
    if (action) {
      const b = document.createElement('button');
      b.className = 'toast-btn';
      b.textContent = action.label;
      b.addEventListener('click', () => { clearTimeout(timer); el.remove(); action.onClick(); });
      el.appendChild(b);
    }
    root.appendChild(el);
    timer = setTimeout(() => el.remove(), action ? 5200 : 2600);
  }

  /* Anything that throws work away offers it back for a few seconds. The
     snapshot is the whole document — it is small, and a partial one is how
     undo quietly restores half a thing. The workout in progress is not part of
     it: a set logged while the message is up must outlive the undo. */
  function undoable(message, fn) {
    const before = JSON.stringify(state);
    fn();
    save();
    render();
    haptic('tap');
    toast(message, false, {
      label: 'Undo',
      onClick: () => {
        const live = state.activeWorkout;
        state = normalize(JSON.parse(before), defaultState());
        state.activeWorkout = live;
        save();
        render();
        haptic('tick');
        toast('Put back');
      },
    });
  }
  /* The same for sets and exercises taken out of the workout in progress: only
     what went comes back, and what was logged since stays as it is. */
  function undoableInWorkout(message, fn) {
    const w = state.activeWorkout, rest = w.rest;
    const was = w.exercises.map((ex) => ({ ex, ss: ex.ss, sets: [...ex.sets] }));
    fn();
    // the rest a removed set had started goes with it
    if (w.rest && was.some(({ ex, sets }) => sets.some((st) => restIsFrom(w, st) && !(w.exercises.includes(ex) && ex.sets.includes(st))))) { w.rest = null; dropRestNote(); }
    save();
    render();
    haptic('tap');
    toast(message, false, {
      label: 'Undo',
      onClick: () => {
        if (state.activeWorkout !== w) return;
        w.exercises = [...was.map((x) => x.ex), ...w.exercises.filter((ex) => !was.some((x) => x.ex === ex))];
        was.forEach(({ ex, ss, sets }) => {
          ex.sets = [...sets, ...ex.sets.filter((st) => !sets.includes(st))];
          if (ss) ex.ss = ss; else delete ex.ss;
        });
        restBack(w, rest);
        save();
        render();
        haptic('tick');
        toast('Put back');
      },
    });
  }

  /* ---------------- bottom sheet ---------------- */

  function openSheet(title, bodyHtml, onMount) {
    const root = $('#sheetRoot');
    root.innerHTML = `
      <div class="sheet-backdrop">
        <div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}">
          <div class="sheet-grab"></div>
          <div class="sheet-head">
            <h3>${esc(title)}</h3>
            <button class="icon-btn" data-close aria-label="Close">
              <svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>
            </button>
          </div>
          <div class="sheet-body"></div>
        </div>
      </div>`;
    const body = $('.sheet-body', root);
    body.innerHTML = bodyHtml;
    const backdrop = $('.sheet-backdrop', root);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop || e.target.closest('[data-close]')) closeSheet();
    });
    armSheetDrag($('.sheet', root));
    if (!sheetHasEntry) { history.pushState({ t: 'sheet' }, ''); sheetHasEntry = true; }
    if (onMount) onMount(body);
  }

  /* The grab handle at the top of a sheet was decorative. It now drags: the
     sheet follows your thumb downwards and either flies out or springs back.
     Only the handle and the title bar start a drag, so a list inside the sheet
     still scrolls normally. */
  function armSheetDrag(sheet) {
    if (!sheet) return;
    const grip = [$('.sheet-grab', sheet), $('.sheet-head', sheet)].filter(Boolean);
    let startY = 0, dy = 0, dragging = false, startedAt = 0;
    const move = (e) => {
      if (!dragging) return;
      dy = Math.max(0, e.touches[0].clientY - startY);
      claimGesture();
      sheet.style.transform = 'translateY(' + dy + 'px)';
      sheet.style.transition = 'none';
    };
    const end = () => {
      if (!dragging) return;
      dragging = false;
      removeEventListener('touchmove', move);
      removeEventListener('touchend', end);
      const quick = Date.now() - startedAt < 350 && dy > 40;
      sheet.style.transition = '';
      if (dy > 110 || quick) {
        sheet.style.transform = 'translateY(110%)';
        haptic('tap');
        setTimeout(closeSheet, 130);
      } else {
        sheet.style.transform = '';
      }
    };
    grip.forEach((g) => g.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1 || e.target.closest('button')) return;
      dragging = true; startY = e.touches[0].clientY; dy = 0; startedAt = Date.now();
      addEventListener('touchmove', move, { passive: true });
      addEventListener('touchend', end, { passive: true });
    }, { passive: true }));
  }

  /* Press and hold. Cancels the moment the thumb travels, so it never fires
     while you are scrolling a list. */
  function longPress(el, fn) {
    let timer = null, sx = 0, sy = 0, fired = false;
    const cancel = () => { clearTimeout(timer); timer = null; };
    el.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      fired = false;
      sx = e.touches[0].clientX; sy = e.touches[0].clientY;
      timer = setTimeout(() => { fired = true; haptic('tick'); fn(e.target); }, 480);
    }, { passive: true });
    el.addEventListener('touchmove', (e) => {
      if (!timer) return;
      const t = e.touches[0];
      if (Math.abs(t.clientX - sx) > 10 || Math.abs(t.clientY - sy) > 10) cancel();
    }, { passive: true });
    el.addEventListener('touchend', cancel, { passive: true });
    el.addEventListener('touchcancel', cancel, { passive: true });
    // a hold with a mouse works too, and keeps the desktop tests honest
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); haptic('tick'); fn(e.target); });
    return () => fired;
  }

  /* Swipe a row to the left to delete it. The row follows the thumb, and the
     delete goes through the same undo as the button does. */
  function swipeToDelete(row, onDelete) {
    let sx = 0, sy = 0, dx = 0, live = false;
    row.dataset.swipeOwn = '';
    row.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      sx = e.touches[0].clientX; sy = e.touches[0].clientY; dx = 0; live = true;
      row.style.transition = 'none';
    }, { passive: true });
    row.addEventListener('touchmove', (e) => {
      if (!live) return;
      const t = e.touches[0];
      const ax = t.clientX - sx, ay = t.clientY - sy;
      if (Math.abs(ay) > Math.abs(ax)) { live = false; row.style.transform = ''; return; }
      if (Math.abs(ax) > 8) claimGesture();     // this drag is the row's, not the tab bar's
      dx = Math.min(0, ax);
      row.style.transform = 'translateX(' + dx + 'px)';
      row.classList.toggle('swipe-armed', dx < -80);
    }, { passive: true });
    row.addEventListener('touchend', () => {
      if (!live) return;
      live = false;
      row.style.transition = '';
      row.classList.remove('swipe-armed');
      if (dx < -80) { row.style.transform = 'translateX(-110%)'; onDelete(); }
      else row.style.transform = '';
    }, { passive: true });
  }
  /* Every destructive action asks here rather than through window.confirm,
     which renders as an unstyled system box titled with the domain name.
     onCancel lets a caller restore the sheet this one replaced. */
  function confirmAction({ title, message, confirm: label, cancel = 'Cancel', danger = true, onConfirm, onCancel }) {
    openSheet(title, '' +
      '<p class="confirm-msg">' + esc(message) + '</p>' +
      '<button class="btn ' + (danger ? 'btn-danger' : 'btn-primary') + '" id="cfYes">' + esc(label) + '</button>' +
      '<button class="btn btn-quiet" id="cfNo" style="margin-top:10px">' + esc(cancel) + '</button>',
    (body) => {
      $('#cfYes', body).addEventListener('click', () => { haptic(danger ? 'warn' : 'tap'); closeSheet(); onConfirm(); });
      $('#cfNo', body).addEventListener('click', () => {
        if (onCancel) { closeSheetNow(); onCancel(); } else closeSheet();
      });
    });
  }

  function closeSheetNow() { $('#sheetRoot').innerHTML = ''; }
  /* Closing a sheet should look like the opening, played backwards. The
     sheet's node leaves #sheetRoot at once — so to everything else in the app
     it is closed, exactly as before — and finishes its exit in a layer of its
     own that nothing can touch: no ids, inert, gone a quarter-second later. */
  function sheetOut() {
    const root = $('#sheetRoot');
    const bd = root.firstElementChild;
    if (!bd || reducedMotion()) { closeSheetNow(); return; }
    let ghosts = $('#sheetGhost');
    if (!ghosts) {
      ghosts = document.createElement('div');
      ghosts.id = 'sheetGhost';
      ghosts.setAttribute('aria-hidden', 'true');
      document.body.appendChild(ghosts);
    }
    $$('[id]', bd).forEach((el) => el.removeAttribute('id'));
    bd.inert = true;
    ghosts.appendChild(bd);
    root.replaceChildren();
    const sheet = $('.sheet', bd);
    void bd.offsetWidth;
    bd.classList.add('is-leaving');
    if (sheet) {
      sheet.style.transition = 'transform 0.26s var(--ease-emph), opacity 0.26s ease';
      sheet.style.transform = sheet.style.transform && sheet.style.transform !== 'none' ? sheet.style.transform : 'translateY(100%)';
    }
    setTimeout(() => bd.remove(), 280);
  }
  function closeSheet() {
    sheetOut();
    /* history.back() lands asynchronously. If a caller closes one sheet and
       opens another in the same tick — a confirmation that reopens settings,
       say — the pushState would be swallowed by the pending back(), leaving
       the layer count one short and the next back press walking out of the
       app. So only give the entry back once nothing has reopened. */
    queueMicrotask(() => {
      if ($('#sheetRoot').children.length) return;
      if (sheetHasEntry) { sheetHasEntry = false; skipPop++; history.back(); }
    });
  }

  /* ---------------- screen wake lock ----------------
     Phones lock while you rest, and a locked screen freezes the timer. Hold a
     wake lock for as long as the logger is open. */

  let wakeLock = null;
  async function holdWakeLock() {
    if (state.settings.keepAwake === false || !('wakeLock' in navigator) || wakeLock) return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } catch { wakeLock = null; }
  }
  function dropWakeLock() {
    if (!wakeLock) return;
    const l = wakeLock; wakeLock = null;
    l.release().catch(() => {});
  }
  /* ---------- full screen ----------
     The thin grey line under the status bar is drawn by the browser between
     the system bar and the page — nothing the app paints reaches it. Going
     full screen removes the bar, and the line with it. Android only grants
     this off a gesture, so a stored preference is re-applied on the first
     touch after the app opens. */
  function requestFullBleed() {
    const el = document.documentElement;
    if (document.fullscreenElement || !el.requestFullscreen) return;
    el.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
  }
  function exitFullBleed() {
    if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
  }
  /* ---------------- the window's own edges ----------------
     Android reports the status-bar and navigation-bar insets to the page, but
     not always by the first paint, and it can revise them a moment later. Every
     top padding in the stylesheet is measured from the top one, so when it
     changed from 40px to 0 the whole screen slid up — which is what was being
     seen as the page jumping after it opened.

     So the value is read once into --safe-top / --safe-bot and then held: it is
     allowed to grow, never to shrink, so nothing already on screen moves. A
     rotation genuinely changes the insets, so that starts the measurement over.
     The stylesheet keeps env() as its fallback, and is correct if none of this
     ever runs. */
  const insetProbe = (() => {
    const el = document.createElement('div');
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText = 'position:fixed;top:0;left:0;width:0;visibility:hidden;pointer-events:none;' +
      'padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom);';
    document.body.appendChild(el);
    return el;
  })();

  function latchSafeArea(afresh = false) {
    const root = document.documentElement;
    const cs = getComputedStyle(insetProbe);
    const held = (name) => (afresh ? 0 : parseFloat(getComputedStyle(root).getPropertyValue(name)) || 0);
    const seen = (v) => parseFloat(v) || 0;
    root.style.setProperty('--safe-top', Math.max(seen(cs.paddingTop), held('--safe-top')) + 'px');
    root.style.setProperty('--safe-bot', Math.max(seen(cs.paddingBottom), held('--safe-bot')) + 'px');
  }
  latchSafeArea();
  addEventListener('resize', () => latchSafeArea());
  addEventListener('orientationchange', () => setTimeout(() => latchSafeArea(true), 150));

  function armFullBleed() {
    if (!state.settings.fullscreen) return;
    const go = () => { requestFullBleed(); removeEventListener('pointerdown', go); };
    addEventListener('pointerdown', go);
  }

  function syncWakeLock() {
    if (state.activeWorkout && workoutOpen) holdWakeLock(); else dropWakeLock();
  }
  // the browser drops the lock whenever the page is hidden, so take it again
  addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') syncWakeLock();
  });

  /* ---------------- haptics ----------------
     One place for every buzz, so they stay in the same family and can be
     turned off in one switch. Anything the phone does not support is a no-op. */
  const BUZZ = {
    tap: 10,                        // a value changed under your thumb
    tick: 18,                       // something was completed
    done: [14, 40, 24],             // a whole thing finished — workout, day
    warn: [30, 60, 30],             // something was deleted or discarded
    alert: [200, 100, 200],         // rest is over, look at me
    pr: [25, 45, 25, 45, 120],      // a record
  };
  function haptic(kind = 'tap') {
    if (state.settings.haptics === false || !navigator.vibrate) return;
    try { navigator.vibrate(BUZZ[kind] || BUZZ.tap); } catch (e) { /* some browsers refuse */ }
  }

  /* ---------------- CSV ----------------
     The JSON backup is for putting this app back together. A spreadsheet —
     or the B.E.L.A app on a PC — wants rows, so the same data comes out flat
     as well: one line per set, per meal, per habit and day. */

  function toCsv(header, rows) {
    const cell = (v) => {
      const s = v == null ? '' : String(v);
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    return [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
  }

  function downloadFile(name, text, type = 'text/csv') {
    const blob = new Blob([text], { type: type + ';charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function workoutsCsv() {
    const rows = [];
    [...state.workouts].reverse().forEach((w) => {
      const d = new Date(w.startedAt);
      w.exercises.forEach((ex) => {
        const info = exerciseById(ex.exerciseId);
        const cardio = isCardio(ex.exerciseId);
        ex.sets.forEach((s, i) => {
          if (!s.done) return;
          /* A treadmill set keeps minutes where a barbell keeps reps and
             kilometres where it keeps kilos. Writing those out under "weight
             (kg)" and calling their product volume was a lie in a file meant
             to be read by something else. */
          rows.push([
            dateKey(d), d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }),
            w.name, info?.name ?? ex.exerciseId, info?.muscle ?? '', info?.equipment ?? '',
            i + 1, s.type || 'N',
            cardio ? '' : (s.weight ?? ''), cardio ? '' : unit(),
            cardio ? '' : (s.reps ?? ''),
            cardio ? (s.reps ?? '') : '',
            cardio ? (s.weight ?? '') : '',
            cardio ? (s.kmh ?? '') : '',
            cardio ? (s.incl ?? '') : '',
            s.rpe ?? '', s.pr ? 'yes' : '',
            cardio ? '' : Math.round((Number(s.weight) || 0) * (Number(s.reps) || 0)),
            w.note || '',
          ]);
        });
      });
    });
    return toCsv(['date', 'time', 'workout', 'exercise', 'muscle', 'equipment', 'set', 'type',
      'weight', 'unit', 'reps', 'minutes', 'km', 'kmh', 'incline_pct', 'rpe', 'record', 'volume', 'note'], rows);
  }

  function mealsCsv() {
    const rows = [...state.nutrition.meals]
      .sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')))
      .map((m) => [m.date, m.slot || '', m.time || '', m.name,
        Math.round(m.kcal || 0), round1(m.protein || 0), round1(m.carbs || 0), round1(m.fat || 0),
        m.amount ?? '', m.base ? m.base.unit : '']);
    return toCsv(['date', 'meal', 'time', 'food', 'kcal', 'protein', 'carbs', 'fat', 'amount', 'unit'], rows);
  }

  function bodyCsv() {
    const rows = [...state.nutrition.weights]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((w) => [w.date, round1(w.value), unit()]);
    (state.nutrition.measurements || []).forEach((m) => rows.push([m.date, round1(m.value), m.name || 'measurement']));
    return toCsv(['date', 'value', 'what'], rows);
  }

  function habitsCsv() {
    const rows = [];
    const log = state.habitLog || {};
    Object.keys(log).sort().forEach((day) => {
      habitsList().forEach((h) => {
        const value = habitValue(h.id, day);
        if (!value && !habitDueOn(h, day)) return;
        rows.push([day, h.name, value, habitTarget(h), habitUnit(h) || '',
          habitDueOn(h, day) ? 'yes' : 'no', habitDone(h, day) ? 'yes' : 'no']);
      });
    });
    return toCsv(['date', 'habit', 'value', 'target', 'unit', 'due', 'done'], rows);
  }

  function openCsvSheet() {
    const files = [
      ['workouts', 'Workouts', 'one row per logged set', workoutsCsv],
      ['meals', 'Meals', 'one row per food logged', mealsCsv],
      ['bodyweight', 'Bodyweight', 'every weigh-in and measurement', bodyCsv],
      ['habits', 'Habits', 'one row per habit per day', habitsCsv],
    ];
    openSheet('Export as CSV', '' +
      '<p class="confirm-msg">Rows a spreadsheet can read. The JSON backup is still the one to use for restoring the app.</p>' +
      '<div class="menu-list">' +
        files.map(([id, name, sub]) => '<button class="menu-item csv-item" data-csv="' + id + '">' +
          '<span><b>' + name + '</b><i>' + sub + '</i></span></button>').join('') +
      '</div>',
    (body) => {
      body.addEventListener('click', (e) => {
        const b = e.target.closest('[data-csv]');
        if (!b) return;
        const file = files.find((f) => f[0] === b.dataset.csv);
        if (!file) return;
        const text = file[3]();
        const lines = text.trim().split('\r\n').length - 1;
        if (!lines) { toast('Nothing logged there yet'); return; }
        downloadFile('bela-' + file[0] + '-' + dateKey() + '.csv', text);
        haptic('tick');
        toast(lines + (lines === 1 ? ' row saved' : ' rows saved'));
      });
    });
  }

  /* ---------------- first run ----------------
     A fresh install knows nothing: no name, no weight, no targets, no plan,
     and every screen shows zeroes. Three short steps fix that, and it never
     appears again — Settings keeps a way back to it. */

  let setupStep = 0;
  const setupDraft = {};

  function needsSetup() {
    const s = state.settings;
    if (s.setupDone) return false;
    // anything already logged means this is not a fresh install
    return !s.name && !state.workouts.length && !state.nutrition.meals.length && !state.nutrition.weights.length;
  }

  /* Rough, honest starting points rather than blanks: about 31 kcal per kg,
     2 g of protein and 0.9 g of fat per kg, carbohydrate takes the rest. */
  function suggestTargets(weightKg) {
    const w = Number(weightKg) || 75;
    const kcal = Math.round((w * 31) / 50) * 50;
    const protein = Math.round(w * 2);
    const fat = Math.round(w * 0.9);
    const carbs = Math.max(0, Math.round((kcal - protein * 4 - fat * 9) / 4));
    return { kcal, protein, carbs, fat };
  }

  const SETUP_SPLITS = [
    { id: 'none', name: 'Not yet', sub: 'Set it later', days: [] },
    { id: 'full', name: 'Full body', sub: '3 days · Mon, Wed, Fri', days: [['tpl-full', 0], ['tpl-full', 2], ['tpl-full', 4]] },
    { id: 'ppl', name: 'Push · Pull · Legs', sub: '3 days · Mon, Wed, Fri',
      days: [['tpl-push', 0], ['tpl-pull', 2], ['tpl-legs', 4]] },
    { id: 'ppl6', name: 'Push · Pull · Legs ×2', sub: '6 days · Mon to Sat',
      days: [['tpl-push', 0], ['tpl-pull', 1], ['tpl-legs', 2], ['tpl-push', 3], ['tpl-pull', 4], ['tpl-legs', 5]] },
    { id: 'ul', name: 'Upper · Lower', sub: '4 days · Mon, Tue, Thu, Fri',
      days: [['tpl-push', 0], ['tpl-legs', 1], ['tpl-pull', 3], ['tpl-legs', 4]] },
  ];

  function openSetup() {
    setupStep = 0;
    Object.assign(setupDraft, {
      name: state.settings.name || '',
      unit: state.settings.unit || 'kg',
      weight: '',
      goal: '',
      split: 'none',
      ...suggestTargets(75),
      touchedTargets: false,
    });
    paintSetup();
  }

  function setupSaveAndClose() {
    const s = state.settings;
    s.name = String(setupDraft.name || '').trim();
    s.unit = setupDraft.unit;
    s.setupDone = true;
    const w = Number(setupDraft.weight);
    if (w > 0) {
      const today = dateKey();
      state.nutrition.weights = state.nutrition.weights.filter((x) => x.date !== today);
      state.nutrition.weights.push({ date: today, value: roundWeight(w) });
    }
    const goal = Number(setupDraft.goal);
    if (goal > 0) s.goalWeight = roundWeight(goal);
    state.nutrition.targets = {
      kcal: Math.max(0, Math.round(Number(setupDraft.kcal) || 0)),
      protein: Math.max(0, Math.round(Number(setupDraft.protein) || 0)),
      carbs: Math.max(0, Math.round(Number(setupDraft.carbs) || 0)),
      fat: Math.max(0, Math.round(Number(setupDraft.fat) || 0)),
    };
    const split = SETUP_SPLITS.find((x) => x.id === setupDraft.split);
    if (split && split.days.length) {
      const week = [null, null, null, null, null, null, null];
      split.days.forEach(([tpl, i]) => { week[i] = tpl; });
      // the days it does not cover are rest days, so habits know the difference
      state.schedule = week.map((x) => x || 'rest');
    }
    save();
    closeSheet();
    render();
    haptic('done');
    toast(s.name ? 'Ready, ' + s.name : 'Ready');
  }

  function skipSetup() {
    state.settings.setupDone = true;
    save();
    closeSheet();
  }

  function paintSetup() {
    const u = setupDraft.unit;
    const dots = '<div class="su-dots">' + [0, 1, 2].map((i) =>
      '<span class="' + (i === setupStep ? 'on' : '') + '"></span>').join('') + '</div>';

    const step1 = '' +
      '<p class="confirm-msg">A few things and the app is yours. All of it can be changed later.</p>' +
      '<div class="field"><label for="suName">What should it call you?</label>' +
        '<input id="suName" type="text" autocomplete="given-name" placeholder="Your name" value="' + esc(setupDraft.name) + '"></div>' +
      '<div class="field"><label>Weights in</label>' +
        '<div class="seg" id="suUnit">' +
          ['kg', 'lb'].map((k) => '<button data-u="' + k + '" class="' + (k === u ? 'is-on' : '') + '">' + k + '</button>').join('') +
        '</div></div>' +
      '<div class="field"><label for="suWeight">What do you weigh now? (' + u + ')</label>' +
        '<input id="suWeight" type="number" inputmode="decimal" min="0" step="' + WEIGHT_STEP + '" placeholder="' + (u === 'kg' ? '78.5' : '173') + '" value="' + esc(setupDraft.weight) + '"></div>';

    const step2 = '' +
      '<p class="confirm-msg">Where you are heading, and what a day should look like.</p>' +
      '<div class="field"><label for="suGoal">Goal weight (' + u + ')</label>' +
        '<input id="suGoal" type="number" inputmode="decimal" min="0" step="' + WEIGHT_STEP + '" placeholder="optional" value="' + esc(setupDraft.goal) + '"></div>' +
      '<p class="su-note" id="suNote">Worked out from your weight — change anything that looks wrong.</p>' +
      '<div class="macro-fields">' +
        '<div class="field"><label for="suKcal">Calories</label><input id="suKcal" type="number" inputmode="numeric" min="0" value="' + setupDraft.kcal + '"></div>' +
        '<div class="field"><label for="suProtein">Protein</label><input id="suProtein" type="number" inputmode="numeric" min="0" value="' + setupDraft.protein + '"></div>' +
        '<div class="field"><label for="suCarbs">Carbs</label><input id="suCarbs" type="number" inputmode="numeric" min="0" value="' + setupDraft.carbs + '"></div>' +
        '<div class="field"><label for="suFat">Fat</label><input id="suFat" type="number" inputmode="numeric" min="0" value="' + setupDraft.fat + '"></div>' +
      '</div>';

    const step3 = '' +
      '<p class="confirm-msg">Pick a week and the plan fills itself in. Any day can be changed on the Workouts page.</p>' +
      '<div class="su-splits" id="suSplits">' +
        SETUP_SPLITS.map((s) => '<button class="su-split ' + (s.id === setupDraft.split ? 'is-on' : '') + '" data-split="' + s.id + '">' +
          '<b>' + esc(s.name) + '</b><i>' + esc(s.sub) + '</i></button>').join('') +
      '</div>';

    const body = [step1, step2, step3][setupStep] + dots +
      '<button class="btn btn-primary" id="suNext" style="margin-top:14px">' + (setupStep === 2 ? 'Start' : 'Next') + '</button>' +
      (setupStep === 0
        ? '<button class="btn btn-quiet" id="suSkip" style="margin-top:10px">Skip for now</button>'
        : '<button class="btn btn-quiet" id="suBack" style="margin-top:10px">Back</button>');

    openSheet(['Welcome', 'Your day', 'Your week'][setupStep], body, (el) => {
      if (setupStep === 0) {
        $('#suName', el).addEventListener('input', (e) => { setupDraft.name = e.target.value; });
        $('#suWeight', el).addEventListener('input', (e) => { setupDraft.weight = e.target.value; });
        $$('#suUnit button', el).forEach((b) => b.addEventListener('click', () => {
          setupDraft.unit = b.dataset.u;
          $$('#suUnit button', el).forEach((x) => x.classList.toggle('is-on', x === b));
          paintSetup();          // the labels carry the unit, so redraw the step
        }));
        $('#suSkip', el).addEventListener('click', skipSetup);
      } else if (setupStep === 1) {
        $('#suGoal', el).addEventListener('input', (e) => { setupDraft.goal = e.target.value; });
        ['kcal', 'protein', 'carbs', 'fat'].forEach((k) => {
          const id = '#su' + k.charAt(0).toUpperCase() + k.slice(1);
          $(id, el).addEventListener('input', (e) => { setupDraft[k] = e.target.value; setupDraft.touchedTargets = true; });
        });
      } else {
        $$('#suSplits .su-split', el).forEach((b) => b.addEventListener('click', () => {
          setupDraft.split = b.dataset.split;
          $$('#suSplits .su-split', el).forEach((x) => x.classList.toggle('is-on', x === b));
          haptic('tap');
        }));
      }
      const back = $('#suBack', el);
      if (back) back.addEventListener('click', () => { setupStep -= 1; paintSetup(); });
      $('#suNext', el).addEventListener('click', () => {
        if (setupStep === 0 && !setupDraft.touchedTargets) {
          // the suggestion follows the weight until it is edited by hand
          const kg = setupDraft.unit === 'kg' ? Number(setupDraft.weight) : Number(setupDraft.weight) / LB_PER_KG;
          Object.assign(setupDraft, suggestTargets(kg || 75));
        }
        if (setupStep === 2) { setupSaveAndClose(); return; }
        setupStep += 1;
        paintSetup();
      });
    });
  }

  /* ---------------- native shell ----------------
     The same code runs as a web app and, wrapped in Capacitor, as an installed
     Android app. Where the browser is limited — a notification that cannot be
     marked ongoing, and one that always carries the address it came from — the
     native build uses Android's own, and everything else is identical. */

  const native = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  const nativePlugin = (name) => (window.Capacitor && window.Capacitor.Plugins ? window.Capacitor.Plugins[name] : null);
  const WK_NOTE_ID = 8801;

  async function nativeNotifyAllowed() {
    const LN = nativePlugin('LocalNotifications');
    if (!LN) return false;
    try {
      const now = await LN.checkPermissions();
      if (now.display === 'granted') return true;
      const asked = await LN.requestPermissions();
      return asked.display === 'granted';
    } catch (e) { return false; }
  }

  async function nativeShowWorkoutNote(lines) {
    const LN = nativePlugin('LocalNotifications');
    if (!LN) return;
    try {
      await LN.schedule({
        notifications: [{
          id: WK_NOTE_ID,
          title: lines.title,
          body: lines.body,
          ongoing: true,          // Android will not let it be swiped away
          autoCancel: false,
          ...(lines.actions ? { actionTypeId: lines.actions } : {}),
          smallIcon: 'ic_stat_bela',
          channelId: 'workout',
        }],
      });
    } catch (e) { /* the shell may be older than the plugin */ }
  }

  async function nativeClearWorkoutNote() {
    const LN = nativePlugin('LocalNotifications');
    if (!LN) return;
    /* cancel() only stops one that has not fired yet. This one has — it is
       sitting in the shade, marked ongoing — so it also has to be removed as
       a delivered notification, or finishing the workout leaves it there. */
    try { await LN.cancel({ notifications: [{ id: WK_NOTE_ID }] }); } catch (e) { /* nothing queued */ }
    try {
      if (LN.getDeliveredNotifications && LN.removeDeliveredNotifications) {
        const d = await LN.getDeliveredNotifications();
        const ours = (d.notifications || []).filter((n) => Number(n.id) === WK_NOTE_ID);
        if (ours.length) await LN.removeDeliveredNotifications({ notifications: ours });
      } else if (LN.removeAllDeliveredNotifications) {
        await LN.removeAllDeliveredNotifications();   // this app only ever posts the one
      }
    } catch (e) { /* nothing delivered */ }
  }

  /* A quiet channel, so the notification never makes a sound or a heads-up
     banner — it is a status line, not an alert. */
  async function nativeChannel() {
    const LN = nativePlugin('LocalNotifications');
    if (!LN || !LN.createChannel) return;
    try {
      await LN.createChannel({
        id: 'workout', name: 'Workout in progress',
        description: 'Shows the exercise and set while a session is running',
        importance: 2, visibility: 1, sound: '', vibration: false,
      });
      await LN.createChannel({
        id: 'habits', name: 'Habit reminders',
        description: 'A nudge at the time you chose, on the days a habit is due',
        importance: 3, visibility: 1, vibration: true,
      });
      // the end of a rest is the opposite: it should reach you
      await LN.createChannel({
        id: 'rest', name: 'Rest timer',
        description: 'Tells you when the rest between sets is over',
        importance: 4, visibility: 1, vibration: true,
      });
    } catch (e) { /* channels are Android-only */ }
  }
  if (native()) nativeChannel();

  /* ---------------- the feed from the PC ----------------
     The desktop app posts a line whenever something is worth interrupting
     a day for. js/bela-feed.js reads the relay and keeps the copy; this is
     only the wiring: where the settings live, what counts as a poll, and
     how the app raises its own notification.

     The settings sit in their own key rather than in `state`, for the same
     reason the PC pairing does — where the phone reads its messages from is
     this phone's business, not a record to be merged onto the PC. */
  const FEED_CFG_KEY = 'bela-feed-cfg';
  function feedCfg() {
    try { return JSON.parse(localStorage.getItem(FEED_CFG_KEY)) || {}; }
    catch (e) { return {}; }
  }
  function setFeedCfg(next) {
    try { localStorage.setItem(FEED_CFG_KEY, JSON.stringify(next)); } catch (e) { /* full */ }
  }

  const feed = (window.BelaFeed ? window.BelaFeed.create({
    notifier: {
      allowed: nativeNotifyAllowed,
      createChannel: (ch) => {
        const LN = nativePlugin('LocalNotifications');
        return LN && LN.createChannel ? LN.createChannel(ch) : null;
      },
      schedule: (p) => {
        const LN = nativePlugin('LocalNotifications');
        return LN ? LN.schedule(p) : null;
      },
    },
    /* A message arriving while the app is open should show up without
       waiting for the next thing that happens to redraw the screen. */
    onChange: () => { feedBadge(); if (currentTab === 'bela') render(); },
  }) : null);

  let feedBusy = false;
  async function feedPoll(opts) {
    const cfg = feedCfg();
    if (!feed || !cfg.topic || feedBusy) return null;
    feedBusy = true;
    try { return await feed.poll(cfg, opts || {}); }
    finally { feedBusy = false; }
  }

  /* The tab keeps a dot while something is unread. It is painted directly
     rather than through render(), so a message landing mid-workout does not
     rebuild the screen underneath you. */
  function feedBadge() {
    const b = document.getElementById('belaTabDot');
    if (!b) return;
    const n = feed ? feed.unread() : 0;
    b.hidden = !(n > 0 && currentTab !== 'bela');
    b.textContent = n > 9 ? '9+' : String(n);
  }

  (function armFeed() {
    if (!feed) return;
    /* Polling only runs while the app is up: on open, whenever it comes back
       to the front, and every few minutes in between. Android suspends this
       the moment the app is not in front, which is why the relay's own app
       stays subscribed as well — that one is the copy that always arrives. */
    const A = nativePlugin('App');
    if (A && A.addListener) A.addListener('appStateChange', (s) => { if (s && s.isActive) feedPoll(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) feedPoll(); });
    setInterval(() => { if (!document.hidden) feedPoll(); }, 5 * 60 * 1000);
    /* The first poll after a topic is entered is a day of history in one
       answer. Keep it, show it, say nothing — nobody wants nine
       notifications for things that already happened. */
    /* A tap on one of its notifications lands on the feed, not on Home. */
    const LN = nativePlugin('LocalNotifications');
    if (LN && LN.addListener) {
      LN.addListener('localNotificationActionPerformed', (e) => {
        const x = e && e.notification && e.notification.extra;
        if (x && x.belaId) { window.scrollTo(0, 0); goTab('bela'); }
      });
    }
    const firstEver = !feed.lastPollAt();
    setTimeout(() => { feedPoll({ notify: !firstEver }).then(feedBadge); }, 1500);
  })();

  /* Kinds and titles come from the module, so they are tested; the filter
     the Info page is showing lives here, with the rest of what is on screen. */
  const feedKind = (m) => window.BelaFeed.kindOf(m.title);
  const feedTitle = (m) => window.BelaFeed.displayTitle(m.title);
  const feedFirstLine = (m) => ((m.body || '').split('\n')[0] || feedTitle(m));
  const KIND_LABEL = { brief: 'Brief', alert: 'Alert', review: 'Review', job: 'Job', note: 'Note' };
  const FEED_FILTERS = [['all', 'All'], ['brief', 'Briefs'], ['alert', 'Alerts'], ['review', 'Reviews']];
  let feedFilter = 'all';
  let feedLastTab = null;

  /* Relative for the first day, then the date — a feed is read by when, not
     by exactly when. */
  function feedWhen(at) {
    const mins = Math.floor((Date.now() - at) / 60000);
    if (mins < 1) return 'now';
    if (mins < 60) return mins + 'm';
    if (mins < 60 * 24) return Math.floor(mins / 60) + 'h';
    return fmtShortDate(at);
  }

  /* Inside the tab the day is already a heading, so an older message shows
     the clock instead of repeating the date next to its title. */
  const feedClock = (at) => new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

  /* Android's back gesture. Without this the shell closes the app on the
     first swipe, which would end a session you are in the middle of. Instead
     it walks back through the layers the app already pushed, and at the top
     it puts the app in the background the way every other app does — the
     workout keeps running. */
  if (native()) {
    const App = nativePlugin('App');
    if (App && App.addListener) {
      App.addListener('backButton', ({ canGoBack }) => {
        if (canGoBack) history.back();
        else if (App.minimizeApp) App.minimizeApp();
      });
    }
  }

  /* ---------------- sync with the PC app ----------------
     Both copies hold the whole document and both run the same merge (js/sync.js),
     so a sync is one round trip: send what this phone has, the PC merges it with
     what it has, and sends back the answer. Nothing is uploaded anywhere — it
     goes straight across your own network to your own machine.

     The address and the pairing code are deliberately kept out of the document:
     they belong to this device, and syncing them would mean the PC could
     overwrite the phone's idea of where the PC is. */

  const SYNC_CFG_KEY = 'bela-sync-pc';
  const SYNC_PORT = 8765;

  function pcCfg() {
    try { return { host: '', code: '', ...(JSON.parse(localStorage.getItem(SYNC_CFG_KEY)) || {}) }; }
    catch (e) { return { host: '', code: '' }; }
  }
  function pcCfgSave(patch) {
    const next = { ...pcCfg(), ...patch };
    try { localStorage.setItem(SYNC_CFG_KEY, JSON.stringify(next)); } catch (e) { /* full */ }
    return next;
  }
  /* "192.168.1.20", "192.168.1.20:9000" and a full address all mean the same
     thing to someone typing it in a hurry. */
  function pcBase(host) {
    let h = String(host || '').trim().replace(/\/+$/, '');
    if (!h) return '';
    if (!/^https?:\/\//i.test(h)) h = 'http://' + h;
    if (!/:\d+$/.test(h.replace(/^https?:\/\//i, ''))) h += ':' + SYNC_PORT;
    return h;
  }
  /* A page served over https cannot talk to a plain-http machine on your
     network — the browser blocks it before it leaves. The installed app can,
     which is the whole reason it exists. */
  function pcReachable() {
    if (native()) return true;
    return location.protocol !== 'https:';
  }

  async function pcFetch(path, init, ms = 12000) {
    const cfg = pcCfg();
    const base = pcBase(cfg.host);
    if (!base) throw new Error('No address set');
    const ctrl = new AbortController();
    const bell = setTimeout(() => ctrl.abort(), ms);
    try {
      return await fetch(base + path, {
        ...init,
        signal: ctrl.signal,
        headers: { 'content-type': 'application/json', 'x-bela-code': cfg.code || '', ...(init && init.headers) },
      });
    } finally { clearTimeout(bell); }
  }

  async function pcPing() {
    const res = await pcFetch('/bela/ping', { method: 'GET' }, 6000);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    if (data.app !== 'bela') throw new Error('Something else is answering on that port');
    return data;
  }

  let syncing = false;
  let syncAt = 0;
  async function syncNow(opts = {}) {
    const quiet = !!opts.quiet;
    const cfg = pcCfg();
    if (!cfg.host) { if (!quiet) toast('Set the PC address first'); return false; }
    if (!pcReachable()) {
      if (!quiet) toast('The website cannot reach your PC — use the installed app');
      return false;
    }
    if (syncing) return false;
    syncing = true;
    renderSyncState();
    try {
      const res = await pcFetch('/bela/sync', {
        method: 'POST',
        body: JSON.stringify({
          protocol: BelaSync.PROTOCOL,
          device: BelaSync.meta(state).device,
          doc: BelaSync.outgoing(state),
        }),
      }, 20000);
      if (res.status === 401 || res.status === 403) throw new Error('The pairing code does not match');
      if (!res.ok) throw new Error('The PC answered ' + res.status);
      const data = await res.json();
      if (!data || !data.doc) throw new Error('The PC sent nothing back');

      const live = state.activeWorkout;
      const me = BelaSync.meta(state).device;
      state = normalize(data.doc, defaultState());
      state.activeWorkout = live;          // a session in your hand is not up for merging
      BelaSync.meta(state).device = me;    // the merged document arrives wearing the PC's name
      syncShadow = BelaSync.snapshot(state);
      save();
      syncAt = Date.now();
      planFetch({ quiet: true });   /* the plan travels with the gym data */
      const t = data.tally || {};
      pcCfgSave({ last: syncAt, lastNote: describeTally(t) });
      applyTheme();
      render();
      renderSyncState();
      if (!quiet) toast(describeTally(t));
      return true;
    } catch (err) {
      const raw = String(err && err.message || err);
      /* "Failed to fetch" is what a browser says for everything from the wrong
         address to the PC being asleep. Say the useful version of it. */
      const why = raw === 'Failed to fetch' || /abort|timed? ?out|network/i.test(raw)
        ? 'Could not reach the PC — is B.E.L.A open on it and on the same Wi-Fi?'
        : raw;
      pcCfgSave({ lastError: why, lastErrorAt: Date.now() });
      if (!quiet) toast(why);
      renderSyncState();
      return false;
    } finally {
      syncing = false;
      renderSyncState();
    }
  }
  function describeTally(t) {
    const bits = [];
    if (t.added) bits.push(t.added + ' new');
    if (t.updated) bits.push(t.updated + ' updated');
    if (t.removed) bits.push(t.removed + ' removed');
    return bits.length ? 'Synced — ' + bits.join(', ') : 'Synced — already the same';
  }

  /* Sync when the app comes back to the front, but not more than once a
     minute, and never while a set is being logged. */
  function syncIfIdle() {
    const cfg = pcCfg();
    if (!cfg.host || !cfg.auto) return;
    if (Date.now() - syncAt < 60000) return;
    if (state.activeWorkout) return;
    syncNow({ quiet: true });
  }
  addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') syncIfIdle();
  });

  /* ================= KEEPING THE APP UP TO DATE ================= */
  /* The website updates itself: the service worker fetches the new files and
     offers a restart. The installed Android app cannot do that — its files are
     sealed inside the APK — so instead it asks GitHub whether a newer release
     exists and points you at it. Installing over the top keeps everything,
     because every build is signed with the same key. */

  const isNative = () => !!(window.Capacitor && (window.Capacitor.isNativePlatform
    ? window.Capacitor.isNativePlatform() : true));
  const RELEASE_API = 'https://api.github.com/repos/rjotko-dotcom/B.E.L.A-gym-app/releases/latest';
  const RELEASE_PAGE = 'https://github.com/rjotko-dotcom/B.E.L.A-gym-app/releases/latest';
  const UPDATE_GAP = 6 * 60 * 60 * 1000;      // asking more often than this is rude

  const versionParts = (v) => String(v || '').replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
  function isNewer(there, here) {
    const a = versionParts(there), b = versionParts(here);
    for (let i = 0; i < 3; i++) {
      if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
    }
    return false;
  }

  async function latestRelease() {
    const res = await fetch(RELEASE_API, { headers: { accept: 'application/vnd.github+json' } });
    if (!res.ok) throw new Error('GitHub said ' + res.status);
    const data = await res.json();
    const apk = (data.assets || []).find((a) => /\.apk$/i.test(a.name || ''));
    return {
      version: String(data.tag_name || '').replace(/^v/, ''),
      url: (apk && apk.browser_download_url) || data.html_url || RELEASE_PAGE,
    };
  }

  /* The download has to leave the app. Inside its own WebView Android will not
     offer to install what comes back; in the browser it will. */
  function openOutside(url) {
    try { window.open(url, '_blank'); } catch (e) { location.href = url; }
  }

  async function checkForUpdate(quiet = true) {
    if (!quiet) toast('Looking for a newer version…');
    try {
      const rel = await latestRelease();
      if (!isNewer(rel.version, APP_VERSION)) {
        if (!quiet) toast('You are on the newest version (' + APP_VERSION + ')');
        return null;
      }
      toast('Version ' + rel.version + ' is out', false,
        { label: 'Get it', onClick: () => openOutside(rel.url) });
      return rel;
    } catch (e) {
      if (!quiet) toast('Could not reach GitHub — check your connection');
      return null;
    }
  }

  /* Only the installed app needs this, only every few hours, and never in the
     first seconds of a cold start where it would talk over the opening mark. */
  function checkForUpdateSoon() {
    if (!isNative()) return;
    let last = 0;
    try { last = Number(localStorage.getItem('bela-update-check')) || 0; } catch (e) { /* private mode */ }
    if (Date.now() - last < UPDATE_GAP) return;
    try { localStorage.setItem('bela-update-check', String(Date.now())); } catch (e) { /* fine */ }
    setTimeout(() => checkForUpdate(true), 2600);
  }

  /* The screen where you point the phone at the PC. */
  function openPcSync() {
    const cfg = pcCfg();
    openSheet('Sync with the PC app', `
      <p class="muted" style="margin-top:0">Your PC and your phone keep the same
      workouts, meals and habits. Nothing goes to the internet — the phone talks
      straight to your computer over your own Wi-Fi.</p>
      <div class="field">
        <label for="pcHost">PC address</label>
        <input id="pcHost" type="text" inputmode="url" autocapitalize="off" autocorrect="off"
               spellcheck="false" placeholder="192.168.1.20" value="${esc(cfg.host || '')}">
        <i class="field-hint">B.E.L.A on the PC shows this on its sync screen. Port ${SYNC_PORT} unless you say otherwise.</i>
      </div>
      <div class="field">
        <label for="pcCode">Pairing code</label>
        <input id="pcCode" type="text" inputmode="numeric" autocapitalize="off" autocorrect="off"
               spellcheck="false" placeholder="6 digits" value="${esc(cfg.code || '')}">
      </div>
      <label class="switch-row">
        <span><b>Sync on its own</b><i>Whenever you open the app, if the PC is there</i></span>
        <input type="checkbox" id="pcAuto" ${cfg.auto ? 'checked' : ''}>
      </label>
      <div class="note-state" id="pcState"><span id="pcWhy">…</span></div>
      <div class="btn-row" style="margin-top:8px">
        <button class="btn btn-quiet" id="pcTest">Test connection</button>
        <button class="btn btn-primary" id="pcSync">Sync now</button>
      </div>
      <p class="muted" style="margin-top:14px">If a workout is running it stays on
      this phone until you finish it — nothing half-logged gets sent.</p>
    `, (body) => {
      const host = $('#pcHost', body), code = $('#pcCode', body);
      host.addEventListener('change', () => { pcCfgSave({ host: host.value.trim() }); renderSyncState(); });
      code.addEventListener('change', () => { pcCfgSave({ code: code.value.trim() }); renderSyncState(); });
      $('#pcAuto', body).addEventListener('change', (e) => pcCfgSave({ auto: e.target.checked }));
      $('#pcTest', body).addEventListener('click', async () => {
        pcCfgSave({ host: host.value.trim(), code: code.value.trim() });
        const why = $('#pcWhy', body);
        why.textContent = 'Looking for it…';
        try {
          const info = await pcPing();
          why.textContent = 'Found ' + (info.name || 'your PC') + '.';
          haptic('tick');
        } catch (err) {
          why.textContent = !pcReachable()
            ? 'The website cannot reach your PC. Install the app (see BUILD-ANDROID.md) and it will.'
            : 'No answer. Check B.E.L.A is open on the PC, that its sync is on, and that both are on the same Wi-Fi.';
        }
      });
      $('#pcSync', body).addEventListener('click', () => {
        pcCfgSave({ host: host.value.trim(), code: code.value.trim() });
        syncNow();
      });
      renderSyncState();
    });
  }
  /* The one line under the buttons that says where things stand. */
  function renderSyncState() {
    const why = document.querySelector('#pcWhy');
    if (!why) return;
    const cfg = pcCfg();
    if (syncing) { why.textContent = 'Syncing…'; return; }
    if (!cfg.host) { why.textContent = 'No PC set yet.'; return; }
    if (!pcReachable()) { why.textContent = 'The website cannot reach your PC — the installed app can.'; return; }
    if (cfg.lastError && (!cfg.last || cfg.lastErrorAt > cfg.last)) { why.textContent = 'Last try: ' + cfg.lastError; return; }
    if (cfg.last) { why.textContent = 'Last synced ' + fmtAgo(cfg.last) + (cfg.lastNote ? ' · ' + cfg.lastNote.replace(/^Synced — /, '') : '') + '.'; return; }
    why.textContent = 'Never synced yet.';
  }
  function fmtAgo(ts) {
    const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
    if (s < 60) return 'just now';
    if (s < 3600) return Math.round(s / 60) + ' min ago';
    if (s < 86400) return Math.round(s / 3600) + ' h ago';
    return fmtShortDate(ts);
  }

  /* ---------------- workout notification ----------------
     A live session posts a notification that says where you are, the way a
     gym app should — it survives switching apps and taps back into the
     logger. A browser cannot hold a foreground service, so it is a normal
     silent notification kept up to date while the app is alive, and cleared
     the moment the workout ends. */

  const WK_NOTE_TAG = 'bela-workout';
  let wkNoteAt = 0;
  let wkNoteText = '';

  function wkNoteReady() {
    if (!state.settings.wkNotify) return false;
    if (native()) return !!nativePlugin('LocalNotifications');
    return 'Notification' in window && Notification.permission === 'granted' && !!navigator.serviceWorker;
  }
  /* Android's collapsed notification gives you one line of title and one of
     body, so the exercise leads and everything else fits on the second line.
     A title like "Workout · 0 min" spent the whole line saying nothing and
     still got cut off. */
  function wkNoteLines() {
    const w = state.activeWorkout;
    if (!w) return null;
    /* Resting: when it ends and what comes next, with buttons to nudge it,
       skip it or log the next set without opening the app. A notification
       cannot count down by itself, so it names the minute it ends. */
    if (w.rest && restLeft(w) > 0) {
      const end = new Date(w.rest.endAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const nx = nextSetText(w);
      return { title: 'Resting · ends ' + end, body: nx ? 'Next: ' + nx : 'Last set done', actions: 'bela-rest' };
    }
    const at = currentSet(w);
    const current = at && w.exercises[at.exIdx];
    if (!current) {
      const done = loggedSets(w).length;
      return {
        title: w.name,
        body: done ? done + (done === 1 ? ' set done' : ' sets done') : 'Nothing logged yet',
      };
    }
    const idx = at.setIdx;
    const bits = [dockSetName(current, idx)];      // the same words as the dock: warm-ups count among themselves
    // whatever is in the box, typed or carried over from last time
    const fig = setFigures(current, idx);
    if (fig) bits.push(fig);
    return {
      title: exerciseById(current.exerciseId)?.name ?? w.name,
      body: bits.join('  ·  '),
      actions: 'bela-set',
    };
  }
  /* "Set 2 · Bench Press 80 kg × 8" — the next set as it would be logged */
  function nextSetText(w) {
    const at = currentSet(w);
    if (at) {
      const ex = w.exercises[at.exIdx], fig = setFigures(ex, at.setIdx);
      return setWord(numbersFor(ex)[at.setIdx]) + ' · ' + (exerciseById(ex.exerciseId)?.name ?? '') + (fig ? ' ' + fig : '');
    }
    return '';
  }
  function showWorkoutNote(force = false) {
    if (!wkNoteReady() || !state.activeWorkout) return;
    const lines = wkNoteLines();
    if (!lines) return;
    // rewrite it whenever anything it shows changes — the clock included, so
    // the minute on it keeps up rather than freezing where you left the app
    const text = lines.title + '|' + lines.body;
    const changed = text !== wkNoteText;
    if (!force && !changed) { restoreWorkoutNote(); return; }
    if (!force && Date.now() - wkNoteAt < 600) return;
    wkNoteAt = Date.now();
    wkNoteText = text;
    if (native()) { nativeShowWorkoutNote(lines); return; }
    navigator.serviceWorker.ready.then((reg) => reg.showNotification(lines.title, {
      body: lines.body,
      tag: WK_NOTE_TAG,
      renotify: false,
      silent: true,
      requireInteraction: true,
      /* The large icon is the picture on One UI's right-hand side. Leaving it
         out does not leave it empty — Android draws a letter avatar from the
         address instead — so it is a transparent image, which draws nothing.
         The mark is on the left, as the badge. */
      icon: 'icons/blank-192.png?v=' + APP_VERSION,
      badge: 'icons/badge-96.png?v=' + APP_VERSION,
      data: { kind: 'workout' },
    })).catch(() => { /* the browser may refuse: nothing else to do */ });
  }
  /* A web notification cannot be marked ongoing the way a native one can, so
     it can always be swiped away. If it goes while a session is still running,
     put it back — checked on the same beat that moves the clock, and no more
     often than every few seconds. */
  let wkNoteChecked = 0;
  function restoreWorkoutNote() {
    if (!wkNoteReady() || !state.activeWorkout) return;
    if (native()) return;      // Android keeps an ongoing notification itself
    if (Date.now() - wkNoteChecked < 4000) return;
    wkNoteChecked = Date.now();
    navigator.serviceWorker.ready
      .then((reg) => reg.getNotifications({ tag: WK_NOTE_TAG }))
      .then((list) => { if (!list.length) showWorkoutNote(true); })
      .catch(() => { /* nothing to restore it from */ });
  }

  function clearWorkoutNote() {
    wkNoteText = '';
    if (native()) { nativeClearWorkoutNote(); return; }
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.ready
      .then((reg) => reg.getNotifications({ tag: WK_NOTE_TAG }))
      .then((list) => list.forEach((n) => n.close()))
      .catch(() => { /* nothing to clear */ });
  }
  function syncWorkoutNote(force = false) {
    if (state.activeWorkout) showWorkoutNote(force); else clearWorkoutNote();
  }
  /* Nothing is running yet, so show what one looks like and take it away
     again — otherwise turning the switch on appears to do nothing at all. */
  function sampleWorkoutNote() {
    if (native()) {
      nativeShowWorkoutNote({ title: 'Barbell Bench Press', body: 'Set 1 of 3  ·  80 kg × 8' });
      toast('That is how a session will look');
      setTimeout(nativeClearWorkoutNote, 7000);
      return;
    }
    if (!('serviceWorker' in navigator)) { toast('This browser cannot show notifications'); return; }
    navigator.serviceWorker.ready.then((reg) => {
      reg.showNotification('Barbell Bench Press', {
        body: 'Set 1 of 3  ·  80 kg × 8  ·  0 min',
        tag: 'bela-sample',
        silent: true,
        icon: 'icons/blank-192.png?v=' + APP_VERSION,
        badge: 'icons/badge-96.png?v=' + APP_VERSION,
      });
      toast('That is how a session will look');
      setTimeout(() => reg.getNotifications({ tag: 'bela-sample' }).then((l) => l.forEach((n) => n.close())), 7000);
    }).catch(() => toast('The browser would not show it'));
  }

  async function askWorkoutNotify() {
    if (native()) return nativeNotifyAllowed();
    if (!('Notification' in window)) { toast('This phone cannot show notifications'); return false; }
    if (Notification.permission === 'granted') return true;
    if (Notification.permission === 'denied') { toast('Notifications are blocked for this app in Android settings'); return false; }
    const res = await Notification.requestPermission();
    if (res !== 'granted') { toast('Not allowed — nothing will be shown'); return false; }
    return true;
  }
  // going away is exactly when the notification earns its keep
  addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') syncWorkoutNote(true);
  });

  /* ---------------- workout elapsed clock ---------------- */

  let elapsedTimer = null;
  function tickElapsed() {
    if (!state.activeWorkout) return;
    // a notification's text is fixed once posted: the only way its clock moves
    // is to post it again, which happens as the minute turns over
    showWorkoutNote();
    const txt = fmtElapsed(Date.now() - state.activeWorkout.startedAt);
    const el = $('#wkDur');
    if (el) el.textContent = txt;
    const mini = $('#miniDur');
    if (mini) mini.textContent = txt;
  }
  function ensureElapsedTimer() {
    const want = !!state.activeWorkout && !state.activeWorkout.editingId;
    if (want && !elapsedTimer) elapsedTimer = setInterval(tickElapsed, 1000);
    if (!want && elapsedTimer) { clearInterval(elapsedTimer); elapsedTimer = null; }
  }

  /* ================= HOME TAB ================= */

  // SVG gauge: 270° arc open at the bottom, rounded caps
  function gaugeSVG(fraction, over) {
    const size = 120, cx = 60, cy = 60, r = 46, sw = 11;
    const start = 135, sweep = 270;
    const clamped = Math.min(1, Math.max(0, fraction));
    const polar = (deg) => {
      const rad = ((deg - 90) * Math.PI) / 180;
      return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
    };
    const arc = (from, to) => {
      const [x1, y1] = polar(from), [x2, y2] = polar(to);
      const large = to - from > 180 ? 1 : 0;
      return `M${x1.toFixed(2)},${y1.toFixed(2)} A${r},${r} 0 ${large} 1 ${x2.toFixed(2)},${y2.toFixed(2)}`;
    };
    const end = start + Math.max(0.01, clamped * sweep);
    return `
    <svg viewBox="0 0 ${size} ${size}" role="img" aria-label="Calories: ${Math.round(fraction * 100)} percent of target">
      <path d="${arc(start, start + sweep)}" fill="none" stroke="var(--surface-2)" stroke-width="${sw}" stroke-linecap="round"/>
      ${clamped > 0 ? `<path d="${arc(start, end)}" fill="none" stroke="${goalStroke(over === true ? 'over' : over || '')}" stroke-width="${sw}" stroke-linecap="round"/>` : ''}
    </svg>`;
  }

  function macroRowsHTML(totals, targets) {
    const rows = [
      ['Protein', totals.protein, targets.protein],
      ['Carbs', totals.carbs, targets.carbs],
      ['Fat', totals.fat, targets.fat],
    ];
    return rows.map(([label, val, target]) => {
      const pct = target ? Math.min(100, (val / target) * 100) : 0;
      const st = goalState(val, target, macroKind(label));
      return `
      <div class="macro-row">
        <div class="m-head">
          <span class="micro">${label}</span>
          <span class="m-val ${st}">${Math.round(val)}g / ${target}g</span>
        </div>
        <div class="macro-track"><div class="macro-fill ${st}" style="width:${pct}%"></div></div>
      </div>`;
    }).join('');
  }

  /* What the Planner is waiting for: the week to look back on, or the day to
     close. Only for someone who uses it: he has a goal, a task or a vision. */
  function lifeDue() {
    try {
      const l = LIFE && life();
      if (!l || !(l.goals.length || l.tasks.length || (l.vision && l.vision.statement))) return null;
      const card = lifeCtx.flows && lifeCtx.flows.dueCard();
      if (!card) return null;
      const box = document.createElement('div');
      box.innerHTML = card.html;
      const tag = box.querySelector('small').textContent;
      if (!/review|recap|evening/i.test(tag)) return null;       // setting the year up is offered in the Planner itself
      card.wire(box);
      return { tag, text: box.querySelector('b').textContent, go: () => box.querySelector('#lifeDue').click() };
    } catch (e) { console.error(e); return null; }
  }
  /* The one line under Home's buttons, and it follows the day: the week to
     look back on (Sunday evening, Monday) or the day to close (evening), a
     better session than the planned one, protein from midday on, then the next
     small step on today's plan. A plain "rested and ready" only in the morning. */
  function homeNow(key, hour) {
    const due = lifeDue();
    if (due) return due;
    const advice = todaysAdvice();
    // the planned one stays on the big button; this starts the coach's pick
    const coach = advice && { id: 'coachToday', tag: 'Coach', text: advice.text, tpl: advice.id, quiet: !advice.alt, go: () => startWorkout(advice.id) };
    if (coach && (advice.alt || hour < 12)) return coach;
    const goal = state.nutrition.targets.protein || 0, left = Math.round(goal - dayTotals(key).protein);
    if (goal && hour >= 12 && left > NEAR_G) {
      const f = topProteinFoods()[0];
      return { tag: 'Protein', text: left + ' g left' + (f && f.protein ? ' · ' + f.name + ' has ' + Math.round(f.protein) + ' g' : ' today'), go: () => { mealDayOffset = 0; openMealSheet(); } };
    }
    if (checkInUnseen()) return { id: 'coachCheckIn', tag: 'Coach', text: 'Your weekly check-in is ready', go: openCoach };
    try {
      const m = LIFE && LIFE.nextMove(lifeSnapshot());
      if (m && (m.kind === 'task' || (m.kind === 'habit' && m.goalId))) {
        const g = life().goals.find((x) => x.id === m.goalId);
        return { tag: 'Next', text: m.title + (g && g.title !== m.title ? ' · ' + g.title : ''), go: () => (m.kind === 'habit' ? lifeGo('habit', m.ref) : openPlannerDay(key)) };
      }
    } catch (e) { console.error(e); }
    if (coach) return coach;
    const ahead = lifeCtx.versus && lifeCtx.versus.good();
    return ahead ? { tag: 'You vs you', text: ahead, go: () => lifeCtx.versus.open() } : null;
  }
  /* The goals he is working on now, and the first of them: the one Home shows. */
  function openGoals() {
    try { return LIFE ? life().goals.filter((g) => !g.archived && !g.doneAt) : []; } catch (e) { return []; }
  }
  /* The Planner on Home: the main goal and where it stands (opens it), and how
     much of today is done (opens the day). Without a goal the day's tasks take
     the line; without either there is nothing to say, and Home keeps the room. */
  function homeStripHTML() {
    try {
      if (!LIFE) return '';
      const key = dateKey(), S = lifeSnapshot(), open = openGoals();
      // the main one; a bodyweight goal already has the card right below, so the next one takes the line
      const g = (open[0] && open[0].metric === 'weight' && open[1]) || open[0];
      const tasks = life().tasks.filter((t) => (t.doneAt ? dateKey(new Date(t.doneAt)) === key : t.date && t.date <= key));
      if (!g && !tasks.length) return '';
      const it = LIFE.score(S, key).items || { done: 0, total: 0 };
      const full = it.total > 0 && it.done >= it.total;
      const bar = (pct, done) => '<span class="gl-bar"><i class="' + (done ? 'is-done' : '') + '" style="width:' + Math.round(Math.max(0, Math.min(1, pct || 0)) * 100) + '%"></i></span>';
      const count = it.total ? '<b' + (full ? ' class="is-done"' : '') + '>' + it.done + '<i>/' + it.total + '</i></b>' : '';
      if (!g) {
        const next = tasks.find((t) => !t.doneAt && t.key) || tasks.find((t) => !t.doneAt);
        return '<div class="gl"><button class="gl-goal" id="homeDay"><span class="gl-top"><b>' + esc(next ? 'Next: ' + next.title : 'Today\'s tasks are done') + '</b>' +
          '<em>' + it.done + ' of ' + it.total + ' today</em></span>' + bar(it.total ? it.done / it.total : 0, full) + '</button></div>';
      }
      const x = LIFE.goal(S, g);
      return '<div class="gl"><button class="gl-goal" id="homeGoal" data-goal="' + esc(g.id) + '"><span class="gl-top"><b>' + esc(g.title) + '</b><em' + (x.reached ? ' class="is-done"' : '') + '>' +
          esc(x.reached ? 'Reached' : goalNow(g, x)) + '</em></span>' + bar(x.reached ? 1 : x.pct, x.reached) + '</button>' +
        (count ? '<button class="gl-day" id="homeDay" aria-label="' + it.done + ' of ' + it.total + ' done today. Open the day">' + count + '<span>today</span></button>' : '') + '</div>';
    } catch (e) { console.error(e); return ''; }
  }

  /* the original home, kept so it can be switched back on in settings */
  function renderHomeDash() {
    const v = $('#view');
    const today = new Date();
    const todayKey = dateKey(today);
    const totals = dayTotals(todayKey);
    const targets = state.nutrition.targets;
    const frac = targets.kcal ? totals.kcal / targets.kcal : 0;
    const kSt = goalState(totals.kcal, targets.kcal, 'kcal');
    const over = kSt === 'over';
    const kcalPct = Math.round(frac * 100);
    const RING = 2 * Math.PI * 22;
    const ringOffset = RING * (1 - Math.min(1, frac));

    const dow = (today.getDay() + 6) % 7;
    const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - dow);
    const workoutDays = new Set(state.workouts.map((w) => dateKey(new Date(w.startedAt))));
    const mealDays = new Set(state.nutrition.meals.map((m) => m.date));
    const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const hasPlan = (state.schedule || []).some(Boolean);
    const strip = dayNames.map((L, i) => {
      const d = new Date(monday); d.setDate(d.getDate() + i);
      const key = dateKey(d);
      const isToday = key === todayKey;
      const logged = workoutDays.has(key) || mealDays.has(key);
      const trained = workoutDays.has(key);
      const plan = plannedFor(i);
      return '<button class="wd ' + (isToday ? 'is-today' : key < todayKey ? 'is-past' : '') + '" data-day="' + key + '"' +
        (key > todayKey ? ' aria-label="Plan ' + d.toLocaleDateString('en', { weekday: 'long' }) + '"' : '') + '>' +
        '<span class="wd-letter">' + L.slice(0, 1) + '</span>' +
        '<span class="wd-num">' + d.getDate() + '</span>' +
        (hasPlan ? '<span class="wd-plan' + (trained ? ' done' : '') + '">' +
          (trained && doneOnDay(key) ? esc(doneShort(doneOnDay(key))) : plan ? esc(planShort(plan)) : '·') + '</span>' : '') +
        '<span class="wd-mark ' + (logged ? 'on' : '') + '"></span></button>';
    }).join('');

    const lw = latestWeight();
    const st = weightStats();
    const week = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday); d.setDate(d.getDate() + i);
      return weightOn(dateKey(d));
    });
    const list = habitsList();
    const { done: hbDone, total: hbTotal } = habitsDone(todayKey);
    const active = state.activeWorkout;
    const score = dayScore(todayKey);
    const SCORE_C = 2 * Math.PI * 26;
    const proj = goalProjection();
    const planned = plannedFor(todayIndex());
    const trainedToday = state.workouts.some((w) => dateKey(new Date(w.startedAt)) === todayKey);
    const now = active ? null : homeNow(todayKey, today.getHours());
    const startLabel = active ? 'Resume workout'
      : trainedToday ? 'Open workouts'
      : (planned && planned.rest) || isRestDay(todayKey) ? 'Rest day'
      : planned ? 'Start ' + planned.name
      : 'Start workout';
    const hour = today.getHours();
    const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
    const weekCount = state.workouts.filter((x) => new Date(x.startedAt) >= monday).length;
    const streak = streakWeeks();
    const gap = lastSessionDays();
    const risk = streakAtRisk();
    const weighDays = lastWeighInDays();
    const sub = [
      today.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }),
      gap != null && gap >= 4 ? gap + ' days since training' : weekCount + ' workout' + (weekCount === 1 ? '' : 's'),
    ].concat(streak >= 2 && !(gap >= 4) ? [streak + '-week streak'] : []).join(' · ');

    v.innerHTML =
      '<div class="page-head home-head">' +
        '<div class="hh-text">' +
          '<span class="hh-greet">' + greeting + ',</span>' +
          '<h2 class="hh-name">' + esc(state.settings.name || 'Athlete') + '<span class="hh-dot">.</span></h2>' +
          '<p class="hh-sub">' + esc(sub) + '</p>' +
        '</div>' +
        '<button class="hh-avatar" id="homeAvatar" aria-label="Open profile">' +
          '<span class="hh-score" data-score="' + score.total + '">' +
            '<svg viewBox="0 0 56 56" aria-hidden="true">' +
              '<circle cx="28" cy="28" r="26" fill="none" stroke="var(--surface-2)" stroke-width="2.4"/>' +
              '<circle cx="28" cy="28" r="26" fill="none" stroke="' + (score.total >= 100 ? 'var(--done)' : 'var(--ink-1)') + '" stroke-width="2.4" stroke-linecap="round"' +
              ' stroke-dasharray="' + SCORE_C.toFixed(1) + '" stroke-dashoffset="' + (SCORE_C * (1 - score.total / 100)).toFixed(1) + '" transform="rotate(-90 28 28)"/>' +
            '</svg>' + avatarHTML('hh-initial') + '</span>' +
        '</button>' +
      '</div>' +

      '<div class="week-strip">' + strip + '</div>' +
      homeStripHTML() +

      '<div class="home-pair">' +
        '<button class="card hstat" id="bwCard">' +
          '<span class="micro">Bodyweight</span>' +
          '<div class="hstat-val"' + (lw ? ' data-roll="bw" data-roll-to="' + lw.value + '" data-roll-dec="2"' : '') + '>' +
            (lw ? fmtNum(lw.value) : '—') + '<i>' + esc(unit()) + '</i></div>' +
          '<div class="hstat-sub">' + (st && st.week != null
            ? (st.week > 0 ? '↑' : st.week < 0 ? '↓' : '→') + ' ' + fmtNum(roundWeight(Math.abs(st.week))) + ' ' + esc(unit()) + ' this week'
            : 'Tap to log today') + '</div>' +
          '<div class="hstat-goalbox">' + goalProgressHTML() + '</div>' +
        '</button>' +
        '<button class="card hstat" id="hbCard">' +
          '<span class="micro">Habits</span>' +
          '<div class="hstat-val ' + (hbTotal && hbDone === hbTotal ? 'all-done' : '') + '">' + hbDone + '<i>/ ' + hbTotal + '</i></div>' +
          '<div class="hstat-sub' + (risk ? ' warn' : '') + '">' + (risk ? risk.streak + '-day streak at risk'
            : hbTotal ? (hbDone === hbTotal ? 'All done today' : (hbTotal - hbDone) + ' to go') : 'Add your first') + '</div>' +
          '<div class="hstat-cells">' + list.slice(0, 5).map((h) => {
            const val = habitValue(h.id, todayKey);
            const pct = Math.round(Math.min(1, val / habitTarget(h)) * 100);
            // a span, not a button: this sits inside the card button and nested
            // buttons get hoisted out of it by the parser
            return '<span class="hs-cell ' + (pct === 100 ? 'is-full' : pct ? 'is-part' : '') + '" data-h="' + esc(h.id) + '" role="button" tabindex="0" aria-label="' + esc(h.name) + '">' +
              '<i class="hs-fill" style="height:' + (pct === 100 ? 100 : pct) + '%"></i>' +
              '<span>' + habitIcon(h.icon) + '</span></span>';
          }).join('') + '</div>' +
        '</button>' +
      '</div>' +

      '<button class="card kcal-line kcal-dash" id="kcalCard" aria-label="Open nutrition">' +
        '<div class="kl-top">' +
          '<div class="kl-col">' +
            '<span class="micro">Calories</span>' +
            '<div class="kl-total"><b class="' + kSt + '" data-roll="home-kcal" data-roll-to="' + Math.round(totals.kcal) + '">' +
              Math.round(totals.kcal).toLocaleString() + '</b> / ' + targets.kcal.toLocaleString() + ' <span>kcal</span></div>' +
            '<div class="kl-left ' + kSt + '">' + (kSt === 'done' ? 'Goal reached'
              : kSt === 'over' ? Math.round(totals.kcal - targets.kcal).toLocaleString() + ' kcal over'
              : Math.round(targets.kcal - totals.kcal).toLocaleString() + ' kcal left') + '</div>' +
          '</div>' +
          '<div class="kl-ring"><svg viewBox="0 0 52 52" aria-hidden="true">' +
            '<circle cx="26" cy="26" r="22" fill="none" stroke="var(--surface-2)" stroke-width="4"/>' +
            '<circle cx="26" cy="26" r="22" fill="none" stroke="' + goalStroke(kSt) + '" stroke-width="4" stroke-linecap="round"' +
            ' stroke-dasharray="' + RING.toFixed(1) + '" stroke-dashoffset="' + ringOffset.toFixed(1) + '" transform="rotate(-90 26 26)"/>' +
          '</svg><span class="kl-pct">' + kcalPct + '%</span></div>' +
        '</div>' +
        '<div class="kl-macros">' +
          [['Protein', totals.protein, targets.protein], ['Carbs', totals.carbs, targets.carbs], ['Fat', totals.fat, targets.fat]].map(([label, val, target]) => {
            const pct = target ? Math.min(100, (val / target) * 100) : 0;
            const mSt = goalState(val, target, macroKind(label));
            return '<div class="klm">' +
              '<div class="klm-head"><span class="klm-name">' + label + '</span>' +
                '<span class="klm-val ' + mSt + '">' + Math.round(val) + '<i>/' + target + 'g</i></span></div>' +
              '<div class="mc-bar"><div class="mc-fill ' + mSt + '" style="width:' + pct + '%"></div></div>' +
            '</div>';
          }).join('') +
        '</div>' +
      '</button>' +

      (active ? '' :
        '<div class="home-actions">' +
          '<button class="ha-btn ha-primary" id="homeStart">' +
            '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 7.5v9M3.5 9.5v5M17.5 7.5v9M20.5 9.5v5M6.5 12h11"/></svg>' +
            esc(startLabel) + '</button>' +
          '<button class="ha-btn" id="homeLog">' +
            '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.6 3.4v6.1a2 2 0 0 1-4 0V3.4M5.6 9.7V20.6"/><path d="M17.4 3.4c-1.5 1.6-2.2 3.2-2.2 5.2 0 1.6.7 2.6 2.2 2.9v9.1"/></svg>' +
            'Log meal</button>' +
          (now ? '<button class="coach-today' + (now.quiet ? '' : ' is-alt') + '" id="' + (now.id || 'homeNow') + '"' + (now.tpl ? ' data-tpl="' + esc(now.tpl) + '"' : '') + '>' +
            '<i class="coach-tag">' + esc(now.tag) + '</i><span>' + esc(now.text) + '</span></button>' : '') +
        '</div>');

    $('#homeAvatar').addEventListener('click', () => goTab('profile'));
    $('#homeGoal', v)?.addEventListener('click', (e) => openPlannerGoal(e.currentTarget.dataset.goal));
    $('#homeDay', v)?.addEventListener('click', () => openPlannerDay(todayKey));
    $$('.wd[data-day]', v).forEach((b) => b.addEventListener('click', () => (b.dataset.day > todayKey ? openPlannerDay : openDaySummary)(b.dataset.day)));
    $('#kcalCard').addEventListener('click', () => { mealDayOffset = 0; goTab('meals'); });
    $('#bwCard').addEventListener('click', openWeightSheet);
    $('#hbCard').addEventListener('click', (e) => {
      const cell = e.target.closest('[data-h]');
      const h = cell && habitById(cell.dataset.h);
      if (!h) { goTab('today'); return; }
      if (h.source) goHabitSource(h);
      else if (habitType(h) === 'check') toggleHabit(h);
      else openHabitPad(h, todayKey);
    });
    if ($('#homeStart')) $('#homeStart').addEventListener('click', () => {
      if (state.activeWorkout) { workoutOpen = true; openWkEntry(); goTab('workout'); return; }
      // a planned session starts straight from home; anything else goes to the tab
      if (planned && !planned.rest && !trainedToday) { startWorkout(planned.id); return; }
      goTab('workout');
    });
    if ($('#homeLog')) $('#homeLog').addEventListener('click', () => { mealDayOffset = 0; openMealSheet(); });
    if (now) $('#' + (now.id || 'homeNow'), v).addEventListener('click', now.go);
  }

  /* How far along the journey to the goal weight — the number that actually
     matters, instead of a line drawn through two noisy points. */
  function goalProgressHTML() {
    const goal = state.settings.goalWeight;
    const lw = latestWeight();
    const u = esc(unit());
    const stale = lastWeighInDays();
    if (!lw) return '<div class="gb-empty">Log your weight to start tracking</div>';
    if (stale != null && stale >= 7) return '<div class="gb-empty warn">No weigh-in for ' + stale + ' days</div>';
    if (!goal) return '<div class="gb-empty">Set a goal weight</div>';

    const all = [...state.nutrition.weights].sort((a, b) => a.date.localeCompare(b.date));
    const start = all.length ? all[0].value : lw.value;
    const togo = roundWeight(lw.value - goal);
    const span = Math.abs(start - goal);
    const done = Math.abs(start - lw.value);
    let pct = span > 0.05 ? Math.round(Math.min(100, Math.max(0, (done / span) * 100))) : 100;
    // moving away from the goal shouldn't read as progress
    const wrongWay = (goal < start && lw.value > start) || (goal > start && lw.value < start);
    if (wrongWay) pct = 0;
    const reached = Math.abs(togo) < 0.05 || (goal < start ? lw.value <= goal : lw.value >= goal);

    const proj = goalProjection();
    const note = reached ? 'Goal reached'
      : fmtNum(Math.abs(togo)) + ' ' + u + ' to ' + (togo > 0 ? 'go' : 'gain') +
        (proj && proj.eta ? ' · ' + proj.eta.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '');

    return '' +
      '<div class="gb-note' + (reached ? ' all-done' : '') + '">' + note + '</div>' +
      '<div class="gb-track"><div class="gb-fill' + (reached ? ' all-done' : '') + '" style="width:' + (reached ? 100 : pct) + '%"></div></div>' +
      '<div class="gb-ends"><span>' + fmtNum(roundWeight(start)) + '</span><span>' + fmtNum(goal) + ' ' + u + '</span></div>';
  }

  const renderHome = () => renderHomeDash();

  function openWeightSheet() {
    const todayKey = dateKey();
    const existing = weightOn(todayKey);
    openSheet('Log bodyweight', `
      ${(() => {
        const st = weightStats();
        if (!st) return '';
        const cell = (label, val, suffix) => `<div><span class="micro">${label}</span><b>${val}<i>${suffix}</i></b></div>`;
        return `<div class="bw-stats sheet-stats">
          ${cell('7-day average', st.avg7 != null ? fmtNum(roundWeight(st.avg7)) : '—', esc(unit()))}
          ${cell('This week', st.week != null ? (st.week > 0 ? '+' : '') + fmtNum(roundWeight(st.week)) : '—', esc(unit()))}
          ${cell('30 days', st.month != null ? (st.month > 0 ? '+' : '') + fmtNum(roundWeight(st.month)) : '—', esc(unit()))}
        </div>`;
      })()}
      <div class="field">
        <label for="bwInput">Today's weight (${esc(unit())})</label>
        <input id="bwInput" type="number" inputmode="decimal" step="${WEIGHT_STEP}" min="0"
               value="${existing ? existing.value : latestWeight()?.value ?? ''}" placeholder="e.g. 77.9">
      </div>
      <div class="field">
        <label for="bwGoalInput">Goal weight (${esc(unit())}) <span class="lbl-opt">optional</span></label>
        <input id="bwGoalInput" type="number" inputmode="decimal" step="${WEIGHT_STEP}" min="0"
               value="${state.settings.goalWeight ?? ''}" placeholder="e.g. 75">
      </div>
      <button class="btn btn-primary" id="bwSave">Save</button>
      ${existing ? '<button class="btn btn-danger" id="bwDelete" style="margin-top:10px">Remove today’s entry</button>' : ''}
    `, (body) => {
      const input = $('#bwInput', body);
      input.focus();
      $('#bwSave', body).addEventListener('click', () => {
        const goalVal = Number($('#bwGoalInput', body).value);
        if (goalVal > 0) state.settings.goalWeight = roundWeight(goalVal);
        else delete state.settings.goalWeight;
        const val = Number(input.value);
        if (!val || val <= 0) {
          // saving just a goal is fine
          if (goalVal > 0) { save(); closeSheet(); render(); toast('Goal saved'); return; }
          toast('Enter a weight'); return;
        }
        state.nutrition.weights = state.nutrition.weights.filter((w) => w.date !== todayKey);
        state.nutrition.weights.push({ date: todayKey, value: roundWeight(val) });
        healthWriteWeight(roundWeight(val));
        save(); closeSheet(); render();
        toast('Bodyweight logged');
      });
      $('#bwDelete', body)?.addEventListener('click', () => {
        state.nutrition.weights = state.nutrition.weights.filter((w) => w.date !== todayKey);
        save(); closeSheet(); render();
      });
    });
  }

  /* ================= MEALS TAB ================= */

  const MEAL_SLOTS = [
    ['breakfast', 'Breakfast', '<path d="M12 6.6a5.4 5.4 0 1 0 0 10.8 5.4 5.4 0 0 0 0-10.8ZM12 2.4v1.7M12 19.9v1.7M2.4 12h1.7M19.9 12h1.7M5.2 5.2l1.2 1.2M17.6 17.6l1.2 1.2M18.8 5.2l-1.2 1.2M6.4 17.6l-1.2 1.2"/>'],
    ['lunch', 'Lunch', '<path d="M4 11.5h16a8 8 0 0 1-16 0Z"/><path d="M2.8 15.6h18.4M6.4 8.2c0-1 .9-1.5.9-2.6M11.6 8.2c0-1 .9-1.5.9-2.6M16.8 8.2c0-1 .9-1.5.9-2.6"/>'],
    ['dinner', 'Dinner', '<path d="M6.5 3.2v7.2a2.2 2.2 0 0 0 4.4 0V3.2M8.7 10.4V20.8M17.5 3.2c-1.5 1.6-2 3.4-2 5.6 0 1.6.6 2.6 2 2.9V20.8"/>'],
    ['snack', 'Snacks', '<path d="M12.5 7.2c-2.6-1.6-6.6-.6-7.8 2.4-1.3 3.2 1.3 8.9 4.2 9.9 1.3.5 2.2-.3 3.6-.3s2.3.8 3.6.3c2.9-1 5.5-6.7 4.2-9.9-1.2-3-5.2-4-7.8-2.4Z"/><path d="M12.5 7.2c.2-1.6 1.3-2.9 3-3.2"/>'],
  ];
  const mealSlot = (m) => m.slot || slotFromTime(m.time);
  // what you actually eat for this meal, newest first — one tap to log again
  /* The fade on a chip strip's right edge means "there is more" — so it is
     only there while there is, and goes as the last chip comes into view. */
  function markQuickOverflow(root) {
    $$('.slot-quick', root).forEach((row) => {
      const check = () => row.classList.toggle('has-more', row.scrollWidth - row.clientWidth - row.scrollLeft > 6);
      check();
      row.addEventListener('scroll', check, { passive: true });
    });
  }
  function recentForSlot(slot, exceptKey, limit = 6) {
    const out = [];
    for (let i = state.nutrition.meals.length - 1; i >= 0; i--) {
      const m = state.nutrition.meals[i];
      if (mealSlot(m) !== slot || m.date === exceptKey) continue;
      if (out.some((x) => x.name === m.name)) continue;
      out.push(m);
      if (out.length >= limit) break;
    }
    return out;
  }
  function logMeal(src, slot, key) {
    const meal = {
      id: uid(), date: key, slot,
      time: new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }),
      name: src.name, kcal: src.kcal || 0, protein: src.protein || 0, carbs: src.carbs || 0, fat: src.fat || 0,
    };
    // what it was made of, so the portion can be corrected without retyping
    if (src.base && src.amount) { meal.base = src.base; meal.amount = src.amount; }
    state.nutrition.meals.push(meal);
    return meal;
  }

  /* Where a number sits against its goal. Reaching a target is the point, so
     it reads as done rather than a warning — 181 g against a 180 g protein
     goal is a goal met, not a mistake, and no portion can land on it exactly.
     Only calories clearly past the goal (10% over) are still worth flagging. */
  const OVER_SLACK = 1.1;        // a day within 10% of the goal still counts as one you hit
  /* Calories: a little past the goal is a normal day, not a red number. Only
     properly past it is worth flagging. */
  const KCAL_SLACK = 500;
  /* Within touching distance of a goal is not the same as nowhere near it.
     Ten grams of protein short is a good day with a snack left in it, so it
     reads as most of the way there rather than as nothing. */
  const NEAR_G = 10;
  const NEAR_KCAL = 100;
  /* Did the day's calories do their job? (16.14) He asked: hit the protein
     but ended a few hundred kcal short — is that a failed day? No. Within 10%
     either side is on target, as before; under that, a day that hit its
     protein still counts while it is no more than a quarter short (600 kcal
     on 2,400), and on a cut (goal weight below the latest weigh-in) any day
     under counts once the protein is in. Eating biscuits to fill the number
     is never what the app should ask for. Over by more than 10% still is not
     on target. The week average still says plainly if he is under. */
  const KCAL_GRACE = 0.25;
  function weightDirection() {
    const goal = state.settings.goalWeight;
    const lw = typeof latestWeight === 'function' ? latestWeight() : null;
    if (!goal || !lw) return 'keep';
    return goal < lw.value - 0.5 ? 'cut' : goal > lw.value + 0.5 ? 'gain' : 'keep';
  }
  function proteinHit(protein) {
    const t = state.nutrition.targets;
    return !!t.protein && protein >= t.protein - NEAR_G;
  }
  function kcalOnTarget(kcal, protein) {
    const t = state.nutrition.targets;
    if (!t.kcal || !(kcal > 0)) return false;
    if (kcal > t.kcal * OVER_SLACK) return false;
    if (kcal >= t.kcal * 0.9) return true;
    if (!proteinHit(protein)) return false;
    return weightDirection() === 'cut' || kcal >= t.kcal * (1 - KCAL_GRACE);
  }
  function goalState(val, target, kind) {
    if (!target) return '';
    if (val < target) {
      return (target - val) <= (kind === 'kcal' ? NEAR_KCAL : NEAR_G) ? 'near' : '';
    }
    // more protein is never the problem, so passing that goal is just met
    if (kind === 'protein') return 'done';
    if (kind === 'kcal') return val > target + KCAL_SLACK ? 'over' : 'done';
    /* Carbs and fat: judge by the numbers on screen, which are whole, so
       70.4 g against a 70 g goal reads as "70" and is not over anything. */
    if (Math.round(val) > Math.round(target)) return 'over';
    return 'done';
  }
  const macroKind = (label) => (String(label).toLowerCase() === 'protein' ? 'protein' : '');
  const goalStroke = (st) => (st === 'over' ? 'var(--critical)'
    : st === 'done' ? 'var(--done)'
    : st === 'near' ? 'var(--near)' : 'var(--ink-1)');

  /* 17.1: protein is the hero's second figure; carbs and fat are two thin
     bars under it. The three rings said nothing until they were nearly full. */
  function nutProteinHTML(val, target) {
    if (!target) return '';
    const st = goalState(val, target, 'protein');
    const left = Math.max(0, Math.round(target - val));
    return '<div class="nm-card nh-pro">' +
      '<b class="nm-left ' + st + '">' + (st === 'done' ? Math.round(val) : left) + '<span>g</span></b>' +
      '<div class="nh-sub"><span class="nm-name">Protein</span>' + (st === 'done' ? ' reached' : mealDayOffset === 0 ? ' left' : ' short') + '</div>' +
      '<div class="macro-track nh-track"><div class="macro-fill ' + st + '" style="width:' + Math.min(100, (val / target) * 100) + '%"></div></div>' +
      '<div class="nh-foot"><span>' + Math.round(val) + ' of ' + target + ' g</span></div></div>';
  }
  function macroBar(label, val, target) {
    const st = goalState(val, target, '');
    return '<div class="nm-card"><div class="nm-text"><span class="nm-name">' + label + '</span>' +
      '<b class="nm-left ' + st + '">' + Math.round(val) + (target ? '<i> / ' + target + ' g</i>' : '<i> g</i>') + '</b></div>' +
      '<div class="macro-track"><div class="macro-fill ' + st + '" style="width:' + (target ? Math.min(100, (val / target) * 100) : 0) + '%;--g:' + (100 / Math.max(1, target ? val / target : 1)).toFixed(1) + '%"></div></div></div>';
  }

  /* What to eat now: the coach's reading of the day in one line, and up to
     three protein foods that go straight into this meal. Only while protein
     is still short; calories alone are never a reason to offer food. */
  function nutNextHTML(key, foods) {
    if (key !== dateKey()) return '';
    let r;
    try { r = coachReport(); } catch (e) { return ''; }
    const totals = dayTotals(key), t = state.nutrition.targets;
    const kLeft = (t.kcal || 0) - totals.kcal;
    const today = COACH.todayCheck({ totals, targets: t, goal: r.nut.goal, proteinFoods: topProteinFoods(), weekAvg: weekAvgKcal() });
    const pro = today.find((f) => f.key === 't-protein'), kc = today.find((f) => f.key === 't-kcal');
    const open = pro && pro.level !== 'good';
    const goal = nutGoalHTML() + (lifeCtx.week ? lifeCtx.week.lineHTML(['protein', 'food', 'weigh']) : '');
    if (!pro && !kc) return goal;
    // a food has to fit what is left of the day, with a little give
    if (open && (!t.kcal || kLeft > 0)) foods.push(...topProteinFoods().filter((f) => f.food && (!t.kcal || f.kcal <= Math.max(kLeft * 1.1, 150))).slice(0, 3));
    const line = [pro && !(kc && !open) ? pro.short : '', kc ? kc.title + '. ' + kc.body : ''].filter(Boolean).join(' ');
    return '<div class="card nut-next" id="nutNext"><p>' + esc(line) + '</p>' +
      (foods.length ? '<div class="nx-foods">' + foods.map((f, i) =>
        '<button class="nx-food" data-next="' + i + '" aria-label="Log ' + esc(f.name) + '">' +
          '<b>' + esc(f.food.name) + '</b><i>' + esc(f.portion) + '</i><em><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5.5v13M5.5 12h13"/></svg>' + Math.round(f.protein) + ' g</em></button>').join('') + '</div>' : '') +
      goal + '</div>';
  }
  // the goal that eating serves, if he has one
  function nutGoalHTML() {
    try {
      const l = life();
      if (!LIFE) return '';
      const open = (m) => l.goals.find((g) => g.metric === m && !g.doneAt && !g.archived);
      const g = open('protein') || open('weight');
      if (!g) return '';
      const x = LIFE.goal(lifeSnapshot(), g);
      return '<button class="nx-goal" id="nutGoal" data-goal="' + esc(g.id) + '"><span>For your goal: <b>' + esc(g.title) + '</b></span><i>' + esc(goalNow(g, x)) + '</i></button>';
    } catch (e) { return ''; }
  }

  /* Protein spreads best over the day: a quarter of the target per main meal
     (about 40 g on 160 g), never under 20 g. */
  const mealProteinGoal = () => {
    const t = Number(state.nutrition.targets.protein) || 0;
    return t ? Math.max(20, Math.round(t / 4 / 5) * 5) : 0;
  };
  /* When you ate, first to last — the eating window, said in one line */
  function eatingWindowHTML(meals) {
    const times = meals.map((m) => m.time).filter((x) => /^\d\d:\d\d$/.test(x || '')).sort();
    if (times.length < 2) return '';
    const mins = (x) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3));
    const span = mins(times[times.length - 1]) - mins(times[0]);
    if (span <= 0) return '';
    return '<div class="nh-window"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>' +
      'Eating window ' + times[0] + ' – ' + times[times.length - 1] + ' · ' + Math.floor(span / 60) + ' h' + (span % 60 ? ' ' + (span % 60) + ' min' : '') + '</div>';
  }

  function renderMeals() {
    const v = $('#view');
    const nutFindings = [], nextFoods = [];
    const day = dayWithOffset(mealDayOffset);
    const key = dateKey(day);
    const meals = mealsForDay(key);
    const totals = dayTotals(key);
    const targets = state.nutrition.targets;
    const frac = targets.kcal ? totals.kcal / targets.kcal : 0;
    const kSt = goalState(totals.kcal, targets.kcal, 'kcal');
    const over = kSt === 'over';
    const left = Math.round(targets.kcal - totals.kcal);
    const label = mealDayOffset === 0 ? 'Today' : mealDayOffset === -1 ? 'Yesterday' : fmtDate(day.getTime());

    v.innerHTML =
      '<div class="page-head">' +
        '<div><h2>Nutrition</h2></div>' +
        '<div class="ph-actions">' +
          '<button class="icon-btn" id="editTargets" aria-label="Edit daily goals">' +
            '<svg viewBox="0 0 24 24"><path d="M4 8h9M17 8h3M4 16h3M11 16h9"/><circle cx="15" cy="8" r="2.1"/><circle cx="9" cy="16" r="2.1"/></svg></button>' +
          '<button class="icon-btn" id="addMeal" aria-label="Log a meal"><svg viewBox="0 0 24 24"><path d="M12 5.5v13M5.5 12h13"/></svg></button>' +
        '</div>' +
      '</div>' +

      '<div class="day-nav">' +
        '<button id="dayPrev" aria-label="Previous day">‹</button>' +
        '<span class="dn-label">' + esc(label) + '</span>' +
        '<button id="dayNext" aria-label="Next day" ' + (mealDayOffset >= 0 ? 'disabled style="opacity:0.35"' : '') + '>›</button>' +
      '</div>' +

      '<div class="nut-hero">' +
        '<div class="nh-figs">' +
          '<div class="nh-kcal">' +
            (kSt === 'done'
              ? '<div class="nh-num done nh-hit">Goal reached</div>' +
                '<div class="nh-sub">' + Math.round(totals.kcal).toLocaleString() + ' kcal</div>'
              : '<div class="nh-num ' + kSt + '" data-roll="nut-left" data-roll-to="' + Math.abs(left) + '">' +
                  Math.abs(left).toLocaleString() + '<span>kcal</span></div>' +
                '<div class="nh-sub">' + (over ? 'over your goal' : mealDayOffset === 0 ? 'left for today' : 'under your goal') + '</div>') +
            '<div class="macro-track nh-track"><div class="macro-fill ' + kSt + '" style="width:' + Math.min(100, frac * 100) + '%;--g:' + (100 / Math.max(1, frac)).toFixed(1) + '%"></div></div>' +
            '<div class="nh-foot"><span>' + Math.round(totals.kcal).toLocaleString() + ' of ' + (targets.kcal || 0).toLocaleString() + ' eaten</span></div>' +
          '</div>' +
          nutProteinHTML(totals.protein, targets.protein) +
        '</div>' +
        '<div class="nut-macros">' + macroBar('Carbs', totals.carbs, targets.carbs) + macroBar('Fat', totals.fat, targets.fat) + '</div>' +
        eatingWindowHTML(meals) +
      '</div>' +
      nutNextHTML(key, nextFoods) +

      MEAL_SLOTS.map(([slot, title, icon]) => {
        const items = meals.filter((m) => mealSlot(m) === slot);
        const sum = (k) => items.reduce((t, m) => t + (Number(m[k]) || 0), 0);
        const kcal = sum('kcal');
        /* What the meal itself came to, not just its calories — the day's
           totals are at the top, but a meal is what you decide about. */
        const line = items.length
          ? Math.round(kcal).toLocaleString() + ' kcal <i>· P ' + Math.round(sum('protein')) +
            ' · C ' + Math.round(sum('carbs')) + ' · F ' + Math.round(sum('fat')) + '</i>'
          : 'Nothing logged';
        /* a main meal under a quarter of the day's protein gets a quiet
           nudge; one that makes it gets the green tick */
        const pGoal = mealProteinGoal();
        const pNote = items.length && slot !== 'snack' && pGoal
          ? (sum('protein') >= pGoal
            ? '<em class="slot-pro is-hit" title="Protein for this meal">Protein ✓</em>'
            : '<em class="slot-pro">' + Math.round(sum('protein')) + ' / ' + pGoal + ' g protein</em>')
          : '';
        return '<div class="card slot-card">' +
          '<div class="slot-head">' +
            '<span class="slot-ico"><svg viewBox="0 0 24 24" aria-hidden="true">' + icon + '</svg></span>' +
            '<div class="slot-title"><b>' + title + pNote + '</b><span>' + line + '</span></div>' +
            (items.length > 1 ? '<button class="slot-save" data-save="' + slot + '" aria-label="Save ' + title + ' as a meal">' +
              '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.5 4.5h13v15l-6.5-4-6.5 4Z"/></svg></button>' : '') +
            '<button class="slot-add" data-slot="' + slot + '" aria-label="Add to ' + title + '">' +
              '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5.5v13M5.5 12h13"/></svg></button>' +
          '</div>' +
          (() => {
            const recents = recentForSlot(slot, key);
            if (!recents.length) return '';
            return '<div class="slot-quick">' + recents.map((m, i) =>
              '<button class="quick-chip" data-quick="' + slot + '" data-i="' + i + '">' +
                '<span>' + esc(m.name) + '</span>' +
                '<i>' + Math.round(m.kcal).toLocaleString() + '</i></button>').join('') + '</div>';
          })() +
          (items.length ? '<div class="slot-items">' + items.map((m) =>
            '<div class="slot-item">' +
              '<div class="si-main"><div class="si-name">' + (() => {
                // the portion reads a shade quieter than the food it belongs to
                const head = baseName(m.name);
                const tail = m.name.length > head.length ? m.name.slice(head.length) : '';
                return esc(head) + (tail ? ' <span class="si-portion">' + esc(tail.replace(/^\s*·\s*/, '')) + '</span>' : '');
              })() + '</div>' +
                '<div class="si-sub">P ' + Math.round(m.protein) + ' · C ' + Math.round(m.carbs) + ' · F ' + Math.round(m.fat) + (m.time ? ' · ' + esc(m.time) : '') + '</div></div>' +
              '<span class="si-kcal">' + Math.round(m.kcal).toLocaleString() + '</span>' +
              '<button class="si-del" data-del="' + esc(m.id) + '" aria-label="Delete ' + esc(m.name) + '">' +
                '<svg viewBox="0 0 24 24"><path d="M4 7h16M9.5 7V5a1.5 1.5 0 0 1 1.5-1.5h2A1.5 1.5 0 0 1 14.5 5v2M6 7l1 13a1.5 1.5 0 0 0 1.5 1.4h7A1.5 1.5 0 0 0 17 20l1-13M10 11v6M14 11v6"/></svg></button>' +
            '</div>').join('') + '</div>' : '') +
        '</div>';
      }).join('') +

      (() => {
        const prev = mealsForDay(dateKey(dayWithOffset(mealDayOffset - 1)));
        if (meals.length || !prev.length) return '';
        return '<button class="btn btn-quiet copy-yday" id="copyYday">' +
          '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 9h9.5v11.5H9Z"/><path d="M15 9V3.5H5.5V15H9"/></svg>' +
          'Copy ' + (mealDayOffset === 0 ? 'yesterday' : 'the day before') + ' (' + prev.length + (prev.length === 1 ? ' meal' : ' meals') + ')</button>';
      })() +

      coachNutritionHTML(key, nutFindings) +
      nutWeekHTML(key);

    wireFindings($('.nut-coach', v) || v, nutFindings);
    $('#ncOpen', v)?.addEventListener('click', openCoach);
    $('[data-challenge]', v)?.addEventListener('click', () => lifeCtx.week.openCard());
    $('#nutGoal', v)?.addEventListener('click', (e) => openPlannerGoal(e.currentTarget.dataset.goal));
    $$('[data-next]', v).forEach((b) => b.addEventListener('click', () => {
      const x = nextFoods[Number(b.dataset.next)];
      if (!x) return;
      const slotNow = slotFromTime(new Date().toLocaleTimeString(undefined, { hour12: false, hour: '2-digit', minute: '2-digit' }));
      const title = (MEAL_SLOTS.find(([k]) => k === slotNow) || [, 'today'])[1];
      undoable(x.food.name + ' added to ' + title.toLowerCase(), () => {
        logMeal({ name: portionName(x.food, x.amt), ...scaleFood(x.food, x.amt), base: foodBaseRecord(x.food), amount: x.amt }, slotNow, key);
        if (x.food.id) touchFood(x.food.id);
      });
    }));
    $$('.nw-day[data-day]', v).forEach((b) => b.addEventListener('click', () => { goMealDay(b.dataset.day); window.scrollTo({ top: 0 }); }));
    $('#dayPrev').addEventListener('click', () => { mealDayOffset -= 1; render(); });
    $('#dayNext').addEventListener('click', () => { if (mealDayOffset < 0) { mealDayOffset += 1; render(); } });
    $('#addMeal').addEventListener('click', () => openMealSheet(key));
    $('#editTargets').addEventListener('click', openTargetsSheet);
    $$('.slot-add', v).forEach((b) => b.addEventListener('click', () => openMealSheet(key, b.dataset.slot)));
    $$('.slot-save', v).forEach((b) => b.addEventListener('click', () => openSaveMealSheet(b.dataset.save, key)));
    markQuickOverflow(v);
    $$('.quick-chip', v).forEach((b) => b.addEventListener('click', () => {
      const src = recentForSlot(b.dataset.quick, key)[Number(b.dataset.i)];
      if (!src) return;
      logMeal(src, b.dataset.quick, key);
      save(); render();
      toast(src.name + ' logged');
    }));
    const copyBtn = $('#copyYday');
    if (copyBtn) copyBtn.addEventListener('click', () => {
      const prev = mealsForDay(dateKey(dayWithOffset(mealDayOffset - 1)));
      prev.forEach((m) => state.nutrition.meals.push({ ...m, id: uid(), date: key }));
      save(); render();
      toast(prev.length + (prev.length === 1 ? ' meal copied' : ' meals copied'));
    });
    const delMeal = (id) => {
      const meal = state.nutrition.meals.find((m) => m.id === id);
      undoable((meal ? meal.name : 'Meal') + ' deleted', () => {
        state.nutrition.meals = state.nutrition.meals.filter((m) => m.id !== id);
      });
    };
    $$('.si-del', v).forEach((b) => b.addEventListener('click', () => delMeal(b.dataset.del)));
    $$('.slot-item', v).forEach((row) => {
      const id = $('.si-del', row)?.dataset.del;
      if (!id) return;
      swipeToDelete(row, () => delMeal(id));
      longPress(row, () => openMealMenu(id));
      row.addEventListener('click', (e) => {
        if (e.target.closest('.si-del')) return;      // the bin is its own button
        openMealEdit(id);
      });
    });
  }

  /* The last seven days at a glance: what you averaged, and how often the
     goal was actually met. A single day says little; a week says whether the
     targets are the right ones. */
  /* 16.16: the week runs Monday to Sunday, like everything else he plans
     by — not "the last seven days". Every logged day counts in the average,
     today included: he asked for that — a day he did not eat enough should
     show in it. */
  function nutWeekHTML(endKey) {
    const t = state.nutrition.targets;
    const monday = new Date(weekStart(new Date(endKey + 'T12:00:00')));
    const todayKey = dateKey();
    const days = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday);
      d.setDate(d.getDate() + i);
      const key = dateKey(d);
      return { key, letter: 'MTWTFSS'[i], future: key > todayKey, ...dayTotals(key) };
    });
    const any = days.filter((d) => d.kcal > 0);
    if (!any.length) return '';
    const logged = any;
    const thisWeek = days.some((d) => d.key === todayKey);
    const avg = (pick) => Math.round(logged.reduce((s, d) => s + pick(d), 0) / logged.length);
    const onTarget = logged.filter((d) => kcalOnTarget(d.kcal, d.protein)).length;
    const proteinDays = logged.filter((d) => proteinHit(d.protein)).length;
    const peak = Math.max(t.kcal || 0, ...days.map((d) => d.kcal));

    /* A day over is not a week over: the average against the goal is the
       number that decides whether the plan is working. */
    const avgK = avg((d) => d.kcal);
    const wkSt = goalState(avgK, t.kcal, 'kcal');
    const verdict = !t.kcal ? '' : wkSt === 'over' ? 'Over on average by ' + (avgK - t.kcal).toLocaleString() + ' kcal a day'
      : avgK >= t.kcal * 0.9 ? 'On track on average' + (logged.some((d) => goalState(d.kcal, t.kcal, 'kcal') === 'over') ? ', even with a big day' : '')
      : 'Under on average by ' + (t.kcal - avgK).toLocaleString() + ' kcal a day';
    return '<div class="card nut-week">' +
      '<div class="nw-head"><b class="nw-title">' + (thisWeek ? 'This week' : 'Week of ' + esc(fmtShortDate(monday.getTime()))) + '</b>' +
        '<span class="nw-note">' + logged.length + (logged.length === 1 ? ' day' : ' days') + ' logged' + (thisWeek ? ' since Monday' : '') + '</span></div>' +
      (t.kcal ? '<div class="nw-avg">' +
        '<div class="nw-avg-row"><b class="' + wkSt + '">' + avgK.toLocaleString() + '<i> of ' + t.kcal.toLocaleString() + ' kcal, daily average</i></b></div>' +
        '<div class="macro-track"><div class="macro-fill ' + wkSt + '" style="width:' + Math.min(100, (avgK / t.kcal) * 100) + '%"></div></div>' +
        '<p class="nw-verdict">' + esc(verdict) + '</p></div>' : '') +
      '<div class="nw-bars"' + (t.kcal && peak ? ' style="--goal:' + (t.kcal / peak).toFixed(3) + '"' : '') + '>' +
        days.map((d) => {
          const h = peak ? Math.max(3, Math.round((d.kcal / peak) * 100)) : 3;
          // green is the same rule the count below uses, never a looser one
          const gs = !d.kcal ? '' : goalState(d.kcal, t.kcal, 'kcal');
          const st = d.kcal && kcalOnTarget(d.kcal, d.protein) ? 'done' : gs === 'over' ? 'over' : '';
          return '<button type="button" data-day="' + d.key + '"' + (d.future ? ' disabled' : '') + ' aria-label="' + esc(fmtShortDate(new Date(d.key + 'T12:00:00').getTime())) + ', ' + Math.round(d.kcal).toLocaleString() + ' kcal" class="nw-day' + (d.future ? ' is-future' : '') + (d.key === todayKey ? ' is-today' : '') + '">' +
            '<div class="nw-col">' + (d.kcal ? '<span class="nw-fill ' + st + '" style="height:' + h + '%"></span>' : '') + '</div>' +
            '<span class="nw-let">' + d.letter + '</span></button>';
        }).join('') +
      '</div>' +
      '<div class="nw-stats">' +
        (t.kcal ? '' : '<div><span class="nw-lbl">Avg kcal</span><b>' + avgK.toLocaleString() + '</b></div>') +
        '<div><span class="nw-lbl">Avg protein</span><b>' + avg((d) => d.protein) + '<i> g</i></b></div>' +
        '<div><span class="nw-lbl">Kcal on target</span><b>' + onTarget + '<i>/' + logged.length + '</i></b></div>' +
        '<div><span class="nw-lbl">Protein hit</span><b>' + proteinDays + '<i>/' + logged.length + '</i></b></div>' +
      '</div>' +
    '</div>';
  }

  /* Correcting something already logged. A meal that came from a food carries
     what it was made of, so only the portion needs changing and the macros
     follow; anything else is edited as four numbers. */
  function openMealEdit(id) {
    const meal = state.nutrition.meals.find((m) => m.id === id);
    if (!meal) return;
    const base = meal.base;
    const unit = base ? base.unit : null;
    const piece = unit === 'piece';
    let slot = meal.slot;

    const quick = base
      ? [...new Set(piece ? [1, 2, 3, 4] : [50, 100, 150, 200, 250])].filter((n) => n > 0)
      : [];

    openSheet('Edit ' + (base ? base.name : meal.name), '' +
      '<div class="seg seg-slot" id="meSlot">' +
        MEAL_SLOTS.map(([k, title]) => '<button data-slot="' + k + '" class="' + (k === slot ? 'is-on' : '') + '">' + title + '</button>').join('') +
      '</div>' +
      (base
        ? '<p class="portion-per">' + macroLine(base) + ' per ' + (piece ? 'piece' : base.per + ' ' + unit) + '</p>' +
          stepperHTML(base, 'meStep') +
          '<div class="field"><label for="meAmt">' + (piece ? 'How many' : 'Portion (' + unit + ')') + '</label>' +
            '<input id="meAmt" type="number" inputmode="decimal" min="0" step="1" value="' + meal.amount + '"></div>' +
          '<div class="quick-amounts" id="meQuick">' +
            quick.map((n) => '<button class="qchip" data-amt="' + n + '">' + (piece ? n + '×' : n + ' ' + unit) + '</button>').join('') +
          '</div>' +
          '<div class="prod-macros" id="meOut"></div>'
        : '<div class="field"><label for="meName">Name</label>' +
            '<input id="meName" type="text" value="' + esc(meal.name) + '"></div>' +
          '<div class="macro-fields">' +
            '<div class="field"><label for="meKcal">kcal</label><input id="meKcal" type="number" inputmode="numeric" min="0" value="' + Math.round(meal.kcal) + '"></div>' +
            '<div class="field"><label for="meP">Protein g</label><input id="meP" type="number" inputmode="decimal" min="0" value="' + round1(meal.protein) + '"></div>' +
            '<div class="field"><label for="meC">Carbs g</label><input id="meC" type="number" inputmode="decimal" min="0" value="' + round1(meal.carbs) + '"></div>' +
            '<div class="field"><label for="meF">Fat g</label><input id="meF" type="number" inputmode="decimal" min="0" value="' + round1(meal.fat) + '"></div>' +
          '</div>') +
      '<button class="btn btn-primary" id="meSave" style="margin-top:16px">Save</button>' +
      '<button class="btn btn-danger" id="meDel" style="margin-top:10px">Delete</button>',
    (body) => {
      $$('#meSlot button', body).forEach((b) => b.addEventListener('click', () => {
        slot = b.dataset.slot;
        $$('#meSlot button', body).forEach((x) => x.classList.toggle('is-on', x === b));
      }));

      const amtIn = base ? $('#meAmt', body) : null;
      const scaled = (amount) => {
        const k = (Number(amount) || 0) / (base.per || 1);
        return { kcal: Math.round(base.kcal * k), protein: round1(base.protein * k),
          carbs: round1(base.carbs * k), fat: round1(base.fat * k) };
      };
      if (base) {
        const out = $('#meOut', body);
        let showCount = null;
        const paint = () => {
          if (showCount) showCount();
          const v = scaled(amtIn.value);
          out.innerHTML =
            '<div><span class="micro">kcal</span><b>' + v.kcal + '</b></div>' +
            '<div><span class="micro">Protein</span><b>' + v.protein + ' g</b></div>' +
            '<div><span class="micro">Carbs</span><b>' + v.carbs + ' g</b></div>' +
            '<div><span class="micro">Fat</span><b>' + v.fat + ' g</b></div>';
          $$('#meQuick .qchip', body).forEach((c) => c.classList.toggle('is-on', Number(c.dataset.amt) === Number(amtIn.value)));
        };
        showCount = wireStepper(body, 'meStep', base, amtIn, paint);
        paint();
        amtIn.addEventListener('input', paint);
        $$('#meQuick .qchip', body).forEach((c) => c.addEventListener('click', () => { amtIn.value = c.dataset.amt; paint(); }));
      }

      $('#meSave', body).addEventListener('click', () => {
        if (base) {
          const amount = Number(amtIn.value) || 0;
          if (!amount) { toast(piece ? 'Enter how many' : 'Enter a portion size'); return; }
          Object.assign(meal, scaled(amount), {
            amount,
            name: portionName(base, amount),
          });
        } else {
          const name = $('#meName', body).value.trim();
          if (!name) { toast('Give it a name'); return; }
          Object.assign(meal, {
            name,
            kcal: Math.max(0, Number($('#meKcal', body).value) || 0),
            protein: Math.max(0, Number($('#meP', body).value) || 0),
            carbs: Math.max(0, Number($('#meC', body).value) || 0),
            fat: Math.max(0, Number($('#meF', body).value) || 0),
          });
        }
        meal.slot = slot;
        haptic('tick');
        save(); closeSheet(); render();
        toast('Updated');
      });

      $('#meDel', body).addEventListener('click', () => {
        closeSheet();
        undoable(meal.name + ' deleted', () => {
          state.nutrition.meals = state.nutrition.meals.filter((m) => m.id !== id);
        });
      });
    });
  }

  /* Holding a logged meal: the things you actually want from one that is
     already in the day. */
  function openMealMenu(id) {
    const meal = state.nutrition.meals.find((m) => m.id === id);
    if (!meal) return;
    const today = dateKey();
    openSheet(meal.name, '' +
      '<div class="menu-list">' +
        '<button class="menu-item" data-act="edit">' + MI.edit + 'Edit</button>' +
        '<button class="menu-item" data-act="again">' + MI.plus + 'Log it again</button>' +
        (meal.date !== today ? '<button class="menu-item" data-act="today">' + MI.right + 'Copy to today</button>' : '') +
        '<button class="menu-item" data-act="save">' + MI.star + 'Save as a meal</button>' +
        '<button class="menu-item danger" data-act="del">' + MI.bin + 'Delete</button>' +
      '</div>',
    (body) => {
      body.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-act]');
        if (!b) return;
        const act = b.dataset.act;
        closeSheet();
        if (act === 'edit') {
          queueMicrotask(() => openMealEdit(id));
        } else if (act === 'again') {
          state.nutrition.meals.push({ ...meal, id: uid(), time: nowTime() });
          haptic('tick'); save(); render(); toast(meal.name + ' logged again');
        } else if (act === 'today') {
          state.nutrition.meals.push({ ...meal, id: uid(), date: today, time: nowTime() });
          haptic('tick'); save(); render(); toast('Copied to today');
        } else if (act === 'save') {
          state.savedMeals = state.savedMeals || [];
          state.savedMeals.push({ id: uid(), name: meal.name, items: [{ ...meal, id: uid() }] });
          haptic('tick'); save(); toast('Saved — it is in the ☆ list now');
        } else if (act === 'del') {
          const gone = meal;
          undoable(gone.name + ' deleted', () => {
            state.nutrition.meals = state.nutrition.meals.filter((m) => m.id !== id);
          });
        }
      });
    });
  }

  /* daily goals, editable straight from the nutrition page */
  function openTargetsSheet() {
    const t = state.nutrition.targets;
    const kcalFromMacros = (p, c, f) => Math.round(p * 4 + c * 4 + f * 9);
    openSheet('Daily goals', '' +
      '<div class="field"><label for="ngKcal">Calories (kcal)</label>' +
        '<input id="ngKcal" type="number" inputmode="numeric" min="0" value="' + t.kcal + '"></div>' +
      '<div class="field-row-3">' +
        '<div class="field"><label for="ngP">Protein g</label><input id="ngP" type="number" inputmode="numeric" min="0" value="' + t.protein + '"></div>' +
        '<div class="field"><label for="ngC">Carbs g</label><input id="ngC" type="number" inputmode="numeric" min="0" value="' + t.carbs + '"></div>' +
        '<div class="field"><label for="ngF">Fat g</label><input id="ngF" type="number" inputmode="numeric" min="0" value="' + t.fat + '"></div>' +
      '</div>' +
      '<p class="goal-note" id="ngNote"></p>' +
      '<button class="btn btn-quiet" id="ngMatch">Set calories from macros</button>' +
      '<button class="btn btn-primary" id="ngSave" style="margin-top:10px">Save goals</button>',
    (body) => {
      const get = (id) => Math.max(0, Number($(id, body).value) || 0);
      const note = $('#ngNote', body);
      const paint = () => {
        const fromMacros = kcalFromMacros(get('#ngP'), get('#ngC'), get('#ngF'));
        const diff = fromMacros - get('#ngKcal');
        note.textContent = 'Your macros add up to ' + fromMacros.toLocaleString() + ' kcal' +
          (Math.abs(diff) > 50 ? ', ' + Math.abs(diff).toLocaleString() + ' ' + (diff > 0 ? 'more' : 'less') + ' than your calorie goal.' : ', the same as your calorie goal.');
        note.classList.toggle('off', Math.abs(diff) > 50);
        $('#ngMatch', body).hidden = Math.abs(diff) <= 50;     // nothing to match when they already agree
      };
      paint();
      $$('input', body).forEach((i) => i.addEventListener('input', paint));
      $('#ngMatch', body).addEventListener('click', () => {
        $('#ngKcal', body).value = kcalFromMacros(get('#ngP'), get('#ngC'), get('#ngF'));
        paint();
      });
      $('#ngSave', body).addEventListener('click', () => {
        state.nutrition.targets = { kcal: get('#ngKcal'), protein: get('#ngP'), carbs: get('#ngC'), fat: get('#ngF') };
        save(); closeSheet(); render();
        toast('Goals updated');
      });
    });
  }

  /* a whole meal saved under one name, logged again in a single tap */
  function openSaveMealSheet(slot, key) {
    const items = mealsForDay(key).filter((m) => mealSlot(m) === slot);
    if (!items.length) return;
    const kcal = Math.round(items.reduce((t, m) => t + (m.kcal || 0), 0));
    openSheet('Save this meal', '' +
      '<p class="confirm-msg">' + items.length + ' item' + (items.length === 1 ? '' : 's') + ' · ' + kcal + ' kcal. Saved meals show up at the top of the log sheet.</p>' +
      '<div class="field"><label for="smName">Name</label>' +
        '<input id="smName" type="text" placeholder="e.g. Usual breakfast" value="' + esc(items.map((m) => m.name)[0] || '') + '"></div>' +
      '<button class="btn btn-primary" id="smSave">Save meal</button>',
    (body) => {
      $('#smSave', body).addEventListener('click', () => {
        const name = $('#smName', body).value.trim();
        if (!name) { toast('Give it a name'); return; }
        if (!state.savedMeals) state.savedMeals = [];
        state.savedMeals.push({
          id: uid(), name, slot,
          items: items.map((m) => ({ name: m.name, kcal: m.kcal || 0, protein: m.protein || 0, carbs: m.carbs || 0, fat: m.fat || 0 })),
        });
        save(); closeSheet(); render();
        toast('Saved as "' + name + '"');
      });
    });
  }

  /* ---------- foods and portions ----------
     Every food carries the amount its numbers describe (100 g, 100 ml or one
     piece), so any portion is just arithmetic. Foods you type in yourself are
     kept in state.foods and offered back the next time. */

  const foodUnit = (f) => (f.unit === 'piece' ? 'piece' : f.unit === 'ml' ? 'ml' : 'g');
  const foodBase = (f) => Number(f.per) || (foodUnit(f) === 'piece' ? 1 : 100);
  const foodServing = (f) => Number(f.serving) || foodBase(f);

  // macros for `amount` of a food — one decimal, so 30 g of oats still counts
  function scaleFood(f, amount) {
    const k = (Number(amount) || 0) / foodBase(f);
    const r = (v) => Math.round((Number(v) || 0) * k * 10) / 10;
    return { kcal: Math.round((Number(f.kcal) || 0) * k), protein: r(f.protein), carbs: r(f.carbs), fat: r(f.fat) };
  }

  const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10;
  /* what a logged entry keeps of its food, so the portion can be changed later */
  const foodBaseRecord = (f) => ({
    name: f.name, unit: foodUnit(f), per: foodBase(f),
    serving: foodPortion(f) || undefined, sname: foodSName(f) || undefined,
    ...scaleFood(f, foodBase(f)),
  });
  // "1 cup, chopped or diced" → "1 cup" on a small button
  const shortPortion = (label) => String(label).split(/,|\(/)[0].trim();
  /* the amount a typed line means for this food: grams as typed, a count of
     pieces or portions, or one usual portion when no number was given */
  function typedAmount(f, ln) {
    const n = ln.amount;
    if (ln.unit === 'g' || ln.unit === 'ml') return foodUnit(f) === 'piece' ? Math.max(1, Math.round(n / (Number(f.serving) || 50))) : n;
    if (ln.unit === 'n' && n) {
      if (foodUnit(f) === 'piece') return n;
      if (f.portions && f.portions.length) return round1(n * f.portions[0].g);
      if (foodPortion(f) && foodSName(f)) return round1(n * foodPortion(f));
      return round1(n * foodServing(f));
    }
    return foodUnit(f) === 'piece' ? 1 : (f.portions && f.portions.length ? f.portions[0].g : foodServing(f));
  }
  const amountLabel = (f, amount) => (foodUnit(f) === 'piece' ? round1(amount) + '×' : round1(amount) + ' ' + foodUnit(f));

  /* A portion you can count. Bread is weighed in grams, but nobody eats
     "112 g of bread" — they eat four slices. A food that knows how big one
     of them is, and what to call it, can be logged either way. */
  const foodPortion = (f) => (Number(f.serving) > 0 ? Number(f.serving) : 0);
  const foodSName = (f) => String(f.sname || '').trim();
  /* Whatever you called it — slice, scoop, bowl, riekė — is the word that is
     used. More than one only gets an -s when the word is plainly English and
     is not already plural; guessing a plural in someone else's language gets
     it wrong, so those are left exactly as typed. */
  const pluralise = (n, word) => {
    if (Number(n) === 1) return word;
    // "piece of bread" pluralises its first word, the way English does
    const parts = String(word).split(' ');
    const head = parts[0];
    if (!/^[a-z]+$/i.test(head)) return word;          // not English — leave it alone
    let out;
    if (/ss$|x$|z$|ch$|sh$/i.test(head)) out = head + 'es';
    else if (/s$/i.test(head)) out = head;             // already reads as plural
    else if (/[^aeiou]y$/i.test(head)) out = head.slice(0, -1) + 'ies';
    else out = head + 's';
    parts[0] = out;
    return parts.join(' ');
  };
  const servingWord = (f, n) => pluralise(n, foodSName(f) || 'portion');

  // one bar reads "Protein bar", two read "Protein bar · 2×", four slices
  // of a food that calls its portion a slice read "Bread · 4 slices"
  const portionName = (f, amount) => {
    if (foodUnit(f) === 'piece' && Number(amount) === 1) return f.name;
    const sname = foodSName(f), serv = foodPortion(f);
    if (sname && serv > 0 && foodUnit(f) !== 'piece') {
      const n = (Number(amount) || 0) / serv;
      const whole = Math.round(n);
      if (whole >= 1 && Math.abs(n - whole) < 0.01) return f.name + ' · ' + whole + ' ' + pluralise(whole, sname);
    }
    return f.name + ' · ' + amountLabel(f, amount);
  };

  /* The counter that sits above the amount box. Both show the same number:
     nudge the counter and the grams follow, type the grams and the count
     catches up. */
  function stepperHTML(f, id) {
    const serv = foodPortion(f);
    if (!serv || foodUnit(f) === 'piece') return '';
    return '<div class="portion-step" id="' + id + '">' +
      '<button class="chip-btn" data-step="-1" aria-label="One less">−</button>' +
      '<div class="ps-mid"><b class="ps-n">1</b> <i class="ps-lbl">' + esc(servingWord(f, 1)) + '</i>' +
        '<span class="ps-each">' + round1(serv) + ' ' + foodUnit(f) + ' each</span></div>' +
      '<button class="chip-btn chip-strong" data-step="1" aria-label="One more">+</button>' +
    '</div>';
  }
  function wireStepper(body, id, f, amtIn, onChange) {
    const box = $('#' + id, body);
    if (!box) return null;
    const serv = foodPortion(f);
    const nEl = $('.ps-n', box), lblEl = $('.ps-lbl', box);
    const show = () => {
      const n = round1((Number(amtIn.value) || 0) / serv);
      nEl.textContent = n;
      lblEl.textContent = servingWord(f, n);
    };
    $$('button[data-step]', box).forEach((b) => b.addEventListener('click', () => {
      const now = (Number(amtIn.value) || 0) / serv;
      // a half portion steps up to one and down to nothing below it
      const next = Number(b.dataset.step) > 0
        ? Math.floor(now + 0.0001) + 1
        : Math.max(1, Math.ceil(now - 0.0001) - 1);
      amtIn.value = round1(next * serv);
      show();
      haptic('tick');
      if (onChange) onChange();
    }));
    return show;
  }
  const perLabel = (f) => (foodUnit(f) === 'piece' ? (foodSName(f) ? 'a ' + foodSName(f) : 'each') : 'per ' + foodBase(f) + ' ' + foodUnit(f));
  const macroLine = (v) => Math.round(v.kcal).toLocaleString() + ' kcal · P ' + round1(v.protein) + ' · C ' + round1(v.carbs) + ' · F ' + round1(v.fat);
  const baseName = (n) => String(n || '').split(' · ')[0];

  function myFoods() { return [...(state.foods || [])].sort((a, b) => (b.used || 0) - (a.used || 0)); }

  /* Adds a food to My foods, or refreshes one already there under that name. */
  function rememberFood(f) {
    if (!Array.isArray(state.foods)) state.foods = [];
    const name = String(f.name || '').trim();
    const same = state.foods.find((x) => x.name.toLowerCase() === name.toLowerCase());
    const rec = {
      ...f, name,
      unit: foodUnit(f), per: foodBase(f), serving: foodServing(f),
      id: same ? same.id : uid(), used: Date.now(),
    };
    if (same) Object.assign(same, rec); else state.foods.push(rec);
    return rec;
  }
  /* One of your own foods, corrected: a number typed wrong, a better name,
     or the portion the "+" should log. Built-in foods are read-only. */
  function openFoodEditor(id, after) {
    const f = (state.foods || []).find((x) => x.id === id);
    if (!f) return;
    const u = foodUnit(f);
    const per = foodBase(f);
    const piece = u === 'piece';
    openSheet('Edit ' + f.name, '' +
      '<div class="field"><label for="feName">Name</label>' +
        '<input id="feName" type="text" value="' + esc(f.name) + '"></div>' +
      '<div class="seg" id="feUnit">' +
        [['g', 'Grams'], ['ml', 'Millilitres'], ['piece', 'Per piece']].map(([k, label]) =>
          '<button data-u="' + k + '" class="' + (k === u ? 'is-on' : '') + '">' + label + '</button>').join('') +
      '</div>' +
      '<p class="confirm-msg" id="feBasis">The numbers below are for ' + (piece ? 'one piece' : per + ' ' + u) + '.</p>' +
      '<div class="macro-fields">' +
        '<div class="field"><label for="feKcal">kcal</label><input id="feKcal" type="number" inputmode="decimal" min="0" value="' + round1(f.kcal) + '"></div>' +
        '<div class="field"><label for="feP">Protein</label><input id="feP" type="number" inputmode="decimal" min="0" value="' + round1(f.protein) + '"></div>' +
        '<div class="field"><label for="feC">Carbs</label><input id="feC" type="number" inputmode="decimal" min="0" value="' + round1(f.carbs) + '"></div>' +
        '<div class="field"><label for="feF">Fat</label><input id="feF" type="number" inputmode="decimal" min="0" value="' + round1(f.fat) + '"></div>' +
      '</div>' +
      '<div class="field"><label for="feServing">Usual portion</label>' +
        '<input id="feServing" type="number" inputmode="decimal" min="0" value="' + foodServing(f) + '"></div>' +
      '<div class="field" id="feSNameWrap"' + (piece ? ' hidden' : '') + '>' +
        '<label for="feSName">Call one of those… <span class="lbl-opt">optional</span></label>' +
        '<input id="feSName" type="text" placeholder="e.g. slice, scoop, bowl, handful" autocomplete="off" value="' + esc(foodSName(f)) + '">' +
        '<i class="field-hint">Then you can log four of them at once instead of one at a time.</i></div>' +
      '<button class="btn btn-primary" id="feSave" style="margin-top:14px">Save</button>' +
      '<button class="btn btn-danger" id="feDel" style="margin-top:10px">Forget this food</button>',
    (body) => {
      let unitNow = u;
      $$('#feUnit button', body).forEach((b) => b.addEventListener('click', () => {
        unitNow = b.dataset.u;
        $$('#feUnit button', body).forEach((x) => x.classList.toggle('is-on', x === b));
        $('#feBasis', body).textContent = 'The numbers below are for ' +
          (unitNow === 'piece' ? 'one piece' : '100 ' + unitNow) + '.';
        $('#feSNameWrap', body).hidden = unitNow === 'piece';
      }));
      $('#feSave', body).addEventListener('click', () => {
        const name = $('#feName', body).value.trim();
        if (!name) { toast('Give it a name'); return; }
        const num = (sel) => Math.max(0, Number($(sel, body).value) || 0);
        Object.assign(f, {
          name,
          unit: unitNow,
          per: unitNow === 'piece' ? 1 : 100,
          serving: Math.max(0, Number($('#feServing', body).value) || (unitNow === 'piece' ? 1 : 100)),
          sname: unitNow === 'piece' ? '' : $('#feSName', body).value.trim(),
          kcal: num('#feKcal'), protein: num('#feP'), carbs: num('#feC'), fat: num('#feF'),
        });
        haptic('tick');
        save(); closeSheet();
        toast('Saved');
        if (after) queueMicrotask(after);
      });
      $('#feDel', body).addEventListener('click', () => {
        const gone = JSON.stringify(state.foods);
        state.foods = state.foods.filter((x) => x.id !== id);
        save(); closeSheet(); haptic('tap');
        if (after) queueMicrotask(after);
        toast(f.name + ' forgotten', false, {
          label: 'Undo',
          onClick: () => { state.foods = JSON.parse(gone); save(); haptic('tick'); if (after) after(); },
        });
      });
    });
  }

  function touchFood(id) {
    const mine = (state.foods || []).find((x) => x.id === id);
    if (mine) mine.used = Date.now();
  }

  /* One food, any portion: type the grams (or the count) and the macros follow. */
  function openPortionSheet(food, startSlot, key, opts = {}) {
    const date = key || dateKey();
    let slot = startSlot || slotFromTime(new Date().toLocaleTimeString(undefined, { hour12: false, hour: '2-digit', minute: '2-digit' }));
    const piece = foodUnit(food) === 'piece';
    /* A food that counts in slices has the counter above; a row of gram chips
       under it would only say the same thing twice. */
    const named = !piece && !!foodSName(food) && foodPortion(food) > 0;
    const portions = (food.portions || []).filter((p) => p.g > 0).slice(0, 4);
    const quick = named || portions.length ? []
      : [...new Set([foodServing(food), ...(piece ? [1, 2, 3] : [50, 100, 150, 200])])]
        .filter((n) => n > 0).sort((a, b) => a - b).slice(0, 5);

    openSheet(food.name, '' +
      '<div class="seg seg-slot" id="slotPick">' +
        MEAL_SLOTS.map(([k, title]) => '<button data-slot="' + k + '" class="' + (k === slot ? 'is-on' : '') + '">' + title + '</button>').join('') +
      '</div>' +
      '<p class="portion-per">' + macroLine(scaleFood(food, foodBase(food))) + ' ' + perLabel(food) +
        (food.src === 'off' ? ' · <i class="src-tag">Open Food Facts</i>' : food.src === 'usda' ? ' · <i class="src-tag">USDA</i>' : '') + '</p>' +
      stepperHTML(food, 'pdStep') +
      '<div class="field"><label for="pdAmt">' + (piece ? 'How many' : 'Portion (' + foodUnit(food) + ')') + '</label>' +
        '<input id="pdAmt" type="number" inputmode="decimal" min="0" step="1" value="' + (portions.length ? portions[0].g : foodServing(food)) + '"></div>' +
      (portions.length
        ? '<div class="quick-amounts pd-portions" id="pdQuick">' +
            portions.map((p) => '<button class="qchip" data-amt="' + p.g + '">' + esc(shortPortion(p.label)) + ' <i>' + round1(p.g) + ' ' + foodUnit(food) + '</i></button>').join('') +
            [100].filter((g) => !portions.some((p) => p.g === g)).map((g) => '<button class="qchip" data-amt="' + g + '">' + g + ' ' + foodUnit(food) + '</button>').join('') +
          '</div>'
        : '') +
      (quick.length
        ? '<div class="quick-amounts" id="pdQuick">' +
            quick.map((n) => '<button class="qchip" data-amt="' + n + '">' + amountLabel(food, n) + '</button>').join('') +
          '</div>'
        : '') +
      '<div class="prod-macros" id="pdOut"></div>' +
      (opts.offerSave
        ? '<label class="switch-row" style="margin-top:14px"><span><b>Remember this food</b>' +
          '<i>Keeps it under My foods, with these numbers per ' + (piece ? 'piece' : foodBase(food) + ' ' + foodUnit(food)) + '</i></span>' +
          '<input type="checkbox" id="pdSave" checked></label>'
        : '') +
      '<button class="btn btn-primary" id="pdAdd" style="margin-top:16px">Add to log</button>',
    (body) => {
      const amtIn = $('#pdAmt', body), out = $('#pdOut', body);
      let showCount = null;
      const paint = () => {
        if (showCount) showCount();
        const v = scaleFood(food, amtIn.value);
        out.innerHTML =
          '<div><span class="micro">kcal</span><b>' + v.kcal + '</b></div>' +
          '<div><span class="micro">Protein</span><b>' + round1(v.protein) + ' g</b></div>' +
          '<div><span class="micro">Carbs</span><b>' + round1(v.carbs) + ' g</b></div>' +
          '<div><span class="micro">Fat</span><b>' + round1(v.fat) + ' g</b></div>';
        $$('#pdQuick .qchip', body).forEach((c) => c.classList.toggle('is-on', Number(c.dataset.amt) === Number(amtIn.value)));
      };
      showCount = wireStepper(body, 'pdStep', food, amtIn, paint);
      paint();
      amtIn.addEventListener('input', paint);
      $$('#pdQuick .qchip', body).forEach((c) => c.addEventListener('click', () => { amtIn.value = c.dataset.amt; paint(); }));
      $$('#slotPick button', body).forEach((b) => b.addEventListener('click', () => {
        slot = b.dataset.slot;
        $$('#slotPick button', body).forEach((x) => x.classList.toggle('is-on', x === b));
      }));
      $('#pdAdd', body).addEventListener('click', () => {
        const amount = Number(amtIn.value) || 0;
        if (!amount) { toast(piece ? 'Enter how many' : 'Enter a portion size'); return; }
        const v = scaleFood(food, amount);
        logMeal({
          name: portionName(food, amount), ...v,
          base: {
            name: food.name, unit: foodUnit(food), per: foodBase(food),
            serving: foodPortion(food) || undefined, sname: foodSName(food) || undefined,
            ...scaleFood(food, foodBase(food)),
          },
          amount,
        }, slot, date);
        haptic('tick');
        if (opts.offerSave && $('#pdSave', body) && $('#pdSave', body).checked) {
          // a food that already knows its portion keeps it — logging four
          // slices must not turn four slices into one
          rememberFood({ ...food, serving: foodPortion(food) || amount });
        }
        else if (food.id) touchFood(food.id);
        save(); closeSheet();
        // a food added to a past day leaves that day on screen
        if (currentTab !== 'meals') mealDayOffset = 0;
        goTab('meals');
        toast('Logged ' + v.kcal + ' kcal');
      });
    });
  }

  /* -------- recipes --------
     Cook once, log it all week: the ingredients and their amounts, how many
     servings the pot makes, and the app works out one serving. It is saved
     as one of your own foods counted in servings, so logging it is the same
     tap as any food — "Chili · 2 servings" — and it syncs like one. */
  /* -------- my meals --------
     He makes the same things: pancakes in the morning (eggs, flour, whey,
     milk), a chili for the week. A meal is made once from its ingredients —
     searched like any food (his foods, the common list, USDA, Open Food
     Facts, a barcode) or typed in one line — and from then on it is one tap:
     "Blynai · 1 serving". It says how many servings the batch makes; if he
     weighs the cooked total too, it can be logged by the gram instead.
     Each ingredient keeps its numbers, so a meal can be opened and changed
     later (more whey, one egg less) and every later log follows. */
  const mealIngredient = (f) => ({
    name: f.name, unit: foodUnit(f), per: foodBase(f),
    kcal: Number(f.kcal) || 0, protein: Number(f.protein) || 0, carbs: Number(f.carbs) || 0, fat: Number(f.fat) || 0,
    ...(f.portions && f.portions.length ? { portions: f.portions.slice(0, 3) } : {}),
    ...(f.serving ? { serving: f.serving } : {}),
  });
  function openRecipeBuilder(after, editId) {
    const FS = window.BelaFoodSearch;
    const old = editId ? (state.foods || []).find((f) => f.id === editId && f.recipe) : null;
    const draft = {
      name: old ? old.name : '',
      servings: old ? (old.recipe.servings || 1) : 1,
      cooked: old ? (old.recipe.cookedG || '') : '',
      // ingredients saved before 16.11 kept only a name: find their numbers again
      items: old ? old.recipe.items.map((it) => {
        if (it.kcal != null) return { food: it, amount: it.amount };
        const f = [...myFoods(), ...FOOD_LIBRARY].find((x) => x.name === it.name);
        return f ? { food: mealIngredient(f), amount: it.amount } : null;
      }).filter(Boolean) : [],
    };
    const pool = () => [...myFoods().filter((f) => !f.recipe), ...FOOD_LIBRARY];
    const totals = () => draft.items.reduce((t, it) => {
      const m = scaleFood(it.food, it.amount);
      return { kcal: t.kcal + m.kcal, protein: t.protein + m.protein, carbs: t.carbs + m.carbs, fat: t.fat + m.fat };
    }, { kcal: 0, protein: 0, carbs: 0, fat: 0 });
    openSheet(old ? 'Edit ' + old.name : 'Create a meal', '' +
      '<div class="field"><label for="rcName">Name</label><input id="rcName" type="text" placeholder="e.g. Blynai, Chicken chili" autocomplete="off" value="' + esc(draft.name) + '"></div>' +
      '<div class="section-title" style="margin-top:4px">Ingredients</div>' +
      '<div id="rcItems"></div>' +
      '<div class="search-row rc-search">' +
        '<input class="search-field" id="rcSearch" type="search" placeholder="Add an ingredient…" autocomplete="off">' +
        '<button class="scan-btn" id="rcScan" type="button" aria-label="Scan an ingredient\'s barcode">' +
          '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16M7.5 8.5v7M10 8.5v7M12.5 8.5v7M15 8.5v7M16.5 8.5v7"/></svg>' +
        '</button></div>' +
      '<button class="qt-open rc-type" id="rcTypeOpen" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h10M4 17h7M17 14l2 2 3-4"/></svg>' +
        '<span><b>Type them all at once</b><i>3 eggs, 100 g flour, 30 g whey, 200 ml milk</i></span></button>' +
      '<div class="qt-box" id="rcTypeBox" hidden><textarea id="rcType" rows="2" placeholder="3 kiaušiniai, 100 g miltų, 30 g whey, 200 ml pieno"></textarea>' +
        '<div id="rcTypePrev" class="qt-prev"></div><button class="btn btn-quiet" id="rcTypeAdd" disabled>Add them</button></div>' +
      '<div id="rcFound"></div>' +
      '<div class="field"><label>The batch makes</label>' +
        '<div class="portion-step"><button class="chip-btn" id="rcLess" aria-label="Fewer servings">−</button>' +
        '<div class="ps-mid"><span class="ps-n" id="rcServ">1</span> <i class="ps-lbl" id="rcServLbl">serving</i></div>' +
        '<button class="chip-btn" id="rcMore" aria-label="More servings">+</button></div></div>' +
      '<div class="field"><label for="rcCooked">Cooked weight of the whole batch <span class="lbl-opt">optional</span></label>' +
        '<input id="rcCooked" type="number" inputmode="decimal" min="0" placeholder="g — then you can log it by the gram" value="' + esc(String(draft.cooked || '')) + '"></div>' +
      '<div class="rc-sum" id="rcSum"></div>' +
      '<button class="btn btn-primary" id="rcSave" disabled>' + (old ? 'Save changes' : 'Save meal') + '</button>' +
      (old ? '<button class="btn btn-danger" id="rcDel" style="margin-top:10px">Delete this meal</button>' : ''),
    (body) => {
      const paint = () => {
        $('#rcServ', body).textContent = draft.servings;
        $('#rcServLbl', body).textContent = draft.servings === 1 ? 'serving' : 'servings';
        $('#rcItems', body).innerHTML = draft.items.length ? draft.items.map((it, i) => {
          const m = scaleFood(it.food, it.amount);
          return '<div class="rc-item"><div><b>' + esc(it.food.name) + '</b><i>' + m.kcal + ' kcal · P ' + round1(m.protein) + '</i></div>' +
            '<label class="rc-amt-wrap"><input class="rc-amt" data-i="' + i + '" type="number" inputmode="decimal" min="0" value="' + it.amount + '" aria-label="Amount of ' + esc(it.food.name) + '">' +
            '<span>' + (foodUnit(it.food) === 'piece' ? '×' : esc(foodUnit(it.food))) + '</span></label>' +
            '<button class="saved-del" data-rm="' + i + '" aria-label="Remove ' + esc(it.food.name) + '">×</button></div>';
        }).join('') : '<p class="portion-per">Search, scan or type the ingredients — the amounts you put in the pan.</p>';
        const t = totals(), n = draft.servings;
        const cooked = Number($('#rcCooked', body).value) || 0;
        $('#rcSum', body).innerHTML = draft.items.length
          ? '<span class="micro">' + (n === 1 ? 'The whole meal' : 'One serving of ' + n) + '</span><b>' + Math.round(t.kcal / n) + ' kcal</b>' +
            '<i>P ' + round1(t.protein / n) + ' · C ' + round1(t.carbs / n) + ' · F ' + round1(t.fat / n) +
            (cooked ? ' · ' + Math.round(cooked / n) + ' g' : '') + '</i>'
          : '';
        $('#rcSave', body).disabled = !(draft.items.length && $('#rcName', body).value.trim());
      };
      const add = (f, amount) => {
        draft.items.push({ food: mealIngredient(f), amount: amount != null ? amount : (f.portions && f.portions.length ? f.portions[0].g : foodServing(f)) });
        haptic('tap');
        paint();
      };
      // ---- search: his foods, common, USDA, then products online ----
      let found = [], offSeq = 0, offT = 0;
      const row = (f, i) => '<button class="lib-item rc-hit" data-hit="' + i + '"><div><div class="li-name">' + esc(f.name) + (f.lt ? ' <i class="lt-tag">LT</i>' : '') + '</div>' +
        '<div class="li-sub">' + Math.round(f.kcal) + ' kcal ' + perLabel(f) + (f.src === 'usda' ? ' · USDA' : f.src === 'off' ? ' · Open Food Facts' : '') + '</div></div>' +
        '<span class="li-add">+</span></button>';
      const showFound = () => { $('#rcFound', body).innerHTML = found.map(row).join(''); };
      const search = (q) => {
        q = q.trim();
        clearTimeout(offT);
        if (!q) { found = []; showFound(); return; }
        const local = FS ? [...FS.rank(pool(), q, 6), ...FS.searchUsda(q, 6)] : pool().filter((f) => f.name.toLowerCase().includes(q.toLowerCase())).slice(0, 8);
        found = local; showFound();
        if (FS && FS.fold(q).length >= 3) {
          const seq = ++offSeq;
          offT = setTimeout(() => FS.searchOff(q).then((hits) => {
            if (seq !== offSeq) return;
            found = [...local, ...hits.slice(0, 6)]; showFound();
          }).catch(() => {}), 650);
        }
      };
      if (FS && !FS.usdaReady()) FS.loadUsda('js/data/foods-usda.json?v=' + APP_VERSION).catch(() => {});
      $('#rcSearch', body).addEventListener('input', (e) => search(e.target.value));
      $('#rcFound', body).addEventListener('click', (e) => {
        const b = e.target.closest('[data-hit]');
        if (!b) return;
        add(found[Number(b.dataset.hit)]);
        $('#rcSearch', body).value = ''; found = []; showFound();
      });
      // ---- a barcode for an ingredient ----
      $('#rcScan', body).addEventListener('click', async () => {
        const BS = native() ? nativePlugin('BarcodeScanner') : null;
        let code = null;
        if (BS) {
          try {
            const avail = await BS.isGoogleBarcodeScannerModuleAvailable().catch(() => ({ available: true }));
            if (!avail.available && !(await waitForScannerModule(BS))) { toast('The scanner could not be installed'); return; }
            const res = await BS.scan({ formats: SCAN_FORMATS, autoZoom: true });
            code = res && res.barcodes && res.barcodes[0] && res.barcodes[0].rawValue;
          } catch (err) { if (!/cancel/i.test(String((err && err.message) || err))) toast('The scanner did not open'); return; }
        } else {
          code = window.prompt('Barcode (the numbers under the bars)');
        }
        if (!code || !FS) return;
        const c = FS.cleanCode(code);
        const mine = (state.foods || []).find((f) => f.code === c);
        if (mine) { add(mine); return; }
        toast('Looking up ' + c + '…');
        try {
          const f = await FS.lookupOff(c);
          if (f) { rememberFood(f); add(f); } else toast('Not in Open Food Facts — search it or add it by hand');
        } catch (err) { toast('No connection — search it instead'); }
      });
      // ---- typed in one line ----
      let typed = [];
      $('#rcTypeOpen', body).addEventListener('click', () => { $('#rcTypeBox', body).hidden = false; $('#rcTypeOpen', body).hidden = true; $('#rcType', body).focus(); });
      $('#rcType', body).addEventListener('input', (e) => {
        typed = FS ? FS.parseMeal(e.target.value).map((ln) => {
          const f = FS.bestMatch(ln.query, [myFoods().filter((x) => !x.recipe), FOOD_LIBRARY, FS.usdaList()]);
          return f ? { f, amount: typedAmount(f, ln), raw: ln.raw } : { f: null, raw: ln.raw };
        }) : [];
        $('#rcTypePrev', body).innerHTML = typed.map((x) => x.f
          ? '<div class="qt-row"><span class="qt-amt">' + esc(amountLabel(x.f, x.amount)) + '</span><b>' + esc(x.f.name) + '</b><i>' + scaleFood(x.f, x.amount).kcal + ' kcal</i><span></span></div>'
          : '<div class="qt-row is-miss"><span class="qt-amt">?</span><b>' + esc(x.raw) + '</b><i>not found</i></div>').join('');
        const ok = typed.filter((x) => x.f).length;
        $('#rcTypeAdd', body).disabled = !ok;
        $('#rcTypeAdd', body).textContent = ok ? 'Add ' + ok + ' ingredient' + (ok === 1 ? '' : 's') : 'Add them';
      });
      $('#rcTypeAdd', body).addEventListener('click', () => {
        typed.filter((x) => x.f).forEach((x) => draft.items.push({ food: mealIngredient(x.f), amount: x.amount }));
        $('#rcType', body).value = ''; $('#rcTypePrev', body).innerHTML = ''; typed = [];
        $('#rcTypeBox', body).hidden = true; $('#rcTypeOpen', body).hidden = false;
        haptic('tick');
        paint();
      });
      $('#rcItems', body).addEventListener('input', (e) => {
        const i = e.target.dataset.i;
        if (i == null) return;
        draft.items[Number(i)].amount = Math.max(0, Number(e.target.value) || 0);
        const keep = e.target.selectionStart;
        paint();
        const again = $('.rc-amt[data-i="' + i + '"]', body);
        if (again) { again.focus(); try { again.setSelectionRange(keep, keep); } catch (x) { /* number boxes refuse */ } }
      });
      $('#rcItems', body).addEventListener('click', (e) => {
        const b = e.target.closest('[data-rm]');
        if (!b) return;
        draft.items.splice(Number(b.dataset.rm), 1);
        paint();
      });
      $('#rcLess', body).addEventListener('click', () => { draft.servings = Math.max(1, draft.servings - 1); paint(); });
      $('#rcMore', body).addEventListener('click', () => { draft.servings = Math.min(40, draft.servings + 1); paint(); });
      $('#rcName', body).addEventListener('input', paint);
      $('#rcCooked', body).addEventListener('input', paint);
      $('#rcSave', body).addEventListener('click', () => {
        const t = totals(), n = draft.servings;
        const name = $('#rcName', body).value.trim();
        const cooked = Number($('#rcCooked', body).value) || 0;
        const recipe = { servings: n, items: draft.items.map((it) => ({ ...it.food, amount: it.amount })), ...(cooked ? { cookedG: cooked } : {}) };
        // weighed: per 100 g, a serving is its share of the pot; otherwise counted in servings
        const rec = cooked
          ? { name, unit: 'g', per: 100, serving: round1(cooked / n), sname: 'serving',
              kcal: Math.round(t.kcal / cooked * 100), protein: round1(t.protein / cooked * 100), carbs: round1(t.carbs / cooked * 100), fat: round1(t.fat / cooked * 100), recipe }
          : { name, unit: 'piece', per: 1, serving: 1, sname: 'serving',
              kcal: Math.round(t.kcal / n), protein: round1(t.protein / n), carbs: round1(t.carbs / n), fat: round1(t.fat / n), recipe };
        if (old) {
          // keep its id; a renamed meal is still the same meal
          Object.assign(old, rec, { used: Date.now() });
        } else {
          rememberFood(rec);
        }
        save();
        haptic('done');
        toast(name + (old ? ' updated — ' : ' saved — ') + Math.round(t.kcal / n) + ' kcal a serving');
        closeSheetNow();
        if (after) after(); else render();
      });
      $('#rcDel', body)?.addEventListener('click', () => {
        const gone = JSON.stringify(state.foods);
        state.foods = state.foods.filter((f) => f.id !== old.id);
        save(); closeSheetNow(); haptic('tap');
        if (after) after(); else render();
        toast(old.name + ' deleted', false, { label: 'Undo', onClick: () => { state.foods = JSON.parse(gone); save(); render(); } });
      });
      paint();
    });
  }

  /* -------- barcode scanning --------
     It never worked before because it ran the camera inside the WebView and
     asked the page's BarcodeDetector, which Android's WebView does not have.
     Now the installed app hands the scan to Google's own scanner (ML Kit
     Google Code Scanner, through @capacitor-mlkit/barcode-scanning): Google's
     screen, no camera permission, codes read by Play Services. The scanner is
     a Play Services module — the manifest asks for it at install time, and if
     it is still missing it is fetched here, with its progress. Where there is
     no native scanner (the website) the code can be typed.
     A code is looked up in his own foods first (offline, instant), then Open
     Food Facts; a product nobody knows is entered once from its label and
     found by its code from then on. */
  const SCAN_FORMATS = ['EAN_13', 'EAN_8', 'UPC_A', 'UPC_E'];
  let scanRestoredWired = false;
  function waitForScannerModule(BS) {
    return new Promise((resolve) => {
      let handle = null;
      let timer = 0;
      const finish = (v) => {
        clearTimeout(timer);
        if (handle && typeof handle.remove === 'function') handle.remove();
        resolve(v);
      };
      timer = setTimeout(() => finish(false), 90000);
      Promise.resolve(BS.addListener('googleBarcodeScannerModuleInstallProgress', (ev) => {
        if (ev.state === 4) finish(true);                              // COMPLETED
        else if (ev.state === 3 || ev.state === 5) finish(false);      // CANCELED, FAILED
      })).then((h) => { handle = h; });
      BS.installGoogleBarcodeScannerModule().catch(() => finish(false));
    });
  }
  function scanBarcode(slot, key) {
    const BS = native() ? nativePlugin('BarcodeScanner') : null;
    if (!BS) { openCodeEntry(slot, key); return; }
    // Android may close the app while Google's scanner is open; the code then
    // comes back through App's appRestoredResult when he returns
    const App = nativePlugin('App');
    if (App && !scanRestoredWired) {
      scanRestoredWired = true;
      try {
        App.addListener('appRestoredResult', (ev) => {
          if (!ev || ev.pluginId !== 'BarcodeScanner' || ev.methodName !== 'scan' || !ev.success) return;
          const code = ev.data && ev.data.barcodes && ev.data.barcodes[0] && ev.data.barcodes[0].rawValue;
          if (code) lookupBarcode(code, slotFromTime(new Date().toLocaleTimeString(undefined, { hour12: false, hour: '2-digit', minute: '2-digit' })), dateKey());
        });
      } catch (e) { /* older shell: the promise still answers when it can */ }
    }
    (async () => {
      try {
        const avail = await BS.isGoogleBarcodeScannerModuleAvailable().catch(() => ({ available: true }));
        if (!avail.available) {
          toast('Getting the scanner from Google Play…');
          const ok = await waitForScannerModule(BS);
          if (!ok) {
            toast('The scanner could not be installed — type the code instead');
            openCodeEntry(slot, key);
            return;
          }
        }
        const res = await BS.scan({ formats: SCAN_FORMATS, autoZoom: true });
        const code = res && res.barcodes && res.barcodes[0] && res.barcodes[0].rawValue;
        if (code) lookupBarcode(code, slot, key);
        else openMealSheet(key, slot);
      } catch (e) {
        const msg = String((e && e.message) || e);
        // closing the scanner is not an error
        if (/cancel/i.test(msg)) { openMealSheet(key, slot); return; }
        toast('The scanner did not open — type the code instead');
        openCodeEntry(slot, key);
      }
    })();
  }
  function openCodeEntry(slot, key) {
    openSheet('Barcode', '' +
      '<p class="portion-per">' + (native() ? 'The numbers under the bars.' : 'Type the numbers under the bars. The installed app can scan them with the camera.') + '</p>' +
      '<div class="field"><label for="bcCode">Barcode</label>' +
        '<input id="bcCode" type="text" inputmode="numeric" autocomplete="off" placeholder="e.g. 4770275047548"></div>' +
      '<button class="btn btn-primary" id="bcGo">Look it up</button>',
    (body) => {
      const box = $('#bcCode', body);
      const go = () => {
        const c = BelaFoodSearch.cleanCode(box.value);
        if (c.length < 8) { toast('A barcode has 8 or 13 digits'); return; }
        closeSheetNow();
        lookupBarcode(c, slot, key);
      };
      $('#bcGo', body).addEventListener('click', go);
      box.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
      setTimeout(() => box.focus(), 250);
    });
  }
  async function lookupBarcode(raw, slot, key) {
    const code = window.BelaFoodSearch ? BelaFoodSearch.cleanCode(raw) : String(raw || '');
    // his own foods know their codes: no network, no waiting
    const mine = (state.foods || []).find((f) => f.code && f.code === code);
    if (mine) { haptic('tick'); openPortionSheet(mine, slot, key); return; }
    toast('Looking up ' + code + '…');
    let f = null;
    try {
      f = await BelaFoodSearch.lookupOff(code);
    } catch (e) {
      toast('No connection — enter it from the label');
      openLabelEntry(code, slot, key);
      return;
    }
    if (!f) { openLabelEntry(code, slot, key); return; }
    haptic('tick');
    openPortionSheet(f, slot, key, { offerSave: true });
  }
  /* a product Open Food Facts does not know: the label, once */
  function openLabelEntry(code, slot, key) {
    openSheet('New product', '' +
      '<p class="portion-per">Barcode ' + esc(code) + ' is not in Open Food Facts yet. Enter it from the label once — next time the scan finds it straight away, even offline.</p>' +
      '<div class="field"><label for="lbName">Name</label><input id="lbName" type="text" placeholder="e.g. Kefyras 2.5%"></div>' +
      '<div class="seg" id="lbUnit"><button data-u="g" class="is-on">per 100 g</button><button data-u="ml">per 100 ml</button></div>' +
      '<div class="macro-fields">' +
        '<div class="field"><label for="lbKcal">kcal</label><input id="lbKcal" type="number" inputmode="decimal" min="0"></div>' +
        '<div class="field"><label for="lbP">Protein g</label><input id="lbP" type="number" inputmode="decimal" min="0"></div>' +
        '<div class="field"><label for="lbC">Carbs g</label><input id="lbC" type="number" inputmode="decimal" min="0"></div>' +
        '<div class="field"><label for="lbF">Fat g</label><input id="lbF" type="number" inputmode="decimal" min="0"></div>' +
      '</div>' +
      '<div class="field"><label for="lbServing">Package or usual portion <span class="lbl-opt">optional</span></label>' +
        '<input id="lbServing" type="number" inputmode="decimal" min="0" placeholder="e.g. 500"></div>' +
      '<button class="btn btn-primary" id="lbSave" style="margin-top:12px">Save and log</button>',
    (body) => {
      let unit = 'g';
      $$('#lbUnit button', body).forEach((b) => b.addEventListener('click', () => {
        unit = b.dataset.u;
        $$('#lbUnit button', body).forEach((x) => x.classList.toggle('is-on', x === b));
      }));
      $('#lbSave', body).addEventListener('click', () => {
        const name = $('#lbName', body).value.trim();
        const n = (id) => Math.max(0, Number($(id, body).value) || 0);
        if (!name) { toast('Give it a name'); return; }
        if (!$('#lbKcal', body).value) { toast('Enter the kcal per 100 ' + unit); return; }
        const serving = n('#lbServing') || 100;
        const food = rememberFood({ name, unit, per: 100, serving, code, src: 'label',
          kcal: n('#lbKcal'), protein: n('#lbP'), carbs: n('#lbC'), fat: n('#lbF') });
        save();
        closeSheetNow();
        openPortionSheet(food, slot, key);
      });
    });
  }

  /* ---- eating out (17.1) ----
     A plate nobody weighed: pick the dish and the size, get an honest
     estimate with its range. Logged with "about" in its name; the last few
     dishes head the list (settings.eatOut, so they sync). */
  function openEatingOut(slot, key) {
    const EO = window.BelaEatOut;
    if (!EO) return;
    const slotTitle = (MEAL_SLOTS.find(([k]) => k === slot) || [, 'meal'])[1];
    const recent = (Array.isArray(state.settings.eatOut) ? state.settings.eatOut : []).filter((x) => x && EO.byId(x.id));
    const row = (d, size) => {
      const e = EO.estimate(d.id, size || 'n');
      return '<button class="eo-dish" data-dish="' + d.id + '" data-size="' + (size || 'n') + '"><span><b>' + esc(d.name) + '</b><i>' +
        esc(size && size !== 'n' ? { s: 'small plate', l: 'large plate' }[size] : d.note) + '</i></span><em>~' + e.kcal.toLocaleString() + ' kcal</em></button>';
    };
    const group = (title, rows) => (rows.length ? '<div class="lib-group-title">' + title + '</div>' + rows.join('') : '');
    openSheet('Eating out', '<div id="eoBody"></div>', (body) => {
      const box = $('#eoBody', body);
      const listHTML = (q) => {
        if (!q.trim()) return group('Recent', recent.map((x) => row(EO.byId(x.id), x.size))) + EO.GROUPS.map(([t, ds]) => group(t, ds.map((d) => row(d)))).join('');
        const hits = EO.search(q);
        return hits.length ? hits.map((d) => row(d)).join('') : '<p class="empty-note">Not on the list. Pick the closest dish, or search the foods in Log a meal.</p>';
      };
      const pick = () => {
        box.innerHTML = '<input class="search-field" id="eoSearch" type="search" placeholder="Find a dish" autocomplete="off"><div id="eoList">' + listHTML('') + '</div>';
        $('#eoSearch', box).addEventListener('input', (e) => { $('#eoList', box).innerHTML = listHTML(e.target.value); });
      };
      const plate = (id, size) => {
        const d = EO.byId(id), e = EO.estimate(id, size);
        box.innerHTML = '<div class="eo-top"><div><b>' + esc(d.name) + '</b><i>' + esc(d.note) + '</i></div><button class="eo-back" id="eoBack">Change dish</button></div>' +
          '<div class="seg" id="eoSize">' + EO.SIZES.map(([k, t]) => '<button data-size="' + k + '" class="' + (k === size ? 'is-on' : '') + '">' + t + '</button>').join('') + '</div>' +
          '<div class="eo-est"><b>about ' + e.kcal.toLocaleString() + '<span>kcal</span></b>' +
            '<p>P ' + e.protein + ' g · C ' + e.carbs + ' g · F ' + e.fat + ' g</p>' +
            '<i>Most plates land between ' + e.low.toLocaleString() + ' and ' + e.high.toLocaleString() + ' kcal.</i></div>' +
          '<button class="btn btn-primary" id="eoLog">Add to ' + esc(slotTitle.toLowerCase()) + '</button>';
        $('#eoBack', box).addEventListener('click', pick);
        $$('#eoSize button', box).forEach((b) => b.addEventListener('click', () => plate(id, b.dataset.size)));
        $('#eoLog', box).addEventListener('click', () => {
          closeSheet();
          undoable(d.name + ' logged, about ' + e.kcal.toLocaleString() + ' kcal', () => {
            logMeal(e, slot, key);
            state.settings.eatOut = [{ id, size }, ...recent.filter((x) => x.id !== id)].slice(0, 4);
          });
        });
      };
      box.addEventListener('click', (ev) => { const b = ev.target.closest('.eo-dish'); if (b) plate(b.dataset.dish, b.dataset.size); });
      pick();
    });
  }

  function openMealSheet(key = dateKey(), slot = null) {
    if (!slot) slot = slotFromTime(new Date().toLocaleTimeString(undefined, { hour12: false, hour: '2-digit', minute: '2-digit' }));
    // one-off entries logged before, newest first — anything already in a food
    // list is skipped, since those can be logged at any portion instead
    const known = new Set([...FOOD_LIBRARY, ...(state.foods || [])].map((f) => f.name.toLowerCase()));
    const recents = [];
    for (const m of [...state.nutrition.meals].reverse()) {
      const b = baseName(m.name);
      if (known.has(b.toLowerCase()) || recents.some((r) => baseName(r.name) === b)) continue;
      recents.push(m);
      if (recents.length >= 5) break;
    }

    // a food with a per-100 (or per-piece) basis: the row opens portions, + logs the usual serving
    const basisRow = (f, mine) => {
      const data = esc(JSON.stringify({
        id: f.id, name: f.name, unit: foodUnit(f), per: foodBase(f), serving: foodServing(f),
        sname: foodSName(f),
        kcal: f.kcal, protein: f.protein, carbs: f.carbs, fat: f.fat,
        ...(f.portions && f.portions.length ? { portions: f.portions } : {}),
        ...(f.src ? { src: f.src } : {}), ...(f.code ? { code: f.code } : {}),
        ...(f.fiber != null ? { fiber: f.fiber } : {}), ...(f.sugar != null ? { sugar: f.sugar } : {}),
      }));
      return '<div class="lib-item" data-food="' + data + '" role="button" tabindex="0">' +
        '<div><div class="li-name">' + esc(f.name) + (f.lt ? ' <i class="lt-tag">LT</i>' : '') + '</div>' +
          '<div class="li-sub">' + Math.round(f.kcal) + ' kcal ' + perLabel(f) + ' · P ' + round1(f.protein) + ' C ' + round1(f.carbs) + ' F ' + round1(f.fat) + '</div></div>' +
        '<div class="li-actions">' +
          (mine ? '<button class="saved-edit" data-editfood="' + esc(f.id) + '" aria-label="Edit ' + esc(f.name) + '">' +
            '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17Z"/></svg></button>' : '') +
          (() => {
            const one = foodSName(f)
              ? '1 ' + foodSName(f)
              : f.portions && f.portions.length ? shortPortion(f.portions[0].label) : amountLabel(f, foodServing(f));
            return '<button class="li-add" data-quick="' + data + '" aria-label="Log ' + esc(one) + '">+ ' + esc(one) + '</button>';
          })() +
        '</div></div>';
    };

    // something logged by hand once — no basis to scale, so it goes in as it was
    const recentRow = (m) => '<div class="lib-item" data-recent="' +
      esc(JSON.stringify({ name: m.name, kcal: m.kcal, protein: m.protein, carbs: m.carbs, fat: m.fat })) + '" role="button" tabindex="0">' +
      '<div><div class="li-name">' + esc(m.name) + '</div>' +
        '<div class="li-sub">' + macroLine(m) + '</div></div>' +
      '<span class="li-best">+</span></div>';

    const savedHtml = () => {
      // the day before, same meal — most days look like the one before
      const prev = new Date(key + 'T12:00:00'); prev.setDate(prev.getDate() - 1);
      const prevKey = dateKey(prev);
      const yday = state.nutrition.meals.filter((m) => m.date === prevKey && m.slot === slot);
      const slotTitle = (MEAL_SLOTS.find(([k]) => k === slot) || [, 'meal'])[1];
      const repeat = yday.length ? '<div class="lib-item repeat-row" data-repeat="' + prevKey + '" role="button" tabindex="0">' +
        '<div><div class="li-name">Same as ' + (key === dateKey() ? 'yesterday\'s ' + esc(slotTitle.toLowerCase()) : 'the day before') + '</div>' +
          '<div class="li-sub">' + esc(yday.map((m) => baseName(m.name)).slice(0, 3).join(', ') + (yday.length > 3 ? ' +' + (yday.length - 3) : '')) + ' · ' +
            Math.round(yday.reduce((t, m) => t + (m.kcal || 0), 0)) + ' kcal</div></div>' +
        '<span class="li-best">+</span></div>' : '';
      const mine = (state.savedMeals || []).filter((m) => !m.slot || m.slot === slot);
      if (!mine.length) return repeat;
      return repeat + '<div class="lib-group-title">Saved meals</div>' + mine.map((m) => {
        const kcal = Math.round(m.items.reduce((t, x) => t + (x.kcal || 0), 0));
        return '<div class="lib-item" data-saved="' + esc(m.id) + '" role="button" tabindex="0">' +
          '<div><div class="li-name">' + esc(m.name) + '</div>' +
            '<div class="li-sub">' + m.items.length + ' items · ' + kcal + ' kcal</div></div>' +
          '<button class="saved-del" data-delsaved="' + esc(m.id) + '" aria-label="Forget this meal">×</button></div>';
      }).join('');
    };

    const FS = window.BelaFoodSearch;
    const listHtml = (q) => {
      const query = q.trim();
      const pick = (list, n) => (!query ? list : FS ? FS.rank(list, query, n) : list.filter((f) => f.name.toLowerCase().includes(query.toLowerCase())));
      const meals = pick(myFoods().filter((f) => f.recipe), 20);
      const mine = pick(myFoods().filter((f) => !f.recipe), 30);
      const rec = pick(recents, 10);
      const lib = pick(FOOD_LIBRARY, 12);
      const usdaHits = query && FS ? FS.searchUsda(query, 15) : [];
      let html = '';
      if (meals.length) html += '<div class="lib-group-title">My meals</div>' + meals.map((f) => basisRow(f, true)).join('');
      if (mine.length) html += '<div class="lib-group-title">My foods</div>' + mine.map((f) => basisRow(f, true)).join('');
      if (rec.length) html += '<div class="lib-group-title">Logged before</div>' + rec.map(recentRow).join('');
      if (lib.length) html += '<div class="lib-group-title">Common foods</div>' + lib.map((f) => basisRow(f, false)).join('');
      if (usdaHits.length) html += '<div class="lib-group-title">More foods <i class="src-tag">USDA</i></div>' + usdaHits.map((f) => basisRow(f, false)).join('');
      if (query && FS && FS.fold(query).length >= 3) html += '<div id="offList" class="off-list"></div>';
      if (!html) html = '<p class="empty-note">No matches — add it under Custom entry and it will be waiting here next time.</p>';
      return html;
    };
    /* Packaged products, asked online once typing pauses. A slower answer
       for an older query never overwrites a newer one. */
    let offTimer = 0, offSeq = 0, offCtl = null;
    const offPaint = (box, html) => { if (box && box.isConnected) box.innerHTML = html; };
    const searchProducts = (query, list) => {
      clearTimeout(offTimer);
      if (offCtl) offCtl.abort();
      if (!FS || FS.fold(query).length < 3) return;
      const seq = ++offSeq;
      const title = '<div class="lib-group-title">Products <i class="src-tag">Open Food Facts</i></div>';
      offPaint($('#offList', list), title + '<p class="off-note">Searching products…</p>');
      offTimer = setTimeout(() => {
        offCtl = new AbortController();
        FS.searchOff(query, { signal: offCtl.signal }).then((hits) => {
          if (seq !== offSeq) return;
          offPaint($('#offList', list), title + (hits.length ? hits.map((f) => basisRow(f, false)).join('')
            : '<p class="off-note">No packaged products found for that.</p>'));
        }).catch((e) => {
          if (seq !== offSeq || (e && e.name === 'AbortError')) return;
          offPaint($('#offList', list), title + '<p class="off-note">Products need the internet — the foods above work offline.</p>');
        });
      }, 650);
    };

    openSheet('Log a meal', `
      <div class="seg seg-slot" id="slotPick">
        ${MEAL_SLOTS.map(([k, title]) => `<button data-slot="${k}" class="${k === slot ? 'is-on' : ''}">${title}</button>`).join('')}
      </div>
      <div class="search-row">
        <input class="search-field" id="foodSearch" type="search" placeholder="Search foods and products" autocomplete="off">
        <button class="scan-btn" id="scanBtn" type="button" aria-label="Scan a barcode">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16M7.5 8.5v7M10 8.5v7M12.5 8.5v7M15 8.5v7M16.5 8.5v7"/></svg>
        </button>
      </div>
      <button class="qt-open" id="qtOpen" type="button">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h10M4 17h7M17 14l2 2 3-4"/></svg>
        <span><b>Type the whole meal</b><i>200 g chicken breast, 2 eggs, banana</i></span></button>
      <div class="qt-box" id="qtBox" hidden>
        <textarea id="qtText" rows="2" placeholder="200 g chicken breast, 2 eggs, banana, 150 g ryžiai" autocomplete="off"></textarea>
        <div id="qtPrev" class="qt-prev"></div>
        <button class="btn btn-primary" id="qtAdd" disabled>Log all</button>
      </div>
      <div class="ml-ways"><button class="qt-open rc-open" id="recipeOpen" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 11h15a7.5 7.5 0 0 1-15 0ZM3.5 11h17M9 7.5c0-1.2 1-1.7 1-3M13 7.5c0-1.2 1-1.7 1-3"/></svg>
        <span><b>Create a meal</b><i>Make once, reuse</i></span></button>
      ${window.BelaEatOut ? `<button class="qt-open" id="eatOut" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12.5" cy="12" r="5.2"/><path d="M4 4v5.5M4 13v7M2.5 4v4a1.5 1.5 0 0 0 3 0V4M21 20V4c-1.3 1.5-1.7 3.5-1.5 7.5H21"/></svg>
        <span><b>Eating out</b><i>Dish and plate size</i></span></button>` : ''}</div>
      <p class="portion-per" id="mlHint">Tap a food to set the grams, or + to log the usual portion.</p>
      <div id="savedList">${savedHtml()}</div>
      <div id="foodList">${listHtml('')}</div>
      <div class="section-title">Custom entry</div>
      <div class="field"><label for="cmName">Name</label><input id="cmName" type="text" placeholder="e.g. Chicken bowl"></div>
      <div class="field" id="cmUnitWrap">
        <label>The numbers are for</label>
        <div class="seg seg-unit" id="cmUnit">
          <button data-u="whole" class="is-on">All of it</button>
          <button data-u="g">Grams</button>
          <button data-u="ml">ml</button>
          <button data-u="piece">Items</button>
        </div>
      </div>
      <div class="amount-row" id="cmAmtWrap" hidden>
        <div class="field"><label for="cmAmt">Amount</label><input id="cmAmt" type="number" inputmode="decimal" min="0" value="100"></div>
      </div>
      <p class="portion-per" id="cmHint">Enter what the whole thing has — no weighing.</p>
      <div class="field" id="cmSNameWrap">
        <label for="cmSName">Call one of those… <span class="lbl-opt">optional</span></label>
        <input id="cmSName" type="text" placeholder="e.g. slice, scoop, bowl, handful" autocomplete="off">
        <i class="field-hint">Then you can log four of them at once instead of one at a time.</i>
      </div>
      <div class="field-row">
        <div class="field"><label for="cmKcal">kcal</label><input id="cmKcal" type="number" inputmode="decimal" min="0" placeholder="0"></div>
        <div class="field"><label for="cmProtein">Protein g</label><input id="cmProtein" type="number" inputmode="decimal" min="0" placeholder="0"></div>
      </div>
      <div class="field-row">
        <div class="field"><label for="cmCarbs">Carbs g</label><input id="cmCarbs" type="number" inputmode="decimal" min="0" placeholder="0"></div>
        <div class="field"><label for="cmFat">Fat g</label><input id="cmFat" type="number" inputmode="decimal" min="0" placeholder="0"></div>
      </div>
      <label class="switch-row">
        <span><b>Remember this food</b><i id="cmSaveWhy">Keeps it under My foods, so next time it is one tap</i></span>
        <input type="checkbox" id="cmSave" checked>
      </label>
      <button class="btn btn-primary" id="cmAdd" style="margin-top:16px">Add meal</button>
    `, (body) => {
      const addMeal = (f) => {
        logMeal(f, slot, key);
        haptic('tick');
        save(); closeSheet();
        mealDayOffset = 0;
        goTab('meals');
        toast(`${f.name} logged`);
      };

      $$('#slotPick button', body).forEach((b) => b.addEventListener('click', () => {
        slot = b.dataset.slot;
        $$('#slotPick button', body).forEach((x) => x.classList.toggle('is-on', x === b));
        $('#savedList', body).innerHTML = savedHtml();
      }));

      const search = $('#foodSearch', body);
      const list = $('#foodList', body);
      const refresh = () => {
        body.classList.toggle('is-searching', !!search.value.trim());   // the answers come first
        list.innerHTML = listHtml(search.value); searchProducts(search.value.trim(), list); };
      search.addEventListener('input', refresh);
      // the offline foods arrive the first time the sheet opens; a search
      // typed before then is answered again once they are in
      if (FS && !FS.usdaReady()) FS.loadUsda('js/data/foods-usda.json?v=' + APP_VERSION).then(() => { if (search.isConnected && search.value.trim()) list.innerHTML = listHtml(search.value) + ''; }).catch(() => {});

      /* A whole meal typed in one line: each item matched against his foods,
         the common list and the offline foods, with its amount worked out —
         grams as typed, a count of eggs or slices, or one usual portion. */
      const qtText = $('#qtText', body), qtPrev = $('#qtPrev', body), qtAdd = $('#qtAdd', body);
      let qtLines = [];
      $('#qtOpen', body).addEventListener('click', () => {
        $('#qtBox', body).hidden = false;
        $('#qtOpen', body).hidden = true;
        qtText.focus();
      });
      const qtPaint = () => {
        qtLines = FS ? FS.parseMeal(qtText.value).map((ln) => {
          const f = FS.bestMatch(ln.query, [myFoods(), FOOD_LIBRARY, FS.usdaList()]);
          return f ? { ...ln, f, amount: typedAmount(f, ln) } : { ...ln, f: null };
        }) : [];
        const ok = qtLines.filter((x) => x.f);
        const tot = ok.reduce((t, x) => { const v = scaleFood(x.f, x.amount); return { kcal: t.kcal + v.kcal, protein: t.protein + v.protein }; }, { kcal: 0, protein: 0 });
        qtPrev.innerHTML = qtLines.map((x, i) => x.f
          ? '<div class="qt-row"><span class="qt-amt">' + esc(amountLabel(x.f, x.amount)) + '</span><b>' + esc(x.f.name) + '</b><i>' + scaleFood(x.f, x.amount).kcal + ' kcal</i>' +
            '<button class="qt-x" data-qx="' + i + '" aria-label="Leave out">×</button></div>'
          : '<div class="qt-row is-miss"><span class="qt-amt">?</span><b>' + esc(x.raw) + '</b><i>not found — search it above</i></div>').join('') +
          (ok.length ? '<div class="qt-total">' + ok.length + ' item' + (ok.length === 1 ? '' : 's') + ' · ' + Math.round(tot.kcal) + ' kcal · ' + round1(tot.protein) + ' g protein</div>' : '');
        qtAdd.disabled = !ok.length;
        qtAdd.textContent = ok.length ? 'Log ' + ok.length + ' item' + (ok.length === 1 ? '' : 's') : 'Log all';
      };
      qtText.addEventListener('input', qtPaint);
      qtPrev.addEventListener('click', (e) => {
        const x = e.target.closest('[data-qx]');
        if (!x) return;
        const parts = qtText.value.split(/([,;\n+]|\s+(?:and|ir|su)\s+)/i);
        // drop the n-th item and its separator, keep the rest as typed
        let n = -1;
        qtText.value = parts.filter((p) => {
          if (/^([,;\n+]|\s+(?:and|ir|su)\s+)$/i.test(p)) return true;
          if (!p.trim()) return true;
          n++;
          return n !== Number(x.dataset.qx);
        }).join('').replace(/^[\s,;+]+|[\s,;+]+$/g, '').replace(/([,;])\s*[,;]/g, '$1');
        qtPaint();
      });
      qtAdd.addEventListener('click', () => {
        const ok = qtLines.filter((x) => x.f);
        if (!ok.length) return;
        ok.forEach((x) => {
          const v = scaleFood(x.f, x.amount);
          logMeal({ name: portionName(x.f, x.amount), ...v, base: foodBaseRecord(x.f), amount: x.amount }, slot, key);
          if (x.f.src) rememberFood(x.f); else if (x.f.id) touchFood(x.f.id);
        });
        haptic('tick');
        save(); closeSheet(); mealDayOffset = 0; goTab('meals');
        toast(ok.length + ' item' + (ok.length === 1 ? '' : 's') + ' logged');
      });
      $('#scanBtn', body).addEventListener('click', () => { closeSheetNow(); scanBarcode(slot, key); });
      $('#eatOut', body)?.addEventListener('click', () => { closeSheetNow(); openEatingOut(slot, key); });
      $('#recipeOpen', body)?.addEventListener('click', () => { closeSheetNow(); openRecipeBuilder(() => openMealSheet(key, slot)); });
      list.addEventListener('click', (e) => {
        const edit = e.target.closest('[data-editfood]');
        if (edit) {
          const id = edit.dataset.editfood;
          closeSheetNow();
          const isMeal = (state.foods || []).some((f) => f.id === id && f.recipe);
          queueMicrotask(() => (isMeal ? openRecipeBuilder(() => openMealSheet(key, slot), id)
            : openFoodEditor(id, () => { closeSheetNow(); openMealSheet(key, slot); })));
          return;
        }
        const quick = e.target.closest('[data-quick]');
        if (quick) {
          const f = JSON.parse(quick.dataset.quick);
          const amount = foodServing(f);
          if (f.id) touchFood(f.id);
          else if (f.src) rememberFood(f);       // from the database: his from now on
          addMeal({ name: portionName(f, amount), ...scaleFood(f, amount), base: foodBaseRecord(f), amount });
          return;
        }
        const again = e.target.closest('[data-recent]');
        if (again) { addMeal(JSON.parse(again.dataset.recent)); return; }
        const item = e.target.closest('[data-food]');
        if (item) { const f = JSON.parse(item.dataset.food); closeSheetNow(); openPortionSheet(f, slot, key, { offerSave: !!f.src && !f.id }); }
      });

      const savedBox = $('#savedList', body);
      savedBox.addEventListener('click', (e) => {
        const del = e.target.closest('[data-delsaved]');
        if (del) {
          const gone = JSON.stringify(state.savedMeals);
          const meal = state.savedMeals.find((m) => m.id === del.dataset.delsaved);
          state.savedMeals = state.savedMeals.filter((m) => m.id !== del.dataset.delsaved);
          save(); savedBox.innerHTML = savedHtml(); haptic('tap');
          toast((meal ? meal.name : 'Meal') + ' forgotten', false, {
            label: 'Undo',
            onClick: () => {
              state.savedMeals = JSON.parse(gone);
              save(); savedBox.innerHTML = savedHtml(); haptic('tick');
            },
          });
          return;
        }
        const rep = e.target.closest('[data-repeat]');
        if (rep) {
          const items = state.nutrition.meals.filter((m) => m.date === rep.dataset.repeat && m.slot === slot);
          items.forEach((m) => logMeal({ name: m.name, kcal: m.kcal, protein: m.protein, carbs: m.carbs, fat: m.fat, base: m.base, amount: m.amount }, slot, key));
          haptic('tick');
          save(); closeSheet(); mealDayOffset = 0; goTab('meals');
          toast(items.length + ' item' + (items.length === 1 ? '' : 's') + ' from yesterday logged');
          return;
        }
        const pick = e.target.closest('[data-saved]');
        if (!pick) return;
        const meal = state.savedMeals.find((m) => m.id === pick.dataset.saved);
        if (!meal) return;
        meal.items.forEach((it) => logMeal(it, slot, key));
        save(); closeSheet(); goTab('meals');
        toast(meal.name + ' logged');
      });

      /* Custom entry. A plate in a restaurant has no gram figure on it — you
         know what the whole thing came to and nothing else — so that is what
         it asks for by default, and the amount box only appears when the
         numbers really do describe some quantity of something. Underneath,
         "the lot" is one item you had one of, so it can still be logged
         twice, or edited, like anything else. */
      let cUnit = 'whole';
      const hint = $('#cmHint', body), amt = $('#cmAmt', body);
      const whole = () => cUnit === 'whole';
      const paintHint = () => {
        const n = Number(amt.value) || 0;
        hint.textContent = whole()
          ? 'Enter what the whole thing has — no weighing.'
          : cUnit === 'piece'
            ? (n === 1 ? 'Enter what is in one of them.' : 'Enter what is in ' + round1(n) + ' of them.')
            : 'Enter what is in ' + round1(n) + ' ' + cUnit + ' of it.';
        $('#cmAmtWrap', body).hidden = whole();
        // counting pieces is already counting; naming the portion adds nothing
        $('#cmSNameWrap', body).hidden = whole() || cUnit === 'piece';
        $('#cmSaveWhy', body).textContent = whole()
          ? 'Keeps it under My foods, so next time it is one tap'
          : 'Keeps it under My foods so you never type it twice — any portion works from then on';
        $('#cmAdd', body).textContent = whole() ? 'Add meal' : 'Add ' + round1(n) + (cUnit === 'piece' ? '×' : ' ' + cUnit);
      };
      paintHint();
      amt.addEventListener('input', paintHint);
      $$('#cmUnit button', body).forEach((b) => b.addEventListener('click', () => {
        cUnit = b.dataset.u;
        $$('#cmUnit button', body).forEach((x) => x.classList.toggle('is-on', x === b));
        if (cUnit === 'piece' && Number(amt.value) === 100) amt.value = 1;
        if (cUnit !== 'piece' && Number(amt.value) === 1) amt.value = 100;
        paintHint();
      }));

      $('#cmAdd', body).addEventListener('click', () => {
        const name = $('#cmName', body).value.trim();
        const num = (sel) => Number($(sel, body).value) || 0;
        // one whole thing, of which you had one
        const unit = whole() ? 'piece' : cUnit;
        const amount = whole() ? 1 : Number(amt.value) || 0;
        const macros = { kcal: num('#cmKcal'), protein: num('#cmProtein'), carbs: num('#cmCarbs'), fat: num('#cmFat') };
        if (!name) { toast('Give the meal a name'); return; }
        if (!macros.kcal) { toast('Enter calories'); return; }
        if (!amount) { toast('Enter an amount'); return; }
        const sname = whole() ? '' : $('#cmSName', body).value.trim();
        const basis = { name, unit, per: unit === 'piece' ? 1 : 100, serving: amount, sname };
        if ($('#cmSave', body).checked) {
          const factor = (unit === 'piece' ? 1 : 100) / amount;
          rememberFood({
            ...basis,
            kcal: round1(macros.kcal * factor), protein: round1(macros.protein * factor),
            carbs: round1(macros.carbs * factor), fat: round1(macros.fat * factor),
          });
        }
        addMeal({
          name: portionName(basis, amount), ...macros,
          base: { name, unit, per: unit === 'piece' ? 1 : 100, serving: amount, sname: sname || undefined,
            ...(() => { const k = (unit === 'piece' ? 1 : 100) / amount;
              return { kcal: Math.round(macros.kcal * k), protein: round1(macros.protein * k),
                carbs: round1(macros.carbs * k), fat: round1(macros.fat * k) }; })() },
          amount,
        });
      });
    });
  }

  /* ================= WORKOUT TAB ================= */

  // month of dots — one per day, filled when the day is in \`days\`
  function monthDots(monthDate, days) {
    const y = monthDate.getFullYear(), m = monthDate.getMonth();
    const total = new Date(y, m + 1, 0).getDate();
    const todayK = dateKey();
    let out = '';
    for (let i = 1; i <= total; i++) {
      const k = dateKey(new Date(y, m, i));
      out += '<span class="dot ' + (days.has(k) ? 'on' : '') + (k === todayK ? ' today' : '') + '"></span>';
    }
    // how many sessions that month, next to its name
    let count = 0;
    for (let i = 1; i <= total; i++) if (days.has(dateKey(new Date(y, m, i)))) count++;
    return '<div class="dot-month"><span class="dm-label">' +
      monthDate.toLocaleDateString(undefined, { month: 'short' }) +
      (count ? ' · <b class="dm-count">' + count + '</b>' : '') +
      '</span><div class="dm-grid">' + out + '</div></div>';
  }

  /* what a session actually contained, for the card that stands in for it */
  function sessionExercises(w, max = 3) {
    const names = (w.exercises || []).map((e) => exerciseById(e.exerciseId)?.name).filter(Boolean);
    if (!names.length) return 'No exercises';
    const short = names.slice(0, max).map((n) => n.replace(/^(Barbell|Dumbbell|Cable|Machine|Seated) /, ''));
    return short.join(' · ') + (names.length > max ? ' +' + (names.length - max) : '');
  }

  /* ---- today's session, at the top of Workouts (17.1) ----
     What he came to do is the first thing on the page: the routine, the
     weights the coach will set (the same shaping a real start does, on a
     copy), the goal it moves, and one Start. */
  let wkPick = null;       // the other routine he chose to look at, for today only
  function previewSession(tpl) {
    const w = { name: tpl.name, exercises: tpl.exercises.map((e) => ({ ...newExerciseEntry(e.exerciseId, tplSets(e), e.targetReps), ...(e.ss ? { ss: e.ss } : {}) })) };
    shapeSession(w, tpl, true);
    return w;
  }
  function previewLoad(ex) {
    const work = ex.sets.filter((st) => (st.type || 'N') !== 'W');
    const st = work[work.length - 1];
    if (!st) return '';
    if (isCardio(ex.exerciseId)) return '<b>' + (st.target || 15) + ' min</b>';
    const reps = st.targetR ?? (st.target ? st.target + (st.targetMax && st.targetMax !== st.target ? '–' + st.targetMax : '') : ex.targetReps);
    return '<i>' + (reps ? work.length + ' × ' + esc(String(reps)) : work.length + ' set' + (work.length === 1 ? '' : 's')) + '</i>' +
      (st.targetW ? '<b>' + fmtNum(st.targetW) + ' ' + esc(exUnit(ex)) + '</b>' : '');
  }
  /* The goals a list of exercises works towards: the lifts themselves
     first, a sessions goal only when no lift here has its own. */
  function goalsMovedBy(exIds) {
    try {
      const l = LIFE && life();
      if (!l) return [];
      const S = lifeSnapshot();
      const open = l.goals.filter((g) => !g.archived && !g.doneAt).map((g) => ({ g, x: null }));
      const lifts = open.filter(({ g }) => g.metric === 'e1rm' && exIds.includes(g.ref));
      const list = lifts.length ? lifts : open.filter(({ g }) => g.metric === 'workouts');
      return list.map(({ g }) => ({ g, x: LIFE.goal(S, g) })).filter(({ x }) => !x.reached).slice(0, 2);
    } catch (e) { return []; }
  }
  const liftGoal = (exId) => goalsMovedBy([exId]).find(({ g }) => g.metric === 'e1rm') || null;
  function nextSession() {
    for (let k = 1; k <= 7; k++) {
      const i = todayIndex() + k;
      const t = plannedOn(i % 7, i > 6 ? 1 : 0);
      if (t && !t.rest) return (k === 1 ? 'Tomorrow' : DAY_FULL[i % 7]) + ' · ' + t.name;
    }
    return '';
  }
  function todayCardHTML() {
    const key = dateKey();
    const active = state.activeWorkout;
    const next = () => { const n = nextSession(); return n ? '<p class="wt-next"><span>Next</span>' + esc(n) + '</p>' : ''; };
    if (active) {
      return '<div class="card wk-today wk-active">' +
        '<div class="wa-top"><span class="wa-live"></span><span class="micro">In progress</span></div>' +
        '<h3>' + esc(active.name) + '</h3>' +
        '<p class="muted">' + loggedSets(active).length + ' of ' + active.exercises.reduce((n, ex) => n + ex.sets.length, 0) + ' sets logged · ' + (Date.now() - active.startedAt < 6e4 ? 'just started' : 'started ' + fmtDuration(Date.now() - active.startedAt) + ' ago') + '</p>' +
        '<button class="btn btn-primary" id="resumeWorkout">Resume workout</button>' +
      '</div>';
    }
    const did = doneOnDay(key);
    if (did) {
      const n = loggedSets(did).length, vol = Math.round(workoutVolume(did));
      const mins = did.finishedAt ? fmtDuration(did.finishedAt - did.startedAt) : '';
      return '<div class="card wk-today is-done">' +
        '<div class="wt-top"><span class="micro">Today</span><span class="wt-done"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.6 10 17.6 19 6.8"/></svg>Done</span></div>' +
        '<h3>' + esc(did.name) + '</h3>' +
        '<p class="muted">' + [n ? n + ' set' + (n === 1 ? '' : 's') : '', vol ? vol.toLocaleString() + ' ' + unit() : '', mins].filter(Boolean).map(esc).join(' · ') + '</p>' +
        next() + '</div>';
    }
    const planned = plannedFor(todayIndex());
    const advice = todaysAdvice();
    const picked = wkPick && wkPick.key === key ? templateById(wkPick.id) : null;
    if (!picked && (isRestDay(key) || (planned && planned.rest))) {
      return '<div class="card wk-today is-rest"><div class="wt-top"><span class="micro">Today</span></div>' +
        '<h3>Rest day</h3><p class="muted">Nothing to do here. Recovery is part of the plan.</p>' + next() + '</div>';
    }
    const tpl = picked || planned || (advice && templateById(advice.id));
    if (!tpl) {
      return '<div class="card wk-today is-open"><div class="wt-top"><span class="micro">Today</span></div>' +
        '<h3>Nothing planned</h3><p class="muted">Start a routine below, or tap a day in the plan to set one.</p>' + next() + '</div>';
    }
    const exs = previewSession(tpl).exercises;
    const shown = exs.length > 7 ? exs.slice(0, 6) : exs;
    const moved = goalsMovedBy(exs.map((e) => e.exerciseId));
    const other = picked && planned && !planned.rest && picked.id !== planned.id ? { id: planned.id, text: 'Back to ' + planned.name + ', as planned' }
      : !picked && advice && advice.alt && advice.id !== tpl.id ? advice : null;
    return '<div class="card wk-today">' +
      '<div class="wt-top"><span class="micro">' + (picked || planned ? 'Today' : 'Nothing planned · this one fits') + '</span><span class="wc-note">~' + templateMinutes(tpl) + ' min</span></div>' +
      '<h3>' + esc(tpl.name) + '</h3>' +
      '<div class="wt-list">' + shown.map((ex) => '<div class="wt-ex"><span>' + esc(exerciseById(ex.exerciseId)?.name ?? '?') +
        (ex.deload ? ' <em>Lighter</em>' : ex.coach && ex.coach.up ? ' <em class="is-up">Up</em>' : '') + '</span>' + previewLoad(ex) + '</div>').join('') +
        (exs.length > shown.length ? '<div class="wt-ex is-more"><span>and ' + (exs.length - shown.length) + ' more</span></div>' : '') + '</div>' +
      moved.map(({ g, x }) => '<button class="wt-goal" data-lifegoal="' + esc(g.id) + '"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 19 10 7l4 7 2-3.2L20.5 19Z"/></svg><span>Moves <b>' + esc(g.title) + '</b></span><i>' + esc(goalNow(g, x)) + '</i></button>').join('') +
      (lifeCtx.week ? lifeCtx.week.lineHTML(['workouts', 'muscle']) : '') +
      (other ? '<button class="wt-alt" data-wkpick="' + esc(other.id) + '"><span>' + esc(other.text) + '</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9.5 6 6 6-6 6"/></svg></button>' : '') +
      '<button class="btn btn-primary" id="wkStart" data-start="' + esc(tpl.id) + '">Start ' + esc(tpl.name) + '</button>' +
    '</div>';
  }
  /* A tap on a routine while another session has sets in it used to replace
     that session without a word. */
  function startOver(id) {
    const w = state.activeWorkout;
    if (!w || !loggedSets(w).length) { startWorkout(id); return; }
    confirmAction({
      title: 'A workout is running',
      message: '"' + esc(w.name) + '" has ' + loggedSets(w).length + ' logged set' + (loggedSets(w).length === 1 ? '' : 's') + '. Starting another one throws them away.',
      confirm: 'Discard and start',
      onConfirm: () => startWorkout(id),
    });
  }
  function deleteRoutine(id, after) {
    const tpl = templateById(id);
    const planned = (state.schedule || []).filter((x) => x === id).length;
    confirmAction({
      title: 'Delete routine',
      message: 'Delete "' + esc(tpl ? tpl.name : 'this routine') + '"? Workouts you already logged from it stay in your history.' +
        (planned ? ' ' + planned + ' day' + (planned === 1 ? '' : 's') + ' in your weekly plan will be cleared.' : '') +
        (isBuiltinId(id) ? ' It came with the app, so you can bring it back later.' : ''),
      confirm: 'Delete routine',
      onConfirm: () => undoable('Routine deleted', () => {
        state.templates = (state.templates || []).filter((t) => t.id !== id);
        if (isBuiltinId(id)) state.tplHidden = [...new Set([...(state.tplHidden || []), id])];
        state.schedule = (state.schedule || []).map((x) => (x === id ? null : x));
        if (after) after();
      }),
    });
  }

  function renderWorkout() {
    const v = $('#view');
    const templates = allTemplates();
    const active = state.activeWorkout;
    const last = state.workouts[0];
    const workoutDays = new Set(state.workouts.map((w) => dateKey(new Date(w.startedAt))));
    const now = new Date();
    // the plan card carries dates, and can be dragged back and forth a week
    // at a time — the plan itself repeats, what changes is which days it hit
    const planMonday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7) + planWeekOffset * 7);
    const planThu = new Date(planMonday); planThu.setDate(planThu.getDate() + 3);
    const planWeekLabel = 'Week ' + (Math.floor((planThu.getDate() - 1) / 7) + 1) + ' · ' +
      planThu.toLocaleDateString(undefined, { month: 'long' });
    const weekAgo = weekStart();
    const vol7 = state.workouts.filter((w) => w.startedAt >= weekAgo).reduce((t, w) => t + workoutVolume(w), 0);
    const count7 = state.workouts.filter((w) => w.startedAt >= weekAgo).length;
    const streak = streakWeeks();

    const doneToday = workoutDays.has(dateKey());
    const goalN = planFor(0).filter((x) => x && x !== 'rest').length;
    v.innerHTML =
      '<div class="page-head">' +
        '<div><h2>Workouts</h2><p class="subtitle">' + (count7 + (goalN >= count7 && goalN ? ' of ' + goalN : '') + ' session' + ((goalN || count7) === 1 ? '' : 's') + ' this week') + '</p></div>' +
      '</div>' +

      todayCardHTML() +
      (active ? '' : '<div class="wk-ways">' +
        '<button class="wk-way" id="startEmpty"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5.5v13M5.5 12h13"/></svg><span>Empty workout</span></button>' +
        '<button class="wk-way" id="wkHome">' + HOUSE_ICON + '<span>Home workout</span></button>' +
        (doneToday ? '' : '<button class="wk-way' + (isRestDay(dateKey()) ? ' is-on' : '') + '" id="restToday" aria-pressed="' + isRestDay(dateKey()) + '">' +
          '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10Z"/></svg>' +
          '<span>' + (isRestDay(dateKey()) ? 'Undo rest day' : 'Rest day') + '</span></button>') +
      '</div>') +

      '<div class="card wk-plan week-wrap">' +
        '<div class="wc-head"><span class="micro">Weekly plan</span><span class="wc-note">' +
          (weekOverride(planWeekOffset) ? 'Moved for this week' : 'Tap a day to set it') + '</span></div>' +
        '<div class="ws-head">' +
          '<button class="ws-nav" id="plPrev" aria-label="Earlier week">‹</button>' +
          '<button class="ws-label' + (planWeekOffset ? ' is-off' : '') + '" id="plLabel">' + planWeekLabel +
            (planWeekOffset ? '<i>back to this week</i>' : '') + '</button>' +
          '<button class="ws-nav" id="plNext" aria-label="Later week"' + (planWeekOffset >= 4 ? ' disabled' : '') + '>›</button>' +
        '</div>' +
        '<div class="plan-row">' +
          DOW_LABELS.map((L, i) => {
            const t = plannedOn(i, planWeekOffset);
            const d = new Date(planMonday); d.setDate(d.getDate() + i);
            const key = dateKey(d);
            const trained = workoutDays.has(key);
            const rested = !trained && isRestDay(key);
            const did = trained ? doneOnDay(key) : null;
            const didR = did && workoutRoutine(did);
            const swapped = !!did && !!t && !t.rest && (!didR || didR.id !== t.id);
            return '<button class="plan-day ' + (key === dateKey() ? 'is-today' : '') + (t && t.rest ? ' is-rest' : t ? ' is-set' : '') +
              (trained ? ' is-done' : '') + (rested ? ' is-rested' : '') + (swapped ? ' is-swapped' : '') + '" data-plan="' + i + '"' +
              (swapped ? ' title="Planned ' + esc(t.name) + '"' : '') + '>' +
              '<span>' + L.slice(0, 1) + ' ' + d.getDate() + '</span><b>' + esc(rested ? 'Rest' : did ? doneShort(did) : planShort(t)) + '</b></button>';
          }).join('') +
        '</div>' +
        (planWeekOffset === 0 ? planSwapHTML() : '') +
      '</div>' +

      '<div class="section-title wk-sect">Routines<i>Tap to start, hold for more</i></div>' +
      '<div class="tpl-list">' +
        templates.map((t) =>
          '<div class="tpl-item" data-tpl="' + esc(t.id) + '" role="button" tabindex="0">' +
            '<div>' +
              '<div class="li-name">' + esc(t.name) + '</div>' +
              '<div class="li-sub">~' + templateMinutes(t) + ' min · ' + t.exercises.length + ' exercise' + (t.exercises.length === 1 ? '' : 's') + ' · ' +
                [...new Set(t.exercises.map((e) => exerciseById(e.exerciseId)?.muscle).filter(Boolean))].slice(0, 3).join(', ') + '</div>' +
            '</div>' +
            '<div class="tpl-acts">' +
              '<button class="icon-btn" data-edit-tpl="' + esc(t.id) + '" aria-label="Edit routine">' +
                '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17Z"/></svg></button>' +
            '</div>' +
          '</div>').join('') +
        (templates.length ? '' : '<p class="empty-note" style="padding:14px">No routines. Add one, or bring the originals back.</p>') +
        '<button class="tpl-add" id="newRoutine2">' +
          '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5.5v13M5.5 12h13"/></svg>New routine</button>' +
      '</div>' +


      trainerHTML() +
      (lifeCtx.versus ? lifeCtx.versus.lineHTML('lift') : '') +
      muscleBalanceHTML() +

      '<div class="card wk-cons">' +
        '<div class="wc-head"><span class="micro">Consistency</span>' +
          '<span class="wc-note">' + state.workouts.length + (state.workouts.length === 1 ? ' session' : ' sessions') + (streak >= 2 ? ' · ' + streak + '-week streak' : '') + '</span></div>' +
        '<div class="dot-months">' +
          monthDots(new Date(now.getFullYear(), now.getMonth() - 2, 1), workoutDays) +
          monthDots(new Date(now.getFullYear(), now.getMonth() - 1, 1), workoutDays) +
          monthDots(new Date(now.getFullYear(), now.getMonth(), 1), workoutDays) +
        '</div>' +
        '<div class="wk-foot">' +
          '<button class="wk-last" id="wkLast"><span class="micro">Last session</span>' +
            '<b>' + (last ? esc(last.name) : 'None yet') + '</b>' +
            '<i>' + (last ? esc(fmtShortDate(last.startedAt)) + ' · ' + loggedSets(last).length + ' sets' : 'Your first one lands here') + '</i></button>' +
          '<div><span class="micro">Lifted this week</span>' +
            '<b class="wv-num"><span data-roll="vol7" data-roll-to="' + Math.round(vol7) + '">' + Math.round(vol7).toLocaleString() + '</span><i>' + esc(unit()) + '</i></b></div>' +
        '</div>' +
      '</div>';

    if (active) $('#resumeWorkout').addEventListener('click', () => { workoutOpen = true; openWkEntry(); render(); });
    $('#wkStart', v)?.addEventListener('click', (e) => startWorkout(e.currentTarget.dataset.start));
    if (lifeCtx.versus) lifeCtx.versus.wire(v);
    $('[data-challenge]', v)?.addEventListener('click', () => lifeCtx.week.openCard());
    $$('[data-lifegoal]', v).forEach((b) => b.addEventListener('click', () => openPlannerGoal(b.dataset.lifegoal)));
    $$('[data-wkpick]', v).forEach((b) => b.addEventListener('click', () => { wkPick = { key: dateKey(), id: b.dataset.wkpick }; haptic('tap'); render(); }));
    $('#startEmpty', v)?.addEventListener('click', () => startWorkout());
    $('#wkHome', v)?.addEventListener('click', () => openHomeSheet());
    $('#restToday', v)?.addEventListener('click', () => toggleRestDay(dateKey()));
    wirePlanSwap(v);
    if (mbView === 'recovery') {
      const rec = muscleRecovery();
      const lv = {};
      Object.keys(rec).forEach((m) => { lv[m] = recoveryLevel(rec[m]); });
      wireMuscleMap(v, lv, '', (x) => x || 'l0', (m) => recoveryWords(m, rec[m]));
    } else {
      wireMuscleMap(v, muscleLoad(state.workouts.filter((w) => w.startedAt >= weekStart())), ' this week', weekLevel);
    }
    $$('#mbView button', v).forEach((b) => b.addEventListener('click', () => {
      if (mbView === b.dataset.v) return;
      mbView = b.dataset.v;
      haptic('tap');
      render();
    }));
    wireInsights(v);
    wireCoachCard(v);
    $('#newRoutine2').addEventListener('click', () => openRoutineBuilder());

    $$('.plan-day', v).forEach((b) => b.addEventListener('click', () => openPlanPicker(Number(b.dataset.plan), planWeekOffset)));
    const showPlanWeek = (off) => { planWeekOffset = Math.max(-52, Math.min(4, off)); render(); };
    $('#plPrev', v).addEventListener('click', () => showPlanWeek(planWeekOffset - 1));
    $('#plNext', v).addEventListener('click', () => showPlanWeek(planWeekOffset + 1));
    $('#plLabel', v).addEventListener('click', () => showPlanWeek(0));
    const planCard = $('.wk-plan', v);
    let planTouch = null;
    planCard.addEventListener('touchstart', (e) => {
      planTouch = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, at: Date.now() } : null;
    }, { passive: true });
    planCard.addEventListener('touchend', (e) => {
      if (!planTouch) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - planTouch.x, dy = t.clientY - planTouch.y;
      const quick = Date.now() - planTouch.at < 700;
      planTouch = null;
      if (!quick || Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      claimGesture();
      showPlanWeek(planWeekOffset + (dx < 0 ? 1 : -1));
    }, { passive: true });
    $('#wkLast').addEventListener('click', () => { if (last) { progressSeg = 'history'; expandedHistoryId = last.id; goTab('profile'); } });
    $$('.tpl-item', v).forEach((el) => {
      el.addEventListener('click', (e) => {
        const editBtn = e.target.closest('[data-edit-tpl]');
        if (editBtn) { openRoutineBuilder(editBtn.dataset.editTpl); return; }
        startOver(el.dataset.tpl);
      });
      longPress(el, () => openTemplateMenu(el.dataset.tpl));
    });
  }

  /* Hold a routine for the things you do to one now and then: copy it as the
     start of the next one, or move it up the list. */
  function openTemplateMenu(id) {
    const tpl = templateById(id);
    if (!tpl) return;
    const list = allTemplates().map((t) => t.id);
    const at = list.indexOf(id);
    haptic('tap');
    openSheet(tpl.name, `
      <div class="menu-list">
        <button class="menu-item" data-act="up" ${at <= 0 ? 'disabled' : ''}>${MI.up}Move up</button>
        <button class="menu-item" data-act="down" ${at >= list.length - 1 ? 'disabled' : ''}>${MI.down}Move down</button>
        <button class="menu-item" data-act="copy">${MI.copy}Duplicate</button>
        <button class="menu-item" data-act="edit">${MI.edit}Edit</button>
        <button class="menu-item danger" data-act="delete">${BIN_ICON}Delete</button>
      </div>`, (body) => {
      body.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-act]');
        if (!b || b.disabled) return;
        const act = b.dataset.act;
        if (act === 'edit') { closeSheetNow(); openRoutineBuilder(id); return; }
        if (act === 'delete') { closeSheetNow(); deleteRoutine(id); return; }
        if (act === 'copy') {
          const made = duplicateTemplate(id);
          haptic('tick');
          closeSheet(); save(); render();
          toast('Copied as "' + made.name + '"');
          return;
        }
        if (moveTemplate(id, act === 'up' ? -1 : 1)) { haptic('tick'); save(); }
        closeSheet(); render();
      });
    });
  }

  /* ---- sheets of the logger (18.1) ----
     Everything reached from the page he trains on opens through here: a title
     that says what, a line under it that says for which exercise or set, and
     the choices at the bottom where the thumb is. One sheet leading to the
     next (menu -> rest) changes in place instead of dropping and rising. */
  let wkSwap = false;
  function swapSheet() { wkSwap = true; closeSheetNow(); }
  function wkSheet(title, sub, html, onMount) {
    const swap = wkSwap;
    wkSwap = false;
    $('#toastRoot').replaceChildren();   // a message still up would sit on the choices
    openSheet(title, html, (body) => {
      const sheet = body.closest('.sheet');
      sheet.classList.add('wk-sheet');
      if (swap) sheet.parentNode.classList.add('is-swap');
      const h = $('.sheet-head h3', sheet);
      const box = document.createElement('div');
      box.className = 'wks-title';
      h.replaceWith(box);
      box.appendChild(h);
      if (sub) box.insertAdjacentHTML('beforeend', '<p class="wks-sub">' + esc(sub) + '</p>');
      if (onMount) onMount(body);
    });
  }
  const exName = (ex) => exerciseById(ex.exerciseId)?.name ?? 'Exercise';
  /* a number with a − and a + either side of it, big enough for a thumb */
  const wkStepHTML = (id, label, value, u) => '<div class="wks-step">' +
    '<button type="button" data-step="-1" aria-label="Less">−</button>' +
    '<label for="' + id + '"><input id="' + id + '" type="number" inputmode="decimal" min="0" step="any" value="' + (value ?? '') + '" placeholder="0" aria-label="' + esc(label) + '"><i>' + esc(u) + '</i></label>' +
    '<button type="button" data-step="1" aria-label="More">+</button></div>';
  function wireWkStep(body, step, paint) {
    const box = $('.wks-step input', body);
    $$('.wks-step [data-step]', body).forEach((b) => b.addEventListener('click', () => {
      const v = Number(box.value) || 0, d = Number(b.dataset.step);
      // onto the grid first, then along it
      const next = d > 0 ? Math.floor(v / step + 1e-6) * step + step : Math.ceil(v / step - 1e-6) * step - step;
      box.value = Math.max(0, Math.round(next * 100) / 100);
      haptic('tap'); paint();
    }));
    box.addEventListener('focus', () => box.select());
    box.addEventListener('input', paint);
    return box;
  }

  function confirmDiscard(fromLogger, fromFinish) {
    const w = state.activeWorkout;
    if (!w) return;
    const sets = loggedSets(w).length, edit = !!w.editingId;
    /* Keeping it is the filled button and the one under the thumb; throwing it
       away is quiet, and can be taken back for as long as the toast is up. */
    wkSheet(edit ? 'Discard changes?' : fromFinish ? 'Nothing logged yet' : 'Discard workout?', w.name, '' +
      '<p class="confirm-msg">' + (edit
        ? 'Your edits are thrown away. The saved workout stays exactly as it was.'
        : sets
          ? (sets === 1 ? 'Your 1 logged set goes' : 'Your ' + sets + ' logged sets go') + ' with it. To keep ' + (sets === 1 ? 'it' : 'them') + ', use Finish instead.'
          : fromFinish ? 'Log a set and it can be saved. Or leave it here, nothing will be lost.' : 'Nothing is logged yet, so nothing will be lost.') + '</p>' +
      '<div class="btn-row"><button class="btn btn-quiet wks-bad" id="cfYes">Discard</button>' +
      '<button class="btn btn-primary" id="cfNo">' + (edit ? 'Keep editing' : 'Keep training') + '</button></div>',
    (body) => {
      $('#cfNo', body).addEventListener('click', () => closeSheet());
      $('#cfYes', body).addEventListener('click', () => {
        haptic('warn');
        closeSheet();
        state.activeWorkout = null;
        workoutOpen = false;
        if (w.rest) dropRestNote();       // after a reload nothing else knows one is booked
        if (fromLogger) closeWkEntry();
        save(); render();
        if (!sets) return;
        toast(edit ? 'Changes discarded' : 'Workout discarded', false, { label: 'Undo', onClick: () => {
          if (state.activeWorkout) { toast('Another workout is already running'); return; }
          state.activeWorkout = w;
          workoutOpen = true;
          if (restLeft(w)) bookRestNote();
          openWkEntry();
          save(); render();
        } });
      });
    });
  }

  /* Opening the app on a session you walked away from. Saying nothing and
     letting the clock run to 48:00:01 is the one thing that is certainly
     wrong, so it asks — and offers the time you actually stopped. */
  function checkStaleWorkout() {
    const w = state.activeWorkout;
    if (!workoutStale(w)) return;
    const sets = loggedSets(w).length;
    const ended = workoutEndedAt(w);
    const at = new Date(ended).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    const back = Math.round((new Date(dateKey() + 'T12:00') - new Date(dateKey(new Date(ended)) + 'T12:00')) / 864e5);
    const day = back <= 0 ? 'today' : back === 1 ? 'yesterday' : back < 7 ? 'on ' + new Date(ended).toLocaleDateString(undefined, { weekday: 'long' })
      : 'on ' + new Date(ended).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    openSheet('Still running', `
      <p class="confirm-msg">${sets
        ? `Your last set in ${esc(w.name)} was ${esc(day)} at ${esc(at)}. Save it as finished then?`
        : `${esc(w.name)} is still open from ${esc(day)}, with nothing logged.`}</p>
      ${sets ? `<button class="btn btn-primary" id="swFinish">Finish at ${esc(at)} · ${sets} set${sets === 1 ? '' : 's'}</button>` : ''}
      <button class="btn btn-quiet" id="swKeep" style="margin-top:10px">Keep going</button>
      <button class="btn btn-quiet sw-drop" id="swDrop" style="margin-top:10px">Discard it</button>
    `, (body) => {
      $('#swFinish', body)?.addEventListener('click', () => {
        closeSheetNow();
        workoutOpen = true;
        openWkEntry();
        render();
        queueMicrotask(finishWorkout);
      });
      $('#swDrop', body).addEventListener('click', () => {
        closeSheetNow();
        confirmDiscard(false);
      });
      $('#swKeep', body).addEventListener('click', () => {
        /* Carrying on means carrying on from now — otherwise the duration
           still counts the hours it sat there. */
        const gap = Date.now() - (lastSetAt(w) ?? w.startedAt);
        w.startedAt += gap;
        closeSheet();
        save(); render();
      });
    });
  }

  // the phone kept the app open all night: ask when he comes back to it, too
  addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || $('#sheetRoot').children.length) return;
    if (workoutStale(state.activeWorkout)) checkStaleWorkout();
  });

  /* -------- progress: what the history says --------
     A lift's sessions as their best estimated one-rep max, oldest first —
     the yardstick for "going up", "stalled" and the 5/3/1 training max. */
  const DAY = 864e5;
  function liftSessions(exId) {
    const out = [];
    for (const w of state.workouts) {
      const ex = w.exercises.find((e) => e.exerciseId === exId);
      if (!ex) continue;
      const work = ex.sets.filter((st) => isWorkingSet(st) && st.weight && st.reps);
      if (!work.length) continue;
      out.push({ t: w.startedAt, best: Math.max(...work.map((st) => est1RM(st.weight, st.reps))),
        top: Math.max(...work.map((st) => st.weight)) });
    }
    return out.sort((a, b) => a.t - b.t);
  }
  const recentLifts = (days) => [...new Set(state.workouts.filter((w) => w.startedAt >= Date.now() - days * DAY)
    .flatMap((w) => w.exercises.map((e) => e.exerciseId)))].filter((id) => !isCardio(id));
  const deloading = (id) => (Number(exPref(id).deloadUntil) || 0) > Date.now();

  /* Stalled: done four times or more, and the last three sessions have not
     beaten the best one before them. Three is enough to be more than a bad
     day, and few enough to catch it before it becomes a month. */
  function stalledLifts() {
    return recentLifts(42).map((id) => {
      const ss = liftSessions(id);
      if (ss.length < 4 || deloading(id)) return null;
      const last = ss.slice(-3), before = ss.slice(0, -3);
      const bestBefore = Math.max(...before.map((x) => x.best));
      if (Math.max(...last.map((x) => x.best)) > bestBefore * 1.005) return null;
      return { id, best: bestBefore, sessions: last.length };
    }).filter(Boolean);
  }
  /* the lift that has come furthest in four weeks */
  function biggestGain() {
    let top = null;
    recentLifts(28).forEach((id) => {
      const ss = liftSessions(id);
      const now = ss.filter((x) => x.t >= Date.now() - 28 * DAY);
      const then = ss.filter((x) => x.t < Date.now() - 28 * DAY && x.t >= Date.now() - 70 * DAY);
      if (!now.length || !then.length) return;
      const gain = Math.max(...now.map((x) => x.best)) - Math.max(...then.map((x) => x.best));
      if (gain > 0.5 && (!top || gain > top.gain)) top = { id, gain };
    });
    return top;
  }
  function monthVolumes() {
    const by = {};
    state.workouts.forEach((w) => {
      const d = new Date(w.startedAt);
      const k = d.getFullYear() * 12 + d.getMonth();
      by[k] = (by[k] || 0) + workoutVolume(w);
    });
    return by;
  }

  /* What is worth saying about the training, most useful first. Each one is
     a line you can act on or be glad about — never a chart restated. */
  /* ---- weekly volume: sets per muscle against a target ----
     Ten hard sets a muscle a week is the usual floor for growth (Settings
     changes it). Only muscles he actually trains (anything in the last four
     weeks) are held to it, and the target is paced across the week, so
     Tuesday is not "behind" for not having done Friday's work yet. */
  const weeklyTarget = () => Number(state.settings.weeklySets) || 10;
  function weekStart(d = new Date()) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)).getTime(); }
  function volumeBehind(extra = {}) {
    const target = weeklyTarget();
    const day = (new Date().getDay() + 6) % 7;                       // 0 = Monday
    const pace = target * (day + 1) / 7;
    const week = muscleLoad(state.workouts.filter((w) => w.startedAt >= weekStart()));
    const trained = muscleLoad(state.workouts.filter((w) => w.startedAt >= Date.now() - 28 * DAY));
    return Object.keys(MUSCLE_NAMES)
      .filter((m) => (trained[m] || 0) >= 2)
      .map((m) => ({ m, done: (week[m] || 0) + (extra[m] || 0), target, pace, left: 6 - day }))
      .filter((x) => x.done <= x.pace - 2)
      .sort((a, b) => (b.pace - b.done) - (a.pace - a.done));
  }

  function insights() {
    const out = [];
    const u = unit();
    const behind = volumeBehind().filter((x) => x.left <= 3);      // from Thursday on, while it can still be caught
    if (behind.length) {
      const top = behind.slice(0, 3);
      out.push({ kind: 'vol',
        title: 'Behind this week: ' + top.map((x) => MUSCLE_NAMES[x.m]).join(', '),
        body: top.map((x) => MUSCLE_NAMES[x.m] + ' ' + fmtSets(x.done) + ' of ' + x.target).join(' · ') +
          ' sets, ' + (top[0].left ? top[0].left + ' day' + (top[0].left === 1 ? '' : 's') + ' left' : 'last day') + '. The coach adds a set where it can.' });
    }
    stalledLifts().forEach((x) => {
      const name = exerciseById(x.id)?.name ?? 'A lift';
      out.push({ kind: 'stall', id: x.id,
        title: name + ' has stalled',
        body: 'No new best in ' + x.sessions + ' sessions (est. 1RM ' + fmtNum(Math.round(x.best * 2) / 2) + ' ' + u + '). ' +
          (state.settings.autoProgress !== false ? 'The coach makes the next week of it 10% lighter, which usually breaks it.' : 'A lighter week usually breaks it.'),
        action: state.settings.autoProgress !== false ? '' : 'Deload for a week' });
    });
    const g = biggestGain();
    if (g) out.push({ kind: 'up', title: (exerciseById(g.id)?.name ?? 'A lift') + ' is moving',
      body: '+' + fmtNum(Math.round(g.gain * 2) / 2) + ' ' + u + ' on your estimated 1RM in four weeks.' });
    const vols = monthVolumes();
    const d = new Date(), cur = d.getFullYear() * 12 + d.getMonth();
    const past = Object.keys(vols).map(Number).filter((k) => k < cur);
    if (past.length && vols[cur]) {
      const bestPast = Math.max(...past.map((k) => vols[k]));
      if (vols[cur] > bestPast) out.push({ kind: 'best', title: 'Best month yet',
        body: Math.round(vols[cur]).toLocaleString() + ' ' + u + ' lifted so far — more than any month before.' });
    }
    const streak = streakWeeks();
    if (streak >= 2) {
      const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)).getTime();
      const thisWeek = state.workouts.some((w) => w.startedAt >= monday);
      out.push({ kind: 'streak', title: streak + '-week streak',
        body: thisWeek ? 'Trained every week for ' + streak + ' weeks running.' : 'One session this week keeps it going.' });
    }
    const monthStart = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
    const prs = state.workouts.filter((w) => w.startedAt >= monthStart)
      .reduce((n, w) => n + w.exercises.reduce((m, e) => m + e.sets.filter((st) => st.pr).length, 0), 0);
    if (prs) out.push({ kind: 'pr', title: prs + ' record' + (prs === 1 ? '' : 's') + ' this month', body: 'Every one of them is in Records & history.' });
    return out;
  }
  const INSIGHT_ICON = {
    stall: '<path d="M4 15h5l2-5 3 9 2-4h4"/>',
    up: '<path d="M4 17 10 11l4 4 6-7M15 8h5v5"/>',
    best: '<path d="m12 3.8 2.5 5.2 5.6.7-4.1 3.9 1 5.6-5-2.7-5 2.7 1-5.6-4.1-3.9 5.6-.7Z"/>',
    streak: '<path d="M12 21c-3.6 0-6-2.4-6-5.6 0-3.9 3.7-5.2 4-9.4 2.5 1.7 3.4 4 3.2 6.2 1-.6 1.6-1.6 1.8-2.8 1.7 1.5 3 3.6 3 6 0 3.2-2.4 5.6-6 5.6Z"/>',
    pr: '<path d="M7 4h10v4a5 5 0 0 1-10 0ZM12 13v4M8.5 20h7M7 6H4.5a2.5 2.5 0 0 0 2.5 3M17 6h2.5a2.5 2.5 0 0 1-2.5 3"/>',
    vol: '<path d="M5 19V11M10 19V6M15 19v-5M20 19V9"/>',
  };
  /* One block for the coach on Workouts: how today and the week look, then
     only what needs doing or is worth knowing. The streak is already told by
     Consistency below, so it is not said again here. */
  function trainerHTML() {
    const rows = insights().filter((x) => x.kind !== 'streak').slice(0, 3);
    const head = coachCardHTML('workout', rows.length);
    if (!head && !rows.length) return '';
    return '<div class="card ins-card wk-coach">' + head + rows.map(insightRow).join('') + '</div>';
  }
  function insightsHTML(limit = 4) {
    // what needs doing is on Workouts, with its button; here only what went well
    const list = insights().filter((x) => x.kind !== 'vol' && x.kind !== 'stall').slice(0, limit);
    if (!list.length) return '';
    return '<div class="card ins-card"><div class="mb-head"><span class="micro">Going well</span></div>' +
      list.map(insightRow).join('') +
      '</div>';
  }
  const insightRow = (x) => '<div class="ins-row is-' + x.kind + '">' +
        '<span class="ins-ico"><svg viewBox="0 0 24 24" aria-hidden="true">' + INSIGHT_ICON[x.kind] + '</svg></span>' +
        '<span class="ins-text"><b>' + esc(x.title) + '</b><i>' + esc(x.body) + '</i>' +
        (x.action ? '<button class="ins-act" data-deload="' + esc(x.id) + '">' + esc(x.action) + '</button>' : '') + '</span></div>';
  function wireInsights(root) {
    $$('[data-deload]', root).forEach((b) => b.addEventListener('click', () => {
      const id = b.dataset.deload;
      setExPref(id, { deloadUntil: Date.now() + 7 * DAY });
      haptic('tap');
      save(); render();
      toast((exerciseById(id)?.name ?? 'It') + ' at 90% for a week');
    }));
  }

  /* -------- programs --------
     A program is routines plus a weekly plan plus a rule for adding weight.
     Starting one writes its routines in as your own (prog:<program>:<day>),
     lays out the week, and remembers itself in settings — so it syncs with
     the PC like everything else in there. */
  const PROG_PREFIX = 'prog:';
  const currentProgram = () => {
    const pr = state.settings.program;
    return pr && typeof PROGRAMS !== 'undefined' ? PROGRAMS.find((x) => x.id === pr.id) && { ...pr, def: PROGRAMS.find((x) => x.id === pr.id) } : null;
  };
  function programWeek(pr) {
    return Math.max(0, Math.floor((Date.now() - pr.startedAt) / (7 * DAY)));
  }
  function startProgram(def) {
    const now = new Date();
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7)).getTime();
    state.templates = (state.templates || []).filter((t) => !String(t.id).startsWith(PROG_PREFIX));
    const ids = {};
    Object.entries(def.routines).forEach(([key, r]) => {
      const id = PROG_PREFIX + def.id + ':' + key;
      ids[key] = id;
      state.templates.push({
        id, name: r.name, program: def.id,
        exercises: r.exercises.map((e) => e.w531
          ? { exerciseId: e.exerciseId, w531: true, sets: [{ reps: 5 }, { reps: 5 }, { reps: 5 }] }
          : { exerciseId: e.exerciseId, sets: Array.from({ length: e.sets }, () => ({ reps: e.reps, ...(e.repsMax ? { repsMax: e.repsMax } : {}) })) }),
      });
    });
    state.schedule = def.schedule.map((k) => (k === 'rest' ? 'rest' : ids[k]));
    state.planWeeks = {};
    state.tplOrder = Object.values(ids).concat((state.tplOrder || []).filter((x) => !String(x).startsWith(PROG_PREFIX)));
    // 5/3/1 needs a training max for each main lift: 90% of your best
    const tm = {};
    if (def.kind === '531') {
      Object.values(def.routines).forEach((r) => r.exercises.filter((e) => e.w531).forEach((e) => {
        const ss = liftSessions(e.exerciseId);
        if (ss.length) tm[e.exerciseId] = roundBar(Math.max(...ss.map((x) => x.best)) * 0.9);
      }));
    }
    state.settings.program = { id: def.id, startedAt: monday, ...(def.kind === '531' ? { tm } : {}) };
    save(); render();
    haptic('done');
    toast(def.name + ' — week 1 starts now');
  }
  function endProgram() {
    const pr = state.settings.program;
    if (!pr) return;
    state.templates = (state.templates || []).filter((t) => !String(t.id).startsWith(PROG_PREFIX));
    state.schedule = (state.schedule || []).map((x) => (x && String(x).startsWith(PROG_PREFIX) ? null : x));
    state.tplOrder = (state.tplOrder || []).filter((x) => !String(x).startsWith(PROG_PREFIX));
    delete state.settings.program;
    save(); render();
  }
  const roundBar = (kg) => {
    const step = unit() === 'kg' ? 2.5 : 5;
    return Math.round(kg / step) * step;
  };
  const UPPER_531 = new Set(['overhead-press', 'bench-press']);
  /* the training max this cycle: it climbs each finished four-week wave */
  function trainingMax(pr, exId) {
    const base = pr.tm && pr.tm[exId];
    if (!base) return null;
    const cycles = Math.floor(programWeek(pr) / 4);
    return base + cycles * (UPPER_531.has(exId) ? (unit() === 'kg' ? 2.5 : 5) : (unit() === 'kg' ? 5 : 10));
  }

  /* -------- automatic progression: the coach --------
     He asked for a personal trainer, nearly: every session from a routine
     comes out with each lift's weight and reps already decided from last
     time, so there is nothing to work out between sets.
       · every working set hit its reps  → add weight (legs on a bar or a
         machine +5 kg, dumbbells +2 kg, the rest +2.5 kg; double in lb) and
         go back to the bottom of the rep range
       · not all of them                  → same weight, one more rep
       · no weight at all (bodyweight)    → one more rep than your best
       · three sessions without beating the best before them → a lighter
         week at 90%, then back to climbing (the same deload as Insights)
     Settings → Automatic progression turns it off; the hint line stays. */
  const autoProgress = () => state.settings.autoProgress !== false;
  function progressStep(exId) {
    const info = exerciseById(exId) || {};
    const eq = String(info.equipment || '').toLowerCase();
    const kg = info.muscle === 'Legs' && /barbell|machine|sled|smith/.test(eq) ? 5
      : /dumbbell|kettlebell/.test(eq) ? 2 : 2.5;
    return unit() === 'kg' ? kg : kg * 2;
  }
  /* Each exercise works in a rep range, the way a coach writes a program:
     the heavy barbell lifts 5–8, other compound lifts 8–12, single-muscle
     work 10–15. A routine's own targets win; then what he set from the ⋯
     menu (exPrefs[id].range); then the default. Weight goes up only when
     every working set reaches the top of the range — +2 kg a session on a
     lateral raise was never going to last. */
  const HEAVY_LIFTS = new Set(['squat', 'front-squat', 'deadlift', 'bench-press', 'overhead-press', 'barbell-row', 'romanian-deadlift', 'sumo-deadlift', 'trap-bar-deadlift']);
  const RANGE_CHOICES = [[3, 5], [5, 8], [6, 10], [8, 12], [10, 15], [12, 20]];
  function defaultRange(exId) {
    if (HEAVY_LIFTS.has(exId)) return [5, 8];
    const g = typeof EXERCISE_GUIDE !== 'undefined' && EXERCISE_GUIDE[exId];
    if (g) return g.p.length === 1 && g.s.length <= 1 ? [10, 15] : [8, 12];
    const info = exerciseById(exId) || {};
    return /barbell/i.test(info.equipment || '') ? [6, 10] : [8, 12];
  }
  function repRange(ex) {
    const planned = (ex.sets || []).filter((st) => (st.type || 'N') !== 'W');
    const lo = planned.find((st) => st.target)?.target, hi = planned.find((st) => st.targetMax)?.targetMax;
    if (lo && hi) return [lo, hi];
    if (lo) return [lo, lo];
    const own = exPref(ex.exerciseId).range;
    if (Array.isArray(own) && own.length === 2) return own;
    return defaultRange(ex.exerciseId);
  }
  const fmtRange = (r) => (r[0] === r[1] ? String(r[0]) : r[0] + '–' + r[1]);
  /* the entry from the last session that did this exercise: its sets and
     how it felt (ex.feel: 'e' easy, 'g' good, 'h' hard) */
  function previousEntry(exerciseId) {
    for (const w of state.workouts) {
      if (w.home) continue;
      const ex = w.exercises.find((e) => e.exerciseId === exerciseId);
      if (ex && ex.sets.some((st) => st.done)) return ex;
    }
    return null;
  }
  const FEEL_WORD = { e: 'easy', g: 'good', h: 'hard' };
  function coachFor(ex) {
    if (isCardio(ex.exerciseId)) return null;
    const last = previousEntry(ex.exerciseId);
    if (!last) return null;
    const prev = last.sets.filter((st) => st.done && (st.type || 'N') !== 'W' && st.reps);
    if (!prev.length) return null;
    /* Reps left in the tank (16.17) say more than one word for the whole
       exercise: 3+ on average means it was easy, about 0 means a grind. A
       "How did it feel?" answer still wins when there is one. */
    const rirs = prev.map((st) => st.rir).filter((x) => x != null);
    const rirAvg = rirs.length ? rirs.reduce((s2, x) => s2 + Number(x), 0) / rirs.length : null;
    const feel = last.feel || (rirAvg == null ? null : rirAvg >= 3 ? 'e' : rirAvg <= 0.5 ? 'h' : 'g');
    const u = unit();
    const [lo, hi] = repRange(ex);
    const range = fmtRange([lo, hi]);
    if (!prev.some((st) => st.weight)) {
      const best = Math.max(...prev.map((st) => st.reps || 0));
      const reps = feel === 'h' ? best : best + (feel === 'e' ? 2 : 1);
      return { reps, up: reps > best, text: feel === 'h' ? 'Match your best of ' + best + ' reps — it felt hard last time'
        : 'Aim for ' + reps + ' reps — ' + (reps - best) + ' more than your best last time' };
    }
    const top = Math.max(...prev.map((st) => st.weight || 0));
    const atTop = prev.filter((st) => st.weight === top);
    const minReps = Math.min(...atTop.map((st) => st.reps || 0));
    const step = progressStep(ex.exerciseId);
    const r2 = (v) => Math.round(v * 2) / 2;
    const said = !feel ? '' : last.feel ? ' and it felt ' + FEEL_WORD[feel]
      : ' with ~' + fmtNum(Math.round(rirAvg * 10) / 10) + ' rep' + (rirAvg === 1 ? '' : 's') + ' left in the tank';
    const rd = todaysReadiness();
    if (minReps >= hi && feel !== 'h' && rd.state === 'easy') {
      return { weight: top, reps: hi, up: false,
        text: 'Hold ' + fmtNum(top) + ' ' + u + ' × ' + hi + ' today — ' + (rd.reasons[0] || 'recovery is low') + '. Add the weight next time' };
    }
    if (minReps >= hi && feel !== 'h') {
      const jump = feel === 'e' ? step * 2 : step;
      const weight = r2(top + jump);
      return { weight, reps: lo, up: true,
        text: '+' + fmtNum(jump) + ' ' + u + ' → ' + fmtNum(weight) + ' ' + u + ' × ' + lo + ' · every set reached ' + hi + said };
    }
    if (minReps >= hi) {
      return { weight: top, reps: hi, up: false,
        text: 'Stay at ' + fmtNum(top) + ' ' + u + ' × ' + hi + ' — you got there, but it felt hard. Own it, then go up' };
    }
    // clearly too heavy: under the range on every set and it was a fight
    if (minReps < lo - 1 && (feel === 'h' || Math.max(...atTop.map((st) => st.reps || 0)) < lo - 1)) {
      const weight = Math.max(0, r2(top - step));
      return { weight, reps: lo, up: false,
        text: 'Down to ' + fmtNum(weight) + ' ' + u + ' × ' + lo + ' — last time was under the ' + range + ' range' };
    }
    const reps = Math.min(hi, Math.max(lo, minReps + 1));
    return { weight: top, reps, up: false,
      text: 'Same ' + fmtNum(top) + ' ' + u + ', aim for ' + reps + ' reps · range ' + range + ', last time ' + atTop.map((st) => st.reps).join(',') + said };
  }
  /* ---- how long a session takes ----
     Each working set ~45 s of work plus its rest (the exercise's own rest
     timer, else 2½ min for the heavy lifts down to 75 s for small muscles);
     a warm-up set a minute; partners in a superset rest once per round;
     five minutes to get set up. Only what is not done yet counts toward
     "left". */
  const isIsolation = (ex) => repRange(ex)[0] >= 10;
  function restGuess(ex) {
    const own = restFor(ex);
    if (own) return own;
    const lo = repRange(ex)[0];
    return lo <= 6 ? 150 : lo <= 8 ? 120 : lo < 10 ? 105 : 75;
  }
  function estimateSeconds(exercises, onlyLeft) {
    let t = onlyLeft ? 0 : 300;
    exercises.forEach((ex, i) => {
      if (isCardio(ex.exerciseId)) {
        ex.sets.forEach((st) => { if (!(onlyLeft && st.done)) t += (st.reps || st.target || 15) * 60; });
        return;
      }
      const next = exercises[i + 1];
      const restsHere = !ex.ss || !next || next.ss !== ex.ss;       // in a superset only the last partner rests
      ex.sets.forEach((st) => {
        if (onlyLeft && st.done) return;
        if ((st.type || 'N') === 'W') { t += 60; return; }
        t += 45 + (restsHere ? restGuess(ex) : 15);
      });
    });
    return t;
  }
  const estimateMin = (exercises, onlyLeft) => Math.max(1, Math.round(estimateSeconds(exercises, onlyLeft) / 60 / 5) * 5);
  function templateMinutes(t) {
    const exs = (t.exercises || []).map((e) => ({ exerciseId: e.exerciseId, ss: e.ss,
      sets: tplSets(e).map((st) => ({ type: st.type, target: st.reps ?? st.target, targetMax: st.repsMax ?? st.targetMax })) }));
    return estimateMin(exs, false);
  }
  /* Short on time: bring what is left down to the minutes there are. In
     order, cheapest first — pair untouched accessories into supersets, take
     sets off accessories (down to two), then off the other non-heavy lifts
     (down to two), then drop the last untouched accessory. The heavy lifts
     are left alone. Returns what it did, for the toast. */
  function trimSession(w, minutes) {
    const goal = minutes * 60;
    const did = { sets: 0, dropped: [], paired: 0 };
    const untouched = (ex) => !ex.sets.some((st) => st.done);
    const undone = (ex) => ex.sets.filter((st) => !st.done && (st.type || 'N') !== 'W');
    const left = () => estimateSeconds(w.exercises, true);
    let guard = 60;
    while (left() > goal && guard-- > 0) {
      const ex = w.exercises;
      // 1. two untouched accessories side by side become a superset
      const pair = ex.findIndex((a, i) => i < ex.length - 1 && !a.ss && !ex[i + 1].ss && untouched(a) && untouched(ex[i + 1]) &&
        !isCardio(a.exerciseId) && !isCardio(ex[i + 1].exerciseId) && isIsolation(a) && isIsolation(ex[i + 1]));
      if (pair >= 0) {
        const g = Math.max(0, ...ex.map((x) => x.ss || 0)) + 1;
        ex[pair].ss = g; ex[pair + 1].ss = g; did.paired++;
        continue;
      }
      // 2./3. a set off the accessory with the most left, then the other non-heavy lifts
      const pick = (test) => ex.filter((x) => !isCardio(x.exerciseId) && test(x) && undone(x).length > 0 &&
        x.sets.filter((st) => (st.type || 'N') !== 'W').length > 2).sort((a, b) => undone(b).length - undone(a).length)[0];
      const cut = pick(isIsolation) || pick((x) => !isIsolation(x) && !HEAVY_LIFTS.has(x.exerciseId));
      if (cut) {
        const sets = cut.sets;
        for (let k = sets.length - 1; k >= 0; k--) {
          if (!sets[k].done && (sets[k].type || 'N') !== 'W') { sets.splice(k, 1); break; }
        }
        did.sets++;
        continue;
      }
      // 4. the last untouched accessory goes
      let drop = -1;
      for (let k = ex.length - 1; k >= 0; k--) if (untouched(ex[k]) && isIsolation(ex[k])) { drop = k; break; }
      if (drop < 0) break;
      const gone = ex.splice(drop, 1)[0];
      if (gone.ss) { const mates = ex.filter((x) => x.ss === gone.ss); if (mates.length === 1) delete mates[0].ss; }
      did.dropped.push(exerciseById(gone.exerciseId)?.name ?? 'an exercise');
    }
    return did;
  }
  const trimWords = (did) => [
    did.paired && did.paired + ' superset' + (did.paired === 1 ? '' : 's'),
    did.sets && did.sets + ' set' + (did.sets === 1 ? '' : 's') + ' fewer',
    did.dropped.length && (did.dropped.length > 2 ? did.dropped.length + ' exercises dropped' : did.dropped.join(' and ') + ' dropped'),
  ].filter(Boolean).join(', ');
  function openShortOnTime() {
    const w = state.activeWorkout;
    if (!w) return;
    const now = estimateMin(w.exercises, true);
    // each choice is tried on a copy first, so the row can say what it costs
    const opts = [60, 45, 30, 20].filter((m) => m < now).map((m) => {
      const copy = JSON.parse(JSON.stringify({ exercises: w.exercises }));
      const did = trimSession(copy, m);
      return { m, words: trimWords(did), left: estimateMin(copy.exercises, true) };
    });
    wkSheet('Short on time', 'About ' + now + ' min left as planned', '' +
      (opts.length ? '<p class="portion-per">The main lifts stay whole. How long do you have?</p>' +
        '<div class="wks-list">' + opts.map((o) => '<button class="wks-row" data-min="' + o.m + '"><b class="wks-big">' + o.m + ' min</b><span class="wks-note">' +
          esc(o.words || 'Fits as it is') + (o.left > o.m + 5 ? '<br>About ' + o.left + ' min is the shortest it gets' : '') + '</span></button>').join('') + '</div>'
        : '<p class="confirm-msg">It already fits in 20 minutes.</p>'),
    (body) => {
      $$('[data-min]', body).forEach((b) => b.addEventListener('click', () => {
        closeSheet();
        const copy = JSON.parse(JSON.stringify({ exercises: w.exercises }));
        trimSession(copy, Number(b.dataset.min));
        undoableInWorkout('Now about ' + estimateMin(copy.exercises, true) + ' min left', () => { trimSession(w, Number(b.dataset.min)); });
      }));
    });
  }

  /* the coach's numbers onto an exercise that has nothing logged yet */
  function applyCoach(ex) {
    const c = coachFor(ex);
    // nothing to go on (a first time): the routine's own planned weights stay
    if (!c) return null;
    ex.sets.forEach((st) => { if (!st.done && (st.type || 'N') !== 'W') { delete st.targetW; delete st.targetR; } });
    delete ex.coach;
    ex.sets.forEach((st) => {
      if (st.done || (st.type || 'N') === 'W') return;
      if (c.weight != null) st.targetW = c.weight;
      st.targetR = c.reps;
    });
    ex.coach = { text: c.text, up: c.up, weight: c.weight ?? null, reps: c.reps };
    return c;
  }

  /* What starting a routine does with a program, a deload or the coach: the
     sets come out with their weights already in. */
  function shapeSession(w, tpl, preview = false) {
    const pr = currentProgram();
    const fromProgram = tpl && tpl.program && pr && pr.id === tpl.program;
    const week = fromProgram ? programWeek(pr) : 0;
    const auto = !!tpl && autoProgress();
    // a stalled lift gets its lighter week without being asked
    const stalled = auto ? new Set(stalledLifts().map((x) => x.id)) : new Set();
    w.exercises.forEach((ex, i) => {
      const src = tpl ? tpl.exercises[i] : null;
      if (stalled.has(ex.exerciseId) && !(fromProgram && src && src.w531)) {
        // looking at today's card must not start the lighter week, only starting it does
        if (preview) ex.deload = true; else setExPref(ex.exerciseId, { deloadUntil: Date.now() + 7 * DAY });
        ex.coach = { text: 'Lighter week at 90%: three sessions without a new best', up: false };
      }
      if (fromProgram && src && src.w531) {
        const wave = WAVE_531[week % 4];
        const tm = trainingMax(pr, ex.exerciseId);
        ex.sets = wave.sets.map(([pct, reps, plus]) => ({
          weight: null, reps: null, done: false, target: reps,
          ...(tm ? { targetW: roundBar(tm * pct) } : {}),
          ...(plus ? { plus: true } : {}),
        }));
        ex.note = ex.note || (wave.label + (tm ? ' · training max ' + fmtNum(tm) + ' ' + unit() : ' · log a heavy set to set your training max'));
      } else if (fromProgram) {
        // double progression: the next weight is the overload hint's
        const h = overloadHint(ex);
        if (h) ex.sets.forEach((st) => { if ((st.type || 'N') !== 'W') st.targetW = h.weight; });
      }
      if (ex.deload || deloading(ex.exerciseId)) {
        const ss = liftSessions(ex.exerciseId);
        const top = ss.length ? ss[ss.length - 1].top : null;
        if (top) ex.sets.forEach((st) => { if ((st.type || 'N') !== 'W') st.targetW = roundBar(top * 0.9); });
        ex.deload = true;
      } else if (auto && !(fromProgram && src && src.w531)) {
        applyCoach(ex);
      }
    });
    /* A muscle behind its weekly sets, even counting today: one more set on
       the first exercise here that trains it, at most two extra in all. */
    if (auto && state.settings.volumeAssist !== false) {
      const today = {};
      w.exercises.forEach((ex) => {
        if (isCardio(ex.exerciseId)) return;
        const n = ex.sets.filter((st) => (st.type || 'N') !== 'W').length;
        exerciseMuscles(ex.exerciseId).p.forEach((m) => { today[m] = (today[m] || 0) + n; });
      });
      let added = 0;
      for (const b of volumeBehind(today)) {
        if (added >= 2) break;
        const ex = w.exercises.find((e) => !isCardio(e.exerciseId) && !e.extraSet && !e.deload && exerciseMuscles(e.exerciseId).p.includes(b.m));
        if (!ex) continue;
        const work = ex.sets.filter((st) => (st.type || 'N') !== 'W');
        const lastSet = work[work.length - 1];
        if (!lastSet) continue;
        const copy = { weight: null, reps: null, done: false };
        ['targetW', 'targetR', 'target', 'targetMax'].forEach((k) => { if (lastSet[k] != null) copy[k] = lastSet[k]; });
        ex.sets.push(copy);
        ex.extraSet = b.m;
        const note = '+1 set: ' + MUSCLE_NAMES[b.m].toLowerCase() + ' is at ' + fmtSets(b.done) + ' of ' + b.target + ' this week';
        if (ex.coach) ex.coach.text += ' · ' + note; else ex.coach = { text: note, up: false };
        added++;
      }
    }
    /* Warm-ups for the day's first heavy lift, so the first working set is
       not the first time the bar moves. Not for single-muscle work, not for
       a light bar, and not where the routine already has warm-ups. */
    if (auto && state.settings.autoWarmup !== false) {
      const first = w.exercises.find((ex) => !isCardio(ex.exerciseId) && showsWeight(ex) && repRange(ex)[0] <= 8);
      const working = first && first.sets.find((st) => (st.type || 'N') !== 'W');
      const target = working && (working.targetW ?? null);
      if (first && target && target >= (unit() === 'kg' ? 40 : 90) && !first.sets.some((st) => (st.type || 'N') === 'W')) {
        const ws = warmupSets(target);
        if (ws.length) {
          first.sets.unshift(...ws);
          first.autoWarm = ws.length;
          if (first.coach) first.coach.text += ' · ' + ws.length + ' warm-up set' + (ws.length === 1 ? '' : 's') + ' added';
        }
      }
    }
    if (fromProgram && pr.def.kind === '531') w.name = tpl.name + ' · ' + WAVE_531[week % 4].label;
  }

  function openProgramsSheet() {
    const cur = currentProgram();
    openSheet('Programs', '' +
      '<p class="portion-per">A plan for the week and a rule for adding weight, so every session says what to lift. Starting one replaces your weekly plan; your own routines stay.</p>' +
      PROGRAMS.map((d) => '<div class="prog-item' + (cur && cur.id === d.id ? ' is-on' : '') + '">' +
        '<div class="prog-top"><b>' + esc(d.name) + '</b><span>' + d.days + ' days · ' + esc(d.level) + '</span></div>' +
        '<p>' + esc(d.blurb) + '</p>' +
        '<div class="prog-week">' + d.schedule.map((k, i) => '<i class="' + (k === 'rest' ? 'is-rest' : '') + '"><em>' + 'MTWTFSS'[i] + '</em>' +
          (k === 'rest' ? '—' : esc(d.routines[k].name.replace(/^5\/3\/1 /, '').split(' ')[0])) + '</i>').join('') + '</div>' +
        (cur && cur.id === d.id ? '<span class="prog-cur">Running · week ' + (programWeek(cur) + 1) + '</span>'
          : '<button class="btn btn-primary prog-start" data-prog="' + d.id + '">Start ' + esc(d.name) + '</button>') +
      '</div>').join('') +
      (cur ? '<button class="btn btn-danger" id="progEnd" style="margin-top:6px">End ' + esc(cur.def.name) + '</button>' : ''),
    (body) => {
      body.addEventListener('click', (e) => {
        const b = e.target.closest('[data-prog]');
        if (!b) return;
        const def = PROGRAMS.find((x) => x.id === b.dataset.prog);
        closeSheetNow();
        confirmAction({ title: 'Start ' + def.name + '?', message: 'Your weekly plan becomes the program\'s ' + def.days + ' days. Routines you made stay as they are.',
          confirm: 'Start', danger: false, onConfirm: () => startProgram(def), onCancel: openProgramsSheet });
      });
      $('#progEnd', body)?.addEventListener('click', () => {
        closeSheetNow();
        confirmAction({ title: 'End the program?', message: 'Its routines leave your list and its days leave the weekly plan. Your history stays.',
          confirm: 'End it', onConfirm: () => { endProgram(); toast('Program ended'); }, onCancel: openProgramsSheet });
      });
    });
  }
  /* The way into programs lives in Settings (he wanted it off the Workouts
     page): one row that says which program is running and where in it. */
  function programSettingHTML() {
    const cur = currentProgram();
    const ico = '<span class="prog-ico' + (cur ? ' is-on' : '') + '"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 6.3h14a1.3 1.3 0 0 1 1.3 1.3v11a1.3 1.3 0 0 1-1.3 1.3H5a1.3 1.3 0 0 1-1.3-1.3v-11A1.3 1.3 0 0 1 5 6.3Z"/><path d="M3.7 10.4h16.6M8.2 4.1v4M15.8 4.1v4M8 14.5l2.5 2.2L16 12"/></svg></span>';
    if (!cur) return '<button class="prog-row" id="progOpen">' + ico +
      '<span><b>Training program</b><i>Off. A ready plan that raises the weights for you</i></span></button>';
    const wk = programWeek(cur);
    const wave = cur.def.kind === '531' ? ' · ' + WAVE_531[wk % 4].label : '';
    return '<button class="prog-row" id="progOpen">' + ico +
      '<span><b>Training program</b><i>' + esc(cur.def.name) + ' · week ' + (wk + 1) + wave + ' · ' + cur.def.days + ' days a week</i></span></button>';
  }


  /* -------- rest timer --------
     Hevy's model: each exercise carries its own rest, off until you give it
     one, and logging a set starts it. The dock at the bottom of the logger
     counts it down with −15 / +15 / Skip; the mini bar carries it when the logger
     is folded away. The end is due at a fixed time (w.rest.endAt), so a
     locked phone or a reload loses nothing — and on the installed app a
     notification is booked for that moment, because a timer in the page
     stops when the screen goes off. */

  const REST_NOTE_ID = 8802;
  const REST_CHOICES = [0, 30, 45, 60, 90, 120, 150, 180, 240, 300];
  const restFor = (ex) => Number(exPref(ex.exerciseId).rest) || 0;
  const restLeft = (w = state.activeWorkout) => (w && w.rest ? Math.max(0, w.rest.endAt - Date.now()) : 0);
  function fmtRest(sec) {
    if (!sec) return 'Off';
    const m = Math.floor(sec / 60), r = sec % 60;
    return m ? m + ' min' + (r ? ' ' + r + ' s' : '') : r + ' s';
  }

  function startRest(seconds) {
    const w = state.activeWorkout;
    if (!w || !seconds) return;
    dockRestOver = false;
    w.rest = { endAt: Date.now() + seconds * 1000, total: seconds * 1000 };
    bookRestNote();
  }
  // the running rest is the one this set started
  const restIsFrom = (w, set) => !!(w.rest && set.at && Math.abs(w.rest.endAt - w.rest.total - set.at) < 1500);
  // an undo brings a rest back only while it still has time on it
  function restBack(w, rest) {
    if (rest && !w.rest && rest.endAt > Date.now()) { w.rest = rest; bookRestNote(); }
  }
  function adjustRest(delta) {
    const w = state.activeWorkout;
    if (!w || !w.rest) return;
    w.rest.endAt += delta * 1000;
    w.rest.total = Math.max(1000, w.rest.total + delta * 1000);
    if (w.rest.endAt <= Date.now()) { endRest(false); return; }
    haptic('tap');
    bookRestNote();
    save(); paintRest();
    showWorkoutNote();
  }
  function endRest(finished) {
    const w = state.activeWorkout;
    if (w) w.rest = null;
    dropRestNote();
    if (finished) {
      haptic('alert');
      // in the logger the dock says it, right where the next set is waiting
      if (workoutOpen) dockRestOver = true; else toast('Rest over — next set');
      // the page may be in the background on the website, where nothing was
      // booked ahead: say so through the service worker if we are allowed
      if (document.hidden && !native() && 'Notification' in window && Notification.permission === 'granted') {
        navigator.serviceWorker?.ready.then((r) => r.showNotification('Rest over', {
          body: 'Time for the next set', tag: 'bela-rest', icon: 'icons/notify-192.png', badge: 'icons/badge-96.png',
        })).catch(() => {});
      }
    }
    save(); render();
  }

  let restTimer = null;
  function ensureRestTimer() {
    const want = !!(state.activeWorkout && state.activeWorkout.rest);
    if (want && !restTimer) restTimer = setInterval(paintRest, 250);
    if (!want && restTimer) { clearInterval(restTimer); restTimer = null; }
    if (!want && restNoteBooked) dropRestNote();
    if (want) paintRest();
  }
  /* Only the figures move between rebuilds: the clock, the bar and the line
     in the mini bar. */
  function paintRest() {
    const w = state.activeWorkout;
    if (!w || !w.rest) { ensureRestTimer(); return; }
    const left = restLeft(w);
    // one that ran out while the app was closed is old news: no buzz, no message
    if (left <= 0) { endRest(Date.now() - w.rest.endAt < 30e3); return; }
    const txt = fmtClock(Math.ceil(left / 1000));
    const el = $('#restLeft');
    if (el && el.textContent !== txt) el.textContent = txt;
    const fill = $('#restFill');
    if (fill) fill.style.transform = 'scaleX(' + Math.min(1, left / w.rest.total).toFixed(4) + ')';
    const mini = $('#miniRest');
    if (mini && mini.textContent !== txt) mini.textContent = txt;
    const mf = $('#miniFill');
    if (mf) mf.style.transform = 'scaleX(' + Math.min(1, left / w.rest.total).toFixed(4) + ')';
  }

  /* -------- the dock (18.1) --------
     The bottom of the logger, under the thumb, always there while a set is
     open: which set it is, its weight and reps with − and +, and one button
     that logs it. While he rests it is the countdown; the two questions the
     coach asks (reps left, how it felt) are asked here too, above whatever it
     shows, so the button itself never moves. Everything it does goes through
     the same functions as the set's own row. */

  /* The numbers a set would be logged with: typed ones aside, this is what
     the row shows faintly and the dock shows large. In the app's unit. */
  function setPlan(ex, i) {
    const s = ex.sets[i] || {};
    const prev = previousSets(ex.exerciseId);
    const p = prevSetFor(ex, i, prev) || prev[prev.length - 1];
    const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
    if (isCardio(ex.exerciseId)) {
      return { reps: num(s.target ?? p?.reps), kmh: num(s.targetKmh ?? p?.kmh), incl: num(s.targetIncl ?? p?.incl), weight: num(s.targetW ?? p?.weight) };
    }
    if (isTimed(ex)) return { weight: showsWeight(ex) ? num(s.targetW ?? p?.weight) : null, reps: null, secs: num(holdAim(ex, i, prev)) };
    const lo = num(s.target), hi = num(s.targetMax);
    const reps = lo && hi ? (num(s.targetR) ?? (p && p.reps >= lo && p.reps <= hi ? p.reps : lo))
      // "as many as you can" is only known once it is done, so nothing is assumed
      : s.plus && lo ? null
      : num(s.targetR ?? s.target ?? p?.reps ?? ex.targetReps);
    return { weight: showsWeight(ex) ? num(s.targetW ?? p?.weight) : null, reps };
  }

  /* The set he is on: the first one not logged of the exercise that is open,
     else of the first exercise with something left (skipped warm-ups do not
     call him back). In a superset the partners
     take turns, so it is the one with fewer rounds behind it. */
  // warm-ups he went past are behind him: a working set is already in
  const nextIn = (ex) => ex.sets.findIndex((st, j, all) => !st.done &&
    !(st.type === 'W' && all.some((o, k) => k > j && o.done && o.type !== 'W')));
  function currentSet(w = state.activeWorkout) {
    if (!w || w.editingId) return null;
    const list = w.exercises;
    const left = (i) => nextIn(list[i]);
    const turn = (i) => {
      if (i < 0 || i >= list.length) return -1;
      const ss = list[i].ss;
      let a = i, b = i;
      while (ss && a > 0 && list[a - 1].ss === ss) a--;
      while (ss && b < list.length - 1 && list[b + 1].ss === ss) b++;
      let best = -1, fewest = Infinity;
      for (let k = a; k <= b; k++) {
        const j = left(k);
        if (j < 0) continue;
        if (list[k].sets[j].type === 'W') return k;
        const rounds = list[k].sets.filter((st) => st.done && st.type !== 'W').length;
        if (rounds < fewest) { fewest = rounds; best = k; }
      }
      return best;
    };
    let ei = typeof openEx === 'number' ? turn(openEx) : -1;
    if (ei < 0) ei = turn(list.findIndex((ex, i) => left(i) >= 0));
    return ei < 0 ? null : { exIdx: ei, setIdx: left(ei) };
  }

  /* When he lifts something other than planned, the sets after it that were
     planned the same follow — and with no plan at all they take his numbers —
     so the next set is still one tap. Undoing the set takes it back. */
  function carryOn(ex, setIdx, from, to) {
    const kind = ex.sets[setIdx].type || 'N';
    if (isCardio(ex.exerciseId) || kind !== 'N') return;
    ex.sets.forEach((o, j) => {
      if (j <= setIdx || o.done || (o.type || 'N') !== kind) return;
      const plan = setPlan(ex, j);
      if (to.weight != null && from.weight !== to.weight && o.weight == null && plan.weight === from.weight) o.targetW = to.weight;
      // undone, and there was no plan before it: there is none again
      if (to.weight == null && from.weight != null && o.targetW === from.weight) delete o.targetW;
      if (to.reps == null && from.reps != null && o.targetR === from.reps) delete o.targetR;
      if (to.reps != null && from.reps == null && !o.plus && o.reps == null && plan.reps == null) o.targetR = to.reps;
    });
  }

  /* Log one set — the row's tick, the dock's button, the notification and
     "Log the remaining sets" all come through here. */
  function logSetAt(exIdx, setIdx, { quiet = false } = {}) {
    const w = state.activeWorkout;
    const ex = w && w.exercises[exIdx], set = ex && ex.sets[setIdx];
    if (!set || set.done) return false;
    const cardio = isCardio(ex.exerciseId);
    const plan = setPlan(ex, setIdx);
    if (cardio) {
      // another time or speed than planned is another distance too
      const own = (set.kmh ?? plan.kmh) && ['reps', 'kmh'].some((k) => set[k] != null && set[k] !== plan[k]);
      ['reps', 'kmh', 'incl', own ? '' : 'weight'].forEach((k) => { if (k && set[k] == null && plan[k]) set[k] = plan[k]; });
      if (set.weight == null && set.reps && set.kmh) set.weight = cardioDistance(set.reps, set.kmh);
      if (set.kmh == null && set.reps && set.weight) set.kmh = cardioSpeed(set.reps, set.weight);
      if (set.reps == null && !set.weight) { if (!quiet) toast('Enter the minutes first'); return false; }
    } else if (isTimed(ex)) {
      if (!takeSecs(ex, set)) { if (!quiet) toast('Enter the seconds first'); return false; }
      if (set.weight == null && plan.weight) set.weight = plan.weight;
    } else {
      if (set.reps == null && !plan.reps) { if (!quiet) toast('Enter reps first'); return false; }
      if (set.weight == null && plan.weight) set.weight = plan.weight;
      if (set.reps == null) set.reps = plan.reps;
      carryOn(ex, setIdx, plan, set);
    }
    set.done = true;
    set.at = Date.now();          // so a forgotten session can end where it really did
    dockRestOver = false;
    dockRecord = null;
    /* the exercise's rest starts — except inside a superset, where you go
       straight on to its partner and rest after the round, and after the very
       last set, when there is nothing to rest for */
    const next = w.exercises[exIdx + 1];
    const partner = ex.ss && next && next.ss === ex.ss && nextIn(next) >= 0;
    if (!w.editingId && !quiet) {
      const more = !!currentSet(w);
      if (restFor(ex) && !partner && more) startRest(restFor(ex));
      else if (w.rest && (partner || !more)) { w.rest = null; dropRestNote(); }
    }
    /* A record is the biggest set you have ever done for this exercise, and
       today's sets count. Beating your own set from ten minutes ago moves the
       crown rather than handing out a second one. */
    if (!cardio && !isTimed(ex) && (set.type || 'N') !== 'W' && (set.weight || set.reps)) {
      const history = bestSetFor(ex.exerciseId);
      const today = w.exercises
        .filter((x) => x.exerciseId === ex.exerciseId)
        .flatMap((x) => x.sets.filter((o) => o !== set && isWorkingSet(o) && o.weight));
      const beat = Math.max(history ? setMass(history) : 0, ...today.map(setMass), 0);
      if (setMass(set) > beat) {
        w.exercises.forEach((x) => {
          if (x.exerciseId === ex.exerciseId) x.sets.forEach((o) => { if (o !== set) delete o.pr; });
        });
        set.pr = true;
        // a pull-up has no weight to name, so the reps are the record
        dockRecord = { key: exIdx + ':' + setIdx, text: 'New record · ' + (set.weight ? fmtNum(toExUnit(set.weight, ex)) + ' ' + exUnit(ex) + ' × ' + set.reps : set.reps + ' reps') };
        clearTimeout(dockRecordTimer);
        dockRecordTimer = setTimeout(() => { dockRecord = null; refreshDock(); }, 6000);
      }
    }
    if (quiet) return true;
    // a longer, rhythmic buzz so a record feels different from an ordinary set
    haptic(set.pr ? 'pr' : 'tick');
    flashSet = exIdx + ':' + setIdx;
    save(); render();
    // saved sessions have no dock to say it in
    if (w.editingId && set.pr && dockRecord) toast(prIcon('pr-mark toast-pr') + ' ' + esc(dockRecord.text), true);
    return true;
  }

  /* Undo = the tick again. What came from logging it goes with it: the record,
     the answers, the rest it started. The numbers stay. */
  function unlogSetAt(exIdx, setIdx) {
    const w = state.activeWorkout;
    const ex = w && w.exercises[exIdx], set = ex && ex.sets[setIdx];
    if (!set || !set.done) return false;
    // a later set already lifted at it settles the plan, whatever became of this one
    if (!ex.sets.some((o, j) => j > setIdx && isWorkingSet(o))) carryOn(ex, setIdx, set, setPlan(ex, setIdx));
    set.done = false;
    if (!w.editingId) {
      if (restIsFrom(w, set)) { w.rest = null; dropRestNote(); }
      delete set.rir;
      if ((set.type || 'N') !== 'W') delete ex.feel;
    }
    delete set.pr;
    dockRecord = null;
    haptic('tap');
    save(); render();
    return true;
  }

  /* From the exercise's menu: everything after the last logged set, with the
     numbers it shows. One undo for the lot. */
  function logRemainingSets(exIdx) {
    const w = state.activeWorkout;
    const ex = w && w.exercises[exIdx];
    if (!ex) return;
    const last = ex.sets.reduce((m, st, i) => (st.done ? i : m), -1);
    const open = ex.sets.map((st, i) => (st.done ? -1 : i)).filter((i) => i >= 0);
    const after = open.filter((i) => i > last);
    const todo = after.length ? after : open;
    const ready = (i) => isCardio(ex.exerciseId)
      ? ['reps', 'weight'].some((k) => ex.sets[i][k] || setPlan(ex, i)[k])
      : isTimed(ex) ? ex.sets[i].secs || setPlan(ex, i).secs
      : ex.sets[i].reps != null || setPlan(ex, i).reps;
    if (!todo.some(ready)) { toast(isCardio(ex.exerciseId) ? 'Enter the minutes first' : isTimed(ex) ? 'Enter the seconds first' : 'Enter reps first'); return; }
    let n = 0;
    const count = todo.filter(ready).length;
    const was = todo.map((i) => ({ set: ex.sets[i], copy: { ...ex.sets[i] } })), rest = w.rest;
    const crowned = w.exercises.filter((x) => x.exerciseId === ex.exerciseId).flatMap((x) => x.sets.filter((st) => st.pr));
    todo.forEach((i) => { if (logSetAt(exIdx, i, { quiet: true })) n++; });
    if (n && w.rest) { w.rest = null; dropRestNote(); }
    save(); render();
    haptic('tap');
    // only these sets go back: anything logged since stays
    toast(plural(count, 'set') + ' logged', false, { label: 'Undo', onClick: () => {
      if (state.activeWorkout !== w) return;
      was.forEach(({ set, copy }) => { Object.keys(set).forEach((k) => delete set[k]); Object.assign(set, copy); });
      crowned.forEach((st) => { st.pr = true; });
      delete ex.feel;
      restBack(w, rest);
      save(); render();
      haptic('tick');
      toast('Put back');
    } });
  }

  /* What the dock is asking, if anything: reps left in the set just logged,
     then how the exercise went. Both go when they are answered or when the
     next set is logged. → { kind: 'rir'|'feel', exIdx, setIdx } | null */
  function dockAsk(w = state.activeWorkout) {
    if (!w || w.editingId) return null;
    const rir = rirAskFor(w);
    if (rir) { const [exIdx, setIdx] = rir.split(':').map(Number); return { kind: 'rir', exIdx, setIdx }; }
    let last = null;
    w.exercises.forEach((ex, exIdx) => ex.sets.forEach((st, setIdx) => {
      if (st.done && (st.type || 'N') !== 'W' && (!last || (st.at || 0) >= last.at)) last = { exIdx, setIdx, at: st.at || 0 };
    }));
    if (!last) return null;
    const ex = w.exercises[last.exIdx];
    const work = ex.sets.filter((st) => (st.type || 'N') !== 'W');
    if (isCardio(ex.exerciseId) || ex.feel || !work.every((st) => st.done) || work.every((st) => st.rir != null)) return null;
    return { kind: 'feel', exIdx: last.exIdx, setIdx: last.setIdx };
  }

  let dockHold = null;          // { exIdx, setIdx, field, dir, n, timer } while − or + is held
  let dockLoggedAt = 0;         // a second tap right after a log is a slip, not another set
  let dockAskedAt = 0;          // the same for the question that takes the answered one's place
  let dockRestOver = false;     // the rest ran out and the next set is still waiting
  let dockRecord = null;        // { key, text } for a few seconds after a record
  let dockRecordTimer = null;
  let dockSeen = {};            // what was on it last time, so only what is new moves
  let dockRoom = 0;             // the room the list keeps for it

  /* "Set 2 of 4" — warm-ups count among themselves */
  function dockSetName(ex, i) {
    const t = ex.sets[i].type || 'N';
    const same = ex.sets.map((st, k) => ((st.type || 'N') === t ? k : -1)).filter((k) => k >= 0);
    const word = t === 'N' ? 'Set ' + (same.indexOf(i) + 1) : setWord(t) + (same.length > 1 ? ' ' + (same.indexOf(i) + 1) : '');
    return word + (same.length > 1 || t === 'N' ? ' of ' + same.length : '');
  }
  /* The one or two figures a set is about, as they are shown: in the unit of
     that machine, typed or planned. */
  function dockFigures(ex, i) {
    const s = ex.sets[i], plan = setPlan(ex, i);
    const at = (k) => s[k] ?? plan[k];
    if (isCardio(ex.exerciseId)) {
      const byDistance = at('kmh') == null && at('weight') != null;
      return [{ field: 'reps', name: 'Time', unit: 'min', value: at('reps'), step: 1 },
        byDistance ? { field: 'weight', name: 'Distance', unit: 'km', value: at('weight'), step: 0.1 }
          : { field: 'kmh', name: 'Speed', unit: 'km/h', value: at('kmh'), step: 0.5 }];
    }
    const out = [];
    if (showsWeight(ex)) {
      const u = exUnit(ex), own = progressStep(ex.exerciseId);
      out.push({ field: 'weight', name: isBodyweight(ex.exerciseId) ? 'Added weight' : 'Weight', unit: (isBodyweight(ex.exerciseId) ? '+' : '') + u,
        value: s.weight != null ? toExUnit(s.weight, ex) : toExUnit(plan.weight, ex),
        step: u === unit() ? own : u === 'lb' ? own * 2 : own / 2, snap: u !== unit() });
    }
    if (isTimed(ex)) {
      out.push({ field: 'secs', name: 'Time held', unit: 's', value: at('secs'), step: 5, from: 30 });
      return out;
    }
    out.push({ field: 'reps', name: 'Reps', unit: 'reps', value: at('reps'), step: 1,
      text: s.reps == null && s.plus && s.target ? s.target + '+' : null,
      from: s.plus && s.target ? Number(s.target) : repRange(ex)[0] });
    return out;
  }
  const dockText = (f) => f.text || (f.value == null ? '–' : fmtNum(f.value));
  /* "72.5 kg × 8", for the line under a rest */
  function dockSummary(ex, i) {
    const f = dockFigures(ex, i).filter((x) => x.text || x.value != null);
    if (!f.length) return '';
    if (isCardio(ex.exerciseId)) return f.map((x) => dockText(x) + ' ' + x.unit).join(' · ');
    return f.length === 2 ? dockText(f[0]) + ' ' + f[0].unit.replace('+', '') + ' × ' + dockText(f[1]) + (f[1].field === 'secs' ? ' s' : '')
      : dockText(f[0]) + ' ' + f[0].unit;
  }

  function dockHTML(w) {
    const total = w.exercises.reduce((n, ex) => n + ex.sets.length, 0);
    if (w.editingId || (!total && !w.rest)) { dockSeen = {}; dockRoom = 0; return ''; }
    const cur = currentSet(w);
    const ask = dockAsk(w);
    const mode = w.rest ? 'rest' : cur ? 'set' : 'done';
    const askKey = ask ? ask.kind + ':' + ask.exIdx + ':' + ask.setIdx : '';
    const isNew = (k, v) => dockSeen.mode && dockSeen[k] !== v;
    const name = (i) => esc(exerciseById(w.exercises[i].exerciseId)?.name ?? '');
    const record = dockRecord && w.exercises[dockRecord.key.split(':')[0]]?.sets[dockRecord.key.split(':')[1]]?.pr ? dockRecord : null;
    const recordHTML = record ? prIcon('pr-mark') + '<span>' + esc(record.text) + '</span>' : '';

    let top = '';
    if (ask) {
      const ex = w.exercises[ask.exIdx];
      const isRir = ask.kind === 'rir';
      top = '<div class="dk-ask ' + (isRir ? 'rir-row' : 'feel-row') + (isNew('ask', askKey) ? ' dk-in' : '') + '"' +
        (isRir ? ' data-rir-for="' + ask.exIdx + ':' + ask.setIdx + '"' : ' data-feel-for="' + ask.exIdx + '"') + ' role="group" aria-label="' + (isRir ? 'Reps left' : 'How did it feel') + '">' +
        '<span class="dk-q"><b>' + (isRir ? 'Reps left?' : 'How did it feel?') + '</b>' +
          (record ? '<i class="dk-pr">' + prIcon('pr-mark') + '<span>Record · ' + esc(record.text.replace('New record · ', '')).replace(/ /g, '&nbsp;') + '</span></i>' : '<i>' + (isRir ? (cur && cur.exIdx !== ask.exIdx ? name(ask.exIdx) : esc(dockSetName(ex, ask.setIdx).replace(/ of \d+$/, ''))) : name(ask.exIdx)) + '</i>') + '</span>' +
        '<span class="dk-opts">' + (isRir
          ? [0, 1, 2, 3].map((n) => '<button class="rir-btn" data-rir="' + n + '" aria-label="' + (n === 3 ? '3 or more' : n) + ' left">' + (n === 3 ? '3+' : n) + '</button>').join('')
          : [['e', 'Easy'], ['g', 'Good'], ['h', 'Hard']].map(([k, l]) => '<button class="feel-btn" data-feel="' + k + '">' + l + '</button>').join('')) +
        '</span></div>';
    } else if (record) {
      top = '<div class="dk-ask dk-pr' + (isNew('ask', askKey) ? ' dk-in' : '') + '">' + recordHTML + '</div>';
    }

    const head = (lead, named = true) => {
      const ex = w.exercises[cur.exIdx];
      return '<b>' + lead + esc(dockSetName(ex, cur.setIdx)) + '</b>' + (named ? ' <span>· ' + name(cur.exIdx) + '</span>' : '');
    };
    // under a rest the exercise is only worth naming when it changes
    let lastAt = 0, lastEx = -1;
    w.exercises.forEach((ex, i) => ex.sets.forEach((st) => { if (st.done && (st.at || 0) >= lastAt) { lastAt = st.at || 0; lastEx = i; } }));
    let main;
    if (mode === 'rest') {
      const left = restLeft(w);
      main = '<div class="dk-rest" id="restPanel" role="timer" aria-label="Rest timer">' +
        '<div class="dk-rest-row"><b id="restLeft">' + fmtClock(Math.ceil(left / 1000)) + '</b>' +
          '<button class="dk-btn" data-rest="-15" aria-label="Fifteen seconds less">−15</button>' +
          '<button class="dk-btn" data-rest="15" aria-label="Fifteen seconds more">+15</button>' +
          '<button class="dk-btn dk-skip" data-rest="skip">Skip</button></div>' +
        '<div class="dk-track"><i id="restFill" style="transform:scaleX(' + Math.min(1, left / w.rest.total).toFixed(4) + ')"></i></div>' +
        (cur ? '<div class="dk-next"><span class="dk-head">' + head('Next: ', cur.exIdx !== lastEx) + '</span><b>' + esc(dockSummary(w.exercises[cur.exIdx], cur.setIdx)) + '</b></div>'
          : total ? '<div class="dk-next"><span class="dk-head"><b>All sets done</b></span></div>' : '') +
        '</div>';
    } else if (mode === 'set') {
      const figs = dockFigures(w.exercises[cur.exIdx], cur.setIdx);
      main = '<div class="dk-head" id="dkHead">' + head(dockRestOver ? 'Rest over · ' : '') + '</div>' +
        '<div class="dk-figs' + (figs.length === 1 ? ' is-one' : '') + '">' + figs.map((f) => {
          const held = (d) => (dockHold && dockHold.field === f.field && dockHold.dir === d ? ' is-held' : '');
          return '<div class="dk-fig" data-field="' + f.field + '">' +
            '<button class="dk-step' + held(-1) + '" data-dir="-1" aria-label="' + f.name + ' down"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12"/></svg></button>' +
            '<button class="dk-val" aria-label="' + f.name + ', ' + esc(dockText(f)) + ' ' + esc(f.unit) + '. Type it"><b' + (f.value == null && !f.text ? ' class="is-empty"' : '') + '>' + esc(dockText(f)) + '</b><i>' + esc(f.unit) + '</i></button>' +
            '<button class="dk-step' + held(1) + '" data-dir="1" aria-label="' + f.name + ' up"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6v12M6 12h12"/></svg></button>' +
          '</div>';
        }).join('') + '</div>' +
        '<button class="btn btn-primary dk-log" id="dockLog">Log set</button>';
    } else {
      main = '<div class="dk-head">' + '<b>All sets done</b></div><button class="btn btn-primary dk-log" id="dockFinish">Finish</button>';
    }
    const html = '<div class="wk-dock is-' + mode + '" id="wkDock">' + top +
      '<div class="dk-main' + (isNew('mode', mode) ? ' dk-in' : '') + '">' + main + '</div></div>';
    dockSeen = { mode, ask: askKey };
    return html;
  }

  /* Only the figures move: used while a button is held and while the pad or
     the keyboard writes into the row. */
  function paintDock() {
    const w = state.activeWorkout, dock = $('#wkDock');
    const cur = w && dock && currentSet(w);
    if (!cur) return;
    dockFigures(w.exercises[cur.exIdx], cur.setIdx).forEach((f) => {
      const box = $('.dk-fig[data-field="' + f.field + '"] .dk-val', dock);
      if (!box) return;
      const b = $('b', box), txt = dockText(f);
      if (b.textContent !== txt) b.textContent = txt;
      b.classList.toggle('is-empty', f.value == null && !f.text);
      box.setAttribute('aria-label', f.name + ', ' + txt + ' ' + f.unit + '. Type it');
    });
  }
  /* The dock alone, drawn again: for what happens between two renders. */
  function refreshDock() {
    const w = state.activeWorkout, dock = $('#wkDock');
    if (!w || !dock) return;
    const box = document.createElement('div');
    box.innerHTML = dockHTML(w);
    if (box.firstElementChild) dock.replaceWith(box.firstElementChild); else dock.remove();
    wireDock($('#workoutRoot'));
  }

  /* One step of − or +, into the set and into its row. */
  function dockStep(field, dir) {
    const w = state.activeWorkout, cur = currentSet(w);
    if (!cur) return false;
    const ex = w.exercises[cur.exIdx], set = ex.sets[cur.setIdx];
    const f = dockFigures(ex, cur.setIdx).find((x) => x.field === field);
    if (!f) return false;
    let v;
    if (f.value == null) v = f.from ?? (dir > 0 ? f.step : 0);       // nothing yet: reps start at the bottom of the range
    // a weight that came over from the other unit lands on a real plate first
    else if (f.snap && Math.abs(f.value / f.step - Math.round(f.value / f.step)) > 0.01) v = (dir > 0 ? Math.ceil : Math.floor)(f.value / f.step) * f.step;
    else v = f.value + dir * f.step;
    v = Math.max(field === 'reps' ? 1 : field === 'secs' ? 5 : 0, Math.round(v * 100) / 100);
    if (v === f.value) return false;
    // a distance worked out from the time and speed is worked out again
    const cardio = isCardio(ex.exerciseId);
    const plan = setPlan(ex, cur.setIdx), km0 = () => cardioDistance(set.reps ?? plan.reps, set.kmh ?? plan.kmh);
    const derived = cardio && field !== 'weight' && km0() != null && (set.weight == null || set.weight === km0());
    set[field] = field === 'weight' && !cardio ? fromExUnit(v, ex) : v;
    if (derived) set.weight = km0();
    const row = $('#workoutRoot .ex-block[data-ex="' + cur.exIdx + '"] .set-row[data-set="' + cur.setIdx + '"]');
    if (row) {
      const box = $('.in-' + field, row), km = derived && $('.in-weight', row);
      if (box) box.value = v;
      if (km) km.value = set.weight ?? '';
    }
    paintDock();
    return true;
  }
  /* Held, it repeats, a little faster as it goes on. The loop lives here and
     not on the button, so the page being rebuilt under the finger does not
     lose it. */
  function endDockHold() {
    if (!dockHold) return;
    clearTimeout(dockHold.timer);
    dockHold = null;
    $$('#wkDock .is-held').forEach((b) => b.classList.remove('is-held'));
    save();
  }
  function startDockHold(field, dir) {
    endDockHold();
    const cur = currentSet();
    if (!cur) return;
    dockHold = { exIdx: cur.exIdx, setIdx: cur.setIdx, field, dir, n: 0, timer: null };
    const go = () => {
      const h = dockHold, now = currentSet();
      if (!h || !workoutOpen || !now || now.exIdx !== h.exIdx || now.setIdx !== h.setIdx) { endDockHold(); return; }
      if (dockStep(field, dir)) haptic('tap');
      h.n++;
      h.timer = setTimeout(go, h.n === 1 ? 420 : h.n < 8 ? 130 : 70);
    };
    go();
  }
  ['pointerup', 'pointercancel', 'blur'].forEach((ev) => window.addEventListener(ev, endDockHold));
  document.addEventListener('visibilitychange', () => { if (document.hidden) endDockHold(); });

  /* Type a figure: the pad opens on the set's own box, so there is one way in. */
  function dockType(field) {
    const cur = currentSet();
    if (!cur) return;
    const t = { ex: cur.exIdx, set: cur.setIdx, field };
    // its card is folded: he went back to an exercise that is done
    if (!padInput(t)) goToExercise(cur.exIdx, { glide: false });
    const input = padInput(t);
    if (!input) return;
    input.focus({ preventScroll: padOn() });
    if (padOn()) openPad(t);
  }
  /* The set he is on, brought clear of the dock and the bar — only ever after
     a tap on the dock, when no finger is on the list. */
  function revealSet() {
    const cur = currentSet(), body = $('#workoutRoot .wk-body');
    const row = cur && body && $('.ex-block[data-ex="' + cur.exIdx + '"] .set-row[data-set="' + cur.setIdx + '"]', body);
    if (!row || glide) return;
    const r = row.getBoundingClientRect(), top = body.getBoundingClientRect().top + 12;
    const bottom = ($('#wkDock')?.getBoundingClientRect().top ?? innerHeight) - 16;
    const by = r.bottom > bottom ? r.bottom - bottom : r.top < top ? r.top - top : 0;
    if (by) body.scrollBy({ top: by, behavior: reducedMotion() ? 'auto' : 'smooth' });
  }

  function wireDock(root) {
    const dock = $('#wkDock', root), body = $('.wk-body', root);
    // the list keeps the most room the dock has needed, so an answered
    // question never pulls the page along
    dockRoom = dock ? Math.max(dockRoom, dock.offsetHeight) : 0;
    $('.wk-overlay', root)?.style.setProperty('--dock-room', dockRoom + 'px');
    document.documentElement.style.setProperty('--dock-h', (dock ? dock.offsetHeight : 0) + 'px');
    if (!dock) return;
    if (body && !body.dataset.dock) {
      body.dataset.dock = '1';
      document.body.classList.remove('wk-typing');      // a rebuilt page has nothing focused
      body.addEventListener('input', paintDock);
      // the phone's own keyboard is up: the dock steps aside as it does for the pad
      const typing = (e) => document.body.classList.toggle('wk-typing', e.type === 'focusin' && e.target.matches('input:not([inputmode="none"]), textarea'));
      body.addEventListener('focusin', typing);
      body.addEventListener('focusout', typing);
    }
    dock.addEventListener('pointerdown', (e) => {
      const b = e.target.closest('.dk-step');
      if (!b || (e.button ?? 0) > 0) return;
      e.preventDefault();
      startDockHold(b.closest('.dk-fig').dataset.field, Number(b.dataset.dir));
      b.classList.add('is-held');
    });
    dock.addEventListener('contextmenu', (e) => e.preventDefault());
    dock.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const w = state.activeWorkout;
      const slip = Date.now() - dockLoggedAt < 450;
      if (b.classList.contains('dk-step')) {
        // a finger already stepped on the way down; a keyboard or a screen reader did not
        if (e.detail === 0 && dockStep(b.closest('.dk-fig').dataset.field, Number(b.dataset.dir))) { haptic('tap'); save(); }
      } else if (b.classList.contains('dk-val')) {
        dockType(b.closest('.dk-fig').dataset.field);
      } else if (b.id === 'dockLog') {
        const cur = !slip && currentSet(w);
        if (!cur) return;
        const ex = w.exercises[cur.exIdx], set = ex.sets[cur.setIdx];
        const empty = dockFigures(ex, cur.setIdx).filter((f) => f.value == null);
        // no reps to log yet: ask for the number instead of complaining
        if (set.reps == null && empty.some((f) => f.field === 'reps' || f.field === 'secs') && !(isCardio(ex.exerciseId) && empty.length < 2)) { dockType((empty.find((f) => f.field === 'secs') || empty[0]).field); return; }
        if (logSetAt(cur.exIdx, cur.setIdx)) { dockLoggedAt = Date.now(); revealSet(); }
      } else if (b.id === 'dockFinish') {
        if (!slip) finishWorkout();
      } else if (b.dataset.rest === 'skip') {
        if (slip) return;
        haptic('tap'); endRest(false); revealSet();
      } else if (b.dataset.rest) {
        if (!slip) adjustRest(Number(b.dataset.rest));
      } else if (b.dataset.rir) {
        const [ei, si] = b.closest('[data-rir-for]').dataset.rirFor.split(':').map(Number);
        const set = w.exercises[ei]?.sets[si];
        if (set) set.rir = Number(b.dataset.rir);
        dockAskedAt = Date.now();
        haptic('tick'); save(); render(); revealSet();
      } else if (b.dataset.feel) {
        if (Date.now() - dockAskedAt < 300) return;
        const ex = w.exercises[Number(b.closest('[data-feel-for]').dataset.feelFor)];
        if (ex) ex.feel = b.dataset.feel;
        haptic('tick'); save(); render(); revealSet();
      }
    });
  }

  /* the end of a rest, booked on the phone itself so it arrives with the
     screen off — on its own channel, because this one should buzz */
  let restNoteBooked = false;
  async function bookRestNote() {
    const LN = nativePlugin('LocalNotifications');
    const w = state.activeWorkout;
    if (!LN || !native() || !w || !w.rest) return;
    try {
      const perm = await LN.checkPermissions();
      if (perm.display !== 'granted') return;
      await LN.cancel({ notifications: [{ id: REST_NOTE_ID }] }).catch(() => {});
      await LN.schedule({
        notifications: [{
          id: REST_NOTE_ID, title: 'Rest over', body: 'Time for the next set',
          schedule: { at: new Date(w.rest.endAt), allowWhileIdle: true },
          smallIcon: 'ic_stat_bela', channelId: 'rest', autoCancel: true, actionTypeId: 'bela-set',
        }],
      });
      restNoteBooked = true;
    } catch (e) { /* an older shell: the in-app buzz still happens */ }
  }
  async function dropRestNote() {
    restNoteBooked = false;
    const LN = nativePlugin('LocalNotifications');
    if (!LN || !native()) return;
    try { await LN.cancel({ notifications: [{ id: REST_NOTE_ID }] }); } catch (e) { /* none booked */ }
  }

  /* Rest for one exercise, chosen from its card. Giving it one is also the
     moment to ask for notifications, rather than mid-set. */
  function openRestPicker(ex) {
    const cur = restFor(ex);
    wkSheet('Rest timer', exName(ex), '' +
      '<p class="portion-per">Starts by itself when you log a set. Kept for next time.</p>' +
      '<div class="rest-grid rest-five">' + REST_CHOICES.map((v) =>
        '<button class="rest-opt' + (v === cur ? ' is-on' : '') + '" data-v="' + v + '">' + (v ? fmtClock(v) : 'Off') + '</button>').join('') +
      '</div>',
    (body) => {
      body.addEventListener('click', (e) => {
        const b = e.target.closest('[data-v]');
        if (!b) return;
        const v = Number(b.dataset.v);
        setExPref(ex.exerciseId, { rest: v || null });
        haptic('tap');
        if (v && native()) nativeNotifyAllowed();
        save(); closeSheet(); render();
      });
    });
  }

  /* The clock in the logger's bar: a rest started by hand, for the times the
     set you just did is not in the app. */
  function openTimerSheet() {
    const w = state.activeWorkout;
    wkSheet('Rest now', w && w.rest ? fmtClock(Math.ceil(restLeft(w) / 1000)) + ' left. Pick a time to start over' : 'Just this once', '' +
      '<div class="rest-grid">' + REST_CHOICES.filter(Boolean).map((v) =>
        '<button class="rest-opt" data-v="' + v + '">' + fmtClock(v) + '</button>').join('') + '</div>' +
      (w && w.rest ? '<button class="btn btn-quiet" id="timerStop" style="margin-top:14px">Stop the timer</button>' : ''),
    (body) => {
      body.addEventListener('click', (e) => {
        const b = e.target.closest('[data-v]');
        if (!b) return;
        haptic('tap');
        startRest(Number(b.dataset.v));
        save(); closeSheet(); render();
      });
      $('#timerStop', body)?.addEventListener('click', () => { closeSheet(); endRest(false); });
    });
  }

  /* -------- the number pad --------
     Hevy's keypad, B.E.L.A's look: the boxes in a set row take their
     numbers from a pad that knows what they are — ± a plate's step for a
     weight, one for reps — can copy the set above, and moves on to the next
     box by itself. The input stays a real input: the pad writes into it and
     fires the same 'input' event typing would, so saving works unchanged.
     It opens on a tap, so a value filled in any other way never summons it. */
  const PAD_FIELDS = ['weight', 'reps', 'secs', 'kmh', 'incl'];
  let pad = null;            // { ex, set, field, fresh }
  const padOn = () => state.settings.numPad !== false;
  const padInput = (t = pad) => t && $('#workoutRoot .ex-block[data-ex="' + t.ex + '"] .set-row[data-set="' + t.set + '"] .in-' + t.field);
  function padStep(t) {
    const ex = state.activeWorkout?.exercises[t.ex];
    if (!ex) return 1;
    if (isCardio(ex.exerciseId)) return { reps: 1, kmh: 0.5, incl: 0.5, weight: 0.1 }[t.field] || 1;
    if (t.field === 'secs') return 5;
    if (t.field !== 'weight') return 1;
    return exUnit(ex) === 'lb' ? 5 : 2.5;
  }
  function padLabel(t) {
    const ex = state.activeWorkout?.exercises[t.ex];
    if (!ex) return '';
    const cardio = isCardio(ex.exerciseId);
    const what = cardio ? { reps: 'Minutes', kmh: 'Speed', incl: 'Incline', weight: 'Distance' }[t.field]
      : t.field === 'weight' ? 'Weight · ' + exUnit(ex) : t.field === 'secs' ? 'Seconds' : 'Reps';
    return what + ' · ' + setWord(numbersFor(ex)[t.set]).toLowerCase();
  }
  function openPad(t) {
    pad = { ...t, fresh: true };
    let el = $('#numPad');
    if (!el) {
      el = document.createElement('div');
      el.id = 'numPad';
      el.className = 'num-pad';
      el.setAttribute('role', 'group');
      el.setAttribute('aria-label', 'Number pad');
      el.innerHTML =
        '<div class="np-head"><span id="npLabel"></span><button class="np-done" data-k="done">Done</button></div>' +
        '<div class="np-keys">' +
          ['1', '2', '3', 'minus', '4', '5', '6', 'plus', '7', '8', '9', 'same', '.', '0', 'back', 'next'].map((k) =>
            '<button class="np-key np-' + (/^\d$|^\.$/.test(k) ? 'digit' : k) + '" data-k="' + k + '"' +
              (k === 'back' ? ' aria-label="Delete"' : k === 'minus' ? ' aria-label="Step down"' : k === 'plus' ? ' aria-label="Step up"' : '') + '>' +
              ({ minus: '−', plus: '+', same: 'Same', next: 'Next', back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h10a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 18H9l-5.5-6Z"/><path d="m11.5 9.5 5 5M16.5 9.5l-5 5"/></svg>' }[k] || k) +
            '</button>').join('') +
        '</div>';
      // pointerdown, not click: the input must keep its focus while a key is pressed
      el.addEventListener('pointerdown', (e) => {
        const b = e.target.closest('[data-k]');
        e.preventDefault();
        if (b) padKey(b.dataset.k, b);
      });
      document.body.appendChild(el);
      void el.offsetWidth;
    }
    document.body.classList.add('pad-open');
    el.classList.add('is-open');
    paintPad();
    haptic('tap');
  }
  function closePad() {
    pad = null;
    document.body.classList.remove('pad-open');
    $('#numPad')?.classList.remove('is-open');
    $$('#workoutRoot .is-padded').forEach((x) => x.classList.remove('is-padded'));
    paintDock();
  }
  /* mark the box being typed into, and keep it above the pad */
  function paintPad() {
    if (!pad) return;
    const input = padInput();
    if (!input) { closePad(); return; }
    $$('#workoutRoot .is-padded').forEach((x) => x.classList.remove('is-padded'));
    input.classList.add('is-padded');
    $('#npLabel').textContent = padLabel(pad);
    const body = $('#workoutRoot .wk-body');
    // where the pad comes to rest: it is still sliding in when it is opened
    const padTop = $('#numPad').offsetTop || innerHeight * 0.6;
    const r = input.getBoundingClientRect();
    if (body && (r.bottom > padTop - 16 || r.top < body.getBoundingClientRect().top)) body.scrollTop += r.bottom - (padTop - 90);
  }
  function padWrite(input, value) {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function padKey(k, btn) {
    const input = padInput();
    if (!input || !pad) { closePad(); return; }
    btn.classList.remove('is-hit'); void btn.offsetWidth; btn.classList.add('is-hit');
    haptic('tap');
    const cur = input.value;
    if (/^\d$/.test(k) || k === '.') {
      let next = pad.fresh ? '' : cur;
      if (k === '.' && (next.includes('.') || (pad.field === 'secs' || pad.field === 'reps') && !isCardio(state.activeWorkout.exercises[pad.ex].exerciseId))) return;
      next = (next === '0' && k !== '.' ? '' : next) + k;
      if (next.replace('.', '').length > 6) return;
      pad.fresh = false;
      padWrite(input, next);
    } else if (k === 'back') {
      pad.fresh = false;
      padWrite(input, cur.slice(0, -1));
    } else if (k === 'minus' || k === 'plus') {
      const base = cur !== '' ? Number(cur) : Number(input.placeholder.split('-')[0].replace('+', '')) || 0;
      const step = padStep(pad);
      const v = Math.max(0, Math.round((base + (k === 'plus' ? step : -step)) * 100) / 100);
      pad.fresh = false;
      padWrite(input, String(v));
    } else if (k === 'same') {
      // the set above, or what was there last time
      const above = pad.set > 0 && padInput({ ...pad, set: pad.set - 1 });
      const v = (above && (above.value || above.placeholder)) || input.placeholder;
      const n = parseFloat(String(v).split('-')[0]);
      if (Number.isFinite(n)) { padWrite(input, String(n)); pad.fresh = false; }
    } else if (k === 'next') {
      padNext();
    } else if (k === 'done') {
      closePad();
      input.blur();
    }
  }
  /* weight → reps → the next set's weight; past the last set, the pad goes */
  function padNext() {
    const ex = state.activeWorkout?.exercises[pad.ex];
    const row = padInput()?.closest('.set-row');
    const order = PAD_FIELDS.filter((f) => row && $('.in-' + f, row));
    const at = order.indexOf(pad.field);
    if (at < order.length - 1) pad = { ...pad, field: order[at + 1], fresh: true };
    else if (ex && pad.set < ex.sets.length - 1) pad = { ...pad, set: pad.set + 1, field: order[0], fresh: true };
    else { closePad(); return; }
    padInput()?.focus({ preventScroll: true });
    paintPad();
  }
  function wirePad(root) {
    if (!padOn()) { closePad(); return; }
    $$('.set-row .set-input', root).forEach((input) => {
      input.setAttribute('inputmode', 'none');
      // a number box throws away a half-typed "97." — the pad only ever
      // writes digits and one point, so a plain text box is safe here
      input.type = 'text';
      input.addEventListener('click', () => {
        const row = input.closest('.set-row'), block = input.closest('.ex-block');
        const field = PAD_FIELDS.find((f) => input.classList.contains('in-' + f));
        if (!row || !block || !field) return;
        openPad({ ex: Number(block.dataset.ex), set: Number(row.dataset.set), field });
      });
    });
    // the logger was rebuilt under an open pad: find its box again
    if (pad) paintPad();
  }
  // a tap anywhere but the pad or a box puts it away
  document.addEventListener('pointerdown', (e) => {
    if (!pad) return;
    if (e.target.closest('#numPad, .set-input, .set-done')) return;
    // the room under the page goes with the pad: held for the length of the tap,
    // or the button moves from under the finger and "Add set" does nothing
    const body = $('#workoutRoot .wk-body');
    if (body) { body.style.paddingBottom = getComputedStyle(body).paddingBottom; setTimeout(() => { body.style.paddingBottom = ''; }, 350); }
    closePad();
  }, true);

  /* -------- from the notification --------
     The buttons on the workout and rest notifications: +15 s, Skip, and Log
     next set — which logs the first set not yet done with the numbers it
     would show (typed, planned, or last time's), exactly as its tick would. */
  function logNextSet() {
    const w = state.activeWorkout;
    if (!w) return false;
    const cur = currentSet(w);
    if (!cur) return false;
    const ex = w.exercises[cur.exIdx], set = ex.sets[cur.setIdx];
    const name = exerciseById(ex.exerciseId)?.name ?? 'this set';
    // "as many as you can" takes its minimum here: there is no box to type in
    if (set.reps == null && set.plus && set.target) set.reps = Number(set.target);
    if (!isCardio(ex.exerciseId) && (isTimed(ex) ? !set.secs && !setPlan(ex, cur.setIdx).secs : set.reps == null && setPlan(ex, cur.setIdx).reps == null)) {
      // nothing to log it with — open the logger on it instead
      workoutOpen = true; openWkEntry(); render();
      toast((isTimed(ex) ? 'Enter the seconds for ' : 'Enter the reps for ') + name);
      return false;
    }
    if (!logSetAt(cur.exIdx, cur.setIdx)) return false;
    if (!workoutOpen) toast('Set logged · ' + name);
    return true;
  }
  function onNoteAction(actionId) {
    const w = state.activeWorkout;
    if (!w) return;
    if (actionId === 'plus15') adjustRest(15);
    else if (actionId === 'skip') endRest(false);
    else if (actionId === 'log') logNextSet();
    else { workoutOpen = true; openWkEntry(); render(); }      // the notification itself: back to the logger
  }
  window.__belaNoteAction = onNoteAction;       // the tests press the buttons through this
  (function wireNoteActions() {
    const LN = nativePlugin('LocalNotifications');
    if (!native() || !LN) return;
    try {
      LN.registerActionTypes && LN.registerActionTypes({ types: [
        { id: 'bela-rest', actions: [{ id: 'plus15', title: '+15 s' }, { id: 'skip', title: 'Skip' }, { id: 'log', title: 'Log next set' }] },
        { id: 'bela-set', actions: [{ id: 'log', title: 'Log set' }] },
      ] });
      LN.addListener && LN.addListener('localNotificationActionPerformed', (e) => {
        const id = e && e.notification && Number(e.notification.id);
        if (id === WK_NOTE_ID || id === REST_NOTE_ID) onNoteAction(e.actionId);
      });
    } catch (e) { /* an older shell: the notification still shows */ }
  })();

  /* -------- reordering the session -------- */
  // a superset only holds while its members stay side by side
  function dropLoneSupersets(w) {
    w.exercises.forEach((ex, k) => {
      if (!ex.ss) return;
      const near = (w.exercises[k - 1] && w.exercises[k - 1].ss === ex.ss) || (w.exercises[k + 1] && w.exercises[k + 1].ss === ex.ss);
      if (!near) delete ex.ss;
    });
  }
  function openReorderSheet() {
    const w = state.activeWorkout;
    if (!w) return;
    const paint = (body) => {
      const was = new Map($$('.ro-row', body).map((r) => [r._ex, r.getBoundingClientRect().top]));
      body.innerHTML = '<div class="wks-list">' + w.exercises.map((ex, i) => {
        const n = ex.sets.filter((st) => st.done).length;
        return '<div class="ro-row">' +
          '<span class="ro-name">' + esc(exName(ex)) +
            '<i>' + (n === ex.sets.length ? 'Done' : n ? n + ' of ' + ex.sets.length + ' sets' : ex.sets.length + ' set' + (ex.sets.length === 1 ? '' : 's')) + (ex.ss ? ' · superset' : '') + '</i></span>' +
          '<button class="hb-move" data-mv="-1" data-i="' + i + '" aria-label="Move ' + esc(exName(ex)) + ' up"' + (i === 0 ? ' disabled' : '') + '><svg viewBox="0 0 24 24"><path d="m6 14 6-6 6 6"/></svg></button>' +
          '<button class="hb-move" data-mv="1" data-i="' + i + '" aria-label="Move ' + esc(exName(ex)) + ' down"' + (i === w.exercises.length - 1 ? ' disabled' : '') + '><svg viewBox="0 0 24 24"><path d="m6 10 6 6 6-6"/></svg></button>' +
        '</div>';
      }).join('') + '</div>' +
        '<div class="wks-foot"><button class="btn btn-primary" id="roDone">Done</button></div>';
      // the two rows that changed places are seen to change places
      $$('.ro-row', body).forEach((r, i) => {
        r._ex = w.exercises[i];
        const from = was.get(r._ex);
        const by = from == null ? 0 : from - r.getBoundingClientRect().top;
        if (by && !reducedMotion() && r.animate) r.animate([{ transform: 'translateY(' + by + 'px)' }, { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' });
      });
    };
    wkSheet('Reorder exercises', w.name, '', (body) => {
      paint(body);
      body.addEventListener('click', (e) => {
        if (e.target.closest('#roDone')) { closeSheet(); render(); return; }
        const b = e.target.closest('[data-mv]');
        if (!b || b.disabled) return;
        const i = Number(b.dataset.i), j = i + Number(b.dataset.mv);
        [w.exercises[i], w.exercises[j]] = [w.exercises[j], w.exercises[i]];
        dropLoneSupersets(w);
        haptic('tap');
        const top = body.scrollTop;
        save(); paint(body);
        body.scrollTop = top;
      });
    });
  }

  /* -------- a picture of a session, to send --------
     1080 × 1350 (4:5, what a feed shows uncropped), drawn on a canvas in
     the app's own look: black, Inter, the session's muscles as a hologram,
     the four figures and each exercise's best set. The figure is the same
     SVG as the map, its classes turned into paint so it survives being an
     image, and the canvas gives it its glow. */
  const CARD_PAINT = {
    'mm-n': 'fill="rgba(255,255,255,0.05)" stroke="rgba(255,255,255,0.26)" stroke-width="0.9"',
    l0: 'fill="rgba(255,255,255,0.06)" stroke="rgba(255,255,255,0.34)" stroke-width="0.9"',
    l1: 'fill="rgba(255,255,255,0.22)" stroke="rgba(255,255,255,0.55)" stroke-width="0.9"',
    l2: 'fill="rgba(255,255,255,0.42)" stroke="rgba(255,255,255,0.72)" stroke-width="0.9"',
    l3: 'fill="rgba(255,255,255,0.72)" stroke="#ffffff" stroke-width="0.9"',
    l4: 'fill="rgba(134,239,172,0.8)" stroke="#86efac" stroke-width="0.9"',
  };
  function cardFigureSVG(load) {
    let svg = BelaMuscleMap.svg((m) => sessionLevel(load[m] || 0), { labels: false });
    svg = svg.replace(/class="mm-n"/g, CARD_PAINT['mm-n'])
      .replace(/class="mm-m (l\d)"/g, (_, l) => CARD_PAINT[l])
      .replace(/<g class="mm-detail">/g, '<g fill="none" stroke="rgba(255,255,255,0.18)" stroke-width="0.7" stroke-linecap="round">')
      .replace(/<rect class="mm-sweep"[^>]*\/>/g, '')
      .replace(/class="mm-scanline"/g, 'fill="rgba(255,255,255,0.07)"')
      .replace(/class="mm-floor"/g, 'fill="rgba(255,255,255,0.06)"')
      .replace(/class="mm-floor-ring"/g, 'fill="none" stroke="rgba(255,255,255,0.35)" stroke-width="0.9"')
      .replace('<svg class="mm-svg"', '<svg xmlns="http://www.w3.org/2000/svg" width="840" height="828"');
    return svg;
  }
  const loadImage = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });

  async function workoutCard(w) {
    await (document.fonts && document.fonts.ready);
    const W = 1080, H = 1350;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    // black, with a glow rising from where the figure stands
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    const glow = g.createRadialGradient(W / 2, 980, 20, W / 2, 980, 560);
    glow.addColorStop(0, 'rgba(255,255,255,0.10)'); glow.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = glow; g.fillRect(0, 0, W, H);
    const font = (wt, px) => wt + ' ' + px + 'px Inter, system-ui, sans-serif';
    const pad = 84;
    // the mark and the name
    const mark = new Path2D('M370 228 H 740 A 185 185 0 0 1 740 598 H 710 A 340 340 0 0 1 370 258 Z M370 610 H 700 C 802 616 874 666 902 740 C 814 700 722 728 662 802 C 576 906 486 980 370 980 Z');
    g.save(); g.translate(pad, 82); g.scale(0.058, 0.058); g.translate(-370, -228); g.fillStyle = '#fff'; g.fill(mark); g.restore();
    g.fillStyle = '#fff'; g.font = font(700, 30); g.textBaseline = 'alphabetic';
    g.fillText('B.E.L.A', pad + 52, 118);
    g.fillStyle = 'rgba(255,255,255,0.5)'; g.font = font(500, 28); g.textAlign = 'right';
    g.fillText(new Date(w.startedAt).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }), W - pad, 118);
    g.textAlign = 'left';
    // the session's name, as big as fits
    let size = 92;
    g.font = font(750, size);
    while (g.measureText(w.name).width > W - pad * 2 && size > 48) { size -= 4; g.font = font(750, size); }
    g.fillStyle = '#fff'; g.fillText(w.name, pad, 250);
    // four figures
    const prs = w.exercises.reduce((n, e) => n + e.sets.filter((st) => st.pr).length, 0);
    const stats = [
      ['DURATION', fmtDuration((w.finishedAt || Date.now()) - w.startedAt)],
      ['VOLUME', Math.round(workoutVolume(w)).toLocaleString() + ' ' + unit()],
      ['SETS', String(loggedSets(w).length)],
      ['RECORDS', String(prs)],
    ];
    const cw = (W - pad * 2 - 3 * 18) / 4;
    stats.forEach(([k, v], i) => {
      const x = pad + i * (cw + 18), y = 300;
      g.fillStyle = 'rgba(255,255,255,0.06)';
      g.beginPath(); g.roundRect(x, y, cw, 128, 26); g.fill();
      g.strokeStyle = 'rgba(255,255,255,0.09)'; g.lineWidth = 2; g.stroke();
      g.fillStyle = 'rgba(255,255,255,0.5)'; g.font = font(600, 20); g.fillText(k.split('').join(String.fromCharCode(8202)), x + 24, y + 44);
      g.fillStyle = (k === 'RECORDS' && prs) ? '#86efac' : '#fff';
      let vs = 42; g.font = font(700, vs);
      while (g.measureText(v).width > cw - 44 && vs > 22) { vs -= 2; g.font = font(700, vs); }
      g.fillText(v, x + 24, y + 100);
    });
    // the hologram
    try {
      const img = await loadImage('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(cardFigureSVG(muscleLoad([w]))));
      g.save(); g.shadowColor = 'rgba(255,255,255,0.45)'; g.shadowBlur = 18;
      g.drawImage(img, (W - 640) / 2, 460, 640, 631);
      g.restore();
    } catch (e) { /* a card without the figure is still a card */ }
    // each exercise's best set
    const rows = w.exercises.map((ex) => {
      const work = ex.sets.filter((st) => st.done && (st.type || 'N') !== 'W');
      if (!work.length) return null;
      const best = work.reduce((b, st) => (!b || setMass(st) > setMass(b) ? st : b), null);
      const txt = isCardio(ex.exerciseId) ? cardioText(best) : timedText(best)
        || (best.weight ? fmtNum(toExUnit(best.weight, ex)) + ' ' + exUnit(ex) + ' × ' + best.reps : best.reps + ' reps');
      return [exerciseById(ex.exerciseId)?.name ?? '?', work.length + ' × ' + txt, ex.sets.some((st) => st.pr)];
    }).filter(Boolean).slice(0, 4);
    let y = 1130;
    rows.forEach(([name, txt, pr]) => {
      g.font = font(600, 30); g.fillStyle = '#fff';
      let n = name; while (g.measureText(n).width > 560 && n.length > 4) n = n.slice(0, -2);
      g.fillText(n === name ? n : n + '…', pad, y);
      g.textAlign = 'right'; g.fillStyle = pr ? '#86efac' : 'rgba(255,255,255,0.62)'; g.font = font(600, 28);
      g.fillText(txt, W - pad, y); g.textAlign = 'left';
      y += 46;
    });
    g.fillStyle = 'rgba(255,255,255,0.32)'; g.font = font(500, 22);
    g.textAlign = 'center'; g.fillText('Logged with B.E.L.A', W / 2, H - 40); g.textAlign = 'left';
    return cv;
  }

  /* Send it: on the phone, through Android's share sheet; in a browser that
     can share files, through its own; anywhere else, as a download. */
  async function shareWorkout(w) {
    haptic('tap');
    let cv;
    try { cv = await workoutCard(w); } catch (e) { toast('Could not draw the card'); return; }
    const name = 'bela-' + dateKey(new Date(w.startedAt)) + '.png';
    const title = w.name + ' · B.E.L.A';
    const Share = nativePlugin('Share'), FS = nativePlugin('Filesystem');
    if (native() && Share && FS) {
      try {
        const data = cv.toDataURL('image/png').split(',')[1];
        const out = await FS.writeFile({ path: name, data, directory: 'CACHE' });
        await Share.share({ title, files: [out.uri], dialogTitle: 'Share workout' });
        return;
      } catch (e) {
        if (/cancel/i.test(String(e && (e.message || e)))) return;   // you closed the sheet
      }
    }
    const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
    const file = new File([blob], name, { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast('Saved ' + name);
  }

  window.__belaCard = (i = 0) => workoutCard(state.workouts[i]).then((c) => c.toDataURL('image/png'));

  /* -------- after the save: what you just did --------
     Hevy's closing screen: the session in four figures, the records in it,
     and each exercise's best set — the thing you will want to remember. */
  function openWorkoutSummary(w, prs) {
    const nth = state.workouts.length;
    const ord = (n) => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');
    const sets = loggedSets(w);
    // the newest session before this one that has the exercise, whatever day this one was put on
    const before = state.workouts.filter((x) => x.id !== w.id && !x.home && x.startedAt < w.startedAt).sort((a, b) => b.startedAt - a.startedAt);
    let compared = 0, ahead = 0;
    const rows = w.exercises.map((ex) => {
      const info = exerciseById(ex.exerciseId);
      const work = ex.sets.filter((st) => st.done && (st.type || 'N') !== 'W');
      const best = work.reduce((b, st) => (!b || setMass(st) > setMass(b) ? st : b), null);
      const bestTxt = !best ? '' : isCardio(ex.exerciseId) ? cardioText(best) : timedText(best)
        || (best.weight ? fmtNum(toExUnit(best.weight, ex)) + ' ' + esc(exUnit(ex)) + ' × ' + best.reps : best.reps + ' reps');
      const pr = ex.sets.some((st) => st.pr);
      let vs = null;
      if (!w.home && !isCardio(ex.exerciseId) && best && best.reps) {
        const last = before.map((x) => x.exercises.find((e) => e.exerciseId === ex.exerciseId && e.sets.some((st) => st.done))).find(Boolean);
        vs = vsLast(work.filter((st) => st.reps), last ? last.sets.filter((st) => st.done && (st.type || 'N') !== 'W' && st.reps) : [], ex);
        if (vs) { compared++; if (vs.cls) ahead++; } else vs = { cls: '', text: last ? '' : 'first time' };
        // the heading already says "last time", and the best set stands beside it
        if (vs) vs.text = vs.text.replace(/^Matching last time · [^·]*?( ·|$)/, 'Same as last time$1').replace(' on last time', '');
        // a lighter week is lighter on purpose
        if (ex.deload && !vs.cls) vs.text = 'Lighter week, as planned';
      }
      return '<div class="sm-row"><span class="sm-name">' + esc(info?.name ?? '?') +
          (pr || (vs && vs.text) ? '<i class="' + ((pr && !(vs && vs.text === 'first time')) || (vs && vs.cls) ? 'ahead' : '') + '">' + (pr ? prIcon('pr-mark pr-inline') + ' ' : '') +
            esc([pr && !(vs && vs.text === 'first time') && 'Record', vs && (!pr || vs.cls || vs.text === 'first time') && vs.text].filter(Boolean).join(' · ').replace(/^f/, 'F')) + '</i>' : '') + '</span>' +
        '<span class="sm-best"><b>' + bestTxt + '</b><i>' + (best ? plural(work.length, w.home ? 'round' : 'set') : 'warm-up only') + '</i></span></div>';
    }).join('');
    $('#toastRoot').replaceChildren();   // "Set logged" has nothing left to say here
    const stat = (k, v) => '<div><span class="micro">' + k + '</span><b>' + v + '</b></div>';
    wkSheet('Workout complete', '', '' +
      '<div class="sm-hero">' +
        // the crown only when there is a record to crown; otherwise a tick
        '<div class="sm-badge">' + (prs.length ? prIcon('pr-mark')
          : '<svg class="sm-tick" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.6 10 17.6 19 6.8"/></svg>') + '</div>' +
        '<div class="sm-title">' + esc(w.name) + '</div>' +
        '<div class="sm-sub">Your ' + ord(nth) + ' workout · ' + esc(fmtShortDate(w.startedAt)) + '</div>' +
      '</div>' +
      (lifeCtx.week ? lifeCtx.week.afterWorkout(w) : '') +
      lifeUI.afterWorkout(w) +
      (rows ? '<div class="sm-head"><h4>' + (compared ? 'Against last time' : 'What you did') + '</h4>' +
        (ahead ? '<span>' + ahead + ' of ' + compared + ' ahead</span>' : '') + '</div><div class="sm-list">' + rows + '</div>' : '') +
      '<div class="sm-stats">' +
        stat('Duration', esc(fmtDuration(w.finishedAt - w.startedAt))) +
        (w.home
          ? stat('Work', esc(fmtDuration(sets.reduce((t, s) => t + (s.secs || 0), 0) * 1000 || (w.finishedAt - w.startedAt)))) +
            stat(w.home.kind === 'video' ? 'Video' : 'Moves', w.home.kind === 'video' ? '1' : sets.length) +
            stat('Focus', esc(w.home.focus || '—'))
          : stat('Volume', Math.round(workoutVolume(w)).toLocaleString() + '<i> ' + esc(unit()) + '</i>') +
            stat('Sets', sets.length) +
            (prs.length ? stat(prs.length === 1 ? 'Record' : 'Records', prs.length) : '')) +
      '</div>' +
      (w.exercises.length ? '<div class="sm-map">' + muscleMapHTML(muscleLoad([w]), sessionLevel, 'What this session worked — tap a muscle', 'session') + '</div>' : '') +
      '<div class="btn-row wks-foot">' +
        (w.home && w.home.kind === 'video' ? '' : '<button class="btn btn-quiet" id="smShare"><svg class="btn-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3.5M7.5 8 12 3.5 16.5 8M5 12.5v6A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5v-6"/></svg>Share</button>') +
        (w.home ? '<button class="btn btn-quiet" id="smDay">Change day</button>' : '') +
        '<button class="btn btn-primary" id="smDone">Done</button>' +
      '</div>',
    (body) => {
      $('#smDone', body).addEventListener('click', () => closeSheet());
      if ($('#smDay', body)) $('#smDay', body).addEventListener('click', () => openChangeDay(w.id));
      if ($('#smShare', body)) $('#smShare', body).addEventListener('click', () => shareWorkout(w));
      if (w.exercises.length) wireMuscleMap(body, muscleLoad([w]), ' this session', sessionLevel);
      setTimeout(() => burst($('.sm-badge', body), { count: prs.length ? 60 : 40 }), 260);
    });
  }

  /* ---------------- at home (16.12) ----------------
     A day without the gym — missed it, or too busy — still trains. Two kinds:
     follow-along sessions (js/home-workouts.js: work / rest per move, a timer
     runs it, every move done is a timed set) and his own videos (a YouTube
     link opened outside the app; "I did it" logs the minutes). Both land in
     history like any session: the calendar, the streak, habits that read
     workouts. The video list lives in settings, so it syncs. */
  const HOME = window.BelaHome;
  const HOUSE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 11.2 12 4.5l8 6.7M6.5 9.6v9.9h11V9.6M10 19.5v-5h4v5"/></svg>';
  const PLAY_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 5.8v12.4L18.5 12Z"/></svg>';
  const BIN_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9.5 7V5a1.5 1.5 0 0 1 1.5-1.5h2A1.5 1.5 0 0 1 14.5 5v2M6 7l1 13a1.5 1.5 0 0 0 1.5 1.4h7A1.5 1.5 0 0 0 17 20l1-13"/></svg>';
  const homeVideos = () => (Array.isArray(state.settings.homeVideos)
    ? state.settings.homeVideos : HOME.DEFAULT_VIDEOS.map((v) => ({ ...v })));
  const timedText = (s) => (s && s.secs && !s.reps ? s.secs + ' s' : null);
  const ytThumb = (v) => {
    const id = HOME.youtubeId(v.url);
    return id ? '<img class="hv-thumb" alt="" loading="lazy" src="https://i.ytimg.com/vi/' + id + '/mqdefault.jpg" onerror="this.remove()">' : '';
  };

  function openHomeSheet() {
    const vids = homeVideos();
    openSheet('Home workout', '' +
      '<p class="muted hs-lead">No equipment, no gym. Pick one — the timer calls every move.</p>' +
      '<div class="hs-label micro">Follow along</div>' +
      '<div class="hs-list">' +
        HOME.SESSIONS.map((s) =>
          '<button class="hs-item" data-hs="' + s.id + '">' +
            '<span class="hs-min"><b>' + s.min + '</b><i>min</i></span>' +
            '<span class="hs-txt"><b>' + esc(s.name) + '</b><i>' + esc(s.blurb) + '</i></span>' +
            '<span class="hs-play">' + PLAY_ICON + '</span>' +
          '</button>').join('') +
      '</div>' +
      '<div class="hs-label micro">Your videos</div>' +
      '<div class="hs-list" id="hvList">' +
        vids.map((v) =>
          '<div class="hs-item hs-vid" data-hv="' + esc(v.id) + '" role="button" tabindex="0">' +
            '<span class="hv-frame">' + ytThumb(v) + '<span class="hv-ico">' + PLAY_ICON + '</span></span>' +
            '<span class="hs-txt"><b>' + esc(v.name) + '</b><i>' + esc([v.by, v.min ? v.min + ' min' : '', v.focus].filter(Boolean).join(' · ')) + '</i></span>' +
            '<button class="icon-btn hv-del" data-hvdel="' + esc(v.id) + '" aria-label="Remove video">' + BIN_ICON + '</button>' +
          '</div>').join('') +
        (vids.length ? '' : '<p class="empty-note" style="padding:12px">No videos. Add one you like to follow.</p>') +
        '<button class="tpl-add" id="hvAdd"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5.5v13M5.5 12h13"/></svg>Add a YouTube video</button>' +
      '</div>',
    (body) => {
      $$('[data-hs]', body).forEach((b) => b.addEventListener('click', () => startHomeSession(b.dataset.hs)));
      $$('[data-hv]', body).forEach((el) => el.addEventListener('click', (e) => {
        const del = e.target.closest('[data-hvdel]');
        const id = el.dataset.hv;
        if (del) {
          const v = homeVideos().find((x) => x.id === id);
          undoable('Video removed', () => { state.settings.homeVideos = homeVideos().filter((x) => x.id !== id); });
          if (v) openHomeSheet();
          return;
        }
        openHomeVideo(id);
      }));
      $('#hvAdd', body).addEventListener('click', () => openAddVideo());
    });
  }

  function openHomeVideo(id) {
    const v = homeVideos().find((x) => x.id === id);
    if (!v) return;
    openSheet(v.name, '' +
      '<div class="hv-big">' + ytThumb(v) + '<span class="hv-ico">' + PLAY_ICON + '</span></div>' +
      '<p class="muted" style="margin:10px 2px 14px">' + esc([v.by, v.min ? v.min + ' min' : '', v.focus].filter(Boolean).join(' · ')) +
        '<br>Plays in YouTube. Come back here when it is done.</p>' +
      '<button class="btn btn-primary" id="hvPlay">' + PLAY_ICON + 'Play on YouTube</button>' +
      '<div class="hs-label micro">Done on</div>' + dayPickerHTML('hvDay') +
      '<button class="btn btn-quiet" id="hvLog" style="margin-top:12px">I did it — log ' + (v.min || '') + (v.min ? ' min' : 'it') + '</button>' +
      '<button class="btn btn-quiet" id="hvBack" style="margin-top:10px">Back</button>',
    (body) => {
      const play = () => {
        openOutside(v.url);
        // once it has been played, logging it is the next thing to do
        $('#hvLog', body).classList.replace('btn-quiet', 'btn-primary');
        $('#hvPlay', body).classList.replace('btn-primary', 'btn-quiet');
      };
      $('#hvPlay', body).addEventListener('click', play);
      $('.hv-big', body).addEventListener('click', play);
      const day = wireDayPicker(body, 'hvDay');
      $('#hvLog', body).addEventListener('click', () => logHomeVideo(v, day()));
      $('#hvBack', body).addEventListener('click', () => openHomeSheet());
    });
  }

  function logHomeVideo(v, dayKey) {
    if (state.activeWorkout) { toast('Finish the session in progress first'); return; }
    const end = Date.now();
    const w = { id: uid(), name: v.name, startedAt: end - (v.min || 10) * 60000, finishedAt: end,
      home: { kind: 'video', url: v.url, min: v.min || 10, focus: v.focus || '' }, exercises: [] };
    if (dayKey) moveWorkoutTo(w, dayKey);
    state.workouts.unshift(w);
    // another day goes where it belongs in the history, not on top
    if (dayKey && dayKey !== dateKey()) state.workouts.sort((x, y) => y.startedAt - x.startedAt);
    haptic('done');
    save(); closeSheetNow(); render();
    openWorkoutSummary(w, []);
    offerUndoLog(w);
  }

  /* -------- which day it was --------
     Logged on the wrong day happens: the session was last night, the phone
     was opened this morning. Today / Yesterday / any earlier day; the clock
     times stay, only the date moves. */
  function dayPickerHTML(id, current = dateKey()) {
    const y = new Date(); y.setDate(y.getDate() - 1);
    const yk = dateKey(y), tk = dateKey();
    const other = current !== tk && current !== yk;
    return '<div class="hv-chips when-pick" id="' + id + '">' +
      '<button data-day="' + tk + '"' + (current === tk ? ' class="is-on"' : '') + '>Today</button>' +
      '<button data-day="' + yk + '"' + (current === yk ? ' class="is-on"' : '') + '>Yesterday</button>' +
      '<label class="dp-other' + (other ? ' is-on' : '') + '"><span>' + (other ? esc(fmtShortDate(new Date(current + 'T12:00:00').getTime())) : 'Earlier…') + '</span>' +
        '<input type="date" max="' + tk + '" value="' + esc(current) + '" aria-label="Pick a day"></label>' +
    '</div>';
  }
  function wireDayPicker(body, id) {
    const root = $('#' + id, body);
    let picked = $('button.is-on', root)?.dataset.day || $('input', root).value || dateKey();
    const mark = (el) => [...root.children].forEach((c) => c.classList.toggle('is-on', c === el));
    $$('button', root).forEach((b) => b.addEventListener('click', () => { picked = b.dataset.day; mark(b); haptic('tick'); }));
    const inp = $('input', root);
    const lab = $('.dp-other', root);
    inp.addEventListener('change', () => {
      if (!inp.value || inp.value > dateKey()) return;
      picked = inp.value;
      $('span', lab).textContent = fmtShortDate(new Date(picked + 'T12:00:00').getTime());
      mark(lab);
    });
    return () => picked;
  }
  function moveWorkoutTo(w, key) {
    const [y, mo, dd] = key.split('-').map(Number);
    const from = new Date(w.startedAt);
    const to = new Date(y, mo - 1, dd, from.getHours(), from.getMinutes(), from.getSeconds());
    // a time later than now on today's date would be in the future
    const shift = Math.min(to.getTime(), Date.now() - ((w.finishedAt ?? w.startedAt) - w.startedAt)) - w.startedAt;
    w.startedAt += shift;
    if (w.finishedAt != null) w.finishedAt += shift;
    (w.exercises || []).forEach((ex) => ex.sets.forEach((s) => { if (s.at) s.at += shift; }));
  }
  function offerUndoLog(w) {
    const when = dateKey(new Date(w.startedAt)) === dateKey() ? 'today' : fmtShortDate(w.startedAt);
    toast('Logged for ' + when, false, {
      label: 'Undo',
      onClick: () => {
        state.workouts = state.workouts.filter((x) => x.id !== w.id);
        save(); closeSheet(); render();
        haptic('tick');
        toast('Removed');
      },
    });
  }
  function openChangeDay(id) {
    const w = state.workouts.find((x) => x.id === id);
    if (!w) return;
    $('#toastRoot').replaceChildren();   // the "Logged" toast would sit on the buttons
    openSheet('Change day', '' +
      '<p class="muted" style="margin:0 2px 12px">' + esc(w.name) + ' · now on ' + esc(fmtDate(w.startedAt)) + '</p>' +
      dayPickerHTML('cdDay', dateKey(new Date(w.startedAt))) +
      '<button class="btn btn-primary" id="cdMove" style="margin-top:16px">Move it</button>' +
      '<button class="btn btn-danger" id="cdDelete" style="margin-top:10px">Remove it from history</button>',
    (body) => {
      const day = wireDayPicker(body, 'cdDay');
      $('#cdMove', body).addEventListener('click', () => {
        const key = day();
        closeSheet();
        if (key === dateKey(new Date(w.startedAt))) return;
        undoable('Moved to ' + (key === dateKey() ? 'today' : fmtShortDate(new Date(key + 'T12:00:00').getTime())), () => {
          const it = state.workouts.find((x) => x.id === id);
          if (it) moveWorkoutTo(it, key);
          state.workouts.sort((x, y) => y.startedAt - x.startedAt);
        });
      });
      $('#cdDelete', body).addEventListener('click', () => {
        closeSheet();
        undoable('Workout removed', () => { state.workouts = state.workouts.filter((x) => x.id !== id); });
      });
    });
  }

  function openAddVideo() {
    const focusSeg = HOME.FOCUS.map((f, i) => '<button data-f="' + esc(f) + '"' + (i === 0 ? ' class="is-on"' : '') + '>' + esc(f) + '</button>').join('');
    openSheet('Add a video', '' +
      '<div class="field"><label for="hvUrl">YouTube link</label>' +
        '<input id="hvUrl" type="url" inputmode="url" placeholder="https://youtu.be/…" autocomplete="off"></div>' +
      '<div class="field"><label for="hvName">Name</label><input id="hvName" type="text" placeholder="10 min abs"></div>' +
      '<div class="field"><label for="hvMin">Minutes</label><input id="hvMin" type="number" inputmode="numeric" min="1" max="180" value="10"></div>' +
      '<div class="field"><label>What it works</label><div class="hv-chips" id="hvFocus">' + focusSeg + '</div></div>' +
      '<button class="btn btn-primary" id="hvSave">Save video</button>',
    (body) => {
      let focus = HOME.FOCUS[0], by = '';
      $$('#hvFocus button', body).forEach((b) => b.addEventListener('click', () => {
        focus = b.dataset.f;
        $$('#hvFocus button', body).forEach((x) => x.classList.toggle('is-on', x === b));
      }));
      const url = $('#hvUrl', body);
      // the title and channel, asked of YouTube itself; typed in by hand if offline
      url.addEventListener('change', async () => {
        const clean = HOME.cleanUrl(url.value);
        if (!clean || !HOME.youtubeId(clean)) return;
        try {
          const r = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(clean));
          if (!r.ok) return;
          const d = await r.json();
          by = String(d.author_name || '').slice(0, 60);
          const name = $('#hvName', body);
          if (name && !name.value.trim() && d.title) name.value = String(d.title).split(/\s*(?:\/\/|\||–)\s*/)[0].slice(0, 60);
          const m = String(d.title || '').match(/(\d{1,3})\s*-?\s*min/i);
          if (m && $('#hvMin', body)) $('#hvMin', body).value = m[1];
        } catch (e) { /* offline: the name is typed */ }
      });
      $('#hvSave', body).addEventListener('click', () => {
        const clean = HOME.cleanUrl(url.value);
        if (!clean) { toast('Paste a YouTube link'); url.focus(); return; }
        const name = $('#hvName', body).value.trim() || 'Video workout';
        const min = Math.max(1, Math.min(180, Math.round(Number($('#hvMin', body).value) || 10)));
        state.settings.homeVideos = [...homeVideos(), { id: uid(), name, ...(by ? { by } : {}), url: clean, min, focus }];
        save();
        toast('Video saved');
        openHomeSheet();
      });
    });
  }

  /* -------- the follow-along player --------
     A fixed end time per phase, like the rest timer, so a glance away loses
     nothing. It draws once and then only touches the numbers. */
  let homeRun = null;
  let hrHasEntry = false;
  let hrTick = null;
  let audioCtx = null;
  function beep(freq = 880, ms = 120) {
    if (state.settings.homeSound === false) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = freq; o.type = 'sine';
      g.gain.setValueAtTime(0.0001, audioCtx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.25, audioCtx.currentTime + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + ms / 1000);
      o.connect(g); g.connect(audioCtx.destination);
      o.start(); o.stop(audioCtx.currentTime + ms / 1000 + 0.02);
    } catch (e) { /* no audio here */ }
  }

  function startHomeSession(id) {
    const s = HOME.SESSIONS.find((x) => x.id === id);
    if (!s) return;
    if (state.activeWorkout) { toast('Finish the session in progress first'); return; }
    // the sheet's history entry becomes the player's, so back still lands right
    closeSheetNow();
    if (sheetHasEntry) { sheetHasEntry = false; hrHasEntry = true; }
    else if (!hrHasEntry) { history.pushState({ t: 'home' }, ''); hrHasEntry = true; }
    const ph = HOME.phases(s);
    homeRun = { s, ph, i: 0, endAt: Date.now() + ph[0].secs * 1000, paused: null, startedAt: Date.now(), done: [], said: null };
    holdWakeLock();
    drawHomeRun();
    clearInterval(hrTick);
    hrTick = setInterval(tickHomeRun, 200);
    beep(660, 90);
  }

  function hrLeft() {
    const r = homeRun;
    return r.paused != null ? r.paused : Math.max(0, r.endAt - Date.now());
  }

  function drawHomeRun() {
    const r = homeRun;
    let el = $('#homeRun');
    if (!r) { if (el) el.remove(); return; }
    if (!el) {
      el = document.createElement('div');
      el.id = 'homeRun';
      el.className = 'hr';
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-label', 'Home workout');
      document.body.appendChild(el);
    }
    const p = r.ph[r.i];
    const info = exerciseById(p.ex);
    const guide = typeof EXERCISE_GUIDE !== 'undefined' ? EXERCISE_GUIDE[p.ex] : null;
    const total = r.s.moves.length * r.s.rounds;
    const nextWork = r.ph.slice(r.i + 1).find((x) => x.kind === 'work');
    const label = p.kind === 'prep' ? 'Get ready' : p.kind === 'rest' ? 'Rest' : 'Work';
    const nextLine = p.kind === 'work'
      ? (nextWork ? 'Next · ' + (exerciseById(nextWork.ex)?.name ?? '') : 'Last move')
      : (p.kind === 'prep' ? 'First' : 'Up next') + ' · ' + r.s.work + ' s';
    const nextHTML = '<div class="hr-next">' + esc(nextLine) + '</div>';
    const minLeft = Math.max(1, Math.round((hrLeft() / 1000 + r.ph.slice(r.i + 1).reduce((t, x) => t + x.secs, 0)) / 60));
    const move = Math.max(1, p.kind === 'rest' ? p.n + 1 : p.n || 1);
    keepHomeRun();
    el.classList.toggle('is-paused', r.paused != null);
    el.dataset.kind = p.kind;
    el.innerHTML = '' +
      '<div class="hr-top">' +
        '<button class="icon-btn" id="hrClose" aria-label="End session"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>' +
        '<div class="hr-title"><b>' + esc(r.s.name) + '</b><i>' + (r.s.rounds > 1 ? 'Round ' + p.round + ' of ' + r.s.rounds : 'Move ' + move + ' of ' + total) +
          ' · ' + minLeft + ' min left</i></div>' +
        '<button class="icon-btn" id="hrSound" aria-label="' + (state.settings.homeSound === false ? 'Sound on' : 'Sound off') + '">' +
          (state.settings.homeSound === false
            ? '<svg viewBox="0 0 24 24"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4ZM16 9.5l5 5M21 9.5l-5 5"/></svg>'
            : '<svg viewBox="0 0 24 24"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4ZM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/></svg>') + '</button>' +
      '</div>' +
      '<div class="hr-steps">' + r.ph.filter((x) => x.kind === 'work').map((x) =>
        '<i class="' + (x.n < (p.kind === 'work' ? p.n : p.n + 1) ? 'is-done' : x.n === (p.kind === 'work' ? p.n : -1) ? 'is-now' : '') + '"></i>').join('') + '</div>' +
      '<div class="hr-main">' +
        '<div class="hr-phase">' + (r.paused != null ? 'Paused' : label) + '</div>' +
        '<div class="hr-ring"><svg viewBox="0 0 200 200" aria-hidden="true">' +
          '<circle class="hr-track" cx="100" cy="100" r="88"/>' +
          '<circle class="hr-arc" id="hrArc" cx="100" cy="100" r="88" stroke-dasharray="552.92" stroke-dashoffset="0"/></svg>' +
          '<b id="hrLeft">' + Math.ceil(hrLeft() / 1000) + '</b></div>' +
        (p.kind === 'work' ? '' : nextHTML) +
        '<div class="hr-name">' + esc(info?.name ?? '') + '</div>' +
        (guide && guide.how ? '<p class="hr-how">' + esc(guide.how.join(' ')) + '</p>' : '') +
        (p.kind === 'work' ? nextHTML : '') +
      '</div>' +
      '<div class="hr-ctrls">' +
        '<button class="icon-btn hr-btn" id="hrPrev" aria-label="Previous"><svg viewBox="0 0 24 24"><path d="M6.5 6v12M18 6.5 9.5 12l8.5 5.5Z"/></svg></button>' +
        '<button class="hr-play" id="hrPause" aria-label="' + (r.paused != null ? 'Resume' : 'Pause') + '">' +
          (r.paused != null ? PLAY_ICON : '<svg viewBox="0 0 24 24"><path d="M8.5 5.5v13M15.5 5.5v13"/></svg>') + '</button>' +
        '<button class="icon-btn hr-btn" id="hrNext" aria-label="Skip"><svg viewBox="0 0 24 24"><path d="M17.5 6v12M6 6.5l8.5 5.5L6 17.5Z"/></svg></button>' +
      '</div>';
    $('#hrClose', el).addEventListener('click', () => askEndHomeRun());
    $('#hrSound', el).addEventListener('click', () => {
      state.settings.homeSound = state.settings.homeSound === false ? true : false;
      if (state.settings.homeSound) delete state.settings.homeSound;
      save(); drawHomeRun();
    });
    $('#hrPause', el).addEventListener('click', () => {
      if (r.paused != null) { r.endAt = Date.now() + r.paused; r.paused = null; }
      else { r.paused = Math.max(0, r.endAt - Date.now()); }
      haptic('tap'); drawHomeRun();
    });
    $('#hrNext', el).addEventListener('click', () => { haptic('tap'); homeStep(+1, false); });
    $('#hrPrev', el).addEventListener('click', () => {
      haptic('tap');
      // a few seconds in, back means "start this one again"
      if (r.ph[r.i].secs * 1000 - hrLeft() > 2500 || r.i === 0) {
        const full = r.ph[r.i].secs * 1000;
        if (r.paused != null) r.paused = full; else r.endAt = Date.now() + full;
        drawHomeRun();
      } else homeStep(-1, false);
    });
    tickHomeRun(true);
  }

  // move to another phase; `earned` = the work phase ran to its end
  function homeStep(dir, earned) {
    const r = homeRun;
    if (!r) return;
    const p = r.ph[r.i];
    if (dir > 0 && p.kind === 'work' && earned) r.done.push({ ex: p.ex, secs: p.secs, at: Date.now(), n: p.n });
    if (dir < 0) {
      // going back over a move takes its record off; it is done again
      const prev = r.ph[r.i - 1];
      if (prev && prev.kind === 'work') r.done = r.done.filter((d) => d.n !== prev.n);
    }
    r.i += dir;
    if (r.i >= r.ph.length) { finishHomeRun(); return; }
    r.i = Math.max(0, r.i);
    const now = Date.now();
    if (r.paused != null) r.paused = r.ph[r.i].secs * 1000;
    else r.endAt = now + r.ph[r.i].secs * 1000;
    r.said = null;
    const k = r.ph[r.i].kind;
    beep(k === 'work' ? 1046 : 587, k === 'work' ? 260 : 180);
    haptic(k === 'work' ? 'alert' : 'tap');
    drawHomeRun();
  }

  function tickHomeRun(drawOnly) {
    const r = homeRun;
    if (!r) { clearInterval(hrTick); return; }
    const left = hrLeft();
    const p = r.ph[r.i];
    const sec = Math.ceil(left / 1000);
    const lt = $('#hrLeft');
    if (lt && lt.textContent !== String(sec)) lt.textContent = sec;
    const arc = $('#hrArc');
    if (arc) arc.setAttribute('stroke-dashoffset', (552.92 * (1 - left / (p.secs * 1000))).toFixed(1));
    if (drawOnly === true || r.paused != null) return;
    // 3-2-1 before the change
    if (sec <= 3 && sec >= 1 && r.said !== sec) { r.said = sec; beep(784, 90); }
    if (left <= 0) {
      /* A phone that slept through several phases catches up in one go:
         each work phase that ran out while it slept still counts. */
      let over = Date.now() - r.endAt;
      homeStep(+1, true);
      while (homeRun && homeRun.paused == null && over > homeRun.ph[homeRun.i].secs * 1000) {
        over -= homeRun.ph[homeRun.i].secs * 1000;
        homeStep(+1, true);
      }
    }
  }

  function askEndHomeRun() {
    const r = homeRun;
    if (!r) return;
    const n = r.done.length;
    // the clock waits for the answer
    const wasRunning = r.paused == null;
    if (wasRunning) { r.paused = hrLeft(); drawHomeRun(); }
    confirmAction({
      title: 'End the session?',
      message: n ? n + (n === 1 ? ' move is' : ' moves are') + ' done and will be saved as a workout.' : 'Nothing is done yet, so nothing will be saved.',
      confirm: n ? 'End and save' : 'End',
      cancel: 'Keep going',
      danger: !n,
      onCancel: () => {
        if (sheetHasEntry) { sheetHasEntry = false; skipPop++; history.back(); }
        if (homeRun !== r || !wasRunning) return;
        r.endAt = Date.now() + r.paused; r.paused = null;
        drawHomeRun();
      },
      onConfirm: () => finishHomeRun(),
    });
  }

  function closeHomeRun() {
    clearInterval(hrTick); hrTick = null;
    homeRun = null;
    forgetHomeRun();
    drawHomeRun();
    dropWakeLock();
    if (hrHasEntry) { hrHasEntry = false; skipPop++; history.back(); }
  }

  function finishHomeRun() {
    const r = homeRun;
    if (!r) return;
    closeHomeRun();
    if (!r.done.length) { toast('Session ended — nothing to save'); return; }
    const w = homeRunRecord(r, Date.now());
    state.workouts.unshift(w);
    haptic('done');
    save(); render();
    openWorkoutSummary(w, []);
    offerUndoLog(w);
  }
  function homeRunRecord(r, finishedAt) {
    const by = new Map();
    r.done.forEach((d) => {
      if (!by.has(d.ex)) by.set(d.ex, []);
      by.get(d.ex).push({ weight: null, reps: null, secs: d.secs, done: true, at: d.at });
    });
    return {
      id: uid(), name: 'Home · ' + r.s.name, startedAt: r.startedAt, finishedAt,
      home: { kind: 'timer', session: r.s.id, focus: r.s.focus },
      exercises: [...by].map(([exerciseId, sets]) => ({ exerciseId, sets })),
    };
  }

  /* The phone may put the app down in the middle of a session. Where it stood
     is kept on this phone only (never in the synced document) and comes back
     paused; one left behind for hours is saved with the moves he did. */
  const HR_KEEP = 'bela-home-run';
  function keepHomeRun() {
    const r = homeRun;
    if (!r) return;
    try { localStorage.setItem(HR_KEEP, JSON.stringify({ id: r.s.id, i: r.i, left: hrLeft(), startedAt: r.startedAt, done: r.done, at: Date.now() })); } catch (e) { /* full: it only costs the resume */ }
  }
  function forgetHomeRun() { try { localStorage.removeItem(HR_KEEP); } catch (e) { /* none */ } }
  function resumeHomeRun() {
    let k = null;
    try { k = JSON.parse(localStorage.getItem(HR_KEEP)); } catch (e) { /* unreadable */ }
    const s = k && HOME.SESSIONS.find((x) => x.id === k.id);
    const ph = s && HOME.phases(s);
    if (!s || !ph[k.i] || !Array.isArray(k.done)) { forgetHomeRun(); return; }
    const r = { s, ph, i: k.i, endAt: 0, paused: Math.min(ph[k.i].secs * 1000, Math.max(1000, k.left || 0)), startedAt: k.startedAt, done: k.done, said: null };
    if (Date.now() - k.at > 2 * 3600e3 || state.activeWorkout) {
      forgetHomeRun();
      if (!r.done.length) return;
      const w = homeRunRecord(r, r.done[r.done.length - 1].at);
      state.workouts.unshift(w);
      state.workouts.sort((a, b) => b.startedAt - a.startedAt);
      save(); render();
      toast(w.name + ' saved with the ' + plural(r.done.length, 'move') + ' you did');
      return;
    }
    homeRun = r;
    if (!hrHasEntry) { history.pushState({ t: 'home' }, ''); hrHasEntry = true; }
    holdWakeLock();
    drawHomeRun();
    clearInterval(hrTick);
    hrTick = setInterval(tickHomeRun, 200);
  }

  /* -------- full-screen workout logger (Hevy-style) -------- */

  let wkScrollTo = null;   // index of an exercise to bring into view after a rebuild
  let flashSet = null;     // 'exIdx:setIdx' of a set just logged, so its row can light up
  let railLast = {};       // each rail segment as it was last drawn, by exercise
  let nextSetKey = null;   // 'exIdx:setIdx' of the first set not yet logged

  /* The session folded away: which one, how long, what is next, and the rest
     if one is running. The whole bar opens it. Discard is not here: it is a
     thumb's width from the tabs, and it lives at the end of the session. */
  function renderMiniBar(root, w) {
    let at = !w.editingId && typeof currentSet === 'function' ? currentSet(w) : null;
    if (!at) {
      const i = w.exercises.findIndex((ex) => ex.sets.some((s) => !s.done));
      if (i >= 0) at = { exIdx: i, setIdx: w.exercises[i].sets.findIndex((s) => !s.done) };
    }
    const all = w.exercises.reduce((n, ex) => n + ex.sets.length, 0);
    const done = loggedSets(w).length;
    const ex = at && w.exercises[at.exIdx];
    const fig = ex && !w.editingId ? setFigures(ex, at.setIdx) : '';
    const sub = w.editingId ? 'Changes not saved yet' : ex ? (exerciseById(ex.exerciseId)?.name ?? '')
      : all ? 'All sets done' : 'No exercises yet';
    const resting = !!w.rest && !w.editingId;
    // rebuilt on every render: it rises in only when it first appears
    const hadMini = !!$('.mini-bar', root);
    root.innerHTML = `
      <div class="mini-bar${hadMini ? '' : ' mini-enter'}${resting ? ' is-resting' : ''}" role="button" tabindex="0" aria-label="${w.editingId ? 'Back to editing' : 'Resume workout'}">
        <span class="mini-btn" id="miniExpand" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m5 15 7-7 7 7"/></svg></span>
        <div class="mini-info">
          <div class="mini-title"><b>${w.editingId ? 'Editing ' : ''}${esc(w.name)}</b>${w.editingId ? '' : `<span id="miniDur">${fmtElapsed(Date.now() - w.startedAt)}</span>`}</div>
          <div class="mini-sub" id="miniSub"><span>${esc(sub)}</span>${fig ? `<i>${esc(fig)}</i>` : ''}</div>
        </div>
        ${resting ? `<div class="mini-side"><b id="miniRest">${fmtClock(Math.ceil(restLeft(w) / 1000))}</b><i>rest</i></div>`
          : all && !w.editingId ? `<div class="mini-side"><b>${done}/${all}</b><i>sets</i></div>` : ''}
        ${resting ? `<i class="mini-track"><i id="miniFill" style="transform:scaleX(${Math.min(1, restLeft(w) / w.rest.total).toFixed(4)})"></i></i>` : ''}
      </div>`;
    closePad();
    ensureRestTimer();
    const expand = () => { workoutOpen = true; openWkEntry(); render(); };
    const bar = $('.mini-bar', root);
    bar.addEventListener('click', expand);
    bar.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); expand(); } });
    ensureElapsedTimer();
  }

  /* An empty workout: one thing to do. */
  const emptyWorkoutHTML = () => '<div class="wk-empty"><b>Add your first exercise</b><p>Pick one, or tick several and add them together.</p></div>';

  /* Exercises picked by hand: one of cardio, three sets of anything else, and
     the page opens on the first of them. */
  function addExercises(ids) {
    const w = state.activeWorkout;
    if (!w || !ids.length) return;
    const first = w.exercises.length;
    ids.forEach((id) => w.exercises.push(newExerciseEntry(id, isCardio(id) ? 1 : 3)));
    wkScrollTo = first;
    save(); render();
  }
  function pickExercises() {
    const w = state.activeWorkout;
    openExercisePicker((id) => addExercises([id]), { onAdd: addExercises, inSession: w ? w.exercises.map((e) => e.exerciseId) : [] });
  }

  /* ---- one exercise at a time (18.1) ----
     Only the exercise he is on is open; a finished one and one still to come
     are a line each. `openEx` is its index (-1: everything is in), and the
     object is remembered beside it so reordering, replacing or removing
     exercises does not open the wrong one. None of it is saved: after a
     reload it is worked out from the sets. Partners in a superset are open
     together. Settings → Fold exercises turns it off. */
  let openEx = -1;
  let openExRef = null;    // the exercise object openEx stood for at the last render
  let openWkId = null;     // the session it belongs to
  let openHeld = false;    // a finished exercise opened by hand stays open until he leaves it
  let foldTimer = null;
  let glide = null;        // the move between two exercises, while it runs
  let fingerDown = false;
  ['pointerdown', 'pointerup', 'pointercancel'].forEach((n) =>
    document.addEventListener(n, () => { fingerDown = n === 'pointerdown'; }, { capture: true, passive: true }));

  const foldOn = (w) => !!w && !w.editingId && state.settings.foldExercises !== false;
  const exFinished = (ex) => ex.sets.length > 0 && nextIn(ex) < 0;
  // the indexes that open together: the exercise, or its whole superset
  function openGroup(w, i) {
    const ex = w.exercises[i];
    if (!ex) return [];
    let a = i, b = i;
    if (ex.ss) {
      while (a > 0 && w.exercises[a - 1].ss === ex.ss) a--;
      while (b < w.exercises.length - 1 && w.exercises[b + 1].ss === ex.ss) b++;
    }
    return Array.from({ length: b - a + 1 }, (_, k) => a + k);
  }
  const exSettled = (w, i) => openGroup(w, i).every((k) => exFinished(w.exercises[k]));
  // the next exercise with something left in it: after this one first, then any skipped before it
  function nextUnfinished(w, from = -1) {
    const mine = openGroup(w, from), n = w.exercises.length;
    for (let k = 1; k <= n; k++) {
      const i = (from + k + n) % n;
      if (!mine.includes(i) && !exFinished(w.exercises[i])) return i;
    }
    return -1;
  }
  // where he is after a reload: the exercise he last logged in, or what comes after it
  function resumeEx(w) {
    let at = -1, best = 0;
    w.exercises.forEach((ex, i) => ex.sets.forEach((st) => { if (st.done && (st.at || 0) >= best) { best = st.at || 0; at = i; } }));
    if (at < 0) return w.exercises.length ? 0 : -1;
    return openGroup(w, at).some((k) => !exFinished(w.exercises[k])) ? at : nextUnfinished(w, at);
  }
  /* In a superset the round goes across: after a set, the partner with the
     fewest sets behind it is next. */
  function partnerAfter(w, i) {
    const left = openGroup(w, i).filter((k) => !exFinished(w.exercises[k]));
    if (!left.length) return i;
    const score = (k) => w.exercises[k].sets.filter((st) => st.done).length * 100 + ((k - i + 99) % 99 || 99);
    return left.reduce((a, b) => (score(b) < score(a) ? b : a));
  }
  // before each rebuild: which exercise is open now
  function settleOpenEx(w) {
    if (openWkId !== w.id) { openWkId = w.id; openExRef = null; openHeld = false; openEx = resumeEx(w); }
    else if (openExRef) {
      const at = w.exercises.indexOf(openExRef);
      if (at >= 0) openEx = at;                             // moved in the list
      else if (openEx >= w.exercises.length) openEx = resumeEx(w);
    }
    if (flashSet) {                                         // a set was just logged, from a row or from the dock
      const ei = Number(flashSet.split(':')[0]);
      openHeld = false;
      openEx = partnerAfter(w, ei);
    }
    if (wkScrollTo != null && w.exercises[wkScrollTo]) { openEx = wkScrollTo; openHeld = false; }   // just added
    if (openEx < 0 || !w.exercises[openEx]) openEx = resumeEx(w);
    openExRef = w.exercises[openEx] || null;
  }
  /* Open an exercise and bring it to the top. The one way to move between
     exercises: a line, the rail, the overview and the dock all come here. */
  function goToExercise(i, { glide: move = true } = {}) {
    const w = state.activeWorkout;
    if (!w || i >= w.exercises.length) return;
    clearTimeout(foldTimer);
    if (pad) closePad();
    openEx = i; openExRef = w.exercises[i] || null;
    openHeld = i >= 0 && exFinished(w.exercises[i]);
    const kb = document.activeElement && document.activeElement.closest('#workoutRoot .exl, #workoutRoot .wk-seg');
    renderWorkoutOverlay({ to: i, move });
    if (kb) $('#workoutRoot .ex-item[data-exi="' + i + '"] .ex-name')?.focus({ preventScroll: true });
  }
  /* Once the last set is in, the exercise folds and the next one opens (the
     dock keeps its question): a moment later, so the tick is seen, and never while
     a finger is on the glass or something is open on top. */
  function armFold(w) {
    clearTimeout(foldTimer);
    if (!foldOn(w) || openEx < 0 || openHeld || !exSettled(w, openEx)) return;
    const go = () => {
      if (state.activeWorkout !== w || !workoutOpen) return;
      if (fingerDown || pad || $('#sheetRoot').children.length) { foldTimer = setTimeout(go, 250); return; }
      if (openEx >= 0 && exSettled(w, openEx)) {
        const to = nextUnfinished(w, openEx);
        if (to >= 0) goToExercise(to);
        else { openEx = -1; openExRef = null; renderWorkoutOverlay({ to: -1, move: true }); }
      }
    };
    foldTimer = setTimeout(go, 520);
  }

  /* what a folded exercise says: "4 sets · 72.5 kg × 8" */
  function exSummary(ex) {
    const work = ex.sets.filter((st) => (st.type || 'N') !== 'W');
    const sets = work.length ? work : ex.sets;
    const done = sets.filter((st) => st.done);
    const count = done.length && done.length < sets.length ? done.length + ' of ' + sets.length + ' sets' : plural(sets.length, 'set');
    const prev = previousSets(ex.exerciseId);
    if (isCardio(ex.exerciseId)) {
      const st = done[done.length - 1] || sets[0], p = prev[0] || {};
      const say = !st ? '' : st.done ? cardioText(st)
        : cardioText({ reps: st.reps ?? st.target ?? p.reps, kmh: st.kmh ?? st.targetKmh ?? p.kmh });
      return (sets.length > 1 ? [count, say] : [say || count]).filter(Boolean).join(' · ');
    }
    if (done.length) {
      const b = done.reduce((x, st) => (setMass(st) > setMass(x) ? st : x));
      if (!b.reps && b.secs) return count + ' · ' + b.secs + ' s';
      return count + (b.weight ? ' · ' + fmtNum(toExUnit(b.weight, ex)) + ' ' + exUnit(ex) + ' × ' + b.reps : b.reps ? ' · ' + plural(b.reps, 'rep') : '');
    }
    const st = sets[0];
    if (!st) return count;
    if (isTimed(ex)) { const v = setFigures(ex, ex.sets.indexOf(st)); return count + (v ? ' · ' + v : ''); }
    const p = prevSetFor(ex, ex.sets.indexOf(st), prev) || prev[prev.length - 1];
    const kg = st.weight ?? st.targetW ?? p?.weight;
    const reps = st.reps ?? (st.target && st.targetMax ? st.target + '–' + st.targetMax : st.targetR ?? st.target ?? p?.reps ?? ex.targetReps);
    return count + (kg && reps && showsWeight(ex) ? ' · ' + fmtNum(toExUnit(kg, ex)) + ' ' + exUnit(ex) + ' × ' + reps : reps ? ' · ' + reps + ' reps' : '');
  }
  // the small round state mark: empty, part of a ring, or the green tick
  function exMark(ex) {
    const n = ex.sets.length, d = ex.sets.filter((st) => st.done).length;
    if (exFinished(ex)) return '<span class="exl-mark is-done" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5.5 12.6 10 17 18.5 7.6"/></svg></span>';
    return '<span class="exl-mark" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9.5"/>' +
      (d ? '<circle class="exl-part" cx="12" cy="12" r="9.5" pathLength="100" stroke-dasharray="' + Math.round(100 * d / n) + ' 100"/>' : '') + '</svg></span>';
  }
  const EX_CHEV = '<svg class="exl-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>';
  /* A folded exercise: the whole line opens it. `state`: 'done' | 'part' | 'next' */
  function renderExerciseLine(ex, exIdx, is, ss = '') {
    const pr = ex.sets.some((st) => st.pr);
    return `
      <button class="exl is-${is}${ss}" data-line="${exIdx}" aria-expanded="false">
        ${exMark(ex)}
        <span class="exl-text"><b>${esc(exerciseById(ex.exerciseId)?.name ?? 'Unknown exercise')}</b><i>${esc(exSummary(ex))}</i></span>
        ${pr ? prIcon('pr-mark exl-pr') : ''}${EX_CHEV}
      </button>`;
  }

  /* The rail under the header: a segment per exercise, as wide as its sets,
     filling as they are logged. A tap goes there. */
  function railHTML(w, done, all) {
    if (!w.exercises.length) return '<div class="wk-rail-gap"></div>';
    const here = w.editingId ? [] : openGroup(w, openEx);
    return `<div class="wk-rail${all && done >= all ? ' is-done' : ''}">
          <div class="wk-progress" role="progressbar" aria-label="Sets done" aria-valuemin="0" aria-valuemax="${all}" aria-valuenow="${done}"></div>
          ${w.exercises.map((ex, i) => {
            const d = ex.sets.filter((st) => st.done).length, n = ex.sets.length;
            const joined = ex.ss && w.exercises[i + 1]?.ss === ex.ss;
            return `<button class="wk-seg${here.includes(i) ? ' is-here' : ''}${joined ? ' is-joined' : ''}" data-seg="${i}" style="flex-grow:${Math.max(1, n)}"
              aria-label="${esc(exerciseById(ex.exerciseId)?.name ?? 'Exercise')}, ${d} of ${n} sets"${here.includes(i) ? ' aria-current="true"' : ''}><span><i style="width:${n ? Math.round(1000 * d / n) / 10 : 0}%"></i></span></button>`;
          }).join('')}
        </div>`;
  }
  // each segment grows from where it stood before this rebuild
  function animateRail(root, w) {
    const last = railLast, moves = [];
    railLast = { id: w.id, at: new Map() };
    $$('.wk-seg', root).forEach((b) => {
      const ex = w.exercises[Number(b.dataset.seg)], i = $('i', b), to = i.style.width;
      const from = last.id === w.id && last.at.get(ex);
      railLast.at.set(ex, to);
      if (from && from !== to && !reducedMotion()) { i.style.transition = 'none'; i.style.width = from; moves.push([i, to]); }
    });
    if (!moves.length) return;
    void root.offsetWidth;
    moves.forEach(([i, to]) => { i.style.transition = ''; i.style.width = to; });
  }

  /* The line under the title. The clock keeps its own element: it ticks
     without a rebuild. */
  function wkLineHTML(w, done, all) {
    const time = `<b id="wkDur">${w.editingId ? fmtDuration((w.finishedAt || w.startedAt) - w.startedAt) : fmtElapsed(Date.now() - w.startedAt)}</b>`;
    const bits = [time];
    if (w.editingId) bits.push(plural(done, 'set'));
    else if (all) {
      bits.push(done >= all ? 'all ' + plural(all, 'set') + ' done' : done + ' of ' + plural(all, 'set'));
      if (done < all) bits.push('~' + estimateMin(w.exercises, true) + ' min left');
    }
    return `<button class="wk-line" id="wkOverview" aria-label="Session overview"${all ? '' : ' disabled'}>
          <span>${bits.join('<i> · </i>')}</span>${all ? EX_CHEV : ''}</button>`;
  }

  /* The session at a glance, from the line under the title */
  function openSessionOverview() {
    const w = state.activeWorkout;
    if (!w) return;
    const done = loggedSets(w).length, all = w.exercises.reduce((n, ex) => n + ex.sets.length, 0);
    const load = muscleLoad([w]);
    const worked = Object.keys(MUSCLE_NAMES).filter((m) => load[m] >= 1).sort((a, b) => load[b] - load[a]).slice(0, 6);
    openSheet('Session', `
      <div class="wko-figs">
        <div><b>${Math.round(workoutVolume(w)).toLocaleString()}</b><span>${esc(unit())} lifted</span></div>
        <div><b>${done}<i> / ${all}</i></b><span>sets</span></div>
        <div><b>${w.editingId ? fmtDuration((w.finishedAt || w.startedAt) - w.startedAt) : done >= all ? 'Done' : '~' + estimateMin(w.exercises, true)}</b><span>${w.editingId ? 'long' : done >= all ? 'every set is in' : 'min left'}</span></div>
      </div>
      <div class="wko-list">
        ${w.exercises.map((ex, i) => renderExerciseLine(ex, i, exFinished(ex) ? 'done' : 'next', ssPos(w.exercises, i) + (!w.editingId && openGroup(w, openEx).includes(i) ? ' is-here' : ''))).join('')}
      </div>
      ${worked.length ? `<h4 class="wko-head">Sets per muscle</h4>
      <div class="wko-muscles">${worked.map((m) => `<span>${esc(MUSCLE_NAMES[m])}<b>${fmtNum(Math.round(load[m] * 2) / 2)}</b></span>`).join('')}</div>` : ''}`,
    (body) => {
      $$('[data-line]', body).forEach((b) => b.addEventListener('click', () => {
        const i = Number(b.dataset.line);
        haptic('tap');
        closeSheet(); goToExercise(i);
      }));
    });
  }

  /* ---- the move from one exercise to the next ----
     The page is rebuilt with the new exercise already in its place, then
     everything is drawn from where it stood a moment ago and let go: only
     transform, opacity and a clip move, so nothing re-lays out on the way.
     A rebuild in the middle (a rest starting) picks it up where it was. */
  const GLIDE_MS = 400;
  function glideFrom(root) {
    const at = new Map();
    $$('.ex-item', root).forEach((el) => {
      const r = el.getBoundingClientRect();
      at.set(Number(el.dataset.exi), { top: r.top, h: r.height, open: !!$('.ex-block', el), el });
    });
    return at;
  }
  function playGlide(root) {
    if (!glide) return;
    const t = performance.now() - glide.start;
    if (t >= GLIDE_MS || reducedMotion()) { glide = null; return; }
    const opt = { duration: GLIDE_MS, easing: 'cubic-bezier(0.2, 0, 0, 1)', fill: 'backwards' };
    const run = (el, frames, o = opt) => { const a = el.animate(frames, o); a.currentTime = t; };
    const tail = $$('.wk-body > :not(.ex-item)', root);
    let shift = 0;
    $$('.ex-item', root).forEach((el) => {
      const was = glide.from.get(Number(el.dataset.exi));
      if (!was) return;
      const r = el.getBoundingClientRect(), dy = was.top - r.top, open = !!$('.ex-block', el);
      shift = was.top + was.h - (r.top + r.height);
      if (Math.abs(dy) > 0.5) run(el, [{ transform: 'translateY(' + dy + 'px)' }, { transform: 'none' }]);
      if (open && !was.open) {
        const card = el.firstElementChild;
        run(card, [{ clipPath: 'inset(0 0 ' + Math.max(0, r.height - was.h) + 'px 0 round 22px)', opacity: 0.2 },
          { opacity: 1, offset: 0.55 }, { clipPath: 'inset(0 0 0 0 round 22px)', opacity: 1 }]);
      } else if (!open && was.open) {
        // the card that closes: a copy of it fades as its line takes over
        const ghost = was.el.firstElementChild.cloneNode(true);
        ghost.classList.remove('ex-block'); ghost.classList.add('ex-ghost');
        ghost.inert = true; ghost.setAttribute('aria-hidden', 'true');
        ghost.removeAttribute('data-ex');
        [ghost, ...$$('[id],[data-set],[data-rir-for]', ghost)].forEach((x) => { x.removeAttribute('id'); x.removeAttribute('data-set'); x.removeAttribute('data-rir-for'); });
        $$('.set-done, .set-input, .rir-btn, .feel-btn', ghost).forEach((x) => x.setAttribute('disabled', ''));
        ghost.style.height = was.h + 'px';
        el.appendChild(ghost);
        const a = ghost.animate([{ opacity: 1, clipPath: 'inset(0 0 0 0 round 22px)' },
          { opacity: 0, clipPath: 'inset(0 0 ' + Math.max(0, was.h - r.height) + 'px 0 round 22px)' }], { ...opt, duration: 200, fill: 'both' });
        a.currentTime = Math.min(t, 200);
        a.onfinish = () => ghost.remove();
        if (el.firstElementChild) run(el.firstElementChild, [{ opacity: 0 }, { opacity: 0, offset: 0.35 }, { opacity: 1 }]);
      }
    });
    if (Math.abs(shift) > 0.5) tail.forEach((el) => run(el, [{ transform: 'translateY(' + shift + 'px)' }, { transform: 'none' }]));
  }

  /* `jump` comes from goToExercise: { to, move }. Every other rebuild keeps
     the list exactly where it was. */
  function renderWorkoutOverlay(jump = null) {
    const root = $('#workoutRoot');
    const w = state.activeWorkout;
    document.body.classList.toggle('has-mini', !!w && !workoutOpen);
    document.body.classList.toggle('wk-open', !!w && workoutOpen);
    syncWorkoutNote();
    // every tick, every added set rebuilds this overlay — remember where the
    // list was so logging a set does not throw you back to the first exercise
    const openBody = $('.wk-body', root);
    const keptScroll = openBody ? openBody.scrollTop : null;
    // the overlay is rebuilt on every tick, so its entrance must only play the
    // first time — replaying it on each logged set is what made the screen jump
    const wasShowing = !!openBody;
    syncWakeLock();
    if (!w) { root.innerHTML = ''; openWkId = openExRef = null; openEx = -1; dockRestOver = false; dockRecord = null; clearTimeout(foldTimer); ensureRestTimer(); closePad(); return; }
    if (!workoutOpen) {
      clearTimeout(foldTimer);
      renderMiniBar(root, w);
      return;
    }
    const done = loggedSets(w);
    const fold = foldOn(w);
    const wasOpen = $$('.ex-item > .ex-block', root).map((el) => Number(el.parentNode.dataset.exi));
    const added = wkScrollTo != null, logged = !!flashSet;
    settleOpenEx(w);
    const group = openGroup(w, openEx);
    // opening another exercise is one move, whoever asked for it
    if (fold && wasShowing && !jump && String(wasOpen) !== String(group)) jump = { to: added ? wkScrollTo : openEx, move: true };
    if (jump) glide = fold && wasShowing && jump.move && !reducedMotion() ? { from: glideFrom(root), start: performance.now() } : null;
    // the set you are on, marked so the eye lands there without hunting
    const onSet = currentSet(w);
    nextSetKey = onSet ? onSet.exIdx + ':' + onSet.setIdx : null;
    // how much of the session is behind you: done sets over every set laid out
    const allSets = w.exercises.reduce((n, ex) => n + ex.sets.length, 0);
    const drawEx = (ex, i) => {
      const ss = ssPos(w.exercises, i), open = !fold || group.includes(i);
      return `<div class="ex-item${open ? ' is-open' : ''}" data-exi="${i}">${open ? renderExerciseBlock(ex, i, ss)
        : renderExerciseLine(ex, i, exFinished(ex) ? 'done' : ex.sets.some((st) => st.done) ? 'part' : 'next', ss)}</div>`;
    };
    root.innerHTML = `
      <div class="wk-overlay${wasShowing ? '' : ' wk-enter'}${fold ? ' is-folding' : ''}">
        <div class="wk-bar">
          <button class="icon-btn" id="wkMin" aria-label="Minimize workout">
            <svg viewBox="0 0 24 24"><path d="m5 9 7 7 7-7"/></svg>
          </button>
          <b class="wk-title${w.name.length > 12 || w.editingId ? ' is-long' : ''}">${w.editingId ? 'Editing · ' : ''}${esc(w.name)}</b>
          ${w.editingId || !allSets || done.length >= allSets ? '' : `<button class="icon-btn wk-short-btn" id="wkShort" aria-label="Short on time — about ${estimateMin(w.exercises, true)} min left">
            <svg viewBox="0 0 24 24"><path d="M13 3.5 5.5 13.5H12l-1 7 7.5-10H12Z"/></svg>
          </button>`}
          ${w.editingId ? '' : `<button class="icon-btn wk-timer-btn${w.rest ? ' is-on' : ''}" id="wkTimer" aria-label="Rest timer">
            <svg viewBox="0 0 24 24"><circle cx="12" cy="13.5" r="7.5"/><path d="M12 9.5v4l2.6 1.6M9.5 3h5"/></svg>
          </button>`}
          <button class="chip-btn ${w.editingId ? 'chip-strong' : ''}" id="wkFinishTop">${w.editingId ? 'Save' : 'Finish'}</button>
        </div>
        ${wkLineHTML(w, done.length, allSets)}
        ${railHTML(w, done.length, allSets)}
        <div class="wk-body">
          ${w.exercises.map(drawEx).join('')}
          ${w.exercises.length ? '' : emptyWorkoutHTML()}
          <button class="btn ${w.exercises.length ? 'btn-quiet' : 'btn-primary'} wk-add-ex" id="addExercise">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5.5v13M5.5 12h13"/></svg>Add exercise</button>
          <button class="btn wk-discard" id="cancelWorkout">${w.editingId ? 'Discard changes' : 'Discard workout'}</button>
        </div>
        ${dockHTML(w)}
      </div>`;

    ensureElapsedTimer();

    animateRail(root, w);
    ensureRestTimer();
    wireDock(root);
    $('#wkTimer', root)?.addEventListener('click', openTimerSheet);
    $('#wkShort', root)?.addEventListener('click', openShortOnTime);
    wirePad(root);
    $('#wkOverview', root)?.addEventListener('click', openSessionOverview);
    const open = (b, i) => b.addEventListener('click', () => { haptic('tap'); goToExercise(i); });
    $$('.exl', root).forEach((b) => open(b, Number(b.dataset.line)));
    $$('.wk-seg', root).forEach((b) => open(b, Number(b.dataset.seg)));

    const wkBody = $('.wk-body', root);
    if (keptScroll != null && wkBody) wkBody.scrollTop = keptScroll;
    if (flashSet) {
      // the row is rebuilt by the time we get here, so the class goes on the
      // fresh one; it only drives a one-shot animation
      const [ei, si] = flashSet.split(':');
      const row = $('.ex-block[data-ex="' + ei + '"] .set-row[data-set="' + si + '"]', root);
      if (row) row.classList.add('just-logged');
      flashSet = null;
    }
    // a move, a new exercise, or coming back to the session: bring it to the top
    const bring = jump ? jump.to : wkScrollTo != null ? wkScrollTo : !wasShowing && fold && openEx > 0 ? group[0] : null;
    if (bring != null && wkBody) {
      const item = $('.ex-item[data-exi="' + (openGroup(w, bring)[0] ?? bring) + '"]', root);
      const top = item ? Math.max(0, item.offsetTop - wkBody.offsetTop - 12) : 0;
      if (!fold && jump && jump.move && !reducedMotion()) wkBody.scrollTo({ top, behavior: 'smooth' });
      else wkBody.scrollTop = top;
    }
    if ((bring != null || logged) && fold && nextSetKey && wkBody) {
      // the next set stays in sight: only when it is not
      const [ei, si] = nextSetKey.split(':');
      const row = $('.ex-block[data-ex="' + ei + '"] .set-row[data-set="' + si + '"]', root);
      const cell = row && $('.set-done', row).getBoundingClientRect(), box = wkBody.getBoundingClientRect();
      const floor = box.bottom - parseFloat(getComputedStyle(wkBody).paddingBottom || 0);
      const by = !cell ? 0 : cell.bottom + 12 > floor ? cell.bottom + 12 - floor : cell.top - 12 < box.top ? cell.top - 12 - box.top : 0;
      if (by) wkBody.scrollBy({ top: by, behavior: bring != null || reducedMotion() ? 'auto' : 'smooth' });
    }
    wkScrollTo = null;
    playGlide(root);
    armFold(w);

    $('#wkMin', root).addEventListener('click', () => { $('#toastRoot').replaceChildren(); workoutOpen = false; closeWkEntry(); render(); });
    $('#wkFinishTop', root).addEventListener('click', finishWorkout);
    $('#addExercise', root).addEventListener('click', () => pickExercises());
    $('#cancelWorkout', root).addEventListener('click', () => confirmDiscard(true));

    $$('.ex-block', root).forEach((block) => {
      const exIdx = Number(block.dataset.ex);
      const ex = w.exercises[exIdx];
      const cardio = isCardio(ex.exerciseId);
      const prev = previousSets(ex.exerciseId);

      $('.ex-name', block).addEventListener('click', () => openExerciseDetail(ex.exerciseId));
      $('.ex-menu', block).addEventListener('click', () => openExerciseMenu(exIdx));
      $('.ex-note-line', block).addEventListener('click', () => openNoteSheet(ex));
      $('.ex-rest-line', block)?.addEventListener('click', () => openRestPicker(ex));
      $('.ex-plates', block)?.addEventListener('click', () => {
        // what is about to go on the bar
        const st = ex.sets.find((x) => !x.done) || ex.sets[ex.sets.length - 1];
        openPlateCalc(st?.weight ?? st?.targetW ?? [...ex.sets].reverse().find((x) => x.weight)?.weight);
      });
      const hintBtn = $('.ex-hint', block);
      if (hintBtn) hintBtn.addEventListener('click', () => {
        // the coach's numbers are in the boxes already, so its line answers "why?"
        if (hintBtn.classList.contains('ex-coach')) {
          const why = $('.ec-why', hintBtn);
          why.hidden = !why.hidden;
          whyOpen = why.hidden ? null : exIdx + ':' + ex.exerciseId;
          hintBtn.setAttribute('aria-expanded', String(!why.hidden));
          return;
        }
        const h = overloadHint(ex);
        if (!h) return;
        let filled = 0;
        ex.sets.forEach((st) => {
          if (st.done || (st.type || 'N') === 'W') return;
          if (h.weight != null) st.weight = h.weight;
          st.reps = h.reps; filled++;
        });
        if (!filled) { toast('Every set is already logged'); return; }
        save(); render();
        toast('Filled in ' + (h.weight != null ? fmtNum(toExUnit(h.weight, ex)) + ' ' + exUnit(ex) + ' × ' : '') + h.reps);
      });
      $('.add-set', block).addEventListener('click', () => {
        ex.sets.push({ weight: null, reps: null, done: false });
        save(); render();
      });
      $$('.set-row', block).forEach((row) => {
        const setIdx = Number(row.dataset.set);
        const set = ex.sets[setIdx];
        $('.set-num', row).addEventListener('click', () => openSetSheet(ex, setIdx));
        /* Hevy: tap last time's numbers to take them — the faint figures in
           the boxes become the real ones without typing */
        $('.set-prev.can-copy', row)?.addEventListener('click', () => {
          const p = prevSetFor(ex, setIdx, prev);
          if (!p || set.done) return;
          if (p.weight != null && showsWeight(ex)) set.weight = p.weight;
          if (isTimed(ex)) { if (heldSecs(p)) set.secs = heldSecs(p); } else if (p.reps != null) set.reps = p.reps;
          haptic('tap');
          save(); render();
        });
        // swipe a set away, with the same undo as everything else
        swipeToDelete(row, () => {
          if (ex.sets.length <= 1) { toast('An exercise needs at least one set'); render(); return; }
          undoableInWorkout('Set removed', () => { ex.sets.splice(setIdx, 1); });
        });
        const rpeBtn = $('.set-rpe', row);
        if (rpeBtn) rpeBtn.addEventListener('click', () => openRpeSheet(set));
        /* On a machine you set two of the three and the third follows: give it
           a time and a speed and the distance appears, give it a time and a
           distance and the speed does. A number you typed is never rewritten;
           one the app worked out keeps up while you are still typing (it used
           to stop at the first digit: "8.5" left the distance for 8). */
        const fillCardio = (typed) => {
          if (!cardio) return;
          const auto = cardioAuto.get(set) || null;
          const put = (field, cls, v) => {
            if (v) set[field] = v; else delete set[field];
            const b = $(cls, row); if (b) b.value = v ?? '';
            cardioAuto.set(set, field);
          };
          if (typed === auto) { cardioAuto.delete(set); if (set[typed] != null) return; }
          if (typed !== 'weight' && (set.weight == null || auto === 'weight') && (auto === 'weight' || (set.reps && set.kmh))) put('weight', '.in-weight', cardioDistance(set.reps, set.kmh));
          else if (typed !== 'kmh' && (set.kmh == null || auto === 'kmh') && (auto === 'kmh' || (set.reps && set.weight))) put('kmh', '.in-kmh', cardioSpeed(set.reps, set.weight));
        };
        $('.in-weight', row)?.addEventListener('input', (e) => {
          set.weight = e.target.value === '' ? null
            : (cardio ? Number(e.target.value) : fromExUnit(e.target.value, ex));
          fillCardio('weight');
          save();
        });
        $('.in-secs', row)?.addEventListener('input', (e) => {
          set.secs = e.target.value === '' ? null : Number(e.target.value);
          if (set.secs == null) delete set.secs;
          save();
        });
        $('.in-reps', row)?.addEventListener('input', (e) => {
          set.reps = e.target.value === '' ? null : Number(e.target.value);
          fillCardio('reps');
          save();
        });
        $('.in-kmh', row)?.addEventListener('input', (e) => {
          set.kmh = e.target.value === '' ? null : Number(e.target.value);
          fillCardio('kmh');
          save();
        });
        $('.in-incl', row)?.addEventListener('input', (e) => {
          set.incl = e.target.value === '' ? null : Number(e.target.value);
          save();
        });
        $('.set-done', row).addEventListener('click', () => {
          if (!set.done) logSetAt(exIdx, setIdx);
          else if (!(Date.now() - set.at < 350)) unlogSetAt(exIdx, setIdx);      // a double tap logs it, no more
        });
      });
    });
  }

  /* -------- exercise options menu (Hevy-style) -------- */

  const cardioAuto = new WeakMap();   // cardio set → the figure the app worked out, not him

  const SET_TYPES = [
    ['N', 'Normal set', 'Counts toward your working sets and records'],
    ['W', 'Warm-up', 'Ignored in volume, records and set numbering'],
    ['D', 'Drop set', 'A lighter drop straight after a working set'],
    ['F', 'To failure', 'Taken to failure — kept out of PR detection'],
  ];

  /* Used by the logger and by the routine builder, which holds the same kind
     of rows — `after` is where each one goes once the choice is made. */
  const TICK = '<svg class="wks-tick" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.6 10 17.6 19 6.8"/></svg>';
  function openSetSheet(ex, setIdx, after) {
    const done = after || (() => { save(); render(); });
    const set = ex.sets[setIdx];
    const cur = set.type || 'N';
    wkSheet(setWord(numbersFor(ex)[setIdx]), exName(ex), '' +
      '<div class="wks-list">' + SET_TYPES.map(([code, name, note]) =>
        '<button class="wks-row' + (cur === code ? ' is-on' : '') + '" data-type="' + code + '" aria-pressed="' + (cur === code) + '">' +
          '<span class="set-tag t-' + code.toLowerCase() + '">' + code + '</span>' +
          '<span class="wks-text"><b>' + name + '</b><i>' + note + '</i></span>' + (cur === code ? TICK : '') +
        '</button>').join('') + '</div>' +
      '<button class="btn wks-bad" id="setDel"' + (ex.sets.length <= 1 ? ' disabled' : '') + '>Remove this set</button>',
    (body) => {
      body.addEventListener('click', (e) => {
        const item = e.target.closest('[data-type]');
        if (!item) return;
        if (item.dataset.type === 'N') delete set.type; else set.type = item.dataset.type;
        haptic('tap');
        closeSheet(); done();
      });
      $('#setDel', body).addEventListener('click', () => {
        if (ex.sets.length <= 1) return;
        closeSheet();
        // the routine builder works on a draft and has no undo; the logger does
        if (after) { ex.sets.splice(setIdx, 1); done(); } else undoableInWorkout('Set removed', () => { ex.sets.splice(setIdx, 1); });
      });
    });
  }

  /* RPE: how hard the set was, 6 (easy) to 10 (nothing left) */
  function openRpeSheet(set) {
    const opts = [6, 7, 7.5, 8, 8.5, 9, 9.5, 10];
    const notes = { 10: 'Nothing left', 9.5: 'Maybe 1 left', 9: '1 rep left', 8.5: '1–2 reps left', 8: '2 reps left', 7.5: '2–3 reps left', 7: '3 reps left', 6: '4+ reps left' };
    const ex = state.activeWorkout?.exercises.find((x) => x.sets.includes(set));
    wkSheet('How hard was it?', ex ? setWord(numbersFor(ex)[ex.sets.indexOf(set)]) + ' · ' + exName(ex) : 'RPE', '' +
      '<div class="wks-grid is-two">' + opts.map((v) => '<button class="wks-cell' + (set.rpe === v ? ' is-on' : '') + '" data-rpe="' + v + '" aria-pressed="' + (set.rpe === v) + '">' +
        '<b>' + fmtNum(v) + '</b><i>' + notes[v] + '</i></button>').join('') + '</div>' +
      (set.rpe ? '<button class="btn wks-plain" id="rpeClear">Clear</button>' : ''),
    (body) => {
      body.addEventListener('click', (e) => {
        const item = e.target.closest('[data-rpe]');
        if (!item) return;
        set.rpe = Number(item.dataset.rpe);
        haptic('tap');
        save(); closeSheet(); render();
      });
      const clr = $('#rpeClear', body);
      if (clr) clr.addEventListener('click', () => { delete set.rpe; save(); closeSheet(); render(); });
    });
  }

  /* Line icons for the exercise menu — drawn, like everything else, rather
     than a row of mismatched emoji. */
  const mi = (d) => '<svg class="mi-ico" viewBox="0 0 24 24" aria-hidden="true">' + d + '</svg>';
  const MI = {
    check: mi('<path d="M4.5 12.5 9.5 17.5 19.5 6.5"/>'),
    reorder: mi('<path d="M8 4v16M4.5 7.5 8 4l3.5 3.5M16 20V4M12.5 16.5 16 20l3.5-3.5"/>'),
    rest: mi('<circle cx="12" cy="13.5" r="7.5"/><path d="M12 9.5v4l2.6 1.6M9.5 3h5"/>'),
    up: mi('<path d="M12 19V5M6 11l6-6 6 6"/>'),
    down: mi('<path d="M12 5v14M6 13l6 6 6-6"/>'),
    note: mi('<path d="M14.5 4.5h-8a1.5 1.5 0 0 0-1.5 1.5v12a1.5 1.5 0 0 0 1.5 1.5h11a1.5 1.5 0 0 0 1.5-1.5v-8"/><path d="m17.5 3.5 3 3-7.5 7.5H10v-3Z"/>'),
    weight: mi('<path d="M6.5 7.5v9M3.5 9.5v5M17.5 7.5v9M20.5 9.5v5M6.5 12h11"/>'),
    unit: mi('<path d="M12 4v16M5 20h14M6 8h12M6 8l-3 6a3 3 0 0 0 6 0ZM18 8l-3 6a3 3 0 0 0 6 0Z"/>'),
    link: mi('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>'),
    rpe: mi('<path d="M4 20V14M9.3 20V9.5M14.6 20v-7M20 20V4"/>'),
    swap: mi('<path d="M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4"/>'),
    warm: mi('<path d="M12 21c-3.6 0-6-2.4-6-5.6 0-3.9 3.7-5.2 4-9.4 2.5 1.7 3.4 4 3.2 6.2 1-.6 1.6-1.6 1.8-2.8 1.7 1.5 3 3.6 3 6 0 3.2-2.4 5.6-6 5.6Z"/>'),
    chart: mi('<path d="M4 4v16h16"/><path d="m7.5 14.5 3.5-4 3 3 5-6"/>'),
    range: mi('<path d="M3.5 12h17M7 8.5 3.5 12 7 15.5M17 8.5l3.5 3.5-3.5 3.5"/>'),
    check: mi('<path d="M4 12.5 8 16.5 15.5 8M12.5 16l.8.8L21 8.5"/>'),
    edit: mi('<path d="m15.5 4.5 4 4L9 19H5v-4Z"/>'),
    plus: mi('<path d="M12 5.5v13M5.5 12h13"/>'),
    right: mi('<path d="M5 12h14M13 6l6 6-6 6"/>'),
    star: mi('<path d="m12 3.8 2.5 5.2 5.6.7-4.1 3.9 1 5.6-5-2.7-5 2.7 1-5.6-4.1-3.9 5.6-.7Z"/>'),
    copy: mi('<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5"/>'),
    bin: mi('<path d="M4 7h16M9.5 7V5a1.5 1.5 0 0 1 1.5-1.5h2A1.5 1.5 0 0 1 14.5 5v2M6 7l1 13a1.5 1.5 0 0 0 1.5 1.4h7A1.5 1.5 0 0 0 17 20l1-13"/>'),
  };

  /* The rep range an exercise works in, kept against the exercise so every
     routine that has it uses the same one. Changing it re-plans the sets
     not yet logged. */
  function openRangePicker(ex) {
    const own = exPref(ex.exerciseId).range;
    const def = defaultRange(ex.exerciseId);
    const cur = repRange(ex);
    const planned = ex.sets.some((st) => (st.type || 'N') !== 'W' && st.target);
    wkSheet('Rep range', exName(ex), '' +
      '<p class="portion-per">The coach adds weight once every working set reaches the top of the range, then starts again at the bottom.' +
      (planned ? ' This routine sets its own reps, which win while you follow it.' : '') + '</p>' +
      '<div class="range-grid">' + RANGE_CHOICES.map((r) => '<button class="chip-btn range-pick' +
        (cur[0] === r[0] && cur[1] === r[1] ? ' on' : '') + '" data-r="' + r.join('-') + '">' + fmtRange(r) + '</button>').join('') + '</div>' +
      '<button class="btn wks-plain" id="rangeDefault"' + (own ? '' : ' disabled') + '>Back to the default (' + fmtRange(def) + ')</button>',
    (body) => {
      const done = (range) => {
        setExPref(ex.exerciseId, { range });
        if (state.activeWorkout && !state.activeWorkout.editingId && autoProgress() && !ex.deload) applyCoach(ex);
        save(); closeSheet(); render();
        haptic('tick');
      };
      $$('.range-pick', body).forEach((b) => b.addEventListener('click', () => done(b.dataset.r.split('-').map(Number))));
      $('#rangeDefault', body).addEventListener('click', () => done(null));
    });
  }

  function openExerciseMenu(exIdx) {
    const w = state.activeWorkout;
    const ex = w.exercises[exIdx];
    const info = exerciseById(ex.exerciseId);
    const cardioEx = isCardio(ex.exerciseId);
    const rpeHere = exPref(ex.exerciseId).rpe !== undefined ? !!exPref(ex.exerciseId).rpe : (ex.sets.some((st) => st.rpe) || state.settings.trackRpe === true);
    const loads = showsWeight(ex) && !cardioEx;
    const live = !w.editingId;
    const row = (act, ico, text, val = '') => '<button class="menu-item' + (act === 'remove' ? ' danger' : '') + '" data-act="' + act + '">' + ico + '<span>' + text + '</span>' + (val ? ' <i>' + esc(val) + '</i>' : '') + '</button>';
    const tile = (act, ico, text) => '<button class="menu-item is-tile" data-act="' + act + '">' + ico + '<span>' + text + '</span></button>';
    const nDone = ex.sets.filter((st) => st.done).length;
    // "Log the remaining sets" is the dock's action: it shows once logRemainingSets(exIdx) exists
    const canFill = live && nDone < ex.sets.length && typeof logRemainingSets === 'function';
    wkSheet(info?.name ?? 'Exercise', nDone + ' of ' + ex.sets.length + ' sets done', `
      <div class="wks-tiles">
        ${tile('note', MI.note, ex.note ? 'Edit note' : 'Add note')}
        ${tile('rest', MI.rest, restFor(ex) ? 'Rest ' + esc(fmtRest(restFor(ex))) : 'Rest timer')}
        ${loads ? tile('plates', MI.weight, 'Plates') : ''}
        ${tile('detail', MI.chart, 'History')}
      </div>
      <div class="menu-list">
        ${canFill ? row('logrest', MI.check, 'Log the remaining sets', String(ex.sets.length - nDone)) : ''}
        ${loads ? row('warmup', MI.warm, 'Add warm-up sets') : ''}
        ${ex.ss ? row('ssbreak', MI.link, 'Remove from superset') : exIdx < w.exercises.length - 1 ? row('ss', MI.link, 'Superset with ' + esc(exName(w.exercises[exIdx + 1]))) : ''}
        ${row('replace', MI.swap, 'Replace exercise')}
        ${w.exercises.length > 1 ? row('reorder', MI.reorder, 'Reorder exercises') : ''}
      </div>
      ${cardioEx && !isBodyweight(ex.exerciseId) ? '' : `<div class="menu-list">
        ${!cardioEx ? row('range', MI.range, 'Rep range', fmtRange(repRange(ex))) : ''}
        ${!cardioEx ? row('rpe', MI.rpe, rpeHere ? 'Hide the RPE column here' : 'Track RPE here') : ''}
        ${isBodyweight(ex.exerciseId) ? row('wt', MI.weight, showsWeight(ex) ? 'No added weight' : 'I add weight to this') : ''}
        ${loads ? row('unit', MI.unit, exUnit(ex) === unit() ? 'This machine is in ' + OTHER_UNIT() : 'Back to ' + unit()) : ''}
      </div>`}
      <div class="menu-list">${row('remove', MI.bin, 'Remove from workout')}</div>
    `, (body) => {
      body.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-act]');
        if (!b || b.disabled) return;
        const act = b.dataset.act;
        if (act === 'logrest') {
          closeSheet();
          logRemainingSets(exIdx);
        } else if (act === 'remove') {
          closeSheet();
          undoableInWorkout(exName(ex) + ' removed', () => {
            w.exercises.splice(exIdx, 1);
            if (ex.ss) { const mates = w.exercises.filter((x) => x.ss === ex.ss); if (mates.length === 1) delete mates[0].ss; }
          });
        } else if (act === 'ss') {
          const next = w.exercises[exIdx + 1];
          const group = next.ss ?? (Math.max(0, ...w.exercises.map((x) => x.ss || 0)) + 1);
          ex.ss = group; next.ss = group;
          save(); closeSheet(); render();
        } else if (act === 'wt') {
          const on = showsWeight(ex);
          delete ex.wt;
          setExPref(ex.exerciseId, { wt: !on });
          if (on) ex.sets.forEach((st) => { if (!st.done) st.weight = null; });
          save(); closeSheet(); render();
        } else if (act === 'unit') {
          const other = exUnit(ex) === unit() ? OTHER_UNIT() : unit();
          delete ex.wu;
          setExPref(ex.exerciseId, { wu: other === unit() ? null : other });
          save(); closeSheet(); render();
        } else if (act === 'ssbreak') {
          delete ex.ss;
          dropLoneSupersets(w);        // nor is the one it leaves behind in a superset any more
          save(); closeSheet(); render();
        } else if (act === 'rpe') {
          const on = exPref(ex.exerciseId).rpe !== undefined ? !!exPref(ex.exerciseId).rpe
            : (ex.sets.some((st) => st.rpe) || state.settings.trackRpe === true);
          setExPref(ex.exerciseId, { rpe: on ? 0 : 1 });   // the values themselves stay
          save(); closeSheet(); render();
        } else if (act === 'replace') {
          closeSheetNow();
          openExercisePicker((newId) => {
            const was = ex.exerciseId, held = isTimed(ex);
            ex.exerciseId = newId;
            delete ex.coach; delete ex.deload; delete ex.feel;
            /* A different movement takes a different weight. The sets and reps
               are the shape of the work and stay; what you were lifting does
               not carry across to a machine you have not tried. */
            if (was !== newId) {
              ex.sets.forEach((st) => { if (!st.done) delete st.secs; });
              // forty-five seconds is not forty-five reps, nor the other way round
              const other = isTimed(ex) !== held;
              ex.sets.forEach((st) => {
                if (st.done) return;
                st.weight = null;
                delete st.targetW; delete st.plus; delete st.targetKmh; delete st.targetIncl;
                if (other) { st.reps = null; delete st.target; delete st.targetMax; }
                if (isCardio(newId) !== isCardio(was)) { st.reps = null; delete st.target; delete st.targetMax; }
                delete st.kmh; delete st.incl;
                delete st.targetR;
              });
              // done it before: the coach knows what to put on it
              if (!w.editingId && autoProgress() && !isCardio(newId)) applyCoach(ex);
            }
            save(); render();
          }, { replacing: ex.exerciseId });
        } else if (act === 'reorder') {
          swapSheet();
          openReorderSheet();
        } else if (act === 'rest') {
          swapSheet();
          openRestPicker(ex);
        } else if (act === 'range') {
          swapSheet();
          openRangePicker(ex);
        } else if (act === 'note') {
          swapSheet();
          openNoteSheet(ex);
        } else if (act === 'warmup') {
          swapSheet();
          openWarmupSheet(ex);
        } else if (act === 'plates') {
          swapSheet();
          openPlateCalc(null, ex);
        } else if (act === 'detail') {
          closeSheetNow();
          openExerciseDetail(ex.exerciseId);
        }
      });
    });
  }


  function openNoteSheet(ex, after) {
    const done = after || (() => { save(); render(); });
    wkSheet('Note', exName(ex), `
      <textarea id="exNote" class="wks-area" rows="3" aria-label="Note" placeholder="Seat height, grip, a cue to remember">${esc(ex.note ?? '')}</textarea>
      <button class="btn btn-primary" id="noteSave">Save note</button>
    `, (body) => {
      const box = $('#exNote', body);
      box.focus();
      box.setSelectionRange(box.value.length, box.value.length);
      $('#noteSave', body).addEventListener('click', () => {
        const val = $('#exNote', body).value.trim();
        if (val) ex.note = val; else delete ex.note;
        closeSheet(); done();
      });
    });
  }

  /* -------- warm-up ramp --------
     The sets before the sets: a light one, then the bar creeping up to what
     you came to lift. Rounded to something you can actually load, and marked
     as warm-ups so they stay out of volume, records and the set numbering. */
  const WARMUP_STEPS = [
    [0.4, 8],
    [0.6, 5],
    [0.8, 3],
  ];
  function warmupSets(working) {
    const step = unit() === 'kg' ? 2.5 : 5;
    const round = (v) => Math.max(step, Math.round(v / step) * step);
    const out = [];
    for (const [frac, reps] of WARMUP_STEPS) {
      const w = round(working * frac);
      if (w >= working) break;                       // nothing to warm up to
      if (out.length && out[out.length - 1].weight === w) continue;   // no repeats
      out.push({ weight: w, reps, type: 'W', done: false });
    }
    return out;
  }
  function openWarmupSheet(ex, after) {
    const done = after || (() => { save(); render(); });
    // what you are working up to: the plan, then what you last did
    const planned = ex.sets.find((s) => (s.type || 'N') !== 'W' && (s.weight ?? s.targetW));
    const prevTop = previousSets(ex.exerciseId)
      .filter((s) => (s.type || 'N') !== 'W' && s.weight)
      .reduce((a, b) => (!a || b.weight > a.weight ? b : a), null);
    const guess = planned?.weight ?? planned?.targetW ?? prevTop?.weight ?? '';
    wkSheet('Warm-up sets', exName(ex), `
      <p class="portion-per">Lighter sets before the first real one. What are you working up to?</p>
      ${wkStepHTML('wuTarget', 'Working weight', guess === '' ? '' : toExUnit(guess, ex), exUnit(ex))}
      <div id="wuPreview" class="wks-list wu-list"></div>
      <button class="btn btn-primary" id="wuAdd">Add warm-up sets</button>
    `, (body) => {
      const box = $('#wuTarget', body), out = $('#wuPreview', body);
      const rows = () => warmupSets(fromExUnit(Number(box.value) || 0, ex));
      const paint = () => {
        const list = rows();
        out.innerHTML = list.length
          ? list.map((r, i) => '<div class="wu-row"><span class="set-num t-w">W</span>' +
              '<b>' + fmtNum(toExUnit(r.weight, ex)) + ' ' + esc(exUnit(ex)) + '</b>' +
              '<i>× ' + r.reps + '</i></div>').join('')
          : '';
        out.hidden = !list.length;
        $('#wuAdd', body).disabled = !list.length;
        $('#wuAdd', body).textContent = list.length ? 'Add ' + plural(list.length, 'warm-up set') : 'Add warm-up sets';
      };
      paint();
      wireWkStep(body, exUnit(ex) === 'lb' ? 5 : 2.5, paint);
      if (guess === '') box.focus();
      $('#wuAdd', body).addEventListener('click', () => {
        const list = rows();
        if (!list.length) { toast('Enter what you are working up to'); return; }
        // in front of the first set that is not already a warm-up
        const at = ex.sets.findIndex((s) => (s.type || 'N') !== 'W');
        ex.sets.splice(at < 0 ? ex.sets.length : at, 0, ...list);
        haptic('tick');
        closeSheet();
        done();
        toast(list.length + ' warm-up set' + (list.length === 1 ? '' : 's') + ' added');
      });
    });
  }

  /* -------- plate calculator -------- */

  /* startWeight is in the app's unit; with an exercise it starts from the set
     he is on, and speaks the unit that exercise is logged in. */
  function openPlateCalc(startWeight, ex) {
    const u = ex ? exUnit(ex) : unit();
    const plates = u === 'kg' ? [25, 20, 15, 10, 5, 2.5, 1.25] : [45, 35, 25, 10, 5, 2.5];
    const bars = u === 'kg' ? [20, 15, 10] : [45, 35, 15];
    if (startWeight == null && ex) {
      const at = ex.sets.find((st) => !st.done) || ex.sets[ex.sets.length - 1];
      startWeight = at && (at.weight ?? at.targetW) || [...ex.sets].reverse().find((st) => st.weight)?.weight
        || (previousSets(ex.exerciseId).find((st) => st.weight && (st.type || 'N') !== 'W') || {}).weight;
    }
    const start = startWeight == null ? (u === 'kg' ? 60 : 135) : ex ? toExUnit(startWeight, ex) : startWeight;
    let bar = bars[0];
    const calc = (target) => {
      let perSide = (target - bar) / 2;
      if (perSide < 0) return { list: [], left: 0, invalid: true };
      const list = [];
      for (const p of plates) {
        const n = Math.floor(perSide / p + 1e-9);
        if (n > 0) { list.push([p, n]); perSide = Math.round((perSide - n * p) * 100) / 100; }
      }
      return { list, left: perSide, invalid: false };
    };
    wkSheet('Plates', ex ? exName(ex) : 'Each side of the bar', `
      <div class="pc-bar" id="pcBarArt" aria-hidden="true"></div>
      <p id="pcResult" class="pc-result" role="status"></p>
      ${wkStepHTML('pcTarget', 'Weight on the bar', start, u)}
      <div class="pc-bars" id="pcBar"><span>Bar</span>${bars.map((b) => `<button class="rest-opt${b === bar ? ' is-on' : ''}" data-bar="${b}" aria-pressed="${b === bar}">${b} ${esc(u)}</button>`).join('')}</div>
    `, (body) => {
      const update = () => {
        const r = calc(Number($('#pcTarget', body).value) || 0);
        const each = r.list.flatMap(([p, n]) => Array(n).fill(p));
        $('#pcBarArt', body).innerHTML = '<u></u>' + each.slice(0, 9).map((p) => '<b style="--h:' + Math.round(34 + 66 * Math.sqrt(p / plates[0])) + '%">' + fmtNum(p) + '</b>').join('') + '<u class="pc-end"></u>';
        $('#pcResult', body).innerHTML = r.invalid ? 'Lighter than the bar'
          : (each.length ? 'Each side: <b>' + r.list.map(([p, n]) => (n > 1 ? n + ' × ' : '') + fmtNum(p)).join(' + ') + '</b>' : 'Just the bar')
            + (r.left > 0 ? '<br>' + fmtNum(r.left) + ' ' + esc(u) + ' a side cannot be loaded' : '');
      };
      wireWkStep(body, plates[plates.length - 1] * 2, update);
      $('#pcBar', body).addEventListener('click', (e) => {
        const b = e.target.closest('[data-bar]');
        if (!b) return;
        bar = Number(b.dataset.bar);
        $$('[data-bar]', body).forEach((x) => { x.classList.toggle('is-on', x === b); x.setAttribute('aria-pressed', x === b); });
        haptic('tap'); update();
      });
      update();
    });
  }

  /* -------- exercise records & history -------- */

  /* The exercise sheet's figure: the same 3D body, the muscles it works
     bright and the ones that help dim, turned to the side that does the
     work. The flat drawing stays where there is no WebGL. */
  const BACK_MUSCLES = new Set(['lats', 'upper-back', 'lower-back', 'rear-delt', 'traps', 'hamstrings', 'glutes', 'triceps', 'calves']);
  function mountGuideBody(worked) {
    const stage = $('#sheetRoot .exg-stage');
    if (!stage || !window.BelaBody3D || !BelaBody3D.supported()) return;
    const levels = {};
    Object.keys(MUSCLE_NAMES).forEach((m) => { levels[m] = worked.p.includes(m) ? 'l3' : worked.s.includes(m) ? 'l1' : 'l0'; });
    const back = worked.p.filter((m) => BACK_MUSCLES.has(m)).length > worked.p.length / 2;
    BelaBody3D.mount(stage, { key: 'guide', levels }).then((body) => {
      if (!stage.isConnected) return;
      $('svg', stage)?.remove();
      stage.classList.add('is-3d');
      const credit = stage.parentNode.querySelector('.exg-credit');
      if (credit) credit.hidden = false;
      body.face(back ? 'back' : 'front');
    }).catch(() => { /* the flat figure stays */ });
  }

  function openExerciseDetail(exerciseId) {
    const info = exerciseById(exerciseId);
    const cardio = isCardio(exerciseId);
    const u = unit();
    const sessions = [];
    for (const w of state.workouts) {
      const ex = w.exercises.find((e) => e.exerciseId === exerciseId);
      if (!ex) continue;
      const done = ex.sets.filter((s) => s.done);
      if (done.length) sessions.push({ t: w.startedAt, sets: done });
    }
    sessions.sort((a, b) => b.t - a.t);
    let recordsHtml = '';
    if (!sessions.length) {
      recordsHtml = '<p class="empty-note">No logged sets yet.</p>';
    } else if (cardio) {
      const all = sessions.flatMap((s) => s.sets);
      const longest = Math.max(...all.map((s) => s.reps || 0));
      const totalMin = all.reduce((t, s) => t + (s.reps || 0), 0);
      recordsHtml = `
        <div class="tile-row">
          <div class="tile"><span class="micro">Longest</span><div class="t-value">${longest}<span class="t-unit"> min</span></div></div>
          <div class="tile"><span class="micro">Total</span><div class="t-value">${totalMin}<span class="t-unit"> min</span></div></div>
          <div class="tile"><span class="micro">Sessions</span><div class="t-value">${sessions.length}</div></div>
        </div>`;
    } else {
      const working = sessions.flatMap((s) => s.sets.filter((x) => (x.type || 'N') !== 'W' && x.weight));
      const bestW = working.length ? Math.max(...working.map((s) => s.weight)) : 0;
      const best1 = working.length ? Math.max(...working.map((s) => est1RM(s.weight, s.reps))) : 0;
      const bestVol = Math.max(...sessions.map((s) => s.sets.filter((x) => (x.type || 'N') !== 'W').reduce((t, x) => t + (x.weight || 0) * (x.reps || 0), 0)));
      recordsHtml = `
        <div class="tile-row">
          <div class="tile"><span class="micro">Weight</span><div class="t-value">${fmtNum(bestW)}<span class="t-unit"> ${esc(u)}</span></div></div>
          <div class="tile"><span class="micro">Est. 1RM</span><div class="t-value">${fmtNum(Math.round(best1 * 10) / 10)}<span class="t-unit"> ${esc(u)}</span></div></div>
          <div class="tile"><span class="micro">Volume</span><div class="t-value">${bestVol >= 10000 ? (bestVol / 1000).toFixed(1) + 'k' : Math.round(bestVol).toLocaleString()}<span class="t-unit"> ${esc(u)}</span></div></div>
        </div>`;
    }
    const fmtSet = (s) => cardio ? cardioText(s) : timedText(s) ? timedText(s) : `${fmtNum(s.weight ?? 0)}×${s.reps}${s.pr ? ' ' + prIcon('pr-mark pr-inline') : ''}`;
    /* how it is done and what it works — from js/exercise-guide.js */
    const guide = typeof EXERCISE_GUIDE !== 'undefined' && EXERCISE_GUIDE[exerciseId];
    const worked = exerciseMuscles(exerciseId);
    const names = (list) => list.map((m) => esc(MUSCLE_NAMES[m] || m)).join(', ');
    const figureHtml = (worked.p.length || worked.s.length ? `
      <div class="ex-guide">
        <div class="exg-stage">${window.BelaMuscleMap ? BelaMuscleMap.svg((m) => (worked.p.includes(m) ? 'l3' : worked.s.includes(m) ? 'l1' : 'l0'), { labels: false, cls: 'mm-small', label: 'Muscles this works' }) : ''}</div>
        <div class="exg-works">
          ${worked.p.length ? `<span class="micro">Works</span><b>${names(worked.p)}</b>` : ''}
          ${worked.s.length ? `<span class="micro">Helps</span><i>${names(worked.s)}</i>` : ''}
          <span class="exg-credit" hidden>${window.BelaBody3D ? esc(BelaBody3D.CREDIT) : ''}</span>
        </div>
      </div>` : '');
    const howHtml = (guide && guide.how ? `
      <div class="section-title">How to</div>
      <ol class="exg-steps">${guide.how.map((x) => '<li>' + esc(x) + '</li>').join('')}</ol>
      ${guide.tip ? `<p class="exg-tip"><b>Watch for</b> ${esc(guide.tip)}</p>` : ''}` : '');
    // the goal this lift is part of
    const goal = openGoals().find((g) => g.metric === 'e1rm' && g.ref === exerciseId);
    const goalHtml = goal ? '<p class="exg-goal"><b>' + esc(goal.title) + '</b><span>' + esc(goalNow(goal, LIFE.goal(lifeSnapshot(), goal))) + '</span></p>' : '';
    // the hologram, as on the Workouts page, once the sheet is in the page
    if (worked.p.length || worked.s.length) setTimeout(() => mountGuideBody(worked), 0);
    openSheet(info?.name ?? 'Exercise', `
      <p class="muted" style="margin-bottom:12px">${esc(info?.muscle ?? '')}${info?.equipment ? ' · ' + esc(info.equipment) : ''} · ${sessions.length} session${sessions.length === 1 ? '' : 's'}</p>
      ${figureHtml}
      ${goalHtml}
      ${sessions.length ? '' : howHtml}
      ${sessions.length ? '<div class="section-title">Records</div>' : ''}
      ${recordsHtml}
      ${sessions.length ? `
      <div class="section-title">Recent sessions</div>
      ${sessions.slice(0, 6).map((s) => `
        <div class="card" style="padding:12px 16px;margin-bottom:8px">
          <div class="hist-top"><b style="font-size:0.88rem">${fmtDate(s.t)}</b></div>
          <p class="muted" style="margin-top:4px;font-variant-numeric:tabular-nums">${s.sets.map(fmtSet).join(', ')}</p>
        </div>`).join('')}
      <button class="btn btn-quiet" id="detTrend">${cardio ? 'View distance trend' : 'View 1RM trend'}</button>` : ''}
      ${sessions.length ? howHtml : ''}
    `, (body) => {
      $('#detTrend', body)?.addEventListener('click', () => {
        progressExerciseId = exerciseId;
        progressSeg = 'trends';
        closeSheet(); goTab('profile');
      });
    });
  }

  /* Marking two exercises a superset should look like something. Where a card
     has a neighbour in the same group, they are drawn as one block with a rail
     down the side rather than two cards that happen to share a chip. */
  function ssPos(list, i) {
    const cur = list[i].ss;
    if (!cur) return '';
    const prev = i > 0 && list[i - 1].ss === cur;
    const next = i < list.length - 1 && list[i + 1].ss === cur;
    if (!prev && !next) return '';         // a group of one is not a superset
    return ' ss-in' + (prev ? '' : ' ss-first') + (next ? '' : ' ss-last');
  }

  /* Warm-ups are lettered and do not take a number; the rest count up. */
  function numbersFor(ex) {
    let n = 0;
    return ex.sets.map((s) => ((s.type || 'N') === 'N' ? String(++n) : (s.type || 'N')));
  }

  /* ---- the card's head (18.1) ----
     One quiet line under the name, one line from the coach, one row of
     tools: the sets start near the top of the card. */
  function exSubline(ex, info) {
    const eq = info?.equipment || '';
    // "Barbell Bench Press" has said barbell already
    const named = eq && (info?.name || '').toLowerCase().includes(eq.toLowerCase());
    const m = state.activeWorkout && !state.activeWorkout.editingId ? liftGoal(ex.exerciseId) : null;
    return [esc(info?.muscle ?? ''), named ? '' : esc(eq), m ? `<span class="ex-goal">Towards ${esc(m.g.title)}</span>` : '']
      .filter(Boolean).join(' · ');
  }
  /* The coach's sentence in a glance: the load, then the reason in a few
     words. The whole sentence is one tap away. */
  function coachShort(ex) {
    const text = ex.coach?.text || '';
    const st = ex.sets.find((x) => (x.type || 'N') !== 'W');
    const load = (w) => (w ? fmtNum(toExUnit(w, ex)) + ' ' + exUnit(ex) : '');
    if (ex.deload) return { head: load(st?.targetW) || 'Lighter week', why: st?.targetW ? 'lighter week' : '' };
    const c = ex.coach;
    const up = /^\+(\S+ \S+) →/.exec(text);
    if (!c.reps) return { head: /^\+1 set/.test(text) ? 'One extra set' : text, why: /^\+1 set/.test(text) ? 'catching up this week' : '' };
    return {
      head: c.weight ? load(c.weight) + ' × ' + c.reps : c.reps + ' reps',
      why: up ? 'up ' + up[1] : /^Hold/.test(text) ? 'hold today' : /^Stay/.test(text) ? 'own it first' : /^Down/.test(text) ? 'a step down'
        : /^Match/.test(text) ? 'match your best' : /^Aim/.test(text) ? 'a little more than last time' : 'same weight, more reps',
    };
  }
  let whyOpen = null;      // 'exIdx:exerciseId' of the coach line that is unfolded
  function coachLineHTML(ex, exIdx) {
    if (ex.coach || ex.deload) {
      const c = coachShort(ex), full = ex.coach?.text || 'Lighter week at 90% of your last top weight';
      const open = whyOpen === exIdx + ':' + ex.exerciseId;
      return `<button class="ex-line ex-hint ex-coach${ex.coach?.up ? ' up' : ''}${ex.deload ? ' is-deload' : ''}" aria-expanded="${open}">
          <span class="ec-short"><b>${esc(c.head)}</b>${c.why ? ' · ' + esc(c.why) : ''}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 9.5 5 5 5-5"/></svg></span>
          <span class="ec-why"${open ? '' : ' hidden'}>${esc(full)}</span></button>`;
    }
    const h = overloadHint(ex);
    if (!h) return '';
    const aim = h.ranged && !h.allHit ? h.low + '–' + h.high : h.reps, u = esc(exUnit(ex));
    const kg = (v) => fmtNum(toExUnit(v, ex));
    const open = ex.sets.some((x) => !x.done && (x.type || 'N') !== 'W');
    return `<button class="ex-line ex-hint ${h.allHit ? 'up' : ''}" aria-label="Fill the sets with ${kg(h.weight)} ${u} × ${h.reps}">
        <span class="ec-short"><b>${kg(h.weight)} ${u} × ${aim}</b> · last ${kg(h.prevWeight)} × ${h.prevReps.split(',').join(', ')}${open ? '<i class="ec-use">Fill in</i>' : ''}</span></button>`;
  }
  function exToolsHTML(ex, info) {
    const live = state.activeWorkout && !state.activeWorkout.editingId;
    const ico = (d) => '<svg viewBox="0 0 24 24" aria-hidden="true">' + d + '</svg>';
    const tools = [
      ex.note ? '' : `<button class="ex-line ex-tool ex-note-line" aria-label="Add a note">${ico('<path d="M5 19h3.6L19 8.6 15.4 5 5 15.4Z"/>')}Note</button>`,
      live ? `<button class="ex-line ex-tool ex-rest-line ${restFor(ex) ? 'has' : ''}" aria-label="Rest timer for this exercise">${ico('<circle cx="12" cy="13.5" r="7.5"/><path d="M12 9.5v4l2.6 1.6M9.5 3h5"/>')}Rest <b>${fmtRest(restFor(ex))}</b></button>` : '',
      live && info?.equipment === 'Barbell' && showsWeight(ex)
        ? `<button class="ex-line ex-tool ex-plates">${ico('<path d="M8 6v12M4.5 8.5v7M16 6v12M19.5 8.5v7M8 12h8"/>')}Plates</button>` : '',
    ].join('');
    return tools ? '<div class="ex-tools">' + tools + '</div>' : '';
  }

  function renderExerciseBlock(ex, exIdx, ss = '') {
    const info = exerciseById(ex.exerciseId);
    const prev = previousSets(ex.exerciseId);
    const cardio = isCardio(ex.exerciseId);
    const timed = isTimed(ex);
    const weighted = showsWeight(ex) && !timed;
    const u = unit();
    // only working sets are numbered — a warm-up shouldn't push set 1 to set 2
    const numbers = numbersFor(ex);
    /* the column has to earn its place: your explicit choice for this
       exercise wins, sets already carrying an effort keep it visible, and the
       Settings switch turns it on everywhere — off out of the box */
    /* kept as 1/0 rather than true/false: the pref store prunes false, and
       an explicit "off" has to survive to outrank sets that carry values */
    const pRpe = exPref(ex.exerciseId).rpe;
    const rpeOn = !cardio && !timed && (pRpe !== undefined ? !!pRpe
      : (ex.sets.some((st) => st.rpe) || state.settings.trackRpe === true));
    return `
      <div class="card ex-block${ss}" data-ex="${exIdx}">
        <div class="ex-head">
          <h3 class="ex-name" role="button" tabindex="0">${ex.ss ? `<span class="ss-chip" title="Superset">SS${ex.ss}</span> ` : ''}${esc(info?.name ?? 'Unknown exercise')}
            <span class="muscle">${exSubline(ex, info)}</span>
          </h3>
          <button class="ex-remove ex-menu" aria-label="Exercise options">
            <svg viewBox="0 0 24 24"><path d="M5 12h.01M12 12h.01M19 12h.01"/></svg>
          </button>
        </div>
        ${timed ? '' : coachLineHTML(ex, exIdx)}
        ${cardio ? cardioLastLine(prev) : ''}
        ${ex.note ? `<button class="ex-line ex-note-line has" aria-label="Edit note">${esc(ex.note)}</button>` : ''}
        ${exToolsHTML(ex, info)}
        <div class="set-grid${cardio ? ' cardio-grid' : ((rpeOn ? ' has-rpe' : '') + (weighted ? '' : ' no-weight'))}">
          ${cardio
            ? '<span class="hdr">Set</span><span class="hdr">Min</span><span class="hdr">km/h</span><span class="hdr">%</span><span class="hdr">km</span><span class="hdr">✓</span>'
            : `<span class="hdr">Set</span><span class="hdr">Prev</span>${weighted ? `<span class="hdr">${esc(isBodyweight(ex.exerciseId) ? '+' + exUnit(ex) : exUnit(ex))}</span>` : ''}<span class="hdr">${timed ? 'Seconds' : 'Reps'}</span>${rpeOn ? '<span class="hdr">RPE</span>' : ''}<span class="hdr">✓</span>`}
          ${ex.sets.map((s, i) => {
            // past the sets you did last time, the faint number carries on
            // from the last one rather than leaving the box blank
            const last = prevSetFor(ex, i, prev);
            const p = last || prev[prev.length - 1];
            const t = s.type || 'N';
            const numBtn = `<button class="set-num t-${t.toLowerCase()}" aria-label="Set ${numbers[i]} — change type">${numbers[i]}</button>`;
            const tick = `<button class="set-done ${s.done ? 'logged' : ''}" aria-label="${s.done ? 'Undo set' : 'Log set'}" aria-pressed="${s.done}">
                <svg viewBox="0 0 24 24"><path d="M4.5 12.5 9.5 17.5 19.5 6.5"/></svg>
              </button>`;
            if (cardio) {
              const box = (cls, val, ph, step, label) =>
                `<input class="set-input ${cls}" type="number" inputmode="decimal" min="0" step="${step}"
                        value="${val ?? ''}" placeholder="${ph ?? ''}" aria-label="${label}, set ${i + 1}">`;
              return `
            <div class="set-row${t === 'W' ? ' is-warm' : ''}${s.done ? ' logged' : ''}${nextSetKey === exIdx + ':' + i ? ' is-next' : ''}${s.done && s.rir != null ? ' has-rir' + (s.reps > 9 ? ' is-wide' : '') : ''}" data-set="${i}">
              ${numBtn}
              ${box('in-reps', s.reps, s.target ?? p?.reps ?? '', '1', 'Minutes')}
              ${box('in-kmh', s.kmh, s.targetKmh ?? p?.kmh ?? '', '0.1', 'Speed km/h')}
              ${box('in-incl', s.incl, s.targetIncl ?? p?.incl ?? '', '0.5', 'Incline percent')}
              ${box('in-weight', s.weight, s.targetW ?? p?.weight ?? '', '0.1', 'Distance km')}
              ${tick}
            </div>`;
            }
            const prevTxt = timed ? (heldSecs(last) ? heldSecs(last) + ' s' : '—') : last ? (last.weight ? `${fmtNum(toExUnit(last.weight, ex))}×${last.reps}` : `${last.reps}`) : '—';
            return `
            <div class="set-row${t === 'W' ? ' is-warm' : ''}${s.done ? ' logged' : ''}${nextSetKey === exIdx + ':' + i ? ' is-next' : ''}${s.done && s.rir != null ? ' has-rir' + (s.reps > 9 ? ' is-wide' : '') : ''}" data-set="${i}">
              ${numBtn}
              <span class="set-prev${last ? '' : ' is-none'}${last && !s.done ? ' can-copy' : ''}"${last && !s.done ? ' role="button" tabindex="0" aria-label="Use last time\'s set"' : ''}>${s.pr ? prIcon('pr-mark pr-inline') + ' ' : ''}${s.pr && !last ? '' : prevTxt}</span>
              ${weighted ? `<div class="w-cell">
                <input class="set-input in-weight" type="number" inputmode="decimal" min="0" step="0.5"
                       value="${toExUnit(s.weight, ex) ?? ''}"
                       placeholder="${toExUnit(s.targetW ?? p?.weight ?? '', ex) ?? ''}"
                       aria-label="Weight in ${exUnit(ex)}, set ${i + 1}">
                ${exUnit(ex) !== unit() && s.weight != null
                  ? `<i class="w-conv">${fmtNum(s.weight)} ${esc(unit())}</i>` : ''}
              </div>` : ''}
              ${timed ? `<input class="set-input in-secs" type="number" inputmode="numeric" min="0" step="5"
                     value="${s.secs ?? ''}" placeholder="${holdAim(ex, i, prev) ?? ''}" aria-label="Seconds, set ${i + 1}">`
                : `<input class="set-input in-reps" type="number" inputmode="numeric" min="0" step="1"
                     value="${s.reps ?? ''}" placeholder="${s.targetMax && s.target ? s.target + '-' + s.targetMax : s.plus && s.target ? s.target + '+' : (s.targetR ?? s.target ?? p?.reps ?? ex.targetReps ?? '')}" aria-label="Reps, set ${i + 1}">`}
              ${rpeOn ? `<button class="set-rpe ${s.rpe ? 'has' : ''}" aria-label="Effort for set ${numbers[i]}">${s.rpe ? fmtNum(s.rpe) : '–'}</button>` : ''}
              ${tick}
              ${s.done && s.rir != null ? `<i class="rir-tag" aria-label="${s.rir} reps left">${s.rir >= 3 ? '3+' : s.rir} left</i>` : ''}
            </div>`;
          }).join('')}
        </div>
        <div class="ex-foot">
          <button class="chip-btn add-set"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6v12M6 12h12"/></svg>Add set</button>
          ${cardio ? '' : vsLastHTML(ex)}
        </div>
      </div>`;
  }

  /* ---- reps left in the tank (16.17) ----
     After a working set is logged the dock asks how many reps were left:
     0, 1, 2 or 3+. One tap, or ignore it — the next set takes its place. It is what the coach reads to decide the next weight. Settings →
     "Ask reps left" turns it off. */
  const askRir = () => state.settings.askRir !== false;
  function rirAskFor(w) {
    if (!w || w.editingId || !askRir()) return null;
    let best = null;
    w.exercises.forEach((ex, ei) => {
      if (isCardio(ex.exerciseId) || isTimed(ex)) return;
      ex.sets.forEach((st, si) => {
        if (!st.done || (st.type || 'N') === 'W') return;
        const at = st.at || 0;
        if (!best || at >= best.at) best = { key: ei + ':' + si, at, rir: st.rir };
      });
    });
    return best && best.rir == null ? best.key : null;
  }
  /* ---- vs last time (16.17) ----
     A single line under the sets, in small type: how the best set so far
     compares with last time's, and how near the record is. Green only when
     ahead — "reached", like everywhere else; behind is said plainly, not
     in red. Nothing until a set is logged. */
  const vsSet = (st, ex) => (st.weight ? fmtNum(toExUnit(st.weight, ex)) + ' × ' + st.reps : st.reps + ' reps');
  /* the comparison itself, shared by the line on the card and Workout
     complete: `done` and `prev` are working sets with reps. null = no last time */
  function vsLast(done, prev, ex) {
    if (!done.length || !prev.length) return null;
    const u = exUnit(ex);
    const best = done.reduce((b, st) => (setMass(st) > setMass(b) ? st : b));
    const parts = [];
    let cls = '';
    const pb = prev.reduce((b, st) => (setMass(st) > setMass(b) ? st : b));
    if (setMass(best) > setMass(pb)) {
      cls = 'ahead';
      parts.push(best.weight && pb.weight && best.weight > pb.weight
        ? '+' + fmtNum(Math.round((toExUnit(best.weight, ex) - toExUnit(pb.weight, ex)) * 100) / 100) + ' ' + u + ' on last time'
        : best.weight === pb.weight && best.reps > pb.reps ? '+' + (best.reps - pb.reps) + ' rep' + (best.reps - pb.reps === 1 ? '' : 's') + ' on last time'
        : 'Ahead of last time');
    } else if (setMass(best) === setMass(pb)) parts.push('Matching last time · ' + vsSet(pb, ex));
    else parts.push('Last time · ' + vsSet(pb, ex));
    const n = Math.min(done.length, prev.length);
    const repsNow = done.slice(0, n).reduce((s2, st) => s2 + st.reps, 0), repsThen = prev.slice(0, n).reduce((s2, st) => s2 + st.reps, 0);
    if (n >= 2 && repsNow !== repsThen && done.every((st, k) => !prev[k] || st.weight === prev[k].weight)) {
      parts.push((repsNow > repsThen ? '+' : '−') + plural(Math.abs(repsNow - repsThen), 'rep') + ' over ' + n + ' sets');
    }
    return { cls, text: parts.join(' · ') };
  }
  function vsLastHTML(ex) {
    const w = state.activeWorkout;
    if (!w || w.editingId) return '';
    const done = ex.sets.filter((st) => st.done && (st.type || 'N') !== 'W' && st.reps);
    if (!done.length) return '';
    const last = previousEntry(ex.exerciseId);
    const prev = last ? last.sets.filter((st) => st.done && (st.type || 'N') !== 'W' && st.reps) : [];
    const best = done.reduce((b, st) => (setMass(st) > setMass(b) ? st : b));
    const vs = vsLast(done, prev, ex);
    const cls = vs ? vs.cls : '';
    const parts = vs ? [vs.text] : [];
    const rec = bestSetFor(ex.exerciseId);
    if (rec && setMass(best) < setMass(rec) && setMass(best) >= setMass(rec) * 0.93) {
      parts.push(best.weight && best.weight === rec.weight && rec.reps - best.reps === 1 ? '1 rep from your record' : 'record ' + vsSet(rec, ex) + ' is close');
    }
    if (!parts.length) return '';
    return '<div class="ex-vs ' + cls + '">' + esc(parts.join(' · ')) + '</div>';
  }

  /* Sets start empty. What you did last time shows behind the box as a faint
     number: start typing and it is gone, tick it and it becomes the real one. */
  function newExerciseEntry(exerciseId, setCount, targetReps) {
    // a number of blank sets, or the rows a routine asked for
    const rows = Array.isArray(setCount)
      ? setCount.map((r) => ({
          weight: null, reps: null, done: false,
          ...(r && r.reps ? { target: Number(r.reps) } : {}),
          ...(r && r.repsMax ? { targetMax: Number(r.repsMax) } : {}),
          ...(r && r.weight ? { targetW: Number(r.weight) } : {}),
          ...(r && r.kmh ? { targetKmh: Number(r.kmh) } : {}),
          ...(r && r.incl ? { targetIncl: Number(r.incl) } : {}),
          ...(r && r.type && r.type !== 'N' ? { type: r.type } : {}),   // warm-ups and drops travel with the plan
        }))
      : Array.from({ length: Math.max(1, Number(setCount) || 1) }, () => ({ weight: null, reps: null, done: false }));
    const entry = { exerciseId, sets: rows };
    if (targetReps) entry.targetReps = targetReps;
    return entry;
  }

  function startWorkout(templateId) {
    const tpl = templateId ? templateById(templateId) : null;
    state.activeWorkout = {
      id: uid(),
      name: tpl ? tpl.name : 'Workout',
      ...(tpl ? { tplId: tpl.id } : {}),
      startedAt: Date.now(),
      exercises: tpl ? tpl.exercises.map((e) => ({
        ...newExerciseEntry(e.exerciseId, tplSets(e), e.targetReps),
        ...(e.note ? { note: e.note } : {}),
        ...(e.ss ? { ss: e.ss } : {}),
      })) : [],
    };
    shapeSession(state.activeWorkout, tpl);
    workoutOpen = true;
    openWkEntry();
    save(); render();
    if (!tpl) pickExercises();
  }

  function finishWorkout() {
    const w = state.activeWorkout;
    $('#toastRoot').replaceChildren();   // the last set's message would sit on the sheet
    const done = loggedSets(w);
    // nothing to save: say so and offer the two ways on
    if (!done.length) { confirmDiscard(true, true); return; }
    const prs = workoutPRs(w);
    // a session left running all night ended when you stopped logging, not now
    const endAt = w.editingId ? (w.finishedAt || w.startedAt)
      : workoutStale(w) ? workoutEndedAt(w) : Date.now();
    const stale = !w.editingId && workoutStale(w);
    const all = w.exercises.reduce((n, ex) => n + ex.sets.length, 0);
    const early = !w.editingId && w.exercises.some((ex) => nextIn(ex) >= 0);
    const openNames = w.exercises.filter((ex) => nextIn(ex) >= 0).map(exName);
    const openList = openNames.length > 3 ? openNames.slice(0, 2).join(', ') + ' and ' + (openNames.length - 2) + ' more'
      : openNames.length > 1 ? openNames.slice(0, -1).join(', ') + ' and ' + openNames[openNames.length - 1] : openNames[0];
    // the name and the day matter when they are not already right
    const detailsOpen = !!w.editingId || stale || !w.tplId;
    wkSheet(w.editingId ? 'Save changes' : early && !stale ? 'Finish early?' : 'Finish workout', w.name, `
      <p class="muted fin-line"><b>${early ? done.length + ' of ' + plural(all, 'set') : plural(done.length, 'set')}</b> · ${Math.round(workoutVolume(w)).toLocaleString()} ${esc(unit())} · ${esc(fmtDuration(endAt - w.startedAt))}</p>
      ${early ? `<p class="fin-open">What you logged is saved as it is. Still open: ${esc(openList)}.</p>` : ''}
      <details class="fin-more"${detailsOpen ? ' open' : ''}>
        <summary><span>Name, day and notes</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></summary>
        <div class="field">
          <label for="wkName">Name</label>
          <input id="wkName" type="text" value="${esc(w.name)}">
        </div>
        <div class="field">
          <label for="wkDate">Day you trained</label>
          <input id="wkDate" type="date" value="${dateKey(new Date(w.startedAt))}" max="${dateKey()}">
        </div>
        <div class="field">
          <label for="wkNote">Notes</label>
          <textarea id="wkNote" rows="2" placeholder="How it went, if you want to remember it">${esc(w.note ?? '')}</textarea>
        </div>
        <label class="switch-row">
          <span><b>Save as routine</b><i>Start it again from Workouts next time.</i></span>
          <input type="checkbox" id="saveTpl">
        </label>
      </details>
      <div class="btn-row wks-foot">
        ${early ? '<button class="btn btn-quiet" id="finKeep">Keep training</button>' : ''}
        <button class="btn btn-primary" id="confirmFinish">${w.editingId ? 'Save changes' : early ? 'Finish' : 'Save workout'}</button>
      </div>
    `, (body) => {
      $('#finKeep', body)?.addEventListener('click', () => closeSheet());
      $('#confirmFinish', body).addEventListener('click', () => {
        w.name = $('#wkName', body).value.trim() || 'Workout';
        if (w.rest) dropRestNote();
        delete w.rest;   // a rest belongs to the session in progress, not the record of it
        const note = $('#wkNote', body).value.trim();
        if (note) w.note = note;
        w.finishedAt = endAt;
        /* Moved to another day: the clock times stay, the date changes, so a
           session logged the next morning still reads 18:00 to 19:10. */
        const picked = $('#wkDate', body)?.value;
        if (picked && picked !== dateKey(new Date(w.startedAt))) {
          const [y, mo, dd] = picked.split('-').map(Number);
          const from = new Date(w.startedAt);
          const to = new Date(y, mo - 1, dd, from.getHours(), from.getMinutes(), from.getSeconds());
          const shift = to.getTime() - w.startedAt;
          w.startedAt += shift;
          w.finishedAt += shift;
        }
        w.exercises = w.exercises
          .map((ex) => ({ ...ex, sets: ex.sets.filter((s) => s.done) }))
          .filter((ex) => ex.sets.length);
        if ($('#saveTpl', body).checked) {
          state.templates.push({
            id: uid(),
            name: w.name,
            exercises: w.exercises.map((ex) => ({
              exerciseId: ex.exerciseId,
              sets: ex.sets.map((st) => ({
                ...(st.reps ? { reps: Number(st.reps) } : {}),
                ...(st.weight ? { weight: Number(st.weight) } : {}),
                ...(st.kmh ? { kmh: Number(st.kmh) } : {}),
                ...(st.incl ? { incl: Number(st.incl) } : {}),
                ...(st.type && st.type !== 'N' ? { type: st.type } : {}),
              })),
              ...(ex.note ? { note: ex.note } : {}),
              ...(ex.ss ? { ss: ex.ss } : {}),
            })),
          });
        }
        if (!w.editingId && isRestDay(dateKey(new Date(w.startedAt)))) setRestDay(dateKey(new Date(w.startedAt)), false);
        if (w.editingId) {
          // put it back where it was, keeping its place in history
          const at = state.workouts.findIndex((x) => x.id === w.editingId);
          const { editingId, ...clean } = w;
          if (at >= 0) state.workouts[at] = clean; else state.workouts.unshift(clean);
        } else {
          state.workouts.unshift(w);
        }
        state.activeWorkout = null;
        workoutOpen = false;
        haptic('done');
        save(); closeSheet(); closeWkEntry(); render();
        // a finished session is the moment the app exists for: it gets a page
        // of its own rather than a toast
        if (w.editingId) toast('Changes saved');
        else openWorkoutSummary(w, prs);
      });
    });
  }

  /* -------- routine builder -------- */

  let routineDraft = null;
  let rbScrollTo = null;
  let rbHasEntry = false;

  function openRoutineBuilder(templateId) {
    const existing = templateId ? templateById(templateId) : null;
    if (existing) {
      // your copy keeps the original's id, so it stands in the same place
      const { builtin, ...clean } = JSON.parse(JSON.stringify(existing));
      routineDraft = clean;
      routineDraft.exercises = (routineDraft.exercises || []).map((e) => ({ ...e, sets: tplSets(e) }));
    } else {
      routineDraft = { id: uid(), name: '', exercises: [] };
    }
    if (!rbHasEntry) { history.pushState({ t: 'rb' }, ''); rbHasEntry = true; }
    showRoutineBuilder();
  }

  /* Backing out of a half-built routine should not lose it without a word. */
  function closeRoutineBuilder(saved) {
    const d = routineDraft;
    const started = !saved && d && (d.name.trim() || d.exercises.length);
    const shut = () => {
      routineDraft = null;
      if (rbHasEntry) { rbHasEntry = false; skipPop++; history.back(); }
      showRoutineBuilder();
      render();
    };
    if (!started) { shut(); return; }
    confirmAction({
      title: 'Leave without saving',
      message: 'This routine has not been saved. Leave it?',
      confirm: 'Leave',
      onConfirm: shut,
    });
  }

  /* The builder is the logger, standing still. Same bar, same stats strip,
     same exercise cards with the same numbered set rows — because a routine
     is a workout you have not done yet, and having it look like something
     else was the whole problem. */
  function showRoutineBuilder() {
    const d = routineDraft;
    if (!d) { $('#routineRoot').innerHTML = ''; document.body.classList.remove('rb-open'); return; }
    const root = $('#routineRoot');
    const isEdit = allTemplates().some((t) => t.id === d.id);
    // a built-in you have already changed can be put back the way it was
    const changed = isBuiltinId(d.id) && (state.templates || []).some((t) => t.id === d.id);
    const wasShowing = !!$('.wk-body', root);
    const keptScroll = wasShowing ? $('.wk-body', root).scrollTop : null;
    const totalSets = d.exercises.reduce((n, e) => n + tplSetCount(e), 0);
    document.body.classList.add('rb-open');

    root.innerHTML = `
      <div class="wk-overlay${wasShowing ? '' : ' wk-enter'}">
        <div class="wk-bar">
          <button class="icon-btn" id="rbClose" aria-label="Close">
            <svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>
          </button>
          <b class="wk-title">${isEdit ? 'Edit routine' : 'New routine'}</b>
          <button class="chip-btn chip-strong" id="rbSave">Save</button>
        </div>
        <div class="wk-stats rb-stats">
          <div><span class="micro">Exercises</span><b>${d.exercises.length}</b></div>
          <div><span class="micro">Sets</span><b>${totalSets}</b></div>
        </div>
        <div class="wk-body">
          <div class="field rb-name-field">
            <label for="rbName">Routine name</label>
            <input id="rbName" type="text" placeholder="e.g. Upper Body A" value="${esc(d.name)}"
                   autocomplete="off" enterkeyhint="done">
          </div>
          ${d.exercises.map((e, i) => renderRoutineBlock(e, i, d.exercises.length, ssPos(d.exercises, i))).join('')}
          ${d.exercises.length ? '' : '<p class="empty-note" style="padding:22px 16px">Nothing in it yet. Add the first exercise below.</p>'}
          <button class="btn btn-ghost" id="rbAdd" style="margin-bottom:12px">+ Add exercise</button>
          ${isEdit ? '<button class="btn btn-quiet" id="rbCopy" style="margin-bottom:8px">Duplicate this routine</button>' : ''}
      ${changed ? '<button class="btn btn-quiet" id="rbReset" style="margin-bottom:8px">Restore the original</button>' : ''}
          ${isEdit ? '<button class="btn btn-danger" id="rbDelete" style="margin-bottom:8px">Delete this routine</button>' : ''}
        </div>
      </div>`;

    const body = $('.wk-body', root);
    if (keptScroll != null) body.scrollTop = keptScroll;
    if (rbScrollTo != null) {
      const block = $$('.ex-block', root)[rbScrollTo];
      if (block) body.scrollTop = Math.max(0, block.offsetTop - 12);
      rbScrollTo = null;
    }

    $('#rbName', root).addEventListener('input', (e) => { d.name = e.target.value; });
    // never hand the click event straight in — it would arrive as `saved`
    $('#rbClose', root).addEventListener('click', () => closeRoutineBuilder());

    /* The two boxes for one set of one exercise. A weight is optional — leave
       it empty and the routine says nothing about it, which is the right
       answer for anything you pick by feel on the day. */
    body.addEventListener('input', (e) => {
      const box = e.target.closest('.rb-rep, .rb-repmax, .rb-w, .rb-min, .rb-kmh, .rb-incl, .rb-km');
      if (!box) return;
      const ex = d.exercises[Number(box.dataset.ex)];
      const rows = tplSets(ex);
      const row = rows[Number(box.dataset.set)] || {};
      const val = Number(box.value);
      const cls = box.classList;
      const field = cls.contains('rb-w') || cls.contains('rb-km') ? 'weight'
        : cls.contains('rb-repmax') ? 'repsMax'
        : cls.contains('rb-kmh') ? 'kmh'
        : cls.contains('rb-incl') ? 'incl' : 'reps';
      const kept = field === 'weight' && !isCardio(ex.exerciseId) ? fromExUnit(val, ex) : val;
      if (box.value !== '' && val > 0) row[field] = kept; else delete row[field];
      // plan a time and a speed and the distance is not a thing to work out
      if (isCardio(ex.exerciseId) && row.weight == null && row.reps && row.kmh) {
        const km = cardioDistance(row.reps, row.kmh);
        if (km) {
          row.weight = km;
          const b = $('.rb-km[data-ex="' + box.dataset.ex + '"][data-set="' + box.dataset.set + '"]', body);
          if (b && b.value === '') b.value = km;
        }
      }
      rows[Number(box.dataset.set)] = row;
      ex.sets = rows;
      delete ex.targetReps;             // the rows carry it now
    });

    body.addEventListener('click', (e) => {
      const add = e.target.closest('.rb-add-set');
      if (add) {
        const ex = d.exercises[Number(add.dataset.ex)];
        const rows = tplSets(ex);
        rows.push({ ...(rows[rows.length - 1] || {}) });   // same target and type as the one above
        ex.sets = rows;
        delete ex.targetReps;
        haptic('tick');
        showRoutineBuilder();
        return;
      }
      const drop = e.target.closest('.rb-drop-set');
      if (drop) {
        const ex = d.exercises[Number(drop.dataset.ex)];
        const rows = tplSets(ex);
        if (rows.length <= 1) { toast('An exercise needs at least one set'); return; }
        rows.splice(Number(drop.dataset.set), 1);
        ex.sets = rows;
        delete ex.targetReps;
        haptic('tap');
        showRoutineBuilder();
        return;
      }
      const num = e.target.closest('.rb-set-num');
      if (num) {
        const ex = d.exercises[Number(num.dataset.ex)];
        ex.sets = tplSets(ex);
        delete ex.targetReps;
        openSetSheet(ex, Number(num.dataset.set), () => showRoutineBuilder());
        return;
      }
      const note = e.target.closest('.rb-note');
      if (note) { openNoteSheet(d.exercises[Number(note.dataset.ex)], () => showRoutineBuilder()); return; }
      const menu = e.target.closest('.rb-ex-menu');
      if (menu) { openRoutineExMenu(Number(menu.dataset.ex)); return; }
    });

    const rbAddAll = (ids) => {
      rbScrollTo = d.exercises.length;
      // nobody does three sets of a treadmill: one go, twenty minutes
      ids.forEach((exId) => d.exercises.push({
        exerciseId: exId,
        sets: isCardio(exId) ? [{ reps: 20 }] : [{ reps: 10 }, { reps: 10 }, { reps: 10 }],
      }));
      showRoutineBuilder();
    };
    $('#rbAdd', root).addEventListener('click', () => openExercisePicker((exId) => rbAddAll([exId]),
      { onAdd: rbAddAll, inSession: d.exercises.map((e) => e.exerciseId) }));

    $('#rbCopy', root)?.addEventListener('click', () => {
      // save what is on screen first, so the copy is of what you can see
      if (!d.name.trim()) { toast('Give the routine a name first'); return; }
      d.exercises.forEach((x) => { x.sets = tplSets(x); delete x.targetReps; });
      if (!Array.isArray(state.templates)) state.templates = [];
      const idx = state.templates.findIndex((t) => t.id === d.id);
      if (idx >= 0) state.templates[idx] = d; else state.templates.push(d);
      const made = duplicateTemplate(d.id);
      haptic('tick');
      routineDraft = null;
      closeRoutineBuilder(true);
      save(); render();
      toast('Copied as "' + made.name + '"');
    });
    $('#rbDelete', root)?.addEventListener('click', () => deleteRoutine(d.id, () => closeRoutineBuilder(true)));
    $('#rbReset', root)?.addEventListener('click', () => {
      confirmAction({
        title: 'Restore the original',
        message: 'Put "' + esc(d.name || 'this routine') + '" back the way it came with the app? Your changes to it are dropped.',
        confirm: 'Restore',
        onConfirm: () => {
          undoable('Original restored', () => {
            state.templates = (state.templates || []).filter((t) => t.id !== d.id);
          });
          closeRoutineBuilder(true);
        },
      });
    });

    $('#rbSave', root).addEventListener('click', () => {
      if (!d.name.trim()) { toast('Give the routine a name'); $('#rbName', root).focus(); return; }
      if (!d.exercises.length) { toast('Add at least one exercise'); return; }
      d.name = d.name.trim();
      d.exercises.forEach((e) => {
        e.sets = tplSets(e);
        delete e.targetReps;
        /* "8 to 6" means the same as "6 to 8", and "6 to 6" is just 6. An
           exercise switched back to a single number keeps none of it. */
        e.sets.forEach((r) => {
          if (!e.range) { delete r.repsMax; return; }
          if (r.repsMax == null) return;
          if (r.reps == null) { r.reps = r.repsMax; delete r.repsMax; return; }
          if (r.repsMax < r.reps) { const lo = r.repsMax; r.repsMax = r.reps; r.reps = lo; }
          if (r.repsMax === r.reps) delete r.repsMax;
        });
      });
      if (!Array.isArray(state.templates)) state.templates = [];
      const idx = state.templates.findIndex((t) => t.id === d.id);
      if (idx >= 0) state.templates[idx] = d; else state.templates.push(d);
      state.tplHidden = (state.tplHidden || []).filter((x) => x !== d.id);
      haptic('done');
      closeRoutineBuilder(true);
      save(); render();
      toast('Routine saved');
    });
  }

  /* One exercise, laid out exactly like the logger's card: the name and its
     muscle, then a numbered row per set. What is missing is the part you can
     only fill in on the day — the weight, and the tick. */
  function renderRoutineBlock(e, exIdx, total, ss = '') {
    const info = exerciseById(e.exerciseId);
    const prev = previousSets(e.exerciseId);
    const cardio = isCardio(e.exerciseId);
    const weighted = showsWeight(e);
    const rows = tplSets(e);
    // "8" or "8 to 10" — a choice per exercise, since it is a way of training
    // rather than something that changes set by set
    const ranged = !!e.range;
    // warm-ups are lettered, not numbered — the same rule the logger follows
    let workingNo = 0;
    const numbers = rows.map((r) => ((r.type || 'N') === 'N' ? String(++workingNo) : (r.type || 'N')));
    return `
      <div class="card ex-block rb-block${ranged ? ' is-ranged' : ''}${ss}" data-ex="${exIdx}">
        <div class="ex-head">
          <h3 class="ex-name">${e.ss ? `<span class="ss-chip">SS${e.ss}</span> ` : ''}${esc(info?.name ?? 'Unknown exercise')}
            <span class="muscle">${esc(info?.muscle ?? '')}${info?.equipment ? ' · ' + esc(info.equipment) : ''}</span>
          </h3>
          <button class="ex-remove rb-ex-menu" data-ex="${exIdx}" aria-label="Options for ${esc(info?.name ?? 'this exercise')}">
            <svg viewBox="0 0 24 24"><path d="M5 12h.01M12 12h.01M19 12h.01"/></svg>
          </button>
        </div>
        <button class="ex-line ex-note-line rb-note ${e.note ? 'has' : ''}" data-ex="${exIdx}">${e.note ? esc(e.note) : 'Add notes here…'}</button>
        ${cardio ? cardioLastLine(prev) : ''}
        <div class="set-grid ${cardio ? 'rb-cardio-grid' : 'rb-grid'}${!cardio && !weighted ? ' no-weight' : ''}">
          ${cardio
            ? '<span class="hdr">Set</span><span class="hdr">Min</span><span class="hdr">km/h</span><span class="hdr">%</span><span class="hdr">km</span><span class="hdr"></span>'
            : `<span class="hdr">Set</span><span class="hdr">Prev</span>${weighted ? `<span class="hdr">${esc(isBodyweight(e.exerciseId) ? '+' + exUnit(e) : exUnit(e))}</span>` : ''}<span class="hdr">Reps</span><span class="hdr"></span>`}
          ${rows.map((r, i) => {
            const p = prevSetFor({ sets: rows }, i, prev) || prev[prev.length - 1];
            const prevTxt = p ? (p.weight ? `${fmtNum(p.weight)}×${p.reps}` : `${p.reps}`) : '—';
            const t = r.type || 'N';
            const numBtn = `<button class="set-num rb-set-num t-${t.toLowerCase()}" data-ex="${exIdx}" data-set="${i}"
                      aria-label="Set ${numbers[i]} — change type">${numbers[i]}</button>`;
            const dropBtn = `<button class="rb-drop-set" data-ex="${exIdx}" data-set="${i}" aria-label="Remove set ${i + 1}">
                <svg viewBox="0 0 24 24"><path d="M6 12h12"/></svg>
              </button>`;
            if (cardio) {
              const box = (cls, val, ph, step, label) =>
                `<input class="set-input ${cls}" type="number" inputmode="decimal" min="0" step="${step}"
                        data-ex="${exIdx}" data-set="${i}" value="${val ?? ''}"
                        placeholder="${ph ?? '—'}" aria-label="${label}, set ${i + 1}">`;
              return `
            <div class="set-row" data-set="${i}">
              ${numBtn}
              ${box('rb-min', r.reps, p?.reps, '1', 'Minutes')}
              ${box('rb-kmh', r.kmh, p?.kmh, '0.1', 'Speed km/h')}
              ${box('rb-incl', r.incl, p?.incl, '0.5', 'Incline percent')}
              ${box('rb-km', r.weight, p?.weight != null ? fmtNum(p.weight) : null, '0.1', 'Distance km')}
              ${dropBtn}
            </div>`;
            }
            return `
            <div class="set-row" data-set="${i}">
              ${numBtn}
              <span class="set-prev">${prevTxt}</span>
              ${weighted ? `<div class="w-cell">
                <input class="set-input rb-w" type="number" inputmode="decimal" min="0" step="0.5"
                       data-ex="${exIdx}" data-set="${i}" value="${toExUnit(r.weight, e) ?? ''}"
                       placeholder="${p?.weight != null ? fmtNum(toExUnit(p.weight, e)) : '—'}"
                       aria-label="Planned weight in ${exUnit(e)}, set ${i + 1} — optional">
                ${exUnit(e) !== unit() && r.weight != null
                  ? `<i class="w-conv">${fmtNum(r.weight)} ${esc(unit())}</i>` : ''}
              </div>` : ''}
              <div class="rb-reps-cell">
                <input class="set-input rb-rep" type="number" inputmode="numeric" min="1" max="100"
                       data-ex="${exIdx}" data-set="${i}" value="${r.reps ?? ''}"
                       placeholder="${p?.reps ?? '—'}" aria-label="Target ${cardio ? 'minutes' : 'reps'}, set ${i + 1}">
                ${ranged ? `<span class="rb-dash" aria-hidden="true">–</span>
                <input class="set-input rb-repmax" type="number" inputmode="numeric" min="1" max="100"
                       data-ex="${exIdx}" data-set="${i}" value="${r.repsMax ?? ''}"
                       placeholder="+" aria-label="Up to how many ${cardio ? 'minutes' : 'reps'}, set ${i + 1}">` : ''}
              </div>
              ${dropBtn}
            </div>`;
          }).join('')}
        </div>
        <button class="chip-btn rb-add-set" data-ex="${exIdx}">+ Add set</button>
      </div>`;
  }

  /* Same menu the logger gives an exercise, minus the parts that only mean
     something once you are lifting. */
  function openRoutineExMenu(exIdx) {
    const d = routineDraft;
    const ex = d.exercises[exIdx];
    if (!ex) return;
    const name = exerciseById(ex.exerciseId)?.name ?? 'Exercise';
    openSheet(name, `
      <div class="menu-list">
        <button class="menu-item" data-act="up" ${exIdx === 0 ? 'disabled' : ''}>${MI.up}Move up</button>
        <button class="menu-item" data-act="down" ${exIdx === d.exercises.length - 1 ? 'disabled' : ''}>${MI.down}Move down</button>
        <button class="menu-item" data-act="note">${MI.note}${ex.note ? 'Edit note' : 'Add note'}</button>
        ${isCardio(ex.exerciseId) ? '' : `<button class="menu-item" data-act="range">${MI.range}${ex.range ? 'Just one rep number' : 'Aim for a rep range (6–8)'}</button>`}
        ${isBodyweight(ex.exerciseId) ? `<button class="menu-item" data-act="wt">${MI.weight}${showsWeight(ex) ? 'No added weight' : 'I add weight to this'}</button>` : ''}
        ${showsWeight(ex) && !isCardio(ex.exerciseId) ? `<button class="menu-item" data-act="unit">${MI.unit}${exUnit(ex) === unit() ? 'This machine is in ' + OTHER_UNIT() : 'Back to ' + unit()}</button>` : ''}
        ${ex.ss ? '<button class="menu-item" data-act="ssbreak">' + MI.link + 'Remove from superset</button>'
          : exIdx < d.exercises.length - 1 ? '<button class="menu-item" data-act="ss">' + MI.link + 'Superset with next exercise</button>' : ''}
        <button class="menu-item" data-act="replace">${MI.swap}Replace exercise</button>
        ${showsWeight(ex) && !isCardio(ex.exerciseId) ? '<button class="menu-item" data-act="warmup">' + MI.warm + 'Add warm-up sets</button>' : ''}
        ${showsWeight(ex) && !isCardio(ex.exerciseId) ? '<button class="menu-item" data-act="plates">' + MI.weight + 'Plate calculator</button>' : ''}
        <button class="menu-item" data-act="detail">${MI.chart}Records &amp; history</button>
        <button class="menu-item danger" data-act="remove">${MI.bin}Remove from routine</button>
      </div>`, (body) => {
      body.addEventListener('click', (evt) => {
        const b = evt.target.closest('button[data-act]');
        if (!b || b.disabled) return;
        const act = b.dataset.act;
        if (act === 'replace') {
          closeSheetNow();
          openExercisePicker((exId) => {
            const was = ex.exerciseId;
            ex.exerciseId = exId;
            if (was !== exId) {
              ex.sets = tplSets(ex).map((r) => {
                const { weight, kmh, incl, ...rest } = r;
                return isCardio(exId) !== isCardio(was) ? {} : rest;
              });
              delete ex.targetReps;
            }
            showRoutineBuilder();
          });
          return;
        }
        if (act === 'note') { closeSheetNow(); openNoteSheet(ex, () => showRoutineBuilder()); return; }
        if (act === 'warmup') {
          closeSheetNow();
          ex.sets = tplSets(ex);
          delete ex.targetReps;
          openWarmupSheet(ex, () => showRoutineBuilder());
          return;
        }
        if (act === 'plates') { closeSheetNow(); openPlateCalc(); return; }
        if (act === 'detail') { closeSheetNow(); openExerciseDetail(ex.exerciseId); return; }
        if (act === 'ss') {
          const next = d.exercises[exIdx + 1];
          ex.ss = next.ss ?? (Math.max(0, ...d.exercises.map((x) => x.ss || 0)) + 1);
          next.ss = ex.ss;
        }
        if (act === 'ssbreak') delete ex.ss;
        if (act === 'range') { if (ex.range) delete ex.range; else ex.range = true; }
        if (act === 'unit') {
          const other = exUnit(ex) === unit() ? OTHER_UNIT() : unit();
          delete ex.wu;
          setExPref(ex.exerciseId, { wu: other === unit() ? null : other });
          save();
        }
        if (act === 'wt') {
          const on = showsWeight(ex);
          delete ex.wt;
          setExPref(ex.exerciseId, { wt: !on });
          if (on) { tplSets(ex).forEach((r) => delete r.weight); ex.sets = tplSets(ex); }
          save();
        }
        if (act === 'up' && exIdx > 0) d.exercises.splice(exIdx - 1, 0, d.exercises.splice(exIdx, 1)[0]);
        if (act === 'down' && exIdx < d.exercises.length - 1) d.exercises.splice(exIdx + 1, 0, d.exercises.splice(exIdx, 1)[0]);
        if (act === 'remove') d.exercises.splice(exIdx, 1);
        haptic('tap');
        closeSheet();
        showRoutineBuilder();
      });
    });
  }

  /* -------- exercise picker sheet -------- */

  /* Alternatives for an exercise: others that work the same muscles, the
     ones sharing its main muscles first (a shared main muscle counts double
     a helper), then the ones he has done before. */
  function similarExercises(exId, equipment) {
    const me = exerciseMuscles(exId);
    if (!me.p.length) return [];
    const done = new Set(state.workouts.flatMap((w) => w.exercises.map((e) => e.exerciseId)));
    return allExercises()
      .filter((e) => e.id !== exId && !isCardio(e.id) && (!equipment || e.equipment === equipment))
      .map((e) => {
        const m = exerciseMuscles(e.id);
        // shared main muscles count most; main muscles the original does not
        // lean on count against (dips are a triceps lift as much as a chest one)
        const score = m.p.filter((x) => me.p.includes(x)).length * 2
          + m.s.filter((x) => me.s.includes(x) || me.p.includes(x)).length * 0.5
          - m.p.filter((x) => !me.p.includes(x)).length * 1
          + (done.has(e.id) ? 0.25 : 0);
        return { e, score, mainShared: m.p.some((x) => me.p.includes(x)) };
      })
      .filter((x) => x.mainShared)
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)
      .map((x) => x.e);
  }

  /* What the search box compares: "pull up", "pullup" and "Pull-Up" are one
     word to him, and so are "db" and "dumbbell". */
  const PICK_WORDS = { db: 'dumbbell', bb: 'barbell', bw: 'bodyweight', rdl: 'romanian', ohp: 'overhead' };
  const pickPlain = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  function searchExercises(q) {
    const words = pickPlain(q).split(' ').filter(Boolean).map((x) => PICK_WORDS[x] || x);
    const typed = pickPlain(q);
    if (!words.length) return allExercises();
    const rank = (e) => (pickPlain(e.name).startsWith(typed) ? 0 : pickPlain(e.name).includes(typed) ? 1 : 2);
    return allExercises().filter((e) => {
      const hay = pickPlain(e.name + ' ' + e.muscle + ' ' + e.equipment);
      const tight = hay.replace(/ /g, '');
      return words.every((x) => hay.includes(x) || tight.includes(x));
    }).map((e, i) => ({ e, r: rank(e), i })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.e);
  }

  /* Pick an exercise. Tapping a row takes it and closes; with `onAdd` the
     circle on the right collects several first. `replacing` = the exercise
     being swapped out; `inSession` = what is already there. */
  function openExercisePicker(onPick, opts = {}) {
    const replacing = opts.replacing || null;
    const multi = !!opts.onAdd && !replacing;
    const here = opts.inSession || [];
    const picked = [];
    let equip = '', group = '';
    // what he lifted last time he did each one, newest session first
    const last = new Map();
    state.workouts.forEach((w) => { if (!w.home) w.exercises.forEach((x) => { if (!last.has(x.exerciseId) && x.sets.some((s) => s.done)) last.set(x.exerciseId, x.sets.filter((s) => s.done)); }); });
    const lastText = (e) => {
      const sets = last.get(e.id);
      if (!sets) return '';
      if (isCardio(e.id)) return cardioText({ reps: sets[sets.length - 1].reps, kmh: sets[sets.length - 1].kmh });
      const b = sets.reduce((a, s) => (setMass(s) > setMass(a) ? s : a));
      return timedText(b) || (b.weight ? fmtNum(b.weight) + ' ' + unit() + ' × ' + b.reps : b.reps ? b.reps + ' reps' : '');
    };
    const row = (e, sub) => '<div class="lib-item pick-row' + (picked.includes(e.id) ? ' is-picked' : '') + '" data-pick="' + esc(e.id) + '" role="button" tabindex="0"><div>' +
      '<div class="li-name">' + esc(e.name) + '</div><div class="li-sub">' + sub.filter(Boolean).map(esc).join(' · ') + '</div></div>' +
      (multi ? '<button class="pick-tick" data-tick="' + esc(e.id) + '" aria-pressed="' + picked.includes(e.id) + '" aria-label="Select ' + esc(e.name) + '"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.5 12.5 10 17 18.5 7"/></svg></button>' : '') + '</div>';
    const subFor = (e, muscle) => [here.includes(e.id) ? 'In this session' : '', muscle ? e.muscle : '', e.equipment, lastText(e)];
    const title = (t) => '<div class="lib-group-title">' + esc(t) + '</div>';

    const suggestHtml = () => {
      if (replacing) {
        const list = similarExercises(replacing, equip);
        const equips = [...new Set(similarExercises(replacing, '').map((e) => e.equipment))];
        return title('Same muscles') +
          (equips.length > 1 ? '<div class="sim-chips">' + ['', ...equips].map((q) => '<button class="chip-btn sim-chip' + (q === equip ? ' on' : '') +
            '" data-eq="' + esc(q) + '">' + esc(q || 'Any') + '</button>').join('') + '</div>' : '') +
          (list.length ? list.map((e) => row(e, [e.equipment,
            exerciseMuscles(e.id).p.map((x) => MUSCLE_NAMES[x]).filter(Boolean).slice(0, 2).join(', ')])).join('')
            : '<p class="empty-note" style="padding:10px">Nothing with that equipment.</p>');
      }
      if (!multi) return '';
      const from = here[here.length - 1];
      const near = from ? similarExercises(from, '').filter((e) => !here.includes(e.id)).slice(0, 3) : [];
      const recent = [...last.keys()].filter((id) => !here.includes(id) && !near.some((e) => e.id === id)).map(exerciseById).filter(Boolean).slice(0, 5);
      return (near.length ? title('Same muscles as ' + exerciseById(from).name) + near.map((e) => row(e, subFor(e))).join('') : '') +
        (recent.length ? title('Recent') + recent.map((e) => row(e, subFor(e))).join('') : '');
    };
    const listHtml = (q) => {
      const items = searchExercises(q).filter((e) => !group || e.muscle === group);
      if (!items.length) return '<p class="empty-note">Nothing called “' + esc(q.trim()) + '”' + (group ? ' in ' + esc(group) : '') + '.</p>';
      if (q.trim()) return items.map((e) => row(e, subFor(e, true))).join('');
      return MUSCLE_GROUPS.map((g) => {
        const inG = items.filter((e) => e.muscle === g);
        // the ones he does lead their group
        inG.sort((a, b) => last.has(b.id) - last.has(a.id));
        return inG.length ? title(g) + inG.map((e) => row(e, subFor(e))).join('') : '';
      }).join('');
    };

    openSheet(replacing ? 'Replace exercise' : multi ? 'Add exercises' : 'Add exercise', `
      <div class="pick-head">
        <input class="search-field" id="pickSearch" type="search" placeholder="Search exercises" autocomplete="off" enterkeyhint="search">
        ${replacing ? '' : '<div class="sim-chips" id="pickGroups">' + ['', ...MUSCLE_GROUPS].map((g) => `<button class="chip-btn sim-chip${g ? '' : ' on'}" data-mg="${esc(g)}">${esc(g || 'All')}</button>`).join('') + '</div>'}
      </div>
      <div id="pickSim">${suggestHtml()}</div>
      <div id="pickList">${replacing ? '<div class="lib-group-title lib-all">Everything</div>' : ''}${listHtml('')}</div>
      <button class="btn btn-quiet" id="newCustom" style="margin-top:8px">+ New custom exercise</button>
      ${multi ? '<div class="pick-foot" hidden><button class="btn btn-primary" id="pickAdd"></button></div>' : ''}
    `, (body) => {
      body.closest('.sheet').classList.add('pick-sheet');
      const search = $('#pickSearch', body);
      const list = $('#pickList', body);
      const sim = $('#pickSim', body);
      const custom = $('#newCustom', body);
      const paint = () => {
        const q = search.value.trim();
        list.innerHTML = listHtml(search.value);
        sim.hidden = !!q || !!group;          // a search is for something specific
        custom.textContent = q ? '+ Create “' + q + '”' : '+ New custom exercise';
        body.scrollTop = 0;
      };
      const take = (ids) => {
        closeSheetNow();
        if (ids.length > 1) opts.onAdd(ids); else onPick(ids[0]);
        // if the pick handler didn't open a follow-up sheet, release the history entry
        if (!document.querySelector('#sheetRoot').children.length) closeSheet();
      };
      const toggle = (id) => {
        const at = picked.indexOf(id);
        if (at >= 0) picked.splice(at, 1); else picked.push(id);
        haptic('tap');
        $$('[data-pick]', body).forEach((el) => {
          const on = picked.includes(el.dataset.pick);
          el.classList.toggle('is-picked', on);
          $('.pick-tick', el)?.setAttribute('aria-pressed', on);
        });
        $('.pick-foot', body).hidden = !picked.length;
        $('#pickAdd', body).textContent = 'Add ' + plural(picked.length, 'exercise');
      };
      search.addEventListener('input', paint);
      body.addEventListener('click', (e) => {
        const chip = e.target.closest('[data-eq]');
        if (chip) { equip = chip.dataset.eq; sim.innerHTML = suggestHtml(); return; }
        const mg = e.target.closest('[data-mg]');
        if (mg) {
          group = mg.dataset.mg;
          $$('[data-mg]', body).forEach((b) => b.classList.toggle('on', b === mg));
          paint();
          return;
        }
        if (e.target.closest('#pickAdd')) { take(picked); return; }
        const tick = e.target.closest('[data-tick]');
        if (tick) { toggle(tick.dataset.tick); return; }
        const item = e.target.closest('[data-pick]');
        if (!item) return;
        // once he is collecting, the whole row collects
        if (picked.length) toggle(item.dataset.pick); else take([item.dataset.pick]);
      });
      custom.addEventListener('click', () => openCustomExerciseForm(onPick, search.value.trim(), group));
    });
  }

  function openCustomExerciseForm(onPick, name = '', muscle = '') {
    openSheet('New exercise', `
      <div class="field"><label for="ceName">Name</label><input id="ceName" type="text" placeholder="e.g. Landmine Press" value="${esc(name)}"></div>
      <div class="field"><label for="ceMuscle">Muscle group</label>
        <select id="ceMuscle">${MUSCLE_GROUPS.map((g) => `<option${g === muscle ? ' selected' : ''}>${esc(g)}</option>`).join('')}</select>
      </div>
      <div class="field"><label for="ceEquip">Equipment</label>
        <select id="ceEquip">${['Barbell', 'Dumbbell', 'Machine', 'Cable', 'Bodyweight', 'Other'].map((g) => `<option>${esc(g)}</option>`).join('')}</select>
      </div>
      <button class="btn btn-primary" id="ceSave">Add exercise</button>
    `, (body) => {
      $('#ceSave', body).addEventListener('click', () => {
        const name = $('#ceName', body).value.trim();
        if (!name) { toast('Give it a name'); return; }
        const ex = {
          id: 'custom-' + uid(),
          name,
          muscle: $('#ceMuscle', body).value,
          equipment: $('#ceEquip', body).value,
          custom: true,
        };
        state.customExercises.push(ex);
        save(); closeSheet();
        if (onPick) onPick(ex.id); else render();
        toast('Exercise added');
      });
    });
  }



  /* ================= HABITS TAB ================= */

  const HABIT_ICONS = {
    dumbbell: '<path d="M6.5 7.5v9M3.5 9.5v5M17.5 7.5v9M20.5 9.5v5M6.5 12h11"/>',
    steps: '<path d="M3.5 12.4h3.6l2.3-5.8 3.9 11.2 2.2-5.4h4.9"/>',
    book: '<path d="M12 7.6C10.8 6 8.9 5.2 6 5.2H4v13h2.6c2.4 0 4.2.6 5.4 1.6 1.2-1 3-1.6 5.4-1.6H20v-13h-2c-2.9 0-4.8.8-6 2.4ZM12 7.6v12.2"/>',
    sleep: '<path d="M19.6 14.4A7.6 7.6 0 0 1 9.6 4.4a7.6 7.6 0 1 0 10 10Z"/>',
    water: '<path d="M12 3.6c3.1 3.6 5.3 6.1 5.3 8.8a5.3 5.3 0 1 1-10.6 0c0-2.7 2.2-5.2 5.3-8.8Z"/>',
    toothbrush: '<g transform="rotate(-30 12 12.4)"><path d="M8.4 8.2h7.2v2.8a1.8 1.8 0 0 1-1.8 1.8h-3.6a1.8 1.8 0 0 1-1.8-1.8Z"/><path d="M9.3 8.2V4.6M12 8.2V4.2M14.7 8.2V4.6"/><path d="M12 12.8v7.2"/></g>',
    run: '<path d="M14.2 5.4a1.4 1.4 0 1 0 0-2.8 1.4 1.4 0 0 0 0 2.8ZM10.2 21l2.3-5.2-2.6-2.4.9-4.6-3.1 1.9-1.9 2.4M13.9 9.9l2.3 2.2 3.1-.6M10.7 7.4l3.4-1.2 2.1 2.6"/>',
    sun: '<path d="M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10ZM12 2.6v1.8M12 19.6v1.8M2.6 12h1.8M19.6 12h1.8M5.3 5.3l1.3 1.3M17.4 17.4l1.3 1.3M18.7 5.3l-1.3 1.3M6.6 17.4l-1.3 1.3"/>',
    heart: '<path d="M12 20.2C8.4 17.6 4.4 14.4 4.4 10.6a3.9 3.9 0 0 1 7.6-1.4 3.9 3.9 0 0 1 7.6 1.4c0 3.8-4 7-7.6 9.6Z"/>',
    timer: '<path d="M12 21.2a8.1 8.1 0 1 0 0-16.2 8.1 8.1 0 0 0 0 16.2ZM12 9.2v4l2.6 1.6M9.4 2.6h5.2"/>',
    flame: '<path d="M12 3.2c.7 3.1 3.4 4.4 3.4 7.4 0 1-.4 2-1.2 2.8.5-1.7-.6-3.1-1.7-3.9.2 2.3-1.4 3.5-2.3 4.8-1.7 2.2.2 5.5 3.4 5.5 3.1 0 5.4-2.4 5.4-5.4 0-4.9-4.3-7.9-7-11.2Z"/>',
    pen: '<path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17Z"/>',
    check: '<path d="M5 12.6 10 17.6 19 6.8"/>',
    brain: '<path d="M9.5 4.5A2.6 2.6 0 0 0 7 7.1a2.5 2.5 0 0 0-1.4 4.4A2.6 2.6 0 0 0 7.3 16c.2 1.6 1.3 2.7 2.9 2.7.9 0 1.6-.4 1.8-1V5.9c-.4-.9-1.3-1.4-2.5-1.4ZM14.5 4.5A2.6 2.6 0 0 1 17 7.1a2.5 2.5 0 0 1 1.4 4.4A2.6 2.6 0 0 1 16.7 16c-.2 1.6-1.3 2.7-2.9 2.7-.9 0-1.6-.4-1.8-1"/>',
    money: '<path d="M12 4v16M15.6 8c-.6-1.1-1.9-1.8-3.6-1.8-2.1 0-3.5 1-3.5 2.6 0 3.7 7.2 2.1 7.2 5.8 0 1.7-1.6 2.8-3.8 2.8-1.9 0-3.3-.7-3.9-2"/>',
  };
  const HABIT_ICON_KEYS = Object.keys(HABIT_ICONS);
  const habitIcon = (key) => '<svg viewBox="0 0 24 24" aria-hidden="true">' + (HABIT_ICONS[key] || HABIT_ICONS.check) + '</svg>';

  let habitMonthOffset = 0;   // 0 = this month
  let habitReorder = false;   // rows show move handles instead of their action

  /* Swap a habit with its neighbour. habitsList() hides archived ones, so the
     move works on the visible order and writes back to the real array. */
  function moveHabit(id, dir) {
    const visible = habitsList();
    const at = visible.findIndex((h) => h.id === id);
    const to = at + dir;
    if (at < 0 || to < 0 || to >= visible.length) return;
    const a = state.habits.indexOf(visible[at]);
    const b = state.habits.indexOf(visible[to]);
    [state.habits[a], state.habits[b]] = [state.habits[b], state.habits[a]];
    save(); render();
  }

  /* a habit can fill itself in from what the app already knows — a workout you
     finished, a weigh-in, the protein you ate — instead of a manual tick */
  const HABIT_SOURCES = {
    workout: { label: 'A workout is logged', type: 'check', unit: '', tab: 'workout' },
    weight:  { label: 'Bodyweight is logged', type: 'check', unit: '', tab: 'weight' },
    protein: { label: 'Protein eaten', type: 'count', unit: 'g', tab: 'meals' },
    kcal:    { label: 'Calories eaten', type: 'count', unit: 'kcal', tab: 'meals' },
  };
  function habitAuto(h, key) {
    switch (h.source) {
      // a fresh start writes the days you trained into the log before the history goes
      case 'workout': return state.workouts.some((w) => dateKey(new Date(w.startedAt)) === key) || ((state.habitLog || {})[key] || {})[h.id] ? 1 : 0;
      case 'weight': return weightOn(key) ? 1 : 0;
      case 'protein': return Math.round(dayTotals(key).protein);
      case 'kcal': return Math.round(dayTotals(key).kcal);
      default: return null;
    }
  }
  function habitsList() { return (state.habits || []).filter((h) => !h.archived); }
  function habitById(id) { return (state.habits || []).find((h) => h.id === id); }
  function habitType(h) { return (h.source && HABIT_SOURCES[h.source]) ? HABIT_SOURCES[h.source].type : h.type; }
  function habitUnit(h) { return (h.source && HABIT_SOURCES[h.source]) ? HABIT_SOURCES[h.source].unit : (h.unit || ''); }
  function habitValue(id, key = dateKey()) {
    const h = habitById(id);
    if (h && h.source) {
      const v = habitAuto(h, key);
      if (v != null) return v;
    }
    return ((state.habitLog || {})[key] || {})[id] || 0;
  }
  function habitTarget(h) {
    // linked habits follow the goal they mirror, so changing it in one place is enough
    if (h.source === 'protein') return state.nutrition.targets.protein || 1;
    if (h.source === 'kcal') return state.nutrition.targets.kcal || 1;
    return habitType(h) === 'check' ? 1 : (h.target || 1);
  }
  function habitDone(h, key = dateKey()) {
    if (h.source === 'kcal') { const d = dayTotals(key); return kcalOnTarget(d.kcal, d.protein); }
    return habitValue(h.id, key) >= habitTarget(h);
  }
  /* Almost there is worth saying here too. A habit that mirrors a macro uses
     the same margin the nutrition page does, so 166 of 170 g reads the same
     in both places; anything else is within a twentieth of its target. */
  function habitNear(h, key = dateKey()) {
    if (habitType(h) === 'check') return false;
    const target = habitTarget(h);
    const val = habitValue(h.id, key);
    if (!target || val >= target || val <= 0) return false;
    const margin = h.source === 'kcal' ? NEAR_KCAL
      : h.source === 'protein' ? NEAR_G
      : Math.max(1, target * 0.05);
    return target - val <= margin;
  }
  function setHabitValue(id, val, key = dateKey()) {
    if (!state.habitLog) state.habitLog = {};
    const day = state.habitLog[key] || (state.habitLog[key] = {});
    if (val > 0) day[id] = val; else delete day[id];
    if (!Object.keys(day).length) delete state.habitLog[key];
  }
  // consecutive days ending today (or yesterday, if today isn't logged yet)
  /* A habit is not owed every day. 'daily' is every day, 'plan' follows the
     weekly workout plan (so rest days are excused), and 'days' is whichever
     weekdays you pick. A day a habit isn't due can never break its streak. */
  function habitDueOn(h, key = dateKey()) {
    if (h.source === 'workout' && isRestDay(key)) return false;     // rested on purpose: excused, never missed
    const idx = (new Date(key + 'T12:00:00').getDay() + 6) % 7;   // 0 = Monday
    const mode = h.due || 'daily';
    if (mode === 'plan') {
      if (!(state.schedule || []).some(Boolean)) return true;     // no plan yet
      const planned = plannedFor(idx);
      return !!planned && !planned.rest;
    }
    if (mode === 'days') return !(Array.isArray(h.days) && h.days[idx] === false);
    return true;
  }
  const habitsDueOn = (key = dateKey()) => habitsList().filter((h) => habitDueOn(h, key));
  /* -------- habit reminders --------
     A repeating alarm cannot skip a day you already did, so each reminder is
     booked one at a time for the next seven days it is due — and today's is
     left out once the habit is done. Re-booked whenever that list changes
     (a tick, an edit, a new day), which is cheap: nothing is touched if it
     came out the same as last time. Ids 9100–9799, on their own channel. */
  const REMIND_BASE = 9100;
  let remindSig = null, remindTimer = null;
  function plannedReminders() {
    const out = [];
    habitsList().forEach((h, hi) => {
      if (!h.remind || hi >= 99) return;
      const [hh, mm] = h.remind.split(':').map(Number);
      for (let d = 0; d < 7; d++) {
        const day = new Date(); day.setDate(day.getDate() + d); day.setHours(hh, mm, 0, 0);
        const key = dateKey(day);
        if (!habitDueOn(h, key)) continue;
        if (d === 0 && (habitDone(h, key) || day.getTime() <= Date.now())) continue;
        out.push({ id: REMIND_BASE + hi * 7 + d, at: day.getTime(), title: h.name,
          body: habitType(h) === 'count' ? 'Today: ' + fmtNum(habitTarget(h)) + ' ' + (habitUnit(h) || '') : 'Not ticked yet today' });
      }
    });
    /* The Planner's one reminder, off until he asks for it: close the day. It
       is left out on a day already closed. The last seven ids are its own. */
    let lf = {};
    try { lf = life(); } catch (e) { /* nothing to remind about */ }
    if (lf.remind && lf.remind.on) {
      const [hh, mm] = String(lf.remind.time || '21:00').split(':').map(Number);
      for (let d = 0; d < 7; d++) {
        const day = new Date(); day.setDate(day.getDate() + d); day.setHours(hh, mm, 0, 0);
        const key = dateKey(day);
        if (lf.reflections[key] || day.getTime() <= Date.now()) continue;
        out.push({ id: REMIND_BASE + 693 + d, at: day.getTime(), title: 'Close the day', body: 'How it felt, and one line' });
      }
    }
    return out;
  }
  /* A focus session ends on time with the phone locked too: its end is booked
     like the rest timer's, on the same loud channel, and dropped when it is
     paused, ended or done. */
  const FOCUS_NOTE_ID = 8803;
  let focusNoteAt = 0;
  async function syncFocusNote() {
    const LN = nativePlugin('LocalNotifications');
    if (!LN || !native()) return;
    let run = null;
    try { run = life().focusRun; } catch (e) { return; }
    const at = run && run.pausedLeft == null && run.endAt > Date.now() ? run.endAt : 0;
    if (at === focusNoteAt) return;
    focusNoteAt = at;
    try {
      await LN.cancel({ notifications: [{ id: FOCUS_NOTE_ID }] }).catch(() => {});
      if (!at) return;
      const perm = await LN.requestPermissions();
      if (perm.display !== 'granted' || focusNoteAt !== at) return;
      await LN.schedule({ notifications: [{ id: FOCUS_NOTE_ID, title: 'Focus session done', body: run.min + ' minutes, kept',
        schedule: { at: new Date(at), allowWhileIdle: true }, smallIcon: 'ic_stat_bela', channelId: 'rest', autoCancel: true }] });
    } catch (e) { focusNoteAt = 0; }
  }
  function syncReminders() {
    syncFocusNote();
    clearTimeout(remindTimer);
    remindTimer = setTimeout(async () => {
      const LN = nativePlugin('LocalNotifications');
      if (!LN || !native()) return;
      const list = plannedReminders();
      const sig = JSON.stringify(list.map((x) => [x.id, x.at, x.title]));
      if (sig === remindSig) return;
      remindSig = sig;
      try {
        const perm = await LN.checkPermissions();
        await LN.cancel({ notifications: Array.from({ length: 700 }, (_, i) => ({ id: REMIND_BASE + i })) }).catch(() => {});
        if (perm.display !== 'granted' || !list.length) return;
        await LN.schedule({ notifications: list.map((x) => ({
          id: x.id, title: x.title, body: x.body, schedule: { at: new Date(x.at), allowWhileIdle: true },
          smallIcon: 'ic_stat_bela', channelId: 'habits', autoCancel: true,
        })) });
      } catch (e) { remindSig = null; /* try again next time */ }
    }, 600);
  }


  /* Streak protection: one missed day in a week (Monday to Sunday) does not
     break a streak — it is passed over, not counted. A second miss in the same
     week does. Life happens once a week; twice is a pattern. Settings can
     turn it off. */
  const weekOf = (d) => dateKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)));
  function habitStreakInfo(h) {
    const d = new Date();
    const protect = state.settings.streakFreeze !== false;
    // today only ends the streak once it is actually due and still undone
    if (habitDueOn(h, dateKey(d)) && !habitDone(h, dateKey(d))) d.setDate(d.getDate() - 1);
    let count = 0;
    const saved = [];
    const usedWeeks = new Set();
    let pending = null;                    // a miss waiting to see if the streak goes on past it
    for (let i = 0; i < 400; i++) {
      const key = dateKey(d);
      if (habitDueOn(h, key)) {
        if (habitDone(h, key)) {
          if (pending) { saved.push(pending); pending = null; }
          count++;
        } else {
          const wk = weekOf(d);
          if (!protect || pending || usedWeeks.has(wk) || !count) break;
          usedWeeks.add(wk);
          pending = key;
        }
      }
      d.setDate(d.getDate() - 1);
    }
    return { count, saved };
  }
  const habitStreak = (h) => habitStreakInfo(h).count;
  function habitsDone(key = dateKey()) {
    const due = habitsDueOn(key);
    return { done: due.filter((h) => habitDone(h, key)).length, total: due.length };
  }
  // compact cell text: 10000 -> 10k, 6400 -> 6.4k
  function habitShort(v) {
    if (v >= 10000) return Math.round(v / 1000) + 'k';
    if (v >= 1000) return (v / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
    return String(Math.round(v * 10) / 10);
  }
  function habitRing(h, key) {
    const frac = Math.min(1, habitValue(h.id, key) / habitTarget(h));
    const near = frac < 1 && habitNear(h, key);
    const r = 15.5, C = 2 * Math.PI * r;
    // a full ring goes green, the same as everywhere else a day is finished;
    // one nearly full takes the held-back green the macros use
    return '<svg class="hb-ring-svg' + (frac >= 1 ? ' is-full' : near ? ' is-near' : '') + '" viewBox="0 0 36 36" aria-hidden="true">' +
      '<circle cx="18" cy="18" r="' + r + '" fill="none" stroke="var(--surface-2)" stroke-width="2.6"/>' +
      '<circle cx="18" cy="18" r="' + r + '" fill="none" stroke="' + (frac >= 1 ? 'var(--done)' : near ? 'var(--near)' : 'var(--ink-1)') + '" stroke-width="2.6" stroke-linecap="round"' +
      ' stroke-dasharray="' + C.toFixed(1) + '" stroke-dashoffset="' + (C * (1 - frac)).toFixed(1) + '" transform="rotate(-90 18 18)"/></svg>';
  }
  // the tick that sits inside a finished ring, so a counted habit reads as
  // done at a glance rather than as a circle that happens to be full
  const habitTick = '<svg class="hb-tick" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.6 10 17.6 19 6.8"/></svg>';

  /* ---------------- the coach (16.15) ----------------
     The analysis lives in js/coach-engine.js (pure). Here it is fed the
     app's data and drawn: today's readiness, the weekly check-in, nutrition
     (weight trend, measured maintenance, the calorie and protein goals) and
     training (volume per muscle against its landmarks, every lift's trend,
     plateaus with the fix that fits their cause). Every finding has its why
     one tap away, and the ones that can be done in a tap have a button. */
  const COACH = window.BelaCoach;
  let coachCache = null;
  function coachIntake(days = 42) {
    const out = {};
    const from = dateKey(dayWithOffset(-days));
    state.nutrition.meals.forEach((m) => { if (m.date >= from && !out[m.date]) out[m.date] = dayTotals(m.date); });
    return out;
  }
  // sleep hours by date, from the habit Health Connect fills (if it keeps hours)
  function coachSleep() {
    const id = (state.settings.health || {}).sleep;
    const h = id && habitById(id);
    if (!h || habitType(h) === 'check') return {};
    const out = {};
    Object.entries(state.habitLog || {}).forEach(([k, d]) => { if (d && d[h.id] > 0) out[k] = Number(d[h.id]); });
    return out;
  }
  /* ---- the coach and the goals (17.1, 18.0) ----
     The goals he set decide what the coach puts first, and a finding can
     become a task in the Planner. No goals: nothing changes. */
  function goalServedBy(f) {
    return openGoals().find((g) => {
      if (g.metric === 'weight') return ['kcal', 'rate'].includes(f.key);
      if (g.metric === 'protein') return ['protein-days', 'protein', 'spread'].includes(f.key);
      if (g.metric === 'workouts') return f.key === 'consistency';
      if (g.metric === 'e1rm') return f.lift === g.ref || f.key === 'up-' + g.ref ||
        (f.muscles || (f.muscle ? [f.muscle] : [])).some((m) => (exerciseMuscles(g.ref).p || []).includes(m));
      return false;
    }) || null;
  }
  function withGoal(f) { const g = goalServedBy(f); return g ? { ...f, goal: { id: g.id, title: g.title } } : f; }
  /* Four muscles short of sets are one thing to change, not four, and when
     the back is among them "pull more" is the same advice again. */
  function oncePerCause(list) {
    const low = list.filter((f) => f.muscle && f.key.startsWith('vol-') && /^Below/.test(f.body));
    if (low.length < 2) return list;
    const names = low.map((f, i) => { const n = MUSCLE_NAMES[f.muscle] || f.muscle; return i ? n.toLowerCase() : n; });
    const said = names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
    const pulling = low.some((f) => ['lats', 'upper-back'].includes(f.muscle));
    const one = { ...low[0], key: 'vol-low', muscle: null, muscles: low.map((f) => f.muscle), title: said + ' need more sets',
      body: 'Each is below the weekly sets where growth reliably starts. Add a few hard sets for each, over two sessions.' +
        (pulling && list.some((f) => f.key === 'balance') ? ' It would also balance your pushing.' : '') };
    return [one, ...list.filter((f) => !low.includes(f) && !(pulling && f.key === 'balance'))];
  }
  /* What to write on the task: something to do, not something to know. */
  function planTitle(f) {
    const P = state.nutrition.targets.protein;
    const low = (m) => (MUSCLE_NAMES[m] || m).toLowerCase();
    if (f.key === 'vol-low') return 'Add sets for ' + f.muscles.map(low).join(', ');
    if (f.muscle) return (/^Past/.test(f.body) ? 'Trim sets for ' : 'Add sets for ') + low(f.muscle);
    if (f.lift) return (exerciseById(f.lift)?.name ?? 'Lift') + ': ' + (/lighter week/.test(f.body) ? 'take a lighter week' : (f.body.split('sessions. ')[1] || 'change the plan').replace(/\.$/, '').replace(/^./, (c) => c.toLowerCase()));
    return { 'protein-days': 'Reach ' + P + ' g of protein today', spread: 'Plan three meals with protein', balance: 'Add a row or a pulldown',
      laterals: 'Add lateral raises to a routine', rate: 'Check portions against the calorie goal', consistency: 'Pick the days to train this week',
      effort: 'Judge effort on every working set', rir: 'Finish sets with 1 to 2 reps left', rpe: 'Finish sets at RPE 8 to 9' }[f.key] || f.title;
  }
  // late in the week a change to the training starts on Monday; food starts today
  function planDate(f) { return f.area === 'training' && (new Date().getDay() + 6) % 7 >= 4 ? weekMondayKey(1) : dateKey(); }
  const plannedTask = (f) => life().tasks.find((t) => !t.doneAt && t.title === planTitle(f)) || null;
  const taskDayName = (key) => (key <= dateKey() ? 'today' : key === dateKey(dayWithOffset(1)) ? 'tomorrow' : new Date(key + 'T12:00:00').toLocaleDateString('en', { weekday: 'long' }));
  function planFinding(f) {
    const there = plannedTask(f);
    if (there) { openPlannerDay(there.date || dateKey()); return; }      // planned already: show it
    const date = planDate(f);
    undoable('Planned for ' + taskDayName(date), () => {
      life().tasks.push({ id: uid(), title: planTitle(f), goalId: f.goal ? f.goal.id : null, date, key: false, doneAt: null, createdAt: Date.now() });
    });
  }

  function coachReport() {
    const sig = state.workouts.length + ':' + state.nutrition.meals.length + ':' + state.nutrition.weights.length + ':' +
      JSON.stringify(state.nutrition.targets) + ':' + state.settings.goalWeight + ':' + dateKey() + ':' + Object.keys(state.exPrefs || {}).length + ':' +
      openGoals().map((g) => g.id + g.metric + g.ref + g.target + g.title).join('|');
    if (coachCache && coachCache.sig === sig) return coachCache.r;
    const intake = coachIntake();
    const sleep = coachSleep();
    const targets = state.nutrition.targets || {};
    const nut = COACH.nutrition({ intake, weights: state.nutrition.weights, targets, goalWeight: state.settings.goalWeight,
      unit: unit(), meals: state.nutrition.meals, weekFrom: weekStart() });
    const tr = COACH.training({ workouts: state.workouts, muscles: exerciseMuscles, isCardio, name: (id) => exerciseById(id)?.name ?? id,
      label: (m) => MUSCLE_NAMES[m] || m,
      plannedPerWeek: Math.max(0, (state.schedule || []).filter((x) => x && x !== 'rest').length - restDays().filter((k) => k >= dateKey(dayWithOffset(-28))).length / 4),
      alternatives: (id) => similarExercises(id, '').slice(0, 1).map((e) => e.name) });
    const ready = COACH.readiness({ sleep, workouts: state.workouts, intake, targets, goal: nut.goal });
    const week = COACH.checkIn({ workouts: state.workouts, intake, weights: state.nutrition.weights, targets, sleep, unit: unit(), thisWeek: true });
    const lastWeek = COACH.checkIn({ workouts: state.workouts, intake, weights: state.nutrition.weights, targets, sleep, unit: unit() });
    // the week's to-do: what to change first, then what to watch
    const rank = { act: 0, warn: 1, tip: 2, info: 3, good: 4 };
    // what serves one of his goals comes before the rest, whatever its weight
    const mine = (f) => (f.goal && rank[f.level] < 3 ? 0 : 1);
    // Workouts says a lift has stalled when three sessions brought nothing new; an eight-week slope must not call the same lift climbing
    const stuck = new Set(stalledLifts().map((l) => 'up-' + l.id));
    const all = [...nut.findings, ...oncePerCause(tr.findings.filter((f) => !stuck.has(f.key)))].map(withGoal).sort((a, b) => mine(a) - mine(b) || rank[a.level] - rank[b.level]);
    const r = { nut, tr, ready, week, lastWeek, all, focus: all.filter((f) => f.level === 'act' || f.level === 'warn' || (f.level === 'tip' && f.goal)).slice(0, 3),
      wins: all.filter((f) => f.level === 'good').slice(0, 3) };
    coachCache = { sig, r };
    return r;
  }
  const coachWeekKey = () => dateKey(new Date(weekStart()));
  const checkInUnseen = () => state.workouts.some((w) => w.startedAt < weekStart()) && state.settings.coachSeen !== coachWeekKey();
  const todaysReadiness = () => { try { return coachReport().ready; } catch (e) { return { state: 'normal', reasons: [] }; } };

  const LEVEL_ICON = {
    act: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    warn: '<path d="M12 4.5 21 19.5H3ZM12 10v4.2M12 16.9v.1"/>',
    tip: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.4 1.1 2.2h5c0-.8.4-1.6 1.1-2.2A6 6 0 0 0 12 3Z"/>',
    info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8v.1"/>',
    good: '<path d="M5 12.6 10 17.6 19 6.8"/>',
  };
  function findingHTML(f, i) {
    const act = f.action;
    const label = !act ? '' : act.kind === 'kcal' ? 'Set ' + act.value.toLocaleString() + ' kcal'
      : act.kind === 'protein' ? 'Set ' + act.value + ' g protein'
      : act.kind === 'deload' ? (deloading(act.id) ? 'Deload running' : 'Deload for a week') : '';
    return '<div class="cf is-' + f.level + '" data-f="' + i + '">' +
      '<span class="cf-ico"><svg viewBox="0 0 24 24" aria-hidden="true">' + LEVEL_ICON[f.level] + '</svg></span>' +
      '<div class="cf-text"><b>' + esc(f.title) + '</b><p>' + esc(f.body) + '</p>' +
        '<div class="cf-row">' +
          (f.why ? '<button class="cf-why" data-why="' + i + '">Why</button>' : '') +
          (label ? '<button class="cf-act" data-act="' + i + '"' + (act.kind === 'deload' && deloading(act.id) ? ' disabled' : '') + '>' + esc(label) + '</button>' : '') +
        '</div>' +
        (f.why ? '<p class="cf-why-text" hidden>' + esc(f.why) + '</p>' : '') +
      '</div></div>';
  }
  /* The same finding on the Coach page: tighter, and it can be planned. */
  function coachRowHTML(f, i) {
    const act = f.action, running = act && act.kind === 'deload' && deloading(act.id);
    const label = !act ? '' : act.kind === 'kcal' ? 'Set ' + act.value.toLocaleString() + ' kcal'
      : act.kind === 'protein' ? 'Set ' + act.value + ' g protein' : running ? 'Deload running' : 'Deload for a week';
    const plan = !act && ['warn', 'tip'].includes(f.level) && !!LIFE;
    const task = plan && plannedTask(f);
    return '<div class="cf is-' + f.level + (label || plan ? '' : ' is-lone') + '" data-f="' + i + '">' +
      '<span class="cf-ico"><svg viewBox="0 0 24 24" aria-hidden="true">' + LEVEL_ICON[f.level] + '</svg></span>' +
      '<div class="cf-text">' + (f.goal ? '<span class="cf-goal">For ' + esc(f.goal.title) + '</span>' : '') +
        '<b>' + esc(f.title) + '</b><p>' + esc(f.body) + '</p>' +
        '<div class="cf-row">' +
          (label ? '<button class="cf-act" data-act="' + i + '"' + (running ? ' disabled' : '') + '>' + esc(label) + '</button>' : '') +
          (plan ? '<button class="cf-plan" data-plan="' + i + '"' + (task ? ' data-on="1"' : '') + '>' + (task ? 'Planned for ' + esc(taskDayName(task.date || dateKey())) + '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9.5 6 6 6-6 6"/></svg>' : 'Plan it') + '</button>' : '') +
          (f.why ? '<button class="cf-why" data-why="' + i + '">Why</button>' : '') +
        '</div>' +
        (f.why ? '<p class="cf-why-text" hidden>' + esc(f.why) + '</p>' : '') +
      '</div></div>';
  }
  function trendChartSVG(series, days = 42) {
    const s = series.slice(-days);
    if (s.length < 3) return '';
    const vals = s.flatMap((p) => [p.trend, p.raw].filter((v) => v != null));
    let lo = Math.min(...vals), hi = Math.max(...vals);
    const padV = Math.max(0.3, (hi - lo) * 0.15); lo -= padV; hi += padV;
    const W = 320, H = 110, x = (i) => 6 + (i / (s.length - 1)) * (W - 12), y = (v) => 6 + (1 - (v - lo) / (hi - lo)) * (H - 12);
    const line = s.map((p, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ',' + y(p.trend).toFixed(1)).join(' ');
    const dots = s.map((p, i) => (p.raw == null ? '' : '<circle cx="' + x(i).toFixed(1) + '" cy="' + y(p.raw).toFixed(1) + '" r="2.4"/>')).join('');
    return '<svg class="co-trend" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Scale weight and its trend, last six weeks">' +
      '<g class="co-raw">' + dots + '</g><path class="co-line" d="' + line + '"/></svg>';
  }
  function volumeRowsHTML(volume) {
    const shown = volume.filter((v) => v.avg > 0 || COACH.CORE_MUSCLES.includes(v.m))
      .sort((a, b) => COACH.CORE_MUSCLES.indexOf(a.m) - COACH.CORE_MUSCLES.indexOf(b.m));
    const max = 26;
    return shown.map((v) => {
      const [mv, mev, mav, mrv] = v.L;
      const pct = (n) => Math.min(100, (n / max) * 100).toFixed(1);
      const word = { under: 'under', low: 'low', good: 'in range', high: 'high', over: 'too much' }[v.status] || '';
      return '<div class="cv-row is-' + v.status + '">' +
        '<span class="cv-name">' + esc(MUSCLE_NAMES[v.m] || v.m) + '</span>' +
        '<span class="cv-track" aria-hidden="true">' +
          '<i class="cv-zone" style="left:' + pct(mev) + '%;width:' + (pct(mav) - pct(mev)).toFixed(1) + '%"></i>' +
          '<i class="cv-bar" style="width:' + pct(v.avg) + '%"></i>' +
          '<i class="cv-mrv" style="left:' + pct(mrv) + '%"></i>' +
        '</span>' +
        '<span class="cv-num"><b>' + fmtSets(v.avg) + '</b><i>' + esc(word) + '</i></span></div>';
    }).join('');
  }
  function liftsHTML(lifts) {
    if (!lifts.length) return '<p class="muted co-empty">Three sessions of a lift in the last eight weeks give it a trend.</p>';
    const arrow = { up: '↗', steady: '→', flat: '→', down: '↘' };
    return lifts.slice(0, 8).map((l) => '<div class="cl-row is-' + l.state + '">' +
      '<span class="cl-name">' + esc(exerciseById(l.id)?.name ?? l.id) + '</span>' +
      '<span class="cl-e1">' + fmtNum(Math.round(l.e1rm * 2) / 2) + ' ' + esc(unit()) + '</span>' +
      '<span class="cl-pct">' + arrow[l.state] + ' ' + (l.pctWeek > 0 ? '+' : '') + l.pctWeek + '%/wk</span></div>').join('');
  }

  function renderCoach() {
    const v = $('#view');
    const r = coachReport();
    const { nut, tr, ready, week } = r;
    const u = esc(unit());
    const last = nut.series[nut.series.length - 1];
    const fmtW = (n) => (n == null ? '—' : fmtNum(Math.round(n * 10) / 10));
    const wkLabel = 'since Monday, ' + fmtShortDate(week.start);
    const lw = r.lastWeek;
    const lastLine = lw && (lw.sessions || lw.loggedDays) ? 'Last week: ' + lw.sessions + ' session' + (lw.sessions === 1 ? '' : 's') + ' · ' + lw.sets + ' hard sets' +
      (lw.avgKcal != null ? ' · avg ' + lw.avgKcal.toLocaleString() + ' kcal' : '') +
      (lw.weightChange != null ? ' · trend ' + (lw.weightChange > 0 ? '+' : '') + fmtNum(lw.weightChange) + ' ' + unit() : '') : '';
    const findings = [];
    const list = (arr) => arr.map((f) => { findings.push(f); return coachRowHTML(f, findings.length - 1); }).join('');
    const rest = r.all.filter((f) => !r.focus.includes(f) && !r.wins.includes(f) && f.key !== 'kcal');
    const readyText = String(ready.text || '').replace(/^Normal day\s*[—-]\s*/, '').replace(/^./, (c) => c.toUpperCase());
    const short = nut.en.ok ? '' : [nut.en.loggedDays < nut.en.need.days ? plural(nut.en.need.days - nut.en.loggedDays, 'food day') : '', nut.en.weighIns < nut.en.need.weighIns ? plural(nut.en.need.weighIns - nut.en.weighIns, 'weigh-in') : '',
      nut.series.length < 10 ? plural(10 - nut.series.length, 'more day') + ' of trend' : ''].filter(Boolean).join(' and ');
    const readyWord = { easy: 'Take it easier', normal: 'Normal day', push: 'Ready to push' }[ready.state];

    v.innerHTML = '' +
      '<div class="page-head">' +
        '<div><h2>Coach</h2><p class="subtitle">Reads your training, food, weight and sleep</p></div>' +
        '<div class="ph-actions"><button class="icon-btn" id="coBack" aria-label="Back"><svg viewBox="0 0 24 24"><path d="M14.5 6 8.5 12l6 6"/></svg></button></div>' +
      '</div>' +

      '<div class="card co-ready is-' + ready.state + '">' +
        '<span class="micro">Today</span>' +
        '<div class="cr-word">' + esc(readyWord) + '</div>' +
        '<p class="cr-text">' + esc(readyText) + '</p>' +
        (ready.reasons.length ? '<div class="cr-why">' + ready.reasons.map((x) => '<i>' + esc(x) + '</i>').join('') + '</div>' : '') +
      '</div>' +

      '<div class="card co-week">' +
        '<div class="co-head"><span class="micro">This week</span><span class="co-note">' + esc(wkLabel) + '</span></div>' +
        '<div class="cw-grid">' +
          '<div><span class="micro">Sessions</span><b>' + week.sessions + '</b></div>' +
          '<div><span class="micro">Hard sets</span><b>' + week.sets + '</b></div>' +
          '<div><span class="micro">Avg kcal</span><b>' + (week.avgKcal != null ? week.avgKcal.toLocaleString() : '—') + '</b></div>' +
          '<div><span class="micro">Protein days</span><b>' + week.proteinDays + '<i>/' + week.loggedDays + '</i></b></div>' +
          '<div><span class="micro">Trend weight</span><b>' + (week.weightChange != null ? (week.weightChange > 0 ? '+' : week.weightChange < 0 ? '−' : '') + fmtNum(Math.abs(week.weightChange)) + '<i> ' + u + '</i>' : '—') + '</b></div>' +
          '<div><span class="micro">' + (week.sleepAvg != null ? 'Sleep' : 'Records') + '</span><b>' + (week.sleepAvg != null ? fmtNum(week.sleepAvg) + '<i> h</i>' : week.prs) + '</b></div>' +
        '</div>' +
        (lastLine ? '<p class="co-last">' + esc(lastLine) + '</p>' : '') +
        (r.focus.length ? '<div class="co-sub">Change this week</div>' + list(r.focus) : '<p class="co-ok">Nothing needs changing this week. Keep going.</p>') +
        (r.wins.length ? '<div class="co-sub">Going well</div>' + list(r.wins) : '') +
        (rest.length ? '<details class="co-more"><summary>' + plural(rest.length, 'smaller thing') + ' to look at</summary>' + list(rest) + '</details>' : '') +
      '</div>' +

      '<div class="section-title">Nutrition</div>' +
      '<div class="card co-nut">' +
        '<div class="cn-top">' +
          '<div><span class="micro">Trend weight</span><div class="cn-big">' + fmtW(last && last.trend) + '<i> ' + u + '</i></div>' +
            '<span class="cn-rate">' + (nut.rate ? (nut.rate.perWeek > 0 ? '+' : '') + fmtNum(nut.rate.perWeek) + ' ' + u + '/week · ' + (nut.rate.pct > 0 ? '+' : '') + nut.rate.pct + '%' : 'Weigh in a few times a week') + '</span></div>' +
          '<div class="cn-goal"><span class="micro">Goal</span><b>' + esc({ cut: 'Cut', gain: 'Lean gain', keep: 'Maintain' }[nut.goal]) + '</b>' +
            (state.settings.goalWeight ? '<i>to ' + fmtNum(state.settings.goalWeight) + ' ' + u + '</i>' : '<i>set a goal weight</i>') + '</div>' +
        '</div>' +
        trendChartSVG(nut.series) +
        '<p class="co-cap">Dots are the scale, the line is the trend. Steer by the line.</p>' +
        '<div class="cn-rows">' +
          '<div><span>Maintenance</span><b>' + (nut.en.ok ? '~' + nut.en.tdee.toLocaleString() + ' kcal' : 'Measuring') + '</b>' + (nut.en.ok ? '<i>' + esc(nut.en.confidence) + ' confidence</i>' : (short ? '<i>needs ' + short + '</i>' : '')) + '</div>' +
          '<div><span>Calorie goal</span><b>' + (state.nutrition.targets.kcal || 0).toLocaleString() + ' kcal</b>' + (nut.kcalTarget && Math.abs(nut.kcalTarget - state.nutrition.targets.kcal) >= 100 ? '<i>coach: ' + nut.kcalTarget.toLocaleString() + '</i>' : nut.en.ok ? '<i>fits your goal</i>' : '') + '</div>' +
          '<div><span>Protein</span><b>' + (state.nutrition.targets.protein || 0) + ' g</b>' + (nut.protein ? '<i>' + fmtNum(nut.protein.gkg) + ' g/kg</i>' : '') + '</div>' +
        '</div>' +
      '</div>' +

      '<div class="section-title">Training</div>' +
      '<div class="card co-vol">' +
        '<div class="co-head"><span class="micro">Hard sets a week</span><span class="co-note">4-week average</span></div>' +
        volumeRowsHTML(tr.volume) +
        '<p class="co-cap">The band is the productive range; the tick is about the most you can recover from.</p>' +
      '</div>' +
      '<div class="card co-lifts">' +
        '<div class="co-head"><span class="micro">Strength trend</span><span class="co-note">est. 1RM, 8 weeks</span></div>' +
        liftsHTML(tr.lifts) +
      '</div>' +

      '<button class="btn btn-quiet co-export" id="coExport">Export for a coach or AI</button>' +
      '<details class="co-how"><summary>How the coach decides</summary>' +
        '<p>Weight: a smoothed trend of your weigh-ins, not the day\'s number. Maintenance: what you ate against what the trend did, about 7,700 kcal per kg. Rate: lean gain ~0.25–0.5% of bodyweight a week, cut ~0.5–1%. Protein: 1.6–2.2 g/kg, spread over 3–4 meals.</p>' +
        '<p>Volume: hard sets per muscle per week (a helper muscle counts half), against rough research landmarks. Each muscle about twice a week. Effort: most sets 0–3 reps from failure. Progress: the estimated 1RM trend over weeks; a plateau gets the fix that fits its cause — fatigue, too little volume, a stale rep range, or a stale exercise.</p>' +
        '<p>Recovery: short sleep, a string of hard sessions or several low-food days make today a day to hold the weights. Everything runs on this phone, offline.</p>' +
      '</details>';

    // opening it is reading the check-in
    if (state.settings.coachSeen !== coachWeekKey()) { state.settings.coachSeen = coachWeekKey(); save(); }

    $('#coBack', v).addEventListener('click', () => goTab(coachFrom || 'workout'));
    $('#coExport', v).addEventListener('click', openExportCoach);
    wireFindings(v, findings);
  }

  function wireFindings(root, findings) {
    $$('[data-why]', root).forEach((b) => b.addEventListener('click', () => {
      const p = b.closest('.cf-text').querySelector('.cf-why-text');
      p.hidden = !p.hidden;
      b.classList.toggle('is-open', !p.hidden);
    }));
    $$('[data-plan]', root).forEach((b) => b.addEventListener('click', () => planFinding(findings[Number(b.dataset.plan)])));
    $$('[data-act]', root).forEach((b) => b.addEventListener('click', () => {
      const f = findings[Number(b.dataset.act)];
      const a = f && f.action;
      if (!a) return;
      if (a.kind === 'deload') {
        setExPref(a.id, { deloadUntil: Date.now() + 7 * DAY });
        haptic('tap'); save(); render();
        toast((exerciseById(a.id)?.name ?? 'It') + ' at 90% for a week');
        return;
      }
      undoable(a.kind === 'kcal' ? 'Calorie goal set to ' + a.value.toLocaleString() : 'Protein goal set to ' + a.value + ' g', () => {
        const t = state.nutrition.targets;
        if (a.kind === 'kcal') t.kcal = a.value; else t.protein = a.value;
        // carbs take up the difference, so the macros still add up to the goal
        const carbs = Math.round((t.kcal - (t.protein || 0) * 4 - (t.fat || 0) * 9) / 4);
        if (carbs > 50) t.carbs = carbs;
      });
    }));
  }

  /* ---- the coach inside Nutrition (16.16) ----
     The day being eaten is answered at the top of the page (nutNextHTML).
     This is the longer view: weight trend, measured maintenance, the goal,
     and at most two findings with their one-tap fix. The rest is one tap
     away in the full coach. */
  function topProteinFoods() {
    const mine = myFoods().filter((f) => (f.used || 0) > 0).map((f) => {
      const amt = foodServing(f);
      const s = scaleFood(f, amt);
      return { food: f, amt, portion: foodSName(f) ? '1 ' + foodSName(f) : amountLabel(f, amt), name: f.name + ' ' + (foodSName(f) ? '1 ' + foodSName(f) : amountLabel(f, amt)), protein: s.protein, kcal: s.kcal, used: f.used || 0 };
    }).filter((x) => x.protein >= 15 && x.kcal > 0 && (x.protein * 4) / x.kcal >= 0.3)
      .sort((x, y) => (y.protein * 4) / y.kcal - (x.protein * 4) / x.kcal || y.used - x.used);
    if (mine.length >= 2) return mine;
    const plain = (food, amt, portion) => ({ food, amt, portion, name: food.name.toLowerCase() + ' ' + portion, protein: scaleFood(food, amt).protein, kcal: scaleFood(food, amt).kcal, generic: 1 });
    const have = new Set(mine.map((x) => x.food.name.toLowerCase()));
    return [...mine,
      plain({ name: 'Chicken breast', unit: 'g', per: 100, serving: 150, kcal: 165, protein: 31, carbs: 0, fat: 3.6 }, 150, '150 g'),
      plain({ name: 'Skyr', unit: 'g', per: 100, serving: 250, kcal: 63, protein: 11, carbs: 4, fat: 0.2 }, 250, '250 g'),
      plain({ name: 'Whey protein', unit: 'g', per: 100, serving: 30, kcal: 400, protein: 80, carbs: 8, fat: 5 }, 30, '1 scoop'),
    ].filter((x) => !x.generic || !have.has(x.food.name.toLowerCase()));
  }
  function weekAvgKcal() {
    const mon = new Date(weekStart());
    const keys = [];
    for (let d = new Date(mon); dateKey(d) <= dateKey(); d.setDate(d.getDate() + 1)) keys.push(dateKey(d));
    const done = keys.map((k) => dayTotals(k)).filter((t) => t.kcal > 0);
    return done.length ? Math.round(done.reduce((s, t) => s + t.kcal, 0) / done.length) : null;
  }
  function coachNutritionHTML(key, findings) {
    let r;
    try { r = coachReport(); } catch (e) { return ''; }
    const nut = r.nut;
    const u = esc(unit());
    const rank = { act: 0, warn: 1, tip: 2, info: 3, good: 4 };
    // what is still being measured is already said under its figure
    const shown = nut.findings.filter((f) => f.level !== 'good' && f.level !== 'info').sort((x, y) => rank[x.level] - rank[y.level]).slice(0, 2);
    const kNow = state.nutrition.targets.kcal || 0;
    const rateIn = Math.max(1, 8 - nut.series.length);
    const last = nut.series[nut.series.length - 1];
    const item = (f) => { findings.push(f); return findingHTML(f, findings.length - 1); };
    return '<div class="card nut-coach">' +
      '<div class="co-head"><b class="nw-title">Coach</b>' +
        '<button class="nc-open" id="ncOpen">Full coach<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9.5 6 6 6-6 6"/></svg></button></div>' +
      '<div class="nc-stats">' +
        '<div><span class="nw-lbl">Trend weight</span><b>' + (last ? fmtNum(Math.round(last.trend * 10) / 10) + '<i> ' + u + '</i>' : '—') + '</b>' +
          '<em>' + (nut.rate ? (nut.rate.perWeek > 0 ? '+' : '') + fmtNum(nut.rate.perWeek) + ' ' + u + ' a week' : last ? 'pace known in ' + rateIn + (rateIn === 1 ? ' day' : ' days') : 'weigh in to start') + '</em></div>' +
        '<div><span class="nw-lbl">Maintenance</span><b>' + (nut.en.ok ? nut.en.tdee.toLocaleString() : '—') + '</b>' +
          '<em>' + (nut.en.ok ? nut.en.confidence + ' confidence' : esc(nut.en.short)) + '</em></div>' +
        '<div><span class="nw-lbl">' + esc({ cut: 'Goal, cut', gain: 'Goal, gain', keep: 'Goal, keep' }[nut.goal]) + '</span><b>' + kNow.toLocaleString() + '</b>' +
          '<em>' + (!nut.kcalTarget ? 'kcal a day' : Math.abs(nut.kcalTarget - kNow) >= 100 ? 'coach: ' + nut.kcalTarget.toLocaleString() : 'fits') + '</em></div>' +
      '</div>' +
      (shown.length ? '<div class="nc-list">' + shown.map(item).join('') + '</div>' : '<p class="co-ok">' + (last || nut.en.ok ? 'Nothing to change. Eat as planned.' : 'Log your meals and weigh in, and the coach works out your maintenance.') + '</p>') +
    '</div>';
  }

  // the small cards that lead to it, on Workouts and Nutrition
  function coachCardHTML(where, rows = 0) {
    let r;
    try { r = coachReport(); } catch (e) { return ''; }
    const n = r.focus.length;
    let title, sub;
    if (where === 'meals') {
      const en = r.nut.en;
      title = en.ok ? 'Maintenance ~' + en.tdee.toLocaleString() + ' kcal' : 'Measuring your maintenance';
      const k = r.nut.findings.find((f) => f.key === 'kcal' && f.action);
      sub = k ? 'Coach suggests ' + k.action.value.toLocaleString() + ' kcal for your goal' : en.ok ? 'Your calorie goal fits' : en.loggedDays + ' of ' + en.need.days + ' logged days so far';
    } else {
      title = checkInUnseen() ? 'Your weekly check-in is ready' : n ? n + ' thing' + (n === 1 ? '' : 's') + ' to change this week' : 'On track this week';
      sub = { easy: 'Today: take it easier', normal: 'Today: normal day', push: 'Today: ready to push' }[r.ready.state] +
        (r.focus[0] && !rows ? ' · ' + r.focus[0].title : '');
    }
    return '<button class="' + (where === 'meals' ? 'card ' : '') + 'coach-card' + (where !== 'meals' && checkInUnseen() ? ' is-new' : '') + '" id="coachCard">' +
      '<span class="cc-ico"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 18.5 9 13l3.5 3.5L20 8M15 8h5v5"/></svg></span>' +
      '<span class="cc-txt"><i class="coach-tag">Coach</i><b>' + esc(title) + '</b><em>' + esc(sub) + '</em></span>' +
      '<svg class="wh-go" viewBox="0 0 24 24" aria-hidden="true"><path d="m9.5 6 6 6-6 6"/></svg></button>';
  }
  let coachFrom = null;
  function openCoach() { if (currentTab !== 'coach') coachFrom = currentTab; goTab('coach'); }
  function wireCoachCard(root) { $('#coachCard', root)?.addEventListener('click', openCoach); }

  /* ---------------- export for a coach or an AI (16.19) ----------------
     He wanted to hand his plans and workouts to someone — a coach, a friend,
     or an AI — to see what to improve. One readable Markdown text: who he is
     in numbers, the weekly plan, every routine set by set, the sessions of
     the chosen weeks set by set (reps left, feel, notes), a summary per lift,
     weekly sets per muscle, optionally food and bodyweight and the coach's
     own findings, and a question to paste to an AI. Share, copy or save. */
  const EXPORT_RANGES = [[4, '4 weeks'], [8, '8 weeks'], [12, '12 weeks'], [0, 'All']];
  function exportReport({ weeks = 8, food = true, coach = true, ask = true } = {}) {
    const u = unit();
    const L = [];
    const now = Date.now();
    const from = weeks ? now - weeks * 7 * DAY : 0;
    const ws = state.workouts.filter((w) => w.startedAt >= from).sort((a, b) => b.startedAt - a.startedAt);
    const nameOf = (id) => exerciseById(id)?.name ?? id;
    const day = (t) => new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
    const setTxt = (s, cardio) => {
      if (cardio) return cardioText(s);
      if (timedText(s)) return timedText(s);
      const base = s.weight ? fmtNum(s.weight) + '×' + s.reps : (s.reps || 0) + ' reps';
      const tags = [];
      if (s.type && s.type !== 'N') tags.push({ W: 'warm-up', D: 'drop', F: 'to failure' }[s.type] || s.type);
      if (s.rir != null) tags.push((s.rir >= 3 ? '3+' : s.rir) + ' RIR');
      if (s.rpe) tags.push('RPE ' + fmtNum(s.rpe));
      return base + (tags.length ? ' (' + tags.join(', ') + ')' : '');
    };
    let r = null;
    try { r = coachReport(); } catch (e) { r = null; }

    L.push('# Training log — B.E.L.A');
    L.push('Exported ' + day(now) + ' · ' + (weeks ? 'last ' + weeks + ' weeks' : 'all history') + ' · weights in ' + u + '.');
    L.push('');
    L.push('## About me');
    const lw = latestWeight();
    const t = state.nutrition.targets || {};
    if (lw) L.push('- Bodyweight: ' + fmtNum(lw.value) + ' ' + u + (r && r.nut.series.length ? ' (trend ' + fmtNum(Math.round(r.nut.series[r.nut.series.length - 1].trend * 10) / 10) + (r.nut.rate ? ', ' + (r.nut.rate.perWeek > 0 ? '+' : '') + fmtNum(r.nut.rate.perWeek) + ' ' + u + '/week' : '') + ')' : ''));
    if (state.settings.goalWeight) L.push('- Goal weight: ' + fmtNum(state.settings.goalWeight) + ' ' + u + (r ? ' (' + { cut: 'cutting', gain: 'lean gaining', keep: 'maintaining' }[r.nut.goal] + ')' : ''));
    if (t.kcal) L.push('- Daily targets: ' + t.kcal.toLocaleString() + ' kcal · protein ' + (t.protein || 0) + ' g · carbs ' + (t.carbs || 0) + ' g · fat ' + (t.fat || 0) + ' g');
    if (r && r.nut.en.ok) L.push('- Measured maintenance: ~' + r.nut.en.tdee.toLocaleString() + ' kcal (' + r.nut.en.confidence + ' confidence)');
    const prog = state.settings.program;
    if (prog && prog.id) L.push('- Following a program: ' + prog.id);
    L.push('- Sessions in this export: ' + ws.length);
    L.push('');

    let lf = { vision: {}, goals: [] };
    try { lf = life(); } catch (e) { /* the export goes on without it */ }
    const lg = lf.goals.filter((g) => !g.archived);
    if (lf.vision.statement || lg.length) {
      L.push('## Vision and goals');
      if (lf.vision.statement) L.push('- Vision: ' + lf.vision.statement + (lf.vision.why ? ' (why: ' + lf.vision.why + ')' : ''));
      lg.forEach((g) => { const x = LIFE.goal(lifeSnapshot(), g); L.push('- ' + g.title + ': ' + goalNow(g, x) + (g.due ? ' · by ' + g.due : '') + (g.doneAt || x.reached ? ' · reached' : '')); });
      L.push('');
    }
    L.push('## Weekly plan');
    const sch = state.schedule || [];
    L.push(DAY_FULL.map((d, i) => { const p = planEntry(sch[i]); return '- ' + d + ': ' + (p ? p.name : '—'); }).join('\n'));
    L.push('');

    L.push('## Routines');
    allTemplates().forEach((tpl) => {
      L.push('### ' + tpl.name);
      (tpl.exercises || []).forEach((e, i) => {
        const sets = tplSets(e);
        const work = sets.filter((s) => (s.type || 'N') !== 'W');
        const reps = [...new Set(work.map((s) => (s.repsMax && s.reps ? s.reps + '–' + s.repsMax : s.reps || '')).filter(Boolean))].join('/');
        const warm = sets.length - work.length;
        const rest = Number(exPref(e.exerciseId).rest) || 0;
        L.push((i + 1) + '. ' + nameOf(e.exerciseId) + ' — ' + work.length + ' set' + (work.length === 1 ? '' : 's') + (reps ? ' × ' + reps : '') +
          (warm ? ' (+' + warm + ' warm-up)' : '') + (e.ss ? ' · superset ' + e.ss : '') + (rest ? ' · rest ' + fmtRest(rest) : '') + (e.note ? ' · note: ' + e.note : ''));
      });
      L.push('');
    });

    L.push('## Workouts (newest first)');
    if (!ws.length) L.push('_None in this period._');
    ws.forEach((w) => {
      const mins = w.finishedAt ? Math.round((w.finishedAt - w.startedAt) / 60000) : null;
      L.push('### ' + day(w.startedAt) + ' · ' + w.name + (mins ? ' · ' + mins + ' min' : '') + (w.home ? ' · at home' : ''));
      if (w.home && w.home.kind === 'video') L.push('- Video workout (' + (w.home.focus || 'general') + '), ' + w.home.min + ' min');
      (w.exercises || []).forEach((ex) => {
        const done = ex.sets.filter((s) => s.done);
        if (!done.length) return;
        const cardio = isCardio(ex.exerciseId);
        L.push('- ' + nameOf(ex.exerciseId) + ': ' + done.map((s) => setTxt(s, cardio)).join(', ') +
          (ex.feel ? ' · felt ' + FEEL_WORD[ex.feel] : '') + (ex.note ? ' · note: ' + ex.note : ''));
      });
      if (w.note) L.push('- Session note: ' + w.note);
    });
    L.push('');

    // per lift: how often, best set, estimated 1RM then and now
    const lifts = {};
    [...ws].reverse().forEach((w) => (w.exercises || []).forEach((ex) => {
      if (isCardio(ex.exerciseId) || w.home) return;
      const work = ex.sets.filter((s) => s.done && (s.type || 'N') !== 'W' && s.reps);
      if (!work.length) return;
      const e1 = Math.max(...work.map((s) => est1RM(s.weight, s.reps)));
      const best = work.reduce((b, s) => (setMass(s) > setMass(b) ? s : b));
      const x = lifts[ex.exerciseId] || (lifts[ex.exerciseId] = { n: 0, sets: 0, first: e1, last: e1, best });
      x.n++; x.sets += work.length; x.last = e1;
      if (setMass(best) > setMass(x.best)) x.best = best;
    }));
    const liftRows = Object.entries(lifts).sort((a, b) => b[1].n - a[1].n);
    if (liftRows.length) {
      L.push('## Per exercise in this period');
      liftRows.forEach(([id, x]) => {
        const e1 = x.first && x.last && x.first !== x.last ? ' · est. 1RM ' + fmtNum(Math.round(x.first)) + ' → ' + fmtNum(Math.round(x.last)) + ' ' + u : x.last ? ' · est. 1RM ' + fmtNum(Math.round(x.last)) + ' ' + u : '';
        L.push('- ' + nameOf(id) + ': ' + x.n + ' session' + (x.n === 1 ? '' : 's') + ', ' + x.sets + ' working sets · best ' + setTxt(x.best) + e1);
      });
      L.push('');
    }
    if (r) {
      const vol = r.tr.volume.filter((v) => v.avg > 0).sort((a, b) => b.avg - a.avg);
      if (vol.length) {
        L.push('## Hard sets per muscle per week (4-week average)');
        L.push(vol.map((v) => (MUSCLE_NAMES[v.m] || v.m) + ' ' + fmtSets(v.avg)).join(' · '));
        L.push('');
      }
    }

    if (food) {
      const fromKey = dateKey(new Date(from || 0));
      const days = Object.entries(coachIntake(weeks ? weeks * 7 : 3650)).filter(([k, d]) => k >= fromKey && d.kcal > 0).sort();
      if (days.length) {
        const avg = (f) => Math.round(days.reduce((s, [, d]) => s + f(d), 0) / days.length);
        L.push('## Nutrition');
        L.push('- ' + days.length + ' logged day' + (days.length === 1 ? '' : 's') + ' · average ' + avg((d) => d.kcal).toLocaleString() + ' kcal, ' + avg((d) => d.protein) + ' g protein, ' +
          avg((d) => d.carbs) + ' g carbs, ' + avg((d) => d.fat) + ' g fat');
        const pHit = days.filter(([, d]) => t.protein && d.protein >= t.protein - 10).length;
        if (t.protein) L.push('- Protein target hit on ' + pHit + ' of ' + days.length + ' days');
        L.push('');
      }
      const wts = [...state.nutrition.weights].filter((w) => w.date >= fromKey).sort((a, b) => a.date.localeCompare(b.date));
      if (wts.length) {
        L.push('## Bodyweight');
        // one line a week: the week's average weigh-in
        const byWeek = {};
        wts.forEach((w) => { const k = dateKey(new Date(weekStart(new Date(w.date + 'T12:00:00')))); (byWeek[k] || (byWeek[k] = [])).push(w.value); });
        Object.entries(byWeek).forEach(([k, v]) => L.push('- Week of ' + k + ': ' + fmtNum(Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10) + ' ' + u + ' (' + v.length + ' weigh-in' + (v.length === 1 ? '' : 's') + ')'));
        L.push('');
      }
    }

    if (coach && r && r.all.length) {
      L.push("## The app's coach says");
      r.all.slice(0, 10).forEach((f) => L.push('- ' + f.title + ' — ' + f.body));
      L.push('');
    }
    if (ask) {
      L.push('---');
      L.push('**Question for the coach / AI:** This is my training and nutrition log from my tracking app. Please review it like an evidence-based coach: is my weekly volume per muscle right, is the split and exercise selection good, am I progressing on my lifts, is my effort (reps in reserve) right, and do my calories and protein fit my goal? Give me the 3–5 most important changes, in order, with specific sets, reps and exercises.');
    }
    return L.join('\n').replace(/\n{3,}/g, '\n\n') + '\n';
  }

  function openExportCoach() {
    let weeks = 8, food = true, coach = true, ask = true;
    const sw = (id, label, sub, on) => '<label class="switch-row"><span><b>' + label + '</b><i>' + sub + '</i></span><input type="checkbox" id="' + id + '"' + (on ? ' checked' : '') + '></label>';
    openSheet('Export for a coach or AI', '' +
      '<p class="muted" style="margin:0 2px 12px">Your routines, weekly plan and workouts set by set, as one readable text. Send it to a coach, or paste it into an AI and ask what to improve.</p>' +
      '<div class="field"><label>Workouts from</label><div class="seg" id="exRange">' +
        EXPORT_RANGES.map(([n, l]) => '<button data-w="' + n + '"' + (n === weeks ? ' class="is-on"' : '') + '>' + l + '</button>').join('') + '</div></div>' +
      sw('exFood', 'Nutrition and bodyweight', 'Averages, protein days, weekly weight', food) +
      sw('exCoach', "The coach's findings", 'What the app already noticed', coach) +
      sw('exAsk', 'Add a question for an AI', 'A ready prompt at the end — paste the whole thing', ask) +
      '<p class="ex-size muted" id="exSize"></p>' +
      '<button class="btn btn-primary" id="exShare">Share</button>' +
      '<div class="btn-row" style="margin-top:10px"><button class="btn btn-quiet" id="exCopy">Copy</button><button class="btn btn-quiet" id="exSave">Save file</button></div>',
    (body) => {
      const text = () => exportReport({ weeks, food, coach, ask });
      const size = () => {
        const n = state.workouts.filter((w) => !weeks || w.startedAt >= Date.now() - weeks * 7 * DAY).length;
        $('#exSize', body).textContent = n + ' workout' + (n === 1 ? '' : 's') + ' · ' + allTemplates().length + ' routines · about ' + Math.max(1, Math.round(text().length / 1000)) + 'k characters';
      };
      $$('#exRange button', body).forEach((b) => b.addEventListener('click', () => {
        weeks = Number(b.dataset.w);
        $$('#exRange button', body).forEach((x) => x.classList.toggle('is-on', x === b));
        size();
      }));
      $('#exFood', body).addEventListener('change', (e) => { food = e.target.checked; size(); });
      $('#exCoach', body).addEventListener('change', (e) => { coach = e.target.checked; size(); });
      $('#exAsk', body).addEventListener('change', (e) => { ask = e.target.checked; size(); });
      size();
      const fname = () => 'bela-training-' + dateKey() + '.md';
      $('#exCopy', body).addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(text()); toast('Copied — paste it into a chat'); }
        catch (e) { toast('Copy is not available here — use Share or Save file'); }
      });
      $('#exSave', body).addEventListener('click', () => { downloadFile(fname(), text(), 'text/markdown'); toast('Saved ' + fname()); });
      $('#exShare', body).addEventListener('click', async () => {
        const txt = text();
        const Share = nativePlugin('Share');
        if (native() && Share) {
          try { await Share.share({ title: 'My training log', text: txt, dialogTitle: 'Send training log' }); return; }
          catch (e) { if (/cancel/i.test(String(e && (e.message || e)))) return; }
        }
        if (navigator.share) {
          try { await navigator.share({ title: 'My training log', text: txt }); return; }
          catch (e) { if (e && e.name === 'AbortError') return; }
        }
        downloadFile(fname(), txt, 'text/markdown');
        toast('Saved ' + fname());
      });
    });
  }

  /* ---------------- the layer under the Planner (17.0) ----------------
     The layer that ties the app together: a vision, goals measured by what is
     already logged, and next steps. The thinking is js/life-engine.js (pure), goals, tasks
     and vision js/life.js, the start / review / close flows js/life-flows.js. This is only the bridge: what they may read and call.
     Kept in settings.life, because unknown top-level keys do not sync. */
  const LIFE = window.BelaLifeEngine;
  let lifeLoose = null;      // an untouched, empty one is not written into the document
  let lifeSeen = null;
  function life() {
    const own = state.settings.life;
    if (own && typeof own === 'object') {
      if (own !== lifeSeen) { state.settings.life = LIFE.normalize(own); lifeSeen = state.settings.life; }
      return state.settings.life;
    }
    if (!lifeLoose) lifeLoose = LIFE.emptyLife();
    return lifeLoose;
  }
  function attachLife() {
    const l = lifeLoose;
    if (!l || (state.settings.life && typeof state.settings.life === 'object')) return;
    if (l.season || l.goals.length || l.tasks.length || (l.vision && (l.vision.statement || l.vision.why)) ||
      Object.keys(l.reflections).length || Object.keys(l.reviews).length || Object.keys(l.challenges || {}).length || (l.kept || []).length || Object.keys(l.habitArea).length || (l.focus || []).length || l.focusRun || l.remind ||
      Object.keys((l.vision && l.vision.areas) || {}).length) {
      state.settings.life = l; lifeSeen = l; lifeLoose = null;
    }
  }
  // which part of life a habit belongs to, guessed from its icon and name until he says
  function habitArea(h) {
    const own = life().habitArea[h.id];
    if (own) return own;
    const s = ((h.source || '') + ' ' + (h.icon || '') + ' ' + (h.name || '')).toLowerCase();
    if (/workout|dumbbell|train|gym|steps|walk|run|stretch|mobil|bėg|žing|sport/.test(s)) return 'body';
    if (/protein|kcal|food|meal|water|creatine|vitamin|cook|vanden|maist/.test(s)) return 'fuel';
    if (/sleep|moon|rest|bed|recover|mieg|poils/.test(s)) return 'rest';
    if (/work|study|code|learn|project|money|school|univers|darb|mokyt|mokslas/.test(s)) return 'work';
    if (/friend|family|call|people|love|šeim|draug/.test(s)) return 'people';
    return 'mind';
  }
  /* One picture of the logs, kept until the next save: the Planner asks about
     every day of a year at once and each day is only worked out once. */
  let lifeSnap = null, lifeSnapKey = '';
  /* "78.3 of 75 kg" reads backwards for a weight: say where it is now */
  const goalNow = (g, x) => (g.metric === 'weight' && !x.reached && !g.doneAt
    ? String(x.text || '').replace(/^(\S+) of \S+ (.+)$/, '$1 $2 now') : x.text || '');
  function lifeSnapshot() {
    const now = new Date(), today = dateKey(now);
    const sig = saveCount + '|' + today + '|' + now.getHours();
    if (lifeSnap && lifeSnapKey === sig && lifeSnap.life === life()) return lifeSnap;
    const food = {}, trained = {}, weighed = {}, days = {};
    state.nutrition.meals.forEach((m) => { const d = food[m.date] || (food[m.date] = { kcal: 0, protein: 0 }); d.kcal += m.kcal || 0; d.protein += m.protein || 0; });
    state.workouts.forEach((w) => { const k = dateKey(new Date(w.startedAt)); if (!trained[k] || trained[k].home) trained[k] = w; });
    state.nutrition.weights.forEach((w) => { weighed[w.date] = 1; });
    const thisMonday = weekStart(), tgt = state.nutrition.targets || {};
    const day = (key) => {
      if (days[key]) return days[key];
      const d = new Date(key + 'T12:00:00');
      const idx = (d.getDay() + 6) % 7;
      const off = Math.round((weekStart(d) - thisMonday) / (7 * DAY));
      const p = planEntry(planFor(off)[idx]);
      const f = food[key] || { kcal: 0, protein: 0 };
      return (days[key] = {
        trained: !!trained[key], workoutName: trained[key] ? trained[key].name : '',
        rest: !trained[key] && (isRestDay(key) || !!(p && p.rest)),
        planned: p && !p.rest ? p.name : null, plannedId: p && !p.rest ? p.id : null,
        kcal: Math.round(f.kcal), protein: Math.round(f.protein), proteinTarget: tgt.protein || 0,
        proteinOk: proteinHit(f.protein), kcalOk: kcalOnTarget(f.kcal, f.protein), logged: f.kcal > 0, weighed: !!weighed[key],
        habits: habitsList().map((h) => ({ id: h.id, name: h.name, area: habitArea(h), done: habitDone(h, key), due: habitDueOn(h, key),
          source: h.source || null, value: habitValue(h.id, key), target: habitTarget(h), unit: habitUnit(h) })),
      });
    };
    let begun, sessions, liftLog;
    lifeSnapKey = sig;
    lifeSnap = { today, hour: now.getHours(), life: life(), unit: unit(), day,
      weights: [...state.nutrition.weights].sort((a, b) => a.date.localeCompare(b.date)),
      goalWeight: state.settings.goalWeight || null, proteinTarget: tgt.protein || 0,
      plannedPerWeek: (state.schedule || []).filter((x) => x && x !== 'rest').length,
      e1rm: (id) => liftSessions(id).map((x) => ({ date: dateKey(new Date(x.t)), value: Math.round(x.best * 2) / 2 })),
      lifts: () => topLifts().map((e) => e.id),
      /* for the milestones and the challenge (18.1) */
      get begun() {
        if (begun === undefined) {
          const all = [...Object.keys(food), ...Object.keys(trained), ...Object.keys(weighed), ...Object.keys(state.habitLog || {})].filter((k) => k <= today).sort();
          begun = all[0] || null;
        }
        return begun;
      },
      sessions: () => (sessions || (sessions = [...state.workouts].sort((a, b) => a.startedAt - b.startedAt).map((w) => ({ date: dateKey(new Date(w.startedAt)), name: w.name, volume: workoutVolume(w) })))),
      liftLog: () => (liftLog || (liftLog = lifeLiftLog())),
      muscles: (from, to) => muscleLoad(state.workouts.filter((w) => { const k = dateKey(new Date(w.startedAt)); return k >= from && k <= to; })),
      muscleName: (m) => MUSCLE_NAMES[m] || m, weeklySets: weeklyTarget(),
      exName: (id) => exerciseById(id)?.name ?? 'Lift', habitName: (id) => habitById(id)?.name ?? 'Habit' };
    return lifeSnap;
  }
  // every weighted lift, session by session: the heaviest set and the strongest one
  function lifeLiftLog() {
    const out = {};
    [...state.workouts].sort((a, b) => a.startedAt - b.startedAt).forEach((w) => {
      if (w.home) return;
      const date = dateKey(new Date(w.startedAt));
      w.exercises.forEach((ex) => {
        if (isCardio(ex.exerciseId)) return;
        const work = ex.sets.filter((s) => s.done && isWorkingSet(s) && s.weight > 0 && s.reps > 0);
        if (!work.length) return;
        const info = exerciseById(ex.exerciseId), x = out[ex.exerciseId] || (out[ex.exerciseId] = { name: info?.name ?? 'Lift', barbell: info?.equipment === 'Barbell', sessions: [] });
        const top = work.reduce((a, b) => (b.weight > a.weight || (b.weight === a.weight && b.reps > a.reps) ? b : a)), best = work.reduce((a, b) => (est1RM(b.weight, b.reps) > est1RM(a.weight, a.reps) ? b : a));
        x.sessions.push({ date, top: top.weight, reps: top.reps, weight: best.weight, weightReps: best.reps, e1rm: est1RM(best.weight, best.reps) });
      });
    });
    return out;
  }
  function topLifts() {
    const n = {};
    state.workouts.forEach((w) => { if (!w.home) w.exercises.forEach((ex) => { if (!isCardio(ex.exerciseId) && ex.sets.some((s) => s.done && s.weight)) n[ex.exerciseId] = (n[ex.exerciseId] || 0) + 1; }); });
    return Object.keys(n).sort((a, b) => n[b] - n[a]).map((id) => ({ id, name: exerciseById(id)?.name ?? id }));
  }
  function lifeGo(kind, ref) {
    if (kind === 'train') {
      if (state.activeWorkout) { workoutOpen = true; openWkEntry(); goTab('workout'); return; }
      if (ref && templateById(ref)) { startWorkout(ref); return; }
      goTab('workout');
    } else if (kind === 'protein' || kind === 'meals') { mealDayOffset = 0; goTab('meals'); if (kind === 'protein') setTimeout(() => openMealSheet(dateKey()), 60);
    } else if (kind === 'habit') {
      const h = habitById(ref);
      if (!h) return;
      if (h.source) goHabitSource(h); else if (habitType(h) === 'check') toggleHabit(h); else openHabitPad(h, dateKey());
    } else if (kind === 'weight') openWeightSheet();
    else if (kind === 'coach') openCoach();
    else if (kind === 'habits') goTab('habits');
    else goTab('workout');
  }
  // send a drawn picture: Android's share sheet, the browser's, or a download
  async function shareCanvas(cv, name, title) {
    haptic('tap');
    const Share = nativePlugin('Share'), FS = nativePlugin('Filesystem');
    if (native() && Share && FS) {
      try {
        const out = await FS.writeFile({ path: name, data: cv.toDataURL('image/png').split(',')[1], directory: 'CACHE' });
        await Share.share({ title, files: [out.uri], dialogTitle: title });
        return;
      } catch (e) { if (/cancel/i.test(String(e && (e.message || e)))) return; }
    }
    const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
    const file = new File([blob], name, { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
    }
    downloadBlob(blob, name);
    toast('Saved ' + name);
  }
  function downloadBlob(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  const lifeCtx = {
    $, $$, esc, dateKey, fmtNum, fmtShortDate, haptic, toast: (m) => toast(m), undoable, openSheet, closeSheet, closeSheetNow, confirmAction,
    save: () => { const ok = save(); syncFocusNote(); return ok; }, render, burst, reducedMotion, uid, life, snapshot: lifeSnapshot, engine: LIFE, unit, userName: () => state.settings.name || '',
    habits: () => habitsList().map((h) => ({ id: h.id, name: h.name, area: habitArea(h), iconHTML: habitIcon(h.icon) })),
    exercises: topLifts, go: lifeGo, setHabitArea: (id, area) => { life().habitArea[id] = area; save(); render(); },
    running: () => (state.activeWorkout && !state.activeWorkout.editingId ? state.activeWorkout.name || 'Workout' : ''),
    shareCanvas, goPage: (view) => goTab('today', view || 'goals'), flows: null, focus: null, week: null, versus: null,
    openLift: (id) => { closeSheetNow(); openExerciseDetail(id); },
    // the coach's most useful finding, for the weekly review to offer
    coachFocus: () => { try { const f = coachReport().focus[0]; return f ? { title: f.title, body: f.body } : null; } catch (e) { return null; } },
    remind: () => ({ on: !!(life().remind && life().remind.on), time: (life().remind && life().remind.time) || '21:00' }),
    setRemind: async (on) => {
      life().remind = { on: !!on, time: (life().remind && life().remind.time) || '21:00' };
      save(); syncReminders();
      const LN = nativePlugin('LocalNotifications');
      if (on && LN && native()) {
        try {
          const p = await LN.requestPermissions();
          if (p.display !== 'granted') { toast('Allow notifications for B.E.L.A in Android settings'); return; }
          remindSig = null; syncReminders();
        } catch (e) { /* asked again next time */ }
      }
    },
  };
  /* Home, Today and a finished workout all carry a piece of this layer. If it
     ever fails — a file that did not arrive, a record it cannot read — that
     piece is left out and the rest of the app goes on as if it were not there. */
  // one record it cannot read must cost him a card, not the page
  function safeWeek(w) {
    const out = {}, or = { flags: [] };
    Object.keys(w).forEach((k) => { out[k] = (...a) => { try { return w[k](...a); } catch (e) { console.error(e); return k in or ? or[k] : ''; } }; });
    return out;
  }
  const lifeRaw = (() => {
    try {
      const ui = window.BelaLife.create(lifeCtx);
      lifeCtx.flows = window.BelaLifeFlows.create(lifeCtx, ui);
      if (window.BelaPlannerWeek && window.BelaLifeMarks) lifeCtx.week = safeWeek(window.BelaPlannerWeek.create(lifeCtx));
      if (window.BelaVersus) lifeCtx.versus = safeWeek(window.BelaVersus.create(lifeCtx));
      if (window.BelaLifeFocus) lifeCtx.focus = window.BelaLifeFocus.create(lifeCtx, ui);
      return ui;
    } catch (e) { console.error(e); return null; }
  })();
  const lifeTry = (name, or) => (...args) => {
    if (!lifeRaw) return or;
    try { return lifeRaw[name](...args); } catch (e) { console.error(e); return or; }
  };
  const lifeUI = {
    afterWorkout: lifeTry('afterWorkout', ''),
    todayTasksHTML: lifeTry('todayTasksHTML', ''), wireTodayTasks: lifeTry('wireTodayTasks'), openGoalSheet: lifeTry('openGoalSheet'),
  };

  /* What a habit is for: the goal it feeds, or the part of life it belongs to.
     Only once there is a goal. */
  function habitServes(h) {
    if (!LIFE || !life().goals.length) return null;
    const g = life().goals.find((x) => x.metric === 'habit' && x.ref === h.id && !x.archived);
    const a = LIFE.AREAS.find((x) => x.id === habitArea(h));
    return { goal: g || null, area: a ? a.name : '', text: g ? g.title : a ? a.name : '' };
  }
  const habitFull = (v) => (Math.round(v * 10) / 10).toLocaleString();
  function renderHabits(root, opts = {}) {
    const v = root || $('#view');
    const compact = !!opts.compact;
    const list = habitsList();
    const todayKey = dateKey();
    const today = new Date();
    const { done, total } = habitsDone();

    // ---- month calendar: one cell per day, filled by how much of that day
    //      was completed, so a whole month fits without scrolling ----
    const gridMonth = new Date(today.getFullYear(), today.getMonth() + habitMonthOffset, 1);
    const daysInMonth = new Date(gridMonth.getFullYear(), gridMonth.getMonth() + 1, 0).getDate();
    const firstDow = (new Date(gridMonth.getFullYear(), gridMonth.getMonth(), 1).getDay() + 6) % 7;
    let cells = '';
    for (let i = 0; i < firstDow; i++) cells += '<span class="hc-pad"></span>';
    for (let dnum = 1; dnum <= daysInMonth; dnum++) {
      const d = new Date(gridMonth.getFullYear(), gridMonth.getMonth(), dnum);
      const key = dateKey(d);
      const due = habitsDueOn(key);
      const doneCount = due.filter((h) => habitDone(h, key)).length;
      const pct = due.length ? Math.round((doneCount / due.length) * 100) : 0;
      const state = !due.length ? 'is-off' : pct === 100 ? 'is-full' : doneCount ? 'is-part' : '';
      cells += '<button class="hc-day ' + state + (key === todayKey ? ' is-today' : '') + (key > todayKey ? ' is-future' : '') +
        '" data-day="' + key + '" aria-label="' + dnum + ': ' + (due.length ? doneCount + ' of ' + due.length + ' done' : 'nothing due') + '">' +
        (state === 'is-part' ? '<i class="hc-fill" style="height:' + pct + '%"></i>' : '') +
        '<span>' + dnum + '</span></button>';
    }

    // ---- list view: a column per habit, values in the cells ----
    const cols = list.slice(0, 5);
    const dowLetters = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
    let rows = '';
    for (let dnum = 1; dnum <= daysInMonth; dnum++) {
      const d = new Date(gridMonth.getFullYear(), gridMonth.getMonth(), dnum);
      const key = dateKey(d);
      const dueToday = habitsDueOn(key);
      const doneCount = dueToday.filter((h) => habitDone(h, key)).length;
      const pct = dueToday.length ? Math.round((doneCount / dueToday.length) * 100) : 0;
      rows += '<tr class="' + (dueToday.length && pct === 100 ? 'is-all ' : '') + (key === todayKey ? 'is-today' : key > todayKey ? 'is-future' : '') + '">' +
        '<th scope="row" data-day="' + key + '"><span class="hg-d">' + dnum + '</span><span class="hg-w">' + dowLetters[d.getDay()] + '</span>' +
          '<i class="hg-bar"><b style="width:' + pct + '%"></b></i></th>' +
        cols.map((h) => {
          const val = habitValue(h.id, key);
          const ok = habitDone(h, key);
          const off = !habitDueOn(h, key);
          const txt = val ? (habitType(h) === 'check' ? '✓' : habitShort(val)) : off ? '–' : '·';
          return '<td class="' + (ok ? 'is-on' : val ? 'is-part' : off ? 'is-off' : '') + '" data-cell="' + esc(h.id) + '" data-day="' + key + '">' + txt + '</td>';
        }).join('') + '</tr>';
    }

    const monthLabel = gridMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    const hView = state.settings.habitView === 'list' ? 'list' : 'calendar';

    v.innerHTML = (compact
      ? '<div class="td-head"><span class="micro">Habits</span><button class="td-link" id="hbAdd" aria-label="New habit">New habit</button></div>'
      : '<div class="page-head">' +
        '<div><h2>Habits</h2><p class="subtitle' + (total && done === total ? ' all-done' : '') + '">' + (total ? done + ' of ' + total + ' done today' : list.length ? 'Nothing due today' : 'Small things you repeat') + '</p></div>' +
        '<div class="ph-actions">' +
          '<button class="icon-btn" id="hbBack" aria-label="Back to Today"><svg viewBox="0 0 24 24"><path d="M14.5 6 8.5 12l6 6"/></svg></button>' +
          '<button class="icon-btn" id="hbViewBtn" aria-label="' + (hView === 'calendar' ? 'Switch to list view' : 'Switch to calendar view') + '">' +
            (hView === 'calendar'
              ? '<svg viewBox="0 0 24 24"><path d="M4 6.5h3M10 6.5h10M4 12h3M10 12h10M4 17.5h3M10 17.5h10"/></svg>'
              : '<svg viewBox="0 0 24 24"><path d="M4.5 5.5h15v13h-15Z"/><path d="M4.5 10h15M9.5 10v8.5M14.5 10v8.5"/></svg>') +
          '</button>' +
          '<button class="icon-btn" id="hbAdd" aria-label="New habit"><svg viewBox="0 0 24 24"><path d="M12 5.5v13M5.5 12h13"/></svg></button>' +
        '</div>' +
      '</div>') +

      (list.length ? (
      '<div class="card hb-today-card">' +
        (compact && !habitReorder ? '' : '<div class="hb-th"><span class="micro">' + (habitReorder ? 'Reorder' : 'Today') + '</span>' +
          (list.length > 1
            ? '<button class="hb-reorder" id="hbReorder">' + (habitReorder ? 'Done' : 'Reorder') + '</button>'
            : '<span class="hb-th-date">' + today.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) + '</span>') +
        '</div>') +
        list.map((h, i) => {
          const val = habitValue(h.id, todayKey);
          const ok = habitDone(h, todayKey);
          const streak = habitStreak(h);
          const off = !habitDueOn(h, todayKey);
          const sub = off
            ? 'Rest day' + (streak > 1 ? ' · ' + streak + ' day streak kept' : '')
            : habitType(h) === 'check'
            ? (ok ? 'Done' : 'Not yet') + (streak > 1 ? ' · ' + streak + ' day streak' : '')
            : habitFull(val) + ' / ' + habitFull(habitTarget(h)) + (habitUnit(h) ? ' ' + esc(habitUnit(h)) : '') + (streak > 1 ? ' · ' + streak + ' day streak' : '');
          const serves = habitServes(h);
          return '<div class="hb-row ' + (ok ? 'is-done' : '') + (h.source ? ' is-auto' : '') + (off ? ' is-off' : '') + '" data-habit="' + esc(h.id) + '" role="button" tabindex="0">' +
            '<span class="hb-ico">' + habitIcon(h.icon) + '</span>' +
            '<div class="hb-body"><div class="hb-name">' + esc(h.name) + '</div><div class="hb-sub">' + sub +
              (serves && (serves.goal || !compact) ? ' <span class="hb-for">· ' + esc(serves.text) + '</span>' : '') + '</div></div>' +
            (habitReorder ? '' : h.source ? '<span class="hb-auto" title="Fills in automatically"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 3 5.5 13.5H11l-1 7.5L18.5 10H13Z"/></svg></span>' : '') +
            (habitReorder
              ? '<span class="hb-moves">' +
                  '<button class="hb-move" data-move="-1" data-habit="' + esc(h.id) + '" aria-label="Move ' + esc(h.name) + ' up"' + (i === 0 ? ' disabled' : '') + '>' +
                    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 14 6-6 6 6"/></svg></button>' +
                  '<button class="hb-move" data-move="1" data-habit="' + esc(h.id) + '" aria-label="Move ' + esc(h.name) + ' down"' + (i === list.length - 1 ? ' disabled' : '') + '>' +
                    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 10 6 6 6-6"/></svg></button>' +
                '</span>'
              : habitType(h) === 'check'
              ? '<span class="hb-check" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12.6 10 17.6 19 6.8"/></svg></span>'
              : '<span class="hb-mini">' + habitRing(h, todayKey) + (ok ? habitTick : '') + '</span>' +
                (h.source ? '' : '<button class="hb-plus" data-step="' + esc(h.id) + '" aria-label="Add ' + (h.step || 1) + ' ' + esc(habitUnit(h)) + '">+</button>')) +
          '</div>';
        }).join('') +
      '</div>' +

      (compact ? '<button class="td-more" id="hbAll">Habit calendar and history<span>›</span></button>' :
      '<div class="card hb-grid-card">' +
        '<div class="hb-month">' +
          '<button class="hb-nav" id="hbPrev" aria-label="Previous month">‹</button>' +
          '<span>' + esc(monthLabel) + '</span>' +
          '<button class="hb-nav" id="hbNext" aria-label="Next month" ' + (habitMonthOffset >= 0 ? 'disabled' : '') + '>›</button>' +
        '</div>' +
        (hView === 'calendar'
          ? '<div class="hc-dow">' + ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((l) => '<span>' + l + '</span>').join('') + '</div>' +
            // a month that needs six rows (November 2026 starts on a Sunday) gets
            // shorter cells, so the page still fits one screen
            '<div class="hc-grid' + (Math.ceil((firstDow + daysInMonth) / 7) > 5 ? ' is-six' : '') + '">' + cells + '</div>'
          : '<div class="hb-grid-scroll" id="hbScroll">' +
              '<table class="hb-grid"><thead><tr><th></th>' +
                cols.map((h) => '<th><span>' + esc(h.name) + '</span></th>').join('') +
              '</tr></thead><tbody>' + rows + '</tbody></table>' +
            '</div>' +
            (list.length > 5 ? '<p class="hb-note">The first 5 habits. Tap a date for the rest.</p>' : '')) +
      '</div>')
      ) : '<p class="empty-note hb-empty">' + (compact ? 'No habits yet. Tap New habit to add one.' : 'Pick one small thing to do on most days. It shows up in your Planner, and training, protein and weigh-ins can tick themselves.') + '</p>' +
        (compact ? '' : '<button class="btn btn-primary" id="hbFirst">Add a habit</button>') +
        (compact ? '<button class="td-more" id="hbAll">Habit calendar and history<span>›</span></button>' : ''));
    $('#hbAll', v)?.addEventListener('click', () => goTab('habits'));
    $('#hbBack', v)?.addEventListener('click', () => goTab('today'));

    $('#hbAdd').addEventListener('click', () => openHabitEditor());
    $('#hbFirst', v)?.addEventListener('click', () => openHabitEditor());
    const prev = $('#hbPrev'); if (prev) prev.addEventListener('click', () => { habitMonthOffset -= 1; render(); });
    const next = $('#hbNext'); if (next) next.addEventListener('click', () => { if (habitMonthOffset < 0) { habitMonthOffset += 1; render(); } });

    const reorderBtn = $('#hbReorder');
    if (reorderBtn) reorderBtn.addEventListener('click', () => { habitReorder = !habitReorder; render(); });
    $$('.hb-move', v).forEach((b) => b.addEventListener('click', (e) => {
      e.stopPropagation();
      moveHabit(b.dataset.habit, Number(b.dataset.move));
    }));

    $$('.hb-row', v).forEach((row) => {
      // hold a habit to see how it has been going, rather than logging it
      longPress(row, () => {
        if (habitReorder) return;
        const h = habitById(row.dataset.habit);
        if (h) openHabitDetail(h.id);
      });
      row.addEventListener('click', (e) => {
        if (habitReorder) return;
        const h = habitById(row.dataset.habit);
        if (!h) return;
        if (h.source) { goHabitSource(h); return; }
        if (e.target.closest('[data-step]')) {
          e.stopPropagation();
          setHabitValue(h.id, habitValue(h.id) + (h.step || 1));
          save(); render();
          return;
        }
        if (habitType(h) === 'check') { toggleHabit(h); return; }
        openHabitPad(h, todayKey);
      });
    });
    $$('.hc-day', v).forEach((cell) => cell.addEventListener('click', () => openDaySheet(cell.dataset.day)));
    $('#hbViewBtn')?.addEventListener('click', () => {
      state.settings.habitView = hView === 'calendar' ? 'list' : 'calendar';
      save(); render();
    });
    $$('.hb-grid th[data-day]', v).forEach((th) => th.addEventListener('click', () => openDaySheet(th.dataset.day)));
    $$('.hb-grid td[data-cell]', v).forEach((cell) => cell.addEventListener('click', () => {
      const h = habitById(cell.dataset.cell);
      if (!h) return;
      if (h.source) { toast(esc(h.name) + ' fills in automatically'); return; }
      if (habitType(h) === 'check') { toggleHabit(h, cell.dataset.day); return; }
      openHabitPad(h, cell.dataset.day);
    }));
    // in list view, start on today rather than the 1st
    const scroll = $('#hbScroll');
    const todayRow = scroll && $('tr.is-today', scroll);
    if (scroll && todayRow) scroll.scrollTop = Math.max(0, todayRow.offsetTop - scroll.clientHeight / 2);
  }

  // tapping a linked habit takes you to wherever it gets filled in
  function goHabitSource(h) {
    const tab = HABIT_SOURCES[h.source]?.tab;
    if (tab === 'weight') { openWeightSheet(); return; }
    if (tab === 'meals') { mealDayOffset = 0; goTab('meals'); return; }
    if (tab === 'workout') { goTab('workout'); return; }
  }

  /* everything logged on one date, opened from the calendar */
  function openDaySheet(key) {
    const d = new Date(key + 'T00:00:00');
    const list = habitsList();
    const paint = () => habitsList().map((h) => {
      const val = habitValue(h.id, key);
      const ok = habitDone(h, key);
      const sub = habitType(h) === 'check'
        ? (ok ? 'Done' : 'Not yet')
        : habitFull(val) + ' / ' + habitFull(habitTarget(h)) + (habitUnit(h) ? ' ' + esc(habitUnit(h)) : '');
      return '<div class="hb-row ' + (ok ? 'is-done' : '') + (h.source ? ' is-auto' : '') + '" data-habit="' + esc(h.id) + '" role="button" tabindex="0">' +
        '<span class="hb-ico">' + habitIcon(h.icon) + '</span>' +
        '<div class="hb-body"><div class="hb-name">' + esc(h.name) + '</div><div class="hb-sub">' + sub + '</div></div>' +
        (h.source ? '<span class="hb-auto"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 3 5.5 13.5H11l-1 7.5L18.5 10H13Z"/></svg></span>' : '') +
        (habitType(h) === 'check'
          ? '<span class="hb-check" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12.6 10 17.6 19 6.8"/></svg></span>'
          : '<span class="hb-mini">' + habitRing(h, key) + (ok ? habitTick : '') + '</span>') +
      '</div>';
    }).join('');

    const mount = (body) => {
      $$('.hb-row', body).forEach((row) => row.addEventListener('click', () => {
        const h = habitById(row.dataset.habit);
        if (!h) return;
        if (h.source) { toast(esc(h.name) + ' fills in automatically'); return; }
        if (habitType(h) === 'check') {
          setHabitValue(h.id, habitDone(h, key) ? 0 : 1, key);
          save(); render();
          openSheet(title, paint(), mount);   // repaint in place
          return;
        }
        openHabitPad(h, key);
      }));
    };
    const title = key === dateKey() ? 'Today' : d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
    if (!list.length) { toast('No habits yet'); return; }
    openSheet(title, paint(), mount);
  }

  function toggleHabit(h, key = dateKey()) {
    const on = habitDone(h, key);
    setHabitValue(h.id, on ? 0 : 1, key);
    haptic(on ? 'tap' : 'tick');
    save(); render();
  }

  /* numeric pad for count habits (tap a value, then Track) */
  function openHabitPad(h, key = dateKey()) {
    const d = new Date(key + 'T00:00:00');
    const label = (key === dateKey() ? 'Today' : d.toLocaleDateString(undefined, { weekday: 'short' })) +
      ' · ' + d.getDate() + ' ' + d.toLocaleDateString(undefined, { month: 'short' }).toUpperCase();
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'del'];
    openSheet(h.name, '' +
      '<div class="pad-wrap">' +
        '<div class="pad-top"><span class="micro">' + esc(label) + '</span>' +
          '<span class="pad-target">Goal ' + habitShort(habitTarget(h)) + (h.unit ? ' ' + esc(h.unit) : '') + '</span></div>' +
        '<div class="pad-display"><span class="micro">' + esc((h.unit || 'amount').toUpperCase()) + '</span>' +
          '<div class="pad-value" id="padVal">' + (habitValue(h.id, key) || 0) + '</div></div>' +
        '<div class="pad-keys">' +
          keys.map((k) => '<button class="pad-key' + (k === 'del' ? ' pad-del' : '') + '" data-k="' + k + '">' +
            (k === 'del' ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h10.5v12H9L3.5 12Z"/><path d="M12.5 10l4 4M16.5 10l-4 4"/></svg>' : k) + '</button>').join('') +
        '</div>' +
        '<div class="pad-actions">' +
          '<button class="btn btn-ghost" id="padClear">Clear</button>' +
          '<button class="btn btn-primary" id="padSave">Track</button>' +
        '</div>' +
      '</div>', (body) => {
      // the current value is shown, but typing starts a fresh number
      let buf = String(habitValue(h.id, key) || '');
      let fresh = true;
      const disp = $('#padVal', body);
      const paint = () => { disp.textContent = buf === '' ? '0' : buf; };
      $$('.pad-key', body).forEach((b) => b.addEventListener('click', () => {
        const k = b.dataset.k;
        if (fresh && k !== 'del') { buf = ''; fresh = false; }
        if (k === 'del') { fresh = false; buf = buf.slice(0, -1); }
        else if (k === '.') { if (!buf.includes('.')) buf = (buf || '0') + '.'; }
        else buf = (buf === '0' ? '' : buf) + k;
        if (buf.replace('.', '').length > 7) buf = buf.slice(0, 8);
        paint();
      }));
      $('#padClear', body).addEventListener('click', () => { buf = ''; paint(); });
      $('#padSave', body).addEventListener('click', () => {
        setHabitValue(h.id, Number(buf) || 0, key);
        haptic(habitDone(h, key) ? 'tick' : 'tap');
        save(); closeSheet(); render();
      });
    });
  }


  /* ---- importing a habit's history from an exported file ----
     Samsung Health has no web API — nothing in a browser can read it live.
     What it does have is "Download personal data", which produces CSVs, and
     those we can read. The parser is deliberately loose so a Google Fit or
     Health Connect export works too. */

  function splitCsvLine(line) {
    const out = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) {
        if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
        else if (c === '"') q = false;
        else cur += c;
      } else if (c === '"') q = true;
      else if (c === ',') { out.push(cur); cur = ''; }
      else cur += c;
    }
    out.push(cur);
    return out;
  }

  function parseDayValue(raw) {
    const v = String(raw).trim();
    if (!v) return null;
    if (/^\d{10}$/.test(v)) return new Date(Number(v) * 1000);        // epoch seconds
    if (/^\d{13}$/.test(v)) return new Date(Number(v));               // epoch millis
    const d = new Date(v.replace(' ', 'T'));
    return isNaN(d) ? null : d;
  }

  // -> { days: {key: value}, count, span } or { error }
  function parseHabitCsv(text) {
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    if (!lines.length) return { error: 'That file is empty.' };
    let headerAt = -1, cols = null;
    for (let i = 0; i < Math.min(8, lines.length); i++) {
      const c = splitCsvLine(lines[i]).map((x) => x.trim().toLowerCase());
      const hasValue = c.some((x) => /(^|_)(step_count|steps|count|value|total)($|_)/.test(x));
      const hasDate = c.some((x) => /(time|date)/.test(x));
      if (hasValue && hasDate) { headerAt = i; cols = c; break; }
    }
    if (headerAt < 0) return { error: 'Could not find a date and a value column in that file.' };

    const pick = (patterns) => {
      for (const p of patterns) {
        const i = cols.findIndex((c) => p.test(c));
        if (i >= 0) return i;
      }
      return -1;
    };
    const valueIdx = pick([/^step_count$/, /^steps$/, /step/, /^count$/, /^value$/, /^total$/, /count/]);
    const dateIdx = pick([/^day_time$/, /^date$/, /^start_time$/, /^create_time$/, /date/, /time/]);
    if (valueIdx < 0 || dateIdx < 0) return { error: 'Could not find a date and a value column in that file.' };

    const days = {};
    for (let i = headerAt + 1; i < lines.length; i++) {
      const row = splitCsvLine(lines[i]);
      if (row.length <= Math.max(valueIdx, dateIdx)) continue;
      const d = parseDayValue(row[dateIdx]);
      const val = Number(String(row[valueIdx]).trim());
      if (!d || !Number.isFinite(val) || val <= 0) continue;
      const key = dateKey(d);
      days[key] = Math.max(days[key] || 0, Math.round(val));   // one row per day wins
    }
    const keys = Object.keys(days).sort();
    if (!keys.length) return { error: 'No usable rows in that file.' };
    return { days, count: keys.length, from: keys[0], to: keys[keys.length - 1] };
  }

  /* A file shared into the app lands in the cache; on the next load we read it
     out, ask which habit it belongs to, and import it. */
  function checkSharedImport() {
    const q = new URLSearchParams(location.search);
    if (!q.has('shared')) return;
    history.replaceState({}, '', location.pathname);
    if (q.get('shared') === 'error' || !('caches' in window)) { toast('Could not read the shared file'); return; }
    // search every cache: during an update the worker that stashed the file may
    // be a version ahead of this page
    caches.keys()
      .then((names) => Promise.all(names.map((n) => caches.open(n).then((c) => c.match('shared-import').then((r) => (r ? { c, r } : null))))))
      .then((hits) => hits.find(Boolean))
      .then((hit) => (hit ? hit.r.text().then((t) => { hit.c.delete('shared-import'); return t; }) : null))
      .then((text) => {
        if (!text) { toast('Nothing came through'); return; }
        const parsed = parseHabitCsv(text);
        if (parsed.error) { toast(parsed.error); return; }
        const targets = habitsList().filter((x) => habitType(x) === 'count' && !x.source);
        if (!targets.length) { toast('No amount-based habit to import into'); return; }
        openSheet('Imported file', '' +
          '<div class="imp-ok"><b>' + parsed.count + ' days</b> found, ' +
            esc(fmtShortDate(new Date(parsed.from + 'T12:00:00').getTime())) + ' – ' +
            esc(fmtShortDate(new Date(parsed.to + 'T12:00:00').getTime())) + '</div>' +
          '<div class="lib-group-title">Import into</div>' +
          targets.map((x) => '<div class="lib-item" data-into="' + esc(x.id) + '" role="button" tabindex="0">' +
            '<div><div class="li-name">' + esc(x.name) + '</div>' +
            '<div class="li-sub">goal ' + habitShort(habitTarget(x)) + ' ' + esc(habitUnit(x)) + '</div></div>' +
            '<span class="li-best">+</span></div>').join(''),
        (body) => {
          body.addEventListener('click', (e) => {
            const item = e.target.closest('[data-into]');
            if (!item) return;
            Object.entries(parsed.days).forEach(([key, val]) => setHabitValue(item.dataset.into, val, key));
            save(); closeSheet(); goTab(currentTab === 'habits' ? 'habits' : 'today');
            toast(parsed.count + ' days imported');
          });
        });
      })
      .catch(() => toast('Could not read the shared file'));
  }

  function openHabitImport(h) {
    openSheet('Import ' + h.name, '' +
      '<p class="confirm-msg">Nothing in a browser can read Samsung Health directly — it has no web API. What works is its export:</p>' +
      '<ol class="how-list">' +
        '<li>Samsung Health → <b>⋮</b> → Settings → <b>Download personal data</b></li>' +
        '<li>Unzip the file it gives you</li>' +
        '<li>Pick the file with <b>pedometer_day_summary</b> in its name</li>' +
      '</ol>' +
      '<button class="btn btn-primary" id="impPick">Choose a CSV file</button>' +
      '<input id="impFile" type="file" accept=".csv,text/csv,text/plain" hidden>' +
      '<div id="impOut"></div>',
    (body) => {
      const out = $('#impOut', body);
      $('#impPick', body).addEventListener('click', () => $('#impFile', body).click());
      $('#impFile', body).addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (!file) return;
        file.text().then((text) => {
          const res = parseHabitCsv(text);
          if (res.error) { out.innerHTML = '<p class="imp-err">' + esc(res.error) + '</p>'; return; }
          out.innerHTML =
            '<div class="imp-ok"><b>' + res.count + ' days</b> found, ' +
              esc(fmtShortDate(new Date(res.from + 'T12:00:00').getTime())) + ' – ' +
              esc(fmtShortDate(new Date(res.to + 'T12:00:00').getTime())) + '</div>' +
            '<button class="btn btn-primary" id="impGo">Import into ' + esc(h.name) + '</button>';
          $('#impGo', out).addEventListener('click', () => {
            Object.entries(res.days).forEach(([key, val]) => setHabitValue(h.id, val, key));
            save(); closeSheet(); render();
            toast(res.count + ' days imported');
          });
        }).catch(() => { out.innerHTML = '<p class="imp-err">Could not read that file.</p>'; });
      });
    });
  }

  /* One habit's own record: how it is going now, how it has gone, and every
     day of the last few weeks. Reached by holding the habit. */
  function openHabitDetail(id) {
    const h = habitById(id);
    if (!h) return;
    const today = new Date();
    const info = habitStreakInfo(h);
    const streak = info.count;
    const savedDays = new Set(info.saved);

    // the last 28 days, oldest first, in rows of seven
    const days = Array.from({ length: 28 }, (_, i) => {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (27 - i));
      const key = dateKey(d);
      const due = habitDueOn(h, key);
      return { key, n: d.getDate(), due, done: due && habitDone(h, key), value: habitValue(h.id, key) };
    });
    const due = days.filter((d) => d.due);
    const doneCount = due.filter((d) => d.done).length;
    const rate = due.length ? Math.round((doneCount / due.length) * 100) : 0;

    // the best run there has ever been, over everything logged
    const keys = Object.keys(state.habitLog || {}).sort();
    let best = 0, run = 0;
    if (keys.length) {
      const from = new Date(keys[0] + 'T12:00:00');
      for (const d = new Date(from); d <= today; d.setDate(d.getDate() + 1)) {
        const key = dateKey(d);
        if (!habitDueOn(h, key)) continue;
        if (habitDone(h, key)) { run++; best = Math.max(best, run); } else run = 0;
      }
    }
    best = Math.max(best, streak);
    const unitTxt = habitUnit(h) ? ' ' + habitUnit(h) : '';

    const serves = habitServes(h);
    openSheet(h.name, '' +
      '<div class="hd-stats">' +
        '<div><span class="micro">Streak</span><b>' + streak + '<i>' + (streak === 1 ? 'day' : 'days') + '</i></b></div>' +
        '<div><span class="micro">Best</span><b>' + best + '<i>' + (best === 1 ? 'day' : 'days') + '</i></b></div>' +
        '<div><span class="micro">28 days</span><b>' + rate + '<i>%</i></b></div>' +
        '<div><span class="micro">Done</span><b>' + doneCount + '<i>/' + due.length + '</i></b></div>' +
      '</div>' +
      '<div class="hd-grid">' +
        days.map((d) => '<span class="hd-cell' + (d.done ? ' is-done' : savedDays.has(d.key) ? ' is-saved' : d.due ? '' : ' is-off') + '"' +
          ' title="' + d.key + '">' + d.n + '</span>').join('') +
      '</div>' +
      '<p class="hd-legend">Green is done · faint is a day it was not due' + (savedDays.size ? ' · ringed is a miss the streak survived' : '') + '</p>' +
      (info.saved.length ? '<p class="hd-saved">Streak protection kept it going on ' +
        info.saved.slice(0, 3).map((k) => new Date(k + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })).join(', ') + '.</p>' : '') +
      (h.remind ? '<p class="hd-target">Reminder at ' + esc(h.remind) + ' on the days it is due</p>' : '') +
      (habitType(h) === 'count'
        ? '<p class="hd-target">Target ' + habitFull(habitTarget(h)) + esc(unitTxt) + ' a day</p>'
        : '') +
      (serves && serves.goal ? '<button class="td-more hd-goal" id="hdGoal"><b>For your goal<i>' + esc(serves.goal.title) + '</i></b><span>›</span></button>'
        : serves ? '<p class="hd-target">Part of ' + esc(serves.area) + '</p>' : '') +
      '<button class="btn btn-quiet" id="hdEdit" style="margin-top:14px">Edit habit</button>',
    (body) => {
      $('#hdGoal', body)?.addEventListener('click', () => {
        closeSheetNow();
        queueMicrotask(() => lifeRaw.openGoalSheet(serves.goal.id));
      });
      $('#hdEdit', body).addEventListener('click', () => {
        closeSheetNow();
        queueMicrotask(() => openHabitEditor(h.id));
      });
    });
  }

  function openHabitEditor(id) {
    const h = id ? habitById(id) : null;
    const draft = h ? { ...h } : { id: uid(), name: '', icon: 'check', type: 'check', target: 1, unit: '', step: 1 };
    openSheet(h ? 'Edit habit' : 'New habit', '' +
      '<div class="field"><label for="hbName">Name</label>' +
        '<input id="hbName" type="text" placeholder="e.g. Read" value="' + esc(draft.name) + '"></div>' +
      '<span class="micro" style="margin-bottom:8px">Icon</span>' +
      '<div class="icon-pick" id="hbIcons">' +
        HABIT_ICON_KEYS.map((k) => '<button class="ip-btn ' + (k === draft.icon ? 'is-on' : '') + '" data-icon="' + k + '" aria-label="' + k + '">' + habitIcon(k) + '</button>').join('') +
      '</div>' +
      (habitServes(draft) ? '<span class="micro" style="margin:14px 0 8px">Part of life</span>' +
        '<div class="src-pick" id="hbArea">' + LIFE.AREAS.map((a) => '<button data-area="' + a.id + '" class="' + (h && a.id === habitArea(h) ? 'is-on' : '') + '">' + esc(a.name) + '</button>').join('') + '</div>' : '') +
      '<span class="micro" style="margin:14px 0 8px">Due on</span>' +
      '<div class="src-pick" id="hbDue">' +
        '<button data-due="daily" class="' + ((draft.due || 'daily') === 'daily' ? 'is-on' : '') + '">Every day</button>' +
        '<button data-due="plan" class="' + (draft.due === 'plan' ? 'is-on' : '') + '">Training days</button>' +
        '<button data-due="days" class="' + (draft.due === 'days' ? 'is-on' : '') + '">Pick days</button>' +
      '</div>' +
      '<p class="due-note" id="dueNote"></p>' +
      '<div class="day-pick" id="hbDays" ' + (draft.due === 'days' ? '' : 'hidden') + '>' +
        ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((l, i) =>
          '<button data-day="' + i + '" class="' + (draft.days && draft.days[i] === false ? '' : 'is-on') + '">' + l + '</button>').join('') +
      '</div>' +
      '<div class="field" style="margin-top:14px"><label for="hbRemind">Reminder <span class="lbl-opt">optional</span></label>' +
        '<div class="rm-row"><input id="hbRemind" type="time" value="' + esc(draft.remind || '') + '">' +
        '<button class="chip-btn" id="hbRemindOff"' + (draft.remind ? '' : ' hidden') + '>No reminder</button></div>' +
        '<i class="field-hint">On the days it is due, at this time — skipped once it is done. Arrives on the installed app.</i></div>' +
      '<span class="micro" style="margin:14px 0 8px">Fills in</span>' +
      '<div class="src-pick" id="hbSource">' +
        '<button data-src="" class="' + (!draft.source ? 'is-on' : '') + '">By hand</button>' +
        Object.entries(HABIT_SOURCES).map(([k, v]) =>
          '<button data-src="' + k + '" class="' + (draft.source === k ? 'is-on' : '') + '">' + v.label + '</button>').join('') +
      '</div>' +
      '<div id="hbManual" ' + (draft.source ? 'hidden' : '') + '>' +
      '<span class="micro" style="margin:14px 0 8px">Type</span>' +
      '<div class="seg" id="hbType">' +
        '<button data-type="check" class="' + (draft.type === 'check' ? 'is-on' : '') + '">Done / not done</button>' +
        '<button data-type="count" class="' + (draft.type === 'count' ? 'is-on' : '') + '">Amount</button>' +
      '</div>' +
      '<div id="hbCountFields" ' + (draft.type === 'count' ? '' : 'hidden') + '>' +
        '<div class="field-row" style="margin-top:14px">' +
          '<div class="field"><label for="hbTarget">Daily goal</label><input id="hbTarget" type="number" inputmode="decimal" min="0" value="' + (draft.target || '') + '"></div>' +
          '<div class="field"><label for="hbUnit">Unit</label><input id="hbUnit" type="text" placeholder="pages" value="' + esc(draft.unit || '') + '"></div>' +
        '</div>' +
        '<div class="field"><label for="hbStep">+ button adds</label><input id="hbStep" type="number" inputmode="decimal" min="0" value="' + (draft.step || 1) + '"></div>' +
      '</div>' +
      '</div>' +
      (h && habitType(h) === 'count' && !h.source
        ? '<button class="btn btn-quiet" id="hbImport" style="margin-top:16px">Import history from a file</button>' : '') +
      '<button class="btn btn-primary" id="hbSave" style="margin-top:' + (h && habitType(h) === 'count' && !h.source ? '10px' : '16px') + '">' + (h ? 'Save habit' : 'Add habit') + '</button>' +
      (h ? '<button class="btn btn-danger" id="hbDel" style="margin-top:10px">Delete habit</button>' : ''),
    (body) => {
      $$('.ip-btn', body).forEach((b) => b.addEventListener('click', () => {
        draft.icon = b.dataset.icon;
        $$('.ip-btn', body).forEach((x) => x.classList.toggle('is-on', x === b));
      }));
      let area = null;                      // only what he picks; the guess stays a guess
      $$('#hbArea button', body).forEach((b) => b.addEventListener('click', () => {
        area = b.dataset.area;
        $$('#hbArea button', body).forEach((x) => x.classList.toggle('is-on', x === b));
      }));
      const note = $('#dueNote', body);
      const paintNote = () => {
        const mode = draft.due || 'daily';
        note.textContent = mode === 'plan'
          ? 'Only on days your weekly plan has a session. Rest days are skipped, and skipping one never breaks the streak.'
          : mode === 'days'
          ? 'Only on the days you pick below. The others are skipped rather than missed.'
          : 'Owed every day.';
      };
      paintNote();
      $$('#hbDue button', body).forEach((b) => b.addEventListener('click', () => {
        draft.due = b.dataset.due;
        if (draft.due === 'days' && !Array.isArray(draft.days)) draft.days = [true, true, true, true, true, true, true];
        $$('#hbDue button', body).forEach((x) => x.classList.toggle('is-on', x === b));
        $('#hbDays', body).hidden = draft.due !== 'days';
        paintNote();
      }));
      $$('#hbDays button', body).forEach((b) => b.addEventListener('click', () => {
        const i = Number(b.dataset.day);
        if (!Array.isArray(draft.days)) draft.days = [true, true, true, true, true, true, true];
        draft.days[i] = !(draft.days[i] !== false);
        b.classList.toggle('is-on', draft.days[i] !== false);
      }));

      $$('#hbSource button', body).forEach((b) => b.addEventListener('click', () => {
        draft.source = b.dataset.src || null;
        $$('#hbSource button', body).forEach((x) => x.classList.toggle('is-on', x === b));
        $('#hbManual', body).hidden = !!draft.source;
      }));
      $$('#hbType button', body).forEach((b) => b.addEventListener('click', () => {
        draft.type = b.dataset.type;
        $$('#hbType button', body).forEach((x) => x.classList.toggle('is-on', x === b));
        $('#hbCountFields', body).hidden = draft.type !== 'count';
      }));
      const imp = $('#hbImport', body);
      if (imp) imp.addEventListener('click', () => { closeSheetNow(); openHabitImport(h); });

      $('#hbRemindOff', body)?.addEventListener('click', () => {
        $('#hbRemind', body).value = '';
        $('#hbRemindOff', body).hidden = true;
      });
      $('#hbRemind', body).addEventListener('input', (e) => { $('#hbRemindOff', body).hidden = !e.target.value; });
      $('#hbSave', body).addEventListener('click', () => {
        const name = $('#hbName', body).value.trim();
        if (!name) { toast('Give the habit a name'); return; }
        draft.name = name;
        if (draft.due !== 'days') delete draft.days;
        const rm = $('#hbRemind', body).value;
        if (/^\d\d:\d\d$/.test(rm)) {
          draft.remind = rm;
          if (native()) nativeNotifyAllowed();     // the moment to ask: you just asked for one
        } else delete draft.remind;
        if (draft.source) {
          draft.type = HABIT_SOURCES[draft.source].type;
          draft.unit = HABIT_SOURCES[draft.source].unit;
          draft.step = 1;
        } else if (draft.type === 'count') {
          draft.target = Number($('#hbTarget', body).value) || 1;
          draft.unit = $('#hbUnit', body).value.trim();
          draft.step = Number($('#hbStep', body).value) || 1;
        } else { draft.target = 1; draft.unit = ''; draft.step = 1; }
        if (!state.habits) state.habits = [];
        const i = state.habits.findIndex((x) => x.id === draft.id);
        if (i >= 0) state.habits[i] = draft; else state.habits.push(draft);
        if (area) lifeCtx.setHabitArea(draft.id, area);
        save(); closeSheet(); goTab(currentTab === 'habits' ? 'habits' : 'today');
        toast(h ? 'Habit saved' : 'Habit added');
      });
      const del = $('#hbDel', body);
      if (del) del.addEventListener('click', () => {
        closeSheetNow();
        confirmAction({
          title: 'Delete habit',
          message: 'Delete "' + draft.name + '" and everything logged against it?',
          confirm: 'Delete habit',
          onCancel: () => openHabitEditor(draft.id),
          onConfirm: () => undoable('Habit deleted', () => {
            if (lifeCtx.week) lifeCtx.week.keep((m) => m.kind === 'week' || m.id.startsWith('habit:' + draft.id + ':'));
            // a challenge on it could not be met any more: another is offered
            const ch = life().challenges || {}, mon = dateKey(new Date(weekStart()));
            if (ch[mon] && ch[mon].kind === 'habit' && ch[mon].ref === draft.id) life().challenges = Object.fromEntries(Object.entries(ch).filter(([k]) => k !== mon));
            state.habits = state.habits.filter((x) => x.id !== draft.id);
            Object.keys(state.habitLog || {}).forEach((k) => {
              delete state.habitLog[k][draft.id];
              if (!Object.keys(state.habitLog[k]).length) delete state.habitLog[k];
            });
          }),
        });
      });
    });
  }

  /* ================= PROFILE TAB (trends / history / library / settings) ================= */

  // localStorage is the only copy of all this — nudge for a backup now and then
  // his own export, the weekly file or a PC sync: whichever is newest
  const lastBackupAt = () => Math.max(state.settings.lastExport || 0, state.settings.lastAutoBackup || 0, Number(pcCfg().last) || 0);
  function backupOverdue() {
    // a sync with the PC is a copy off the phone, as good as an export
    const last = lastBackupAt();
    const hasData = state.workouts.length > 3 || state.nutrition.meals.length > 10;
    return hasData && Date.now() - last > 30 * 864e5;
  }

  /* The Info tab: everything the PC has said, newest first, grouped by day,
     filterable by kind. What is new reads bright with a mark down the left;
     what has been seen sits back. Nothing else lives here — the connection
     and the PC pairing are under Settings, where the rest of the setup is. */
  /* ---------------- Plan: what awaits him ----------------
     The PC answers /bela/agenda with the next three weeks: classes (with
     paskaita/seminaras), tasks, darbai, egzaminai, skolos and įmokos. It is
     fetched on every PC sync and whenever the tab is opened, and kept here so
     the tab is never blank away from home. */
  const PLAN_KEY = 'bela-plan-v1';
  const PLAN_FILTERS = [['all', 'All'], ['university', 'Studies'], ['task', 'To do']];
  let agdFilter = 'all';
  let planBusy = false;

  function planCache() {
    try { return JSON.parse(localStorage.getItem(PLAN_KEY)) || { items: [], at: 0 }; }
    catch (e) { return { items: [], at: 0 }; }
  }
  function planSave(next) {
    try { localStorage.setItem(PLAN_KEY, JSON.stringify(next)); } catch (e) { /* full */ }
  }

  /* One fetch, shared by the sync button and the tab. Quiet failures: the
     cached plan is better than an error where a day should be. */
  async function planFetch(opts = {}) {
    const cfg = pcCfg();
    if (!cfg.host || !pcReachable() || planBusy) return false;
    planBusy = true;
    try {
      const res = await pcFetch('/bela/agenda', { method: 'GET' }, 12000);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (!data || !Array.isArray(data.items)) throw new Error('nothing');
      planSave({ items: data.items, at: Date.now(), from: data.from, to: data.to });
      planBadge();
      if (currentTab === 'plan' || currentTab === 'today') render();
      return true;
    } catch (err) {
      if (!opts.quiet) toast('Could not read the plan from the PC');
      return false;
    } finally { planBusy = false; }
  }

  const planToday = () => {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };
  /* Today's own items, for the dot on the tab and the Home line. */
  function planTodayItems() {
    const key = planToday();
    return planCache().items.filter((i) => i && i.date === key);
  }
  function planBadge() {
    const dot = document.getElementById('planTabDot');
    if (dot) dot.hidden = planTodayItems().length === 0;
  }

  const PLAN_MARK = {
    seminar: 'is-filled', lab: 'is-filled', exam: 'is-square', payment: 'is-square',
    task: 'is-soft', assignment: 'is-soft', skola: 'is-soft', deadline: 'is-soft', event: 'is-soft',
  };
  function planDayName(key) {
    const [y, m, d] = key.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    const today = planToday();
    if (key === today) return 'Today';
    const tm = new Date(); tm.setDate(tm.getDate() + 1);
    const tmKey = tm.getFullYear() + '-' + String(tm.getMonth() + 1).padStart(2, '0') + '-' + String(tm.getDate()).padStart(2, '0');
    if (key === tmKey) return 'Tomorrow';
    return dt.toLocaleDateString(undefined, { weekday: 'long' });
  }
  function planDayDate(key) {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  let planShowAll = false;          // Today shows the week; this opens the three weeks
  function renderPlan(root, opts = {}) {
    const v = root || $('#view');
    const compact = !!opts.compact;
    const cache = planCache();
    const cfg = pcCfg();
    const weekEnd = (() => { const d = new Date(); d.setDate(d.getDate() + 6); return dateKey(d); })();
    const all = cache.items.filter((i) => {
      if (agdFilter === 'all') return true;
      if (agdFilter === 'university') return i.area === 'university';
      return i.kind === 'task' || i.kind === 'assignment' || i.kind === 'deadline' || i.kind === 'skola' || i.kind === 'payment';
    });
    const items = compact && !planShowAll ? all.filter((i) => i.date <= weekEnd) : all;

    let body;
    if (!cfg.host) {
      body = '<p class="agd-empty">Pair with the PC first — Profile → Sync with the PC app.<br>Then your classes, darbai and terminai land here.</p>';
    } else if (!cache.items.length) {
      body = '<p class="agd-empty">Nothing read from the PC yet.<br>Open B.E.L.A on the PC, same Wi-Fi, and pull down.</p>';
    } else if (!items.length) {
      body = '<p class="agd-empty">Nothing under that filter in the next three weeks.</p>';
    } else {
      let day = '';
      body = items.map((i) => {
        let head = '';
        if (i.date !== day) {
          day = i.date;
          head = '<div class="agd-day' + (i.date === planToday() ? ' is-today' : '') + '">' +
            '<span class="agd-day-name">' + esc(planDayName(i.date)) + '</span>' +
            '<span class="agd-day-date">' + esc(planDayDate(i.date)) + '</span></div>';
        }
        const mark = PLAN_MARK[i.kind] || '';
        const sub = [i.label, i.detail].filter(Boolean).join(' · ');
        return head + '<div class="agd-row">' +
          '<span class="agd-time">' + esc(i.time || '—') + '</span>' +
          '<span class="agd-mark ' + mark + '"></span>' +
          '<span><span class="agd-title">' + esc(i.title) + '</span>' +
          (sub ? '<span class="agd-sub">' + esc(sub) + '</span>' : '') + '</span>' +
          '</div>';
      }).join('');
    }

    // nothing to show yet: one line, not half a screen
    if (compact && !cache.items.length) {
      v.innerHTML = '<div class="td-slim"><span><b>Calendar</b><i>' +
        (cfg.host ? (cache.at ? 'Nothing in the next three weeks' : 'Open B.E.L.A on the PC, same Wi-Fi') : 'Classes and deadlines from your PC') + '</i></span>' +
        '<button class="btn-mini" id="agdPair">' + (cfg.host ? 'Refresh' : 'Pair') + '</button></div>';
      $('#agdPair', v).addEventListener('click', () => { if (pcCfg().host) planFetch(); else openPcSync(); });
      if (Date.now() - (cache.at || 0) > 60000) planFetch({ quiet: true });
      return;
    }
    const when = cache.at ? 'updated ' + feedWhen(cache.at) : 'never read';
    v.innerHTML =
      '<div class="agd-head"><span class="micro">' + (compact ? 'Calendar' : 'WHAT AWAITS YOU') + '</span>' +
        '<span class="agd-when">' + esc(when) + '</span></div>' +
      '<div class="agd-chips">' +
        PLAN_FILTERS.map(([k, label]) => '<button class="agd-chip' + (agdFilter === k ? ' is-on' : '') +
          '" data-agd-filter="' + k + '">' + esc(label) + '</button>').join('') +
      '</div>' + body +
      (compact && all.length > items.length ? '<button class="td-more" id="agdAll">Next three weeks<span>›</span></button>' : '') +
      (compact && planShowAll && cache.items.length ? '<button class="td-more" id="agdLess">Just this week<span>›</span></button>' : '');
    $('#agdAll', v)?.addEventListener('click', () => { planShowAll = true; render(); });
    $('#agdLess', v)?.addEventListener('click', () => { planShowAll = false; render(); });

    $$('[data-agd-filter]', v).forEach((b) => b.addEventListener('click', () => {
      agdFilter = b.dataset.agdFilter;
      render();
    }));
    if (Date.now() - (cache.at || 0) > 60000) planFetch({ quiet: true });
  }

  function renderBela(root, opts = {}) {
    const v = root || $('#view');
    const cfg = feedCfg();
    const all = (feed ? feed.list() : []).filter((m) => !opts.skip || m.id !== opts.skip);
    const todayKey = fmtShortDate(Date.now());
    const shown = feedFilter === 'all' ? all : all.filter((m) => feedKind(m) === feedFilter);

    if (opts.compact && !cfg.topic && !all.length) {
      v.innerHTML = '<div class="td-slim"><span><b>PC messages</b><i>Morning brief, alerts, Sunday review</i></span>' +
        '<button class="btn-mini" id="infoSettings">Set up</button></div>';
      $('#infoSettings', v).addEventListener('click', openFeedSettings);
      return;
    }
    let list;
    if (!cfg.topic) {
      list = '<p class="empty-note" style="margin-top:24px">The PC app posts your morning brief, alerts and the Sunday review here.<br>' +
        'Set the topic under Settings → B.E.L.A feed.</p>' +
        '<button class="btn btn-quiet" id="infoSettings" style="margin-top:14px">Open settings</button>';
    } else if (!all.length) {
      list = '<p class="empty-note" style="margin-top:24px">Connected, nothing posted yet.<br>The first brief lands in the morning.</p>';
    } else if (!shown.length) {
      list = '<p class="empty-note" style="margin-top:24px">Nothing under ' +
        esc(FEED_FILTERS.find(([k]) => k === feedFilter)[1]) + ' yet.</p>';
    } else {
      let day = '';
      list = shown.map((m) => {
        const d = fmtShortDate(m.at);
        const head = d === day ? '' : '<h3 class="bela-day">' + esc(d === todayKey ? 'Today' : d) + '</h3>';
        day = d;
        return head +
          '<article class="bela-item' + (m.read ? ' is-read' : ' is-new') + '">' +
            '<span class="bela-kind">' + KIND_LABEL[feedKind(m)] + '</span>' +
            '<div class="bela-item-head">' +
              '<span class="bela-item-title">' + esc(feedTitle(m)) + '</span>' +
              '<span class="bela-when">' + esc(Date.now() - m.at < 86400000 ? feedWhen(m.at) : feedClock(m.at)) + '</span>' +
            '</div>' +
            (m.body ? '<p class="bela-item-body">' + esc(m.body).replace(/\n/g, '<br>') + '</p>' : '') +
          '</article>';
      }).join('');
    }

    v.innerHTML =
      (all.length
        ? '<div class="info-chips">' + FEED_FILTERS.map(([k, l]) =>
            '<button class="info-chip' + (feedFilter === k ? ' active' : '') + '" data-filter="' + k + '">' + l + '</button>').join('') + '</div>'
        : '') +
      list;

    const st = $('#infoSettings');
    if (st) st.addEventListener('click', openFeedSettings);
    $$('.info-chip').forEach((c) => c.addEventListener('click', () => {
      feedFilter = c.dataset.filter; render();
    }));
  }

  /* ---------------- Today ----------------
     He asked for Plan and Info (and the habits) on one page: the calendar
     first, kept fresh on its own, then the morning brief, today's habits,
     and the rest of what the PC said. The full habit calendar is a page of
     its own, one tap from here. */
  function latestBrief() {
    const list = feed ? feed.list() : [];
    const since = Date.now() - 20 * 3600e3;
    return list.find((m) => feedKind(m) === 'brief' && m.at >= since) || null;
  }
  /* ---------------- the Planner (18.0) ----------------
     Today and the goals page became one tab with four views: Day, Month, Goals, Year.
     The page is js/planner.js, goals and year js/planner-goals.js, the drawn
     range at the top js/planner-scene.js. If any of them fails to load, the
     plain Today below still works. */
  Object.assign(lifeCtx, {
    calendar: () => ({ items: planCache().items, at: planCache().at || 0, paired: !!pcCfg().host }),
    refreshCalendar: () => planFetch({ quiet: true }), pairCalendar: () => openPcSync(),
    calendarHTML: (root) => renderPlan(root, { compact: true }),
    brief: () => latestBrief(), feedInto: (root, skip) => renderBela(root, { compact: true, skip }),
    habitTap: (id, key) => { const h = habitById(id); if (!h) return; if (h.source) goHabitSource(h); else if (habitType(h) === 'check') toggleHabit(h, key || dateKey()); else openHabitPad(h, key || dateKey()); },
    habitDetail: (id) => openHabitDetail(id), habitNew: () => openHabitEditor(), habitPage: () => goTab('habits'),
    openDay: (key) => openDaySummary(key), openWeight: () => openWeightSheet(),
    // the routines and what is planned for a day; setting one writes this week's plan only
    routines: () => allTemplates().map((t) => ({ id: t.id, name: t.name })),
    planDay: (key, tplId) => {
      const d = new Date(key + 'T12:00:00'), off = Math.round((weekStart(d) - weekStart()) / (7 * DAY));
      const days = planFor(off).slice(); days[(d.getDay() + 6) % 7] = tplId || null;
      undoable('Plan changed', () => setWeekPlan(off, days));
    },
  });
  const planner = (() => {
    try { return window.BelaPlanner.create(lifeCtx, lifeRaw); } catch (e) { console.error(e); return null; }
  })();
  // at: { key } for a day, { goal } for one of the goals
  function plannerGo(view, at) {
    if (!planner || !view) return;
    planner.show(view, at || {});
  }
  const openPlannerDay = (key) => goTab('today', 'day', { key });
  const openPlannerGoal = (id) => goTab('today', 'goals', { goal: id });
  function renderToday() {
    const v = $('#view');
    if (planner) {
      try { planner.render(v); return; } catch (e) { console.error(e); }
    }
    const brief = latestBrief();
    const d = new Date();
    const key = dateKey(d);
    const tasks = lifeUI.todayTasksHTML();
    const mine = tasks ? life().tasks.filter((t) => (t.doneAt ? dateKey(new Date(t.doneAt)) === key : t.date && t.date <= key)) : [];
    const hb = habitsDone(key);
    const total = mine.length + hb.total, left = mine.filter((t) => !t.doneAt).length + hb.total - hb.done;
    const due = lifeDue();
    // the calendar comes first when there is something in it, else it waits below the day
    const calFirst = planCache().items.length > 0;
    const cal = '<section class="card td-sec" id="tdCal"></section>';
    v.innerHTML =
      '<div class="page-head"><div><h2>Today</h2><p class="subtitle">' +
        esc(d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })) + '</p></div></div>' +
      (calFirst ? cal : '') +
      (brief
        ? '<section class="card td-sec td-brief' + (brief.read ? '' : ' is-new') + '"><div class="td-head"><span class="micro">Morning brief</span>' +
            '<span class="td-sub">' + esc(feedClock(brief.at)) + '</span></div>' +
            '<p class="td-brief-body">' + esc(brief.body || feedTitle(brief)).replace(/\n/g, '<br>') + '</p></section>'
        : '') +
      '<section class="card td-sec" id="tdLeft">' +
        '<div class="td-lead"><h3>Your day</h3>' + (total ? '<span class="td-sub' + (left ? '' : ' all-done') + '">' + (left ? left + ' of ' + total + ' left' : 'All done') + '</span>' : '') + '</div>' +
        (due ? '<button class="td-due" id="tdDue"><b>' + esc(due.text) + '</b><span>›</span></button>' : '') +
        (tasks ? '<div id="tdTasks">' + tasks + '</div>' : '') +
        '<div id="tdHabits"></div></section>' +
      (calFirst ? '' : cal) +
      '<section class="td-sec td-feed" id="tdFeed"></section>';
    renderPlan($('#tdCal', v), { compact: true });
    $('#tdDue', v)?.addEventListener('click', due && due.go);
    if ($('#tdTasks', v)) lifeUI.wireTodayTasks($('#tdTasks', v));
    renderHabits($('#tdHabits', v), { compact: true });
    renderBela($('#tdFeed', v), { compact: true, skip: brief ? brief.id : null });
    if ($('#tdFeed > .td-slim', v)) $('#tdFeed', v).classList.add('card');
  }
  // the calendar keeps itself current while Today is open
  setInterval(() => {
    if (currentTab === 'today' && !document.hidden && !$('#sheetRoot').children.length) planFetch({ quiet: true });
  }, 5 * 60000);

  /* One line for the settings sheet that says where the feed stands. */
  function feedStatusText() {
    const cfg = feedCfg();
    if (!feed || !cfg.topic) return 'Not connected.';
    const err = feed.lastError();
    const last = feed.lastPollAt();
    const unread = feed.unread();
    if (err) return 'Last check failed · ' + (err === 'offline' ? 'no connection' : err) + '.';
    if (!last) return 'Connected.';
    return 'Connected · checked ' + fmtAgo(last) + (unread ? ' · ' + unread + ' unread' : '') + '.';
  }

  /* Where the topic and the relay are set. The relay is a field rather than
     a constant because ntfy can be self-hosted, and then it is one address
     change here instead of a new build. */
  function openFeedSettings() {
    const cfg = feedCfg();
    openSheet('Messages from the PC', `
      <p class="sheet-note">Enter the same topic as in B.E.L.A on the PC.
      Anyone who knows it can read your messages, so keep it long and private.</p>
      <p class="feed-state">${esc(feedStatusText())}</p>
      <div class="field">
        <label for="feedTopic">Topic</label>
        <input id="feedTopic" type="text" inputmode="url" autocomplete="off" spellcheck="false"
          placeholder="bela-..." value="${esc(cfg.topic || '')}">
      </div>
      <div class="field">
        <label for="feedServer">Relay</label>
        <input id="feedServer" type="text" inputmode="url" autocomplete="off" spellcheck="false"
          placeholder="https://ntfy.sh" value="${esc(cfg.server || '')}">
        <i class="field-hint">Leave blank unless you run your own server.</i>
      </div>
      <button class="btn btn-primary" id="feedSave" style="margin-top:8px">Save</button>
      <button class="btn btn-quiet" id="feedCheck" style="margin-top:10px">Check now</button>
      ${feed && feed.list().length ? '<button class="btn btn-danger" id="feedClear" style="margin-top:12px">Clear this feed</button>' : ''}
      <p class="muted" style="margin-top:14px">Messages stay on this phone. The relay keeps them for about a day.</p>
    `, (body) => {
      $('#feedSave', body).addEventListener('click', () => {
        const topic = $('#feedTopic', body).value.trim();
        const server = $('#feedServer', body).value.trim();
        const had = !!feedCfg().topic;
        setFeedCfg({ topic, server });
        closeSheet();
        if (topic) {
          toast(had ? 'Saved' : 'Connected — checking…');
          feedPoll({ notify: had }).then(() => { feedBadge(); render(); });
        } else { toast('Disconnected'); render(); }
      });
      $('#feedCheck', body).addEventListener('click', () => {
        const topic = $('#feedTopic', body).value.trim();
        if (!topic) { toast('Enter a topic first'); return; }
        setFeedCfg({ topic, server: $('#feedServer', body).value.trim() });
        feedPoll().then((r) => {
          toast(!r ? 'Nothing to check'
            : r.ok ? (r.fresh ? r.fresh + ' new' : 'Up to date')
              : r.reason === 'offline' ? 'No connection' : 'Relay said ' + r.reason);
          feedBadge(); render();
        });
      });
      const clr = $('#feedClear', body);
      if (clr) clr.addEventListener('click', () => { feed.clear(); closeSheet(); toast('Cleared'); render(); });
    });
  }

  /* ---- am I getting better? (17.1) ----
     The first thing Profile answers, from the logs: the main lifts over the
     last twelve weeks, the trend weight over four, sessions against the plan.
     A figure that cannot be known yet says what it is waiting for. */
  function gettingBetter() {
    const from = Date.now() - 84 * DAY;
    const lifts = topLifts().map((e) => {
      const ss = liftSessions(e.id).filter((x) => x.t >= from).sort((a, b) => a.t - b.t);
      if (ss.length < 4 || ss[ss.length - 1].t - ss[0].t < 14 * DAY) return null;
      const top = (list) => Math.max(...list.map((x) => x.best));
      return { name: e.name, pct: (top(ss.slice(-2)) / top(ss.slice(0, 2)) - 1) * 100, days: (ss[ss.length - 1].t - ss[0].t) / DAY };
    }).filter(Boolean).slice(0, 4);
    const strength = lifts.length ? { pct: Math.round(lifts.reduce((n, l) => n + l.pct, 0) / lifts.length * 10) / 10, n: lifts.length, name: lifts[0].name,
      weeks: Math.max(2, Math.round(Math.max(...lifts.map((l) => l.days)) / 7)) } : null;

    let weight = null;
    let r = null;
    try { r = coachReport(); } catch (e) { /* the other figures still stand */ }
    const tr = r ? r.nut.series.slice(-29) : [];
    if (tr.length >= 7) {
      const change = Math.round((tr[tr.length - 1].trend - tr[0].trend) * 10) / 10;
      const aim = r.nut.goal === 'cut' ? -1 : r.nut.goal === 'gain' ? 1 : 0;
      weight = { now: tr[tr.length - 1].trend, change, days: tr.length - 1, aim, good: aim ? change * aim >= 0.2 : Math.abs(change) <= 0.5 };
    }

    // the coach's own count, so the two pages never disagree
    const weeks = r ? Math.max(1, Math.round(r.tr.weeks)) : 1;
    const steadyPer = r ? Math.round(r.tr.sessions28 / weeks * 10) / 10 : 0;
    const plan = (state.schedule || []).filter((x) => x && x !== 'rest').length;
    const steady = { per: steadyPer, plan, weeks };
    return { strength, weight, steady };
  }
  /* `bare`: You vs you already gives the answer and the figures above, so only
     the goals are left to show. Two sets of numbers over two different spans
     would only leave him wondering which is right. */
  function betterHTML(bare = false) {
    if (state.workouts.length < 2 && !bare) return '';
    const { strength, weight, steady } = gettingBetter();
    const u = esc(unit()), sign = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + fmtNum(Math.abs(n));
    const said = [];
    if (strength) said.push(strength.pct >= 1 ? 'You are getting stronger' : strength.pct <= -2 ? 'Your lifts are down a little' : 'Your strength is holding');
    if (weight && weight.aim) said.push(weight.good ? 'your weight is moving toward its goal' : Math.abs(weight.change) < 0.2 ? 'your weight has not moved yet' : 'your weight is moving away from its goal');
    const steadyOk = steady.plan ? steady.per >= steady.plan * 0.75 : steady.per >= 2;
    const joined = said.length < 2 ? said.join('') : said[0] + (/stronger|holding/.test(said[0]) === !!weight.good ? ', and ' : ', but ') + said[1];
    const line = (joined ? joined.replace(/^./, (c) => c.toUpperCase()) + '. ' : '') + (steadyOk ? 'You are keeping to your training.' : 'More regular training would help most.');
    const fig = (label, value, sub) => '<div><span class="micro">' + label + '</span><b>' + value + '</b><em>' + sub + '</em></div>';
    let goals = [];
    // what he works on now, then what he reached lately, at most three
    try { goals = openGoals().concat(life().goals.filter((g) => !g.archived && g.doneAt).sort((a, b) => b.doneAt - a.doneAt)).slice(0, 3).map((g) => ({ g, x: LIFE.goal(lifeSnapshot(), g) })); } catch (e) { /* the figures stand without them */ }
    if (bare && !goals.length) return '';
    return '<section class="card better' + (bare ? ' is-goals' : '') + '" id="better">' + (bare ? '' :
      '<p class="bt-line">' + esc(line) + '</p>' +
      '<button class="bt-figs" id="btCoach" aria-label="Open the coach">' +
        (strength ? fig('Strength', sign(strength.pct) + '<i>%</i>', (strength.n === 1 ? esc(strength.name) : strength.n + ' main lifts') + ', ' + strength.weeks + ' weeks') : fig('Strength', '…', 'four sessions of a lift')) +
        (weight ? fig('Trend weight', sign(weight.change) + '<i> ' + u + '</i>', 'now ' + fmtNum(Math.round(weight.now * 10) / 10) + ', ' + (weight.days >= 14 ? Math.round(weight.days / 7) + ' weeks' : weight.days + ' days')) : fig('Trend weight', '…', 'a week of weigh-ins')) +
        fig('Training', fmtNum(steady.per) + '<i>/wk</i>', steady.plan ? 'plan is ' + steady.plan : 'last ' + plural(steady.weeks, 'week')) +
      '</button>') +
      (goals.length ? '<button class="bt-goals" id="btGoals">' +
        '<span class="bt-head"><b>Your goals</b><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9.5 6 6 6-6 6"/></svg></span>' +
        goals.map(({ g, x }) => '<span class="bt-goal' + (g.doneAt || x.reached ? ' is-done' : '') + '"><span>' + esc(g.title) + '</span><em>' + esc(g.doneAt || x.reached ? 'Reached' : goalNow(g, x)) + '</em>' +
          '<i class="bt-track"><i style="width:' + Math.round((g.doneAt || x.reached ? 1 : x.pct || 0) * 100) + '%"></i></i></span>').join('') +
      '</button>' : '') +
    '</section>';
  }

  function renderProfile() {
    const v = $('#view');
    const vs = progressSeg === 'week' && lifeCtx.versus ? lifeCtx.versus.cardHTML() : '';
    v.innerHTML = `
      <div class="home-top pf-head">
        <h2 class="profile-title">${avatarHTML('pt-avatar')}${esc(state.settings.name || 'Profile')}</h2>
        <button class="icon-btn" id="profileSettings" aria-label="Settings">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2zM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z"/></svg>
        </button>
      </div>
      <div class="seg" id="progSeg">
        <button data-seg="week" class="${progressSeg === 'week' ? 'on' : ''}">Progress</button>
        <button data-seg="trends" class="${progressSeg === 'trends' ? 'on' : ''}">Trends</button>
        <button data-seg="history" class="${progressSeg === 'history' ? 'on' : ''}">History</button>
        <button data-seg="library" class="${progressSeg === 'library' ? 'on' : ''}">Exercises</button>
      </div>
      ${progressSeg === 'week' ? `
      ${vs}
      ${betterHTML(/data-versus/.test(vs))}
      ${lifeCtx.week ? lifeCtx.week.shortHTML() : ''}
      ${(() => {
        const { score, gaps } = scoreGaps();
        return `
      <button class="card score-card" id="scoreCard">
        <div class="sc-ring">
          <svg viewBox="0 0 56 56" aria-hidden="true">
            <circle cx="28" cy="28" r="26" fill="none" stroke="var(--surface-2)" stroke-width="3.4"/>
            <circle cx="28" cy="28" r="26" fill="none" stroke="${score.total >= 100 ? 'var(--done)' : 'var(--ink-1)'}" stroke-width="3.4" stroke-linecap="round"
              stroke-dasharray="163.4" stroke-dashoffset="${(163.4 * (1 - score.total / 100)).toFixed(1)}" transform="rotate(-90 28 28)"/>
          </svg>
          <b>${score.total}</b>
        </div>
        <div class="sc-body">
          <div class="sc-title">Today${score.total >= 100 ? ' · perfect day' : ''}</div>
          <div class="sc-parts">
            <span>Training ${score.parts.training}/30</span>
            <span>Nutrition ${score.parts.nutrition}/30</span>
            <span>Habits ${score.parts.habits}/30</span>
            <span>Weigh-in ${score.parts.weight}/10</span>
          </div>
          <div class="sc-gap">${gaps.length ? 'Still open: ' + gaps.join(' · ') : 'Everything done, nothing left today.'}</div>
        </div>
      </button>`;
      })()}
      ${backupOverdue() ? `
      <button class="card backup-nudge" id="backupNudge">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15.5V4.5M8 8.5 12 4.5l4 4M4.5 15.5v3a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5v-3"/></svg>
        <span><b>Back up your data</b>${lastBackupAt() ? 'The last copy is from ' + fmtShortDate(lastBackupAt()) + '.' : 'There is no copy yet.'} Everything lives only on this phone.</span>
      </button>` : ''}` : ''}
      <div id="segBody"></div>`;

    $('#profileSettings').addEventListener('click', openSettings);
    $('#btGoals')?.addEventListener('click', () => goTab('today', 'goals'));
    if (lifeCtx.versus) lifeCtx.versus.wire(v);
    $('#pwAllMarks')?.addEventListener('click', () => { goTab('today', 'year'); setTimeout(() => $('#pwMarks')?.scrollIntoView({ block: 'start' }), 60); });
    $('#btCoach')?.addEventListener('click', openCoach);
    $('#scoreCard')?.addEventListener('click', () => openDaySummary(dateKey()));
    const nudge = $('#backupNudge');
    if (nudge) nudge.addEventListener('click', openSettings);
    $('#progSeg').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-seg]');
      if (!b) return;
      progressSeg = b.dataset.seg;
      render();
    });

    const body = $('#segBody');
    if (progressSeg === 'week') renderWeekReview(body);
    else if (progressSeg === 'trends') renderTrends(body);
    else if (progressSeg === 'history') renderHistory(body);
    else renderExerciseLibrary(body);
  }

  /* -------- trends (charts) -------- */

  function exercisesWithHistory() {
    const ids = new Set();
    for (const w of state.workouts) for (const ex of w.exercises) if (ex.sets.length) ids.add(ex.exerciseId);
    return [...ids].map(exerciseById).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
  }

  /* A treadmill has no one-rep max. What it has is how far you went and how
     fast, so that is what is drawn: distance per session where there is any,
     minutes where there is not, with the pace on the tooltip. */
  function cardioSeries(exerciseId) {
    const points = [];
    for (const w of [...state.workouts].sort((a, b) => a.startedAt - b.startedAt)) {
      const ex = w.exercises.find((e) => e.exerciseId === exerciseId);
      if (!ex) continue;
      const sets = ex.sets.filter((s) => (s.type || 'N') !== 'W' && (s.reps || s.weight));
      if (!sets.length) continue;
      const min = sets.reduce((t, s) => t + (Number(s.reps) || 0), 0);
      const km = sets.reduce((t, s) => t + (Number(s.weight) || 0), 0);
      const kmh = km && min ? Math.round((km / (min / 60)) * 10) / 10 : null;
      points.push({
        t: w.startedAt,
        v: km ? Math.round(km * 100) / 100 : min,
        note: cardioText({ reps: min, weight: km, kmh }),
      });
    }
    return points;
  }
  const cardioPlotsKm = (pts) => pts.some((p) => p.note && / km/.test(p.note));

  function strengthSeries(exerciseId) {
    const points = [];
    for (const w of [...state.workouts].sort((a, b) => a.startedAt - b.startedAt)) {
      const ex = w.exercises.find((e) => e.exerciseId === exerciseId);
      if (!ex) continue;
      let best = 0, bestSet = null;
      for (const s of ex.sets) {
        if ((s.type || 'N') === 'W') continue;
        const val = est1RM(s.weight, s.reps);
        if (val > best) { best = val; bestSet = s; }
      }
      if (best > 0) points.push({ t: w.startedAt, v: Math.round(best * 10) / 10, set: bestSet });
    }
    return points;
  }

  function weeklyVolume() {
    const weeks = [];
    const now = new Date();
    const day = (now.getDay() + 6) % 7;
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - day);
    for (let i = 7; i >= 0; i--) {
      const start = new Date(monday); start.setDate(start.getDate() - i * 7);
      const end = new Date(start); end.setDate(end.getDate() + 7);
      const vol = state.workouts
        .filter((w) => w.startedAt >= start.getTime() && w.startedAt < end.getTime())
        .reduce((s, w) => s + workoutVolume(w), 0);
      weeks.push({ label: fmtShortDate(start.getTime()), start: start.getTime(), v: Math.round(vol) });
    }
    return weeks;
  }

  let bodyMetric = 'weight';

  function bodySeries(metric) {
    const src = metric === 'weight'
      ? state.nutrition.weights
      : state.nutrition.measurements.filter((m) => m.key === metric);
    return [...src]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((w) => ({ t: new Date(w.date + 'T12:00:00').getTime(), v: w.value }));
  }

  function openMeasureSheet() {
    const todayKey = dateKey();
    const latest = (key) => {
      const rows = state.nutrition.measurements.filter((m) => m.key === key).sort((a, b) => a.date.localeCompare(b.date));
      return rows[rows.length - 1]?.value;
    };
    openSheet('Log measurement', `
      <div class="field-row">
        <div class="field"><label for="msKey">Measurement</label>
          <select id="msKey">${Object.entries(MEASURE_LABELS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></div>
        <div class="field"><label for="msVal">Value (cm)</label>
          <input id="msVal" type="number" inputmode="decimal" min="0" step="0.1" placeholder="${latest('waist') ?? ''}"></div>
      </div>
      <button class="btn btn-primary" id="msSave">Save</button>
      <p class="muted" style="margin-top:14px">${Object.entries(MEASURE_LABELS).map(([k, l]) => {
        const v = latest(k);
        return v ? `${l}: <b>${fmtNum(v)} cm</b>` : null;
      }).filter(Boolean).join(' · ') || 'No measurements yet.'}</p>
    `, (body) => {
      const keySel = $('#msKey', body), valIn = $('#msVal', body);
      keySel.addEventListener('change', () => { valIn.placeholder = latest(keySel.value) ?? ''; });
      $('#msSave', body).addEventListener('click', () => {
        const val = Number(valIn.value);
        if (!val || val <= 0) { toast('Enter a value'); return; }
        const key = keySel.value;
        state.nutrition.measurements = state.nutrition.measurements.filter((m) => !(m.date === todayKey && m.key === key));
        state.nutrition.measurements.push({ date: todayKey, key, value: Math.round(val * 10) / 10 });
        save(); closeSheet(); render();
        toast(`${MEASURE_LABELS[key]} logged`);
      });
    });
  }


  /* ---- weekly review: the week in one screen ---- */
  let reviewOffset = 0;   // 0 = this week, -1 = last week…

  function renderWeekReview(el) {
    const today = new Date();
    const dow = (today.getDay() + 6) % 7;
    const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - dow + reviewOffset * 7);
    const days = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday); d.setDate(d.getDate() + i);
      return dateKey(d);
    });
    const todayKey = dateKey();
    const past = days.filter((k) => k <= todayKey);
    const t = state.nutrition.targets;
    const list = habitsList();

    const scores = past.map((k) => dayScore(k).total);
    const avgScore = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : 0;
    const sessions = state.workouts.filter((w) => days.includes(dateKey(new Date(w.startedAt))));
    const volume = sessions.reduce((sum, w) => sum + workoutVolume(w), 0);
    const daysWithMeals = past.filter((k) => mealsForDay(k).length);
    const avgKcal = daysWithMeals.length
      ? Math.round(daysWithMeals.reduce((sum, k) => sum + dayTotals(k).kcal, 0) / daysWithMeals.length) : 0;
    const avgProtein = daysWithMeals.length
      ? Math.round(daysWithMeals.reduce((sum, k) => sum + dayTotals(k).protein, 0) / daysWithMeals.length) : 0;
    const habitSlots = list.length * past.length;
    const habitHits = list.reduce((sum, h) => sum + past.filter((k) => habitDone(h, k)).length, 0);
    const habitPct = habitSlots ? Math.round((habitHits / habitSlots) * 100) : 0;
    const wStart = past.map((k) => weightOn(k)).find(Boolean);
    const wEndArr = past.map((k) => weightOn(k)).filter(Boolean);
    const wEnd = wEndArr[wEndArr.length - 1];
    const wDelta = wStart && wEnd && wStart !== wEnd ? wEnd.value - wStart.value : null;
    const label = reviewOffset === 0 ? 'This week' : reviewOffset === -1 ? 'Last week'
      : monday.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

    /* The same figures for the week before. A week on its own says what you
       did; next to the one before it, it says whether that is more or less.
       Only the days that had run their course by this point last week count,
       so a Tuesday is not measured against a whole week. */
    const prevMonday = new Date(monday); prevMonday.setDate(prevMonday.getDate() - 7);
    const prevDays = Array.from({ length: past.length }, (_, i) => {
      const d = new Date(prevMonday); d.setDate(d.getDate() + i);
      return dateKey(d);
    });
    const prevSessions = state.workouts.filter((w) => prevDays.includes(dateKey(new Date(w.startedAt))));
    const prevVolume = prevSessions.reduce((sum, w) => sum + workoutVolume(w), 0);
    const prevMealDays = prevDays.filter((k) => mealsForDay(k).length);
    const prevKcal = prevMealDays.length
      ? Math.round(prevMealDays.reduce((sum, k) => sum + dayTotals(k).kcal, 0) / prevMealDays.length) : 0;
    const prevProtein = prevMealDays.length
      ? Math.round(prevMealDays.reduce((sum, k) => sum + dayTotals(k).protein, 0) / prevMealDays.length) : 0;
    const prevHabitSlots = list.length * prevDays.length;
    const prevHabitHits = list.reduce((sum, h) => sum + prevDays.filter((k) => habitDone(h, k)).length, 0);
    const prevHabitPct = prevHabitSlots ? Math.round((prevHabitHits / prevHabitSlots) * 100) : 0;

    /* Records set this week, which is the part of a week worth remembering. */
    const prs = sessions.flatMap((w) => workoutPRs(w).map((set) => ({
      name: exerciseById(set.exerciseId)?.name ?? 'Exercise', weight: set.weight, reps: set.reps,
    })));

    // "+3 sessions", "−120 kcal a day": the change, in the unit it belongs to
    const delta = (now, before, opts = {}) => {
      if (!before && !now) return opts.none || '';
      if (!before) return opts.first || 'first week';
      const diff = now - before;
      if (!diff) return 'same as last week';
      const n = opts.round ? Math.round(Math.abs(diff)).toLocaleString() : fmtNum(roundWeight(Math.abs(diff)));
      return (diff > 0 ? '↑ ' : '↓ ') + n + (opts.suffix || '') + ' vs last week';
    };

    const loggedDays = past.filter((k) => mealsForDay(k).length || weightOn(k) ||
      state.workouts.some((w) => dateKey(new Date(w.startedAt)) === k)).length;
    const stat = (label2, value, sub, trend) =>
      '<div class="rv-stat"><span class="micro">' + label2 + '</span><b>' + value + '</b>' +
        (sub ? '<i>' + sub + '</i>' : '') +
        (trend ? '<u class="' + (/↑/.test(trend) ? 'up' : /↓/.test(trend) ? 'down' : '') + '">' + trend + '</u>' : '') +
      '</div>';

    el.innerHTML =
      '<div class="day-nav rv-nav">' +
        '<button id="rvPrev" aria-label="Previous week">‹</button>' +
        '<span class="dn-label">' + esc(label) + '</span>' +
        '<button id="rvNext" aria-label="Next week" ' + (reviewOffset >= 0 ? 'disabled style="opacity:0.35"' : '') + '>›</button>' +
      '</div>' +

      '<div class="card rv-score">' +
        '<div class="rv-head"><span class="micro">Average score</span><span class="rv-big ' + (avgScore >= 80 ? 'all-done' : '') + '">' + avgScore + '<i>/100</i></span></div>' +
        '<p class="rv-logged">' + loggedDays + ' of ' + plural(past.length, 'day') + ' logged</p>' +
        '<div class="rv-days">' + days.map((k, i) => {
          const future = k > todayKey;
          const sc = future ? 0 : dayScore(k).total;
          return '<button class="rv-day' + (k === todayKey ? ' is-today' : '') + (future ? ' is-future' : '') + '" data-day="' + k + '"' + (future ? ' disabled' : '') + '>' +
            '<i style="height:' + (future ? 0 : Math.max(4, sc)) + '%"></i>' +
            '<span>' + ['M', 'T', 'W', 'T', 'F', 'S', 'S'][i] + '</span></button>';
        }).join('') + '</div>' +
      '</div>' +

      '<div class="card rv-grid">' +
        stat('Sessions', sessions.length,
          sessions.length ? sessions.map((w) => w.name).slice(0, 2).join(' · ') + (sessions.length > 2 ? ' …' : '') : 'None yet',
          delta(sessions.length, prevSessions.length, { none: '' })) +
        stat('Volume', Math.round(volume).toLocaleString(), esc(unit()) + ' lifted',
          delta(volume, prevVolume, { round: true, suffix: ' ' + unit() })) +
        stat('Habits', habitPct + '%', habitHits + ' of ' + habitSlots,
          delta(habitPct, prevHabitPct, { suffix: ' points' })) +
        stat('Avg calories', avgKcal ? avgKcal.toLocaleString() : '—', t.kcal ? 'target ' + t.kcal.toLocaleString() : '',
          delta(avgKcal, prevKcal, { round: true, suffix: ' kcal' })) +
        stat('Avg protein', avgProtein ? avgProtein + ' g' : '—', t.protein ? 'target ' + t.protein + ' g' : '',
          delta(avgProtein, prevProtein, { suffix: ' g' })) +
        stat('Bodyweight', wEnd ? fmtNum(wEnd.value) + ' ' + esc(unit()) : '—',
          wDelta != null ? (wDelta > 0 ? '+' : wDelta < 0 ? '−' : '') + fmtNum(Math.abs(roundWeight(wDelta))) + ' ' + esc(unit()) + ' over the week' : 'Weigh in twice to compare') +
      '</div>' +

      (prs.length
        ? '<div class="card rv-prs">' +
            '<div class="rv-head"><span class="micro">Records this week</span>' +
              '<span class="rv-pr-count">' + prIcon('pr-mark pr-inline') + ' ' + prs.length + '</span></div>' +
            '<ul class="rv-pr-list">' + prs.slice(0, 6).map((p) =>
              '<li><span>' + esc(p.name) + '</span><b>' + fmtNum(p.weight) + ' ' + esc(unit()) + ' × ' + p.reps + '</b></li>').join('') +
            (prs.length > 6 ? '<li class="rv-pr-more">and ' + (prs.length - 6) + ' more</li>' : '') +
            '</ul>' +
          '</div>'
        : '') +
      // what the history says, on the week you are living now
      (reviewOffset === 0 ? insightsHTML(4) : '');

    wireInsights(el);
    $('#rvPrev', el).addEventListener('click', () => { reviewOffset -= 1; render(); });
    $('#rvNext', el).addEventListener('click', () => { if (reviewOffset < 0) { reviewOffset += 1; render(); } });
    $$('.rv-day[data-day]', el).forEach((b) => b.addEventListener('click', () => openDaySummary(b.dataset.day)));
  }


  /* ================= PROGRESS PHOTOS =================
     Photos live in IndexedDB, not in the main save: localStorage caps out
     around 5MB and a handful of pictures would take the whole document with
     it. They stay on the device and are not part of the JSON backup. */

  const PHOTO_DB = 'bela-photos';
  let photoDbPromise = null;
  function photoDb() {
    if (photoDbPromise) return photoDbPromise;
    photoDbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(PHOTO_DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('photos')) db.createObjectStore('photos', { keyPath: 'date' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return photoDbPromise;
  }
  function photoTx(mode, fn) {
    return photoDb().then((db) => new Promise((resolve, reject) => {
      const tx = db.transaction('photos', mode);
      const req = fn(tx.objectStore('photos'));
      tx.oncomplete = () => resolve(req && req.result);
      tx.onerror = () => reject(tx.error);
    }));
  }
  const photoAll = () => photoTx('readonly', (st) => st.getAll());
  const photoPut = (rec) => photoTx('readwrite', (st) => st.put(rec));
  const photoDel = (date) => photoTx('readwrite', (st) => st.delete(date));

  // shrink to something sane before storing — a phone photo is 3–8MB raw
  function readPhotoFile(file, done) {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const max = 1080;
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * scale);
        c.height = Math.round(img.height * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        c.toBlob((blob) => done(blob), 'image/jpeg', 0.82);
      };
      img.onerror = () => done(null);
      img.src = reader.result;
    };
    reader.onerror = () => done(null);
    reader.readAsDataURL(file);
  }

  let photoUrls = [];
  function freePhotoUrls() {
    photoUrls.forEach((u) => URL.revokeObjectURL(u));
    photoUrls = [];
  }
  function photoUrl(blob) {
    const u = URL.createObjectURL(blob);
    photoUrls.push(u);
    return u;
  }

  function openPhotoGallery(preselect) {
    photoAll().then((list) => {
      list.sort((a, b) => b.date.localeCompare(a.date));
      freePhotoUrls();
      const picked = [];
      openSheet('Progress photos', '' +
        '<p class="confirm-msg">Kept on this phone only — photos are not in the JSON backup.</p>' +
        '<button class="btn btn-primary" id="phAdd">Add a photo</button>' +
        '<input id="phFile" type="file" accept="image/*" capture="environment" hidden>' +
        (list.length
          ? '<p class="ph-hint" id="phHint">Tap two photos to compare them.</p><div class="ph-grid">' +
            list.map((r) => '<button class="ph-cell" data-date="' + r.date + '">' +
              '<img src="' + photoUrl(r.blob) + '" alt="">' +
              '<span>' + esc(fmtShortDate(new Date(r.date + 'T12:00:00').getTime())) +
                (r.weight ? ' · ' + fmtNum(r.weight) + ' ' + esc(unit()) : '') + '</span></button>').join('') + '</div>'
          : '<p class="empty-note">No photos yet. One a month is plenty to see a change.</p>'),
      (body) => {
        $('#phAdd', body).addEventListener('click', () => $('#phFile', body).click());
        $('#phFile', body).addEventListener('change', (e) => {
          const file = e.target.files[0];
          if (!file) return;
          toast('Saving photo…');
          readPhotoFile(file, (blob) => {
            if (!blob) { toast('Could not read that image'); return; }
            const lw = latestWeight();
            photoPut({ date: dateKey(), blob, weight: lw ? lw.value : null })
              .then(() => { closeSheetNow(); render(); openPhotoGallery(); toast('Photo saved'); })
              .catch(() => toast('Could not save that photo'));
          });
        });
        const hint = $('#phHint', body);
        $$('.ph-cell', body).forEach((cell) => cell.addEventListener('click', () => {
          const d = cell.dataset.date;
          const at = picked.indexOf(d);
          if (at >= 0) picked.splice(at, 1); else picked.push(d);
          if (picked.length > 2) picked.shift();
          $$('.ph-cell', body).forEach((c) => c.classList.toggle('is-picked', picked.includes(c.dataset.date)));
          if (hint) hint.textContent = picked.length === 2 ? 'Comparing…' : picked.length === 1 ? 'Pick one more to compare' : 'Tap two photos to compare them.';
          if (picked.length === 2) {
            const [a, b] = picked.map((x) => list.find((r) => r.date === x));
            openPhotoCompare(a, b);
          }
        }));
      });
      if (preselect) toast('Pick two photos to compare');
    }).catch(() => toast('Photos are not available on this device'));
  }

  function openPhotoCompare(a, b) {
    // the trend of that day says more than whatever the scale showed
    let trend = [];
    try { trend = COACH.weightTrend(state.nutrition.weights); } catch (e) { /* the scale's number stands in */ }
    const [older, newer] = [a, b].sort((x, y) => x.date.localeCompare(y.date))
      .map((x) => ({ ...x, trend: (trend.find((p) => p.date === x.date) || {}).trend }));
    const gap = Math.round((new Date(newer.date) - new Date(older.date)) / 864e5);
    const dw = older.trend && newer.trend ? Math.round((newer.trend - older.trend) * 10) / 10 : older.weight && newer.weight ? roundWeight(newer.weight - older.weight) : null;
    openSheet('Compare', '' +
      '<div class="ph-compare">' +
        [older, newer].map((r) => '<figure><img src="' + photoUrl(r.blob) + '" alt="">' +
          '<figcaption>' + esc(fmtShortDate(new Date(r.date + 'T12:00:00').getTime())) +
          (r.trend || r.weight ? '<b>' + fmtNum(Math.round((r.trend || r.weight) * 10) / 10) + ' ' + esc(unit()) + '</b>' + (r.trend ? '<i>trend weight</i>' : '') : '') + '</figcaption></figure>').join('') +
      '</div>' +
      '<p class="ph-summary">' + plural(gap, 'day') + ' apart' + (dw != null ? ' · ' + (dw > 0 ? '+' : '') + fmtNum(dw) + ' ' + esc(unit()) : '') + '</p>' +
      '<button class="btn btn-quiet" id="phBack">Back to photos</button>' +
      '<button class="btn btn-danger" id="phDel" style="margin-top:10px">Delete the newer photo</button>',
    (body) => {
      $('#phBack', body).addEventListener('click', () => { closeSheetNow(); openPhotoGallery(); });
      $('#phDel', body).addEventListener('click', () => {
        photoDel(newer.date).then(() => { closeSheetNow(); render(); openPhotoGallery(); toast('Photo deleted'); });
      });
    });
  }

  // a small strip at the top of Trends
  function photoStripHTML() {
    return '<button class="card photo-strip" id="photoStrip">' +
      '<div><b class="ps-title">Progress photos</b>' +
        '<div class="ps-sub" id="psSub">Tap to add or compare</div></div>' +
      '<div class="ps-thumbs" id="psThumbs"></div>' +
    '</button>';
  }
  function fillPhotoStrip(el) {
    const strip = $('#photoStrip', el);
    if (!strip) return;
    strip.addEventListener('click', () => openPhotoGallery());
    photoAll().then((list) => {
      if (!list.length) return;
      list.sort((a, b) => b.date.localeCompare(a.date));
      const sub = $('#psSub', el), thumbs = $('#psThumbs', el);
      if (sub) sub.textContent = list.length + ' photo' + (list.length === 1 ? '' : 's') + ' · newest ' + fmtShortDate(new Date(list[0].date + 'T12:00:00').getTime());
      if (thumbs) thumbs.innerHTML = list.slice(0, 3).map((r) => '<img src="' + photoUrl(r.blob) + '" alt="">').join('');
    }).catch(() => {});
  }

  /* ---- where the main lifts stand ----
     Estimated 1RM over bodyweight against the usual strength standards (a
     rough guide, the common tables for adult men): Beginner → Elite. The
     best estimate of the last three months counts, so one great day a year
     ago does not keep a level that has gone. */
  const STANDARDS = {
    'bench-press': [0.5, 0.75, 1.0, 1.5, 2.0],
    squat: [0.75, 1.25, 1.5, 2.25, 2.75],
    deadlift: [1.0, 1.5, 2.0, 2.5, 3.0],
    'overhead-press': [0.35, 0.55, 0.75, 1.0, 1.25],
    'barbell-row': [0.5, 0.75, 1.0, 1.5, 1.75],
  };
  const LEVELS = ['Beginner', 'Novice', 'Intermediate', 'Advanced', 'Elite'];
  function strengthLevels() {
    const lw = latestWeight();
    if (!lw) return [];
    const bw = lw.value;          // kept in the app's unit, like the lifts
    const since = Date.now() - 90 * DAY;
    return Object.keys(STANDARDS).map((id) => {
      const ss = liftSessions(id).filter((x) => x.t >= since);
      if (!ss.length) return null;
      const e1 = Math.max(...ss.map((x) => x.best));
      const ratio = e1 / bw;
      const std = STANDARDS[id];
      let lvl = -1;
      std.forEach((r, i) => { if (ratio >= r) lvl = i; });
      const next = lvl < std.length - 1 ? std[lvl + 1] : null;
      return { id, e1, ratio, lvl, name: lvl >= 0 ? LEVELS[lvl] : 'Starting out',
        next: next ? { name: LEVELS[lvl + 1], at: roundBar(next * bw) } : null,
        // where between this level and the next, for the bar
        frac: Math.min(1, Math.max(0, (ratio - (lvl >= 0 ? std[lvl] : 0)) / ((next || std[std.length - 1] * 1.2) - (lvl >= 0 ? std[lvl] : 0)))) };
    }).filter(Boolean);
  }
  function strengthCardHTML() {
    const list = strengthLevels();
    if (!list.length) return '';
    const u = unit();
    return '<div class="card sl-card"><h3>Strength levels</h3>' +
      '<p class="muted" style="margin-bottom:12px">Estimated 1RM against your bodyweight</p>' +
      list.map((x) => '<div class="sl-row">' +
        '<div class="sl-top"><b>' + esc(exerciseById(x.id)?.name ?? x.id) + '</b><span class="sl-lvl">' + esc(x.name) + '</span></div>' +
        '<div class="sl-track">' + LEVELS.map((_, i) => '<i class="' + (i < x.lvl + 1 ? 'is-on' : i === x.lvl + 1 ? 'is-next' : '') + '">' +
          (i === x.lvl + 1 ? '<em style="width:' + Math.round(x.frac * 100) + '%"></em>' : '') + '</i>').join('') + '</div>' +
        '<div class="sl-sub">' + fmtNum(Math.round(x.e1 * 2) / 2) + ' ' + esc(u) + ' est. 1RM · ' + x.ratio.toFixed(2) + '× bodyweight' +
          (x.next ? ' · ' + esc(x.next.name) + ' at ' + fmtNum(x.next.at) + ' ' + esc(u) : ' · the top of the table') + '</div>' +
      '</div>').join('') + '</div>';
  }
  /* the latest records, newest first */
  function recordsCardHTML() {
    const rows = [];
    for (const w of [...state.workouts].sort((a, b) => b.startedAt - a.startedAt)) {
      for (const ex of w.exercises) for (const st of ex.sets) if (st.done && st.pr) rows.push({ t: w.startedAt, id: ex.exerciseId, st });
      if (rows.length >= 8) break;
    }
    if (!rows.length) return '';
    const u = unit();
    const month = new Date(); month.setDate(1); month.setHours(0, 0, 0, 0);
    const thisMonth = state.workouts.filter((w) => w.startedAt >= month.getTime())
      .reduce((n, w) => n + w.exercises.reduce((m, e) => m + e.sets.filter((st) => st.done && st.pr).length, 0), 0);
    return '<div class="card rec-card"><h3>Records</h3>' +
      '<p class="muted" style="margin-bottom:10px">' + (thisMonth ? thisMonth + ' this month · ' : '') + 'the latest first</p>' +
      rows.slice(0, 8).map((r) => '<div class="rec-row"><span class="rec-date">' + esc(fmtShortDate(r.t)) + '</span>' +
        '<b>' + esc(exerciseById(r.id)?.name ?? '') + '</b>' +
        '<span class="rec-set">' + (r.st.weight ? fmtNum(r.st.weight) + ' ' + esc(u) + ' × ' : '') + r.st.reps + '</span></div>').join('') +
    '</div>';
  }

  function renderTrends(v) {
    const options = exercisesWithHistory();
    const u = unit();
    if (!state.workouts.length && !state.nutrition.weights.length) {
      v.innerHTML = `<p class="empty-note">Finish a few workouts and log your bodyweight —<br>your trends will appear here.</p>`;
      return;
    }
    if (!progressExerciseId || !options.some((o) => o.id === progressExerciseId)) {
      progressExerciseId = options[0]?.id ?? null;
    }

    const cardioPick = progressExerciseId ? isCardio(progressExerciseId) : false;
    const series = !progressExerciseId ? []
      : cardioPick ? cardioSeries(progressExerciseId) : strengthSeries(progressExerciseId);
    const chartUnit = cardioPick ? (cardioPlotsKm(series) ? 'km' : 'min') : u;
    const best = progressExerciseId && !cardioPick ? bestSetFor(progressExerciseId) : null;
    const totalWorkouts = state.workouts.length;
    const totalVolume = state.workouts.reduce((s, w) => s + workoutVolume(w), 0);
    const weeks = weeklyVolume();
    const thisWeek = state.workouts.filter((w) => w.startedAt >= weeks[weeks.length - 1].start).length;
    const bw = bodySeries(bodyMetric);

    const streak = streakWeeks();
    const totalTimeMs = state.workouts.reduce((t, w) => t + ((w.finishedAt ?? w.startedAt) - w.startedAt), 0);
    const totalPRs = state.workouts.reduce((t, w) => t + workoutPRs(w).length, 0);
    const muscles = muscleSets7d();
    const muscleMax = Math.max(12, ...Object.values(muscles));
    const bodyUnit = bodyMetric === 'weight' ? u : 'cm';

    v.innerHTML = `
      ${options.length ? `
      <select class="select-field" id="progressExercise" aria-label="Choose exercise">
        ${options.map((o) => `<option value="${esc(o.id)}" ${o.id === progressExerciseId ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}
      </select>

      <div class="card chart-card">
        <h3>${cardioPick ? 'Distance' : 'Estimated 1RM'}</h3>
        <p class="muted">${cardioPick
          ? (series.length ? esc(series[series.length - 1].note) + ' last time' : 'Per session')
          : (best ? `Best set: ${fmtNum(best.weight)} ${esc(u)} × ${best.reps}` : 'Best set per session, Epley formula')}</p>
        <div class="chart-wrap" id="strengthChart">
          ${series.length >= 2 ? lineChartSVG(series, chartUnit, cardioPick ? 'Distance per session' : 'Estimated one rep max over time', 'var(--series-1)') : `<p class="empty-note">Log this exercise in at least two workouts to see a trend.</p>`}
        </div>
      </div>

      ${strengthCardHTML()}
      ${recordsCardHTML()}

      <div class="card chart-card">
        <h3>Weekly volume</h3>
        <p class="muted">Total ${esc(u)} lifted per week, last 8 weeks</p>
        <div class="chart-wrap" id="volumeChart">
          ${weeks.some((x) => x.v > 0) ? barChartSVG(weeks) : `<p class="empty-note">No volume in the last 8 weeks yet.</p>`}
        </div>
      </div>` : ''}

      ${Object.keys(muscles).length ? `
      <div class="card">
        <h3>Weekly sets per muscle</h3>
        <p class="muted" style="margin-bottom:12px">Working sets, last 7 days</p>
        <div class="ms-bars">
          ${MUSCLE_GROUPS.filter((g) => g !== 'Cardio' && muscles[g]).map((g) => `
            <div class="ms-row">
              <span class="ms-label">${esc(g)}</span>
              <div class="ms-track"><div class="ms-fill" style="width:${Math.min(100, (muscles[g] / muscleMax) * 100)}%"></div></div>
              <b class="ms-count">${muscles[g]}</b>
            </div>`).join('')}
        </div>
      </div>` : ''}

      <div class="card chart-card">
        <div style="display:flex;justify-content:space-between;align-items:center;padding:0 8px">
          <h3 style="margin:0">Body</h3>
          <button class="chip-btn" id="addMeasure">+ Log</button>
        </div>
        <select class="select-field" id="bodyMetricSel" style="margin:10px 8px 4px;width:calc(100% - 16px)" aria-label="Choose body metric">
          <option value="weight" ${bodyMetric === 'weight' ? 'selected' : ''}>Bodyweight</option>
          ${Object.entries(MEASURE_LABELS).map(([k, l]) => `<option value="${k}" ${bodyMetric === k ? 'selected' : ''}>${l}</option>`).join('')}
        </select>
        <div class="chart-wrap" id="bwChart">
          ${bw.length >= 2 ? lineChartSVG(bw, bodyUnit, 'Body metric over time', 'var(--series-2)') : `<p class="empty-note">Log this at least twice to see a trend.<br>Bodyweight is logged on Home, measurements via “+ Log”.</p>`}
        </div>
      </div>

      ${photoStripHTML()}

      <div class="section-title">All time</div>
      <div class="tile-row">
        <div class="tile"><span class="micro">Workouts</span><div class="t-value">${totalWorkouts}</div></div>
        <div class="tile"><span class="micro">Lifted</span><div class="t-value">${totalVolume >= 10000 ? (totalVolume / 1000).toFixed(1) + 'k' : fmtNum(Math.round(totalVolume))}<span class="t-unit"> ${esc(u)}</span></div></div>
        <div class="tile"><span class="micro">Time</span><div class="t-value">${totalTimeMs >= 3600000 ? Math.round(totalTimeMs / 3600000) + '<span class="t-unit"> h</span>' : Math.round(totalTimeMs / 60000) + '<span class="t-unit"> min</span>'}</div></div>
      </div>
      <div class="tile-row">
        <div class="tile"><span class="micro">This week</span><div class="t-value">${thisWeek}<span class="t-unit"> ${thisWeek === 1 ? 'session' : 'sessions'}</span></div></div>
        <div class="tile"><span class="micro">Streak</span><div class="t-value">${streak}<span class="t-unit"> ${streak === 1 ? 'week' : 'weeks'}</span></div></div>
        <div class="tile"><span class="micro">Records</span><div class="t-value">${totalPRs}${totalPRs ? prIcon('pr-mark pr-tile') : ''}</div></div>
      </div>`;

    $('#progressExercise')?.addEventListener('change', (e) => {
      progressExerciseId = e.target.value;
      render();
    });
    $('#bodyMetricSel')?.addEventListener('change', (e) => {
      bodyMetric = e.target.value;
      render();
    });
    $('#addMeasure')?.addEventListener('click', openMeasureSheet);
    fillPhotoStrip(v);

    attachLineHover($('#strengthChart'), series, u);
    attachBarHover($('#volumeChart'), weeks, u);
    attachLineHover($('#bwChart'), bw, bodyUnit);
  }

  /* ---- charts: hand-built SVG, 2px line, hairline grid, hover tooltip ---- */

  /* -------- history segment -------- */

  let histMonthOffset = 0;
  let histQuery = '';        // what the history list is filtered by

  function calendarHTML() {
    const now = new Date();
    const first = new Date(now.getFullYear(), now.getMonth() + histMonthOffset, 1);
    const label = first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    const daysInMonth = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    const lead = (first.getDay() + 6) % 7; // Monday-first
    const workoutDays = new Set(state.workouts.map((w) => dateKey(new Date(w.startedAt))));
    const todayK = dateKey();
    let cells = ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((l) => `<span class="cal-head">${l}</span>`).join('');
    for (let i = 0; i < lead; i++) cells += '<span></span>';
    for (let d = 1; d <= daysInMonth; d++) {
      const key = dateKey(new Date(first.getFullYear(), first.getMonth(), d));
      cells += `<span class="cal-day ${workoutDays.has(key) ? 'has' : ''} ${key === todayK ? 'today' : ''}">${d}</span>`;
    }
    return `
      <div class="card hist-cal-card">
        <div class="day-nav" style="margin:0 0 10px">
          <button id="calPrev" aria-label="Previous month">‹</button>
          <span class="dn-label" style="font-size:0.95rem">${esc(label)}</span>
          <button id="calNext" aria-label="Next month" ${histMonthOffset >= 0 ? 'disabled style="opacity:0.35"' : ''}>›</button>
        </div>
        <div class="cal-grid">${cells}</div>
      </div>`;
  }

  function renderHistory(v) {
    if (!state.workouts.length) {
      v.innerHTML = `<p class="empty-note">No workouts yet.<br>Finish your first session and it will show up here.</p>`;
      return;
    }
    const fmtHistSet = (s, cardio) => {
      const t = s.type || 'N';
      const tag = t === 'N' ? '' : t + ' ';
      if (!cardio && timedText(s)) return tag + timedText(s);
      return cardio ? cardioText(s) : `${tag}${fmtNum(s.weight ?? 0)}×${s.reps}${s.pr ? ' ' + prIcon('pr-mark pr-inline') : ''}`;
    };
    const q = histQuery.trim().toLowerCase();
    const matches = (w) => !q || esc(w.name).toLowerCase().includes(q) ||
      (w.note || '').toLowerCase().includes(q) ||
      w.exercises.some((ex) => (exerciseById(ex.exerciseId)?.name || '').toLowerCase().includes(q)) ||
      fmtDate(w.startedAt).toLowerCase().includes(q);
    const shown = state.workouts.filter(matches);
    const monthOf = (w) => new Date(w.startedAt).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    v.innerHTML =
      '<div class="hist-search">' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>' +
        '<input id="histQ" type="search" placeholder="Search sessions or exercises…" value="' + esc(histQuery) + '" autocomplete="off">' +
        (q ? '<button id="histClear" aria-label="Clear search">×</button>' : '') +
      '</div>' +
      (q
        ? '<p class="hist-count">' + shown.length + (shown.length === 1 ? ' session' : ' sessions') + ' found</p>'
        : calendarHTML()) +
      (shown.length ? '' : '<p class="empty-note">Nothing matches “' + esc(histQuery) + '”.</p>') +
      shown.map((w, i) => {
      const sets = loggedSets(w);
      const month = monthOf(w);
      const inMonth = i && monthOf(shown[i - 1]) === month ? 0 : shown.filter((x) => monthOf(x) === month).length;
      const prCount = workoutPRs(w).length;
      const open = expandedHistoryId === w.id;
      return `${inMonth ? `<h3 class="hist-month">${esc(month)}<i>${plural(inMonth, 'session')}</i></h3>` : ''}
      <div class="card hist-item" data-id="${esc(w.id)}">
        <div class="hist-top">
          <h3>${esc(w.name)}${prCount ? ` <span class="pr-count">${prIcon('pr-mark pr-inline')}${prCount > 1 ? prCount : ''}</span>` : ''}</h3>
          <span class="muted">${fmtDate(w.startedAt)}</span>
        </div>
        <div class="hist-stats">
          ${w.home && w.home.kind === 'video' ? `<span>${HOUSE_ICON.replace('<svg', '<svg class="hist-home"')}<b>Video</b>${w.home.focus ? ' · ' + esc(w.home.focus) : ''}</span>` : `<span><b>${sets.length}</b> ${sets.length === 1 ? 'set' : 'sets'}</span>`}
          ${w.home ? (w.home.kind === 'video' ? '' : `<span>${HOUSE_ICON.replace('<svg', '<svg class="hist-home"')}<b>At home</b></span>`) : `<span><b>${Math.round(workoutVolume(w)).toLocaleString()}</b> ${esc(unit())}</span>`}
          <span><b>${fmtDuration((w.finishedAt ?? w.startedAt) - w.startedAt)}</b></span>
        </div>
        ${open ? `
        <div class="hist-detail">
          ${w.note ? `<p class="ex-note" style="margin-bottom:8px">${esc(w.note)}</p>` : ''}
          <table>
            <thead><tr><th>Exercise</th><th>Sets</th><th>Best set</th></tr></thead>
            <tbody>
            ${w.exercises.map((ex) => {
              const info = exerciseById(ex.exerciseId);
              const cardio = isCardio(ex.exerciseId);
              const working = ex.sets.filter((s) => (s.type || 'N') !== 'W');
              const best = cardio
                ? working.reduce((b, s) => (!b || (s.reps || 0) > (b.reps || 0) ? s : b), null)
                : working.reduce((b, s) => (!b || est1RM(s.weight, s.reps) > est1RM(b.weight, b.reps) ? s : b), null);
              return `<tr>
                <td>${esc(info?.name ?? '?')}${ex.note ? `<i class="hist-exnote">${esc(ex.note)}</i>` : ''}</td>
                <td>${ex.sets.map((s) => fmtHistSet(s, cardio)).join(', ')}</td>
                <td>${best ? (cardio ? esc(cardioText(best)) : timedText(best) || `${fmtNum(best.weight ?? 0)} × ${best.reps}`) : '—'}</td>
              </tr>`;
            }).join('')}
            </tbody>
          </table>
          <div class="btn-row" style="margin-top:12px">
            ${w.home ? `<button class="btn btn-quiet" data-again="${esc(w.id)}">Do it again</button>
            <button class="btn btn-quiet" data-chday="${esc(w.id)}">Change day</button>` : `<button class="btn btn-quiet" data-edit="${esc(w.id)}">Edit</button>
            <button class="btn btn-quiet" data-repeat="${esc(w.id)}">Repeat</button>`}
            ${w.home && w.home.kind === 'video' ? '' : `<button class="btn btn-quiet" data-share="${esc(w.id)}" aria-label="Share">Share</button>`}
            <button class="btn btn-danger" data-delete="${esc(w.id)}">Delete</button>
          </div>
        </div>` : ''}
      </div>`;
    }).join('');

    const qIn = $('#histQ', v);
    qIn.addEventListener('input', () => {
      histQuery = qIn.value;
      const at = qIn.selectionStart;
      render();
      // the list is rebuilt under the cursor, so put it back where it was
      const again = $('#histQ');
      if (again) { again.focus(); try { again.setSelectionRange(at, at); } catch (e) { /* number-ish inputs */ } }
    });
    const clear = $('#histClear', v);
    if (clear) clear.addEventListener('click', () => { histQuery = ''; render(); });
    if ($('#calPrev', v)) {
      $('#calPrev', v).addEventListener('click', () => { histMonthOffset -= 1; render(); });
      $('#calNext', v).addEventListener('click', () => { if (histMonthOffset < 0) { histMonthOffset += 1; render(); } });
    }

    $$('.hist-item', v).forEach((card) => {
      card.addEventListener('click', (e) => {
        const del = e.target.closest('[data-delete]');
        if (del) {
          const w = state.workouts.find((x) => x.id === del.dataset.delete);
          confirmAction({
            title: 'Delete workout',
            message: w ? esc(w.name) + ' from ' + fmtDate(w.startedAt) + ' will be removed from your history for good.'
                       : 'This session will be removed from your history for good.',
            confirm: 'Delete workout',
            onConfirm: () => undoable('Workout deleted', () => {
              state.workouts = state.workouts.filter((x) => x.id !== del.dataset.delete);
            }),
          });
          return;
        }
        const ed = e.target.closest('[data-edit]');
        if (ed) {
          const w = state.workouts.find((x) => x.id === ed.dataset.edit);
          if (!w) return;
          const open = () => {
            state.activeWorkout = JSON.parse(JSON.stringify({ ...w, editingId: w.id }));
            workoutOpen = true;
            openWkEntry();
            save(); render();
          };
          if (state.activeWorkout) {
            confirmAction({
              title: 'Replace session',
              message: 'A workout is in progress. Editing "' + w.name + '" will discard it.',
              confirm: 'Discard and edit',
              onConfirm: () => { state.activeWorkout = null; save(); open(); },
            });
            return;
          }
          open();
          return;
        }
        const shr = e.target.closest('[data-share]');
        if (shr) {
          const w = state.workouts.find((x) => x.id === shr.dataset.share);
          if (w) shareWorkout(w);
          return;
        }
        const chDay = e.target.closest('[data-chday]');
        if (chDay) { openChangeDay(chDay.dataset.chday); return; }
        const again = e.target.closest('[data-again]');
        if (again) {
          const w = state.workouts.find((x) => x.id === again.dataset.again);
          if (w && w.home && w.home.kind === 'timer') startHomeSession(w.home.session);
          else if (w && w.home) {
            const v = homeVideos().find((x) => x.url === w.home.url);
            if (v) openHomeVideo(v.id); else openOutside(w.home.url);
          }
          return;
        }
        const rep = e.target.closest('[data-repeat]');
        if (rep) {
          const w = state.workouts.find((x) => x.id === rep.dataset.repeat);
          if (w) {
            const begin = () => {
              state.activeWorkout = {
                id: uid(), name: w.name, startedAt: Date.now(),
                exercises: w.exercises.map((ex) => newExerciseEntry(ex.exerciseId, ex.sets.length)),
              };
              workoutOpen = true;
              openWkEntry();
              save(); goTab('workout');
            };
            if (state.activeWorkout) {
              confirmAction({
                title: 'Replace session',
                message: 'A workout is already in progress. Starting "' + w.name + '" again will discard it.',
                confirm: 'Replace it',
                onConfirm: begin,
              });
              return;
            }
            begin();
          }
          return;
        }
        expandedHistoryId = expandedHistoryId === card.dataset.id ? null : card.dataset.id;
        render();
      });
    });
  }

  /* -------- exercise library segment -------- */

  function renderExerciseLibrary(v) {
    const query = librarySearch.trim().toLowerCase();
    const items = allExercises().filter((e) => !query || e.name.toLowerCase().includes(query) || e.muscle.toLowerCase().includes(query) || e.equipment.toLowerCase().includes(query));

    v.innerHTML = `
      <input class="search-field" id="libSearch" type="search" placeholder="Search by name, muscle, equipment…" value="${esc(librarySearch)}" autocomplete="off">
      <button class="btn btn-quiet" id="addCustomEx" style="margin-bottom:4px">+ New custom exercise</button>
      ${MUSCLE_GROUPS.map((g) => {
        const group = items.filter((e) => e.muscle === g);
        if (!group.length) return '';
        return `<div class="lib-group-title">${esc(g)}</div>` + group.map((e) => {
          const best = bestSetFor(e.id);
          return `
          <div class="lib-item" data-ex="${esc(e.id)}">
            <div>
              <div class="li-name">${esc(e.name)}${e.custom ? ' <span class="li-sub">(custom)</span>' : ''}</div>
              <div class="li-sub">${esc(e.equipment)}</div>
            </div>
            ${best ? `<span class="li-best">PR ${fmtNum(best.weight)}×${best.reps}</span>` : ''}
          </div>`;
        }).join('');
      }).join('') || '<p class="empty-note">No exercises match your search.</p>'}`;

    const search = $('#libSearch', v);
    search.addEventListener('input', () => {
      librarySearch = search.value;
      const pos = search.selectionStart;
      render();
      const s2 = $('#libSearch');
      s2.focus();
      s2.setSelectionRange(pos, pos);
    });
    $('#addCustomEx', v).addEventListener('click', () => openCustomExerciseForm(null));
    $$('.lib-item', v).forEach((el) => {
      el.addEventListener('click', () => openExerciseDetail(el.dataset.ex));
    });
  }

  /* ================= SETTINGS ================= */

  // a row that opens something: what it is, a line on what it does, a chevron
  function setRow(id, title, sub, cls = '') {
    return '<button class="set-row ' + cls + '" id="' + id + '"><span><b>' + esc(title) + '</b>' + (sub ? '<i>' + esc(sub) + '</i>' : '') + '</span>' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9.5 6 6 6-6 6"/></svg></button>';
  }
  function openSettings() {
    const s = state.settings;
    const t = state.nutrition.targets;
    openSheet('Settings', `
      <h3 class="set-head">You</h3>
      <div class="field">
        <div class="avatar-row">
          <span class="av-preview">${avatarHTML('av-circle')}</span>
          <div class="avatar-actions">
            <button class="chip-btn" id="avPick">${s.avatar ? 'Change photo' : 'Add photo'}</button>
            ${s.avatar ? '<button class="chip-btn" id="avClear">Remove</button>' : ''}
          </div>
        </div>
        <input id="avFile" type="file" accept="image/*" hidden>
      </div>
      <div class="field">
        <label for="setName">Name</label>
        <input id="setName" type="text" placeholder="e.g. Alex" value="${esc(s.name ?? '')}">
      </div>
      <div class="field">
        <label>Appearance</label>
        <div class="seg" id="themeSeg" style="margin-bottom:0">
          <button data-t="system" class="${s.appearance === 'system' ? 'on' : ''}">Auto</button>
          <button data-t="light" class="${s.appearance === 'light' ? 'on' : ''}">Light</button>
          <button data-t="dark" class="${s.appearance === 'dark' ? 'on' : ''}">Dark</button>
        </div>
      </div>
      <div class="field">
        <label>Weight unit</label>
        <div class="seg" id="unitSeg" style="margin-bottom:0">
          <button data-u="kg" class="${s.unit === 'kg' ? 'on' : ''}">kg</button>
          <button data-u="lb" class="${s.unit === 'lb' ? 'on' : ''}">lb</button>
        </div>
      </div>
      <label class="switch-row">
        <span><b>Full screen</b><i>Hides the status bar at the top of the phone</i></span>
        <input type="checkbox" id="fullBleed" ${s.fullscreen ? 'checked' : ''}>
      </label>
      <label class="switch-row">
        <span><b>Vibration</b><i>A short buzz when you log a set, tick a habit or set a record</i></span>
        <input type="checkbox" id="hapticSw" ${s.haptics === false ? '' : 'checked'}>
      </label>
      <h3 class="set-head">Training</h3>
      ${programSettingHTML()}
      <label class="switch-row">
        <span><b>Automatic progression</b><i>The coach sets each session's weights and reps from the last one, and a lighter week when a lift stalls</i></span>
        <input type="checkbox" id="autoProgSw" ${s.autoProgress === false ? '' : 'checked'}>
      </label>
      <div class="field">
        <label>Weekly sets per muscle</label>
        <div class="seg" id="volSeg" style="margin-bottom:0">
          ${[8, 10, 12, 15, 20].map((n) => `<button data-n="${n}" class="${(Number(s.weeklySets) || 10) === n ? 'on' : ''}">${n}</button>`).join('')}
        </div>
        <i class="field-hint">The coach aims for this. 10 is the usual minimum for growth.</i>
      </div>
      <label class="switch-row">
        <span><b>Ask reps left</b><i>Asks after each working set. The coach uses it to set your next weight</i></span>
        <input type="checkbox" id="askRir" ${s.askRir === false ? '' : 'checked'}>
      </label>
      <label class="switch-row">
        <span><b>Fold exercises</b><i>Only the exercise you are on is open. The others are one line each</i></span>
        <input type="checkbox" id="foldEx" ${s.foldExercises === false ? '' : 'checked'}>
      </label>
      <label class="switch-row">
        <span><b>Track effort (RPE)</b><i>Adds a column to every exercise. For just one, use its ⋯ menu</i></span>
        <input type="checkbox" id="trackRpe" ${s.trackRpe === true ? 'checked' : ''}>
      </label>
      <label class="switch-row">
        <span><b>Number pad</b><i>Bigger keys, ± steps and “same as last” instead of the phone keyboard</i></span>
        <input type="checkbox" id="numPadSw" ${s.numPad === false ? '' : 'checked'}>
      </label>
      <label class="switch-row">
        <span><b>Keep the screen on while logging</b><i>Stops the phone locking between sets</i></span>
        <input type="checkbox" id="keepAwake" ${s.keepAwake === false ? '' : 'checked'}>
      </label>
      <label class="switch-row">
        <span><b>Workout notification</b><i>Shows your current exercise. Tap it to return to the workout</i></span>
        <input type="checkbox" id="wkNotify" ${s.wkNotify ? 'checked' : ''}>
      </label>
      <div class="note-state" id="wkNoteState">
        <span id="wkNoteWhy">Checking…</span>
        <button class="chip-btn" id="wkNoteTest">Test it</button>
      </div>
      ${(state.tplHidden || []).length ? setRow('tplRestore', 'Bring back ' + (state.tplHidden.length === 1 ? 'the removed routine' : 'the ' + state.tplHidden.length + ' removed routines')) : ''}
      <h3 class="set-head">Nutrition</h3>
      <div class="field">
        <label for="tKcal">Calories (kcal / day)</label>
        <input id="tKcal" type="number" inputmode="numeric" min="0" value="${t.kcal}">
      </div>
      <div class="field-row-3">
        <div class="field"><label for="tProtein">Protein g</label><input id="tProtein" type="number" inputmode="numeric" min="0" value="${t.protein}"></div>
        <div class="field"><label for="tCarbs">Carbs g</label><input id="tCarbs" type="number" inputmode="numeric" min="0" value="${t.carbs}"></div>
        <div class="field"><label for="tFat">Fat g</label><input id="tFat" type="number" inputmode="numeric" min="0" value="${t.fat}"></div>
      </div>
      <h3 class="set-head">Habits</h3>
      <label class="switch-row">
        <span><b>Streak protection</b><i>One missed day a week does not break a streak</i></span>
        <input type="checkbox" id="freezeSw" ${s.streakFreeze === false ? '' : 'checked'}>
      </label>
      <h3 class="set-head">Connections</h3>
      ${setRow('pcSyncBtn', 'Sync with the PC app', 'Workouts, meals and habits, over your own Wi-Fi')}
      ${setRow('feedBtn', 'Messages from the PC', 'Your morning brief, alerts and weekly review')}
      ${setRow('healthBtn', 'Health Connect', 'Steps, sleep and weight from your watch or scale')}
      <h3 class="set-head">Backup and export</h3>
      ${native() ? `<label class="switch-row">
        <span><b>Weekly backup file</b><i>${s.lastAutoBackup ? 'Last one ' + esc(fmtShortDate(s.lastAutoBackup)) + ', in ' + esc(s.lastAutoBackupWhere || 'Documents/BELA') : 'Once a week, the whole app saved to Documents/BELA — it survives the app being reinstalled'}</i></span>
        <input type="checkbox" id="autoBackupSw" ${s.autoBackup === false ? '' : 'checked'}>
      </label>` : ''}
      <div class="btn-row" style="margin-top:8px">
        <button class="btn btn-quiet" id="exportBtn">Save backup</button>
        <button class="btn btn-quiet" id="shareBtn">Share backup</button>
      </div>
      ${setRow('importBtn', 'Import a backup', 'Replaces what is in the app now')}
      <input id="importFile" type="file" accept="application/json" hidden>
      ${setRow('snapBtn', 'Snapshots', 'Go back to an earlier day')}
      ${setRow('coachExportBtn', 'Export for a coach or AI', 'Your plan and every workout as readable text')}
      ${setRow('csvBtn', 'Export as CSV', 'For a spreadsheet')}
      <h3 class="set-head">About</h3>
      ${setRow('forceUpdate', isNative() ? 'Check for updates' : 'Update now', 'This is version ' + APP_VERSION)}
      ${setRow('setupBtn', 'Run setup again', 'Name, goal and weekly plan')}
      <h3 class="set-head">Delete data</h3>
      ${setRow('freshBtn', 'Start fresh', 'Deletes workout history. Routines, meals and habits stay')}
      ${setRow('wipeBtn', 'Erase all data', 'Everything in the app, on this phone', 'is-danger')}
      <p class="set-foot">B.E.L.A Gym v${APP_VERSION} · your data stays on this phone</p>
    `, (body) => {
      $('#avPick', body).addEventListener('click', () => $('#avFile', body).click());
      $('#avFile', body).addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (!file) return;
        readAvatarFile(file, (dataUri) => {
          if (!dataUri) { toast('Could not read that image'); return; }
          try {
            state.settings.avatar = dataUri;
            save();
          } catch {
            delete state.settings.avatar;
            toast('That image is too large');
            return;
          }
          closeSheetNow(); render(); openSettings();
          toast('Profile picture updated');
        });
      });
      $('#avClear', body)?.addEventListener('click', () => {
        delete state.settings.avatar;
        save(); closeSheetNow(); render(); openSettings();
        toast('Profile picture removed');
      });
      $('#setName', body).addEventListener('change', (e) => {
        state.settings.name = e.target.value.trim();
        save(); render();
      });
      $('#themeSeg', body).addEventListener('click', (e) => {
        const b = e.target.closest('button[data-t]');
        if (!b) return;
        state.settings.appearance = b.dataset.t;
        $$('#themeSeg button', body).forEach((x) => x.classList.toggle('on', x === b));
        save(); applyTheme(); render();
      });
      $('#unitSeg', body).addEventListener('click', (e) => {
        const b = e.target.closest('button[data-u]');
        if (!b) return;
        const from = state.settings.unit, to = b.dataset.u;
        if (from === to) return;
        const hasData = state.workouts.length || state.nutrition.weights.length || state.templates.length || state.activeWorkout;
        const apply = () => {
          convertWeights(from, to);
          state.settings.unit = to;
          save(); closeSheetNow(); openSettings(); render();
          toast('Everything converted to ' + to);
        };
        if (!hasData) { state.settings.unit = to; save(); render();
          $$('#unitSeg button', body).forEach((x) => x.classList.toggle('on', x === b)); return; }
        closeSheetNow();
        confirmAction({
          title: 'Switch to ' + to,
          message: 'Every logged set, bodyweight and your goal will be converted from ' + from + ' to ' + to +
            '. Rounded to the nearest ' + (to === 'lb' ? '0.5 lb' : '0.5 kg') + ', so switching back and forth repeatedly can shift a value slightly.',
          confirm: 'Convert to ' + to,
          danger: false,
          onCancel: openSettings,
          onConfirm: apply,
        });
      });

      const bindTarget = (id, keyName) => {
        $(id, body).addEventListener('change', (e) => {
          state.nutrition.targets[keyName] = Math.max(0, Number(e.target.value) || 0);
          save(); render();
        });
      };
      bindTarget('#tKcal', 'kcal');
      bindTarget('#tProtein', 'protein');
      bindTarget('#tCarbs', 'carbs');
      bindTarget('#tFat', 'fat');
      $('#exportBtn', body).addEventListener('click', () => {
        const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `bela-gym-backup-${dateKey()}.json`;
        a.click();
        URL.revokeObjectURL(a.href);
        state.settings.lastExport = Date.now();
        save();
        toast('Backup saved');
      });
      $('#autoBackupSw', body)?.addEventListener('change', async (e) => {
        state.settings.autoBackup = e.target.checked;
        save();
        if (e.target.checked) {
          const made = await weeklyBackup(true);
          toast(made ? 'Saved ' + made : 'Could not write the file');
        }
      });
      $('#keepAwake', body).addEventListener('change', (e) => {
        state.settings.keepAwake = e.target.checked;
        save(); syncWakeLock();
      });
      $('#hapticSw', body).addEventListener('change', (e) => {
        state.settings.haptics = e.target.checked;
        save();
        if (e.target.checked) haptic('tick');
      });
      /* "It stopped working" has three quite different causes and no way to
         tell them apart from the outside, so the app says which one it is. */
      const sayNoteState = async () => {
        const why = $('#wkNoteWhy', body);
        const test = $('#wkNoteTest', body);
        if (!why) return;
        if (native()) {
          const LN = nativePlugin('LocalNotifications');
          let granted = false;
          try { granted = LN && (await LN.checkPermissions()).display === 'granted'; } catch (err) { /* older shell */ }
          why.textContent = !LN ? 'This build cannot show notifications.'
            : !granted ? 'Not allowed yet. Switching it on asks for permission.'
            : !state.settings.wkNotify ? 'Allowed, but this switch is off.'
            : state.activeWorkout ? 'On, and showing now — Android keeps it there until the workout ends.'
            : 'On. It appears when a workout is running.';
          test.hidden = !granted;
          return;
        }
        if (!('Notification' in window)) { why.textContent = 'This browser cannot show notifications.'; test.hidden = true; return; }
        if (Notification.permission === 'denied') {
          why.textContent = 'Blocked. Android has notifications off for this app — turn them back on there, then switch this on again.';
          test.hidden = true; return;
        }
        if (Notification.permission !== 'granted') {
          why.textContent = 'Not allowed yet. Switching it on asks for permission.';
          test.hidden = true; return;
        }
        if (!state.settings.wkNotify) { why.textContent = 'Allowed, but this switch is off.'; test.hidden = false; return; }
        let live = 0;
        try {
          const reg = await navigator.serviceWorker.ready;
          live = (await reg.getNotifications({ tag: WK_NOTE_TAG })).length;
        } catch (err) { /* nothing posted */ }
        why.textContent = state.activeWorkout
          ? (live ? 'On, and showing now.' : 'On, but Android is not showing it — check Chrome’s notification settings for this app.')
          : 'On. It appears when a workout is running.';
        test.hidden = false;
      };
      sayNoteState();
      $('#wkNoteTest', body).addEventListener('click', async () => {
        if (!(await askWorkoutNotify())) { sayNoteState(); return; }
        if (state.activeWorkout) syncWorkoutNote(true); else sampleWorkoutNote();
        setTimeout(sayNoteState, 600);
      });
      $('#wkNotify', body).addEventListener('change', async (e) => {
        if (e.target.checked && !(await askWorkoutNotify())) { e.target.checked = false; return; }
        state.settings.wkNotify = e.target.checked;
        save();
        if (!e.target.checked) { clearWorkoutNote(); toast('Workout notification off'); sayNoteState(); return; }
        // show something straight away, so it is obvious it worked — the real
        // one if a session is running, a sample of it if not
        if (state.activeWorkout) { syncWorkoutNote(true); toast('It will follow your session'); }
        else sampleWorkoutNote();
        setTimeout(sayNoteState, 600);
      });
      $('#fullBleed', body).addEventListener('change', (e) => {
        state.settings.fullscreen = e.target.checked;
        save();
        if (e.target.checked) requestFullBleed(); else exitFullBleed();
      });
      $('#askRir', body).addEventListener('change', (e) => {
        state.settings.askRir = e.target.checked ? undefined : false;
        if (state.settings.askRir === undefined) Reflect.deleteProperty(state.settings, 'askRir');
        save(); render();
      });
      $('#foldEx', body).addEventListener('change', (e) => {
        if (e.target.checked) Reflect.deleteProperty(state.settings, 'foldExercises');
        else state.settings.foldExercises = false;
        save(); render();
      });
      $('#trackRpe', body).addEventListener('change', (e) => {
        state.settings.trackRpe = e.target.checked;
        save(); render();
      });
      $('#freezeSw', body).addEventListener('change', (e) => {
        state.settings.streakFreeze = e.target.checked;
        save(); render();
      });
      $('#numPadSw', body).addEventListener('change', (e) => {
        state.settings.numPad = e.target.checked;
        save(); render();
      });
      $('#shareBtn', body).addEventListener('click', async () => {
        // a copy on the same phone is not really a backup — hand it to Drive,
        // mail or a chat instead
        const file = new File([JSON.stringify(state, null, 2)], 'bela-gym-backup-' + dateKey() + '.json', { type: 'application/json' });
        try {
          if (navigator.canShare && navigator.canShare({ files: [file] })) {
            await navigator.share({ files: [file], title: 'B.E.L.A Gym backup' });
            state.settings.lastExport = Date.now(); save();
            return;
          }
        } catch { return; }   // the user dismissed the share sheet
        toast('Sharing is not available here — use Save backup');
      });
      $('#csvBtn', body).addEventListener('click', () => { closeSheetNow(); queueMicrotask(openCsvSheet); });
      $('#coachExportBtn', body).addEventListener('click', () => { closeSheetNow(); queueMicrotask(openExportCoach); });
      $('#setupBtn', body).addEventListener('click', () => { closeSheetNow(); queueMicrotask(openSetup); });
      $('#snapBtn', body).addEventListener('click', () => { closeSheetNow(); openBackups(); });
      $('#pcSyncBtn', body).addEventListener('click', () => { closeSheetNow(); queueMicrotask(openPcSync); });
      $('#healthBtn', body).addEventListener('click', () => { closeSheetNow(); queueMicrotask(openHealthSheet); });
      $('#progOpen', body).addEventListener('click', () => { closeSheetNow(); queueMicrotask(openProgramsSheet); });
      $('#autoProgSw', body).addEventListener('change', (e) => { state.settings.autoProgress = e.target.checked; save(); });
      $$('#volSeg button', body).forEach((b) => b.addEventListener('click', () => {
        state.settings.weeklySets = Number(b.dataset.n);
        $$('#volSeg button', body).forEach((x) => x.classList.toggle('on', x === b));
        save();
      }));
      $('#freshBtn', body).addEventListener('click', () => { closeSheetNow(); queueMicrotask(confirmFreshStart); });
      $('#feedBtn', body).addEventListener('click', () => { closeSheetNow(); queueMicrotask(openFeedSettings); });
      $('#tplRestore', body)?.addEventListener('click', () => {
        undoable('Routines restored', () => { state.tplHidden = []; });
        closeSheet();
      });
      $('#importBtn', body).addEventListener('click', () => $('#importFile', body).click());
      $('#importFile', body).addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (!file) return;
        file.text().then(async (text) => {
          try {
            const data = JSON.parse(text);
            if (!data || !Array.isArray(data.workouts)) throw new Error('bad file');
            await takeSnapshot('an import', dateKey() + ' pre-import');
            state = normalize(data);
            save(); closeSheet(); render();
            toast('Data imported');
          } catch {
            toast('That file is not a valid backup');
          }
        });
      });
      $('#forceUpdate', body).addEventListener('click', async () => {
        // the installed app has no cache to clear — it asks GitHub instead
        if (isNative()) { checkForUpdate(false); return; }
        // clears every cached copy and re-registers, so the next load is fresh
        toast('Fetching the latest version…');
        try {
          if ('caches' in window) {
            const keys = await caches.keys();
            await Promise.all(keys.map((k) => caches.delete(k)));
          }
          if (navigator.serviceWorker) {
            const regs = await navigator.serviceWorker.getRegistrations();
            await Promise.all(regs.map((r) => r.unregister()));
          }
        } catch { /* falls through to a plain reload */ }
        location.replace(location.pathname + '?u=' + Date.now());
      });
      $('#wipeBtn', body).addEventListener('click', () => {
        closeSheetNow();
        confirmAction({
          title: 'Erase everything',
          message: 'Every workout, meal, habit, weigh-in and setting on this device will be deleted. Export a backup first if you might want any of it back.',
          confirm: 'Erase all data',
          onCancel: openSettings,
          onConfirm: async () => {
            await takeSnapshot('erasing everything', dateKey() + ' pre-erase');
            state = defaultState(); save(); render(); toast('All data erased');
          },
        });
      });
    });
  }


  /* ---------------- automatic snapshots ----------------
     localStorage holds the only copy of everything, and a bad import or a
     tap in the wrong place can take it. Once a day the document is copied
     into IndexedDB — a week of them is kept, they cost nothing, and any one
     can be put back from Settings. Photos are not in them: they live in
     their own store and are far too big to keep seven copies of. */

  const SNAP_DB = 'bela-snapshots';
  const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
  let snapDbPromise = null;
  function snapDb() {
    if (snapDbPromise) return snapDbPromise;
    snapDbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(SNAP_DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('snaps')) db.createObjectStore('snaps', { keyPath: 'key' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return snapDbPromise;
  }
  function snapTx(mode, fn) {
    return snapDb().then((db) => new Promise((resolve, reject) => {
      const tx = db.transaction('snaps', mode);
      const req = fn(tx.objectStore('snaps'));
      tx.oncomplete = () => resolve(req && req.result);
      tx.onerror = () => reject(tx.error);
    }));
  }
  const snapAll = () => snapTx('readonly', (st) => st.getAll()).then((r) => (r || []).sort((a, b) => b.key.localeCompare(a.key)));
  const snapDel = (key) => snapTx('readwrite', (st) => st.delete(key));

  const SNAP_KEEP = 10;   // a week of daily ones, with room for a few taken by hand
  function snapMeta(doc) {
    return {
      workouts: (doc.workouts || []).length,
      meals: ((doc.nutrition || {}).meals || []).length,
      habits: (doc.habits || []).length,
      weights: ((doc.nutrition || {}).weights || []).length,
    };
  }
  /* label: 'daily' for the automatic one, or what it was taken before */
  async function takeSnapshot(label = 'daily', key = dateKey()) {
    try {
      const json = JSON.stringify(state);
      await snapTx('readwrite', (st) => st.put({ key, at: Date.now(), label, size: json.length, meta: snapMeta(state), json }));
      const all = await snapAll();
      await Promise.all(all.slice(SNAP_KEEP).map((s) => snapDel(s.key)));
      return true;
    } catch (e) {
      return false;   // no IndexedDB, or no room — never worth breaking a tap over
    }
  }
  /* Start fresh: every workout goes, so previous weights, records, charts
     and the coach start from nothing. Routines, meals, bodyweight, habits
     and settings stay. The days you trained stay ticked on a "Train" habit,
     a snapshot is taken first (Settings → Snapshots brings it all back),
     and the deletion syncs like any other. */
  function confirmFreshStart() {
    if (state.activeWorkout) { toast('Finish or discard the running workout first'); return; }
    const n = state.workouts.length;
    if (!n) { toast('There is no workout history to delete'); return; }
    confirmAction({
      title: 'Start fresh?',
      message: 'Deletes all ' + n + ' workout' + (n === 1 ? '' : 's') + ' — previous weights, records and progress start from zero. ' +
        'Routines, meals, bodyweight and habits stay. A snapshot is saved first, so Settings → Snapshots can undo it. A synced PC clears them too.',
      confirm: 'Delete history',
      onConfirm: () => { freshStart().then((ok) => { if (ok) toast('Fresh start — ' + n + ' workout' + (n === 1 ? '' : 's') + ' deleted'); }); },
      onCancel: openSettings,
    });
  }
  async function freshStart() {
    if (state.activeWorkout) return false;
    await takeSnapshot('before starting fresh', 'fresh-' + dateKey() + '-' + Date.now());
    const log = state.habitLog || (state.habitLog = {});
    (state.habits || []).filter((h) => h.source === 'workout').forEach((h) => {
      state.workouts.forEach((w) => {
        const k = dateKey(new Date(w.startedAt));
        (log[k] || (log[k] = {}))[h.id] = 1;
      });
    });
    if (lifeCtx.week) lifeCtx.week.keep((m) => ['train', 'lift', 'week'].includes(m.kind));     // records go, what he did once stays
    state.workouts = [];
    Object.keys(state.exPrefs || {}).forEach((id) => { if (state.exPrefs[id] && 'deloadUntil' in state.exPrefs[id]) setExPref(id, { deloadUntil: null }); });
    if (state.settings.program && state.settings.program.tm) delete state.settings.program.tm;
    save(); render();
    haptic('done');
    return true;
  }

  /* one a day, taken at the first launch of the day, before anything is
     changed — so the snapshot is yesterday as you left it */
  async function snapshotDaily() {
    if (!('indexedDB' in window)) return;
    try {
      const all = await snapAll();
      if (all.some((s) => s.key === dateKey())) return;
      await takeSnapshot('daily');
    } catch (e) { /* nothing to do */ }
  }

  /* -------- Health Connect --------
     Android's shared health store, where Samsung Health and the watch write
     steps, sleep and weight. With it on, the habit you chose for steps fills
     with the day's steps, the sleep habit with the night's sleep (ticked at
     the hours you set, or counted in hours), and a weigh-in from the scale
     lands in the bodyweight log on a day you did not log one by hand. A
     weight logged here goes the other way. The last week is read on opening
     and on coming back to the app, no more than every quarter hour. */
  const HC = () => (native() ? nativePlugin('Health') : null);
  const HC_READ = ['steps', 'sleep', 'weight'];
  const healthCfg = () => state.settings.health || {};
  const toUnit = (kg) => (unit() === 'lb' ? kg * LB_PER_KG : kg);
  const fromUnit = (v) => (unit() === 'lb' ? v / LB_PER_KG : v);
  const localKey = (iso) => dateKey(new Date(iso));
  let healthBusy = false;

  async function healthSync(force) {
    const H = HC(), cfg = healthCfg();
    if (!H || !cfg.on || healthBusy) return null;
    if (!force && Date.now() - (cfg.lastSync || 0) < 15 * 60 * 1000) return null;
    healthBusy = true;
    const tally = { steps: 0, sleep: 0, weight: 0 };
    try {
      const now = new Date();
      const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7);
      const log = state.habitLog || (state.habitLog = {});
      const stepsH = cfg.steps && habitById(cfg.steps);
      if (stepsH) {
        const r = await H.queryAggregated({ dataType: 'steps', startDate: from.toISOString(), endDate: now.toISOString(), bucket: 'day', aggregation: 'sum' });
        (r.samples || []).forEach((x) => {
          const v = Math.round(Number(x.value) || 0);
          if (!v) return;
          const k = localKey(x.startDate);
          (log[k] || (log[k] = {}))[stepsH.id] = habitType(stepsH) === 'check' ? (v >= (cfg.stepsGoal || 10000) ? 1 : 0) : v;
          tally.steps++;
        });
      }
      const sleepH = cfg.sleep && habitById(cfg.sleep);
      if (sleepH) {
        const r = await H.readSamples({ dataType: 'sleep', startDate: new Date(from.getTime() - 864e5).toISOString(), endDate: now.toISOString(), limit: 200 });
        // a night belongs to the morning you woke up on; awake and in-bed time does not count
        const byDay = {};
        (r.samples || []).forEach((x) => {
          if (x.sleepState === 'awake' || x.sleepState === 'inBed') return;
          const mins = x.unit === 'minute' ? Number(x.value) : (new Date(x.endDate) - new Date(x.startDate)) / 60000;
          const k = localKey(x.endDate);
          byDay[k] = (byDay[k] || 0) + (Number.isFinite(mins) ? mins : 0);
        });
        Object.entries(byDay).forEach(([k, mins]) => {
          if (k < dateKey(from)) return;
          const hours = Math.round((mins / 60) * 10) / 10;
          (log[k] || (log[k] = {}))[sleepH.id] = habitType(sleepH) === 'check' ? (hours >= (cfg.sleepHours || 8) ? 1 : 0) : hours;
          tally.sleep++;
        });
      }
      if (cfg.weight !== false) {
        const r = await H.readSamples({ dataType: 'weight', startDate: new Date(now.getTime() - 30 * 864e5).toISOString(), endDate: now.toISOString(), limit: 100 });
        const latest = {};
        (r.samples || []).forEach((x) => {
          const k = localKey(x.endDate || x.startDate);
          if (!latest[k] || new Date(x.endDate) > new Date(latest[k].endDate)) latest[k] = x;
        });
        Object.entries(latest).forEach(([k, x]) => {
          const mine = state.nutrition.weights.find((w) => w.date === k);
          if (mine && !mine.hc) return;            // a weight you logged by hand wins
          const v = roundWeight(toUnit(Number(x.value)));
          if (!v) return;
          if (mine) mine.value = v;
          else state.nutrition.weights.push({ date: k, value: v, hc: 1 });
          tally.weight++;
        });
      }
      state.settings.health = { ...healthCfg(), lastSync: Date.now(), lastNote: tally };
      save(); render();
      return tally;
    } catch (e) {
      state.settings.health = { ...healthCfg(), lastError: String(e && (e.message || e)).slice(0, 120), lastErrorAt: Date.now() };
      save();
      return null;
    } finally { healthBusy = false; }
  }
  async function healthWriteWeight(value) {
    const H = HC(), cfg = healthCfg();
    if (!H || !cfg.on || cfg.writeWeight === false) return;
    try { await H.saveSample({ dataType: 'weight', value: Math.round(fromUnit(value) * 100) / 100, unit: 'kilogram', startDate: new Date().toISOString(), endDate: new Date().toISOString() }); }
    catch (e) { /* Health Connect may refuse the write; the log here is what counts */ }
  }
  if (native()) {
    setTimeout(() => healthSync(), 2000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) healthSync(); });
  }

  async function openHealthSheet() {
    const H = HC();
    const cfg = healthCfg();
    let avail = { available: false, reason: 'Health Connect is part of the installed Android app.' };
    if (H) { try { avail = await H.isAvailable(); } catch (e) { avail = { available: false, reason: String(e && e.message || e) }; } }
    const habits = habitsList().filter((h) => !h.source);
    const pick = (id, cur, guess) => '<select class="select-field" id="' + id + '"><option value="">Not linked</option>' +
      habits.map((h) => '<option value="' + esc(h.id) + '"' + ((cur ?? (guess.test(h.name) ? h.id : '')) === h.id ? ' selected' : '') + '>' + esc(h.name) + '</option>').join('') + '</select>';
    const last = cfg.lastSync ? 'Last read ' + fmtAgo(cfg.lastSync) + (cfg.lastNote ? ' — ' + cfg.lastNote.steps + ' days of steps, ' + cfg.lastNote.sleep + ' nights, ' + cfg.lastNote.weight + ' weigh-ins' : '') : 'Not read yet';
    openSheet('Health Connect', '' +
      '<p class="portion-per">Steps, sleep and weight from Samsung Health, your watch or your scale — read on this phone, kept on this phone. <a href="privacy.html#health" target="_blank" rel="noopener">How it is used</a></p>' +
      (!avail.available
        ? '<p class="confirm-msg">' + esc(avail.reason || 'Health Connect is not available on this phone.') + '</p>' +
          (H ? '<button class="btn btn-quiet" id="hcOpen">Open Health Connect</button>' : '')
        : '<div class="field"><label for="hcSteps">Steps fill</label>' + pick('hcSteps', cfg.steps, /step/i) + '</div>' +
          '<div class="field"><label for="hcSleep">Sleep fills</label>' + pick('hcSleep', cfg.sleep, /sleep|miego/i) + '</div>' +
          '<div class="field"><label for="hcHours">A night counts as done from</label><div class="rm-row"><input id="hcHours" type="number" inputmode="decimal" min="1" max="14" step="0.5" value="' + (cfg.sleepHours || 8) + '"><span class="muted">hours</span></div></div>' +
          '<label class="switch-row"><span><b>Weight from the scale</b><i>A weigh-in lands in the bodyweight log on days you did not log one</i></span><input type="checkbox" id="hcWeight" ' + (cfg.weight === false ? '' : 'checked') + '></label>' +
          '<label class="switch-row"><span><b>Send my weigh-ins back</b><i>A weight logged here is written to Health Connect too</i></span><input type="checkbox" id="hcWrite" ' + (cfg.writeWeight === false ? '' : 'checked') + '></label>' +
          '<p class="note-state" style="border:none">' + esc(cfg.on ? last : 'Not connected') + (cfg.lastError && cfg.lastErrorAt > (cfg.lastSync || 0) ? ' · ' + esc(cfg.lastError) : '') + '</p>' +
          '<button class="btn btn-primary" id="hcGo">' + (cfg.on ? 'Save and read now' : 'Connect') + '</button>' +
          (cfg.on ? '<button class="btn btn-danger" id="hcOff" style="margin-top:10px">Disconnect</button>' : '')),
    (body) => {
      $('#hcOpen', body)?.addEventListener('click', () => H.openHealthConnectSettings().catch(() => {}));
      $('#hcGo', body)?.addEventListener('click', async () => {
        const next = {
          ...healthCfg(), on: true,
          steps: $('#hcSteps', body).value || null,
          sleep: $('#hcSleep', body).value || null,
          sleepHours: Math.max(1, Number($('#hcHours', body).value) || 8),
          weight: $('#hcWeight', body).checked,
          writeWeight: $('#hcWrite', body).checked,
        };
        try {
          const st = await H.requestAuthorization({ read: HC_READ, write: next.writeWeight ? ['weight'] : [] });
          if (!(st.readAuthorized || []).length) { toast('Health Connect did not allow reading'); return; }
        } catch (e) { toast('Health Connect said no: ' + String(e && e.message || e).slice(0, 60)); return; }
        state.settings.health = next;
        save();
        closeSheet();
        const tally = await healthSync(true);
        toast(tally ? 'Read ' + tally.steps + ' days of steps, ' + tally.sleep + ' nights, ' + tally.weight + ' weigh-ins' : 'Connected');
      });
      $('#hcOff', body)?.addEventListener('click', () => {
        state.settings.health = { ...healthCfg(), on: false };
        save(); closeSheet();
        toast('Health Connect disconnected');
      });
    });
  }

  /* -------- the weekly backup file --------
     On the installed app, once a week, the whole document is written to
     Documents/BELA/bela-backup-<date>.json — a folder that outlives the app
     being cleared or reinstalled, which is how data usually goes. The newest
     eight are kept. "Import a backup" reads them back. It is still on the
     phone, so it does not stand in for a copy elsewhere: the monthly nudge
     only goes quiet for an export or a PC sync. */
  const AUTO_DIR = 'BELA';
  async function weeklyBackup(force) {
    const FS = nativePlugin('Filesystem');
    if (!native() || !FS || state.settings.autoBackup === false) return null;
    if (!force && Date.now() - (state.settings.lastAutoBackup || 0) < 7 * 864e5) return null;
    const hasData = state.workouts.length || state.nutrition.meals.length || Object.keys(state.habitLog || {}).length;
    if (!hasData) return null;
    const name = 'bela-backup-' + dateKey() + '.json';
    const data = JSON.stringify(state);
    for (const directory of ['DOCUMENTS', 'DATA']) {
      try {
        await FS.writeFile({ path: AUTO_DIR + '/' + name, data, directory, encoding: 'utf8', recursive: true });
        state.settings.lastAutoBackup = Date.now();
        state.settings.lastAutoBackupWhere = directory === 'DOCUMENTS' ? 'Documents/' + AUTO_DIR : 'the app\'s own storage';
        save();
        try {
          const list = await FS.readdir({ path: AUTO_DIR, directory });
          const files = (list.files || []).map((f) => (typeof f === 'string' ? f : f.name))
            .filter((n) => /^bela-backup-\d{4}-\d\d-\d\d\.json$/.test(n)).sort().reverse();
          await Promise.all(files.slice(8).map((n) => FS.deleteFile({ path: AUTO_DIR + '/' + n, directory }).catch(() => {})));
        } catch (e) { /* keeping too many is harmless */ }
        return name;
      } catch (e) { /* this folder refused — try the next */ }
    }
    return null;
  }

  async function openBackups() {
    const all = await snapAll().catch(() => []);
    const kb = (n) => (n > 1024 * 1024 ? (n / 1024 / 1024).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
    const when = (s) => {
      const d = new Date(s.at);
      const day = s.key === dateKey() ? 'Today' : s.key === dateKey(new Date(Date.now() - 864e5)) ? 'Yesterday'
        : d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
      return day + ' · ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    };
    const rows = all.length ? all.map((s) => '' +
      '<div class="snap-row">' +
        '<div class="snap-main">' +
          '<div class="snap-when">' + esc(when(s)) + (s.label !== 'daily' ? ' <i>before ' + esc(s.label) + '</i>' : '') + '</div>' +
          '<div class="snap-sub">' + plural(s.meta.workouts, 'workout') + ' · ' + plural(s.meta.meals, 'meal') + ' · ' +
            plural(s.meta.habits, 'habit') + ' · ' + kb(s.size) + '</div>' +
        '</div>' +
        '<button class="chip-btn" data-restore="' + esc(s.key) + '">Restore</button>' +
      '</div>').join('')
      : '<p class="empty-note">No snapshots yet — the first one is taken the next time you open the app on a new day.</p>';

    openSheet('Snapshots', '' +
      '<p class="confirm-msg">One a day, kept for a week, on this phone. Photos are not included.</p>' +
      '<div class="snap-list">' + rows + '</div>' +
      '<button class="btn btn-quiet" id="snapNow" style="margin-top:12px">Take one now</button>',
    (body) => {
      $('#snapNow', body).addEventListener('click', async () => {
        const stamp = new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });
        const ok = await takeSnapshot('a manual save', dateKey() + ' ' + stamp);
        haptic(ok ? 'tick' : 'warn');
        toast(ok ? 'Snapshot taken' : 'Could not take a snapshot');
        if (ok) { closeSheetNow(); openBackups(); }
      });
      body.addEventListener('click', (e) => {
        const b = e.target.closest('[data-restore]');
        if (!b) return;
        const snap = all.find((s) => s.key === b.dataset.restore);
        if (!snap) return;
        closeSheetNow();
        confirmAction({
          title: 'Restore this snapshot',
          message: 'Everything on this phone goes back to ' + when(snap).toLowerCase() +
            '. What is here now is saved as a snapshot first, so this can be undone.',
          confirm: 'Restore',
          onCancel: openBackups,
          onConfirm: async () => {
            await takeSnapshot('a restore', dateKey() + ' pre-restore');
            try {
              state = normalize(JSON.parse(snap.json), defaultState());
              save(); render();
              haptic('done');
              toast('Restored');
            } catch (err) {
              toast('That snapshot could not be read');
            }
          },
        });
      });
    });
  }

  /* ================= router ================= */

  /* When the last habit of the day goes in, say so once — a green sweep over
     the card that carries them and a finishing buzz. Once a day, not once a
     render, and never for a day with nothing due. */
  let celebratedDay = null;
  let celebrateArmed = false;
  function celebrateIfDue() {
    const key = dateKey();
    const { done, total } = habitsDone(key);
    // confetti only for closing the day here and now, not for opening the
    // app on a day that was already closed
    if (!total || done < total) { if (celebratedDay === key) celebratedDay = null; celebrateArmed = true; return; }
    if (celebratedDay === key) return;
    celebratedDay = key;
    const card = $('.hb-home') || $('.hb-today-card');
    if (card && !reducedMotion()) {
      card.classList.remove('celebrate');
      void card.offsetWidth;
      card.classList.add('celebrate');
      if (celebrateArmed) burst(card);
    }
    haptic('done');
  }

  /* Holding the app icon on Android offers these; each one lands here with a
     ?go= and is taken straight to the thing rather than to home. The
     home-screen widget's buttons arrive the same way, through goTo(). */
  function checkShortcut() {
    const go = new URLSearchParams(location.search).get('go');
    if (!go) return;
    history.replaceState(history.state, '', location.pathname);
    goTo(go);
  }
  function goTo(go) {
    if (go === 'workout') {
      if (state.activeWorkout) { workoutOpen = true; openWkEntry(); goTab('workout'); return; }
      // the day's planned session starts at once, as from home
      const planned = plannedFor(todayIndex());
      const trained = state.workouts.some((w) => dateKey(new Date(w.startedAt)) === dateKey());
      if (planned && !planned.rest && !trained) { startWorkout(planned.id); return; }
      goTab('workout');
      setTimeout(() => $('#startEmpty')?.click(), 60);
    } else if (go === 'meal') {
      goTab('meals');
      setTimeout(() => $('#addMeal')?.click(), 60);
    } else if (go === 'weight') {
      goTab('home');
      setTimeout(() => openWeightSheet(), 60);
    } else if (go === 'habits') {
      goTab('today');
    } else if (go === 'nutrition') {
      goTab('meals');
    } else if (go === 'habitpage') {
      goTab('today');
      goTab('habits');
    } else if (go === 'planner') {
      openPlannerDay(dateKey());
    } else if (go === 'goals' || go === 'ascent') {
      goTab('today', 'goals');
    }
  }

  /* The home-screen widget: today's calories and habits, and the button
     says what starting would start. Handed to the native side whenever it
     comes out different, never more than once a second. */
  let widgetSig = null, widgetTimer = null;
  function widgetData() {
    const key = dateKey();
    const kcal = Math.round(dayTotals(key).kcal);
    const goal = state.nutrition.targets.kcal || 0;
    const { done, total } = habitsDone(key);
    const planned = plannedFor(todayIndex());
    const trained = state.workouts.some((w) => dateKey(new Date(w.startedAt)) === key);
    return {
      date: new Date().toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }),
      kcal, kcalGoal: goal, kcalDone: goalState(kcal, goal, 'kcal') === 'done',
      habitsDone: done, habitsTotal: total,
      start: state.activeWorkout ? 'Resume workout'
        : planned && !planned.rest && !trained ? 'Start ' + planned.name
        : 'Start workout',
    };
  }
  function pushWidget() {
    const W = nativePlugin('BelaWidget');
    if (!W || !native()) return;
    clearTimeout(widgetTimer);
    widgetTimer = setTimeout(() => {
      const data = JSON.stringify(widgetData());
      if (data === widgetSig) return;
      widgetSig = data;
      Promise.resolve(W.update({ data })).catch(() => { widgetSig = null; });
    }, 1000);
  }
  /* A widget button that opened the app, or brought it back to the front. */
  function takeWidgetLaunch() {
    const W = nativePlugin('BelaWidget');
    if (!W || !native()) return;
    Promise.resolve(W.takeLaunch()).then((r) => { if (r && r.go) goTo(r.go); }).catch(() => {});
  }
  // the native side only says "go"; from the page itself the place can be named
  window.addEventListener('belaGo', (e) => (typeof e.detail === 'string' ? goTo(e.detail) : takeWidgetLaunch()));
  // the date on it turns over at midnight even if nothing else happens
  document.addEventListener('visibilitychange', () => { if (!document.hidden) pushWidget(); });

  /* ---------------- swipe between tabs ---------------- */

  // Habits, Plan and Info live on Today now (16.10); their own pages are still routes
  const TAB_ORDER = ['home', 'workout', 'meals', 'today'];
  let swipeStart = null;
  let slideDir = null;
  /* Anything that drags sideways on its own — a meal row, the plan card, a
     sheet — calls this, and the tab swipe stands down for that gesture. It is
     a flag rather than a list of selectors so it cannot go stale. */
  let gestureClaimed = false;
  function claimGesture() { gestureClaimed = true; swipeStart = null; }

  /* Whatever the touch lands on decides who owns the gesture, and the decision
     is made in the capture phase — before anything else sees the touch — so it
     cannot depend on which listener happens to run first. */
  const OWN_GESTURE = 'input, textarea, select, .chart-wrap, .cal-grid, .pad-keys,' +
    ' .hbh-row, .wk-plan, .slot-card, .snap-row, .sheet, .mm-stage, .asc-plates, .asc-chips, [data-swipe-own]';

  addEventListener('touchstart', (e) => {
    swipeStart = null;
    gestureClaimed = false;
    if (e.touches.length !== 1) return;
    // never hijack gestures inside the logger, a sheet, inputs or charts
    if (workoutOpen || $('#sheetRoot').children.length) return;
    // a real swipe cancels the tap, so buttons are fine to start on —
    // only text fields and things that draw sideways must keep the gesture
    const el = e.target.nodeType === 1 ? e.target : e.target.parentElement;
    if (el && el.closest(OWN_GESTURE)) { gestureClaimed = true; return; }
    const t = e.touches[0];
    swipeStart = { x: t.clientX, y: t.clientY, at: Date.now() };
  }, { passive: true, capture: true });

  addEventListener('touchend', (e) => {
    if (gestureClaimed) { gestureClaimed = false; swipeStart = null; return; }
    if (!swipeStart) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - swipeStart.x;
    const dy = t.clientY - swipeStart.y;
    const dt = Date.now() - swipeStart.at;
    swipeStart = null;
    // horizontal, long enough, and not a slow drag
    if (dt > 700 || Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    const i = TAB_ORDER.indexOf(currentTab);
    const next = dx < 0 ? i + 1 : i - 1;
    if (i < 0 || next < 0 || next >= TAB_ORDER.length) return;
    slideDir = dx < 0 ? 'slide-left' : 'slide-right';
    window.scrollTo(0, 0);
    haptic('tap');
    goTab(TAB_ORDER[next]);
  }, { passive: true, capture: true });

  // Home must fit one screen on any device and font-scale setting: measure the
  // rendered result and step down through the compact tiers until it fits.
  function fitHome() {
    const v = $('#view');
    if (!v.classList.contains('home-screen')) { v.style.height = ''; v.style.gap = ''; return; }
    v.classList.remove('home-compact', 'home-tight', 'home-least');
    v.style.gap = '';
    // pin the container to the height actually visible right now
    const vpH = window.visualViewport?.height || document.documentElement.clientHeight;
    v.style.height = vpH + 'px';
    // measure the container against itself: comparing against the document
    // height gets fooled whenever the page is taller than the visible viewport,
    // which silently forced the smallest tier on tall phones
    const overflows = () => v.scrollHeight > v.clientHeight + 1;
    if (overflows()) v.classList.add('home-compact');
    if (overflows()) v.classList.add('home-tight');
    if (overflows()) v.classList.add('home-least');      // a small phone on large text: the macros wait in Nutrition
    // spread whatever height is left over into the gaps (up to a limit) so the
    // screen fills evenly instead of leaving one dead block above the nav
    const kids = [...v.children].filter((k) => getComputedStyle(k).position !== 'absolute');
    if (kids.length > 1) {
      // scrollHeight can't report less than the box, so measure the real gap
      // between the last block and the bottom of the content area
      // measured in layout offsets, not on-screen boxes: the blocks may be
      // mid-way through rising in, and a transform must not read as slack
      const cs = getComputedStyle(v);
      const floor = v.clientHeight - parseFloat(cs.paddingBottom);
      const last = kids[kids.length - 1];
      const slack = floor - (last.offsetTop + last.offsetHeight);
      if (slack > 6) {
        const base = parseFloat(cs.gap) || 12;
        v.style.gap = (base + Math.min(18, slack / (kids.length - 1))) + 'px';
      }
    }
  }
  /* Browser chrome sliding in and out changes the usable height, so home is
     re-fitted whenever it moves — always, because a fit that is skipped leaves
     the screen overflowing behind the nav bar. Only two things are held back:
     it is debounced, so a run of resize events costs one fit, and a scroll
     never triggers one, because scrolling does not change the height and the
     visual viewport reports it constantly while a finger is down. */
  let refitTimer = null;
  function refitSoon(delay = 60) {
    clearTimeout(refitTimer);
    refitTimer = setTimeout(fitHome, delay);
  }
  addEventListener('resize', () => refitSoon());
  addEventListener('orientationchange', () => setTimeout(fitHome, 120));
  addEventListener('pageshow', () => setTimeout(fitHome, 60));
  window.visualViewport?.addEventListener('resize', () => refitSoon());

  /* The window's insets and its final height can both land a moment after the
     first paint. On the installed app this happens behind the launch screen,
     which is held open for it; here we simply make sure a fit follows each of
     them rather than trusting the first one to have been measured against the
     finished window. */
  function settleLayout() {
    requestAnimationFrame(() => { latchSafeArea(); fitHome(); });
    [120, 400, 900].forEach((t) => setTimeout(() => { latchSafeArea(); fitHome(); }, t));
  }

  function render() {
    ensureElapsedTimer();
    // rebuilding a view drops the page to the top: ticking a habit or adding a
    // tick of a habit should leave you looking at the same thing
    const pageY = window.scrollY;
    $('#view').classList.toggle('home-screen', currentTab === 'home');
    /* The logger covers the page. While it stays open the page under it waits
       (closing it renders again): building it unseen was most of what a logged
       set cost. */
    const covered = !!state.activeWorkout && workoutOpen && renderedTab === currentTab && !!$('#workoutRoot .wk-overlay');
    if (!covered) switch (currentTab) {
      case 'home': renderHome(); break;
      case 'workout': renderWorkout(); break;
      case 'meals': renderMeals(); break;
      case 'habits': renderHabits(); break;
      case 'plan': renderPlan(); break;
      case 'bela': renderBela(); break;
      case 'today': renderToday(); break;
      case 'profile': renderProfile(); break;
      case 'coach': renderCoach(); break;
    }
    renderWorkoutOverlay();
    fitHome();
    if (pageY) window.scrollTo(0, pageY);
    const entering = renderedTab !== currentTab;
    // the first render happens behind the launch screen; nothing to see rise
    const firstRender = renderedTab === null;
    renderedTab = currentTab;
    if (slideDir) {
      const v = $('#view');
      v.classList.remove('slide-left', 'slide-right');
      void v.offsetWidth; // restart the animation
      v.classList.add(slideDir);
      slideDir = null;
    } else if (entering && !firstRender) staggerIn($('#view'));
    animateProgress($('#view'), entering);
    markJustDone($('#view'), entering);
    $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === currentTab || (t.dataset.tab === 'today' && currentTab === 'habits')));
    moveTabIndicator();
    /* Leaving Info is what marks it read: while you are on it, what is new
       stays bright, and the badge on the tab waits until you have gone. */
    if ((feedLastTab === 'bela' || feedLastTab === 'today') && currentTab !== feedLastTab && feed) { feedLastTab = currentTab; feed.markAllRead(); }
    feedLastTab = currentTab;
    feedBadge();
    planBadge();
    rollNumbers();
    celebrateIfDue();
    syncReminders();
    pushWidget();
    // a long page: the title is the way back up
    const head = $('#view h2');
    if (head) head.addEventListener('click', () => {
      if (window.scrollY > 200) window.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
    });
  }

  $$('.tab').forEach((t) => t.addEventListener('click', () => {
    window.scrollTo(0, 0);
    goTab(t.dataset.tab);
  }));

  // ---------- the opening mark ----------
  // The splash markup lives in the page so it is on screen at the first paint.
  // All that is left here is to take it away once it has played, and to let an
  // impatient tap cut it short. Its CSS ends hidden either way, so a failure
  // in this block cannot lock the app behind it.
  const splashWait = (() => {
    const el = document.getElementById('splash');
    if (!el) return 0;
    const total = reducedMotion() ? 620 : 870;
    setTimeout(() => el.remove(), total);
    el.addEventListener('pointerdown', () => el.remove(), { once: true });
    return total;
  })();

  if (lastTab === 'habits') goTab('habits');           // the full habit page, kept on a refresh
  else if (lastTab && ['plan', 'bela', 'ascent'].includes(lastTab)) goTab(lastTab);
  else if (lastTab && lastTab !== 'home' && TAB_ORDER.includes(lastTab)) goTab(lastTab);
  else render();
  if (workoutOpen) openWkEntry();      // opened straight into a workout: back folds it away, not the app
  snapshotDaily();
  setTimeout(() => weeklyBackup(), 2500);    // after the opening settles, never in its way
  // sheets wait for the mark to clear, or they open behind it
  if (needsSetup()) setTimeout(openSetup, 350 + splashWait);
  else if (workoutStale(state.activeWorkout)) setTimeout(checkStaleWorkout, 350 + splashWait);
  resumeHomeRun();
  checkShortcut();
  // sheets wait for the mark, as above
  setTimeout(takeWidgetLaunch, 350 + splashWait);
  checkSharedImport();
  checkForUpdateSoon();
  settleLayout();
  armFullBleed();
  syncFocusNote();
})();
