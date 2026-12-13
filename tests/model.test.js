import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  e1rm, parseSeconds, formatSeconds, resolveNamedWorkout, flattenRows, rowToRecord, CSV_COLUMNS,
  recordsToNamedWorkouts, summarizeSets, weekStart,
} from '../js/model.js';
import { toCSV, parseCSVObjects } from '../js/csv.js';
import { dailyMetric, repMaxes, weeklySetsByCategory } from '../js/analysis.js';
import { demoWorkouts } from '../js/demo.js';

test('e1rm uses RIR, then RPE, then plain Epley', () => {
  assert.equal(e1rm({ weight: 100, reps: 1, rpe: 10 }), 100);
  assert.equal(e1rm({ weight: 100, reps: 3, rpe: 7 }), 100 * (1 + 6 / 30));
  assert.equal(e1rm({ weight: 100, reps: 3, rpe: 7, rir: 1 }), 100 * (1 + 4 / 30));
  assert.equal(e1rm({ weight: 100, reps: 5 }), 100 * (1 + 5 / 30));
  assert.equal(e1rm({ weight: 0, reps: 5 }), null);
});

test('seconds parsing', () => {
  assert.equal(parseSeconds('90'), 90);
  assert.equal(parseSeconds('1:30'), 90);
  assert.equal(parseSeconds('1:00:05'), 3605);
  assert.equal(parseSeconds(''), null);
  assert.ok(Number.isNaN(parseSeconds('abc')));
  assert.equal(formatSeconds(90), '1:30');
});

test('weekStart is Monday', () => {
  assert.equal(weekStart('2026-12-13'), '2026-12-07'); // Sunday
  assert.equal(weekStart('2026-12-07'), '2026-12-07');
});

function emptyLib() { return { categories: [], exercises: [], variations: [], workouts: [] }; }

test('resolve creates category, exercise and variation once (case-insensitive)', () => {
  const lib = emptyLib();
  const a = resolveNamedWorkout({ date: '2026-12-07', entries: [
    { category: 'Shoulders', exercise: 'OHP', sets: [{ weight: 60, reps: 5 }] },
    { category: 'Shoulders', exercise: 'ohp', variation: 'Seated', sets: [{ weight: 40, reps: 8 }] },
    { exercise: 'OHP ', variation: 'seated', sets: [{ weight: 40, reps: 8 }] },
  ] }, lib);
  assert.equal(lib.categories.length, 1);
  assert.equal(lib.exercises.length, 1);
  assert.equal(lib.variations.length, 1);
  assert.equal(a.workout.entries[0].variationId, null);
  assert.equal(a.workout.entries[1].variationId, a.workout.entries[2].variationId);
});

test('CSV export -> import round-trips every field, including awkward text', () => {
  const lib = emptyLib();
  const { workout } = resolveNamedWorkout({
    date: '2026-12-07', bodyweight: 80.5, bodyweightUnit: 'kg', notes: 'Felt "great", slept 8h\nnew line',
    entries: [{ category: 'Shoulders', exercise: 'OHP', variation: 'Seated, DB', unit: 'lb', notes: 'elbows, in',
      sets: [
        { type: 'top', weight: 135, reps: 3, rpe: 7.5, rir: 2, restSec: 180, tempo: '3-1-1-0', notes: 'easy' },
        { type: 'backoff', weight: 115, reps: 5, rpe: 8 },
      ] },
    { category: 'Conditioning', exercise: 'Row erg', unit: 'kg', sets: [{ durationSec: 600, distanceM: 2500 }] }],
  }, lib);
  lib.workouts.push(workout);
  const rows = flattenRows(lib);
  const csv = toCSV(CSV_COLUMNS, rows.map(rowToRecord));
  const { workouts, errors } = recordsToNamedWorkouts(parseCSVObjects(csv));
  assert.deepEqual(errors, []);
  const lib2 = emptyLib();
  const back = resolveNamedWorkout(workouts[0], lib2).workout;
  assert.equal(back.id, workout.id);
  assert.equal(back.notes, workout.notes);
  assert.equal(back.bodyweight, 80.5);
  assert.deepEqual(back.entries.map((e) => e.sets), workout.entries.map((e) => e.sets));
  assert.equal(back.entries[0].unit, 'lb');
  assert.equal(lib2.variations[0].name, 'Seated, DB');
  // derived kg columns
  assert.equal(rows[0].weightKg.toFixed(2), (135 * 0.45359237).toFixed(2));
});

test('import without ids groups by date and exercise', () => {
  const csv = 'date,category,exercise,variation,set_no,weight,reps,rpe\n2026-12-01,Legs,Squat,,1,100,5,8\n2026-12-01,Legs,Squat,,2,100,5,8.5\n2026-12-03,Legs,Squat,Pause,1,80,3,\n';
  const { workouts, errors } = recordsToNamedWorkouts(parseCSVObjects(csv));
  assert.deepEqual(errors, []);
  assert.equal(workouts.length, 2);
  assert.equal(workouts[0].entries[0].sets.length, 2);
  assert.equal(workouts[1].entries[0].variation, 'Pause');
});

test('import reports bad rows', () => {
  const { errors } = recordsToNamedWorkouts(parseCSVObjects('date,exercise,reps\n12/01/2026,Squat,5\n2026-12-01,,5\n2026-12-01,Squat,five\n'));
  assert.equal(errors.length, 3);
});

test('summary groups identical sets', () => {
  const s = summarizeSets([
    { type: 'working', weight: 100, reps: 3, rpe: 7 },
    { type: 'working', weight: 90, reps: 5, rpe: 7 }, { type: 'working', weight: 90, reps: 5, rpe: 7 },
    { type: 'working', weight: 90, reps: 5, rpe: 8 }, { type: 'working', weight: 90, reps: 5, rpe: 8 },
  ], 'kg');
  assert.equal(s, '1×3 @ 100 kg (RPE 7) · 4×5 @ 90 kg (RPE 7, 7, 8, 8)');
});

test('analysis over demo data', () => {
  const lib = emptyLib();
  for (const n of demoWorkouts()) lib.workouts.push(resolveNamedWorkout(n, lib).workout);
  const rows = flattenRows(lib);
  const ohp = lib.exercises.find((e) => e.name === 'OHP');
  assert.equal(lib.variations.filter((v) => v.exerciseId === ohp.id).length, 2);
  const ohpRows = rows.filter((r) => r.exerciseId === ohp.id);
  const series = dailyMetric(ohpRows, 'e1rm');
  assert.ok(series.length > 20);
  assert.ok(series.every((p, i) => i === 0 || p.date > series[i - 1].date));
  const rm = repMaxes(ohpRows);
  assert.ok(rm.some((r) => r.reps === 3));
  const wk = weeklySetsByCategory(rows);
  assert.ok(wk.weeks.length >= 15);
  // warm-ups never count
  assert.ok(dailyMetric(ohpRows.filter((r) => r.type === 'warmup'), 'sets').length === 0);
});
