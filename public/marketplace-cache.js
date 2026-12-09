// RoShop StoreFront — public marketplace snapshot cache (IndexedDB, stale-while-revalidate).
// Stores ONLY the public default marketplace view: open-shop cards (first page, most completed orders) and the public stats.
// Never stores checkout sessions, payment proofs, claim-order state, approval statuses, accounts or any private data.
// Every function fails soft: if IndexedDB is unavailable (private mode, blocked, quota) the marketplace simply loads from the network.
const DB_NAME = "roshop-public", STORE = "marketplace", KEY = "snapshot", VERSION = 1, SCHEMA = 1;
const OPEN_TIMEOUT_MS = 1500; // one-shot guard so a stuck IndexedDB can never hold the page; cleared as soon as it settles

let dbPromise = null;
function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise(resolve => {
    if (typeof indexedDB === "undefined") return resolve(null);
    let done = false, guard = 0;
    const finish = v => { if (done) return; done = true; clearTimeout(guard); resolve(v); };
    guard = setTimeout(() => finish(null), OPEN_TIMEOUT_MS);
    try {
      const req = indexedDB.open(DB_NAME, VERSION);
      req.onupgradeneeded = () => { const db = req.result; if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE); };
      req.onsuccess = () => { const db = req.result; db.onversionchange = () => { db.close(); dbPromise = null; }; finish(db); };
      req.onerror = () => finish(null);
      req.onblocked = () => finish(null);
    } catch { finish(null); }
  });
  return dbPromise;
}

const tx = (db, mode, fn) => new Promise(resolve => {
  try {
    const t = db.transaction(STORE, mode), out = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(out && "result" in out ? out.result : true);
    t.onerror = t.onabort = () => resolve(null);
  } catch { resolve(null); }
});

/** The cached public snapshot { v, savedAt, sig, data: { stats, shops, hasMore } } or null. */
export async function readSnapshot() {
  const db = await openDb(); if (!db) return null;
  const snap = await tx(db, "readonly", s => s.get(KEY));
  const ok = snap && snap.v === SCHEMA && typeof snap.sig === "string" && snap.data && Array.isArray(snap.data.shops) && snap.data.stats;
  return ok ? snap : null;
}

/** Overwrites the snapshot. Called only when the server returned data that differs from what is cached. */
export async function writeSnapshot(data, sig) {
  const db = await openDb(); if (!db) return false;
  return !!(await tx(db, "readwrite", s => s.put({ v: SCHEMA, savedAt: Date.now(), sig, data }, KEY)));
}
