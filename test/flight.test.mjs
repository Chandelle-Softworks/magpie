import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = (name) => readFileSync(new URL('../web/' + name, import.meta.url)).toString();
const window = {};
runInNewContext(read('flight.js'), { window });
const { releaseVelocity, clearsRim, throwPath, arc } = window.MagpieFlight;

// A straight slide at a steady speed, sampled every 10 ms
const slide = (vx, vy, ms) => Array.from({ length: ms / 10 + 1 }, (_, i) => ({ t: i * 10, x: 200 + vx * i * 10, y: 300 + vy * i * 10 }));

test('release velocity comes from the last moments only', () => {
  const slowThenFast = [...slide(0.1, 0, 300), { t: 310, x: 250, y: 300 }, { t: 400, x: 430, y: 300 }];
  const v = releaseVelocity(slowThenFast, 405);
  assert.ok(Math.abs(v.vx - 2) < 0.05, `vx ${v.vx}`);
});

test('stopping before lifting is placing, not flinging', () => {
  const v = releaseVelocity(slide(2, 0, 100), 250);
  assert.equal(v.vx, 0);
  assert.equal(v.vy, 0);
});

test('a fast flick towards any side clears the rim', () => {
  for (const [vx, vy] of [[1.5, 0], [-1.5, 0], [0, -2], [0, 2]]) {
    assert.ok(clearsRim(200, 300, vx, vy, 400, 600), `${vx},${vy}`);
  }
});

test('a slow drag at the edge and a quick nudge inside both stay in the nest', () => {
  assert.equal(clearsRim(395, 300, 0.3, 0, 400, 600), false);
  assert.equal(clearsRim(60, 300, 0.8, 0, 400, 600), false);
});

test('a thrown find always ends off the screen, even thrown gently or straight up', () => {
  for (const [vx, vy] of [[0.7, 0], [-3, -1], [0, -1.2], [0, 2], [0.2, -3]]) {
    const { points } = throwPath(200, 300, vx, vy, 400, 700, 120);
    const end = points.at(-1);
    assert.ok(end.x < -120 || end.x > 520 || end.y > 820 || end.y < -120, JSON.stringify(end));
  }
});

test('the arc starts and ends where it is told', () => {
  const pts = arc({ x: 0, y: 0 }, { x: 50, y: -80 }, { x: 100, y: 20 });
  assert.deepEqual({ ...pts[0] }, { x: 0, y: 0 });
  assert.deepEqual({ ...pts.at(-1) }, { x: 100, y: 20 });
  assert.ok(Math.min(...pts.map((p) => p.y)) < 0);
});

test('every script the page loads is kept for offline use', () => {
  const sw = read('sw.js');
  for (const [, src] of read('index.html').matchAll(/<script src="([^"]+)"/g)) {
    assert.ok(sw.includes(`'./${src}'`), src);
  }
});
