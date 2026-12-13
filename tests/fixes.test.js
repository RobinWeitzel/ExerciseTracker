// Regression tests for bugs found in review.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveNamedWorkout, recordsToNamedWorkouts, flattenRows, formatSeconds, isISODate, parseUnit,
  demoRemoval, tagAllAsDemo, tagLegacyDemo,
} from '../js/model.js';
import { parseQuick } from '../js/parser.js';
import { loadOptions, chooseLoad, bodyweightSeries } from '../js/analysis.js';
import { rangeFrom, exclusive } from '../js/ui.js';
import { demoWorkouts } from '../js/demo.js';

const emptyLib = () => ({ categories: [], exercises: [], variations: [], blocks: [], workouts: [] });

test('RPE page: the weight × reps choice resets when the exercise has none (was a crash)', () => {
  const lib = emptyLib();
  const workouts = demoWorkouts().map((n) => resolveNamedWorkout(n, lib).workout);
  const rows = flattenRows({ ...lib, workouts });
  const loadsOf = (name) => loadOptions(rows.filter((r) => r.exercise === name));
  const bench = loadsOf('Bench Press');
  assert.ok(bench.length, 'demo bench press has repeated loads');
  const picked = chooseLoad(bench, null);
  assert.equal(picked, bench[0].key);
  assert.equal(chooseLoad(bench, picked), picked, 'a valid choice is kept');
  // Plank has no repeated weight × reps: the old choice must not survive.
  assert.equal(loadsOf('Plank').length, 0);
  assert.equal(chooseLoad(loadsOf('Plank'), picked), null);
});

test('exclusive: a second call while the first runs is ignored (double save)', async () => {
  let runs = 0;
  let release;
  const save = exclusive(async () => { runs++; await new Promise((r) => { release = r; }); });
  const first = save();
  await save(); // e.g. Ctrl+S repeat or a double tap while the first write is pending
  release();
  await first;
  assert.equal(runs, 1);
  const again = save(); // free again afterwards
  release();
  await again;
  assert.equal(runs, 2);
});

test('exclusive: frees up again after an error', async () => {
  let runs = 0;
  const save = exclusive(async () => { runs++; throw new Error('quota'); });
  await assert.rejects(save());
  await assert.rejects(save());
  assert.equal(runs, 2);
});

test('demo data: removal keeps the user\'s own workouts and whatever they use', () => {
  const lib = emptyLib();
  const demo = demoWorkouts({ weeks: 4 }).map((n) => resolveNamedWorkout(n, lib).workout);
  const state = tagAllAsDemo({ ...lib, workouts: demo });
  // The user logs a workout on top: one demo exercise and one new one.
  const lib2 = { ...state, categories: [...state.categories], exercises: [...state.exercises], variations: [...state.variations], blocks: [...state.blocks] };
  const { workout: mine } = resolveNamedWorkout({ date: '2026-12-10', block: state.blocks[0].name, entries: [
    { exercise: 'Bench Press', sets: [{ weight: 80, reps: 5 }] },
    { category: 'Arms', exercise: 'Curl', sets: [{ weight: 15, reps: 10 }] },
  ] }, lib2);
  Object.assign(state, lib2, { workouts: [...state.workouts, mine] });

  const del = demoRemoval(state);
  assert.equal(del.workouts.length, demo.length);
  assert.ok(!del.workouts.includes(mine.id), 'own workout stays');
  const bench = state.exercises.find((e) => e.name === 'Bench Press');
  assert.ok(!del.exercises.includes(bench.id), 'demo exercise the user logged stays');
  assert.ok(!del.categories.includes(bench.categoryId), 'its category stays');
  assert.ok(!del.blocks.includes(mine.blockId), 'the block the user\'s workout is in stays');
  assert.ok(del.exercises.includes(state.exercises.find((e) => e.name === 'Squat').id), 'unused demo exercise goes');
  assert.ok(!del.exercises.includes(state.exercises.find((e) => e.name === 'Curl').id), 'user exercise stays');
});

test('demo data: removal with only demo data removes everything', () => {
  const lib = emptyLib();
  const workouts = demoWorkouts({ weeks: 4 }).map((n) => resolveNamedWorkout(n, lib).workout);
  const state = tagAllAsDemo({ ...lib, workouts });
  const del = demoRemoval(state);
  for (const s of ['workouts', 'categories', 'exercises', 'variations', 'blocks']) {
    assert.equal(del[s].length, state[s].length, s);
  }
});

