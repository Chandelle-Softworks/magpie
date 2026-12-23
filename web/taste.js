// Magpie's taste: how much she wants a thing, and how she learns what is worth wanting.
//
// She starts out liking whatever shines. Every lesson (a find kept, flung out, or dropped when
// told) is remembered as what the thing looked like and whether it was wanted. Something new is
// judged by its shine and by the lessons about things like it, but shiny and iridescent things
// always come first. Lessons stand on their own, so two
// phones' lessons can simply be added together.
//
// A look is { s, v }: s = how shiny, v = what it is a picture of (512 numbers from brain.js).
//
// She is a magpie, though. Her own picks always count with her; your opinion counts only while
// she has food in her. An unfed lesson is written down but not listened to until she is fed.
// No DOM here, so it can be tested on its own.
(function (global) {
  'use strict';

  const VERSION = 1;
  const MAX_LESSONS = 400;
  const MEAL = 8;              // lessons she will listen to for one treat
  const FULL_FOR = 24 * 60 * 60 * 1000;  // and she is hungry again after a day regardless
  const PICKY = 1.5;           // how shiny (s) a thing must be before she wants it, with no lessons
  const SHINE_PULL = 0.5;      // how sharply wanting rises with shine
  const DULL_MAX = 2.5;        // nothing is so dull that she cannot learn to like it
  const SHINE_MAX = 5;         // but whatever she is told, she stays a magpie:
  const TALKED_DOWN = 3;       // lessons take this much off at most, so she always goes for the shiniest things
  const ALIKE = 0.15;          // how close two looks must be for a lesson on one to count for the other
  const HOLD_BACK = 0.05;      // how hard a taste is to shift: higher needs more lessons

  // How strongly each kind of lesson speaks
  const LESSONS = {
    kept: { want: 1, weight: 0.3, opinion: false },    // she picked it and nobody objected
    chosen: { want: 1, weight: 0.5, opinion: false },  // you cut it out yourself; she was watching
    asked: { want: 1, weight: 1, opinion: false },     // you tapped her to take it, and she got a shiny thing out of it
    mine: { want: 1, weight: 1.5, opinion: true },     // marked very shiny or mine
    dropped: { want: 0, weight: 1, opinion: true },    // you tapped her to drop it
    flung: { want: 0, weight: 1, opinion: true }       // thrown out of the nest
  };

  // A look as it is kept in a lesson or a find: one byte per number, as text. Most of the numbers are
  // tiny and a few are large, so it is the square root that is stored.
  function pack(look) {
    let raw = '';
    for (const x of look.v) raw += String.fromCharCode(128 + Math.round(Math.sign(x) * Math.sqrt(Math.min(1, Math.abs(x))) * 127));
    return { s: look.s, v: btoa(raw) };
  }

  function unpack(look) {
    if (typeof look.v !== 'string') return look;
    const raw = atob(look.v), v = new Float32Array(raw.length);
    let len = 0;
    for (let i = 0; i < raw.length; i++) {
      const q = (raw.charCodeAt(i) - 128) / 127;
      v[i] = q * Math.abs(q);
      len += v[i] * v[i];
    }
    len = Math.sqrt(len) || 1;
    for (let i = 0; i < v.length; i++) v[i] /= len;
    return { s: look.s, v };
  }

  function fresh() {
    // She arrives fed, so the first few things she is told do count
    return { version: VERSION, lessons: [], belly: MEAL, fedAt: 0 };
  }

  function tidy(taste) {
    const t = taste && taste.version === VERSION && Array.isArray(taste.lessons) ? taste : fresh();
    return { version: VERSION, lessons: t.lessons, belly: Math.max(0, t.belly || 0), fedAt: t.fedAt || 0 };
  }

  function hungry(taste, now = Date.now()) {
    const t = tidy(taste);
    return t.belly <= 0 || (t.fedAt > 0 && now - t.fedAt > FULL_FOR);
  }

  function trimmed(lessons) {
    return lessons.sort((a, b) => a.t - b.t).slice(-MAX_LESSONS);
  }

  // One lesson per thing: what happened to it last is what counts.
  // Returns the new taste, and whether she listened.
  function teach(taste, id, kind, look, now = Date.now()) {
    const t = tidy(taste);
    const before = t.lessons.find((l) => l.id === id);
    const f = look ? (typeof look.v === 'string' ? look : pack(look)) : before && before.f;
    if (!LESSONS[kind] || !f) return { taste: t, heard: false };
    const opinion = LESSONS[kind].opinion;
    const heard = !opinion || !hungry(t, now);
    const lesson = { id, t: now, kind, f, heard };
    // Ignored advice leaves what she thought before in place
    if (!heard && before && before.heard) lesson.was = before.was || before.kind;
    return {
      taste: {
        ...t,
        lessons: trimmed([...t.lessons.filter((l) => l.id !== id), lesson]),
        belly: opinion && heard ? t.belly - 1 : t.belly
      },
      heard
    };
  }

  // As if it never happened
  function forget(taste, id) {
    const t = tidy(taste);
    return { ...t, lessons: t.lessons.filter((l) => l.id !== id) };
  }

  // A treat: she thinks back over what she was told lately and ignored, newest first, and
  // whatever is left of the meal goes on the next lessons.
  function feed(taste, now = Date.now()) {
    const t = tidy(taste);
    let belly = MEAL;
    const learned = new Set();
    for (const l of [...t.lessons].sort((a, b) => b.t - a.t)) {
      if (l.heard || !belly) continue;
      learned.add(l);
      belly--;
    }
    return {
      taste: {
        ...t,
        belly,
        fedAt: now,
        lessons: t.lessons.map((l) => {
          if (!learned.has(l)) return l;
          const { was, ...rest } = l;
          return { ...rest, heard: true };
        })
      },
      learned: learned.size
    };
  }

  // Two copies of her (this phone and a backup): every lesson from both, the later word winning
  function merge(a, b) {
    const x = tidy(a), y = tidy(b);
    const all = new Map();
    for (const l of [...x.lessons, ...y.lessons]) {
      if (!l || !l.id || !LESSONS[l.kind] || !l.f || typeof l.f.v !== 'string') continue;
      const had = all.get(l.id);
      if (!had || l.t > had.t || (l.t === had.t && l.heard)) all.set(l.id, l);
    }
    const later = y.fedAt > x.fedAt ? y : x;
    return { version: VERSION, lessons: trimmed([...all.values()]), belly: later.belly, fedAt: later.fedAt };
  }

  const sigmoid = (v) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, v))));
  const instinct = (look) => Math.max(-DULL_MAX, Math.min(SHINE_MAX, SHINE_PULL * (look.s - PICKY)));

  function alike(a, b) {
    let dot = 0;
    for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
    return Math.exp((dot - 1) / ALIKE);
  }

  // Works out her taste from the lessons she listened to. Every lesson pulls on things that look like
  // it, as hard as it must for the lessons to come out right and no harder (kernel logistic
  // regression). Returns look => how much she wants it, 0 to 1. Over a half, she goes for it.
  function judge(taste) {
    const lessons = [];
    for (const l of tidy(taste).lessons) {
      const kind = l.heard ? l.kind : l.was;
      if (kind) lessons.push({ ...unpack(l.f), ...LESSONS[kind] });
    }
    const n = lessons.length, near = new Float64Array(n * n), pull = new Float64Array(n), z = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      z[i] = instinct(lessons[i]);
      for (let j = 0; j <= i; j++) near[i * n + j] = near[j * n + i] = alike(lessons[i].v, lessons[j].v);
    }
    // One lesson at a time, each to where its own pull balances what is left to explain
    for (let round = 0; round < 40; round++) {
      let moved = 0;
      for (let i = 0; i < n; i++) {
        const l = lessons[i], p = sigmoid(z[i]);
        const step = (l.weight * (l.want - p) - HOLD_BACK * pull[i]) / (HOLD_BACK + l.weight * Math.max(0.05, p * (1 - p)));
        if (Math.abs(step) < 1e-4) continue;
        pull[i] += step;
        moved += Math.abs(step);
        for (let j = 0; j < n; j++) z[j] += step * near[i * n + j];
      }
      if (moved < 1e-3 * n) break;
    }
    return (look) => {
      if (!look) return 0;
      const x = unpack(look);
      let told = 0;
      for (let i = 0; i < n; i++) if (Math.abs(pull[i]) > 1e-4) told += pull[i] * alike(x.v, lessons[i].v);
      return sigmoid(instinct(x) + Math.max(-TALKED_DOWN, told));
    };
  }

  global.MagpieTaste = { pack, unpack, teach, forget, feed, merge, judge, hungry, fresh, tidy, MEAL };
})(typeof window !== 'undefined' ? window : globalThis);
