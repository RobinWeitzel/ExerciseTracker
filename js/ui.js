// Small DOM helpers shared by the views. Text is always set as text, never as HTML.
import { formatDate } from './model.js';

export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  let value;
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'value') value = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (['checked', 'selected', 'disabled', 'hidden', 'open'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  if (value !== undefined) el.value = value;
  return el;
}
export const $view = () => document.getElementById('view');
/** replaceChildren that flattens arrays and skips null/false, like h(). */
export function fill(el, ...kids) {
  el.replaceChildren(...kids.flat(Infinity).filter((c) => c != null && c !== false));
}
export function toast(msg, action) {
  const t = document.getElementById('toast');
  fill(t, h('span', { text: msg }), action ? h('a', { href: action.href, text: action.label, onclick: () => (t.hidden = true) }) : null);
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), 5000);
}

export function field(label, control, cls) {
  return h('label', { class: 'field ' + (cls || '') }, h('span', { class: 'field-label', text: label }), control);
}

export function select(options, value, onchange, attrs = {}) {
  return h('select', { ...attrs, value, onchange: (ev) => onchange(ev.target.value) },
    options.map((o) => (o.group
      ? h('optgroup', { label: o.group }, o.options.map((x) => h('option', { value: x.value, text: x.label })))
      : h('option', { value: o.value, text: o.label }))));
}

export const sortByName = (a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });
export const sortByCreated = (a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0) || sortByName(a, b);

export const SERIES_VARS = Array.from({ length: 8 }, (_, i) => `var(--series-${i + 1})`);
export const OTHER_COLOR = 'var(--series-other)';

export function rangeFrom(range) {
  if (range === 'all') return null;
  const d = new Date();
  d.setMonth(d.getMonth() - Number(range));
  return d.toISOString().slice(0, 10);
}

export function tile(label, value, sub) {
  return h('div', { class: 'tile' }, h('div', { class: 'tile-label', text: label }), h('div', { class: 'tile-value', text: value }), sub ? h('div', { class: 'tile-sub', text: sub }) : null);
}

export function seriesTable(series, fmt) {
  const dates = [...new Set(series.flatMap((s) => s.points.map((p) => p.date)))].sort().reverse();
  const maps = series.map((s) => new Map(s.points.map((p) => [p.date, p.value])));
  return h('div', { class: 'table-scroll' }, h('table', { class: 'data' },
    h('thead', {}, h('tr', {}, h('th', { text: 'Date' }), series.map((s) => h('th', { class: 'r', text: s.name })))),
    h('tbody', {}, dates.map((d) => h('tr', {}, h('td', { text: formatDate(d) }), maps.map((m) => h('td', { class: 'r', text: m.has(d) ? fmt(m.get(d)) : '–' })))))));
}

