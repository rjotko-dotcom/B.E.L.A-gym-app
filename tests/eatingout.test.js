/* 17.1 — what to eat now, eating out, and an honest "still measuring". */
const path = require('path');
const { openApp, readState } = require('./lib/harness');
const { build } = require('./lib/seed');

module.exports = async (t) => {
  const server = await t.serve({ serviceWorker: false });
  const seed = build();
  delete seed.settings.eatOut;
  const page = await openApp(t.browser, { url: server.url, seed });
  await page.addScriptTag({ path: path.join(__dirname, '../js/eating-out.js') });
  const eng = await page.evaluate(() => {
    const E = window.BelaEatOut, C = window.BelaCoach;
    const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
    const intake = {}, weights = [];
    for (let i = 1; i <= 19; i++) intake[day(i)] = { kcal: 2700, protein: 180 };
    for (let i = 0; i < 7; i++) weights.push({ date: day(i), value: 79 });
    const f = C.nutrition({ intake, weights, targets: { kcal: 2700, protein: 180 } }).findings.find((x) => x.key === 'kcal');
    return { n: E.DISHES.length, unique: new Set(E.DISHES.map((d) => d.id)).size,
      off: E.DISHES.filter((d) => Math.abs(d.protein * 4 + d.carbs * 4 + d.fat * 9 - d.kcal) > d.kcal * 0.06).map((d) => d.id),
      s: E.estimate('cepelinai', 's').kcal, m: E.estimate('cepelinai', 'n').kcal, l: E.estimate('cepelinai', 'l').kcal,
      find: E.search('saltib').map((d) => d.id), measuring: f && f.body };
  });
  t.check('about thirty dishes, each once', eng.n >= 28 && eng.unique === eng.n, String(eng.n));
  t.equal('every dish adds up: macros and calories agree', eng.off.join(','), '');
  t.check('the plate size moves the estimate', eng.s < eng.m && eng.m < eng.l, [eng.s, eng.m, eng.l].join(' '));
  t.equal('found without the Lithuanian letters', eng.find.join(','), 'saltibarsciai');
  t.equal('measuring says only what is missing', eng.measuring, 'Still needed: weigh-ins over 3 more days.');

  await page.evaluate(() => document.querySelector('.tab[data-tab="meals"]').click());
  await page.waitForTimeout(500);
  const n0 = (await readState(page)).nutrition.meals.length;
  t.check('up to three protein foods under the hero', await page.evaluate(() => { const n = document.querySelectorAll('#nutNext .nx-food').length; return n >= 1 && n <= 3; }));
  await page.click('#nutNext .nx-food');
  await page.waitForTimeout(400);
  const st = await readState(page);
  t.check('one tap logs one', st.nutrition.meals.length === n0 + 1 && st.nutrition.meals[n0].protein >= 15, JSON.stringify(st.nutrition.meals[n0]));
  t.check('with an undo', /Undo/.test(await page.textContent('#toastRoot')));

  await page.click('.slot-add[data-slot="dinner"]');
  await page.waitForTimeout(400);
  await page.click('#eatOut');
  await page.waitForTimeout(400);
  await page.fill('#eoSearch', 'kebab');
  await page.click('[data-dish="kebabas"]');
  await page.click('#eoSize [data-size="l"]');
  t.check('the estimate gives its range', /about [\d,]+kcal/.test(await page.textContent('.eo-est')) && /between/.test(await page.textContent('.eo-est')));
  await page.click('#eoLog');
  await page.waitForTimeout(500);
  const st2 = await readState(page);
  const m = st2.nutrition.meals[st2.nutrition.meals.length - 1];
  t.check('logged to the chosen meal, marked as about', m.slot === 'dinner' && /^Kebabas · large plate, about$/.test(m.name), JSON.stringify(m));
  t.equal('and remembered', JSON.stringify(st2.settings.eatOut), JSON.stringify([{ id: 'kebabas', size: 'l' }]));
  await page.evaluate(() => { delete window.BelaEatOut; });
  await page.click('#addMeal');
  await page.waitForTimeout(400);
  t.check('without its file the row is simply not there', !(await page.$('#eatOut')) && !!(await page.$('#recipeOpen')));
  t.equal('no page errors', page.errors.length, 0, page.errors.join(' | '));
  await page.close();
  await server.close();
};
