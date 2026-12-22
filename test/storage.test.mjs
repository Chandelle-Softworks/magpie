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
