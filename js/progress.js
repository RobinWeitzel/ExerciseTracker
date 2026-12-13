// The Progress page: estimated 1RM and other metrics for one exercise over time,
// rep maxes, bodyweight, and working sets per week by category.
import { flattenRows, formatDate, fromKg, round } from './model.js';
import { $view, field, fill, h, OTHER_COLOR, rangeFrom, select, SERIES_VARS, seriesTable, sortByCreated, tile } from './ui.js';
import { bodyweightSeries, dailyMetric, filterRows, METRICS, repMaxes, weeklySetsByCategory } from './analysis.js';
import { formatTick, lineChart, stackedColumns } from './charts.js';
import { exerciseOptions, fmtW, settings, state } from './store.js';

export const prog = { range: 'all', exerciseId: null, variation: 'all', metric: 'e1rm', tables: {} };
export function renderProgress() {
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
