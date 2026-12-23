// A clipped find as a thing you can hold: a thin plastic chip with a clean edge, a little thickness and a shadow
// close under it. Lying in the 3D nest it is drawn by nest3d.js, from the same cleaned picture; this is how it looks
// in the hand, in the grid and on its sheet. The saved picture is never changed.
// The light stays where it is when the find is turned, and it is the light on the nest and the magpie.
//
//   const cut = MagpieDepth.wrap(img, onReady);   a box with the picture in it, for the page
//   MagpieDepth.light(cut, angle);                how it is turned now, in degrees. Cheap to call again and again.
//   MagpieDepth.faceOf(cut)                       { data, w, h, width, height }: the cleaned picture and its size on the page
(function (global) {
  'use strict';

  const AWAY = { x: 0.53, y: 0.848 };   // the way shadows fall on the page
  const PAD = 16;                       // px round the picture for the edge and the shadow
  const THICK = 2.4;                    // px
  const STEP = 3;                       // degrees it turns before the light is worked out again
  const FINEST = 400;                   // px along the longer side of a cleaned picture
  const { min, max, round, ceil } = Math;

  // The way shadows fall for a thing that has been turned: the page's way, seen from the thing
  function fall(angle) {
    const a = (angle * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    return { x: AWAY.x * c + AWAY.y * s, y: AWAY.y * c - AWAY.x * s };
  }

  // The picture sits inside its box without stretching
  function fitInside(boxW, boxH, w, h) {
    const k = min(boxW / w, boxH / h);
    return { x: (boxW - w * k) / 2, y: (boxH - h * k) / 2, w: w * k, h: h * k };
  }

  /* ---------- cleaning a cut-out, tested without a screen ---------- */

  // Three runs of a sliding mean each way, which is as good as a soft round blur
  function soften(from, w, h, r) {
    let a = from, b = new Float32Array(w * h);
    if (r < 1) return Float32Array.from(from);
    a = Float32Array.from(from);
    const span = r * 2 + 1;
    for (let run = 0; run < 3; run++) {
      for (let y = 0; y < h; y++) {
        let sum = 0; const row = y * w;
        for (let x = 0; x <= min(r, w - 1); x++) sum += a[row + x];
        for (let x = 0; x < w; x++) { b[row + x] = sum / span; if (x + r + 1 < w) sum += a[row + x + r + 1]; if (x - r >= 0) sum -= a[row + x - r]; }
      }
      for (let x = 0; x < w; x++) {
        let sum = 0;
        for (let y = 0; y <= min(r, h - 1); y++) sum += b[y * w + x];
        for (let y = 0; y < h; y++) { a[y * w + x] = sum / span; if (y + r + 1 < h) sum += b[(y + r + 1) * w + x]; if (y - r >= 0) sum -= b[(y - r) * w + x]; }
      }
    }
    return a;
  }

  // Pictures are saved with a soft shadow round them and an edge in steps, one per pixel of the photo. This takes
  // the shadow off and rounds the steps away. The new alpha is not the edge itself but how far in a spot is: the
  // edge runs where it is a half, so it can be drawn sharp at any size. Colours run on past the edge.
  // coarse: how many of these pixels one pixel of the photo takes.
  function clean({ data, width: w, height: h }, coarse = 1) {
    const n = w * h, inside = new Float32Array(n), sure = new Float32Array(n);
    let least = 0.8, count = 0;
    for (let i = 0; i < n; i++) if (data[i * 4 + 3] >= 204) count++;
    if (count < n * 0.01) least = 0.3;                // nothing solid in it, so take what there is
    for (let i = 0; i < n; i++) { const a = data[i * 4 + 3] / 255; inside[i] = a >= least ? 1 : 0; sure[i] = a >= min(0.99, least + 0.19) ? 1 : 0; }
    const r = max(1, round(max(coarse * 0.6, max(w, h) * 0.004))), deep = soften(inside, w, h, r), reach = r * 4 + 2, weight = soften(sure, w, h, reach);
    const out = new Uint8ClampedArray(n * 4);
    for (let c = 0; c < 3; c++) {
      const one = new Float32Array(n);
      for (let i = 0; i < n; i++) one[i] = sure[i] * data[i * 4 + c];
      const spread = soften(one, w, h, reach);
      for (let i = 0; i < n; i++) out[i * 4 + c] = sure[i] ? data[i * 4 + c] : weight[i] > 1e-4 ? spread[i] / weight[i] : 0;
    }
    for (let i = 0; i < n; i++) out[i * 4 + 3] = deep[i] * 255 + 12;     // thin parts keep a little more than half
    return { data: out, w, h, soft: r };
  }

  /* ---------- on the page ---------- */
  const known = new WeakMap(), cleaned = new Map(), MOST = 80;
  const sheet = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

  function cleanOf(img) {
    const key = img.src;
    let it = cleaned.get(key);
    if (it) { cleaned.delete(key); cleaned.set(key, it); return it; }
    const nw = img.naturalWidth, nh = img.naturalHeight, k = min(FINEST, max(256, nw, nh)) / max(nw, nh), w = max(2, round(nw * k)), h = max(2, round(nh * k));
    const c = sheet(w, h), ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);
    it = clean(ctx.getImageData(0, 0, w, h), k);
    // For the page, with its edge drawn
    const picture = ctx.createImageData(w, h), sharp = max(1, it.soft * 2.2);
    for (let i = 0; i < w * h * 4; i += 4) {
      picture.data[i] = it.data[i]; picture.data[i + 1] = it.data[i + 1]; picture.data[i + 2] = it.data[i + 2];
      picture.data[i + 3] = ((it.data[i + 3] / 255 - 0.5) * sharp + 0.5) * 255;
    }
    ctx.putImageData(picture, 0, 0);
    it.picture = c;
    cleaned.set(key, it);
    if (cleaned.size > MOST) cleaned.delete(cleaned.keys().next().value);
    return it;
  }

  // One a frame, so that a nest full of finds doesn't hold the page up
  const waiting = [];
  function queue(job) {
    waiting.push(job);
    if (waiting.length === 1) requestAnimationFrame(function next() {
      const one = waiting[0];
      try { one(); } catch (e) { console.warn('A find stays as it was saved:', e); }
      waiting.shift();
      if (waiting.length) requestAnimationFrame(next);
    });
  }

  function wrap(img, onReady = null) {
    const cut = document.createElement('div'), under = sheet(1, 1), over = sheet(1, 1);
    cut.className = 'cut';
    under.className = 'cut-under';
    over.className = 'cut-over';
    cut.append(under, img, over);
    const it = { img, under, over, angle: 0, lit: null, size: '', face: null };
    known.set(cut, it);
    const ready = () => queue(() => {
      if (!cut.isConnected) return;
      it.size = '';
      light(cut, it.angle);
      if (it.face && onReady) onReady(cut);
    });
    img.addEventListener('load', ready);
    if (img.complete && img.naturalWidth) ready();
    return cut;
  }

  function measure(it) {
    const { img } = it, w = img.offsetWidth, h = img.offsetHeight;
    if (!w || !h || !img.naturalWidth) return false;
    const size = `${w}x${h}`;
    if (it.size === size) return true;
    const ratio = min(2, max(1, global.devicePixelRatio || 1)), px = (v) => round(v * ratio);
    const at = fitInside(w, h, img.naturalWidth, img.naturalHeight), shape = cleanOf(img);
    const face = sheet(px(w), px(h)), to = face.getContext('2d');
    to.imageSmoothingQuality = 'high';
    to.drawImage(shape.picture, at.x * ratio, at.y * ratio, at.w * ratio, at.h * ratio);
    // Its sides are its own colours, in the shade
    const side = sheet(face.width, face.height), ctx = side.getContext('2d');
    ctx.drawImage(face, 0, 0);
    ctx.globalCompositeOperation = 'source-atop';
    ctx.fillStyle = 'rgba(40, 36, 44, 0.45)';
    ctx.fillRect(0, 0, side.width, side.height);
    Object.assign(it, { size, ratio, at, shape, face, side, lit: null });
    it.under.width = px(w + PAD * 2); it.under.height = px(h + PAD * 2);
    it.over.width = face.width; it.over.height = face.height;
    for (const [c, pad] of [[it.under, PAD], [it.over, 0]]) {
      c.style.left = c.style.top = `${-pad}px`;
      c.style.width = `${w + pad * 2}px`;
      c.style.height = `${h + pad * 2}px`;
    }
    img.classList.add('cleaned');
    return true;
  }

  function faceOf(cut) {
    const it = known.get(cut);
    if (!it || !it.face) return null;
    const { data, w, h, soft } = it.shape;
    return { data, w, h, soft, width: it.at.w, height: it.at.h };
  }

  function light(cut, angle = 0) {
    const it = known.get(cut);
    if (!it) return;
    it.angle = angle;
    if (!it.face && !it.img.complete) return;
    if (it.lit !== null && Math.abs(it.lit - angle) < STEP && it.size === `${it.img.offsetWidth}x${it.img.offsetHeight}`) return;
    if (!measure(it)) return;
    it.lit = angle;
    const { ratio, face, side } = it, way = fall(angle), pad = round(PAD * ratio);

    const below = it.under.getContext('2d');
    below.clearRect(0, 0, it.under.width, it.under.height);
    // Only the shadows land on the canvas: what throws them is drawn off to the side
    const aside = it.under.width * 2;
    for (const [far, blur, dark] of [[THICK + 2.5, 5, 0.35], [THICK + 0.6, 1.2, 0.45]]) {
      below.save();
      below.shadowColor = `rgba(3, 5, 11, ${dark})`;
      below.shadowBlur = blur * ratio;
      below.shadowOffsetX = aside + way.x * far * ratio;
      below.shadowOffsetY = way.y * far * ratio;
      below.drawImage(face, pad - aside, pad);
      below.restore();
    }
    for (let i = ceil(THICK * ratio); i > 0; i--) below.drawImage(side, pad + way.x * i, pad + way.y * i);

    const ctx = it.over.getContext('2d'), { width: w, height: h } = it.over;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(face, 0, 0);
    // The cut edge: what a nudged copy of the picture leaves uncovered on one side
    const edge = (colour, dx, dy) => {
      const c = sheet(w, h), to = c.getContext('2d');
      to.drawImage(face, 0, 0);
      to.globalCompositeOperation = 'source-in';
      to.fillStyle = colour;
      to.fillRect(0, 0, w, h);
      to.globalCompositeOperation = 'destination-out';
      to.drawImage(face, dx * ratio, dy * ratio);
      ctx.drawImage(c, 0, 0);
    };
    edge('rgba(255, 252, 244, 0.5)', way.x * 0.9, way.y * 0.9);
    edge('rgba(8, 8, 18, 0.22)', -way.x * 0.9, -way.y * 0.9);
  }

  // The cleaned picture for something that shows it as it is, if it has been cleaned yet
  const srcOf = (src) => { const it = cleaned.get(src); return it ? (it.src ||= it.picture.toDataURL()) : src; };

  global.MagpieDepth = { wrap, srcOf, light, faceOf, fall, fitInside, clean };
})(typeof window !== 'undefined' ? window : globalThis);
