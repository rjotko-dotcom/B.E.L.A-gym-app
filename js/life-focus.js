/* B.E.L.A — focus sessions: a stretch of quiet time for one task or goal.
   The only picture is a hill on a survey map. It starts as faint ground and
   its contours ink in one by one, from the foot up, as the minutes pass; the
   summit is the end of the session. The same task on the same day is the same
   hill, so the shape is drawn from a seed and never stored.
   The run is a fixed end time in life.focusRun (or the time left, when
   paused), so a reload, a locked phone or another tab loses nothing. */
(function () {
  'use strict';

  const MIN = 60000;
  const LENGTHS = [15, 25, 50, 90];
  const KEEP_FROM = 5;                 // shorter than this is not a session
  const LAST = 'bela-focus-min';       // the length chosen last, per device
  const OPEN = 'bela-focus-open';      // the timer was full screen when the page went away
  const CX = 200, CY = 200;

  /* ---- the hill ---- */
  function hash(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function noise3(seed) {
    const at = (x, y, z) => {
      let h = seed ^ Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647 - 1274126177);
      h = Math.imul(h ^ (h >>> 13), 1274126177);
      return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1;
    };
    const ease = (t) => t * t * (3 - 2 * t), mix = (a, b, t) => a + (b - a) * t;
    return (x, y, z) => {
      const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
      const u = ease(x - X), v = ease(y - Y), w = ease(z - Z);
      const plane = (k) => mix(mix(at(X, Y, k), at(X + 1, Y, k), u), mix(at(X, Y + 1, k), at(X + 1, Y + 1, k), u), v);
      return mix(plane(Z), plane(Z + 1), w);
    };
  }
  // minutes that one contour stands for: more than 25-30 lines is a grey blur
  const stepOf = (min) => (min > 60 ? 3 : min > 30 ? 2 : 1);

  /* Each contour lies outside the one above it by a gap that is always
     positive, so lines crowd on the steep sides and spread on the gentle ones
     but can never cross. Returned from the foot (first to ink) to the top. */
  function contours(seed, n) {
    const f = noise3(seed), P = 120, r = new Array(P).fill(0), rings = [];
    let x0 = 0, x1 = 0, y0 = 0, y1 = 0;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const ring = [];
      for (let p = 0; p < P; p++) {
        const a = p / P * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
        const big = f(c * 0.95 + 7, s * 0.95 + 3, t * 1.5), small = f(c * 2.6 + 21, s * 2.6 + 9, t * 4);
        const gap = Math.max(0.34, 1 + big * 0.8 + small * 0.42);
        r[p] += i ? gap / n : (0.9 + 0.25 * big) * 0.075;
        const x = c * r[p], y = s * r[p];
        ring.push([x, y]);
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
      rings.push(ring);
    }
    const k = 384 / Math.max(x1 - x0, y1 - y0), mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    const place = ([x, y]) => [CX + (x - mx) * k, CY + (y - my) * k];
    const out = rings.map((g) => g.map(place)).reverse();
    return { rings: out, top: place([0, 0]), gentle: r.indexOf(Math.max(...r)) };
  }
  function pathOf(ring) {
    const m = (a, b) => ((a[0] + b[0]) / 2).toFixed(1) + ' ' + ((a[1] + b[1]) / 2).toFixed(1);
    const n = ring.length, start = 90;           // from due north, clockwise
    let d = 'M' + m(ring[start - 1], ring[start]);
    for (let i = 0; i < n; i++) {
      const a = ring[(start + i) % n], b = ring[(start + i + 1) % n];
      d += 'Q' + a[0].toFixed(1) + ' ' + a[1].toFixed(1) + ' ' + m(a, b);
    }
    return d;
  }
  function hillSVG(seed, min) {
    const step = stepOf(min), n = Math.round(min / step);
    const { rings, top, gentle } = contours(seed, n);
    const paths = rings.map(pathOf);
    const heavy = (i) => (i + 1) % 5 === 0;
    const label = rings.map((g, i) => {
      if (!heavy(i) || i === n - 1) return '';
      const p = g[(gentle + Math.round(i * 8 / n)) % g.length];   // up the gentle side, where there is room
      return '<text class="lf-fig" data-n="' + i + '" x="' + p[0].toFixed(1) + '" y="' + (p[1] + 3.6).toFixed(1) + '">' + (i + 1) * step + '</text>';
    }).join('');
    return '<svg class="lf-hill" viewBox="0 0 400 400" aria-hidden="true" data-n="' + n + '">' +
      paths.map((d, i) => '<path class="lf-ground' + (heavy(i) ? ' is-index' : '') + '" d="' + d + '"/>').join('') +
      paths.map((d, i) => '<path class="lf-ink' + (heavy(i) ? ' is-index' : '') + '" data-n="' + i + '" pathLength="1000" stroke-dasharray="0 1000" d="' + d + '"/>').join('') +
      label +
      '<g class="lf-top" transform="translate(' + top[0].toFixed(1) + ' ' + top[1].toFixed(1) + ')"><path d="M0 -6.2 5.9 4.2H-5.9Z"/></g>' +
    '</svg>';
  }

  const ICON = {
    down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9.5l6 6 6-6"/></svg>',
    x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg>',
    left: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 6l-6 6 6 6"/></svg>',
    right: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 6l6 6-6 6"/></svg>',
    check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12.4l4.1 4.1L18.2 8"/></svg>',
    strip: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5c5 0 8.8 3.3 8.5 8.2-.3 5-3.9 8.6-8.9 8.5-4.7-.1-8.3-3.3-8.1-8.3C3.7 7.2 7.3 3.5 12 3.5Z"/><path d="M12.4 7.4c2.7.2 4.3 2 4.1 4.5-.2 2.6-2 4.2-4.6 4-2.4-.2-4-1.9-3.8-4.3.2-2.5 1.9-4.4 4.3-4.2Z"/></svg>',
  };

  function create(ctx) {
    const { esc } = ctx;
    let el = null;           // the overlay
    let stage = null;        // 'setup' | 'pick' | 'run' | 'ask' | 'done'
    let pick = null;         // what is being set up: { min, taskId, goalId }
    let result = null;       // what the done screen reports
    let ticker = 0, inkKey = '', lock = null, lockWanted = false;
    let hasEntry = false, ownPops = 0, waitingEntry = 0, gaveFocus = null;

    const L = () => ctx.life();
    const run = () => { const r = L().focusRun; return r && typeof r === 'object' && r.min > 0 ? r : null; };
    const log = () => { const l = L(); if (!Array.isArray(l.focus)) l.focus = []; return l.focus; };
    const q = (s) => el && el.querySelector(s);
    const left = (r) => Math.max(0, Math.min(r.min * MIN, r.pausedLeft != null ? r.pausedLeft : r.endAt - Date.now()));
    const spent = (r) => r.min * MIN - left(r);
    const clock = (ms) => { const s = Math.ceil(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
    const hhmm = (ms) => { const d = new Date(ms); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
    const mins = (n) => n + (n === 1 ? ' minute' : ' minutes');
    const hours = (n) => n < 60 ? n + ' min' : Math.floor(n / 60) + ' h' + (n % 60 ? ' ' + n % 60 + ' min' : '');
    const store = {
      get: (s, k) => { try { return window[s].getItem(k); } catch (e) { return null; } },
      set: (s, k, v) => { try { v == null ? window[s].removeItem(k) : window[s].setItem(k, v); } catch (e) { /* private mode */ } },
    };
    const lastMin = () => { const n = Number(store.get('localStorage', LAST)); return LENGTHS.includes(n) ? n : 25; };

    /* ---- what it is for ---- */
    const taskOf = (id) => id ? (L().tasks || []).find((t) => t.id === id) || null : null;
    const goalOf = (id) => id ? (L().goals || []).find((g) => g.id === id) || null : null;
    const nameOf = (o) => { const t = taskOf(o.taskId), g = goalOf(o.goalId); return t ? t.title : g ? g.title : ''; };
    function openTasks() {
      const today = ctx.dateKey();
      const rank = (t) => (t.date && t.date <= today ? 0 : t.date ? 2 : 1) * 2 + (t.key ? 0 : 1);
      return (L().tasks || []).filter((t) => !t.doneAt && t.title).sort((a, b) => rank(a) - rank(b) || (a.createdAt || 0) - (b.createdAt || 0));
    }
    const openGoals = () => (L().goals || []).filter((g) => !g.archived && !g.doneAt && g.title);
    const seedOf = (o, at) => hash((o.taskId || o.goalId || 'open') + ctx.dateKey(new Date(at)));

    function weekMinutes() {
      const today = ctx.dateKey(), from = ctx.engine.mondayOf(today);
      return log().reduce((n, f) => n + (f && f.date >= from && f.date <= today ? Number(f.min) || 0 : 0), 0);
    }

    /* ---- the history entry ----
       One entry of our own under the overlay, so Android's back lands here.
       A sheet that is closing gives its entry back a moment later; pushing
       ours before that would have it swallowed, so wait for the sheet's pop. */
    function claimEntry() {
      if (hasEntry || waitingEntry) return;
      const push = () => {
        clearTimeout(waitingEntry); waitingEntry = 0;
        removeEventListener('popstate', push);
        if (!el || hasEntry) return;
        if (!(history.state && history.state.t === 'focus')) history.pushState({ t: 'focus' }, '');
        hasEntry = true;
      };
      if (history.state && history.state.t === 'sheet') {
        addEventListener('popstate', push);
        waitingEntry = setTimeout(push, 400);
      } else push();
    }
    /* js/app.js asks this from its popstate handler. True: the press was ours. */
    function handleBack() {
      if (ownPops > 0) { ownPops--; return true; }
      if (!el) return false;
      hasEntry = false;
      if (stage === 'pick') { claimEntry(); show('setup'); return true; }
      if (stage === 'ask') { claimEntry(); show('run'); return true; }
      hide(true);                        // a running session goes on without the screen
      return true;
    }

    /* ---- the overlay ---- */
    const behind = () => ['#view', '.tab-bar', '#workoutRoot'].map((s) => document.querySelector(s)).filter(Boolean);
    function show(next) {
      const sheet = document.querySelector('#sheetRoot');
      if (sheet && sheet.children.length) ctx.closeSheet();
      if (!el) {
        gaveFocus = document.activeElement;
        el = document.createElement('div');
        el.id = 'lifeFocus'; el.className = 'lf'; el.tabIndex = -1;
        el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Focus session');
        // the tab swipe listens on the page behind; it has no business here
        ['touchstart', 'touchmove', 'touchend'].forEach((n) => el.addEventListener(n, (e) => e.stopPropagation(), { passive: true }));
        el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); back(); } });
        el.innerHTML = '<div class="lf-bar"></div><div class="lf-map"></div><div class="lf-panel"></div>';
        document.body.appendChild(el);
        behind().forEach((n) => { n.inert = true; });
        el.focus({ preventScroll: true });
        claimEntry();
      }
      stage = next;
      el.dataset.stage = next;
      store.set('sessionStorage', OPEN, next === 'run' || next === 'ask' ? '1' : null);
      draw();
      arm();
    }
    const back = () => {
      if (stage === 'pick') show('setup');
      else if (stage === 'ask') show('run');
      else hide();
    };
    function hide(popped) {
      if (!el) return;
      el.remove(); el = null; stage = null; inkKey = ''; result = null;
      behind().forEach((n) => { n.inert = false; });
      store.set('sessionStorage', OPEN, null);
      clearTimeout(waitingEntry); waitingEntry = 0;
      if (gaveFocus && gaveFocus.isConnected) gaveFocus.focus({ preventScroll: true });
      gaveFocus = null;
      if (!popped && hasEntry) { hasEntry = false; ownPops++; history.back(); }
      arm();
      if (run()) ctx.render();           // so the page shows the resume row
    }

    function hill(seed, min) {
      const key = seed + '/' + min;
      if (inkKey === key) return;
      inkKey = key;
      q('.lf-map').innerHTML = hillSVG(seed, min);
    }
    /* `share` of the session gone → contours drawn. The one being walked is
       drawn as far as it has come; with reduced motion it appears whole. */
    function ink(share) {
      const svg = q('.lf-hill');
      if (!svg) return;
      const n = Number(svg.dataset.n), at = share ? share * n + 1e-6 : 0;
      svg.querySelectorAll('.lf-ink').forEach((p, i) => {
        let f = Math.max(0, Math.min(1, at - i));
        if (f < 1 && ctx.reducedMotion()) f = 0;
        const v = f >= 1 ? 'none' : f < 0.004 ? '0 1000' : (f * 1000).toFixed(1) + ' 1000';
        if (p.getAttribute('stroke-dasharray') !== v) p.setAttribute('stroke-dasharray', v);
        p.classList.toggle('is-now', f > 0 && f < 1);
      });
      svg.querySelectorAll('.lf-fig').forEach((t) => t.classList.toggle('is-on', at >= Number(t.dataset.n) + 1));
      svg.dataset.inked = Math.floor(at);
    }

    const bar = (icon, label, title) => '<button class="icon-btn lf-x" id="lfX" aria-label="' + label + '">' + icon + '</button><b>' + title + '</b><span></span>';
    const forLine = (o) => { const n = nameOf(o); return n ? '<p class="lf-for">' + esc(n) + '</p>' : ''; };

    function draw() {
      const top = q('.lf-bar'), panel = q('.lf-panel'), r = run();
      const click = (id, fn) => { const b = q('#' + id); if (b) b.addEventListener('click', fn); };
      if (stage === 'setup') {
        const step = stepOf(pick.min), name = nameOf(pick);
        top.innerHTML = bar(ICON.x, 'Close', 'Focus');
        hill(seedOf(pick, Date.now()), pick.min); ink(0);
        panel.innerHTML =
          '<div class="lf-time" id="lfTime">' + pick.min + ':00</div>' +
          '<p class="lf-sub">One contour every ' + (step === 1 ? 'minute' : step + ' minutes') + ', from the foot to the summit</p>' +
          '<div class="seg lf-seg" id="lfLen" role="group" aria-label="Minutes">' + LENGTHS.map((m) =>
            '<button data-min="' + m + '" aria-label="' + m + ' minutes" aria-pressed="' + (m === pick.min) + '"' + (m === pick.min ? ' class="is-on"' : '') + '>' + m + '</button>').join('') + '</div>' +
          '<button class="lf-pick" id="lfFor"><span>For</span><b' + (name ? '' : ' class="is-blank"') + '>' + esc(name || 'Nothing in particular') + '</b>' + ICON.right + '</button>' +
          '<button class="btn btn-primary" id="lfStart">Start</button>';
        panel.querySelectorAll('[data-min]').forEach((b) => b.addEventListener('click', () => {
          pick.min = Number(b.dataset.min); store.set('localStorage', LAST, pick.min); ctx.haptic('tap'); draw();
          const on = q('.lf-seg .is-on'); if (on) on.focus({ preventScroll: true });
        }));
        click('lfFor', () => { ctx.haptic('tap'); show('pick'); });
        click('lfStart', start);
      } else if (stage === 'pick') {
        top.innerHTML = bar(ICON.left, 'Back', 'What is it for?');
        const row = (kind, o, sub) => {
          const on = kind === 'task' ? pick.taskId === o.id : !pick.taskId && pick.goalId === o.id;
          return '<button class="lf-opt" data-kind="' + kind + '" data-id="' + esc(o.id) + '" aria-pressed="' + on + '"><span><b>' + esc(o.title) + '</b>' + (sub ? '<i>' + esc(sub) + '</i>' : '') + '</span>' + (on ? ICON.check : '') + '</button>';
        };
        const tasks = openTasks(), goals = openGoals(), none = !pick.taskId && !pick.goalId;
        panel.innerHTML =
          (tasks.length ? '<div class="micro">Tasks</div>' + tasks.map((t) => row('task', t, (goalOf(t.goalId) || {}).title)).join('') : '') +
          (goals.length ? '<div class="micro">Goals</div>' + goals.map((g) => row('goal', g)).join('') : '') +
          '<div class="micro">Or</div><button class="lf-opt" data-kind="none" aria-pressed="' + none + '"><span><b>Nothing in particular</b></span>' + (none ? ICON.check : '') + '</button>';
        panel.scrollTop = 0;
        panel.querySelectorAll('.lf-opt').forEach((b) => b.addEventListener('click', () => {
          const id = b.dataset.id, k = b.dataset.kind;
          pick.taskId = k === 'task' ? id : null;
          pick.goalId = k === 'task' ? (taskOf(id) || {}).goalId || null : k === 'goal' ? id : null;
          ctx.haptic('tap'); show('setup');
        }));
      } else if ((stage === 'run' || stage === 'ask') && r) {
        const paused = r.pausedLeft != null, kept = Math.floor(spent(r) / MIN);
        top.innerHTML = bar(ICON.down, 'Hide, the session goes on', 'Focus');
        hill(seedOf(r, r.startedAt), r.min);
        panel.innerHTML =
          '<div class="lf-time' + (paused ? ' is-paused' : '') + '" id="lfTime" role="timer"></div>' +
          forLine(r) +
          (stage === 'ask'
            ? '<p class="lf-sub" id="lfAsk">' + (kept >= KEEP_FROM ? 'End here? ' + mins(kept) + ' will be kept.' : 'End here? Under five minutes is not saved.') + '</p>' +
              '<div class="btn-row"><button class="btn btn-quiet" id="lfEnd">End</button><button class="btn btn-primary" id="lfOn">Keep going</button></div>'
            : '<p class="lf-sub" id="lfWhen">' + (paused ? 'Paused' : 'Until ' + hhmm(r.endAt)) + '</p>' +
              '<div class="btn-row"><button class="btn btn-quiet" id="lfEarly">End early</button>' +
              '<button class="btn ' + (paused ? 'btn-primary' : 'btn-quiet') + '" id="lfPause">' + (paused ? 'Resume' : 'Pause') + '</button></div>');
        click('lfEarly', () => { ctx.haptic('tap'); show('ask'); });
        click('lfOn', () => { ctx.haptic('tap'); show('run'); });
        click('lfEnd', endEarly);
        click('lfPause', togglePause);
        paint(r);
      } else if (stage === 'done') {
        const x = result, t = taskOf(x.taskId), ask = t && !t.doneAt, wk = weekMinutes();
        top.innerHTML = bar(ICON.x, 'Close', 'Focus');
        hill(x.seed, x.planned); ink(x.min / x.planned);
        if (x.min >= x.planned) el.classList.add('is-reached');
        panel.innerHTML =
          '<div class="lf-time" id="lfTime">' + x.min + '<small>min</small></div>' +
          (x.away ? '<p class="lf-sub" id="lfAway">It ended at ' + hhmm(x.at) + ' while you were away. Saved.</p>'
            : '<p class="lf-sub">' + (wk > x.min ? 'Saved. ' + hours(wk) + ' of focus this week.' : 'Saved.') + '</p>') +
          (ask
            ? '<div class="lf-ask"><span>Is the task finished?</span><b>' + esc(t.title) + '</b></div>' +
              '<div class="btn-row"><button class="btn btn-quiet" id="lfNo">Not yet</button><button class="btn btn-primary" id="lfYes">Yes, tick it off</button></div>'
            : forLine(x) + '<div class="btn-row"><button class="btn btn-quiet" id="lfAgain">Another one</button><button class="btn btn-primary" id="lfOk">Done</button></div>');
        click('lfYes', () => {
          const k = taskOf(x.taskId);
          if (k && !k.doneAt) { k.doneAt = Date.now(); ctx.save(); }
          ctx.haptic('done'); hide(); ctx.render(); ctx.toast('Ticked off');
        });
        click('lfNo', () => { ctx.haptic('tap'); hide(); });
        click('lfOk', () => { ctx.haptic('tap'); hide(); });
        click('lfAgain', () => { ctx.haptic('tap'); el.classList.remove('is-reached'); setup(x); });
      }
      click('lfX', () => { ctx.haptic('tap'); back(); });
    }

    function paint(r) {
      const ms = left(r), txt = clock(ms), tm = q('#lfTime');
      if (tm && tm.textContent !== txt) tm.textContent = txt;
      ink(1 - ms / (r.min * MIN));
    }

    /* ---- the run ---- */
    function start() {
      const now = Date.now();
      L().focusRun = { startedAt: now, endAt: now + pick.min * MIN, min: pick.min, taskId: pick.taskId || null, goalId: pick.goalId || null, pausedLeft: null };
      ctx.haptic('tick'); ctx.save(); show('run');
    }
    function togglePause() {
      const r = run();
      if (!r) return;
      if (r.pausedLeft != null) { r.endAt = Date.now() + r.pausedLeft; r.pausedLeft = null; }
      else r.pausedLeft = left(r);
      ctx.haptic('tap'); ctx.save(); show('run');
    }
    // one row per run whatever happens: the id comes from when it began
    function record(r, min, at) {
      const id = 'f' + r.startedAt, rows = log();
      if (!rows.some((f) => f.id === id)) {
        rows.push({ id, date: ctx.dateKey(new Date(at)), min, taskId: r.taskId || null, goalId: r.goalId || (taskOf(r.taskId) || {}).goalId || null, at });
      }
      L().focusRun = null;
      ctx.save();
      return { min, planned: r.min, taskId: r.taskId || null, goalId: r.goalId || null, at, seed: seedOf(r, r.startedAt) };
    }
    function endEarly() {
      const r = run();
      if (!r) { hide(); return; }
      const min = Math.floor(spent(r) / MIN);
      if (min < KEEP_FROM) {
        L().focusRun = null; ctx.save(); ctx.haptic('tap'); hide(); ctx.render();
        ctx.toast('Ended. Under five minutes is not saved');
        return;
      }
      result = record(r, min, Date.now());
      ctx.haptic('done'); show('done'); ctx.render();
    }
    function finish(r) {
      const late = Date.now() - r.endAt;
      const res = record(r, r.min, r.endAt);
      res.away = late > 5000;
      if (!res.away) ctx.haptic('done');
      // never over something being typed or a workout being logged, nor for yesterday's
      const sheet = document.querySelector('#sheetRoot');
      const busy = !el && ((sheet && sheet.children.length) || document.body.classList.contains('wk-open') || document.querySelector('#homeRun'));
      if (busy || late > 12 * 60 * MIN) {
        if (el) hide();
        ctx.render(); arm();
        ctx.toast(mins(res.min) + ' of focus saved' + (res.away ? ', ended ' + hhmm(res.at) : ''));
        return;
      }
      result = res;
      show('done'); ctx.render();
    }

    function tick() {
      const r = run();
      if (!r) {
        // ended on the other device, or undone
        if (stage === 'run' || stage === 'ask') hide(); else arm();
        return;
      }
      // the phone's clock was put back: never more left than was asked for
      if (r.pausedLeft == null && r.endAt - Date.now() > (r.min + 1) * MIN) { r.endAt = Date.now() + r.min * MIN; ctx.save(); if (stage === 'run') draw(); }
      if (r.pausedLeft == null && Date.now() >= r.endAt) { finish(r); return; }
      if (stage === 'run' || stage === 'ask') paint(r);
      const row = document.querySelector('#lfRun b');
      if (row) { const t = stripTime(r); if (row.textContent !== t) row.textContent = t; }
    }
    function arm() {
      clearInterval(ticker); ticker = 0;
      const r = run(), live = r && r.pausedLeft == null;
      if (r && !document.hidden) ticker = setInterval(tick, el ? 250 : 1000);
      awake(!!(live && el && !document.hidden));
    }
    async function awake(want) {
      lockWanted = want;
      if (!want) { if (lock) { const k = lock; lock = null; try { await k.release(); } catch (e) { /* already gone */ } } return; }
      if (lock || !navigator.wakeLock) return;
      try {
        const k = await navigator.wakeLock.request('screen');
        if (!lockWanted || lock) { k.release(); return; }
        lock = k;
        k.addEventListener('release', () => { if (lock === k) lock = null; });
      } catch (e) { /* low battery or no support: the end time is fixed anyway */ }
    }
    document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); arm(); });

    /* ---- in ---- */
    function setup(o) {
      o = o || {};
      const t = taskOf(o.taskId), g = goalOf(o.goalId), given = 'taskId' in o || 'goalId' in o;
      const task = t && !t.doneAt ? t : given ? null : openTasks()[0] || null;
      pick = { min: lastMin(), taskId: task ? task.id : null, goalId: task ? task.goalId || (g && g.id) || null : g ? g.id : null };
      show('setup');
    }
    function open(o) { if (run()) resume(); else setup(o); }
    function resume() {
      const r = run();
      if (!r) return false;
      if (r.pausedLeft == null && Date.now() >= r.endAt) finish(r); else show('run');
      return true;
    }

    const stripTime = (r) => (r.pausedLeft != null ? 'Paused · ' : 'Focus · ') + clock(left(r)) + ' left';
    function stripHTML() {
      const r = run();
      if (!r) return '';
      return '<button class="lf-strip" id="lfRun"><span class="lf-strip-i">' + ICON.strip + '</span><span class="lf-strip-t"><b>' + stripTime(r) + '</b><i>' + esc(nameOf(r) || 'Nothing in particular') + '</i></span>' + ICON.right + '</button>';
    }
    function wireStrip(root) {
      const b = (root || document).querySelector('#lfRun');
      if (b) b.addEventListener('click', () => { ctx.haptic('tap'); resume(); });
      if (b && !ticker) arm();           // a run that came back by undo or from the PC
    }

    // after the app has finished starting: pick up a run the page was closed on
    setTimeout(() => {
      const r = run();
      if (!r) { store.set('sessionStorage', OPEN, null); return; }
      if ((r.pausedLeft == null && Date.now() >= r.endAt) || store.get('sessionStorage', OPEN)) resume(); else arm();
    }, 0);

    return { open, resume, running: () => !!run(), stripHTML, wireStrip, weekMinutes, handleBack };
  }

  window.BelaLifeFocus = { create, LENGTHS, contours };
})();
