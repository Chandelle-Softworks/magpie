import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../web/cloud.js', import.meta.url), 'utf8');

// A phone with `mine` in the nest, and a OneDrive holding `cloud` (null for none, an Error for no connection)
function phone(mine, cloud) {
  const finds = new Map(mine.map((f) => [f.id, f]));
  const nests = new Map([['n1', { id: 'n1', name: 'Mine' }]]);
  const p = { cloud, linked: false, synced: 0, calls: [], finds, nests };
  const bundle = () => ({ format: 'magpie-nest-bundle', nests: [...nests.values()], finds: [...finds.values()] });
  const window = {};
  const answer = (o) => queueMicrotask(() => window.MagpieCloudCallback(JSON.stringify(o)));
  p.answer = answer;
  window.MagpieAndroid = {
    getCloudBackupStatus: () => JSON.stringify({ linked: p.linked, providerLabel: 'OneDrive', lastSyncedAt: p.synced }),
    signInToOneDrive() { p.calls.push('signIn'); p.linked = true; answer({ ok: true, signedIn: true }); },
    pickNewCloudBackupFile(name, provider) { p.calls.push(`pick ${provider}`); answer({ ok: true, providerLabel: 'This phone', onPhone: true }); },
    readCloudBackup() {
      if (p.cloud instanceof Error) answer({ ok: false, error: p.cloud.message });
      else answer(p.cloud === null ? { ok: true, empty: true } : { ok: true, content: p.cloud });
    },
    writeCloudBackup(json) { p.calls.push('write'); p.cloud = json; p.synced = 1; answer({ ok: true, lastSyncedAt: 1 }); }
  };
  const MagpieStore = {
    getSetting: async (_, fallback) => fallback, setSetting: async () => {},
    getAllFinds: async () => [...finds.values()], getAllNests: async () => [...nests.values()],
    exportAll: async () => bundle(),
    async importAll(b) {
      if (b.format !== 'magpie-nest-bundle') throw new Error('Not a valid Magpie nest backup file.');
      b.nests.forEach((n) => nests.set(n.id, n)); b.finds.forEach((f) => finds.set(f.id, f));
      return { finds: b.finds.length };
    }
  };
  runInNewContext(source, { window, MagpieStore, setTimeout, clearTimeout, location: { reload() { p.calls.push('reload'); } } });
  p.api = window.MagpieCloud;
  p.window = window;
  return p;
}
const saved = (...finds) => JSON.stringify({ format: 'magpie-nest-bundle', nests: [{ id: 'n1', name: 'Old name' }, { id: 'n2', name: 'Other' }], finds });

test('OneDrive signs in instead of opening the file picker', async () => {
  const p = phone([{ id: 'key', updatedAt: 1 }], null);
  const res = await p.api.connectNew('OneDrive');
  assert.equal(res.ok, true);
  assert.deepEqual(p.calls, ['signIn', 'write']);
  assert.equal(JSON.parse(p.cloud).finds.length, 1);
});

test('linking a new phone brings back the nest in OneDrive before writing', async () => {
  const p = phone([{ id: 'key', updatedAt: 5, note: 'new' }], saved({ id: 'key', updatedAt: 2, note: 'old' }, { id: 'coin', updatedAt: 1 }));
  const res = await p.api.connectNew('OneDrive');
  assert.equal(res.finds, 1);
  assert.equal(p.finds.get('key').note, 'new');
  assert.equal(p.nests.get('n1').name, 'Mine');
  assert.ok(p.nests.has('n2'));
  assert.deepEqual(JSON.parse(p.cloud).finds.map((f) => f.id).sort(), ['coin', 'key']);
});

test('a OneDrive nest that could not be read is never written over', async () => {
  for (const cloud of [new Error('offline'), '{"half":']) {
    const p = phone([], cloud);
    assert.equal((await p.api.connectNew('OneDrive')).ok, false);
    assert.equal((await p.api.backupNow(true)).ok, false);
    assert.ok(!p.calls.includes('write'));
    // Once it can be read, the next backup picks up where linking stopped
    p.cloud = saved({ id: 'coin', updatedAt: 1 });
    assert.equal((await p.api.backupNow(true)).ok, true);
    assert.ok(p.finds.has('coin'));
  }
});

test('sign-in still finishes when Android closed Magpie behind the browser', async () => {
  const p = phone([], saved({ id: 'coin', updatedAt: 1 }));
  p.linked = true;
  p.answer({ ok: true, signedIn: true });
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(p.calls, ['write', 'reload']);
});

test('Google Drive uses the picker and says when the file landed on the phone', async () => {
  const p = phone([], null);
  const res = await p.api.connectNew('Google Drive');
  assert.deepEqual(p.calls, ['pick Google Drive']);
  assert.equal(res.onPhone, true);
  assert.equal(res.provider, 'This phone');
});

// As windows/src/Nest.cs does it: the file may be written over only as it was when the nest last took it in
function pc(mine, cloud) {
  const p = phone(mine, cloud), a = p.window.MagpieAndroid, write = a.writeCloudBackup;
  let read = null;
  Object.assign(p, { linked: true, synced: 1, seen: cloud });
  const from = a.readCloudBackup;
  a.readCloudBackup = () => { read = p.cloud; from(); };
  a.cloudBackupTaken = () => { p.seen = read; };
  a.writeCloudBackup = (json) => { if (p.cloud !== p.seen) { p.answer({ ok: false, stale: true, error: 'changed' }); return; } write(json); p.seen = json; };
  return p;
}

test('a PC takes in what the phone wrote since, pieces of the nest included, before it writes', async () => {
  const p = pc([{ id: 'key', updatedAt: 1 }], saved());
  p.nests.get('n1').pieces = [{ id: 'twig', x: 1 }];
  p.cloud = JSON.stringify({ format: 'magpie-nest-bundle', nests: [{ id: 'n1', name: 'Old name', pieces: [{ id: 'twig', x: 9 }, { id: 'feather', x: 2 }] }], finds: [{ id: 'coin', updatedAt: 1 }] });
  assert.equal((await p.api.backupNow(true)).ok, true);
  const now = JSON.parse(p.cloud);
  assert.deepEqual(now.finds.map((f) => f.id).sort(), ['coin', 'key']);
  assert.deepEqual(now.nests[0], { id: 'n1', name: 'Mine', pieces: [{ id: 'twig', x: 1 }, { id: 'feather', x: 2 }] });
});

test('a PC never writes over a changed backup it could not take in, however often it tries', async () => {
  const p = pc([{ id: 'key', updatedAt: 1 }], saved());
  for (const broken of ['{"half":', '{"format":"something else"}']) {
    p.cloud = broken;
    for (let i = 0; i < 3; i++) assert.equal((await p.api.backupNow(true)).ok, false);
    assert.equal((await p.api.restoreFromLinked()).ok, false);
    assert.equal((await p.api.backupNow(true)).ok, false);
    assert.equal(p.cloud, broken);
  }
});
