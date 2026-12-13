// Aggregations over flat set rows (see flattenRows in model.js). All weights in kg.
import { weekStart } from './model.js';

export const METRICS = {
  e1rm: { label: 'Estimated 1RM', unit: 'weight', zero: false, agg: 'max', field: (r) => r.e1rmKg },
  top: { label: 'Heaviest set', unit: 'weight', zero: false, agg: 'max', field: (r) => r.weightKg },
  volume: { label: 'Volume (weight × reps)', unit: 'weight', zero: true, agg: 'sum', field: (r) => r.volumeKg },
  reps: { label: 'Total reps', unit: 'reps', zero: true, agg: 'sum', field: (r) => r.reps },
  sets: { label: 'Working sets', unit: 'sets', zero: true, agg: 'count', field: () => 1 },
  rpe: { label: 'Average RPE', unit: 'rpe', zero: false, agg: 'avg', field: (r) => r.rpe },
};

export const isWorking = (r) => r.type !== 'warmup';

export function filterRows(rows, { from = null, exerciseId = null, variationId = undefined } = {}) {
  return rows.filter((r) => (!from || r.date >= from)
    && (!exerciseId || r.exerciseId === exerciseId)
    && (variationId === undefined || r.variationId === variationId));
}

/** Per-day aggregate of one metric. Returns [{date, value}] sorted by date. */
export function dailyMetric(rows, metricKey) {
  const m = METRICS[metricKey];
  const byDate = new Map();
  for (const r of rows) {
    if (!isWorking(r)) continue;
    const v = m.field(r);
    if (v == null) continue;
    let acc = byDate.get(r.date);
    if (!acc) byDate.set(r.date, (acc = { sum: 0, n: 0, max: -Infinity }));
    acc.sum += v; acc.n += 1; acc.max = Math.max(acc.max, v);
  }
  return [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, a]) => ({
    date,
    value: m.agg === 'max' ? a.max : m.agg === 'sum' ? a.sum : m.agg === 'count' ? a.n : a.sum / a.n,
  }));
}

/** Best weight lifted for each rep count 1..maxReps, with the date it happened. */
export function repMaxes(rows, maxReps = 12) {
  const best = new Map();
  for (const r of rows) {
    if (!isWorking(r) || r.weightKg == null || !(r.reps >= 1) || r.reps > maxReps) continue;
    const cur = best.get(r.reps);
    if (!cur || r.weightKg > cur.weightKg) best.set(r.reps, { reps: r.reps, weightKg: r.weightKg, rpe: r.rpe, date: r.date, variation: r.variation });
  }
  return [...best.values()].sort((a, b) => a.reps - b.reps);
}

/** Working sets per week per category: { weeks: [YYYY-MM-DD], series: Map(categoryId -> Map(week -> count)) } */
export function weeklySetsByCategory(rows) {
  const weeks = new Set();
  const series = new Map();
  for (const r of rows) {
    if (!isWorking(r)) continue;
    const w = weekStart(r.date);
    weeks.add(w);
    if (!series.has(r.categoryId)) series.set(r.categoryId, new Map());
    const m = series.get(r.categoryId);
    m.set(w, (m.get(w) || 0) + 1);
  }
  // Fill in empty weeks so gaps in training show as gaps.
  const sorted = [...weeks].sort();
  const all = [];
  if (sorted.length) {
    const d = new Date(sorted[0] + 'T00:00:00Z');
    const end = sorted[sorted.length - 1];
    while (d.toISOString().slice(0, 10) <= end) {
      all.push(d.toISOString().slice(0, 10));
      d.setUTCDate(d.getUTCDate() + 7);
    }
  }
  return { weeks: all, series };
}

export function bodyweightSeries(workouts) {
  return workouts
    .filter((w) => w.bodyweight != null)
    .map((w) => ({ date: w.date, value: w.bodyweightUnit === 'lb' ? w.bodyweight * 0.45359237 : w.bodyweight }))
    .sort((a, b) => a.date.localeCompare(b.date));
}
