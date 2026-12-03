/* 16.19: Settings → "Export for a coach or AI": his plan, routines and
   workouts set by set as one readable text, to send to a coach or paste
   into an AI. Saved here through the download, and checked for what a
   reader needs. */
const fs = require('fs');
const { openApp } = require('./lib/harness');
const { build } = require('./lib/seed');

module.exports = async (t) => {
  const server = await t.serve({ serviceWorker: false });
  const seed = build();
  // one set with reps left and a feel, so they show up in the export
  seed.workouts[0].exercises[0].sets[0].rir = 2;
  seed.workouts[0].exercises[0].feel = 'g';
  seed.workouts[0].note = 'Shoulder felt tight';
  const page = await openApp(t.browser, { url: server.url, seed });
  await page.evaluate(() => document.querySelector('.tab[data-tab="home"]').click());
  await page.waitForTimeout(300);
  await page.click('#homeAvatar');
  await page.waitForTimeout(400);
  await page.click('.icon-btn[aria-label*="ettings"]');
  await page.waitForTimeout(450);
  t.check('Settings has "Export for a coach or AI"', !!(await page.$('#coachExportBtn')));
  await page.click('#coachExportBtn');
  await page.waitForTimeout(500);
  t.check('it opens with a range and what to include', /Export for a coach or AI/.test(await page.textContent('#sheetRoot h3')) &&
    (await page.$$('#exRange button')).length === 4 && !!(await page.$('#exFood')) && !!(await page.$('#exAsk')));
  t.check('and says how much it holds', /\d+ workouts · \d+ routines/.test(await page.textContent('#exSize')), await page.textContent('#exSize'));

  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#exSave')]);
  const text = fs.readFileSync(await dl.path(), 'utf8');
  t.check('saved as a Markdown file', /^bela-training-\d{4}-\d{2}-\d{2}\.md$/.test(dl.suggestedFilename()), dl.suggestedFilename());
  t.check('it opens with who he is in numbers', /## About me/.test(text) && /Bodyweight: 78\.3 kg/.test(text) && /Daily targets: 2,800 kcal/.test(text), text.slice(0, 400));
  t.check('the weekly plan, day by day', /## Weekly plan/.test(text) && /- Monday: /.test(text) && /- Sunday: /.test(text));
  t.check('every routine with its sets and reps', /## Routines/.test(text) && /### Push Day/.test(text) && /1\. Barbell Bench Press — 4 sets/.test(text));
  t.check('every workout set by set, with reps left, feel and notes', /## Workouts \(newest first\)/.test(text) &&
    /Barbell Bench Press: 80×8 \(2 RIR\), 80×8, 80×7 · felt good/.test(text) && /Session note: Shoulder felt tight/.test(text));
  t.check('a line per exercise with its best set', /## Per exercise in this period/.test(text) && /Barbell Bench Press: \d+ sessions, \d+ working sets · best 80×8/.test(text));
  t.check('sets per muscle a week', /## Hard sets per muscle per week/.test(text) && /Chest \d/.test(text));
  t.check('nutrition and bodyweight', /## Nutrition/.test(text) && /## Bodyweight/.test(text));
  t.check('and a ready question for an AI', /Question for the coach \/ AI:/.test(text));

  // switches take things out
  await page.click('#exAsk');
  await page.click('#exFood');
  await page.click('#exRange [data-w="4"]');
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('#exSave')]);
  const text2 = fs.readFileSync(await dl2.path(), 'utf8');
  t.check('switched off, the question and the food are left out', !/Question for the coach/.test(text2) && !/## Nutrition/.test(text2) && /last 4 weeks/.test(text2));
  t.equal('no page errors', page.errors.length, 0, page.errors.join(' | '));
  await page.close();
  await server.close();
};
