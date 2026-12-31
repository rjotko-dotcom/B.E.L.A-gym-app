/* 16.15, the coach: he asked for a coach "way smarter, analytical, not a
   simple math guy", tracking professionally. js/coach-engine.js is pure, so
   most of it is checked directly against data with known answers; then the
   Coach page, its entry points and its one-tap fixes. */
const { openApp, readState } = require('./lib/harness');
const { build, dk } = require('./lib/seed');

module.exports = async (t) => {
  const server = await t.serve({ serviceWorker: false });
  const day = (back) => { const d = new Date(); d.setDate(d.getDate() - back); return dk(d); };
  const seed = build();
  // four weeks of food (≈2,400) and a weight trend gently falling
  for (let i = 2; i <= 27; i++) seed.nutrition.meals.push({ id: 'c' + i, date: day(i), slot: 'lunch', time: '12:00', name: 'Food', kcal: 2350 + (i % 3) * 50, protein: 150, carbs: 250, fat: 70 });
  for (let i = 8; i <= 27; i += 2) seed.nutrition.weights.push({ date: day(i), value: +(78.6 + (i - 7) * 0.04).toFixed(2) });
  const page = await openApp(t.browser, { url: server.url, seed });

  // ---- the engine, on data with known answers ----
  const eng = await page.evaluate(() => {
    const C = window.BelaCoach;
    const DAY = 864e5, now = Date.now();
    const key = (tt) => { const d = new Date(tt); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
    // 4 weeks eating 2,500 while gaining 0.25 kg a week → maintenance ≈ 2,500 − 0.25×7700/7 ≈ 2,225
    const intake = {}, weights = [];
    for (let i = 35; i >= 1; i--) {
      intake[key(now - i * DAY)] = { kcal: 2500, protein: 160 };
      weights.push({ date: key(now - i * DAY), value: 80 + (35 - i) * (0.25 / 7) + (i % 2 ? 0.4 : -0.4) });   // ±0.4 kg of water noise
    }
    intake[key(now - 5 * DAY)] = { kcal: 700, protein: 40 };   // a half-logged day
    const en = C.energy({ intake, weights, now });
    const series = C.weightTrend(weights, now);
    const swing = (arr) => Math.max(...arr) - Math.min(...arr);
    const lastWeek = series.slice(-7);
    // training: bench the same every session, squat rising
    const ws = [];
    for (let i = 0; i < 8; i++) ws.push({ startedAt: now - (i * 3.5 + 1) * DAY, exercises: [
      { exerciseId: 'bench-press', sets: [0, 0, 0, 0].map(() => ({ weight: 80, reps: 6, done: true })) },
      { exerciseId: 'squat', sets: [0, 0, 0].map(() => ({ weight: 100 + (8 - i) * 2.5, reps: 5, done: true })) },
    ] });
    const G = { 'bench-press': { p: ['chest'], s: ['triceps', 'front-delt'] }, squat: { p: ['quads', 'glutes'], s: [] } };
    const tr = C.training({ workouts: ws, muscles: (id) => G[id] || { p: [], s: [] }, now, alternatives: () => ['Incline Dumbbell Press'] });
    return {
      en,
      smooth: swing(lastWeek.map((p) => p.trend)) < swing(lastWeek.filter((p) => p.raw != null).map((p) => p.raw)) / 3,
      bench: tr.lifts.find((l) => l.id === 'bench-press'), squat: tr.lifts.find((l) => l.id === 'squat'),
      plateau: tr.findings.find((f) => f.key === 'lift-bench-press'),
      backLow: tr.findings.some((f) => f.key === 'vol-lats'), balance: tr.findings.some((f) => f.key === 'balance'),
      status: [C.volumeStatus('chest', 6), C.volumeStatus('chest', 14), C.volumeStatus('chest', 30)],
      sleepy: C.readiness({ sleep: { [key(now)]: 5.2 }, workouts: [], now }).state,
      rested: C.readiness({ sleep: { [key(now)]: 8.5 }, workouts: [], now }).state,
      gainSlow: C.nutrition({ intake, weights, targets: { kcal: 2200, protein: 100 }, goalWeight: 90, now }).findings.map((f) => f.key + ':' + f.level),
    };
  });
  t.check('maintenance is measured from intake and the trend (≈2,225)', eng.en.ok && Math.abs(eng.en.tdee - 2225) <= 150, JSON.stringify(eng.en));
  t.check('a half-logged day is left out (28-day window, 27 full days)', eng.en.loggedDays === 27, String(eng.en.loggedDays));
  t.check('the trend smooths out the water swings', eng.smooth);
  t.check('a lift stuck for weeks reads as a plateau', eng.bench && eng.bench.state === 'flat', JSON.stringify(eng.bench));
  t.check('a rising one reads as climbing', eng.squat && eng.squat.state === 'up' && eng.squat.pctWeek > 1, JSON.stringify(eng.squat));
  t.check('the plateau gets a fix that fits it', !!eng.plateau && /Swap it for Incline Dumbbell Press/.test(eng.plateau.body), eng.plateau && eng.plateau.body);
  t.check('missing back work is called out, and the push/pull balance', eng.backLow && eng.balance);
  t.equal('volume is read against landmarks', eng.status.join(','), 'low,good,over');
  t.equal('short sleep makes it an easier day', eng.sleepy, 'easy');
  t.equal('a long night makes it a day to push', eng.rested, 'push');
  t.check('gaining too slowly on too little protein: calories, rate and protein all flagged',
    eng.gainSlow.includes('kcal:act') && eng.gainSlow.includes('protein:act') && eng.gainSlow.some((x) => x.startsWith('rate:')), eng.gainSlow.join(' '));

  // ---- the page ----
  await page.evaluate(() => document.querySelector('.tab[data-tab="workout"]').click());
  await page.waitForTimeout(400);
  t.check('Workouts leads with the coach, and the check-in is new', /Your weekly check-in is ready/.test(await page.textContent('#coachCard')));
  await page.click('#coachCard');
  await page.waitForTimeout(600);
  const text = await page.textContent('#view');
  t.check('the Coach page has today, the check-in, nutrition and training',
    /Coach/.test(text) && /This week/.test(text) && /Trend weight/.test(text) && /Maintenance/.test(text) && /Hard sets a week/.test(text) && /Strength trend/.test(text), text.slice(0, 300));
  t.check('the weight chart draws the scale and the trend', await page.evaluate(() => document.querySelectorAll('.co-trend circle').length >= 5 && !!document.querySelector('.co-trend .co-line')));
  t.check('every muscle row shows its productive band', await page.evaluate(() => document.querySelectorAll('.cv-row .cv-zone').length >= 11));
  // why, one tap away
  await page.click('.cf .cf-why');
  t.check('"Why" opens the reasoning', await page.evaluate(() => !document.querySelector('.cf .cf-why-text').hidden));
  // the one-tap calorie fix
  const act = await page.$('.cf-act');
  if (act) {
    const label = (await act.textContent()).trim();
    const want = Number(label.replace(/[^\d]/g, ''));
    await act.click();
    await page.waitForTimeout(400);
    const st = await readState(page);
    t.check('a suggested goal is set in one tap', /kcal|protein/.test(label) && (st.nutrition.targets.kcal === want || st.nutrition.targets.protein === want), label + ' → ' + JSON.stringify(st.nutrition.targets));
    t.check('and it can be undone', /Undo/.test(await page.textContent('#toastRoot')));
  } else t.check('a suggestion with a one-tap fix exists', false, text.slice(0, 400));
  t.check('opening it marks the check-in read', (await readState(page)).settings.coachSeen != null);
  await page.click('#coBack');
  await page.waitForTimeout(400);
  t.check('back returns to Workouts, and the card has moved on', (await page.evaluate(() => document.querySelector('.tab.active')?.dataset.tab)) === 'workout' &&
    !/check-in is ready/.test(await page.textContent('#coachCard')));

  // Nutrition shows the measured maintenance
  await page.evaluate(() => document.querySelector('.tab[data-tab="meals"]').click());
  await page.waitForTimeout(400);
  const nc = await page.evaluate(() => document.querySelector('.nut-coach')?.textContent.replace(/\s+/g, ' ') || '');
  t.check('the coach sits inside Nutrition: trend, maintenance, goal', /Trend weight/.test(nc) && /Maintenance\s*[\d,]+/.test(nc) && /Full coach/.test(nc), nc);
  // 17.1: the day being eaten is answered under the hero, not in the coach card
  const nx = await page.evaluate(() => document.querySelector('#nutNext')?.textContent.replace(/\s+/g, ' ') || '');
  t.check('and today is answered at the top: a line about protein', /protein/i.test(nx), nx);
  t.check('the coach card keeps to two findings', await page.evaluate(() => document.querySelectorAll('.nut-coach .cf').length <= 2));
  t.equal('no page errors', page.errors.length, 0, page.errors.join(' | '));
  await page.close();
  await server.close();
};
