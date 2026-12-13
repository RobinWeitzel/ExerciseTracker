// The Log page: the workout editor. The workout being entered (the draft) is kept
// in localStorage so nothing is lost on reload; it stores names, not ids, and is
// resolved on save.
import * as db from './db.js';
import { blockFor, daysBetween, findBlock, findExercise, findVariation, formatDate, formatSeconds, isISODate, norm, parseNum, parseSeconds, resolveNamedWorkout, SET_TYPE_LABELS, SET_TYPES, summarizeSets, todayISO, uid, UNITS, weekStart, workoutToNamed } from './model.js';
import { $view, askAlert, askConfirm, askForm, exclusive, field, fill, h, select, sortByName, toast } from './ui.js';
import { parseQuick } from './parser.js';
import { blockLabel, local, nav, route, settings, state } from './store.js';

const DRAFT_KEY = 'et.draft';

const COLS = [
  { k: 'type', label: 'Type' },
  { k: 'weight', label: 'Weight', w: 'num' },
  { k: 'reps', label: 'Reps', w: 'num' },
  { k: 'target', label: 'Target', w: 'num', optional: true, title: 'Prescribed RPE' },
  { k: 'rpe', label: 'RPE', w: 'num', title: 'RPE as it felt' },
  { k: 'rir', label: 'RIR', w: 'num', optional: true, title: 'Reps in reserve' },
  { k: 'rest', label: 'Rest', w: 'num', optional: true, title: 'Rest before this set: seconds or m:ss' },
  { k: 'tempo', label: 'Tempo', w: 'num', optional: true, title: 'e.g. 3-1-1-0' },
  { k: 'duration', label: 'Time', w: 'num', optional: true, title: 'Duration: seconds or m:ss' },
  { k: 'distance', label: 'Dist. (m)', w: 'num', optional: true, title: 'Distance in metres' },
  { k: 'notes', label: 'Notes', optional: true },
];

const str = (v) => (v == null ? '' : String(v));

export let draft = loadDraft();
/** Replace the workout in the editor. It is kept in localStorage until saved. */
export function setDraft(d) { draft = d; local.set(DRAFT_KEY, JSON.stringify(draft)); }
/** Empty the editor (a new workout on the given date, default today). */
export function clearDraft(date) { draft = newDraft(date); local.remove(DRAFT_KEY); }
let focusAfterRender = null;

function newEntry() {
  return { key: uid(), exercise: '', variation: '', category: '', unit: settings.unit, notes: '', quick: '', quickErrors: [], sets: [] };
}
function newDraft(date = todayISO()) {
  return {
    id: null, date, bodyweight: '', bodyweightUnit: settings.unit, notes: '', entries: [newEntry()], dirty: false, errors: [],
    blockId: undefined, blockWeek: '', deload: false, blockManual: false, sessionRpe: '', durationMin: '',
  };
}
function loadDraft() {
  try {
    const d = JSON.parse(local.get(DRAFT_KEY));
    if (d && Array.isArray(d.entries)) return d;
  } catch { /* ignore */ }
  return newDraft();
}
function touch() {
  draft.dirty = true;
  local.set(DRAFT_KEY, JSON.stringify(draft));
  const st = document.querySelector('.save-status');
  if (st) st.textContent = saveStatusText();
}
function emptySetRow() {
  return { type: 'working', weight: '', reps: '', target: '', rpe: '', rir: '', rest: '', tempo: '', duration: '', distance: '', notes: '' };
}
function setToRow(s) {
  return {
    type: s.type || 'working', weight: str(s.weight), reps: str(s.reps), target: str(s.targetRpe), rpe: str(s.rpe), rir: str(s.rir),
    rest: s.restSec == null ? '' : formatSeconds(s.restSec), tempo: str(s.tempo),
    duration: s.durationSec == null ? '' : formatSeconds(s.durationSec), distance: str(s.distanceM), notes: str(s.notes),
  };
}
export function draftFromWorkout(w, asCopy = false) {
  const n = workoutToNamed(w, state);
  return {
    id: asCopy ? null : n.id,
    date: asCopy ? todayISO() : n.date,
    bodyweight: asCopy ? '' : str(n.bodyweight),
    bodyweightUnit: n.bodyweightUnit || settings.unit,
    notes: asCopy ? '' : str(n.notes),
    blockId: asCopy ? undefined : n.blockId, blockWeek: asCopy ? '' : str(n.blockWeek), deload: asCopy ? false : n.deload,
    blockManual: !asCopy, sessionRpe: asCopy ? '' : str(n.sessionRpe), durationMin: asCopy ? '' : str(n.durationMin),
    entries: n.entries.map((e) => ({
      ...newEntry(), id: asCopy ? undefined : e.id, exercise: e.exercise, variation: e.variation, category: e.category,
      unit: e.unit, notes: asCopy ? '' : str(e.notes), sets: e.sets.map(setToRow),
    })),
    dirty: asCopy, errors: [],
  };
}

