import * as db from './db.js';
import {
  SET_TYPES, SET_TYPE_LABELS, UNITS, CSV_COLUMNS, uid, norm, key, todayISO, formatDate,
  parseNum, parseSeconds, formatSeconds, fromKg, round, findExercise, findVariation, findCategory,
  resolveNamedWorkout, workoutToNamed, flattenRows, rowToRecord, recordsToNamedWorkouts, summarizeSets,
  blockFor, inferBlockShape, findBlock, parseIntList, weekStart, addDays, daysBetween, isISODate,
  demoRemoval, tagAllAsDemo, tagLegacyDemo,
} from './model.js';
import { parseQuick } from './parser.js';
import { toCSV, parseCSVObjects } from './csv.js';
import { lineChart, stackedColumns, formatTick } from './charts.js';
import { METRICS, filterRows, dailyMetric, repMaxes, weeklySetsByCategory, bodyweightSeries } from './analysis.js';
import { demoWorkouts } from './demo.js';
import { renderRpe } from './rpe.js';
import { h, $view, fill, toast, field, select, askForm, askConfirm, askPrompt, askAlert, sortByName, sortByCreated, SERIES_VARS, OTHER_COLOR, rangeFrom, tile, seriesTable, exclusive } from './ui.js';

// ---------------------------------------------------------------------------
// State

const state = { categories: [], exercises: [], variations: [], blocks: [], workouts: [] };
const SETTINGS_KEY = 'et.settings';
const DRAFT_KEY = 'et.draft';
const DEFAULT_COLUMNS = { target: true, rir: false, rest: false, tempo: false, duration: false, distance: false, notes: true };
// localStorage can be missing or throw (private windows, embedded previews): never let that break the app.
const local = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* not available */ } },
  remove(k) { try { localStorage.removeItem(k); } catch { /* not available */ } },
};
const settings = (() => {
  let saved = {};
  try { saved = JSON.parse(local.get(SETTINGS_KEY) || '{}'); } catch { /* ignore */ }
  return { unit: 'kg', lastExport: null, onboarded: false, ...saved, columns: { ...DEFAULT_COLUMNS, ...(saved.columns || {}) } };
})();
const saveSettings = () => local.set(SETTINGS_KEY, JSON.stringify(settings));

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
const OPTIONAL_LABELS = {
  target: 'Target RPE (prescribed by the program)', rir: 'RIR (reps in reserve)', rest: 'Rest time', tempo: 'Tempo', duration: 'Duration (timed sets, cardio)',
  distance: 'Distance (carries, cardio)', notes: 'Notes per set',
};

const str = (v) => (v == null ? '' : String(v));
const unitLabel = () => settings.unit;
const fmtW = (kg) => (kg == null ? '–' : `${round(fromKg(kg, settings.unit), 1)} ${settings.unit}`);

function exerciseOptions() {
  return [...state.categories].sort(sortByName).map((c) => ({
    group: c.name,
    options: state.exercises.filter((e) => e.categoryId === c.id).sort(sortByName).map((e) => ({ value: e.id, label: e.name })),
  })).filter((g) => g.options.length);
}

// ---------------------------------------------------------------------------
// Router

const VIEWS = {
  log: renderLog, history: renderHistory, progress: renderProgress,
  rpe: () => renderRpe({ state, settings }), library: renderLibrary, data: renderData,
};
let currentView = 'log';

