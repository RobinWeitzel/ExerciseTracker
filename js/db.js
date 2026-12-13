// IndexedDB persistence. The whole dataset is small, so the app loads it all
// into memory on start and writes each change straight through.
// If the browser blocks IndexedDB (some private windows, sandboxed previews),
// the app keeps working with an in-memory store for the session and says so.

const DB_NAME = 'exercise-tracker';
const DB_VERSION = 2; // 2: added blocks
export const STORES = ['categories', 'exercises', 'variations', 'blocks', 'workouts'];

let dbPromise = null;
let memory = null; // Map per store when IndexedDB is not available

export const isPersistent = () => !memory;

// Upgrading the database (a new DB_VERSION) has to wait until every other open copy
// of the app (another tab, the installed app) lets go of it.
// - This copy lets go as soon as a newer one asks, then reloads to run the new code.
//   The unsaved workout is kept in localStorage, so nothing is lost.
// - While an older copy that doesn't do this is still open, the upgrade is "blocked".
//   That is not an error: the request just waits. onBlocked lets the app ask the user
//   to close the other copy. (Treating it as a failure used to switch this copy to the
//   in-memory store, where everything logged is lost on reload.)
let onBlocked = () => {};
export function setBlockedHandler(fn) { onBlocked = fn; }

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' });
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => { db.close(); location.reload(); };
        resolve(db);
      };
      req.onerror = () => reject(req.error);
      req.onblocked = () => onBlocked();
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

function useMemory() {
  memory = Object.fromEntries(STORES.map((s) => [s, new Map()]));
}

export async function loadAll() {
  if (!memory) {
    try {
      const db = await open();
      const tx = db.transaction(STORES, 'readonly');
      const out = {};
      await Promise.all(STORES.map((s) => new Promise((resolve, reject) => {
        const req = tx.objectStore(s).getAll();
        req.onsuccess = () => { out[s] = req.result; resolve(); };
        req.onerror = () => reject(req.error);
      })));
      return out;
    } catch {
      useMemory();
    }
  }
  return Object.fromEntries(STORES.map((s) => [s, [...memory[s].values()].map((o) => structuredClone(o))]));
}

/** Apply several writes atomically: { put: {store: [objs]}, del: {store: [ids]}, clear: [stores] } */
export async function write({ put = {}, del = {}, clear = [] }) {
  if (memory) {
    for (const s of clear) memory[s].clear();
    for (const [s, ids] of Object.entries(del)) for (const id of ids) memory[s].delete(id);
    for (const [s, objs] of Object.entries(put)) for (const o of objs) memory[s].set(o.id, structuredClone(o));
    return;
  }
  const db = await open();
  const tx = db.transaction(STORES, 'readwrite');
  for (const s of clear) tx.objectStore(s).clear();
  for (const [s, ids] of Object.entries(del)) for (const id of ids) tx.objectStore(s).delete(id);
  for (const [s, objs] of Object.entries(put)) for (const o of objs) tx.objectStore(s).put(o);
  return done(tx);
}

export async function requestPersistence() {
  if (memory || !navigator.storage?.persist) return null;
  if (await navigator.storage.persisted()) return true;
  return navigator.storage.persist();
}
