import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

test('a setting nobody has touched gives its default, so auto-backup starts on', async () => {
  const rows = new Map();
  const store = { get: (key) => ({ result: rows.get(key) }), put: (row) => { rows.set(row.key, row); return { result: row.key }; } };
  const db = { transaction() { const t = { objectStore: () => store }; queueMicrotask(() => t.oncomplete()); return t; } };
  const indexedDB = { open() { const r = { result: db }; queueMicrotask(() => r.onsuccess()); return r; } };
  const window = {};
  runInNewContext(readFileSync(new URL('../web/storage.js', import.meta.url), 'utf8'), { window, indexedDB });
  assert.equal(await window.MagpieStore.getSetting('cloudAutoBackup', true), true);
  await window.MagpieStore.setSetting('cloudAutoBackup', false);
  assert.equal(await window.MagpieStore.getSetting('cloudAutoBackup', true), false);
});

test('flung things wait outside the backup, the oldest going first', async () => {
  const rows = { settings: new Map(), nests: new Map(), finds: new Map() };
  const store = (name) => {
    const all = rows[name];
    const answer = (result) => { const r = { result }; queueMicrotask(() => r.onsuccess && r.onsuccess()); return r; };
    return {
      get: (key) => answer(all.get(key)),
      getAll: (range) => answer([...all].filter(([k]) => !range || (k >= range[0] && k <= range[1])).map(([, row]) => row)),
      put: (row) => { all.set(row.key || row.id, row); return answer(row.key || row.id); },
      delete: (key) => { all.delete(key); return answer(); }
    };
  };
  const db = { transaction(name) { const t = { objectStore: () => store(name) }; setTimeout(() => t.oncomplete()); return t; } };
  const box = { btoa, atob, indexedDB: { open() { const r = { result: db }; queueMicrotask(() => r.onsuccess()); return r; } }, IDBKeyRange: { bound: (a, b) => [a, b] } };
  box.window = box;
  for (const name of ['taste.js', 'storage.js']) runInNewContext(readFileSync(new URL('../web/' + name, import.meta.url), 'utf8'), box);
  const { MagpieStore: S, MagpieTaste: T } = box;

  for (let i = 0; i < 43; i++) await S.addFlung({ id: 'f' + i }, 1000 + i);
  const flung = await S.getFlung();
  assert.equal(flung.length, 40);
  assert.equal(flung[0].find.id, 'f3');
  await S.addFlung({ id: 'later' }, 1000 + 31 * 24 * 60 * 60 * 1000);
  assert.equal((await S.getFlung()).map((f) => f.find.id).join(), 'later');

  // Her taste goes with the backup, and joins what this device already taught her
  const look = { s: 1, v: new Float32Array(512).fill(0.04) };
  await S.updateSetting('taste', (t) => T.teach(t, 'a', 'kept', look, 1).taste);
  await S.setSetting('childGrudge', 40);
  const backup = JSON.parse(JSON.stringify(await S.exportAll()));
  await S.setSetting('childGrudge', 5);
  assert.equal(JSON.stringify(backup).includes('later'), false);
  await S.setSetting('taste', T.teach(null, 'b', 'dropped', look, 2).taste);
  await S.importAll(backup);
  assert.equal(await S.getSetting('childGrudge'), 40);
  assert.equal((await S.getSetting('taste')).lessons.map((l) => l.id).join(), 'a,b');
  await S.importAll({ ...backup, taste: undefined });
  assert.equal((await S.getSetting('taste')).lessons.length, 2);
});