/** Fill the draft's block, week and deload flag from its date. */
function autoAssignBlock(d) {
  const r = blockFor(state.blocks, d.date);
  d.blockId = r ? r.block.id : null;
  d.blockWeek = r ? String(r.week) : '';
  d.deload = r ? r.deload : false;
}

function draftToNamed(d) {
  const errors = [];
  if (!isISODate(d.date)) errors.push('Pick a date.');
  const bw = parseNum(d.bodyweight);
  if (Number.isNaN(bw)) errors.push(`Bodyweight "${d.bodyweight}" is not a number.`);
  const week = parseNum(d.blockWeek);
  if (d.blockId && (week == null || !Number.isInteger(week) || week < 1)) errors.push('Block week must be a whole number of 1 or more.');
  const sRpe = parseNum(d.sessionRpe);
  if (Number.isNaN(sRpe) || (sRpe != null && (sRpe < 1 || sRpe > 10))) errors.push('Session RPE must be a number between 1 and 10.');
  const dur = parseNum(d.durationMin);
  if (Number.isNaN(dur) || (dur != null && dur <= 0)) errors.push('Duration must be a number of minutes.');
  const entries = [];
  d.entries.forEach((e, i) => {
    const name = norm(e.exercise);
    const label = name || `Exercise ${i + 1}`;
    if (!name) { if (e.sets.length) errors.push(`Exercise ${i + 1} has sets but no name.`); return; }
    if (!e.sets.length) { errors.push(`${label}: add at least one set, or remove the exercise.`); return; }
    if (!findExercise(state, name) && !norm(e.category)) errors.push(`${label} is a new exercise: give it a category.`);
    const sets = e.sets.map((r, k) => {
      const where = `${label}, set ${k + 1}`;
      const f = {
        weight: parseNum(r.weight), reps: parseNum(r.reps), targetRpe: parseNum(r.target), rpe: parseNum(r.rpe), rir: parseNum(r.rir),
        restSec: parseSeconds(r.rest), durationSec: parseSeconds(r.duration), distanceM: parseNum(r.distance),
      };
      const names = { weight: 'weight', reps: 'reps', targetRpe: 'target RPE', rpe: 'RPE', rir: 'RIR', restSec: 'rest', durationSec: 'time', distanceM: 'distance' };
      for (const [fk, v] of Object.entries(f)) if (Number.isNaN(v)) errors.push(`${where}: ${names[fk]} is not a valid number.`);
      if (f.rpe != null && (f.rpe < 1 || f.rpe > 10)) errors.push(`${where}: RPE must be between 1 and 10.`);
      if (f.targetRpe != null && (f.targetRpe < 1 || f.targetRpe > 10)) errors.push(`${where}: target RPE must be between 1 and 10.`);
      if (f.reps == null && f.durationSec == null && f.distanceM == null) errors.push(`${where}: enter the reps (or a time or distance).`);
      return { type: r.type, ...f, tempo: r.tempo, notes: r.notes };
    });
    entries.push({ id: e.id, category: e.category, exercise: name, variation: e.variation, unit: e.unit, notes: e.notes, sets });
  });
  if (!entries.length && !errors.length) errors.push('Add at least one exercise with sets.');
  return {
    named: {
      id: d.id || undefined, date: d.date, bodyweight: bw, bodyweightUnit: d.bodyweightUnit, notes: d.notes,
      blockId: d.blockId || null, blockWeek: d.blockId ? week : null, deload: !!(d.blockId && d.deload),
      sessionRpe: sRpe, durationMin: dur, entries,
    },
    errors,
  };
}

