import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const window = {};
for (const file of ['nest', 'nest3d', 'depth']) runInNewContext(readFileSync(new URL(`../web/${file}.js`, import.meta.url)).toString(), { window });
const { MagpieNest: Nest, MagpieNest3D: Solid, MagpieDepth: Depth } = window;
const near = (a, b, slack) => assert.ok(Math.abs(a - b) <= slack, `${a} is not ${b}`);
const finish = (building) => { for (;;) { const step = building.next(); if (step.done) return step.value; } };
const WIDE = 13;

function check({ points, index }) {
  assert.ok(points.length > 0 && index.length > 0);
  assert.ok(points.every(Number.isFinite));
  assert.ok(index.every((i) => i < points.length / WIDE));
  for (let i = 0; i < points.length; i += WIDE) near(Math.hypot(points[i + 3], points[i + 4], points[i + 5]), 1, 0.01);
}

test('the ground is a round rim with a bowl in it', () => {
  for (const [w, h] of [[390, 690], [1280, 640]]) {
    const rim = Nest.rimShape(w, h), high = Solid.rimHeight(rim);
    near(Solid.groundAt(rim, w / 2, h / 2), 0, 0.01);
    for (let t = 0; t < 6.28; t += 0.4) {
      const on = Nest.rimPoint(rim, t), inside = Nest.rimPoint(rim, t, -rim.thickness), out = Nest.rimPoint(rim, t, rim.thickness * 1.4);
      near(Solid.groundAt(rim, on.x, on.y), high, 0.5);
      assert.ok(Solid.groundAt(rim, inside.x, inside.y) < high * 0.95);
      assert.ok(Solid.groundAt(rim, out.x, out.y) < high * 0.6);
    }
  }
});

test('the solid nest is whole, and the same every time', () => {
  const build = () => finish(Solid.buildNest(Nest, 390, 690, Nest.hash('nest-main')));
  const a = build(), b = build();
  a.patches.forEach(check);
  assert.deepEqual(a.patches.map((p) => p.points.length), b.patches.map((p) => p.points.length));
  assert.ok(a.patches.every((p, i) => p.points.every((v, k) => v === b.patches[i].points[k])));
  // Light enough for a phone
  assert.ok(a.patches.reduce((n, p) => n + p.index.length / 3, 0) < 260000);
});

test('every piece is solid whatever its seed, and lies where it was put', () => {
  const rim = Nest.rimShape(390, 690);
  for (const kind of Nest.kinds) for (let seed = 0; seed < 8; seed++) {
    const spot = { kind, seed, px: 200, py: 60, angle: seed * 50, scale: 0.6 + seed * 0.15 }, solid = Solid.buildPiece(Nest, spot, rim);
    check(solid);
    const { w, h } = Nest.piecePlan(kind, seed), reach = (Math.hypot(w, h) / 2) * spot.scale + Solid.PAD;
    for (let i = 0; i < solid.points.length; i += WIDE) assert.ok(Math.hypot(solid.points[i] - 200, -solid.points[i + 1] - 60) < reach, kind);
  }
});

test('the last piece put in lies on top', () => {
  const rim = Nest.rimShape(390, 690), piece = { kind: 'leaf', px: 195, py: 55 };
  assert.ok(Solid.liftOf(piece, 1, rim) > Solid.liftOf(piece, 0, rim));
});

test('shadows keep falling the same way on the page however a find is turned', () => {
  for (const angle of [0, 37, 90, -120, 180]) {
    const { x, y } = Depth.fall(angle), a = (angle * Math.PI) / 180;
    near(x * Math.cos(a) - y * Math.sin(a), Depth.fall(0).x, 1e-9);
    near(x * Math.sin(a) + y * Math.cos(a), Depth.fall(0).y, 1e-9);
  }
});

test('a clipped picture keeps its shape inside its box', () => {
  const at = Depth.fitInside(148, 170, 500, 250);
  near(at.w / at.h, 2, 1e-9);
  near(at.x, 0, 1e-9);
  near(at.y, 48, 1e-9);
});

test('a place in the nest and its place on the page lead to each other, however it is turned', () => {
  for (const [width, height, page] of [[390, 790, 690], [1280, 640, 640]]) for (let yaw = -4; yaw < 7; yaw += 0.7) {
    const rim = Nest.rimShape(width, height), view = Solid.viewOf({ width, height, page, yaw, rim });
    for (const [kx, ky] of [[0.5, 0.5], [0.2, 0.3], [0.8, 0.7], [0.5, 0.06], [0.94, 0.5]]) {
      const x = kx * width, y = ky * height, p = view.project(x, y, 30), back = view.unproject(p.x, p.y, 30);
      near(back.x, x, 1e-6); near(back.y, y, 1e-6);
      // And found again from the page alone, though the nest is not flat
      const q = view.project(x, y, view.ground(x, y) + 12), found = view.find(q.x, q.y, 12), again = view.project(found.x, found.y, view.ground(found.x, found.y) + 12);
      near(again.x, q.x, 1.5); near(again.y, q.y, 1.5);
    }
  }
});

test('all of the nest stays on the page while it turns', () => {
  for (const [width, height, page] of [[390, 790, 690], [800, 1100, 960], [1280, 640, 640]]) for (let yaw = 0; yaw < 6.3; yaw += 0.2) {
    const rim = Nest.rimShape(width, height), view = Solid.viewOf({ width, height, page, yaw, rim });
    for (let t = 0; t < 6.3; t += 0.2) {
      const on = Nest.rimPoint(rim, t), p = view.project(on.x, on.y, view.ground(on.x, on.y));
      assert.ok(p.x > -2 && p.x < width + 2 && p.y > -2 && p.y < page + 2, `${p.x} ${p.y}`);
    }
  }
});

