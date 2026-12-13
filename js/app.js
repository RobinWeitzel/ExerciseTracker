// Entry point: the router between pages, and start-up.
import * as db from './db.js';
import { tagLegacyDemo } from './model.js';
import { $view, fill, h, toast } from './ui.js';
import { renderRpe } from './rpe.js';
import { nav, saveSettings, setRouter, settings, state } from './store.js';
import { renderLog } from './log.js';
import { renderHistory } from './history.js';
import { renderProgress } from './progress.js';
import { renderLibrary } from './library.js';
import { renderBanner, renderData } from './data.js';
import { needsWelcome, renderWelcome } from './welcome.js';

const VIEWS = {
  log: renderLog, history: renderHistory, progress: renderProgress,
  rpe: () => renderRpe({ state, settings }), library: renderLibrary, data: renderData,
};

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
  nav.view = VIEWS[view] ? view : 'log';
  document.querySelectorAll('nav.tabs a').forEach((a) => {
    a.classList.toggle('active', a.dataset.view === nav.view);
    if (a.dataset.view === nav.view) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  document.title = `${document.querySelector('nav.tabs a.active span')?.textContent || 'Log'} · Exercise Tracker`;
  window.scrollTo(0, 0);
  if (nav.view === 'log' && !arg && needsWelcome()) renderWelcome();
  else VIEWS[nav.view](arg || undefined);
  renderBanner();
}
setRouter(route); // pages call store's route() to re-render without importing this file

// Only a change of width needs new charts. Phones also fire resize when the keyboard or
// the address bar shows or hides; redrawing then made the page jump.
let resizeTimer;
let lastWidth = window.innerWidth;
window.addEventListener('resize', () => {
  if (window.innerWidth === lastWidth) return;
  lastWidth = window.innerWidth;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (nav.view === 'progress' || nav.view === 'rpe') VIEWS[nav.view](); }, 150);
});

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
