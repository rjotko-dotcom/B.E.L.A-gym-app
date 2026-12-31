/* You vs you (18.2): the comparison itself (pure), the card on Profile, the
   sheet with its periods and lifts, the other ways in, and what it does with
   little or no history. Dates are counted back from today, so any weekday works. */
const { serve, openApp } = require('./lib/harness');
const { build } = require('./lib/seed');
const E = require('../js/life-engine.js');
const V = require('../js/versus.js');

const DAY = 864e5;
const key = (i) => new Date(Date.now() - i * DAY).toLocaleDateString('sv');

/* a snapshot by hand: `f(i)` says what happened i days ago */
function snap(days, f, more = {}) {
  const today = '2026-06-17', at = {}, sessions = [], lifts = {}, weights = [];
  for (let i = days - 1; i >= 0; i--) {
    const k = E.addDays(today, -i), d = f(i) || {};
    at[k] = { trained: !!d.lift, rest: false, kcal: d.food ? 2300 : 0, protein: d.protein ? 170 : 90, proteinTarget: 165, proteinOk: !!d.protein, kcalOk: true, logged: !!d.food, weighed: false, habits: d.habits || [] };
    if (d.lift) { sessions.push({ date: k, name: 'Push', volume: d.lift * 24 }); (lifts.bench = lifts.bench || { name: 'Bench', sessions: [] }).sessions.push({ date: k, weight: d.lift, weightReps: 8, reps: 8, top: d.lift, e1rm: d.lift * (1 + 8 / 30) }); }
    if (d.weight) weights.push({ date: k, value: d.weight });
  }
  const none = { trained: false, rest: false, kcal: 0, protein: 0, proteinTarget: 165, proteinOk: false, kcalOk: false, logged: false, weighed: false, habits: [] };
  return Object.assign({ today, hour: 10, unit: 'kg', life: E.emptyLife(), begun: E.addDays(today, 1 - days), day: (k) => at[k] || none,
    sessions: () => sessions, liftLog: () => lifts, weights, goalWeight: 0, proteinTarget: 165, plannedPerWeek: 3 }, more);
}

