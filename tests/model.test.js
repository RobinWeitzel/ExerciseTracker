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

function emptyLib() { return { categories: [], exercises: [], variations: [], blocks: [], workouts: [] }; }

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
    block: 'Block 2', blockWeek: 3, deload: false, sessionRpe: 8.5, durationMin: 75,
    entries: [{ category: 'Shoulders', exercise: 'OHP', variation: 'Seated, DB', unit: 'lb', notes: 'elbows, in',
      sets: [
        { type: 'top', weight: 135, reps: 3, targetRpe: 8, rpe: 7.5, rir: 2, restSec: 180, tempo: '3-1-1-0', notes: 'easy' },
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
  assert.equal(back.blockWeek, 3);
  assert.equal(back.sessionRpe, 8.5);
  assert.equal(back.durationMin, 75);
  assert.equal(lib2.blocks[0].name, 'Block 2');
  assert.equal(lib2.blocks[0].startDate, '2026-11-23'); // two weeks before the Monday of week 3
  assert.equal(rows[0].rpeVsTarget, -0.5);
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
  assert.equal(lib.variations.filter((v) => v.exerciseId === ohp.id).length, 1); // Seated dumbbell
  const ohpRows = rows.filter((r) => r.exerciseId === ohp.id);
  const series = dailyMetric(ohpRows, 'e1rm');
  assert.ok(series.length > 20);
  assert.ok(series.every((p, i) => i === 0 || p.date > series[i - 1].date));
  const rm = repMaxes(ohpRows);
  assert.ok(rm.some((r) => r.reps === 3));
  const wk = weeklySetsByCategory(rows);
  assert.ok(wk.weeks.length >= 50);
  // warm-ups never count
  assert.ok(dailyMetric(ohpRows.filter((r) => r.type === 'warmup'), 'sets').length === 0);
});

import { blockFor, inferBlockShape, expectedRpe, parseIntList } from '../js/model.js';
import {
  rpeSummary, targetCalibration, fatigueCurve, rpeDrift, blockWave, blockSummary, rpeAtLoad, loadOptions, withRpe,
} from '../js/analysis.js';

test('blocks: date -> block, week and deload', () => {
  const blocks = [
    { id: 'a', name: 'A', startDate: '2026-11-02', weeks: 4, deloadWeeks: [4] },
    { id: 'b', name: 'B', startDate: '2026-11-30', weeks: null, deloadWeeks: [] },
  ];
  assert.equal(blockFor(blocks, '2026-11-01'), null);
  assert.deepEqual(((r) => [r.block.id, r.week, r.deload])(blockFor(blocks, '2026-11-02')), ['a', 1, false]);
  assert.deepEqual(((r) => [r.block.id, r.week, r.deload])(blockFor(blocks, '2026-11-27')), ['a', 4, true]);
  assert.deepEqual(((r) => [r.block.id, r.week])(blockFor(blocks, '2027-01-10')), ['b', 6]);
  assert.equal(blockFor([{ id: 'c', startDate: '2026-01-05', weeks: 2 }], '2026-01-20'), null);
  assert.deepEqual(parseIntList('4, 8'), [4, 8]);
  assert.equal(parseIntList('four'), null);
  const shaped = inferBlockShape({ id: 'x', startDate: '2026-12-01' }, [
    { blockId: 'x', date: '2026-12-09', blockWeek: 2 }, { blockId: 'x', date: '2026-12-23', blockWeek: 4, deload: true },
  ]);
  assert.deepEqual([shaped.startDate, shaped.weeks, shaped.deloadWeeks], ['2026-11-30', 4, [4]]);
});

test('expected RPE inverts the e1RM estimate', () => {
  // 100 kg e1RM, 90 kg: Epley says 3.33 reps possible; 3 reps -> RIR 0.33 -> RPE 9.67
  assert.equal(expectedRpe(100, 90, 3).toFixed(2), '9.67');
  assert.equal(expectedRpe(100, 40, 3), null); // far too light to say
  assert.equal(expectedRpe(null, 90, 3), null);
});

function demoRows() {
  const lib = emptyLib();
  for (const n of demoWorkouts()) lib.workouts.push(resolveNamedWorkout(n, lib).workout);
  return { lib, rows: flattenRows(lib) };
}

test('RPE analysis over demo data', () => {
  const { lib, rows } = demoRows();
  assert.equal(lib.blocks.length, 12);
  assert.equal(lib.workouts.length > 180, true);
  const sum = rpeSummary(rows);
  assert.ok(sum.n > 2500 && sum.nPlanned === sum.n);
  assert.ok(sum.avgDeviation > 0 && sum.avgDeviation < 1, `deviation ${sum.avgDeviation}`);
  assert.ok(sum.nExpected > 100);
  const calib = targetCalibration(rows);
  assert.ok([6, 7, 8, 8.5, 9, 9.5].every((t) => calib.some((c) => c.target === t)));
  assert.ok(Math.abs(sum.avgVsExpected) < 0.5, `expected-RPE bias ${sum.avgVsExpected}`);
  const curve = fatigueCurve(rows);
  assert.equal(curve[0].setNo, 1);
  assert.ok(curve[3].avgRpe > curve[1].avgRpe, 'later sets feel harder');
  assert.ok(rpeDrift(rows).length > 20);
  const wave = blockWave(rows, 'target');
  const first = wave.get(lib.blocks.find((b) => b.name === 'Block 1: Hypertrophy').id);
  assert.deepEqual([...first.keys()].sort(), [1, 2, 3, 4, 5]);
  assert.ok(first.get(5).deload && !first.get(4).deload);
  assert.ok(first.get(4).value > first.get(1).value, 'targets ramp up over the block');
  const strength = inferBlockShape(lib.blocks.find((b) => b.name === 'Block 2: Strength'), lib.workouts);
  assert.deepEqual([strength.weeks, strength.deloadWeeks], [4, [4]]);
  const summary = blockSummary(rows);
  assert.equal(summary.size, 12);
  const ohp = rows.filter((r) => r.exercise === 'OHP' && !r.variation);
  const opts = loadOptions(ohp);
  assert.ok(opts.length > 0);
  assert.ok(rpeAtLoad(ohp, opts[0].weightKg, opts[0].reps).length >= 2);
  assert.ok(withRpe(rows).every((r) => r.type !== 'warmup'));
  // working set numbers skip warm-ups
  assert.ok(rows.filter((r) => r.type === 'warmup').every((r) => r.workingSetNo == null));
});
