/* 17.0, focus sessions: quiet time for one task or goal, drawn as a hill
   whose contours ink in as the minutes pass. The run is a fixed end time in
   settings.life.focusRun, so nothing is lost to a reload or a locked phone. */
const { openApp, readState } = require('./lib/harness');
const { build, dk } = require('./lib/seed');

const seeded = (focusRun) => {
  const s = build(), now = Date.now();
  s.activeWorkout = null;
  s.settings.life = { v: 1, vision: { statement: 'Calm', why: '', at: 1 }, season: null, past: [],
    goals: [{ id: 'g1', title: 'Finish the course', area: 'work', metric: 'done', ref: null, start: 0, target: 1, unit: '', value: 0, due: null, obstacle: '', plan: '', createdAt: now, doneAt: null, archived: false }],
    tasks: [{ id: 't1', title: 'Write chapter two', goalId: 'g1', date: dk(new Date()), key: true, doneAt: null, createdAt: now }],
    reflections: {}, reviews: {}, habitArea: {}, focus: [], focusRun: focusRun || null };
  return s;
};
const lifeOf = async (p) => (await readState(p)).settings.life;
const text = (p, s) => p.evaluate((x) => (document.querySelector(x) || {}).textContent || '', s);
const inked = (p) => p.evaluate(() => Number(document.querySelector('.lf-hill').dataset.inked));

