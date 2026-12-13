// Pure domain logic: no DOM, no IndexedDB. Shared by the app and the tests.

export const SET_TYPES = ['working', 'warmup', 'top', 'backoff', 'drop', 'amrap'];
export const SET_TYPE_LABELS = {
  working: 'Working', warmup: 'Warm-up', top: 'Top set',
  backoff: 'Back-off', drop: 'Drop set', amrap: 'AMRAP',
};
export const UNITS = ['kg', 'lb'];
export const LB_TO_KG = 0.45359237;

export function uid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

export const norm = (s) => String(s ?? '').trim().replace(/\s+/g, ' ');
export const key = (s) => norm(s).toLowerCase();

export function toKg(weight, unit) {
  if (weight == null || Number.isNaN(weight)) return null;
  return unit === 'lb' ? weight * LB_TO_KG : weight;
}
export function fromKg(kg, unit) {
  if (kg == null) return null;
  return unit === 'lb' ? kg / LB_TO_KG : kg;
}

/**
 * Estimated one-rep max (Epley). Reps in reserve are added to the reps done:
 * RIR if logged, otherwise 10 - RPE. A single at RPE 10 returns the weight itself.
 */
export function e1rm({ weight, reps, rpe = null, rir = null }) {
  if (!(weight > 0) || !(reps > 0)) return null;
  let reserve = 0;
  if (rir != null && rir >= 0) reserve = rir;
  else if (rpe != null && rpe >= 5 && rpe <= 10) reserve = 10 - rpe;
  const total = reps + reserve;
  if (total <= 1) return weight;
  return weight * (1 + total / 30);
}

export const round = (v, d = 2) => (v == null || Number.isNaN(v) ? null : Math.round(v * 10 ** d) / 10 ** d);

