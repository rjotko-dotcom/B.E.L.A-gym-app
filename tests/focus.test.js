/* 18.1: one exercise at a time. Only the exercise he is on is open; finished
   ones and ones still to come are a line each. The last set and its question
   done, the next one opens by itself. Runs with the default setting (every
   other suite has it off, see tests/lib/seed.js). */
const { openApp, readState } = require('./lib/harness');
const { build } = require('./lib/seed');

const EX = (id, n, ex = {}) => ({ exerciseId: id, ...ex, sets: Array.from({ length: n }, () => ({ weight: 50, reps: 8, done: false })) });
const seedWith = (exercises, settings = {}) => {
  const s = build();
  s.settings = { ...s.settings, foldExercises: undefined, autoProgress: false, ...settings };
  if (exercises) s.activeWorkout = { id: 'live', name: 'Push Day', startedAt: Date.now() - 600e3, exercises };
  return s;
};

module.exports = async (t) => {
  const server = await t.serve({ serviceWorker: false });
  const url = server.url;
  const open = (p) => p.$$eval('.ex-item.is-open', (l) => l.map((e) => e.dataset.exi).join());
  const tick = (p, e, s) => p.click('.ex-block[data-ex="' + e + '"] .set-row[data-set="' + s + '"] .set-done');
  const four = () => [EX('bench-press', 2), EX('overhead-press', 3), EX('lateral-raise', 2), EX('triceps-pushdown', 2)];

  let p = await openApp(t.browser, { url, seed: seedWith(four()) });
  t.equal('only the first exercise is open', await open(p), '0');
  t.equal('the others are a line each', (await p.$$('.exl')).length, 3);
  t.check('a line says what is planned', /3 sets · 50 kg × 8/.test(await p.textContent('.exl[data-line="1"]')), await p.textContent('.exl[data-line="1"]'));
  t.check('the header is one line: clock, sets, time left', /^\s*\d+:\d\d · 0 of 9 sets · ~\d+ min left\s*$/.test(await p.textContent('#wkOverview')), await p.textContent('#wkOverview'));
  t.check('Finish is quiet while sets are open', !(await p.$('#wkFinishTop.chip-strong')));
  t.equal('the rail has a segment per exercise', (await p.$$('.wk-seg')).length, 4);
  const targets = await p.$$eval('.wk-bar button, .exl', (l) => l.map((b) => { const r = b.getBoundingClientRect(); return Math.round(Math.min(r.width, r.height)); }));
  t.check('lines and header buttons are finger-sized', targets.every((x) => x >= 42), targets.join());

  // the clock moves without a rebuild
  const c0 = await p.textContent('#wkDur');
  await p.waitForTimeout(1200);
  t.check('the clock is live', (await p.textContent('#wkDur')) !== c0);

  // the last set and its question
  await tick(p, 0, 0); await p.waitForTimeout(200);
  t.equal('mid exercise nothing folds', await open(p), '0');
  await tick(p, 0, 1); await p.waitForTimeout(1500);
  t.equal('the last set in: it folds and the next one opens', await open(p), '1');
  t.check('its question stays in the dock, with its name', /Reps left\?\s*Barbell Bench Press/.test(await p.textContent('.dk-ask')), await p.textContent('.dk-ask'));
  await p.click('.rir-btn[data-rir="2"]'); await p.waitForTimeout(200);
  await p.click('.feel-btn[data-feel="g"]'); await p.waitForTimeout(400);
  t.check('answering them moves nothing', await open(p) === '1' && !(await p.$('.dk-ask')));
  t.check('the folded one says the best set', /2 sets · 50 kg × 8/.test(await p.textContent('.exl.is-done')));
  const at = () => p.evaluate(() => {
    const b = document.querySelector('.wk-body').getBoundingClientRect(), i = document.querySelector('.ex-item.is-open').getBoundingClientRect();
    return Math.round(i.top - b.top);
  });
  // short lists cannot scroll far enough to put it at the very top
  t.check('the open one is in view, at the top or as near as the list allows', await at() >= 0 && await at() <= 80, await at());
  t.equal('nothing is left over from the move', await p.evaluate(() => document.querySelectorAll('.ex-ghost').length), 0);

  // by hand
  await p.click('.exl[data-line="0"]'); await p.waitForTimeout(1500);
  t.equal('a finished one opened by hand stays open', await open(p), '0');
  await p.click('.wk-seg[data-seg="2"]'); await p.waitForTimeout(600);
  t.equal('the rail goes to an exercise', await open(p), '2');
  t.check('its first open set is the next one', !!(await p.$('.ex-block[data-ex="2"] .set-row[data-set="0"].is-next')));

  // scroll stays where it was while logging
  await tick(p, 2, 0); await p.waitForTimeout(500);
  t.equal('logging keeps the exercise open', await open(p), '2');
  const s0 = await p.$eval('.wk-body', (e) => e.scrollTop);
  await p.click('.set-row[data-set="1"] .set-num'); await p.waitForTimeout(400);
  await p.click('#sheetRoot [data-close]'); await p.waitForTimeout(400);
  t.equal('a sheet and back does not move the page', await p.$eval('.wk-body', (e) => e.scrollTop), s0);

  // passing the question: just go on
  await tick(p, 2, 1); await p.waitForTimeout(300);
  await p.click('.exl[data-line="3"]'); await p.waitForTimeout(600);
  t.equal('touching another exercise passes the question', await open(p), '3');

  await p.reload(); await p.waitForTimeout(700);
  t.equal('after a reload it opens what comes after the last logged one', await open(p), '3');

  // the overview
  await p.click('#wkOverview'); await p.waitForTimeout(400);
  const sheet = await p.textContent('#sheetRoot');
  t.check('the overview has volume, sets, time and muscles', /1,600\s*kg lifted/.test(sheet) && /4 \/ 9/.test(sheet) && /min left/.test(sheet) && /Sets per muscle/.test(sheet), sheet.replace(/\s+/g, ' ').slice(0, 200));
  await p.click('#sheetRoot [data-line="1"]'); await p.waitForTimeout(700);
  t.check('and goes to an exercise', await open(p) === '1' && !(await p.$('#sheetRoot .sheet')));

  // the end: an exercise skipped earlier comes round, then everything is in
  for (const [e, n] of [[1, 3], [3, 2]]) {
    for (let k = 0; k < n; k++) {
      await tick(p, e, k); await p.waitForTimeout(150);
      await p.click('.rir-btn[data-rir="2"]'); await p.waitForTimeout(150);
    }
    await p.waitForTimeout(1200);
  }
  t.equal('everything in: every exercise is a line', await open(p), '');
  t.check('Finish is the filled button, once', !!(await p.$('#dockFinish')) && !(await p.$('#wkFinishTop.chip-strong')));
  t.check('the rail is green and the line says so', !!(await p.$('.wk-rail.is-done')) && /all 9 sets done/.test(await p.textContent('#wkOverview')));
  t.equal('no page errors', p.errors.length, 0, p.errors.join(' | '));
  await p.close();

  // a superset opens and folds as one, and the round goes across
  p = await openApp(t.browser, { url, seed: seedWith([EX('bench-press', 2, { ss: 1 }), EX('lateral-raise', 2, { ss: 1 }), EX('triceps-pushdown', 2)], { askRir: false }) });
  t.equal('superset partners are open together', await open(p), '0,1');
  await tick(p, 0, 0); await p.waitForTimeout(500);
  t.check('after one partner the other is next', !!(await p.$('.ex-block[data-ex="1"] .set-row[data-set="0"].is-next')));
  await tick(p, 1, 0); await p.waitForTimeout(400);
  t.check('then back for the next round', !!(await p.$('.ex-block[data-ex="0"] .set-row[data-set="1"].is-next')));
  await tick(p, 0, 1); await p.waitForTimeout(300);
  await p.waitForTimeout(700);
  t.equal('it stays while a partner has sets left', await open(p), '0,1');
  await tick(p, 1, 1); await p.waitForTimeout(1500);
  t.equal('and folds as one', await open(p), '2');
  await p.close();

  // Settings: everything open
  p = await openApp(t.browser, { url, seed: seedWith(four(), { foldExercises: false }) });
  t.equal('switched off, every exercise is open', await open(p), '0,1,2,3');
  t.equal('and there are no lines', (await p.$$('.exl')).length, 0);
  await p.close();

  // editing a saved session
  const s = seedWith(four());
  s.activeWorkout.editingId = 'w0'; s.activeWorkout.finishedAt = Date.now();
  p = await openApp(t.browser, { url, seed: s });
  t.equal('editing a saved session shows all of it', await open(p), '0,1,2,3');
  t.check('and Save is the filled button', /Save/.test(await p.textContent('#wkFinishTop.chip-strong')));
  await p.close();

  // the switch
  p = await openApp(t.browser, { url, seed: seedWith(null) });
  await p.click('#homeAvatar'); await p.waitForTimeout(400);
  await p.click('.icon-btn[aria-label*="ettings"]'); await p.waitForTimeout(500);
  t.check('the setting starts on', await p.$eval('#foldEx', (e) => e.checked));
  await p.$eval('#foldEx', (e) => e.click()); await p.waitForTimeout(300);
  t.equal('and turns off', (await readState(p)).settings.foldExercises, false);
  await p.close();
  await server.close();
};
