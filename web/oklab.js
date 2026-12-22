// Magpie Perceptual Color Engine (OKLab + Multi-Color Glint Recipes)
(function (global) {
  'use strict';
  function srgbToLinear(c) { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
  function rgbToOklab(r, g, b) {
    const lr = srgbToLinear(r), lg = srgbToLinear(g), lb = srgbToLinear(b);
    const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
    const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
    const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
    return {
      L: 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
      a: 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
      b: 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
    };
  }
  function rgbToHex(r, g, b) {
    const toHex = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
    return ('#' + toHex(r) + toHex(g) + toHex(b)).toUpperCase();
  }
  function hexToRgb(hex) {
    let clean = String(hex || '').trim().replace(/^#/, '');
    if (clean.length === 3) clean = clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2];
    if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
    return { r: parseInt(clean.slice(0, 2), 16), g: parseInt(clean.slice(2, 4), 16), b: parseInt(clean.slice(4, 6), 16) };
  }
  function oklabDistance(c1, c2) {
    const dL = (c1.L - c2.L) * 1.05, da = c1.a - c2.a, db = c1.b - c2.b;
    return Math.sqrt(dL * dL + da * da + db * db);
  }
  function extractPaletteFromImageData(imageData, mask, maxColors = 5) {
    const data = imageData.data;
    const totalPixels = imageData.width * imageData.height;
    const stride = Math.max(1, Math.floor(Math.sqrt(totalPixels / 2500)));
    const samples = [];
    for (let y = 0; y < imageData.height; y += stride) {
      for (let x = 0; x < imageData.width; x += stride) {
        const idx = y * imageData.width + x;
        if (mask && mask[idx] < 128) continue;
        const p = idx * 4;
        if (!mask && data[p + 3] < 180) continue;
        samples.push([data[p], data[p + 1], data[p + 2]]);
      }
    }
    if (samples.length === 0) {
      const fallback = rgbToOklab(244, 196, 48);
      return [{ hex: '#F4C430', r: 244, g: 196, b: 48, ...fallback, weight: 1 }];
    }
    const k = Math.min(maxColors, samples.length);
    const centroids = [samples[Math.floor(samples.length / 2)].slice()];
    while (centroids.length < k) {
      let bestDist = -1, bestSample = samples[0];
      for (let i = 0; i < samples.length; i += Math.max(1, Math.floor(samples.length / 180))) {
        const s = samples[i];
        let minD = Infinity;
        for (const c of centroids) {
          const dr = s[0] - c[0], dg = s[1] - c[1], db = s[2] - c[2];
          const d = dr * dr + dg * dg + db * db;
          if (d < minD) minD = d;
        }
        if (minD > bestDist) { bestDist = minD; bestSample = s; }
      }
      centroids.push(bestSample.slice());
    }
    let counts = new Array(k).fill(0);
    for (let iter = 0; iter < 7; iter++) {
      const sums = Array.from({ length: k }, () => [0, 0, 0]);
      counts = new Array(k).fill(0);
      for (const s of samples) {
        let best = 0, bestD = Infinity;
        for (let ci = 0; ci < k; ci++) {
          const c = centroids[ci];
          const dr = s[0] - c[0], dg = s[1] - c[1], db = s[2] - c[2];
          const d = dr * dr + dg * dg + db * db;
          if (d < bestD) { bestD = d; best = ci; }
        }
        sums[best][0] += s[0]; sums[best][1] += s[1]; sums[best][2] += s[2]; counts[best]++;
      }
      for (let ci = 0; ci < k; ci++) {
        if (counts[ci] > 0) centroids[ci] = [sums[ci][0] / counts[ci], sums[ci][1] / counts[ci], sums[ci][2] / counts[ci]];
      }
    }
    return centroids.map((c, i) => {
      const r = Math.round(c[0]), g = Math.round(c[1]), b = Math.round(c[2]);
      const lab = rgbToOklab(r, g, b);
      return { hex: rgbToHex(r, g, b), r, g, b, L: +lab.L.toFixed(4), a: +lab.a.toFixed(4), b: +lab.b.toFixed(4), weight: +(counts[i] / samples.length).toFixed(4) };
    }).filter((c) => c.weight > 0.01).sort((a, b) => b.weight - a.weight);
  }
  const NAMED_COLORS = {
    red: '#D63838', crimson: '#B91C2E', ruby: '#A81C3A', scarlet: '#E03E2D',
    orange: '#E87A24', amber: '#D98A1E', rust: '#A64B2A',
    yellow: '#F4C430', lemon: '#F5DF4D', mustard: '#C89B2B',
    green: '#2E8B57', emerald: '#1E7F5C', sage: '#7B9E87', olive: '#6E7A38', moss: '#4E6B47',
    teal: '#288E87', turquoise: '#2EB5AC', cyan: '#28A9C8', sea: '#3D9991',
    blue: '#2962B8', cobalt: '#1F4EA3', navy: '#142447', indigo: '#323E8A', sky: '#5EA8E6',
    purple: '#7345A8', violet: '#6C3FA0', plum: '#6E2B57', lavender: '#A48DD8',
    pink: '#E06C9F', rose: '#C95B7A', coral: '#E86F5C', magenta: '#C8378A',
    brown: '#7A4E2D', bronze: '#9E6830', copper: '#B8663B',
    cream: '#F5EFE2', ivory: '#F3ECD8', white: '#F5F6F8',
    black: '#151922', charcoal: '#2C3340', gray: '#7E8796', grey: '#7E8796'
  };
  const GLINT_RECIPES = {
    gold: { anchors: ['#F4C430', '#C48A20', '#7D5417', '#FFF4C2'], minMatchCount: 2, maxDist: 0.24 },
    brass: { anchors: ['#D4A438', '#8C6620', '#F7E29C'], minMatchCount: 2, maxDist: 0.24 },
    silver: { anchors: ['#D8DFE8', '#98A4B3', '#FFFFFF', '#4D5866'], minMatchCount: 2, maxDist: 0.20, lowChroma: true },
    chrome: { anchors: ['#E6EDF5', '#8C98A8', '#2A3340', '#FFFFFF'], minMatchCount: 2, maxDist: 0.21, lowChroma: true },
    copper: { anchors: ['#C86D3B', '#8C4321', '#F2B892'], minMatchCount: 2, maxDist: 0.23 },
    iridescent: { iridescent: true }
  };
  function scorePaletteAgainstRgb(palette, r, g, b) {
    if (!palette || palette.length === 0) return 0;
    const target = rgbToOklab(r, g, b);
    let bestScore = 0, weightedSum = 0;
    for (const swatch of palette) {
      const sim = Math.max(0, 1 - oklabDistance(target, swatch) / 0.28);
      const boosted = sim * (0.55 + Math.min(0.45, swatch.weight * 1.4));
      if (boosted > bestScore) bestScore = boosted;
      weightedSum += sim * swatch.weight;
    }
    return Math.min(1, bestScore * 0.72 + weightedSum * 0.55);
  }
  function scorePaletteAgainstRecipe(palette, recipe) {
    if (!palette || palette.length === 0) return 0;
    if (recipe.iridescent) {
      const saturated = palette.filter((p) => Math.hypot(p.a, p.b) > 0.055);
      if (saturated.length < 2) return 0;
      let maxHueDiff = 0;
      for (let i = 0; i < saturated.length; i++) {
        for (let j = i + 1; j < saturated.length; j++) {
          let diff = Math.abs(Math.atan2(saturated[i].b, saturated[i].a) - Math.atan2(saturated[j].b, saturated[j].a));
          if (diff > Math.PI) diff = 2 * Math.PI - diff;
          if (diff > maxHueDiff) maxHueDiff = diff;
        }
      }
      return maxHueDiff > 0.75 ? Math.min(1, 0.5 + (maxHueDiff / Math.PI) * 0.5) : 0;
    }
    const anchorLabs = recipe.anchors.map((h) => { const rgb = hexToRgb(h); return rgbToOklab(rgb.r, rgb.g, rgb.b); });
    let matchedAnchors = 0, totalCloseness = 0, chromaPenalty = 0;
    if (recipe.lowChroma) {
      const avgChroma = palette.reduce((acc, p) => acc + Math.hypot(p.a, p.b) * p.weight, 0);
      if (avgChroma > 0.06) chromaPenalty = (avgChroma - 0.06) * 4.5;
    }
    for (const anchor of anchorLabs) {
      let minD = Infinity;
      for (const sw of palette) { const d = oklabDistance(anchor, sw); if (d < minD) minD = d; }
      if (minD <= recipe.maxDist) { matchedAnchors++; totalCloseness += 1 - minD / recipe.maxDist; }
    }
    if (matchedAnchors < recipe.minMatchCount) return 0;
    return Math.max(0, Math.min(1, (matchedAnchors / anchorLabs.length) * 0.5 + (totalCloseness / anchorLabs.length) * 0.65 - chromaPenalty));
  }
  function nameColorPoetically(r, g, b) {
    const lab = rgbToOklab(r, g, b), chroma = Math.hypot(lab.a, lab.b);
    const hueDeg = ((Math.atan2(lab.b, lab.a) * 180) / Math.PI + 360) % 360;
    if (chroma < 0.028) {
      if (lab.L > 0.9) return 'Porcelain Glint'; if (lab.L > 0.74) return 'Quicksilver';
      if (lab.L > 0.5) return 'Pewter Mist'; if (lab.L > 0.28) return 'Slate Feather'; return 'Obsidian Wing';
    }
    const tone = lab.L > 0.78 ? 'Pale ' : lab.L < 0.38 ? 'Midnight ' : '';
    if (hueDeg < 28 || hueDeg >= 340) return tone + 'Wax Seal';
    if (hueDeg < 58) return tone + 'Burnished Copper';
    if (hueDeg < 92) return tone + 'Tarnished Brass';
    if (hueDeg < 130) return tone + 'Lichen Gold';
    if (hueDeg < 172) return tone + 'Bottle Glass';
    if (hueDeg < 212) return tone + 'Magpie Teal';
    if (hueDeg < 265) return tone + 'Cobalt Enamel';
    if (hueDeg < 308) return tone + 'Velvet Plum';
    return tone + 'Rose Foil';
  }
  global.MagpieColor = { rgbToOklab, rgbToHex, hexToRgb, oklabDistance, extractPaletteFromImageData, scorePaletteAgainstRgb, scorePaletteAgainstRecipe, nameColorPoetically, NAMED_COLORS, GLINT_RECIPES };
})(window);
