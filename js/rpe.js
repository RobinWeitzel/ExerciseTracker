// The RPE page: planned vs actual, fatigue within a workout, RPE-based strength
// signals over time, and mesocycle (block) comparisons.
import { flattenRows, formatDate, fromKg, round, addDays } from './model.js';
import {
  rpeSummary, targetCalibration, deviationByExercise, perSession, fatigueCurve, rpeDrift, orderEffect,
  loadOptions, chooseLoad, rpeAtLoad, weightAtRpe, WAVE_METRICS, blockWave, blockSummary, rpeDistribution,
  weeklySetsByCategory, weeklySessionLoad, withRpe, MIN_N, HARD_SET_RPE,
} from './analysis.js';
import { lineChart, categoryLine, stackedColumns } from './charts.js';
import { h, $view, fill, field, select, sortByName, sortByCreated, SERIES_VARS, OTHER_COLOR, rangeFrom, tile, seriesTable } from './ui.js';

const rf = { range: 'all', blockId: 'all', exerciseId: 'all', variation: 'all', wave: 'rpe', loadMode: 'rpeAtLoad', load: null, reps: 5, maxRpe: 8, tables: {} };

const one = (v) => (v == null ? '–' : round(v, 1).toFixed(1));
export const signed = (v) => (v == null ? '–' : Math.abs(v) < 0.05 ? '±0.0' : (v > 0 ? '+' : '−') + Math.abs(v).toFixed(1));
const pct = (v) => (v == null ? '–' : `${Math.round(v * 100)}%`);

