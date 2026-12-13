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

/** "lb", "lbs", "LB", "pounds" -> 'lb'; anything else -> 'kg'. */
export function parseUnit(v) {
  return LB_WORDS.includes(key(v)) ? 'lb' : 'kg';
}
const LB_WORDS = ['lb', 'lbs', 'pound', 'pounds'];
const KG_WORDS = ['kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms'];
/** True for a blank unit or one parseUnit recognises (used to reject typos on import). */
export const isKnownUnit = (v) => !norm(v) || LB_WORDS.includes(key(v)) || KG_WORDS.includes(key(v));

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
  sec = Math.round(Number(sec)); // round first: 59.6 is 1:00, not 0:60
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function parseNum(v) {
  const s = norm(v).replace(',', '.');
  if (!s) return null;
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
}

/** A real calendar date as YYYY-MM-DD: "2026-02-31" and "2026-13-01" are not. */
export function isISODate(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

export const DAY_MS = 86400000;
export function addDays(date, n) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY_MS);
export function parseBool(v) {
  return ['true', '1', 'yes', 'y', 'x'].includes(key(v));
}
/** "4" -> [4], "4, 8" -> [4, 8], "" -> []; NaN entries make the result null. */
export function parseIntList(v) {
  const parts = norm(v).split(/[\s,;]+/).filter(Boolean);
  const nums = parts.map(Number);
  return nums.every((n) => Number.isInteger(n) && n > 0) ? [...new Set(nums)].sort((a, b) => a - b) : null;
}

// ---------------------------------------------------------------------------
// Library lookups