/** Routes are plain #names (#log, #history, …, #edit-<workout id>); old #/log/<id> links still work. */
function parseHash() {
  let raw = location.hash.replace(/^#\/?/, '');
  try { raw = decodeURIComponent(raw); } catch { /* keep as is */ }
  if (raw.startsWith('edit-')) return ['log', raw.slice(5)];
  const [view, arg] = raw.split('/');
  return [view || 'log', arg];
}

function route() {
  const [view, arg] = parseHash();
  currentView = VIEWS[view] ? view : 'log';
  document.querySelectorAll('nav.tabs a').forEach((a) => {
    a.classList.toggle('active', a.dataset.view === currentView);
    if (a.dataset.view === currentView) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  document.title = `${document.querySelector('nav.tabs a.active span')?.textContent || 'Log'} · Exercise Tracker`;
  window.scrollTo(0, 0);
  if (currentView === 'log' && !arg && needsWelcome()) renderWelcome();
  else VIEWS[currentView](arg || undefined);
  renderBanner();
}

function renderBanner() {
  const b = document.getElementById('banner');
  b.replaceChildren();
  if (!db.isPersistent()) {
    b.append(h('div', { class: 'banner warn' },
      h('span', { text: 'This browser does not let the app store data here, so everything is lost when the page closes. Open the app in a normal browser tab to keep your workouts.' })));
  }
  const own = state.workouts.filter((w) => !w.demo);
  const demoCount = state.workouts.length - own.length;
  if (demoCount) {
    b.append(h('div', { class: 'banner warn' },
      h('span', { text: own.length
        ? `${demoCount} made-up demo workouts are mixed in with your ${own.length} own workout${own.length === 1 ? '' : 's'}.`
        : 'You are looking at demo data (a made-up year of training).' }),
      h('button', { class: 'small', text: 'Remove demo data', onclick: removeDemo })));
  }
  // The backup reminder is about the user's own workouts, also while demo data is loaded.
  if (!db.isPersistent()) return;
  if (!own.length) return;
  const lastChange = Math.max(...own.map((w) => w.updatedAt || 0));
  const last = settings.lastExport;
  if (last && lastChange <= last) return;
  const days = last ? Math.floor((Date.now() - last) / 86400000) : null;
  if (last && days < 7) return;
  b.append(h('div', { class: 'banner' },
    h('span', { text: last ? `Your last CSV backup was ${days} days ago and there are new changes.` : 'Your data only lives in this browser and has never been exported.' }),
    h('button', { class: 'small', text: 'Download CSV backup', onclick: exportCSV })));
}

// ---------------------------------------------------------------------------
// Log view (workout editor). The draft is kept in localStorage so nothing is
// lost on reload; it stores names, not ids, and is resolved on save.

let draft = loadDraft();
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
function draftFromWorkout(w, asCopy = false) {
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
  draft = newDraft(workout.date);
  local.remove(DRAFT_KEY);
  toast(`Saved workout of ${formatDate(workout.date)}.`, { href: `#edit-${workout.id}`, label: 'Edit' });
  if (location.hash !== '#log') location.hash = '#log'; else route();
});

async function discardDraft() {
  if (draft.dirty && !(await askConfirm('The workout you are entering has not been saved. Discard it?', { title: 'Discard workout?', ok: 'Discard', danger: true }))) return;
  draft = newDraft();
  local.remove(DRAFT_KEY);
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
  draft = draftFromWorkout(w);
  local.set(DRAFT_KEY, JSON.stringify(draft));
}

function saveStatusText() {
  if (draft.id) return draft.dirty ? 'Unsaved changes' : 'No changes yet';
  return draft.dirty ? 'Draft kept on this device until you save' : '';
}

function blockLabel(blockId, week, deload) {
  const b = state.blocks.find((x) => x.id === blockId);
  if (!b) return '';
  return `${b.name}${week ? ` · week ${week}` : ''}${deload ? ' · deload' : ''}`;
}

function renderLog(arg) {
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
  if (currentView !== 'log' || document.querySelector('dialog[open]')) return;
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') { ev.preventDefault(); if (!ev.repeat) saveDraft(); }
  if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') { ev.preventDefault(); addEntry(); }
});

// ---------------------------------------------------------------------------
// History, grouped by week

let historyFilter = '';
let historyLimit = 30;

function renderHistory() {
  const view = $view();
  const exById = new Map(state.exercises.map((e) => [e.id, e]));
  const vrById = new Map(state.variations.map((v) => [v.id, v]));
  let list = [...state.workouts].sort((a, b) => b.date.localeCompare(a.date) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  if (historyFilter) list = list.filter((w) => w.entries.some((e) => e.exerciseId === historyFilter));
  const groups = [];
  for (const w of list.slice(0, historyLimit)) {
    const wk = weekStart(w.date);
    if (!groups.length || groups[groups.length - 1].wk !== wk) groups.push({ wk, items: [] });
    groups[groups.length - 1].items.push(w);
  }

  const workoutCard = (w) => h('article', { class: 'card workout' },
    h('header', {},
      h('div', { class: 'workout-title' },
        h('h3', { text: formatDate(w.date, { weekday: 'long', day: 'numeric', month: 'short' }) }),
        h('div', { class: 'chips' },
          w.sessionRpe != null ? h('span', { class: 'chip', text: `Session RPE ${w.sessionRpe}` }) : null,
          w.durationMin != null ? h('span', { class: 'chip', text: `${w.durationMin} min` }) : null,
          w.bodyweight != null ? h('span', { class: 'chip', text: `BW ${w.bodyweight} ${w.bodyweightUnit}` }) : null)),
      h('div', { class: 'actions' },
        h('a', { class: 'button small', href: `#edit-${w.id}`, text: 'Edit' }),
        h('button', { class: 'small ghost', text: 'Repeat', title: 'Start a new workout with the same exercises and sets',
          onclick: async () => {
            if (draft.dirty && !(await askConfirm('Replace the unsaved workout in the editor with a copy of this one?', { title: 'Unsaved workout', ok: 'Replace', danger: true }))) return;
            draft = draftFromWorkout(w, true); touch(); location.hash = '#log';
          } }),
        h('button', { class: 'small ghost danger', text: 'Delete', onclick: async () => {
          await db.write({ del: { workouts: [w.id] } });
          state.workouts = state.workouts.filter((x) => x.id !== w.id);
          // If this workout is open in the editor, close it there too: saving the editor
          // would otherwise write the deleted workout back. Undo reopens it, edits included.
          const editing = draft.id === w.id ? draft : null;
          if (editing) { draft = newDraft(); local.remove(DRAFT_KEY); }
          renderHistory();
          toast(`Deleted the workout of ${formatDate(w.date)}.`, { label: 'Undo', onclick: async () => {
            await db.write({ put: { workouts: [w] } });
            state.workouts.push(w);
            if (editing && !draft.dirty) { draft = editing; local.set(DRAFT_KEY, JSON.stringify(draft)); }
            if (currentView === 'history') renderHistory();
          } }, 8000);
        } }))),
    w.notes ? h('p', { class: 'workout-notes', text: w.notes }) : null,
    h('ul', { class: 'entries' }, w.entries.map((e) => {
      const ex = exById.get(e.exerciseId);
      const vr = vrById.get(e.variationId);
      return h('li', {},
        h('div', { class: 'entry-name' }, h('strong', { text: ex?.name || '?' }), vr ? h('span', { class: 'muted', text: ` · ${vr.name}` }) : null),
        h('div', { class: 'entry-sets', text: summarizeSets(e.sets, e.unit) }),
        e.notes ? h('div', { class: 'muted small', text: e.notes }) : null);
    })));

  fill(view,
    h('div', { class: 'view-head' },
      h('div', {}, h('h1', { text: 'History' }),
        state.workouts.length ? h('p', { class: 'subtitle', text: `${list.length} workout${list.length === 1 ? '' : 's'}${historyFilter ? ' with this exercise' : ''}` }) : null),
      state.workouts.length ? h('div', { class: 'actions' },
        field('Exercise', select([{ value: '', label: 'All exercises' }, ...exerciseOptions()], historyFilter,
          (v) => { historyFilter = v; historyLimit = 30; renderHistory(); }))) : null),
    !state.workouts.length ? h('div', { class: 'card empty-card' }, h('p', {}, 'No workouts yet. ', h('a', { href: '#log', text: 'Log your first one.' }))) : null,
    groups.map((g) => {
      const labels = [...new Set(g.items.filter((w) => w.blockId).map((w) => blockLabel(w.blockId, w.blockWeek, w.deload)))];
      return h('section', { class: 'week-group' },
        h('h2', { class: 'week-head' }, `Week of ${formatDate(g.wk, { day: 'numeric', month: 'short', year: 'numeric' })}`,
          labels.map((l) => h('span', { class: 'chip accent', text: l }))),
        g.items.map(workoutCard));
    }),
    list.length > historyLimit ? h('button', { class: 'show-more', text: `Show more (${list.length - historyLimit} older)`, onclick: () => { historyLimit += 50; renderHistory(); } }) : null,
  );
}

// ---------------------------------------------------------------------------
// Progress

const prog = { range: 'all', exerciseId: null, variation: 'all', metric: 'e1rm', tables: {} };
function renderProgress() {
  const view = $view();
  const rows = flattenRows(state);
  if (!rows.length) {
    fill(view, h('h1', { text: 'Progress' }), h('p', { class: 'empty' }, 'Nothing to analyse yet. ', h('a', { href: '#log', text: 'Log a workout' }), ' or load demo data under Data.'));
    return;
  }
  if (!prog.exerciseId || !state.exercises.some((e) => e.id === prog.exerciseId)) {
    const counts = new Map();
    rows.forEach((r) => counts.set(r.exerciseId, (counts.get(r.exerciseId) || 0) + 1));
    prog.exerciseId = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
    prog.variation = null;
  }
  const ex = state.exercises.find((e) => e.id === prog.exerciseId);
  const variations = state.variations.filter((v) => v.exerciseId === ex.id).sort(sortByCreated);
  // Mixing variations (e.g. barbell and seated dumbbell OHP) in one line hides progress, so
  // compare them side by side by default when more than one is logged.
  if (prog.variation == null) prog.variation = new Set(rows.filter((r) => r.exerciseId === ex.id).map((r) => r.variationId)).size > 1 ? 'split' : 'all';
  if (!['all', 'split', 'none'].includes(prog.variation) && !variations.some((v) => v.id === prog.variation)) prog.variation = 'all';

  const from = rangeFrom(prog.range);
  const inRange = filterRows(rows, { from });
  const exRows = filterRows(inRange, { exerciseId: ex.id });
  const selRows = prog.variation === 'all' || prog.variation === 'split' ? exRows
    : exRows.filter((r) => r.variationId === (prog.variation === 'none' ? null : prog.variation));
  const metric = METRICS[prog.metric];
  const isWeight = metric.unit === 'weight';
  const conv = (v) => (isWeight ? fromKg(v, settings.unit) : v);
  const fmtVal = (v) => (isWeight ? `${formatTick(round(v, 1))} ${settings.unit}` : formatTick(round(v, 1)));

  // Series: one colour per variation, fixed by creation order so filtering never repaints.
  const varLabel = (id) => (id == null ? 'Standard' : variations.find((v) => v.id === id)?.name || '?');
  const varSlot = (id) => (id == null ? 0 : variations.findIndex((v) => v.id === id) + 1);
  let series;
  if (prog.variation === 'split') {
    const ids = [...new Set(exRows.map((r) => r.variationId))].sort((a, b) => varSlot(a) - varSlot(b));
    const main = ids.filter((id) => varSlot(id) < 8);
    const other = ids.filter((id) => varSlot(id) >= 8);
    series = main.map((id) => ({ name: varLabel(id), color: SERIES_VARS[varSlot(id)], rows: exRows.filter((r) => r.variationId === id) }));
    if (other.length) series.push({ name: 'Other variations', color: OTHER_COLOR, rows: exRows.filter((r) => other.includes(r.variationId)) });
  } else {
    const name = prog.variation === 'all' ? ex.name : `${ex.name} (${prog.variation === 'none' ? 'Standard' : varLabel(prog.variation)})`;
    const color = prog.variation === 'all' ? SERIES_VARS[0] : SERIES_VARS[Math.min(7, varSlot(prog.variation === 'none' ? null : prog.variation))];
    series = [{ name, color, rows: selRows }];
  }
  series.forEach((sr) => { sr.points = dailyMetric(sr.rows, prog.metric).map((p) => ({ date: p.date, value: conv(p.value) })); });

  const working = selRows.filter((r) => r.type !== 'warmup');
  const best = working.reduce((b, r) => (r.e1rmKg != null && (!b || r.e1rmKg > b.e1rmKg) ? r : b), null);
  const heaviest = working.reduce((b, r) => (r.weightKg != null && (!b || r.weightKg > b.weightKg) ? r : b), null);
  const sessions = new Set(selRows.map((r) => r.workoutId)).size;

  const varOptions = [
    { value: 'all', label: 'All variations combined' },
    { value: 'split', label: 'Compare variations' },
    { value: 'none', label: 'Standard only' },
    ...variations.map((v) => ({ value: v.id, label: v.name })),
  ];

  const lineBox = h('div');
  const weekBox = h('div');
  const bwBox = h('div');
  const bw = bodyweightSeries(state.workouts).filter((p) => !from || p.date >= from).map((p) => ({ date: p.date, value: fromKg(p.value, settings.unit) }));

  // Weekly sets per category, colours fixed by category creation order.
  const weekly = weeklySetsByCategory(inRange);
  const cats = [...state.categories].sort(sortByCreated);
  const catSeries = [];
  const otherVals = new Map();
  cats.forEach((c, i) => {
    const vals = weekly.series.get(c.id);
    if (!vals) return;
    if (i < 8) catSeries.push({ name: c.name, color: SERIES_VARS[i], values: vals });
    else vals.forEach((n, w) => otherVals.set(w, (otherVals.get(w) || 0) + n));
  });
  if (otherVals.size) catSeries.push({ name: 'Other', color: OTHER_COLOR, values: otherVals });

  const tableToggle = (id, build) => h('details', { class: 'table-view', open: !!prog.tables[id], ontoggle: (ev) => { prog.tables[id] = ev.target.open; } },
    h('summary', { text: 'Show as table' }), build());

  fill(view,
    h('div', { class: 'view-head' }, h('h1', { text: 'Progress' })),
    h('div', { class: 'filters' },
      field('Time range', select([{ value: 'all', label: 'All time' }, { value: '3', label: 'Last 3 months' }, { value: '6', label: 'Last 6 months' }, { value: '12', label: 'Last 12 months' }],
        prog.range, (v) => { prog.range = v; renderProgress(); })),
      field('Exercise', select(exerciseOptions(), prog.exerciseId, (v) => { prog.exerciseId = v; prog.variation = null; renderProgress(); })),
      field('Variation', select(varOptions, prog.variation, (v) => { prog.variation = v; renderProgress(); })),
      field('Metric', select(Object.entries(METRICS).map(([k, m]) => ({ value: k, label: m.label })), prog.metric, (v) => { prog.metric = v; renderProgress(); }))),
    h('div', { class: 'tiles' },
      tile('Sessions', String(sessions)),
      tile('Working sets', String(working.length)),
      tile('Best estimated 1RM', best ? fmtW(best.e1rmKg) : '–', best ? `${round(fromKg(best.weightKg, settings.unit), 1)} × ${best.reps}${best.rpe != null ? ' @ RPE ' + best.rpe : ''}, ${formatDate(best.date)}` : ''),
      tile('Heaviest set', heaviest ? fmtW(heaviest.weightKg) : '–', heaviest ? `× ${heaviest.reps ?? '?'}, ${formatDate(heaviest.date)}` : '')),
    h('section', { class: 'card' },
      h('h2', { text: `${metric.label}: ${ex.name}` }),
      h('p', { class: 'muted small', text: chartSubtitle(prog.metric) }),
      lineBox,
      tableToggle('line', () => seriesTable(series, fmtVal))),
    h('div', { class: 'two-col' },
      h('section', { class: 'card' },
        h('h2', { text: `Rep maxes: ${ex.name}` }),
        h('p', { class: 'muted small', text: 'Heaviest working set for each rep count in the selected range and variation.' }),
        repMaxTable(selRows, prog.variation === 'all' || prog.variation === 'split')),
      h('section', { class: 'card' },
        h('h2', { text: 'Bodyweight' }),
        bw.length ? bwBox : h('p', { class: 'empty', text: 'No bodyweight logged in this range.' }),
        bw.length ? tableToggle('bw', () => seriesTable([{ name: 'Bodyweight', points: bw }], (v) => `${round(v, 1)} ${settings.unit}`)) : null)),
    h('section', { class: 'card' },
      h('h2', { text: 'Working sets per week by category' }),
      h('p', { class: 'muted small', text: 'All exercises, warm-ups excluded.' }),
      weekBox,
      tableToggle('weekly', () => weeklyTable(weekly.weeks, catSeries))),
  );
  lineChart(lineBox, series, { zero: metric.zero, format: fmtVal, label: `${metric.label} of ${ex.name} over time` });
  stackedColumns(weekBox, weekly.weeks, catSeries, { label: 'Working sets per week by category' });
  if (bw.length) lineChart(bwBox, [{ name: 'Bodyweight', color: SERIES_VARS[0], points: bw }], { height: 200, format: (v) => `${round(v, 1)} ${settings.unit}`, label: 'Bodyweight over time' });
}

function chartSubtitle(metric) {
  return {
    e1rm: 'Best estimated one-rep max per session (Epley, adding reps in reserve from RPE or RIR). Warm-ups excluded.',
    top: 'Heaviest working set per session.',
    volume: 'Sum of weight × reps per session, warm-ups excluded.',
    reps: 'Total working reps per session.',
    sets: 'Number of working sets per session.',
    rpe: 'Average RPE of the working sets that have one.',
  }[metric];
}

function weeklyTable(weeks, series) {
  return h('div', { class: 'table-scroll' }, h('table', { class: 'data' },
    h('thead', {}, h('tr', {}, h('th', { text: 'Week of' }), series.map((s) => h('th', { class: 'r', text: s.name })), h('th', { class: 'r', text: 'Total' }))),
    h('tbody', {}, [...weeks].reverse().map((w) => h('tr', {}, h('td', { text: formatDate(w) }),
      series.map((s) => h('td', { class: 'r', text: String(s.values.get(w) || 0) })),
      h('td', { class: 'r', text: String(series.reduce((a, s) => a + (s.values.get(w) || 0), 0)) }))))));
}

function repMaxTable(rows, showVariation) {
  const rm = repMaxes(rows);
  if (!rm.length) return h('p', { class: 'empty', text: 'No weighted sets in this selection.' });
  return h('div', { class: 'table-scroll' }, h('table', { class: 'data' },
    h('thead', {}, h('tr', {}, h('th', { class: 'r', text: 'Reps' }), h('th', { class: 'r', text: 'Weight' }), h('th', { class: 'r', text: 'RPE' }),
      showVariation ? h('th', { text: 'Variation' }) : null, h('th', { text: 'Date' }))),
    h('tbody', {}, rm.map((r) => h('tr', {},
      h('td', { class: 'r', text: String(r.reps) }), h('td', { class: 'r', text: fmtW(r.weightKg) }), h('td', { class: 'r', text: r.rpe == null ? '–' : String(r.rpe) }),
      showVariation ? h('td', { text: r.variation || 'Standard' }) : null, h('td', { text: formatDate(r.date) }))))));
}

// Only a change of width needs new charts. Phones also fire resize when the keyboard or
// the address bar shows or hides; redrawing then made the page jump.
let resizeTimer;
let lastWidth = window.innerWidth;
window.addEventListener('resize', () => {
  if (window.innerWidth === lastWidth) return;
  lastWidth = window.innerWidth;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (currentView === 'progress' || currentView === 'rpe') VIEWS[currentView](); }, 150);
});

