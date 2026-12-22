import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInContext, createContext } from 'node:vm';

const web = new URL('../web/', import.meta.url);

function loadCutter() {
  const ctx = {};
  ctx.window = ctx;
  createContext(ctx);
  for (const name of ['oklab.js', 'cutter.js']) {
    runInContext(readFileSync(new URL(name, web), 'utf8'), ctx, { filename: name });
  }
  return ctx.MagpieCutter;
}

const cutter = loadCutter();

// ---- A tiny painter, so scenes need no canvas ----
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function scene(w, h, background) {
  const data = new Uint8ClampedArray(w * h * 4);
  const img = { width: w, height: h, data };
  const set = (x, y, [r, g, b]) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const p = (y * w + x) * 4;
    data[p] = r; data[p + 1] = g; data[p + 2] = b; data[p + 3] = 255;
  };
  const paint = {
    img,
    rect(x0, y0, x1, y1, color) {
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) set(x, y, color);
      return paint;
    },
    // A disc shaded from `from` (upper left) to `to` (lower right)
    disc(cx, cy, radius, from, to = from) {
      for (let y = cy - radius; y <= cy + radius; y++) {
        for (let x = cx - radius; x <= cx + radius; x++) {
          if ((x - cx) ** 2 + (y - cy) ** 2 > radius * radius) continue;
          const t = Math.max(0, Math.min(1, ((x - cx) + (y - cy)) / (2.83 * radius) + 0.5));
          set(x, y, from.map((v, i) => Math.round(v + (to[i] - v) * t)));
        }
      }
      return paint;
    },
    noise(amount, seed) {
      const next = random(seed);
      for (let i = 0; i < w * h; i++) {
        const d = (next() - 0.5) * 2 * amount;
        for (let c = 0; c < 3; c++) data[i * 4 + c] = data[i * 4 + c] + d;
      }
      return paint;
    }
  };
  paint.rect(0, 0, w, h, background);
  return paint;
}

const count = (mask) => mask.reduce((sum, v) => sum + (v >= 128 ? 1 : 0), 0);

const SLATE = [43, 48, 56];
const COPPER_LIT = [255, 170, 110];
const COPPER_DARK = [110, 52, 24];

// A white card with dark print on it, next to a smaller copper coin with no white in it at all
function cardAndCoin(seed) {
  const s = scene(160, 160, SLATE);
  s.rect(22, 45, 82, 115, [244, 244, 240]);
  for (let y = 53; y < 108; y += 9) {
    for (let x = 28; x < 76; x += 6) s.rect(x, y, x + 2, y + 3, [28, 28, 32]);
  }
  s.disc(118, 80, 24, COPPER_LIT, COPPER_DARK);
  return s.noise(3, seed).img;
}

test('a coin that glints in colour is shiny and a printed white card is not', () => {
  const img = cardAndCoin(1);
  const coin = cutter.segmentSubject(img, 118 / 160, 80 / 160);
  const card = cutter.segmentSubject(img, 52 / 160, 80 / 160);
  assert.ok(coin.ok && card.ok);
  assert.equal(coin.isShiny, true, `coin shine ${coin.shine}`);
  assert.equal(card.isShiny, false, `card shine ${card.shine}`);
});

test('the auto target is the bright coin, not the larger white card', () => {
  const seg = cutter.segmentSubject(cardAndCoin(2));
  assert.ok(seg.ok);
  assert.ok(seg.cx > 0.6, `locked at x=${seg.cx}`);
  assert.equal(seg.isShiny, true);
});

test('a plain white card on a dark table is not shiny', () => {
  const img = scene(160, 160, SLATE).rect(40, 50, 120, 110, [246, 246, 243]).noise(3, 3).img;
  const seg = cutter.segmentSubject(img);
  assert.ok(seg.ok);
  assert.equal(seg.isShiny, false, `shine ${seg.shine}`);
});

