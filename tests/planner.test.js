/* 18.0: the Planner. The frame (four views, one drawn range that stays),
   the Day view (tiles, top three, schedule, any other day) and the Month. */
const { openApp, readState } = require('./lib/harness');
const { build } = require('./lib/seed');

const dk = (o) => { const d = new Date(); d.setDate(d.getDate() + o); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

module.exports = async (t) => {
  const server = await t.serve({ serviceWorker: false });
  const seed = build();
  const task = (id, title, o) => ({ id, title, goalId: null, date: dk(0), key: false, doneAt: null, createdAt: Number(id.slice(1)), ...o });
  seed.settings.life = { v: 1, tasks: [task('t1', 'Call the bank', { key: true }), task('t2', 'Buy oats'), task('t3', 'Some day thing', { date: null }), task('t4', 'Pay the rent', { date: dk(1), time: '09:00' })],
    goals: [{ id: 'g1', title: 'Read 40 days', area: 'mind', metric: 'habit', ref: 'h_read', start: 0, target: 40, unit: 'days', value: 0, createdAt: 1, archived: false }] };
  const page = await openApp(t.browser, { url: server.url, seed });
  const click = (s) => page.evaluate((x) => document.querySelector(x).click(), s);
  const wait = (n) => page.waitForTimeout(n || 350);

  /* ---- plain words ---- */
  const said = (text, today) => page.evaluate(([a, b]) => { const p = window.BelaPlanner.parse(a, b); return [p.title, p.date, p.time].join('|'); }, [text, today || '2026-12-31']);   // a Thursday
  for (const [text, want] of [
    ['dentist tomorrow 15:00', 'dentist|2027-01-01|15:00'], ['call mum fri', 'call mum|2027-01-01|'], ['call mum on Friday at 9', 'call mum|2027-01-01|09:00'],
    ['kirpykla pirmadienį 9 val', 'kirpykla|2027-01-04|09:00'], ['rytoj nupirkti pieno', 'nupirkti pieno|2027-01-01|'], ['susitikimas trečiadienį 14:30', 'susitikimas|2027-01-06|14:30'],
    ['pay rent 5 jan', 'pay rent|2027-01-05|'], ['egzaminas sausio 12', 'egzaminas|2027-01-12|'], ['run in 3 days', 'run|2027-01-03|'], ['pietūs po 2 savaičių', 'pietūs|2027-01-14|'],
    ['meeting next monday 3pm', 'meeting|2027-01-04|15:00'], ['sun cream and a sat nav', 'sun cream and a sat nav||'], ['read 20 pages', 'read 20 pages||'], ['buy 2 may 2', 'buy 2|2027-05-02|'], ['gym thursday', 'gym|2027-01-07|']]) t.equal('"' + text + '" is understood', await said(text), want);

  /* ---- the day ---- */
  await click('.tab[data-tab="today"]');
  await wait(500);
  t.equal('four views, Day first', await page.evaluate(() => [...document.querySelectorAll('#plnSeg [data-v]')].map((b) => b.textContent + (b.classList.contains('is-on') ? '*' : '')).join(' ')), 'Day* Month Goals Year');
  const state = () => page.textContent('#plnState');
  const s0 = await state();
  t.check('one line says where the day stands', /^\d+ of \d+ done$/.test(s0), s0);
  t.check('a habit tile names the goal it feeds or its figure', (await page.textContent('[data-tile="habit:h_read"]')).length > 5);
  t.check('one filled white button at most', await page.evaluate(() => document.querySelectorAll('.pln-go, .pln .btn-primary').length <= 1));

  await page.evaluate(() => { window.__host = document.querySelector('#plnScene'); });
  const wasOn = await page.evaluate(() => document.querySelector('[data-tile="habit:h_sleep"]').classList.contains('is-done'));
  await click('[data-tile="habit:h_sleep"]');
  await wait();
  t.check('a tap on a tile does it', await page.evaluate((on) => document.querySelector('[data-tile="habit:h_sleep"]').classList.contains('is-done') !== on, wasOn));
  t.check('and the count follows', (await state()) !== s0);
  await click('[data-tile="habit:h_sleep"]');
  await wait();
  t.equal('a second tap takes it back', await state(), s0);
  t.check('the range is the same element, not a new one', await page.evaluate(() => window.__host === document.querySelector('#plnScene')));
  await page.dispatchEvent('[data-tile="habit:h_read"]', 'contextmenu');
  await wait();
  t.check('holding a habit opens how it has been going', await page.evaluate(() => /Read/.test(document.querySelector('#sheetRoot').textContent)));
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.querySelector('#sheetRoot .sheet-close, #sheetRoot [aria-label="Close"]')?.click());
  await wait(400);

  /* ---- tasks ---- */
  t.check('the key task is in the top three', /Call the bank/.test(await page.textContent('#plnTop')) && !/Buy oats/.test(await page.textContent('#plnTop')));
  await click('#plnTasks [data-task="t2"] [data-up]');
  await wait();
  t.check('another one can be moved up', /Buy oats/.test(await page.textContent('#plnTop')) && (await readState(page)).settings.life.tasks.find((x) => x.id === 't2').key);
  await page.evaluate(() => window.scrollTo(0, 420));
  await click('[data-task="t1"] [data-tick]');
  t.check('a ticked task is saved at once', !!(await readState(page)).settings.life.tasks.find((x) => x.id === 't1').doneAt);
  await wait(800);
  t.check('and settles under the open one', await page.evaluate(() => [...document.querySelectorAll('#plnTop [data-task]')].map((x) => x.dataset.task).join() === 't2,t1'));

  t.equal('and the page does not jump', await page.evaluate(() => Math.round(scrollY)), 420);

  await page.click('#plnIn');
  await page.fill('#plnIn', 'dentist tomorrow 15:00');
  await wait(200);
  t.check('what was understood shows before saving', /Tomorrow/.test(await page.textContent('#plnChips .is-said')) && /15:00/.test(await page.textContent('#plnChips')));
  await page.keyboard.press('Enter');
  await wait();
  const added = (await readState(page)).settings.life.tasks.find((x) => x.title === 'Dentist') || {};
  t.equal('it is kept with its day and time', added.date + ' ' + added.time, dk(1) + ' 15:00');
  t.check('the line is empty and ready for the next one', await page.evaluate(() => document.activeElement.id === 'plnIn' && document.activeElement.value === ''));
  await page.fill('#plnIn', 'monday report');
  await wait(200);
  await page.click('#plnChips [data-clear="date"]');
  await page.keyboard.press('Enter');
  await wait();
  const plain = (await readState(page)).settings.life.tasks.find((x) => x.title === 'Monday report') || {};
  t.equal('a wrong guess can be taken back, words and all', plain.date, dk(0));
  await click('[data-fold="later"]');
  await wait();
  await click('[data-task="t3"] [data-now]');
  await wait();
  t.equal('a later task comes to today in one tap', (await readState(page)).settings.life.tasks.find((x) => x.id === 't3').date, dk(0));
  await page.evaluate(() => { document.activeElement.blur(); window.scrollTo(0, 0); });

  /* ---- other days ---- */
  const goTo = async (k) => { await page.evaluate((x) => { const b = document.querySelector('#plnWeek [data-key="' + x + '"]'); if (b) b.click(); }, k); await wait(); return page.evaluate((x) => !!document.querySelector('#plnWeek .is-on[data-key="' + x + '"]'), k); };
  if (!(await goTo(dk(1)))) { await click('[data-v="month"]'); await wait(); if (dk(1).slice(0, 7) !== dk(0).slice(0, 7)) { await click('#plnNext'); await wait(); } await click('.pln-cell[data-day="' + dk(1) + '"]'); await wait(); }
  t.check('tomorrow says so', /Tomorrow/.test(await state()), await state());
  t.check('its timed tasks are on the schedule in order', await page.evaluate(() => [...document.querySelectorAll('#plnSched .pln-ev-t')].map((x) => x.textContent).filter((x) => /:/.test(x)).join() === '09:00,15:00'));
  await click('#plnPlan');
  await wait();
  await click('[data-plan="rest"]');
  await wait(500);
  t.check('its workout can be changed, for that day only', /Rest day/.test(await page.textContent('[data-lead]')), await page.textContent('[data-lead]'));
  await click('#plnToday');
  await wait();
  t.check('Today brings him back', !(await page.$('#plnToday')) && /done$/.test(await state()));

  const swipe = (sel, dx) => page.evaluate(([q, d]) => {
    const w = document.querySelector(q), y = w.getBoundingClientRect().top + 20;
    const T = (n, x) => { const f = new Touch({ identifier: 1, target: w, clientX: x, clientY: y }); w.dispatchEvent(new TouchEvent(n, { bubbles: true, cancelable: true, touches: n === 'touchend' ? [] : [f], changedTouches: [f] })); };
    T('touchstart', 190); T('touchmove', 190 + d / 2); T('touchend', 190 + d);
  }, [sel, dx]);
  await swipe('#plnWeek', 120);
  await wait();
  t.check('a swipe along the week goes to the week before, not to another tab', await page.evaluate((k) => !!document.querySelector('#plnWeek .is-on[data-key="' + k + '"]'), dk(-7)) && await page.evaluate(() => document.querySelector('.tab.active').dataset.tab === 'today'));
  await swipe('#plnScene', -120);
  await wait();
  t.check('along the range it is one day', await page.evaluate((k) => !!document.querySelector('#plnWeek .is-on[data-key="' + k + '"]'), dk(-6)));
  await click('#plnToday');
  await wait();

  /* ---- month ---- */
  await click('[data-v="month"]');
  await wait(500);
  const cells = await page.evaluate(() => document.querySelectorAll('.pln-cell').length);
  const nowD = new Date();
  t.equal('a cell for every day of the month', cells, new Date(nowD.getFullYear(), nowD.getMonth() + 1, 0).getDate());
  t.check('no cell is too small to hit', await page.evaluate(() => { const r = document.querySelector('.pln-cell').getBoundingClientRect(); return r.width >= 44 && r.height >= 44; }));
  const name = await page.textContent('.pln-head h2');
  await click('#plnPrev');
  await wait();
  t.check('the month before', (await page.textContent('.pln-head h2')) !== name);
  await click('.pln-cell');
  await wait(500);
  t.check('a day opens in Day', !!(await page.$('#plnWeek')) && !!(await page.$('#plnToday')) && !!(await page.$('#plnPast')));
  t.check('nothing is wider than the phone', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  t.equal('no page errors', page.errors.length, 0, page.errors.join(' | '));
  await page.close();

  /* ---- the first day: nothing at all yet ---- */
  const bare = build();
  bare.settings.habits = []; bare.habits = []; bare.schedule = []; bare.workouts = []; bare.nutrition.meals = []; bare.nutrition.targets = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
  delete bare.settings.life;
  const p2 = await openApp(t.browser, { url: server.url, seed: bare });
  await p2.evaluate(() => document.querySelector('.tab[data-tab="today"]').click());
  await p2.waitForTimeout(500);
  t.check('an empty day still has the add line and no scolding', !!(await p2.$('#plnIn')) && !/0 of/.test(await p2.textContent('#plnState')), await p2.textContent('#plnState'));
  t.equal('no page errors on an empty day', p2.errors.length, 0, p2.errors.join(' | '));
  if (process.env.SHOT_EMPTY) await p2.screenshot({ path: process.env.SHOT_EMPTY, scale: 'css' });
  await p2.close();
  await server.close();
};