// exclusive: a second Save (double tap, Ctrl+S held down) while the first is still
// writing used to give the same draft a second id and store the workout twice.
const saveDraft = exclusive(async () => {
  const { named, errors } = draftToNamed(draft);
  // Deleted after it was opened (another tab, demo removal, a reload with an old draft):
  // don't write it back silently. Turn it into a new workout, so a second Save keeps it.
  if (draft.id && !state.workouts.some((w) => w.id === draft.id)) {
    draft.id = null;
    draft.dirty = true;
    local.set(DRAFT_KEY, JSON.stringify(draft));
    errors.unshift('This workout was deleted after you opened it (perhaps in another tab). Save again to keep it as a new workout, or use Clear to drop it.');
  }
  draft.errors = errors;
  if (errors.length) { rerenderLog(); window.scrollTo(0, 0); return; }
  const lib = { categories: [...state.categories], exercises: [...state.exercises], variations: [...state.variations], blocks: [...state.blocks] };
  const { workout, created } = resolveNamedWorkout(named, lib);
  const existing = state.workouts.find((w) => w.id === workout.id);
  workout.createdAt = existing?.createdAt ?? Date.now();
  if (existing?.demo) workout.demo = true; // an edited demo workout is still removed with the demo data
  try {
    await db.write({ put: { ...created, workouts: [workout] } });
  } catch (err) {
    draft.errors = [`The workout could not be saved (${err?.message || err}). It is still here: try again, or download a CSV backup.`];
    rerenderLog(); window.scrollTo(0, 0);
    return;
  }
  Object.assign(state, lib);
  state.workouts = [...state.workouts.filter((w) => w.id !== workout.id), workout];
  clearDraft(workout.date);
  toast(`Saved workout of ${formatDate(workout.date)}.`, { href: `#edit-${workout.id}`, label: 'Edit' });
  if (location.hash !== '#log') location.hash = '#log'; else route();
});

async function discardDraft() {
  if (draft.dirty && !(await askConfirm('The workout you are entering has not been saved. Discard it?', { title: 'Discard workout?', ok: 'Discard', danger: true }))) return;
  clearDraft();
  if (location.hash !== '#log') location.hash = '#log'; else renderLog();
}

function lastPerformance(e) {
  const ex = findExercise(state, e.exercise);
  if (!ex) return null;
  const v = norm(e.variation) ? findVariation(state, ex.id, e.variation) : null;
  const past = state.workouts.filter((w) => w.id !== draft.id && w.date <= draft.date).sort((a, b) => b.date.localeCompare(a.date));
  const match = (variationOk) => {
    for (const w of past) {
      const en = w.entries.find((x) => x.exerciseId === ex.id && variationOk(x));
      if (en) return { w, en };
    }
    return null;
  };
  return match((x) => x.variationId === (v?.id ?? null)) || match(() => true);
}

function rerenderLog() {
  const a = document.activeElement;
  const fk = focusAfterRender || a?.dataset?.fk;
  let sel = null;
  if (!focusAfterRender && a && typeof a.selectionStart === 'number') sel = [a.selectionStart, a.selectionEnd];
  focusAfterRender = null;
  renderLog();
  if (!fk) return;
  const el = document.querySelector(`[data-fk="${CSS.escape(fk)}"]`);
  if (!el) return;
  el.focus();
  if (sel && el.setSelectionRange) { try { el.setSelectionRange(...sel); } catch { /* not a text input */ } }
}