// ---------------------------------------------------------------------------
// Library: categories > exercises > variations. Renaming to an existing name merges.

function usage() {
  const ex = new Map();
  const vr = new Map();
  for (const w of state.workouts) for (const e of w.entries) {
    ex.set(e.exerciseId, (ex.get(e.exerciseId) || 0) + 1);
    if (e.variationId) vr.set(e.variationId, (vr.get(e.variationId) || 0) + 1);
  }
  return { ex, vr };
}

async function commit(changes) {
  await db.write(changes);
  const data = await db.loadAll();
  Object.assign(state, data);
}

function workoutsTouching(pred) {
  return state.workouts.filter((w) => w.entries.some(pred)).map((w) => structuredClone(w));
}

async function renameCategory(c) {
  const name = norm(await askPrompt('Rename category', c.name, { label: 'Name', hint: 'Using the name of another category merges the two.' }));
  if (!name || name === c.name) return;
  const target = findCategory(state, name);
  if (target && target.id !== c.id) {
    if (!(await askConfirm(`All exercises in "${c.name}" move to "${target.name}", and "${c.name}" is removed.`, { title: 'Merge categories?', ok: 'Merge' }))) return;
    const moved = state.exercises.filter((e) => e.categoryId === c.id).map((e) => ({ ...e, categoryId: target.id }));
    await commit({ put: { exercises: moved }, del: { categories: [c.id] } });
  } else await commit({ put: { categories: [{ ...c, name }] } });
  renderLibrary();
}

