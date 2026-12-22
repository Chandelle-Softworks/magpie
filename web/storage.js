// Magpie Local On-Device Storage (IndexedDB + Single-File Export/Import)
(function (global) {
  'use strict';
  const DB_NAME = 'MagpieNestDB';
  const DB_VERSION = 1;
  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('nests')) db.createObjectStore('nests', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('finds')) {
          const store = db.createObjectStore('finds', { keyPath: 'id' });
          store.createIndex('nestId', 'nestId', { unique: false });
        }
        if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  function tx(storeName, mode, fn) {
    return openDB().then((db) => new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, mode);
      const store = transaction.objectStore(storeName);
      const result = fn(store);
      transaction.oncomplete = () => resolve(result && result.result !== undefined ? result.result : result);
      transaction.onerror = () => reject(transaction.error);
    }));
  }

  async function ensureDefaultNest() {
    const nests = await getAllNests();
    if (nests.length === 0) {
      const def = { id: 'nest-main', name: 'My Nest', createdAt: Date.now() };
      await saveNest(def);
      return [def];
    }
    return nests;
  }
  async function getAllNests() { return ((await tx('nests', 'readonly', (s) => s.getAll())) || []).sort((a, b) => a.createdAt - b.createdAt); }
  async function saveNest(nest) { return tx('nests', 'readwrite', (s) => s.put(nest)); }
  async function getFindsByNest(nestId) { return ((await tx('finds', 'readonly', (s) => s.getAll())) || []).filter((f) => f.nestId === nestId); }
  async function getAllFinds() { return (await tx('finds', 'readonly', (s) => s.getAll())) || []; }
  async function saveFind(find) { return tx('finds', 'readwrite', (s) => s.put(find)); }
  async function deleteFind(id) { return tx('finds', 'readwrite', (s) => s.delete(id)); }
  async function getSetting(key, fallback) { const row = await tx('settings', 'readonly', (s) => s.get(key)); return row ? row.value : fallback; }
  async function setSetting(key, value) { return tx('settings', 'readwrite', (s) => s.put({ key, value })); }
  // Like finds, pieces built here since the backup was made stay in the nest
  function joinPieces(here, backup) {
    const pieces = new Map([...((here && here.pieces) || []), ...(backup.pieces || [])].map((p) => [p.id, p]));
    return pieces.size ? { ...backup, pieces: [...pieces.values()] } : backup;
  }
  async function exportAll() {
    return { format: 'magpie-nest-bundle', version: 1, exportedAt: new Date().toISOString(), nests: await getAllNests(), finds: await getAllFinds() };
  }
  async function importAll(bundle) {
    if (!bundle || bundle.format !== 'magpie-nest-bundle' || !Array.isArray(bundle.finds)) throw new Error('Not a valid Magpie nest backup file.');
    if (Array.isArray(bundle.nests)) {
      const here = new Map((await getAllNests()).map((n) => [n.id, n]));
      for (const n of bundle.nests) await saveNest(joinPieces(here.get(n.id), n));
    }
    for (const f of bundle.finds) await saveFind(f);
    return { nests: (bundle.nests || []).length, finds: bundle.finds.length };
  }

  global.MagpieStore = { ensureDefaultNest, getAllNests, saveNest, getFindsByNest, getAllFinds, saveFind, deleteFind, getSetting, setSetting, exportAll, importAll };
})(window);
