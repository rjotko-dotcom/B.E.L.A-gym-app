/* 16.18: he did Push on a Pull day and the plan still said Pull. A trained
   day shows what was done; when the routine he did is still ahead this week,
   the plan offers to swap the two — for this week only. */
const { openApp, readState } = require('./lib/harness');
const { build } = require('./lib/seed');

module.exports = async (t) => {
  const server = await t.serve({ serviceWorker: false });
  const idx = (new Date().getDay() + 6) % 7;      // 0 = Monday
  if (idx === 6) { t.check('(Sunday: no day left in the week to swap into — skipped)', true); await server.close(); return; }
  const seed = build();
  seed.schedule = Array.from({ length: 7 }, () => 'tpl-pull');
  seed.schedule[idx + 1] = 'tpl-push';
  const now = Date.now();
  // only this test's session in this week (the seed has its own Push Day yesterday)
  const mon = new Date(); mon.setHours(0, 0, 0, 0); mon.setDate(mon.getDate() - idx);
  seed.workouts = seed.workouts.filter((w) => w.startedAt < mon.getTime());
  // today, he did Push (the plan said Pull)
  seed.workouts.unshift({ id: 'wp', name: 'Push Day', tplId: 'tpl-push', startedAt: Math.max(now - 3600e3, new Date().setHours(0, 0, 1, 0)), finishedAt: now,   // in the first hour of a day an hour ago is yesterday
   
    exercises: [{ exerciseId: 'bench-press', sets: [{ weight: 80, reps: 8, done: true }] }] });
  const page = await openApp(t.browser, { url: server.url, seed });
  await page.evaluate(() => document.querySelector('.tab[data-tab="workout"]').click());
  await page.waitForTimeout(400);
  const day = (i) => page.evaluate((k) => { const b = document.querySelector('.plan-day[data-plan="' + k + '"]'); return { label: b.querySelector('b').textContent, swapped: b.classList.contains('is-swapped'), done: b.classList.contains('is-done') }; }, i);
  const today = await day(idx);
  t.check('a trained day shows what was done, not the plan', today.label === 'Push' && today.done && today.swapped, JSON.stringify(today));
  const banner = await page.textContent('.plan-swap');
  t.check('and the plan offers to swap the routine still ahead', /You did Push Day/.test(banner) && /instead of Pull Day/.test(banner), banner);
  await page.click('#planSwapYes');
  await page.waitForTimeout(400);
  const st = await readState(page);
  const wk = Object.values(st.planWeeks || {})[0] || [];
  t.check('swapped for this week only', wk[idx] === 'tpl-push' && wk[idx + 1] === 'tpl-pull' && st.schedule[idx + 1] === 'tpl-push', JSON.stringify({ wk, sch: st.schedule }));
  t.equal('the next day now says Pull', (await day(idx + 1)).label, 'Pull');
  t.check('and the suggestion is gone', !(await page.$('.plan-swap')));
  t.check('with an undo', /Undo/.test(await page.textContent('#toastRoot')));
  // Keep: say no and it does not ask again
  await page.click('#toastRoot .toast-btn');
  await page.waitForTimeout(400);
  t.check('undo brings the suggestion back', !!(await page.$('.plan-swap')));
  await page.click('#planSwapNo');
  await page.waitForTimeout(300);
  t.check('Keep leaves the plan and stops asking', !(await page.$('.plan-swap')) && !Object.keys((await readState(page)).planWeeks || {}).length);
  t.equal('no page errors', page.errors.length, 0, page.errors.join(' | '));
  await page.close();
  await server.close();
};
