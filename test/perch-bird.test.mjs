import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const context = vm.createContext({ console });
vm.runInContext(readFileSync(fileURLToPath(new URL('../web/perch-bird.js', import.meta.url)), 'utf8'), context);
const { VIEW, SPOT, seat, wings, across, follow, sticker, gripOf, wood, dive } = context.MagpieOverSums;

function picture(w, h, solid) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (solid(x, y)) data[(y * w + x) * 4 + 3] = 255;
  return data;
}

test('sitting, she takes up no more of the screen than she needs', () => {
  const feet = { x: 80, y: 96 }, sits = seat('right', false, feet), flies = wings(false, false);
  assert.ok(sits.w * sits.h < flies.w * flies.h);
  assert.ok(seat('left', false, feet).w > sits.w, 'her tail is on that side');
  assert.ok(seat('left', false, feet, true).w > seat('left', false, feet).w, 'and further out when she stretches');
  assert.ok(seat('right', true, feet).w > sits.w && seat('right', true, feet).h > sits.h, 'more room for what she carries');
});

test('in flight there is room for her wings all round, and for a large find', () => {
  for (const [carrying, large] of [[false, false], [true, false], [true, true]]) {
    const w = wings(carrying, large), x = across(carrying, large);
    assert.ok(w.w <= VIEW && w.h <= VIEW);
    assert.ok(w.w - x >= 75 && w.h - SPOT.y >= 75);
  }
  assert.ok(across(true, false) >= 95, 'her bill is up to 66 from her middle, and a find 54 across');
  assert.ok(wings(true, true).h - SPOT.y >= 150);
});

test('her body has the same place in the window whether she sits or flies, and gets there gently after take-off', () => {
  assert.deepEqual({ ...follow({ x: 500, y: 300 }, { x: 0, y: 0 }) }, { x: 500 - SPOT.x, y: 300 - SPOT.y });
  assert.equal(follow({ x: 500, y: 300 }, { x: 20, y: 0 }).x, 520 - SPOT.x);
});

test('she picks a thing up at the size it has on the screen, and carries it small', () => {
  const s = sticker({ w: 232, h: 132 }, { w: 100, h: 50 });
  assert.equal((s.w - 32 * 0.5), 100);
  assert.equal(s.small, 0.54);
  assert.equal(sticker({ w: 72, h: 72 }, { w: 20, h: 20 }).small, 1, 'small things are not blown up');
  assert.equal(sticker({ w: 132, h: 232 }, { w: 100, h: 100 }).h, 116, 'nor more than its height allows');
  const wide = sticker({ w: 1032, h: 532 }, { w: 400, h: 200 });
  assert.ok(Math.abs(wide.w - 32 * 0.15 - 150) < 1e-9, 'nothing larger than her window');
});

test('she holds a cutout by its highest spot, and its weight hangs below that', () => {
  const bar = gripOf(picture(100, 40, (x, y) => y >= 10 && y < 20 && x >= 10 && x < 90), 100, 40);
  assert.equal(bar.y, 0.25);
  assert.ok(Math.abs(bar.x - 0.5) < 0.01);
  assert.ok(Math.abs(bar.turn) < 10);
  // Highest at its left end, with all its weight to the right: that swings down, clockwise
  const slope = gripOf(picture(100, 100, (x, y) => Math.abs(x - y) < 4), 100, 100);
  assert.ok(slope.turn > 40 && slope.turn < 50);
  assert.deepEqual({ ...gripOf(picture(10, 10, () => false), 10, 10) }, { x: 0.5, y: 0, turn: 0 });
});

test('the branch is solid right under her feet and ends before the edge of its picture', () => {
  const k = 2, w = 88 * k, h = 30 * k, data = wood(w, h, k, 9, 52), alpha = (x, y) => data[(Math.round(y * k) * w + Math.round(x * k)) * 4 + 3];
  assert.equal(alpha(52, 11), 255);
  assert.equal(alpha(52, 7), 0);
  assert.equal(alpha(87, 11), 0);
  assert.ok(alpha(0, 11) > 200, 'it comes in from the edge of the screen');
});

test('a dive comes down past the point, never through it, and goes up on the other side', () => {
  const screen = { w: 411, h: 914 };
  for (const at of [{ x: 200, y: 400 }, { x: 30, y: 120 }, { x: 390, y: 880 }]) for (const side of [-1, 1]) {
    const path = Array.from({ length: 101 }, (_, i) => dive(at, side, screen, i / 100)), low = path.reduce((a, b) => (b.y > a.y ? b : a));
    assert.ok(low.y < at.y - 20 && low.y > at.y - 50, `${low.y} over ${at.y}`);
    assert.ok(Math.abs(low.x - at.x) < 12);
    assert.ok(Math.sign(path[0].x - at.x) === side && Math.sign(path[100].x - at.x) === -side);
    assert.ok(path[0].y < low.y - 80 && path[100].y < low.y - 40);
    for (let i = 1; i < path.length; i++) assert.ok(Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y) < 30, 'no jumps');
  }
});