async function renameExercise(ex) {
  const name = norm(await askPrompt('Rename exercise', ex.name, { label: 'Name', hint: 'Using the name of another exercise merges the two (e.g. to fix a typo).' }));
  if (!name || name === ex.name) return;
  const target = findExercise(state, name);
  if (!target || target.id === ex.id) { await commit({ put: { exercises: [{ ...ex, name }] } }); renderLibrary(); return; }
  if (!(await askConfirm(`All logged sets and variations of "${ex.name}" move to "${target.name}", and "${ex.name}" is removed.`, { title: 'Merge exercises?', ok: 'Merge' }))) return;
  const putVars = [];
  const delVars = [];
  const remap = new Map();
  for (const v of state.variations.filter((x) => x.exerciseId === ex.id)) {
    const same = findVariation(state, target.id, v.name);
    if (same) { remap.set(v.id, same.id); delVars.push(v.id); } else putVars.push({ ...v, exerciseId: target.id });
  }
  const workouts = workoutsTouching((e) => e.exerciseId === ex.id);
  for (const w of workouts) for (const e of w.entries) {
    if (e.exerciseId !== ex.id) continue;
    e.exerciseId = target.id;
    if (remap.has(e.variationId)) e.variationId = remap.get(e.variationId);
  }
  await commit({ put: { variations: putVars, workouts }, del: { variations: delVars, exercises: [ex.id] } });
  if (prog.exerciseId === ex.id) prog.exerciseId = target.id;
  renderLibrary();
}

