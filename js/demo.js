// Made-up training data so the app can be tried out. Deterministic (seeded).
// Four 4-week mesocycles (3 build weeks with RPE 7 -> 8 -> 9, then a deload),
// prescribed RPEs, actual RPEs with good and bad days and fatigue across sets.
import { todayISO, weekStart, addDays } from './model.js';

function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function demoWorkouts(weeks = 16, blockLength = 4) {
  const rand = rng(42);
  const r25 = (v) => Math.round(v / 2.5) * 2.5;
  const half = (v) => Math.round(v * 2) / 2;
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const today = todayISO();
  const start = addDays(weekStart(today), -7 * weeks);

  // Weight for `reps` reps at `rpe`, given an estimated 1RM (inverse Epley with RIR).
  const weightFor = (e1rm, reps, rpe) => r25(e1rm / (1 + (reps + 10 - rpe) / 30));
  // Actual RPE: prescription + the day's form + fatigue over the sets.
  const felt = (target, day, k, n) => Math.min(10, Math.max(5, half(target + day + (k >= n / 2 ? 0.5 : 0) * (rand() < 0.7 ? 1 : 0))));

  const sets = (n, weight, reps, target, day, type = 'working') =>
    Array.from({ length: n }, (_, k) => ({ type, weight, reps, targetRpe: target, rpe: felt(target, day, k, n) }));
  const warmups = (top) => [
    { type: 'warmup', weight: r25(top * 0.5), reps: 5 },
    { type: 'warmup', weight: r25(top * 0.75), reps: 3 },
  ];
  // Main lift: top set of 3, then 4 back-off sets of 5 one RPE lower. Deload: 3×5 @ 6.
  const mainLift = (e1rm, wib, deload, day) => {
    if (deload) {
      const w = weightFor(e1rm * 0.9, 5, 6);
      return [...warmups(w), ...sets(3, w, 5, 6, day)];
    }
    const t = 6 + wib; // weeks 1-3: RPE 7, 8, 9
    const top = weightFor(e1rm, 3, t);
    return [
      ...warmups(top),
      ...sets(1, top, 3, t, day, 'top'),
      ...sets(4, weightFor(e1rm, 5, t - 1), 5, t - 1, day, 'backoff'),
    ];
  };
  const accessory = (n, weight, reps, deload, day) => sets(deload ? Math.max(2, n - 1) : n, weight, reps, deload ? 6 : 8, day);

  const days = [
    ({ b, wib, deload, day }) => [
      { category: 'Shoulders', exercise: 'OHP', sets: mainLift(72 * (1 + 0.03 * b), wib, deload, day) },
      { category: 'Shoulders', exercise: 'Side Raises', variation: 'Dumbbell', sets: accessory(3, 10 + 2 * Math.floor(b / 2), 12, deload, day) },
      { category: 'Back', exercise: 'Pull-up', variation: 'Weighted', sets: accessory(4, r25(5 + b * 2.5), 6, deload, day + 0.5) },
    ],
    ({ b, wib, deload, day }) => [
      { category: 'Legs', exercise: 'Squat', variation: 'High bar', sets: mainLift(140 * (1 + 0.035 * b), wib, deload, day) },
      { category: 'Legs', exercise: 'Romanian Deadlift', sets: accessory(3, r25(95 + b * 5), 8, deload, day) },
      { category: 'Shoulders', exercise: 'OHP', variation: 'Seated dumbbell', sets: accessory(3, 20 + 2 * b, 10, deload, day + 0.5) },
    ],
    ({ b, wib, deload, day }) => [
      { category: 'Chest', exercise: 'Bench Press', sets: mainLift(105 * (1 + 0.025 * b), wib, deload, day) },
      { category: 'Back', exercise: 'Barbell Row', sets: accessory(4, r25(75 + b * 2.5), 8, deload, day) },
      { category: 'Shoulders', exercise: 'OHP', variation: 'Pause', sets: deload ? sets(2, r25(45 + b * 2.5), 5, 6, day) : sets(3, r25(50 + b * 2.5), 5, 7.5, day + 0.5) },
      { category: 'Shoulders', exercise: 'Side Raises', variation: 'Cable', sets: accessory(3, 7.5, 15, deload, day + 0.5) },
    ],
  ];

  const workouts = [];
  for (let wk = 0; wk < weeks; wk++) {
    const b = Math.floor(wk / blockLength);
    const wib = (wk % blockLength) + 1;
    const deload = wib === blockLength;
    [0, 2, 4].forEach((offset, i) => {
      const date = addDays(start, wk * 7 + offset);
      if (date > today || rand() < 0.05) return;
      // The day's form: mostly normal, sometimes a bad or a great day. Fatigue builds over a block.
      const day = pick([-0.5, 0, 0, 0, 0, 0.5]) + (rand() < 0.08 ? 1 : 0) + (deload ? 0 : (wib - 1) * 0.15);
      const entries = days[i]({ b, wib, deload, day }).map((e) => ({ unit: 'kg', ...e }));
      const rated = entries.flatMap((e) => e.sets).filter((s) => s.rpe != null).map((s) => s.rpe);
      workouts.push({
        date,
        block: `Block ${b + 1}`,
        blockWeek: wib,
        deload,
        bodyweight: i === 0 ? Math.round((80 + wk * 0.1 + (rand() - 0.5)) * 10) / 10 : null,
        bodyweightUnit: 'kg',
        sessionRpe: half(rated.reduce((a, v) => a + v, 0) / rated.length + 0.5),
        durationMin: Math.round(55 + rand() * 25 - (deload ? 15 : 0)),
        notes: day >= 1 ? 'Rough day' : rand() < 0.08 ? pick(['Felt strong', 'Short on time']) : '',
        entries,
      });
    });
  }
  return workouts;
}
