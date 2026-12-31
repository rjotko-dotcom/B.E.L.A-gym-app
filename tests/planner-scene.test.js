/* 18.0: the Planner's drawn range, js/planner-scene.js, on its own: it draws,
   a tap finds what is under it, it stops when nothing moves, and data that
   makes no sense does not break it. */
const fs = require('fs');
const path = require('path');

module.exports = async (t) => {
  const file = path.join(__dirname, '..', 'js', 'planner-scene.js');
  const open = async () => {
    const page = await t.browser.newPage({ viewport: { width: 384, height: 832 } });
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(String(e)));
    await page.setContent('<style>:root{--page:#000000;--ink-1:#f5f5f4;--done:#86efac}body{margin:0;background:#000}#h{position:relative;width:384px;height:230px}</style><div id="h"></div>');
    await page.addScriptTag({ content: fs.readFileSync(file, 'utf8') });
    await page.evaluate(() => {
      window.picks = []; window.still = false;
      window.key = (m, d) => '2026-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
      window.month = (date, today, o) => {
        const m = +date.slice(5, 7), n = new Date(2026, m, 0).getDate(), days = [];
        for (let d = 1; d <= n; d++) { const k = key(m, d), future = k > today, v = future ? null : 0.3 + ((d * 37) % 70) / 100; days.push({ key: k, value: v, won: v >= 0.5, future }); }
        return Object.assign({ date, today, hour: 13, score: 0.4, done: 2, total: 5, days, stars: 40, full: false }, o);
      };
      window.goal = (n, at) => ({ id: 'g' + n, title: 'Bench', pct: 0.4, reached: at >= n, steps: Array.from({ length: n }, (_, i) => ({ label: 80 + i * 2.5 + ' kg', done: i < at, now: i === at })) });
      window.year = (o) => Object.assign({ year: 2026, today: '2026-07-14', months: Array.from({ length: 12 }, (_, m) => ({ m, days: Array.from({ length: 30 }, (_, d) => (m < 6 ? 0.3 + ((d * 31) % 70) / 100 : null)), won: m < 6 ? 15 : 0 })) }, o);
      window.host = document.getElementById('h');
      window.sc = BelaPlanScene.mount(host, { reduced: () => window.still, onPick: (h) => picks.push(h) });
      window.lit = (green) => { const c = host.querySelector('canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (green ? d[i + 1] > 150 && d[i + 1] - d[i] > 60 : d[i] > 120 && d[i + 3] > 120) n++; return n; };
    });
    return page;
  };
  const page = await open();
  const wait = (ms) => page.waitForTimeout(ms);

  // ---- it draws, in every view ----
  for (const [v, make, h] of [['day', 'month("2026-07-14","2026-07-14")', 230], ['month', 'month("2026-07-14","2026-07-14")', 230], ['goals', 'goal(5,2)', 260], ['year', 'year()', 380]]) {
    await page.evaluate(([v, make, h]) => { host.style.height = h + 'px'; sc.set(v, eval(make), { animate: false }); }, [v, make, h]);
    t.check(v + ' is drawn', await page.evaluate(() => lit()) > 150);
  }
  t.equal('nothing is green while nothing is reached', await page.evaluate(() => lit(true)), 0);
  await page.evaluate(() => { host.style.height = '230px'; sc.set('day', month('2026-07-14', '2026-07-14', { score: 1, full: true }), { animate: false }); });
  t.check('a full day has its green light', await page.evaluate(() => lit(true)) > 10);

  // ---- a higher score is a higher peak, and it moves there ----
  const y = await page.evaluate(() => { sc.set('day', month('2026-07-14', '2026-07-14', { score: 0.2 }), { animate: false }); return sc.stats().seat.y; });
  await page.evaluate(() => { sc.set('day', month('2026-07-14', '2026-07-14', { score: 0.9 })); sc.pulse('done'); });
  await wait(60);
  t.check('it is moving', await page.evaluate(() => sc.stats().busy));
  await wait(1900);
  t.check('the peak grew', await page.evaluate(() => sc.stats().seat.y) < y - 50);
  const f = await page.evaluate(() => sc.stats().frames); await wait(400);
  t.equal('and then it stops drawing', await page.evaluate(() => sc.stats().frames), f);

  // ---- taps ----
  const tap = async (x, yy) => { await page.evaluate(() => { picks.length = 0; }); await page.mouse.click(x, yy); return page.evaluate(() => picks[0] || null); };
  t.equal('a tap on the peak is that day', JSON.stringify(await tap(192, 150)), JSON.stringify({ kind: 'day', key: '2026-07-14' }));
  t.equal('one to the right is a coming day', (await tap(192 + 384 / 14 * 2, 200)).key, '2026-07-16');
  t.equal('the open sky is nothing', await tap(20, 8), null);
  await page.evaluate(() => sc.set('month', month('2026-07-14', '2026-07-14'), { animate: false }));
  t.equal('the month has its first day at the left', (await tap(18, 195)).key, '2026-07-01');
  t.equal('and its last at the right', (await tap(366, 195)).key, '2026-07-31');
  await page.evaluate(() => { host.style.height = '260px'; sc.set('goals', goal(9, 4), { animate: false }); });
  const labels = await page.evaluate(() => sc.stats().labels);
  t.equal('nine steps, nine labels', labels.length, 9);
  t.check('no label touches another', labels.every((a, i) => labels.every((b, j) => i >= j || a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y)));
  t.equal('a tap on a step is that step', JSON.stringify(await tap(labels[6].x + 5, labels[6].y + 5)), JSON.stringify({ kind: 'step', i: 6 }));
  const long = await page.evaluate(() => { const g = goal(9, 7); g.steps.forEach((s) => { s.label = 'Write the next chapter and send it over'; }); sc.set('goals', g, { animate: false }); return sc.stats().labels; });
  t.check('long labels stay on the picture', long.every((l) => l.x >= 0 && l.x + l.w <= 384), JSON.stringify(long.map((l) => [l.x, l.w])));
  t.check('and apart', long.every((a, i) => long.every((b, j) => i >= j || a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y)));
  await page.evaluate(() => { host.style.height = '380px'; sc.set('year', year(), { animate: false }); });
  t.equal('a tap on a ridge is that month', JSON.stringify(await tap(200, 72)), JSON.stringify({ kind: 'month', m: 0 }));
  t.equal('December is the last', (await tap(200, 350)).m, 11);

  // ---- moves can be interrupted, and playing the year ends ----
  await page.evaluate(() => { host.style.height = '230px'; sc.set('day', month('2026-07-14', '2026-07-14')); });
  await wait(200); await page.evaluate(() => sc.set('goals', goal(3, 1)));
  await wait(200); await page.evaluate(() => sc.set('goals', goal(5, 3)));
  await wait(200); await page.evaluate(() => sc.set('year', year({ play: true })));
  await wait(1500);
  t.check('the year is playing', await page.evaluate(() => sc.stats().busy));
  await wait(3400);
  t.check('and comes to rest', !(await page.evaluate(() => sc.stats().busy)));

  // ---- odd data ----
  await page.evaluate(() => {
    for (const a of [{ animate: false }, undefined]) for (const v of ['day', 'month', 'goals', 'year']) {
      for (const d of [null, undefined, {}, { date: 'x', days: [null, { key: 'no' }, { key: '2026-02-31', value: NaN }], hour: NaN, stars: -4, score: 7 }, { steps: [] }, { steps: Array(20).fill({ label: null }) }, { steps: [null, {}], reached: true }, { months: [null, { m: 40 }, { m: 1, days: [2, -1, 'a'], won: 99 }] }, { year: 2028, today: '2027-01-01', months: 5 }]) { sc.set(v, d, a); sc.pulse('step'); sc.pulse(); }
    }
    host.style.height = '0px'; sc.resize(); sc.set('day', month('2026-07-14', '2026-07-14')); host.style.height = '230px'; sc.resize();
  });
  await wait(300);
  t.check('drawn again after having no height', await page.evaluate(() => lit()) > 150);

  // ---- reduced motion ----
  const r = await page.evaluate(() => { still = true; sc.set('month', month('2026-07-14', '2026-07-14')); const a = sc.stats(); sc.pulse('full'); sc.set('day', month('2026-07-14', '2026-07-14', { score: 1 })); return [a.busy, sc.stats().busy, sc.stats().seat.y < 110]; });
  t.equal('reduced motion goes straight there', JSON.stringify(r), '[false,false,true]');
  t.equal('destroy leaves nothing behind', await page.evaluate(() => { sc.destroy(); sc.destroy(); sc.set('day', {}); return host.children.length; }), 0);
  t.equal('no errors', page.errors.join(' | '), '');
  await page.close();
};
