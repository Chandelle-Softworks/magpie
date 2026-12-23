import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const window = {};
runInNewContext(readFileSync(new URL('../web/nestbird.js', import.meta.url)).toString(), { window });
const { create, stance, footing } = window.MagpieNestBird;

test('she stands outside what she holds, facing it, and does not flicker at the top', () => {
  const centre = { x: 200, y: 300 };
  assert.equal(stance(centre, { x: 270, y: 280 }).flip, false);
  assert.ok(stance(centre, { x: 270, y: 280 }).body.x > 270);
  assert.equal(stance(centre, { x: 130, y: 280 }).flip, true);
  assert.ok(stance(centre, { x: 130, y: 280 }).body.x < 130);
  for (const was of [true, false]) assert.equal(stance(centre, { x: 203, y: 230 }, was).flip, was);
});

test('held still under a finger she comes down to stand, and flies again once it moves off', () => {
  let f = footing(null, { x: 0, y: 0 }, 0);
  for (let t = 0; t <= 600; t += 100) f = footing(f, { x: t / 5, y: 0 }, t);
  assert.equal(f.stand, false, 'moving');
  f = footing(f, { x: 121, y: 0 }, 1200);
  assert.equal(f.stand, false, 'not still for long enough');
  f = footing(f, { x: 121, y: 0 }, 1400);
  assert.equal(f.stand, true);
  assert.equal(footing(f, { x: 150, y: 0 }, 1500).stand, true, 'a small move is a hop');
  assert.equal(footing(f, { x: 200, y: 0 }, 1500).stand, false);
});

test('without WebGL she leaves it to the drawn magpie', () => {
  assert.equal(create({}), null);
  window.Magpie3D = { create: () => null };
  assert.equal(create({}), null);
});
