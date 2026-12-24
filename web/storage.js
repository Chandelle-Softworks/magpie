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
      transaction.oncomplete = () => resolve(result && 'result' in result ? result.result : result);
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
  async function getFind(id) { return tx('finds', 'readonly', (s) => s.get(id)); }
  async function deleteFind(id) { return tx('finds', 'readwrite', (s) => s.delete(id)); }
  async function getSetting(key, fallback) { const row = await tx('settings', 'readonly', (s) => s.get(key)); return row ? row.value : fallback; }
  async function setSetting(key, value) { return tx('settings', 'readwrite', (s) => s.put({ key, value })); }
  // Like finds, pieces built here since the backup was made stay in the nest
  function joinPieces(here, backup) {
    const pieces = new Map([...((here && here.pieces) || []), ...(backup.pieces || [])].map((p) => [p.id, p]));
    return pieces.size ? { ...backup, pieces: [...pieces.values()] } : backup;
  }
  // Read and write a row in one step, so the nest and the perched magpie cannot overwrite each other.
  // change(row) returns the new row, or null to leave it alone.
  async function updateRow(storeName, key, change) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite');
      const store = transaction.objectStore(storeName);
      let value;
      const req = store.get(key);
      req.onsuccess = () => { value = change(req.result || null); if (value) store.put(value); };
      transaction.oncomplete = () => resolve(value);
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
    });
  }
  async function updateSetting(key, change) { return (await updateRow('settings', key, (row) => ({ key, value: change(row ? row.value : null) }))).value; }
  async function updateFind(id, change) { return updateRow('finds', id, (find) => find && change(find)); }

  // What was flung out of the nest lately. A hungry magpie goes and fetches it. Each one is a row of its
  // own among the settings, so it stays on this device and out of backups.
  const FLUNG = 'flung:', FLUNG_MAX = 40, FLUNG_FOR = 30 * 24 * 60 * 60 * 1000;
  const flungRange = () => IDBKeyRange.bound(FLUNG, FLUNG + '\uffff');
  async function getFlung() { return ((await tx('settings', 'readonly', (s) => s.getAll(flungRange()))) || []).map((r) => r.value).sort((a, b) => a.at - b.at); }
  async function dropFlung(id) { return tx('settings', 'readwrite', (s) => s.delete(FLUNG + id)); }
  async function addFlung(find, at = Date.now()) {
    await setSetting(FLUNG + find.id, { find, at });
    const all = await getFlung();
    for (const [i, f] of all.entries()) if (i < all.length - FLUNG_MAX || at - f.at > FLUNG_FOR) await dropFlung(f.find.id);
  }
  async function exportAll() {
    return { format: 'magpie-nest-bundle', version: 1, exportedAt: new Date().toISOString(), nests: await getAllNests(), finds: await getAllFinds(), taste: await getSetting('taste', null), childGrudge: await getSetting('childGrudge', 0) };
  }
  async function importAll(bundle) {
    if (!bundle || bundle.format !== 'magpie-nest-bundle' || !Array.isArray(bundle.finds)) throw new Error('Not a valid Magpie nest backup file.');
    if (Array.isArray(bundle.nests)) {
      const here = new Map((await getAllNests()).map((n) => [n.id, n]));
      for (const n of bundle.nests) await saveNest(joinPieces(here.get(n.id), n));
    }
    // Only a trinket already here keeps its hoard mark, and not if it was made Mine or written on here since the
    // backup. Anything else out of a backup counts as the user's own, which she never throws out by herself.
    const marks = new Map((await getAllFinds()).filter((f) => f.level !== 'mine' && !f.note).map((f) => [f.id, f.hoard]));
    for (const { hoard, ...f } of bundle.finds) await saveFind(hoard && marks.get(f.id) === hoard ? { ...f, hoard } : f);
    // Her taste travels with the nest: lessons from the backup join the ones learned here
    if (bundle.taste && global.MagpieTaste) await updateSetting('taste', (mine) => MagpieTaste.merge(mine, bundle.taste));
    // And so does her grudge against children. The same backup twice does not make it worse.
    if (bundle.childGrudge > 0) await updateSetting('childGrudge', (mine) => Math.max(mine || 0, Number(bundle.childGrudge)));
    return { nests: (bundle.nests || []).length, finds: bundle.finds.length };
  }

  global.MagpieStore = { ensureDefaultNest, getAllNests, saveNest, getFindsByNest, getAllFinds, saveFind, getFind, updateFind, deleteFind, getSetting, setSetting, updateSetting, getFlung, addFlung, dropFlung, exportAll, importAll };
})(window);
