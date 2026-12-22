import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const window = {};
runInNewContext(readFileSync(new URL('../web/wings.js', import.meta.url)).toString(), { window });
const { pose, corner, bestCorner, step } = window.MagpieWings;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

test('she stays on the outside of what she holds, all the way round', () => {
  const centre = { x: 200, y: 300 };
  let flip = false;
  for (let deg = 0; deg < 720; deg += 5) {
    const a = (deg * Math.PI) / 180;
    const grip = { x: centre.x + 80 * Math.cos(a), y: centre.y + 80 * Math.sin(a) };
    const p = pose(centre, grip, flip);
    flip = p.flip;
    assert.ok(dist(p.body, centre) > 95, `${deg}: ${dist(p.body, centre)}`);
  }
});

test('she faces what she holds', () => {
  assert.equal(pose({ x: 0, y: 0 }, { x: 80, y: -40 }).flip, false);
  assert.equal(pose({ x: 0, y: 0 }, { x: -80, y: -40 }).flip, true);
});

test('the corner she holds turns and grows with the thing', () => {
  const centre = { x: 0, y: 0 };
  const flat = corner(centre, 100, 60, 0, 1, 0), turned = corner(centre, 100, 60, 90, 2, 0);
  assert.ok(flat.x > 0 && flat.y < 0);
  assert.ok(Math.abs(turned.x + flat.y * 2) < 0.001 && Math.abs(turned.y - flat.x * 2) < 0.001);
});

test('she picks a corner where she fits on screen', () => {
  const box = { left: 0, top: 0, right: 390, bottom: 680 };
  for (const at of [{ x: 30, y: 60 }, { x: 360, y: 60 }, { x: 30, y: 620 }, { x: 360, y: 620 }, { x: 195, y: 340 }]) {
    const which = bestCorner(at, 148, 148, 20, 1, box);
    const { body } = pose(at, corner(at, 148, 148, 20, 1, which));
    assert.ok(body.x > 20 && body.x < 370 && body.y > 20 && body.y < 660, JSON.stringify({ at, body }));
  }
});

test('she gets there quickly and does not overshoot, at slow and fast frame rates', () => {
  for (const seconds of [1 / 120, 1 / 60, 0.016]) {
    let at = 0, speed = 0, furthest = 0;
    for (let t = 0; t < 0.6; t += seconds) { [at, speed] = step(at, speed, 300, seconds); furthest = Math.max(furthest, at); }
    assert.ok(at > 285, `${at}`);
    assert.ok(furthest < 303, `${furthest}`);
  }
});

test('she holds a cut-out by its edge, not by the see-through corner', () => {
  const size = 48, disc = (x, y) => Math.hypot(x - 23.5, y - 23.5) < 20;
  const reach = window.MagpieWings.cutoutReach(disc, size);
  for (const [k] of reach) assert.ok(k > 0.45 && k < 0.62, `${k}`);
});
