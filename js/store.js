// Shared by all pages: the data (loaded from IndexedDB once, then written through),
// the settings, and small helpers. Pages ask for a re-render with route(); app.js
// provides it, so no page has to import app.js.
import * as db from './db.js';
import { fromKg, round } from './model.js';
import { sortByName } from './ui.js';


export const state = { categories: [], exercises: [], variations: [], blocks: [], workouts: [] };
const SETTINGS_KEY = 'et.settings';
const DEFAULT_COLUMNS = { target: true, rir: false, rest: false, tempo: false, duration: false, distance: false, notes: true };
// localStorage can be missing or throw (private windows, embedded previews): never let that break the app.
export const local = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* not available */ } },
  remove(k) { try { localStorage.removeItem(k); } catch { /* not available */ } },
};
export const settings = (() => {
  let saved = {};
  try { saved = JSON.parse(local.get(SETTINGS_KEY) || '{}'); } catch { /* ignore */ }
  return { unit: 'kg', lastExport: null, onboarded: false, ...saved, columns: { ...DEFAULT_COLUMNS, ...(saved.columns || {}) } };
})();
export const saveSettings = () => local.set(SETTINGS_KEY, JSON.stringify(settings));

export const OPTIONAL_LABELS = {
  target: 'Target RPE (prescribed by the program)', rir: 'RIR (reps in reserve)', rest: 'Rest time', tempo: 'Tempo', duration: 'Duration (timed sets, cardio)',
  distance: 'Distance (carries, cardio)', notes: 'Notes per set',
};

export const fmtW = (kg) => (kg == null ? '–' : `${round(fromKg(kg, settings.unit), 1)} ${settings.unit}`);

export function exerciseOptions() {
  return [...state.categories].sort(sortByName).map((c) => ({
    group: c.name,
    options: state.exercises.filter((e) => e.categoryId === c.id).sort(sortByName).map((e) => ({ value: e.id, label: e.name })),
  })).filter((g) => g.options.length);
}

export function blockLabel(blockId, week, deload) {
  const b = state.blocks.find((x) => x.id === blockId);
  if (!b) return '';
  return `${b.name}${week ? ` · week ${week}` : ''}${deload ? ' · deload' : ''}`;
}

/** Write changes, then reload everything so state matches what is stored. */
export async function commit(changes) {
  await db.write(changes);
  const data = await db.loadAll();
  Object.assign(state, data);
}

/** Which page is showing ('log', 'history', …). Set by the router. */
export const nav = { view: 'log' };
let router = () => {};
export function setRouter(fn) { router = fn; }
/** Re-render the page for the current URL. */
export const route = () => router();
