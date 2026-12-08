// The SIRE app's own IndexedDB. Four stores:
//   questions   -- the Question Library as read from the user's copy, by number
//   marks       -- a tick and a note per checklist line, by line key
//   inspections -- inspections logged, by id
//   meta        -- settings and where the questions came from
//
// Ticks and notes are kept apart from the question text on purpose: loading a
// newer edition of the Question Library replaces the questions and leaves
// every tick and note where it was.

const NAME = 'sire';
const VERSION = 1;
const STORES = { questions: 'ref', marks: 'key', inspections: 'id', meta: 'key' };

let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const [name, keyPath] of Object.entries(STORES)) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Aborted'));
  });
}

export async function all(store) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const req = db.transaction(store).objectStore(store).getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function get(store, key) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const req = db.transaction(store).objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function put(store, value) {
  const db = await open();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).put(value);
  return done(tx);
}

export async function del(store, key) {
  const db = await open();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).delete(key);
  return done(tx);
}

/** Put many at once; with replace, whatever was in the store goes first. */
export async function putMany(store, values, { replace = false } = {}) {
  const db = await open();
  const tx = db.transaction(store, 'readwrite');
  const os = tx.objectStore(store);
  if (replace) os.clear();
  for (const v of values) os.put(v);
  return done(tx);
}

export async function clearStore(store) {
  const db = await open();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).clear();
  return done(tx);
}

export const STORE_NAMES = Object.keys(STORES);
