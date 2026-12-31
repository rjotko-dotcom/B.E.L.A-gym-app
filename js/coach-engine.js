/* B.E.L.A — the coach's brain (16.15).

   He asked for a coach that thinks like an evidence-based trainer instead of
   a "simple math guy". Everything here is pure: plain data in, findings out,
   no DOM and no app state — so it is tested on its own and runs offline.

   What it draws on (the consensus of the hypertrophy / nutrition research
   that evidence-based coaches teach):
   · Weight: daily scale weight is mostly water. A smoothed trend (an
     exponential moving average, the Hacker's Diet method) is what moves.
   · Energy: maintenance is measured, not guessed — average intake minus
     what the trend says was stored or lost (~7,700 kcal per kg), the
     adaptive approach of apps like MacroFactor.
   · Rate: lean gaining ~0.25–0.5 % of bodyweight a week; cutting ~0.5–1 %.
   · Protein: ~1.6–2.2 g/kg (the top end on a cut), spread over 3–5 meals
     of ≥0.3 g/kg.
   · Volume: hard sets per muscle per week, with rough landmarks (maintenance,
     minimum effective, the productive range, and the most most people
     recover from). ~10–20 for most muscles; side/rear delts, calves and arms
     tolerate more; front delts get plenty from pressing.
   · Frequency: each muscle about twice a week beats once.
   · Effort: working sets ~0–3 reps from failure. Too easy wastes sets; all
     grinders pile up fatigue.
   · Progress: estimated 1RM trend over weeks, not one session. A real
     plateau gets a cause-based fix: too much volume → deload, too little →
     add sets, same rep range forever → change it, else swap the variation.
   · Recovery: short sleep and a run of hard sessions are reasons to hold the
     weight for a day, not to push it.

   Numbers are deliberately rounded and every finding carries its "why". */
