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

  // The scene's middle brightness, and its white point (floored, so a dark scene is not stretched)
  function sceneOf({ Vs }) {
    return { mid: quantileOf(Vs, 0.5), ref: Math.max(0.55, Math.min(1, quantileOf(Vs, 0.99))) };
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
  // opts.loop = [{ x, y }, ...]: a ring the finger drew (normalised); take the object inside it
  function segmentSubject(imageData, tapNormX = null, tapNormY = null, opts = null) {
    const w = imageData.width;
    const h = imageData.height;
    const bufs = labBuffersFor(imageData);
    const { Ls, As, Bs } = bufs;
    const dists = borderDistsFor(imageData, bufs);
    const scene = sceneOf(bufs);
    // A high percentile instead of the single farthest pixel, which changes with every frame of noise
    const maxDist = quantileOf(dists, 0.995);

    let mask = new Uint8Array(w * h);
    let shine = 0;

    if (opts && opts.loop) {
      mask = objectInLoop(imageData, opts.loop).mask;
      shine = shineOf(imageData, mask);
    } else if (tapNormX != null && tapNormY != null) {
      const smoothRadius = Math.max(1, Math.round(w / 220));
      // First the way a circled object is found: by what surrounds it. That takes the whole object,
      // parts of other colours included, and does not care how dark it is.
      const around = objectAroundTap(imageData, tapNormX, tapNormY);
      if (around) {
        mask = around;
      } else {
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

        mask = fillHoles(smoothMask(mask, w, h, smoothRadius), w, h);

        // That growth leans on the object standing out from the colours round the frame edge. In a
        // real photo something else dark is often at the edge too, and then a black object looks
        // like background and nothing grows; or the surroundings pass for object and far too much
        // does. Either way, go by outlines instead: the part the tap sits in, whatever its tone.
        let grown = 0, onEdge = 0;
        for (let i = 0; i < mask.length; i++) {
          if (mask[i] < 128) continue;
          grown++;
          const x = i % w;
          if (x === 0 || x === w - 1 || i < w || i >= mask.length - w) onEdge++;
        }
        // An object, however big, stands clear of most of the frame edge. A leak runs along it.
        const leaked = onEdge > (w + h) * 0.5;
        if (!strongBorderContrast || grown < w * h * 0.006 || leaked) {
          const reach = createReach(imageData, true);
          reach.touchPatch(seedX, seedY);
          const k = stablePart(reach, Math.max(30, Math.round(w * h * 0.006)), Math.round(w * h * 0.45), 4 * (w + h));
          if (k > 0) {
            const part = snapToEdges(cheapestPixels(reach, k), bufs, w, h);
            mask = fillHoles(smoothMask(part, w, h, smoothRadius), w, h);
          } else if (leaked && grown > w * h * 0.6) {
            // Most of the picture and no outline to it: that is the background, not an object
            mask = new Uint8Array(w * h);
          }
        }
      }
      shine = shineOf(imageData, mask);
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

  // How shiny the masked part of a picture is
  function shineOf(imageData, mask) {
    const w = imageData.width, h = imageData.height;
    const bufs = labBuffersFor(imageData), { Vs } = bufs;
    const comp = [];
    for (let i = 0; i < mask.length; i++) if (mask[i] >= 128) comp.push(i);
    if (!comp.length) return 0;
    // The filled mask can take in a dark hole (a mug's handle gap): lift it to the object's own
    // lower tone before looking for highlights around it
    const tones = new Float32Array(comp.length);
    for (let i = 0; i < comp.length; i++) tones[i] = Vs[comp[i]];
    return scoreComponentShininess(comp, bufs, localBrightness(Vs, mask, w, h, quantileOf(tones, 0.25)), sceneOf(bufs));
  }

  function groundThreshold(dists) { return Math.max(0.068, Math.min(0.165, quantileOf(dists, 0.995) * 0.31)); }

  // How much of a cutout looks just like the edge of the picture, 0 to 1. Near 1 it is a piece of
  // background, such as the inside of a necklace, not a thing.
  function groundShare(imageData, mask) {
    const dists = borderDistsFor(imageData, labBuffersFor(imageData)), thresh = groundThreshold(dists);
    let part = 0, ground = 0;
    for (let i = 0; i < mask.length; i++) if (mask[i] >= 128) { part++; if (dists[i] < thresh) ground++; }
    return part ? ground / part : 1;
  }

  // Auto detection takes what differs from the frame edge, which on a real photo is often only the
  // brightest part of a thing. Look again by outline from inside that part, and take the larger piece
  // when it holds the first one and did not just add background. seg = a result of segmentSubject.
  function wholeOf(imageData, seg) {
    if (!seg.ok) return seg;
    const w = imageData.width, h = imageData.height, n = w * h;
    let at = -1, near = Infinity;
    for (let i = 0; i < n; i++) {
      if (seg.mask[i] < 128) continue;
      const x = i % w, d = Math.hypot(x - seg.cx * w, (i - x) / w - seg.cy * h);
      if (d < near) { near = d; at = i; }
    }
    const x = at % w, whole = segmentSubject(imageData, x / w, (at - x) / w / h);
    if (!whole.ok || whole.coverage > 0.6) return seg;
    const dists = borderDistsFor(imageData, labBuffersFor(imageData));
    const thresh = groundThreshold(dists);
    let part = 0, held = 0, added = 0, ground = 0;
    for (let i = 0; i < n; i++) {
      const was = seg.mask[i] >= 128, is = whole.mask[i] >= 128;
      if (was) part++;
      if (was && is) held++;
      if (is && !was) { added++; if (dists[i] < thresh) ground++; }
    }
    return held >= part * 0.7 && ground <= added * 0.5 ? whole : seg;
  }

  // Where a picture glints: small spots much brighter than what is round them, thickest first.
  // For finding shiny things in a busy photo, where nothing stands out from the frame edge.
  function glintSpots(imageData, max = 3) {
    const w = imageData.width, h = imageData.height, n = w * h, side = Math.min(w, h);
    const { Vs } = labBuffersFor(imageData);
    const blur = (src, r) => {
      const W = w + 1, sums = new Float64Array(W * (h + 1)), out = new Float32Array(n);
      for (let y = 0; y < h; y++) {
        let row = 0;
        for (let x = 0; x < w; x++) { row += src[y * w + x]; sums[(y + 1) * W + x + 1] = sums[y * W + x + 1] + row; }
      }
      for (let y = 0; y < h; y++) {
        const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
        for (let x = 0; x < w; x++) {
          const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
          out[y * w + x] = (sums[y1 * W + x1] - sums[y0 * W + x1] - sums[y1 * W + x0] + sums[y0 * W + x0]) / ((x1 - x0) * (y1 - y0));
        }
      }
      return out;
    };
    const around = blur(Vs, Math.max(2, Math.round(side / 16)));
    const glints = new Float32Array(n);
    for (let i = 0; i < n; i++) if (Vs[i] > 0.7 && Vs[i] - around[i] > 0.2) glints[i] = Vs[i] - around[i];
    const thick = blur(glints, Math.max(2, Math.round(side / 14)));
    const spots = [];
    while (spots.length < max) {
      let best = -1, most = 0.006;
      for (let i = 0; i < n; i++) {
        if (thick[i] <= most) continue;
        const x = i % w, y = (i - x) / w;
        if (spots.some((s) => Math.hypot(s.x - x, s.y - y) < side * 0.22)) continue;
        most = thick[i];
        best = i;
      }
      if (best < 0) break;
      spots.push({ x: best % w, y: (best - (best % w)) / w });
    }
    return spots.map((s) => ({ x: s.x / w, y: s.y / h }));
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

  // ---- How far a touch spreads ----
  // The cost of walking from the touched pixels to every other pixel: plain distance through matching
  // material, slower through a different one, and an edge costs a long way to cross. Nothing here
  // asks whether a pixel is light or dark, so a black object spreads exactly as a gold one does.
  // Each touched pixel carries its own colour to compare against, so a finger sliding from one
  // material onto another keeps working. `ordered` also keeps the pixels in the order they were
  // reached, cheapest first (touch points must all be given before growing). `domain`, when given,
  // marks the only pixels the spread may enter. `stride` is what a step over matching, edgeless
  // ground costs: 1 measures distance, a small value measures little but the outlines crossed.
  function createReach(imageData, ordered, domain = null, stride = 1) {
    const w = imageData.width, h = imageData.height, n = w * h;
    const bufs = labBuffersFor(imageData);
    const { Ls, As, Bs } = bufs;
    const edges = edgeStrengthFor(imageData, bufs);
    const cost = new Float32Array(n).fill(Infinity);
    const from = new Int32Array(n);
    const order = ordered ? new Int32Array(n) : null;
    const refs = [];
    let reached = 0;
    let heapIdx = new Int32Array(4096), heapCost = new Float32Array(4096), heapSize = 0;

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

    return {
      w, h, n, cost, order,
      get reached() { return reached; },
      // The cost of the next pixel still waiting, or Infinity when the whole picture is reached
      get waiting() { return heapSize ? heapCost[0] : Infinity; },
      // plain = compare against this pixel's own colour instead of the typical colour around it
      touch(x, y, plain = false) {
        const idx = y * w + x;
        if (cost[idx] === 0) return;
        from[idx] = refs.length;
        if (plain) {
          refs.push(Ls[idx], As[idx], Bs[idx]);
        } else {
          const lab = samplePatchMedianLab(Ls, As, Bs, w, h, x, y, 2);
          refs.push(lab.L, lab.a, lab.b);
        }
        cost[idx] = 0;
        heapPush(idx, 0);
      },
      // A fingertip, not a pinpoint: a touch that lands on a hairline or a letter starts beside it too
      touchPatch(x, y, rad = 2) {
        const lab = samplePatchMedianLab(Ls, As, Bs, w, h, x, y, 2);
        const r = refs.length;
        refs.push(lab.L, lab.a, lab.b);
        for (let py = Math.max(0, y - rad); py <= Math.min(h - 1, y + rad); py++) {
          for (let px = Math.max(0, x - rad); px <= Math.min(w - 1, x + rad); px++) {
            const idx = py * w + px;
            if (cost[idx] === 0 || (domain && !domain[idx])) continue;
            from[idx] = r;
            cost[idx] = 0;
            heapPush(idx, 0);
          }
        }
      },
      // Spread to everything within `reach`, stopping early once `limit` pixels are reached
      grow(reach, limit = Infinity) {
        while (heapSize && heapCost[0] <= reach && reached < limit) {
          const cur = heapIdx[0], c = heapCost[0];
          heapPop();
          if (c > cost[cur]) continue;
          if (order) order[reached] = cur;
          reached++;
          const r = from[cur];
          const rL = refs[r], rA = refs[r + 1], rB = refs[r + 2];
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
              if (domain && !domain[nIdx]) continue;
              // Past a certain strength an edge is simply an edge: a hard outline and a harder one
              // both stop a touch, and neither should drown out a soft outline elsewhere
              const edge = Math.min(2.5, edges[nIdx] / 0.085);
              const unlike = Math.hypot((rL - Ls[nIdx]) * 0.6, rA - As[nIdx], rB - Bs[nIdx]) / 0.22;
              const next = Math.fround(c + (dx && dy ? 1.4142 : 1) * (stride + unlike * unlike) + 2 * edge * edge * edge);
              if (next < cost[nIdx]) {
                cost[nIdx] = next;
                from[nIdx] = r;
                heapPush(nIdx, next);
              }
            }
          }
        }
      }
    };
  }

  // Where does the spread from a touch stall? Inside one part it costs little to take in a few more
  // pixels. At the part's outline the next few cost a great deal, all the way round. Returns how many
  // of the cheapest pixels make up the part under the touch (between kMin and kMax), or -1 when the
  // touch sits in something that just keeps going. `wall` is a cost no spread is allowed past.
  // share = how strong an outline must be, next to the strongest one found, to be taken: 0.5 skips
  // faint inner lines on the way to a firm outline, 0 takes the very first outline met.
  function stablePart(reach, kMin, kMax, wall, share = 0.5) {
    reach.grow(wall, Math.min(reach.n, Math.ceil(kMax * 1.15) + 2));
    const R = reach.reached, { cost, order } = reach;
    if (R < 12) return -1;
    const last = cost[order[R - 1]];
    // Past the last pixel reached lies either more of the picture or nothing at all
    const beyond = reach.waiting === Infinity ? last : Math.max(wall, last);
    const costAt = (k) => (k < 1 ? 0 : k <= R ? cost[order[k - 1]] : beyond);
    const top = Math.min(kMax, R);
    const ks = [], jumps = [];
    let strongest = 0;
    for (let k = Math.min(kMin, top); ; k = Math.min(top, Math.max(k + 1, Math.ceil(k * 1.02)))) {
      const here = costAt(k);
      // What the next 15% of ground costs, over what the last 15% did. Across open ground the two
      // match, whatever the going; an outline all the way round makes the next lot far dearer.
      const jump = (costAt(Math.ceil(k * 1.15)) - here) - 1.1 * (here - costAt(Math.floor(k / 1.15)));
      const real = jump >= 8 ? jump : 0;
      ks.push(k); jumps.push(real);
      if (real > strongest) strongest = real;
      if (k >= top) break;
    }
    if (!strongest) return -1;
    let pick = 0;
    while (!jumps[pick] || jumps[pick] < strongest * share) pick++;
    // Settle on the top of that jump
    for (let i = pick + 1; i < ks.length && ks[i] <= ks[pick] * 1.3; i++) {
      if (jumps[i] > jumps[pick]) pick = i;
    }
    return ks[pick];
  }

  function cheapestPixels(reach, k) {
    const raw = new Uint8Array(reach.n);
    for (let i = 0; i < k; i++) raw[reach.order[i]] = 255;
    return raw;
  }

  // Add a region to a mask, or take it away. Nothing outside the region changes, so an earlier
  // edit (a hole tapped out of the middle, say) is never undone by a later one.
  // limit = { cap, cost }: change at most `cap` pixels, keeping the ones cheapest to reach.
  function applyRegion(baseMask, region, isAdd, limit = null) {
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
    if (limit && changed > limit.cap) {
      const flipped = [];
      for (let i = 0; i < n; i++) {
        if ((out[i] >= 128) !== (Boolean(baseMask) && baseMask[i] >= 128)) flipped.push(i);
      }
      const far = (i) => (limit.cost[i] < 1e30 ? limit.cost[i] : 1e30);
      flipped.sort((a, b) => far(a) - far(b));
      for (let k = limit.cap; k < flipped.length; k++) out[flipped[k]] = isAdd ? 0 : 255;
      changed = limit.cap;
    }
    return { mask: out, changed };
  }

  // How much dearer than open ground a pixel must be to count as lying behind an outline
  const OUTLINE_COST = 6;
  // Walking in from a ring, plain ground costs next to nothing, so the cost says what was crossed
  const COLLAR_STRIDE = 0.1;
  const COLLAR_SLACK = 1.15;
  // The widest faint stretch of an outline that is still sealed, as a share of the ring's size
  const GAP_SHARE = 0.04;

  // A tap may change this much of the picture and no more
  const TAP_MAX_SHARE = 0.05;

  // One touch on the Refine canvas. The caller decides what it does (add or remove):
  //   tap(base, isAdd)  the part under the finger, and never more than TAP_MAX_SHARE of the picture.
  //                     A part bigger than that comes a bite at a time, nearest the finger first.
  //   moveTo() region() a slide: only what lies within a short reach of where the finger has been.
  //                     The selection follows the finger and stops at edges. It does not spread out
  //                     from where the slide began.
  function beginSmartStroke(imageData, tapNormX, tapNormY) {
    const w = imageData.width;
    const h = imageData.height;
    const n = w * h;
    const bufs = labBuffersFor(imageData);
    const clampX = (v) => Math.max(0, Math.min(w - 1, Math.round(v)));
    const clampY = (v) => Math.max(0, Math.min(h - 1, Math.round(v)));
    const seedX = Math.max(1, Math.min(w - 2, Math.round(tapNormX * w)));
    const seedY = Math.max(1, Math.min(h - 2, Math.round(tapNormY * h)));
    const smoothRadius = Math.max(1, Math.round(w / 260));
    const slideReach = Math.max(4, Math.min(w, h) * 0.04);
    let trail = null, lastX = seedX, lastY = seedY;

    const tidy = (raw, count) => (count < 12 ? raw
      : fillSmallHoles(smoothMask(snapToEdges(raw, bufs, w, h), w, h, smoothRadius), w, h, Math.max(24, Math.round(count * 0.03))));

    const stroke = {
      w,
      h,
      seedX,
      seedY,
      moveTo(normX, normY) {
        if (!trail) {
          trail = createReach(imageData, false);
          trail.touchPatch(seedX, seedY);
        }
        const x = clampX(normX * w), y = clampY(normY * h);
        const steps = Math.max(Math.abs(x - lastX), Math.abs(y - lastY));
        for (let s = 1; s <= steps; s++) {
          trail.touch(Math.round(lastX + ((x - lastX) * s) / steps), Math.round(lastY + ((y - lastY) * s) / steps));
        }
        lastX = x;
        lastY = y;
        trail.grow(slideReach);
      },
      region() {
        if (!trail) stroke.moveTo(seedX / w, seedY / h);
        const raw = new Uint8Array(n);
        let count = 0;
        for (let i = 0; i < n; i++) if (trail.cost[i] <= slideReach) { raw[i] = 255; count++; }
        return tidy(raw, count);
      },
      tap(baseMask, isAdd, maxShare = TAP_MAX_SHARE) {
        const cap = Math.max(1, Math.floor(n * maxShare));
        const reach = createReach(imageData, true);
        reach.touchPatch(seedX, seedY);
        let k = stablePart(reach, Math.max(30, Math.round(n * 0.0003)), Math.round(cap * 0.8), 4 * (w + h));
        const whole = k > 0;
        if (!whole) k = Math.min(reach.reached, Math.round(cap * 0.5));
        const res = applyRegion(baseMask, tidy(cheapestPixels(reach, k), k), isAdd, { cap, cost: reach.cost });
        return { mask: res.mask, changed: res.changed, whole };
      }
    };
    return stroke;
  }

  // A tap off the cutout: add the part under the finger
  function smartAddRegionAt(imageData, existingMask, tapNormX, tapNormY) {
    const res = beginSmartStroke(imageData, tapNormX, tapNormY).tap(existingMask, true);
    return { ok: res.changed > 10, mask: res.mask, added: res.changed, whole: res.whole };
  }

  // A tap on the cutout: take the part under the finger back out
  function smartRemoveRegionAt(imageData, existingMask, tapNormX, tapNormY) {
    const res = beginSmartStroke(imageData, tapNormX, tapNormY).tap(existingMask, false);
    return { ok: res.changed > 10, mask: res.mask, removed: res.changed, whole: res.whole };
  }

  // ---- Circling something ----
  // Did the finger draw a ring? Returns the points of the ring, or null for a tap, a line, a hook or
  // a scrub back and forth. The ends need not quite meet, and a tail that overshoots is trimmed.
  // minSize is the smallest ring worth the name, in the same units as the points.
  function closedLoop(points, minSize = 24) {
    const m = points ? points.length : 0;
    if (m < 8) return null;
    const along = new Float32Array(m);
    for (let i = 1; i < m; i++) {
      along[i] = along[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    }
    const total = along[m - 1];
    if (total < minSize * 3) return null;

    // Where the path's tail comes back closest to its head
    let best = null;
    for (let i = 0; i < m && along[i] <= total * 0.3; i++) {
      for (let j = m - 1; j > i && along[j] >= total * 0.6; j--) {
        const run = along[j] - along[i];
        const gap = Math.hypot(points[j].x - points[i].x, points[j].y - points[i].y);
        if (!best || gap / run < best.gap / best.run) best = { i, j, gap, run };
      }
    }
    if (!best || best.gap > Math.max(minSize * 0.5, best.run * 0.12)) return null;

    const loop = points.slice(best.i, best.j + 1);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, area = 0;
    for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
      const p = loop[i], q = loop[j];
      area += q.x * p.y - p.x * q.y;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    if (Math.min(maxX - minX, maxY - minY) < minSize) return null;
    // A ring holds a lot of ground for its length. A scrub or a hairpin holds almost none.
    if ((2 * Math.PI * Math.abs(area)) / (best.run * best.run) < 0.3) return null;
    return loop;
  }

  // Everything a ring goes round, however many times it winds
  function fillLoop(poly, w, h) {
    const mask = new Uint8Array(w * h);
    const m = poly.length;
    for (let y = 0; y < h; y++) {
      const py = y + 0.5;
      const hits = [];
      for (let i = 0, j = m - 1; i < m; j = i++) {
        const a = poly[j], b = poly[i];
        if ((a.y > py) === (b.y > py)) continue;
        hits.push({ x: a.x + ((py - a.y) / (b.y - a.y)) * (b.x - a.x), turn: b.y > a.y ? 1 : -1 });
      }
      hits.sort((p, q) => p.x - q.x);
      let winding = 0;
      for (let k = 0; k + 1 < hits.length; k++) {
        winding += hits[k].turn;
        if (!winding) continue;
        const x0 = Math.max(0, Math.ceil(hits[k].x - 0.5)), x1 = Math.min(w - 1, Math.floor(hits[k + 1].x - 0.5));
        for (let x = x0; x <= x1; x++) mask[y * w + x] = 255;
      }
    }
    return mask;
  }

  // How far each pixel lies outside a mask, in pixels (0 inside it)
  function distanceOutside(mask, w, h) {
    const far = w + h;
    const d = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) d[i] = mask[i] >= 128 ? 0 : far;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        let v = d[i];
        if (!v) continue;
        if (x > 0 && d[i - 1] + 1 < v) v = d[i - 1] + 1;
        if (y > 0) {
          if (d[i - w] + 1 < v) v = d[i - w] + 1;
          if (x > 0 && d[i - w - 1] + 1.4142 < v) v = d[i - w - 1] + 1.4142;
          if (x < w - 1 && d[i - w + 1] + 1.4142 < v) v = d[i - w + 1] + 1.4142;
        }
        d[i] = v;
      }
    }
    for (let y = h - 1; y >= 0; y--) {
      for (let x = w - 1; x >= 0; x--) {
        const i = y * w + x;
        let v = d[i];
        if (!v) continue;
        if (x < w - 1 && d[i + 1] + 1 < v) v = d[i + 1] + 1;
        if (y < h - 1) {
          if (d[i + w] + 1 < v) v = d[i + w] + 1;
          if (x < w - 1 && d[i + w + 1] + 1.4142 < v) v = d[i + w + 1] + 1.4142;
          if (x > 0 && d[i + w - 1] + 1.4142 < v) v = d[i + w - 1] + 1.4142;
        }
        d[i] = v;
      }
    }
    return d;
  }

  // The pieces of a candidate mask worth keeping as "the object in the ring": mostly inside the
  // ring, and scored by how much of each sits inside it and how near its middle. Small strays and
  // a neighbour that only leans in are dropped. Returns null when nothing much is left.
  // With a seed (a pixel index), only the piece under it counts.
  function piecesInLoop(cand, inside, insideCount, midX, midY, w, h, seed = -1) {
    const n = w * h;
    const seen = new Uint8Array(n);
    const queue = new Int32Array(n);
    const pieces = [];
    const span = Math.sqrt(insideCount) * 0.56;
    for (let i = 0; i < n; i++) {
      if (cand[i] < 128 || seen[i]) continue;
      let head = 0, tail = 0, within = 0, px = 0, py = 0;
      queue[tail++] = i;
      seen[i] = 1;
      while (head < tail) {
        const cur = queue[head++];
        const cx = cur % w;
        const cy = (cur - cx) / w;
        if (inside[cur]) { within++; px += cx; py += cy; }
        if (cx > 0) { const q = cur - 1; if (!seen[q] && cand[q] >= 128) { seen[q] = 1; queue[tail++] = q; } }
        if (cx < w - 1) { const q = cur + 1; if (!seen[q] && cand[q] >= 128) { seen[q] = 1; queue[tail++] = q; } }
        if (cy > 0) { const q = cur - w; if (!seen[q] && cand[q] >= 128) { seen[q] = 1; queue[tail++] = q; } }
        if (cy < h - 1) { const q = cur + w; if (!seen[q] && cand[q] >= 128) { seen[q] = 1; queue[tail++] = q; } }
      }
      if (seed >= 0) {
        let holds = false;
        for (let q = 0; q < tail && !holds; q++) {
          const d = queue[q] - seed;
          // within two pixels of the seed, on its own row or the rows beside it
          holds = Math.abs(d) <= 2 || Math.abs(d - w) <= 2 || Math.abs(d + w) <= 2 || Math.abs(d - 2 * w) <= 2 || Math.abs(d + 2 * w) <= 2;
        }
        if (!holds) continue;
        const only = new Uint8Array(n);
        for (let q = 0; q < tail; q++) only[queue[q]] = 255;
        return only;
      }
      if (within < tail * 0.5) continue;
      const off = Math.hypot(px / within - midX, py / within - midY) / span;
      pieces.push({ pixels: queue.slice(0, tail), within, score: within * Math.max(0.25, 1 - 0.7 * off) });
    }
    if (!pieces.length) return null;
    pieces.sort((p, q) => q.score - p.score);
    const out = new Uint8Array(n);
    let taken = 0;
    for (const piece of pieces) {
      if (piece.within < pieces[0].within * 0.25) continue;
      for (let i = 0; i < piece.pixels.length; i++) out[piece.pixels[i]] = 255;
      taken += piece.pixels.length;
    }
    return taken >= Math.max(12, insideCount * 0.02) ? out : null;
  }

  // An outline often has a faint stretch (a reflection the colour of the desk, a shadow), and a walk
  // that slips through it floods the whole object from inside. Keep only the walked ground that
  // connects to the outside of the ring by a way at least 2 * gap + 1 pixels wide.
  function sealGaps(walked, inside, domain, w, h, gap) {
    const n = w * h;
    const blocked = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (domain[i] && !walked[i]) blocked[i] = 255;
    const room = distanceOutside(blocked, w, h);
    const core = new Uint8Array(n);
    const queue = new Int32Array(n);
    let head = 0, tail = 0;
    for (let i = 0; i < n; i++) {
      if (!inside[i] && room[i] > gap) { core[i] = 255; queue[tail++] = i; }
    }
    while (head < tail) {
      const cur = queue[head++];
      const cx = cur % w;
      if (cx > 0) { const q = cur - 1; if (!core[q] && room[q] > gap) { core[q] = 255; queue[tail++] = q; } }
      if (cx < w - 1) { const q = cur + 1; if (!core[q] && room[q] > gap) { core[q] = 255; queue[tail++] = q; } }
      if (cur >= w) { const q = cur - w; if (!core[q] && room[q] > gap) { core[q] = 255; queue[tail++] = q; } }
      if (cur < n - w) { const q = cur + w; if (!core[q] && room[q] > gap) { core[q] = 255; queue[tail++] = q; } }
    }
    const near = distanceOutside(core, w, h);
    for (let i = 0; i < n; i++) if (walked[i] && inside[i] && near[i] > gap + 1) walked[i] = 0;
    return walked;
  }

  // The object inside a ring the finger drew (loop = points normalised to the picture).
  // What lies just outside the ring is taken to be the surroundings, so only the colours around this
  // one object matter: a black thing on a brown desk is found even when the photo has other black
  // things in it. Three tries, in turn:
  //   1. Walk in from the ring until an outline stops the walk all the way round. What is left in
  //      the middle is the object, whatever its own tones (a glossy black body with a pale
  //      reflection along it is still one object).
  //   2. Failing an outline, take whatever inside is unlike the surroundings in colour.
  //   3. Failing that, the ring was probably drawn on the object itself: spread out from it to the
  //      nearest outline.
  // found = false means none of them worked, and the mask is simply what was circled.
  // opts.seed (a pixel index) asks only for the piece under that pixel, by outline alone (try 1).
  function objectInLoop(imageData, loop, opts = null) {
    const seed = opts && opts.seed != null ? opts.seed : -1;
    const w = imageData.width, h = imageData.height, n = w * h;
    const bufs = labBuffersFor(imageData);
    const { Ls, As, Bs } = bufs;
    const poly = loop.map((p) => ({ x: p.x * w, y: p.y * h }));
    const inside = fillLoop(poly, w, h);
    let insideCount = 0, sumX = 0, sumY = 0;
    for (let i = 0; i < n; i++) {
      if (inside[i]) { insideCount++; sumX += i % w; sumY += (i - (i % w)) / w; }
    }
    if (insideCount < 24) return { found: false, mask: inside };
    const midX = sumX / insideCount, midY = sumY / insideCount;
    const smoothRadius = Math.max(1, Math.round(w / 220));
    const wall = 4 * (w + h);
    const finish = (mask) => ({ found: true, mask: fillHoles(smoothMask(mask, w, h, smoothRadius), w, h) });
    const countOf = (mask) => { let c = 0; for (let i = 0; i < n; i++) if (mask[i] >= 128) c++; return c; };
    let outlined = null;

    const size = Math.sqrt(insideCount);
    const band = Math.max(3, Math.round(size * 0.08));
    const away = distanceOutside(inside, w, h);

    // The surroundings: colours in a band just beyond the ring, grouped. Rare ones are dropped, so
    // a corner of the object poking through the line is not mistaken for background.
    const groupOf = (i) => Math.round(Ls[i] / 0.07) * 4096 + Math.round(As[i] / 0.05 + 20) * 64 + Math.round(Bs[i] / 0.05 + 20);
    const groups = new Map();
    let sampled = 0;
    // An imagined ring round a tap often runs off the picture. There the frame edge stands in for it.
    const onFrame = (i) => { const x = i % w; return x === 0 || x === w - 1 || i < w || i >= n - w; };
    const inBand = (i) => (away[i] > 0 ? away[i] <= band : seed >= 0 && onFrame(i));
    for (let i = 0; i < n; i++) {
      if (!inBand(i)) continue;
      const key = groupOf(i);
      let g = groups.get(key);
      if (!g) { g = { L: 0, a: 0, b: 0, count: 0 }; groups.set(key, g); }
      g.L += Ls[i]; g.a += As[i]; g.b += Bs[i]; g.count++;
      sampled++;
    }

    if (sampled >= 16) {
      const common = new Set();
      const surroundings = [];
      for (const [key, g] of groups) {
        if (g.count < Math.max(2, sampled * 0.012)) continue;
        common.add(key);
        surroundings.push({ L: g.L / g.count, a: g.a / g.count, b: g.b / g.count });
      }

      // 1. In from the ring to the outline. Walking in over plain surroundings costs about the same
      // for every pixel of depth, and the first few pixels inside the ring say how much. Whatever
      // costs clearly more than its depth explains lies behind an outline.
      const domain = new Uint8Array(n);
      for (let i = 0; i < n; i++) if (inside[i] || inBand(i)) domain[i] = 1;
      const collar = createReach(imageData, false, domain, COLLAR_STRIDE);
      let sources = 0;
      for (let i = 0; i < n; i++) {
        if (inBand(i) && common.has(groupOf(i))) { collar.touch(i % w, (i - (i % w)) / w, true); sources++; }
      }
      if (sources >= 8) {
        collar.grow(wall);
        const outside = new Uint8Array(n);
        for (let i = 0; i < n; i++) if (!inside[i] || (seed >= 0 && onFrame(i))) outside[i] = 255;
        const depth = distanceOutside(outside, w, h);
        const shallow = Math.max(4, size * 0.12);
        const rates = [];
        for (let i = 0; i < n; i++) {
          if (inside[i] && depth[i] >= 2 && depth[i] <= shallow) rates.push(Math.min(collar.cost[i], wall) / depth[i]);
        }
        const going = rates.length
          ? Math.max(COLLAR_STRIDE, Math.min(COLLAR_STRIDE + 2.5, quantileOf(Float32Array.from(rates), 0.5)))
          : COLLAR_STRIDE;
        // An edge is felt from both sides, so the walk stops a couple of pixels short of the
        // outline: bring it up to the outline itself
        const walked = new Uint8Array(n);
        for (let i = 0; i < n; i++) {
          if (domain[i] && Math.min(collar.cost[i], wall) - COLLAR_SLACK * going * depth[i] <= OUTLINE_COST) walked[i] = 255;
        }
        sealGaps(walked, inside, domain, w, h, Math.max(2, Math.round(size * GAP_SHARE)));
        snapToEdges(walked, bufs, w, h);
        const cand = new Uint8Array(n);
        for (let i = 0; i < n; i++) if (inside[i] && !walked[i]) cand[i] = 255;
        const kept = piecesInLoop(smoothMask(cand, w, h, smoothRadius), inside, insideCount, midX, midY, w, h, seed);
        if (kept) outlined = { mask: kept, count: countOf(kept) };
      }
      if (seed >= 0) return outlined ? finish(outlined.mask) : { found: false, mask: inside };
      // A convincing find fills a fair part of the ring. A sliver may only be a detail of something
      // the ring was drawn on, so keep it in hand and look further.
      if (outlined && outlined.count >= insideCount * 0.25) return finish(outlined.mask);

      // 2. Whatever inside is unlike the surroundings in colour
      if (surroundings.length && !outlined) {
        const unlike = new Float32Array(n);
        const insideUnlike = new Float32Array(insideCount);
        let k = 0;
        for (let i = 0; i < n; i++) {
          if (!inside[i]) continue;
          unlike[i] = minDistToSamples(Ls[i], As[i], Bs[i], surroundings);
          insideUnlike[k++] = unlike[i];
        }
        const strongest = quantileOf(insideUnlike, 0.99);
        if (strongest >= 0.045) {
          const thresh = Math.max(0.068, Math.min(0.165, strongest * 0.31));
          const cand = new Uint8Array(n);
          for (let i = 0; i < n; i++) if (inside[i] && unlike[i] >= thresh) cand[i] = 255;
          const kept = piecesInLoop(smoothMask(cand, w, h, smoothRadius), inside, insideCount, midX, midY, w, h);
          if (kept) outlined = { mask: kept, count: countOf(kept) };
        }
      }
      if (outlined && outlined.count >= insideCount * 0.25) return finish(outlined.mask);
    }
    if (seed >= 0) return { found: false, mask: inside };

    // 3. Out from the ring to the nearest outline, as long as that is not far
    const spread = createReach(imageData, true);
    for (let i = 0; i < n; i++) if (inside[i]) spread.touch(i % w, (i - (i % w)) / w, true);
    const k = stablePart(spread, Math.round(insideCount * 1.03), Math.round(insideCount * 2.2), wall, 0);
    if (k > 0) return finish(snapToEdges(cheapestPixels(spread, k), bufs, w, h));
    if (outlined) return finish(outlined.mask);

    return { found: false, mask: snapToEdges(smoothMask(inside, w, h, smoothRadius), bufs, w, h) };
  }

  // A smaller copy of a picture, for a quick first look
  function shrunk(imageData, maxDim) {
    const w = imageData.width, h = imageData.height, src = imageData.data;
    const f = Math.ceil(Math.max(w, h) / maxDim);
    if (f <= 1) return imageData;
    const sw = Math.floor(w / f), sh = Math.floor(h / f);
    const data = new Uint8ClampedArray(sw * sh * 4);
    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
        let r = 0, g = 0, b = 0;
        for (let dy = 0; dy < f; dy++) {
          for (let dx = 0; dx < f; dx++) {
            const p = ((y * f + dy) * w + x * f + dx) * 4;
            r += src[p]; g += src[p + 1]; b += src[p + 2];
          }
        }
        const q = (y * sw + x) * 4;
        data[q] = r / (f * f); data[q + 1] = g / (f * f); data[q + 2] = b / (f * f); data[q + 3] = 255;
      }
    }
    return { width: sw, height: sh, data };
  }

  // The object a tap points at, found the way a circled one is: imagine rings of growing size round
  // the tap, and take the first whose surroundings wall off one object that holds the tap and sits
  // clear of the ring. It goes by what is around the object, not by what the frame edge looks like,
  // so it works on a black object in a photo that has other dark things in it. Null when no ring
  // manages it (the tap is on the background, or the object is as big as the picture).
  const RING_SHARES = [0.1, 0.16, 0.24, 0.34, 0.46];
  function objectInRingAround(imageData, normX, normY, share) {
    const w = imageData.width, h = imageData.height;
    const radius = share * Math.min(w, h);
    const sx = Math.max(0, Math.min(w - 1, Math.round(normX * w))), sy = Math.max(0, Math.min(h - 1, Math.round(normY * h)));
    const loop = [];
    for (let i = 0; i < 32; i++) {
      const a = (i * Math.PI) / 16;
      loop.push({ x: (sx + 0.5 + radius * Math.cos(a)) / w, y: (sy + 0.5 + radius * Math.sin(a)) / h });
    }
    const res = objectInLoop(imageData, loop, { seed: sy * w + sx });
    if (!res.found) return null;
    let count = 0;
    const clear = (radius - 3) * (radius - 3);
    for (let i = 0; i < w * h; i++) {
      if (res.mask[i] < 128) continue;
      count++;
      const dx = (i % w) - sx, dy = (i - (i % w)) / w - sy;
      // Reaching the ring means the ring cut through it: too small a ring
      if (dx * dx + dy * dy > clear) return null;
    }
    return count >= Math.max(30, w * h * 0.006) ? res.mask : null;
  }

  function objectAroundTap(imageData, normX, normY) {
    const small = shrunk(imageData, 180);
    for (const share of RING_SHARES) {
      const quick = objectInRingAround(small, normX, normY, share);
      if (!quick) continue;
      if (small === imageData) return quick;
      const full = objectInRingAround(imageData, normX, normY, share);
      if (full) return full;
    }
    return null;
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
    shineOf,
    wholeOf,
    groundShare,
    glintSpots,
    smartAddRegionAt,
    smartRemoveRegionAt,
    beginSmartStroke,
    applyRegion,
    closedLoop,
    objectInLoop,
    TAP_MAX_SHARE,
    segmentPreview,
    drawMaskContourOverlay,
    renderStickerDataUrl,
    renderPrintDataUrl,
    createShinyTestScene
  };
})(window);
