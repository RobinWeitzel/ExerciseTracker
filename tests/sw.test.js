// The service worker, run against fake browser objects: on weak wifi the app opens
// from the cache after a few seconds instead of hanging.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const code = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

function worker({ cache = {} } = {}) {
  const handlers = {};
  const puts = [];
  let settle;
  const network = new Promise((resolve, reject) => { settle = { resolve, reject }; });
  const store = {
    match: async (req) => cache[new URL(typeof req === 'string' ? req : req.url, 'https://app.test/').pathname],
    put: async (req, res) => { puts.push([req.url, res]); },
  };
  vm.runInNewContext(code, {
    self: { addEventListener: (type, fn) => { handlers[type] = fn; }, location: { origin: 'https://app.test' } },
    caches: { open: async () => store, match: (req) => store.match(req) },
    fetch: () => network,
    setTimeout: (...a) => setTimeout(...a), // looked up at call time, so mocked timers apply
    clearTimeout: (...a) => clearTimeout(...a),
    URL,
    Response: { error: () => 'network-error' },
  });
  const request = (path, mode = 'cors') => {
    let response;
    const waits = [];
    handlers.fetch({
      request: { method: 'GET', url: `https://app.test${path}`, mode },
      respondWith: (p) => { p.then((r) => { response = r; }); },
      waitUntil: (p) => waits.push(p),
    });
    return { get response() { return response; }, waits };
  };
  return { request, network: settle, puts };
}
const ok = (body) => ({ ok: true, body, clone: () => ({ copyOf: body }) });

test('fast network: the network answer is used and a copy is cached', async () => {
  const w = worker({ cache: { '/js/app.js': 'old' } });
  const r = w.request('/js/app.js');
  w.network.resolve(ok('new'));
  await flush();
  assert.equal(r.response.body, 'new');
  await Promise.all(r.waits);
  assert.deepEqual(w.puts, [['https://app.test/js/app.js', { copyOf: 'new' }]]);
});

test('hanging network: the cached copy is used after 3 seconds', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = worker({ cache: { '/js/app.js': 'old' } });
  const r = w.request('/js/app.js');
  t.mock.timers.tick(2900);
  await flush();
  assert.equal(r.response, undefined, 'still waiting for the network');
  t.mock.timers.tick(100);
  await flush();
  assert.equal(r.response, 'old');
  // The network answers late: the page keeps the cached copy, the cache is refreshed.
  w.network.resolve(ok('new'));
  await flush();
  assert.equal(r.response, 'old');
  await Promise.all(r.waits);
  assert.equal(w.puts.length, 1);
});

test('hanging network and nothing cached: keeps waiting for the network', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = worker();
  const r = w.request('/js/app.js');
  t.mock.timers.tick(5000);
  await flush();
  assert.equal(r.response, undefined);
  w.network.resolve(ok('late'));
  await flush();
  assert.equal(r.response.body, 'late');
});

test('offline: a page load gets the app shell, other files only their own copy', async () => {
  const shell = worker({ cache: { '/index.html': 'shell' } });
  const page = shell.request('/', 'navigate');
  shell.network.reject(new TypeError('offline'));
  await flush();
  assert.equal(page.response, 'shell');

  const asset = worker({ cache: { '/index.html': 'shell' } });
  const css = asset.request('/css/missing.css');
  asset.network.reject(new TypeError('offline'));
  await flush();
  assert.equal(css.response, 'network-error', 'not the HTML page in place of a stylesheet');
});
