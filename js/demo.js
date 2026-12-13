// Made-up training data so the app can be explored. Deterministic (seeded).
//
// One year of a 4-day upper/lower program in mesocycles that rotate through
// hypertrophy (4 build weeks + deload), strength (3 + deload) and peaking
// (2 heavy weeks, a test week, a deload). Every set has a prescribed and an
// actual RPE; actual RPE moves with good and bad days, fatigue across sets and
// across the block. Includes a holiday week, a week off sick, bodyweight,
// session RPE, duration, rest times, a timed plank and a farmer carry.
import { todayISO, weekStart, addDays } from './model.js';

function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PLAN = [['Hypertrophy', 5], ['Strength', 4], ['Hypertrophy', 5], ['Strength', 4], ['Peaking', 4]];

export function demoWorkouts({ weeks = 52 } = {}) {
  const rand = rng(2026);
  const r25 = (v) => Math.round(v / 2.5) * 2.5;
  const r2 = (v) => Math.round(v / 2) * 2;
  const half = (v) => Math.round(v * 2) / 2;
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const today = todayISO();
  const start = addDays(weekStart(today), -7 * (weeks - 1));
  const HOLIDAY = 29;
  const SICK = 41;

  // Calendar of blocks: week index -> { name, type, wib (week in block), len, deload, n }
  const cal = [];
  const counts = {};
  for (let i = 0, n = 0; cal.length < weeks; i++, n++) {
    const [type, len] = PLAN[i % PLAN.length];
    counts[type] = (counts[type] || 0) + 1;
    const name = `Block ${n + 1}: ${type}`;
    for (let wib = 1; wib <= len && cal.length < weeks; wib++) cal.push({ name, type, wib, len, deload: wib === len, n });
  }

  // "True" strength over the year: steady gains, a dip after the holiday and the sick week.
  const strength = (base, w, rate = 0.0019) => base * (1 + rate * w - (w > HOLIDAY ? 0.015 : 0) - (w > SICK ? 0.01 : 0) + (w > HOLIDAY + 3 ? 0.012 : 0));
  const weightFor = (e1rm, reps, rpe) => r25(e1rm / (1 + (reps + 10 - rpe) / 30));
  const felt = (target, day, k, n) => Math.min(10, Math.max(5, half(target + day + (k >= n / 2 && rand() < 0.75 ? 0.5 : 0) + (rand() < 0.1 ? 0.5 : 0))));

  const sets = (n, weight, reps, target, day, extra = {}) =>
    Array.from({ length: n }, (_, k) => ({ type: 'working', weight, reps, targetRpe: target, rpe: felt(target, day, k, n), ...extra }));
  const warmups = (top) => [
    { type: 'warmup', weight: r25(top * 0.45), reps: 5 },
    { type: 'warmup', weight: r25(top * 0.65), reps: 3 },
    { type: 'warmup', weight: r25(top * 0.8), reps: 2 },
  ];

  // Main lift prescription by block type and week.
  const mainLift = (e1rm, b, day) => {
    if (b.deload) {
      const w = weightFor(e1rm * 0.9, 5, 6);
      return [...warmups(w).slice(0, 2), ...sets(3, w, 5, 6, day, { restSec: 120 })];
    }
    if (b.type === 'Hypertrophy') {
      const t = [7, 7.5, 8, 8.5][b.wib - 1];
      const w = weightFor(e1rm, 8, t);
      return [...warmups(w).slice(0, 2), ...sets(4, w, 8, t, day, { restSec: 150 })];
    }
    if (b.type === 'Strength') {
      const t = 6 + b.wib;
      const top = weightFor(e1rm, 3, t);
      return [...warmups(top),
        ...sets(1, top, 3, t, day, { type: 'top', restSec: 240 }),
        ...sets(4, weightFor(e1rm, 5, t - 1), 5, t - 1, day, { type: 'backoff', restSec: 180 })];
    }
    // Peaking: heavy doubles, heavy singles, then a test single.
    if (b.wib === 1) {
      const top = weightFor(e1rm, 2, 8);
      return [...warmups(top), ...sets(1, top, 2, 8, day, { type: 'top', restSec: 240 }), ...sets(3, weightFor(e1rm, 3, 7.5), 3, 7.5, day, { type: 'backoff', restSec: 180 })];
    }
    if (b.wib === 2) {
      const top = weightFor(e1rm, 1, 8.5);
      return [...warmups(top), ...sets(1, top, 1, 8.5, day, { type: 'top', restSec: 240 }), ...sets(3, weightFor(e1rm, 2, 8), 2, 8, day, { type: 'backoff', restSec: 180 })];
    }
    const test = r25(e1rm * (0.97 + (rand() - 0.5) * 0.02));
    return [...warmups(test), { type: 'warmup', weight: r25(test * 0.9), reps: 1 },
      { type: 'top', weight: test, reps: 1, targetRpe: 9.5, rpe: Math.min(10, half(9.5 + Math.max(0, day))), restSec: 300, notes: 'Test single' }];
  };
  // Accessories: target RPE 8 (6 in a deload), weight steps up each block.
  const acc = (n, weight, reps, b, day, extra = {}) =>
    sets(b.deload ? Math.max(2, n - 1) : n, weight, reps, b.deload ? 6 : b.type === 'Hypertrophy' ? 8.5 : 8, day, extra);

  const days = [
    { offset: 0, name: 'Upper A', build: (b, w, day) => [
      { category: 'Chest', exercise: 'Bench Press', sets: mainLift(strength(105, w), b, day) },
      { category: 'Shoulders', exercise: 'OHP', variation: 'Seated dumbbell', sets: acc(3, r2(22 + b.n * 0.8), 10, b, day + 0.3) },
      { category: 'Back', exercise: 'Barbell Row', sets: acc(4, r25(72 + b.n * 2), 8, b, day) },
      { category: 'Shoulders', exercise: 'Side Raises', variation: 'Dumbbell', sets: acc(3, r2(10 + b.n * 0.4), 14, b, day + 0.5) },
      { category: 'Arms', exercise: 'Triceps Pushdown', variation: 'Cable', sets: acc(3, r25(30 + b.n * 1.2), 12, b, day + 0.3) },
    ] },
    { offset: 1, name: 'Lower A', build: (b, w, day) => [
      { category: 'Legs', exercise: 'Squat', variation: 'High bar', sets: mainLift(strength(142, w, 0.0022), b, day) },
      { category: 'Legs', exercise: 'Romanian Deadlift', sets: acc(3, r25(100 + b.n * 3), 8, b, day) },
      { category: 'Legs', exercise: 'Leg Press', sets: acc(3, r25(170 + b.n * 7.5), 12, b, day + 0.3) },
      { category: 'Core', exercise: 'Plank', sets: sets(b.deload ? 2 : 3, null, null, 7, day, { durationSec: 45 + Math.min(30, b.n * 3) }).map((s) => ({ ...s, reps: null })) },
    ] },
    { offset: 3, name: 'Upper B', build: (b, w, day) => [
      { category: 'Shoulders', exercise: 'OHP', sets: mainLift(strength(70, w, 0.0017), b, day) },
      { category: 'Chest', exercise: 'Bench Press', variation: 'Close grip', sets: acc(3, r25(strength(105, w) * 0.68), 8, b, day + 0.3) },
      { category: 'Back', exercise: 'Pull-up', variation: 'Weighted', sets: acc(4, r25(5 + b.n * 1.5), 6, b, day + 0.3) },
      { category: 'Shoulders', exercise: 'Side Raises', variation: 'Cable', sets: acc(3, 7.5 + 2.5 * Math.floor(b.n / 4), 15, b, day + 0.5) },
      { category: 'Arms', exercise: 'Biceps Curl', variation: 'Dumbbell', sets: acc(3, r2(14 + b.n * 0.5), 10, b, day + 0.3) },
    ] },
    { offset: 4, name: 'Lower B', build: (b, w, day) => [
      { category: 'Back', exercise: 'Deadlift', sets: mainLift(strength(182, w, 0.002), b, day) },
      { category: 'Legs', exercise: 'Squat', variation: 'Pause', sets: acc(3, r25(strength(142, w, 0.0022) * 0.62), 4, b, day + 0.3, { tempo: '2-2-1-0' }) },
      { category: 'Legs', exercise: 'Walking Lunge', variation: 'Dumbbell', sets: acc(3, r2(16 + b.n), 10, b, day + 0.5) },
      { category: 'Core', exercise: "Farmer's Carry", sets: sets(b.deload ? 2 : 3, r2(28 + b.n), null, 8, day, { distanceM: 40 }).map((s) => ({ ...s, reps: null })) },
    ] },
  ];

  const workouts = [];
  for (let w = 0; w < weeks; w++) {
    if (w === HOLIDAY) continue; // a week on holiday
    const b = cal[w];
    days.forEach((d, i) => {
      if (w === SICK && i > 0) return; // off sick after Monday
      const date = addDays(start, w * 7 + d.offset);
      if (date > today || (rand() < 0.05 && i > 0)) return;
      // Form of the day: mostly normal, sometimes off; fatigue builds over a block; sick week is rough.
      const day = pick([-0.5, 0, 0, 0, 0, 0.5]) + (rand() < 0.07 ? 1 : 0) + (b.deload ? 0 : (b.wib - 1) * 0.12) + (w === SICK ? 1.5 : 0) + (w === HOLIDAY + 1 ? 0.5 : 0);
      const entries = d.build(b, w, day).map((e) => ({ unit: 'kg', ...e }));
      if (rand() < 0.06 && entries.length > 3) entries.pop(); // short on time, skipped the last exercise
      const rated = entries.flatMap((e) => e.sets).filter((s) => s.rpe != null).map((s) => s.rpe);
      const notes = w === SICK ? 'Coming down with a cold' : w === HOLIDAY + 1 && i === 0 ? 'First session back from holiday'
        : day >= 1 ? pick(['Slept badly', 'Rough day, everything felt heavy', 'Stressful week at work'])
          : rand() < 0.05 ? pick(['Felt strong', 'Gym crowded, longer rests', 'Good pump']) : '';
      workouts.push({
        date,
        block: b.name,
        blockWeek: b.wib,
        deload: b.deload,
        bodyweight: i === 0 || i === 2 ? Math.round((79.4 + w * 0.055 + (rand() - 0.5) * 1.1) * 10) / 10 : null,
        bodyweightUnit: 'kg',
        sessionRpe: Math.min(10, half(rated.reduce((a, v) => a + v, 0) / rated.length + 0.5)),
        durationMin: Math.round((b.deload ? 50 : 68) + rand() * 20),
        notes,
        entries,
      });
    });
  }
  return workouts;
}
