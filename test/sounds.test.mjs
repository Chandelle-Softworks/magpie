import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const web = new URL('../web/', import.meta.url);
const text = (name) => readFileSync(new URL(name, web), 'utf8');

// A page with sound already allowed. `played` collects [bytes of the recording, gain].
async function page(android) {
  const played = [], touch = [], listeners = {};
  let clock = 0;
  class AudioContext {
    state = 'running';
    resume() { this.state = 'running'; return Promise.resolve(); }
    suspend() { this.state = 'suspended'; return Promise.resolve(); }
    decodeAudioData(name) { return Promise.resolve(name); }
    createGain() { return { gain: {}, connect() {} }; }
    createBufferSource() {
      let volume;
      const source = { connect(v) { volume = v; return v; }, start() { played.push([source.buffer, volume.gain.value]); } };
      return source;
    }
  }
  class XMLHttpRequest {
    open(_, url) { this.url = url; }
    send() { this.response = Object.assign(new String(this.url), { byteLength: 1 }); this.onload(); }
  }
  const window = { addEventListener: (type, f) => { listeners[type] = f; }, AudioContext, XMLHttpRequest, MagpieAndroid: android, document: { hidden: false, addEventListener: (type, f) => { if (type === 'visibilitychange') listeners.visibility = f; else touch.push(f); } } };
  runInNewContext(text('sounds.js'), { window, XMLHttpRequest, performance: { now: () => clock }, Math });
  touch[0]();
  await new Promise((r) => setTimeout(r, 5));
  return { sounds: window.MagpieSounds, document: window.document, listeners, played, wait: (ms) => { clock += ms; } };
}

test('every recording is there, cached for offline use, and as long as the code says', async () => {
  const { sounds } = await page();
  const files = readdirSync(new URL('sounds/', web)).filter((f) => f.endsWith('.wav')).map((f) => f.slice(0, -4));
  assert.deepEqual([...sounds.FILES].sort(), files.sort());
  for (const name of files) assert.ok(text('sw.js').includes(`'./sounds/${name}.wav'`), name);
  for (const { name, ms, notes } of sounds.CALLS) {
    const wav = readFileSync(new URL(`sounds/${name}.wav`, web));
    assert.equal(Math.round((wav.length - 44) / wav.readUInt32LE(28) * 1000), ms, name);
    let end = 0;
    for (const [from, to] of notes) { assert.ok(from >= end && to > from && to <= ms, name); end = to; }
  }
  const java = readFileSync(new URL('../android/src/com/chandellesoftworks/magpie/Voice.java', import.meta.url), 'utf8');
  assert.match(java, /CALL_REST_MS = 60000;/);
  assert.ok(java.includes(`CALL_MS = {${sounds.CALLS.map((c) => c.ms).join(', ')}}`));
});

test('a wingbeat is over before the one after next', async () => {
  for (const f of readdirSync(new URL('sounds/', web)).filter((n) => n.startsWith('beat-'))) {
    const wav = readFileSync(new URL(`sounds/${f}`, web));
    assert.ok((wav.length - 44) / wav.readUInt32LE(28) <= 0.16, f);
  }
});

test('a call plays the recording her bill is moving to', async () => {
  const { sounds, played, wait } = await page();
  for (const { name, ms } of sounds.CALLS) {
    wait(60000);
    sounds.hear('call', { ms });
    assert.match(String(played.pop()[0]), new RegExp(name));
  }
});

test('she is heard when the page says what she does', async () => {
  const { listeners, played } = await page();
  listeners.magpie({ detail: { name: 'land' } });
  listeners.magpie({ detail: { name: 'call', ms: 800 } });
  assert.equal(played.length, 2);
  assert.match(String(played[1][0]), /call-2/);
});

test('out of sight she lets go of the speaker, and has it back when she returns', async () => {
  const { sounds, document, listeners, played } = await page();
  document.hidden = true;
  listeners.visibility();
  document.hidden = false;
  assert.equal(sounds.hear('land'), false);
  listeners.visibility();
  assert.equal(sounds.hear('land'), true);
  assert.equal(played.length, 1);
});

test('a take-off is heard with its first wingbeats, dying away, and then her wings are quiet for a while', async () => {
  const { sounds, played, wait } = await page();
  assert.equal(sounds.hear('beat'), false);
  assert.equal(sounds.hear('takeoff'), true);
  for (let t = 0; t < 5000; t += 117) { wait(117); sounds.hear('beat'); }
  assert.ok(played.length >= 4 && played.length <= 7, String(played.length));
  for (let i = 2; i < played.length; i++) assert.ok(played[i][1] < played[i - 1][1]);
  assert.equal(sounds.hear('takeoff'), false);
  assert.equal(sounds.hear('land'), true);
  wait(20000);
  assert.equal(sounds.hear('beat'), false);
  assert.equal(sounds.hear('takeoff'), true);
  assert.equal(sounds.hear('preen'), false);
});

test('she calls at most once a minute, and a call nobody heard does not count', async () => {
  let quiet = true;
  const { sounds, wait } = await page({ phoneIsQuiet: () => quiet });
  assert.equal(sounds.hear('call', { ms: 560 }), false);
  assert.equal(sounds.callDue(), true);
  quiet = false;
  assert.equal(sounds.hear('call', { ms: 560 }), true);
  wait(59000);
  assert.equal(sounds.callDue(), false);
  assert.equal(sounds.hear('call', { ms: 560 }), false);
  wait(1000);
  assert.equal(sounds.hear('call', { ms: 560 }), true);
});

test('switched off, or with the phone on silent, she makes no sound', async () => {
  let quiet = false; const told = [];
  const { sounds, played } = await page({ phoneIsQuiet: () => quiet, setSounds: (on) => told.push(on) });
  sounds.setOn(false);
  sounds.hear('call', { ms: 560 });
  sounds.setOn(true);
  quiet = true;
  sounds.hear('call', { ms: 560 });
  assert.equal(played.length, 0);
  quiet = false;
  sounds.hear('call', { ms: 560 });
  assert.equal(played.length, 1);
  assert.deepEqual(told, [false, true]);
});

test('there is always a call to pick', async () => {
  const window = {};
  runInNewContext(text('sounds.js'), { window, performance: { now: () => 0 }, Math });
  for (let i = 0; i < 300; i++) assert.ok(window.MagpieSounds.pickCall().notes.length > 0);
});
