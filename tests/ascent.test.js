/* 17.0: Ascent, used the way he would use it and the way he would break it:
   a climb started from Home, a workout / meal / habit / task each moving the
   page, undo after everything that deletes, hostile and endless titles, a big
   document, big text, pounds, no habits, no target, a climb that is over.
   The page's clock stands at noon today, so the evening and midnight cards do
   not depend on when the suite runs. Groups run four at a time; each has its
   own page. */
const fs = require('fs');
const { openApp, readState } = require('./lib/harness');
const { build, dk } = require('./lib/seed');

const NOON = new Date(); NOON.setHours(12, 0, 0, 0);
const T0 = NOON.getTime(), DAY = 864e5;
const back = (n) => { const d = new Date(NOON); d.setDate(d.getDate() - n); return d; };
const key = (n) => dk(back(n));

/* the usual seed, `ago` days into a twelve week climb */
function climb(ago = 23, patch) {
  const s = build();
  for (let b = 15; b <= ago; b += 2) s.workouts.push({ id: 'o' + b, name: 'Push Day', startedAt: back(b).getTime(), finishedAt: back(b).getTime() + 36e5, exercises: [{ exerciseId: 'bench-press', sets: [{ weight: 75, reps: 8, done: true }] }] });
  for (let b = 2; b <= Math.min(ago, 29); b++) if (b % 5) s.nutrition.meals.push({ id: 'm' + b, date: key(b), slot: 'lunch', time: '12:00', name: 'Food', kcal: 2650, protein: 182, carbs: 280, fat: 70 });
  const g = (o) => ({ ref: null, start: 0, target: 1, unit: '', value: 0, due: null, obstacle: '', plan: '', createdAt: back(ago).getTime(), doneAt: null, archived: false, ...o });
  const k = (o) => ({ goalId: null, date: key(0), key: false, doneAt: null, createdAt: T0 - 1000, ...o });
  s.settings.life = { v: 1, vision: { statement: 'Strong, calm and in charge of my days', why: 'I like who I am when I train', at: 1 },
    season: { id: 's1', name: 'Winter climb', start: key(ago), weeks: 12, seed: 2027 }, past: [],
    goals: [g({ id: 'g1', title: 'Weigh 75 kg', area: 'body', metric: 'weight', start: 79.9, target: 75, unit: 'kg', obstacle: 'Late snacking', plan: 'have skyr' }),
      g({ id: 'g2', title: 'Train 48 times', area: 'body', metric: 'workouts', target: 48 }),
      g({ id: 'g3', title: 'Read 40 pages books', area: 'mind', metric: 'number', target: 40, unit: 'books' })],
    tasks: [k({ id: 't1', title: 'Book the dentist', key: true }), k({ id: 't2', title: 'Prep chicken', goalId: 'g1' }), k({ id: 't3', title: 'Pick the next book', goalId: 'g3', date: null })],
    reflections: {}, reviews: {}, habitArea: {} };
  if (patch) patch(s);
  return s;
}