test('the auto target holds still between two equal objects as the frames flicker', () => {
  const frame = (seed) => scene(160, 160, SLATE)
    .disc(44, 80, 22, COPPER_LIT, COPPER_DARK)
    .disc(116, 80, 22, COPPER_LIT, COPPER_DARK)
    .noise(9, seed).img;

  let lock = cutter.segmentSubject(frame(100));
  assert.ok(lock.ok);
  const startSide = lock.cx < 0.5;
  for (let i = 1; i <= 16; i++) {
    const seg = cutter.segmentSubject(frame(100 + i), null, null, { prefer: { x: lock.cx, y: lock.cy } });
    assert.ok(seg.ok, `frame ${i}`);
    assert.equal(seg.cx < 0.5, startSide, `frame ${i} jumped to x=${seg.cx}`);
    assert.equal(seg.isShiny, lock.isShiny, `frame ${i} shine flipped (${seg.shine})`);
    lock = seg;
  }
});

test('a held target keeps its object even when another one scores higher', () => {
  const img = scene(160, 160, SLATE)
    .disc(40, 80, 14, COPPER_LIT, COPPER_DARK)
    .disc(104, 80, 30, COPPER_LIT, COPPER_DARK)
    .noise(3, 5).img;
  assert.ok(cutter.segmentSubject(img).cx > 0.5);
  const held = cutter.segmentSubject(img, null, null, { prefer: { x: 0.25, y: 0.5, hold: true } });
  assert.ok(held.ok && held.cx < 0.4, `held at x=${held.cx}`);
});

// ---- Tap, slide and circle selection ----
const GOLD = [226, 180, 62];
const BLUE = [70, 150, 190];
const at = (x, y, w = 200) => y * w + x;

function goldDisc() {
  return scene(200, 200, SLATE).disc(100, 100, 44, GOLD).noise(3, 7).img;
}

function farthestFrom(mask, w, cx, cy) {
  let far = 0;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] < 128) continue;
    far = Math.max(far, Math.hypot((i % w) - cx, Math.floor(i / w) - cy));
  }
  return far;
}

// A ring of points, in pixels
function ringOf(cx, cy, rx, ry = rx, turns = 1, points = 48) {
  const out = [];
  for (let i = 0; i <= points * turns; i++) {
    const a = (i * 2 * Math.PI) / points;
    out.push({ x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) });
  }
  return out;
}
const normalised = (points, w, h = w) => points.map((p) => ({ x: p.x / w, y: p.y / h }));

test('a tap never changes more than a twentieth of the picture', () => {
  const img = goldDisc();
  const cap = 200 * 200 * cutter.TAP_MAX_SHARE;
  const empty = new Uint8Array(200 * 200);

  // The disc is 15% of the picture: a tap on it adds a bite, not the disc
  const bite = cutter.smartAddRegionAt(img, empty, 0.5, 0.5);
  assert.ok(bite.added > 300 && bite.added <= cap, `added ${bite.added}`);
  assert.ok(bite.mask[at(100, 100)] >= 128);
  assert.ok(farthestFrom(bite.mask, 200, 100, 100) <= 46, 'the bite left the disc');

  // A tap beside the bite adds the next one
  const more = cutter.smartAddRegionAt(img, bite.mask, 0.5, 70 / 200);
  assert.ok(more.added > 100 && more.added <= cap, `then added ${more.added}`);

  // Removing is held to the same limit, and so is a tap on the open table
  const whole = cutter.segmentSubject(img, 0.5, 0.5).mask;
  assert.ok(count(whole) > 5400, `the pointed-at disc is ${count(whole)}`);
  const cut = cutter.smartRemoveRegionAt(img, whole, 0.5, 0.5);
  assert.ok(cut.removed > 300 && cut.removed <= cap, `removed ${cut.removed}`);
  assert.equal(count(cut.mask), count(whole) - cut.removed);
  const table = cutter.smartAddRegionAt(img, empty, 0.1, 0.1);
  assert.ok(table.added <= cap, `added ${table.added} of table`);
});

test('a tap takes a small part whole and stops at its edge', () => {
  const img = scene(200, 200, SLATE).disc(100, 100, 14, GOLD).rect(150, 92, 190, 108, BLUE).noise(3, 12).img;
  const res = cutter.smartAddRegionAt(img, new Uint8Array(200 * 200), 0.5, 0.5);
  const area = Math.PI * 14 * 14;
  assert.equal(res.whole, true);
  assert.ok(res.added > 0.85 * area && res.added < 1.2 * area, `added ${res.added} of ${Math.round(area)}`);
  assert.ok(farthestFrom(res.mask, 200, 100, 100) <= 16);
});

