/* 16.17: reps left in the tank after each set, a quiet "vs last time" line
   while logging, and rest days that are never counted as missed. */
const { openApp, readState } = require('./lib/harness');
const { build } = require('./lib/seed');

module.exports = async (t) => {
  const server = await t.serve({ serviceWorker: false });
  const seed = build();
  seed.settings.autoProgress = false;
  let page = await openApp(t.browser, { url: server.url, seed });
  const fill = (sel, v) => page.$eval(sel, (e, val) => { e.value = val; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, v);
  const row = (ei, si) => '.ex-block[data-ex="' + ei + '"] .set-row[data-set="' + si + '"]';

  // ---- reps left ----
  await page.evaluate(() => document.querySelector('.tab[data-tab="workout"]').click());
  await page.waitForTimeout(300);
  await page.click('.tpl-item[data-tpl="tpl-push"]');
  await page.waitForTimeout(600);
  t.check('nothing is asked before a set is logged', !(await page.$('.rir-row')));
  t.check('and no comparison yet', !(await page.$('.ex-vs')));
  await fill(row(0, 0) + ' .in-weight', '82.5');
  await fill(row(0, 0) + ' .in-reps', '8');
  await page.click(row(0, 0) + ' .set-done');
  await page.waitForTimeout(350);
  t.check('a logged set asks how many reps were left, in the dock', await page.evaluate(() => {
    const r = document.querySelector('.rir-row');
    return !!r && r.dataset.rirFor === '0:0' && !!r.closest('#wkDock') && !document.querySelector('.ex-block .rir-row') && r.querySelectorAll('.rir-btn').length === 4;
  }));
  const vs = await page.textContent('.ex-block[data-ex="0"] .ex-vs');
  t.check('the comparison is one quiet line: +2.5 kg on last time', /\+2\.5 kg on last time/.test(vs) && await page.evaluate(() => document.querySelector('.ex-vs').classList.contains('ahead')), vs);
  await page.click('.rir-row [data-rir="2"]');
  await page.waitForTimeout(300);
  let st = await readState(page);
  t.equal('one tap saves it on the set', st.activeWorkout.exercises[0].sets[0].rir, 2);
  t.check('the question goes, the set keeps a small mark', !(await page.$('.rir-row')) && /2 left/.test(await page.textContent(row(0, 0))));
  // ignoring it is fine: the next set takes its place
  await page.click(row(0, 1) + ' .set-done');
  await page.waitForTimeout(300);
  t.equal('ignored, it moves on to the next set', await page.evaluate(() => document.querySelector('.rir-row')?.dataset.rirFor), '0:1');
  t.check('the comparison counts the reps over the sets', /reps over 2 sets|Ahead|on last time/.test(await page.textContent('.ex-block[data-ex="0"] .ex-vs')));
  // all working sets with reps left: no "How did it feel?" needed
  for (const si of [1, 2, 3]) {
    if (si > 1) { await page.click(row(0, si) + ' .set-done'); await page.waitForTimeout(250); }
    await page.click('.rir-row [data-rir="3"]');
    await page.waitForTimeout(250);
  }
  t.check('every set answered: the feel question is not asked as well', !(await page.$('.feel-row')));

  // the coach reads it: plenty left in the tank on every set at the top of the range = a double step
  await page.evaluate(() => {
    const st = JSON.parse(localStorage.getItem('bela-gym-v1'));
    st.activeWorkout = null;
    st.settings.autoProgress = true;
    // a rising history, so no stall (and no automatic deload) gets in the way
    st.workouts.forEach((w, i) => { if (i) w.exercises[0].sets.forEach((s) => { s.weight = 80 - i * 2.5; }); });
    st.workouts[0].exercises[0].sets = [0, 1, 2].map(() => ({ weight: 80, reps: 8, done: true, type: 'N', rir: 3 }));
    localStorage.setItem('bela-gym-v1', JSON.stringify(st));
  });
  await page.reload();
  await page.waitForTimeout(600);
  await page.evaluate(() => document.querySelector('.tab[data-tab="workout"]').click());
  await page.waitForTimeout(300);
  await page.click('.tpl-item[data-tpl="tpl-push"]');
  await page.waitForTimeout(600);
  const auto = await page.textContent('.ex-block[data-ex="0"] .ex-coach');
  t.check('3+ reps left on every set: the coach jumps further and says why', /\+5 kg/.test(auto) && /reps left in the tank/.test(auto), auto);
  // the Settings switch turns the question off
  await page.evaluate(() => { const st = JSON.parse(localStorage.getItem('bela-gym-v1')); st.settings.askRir = false; localStorage.setItem('bela-gym-v1', JSON.stringify(st)); });
  await page.reload();
  await page.waitForTimeout(600);
  await page.evaluate(() => document.querySelector('#resumeWorkout, .mini-bar')?.click());
  await page.waitForTimeout(400);
  if (await page.$(row(0, 0) + ' .set-done')) {
    await page.click(row(0, 0) + ' .set-done');
    await page.waitForTimeout(300);
    t.check('switched off, nothing is asked', !(await page.$('.rir-row')));
  } else t.check('switched off, nothing is asked', false, 'logger did not open');
  await page.close();

  // ---- rest days ----
  page = await openApp(t.browser, { url: server.url, seed: build() });
  await page.evaluate(() => document.querySelector('.tab[data-tab="workout"]').click());
  await page.waitForTimeout(300);
  await page.click('#restToday');
  await page.waitForTimeout(300);
  st = await readState(page);
  const today = await page.evaluate(() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); });
  t.check('one tap makes today a rest day, kept in settings so it syncs', (st.settings.restDays || []).includes(today));
  t.check('the plan shows it as Rest', await page.evaluate(() => { const d = document.querySelector('.plan-day.is-today'); return !!d && d.classList.contains('is-rested') && /Rest/.test(d.textContent); }));
  t.check('and the button says it can be undone', /Undo rest day/.test(await page.textContent('#restToday')));
  // the workout habit is excused, not missed
  await page.evaluate(() => { document.querySelector('.tab[data-tab="today"]').click(); });
  await page.waitForTimeout(400);
  t.check('the Train habit is not due today, so it is not missed', await page.evaluate(() => {
    const r = document.querySelector('.hb-row[data-habit="h_train"]');
    return !r || r.classList.contains('is-off') || !document.querySelector('.hb-row[data-habit="h_train"]:not(.is-off)');
  }));
  // the day score counts the training part
  await page.evaluate(() => document.querySelector('.tab[data-tab="home"]').click());
  await page.waitForTimeout(300);
  await page.click('#homeAvatar');
  await page.waitForTimeout(400);
  const sc = await page.evaluate(() => document.querySelector('#scoreCard')?.textContent.replace(/\s+/g, ' ') || '');
  t.check('the day score gives training its 30', /Training 30\/30/.test(sc) && !/not logged|no session/.test(sc), sc);
  // and a past day can be marked from its day sheet
  const yKey = await page.evaluate(() => { const d = new Date(); d.setDate(d.getDate() - 2); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); });
  await page.evaluate(() => document.querySelector('.tab[data-tab="home"]').click());
  await page.waitForTimeout(300);
  const has = await page.$('.wd[data-day="' + yKey + '"]');
  if (has) {
    await page.click('.wd[data-day="' + yKey + '"]');
    await page.waitForTimeout(400);
    if (await page.$('#dsRest')) {
      await page.click('#dsRest');
      await page.waitForTimeout(300);
      t.check('a past day without training can be marked as rest', ((await readState(page)).settings.restDays || []).includes(yKey));
    } else t.check('a past day without training can be marked as rest', /Push|Pull|sets|rest day/i.test(await page.textContent('#sheetRoot')), 'that day had a workout');
  }
  t.equal('no page errors', page.errors.length, 0, page.errors.join(' | '));
  await page.close();
  await server.close();
};
