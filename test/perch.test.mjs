import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInContext, createContext } from 'node:vm';

const box = { btoa, atob };
box.window = box;
createContext(box);
for (const name of ['oklab.js', 'cutter.js', 'feed.js', 'taste.js', 'brain.js', 'perch.js']) {
  runInContext(readFileSync(new URL('../web/' + name, import.meta.url), 'utf8'), box, { filename: name });
}
const { MagpieFeed: feed, MagpieBrain: brain, MagpiePerchEyes: her } = box;

// ---- A made-up phone screen: flat white page, a line of text, and photos of a gold disc on slate ----
const W = 720, H = 1600;
function screen(photos) {
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  let seed = 7;
  const grain = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 16) % 13 - 6;
  const put = (x, y, r, g, b) => { const p = (y * W + x) * 4; data[p] = r; data[p + 1] = g; data[p + 2] = b; };
  for (let x = 30; x < 400; x++) if (x % 9 < 4) for (let y = 40; y < 60; y++) put(x, y, 20, 20, 20);
  for (const { y: top, h, gold = true, salad = false } of photos) {
    for (let y = top; y < top + h; y++) {
      for (let x = 0; x < W; x++) {
        const g = grain();
        const d = Math.hypot(x - W / 2, y - top - h / 2);
        if (d < h * 0.25) {
          const glint = Math.hypot(x - W / 2 + h * 0.08, y - top - h / 2 + h * 0.08) < h * 0.05 ? 70 : 0;
          if (salad) put(x, y, 60 + g, 170 + g, 50 + g); else if (gold) put(x, y, 205 + g + glint, 160 + g + glint, 40 + g + glint); else put(x, y, 96 + g, 78 + g, 66 + g);
        } else put(x, y, 58 + g, 66 + g, 78 + g);
      }
    }
  }
  return data;
}

function eyesOn(data) {
  const part = (b, w, h) => {
    const out = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const sx = Math.min(W - 1, Math.floor((b.x + ((x + 0.5) / w) * b.w) * W)), sy = Math.min(H - 1, Math.floor((b.y + ((y + 0.5) / h) * b.h) * H));
        for (let k = 0; k < 4; k++) out[(y * w + x) * 4 + k] = data[(sy * W + sx) * 4 + k];
      }
    }
    return { width: w, height: h, data: out };
  };
  return { width: W, height: H, part, whole: (w) => part({ x: 0, y: 0, w: 1, h: 1 }, w, Math.round((w * H) / W)) };
}

// A stand-in for the model: gold points one way, everything else another
const words = (v) => Buffer.from(new Float32Array(v).buffer).toString('base64');
brain.use(async (pixels) => {
  const n = pixels.length / 3;
  let warm = 0;
  for (let i = 0; i < n; i++) if (pixels[i] - pixels[2 * n + i] > 1) warm++;
  let green = 0;
  for (let i = 0; i < n; i++) if (pixels[n + i] - Math.max(pixels[i], pixels[2 * n + i]) > 0.5) green++;
  return new Float32Array([warm / n, 0.05, green / n]);
}, { size: 3, shiny: words([1, 0, 0]), dull: words([0, 1, 0]), food: words([0, 0, 1]) });
const want = (look) => (look.s > 0 ? 0.9 : 0.1);

test('tapped with food on the screen, she eats when hungry and steals when fed', async () => {
  const both = eyesOn(screen([{ y: 150, h: 500 }, { y: 800, h: 500, salad: true }]));
  const meal = await her.choose(both, { asked: true, hungry: true, want });
  assert.ok(meal.eat && meal.eat.y > 0.45, 'she goes for the salad');
  assert.ok((await her.choose(both, { asked: true, hungry: false, want })).thing.y < 0.4, 'she takes the gold');
  const salad = eyesOn(screen([{ y: 400, h: 500, salad: true }]));
  assert.ok((await her.choose(salad, { asked: true, hungry: false, want })).eat, 'nothing shiny, so she snacks');
  assert.equal(await her.choose(salad, { hungry: true, want }), null, 'only when tapped');
});

