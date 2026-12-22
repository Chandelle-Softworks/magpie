import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const window = {};
runInNewContext(readFileSync(new URL('../web/nest.js', import.meta.url)).toString(), { window });
const Nest = window.MagpieNest;
const near = (a, b, slack = 0.01) => assert.ok(Math.abs(a - b) <= slack, `${a} is not ${b}`);

test('a nest is drawn the same every time, and another nest differs', () => {
  const draw = (id) => JSON.stringify(Nest.weave(390, 690, Nest.hash(id)).strands);
  assert.equal(draw('nest-main'), draw('nest-main'));
  assert.notEqual(draw('nest-main'), draw('nest-2'));
});

test('the rim goes all the way round, on a phone and on a wide screen', () => {
  for (const [w, h] of [[390, 690], [1280, 640]]) {
    const sides = new Array(24).fill(0);
    for (const s of Nest.weave(w, h, 5).strands.filter((x) => x.kind === 'twig')) {
      const p = s.points[3];
      sides[Math.floor(((Math.atan2((p.y - h / 2) / h, (p.x - w / 2) / w) + Math.PI) / (Math.PI * 2)) * 24) % 24]++;
    }
    assert.ok(Math.min(...sides) > 8, `${w}x${h}: ${sides}`);
  }
});

test('a tapped-in piece lands on the rim, clear of the others', () => {
  const pieces = [];
  for (let i = 0; i < 12; i++) {
    const spot = Nest.rimSpot(pieces, 390, 690, Nest.seeded(i));
    for (const p of pieces) assert.ok(Math.hypot((p.x - spot.x) * 390, (p.y - spot.y) * 690) > 20);
    assert.ok(Math.hypot((spot.x - 0.5) * 2, (spot.y - 0.5) * 2) > 0.6, JSON.stringify(spot));
    pieces.push(spot);
  }
});

test('every piece draws, and an unknown kind is not taken for one', () => {
  for (const kind of Nest.kinds) {
    for (let seed = 0; seed < 20; seed++) assert.doesNotMatch(Nest.pieceSvg(kind, seed), /NaN|undefined/);
  }
  assert.equal(Nest.isPiece('constructor'), false);
  assert.equal(Nest.isPiece('tinsel'), false);
});

test('two fingers turn, spread and carry', () => {
  const t = Nest.twist({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 10, y: 10 }, { x: 10, y: 210 });
  near(t.turn, 90);
  near(t.zoom, 2);
  near(t.dx, -40);
  near(t.dy, 110);
});

test('a turn past half way round goes on the short way, and near-level snaps level', () => {
  const at = (deg) => ({ x: 100 * Math.cos((deg * Math.PI) / 180), y: 100 * Math.sin((deg * Math.PI) / 180) });
  near(Nest.twist({ x: 0, y: 0 }, at(170), { x: 0, y: 0 }, at(-170)).turn, 20);
  assert.equal(Nest.normalAngle(540), 180);
  assert.equal(Nest.snapAngle(3), 0);
  assert.equal(Nest.snapAngle(-92), -90);
  assert.equal(Nest.snapAngle(20), 20);
});