(function () {
  const DAY = 864e5;
  const KCAL_PER_KG = 7700;
  const LB = 2.20462;

  /* Weekly hard-set landmarks per muscle: [maintain, minimum effective,
     top of the productive range, most recoverable]. Rough guides, not laws. */
  const LANDMARKS = {
    chest: [4, 8, 20, 24], lats: [4, 8, 20, 25], 'upper-back': [4, 8, 20, 25], 'lower-back': [0, 0, 10, 14],
    traps: [0, 4, 16, 24], 'front-delt': [0, 0, 10, 14], 'side-delt': [4, 8, 22, 26], 'rear-delt': [2, 6, 18, 24],
    biceps: [4, 8, 18, 24], triceps: [4, 6, 16, 20], forearms: [0, 2, 12, 18], abs: [0, 4, 16, 22], obliques: [0, 2, 12, 18],
    glutes: [0, 4, 14, 18], quads: [6, 8, 18, 22], hamstrings: [4, 6, 16, 20], adductors: [0, 2, 10, 14], calves: [4, 8, 16, 20],
  };
  // muscles a balanced program should be training on purpose
  const CORE_MUSCLES = ['chest', 'lats', 'upper-back', 'side-delt', 'rear-delt', 'biceps', 'triceps', 'quads', 'hamstrings', 'glutes', 'calves'];
  const PUSH = ['chest', 'front-delt', 'triceps'];
  const PULL = ['lats', 'upper-back', 'rear-delt', 'biceps'];
  const KNEE_FLEXION = ['leg-curl', 'lying-leg-curl', 'seated-leg-curl', 'nordic-curl'];

  const r50 = (v) => Math.round(v / 50) * 50;
  const r1 = (v) => Math.round(v * 10) / 10;
  const r2 = (v) => Math.round(v * 100) / 100;
  const keyOf = (t) => { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const tOf = (key) => new Date(key + 'T12:00:00').getTime();
  const epley = (w, r) => (!w || !r ? 0 : r === 1 ? w : w * (1 + r / 30));
  const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const mondayOf = (t) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)).getTime(); };

  /* ---------------- weight trend ----------------
     One value a day from the first weigh-in to today: missing days are
     filled by a straight line between weigh-ins (and held after the last),
     then smoothed with a 10% exponential moving average. */
  function weightTrend(weights, now = Date.now(), alpha = 0.1) {
    const ws = (weights || []).filter((w) => w && w.value > 0 && w.date).sort((a, b) => a.date.localeCompare(b.date));
    if (!ws.length) return [];
    const out = [];
    const end = keyOf(now);
    let i = 0, trend = ws[0].value;
    for (let t = tOf(ws[0].date); keyOf(t) <= end; t += DAY) {
      const k = keyOf(t);
      while (i < ws.length - 1 && ws[i + 1].date <= k) i++;
      const a = ws[i], b = ws[i + 1];
      const raw = a.date === k ? a.value : null;
      let fill = a.value;
      if (b && a.date < k) fill = a.value + (b.value - a.value) * ((t - tOf(a.date)) / (tOf(b.date) - tOf(a.date)));
      trend = trend + alpha * (fill - trend);
      out.push({ date: k, raw, trend: r2(trend) });
    }
    return out;
  }
  // kg (or lb) per week, from the trend over the last `days`
  function trendRate(series, days = 14) {
    if (series.length < 8) return null;
    const last = series[series.length - 1];
    const from = series[Math.max(0, series.length - 1 - days)];
    const span = series.length - 1 - Math.max(0, series.length - 1 - days);
    if (span < 7) return null;
    const perWeek = ((last.trend - from.trend) / span) * 7;
    return { perWeek: r2(perWeek), pct: r2((perWeek / last.trend) * 100), trend: last.trend };
  }

  /* ---------------- energy ----------------
     Maintenance from what was eaten and what the trend did. Days logged far
     below the usual are treated as half-logged and left out, so a forgotten
     dinner does not read as a 1,500 kcal deficit. */
  function energy({ intake, weights, unit = 'kg', now = Date.now(), window = 28 }) {
    const kgOf = (v) => (unit === 'lb' ? v / LB : v);
    const series = weightTrend(weights, now);
    const start = keyOf(now - window * DAY);
    const today = keyOf(now);
    const days = Object.keys(intake || {}).filter((k) => k >= start && k < today && intake[k].kcal > 0);
    const med = median(days.map((k) => intake[k].kcal));
    const complete = days.filter((k) => intake[k].kcal >= med * 0.55);
    const weighIns = (weights || []).filter((w) => w.date >= start && w.date <= today);
    const need = { days: 10, weighIns: 4 };
    if (complete.length < need.days || weighIns.length < need.weighIns || series.length < 10) {
      // say what is really missing: enough of one thing is not worth counting out loud
      const n = (x, one, many) => x + ' more ' + (x === 1 ? one : many);
      const parts = [];
      if (complete.length < need.days) parts.push(n(need.days - complete.length, 'fully logged day', 'fully logged days'));
      if (weighIns.length < need.weighIns) parts.push(n(need.weighIns - weighIns.length, 'weigh-in', 'weigh-ins'));
      const wait = series.length ? 10 - series.length : 0;
      if (wait > 0 && !(need.weighIns - weighIns.length >= wait)) parts.push('weigh-ins over ' + n(wait, 'day', 'days'));
      const days = Math.max(need.days - complete.length, wait, 0);
      return { ok: false, loggedDays: complete.length, weighIns: weighIns.length, need, missing: parts.join(' and '),
        short: weighIns.length < need.weighIns && need.weighIns - weighIns.length >= days ? n(need.weighIns - weighIns.length, 'weigh-in', 'weigh-ins') : 'in ' + n(days, 'day', 'days'),
        why: 'Needs about two weeks of logged food and a few weigh-ins to measure your real maintenance.' };
    }
    const span = Math.min(window, series.length - 1);
    const a = series[series.length - 1 - span], b = series[series.length - 1];
    const dKg = kgOf(b.trend - a.trend);
    const avgIn = complete.reduce((s, k) => s + intake[k].kcal, 0) / complete.length;
    const tdee = avgIn - (dKg * KCAL_PER_KG) / span;
    const conf = complete.length >= 21 && weighIns.length >= 8 ? 'high' : complete.length >= 14 ? 'medium' : 'low';
    return { ok: true, tdee: r50(Math.max(1200, Math.min(5500, tdee))), avgIntake: Math.round(avgIn),
      changeKg: r2(dKg), span, loggedDays: complete.length, weighIns: weighIns.length, confidence: conf };
  }

  /* ---------------- nutrition advice ---------------- */
  function goalOf(goalWeight, trend) {
    if (!goalWeight || !trend) return 'keep';
    return goalWeight < trend - 0.5 ? 'cut' : goalWeight > trend + 0.5 ? 'gain' : 'keep';
  }
  const RATE = { cut: [-1.0, -0.5, -0.7], gain: [0.25, 0.5, 0.35], keep: [-0.15, 0.15, 0] };   // % of bodyweight a week: [low, high, aim]

  function nutrition({ intake, weights, targets = {}, goalWeight, unit = 'kg', now = Date.now(), meals = [], weekFrom = null }) {
    const out = { findings: [] };
    const series = weightTrend(weights, now);
    const last = series[series.length - 1];
    const rate = trendRate(series, 14);
    const goal = goalOf(goalWeight, last && last.trend);
    const bwKg = last ? (unit === 'lb' ? last.trend / LB : last.trend) : null;
    const en = energy({ intake, weights, unit, now });
    Object.assign(out, { series, rate, goal, en, bwKg });
    const F = (x) => out.findings.push({ area: 'nutrition', ...x });
    const [lo, hi, aim] = RATE[goal];

    // the rate, against the band for the goal
    if (rate) {
      const pct = rate.pct;
      const word = goal === 'cut' ? 'losing' : goal === 'gain' ? 'gaining' : 'changing';
      const band = goal === 'keep' ? 'steady' : Math.min(Math.abs(lo), Math.abs(hi)) + '–' + Math.max(Math.abs(lo), Math.abs(hi)) + '% a week';
      if (pct >= lo && pct <= hi) {
        F({ level: 'good', key: 'rate', title: 'Weight is moving at the right pace',
          body: 'Trend ' + (rate.perWeek >= 0 ? '+' : '') + rate.perWeek + ' ' + unit + '/week (' + pct + '%) — inside the ' + band + ' that suits a ' + goal + '.',
          why: 'Gaining faster than about 0.5% a week adds mostly fat; losing faster than about 1% starts costing muscle. In the band, the scale is doing its job.' });
      } else {
        const fast = goal === 'cut' ? pct < lo : goal === 'gain' ? pct > hi : Math.abs(pct) > hi;
        F({ level: 'warn', key: 'rate', title: goal === 'keep' ? 'Weight is drifting' : (fast ? 'You are ' + word + ' too fast' : 'You are ' + word + ' too slowly'),
          body: 'Trend ' + (rate.perWeek >= 0 ? '+' : '') + rate.perWeek + ' ' + unit + '/week (' + pct + '%). The aim for a ' + goal + ' is ' + band + '.',
          why: goal === 'gain' ? (fast ? 'Past ~0.5% a week the extra weight is mostly fat — muscle cannot be built that quickly.' : 'Under ~0.25% a week there is not enough surplus to build muscle at a useful rate.')
            : goal === 'cut' ? (fast ? 'Losing more than ~1% a week raises the risk of losing muscle and strength.' : 'Under ~0.5% a week the cut drags on; a slightly bigger deficit gets it done sooner.')
            : 'Maintenance means the trend stays within about ±0.15% a week.' });
      }
    }

    // maintenance and the calorie target that would hit the aim
    if (en.ok) {
      const kgWeek = (aim / 100) * bwKg;
      const target = r50(en.tdee + (kgWeek * KCAL_PER_KG) / 7);
      out.kcalTarget = target;
      const cur = targets.kcal || 0;
      const diff = target - cur;
      if (Math.abs(diff) >= 100) {
        F({ level: 'act', key: 'kcal', title: 'Set calories to ' + target.toLocaleString() + ' kcal',
          body: 'Your maintenance is about ' + en.tdee.toLocaleString() + ' kcal (measured from ' + en.loggedDays + ' logged days and your weight trend). ' +
            (goal === 'keep' ? 'Eating at maintenance' : (goal === 'gain' ? 'A ' : 'A ') + Math.abs(target - en.tdee) + ' kcal ' + (goal === 'gain' ? 'surplus' : 'deficit')) +
            ' aims for ' + (aim >= 0 ? '+' : '') + aim + '% a week. Your goal is ' + cur.toLocaleString() + ' (' + (diff > 0 ? '+' : '') + diff + ').',
          why: 'Formulas guess maintenance within ±300 kcal for most people. Your own intake against your own trend measures it. The estimate tightens with every logged day (confidence: ' + en.confidence + ').',
          action: { kind: 'kcal', value: target } });
      } else {
        F({ level: 'good', key: 'kcal', title: 'Your calorie goal fits',
          body: 'Maintenance is about ' + en.tdee.toLocaleString() + ' kcal; ' + cur.toLocaleString() + ' is right for ' + (goal === 'keep' ? 'holding weight' : 'a steady ' + goal) + '.',
          why: 'Measured from your logs and weight trend (confidence: ' + en.confidence + ').' });
      }
    } else if (series.length) {
      F({ level: 'info', key: 'kcal', title: 'Measuring your maintenance',
        body: 'Still needed: ' + en.missing + '.',
        why: en.why });
    }

    // protein per kilo
    if (bwKg && targets.protein) {
      const gkg = targets.protein / bwKg;
      const want = goal === 'cut' ? 2.0 : 1.8;
      const suggest = Math.round((want * bwKg) / 5) * 5;
      out.protein = { gkg: r1(gkg), suggest };
      if (gkg < 1.6) F({ level: 'act', key: 'protein', title: 'Raise protein to ' + suggest + ' g',
        body: targets.protein + ' g is ' + r1(gkg) + ' g/kg. ' + want + ' g/kg' + (goal === 'cut' ? ' on a cut' : '') + ' is ' + suggest + ' g.',
        why: 'Muscle gain levels off around 1.6 g/kg a day; on a cut the top of the 1.6–2.2 range protects muscle best.', action: { kind: 'protein', value: suggest } });
      else if (gkg > 2.6) F({ level: 'tip', key: 'protein', title: 'Protein is higher than it needs to be',
        body: r1(gkg) + ' g/kg. Above ~2.2 g/kg adds little; those calories can go to carbs that fuel training.',
        why: 'The benefit of protein for muscle plateaus around 1.6–2.2 g/kg.' });
    }

    /* What was actually eaten: protein days and spread, over the week as he
       counts it — Monday to yesterday (today is still being eaten). On a
       Monday or Tuesday there is too little of it, so last week stands in. */
    const mon = weekFrom != null ? weekFrom : mondayOf(now);
    let wFrom = keyOf(mon), wTo = keyOf(now), wWord = 'this week';
    const daysIn = (f, t2) => Object.keys(intake || {}).filter((k) => k >= f && k < t2 && intake[k].kcal > 0);
    if (daysIn(wFrom, wTo).length < 2) { wFrom = keyOf(mon - 7 * DAY); wTo = keyOf(mon); wWord = 'last week'; }
    out.weekWord = wWord;
    const week = daysIn(wFrom, wTo);
    if (week.length >= 2 && targets.protein) {
      const hit = week.filter((k) => intake[k].protein >= targets.protein - 10).length;
      if (hit / week.length < 0.6) F({ level: 'warn', key: 'protein-days', title: 'Protein hit on ' + hit + ' of ' + week.length + ' days ' + wWord,
        body: 'Averaging ' + Math.round(week.reduce((s, k) => s + intake[k].protein, 0) / week.length) + ' g against ' + targets.protein + ' g.',
        why: 'Protein is the one number that matters most for keeping and building muscle — more than hitting calories exactly.' });
    }
    if (bwKg && meals.length) {
      const per = 0.3 * bwKg;
      const byDay = {};
      meals.filter((m) => m.date >= wFrom && m.date < wTo).forEach((m) => {
        const d = byDay[m.date] || (byDay[m.date] = {});
        d[m.slot || 'x'] = (d[m.slot || 'x'] || 0) + (Number(m.protein) || 0);
      });
      const days = Object.values(byDay);
      if (days.length >= 2) {
        const avgGood = days.reduce((s, d) => s + Object.values(d).filter((g) => g >= per).length, 0) / days.length;
        if (avgGood < 2.5) F({ level: 'tip', key: 'spread', title: 'Spread the protein out',
          body: 'On average ' + r1(avgGood) + (r1(avgGood) === 1 ? ' meal a day reaches ' : ' meals a day reach ') + Math.round(per) + ' g. Aim for 3–4.',
          why: 'Muscle building responds to each protein feeding; about 0.3–0.4 g/kg per meal, 3–5 times a day, beats the same total in one or two meals.' });
      }
    }
    return out;
  }

  /* ---------------- today, while it is being eaten ----------------
     What is left of the protein and the calories, paced by the hour, and
     which of his own foods would close a protein gap. Never "eat something to
     hit the number" — a proper meal or a protein food, or nothing. */
  function todayCheck({ totals = { kcal: 0, protein: 0 }, targets = {}, goal = 'keep', now = Date.now(), proteinFoods = [], weekAvg = null }) {
    const out = [];
    const h = new Date(now).getHours() + new Date(now).getMinutes() / 60;
    const dayPart = Math.max(0, Math.min(1, (h - 7) / 14));     // 07:00 → 21:00
    const P = targets.protein || 0, K = targets.kcal || 0;
    const pLeft = Math.round(P - totals.protein), kLeft = Math.round(K - totals.kcal);
    if (P) {
      if (pLeft <= 10) out.push({ area: 'today', level: 'good', key: 't-protein', title: 'Protein done for today',
        short: 'Protein is in for today.' + (K && kLeft > 100 ? ' No need to fill the calories unless you are hungry.' : ''),
        body: Math.round(totals.protein) + ' of ' + P + ' g.', why: 'Hitting protein most days matters more for muscle than any other nutrition number.' });
      else {
        const picks = proteinFoods.slice(0, 3).map((f) => f.name + ' (' + Math.round(f.protein) + ' g)').join(', ');
        const late = h >= 19;
        out.push({ area: 'today', level: late && pLeft > 30 ? 'warn' : totals.protein < P * dayPart - 25 ? 'tip' : 'info', key: 't-protein',
          title: pLeft + ' g protein to go',
          short: !(totals.kcal > 0) ? 'Nothing logged yet. Start with protein.'
            : late && pLeft > 30 ? 'Late in the day. Protein matters more than filling the calories.'
            : late ? 'Nearly there on protein.'
            : totals.protein < P * dayPart - 25 ? 'Behind on protein for this time of day.' : 'On pace with protein.',
          body: (late ? 'The day is nearly over. ' : totals.protein < P * dayPart - 25 ? 'Behind pace for this time of day. ' : 'On pace. ') +
            (picks ? (proteinFoods.slice(0, 3).every((f) => f.generic) ? 'For example: ' : 'From your foods: ') + picks + '.' : 'A protein-led meal or a shake closes most of it.'),
          why: 'Spreading protein over the day (about 0.3–0.4 g/kg per meal) works better than catching up in one sitting, so a gap is best closed early.' });
      }
    }
    if (K && totals.kcal > 0) {
      if (totals.kcal > K * 1.1) out.push({ area: 'today', level: 'info', key: 't-kcal', title: (totals.kcal - K).toLocaleString() + ' kcal over today',
        body: 'One big day does not undo a week.' + (weekAvg ? ' The week so far averages ' + weekAvg.toLocaleString() + '.' : ''),
        why: 'What changes your weight is the average over weeks. Make it up by being a little under the next few days, not by skipping meals.' });
      else if (h >= 19 && kLeft > K * 0.25 && goal !== 'cut') out.push({ area: 'today', level: 'tip', key: 't-kcal', title: kLeft.toLocaleString() + ' kcal left',
        body: goal === 'gain' ? 'On a gain, a proper meal now keeps the week on pace — not biscuits.' : 'If you are hungry, a proper meal; if not, a day a bit under is fine.',
        why: goal === 'gain' ? 'A lean gain needs the surplus on most days; a meal with protein and carbs supports training too.' : 'At maintenance, the week average is what counts.' });
    }
    return out;
  }

  /* ---------------- training ----------------
     `muscles(id)` gives {p, s} for an exercise (primary sets count whole,
     helpers half); `isCardio(id)` and `name(id)` come from the app. */
  const workingSets = (ex) => (ex.sets || []).filter((s) => s.done && (s.type || 'N') !== 'W');
  function loadOf(workouts, muscles, isCardio) {
    const load = {};
    workouts.forEach((w) => (w.exercises || []).forEach((ex) => {
      if (isCardio(ex.exerciseId)) return;
      const n = workingSets(ex).length;
      if (!n) return;
      const m = muscles(ex.exerciseId);
      (m.p || []).forEach((k) => { load[k] = (load[k] || 0) + n; });
      (m.s || []).forEach((k) => { load[k] = (load[k] || 0) + n / 2; });
    }));
    return load;
  }
  function volumeStatus(m, sets) {
    const L = LANDMARKS[m];
    if (!L) return 'n/a';
    if (sets < L[1]) return sets < L[0] || sets === 0 ? 'under' : 'low';
    if (sets <= L[2]) return 'good';
    return sets <= L[3] ? 'high' : 'over';
  }

  function liftTrends(workouts, isCardio, now) {
    const by = {};
    workouts.forEach((w) => {
      if (w.home) return;
      (w.exercises || []).forEach((ex) => {
        if (isCardio(ex.exerciseId)) return;
        const work = workingSets(ex).filter((s) => s.weight && s.reps);
        if (!work.length) return;
        const best = Math.max(...work.map((s) => epley(s.weight, s.reps)));
        const reps = work.reduce((t, s) => t + s.reps, 0) / work.length;
        (by[ex.exerciseId] || (by[ex.exerciseId] = [])).push({ t: w.startedAt, best, reps, feel: ex.feel || null });
      });
    });
    const out = [];
    Object.entries(by).forEach(([id, ss]) => {
      ss = ss.filter((x) => x.t >= now - 56 * DAY).sort((a, b) => a.t - b.t);
      if (ss.length < 3) return;
      const n = ss.length;
      const mx = ss.reduce((s, x) => s + x.t, 0) / n, my = ss.reduce((s, x) => s + x.best, 0) / n;
      let num = 0, den = 0;
      ss.forEach((x) => { num += (x.t - mx) * (x.best - my); den += (x.t - mx) ** 2; });
      const slope = den ? num / den : 0;                    // per ms
      const pctWeek = r1(((slope * 7 * DAY) / my) * 100);
      const spanDays = (ss[n - 1].t - ss[0].t) / DAY;
      const bestEver = Math.max(...ss.map((x) => x.best));
      // a new best in the last three sessions, clearly past everything before them
      const before = ss.slice(0, -3);
      const prRecently = !before.length || Math.max(...ss.slice(-3).map((x) => x.best)) > Math.max(...before.map((x) => x.best)) * 1.005;
      let state = 'up';
      if (pctWeek < -0.5) state = 'down';
      else if (pctWeek < 0.4 && n >= 4 && spanDays >= 18 && !prRecently) state = 'flat';
      else if (pctWeek < 0.4) state = 'steady';
      out.push({ id, sessions: n, pctWeek, state, e1rm: r1(ss[n - 1].best), best: r1(bestEver),
        avgReps: r1(ss.slice(-3).reduce((t, x) => t + x.reps, 0) / Math.min(3, n)),
        hard: ss.slice(-3).filter((x) => x.feel === 'h').length });
    });
    return out.sort((a, b) => b.sessions - a.sessions);
  }

  function training({ workouts = [], muscles, isCardio = () => false, name = (id) => id, label = (m) => m, now = Date.now(), plannedPerWeek = 0, alternatives = () => [] }) {
    const findings = [];
    const F = (x) => findings.push({ area: 'training', ...x });
    const real = workouts.filter((w) => !w.home || (w.exercises || []).length);
    const last28 = real.filter((w) => w.startedAt >= now - 28 * DAY && w.startedAt <= now);
    const last7 = real.filter((w) => w.startedAt >= now - 7 * DAY && w.startedAt <= now);
    const weeks = Math.max(1, Math.min(4, (now - Math.min(...last28.map((w) => w.startedAt), now)) / (7 * DAY)));
    const load28 = loadOf(last28, muscles, isCardio);
    const load7 = loadOf(last7, muscles, isCardio);
    const avg = {};
    Object.keys(LANDMARKS).forEach((m) => { avg[m] = r1((load28[m] || 0) / Math.max(1, Math.round(weeks))); });

    // how often each muscle got real work (2+ sets in a session), per week
    const freq = {};
    last28.forEach((w) => {
      const l = loadOf([w], muscles, isCardio);
      Object.keys(l).forEach((m) => { if (l[m] >= 2) freq[m] = (freq[m] || 0) + 1; });
    });
    Object.keys(freq).forEach((m) => { freq[m] = r1(freq[m] / Math.max(1, Math.round(weeks))); });

    const volume = Object.keys(LANDMARKS).map((m) => ({ m, week: r1(load7[m] || 0), avg: avg[m], status: volumeStatus(m, avg[m]), freq: freq[m] || 0, L: LANDMARKS[m] }));
    const enough = last28.length >= 3;

    if (enough) {
      // biggest gaps first; side delts get their own, more specific line below
      const under = volume.filter((v) => CORE_MUSCLES.includes(v.m) && v.m !== 'side-delt' && (v.status === 'under' || v.status === 'low'))
        .sort((x, y) => (x.avg - x.L[1]) - (y.avg - y.L[1]));
      const over = volume.filter((v) => v.status === 'over');
      under.slice(0, 3).forEach((v) => F({ level: v.status === 'under' ? 'warn' : 'tip', key: 'vol-' + v.m, muscle: v.m,
        title: label(v.m) + ': ' + v.avg + ' sets a week',
        body: 'Below the ~' + v.L[1] + ' sets a week where growth reliably starts. Add ' + Math.max(2, Math.round(v.L[1] - v.avg)) + ' hard sets a week, split over two sessions.',
        why: 'Muscle growth rises with weekly hard sets up to roughly 10–20 for most muscles. Under the minimum, a muscle mostly maintains.' }));
      over.forEach((v) => F({ level: 'warn', key: 'vol-' + v.m, muscle: v.m, title: label(v.m) + ': ' + v.avg + ' sets a week',
        body: 'Past the ~' + v.L[3] + ' most people recover from. Trim to ' + v.L[2] + ' or so — the extra sets are adding fatigue, not muscle.',
        why: 'Beyond what you can recover from, more sets stop adding growth and start eating into performance.' }));
      const lowFreq = volume.filter((v) => CORE_MUSCLES.includes(v.m) && v.avg >= 6 && v.freq > 0 && v.freq < 1.5);
      if (lowFreq.length) F({ level: 'tip', key: 'freq', title: 'Train ' + lowFreq.slice(0, 3).map((v) => label(v.m).toLowerCase()).join(', ') + ' twice a week',
        body: 'They get their sets in one session a week. Splitting the same sets over two sessions works better.',
        why: 'With volume equal, hitting a muscle twice a week tends to grow it more than once — and the later sets of a marathon session are lower quality.' });
      const push = PUSH.reduce((s, m) => s + (avg[m] || 0), 0), pull = PULL.reduce((s, m) => s + (avg[m] || 0), 0);
      if (push > 8 && pull < push * 0.7) F({ level: 'tip', key: 'balance', title: 'More pulling than you think you need',
        body: 'About ' + Math.round(push) + ' pushing sets to ' + Math.round(pull) + ' pulling a week. Bring rows and pulldowns up toward 1:1.',
        why: 'A push-heavy week shortchanges the back and rear delts and tends to round the shoulders forward over time.' });
      const curls = last28.some((w) => (w.exercises || []).some((e) => KNEE_FLEXION.includes(e.exerciseId) && workingSets(e).length));
      if ((avg.hamstrings || 0) > 0 && !curls) F({ level: 'tip', key: 'curl', title: 'Add a leg curl',
        body: 'Your hamstrings only get work from hinges. A seated leg curl, 2–4 sets, covers what hinges miss.',
        why: 'Hinges (RDLs, deadlifts) and curls train the hamstrings at different lengths; the seated curl trains them in the stretched position that grows them well.' });
      if ((avg['side-delt'] || 0) < 6 && last28.length >= 4) F({ level: 'tip', key: 'laterals', title: 'Side delts need their own work',
        body: (avg['side-delt'] || 0) + ' sets a week. Lateral raises, 8–16 sets a week, are what make shoulders wider.',
        why: 'Presses mostly train the front delts; the side delts that give the shoulder its width need raises.' });
    }

    // the lifts: progress, plateaus and the fix that fits the cause
    const lifts = liftTrends(real, isCardio, now);
    lifts.filter((l) => l.state === 'flat' || l.state === 'down').slice(0, 3).forEach((l) => {
      const prim = (muscles(l.id).p || [])[0];
      const v = prim ? volume.find((x) => x.m === prim) : null;
      let fix, why;
      if (l.state === 'down' || l.hard >= 2 || (v && (v.status === 'high' || v.status === 'over'))) {
        fix = 'Take a lighter week on it (about 90%), then build back.'; why = 'Strength going backwards with hard sessions and plenty of volume is fatigue, not a lack of effort. A deload lets the fitness you built show.';
      } else if (v && (v.status === 'under' || v.status === 'low')) {
        fix = 'Add 2 sets a week for ' + label(prim).toLowerCase() + '.'; why = 'Not enough weekly volume on the muscle that drives this lift to keep it moving.';
      } else if (l.avgReps <= 5.5) {
        fix = 'Run it in the 6–10 range for a few weeks.'; why = 'Heavy low-rep work peaks quickly; a block of moderate reps builds the muscle that the next heavy block can use.';
      } else if (l.avgReps >= 12) {
        fix = 'Go heavier: 6–10 reps for a few weeks.'; why = 'High-rep sets near failure are hard to progress by load; heavier sets give you a clearer path to add weight.';
      } else {
        const alt = alternatives(l.id)[0];
        fix = alt ? 'Swap it for ' + alt + ' for a block.' : 'Swap it for a similar variation for a block.';
        why = 'Volume, effort and reps all look right, so the movement itself has gone stale. A close variation keeps the muscle growing; come back to this one later.';
      }
      F({ level: 'warn', key: 'lift-' + l.id, lift: l.id, title: name(l.id) + (l.state === 'down' ? ' is going backwards' : ' has plateaued'),
        body: 'Estimated 1RM ' + (l.pctWeek > 0 ? '+' : '') + l.pctWeek + '%/week over ' + l.sessions + ' sessions. ' + fix,
        why, action: l.state === 'down' || /lighter week/.test(fix) ? { kind: 'deload', id: l.id } : null });
    });
    const movers = lifts.filter((l) => l.state === 'up' && l.pctWeek >= 0.5).sort((a, b) => b.pctWeek - a.pctWeek).slice(0, 2);
    movers.forEach((l) => F({ level: 'good', key: 'up-' + l.id, title: name(l.id) + ' is climbing',
      body: '+' + l.pctWeek + '% a week on your estimated 1RM over ' + l.sessions + ' sessions.',
      why: 'A steady upward e1RM trend is the clearest sign the program is working. Keep doing what you are doing.' }));

    // effort, from "How did it feel?" answers and RPE where logged
    const feels = last28.flatMap((w) => (w.exercises || []).map((e) => e.feel).filter(Boolean));
    if (feels.length >= 6) {
      const easy = feels.filter((f) => f === 'e').length / feels.length;
      const hard = feels.filter((f) => f === 'h').length / feels.length;
      if (easy >= 0.5) F({ level: 'tip', key: 'effort', title: 'Push your sets harder',
        body: Math.round(easy * 100) + '% of exercises felt easy. Working sets should end 0–3 reps short of failure.',
        why: 'Sets stopped far from failure stimulate much less growth. Close to failure is where the work counts.' });
      else if (hard >= 0.6) F({ level: 'warn', key: 'effort', title: 'Almost everything feels hard',
        body: Math.round(hard * 100) + '% of exercises felt hard. Leave a rep or two in the tank on most sets.',
        why: 'Training to failure on every set piles up fatigue faster than it adds muscle; 1–2 reps in reserve gets nearly all the benefit.' });
    }
    const rpes = last28.flatMap((w) => (w.exercises || []).flatMap((e) => workingSets(e).map((s) => Number(s.rpe)).filter((x) => x > 0)));
    if (rpes.length >= 10) {
      const avgR = rpes.reduce((a, b) => a + b, 0) / rpes.length;
      if (avgR < 7) F({ level: 'tip', key: 'rpe', title: 'Average RPE ' + r1(avgR), body: 'Most working sets are 3+ reps from failure. Aim for RPE 8–9.', why: 'Effort close to failure is what makes a set count for growth.' });
    }

    // effort, from reps left in the tank (16.17) — the most direct measure there is
    const rirs = last28.flatMap((w) => (w.exercises || []).flatMap((e) => workingSets(e).map((s) => s.rir).filter((x) => x != null).map(Number)));
    if (rirs.length >= 10) {
      const avgRir = rirs.reduce((x, y) => x + y, 0) / rirs.length;
      const atZero = rirs.filter((x) => x === 0).length / rirs.length;
      if (avgRir >= 2.8) F({ level: 'tip', key: 'rir', title: 'About ' + r1(avgRir) + ' reps left on an average set',
        body: 'Most working sets stop well short of failure. Aim to finish with 1–2 left in the tank.',
        why: 'Growth comes mostly from the last few reps before failure. Sets ending 3+ reps short give much less for the same time and fatigue.' });
      else if (atZero >= 0.6) F({ level: 'warn', key: 'rir', title: Math.round(atZero * 100) + '% of sets taken to failure',
        body: 'Keep failure for the last set of an isolation exercise. Leave 1–2 reps on the big lifts.',
        why: 'Going to failure on every set costs far more recovery than it adds in growth, and on heavy compounds it is where form breaks down.' });
      else F({ level: 'good', key: 'rir', title: 'Effort is right: ~' + r1(avgRir) + ' reps left on average',
        body: 'Close enough to failure to grow, far enough to recover.', why: 'Most of the growth stimulus comes from sets ending 0–3 reps from failure.' });
    }

    // consistency against the plan
    if (plannedPerWeek > 0 && enough) {
      const perWeek = r1(last28.length / Math.max(1, Math.round(weeks)));
      if (perWeek < plannedPerWeek * 0.75) F({ level: 'warn', key: 'consistency', title: perWeek + ' sessions a week against ' + plannedPerWeek + ' planned',
        body: 'The program only works on the days it is done. If the plan does not fit your weeks, a shorter plan you finish beats a longer one you miss.',
        why: 'Adherence predicts results better than any detail of the program.' });
      else F({ level: 'good', key: 'consistency', title: 'Consistent: ' + perWeek + ' sessions a week',
        body: perWeek >= plannedPerWeek ? 'Right on your plan of ' + plannedPerWeek + ' a week.' : 'Close to your plan of ' + plannedPerWeek + ' a week.',
        why: 'Showing up, week after week, is what everything else is built on.' });
    }
    return { findings, volume, lifts, freq, sessions28: last28.length, weeks };
  }

  /* ---------------- readiness ----------------
     Today's go/hold signal from sleep, how the last sessions felt, how many
     days in a row he trained, and food in the last three days. */
  function readiness({ sleep = {}, workouts = [], intake = {}, targets = {}, goal = 'keep', now = Date.now() }) {
    const reasons = [];
    let score = 0;
    const today = keyOf(now);
    const night = sleep[today] ?? null;
    const nights = [0, 1, 2].map((i) => sleep[keyOf(now - i * DAY)]).filter((x) => x > 0);
    if (night != null && night > 0) {
      if (night < 6) { score -= 2; reasons.push('only ' + night + ' h of sleep'); }
      else if (night < 7) { score -= 1; reasons.push(night + ' h of sleep'); }
      else if (night >= 8) { score += 1; reasons.push(night + ' h of sleep'); }
    }
    if (nights.length >= 3 && nights.reduce((a, b) => a + b, 0) / nights.length < 6.5) { score -= 1; reasons.push('short sleep three nights running'); }
    const recent = [...workouts].filter((w) => !w.home).sort((a, b) => b.startedAt - a.startedAt).slice(0, 2);
    const hard = recent.flatMap((w) => (w.exercises || []).map((e) => e.feel)).filter((f) => f === 'h').length;
    if (hard >= 3) { score -= 1; reasons.push('the last sessions felt hard'); }
    let streak = 0;
    for (let i = 0; i < 10; i++) { const k = keyOf(now - i * DAY); if (workouts.some((w) => keyOf(w.startedAt) === k)) streak++; else if (i > 0) break; }
    if (streak >= 4) { score -= 1; reasons.push(streak + ' days of training in a row'); }
    if (goal !== 'cut' && targets.kcal) {
      const ds = [1, 2, 3].map((i) => intake[keyOf(now - i * DAY)]).filter((d) => d && d.kcal > 0);
      if (ds.length >= 2 && ds.reduce((s, d) => s + d.kcal, 0) / ds.length < targets.kcal * 0.75) { score -= 1; reasons.push('under-eating the last few days'); }
    }
    const state = score <= -2 ? 'easy' : score >= 1 ? 'push' : 'normal';
    const text = state === 'easy' ? 'Take it a little easier today — hold your weights, skip the last set if it drags.'
      : state === 'push' ? 'Well recovered — a good day to go for a rep or a little more weight.'
      : 'Normal day — train as planned.';
    return { state, score, reasons, text };
  }

  /* ---------------- the weekly check-in ----------------
     Mon–Sun of the week before `now` (or this week so far, if asked). */
  function checkIn({ workouts = [], intake = {}, weights = [], targets = {}, sleep = {}, unit = 'kg', now = Date.now(), thisWeek = false }) {
    const start = thisWeek ? mondayOf(now) : mondayOf(now) - 7 * DAY;
    const end = thisWeek ? now : mondayOf(now);
    const inWeek = (t) => t >= start && t < end;
    const ws = workouts.filter((w) => inWeek(w.startedAt));
    const keys = Array.from({ length: 7 }, (_, i) => keyOf(start + i * DAY)).filter((k) => tOf(k) < end);
    const ate = keys.filter((k) => intake[k] && intake[k].kcal > 0);
    const avgK = ate.length ? Math.round(ate.reduce((s, k) => s + intake[k].kcal, 0) / ate.length) : null;
    const avgP = ate.length ? Math.round(ate.reduce((s, k) => s + intake[k].protein, 0) / ate.length) : null;
    const series = weightTrend(weights, end - DAY);
    const tEnd = series.find((x) => x.date === keyOf(end - DAY)), tStart = series.find((x) => x.date === keyOf(start - DAY));
    const slept = keys.map((k) => sleep[k]).filter((x) => x > 0);
    const sets = ws.reduce((n, w) => n + (w.exercises || []).reduce((m, e) => m + workingSets(e).length, 0), 0);
    const prs = ws.reduce((n, w) => n + (w.exercises || []).reduce((m, e) => m + (e.sets || []).filter((s) => s.pr).length, 0), 0);
    return {
      start, end, label: keyOf(start) + ' – ' + keyOf(end - DAY),
      sessions: ws.length, sets, prs,
      loggedDays: ate.length, avgKcal: avgK, avgProtein: avgP,
      proteinDays: ate.filter((k) => targets.protein && intake[k].protein >= targets.protein - 10).length,
      weightChange: tEnd && tStart ? r2(tEnd.trend - tStart.trend) : null, trend: tEnd ? tEnd.trend : null,
      sleepAvg: slept.length ? r1(slept.reduce((a, b) => a + b, 0) / slept.length) : null,
      unit,
    };
  }

  window.BelaCoach = { LANDMARKS, CORE_MUSCLES, weightTrend, trendRate, energy, nutrition, todayCheck, training, readiness, checkIn, volumeStatus, liftTrends, goalOf };
})();