module.exports = async (t) => {
  // ---- the comparison ----
  let c = V.compare(snap(20, () => ({ food: 1 })), E, 'before');
  t.check('under four weeks there is nothing to compare, only how long to wait', !c.base && c.wait === 9, c.wait);
  c = V.compare(snap(36, () => ({ food: 1 })), E, 'before');
  t.equal('from four weeks on it compares two with two', c.base.span, 14);
  c = V.compare(snap(57, () => ({ food: 1 })), E, 'before');
  t.equal('and past eight, four with four', c.base.span, 28);
  const long = snap(420, (i) => ({ lift: i % 3 === 1 ? 100 - Math.floor(i / 28) * 2.5 : 0, food: 1, protein: i <= 28 ? i % 2 : i % 4 === 0, weight: i % 5 === 0 ? 80 + i / 28 : 0,
    habits: [{ id: 'read', due: true, done: i <= 28 }].concat(i <= 10 ? [{ id: 'new', due: true, done: false }] : []) }), { goalWeight: 75 });
  t.equal('a year of history offers every period it can fill', V.bases(long, E).list.map((b) => b.id).join(','), 'before,quarter,year');
  t.check('the start is offered once it is a period of its own', V.bases(snap(200, () => ({ food: 1 })), E).list.map((b) => b.id).join(',') === 'before,quarter,start');
  c = V.compare(long, E, 'before');
  const by = (id) => c.rows.find((r) => r.id === id);
  t.check('both windows are as long, and do not touch', E.diffDays(...c.windows.now) === 27 && E.diffDays(...c.windows.was) === 27 && E.diffDays(c.windows.was[1], c.windows.now[0]) === 1, JSON.stringify(c.windows));
  t.check('a morning without a session is not held against him', c.windows.now[1] === '2026-06-16');
  t.check('strength is up', by('strength').state === 'up' && by('strength').pct > 0, JSON.stringify(by('strength')));
  t.check('protein days are counted', by('protein').was === 7 && by('protein').now === 14, JSON.stringify(by('protein')));
  t.check('losing weight is ahead when the goal is lower', by('weight').state === 'up' && by('weight').diff < 0);
  t.check('a new habit does not pull the old ones down', !by('habits') || by('habits').now === 100, JSON.stringify(by('habits')));
  c = V.compare(Object.assign({}, long, { goalWeight: 0 }), E, 'before');
  t.check('without a goal weight it takes no side, and is not counted', by('weight').state === 'none' && c.of === c.rows.length - 1);
  c = V.compare(snap(80, (i) => ({ lift: i % 3 === 1 ? (i > 28 ? 100 : 90) : 0, food: i < 20 })), E, 'before');
  t.check('weaker is said as weaker', by('strength').state === 'down' && by('strength').pct === -10, JSON.stringify(by('strength')));
  t.check('food he did not log back then is left out', !by('protein'));
  c = V.compare(snap(80, (i) => ({ lift: i < 20 && i % 3 === 1 ? 90 : 0, food: 1, protein: 1 })), E, 'before');
  t.check('after Start fresh there is no workout row to look better by', !by('workouts') && !by('strength') && !!by('protein'));

  c = V.compare(snap(60, (i) => ({ lift: i < 38 && i % 3 === 1 ? 90 : 0, food: i < 38, protein: 1 })), E, 'before');
  t.check('nor when logging began halfway through the earlier period', !by('workouts') && !by('protein'));

  // ---- in the app ----
  const server = await serve({ serviceWorker: false });
  const seed = build();
  seed.workouts = []; seed.nutrition.meals = []; seed.nutrition.weights = [];
  const at = (i) => Date.now() - i * DAY;
  for (let i = 150; i >= 1; i--) {
    if (i % 3 === 1) seed.workouts.push({ id: 'v' + i, name: 'Push Day', startedAt: at(i), finishedAt: at(i) + 36e5, exercises: [['bench-press', i < 29 ? 90 : 80], ['squat', i < 29 ? 100 : 105]].map(([id, kg]) => ({ exerciseId: id, sets: [0, 0, 0].map(() => ({ weight: kg, reps: 8, done: true })) })) });
    seed.nutrition.meals.push({ id: 'm' + i, date: key(i), slot: 'lunch', name: 'Food', kcal: 2300, protein: i < 29 || i % 2 ? 190 : 60, carbs: 200, fat: 60 });
  }
  const page = await openApp(t.browser, { url: server.url, seed });
  await page.click('#homeAvatar');
  await page.waitForTimeout(700);
  const card = await page.evaluate(() => { const c = document.querySelector('.vs-card'); return { seg: document.querySelector('#progSeg .on').textContent, first: document.querySelector('#progSeg').nextElementSibling === c, text: c.textContent, rows: c.querySelectorAll('.vs-row').length }; });
  t.check('Profile opens on Progress, with You vs you first', card.seg === 'Progress' && card.first && /Ahead of yourself on \d of \d/.test(card.text), card.text.slice(0, 120));
  t.check('the card keeps to four figures at most', card.rows >= 2 && card.rows <= 4, card.rows);
  t.check('no second set of figures under it', !(await page.$('#btCoach')));
  t.check('the milestones are here too', await page.evaluate(() => /Milestones/.test(document.querySelector('.pw-short').textContent) && document.querySelectorAll('.pw-short .pw-mark').length <= 2));
  t.check('nothing asks him to act twice: that is on Workouts', !(await page.$('#view [data-deload]')));
  await page.click('.vs-card');
  await page.waitForTimeout(500);
  t.equal('the sheet offers the periods', await page.evaluate(() => [...document.querySelectorAll('#vsSeg [data-base]')].map((b) => b.textContent).join(',')), '4 weeks before,3 months ago,The start');
  const lifts = await page.evaluate(() => [...document.querySelectorAll('.vs-lift')].map((x) => x.className.match(/is-\w+/)[0] + ' ' + x.textContent).join(' | '));
  t.check('every lift, best set then and now', /is-up Barbell Bench Press80 × 8 → 90 × 8\+12\.5%/.test(lifts) && /is-down/.test(lifts), lifts);
  t.check('behind is quiet, not red', await page.evaluate(() => { const [r, g, b] = getComputedStyle(document.querySelector('.vs-lift.is-down em')).color.match(/\d+/g).map(Number); return Math.max(r, g, b) - Math.min(r, g, b) < 30; }));
  await page.click('#vsSeg [data-base="quarter"]');
  await page.waitForTimeout(300);
  t.check('another period redraws in place', /3 months ago/.test(await page.textContent('#vsBody')));
  await page.click('.vs-lift');
  await page.waitForTimeout(500);
  t.check('a lift opens its history', /Bench|Squat/.test(await page.textContent('#sheetRoot')) && !(await page.$('#sheetRoot #vsBody')));
  await page.evaluate(() => document.querySelector('#sheetRoot [data-close]').click());
  await page.waitForTimeout(500);
  await page.click('#pwAllMarks');
  await page.waitForTimeout(900);
  t.check('See all goes to the list in the Year', await page.evaluate(() => { const m = document.querySelector('#pwMarks'); if (!m) return false; const y = m.getBoundingClientRect().top; return y > -40 && y < innerHeight; }));
  t.check('the Year has a way in', !!(await page.$('.pg-year .vs-line')));
  await page.click('.tab[data-tab="workout"]');
  await page.waitForTimeout(500);
  t.check('and Workouts, about strength', /Strength|Stronger|As strong/.test(await page.textContent('#view .vs-line')));
  await page.click('#view .vs-line');
  await page.waitForTimeout(500);
  t.check('it opens the same sheet', !!(await page.$('#sheetRoot #vsBody')));
  t.equal('no page errors', page.errors.length, 0, page.errors.join(' | '));
  await page.close();

  // ---- narrow, with large text ----
  const small = await openApp(t.browser, { url: server.url, seed, viewport: { width: 360, height: 740 } });
  await small.addStyleTag({ content: 'html{font-size:20px !important}' });
  await small.click('#homeAvatar');
  await small.waitForTimeout(600);
  const over = () => small.evaluate(() => {
    const bad = [];
    document.querySelectorAll('.vh').forEach((x) => x.remove());      // spoken only
    document.querySelectorAll('.vs-top, .vs-lift, #progSeg, .vs-seg, .pw-short p').forEach((row) => {
      const kids = [...row.children].filter((x) => !x.classList.contains('seg-thumb') && x.tagName !== 'SMALL').map((x) => { const r = document.createRange(); r.selectNodeContents(x); return r.getBoundingClientRect(); });
      kids.forEach((a, i) => { if (a.right > innerWidth) bad.push('off ' + row.textContent); kids.slice(i + 1).forEach((b) => { if (a.right > b.left + 1 && b.right > a.left + 1 && a.bottom > b.top + 1 && b.bottom > a.top + 1) bad.push(row.textContent + JSON.stringify([a, b])); }); });
    });
    return bad;
  });
  let bad = await over();
  t.check('large text on a narrow phone: nothing runs together on Profile', !bad.length, bad.join(' | '));
  await small.click('.vs-card');
  await small.waitForTimeout(500);
  bad = await over();
  t.check('nor in the sheet', !bad.length, bad.join(' | '));
  await small.close();

  // ---- a new phone ----
  const fresh = build();
  fresh.workouts = []; fresh.nutrition.meals = []; fresh.nutrition.weights = []; fresh.habitLog = {};
  const empty = await openApp(t.browser, { url: server.url, seed: fresh });
  await empty.click('#homeAvatar');
  await empty.waitForTimeout(500);
  t.check('with nothing logged there is no card and no error', !(await empty.$('[data-versus]')) && empty.errors.length === 0, empty.errors.join(' | '));
  await empty.close();
  await server.close();
};
