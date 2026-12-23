import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const web = new URL('../web/', import.meta.url);
const text = (name) => readFileSync(new URL(name, web), 'utf8');
const window = {};
runInNewContext(text('hoard.js'), { window, Date, Math });
const H = window.MagpieHoard;
const trinket = (more) => ({ id: 'a', title: 'Brass Key', level: 'shiny', note: '', createdAt: 0, hoard: 'brass-key', ...more });

test('she may throw out a trinket from the hoard, and nothing else', () => {
  assert.equal(H.mayThrow(trinket()), true);
  for (const hoard of [undefined, null, '', true, 'my-photo']) assert.equal(H.mayThrow(trinket({ hoard })), false);
  assert.equal(H.mayThrow({ id: 'b', title: 'Brass Key', kind: 'object', level: 'shiny' }), false, 'one saved before the hoard');
  assert.equal(H.mayThrow(undefined), false);
});

test('a trinket marked mine or written on is left alone', () => {
  assert.equal(H.mayThrow(trinket({ level: 'mine' })), false);
  assert.equal(H.mayThrow(trinket({ note: 'from Gran' })), false);
  assert.equal(H.mayThrow(trinket({ level: 'very_shiny' })), true);
});

test('a trinket gets a minute in the nest first', () => {
  const mine = { id: 'mine', createdAt: 0 };
  assert.deepEqual(H.throwable([mine, trinket()], 59000).map((f) => f.id), []);
  assert.deepEqual(H.throwable([mine, trinket()], 61000).map((f) => f.id), ['a']);
});

test('only a trinket already here keeps its mark when a backup comes in', async () => {
  const rows = { settings: new Map(), nests: new Map(), finds: new Map() };
  const store = (name) => {
    const answer = (result) => { const r = { result }; queueMicrotask(() => r.onsuccess && r.onsuccess()); return r; };
    return { get: (k) => answer(rows[name].get(k)), getAll: () => answer([...rows[name].values()]), put: (row) => { rows[name].set(row.key || row.id, row); return answer(); } };
  };
  const db = { transaction(name) { const t = { objectStore: () => store(name) }; setTimeout(() => t.oncomplete()); return t; } };
  const box = { indexedDB: { open() { const r = { result: db }; queueMicrotask(() => r.onsuccess()); return r; } } };
  box.window = box;
  runInNewContext(text('storage.js'), box);
  const S = box.MagpieStore;
  await S.saveFind(trinket({ id: 'here' }));
  await S.saveFind(trinket({ id: 'cut-again', hoard: undefined }));
  await S.saveFind(trinket({ id: 'cut-elsewhere' }));
  await S.saveFind(trinket({ id: 'mine-since', level: 'mine' }));
  await S.saveFind(trinket({ id: 'noted-since', note: 'from Gran' }));
  await S.importAll({ format: 'magpie-nest-bundle', nests: [], finds: [trinket({ id: 'here' }), trinket({ id: 'cut-again' }), trinket({ id: 'cut-elsewhere', hoard: undefined }), trinket({ id: 'new' }), trinket({ id: 'mine-since' }), trinket({ id: 'noted-since' })] });
  const kept = (await S.getAllFinds()).filter(H.mayThrow).map((f) => f.id);
  assert.deepEqual([...kept], ['here']);
  assert.equal((await S.getAllFinds()).length, 6);
});

test('every trinket has its own id and name', () => {
  assert.equal(new Set(H.TRINKETS.map((t) => t.id)).size, H.TRINKETS.length);
  for (const t of H.TRINKETS) assert.ok(t.name && H.named(t.id) === t);
});
