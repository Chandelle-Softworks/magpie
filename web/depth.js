// A little depth for a clipped find: an edge as thick as a biscuit, light along the side that faces it and a
// shadow under it. The picture itself is left exactly as it was clipped.
// The light stays where it is when the find is turned, and it is the light on the nest and the magpie.
//
//   const cut = MagpieDepth.wrap(img);       a box with the picture in it, for the page
//   MagpieDepth.light(cut, angle);           how it is turned now, in degrees. Cheap to call again and again.
(function (global) {
  'use strict';

  const AWAY = { x: 0.53, y: 0.848 };   // the way shadows fall on the page
  const PAD = 26;                       // px round the picture for the edge and the shadow
  const THICK = 0.032;                  // of the picture's longer side
  const STEP = 3;                       // degrees it turns before the light is worked out again

  // The way shadows fall for a thing that has been turned: the page's way, seen from the thing
  function fall(angle) {
    const a = (angle * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    return { x: AWAY.x * c + AWAY.y * s, y: AWAY.y * c - AWAY.x * s };
  }

  // The picture sits inside its box without stretching
  function fitInside(boxW, boxH, w, h) {
    const k = Math.min(boxW / w, boxH / h);
    return { x: (boxW - w * k) / 2, y: (boxH - h * k) / 2, w: w * k, h: h * k };
  }

  const known = new WeakMap();
  const sheet = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

  function wrap(img) {
    const cut = document.createElement('div'), under = sheet(1, 1), over = sheet(1, 1);
    cut.className = 'cut';
    under.className = 'cut-under';
    over.className = 'cut-over';
    cut.append(under, img, over);
    const it = { img, under, over, angle: 0, lit: null, size: '' };
    known.set(cut, it);
    const ready = () => requestAnimationFrame(() => { it.size = ''; light(cut, it.angle); });
    img.addEventListener('load', ready);
    if (img.complete) ready();
    return cut;
  }

  function measure(it) {
    const { img } = it, w = img.offsetWidth, h = img.offsetHeight;
    if (!w || !h || !img.naturalWidth) return false;
    const size = `${w}x${h}`;
    if (it.size === size) return true;
    const ratio = Math.min(2, Math.max(1, global.devicePixelRatio || 1)), px = (v) => Math.round(v * ratio);
    const at = fitInside(w, h, img.naturalWidth, img.naturalHeight);
    const face = sheet(px(w), px(h));
    face.getContext('2d').drawImage(img, at.x * ratio, at.y * ratio, at.w * ratio, at.h * ratio);
    // Its sides are its own colours, in the shade
    const side = (dark) => {
      const c = sheet(face.width, face.height), ctx = c.getContext('2d');
      ctx.drawImage(face, 0, 0);
      ctx.globalCompositeOperation = 'source-atop';
      ctx.fillStyle = `rgba(22, 17, 20, ${dark})`;
      ctx.fillRect(0, 0, c.width, c.height);
      return c;
    };
    Object.assign(it, { size, ratio, face, sides: [side(0.42), side(0.68)], thick: Math.max(at.w, at.h) * THICK, lit: null });
    it.under.width = px(w + PAD * 2); it.under.height = px(h + PAD * 2);
    it.over.width = face.width; it.over.height = face.height;
    for (const [c, pad] of [[it.under, PAD], [it.over, 0]]) {
      c.style.left = c.style.top = `${-pad}px`;
      c.style.width = `${w + pad * 2}px`;
      c.style.height = `${h + pad * 2}px`;
    }
    return true;
  }

  function light(cut, angle = 0) {
    const it = known.get(cut);
    if (!it) return;
    it.angle = angle;
    if (!measure(it) || (it.lit !== null && Math.abs(it.lit - angle) < STEP)) return;
    it.lit = angle;
    const { ratio, face, sides, thick } = it, way = fall(angle), pad = Math.round(PAD * ratio);

    const below = it.under.getContext('2d');
    below.clearRect(0, 0, it.under.width, it.under.height);
    // Only the shadows land on the canvas: what throws them is drawn off to the side
    const aside = it.under.width * 2;
    for (const [far, blur, dark] of [[thick + 7, 11, 0.5], [thick + 1.5, 2.5, 0.6]]) {
      below.save();
      below.shadowColor = `rgba(3, 5, 11, ${dark})`;
      below.shadowBlur = blur * ratio;
      below.shadowOffsetX = aside + way.x * far * ratio;
      below.shadowOffsetY = way.y * far * ratio;
      below.drawImage(face, pad - aside, pad);
      below.restore();
    }
    const layers = Math.ceil(thick * ratio);
    for (let i = layers; i > 0; i--) {
      const far = (i / layers) * thick * ratio;
      below.drawImage(sides[i > layers * 0.6 ? 1 : 0], pad + way.x * far, pad + way.y * far);
    }

    const ctx = it.over.getContext('2d'), { width: w, height: h } = it.over;
    ctx.clearRect(0, 0, w, h);
    // The rounded edge: what a nudged copy of the picture leaves uncovered on one side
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
    for (const reach of [0.7, 1.4, 2.3]) {
      edge('rgba(255, 250, 236, 0.26)', way.x * reach, way.y * reach);
      edge('rgba(8, 8, 18, 0.2)', -way.x * reach, -way.y * reach);
    }
    // And the faintest fall of light over the whole of it
    const far = Math.hypot(w, h) / 2, g = ctx.createLinearGradient(w / 2 - way.x * far, h / 2 - way.y * far, w / 2 + way.x * far, h / 2 + way.y * far);
    g.addColorStop(0, 'rgba(255, 252, 240, 0.13)');
    g.addColorStop(0.45, 'rgba(255, 252, 240, 0)');
    g.addColorStop(0.6, 'rgba(6, 8, 18, 0)');
    g.addColorStop(1, 'rgba(6, 8, 18, 0.17)');
    const veil = sheet(w, h), to = veil.getContext('2d');
    to.drawImage(face, 0, 0);
    to.globalCompositeOperation = 'source-in';
    to.fillStyle = g;
    to.fillRect(0, 0, w, h);
    ctx.drawImage(veil, 0, 0);
  }

  global.MagpieDepth = { wrap, light, fall, fitInside };
})(typeof window !== 'undefined' ? window : globalThis);
