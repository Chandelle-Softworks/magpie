// What she sounds like: recordings of real magpies, wings and twigs (credits in sounds/README.md).
// Whatever moves her tells the window what she does, and this listens:
//   dispatchEvent(new CustomEvent('magpie', { detail: { name: 'land' } }))
(function (global) {
  'use strict';

  // How long each call lasts, and when each of its notes starts and ends, in ms. Her bill can keep time with it.
  // PerchService's Voice.java knows the same lengths.
  const CALLS = [
    { name: 'call-1', ms: 560, notes: [[0, 90], [90, 160], [160, 240], [240, 325], [325, 410]] },
    { name: 'call-2', ms: 800, notes: [[0, 80], [80, 150], [150, 225], [225, 305], [305, 395], [405, 495]] },
    { name: 'call-3', ms: 860, notes: [[0, 70], [70, 140], [140, 215], [215, 280], [280, 360], [360, 450], [450, 545]] },
    { name: 'call-4', ms: 660, notes: [[30, 115], [115, 205], [205, 295], [305, 405], [430, 525]] }
  ];
  // She beats her wings about every 117 ms, so each of these is one short stroke, loud from the start
  const BEATS = ['beat-1', 'beat-2', 'beat-3'];
  const TAKEOFFS = ['takeoff-1'];
  const RUSTLES = ['rustle-1', 'rustle-2', 'rustle-3'];
  const TWIGS = ['twig-1', 'twig-2'];
  const FILES = [...CALLS.map((c) => c.name), ...TAKEOFFS, ...BEATS, ...RUSTLES, ...TWIGS];

  // What she does, and what of it can be heard: which recordings, how loud, and how soon again (ms).
  // Anything not listed is silent.
  const HEARD = {
    takeoff: { from: TAKEOFFS, gain: 0.5, gap: 120 },
    beat: { from: BEATS, gain: 0.22, gap: 90 },
    rouse: { from: TAKEOFFS, gain: 0.16, gap: 400 },
    land: { from: RUSTLES, gain: 0.3, gap: 200 },
    rummage: { from: RUSTLES, gain: 0.35, gap: 350 },
    letgo: { from: TWIGS, gain: 0.25, gap: 150 },
    peck: { from: TWIGS, gain: 0.18, gap: 120 }
  };
  const CALL_GAIN = 0.55;

  // Heard now and then, not all the time. Once she has been heard, that kind of sound rests for a while (ms);
  // `lasts` lets what belongs together through: a take-off and the wingbeats that carry her away.
  const REST = {
    call: { rest: 60000, lasts: 0 },   // over other apps too: CALL_REST_MS in Voice.java
    wings: { rest: 20000, lasts: 700 },
    twigs: { rest: 15000, lasts: 1500 }
  };
  const kindOf = (name) => (name === 'call' ? 'call' : HEARD[name].from === TWIGS || HEARD[name].from === RUSTLES ? 'twigs' : 'wings');

  let on = true, ctx = null, last = '';
  const loaded = new Map(), heardAt = {}, began = {};

  // A phone on silent or vibrate keeps her quiet too. Only the Android app can tell.
  const hushed = () => {
    try { return Boolean(global.MagpieAndroid && global.MagpieAndroid.phoneIsQuiet && global.MagpieAndroid.phoneIsQuiet()); } catch (_) { return false; }
  };

  // fetch cannot read the Android app's own files; this can
  const read = (name) => new Promise((resolve, reject) => {
    const r = new XMLHttpRequest();
    r.open('GET', `sounds/${name}.wav`);
    r.responseType = 'arraybuffer';
    r.onload = () => (r.response && r.response.byteLength ? resolve(r.response) : reject(new Error(name)));
    r.onerror = () => reject(new Error(name));
    r.send();
  });

  // Browsers allow sound only after a touch, so this runs on every one until it has worked
  function wake() {
    if (!on) return;
    const Context = global.AudioContext || global.webkitAudioContext;
    if (!Context) return;
    if (!ctx) {
      ctx = new Context();
      for (const name of FILES) {
        read(name).then((bytes) => ctx.decodeAudioData(bytes)).then((sound) => loaded.set(name, sound)).catch(() => {});
      }
    }
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
  }

  // Never the same recording twice running when there is another
  function choose(names) {
    const rest = names.length > 1 ? names.filter((n) => n !== last) : names;
    return (last = rest[Math.floor(Math.random() * rest.length)]);
  }

  // Late is worse than never: what cannot be heard now is skipped
  function play(name, gain = 1) {
    const sound = loaded.get(name);
    if (!on || !sound || ctx.state !== 'running' || (global.document && global.document.hidden) || hushed()) return false;
    const source = ctx.createBufferSource(), volume = ctx.createGain();
    source.buffer = sound;
    volume.gain.value = gain;
    source.connect(volume).connect(ctx.destination);
    source.start();
    return true;
  }

  // One of her calls, for her bill to move to: bird.call(MagpieSounds.pickCall()). The event that follows plays it.
  function pickCall() {
    const name = choose(CALLS.map((c) => c.name));
    const { ms, notes } = CALLS.find((c) => c.name === name);
    return { duration: ms, notes };
  }

  const nearest = (ms) => CALLS.reduce((best, c) => (Math.abs(c.ms - ms) < Math.abs(best.ms - ms) ? c : best));

  // How loud that kind of sound may be now, 0 to 1: full when it has rested, fading while it lasts, then nothing
  function room(kind, now) {
    const { rest, lasts } = REST[kind], since = now - (began[kind] ?? -Infinity);
    return since >= rest ? 1 : since < lasts ? 1 - since / lasts : 0;
  }
  const started = (kind, now) => { if (now - (began[kind] ?? -Infinity) >= REST[kind].rest) began[kind] = now; };

  // Whether a call would be let through now. When not, her bill had better stay shut too.
  const callDue = () => room('call', performance.now()) > 0;

  // detail.strength, 0 to 1, makes a movement softer
  function hear(name, detail) {
    const d = detail || {}, now = performance.now();
    if (name === 'call') {
      const called = callDue() && play((d.ms ? nearest(d.ms) : nearest(pickCall().duration)).name, CALL_GAIN);
      if (called) started('call', now);
      return called;
    }
    const what = HEARD[name];
    if (!what) return false;
    const kind = kindOf(name), share = room(kind, now);
    // Only a take-off lets the wings be heard, so they never start up in the middle of a flight
    if (!share || (name === 'beat' && share === 1 && began.wings !== now)) return false;
    if (now - (heardAt[name] ?? -Infinity) < what.gap) return false;
    const played = play(choose(what.from), what.gain * share * (d.strength === undefined ? 1 : Math.max(0, Math.min(1, d.strength))));
    if (played) { heardAt[name] = now; started(kind, now); }
    return played;
  }

  function setOn(value) {
    on = Boolean(value);
    if (!on && ctx) ctx.suspend().catch(() => {});
    if (on) wake();
    try { if (global.MagpieAndroid && global.MagpieAndroid.setSounds) global.MagpieAndroid.setSounds(on); } catch (_) {}
  }

  if (global.document) {
    for (const type of ['pointerup', 'keydown']) global.document.addEventListener(type, () => { if (!ctx || ctx.state !== 'running') wake(); }, true);
    // An open context counts as sound playing even when it is silent, and over other apps she would
    // take it for music and keep quiet
    global.document.addEventListener('visibilitychange', () => {
      if (!ctx) return;
      if (global.document.hidden) ctx.suspend().catch(() => {}); else wake();
    });
  }

  if (global.addEventListener) global.addEventListener('magpie', (e) => { if (e.detail) hear(e.detail.name, e.detail); });

  global.MagpieSounds = { hear, pickCall, callDue, setOn, isOn: () => on, CALLS, FILES };
})(typeof window !== 'undefined' ? window : globalThis);