test('pointed at, she takes what is under your finger, shiny or not', async () => {
  const two = eyesOn(screen([{ y: 150, h: 500 }, { y: 800, h: 500, gold: false }]));
  const near = (v, to) => Math.abs(v - to) < 0.03;
  for (const y of [400 / H, 1050 / H]) {
    const pick = await her.aim(two, { x: 0.52, y: y + 0.01 }, { want });
    assert.ok(near(pick.thing.x + pick.thing.w / 2, 0.5) && near(pick.thing.y + pick.thing.h / 2, y), 'the disc under the finger');
  }
  const salad = eyesOn(screen([{ y: 400, h: 500, salad: true }]));
  assert.ok((await her.aim(salad, { x: 0.5, y: 650 / H }, { hungry: true, want })).eat, 'hungry, she eats what you point at');
  assert.ok((await her.aim(salad, { x: 0.5, y: 650 / H }, { want })).thing, 'fed, she carries it off');
});

const oneGold = eyesOn(screen([{ y: 300, h: 500 }]));

test('photos are found on a feed, and text is not taken for one', () => {
  const small = eyesOn(screen([{ y: 200, h: 500 }, { y: 900, h: 500 }])).whole(240);
  const found = feed.findPanels(small).sort((a, b) => a.y - b.y);
  assert.equal(found.length, 2);
  assert.ok(Math.abs(found[0].y - 200 / 3) < 4 && Math.abs(found[0].h - 500 / 3) < 6);
  assert.equal(feed.findPanels(eyesOn(screen([])).whole(240)).length, 0);
});

// ---- A made-up desktop: wallpaper, and a window with a frame, text and rows of small photos ----
function desktop({ photos = 0, side = 200, wallpaper = false, words = false } = {}) {
  const w = 1920, h = 1080, data = new Uint8ClampedArray(w * h * 4).fill(255);
  let seed = 7;
  const grain = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 16) % 13 - 6;
  const fill = (x0, y0, bw, bh, colour) => { for (let y = y0; y < y0 + bh; y++) for (let x = x0; x < x0 + bw; x++) { const p = (y * w + x) * 4; [data[p], data[p + 1], data[p + 2]] = colour(x, y); } };
  fill(0, 0, w, h, wallpaper ? (x, y) => { const g = grain(); return [60 + x / 20 + g, 90 + y / 20 + g, 120 + g]; } : () => [27, 58, 92]);
  fill(192, 92, 1416, 896, (x, y) => [120 + x % 7, 125 + y % 7, 130]);       // the frame
  fill(200, 160, 1400, 820, () => [255, 255, 255]);
  for (let line = 0; line < 8; line++) fill(230, 800 + line * 20, 900, 9, (x) => (x % 9 < 4 ? [20, 20, 20] : [255, 255, 255]));
  if (words) for (let line = 0; line < 6; line++) fill(1200, 800 + line * 24, 380, 14, (x) => (x % 50 < 40 && x % 8 < 6 ? [20, 20, 20] : [255, 255, 255]));
  for (let i = 0; i < photos; i++) {
    const x0 = 230 + (i % 5) * (side + 30), y0 = 190 + Math.floor(i / 5) * (side + 40);
    fill(x0, y0, side, side, (x, y) => { const g = grain(), gold = Math.hypot(x - x0 - side / 2, y - y0 - side / 2) < side * 0.25; return gold ? [205 + g, 160 + g, 40 + g] : [58 + g, 66 + g, 78 + g]; });
  }
  const part = (b, pw, ph) => {
    const out = new Uint8ClampedArray(pw * ph * 4), sx = (b.w * w) / pw, sy = (b.h * h) / ph;
    for (let j = 0; j < ph; j++) for (let i = 0; i < pw; i++) {
      const x0 = Math.floor(b.x * w + i * sx), y0 = Math.floor(b.y * h + j * sy), x1 = Math.min(w, Math.max(x0 + 1, Math.ceil(b.x * w + (i + 1) * sx))), y1 = Math.min(h, Math.max(y0 + 1, Math.ceil(b.y * h + (j + 1) * sy))), sum = [0, 0, 0];
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) for (let k = 0; k < 3; k++) sum[k] += data[(y * w + x) * 4 + k];
      for (let k = 0; k < 3; k++) out[(j * pw + i) * 4 + k] = sum[k] / ((x1 - x0) * (y1 - y0));
      out[(j * pw + i) * 4 + 3] = 255;
    }
    return { width: pw, height: ph, data: out };
  };
  return { width: w, height: h, desk: 1, part, whole: (pw) => part({ x: 0, y: 0, w: 1, h: 1 }, pw, Math.round((pw * h) / w)) };
}

