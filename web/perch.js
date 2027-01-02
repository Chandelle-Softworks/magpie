// The perched magpie's eyes and memory. PerchService.java (Android) loads this in perch.html, out of
// sight, and calls MagpiePerch.look() with a screen held ready. What comes back is what she takes.
// Everything happens on the phone. The screen itself is never saved, only the thing she cut out of it
// and the one photo it came from (so it can be re-cut).
(function (global) {
  'use strict';

  const SCREEN_WIDTH = 240;        // the whole screen, small: enough to see where the photos are
  // A desktop is looked at in more detail, because a photo on it is much smaller next to the screen
  const DESK_DETAIL = 4;           // one pixel for this many dp
  const DESK_WIDEST = 960;
  const DESK_PHOTO = 120;          // the shortest side of a photo, in dp: smaller things are icons
  const DESK_PHOTOS = 12;          // and this many of them, the largest
  // On a desktop she also takes whatever she feels like now and then: a word, an icon, a whole picture
  const WHIM_MS = [20 * 1000, 70 * 1000]; // from one whim to the next when nobody asks
  const WHIM_PIECE = { w: 360, h: 260 };   // where she pokes about, in dp
  const WHIM_PIECES = 4, WHIM_TRIES = 20, WHIM_THINGS = 10; // in how many places, in how many at most, and how many things there she considers
  const WHIM_FANCY = 0.6;          // how far a mood outweighs what she thinks of the thing
  const WHIM_SIDE = 200;           // pixels, for a small thing to look decent in the nest
  const GLANCE_AREA = 156 * 156;   // each photo, at the size the live camera preview uses
  const CUT_AREA = 520 * 520;      // the one she takes
  const FOOD = 1;                  // a photo this much more like food than anything else is food
  const CHILD = 1;                 // and this much more like a child than anything else, a child
  const MAYBE_CHILD = -1;          // from here on up to that she looks closer, at pieces of this much of its short side
  const CLOSER_SHARE = 0.6;
  const CHILD_CLOSE_BY = 1.5;      // and then a piece has to be this much like one
  const DIVE_REST_MS = 10 * 1000;  // from one attack to the next while she has nothing much against them
  const DIVE_AGAIN_MS = 45 * 1000; // and before she goes for the same photo again
  const FURIOUS = 150;             // the grudge at which she is two thirds of the way to as angry as she gets
  const MOST_DIVES = 5;            // in one attack
  const CHILD_SHARES = [0.6, 0.38]; // looking for the child in a photo: pieces of this much of its short side
  const WANTED = 0.5;
  const MAX_CUT_OFF = 0.14;        // on her own she leaves things that run off their photo
  const SAME_PHOTO = 0.9;          // looks this close are the same photo, even half scrolled away
  const SURE = 0.8;                // on her own, a thing she wants this much ends the search
  const PHOTOS_AT_ONCE = 2;
  const CLOSER = 2.6;              // searching a photo closely, a first piece is this much smaller than it
  const CLOSEST = 1.8;             // and a second piece this much smaller again
  const AIM_SHARES = [1, 0.7, 0.5, 0.36, 0.26, 0.18, 0.12]; // how much of a photo she looks at round your finger
  const PATIENCE_MS = 9000;        // on a slow phone she stops there
  const SAME_THING = 0.6;          // overlap between the quick cutout and the sharp one
  const SURE_SAME = 0.85;
  const SEEN_MAX = 400;
  const SAME_CHILDREN = 0.95;      // stricter for children: photos of one family are a lot alike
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

  // Where the photos on the screen are, the largest first, as shares of it
  function photosOn(eyes, bird) {
    const small = eyes.whole(eyes.desk ? Math.min(DESK_WIDEST, Math.round(eyes.width / eyes.desk / DESK_DETAIL)) : SCREEN_WIDTH);
    const ignore = bird ? [{ x: bird.x * small.width, y: bird.y * small.height, w: bird.w * small.width, h: bird.h * small.height }] : [];
    const desk = eyes.desk ? { min: (DESK_PHOTO * eyes.desk * small.width) / eyes.width, most: DESK_PHOTOS } : null;
    return feed.findPanels(small, ignore, desk).map((p) => ({ x: p.x / small.width, y: p.y / small.height, w: p.w / small.width, h: p.h / small.height }));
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

  // ---- Her grudge against children ----
  // Every photo with children in it that she has not seen before adds to it for good, and more children at once
  // add more than their number: 1 for one, 3 for two, 28 for a crowd of seven. The angrier she is, the less she rests
  // between attacks, the sooner she is back at the same photo, and the more often, faster and closer she comes down.
  const met = [];                  // the photos with children she has seen lately: { v, at: when she last attacked it }
  let divedAt = -Infinity;

  const offence = (children) => (children * (children + 1)) / 2;
  const fury = (grudge) => 1 - Math.exp(-grudge / FURIOUS); // 0 to 1
  const swoops = (children, anger) => Math.min(MOST_DIVES, Math.round(1 + 2 * anger + 0.6 * (children - 1) * (0.5 + anger)));

  // How many children are in a photo, 0 for none. Small in a big photo they are easily missed, so when in doubt she looks closer.
  async function childrenIn(eyes, box, look, want) {
    if (look.children !== undefined) return look.children;
    const young = brain.childishness(look.v);
    let any = young > CHILD;
    if (!any && young > MAYBE_CHILD) {
      const W = box.w * eyes.width, H = box.h * eyes.height, side = Math.min(W, H) * CLOSER_SHARE, w = side / eyes.width, h = side / eyes.height;
      for (let k = 0; k < 3 && !any; k++) {
        const close = await brain.see(eyes.part({ x: box.x + (box.w - w) * (k / 2), y: box.y + (box.h - h) * (W >= H ? 0.3 : k / 2), w, h }, brain.SIDE, brain.SIDE));
        want(close); // gives up here if there is something else to look at by now
        any = brain.childishness(close.v) > CHILD_CLOSE_BY;
      }
    }
    look.children = any ? brain.headcount(look.v) : 0;
    return look.children;
  }

  // The best thing on the screen, or null.
  // eyes.whole(width) gives the whole screen; eyes.part(box, w, h) gives a piece of it at w by h
  // (boxes are shares of the screen). eyes.desk = on a desktop, its pixels to a dp. bird = where she sits, so she does not steal herself.
  // asked = you tapped her: then she takes the best there is, wanted or not, seen before or not.
  // Asked with food on the screen, she eats: { eat: box }. Hungry, that comes before anything shiny.
  // On her own she also dives at a child, like a magpie that has a nest to guard: { dive: [{ x, y }, ...], fury }.
  // grudge = what she has against children so far; resent(more) is told what a new photo of them adds to it.
  async function choose(eyes, { bird = null, asked = false, hungry = false, dives = false, grudge = 0, resent = () => {}, want, seen = [], now = Date.now(), whim = false }) {
    // On her own she takes one thing from a photo, and does not come back to that photo or that thing
    const old = asked ? [] : seen.filter((s) => !s.until || s.until > now);

    // First which photos have something she would want in them at all
    let photos = [], meal = null, child = null;
    const rest = [], taken = []; // pictures she does not want as such, and where there are pictures at all
    for (const box of photosOn(eyes, bird)) {
      const [w, h] = fitArea(box.w * eyes.width, box.h * eyes.height, GLANCE_AREA);
      const img = eyes.part(box, w, h);
      const look = await lookAtPhoto(eyes, box, img), wanted = want(look);
      const tasty = asked ? brain.tastiness(look.v) : 0;
      if (tasty > (meal ? meal.tasty : FOOD)) meal = { eat: box, tasty };
      const children = dives && !asked ? await childrenIn(eyes, box, look, want) : 0;
      if (children) {
        let before = null, how = 0;
        for (const m of met) { const a = alike(m.v, look.v); if (a > how) { how = a; before = m; } }
        if (how < SAME_PHOTO) { const more = offence(children); grudge += more; resent(more); }
        if (how < SAME_CHILDREN) {
          met.push(before = { v: look.v, at: -Infinity });
          if (met.length > GLANCED_MAX) met.shift();
        }
        if (now - before.at >= DIVE_AGAIN_MS * (1 - 0.8 * fury(grudge)) && children > (child ? child.children : 0)) child = { box, children, photo: before };
      }
      if (box.w * box.h < 0.5) taken.push(box); // not the wallpaper: there are icons on it
      const again = !asked && old.some((s) => s.photo && alike(s.photo, look.v) >= SAME_PHOTO);
      if (!asked && (wanted < WANTED || again)) {
        if (!again && !children && brain.childishness(look.v) <= CHILD) rest.push({ box, thing: box, within: box, look, wanted });
        continue;
      }
      photos.push({ box, img, look, wanted });
    }
    const anger = fury(grudge);
    if (child && now - divedAt >= DIVE_REST_MS * (1 - anger)) {
      const dive = await findChildren(eyes, child.box, swoops(child.children, anger), child.children, want);
      child.photo.at = divedAt = now;
      return { dive, fury: anger };
    }
    if (meal && hungry) return meal;
    const fancy = () => anything(eyes, { bird, rest, taken, old, want });
    if (whim && !asked && eyes.desk) { const pick = await fancy(); if (pick) return pick; }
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
        if (best) best.within = photos[0].box;
        // What she cut out of a photo that is not shiny itself is a sleeve that caught the light
        if (!best || best.wanted < WANTED / 2 || (whole && photos[0].wanted >= WANTED && whole.wanted > best.wanted)) best = whole;
      }
    }
    return best || (eyes.desk && asked ? fancy() : null);
  }

  // Shiny or not, she is a magpie. She pokes about in a few busy places and takes what she fancies, the shinier the likelier.
  async function anything(eyes, { bird, rest, taken, old, want }) {
    const W = eyes.width, H = eyes.height, dp = eyes.desk, piece = { w: Math.min(1, (WHIM_PIECE.w * dp) / W), h: Math.min(1, (WHIM_PIECE.h * dp) / H) };
    const cols = 48, rows = 30, fine = 4, { data } = eyes.part({ x: 0, y: 0, w: 1, h: 1 }, cols * fine, rows * fine), busy = [];
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const at = { x: (i + 0.5) / cols, y: (j + 0.5) / rows, w: 0, h: 0 };
        if (taken.some((b) => overlaps(at, b))) continue;
        let low = 255, high = 0;
        for (let k = 0; k < fine * fine; k++) { const g = data[((j * fine + Math.floor(k / fine)) * cols * fine + i * fine + (k % fine)) * 4 + 1]; low = Math.min(low, g); high = Math.max(high, g); }
        if (high - low > 10) busy.push(at);
      }
    }
    let found = [...rest];
    for (let k = 0; busy.length && (k < WHIM_PIECES || (!found.length && k < WHIM_TRIES)); k++) {
      const at = busy[Math.floor(Math.random() * busy.length)];
      const b = { x: Math.max(0, Math.min(1 - piece.w, at.x - piece.w / 2)), y: Math.max(0, Math.min(1 - piece.h, at.y - piece.h / 2)), ...piece };
      const w = Math.round((b.w * W) / dp), h = Math.round((b.h * H) / dp), img = eyes.part(b, w, h);
      for (const t of feed.findThings(img)) {
        const thing = { x: b.x + (t.x / w) * b.w, y: b.y + (t.y / h) * b.h, w: (t.w / w) * b.w, h: (t.h / h) * b.h };
        if ((bird && overlaps(thing, bird)) || taken.some((p) => overlaps(thing, p)) || found.some((f) => overlaps(thing, f.thing))) continue;
        found.push({ box: thing, thing, within: b, mask: t.mask, mw: t.w, mh: t.h });
      }
    }
    for (let i = found.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [found[i], found[j]] = [found[j], found[i]]; }
    let best = null;
    for (const f of found.slice(0, WHIM_THINGS)) {
      const [w, h] = f.mask ? [f.mw, f.mh] : fitArea(f.box.w * W, f.box.h * H, GLANCE_AREA), mask = f.mask || new Uint8Array(w * h).fill(255);
      const print = feed.fingerprint(eyes.part(f.box, w, h), mask);
      if (old.some((s) => feed.sameThing(s.print, print))) continue;
      const look = f.look || await brain.see(eyes.part(f.box, brain.SIDE, brain.SIDE)), wanted = want(look);
      if (brain.childishness(look.v) > CHILD) continue; // those she dives at
      const score = wanted + WHIM_FANCY * Math.random();
      if (!best || score > best.score) best = { box: f.box, thing: f.thing, within: f.within, look, photo: look, print, score, wanted, whim: true, whole: false, at: { x: 0.5, y: 0.5 }, seg: { mask, w, h } };
    }
    return best;
  }

  // Where to come down, `times` over. First about where a child's head is: the piece of the photo that looks most like
  // a child, then again closer in it. When there are more of them, also the other pieces with a child in them, by turns.
  async function findChildren(eyes, box, times, children, want) {
    const W = eyes.width, H = eyes.height, short = Math.min(box.w * W, box.h * H), patience = Date.now() + PATIENCE_MS;
    const head = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h * 0.33 }), others = [];
    let area = box, best = null;
    for (const share of CHILD_SHARES) {
      const w = (short * share) / W, h = (short * share) / H;
      const least = best ? 2 : 3; // the second time round two by two pieces cover it
      const across = Math.max(least, Math.ceil((area.w - w) / (w * 0.6)) + 1), down = Math.max(least, Math.ceil((area.h - h) / (h * 0.6)) + 1);
      let top = null;
      for (let k = 0; k < across * down && Date.now() < patience; k++) {
        const b = { x: area.x + (area.w - w) * ((k % across) / (across - 1)), y: area.y + (area.h - h) * (Math.floor(k / across) / (down - 1)), w, h };
        const look = await brain.see(eyes.part(b, brain.SIDE, brain.SIDE));
        want(look); // gives up here if there is something else to look at by now
        const young = brain.childishness(look.v);
        if (!best) others.push({ b, young });
        if (!top || young > top.young) top = { b, young };
      }
      if (!top) break;
      area = best = top.b;
    }
    const spots = [head(best || box)];
    for (const { b, young } of others.sort((a, b) => b.young - a.young)) {
      const at = head(b);
      if (young < 0 || spots.length >= Math.min(times, children)) break;
      if (spots.every((s) => Math.hypot((s.x - at.x) * W, (s.y - at.y) * H) > short * 0.25)) spots.push(at);
    }
    return Array.from({ length: times }, (_, i) => spots[i % spots.length]);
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

  // You pointed at it. She tries for it in the photo it is in and in ever smaller pieces round your
  // finger. The real thing comes out the same at several sizes; a sleeve or half a hand does not. So she
  // takes what the tries agree on, and rather something that shines.
  async function aim(eyes, at, { hungry = false, want }) {
    const W = eyes.width, H = eyes.height;
    const holds = (b) => at.x >= b.x && at.x <= b.x + b.w && at.y >= b.y && at.y <= b.y + b.h;
    const photo = photosOn(eyes, null).reverse().find(holds) || { x: 0, y: 0, w: 1, h: 1 };
    const photoLook = await brain.see(eyes.part(photo, brain.SIDE, brain.SIDE));
    if (hungry && brain.tastiness(photoLook.v) > FOOD) return { eat: { x: at.x - 0.02, y: at.y - 0.01, w: 0.04, h: 0.02 } };
    const short = Math.min(photo.w * W, photo.h * H), tries = [];
    for (const share of AIM_SHARES) {
      if (short * share < 40) break;
      let box = photo;
      if (share < 1) {
        const w = (short * share) / W, h = (short * share) / H;
        box = {
          x: Math.max(photo.x, Math.min(photo.x + photo.w - w, at.x - w / 2)),
          y: Math.max(photo.y, Math.min(photo.y + photo.h - h, at.y - h / 2)), w, h
        };
      }
      const [w, h] = fitArea(box.w * W, box.h * H, GLANCE_AREA);
      const img = eyes.part(box, w, h);
      const tap = { x: (at.x - box.x) / box.w, y: (at.y - box.y) / box.h };
      const seg = cutter.segmentSubject(img, tap.x, tap.y);
      if (!seg.ok || !seg.bbox || !touches(seg.mask, w, h, tap)) continue;
      const thing = {
        x: box.x + (seg.bbox.minX / w) * box.w, y: box.y + (seg.bbox.minY / h) * box.h,
        w: (seg.bbox.width / w) * box.w, h: (seg.bbox.height / h) * box.h
      };
      tries.push({ box, img, seg, thing, tap, cut: feed.cutOff(seg.mask, w, h), size: Math.min(1, seg.coverage / 0.04) });
    }
    let best = null, bestScore = -1;
    for (const t of tries) {
      const agreed = tries.reduce((sum, o) => (o === t ? sum : sum + shared(t.thing, o.thing) * (1 - o.cut)), 0.3);
      const score = agreed * (1 - t.cut) ** 2 * (0.5 + 0.5 * Math.min(1, t.seg.shine || 0)) * (0.7 + 0.3 * t.size);
      if (score > bestScore) { best = t; bestScore = score; }
    }
    if (!best) return null;
    const { box, img, seg, thing, tap } = best;
    const look = await brain.see(eyes.part(thing, brain.SIDE, brain.SIDE));
    return {
      box, within: photo, thing, look, photo: photoLook, print: feed.fingerprint(img, seg.mask), wanted: want(look), whole: false, at: tap,
      seg: { mask: seg.mask, w: img.width, h: img.height }
    };
  }

  // How much of two boxes is the same place: 1 for the same box, 0 for apart
  function shared(a, b) {
    const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    return w > 0 && h > 0 ? (w * h) / (a.w * a.h + b.w * b.h - w * h) : 0;
  }

  // Whether a cutout is where your finger was, give or take the finger
  function touches(mask, w, h, tap) {
    const r = Math.max(2, Math.round(Math.min(w, h) * 0.06)), cx = Math.round(tap.x * w), cy = Math.round(tap.y * h);
    for (let y = Math.max(0, cy - r); y <= Math.min(h - 1, cy + r); y++) {
      for (let x = Math.max(0, cx - r); x <= Math.min(w - 1, cx + r); x++) if (mask[y * w + x] >= 128) return true;
    }
    return false;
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
    if (pick.whim) { // its outline is known, and small things are made a little larger
      const W = pick.box.w * eyes.width, H = pick.box.h * eyes.height, k = Math.min(4, Math.max(1, WHIM_SIDE / Math.max(W, H)));
      const [w, h] = fitArea(W * k, H * k, CUT_AREA);
      return { img: eyes.part(pick.box, w, h), mask: resized(pick.seg.mask, pick.seg.w, pick.seg.h, w, h) };
    }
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

  // The photo to keep with it for cutting it out again: with more round it than she needed herself
  function surroundings(eyes, { box, within = box }) {
    const w = Math.min(within.w, box.w * 2.5), h = Math.min(within.h, box.h * 2.5);
    const b = {
      x: Math.max(within.x, Math.min(within.x + within.w - w, box.x + (box.w - w) / 2)),
      y: Math.max(within.y, Math.min(within.y + within.h - h, box.y + (box.h - h) / 2)), w, h
    };
    return { at: b, img: eyes.part(b, ...fitArea(w * eyes.width, h * eyes.height, CUT_AREA)) };
  }

  global.MagpiePerchEyes = { choose, aim, cutOut, offence, fury, swoops };

  // ---- From here on, only inside the Android app ----
  const android = global.MagpiePerchAndroid;
  if (!android) return;
  const store = global.MagpieStore, colour = global.MagpieColor;

  let want = null;
  let wantFrom = null;
  let holding = null;
  let seen = null;
  let turn = 0;                    // which look this is; an older one gives up as soon as a new one begins

  function picture(base64, width, height) {
    const raw = atob(base64), data = new Uint8ClampedArray(raw.length);
    for (let i = 0; i < raw.length; i++) data[i] = raw.charCodeAt(i);
    return new ImageData(data, width, height);
  }

  function screenEyes() {
    const { width, height, desk = 0 } = JSON.parse(android.screen());
    const part = (b, w, h) => picture(android.pixels(b.x, b.y, b.w, b.h, w, h), w, h);
    return { width, height, desk, part, whole: (w) => part({ x: 0, y: 0, w: 1, h: 1 }, w, Math.max(1, Math.round((w * height) / width))) };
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

  const nextWhim = () => Date.now() + WHIM_MS[0] + Math.random() * (WHIM_MS[1] - WHIM_MS[0]);
  let whimAt = nextWhim();

  const stillOn = (mine) => { if (mine !== turn) throw new Error('interrupted'); };

  // at = where you pointed, as shares of the screen, or null
  async function look(asked, mine, at) {
    const calm = Boolean(await store.getSetting('reduceMotion', false));
    const hungry = taste.hungry(await tasteNow());
    if (!seen) seen = await store.getSetting('perchSeen', []);
    const eyes = screenEyes();
    const judged = (x) => { stillOn(mine); return want(x); };
    const pick = at ? await aim(eyes, at, { hungry, want: judged })
      : await choose(eyes, {
        bird: JSON.parse(android.bird()), asked, hungry, dives: !calm, want: judged, seen, whim: Date.now() >= whimAt,
        grudge: await store.getSetting('childGrudge', 0) || 0,
        resent: (more) => store.updateSetting('childGrudge', (g) => (g || 0) + more).catch((err) => console.error('grudge', err))
      });
    stillOn(mine);
    if (!pick) return null;
    if (pick.whim) whimAt = nextWhim();
    if (pick.dive) return pick;
    if (pick.eat) return { eat: pick.eat, calm };
    const { img, mask } = cutOut(eyes, pick);
    const { at: roundAt, img: round } = surroundings(eyes, pick);
    const photo = document.createElement('canvas');
    photo.width = round.width;
    photo.height = round.height;
    photo.getContext('2d').putImageData(round, 0, 0);
    // Where in that photo she cut, so that editing starts from it
    const stencil = document.createElement('canvas'), cut = document.createElement('canvas');
    stencil.width = img.width;
    stencil.height = img.height;
    const solid = new ImageData(img.width, img.height);
    for (let i = 0; i < mask.length; i++) if (mask[i] >= 128) solid.data[i * 4 + 3] = 255;
    stencil.getContext('2d').putImageData(solid, 0, 0);
    cut.width = round.width;
    cut.height = round.height;
    const kx = round.width / roundAt.w, ky = round.height / roundAt.h;
    cut.getContext('2d').drawImage(stencil, (pick.box.x - roundAt.x) * kx, (pick.box.y - roundAt.y) * ky, pick.box.w * kx, pick.box.h * ky);
    stillOn(mine);
    holding = {
      cutDataUrl: cut.toDataURL('image/png'),
      asked, aimed: Boolean(at), print: pick.print, photo: pick.photo.v, look: taste.pack(pick.look),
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
    // { thing, sticker, calm }, { eat, calm }, { dive, fury }, or null. When you asked and she comes back empty: { nothing: why }
    async look(asked, mine, at = null) {
      let found = null;
      turn = mine;
      try {
        found = await look(asked, mine, at);
        if (!found && asked) found = { nothing: blank() ? 'blank' : 'plain' };
      } catch (err) {
        if (mine !== turn) return;
        console.error('look', err && err.stack);
        if (asked) found = { nothing: 'muddled', why: String((err && err.message) || err).slice(0, 160) };
      }
      if (mine === turn) android.saw(JSON.stringify(found), mine);
    },

    // She has eaten what was on the screen
    async ate() {
      let learned = 0;
      await store.updateSetting('taste', (t) => { const res = taste.feed(t); learned = res.learned; return res.taste; });
      android.mood(false);
      android.fed(learned);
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
        stickerDataUrl: h.stickerDataUrl, originalDataUrl: h.originalDataUrl, cutDataUrl: h.cutDataUrl, palette: h.palette,
        look: h.look, swooped: true,
        x: 0.24 + Math.random() * 0.52, y: 0.24 + Math.random() * 0.48,
        angle: Math.round((Math.random() - 0.5) * 26), scale: 1, zIndex: top + 1, createdAt: now, updatedAt: now
      });
      await store.updateSetting('perchHaul', (n) => (n || 0) + 1);
      await teach(id, h.aimed ? 'chosen' : h.asked ? 'asked' : 'kept', h.look);
      await remember(h);
      android.stashed(id);
    },

    // Told to drop it, and she did. It is not saved anywhere. Whether she learned is another matter.
    async dropped() {
      const h = holding;
      holding = null;
      if (!h) return;
      const heard = await teach('drop-' + Date.now(), 'dropped', h.look);
      await remember(h, heard ? 0 : Date.now() + GRUDGE_MS);
      android.scolded(heard);
    },

    // Swapped for something else you want more. That says nothing against it, but she leaves it for now.
    async swapped() {
      const h = holding;
      holding = null;
      if (h) await remember(h, Date.now() + GRUDGE_MS);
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
      const mine = last.then(async () => { android.thinking(); return (await session.run({ pixel_values: new ort.Tensor('float32', pixels, [1, 3, brain.SIDE, brain.SIDE]) })).image_embeds.data; });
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