test('demo data loaded before tagging: tagged only if nothing was added later', () => {
  const lib = emptyLib();
  const workouts = demoWorkouts({ weeks: 2 }).map((n) => resolveNamedWorkout(n, lib).workout);
  const t = workouts[0].updatedAt;
  workouts.forEach((w) => { w.updatedAt = t; });
  const tagged = tagLegacyDemo({ ...lib, workouts });
  assert.ok(tagged.workouts.every((w) => w.demo) && tagged.exercises.every((e) => e.demo));
  workouts[0].updatedAt = t + 3 * 86400000; // logged or edited days later
  assert.equal(tagLegacyDemo({ ...lib, workouts }), null);
});

test('units: lbs, LB and pounds are pounds; unknown units are reported on import', () => {
  for (const u of ['lb', 'lbs', 'LB', 'Lbs', 'pounds']) assert.equal(parseUnit(u), 'lb', u);
  for (const u of ['kg', 'KG', '', null, undefined]) assert.equal(parseUnit(u), 'kg', String(u));
  const { workouts, errors } = recordsToNamedWorkouts([
    { date: '2026-01-05', exercise: 'Bench', weight: '225', reps: '5', unit: 'lbs', bodyweight: '180', bodyweight_unit: 'LBS' },
  ]);
  assert.deepEqual(errors, []);
  const { workout } = resolveNamedWorkout(workouts[0], emptyLib());
  assert.equal(workout.entries[0].unit, 'lb');
  assert.equal(workout.bodyweightUnit, 'lb');
  assert.ok(Math.abs(bodyweightSeries([workout])[0].value - 81.65) < 0.01);
  const bad = recordsToNamedWorkouts([{ date: '2026-01-05', exercise: 'Bench', unit: 'stone' }]);
  assert.match(bad.errors[0], /stone/);
});

test('dates: impossible dates are rejected on import instead of breaking every page', () => {
  assert.ok(isISODate('2026-02-28'));
  assert.ok(isISODate('2028-02-29'));
  for (const d of ['2026-02-31', '2026-13-01', '2026-00-10', '2026-1-5', '', null]) assert.ok(!isISODate(d), String(d));
  const { errors } = recordsToNamedWorkouts([
    { date: '2026-13-01', exercise: 'Bench' },
    { date: '2026-02-31', exercise: 'Bench' },
  ]);
  assert.equal(errors.length, 2);
  assert.throws(() => resolveNamedWorkout({ date: '2026-13-01', entries: [] }, emptyLib()), /not a valid date/);
});

test('quick entry: words like "constructor" are not set types', () => {
  const r = parseQuick('constructor 3x5');
  assert.match(r.errors[0], /constructor/); // reported, so the app adds nothing
  assert.ok(r.sets.every((s) => s.type === 'working'), 'was a function before the fix');
  assert.equal(parseQuick('w 40 2x5').sets[0].type, 'warmup');
});

test('formatSeconds never shows 60 seconds', () => {
  assert.equal(formatSeconds(59.6), '1:00');
  assert.equal(formatSeconds(119.5), '2:00');
  assert.equal(formatSeconds(3599.7), '1:00:00');
  assert.equal(formatSeconds(90), '1:30');
});

test('time range: local calendar months, clamped to the end of the month', () => {
  assert.equal(rangeFrom('all', '2026-12-13'), null);
  assert.equal(rangeFrom('3', '2026-12-13'), '2026-09-13');
  assert.equal(rangeFrom('3', '2026-05-31'), '2026-02-28');
  assert.equal(rangeFrom('12', '2028-02-29'), '2027-02-28');
  assert.equal(rangeFrom('6', '2026-01-15'), '2025-07-15');
});

test('RPE drift: a top set is not mixed into back-off sets at the same weight and reps', async () => {
  const { rpeDrift } = await import('../js/analysis.js');
  const set = (setNo, type, rpe) => ({ entryId: 'e1', date: '2026-12-07', setNo, type, weightKg: 100, reps: 5, rpe });
  // Top set 100×5 @ 8, then back-offs 100×5 @ 7, 8: the back-offs drift +1.
  const drift = rpeDrift([set(1, 'top', 8), set(2, 'backoff', 7), set(3, 'backoff', 8)]);
  assert.deepEqual(drift.map((d) => d.value), [1]);
});

test('block summary: weeks are calendar weeks, also when some workouts have no block week', async () => {
  const { blockSummary } = await import('../js/analysis.js');
  const row = (workoutId, date, blockWeek) => ({ blockId: 'b', workoutId, date, blockWeek, deload: false, type: 'working', rpe: 8 });
  // Monday and Thursday of the same week; Thursday's workout has no week number.
  const s = blockSummary([row('w1', '2026-12-07', 1), row('w2', '2026-12-10', null)]).get('b');
  assert.equal(s.weeks, 1);
  assert.equal(s.hardPerWeek, 2);
});
