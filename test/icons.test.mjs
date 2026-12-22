import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const web = new URL('../web/', import.meta.url);
const read = (name) => readFileSync(new URL(name, web));
const text = (name) => read(name).toString().replaceAll('\r\n', '\n');

test('the web launcher and Android artwork use Swoop', () => {
  assert.equal(text('icons/icon.svg'), text('../brand/magpie-icon.svg'));
  assert.match(text('icons/icon.svg'), /id="swoop"/);
  assert.match(text('../brand/magpie-icon-foreground.svg'), /id="swoop"/);
  assert.doesNotMatch(text('../brand/magpie-icon-foreground.svg'), /fill="url\(#night\)"/);
});

test('offline installation has every icon and only replaces Magpie caches', async () => {
  const listeners = {};
  const removed = [];
  const cached = new Set();
  let current;
  const self = {
    addEventListener(type, handler) { listeners[type] = handler; },
    skipWaiting() {},
    clients: { claim() {} }
  };
  const caches = {
    async open(name) {
      current = name;
      return {
        async addAll(urls) {
          for (const url of urls) {
            const file = url === './' ? 'index.html' : url.slice(2);
            assert.ok(read(file).length > 0, file);
            cached.add(file);
          }
        }
      };
    },
    async keys() { return ['magpie-v0.1.0', current, 'other-app']; },
    async delete(key) { removed.push(key); }
  };
  runInNewContext(text('sw.js'), { self, caches });
  for (const event of ['install', 'activate']) {
    let work;
    listeners[event]({ waitUntil(promise) { work = promise; } });
    await work;
  }
  assert.deepEqual(removed, ['magpie-v0.1.0']);
  const manifest = JSON.parse(text('manifest.webmanifest'));
  const check = (src, size) => {
    assert.ok(cached.has(src), src);
    if (size === 'any') return;
    const png = read(src);
    assert.equal(png.toString('ascii', 1, 4), 'PNG');
    assert.equal(png.readUInt32BE(16) + 'x' + png.readUInt32BE(20), size);
  };
  for (const icon of manifest.icons) check(icon.src, icon.sizes);
  for (const purpose of ['any', 'maskable']) {
    for (const sizes of ['192x192', '512x512']) {
      assert.ok(manifest.icons.some(i => i.purpose === purpose && i.sizes === sizes));
    }
  }
  check('icons/apple-touch-icon.png', '180x180');
  check('icons/favicon-32.png', '32x32');
});