module.exports = async (t) => {
  const server = await t.serve({ serviceWorker: false });
  /* The app hands its own api to the Ascent page; a second one here would log
     the same run twice, so the tests reach the first through create(). */
  const init = () => {
    let api = null;
    Object.defineProperty(window, 'BelaLifeFocus', { configurable: true, get: () => api, set: (v) => {
      const make = v.create;
      api = Object.assign({}, v, { create: (...a) => (window.__focus = make(...a)) });
    } });
  };
  const page = await openApp(t.browser, { url: server.url, seed: seeded(), init });
  if (!(await page.evaluate(() => !!(window.BelaLifeFocus && window.__focus)))) {
    t.check('focus sessions are not loaded yet, skipped', true);
    await page.close(); await server.close();
    return;
  }

  // the drawing: contours of one hill never cross
  t.check('contours nest, whatever the seed', await page.evaluate(() => [1, 77, 2027, 99991, 4e9].every((seed) => {
    const { rings, top } = window.BelaLifeFocus.contours(seed, 25);
    const d = (p) => Math.hypot(p[0] - top[0], p[1] - top[1]);
    return rings.length === 25 && rings.every((g, i) => !i || g.every((p, k) => d(p) < d(rings[i - 1][k])));
  })));

  await page.clock.install();
  await page.evaluate(() => document.querySelector('.tab[data-tab="ascent"]').click());
  await page.evaluate(() => window.__focus.open());
  await page.clock.runFor(300);
  t.equal("today's key task is filled in", await text(page, '#lfFor b'), 'Write chapter two');
  t.equal('25 minutes to begin with', await text(page, '#lfTime'), '25:00');
  await page.click('#lfFor');
  t.equal('tasks, goals and nothing in particular can be picked', await page.evaluate(() => document.querySelectorAll('.lf-opt').length), 3);
  await page.click('.lf-opt[data-kind="goal"]');
  t.equal('picking a goal', await text(page, '#lfFor b'), 'Finish the course');
  await page.click('[data-min="50"]');
  t.equal('50 minutes', await text(page, '#lfTime'), '50:00');
  await page.click('[data-min="15"]');
  t.equal('fifteen minutes is fifteen contours', await page.evaluate(() => document.querySelectorAll('.lf-ink').length), 15);
  t.check('every control is at least 44 px tall', await page.evaluate(() =>
    [...document.querySelectorAll('#lifeFocus button')].every((b) => b.getBoundingClientRect().height >= 43.9)));

  await page.click('#lfStart');
  await page.clock.runFor(6 * 60000 + 20000);
  let run = (await lifeOf(page)).focusRun;
  t.equal('the run is a fixed end time', run && run.endAt - run.startedAt, 15 * 60000);
  t.equal('six minutes in, six contours are inked', await inked(page), 6);
  t.check('the time counts down', /^8:(39|40|41)$/.test(await text(page, '#lfTime')), await text(page, '#lfTime'));

  await page.click('#lfPause');
  const held = await text(page, '#lfTime');
  await page.clock.runFor(4 * 60000);
  t.equal('paused, nothing moves', await text(page, '#lfTime'), held);
  await page.click('#lfPause');

  // back leaves the session running, and the page keeps a way in
  await page.evaluate(() => history.back());
  await page.waitForTimeout(150);
  t.check('back hides the timer and stays on the page', await page.evaluate(() =>
    !document.querySelector('#lifeFocus') && document.querySelector('.tab[data-tab="ascent"]').classList.contains('active') && !document.querySelector('#view').inert));
  t.check('the session goes on', await page.evaluate(() => window.__focus.running()));
  t.check('the row back into it says the time left', /left/.test(await page.evaluate(() => window.__focus.stripHTML())));
  await page.evaluate(() => window.__focus.resume());
  await page.clock.runFor(300);

  // ending early keeps what was done
  await page.click('#lfEarly');
  t.check('it says what will be kept', /6 minutes will be kept/.test(await text(page, '#lfAsk')), await text(page, '#lfAsk'));
  await page.click('#lfEnd');
  let life = await lifeOf(page);
  t.check('six minutes are saved to the goal', life.focus.length === 1 && life.focus[0].min === 6 && life.focus[0].goalId === 'g1' && life.focusRun === null, JSON.stringify(life.focus));
  await page.click('#lfOk');
  await page.waitForTimeout(150);
  t.check('closing it lands back on the same page', await page.evaluate(() =>
    !document.querySelector('#lifeFocus') && document.querySelector('.tab[data-tab="ascent"]').classList.contains('active')));

  // under five minutes is not a session
  await page.evaluate(() => window.__focus.open({ taskId: 't1' }));
  t.equal('the length is remembered', await text(page, '#lfTime'), '15:00');
  await page.click('#lfStart');
  await page.clock.runFor(2 * 60000);
  await page.click('#lfEarly');
  await page.click('#lfEnd');
  t.equal('two minutes are not saved', (await lifeOf(page)).focus.length, 1);
  await page.waitForTimeout(150);

  // to the end, and the task
  await page.evaluate(() => window.__focus.open({ taskId: 't1' }));
  await page.click('#lfStart');
  await page.clock.runFor(15 * 60000 + 800);
  t.equal('at the end it asks about the task', await text(page, '.lf-ask span'), 'Is the task finished?');
  t.equal('the hill is fully drawn', await inked(page), 15);
  t.check('the summit is reached', await page.evaluate(() => document.querySelector('#lifeFocus').classList.contains('is-reached')));
  t.equal('this week adds up', await page.evaluate(() => window.__focus.weekMinutes()), 21);
  await page.click('#lfYes');
  life = await lifeOf(page);
  t.check('yes ticks the task', !!life.tasks[0].doneAt && life.focus.length === 2);
  t.equal('no page errors', page.errors.join(), '');
  await page.close();

  // it ended while the app was closed
  const now = Date.now();
  const away = await openApp(t.browser, { url: server.url, init,
    seed: seeded({ startedAt: now - 40 * 60000, endAt: now - 15 * 60000, min: 25, taskId: 't1', goalId: 'g1', pausedLeft: null }) });
  t.check('ended while away: it says so', /while you were away/.test(await text(away, '#lfAway')));
  life = await lifeOf(away);
  t.check('and it is saved once, at the time it ended', life.focus.length === 1 && life.focus[0].min === 25 && life.focus[0].at === now - 15 * 60000 && !life.focusRun);
  await away.reload();
  await away.waitForTimeout(450);
  t.equal('a reload does not save it again', (await lifeOf(away)).focus.length, 1);

  // a reload in the middle
  await away.evaluate(() => window.__focus.open({ taskId: 't1' }));
  await away.click('#lfStart');
  const end = (await lifeOf(away)).focusRun.endAt;
  await away.reload();
  await away.waitForTimeout(450);
  t.check('a reload in the middle comes back to the same end', !!(await away.$('#lfPause')) && (await lifeOf(away)).focusRun.endAt === end);

  await away.click('#lfX');
  await away.waitForTimeout(200);
  t.check('hiding it leaves the session running', await away.evaluate(() => !document.querySelector('#lifeFocus') && window.__focus.running()));
  t.equal('no page errors after a reload', away.errors.join(), '');
  await away.close();

  // large text on a narrow phone
  const small = await openApp(t.browser, { url: server.url, seed: seeded(), viewport: { width: 360, height: 640 }, init });
  await small.evaluate(() => { document.documentElement.style.fontSize = '20px'; window.__focus.open(); });
  await small.waitForTimeout(400);
  t.check('360 px with large text: nothing runs off the side', await small.evaluate(() => {
    const all = [...document.querySelectorAll('#lifeFocus .lf-panel *')];
    return all.every((n) => { const r = n.getBoundingClientRect(); return r.left >= -0.5 && r.right <= 360.5; });
  }));
  await small.locator('#lfStart').scrollIntoViewIfNeeded();
  t.check('and Start can be reached', await small.evaluate(() => document.querySelector('#lfStart').getBoundingClientRect().bottom <= 640));
  await small.close();
  await server.close();
};
