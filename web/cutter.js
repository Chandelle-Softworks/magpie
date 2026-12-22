// Magpie v0.5 On-Device Interactive Cutter, Smart Additive Region Tap & Borderless Nest Renderer
// Kept behind a single MagpieCutter interface so native ML Kit / MediaPipe
// can be swapped in cleanly (Spec Section 6).
(function (global) {
  'use strict';

  const MAX_WORK_DIM = 520;
  const PREVIEW_DIM = 156;

  function fitCanvas(source, maxDim = MAX_WORK_DIM) {
    const sw = source.videoWidth || source.naturalWidth || source.width;
    const sh = source.videoHeight || source.naturalHeight || source.height;
    if (!sw || !sh) return null;
    const scale = Math.min(1, maxDim / Math.max(sw, sh));
    const w = Math.max(1, Math.round(sw * scale));
    const h = Math.max(1, Math.round(sh * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(source, 0, 0, w, h);
    return { canvas, ctx, w, h };
  }

  // Precompute OKLab arrays once per segmentation call for speed
  function buildLabBuffers(data, w, h) {
    const n = w * h;
    const Ls = new Float32Array(n);
    const As = new Float32Array(n);
    const Bs = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const p = i * 4;
      const lab = MagpieColor.rgbToOklab(data[p], data[p + 1], data[p + 2]);
      Ls[i] = lab.L;
      As[i] = lab.a;
      Bs[i] = lab.b;
    }
    return { Ls, As, Bs };
  }

  function sampleBorderLab(Ls, As, Bs, w, h) {
    const samples = [];
    const step = Math.max(2, Math.floor(Math.min(w, h) / 22));
    const push = (x, y) => {
      const idx = y * w + x;
      samples.push({ L: Ls[idx], a: As[idx], b: Bs[idx] });
    };
    const yTop = Math.min(2, h - 1), yBot = Math.max(0, h - 3);
    const xLeft = Math.min(2, w - 1), xRight = Math.max(0, w - 3);
    for (let x = 0; x < w; x += step) { push(x, yTop); push(x, yBot); }
    for (let y = 0; y < h; y += step) { push(xLeft, y); push(xRight, y); }
    return samples;
  }

  function minDistToSamples(L, a, b, samples) {
    let best = 1e9;
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      const dL = (L - s.L) * 0.92;
      const da = a - s.a;
      const db = b - s.b;
      const d2 = dL * dL + da * da + db * db;
      if (d2 < best) best = d2;
    }
    return Math.sqrt(best);
  }

  // Median OKLab in a 5x5 patch around (sx, sy) for resilient tap anchoring
  function samplePatchMedianLab(Ls, As, Bs, w, h, sx, sy, rad = 2) {
    const arrL = [], arrA = [], arrB = [];
    for (let dy = -rad; dy <= rad; dy++) {
      const y = sy + dy;
      if (y < 0 || y >= h) continue;
      for (let dx = -rad; dx <= rad; dx++) {
        const x = sx + dx;
        if (x < 0 || x >= w) continue;
        const idx = y * w + x;
        arrL.push(Ls[idx]);
        arrA.push(As[idx]);
        arrB.push(Bs[idx]);
      }
    }
    arrL.sort((x, y) => x - y);
    arrA.sort((x, y) => x - y);
    arrB.sort((x, y) => x - y);
    const mid = arrL.length >> 1;
    return { L: arrL[mid] || 0, a: arrA[mid] || 0, b: arrB[mid] || 0 };
  }

  // Fill interior holes inside the foreground mask (crucial for chrome/glass reflections & button holes!)
  function fillHoles(mask, w, h) {
    const bg = new Uint8Array(w * h);
    const queue = new Int32Array(w * h);
    let head = 0, tail = 0;

    const pushIfBg = (idx) => {
      if (mask[idx] < 128 && !bg[idx]) {
        bg[idx] = 1;
        queue[tail++] = idx;
      }
    };

    for (let x = 0; x < w; x++) {
      pushIfBg(x);
      pushIfBg((h - 1) * w + x);
    }
    for (let y = 0; y < h; y++) {
      pushIfBg(y * w);
      pushIfBg(y * w + (w - 1));
    }

    while (head < tail) {
      const cur = queue[head++];
      const cx = cur % w;
      const cy = (cur - cx) / w;
      if (cx > 0) pushIfBg(cur - 1);
      if (cx < w - 1) pushIfBg(cur + 1);
      if (cy > 0) pushIfBg(cur - w);
      if (cy < h - 1) pushIfBg(cur + w);
    }

    const out = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) out[i] = bg[i] ? 0 : 255;
    return out;
  }

  // Smooth binary mask slightly via separable box blur + threshold
  function smoothMask(mask, w, h, radius = 2) {
    const tmp = new Uint8Array(w * h);
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        let sum = 0, cnt = 0;
        const x0 = Math.max(0, x - radius), x1 = Math.min(w - 1, x + radius);
        for (let nx = x0; nx <= x1; nx++) { sum += mask[row + nx]; cnt++; }
        tmp[row + x] = sum / cnt;
      }
    }
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - radius), y1 = Math.min(h - 1, y + radius);
      for (let x = 0; x < w; x++) {
        let sum = 0, cnt = 0;
        for (let ny = y0; ny <= y1; ny++) { sum += tmp[ny * w + x]; cnt++; }
        out[y * w + x] = (sum / cnt) >= 120 ? 255 : 0;
      }
    }
    return out;
  }

  // Measure shininess of a component: specular highlight range + chroma/iridescence
  function scoreComponentShininess(comp, Ls, As, Bs) {
    const step = Math.max(1, Math.floor(comp.length / 260));
    let minL = 1, maxL = 0, specCount = 0, highChroma = 0, sampled = 0;
    for (let i = 0; i < comp.length; i += step) {
      const idx = comp[i];
      const L = Ls[idx];
      const c = Math.hypot(As[idx], Bs[idx]);
      if (L < minL) minL = L;
      if (L > maxL) maxL = L;
      if (L > 0.85) specCount++;
      if (c > 0.11) highChroma++;
      sampled++;
    }
    if (sampled === 0) return 0;
    const dynRange = maxL - minL;
    const specRatio = specCount / sampled;
    const chromaRatio = highChroma / sampled;

    let shiny = 0;
    if (dynRange > 0.36 && specRatio > 0.015) shiny += 0.65;
    if (dynRange > 0.52) shiny += 0.35;
    if (chromaRatio > 0.22) shiny += 0.45;
    if (specRatio > 0.06 && dynRange > 0.28) shiny += 0.35;
    return Math.min(1.5, shiny);
  }

  // Pick best connected component in auto mode: ANY object is eligible, shiny objects get priority
  function selectBestAutoComponent(mask, w, h, Ls, As, Bs) {
    const visited = new Uint8Array(w * h);
    const queue = new Int32Array(w * h);
    const totalPixels = w * h;
    let bestComp = null;
    let bestScore = -1;
    let bestShiny = 0;

    for (let i = 0; i < totalPixels; i++) {
      if (mask[i] < 128 || visited[i]) continue;
      let head = 0, tail = 0;
      queue[tail++] = i;
      visited[i] = 1;
      const comp = [];
      let sumX = 0, sumY = 0;
      let borderTouches = 0;

      while (head < tail) {
        const cur = queue[head++];
        comp.push(cur);
        const cx = cur % w;
        const cy = (cur - cx) / w;
        sumX += cx;
        sumY += cy;
        if (cx <= 1 || cx >= w - 2 || cy <= 1 || cy >= h - 2) borderTouches++;

        if (cx > 0) { const n = cur - 1; if (!visited[n] && mask[n] >= 128) { visited[n] = 1; queue[tail++] = n; } }
        if (cx < w - 1) { const n = cur + 1; if (!visited[n] && mask[n] >= 128) { visited[n] = 1; queue[tail++] = n; } }
        if (cy > 0) { const n = cur - w; if (!visited[n] && mask[n] >= 128) { visited[n] = 1; queue[tail++] = n; } }
        if (cy < h - 1) { const n = cur + w; if (!visited[n] && mask[n] >= 128) { visited[n] = 1; queue[tail++] = n; } }
      }

      const ratio = comp.length / totalPixels;
      if (ratio < 0.006 || ratio > 0.88) continue;

      const avgX = sumX / comp.length;
      const avgY = sumY / comp.length;
      const nx = (avgX / w - 0.5) * 2;
      const ny = (avgY / h - 0.5) * 2;
      const centerWeight = Math.max(0.22, 1.15 - Math.hypot(nx, ny) * 0.65);

      const borderPenalty = borderTouches > (w + h) * 0.32 ? 0.35 : 1.0;
      const areaScore = Math.sqrt(Math.min(ratio, 0.45));
      const shiny = scoreComponentShininess(comp, Ls, As, Bs);

      const score = areaScore * centerWeight * borderPenalty * (1 + shiny * 1.9);
      if (score > bestScore) {
        bestScore = score;
        bestComp = comp;
        bestShiny = shiny;
      }
    }

    const out = new Uint8Array(w * h);
    if (bestComp) {
      for (let i = 0; i < bestComp.length; i++) out[bestComp[i]] = 255;
    }
    return { mask: out, isShiny: bestShiny >= 0.5 };
  }

  function computeMaskStats(mask, w, h) {
    let minX = w, minY = h, maxX = -1, maxY = -1;
    let sumX = 0, sumY = 0, count = 0;
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        if (mask[row + x] >= 128) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          sumX += x;
          sumY += y;
          count++;
        }
      }
    }
    if (count === 0) return { count: 0, bbox: null, cx: 0.5, cy: 0.5 };
    return {
      count,
      bbox: { minX, minY, maxX, maxY, width: maxX - minX + 1, height: maxY - minY + 1 },
      cx: (sumX / count) / w,
      cy: (sumY / count) / h
    };
  }

  function segmentSubject(imageData, tapNormX = null, tapNormY = null) {
    const w = imageData.width;
    const h = imageData.height;
    const data = imageData.data;
    const { Ls, As, Bs } = buildLabBuffers(data, w, h);
    const borderSamples = sampleBorderLab(Ls, As, Bs, w, h);

    const dists = new Float32Array(w * h);
    let maxDist = 0;
    for (let i = 0; i < w * h; i++) {
      if (data[i * 4 + 3] < 40) { dists[i] = 0; continue; }
      const d = minDistToSamples(Ls[i], As[i], Bs[i], borderSamples);
      dists[i] = d;
      if (d > maxDist) maxDist = d;
    }

    let mask = new Uint8Array(w * h);
    let isShiny = false;

    if (tapNormX != null && tapNormY != null) {
      const seedX = Math.max(1, Math.min(w - 2, Math.round(tapNormX * w)));
      const seedY = Math.max(1, Math.min(h - 2, Math.round(tapNormY * h)));
      const seedIdx = seedY * w + seedX;
      const seedLab = samplePatchMedianLab(Ls, As, Bs, w, h, seedX, seedY, 2);
      const seedBorderDist = dists[seedIdx];
      const seedChroma = Math.hypot(seedLab.a, seedLab.b);

      const strongBorderContrast = seedBorderDist > 0.11;
      const bgThreshold = strongBorderContrast ? Math.max(0.055, Math.min(0.13, seedBorderDist * 0.42)) : 0;

      const isDarkNeutral = seedLab.L < 0.34 && seedChroma < 0.05;
      const localEdgeThresh = isDarkNeutral ? 0.068 : 0.092;
      const seedColorThresh = isDarkNeutral ? 0.145 : 0.19;
      const maxSpatialR2 = Math.pow(Math.min(w, h) * 0.56, 2);

      const visited = new Uint8Array(w * h);
      const queue = new Int32Array(w * h);
      let head = 0, tail = 0;
      visited[seedIdx] = 1;
      mask[seedIdx] = 255;
      queue[tail++] = seedIdx;

      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = seedX + dx, ny = seedY + dy;
          if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
          const nIdx = ny * w + nx;
          if (!visited[nIdx]) {
            const dSeed = Math.hypot((Ls[nIdx] - seedLab.L) * 0.92, As[nIdx] - seedLab.a, Bs[nIdx] - seedLab.b);
            if (dSeed < seedColorThresh * 1.15) {
              visited[nIdx] = 1;
              mask[nIdx] = 255;
              queue[tail++] = nIdx;
            }
          }
        }
      }

      while (head < tail) {
        const cur = queue[head++];
        const cx = cur % w;
        const cy = (cur - cx) / w;
        const cL = Ls[cur], cA = As[cur], cB = Bs[cur];

        const neighbors = [
          cx > 0 ? cur - 1 : -1,
          cx < w - 1 ? cur + 1 : -1,
          cy > 0 ? cur - w : -1,
          cy < h - 1 ? cur + w : -1
        ];

        for (let k = 0; k < 4; k++) {
          const n = neighbors[k];
          if (n < 0 || visited[n]) continue;
          const nx = n % w;
          const ny = (n - nx) / w;
          const dx = nx - seedX, dy = ny - seedY;
          if (dx * dx + dy * dy > maxSpatialR2) continue;

          const nL = Ls[n], nA = As[n], nB = Bs[n];
          const localStep = Math.hypot((cL - nL) * 0.92, cA - nA, cB - nB);
          const seedDist = Math.hypot((seedLab.L - nL) * 0.92, seedLab.a - nA, seedLab.b - nB);

          let accept = false;
          if (strongBorderContrast) {
            accept = dists[n] > bgThreshold && (localStep < localEdgeThresh * 1.35 || seedDist < seedColorThresh);
          } else {
            accept = localStep < localEdgeThresh && seedDist < seedColorThresh;
          }

          if (accept) {
            visited[n] = 1;
            mask[n] = 255;
            queue[tail++] = n;
          }
        }
      }

      mask = fillHoles(smoothMask(mask, w, h, Math.max(1, Math.round(w / 220))), w, h);

      const comp = [];
      for (let i = 0; i < mask.length; i++) if (mask[i] >= 128) comp.push(i);
      isShiny = scoreComponentShininess(comp, Ls, As, Bs) >= 0.5;
    } else {
      if (maxDist < 0.045) {
        return { ok: false, reason: 'nothing_shiny', mask, cx: 0.5, cy: 0.5, isShiny: false };
      }

      const thresh = Math.max(0.068, Math.min(0.165, maxDist * 0.30));
      for (let i = 0; i < w * h; i++) {
        mask[i] = dists[i] >= thresh ? 255 : 0;
      }
      mask = smoothMask(mask, w, h, Math.max(1, Math.round(w / 220)));
      const best = selectBestAutoComponent(mask, w, h, Ls, As, Bs);
      mask = fillHoles(best.mask, w, h);
      isShiny = best.isShiny;
    }

    const stats = computeMaskStats(mask, w, h);
    const ratio = stats.count / (w * h);

    if (ratio < 0.006 || ratio > 0.94) {
      return { ok: false, reason: 'nothing_shiny', mask, coverage: ratio, bbox: stats.bbox, cx: stats.cx, cy: stats.cy, isShiny: false };
    }

    return { ok: true, mask, coverage: ratio, bbox: stats.bbox, cx: stats.cx, cy: stats.cy, isShiny };
  }

  // Intelligent additive tap for Refine: grows a connected part (e.g., an entire picture frame, rim, or handle)
  // around the tapped point using edge-aware OKLab material similarity and unions it with existingMask.
  function smartAddRegionAt(imageData, existingMask, tapNormX, tapNormY) {
    const w = imageData.width;
    const h = imageData.height;
    const data = imageData.data;
    const { Ls, As, Bs } = buildLabBuffers(data, w, h);
    const borderSamples = sampleBorderLab(Ls, As, Bs, w, h);

    const dists = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      if (data[i * 4 + 3] < 40) { dists[i] = 0; continue; }
      dists[i] = minDistToSamples(Ls[i], As[i], Bs[i], borderSamples);
    }

    const seedX = Math.max(1, Math.min(w - 2, Math.round(tapNormX * w)));
    const seedY = Math.max(1, Math.min(h - 2, Math.round(tapNormY * h)));
    const seedIdx = seedY * w + seedX;
    const seedLab = samplePatchMedianLab(Ls, As, Bs, w, h, seedX, seedY, 2);
    const seedBorderDist = dists[seedIdx];
    const seedChroma = Math.hypot(seedLab.a, seedLab.b);
    const isDarkNeutral = seedLab.L < 0.34 && seedChroma < 0.055;

    const runGrow = (tightness) => {
      const localThresh = (isDarkNeutral ? 0.088 : 0.115) * tightness;
      const materialThresh = (isDarkNeutral ? 0.20 : 0.26) * tightness;
      const strongBg = seedBorderDist > 0.085;
      const bgGuard = strongBg ? Math.max(0.042, Math.min(0.11, seedBorderDist * 0.38)) : 0;

      const visited = new Uint8Array(w * h);
      const grown = new Uint8Array(w * h);
      const queue = new Int32Array(w * h);
      let head = 0, tail = 0, count = 0;

      visited[seedIdx] = 1;
      grown[seedIdx] = 255;
      queue[tail++] = seedIdx;
      count++;

      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = seedX + dx, ny = seedY + dy;
          if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
          const nIdx = ny * w + nx;
          if (!visited[nIdx]) {
            const dSeed = Math.hypot((Ls[nIdx] - seedLab.L) * 0.72, As[nIdx] - seedLab.a, Bs[nIdx] - seedLab.b);
            if (dSeed < materialThresh * 0.9) {
              visited[nIdx] = 1;
              grown[nIdx] = 255;
              queue[tail++] = nIdx;
              count++;
            }
          }
        }
      }

      while (head < tail) {
        const cur = queue[head++];
        const cx = cur % w;
        const cy = (cur - cx) / w;
        const cL = Ls[cur], cA = As[cur], cB = Bs[cur];

        const neighbors = [
          cx > 0 ? cur - 1 : -1,
          cx < w - 1 ? cur + 1 : -1,
          cy > 0 ? cur - w : -1,
          cy < h - 1 ? cur + w : -1
        ];

        for (let k = 0; k < 4; k++) {
          const n = neighbors[k];
          if (n < 0 || visited[n]) continue;
          const nL = Ls[n], nA = As[n], nB = Bs[n];
          // Weight lightness slightly lower than chroma so lit & shadowed sides of a frame stay connected
          const localStep = Math.hypot((cL - nL) * 0.76, cA - nA, cB - nB);
          const seedDist = Math.hypot((seedLab.L - nL) * 0.66, seedLab.a - nA, seedLab.b - nB);

          let accept = false;
          if (strongBg) {
            accept = dists[n] > bgGuard && localStep < localThresh && seedDist < materialThresh;
          } else {
            accept = localStep < localThresh * 0.9 && seedDist < materialThresh * 0.85;
          }

          if (accept) {
            visited[n] = 1;
            grown[n] = 255;
            queue[tail++] = n;
            count++;
          }
        }
      }
      return { grown, count };
    };

    let res = runGrow(1.0);
    // If a single tap spilled into >75% of the whole frame, retry with tighter edge sensitivity
    if (res.count / (w * h) > 0.75) {
      res = runGrow(0.62);
    }
    if (res.count < 24) {
      res = runGrow(1.35);
    }

    const merged = new Uint8Array(w * h);
    let added = 0;
    for (let i = 0; i < w * h; i++) {
      const had = existingMask && existingMask[i] >= 128;
      const got = res.grown[i] >= 128;
      if (had || got) {
        merged[i] = 255;
        if (!had && got) added++;
      }
    }

    const cleaned = fillHoles(smoothMask(merged, w, h, Math.max(1, Math.round(w / 260))), w, h);
    return { ok: added > 10 || res.count > 20, mask: cleaned, added };
  }

  function segmentPreview(source, tapNormX = null, tapNormY = null) {
    const fitted = fitCanvas(source, PREVIEW_DIM);
    if (!fitted) return { ok: false, mask: null, w: 0, h: 0, cx: 0.5, cy: 0.5, isShiny: false };
    const imgData = fitted.ctx.getImageData(0, 0, fitted.w, fitted.h);
    const res = segmentSubject(imgData, tapNormX, tapNormY);
    return { ...res, w: fitted.w, h: fitted.h };
  }

  function drawMaskContourOverlay(ctx, mask, mw, mh, destW, destH, options = {}) {
    const {
      dimAlpha = 0.34,
      outlineColor = [244, 196, 48],
      outlineAlpha = 245,
      thickness = 2,
      clearFirst = true
    } = options;

    if (clearFirst) ctx.clearRect(0, 0, destW, destH);
    if (!mask || !mw || !mh) return;

    const tmp = document.createElement('canvas');
    tmp.width = mw;
    tmp.height = mh;
    const tctx = tmp.getContext('2d');
    const img = tctx.createImageData(mw, mh);
    const d = img.data;
    const dimA = Math.round(dimAlpha * 255);
    const [or, og, ob] = outlineColor;

    for (let y = 0; y < mh; y++) {
      const row = y * mw;
      for (let x = 0; x < mw; x++) {
        const idx = row + x;
        const p = idx * 4;
        if (mask[idx] >= 128) {
          d[p + 3] = 0;
          continue;
        }
        let nearMask = false;
        const y0 = Math.max(0, y - thickness), y1 = Math.min(mh - 1, y + thickness);
        const x0 = Math.max(0, x - thickness), x1 = Math.min(mw - 1, x + thickness);
        for (let ny = y0; ny <= y1 && !nearMask; ny++) {
          const nrow = ny * mw;
          for (let nx = x0; nx <= x1; nx++) {
            if (mask[nrow + nx] >= 128) { nearMask = true; break; }
          }
        }
        if (nearMask) {
          d[p] = or; d[p + 1] = og; d[p + 2] = ob; d[p + 3] = outlineAlpha;
        } else if (dimA > 0) {
          d[p] = 6; d[p + 1] = 10; d[p + 2] = 20; d[p + 3] = dimA;
        }
      }
    }

    tctx.putImageData(img, 0, 0);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(tmp, 0, 0, destW, destH);
    ctx.restore();
  }

  function dilateMask(mask, w, h, radius) {
    const out = new Uint8Array(w * h);
    const r2 = radius * radius;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (mask[y * w + x] >= 128) {
          out[y * w + x] = 255;
          continue;
        }
        let hit = false;
        const y0 = Math.max(0, y - radius), y1 = Math.min(h - 1, y + radius);
        const x0 = Math.max(0, x - radius), x1 = Math.min(w - 1, x + radius);
        for (let ny = y0; ny <= y1 && !hit; ny++) {
          const dy = ny - y;
          for (let nx = x0; nx <= x1; nx++) {
            const dx = nx - x;
            if (dx * dx + dy * dy <= r2 && mask[ny * w + nx] >= 128) {
              hit = true;
              break;
            }
          }
        }
        if (hit) out[y * w + x] = 255;
      }
    }
    return out;
  }

  function renderStickerDataUrl(imageData, mask, style = 'object', fontName = '') {
    const w = imageData.width;
    const h = imageData.height;

    let minX = w, minY = h, maxX = 0, maxY = 0;
    let count = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (mask[y * w + x] >= 128) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          count++;
        }
      }
    }
    if (count === 0) return null;

    const pad = style === 'object' ? 16 : 24;
    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;

    const cw = bw + pad * 2;
    const ch = bh + pad * 2 + (style === 'font' && fontName ? 34 : 0);

    const outCanvas = document.createElement('canvas');
    outCanvas.width = cw;
    outCanvas.height = ch;
    const ctx = outCanvas.getContext('2d');

    if (style === 'stamp') {
      const sx = 10, sy = 10, sw = cw - 20, sh = ch - 20;
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 12;
      ctx.shadowOffsetY = 5;
      ctx.fillStyle = '#F6F1E5';
      ctx.fillRect(sx, sy, sw, sh);
      ctx.restore();

      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      const step = 14;
      for (let x = sx; x <= sx + sw; x += step) {
        ctx.beginPath(); ctx.arc(x, sy, 4, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(x, sy + sh, 4, 0, Math.PI * 2); ctx.fill();
      }
      for (let y = sy; y <= sy + sh; y += step) {
        ctx.beginPath(); ctx.arc(sx, y, 4, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(sx + sw, y, 4, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();

      const tmp = document.createElement('canvas');
      tmp.width = w; tmp.height = h;
      const tctx = tmp.getContext('2d');
      const masked = new ImageData(new Uint8ClampedArray(imageData.data), w, h);
      for (let i = 0; i < w * h; i++) {
        if (mask[i] < 128) masked.data[i * 4 + 3] = 0;
      }
      tctx.putImageData(masked, 0, 0);
      ctx.drawImage(tmp, minX, minY, bw, bh, pad, pad, bw, bh);
      return outCanvas.toDataURL('image/png');
    }

    if (style === 'font') {
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.48)';
      ctx.shadowBlur = 14;
      ctx.shadowOffsetY = 5;
      ctx.fillStyle = '#F5EFE2';
      ctx.beginPath();
      const l = 10, t = 10, r = cw - 10, b = ch - 10;
      ctx.moveTo(l, t);
      for (let x = l; x <= r; x += 12) ctx.lineTo(x, t + ((x * 7) % 5) - 2);
      for (let y = t; y <= b; y += 12) ctx.lineTo(r + ((y * 11) % 5) - 2, y);
      for (let x = r; x >= l; x -= 12) ctx.lineTo(x, b + ((x * 13) % 5) - 2);
      for (let y = b; y >= t; y -= 12) ctx.lineTo(l + ((y * 5) % 5) - 2, y);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      const srcCanvas = document.createElement('canvas');
      srcCanvas.width = w; srcCanvas.height = h;
      srcCanvas.getContext('2d').putImageData(imageData, 0, 0);
      ctx.drawImage(srcCanvas, minX, minY, bw, bh, pad, pad, bw, bh);

      if (fontName) {
        ctx.fillStyle = '#1E293B';
        ctx.font = 'italic 600 18px Georgia, serif';
        ctx.textAlign = 'center';
        ctx.fillText(fontName, cw / 2, ch - 20);
      }
      return outCanvas.toDataURL('image/png');
    }

    // Borderless true-color cutout with a natural soft drop shadow so objects sit directly in the nest
    const fgCanvas = document.createElement('canvas');
    fgCanvas.width = cw; fgCanvas.height = ch;
    const fctx = fgCanvas.getContext('2d');
    const fImg = fctx.createImageData(cw, ch);
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        const si = (minY + y) * w + (minX + x);
        if (mask[si] >= 128) {
          const di = ((y + pad) * cw + (x + pad)) * 4;
          fImg.data[di] = imageData.data[si * 4];
          fImg.data[di + 1] = imageData.data[si * 4 + 1];
          fImg.data[di + 2] = imageData.data[si * 4 + 2];
          fImg.data[di + 3] = 255;
        }
      }
    }
    fctx.putImageData(fImg, 0, 0);

    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.54)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 5;
    ctx.drawImage(fgCanvas, 0, 0);
    ctx.restore();

    return outCanvas.toDataURL('image/png');
  }

  function renderPrintDataUrl(sourceCanvas) {
    const pad = 16;
    const bottomPad = 36;
    const out = document.createElement('canvas');
    out.width = sourceCanvas.width + pad * 2;
    out.height = sourceCanvas.height + pad + bottomPad;
    const ctx = out.getContext('2d');
    ctx.fillStyle = '#F6F1E5';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(sourceCanvas, pad, pad);
    return out.toDataURL('image/jpeg', 0.88);
  }

  function createShinyTestScene(kind) {
    const c = document.createElement('canvas');
    c.width = 480;
    c.height = 480;
    const ctx = c.getContext('2d');

    if (kind === 'brass-key') {
      const bg = ctx.createLinearGradient(0, 0, 480, 480);
      bg.addColorStop(0, '#4A3628');
      bg.addColorStop(1, '#322218');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, 480, 480);
      for (let y = 0; y < 480; y += 9) {
        ctx.fillStyle = 'rgba(0,0,0,0.06)';
        ctx.fillRect(0, y, 480, 2);
      }
      ctx.save();
      ctx.translate(240, 240);
      ctx.rotate(-0.42);
      const brass = ctx.createLinearGradient(-150, -40, 150, 40);
      brass.addColorStop(0, '#FFF5B8');
      brass.addColorStop(0.28, '#E6B438');
      brass.addColorStop(0.55, '#9A6C1B');
      brass.addColorStop(0.8, '#F6D365');
      brass.addColorStop(1, '#785012');
      ctx.strokeStyle = brass;
      ctx.fillStyle = brass;
      ctx.lineWidth = 22;
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(-105, 0, 48, 0, Math.PI * 2); ctx.stroke();
      ctx.lineWidth = 10;
      ctx.beginPath(); ctx.arc(-105, -24, 14, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.arc(-105, 24, 14, 0, Math.PI * 2); ctx.stroke();
      ctx.lineWidth = 20;
      ctx.beginPath(); ctx.moveTo(-54, 0); ctx.lineTo(132, 0); ctx.stroke();
      ctx.lineWidth = 8;
      ctx.beginPath(); ctx.moveTo(-36, -18); ctx.lineTo(-36, 18); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-24, -15); ctx.lineTo(-24, 15); ctx.stroke();
      ctx.fillRect(72, 6, 18, 48);
      ctx.fillRect(102, 6, 16, 36);
      ctx.fillRect(88, 28, 16, 12);
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath(); ctx.arc(-125, -22, 6, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    } else if (kind === 'chrome-watch') {
      ctx.fillStyle = '#2B3038';
      ctx.fillRect(0, 0, 480, 480);
      ctx.save();
      ctx.translate(240, 250);
      ctx.strokeStyle = '#DCE4EE';
      ctx.lineWidth = 10;
      ctx.beginPath(); ctx.arc(0, -142, 22, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#B8C4D4';
      ctx.fillRect(-14, -124, 28, 20);
      const chrome = ctx.createLinearGradient(-110, -110, 110, 110);
      chrome.addColorStop(0, '#FFFFFF');
      chrome.addColorStop(0.3, '#A7B4C4');
      chrome.addColorStop(0.55, '#4A5568');
      chrome.addColorStop(0.8, '#EDF2F7');
      chrome.addColorStop(1, '#718096');
      ctx.fillStyle = chrome;
      ctx.beginPath(); ctx.arc(0, 0, 112, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#F7F3E9';
      ctx.beginPath(); ctx.arc(0, 0, 92, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#1E293B';
      for (let i = 0; i < 12; i++) {
        const a = (i * Math.PI) / 6;
        ctx.lineWidth = i % 3 === 0 ? 4 : 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * 74, Math.sin(a) * 74);
        ctx.lineTo(Math.cos(a) * 86, Math.sin(a) * 86);
        ctx.stroke();
      }
      ctx.lineWidth = 5; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-34, -46); ctx.stroke();
      ctx.lineWidth = 3.5;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(54, -20); ctx.stroke();
      ctx.fillStyle = '#D98A1E';
      ctx.beginPath(); ctx.arc(0, 0, 6, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    } else if (kind === 'black-button') {
      ctx.fillStyle = '#8F8A80';
      ctx.fillRect(0, 0, 480, 480);
      for (let y = 0; y < 480; y += 6) {
        ctx.fillStyle = 'rgba(0,0,0,0.035)';
        ctx.fillRect(0, y, 480, 2);
      }
      for (let x = 0; x < 480; x += 6) {
        ctx.fillStyle = 'rgba(255,255,255,0.03)';
        ctx.fillRect(x, 0, 2, 480);
      }

      ctx.save();
      ctx.translate(168, 250);
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.beginPath(); ctx.arc(5, 8, 86, 0, Math.PI * 2); ctx.fill();
      const btnGrad = ctx.createRadialGradient(-24, -28, 12, 0, 0, 88);
      btnGrad.addColorStop(0, '#32353B');
      btnGrad.addColorStop(0.55, '#191B1F');
      btnGrad.addColorStop(1, '#0C0D10');
      ctx.fillStyle = btnGrad;
      ctx.beginPath(); ctx.arc(0, 0, 84, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#3C4048';
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(0, 0, 68, 0, Math.PI * 2); ctx.stroke();
      const holes = [[-18, -18], [18, -18], [-18, 18], [18, 18]];
      ctx.fillStyle = '#060708';
      holes.forEach(([hx, hy]) => { ctx.beginPath(); ctx.arc(hx, hy, 8, 0, Math.PI * 2); ctx.fill(); });
      ctx.strokeStyle = '#4B5059';
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(-18, -18); ctx.lineTo(18, 18); ctx.moveTo(18, -18); ctx.lineTo(-18, 18); ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.translate(342, 224);
      const coin = ctx.createLinearGradient(-56, -56, 56, 56);
      coin.addColorStop(0, '#FFF8C4');
      coin.addColorStop(0.35, '#F4C430');
      coin.addColorStop(0.68, '#A97114');
      coin.addColorStop(1, '#FFE680');
      ctx.fillStyle = coin;
      ctx.beginPath(); ctx.arc(0, 0, 56, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#FFF9D6';
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(0, 0, 44, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath(); ctx.arc(-20, -22, 6, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    } else if (kind === 'sea-glass') {
      ctx.fillStyle = '#C9B99B';
      ctx.fillRect(0, 0, 480, 480);
      ctx.save();
      ctx.translate(240, 240);
      ctx.rotate(0.25);
      const glass = ctx.createRadialGradient(-30, -35, 10, 0, 0, 125);
      glass.addColorStop(0, '#B8FFF5');
      glass.addColorStop(0.35, '#2CC5B8');
      glass.addColorStop(0.75, '#196E78');
      glass.addColorStop(1, '#0F3F52');
      ctx.fillStyle = glass;
      ctx.beginPath();
      ctx.moveTo(-88, -32);
      ctx.bezierCurveTo(-96, -98, 22, -118, 86, -54);
      ctx.bezierCurveTo(124, -14, 98, 92, 24, 104);
      ctx.bezierCurveTo(-56, 116, -82, 44, -88, -32);
      ctx.closePath();
      ctx.fill();
      const sheen = ctx.createLinearGradient(-40, -60, 70, 50);
      sheen.addColorStop(0, 'rgba(167, 139, 250, 0.55)');
      sheen.addColorStop(0.5, 'rgba(56, 189, 248, 0.25)');
      sheen.addColorStop(1, 'rgba(255, 255, 255, 0.65)');
      ctx.fillStyle = sheen;
      ctx.beginPath(); ctx.ellipse(-18, -26, 46, 22, -0.4, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    } else if (kind === 'wax-seal') {
      ctx.fillStyle = '#E8DEC8';
      ctx.fillRect(0, 0, 480, 480);
      ctx.save();
      ctx.translate(240, 240);
      const wax = ctx.createRadialGradient(-25, -25, 12, 0, 0, 118);
      wax.addColorStop(0, '#F05A5B');
      wax.addColorStop(0.55, '#B31D2E');
      wax.addColorStop(1, '#6E0F1B');
      ctx.fillStyle = wax;
      ctx.beginPath();
      for (let i = 0; i <= 36; i++) {
        const a = (i / 36) * Math.PI * 2;
        const r = 104 + Math.sin(a * 5) * 8 + Math.cos(a * 3) * 5;
        const x = Math.cos(a) * r, y = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#7A1120';
      ctx.lineWidth = 6;
      ctx.beginPath(); ctx.arc(0, 0, 76, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#E6464D';
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        const r = i % 2 === 0 ? 44 : 16;
        if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    } else if (kind === 'bodoni-type') {
      ctx.fillStyle = '#ECE5D5';
      ctx.fillRect(0, 0, 480, 480);
      ctx.fillStyle = '#18181B';
      ctx.font = '700 108px Georgia, "Times New Roman", serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Bodoni', 240, 225);
      ctx.fillStyle = '#B91C2E';
      ctx.font = 'italic 600 32px Georgia, serif';
      ctx.fillText('No. 14 · Specimen', 240, 298);
    } else {
      ctx.fillStyle = '#1E2433';
      ctx.fillRect(0, 0, 480, 480);
      ctx.save();
      ctx.translate(240, 240);
      const foil = ctx.createLinearGradient(-110, -110, 110, 110);
      foil.addColorStop(0, '#FFF8CC');
      foil.addColorStop(0.35, '#F4C430');
      foil.addColorStop(0.65, '#C48418');
      foil.addColorStop(1, '#FFE78A');
      ctx.fillStyle = foil;
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const a = (i * Math.PI) / 5 - Math.PI / 2;
        const r = i % 2 === 0 ? 120 : 52;
        if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    return c;
  }

  global.MagpieCutter = {
    fitCanvas,
    segmentSubject,
    smartAddRegionAt,
    segmentPreview,
    drawMaskContourOverlay,
    renderStickerDataUrl,
    renderPrintDataUrl,
    createShinyTestScene
  };
})(window);
