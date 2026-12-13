// The Library page: training blocks, and categories > exercises > variations.
// Renaming something to an existing name merges the two.
import { addDays, blockFor, findBlock, findCategory, findExercise, findVariation, norm, parseIntList, parseNum, todayISO, uid, weekStart } from './model.js';
import { $view, askAlert, askConfirm, askPrompt, fill, h, select, sortByName, toast } from './ui.js';
import { commit, state } from './store.js';
import { prog } from './progress.js';

function usage() {
  const ex = new Map();
  const vr = new Map();
  for (const w of state.workouts) for (const e of w.entries) {
    ex.set(e.exerciseId, (ex.get(e.exerciseId) || 0) + 1);
    if (e.variationId) vr.set(e.variationId, (vr.get(e.variationId) || 0) + 1);
  }
  return { ex, vr };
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

export function renderLibrary() {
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
