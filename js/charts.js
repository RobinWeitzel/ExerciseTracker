// Small dependency-free SVG charts: a time-series line chart and a stacked
// weekly column chart. Both have a hover/keyboard tooltip. Text is always set
// with textContent.

const SVG = 'http://www.w3.org/2000/svg';
function s(tag, attrs = {}, parent) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  if (parent) parent.appendChild(el);
  return el;
}
function h(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}

const DAY = 86400000;
const toMs = (date) => Date.parse(date + 'T00:00:00Z');
const fmtDay = (ms) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function niceStep(span, count) {
  const raw = span / Math.max(1, count);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const f = raw / mag;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * mag;
}
function niceDomain(min, max, zero, count = 5) {
  if (zero) min = Math.min(0, min);
  if (min === max) { const pad = Math.abs(min) * 0.1 || 1; min -= pad; max += pad; }
  const step = niceStep(max - min, count);
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(+v.toFixed(10));
  return { lo, hi, ticks };
}
export function formatTick(v) {
  if (Math.abs(v) >= 10000) return (v / 1000).toLocaleString('en-GB', { maximumFractionDigits: 1 }) + 'K';
  return v.toLocaleString('en-GB', { maximumFractionDigits: 2 });
}

function timeTicks(lo, hi) {
  const spanDays = (hi - lo) / DAY;
  const ticks = [];
  if (spanDays <= 70) {
    const step = [1, 2, 7, 14].find((d) => spanDays / d <= 8) || 14;
    const d = new Date(lo);
    if (step >= 7) while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
    for (; d.getTime() <= hi; d.setUTCDate(d.getUTCDate() + step)) {
      ticks.push({ ms: d.getTime(), label: d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) });
    }
    return ticks;
  }
  const months = spanDays / 30.4;
  const step = [1, 2, 3, 6, 12, 24].find((m) => months / m <= 7) || 24;
  const d = new Date(lo);
  d.setUTCDate(1);
  d.setUTCMonth(Math.ceil(d.getUTCMonth() / step) * step);
  if (d.getTime() < lo) d.setUTCMonth(d.getUTCMonth() + step);
  for (; d.getTime() <= hi; d.setUTCMonth(d.getUTCMonth() + step)) {
    const jan = d.getUTCMonth() === 0;
    ticks.push({ ms: d.getTime(), label: d.toLocaleDateString('en-GB', jan || step >= 12 ? { year: 'numeric', month: 'short', timeZone: 'UTC' } : { month: 'short', timeZone: 'UTC' }) });
  }
  return ticks;
}

function tooltip(container) {
  let tip = container.querySelector(':scope > .chart-tip');
  if (!tip) { tip = h('div', 'chart-tip'); tip.hidden = true; container.appendChild(tip); }
  return {
    show(rows, title, x, y) {
      tip.replaceChildren();
      tip.appendChild(h('div', 'tip-title', title));
      for (const r of rows) {
        const line = h('div', 'tip-row');
        const k = h('span', r.box ? 'tip-key box' : 'tip-key');
        k.style.background = r.color;
        line.append(h('strong', null, r.value), k, h('span', 'tip-name', r.name));
        tip.appendChild(line);
      }
      tip.hidden = false;
      const cw = container.clientWidth;
      const tw = tip.offsetWidth;
      let left = x + 14;
      if (left + tw > cw - 4) left = x - tw - 14;
      tip.style.left = Math.max(4, left) + 'px';
      tip.style.top = Math.max(4, y - tip.offsetHeight / 2) + 'px';
    },
    hide() { tip.hidden = true; },
  };
}

function legend(series, box) {
  const lg = h('div', 'legend');
  for (const sr of series) {
    const item = h('span', 'legend-item');
    const k = h('span', box ? 'legend-key box' : 'legend-key');
    k.style.background = sr.color;
    item.append(k, h('span', null, sr.name));
    lg.appendChild(item);
  }
  return lg;
}

/**
 * series: [{ name, color, points: [{date, value}] }]
 * opts: { zero, format(v) -> string, height }
 */
