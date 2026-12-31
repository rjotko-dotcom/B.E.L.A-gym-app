/* 16.10, Today: he asked for Plan and Info (and the habits) on one page —
   the calendar first, kept fresh on its own, then the morning brief, today's
   habits and the rest of what the PC said. Five tabs since Ascent (17.0). */
const { openApp, readState } = require('./lib/harness');
const { build } = require('./lib/seed');

const dk = (o) => { const d = new Date(); d.setDate(d.getDate() + o); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

module.exports = async (t) => {
  const server = await t.serve({ serviceWorker: false });
  const now = Date.now();
  const plan = { at: now - 10 * 60000, items: [
    { date: dk(0), time: '10:00', title: 'Verslo tyrimai', kind: 'seminar', area: 'university', label: 'seminaras' },
    { date: dk(2), time: '09:00', title: 'Įmonės veiklos vertinimas', kind: 'lecture', area: 'university' },
    { date: dk(12), time: '', title: 'Egzaminas: Mikroekonomika', kind: 'exam', area: 'university' } ] };
  const feedDoc = { protocol: 1, lastPollAt: now, lastError: null, messages: [
    { id: 'b1', at: now - 2 * 3600e3, title: 'B.E.L.A: Morning brief', body: 'Today: 1 seminaras.\nMoney: €352 spent.', read: false },
    { id: 'a1', at: now - 3 * 3600e3, title: 'B.E.L.A: Backup has not run', body: 'Five days.', read: false } ] };
  const page = await openApp(t.browser, { url: server.url, seed: build(), init: () => {} });
  let agendaAsked = 0;
  await page.route('**/bela/agenda', (r) => { agendaAsked++; r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
    body: JSON.stringify({ items: [...plan.items, { date: dk(1), time: '12:00', title: 'Naujas seminaras', kind: 'seminar', area: 'university' }] }) }); });
  await page.route('**/ntfy.sh/**', (r) => r.fulfill({ status: 200, body: '' }));
  await page.evaluate(([pl, fd]) => {
    localStorage.setItem('bela-sync-pc', JSON.stringify({ host: location.host, code: '1' }));
    localStorage.setItem('bela-plan-v1', JSON.stringify(pl));
    localStorage.setItem('bela-feed-v1', JSON.stringify(fd));
    localStorage.setItem('bela-feed-cfg', JSON.stringify({ topic: 'bela-test' }));
  }, [plan, feedDoc]);
  await page.reload();
  await page.waitForTimeout(600);

  const tabs = await page.evaluate(() => [...document.querySelectorAll('.tab')].map((x) => x.dataset.tab).join(','));
  t.equal('Habits, Plan and Info are one tab; Ascent sits in the middle', tabs, 'home,workout,ascent,meals,today');
  t.check('Today carries the unread count', await page.evaluate(() => !document.querySelector('.tab[data-tab="today"] #belaTabDot').hidden));

  await page.evaluate(() => document.querySelector('.tab[data-tab="today"]').click());
  await page.waitForTimeout(700);
  const order = await page.evaluate(() => [...document.querySelectorAll('#view > section')].map((s) => s.id || (s.classList.contains('td-brief') ? 'brief' : '?')).join(','));
  t.equal('the calendar first, then the brief, his day, the rest', order, 'tdCal,brief,tdLeft,tdFeed');
  t.check('the calendar shows this week', /Verslo tyrimai/.test(await page.textContent('#tdCal')) && /Įmonės veiklos/.test(await page.textContent('#tdCal')));
  t.check('and keeps the weeks after behind a tap', !/Mikroekonomika/.test(await page.textContent('#tdCal')) && !!(await page.$('#agdAll')));
  t.check('the morning brief is shown', /Morning brief/i.test(await page.textContent('.td-brief')) && /€352/.test(await page.textContent('.td-brief')));
  t.check('and not shown twice in the feed', !/Morning brief/.test(await page.textContent('#tdFeed')) && /Backup has not run/.test(await page.textContent('#tdFeed')));

  // a habit ticked right here
  const before = (await readState(page)).habitLog;
  await page.evaluate(() => document.querySelector('#tdHabits .hb-row[data-habit="h_sleep"]').click());
  await page.waitForTimeout(400);
  const after = (await readState(page)).habitLog;
  t.check('habits tick on Today', JSON.stringify(before) !== JSON.stringify(after));
  await page.evaluate(() => document.querySelector('#hbAll').click());
  await page.waitForTimeout(500);
  t.check('the full habit calendar is one tap in', !!(await page.$('.hc-grid')) && await page.evaluate(() => document.querySelector('.tab.active').dataset.tab === 'today'));
  await page.evaluate(() => document.querySelector('#hbBack').click());
  await page.waitForTimeout(400);
  t.check('and back again', !!(await page.$('#tdCal')));

  // the calendar refreshes on its own when it is old
  await page.evaluate(() => { const c = JSON.parse(localStorage.getItem('bela-plan-v1')); c.at = Date.now() - 3600e3; localStorage.setItem('bela-plan-v1', JSON.stringify(c)); });
  await page.evaluate(() => { document.querySelector('.tab[data-tab="meals"]').click(); document.querySelector('.tab[data-tab="today"]').click(); });
  await page.waitForTimeout(1200);
  t.check('an old calendar is fetched again on its own', agendaAsked >= 1 && /Naujas seminaras/.test(await page.textContent('#tdCal')), String(agendaAsked));

  // leaving Today marks the feed read (to Workouts: Home steps back in history, which in a
  // test page would walk back across the reload above)
  await page.evaluate(() => document.querySelector('.tab[data-tab="workout"]').click());
  await page.waitForTimeout(300);
  t.check('leaving Today marks what was there read', await page.evaluate(() => document.querySelector('#belaTabDot').hidden));
  t.equal('no page errors', page.errors.length, 0, page.errors.join(' | '));
  await page.close();

  // old routes (a notification for the feed, a widget's habits button) land on Today
  const p2 = await openApp(t.browser, { url: server.url + '?go=habits', seed: build() });
  await p2.waitForTimeout(400);
  t.check('the old ways in land on Today', await p2.evaluate(() => document.querySelector('.tab.active')?.dataset.tab === 'today'));
  await p2.close();

  // 17.1: with nothing paired the day comes first and the PC takes a line each
  const at = (h) => { const d = new Date(); while (d.getDay() !== 3) d.setDate(d.getDate() - 1); d.setHours(h, 0, 0, 0); return d; };
  const seed = build();
  const start = at(12); start.setDate(start.getDate() - 9);
  const k = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  seed.settings.life = { v: 1, season: { id: 's', name: 'Climb', start: k(start), weeks: 12, seed: 1 }, tasks: [{ id: 't1', title: 'Call the bank', goalId: null, date: k(at(12)), key: false, doneAt: null, createdAt: 1 }],
    goals: [{ id: 'g1', title: 'Read 40 days', area: 'mind', metric: 'habit', ref: 'h_read', start: 0, target: 40, unit: 'days', value: 0, createdAt: 1, archived: false }] };
  const p3 = await openApp(t.browser, { url: server.url, seed });
  await p3.clock.setFixedTime(at(21));
  await p3.evaluate(() => document.querySelector('.tab[data-tab="today"]').click());
  await p3.waitForTimeout(500);
  t.equal('unpaired, his day leads and the calendar waits below', await p3.evaluate(() => [...document.querySelectorAll('#view > section')].map((s) => s.id).join(',')), 'tdLeft,tdCal,tdFeed');
  t.check('and is one slim line', await p3.evaluate(() => document.querySelector('#tdCal').offsetHeight < 90 && !!document.querySelector('#agdPair')));
  t.check('tasks and habits are counted together', /^\d+ of \d+ left$/.test(await p3.textContent('.td-lead .td-sub')), await p3.textContent('.td-lead .td-sub'));
  t.check('a habit names the goal it feeds', /Read 40 days/.test(await p3.textContent('.hb-row[data-habit="h_read"]')));
  t.check('in the evening the day can be closed from here', /Close the day/.test(await p3.textContent('#tdDue')));
  await p3.dispatchEvent('.hb-row[data-habit="h_read"]', 'contextmenu');
  await p3.waitForTimeout(400);
  t.check('its sheet links to the goal', /Read 40 days/.test(await p3.textContent('#hdGoal')));
  await p3.click('#hdEdit');
  await p3.waitForTimeout(500);
  await p3.click('#hbArea [data-area="work"]');
  await p3.click('#hbSave');
  await p3.waitForTimeout(400);
  t.equal('the part of life he picks is kept', (await readState(p3)).settings.life.habitArea.h_read, 'work');
  await p3.evaluate(() => document.querySelector('.tab[data-tab="home"]').click());
  await p3.waitForTimeout(400);
  t.check('Home: the line of the evening, once', /Close the day/.test(await p3.textContent('#homeNow')) && !/Next:/.test(await p3.textContent('#lifeStrip')));
  await p3.click('#homeNow');
  await p3.waitForTimeout(500);
  t.check('and it opens it', await p3.evaluate(() => !!document.querySelector('#sheetRoot').children.length));
  t.equal('no page errors here either', p3.errors.length, 0, p3.errors.join(' | '));
  await p3.close();
  await server.close();
};
