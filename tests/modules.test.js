// Every page module loads, with its imports resolved, and exports what app.js uses.
// The app has no build step, so a wrong import would otherwise only show in a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

// Just enough of a browser for the modules' top-level code (event listeners, storage).
globalThis.document ??= { addEventListener() {}, querySelector: () => null, getElementById: () => null };
globalThis.window ??= { addEventListener() {}, innerWidth: 1024 };
globalThis.location ??= { hash: '', protocol: 'http:', hostname: 'localhost' };

const PAGES = {
  'log.js': ['renderLog', 'draft', 'setDraft', 'clearDraft', 'draftFromWorkout'],
  'history.js': ['renderHistory'],
  'progress.js': ['renderProgress', 'prog'],
  'library.js': ['renderLibrary'],
  'data.js': ['renderData', 'renderBanner', 'loadDemo'],
  'welcome.js': ['renderWelcome', 'needsWelcome'],
  'rpe.js': ['renderRpe'],
  'store.js': ['state', 'settings', 'route', 'setRouter', 'nav'],
};

for (const [file, names] of Object.entries(PAGES)) {
  test(`${file} loads and exports ${names.join(', ')}`, async () => {
    const mod = await import(`../js/${file}`);
    for (const n of names) assert.ok(n in mod, `${file} exports ${n}`);
  });
}

test('the editor draft is shared across modules', async () => {
  const log = await import('../js/log.js');
  log.clearDraft('2026-01-05');
  assert.equal(log.draft.date, '2026-01-05');
  log.setDraft({ ...log.draft, date: '2026-01-06' });
  assert.equal(log.draft.date, '2026-01-06', 'importers see the new draft');
});

test('no circular imports between the app modules', () => {
  const deps = {};
  for (const f of readdirSync(new URL('../js/', import.meta.url))) {
    const src = readFileSync(new URL(`../js/${f}`, import.meta.url), 'utf8');
    deps[f] = [...src.matchAll(/from '\.\/([^']+)'/g)].map((m) => m[1]);
  }
  const visit = (f, path) => {
    assert.ok(!path.includes(f), `cycle: ${[...path, f].join(' -> ')}`);
    for (const d of deps[f] || []) visit(d, [...path, f]);
  };
  for (const f of Object.keys(deps)) visit(f, []);
});

test('every script is in the offline cache list in sw.js', () => {
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  const cached = new Set([...sw.matchAll(/'\.\/js\/([^']+)'/g)].map((m) => m[1]));
  const missing = readdirSync(new URL('../js/', import.meta.url)).filter((f) => !cached.has(f));
  assert.deepEqual(missing, [], 'add them to FILES in sw.js and bump CACHE');
});
