// Magpie feed reader: finds the photos on a phone screen, and the shiny thing in them.
// The cutter was built for a camera view, where the edge of the frame is background. A feed is not
// like that: it is flat page, text and buttons with photos set into it. So first find the photos,
// then hand each one to the cutter as if it were a camera view of its own.
// No DOM here: it works on { width, height, data } pictures, so it can be tested on its own.
(function (global) {
  'use strict';

  const PAGE_SHARE = 0.05;     // a flat colour covering this much of the screen is page, not picture
  const PAGE_TOLERANCE = 6;    // per channel
  const MIN_SIDE = 0.17;       // of the screen width: smaller things are icons, avatars and buttons
  const MAX_ASPECT = 4.2;
  const MAX_PANELS = 6;
  const EDGE = 36;             // two neighbouring pixels this different are an edge
  const THING_MIN = 11, THING_MAX = 200; // a word or an icon, in dp
  const SOLID = 0.85;          // on a desktop, a box filled this much is a photo by itself
  const FRAME = 0.3;           // and one filled less than this is the frame of a window

  // Which pixels belong to the page itself: exactly flat, in one of the screen's few common colours.
  // Photos hardly ever have two neighbouring pixels exactly alike; pages are nothing but.
  function pageMask(img) {
    const { width: w, height: h, data } = img;
    const flat = new Uint8Array(w * h);
    const counts = new Map();
    const same = (p, q) => Math.abs(data[p] - data[q]) <= 1 && Math.abs(data[p + 1] - data[q + 1]) <= 1 && Math.abs(data[p + 2] - data[q + 2]) <= 1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x, p = i * 4;
        const side = x < w - 1 ? p + 4 : p - 4, below = y < h - 1 ? p + w * 4 : p - w * 4;
        if (!same(p, side) || !same(p, below)) continue;
        flat[i] = 1;
        const key = (data[p] << 16) | (data[p + 1] << 8) | data[p + 2];
        counts.set(key, (counts.get(key) || 0) + 1);
      }
    }
    const colours = [...counts].filter(([, n]) => n >= w * h * PAGE_SHARE).sort((a, b) => b[1] - a[1]).slice(0, 4)
      .map(([key]) => [key >> 16, (key >> 8) & 255, key & 255]);
    const page = new Uint8Array(w * h);
    if (colours.length) {
      for (let i = 0; i < w * h; i++) {
        const p = i * 4;
        for (const c of colours) {
          if (Math.abs(data[p] - c[0]) <= PAGE_TOLERANCE && Math.abs(data[p + 1] - c[1]) <= PAGE_TOLERANCE && Math.abs(data[p + 2] - c[2]) <= PAGE_TOLERANCE) {
            page[i] = 1;
            break;
          }
        }
      }
    }
    return page;
  }

  // The photos on a screen, biggest first, as boxes in pixels of `img`:
  //   { x, y, w, h, loose }   loose = not a filled rectangle: something cut out on the page's own
  //                           colour, like a ring photographed on white
  // ignore = [{ x, y, w, h }]: places to skip, such as where the magpie herself is sitting.
  // desk = { min, most } on a desktop, where a photo is small next to the screen and sits in a window, with other
  // windows, their frames and the wallpaper round it: its shortest side in pixels of `img`, and how many to give.
  function findPanels(img, ignore = [], desk = null) {
    const { width: w, height: h } = img, n = w * h, min = desk ? desk.min : w * MIN_SIDE;
    const page = pageMask(img);
    for (const r of ignore) {
      for (let y = Math.max(0, Math.floor(r.y)); y < Math.min(h, Math.ceil(r.y + r.h)); y++) {
        for (let x = Math.max(0, Math.floor(r.x)); x < Math.min(w, Math.ceil(r.x + r.w)); x++) page[y * w + x] = 1;
      }
    }

    // Thin things (letters, divider lines) go, so they cannot tie two photos together
    const core = new Uint8Array(n);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        core[i] = !(page[i] || page[i - 1] || page[i + 1] || page[i - w] || page[i + w]
          || page[i - w - 1] || page[i - w + 1] || page[i + w - 1] || page[i + w + 1]) ? 1 : 0;
      }
    }

    let boxes = [];
    const queue = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      if (!core[i]) continue;
      let head = 0, tail = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
      queue[tail++] = i;
      core[i] = 0;
      while (head < tail) {
        const cur = queue[head++], x = cur % w, y = (cur - x) / w;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        // The border row and column are never core, so these cannot run off the picture
        for (const q of [cur - 1, cur + 1, cur - w, cur + w]) if (core[q]) { core[q] = 0; queue[tail++] = q; }
      }
      if (tail < (desk ? min * min * 0.14 : w * w * 0.004)) continue;
      boxes.push({ x0: x0 - 1, y0: y0 - 1, x1: x1 + 2, y1: y1 + 2, area: tail });
    }

    // The wallpaper and the frame of a window go all the way round the photos in it. They are not pieces of one photo.
    let solid = [];
    if (desk) {
      const fill = (b) => b.area / ((b.x1 - b.x0) * (b.y1 - b.y0));
      solid = boxes.filter((b) => Math.min(b.x1 - b.x0, b.y1 - b.y0) >= min && fill(b) >= SOLID);
      const holds = (a, b) => a !== b && a.x0 <= b.x0 && a.y0 <= b.y0 && a.x1 >= b.x1 && a.y1 >= b.y1;
      boxes = boxes.filter((b) => !solid.includes(b) && !(Math.min(b.x1 - b.x0, b.y1 - b.y0) >= min && fill(b) < FRAME) && !solid.some((s) => holds(b, s)));
    }

    // A photo with a patch of page colour in it can fall apart; put overlapping pieces back together
    for (let again = true; again;) {
      again = false;
      for (let i = 0; i < boxes.length && !again; i++) {
        for (let j = i + 1; j < boxes.length && !again; j++) {
          const a = boxes[i], b = boxes[j];
          const ow = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), oh = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
          const small = Math.min((a.x1 - a.x0) * (a.y1 - a.y0), (b.x1 - b.x0) * (b.y1 - b.y0));
          if (ow <= 0 || oh <= 0 || ow * oh < small * 0.5) continue;
          boxes[i] = { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1), area: a.area + b.area };
          boxes.splice(j, 1);
          again = true;
        }
      }
    }

    boxes = [...solid, ...boxes].filter((b) => {
      const bw = b.x1 - b.x0, bh = b.y1 - b.y0;
      return Math.min(bw, bh) >= min && Math.max(bw, bh) <= Math.min(bw, bh) * MAX_ASPECT;
    });
    return boxes.map((b) => {
      const bw = b.x1 - b.x0, bh = b.y1 - b.y0;
      const loose = b.area < bw * bh * 0.72;
      // Room round a loose object, so the cutter has some background to compare it with.
      // A real photo is trimmed a touch instead, so the page does not show along its edge.
      const pad = loose ? Math.round(Math.min(bw, bh) * 0.12) : -1;
      const x0 = Math.max(0, b.x0 - pad), y0 = Math.max(0, b.y0 - pad);
      const x1 = Math.min(w, b.x1 + pad), y1 = Math.min(h, b.y1 + pad);
      return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, loose };
    }).sort((a, b) => b.w * b.h - a.w * a.h).slice(0, desk ? desk.most : MAX_PANELS);
  }

  // Anything with an outline of its own in a piece of the screen, one pixel to a dp: words, icons, buttons.
  // Gives { x, y, w, h, mask } with the mask as large as the box. What runs off the piece is left out.
  function findThings(img) {
    const { width: w, height: h, data } = img, n = w * h, ink = new Uint8Array(n);
    const apart = (p, q) => Math.max(Math.abs(data[p] - data[q]), Math.abs(data[p + 1] - data[q + 1]), Math.abs(data[p + 2] - data[q + 2])) > EDGE;
    for (let y = 0; y < h - 1; y++) {
      for (let x = 0; x < w - 1; x++) {
        const i = y * w + x, p = i * 4;
        if (apart(p, p + 4)) ink[i] = ink[i + 1] = 1;
        if (apart(p, p + w * 4)) ink[i] = ink[i + w] = 1;
      }
    }
    // The letters of a word are less than this far apart, and its neighbours are further off
    const near = new Uint8Array(n);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; near[i] = ink[i] | ink[i - 1] | ink[i + 1] | ink[i - w] | ink[i + w]; }
    const things = [], part = new Int32Array(n), queue = new Int32Array(n);
    let id = 0;
    for (let i = 0; i < n; i++) {
      if (!near[i] || part[i]) continue;
      let head = 0, tail = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
      id++;
      queue[tail++] = i;
      part[i] = id;
      while (head < tail) {
        const cur = queue[head++], x = cur % w, y = (cur - x) / w;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        for (const q of [cur - 1, cur + 1, cur - w, cur + w]) if (near[q] && !part[q]) { part[q] = id; queue[tail++] = q; }
      }
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      if (x0 <= 1 || y0 <= 1 || x1 >= w - 2 || y1 >= h - 2 || Math.min(bw, bh) < THING_MIN || Math.max(bw, bh) > THING_MAX) continue;
      // Whatever its outline closes in is part of it
      const mask = new Uint8Array(bw * bh).fill(255), out = [];
      const leave = (x, y) => { const k = y * bw + x; if (mask[k] && part[(y + y0) * w + x + x0] !== id) { mask[k] = 0; out.push(k); } };
      for (let x = 0; x < bw; x++) { leave(x, 0); leave(x, bh - 1); }
      for (let y = 0; y < bh; y++) { leave(0, y); leave(bw - 1, y); }
      while (out.length) { const k = out.pop(), x = k % bw, y = (k - x) / bw; if (x) leave(x - 1, y); if (x < bw - 1) leave(x + 1, y); if (y) leave(x, y - 1); if (y < bh - 1) leave(x, y + 1); }
      things.push({ x: x0, y: y0, w: bw, h: bh, mask });
    }
    // A label on a button goes with the button
    return things.filter((a) => !things.some((b) => a !== b && a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h));
  }

  // How much of the object's outline lies on the edge of its photo. Something half out of the
  // picture makes a poor find.
  function cutOff(mask, w, h) {
    let edge = 0, outline = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (mask[i] < 128) continue;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) { edge++; outline++; }
        else if (mask[i - 1] < 128 || mask[i + 1] < 128 || mask[i - w] < 128 || mask[i + w] < 128) outline++;
      }
    }
    return outline ? edge / outline : 1;
  }

  // A few bits that stay the same when the same photo scrolls to another place, so she does not
  // take one thing twice. 64 bits as 16 hex digits.
  function fingerprint(img, mask) {
    const { width: w, height: h, data } = img;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let i = 0; i < w * h; i++) {
      if (mask[i] < 128) continue;
      const x = i % w, y = (i - x) / w;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    if (x1 < 0) return '';
    const cells = new Float64Array(72), hits = new Int32Array(72);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = y * w + x, p = i * 4;
        const c = Math.floor(((y - y0) / (y1 - y0 + 1)) * 8) * 9 + Math.floor(((x - x0) / (x1 - x0 + 1)) * 9);
        cells[c] += mask[i] >= 128 ? data[p] * 0.3 + data[p + 1] * 0.59 + data[p + 2] * 0.11 : 0;
        hits[c]++;
      }
    }
    let out = '';
    for (let r = 0; r < 8; r++) {
      let byte = 0;
      for (let c = 0; c < 8; c++) {
        const a = cells[r * 9 + c] / Math.max(1, hits[r * 9 + c]), b = cells[r * 9 + c + 1] / Math.max(1, hits[r * 9 + c + 1]);
        byte = byte * 2 + (a > b ? 1 : 0);
      }
      out += byte.toString(16).padStart(2, '0');
    }
    return out;
  }

  function sameThing(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    let off = 0;
    for (let i = 0; i < a.length; i++) {
      for (let v = parseInt(a[i], 16) ^ parseInt(b[i], 16); v; v >>= 1) off += v & 1;
    }
    return off <= 10;
  }

  global.MagpieFeed = { findPanels, findThings, cutOff, fingerprint, sameThing };
})(typeof window !== 'undefined' ? window : globalThis);