function openInEditor(w) {
  setDraft(draftFromWorkout(w));
}

function saveStatusText() {
  if (draft.id) return draft.dirty ? 'Unsaved changes' : 'No changes yet';
  return draft.dirty ? 'Draft kept on this device until you save' : '';
}


export function renderLog(arg) {
  if (arg && arg !== draft.id) {
    const w = state.workouts.find((x) => x.id === arg);
    if (!w) { toast('That workout no longer exists.'); location.hash = '#log'; return; }
    if (draft.dirty) {
      history.replaceState(null, '', draft.id ? `#edit-${draft.id}` : '#log');
      askConfirm(`The workout in the editor has unsaved changes. Discard them and open ${formatDate(w.date)}?`, { title: 'Unsaved workout', ok: 'Discard and open', danger: true })
        .then((ok) => { if (ok) { openInEditor(w); history.replaceState(null, '', `#edit-${w.id}`); renderLog(); } });
    } else openInEditor(w);
  }
  const view = $view();
  if (!draft.blockManual && (draft.blockId === undefined || (draft.blockId && !state.blocks.some((b) => b.id === draft.blockId)))) autoAssignBlock(draft);

  const visible = COLS.filter((c) => !c.optional || settings.columns[c.k]
    || draft.entries.some((e) => e.sets.some((s) => norm(s[c.k]) !== '')));
  const sameDay = state.workouts.filter((w) => w.date === draft.date && w.id !== draft.id);
  const setCount = draft.entries.reduce((a, e) => a + e.sets.length, 0);
  const named = draft.entries.filter((e) => norm(e.exercise)).length;
  const sortedBlocks = [...state.blocks].sort((a, b) => b.startDate.localeCompare(a.startDate));
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(draft.date);

  fill(view,
    h('div', { class: 'view-head' },
      h('div', {},
        h('h1', { text: draft.id ? 'Edit workout' : 'Log a workout' }),
        h('p', { class: 'subtitle' },
          validDate ? formatDate(draft.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : 'No date',
          draft.blockId ? h('span', { class: 'chip accent', text: blockLabel(draft.blockId, draft.blockWeek, draft.deload) }) : null)),
      h('div', { class: 'actions' },
        draft.id || draft.dirty ? h('button', { class: 'ghost', text: draft.id ? 'Cancel editing' : 'Clear', onclick: discardDraft }) : null)),
    draft.errors?.length ? h('div', { class: 'errors', role: 'alert' },
      h('strong', { text: 'Fix these before saving:' }), h('ul', {}, draft.errors.map((e) => h('li', { text: e })))) : null,

    h('section', { class: 'card meta-grid' },
      field('Date', h('input', { type: 'date', value: draft.date, 'data-fk': 'date', required: true,
        onchange: (ev) => { draft.date = ev.target.value; if (!draft.blockManual) autoAssignBlock(draft); touch(); rerenderLog(); } })),
      field('Bodyweight', h('div', { class: 'with-unit' },
        h('input', { class: 'num', inputmode: 'decimal', value: draft.bodyweight, 'data-fk': 'bw', placeholder: 'optional',
          oninput: (ev) => { draft.bodyweight = ev.target.value; touch(); } }),
        select(UNITS.map((u) => ({ value: u, label: u })), draft.bodyweightUnit, (v) => { draft.bodyweightUnit = v; touch(); }, { 'aria-label': 'Bodyweight unit' }))),
      field('Session RPE', h('input', { class: 'num', inputmode: 'decimal', value: draft.sessionRpe, 'data-fk': 'srpe', placeholder: '1–10',
        title: 'How hard the whole workout was', oninput: (ev) => { draft.sessionRpe = ev.target.value; touch(); } })),
      field('Duration (min)', h('input', { class: 'num', inputmode: 'numeric', value: draft.durationMin, 'data-fk': 'duration', placeholder: 'optional',
        oninput: (ev) => { draft.durationMin = ev.target.value; touch(); } })),
      field('Training block', select([
        { value: '', label: 'No block' },
        ...sortedBlocks.map((b) => ({ value: b.id, label: `${b.name} (from ${formatDate(b.startDate, { day: 'numeric', month: 'short' })})` })),
        { value: '__new', label: '+ New block…' },
      ], draft.blockId || '', async (v) => {
        if (v === '__new') { await createBlockFromEditor(); return; }
        draft.blockManual = true;
        draft.blockId = v || null;
        const b = state.blocks.find((x) => x.id === v);
        if (b) {
          const week = Math.max(1, Math.floor(daysBetween(b.startDate, draft.date) / 7) + 1);
          draft.blockWeek = String(week);
          draft.deload = (b.deloadWeeks || []).includes(week);
        } else { draft.blockWeek = ''; draft.deload = false; }
        touch(); rerenderLog();
      }, { 'data-fk': 'block' }), 'span-2'),
      draft.blockId ? field('Week', h('input', { class: 'num', inputmode: 'numeric', value: draft.blockWeek, 'data-fk': 'block-week',
        oninput: (ev) => { draft.blockWeek = ev.target.value; draft.blockManual = true; touch(); } })) : null,
      draft.blockId ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: draft.deload, 'data-fk': 'deload',
        onchange: (ev) => { draft.deload = ev.target.checked; draft.blockManual = true; touch(); rerenderLog(); } }), 'Deload week') : null,
      field('Workout notes', h('input', { value: draft.notes, 'data-fk': 'notes', placeholder: 'how it felt, …',
        oninput: (ev) => { draft.notes = ev.target.value; touch(); } }), 'span-all'),
      sameDay.length ? h('p', { class: 'note span-all' }, `There is already a saved workout on this date. `,
        sameDay.map((w) => h('a', { href: `#edit-${w.id}`, text: 'Open it' }))) : null),

    h('datalist', { id: 'dl-exercises' }, [...state.exercises].sort(sortByName).map((e) => h('option', { value: e.name }))),
    h('datalist', { id: 'dl-categories' }, [...state.categories].sort(sortByName).map((c) => h('option', { value: c.name }))),
    draft.entries.map((e, i) => entryCard(e, i, visible)),
    h('button', { class: 'add-exercise', title: 'Ctrl+Enter', onclick: addEntry }, h('span', { 'aria-hidden': 'true', text: '+' }), ' Add exercise'),
    h('p', { class: 'muted small hide-mobile', text: 'Shortcuts: Ctrl+Enter adds an exercise, Ctrl+S saves, Enter in a set moves to the next set.' }),

    h('div', { class: 'save-bar' },
      h('div', { class: 'save-info' },
        h('strong', { text: `${named} exercise${named === 1 ? '' : 's'} · ${setCount} set${setCount === 1 ? '' : 's'}` }),
        h('span', { class: 'save-status', text: saveStatusText() })),
      h('button', { class: 'primary', text: draft.id ? 'Save changes' : 'Save workout', title: 'Ctrl+S', onclick: saveDraft })),
  );
}

