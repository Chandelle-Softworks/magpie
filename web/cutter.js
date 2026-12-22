// Magpie On-Device Interactive Cutter: brightness-led shine scoring, tap and drag region select & Borderless Nest Renderer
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

  const labCache = new WeakMap();

  // Precompute OKLab arrays plus a brightness channel
  function buildLabBuffers(data, w, h) {
    const n = w * h;
    const Ls = new Float32Array(n);
    const As = new Float32Array(n);
    const Bs = new Float32Array(n);
    const Vs = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const p = i * 4;
      const r = data[p], g = data[p + 1], b = data[p + 2];
      const lab = MagpieColor.rgbToOklab(r, g, b);
      Ls[i] = lab.L;
      As[i] = lab.a;
      Bs[i] = lab.b;
      // Brightness, not whiteness: the strongest channel counts for more than lightness,
      // so a gold or copper glint reads as bright as a white one.
      Vs[i] = 0.65 * (Math.max(r, g, b) / 255) + 0.35 * lab.L;
    }
    return { Ls, As, Bs, Vs };
  }

  // One set of buffers per image, shared by every tap and drag on it
  function labBuffersFor(imageData) {
    let bufs = labCache.get(imageData);
    if (!bufs) {
      bufs = buildLabBuffers(imageData.data, imageData.width, imageData.height);
      labCache.set(imageData, bufs);
    }
    return bufs;
  }

  // Distance of every pixel from the colours around the frame edge (the assumed background)
  function borderDistsFor(imageData, bufs) {
    if (bufs.dists) return bufs.dists;
    const w = imageData.width, h = imageData.height, data = imageData.data;
    const { Ls, As, Bs } = bufs;
    const borderSamples = sampleBorderLab(Ls, As, Bs, w, h);
    const dists = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      if (data[i * 4 + 3] < 40) continue;
      dists[i] = minDistToSamples(Ls[i], As[i], Bs[i], borderSamples);
    }
    bufs.dists = dists;
    return dists;
  }

  // Quantile of a float buffer from an even sample, so one stray pixel cannot move it
  function quantileOf(values, q, maxSamples = 4096) {
    const step = Math.max(1, Math.floor(values.length / maxSamples));
    const picked = new Float32Array(Math.ceil(values.length / step));
    let k = 0;
    for (let i = 0; i < values.length; i += step) picked[k++] = values[i];
    const sorted = picked.subarray(0, k).sort();
    return k ? sorted[Math.min(k - 1, Math.round(q * (k - 1)))] : 0;
  }

  function ramp(x, lo, hi) {
    const t = (x - lo) / (hi - lo);
    return t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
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

  // Two local views of brightness inside a mask:
  //   peaks  how far each pixel sits above the average of the masked pixels around it
  //   soft   brightness averaged over a few pixels, so fine dark detail (print, hairlines, noise)
  //          melts into its background while broad tone (a shadowed side, a dark reflection) stays
  // floor lifts darker pixels before the peaks average, so a pale patch beside a dark hole
  // does not pass for a highlight.
  function localBrightness(Vs, mask, w, h, floor = 0) {
    const r = Math.max(2, Math.round(Math.min(w, h) / 14));
    const rSoft = Math.max(1, Math.round(Math.min(w, h) / 40));
    const W = w + 1;
    const sumV = new Float64Array(W * (h + 1));
    const sumF = new Float64Array(W * (h + 1));
    const sumM = new Int32Array(W * (h + 1));
    for (let y = 0; y < h; y++) {
      let rowV = 0, rowF = 0, rowM = 0;
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (mask[i] >= 128) { rowV += Vs[i]; rowF += Vs[i] > floor ? Vs[i] : floor; rowM++; }
        const o = (y + 1) * W + (x + 1);
        sumV[o] = sumV[o - W] + rowV;
        sumF[o] = sumF[o - W] + rowF;
        sumM[o] = sumM[o - W] + rowM;
      }
    }
    const meanAround = (sums, x, y, rad) => {
      const x0 = Math.max(0, x - rad), x1 = Math.min(w, x + rad + 1);
      const y0 = Math.max(0, y - rad), y1 = Math.min(h, y + rad + 1);
      const cnt = sumM[y1 * W + x1] - sumM[y0 * W + x1] - sumM[y1 * W + x0] + sumM[y0 * W + x0];
      const tot = sums[y1 * W + x1] - sums[y0 * W + x1] - sums[y1 * W + x0] + sums[y0 * W + x0];
      return tot / Math.max(1, cnt);
    };
    const peaks = new Float32Array(w * h);
    const soft = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (mask[i] < 128) continue;
        peaks[i] = Vs[i] - meanAround(sumF, x, y, r);
        soft[i] = meanAround(sumV, x, y, rSoft);
      }
    }
    return { peaks, soft };
  }

  // Measure shininess of a component, from 0 (matte) to 1.5.
  // Shiny means highlights that stand well clear of the object's own body and of the scene around it,
  // in any colour. Being pale earns nothing: a flat white card has no highlights, however light it is,
  // and print on it is not a "dark body" either (the body is read from softened brightness).
  // Brightness is read against the scene's own white point (scene.ref), so the same object scores the
  // same when the camera's exposure drifts. Everything comes from percentiles and smooth ramps, so the
  // score moves gently from frame to frame.
  function scoreComponentShininess(comp, bufs, local, scene) {
    const { Vs, As, Bs } = bufs;
    const { peaks, soft } = local;
    const n = comp.length;
    if (!n) return 0;
    const ref = scene.ref;
    const step = Math.max(1, Math.floor(n / 720));
    const vals = new Float32Array(Math.ceil(n / step));
    const softVals = new Float32Array(vals.length);
    let k = 0, vivid = 0;
    for (let i = 0; i < n; i += step) {
      const idx = comp[i];
      const v = Vs[idx];
      softVals[k] = soft[idx];
      vals[k++] = v;
      if (v > 0.3 * ref && Math.hypot(As[idx], Bs[idx]) > 0.1 * ref) vivid++;
    }
    const sorted = vals.subarray(0, k).sort();
    const softSorted = softVals.subarray(0, k).sort();
    const at = (list, q) => list[Math.min(k - 1, Math.round(q * (k - 1)))] / ref;
    const low = at(sorted, 0.05), high = at(sorted, 0.98);
    const body = Math.min(high, at(softSorted, 0.1));
    const lift = high - body;

    // A glint is a pixel well above the body AND above its own surroundings: a highlight,
    // not the lit side of a matte object and not a pale gap beside something dark.
    // A bright body leaves little room above it, so the step it must clear shrinks with that room.
    const room = Math.max(0, 1 - body);
    const glintFloor = (body + Math.max(lift * 0.6, Math.min(0.15, room * 0.6))) * ref;
    const peakFloor = 0.1 * ref;
    let glints = 0;
    for (let i = 0; i < n; i += step) {
      const idx = comp[i];
      if (peaks[idx] > peakFloor && Vs[idx] >= glintFloor) glints++;
    }
    const glintShare = glints / k;

    const liftT = ramp(lift, 0.07, 0.32);
    // Highlights are small. When a third of the object "glints", it is a pattern, not a shine.
    const glintT = ramp(glintShare, 0.004, 0.05) * (1 - ramp(glintShare, 0.2, 0.4));
    const rangeT = ramp(high - low, 0.38, 0.66);
    const sceneT = ramp(high - scene.mid / ref, 0.06, 0.34);
    const vividT = ramp(vivid / k, 0.14, 0.5);

    // Tone alone (a shaded side, a dark hole) stays under the shiny mark: it takes glints or lit colour
    const highlight = liftT * (0.45 + 0.55 * glintT);
    const shine = (0.7 * highlight + 0.2 * rangeT * liftT * (0.4 + 0.6 * glintT)) * (0.5 + 0.5 * sceneT)
      + 0.2 * glintT * sceneT
      + 0.6 * vividT * (0.35 + 0.65 * sceneT) * (0.5 + 0.5 * liftT);
    return Math.min(1.5, shine);
  }

  // Pick best connected component in auto mode: ANY object is eligible, shiny objects get priority.
  // prefer = { x, y, hold } (normalised) is the target already locked on. Its component gets a head
  // start so two close scores cannot trade places every frame; hold keeps it whatever the scores say.
  function selectBestAutoComponent(mask, w, h, bufs, scene, prefer) {
    const visited = new Uint8Array(w * h);
    const queue = new Int32Array(w * h);
    const totalPixels = w * h;
    const local = localBrightness(bufs.Vs, mask, w, h);
    let best = null;
    let bestNear = null;

    let preferIdx = -1;
    if (prefer) {
      const px = Math.max(0, Math.min(w - 1, Math.round(prefer.x * w)));
      const py = Math.max(0, Math.min(h - 1, Math.round(prefer.y * h)));
      preferIdx = py * w + px;
    }

    for (let i = 0; i < totalPixels; i++) {
      if (mask[i] < 128 || visited[i]) continue;
      let head = 0, tail = 0;
      queue[tail++] = i;
      visited[i] = 1;
      const comp = [];
      let sumX = 0, sumY = 0;
      let borderTouches = 0;
      let holdsPrefer = false;

      while (head < tail) {
        const cur = queue[head++];
        comp.push(cur);
        if (cur === preferIdx) holdsPrefer = true;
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

      const borderPenalty = 1 - 0.65 * ramp(borderTouches / (w + h), 0.22, 0.42);
      const areaScore = Math.sqrt(Math.min(ratio, 0.45));
      const shiny = scoreComponentShininess(comp, bufs, local, scene);

      const near = Boolean(prefer) && (holdsPrefer || Math.hypot(avgX / w - prefer.x, avgY / h - prefer.y) < 0.12);
      const score = areaScore * centerWeight * borderPenalty * (1 + shiny * 3.2) * (near ? 1.45 : 1);
      const entry = { comp, score, shiny };
      if (!best || score > best.score) best = entry;
      if (near && (!bestNear || score > bestNear.score)) bestNear = entry;
    }

    const chosen = (prefer && prefer.hold && bestNear) ? bestNear : best;
    const out = new Uint8Array(w * h);
    if (chosen) {
      for (let i = 0; i < chosen.comp.length; i++) out[chosen.comp[i]] = 255;
    }
    const shine = chosen ? chosen.shiny : 0;
    return { mask: out, shine, isShiny: shine >= 0.5 };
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

  // opts.prefer = { x, y, hold }: in auto mode, the target the caller is already locked on
  function segmentSubject(imageData, tapNormX = null, tapNormY = null, opts = null) {
    const w = imageData.width;
    const h = imageData.height;
    const bufs = labBuffersFor(imageData);
    const { Ls, As, Bs, Vs } = bufs;
    const dists = borderDistsFor(imageData, bufs);
    // The scene's middle brightness, and its white point (floored, so a dark scene is not stretched)
    const scene = { mid: quantileOf(Vs, 0.5), ref: Math.max(0.55, Math.min(1, quantileOf(Vs, 0.99))) };
    // A high percentile instead of the single farthest pixel, which changes with every frame of noise
    const maxDist = quantileOf(dists, 0.995);

    let mask = new Uint8Array(w * h);
    let shine = 0;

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
      // The filled mask can take in a dark hole (a mug's handle gap): lift it to the object's own
      // lower tone before looking for highlights around it
      const tones = new Float32Array(comp.length);
      for (let i = 0; i < comp.length; i++) tones[i] = Vs[comp[i]];
      shine = scoreComponentShininess(comp, bufs, localBrightness(Vs, mask, w, h, quantileOf(tones, 0.25)), scene);
    } else {
      if (maxDist < 0.045) {
        return { ok: false, reason: 'nothing_shiny', mask, cx: 0.5, cy: 0.5, isShiny: false, shine: 0 };
      }

      const thresh = Math.max(0.068, Math.min(0.165, maxDist * 0.31));
      for (let i = 0; i < w * h; i++) {
        mask[i] = dists[i] >= thresh ? 255 : 0;
      }
      mask = smoothMask(mask, w, h, Math.max(1, Math.round(w / 220)));
      const best = selectBestAutoComponent(mask, w, h, bufs, scene, opts && opts.prefer);
      mask = fillHoles(best.mask, w, h);
      shine = best.shine;
    }

    const stats = computeMaskStats(mask, w, h);
    const ratio = stats.count / (w * h);

    if (ratio < 0.006 || ratio > 0.94) {
      return { ok: false, reason: 'nothing_shiny', mask, coverage: ratio, bbox: stats.bbox, cx: stats.cx, cy: stats.cy, isShiny: false, shine: 0 };
    }

    return { ok: true, mask, coverage: ratio, bbox: stats.bbox, cx: stats.cx, cy: stats.cy, isShiny: shine >= 0.5, shine };
  }

  // Fill only the small holes in a mask: specks the growth skipped, not a ring's whole middle
  function fillSmallHoles(mask, w, h, maxArea) {
    const seen = new Uint8Array(w * h);
    const queue = new Int32Array(w * h);
    const out = new Uint8Array(mask);
    for (let i = 0; i < w * h; i++) {
      if (mask[i] >= 128 || seen[i]) continue;
      let head = 0, tail = 0, open = false;
      queue[tail++] = i;
      seen[i] = 1;
      while (head < tail) {
        const cur = queue[head++];
        const cx = cur % w;
        const cy = (cur - cx) / w;
        if (cx === 0 || cy === 0 || cx === w - 1 || cy === h - 1) open = true;
        if (cx > 0) { const n = cur - 1; if (!seen[n] && mask[n] < 128) { seen[n] = 1; queue[tail++] = n; } }
        if (cx < w - 1) { const n = cur + 1; if (!seen[n] && mask[n] < 128) { seen[n] = 1; queue[tail++] = n; } }
        if (cy > 0) { const n = cur - w; if (!seen[n] && mask[n] < 128) { seen[n] = 1; queue[tail++] = n; } }
        if (cy < h - 1) { const n = cur + w; if (!seen[n] && mask[n] < 128) { seen[n] = 1; queue[tail++] = n; } }
      }
      if (!open && tail <= maxArea) {
        for (let k = 0; k < tail; k++) out[queue[k]] = 255;
      }
    }
    return out;
  }

  // Grow a whole connected part (e.g. an entire picture frame, rim, or handle) around a seed
  // using edge-aware OKLab material similarity.
  function growWholePart(bufs, dists, w, h, seedX, seedY) {
    const { Ls, As, Bs } = bufs;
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
    return res;
  }

  // How strongly the colour changes across each pixel, measured over a five-pixel span so that a
  // soft or anti-aliased edge counts as much as a hard one while gentle shading counts for little.
  function edgeStrengthFor(imageData, bufs) {
    if (bufs.edges) return bufs.edges;
    const w = imageData.width, h = imageData.height;
    const { Ls, As, Bs } = bufs;
    const edges = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const up = Math.max(0, y - 2) * w, down = Math.min(h - 1, y + 2) * w;
      for (let x = 0; x < w; x++) {
        const l = y * w + Math.max(0, x - 2), r = y * w + Math.min(w - 1, x + 2);
        const u = up + x, d = down + x;
        const gx = Math.hypot((Ls[l] - Ls[r]) * 0.8, As[l] - As[r], Bs[l] - Bs[r]);
        const gy = Math.hypot((Ls[u] - Ls[d]) * 0.8, As[u] - As[d], Bs[u] - Bs[d]);
        edges[y * w + x] = gx > gy ? gx : gy;
      }
    }
    bufs.edges = edges;
    return edges;
  }

  // The growth stops a couple of pixels short of an edge, because the edge is felt from both sides.
  // Walk the region out over the neighbours that still match it, so it ends on the edge itself.
  function snapToEdges(region, bufs, w, h, passes = 3) {
    const { Ls, As, Bs } = bufs;
    let frontier = [];
    for (let i = 0; i < region.length; i++) if (region[i]) frontier.push(i);
    for (let pass = 0; pass < passes && frontier.length; pass++) {
      const next = [];
      for (let f = 0; f < frontier.length; f++) {
        const cur = frontier[f];
        const cx = cur % w;
        const cy = (cur - cx) / w;
        for (let k = 0; k < 4; k++) {
          const n = k === 0 ? (cx > 0 ? cur - 1 : -1)
            : k === 1 ? (cx < w - 1 ? cur + 1 : -1)
            : k === 2 ? (cy > 0 ? cur - w : -1)
            : (cy < h - 1 ? cur + w : -1);
          if (n < 0 || region[n]) continue;
          if (Math.hypot((Ls[cur] - Ls[n]) * 0.8, As[cur] - As[n], Bs[cur] - Bs[n]) < 0.05) {
            region[n] = 255;
            next.push(n);
          }
        }
      }
      frontier = next;
    }
    return region;
  }

  // Add a region to a mask, or take it away. Nothing outside the region changes, so an earlier
  // edit (a hole tapped out of the middle, say) is never undone by a later one.
  function applyRegion(baseMask, region, isAdd) {
    const n = region.length;
    const out = new Uint8Array(n);
    let changed = 0;
    for (let i = 0; i < n; i++) {
      const had = Boolean(baseMask) && baseMask[i] >= 128;
      const hit = region[i] >= 128;
      const keep = isAdd ? (had || hit) : (had && !hit);
      if (keep) out[i] = 255;
      if (keep !== had) changed++;
    }
    return { mask: out, changed };
  }

  // One touch on the Refine canvas. The caller decides what the region does (add or remove):
  //   wholePart(fill)  the entire similar part under the finger, for a plain tap
  //   regionAt(reach)  only what lies within `reach` pixels of the touch, for a drag. Reach is
  //                    counted along similar pixels: plain distance through matching material,
  //                    slower through a different one, and an edge costs a long way to cross.
  //                    So the selection creeps outward a few rows at a time as the finger moves
  //                    away, and shrinks again as it comes back.
  function beginSmartStroke(imageData, tapNormX, tapNormY) {
    const w = imageData.width;
    const h = imageData.height;
    const n = w * h;
    const bufs = labBuffersFor(imageData);
    const { Ls, As, Bs } = bufs;
    const seedX = Math.max(1, Math.min(w - 2, Math.round(tapNormX * w)));
    const seedY = Math.max(1, Math.min(h - 2, Math.round(tapNormY * h)));
    const seedIdx = seedY * w + seedX;
    const smoothRadius = Math.max(1, Math.round(w / 260));

    // Lazy shortest-path growth from the seed: only as much as the drag has asked for so far
    let cost = null;
    let heapIdx, heapCost, heapSize = 0, grownTo = -1;
    let seedLab, edges;

    const heapPush = (idx, c) => {
      if (heapSize === heapIdx.length) {
        const bigIdx = new Int32Array(heapSize * 2); bigIdx.set(heapIdx); heapIdx = bigIdx;
        const bigCost = new Float32Array(heapSize * 2); bigCost.set(heapCost); heapCost = bigCost;
      }
      let i = heapSize++;
      while (i > 0) {
        const parent = (i - 1) >> 1;
        if (heapCost[parent] <= c) break;
        heapIdx[i] = heapIdx[parent]; heapCost[i] = heapCost[parent];
        i = parent;
      }
      heapIdx[i] = idx; heapCost[i] = c;
    };

    const heapPop = () => {
      const lastIdx = heapIdx[--heapSize], lastCost = heapCost[heapSize];
      let i = 0;
      for (;;) {
        let child = 2 * i + 1;
        if (child >= heapSize) break;
        if (child + 1 < heapSize && heapCost[child + 1] < heapCost[child]) child++;
        if (heapCost[child] >= lastCost) break;
        heapIdx[i] = heapIdx[child]; heapCost[i] = heapCost[child];
        i = child;
      }
      heapIdx[i] = lastIdx; heapCost[i] = lastCost;
    };

    const growTo = (reach) => {
      if (!cost) {
        cost = new Float32Array(n).fill(Infinity);
        heapIdx = new Int32Array(2048);
        heapCost = new Float32Array(2048);
        seedLab = samplePatchMedianLab(Ls, As, Bs, w, h, seedX, seedY, 2);
        edges = edgeStrengthFor(imageData, bufs);
        cost[seedIdx] = 0;
        heapPush(seedIdx, 0);
      }
      if (reach <= grownTo) return;
      grownTo = reach;
      while (heapSize && heapCost[0] <= reach) {
        const cur = heapIdx[0], c = heapCost[0];
        heapPop();
        if (c > cost[cur]) continue;
        const cx = cur % w;
        const cy = (cur - cx) / w;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = cy + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const nx = cx + dx;
            if (nx < 0 || nx >= w) continue;
            const nIdx = ny * w + nx;
            const nL = Ls[nIdx], nA = As[nIdx], nB = Bs[nIdx];
            const edge = edges[nIdx] / 0.085;
            const unlike = Math.hypot((seedLab.L - nL) * 0.6, seedLab.a - nA, seedLab.b - nB) / 0.22;
            const step = (dx && dy ? 1.4142 : 1) * (1 + unlike * unlike) + 2 * edge * edge * edge;
            const next = c + step;
            if (next < cost[nIdx]) {
              cost[nIdx] = next;
              heapPush(nIdx, next);
            }
          }
        }
      }
    };

    return {
      w,
      h,
      seedX,
      seedY,
      regionAt(reach) {
        const limit = Math.max(0, Math.min(reach, 4 * (w + h)));
        growTo(limit);
        const raw = new Uint8Array(n);
        let count = 0;
        for (let i = 0; i < n; i++) if (cost[i] <= limit) { raw[i] = 255; count++; }
        if (count < 12) return raw;
        snapToEdges(raw, bufs, w, h);
        return fillSmallHoles(smoothMask(raw, w, h, smoothRadius), w, h, Math.max(24, Math.round(count * 0.03)));
      },
      wholePart(fillAllHoles = true) {
        const res = growWholePart(bufs, borderDistsFor(imageData, bufs), w, h, seedX, seedY);
        const smooth = smoothMask(res.grown, w, h, smoothRadius);
        const mask = fillAllHoles
          ? fillHoles(smooth, w, h)
          : fillSmallHoles(smooth, w, h, Math.max(24, Math.round(res.count * 0.03)));
        return { mask, count: res.count };
      }
    };
  }

  // Intelligent additive tap for Refine: grows a connected part around the tapped point and unions it with existingMask.
  function smartAddRegionAt(imageData, existingMask, tapNormX, tapNormY) {
    const part = beginSmartStroke(imageData, tapNormX, tapNormY).wholePart(true);
    const res = applyRegion(existingMask, part.mask, true);
    return { ok: res.changed > 10 || part.count > 20, mask: res.mask, added: res.changed };
  }

  // The matching tap to take a part back out of the selection
  function smartRemoveRegionAt(imageData, existingMask, tapNormX, tapNormY) {
    const part = beginSmartStroke(imageData, tapNormX, tapNormY).wholePart(false);
    const res = applyRegion(existingMask, part.mask, false);
    return { ok: res.changed > 10, mask: res.mask, removed: res.changed };
  }

  function segmentPreview(source, tapNormX = null, tapNormY = null, opts = null) {
    const fitted = fitCanvas(source, PREVIEW_DIM);
    if (!fitted) return { ok: false, mask: null, w: 0, h: 0, cx: 0.5, cy: 0.5, isShiny: false, shine: 0 };
    const imgData = fitted.ctx.getImageData(0, 0, fitted.w, fitted.h);
    const res = segmentSubject(imgData, tapNormX, tapNormY, opts);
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
    smartRemoveRegionAt,
    beginSmartStroke,
    applyRegion,
    segmentPreview,
    drawMaskContourOverlay,
    renderStickerDataUrl,
    renderPrintDataUrl,
    createShinyTestScene
  };
})(window);