async function renameVariation(v) {
  const name = norm(await askPrompt('Rename variation', v.name, { label: 'Name', hint: 'Using the name of another variation of this exercise merges the two.' }));
  if (!name || name === v.name) return;
  const target = findVariation(state, v.exerciseId, name);
  if (!target || target.id === v.id) { await commit({ put: { variations: [{ ...v, name }] } }); renderLibrary(); return; }
  if (!(await askConfirm(`Sets logged as "${v.name}" become "${target.name}".`, { title: 'Merge variations?', ok: 'Merge' }))) return;
  const workouts = workoutsTouching((e) => e.variationId === v.id);
  for (const w of workouts) for (const e of w.entries) if (e.variationId === v.id) e.variationId = target.id;
  await commit({ put: { workouts }, del: { variations: [v.id] } });
  renderLibrary();
}

async function deleteVariation(v, used) {
  if (!(await askConfirm(used ? `It is used in ${used} logged exercise${used === 1 ? '' : 's'}; those become the standard variation.` : 'It has never been logged.', { title: `Delete ${v.name}?`, ok: 'Delete', danger: true }))) return;
  const workouts = workoutsTouching((e) => e.variationId === v.id);
  for (const w of workouts) for (const e of w.entries) if (e.variationId === v.id) e.variationId = null;
  await commit({ put: { workouts }, del: { variations: [v.id] } });
  renderLibrary();
}

async function addNamed(store, obj, exists) {
  const name = norm(await askPrompt(`New ${store === 'categories' ? 'category' : store.slice(0, -1)}`, '', { label: 'Name', ok: 'Add' }));
  if (!name) return;
  if (exists(name)) { await askAlert(`"${name}" already exists.`); return; }
  await commit({ put: { [store]: [{ id: uid(), name, createdAt: Date.now(), ...obj }] } });
  renderLibrary();
}

function blocksCard() {
  const blocks = [...state.blocks].sort((a, b) => b.startDate.localeCompare(a.startDate));
  const counts = new Map();
  state.workouts.forEach((w) => w.blockId && counts.set(w.blockId, (counts.get(w.blockId) || 0) + 1));
  const msg = h('p', { class: 'error', role: 'status' });
  return h('section', { class: 'card' },
    h('header', { class: 'card-head' },
      h('h2', { text: 'Training blocks' }),
      h('button', { class: 'small', text: '+ Block', onclick: async () => {
        const last = blocks[0];
        const start = last && last.weeks ? addDays(last.startDate, last.weeks * 7) : weekStart(todayISO());
        const b = { id: uid(), name: `Block ${state.blocks.length + 1}`, startDate: start, weeks: 4, deloadWeeks: [4], notes: '', createdAt: Date.now() };
        await commit({ put: { blocks: [b] } });
        await reassignWorkouts(b.id);
        renderLibrary();
      } })),
    h('p', { class: 'muted small', text: 'A block (mesocycle) runs from its start date for its number of weeks. Workouts in that time get the block and week number automatically; deload weeks are flagged. Saving a block re-numbers the workouts that fall into it.' }),
    blocks.length ? h('table', { class: 'lib blocks' },
      h('thead', {}, h('tr', {}, ['Name', 'Starts (Monday)', 'Weeks', 'Deload week(s)', 'Notes', 'Workouts', ''].map((t) => h('th', { text: t })))),
      h('tbody', {}, blocks.map((b) => {
        const inp = {
          name: h('input', { value: b.name, 'aria-label': 'Block name' }),
          start: h('input', { type: 'date', value: b.startDate, 'aria-label': 'Start date' }),
          weeks: h('input', { class: 'num tiny-num', value: b.weeks ?? '', placeholder: 'open', 'aria-label': 'Weeks' }),
          deload: h('input', { class: 'num', value: (b.deloadWeeks || []).join(', '), placeholder: 'e.g. 4', 'aria-label': 'Deload weeks' }),
          notes: h('input', { value: b.notes || '', placeholder: 'goal, focus, …', 'aria-label': 'Notes' }),
        };
        return h('tr', {},
          h('td', { 'data-label': 'Name', class: 'c-name' }, inp.name), h('td', { 'data-label': 'Starts' }, inp.start),
          h('td', { 'data-label': 'Weeks' }, inp.weeks), h('td', { 'data-label': 'Deload weeks' }, inp.deload),
          h('td', { 'data-label': 'Notes', class: 'c-notes' }, inp.notes),
          h('td', { class: 'r', 'data-label': 'Workouts', text: String(counts.get(b.id) || 0) }),
          h('td', { class: 'r nowrap c-actions' },
            h('button', { class: 'small', text: 'Save', onclick: async () => {
              const name = norm(inp.name.value);
              const weeks = parseNum(inp.weeks.value);
              const deloadWeeks = parseIntList(inp.deload.value);
              const other = findBlock(state, name);
              const problem = !name ? 'Give the block a name.'
                : other && other.id !== b.id ? `There is already a block called "${name}".`
                  : !/^\d{4}-\d{2}-\d{2}$/.test(inp.start.value) ? 'Pick a start date.'
                    : Number.isNaN(weeks) || (weeks != null && (!Number.isInteger(weeks) || weeks < 1)) ? 'Weeks must be a whole number (or empty for open-ended).'
                      : deloadWeeks == null ? 'Deload weeks: list week numbers separated by commas.' : null;
              if (problem) { msg.textContent = problem; return; }
              await commit({ put: { blocks: [{ ...b, name, startDate: inp.start.value, weeks, deloadWeeks, notes: norm(inp.notes.value) }] } });
              const n = await reassignWorkouts(b.id);
              toast(`Saved ${name}.${n ? ` ${n} workout${n === 1 ? '' : 's'} re-numbered.` : ''}`);
              renderLibrary();
            } }),
            h('button', { class: 'small ghost danger', text: 'Delete', onclick: async () => {
              const n = counts.get(b.id) || 0;
              if (!(await askConfirm(n ? `Its ${n} workouts stay, without a block.` : 'No workouts belong to it.', { title: `Delete ${b.name}?`, ok: 'Delete', danger: true }))) return;
              const workouts = state.workouts.filter((w) => w.blockId === b.id).map((w) => ({ ...w, blockId: null, blockWeek: null, deload: false }));
              await commit({ put: { workouts }, del: { blocks: [b.id] } });
              renderLibrary();
            } })));
      }))) : h('p', { class: 'empty', text: 'No blocks yet. Add one here or from the block menu when logging.' }),
    msg);
}

