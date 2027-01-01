/* 18.0: the Planner's Goals and Year views and the sheets around them, used the
   way he would use them and the way he would break them: no goals at all, three
   offers from his own logs, saving money, a path of steps, a workout moving a
   goal, undo after everything that deletes, hostile and endless titles, a
   damaged document, a big one, big text, an empty year, light and dark.
   The page's clock stands at noon today. Groups run four at a time; each has
   its own page. */
const fs = require('fs');
const { openApp, readState } = require('./lib/harness');
const { build, dk } = require('./lib/seed');

const NOON = new Date(); NOON.setHours(12, 0, 0, 0);
const T0 = NOON.getTime(), DAY = 864e5;
const back = (n) => { const d = new Date(NOON); d.setDate(d.getDate() - n); return d; };
const key = (n) => dk(back(n));

/* the usual seed, `ago` days after he set his goals */
function world(ago = 23, patch) {
  const s = build();
  for (let b = 15; b <= ago; b += 2) s.workouts.push({ id: 'o' + b, name: 'Push Day', startedAt: back(b).getTime(), finishedAt: back(b).getTime() + 36e5, exercises: [{ exerciseId: 'bench-press', sets: [{ weight: 75, reps: 8, done: true }] }] });
  for (let b = 2; b <= Math.min(ago, 29); b++) if (b % 5) s.nutrition.meals.push({ id: 'm' + b, date: key(b), slot: 'lunch', time: '12:00', name: 'Food', kcal: 2650, protein: 182, carbs: 280, fat: 70 });
  const g = (o) => ({ ref: null, start: 0, target: 1, unit: '', value: 0, due: null, obstacle: '', plan: '', createdAt: back(ago).getTime(), doneAt: null, archived: false, ...o });
  const k = (o) => ({ goalId: null, date: key(0), key: false, doneAt: null, createdAt: T0 - 1000, ...o });
  s.settings.life = { v: 1, vision: { statement: 'Strong, calm and in charge of my days', why: 'I like who I am when I train', at: 1 },
    season: null, past: [],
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
    p.view = async (v, ms = 500) => { await p.tab('today', 200); await p.click('#plnSeg [data-v="' + v + '"]'); await p.waitForTimeout(ms); };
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
    /* ---- how he starts: no goals at all ---- */
    async start() {
      const p = await open(build());
      await p.view('goals');
      const offers = await p.$$eval('.pg-offer', (l) => l.map((e) => ({ t: e.querySelector('b').textContent, s: e.querySelectorAll('.pg-mini em').length })));
      t.check('three goals from his own logs, each with its path', offers.length === 3 && offers.every((o) => o.t && o.s >= 1), JSON.stringify(offers));
      t.check('and money, and something with steps', !!(await p.$('[data-money]')) && !!(await p.$('[data-steps]')));
      t.check('looking around writes nothing into the document', !(await p.life()), JSON.stringify(await p.life()));
      await p.press('.pg-offer');
      const g = (await p.life()).goals;
      t.check('one tap makes it a goal', g.length === 1 && g[0].title === offers[0].t && g[0].reason === undefined && (await p.text('.pg-title')) === offers[0].t, JSON.stringify(g));
      await undo(p);
      t.check('and one tap takes it back', !((await p.life()) || { goals: [] }).goals.length && !!(await p.$('.pg-offer')));
    },

    /* ---- three questions set up the year; no season is made ---- */
    async setup() {
      const p = await open(build());
      await p.view('goals');
      await p.press('[data-setup]', 600);
      await p.fill('#lfVision', 'Someone <img src=x onerror="window.pwned=1"> calm');
      await p.press('.sheet [data-next]', 600);
      for (let i = 0; i < 2; i++) { const g = await p.$('.sheet [data-i] [aria-pressed="false"]'); if (g) await g.click(); }
      const on = (await p.$$('.sheet [data-i] [aria-pressed="true"]')).length;
      await p.press('.sheet [data-next]', 600);
      await p.fill('#lfTask', 'Pack the bag');
      await p.press('.sheet [data-next]', 900);
      const l = await p.life();
      t.check('vision, goals and the first step for today', l && !l.season && l.goals.length === on && on === 2 && l.goals.every((g) => g.due) && l.tasks[0].title === 'Pack the bag' && l.tasks[0].date === key(0) && l.tasks[0].goalId === l.goals[0].id, JSON.stringify(l));
      t.check('and lands on the goals', !(await p.sheet()) && !!(await p.$('.pg-goal')));
      await p.view('year');
      t.check('the sentence stands on the year, markup and all', !(await p.evaluate(() => window.pwned)) && /<img/.test(await p.text('#pgVision')));
      await p.reload(); await p.waitForTimeout(500);
      t.check('it is still there after a reload', (await p.life()).goals.length === 2);
    },

    /* ---- saving money ---- */
    async money() {
      const p = await open(build());
      await p.view('goals');
      await p.press('[data-money]');
      await p.fill('#agTarget', '500');
      await p.press('.sheet form > .btn-primary');
      t.equal('it names itself', await p.text('.pg-title'), 'Save 500 €');
      await p.press('.pg-quick [data-add="50"]');
      await p.press('.pg-quick [data-add="100"]');
      t.check('one tap adds to it', (await p.life()).goals[0].value === 150 && /150of 500/.test(await p.text('.pg-fig')), await p.text('.pg-fig'));
      t.check('and says what the next step takes', /200 €.*50 € to go/.test(await p.text('#pgNext')), await p.text('#pgNext'));
      await undo(p);
      t.equal('Undo takes the last one back', (await p.life()).goals[0].value, 50);
      await p.press('.pg-quick [data-other]');
      await p.fill('#ascCount input', '12,5');
      await p.press('#ascCount .btn');
      t.equal('any amount can be set, comma and all', (await p.life()).goals[0].value, 12.5);
      await p.press('.sheet [data-add="20"]');
      t.check('the sheet adds too and stays open', (await p.life()).goals[0].value === 32.5 && (await p.sheet()));
    },

    /* ---- a path of steps ---- */
    async path() {
      const p = await open(build());
      await p.view('goals');
      await p.press('[data-steps]');
      await p.fill('#agTitle', 'Finish the course');
      await p.fill('#agSteps', '1. Part one\n- Part two\n\nPart three');
      await p.press('.sheet form > .btn-primary');
      let l = await p.life();
      t.check('one step per line, the first on today', l.tasks.map((x) => x.title).join() === 'Part one,Part two,Part three' && l.tasks[0].date === key(0) && !l.tasks[1].date, JSON.stringify(l.tasks));
      t.check('the light is on the first', /Part one/.test(await p.text('.pg-step.is-now')) && /0of 3/.test(await p.text('.pg-fig')));
      await p.press('#pgStep');
      l = await p.life();
      t.check('done moves it up, and the next is on tomorrow', !!l.tasks[0].doneAt && l.tasks[1].date === key(-1) && /Part two/.test(await p.text('.pg-step.is-now')), JSON.stringify(l.tasks));
      await p.press('.pg-step.is-done [data-tick]');
      l = await p.life();
      t.check('unticking puts both back', !l.tasks[0].doneAt && !l.tasks[1].date && /Part one/.test(await p.text('.pg-step.is-now')));
      await p.fill('#pgAdd input', 'Part four');
      await p.press('#pgAdd > button', 300);
      t.check('a step is added on the spot and the next can follow', (await p.$$('.pg-step[data-task]')).length === 4 && await p.evaluate(() => document.activeElement === document.querySelector('#pgAdd input')));
      for (let i = 0; i < 4; i++) await p.press('#pgStep', 250);
      t.check('the last one reaches the goal', !!(await p.$('.pg-goal.is-reached')) && !!(await p.$('#pgReached')));
      await p.press('#pgReached');
      t.check('and keeping it moves it to Reached', !!(await p.life()).goals[0].doneAt && !!(await p.$('[data-fold="reached"]')));
      await p.view('year');
      t.check('where the year has it too', /Finish the course/.test(await p.text('.pg-year')));
    },

    /* ---- three goals, and taking each thing back ---- */
    async edits() {
      const p = await open(world());
      await p.view('goals');
      t.equal('three at a time, each with its bar', (await p.$$('.pg-tab .pg-bar')).length, 3);
      await p.press('[data-pick="g3"]');
      t.equal('picking one shows it', await p.text('.pg-title'), 'Read 40 pages books');
      await p.press('[data-pick="g1"]');
      await p.press('[data-do="del"]');
      const l1 = await p.life(); await undo(p); const l2 = await p.life();
      t.check('a deleted goal lets go of its tasks, and Undo ties them again', l1.goals.length === 2 && !l1.tasks.find((x) => x.id === 't2').goalId && l2.goals.length === 3 && l2.tasks.find((x) => x.id === 't2').goalId === 'g1');
      await p.press('[data-pick="g1"]').catch(() => {});
      await p.press('.pg-step[data-task="t2"] [data-open]');
      await p.press('#atDel');
      const gone = !(await p.life()).tasks.some((x) => x.id === 't2'); await undo(p);
      t.check('a deleted step comes back with Undo', gone && (await p.life()).tasks.length === 3);
      await p.press('[data-do="later"]');
      t.check('later is a fold, one tap away', (await p.life()).goals.find((g) => g.id === 'g1').archived && !!(await p.$('[data-fold="later"]')));
      await p.press('[data-fold="later"]');
      await p.press('.pg-row[data-goal="g1"]');
      await p.press('.sheet [data-act="later"]');
      t.check('and comes back from there', !(await p.life()).goals.find((g) => g.id === 'g1').archived);
      await p.press('#pgNew');
      await p.press('.sheet [data-metric="done"]');
      await p.fill('#agTitle', 'W'.repeat(70));
      await p.press('.sheet form > .btn-primary');
      t.check('a fourth waits under Later', (await p.life()).goals[3].archived === true);
      await p.fill('#pgAdd input', '<b onclick=1>x</b><script>window.pwned=1</script>' + 'm'.repeat(70));
      await p.press('#pgAdd > button');
      t.check('markup in a step is shown, not run', !(await p.evaluate(() => window.pwned || document.querySelector('.pg-step b b, .pg-step script'))) && /<script>/.test(await p.text('.pg-path')));
      if (!(await p.$('.pg-row[data-goal]'))) await p.press('[data-fold="later"]');
      t.check('endless words do not push the page sideways', (await spill(p)) <= 0, String(await spill(p)));
      await p.setViewportSize({ width: 360, height: 740 }); await p.waitForTimeout(300);
      t.check('nor at 360 px', (await spill(p)) <= 0, String(await spill(p)));
    },

    /* ---- Android's back walks out of every sheet, and only the sheet ---- */
    async backs() {
      const p = await open(world());
      await p.view('goals');
      const bad = [];
      const step = async (name, enter) => {
        try { await enter(); } catch (e) { bad.push(name + ' did not open'); return; }
        await p.waitForTimeout(350);
        if (!(await p.sheet())) { bad.push(name + ' has no sheet'); return; }
        for (let i = 0; i < 4 && (await p.sheet()); i++) { await p.evaluate(() => history.back()); await p.waitForTimeout(350); }
        if (await p.sheet()) bad.push(name + ' stays');
        else if (!(await p.$('.pg'))) { bad.push(name + ' leaves the page'); await p.view('goals'); }
      };
      await step('new goal', () => p.press('#pgNew'));
      await step('new goal form', async () => { await p.press('#pgNew'); await p.press('.sheet [data-metric="number"]'); });
      await step('edit', () => p.press('[data-do="edit"]'));
      await step('plan', () => p.press('#pgPlan'));
      await step('step', () => p.press('.pg-step[data-task="t2"] [data-open]'));
      await p.view('year');
      const more = (act) => async () => { await p.press('#pgMore'); await p.press('.sheet [data-act="' + act + '"]'); };
      await step('vision', () => p.press('#pgVision'));
      await step('more', () => p.press('#pgMore'));
      await step('more > vision', more('vision'));
      await step('review', more('review'));
      await step('set up', more('new'));
      await step('how', more('how'));
      t.check('back closes every sheet and stays on the page', !bad.length, bad.join('; '));
    },

    /* ---- the rest of the app moves the goals ---- */
    async logs() {
      const p = await open(world());
      await p.view('goals');
      await p.press('[data-pick="g2"]');
      const n = (x) => +(/(\d+)of 48/.exec(x) || [])[1];
      const was = n(await p.text('.pg-fig'));
      await p.press('.pg-act [data-go="train"]', 700);
      await p.press('.ex-block .set-done', 300);
      await p.evaluate(() => [...document.querySelectorAll('button')].find((e) => e.textContent.trim() === 'Finish').click());
      await p.waitForTimeout(450);
      await p.press('#confirmFinish', 900);
      const after = await p.text('.asc-afterbox');
      t.check('"Workout complete" says which goal it moved', /Train 48 times/.test(after) && /of 48/.test(after), after);
      for (let i = 0; i < 3 && (await p.sheet()); i++) { await p.evaluate(() => history.back()); await p.waitForTimeout(400); }
      await p.view('goals');
      t.equal('the goal counted it once', n(await p.text('.pg-fig')), was + 1);
      t.check('and does not ask for it again today', !!(await p.$('.pg-in')) && !(await p.$('.pg-act .btn')));
    },

    /* ---- the edges ---- */
    async bare() {
      const p = await open(world(3, (s) => {
        s.habits = []; s.habitLog = {}; s.workouts = []; s.schedule = Array(7).fill(null); s.settings.unit = 'lb';
        s.nutrition = { targets: { kcal: 0, protein: 0, carbs: 0, fat: 0 }, meals: [], weights: [], water: [], measurements: [] };
        s.settings.life.goals = []; s.settings.life.tasks = [];
      }));
      await p.view('year');
      const y = await p.text('.pg-year');
      t.check('an empty year reads as a beginning', /Nothing is drawn yet/.test(y) && !/NaN|undefined|null|Infinity/.test(y) && !(await p.$('#pgPlay')), y.slice(0, 300));
      await p.view('goals');
      const txt = await p.text('.pg');
      t.check('no logs at all still makes a goals page', /Something else/.test(txt) && !/NaN|undefined|null|Infinity/.test(txt), txt.slice(0, 300));
      await p.press('[data-other]');
      await p.press('.sheet [data-metric="weight"]');
      t.check('a weight goal asks in his own unit', /\(lb\)/.test(await p.text('.sheet')), (await p.text('.sheet')).slice(0, 200));
      await p.press('.sheet form > .btn-primary');
      const open1 = await p.sheet();
      await p.fill('#agTarget', '180,5');
      await p.press('.sheet form > .btn-primary');
      const g = (await p.life()).goals;
      t.check('an empty number is asked for, a decimal comma is read', open1 && g.length === 1 && g[0].target === 180.5 && g[0].unit === 'lb', JSON.stringify(g));
      t.check('and it reads clean without a single weigh-in', !/NaN|undefined|null|Infinity/.test(await p.text('.pg')), await p.text('.pg'));
    },
    async junk() {
      const p = await open(world(5, (s) => { s.settings.life = { v: 1, vision: 'x', season: { id: 1, start: 'soon', weeks: 'many' }, goals: [null, { id: 'q' }, 7], tasks: { a: 1 }, past: null, reflections: [] }; }));
      await p.view('goals');
      t.check('a damaged document still opens', !!(await p.$('.pg')) && !/NaN|undefined/.test(await p.text('.pg')));
      const q = await open(world(5, (s) => { s.settings.life.season = { id: 's1', name: 'Old', start: key(30), weeks: 12, seed: 2 }; }));
      await q.view('goals'); await q.press('[data-do="later"]');
      t.check('what an older version wrote is left alone, and never shown', (await q.life()).season.name === 'Old' && !/limb|Ascent|camp/i.test(await q.text('#view')));
    },
    async big() {
      const p = await open(world(80, (s) => {
        for (let i = 0; i < 1000; i++) s.nutrition.meals.push({ id: 'b' + i, date: key(1 + i % 250), slot: 'snacks', time: '16:00', name: 'Snack ' + i, kcal: 200, protein: 20, carbs: 20, fat: 5 });
        for (let i = 0; i < 300; i++) s.workouts.push({ id: 'z' + i, name: 'Push Day', startedAt: back(2 + i).getTime(), finishedAt: back(2 + i).getTime() + 36e5, exercises: ['bench-press', 'squat', 'deadlift'].map((e) => ({ exerciseId: e, sets: [1, 2, 3, 4].map(() => ({ weight: 80, reps: 8, done: true })) })) });
      }));
      const ms = await p.evaluate(async () => {
        const out = [];
        document.querySelector('.tab[data-tab="today"]').click(); document.querySelector('#plnSeg [data-v="year"]').click();
        for (let i = 0; i < 3; i++) {
          document.querySelector('.tab[data-tab="home"]').click(); await new Promise((r) => setTimeout(r, 150));
          const a = performance.now(); document.querySelector('.tab[data-tab="today"]').click(); void document.body.offsetHeight; out.push(Math.round(performance.now() - a));
        }
        return out;
      });
      if (process.env.GOALS_VERBOSE) console.log('  (the year on a big document: ' + ms.join(', ') + ' ms)');
      t.check('a year of a thousand meals and 300 workouts opens quickly', Math.min(...ms) < 400, ms.join(', ') + ' ms');
      // in the first days of January there is too little of this year to add up
      if (new Date().getMonth() === 0) { await p.click('.pg-yearnav [data-y="-1"]'); await p.waitForTimeout(400); }
      t.check('and adds up', /good days of/.test(await p.text('.pg-year')) && (await p.$$('.pg-area')).length > 1);
    },

    /* ---- fit and legibility ---- */
    async fit() {
      for (const [w, h, fs_] of [[384, 832, 16], [360, 740, 16], [384, 832, 20]]) {
        const p = await open(world(), { viewport: { width: w, height: h }, init: fs_ === 16 ? null : () => { const go = () => document.documentElement && (document.documentElement.style.fontSize = '20px'); go(); document.addEventListener('DOMContentLoaded', go); } });
        for (const v of ['goals', 'year']) {
          await p.view(v, 700);
          t.check(v + ' does not spill sideways at ' + w + 'x' + h + (fs_ > 16 ? ', large text' : ''), (await spill(p)) <= 0, String(await spill(p)));
        }
        const small = await p.evaluate(() => [...document.querySelectorAll('.pg button')].filter((b) => b.getClientRects().length && !b.matches('.pg-tick, .pg-step-t, #pgAdd > button, .pg-plan, .pg-vision') && (b.getBoundingClientRect().height < 43.5)).map((b) => b.className + ' ' + b.textContent));
        t.equal('and everything there can be hit', small.join('; '), '');
      }
    },
    async contrast() {
      for (const theme of ['light', 'dark']) {
        const p = await open(world(23, (s) => { s.settings.appearance = theme; }), { theme });
        const low = () => p.evaluate(() => {
          const cv = document.createElement('canvas'); cv.width = cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
          const rgba = (c) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
          const lum = (c) => { const f = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
          const over = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
          const bg = (el) => { const st = []; for (let e = el; e; e = e.parentElement) { const s = getComputedStyle(e), c = rgba(s.backgroundColor); const g = /(rgba?\([^)]*\)|#[0-9a-f]{3,8})/i.exec(s.backgroundImage); if (g) st.push(rgba(g[1])); st.push(c); } return st.reverse().reduce((b, c) => over(c, b), rgba(document.documentElement.dataset.theme === 'light' ? '#fff' : '#000')); };
          const out = {};
          const scope = document.querySelector('#sheetRoot .sheet') || document.querySelector('.pg');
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
        for (const v of ['goals', 'year']) { await p.view(v, 900); Object.assign(bad, await low()); }
        await p.view('goals', 300);
        await p.press('[data-do="edit"]', 600);
        Object.assign(bad, await low());
        t.check('every word can be read, ' + theme, !Object.keys(bad).length, JSON.stringify(bad));
      }
    },
  };

  const only = process.env.GOALS_ONLY;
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
