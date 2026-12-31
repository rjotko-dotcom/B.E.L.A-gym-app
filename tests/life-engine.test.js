/* 17.0, 18.0: js/life-engine.js is pure, so it is checked directly in Node
   against small worlds with known answers. No page is opened here. */
const E = require('../js/life-engine.js');

const ms = (key, h = 12) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d, h).getTime(); };

/* A world: `days` holds what differs from an ordinary empty day. */
function world(o = {}) {
  const calls = {};
  const life = E.normalize(Object.assign(E.emptyLife(), o.life || {}));
  return Object.assign({
    today: '2027-01-20', hour: 18, unit: 'kg', life, calls,
    day(key) {
      calls[key] = (calls[key] || 0) + 1;
      return Object.assign({ trained: false, workoutName: '', rest: false, planned: null, plannedId: null, kcal: 0, protein: 0, proteinTarget: 0,
        proteinOk: false, kcalOk: false, logged: false, weighed: false, habits: [] }, o.every ? o.every(key) : {}, (o.days || {})[key] || {});
    },
    weights: [], e1rm: () => [], lifts: () => [], exName: (id) => ({ bench: 'Bench Press', squat: 'Squat' }[id] || id), habitName: (id) => id,
  }, o.S || {});
}
const goal = (g) => Object.assign({ id: 'g', title: 'G', area: 'body', metric: 'number', ref: null, start: null, target: null, unit: '', value: null, due: null, createdAt: ms('2027-01-01') }, g);
const season = (start, weeks = 4) => ({ id: 's', name: 'Winter', start, weeks, seed: 7 });