async function createBlockFromEditor() {
  const v = await askForm({
    title: 'New training block',
    message: `It starts on the Monday of the workout's week (${formatDate(weekStart(draft.date))}). You can change the details later under Library.`,
    fields: [
      { name: 'name', label: 'Name', value: `Block ${state.blocks.length + 1}` },
      { name: 'weeks', label: 'Weeks, including the deload week', value: '4', inputmode: 'numeric', hint: 'Leave empty if open-ended. The last week is marked as deload.' },
    ],
    ok: 'Create block',
  });
  const name = norm(v?.name);
  if (!name) { rerenderLog(); return; }
  if (findBlock(state, name)) { await askAlert(`A block called "${name}" already exists.`); rerenderLog(); return; }
  const weeks = parseNum(v.weeks);
  const b = {
    id: uid(), name, startDate: weekStart(draft.date), weeks: Number.isInteger(weeks) && weeks > 0 ? weeks : null,
    deloadWeeks: Number.isInteger(weeks) && weeks > 1 ? [weeks] : [], notes: '', createdAt: Date.now(),
  };
  await db.write({ put: { blocks: [b] } });
  state.blocks.push(b);
  draft.blockManual = false;
  autoAssignBlock(draft);
  touch();
  toast(`Created ${name}, starting ${formatDate(b.startDate)}.`);
  rerenderLog();
}