test('seen from straight above nothing moves', () => {
  const view = Solid.viewOf({ width: 390, height: 690, tilt: 0 });
  near(view.project(20, 600, 40).x, 20, 1e-9); near(view.project(20, 600, 40).y, 600, 1e-9);
  near(view.find(20, 600).y, 600, 1e-9);
});

test('a clipped picture loses the shadow saved round it and keeps its shape and colours', () => {
  const w = 80, h = 80, data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const from = Math.hypot(x - 40, y - 40), i = (y * w + x) * 4;
    if (from < 25) data.set([200, 40, 30, 255], i); else if (from < 36) data.set([0, 0, 0, 130], i);
  }
  const out = Depth.clean({ data, width: w, height: h }).data, at = (x, y) => [...out.slice((y * w + x) * 4, (y * w + x) * 4 + 4)];
  assert.ok(at(40, 40)[3] > 250);
  assert.ok(at(40, 40 + 30)[3] < 90, 'the shadow is gone');
  assert.ok(at(40, 40 + 23)[3] > 128 && at(40, 40 + 27)[3] < 128, 'the edge is where it was');
  assert.ok(at(40, 40 + 27)[0] > 180, 'its colour runs on past the edge');
  // A photo that fills its whole picture stays whole, but for its very corners
  const photo = Depth.clean({ data: new Uint8ClampedArray(40 * 40 * 4).fill(255), width: 40, height: 40 }).data;
  assert.ok(photo.filter((v, i) => i % 4 === 3 && v < 128).length <= 12);
});

// A flat floor with a ridge across it
function floorWithRidge() {
  const field = Solid.heightField(400, 400);
  for (let y = -40; y < 440; y += 2) for (let x = -40; x < 440; x += 2) field.put(x, y, Math.abs(x - 200) < 10 ? 30 : 0);
  return field;
}
const lying = (size) => ({ px: 200, py: 200, angle: 0, scale: 1, width: size, height: size, inside: () => true });

test('a small find lies stiff on what sticks up, a big one hangs over it', () => {
  const chip = Solid.layDown(floorWithRidge(), lying(110)), paper = Solid.layDown(floorWithRidge(), lying(260));
  assert.equal(chip.paper, 0);
  assert.equal(paper.paper, 1);
  assert.ok(chip.z.every((z) => z > 26 && z < 36), `the chip rests on the ridge: ${[...chip.z]}`);
  const middle = paper.centre, edge = paper.z[(paper.ny >> 1) * (paper.nx + 1)];
  assert.ok(middle > 28 && middle < 36);
  assert.ok(edge < 12, `the paper comes down beside it: ${edge}`);
  assert.ok(paper.z.every((z) => z > -1.5), 'and stays above the floor');
  for (const sheet of [chip, paper]) {
    const { points, index } = Solid.sheetMesh(sheet);
    assert.ok(points.every(Number.isFinite) && index.every((i) => i < points.length / 9));
  }
});

test('a find lies on the one before it, and is worked out again only if something under it has changed', () => {
  const field = floorWithRidge(), under = lying(110), first = Solid.layDown(field, under);
  assert.equal(Solid.layDown(field, under, first), first);
  field.now = 0; Solid.coverWith(field, first, under.inside);
  const second = Solid.layDown(field, under, first);
  assert.notEqual(second, first);
  assert.ok(second.centre > first.centre + 2);
});

test('a wide face counts all over, and a tall heap is seen from its top', () => {
  const field = Solid.heightField(200, 200), points = new Float32Array(3 * WIDE);
  [[20, -20, 40], [180, -20, 40], [20, -180, 40]].forEach((p, i) => points.set(p, i * WIDE));
  field.add({ points, index: new Uint32Array([0, 1, 2]) });
  for (let x = 26; x < 100; x += 4) for (let y = 26; y < 90; y += 4) near(field.at(x, y), 40, 0.01);
  field.now = 3;
  for (let x = 90; x < 110; x += 2) for (let y = 90; y < 110; y += 2) field.put(x, y, 210);
  const view = Solid.viewOf({ width: 200, height: 200, page: 200 }), p = view.project(100, 100, 210), seen = field.sight(view, p.x, p.y);
  assert.equal(seen.who, 3); near(seen.z, 210, 2); near(seen.x, 100, 3);
});

test('the near rim hides what lies behind it until the nest is turned', () => {
  const width = 390, height = 660, rim = Nest.rimShape(width, height), field = Solid.heightField(width, height);
  for (const patch of finish(Solid.buildNest(Nest, width, height, 5)).patches) field.add(patch);
  const spot = Nest.rimPoint(rim, Math.PI / 2, -rim.thickness * 0.9), find = { px: spot.x, py: spot.y, angle: 0, scale: 1, width: 14, height: 14, inside: () => true };
  const sheet = Solid.layDown(field, find);
  field.now = 0; Solid.coverWith(field, sheet, find.inside);
  const seen = (yaw, x = spot.x, y = spot.y, z = sheet.centre + 2) => { const view = Solid.viewOf({ width, height, page: 690, yaw, rim }), p = view.project(x, y, z); return field.sight(view, p.x, p.y); };
  assert.equal(seen(Math.PI).who, 0, 'in sight from the far side');
  // Something on the floor right behind the rim, looked at over it
  const deep = Nest.rimPoint(rim, Math.PI / 2, -rim.thickness * 0.5);
  assert.equal(seen(0, deep.x, deep.y, 0).who, -1, 'the rim is in the way');
  assert.equal(field.sight(Solid.viewOf({ width, height, page: 690, rim }), 5, 5), null, 'past the nest there is nothing');
});
