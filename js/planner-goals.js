/* The Planner's Goals and Year views (18.0).
   Goals: every goal is a path of steps, drawn above by the scene; here is where
   he stands on it, the one thing that moves it, and its steps. Year: what the
   range adds up to. All figures come from js/life-engine.js. */
(function () {
  'use strict';

  const svg = (d) => '<svg viewBox="0 0 24 24" aria-hidden="true">' + d + '</svg>';
  const I = {
    check: svg('<path d="M6 12.4l4.1 4.1L18.2 8"/>'), plus: svg('<path d="M12 5.5v13M5.5 12h13"/>'),
    right: svg('<path d="M9.5 6l6 6-6 6"/>'), left: svg('<path d="M14.5 6l-6 6 6 6"/>'), play: svg('<path d="M8 5.8v12.4L18 12Z" fill="currentColor"/>'),
    lift: svg('<path d="M3.5 12h17M7 7.5v9M17 7.5v9M4.8 9.8v4.4M19.2 9.8v4.4"/>'),
    food: svg('<path d="M7.5 4v6.2a2.3 2.3 0 0 0 4.6 0V4M9.8 12.5V20M16.6 20v-6.2c-1.6-.4-2.4-2-2.4-4.3 0-3 1-5.3 2.4-5.5Z"/>'),
    scale: svg('<path d="M5 5h14v14H5zM9 9.6a4.3 4.3 0 0 1 6 0M12 12l1.2-2.2"/>'),
    habit: svg('<path d="M19.5 12a7.5 7.5 0 1 1-2.4-5.5M19.8 4.6v3.6h-3.6"/>'),
    clock: svg('<circle cx="12" cy="12.5" r="7.5"/><path d="M12 8.5v4l2.6 1.8"/>'),
    money: svg('<path d="M17 7.2A6.6 6.6 0 0 0 7 12a6.6 6.6 0 0 0 10 4.8M4.5 10.4h8M4.5 13.6h8"/>'),
    book: svg('<path d="M12 7c-1.8-1.4-4-1.8-7-1.8v12.6c3 0 5.200.4 7 1.8 1.800-1.400 4-1.800 7-1.800V5.200C16 5.200 13.800 5.600 12 7Zm0 0v12.400"/>'),
    flag: svg('<path d="M6.500 20.500v-16h11l-2.600 3.800 2.600 3.800h-11"/>'),
    more: svg('<path d="M5.500 12h.010M12 12h.010M18.500 12h.010" stroke-width="3"/>'),
  };
  const ICON = { weight: 'scale', e1rm: 'lift', workouts: 'lift', protein: 'food', habit: 'habit', focus: 'clock', tasks: 'book', done: 'flag', number: 'flag' };
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const MAX_STEPS = 9;      // what the scene can draw and still be read

  function create(ctx, life) {
    const { $, $$, esc } = ctx;
    const E = () => ctx.engine;
    const num = (n) => (Math.round(n * 100) / 100).toLocaleString('en-US');
    const plural = (n, one, many) => num(n) + ' ' + (n === 1 ? one : many || one + 's');
    const day = (key, opt) => new Date(key + 'T12:00:00').toLocaleDateString('en-GB', opt || { day: 'numeric', month: 'long' });
    const icon = (g) => I[life.isMoney(g) ? 'money' : ICON[g.metric]] || I.flag;

    let cur = null;          // the goal he is looking at
    let yr = null;           // the year he is looking at; null follows the clock
    let first = 0;           // the scene shows a window of a long path
    let refocus = false;
    const open = new Set();

    function current(S) {
      const act = life.activeGoals(S.life), made = life.takePicked();
      if (made) cur = made;
      return act.find((g) => g.id === cur) || act[0] || null;
    }

    /* ================= goals ================= */

    function goalsScene(S) {
      const g = current(S);
      if (!g) return null;
      const p = E().steps(S, g);
      first = p.total > MAX_STEPS ? Math.max(0, Math.min(p.total - MAX_STEPS, (p.at < 0 ? p.total : p.at) - 3)) : 0;
      return { id: g.id, title: g.title, pct: p.goal.pct, reached: p.goal.reached,
        steps: p.steps.slice(first, first + MAX_STEPS).map((x) => ({ label: x.label, done: x.done, now: x.now })) };
    }

    /* A step touched in the picture answers here: its own row, or how far it is. */
    function pick(i) {
      const S = life.snap(), g = current(S);
      if (!g) return;
      const p = E().steps(S, g), at = first + i, x = p.steps[at];
      if (!x) return;
      ctx.haptic('tap');
      const row = x.taskId && $('.pg-step[data-task="' + CSS.escape(x.taskId) + '"]');
      if (row) {
        row.scrollIntoView({ block: 'center', behavior: ctx.reducedMotion() ? 'auto' : 'smooth' });
        row.classList.remove('is-lit'); void row.offsetWidth; row.classList.add('is-lit');
        return;
      }
      const line = $('#pgNext');
      if (line && p.kind === 'count') {
        const gap = Math.abs(x.value - (p.goal.current || 0));
        line.innerHTML = '<b>' + esc(x.label) + '</b> ' + (x.done ? 'is behind you' : esc(num(Math.round(gap * 10) / 10)) + ' from here');
      }
    }

    // the figure the goal is about, and nothing else
    function figure(S, g, p) {
      const x = p.goal, u = g.unit || (g.metric === 'focus' ? 'h' : S.unit);
      if (p.kind === 'tasks') return p.total ? '<b>' + p.done + '</b><small>of ' + plural(p.total, 'step') + '</small>' : '';
      if (p.kind === 'one' || x.current == null) return '';
      if (g.metric === 'weight' || g.metric === 'e1rm') return '<b>' + num(Math.round(x.current * 10) / 10) + '</b><small>' + esc(u) + (x.reached ? '' : ', to ' + num(g.target)) + '</small>';
      return '<b>' + num(x.current) + '</b><small>of ' + num(g.target) + ' ' + esc(u) + '</small>';
    }

    /* The one thing that moves this goal today, or that it is already in. */
    function action(S, g, p) {
      const d = S.day(S.today) || {}, m = g.metric;
      const go = (kind, ref, label, ic) => '<button class="btn btn-primary" data-go="' + kind + '" data-ref="' + esc(ref || '') + '">' + I[ic] + '<span>' + esc(label) + '</span></button>';
      const inn = (t) => '<p class="pg-in">' + I.check + esc(t) + '</p>';
      if (p.goal.reached) return '<button class="btn btn-primary" id="pgReached">Keep it as reached</button>';
      if (m === 'number') {
        const short = g.unit && g.unit.length < 4 ? ' ' + g.unit : '';
        return '<div class="pg-quick">' + life.quickOf(g).map((n) => '<button data-add="' + n + '">+' + num(n) + esc(short) + '</button>').join('') + '<button data-other>Other</button></div>';
      }
      if (m === 'workouts' || m === 'e1rm') {
        if (d.trained) return inn((d.workoutName || 'Workout') + ' is in today');
        if (d.rest) return inn('Rest day today. It counts');
        return go('train', d.plannedId, d.planned ? 'Start ' + d.planned : 'Start a workout', 'lift');
      }
      if (m === 'protein') return d.proteinOk ? inn('Protein is in today') : go('protein', '', 'Log food', 'food');
      if (m === 'weight') return d.weighed ? inn('Weighed in today') : go('weight', '', 'Weigh in', 'scale');
      if (m === 'habit') {
        const h = (d.habits || []).find((x) => String(x.id) === String(g.ref));
        return !h ? '' : h.done ? inn('Done today') : go('habit', g.ref, h.target > 1 ? 'Log it' : 'Mark today done', 'check');
      }
      if (m === 'focus') return life.canFocus() ? '<button class="btn btn-primary" id="pgFocus">' + I.clock + '<span>Start a focus session</span></button>' : '';
      if (p.kind === 'one') return '<button class="btn btn-primary" id="pgReached">Mark as done</button>';
      const now = p.steps[p.at];
      return now ? '<div class="pg-two"><button class="btn btn-primary" id="pgStep" data-task="' + esc(now.taskId) + '">' + I.check + '<span>Step done</span></button>' +
        (life.canFocus() ? '<button class="btn btn-quiet" id="pgFocus" data-task="' + esc(now.taskId) + '">' + I.clock + '<span>Focus</span></button>' : '') + '</div>' : '';
    }

    function nextLine(g, p) {
      if (p.goal.reached) return '<b class="is-reached">Reached</b>';
      const now = p.steps[p.at];
      if (!now || p.kind === 'one') return '';
      if (p.kind === 'tasks') return 'Now: <b>' + esc(now.label) + '</b>';
const counted = !['weight', 'e1rm', 'number'].includes(g.metric), full = counted && g.unit ? num(now.value) + ' ' + g.unit : now.label;
      if (!p.goal.current && p.at === 0) return 'First step: <b>' + esc(full) + '</b>';
      return (p.at === p.total - 1 ? 'Last step: <b>' : 'Next step: <b>') + esc(full) + '</b>, ' + esc(counted ? p.next.replace(/^(\S+) .*$/, '$1 to go') : p.next);
    }

    function when(S, t) {
      if (!t.date) return '';
      const n = E().diffDays(S.today, t.date);
      return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n < 0 ? 'Since ' + day(t.date, { day: 'numeric', month: 'short' }) : day(t.date, n < 7 ? { weekday: 'long' } : { day: 'numeric', month: 'short' });
    }

    function stepsHTML(S, g, p) {
      const own = S.life.tasks.filter((t) => t.goalId === g.id), path = p.kind === 'tasks';
      const at = own.findIndex((t) => !t.doneAt);
      return '<section class="pg-steps"><h3 class="pg-h">' + (path ? 'The path' : 'To get there') + '</h3>' +
        '<div class="pg-path">' + own.map((t, i) => {
          const w = t.doneAt ? '' : when(S, t);
          return '<div class="pg-step' + (t.doneAt ? ' is-done' : i === at ? ' is-now' : '') + '" data-task="' + esc(t.id) + '">' +
            '<button class="pg-tick" data-tick aria-pressed="' + !!t.doneAt + '" aria-label="' + esc((t.doneAt ? 'Not done: ' : 'Done: ') + t.title) + '">' + (t.doneAt ? I.check : '') + '</button>' +
            '<button class="pg-step-t" data-open><b>' + esc(t.title) + '</b>' + (w ? '<i>' + esc(w) + '</i>' : '') + '</button></div>';
        }).join('') +
        '<form class="pg-step pg-add" id="pgAdd" autocomplete="off"><span class="pg-tick">' + I.plus + '</span><input maxlength="120" enterkeyhint="done" placeholder="' +
          (own.length ? 'Add a step' : path ? 'Write the first step' : 'Add something you will do for it') + '" aria-label="Add a step"><button>Add</button></form></div></section>';
    }

    function goalHTML(S, g) {
      const p = E().steps(S, g), x = p.goal, plan = E().ifThen(g);
      const bits = [];
      if (!x.reached) {
        if (x.paceText) bits.push(x.paceText);
        if (x.eta) bits.push('At this rate, around ' + day(x.eta));
        else if (g.due && !/left|Due/.test(x.paceText || '')) bits.push('By ' + day(g.due));
      }
      const fig = figure(S, g, p), next = nextLine(g, p);
      return '<article class="pg-goal' + (x.reached ? ' is-reached' : '') + '"><h2 class="pg-title">' + esc(g.title) + '</h2>' +
        (fig ? '<p class="pg-fig">' + fig + '</p>' : '') + (next ? '<p class="pg-next" id="pgNext">' + next + '</p>' : '') +
        (bits.length ? '<p class="pg-pace">' + bits.map((b) => esc(b.replace(/\.$/, ''))).join('. ') + '</p>' : '') +
        '<div class="pg-act">' + action(S, g, p) + '</div>' +
        (x.reached && p.kind !== 'tasks' ? '' : stepsHTML(S, g, p)) +
        (x.reached ? '' : '<button class="pg-plan' + (plan ? '' : ' is-blank') + '" id="pgPlan">' + (plan ? esc(plan) + '.' : 'Decide now what you will do when it gets hard') + (plan ? '' : I.right) + '</button>') +
        '<div class="pg-foot"><button data-do="edit">Edit</button><button data-do="later">Move to later</button><button data-do="del">Delete</button></div></article>';
    }

    function fold(S, key, name, list) {
      if (!list.length) return '';
      const on = open.has(key);
      return '<button class="pg-fold' + (on ? ' is-open' : '') + '" data-fold="' + key + '" aria-expanded="' + on + '"><b>' + name + '</b><span>' + list.length + '</span>' + I.right + '</button>' +
        (on ? '<div class="pg-list">' + list.map((g) => {
          const x = E().goal(S, g);
          return '<button class="pg-row" data-goal="' + esc(g.id) + '"><span class="pg-ico">' + icon(g) + '</span><span class="pg-row-t"><b>' + esc(g.title) + '</b><i>' +
            esc(g.doneAt ? 'Reached ' + day(ctx.dateKey(new Date(g.doneAt))) : life.goalText(g, x)) + '</i></span>' + I.right + '</button>';
        }).join('') + '</div>' : '');
    }

    /* Three goals out of his own logs, one tap each. The row of figures under
       each is the path it would become, so what a goal is here needs no words. */
    let offers = [];
    function emptyHTML(S) {
      const has = S.life.goals.some((g) => !g.doneAt);
      offers = (E().suggestGoals(S) || []).slice(0, 3);
      const row = (attr, ic, t, sub) => '<button class="pg-row" ' + attr + '><span class="pg-ico">' + I[ic] + '</span><span class="pg-row-t"><b>' + t + '</b><i>' + sub + '</i></span>' + I.right + '</button>';
      return '<div class="pg-empty"><h2 class="pg-title">Pick something to reach</h2>' +
        '<p class="pg-lead">It becomes a path of small steps. What you already log moves you along it.</p>' +
        (offers.length ? '<div class="pg-offers">' + offers.map((g, i) => {
          const st = E().steps(S, Object.assign({ id: 'offer', createdAt: 0 }, g, { createdAt: Date.now() })).steps;
          return '<button class="pg-offer" data-offer="' + i + '"><span class="pg-offer-t"><b>' + esc(g.title) + '</b><i>' + esc(g.reason || '') + '</i></span><span class="pg-plus" aria-hidden="true">' + I.plus + '</span>' +
            '<span class="pg-mini" aria-hidden="true">' + st.map((x) => '<em>' + esc(x.label.replace(/ .*/, '')) + '</em>').join('') + '</span></button>';
        }).join('') + '</div>' : '') +
        '<h3 class="pg-h">Something else</h3><div class="pg-list">' +
        row('data-money', 'money', 'Save money', 'Add to it in one tap') + row('data-steps', 'book', 'Learn or finish something', 'Write the steps, tick them off') +
        row('data-other', 'plus', 'Another kind of goal', 'A habit, a lift, hours, a number') + '</div>' +
        (has ? '' : '<button class="pg-quiet" data-setup>Or set up your whole year in three questions</button>') + '</div>';
    }

    function goalsHTML(S) {
      const act = life.activeGoals(S.life), g = current(S);
      const rest = fold(S, 'later', 'Later', life.laterGoals(S.life)) + fold(S, 'reached', 'Reached', life.reachedGoals(S.life).slice().sort((a, b) => b.doneAt - a.doneAt));
      if (!g) return '<div class="pg">' + emptyHTML(S) + rest + '</div>';
      return '<div class="pg">' + (act.length < 2 ? '' : '<div class="pg-tabs" role="tablist">' + act.map((x) => {
        const p = E().goal(S, x);
        return '<button role="tab" class="pg-tab' + (x === g ? ' is-on' : '') + (p.reached ? ' is-reached' : '') + '" aria-selected="' + (x === g) + '" data-pick="' + esc(x.id) + '"><b>' + esc(x.title) + '</b>' +
          '<span class="pg-bar"><span style="width:' + Math.round(p.pct * 100) + '%"></span></span></button>';
      }).join('') + '</div>') +
        goalHTML(S, g) + rest + '<button class="pg-new" id="pgNew">' + I.plus + (act.length < life.MAX_ACTIVE ? 'Add a goal' : 'Add a goal for later') + '</button>' + '</div>';
    }

    function wireGoals(root, S) {
      const on = (sel, fn) => $$(sel, root).forEach((b) => b.addEventListener('click', () => fn(b)));
      const g = current(S);
      on('[data-pick]', (b) => { if (cur === b.dataset.pick || (!cur && g && g.id === b.dataset.pick)) return; cur = b.dataset.pick; ctx.haptic('tap'); ctx.render(); });
      on('#pgNew', () => life.openGoal(null));
      on('[data-goal]', (b) => life.openGoalSheet(b.dataset.goal));
      on('[data-fold]', (b) => { const k = b.dataset.fold; if (open.has(k)) open.delete(k); else open.add(k); ctx.haptic('tap'); ctx.render(); });
      on('[data-offer]', (b) => { cur = life.takeGoal(offers[+b.dataset.offer]); });
      on('[data-money]', () => life.openMoney());
      on('[data-steps]', () => life.openSteps());
      on('[data-setup]', () => ctx.flows && ctx.flows.openStart());
      on('[data-other]', () => (g ? life.openGoalSheet(g.id) : life.openGoal(null)));
      if (!g) return;
      on('[data-go]', (b) => ctx.go(b.dataset.go, b.dataset.ref || undefined));
      on('[data-add]', (b) => life.addNumber(g.id, Number(b.dataset.add)));
      on('#pgReached', () => life.markReached(g.id));
      on('#pgStep', (b) => life.tickTask(b.dataset.task));
      on('#pgFocus', (b) => life.focusOn({ taskId: b.dataset.task || null, goalId: g.id }));
      on('#pgPlan', () => life.openGoal(g.id));
      on('[data-do]', (b) => ({ edit: () => life.openGoal(g.id), later: () => life.moveLater(g.id), del: () => life.deleteGoal(g.id) })[b.dataset.do]());
      $$('.pg-step[data-task]', root).forEach((row) => {
        const id = row.dataset.task;
        $('[data-tick]', row).addEventListener('click', () => life.tickTask(id));
        $('[data-open]', row).addEventListener('click', () => life.openTask(id));
      });
      const add = $('#pgAdd', root);
      if (!add) return;
      const input = $('input', add);
      add.addEventListener('submit', (e) => {
        e.preventDefault();
        const title = input.value.trim();
        if (!title) { input.focus(); return; }
        // the first open step belongs to today; the ones behind it wait their turn
        const waiting = ctx.life().tasks.some((t) => t.goalId === g.id && !t.doneAt);
        life.addTask({ title, goalId: g.id, date: waiting ? null : S.today });
        refocus = true; ctx.haptic('tick'); life.commit();
      });
      if (refocus) { refocus = false; input.focus({ preventScroll: true }); }
    }

    /* ================= the year ================= */

    const thisYear = (S) => Number(S.today.slice(0, 4));
    const shown = (S) => (yr === null || yr > thisYear(S) ? thisYear(S) : yr);
    const early = (S) => S.today.slice(5) <= '01-14';

    function yearScene(S) {
      const y = E().year(S, shown(S));
      return { year: y.year, today: y.today, months: y.months.map((m) => ({ m: m.m, days: m.days, won: m.won })), marks: ctx.week ? ctx.week.flags(S) : [] };
    }

    function yearHTML(S) {
      const Y = shown(S), now = thisYear(S), y = E().year(S, Y), v = S.life.vision;
      const before = E().year(S, Y - 1), hasBefore = before.months.some((m) => m.logged);
      const set = !life.activeGoals(S.life).length && (!v.statement || early(S));
      const started = y.months.some((m) => m.logged), dec = Y === now && S.today.slice(5) >= '12-17';
      const figs = [
        [y.sessions, 'Workouts'],
        [y.protein, 'Days with protein in'],
        [y.tasks, 'Tasks done'],
        [y.focus, 'Hours of focus'],
      ].filter((f) => f[0]);
      const sentence = v.statement
        ? '<button class="pg-vision" id="pgVision"><i>Who you are becoming</i><b>' + esc(v.statement) + '</b></button>' : '';
      const setup = (t, sub) => '<section class="pg-setup"><div><b>' + t + '</b><p>' + sub + '</p></div><button class="btn btn-primary" id="pgSetup">Set up your year</button></section>';
      const left = E().diffDays(S.today, (now + 1) + '-01-01');
      return '<div class="pg pg-year"><div class="pg-yearnav"><button class="pg-nav" data-y="-1" aria-label="' + (Y - 1) + '"' + (hasBefore ? '' : ' disabled') + '>' + I.left + '</button><h2>' + Y + '</h2>' +
          '<button class="pg-nav" data-y="1" aria-label="' + (Y + 1) + '"' + (Y < now ? '' : ' disabled') + '>' + I.right + '</button>' +
          (started ? '<button class="pg-play" id="pgPlay">' + I.play + 'Play the year</button>' : '') + '</div>' +
        (started && !y.days ? '<p class="pg-lead">Day one. Every good day from here raises a peak.</p>' : started ? '<p class="pg-fig"><b>' + num(y.won) + '</b><small>good ' + (y.won === 1 ? 'day' : 'days') + ' of ' + num(y.days) + '</small></p>'
          : '<p class="pg-lead">Nothing is drawn yet. Every day you do something for yourself raises a peak here.</p>') +
        (y.best && y.months.filter((m) => m.logged).length > 1 ? '<button class="pg-best" data-m="' + y.best.m + '"><span>Best month <b>' + MONTHS[y.best.m] + '</b>, ' + plural(y.best.won, 'good day') + '</span>' + I.right + '</button>' : '') +
        (dec ? setup((now + 1) + (left === 1 ? ' starts tomorrow' : ' starts in ' + left + ' days'), 'Who you are becoming, what to reach, the first step.')
          : set && Y === now ? setup('Give the year a direction', 'Who you are becoming, what to reach, the first step.') : '') +
        (Y === now && early(S) && hasBefore ? '<button class="pg-before" data-y="-1"><span><b>' + (Y - 1) + ' stays with you</b><i>' + plural(before.won, 'good day') + (before.sessions ? ', ' + plural(before.sessions, 'workout') : '') + '</i></span>' + I.right + '</button>' : '') +
        sentence +
        (figs.length ? '<dl class="pg-figs">' + figs.map((f) => '<div><dt>' + f[1] + '</dt><dd>' + num(f[0]) + '</dd></div>').join('') + '</dl>' : '') +
        (ctx.versus && Y === now ? ctx.versus.lineHTML('all') : '') +
        (ctx.week ? ctx.week.listHTML(S, Y) : '') +
        (y.goals.length ? '<h3 class="pg-h">Reached</h3><div class="pg-list">' + y.goals.map((g) => '<button class="pg-row is-reached" data-goal="' + esc(g.id) + '"><span class="pg-ico">' + I.check + '</span><span class="pg-row-t"><b>' + esc(g.title) + '</b><i>' + esc(day(ctx.dateKey(new Date(g.doneAt)))) + '</i></span>' + I.right + '</button>').join('') + '</div>' : '') +
        (y.areas.length > 1 ? '<h3 class="pg-h">Each part of life</h3><div class="pg-areas">' + y.areas.map((a) => '<div class="pg-area"><span>' + esc(a.name) + '</span><span class="pg-bar"><span style="width:' + Math.round(a.value * 100) + '%"></span></span><b>' + Math.round(a.value * 100) + '%</b></div>').join('') + '</div>' : '') +
        '<button class="pg-quiet" id="pgMore">Reminder, weekly recap and how it works</button></div>';
    }

    function wireYear(root, S, cb) {
      cb = cb || {};
      const on = (sel, fn) => $$(sel, root).forEach((b) => b.addEventListener('click', () => fn(b)));
      on('[data-y]', (b) => { yr = shown(S) + Number(b.dataset.y); ctx.haptic('tap'); ctx.render(); });
      on('#pgPlay', () => { ctx.haptic('tap'); if (cb.play) cb.play(); });
      on('[data-m]', (b) => { ctx.haptic('tap'); if (cb.goMonth) cb.goMonth(shown(S), Number(b.dataset.m)); });
      if (ctx.week) ctx.week.wireList(root, (key) => cb.goDay && cb.goDay(key));
      if (ctx.versus) ctx.versus.wire(root);
      on('#pgSetup', () => ctx.flows && ctx.flows.openStart());
      on('#pgVision', () => life.readVision());
      on('#pgMore', () => life.openMore());
      on('[data-goal]', (b) => life.openGoalSheet(b.dataset.goal));
    }

    // a goal tapped on another tab opens as itself
    function look(id) { cur = id; }
    return { goalsHTML, wireGoals, goalsScene, pick, look, yearHTML, wireYear, yearScene };
  }
  window.BelaPlannerGoals = { create };
})();