export function weekday(date) {
  return new Date(date + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short' });
}
export function todayISO() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
export function formatDate(date, opts = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) {
  return new Date(date + 'T00:00:00').toLocaleDateString('en-GB', opts);
}
/** Monday of the date's week, as YYYY-MM-DD. */
export function weekStart(date) {
  const d = new Date(date + 'T00:00:00Z');
  const dow = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}

/** "90" -> 90, "1:30" -> 90, "" -> null. Used for rest and duration fields. */
export function parseSeconds(v) {
  const s = norm(v);
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  const parts = s.split(':');
  if (parts.length < 2 || parts.length > 3 || parts.some((p) => !/^\d+(\.\d+)?$/.test(p))) return NaN;
  return parts.reduce((acc, p) => acc * 60 + Number(p), 0);
}
export function formatSeconds(sec) {
  if (sec == null || sec === '') return '';
  sec = Number(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.round(sec % 60);
  const pad = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function parseNum(v) {
  const s = norm(v).replace(',', '.');
  if (!s) return null;
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
}

// ---------------------------------------------------------------------------
// Library lookups

export function makeIndex(lib) {
  const cat = new Map(lib.categories.map((c) => [c.id, c]));
  const ex = new Map(lib.exercises.map((e) => [e.id, e]));
  const vr = new Map(lib.variations.map((v) => [v.id, v]));
  return { cat, ex, vr };
}

export function findCategory(lib, name) {
  return lib.categories.find((c) => key(c.name) === key(name)) || null;
}
export function findExercise(lib, name) {
  return lib.exercises.find((e) => key(e.name) === key(name)) || null;
}
export function findVariation(lib, exerciseId, name) {
  return lib.variations.find((v) => v.exerciseId === exerciseId && key(v.name) === key(name)) || null;
}

// ---------------------------------------------------------------------------
// "Named" workouts: the same shape the editor, CSV import and any future
// importer (e.g. an AI reading notebook photos) produce. Exercises are given by
// name; resolveNamedWorkout turns names into ids, creating what is missing.
//
// {
//   id?, date: 'YYYY-MM-DD', bodyweight?, bodyweightUnit?, notes?,
//   entries: [{ id?, category?, exercise, variation?, unit?, notes?,
//               sets: [{ type?, weight?, reps?, rpe?, rir?, restSec?, tempo?,
//                        durationSec?, distanceM?, notes? }] }]
// }

export function resolveNamedWorkout(named, lib) {
  const created = { categories: [], exercises: [], variations: [] };
  const entries = [];
  for (const ne of named.entries || []) {
    const exName = norm(ne.exercise);
    if (!exName) throw new Error('An exercise is missing its name.');
    let ex = findExercise(lib, exName);
    if (!ex) {
      const catName = norm(ne.category) || 'Uncategorized';
      let cat = findCategory(lib, catName);
      if (!cat) {
        cat = { id: uid(), name: catName, createdAt: Date.now() };
        lib.categories.push(cat);
        created.categories.push(cat);
      }
      ex = { id: uid(), name: exName, categoryId: cat.id, createdAt: Date.now() };
      lib.exercises.push(ex);
      created.exercises.push(ex);
    }
    let variationId = null;
    const vName = norm(ne.variation);
    if (vName) {
      let v = findVariation(lib, ex.id, vName);
      if (!v) {
        v = { id: uid(), name: vName, exerciseId: ex.id, createdAt: Date.now() };
        lib.variations.push(v);
        created.variations.push(v);
      }
      variationId = v.id;
    }
    entries.push({
      id: ne.id || uid(),
      exerciseId: ex.id,
      variationId,
      unit: ne.unit === 'lb' ? 'lb' : 'kg',
      notes: norm(ne.notes),
      sets: (ne.sets || []).map(cleanSet),
    });
  }
  const workout = {
    id: named.id || uid(),
    date: named.date,
    bodyweight: named.bodyweight ?? null,
    bodyweightUnit: named.bodyweightUnit === 'lb' ? 'lb' : 'kg',
    notes: norm(named.notes),
    entries,
    updatedAt: Date.now(),
  };
  return { workout, created };
}

function cleanSet(s) {
  const n = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
  return {
    type: SET_TYPES.includes(s.type) ? s.type : 'working',
    weight: n(s.weight),
    reps: n(s.reps),
    rpe: n(s.rpe),
    rir: n(s.rir),
    restSec: n(s.restSec),
    tempo: norm(s.tempo),
    durationSec: n(s.durationSec),
    distanceM: n(s.distanceM),
    notes: norm(s.notes),
  };
}

export function workoutToNamed(workout, lib) {
  const idx = makeIndex(lib);
  return {
    id: workout.id,
    date: workout.date,
    bodyweight: workout.bodyweight,
    bodyweightUnit: workout.bodyweightUnit,
    notes: workout.notes,
    entries: workout.entries.map((e) => {
      const ex = idx.ex.get(e.exerciseId);
      return {
        id: e.id,
        exercise: ex?.name ?? '',
        category: idx.cat.get(ex?.categoryId)?.name ?? '',
        variation: idx.vr.get(e.variationId)?.name ?? '',
        unit: e.unit,
        notes: e.notes,
        sets: e.sets.map((s) => ({ ...s })),
      };
    }),
  };
}

// ---------------------------------------------------------------------------
// Flat rows: one per set. Used by the CSV export and all analysis.

export const CSV_COLUMNS = [
  'workout_id', 'date', 'weekday', 'bodyweight', 'bodyweight_unit', 'workout_notes',
  'entry_id', 'exercise_order', 'category', 'exercise', 'variation', 'entry_notes',
  'set_no', 'set_type', 'weight', 'unit', 'weight_kg', 'reps', 'rpe', 'rir',
  'rest_sec', 'tempo', 'duration_sec', 'distance_m', 'set_notes',
  'volume_kg', 'e1rm_kg',
];

export function flattenRows(state) {
  const idx = makeIndex(state);
  const rows = [];
  const workouts = [...state.workouts].sort((a, b) => a.date.localeCompare(b.date) || (a.updatedAt ?? 0) - (b.updatedAt ?? 0));
  for (const w of workouts) {
    w.entries.forEach((e, ei) => {
      const ex = idx.ex.get(e.exerciseId);
      const cat = idx.cat.get(ex?.categoryId);
      const vr = idx.vr.get(e.variationId);
      e.sets.forEach((s, si) => {
        const weightKg = toKg(s.weight, e.unit);
        const est = e1rm({ weight: weightKg, reps: s.reps, rpe: s.rpe, rir: s.rir });
        rows.push({
          workoutId: w.id, date: w.date, weekday: weekday(w.date),
          bodyweight: w.bodyweight, bodyweightUnit: w.bodyweight == null ? null : w.bodyweightUnit,
          workoutNotes: w.notes,
          entryId: e.id, exerciseOrder: ei + 1,
          categoryId: cat?.id ?? null, category: cat?.name ?? '',
          exerciseId: e.exerciseId, exercise: ex?.name ?? '',
          variationId: e.variationId, variation: vr?.name ?? '',
          entryNotes: e.notes,
          setNo: si + 1, type: s.type, weight: s.weight, unit: e.unit, weightKg,
          reps: s.reps, rpe: s.rpe, rir: s.rir, restSec: s.restSec, tempo: s.tempo,
          durationSec: s.durationSec, distanceM: s.distanceM, setNotes: s.notes,
          volumeKg: weightKg != null && s.reps != null ? weightKg * s.reps : null,
          e1rmKg: est,
        });
      });
    });
  }
  return rows;
}

export function rowToRecord(r) {
  return [
    r.workoutId, r.date, r.weekday, r.bodyweight, r.bodyweightUnit, r.workoutNotes,
    r.entryId, r.exerciseOrder, r.category, r.exercise, r.variation, r.entryNotes,
    r.setNo, r.type, r.weight, r.unit, round(r.weightKg, 2), r.reps, r.rpe, r.rir,
    r.restSec, r.tempo, r.durationSec, r.distanceM, r.setNotes,
    round(r.volumeKg, 2), round(r.e1rmKg, 1),
  ];
}

/** CSV records (objects keyed by header) -> named workouts. Derived columns are ignored. */
export function recordsToNamedWorkouts(records) {
  const errors = [];
  const workouts = new Map();
  const num = (v, field, line) => {
    const n = parseNum(v);
    if (Number.isNaN(n)) { errors.push(`Line ${line}: "${v}" in ${field} is not a number`); return null; }
    return n;
  };
  records.forEach((rec, i) => {
    const line = i + 2;
    const date = norm(rec.date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { errors.push(`Line ${line}: date "${rec.date}" is not YYYY-MM-DD`); return; }
    const exercise = norm(rec.exercise);
    if (!exercise) { errors.push(`Line ${line}: no exercise`); return; }
    const wKey = norm(rec.workout_id) || `date:${date}`;
    let w = workouts.get(wKey);
    if (!w) {
      w = {
        id: norm(rec.workout_id) || undefined, date,
        bodyweight: num(rec.bodyweight, 'bodyweight', line),
        bodyweightUnit: norm(rec.bodyweight_unit) || 'kg',
        notes: rec.workout_notes ?? '', entries: [], _entries: new Map(),
      };
      workouts.set(wKey, w);
    }
    const eKey = norm(rec.entry_id) || `${norm(rec.exercise_order)}|${key(exercise)}|${key(rec.variation)}`;
    let e = w._entries.get(eKey);
    if (!e) {
      e = {
        id: norm(rec.entry_id) || undefined,
        category: rec.category, exercise, variation: rec.variation,
        unit: norm(rec.unit) === 'lb' ? 'lb' : 'kg',
        notes: rec.entry_notes ?? '', sets: [],
      };
      w._entries.set(eKey, e);
      w.entries.push(e);
    }
    const type = key(rec.set_type) || 'working';
    e.sets.push({
      _no: Number(rec.set_no) || e.sets.length + 1,
      type: SET_TYPES.includes(type) ? type : 'working',
      weight: num(rec.weight, 'weight', line),
      reps: num(rec.reps, 'reps', line),
      rpe: num(rec.rpe, 'rpe', line),
      rir: num(rec.rir, 'rir', line),
      restSec: num(rec.rest_sec, 'rest_sec', line),
      tempo: rec.tempo ?? '',
      durationSec: num(rec.duration_sec, 'duration_sec', line),
      distanceM: num(rec.distance_m, 'distance_m', line),
      notes: rec.set_notes ?? '',
    });
  });
  const result = [...workouts.values()].map((w) => {
    delete w._entries;
    for (const e of w.entries) {
      e.sets.sort((a, b) => a._no - b._no);
      e.sets.forEach((s) => delete s._no);
    }
    return w;
  });
  return { workouts: result, errors };
}

// ---------------------------------------------------------------------------
// Summaries like "1×3 @ 100 kg (RPE 7) · 4×5 @ 90 kg (RPE 7, 7, 8, 8)"

const fmtNum = (v) => (v == null ? '' : String(round(v, 2)));

export function summarizeSets(sets, unit = 'kg') {
  const groups = [];
  for (const s of sets) {
    const g = groups[groups.length - 1];
    if (g && g.weight === s.weight && g.reps === s.reps && g.type === s.type
      && g.durationSec === s.durationSec && g.distanceM === s.distanceM) {
      g.n++; g.rpes.push(s.rpe);
    } else {
      groups.push({ n: 1, weight: s.weight, reps: s.reps, type: s.type, durationSec: s.durationSec, distanceM: s.distanceM, rpes: [s.rpe] });
    }
  }
  return groups.map((g) => {
    let t = '';
    if (g.reps != null) t = `${g.n}×${fmtNum(g.reps)}`;
    else t = `${g.n}×`;
    if (g.weight != null) t += ` @ ${fmtNum(g.weight)} ${unit}`;
    if (g.durationSec != null) t += ` ${formatSeconds(g.durationSec)}`;
    if (g.distanceM != null) t += ` ${fmtNum(g.distanceM)} m`;
    const rpes = g.rpes.filter((r) => r != null);
    if (rpes.length) t += ` (RPE ${[...new Set(rpes)].length === 1 && rpes.length === g.n ? fmtNum(rpes[0]) : rpes.map(fmtNum).join(', ')})`;
    if (g.type !== 'working') t = `${SET_TYPE_LABELS[g.type]}: ${t}`;
    return t;
  }).join(' · ');
}
