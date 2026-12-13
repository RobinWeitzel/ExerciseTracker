// IndexedDB persistence. The whole dataset is small, so the app loads it all
// into memory on start and writes each change straight through.

const DB_NAME = 'exercise-tracker';
const DB_VERSION = 2; // 2: added blocks
export const STORES = ['categories', 'exercises', 'variations', 'blocks', 'workouts'];

let dbPromise = null;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
}

export async function loadAll() {
  const db = await open();
  const tx = db.transaction(STORES, 'readonly');
  const out = {};
  await Promise.all(STORES.map((s) => new Promise((resolve, reject) => {
    const req = tx.objectStore(s).getAll();
    req.onsuccess = () => { out[s] = req.result; resolve(); };
    req.onerror = () => reject(req.error);
  })));
  return out;
}

/** Apply several writes atomically: { put: {store: [objs]}, del: {store: [ids]}, clear: [stores] } */
export async function write({ put = {}, del = {}, clear = [] }) {
  const db = await open();
  const tx = db.transaction(STORES, 'readwrite');
  for (const s of clear) tx.objectStore(s).clear();
  for (const [s, ids] of Object.entries(del)) for (const id of ids) tx.objectStore(s).delete(id);
  for (const [s, objs] of Object.entries(put)) for (const o of objs) tx.objectStore(s).put(o);
  return done(tx);
}

export async function requestPersistence() {
  if (!navigator.storage?.persist) return null;
  if (await navigator.storage.persisted()) return true;
  return navigator.storage.persist();
}
