import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = (name) => readFileSync(new URL(`../web/${name}`, import.meta.url)).toString();
const window = {};
runInNewContext(read('bird/magpie3d.js'), { window });
const { spring, chase, curve, create, supported } = window.Magpie3D;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const rest = { x: 0, y: 0, vx: 0, vy: 0, cx: 0, cy: 0 }, how = { w: 13.8, leash: 230, rise: 0.18, size: 170 };

test('a spring gets there without overshoot, whatever the frame rate', () => {
  for (const dt of [1 / 120, 1 / 60, 1 / 25]) {
    const s = { x: 0, v: 0 }; let most = 0;
    for (let t = 0; t < 1; t += dt) most = Math.max(most, spring(s, 1, 14, dt));
    assert.ok(Math.abs(s.x - 1) < 0.01 && most < 1.001, `${dt}: ${s.x} ${most}`);
  }
});

test('her bill stays on what she holds, however fast it is dragged', () => {
  let a = { ...rest }, was = { x: 0, y: 0 }, worst = 0;
  for (let i = 1; i <= 60; i++) {
    const goal = { x: 200 * Math.sin(i / 6), y: 160 * Math.cos(i / 9) - 160 };
    a = chase(a, goal, was, 1 / 60, how); was = goal; worst = Math.max(worst, dist(a, goal));
  }
  assert.ok(worst < 2, `${worst}`);
});

test('a long flight never jumps, and ends where she is wanted', () => {
  let a = { ...rest }, was = null, fastest = 0; const goal = { x: -300, y: 700 };
  for (let i = 0; i < 120; i++) { const n = chase(a, goal, was, 1 / 60, how); fastest = Math.max(fastest, dist(n, a)); a = n; was = goal; }
  assert.ok(fastest < 36, `${fastest}`);
  assert.ok(dist(a, goal) < 1, `${dist(a, goal)}`);
});

test('a movement never goes past its keys', () => {
  const f = curve([[0, 0], [0.3, 1], [0.6, 1], [1, 0]]);
  for (let t = 0; t <= 1; t += 0.01) assert.ok(f(t) >= -1e-9 && f(t) <= 1 + 1e-9);
  assert.equal(f(0.3), 1);
});

test('without 3D graphics she says so instead of failing', () => {
  assert.equal(supported(), false);
  assert.equal(create(), null);
});

test('she works offline: her files are in the web app\'s cache list', () => {
  for (const f of ['three.min', 'body', 'model', 'magpie3d']) assert.ok(read('sw.js').includes(`'./bird/${f}.js'`), f);
});
