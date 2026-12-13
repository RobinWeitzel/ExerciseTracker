// Small DOM helpers shared by the views. Text is always set as text, never as HTML.
import { formatDate, todayISO } from './model.js';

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
/** Short message at the bottom. action: { label, href } or { label, onclick } (e.g. Undo). */
export function toast(msg, action, ms = 5000) {
  const t = document.getElementById('toast');
  const hide = () => { t.hidden = true; };
  fill(t, h('span', { text: msg }), action ? (action.href
    ? h('a', { href: action.href, text: action.label, onclick: hide })
    : h('button', { type: 'button', text: action.label, onclick: () => { hide(); action.onclick(); } })) : null);
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(hide, ms);
}

/**
 * In-app replacement for confirm/prompt: a modal <dialog> with optional fields.
 * Resolves to { fieldName: value } on OK, or null on cancel / Escape.
 */
export function askForm({ title, message, fields = [], ok = 'OK', cancel = 'Cancel', danger = false }) {
  return new Promise((resolve) => {
    const inputs = fields.map((f) => h('input', {
      name: f.name, value: f.value ?? '', placeholder: f.placeholder, inputmode: f.inputmode, autocomplete: 'off',
      'aria-label': f.label || title,
    }));
    const submit = h('button', { type: 'submit', class: danger ? 'primary danger-fill' : 'primary', text: ok });
    const dlg = h('dialog', { class: 'dlg', 'aria-label': title });
    const close = (v) => { dlg.close(); dlg.remove(); resolve(v); };
    const form = h('form', { method: 'dialog', onsubmit: (ev) => {
      ev.preventDefault();
      close(Object.fromEntries(fields.map((f, i) => [f.name, inputs[i].value])));
    } },
    h('h2', { text: title }),
    message ? h('p', { class: 'dlg-msg', text: message }) : null,
    fields.map((f, i) => h('label', { class: 'field' }, f.label ? h('span', { class: 'field-label', text: f.label }) : null, inputs[i],
      f.hint ? h('span', { class: 'field-hint', text: f.hint }) : null)),
    h('div', { class: 'dlg-actions' },
      cancel ? h('button', { type: 'button', class: 'ghost', text: cancel, onclick: () => close(null) }) : null,
      submit));
    dlg.addEventListener('cancel', (ev) => { ev.preventDefault(); close(null); });
    dlg.append(form);
    document.body.append(dlg);
    dlg.showModal();
    if (inputs[0]) { inputs[0].focus(); inputs[0].select(); } else submit.focus();
  });
}
export const askConfirm = (message, { title = 'Are you sure?', ok = 'OK', danger = false } = {}) =>
  askForm({ title, message, ok, danger }).then((v) => v !== null);
export const askPrompt = (title, value = '', { message, label, placeholder, ok = 'Save', hint } = {}) =>
  askForm({ title, message, ok, fields: [{ name: 'v', label, value, placeholder, hint }] }).then((v) => (v ? v.v : null));
export const askAlert = (message, title = 'Note') => askForm({ title, message, ok: 'OK', cancel: null }).then(() => {});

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

/**
 * First day of "the last N months", as YYYY-MM-DD. Works on the local calendar date
 * (not UTC, which is a day behind after midnight in Europe), and keeps the end of the
 * month: 3 months before 31 May is 28 Feb, not 3 March.
 */
export function rangeFrom(range, today = todayISO()) {
  if (range === 'all') return null;
  let [y, m, d] = today.split('-').map(Number);
  m -= Number(range);
  while (m < 1) { m += 12; y -= 1; }
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const pad = (n) => String(n).padStart(2, '0');
  return `${y}-${pad(m)}-${pad(Math.min(d, lastDay))}`;
}

/**
 * Wrap an async action so that calling it again while it is still running does nothing.
 * Stops a double tap on Save, or a held-down Ctrl+S, from saving the same workout twice.
 */
export function exclusive(fn) {
  let busy = false;
  return async (...args) => {
    if (busy) return undefined;
    busy = true;
    try { return await fn(...args); } finally { busy = false; }
  };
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

