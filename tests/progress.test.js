/* 17.1 — charts that hold their data, Profile answering "am I getting
   better", the coach saying a thing once and handing it to the Planner. */
const { openApp, readState } = require('./lib/harness');
const { build, dk } = require('./lib/seed');

module.exports = async (t) => {
  const server = await t.serve({ serviceWorker: false });

  // ---- without a goal: the figures alone ----
  const plain = await openApp(t.browser, { url: server.url, seed: build() });
  const charts = await plain.evaluate(() => {
    const C = window.BelaCharts, bad = [];
    [[95, 101.3], [92.5, 100], [78.3, 79.9], [80, 80], [0, 3], [0.1, 0.4], [0, 101], [99.9, 100.1], [0, 12345]].forEach(([lo, hi]) => {
      const k = C.niceTicks(hi, lo);
      if (k[0] > lo || k[k.length - 1] < hi) bad.push([lo, hi, k]);
    });
    const ys = (svg) => [...svg.matchAll(/cy="([\d.-]+)"/g)].map((m) => Number(m[1]));
    const line = C.lineChartSVG([95, 95, 101.3, 101.3].map((v, i) => ({ t: i * 864e5, v })), 'kg', 'x', '#fff');
    const bar = C.barChartSVG([{ v: 10, label: 'a' }, { v: 101, label: 'b' }]);
    const tops = [...bar.matchAll(/ V([\d.-]+) Q/g)].map((m) => Number(m[1]));
    return { bad, line: ys(line), tops, pad: C.CH.pad.t, foot: C.CH.h - C.CH.pad.b };
  });
  t.check('the ticks always cover the lowest and the highest value', !charts.bad.length, JSON.stringify(charts.bad));
  t.check('no point of a line is drawn above the top line', charts.line.length === 4 && charts.line.every((y) => y >= charts.pad && y <= charts.foot), charts.line.join(','));
  t.check('nor a bar', charts.tops.length === 2 && charts.tops.every((y) => y >= charts.pad), charts.tops.join(','));
  await plain.click('#homeAvatar');
  await plain.waitForTimeout(500);
  t.check('Profile opens on the week, led by whether he is getting better', await plain.evaluate(() => {
    const b = document.querySelector('#better'), seg = document.querySelector('#progSeg');
    return !!b && /Strength/.test(b.textContent) && /Trend weight/.test(b.textContent) && !!(seg.compareDocumentPosition(b) & 4);
  }));
  t.check('without a goal it shows none', !(await plain.$('#btGoals')));
  const settings = await plain.evaluate(async () => {
    document.querySelector('#profileSettings').click();
    await new Promise((r) => setTimeout(r, 300));
    return [...document.querySelectorAll('.set-head')].map((x) => x.textContent).join(',');
  });
  t.equal('Settings is grouped', settings, 'You,Training,Nutrition,Habits,Connections,Backup and export,About,Delete data');
  t.equal('no page errors', plain.errors.length, 0, plain.errors.join(' | '));
  await plain.close();

  // ---- with one goal and no season ----
  const seed = build();
  const now = Date.now();
  // enough sessions of pressing alone for the coach to miss the back; a fast loss for it to flag
  for (let i = 9; i <= 26; i += 3) seed.workouts.push({ id: 'p' + i, name: 'Push Day', startedAt: now - i * 864e5, finishedAt: now - i * 864e5 + 36e5,
    exercises: [{ exerciseId: 'bench-press', sets: [0, 0, 0, 0].map(() => ({ weight: 70 + (26 - i), reps: 8, done: true })) }] });
  const goal = (o) => Object.assign({ ref: null, start: 0, target: 1, unit: '', value: 0, due: null, obstacle: '', plan: '', createdAt: now - 20 * 864e5, doneAt: null, archived: false }, o);
  seed.settings.life = { v: 1, vision: { statement: 'Strong', why: '', at: 1 }, season: null, past: [],
    goals: [goal({ id: 'g1', title: 'Row 90 kg', area: 'body', metric: 'e1rm', ref: 'barbell-row', start: 60, target: 90, unit: 'kg' })],
    tasks: [], reflections: {}, reviews: {}, habitArea: {} };
  const page = await openApp(t.browser, { url: server.url, seed });
  // Home carries the goal and the day, without a season, and still fits
  const strip = await page.evaluate(() => { const v = document.querySelector('#view'); return { goal: (document.querySelector('#homeGoal') || {}).textContent || '', day: (document.querySelector('#homeDay') || {}).textContent || '', over: v.scrollHeight - v.clientHeight }; });
  t.check('Home shows the main goal and how much of today is done', /Row 90 kg/.test(strip.goal) && /\d+\/\d+/.test(strip.day), JSON.stringify(strip));
  t.check('and still fits without scrolling', strip.over <= 1, strip.over);
  await page.click('#homeGoal');
  await page.waitForTimeout(400);
  t.check('the goal opens in the Planner', await page.evaluate(() => document.querySelector('.tab.active')?.dataset.tab === 'today'));
  await page.evaluate(() => document.querySelector('.tab[data-tab="home"]').click());
  await page.waitForTimeout(400);
  await page.click('#homeAvatar');
  await page.waitForTimeout(500);
  const goals = await page.evaluate(() => (document.querySelector('#btGoals') || {}).textContent || '');
  t.check('his goals are on Profile, and no climb', /Row 90 kg/.test(goals) && !/climb|Day \d/i.test(goals), goals);
  await page.click('#btGoals');
  await page.waitForTimeout(400);
  t.check('and lead to the Planner', await page.evaluate(() => document.querySelector('.tab.active')?.dataset.tab === 'today'));

  await page.evaluate(() => document.querySelector('.tab[data-tab="workout"]').click());
  await page.waitForTimeout(400);
  await page.click('#coachCard');
  await page.waitForTimeout(500);
  const seen = await page.evaluate(() => {
    const titles = [...document.querySelectorAll('.cf-text > b')].map((x) => x.textContent);
    return { titles, first: (document.querySelector('.co-week .cf') || {}).textContent || '' };
  });
  t.equal('no finding is said twice', new Set(seen.titles).size, seen.titles.length, seen.titles.join(' | '));
  t.check('what serves a goal comes first and says so', /For Row 90 kg/.test(seen.first), seen.first);
  const planned = async () => (await readState(page)).settings.life.tasks;
  await page.click('.co-week .cf [data-plan]');
  await page.waitForTimeout(400);
  const tasks = await planned();
  t.check('Plan it makes one task in the Planner for that goal', tasks.length === 1 && tasks[0].goalId === 'g1' && /^Add sets for/.test(tasks[0].title) && tasks[0].date >= dk(new Date()), JSON.stringify(tasks));
  t.check('and then says which day it is on', /^Planned for (today|tomorrow|Monday)$/.test(await page.evaluate(() => document.querySelector('.co-week .cf [data-plan]').textContent)));
  await page.click('#toastRoot button');
  await page.waitForTimeout(400);
  t.equal('undo takes it back', (await planned()).length, 0);
  t.equal('no page errors with a goal', page.errors.length, 0, page.errors.join(' | '));
  await page.close();
  await server.close();
};