test('on a desktop she finds small photos in a window, whatever is behind it', async () => {
  for (const wallpaper of [false, true]) {
    const pick = await her.choose(desktop({ photos: 5, wallpaper }), { want });
    assert.ok(pick, 'by herself, wallpaper ' + wallpaper);
    assert.ok(Math.abs(pick.thing.w * 1920 - 100) < 20 && Math.abs(pick.thing.h * 1080 - 100) < 20, JSON.stringify(pick.thing));
  }
  const third = { x: (230 + 2 * 230 + 100) / 1920, y: 290 / 1080 }, pointed = await her.aim(desktop({ photos: 5, wallpaper: true }), third, { want });
  assert.ok(Math.abs(pointed.thing.x + pointed.thing.w / 2 - third.x) < 0.01 && Math.abs(pointed.thing.w * 1920 - 100) < 20, 'the one you point at');
});

test('on a desktop text and icons are no photos, but she takes some on a whim or when you ask', async () => {
  for (const eyes of [desktop({ words: true }), desktop({ photos: 5, side: 64, words: true })]) {
    assert.equal(feed.findPanels(eyes.whole(480), [], { min: 30, most: 12 }).length, 0);
    assert.equal(await her.choose(eyes, { want }), null, 'not every time she looks');
    for (const how of [{ asked: true }, { whim: true }]) {
      const pick = await her.choose(eyes, { ...how, want });
      assert.ok(pick && pick.whim, JSON.stringify(how));
      assert.ok(pick.thing.w * 1920 <= 200 && pick.thing.h * 1080 <= 200, JSON.stringify(pick.thing));
      const { img, mask } = her.cutOut(eyes, pick);
      assert.equal(mask.length, img.width * img.height);
      assert.ok(mask.some((m) => m >= 128));
    }
  }
  const phone = eyesOn(screen([]));
  assert.equal(await her.choose(phone, { asked: true, whim: true, want }), null, 'the phone is as it was');
});

test('words and icons are found one by one, whole', () => {
  const w = 300, h = 120, data = new Uint8ClampedArray(w * h * 4).fill(255);
  const fill = (x0, y0, bw, bh, c) => { for (let y = y0; y < y0 + bh; y++) for (let x = x0; x < x0 + bw; x++) for (let k = 0; k < 3; k++) data[(y * w + x) * 4 + k] = c[k]; };
  for (const at of [20, 70]) for (let i = 0; i < 4; i++) fill(at + i * 8, 20, 6, 14, [20, 20, 20]); // two words of four letters
  fill(150, 20, 48, 48, [30, 120, 220]);                                                             // an icon
  fill(165, 35, 18, 18, [255, 255, 255]);                                                            // with something on it
  const found = feed.findThings({ width: w, height: h, data }).sort((a, b) => a.x - b.x);
  assert.equal(found.map((t) => Math.round(t.w / 10)).join(), '3,3,5');
  assert.ok(found[2].mask.filter((m) => m).length > 48 * 48, 'the icon is solid');
});

test('she takes the shiny thing, whole, and leaves a dull one', async () => {
  const pick = await her.choose(oneGold, { want });
  assert.ok(pick);
  assert.ok(Math.abs(pick.thing.x + pick.thing.w / 2 - 0.5) < 0.03);
  assert.ok(Math.abs(pick.thing.y + pick.thing.h / 2 - 550 / H) < 0.03);
  const { img, mask } = her.cutOut(oneGold, pick);
  const share = mask.reduce((n, m) => n + (m >= 128), 0) / mask.length;
  const disc = (Math.PI * 125 * 125) / (W * 500);
  assert.equal(mask.length, img.width * img.height);
  assert.ok(share > disc * 0.8 && share < disc * 1.2, `cutout ${share}, disc ${disc}`);
  assert.equal(await her.choose(eyesOn(screen([{ y: 300, h: 500, gold: false }])), { want }), null);
});

