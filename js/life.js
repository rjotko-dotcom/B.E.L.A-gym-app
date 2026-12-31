/* B.E.L.A — goals, tasks and the vision: their rows, sheets and forms, used by
   the Planner, Home and a finished workout. This file only draws and edits;
   every figure in it comes from js/life-engine.js, which reads it off the logs,
   so an undo or an edited workout can never leave a page wrong.
   The Planner's Goals and Year views are js/planner-goals.js; the guided
   moments (set up the year, close a day, weekly review) are js/life-flows.js. */
(function () {
  'use strict';

  const DAY = 86400000;
  const MAX_ACTIVE = 3;      // more than three goals at once is a wish list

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
    { id: 'number', name: 'Count something myself', sub: 'Pages, kilometres, anything with a number', area: 'mind', num: true, ask: 'Goal' },
    { id: 'focus', name: 'Put in N hours', sub: 'Counted from your focus sessions', area: 'work', num: true, unit: 'h', ask: 'How many hours' },
    { id: 'tasks', name: 'Learn or finish something', sub: 'Split into steps you tick off', area: 'work', num: false },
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

    function goalOf(life, id) { return id ? life.goals.find((g) => g.id === id) : null; }

    function moveServes(life, m) {
      const g = goalOf(life, m.goalId);
      return g ? '<span class="asc-serves">' + esc(g.title) + '</span>' : '';
    }

    /* Focus sessions live in js/life-focus.js; without it the buttons are not drawn. */
    const canFocus = () => !!(ctx.focus && ctx.focus.open);
    function focusOn(o) { if (canFocus()) { ctx.haptic('tap'); if (ctx.closeSheetNow) ctx.closeSheetNow(); ctx.focus.open(o); } }
    const counts = (S, key, moves) => {
      const it = eng().score(S, key).items;
      return it && it.total != null ? it : { done: moves.filter((m) => m.done).length, total: moves.length };
    };

    // "78.3 of 75 kg" reads backwards on the way down: a scale says where it stands
    const goalText = (g, p) => (g.metric === 'weight' && !p.reached && !g.doneAt ? String(p.text || '').replace(/^(\S+) of \S+ (.+)$/, '$1 $2 now') : p.text || '');
    const lowFirst = (s) => (s && !/^I\b/.test(s) && s[1] === (s[1] || '').toLowerCase()) ? s[0].toLowerCase() + s.slice(1) : s;

    /* ---------------- goals ---------------- */

    /* Folded lists remember being open, because the page redraws on each tick. */
    const open = new Set();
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

    /* `where` keeps two boxes on different pages apart. */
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
      /* A goal's steps are walked in order: finishing one puts the next on
         tomorrow's list, unless it already has a day, and undoing takes it back. */
      const L = ctx.life(), g = goalOf(L, t.goalId);
      if (g && g.metric === 'tasks') {
        const own = L.tasks.filter((x) => x.goalId === g.id);
        if (t.doneAt) {
          const next = own.find((x) => !x.doneAt);
          if (next && !next.date) { next.date = eng().addDays(ctx.snapshot().today, 1); next.after = id; }
        } else own.forEach((x) => { if (x.after === id && !x.doneAt) { x.date = null; delete x.after; } });
      }
      ctx.haptic(t.doneAt ? 'done' : 'tap');
      justTicked = t.doneAt ? id : null;
      commit();
      justTicked = null;
    }
    let justTicked = null;
    function deleteTask(id) {
      ctx.undoable('Task deleted', () => { const l = ctx.life(); l.tasks = l.tasks.filter((x) => x.id !== id); memo = null; });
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

    /* ---------------- sheets ---------------- */

    /* What belongs to no single day: the reminder, the vision, the week. */
    function openMore() {
      const S = snap(), f = flows();
      const rem = ctx.remind && ctx.setRemind ? ctx.remind() : null;
      const item = (act, icon, label) => '<button class="menu-item" data-act="' + act + '">' + icon.replace('<svg', '<svg class="mi-ico"') + label + '</button>';
      ctx.openSheet('Planner', (rem ? '<label class="switch-row"><span><b>Evening reminder</b><i>' + esc('At ' + (rem.time || '21:00') + ', to close the day') + '</i></span><input type="checkbox" id="ascRemind"' + (rem.on ? ' checked' : '') + '></label>' : '') + '<div class="menu-list asc-menu">' + item('vision', I.eye, S.life.vision.statement ? 'Edit my vision' : 'Write my vision') +
        (f ? item('review', I.review, ctx.week ? 'Weekly recap' : 'Weekly review') + item('new', I.flag, 'Set up the year') : '') + item('how', I.help, 'How it works') + '</div>', (body) => {
        $$('[data-act]', body).forEach((b) => b.addEventListener('click', () => {
          const a = b.dataset.act;
          if (a === 'vision') openVision();
          else if (a === 'how') openHow();
          else if (a === 'review') { if (ctx.week) ctx.week.openRecap(); else f.openReview(eng().mondayOf(S.today)); }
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
      const row = (h, t) => '<div class="asc-vr"><b>' + h + '</b><p>' + t + '</p></div>';
      ctx.openSheet('How it works', '<div class="asc-how">' +
        row('A day is a peak', 'The more of what was due you do, the higher it stands: training, protein, habits and tasks. It is read from what you log.') +
        row('A star is a good day', 'At least half of the day was done. A rest day counts, and a missed day takes nothing away.') +
        row('A goal is a path', 'It is split into steps. Most goals move on their own from your workouts, food, weight and habits. Up to three at a time.') +
        row('A flag is a milestone', 'Something you really did for the first time, or for the hundredth. It stays on the day it happened.') +
        row('One challenge a week', 'Picked from what has been hardest lately. Take it, change it or skip it; nothing is lost either way.') +
        row('Closing the day', 'A mood and one line in the evening. It is optional and does not change the peak.') + '</div>');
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
      const S = snap(), life = S.life, head = '';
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
          (facts.length ? '<div class="asc-facts">' + facts.join('') + '</div>' : (!doneN && key !== S.today ? '<p class="asc-quiet">Nothing was logged that day.</p>' : '')) +
          (key < S.today && eng().diffDays(key, S.today) <= 2 && !r && flows() ? '<button class="btn btn-quiet" id="ascLateReflect">Write a line about this day</button>' : '');
      }
      ctx.openSheet(title, html, (body) => {
        const b = $('#ascLateReflect', body);
        if (b) b.addEventListener('click', () => flows().openReflect(key));
      });
    }
    const factRow = (k, v) => '<div class="asc-fact"><span>' + esc(k) + '</span><b>' + esc(v) + '</b></div>';

    function markReached(id) {
      const g = goalOf(ctx.life(), id);
      if (!g) return;
      ctx.haptic('done');
      ctx.undoable('Goal reached: ' + g.title, () => { const x = goalOf(ctx.life(), id); if (x) { x.doneAt = Date.now(); x.archived = false; } memo = null; });
    }
    function deleteGoal(id) {
      ctx.undoable('Goal deleted', () => { const l = ctx.life(); l.goals = l.goals.filter((x) => x.id !== id); l.tasks.forEach((t) => { if (t.goalId === id) t.goalId = null; }); memo = null; });
    }
    function moveLater(id) {
      const g = goalOf(ctx.life(), id);
      if (!g) return;
      if (g.archived && activeGoals(ctx.life()).length >= MAX_ACTIVE) { ctx.toast('Three at a time. Move one to later first'); return; }
      ctx.haptic('tap');
      ctx.undoable(g.archived ? 'Back on the list' : 'Moved to later', () => { const x = goalOf(ctx.life(), id); if (x) x.archived = !x.archived; memo = null; });
    }

    /* A figure he counts himself: one tap adds, one tap takes it back. */
    const isMoney = (g) => /^(€|eur|euros?|\$|£)$/i.test(g.unit || '');
    const quickOf = (g) => (isMoney(g) ? [20, 50, 100] : (g.target || 0) > 60 ? [5, 10, 25] : [1, 2, 5]);
    function addNumber(id, n) {
      const g = goalOf(ctx.life(), id);
      if (!g) return;
      ctx.haptic('tick');
      const u = g.unit ? ' ' + g.unit : '';
      ctx.undoable('+' + num(n) + u + ' · ' + g.title, () => { const x = goalOf(ctx.life(), id); if (x) x.value = Math.round(((x.value == null ? x.start || 0 : x.value) + n) * 100) / 100; memo = null; });
    }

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
        (g.metric === 'number' && !over ? '<div class="asc-quick">' + quickOf(g).map((n) => '<button type="button" data-add="' + n + '">+' + num(n) + (g.unit && g.unit.length < 4 ? ' ' + esc(g.unit) : '') + '</button>').join('') + '</div><form class="asc-count" id="ascCount"><button type="button" class="asc-step" data-step="-1" aria-label="One less">−</button><input inputmode="decimal" aria-label="Where you are now" value="' + num(g.value == null ? g.start || 0 : g.value) + '"><button type="button" class="asc-step" data-step="1" aria-label="One more">+</button><button class="btn btn-quiet">Save</button></form>' : '') +
        (g.plan && g.obstacle ? '<blockquote class="asc-ifthen">If ' + esc(lowFirst(g.obstacle)) + ', then I will ' + esc(lowFirst(g.plan)) + '.</blockquote>' : g.obstacle ? '<p class="asc-quiet">In the way: ' + esc(lowFirst(g.obstacle)) + '</p>' : '') +
        '<span class="micro asc-sub">Next steps</span><div class="asc-list">' + linked.map((t) => taskRow(S, t, true)).join('') +
        '<form class="asc-newtask is-mini" id="ascLinked" autocomplete="off"><div class="asc-newline"><span class="asc-tick is-ghost">' + I.plus + '</span><input class="asc-in" maxlength="120" enterkeyhint="done" placeholder="Add a step for today" aria-label="Add a step"><button class="asc-addgo">Add</button></div></form></div>' +
        (!over && canFocus() && ['focus', 'tasks', 'done'].includes(g.metric) ? '<button class="btn btn-primary" id="ascGoalFocus">' + I.clock + 'Focus on this</button>' : '') +
        (over ? '<button class="btn btn-quiet" data-act="undone">Not reached yet</button>' :
          '<button class="btn ' + (p.reached || (!m.num && !canFocus()) ? 'btn-primary' : 'btn-quiet') + '" data-act="reached">Mark as reached</button>') +
        '<div class="asc-acts"><button data-act="edit">Edit</button>' + (over ? '' : '<button data-act="later">' + (g.archived ? 'Work on it now' : 'Move to later') + '</button>') + '<button data-act="del">Delete</button></div></div>', (body) => {
        const with_ = (fn) => { const x = goalOf(ctx.life(), id); if (x) fn(x); };
        const acts = {
          edit: () => openGoal(id),
          reached: () => {
            ctx.closeSheet(); markReached(id);
          },
          undone: () => { with_((x) => { x.doneAt = null; }); ctx.closeSheet(); commit(); },
          later: () => { ctx.closeSheet(); moveLater(id); },
          del: () => { ctx.closeSheet(); deleteGoal(id); },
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
        $$('[data-add]', body).forEach((b) => b.addEventListener('click', () => { addNumber(id, Number(b.dataset.add)); openGoalSheet(id); }));
        const count = $('#ascCount', body);
        if (count) {
          const input = $('input', count);
          $$('[data-step]', count).forEach((b) => b.addEventListener('click', () => { input.value = num((parseNum(input.value) || 0) + Number(b.dataset.step)); ctx.haptic('tap'); }));
          count.addEventListener('submit', (e) => { e.preventDefault(); const v = parseNum(input.value); if (v == null) return; with_((x) => { x.value = v; }); ctx.haptic('tick'); again(); });
        }
      });
    }

    /* ---- the goal editor: pick what kind, then one short form ---- */

    const MONEY = { metric: 'number', area: 'work', unit: '€', target: 1000, money: true };
    const ORDER = ['tasks', 'habit', 'workouts', 'protein', 'weight', 'e1rm', 'focus', 'number', 'done'];
    function openGoal(id, seed) {
      const S = snap(), cur = id ? goalOf(S.life, id) : null;
      if (cur || seed) return goalForm(cur, seed || cur);
      let ready = [];
      try { ready = (eng().suggestGoals(S) || []).filter((s) => !activeGoals(S.life).some((g) => g.metric === s.metric && (g.ref || null) === (s.ref || null))).slice(0, 3); } catch { ready = []; }
      ctx.openSheet('New goal', (ready.length ? '<span class="micro asc-sub">From what you already log</span><div class="asc-list">' + ready.map((s, i) => pick('data-ready="' + i + '"', s.title, s.reason || metricOf(s.metric).sub)).join('') + '</div>' : '') +
        '<span class="micro asc-sub">' + (ready.length ? 'Or something else' : 'What kind of goal') + '</span><div class="asc-list">' + pick('data-money', 'Save money', 'Add to it in one tap') + ORDER.map(metricOf).map((m) => pick('data-metric="' + m.id + '"', m.name.replace(' N ', ' a number of '), m.sub)).join('') + '</div>', (body) => {
        $$('[data-ready]', body).forEach((b) => b.addEventListener('click', () => goalForm(null, ready[+b.dataset.ready])));
        $('[data-money]', body).addEventListener('click', () => goalForm(null, MONEY));
        $$('[data-metric]', body).forEach((b) => b.addEventListener('click', () => goalForm(null, { metric: b.dataset.metric, area: metricOf(b.dataset.metric).area })));
      });
    }
    const pick = (attr, title, sub) => '<button class="asc-row asc-pick" ' + attr + '><span class="asc-row-main"><b>' + esc(title) + '</b>' + (sub ? '<i>' + esc(sub) + '</i>' : '') + '</span><span class="asc-go">' + I.right + '</span></button>';

    let picked = null;      // a goal just made: the Goals view opens on it
    /* One tap from a suggestion to a goal, and one tap back. */
    function takeGoal(sg) {
      const id = ctx.uid(), g = Object.assign({ value: null }, sg);
      delete g.reason;
      ctx.haptic('done');
      ctx.undoable('Goal added', () => {
        const l = ctx.life(), later = activeGoals(l).length >= MAX_ACTIVE;
        l.goals.push(Object.assign(g, { id, createdAt: Date.now(), doneAt: null, archived: later }));
        if (!later) picked = id;
        memo = null;
      });
      return id;
    }

    function goalForm(cur, seed) {
      const S = snap(), m = metricOf(seed.metric), money = isMoney(seed) && m.id === 'number';
      const lifts = m.id === 'e1rm' ? ctx.exercises().slice(0, 60) : [], habits = m.id === 'habit' ? ctx.habits() : [];
      const list = m.id === 'e1rm' ? lifts : habits;
      const unitOf = m.unit || (m.id === 'number' ? '' : S.unit);
      const last = (a) => a && a.length ? a[a.length - 1].value : null;
      // a lift stands where its best recent day put it, not at an easy last session
      const best = (a) => { const from = eng().addDays(S.today, -90), near = a.filter((x) => x.date >= from), use = near.length ? near : a.slice(-5); return use.length ? Math.max(...use.map((x) => x.value)) : null; };
      const now = (ref) => m.id === 'weight' ? last(S.weights) : m.id === 'e1rm' && ref ? best(S.e1rm(ref) || []) : null;
      let area = seed.area || m.area, touched = !!seed.title;
      const weeks = 12;
      const guess = { workouts: weeks * 4, protein: weeks * 5, habit: weeks * 6, focus: weeks * 3 }[m.id];
      const target = seed.target != null ? seed.target : guess;
      const due = cur ? cur.due : seed.due !== undefined ? seed.due : m.id === 'done' || m.id === 'tasks' ? null : eng().addDays(S.today, 83);
      if (m.id === 'habit' && !habits.length || m.id === 'e1rm' && !lifts.length) {
        ctx.openSheet(m.name.replace(' N ', ' a number of '), '<p class="asc-lead">' + (m.id === 'habit' ? 'There are no habits yet. Add one first, then come back and count it here.' : 'There are no lifts logged yet. Save a workout first, then set a number for it.') + '</p><button class="btn btn-primary">' + (m.id === 'habit' ? 'Open habits' : 'Close') + '</button>', (body) => $('.btn', body).addEventListener('click', () => { ctx.closeSheet(); if (m.id === 'habit') ctx.go('habits'); }));
        return;
      }
      ctx.openSheet(cur ? 'Edit goal' : money ? 'Save money' : m.name.replace(' N ', ' a number of '), '<form class="asc-form" autocomplete="off">' +
        (list.length ? '<div class="field"><label for="agRef">' + (m.id === 'habit' ? 'Habit' : 'Lift') + '</label><select id="agRef">' + list.map((x) => '<option value="' + esc(x.id) + '"' + (x.id === seed.ref ? ' selected' : '') + '>' + esc(x.name) + '</option>').join('') + '</select></div>' : '') +
        (m.num ? '<div class="' + (m.id === 'number' ? 'field-row' : '') + '"><div class="field"><label for="agTarget">' + (money ? 'How much' : m.ask) + (unitOf && !m.unit ? ' (' + esc(unitOf) + ')' : '') + '</label><input id="agTarget" inputmode="decimal" value="' + (target != null ? num(target) : '') + '"><em class="field-hint" id="agNow"></em></div>' +
          (m.id === 'number' ? '<div class="field"><label for="agUnit">' + (money ? 'Currency' : 'Of what') + '</label><input id="agUnit" maxlength="14" placeholder="pages" value="' + esc(seed.unit || '') + '"></div>' : '') + '</div>' : '') +
        '<div class="field"><label for="agTitle">Name</label><input id="agTitle" maxlength="70" placeholder="' + (m.id === 'done' ? 'Book the course' : m.id === 'tasks' ? 'Finish the course' : 'Say it in your own words') + '" value="' + esc(seed.title || '') + '"><em class="field-hint" id="agAvoid" hidden>Goals that say what you will do are easier to keep. What would you do instead?</em></div>' +
        (m.id === 'tasks' && !cur ? '<div class="field"><label for="agSteps">Steps, one on each line</label><textarea id="agSteps" rows="4" placeholder="Watch part one&#10;Do the exercises&#10;Build something small">' + esc(seed.steps || '') + '</textarea><em class="field-hint">The first one goes on today. You can add more later.</em></div>' : '') +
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
          if (money) return n ? 'Save ' + n.toLocaleString('en-US') + ' ' + (unit.value.trim() || '€') : '';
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
          const f = { title: name, area, metric: m.id, ref: r, target: m.num ? n : m.id === 'tasks' ? null : 1, unit: m.id === 'number' ? unit.value.trim() : m.num ? unitOf : '', due: $('#agDue', body).value || null, obstacle: obs.value.trim(), plan: plan.value.trim() };
          const g = cur && goalOf(l, cur.id);
          let later = false, made = null;
          if (g) {
            if (g.ref !== r) f.start = now(r);     // another lift starts from its own number
            Object.assign(g, f);
          } else {
            later = activeGoals(l).length >= MAX_ACTIVE;
            const gid = ctx.uid();
            made = gid;
            const lines = $('#agSteps', body);
            if (lines) lines.value.split('\n').map((x) => x.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter(Boolean).slice(0, 40).forEach((x, i) => addTask({ title: x.slice(0, 120), goalId: gid, date: i || later ? null : S.today }));
            l.goals.push(Object.assign({ id: gid, start: seed.start != null && seed.ref === r ? seed.start : now(r) != null ? now(r) : 0, value: m.id === 'number' ? 0 : null, createdAt: Date.now(), doneAt: null, archived: later }, f));
          }
          if (made && !later) picked = made;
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
        '<div class="field"><label for="atTime">Time <span class="lbl-opt">optional</span></label><input id="atTime" type="time" value="' + esc(t && t.time ? t.time : '') + '"></div>' +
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
          const f = { title, date: $('#atDate', body).value || null, goalId, key: $('#atKey', body).checked, time: $('#atTime', body).value || null };
          const x = id && ctx.life().tasks.find((y) => y.id === id);
          if (x) Object.assign(x, f); else addTask(f);
          ctx.haptic('tick'); ctx.closeSheet(); commit();
        });
      });
    }

    /* ---------------- elsewhere in the app ---------------- */

    /* The week as seven marks, drawn the way the range draws a day: size and
       fill, not colour. */
    function dots(days) {
      return '<span class="asc-dots" aria-hidden="true">' + days.map((d) => {
        const v = d.value, k = d.state === 'future' ? 'f' : v == null || v === 0 ? '0' : v < 0.4 ? '1' : v <= 0.75 ? '2' : '3';
        return '<i class="d' + k + (d.state === 'today' ? ' is-today' : '') + '"></i>';
      }).join('') + '</span>';
    }

    function homeStrip() {
      const S = snap(), act = activeGoals(S.life);
      if (!act.length && !S.life.tasks.some((t) => !t.doneAt)) return '';        // nothing to show yet: the tab makes the offer, Home keeps its room
      const mon = eng().mondayOf(S.today);
      const days = [0, 1, 2, 3, 4, 5, 6].map((i) => { const key = eng().addDays(mon, i);
        if (key > S.today) return { state: 'future' };
        const x = eng().score(S, key); return { state: key === S.today ? 'today' : 'past', value: x.value, won: x.won }; });
      // the next thing to do is Home's own line under the buttons, so it is not said here too
      const n = eng().score(S, S.today).items, won = days.filter((d) => d.won).length;
      return '<button class="asc-strip" id="lifeStrip"><span class="asc-strip-t"><b>' + (won ? plural(won, 'good day') + ' this week' : 'Your week') + '</b><i>' +
        (!n.total ? 'Nothing due today' : n.done === n.total ? 'Everything is in today' : n.done + ' of ' + n.total + ' done today') + '</i></span>' + dots(days) + '<span class="asc-go">' + I.right + '</span></button>';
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

    return { homeStrip, wireHome, openGoal, openGoalSheet, openTask, openVision, readVision, openDay, openMore, openHow, afterWorkout, todayTasksHTML, wireTodayTasks,
      // for js/planner-goals.js
      snap, activeGoals, laterGoals, reachedGoals, taskRow, wireTasks, addTask, tickTask, goalText, commit, takeGoal, openMoney: () => goalForm(null, MONEY),
      openSteps: () => goalForm(null, { metric: 'tasks', area: 'work' }), addNumber, quickOf, isMoney, markReached, moveLater, deleteGoal, canFocus, focusOn, MAX_ACTIVE,
      takePicked() { const p = picked; picked = null; return p; } };
  }

  window.BelaLife = { create, METRICS, OBSTACLES, PLANS };
})();