/** Re-derive block, week and deload for workouts in or falling into a block. Returns how many changed. */
async function reassignWorkouts(blockId) {
  const changed = [];
  for (const w of state.workouts) {
    const r = blockFor(state.blocks, w.date);
    if (w.blockId !== blockId && r?.block.id !== blockId) continue;
    const next = { blockId: r ? r.block.id : null, blockWeek: r ? r.week : null, deload: r ? r.deload : false };
    if (next.blockId !== w.blockId || next.blockWeek !== w.blockWeek || next.deload !== !!w.deload) changed.push({ ...w, ...next });
  }
  if (changed.length) await commit({ put: { workouts: changed } });
  return changed.length;
}

function renderLibrary() {
  const view = $view();
  const use = usage();
  const cats = [...state.categories].sort(sortByName);
  fill(view,
    h('div', { class: 'view-head' }, h('h1', { text: 'Library' }),
      h('div', { class: 'actions' }, h('button', { text: '+ Category', onclick: () => addNamed('categories', {}, (n) => findCategory(state, n)) }))),
    blocksCard(),
    h('h2', { class: 'section-title', text: 'Exercises' }),
    h('p', { class: 'muted', text: 'Exercises belong to a category; variations (seated, dumbbell, pause, …) belong to an exercise. New ones are also created automatically when you log them. Renaming something to a name that already exists merges the two.' }),
    !cats.length ? h('p', { class: 'empty', text: 'Nothing here yet.' }) : null,
    cats.map((c) => {
      const exercises = state.exercises.filter((e) => e.categoryId === c.id).sort(sortByName);
      return h('section', { class: 'card lib-cat' },
        h('header', {},
          h('h2', { text: c.name }),
          h('div', { class: 'actions' },
            h('button', { class: 'small ghost', text: 'Rename', onclick: () => renameCategory(c) }),
            h('button', { class: 'small ghost', text: '+ Exercise', onclick: () => addNamed('exercises', { categoryId: c.id }, (n) => findExercise(state, n)) }),
            !exercises.length ? h('button', { class: 'small ghost danger', text: 'Delete', onclick: async () => {
              await commit({ del: { categories: [c.id] } }); renderLibrary();
            } }) : null)),
        exercises.length ? h('table', { class: 'lib' }, h('tbody', {}, exercises.map((ex) => {
          const vars = state.variations.filter((v) => v.exerciseId === ex.id).sort(sortByName);
          const used = use.ex.get(ex.id) || 0;
          return h('tr', {},
            h('td', {}, h('strong', { text: ex.name }), h('div', { class: 'muted small', text: used ? `logged ${used}×` : 'never logged' })),
            h('td', { class: 'vars' },
              vars.map((v) => h('span', { class: 'chip var' },
                h('button', { class: 'link', title: 'Rename or merge', text: v.name, onclick: () => renameVariation(v) }),
                h('button', { class: 'icon tiny', title: `Delete ${v.name}`, 'aria-label': `Delete variation ${v.name}`, text: '✕', onclick: () => deleteVariation(v, use.vr.get(v.id) || 0) }))),
              h('button', { class: 'small ghost', text: '+ Variation', onclick: () => addNamed('variations', { exerciseId: ex.id }, (n) => findVariation(state, ex.id, n)) })),
            h('td', { class: 'r nowrap' },
              select(cats.map((x) => ({ value: x.id, label: x.name })), ex.categoryId, async (v) => {
                await commit({ put: { exercises: [{ ...ex, categoryId: v }] } }); renderLibrary();
              }, { 'aria-label': `Category of ${ex.name}`, class: 'small' }),
              h('button', { class: 'small ghost', text: 'Rename', onclick: () => renameExercise(ex) }),
              h('button', { class: 'small ghost danger', text: 'Delete', disabled: used > 0, title: used ? 'Logged exercises cannot be deleted. Rename it to another exercise to merge instead.' : undefined,
                onclick: async () => {
                  if (!(await askConfirm('It has never been logged.', { title: `Delete ${ex.name}?`, ok: 'Delete', danger: true }))) return;
                  await commit({ del: { exercises: [ex.id], variations: vars.map((v) => v.id) } }); renderLibrary();
                } })));
        }))) : h('p', { class: 'muted small', text: 'No exercises in this category.' }));
    }),
  );
}

// ---------------------------------------------------------------------------
// Data: export, import, settings