test('a slide selects what the finger passes over, not everything around where it began', () => {
  const img = goldDisc();
  const stroke = cutter.beginSmartStroke(img, 70 / 200, 0.5);
  for (let x = 74; x <= 130; x += 4) stroke.moveTo(x / 200, 0.5);
  const region = stroke.region();

  for (const x of [72, 100, 128]) assert.ok(region[at(x, 100)] >= 128, `missed the path at x=${x}`);
  assert.ok(region[at(100, 124)] < 128 && region[at(100, 76)] < 128, 'spread sideways off the path');
  assert.ok(count(region) > 500 && count(region) < 1900, `area ${count(region)}`);
  for (let i = 0; i < region.length; i++) {
    if (region[i] >= 128) assert.ok(Math.abs(Math.floor(i / 200) - 100) <= 13, `row ${Math.floor(i / 200)}`);
  }
});

test('an edge beside the finger holds the slide, soft or hard', () => {
  // A gold disc with its rim blended into the table over three pixels
  const s = scene(200, 200, SLATE);
  for (let y = 40; y < 160; y++) {
    for (let x = 40; x < 160; x++) {
      const t = Math.max(0, Math.min(1, (45.5 - Math.hypot(x - 100, y - 100)) / 3));
      if (t > 0) s.rect(x, y, x + 1, y + 1, GOLD.map((v, i) => Math.round(SLATE[i] + (v - SLATE[i]) * t)));
    }
  }
  const img = s.noise(3, 11).img;

  // Down the inside of the rim, six pixels from it
  const stroke = cutter.beginSmartStroke(img, 138 / 200, 88 / 200);
  for (let y = 90; y <= 112; y += 2) stroke.moveTo(138 / 200, y / 200);
  const region = stroke.region();
  assert.ok(region[at(138, 100)] >= 128);
  assert.ok(farthestFrom(region, 200, 100, 100) <= 47, `leaked to ${farthestFrom(region, 200, 100, 100)}`);
  assert.ok(region[at(142, 100)] >= 128, 'stops short of the rim');
});

test('a slide that starts on the selection takes pixels away, and later adds leave that gap alone', () => {
  const img = scene(200, 200, SLATE)
    .disc(100, 100, 44, GOLD)
    .rect(150, 92, 190, 108, BLUE)
    .noise(3, 8).img;
  const whole = cutter.segmentSubject(img, 0.5, 0.5).mask;
  const before = count(whole);
  assert.ok(whole[at(100, 100)] >= 128);

  const stroke = cutter.beginSmartStroke(img, 0.5, 0.5);
  for (let x = 104; x <= 120; x += 4) stroke.moveTo(x / 200, 0.5);
  const cut = cutter.applyRegion(whole, stroke.region(), false);
  assert.ok(cut.changed > 200 && cut.changed < 1100, `removed ${cut.changed}`);
  assert.equal(count(cut.mask), before - cut.changed);
  assert.ok(cut.mask[at(100, 100)] < 128, 'the middle is gone');
  assert.ok(cut.mask[at(138, 100)] >= 128, 'the rim is kept');

  // Tap the blue tab to add it: the hole in the gold must not fill back in
  const added = cutter.smartAddRegionAt(img, cut.mask, 170 / 200, 100 / 200);
  assert.ok(added.added > 300, `added ${added.added}`);
  assert.ok(added.mask[at(170, 100)] >= 128);
  assert.ok(added.mask[at(100, 100)] < 128, 'the hole was filled back in');
});

test('tapping a selected part removes it and leaves the rest', () => {
  const img = scene(200, 200, SLATE)
    .disc(70, 100, 20, GOLD)
    .rect(120, 85, 150, 115, BLUE)
    .noise(3, 9).img;
  let mask = cutter.segmentSubject(img, 0.35, 0.5).mask;
  mask = cutter.smartAddRegionAt(img, mask, 135 / 200, 100 / 200).mask;
  assert.ok(mask[at(70, 100)] >= 128 && mask[at(135, 100)] >= 128);

  const res = cutter.smartRemoveRegionAt(img, mask, 135 / 200, 100 / 200);
  assert.ok(res.ok && res.removed > 700 && res.removed <= 2000, `removed ${res.removed}`);
  assert.ok(res.mask[at(135, 100)] < 128, 'the tapped part is gone');
  assert.ok(res.mask[at(70, 100)] >= 128, 'the other part stays');
});