export function renderRpe({ state, settings }) {
  const view = $view();
  const all = flattenRows(state);
  if (!withRpe(all).length) {
    fill(view, h('h1', { text: 'RPE' }), h('p', { class: 'empty' }, 'No sets with an RPE yet. ', h('a', { href: '#log', text: 'Log a workout' }), ' or load demo data under Data.'));
    return;
  }
  const unit = settings.unit;
  const fmtW = (kg) => `${round(fromKg(kg, unit), 1)} ${unit}`;

  // ---- filters
  const exercise = state.exercises.find((e) => e.id === rf.exerciseId);
  if (!exercise) rf.exerciseId = 'all';
  const variations = exercise ? state.variations.filter((v) => v.exerciseId === exercise.id).sort(sortByCreated) : [];
  if (!['all', 'none'].includes(rf.variation) && !variations.some((v) => v.id === rf.variation)) rf.variation = 'all';
  if (rf.blockId !== 'all' && !state.blocks.some((b) => b.id === rf.blockId)) rf.blockId = 'all';

  const from = rangeFrom(rf.range);
  const sel = all.filter((r) => (!from || r.date >= from)
    && (rf.blockId === 'all' || r.blockId === rf.blockId)
    && (!exercise || r.exerciseId === exercise.id)
    && (rf.variation === 'all' || r.variationId === (rf.variation === 'none' ? null : rf.variation)));
  const subject = exercise ? `${exercise.name}${rf.variation === 'all' ? '' : ` (${rf.variation === 'none' ? 'Standard' : variations.find((v) => v.id === rf.variation)?.name})`}` : 'all exercises';

  const sum = rpeSummary(sel);
  const exOptions = [...state.categories].sort(sortByName).map((c) => ({
    group: c.name,
    options: state.exercises.filter((e) => e.categoryId === c.id).sort(sortByName).map((e) => ({ value: e.id, label: e.name })),
  })).filter((g) => g.options.length);
  const blocksByStart = [...state.blocks].sort((a, b) => a.startDate.localeCompare(b.startDate));

  const boxes = {};
  const box = (id) => (boxes[id] = h('div'));
  const tableToggle = (id, build) => h('details', { class: 'table-view', open: !!rf.tables[id], ontoggle: (ev) => { rf.tables[id] = ev.target.open; } },
    h('summary', { text: 'Show as table' }), build());
  const rerender = () => renderRpe({ state, settings });

  // ---- planned vs actual
  const planned = withRpe(sel).filter((r) => r.targetRpe != null);
  const devSeries = [{ name: 'RPE vs target', color: SERIES_VARS[0], points: perSession(planned, (r) => r.rpe - r.targetRpe) }];
  const calib = targetCalibration(sel);
  const byEx = exercise ? [] : deviationByExercise(sel);

  // ---- within a workout
  const curve = fatigueCurve(sel);
  const curveCats = curve.filter((c) => c.n >= MIN_N).map((c) => ({ key: c.setNo, label: `Set ${c.setNo}`, title: `Working set ${c.setNo}` }));
  const curveSeries = [
    { name: 'Actual RPE', color: SERIES_VARS[0], values: new Map(curve.filter((c) => c.n >= MIN_N).map((c) => [c.setNo, { value: c.avgRpe, n: c.n }])) },
    { name: 'Target RPE', color: SERIES_VARS[1], values: new Map(curve.filter((c) => c.nTarget >= MIN_N).map((c) => [c.setNo, { value: c.avgTarget, n: c.nTarget }])) },
  ];
  const drift = [{ name: 'RPE drift', color: SERIES_VARS[0], points: rpeDrift(sel) }];
  const order = orderEffect(sel);

  // ---- over time
  const expected = [{ name: 'RPE vs expected', color: SERIES_VARS[0], points: perSession(withRpe(sel).filter((r) => r.rpeVsExpected != null), (r) => r.rpeVsExpected) }];
  const loads = exercise ? loadOptions(sel) : [];
  // The choice is kept per page, not per exercise: reset it when this exercise doesn't offer it
  // (otherwise switching to e.g. Plank, which has no repeated weight × reps, crashed the page).
  if (exercise) rf.load = chooseLoad(loads, rf.load);
  const repOptions = [...new Set(withRpe(sel).filter((r) => r.weightKg > 0 && r.reps).map((r) => r.reps))].sort((a, b) => a - b);
  if (repOptions.length && !repOptions.includes(rf.reps)) rf.reps = repOptions.includes(5) ? 5 : repOptions[0];
  let loadSeries = [];
  let loadFmt = one;
  if (exercise) {
    const l = loads.find((x) => x.key === rf.load);
    if (rf.loadMode === 'rpeAtLoad' && l) {
      loadSeries = [{ name: `RPE at ${fmtW(l.weightKg)} × ${l.reps}`, color: SERIES_VARS[0], points: rpeAtLoad(sel, l.weightKg, l.reps) }];
    } else if (rf.loadMode === 'weightAtRpe') {
      loadFmt = (v) => `${round(v, 1)} ${unit}`;
      loadSeries = [{ name: `Heaviest × ${rf.reps} at RPE ≤ ${rf.maxRpe}`, color: SERIES_VARS[0], points: weightAtRpe(sel, rf.reps, rf.maxRpe).map((p) => ({ ...p, value: fromKg(p.value, unit) })) }];
    }
  }

  // ---- mesocycles (the block filter is ignored here so blocks can be compared)
  const waveRows = all.filter((r) => (!from || r.date >= from) && (!exercise || r.exerciseId === exercise.id)
    && (rf.variation === 'all' || r.variationId === (rf.variation === 'none' ? null : rf.variation)));
  const waveMetric = WAVE_METRICS[rf.wave];
  const wave = blockWave(waveRows, rf.wave);
  const shownBlocks = blocksByStart.filter((b) => wave.has(b.id) && wave.get(b.id).size).slice(-8);
  const maxWeek = Math.max(0, ...shownBlocks.flatMap((b) => [...wave.get(b.id).keys()]));
  const waveCats = Array.from({ length: maxWeek }, (_, i) => {
    const wk = i + 1;
    const deload = shownBlocks.some((b) => wave.get(b.id).get(wk)?.deload);
    return { key: wk, label: deload ? `W${wk} (deload)` : `W${wk}`, title: `Week ${wk}${deload ? ' (deload in at least one block)' : ''}` };
  });
  const waveSeries = shownBlocks.map((b, i) => ({
    name: b.name, color: SERIES_VARS[i],
    values: new Map([...wave.get(b.id).entries()].map(([wk, v]) => [wk, { value: waveMetric.weight ? fromKg(v.value, unit) : v.value, n: v.n }])),
  }));
  const waveFmt = waveMetric.signed ? signed : waveMetric.weight ? (v) => `${round(v, 1)} ${unit}` : rf.wave === 'hard' ? (v) => String(round(v, 1)) : one;
  const summaries = blockSummary(waveRows);

  // ---- distribution and weekly
  const dist = rpeDistribution(sel);
  const distKeys = [...dist.keys()].sort((a, b) => a - b);
  const hard = weeklySetsByCategory(withRpe(sel).filter((r) => r.rpe >= HARD_SET_RPE));
  const cats = [...state.categories].sort(sortByCreated);
  const catSeries = [];
  const other = new Map();
  cats.forEach((c, i) => {
    const vals = hard.series.get(c.id);
    if (!vals) return;
    if (i < 8) catSeries.push({ name: c.name, color: SERIES_VARS[i], values: vals });
    else vals.forEach((n, w) => other.set(w, (other.get(w) || 0) + n));
  });
  if (other.size) catSeries.push({ name: 'Other', color: OTHER_COLOR, values: other });
  const workoutIds = new Set(sel.map((r) => r.workoutId));
  const load = weeklySessionLoad(state.workouts.filter((w) => workoutIds.has(w.id)));

  fill(view,
    h('div', { class: 'view-head' }, h('h1', { text: 'RPE' })),
    h('div', { class: 'filters' },
      field('Time range', select([{ value: 'all', label: 'All time' }, { value: '3', label: 'Last 3 months' }, { value: '6', label: 'Last 6 months' }, { value: '12', label: 'Last 12 months' }],
        rf.range, (v) => { rf.range = v; rerender(); })),
      field('Block', select([{ value: 'all', label: 'All blocks' }, ...[...blocksByStart].reverse().map((b) => ({ value: b.id, label: b.name }))],
        rf.blockId, (v) => { rf.blockId = v; rerender(); })),
      field('Exercise', select([{ value: 'all', label: 'All exercises' }, ...exOptions], rf.exerciseId, (v) => { rf.exerciseId = v; rf.variation = 'all'; rerender(); })),
      exercise ? field('Variation', select([{ value: 'all', label: 'All variations' }, { value: 'none', label: 'Standard only' }, ...variations.map((v) => ({ value: v.id, label: v.name }))],
        rf.variation, (v) => { rf.variation = v; rerender(); })) : null),
    h('nav', { class: 'jump', 'aria-label': 'Sections' }, [
      ['rpe-planned', 'Planned vs actual'], ['rpe-within', 'Within a workout'], ['rpe-readiness', 'Readiness'],
      ['rpe-blocks', 'Mesocycles'], ['rpe-volume', 'Distribution & volume'],
    ].map(([id, label]) => h('button', { type: 'button', class: 'chip-button', text: label,
      onclick: () => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }))),
    h('div', { class: 'tiles' },
      tile('Average RPE', one(sum.avgRpe), `${sum.n} working sets with an RPE`),
      tile('Compared with target', sum.nPlanned ? signed(sum.avgDeviation) : '–',
        sum.nPlanned ? `${pct(sum.onTarget)} within ±0.5 · ${pct(sum.over)} harder · ${pct(sum.under)} easier` : 'No target RPEs logged'),
      tile('Hard sets per week', sum.hardSetsPerWeek == null ? '–' : String(round(sum.hardSetsPerWeek, 1)), `working sets at RPE ${HARD_SET_RPE} or more`),
      tile('Compared with expected', sum.nExpected ? signed(sum.avgVsExpected) : '–',
        sum.nExpected ? 'positive: felt harder than your recent best predicts' : 'Needs 2+ earlier sessions of the same exercise')),

    h('section', { class: 'card', id: 'rpe-planned' },
      h('h2', { text: `Planned vs actual: ${subject}` }),
      h('p', { class: 'muted small', text: 'Logged RPE minus prescribed RPE, averaged per workout. Above the line: the sets felt harder than the program asked for.' }),
      box('dev'),
      tableToggle('dev', () => seriesTable(devSeries, signed)),
      h('div', { class: 'two-col inner' },
        h('div', {},
          h('h3', { text: 'By prescribed RPE' }),
          calib.length ? h('div', { class: 'table-scroll' }, h('table', { class: 'data' },
            h('thead', {}, h('tr', {}, ['Target', 'Sets', 'Avg RPE', 'Diff', 'Within ±0.5', 'Harder', 'Easier'].map((t, i) => h('th', { class: i ? 'r' : '', text: t })))),
            h('tbody', {}, calib.map((c) => h('tr', { class: c.n < MIN_N ? 'few' : '' },
              h('td', { text: `RPE ${c.target}` }), h('td', { class: 'r', text: String(c.n) }), h('td', { class: 'r', text: one(c.avgRpe) }),
              h('td', { class: 'r', text: signed(c.avgDeviation) }), h('td', { class: 'r', text: pct(c.onTarget) }),
              h('td', { class: 'r', text: pct(c.over) }), h('td', { class: 'r', text: pct(c.under) })))))) : h('p', { class: 'empty', text: 'No target RPEs logged.' })),
        exercise ? null : h('div', {},
          h('h3', { text: 'By exercise' }),
          byEx.length ? h('div', { class: 'table-scroll' }, h('table', { class: 'data' },
            h('thead', {}, h('tr', {}, h('th', { text: 'Exercise' }), h('th', { class: 'r', text: 'Sets' }), h('th', { class: 'r', text: 'RPE vs target' }))),
            h('tbody', {}, byEx.map((e) => h('tr', { class: e.n < MIN_N ? 'few' : '' },
              h('td', { text: e.name }), h('td', { class: 'r', text: String(e.n) }), h('td', { class: 'r', text: signed(e.avgDeviation) })))))) : null))),

    h('section', { class: 'card', id: 'rpe-within' },
      h('h2', { text: `Within a workout: ${subject}` }),
      h('div', { class: 'two-col inner' },
        h('div', {},
          h('h3', { text: 'RPE by set number' }),
          h('p', { class: 'muted small', text: 'Average RPE of the 1st, 2nd, 3rd … set in a row at the same weight (e.g. the back-off sets of 4×5), next to what was prescribed. If the actual line climbs while the target stays flat, fatigue builds up over the sets.' }),
          box('curve')),
        h('div', {},
          h('h3', { text: 'RPE drift over time' }),
          h('p', { class: 'muted small', text: 'Last minus first RPE across sets at the same weight and reps (4×5 @ 7, 7, 8, 8 drifts +1). Shrinking drift at the same work means better recovery between sets.' }),
          box('drift'),
          tableToggle('drift', () => seriesTable(drift, signed)))),
      h('h3', { text: 'By position in the workout' }),
      h('p', { class: 'muted small', text: 'RPE compared with expected, by whether the exercise came 1st, 2nd, … in the workout.' }),
      order.length ? h('div', { class: 'table-scroll' }, h('table', { class: 'data narrow' },
        h('thead', {}, h('tr', {}, h('th', { text: 'Position' }), h('th', { class: 'r', text: 'Sets' }), h('th', { class: 'r', text: 'RPE vs expected' }))),
        h('tbody', {}, order.map((o) => h('tr', { class: o.n < MIN_N ? 'few' : '' }, h('td', { text: o.label }), h('td', { class: 'r', text: String(o.n) }), h('td', { class: 'r', text: signed(o.avg) }))))))
        : h('p', { class: 'empty', text: 'Not enough history yet.' })),

    h('section', { class: 'card', id: 'rpe-readiness' },
      h('h2', { text: `Strength and readiness from RPE: ${subject}` }),
      h('h3', { text: 'Harder or easier than expected' }),
      h('p', { class: 'muted small', text: 'For each set, the expected RPE comes from the weight, the reps and your best estimated 1RM on that exercise and variation in the previous 6 weeks (deload weeks left out). Above the line: harder than your recent best form predicts (fatigue; several in a row suggest a deload). Below: easier, you are getting stronger.' }),
      box('expected'),
      tableToggle('expected', () => seriesTable(expected, signed)),
      h('h3', { text: 'Fixed weight or fixed RPE' }),
      exercise ? h('div', {},
        h('div', { class: 'filters' },
          field('Show', select([{ value: 'rpeAtLoad', label: 'RPE at a fixed weight' }, { value: 'weightAtRpe', label: 'Weight at a fixed RPE' }], rf.loadMode, (v) => { rf.loadMode = v; rerender(); })),
          rf.loadMode === 'rpeAtLoad'
            ? field('Weight × reps', loads.length ? select(loads.map((l) => ({ value: l.key, label: `${fmtW(l.weightKg)} × ${l.reps} (${l.sessions} sessions)` })), rf.load, (v) => { rf.load = v; rerender(); }) : h('span', { class: 'muted', text: 'No weight × reps done in 2+ sessions.' }))
            : [field('Reps', select(repOptions.map((r) => ({ value: String(r), label: String(r) })), String(rf.reps), (v) => { rf.reps = Number(v); rerender(); })),
              field('RPE at most', select([6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10].map((r) => ({ value: String(r), label: String(r) })), String(rf.maxRpe), (v) => { rf.maxRpe = Number(v); rerender(); }))]),
        h('p', { class: 'muted small', text: rf.loadMode === 'rpeAtLoad' ? 'If the same weight feels easier over time, you got stronger, without relying on a 1RM formula.' : 'The heaviest set for that many reps that stayed at or below the RPE.' }),
        box('load'))
        : h('p', { class: 'empty', text: 'Pick an exercise above to see this.' })),

    h('section', { class: 'card', id: 'rpe-blocks' },
      h('h2', { text: `Mesocycles: ${subject}` }),
      h('div', { class: 'filters' },
        field('Metric per week of the block', select(Object.entries(WAVE_METRICS).map(([k, m]) => ({ value: k, label: m.label })), rf.wave, (v) => { rf.wave = v; rerender(); }))),
      h('p', { class: 'muted small', text: 'Each line is a block, by week of the block, so the planned wave (e.g. RPE 7 → 8 → 9 → deload) can be compared across blocks. The block filter above does not apply here.' }),
      box('wave'),
      h('h3', { text: 'Block comparison' }),
      blocksByStart.some((b) => summaries.has(b.id)) ? h('div', { class: 'table-scroll' }, h('table', { class: 'data' },
        h('thead', {}, h('tr', {}, ['Block', 'Dates', 'Sessions', 'Avg RPE', 'Avg target', 'vs target', 'vs expected', 'Hard sets / week', exercise ? 'Best e1RM' : null]
          .filter(Boolean).map((t, i) => h('th', { class: i > 1 ? 'r' : '', text: t })))),
        h('tbody', {}, [...blocksByStart].reverse().filter((b) => summaries.has(b.id)).map((b) => {
          const s = summaries.get(b.id);
          const end = b.weeks ? addDays(b.startDate, b.weeks * 7 - 1) : null;
          return h('tr', {},
            h('td', {}, h('strong', { text: b.name }), b.notes ? h('div', { class: 'muted small', text: b.notes }) : null),
            h('td', { class: 'nowrap', text: `${formatDate(b.startDate, { day: 'numeric', month: 'short' })} – ${end ? formatDate(end, { day: 'numeric', month: 'short', year: 'numeric' }) : 'open'}` }),
            h('td', { class: 'r', text: String(s.sessions) }), h('td', { class: 'r', text: one(s.avgRpe) }), h('td', { class: 'r', text: one(s.avgTarget) }),
            h('td', { class: 'r', text: signed(s.avgDeviation) }), h('td', { class: 'r', text: signed(s.avgVsExpected) }),
            h('td', { class: 'r', text: s.hardPerWeek == null ? '–' : String(round(s.hardPerWeek, 1)) }),
            exercise ? h('td', { class: 'r', text: s.bestE1rm == null ? '–' : fmtW(s.bestE1rm) }) : null);
        })))) : h('p', { class: 'empty' }, 'No workouts belong to a training block yet. Add blocks under ', h('a', { href: '#library', text: 'Library' }), '.'),
      h('p', { class: 'muted small', text: 'Averages leave out deload weeks.' })),

    h('div', { class: 'two-col', id: 'rpe-volume' },
      h('section', { class: 'card' },
        h('h2', { text: 'RPE distribution' }),
        h('p', { class: 'muted small', text: `Working sets per logged RPE: ${subject}.` }),
        box('dist')),
      h('section', { class: 'card' },
        h('h2', { text: `Hard sets per week (RPE ≥ ${HARD_SET_RPE})` }),
        h('p', { class: 'muted small', text: 'Working sets at RPE 7 or more, by category. A common way to count training volume.' }),
        box('hard'))),
    load.length ? h('section', { class: 'card' },
      h('h2', { text: 'Weekly session load' }),
      h('p', { class: 'muted small', text: 'Sum of session RPE × minutes per week, for workouts with both logged.' }),
      box('sload')) : null,
  );

  lineChart(boxes.dev, devSeries, { format: signed, refLine: { value: 0, label: 'As prescribed' }, label: 'RPE minus target per workout' });
  categoryLine(boxes.curve, curveCats, curveSeries, { format: one, empty: 'Not enough sets yet.', label: 'RPE by set number' });
  lineChart(boxes.drift, drift, { format: signed, refLine: { value: 0, label: 'No drift' }, height: 260, label: 'RPE drift per workout' });
  lineChart(boxes.expected, expected, { format: signed, refLine: { value: 0, label: 'As expected' }, label: 'RPE compared with expected per workout' });
  if (boxes.load) lineChart(boxes.load, loadSeries, { format: loadFmt, label: rf.loadMode === 'rpeAtLoad' ? 'RPE at a fixed weight' : 'Weight at a fixed RPE' });
  categoryLine(boxes.wave, waveCats, waveSeries, {
    format: waveFmt, zero: !!waveMetric.zero, refLine: waveMetric.signed ? { value: 0, label: rf.wave === 'deviation' ? 'As prescribed' : 'As expected' } : null,
    empty: 'No workouts belong to a training block in this selection.', label: 'Metric per week of each block',
  });
  stackedColumns(boxes.dist, distKeys, [{ name: 'Sets', color: SERIES_VARS[0], values: dist }], {
    xLabel: (k) => String(k), tipTitle: (k) => `RPE ${k}`, height: 220, label: 'Number of sets per RPE',
  });
  stackedColumns(boxes.hard, hard.weeks, catSeries, { height: 220, totalLabel: 'All categories', label: 'Hard sets per week by category' });
  if (boxes.sload) stackedColumns(boxes.sload, load.map((p) => p.date), [{ name: 'Load', color: SERIES_VARS[0], values: new Map(load.map((p) => [p.date, Math.round(p.value)])) }], { height: 200, label: 'Weekly session load' });
}
