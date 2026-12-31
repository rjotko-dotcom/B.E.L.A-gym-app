/* 18.1: ending a session. Finish early, discarding with a way back, Workout
   complete against last time, and the sheets reached from the logger. */
const { openApp, readState } = require('./lib/harness');
const { build } = require('./lib/seed');

module.exports = async (t) => {
  const server = await t.serve({ serviceWorker: false });
  const seed = build();
  seed.settings.autoProgress = false;
  seed.settings.foldExercises = false;
  const page = await openApp(t.browser, { url: server.url, seed });
  const wait = (n = 400) => page.waitForTimeout(n);
  const click = (q) => page.evaluate((s) => document.querySelector(s).click(), q);
  const text = (q) => page.evaluate((s) => document.querySelector(s)?.textContent || '', q);
  const live = async () => (await readState(page)).activeWorkout;
  const row = (e, s) => '.ex-block[data-ex="' + e + '"] .set-row[data-set="' + s + '"]';
  const fill = (q, v) => page.$eval(q, (e, val) => { e.value = val; e.dispatchEvent(new Event('input', { bubbles: true })); }, v);

  await click('.tab[data-tab="workout"]'); await wait(300);
  await click('.tpl-item[data-tpl="tpl-push"]'); await wait(600);

  // ---- nothing logged ----
  await click('#wkFinishTop'); await wait();
  t.check('Finish with nothing logged says so and offers to go on', /Nothing logged yet/.test(await text('#sheetRoot h3')) && /Keep training/.test(await text('#cfNo')));
  await page.click('#cfNo'); await wait();
  t.check('and going on keeps the session', !!(await live()));

  await fill(row(0, 0) + ' .in-weight', '82.5'); await fill(row(0, 0) + ' .in-reps', '8');
  await click(row(0, 0) + ' .set-done'); await wait();

  // ---- discarding can be taken back ----
  await click('#cancelWorkout'); await wait();
  t.check('the filled button is the one that keeps it', await page.evaluate(() =>
    document.querySelector('#cfNo').classList.contains('btn-primary') && !document.querySelector('#cfYes').classList.contains('btn-primary')));
  await page.click('#cfYes'); await wait(500);
  t.check('discarded', !(await live()));
  await click('.toast-btn'); await wait(600);
  const back = await live();
  t.check('Undo brings the session back with its sets', !!back && back.exercises[0].sets[0].done && back.exercises[0].sets[0].weight === 82.5);
  t.check('and opens it', !!(await page.$('.wk-overlay')));

  // ---- the exercise menu ----
  const n0 = (await live()).exercises.length;
  await click('.ex-menu'); await wait();
  t.check('every choice in the menu is at least 44 px high', await page.evaluate(() =>
    [...document.querySelectorAll('#sheetRoot .menu-item')].every((b) => b.getBoundingClientRect().height >= 44)));
  await click('#sheetRoot [data-act="plates"]'); await wait();
  t.check('Plates opens on the set he is on', Number(await page.inputValue('#pcTarget')) > 0);
  await page.fill('#pcTarget', '100');
  t.equal('100 kg is 25 and 15 a side', (await text('#pcResult')).trim(), 'Each side: 25 + 15');
  await click('[data-bar="15"]');
  t.equal('on a 15 kg bar it is 25, 15 and 2.5', (await text('#pcResult')).trim(), 'Each side: 25 + 15 + 2.5');
  await click('.wks-step [data-step="1"]');
  t.equal('+ goes up by the smallest pair', await page.inputValue('#pcTarget'), '102.5');
  await page.fill('#pcTarget', '10');
  t.check('lighter than the bar is said', /Lighter than the bar/.test(await text('#pcResult')));
  await click('#sheetRoot [data-close]'); await wait();
  await page.evaluate(() => [...document.querySelectorAll('.ex-menu')].pop().click()); await wait();
  await click('#sheetRoot [data-act="remove"]'); await wait(500);
  t.equal('removing an exercise', (await live()).exercises.length, n0 - 1);
  await click('.toast-btn'); await wait(500);
  t.equal('can be undone', (await live()).exercises.length, n0);

  // ---- short on time says what each choice costs ----
  await click('#wkShort'); await wait();
  const before = JSON.stringify((await live()).exercises);
  t.check('each choice says its price', await page.evaluate(() => [...document.querySelectorAll('.wks-row[data-min]')].every((b) => b.querySelector('.wks-note').textContent.length > 5)));
  t.equal('and looking changes nothing', JSON.stringify((await live()).exercises), before);
  await click('.wks-row[data-min]'); await wait(500);
  t.check('taking one does', JSON.stringify((await live()).exercises) !== before);
  await click('.toast-btn'); await wait(500);
  t.equal('and it can be undone', JSON.stringify((await live()).exercises), before);

  // ---- finishing early ----
  await click('#wkFinishTop'); await wait();
  t.equal('open sets make it Finish early', await text('#sheetRoot h3'), 'Finish early?');
  t.check('it counts what is done and names what is open', /^1 of \d+ sets/.test(await text('.fin-line')) && /Still open: Barbell Bench Press/.test(await text('.fin-open')), await text('.fin-open'));
  t.equal('one filled button', await page.evaluate(() => document.querySelectorAll('#sheetRoot .btn-primary').length), 1);
  await page.click('#finKeep'); await wait();
  t.check('Keep training goes back', !!(await live()) && !(await page.$('#sheetRoot .sheet')));
  await click('#wkFinishTop'); await wait();
  await page.click('#confirmFinish'); await wait(900);

  // ---- workout complete ----
  t.check('only the logged set is saved', (await readState(page)).workouts[0].exercises.length === 1);
  const sum = await text('#sheetRoot .sm-row');
  t.check('the exercise is set against last time', /\+2\.5 kg/.test(sum) && /82\.5 kg × 8/.test(sum), sum);
  t.check('green because it is ahead', !!(await page.$('#sheetRoot .sm-row .ahead')));
  t.check('goals and milestones come before the list, figures after', await page.evaluate(() => {
    const top = (q) => document.querySelector('#sheetRoot ' + q)?.getBoundingClientRect().top;
    const list = top('.sm-list'), first = top('.pw-new') ?? top('.asc-afterbox');
    return top('.sm-hero') < list && (first == null || first < list) && list < top('.sm-stats');
  }));
  t.check('Done is on screen without scrolling', await page.evaluate(() => document.querySelector('#smDone').getBoundingClientRect().bottom <= innerHeight - 48));
  await page.click('#smDone'); await wait();

  // ---- behind is said plainly, and an older session logged later compares with what came before it ----
  await click('.tpl-item[data-tpl="tpl-push"]'); await wait(600);
  await fill(row(0, 0) + ' .in-weight', '70'); await fill(row(0, 0) + ' .in-reps', '8');
  await click(row(0, 0) + ' .set-done'); await wait();
  await click('#wkFinishTop'); await wait(); await page.click('#confirmFinish'); await wait(900);
  t.check('behind names last time, not in green', /Last time · 82\.5 × 8/.test(await text('#sheetRoot .sm-row')) && !(await page.$('#sheetRoot .sm-row .ahead')), await text('#sheetRoot .sm-row'));
  t.equal('no page errors', page.errors.length, 0, page.errors.join(' | '));
  await page.close();
};
