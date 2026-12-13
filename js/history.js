// The History page: workouts grouped by week, with Edit, Repeat and Delete (with Undo).
import * as db from './db.js';
import { formatDate, summarizeSets, weekStart } from './model.js';
import { $view, askConfirm, field, fill, h, select, toast } from './ui.js';
import { blockLabel, exerciseOptions, nav, state } from './store.js';
import { clearDraft, draft, draftFromWorkout, setDraft } from './log.js';

let historyFilter = '';
let historyLimit = 30;

export function renderHistory() {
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
            setDraft(draftFromWorkout(w, true)); location.hash = '#log';
          } }),
        h('button', { class: 'small ghost danger', text: 'Delete', onclick: async () => {
          await db.write({ del: { workouts: [w.id] } });
          state.workouts = state.workouts.filter((x) => x.id !== w.id);
          // If this workout is open in the editor, close it there too: saving the editor
          // would otherwise write the deleted workout back. Undo reopens it, edits included.
          const editing = draft.id === w.id ? draft : null;
          if (editing) clearDraft();
          renderHistory();
          toast(`Deleted the workout of ${formatDate(w.date)}.`, { label: 'Undo', onclick: async () => {
            await db.write({ put: { workouts: [w] } });
            state.workouts.push(w);
            if (editing && !draft.dirty) setDraft(editing);
            if (nav.view === 'history') renderHistory();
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
