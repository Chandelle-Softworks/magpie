// The magpie over other apps: what the bird of bird/magpie3d.js does when PerchService.java (Android) asks.
// The page is laid out as if it were the whole screen, in dp from its top left corner, but it is looked at
// through a window of VIEW by VIEW dp. `view` is where that window is. Every frame Android hears where it
// should be; the page shifts by the same amount, so she stays put in the window while the window flies.
// Android moves the window a moment before the new picture is in it. That goes unseen as long as her place in
// the window stays the same, so it does, sitting or flying, and only the right and bottom edges come and go.
(function (global) {
  'use strict';

  const SIZE = 132;                 // bill to tail tip, in dp
  const VIEW = 320;                 // room for her, spread wings and a large find
  const SPOT = { x: 80, y: 66 };    // where in the window her body is: just clear of wings and tail
  const LADEN = 96, LARGE = 150;    // the same, across, with a find in her bill, and with one at its full size
  const STEP = 40;                  // on her feet, hops included, she stays this close to where she landed
  const SHIFT = 0.1;                // seconds in which she goes from one to the other, unseen because she is flying
  const LOOT = 54;                  // longest side of what she carries, once she has it home
  const STICKER_PAD = 16;           // empty border cutter.js leaves round a sticker, in its own pixels
  const SETTLE = 0.09;              // seconds in which the window catches up with her after take-off
  const WOOD = { w: 88, h: 30, stand: 52, top: 9 }; // the branch, in dp; she stands 52 dp from the edge
  const CLEAR = 34, CLOSE = 22;     // her middle passes this far above what she dives at: a near miss, and a nearer one when she is furious
  const DIVE_MS = 1150, FAST_MS = 820;
  const OUTSIDE = 150;              // this far past the edge she is out of sight

  /* ---------- sums, tested without a screen ---------- */

  // How large the window has to be. Sitting, no more than she takes up, because touches there are hers and
  // not the app's; `feet` is where they are in the window. Stretching, preening and the like take more (`busy`).
  function seat(facing, carrying, feet, busy = false) {
    const back = busy ? 90 : 66, front = carrying ? 74 : 46, down = carrying ? 44 : 36;
    return { w: feet.x + (facing === 'right' ? front : back), h: feet.y + down };
  }
  function wings(carrying, large) {
    return { w: 2 * across(carrying, large), h: SPOT.y + (large ? 170 : carrying ? 130 : 90) };
  }
  function across(carrying, large) { return large ? LARGE : carrying ? LADEN : SPOT.x; }

  // Where the window goes when her body is at `middle`; `lag` is what is still left of where it stood before
  function follow(middle, lag, spot = SPOT.x) { return { x: middle.x - spot + lag.x, y: middle.y - SPOT.y + lag.y }; }

  // How big to show a sticker so that the thing on it is as big as it is on the screen, but not more than fits
  function sticker(natural, thing, most = 150) {
    const inner = { w: Math.max(1, natural.w - 2 * STICKER_PAD), h: Math.max(1, natural.h - 2 * STICKER_PAD) };
    const k = Math.min(thing.w / inner.w, thing.h / inner.h, most / inner.w, most / inner.h), side = Math.max(inner.w, inner.h) * k;
    return { w: natural.w * k, h: natural.h * k, small: Math.min(1, LOOT / side) };
  }

  // The highest solid spot of a cutout, as shares of the picture: what she takes in her bill. `turn` is how
  // far it swings, in degrees, until its weight hangs straight below that.
  function gripOf(data, w, h) {
    let grip = null, sx = 0, sy = 0, n = 0;
    for (let y = 0; y < h; y++) {
      let from = -1;
      for (let x = 0; x < w; x++) {
        const solid = data[(y * w + x) * 4 + 3] > 200;
        if (solid) { sx += x; sy += y; n++; }
        if (grip) continue;
        if (solid && from < 0) from = x;
        if (from >= 0 && (!solid || x === w - 1)) grip = { x: (from + x) / 2, y };
      }
    }
    if (!grip) return { x: 0.5, y: 0, turn: 0 };
    const dx = sx / n - grip.x, dy = sy / n - grip.y;
    return { x: grip.x / w, y: grip.y / h, turn: Math.hypot(dx, dy) < 2 ? 0 : Math.atan2(dx, dy) * 180 / Math.PI };
  }

  // Bare wood to put her feet on, growing in from the left edge: bark lit from above, thinner towards the
  // end, with a broken-off side shoot. w by h pixels, k of them to a dp; the top of the wood is at `top` where
  // she stands, at `stand` (dp). Gives RGBA.
  function wood(w, h, k, top, stand) {
    const out = new Uint8ClampedArray(w * h * 4);
    const hash = (x, y) => { const v = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return v - Math.floor(v); };
    const noise = (x, y) => { const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v); return (hash(i, j) * (1 - a) + hash(i + 1, j) * a) * (1 - b) + (hash(i, j + 1) * (1 - a) + hash(i + 1, j + 1) * a) * b; };
    const end = w / k - 3;
    const thick = (x) => (4.1 - 1.5 * x / end + 0.55 * (noise(x * 0.16, 3) - 0.5) + 0.9 * Math.exp(-(((x - 27) / 3.2) ** 2))) * Math.min(1, Math.sqrt(Math.max(0, (end - x) / 1.6)));
    const bend = (x) => -2.2 * Math.sin(x / end * 2.6) + 1.1 * (noise(x * 0.07, 9) - 0.5);
    const middle = top + thick(stand) - bend(stand);
    const shoot = { x: 27, y: middle + bend(27), dx: 0.66, dy: 0.75, long: 12 };
    const paint = (i, across, along, r, seed) => {      // across: -1 at the top edge to 1 at the bottom
      const fibre = noise(along * 0.35 + seed, across * 5 + seed) * 0.6 + noise(along * 1.6, across * 11 + seed) * 0.4, crack = noise(along * 0.5, across * 8 + 40 + seed);
      const round = Math.sqrt(Math.max(0, 1 - across * across)), light = 0.30 + 0.62 * Math.max(0, -across * 0.72 + round * 0.6) + 0.10 * round;
      const lichen = Math.max(0, noise(along * 0.22 + 20, across * 1.7 + seed) - 0.66) * 2.2, v = light * (0.62 + 0.62 * fibre) * (crack < 0.24 ? 0.55 : 1);
      const edge = Math.min(1, (1 - Math.abs(across)) * r * k);
      if (edge * 255 <= out[i + 3]) return;
      out[i] = (128 + 30 * lichen) * v * 1.25; out[i + 1] = (106 + 50 * lichen) * v * 1.22; out[i + 2] = (86 + 30 * lichen) * v * 1.2; out[i + 3] = 255 * edge;
    };
    for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
      const x = (px + 0.5) / k, y = (py + 0.5) / k, i = (py * w + px) * 4, r = thick(x);
      if (r > 0.1) { const a = (y - middle - bend(x)) / r; if (Math.abs(a) < 1) paint(i, a, x, r, 1); }
      const along = (x - shoot.x) * shoot.dx + (y - shoot.y) * shoot.dy, off = (y - shoot.y) * shoot.dx - (x - shoot.x) * shoot.dy, sr = 1.9 - 0.05 * along;
      if (along > 2 && along < shoot.long && Math.abs(off) < sr) paint(i, off / sr, along, sr, 7);
    }
    return out;
  }

  // A dive at a point: from `side` of it (-1 is left) and above, down past it and up again on the other side.
  // `t` runs from 0 to 1, and from a standstill she gets faster and faster. She is lowest a little over halfway.
  function dive(at, side, screen, t, clear = CLEAR) {
    const u = 2 * Math.pow(t, 1.5) - 1, room = Math.max(60, side < 0 ? at.x - 40 : screen.w - 40 - at.x), out = Math.max(60, side < 0 ? screen.w - 40 - at.x : at.x - 40);
    const high = Math.min(Math.max(90, at.y - 70), screen.h * 0.36), low = at.y - clear;
    return u < 0 ? { x: at.x - side * u * Math.min(170, room), y: low - high * u * u } : { x: at.x - side * u * Math.min(170, out), y: low - high * 0.6 * u * u };
  }

  global.MagpieOverSums = { VIEW, SPOT, seat, wings, across, follow, sticker, gripOf, wood, dive };

  // ---- From here on, only inside the Android app ----
  const android = global.MagpieBirdAndroid;
  if (!android) return;

  const layer = document.getElementById('screen');
  let screen = { w: 400, h: 800 }, home = null, bird = null, turn = 0;
  let view = { x: 0, y: 0 }, lag = { x: 0, y: 0 }, last = 0, flying = false, finger = null, hunting = 0, sent = '';
  let calm = false;                 // less motion: she is simply there
  let large = false;                // she is after something, or has it and it is still as large as on the screen
  let spot = SPOT.x;
  let stood = { x: 0, y: 0 }, laden = false, sprawled = false; // when the size of the window was last settled
  let busy = false;                 // on an errand
  let loot = null;                  // { node, img, small }

  function place(at) {
    const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000), middle = { x: at.box.x + at.box.size / 2, y: at.box.y + at.box.size / 2 };
    last = now;
    if (at.mode === 'air') {
      if (!flying) { flying = true; const to = follow(middle, { x: 0, y: 0 }, spot); lag = { x: view.x - to.x, y: view.y - to.y }; if (Math.hypot(lag.x, lag.y) > VIEW) lag = { x: 0, y: 0 }; tellSize(null); }
      const fade = Math.exp(-dt / SETTLE);
      lag = { x: lag.x * fade, y: lag.y * fade };
      spot += (across(Boolean(loot), large) - spot) * (1 - Math.exp(-dt / SHIFT));
      view = follow(middle, lag, spot);
    } else {
      // With less motion she is somewhere else without having flown there
      const moved = !sent || (!flying && Math.hypot(at.feet.x - stood.x, at.feet.y - stood.y) > (finger ? 2 : STEP));
      if (moved) view = follow(middle, { x: 0, y: 0 }, spot = across(Boolean(loot), large));
      if (moved || flying || laden !== Boolean(loot) || sprawled !== sprawls(at)) { stood = at.feet; tellSize(at); }
      flying = false;
    }
    // Whole pixels, or the window and the page would round apart
    const k = global.devicePixelRatio || 1, x = Math.round(view.x * k) / k, y = Math.round(view.y * k) / k;
    layer.style.transform = `translate(${-x}px,${-y}px)`;
    const where = `${x},${y}`;
    if (where !== sent) { sent = where; android.moved(x, y); }
  }
  const sprawls = (at) => Boolean(at.act) && at.act !== 'tail' && at.act !== 'shift';
  function tellSize(at) {
    laden = Boolean(loot); sprawled = Boolean(at) && sprawls(at);
    const s = at ? seat(at.facing, Boolean(loot), { x: at.feet.x - view.x, y: at.feet.y - view.y }, sprawled) : wings(Boolean(loot), large);
    android.size(s.w, s.h);
  }

  const edge = () => { const p = bird.where().body; return { x: p.x < screen.w / 2 ? -OUTSIDE : screen.w + OUTSIDE, y: Math.max(40, p.y - 90) }; };

  // One errand at a time: what Android hears about is only the newest
  async function errand(name, job) {
    const mine = ++turn;
    busy = true;
    wide(false);
    stopHunting();
    let ok = false;
    // A failed errand ends with her being sent home, so that one must not fail in its turn
    try { ok = await job(() => mine === turn); } catch (err) { console.error(name, err && err.stack); ok = name === 'home'; }
    if (mine !== turn) return;
    busy = false;
    android.done(name, Boolean(ok));
  }

  function wide(on) {
    if (large === on) return;
    large = on;
    if (flying) tellSize(null);
  }

  function stopHunting() { hunting++; if (bird) bird.lookAt(null); }

  function empty() { if (loot) { bird.release(); loot = null; } }

  function load(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Unreadable find'));
      img.src = url;
    });
  }

  // The cutout, ready to hang from her bill by its highest spot
  async function wrap(url, thing) {
    const img = await load(url), c = document.createElement('canvas'), k = Math.min(1, 160 / Math.max(img.width, img.height));
    c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, c.width, c.height);
    const grip = gripOf(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height), size = sticker({ w: img.width, h: img.height }, thing);
    const node = document.createElement('div');
    node.style.cssText = `width:0;height:${size.h * size.small}px`;
    img.style.cssText = `position:absolute;width:${size.w}px;height:${size.h}px;left:${-grip.x * size.w}px;top:${-grip.y * size.h - 2}px;transform-origin:${grip.x * 100}% ${grip.y * 100}%;transition:transform .5s ease-in-out`;
    node.appendChild(img);
    // Where the bill has to be for the cutout to lie exactly over the thing
    const pad = STICKER_PAD * size.w / img.width;
    return { node, img, size, grip, at: { x: thing.x + grip.x * size.w - pad, y: thing.y + grip.y * size.h - pad } };
  }

  // Home may move while she is on her way, when the phone is turned
  async function land() {
    let to;
    do { to = home; if (!(await bird.land(to))) return false; } while (to !== home);
    return true;
  }

  global.MagpieOver = {
    // The screen in dp, and her perch: { x, y, facing }. Called again when the phone turns or she is moved.
    room(w, h, x, y, facing) {
      screen = { w, h };
      home = { x, y, facing };
      layer.style.width = w + 'px';
      layer.style.height = h + 'px';
      if (!bird) wake(); else if (!busy && !finger) { bird.sit(home); sent = ''; }
    },

    home() { finger = null; errand('home', land); },

    // Over to the thing, and back with it
    fetch(url, x, y, w, h, still) {
      calm = still;
      errand('fetch', async (mine) => {
        const next = await wrap(url, { x, y, w, h });
        if (!mine()) return false;
        empty();
        wide(true);
        if (!(await bird.grab(next.at, () => { loot = next; android.grabbed(); return next.node; }, { near: 5 }))) { if (mine()) wide(false); return false; }
        requestAnimationFrame(() => { next.img.style.transform = `rotate(${next.grip.turn}deg) scale(${next.size.small})`; });
        setTimeout(() => { if (mine()) wide(false); }, 600);
        return land();
      });
    },

    eat(x, y, still) {
      calm = still;
      errand('eat', async (mine) => {
        if (!(await bird.eat({ x, y }, { pecks: 4 })) || !mine()) return false;
        android.ate();
        return land();
      });
    },

    // Up, down at it as if she meant it, and away again at the last moment. Then round and down at the next one:
    // `spots` has { x, y } for every time she comes down. Fury (0 to 1) makes her faster and brings her closer.
    dive(spots, fury = 0) {
      errand('dive', async (mine) => {
        const takes = DIVE_MS + (FAST_MS - DIVE_MS) * fury, clear = CLEAR + (CLOSE - CLEAR) * fury;
        for (const [i, at] of spots.entries()) {
          const side = bird.where().body.x < at.x ? -1 : 1, top = dive(at, side, screen, 0, clear);
          bird.lookAt(at);
          if (!(await bird.flyTo(top, { near: 24, quick: i > 0 || fury > 0.5 })) || !mine()) return false;
          bird.lookAt(null);
          const began = performance.now();
          await new Promise((over) => {
            bird.drive(() => {
              const t = Math.min(1, (performance.now() - began) / takes);
              if (t === 1) setTimeout(over);
              return dive(at, side, screen, t, clear);
            }).then(over);
          });
          if (!mine()) return false;
        }
        return mine() && land();
      });
    },

    // Off to the nest with it, past the edge of the screen, and back
    stash() {
      errand('stash', async (mine) => {
        await bird.flyTo(edge());
        empty();
        return mine() && land();
      });
    },

    leave() {
      errand('leave', () => bird.leave());
    },

    forget() { empty(); },

    // Lets go. Android does the falling, because it goes further down than this window reaches.
    letGo() {
      if (!loot) { android.fell(0, 0, 0, 0); return; }
      const { img, size, grip } = loot, r = img.getBoundingClientRect(), out = bird.release();
      const at = { x: r.left + r.width / 2 + view.x, y: r.top + r.height / 2 + view.y };
      loot = null;
      android.fell(at.x, at.y, Math.max(size.w, size.h) * size.small, ((out && out.angle) || 0) * 180 / Math.PI + grip.turn);
      if (bird.mode === 'stand') tellSize(bird.where());
    },

    // She goes where the finger goes, on the wing
    follow(x, y) {
      const first = !finger;
      finger = { x, y };
      if (first) errand('follow', () => bird.flyTo(() => finger, { quick: true }));
    },

    // Put down on another screen (Windows): she is where she was, counted from that screen's corner
    moveTo(x, y) { finger = null; turn++; busy = false; bird.sit({ x, y, facing: home.facing }); sent = ''; },

    // Birds search by looking hard at one spot after the other
    search(on) {
      stopHunting();
      if (!on || bird.mode !== 'stand') return;
      const mine = hunting;
      const next = () => {
        if (mine !== hunting) return;
        const spot = { x: screen.w * (0.12 + 0.76 * Math.random()), y: screen.h * (0.1 + 0.8 * Math.random()) };
        bird.lookAt(spot);
        setTimeout(next, 260 + 520 * Math.random());
      };
      next();
    },
    lookAt(x, y) { stopHunting(); bird.lookAt({ x, y }); },

    call(ms) { bird.call({ duration: ms, notes: (global.MagpieSounds.CALLS.find((c) => c.ms === ms) || {}).notes }); }, // Voice.java plays it
    startle() { if (bird.mode === 'stand') bird.startle(); },
    rouse() { if (bird.mode === 'stand') bird.rouse(); },
    show(on) { if (!bird) return; bird.show(on); if (on && !busy && !finger) { bird.sit(home); sent = ''; } }
  };

  // The wood she perches on stays when she flies off, so it is a picture in a window of its own
  function branch() {
    const k = Math.min(4, global.devicePixelRatio || 1), c = document.createElement('canvas');
    c.width = Math.round(WOOD.w * k); c.height = Math.round(WOOD.h * k);
    c.getContext('2d').putImageData(new ImageData(wood(c.width, c.height, k, WOOD.top, WOOD.stand), c.width, c.height), 0, 0);
    android.wood(c.toDataURL(), WOOD.w, WOOD.h, WOOD.stand, WOOD.top);
  }

  function wake() {
    bird = global.Magpie3D.create({ layer, size: SIZE, fidget: 1.6, fps: 60, still: () => calm, frame: place });
    if (!bird) { android.failed('no WebGL 2'); return; }
    android.ready();
    branch();
  }

  android.open(SPOT.x, SPOT.y);
})(typeof window !== 'undefined' ? window : globalThis);
