/* Milestones, the weekly challenge and the weekly recap (18.1): the pure part
   against a small made-up log, then the cards and the recap in the app. */
const path = require('path');
const { openApp, serve } = require('./lib/harness');
const { build } = require('./lib/seed');
const E = require(path.join(__dirname, '..', 'js', 'life-engine.js'));
const M = require(path.join(__dirname, '..', 'js', 'life-marks.js'));

module.exports = async function marks(t) {
  // ---- pure ----  Thursday 16 July 2026
  const today = '2026-07-16', days = {};
  const snap = (o) => Object.assign({ today, hour: 12, unit: 'kg', begun: '2026-06-01', life: E.emptyLife(), weights: [], goalWeight: null, proteinTarget: 160, plannedPerWeek: 4, weeklySets: 10,
    day: (k) => days[k] || { habits: [] }, liftLog: () => ({}), sessions: () => [], muscles: () => ({}), muscleName: (m) => m }, o);
  const ses = (rows) => rows.map(([date, top, reps]) => ({ date, top, reps: reps || 5, weight: top, weightReps: reps || 5, e1rm: top * (1 + (reps || 5) / 30) }));
  const ids = (S) => M.milestones(S).all.map((m) => m.id + '@' + m.date);

  const bench = (rows) => ({ liftLog: () => ({ 'bench-press': { name: 'Barbell Bench Press', barbell: true, sessions: ses(rows) } }) });
  let got = ids(snap(bench([['2026-06-01', 90], ['2026-06-10', 97.5], ['2026-06-20', 100], ['2026-06-30', 95], ['2026-07-05', 100], ['2026-07-10', 122.5]])));
  t.check('a round weight counts once, on its day', got.filter((x) => x === 'lift:bench-press:100@2026-06-20').length === 1 && got.filter((x) => /:100@/.test(x)).length === 1, got.join(' '));
  t.check('where he started is not a milestone', !got.some((x) => /:(40|60|80)@/.test(x)));
  t.check('a jump past two steps is one milestone, the higher', got.includes('lift:bench-press:120@2026-07-10') && !got.some((x) => /gain:.*2026-07-10/.test(x)));
  got = ids(snap(Object.assign({ weights: [{ date: '2026-06-01', value: 80 }] }, bench([['2026-06-01', 75], ['2026-06-20', 80]]))));
  t.check('benching his own bodyweight', got.includes('ratio:bench-press:1@2026-06-20'), got.join(' '));
  const many = Array.from({ length: 26 }, (_, i) => ({ date: E.addDays('2026-06-01', i), name: 'Push', volume: 2000 }));
  got = M.milestones(snap({ sessions: () => many }));
  t.check('workouts and all he lifted are counted', got.all.some((m) => m.id === 'sessions:25' && m.date === '2026-06-25') && got.all.some((m) => m.id === 'lifted:50000' && m.date === '2026-06-25'));
  t.check('the next one says how far', got.next.some((n) => n.title === '50 workouts' && n.text === '24 to go'), JSON.stringify(got.next));
  const kept = E.emptyLife(); kept.kept = [{ id: 'lift:squat:140', date: '2026-01-05', kind: 'lift', title: '140 kg Squat' }];
  t.check('what was earned before a fresh start stays', ids(snap({ life: kept })).includes('lift:squat:140@2026-01-05'));

  // two weeks: trained 4 of 4, protein 2 of 7, all food logged
  for (let i = 0; i < 45; i++) { const k = E.addDays('2026-06-01', i), d = i % 7; days[k] = { trained: [0, 1, 3, 5].includes(d), logged: true, proteinOk: d === 0 || d === 3, proteinTarget: 160, weighed: d === 0, habits: [{ id: 'read', name: 'Read', due: true, done: d < 6 }] }; }
  const S = snap(), mon = '2026-07-13', o = M.offers(S, mon);
  t.equal('the weakest spot is offered first', o[0].title, 'Protein in on 4 days');
  t.check('nothing is offered that is out of reach', o.every((c) => { const p = M.progress(S, mon, c); return !p.done && (c.kind === 'muscle' || p.have + p.left >= c.target); }), JSON.stringify(o.map((x) => x.title)));
  t.check('on a Sunday it is too late to offer one', M.offers(Object.assign({}, S, { today: '2026-07-19' }), mon).length === 0);
  const plan = (o) => (M.offers(snap(Object.assign({ begun: null, day: () => null }, o)), mon).find((x) => x.kind === 'workouts') || {}).why;
  t.equal('a first week is a step to the plan, not the plan', plan({ plannedPerWeek: 4 }), 'A first step to the 4 you plan.');
  t.equal('unless it is all of it', plan({ plannedPerWeek: 2 }), 'As many as you planned.');
  let p = M.progress(S, mon, { kind: 'protein', target: 2 });
  t.check('progress is read from the log, with the day it was met', p.done === (days['2026-07-13'].proteinOk && days['2026-07-15'] ? p.have >= 2 : false) && p.days.length === 7 && p.days[4].future, JSON.stringify(p));
  t.check('an empty log offers nothing that breaks', Array.isArray(M.offers(snap({ begun: null, day: () => null }), mon)) && M.milestones(snap({ begun: null, day: () => null, life: null })).all.length === 0);
  const lift = M.bestLift(snap({ liftLog: () => ({ a: { name: 'Bench', sessions: ses([['2026-07-01', 100], ['2026-07-14', 102.5]]) }, b: { name: 'Squat', sessions: ses([['2026-07-01', 150], ['2026-07-14', 150]]) } }) }), mon);
  t.check('the best lift is the one that got better', lift.name === 'Bench' && lift.record && /\+2.5 kg/.test(lift.note), JSON.stringify(lift));

  // ---- in the app, on a Wednesday ----
  const server = await serve({ serviceWorker: false });
  const at = (dow, h) => { const d = new Date(); while (d.getDay() !== dow) d.setDate(d.getDate() - 1); d.setHours(h, 0, 0, 0); return d; };
  const page = await openApp(t.browser, { url: server.url, seed: build() });
  await page.clock.setFixedTime(at(3, 14));
  const tab = async (v) => { await page.evaluate(() => document.querySelector('.tab[data-tab="today"]').click()); if (v) await page.evaluate((v) => document.querySelector('#plnSeg [data-v="' + v + '"]').click(), v); await page.waitForTimeout(400); };
  const life = () => page.evaluate(() => JSON.parse(localStorage.getItem('bela-gym-v1')).settings.life || {});
  await tab('day');
  t.check('a challenge is offered', !!(await page.$('#pwTake')));
  const first = await page.textContent('.pw-card > b');
  await page.click('#pwSwap'); await page.waitForTimeout(250);
  t.check('and can be swapped', (await page.textContent('.pw-card > b')) !== first);
  await page.click('#pwTake'); await page.waitForTimeout(300);
  let l = await life();
  t.check('taken, it is this week\'s', Object.keys(l.challenges).length === 1 && !!Object.values(l.challenges)[0].title && !!(await page.$('#pwCard')));
  await page.click('#pwCard'); await page.waitForTimeout(350);
  await page.click('#pwDrop'); await page.waitForTimeout(400);
  l = await life();
  t.check('dropped, it goes quietly', Object.values(l.challenges)[0].skip === true && !(await page.$('.pw-card')));
  // a running workout is what the day's first tile is about
  await page.evaluate(() => document.querySelector('.tab[data-tab="workout"]').click()); await page.waitForTimeout(300);
  await page.evaluate(() => document.querySelector('[data-start], [data-tpl]').click()); await page.waitForTimeout(500);
  await page.evaluate(() => document.querySelector('#wkMin').click()); await page.waitForTimeout(300);
  await tab('day');
  t.check('a workout under way is resumed, not started', /In progress/.test(await page.textContent('.pln-tile.is-lead')) && (await page.textContent('#plnStart')) === 'Resume');
  await page.click('#plnStart'); await page.waitForTimeout(400);
  t.check('and that leads back to it', !!(await page.$('.wk-overlay')));
  // logging a set leaves the covered page alone; closing the logger brings it up to date
  await page.evaluate(() => { document.querySelector('#view').firstElementChild.dataset.same = '1'; });
  await page.evaluate(() => document.querySelector('.set-done').click()); await page.waitForTimeout(300);
  t.check('the page under the logger waits', !!(await page.$('#view [data-same]')));
  await page.evaluate(() => document.querySelector('#wkMin').click()); await page.waitForTimeout(300);
  t.check('and is drawn again when it closes', !(await page.$('#view [data-same]')));
  await tab('year');
  t.check('the year says what is coming up', /Coming up/.test(await page.textContent('#plnBody')));
  await page.click('#pgMore'); await page.waitForTimeout(300); await page.click('[data-act="review"]'); await page.waitForTimeout(500);
  t.check('the recap opens', /Weekly recap/.test(await page.textContent('.sheet h3')));
  t.check('its range runs from edge to edge', await page.evaluate(() => { const r = document.querySelector('.pw-ridge').getBoundingClientRect(), s = document.querySelector('.sheet').getBoundingClientRect(); return r.left <= s.left + 1 && r.right >= s.right - 1; }));
  for (let i = 0; i < 7 && !(await page.$('#pwShare')); i++) { await page.click('.flw-foot [data-next]'); await page.waitForTimeout(250); }
  t.check('and ends with one thing to do', !!(await page.$('#pwShare')) && /Plan next week/.test(await page.textContent('.flw-foot')));
  const pic = page.waitForEvent('download', { timeout: 8000 }).then((d) => d.suggestedFilename(), () => '');
  await page.click('#pwShare');
  t.check('the week can be sent as a picture', /^bela-week-.*\.png$/.test(await pic));
  await page.click('.flw-foot [data-next]'); await page.waitForTimeout(500);
  t.equal('planning starts past the figures he has just seen', await page.textContent('.flw-q'), 'What went well?');
  t.check('no page errors', !page.errors.length, page.errors.join(' | '));
  await page.close();

  // a habit deleted: what it earned stays, its challenge does not
  const seed3 = build(), wed = at(3, 14), key = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const monKey = key(at(1, 12) > wed ? new Date(at(1, 12) - 7 * 864e5) : at(1, 12)), log = seed3.habitLog;
  for (let i = 1; i < 45; i++) { const k = key(new Date(wed - i * 864e5)); (log[k] || (log[k] = {})).h_read = 30; }
  seed3.settings.life = { challenges: { [monKey]: { kind: 'habit', ref: 'h_read', target: 7, title: 'Read on 7 days', at: 1 } } };
  const p3 = await openApp(t.browser, { url: server.url, seed: seed3 });
  await p3.clock.setFixedTime(wed);
  await p3.evaluate(() => document.querySelector('.tab[data-tab="today"]').click()); await p3.waitForTimeout(400);
  const before = await p3.textContent('#pwCard');
  await p3.evaluate(() => [...document.querySelectorAll('.pln-tile')].find((x) => /Read/.test(x.textContent)).dispatchEvent(new PointerEvent('contextmenu', { bubbles: true }))); await p3.waitForTimeout(400);
  await p3.evaluate(() => [...document.querySelectorAll('.sheet button')].find((x) => /^Edit/.test(x.textContent.trim())).click()); await p3.waitForTimeout(400);
  await p3.evaluate(() => document.querySelector('#hbDel').click()); await p3.waitForTimeout(400);
  await p3.evaluate(() => [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Delete habit').click()); await p3.waitForTimeout(500);
  const l3 = await p3.evaluate(() => JSON.parse(localStorage.getItem('bela-gym-v1')).settings.life);
  t.check('a deleted habit keeps its milestone', l3.kept.some((m) => m.id === 'habit:h_read:30'), JSON.stringify(l3.kept));
  t.check('and takes its challenge with it', /Read on 7 days/.test(before) && !l3.challenges[monKey] && !(await p3.$('#pwCard')), before);
  await p3.close();

  // Monday morning: the week is ready, and Done puts the card away
  const p2 = await openApp(t.browser, { url: server.url, seed: build() });
  await p2.clock.setFixedTime(at(1, 8));
  await p2.evaluate(() => document.querySelector('.tab[data-tab="today"]').click()); await p2.waitForTimeout(400);
  const due = await p2.$('#lifeDue');
  t.check('Monday brings the recap', !!due && /Your week is ready/.test(await due.textContent()));
  if (due) {
    await due.click(); await p2.waitForTimeout(400);
    for (let i = 0; i < 7 && !(await p2.$('#pwShare')); i++) { await p2.click('.flw-foot [data-next]'); await p2.waitForTimeout(250); }
    await p2.click('[data-alt]'); await p2.waitForTimeout(500);
    t.check('Done puts it away', !(await p2.$('#lifeDue')) && !(await p2.$('#sheetRoot .sheet')));
  }
  t.check('no page errors there either', !p2.errors.length, p2.errors.join(' | '));
  await p2.close();
  await server.close();
};
