/* The guided moments around a climb: starting one, closing a day, looking back
   on a week, reaching the end. Each is one tall sheet whose body slides from
   step to step, so it reads as a short conversation rather than a form.
   Nothing past the first tap is ever required, and everything typed is kept
   while the app is open, so closing the sheet by accident costs nothing. */
(function () {
  'use strict';

  const MAX_GOALS = 3;
  const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  const VISIONS = [
    'Someone who trains, even in a busy week',
    'Strong, rested and hard to tire out',
    'A person who finishes what they start',
    'Calm, clear and there for my people',
  ];

  /* what gets in the way, each with an answer small enough to actually do */
  const OBSTACLES = [
    ['work runs late', 'do a ten-minute session at home'],
    ['I slept badly', 'do the first exercise, then decide'],
    ['I do not feel like it', 'put my shoes on and start with five minutes'],
    ['the day gets away from me', 'do the smallest version before bed'],
  ];

  const MOODS = ['Heavy', 'Low', 'Steady', 'Good', 'High'];

  /* naming what to stop gives nothing to do; the hint offers the other half */
  const AVOIDS = /(^|\s)(stop|no|not|quit|less|never|avoid|nebe\S*|mesti|nustoti|mažiau)(\s|$)/i;

  const BACK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
  const CHEV = '<svg class="flw-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>';
  const TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.6 4.6L19 7.5"/></svg>';

  /* Moods are ground seen from above: one flat line when the day was heavy,
     and one more contour closing around the top for every step up. */
  function moodGlyph(n) {
    const rings = [
      'M4 27c6-1 9 1 16 0s10-1 16 0',
      'M4 28c5-1 7-5 16-5s11 4 16 5',
      'M8 26c-1-6 5-9 12-9s13 3 12 9c-1 4-6 5-12 5S9 30 8 26z',
      'M12.500 24.500c0-4 3-6 7.500-6s7.800 2.200 7.500 5.700c-.300 3-3.500 4-7.500 4s-7.500-.900-7.500-3.700z',
      'M17 23.600c0-1.500 1.200-2.300 3-2.300s3.100.900 3 2.200c-.100 1.200-1.400 1.600-3 1.600s-3-.400-3-1.500z',
    ];
    const outer = 'M4 24C3 14 11 9 21 10s16 6 15 14-8 11-17 11S5 32 4 24z';
    const use = n === 1 ? [rings[0]] : n === 2 ? [rings[0].replace(/27/, '32').replace(/27/, '32'), rings[1]]
      : n === 3 ? [rings[2]] : n === 4 ? [rings[2], rings[3]] : [outer, rings[2], rings[3], rings[4]];
    return '<svg viewBox="0 0 40 40" aria-hidden="true">' + use.map((d) => '<path d="' + d + '"/>').join('') + '</svg>';
  }

  function create(ctx, lifeApi) {
    const { esc } = ctx;
    const E = () => ctx.engine || window.BelaLifeEngine;
    const q = (sel, el) => el.querySelector(sel);
    const qa = (sel, el) => Array.from(el.querySelectorAll(sel));

    /* ---------- dates in words ---------- */
    const parse = (key) => { const p = String(key).split('-').map(Number); return new Date(p[0], p[1] - 1, p[2], 12); };
    const longDate = (key) => { const d = parse(key); return DAY_NAMES[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()]; };
    const shortDate = (key) => { const d = parse(key); return d.getDate() + ' ' + MONTHS[d.getMonth()].slice(0, 3); };
    const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');
    const num = (v) => { const n = parseFloat(String(v).replace(',', '.')); return isFinite(n) ? n : null; };
    const show = (n) => (ctx.fmtNum ? ctx.fmtNum(n) : String(n));

    /* ---------- the stage: one sheet, many steps ---------- */
    let stepBack = null;
    function stage(title, steps, opt) {
      let at = Math.min((opt && opt.at) || 0, steps.length - 1);
      ctx.openSheet(title, '<div class="flw"></div>', (body) => {
        const sheet = body.closest('.sheet');
        if (sheet) sheet.classList.add('flw-sheet');
        const root = q('.flw', body);
        const head = sheet && q('.sheet-head', sheet);
        let back = null;
        if (head && steps.length > 1) {
          back = document.createElement('button');
          back.className = 'icon-btn flw-back';
          back.type = 'button';
          back.setAttribute('aria-label', 'Back');
          back.innerHTML = BACK;
          back.addEventListener('click', () => { ctx.haptic('tap'); go(at - 1); });
          head.insertBefore(back, head.firstChild);
        }
        if (sheet) keepAboveKeyboard(sheet, body);
        /* The phone's back button is the arrow: one step back, and only from
           the first step does it leave the sheet. The app asks through
           handleBack before it would close the whole thing. */
        stepBack = () => {
          if (!body.isConnected || !body.closest('#sheetRoot')) return false;
          if (at < 1 || (sheet && sheet.classList.contains('is-arrival'))) return false;
          history.pushState({ t: 'sheet' }, '');
          go(at - 1);
          return true;
        };

        function go(i, plain) {
          if (i >= steps.length || i < 0) return;
          const dir = plain ? '' : i > at ? ' is-next' : ' is-prev';
          at = i;
          if (opt && opt.onStep) opt.onStep(i);
          const step = steps[i]();
          if (document.activeElement && body.contains(document.activeElement)) document.activeElement.blur();
          root.innerHTML =
            (steps.length > 1 ? '<div class="flw-prog" role="img" aria-label="Step ' + (i + 1) + ' of ' + steps.length + '">' +
              steps.map((_, k) => '<i class="' + (k <= i ? 'is-on' : '') + '"></i>').join('') + '</div>' : '') +
            '<div class="flw-step' + dir + '">' +
              (step.q ? '<h2 class="flw-q" tabindex="-1">' + esc(step.q) + '</h2>' : '') +
              (step.sub ? '<p class="flw-sub">' + esc(step.sub) + '</p>' : '') + step.html +
            '</div>' +
            '<div class="flw-foot">' +
              '<button type="button" class="btn btn-primary" data-next>' + esc(step.next || 'Continue') + '</button>' +
              (step.alt ? '<button type="button" class="flw-alt" data-alt>' + esc(step.alt) + '</button>' : '') +
            '</div>';
          body.scrollTop = 0;
          if (back) back.classList.toggle('is-off', i === 0);
          const h = q('.flw-q', root);
          if (h && !plain) h.focus({ preventScroll: true });
          const nav = { next: () => go(at + 1), go, root };
          if (step.wire) step.wire(root, nav);
          /* a double tap must not save twice */
          let used = false;
          const once = (fn) => () => { if (used) return; ctx.haptic('tap'); if (fn(nav) !== false) used = true; };
          q('[data-next]', root).addEventListener('click', once(step.onNext || nav.next));
          const alt = q('[data-alt]', root);
          if (alt) alt.addEventListener('click', once(step.onAlt || nav.next));
        }
        go(at, true);
      });
    }

    /* Where the web view does not shrink for the keyboard, the sheet has to
       lift itself, or the line being typed sits underneath it. */
    function keepAboveKeyboard(sheet, body) {
      const vv = window.visualViewport;
      const fit = () => {
        if (!sheet.isConnected) { if (vv) vv.removeEventListener('resize', fit); return; }
        const hidden = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
        sheet.style.marginBottom = hidden > 80 ? hidden + 'px' : '';
        sheet.style.height = hidden > 80 ? Math.max(260, vv.height - 14) + 'px' : '';
        sheet.classList.toggle('is-typing', hidden > 80);
      };
      if (vv) vv.addEventListener('resize', fit);
      body.addEventListener('focusin', (e) => {
        if (!e.target.matches('input, textarea')) return;
        setTimeout(() => { if (e.target.isConnected) e.target.scrollIntoView({ block: 'center', behavior: ctx.reducedMotion() ? 'auto' : 'smooth' }); }, 260);
      });
      /* Enter means "done with this line", not a dead key */
      body.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && e.target.matches('input, textarea') && !e.isComposing) { e.preventDefault(); e.target.blur(); }
      });
    }

    /* a writing line that grows with what is typed */
    function growing(el) {
      const fit = () => { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; };
      el.addEventListener('input', fit);
      fit();
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (el.isConnected) fit(); });
    }
    const line = (id, value, ph, label, big) =>
      '<textarea id="' + id + '" class="flw-line' + (big ? ' is-big' : '') + '" rows="1" maxlength="160" autocomplete="off" placeholder="' + esc(ph) + '" aria-label="' + esc(label) + '">' + esc(value || '') + '</textarea>';
    const fills = (list, current) => '<div class="flw-fills">' + list.map((t) =>
      '<button type="button" class="flw-fill' + (t === current ? ' is-on' : '') + '" data-fill="' + esc(t) + '">' + esc(t) + '</button>').join('') + '</div>';

    function wireFills(scope, input, set) {
      const mark = () => qa('[data-fill]', scope).forEach((b) => b.classList.toggle('is-on', b.dataset.fill === input.value.trim()));
      qa('[data-fill]', scope).forEach((b) => b.addEventListener('click', () => {
        input.value = input.value.trim() === b.dataset.fill ? '' : b.dataset.fill;
        ctx.haptic('tick');
        input.dispatchEvent(new Event('input'));
      }));
      input.addEventListener('input', () => { set(input.value.trim()); mark(); });
    }

    /* ---------- the map ---------- */
    function mapData(S, season) {
      const t = E().trail(S) || { days: [], camps: [] };
      let today = t.days.findIndex((d) => d.state === 'today');
      if (today < 0) today = t.days.length && t.days[0].state === 'future' ? -1 : t.days.length;
      return { seed: season.seed, weeks: season.weeks, days: t.days, camps: t.camps, today, view: 'full' };
    }

    /* ---------- finishing a climb ----------
       The old one is kept whole: its days, its figures and its own mountain. */
    function archive(life, S) {
      const s = E().season(life, S.today);
      if (!s) return;
      if (s.state !== 'before') {
        const record = E().archive(S);
        const reached = life.goals.filter((g) => !g.archived && (g.doneAt || (E().goal(S, g) || {}).reached));
        life.past = (life.past || []).filter((p) => p.id !== s.id);
        if (record) life.past.push(record);
        reached.forEach((g) => { g.doneAt = g.doneAt || Date.now(); g.archived = true; });
      }
      life.season = null;
    }

    /* ================= start ================= */
    let draft = null;

    function startDays(S) {
      const e = E(), t = S.today, y = Number(t.slice(0, 4));
      const out = [];
      const add = (key, name) => { if (!out.some((d) => d.key === key)) out.push({ key, name }); };
      const newYear = t.slice(5) === '01-01' ? t : (y + 1) + '-01-01';
      const near = e.diffDays(t, newYear);
      if (near >= 0 && near <= 21) add(newYear, near === 0 ? 'Today, the first' : 'New Year’s Day');
      add(t, 'Today');
      const m = e.mondayOf(t);
      if (m !== t) add(e.addDays(m, 7), 'Monday');
      const first = t.slice(5, 7) === '12' ? (y + 1) + '-01-01' : y + '-' + String(Number(t.slice(5, 7)) + 1).padStart(2, '0') + '-01';
      if (e.diffDays(t, first) <= 7) add(first, 'The first of the month');
      return out;
    }

    /* a goal the last climb already reached goes with it, not into the next one */
    function filed(S, g) {
      const s = E().season(ctx.life(), S.today);
      return !!s && s.state !== 'before' && !!(E().goal(S, g) || {}).reached;
    }
    /* goals can be edited, finished or deleted while a half-filled start waits */
    function refreshKept(d, S) {
      const live = ctx.life().goals.filter((g) => !g.archived && !g.doneAt && !filed(S, g));
      d.goals = d.goals.filter((x) => !x.existing || live.some((g) => g.id === x.g.id));
      d.goals.forEach((x) => { if (x.existing && !x.edited) x.g = Object.assign({}, live.find((g) => g.id === x.g.id)); });
      live.forEach((g) => { if (!d.goals.some((x) => x.existing && x.g.id === g.id)) d.goals.unshift({ g: Object.assign({}, g), on: d.goals.filter((x) => x.on).length < MAX_GOALS, existing: true }); });
      d.sized = '';
      /* the vision may have been rewritten on its own page meanwhile; only what
         was typed here is kept over it */
      const v = ctx.life().vision;
      ['statement', 'why'].forEach((k) => { if (d[k] === d.from[k]) d[k] = v[k] || ''; d.from[k] = v[k] || ''; });
    }

    function newDraft(S) {
      const life = ctx.life();
      /* what was not finished last time is still his: it comes first, already chosen */
      const kept = life.goals.filter((g) => !g.archived && !g.doneAt)
        .filter((g) => !filed(S, g))
        .map((g, i) => ({ g: Object.assign({}, g), on: i < MAX_GOALS, existing: true }));
      return {
        step: 0, today: S.today, seed: Math.floor(Math.random() * 1e9) + 1,
        statement: life.vision.statement || '', why: life.vision.why || '',
        weeks: 12, start: startDays(S)[0].key,
        goals: kept, sized: '',
        task: '', obstacle: '', plan: '',
        from: { statement: life.vision.statement || '', why: life.vision.why || '' },
      };
    }

    /* The suggestions are counted for a length and a first day, so they are
       asked for again when either changes. Whatever he ticked or typed over
       stays the way he left it. */
    function sizeGoals(d, S) {
      const key = d.start + '/' + d.weeks;
      if (d.sized === key) return;
      d.sized = key;
      const life = Object.assign({}, S.life, { season: { id: 'draft', name: '', start: d.start, weeks: d.weeks, seed: 1 } });
      const same = (a, b) => a.metric === b.metric && (a.ref || null) === (b.ref || null);
      const mine = d.goals.filter((x) => x.existing || x.own || x.edited);
      const fresh = (E().suggestGoals(Object.assign({}, S, { life })) || []).filter((g) => !mine.some((x) => same(x.g, g)))
        .map((g) => ({ g: Object.assign({}, g), on: d.goals.some((x) => x.on && same(x.g, g)) }));
      const rank = (x) => (x.existing ? 0 : x.own ? 2 : 1);
      d.goals = mine.concat(fresh).sort((a, b) => rank(a) - rank(b));
      d.goals.forEach((x) => { const n = weekly(x); if (n && x.edited) x.g.target = n * d.weeks; });
    }
    /* "4 times a week" is how he thinks of it; the season's total is ours to work out */
    const WEEKLY = /(\d+)( times? a week)$/;
    const weekly = (x) => { const m = !x.existing && WEEKLY.exec(x.g.title); return m ? Number(m[1]) : 0; };

    function openStart() {
      const S = ctx.snapshot();
      if (!draft || draft.today !== S.today) draft = newDraft(S); else refreshKept(draft, S);
      const d = draft;
      const e = E();
      const chosen = () => d.goals.filter((x) => x.on);
      const lastDay = () => e.addDays(d.start, d.weeks * 7 - 1);
      /* The mountain itself, unwalked, wherever a step leaves room for it. It
         is the one he is about to be given, so the last page only lights it. */
      const ground = (root) => {
        const el = q('.flw-ground', root);
        if (!el || el.parentNode.clientHeight < 110) return;
        const season = { id: 'draft', name: '', start: e.addDays(S.today, 1), weeks: d.weeks, seed: d.seed };
        mountMap(el, Object.assign({}, S, { life: Object.assign({}, S.life, { season }) }), season);
      };

      const who = () => ({
        q: 'Who are you becoming?',
        sub: 'One sentence. It sits at the top of the mountain.',
        html: line('lfVision', d.statement, 'Someone who …', 'Who are you becoming?', true) +
          '<div class="micro flw-or">Or start from one of these</div>' + fills(VISIONS, d.statement) +
          '<div class="flw-low"><div class="flw-ground" aria-hidden="true"></div><div class="flw-more" id="lfWhy"><div class="micro">Why it matters to you</div>' +
            line('lfWhyIn', d.why, 'Only you will read this', 'Why it matters to you') + '</div></div>',
        alt: d.statement ? '' : 'Decide this later',
        wire(root) {
          const input = q('#lfVision', root), more = q('#lfWhy', root), why = q('#lfWhyIn', root);
          const alt = q('[data-alt]', root);
          const sync = () => { more.classList.toggle('is-on', !!d.statement); if (alt) alt.classList.toggle('is-gone', !!d.statement); };
          wireFills(root, input, (v) => { d.statement = v; sync(); });
          why.addEventListener('input', () => { d.why = why.value.trim(); });
          sync(); growing(input); growing(why); ground(root);
        },
      });

      const peaks = { 4: 'M2 34 L14 25 L20 28 L30 18 L41 29 L58 34', 8: 'M2 34 L12 26 L18 28 L31 12 L38 20 L43 18 L58 34', 12: 'M2 34 L10 27 L16 29 L31 4 L38 15 L43 12 L58 34' };
      const when = () => ({
        q: 'How long is the climb?',
        sub: 'One step a day. Every seven steps there is a camp.',
        html: '<div class="flw-lens" role="radiogroup" aria-label="Length">' + [4, 8, 12].map((w) =>
          '<button type="button" class="flw-len" role="radio" data-w="' + w + '"><svg viewBox="0 0 60 38" aria-hidden="true"><path d="' + peaks[w] + '"/></svg><b>' + w + '</b><span>weeks</span></button>').join('') + '</div>' +
          '<div class="micro flw-or">First step</div><div class="flw-days" role="radiogroup" aria-label="First day">' + startDays(S).map((x) =>
          '<button type="button" class="flw-day" role="radio" data-d="' + x.key + '"><i class="flw-radio"></i><span>' + esc(x.name) + '</span><em>' + esc(longDate(x.key)) + '</em></button>').join('') + '</div>' +
          '<p class="flw-sum" aria-live="polite"></p>',
        wire(root) {
          const sync = () => {
            qa('[data-w]', root).forEach((b) => { const on = Number(b.dataset.w) === d.weeks; b.classList.toggle('is-on', on); b.setAttribute('aria-checked', on); });
            qa('[data-d]', root).forEach((b) => { const on = b.dataset.d === d.start; b.classList.toggle('is-on', on); b.setAttribute('aria-checked', on); });
            q('.flw-sum', root).innerHTML = '<b>' + d.weeks * 7 + '</b> steps. You reach the summit on <b>' + esc(longDate(lastDay())) + '</b>.';
          };
          qa('[data-w]', root).forEach((b) => b.addEventListener('click', () => { d.weeks = Number(b.dataset.w); ctx.haptic('tick'); sync(); }));
          qa('[data-d]', root).forEach((b) => b.addEventListener('click', () => { d.start = b.dataset.d; ctx.haptic('tick'); sync(); }));
          sync();
        },
      });

      const goalRow = (x, i) => {
        const per = weekly(x);
        const hasTarget = x.g.metric !== 'done' && x.g.target != null;
        return '<div class="flw-goal' + (x.on ? ' is-on' : '') + '" data-i="' + i + '">' +
          '<button type="button" class="flw-goal-main" aria-pressed="' + x.on + '"><i class="flw-check">' + TICK + '</i><span><b>' + esc(x.g.title).replace(/(\d) (kg|lb)$/, '$1\u00a0$2') + '</b>' +
          (x.existing ? '<em>Carried on from before</em>' : x.g.reason ? '<em>' + esc(x.g.reason).replace(/(\d) (kg|lb)\b/g, '$1\u00a0$2') + '</em>' : '') + '</span></button>' +
          (hasTarget ? '<label class="flw-target"><input type="text" inputmode="decimal" value="' + esc(String(per || x.g.target)) + '" aria-label="Target for ' + esc(x.g.title) + '"><span>' + esc(per ? 'a week' : x.g.unit || '') + '</span></label>' : '') +
          '</div>';
      };
      const what = () => sizeGoals(d, S) || ({
        q: 'What are your goals?',
        sub: 'Up to three. Most of these fill in on their own from what you log.',
        html: '<div class="flw-goals"></div>' +
          '<div class="flw-own"><input type="text" id="lfOwn" maxlength="80" autocomplete="off" placeholder="Something of your own" aria-label="Your own goal"><button type="button" class="flw-add" id="lfAdd">Add</button></div>' +
          '<p class="flw-hint" id="lfOwnHint" hidden>It is easier to do something than to not do it. What will you do instead?</p>',
        next: 'Continue',
        wire(root) {
          const list = q('.flw-goals', root), own = q('#lfOwn', root), hint = q('#lfOwnHint', root), next = q('[data-next]', root);
          const label = () => { const n = chosen().length; next.textContent = n ? 'Continue with ' + plural(n, 'goal') : 'Continue without a goal'; };
          const draw = () => {
            list.innerHTML = d.goals.map(goalRow).join('');
            qa('.flw-goal', list).forEach((row) => {
              const x = d.goals[Number(row.dataset.i)];
              q('.flw-goal-main', row).addEventListener('click', () => {
                if (!x.on && chosen().length >= MAX_GOALS) { ctx.haptic('warn'); ctx.toast('Three is enough for one climb'); return; }
                x.on = !x.on; ctx.haptic('tick');
                row.classList.toggle('is-on', x.on);
                q('.flw-goal-main', row).setAttribute('aria-pressed', x.on);
                label();
              });
              const t = q('input', row);
              if (t) t.addEventListener('change', () => {
                const v = num(t.value);
                const per = weekly(x);
                if (v == null || v <= 0) { t.value = String(per || x.g.target); return; }
                x.edited = true;
                if (per) {
                  const n = Math.min(7, Math.max(1, Math.round(v)));
                  t.value = String(n);
                  x.g.title = x.g.title.replace(WEEKLY, n + (n === 1 ? ' time a week' : ' times a week'));
                  x.g.target = n * d.weeks;
                  q('b', row).textContent = x.g.title;
                  return;
                }
                /* the title often says the number, so the two move together */
                const old = [show(x.g.target), String(x.g.target)].find((s) => x.g.title.split(/\s+/).includes(s));
                if (old) x.g.title = x.g.title.split(/(\s+)/).map((w) => (w === old ? show(v) : w)).join('');
                x.g.target = v;
                q('b', row).textContent = x.g.title;
              });
            });
            label();
          };
          const add = () => {
            const title = own.value.trim();
            if (!title) { own.focus(); return false; }
            const full = chosen().length >= MAX_GOALS;
            d.goals.push({ g: { title, area: 'mind', metric: 'done', ref: null, start: 0, target: 1, unit: '' }, on: !full, own: true });
            own.value = ''; hint.hidden = true;
            if (full) ctx.toast('Added. Untick one to make room for it');
            ctx.haptic('tick'); draw();
          };
          own.addEventListener('input', () => { hint.hidden = !AVOIDS.test(own.value); });
          own.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); ev.stopPropagation(); add(); } });
          q('#lfAdd', root).addEventListener('click', add);
          draw();
        },
        onNext(nav) {
          /* typed but not added still counts as meant */
          const own = q('#lfOwn', nav.root);
          if (own.value.trim()) q('#lfAdd', nav.root).click();
          nav.next();
        },
      });

      const first = () => {
        const goal = chosen()[0];
        const running = e.season(ctx.life(), S.today);
        /* each idea belongs to a goal he has just ticked, and the task keeps that tie */
        const lower = (t) => t[0].toLowerCase() + t.slice(1);
        const ideasFor = (g) => ({
          weight: ['Weigh in before breakfast', 'Decide what dinner is before I am hungry'],
          e1rm: ['Put ' + S.exName(g.ref) + ' first in the next session', 'Film one heavy set and look at it'],
          workouts: ['Pack the gym bag the night before', 'Pick the days I train this week'],
          protein: ['Buy protein for the whole week', 'Cook enough for two days'],
          habit: ['Choose a fixed time: ' + S.habitName(g.ref), 'Do ' + S.habitName(g.ref) + ' for five minutes'],
          focus: ['One 25-minute focus session', 'Clear the desk for tomorrow'],
          number: ['Write down where it stands now', 'Spend ten minutes on it'],
          tasks: ['Write down the first three steps', 'Do the smallest of them'],
          done: ['Ten minutes on it: ' + lower(g.title), 'Write down the first three steps'],
        }[g.metric] || []);
        const mine = chosen().map((x, i) => ideasFor(x.g).map((t) => ({ t, i })));
        const ideas = mine.map((x) => x[0]).concat(mine.map((x) => x[1])).filter(Boolean)
          .filter((x, i, all) => all.findIndex((y) => y.t === x.t) === i);
        const list = ideas.length ? ideas.slice(0, 3).map((x) => x.t) : ['Pack the gym bag the night before', 'Go to bed on time', 'Take a ten-minute walk'];
        /* an idea taken from goals he has since changed goes too; his own words stay */
        if (d.idea && !list.includes(d.idea)) { if (d.task === d.idea) d.task = ''; d.idea = ''; }
        const tie = () => { const x = ideas.find((y) => y.t === d.task); d.idea = list.includes(d.task) ? d.task : ''; d.taskGoal = x ? x.i : 0; };
        return {
          q: 'What is the first step?',
          sub: 'Small enough that it is hard to say no to.',
          html: line('lfTask', d.task, 'One small thing', 'First task', true) + fills(list, d.task) +
            (goal ? '<div class="flw-ifthen"><div class="micro">And when it gets hard</div>' +
              (chosen().length > 1 ? '<p class="flw-for">For ' + esc(goal.g.title) + '</p>' : '') +
              '<div class="flw-obs">' + OBSTACLES.map((o) => '<button type="button" class="flw-chip" data-o="' + esc(o[0]) + '">' + esc(o[0][0].toUpperCase() + o[0].slice(1)) + '</button>').join('') + '</div>' +
              '<div class="flw-sentence"><span>If</span>' + line('lfObs', d.obstacle, 'something gets in the way', 'If this happens') +
              '<span>then I will</span>' + line('lfPlan', d.plan, 'do a smaller version', 'Then I will') + '</div></div>' : '') +
            (running && running.state === 'active' ? '<p class="flw-hint">The climb you are on now moves to past climbs, with everything on it.</p>' : '') +
            '<div class="flw-low"><div class="flw-ground" aria-hidden="true"></div></div>',
          next: 'Start the climb',
          wire(root) {
            const task = q('#lfTask', root);
            wireFills(root, task, (v) => { d.task = v; tie(); });
            growing(task); ground(root);
            if (!goal) return;
            const obs = q('#lfObs', root), plan = q('#lfPlan', root);
            const mark = () => qa('[data-o]', root).forEach((b) => b.classList.toggle('is-on', b.dataset.o === d.obstacle));
            obs.addEventListener('input', () => { d.obstacle = obs.value.trim(); mark(); });
            plan.addEventListener('input', () => { d.plan = plan.value.trim(); });
            growing(obs); growing(plan);
            qa('[data-o]', root).forEach((b) => b.addEventListener('click', () => {
              const o = OBSTACLES.find((x) => x[0] === b.dataset.o);
              const mine = d.plan && !OBSTACLES.some((x) => x[1] === d.plan);   // his own words are never replaced
              obs.value = o[0]; if (!mine) plan.value = o[1];
              ctx.haptic('tick');
              obs.dispatchEvent(new Event('input')); plan.dispatchEvent(new Event('input'));
            }));
            mark();
          },
          onNext(nav) { commitStart(d); arrive(nav.root); },
        };
      };

      stage(ctx.life().past.length ? 'A new climb' : 'Your climb', [who, when, what, first], { at: d.step, onStep: (i) => { d.step = i; } });
    }

    function commitStart(d) {
      const S = ctx.snapshot();
      const life = ctx.life();
      const now = Date.now();
      archive(life, S);
      if (d.statement !== life.vision.statement || d.why !== life.vision.why) {
        life.vision = Object.assign({}, life.vision, { statement: d.statement, why: d.why, at: now });
      }
      const year = d.start.slice(0, 4), m = Number(d.start.slice(5, 7));
      life.season = {
        id: ctx.uid(), name: ['Winter', 'Spring', 'Summer', 'Autumn'][Math.floor((m % 12) / 3)] + ' ' + year,
        start: d.start, weeks: d.weeks, seed: d.seed,
      };
      const end = E().addDays(d.start, d.weeks * 7 - 1);
      const have = (x) => life.goals.find((g) => g.id === x.g.id);
      const goals = d.goals.filter((x) => x.on && (!x.existing || have(x))).map((x) => (x.existing
        ? Object.assign({}, have(x), { title: x.g.title, target: x.g.target, due: have(x).due && have(x).due > d.start ? have(x).due : end })
        : { id: ctx.uid(), title: x.g.title, area: x.g.area || 'body', metric: x.g.metric, ref: x.g.ref == null ? null : x.g.ref,
            start: x.g.start == null ? null : x.g.start, target: x.g.target, unit: x.g.unit || '', value: x.g.value == null ? null : x.g.value,
            due: end, obstacle: '', plan: '', createdAt: now, doneAt: null, archived: false }));
      if (goals[0]) {
        if (d.obstacle) goals[0].obstacle = d.obstacle;
        if (d.plan) goals[0].plan = d.plan;
      }
      /* the chosen ones lead; anything else he had stays behind them, under Later */
      const ids = goals.map((g) => g.id);
      life.goals = goals.concat(life.goals.filter((g) => !ids.includes(g.id)));
      if (d.task) {
        life.tasks.push({ id: ctx.uid(), title: d.task, goalId: (goals[d.taskGoal || 0] || goals[0] || { id: null }).id, date: d.start, key: true, doneAt: null, createdAt: now });
      }
      draft = null;
      ctx.save(); ctx.render();
    }

    /* The one quiet moment: the mountain he has just made, his sentence, and
       the day it begins. */
    function arrive(root) {
      const S = ctx.snapshot(), life = ctx.life(), s = E().season(life, S.today);
      const sheet = root.closest('.sheet');
      if (sheet) sheet.classList.add('is-arrival');
      root.innerHTML = '<div class="flw-arrive"><div class="flw-map" aria-hidden="true"></div>' +
        '<div class="flw-arrive-text"><div class="micro">' + esc(s.name + ' · ' + s.weeks + ' weeks') + '</div>' +
        '<h2 class="flw-q" tabindex="-1">' + esc(life.vision.statement || 'The way up starts here') + '</h2>' +
        '<p class="flw-sub">' + esc(s.state === 'before' ? 'Your first step is on ' + longDate(s.start) + '.' : 'Today is the first of ' + s.total + ' steps.') + '</p></div></div>' +
        '<div class="flw-foot"><button type="button" class="btn btn-primary" data-go>' + (s.state === 'before' ? 'See the mountain' : 'Take the first step') + '</button></div>';
      const body = root.closest('.sheet-body');
      if (body) body.scrollTop = 0;
      q('.flw-q', root).focus({ preventScroll: true });
      ctx.haptic('done');
      const map = mountMap(q('.flw-map', root), S, s);
      q('[data-go]', root).addEventListener('click', () => { if (map) map.destroy(); ctx.closeSheet(); ctx.goPage(); });
    }

    function mountMap(el, S, season) {
      if (!window.BelaAscent || !el) return null;
      try {
        const v = window.BelaAscent.mount(el, mapData(S, season), { interactive: false, view: 'full', reducedMotion: true });   // drawn once, then at rest
        /* closed any other way than by its button, it still has to let go */
        const seen = new MutationObserver(() => { if (!el.isConnected) { seen.disconnect(); v.destroy(); } });
        const host = document.getElementById('sheetRoot');
        if (host) seen.observe(host, { childList: true, subtree: true });
        return { destroy() { seen.disconnect(); v.destroy(); } };
      } catch (err) { return null; }   // the words stand on their own without a picture
    }

    /* ================= closing a day ================= */
    function dayFacts(S, key) {
      const y = S.day(key) || {}, out = [];
      if (y.trained) out.push([y.workoutName || 'Workout', 'done']);
      else if (y.rest) out.push(['Rest day', 'taken']);
      if (y.logged && y.protein) out.push([show(Math.round(y.protein)) + ' g protein', y.proteinOk ? 'on target' : '']);
      const due = (y.habits || []).filter((h) => h.due), did = due.filter((h) => h.done);
      if (due.length) out.push([did.length + ' of ' + plural(due.length, 'habit'), '']);
      const tasks = ctx.life().tasks.filter((t) => t.doneAt && ctx.dateKey(new Date(t.doneAt)) === key);
      tasks.slice(0, 2).forEach((t) => out.push([t.title, 'done']));
      return out;
    }

    /* Half-written words wait here. A draft nobody touched is dropped, so what
       has been saved since (here, or on the PC) is never written over. */
    const open = {};
    function draftOf(k, fresh) {
      const was = JSON.stringify(fresh), d = open[k];
      const same = d && JSON.stringify(Object.assign({}, d, { step: fresh.step, was: undefined })) === d.was;
      if (d && !same) return d;
      open[k] = fresh; fresh.was = was;
      return fresh;
    }
    function openReflect(key) {
      const S = ctx.snapshot();
      key = key || S.today;
      const old = ctx.life().reflections[key] || {};
      const isToday = key === S.today;
      /* half-written and closed: it is still there when he comes back */
      const k = 'day ' + key, d = draftOf(k, { mood: old.mood || 0, line: old.line || '' });
      let mood = d.mood;
      stage(isToday ? 'Close the day' : longDate(key), [() => {
        const facts = dayFacts(S, key);
        const count = (E().score(S, key) || {}).items || {};   // things, not the weights they carry
        return {
          q: isToday ? 'How was today?' : 'How was it?',
          html: '<div class="flw-moods" role="radiogroup" aria-label="How the day felt">' + MOODS.map((m, i) =>
            '<button type="button" class="flw-mood" role="radio" data-m="' + (i + 1) + '">' + moodGlyph(i + 1) + '<span>' + m + '</span></button>').join('') + '</div>' +
            '<div class="micro flw-or">One line about it</div>' +
            line('lfLine', d.line, 'What stayed with you', 'One line about the day', true) +
            (facts.length ? '<div class="flw-facts"><div class="micro">Already in the log' + (count.total ? '<span>' + count.done + ' of ' + count.total + ' done</span>' : '') + '</div>' +
              facts.map((f) => '<div class="flw-fact"><span>' + esc(f[0]) + '</span><em>' + esc(f[1]) + '</em></div>').join('') + '</div>'
              : '<p class="flw-hint">Nothing logged ' + (isToday ? 'today' : 'that day') + '. That is fine. The path is still where you left it.</p>'),
          next: isToday ? 'Close the day' : 'Save',
          wire(root) {
            const sync = () => qa('[data-m]', root).forEach((b) => { const on = Number(b.dataset.m) === mood; b.classList.toggle('is-on', on); b.setAttribute('aria-checked', on); });
            qa('[data-m]', root).forEach((b) => b.addEventListener('click', () => { mood = d.mood = Number(b.dataset.m) === mood ? 0 : Number(b.dataset.m); ctx.haptic('tick'); sync(); }));
            const text = q('#lfLine', root);
            text.addEventListener('input', () => { d.line = text.value; });
            growing(text); sync();
          },
          onNext(nav) {
            const text = q('#lfLine', nav.root).value.trim();
            delete open[k];
            ctx.closeSheet();
            if (mood === (old.mood || 0) && text === (old.line || '')) return;
            ctx.undoable(isToday ? 'Day closed' : 'Saved', () => {
              const life = ctx.life();
              if (!mood && !text) delete life.reflections[key];
              else life.reflections[key] = { mood: mood || null, line: text, at: Date.now() };
            });
          },
        };
      }]);
    }

    // "78.3 of 75 kg" reads backwards on the way down
    function standing(g, r) { return g.metric === 'weight' && !r.reached ? String(r.text || '').replace(/^(\S+) of \S+ (.+)$/, '$1 $2 now') : r.text || ''; }

    /* ================= looking back on a week ================= */
    function reviewMonday(S) {
      const m = E().mondayOf(S.today);
      return m === S.today ? E().addDays(m, -7) : m;   // on Monday the week to look at is the one that just ended
    }

    /* the same four marks the map uses: size and fill, never colour */
    function dayMark(S, key) {
      const v = (E().score(S, key) || {}).value, y = S.day(key) || {};
      const cls = key > S.today ? 'is-future' : y.rest && !y.trained ? 'is-rest' : !v ? 'is-none' : v < 0.4 ? 'is-s' : v <= 0.75 ? 'is-m' : 'is-l';
      return '<span class="flw-dm ' + cls + '"><i></i><em>' + DAY_NAMES[parse(key).getDay()][0] + '</em></span>';
    }

    function openReview(monday) {
      const S = ctx.snapshot(), e = E();
      /* a week that only began today has nothing to look back on yet */
      if (!monday || monday === S.today) monday = reviewMonday(S);
      const w = e.week(S, monday) || {};
      const old = ctx.life().reviews[monday] || {};
      const next = e.addDays(monday, 7);
      const id = 'week ' + monday;
      const r = draftOf(id, { step: 0, win: old.win || '', lesson: old.lesson || '', focus: old.focus || '', tasks: ['', '', ''] });
      const keys = [0, 1, 2, 3, 4, 5, 6].map((i) => e.addDays(monday, i));
      const suggestion = w.suggestion && typeof w.suggestion === 'object' ? w.suggestion.text || w.suggestion.title || '' : w.suggestion || '';

      /* One suggestion, not a list: what the coach would change first, or
         failing that whatever cost this week the most. */
      const coach = ctx.coachFocus ? ctx.coachFocus() : null;
      const tip = coach && coach.title ? { from: 'The coach suggests', title: coach.title, body: coach.body || '' }
        : suggestion ? { from: 'From your log', title: suggestion, body: '' } : null;

      /* Where each goal stood the evening before the week and where it stands
         at its end; both are read from the same log, so nothing is stored. */
      const movement = () => {
        const sun = e.addDays(monday, 6), end = sun < S.today ? sun : S.today, life = ctx.life();
        const at = (g, day) => (e.goal(Object.assign({}, S, { today: day }), g) || {}).current;
        return life.goals.filter((g) => !g.archived && (!g.doneAt || ctx.dateKey(new Date(g.doneAt)) >= monday) && ctx.dateKey(new Date(g.createdAt || 0)) <= end).slice(0, MAX_GOALS).map((g) => {
          const now = e.goal(Object.assign({}, S, { today: end }), g) || {};
          const inWeek = (ms) => { const k = ms ? ctx.dateKey(new Date(ms)) : ''; return k >= monday && k <= end; };
          let by = null;
          if (g.metric === 'tasks') by = life.tasks.filter((t) => t.goalId === g.id && inWeek(t.doneAt)).length;
          else if (g.metric !== 'number' && g.metric !== 'done') { const was = at(g, e.addDays(monday, -1)); if (was != null && now.current != null) by = Math.round((now.current - was) * 10) / 10; }
          const unit = g.metric === 'weight' || g.metric === 'e1rm' ? ' ' + (g.unit || S.unit) : g.metric === 'focus' ? ' h' : '';
          const down = g.metric === 'weight' && g.start != null && g.target < g.start;
          const closer = by && (down ? by < 0 : by > 0);
          const word = g.doneAt || now.reached ? 'Reached' : by ? (by > 0 ? '+' : '\u2212') + show(Math.abs(by)) + unit : by === 0 ? 'No change' : '';
          return { title: g.title, text: standing(g, now), word, cls: g.doneAt || now.reached ? ' is-reached' : closer ? ' is-moved' : '' };
        });
      };

      const figures = () => {
        const goals = movement();
        const rows = [
          [w.workouts || 0, (w.workouts === 1 ? 'workout' : 'workouts')],
          [w.proteinDays || 0, (w.proteinDays === 1 ? 'day' : 'days') + ' with protein in'],
          w.habitPct != null ? [Math.round(w.habitPct <= 1 ? w.habitPct * 100 : w.habitPct) + '%', 'of habits kept'] : null,
          [w.tasksDone || 0, (w.tasksDone === 1 ? 'task' : 'tasks') + ' finished'],
        ].filter(Boolean);
        return {
          q: 'Your week',
          sub: shortDate(monday) + ' to ' + shortDate(e.addDays(monday, 6)),
          html: '<div class="flw-week">' + keys.map((k) => dayMark(S, k)).join('') + '</div>' +
            '<div class="flw-figs">' + rows.map((x) => '<div><b>' + esc(String(x[0])) + '</b><span>' + esc(x[1]) + '</span></div>').join('') + '</div>' +
            (goals.length ? '<div class="flw-facts flw-moves"><div class="micro">Your goals this week</div>' + goals.map((g) =>
              '<div class="flw-fact' + g.cls + '"><span>' + esc(g.title) + (g.text ? '<small>' + esc(g.text) + '</small>' : '') + '</span><em>' + esc(g.word) + '</em></div>').join('') + '</div>' : ''),
        };
      };
      const ask = (field, o) => () => ({
        q: o.q, sub: o.sub, html: line('lfAsk', r[field], o.ph, o.q, true) + (o.fills.length ? '<div class="micro flw-or">' + esc(o.or) + '</div>' + fills(o.fills, r[field]) : ''),
        alt: 'Skip',
        wire(root) { const i = q('#lfAsk', root); wireFills(root, i, (v) => { r[field] = v; }); growing(i); },
      });
      const wins = [];
      const names = Array.from(new Set(keys.map((k) => S.day(k)).filter((y) => y && y.trained && y.workoutName).map((y) => y.workoutName)));
      if (names.length) wins.push(names.length === 1 ? 'I did ' + names[0] : 'I trained ' + plural(w.workouts || names.length, 'time'));
      if (w.proteinDays >= 3) wins.push('Protein was in on ' + w.proteinDays + ' days');
      if (w.tasksDone) wins.push('I finished ' + plural(w.tasksDone, 'task'));
      wins.push('I kept going on a hard day');

      const ahead = () => ({
        q: 'What is next week about?',
        html: line('lfFocus', r.focus, 'One thing to hold on to', 'Focus for next week', true) +
          (tip ? '<div class="micro flw-or">' + esc(tip.from) + '</div><button type="button" class="flw-tip" data-fill="' + esc(tip.title) + '"><span><b>' + esc(tip.title) + '</b>' +
            (tip.body ? '<small>' + esc(tip.body) + '</small>' : '') + '</span><i class="flw-check">' + TICK + '</i></button>' : '') +
          '<div class="micro flw-or">Up to three tasks that matter</div><div class="flw-three">' +
          r.tasks.map((t, i) => '<label><i>' + (i + 1) + '</i><input type="text" maxlength="100" autocomplete="off" data-t="' + i + '" value="' + esc(t) + '" placeholder="' + ['The one that matters most', 'Another', 'And one more'][i] + '" aria-label="Task ' + (i + 1) + '"></label>').join('') + '</div>',
        next: 'Done',
        wire(root) {
          const f = q('#lfFocus', root);
          wireFills(root, f, (v) => { r.focus = v; }); growing(f);
          qa('[data-t]', root).forEach((i) => i.addEventListener('input', () => { r.tasks[Number(i.dataset.t)] = i.value.trim(); }));
        },
        onNext() {
          delete open[id];
          ctx.closeSheet();
          ctx.undoable('Week closed', () => {
            const life = ctx.life(), now = Date.now();
            life.reviews[monday] = { win: r.win, lesson: r.lesson, focus: r.focus, at: now };
            /* a week looked at late must not hand him tasks for a day already gone */
            const date = next < S.today ? S.today : next;
            r.tasks.filter(Boolean).forEach((title) => life.tasks.push({ id: ctx.uid(), title, goalId: null, date, key: true, doneAt: null, createdAt: now }));
          });
        },
      });

      stage('Weekly review', [
        figures,
        ask('win', { q: 'What went well?', sub: 'One thing is enough.', ph: 'I …', or: 'From your week', fills: wins.slice(0, 3) }),
        ask('lesson', { q: 'What got in the way?', sub: 'Just so next week can be planned around it.', ph: 'It was hard when …', or: 'Common ones', fills: ['Work ran late', 'Not enough sleep', 'I planned too much', 'Nothing much'] }),
        ahead,
      ], { at: r.step, onStep: (i) => { r.step = i; } });
    }

    /* ================= the summit ================= */

    /* A printed sheet rather than a results card: the map runs to the edges,
       his sentence is the title, and every day of the climb stands under it as
       one fine line, as tall as the day went. */
    function drawPoster(S, s, t, facts) {
      const W = 1080, H = 1350, M = 72, FONT = 'Inter, system-ui, sans-serif';
      const INK = '#f5f5f4', SOFT = 'rgba(245,245,244,.6)', FAINT = 'rgba(245,245,244,.2)';
      const title = ctx.life().vision.statement || s.name;
      const map = window.BelaAscent.poster(mapData(S, s), { w: W, h: 1080, title: '', sub: '', lines: [] });
      const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
      const g = cv.getContext('2d');
      g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
      g.drawImage(map, 0, -124);
      const type = (weight, size, space) => { g.font = weight + ' ' + size + 'px ' + FONT; if ('letterSpacing' in g) g.letterSpacing = (space || 0) + 'px'; };
      const wrap = (text, max) => String(text).split(/\s+/).reduce((rows, word) => {
        const last = rows[rows.length - 1], next = last ? last + ' ' + word : word;
        if (last && g.measureText(next).width > max) rows.push(word); else rows[rows.length - 1] = next;
        return rows;
      }, ['']);

      const base = H - M;
      /* figures along the foot, dates at the other end */
      type(600, 27);
      let x = M;
      facts.forEach((f) => {
        g.textAlign = 'left'; type(650, 27, -0.3); g.fillStyle = INK; g.fillText(String(f[0]), x, base); x += g.measureText(String(f[0])).width + 9;
        type(400, 27, -0.3); g.fillStyle = SOFT; g.fillText(f[1], x, base); x += g.measureText(f[1]).width + 36;
      });

      /* one line per day */
      const foot = base - 62, tall = 74, days = t.days, step = (W - 2 * M) / days.length, wide = Math.max(3, Math.min(7, step * 0.42));
      days.forEach((d, i) => {
        const v = d.state === 'future' ? 0 : d.value || 0, h = Math.max(5, tall * v);
        g.fillStyle = v ? 'rgba(245,245,244,' + (0.45 + 0.55 * v).toFixed(2) + ')' : FAINT;
        g.fillRect(M + i * step + (step - wide) / 2, foot - h, wide, h);
      });

      /* his sentence, as large as two lines allow */
      let size = 92, rows;
      do { size -= 4; type(700, size, -size * 0.04); rows = wrap(title, W - 2 * M); } while (rows.length > 2 && size > 48);
      rows = rows.slice(0, 3);
      let y = foot - tall - 52 - (rows.length - 1) * size * 1.06;
      const top = y - size;
      const fade = g.createLinearGradient(0, top - 140, 0, top - 40);
      fade.addColorStop(0, 'rgba(0,0,0,0)'); fade.addColorStop(1, '#000');
      g.fillStyle = fade; g.fillRect(0, top - 140, W, 110);
      g.fillStyle = '#000'; g.fillRect(0, top - 31, W, foot - tall - top + 20);
      type(500, 27, -0.3); g.fillStyle = SOFT;
      g.fillText(s.name, M, top - 14);
      g.textAlign = 'right';
      g.fillText(shortDate(s.start) + ' to ' + shortDate(s.end) + ' ' + s.end.slice(0, 4), W - M, top - 14);
      g.textAlign = 'left'; type(700, size, -size * 0.04); g.fillStyle = INK;
      rows.forEach((row) => { g.fillText(row, M - size * 0.04, y); y += size * 1.06; });
      return cv;
    }

    function openSeasonEnd() {
      const S = ctx.snapshot(), life = ctx.life(), e = E();
      const s = e.season(life, S.today);
      if (!s || s.state === 'before') { openStart(); return; }
      const t = e.trail(S);
      const walked = t.days.filter((d) => d.state !== 'future');
      let workouts = 0, protein = 0;
      walked.forEach((d) => { const y = S.day(d.key) || {}; if (y.trained) workouts++; if (y.proteinOk) protein++; });
      const tasks = life.tasks.filter((x) => { if (!x.doneAt) return false; const k = ctx.dateKey(new Date(x.doneAt)); return k >= s.start && k <= s.end; }).length;
      const goals = life.goals.filter((g) => !g.archived).map((g) => ({ g, r: e.goal(S, g) || {} }));
      const reached = goals.filter((x) => x.r.reached || x.g.doneAt);
      const camps = (t.camps || []).filter((c) => c.reached).length;
      const over = s.state === 'over';
      /* The headline is the strongest true thing: most days good, or if not,
         the days he trained. The other one is still in the figures below. */
      const mostly = t.won / Math.max(1, walked.length) >= 0.5 || !workouts;
      const goodDays = [t.won + ' of ' + walked.length, 'good days'], trained = [workouts, workouts === 1 ? 'day trained' : 'days trained'];
      const figs = [mostly ? trained : goodDays, [protein, 'days with protein in'], [tasks, tasks === 1 ? 'task finished' : 'tasks finished'], [camps + ' of ' + s.weeks, 'camps reached']];
      const facts = [mostly ? goodDays : trained, reached.length ? [reached.length, reached.length === 1 ? 'goal reached' : 'goals reached'] : null,
        camps ? [camps, camps === 1 ? 'camp reached' : 'camps reached'] : null, mostly ? trained : null, protein ? [protein, 'days with protein in'] : null]
        .filter((x) => x && x[0]).slice(0, 3);
      const poster = () => { try { return drawPoster(S, s, t, facts); } catch (err) { return null; } };

      stage(s.name || 'Your climb', [() => ({
        html: '<div class="flw-map is-end" aria-hidden="true"></div>' +
          '<div class="flw-end"><div class="micro">' + esc(shortDate(s.start) + ' to ' + shortDate(over ? s.end : S.today)) + '</div>' +
          '<h2 class="flw-big"><b>' + (mostly ? t.won : workouts) + '</b> ' + (mostly ? 'good days of ' + walked.length : trained[1]) + '</h2>' +
          (life.vision.statement ? '<p class="flw-say">' + esc(life.vision.statement) + '</p>' : '') + '</div>' +
          '<div class="flw-figs">' + figs.map((x) => '<div><b>' + esc(String(x[0])) + '</b><span>' + esc(x[1]) + '</span></div>').join('') + '</div>' +
          (goals.length ? '<div class="flw-facts"><div class="micro">Goals</div>' + goals.slice(0, 5).map((x) => {
            const ok = x.r.reached || x.g.doneAt;
            return '<div class="flw-fact' + (ok ? ' is-reached' : '') + '"><span>' + esc(x.g.title) + '</span><em>' + esc(ok ? 'Reached' : standing(x.g, x.r)) + '</em></div>';
          }).join('') + '</div>' : '') +
          (window.BelaAscent && window.BelaAscent.poster ? '<button type="button" class="btn btn-quiet flw-share">Share as a picture</button>' : ''),
        next: 'Start the next climb',
        alt: over ? 'File it under past climbs' : 'Keep climbing',
        wire(root) {
          root.closest('.sheet').classList.add('is-end');
          mountMap(q('.flw-map', root), S, s);
          const share = q('.flw-share', root);
          if (share) share.addEventListener('click', () => {
            const c = poster();
            if (c) ctx.shareCanvas(c, 'bela-climb-' + s.start + '.png', s.name); else ctx.toast('The picture could not be made');
          });
          if (over && reached.length && ctx.burst) setTimeout(() => { const m = q('.flw-map', root); if (m && m.isConnected && !ctx.reducedMotion()) ctx.burst(m, { count: 36 }); }, 500);
        },
        onNext() { openStart(); },   // the old climb is filed when the new one is saved, so backing out loses nothing
        onAlt() {
          ctx.closeSheet();
          if (over) ctx.undoable('Saved to past climbs', () => archive(ctx.life(), ctx.snapshot()));
        },
      })]);
    }

    /* ================= the one timely card ================= */
    function dueCard() {
      const S = ctx.snapshot(), life = ctx.life(), e = E();
      const s = e.season(life, S.today);
      let c = null;
      if (!s) {
        const near = startDays(S)[0].key.slice(5) === '01-01';
        c = near ? ['New year', 'What are you climbing towards?', 'Four short steps', openStart]
          : [life.past.length ? 'Next climb' : 'Start here', 'What are you climbing towards?', 'Four short steps', openStart];
      } else if (s.state === 'over') {
        c = ['The top', s.name + ' is complete', 'See what ' + plural(s.weeks, 'week') + ' came to', openSeasonEnd];
      } else if (s.state === 'active') {
        const dow = parse(S.today).getDay(), m = reviewMonday(S);
        const lived = e.addDays(m, 6) >= s.start;
        if (((dow === 0 && S.hour >= 17) || dow === 1) && lived && !life.reviews[m]) {
          c = ['Weekly review', 'Look back on the week', 'Two minutes, already filled in', () => openReview(m)];
        } else if (S.hour >= 20 && !life.reflections[S.today]) {
          c = ['This evening', 'Close the day', 'How it felt, and one line', () => openReflect(S.today)];
        }
      }
      if (!c) return null;
      return {
        html: '<button type="button" class="card flw-due" id="lifeDue"><span><small class="micro">' + esc(c[0]) + '</small><b>' + esc(c[1]) + '</b><em>' + esc(c[2]) + '</em></span>' + CHEV + '</button>',
        wire(root) { const b = (root || document).querySelector('#lifeDue'); if (b) b.addEventListener('click', () => { ctx.haptic('tap'); c[3](); }); },
      };
    }

    return { handleBack: () => !!stepBack && stepBack(), openStart, openReflect, openReview, openSeasonEnd, dueCard };
  }

  window.BelaLifeFlows = { create };
})();
