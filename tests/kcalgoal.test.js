/* 16.14, a day a little under its calories but on its protein is a good
   day, not a missed one. He asked: 500 kcal short with the protein hit —
   failed? No, and the app should never push biscuits to fill the number.
   Within 10% is on target; a quarter under still counts once the protein is
   in; on a cut any day under counts with the protein in. Over by more than
   10% is still not on target. The seed's goal is 2,800 kcal / 180 g. */
const { openApp, readState } = require('./lib/harness');
const { build, dk } = require('./lib/seed');

module.exports = async (t) => {
  const server = await t.serve({ serviceWorker: false });
  const day = (back) => { const d = new Date(); d.setDate(d.getDate() - back); return dk(d); };
  const meal = (back, kcal, protein) => ({ id: 'k' + back, date: day(back), slot: 'lunch', time: '12:00', name: 'Food', kcal, protein, carbs: 200, fat: 60 });
  const seedFor = (goalWeight) => {
    const seed = build();
    seed.settings.goalWeight = goalWeight;
    seed.habits.push({ id: 'h_kcal', name: 'Calories', icon: 'check', source: 'kcal' });
    /* The week card is Monday to Sunday (16.16), so the four test days sit in
       last week — Tuesday to Friday — whatever weekday the suite runs on;
       today carries the same 600-under day for the score and the habit. */
    const wd = (new Date().getDay() + 6) % 7;                // 0 = Monday
    seed.nutrition.meals = [
      meal(0, 2200, 180),
      meal(wd + 6, 2200, 180),   // 600 under, protein in: on target
      meal(wd + 5, 1800, 182),   // 1,000 under, protein in: only on a cut
      meal(wd + 4, 2000, 100),   // protein missed: not on target
      meal(wd + 3, 3200, 190),   // 14% over: not on target
    ];
    return seed;
  };
  const weekCard = async (page) => {
    await page.evaluate(() => document.querySelector('.tab[data-tab="meals"]').click());
    await page.waitForTimeout(500);
    // step back into last week
    const wd = (new Date().getDay() + 6) % 7;
    for (let i = 0; i < wd + 3; i++) await page.click('#dayPrev');
    await page.waitForTimeout(400);
    return page.evaluate(() => document.querySelector('.nut-week .nw-stats')?.textContent.replace(/\s+/g, ' ').trim() || '');
  };
  const scoreCard = async (page) => {
    await page.evaluate(() => document.querySelector('.tab[data-tab="home"]').click());
    await page.waitForTimeout(300);
    await page.click('#homeAvatar');
    await page.waitForTimeout(500);
    return page.evaluate(() => document.querySelector('#scoreCard')?.textContent.replace(/\s+/g, ' ').trim() || '');
  };

  // gaining (goal weight above the latest 78.3 kg)
  let page = await openApp(t.browser, { url: server.url, seed: seedFor(85) });
  let wk = await weekCard(page);
  t.check('600 under with the protein in is on target; 1,000 under, protein missed or 14% over are not', /Kcal on target\s*1\/4/.test(wk), wk);
  let sc = await scoreCard(page);
  t.check('the day score gives nutrition full marks', /Nutrition 30\/30/.test(sc), sc);
  t.check('and does not list the calories as still open', !/kcal short/.test(sc), sc);
  t.check('the calories habit counts it done', await page.evaluate(() => {
    document.querySelector('.tab[data-tab="today"]').click();
    return new Promise((r) => setTimeout(() => {
      const row = document.querySelector('.hb-row[data-habit="h_kcal"]');
      r(!!row && /is-done|done/.test(row.className));
    }, 400));
  }));
  await page.close();

  // cutting (goal weight below): any day under counts once the protein is in
  page = await openApp(t.browser, { url: server.url, seed: seedFor(75) });
  wk = await weekCard(page);
  t.check('on a cut, being well under with the protein in also counts', /Kcal on target\s*2\/4/.test(wk), wk);
  t.check('protein days are counted as before', /Protein hit\s*3\/4/.test(wk), wk);
  t.equal('no page errors', page.errors.length, 0, page.errors.join(' | '));
  await page.close();
  await server.close();
};