function addEntry() {
  const e = newEntry();
  const prev = draft.entries[draft.entries.length - 1];
  if (prev) e.unit = prev.unit;
  draft.entries.push(e);
  touch();
  focusAfterRender = `${e.key}-ex`;
  rerenderLog();
  document.querySelector(`[data-fk="${CSS.escape(`${e.key}-ex`)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

function applyQuick(e) {
  const lastWeight = e.sets.length ? parseNum(e.sets[e.sets.length - 1].weight) : null;
  const res = parseQuick(e.quick, { lastWeight: Number.isNaN(lastWeight) ? null : lastWeight });
  e.quickErrors = res.errors;
  if (!res.errors.length && res.sets.length) {
    if (res.unit && !e.sets.length) e.unit = res.unit;
    for (const s of res.sets) e.sets.push({ ...emptySetRow(), type: s.type, weight: str(s.weight), reps: str(s.reps), target: str(s.targetRpe), rpe: str(s.rpe) });
    e.quick = '';
  }
  touch();
  focusAfterRender = `${e.key}-quick`;
  rerenderLog();
}

/** Enter in a set field: same field of the next set, or a new set copied from this one. */
function nextSetField(e, k, col) {
  const target = `${e.key}-s${k + 1}-${col}`;
  if (k + 1 < e.sets.length) { document.querySelector(`[data-fk="${CSS.escape(target)}"]`)?.focus(); return; }
  const cur = e.sets[k];
  if (!norm(cur.reps) && !norm(cur.duration) && !norm(cur.distance)) return;
  e.sets.push({ ...cur, rpe: '', rir: '', notes: '' });
  touch();
  focusAfterRender = target;
  rerenderLog();
}

function entryCard(e, i, visible) {
  const ex = findExercise(state, e.exercise);
  const isNew = norm(e.exercise) && !ex;
  const variations = ex ? state.variations.filter((v) => v.exerciseId === ex.id).sort(sortByName) : [];
  const last = norm(e.exercise) ? lastPerformance(e) : null;
  const vName = (id) => state.variations.find((v) => v.id === id)?.name;
  const catName = ex ? state.categories.find((c) => c.id === ex.categoryId)?.name : '';
  const move = (d) => {
    const j = i + d;
    if (j < 0 || j >= draft.entries.length) return;
    [draft.entries[i], draft.entries[j]] = [draft.entries[j], draft.entries[i]];
    touch(); rerenderLog();
  };

  const setsTable = e.sets.length ? h('table', { class: 'sets' },
    h('thead', {}, h('tr', {}, h('th', { text: '#' }), visible.map((c) => h('th', { class: `c-${c.k}`, text: c.label, title: c.title })), h('th'))),
    h('tbody', {}, e.sets.map((s, k) => h('tr', { class: s.type === 'warmup' ? 'warmup' : '' },
      h('td', { class: 'c-no', text: k + 1 }),
      visible.map((c) => h('td', { class: `c-${c.k}`, 'data-label': c.label }, c.k === 'type'
        ? select(SET_TYPES.map((t) => ({ value: t, label: SET_TYPE_LABELS[t] })), s.type, (v) => { s.type = v; touch(); rerenderLog(); },
          { 'data-fk': `${e.key}-s${k}-type`, 'aria-label': `Set ${k + 1} type` })
        : h('input', {
          class: c.w || 'text', value: s[c.k], 'data-fk': `${e.key}-s${k}-${c.k}`, 'aria-label': `Set ${k + 1} ${c.label}`,
          placeholder: c.k === 'notes' ? 'Set notes' : c.k === 'tempo' ? '3-1-1-0' : undefined,
          inputmode: ['weight', 'rpe', 'target', 'distance'].includes(c.k) ? 'decimal' : ['reps', 'rir'].includes(c.k) ? 'numeric' : undefined,
          enterkeyhint: 'next', autocomplete: 'off',
          oninput: (ev) => { s[c.k] = ev.target.value; touch(); },
          onkeydown: (ev) => { if (ev.key === 'Enter' && !ev.ctrlKey && !ev.metaKey) { ev.preventDefault(); nextSetField(e, k, c.k); } },
        }))),
      h('td', { class: 'c-del' }, h('button', { class: 'icon', title: 'Remove set', 'aria-label': `Remove set ${k + 1}`, text: '✕',
        onclick: () => { e.sets.splice(k, 1); touch(); rerenderLog(); } })))))) : null;

  return h('section', { class: 'card entry' },
    h('div', { class: 'entry-head' },
      h('span', { class: 'entry-no', text: i + 1 }),
      h('div', { class: 'entry-fields' },
        h('label', { class: 'field ex-field' },
          h('span', { class: 'field-label' }, 'Exercise', catName ? h('span', { class: 'cat', text: ` · ${catName}` }) : null),
          h('input', {
            list: 'dl-exercises', value: e.exercise, placeholder: 'e.g. OHP', 'data-fk': `${e.key}-ex`, autocomplete: 'off', enterkeyhint: 'next',
            oninput: (ev) => { e.exercise = ev.target.value; touch(); },
            onchange: () => {
              const found = findExercise(state, e.exercise);
              if (found) { e.exercise = found.name; e.category = state.categories.find((c) => c.id === found.categoryId)?.name || ''; }
              touch(); rerenderLog();
            },
          })),
        field('Variation', h('span', { class: 'datalist-wrap' },
          h('input', {
            list: `dl-var-${e.key}`, value: e.variation, placeholder: 'standard', 'data-fk': `${e.key}-var`, autocomplete: 'off', enterkeyhint: 'next',
            oninput: (ev) => { e.variation = ev.target.value; touch(); },
            onchange: () => {
              const found = ex && findVariation(state, ex.id, e.variation);
              if (found) e.variation = found.name;
              touch(); rerenderLog();
            },
          }),
          h('datalist', { id: `dl-var-${e.key}` }, variations.map((v) => h('option', { value: v.name }))))),
        isNew ? field('Category (new exercise)', h('input', {
          list: 'dl-categories', value: e.category, placeholder: 'e.g. Shoulders', 'data-fk': `${e.key}-cat`, autocomplete: 'off',
          class: norm(e.category) ? '' : 'needs', oninput: (ev) => { e.category = ev.target.value; touch(); },
        })) : null,
        field('Unit', select(UNITS.map((u) => ({ value: u, label: u })), e.unit, (v) => { e.unit = v; touch(); }, { 'data-fk': `${e.key}-unit` }), 'unit-field')),
      h('div', { class: 'entry-actions' },
        h('button', { class: 'icon', title: 'Move up', 'aria-label': 'Move exercise up', text: '↑', disabled: i === 0, onclick: () => move(-1) }),
        h('button', { class: 'icon', title: 'Move down', 'aria-label': 'Move exercise down', text: '↓', disabled: i === draft.entries.length - 1, onclick: () => move(1) }),
        h('button', { class: 'icon', title: 'Remove exercise', 'aria-label': 'Remove exercise', text: '✕', onclick: async () => {
          if (e.sets.length && !(await askConfirm(`Remove ${norm(e.exercise) || 'this exercise'} and its ${e.sets.length} sets from the workout?`, { title: 'Remove exercise?', ok: 'Remove', danger: true }))) return;
          draft.entries.splice(i, 1); touch(); rerenderLog();
        } }))),
    isNew ? h('p', { class: 'note', text: `"${norm(e.exercise)}" is new. It is added to the library when you save.` }) : null,
    last ? h('div', { class: 'last-time' },
      h('div', {},
        h('span', { class: 'last-label', text: `Last time · ${formatDate(last.w.date, { weekday: 'short', day: 'numeric', month: 'short' })}${last.en.variationId ? ' · ' + vName(last.en.variationId) : ''}` }),
        h('span', { text: summarizeSets(last.en.sets, last.en.unit) })),
      h('button', { class: 'small', text: 'Copy sets', onclick: () => {
        e.sets.push(...last.en.sets.map((s) => ({ ...setToRow(s), notes: '' })));
        if (!norm(e.variation) && last.en.variationId) e.variation = vName(last.en.variationId);
        e.unit = last.en.unit; touch(); rerenderLog();
      } })) : null,
    h('div', { class: 'quick-row' },
      h('input', {
        class: 'quick', value: e.quick, 'data-fk': `${e.key}-quick`, autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', enterkeyhint: 'done',
        placeholder: 'Quick entry: 100 1x3@7, 90 4x5@8>7,7,8,8', 'aria-label': 'Quick entry',
        oninput: (ev) => { e.quick = ev.target.value; touch(); },
        onkeydown: (ev) => { if (ev.key === 'Enter' && !ev.ctrlKey && !ev.metaKey) { ev.preventDefault(); applyQuick(e); } },
      }),
      h('button', { text: 'Add sets', onclick: () => applyQuick(e) })),
    e.quickErrors?.length ? h('ul', { class: 'quick-errors' }, e.quickErrors.map((m) => h('li', { text: m }))) : null,
    h('details', { class: 'help' }, h('summary', { text: 'How to write quick entry' }), quickHelp()),
    setsTable,
    h('div', { class: 'entry-foot' },
      h('button', { class: 'small', text: '+ Set', onclick: () => {
        const prev = e.sets[e.sets.length - 1];
        e.sets.push(prev ? { ...prev, rpe: '', rir: '', notes: '' } : emptySetRow());
        touch();
        focusAfterRender = `${e.key}-s${e.sets.length - 1}-${prev ? 'reps' : 'weight'}`;
        rerenderLog();
      } }),
      h('input', { class: 'grow', value: e.notes, placeholder: 'Notes for this exercise', 'data-fk': `${e.key}-notes`,
        'aria-label': 'Exercise notes', oninput: (ev) => { e.notes = ev.target.value; touch(); } })));
}

function quickHelp() {
  return h('div', { class: 'help-body' },
    h('p', { text: 'Write the sets the way they are in the notebook. Each group is [weight] SETSxREPS [@ RPE], groups separated by commas.' }),
    h('table', {}, h('tbody', {},
      [['100 1x3@7, 90 4x5@7,7,8,8', '1 set of 3 at 100 (RPE 7), then 4 sets of 5 at 90, one RPE per set'],
        ['4x5@8', '4 sets of 5 at RPE 8, same weight as the set before'],
        ['90 4x5@8>7,7,8,8', 'Prescribed RPE 8 (target), felt 7, 7, 8, 8'],
        ['90 4x5@8>', 'Only the prescribed RPE; type the actual RPEs into the table'],
        ['60kg 3x10 @ 8; 50 2x12', 'A unit sets the exercise unit; ";" or a new line also separates groups'],
        ['w 40 2x5, t 100 1x3@8, b 90 3x5', 'Set types: w warm-up, t top, b back-off, d drop, a AMRAP'],
        ['bw 3x8@9', 'Bodyweight exercise (weight 0; log added weight as the weight)']]
        .map(([a, b]) => h('tr', {}, h('td', {}, h('code', { text: a })), h('td', { text: b }))))),
    h('p', { class: 'muted', text: 'Use a dot for decimals (RPE 7.5). Every set can be edited in the table afterwards.' }));
}

document.addEventListener('keydown', (ev) => {
  if (nav.view !== 'log' || document.querySelector('dialog[open]')) return;
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') { ev.preventDefault(); if (!ev.repeat) saveDraft(); }
  if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') { ev.preventDefault(); addEntry(); }
});