module.exports = async (t) => {
  // ---- days ----
  t.equal('a month end rolls over', E.addDays('2026-12-31', 1), '2027-01-01');
  t.equal('a leap February has its 29th', E.addDays('2028-02-28', 1), '2028-02-29');
  t.equal('the short day in March is one day', E.addDays('2027-03-27', 2), '2027-03-29');
  t.equal('the long day in October is one day', E.diffDays('2027-10-30', '2027-11-01'), 2);
  t.equal('a year apart is 365 days', E.diffDays('2026-12-31', '2027-12-31'), 365);
  t.equal('Sunday belongs to the Monday before', E.mondayOf('2027-01-03'), '2026-12-28');
  t.equal('Monday is its own Monday', E.mondayOf('2026-12-28'), '2026-12-28');
  t.equal('31 February is not a day', E.isKey('2027-02-31'), false);

  // ---- the document ----
  t.equal('junk becomes an empty life', JSON.stringify(E.normalize('nope')), JSON.stringify(E.emptyLife()));
  const junk = { vision: 7, season: { start: 'soon' }, past: 'x', goals: [null, 4, { title: 9, area: 'moon', target: '12', due: 'later' }], tasks: [{ title: 'A', date: '2027-13-01', key: 1 }],
    reflections: { bad: {}, '2027-01-02': { mood: 99 } }, reviews: [], habitArea: { h: 'body', x: 'moon' }, extra: 5 };
  const fixed = E.normalize(junk);
  t.check('normalize hands the same document back', fixed === junk);
  t.equal('a season without a real start is no season', fixed.season, null);
  t.equal('junk goals go, half-good ones are completed', fixed.goals.length + fixed.goals[0].area + fixed.goals[0].target + fixed.goals[0].due, '1body12null');
  t.equal('a task keeps its title and loses its broken date', fixed.tasks[0].title + fixed.tasks[0].date + fixed.tasks[0].key, 'Anulltrue');
  t.equal('moods stay inside 1 to 5', JSON.stringify(Object.keys(fixed.reflections)) + fixed.reflections['2027-01-02'].mood, '["2027-01-02"]5');
  t.equal('an unknown area is dropped, a newer field is kept', JSON.stringify(fixed.habitArea) + fixed.extra, '{"h":"body"}5');
  const once = JSON.stringify(fixed);
  t.equal('normalizing twice changes nothing', JSON.stringify(E.normalize(fixed)), once);

  // ---- the season ----
  const L = { season: season('2027-01-04') };
  const before = E.season(L, '2027-01-01'), first = E.season(L, '2027-01-04'), last = E.season(L, '2027-01-31'), over = E.season(L, '2027-02-01');
  t.equal('before it starts it counts down', before.state + before.daysUntil + before.day, 'before30');
  t.equal('the first day is day 1 of week 1', first.state + first.day + first.week + first.left, 'active1127');
  t.equal('the last day is still the climb', last.state + last.day + last.week + last.left + last.end, 'active28402027-01-31');
  t.equal('the day after is over', over.state + over.day + over.left, 'over280');
  t.equal('no season is null', E.season(E.emptyLife(), '2027-01-01'), null);
  t.equal('a season across the clock change keeps 84 days', E.diffDays('2027-02-01', E.season({ season: season('2027-02-01', 12) }, '2027-02-01').end) + 1, 84);

  // ---- moves ----
  const T = '2027-01-20', Y = '2027-01-19';
  const kinds = (S, k) => E.moves(S, k).filter((m) => m.kind !== 'reflect').map((m) => m.kind + (m.done ? '+' : '-')).join(' ');
  t.equal('an empty day asks for nothing', kinds(world(), T), '');
  t.equal('no plan and no rest means no invented workout', kinds(world({ days: { [T]: { proteinTarget: 180 } } }), T), 'protein-');
  t.equal('a planned workout is a move', kinds(world({ days: { [T]: { planned: 'Push Day' } } }), T), 'train-');
  t.equal('a planned day marked as rest becomes rest, done by itself', kinds(world({ days: { [T]: { planned: 'Push Day', rest: true } } }), T), 'rest+');
  t.equal('a rest day still ahead is not done yet', kinds(world({ days: { '2027-01-22': { rest: true } } }), '2027-01-22'), 'rest-');
  const swapped = E.moves(world({ days: { [T]: { planned: 'Pull Day', trained: true, workoutName: 'Push Day' } } }), T)[0];
  t.equal('what was done wins over what was planned', swapped.title + '|' + swapped.sub + '|' + swapped.done, 'Push Day|Done instead of Pull Day|true');
  const pro = E.moves(world({ days: { [T]: { proteinTarget: 180, protein: 118 } } }), T)[0];
  t.equal('protein says what is left', pro.title + '|' + pro.sub, 'Protein 180 g|62 g to go');
  const habits = [{ id: 'a', name: 'Read', area: 'mind', due: true, done: false }, { id: 'b', name: 'Gym', source: 'workout', due: true, done: true },
    { id: 'c', name: 'Protein', source: 'protein', due: true }, { id: 'd', name: 'Call', due: false, done: false, area: 'people' }, { id: 'e', name: 'Walk', due: false, done: true, area: 'body' }];
  t.equal('mirrored and undue habits stay out, an extra one done counts', E.moves(world({ days: { [T]: { habits } } }), T).filter((m) => m.kind === 'habit').map((m) => m.ref).join(), 'a,e');
  t.equal('his own area for a habit wins', E.moves(world({ life: { habitArea: { a: 'work' } }, days: { [T]: { habits } } }), T).find((m) => m.ref === 'a').area, 'work');
  const tasks = [{ id: 'x', title: 'Late', date: Y }, { id: 'y', title: 'Now', date: T, key: true, goalId: 'gw' }, { id: 'z', title: 'Someday' }, { id: 'q', title: 'Did it', doneAt: ms(T) }];
  const tw = world({ life: { tasks, goals: [goal({ id: 'gw', area: 'people' })] } });
  t.equal('today offers its own tasks, late ones and what got done', E.moves(tw, T).filter((m) => m.kind === 'task').map((m) => m.ref).join(), 'x,y,q');
  t.equal('a late task costs today nothing', E.moves(tw, T).find((m) => m.ref === 'x').weight, 0);
  t.equal('a task takes the goal and area it belongs to', E.moves(tw, T).find((m) => m.ref === 'y').goalId + E.moves(tw, T).find((m) => m.ref === 'y').area, 'gwpeople');
  t.equal('closing the day weighs nothing', E.moves(world(), T).map((m) => m.kind + m.weight).join(), 'reflect0');
  const served = E.moves(world({ days: { [T]: { planned: 'Push Day', proteinTarget: 180, habits } }, life: { goals: [goal({ id: 'g1', metric: 'e1rm', ref: 'bench' }), goal({ id: 'g2', metric: 'workouts' }),
    goal({ id: 'g3', metric: 'protein' }), goal({ id: 'g4', metric: 'habit', ref: 'a' })] } }), T);
  t.equal('each move names the goal it serves', served.map((m) => m.goalId).slice(0, 4).join(), 'g2,g3,g4,');

  // ---- the score ----
  const sc = (d, life) => E.score(world({ days: { [T]: d }, life }), T);
  t.equal('nothing due has no score', sc({}).value, null);
  t.equal('a rest day alone is a good day', sc({ rest: true }).value, 1);
  t.near('training alone is half of a training day', sc({ trained: true, proteinTarget: 180 }).value, 0.5, 0.001);
  t.equal('and half is a good day', sc({ trained: true, proteinTarget: 180 }).won, true);
  t.check('doing something extra never lowers a day', sc({ planned: 'Push', proteinTarget: 180, proteinOk: true, habits: [{ id: 'e', done: true, due: false }] }).value >= sc({ planned: 'Push', proteinTarget: 180, proteinOk: true }).value);
  const four = (n) => [0, 1, 2, 3].map((i) => ({ id: 'h' + i, name: 'H' + i, due: true, done: i < n }));
  const past = (d, life) => E.score(world({ days: { [Y]: d }, life }), Y);
  t.equal('the plain count never shows weights', JSON.stringify(past({ trained: true, proteinTarget: 180, logged: true, habits: four(1) }).items), '{"done":2,"total":6}');
  t.equal('a past day without food logged leaves protein out', JSON.stringify(past({ trained: true, proteinTarget: 180, habits: four(1) }).items), '{"done":2,"total":5}');
  t.check('half the protein, logged, is never worse than not logging', past({ trained: true, proteinTarget: 180, logged: true, protein: 90, habits: four(0) }).value >= past({ trained: true, proteinTarget: 180, habits: four(0) }).value);
  t.check('and short of the goal is still short', past({ trained: true, proteinTarget: 180, logged: true, protein: 170, habits: four(4) }).value < 1);
  t.equal('today the protein is still open, not unknown', E.moves(world({ days: { [T]: { trained: true, proteinTarget: 180 } } }), T)[1].weight > 0, true);
  t.equal('a day with nothing written down is 0, rest day or not', [past({ rest: true, proteinTarget: 180, habits: four(0) }).value, past({ planned: 'Push', proteinTarget: 180 }).value, past({ rest: true, proteinTarget: 180 }).value, past({ proteinTarget: 180 }).value].join(), '0,0,0,0');
  t.equal('a rest day is not won before the day has begun', sc({ rest: true, proteinTarget: 180 }).won, false);
  t.equal('a weigh-in is enough to have been there', past({ rest: true, weighed: true, proteinTarget: 180 }).value, 1);

  // ---- a run of days ----
  const good = { trained: true, workoutName: 'Push', proteinTarget: 180, protein: 180, proteinOk: true, logged: true };
  const bad = { planned: 'Push', proteinTarget: 180 };
  const climb = (list, extra = {}) => { const days = {}; list.forEach((d, i) => { days[E.addDays('2027-01-04', i)] = d; }); return world(Object.assign({ days }, extra)); };
  const S1 = climb([good, good, good, { rest: true }, good, bad, bad, good, bad, good], { S: { today: '2027-01-13' } });

  // ---- the year ----
  const Yr = E.year(S1, 2027);
  t.equal('a year has twelve months and all its days', Yr.months.length + '|' + Yr.months.reduce((n, m) => n + m.days.length, 0), '12|365');
  t.equal('a leap year has 366', E.year(S1, 2028).months.reduce((n, m) => n + m.days.length, 0), 366);
  t.equal('days before the first log and after today are unknown', JSON.stringify([Yr.months[0].days[2], Yr.months[0].days[3], Yr.months[0].days[13], Yr.months[1].days[0]]), '[null,1,null,null]');
  t.equal('a day he missed is a low one, not a gap', Yr.months[0].days[8], 0);
  t.equal('good days, days lived, sessions, protein', [Yr.won, Yr.days, Yr.sessions, Yr.protein].join(), '7,10,6,6');
  t.equal('the best month', JSON.stringify(Yr.best), '{"m":0,"won":7}');
  t.equal('today is known only in its own year', Yr.today + '|' + E.year(S1, 2026).today, '2027-01-13|null');
  t.check('asking twice costs nothing', E.year(S1, 2027) === Yr);
  t.equal('each day is read a few times at most', Math.max(...Object.values(S1.calls)) <= 2, true);
  const E0 = E.year(world(), 2027);
  t.equal('an empty year is empty, not zero', [E0.won, E0.days, E0.best, E0.areas.length, E0.months[0].days.every((d) => d === null)].join(), '0,0,,0,true');
  t.equal('goals reached belong to their year', E.year(world({ life: { goals: [goal({ doneAt: ms('2027-01-08') }), goal({ id: 'h', doneAt: ms('2026-05-01') })] } }), 2027).goals.length, 1);

  // ---- a goal as steps ----
  const St = (g, o = {}) => E.steps(world(o), goal(g));
  const lab = (x) => x.steps.map((y) => y.label + (y.done ? '*' : y.now ? '<' : '')).join(' ');
  t.equal('48 sessions are six steps', lab(St({ metric: 'workouts', target: 48 })), '8< 16 24 32 40 48');
  t.equal('money goes in round sums', lab(St({ metric: 'number', target: 500, value: 120, unit: '\u20ac' })), '100 \u20ac* 200 \u20ac< 300 \u20ac 400 \u20ac 500 \u20ac');
  t.equal('and says what the next one takes', St({ metric: 'number', target: 500, value: 120, unit: '\u20ac' }).next, '80 \u20ac to go');
  t.equal('a cut walks down', lab(St({ metric: 'weight', start: 80, target: 75, unit: 'kg' }, { S: { weights: [{ date: '2027-01-10', value: 77.6 }] } })), '79 kg* 78 kg* 77 kg< 76 kg 75 kg');
  t.equal('a lift moves in plates', lab(St({ metric: 'e1rm', ref: 'bench', start: 101.5, target: 110, unit: 'kg' })), '102.5 kg< 105 kg 107.5 kg 110 kg');
  const path = { life: { tasks: [{ id: 'a', title: 'One', goalId: 'g', doneAt: 5 }, { id: 'b', title: 'Two', goalId: 'g' }, { id: 'c', title: 'Three', goalId: 'g' }, { id: 'x', title: 'Not his' }] } };
  t.equal('a goal of tasks uses them, in order', lab(St({ metric: 'tasks', target: null }, path)) + '|' + St({ metric: 'tasks' }, path).next, 'One* Two< Three|Two');
  t.equal('a small target is counted one by one', St({ metric: 'habit', target: 4 }).total, 4);
  t.equal('a plain goal is one step', St({ metric: 'done' }).steps.length, 1);
  t.check('a reached goal has every step behind it', St({ metric: 'workouts', target: 48, doneAt: 9 }).steps.every((x) => x.done) && St({ metric: 'workouts', target: 48, doneAt: 9 }).at === -1);
  let odd = '';
  [[0, 1], [0, 0.3], [5, 5], [0, 7], [0, 47], [0, 365], [0, 12345], [80, 79.8], [0, 1e9], [-3, 4]].forEach(([a, b]) => { ['number', 'weight', 'workouts', 'e1rm'].forEach((m) => {
    const x = St({ metric: m, start: a, target: b, value: a }); if (!x.steps.length || x.steps.length > 8 || x.steps.some((y) => /NaN|undefined/.test(y.label))) odd += m + a + '>' + b + ':' + lab(x) + ' '; }); });
  t.equal('no target makes a silly path', odd, '');

  // ---- areas ----
  const ar = E.areas(S1, '2027-01-04', '2027-01-13');
  t.equal('areas keep their order', ar.map((a) => a.id).join(), 'body,fuel,rest,mind,work,people');
  t.equal('an area nothing asked about has no value', ar[5].value, null);
  t.near('training done out of training planned', ar[0].value, 6 / 9, 0.001);

  // ---- goals ----
  const G = (g, o) => E.goal(world(o), goal(g));
  const w = { S: { weights: [{ date: '2026-12-30', value: 80 }, { date: '2027-01-19', value: 78.3 }] } };
  const cut = G({ metric: 'weight', target: 75 }, w);
  t.equal('bodyweight reads the scale', cut.text + '|' + cut.left, '78.3 of 75 kg|3.3 kg to go');
  t.near('progress from the weight at the start', cut.pct, 0.34, 0.001);
  t.equal('a cut is reached from above', G({ metric: 'weight', start: 80, target: 78.5 }, w).reached, true);
  t.equal('a gain is not reached by being lighter', G({ metric: 'weight', start: 80, target: 82 }, w).pct, 0);
  const lift = { S: { e1rm: () => [{ date: '2026-12-28', value: 100 }, { date: '2027-01-10', value: 104 }, { date: '2027-01-18', value: 97 }] } };
  t.equal('a light session takes nothing back from a lift', G({ metric: 'e1rm', ref: 'bench', target: 110 }, lift).current, 104);
  const gym = { every: (k) => ({ trained: [0, 2, 4].includes((new Date(k + 'T12:00:00Z').getUTCDay() + 6) % 7) }) };
  const g48 = G({ metric: 'workouts', target: 36, due: '2027-03-25' }, gym);
  t.equal('sessions count from the day the goal was set', g48.text + '|' + g48.pace, '9 of 36 sessions|on');
  const fresh = G({ metric: 'workouts', target: 36, createdAt: ms(T) }, gym);
  t.equal('earlier sessions are a line, not a head start', fresh.current + '|' + fresh.recentText + '|' + fresh.pace, '1|Already 6 in the last two weeks|none');
  t.equal('behind says what it takes', G({ metric: 'workouts', target: 36, due: '2027-02-28' }, gym).paceText, '5 a week from here gets there');
  t.equal('a habit counts its own days', G({ metric: 'habit', ref: 'r', target: 10 }, { every: (k) => ({ habits: [{ id: 'r', done: k >= '2027-01-15' }] }) }).text, '6 of 10 days');
  t.equal('tasks tied to a goal move it', E.goal(world({ life: { tasks: [{ id: '1', goalId: 'g', doneAt: 5 }, { id: '2', goalId: 'g' }, { id: '3' }] } }), goal({ metric: 'tasks' })).text, '1 of 2 tasks');
  t.equal('a figure he types in', G({ value: 300, target: 1200, unit: 'EUR' }).text + '|' + G({ value: 300, target: 1200 }).pct, '300 of 1,200 EUR|0.25');
  t.equal('done is done', G({ metric: 'done', doneAt: ms(T) }).pace, 'reached');
  t.equal('a passed date is said plainly', G({ metric: 'number', value: 1, target: 9, due: '2027-01-10' }).paceText, 'The date has passed. Move it or keep going');
  t.check('an arrival date only from two weeks of evidence', g48.eta > '2027-03-01' && fresh.eta === null, g48.eta);
  t.check('no goal metric throws on an empty world', E.METRICS.every((m) => { const r = E.goal({}, { metric: m }); return typeof r.text === 'string' && r.pct === 0; }));
  t.equal('the if-then line reads as one sentence', E.ifThen({ obstacle: 'Late at work.', plan: 'I will train at home for ten minutes.' }), 'If late at work, then I will train at home for ten minutes');

  t.equal('the pronoun and capitals are kept', E.ifThen({ obstacle: 'I am tired', plan: 'TV off at ten' }) + '|' + E.ifThen({ obstacle: 'When work runs late', plan: 'Train at home' }), 'If I am tired, then I will TV off at ten|If work runs late, then I will train at home');
  const kg = (start, now, target, extra) => G(Object.assign({ metric: 'weight', start, target, due: '2027-03-31' }, extra), { S: { weights: [{ date: '2027-01-19', value: now }] } });
  t.equal('a cut that went up is not on pace', kg(80, 81, 75).pace + '|' + kg(80, 81, 75).paceText, 'behind|1 kg up since you set this. 70 days left');
  t.equal('nor a gain that went down', kg(80, 79.2, 84).paceText, '0.8 kg down since you set this. 70 days left');
  t.equal('a day of water is not a direction', kg(80, 80.2, 75).pace + '|' + kg(80, 80.2, 75).paceText, 'none|No change yet. 70 days left');
  t.equal('a weight to keep has no pace', kg(80, 81.2, 80).paceText, '1.2 kg above the weight you chose');
  t.equal('one day left is one day', kg(80, 78, 75, { due: '2027-01-21' }).paceText, 'A little behind. 1 day left');
  t.equal('nothing done yet is not on pace', G({ metric: 'workouts', target: 30, due: '2027-06-30' }).pace, 'behind');
  t.equal('the last days are counted out', G({ metric: 'workouts', target: 12, due: '2027-01-24' }, gym).paceText, '3 more in 4 days gets there');
  t.equal('what cannot fit is said, however close', G({ metric: 'workouts', target: 10, due: T }, gym).paceText, 'More than the days left. Move the date or lower the target');
  t.equal('a goal without a date has no pace', G({ metric: 'workouts', target: 40 }).paceText, '');

  // ---- focus ----
  const ft = [{ date: '2027-01-05', min: 90, goalId: 'g' }, { date: '2027-01-06', min: 45, taskId: 'k' }, { date: '2027-01-07', min: 60 }, { date: '2026-12-28', min: 60, goalId: 'g' }];
  const fw = { life: { focus: ft, tasks: [{ id: 'k', title: 'K', goalId: 'g' }] } };
  const deep = G({ metric: 'focus', target: 40, due: '2027-03-31', createdAt: ms('2027-01-02') }, fw);
  t.equal('focus counts its own hours and its tasks', deep.text + '|' + deep.left, '2.3 of 40 h|37.7 h to go');
  t.equal('and says what a week takes', deep.paceText, '3.7 h a week from here gets there');
  t.equal('all sessions when he wants them all', G({ metric: 'focus', ref: 'all', target: 40 }, fw).current, 3.3);
  t.equal('earlier hours are a line', G({ metric: 'focus', target: 40, createdAt: ms('2027-01-07') }, fw).recentText, 'Already 3.3 h in the last two weeks');
  const f0 = E.normalize({ goals: [{ metric: 'focus', target: 5 }], vision: { areas: { body: 'Strong', moon: 'x', mind: 4 } }, focus: [{ date: 'x', min: 5 }, { date: T, min: '25', goalId: 3 }, 7, { date: T, min: 0 }], focusRun: { startedAt: 5 } });
  t.equal('a focus goal is work, in hours', f0.goals[0].area + f0.goals[0].unit, 'workh');
  t.equal('junk sessions, areas and a half run go', JSON.stringify([f0.vision.areas, f0.focus.map((f) => f.min + f.goalId), f0.focusRun]), '[{"body":"Strong"},["253"],null]');
  t.equal('a paused run is kept', E.normalize({ focusRun: { startedAt: 1000, endAt: 1501000, pausedLeft: 60000 } }).focusRun.min + '', '25');
  t.equal('focus is offered only to a man who uses it', E.suggestGoals(world()).some((g) => g.metric === 'focus') + '|' + E.suggestGoals(world({ life: { focus: ft } })).find((g) => g.metric === 'focus').title, 'false|2 hours of focus a week');

  // ---- suggestions ----
  const sug = E.suggestGoals(world({ every: () => ({ proteinTarget: 180, trained: true, habits: [{ id: 'read', name: 'Read', due: true, done: false, area: 'mind' }] }),
    S: { goalWeight: 75, proteinTarget: 180, weights: [{ date: Y, value: 78 }], lifts: () => ['bench'], e1rm: () => [{ date: Y, value: 100 }] } }));
  t.equal('five goals from his own data', sug.map((g) => g.metric).join(), 'weight,e1rm,workouts,protein,habit');
  t.equal('the lift goes up five percent', sug[1].title + '|' + sug[1].start, 'Bench Press 105 kg|100');
  t.equal('four sessions for twelve weeks', sug[2].target, 48);
  t.equal('protein five days of seven', sug[3].title, 'Protein on 60 of 84 days');
  t.equal('a neglected habit starts small', sug[4].title, 'Read 2 times a week');
  t.equal('without data it only suggests training', E.suggestGoals(world()).map((g) => g.metric).join(), 'workouts');
  t.equal('a goal he has is not suggested again', E.suggestGoals(world({ life: { goals: [goal({ metric: 'workouts', target: 40 })] } })).length, 0);

  // ---- the next step ----
  const day = { planned: 'Push Day', plannedId: 'p1', proteinTarget: 180, protein: 60, habits: [{ id: 'read', name: 'Read', due: true, done: false }] };
  const at = (hour, d = day, life) => { const m = E.nextMove(world({ days: { [T]: d }, life, S: { hour } })); return m && m.kind; };
  t.equal('the evening is for training', at(18), 'train');
  t.equal('noon is for a meal', at(12), 'protein');
  t.equal('no workout at eleven at night', at(23) !== 'train', true);
  t.equal('a key task comes first in the morning', at(9, day, { tasks: [{ id: 'k', title: 'K', date: T, key: true }] }), 'task');
  t.equal('nothing open, nothing asked', at(18, { trained: true }), null);
  const pick = E.nextMove(climb([good, bad, day], { S: { today: '2027-01-06', hour: 18 }, life: { goals: [goal({ metric: 'workouts', target: 20, obstacle: 'tired', plan: 'do two lifts' })] } }));
  t.equal('after a miss: a smaller way in', pick.note + '|' + pick.small + '|' + pick.cta, 'Pick up from here|Or just the first two exercises|Start Push Day');
  t.equal('and the plan he made for it', pick.plan, 'If tired, then I will do two lifts');

  const other = E.nextMove(climb([good, bad, day], { S: { today: '2027-01-06', hour: 18 }, life: { goals: [goal({ metric: 'weight', target: 75, obstacle: 'snacks', plan: 'eat skyr' })] } }));
  t.equal('a plan about food is not read to a workout', other.kind + '|' + other.plan, 'train|');

  // ---- the week ----
  const wk = E.week(S1, '2027-01-04');
  t.equal('the week in one honest sentence', wk.line, '5 of 7 days went well, with 4 workouts and protein on 4 days.');
  t.equal('and one concrete change', wk.suggestion, 'Push on Saturday did not happen. Give it another day, or plan a shorter version.');
  t.equal('any day finds its Monday', E.week(S1, '2027-01-07').monday, '2027-01-04');
  t.equal('an empty week is not a failure', E.week(world(), '2027-01-11').line, 'Nothing is logged for this week.');
  t.equal('a good week is left alone', E.week(world({ every: () => good }), '2027-01-11').suggestion, 'Keep the week as it is. It is working.');

  const thinWeek = (d, o) => E.week(world({ every: (k) => (k >= '2027-01-11' && k <= '2027-01-17' ? d(k) : {}), life: o }), '2027-01-11');
  t.equal('unlogged food is not missed protein', thinWeek((k) => ({ trained: true, workoutName: 'A', proteinTarget: 180, logged: k < '2027-01-13', proteinOk: k < '2027-01-13' })).suggestion, 'Food was logged on 2 of 7 days. Save a meal you eat often, and logging it takes one tap.');
  t.equal('a week without a good day is a quiet one', thinWeek((k) => ({ weighed: true, proteinTarget: 180, planned: 'Push' })).line, 'A quiet week.');
  t.equal('one open task is one task', E.week(world({ every: () => good, life: { tasks: [{ title: 'A', date: '2027-01-12' }] } }), '2027-01-11').suggestion, '1 task is still open. Give it a day, or let it go.');

  // ---- no data at all ----
  let threw = '';
  [undefined, null, {}, { today: 'x', life: 5, day: () => { throw new Error('no'); } }, { today: T, life: { goals: [3], tasks: [null] }, day: () => null }].forEach((S) => {
    ['moves', 'score', 'areas', 'goal', 'steps', 'year', 'suggestGoals', 'nextMove', 'week'].forEach((f) => { try { E[f](S); } catch (e) { threw += f + ': ' + e.message + ' '; } });
  });
  t.equal('nothing throws on an empty or broken snapshot', threw, '');
  const t0 = process.hrtime.bigint();
  E.year(world({ every: () => good, S: { today: '2027-12-31' }, life: { tasks: Array.from({ length: 300 }, (_, i) => ({ title: 'T', date: E.addDays('2027-01-01', i), doneAt: ms(E.addDays('2027-01-01', i)) })) } }), 2027);
  t.check('a whole year is quick', Number(process.hrtime.bigint() - t0) / 1e6 < 200);
};
