import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const box = { btoa, atob };
runInNewContext(readFileSync(new URL('../web/taste.js', import.meta.url), 'utf8'), box);
const T = box.MagpieTaste;
const DAY = 24 * 60 * 60 * 1000;

// Looks along a few directions: things of one sort point nearly the same way
function look(sort, s = 5, wobble = 0) {
  const v = new Float32Array(512);
  v[sort] = 1;
  v[100 + wobble] = 0.15;
  const len = Math.hypot(...v);
  return { s, v: v.map((x) => x / len) };
}
const told = (taste, n, kind, sort) => {
  for (let i = 0; i < n; i++) taste = T.teach(taste, kind + sort + i, kind, look(sort, 5, i), 1000 + i).taste;
  return taste;
};

test('she likes shiny things and leaves dull ones before she is taught anything', () => {
  const want = T.judge(null);
  assert.ok(want(look(1, 6)) > 0.5);
  assert.ok(want(look(1, -4)) < 0.5);
  assert.equal(want(null), 0);
});

test('told to drop a few of one sort, she stops wanting that sort and no other', () => {
  const want = T.judge(told(T.fresh(), 5, 'dropped', 1));
  assert.ok(want(look(1, 5, 50)) < 0.5);
  assert.ok(want(look(2, 5)) > 0.5);
});

test('unfed, she does not learn; a treat makes her think it over', () => {
  const starving = { ...T.fresh(), belly: 0 };
  assert.equal(T.hungry(starving), true);
  let { taste, heard } = T.teach(starving, 'a', 'dropped', look(1), 1000);
  assert.equal(heard, false);
  taste = told(taste, 5, 'dropped', 1);
  assert.ok(T.judge(taste)(look(1, 5, 50)) > 0.5);
  const fed = T.feed(taste, 5000);
  assert.equal(fed.learned, 6);
  assert.equal(fed.taste.belly, T.MEAL - 6);
  assert.ok(T.judge(fed.taste)(look(1, 5, 50)) < 0.5);
});

test('a full belly lasts eight opinions or one day, and her own picks cost nothing', () => {
  let taste = T.feed(null, 1000).taste;
  assert.equal(T.hungry(taste, 1000 + DAY - 1), false);
  assert.equal(T.hungry(taste, 1002 + DAY), true);
  taste = T.teach(taste, 'own', 'kept', look(3), 1000).taste;
  assert.equal(taste.belly, T.MEAL);
  assert.equal(T.hungry(told(taste, T.MEAL, 'flung', 1), 2000), true);
});

test('ignored advice leaves what she thought before, and undo forgets', () => {
  const kept = T.teach({ ...T.fresh(), belly: 0 }, 'a', 'kept', look(1), 1).taste;
  const flung = T.teach(kept, 'a', 'flung', null, 2).taste;
  assert.equal(flung.lessons.length, 1);
  assert.equal(flung.lessons[0].was, 'kept');
  assert.equal(T.forget(flung, 'a').lessons.length, 0);
});

test('merging a backup keeps both sets of lessons, the later word on each, and skips junk', () => {
  const a = T.teach(T.teach(null, 'x', 'kept', look(1), 1).taste, 'y', 'kept', look(2), 1).taste;
  const b = T.teach(T.teach(null, 'x', 'flung', look(1), 9).taste, 'z', 'kept', look(3), 1).taste;
  const both = T.merge(a, { ...b, lessons: [...b.lessons, null, { id: 'q', kind: 'nonsense', f: {} }] });
  assert.equal(both.lessons.map((l) => l.id).sort().join(), 'x,y,z');
  assert.equal(both.lessons.find((l) => l.id === 'x').kind, 'flung');
  assert.equal(T.merge(both, both).lessons.length, 3);
});

test('a look survives being packed', () => {
  const l = look(7, 3), back = T.unpack(T.pack(l));
  assert.equal(back.s, 3);
  assert.ok(back.v.reduce((m, x, i) => m + x * l.v[i], 0) > 0.999);
});

test('however often she is told off, the very shiniest things still tempt her', () => {
  const want = T.judge(told(T.fresh(), 8, 'dropped', 1));
  assert.ok(want(look(1, 5, 50)) < 0.5);
  assert.ok(want(look(1, 10, 50)) > 0.5);
});
