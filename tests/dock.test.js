/* 18.1: the dock at the bottom of the logger. One tap logs the set he is on,
   − and + (held, they repeat) change its figures, resting and the coach's two
   questions happen in the same place, and it goes through the same functions
   as the row's own tick — for weighted, bodyweight and cardio sets, supersets,
   warm-ups and a machine marked in pounds. */
const { openApp, readState } = require('./lib/harness');
const seedLib = require('./lib/seed');

module.exports = async (t) => {
  const server = await t.serve({ serviceWorker: false });
  // a session of our own, already running
  const open = async (exercises, more = {}, opts = {}) => {
    const seed = seedLib.build();
    seed.settings.autoProgress = false;
    Object.assign(seed.settings, more.settings || {});
    seed.exPrefs = more.exPrefs || {};
    if (more.workouts) seed.workouts = more.workouts;
    seed.activeWorkout = more.live || { id: 'dock', name: 'Push', startedAt: Date.now() - 600000, exercises };
    const page = await openApp(t.browser, { url: server.url, seed, ...opts });
    if (!(await page.$('.wk-overlay'))) { await page.evaluate(() => document.querySelector('.mini-bar').click()); await page.waitForTimeout(500); }
    return page;
  };
  const S = (n, o = {}) => Array.from({ length: n }, () => ({ weight: null, reps: null, done: false, ...o }));
  const text = (p, sel) => p.evaluate((q) => (document.querySelector(q)?.textContent || '').replace(/\s+/g, ' ').trim(), sel);
  const fig = (p, f) => text(p, '.dk-fig[data-field="' + f + '"] .dk-val b');
  const sets = async (p, i = 0) => (await readState(p)).activeWorkout.exercises[i].sets;
  const log = async (p) => { await p.click('#dockLog'); await p.waitForTimeout(550); };
  const tap = async (p, f, d) => { await p.click('.dk-fig[data-field="' + f + '"] .dk-step[data-dir="' + d + '"]'); await p.waitForTimeout(80); };
  const done = async (p, label) => { t.equal(label + ': no page errors', p.errors.length, 0); await p.close(); };

  // ---- weighted: one tap, as planned ----
  let p = await open([{ exerciseId: 'bench-press', sets: S(3) }, { exerciseId: 'db-fly', sets: S(1) }]);
  t.equal('it names the set and the exercise', await text(p, '#dkHead'), 'Set 1 of 3 · Barbell Bench Press');
  t.equal('it shows last time\'s weight', await fig(p, 'weight'), '80');
  t.equal('and reps', await fig(p, 'reps'), '8');
  const box = await p.evaluate(() => {
    const r = (q) => document.querySelector(q).getBoundingClientRect();
    const small = [...document.querySelectorAll('#wkDock button')].filter((b) => { const x = b.getBoundingClientRect(); return x.width < 44 || x.height < 44; }).length;
    return { log: r('#dockLog').bottom, dock: r('#wkDock').bottom, h: innerHeight, small,
      pad: parseFloat(getComputedStyle(document.querySelector('.wk-body')).paddingBottom), dockH: r('#wkDock').height };
  });
  t.check('it reaches the bottom and keeps its button above the phone\'s own', box.dock === box.h && box.log <= box.h - 48, JSON.stringify(box));
  t.equal('every button is at least 44 px', box.small, 0);
  t.check('the list keeps room for it', box.pad >= box.dockH, JSON.stringify(box));
  await p.click('#dockLog');
  await p.click('#dockLog');                                    // a slip of the thumb
  await p.waitForTimeout(550);
  let ss = await sets(p);
  t.check('one tap logs it with those numbers', ss[0].done && ss[0].weight === 80 && ss[0].reps === 8 && !!ss[0].at, JSON.stringify(ss[0]));
  t.check('a second tap straight after does not log another', !ss[1].done);
  t.check('nothing pops up over the page', !(await p.$('.toast')));
  t.equal('and it moves on', await text(p, '#dkHead'), 'Set 2 of 3 · Barbell Bench Press');
  t.equal('asking about the set just done', await p.evaluate(() => document.querySelector('#wkDock .rir-row')?.dataset.rirFor), '0:0');
  await p.click('.rir-btn[data-rir="2"]');
  await p.waitForTimeout(200);
  t.check('one tap answers', (await sets(p))[0].rir === 2 && !(await p.$('.rir-row')));

  // ---- − and + ----
  await tap(p, 'weight', 1);
  t.equal('+ is the coach\'s step', await fig(p, 'weight'), '82.5');
  t.equal('the row shows the same', await p.inputValue('.ex-block .set-row[data-set="1"] .in-weight'), '82.5');
  await tap(p, 'reps', -1);
  t.check('and it is saved', (await sets(p))[1].weight === 82.5 && (await sets(p))[1].reps === 7);
  const b = await p.evaluate(() => { const r = document.querySelector('.dk-fig[data-field="reps"] .dk-step[data-dir="1"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await p.mouse.move(b.x, b.y);
  await p.mouse.down();
  await p.waitForTimeout(700);
  // the page is rebuilt under the finger
  await p.evaluate(() => document.querySelector('.ex-block .add-set').click());
  const mid = Number(await fig(p, 'reps'));
  await p.waitForTimeout(500);
  const later = Number(await fig(p, 'reps'));
  await p.mouse.up();
  await p.waitForTimeout(250);
  const end = Number(await fig(p, 'reps'));
  t.check('held, it repeats', mid >= 9, String(mid));
  t.check('through a rebuild of the page', later > mid, mid + ' → ' + later);
  await p.waitForTimeout(300);
  t.check('and stops when let go', Number(await fig(p, 'reps')) === end && (await sets(p))[1].reps === end);
  await p.evaluate(() => document.querySelector('.dk-fig[data-field="reps"] .dk-step[data-dir="-1"]').click());
  t.equal('a screen reader\'s click steps once', Number(await fig(p, 'reps')), end - 1);

  // ---- the pad ----
  await p.click('.dk-fig[data-field="reps"] .dk-val');
  await p.waitForTimeout(400);
  t.equal('a figure opens the number pad on that set', await text(p, '#npLabel'), 'Reps · set 2');
  t.check('and the dock steps aside', await p.evaluate(() => getComputedStyle(document.querySelector('#wkDock')).visibility === 'hidden'));
  const key = (k) => p.evaluate((x) => document.querySelector('#numPad [data-k="' + x + '"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true })), k);
  await key('6'); await key('done');
  await p.waitForTimeout(500);
  t.check('back with what was typed', await fig(p, 'reps') === '6' && await p.evaluate(() => getComputedStyle(document.querySelector('#wkDock')).visibility === 'visible'));

  // ---- a changed weight carries on; undo takes it back ----
  await log(p);
  t.equal('the next set takes the weight he moved to', await fig(p, 'weight'), '82.5');
  await p.click('.ex-block .set-row[data-set="1"] .set-done');
  await p.waitForTimeout(250);
  ss = await sets(p);
  t.check('the tick undoes the set and keeps its numbers', !ss[1].done && ss[1].weight === 82.5 && ss[1].reps === 6);
  t.check('and the next one goes back to its plan', ss[2].targetW === 80, JSON.stringify(ss[2]));
  await log(p); await log(p); await log(p);                       // sets 2, 3 and the one added
  t.equal('then the next exercise', await text(p, '#dkHead'), 'Set 1 of 1 · Dumbbell Fly');
  // nothing to go on: it asks for the number instead of complaining
  await p.click('#dockLog');
  await p.waitForTimeout(350);
  t.check('with no numbers at all, Log set opens the pad', await p.evaluate(() => document.querySelector('#numPad').classList.contains('is-open')) && !(await p.$('.toast')));
  await key('1'); await key('4'); await key('next'); await key('1'); await key('2'); await key('next');
  await p.waitForTimeout(500);
  await log(p);
  t.check('all in: it offers Finish', /All sets done/.test(await text(p, '#wkDock')) && !!(await p.$('#dockFinish')) && !(await p.$('#dockLog')));
  await p.click('#dockFinish');
  await p.waitForTimeout(400);
  t.check('which opens the ending', !!(await p.$('#confirmFinish')));
  await done(p, 'weighted');

  // ---- resting ----
  p = await open([{ exerciseId: 'bench-press', sets: S(2) }], { exPrefs: { 'bench-press': { rest: 90 } } });
  await log(p);
  t.check('resting, it is the countdown and what is next', /^1:(30|29)/.test(await text(p, '#restPanel')) && /Next: Set 2 of 2.*80 kg × 8/.test(await text(p, '#restPanel')), await text(p, '#restPanel'));
  t.check('with nothing to log until then', !(await p.$('#dockLog')));
  t.equal('the question is above it', await p.evaluate(() => document.querySelector('.rir-row').getBoundingClientRect().bottom <= document.querySelector('#restPanel').getBoundingClientRect().top), true);
  const cont = await p.evaluate(async () => {
    const x = () => new DOMMatrix(getComputedStyle(document.querySelector('#restFill')).transform).a;
    await new Promise((r) => setTimeout(r, 1200));
    const before = x();
    document.querySelector('.rir-btn[data-rir="1"]').click();
    const after = x();
    return { before, after };
  });
  t.check('answering does not restart the line', cont.before < 0.995 && Math.abs(cont.after - cont.before) < 0.01, JSON.stringify(cont));
  await p.click('.ex-block .set-row[data-set="0"] .set-done');
  await p.waitForTimeout(250);
  let st = await readState(p);
  t.check('undoing the set takes its rest and its answer with it', !st.activeWorkout.rest && st.activeWorkout.exercises[0].sets[0].rir == null);
  await log(p);
  await p.click('[data-rest="skip"]');
  await p.waitForTimeout(300);
  t.equal('skip brings the set back', await text(p, '#dkHead'), 'Set 2 of 2 · Barbell Bench Press');
  await log(p);
  t.check('no rest after the last set', !(await p.$('#restPanel')));
  t.check('one set unanswered: it asks how the exercise felt once the last is answered', /Reps left/.test(await text(p, '.dk-ask')));
  await p.click('.rir-btn[data-rir="0"]');
  await p.waitForTimeout(400);   // past the guard against a double tap
  t.check('How did it feel?', /How did it feel\?/.test(await text(p, '.feel-row')) && /Barbell Bench Press/.test(await text(p, '.feel-row')));
  await p.click('.feel-btn[data-feel="g"]');
  await p.waitForTimeout(200);
  st = await readState(p);
  t.check('answered, the question goes', st.activeWorkout.exercises[0].feel === 'g' && !(await p.$('.dk-ask')));
  await done(p, 'resting');

  // ---- supersets take turns, warm-ups count apart ----
  p = await open([
    { exerciseId: 'bench-press', ss: 1, sets: [{ weight: 40, reps: 8, done: false, type: 'W' }, ...S(2, { weight: 60, reps: 8 })] },
    { exerciseId: 'db-fly', ss: 1, sets: S(2, { weight: 14, reps: 12 }) }], { settings: { askRir: false } });
  const seen = [await text(p, '#dkHead')];
  for (let i = 0; i < 4; i++) { await log(p); seen.push(await text(p, '#dkHead')); }
  t.equal('a superset goes round and round', seen.map((x) => x.replace(/Barbell Bench Press/, 'A').replace(/Dumbbell Fly/, 'B')).join(' | '),
    'Warm-up · A | Set 1 of 2 · A | Set 1 of 2 · B | Set 2 of 2 · A | Set 2 of 2 · B');
  await done(p, 'superset');

  // ---- bodyweight, a machine in pounds, cardio ----
  p = await open([{ exerciseId: 'pull-up', sets: S(2, { target: 8 }) }], { workouts: [] });
  t.check('bodyweight: reps only', !(await p.$('.dk-fig[data-field="weight"]')) && await fig(p, 'reps') === '8');
  await log(p);
  t.check('logged without a weight', (await sets(p))[0].done && (await sets(p))[0].weight == null);
  await done(p, 'bodyweight');

  p = await open([{ exerciseId: 'bench-press', sets: S(2) }], { exPrefs: { 'bench-press': { wu: 'lb' } } });
  t.equal('a machine in pounds shows pounds', await fig(p, 'weight') + ' ' + await text(p, '.dk-fig[data-field="weight"] i'), '176.4 lb');
  await tap(p, 'weight', 1);
  t.equal('and steps to a plate in pounds', await fig(p, 'weight'), '180');
  t.near('kept in kilos', (await sets(p))[0].weight, 81.65, 0.02);
  await done(p, 'pounds');
  p = await open([{ exerciseId: 'bench-press', sets: S(2) }], { exPrefs: { 'bench-press': { wu: 'lb' } } });
  await log(p);
  t.check('logged as planned it is exactly last time, not a rounding record', (await sets(p))[0].weight === 80 && !(await sets(p))[0].pr);
  await done(p, 'pounds as planned');

  const cardio = 'treadmill';
  p = await open([{ exerciseId: cardio, sets: S(1, { target: 20, targetKmh: 9 }) }]);
  t.equal('cardio: minutes and speed', await fig(p, 'reps') + '/' + await fig(p, 'kmh'), '20/9');
  await tap(p, 'reps', 1); await tap(p, 'kmh', 1);
  await tap(p, 'reps', 1);
  await log(p);
  ss = await sets(p);
  t.check('logged, with the distance worked out from both', ss[0].done && ss[0].reps === 22 && ss[0].kmh === 9.5 && Math.abs(ss[0].weight - 22 * 9.5 / 60) < 0.06, JSON.stringify(ss[0]));
  await done(p, 'cardio');

  // ---- ranges, "as many as you can", a record, the rest of the sets ----
  p = await open([{ exerciseId: 'db-fly', sets: [...S(2, { target: 8, targetMax: 12, targetW: 14 }), ...S(1, { target: 5, plus: true, targetW: 14 })] }], { settings: { askRir: false } });
  t.equal('a range offers its bottom', await fig(p, 'reps'), '8');
  await log(p);
  t.check('a record is said in the dock, once', /New record · 14 kg × 8/.test(await text(p, '.dk-pr')) && !(await p.$('.toast')));
  await log(p);
  t.equal('"as many as you can" says so', await fig(p, 'reps'), '5+');
  await p.click('#dockLog');
  await p.waitForTimeout(350);
  t.check('and wants the real number', !(await sets(p))[2].done && await p.evaluate(() => document.body.classList.contains('pad-open')));
  await done(p, 'ranges');

  p = await open([{ exerciseId: 'bench-press', sets: S(4) }]);
  await log(p);
  await p.click('.ex-block .ex-menu');
  await p.waitForTimeout(400);
  await p.click('#sheetRoot [data-act="logrest"]');
  await p.waitForTimeout(500);
  t.check('the menu logs the remaining sets', (await sets(p)).every((x) => x.done && x.weight === 80 && x.reps));
  await p.click('.toast-btn');
  await p.waitForTimeout(400);
  t.equal('with one undo for all of them', (await sets(p)).filter((x) => x.done).length, 1);
  await done(p, 'remaining');

  // ---- what goes wrong with a phone in one hand ----
  const press = (q) => p.evaluate((x) => document.querySelector(x).click(), q);
  const tick = (i) => '.set-row[data-set="' + i + '"] .set-done';
  const undo = async () => { await press('.toast-btn'); await p.waitForTimeout(300); };
  const folds = { settings: { foldExercises: true } };
  p = await open([{ exerciseId: 'bench-press', sets: [...S(2, { type: 'W', target: 8, targetW: 40 }), ...S(2)] }, { exerciseId: 'squat', sets: S(1, { target: 5, targetW: 100 }) }], folds);
  await press(tick(2)); await p.waitForTimeout(600); await press(tick(3)); await p.waitForTimeout(1400);
  t.equal('warm-ups skipped, the exercise is over and the next one opens', await p.evaluate(() => [...document.querySelectorAll('.ex-item.is-open')].map((x) => x.dataset.exi).join()), '1');
  await press('.exl[data-line="0"]'); await p.waitForTimeout(500);
  await p.click('.dk-fig[data-field="weight"] .dk-val'); await p.waitForTimeout(400);
  t.equal('a figure of a folded exercise opens it and the pad', (await text(p, '#npLabel')) + ' ' + await p.evaluate(() => !!document.querySelector('.ex-item.is-open[data-exi="1"]')), 'Weight · kg · set 1 true');
  await press('.wk-title'); await p.evaluate(() => document.querySelector('.wk-title').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))); await p.waitForTimeout(400);
  await log(p); await p.waitForTimeout(700);
  await p.click('#dockFinish'); await p.waitForTimeout(400);
  t.check('and skipped warm-ups are not finishing early', !/early/.test(await text(p, '.sheet')));
  await done(p, 'skipped warm-ups');

  p = await open([{ exerciseId: 'pec-deck', sets: S(3) }]);
  await p.fill('.set-row[data-set="0"] .in-weight', '60'); await p.fill('.set-row[data-set="0"] .in-reps', '10');
  await press(tick(0)); await p.waitForTimeout(500);
  t.equal('a first time: the next set takes his numbers', (await sets(p))[1].targetW + '×' + (await sets(p))[1].targetR, '60×10');
  await press(tick(0)); await p.waitForTimeout(300);
  t.check('undone, it lets go of them', (await sets(p))[1].targetW == null && (await sets(p))[1].targetR == null, JSON.stringify(await sets(p)));
  await p.fill('.set-row[data-set="0"] .in-weight', '50');
  await p.dblclick(tick(0)); await p.waitForTimeout(500);
  t.check('a double tap on the tick logs it, not logs and undoes', (await sets(p))[0].done);
  t.equal('and the corrected weight is what carries on', (await sets(p))[2].targetW, 50);
  await done(p, 'a corrected number');

  p = await open([{ exerciseId: 'bench-press', sets: S(4) }, { exerciseId: 'db-fly', sets: S(2), ss: 1 }, { exerciseId: 'squat', sets: S(2), ss: 1 }], { exPrefs: { 'bench-press': { rest: 90 } } });
  await press(tick(0)); await p.waitForTimeout(500);
  await press('.set-row[data-set="3"] .set-num'); await p.waitForTimeout(350); await press('#setDel'); await p.waitForTimeout(300);
  t.check('taking an open set out leaves the rest running', !!(await readState(p)).activeWorkout.rest);
  await press('[data-rest="skip"]'); await p.waitForTimeout(300);
  await log(p); await undo();
  let now = (await readState(p)).activeWorkout;
  t.equal('undoing a removed set keeps what was logged since', now.exercises[0].sets.map((x) => (x.done ? 1 : 0)).join(''), '1100');
  await press('.set-row[data-set="1"] .set-num'); await p.waitForTimeout(350); await press('#setDel'); await p.waitForTimeout(300);
  t.check('the set he was resting from goes with its rest', !(await readState(p)).activeWorkout.rest);
  await undo();
  t.check('and both come back', !!(await readState(p)).activeWorkout.rest && (await sets(p))[1].done);
  await press('.ex-block[data-ex="1"] .ex-menu'); await p.waitForTimeout(350); await press('[data-act="remove"]'); await p.waitForTimeout(300);
  await press('[data-rest="skip"]'); await p.waitForTimeout(500); await log(p); await undo();
  now = (await readState(p)).activeWorkout;
  t.equal('a removed exercise comes back in its place, in its superset', now.exercises.map((x) => x.exerciseId + (x.ss || '')).join(), 'bench-press,db-fly1,squat1');
  t.equal('with the set logged meanwhile still in', now.exercises[0].sets.filter((x) => x.done).length, 3);
  await press('.ex-block[data-ex="0"] .ex-menu'); await p.waitForTimeout(350); await press('[data-act="logrest"]'); await p.waitForTimeout(300); await undo();
  t.check('the remaining sets go back empty', (await sets(p))[3].done === false && (await sets(p))[3].weight == null && (await sets(p))[2].done);
  await press('.ex-block[data-ex="1"] .ex-menu'); await p.waitForTimeout(350); await press('[data-act="ssbreak"]'); await p.waitForTimeout(300);
  t.check('taken out of a pair, neither is in a superset', (await readState(p)).activeWorkout.exercises.every((x) => !x.ss));
  await done(p, 'undo');

  p = await open([{ exerciseId: 'plank', sets: S(2, { target: 45 }) }]);
  await press('.ex-menu'); await p.waitForTimeout(350); await press('[data-act="replace"]'); await p.waitForTimeout(500);
  await press('[data-id="crunch"], [data-ex="crunch"], [data-pick="crunch"]'); await p.waitForTimeout(500);
  t.check('a hold replaced by a counted exercise does not ask for 45 reps', (await readState(p)).activeWorkout.exercises[0].exerciseId === 'crunch' && await fig(p, 'reps') !== '45', await text(p, '#wkDock'));
  await done(p, 'replace');

  // the app was closed in the middle and opens straight into the workout
  p = await open([{ exerciseId: 'bench-press', sets: S(2) }]);
  await p.click('.dk-fig[data-field="reps"] .dk-val'); await p.waitForTimeout(300);
  await p.goBack(); await p.waitForTimeout(300);
  t.check('back puts the pad away and keeps the workout', await p.evaluate(() => !document.body.classList.contains('pad-open') && !!document.querySelector('.wk-overlay')));
  await p.goBack(); await p.waitForTimeout(400);
  t.check('back again folds it into the mini bar, still in the app', await p.evaluate(() => !!document.querySelector('.mini-bar') && !document.querySelector('.wk-overlay')));
  await done(p, 'back');

  // his record, unticked and ticked again while editing the session it was set in
  const best = { id: 'rec', name: 'Push', startedAt: Date.now() - 864e5, finishedAt: Date.now() - 82e6, exercises: [{ exerciseId: 'bench-press', sets: [{ weight: 90, reps: 8, done: true, pr: true }] }] };
  p = await open(null, { workouts: [best], live: { ...JSON.parse(JSON.stringify(best)), editingId: 'rec' } });
  await press(tick(0)); await p.waitForTimeout(450); await press(tick(0)); await p.waitForTimeout(300);
  t.check('it is still the record', (await sets(p))[0].pr === true, JSON.stringify(await sets(p)));
  await done(p, 'editing');

  // the rest runs out, the workout is thrown away, another begins
  p = await open([{ exerciseId: 'bench-press', sets: S(2) }], { exPrefs: { 'bench-press': { rest: 30 } } });
  await log(p); for (let i = 0; i < 1; i++) { await press('[data-rest="-15"]'); await p.waitForTimeout(100); }
  await p.waitForFunction(() => /Rest over/.test(document.querySelector('#dkHead')?.textContent || ''), null, { timeout: 20000 });
  await press('#cancelWorkout'); await p.waitForTimeout(400); await press('#cfYes'); await p.waitForTimeout(500);
  await press('.tab[data-tab="workout"]'); await p.waitForTimeout(300);
  await p.evaluate(() => [...document.querySelectorAll('button')].find((x) => /^Start /.test(x.textContent.trim()) && x.offsetParent).click()); await p.waitForTimeout(700);
  t.check('a new workout does not open on the last one\'s rest', !/Rest over/.test(await text(p, '#wkDock')), await text(p, '#wkDock'));
  await done(p, 'a new workout');

  // ---- not for a saved session, and small screens with large text ----
  p = await openApp(t.browser, { url: server.url, seed: (() => { const s = seedLib.build(); s.activeWorkout = { ...s.workouts[0], editingId: s.workouts[0].id }; return s; })() });
  if (!(await p.$('.wk-overlay'))) { await p.evaluate(() => document.querySelector('.mini-bar')?.click()); await p.waitForTimeout(500); }
  t.check('editing a saved session has no dock', !!(await p.$('.wk-overlay')) && !(await p.$('#wkDock')));
  await done(p, 'editing');

  p = await open([{ exerciseId: 'bench-press', sets: S(2, { weight: 1102.5, reps: 100 }) }], { exPrefs: { 'bench-press': { rest: 600 } } }, { viewport: { width: 360, height: 740 } });
  await p.addStyleTag({ content: 'html{font-size:20px !important}' });
  const spill = () => p.evaluate(() => [...document.querySelectorAll('#wkDock *')].filter((e) => {
    const r = e.getBoundingClientRect();
    return r.width && (r.left < 0 || r.right > innerWidth + 0.5 || (e.children.length === 0 && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline'));
  }).map((e) => e.className || e.tagName));
  t.equal('360 px and large text: nothing is cut', (await spill()).join(','), '');
  await log(p);
  t.equal('nor while resting', (await spill()).join(','), '');
  await done(p, 'small');

  // ---- the row he is on is never behind something, and units hold (18.1 walk) ----
  p = await open([{ exerciseId: 'bench-press', sets: [...S(2, { weight: 40, reps: 8, type: 'W' }), ...S(4, { weight: 60, reps: 8 })] }, { exerciseId: 'db-fly', sets: S(1, { weight: 14, reps: 12 }) }],
    { exPrefs: { 'bench-press': { rest: 90 } }, settings: { foldExercises: undefined } }, { viewport: { width: 360, height: 740 } });
  await p.addStyleTag({ content: 'html{font-size:20px !important}' });
  const clear = (over) => p.evaluate((o) => {
    const r = document.querySelector('.set-row.is-next').getBoundingClientRect(), d = document.querySelector(o), b = document.querySelector('.wk-body').getBoundingClientRect();
    return r.top >= b.top - 1 && r.bottom <= d.offsetTop + 1;
  }, over);
  for (let i = 0; i < 4; i++) {
    await log(p);
    await p.click('[data-rest="skip"]');
    await p.waitForTimeout(600);
    t.check('after a skipped rest the next set is in sight (' + (i + 1) + ')', await clear('#wkDock'));
  }
  await p.click('.dk-fig[data-field="reps"] .dk-val');
  await p.waitForTimeout(400);
  t.check('the pad does not cover the box it types into', await clear('#numPad'));
  await p.evaluate(() => document.querySelector('#numPad [data-k="done"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
  await p.click('.rir-btn[data-rir="3"]');
  await p.waitForTimeout(250);
  t.check('reps left does not cover the reps', await p.evaluate(() => {
    const tag = document.querySelector('.rir-tag').getBoundingClientRect(), row = document.querySelector('.has-rir'), box = row.querySelector('.in-reps').getBoundingClientRect();
    return tag.top > box.top + box.height / 2 || tag.left > box.left + box.width / 2 + 12;
  }));
  await p.click('.wk-seg[data-seg="1"]');
  await p.waitForTimeout(700);
  await p.click('.wk-seg[data-seg="0"]');
  await p.waitForTimeout(700);
  t.check('coming back to an exercise half done, its next set is in sight', await clear('#wkDock'));
  await done(p, 'in sight');

  const ago = Date.now() - 3 * 864e5;
  p = await open([{ exerciseId: 'leg-press', sets: S(2) }, { exerciseId: 'treadmill', sets: S(1) }], { exPrefs: { 'leg-press': { wu: 'lb' } }, workouts: [{ id: 'lb', name: 'Legs', startedAt: ago, finishedAt: ago + 36e5,
    exercises: [{ exerciseId: 'leg-press', sets: [{ weight: 81.65, reps: 12, done: true }] }, { exerciseId: 'treadmill', sets: [{ reps: 20, kmh: 9, weight: 3, done: true }] }] }] });
  await log(p);
  t.check('a machine in pounds is compared in pounds', /180 × 12/.test(await text(p, '.ex-vs')), await text(p, '.ex-vs'));
  await p.click('#wkMin');
  await p.waitForTimeout(400);
  t.check('and says pounds when folded away', /180 lb × 12/.test(await text(p, '#miniSub')), await text(p, '#miniSub'));
  await p.click('.mini-bar');
  await p.waitForTimeout(400);
  await log(p);
  await p.evaluate(() => document.querySelector('.wk-seg[data-seg="1"]').click());
  await p.waitForTimeout(400);
  t.check('a run\'s last time stands where a lift has its hint, as small', await p.evaluate(() => {
    const a = document.querySelector('.cardio-last'), b = a && a.closest('.ex-block').querySelector('.ex-tools');
    return !!a && !!b && a.getBoundingClientRect().bottom <= b.getBoundingClientRect().top + 1 && parseFloat(getComputedStyle(a).fontSize) < 15;
  }));
  await tap(p, 'reps', 1);
  await p.click('#dockLog');
  await p.waitForTimeout(400);
  const run = (await sets(p, 1))[0];
  t.check('a longer run is a longer distance, not last time\'s', run.done && run.reps === 21 && run.weight === 3.15, JSON.stringify(run));
  await p.waitForTimeout(300);   // Finish ignores a tap right after a log
  await p.click('#dockFinish');
  await p.waitForTimeout(500);
  await p.evaluate(() => [...document.querySelectorAll('#sheetRoot .btn-primary')].pop().click());
  await p.waitForTimeout(900);
  t.check('Workout complete says pounds too', /180 lb × 12/.test(await text(p, '#sheetRoot .sm-best b')), await text(p, '#sheetRoot .sm-best b'));
  await done(p, 'units');
  await server.close();
};