test('a ring is told from a line, a scrub, a hook and a dot', () => {
  const ring = cutter.closedLoop(ringOf(100, 100, 60), 24);
  assert.ok(ring && ring.length > 40, 'a full circle');
  assert.ok(cutter.closedLoop(ringOf(100, 100, 70, 30), 24), 'a squashed ring');

  // Ends that do not quite meet, and a tail that runs past the start
  assert.ok(cutter.closedLoop(ringOf(100, 100, 60, 60, 0.95), 24), 'nearly closed');
  const overshot = ringOf(100, 100, 60, 60, 1.2);
  const trimmed = cutter.closedLoop(overshot, 24);
  assert.ok(trimmed && trimmed.length < overshot.length, 'overshoot not trimmed');

  const line = Array.from({ length: 40 }, (_, i) => ({ x: 20 + i * 4, y: 60 + i }));
  assert.equal(cutter.closedLoop(line, 24), null, 'a line');
  const scrub = Array.from({ length: 60 }, (_, i) => ({ x: 100 + 50 * Math.sin(i / 4), y: 100 + (i % 3) }));
  assert.equal(cutter.closedLoop(scrub, 24), null, 'a scrub back and forth');
  assert.equal(cutter.closedLoop(ringOf(100, 100, 60, 60, 0.7), 24), null, 'a hook');
  assert.equal(cutter.closedLoop(ringOf(100, 100, 6), 24), null, 'a dot');
});

// A black battery lying on a table: glossy body with a pale reflection along it and printing on the
// label, a copper end, and a soft shadow underneath. `clutter` puts other dark things at the frame
// edge, which is what used to make the black body pass for background.
function battery(table, clutter, seed) {
  const w = 200, h = 200;
  const s = scene(w, h, table);
  const truth = new Uint8Array(w * h);
  const data = s.img.data;
  const put = (x, y, c, isBattery) => {
    const p = (y * w + x) * 4;
    data[p] = c[0]; data[p + 1] = c[1]; data[p + 2] = c[2];
    if (isBattery) truth[y * w + x] = 1;
  };
  // Grain in the table, and a little fall-off across it
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const g = 1 + 0.12 * Math.sin(y * 0.7 + Math.sin(x * 0.05) * 3) - 0.1 * (x + y) / (w + h);
      put(x, y, table.map((v) => v * g));
    }
  }
  if (clutter) s.rect(20, 0, 150, 26, [22, 22, 26]).rect(0, 150, 14, 200, [30, 28, 30]);
  for (let y = 112; y < 120; y++) {
    for (let x = 58; x < 160; x++) {
      const p = (y * w + x) * 4, k = 0.72 + 0.035 * (y - 112);
      put(x, y, [data[p] * k, data[p + 1] * k, data[p + 2] * k]);
    }
  }
  for (let y = 86; y < 114; y++) {
    const sheen = Math.exp(-(((y - 86) / 28 - 0.3) ** 2) / 0.03);
    for (let x = 56; x < 142; x++) put(x, y, [20 + 24 * sheen, 20 + 24 * sheen, 24 + 24 * sheen], true);
    for (let x = 142; x < 160; x++) put(x, y, [186, 108, 58].map((v) => v * (0.7 + 0.5 * sheen)), true);
  }
  for (let y = 94; y < 106; y++) for (let x = 160; x < 164; x++) put(x, y, [170, 172, 176], true);
  for (let x = 62; x < 150; x++) { put(x, 92, [215, 215, 220], true); put(x, 93, [235, 235, 238], true); }
  for (let x = 70; x < 128; x += 5) {
    for (let y = 100; y < 107; y++) { put(x, y, [230, 228, 220], true); put(x + 1, y, [230, 228, 220], true); }
  }
  s.noise(5, seed);
  return { img: s.img, truth };
}

function graded(mask, truth) {
  let hit = 0, spill = 0, total = 0;
  for (let i = 0; i < truth.length; i++) {
    const on = mask[i] >= 128;
    if (truth[i]) { total++; if (on) hit++; } else if (on) spill++;
  }
  return { hit: hit / total, spill: spill / total };
}

const LIGHT_TABLE = [205, 196, 180];
const DARK_WOOD = [96, 72, 52];