export function lineChart(container, series, opts = {}) {
  const fmt = opts.format || formatTick;
  const tickFmt = opts.tickFormat || formatTick;
  const height = opts.height || 280;
  container.replaceChildren();
  container.classList.add('chart');
  series = series.filter((sr) => sr.points.length);
  if (!series.length) { container.appendChild(h('p', 'empty', 'No data for this selection.')); return; }
  if (series.length >= 2) container.appendChild(legend(series, false));

  const width = Math.max(320, container.clientWidth || 640);
  const all = series.flatMap((sr) => sr.points);
  let xLo = Math.min(...all.map((p) => toMs(p.date)));
  let xHi = Math.max(...all.map((p) => toMs(p.date)));
  if (xHi - xLo < 7 * DAY) { xLo -= 3 * DAY; xHi += 3 * DAY; }
  const yd = niceDomain(Math.min(...all.map((p) => p.value)), Math.max(...all.map((p) => p.value)), opts.zero);

  const endLabels = series.length <= 4;
  const longest = Math.max(...series.map((sr) => fmt(Math.max(...sr.points.map((p) => p.value))).length + (series.length > 1 ? sr.name.length + 1 : 0)));
  const m = { top: 12, right: endLabels ? Math.min(220, 24 + longest * 7) : 16, bottom: 28, left: 52 };
  const pw = width - m.left - m.right;
  const ph = height - m.top - m.bottom;
  const X = (ms) => m.left + ((ms - xLo) / (xHi - xLo)) * pw;
  const Y = (v) => m.top + ph - ((v - yd.lo) / (yd.hi - yd.lo)) * ph;

  const svg = s('svg', { width, height, viewBox: `0 0 ${width} ${height}`, role: 'img', tabindex: 0, 'aria-label': opts.label || 'Line chart' });
  const grid = s('g', { class: 'grid' }, svg);
  for (const t of yd.ticks) {
    s('line', { x1: m.left, x2: m.left + pw, y1: Y(t), y2: Y(t), class: t === yd.lo ? 'axis' : 'gridline' }, grid);
    s('text', { x: m.left - 8, y: Y(t), class: 'tick', 'text-anchor': 'end', 'dominant-baseline': 'middle' }, grid).textContent = tickFmt(t);
  }
  for (const t of timeTicks(xLo, xHi)) {
    s('text', { x: X(t.ms), y: height - 8, class: 'tick', 'text-anchor': 'middle' }, grid).textContent = t.label;
  }

  for (const sr of series) {
    const pts = sr.points.map((p) => [X(toMs(p.date)), Y(p.value)]);
    s('path', { d: 'M' + pts.map((p) => p.join(',')).join('L'), class: 'line', style: `stroke:${sr.color}` }, svg);
    for (const [x, y] of pts) s('circle', { cx: x, cy: y, r: pts.length > 60 ? 3 : 4, class: 'dot', style: `fill:${sr.color}` }, svg);
  }

  if (endLabels) {
    const ends = series.map((sr) => ({ sr, y: Y(sr.points[sr.points.length - 1].value), x: X(toMs(sr.points[sr.points.length - 1].date)) }))
      .sort((a, b) => a.y - b.y);
    const apart = ends.every((e, i) => i === 0 || e.y - ends[i - 1].y >= 15);
    if (apart) {
      for (const e of ends) {
        const last = e.sr.points[e.sr.points.length - 1];
        s('line', { x1: e.x + 6, x2: m.left + pw + 6, y1: e.y, y2: e.y, class: 'leader' }, svg);
        const label = s('text', { x: m.left + pw + 10, y: e.y, class: 'end-label', 'dominant-baseline': 'middle' }, svg);
        const v = s('tspan', { class: 'end-value' }, label); v.textContent = fmt(last.value);
        if (series.length > 1) { const n = s('tspan', { dx: 4 }, label); n.textContent = e.sr.name; }
      }
    }
  }

  // Hover: crosshair snaps to the nearest date across all series.
  const dates = [...new Set(all.map((p) => p.date))].sort();
  const lookup = series.map((sr) => new Map(sr.points.map((p) => [p.date, p.value])));
  const cross = s('line', { y1: m.top, y2: m.top + ph, class: 'crosshair', visibility: 'hidden' }, svg);
  const hover = s('g', {}, svg);
  const overlay = s('rect', { x: m.left, y: m.top, width: pw, height: ph, fill: 'transparent' }, svg);
  container.appendChild(svg);
  const tip = tooltip(container);
  let cur = -1;
  const showIdx = (i) => {
    cur = i;
    const date = dates[i];
    const x = X(toMs(date));
    cross.setAttribute('x1', x); cross.setAttribute('x2', x); cross.setAttribute('visibility', 'visible');
    hover.replaceChildren();
    const rows = [];
    let yMid = 0, n = 0;
    series.forEach((sr, k) => {
      const v = lookup[k].get(date);
      if (v != null) {
        s('circle', { cx: x, cy: Y(v), r: 5.5, class: 'dot hover', style: `fill:${sr.color}` }, hover);
        yMid += Y(v); n++;
      }
      rows.push({ name: sr.name, color: sr.color, value: v == null ? '–' : fmt(v) });
    });
    tip.show(rows, fmtDay(toMs(date)), x, n ? yMid / n : m.top + ph / 2);
  };
  const hide = () => { cross.setAttribute('visibility', 'hidden'); hover.replaceChildren(); tip.hide(); };
  overlay.addEventListener('pointermove', (ev) => {
    const rect = svg.getBoundingClientRect();
    const ms = xLo + ((ev.clientX - rect.left - m.left) / pw) * (xHi - xLo);
    let best = 0;
    dates.forEach((d, i) => { if (Math.abs(toMs(d) - ms) < Math.abs(toMs(dates[best]) - ms)) best = i; });
    showIdx(best);
  });
  overlay.addEventListener('pointerleave', hide);
  svg.addEventListener('blur', hide);
  svg.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowRight') { showIdx(Math.min(dates.length - 1, cur + 1)); ev.preventDefault(); }
    if (ev.key === 'ArrowLeft') { showIdx(Math.max(0, cur < 0 ? dates.length - 1 : cur - 1)); ev.preventDefault(); }
    if (ev.key === 'Escape') hide();
  });
}