function exportCSV() {
  const csv = csvText();
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = h('a', { href: url, download: `exercise-log-${todayISO()}.csv` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  settings.lastExport = Date.now();
  saveSettings();
  renderBanner();
  if (currentView === 'data') renderData();
}

function csvText() {
  return toCSV(CSV_COLUMNS, flattenRows(state).map(rowToRecord));
}

async function copyCSV() {
  try {
    await navigator.clipboard.writeText(csvText());
    settings.lastExport = Date.now();
    saveSettings();
    renderBanner();
    toast('CSV copied. Paste it into a text file and save it as exercise-log.csv.');
  } catch {
    toast('Copying was blocked by the browser. Use Download CSV instead.');
  }
}

async function importNamed(named, mode, { demo = false } = {}) {
  const lib = mode === 'replace'
    ? { categories: [], exercises: [], variations: [], blocks: [] }
    : { categories: [...state.categories], exercises: [...state.exercises], variations: [...state.variations], blocks: [...state.blocks] };
  const knownBlocks = new Set(lib.blocks.map((b) => b.id));
  const workouts = named.map((n) => {
    const { workout } = resolveNamedWorkout(n, lib);
    workout.createdAt = Date.now();
    return workout;
  });
  // Blocks that only exist in the file: work out start, length and deload weeks from its workouts.
  lib.blocks = lib.blocks.map((b) => (knownBlocks.has(b.id) ? b : inferBlockShape(b, workouts)));
  const existing = new Set(state.workouts.map((w) => w.id));
  const replaced = mode === 'replace' ? 0 : workouts.filter((w) => existing.has(w.id)).length;
  const put = demo ? tagAllAsDemo({ ...lib, workouts }) : { ...lib, workouts };
  await db.write({ clear: mode === 'replace' ? db.STORES : [], put });
  Object.assign(state, await db.loadAll());
  return { added: workouts.length - replaced, replaced };
}

async function importCSVText(text, mode) {
  const records = parseCSVObjects(text);
  if (!records.length) throw new Error('The file has no data rows.');
  const missing = ['date', 'exercise'].filter((c) => !(c in records[0]));
  if (missing.length) throw new Error(`The file has no ${missing.join(' or ')} column. Is it an export from this app?`);
  const { workouts, errors } = recordsToNamedWorkouts(records);
  if (errors.length) {
    const more = errors.length > 15 ? [`…and ${errors.length - 15} more`] : [];
    throw new Error('Nothing was imported. Problems found:\n' + [...errors.slice(0, 15), ...more].join('\n'));
  }
  return importNamed(workouts, mode);
}

/** Delete everything and go back to the welcome screen (demo data or start clean). */
async function resetAll() {
  const own = state.workouts.filter((w) => !w.demo).length;
  if (!own) {
    const ok = await askConfirm('Everything stored in the app is removed and you start from the welcome screen.',
      { title: 'Reset the app?', ok: 'Reset', danger: true });
    if (!ok) return;
  } else {
    // Asking for a typed word, because this deletes workouts the user logged.
    const answer = await askPrompt('Delete all your data?', '', {
      message: `This deletes ${state.workouts.length} workouts, all blocks and the whole library from this browser. Download a CSV first if you want a backup.`,
      label: 'Type DELETE to confirm', ok: 'Delete everything',
    });
    if (answer?.trim().toUpperCase() !== 'DELETE') return;
  }
  await db.write({ clear: db.STORES });
  Object.assign(state, { categories: [], exercises: [], variations: [], blocks: [], workouts: [] });
  Object.assign(settings, { lastExport: null, onboarded: false });
  saveSettings();
  draft = newDraft();
  local.remove(DRAFT_KEY);
  toast('All data was removed.');
  if (location.hash !== '#log') location.hash = '#log'; else route();
}

/**
 * Remove only the demo data: demo workouts, and the demo blocks, categories, exercises
 * and variations that none of the user's own workouts use. The user's workouts stay.
 */
async function removeDemo() {
  const del = demoRemoval(state);
  const own = state.workouts.length - del.workouts.length;
  const ok = await askConfirm(own
    ? `The ${del.workouts.length} demo workouts are removed, with the demo blocks and exercises your own workouts don't use. Your ${own} own workout${own === 1 ? '' : 's'} stay.`
    : 'The demo workouts, blocks and exercises are removed. Afterwards you can start clean or load the demo again.',
  { title: 'Remove the demo data?', ok: 'Remove demo data', danger: true });
  if (!ok) return;
  await db.write({ del });
  Object.assign(state, await db.loadAll());
  if (draft.id && !state.workouts.some((w) => w.id === draft.id)) { draft = newDraft(); local.remove(DRAFT_KEY); }
  if (!state.workouts.length) { Object.assign(settings, { lastExport: null, onboarded: false }); saveSettings(); }
  toast('The demo data was removed.');
  if (!state.workouts.length && location.hash !== '#log') location.hash = '#log'; else route();
}

async function loadDemo() {
  fill($view(), h('div', { class: 'welcome-screen' }, h('p', { class: 'loading', text: 'Creating a year of workouts…' })));
  await new Promise((r) => setTimeout(r, 30)); // let the message paint
  await importNamed(demoWorkouts(), 'replace', { demo: true });
  Object.assign(settings, { onboarded: true, lastExport: null });
  saveSettings();
  draft = newDraft();
  local.remove(DRAFT_KEY);
  toast(`Loaded ${state.workouts.length} made-up workouts.`);
  if (location.hash !== '#progress') location.hash = '#progress'; else route();
}

// ---------------------------------------------------------------------------
// Welcome screen: shown on the log page until there is data or a choice was made.

const needsWelcome = () => !state.workouts.length && !settings.onboarded && !draft.dirty;

function renderWelcome() {
  const choose = (cls, title, text, points, button) => h('section', { class: `choice ${cls}` },
    h('h2', { text: title }), h('p', { text }),
    points ? h('ul', {}, points.map((p) => h('li', { text: p }))) : null,
    button);
  fill($view(), h('div', { class: 'welcome-screen' },
    h('img', { src: 'icons/icon.svg', alt: '', width: 56, height: 56, class: 'welcome-icon' }),
    h('h1', { text: 'Exercise Tracker' }),
    h('p', { class: 'lead', text: 'Log workouts from the training notebook, follow RPE and strength across mesocycles, and export everything as CSV for pandas.' }),
    h('div', { class: 'choices' },
      choose('demo', 'Explore with demo data', 'Fill the app with a made-up year of training to see every chart and table in use.', [
        '12 mesocycles: hypertrophy, strength and peaking, each ending in a deload',
        '4 workouts a week, 14 exercises with variations',
        'Prescribed and actual RPE on every set, bodyweight, session RPE',
      ], h('button', { class: 'primary', text: 'Load demo data', onclick: loadDemo })),
      choose('clean', 'Start with an empty log', 'Go straight to entering your own workouts. You can still load the demo later under Data.', null,
        h('button', { text: 'Start clean', onclick: () => { settings.onboarded = true; saveSettings(); route(); } }))),
    h('p', { class: 'muted small center' }, 'Have a CSV export from another device? ',
      h('a', { href: '#data', text: 'Import it under Data' }), '. Everything stays in this browser; nothing is uploaded.')));
}

async function renderData() {
  const view = $view();
  const rows = flattenRows(state);
  let importMode = 'merge';
  let persisted = null;
  const demoCount = state.workouts.filter((w) => w.demo).length;
  const hasDemo = demoCount > 0;
  try { persisted = await navigator.storage?.persisted?.(); } catch { /* unsupported */ }
  if (currentView !== 'data') return; // the user moved on while we waited: don't draw over the new page
  const result = h('div', { role: 'status' });
  const fileInput = h('input', { type: 'file', accept: '.csv,text/csv' });

  fill(view,
    h('h1', { text: 'Data' }),
    h('section', { class: 'card' },
      h('h2', { text: 'Export' }),
      h('p', { text: `${state.workouts.length} workouts, ${rows.length} sets. ` + (settings.lastExport ? `Last export: ${new Date(settings.lastExport).toLocaleString('en-GB')}.` : 'Never exported.') }),
      h('div', { class: 'actions' },
        h('button', { class: 'primary', text: 'Download CSV', disabled: !rows.length, onclick: exportCSV }),
        h('button', { text: 'Copy CSV', disabled: !rows.length, title: 'For when downloads are blocked: paste into a text file and save it as .csv', onclick: copyCSV })),
      h('p', { class: 'muted', text: 'One row per set. The file is also your backup: import it here to restore the data or move it to another browser.' }),
      h('details', {}, h('summary', { text: 'Columns and a pandas starter' }),
        h('pre', {}, h('code', { text: PANDAS_SNIPPET })),
        h('p', { class: 'muted small', text: 'weight_kg, volume_kg and e1rm_kg are always in kg so pounds and kilos can be mixed. Blank cells are missing values. Warm-up sets have set_type "warmup".' }))),
    h('section', { class: 'card' },
      h('h2', { text: 'Import CSV' }),
      fileInput,
      h('div', { class: 'radio-row' },
        h('label', {}, h('input', { type: 'radio', name: 'mode', value: 'merge', checked: true, onchange: () => (importMode = 'merge') }),
          ' Add to my data (a workout with the same workout_id is replaced)'),
        h('label', {}, h('input', { type: 'radio', name: 'mode', value: 'replace', onchange: () => (importMode = 'replace') }),
          ' Replace all my data with the file')),
      h('button', { text: 'Import', onclick: async () => {
        const file = fileInput.files[0];
        if (!file) { result.replaceChildren(h('p', { class: 'error', text: 'Choose a CSV file first.' })); return; }
        if (importMode === 'replace' && state.workouts.length && !(await askConfirm('Everything currently stored in this browser is replaced by the contents of the file.', { title: 'Replace all data?', ok: 'Replace', danger: true }))) return;
        try {
          const r = await importCSVText(await file.text(), importMode);
          toast(`Imported: ${r.added} new workout${r.added === 1 ? '' : 's'}, ${r.replaced} updated.`);
          renderData(); renderBanner();
        } catch (err) {
          result.replaceChildren(h('pre', { class: 'error', text: err.message }));
        }
      } }),
      result),
    h('section', { class: 'card' },
      h('h2', { text: 'Settings' }),
      field('Default weight unit', select(UNITS.map((u) => ({ value: u, label: u })), settings.unit, (v) => {
        settings.unit = v; saveSettings(); toast(`New exercises default to ${v}; charts show ${v}.`);
      }), 'narrow'),
      h('p', { class: 'field-label', text: 'Extra columns in the set table' }),
      h('div', { class: 'checks' }, Object.entries(OPTIONAL_LABELS).map(([k, label]) => h('label', {},
        h('input', { type: 'checkbox', checked: settings.columns[k], onchange: (ev) => { settings.columns[k] = ev.target.checked; saveSettings(); } }),
        ' ' + label))),
      h('p', { class: 'muted small', text: 'A column is always shown when a set has a value in it.' })),
    h('section', { class: 'card' },
      h('h2', { text: 'Storage' }),
      h('p', { text: 'All data stays in this browser on this device: nothing is uploaded. Clearing the browser\'s site data deletes it, so export a CSV now and then.' }),
      h('p', { class: 'muted small', text: 'Phone and laptop each keep their own copy; they do not sync. To move workouts across, download the CSV on one device and import it on the other with "Add to my data": workouts that already exist there are updated, new ones are added.' }),
      h('p', { class: 'muted small', text: 'On a phone, "Add to Home Screen" (Safari share menu, or the Chrome menu) installs the app: it then opens full screen, works offline, and iOS no longer clears its data after a week without visits.' }),
      h('p', {}, 'Protected from automatic clean-up: ', h('strong', { text: persisted == null ? 'unknown' : persisted ? 'yes' : 'no' }), ' ',
        persisted === false ? h('button', { class: 'small', text: 'Ask the browser to keep it', onclick: async () => {
          const ok = await db.requestPersistence();
          toast(ok ? 'The browser will keep the data.' : 'The browser declined. Regular CSV backups are the safe option.');
          renderData();
        } }) : null)),
    h('section', { class: 'card' },
      h('h2', { text: 'Demo data and reset' }),
      hasDemo ? h('p', {}, `The app holds ${demoCount} made-up demo workouts. `,
        h('button', { class: 'small', text: 'Remove demo data', onclick: removeDemo }), ' ',
        h('span', { class: 'muted', text: 'Your own workouts and anything they use stay.' }))
        : !state.workouts.length ? h('p', {}, 'Want to see the app in use? ',
          h('button', { class: 'small', text: 'Load demo data', onclick: loadDemo }), ' ', h('span', { class: 'muted', text: 'A made-up year of training.' })) : null,
      h('p', { class: 'muted small', text: 'Reset deletes everything in this browser (workouts, blocks, library) and shows the welcome screen again, where you can start clean or load the demo.' }),
      h('button', { class: 'danger', text: 'Reset all data…', disabled: !state.workouts.length && !state.exercises.length && !state.blocks.length, onclick: resetAll })),
  );
}

const PANDAS_SNIPPET = `import pandas as pd

df = pd.read_csv("exercise-log.csv", parse_dates=["date"])
work = df[df.set_type != "warmup"]

# Best estimated 1RM per session, all OHP variations together
ohp = work[work.exercise == "OHP"]
ohp.groupby("date").e1rm_kg.max().plot()

# ...or one line per variation
ohp.fillna({"variation": "Standard"}).pivot_table(
    index="date", columns="variation", values="e1rm_kg", aggfunc="max").plot(marker="o")

# RPE vs prescription, per block and week of the block
work.pivot_table(index="block_week", columns="block", values="rpe_vs_target", aggfunc="mean")

# Fatigue within a workout: average RPE by working set number, per exercise
work.groupby(["exercise", "working_set_no"]).rpe.mean().unstack()

# Harder/easier than expected per session (positive = harder)
work.groupby("date").rpe_vs_expected.mean().rolling(3).mean().plot()

# Columns:
# ${CSV_COLUMNS.join(', ')}`;

// ---------------------------------------------------------------------------
// Start

// Last resort for failed writes (storage full, a private window, …): every action writes
// to the database before it changes what is on screen, so the screen still matches what
// is stored. Say so instead of failing silently.
window.addEventListener('unhandledrejection', (ev) => {
  toast(`Something went wrong (${ev.reason?.message || ev.reason}). If you were saving or deleting, it did not happen.`, null, 10000);
});

db.setBlockedHandler(() => fill($view(), h('div', { class: 'card' },
  h('h2', { text: 'Finishing an update' }),
  h('p', { text: 'The app is still open in another tab or window with an older version. Close it, and this page continues on its own.' }))));

async function start() {
  Object.assign(state, await db.loadAll()); // falls back to memory when the browser blocks storage
  // Before demo data was tagged, settings.demo meant "all of it is demo".
  if ('demo' in settings) {
    if (settings.demo && !state.workouts.some((w) => w.demo)) {
      const tagged = tagLegacyDemo(state);
      if (tagged) { await db.write({ put: tagged }); Object.assign(state, await db.loadAll()); }
      // Otherwise workouts were added since and the demo part can't be told apart:
      // it is all treated as the user's own (full reset asks for DELETE).
    }
    delete settings.demo;
    saveSettings();
  }
  // Flags about data that is no longer there (storage blocked, or cleared by the browser) are stale.
  if (!db.isPersistent()) settings.onboarded = false;
  if (state.workouts.length) db.requestPersistence().catch(() => {});
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('./sw.js').catch(() => { /* offline support is optional */ });
  }
  window.addEventListener('hashchange', route);
  route();
}

start();