test('tapping a black battery picks the battery, even with other dark things at the frame edge', () => {
  for (const [name, table, clutter] of [
    ['light table', LIGHT_TABLE, false],
    ['light table, dark clutter', LIGHT_TABLE, true],
    ['dark wood', DARK_WOOD, false],
    ['dark wood, dark clutter', DARK_WOOD, true]
  ]) {
    const { img, truth } = battery(table, clutter, 5);
    const seg = cutter.segmentSubject(img, 100 / 200, 97 / 200);
    const got = graded(seg.mask, truth);
    assert.ok(seg.ok, name);
    assert.ok(got.hit >= 0.85, `${name}: only ${got.hit.toFixed(2)} of the battery`);
    assert.ok(got.spill <= 0.1, `${name}: spilled ${got.spill.toFixed(2)}`);
  }
});

test('circling a black battery finds the battery inside the ring', () => {
  for (const [name, table] of [['light table', LIGHT_TABLE], ['dark wood', DARK_WOOD]]) {
    const { img, truth } = battery(table, true, 6);
    const loop = normalised(ringOf(110, 100, 64, 30), 200);
    const res = cutter.objectInLoop(img, loop);
    const got = graded(res.mask, truth);
    assert.equal(res.found, true, name);
    assert.ok(got.hit >= 0.85, `${name}: only ${got.hit.toFixed(2)} of the battery`);
    assert.ok(got.spill <= 0.15, `${name}: spilled ${got.spill.toFixed(2)}`);

    // The same ring through the app's entry point
    const seg = cutter.segmentSubject(img, 0.55, 0.5, { loop });
    assert.ok(seg.ok && graded(seg.mask, truth).hit >= 0.85, `${name}: segmentSubject with a ring`);
  }
});

test('a ring round one of two objects takes that one and nothing of the other', () => {
  const img = cardAndCoin(6);
  const res = cutter.objectInLoop(img, normalised(ringOf(118, 80, 33), 160));
  const coin = Math.PI * 24 * 24;
  assert.equal(res.found, true);
  assert.ok(count(res.mask) > 0.85 * coin && count(res.mask) < 1.15 * coin, `took ${count(res.mask)} of ${Math.round(coin)}`);
  assert.ok(farthestFrom(res.mask, 160, 118, 80) <= 27);
  for (let y = 45; y < 115; y++) assert.ok(res.mask[y * 160 + 60] < 128, 'took some of the card');
});

test('a ring round nothing in particular takes the circled area', () => {
  const img = scene(200, 200, SLATE).noise(3, 13).img;
  const res = cutter.objectInLoop(img, normalised(ringOf(100, 100, 40), 200));
  const area = Math.PI * 40 * 40;
  assert.equal(res.found, false);
  assert.ok(count(res.mask) > 0.8 * area && count(res.mask) < 1.25 * area, `took ${count(res.mask)}`);
});

function dimmed(img, gain) {
  const data = new Uint8ClampedArray(img.data);
  for (let i = 0; i < data.length; i += 4) {
    for (let c = 0; c < 3; c++) data[i + c] = data[i + c] * gain;
  }
  return { width: img.width, height: img.height, data };
}

test('a darker exposure of the same scene gives the same verdict', () => {
  const img = cardAndCoin(4);
  const bright = cutter.segmentSubject(img, 118 / 160, 80 / 160);
  for (const gain of [0.9, 0.8, 0.7]) {
    const dim = dimmed(img, gain);
    const coin = cutter.segmentSubject(dim, 118 / 160, 80 / 160);
    const card = cutter.segmentSubject(dim, 52 / 160, 80 / 160);
    assert.equal(coin.isShiny, true, `coin shine ${coin.shine} at ${gain}`);
    assert.equal(card.isShiny, false, `card shine ${card.shine} at ${gain}`);
    assert.ok(Math.abs(coin.shine - bright.shine) < 0.15, `coin ${bright.shine} became ${coin.shine} at ${gain}`);
  }
});

test('a matte white mug with a dark handle gap is not shiny', () => {
  for (let seed = 0; seed < 6; seed++) {
    const s = scene(156, 156, [92, 70, 52]);
    s.disc(56, 80, 30, [245, 243, 238], [175, 171, 164]);
    s.disc(56, 90, 8, [40, 30, 24]);
    const mug = cutter.segmentSubject(s.noise(11, 30 + seed).img, 56 / 156, 68 / 156);
    assert.ok(mug.ok);
    assert.equal(mug.isShiny, false, `mug shine ${mug.shine}`);
  }
});