/**
 * Stacked columns, one per week.
 * series: [{ name, color, values: Map(week -> number) }], weeks: [YYYY-MM-DD]
 */
export function stackedColumns(container, weeks, series, opts = {}) {
  const height = opts.height || 260;
  container.replaceChildren();
  container.classList.add('chart');
  if (!weeks.length || !series.length) { container.appendChild(h('p', 'empty', 'No data for this selection.')); return; }
  container.appendChild(legend(series, true));

  const width = Math.max(320, container.clientWidth || 640);
  const m = { top: 12, right: 16, bottom: 28, left: 52 };
  const pw = width - m.left - m.right;
  const ph = height - m.top - m.bottom;
  const totals = weeks.map((w) => series.reduce((a, sr) => a + (sr.values.get(w) || 0), 0));
  const yd = niceDomain(0, Math.max(...totals), true);
  const Y = (v) => m.top + ph - (v / yd.hi) * ph;
  const band = pw / weeks.length;
  const bw = Math.max(2, Math.min(24, band - 2));

  const svg = s('svg', { width, height, viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': opts.label || 'Stacked column chart' });
  for (const t of yd.ticks) {
    s('line', { x1: m.left, x2: m.left + pw, y1: Y(t), y2: Y(t), class: t === 0 ? 'axis' : 'gridline' }, svg);
    s('text', { x: m.left - 8, y: Y(t), class: 'tick', 'text-anchor': 'end', 'dominant-baseline': 'middle' }, svg).textContent = formatTick(t);
  }
  const labelEvery = Math.ceil(weeks.length / Math.max(1, Math.floor(pw / 70)));
  weeks.forEach((w, i) => {
    if (i % labelEvery) return;
    s('text', { x: m.left + band * (i + 0.5), y: height - 8, class: 'tick', 'text-anchor': 'middle' }, svg).textContent =
      new Date(w + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  });

  container.appendChild(svg);
  const tip = tooltip(container);
  weeks.forEach((w, i) => {
    const x = m.left + band * i + (band - bw) / 2;
    let cum = 0;
    const segs = series.map((sr) => ({ sr, v: sr.values.get(w) || 0 })).filter((x) => x.v > 0);
    segs.forEach((seg, k) => {
      const y0 = Y(cum), y1 = Y(cum + seg.v);
      cum += seg.v;
      const bottom = k === 0 ? y0 : y0 - 2; // 2px surface gap between segments
      const hgt = Math.max(0, bottom - y1);
      const r = k === segs.length - 1 ? Math.min(4, hgt, bw / 2) : 0;
      const d = `M${x},${bottom}V${y1 + r}Q${x},${y1} ${x + r},${y1}H${x + bw - r}Q${x + bw},${y1} ${x + bw},${y1 + r}V${bottom}Z`;
      const p = s('path', { d, style: `fill:${seg.sr.color}`, class: 'bar' }, svg);
      const hit = s('rect', { x: m.left + band * i, y: y1 - 1, width: band, height: hgt + 2, fill: 'transparent', tabindex: 0 }, svg);
      const show = () => {
        p.classList.add('active');
        const wk = new Date(w + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
        tip.show([
          { name: seg.sr.name, color: seg.sr.color, value: String(seg.v), box: true },
          { name: 'All categories', color: 'transparent', value: String(totals[i]) },
        ], `Week of ${wk}`, x + bw / 2, (y0 + y1) / 2);
      };
      const hide = () => { p.classList.remove('active'); tip.hide(); };
      hit.addEventListener('pointerenter', show);
      hit.addEventListener('pointerleave', hide);
      hit.addEventListener('focus', show);
      hit.addEventListener('blur', hide);
    });
  });
}
