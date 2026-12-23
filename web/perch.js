// The perched magpie's eyes and memory. PerchService.java (Android) loads this in perch.html, out of
// sight, and calls MagpiePerch.look() with a screen held ready. What comes back is what she takes.
// Everything happens on the phone. The screen itself is never saved, only the thing she cut out of it
// and the one photo it came from (so it can be re-cut).
(function (global) {
  'use strict';

  const SCREEN_WIDTH = 240;        // the whole screen, small: enough to see where the photos are
  const GLANCE_AREA = 156 * 156;   // each photo, at the size the live camera preview uses
  const CUT_AREA = 520 * 520;      // the one she takes
  const FOOD = 1;                  // a photo this much more like food than anything else is food
  const WANTED = 0.5;
  const MAX_CUT_OFF = 0.14;        // on her own she leaves things that run off their photo
  const SAME_PHOTO = 0.9;          // looks this close are the same photo, even half scrolled away
  const SURE = 0.8;                // on her own, a thing she wants this much ends the search
  const PHOTOS_AT_ONCE = 2;
  const CLOSER = 2.6;              // searching a photo closely, a first piece is this much smaller than it
  const CLOSEST = 1.8;             // and a second piece this much smaller again
  const PATIENCE_MS = 9000;        // on a slow phone she stops there
  const SAME_THING = 0.6;          // overlap between the quick cutout and the sharp one
  const SURE_SAME = 0.85;
  const SEEN_MAX = 400;
  const GLANCED_MAX = 60;
  const GRUDGE_MS = 5 * 60 * 1000; // told to drop it while hungry, she tries again after this

  const cutter = global.MagpieCutter, feed = global.MagpieFeed, taste = global.MagpieTaste, brain = global.MagpieBrain;

  function fitArea(w, h, area) {
    const k = Math.min(1, Math.sqrt(area / (w * h)));
    return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
  }

  const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

  function alike(a, b) {
    let dot = 0;
    for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
    return dot;
  }

  // Photos she has looked at lately, so scrolling slowly past one does not mean thinking about it
  // again on every glance
  const glanced = [];

  async function lookAtPhoto(eyes, box, img) {
    const print = feed.fingerprint(img, new Uint8Array(img.width * img.height).fill(255));
    const had = glanced.find((g) => g.print === print);
    if (had) return had.look;
    const look = await brain.see(eyes.part(box, brain.SIDE, brain.SIDE));
    glanced.push({ print, look });
    if (glanced.length > GLANCED_MAX) glanced.shift();
    return look;
  }

  // The best thing on the screen, or null.
  // eyes.whole(width) gives the whole screen; eyes.part(box, w, h) gives a piece of it at w by h
  // (boxes are shares of the screen). bird = where she sits, so she does not steal herself.
  // asked = you tapped her: then she takes the best there is, wanted or not, seen before or not.
  // Asked with food on the screen, she eats: { eat: box }. Hungry, that comes before anything shiny.
  async function choose(eyes, { bird = null, asked = false, hungry = false, want, seen = [], now = Date.now() }) {
    // On her own she takes one thing from a photo, and does not come back to that photo or that thing
    const old = asked ? [] : seen.filter((s) => !s.until || s.until > now);
    const small = eyes.whole(SCREEN_WIDTH);
    const ignore = bird ? [{ x: bird.x * small.width, y: bird.y * small.height, w: bird.w * small.width, h: bird.h * small.height }] : [];

    // First which photos have something she would want in them at all
    let photos = [], meal = null;
    for (const p of feed.findPanels(small, ignore)) {
      const box = { x: p.x / small.width, y: p.y / small.height, w: p.w / small.width, h: p.h / small.height };
      const [w, h] = fitArea(box.w * eyes.width, box.h * eyes.height, GLANCE_AREA);
      const img = eyes.part(box, w, h);
      const look = await lookAtPhoto(eyes, box, img), wanted = want(look);
      const tasty = asked ? brain.tastiness(look.v) : 0;
      if (tasty > (meal ? meal.tasty : FOOD)) meal = { eat: box, tasty };
      if (!asked && (wanted < WANTED || old.some((s) => s.photo && alike(s.photo, look.v) >= SAME_PHOTO))) continue;
      photos.push({ box, img, look, wanted });
    }
    if (meal && hungry) return meal;
    photos.sort((a, b) => b.wanted - a.wanted);
    photos = photos.slice(0, PHOTOS_AT_ONCE);

    // Then what it is, exactly
    let best = null;
    const search = async ({ box, img, look: photoLook, wanted: photoWanted }) => {
      const w = img.width, h = img.height, tries = [];
      const first = cutter.segmentSubject(img);
      if (first.ok) tries.push({ whole: true, at: { x: first.cx, y: first.cy } });
      for (const at of cutter.glintSpots(img)) tries.push({ at });
      if (asked) tries.push({ at: { x: 0.5, y: 0.5 }, last: true });
      for (const { whole = false, at, last } of tries) {
        if (last && best) break;
        const seg = whole ? cutter.wholeOf(img, first) : cutter.segmentSubject(img, at.x, at.y);
        if (!seg.ok || !seg.bbox) continue;
        const cut = feed.cutOff(seg.mask, w, h);
        if (!asked && cut > MAX_CUT_OFF) continue;
        const thing = {
          x: box.x + (seg.bbox.minX / w) * box.w, y: box.y + (seg.bbox.minY / h) * box.h,
          w: (seg.bbox.width / w) * box.w, h: (seg.bbox.height / h) * box.h
        };
        if (!asked && bird && overlaps(thing, bird)) continue;
        const print = feed.fingerprint(img, seg.mask);
        if (old.some((s) => feed.sameThing(s.print, print))) continue;
        // The piece on its own, with a little round it. A shiny photo can still give a dull piece.
        const padX = thing.w * 0.12, padY = thing.h * 0.12;
        const x0 = Math.max(box.x, thing.x - padX), y0 = Math.max(box.y, thing.y - padY);
        const look = await brain.see(eyes.part({
          x: x0, y: y0,
          w: Math.min(box.x + box.w, thing.x + thing.w + padX) - x0,
          h: Math.min(box.y + box.h, thing.y + thing.h + padY) - y0
        }, brain.SIDE, brain.SIDE));
        const wanted = want(look);
        if (!asked && wanted < WANTED) continue;
        // Of two pieces she wants alike, the bigger one, and the one that is all there
        const score = wanted * (0.5 + 0.5 * photoWanted) * (1 - 0.6 * cut) * (1 - 0.6 * cutter.groundShare(img, seg.mask)) * (0.6 + 0.4 * Math.min(1, seg.coverage / 0.15));
        if (!best || score > best.score) best = { box, thing, look, photo: photoLook, print, score, wanted, whole, at, seg: { mask: seg.mask, w, h } };
        if (!asked && wanted >= SURE && photoWanted >= SURE && cut === 0) return true;
      }
      return false;
    };
    for (const photo of photos) if (await search(photo)) return best;
    if (meal && !(best && best.wanted >= WANTED)) return meal;
    // Asked, she does not settle for a sleeve when there is a ring on the hand at the end of it
    if (asked && !meal && photos.length && !(best && best.wanted >= SURE && photos.some((p) => p.wanted >= WANTED))) {
      const close = await searchClosely(eyes, photos[0], want);
      if (close) {
        const whole = best;
        best = null;
        await search(close);
        // What she cut out of a photo that is not shiny itself is a sleeve that caught the light
        if (!best || best.wanted < WANTED / 2 || (whole && photos[0].wanted >= WANTED && whole.wanted > best.wanted)) best = whole;
      }
    }
    return best;
  }

  // Something small in a big photo, like a ring in a picture of two people: goes over the photo piece by
  // piece, then again closer round the shiniest one. Returns that piece as if it were a photo, or null.
  async function searchClosely(eyes, photo, want) {
    const W = eyes.width, H = eyes.height, { box } = photo;
    let side = Math.min(box.w * W, box.h * H) / CLOSER;
    const inside = (v, from, size, part) => Math.max(from, Math.min(from + size - part, v));
    const lookAt = async (x, y) => {
      const b = { x: inside(x / W, box.x, box.w, side / W), y: inside(y / H, box.y, box.h, side / H), w: side / W, h: side / H };
      const look = await brain.see(eyes.part(b, brain.SIDE, brain.SIDE));
      return { box: b, look, wanted: want(look) };
    };
    const byWanted = (a, b) => b.wanted - a.wanted || b.look.s - a.look.s;
    const first = [], patience = Date.now() + PATIENCE_MS;
    const across = Math.ceil((box.w * W - side) / (side * 0.6)) + 1, down = Math.ceil((box.h * H - side) / (side * 0.6)) + 1;
    for (let j = 0; j < down; j++) {
      for (let i = 0; i < across && (!first.length || Date.now() < patience); i++) {
        first.push(await lookAt(box.x * W + (box.w * W - side) * (i / Math.max(1, across - 1)), box.y * H + (box.h * H - side) * (j / Math.max(1, down - 1))));
      }
    }
    first.sort(byWanted);
    const closer = [first[0]];
    side /= CLOSEST;
    for (const { box: b } of first.slice(0, 2)) {
      for (let k = 0; k < 9 && Date.now() < patience; k++) {
        closer.push(await lookAt(b.x * W + (b.w * W - side) * ((k % 3) / 2), b.y * H + (b.h * H - side) * (Math.floor(k / 3) / 2)));
      }
    }
    const [top] = closer.sort(byWanted);
    if (top.wanted < WANTED) return null;
    const [w, h] = fitArea(top.box.w * W, top.box.h * H, GLANCE_AREA);
    return { ...top, img: eyes.part(top.box, w, h) };
  }

  // A cutout at another size, its edge smoothed
  function resized(mask, w, h, toW, toH) {
    const out = new Uint8Array(toW * toH);
    for (let y = 0; y < toH; y++) {
      const sy = Math.max(0, Math.min(h - 1, ((y + 0.5) * h) / toH - 0.5)), y0 = Math.floor(sy), y1 = Math.min(h - 1, y0 + 1), fy = sy - y0;
      for (let x = 0; x < toW; x++) {
        const sx = Math.max(0, Math.min(w - 1, ((x + 0.5) * w) / toW - 0.5)), x0 = Math.floor(sx), x1 = Math.min(w - 1, x0 + 1), fx = sx - x0;
        const v = (mask[y0 * w + x0] * (1 - fx) + mask[y0 * w + x1] * fx) * (1 - fy) + (mask[y1 * w + x0] * (1 - fx) + mask[y1 * w + x1] * fx) * fy;
        if (v >= 128) out[y * toW + x] = 255;
      }
    }
    return out;
  }

  function overlap(a, b) {
    let both = 0, either = 0;
    for (let i = 0; i < a.length; i++) { const p = a[i] >= 128, q = b[i] >= 128; if (p && q) both++; if (p || q) either++; }
    return either ? both / either : 0;
  }

  // The chosen thing again, sharp, as a sticker ready for the nest. A sharper picture can lead the
  // cutter to something else entirely, so what counts is agreeing with what she picked.
  function cutOut(eyes, pick) {
    const [w, h] = fitArea(pick.box.w * eyes.width, pick.box.h * eyes.height, CUT_AREA);
    const img = eyes.part(pick.box, w, h);
    const meant = resized(pick.seg.mask, pick.seg.w, pick.seg.h, w, h);
    let mask = meant, best = SAME_THING;
    const consider = (seg) => {
      const agrees = seg.ok ? overlap(seg.mask, meant) : 0;
      if (agrees > best) { best = agrees; mask = seg.mask; }
      return seg;
    };
    if (pick.whole) {
      const auto = consider(cutter.segmentSubject(img));
      if (auto.ok && best < SURE_SAME) consider(cutter.wholeOf(img, auto));
    }
    if (best < SURE_SAME) consider(cutter.segmentSubject(img, pick.at.x, pick.at.y));
    return { img, mask };
  }

  global.MagpiePerchEyes = { choose, cutOut };

  // ---- From here on, only inside the Android app ----
  const android = global.MagpiePerchAndroid;
  if (!android) return;
  const store = global.MagpieStore, colour = global.MagpieColor;

  let want = null;
  let wantFrom = null;
  let holding = null;
  let seen = null;

  function picture(base64, width, height) {
    const raw = atob(base64), data = new Uint8ClampedArray(raw.length);
    for (let i = 0; i < raw.length; i++) data[i] = raw.charCodeAt(i);
    return new ImageData(data, width, height);
  }

  function screenEyes() {
    const { width, height } = JSON.parse(android.screen());
    const part = (b, w, h) => picture(android.pixels(b.x, b.y, b.w, b.h, w, h), w, h);
    return { width, height, part, whole: (w) => part({ x: 0, y: 0, w: 1, h: 1 }, w, Math.max(1, Math.round((w * height) / width))) };
  }

  async function tasteNow() {
    const t = taste.tidy(await store.getSetting('taste', null));
    android.mood(taste.hungry(t));
    const mark = t.lessons.length + ':' + t.belly + ':' + t.fedAt + ':' + t.lessons.reduce((m, l) => Math.max(m, l.t), 0);
    if (mark !== wantFrom) { want = taste.judge(t); wantFrom = mark; }
    return t;
  }

  async function remember({ print, photo }, until) {
    seen = (seen || []).filter((s) => !feed.sameThing(s.print, print)).slice(-SEEN_MAX + 1);
    seen.push(until ? { print, photo, until } : { print, photo });
    await store.setSetting('perchSeen', seen);
  }

  async function teach(id, kind, look) {
    let heard = false;
    await store.updateSetting('taste', (t) => {
      const res = taste.teach(t, id, kind, look);
      heard = res.heard;
      android.mood(taste.hungry(res.taste));
      return res.taste;
    });
    return heard;
  }

  async function look(asked) {
    const hungry = taste.hungry(await tasteNow());
    if (!seen) seen = await store.getSetting('perchSeen', []);
    const eyes = screenEyes();
    const pick = await choose(eyes, { bird: JSON.parse(android.bird()), asked, hungry, want, seen });
    if (!pick) return null;
    const calm = Boolean(await store.getSetting('reduceMotion', false));
    if (pick.eat) {
      let learned = 0;
      await store.updateSetting('taste', (t) => { const res = taste.feed(t); learned = res.learned; return res.taste; });
      android.mood(false);
      return { eat: pick.eat, learned, calm };
    }
    const { img, mask } = cutOut(eyes, pick);
    const photo = document.createElement('canvas');
    photo.width = img.width;
    photo.height = img.height;
    photo.getContext('2d').putImageData(img, 0, 0);
    holding = {
      asked, print: pick.print, photo: pick.photo.v, look: taste.pack(pick.look),
      stickerDataUrl: cutter.renderStickerDataUrl(img, mask, 'object'),
      originalDataUrl: photo.toDataURL('image/jpeg', 0.72),
      palette: colour.extractPaletteFromImageData(img, mask, 5)
    };
    return { thing: pick.thing, sticker: holding.stickerDataUrl, calm };
  }

  // Nothing but one colour from top to bottom: that is not a screen, that is no picture at all
  function blank() {
    const { data } = screenEyes().whole(48);
    for (let i = 4; i < data.length; i++) if (Math.abs(data[i] - data[i % 4]) > 2) return false;
    return true;
  }

  global.MagpiePerch = {
    // { thing, sticker, calm }, { eat, learned, calm }, or null. When you asked and she comes back empty: { nothing: why }
    async look(asked) {
      let found = null;
      try {
        found = await look(asked);
        if (!found && asked) found = { nothing: blank() ? 'blank' : 'plain' };
      } catch (err) {
        console.error('look', err && err.stack);
        if (asked) found = { nothing: 'muddled', why: String((err && err.message) || err).slice(0, 160) };
      }
      android.saw(JSON.stringify(found));
    },

    // She got it home and nobody objected: into the nest it goes
    async kept() {
      const h = holding;
      holding = null;
      if (!h) return;
      const now = Date.now();
      const id = 'find-' + now + '-' + Math.random().toString(36).slice(2, 7);
      const nests = await store.ensureDefaultNest();
      const active = await store.getSetting('activeNest', null);
      const top = (await store.getAllFinds()).reduce((m, f) => Math.max(m, f.zIndex || 10), 10);
      await store.saveFind({
        id, nestId: nests.some((n) => n.id === active) ? active : nests[0].id,
        kind: 'object', title: 'Swooped find', fontName: '', note: '', hex: '', colorName: '', level: 'shiny',
        stickerDataUrl: h.stickerDataUrl, originalDataUrl: h.originalDataUrl, palette: h.palette,
        look: h.look, swooped: true,
        x: 0.24 + Math.random() * 0.52, y: 0.24 + Math.random() * 0.48,
        angle: Math.round((Math.random() - 0.5) * 26), scale: 1, zIndex: top + 1, createdAt: now, updatedAt: now
      });
      await store.updateSetting('perchHaul', (n) => (n || 0) + 1);
      await teach(id, h.asked ? 'asked' : 'kept', h.look);
      await remember(h);
      android.stashed();
    },

    // Told to drop it, and she did. It is not saved anywhere. Whether she learned is another matter.
    async dropped() {
      const h = holding;
      holding = null;
      if (!h) return;
      const heard = await teach('drop-' + Date.now(), 'dropped', h.look);
      await remember(h, heard ? 0 : Date.now() + GRUDGE_MS);
      android.scolded(heard);
    }
  };

  // ---- Waking up ----
  const nap = (ms) => new Promise((r) => setTimeout(r, ms));

  // The page is a file inside the app, and fetch() does not read files
  const read = (url, type) => new Promise((resolve, reject) => {
    const req = new XMLHttpRequest();
    req.open('GET', url);
    req.responseType = type;
    req.onload = () => (req.response ? resolve(req.response) : reject(new Error('Could not read ' + url)));
    req.onerror = () => reject(new Error('Could not read ' + url));
    req.send();
  });

  async function openEyes() {
    const ort = global.ort;
    android.waking('reading');
    const glue = await read('brain/ort-wasm-simd-threaded.mjs', 'blob');
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = { mjs: URL.createObjectURL(new Blob([glue], { type: 'text/javascript' })) };
    ort.env.wasm.wasmBinary = await read('brain/ort-wasm-simd-threaded.wasm', 'arraybuffer');
    const model = new Uint8Array(await read('brain/eye.onnx', 'arraybuffer'));
    android.waking('loading');
    const session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'] });
    // One picture at a time
    let last = Promise.resolve();
    brain.use((pixels) => {
      const mine = last.then(async () => (await session.run({ pixel_values: new ort.Tensor('float32', pixels, [1, 3, brain.SIDE, brain.SIDE]) })).image_embeds.data);
      last = mine.catch(() => {});
      return mine;
    }, global.MagpieShinyWords);
  }

  // A find as she would have seen it: the cutout on plain grey
  function lookAtFind(find) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas'), ctx = c.getContext('2d', { willReadFrequently: true });
        c.width = c.height = brain.SIDE;
        ctx.fillStyle = '#8c8c8c';
        ctx.fillRect(0, 0, c.width, c.height);
        const k = Math.min(c.width / img.width, c.height / img.height), w = img.width * k, h = img.height * k;
        ctx.drawImage(img, (c.width - w) / 2, (c.height - h) / 2, w, h);
        resolve(brain.see(ctx.getImageData(0, 0, c.width, c.height)));
      };
      img.onerror = () => reject(new Error('Unreadable find'));
      img.src = find.stickerDataUrl;
    });
  }

  const teaches = (f) => !f.look && f.stickerDataUrl && (f.kind === 'object' || f.kind === 'picture' || f.kind === 'stamp');

  // Finds you cut out yourself, and ones you flung out before she had a look at them, teach her too.
  // She goes through them one at a time while nothing else is happening.
  async function catchUp() {
    const quiet = async () => { do await nap(1500); while (android.busy()); };
    for (const { id } of (await store.getAllFinds()).filter(teaches)) {
      await quiet();
      const find = await store.getFind(id);
      if (!find || !teaches(find)) continue;
      const seenAs = await lookAtFind(find).then(taste.pack, () => null);
      if (!seenAs) continue;
      await store.updateFind(id, (f) => ({ ...f, look: seenAs }));
      await teach(id, find.level === 'shiny' ? (find.swooped ? 'kept' : 'chosen') : 'mine', seenAs);
    }
    for (const { find, at } of (await store.getFlung()).filter((f) => teaches(f.find))) {
      await quiet();
      const seenAs = await lookAtFind(find).then(taste.pack, () => null);
      // She may have fetched it back meanwhile
      if (!seenAs || !(await store.getFlung()).some((f) => f.find.id === find.id)) continue;
      await store.addFlung({ ...find, look: seenAs }, at);
      await teach(find.id, 'flung', seenAs);
    }
  }

  openEyes().then(async () => {
    android.waking('remembering');
    await tasteNow();
    android.ready();
    await catchUp();
  }).catch((err) => { console.error('waking', err && err.stack); android.failed(String(err && err.message)); });
})(typeof window !== 'undefined' ? window : globalThis);