export function makeIndex(lib) {
  const cat = new Map(lib.categories.map((c) => [c.id, c]));
  const ex = new Map(lib.exercises.map((e) => [e.id, e]));
  const vr = new Map(lib.variations.map((v) => [v.id, v]));
  const bl = new Map((lib.blocks || []).map((b) => [b.id, b]));
  return { cat, ex, vr, bl };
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
export function findBlock(lib, name) {
  return (lib.blocks || []).find((b) => key(b.name) === key(name)) || null;
}

// ---------------------------------------------------------------------------
// Training blocks (mesocycles): { id, name, startDate, weeks|null, deloadWeeks: [int], notes }
// A workout stores blockId, blockWeek and deload explicitly. They are filled in
// from the date when logging and can be changed by hand.

export function blockEnd(b) {
  return b.weeks ? addDays(b.startDate, b.weeks * 7 - 1) : null;
}

/** The block a date falls in: the latest one that started on or before it, unless that one has ended. */
export function blockFor(blocks, date) {
  let found = null;
  for (const b of blocks || []) {
    if (b.startDate <= date && (!found || b.startDate > found.startDate)) found = b;
  }
  if (!found) return null;
  const week = Math.floor(daysBetween(found.startDate, date) / 7) + 1;
  if (found.weeks && week > found.weeks) return null;
  return { block: found, week, deload: (found.deloadWeeks || []).includes(week) };
}

/** Guess a block's start, length and deload weeks from imported workouts that carry it. */
export function inferBlockShape(block, workouts) {
  const mine = workouts.filter((w) => w.blockId === block.id);
  if (!mine.length) return block;
  const starts = mine.map((w) => addDays(weekStart(w.date), -7 * ((w.blockWeek || 1) - 1)));
  const weeks = Math.max(...mine.map((w) => w.blockWeek || 1));
  const deloadWeeks = [...new Set(mine.filter((w) => w.deload && w.blockWeek).map((w) => w.blockWeek))].sort((a, b) => a - b);
  return { ...block, startDate: starts.sort()[0], weeks, deloadWeeks };
}

// ---------------------------------------------------------------------------
// "Named" workouts: the same shape the editor, CSV import and any future
// importer (e.g. an AI reading notebook photos) produce. Exercises and blocks are
// given by name; resolveNamedWorkout turns names into ids, creating what is missing.
//
// {
//   id?, date: 'YYYY-MM-DD', bodyweight?, bodyweightUnit?, notes?,
//   block?, blockId?, blockWeek?, deload?, sessionRpe?, durationMin?,
//   entries: [{ id?, category?, exercise, variation?, unit?, notes?,
//               sets: [{ type?, weight?, reps?, targetRpe?, rpe?, rir?, restSec?, tempo?,
//                        durationSec?, distanceM?, notes? }] }]
// }

export function resolveNamedWorkout(named, lib) {
  if (!isISODate(named.date)) throw new Error(`"${named.date}" is not a valid date (YYYY-MM-DD).`);
  lib.blocks = lib.blocks || [];
  const created = { categories: [], exercises: [], variations: [], blocks: [] };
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
      unit: parseUnit(ne.unit),
      notes: norm(ne.notes),
      sets: (ne.sets || []).map(cleanSet),
    });
  }

  let blockId = null;
  if (named.blockId && lib.blocks.some((b) => b.id === named.blockId)) blockId = named.blockId;
  else if (norm(named.block)) {
    let b = findBlock(lib, named.block);
    if (!b) {
      const wk = named.blockWeek || 1;
      b = { id: uid(), name: norm(named.block), startDate: addDays(weekStart(named.date), -7 * (wk - 1)), weeks: null, deloadWeeks: [], notes: '', createdAt: Date.now() };
      lib.blocks.push(b);
      created.blocks.push(b);
    }
    blockId = b.id;
  }
  const num = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
  const workout = {
    id: named.id || uid(),
    date: named.date,
    blockId,
    blockWeek: blockId ? num(named.blockWeek) : null,
    deload: blockId ? !!named.deload : false,
    bodyweight: num(named.bodyweight),
    bodyweightUnit: parseUnit(named.bodyweightUnit),
    sessionRpe: num(named.sessionRpe),
    durationMin: num(named.durationMin),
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
    targetRpe: n(s.targetRpe),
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
    blockId: workout.blockId ?? null,
    block: idx.bl.get(workout.blockId)?.name ?? '',
    blockWeek: workout.blockWeek ?? null,
    deload: !!workout.deload,
    bodyweight: workout.bodyweight,
    bodyweightUnit: workout.bodyweightUnit,
    sessionRpe: workout.sessionRpe ?? null,
    durationMin: workout.durationMin ?? null,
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
// Expected RPE: how hard a set "should" have felt, given the lifter's recent
// form on that exercise and variation. Reference = the best session e1RM in the
// 6 weeks before the day, leaving out deload weeks (at least 2 earlier sessions).
// Inverting Epley gives the reps possible at that weight; the difference to the
// reps done is the expected RIR, and 10 - RIR the expected RPE. (The best rather
// than the average session is used because the average lags behind while the
// lifter gets stronger and is dragged down by deloads, which made every set look easy.)

export const EXPECTED_WINDOW_DAYS = 42;

export function expectedRpe(refE1rm, weight, reps) {
  if (!(refE1rm > 0) || !(weight > 0) || !(reps >= 1) || reps > 12) return null;
  const possible = 30 * (refE1rm / weight - 1);
  const exp = 10 - (Math.max(possible, 1) - reps);
  return exp < 4 || exp > 12 ? null : exp;
}

function addExpected(rows) {
  const groups = new Map();
  for (const r of rows) {
    const k = r.exerciseId + '|' + (r.variationId ?? '');
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  for (const list of groups.values()) {
    const best = new Map();
    for (const r of list) {
      if (r.type === 'warmup' || r.e1rmKg == null) continue;
      const cur = best.get(r.date);
      best.set(r.date, { value: Math.max(cur?.value ?? 0, r.e1rmKg), deload: r.deload });
    }
    const sessions = [...best.entries()].sort(([a], [b]) => a.localeCompare(b));
    const cache = new Map();
    for (const r of list) {
      if (r.type === 'warmup') continue;
      if (!cache.has(r.date)) {
        const from = addDays(r.date, -EXPECTED_WINDOW_DAYS);
        const prior = sessions.filter(([d]) => d < r.date && d >= from).map(([, v]) => v);
        const train = prior.filter((p) => !p.deload).map((p) => p.value);
        cache.set(r.date, prior.length >= 2 && train.length ? Math.max(...train) : null);
      }
      r.expectedRpe = expectedRpe(cache.get(r.date), r.weightKg, r.reps);
      r.rpeVsExpected = r.expectedRpe != null && r.rpe != null ? r.rpe - r.expectedRpe : null;
    }
  }
}

// ---------------------------------------------------------------------------
// Flat rows: one per set. Used by the CSV export and all analysis.

export const CSV_COLUMNS = [
  'workout_id', 'date', 'weekday', 'block', 'block_week', 'deload',
  'bodyweight', 'bodyweight_unit', 'session_rpe', 'duration_min', 'workout_notes',
  'entry_id', 'exercise_order', 'category', 'exercise', 'variation', 'entry_notes',
  'set_no', 'working_set_no', 'set_type', 'weight', 'unit', 'weight_kg', 'reps',
  'target_rpe', 'rpe', 'rir', 'rest_sec', 'tempo', 'duration_sec', 'distance_m', 'set_notes',
  'volume_kg', 'e1rm_kg', 'rpe_vs_target', 'expected_rpe', 'rpe_vs_expected',
];

export function flattenRows(state) {
  const idx = makeIndex(state);
  const rows = [];
  const workouts = [...state.workouts].sort((a, b) => a.date.localeCompare(b.date) || (a.updatedAt ?? 0) - (b.updatedAt ?? 0));
  for (const w of workouts) {
    const block = idx.bl.get(w.blockId);
    const wd = weekday(w.date); // toLocaleDateString is slow: once per workout, not per set
    w.entries.forEach((e, ei) => {
      const ex = idx.ex.get(e.exerciseId);
      const cat = idx.cat.get(ex?.categoryId);
      const vr = idx.vr.get(e.variationId);
      let working = 0;
      e.sets.forEach((s, si) => {
        const weightKg = toKg(s.weight, e.unit);
        const est = e1rm({ weight: weightKg, reps: s.reps, rpe: s.rpe, rir: s.rir });
        const targetRpe = s.targetRpe ?? null;
        rows.push({
          workoutId: w.id, date: w.date, weekday: wd,
          blockId: block ? block.id : null, block: block?.name ?? '',
          blockWeek: block ? w.blockWeek ?? null : null, deload: !!(block && w.deload),
          bodyweight: w.bodyweight, bodyweightUnit: w.bodyweight == null ? null : w.bodyweightUnit,
          sessionRpe: w.sessionRpe ?? null, durationMin: w.durationMin ?? null,
          workoutNotes: w.notes,
          entryId: e.id, exerciseOrder: ei + 1,
          categoryId: cat?.id ?? null, category: cat?.name ?? '',
          exerciseId: e.exerciseId, exercise: ex?.name ?? '',
          variationId: e.variationId, variation: vr?.name ?? '',
          entryNotes: e.notes,
          setNo: si + 1, workingSetNo: s.type === 'warmup' ? null : ++working,
          type: s.type, weight: s.weight, unit: e.unit, weightKg,
          reps: s.reps, targetRpe, rpe: s.rpe, rir: s.rir, restSec: s.restSec, tempo: s.tempo,
          durationSec: s.durationSec, distanceM: s.distanceM, setNotes: s.notes,
          volumeKg: weightKg != null && s.reps != null ? weightKg * s.reps : null,
          e1rmKg: est,
          rpeVsTarget: targetRpe != null && s.rpe != null ? s.rpe - targetRpe : null,
          expectedRpe: null, rpeVsExpected: null,
        });
      });
    });
  }
  addExpected(rows);
  return rows;
}

export function rowToRecord(r) {
  return [
    r.workoutId, r.date, r.weekday, r.block, r.blockWeek, r.deload ? 'true' : 'false',
    r.bodyweight, r.bodyweightUnit, r.sessionRpe, r.durationMin, r.workoutNotes,
    r.entryId, r.exerciseOrder, r.category, r.exercise, r.variation, r.entryNotes,
    r.setNo, r.workingSetNo, r.type, r.weight, r.unit, round(r.weightKg, 2), r.reps,
    r.targetRpe, r.rpe, r.rir, r.restSec, r.tempo, r.durationSec, r.distanceM, r.setNotes,
    round(r.volumeKg, 2), round(r.e1rmKg, 1), round(r.rpeVsTarget, 2), round(r.expectedRpe, 1), round(r.rpeVsExpected, 1),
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
    if (!isISODate(date)) { errors.push(`Line ${line}: date "${rec.date}" is not a valid YYYY-MM-DD date`); return; }
    const exercise = norm(rec.exercise);
    if (!exercise) { errors.push(`Line ${line}: no exercise`); return; }
    for (const col of ['unit', 'bodyweight_unit']) {
      if (!isKnownUnit(rec[col])) errors.push(`Line ${line}: unit "${rec[col]}" in ${col} is not kg or lb`);
    }
    const wKey = norm(rec.workout_id) || `date:${date}`;
    let w = workouts.get(wKey);
    if (!w) {
      w = {
        id: norm(rec.workout_id) || undefined, date,
        block: norm(rec.block), blockWeek: num(rec.block_week, 'block_week', line), deload: parseBool(rec.deload),
        bodyweight: num(rec.bodyweight, 'bodyweight', line),
        bodyweightUnit: parseUnit(rec.bodyweight_unit),
        sessionRpe: num(rec.session_rpe, 'session_rpe', line),
        durationMin: num(rec.duration_min, 'duration_min', line),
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
        unit: parseUnit(rec.unit),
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
      targetRpe: num(rec.target_rpe, 'target_rpe', line),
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
// Summaries like "1×3 @ 100 kg (RPE 7) · 4×5 @ 90 kg (RPE 7, 7, 8, 8 · target 8)"

const fmtNum = (v) => (v == null ? '' : String(round(v, 2)));

export function summarizeSets(sets, unit = 'kg') {
  const groups = [];
  for (const s of sets) {
    const g = groups[groups.length - 1];
    if (g && g.weight === s.weight && g.reps === s.reps && g.type === s.type
      && g.durationSec === s.durationSec && g.distanceM === s.distanceM) {
      g.n++; g.rpes.push(s.rpe); g.targets.push(s.targetRpe ?? null);
    } else {
      groups.push({ n: 1, weight: s.weight, reps: s.reps, type: s.type, durationSec: s.durationSec, distanceM: s.distanceM, rpes: [s.rpe], targets: [s.targetRpe ?? null] });
    }
  }
  const list = (vals, n) => (new Set(vals).size === 1 && vals.length === n ? fmtNum(vals[0]) : vals.map(fmtNum).join(', '));
  return groups.map((g) => {
    let t = g.reps != null ? `${g.n}×${fmtNum(g.reps)}` : `${g.n}×`;
    if (g.weight != null) t += ` @ ${fmtNum(g.weight)} ${unit}`;
    if (g.durationSec != null) t += ` ${formatSeconds(g.durationSec)}`;
    if (g.distanceM != null) t += ` ${fmtNum(g.distanceM)} m`;
    const rpes = g.rpes.filter((r) => r != null);
    const targets = g.targets.filter((r) => r != null);
    const parts = [];
    if (rpes.length) parts.push(`RPE ${list(rpes, g.n)}`);
    if (targets.length) parts.push(`target ${list(targets, g.n)}`);
    if (parts.length) t += ` (${parts.join(' · ')})`;
    if (g.type !== 'working') t = `${SET_TYPE_LABELS[g.type]}: ${t}`;
    return t;
  }).join(' · ');
}

// ---------------------------------------------------------------------------
// Demo data. Demo workouts and the library items made for them carry demo: true,
// so they can be removed without touching anything the user logged or created.

const LIBRARY = ['categories', 'exercises', 'variations', 'blocks'];

/** Ids to delete for "Remove demo data": demo workouts, and demo library items nothing left uses. */
export function demoRemoval(state) {
  const kept = state.workouts.filter((w) => !w.demo);
  const usedEx = new Set();
  const usedVr = new Set();
  const usedBl = new Set();
  for (const w of kept) {
    if (w.blockId) usedBl.add(w.blockId);
    for (const e of w.entries) { usedEx.add(e.exerciseId); if (e.variationId) usedVr.add(e.variationId); }
  }
  const exercises = new Set(state.exercises.filter((e) => e.demo && !usedEx.has(e.id)).map((e) => e.id));
  const usedCat = new Set(state.exercises.filter((e) => !exercises.has(e.id)).map((e) => e.categoryId));
  return {
    workouts: state.workouts.filter((w) => w.demo).map((w) => w.id),
    exercises: [...exercises],
    // A variation the user added to a demo exercise that goes would be left without its exercise.
    variations: state.variations.filter((v) => (v.demo && !usedVr.has(v.id)) || exercises.has(v.exerciseId)).map((v) => v.id),
    categories: state.categories.filter((c) => c.demo && !usedCat.has(c.id)).map((c) => c.id),
    blocks: state.blocks.filter((b) => b.demo && !usedBl.has(b.id)).map((b) => b.id),
  };
}

/** Copies of every workout and library item, marked as demo data. */
export function tagAllAsDemo(state) {
  return Object.fromEntries(['workouts', ...LIBRARY].map((s) => [s, (state[s] || []).map((o) => ({ ...o, demo: true }))]));
}

/**
 * Data loaded as demo before demo data was tagged. All of it was written in one go,
 * so if every workout was last changed within a minute of the first, it is all demo
 * and is tagged. Otherwise the user has added or edited workouts since and the demo
 * part can't be told apart: returns null.
 */
export function tagLegacyDemo(state, windowMs = 60000) {
  if (!state.workouts.length) return null;
  const times = state.workouts.map((w) => w.updatedAt ?? 0);
  if (Math.max(...times) - Math.min(...times) > windowMs) return null;
  return tagAllAsDemo(state);
}
