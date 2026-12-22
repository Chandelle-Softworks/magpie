// Magpie On-Device Interactive Cutter & Specimen Renderer
(function (global) {
  'use strict';
  const MAX_WORK_DIM = 520;
  function fitCanvas(source, maxDim = MAX_WORK_DIM) {
    const sw = source.videoWidth || source.naturalWidth || source.width;
    const sh = source.videoHeight || source.naturalHeight || source.height;
    const scale = Math.min(1, maxDim / Math.max(sw, sh));
    const w = Math.max(1, Math.round(sw * scale)), h = Math.max(1, Math.round(sh * scale));
    const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(source, 0, 0, w, h);
    return { canvas, ctx, w, h };
  }
  function sampleBorderLab(data, w, h) {
    const samples = [], step = Math.max(2, Math.floor(Math.min(w, h) / 28));
    const pushPixel = (x, y) => { const p = (y * w + x) * 4; samples.push(MagpieColor.rgbToOklab(data[p], data[p + 1], data[p + 2])); };
    for (let x = 0; x < w; x += step) { pushPixel(x, 2); pushPixel(x, h - 3); }
    for (let y = 0; y < h; y += step) { pushPixel(2, y); pushPixel(w - 3, y); }
    return samples;
  }
  function minDistToSamples(lab, samples) {
    let best = Infinity;
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i], dL = (lab.L - s.L) * 0.9, da = lab.a - s.a, db = lab.b - s.b;
      const d = Math.sqrt(dL * dL + da * da + db * db);
      if (d < best) best = d;
    }
    return best;
  }
  function keepTargetComponent(mask, w, h, seedX, seedY) {
    const visited = new Uint8Array(w * h), queue = new Int32Array(w * h);
    let bestComp = null, bestScore = -1;
    const targetSeedIdx = (seedX != null && seedY != null) ? (seedY * w + seedX) : -1;
    for (let i = 0; i < w * h; i++) {
      if (mask[i] < 128 || visited[i]) continue;
      let head = 0, tail = 0; queue[tail++] = i; visited[i] = 1;
      const comp = []; let touchesSeed = false, centerWeight = 0;
      while (head < tail) {
        const cur = queue[head++]; comp.push(cur);
        if (cur === targetSeedIdx) touchesSeed = true;
        const cx = cur % w, cy = (cur - cx) / w;
        centerWeight += Math.max(0.1, 1 - Math.hypot((cx / w - 0.5) * 2, (cy / h - 0.5) * 2) * 0.65);
        if (cx > 0 && !visited[cur - 1] && mask[cur - 1] >= 128) { visited[cur - 1] = 1; queue[tail++] = cur - 1; }
        if (cx < w - 1 && !visited[cur + 1] && mask[cur + 1] >= 128) { visited[cur + 1] = 1; queue[tail++] = cur + 1; }
        if (cy > 0 && !visited[cur - w] && mask[cur - w] >= 128) { visited[cur - w] = 1; queue[tail++] = cur - w; }
        if (cy < h - 1 && !visited[cur + w] && mask[cur + w] >= 128) { visited[cur + w] = 1; queue[tail++] = cur + w; }
      }
      if (touchesSeed) { bestComp = comp; break; }
      if (centerWeight > bestScore) { bestScore = centerWeight; bestComp = comp; }
    }
    const out = new Uint8Array(w * h);
    if (bestComp) for (let i = 0; i < bestComp.length; i++) out[bestComp[i]] = 255;
    return out;
  }
  function fillHoles(mask, w, h) {
    const bg = new Uint8Array(w * h), queue = new Int32Array(w * h); let head = 0, tail = 0;
    const pushIfBg = (idx) => { if (mask[idx] < 128 && !bg[idx]) { bg[idx] = 1; queue[tail++] = idx; } };
    for (let x = 0; x < w; x++) { pushIfBg(x); pushIfBg((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { pushIfBg(y * w); pushIfBg(y * w + (w - 1)); }
    while (head < tail) {
      const cur = queue[head++], cx = cur % w, cy = (cur - cx) / w;
      if (cx > 0) pushIfBg(cur - 1); if (cx < w - 1) pushIfBg(cur + 1);
      if (cy > 0) pushIfBg(cur - w); if (cy < h - 1) pushIfBg(cur + w);
    }
    const out = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) out[i] = bg[i] ? 0 : 255;
    return out;
  }
  function smoothMask(mask, w, h, radius = 2) {
    const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let sum = 0, cnt = 0;
      for (let dx = -radius; dx <= radius; dx++) { const nx = x + dx; if (nx >= 0 && nx < w) { sum += mask[y * w + nx]; cnt++; } }
      tmp[y * w + x] = sum / cnt;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let sum = 0, cnt = 0;
      for (let dy = -radius; dy <= radius; dy++) { const ny = y + dy; if (ny >= 0 && ny < h) { sum += tmp[ny * w + x]; cnt++; } }
      out[y * w + x] = (sum / cnt) >= 120 ? 255 : 0;
    }
    return out;
  }
  function segmentSubject(imageData, tapNormX = null, tapNormY = null) {
    const w = imageData.width, h = imageData.height, data = imageData.data;
    const borderSamples = sampleBorderLab(data, w, h), dists = new Float32Array(w * h);
    let maxDist = 0;
    for (let i = 0; i < w * h; i++) {
      const p = i * 4;
      if (data[p + 3] < 40) { dists[i] = 0; continue; }
      const d = minDistToSamples(MagpieColor.rgbToOklab(data[p], data[p + 1], data[p + 2]), borderSamples);
      dists[i] = d; if (d > maxDist) maxDist = d;
    }
    if (maxDist < 0.055) return { ok: false, reason: 'nothing_shiny', mask: new Uint8Array(w * h) };
    let seedX = null, seedY = null;
    if (tapNormX != null && tapNormY != null) {
      seedX = Math.max(1, Math.min(w - 2, Math.round(tapNormX * w)));
      seedY = Math.max(1, Math.min(h - 2, Math.round(tapNormY * h)));
    }
    let mask = new Uint8Array(w * h);
    if (seedX != null) {
      const sp = (seedY * w + seedX) * 4;
      const seedLab = MagpieColor.rgbToOklab(data[sp], data[sp + 1], data[sp + 2]);
      const bgThreshold = Math.max(0.06, Math.min(0.14, dists[seedY * w + seedX] * 0.45));
      const visited = new Uint8Array(w * h), queue = new Int32Array(w * h); let head = 0, tail = 0;
      const seedIdx = seedY * w + seedX; visited[seedIdx] = 1; mask[seedIdx] = 255; queue[tail++] = seedIdx;
      while (head < tail) {
        const cur = queue[head++], cx = cur % w, cy = (cur - cx) / w, cp = cur * 4;
        const curLab = MagpieColor.rgbToOklab(data[cp], data[cp + 1], data[cp + 2]);
        const neighbors = [cx > 0 ? cur - 1 : -1, cx < w - 1 ? cur + 1 : -1, cy > 0 ? cur - w : -1, cy < h - 1 ? cur + w : -1];
        for (const n of neighbors) {
          if (n < 0 || visited[n]) continue;
          const np = n * 4, nLab = MagpieColor.rgbToOklab(data[np], data[np + 1], data[np + 2]);
          if (dists[n] > bgThreshold && (MagpieColor.oklabDistance(curLab, nLab) < 0.085 || MagpieColor.oklabDistance(seedLab, nLab) < 0.16)) {
            visited[n] = 1; mask[n] = 255; queue[tail++] = n;
          }
        }
      }
      mask = fillHoles(smoothMask(mask, w, h, 2), w, h);
    } else {
      const thresh = Math.max(0.085, Math.min(0.18, maxDist * 0.34));
      for (let i = 0; i < w * h; i++) mask[i] = dists[i] >= thresh ? 255 : 0;
      mask = fillHoles(keepTargetComponent(smoothMask(mask, w, h, 2), w, h, null, null), w, h);
    }
    let count = 0; for (let i = 0; i < mask.length; i++) if (mask[i] >= 128) count++;
    const ratio = count / mask.length;
    if (ratio < 0.01 || ratio > 0.94) return { ok: false, reason: 'nothing_shiny', mask };
    return { ok: true, mask, coverage: ratio };
  }
  function dilateMask(mask, w, h, radius) {
    const out = new Uint8Array(w * h), r2 = radius * radius;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (mask[y * w + x] >= 128) { out[y * w + x] = 255; continue; }
      let hit = false;
      for (let ny = Math.max(0, y - radius); ny <= Math.min(h - 1, y + radius) && !hit; ny++) {
        const dy = ny - y;
        for (let nx = Math.max(0, x - radius); nx <= Math.min(w - 1, x + radius); nx++) {
          const dx = nx - x;
          if (dx * dx + dy * dy <= r2 && mask[ny * w + nx] >= 128) { hit = true; break; }
        }
      }
      if (hit) out[y * w + x] = 255;
    }
    return out;
  }
  function renderStickerDataUrl(imageData, mask, style = 'object', fontName = '') {
    const w = imageData.width, h = imageData.height;
    let minX = w, minY = h, maxX = 0, maxY = 0, count = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x] >= 128) {
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; count++;
    }
    if (count === 0) return null;
    const borderPx = style === 'object' ? Math.max(6, Math.round(Math.max(maxX - minX, maxY - minY) * 0.038)) : 10;
    const pad = borderPx + 14, bw = maxX - minX + 1, bh = maxY - minY + 1;
    const cw = bw + pad * 2, ch = bh + pad * 2 + (style === 'font' && fontName ? 34 : 0);
    const outCanvas = document.createElement('canvas'); outCanvas.width = cw; outCanvas.height = ch;
    const ctx = outCanvas.getContext('2d');
    if (style === 'stamp') {
      const sx = 10, sy = 10, sw = cw - 20, sh = ch - 20;
      ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 5; ctx.fillStyle = '#F6F1E5'; ctx.fillRect(sx, sy, sw, sh); ctx.restore();
      ctx.save(); ctx.globalCompositeOperation = 'destination-out';
      for (let x = sx; x <= sx + sw; x += 14) { ctx.beginPath(); ctx.arc(x, sy, 4, 0, Math.PI * 2); ctx.fill(); ctx.beginPath(); ctx.arc(x, sy + sh, 4, 0, Math.PI * 2); ctx.fill(); }
      for (let y = sy; y <= sy + sh; y += 14) { ctx.beginPath(); ctx.arc(sx, y, 4, 0, Math.PI * 2); ctx.fill(); ctx.beginPath(); ctx.arc(sx + sw, y, 4, 0, Math.PI * 2); ctx.fill(); }
      ctx.restore();
      const tmp = document.createElement('canvas'); tmp.width = w; tmp.height = h;
      const masked = new ImageData(new Uint8ClampedArray(imageData.data), w, h);
      for (let i = 0; i < w * h; i++) if (mask[i] < 128) masked.data[i * 4 + 3] = 0;
      tmp.getContext('2d').putImageData(masked, 0, 0);
      ctx.drawImage(tmp, minX, minY, bw, bh, pad, pad, bw, bh);
      return outCanvas.toDataURL('image/png');
    }
    if (style === 'font') {
      ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.48)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 5; ctx.fillStyle = '#F5EFE2';
      ctx.beginPath(); const l = 10, t = 10, r = cw - 10, b = ch - 10; ctx.moveTo(l, t);
      for (let x = l; x <= r; x += 12) ctx.lineTo(x, t + ((x * 7) % 5) - 2);
      for (let y = t; y <= b; y += 12) ctx.lineTo(r + ((y * 11) % 5) - 2, y);
      for (let x = r; x >= l; x -= 12) ctx.lineTo(x, b + ((x * 13) % 5) - 2);
      for (let y = b; y >= t; y -= 12) ctx.lineTo(l + ((y * 5) % 5) - 2, y);
      ctx.closePath(); ctx.fill(); ctx.restore();
      const srcCanvas = document.createElement('canvas'); srcCanvas.width = w; srcCanvas.height = h;
      srcCanvas.getContext('2d').putImageData(imageData, 0, 0);
      ctx.drawImage(srcCanvas, minX, minY, bw, bh, pad, pad, bw, bh);
      if (fontName) { ctx.fillStyle = '#1E293B'; ctx.font = 'italic 600 18px Georgia, serif'; ctx.textAlign = 'center'; ctx.fillText(fontName, cw / 2, ch - 20); }
      return outCanvas.toDataURL('image/png');
    }
    const subMask = new Uint8Array(cw * ch);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) subMask[(y + pad) * cw + (x + pad)] = mask[(minY + y) * w + (minX + x)];
    const dilated = dilateMask(subMask, cw, ch, borderPx);
    const borderCanvas = document.createElement('canvas'); borderCanvas.width = cw; borderCanvas.height = ch;
    const bctx = borderCanvas.getContext('2d'), bImg = bctx.createImageData(cw, ch);
    for (let i = 0; i < cw * ch; i++) if (dilated[i] >= 128) { bImg.data[i * 4] = 246; bImg.data[i * 4 + 1] = 241; bImg.data[i * 4 + 2] = 229; bImg.data[i * 4 + 3] = 255; }
    bctx.putImageData(bImg, 0, 0);
    ctx.save(); ctx.shadowColor = 'rgba(0, 0, 0, 0.5)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 4; ctx.drawImage(borderCanvas, 0, 0); ctx.restore();
    const fgCanvas = document.createElement('canvas'); fgCanvas.width = cw; fgCanvas.height = ch;
    const fctx = fgCanvas.getContext('2d'), fImg = fctx.createImageData(cw, ch);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      const si = (minY + y) * w + (minX + x);
      if (mask[si] >= 128) { const di = ((y + pad) * cw + (x + pad)) * 4; fImg.data[di] = imageData.data[si * 4]; fImg.data[di + 1] = imageData.data[si * 4 + 1]; fImg.data[di + 2] = imageData.data[si * 4 + 2]; fImg.data[di + 3] = 255; }
    }
    fctx.putImageData(fImg, 0, 0); ctx.drawImage(fgCanvas, 0, 0);
    return outCanvas.toDataURL('image/png');
  }
  function renderPrintDataUrl(sourceCanvas) {
    const pad = 16, bottomPad = 36, out = document.createElement('canvas');
    out.width = sourceCanvas.width + pad * 2; out.height = sourceCanvas.height + pad + bottomPad;
    const ctx = out.getContext('2d'); ctx.fillStyle = '#F6F1E5'; ctx.fillRect(0, 0, out.width, out.height); ctx.drawImage(sourceCanvas, pad, pad);
    return out.toDataURL('image/jpeg', 0.88);
  }
  function createShinyTestScene(kind) {
    const c = document.createElement('canvas'); c.width = 480; c.height = 480; const ctx = c.getContext('2d');
    if (kind === 'brass-key') {
      const bg = ctx.createLinearGradient(0, 0, 480, 480); bg.addColorStop(0, '#4A3628'); bg.addColorStop(1, '#322218');
      ctx.fillStyle = bg; ctx.fillRect(0, 0, 480, 480);
      ctx.save(); ctx.translate(240, 240); ctx.rotate(-0.42);
      const brass = ctx.createLinearGradient(-150, -40, 150, 40);
      brass.addColorStop(0, '#FFF5B8'); brass.addColorStop(0.28, '#E6B438'); brass.addColorStop(0.55, '#9A6C1B'); brass.addColorStop(0.8, '#F6D365'); brass.addColorStop(1, '#785012');
      ctx.strokeStyle = brass; ctx.fillStyle = brass; ctx.lineWidth = 22; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(-105, 0, 48, 0, Math.PI * 2); ctx.stroke();
      ctx.lineWidth = 20; ctx.beginPath(); ctx.moveTo(-54, 0); ctx.lineTo(132, 0); ctx.stroke();
      ctx.fillRect(72, 6, 18, 48); ctx.fillRect(102, 6, 16, 36); ctx.fillRect(88, 28, 16, 12);
      ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); ctx.arc(-125, -22, 6, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    } else if (kind === 'chrome-watch') {
      ctx.fillStyle = '#2B3038'; ctx.fillRect(0, 0, 480, 480); ctx.save(); ctx.translate(240, 250);
      ctx.strokeStyle = '#DCE4EE'; ctx.lineWidth = 10; ctx.beginPath(); ctx.arc(0, -142, 22, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#B8C4D4'; ctx.fillRect(-14, -124, 28, 20);
      const chrome = ctx.createLinearGradient(-110, -110, 110, 110);
      chrome.addColorStop(0, '#FFFFFF'); chrome.addColorStop(0.3, '#A7B4C4'); chrome.addColorStop(0.55, '#4A5568'); chrome.addColorStop(0.8, '#EDF2F7'); chrome.addColorStop(1, '#718096');
      ctx.fillStyle = chrome; ctx.beginPath(); ctx.arc(0, 0, 112, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#F7F3E9'; ctx.beginPath(); ctx.arc(0, 0, 92, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#1E293B'; ctx.lineWidth = 5; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-34, -46); ctx.stroke();
      ctx.lineWidth = 3.5; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(54, -20); ctx.stroke(); ctx.restore();
    } else if (kind === 'sea-glass') {
      ctx.fillStyle = '#C9B99B'; ctx.fillRect(0, 0, 480, 480); ctx.save(); ctx.translate(240, 240); ctx.rotate(0.25);
      const glass = ctx.createRadialGradient(-30, -35, 10, 0, 0, 125);
      glass.addColorStop(0, '#B8FFF5'); glass.addColorStop(0.35, '#2CC5B8'); glass.addColorStop(0.75, '#196E78'); glass.addColorStop(1, '#0F3F52');
      ctx.fillStyle = glass; ctx.beginPath(); ctx.moveTo(-88, -32); ctx.bezierCurveTo(-96, -98, 22, -118, 86, -54); ctx.bezierCurveTo(124, -14, 98, 92, 24, 104); ctx.bezierCurveTo(-56, 116, -82, 44, -88, -32); ctx.closePath(); ctx.fill();
      const sheen = ctx.createLinearGradient(-40, -60, 70, 50); sheen.addColorStop(0, 'rgba(167,139,250,0.55)'); sheen.addColorStop(1, 'rgba(255,255,255,0.65)');
      ctx.fillStyle = sheen; ctx.beginPath(); ctx.ellipse(-18, -26, 46, 22, -0.4, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    } else if (kind === 'wax-seal') {
      ctx.fillStyle = '#E8DEC8'; ctx.fillRect(0, 0, 480, 480); ctx.save(); ctx.translate(240, 240);
      const wax = ctx.createRadialGradient(-25, -25, 12, 0, 0, 118); wax.addColorStop(0, '#F05A5B'); wax.addColorStop(0.55, '#B31D2E'); wax.addColorStop(1, '#6E0F1B');
      ctx.fillStyle = wax; ctx.beginPath();
      for (let i = 0; i <= 36; i++) { const a = (i / 36) * Math.PI * 2, r = 104 + Math.sin(a * 5) * 8 + Math.cos(a * 3) * 5; if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r); else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
      ctx.closePath(); ctx.fill(); ctx.strokeStyle = '#7A1120'; ctx.lineWidth = 6; ctx.beginPath(); ctx.arc(0, 0, 76, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
    } else if (kind === 'bodoni-type') {
      ctx.fillStyle = '#ECE5D5'; ctx.fillRect(0, 0, 480, 480); ctx.fillStyle = '#18181B'; ctx.font = '700 108px Georgia, serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('Bodoni', 240, 225);
      ctx.fillStyle = '#B91C2E'; ctx.font = 'italic 600 32px Georgia, serif'; ctx.fillText('No. 14 · Specimen', 240, 298);
    } else {
      ctx.fillStyle = '#1E2433'; ctx.fillRect(0, 0, 480, 480); ctx.save(); ctx.translate(240, 240);
      const foil = ctx.createLinearGradient(-110, -110, 110, 110); foil.addColorStop(0, '#FFF8CC'); foil.addColorStop(0.35, '#F4C430'); foil.addColorStop(0.65, '#C48418'); foil.addColorStop(1, '#FFE78A');
      ctx.fillStyle = foil; ctx.beginPath();
      for (let i = 0; i < 10; i++) { const a = (i * Math.PI) / 5 - Math.PI / 2, r = i % 2 === 0 ? 120 : 52; if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r); else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
      ctx.closePath(); ctx.fill(); ctx.restore();
    }
    return c;
  }
  global.MagpieCutter = { fitCanvas, segmentSubject, renderStickerDataUrl, renderPrintDataUrl, createShinyTestScene };
})(window);
