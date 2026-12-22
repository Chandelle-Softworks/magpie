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

// ---- Tap and drag selection ----
const GOLD = [226, 180, 62];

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

test('dragging grows the region a little at a time and an edge stops it', () => {
  const img = goldDisc();
  const stroke = cutter.beginSmartStroke(img, 0.5, 0.5);

  const sizes = [6, 14, 24, 34].map((reach) => count(stroke.regionAt(reach)));
  for (let i = 1; i < sizes.length; i++) assert.ok(sizes[i] > sizes[i - 1], `sizes ${sizes}`);

  // Through matching material the region reaches about as far as the finger has gone
  const near = stroke.regionAt(20);
  assert.ok(count(near) > 0.6 * Math.PI * 20 * 20 && count(near) < 1.3 * Math.PI * 20 * 20, `area ${count(near)}`);
  assert.ok(farthestFrom(near, 200, 100, 100) <= 24);

  // Dragging well past the rim fills the disc and stays inside it
  const past = stroke.regionAt(80);
  assert.ok(count(past) > 0.9 * Math.PI * 44 * 44, `area ${count(past)}`);
  assert.ok(farthestFrom(past, 200, 100, 100) <= 46, `leaked to ${farthestFrom(past, 200, 100, 100)}`);

  // Coming back shrinks it again
  assert.equal(count(stroke.regionAt(14)), sizes[1]);
});

test('a soft, anti-aliased edge holds the drag just as a hard one does, and the region reaches it', () => {
  // The same gold disc, with its rim blended into the table over three pixels
  const s = scene(200, 200, SLATE);
  for (let y = 40; y < 160; y++) {
    for (let x = 40; x < 160; x++) {
      const t = Math.max(0, Math.min(1, (45.5 - Math.hypot(x - 100, y - 100)) / 3));
      if (t > 0) s.rect(x, y, x + 1, y + 1, GOLD.map((v, i) => Math.round(SLATE[i] + (v - SLATE[i]) * t)));
    }
  }
  const img = s.noise(3, 11).img;

  // Start 14 pixels inside the rim and drag 60 pixels past it
  const stroke = cutter.beginSmartStroke(img, 130 / 200, 0.5);
  const reached = stroke.regionAt(74);
  assert.ok(farthestFrom(reached, 200, 100, 100) <= 47, `leaked to ${farthestFrom(reached, 200, 100, 100)}`);
  assert.ok(reached[100 * 200 + 141] >= 128, 'stops short of the rim');
});

test('a drag that starts on the selection takes pixels away, and later adds leave that gap alone', () => {
  const img = scene(200, 200, SLATE)
    .disc(100, 100, 44, GOLD)
    .rect(150, 92, 190, 108, [70, 150, 190])
    .noise(3, 8).img;
  const whole = cutter.segmentSubject(img, 0.5, 0.5).mask;
  const before = count(whole);
  assert.ok(whole[100 * 200 + 100] >= 128);

  const bite = cutter.beginSmartStroke(img, 0.5, 0.5).regionAt(16);
  const cut = cutter.applyRegion(whole, bite, false);
  assert.ok(cut.changed > 400 && cut.changed < 1100, `removed ${cut.changed}`);
  assert.equal(count(cut.mask), before - cut.changed);
  assert.ok(cut.mask[100 * 200 + 100] < 128, 'the middle is gone');
  assert.ok(cut.mask[100 * 200 + 135] >= 128, 'the rim is kept');

  // Tap the blue tab to add it: the hole in the gold must not fill back in
  const added = cutter.smartAddRegionAt(img, cut.mask, 170 / 200, 100 / 200);
  assert.ok(added.added > 300, `added ${added.added}`);
  assert.ok(added.mask[100 * 200 + 170] >= 128);
  assert.ok(added.mask[100 * 200 + 100] < 128, 'the hole was filled back in');
});

test('tapping a selected part removes it', () => {
  const img = scene(200, 200, SLATE)
    .disc(70, 100, 34, GOLD)
    .rect(120, 70, 170, 130, [70, 150, 190])
    .noise(3, 9).img;
  let mask = cutter.segmentSubject(img, 0.35, 0.5).mask;
  mask = cutter.smartAddRegionAt(img, mask, 145 / 200, 100 / 200).mask;
  assert.ok(mask[100 * 200 + 70] >= 128 && mask[100 * 200 + 145] >= 128);

  const res = cutter.smartRemoveRegionAt(img, mask, 145 / 200, 100 / 200);
  assert.ok(res.ok && res.removed > 2000, `removed ${res.removed}`);
  assert.ok(res.mask[100 * 200 + 145] < 128, 'the tapped part is gone');
  assert.ok(res.mask[100 * 200 + 70] >= 128, 'the other part stays');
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