test('she goes back to a photo only when asked, or once a grudge has passed', async () => {
  const pick = await her.choose(oneGold, { want });
  const seen = { print: pick.print, photo: Array.from(pick.photo.v) };
  assert.equal(await her.choose(oneGold, { want, seen: [seen] }), null);
  assert.ok(await her.choose(oneGold, { want, seen: [seen], asked: true }));
  assert.equal(await her.choose(oneGold, { want, seen: [{ ...seen, until: 50 }], now: 49 }), null);
  assert.ok(await her.choose(oneGold, { want, seen: [{ ...seen, until: 50 }], now: 51 }));
});

test('she does not steal what she is sitting on', async () => {
  const bird = { x: 0.4, y: 0.3, w: 0.2, h: 0.09 };
  assert.equal(await her.choose(oneGold, { want, bird }), null);
});

test('the same thing is known again after scrolling, and another is not', () => {
  assert.equal(feed.sameThing('00ff00ff00ff00ff', '00ff00ff00ff00fe'), true);
  assert.equal(feed.sameThing('00ff00ff00ff00ff', 'ff00ff00ff00ff00'), false);
  assert.equal(feed.sameThing('', ''), false);
});

test('a picture is handed to the model in its own scale', () => {
  const data = new Uint8ClampedArray(40 * 20 * 4).fill(255);
  const out = brain.input({ width: 40, height: 20, data });
  assert.equal(out.length, 3 * 224 * 224);
  assert.ok(Math.abs(out[0] - 1.9303) < 0.001 && Math.abs(out[out.length - 1] - 2.1459) < 0.001);
});

test('she dives at a child, rests a little, and holds a grudge', async () => {
  // The salad stands for a child here
  brain.use(async (pixels) => {
    const n = pixels.length / 3;
    let green = 0;
    for (let i = 0; i < n; i++) if (pixels[n + i] - Math.max(pixels[i], pixels[2 * n + i]) > 0.5) green++;
    return new Float32Array([0, 0.05, green / n]);
  }, { size: 3, shiny: words([1, 0, 0]), dull: words([0, 1, 0]), food: words([1, 0, 0]), child: words([0, 0, 1]), grown: words([0, 1, 0]) });
  const eyes = eyesOn(screen([{ y: 300, h: 600, salad: true }])), want = () => 0, now = 1e9, added = [];
  const options = { dives: true, want, resent: (more) => added.push(more) };
  assert.equal(await her.choose(eyes, { ...options, dives: false, now }), null, 'with less motion she leaves it');
  assert.equal((await her.choose(eyes, { ...options, asked: true, now }))?.dive, undefined, 'a tap is for fetching');
  assert.deepEqual(added, []);
  const { dive, fury } = await her.choose(eyes, { ...options, now });
  assert.equal(dive.length, 1);
  assert.ok(Math.abs(dive[0].x - 0.5) < 0.2 && Math.abs(dive[0].y - 600 / H) < 0.12, JSON.stringify(dive));
  assert.ok(fury > 0 && fury < 0.02);
  assert.equal(await her.choose(eyes, { ...options, now: now + 20e3 }), null, 'the same photo so soon');
  assert.ok((await her.choose(eyes, { ...options, now: now + 50e3 })).dive, 'the same photo a while later');
  const angry = await her.choose(eyes, { ...options, grudge: 1000, now: now + 60.5e3 });
  assert.equal(angry.dive.length, 3, 'furious, she is back sooner and comes down more often');
  assert.deepEqual(added, [1], 'the same photo counts once');
});

test('the grudge builds slowly, and faster with more children at once', () => {
  assert.deepEqual([1, 2, 7].map(her.offence), [1, 3, 28]);
  assert.ok(her.fury(12) < 0.1 && her.fury(150) > 0.6 && her.fury(1e6) <= 1);
  assert.deepEqual([[1, 0], [2, 0], [7, 0], [1, 1], [2, 1], [7, 1]].map(([n, anger]) => her.swoops(n, anger)), [1, 1, 3, 3, 4, 5]);
});

test('she tells one child from two from a crowd', () => {
  brain.use(async () => null, { size: 3, shiny: '', dull: '', food: '', child: '', grown: '', count: words([1, 0, 0, 0, 1, 0, 0, 0, 1]) });
  assert.deepEqual([[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((v) => brain.headcount(Float32Array.from(v))), [1, 2, 7]);
});