module.exports = async (t) => {
  const server = await t.serve({ serviceWorker: false });
  const pages = [];
  const open = async (seed, o = {}) => {
    const browser = { newPage: async (x) => { const p = await t.browser.newPage(x); await p.clock.setFixedTime(NOON); return p; } };
    const p = await openApp(browser, { url: server.url, seed, ...o });
    p.tab = async (n, ms = 450) => { await p.evaluate((x) => document.querySelector('.tab[data-tab="' + x + '"]').click(), n); await p.waitForTimeout(ms); };
    p.text = (sel) => p.evaluate((s) => { const e = document.querySelector(s); return e ? e.textContent : ''; }, sel);
    p.life = async () => (await readState(p)).settings.life;
    p.press = async (sel, ms = 420) => { await p.click(sel, { timeout: 10000 }); await p.waitForTimeout(ms); };
    p.sheet = () => p.evaluate(() => !!document.querySelector('#sheetRoot .sheet'));
    pages.push(p);
    return p;
  };
  const undo = (p) => p.press('#toastRoot .toast-btn');
  const spill = (p) => p.evaluate(() => document.documentElement.scrollWidth - innerWidth);

  const groups = {
    /* ---- nothing made yet, then the first climb from Home ---- */
    async start() {
      const p = await open(build());
      await p.tab('ascent', 700);
      t.check('without a climb the page says how to begin', !!(await p.$('#ascStart')));
      await p.tab('home');
      await p.press('#lifeStrip');
      t.check('Home opens Ascent', !!(await p.$('#ascStart')));
      await p.press('#ascStart', 600);
      await p.evaluate(() => history.back()); await p.waitForTimeout(500);
      t.check('looking around writes nothing into the document', !(await p.life()), JSON.stringify(await p.life()));
      await p.press('#ascStart', 600);
      await p.fill('#lfVision', 'Someone <img src=x onerror="window.pwned=1"> calm');
      await p.press('.sheet [data-next]', 600);
      await p.press('.sheet [data-d="' + key(0) + '"]', 100);
      await p.press('.sheet [data-w="4"]', 100);
      await p.press('.sheet [data-next]', 600);
      for (let i = 0; i < 2; i++) { const g = await p.$('.sheet [data-i] [aria-pressed="false"]'); if (g) await g.click(); }
      const on = (await p.$$('.sheet [data-i] [aria-pressed="true"]')).length;
      await p.press('.sheet [data-next]', 600);
      await p.fill('#lfTask', 'Pack the bag');
      await p.press('.sheet [data-next]', 900);
      const l = await p.life();
      t.check('four steps make a climb, its goals and the first task', l && l.season.weeks === 4 && l.season.start === key(0) && l.goals.length === on && on > 0 && l.tasks[0].title === 'Pack the bag', JSON.stringify(l));
      await p.press('.sheet [data-go]', 700);
      t.check('and land on day one', /Day 1 of 28/.test(await p.text('.asc-page')) && !(await p.sheet()));
      await p.reload(); await p.waitForTimeout(500); await p.tab('home');
      t.check('it is still there after a reload', /Day 1 of 28/.test(await p.text('#lifeStrip')), await p.text('#lifeStrip'));
      t.check('a sentence with markup in it stays a sentence', !(await p.evaluate(() => window.pwned)) && /<img/.test((await p.life()).vision.statement));
    },

    /* ---- tasks and goals, and taking each thing back ---- */
    async edits() {
      const p = await open(climb());
      await p.tab('ascent', 700);
      const row = (id) => '#ascTasks [data-task="' + id + '"]';
      await p.press(row('t2') + ' [data-tick]');
      t.check('a task ticks', !!(await p.life()).tasks.find((x) => x.id === 't2').doneAt);
      await p.press(row('t2') + ' [data-tick]');
      t.check('and unticks', !(await p.life()).tasks.find((x) => x.id === 't2').doneAt);
      await p.press(row('t2') + ' [data-open]');
      await p.press('#atDel');
      const gone = !(await p.life()).tasks.some((x) => x.id === 't2');
      await undo(p);
      t.check('a deleted task comes back with Undo', gone && (await p.life()).tasks.length === 3 && !!(await p.$(row('t2'))));

      await p.press('[data-goal="g1"]');
      await p.press('.sheet [data-act="del"]');
      const l1 = await p.life();
      await undo(p);
      const l2 = await p.life();
      t.check('a deleted goal lets go of its tasks, and Undo ties them again', l1.goals.length === 2 && !l1.tasks.find((x) => x.id === 't2').goalId && l2.goals.length === 3 && l2.tasks.find((x) => x.id === 't2').goalId === 'g1');
      await p.press('[data-goal="g3"]');
      await p.press('.sheet [data-step="1"]', 80);
      await p.press('#ascCount .btn');
      t.equal('a counted goal moves by one', (await p.life()).goals.find((x) => x.id === 'g3').value, 1);
      await p.press('.sheet [data-act="reached"]');
      t.check('reached goals leave the list for their own fold', !(await p.$('#ascGoals [data-goal="g3"]')) && !!(await p.$('[data-fold="reached"]')));

      // 70 characters is all the field takes; an endless word is the worst of them
      await p.press('#ascAddGoal');
      await p.press('.sheet [data-metric="done"]');
      await p.fill('#agTitle', 'W'.repeat(70));
      await p.press('.sheet form > .btn-primary');
      await p.fill('#ascTasks .asc-in', '<b onclick=1>x</b><script>window.pwned=1</script>' + 'm'.repeat(80));
      await p.press('#ascTasks .asc-addgo');
      t.check('markup in a task is shown, not run', !(await p.evaluate(() => window.pwned || document.querySelector('.asc-task b b, .asc-task script'))) && /<script>/.test(await p.text('#ascTasks')));
      t.check('and endless words do not push the page sideways', (await spill(p)) <= 0, String(await spill(p)));
      await p.setViewportSize({ width: 360, height: 740 }); await p.waitForTimeout(300);
      if (process.env.ASCENT_SHOTS) await p.screenshot({ path: process.env.ASCENT_SHOTS + '/long.png', fullPage: true });
      t.check('nor at 360 px', (await spill(p)) <= 0, String(await spill(p)));
      await p.tab('today', 600);
      t.check('nor on Today', (await spill(p)) <= 0, String(await spill(p)));
      await p.fill('#todayTasks .asc-in', 'Call the bank');
      await p.press('#todayTasks .asc-addgo');
      await p.tab('ascent', 600);
      t.check('a task added on Today is on Ascent', /Call the bank/.test(await p.text('#ascTasks')));
    },

    /* ---- Android's back walks out of every sheet, and only the sheet ---- */
    async backs() {
      const p = await open(climb());
      await p.tab('ascent', 700);
      const bad = [];
      const step = async (name, enter) => {
        try { await enter(); } catch (e) { bad.push(name + ' did not open'); return; }
        await p.waitForTimeout(350);
        if (!(await p.sheet())) { bad.push(name + ' has no sheet'); return; }
        for (let i = 0; i < 4 && (await p.sheet()); i++) { await p.evaluate(() => history.back()); await p.waitForTimeout(350); }
        if (await p.sheet()) bad.push(name + ' stays');
        else if (!(await p.$('.asc-page'))) { bad.push(name + ' leaves the page'); await p.tab('ascent', 500); }
      };
      const more = (act) => async () => { await p.press('#ascMore'); await p.press('.sheet [data-act="' + act + '"]'); };
      await step('vision', () => p.press('#ascVision'));
      await step('more', () => p.press('#ascMore'));
      await step('more > vision', more('vision'));
      await step('rename', more('name'));
      await step('review', more('review'));
      await step('new climb', more('new'));
      await step('goal', () => p.press('[data-goal="g1"]'));
      await step('goal edit', async () => { await p.press('[data-goal="g1"]'); await p.press('.sheet [data-act="edit"]'); });
      await step('new goal', () => p.press('#ascAddGoal'));
      await step('new goal form', async () => { await p.press('#ascAddGoal'); await p.press('.sheet [data-metric="number"]'); });
      await step('task', () => p.press('#ascTasks [data-task="t2"] [data-open]'));
      await step('close the day', async () => { await p.focus('#ascHold'); await p.keyboard.press('Enter'); });
      t.check('back closes every sheet and stays on Ascent', !bad.length, bad.join('; '));

      // an early release is not a held button
      await p.evaluate(() => document.querySelector('#ascHold').scrollIntoView({ block: 'center' }));
      const box = await (await p.$('#ascHold')).boundingBox();
      await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await p.mouse.down(); await p.waitForTimeout(150); await p.mouse.up(); await p.waitForTimeout(700);
      const early = await p.sheet();
      await p.mouse.down(); await p.waitForTimeout(900); await p.mouse.up(); await p.waitForTimeout(500);
      t.check('closing the day needs the hold', !early && (await p.sheet()));
      await p.press('.sheet [data-m="4"]', 100);
      await p.fill('#lfLine', 'Good legs');
      await p.press('.sheet [data-next]');
      t.check('the line is kept and the day reads closed', (await p.life()).reflections[key(0)].line === 'Good legs' && /Good legs/.test(await p.text('#ascClosed')));
      await undo(p);
      t.check('and Undo opens it again', !(await p.life()).reflections[key(0)] && !!(await p.$('#ascHold')));
    },

    /* ---- the rest of the app moves the page ---- */
    async logs() {
      const p = await open(climb(23, (s) => { s.habits.push({ id: 'h_med', name: 'Meditate', icon: 'mind', type: 'check', target: 1 }); }));
      const line0 = await p.text('#lifeStrip');
      await p.tab('ascent', 700);
      const goal0 = await p.text('[data-goal="g2"]');
      const habit = await p.evaluate(() => { const b = document.querySelector('[data-move*="h_med"]') || (/Meditate/.test((document.querySelector('#ascNext') || {}).textContent || '') ? document.querySelector('#ascNextGo') : null); if (b) b.click(); return !!b; });
      await p.waitForTimeout(400);
      t.check('a habit ticks from here', habit && (await readState(p)).habitLog[key(0)].h_med === 1, String(habit));
      const all = () => p.evaluate(() => [...document.querySelectorAll('#ascNext h3, #ascMoves [data-move]')].map((e) => (e.classList.contains('is-done') ? '[x] ' : '[ ] ') + (e.querySelector('b') || e).textContent));

      await p.tab('home');
      await p.press('#homeStart', 700);
      await p.press('.ex-block .set-done', 300);
      await p.evaluate(() => [...document.querySelectorAll('button')].find((e) => e.textContent.trim() === 'Finish').click());
      await p.waitForTimeout(450);
      await p.press('#confirmFinish', 900);
      const after = await p.text('.asc-afterbox');
      t.check('"Workout complete" says which goal it moved', /Train 48 times/.test(after) && /of 48/.test(after), after);
      for (let i = 0; i < 3 && (await p.sheet()); i++) { await p.evaluate(() => history.back()); await p.waitForTimeout(400); }
      await p.tab('ascent', 700);
      const goal1 = await p.text('[data-goal="g2"]');
      const n = (x) => +(/(\d+) of 48/.exec(x) || [])[1];
      t.check('the goal counted it once', n(goal1) === n(goal0) + 1, goal0 + ' -> ' + goal1);
      const m1 = await all();
      t.check('and the planned workout is ticked by itself', m1.some((x) => /^\[x\].*Push/.test(x)), m1.join(' | '));

      // a real meal through the document, the way sync brings one in
      await p.evaluate((d) => { const s = JSON.parse(localStorage['bela-gym-v1']); s.nutrition.meals.push({ id: 'now', date: d, slot: 'lunch', time: '11:30', name: 'Big lunch', kcal: 1900, protein: 185, carbs: 100, fat: 50 }); localStorage['bela-gym-v1'] = JSON.stringify(s); }, key(0));
      await p.reload(); await p.waitForTimeout(500); await p.tab('home');
      const line1 = await p.text('#lifeStrip');
      await p.tab('ascent', 700);
      const m2 = await all();
      t.check('protein ticks when the food is in', m2.some((x) => /^\[x\].*rotein/.test(x)), m2.join(' | '));
      t.check('and the strip on Home moves on', line0 !== line1, line0 + ' -> ' + line1);

      await p.tab('home');
      await p.press('#homeAvatar');
      await p.press('.icon-btn[aria-label*="ettings"]');
      await p.press('#coachExportBtn', 500);
      const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#exSave')]);
      const text = fs.readFileSync(await dl.path(), 'utf8');
      t.check('the export carries the vision and the goals', /in charge of my days/.test(text) && /Weigh 75 kg/.test(text) && /Train 48 times/.test(text));
    },

    /* ---- the edges ---- */
    async over() {
      const p = await open(climb(84, (s) => { s.nutrition.meals = s.nutrition.meals.filter((m) => m.date !== key(0)); }));
      t.check('a finished climb says so on Home', /complete/.test(await p.text('#lifeStrip')), await p.text('#lifeStrip'));
      await p.tab('ascent', 800);
      await p.press('#lifeDue', 900);
      t.check('and opens on what it came to', /84/.test(await p.text('.sheet')) && !!(await p.$('.sheet [data-alt]')), (await p.text('.sheet')).slice(0, 300));
      await p.press('.sheet [data-alt]', 600);
      const l = await p.life();
      t.check('it files under past climbs, whole', !l.season && l.past.length === 1 && l.past[0].scores.length === 84, JSON.stringify(l.past).slice(0, 200));
      t.check('and shows there', /Winter climb/.test(await p.text('.asc-past')));
      await undo(p);
      const u = await p.life();
      t.check('Undo brings the climb back', !!u.season && !u.past.length && u.goals.every((g) => !g.archived));
    },
    async bare() {
      const p = await open(climb(3, (s) => {
        s.habits = []; s.habitLog = {}; s.workouts = []; s.schedule = Array(7).fill(null); s.settings.unit = 'lb';
        s.nutrition = { targets: { kcal: 0, protein: 0, carbs: 0, fat: 0 }, meals: [], weights: [], water: [], measurements: [] };
        s.settings.life.goals = []; s.settings.life.tasks = [];
      }));
      await p.tab('ascent', 700);
      const txt = await p.text('.asc-page');
      t.check('no habits, food target, plan or goals still makes a page', /Day 4 of 84/.test(txt) && !/NaN|undefined|null|Infinity/.test(txt), txt.slice(0, 500));
      await p.press('#ascAddGoal');
      await p.press('.sheet [data-metric="weight"]');
      t.check('a weight goal asks in his own unit', /\(lb\)/.test(await p.text('.sheet')), (await p.text('.sheet')).slice(0, 200));
      await p.press('.sheet form > .btn-primary');
      const open1 = await p.sheet();
      await p.fill('#agTarget', '180,5');
      await p.press('.sheet form > .btn-primary');
      const g = (await p.life()).goals;
      t.check('an empty number is asked for, a decimal comma is read', open1 && g.length === 1 && g[0].target === 180.5 && g[0].unit === 'lb', JSON.stringify(g));
      t.check('and the row reads clean without a single weigh-in', !/NaN|undefined|null|Infinity/.test(await p.text('#ascGoals')), await p.text('#ascGoals'));
    },
    async junk() {
      const p = await open(climb(5, (s) => { s.settings.life = { v: 1, vision: 'x', season: { id: 1, start: 'soon', weeks: 'many' }, goals: [null, { id: 'q' }, 7], tasks: { a: 1 }, past: null, reflections: [] }; }));
      await p.tab('ascent', 600);
      t.check('a damaged document still opens', !!(await p.$('.asc-page')) && !/NaN|undefined/.test(await p.text('.asc-page')));
    },
    async big() {
      const p = await open(climb(80, (s) => {
        for (let i = 0; i < 1000; i++) s.nutrition.meals.push({ id: 'b' + i, date: key(1 + i % 250), slot: 'snacks', time: '16:00', name: 'Snack ' + i, kcal: 200, protein: 20, carbs: 20, fat: 5 });
        for (let i = 0; i < 300; i++) s.workouts.push({ id: 'z' + i, name: 'Push Day', startedAt: back(2 + i).getTime(), finishedAt: back(2 + i).getTime() + 36e5, exercises: ['bench-press', 'squat', 'deadlift'].map((e) => ({ exerciseId: e, sets: [1, 2, 3, 4].map(() => ({ weight: 80, reps: 8, done: true })) })) });
      }));
      const ms = await p.evaluate(async () => {
        const out = [];
        for (let i = 0; i < 3; i++) {
          document.querySelector('.tab[data-tab="home"]').click(); await new Promise((r) => setTimeout(r, 150));
          const a = performance.now(); document.querySelector('.tab[data-tab="ascent"]').click(); void document.body.offsetHeight; out.push(Math.round(performance.now() - a));
        }
        return out;
      });
      if (process.env.ASCENT_VERBOSE) console.log('  (opening Ascent on a big document: ' + ms.join(', ') + ' ms)');
      t.check('a thousand meals and 300 workouts open quickly', Math.min(...ms) < 400, ms.join(', ') + ' ms');

      await p.waitForTimeout(500);
      const plates = await p.evaluate(() => { const e = document.querySelector('.asc-plates'); if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x, y: r.y + r.height / 2, w: r.width, more: e.scrollWidth - e.clientWidth }; });
      t.check('camp plates run on sideways', plates && plates.more > 0, JSON.stringify(plates));
      const cdp = await p.context().newCDPSession(p);
      const swipe = async (x, y, dx) => {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        for (let i = 1; i <= 8; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx * i / 8, y }] }); await p.waitForTimeout(16); }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await p.waitForTimeout(500);
      };
      if (plates) {
        await swipe(300, plates.y, -220);
        t.check('swiping them scrolls them and keeps the tab', !!(await p.$('.asc-page')) && (await p.evaluate(() => document.querySelector('.asc-plates').scrollLeft)) > 20);
      }
      await p.evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(200);
      const m = await (await p.$('#ascMap')).boundingBox();
      await swipe(300, m.y + m.height / 2, -220);
      const tab = await p.evaluate(() => (document.querySelector('.tab.active, .tab.is-active, .tab[aria-selected="true"], .tab[aria-current]') || { dataset: {} }).dataset.tab);
      t.check('a swipe over the map is a tab swipe like anywhere else, and opens no day', !(await p.sheet()) && tab === 'meals', tab);
    },

    /* ---- fit and legibility ---- */
    async fit() {
      for (const [w, h, fs_] of [[384, 832, 16], [360, 740, 16], [384, 832, 20]]) {
        const p = await open(climb(), { viewport: { width: w, height: h }, init: fs_ === 16 ? null : () => { const go = () => document.documentElement && (document.documentElement.style.fontSize = '20px'); go(); document.addEventListener('DOMContentLoaded', go); } });
        const r = await p.evaluate(() => ({ over: document.documentElement.scrollHeight - innerHeight, strip: !!document.querySelector('#lifeStrip'), h: Math.round((document.querySelector('#lifeStrip') || document.body).getBoundingClientRect().height),
          low: Math.round(document.querySelector('#view').lastElementChild.getBoundingClientRect().bottom), bar: Math.round(document.querySelector('.tabbar, #tabbar, nav').getBoundingClientRect().top) }));
        t.check('Home is one screen with the strip at ' + w + 'x' + h + (fs_ > 16 ? ', large text' : ''), r.strip && r.over <= 1 && r.h >= 44, JSON.stringify(r));
        if (process.env.ASCENT_SHOTS) await p.screenshot({ path: process.env.ASCENT_SHOTS + '/home-' + w + '-' + fs_ + '.png' });
        await p.tab('ascent', 800);
        t.check('Ascent does not spill sideways there', (await spill(p)) <= 0, String(await spill(p)));
        if (process.env.ASCENT_SHOTS) await p.screenshot({ path: process.env.ASCENT_SHOTS + '/asc-' + w + '-' + fs_ + '.png', fullPage: true });
      }
    },
    async contrast() {
      for (const theme of ['light', 'dark']) {
        const p = await open(climb(23, (s) => { s.settings.appearance = theme; }), { theme });
        const low = () => p.evaluate(() => {
          const cv = document.createElement('canvas'); cv.width = cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
          const rgba = (c) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
          const lum = (c) => { const f = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
          const over = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
          const bg = (el) => { const st = []; for (let e = el; e; e = e.parentElement) { const s = getComputedStyle(e), c = rgba(s.backgroundColor); const g = /(rgba?\([^)]*\)|#[0-9a-f]{3,8})/i.exec(s.backgroundImage); if (g) st.push(rgba(g[1])); st.push(c); } return st.reverse().reduce((b, c) => over(c, b), rgba(document.documentElement.dataset.theme === 'light' ? '#fff' : '#000')); };
          const out = {};
          const scope = document.querySelector('#sheetRoot .sheet') || document.querySelector('.asc-page') || document.querySelector('#lifeStrip');
          const w = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
          while (w.nextNode()) {
            const el = w.currentNode.parentElement; if (!w.currentNode.textContent.trim() || !el.getClientRects().length || el.closest('svg')) continue;
            const s = getComputedStyle(el); if (s.visibility === 'hidden') continue;
            let op = 1; for (let e = el; e; e = e.parentElement) op *= +getComputedStyle(e).opacity;
            // ticked rows are meant to recede; the hold button's words are drawn by difference
            if (op < 0.05 || el.closest('.is-done') || s.mixBlendMode !== 'normal') continue;
            const b = bg(el), f = rgba(s.color); f[3] *= op;
            const A = lum(over(f, b)), B = lum(b), r = (Math.max(A, B) + 0.05) / (Math.min(A, B) + 0.05);
            const big = parseFloat(s.fontSize) >= 24 || (parseFloat(s.fontSize) >= 18.6 && +s.fontWeight >= 700);
            if (r < (big ? 3 : 4.5)) out[(el.className || el.parentElement.className + '>' + el.tagName) + ' ' + r.toFixed(2)] = w.currentNode.textContent.trim().slice(0, 24);
          }
          return out;
        });
        const bad = {};
        Object.assign(bad, await low());
        await p.tab('ascent', 900);
        Object.assign(bad, await low());
        if (process.env.ASCENT_SHOTS) await p.screenshot({ path: process.env.ASCENT_SHOTS + '/asc-' + theme + '.png', fullPage: true });
        await p.press('[data-goal="g1"]', 600);
        Object.assign(bad, await low());
        if (process.env.ASCENT_SHOTS) await p.screenshot({ path: process.env.ASCENT_SHOTS + '/goal-' + theme + '.png' });
        t.check('every word can be read, ' + theme, !Object.keys(bad).length, JSON.stringify(bad));
      }
    },
  };

  const only = process.env.ASCENT_ONLY;
  const queue = Object.keys(groups).filter((k) => !only || only.split(',').includes(k));
  await Promise.all([1, 2, 3, 4].map(async () => {
    for (let k; (k = queue.shift());) {
      try { await groups[k](); } catch (e) { t.check(k + ' ran to the end', false, String(e && e.message || e).slice(0, 300)); }
    }
  }));
  const errs = pages.flatMap((p) => p.errors);
  t.check('no page errors', !errs.length, errs.slice(0, 3).join(' | '));
  await Promise.all(pages.map((p) => p.close()));
  await server.close();
};
