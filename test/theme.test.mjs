import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const web = new URL('../web/', import.meta.url);
const root = new URL('../', import.meta.url);
const read = (name, base = web) => readFileSync(new URL(name, base));
const text = (name, base = web) => read(name, base).toString().replaceAll('\r\n', '\n');

test('the house font ships in the app and backs every stack', () => {
  const font = read('fonts/dm-sans.woff2');
  assert.equal(font.subarray(0, 4).toString(), 'wOF2');
  assert.ok(text('fonts/dm-sans-LICENSE.txt').includes('SIL Open Font License'));
  const css = text('styles.css');
  assert.match(css, /@font-face\s*{\s*font-family:\s*"DM Sans";\s*src:\s*url\("fonts\/dm-sans\.woff2"\)/);
  assert.match(css, /--font-display:\s*"DM Sans"/);
  assert.match(css, /--font-sans:\s*"DM Sans"/);
});

test('Georgia is gone from the whole web app, canvas text included', () => {
  const files = ['styles.css', 'index.html', ...readdirSync(web).filter((f) => f.endsWith('.js'))];
  for (const file of files) assert.doesNotMatch(text(file), /Georgia/, file);
});

test('dark keeps today\'s midnight and light follows the system in cream paper', () => {
  const css = text('styles.css');
  assert.match(css, /:root\s*{[^}]*--bg-midnight:\s*#0D1526/);
  const light = css.match(/@media \(prefers-color-scheme: light\)\s*{([\s\S]*?)}\s*$/);
  assert.ok(light, 'light theme block');
  assert.match(light[1], /--bg-midnight:\s*#F0E9D8/);
  assert.match(light[1], /--cream:\s*#1D2A4A/);
});

test('the offline cache carries the font and matches the app version', () => {
  const sw = text('sw.js');
  assert.ok(sw.includes("'./fonts/dm-sans.woff2'"));
  const version = text('index.html').match(/· v(\d+\.\d+\.\d+) ·/)[1];
  assert.ok(sw.includes(`magpie-v${version}`), 'cache name matches index version');
});

test('the browser chrome and the Android host follow the system too', () => {
  const html = text('index.html');
  assert.match(html, /name="theme-color" media="\(prefers-color-scheme: light\)" content="#F0E9D8"/);
  assert.match(html, /name="theme-color" media="\(prefers-color-scheme: dark\)" content="#0D1526"/);
  const night = text('res/values-night/styles.xml', new URL('android/', root));
  assert.match(night, /midnight_nest/);
  const day = text('res/values/styles.xml', new URL('android/', root));
  assert.match(day, /cream_paper/);
});
