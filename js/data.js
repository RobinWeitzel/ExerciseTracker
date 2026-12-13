// The Data page (CSV export and import, settings, storage, demo data and reset),
// and the banner at the top of every page.
import * as db from './db.js';
import { CSV_COLUMNS, demoRemoval, flattenRows, inferBlockShape, recordsToNamedWorkouts, resolveNamedWorkout, rowToRecord, tagAllAsDemo, todayISO, UNITS } from './model.js';
import { $view, askConfirm, askPrompt, field, fill, h, select, toast } from './ui.js';
import { parseCSVObjects, toCSV } from './csv.js';
import { demoWorkouts } from './demo.js';
import { nav, OPTIONAL_LABELS, route, saveSettings, settings, state } from './store.js';
import { clearDraft, draft } from './log.js';

/** Banner at the top: storage blocked, demo data loaded, or a CSV backup is due. */
export function renderBanner() {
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
  if (nav.view === 'data') renderData();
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
  clearDraft();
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
  if (draft.id && !state.workouts.some((w) => w.id === draft.id)) clearDraft();
  if (!state.workouts.length) { Object.assign(settings, { lastExport: null, onboarded: false }); saveSettings(); }
  toast('The demo data was removed.');
  if (!state.workouts.length && location.hash !== '#log') location.hash = '#log'; else route();
}

export async function loadDemo() {
  fill($view(), h('div', { class: 'welcome-screen' }, h('p', { class: 'loading', text: 'Creating a year of workouts…' })));
  await new Promise((r) => setTimeout(r, 30)); // let the message paint
  await importNamed(demoWorkouts(), 'replace', { demo: true });
  Object.assign(settings, { onboarded: true, lastExport: null });
  saveSettings();
  clearDraft();
  toast(`Loaded ${state.workouts.length} made-up workouts.`);
  if (location.hash !== '#progress') location.hash = '#progress'; else route();
}

export async function renderData() {
  const view = $view();
  const rows = flattenRows(state);
  let importMode = 'merge';
  let persisted = null;
  const demoCount = state.workouts.filter((w) => w.demo).length;
  const hasDemo = demoCount > 0;
  try { persisted = await navigator.storage?.persisted?.(); } catch { /* unsupported */ }
  if (nav.view !== 'data') return; // the user moved on while we waited: don't draw over the new page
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
