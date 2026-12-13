// Made-up training data so the app can be tried out. Deterministic (seeded).
import { todayISO, weekStart } from './model.js';

function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function demoWorkouts(weeks = 16) {
  const rand = rng(42);
  const r25 = (v) => Math.round(v / 2.5) * 2.5;
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const today = todayISO();
  const start = new Date(weekStart(today) + 'T00:00:00Z');
  start.setUTCDate(start.getUTCDate() - 7 * weeks);

  const sets = (n, weight, reps, rpes, type = 'working') =>
    Array.from({ length: n }, (_, i) => ({ type, weight, reps, rpe: Array.isArray(rpes) ? rpes[i] : rpes }));
  const warmups = (top) => [...sets(1, r25(top * 0.5), 5, null, 'warmup'), ...sets(1, r25(top * 0.75), 3, null, 'warmup')];
  const topAndBackoff = (top, wk) => {
    const rpe = Math.min(9.5, 7 + (wk % 4) * 0.5);
    return [
      ...warmups(top),
      ...sets(1, top, 3, rpe, 'top'),
      ...sets(4, r25(top * 0.87), 5, [rpe - 0.5, rpe - 0.5, rpe, rpe].map((x) => Math.max(6, x)), 'backoff'),
    ];
  };

  const days = [
    (wk) => [
      { category: 'Shoulders', exercise: 'OHP', sets: topAndBackoff(r25(55 + wk * 0.9), wk) },
      { category: 'Shoulders', exercise: 'Side Raises', variation: 'Dumbbell', sets: sets(3, 10 + Math.floor(wk / 6) * 2, 12 + Math.floor(rand() * 4), pick([8, 8.5, 9])) },
      { category: 'Back', exercise: 'Pull-up', variation: 'Weighted', sets: sets(4, r25(5 + wk * 0.6), 6, [7, 7.5, 8, 8.5]) },
    ],
    (wk) => [
      { category: 'Legs', exercise: 'Squat', variation: 'High bar', sets: topAndBackoff(r25(110 + wk * 2), wk) },
      { category: 'Legs', exercise: 'Romanian Deadlift', sets: sets(3, r25(90 + wk * 1.5), 8, [7, 7.5, 8]) },
      { category: 'Shoulders', exercise: 'OHP', variation: 'Seated dumbbell', sets: sets(3, 20 + Math.floor(wk / 4) * 2, 10, [7.5, 8, 8.5]) },
    ],
    (wk) => [
      { category: 'Chest', exercise: 'Bench Press', sets: topAndBackoff(r25(85 + wk * 1.2), wk) },
      { category: 'Back', exercise: 'Barbell Row', sets: sets(4, r25(70 + wk * 1.2), 8, [7, 7.5, 8, 8]) },
      { category: 'Shoulders', exercise: 'OHP', variation: 'Pause', sets: sets(3, r25(45 + wk * 0.6), 5, [7, 7.5, 8]) },
      { category: 'Shoulders', exercise: 'Side Raises', variation: 'Cable', sets: sets(3, 7.5, 15, 9) },
    ],
  ];

  const workouts = [];
  for (let wk = 0; wk < weeks; wk++) {
    [0, 2, 4].forEach((offset, i) => {
      const d = new Date(start);
      d.setUTCDate(d.getUTCDate() + wk * 7 + offset);
      const date = d.toISOString().slice(0, 10);
      if (date > today || rand() < 0.06) return;
      workouts.push({
        date,
        bodyweight: i === 0 ? Math.round((80 + wk * 0.1 + (rand() - 0.5)) * 10) / 10 : null,
        bodyweightUnit: 'kg',
        notes: rand() < 0.1 ? pick(['Slept badly', 'Felt strong', 'Short on time']) : '',
        entries: days[i](wk).map((e) => ({ unit: 'kg', ...e })),
      });
    });
  }
  return workouts;
}
