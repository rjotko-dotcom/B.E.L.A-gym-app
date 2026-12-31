/* The edges of the workout page (18.1): an empty session, the picker, holds
   and cardio, editing an old session, the mini bar, a reload in the middle. */
const { serve, openApp, readState } = require('./lib/harness');
const { build } = require('./lib/seed');

module.exports = async (t) => {
  const server = await serve({ serviceWorker: false });
  const open = async (change = () => {}) => {
    const seed = build();
    change(seed);
    const p = await openApp(t.browser, { url: server.url, seed });
    p.txt = (q) => p.evaluate((q) => document.querySelector(q)?.textContent.trim() ?? null, q);
    p.tap = async (q) => { await p.evaluate((q) => document.querySelector(q).click(), q); await p.waitForTimeout(120); };
    p.type = async (q, v) => { await p.evaluate(([q, v]) => { const el = document.querySelector(q); for (let i = 1; i <= v.length; i++) { el.value = v.slice(0, i); el.dispatchEvent(new Event('input', { bubbles: true })); } }, [q, v]); };
    p.rewrite = async (fn, arg) => { await p.evaluate(([f, a]) => { const s = JSON.parse(localStorage['bela-gym-v1']); (0, eval)('(' + f + ')')(s, a); localStorage['bela-gym-v1'] = JSON.stringify(s); }, [fn.toString(), arg]); await p.reload(); await p.waitForTimeout(700); };
    return p;
  };
  const active = async (p) => (await readState(p)).activeWorkout;

  /* ---- an empty workout and the picker ---- */
  {
    const p = await open();
    await p.tap('.tab[data-tab="workout"]');
    await p.tap('#startEmpty');
    t.check('an empty workout opens on the picker', await p.evaluate(() => !!document.querySelector('#pickSearch')));
    t.check('what he did lately comes first', /^Recent/.test(await p.txt('#pickSim')) && /80 kg × 8/.test(await p.txt('#pickSim .li-sub')));
    await p.type('#pickSearch', 'pull up');
    t.equal('"pull up" finds the Pull-Up', await p.txt('#pickList .li-name'), 'Pull-Up');
    await p.type('#pickSearch', 'db row');
    t.check('"db row" finds the dumbbell rows', /Dumbbell Row/.test(await p.txt('#pickList .li-name')));
    await p.type('#pickSearch', 'my odd lift');
    t.check('a miss offers to create it', /Create “my odd lift”/.test(await p.txt('#newCustom')));
    await p.tap('#newCustom');
    t.equal('with the name already in', await p.evaluate(() => document.querySelector('#ceName').value), 'my odd lift');
    await p.tap('#sheetRoot [data-close]'); await p.waitForTimeout(350);
    t.check('closed on nothing, one thing to do', /first exercise/.test(await p.txt('.wk-empty')) && !(await p.$('.ex-block')));
    await p.tap('#addExercise');
    for (const id of ['plank', 'treadmill', 'pull-up']) await p.tap('#pickList [data-tick="' + id + '"]');
    t.equal('several can be ticked', await p.txt('#pickAdd'), 'Add 3 exercises');
    await p.tap('#pickList [data-pick="pull-up"]');
    t.equal('and the row unticks while collecting', await p.txt('#pickAdd'), 'Add 2 exercises');
    await p.tap('#pickAdd'); await p.waitForTimeout(350);
    t.equal('they arrive in the order ticked', (await active(p)).exercises.map((e) => e.exerciseId).join(), 'plank,treadmill');

    /* ---- holds ---- */
    t.check('a plank asks for seconds, not reps', await p.evaluate(() => !!document.querySelector('[data-ex="0"] .in-secs') && !document.querySelector('[data-ex="0"] .in-reps')));
    await p.tap('[data-ex="0"] .set-done');
    t.check('an empty one is not logged', !(await active(p)).exercises[0].sets[0].done);
    await p.type('[data-ex="0"] .in-secs', '45');
    await p.tap('[data-ex="0"] .set-done');
    const hold = (await active(p)).exercises[0].sets[0];
    t.check('logged as seconds', hold.done && hold.secs === 45 && hold.reps == null, JSON.stringify(hold));
    t.check('nobody asks how many reps were left in a plank', !(await p.$('.rir-row, .rir-btn')));

    /* ---- cardio ---- */
    await p.type('[data-ex="1"] .in-reps', '20');
    await p.type('[data-ex="1"] .in-kmh', '8.5');
    t.equal('the distance follows the whole speed, not its first digit', (await active(p)).exercises[1].sets[0].weight, 2.83);
    await p.type('[data-ex="1"] .in-weight', '3');
    await p.type('[data-ex="1"] .in-kmh', '9');
    t.equal('a distance he typed is left alone', (await active(p)).exercises[1].sets[0].weight, 3);

    /* ---- the mini bar ---- */
    await p.tap('#wkMin');
    t.check('the mini bar says what is next', /Plank/.test(await p.txt('#miniSub')) && /45 s/.test(await p.txt('#miniSub')), await p.txt('#miniSub'));
    t.check('and how far he is', /1\/4/.test(await p.txt('.mini-side')));
    t.check('with no bin beside the tabs', !(await p.$('.mini-bar .mini-danger')));
    await p.rewrite((s) => { s.activeWorkout.rest = { endAt: Date.now() + 70000, total: 90000 }; });
    t.check('a rest survives a reload', /^1:(0\d|10)$/.test(await p.txt('#restLeft')), await p.txt('#restLeft'));
    await p.tap('#wkMin');
    t.check('and shows on the mini bar', /^1:(0\d|10)$/.test(await p.txt('#miniRest')));
    await p.rewrite((s) => { s.activeWorkout.rest = { endAt: Date.now() - 3600e3, total: 90000 }; });
    t.check('one that ended an hour ago says nothing', !(await active(p)).rest && !(await p.$('.toast')));
    t.equal('no errors', p.errors.join(), '');
    await p.close();
  }

  /* ---- editing an old session ---- */
  {
    const p = await open();
    await p.rewrite((s) => { s.workouts[1].exercises[0].sets.forEach((x) => { x.weight = 70; }); s.activeWorkout = { ...JSON.parse(JSON.stringify(s.workouts[0])), editingId: s.workouts[0].id }; });
    t.check('"last time" is the session before it', /^70×8/.test(await p.txt('.set-prev')), await p.txt('.set-prev'));
    t.equal('the way out names what it throws away', await p.txt('#cancelWorkout'), 'Discard changes');
    t.check('it does not ask how it felt', !(await p.$('.feel-row')));
    await p.tap('#wkMin');
    t.check('folded away it is an edit, with no clock', /^Editing Push Day/.test(await p.txt('.mini-title')) && !(await p.$('#miniDur')));
    await p.close();
  }

  /* ---- a home session the phone put down ---- */
  {
    const p = await open();
    await p.tap('.tab[data-tab="workout"]');
    await p.tap('#wkHome');
    await p.tap('[data-hs="home-abs"]'); await p.waitForTimeout(300);
    await p.tap('#hrNext');
    await p.reload(); await p.waitForTimeout(700);
    t.check('comes back paused where it was', /Paused/.test(await p.txt('.hr-phase')) && /Crunch/.test(await p.txt('.hr-name')));
    await p.tap('#hrClose');
    await p.tap('#cfNo'); await p.waitForTimeout(300);
    t.check('"Keep going" leaves it there', !!(await p.$('#homeRun')) && !(await p.$('#sheetRoot .sheet')));
    const before = (await readState(p)).workouts.length;
    await p.evaluate(() => { const k = JSON.parse(localStorage['bela-home-run']); const at = Date.now() - 5 * 3600e3; k.at = at; k.startedAt = at - 6e4; k.done = [{ ex: 'crunch', secs: 45, at, n: 1 }]; localStorage['bela-home-run'] = JSON.stringify(k); });
    await p.reload(); await p.waitForTimeout(700);
    const ws = (await readState(p)).workouts;
    t.check('left for hours, what he did is saved', ws.length === before + 1 && ws.some((w) => w.home && w.exercises[0].sets[0].secs === 45) && !(await p.$('#homeRun')));
    t.equal('no errors here either', p.errors.join(), '');
    await p.close();
  }
  await server.close();
};
