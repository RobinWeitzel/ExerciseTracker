// Aggregations over flat set rows (see flattenRows in model.js). All weights in kg.
import { weekStart, toKg } from './model.js';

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
    .map((w) => ({ date: w.date, value: toKg(w.bodyweight, w.bodyweightUnit) }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

// ---------------------------------------------------------------------------
// RPE statistics. "Working" excludes warm-ups; every function also reports n so
// the UI can say how much data a number rests on.

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
export const HARD_SET_RPE = 7;
export const MIN_N = 3;

export const withRpe = (rows) => rows.filter((r) => isWorking(r) && r.rpe != null);

function groupBy(rows, keyFn) {
  const m = new Map();
  for (const r of rows) {
    const k = keyFn(r);
    if (k === undefined) continue;
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  return m;
}

/** Headline numbers for a selection of rows. */
export function rpeSummary(rows) {
  const rated = withRpe(rows);
  const planned = rated.filter((r) => r.targetRpe != null);
  const dev = planned.map((r) => r.rpe - r.targetRpe);
  const resid = rated.filter((r) => r.rpeVsExpected != null).map((r) => r.rpeVsExpected);
  const weeks = new Set(rows.map((r) => weekStart(r.date))).size;
  return {
    n: rated.length,
    avgRpe: mean(rated.map((r) => r.rpe)),
    nPlanned: planned.length,
    avgDeviation: mean(dev),
    onTarget: planned.length ? dev.filter((d) => Math.abs(d) <= 0.5).length / planned.length : null,
    over: planned.length ? dev.filter((d) => d > 0.5).length / planned.length : null,
    under: planned.length ? dev.filter((d) => d < -0.5).length / planned.length : null,
    hardSetsPerWeek: weeks ? rated.filter((r) => r.rpe >= HARD_SET_RPE).length / weeks : null,
    nExpected: resid.length,
    avgVsExpected: mean(resid),
  };
}

/** For each prescribed RPE: what was actually logged. */
export function targetCalibration(rows) {
  const g = groupBy(withRpe(rows).filter((r) => r.targetRpe != null), (r) => r.targetRpe);
  return [...g.entries()].sort(([a], [b]) => a - b).map(([target, rs]) => {
    const dev = rs.map((r) => r.rpe - r.targetRpe);
    return {
      target, n: rs.length, avgRpe: mean(rs.map((r) => r.rpe)), avgDeviation: mean(dev),
      onTarget: dev.filter((d) => Math.abs(d) <= 0.5).length / rs.length,
      over: dev.filter((d) => d > 0.5).length / rs.length,
      under: dev.filter((d) => d < -0.5).length / rs.length,
    };
  });
}

/** Average actual-minus-target per exercise (and variation), most over-shot first. */
export function deviationByExercise(rows) {
  const g = groupBy(withRpe(rows).filter((r) => r.targetRpe != null), (r) => r.exercise + (r.variation ? ` (${r.variation})` : ''));
  return [...g.entries()].map(([name, rs]) => ({ name, n: rs.length, avgDeviation: mean(rs.map((r) => r.rpe - r.targetRpe)) }))
    .sort((a, b) => b.avgDeviation - a.avgDeviation);
}

/** Per-session average of a row value, as [{date, value, n}]. */
export function perSession(rows, valueFn) {
  const g = groupBy(rows, (r) => (valueFn(r) == null ? undefined : r.date));
  return [...g.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([date, rs]) => ({ date, value: mean(rs.map(valueFn)), n: rs.length }));
}

/**
 * Average actual and target RPE by position within a run of straight sets: consecutive
 * working sets of the same type at the same weight (e.g. the four back-off sets of
 * 4×5). Runs of one set (a single top set) are left out, so top sets and back-off
 * sets don't get mixed up.
 */
export function fatigueCurve(rows, maxSet = 8) {
  const positioned = [];
  for (const rs of groupBy(withRpe(rows), (r) => r.entryId).values()) {
    rs.sort((a, b) => a.setNo - b.setNo);
    let run = [];
    const flush = () => { if (run.length >= 2) run.forEach((r, i) => positioned.push({ r, pos: i + 1 })); run = []; };
    for (const r of rs) {
      const prev = run[run.length - 1];
      if (prev && (prev.type !== r.type || prev.weightKg !== r.weightKg || r.setNo !== prev.setNo + 1)) flush();
      run.push(r);
    }
    flush();
  }
  const g = groupBy(positioned, (p) => (p.pos <= maxSet ? p.pos : undefined));
  return [...g.entries()].sort(([a], [b]) => a - b).map(([setNo, ps]) => {
    const rs = ps.map((p) => p.r);
    const t = rs.filter((r) => r.targetRpe != null);
    return { setNo, n: rs.length, avgRpe: mean(rs.map((r) => r.rpe)), avgTarget: mean(t.map((r) => r.targetRpe)), nTarget: t.length };
  });
}

/**
 * RPE drift per exercise in a session: last minus first RPE among the working
 * sets of the same type done at the same weight and reps (the biggest such group,
 * at least 2 sets). The type keeps a top set out of the back-off sets that happen
 * to use the same weight and reps.
 * 4×5 @ 7, 7, 8, 8 has a drift of +1. Returns [{date, value, n}] averaged per session.
 */
export function rpeDrift(rows) {
  const out = [];
  for (const rs of groupBy(withRpe(rows), (r) => r.entryId).values()) {
    const byLoad = groupBy(rs, (r) => (r.weightKg == null ? undefined : `${r.type}|${r.weightKg}|${r.reps}`));
    let best = null;
    for (const g of byLoad.values()) if (g.length >= 2 && (!best || g.length > best.length)) best = g;
    if (!best) continue;
    best.sort((a, b) => a.setNo - b.setNo);
    out.push({ date: best[0].date, drift: best[best.length - 1].rpe - best[0].rpe });
  }
  return perSession(out.map((o) => ({ ...o })), (o) => o.drift);
}

/** Harder or easier than expected, by the exercise's position in the workout. */
export function orderEffect(rows) {
  const g = groupBy(withRpe(rows).filter((r) => r.rpeVsExpected != null), (r) => Math.min(r.exerciseOrder, 4));
  return [...g.entries()].sort(([a], [b]) => a - b)
    .map(([pos, rs]) => ({ pos, label: pos >= 4 ? '4th or later' : ['1st', '2nd', '3rd'][pos - 1], n: rs.length, avg: mean(rs.map((r) => r.rpeVsExpected)) }));
}

/** Weight × reps combinations logged in at least `min` sessions, most frequent first. */
export function loadOptions(rows, min = 2) {
  const g = groupBy(withRpe(rows), (r) => (r.weightKg > 0 && r.reps ? `${round1(r.weightKg)}|${r.reps}` : undefined));
  return [...g.entries()].map(([k, rs]) => {
    const [w, reps] = k.split('|').map(Number);
    return { key: k, weightKg: w, reps, sessions: new Set(rs.map((r) => r.date)).size };
  }).filter((o) => o.sessions >= min).sort((a, b) => b.sessions - a.sessions || b.weightKg - a.weightKg);
}
const round1 = (v) => Math.round(v * 10) / 10;

/** The weight × reps option to show: the current one if it is still offered, else the most common, else none. */
export function chooseLoad(loads, current) {
  return loads.some((l) => l.key === current) ? current : loads[0]?.key ?? null;
}

export function rpeAtLoad(rows, weightKg, reps) {
  return perSession(withRpe(rows).filter((r) => r.reps === reps && r.weightKg != null && round1(r.weightKg) === weightKg), (r) => r.rpe);
}

/** Heaviest weight per session done for exactly `reps` reps at or below `maxRpe`. */
export function weightAtRpe(rows, reps, maxRpe) {
  const g = groupBy(withRpe(rows).filter((r) => r.reps === reps && r.rpe <= maxRpe && r.weightKg > 0), (r) => r.date);
  return [...g.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([date, rs]) => ({ date, value: Math.max(...rs.map((r) => r.weightKg)), n: rs.length }));
}

export const WAVE_METRICS = {
  rpe: { label: 'Average RPE', fn: (rs) => mean(withRpe(rs).map((r) => r.rpe)), n: (rs) => withRpe(rs).length },
  target: { label: 'Average target RPE', fn: (rs) => mean(withRpe(rs).filter((r) => r.targetRpe != null).map((r) => r.targetRpe)), n: (rs) => withRpe(rs).filter((r) => r.targetRpe != null).length },
  deviation: { label: 'RPE vs target', signed: true, fn: (rs) => mean(withRpe(rs).filter((r) => r.targetRpe != null).map((r) => r.rpe - r.targetRpe)), n: (rs) => withRpe(rs).filter((r) => r.targetRpe != null).length },
  expected: { label: 'RPE vs expected', signed: true, fn: (rs) => mean(withRpe(rs).filter((r) => r.rpeVsExpected != null).map((r) => r.rpeVsExpected)), n: (rs) => withRpe(rs).filter((r) => r.rpeVsExpected != null).length },
  hard: { label: 'Hard sets (RPE ≥ 7)', zero: true, fn: (rs) => withRpe(rs).filter((r) => r.rpe >= HARD_SET_RPE).length, n: (rs) => withRpe(rs).length },
  e1rm: { label: 'Best estimated 1RM', weight: true, fn: (rs) => { const v = rs.filter((r) => isWorking(r) && r.e1rmKg != null).map((r) => r.e1rmKg); return v.length ? Math.max(...v) : null; }, n: (rs) => rs.filter((r) => isWorking(r) && r.e1rmKg != null).length },
};

/** Block -> week -> {value, n, deload} for one of WAVE_METRICS. */
export function blockWave(rows, metricKey) {
  const m = WAVE_METRICS[metricKey];
  const out = new Map();
  for (const [blockId, rs] of groupBy(rows, (r) => (r.blockId && r.blockWeek ? r.blockId : undefined))) {
    const weeks = new Map();
    for (const [wk, ws] of groupBy(rs, (r) => r.blockWeek)) {
      const value = m.fn(ws);
      if (value != null) weeks.set(wk, { value, n: m.n(ws), deload: ws.some((r) => r.deload) });
    }
    out.set(blockId, weeks);
  }
  return out;
}

/**
 * One summary row per block. Deload weeks are left out of the per-week averages.
 * Weeks are counted as calendar weeks (Monday to Sunday) for every workout: counting
 * block week numbers for some and calendar weeks for those without one counted the
 * same week twice.
 */
export function blockSummary(rows) {
  const out = new Map();
  for (const [blockId, rs] of groupBy(rows, (r) => r.blockId || undefined)) {
    const train = rs.filter((r) => !r.deload);
    const rated = withRpe(train);
    const planned = rated.filter((r) => r.targetRpe != null);
    const weeks = new Set(train.map((r) => weekStart(r.date))).size;
    const e1 = rs.filter((r) => isWorking(r) && r.e1rmKg != null).map((r) => r.e1rmKg);
    out.set(blockId, {
      sessions: new Set(rs.map((r) => r.workoutId)).size,
      weeks: new Set(rs.map((r) => weekStart(r.date))).size,
      avgRpe: mean(rated.map((r) => r.rpe)),
      avgTarget: mean(planned.map((r) => r.targetRpe)),
      avgDeviation: mean(planned.map((r) => r.rpe - r.targetRpe)),
      avgVsExpected: mean(rated.filter((r) => r.rpeVsExpected != null).map((r) => r.rpeVsExpected)),
      hardPerWeek: weeks ? rated.filter((r) => r.rpe >= HARD_SET_RPE).length / weeks : null,
      bestE1rm: e1.length ? Math.max(...e1) : null,
      nRated: rated.length,
    });
  }
  return out;
}

/** Count of working sets per RPE value (rounded to the nearest 0.5). */
export function rpeDistribution(rows, field = 'rpe') {
  const m = new Map();
  for (const r of rows) {
    if (!isWorking(r) || r[field] == null) continue;
    const k = Math.round(r[field] * 2) / 2;
    m.set(k, (m.get(k) || 0) + 1);
  }
  return m;
}

/** Weekly session load: sum of session RPE × minutes (Foster's sRPE). */
export function weeklySessionLoad(workouts) {
  const m = new Map();
  for (const w of workouts) {
    if (w.sessionRpe == null || w.durationMin == null) continue;
    const wk = weekStart(w.date);
    m.set(wk, (m.get(wk) || 0) + w.sessionRpe * w.durationMin);
  }
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, value]) => ({ date, value }));
}
