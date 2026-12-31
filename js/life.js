/* B.E.L.A — Ascent: the page that ties the app together.
   Vision → goals → tasks → today's moves → the trail. This file only draws and
   edits; every figure on it comes from js/life-engine.js, which reads it off
   the logs, so an undo or an edited workout can never leave this page wrong.
   The map is js/ascent-view.js; the ceremonies (starting a climb, closing a
   day, the weekly review, the season's end) are js/life-flows.js. */
(function () {
  'use strict';

  const DAY = 86400000;
  const MAX_ACTIVE = 3;      // more than three goals at once is a wish list
  const HOLD_MS = 650;

  const I = {
    check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12.4l4.1 4.1L18.2 8"/></svg>',
    right: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 6l6 6-6 6"/></svg>',
    more: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.5 12h.01M12 12h.01M18.5 12h.01" stroke-width="3"/></svg>',
    plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5.5v13M5.5 12h13"/></svg>',
    x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg>',
    edit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19l.9-3.8L16.4 4.7l2.9 2.9L8.8 18.1Z"/></svg>',
    clock: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12.5" r="7.5"/><path d="M12 8.5v4l2.6 1.8"/></svg>',
    eye: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 18l6.2-10 4 6 2.3-3.4L21 18Z"/></svg>',
    review: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5.5h14v13H5zM5 9.5h14M9 3.5v3M15 3.5v3"/></svg>',
    flag: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 20.5v-16h11l-2.6 3.8 2.6 3.8h-11"/></svg>',
    help: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M9.7 9.8a2.4 2.4 0 1 1 3.3 2.2c-.7.3-1 .7-1 1.5M12 16.4h.01"/></svg>',
  };

  /* The metrics in the words a person would use. `num` = has a target figure. */
  const METRICS = [
    { id: 'workouts', name: 'Train N times', sub: 'Counted from your saved workouts', area: 'body', num: true, unit: 'sessions', ask: 'How many sessions' },
    { id: 'protein', name: 'Hit protein N days', sub: 'Counted from your food log', area: 'fuel', num: true, unit: 'days', ask: 'How many days' },
    { id: 'habit', name: 'Keep a habit N days', sub: 'Counted from your habits', area: 'mind', num: true, unit: 'days', ask: 'How many days' },
    { id: 'weight', name: 'Reach a bodyweight', sub: 'Read from your weigh-ins', area: 'body', num: true, ask: 'Goal weight' },
    { id: 'e1rm', name: 'Reach a lift', sub: 'Estimated one-rep max, from your sets', area: 'body', num: true, ask: 'Goal lift' },
    { id: 'number', name: 'Count something myself', sub: 'Pages, euros, kilometres', area: 'mind', num: true, ask: 'Goal' },
    { id: 'focus', name: 'Put in N hours', sub: 'Counted from your focus sessions', area: 'work', num: true, unit: 'h', ask: 'How many hours' },
    { id: 'tasks', name: 'Tick off tasks', sub: 'Done when its tasks are done', area: 'work', num: false },
    { id: 'done', name: 'Just get it done', sub: 'One thing, yes or no', area: 'work', num: false },
  ];
  const metricOf = (id) => METRICS.find((m) => m.id === id) || METRICS[METRICS.length - 1];

  // chip → the words that go into "If …, then I will …"
  const OBSTACLE = {
    'No time': ['I have no time', 'do the ten-minute version'],
    'Too tired': ['I am too tired', 'start with five minutes and decide then'],
    'I forget': ['I forget', 'do it right after breakfast the next day'],
    'Work runs late': ['work runs late', 'do the short version at home'],
    'Travelling': ['I am travelling', 'do a home workout in the room'],
    'I lose interest': ['I lose interest', 'do the smallest step and stop there'],
  };
  const OBSTACLES = Object.keys(OBSTACLE);
  const PLANS = Object.values(OBSTACLE).map((o) => o[1]);
  // English and Lithuanian: a goal phrased as not doing something is hard to
  // act on, so the editor offers the other phrasing. It never insists.
  const AVOIDING = /(^|\s)(stop|don'?t|no|not|never|quit|less|avoid|nebe\S*|ne|mesti|mažiau)(\s|$)/i;

  function create(ctx) {
    const { $, $$, esc } = ctx;
    const eng = () => ctx.engine || window.BelaLifeEngine;
    const flows = () => ctx.flows || null;

    /* ---- small helpers ---- */
    const num = (n) => ctx.fmtNum(Math.round(n * 100) / 100);
    const at = (key) => new Date(key + 'T12:00:00');
    const day = (key, opt) => at(key).toLocaleDateString('en-GB', opt || { day: 'numeric', month: 'short' });
    const cap = (s) => s ? s[0].toUpperCase() + s.slice(1) : s;
    const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');
    const parseNum = (s) => { const n = parseFloat(String(s).replace(',', '.')); return Number.isFinite(n) ? n : null; };
    const areaName = (id) => (eng().AREAS.find((a) => a.id === id) || {}).name || '';

    /* One render asks for the same day several times over; the snapshot's day()
       walks the whole document, so keep what it said for the length of a tick. */
    let memo = null, memoOf = null;
    function snap() {
      const S = ctx.snapshot();
      if (memo && memoOf === S) return memo;     // a save in between makes a new one
      memoOf = S;
      const seen = new Map(), raw = S.day;
      memo = Object.assign({}, S, { day: (k) => { if (!seen.has(k)) seen.set(k, raw.call(S, k)); return seen.get(k); } });
      queueMicrotask(() => { memo = null; });
      return memo;
    }
    const commit = () => { memo = null; ctx.save(); ctx.render(); };
    const activeGoals = (life) => life.goals.filter((g) => !g.archived && !g.doneAt);
    const laterGoals = (life) => life.goals.filter((g) => g.archived && !g.doneAt);
    const reachedGoals = (life) => life.goals.filter((g) => g.doneAt);

    function dueWord(key, today) {
      const d = eng().diffDays(today, key);
      if (d === 0) return 'Today';
      if (d === 1) return 'Tomorrow';
      if (d === -1) return 'From yesterday';
      if (d < 0) return 'From ' + day(key);
      return d < 7 ? day(key, { weekday: 'long' }) : day(key);
    }

    /* ---------------- the map ----------------
       One canvas for the life of the app. The page is rebuilt on every action,
       and a new canvas each time would flash and lose where it was, so the
       host element is kept and moved into each new page. */
    let mapHost = null, map = null, mapView = 'week', mapDays = [], lastCamps = null;

    function mapData(S) {
      const life = S.life, sea = eng().season(life, S.today);
      if (!sea) {
        // no climb yet: the same mountain, unwalked
        return { seed: 2027, weeks: 12, days: Array.from({ length: 84 }, (_, i) => ({ i, key: '', state: 'future', value: null, won: false, week: Math.floor(i / 7) + 1 })),
          camps: Array.from({ length: 12 }, (_, i) => ({ week: i + 1, won: 0, need: eng().CAMP_NEED, reached: false, state: 'future' })), today: -1, view: 'full' };
      }
      const t = eng().trail(S);
      return { seed: sea.seed, weeks: sea.weeks, days: t.days, camps: t.camps, today: t.days.findIndex((d) => d.state === 'today'), view: sea.state === 'active' ? mapView : 'full' };
    }

    function placeMap(slot, S) {
      if (!slot) return;
      const data = mapData(S);
      mapDays = data.days;
      if (!mapHost) { mapHost = document.createElement('div'); mapHost.className = 'asc-map-host'; }
      slot.appendChild(mapHost);
      if (!window.BelaAscent) return;
      // the view lets go of its canvas once it has been off the page a while
      if (map && !mapHost.querySelector('canvas')) map = null;
      try {
        if (map) map.update(data);
        else map = window.BelaAscent.mount(mapHost, data, { interactive: true, onDay: (i) => { const d = mapDays[i]; if (d && d.key) { ctx.haptic('tap'); openDay(d.key); } } });
      } catch (err) { console.warn('Ascent map', err); }
      // a camp reached while he is looking at the page gets its moment, once
      const got = data.camps.filter((c) => c.reached).map((c) => c.week).join();
      const seed = data.seed;
      if (map && lastCamps && lastCamps.seed === seed && got.length > lastCamps.got.length) {
        const i = data.camps.findIndex((c) => c.reached && !lastCamps.got.split(',').includes(String(c.week)));
        if (i >= 0 && map.celebrate) { map.celebrate(data.camps[i].week * 7 - 1); ctx.haptic('done'); }
      }
      lastCamps = { seed, got };
    }

    /* ---------------- moves ---------------- */

    function goalOf(life, id) { return id ? life.goals.find((g) => g.id === id) : null; }

    function moveServes(life, m) {
      const g = goalOf(life, m.goalId);
      return g ? '<span class="asc-serves">' + esc(g.title) + '</span>' : '';
    }

    const MOVE_ACT = { train: 'Start workout', protein: 'Log food', habit: 'Mark it done', task: 'Tick it off', reflect: 'Close the day' };

    function doMove(m, el) {
      if (m.kind === 'task') return tickTask(m.ref || m.id.replace(/^task[:-]/, ''));
      if (m.kind === 'reflect') return closeDay();
      if (m.kind === 'rest') return ctx.go('coach');
      if (m.kind === 'train' && m.done) return ctx.go('workout', m.ref);
      if (m.kind === 'habit') { ctx.haptic('tick'); if (el) el.classList.add('is-ticking'); }
      return ctx.go(m.kind, m.ref);
    }

    /* Focus sessions live in js/life-focus.js; without it the buttons are not drawn. */
    const canFocus = () => !!(ctx.focus && ctx.focus.open);
    function focusOn(o) { if (canFocus()) { ctx.haptic('tap'); if (ctx.closeSheetNow) ctx.closeSheetNow(); ctx.focus.open(o); } }
    function focusOf(life, m) {
      if (!m || !canFocus()) return null;
      const g = goalOf(life, m.goalId);
      if (m.kind === 'task') return { taskId: m.ref || null, goalId: m.goalId || null };
      return g && g.area === 'work' && m.kind === 'habit' ? { taskId: null, goalId: g.id } : null;
    }
    const counts = (S, key, moves) => {
      const it = eng().score(S, key).items;
      return it && it.total != null ? it : { done: moves.filter((m) => m.done).length, total: moves.length };
    };

    function closeDay() {
      const f = flows();
      if (f && f.openReflect) f.openReflect(ctx.snapshot().today);
    }

    function nextHTML(S, next, moves) {
      const life = S.life;
      const n = counts(S, S.today, moves.filter((m) => m.kind !== 'reflect'));
      if (!next || next.kind === 'reflect') {
        return '<section class="asc-next is-clear" id="ascNext"><h3>' + (n.total ? 'Everything is in' : 'Nothing planned today') + '</h3>' +
          '<p>' + (n.total ? n.done + ' of ' + n.total + ' done. Close the day when you are ready.' : 'Add a task below, or take the day as it comes.') + '</p></section>';
      }
      const missed = !!next.missed, f = focusOf(life, next);
      return '<section class="asc-next" id="ascNext">' +
        '<span class="micro">' + (missed ? 'Pick up from here' : 'Next step') + '</span>' +
        '<h3>' + esc(next.title) + '</h3>' +
        (subOf(next) ? '<p>' + esc(subOf(next)) + '</p>' : '') +
        moveServes(life, next) +
        // only the if-then he wrote for the goal this very step serves
        (next.plan ? '<blockquote class="asc-ifthen">' + esc(String(next.plan).replace(/\.?$/, ".")) + '</blockquote>' : '') +
        '<div class="asc-next-acts"><button class="btn btn-primary" id="ascNextGo">' + (next.kind === 'habit' && / of /.test(next.sub || '') ? 'Log it' : MOVE_ACT[next.kind] || 'Open') + '</button>' +
        (f ? '<button class="btn btn-quiet" id="ascNextFocus">' + I.clock + 'Focus</button>' : '') + '</div>' +
        (missed && next.kind === 'train' ? '<button class="asc-link" id="ascSmaller">Or ten minutes at home. It counts too</button>'
          : missed && next.small ? '<p class="asc-small">' + esc(next.small) + '</p>' : '') +
        '</section>';
    }
    // on a list called "today", a line saying "planned for today" says nothing
    const subOf = (m) => !m.sub || /^(planned for today|key task|done|today)$/i.test(m.sub) ? '' : m.sub;
    // "78.3 of 75 kg" reads backwards on the way down: a scale says where it stands
    const goalText = (g, p) => (g.metric === 'weight' && !p.reached && !g.doneAt ? String(p.text || '').replace(/^(\S+) of \S+ (.+)$/, '$1 $2 now') : p.text || '');
    const lowFirst = (s) => (s && !/^I\b/.test(s) && s[1] === (s[1] || '').toLowerCase()) ? s[0].toLowerCase() + s.slice(1) : s;

    function moveRow(life, m) {
      return '<button class="asc-row asc-move' + (m.done ? ' is-done' : '') + '" data-move="' + esc(m.id) + '">' +
        '<span class="asc-tick">' + (m.done ? I.check : '') + '</span>' +
        '<span class="asc-row-main"><b>' + esc(m.title) + '</b>' + (subOf(m) ? '<i>' + esc(subOf(m)) + '</i>' : '') + moveServes(life, m) + '</span>' +
        (m.done || m.kind === 'task' || m.kind === 'habit' ? '' : '<span class="asc-go">' + I.right + '</span>') + '</button>';
    }

    /* Closing the day is held, not tapped: it is the one deliberate act of the
       day, and a thumb scrolling past must not do it. */
    function holdHTML(S) {
      const r = S.life.reflections[S.today];
      if (r) {
        return '<button class="asc-closed" id="ascClosed"><span class="asc-tick is-on">' + I.check + '</span><span class="asc-row-main"><b>Day closed</b>' +
          (r.line ? '<i>' + esc(r.line) + '</i>' : '') + '</span><span class="asc-go">' + I.right + '</span></button>';
      }
      return '<button class="asc-hold" id="ascHold" aria-label="Close the day"><span class="asc-hold-fill"></span><span class="asc-hold-t">Hold to close the day</span></button>';
    }

    function wireHold(btn) {
      if (!btn) return;
      let t = null, fired = false;
      const label = $('.asc-hold-t', btn);
      const start = (e) => {
        if (ctx.reducedMotion() || (e.button && e.button !== 0)) return;
        fired = false;
        btn.classList.add('is-holding');
        ctx.haptic('tap');
        t = setTimeout(() => { t = null; fired = true; btn.classList.add('is-full'); ctx.haptic('done'); closeDay(); setTimeout(() => btn.classList.remove('is-holding', 'is-full'), 400); }, HOLD_MS);
      };
      const stop = () => { if (!t) return; clearTimeout(t); t = null; btn.classList.remove('is-holding'); };
      btn.addEventListener('pointerdown', start);
      ['pointerup', 'pointercancel', 'pointerleave'].forEach((n) => btn.addEventListener(n, stop));
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
      btn.addEventListener('click', (e) => {
        if (fired) { fired = false; return; }
        // keyboards, switch access and reduced motion get the plain press
        if (e.detail === 0 || ctx.reducedMotion()) { closeDay(); return; }
        label.textContent = 'Keep holding';
        setTimeout(() => { if (label.isConnected) label.textContent = 'Hold to close the day'; }, 1400);
      });
    }

    /* ---------------- goals ---------------- */

    function goalRow(S, g) {
      const p = eng().goal(S, g);
      const sea = eng().season(S.life, S.today);
      // once the climb is over the page has said so; three goals need not repeat it
      const showPace = p.pace && p.pace !== 'none' && p.paceText && !(sea && sea.state === 'over' && !p.reached);
      const pct = Math.max(0, Math.min(1, p.pct || 0));
      return '<button class="asc-row asc-goal' + (p.reached || g.doneAt ? ' is-reached' : '') + '" data-goal="' + esc(g.id) + '">' +
        '<span class="asc-row-main"><b>' + esc(g.title) + '</b>' +
        '<span class="asc-bar"><span style="width:' + Math.round(pct * 100) + '%"></span></span>' +
        '<i>' + esc(goalText(g, p)) + (showPace ? '<em>' + esc(p.paceText) + '</em>' : '') + '</i></span></button>';
    }

    function goalsHTML(S) {
      const life = S.life, act = activeGoals(life), later = laterGoals(life), done = reachedGoals(life);
      return '<section class="asc-sec" id="ascGoals"><div class="asc-sec-head"><h3 class="section-title">Goals</h3>' +
        '<button class="asc-add" id="ascAddGoal">' + I.plus + 'Add</button></div>' +
        (act.length ? '<div class="asc-list">' + act.map((g) => goalRow(S, g)).join('') + '</div>'
          : '<p class="asc-quiet">One or two goals are enough. Most of them can count themselves from what you already log.</p>') +
        fold('later', 'Later', later.length, () => '<div class="asc-list is-dim">' + later.map((g) => goalRow(S, g)).join('') + '</div>') +
        fold('reached', 'Reached', done.length, () => '<div class="asc-list">' + done.map((g) => goalRow(S, g)).join('') + '</div>') +
        '</section>';
    }

    /* Folded lists remember being open, because the page redraws on each tick. */
    const open = new Set();
    function fold(key, name, n, html) {
      if (!n) return '';
      const on = open.has(key);
      return '<button class="asc-fold' + (on ? ' is-open' : '') + '" data-fold="' + key + '" aria-expanded="' + on + '">' + name + '<span>' + n + '</span>' + I.right + '</button>' + (on ? html() : '');
    }

    /* ---------------- tasks ---------------- */

    const draft = { title: '', date: 'today', goalId: null };
    let refocus = null;

    function resetDraft() { draft.title = ''; draft.date = 'today'; draft.goalId = null; }

    function taskSets(S) {
      const start = at(S.today); start.setHours(0, 0, 0, 0);
      const doneToday = (t) => t.doneAt && t.doneAt >= start.getTime();
      const now = [], later = [];
      S.life.tasks.forEach((t) => {
        if (t.doneAt) { if (doneToday(t)) now.push(t); } else if (t.date && t.date <= S.today) now.push(t); else later.push(t);
      });
      now.sort((a, b) => (!!a.doneAt - !!b.doneAt) || (!!b.key - !!a.key) || a.createdAt - b.createdAt);
      later.sort((a, b) => (a.date || '9').localeCompare(b.date || '9') || a.createdAt - b.createdAt);
      return { now, later };
    }

    function taskRow(S, t, bare) {
      const move = bare === 'move', g = bare ? null : goalOf(S.life, t.goalId);
      const bits = [];
      if (!t.doneAt && t.date && t.date !== S.today) bits.push(dueWord(t.date, S.today));
      if (g) bits.push(g.title);
      return '<div class="asc-row asc-task' + (t.doneAt ? ' is-done' : '') + (t.key ? ' is-key' : '') + '" data-task="' + esc(t.id) + '">' +
        '<button class="asc-tick" data-tick aria-pressed="' + !!t.doneAt + '" aria-label="' + esc((t.doneAt ? 'Not done: ' : 'Done: ') + t.title) + '">' + (t.doneAt ? I.check : '') + '</button>' +
        '<button class="asc-row-main" data-open><b>' + esc(t.title) + '</b>' + (bits.length ? '<i>' + esc(bits.join(' · ')) + '</i>' : '') + (move ? moveServes(S.life, t) : '') + '</button>' +
        (!t.doneAt && canFocus() ? '<button class="asc-focus" data-focus aria-label="' + esc('Focus on ' + t.title) + '">Focus</button>'
          // deleting an open task lives in its sheet; a finished one can be cleared from here
          : bare ? '' : '<button class="asc-x" data-del aria-label="' + esc('Delete ' + t.title) + '">' + I.x + '</button>') + '</div>';
    }

    /* `where` keeps the Ascent page's box and the Today tab's apart. */
    function addHTML(S, where) {
      const goals = activeGoals(S.life);
      const chip = (kind, v, label, on) => '<button type="button" class="asc-chip' + (on ? ' is-on' : '') + '" data-' + kind + '="' + esc(v) + '" aria-pressed="' + on + '">' + esc(label) + '</button>';
      const tom = eng().addDays(S.today, 1);
      const custom = draft.date && draft.date !== 'today' && draft.date !== tom;
      return '<form class="asc-newtask' + (draft.title ? ' is-open' : '') + '" data-where="' + where + '" autocomplete="off">' +
        '<div class="asc-newline"><span class="asc-tick is-ghost">' + I.plus + '</span>' +
        '<input class="asc-in" type="text" maxlength="120" enterkeyhint="done" placeholder="Add a task" aria-label="Add a task" value="' + esc(draft.title) + '">' +
        '<button class="asc-addgo" type="submit">Add</button></div>' +
        '<div class="asc-chips">' +
        chip('date', 'today', 'Today', draft.date === 'today') + chip('date', tom, 'Tomorrow', draft.date === tom) +
        '<label class="asc-chip asc-datechip' + (custom ? ' is-on' : '') + '">' + (custom ? esc(day(draft.date)) : 'Date') + '<input type="date" min="' + S.today + '" aria-label="Pick a date"' + (custom ? ' value="' + draft.date + '"' : '') + '></label>' +
        chip('date', '', 'Some day', !draft.date) + '</div>' +
        (goals.length ? '<div class="asc-chips"><span class="asc-chips-l">For</span>' + goals.map((g) => chip('for', g.id, g.title, draft.goalId === g.id)).join('') + '</div>' : '') + '</form>';
    }

    function wireAdd(form) {
      if (!form) return;
      const input = $('.asc-in', form), where = form.dataset.where;
      const paint = () => form.classList.toggle('is-open', !!input.value || form.contains(document.activeElement));
      input.addEventListener('input', () => { draft.title = input.value; paint(); });
      input.addEventListener('focus', paint);
      form.addEventListener('focusout', () => setTimeout(() => { if (form.isConnected && !input.value) paint(); }, 180));
      // chips must not take the focus, or the keyboard drops with every tap
      form.addEventListener('pointerdown', (e) => { if (e.target.closest('button.asc-chip')) e.preventDefault(); });
      form.addEventListener('click', (e) => {
        const c = e.target.closest('button.asc-chip');
        if (!c) return;
        ctx.haptic('tap');
        if ('date' in c.dataset) draft.date = c.dataset.date || null;
        else draft.goalId = draft.goalId === c.dataset.for ? null : c.dataset.for;
        syncChips(form);
      });
      const di = $('input[type=date]', form);
      di.addEventListener('change', () => { if (di.value) { draft.date = di.value; syncChips(form); } });
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const title = input.value.trim();
        if (!title) { input.focus(); return; }
        const S = ctx.snapshot();
        addTask({ title, goalId: draft.goalId, date: draft.date === 'today' ? S.today : draft.date });
        if (!draft.date || (draft.date !== 'today' && draft.date > S.today)) open.add('tasks');
        resetDraft();
        refocus = where;              // the next one is usually right behind
        ctx.haptic('tick');
        commit();
      });
      if (refocus === where) { refocus = null; input.focus({ preventScroll: true }); paint(); }
    }
    function syncChips(form) {
      const S = ctx.snapshot(), tom = eng().addDays(S.today, 1);
      $$('button.asc-chip', form).forEach((c) => {
        const on = 'date' in c.dataset ? (c.dataset.date || null) === draft.date : c.dataset.for === draft.goalId;
        c.classList.toggle('is-on', on); c.setAttribute('aria-pressed', on);
      });
      const dl = $('.asc-datechip', form), custom = draft.date && draft.date !== 'today' && draft.date !== tom;
      dl.classList.toggle('is-on', !!custom);
      dl.firstChild.textContent = custom ? day(draft.date) : 'Date';
    }

    function addTask(t) {
      ctx.life().tasks.push(Object.assign({ id: ctx.uid(), goalId: null, date: null, key: false, doneAt: null, createdAt: Date.now() }, t));
    }
    function tickTask(id) {
      const t = ctx.life().tasks.find((x) => x.id === id);
      if (!t) return;
      t.doneAt = t.doneAt ? null : Date.now();
      ctx.haptic(t.doneAt ? 'done' : 'tap');
      justTicked = t.doneAt ? id : null;
      commit();
      justTicked = null;
    }
    let justTicked = null;
    function deleteTask(id) {
      ctx.undoable('Task deleted', () => { const l = ctx.life(); l.tasks = l.tasks.filter((x) => x.id !== id); memo = null; });
    }

    function tasksHTML(S, above) {
      const { now, later } = taskSets(S);
      return '<section class="asc-sec" id="ascTasks"><div class="asc-sec-head"><h3 class="section-title">Tasks</h3></div><div class="asc-list">' +
        now.filter((t) => !(above && above.has(t.id))).map((t) => taskRow(S, t)).join('') + addHTML(S, 'page') + '</div>' +
        fold('tasks', 'For later', later.length, () => '<div class="asc-list">' + later.map((t) => taskRow(S, t)).join('') + '</div>') + '</section>';
    }

    function wireFocus(row) {
      const b = $('[data-focus]', row), t = b && ctx.life().tasks.find((x) => x.id === row.dataset.task);
      if (t) b.addEventListener('click', () => focusOn({ taskId: t.id, goalId: t.goalId || null }));
    }
    function wireTasks(root) {
      $$('.asc-task', root).forEach((row) => {
        const id = row.dataset.task;
        if (id === justTicked) row.classList.add('just-ticked');
        $('[data-tick]', row).addEventListener('click', () => tickTask(id));
        $('[data-open]', row).addEventListener('click', () => openTask(id));
        const del = $('[data-del]', row);
        if (del) del.addEventListener('click', () => deleteTask(id));
        wireFocus(row);
      });
      $$('.asc-newtask', root).forEach(wireAdd);
    }

    /* ---------------- the quiet end of the page ---------------- */

    function platesHTML(S) {
      const list = (eng().plates ? eng().plates(S) : []).filter((p) => p.reached);
      if (!list.length) return '';
      return '<section class="asc-sec"><div class="asc-sec-head"><h3 class="section-title">Camps reached</h3></div><div class="asc-plates">' +
        list.map((p) => '<div class="asc-plate"><span class="asc-plate-n">' + p.week + '</span><b>' + esc(p.fact || '') + '</b><i>' + esc(day(p.from)) + ' – ' + esc(day(p.to)) + '</i></div>').join('') + '</div></section>';
    }

    function areasHTML(S) {
      const from = eng().addDays(S.today, -13);
      const list = (eng().areas ? eng().areas(S, from, S.today) : []).filter((a) => a.value != null);
      if (list.length < 2) return '';
      return '<section class="asc-sec asc-areas"><span class="micro">Balance, last two weeks</span><div>' +
        list.map((a) => '<div class="asc-area"><span>' + esc(a.name) + '</span><span class="asc-bar"><span style="width:' + Math.round(a.value * 100) + '%"></span></span><b>' + Math.round(a.value * 100) + '%</b></div>').join('') + '</div></section>';
    }

    function pastHTML(S) {
      const list = (S.life.past || []).slice().reverse();
      if (!list.length) return '';
      return '<section class="asc-sec"><div class="asc-sec-head"><h3 class="section-title">Past climbs</h3></div><div class="asc-list">' + list.map((p) => {
        const n = p.scores ? p.scores.length : p.weeks * 7;
        // the whole season as one line of ticks: tall = a full day
        const bars = (p.scores || []).map((v, i) => { const h = 2 + (v || 0) * 18; return '<rect x="' + (i * 3) + '" y="' + (20 - h).toFixed(1) + '" width="1.6" height="' + h.toFixed(1) + '"/>'; }).join('');
        return '<div class="asc-row asc-past"><span class="asc-row-main"><b>' + esc(p.name) + '</b><i>' + esc(day(p.start)) + ' – ' + esc(day(p.end, { day: 'numeric', month: 'short', year: 'numeric' })) + '</i>' +
          (bars ? '<svg class="asc-spark" viewBox="0 0 ' + (n * 3) + ' 20" preserveAspectRatio="none" aria-hidden="true">' + bars + '</svg>' : '') +
          '<i>' + plural(p.won, 'good day') + ' of ' + n + (p.goalsReached ? ' · ' + plural(p.goalsReached, 'goal') + ' reached' : '') + '</i></span></div>';
      }).join('') + '</div></section>';
    }

    /* ---------------- the page ---------------- */

    function emptyHTML(S) {
      const hasPast = (S.life.past || []).length;
      return '<div class="asc-page asc-empty"><div class="page-head"><div><h2>Ascent</h2></div></div>' +
        '<div class="asc-map is-before" id="ascMap"></div>' +
        '<div class="asc-pitch"><h3>' + (hasPast ? 'The next climb is yours to name' : 'Pick a summit. Walk a step a day') + '</h3>' +
        '<p>Decide who you want to become, set a goal or two, and let the training, food and habits you already log draw the way up. A missed day stays behind you. The trail goes on.</p>' +
        '<button class="btn btn-primary" id="ascStart">Start a climb</button>' +
        '<button class="asc-link asc-how-link" id="ascHow">How it works</button></div>' +
        (activeGoals(S.life).length ? goalsHTML(S) : '') + (S.life.tasks.length ? tasksHTML(S) : '') + pastHTML(S) + '</div>';
    }

    // what the camp still asks for, or, when the week is too short for it, what it already holds
    function campLine(camp, trail) {
      if (camp.reached) return 'Camp reached';
      const need = camp.need - camp.won, days = trail.days.filter((d) => d.week === camp.week && !d.won && d.state !== 'past').length;
      return need <= days ? 'Camp ' + camp.week + ' in ' + plural(need, 'good day') : camp.won ? plural(camp.won, 'good day') + ' this week' : plural(days, 'day') + ' left this week';
    }

    function render(root) {
      const S = snap(), life = S.life, sea = eng().season(life, S.today);
      const start = () => { const f = flows(); if (f) f.openStart(); };
      if (!sea) {
        root.innerHTML = emptyHTML(S);
        placeMap($('#ascMap', root), S);
        $('#ascStart', root).addEventListener('click', start);
        $('#ascHow', root).addEventListener('click', openHow);
        wireLists(root);
        return;
      }
      const trail = eng().trail(S);
      const moves = eng().moves(S, S.today);
      const live = sea.state === 'active', closed = live && !!life.reflections[S.today];
      // a closed day is closed: what is left is listed, not asked for
      const next = closed ? null : eng().nextMove(S);
      let card = flows() && flows().dueCard ? flows().dueCard() : null;
      // closing the day has its own button here
      if (card && (card.kind === 'reflect' || />Close the day</.test(card.html))) card = null;
      // ordinary tasks have their own list further down; only key ones are the day's moves here too
      const rest = moves.filter((m) => m.kind !== 'reflect' && !(next && m.id === next.id) && (m.kind !== 'task' || m.key));
      const n = counts(S, S.today, moves.filter((m) => m.kind !== 'reflect'));
      // undone first, so what is left is what is read; never more than five
      const shown = rest.slice().sort((a, b) => a.done - b.done).slice(0, 5);
      const line = sea.state === 'before' ? (sea.daysUntil === 1 ? 'Starts tomorrow' : 'Starts in ' + sea.daysUntil + ' days') : live ? 'Day ' + sea.day + ' of ' + sea.total : 'Finished ' + day(sea.end);
      const walked = trail.days.filter((d) => d.state === 'past' && d.value != null).length + (trail.days.some((d) => d.state === 'today' && d.won) ? 1 : 0);
      const camp = trail.camps.find((c) => c.week === sea.week);
      const foot = !live ? '' : mapView === 'week'
        ? '<span><b>Week ' + sea.week + '</b> of ' + sea.weeks + '</span><span>' + (camp ? campLine(camp, trail) : '') + '</span>'
        : '<span><b>' + plural(trail.won, 'good day') + '</b> of ' + walked + '</span><span>' + num(trail.metres) + ' m of ' + num(trail.summit) + ' m</span>';

      root.innerHTML = '<div class="asc-page">' +
        '<div class="page-head"><div><h2>Ascent</h2><p class="subtitle">' + esc(sea.name) + ' · ' + line + '</p></div>' +
        '<button class="icon-btn" id="ascMore" aria-label="More">' + I.more + '</button></div>' +
        (ctx.focus && ctx.focus.stripHTML ? ctx.focus.stripHTML() : '') +
        '<button class="asc-vision' + (life.vision.statement ? '' : ' is-blank') + '" id="ascVision">' + '<span>' + esc(life.vision.statement || 'Write down who you are becoming') + '</span>' + I.right + '</button>' +
        '<div class="asc-mapwrap"><div class="asc-map" id="ascMap"></div>' +
        (foot ? '<div class="asc-mapfoot"><div>' + foot + '</div>' + (live ? '<div class="seg asc-seg" id="ascView"><button data-v="week" class="' + (mapView === 'week' ? 'is-on' : '') + '">Week</button><button data-v="full" class="' + (mapView === 'full' ? 'is-on' : '') + '">Mountain</button></div>' : '') + '</div>' : '') + '</div>' +
        (card ? '<div class="asc-due" id="ascDue">' + card.html + '</div>' : '') +
        (sea.state === 'over' ? (card ? '' : '<section class="asc-next"><span class="micro">The top</span><h3>This climb is complete</h3><p>' + plural(trail.won, 'good day') + ' of ' + sea.total + '. Look back before you pick the next one.</p><button class="btn btn-primary" id="ascOver">See the summit</button></section>')
          : (closed ? holdHTML(S) : nextHTML(S, next, moves)) +
            (shown.length ? '<section class="asc-sec asc-moves" id="ascMoves"><div class="asc-moves-h"><span class="micro">' + (next ? 'Also today' : 'Today') + '</span>' +
              (next || closed ? '<span>' + n.done + ' of ' + n.total + ' done</span>' : '') + '</div><div class="asc-list">' + shown.map((m) => { const t = m.kind === 'task' && life.tasks.find((x) => x.id === m.ref); return t ? taskRow(S, t, 'move') : moveRow(life, m); }).join('') + '</div></section>' : '') +
            (live && !closed ? holdHTML(S) : '')) +
        goalsHTML(S) + tasksHTML(S, new Set((next ? [next] : []).concat(shown).map((m) => m.kind === 'task' ? m.ref : ''))) + platesHTML(S) + areasHTML(S) + pastHTML(S) + '</div>';

      placeMap($('#ascMap', root), S);
      if (card && card.wire) card.wire($('#ascDue', root));
      const on = (sel, fn) => { const el = $(sel, root); if (el) el.addEventListener('click', fn); };
      on('#ascMore', openMore);
      if (ctx.focus && ctx.focus.wireStrip) ctx.focus.wireStrip(root);
      on('#ascVision', () => ctx.life().vision.statement ? readVision() : openVision());
      on('#ascNextFocus', () => focusOn(focusOf(ctx.life(), next)));
      on('#ascOver', () => flows() && flows().openSeasonEnd());
      on('#ascNextGo', (e) => next && doMove(next, e.currentTarget));
      on('#ascSmaller', () => ctx.go('workout'));
      on('#ascClosed', closeDay);
      wireHold($('#ascHold', root));
      $$('#ascView button', root).forEach((b) => b.addEventListener('click', () => {
        if (b.dataset.v === mapView) return;
        mapView = b.dataset.v;
        ctx.haptic('tap');
        ctx.render();
      }));
      $$('[data-move]', root).forEach((b) => b.addEventListener('click', () => { const m = moves.find((x) => x.id === b.dataset.move); if (m) doMove(m, b); }));
      wireLists(root);
    }

    function wireLists(root) {
      const add = $('#ascAddGoal', root);
      if (add) add.addEventListener('click', () => openGoal(null));
      $$('[data-goal]', root).forEach((b) => b.addEventListener('click', () => openGoalSheet(b.dataset.goal)));
      $$('[data-fold]', root).forEach((b) => b.addEventListener('click', () => {
        const k = b.dataset.fold;
        if (open.has(k)) open.delete(k); else open.add(k);
        ctx.haptic('tap'); ctx.render();
      }));
      wireTasks(root);
    }

    /* ---------------- sheets ---------------- */

    function openMore() {
      const S = snap(), sea = eng().season(S.life, S.today), f = flows();
      const rem = ctx.remind && ctx.setRemind ? ctx.remind() : null;
      const item = (act, icon, label, danger) => '<button class="menu-item' + (danger ? ' danger' : '') + '" data-act="' + act + '">' + icon.replace('<svg', '<svg class="mi-ico"') + label + '</button>';
      ctx.openSheet(sea ? sea.name : 'Ascent', (rem ? '<label class="switch-row"><span><b>Evening reminder</b><i>' + esc('At ' + (rem.time || '21:00') + ', to close the day') + '</i></span><input type="checkbox" id="ascRemind"' + (rem.on ? ' checked' : '') + '></label>' : '') + '<div class="menu-list asc-menu">' + item('vision', I.eye, 'Edit my vision') + item('name', I.edit, 'Rename this climb') +
        (f ? item('review', I.review, 'Weekly review') + (sea && sea.state === 'over' ? item('end', I.flag, 'See the summit') : '') + item('new', I.flag, 'Start a new climb') : '') + item('how', I.help, 'How it works') + '</div>', (body) => {
        $$('[data-act]', body).forEach((b) => b.addEventListener('click', () => {
          const a = b.dataset.act;
          if (a === 'vision') openVision();
          else if (a === 'how') openHow();
          else if (a === 'name') openRename();
          else if (a === 'review') f.openReview(eng().mondayOf(S.today));
          else if (a === 'end') f.openSeasonEnd();
          else f.openStart();
        }));
        const sw = $('#ascRemind', body);
        if (sw) sw.addEventListener('change', () => { ctx.haptic('tap');
          // Android may say no to notifications; the switch then says so too
          Promise.resolve(ctx.setRemind(sw.checked)).then(() => { if (sw.isConnected) sw.checked = !!ctx.remind().on; });
        });
      });
    }

    /* The whole idea on one page, for the first day and for whoever forgets. */
    function openHow() {
      const E = eng(), row = (h, t) => '<div class="asc-vr"><b>' + h + '</b><p>' + t + '</p></div>';
      ctx.openSheet('How it works', '<div class="asc-how">' +
        row('A step', 'Every day of the climb is one step on the trail. You move on by a day whatever happens, and a missed day takes nothing away.') +
        row('A good day', 'You did at least half of what was due that day: training, protein, habits and key tasks. It is read from what you log.') +
        row('A camp', 'One for each week. ' + E.CAMP_NEED + ' good days out of 7 reach it, and it turns green.') +
        row('Metres', 'The more of a day you do, the higher it takes you, up to ' + E.METRES_PER_DAY + ' m.') +
        row('Goals', 'Up to three at a time. Most of them move on their own from your workouts, food, weight and habits.') +
        row('Closing the day', 'A mood and one line in the evening. It is optional and does not change the count.') + '</div>');
    }

    function openRename() {
      const life = ctx.life();
      if (!life.season) return;
      ctx.openSheet('Rename this climb', '<form><div class="field"><label for="ascName">Name</label><input id="ascName" maxlength="40" value="' + esc(life.season.name) + '"></div><button class="btn btn-primary">Save</button></form>', (body) => {
        $('form', body).addEventListener('submit', (e) => {
          e.preventDefault();
          const v = $('#ascName', body).value.trim();
          const l = ctx.life(); if (v && l.season) { l.season = Object.assign({}, l.season, { name: v }); }
          ctx.closeSheet(); commit();
        });
      });
    }

    /* One thing the logs say about a part of life over the last four weeks.
       Nothing logged says nothing: silence, never a zero. */
    function areaFact(S, id) {
      const span = 28, days = [], goals = new Set(S.life.goals.filter((g) => g.area === id).map((g) => g.id));
      for (let i = 0; i < span; i++) days.push(S.day(eng().addDays(S.today, -i)) || {});
      const of = (n) => n + ' of the last ' + span + ' days';
      const from = eng().addDays(S.today, 1 - span);
      if (id === 'body') { const n = days.filter((d) => d.trained).length; if (n) return 'Trained ' + of(n); }
      if (id === 'fuel') { const n = days.filter((d) => d.proteinOk).length; if (n) return 'Protein in on ' + of(n); }
      if (id === 'work') {
        const min = (S.life.focus || []).filter((f) => f.date >= from).reduce((a, f) => a + (f.min || 0), 0);
        if (min) return (min < 60 ? min + ' minutes' : num(Math.round(min / 6) / 10) + ' hours') + ' of focus in the last four weeks';
      }
      const hab = {};
      days.forEach((d) => (d.habits || []).forEach((h) => { if (h.area === id && h.done) (hab[h.id] = hab[h.id] || { name: h.name, n: 0 }).n++; }));
      const top = Object.values(hab).sort((a, b) => b.n - a.n)[0];
      if (top) return top.name + ' on ' + of(top.n);
      const t = S.life.tasks.filter((x) => x.doneAt && goals.has(x.goalId) && ctx.dateKey(x.doneAt) >= from).length;
      if (t) return plural(t, 'task') + ' done in the last four weeks';
      if (id === 'mind') { const n = Object.keys(S.life.reflections).filter((k) => k >= from).length; if (n) return plural(n, 'day') + ' closed with a line'; }
      return '';
    }

    /* To be read, not filled in: his own words, and beside each what he did. */
    function readVision() {
      const S = snap(), v = S.life.vision, lines = v.areas || {};
      const rows = eng().AREAS.filter((a) => lines[a.id]).map((a) => {
        const f = areaFact(S, a.id);
        return '<div class="asc-vr"><span class="micro">' + esc(a.name) + '</span><p>' + esc(lines[a.id]) + '</p>' + (f ? '<i>' + esc(f) + '</i>' : '') + '</div>';
      }).join('');
      // without area lines the page still has something true under the words
      const body = areaFact(S, 'body');
      ctx.openSheet('My vision', '<article class="asc-read"><h2' + (v.statement.length > 90 ? ' class="is-long"' : '') + '>' + esc(v.statement) + '</h2>' +
        (v.why ? '<p class="asc-why">' + esc(v.why) + '</p>' : '') +
        (rows ? '<div class="asc-vrs">' + rows + '</div>' : body ? '<div class="asc-vrs"><div class="asc-vr"><i>' + esc(body) + '</i></div></div>' : '') +
        '<div class="asc-read-end"><button class="btn btn-quiet" id="ascVisEdit">Edit</button></div></article>', (body_) => {
        $('#ascVisEdit', body_).addEventListener('click', openVision);
      });
    }

    const AREA_HINT = { body: 'Strong, and nothing hurts', fuel: 'Food I cook most days', rest: 'Asleep before eleven', mind: 'A book always on the go', work: 'Work I am proud to show', people: 'Dinner together on Sundays' };

    function openVision() {
      const v = ctx.life().vision, lines = v.areas || {};
      const more = Object.values(lines).some(Boolean);
      ctx.openSheet('My vision', '<form class="asc-form" autocomplete="off"><p class="asc-lead">Not what you want to have. Who you want to be, in one sentence.</p>' +
        '<div class="field"><label for="ascVis">Who I am becoming</label><textarea id="ascVis" rows="3" maxlength="200" placeholder="Someone who trains four times a week and has energy left for the people I love">' + esc(v.statement) + '</textarea></div>' +
        '<div class="field"><label for="ascWhy">Why it matters</label><textarea id="ascWhy" rows="2" maxlength="300" placeholder="Only you read this">' + esc(v.why) + '</textarea></div>' +
        (more ? '' : '<button type="button" class="asc-add asc-more" id="ascVisMore">' + I.plus + 'Add more detail</button>') +
        '<div id="ascVisAreas"' + (more ? '' : ' hidden') + '><p class="asc-lead">What a good life looks like in each part. One line, only where you have one.</p>' +
        eng().AREAS.map((a) => '<div class="field"><label for="ascVa-' + a.id + '">' + esc(a.name) + '</label><input id="ascVa-' + a.id + '" data-va="' + a.id + '" maxlength="100" placeholder="' + esc(AREA_HINT[a.id] || '') + '" value="' + esc(lines[a.id] || '') + '"></div>').join('') + '</div>' +
        '<button class="btn btn-primary">Save</button></form>', (body) => {
        const mb = $('#ascVisMore', body);
        if (mb) mb.addEventListener('click', () => { mb.remove(); $('#ascVisAreas', body).hidden = false; $('[data-va]', body).focus(); ctx.haptic('tap'); });
        $('form', body).addEventListener('submit', (e) => {
          e.preventDefault();
          const areas = {};
          $$('[data-va]', body).forEach((i) => { const t = i.value.trim(); if (t) areas[i.dataset.va] = t; });
          const l = ctx.life();
          l.vision = Object.assign({}, l.vision, { statement: $('#ascVis', body).value.trim(), why: $('#ascWhy', body).value.trim(), areas, at: Date.now() });
          ctx.haptic('tick'); ctx.closeSheet(); commit();
        });
      });
    }

    /* What a day really was: its moves as they stand in the logs, then what he
       wrote. A future day only says what is already waiting there. */
    function openDay(key) {
      const S = snap(), life = S.life, sea = eng().season(life, S.today);
      const n = sea ? eng().diffDays(sea.start, key) + 1 : 0;
      const head = '<span class="micro">' + (n > 0 ? 'Day ' + n + (sea ? ' · week ' + Math.ceil(n / 7) : '') : '') + '</span>';
      const title = key === S.today ? 'Today' : day(key, { weekday: 'long', day: 'numeric', month: 'long' });
      let html;
      if (key > S.today) {
        const waiting = life.tasks.filter((t) => t.date === key && !t.doneAt);
        const plan = S.day(key) || {};
        html = head + '<p class="asc-dayword">Still ahead</p><div class="asc-list">' +
          (plan.planned ? factRow('Planned', plan.planned) : plan.rest ? factRow('Planned', 'Rest day') : '') +
          waiting.map((t) => factRow('Task', t.title)).join('') + '</div>' + (!plan.planned && !plan.rest && !waiting.length ? '<p class="asc-quiet">Nothing planned for this day yet.</p>' : '');
      } else {
        const d = S.day(key) || {}, sc = eng().score(S, key), r = life.reflections[key];
        const moves = eng().moves(S, key).filter((m) => m.kind !== 'reflect');
        const n2 = counts(S, key, moves), doneN = n2.done;
        const facts = [];
        if (d.trained) facts.push(factRow('Trained', d.workoutName || 'Workout'));
        if (d.logged) facts.push(factRow('Food', Math.round(d.kcal || 0).toLocaleString('en') + ' kcal · ' + num(Math.round(d.protein || 0)) + ' g protein'));
        const w = S.weights.find((x) => x.date === key);
        if (w) facts.push(factRow('Bodyweight', num(w.value) + ' ' + S.unit));
        const doneTasks = life.tasks.filter((t) => t.doneAt && ctx.dateKey(t.doneAt) === key && !moves.some((m) => m.kind === 'task' && m.ref === t.id));
        html = head + '<p class="asc-dayword">' + (sc.value == null ? 'Nothing was due' : doneN + ' of ' + n2.total + '<span>' + (key === S.today ? 'so far' : 'done') + '</span>') + '</p>' +
          (r && (r.line || r.mood) ? '<blockquote class="asc-ifthen">' + (r.line ? esc(r.line) : 'Closed, mood ' + r.mood + ' of 5') + '</blockquote>' : '') +
          (moves.length ? '<div class="asc-list">' + moves.concat(doneTasks.map((t) => ({ title: t.title, sub: 'Task', done: true }))).map((m) => '<div class="asc-row asc-move' + (m.done ? ' is-done' : ' is-open') + '"><span class="asc-tick">' + (m.done ? I.check : '') + '</span><span class="asc-row-main"><b>' + esc(m.title) + '</b>' + (m.sub && m.sub !== 'Done' && m.sub !== 'Task' ? '<i>' + esc(m.sub) + '</i>' : '') + '</span></div>').join('') + '</div>' : '') +
          (facts.length ? '<div class="asc-facts">' + facts.join('') + '</div>' : (!doneN && key !== S.today ? '<p class="asc-quiet">Nothing was logged. The trail went on without it.</p>' : '')) +
          (key < S.today && eng().diffDays(key, S.today) <= 2 && !r && flows() ? '<button class="btn btn-quiet" id="ascLateReflect">Write a line about this day</button>' : '');
      }
      ctx.openSheet(title, html, (body) => {
        const b = $('#ascLateReflect', body);
        if (b) b.addEventListener('click', () => flows().openReflect(key));
      });
    }
    const factRow = (k, v) => '<div class="asc-fact"><span>' + esc(k) + '</span><b>' + esc(v) + '</b></div>';

    function openGoalSheet(id) {
      const S = snap(), g = goalOf(S.life, id);
      if (!g) return;
      const p = eng().goal(S, g), m = metricOf(g.metric), over = !!g.doneAt;
      const linked = S.life.tasks.filter((t) => t.goalId === id).sort((a, b) => !!a.doneAt - !!b.doneAt);
      const pct = Math.round(Math.max(0, Math.min(1, p.pct || 0)) * 100);
      ctx.openSheet(g.title, '<div class="asc-goalsheet' + (p.reached || over ? ' is-reached' : '') + '">' +
        '<span class="micro">' + esc(areaName(g.area)) + (g.due ? ' · by ' + esc(day(g.due)) : '') + '</span>' +
        '<p class="asc-big">' + pct + '<small>%</small></p>' +
        '<span class="asc-bar is-tall"><span style="width:' + pct + '%"></span></span>' +
        '<p class="asc-goalline"><b>' + esc(goalText(g, p)) + '</b><span>' + esc(over ? 'Reached ' + day(ctx.dateKey(g.doneAt)) : p.left || '') + '</span></p>' +
        (!over && p.paceText ? '<p class="asc-quiet">' + esc(p.paceText) + '</p>' : '') +
        (g.metric === 'number' && !over ? '<form class="asc-count" id="ascCount"><button type="button" class="asc-step" data-step="-1" aria-label="One less">−</button><input inputmode="decimal" aria-label="Where you are now" value="' + num(g.value == null ? g.start || 0 : g.value) + '"><button type="button" class="asc-step" data-step="1" aria-label="One more">+</button><button class="btn btn-quiet">Save</button></form>' : '') +
        (g.plan && g.obstacle ? '<blockquote class="asc-ifthen">If ' + esc(lowFirst(g.obstacle)) + ', then I will ' + esc(lowFirst(g.plan)) + '.</blockquote>' : g.obstacle ? '<p class="asc-quiet">In the way: ' + esc(lowFirst(g.obstacle)) + '</p>' : '') +
        '<span class="micro asc-sub">Next steps</span><div class="asc-list">' + linked.map((t) => taskRow(S, t, true)).join('') +
        '<form class="asc-newtask is-mini" id="ascLinked" autocomplete="off"><div class="asc-newline"><span class="asc-tick is-ghost">' + I.plus + '</span><input class="asc-in" maxlength="120" enterkeyhint="done" placeholder="Add a step for today" aria-label="Add a step"><button class="asc-addgo">Add</button></div></form></div>' +
        (!over && canFocus() && (g.area === 'work' || g.metric === 'focus') ? '<button class="btn btn-primary" id="ascGoalFocus">' + I.clock + 'Focus on this</button>' : '') +
        (over ? '<button class="btn btn-quiet" data-act="undone">Not reached yet</button>' :
          '<button class="btn ' + (p.reached || (!m.num && !(canFocus() && g.area === 'work')) ? 'btn-primary' : 'btn-quiet') + '" data-act="reached">Mark as reached</button>') +
        '<div class="asc-acts"><button data-act="edit">Edit</button>' + (over ? '' : '<button data-act="later">' + (g.archived ? 'Work on it now' : 'Move to later') + '</button>') + '<button data-act="del">Delete</button></div></div>', (body) => {
        const with_ = (fn) => { const x = goalOf(ctx.life(), id); if (x) fn(x); };
        const acts = {
          edit: () => openGoal(id),
          reached: () => {
            with_((x) => { x.doneAt = Date.now(); x.archived = false; });
            ctx.haptic('done'); ctx.closeSheet(); commit(); ctx.toast('Goal reached: ' + g.title);
          },
          undone: () => { with_((x) => { x.doneAt = null; }); ctx.closeSheet(); commit(); },
          later: () => {
            if (g.archived && activeGoals(ctx.life()).length >= MAX_ACTIVE) { ctx.toast('Three at a time. Move one to later first'); return; }
            with_((x) => { x.archived = !x.archived; });
            ctx.haptic('tap'); ctx.closeSheet(); commit(); ctx.toast(g.archived ? 'Back on the list' : 'Moved to later');
          },
          del: () => {
            ctx.closeSheet();
            ctx.undoable('Goal deleted', () => { const l = ctx.life(); l.goals = l.goals.filter((x) => x.id !== id); l.tasks.forEach((t) => { if (t.goalId === id) t.goalId = null; }); memo = null; });
          },
        };
        $$('[data-act]', body).forEach((b) => b.addEventListener('click', () => acts[b.dataset.act]()));
        const again = () => { commit(); openGoalSheet(id); };
        $$('.asc-task', body).forEach((row) => {
          $('[data-tick]', row).addEventListener('click', () => { tickTask(row.dataset.task); openGoalSheet(id); });
          $('[data-open]', row).addEventListener('click', () => openTask(row.dataset.task));
          wireFocus(row);
        });
        const fb = $('#ascGoalFocus', body);
        if (fb) fb.addEventListener('click', () => focusOn({ taskId: null, goalId: id }));
        $('#ascLinked', body).addEventListener('submit', (e) => {
          e.preventDefault();
          const title = $('.asc-in', e.target).value.trim();
          if (!title) return;
          addTask({ title, goalId: id, date: S.today }); ctx.haptic('tick'); again();
        });
        const count = $('#ascCount', body);
        if (count) {
          const input = $('input', count);
          $$('[data-step]', count).forEach((b) => b.addEventListener('click', () => { input.value = num((parseNum(input.value) || 0) + Number(b.dataset.step)); ctx.haptic('tap'); }));
          count.addEventListener('submit', (e) => { e.preventDefault(); const v = parseNum(input.value); if (v == null) return; with_((x) => { x.value = v; }); ctx.haptic('tick'); again(); });
        }
      });
    }

    /* ---- the goal editor: pick what kind, then one short form ---- */

    function openGoal(id, seed) {
      const S = snap(), cur = id ? goalOf(S.life, id) : null;
      if (cur || seed) return goalForm(cur, seed || cur);
      let ready = [];
      try { ready = (eng().suggestGoals(S) || []).filter((s) => !activeGoals(S.life).some((g) => g.metric === s.metric && (g.ref || null) === (s.ref || null))).slice(0, 3); } catch { ready = []; }
      ctx.openSheet('New goal', (ready.length ? '<span class="micro asc-sub">From what you already log</span><div class="asc-list">' + ready.map((s, i) => pick('data-ready="' + i + '"', s.title, s.reason || metricOf(s.metric).sub)).join('') + '</div>' : '') +
        '<span class="micro asc-sub">Or something else</span><div class="asc-list">' + METRICS.map((m) => pick('data-metric="' + m.id + '"', m.name.replace(' N ', ' a number of '), m.sub)).join('') + '</div>', (body) => {
        $$('[data-ready]', body).forEach((b) => b.addEventListener('click', () => goalForm(null, ready[+b.dataset.ready])));
        $$('[data-metric]', body).forEach((b) => b.addEventListener('click', () => goalForm(null, { metric: b.dataset.metric, area: metricOf(b.dataset.metric).area })));
      });
    }
    const pick = (attr, title, sub) => '<button class="asc-row asc-pick" ' + attr + '><span class="asc-row-main"><b>' + esc(title) + '</b>' + (sub ? '<i>' + esc(sub) + '</i>' : '') + '</span><span class="asc-go">' + I.right + '</span></button>';

    function goalForm(cur, seed) {
      const S = snap(), life = S.life, m = metricOf(seed.metric), sea = eng().season(life, S.today);
      const lifts = m.id === 'e1rm' ? ctx.exercises().slice(0, 60) : [], habits = m.id === 'habit' ? ctx.habits() : [];
      const list = m.id === 'e1rm' ? lifts : habits;
      const unitOf = m.unit || (m.id === 'number' ? '' : S.unit);
      const last = (a) => a && a.length ? a[a.length - 1].value : null;
      // a lift stands where its best recent day put it, not at an easy last session
      const best = (a) => { const from = eng().addDays(S.today, -90), near = a.filter((x) => x.date >= from), use = near.length ? near : a.slice(-5); return use.length ? Math.max(...use.map((x) => x.value)) : null; };
      const now = (ref) => m.id === 'weight' ? last(S.weights) : m.id === 'e1rm' && ref ? best(S.e1rm(ref) || []) : null;
      let area = seed.area || m.area, touched = !!seed.title;
      // joined halfway up, a goal only gets the weeks that are left
      const weeks = sea && sea.state !== 'over' ? Math.max(1, Math.round((eng().diffDays(sea.start > S.today ? sea.start : S.today, sea.end) + 1) / 7)) : 12;
      const guess = { workouts: weeks * 4, protein: weeks * 5, habit: weeks * 6, focus: weeks * 3 }[m.id];
      const target = seed.target != null ? seed.target : guess;
      const due = cur ? cur.due : seed.due !== undefined ? seed.due : sea ? sea.end : null;
      if (m.id === 'habit' && !habits.length || m.id === 'e1rm' && !lifts.length) {
        ctx.openSheet(m.name.replace(' N ', ' a number of '), '<p class="asc-lead">' + (m.id === 'habit' ? 'There are no habits yet. Add one first, then come back and count it here.' : 'There are no lifts logged yet. Save a workout first, then set a number for it.') + '</p><button class="btn btn-primary">' + (m.id === 'habit' ? 'Open habits' : 'Close') + '</button>', (body) => $('.btn', body).addEventListener('click', () => { ctx.closeSheet(); if (m.id === 'habit') ctx.go('habits'); }));
        return;
      }
      ctx.openSheet(cur ? 'Edit goal' : m.name.replace(' N ', ' a number of '), '<form class="asc-form" autocomplete="off">' +
        (list.length ? '<div class="field"><label for="agRef">' + (m.id === 'habit' ? 'Habit' : 'Lift') + '</label><select id="agRef">' + list.map((x) => '<option value="' + esc(x.id) + '"' + (x.id === seed.ref ? ' selected' : '') + '>' + esc(x.name) + '</option>').join('') + '</select></div>' : '') +
        (m.num ? '<div class="' + (m.id === 'number' ? 'field-row' : '') + '"><div class="field"><label for="agTarget">' + m.ask + (unitOf && !m.unit ? ' (' + esc(unitOf) + ')' : '') + '</label><input id="agTarget" inputmode="decimal" value="' + (target != null ? num(target) : '') + '"><em class="field-hint" id="agNow"></em></div>' +
          (m.id === 'number' ? '<div class="field"><label for="agUnit">Of what</label><input id="agUnit" maxlength="14" placeholder="pages" value="' + esc(seed.unit || '') + '"></div>' : '') + '</div>' : '') +
        '<div class="field"><label for="agTitle">Name</label><input id="agTitle" maxlength="70" placeholder="' + (m.id === 'done' ? 'Book the course' : m.id === 'tasks' ? 'Move into the new flat' : 'Say it in your own words') + '" value="' + esc(seed.title || '') + '"><em class="field-hint" id="agAvoid" hidden>Goals that say what you will do are easier to keep. What would you do instead?</em></div>' +
        (m.id === 'focus' ? '<label class="switch-row asc-allrow"><span><b>Count every session</b><i>Off, only the ones started for this goal count</i></span><input type="checkbox" id="agAll"' + (seed.ref === 'all' ? ' checked' : '') + '></label>' : '') +
        '<div class="field"><label for="agDue">By when</label><input id="agDue" type="date" min="' + (cur ? '' : S.today) + '" value="' + (due || '') + '"></div>' +
        '<div class="field"><span class="micro asc-fl">Part of life</span><div class="asc-chips is-wrap" id="agArea">' + eng().AREAS.map((a) => '<button type="button" class="asc-chip' + (a.id === area ? ' is-on' : '') + '" data-area="' + a.id + '">' + esc(a.name) + '</button>').join('') + '</div></div>' +
        '<div class="asc-ifbox"><span class="micro asc-fl">What gets in the way?</span><div class="asc-chips is-wrap" id="agObs">' + OBSTACLES.map((o) => '<button type="button" class="asc-chip" data-obs="' + esc(o) + '">' + esc(o) + '</button>').join('') + '</div>' +
        '<p class="asc-sentence">If <input id="agObstacle" maxlength="80" placeholder="work runs late" aria-label="What gets in the way" value="' + esc(seed.obstacle || '') + '"> then I will <input id="agPlan" maxlength="100" placeholder="do the short version" aria-label="What you will do then" value="' + esc(seed.plan || '') + '"></p></div>' +
        '<button class="btn btn-primary">' + (cur ? 'Save' : 'Add goal') + '</button></form>', (body) => {
        const ref = $('#agRef', body), tgt = $('#agTarget', body), title = $('#agTitle', body), unit = $('#agUnit', body);
        const nameOf = (rid) => (list.find((x) => x.id === rid) || {}).name || '';
        const auto = () => {
          const n = tgt ? parseNum(tgt.value) : null, r = ref ? ref.value : null;
          if (m.id === 'number') return n ? num(n) + ' ' + (unit.value.trim() || '') : '';
          if (n == null) return '';
          return { workouts: 'Train ' + num(n) + ' times', protein: 'Protein on ' + num(n) + ' days', focus: 'Put in ' + num(n) + ' hours', habit: nameOf(r) + ' on ' + num(n) + ' days', weight: 'Weigh ' + num(n) + ' ' + S.unit, e1rm: nameOf(r) + ' ' + num(n) + ' ' + S.unit }[m.id] || '';
        };
        const sync = () => {
          if (!touched && m.num) title.value = auto().trim();
          $('#agAvoid', body).hidden = !AVOIDING.test(title.value);
          const hint = $('#agNow', body);
          if (!hint) return;
          const v = now(ref && ref.value), n = tgt && parseNum(tgt.value);
          if (v != null) hint.textContent = 'You are at ' + num(v) + ' ' + S.unit + ' now';
          else if (m.unit && n) {
            const by = $('#agDue', body).value, wk = by && by > S.today ? Math.max(1, (eng().diffDays(S.today, by) + 1) / 7) : weeks;
            hint.textContent = 'About ' + num(Math.round(n / wk * 10) / 10) + (m.id === 'focus' ? ' h' : '') + ' a week for ' + plural(Math.round(wk), 'week') + already(ref && ref.value);
          }
          else hint.textContent = '';
        };
        // what the last two weeks already show, as a line only: it is evidence, not a head start
        const already = (r) => {
          if (m.id === 'focus') return '';
          let c = 0;
          for (let i = 0; i < 14; i++) { const d = S.day(eng().addDays(S.today, -i)) || {}; if (m.id === 'workouts' ? d.trained : m.id === 'protein' ? d.proteinOk : (d.habits || []).some((h) => h.id === r && h.done)) c++; }
          return c ? '. Already ' + c + ' in the last two weeks' : '';
        };
        if (m.id === 'e1rm' && seed.target == null) { const v = now(ref.value); if (v) tgt.value = num(Math.ceil(v * 1.05 / 2.5) * 2.5); }
        title.addEventListener('input', () => { touched = !!title.value.trim(); sync(); });
        [tgt, unit, $('#agDue', body)].forEach((el) => el && el.addEventListener('input', sync));
        if (ref) ref.addEventListener('change', () => { if (m.id === 'e1rm') { const v = now(ref.value); if (v) tgt.value = num(Math.ceil(v * 1.05 / 2.5) * 2.5); } sync(); });
        sync();
        $$('[data-area]', body).forEach((b) => b.addEventListener('click', () => { area = b.dataset.area; ctx.haptic('tap'); $$('[data-area]', body).forEach((x) => x.classList.toggle('is-on', x === b)); }));
        const obs = $('#agObstacle', body), plan = $('#agPlan', body);
        const planned = () => !plan.value.trim() || PLANS.includes(plan.value.trim());
        $$('[data-obs]', body).forEach((b) => b.addEventListener('click', () => {
          ctx.haptic('tap');
          obs.value = OBSTACLE[b.dataset.obs][0];
          if (planned()) plan.value = OBSTACLE[b.dataset.obs][1];     // a start to edit, never over his own words
          $$('[data-obs]', body).forEach((x) => x.classList.toggle('is-on', x === b));
        }));
        $('form', body).addEventListener('submit', (e) => {
          e.preventDefault();
          const n = tgt ? parseNum(tgt.value) : null;
          if (m.num && !(n > 0)) { tgt.focus(); ctx.toast('Give it a number first'); return; }
          const name = title.value.trim() || auto();
          if (!name) { title.focus(); ctx.toast('Give it a name first'); return; }
          const l = ctx.life(), r = ref ? ref.value : m.id === 'focus' && $('#agAll', body).checked ? 'all' : null;
          const f = { title: name, area, metric: m.id, ref: r, target: m.num ? n : 1, unit: m.id === 'number' ? unit.value.trim() : unitOf, due: $('#agDue', body).value || null, obstacle: obs.value.trim(), plan: plan.value.trim() };
          const g = cur && goalOf(l, cur.id);
          let later = false;
          if (g) {
            if (g.ref !== r) f.start = now(r);     // another lift starts from its own number
            Object.assign(g, f);
          } else {
            later = activeGoals(l).length >= MAX_ACTIVE;
            l.goals.push(Object.assign({ id: ctx.uid(), start: seed.start != null && seed.ref === r ? seed.start : now(r) != null ? now(r) : 0, value: m.id === 'number' ? 0 : null, createdAt: Date.now(), doneAt: null, archived: later }, f));
          }
          if (later) open.add('later');
          ctx.haptic('done'); ctx.closeSheet(); commit();
          if (later) ctx.toast('Saved under Later. Three at a time is plenty');
        });
      });
    }

    function openTask(id) {
      const S = snap(), t = id ? S.life.tasks.find((x) => x.id === id) : null;
      if (id && !t) return;
      let goalId = t ? t.goalId : null;
      ctx.openSheet(t ? 'Task' : 'New task', '<form class="asc-form" autocomplete="off"><div class="field"><label for="atTitle">What</label><input id="atTitle" maxlength="120" value="' + esc(t ? t.title : '') + '"></div>' +
        '<div class="field"><label for="atDate">When</label><input id="atDate" type="date" value="' + (t ? t.date || '' : S.today) + '"><em class="field-hint">Leave it empty for some day</em></div>' +
        (S.life.goals.length ? '<div class="field"><span class="micro asc-fl">For which goal</span><div class="asc-chips is-wrap">' + S.life.goals.filter((g) => !g.doneAt || g.id === goalId).map((g) => '<button type="button" class="asc-chip' + (g.id === goalId ? ' is-on' : '') + '" data-for="' + esc(g.id) + '">' + esc(g.title) + '</button>').join('') + '</div></div>' : '') +
        '<label class="switch-row"><span><b>Key task</b><i>It goes to the top of the day</i></span><input type="checkbox" id="atKey"' + (t && t.key ? ' checked' : '') + '></label>' +
        '<button class="btn btn-primary" style="margin-top:16px">Save</button>' + (t ? '<div class="asc-acts"><button type="button" id="atDel">Delete</button></div>' : '') + '</form>', (body) => {
        $$('[data-for]', body).forEach((b) => b.addEventListener('click', () => { goalId = goalId === b.dataset.for ? null : b.dataset.for; ctx.haptic('tap'); $$('[data-for]', body).forEach((x) => x.classList.toggle('is-on', x.dataset.for === goalId)); }));
        const del = $('#atDel', body);
        if (del) del.addEventListener('click', () => { ctx.closeSheet(); deleteTask(id); });
        $('form', body).addEventListener('submit', (e) => {
          e.preventDefault();
          const title = $('#atTitle', body).value.trim();
          if (!title) { $('#atTitle', body).focus(); return; }
          const f = { title, date: $('#atDate', body).value || null, goalId, key: $('#atKey', body).checked };
          const x = id && ctx.life().tasks.find((y) => y.id === id);
          if (x) Object.assign(x, f); else addTask(f);
          ctx.haptic('tick'); ctx.closeSheet(); commit();
        });
      });
    }

    /* ---------------- elsewhere in the app ---------------- */

    /* The week as seven marks, drawn the way the map draws a day: size and
       fill, not colour. */
    function dots(days) {
      return '<span class="asc-dots" aria-hidden="true">' + days.map((d) => {
        const v = d.value, k = d.state === 'future' ? 'f' : v == null || v === 0 ? '0' : v < 0.4 ? '1' : v <= 0.75 ? '2' : '3';
        return '<i class="d' + k + (d.state === 'today' ? ' is-today' : '') + '"></i>';
      }).join('') + '</span>';
    }

    function homeStrip() {
      const S = snap(), sea = eng().season(S.life, S.today);
      const wrap = (a, b, right) => '<button class="asc-strip" id="lifeStrip"><span class="asc-strip-t"><b>' + a + '</b><i>' + b + '</i></span>' + right + '<span class="asc-go">' + I.right + '</span></button>';
      if (!sea) return '';        // nothing to show yet: the tab makes the offer, Home keeps its room
      if (sea.state === 'before') return wrap(esc(sea.name), sea.daysUntil === 1 ? 'Starts tomorrow' : 'Starts in ' + sea.daysUntil + ' days', '');
      if (sea.state === 'over') return wrap(esc(sea.name) + ' is complete', 'See the summit', '');
      const t = eng().trail(S), next = eng().nextMove(S);
      return wrap('Day ' + sea.day + ' of ' + sea.total, next && next.kind !== 'reflect' ? 'Next: ' + esc(next.title) : S.life.reflections[S.today] ? 'Day closed' : 'Everything is in', dots(t.days.filter((d) => d.week === sea.week)));
    }
    function wireHome(root) {
      const b = $('#lifeStrip', root);
      if (b) b.addEventListener('click', () => { ctx.haptic('tap'); ctx.goPage(); });
    }

    /* Under "Workout complete": which goals this session moved. Two at most. */
    function afterWorkout(w) {
      memo = null;
      const S = snap(), out = [];
      const ids = new Set(((w && w.exercises) || []).map((x) => x.exerciseId));
      activeGoals(S.life).forEach((g) => {
        if (out.length > 1) return;
        if (g.metric === 'workouts' || (g.metric === 'e1rm' && ids.has(g.ref))) {
          const p = eng().goal(S, g);
          out.push('<div class="asc-after' + (p.reached ? ' is-reached' : '') + '"><span>' + esc(g.title) + '</span><b>' + esc(p.reached ? 'Reached' : goalText(g, p)) + '</b></div>');
        }
      });
      return out.length ? '<div class="asc-afterbox">' + out.join('') + '</div>' : '';
    }

    function todayTasksHTML() {
      const S = snap(), { now } = taskSets(S), nd = now.filter((t) => t.doneAt).length;
      return '<section class="asc-today" id="todayTasks"><div class="td-head"><span class="micro">Tasks</span>' +
        (now.length ? '<span class="td-sub' + (nd === now.length ? ' all-done' : '') + '">' + nd + ' of ' + now.length + ' done</span>' : '') + '</div><div class="asc-list">' + now.map((t) => taskRow(S, t)).join('') + addHTML(S, 'today') + '</div></section>';
    }
    function wireTodayTasks(root) { const s = $('#todayTasks', root); if (s) wireTasks(s); }

    return { render, homeStrip, wireHome, openGoal, openGoalSheet, openTask, openVision, readVision, openDay, afterWorkout, todayTasksHTML, wireTodayTasks,
      /* the lead calls this if the map has to be rebuilt (theme change, say) */
      dropMap() { if (map) { try { map.destroy(); } catch { /* gone already */ } } map = null; mapHost = null; lastCamps = null; } };
  }

  window.BelaLife = { create, METRICS, OBSTACLES, PLANS };
})();
