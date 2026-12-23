// Magpie nest: the woven nest itself, the pieces it can be built from, and the turning maths.
// Everything grows from a seed, so a nest looks the same every time it is drawn.
(function (global) {
  'use strict';

  const MIN_SCALE = 0.55;
  const MAX_SCALE = 1.85;
  const SNAP_DEGREES = 4;

  function seeded(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hash(text) {
    let h = 2166136261;
    for (const c of String(text)) h = Math.imul(h ^ c.codePointAt(0), 16777619);
    return h >>> 0;
  }

  // ---- The rim ----
  // An egg-ish oval that fills whatever shape the screen is
  function rimShape(width, height) {
    const thickness = Math.max(46, Math.min(84, Math.min(width, height) * 0.17));
    return { cx: width / 2, cy: height / 2, rx: width / 2 - thickness * 0.42, ry: height / 2 - thickness * 0.74, thickness };
  }

  // A point on the rim, moved outwards by `off` pixels, with the direction the rim runs there
  function rimPoint(rim, t, off = 0) {
    const c = Math.cos(t), s = Math.sin(t), power = 2 / 2.4;
    const x = rim.rx * Math.sign(c) * Math.abs(c) ** power;
    const y = rim.ry * Math.sign(s) * Math.abs(s) ** power;
    // Outward normal of the oval; the rim runs at a right angle to it
    let nx = Math.sign(x) * Math.abs(x / rim.rx) ** 1.4 / rim.rx;
    let ny = Math.sign(y) * Math.abs(y / rim.ry) ** 1.4 / rim.ry;
    const len = Math.hypot(nx, ny) || 1;
    nx /= len; ny /= len;
    return { x: rim.cx + x + nx * off, y: rim.cy + y + ny * off, along: Math.atan2(nx, -ny) };
  }

  // Walks the rim by distance, so nothing bunches up at the ends of a tall screen
  function rimWalk(rim) {
    const STEPS = 720, reached = [0];
    let last = rimPoint(rim, 0);
    for (let i = 1; i <= STEPS; i++) {
      const p = rimPoint(rim, (i / STEPS) * Math.PI * 2);
      reached.push(reached[i - 1] + Math.hypot(p.x - last.x, p.y - last.y));
      last = p;
    }
    const around = reached[STEPS];
    const at = (distance, off) => {
      const d = ((distance % around) + around) % around;
      let lo = 0, hi = STEPS;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (reached[mid] <= d) lo = mid; else hi = mid; }
      const k = (d - reached[lo]) / (reached[hi] - reached[lo] || 1);
      return rimPoint(rim, ((lo + k) / STEPS) * Math.PI * 2, off);
    };
    return { around, at };
  }

  // Where a tapped-in piece goes: lying along the rim, in the barest of a few places tried
  function rimSpot(pieces, width, height, rand = Math.random) {
    const rim = rimShape(width, height), walk = rimWalk(rim);
    let best = null, bestGap = -1;
    for (let i = 0; i < 16; i++) {
      const p = walk.at(rand() * walk.around, (rand() - 0.6) * rim.thickness * 0.5);
      const gap = Math.min(1e6, ...pieces.map((o) => Math.hypot(o.x * width - p.x, o.y * height - p.y)));
      if (gap > bestGap) { best = p; bestGap = gap; }
    }
    return {
      x: Math.max(0.04, Math.min(0.96, best.x / width)),
      y: Math.max(0.04, Math.min(0.96, best.y / height)),
      angle: Math.round(normalAngle((best.along * 180) / Math.PI + (rand() - 0.5) * 44))
    };
  }

  // Rim layers, bottom to top: how many per 100 px of rim, width, length, wander, and bark colours
  const WEAVE = [
    { density: 15, w: [5, 9.5], len: [80, 190], tilt: 0.7, spread: 1.05, tones: ['#2A211B', '#33281F', '#241C18', '#3A2D23'] },
    { density: 15, w: [3.4, 6.5], len: [70, 170], tilt: 0.95, spread: 0.92, tones: ['#4A392B', '#574433', '#42342A', '#5F4A37'] },
    { density: 13, w: [2.2, 4.8], len: [55, 150], tilt: 1.1, spread: 0.8, tones: ['#6E5640', '#80654A', '#5D4937', '#8F7453', '#77604A'] }
  ];
  const STRAW = ['#8E7646', '#A58A52', '#75613C', '#B99C60', '#625136', '#C9AE72'];

  // Every strand of the nest as plain points, so it can be checked without a canvas
  function weave(width, height, seed) {
    const rand = seeded(seed);
    const between = ([a, b]) => a + rand() * (b - a);
    const pick = (list) => list[Math.floor(rand() * list.length)];
    const rim = rimShape(width, height);
    const { around, at } = rimWalk(rim);
    const strands = [];

    const strand = (length, from, to, w, tone, kind, kink) => {
      const middle = rand() * around;
      const points = [];
      const steps = 7;
      for (let i = 0; i <= steps; i++) {
        const k = i / steps;
        const p = at(middle + (k - 0.5) * length, from + (to - from) * k + (rand() - 0.5) * kink);
        points.push({ x: p.x, y: p.y });
      }
      strands.push({ points, w, tone, kind });
    };

    // Soft lining: fine dry grass curling round the bowl, thinner towards the middle
    const lining = Math.round((around / 100) * 62);
    const deep = Math.min(rim.rx, rim.ry) * 0.62;
    for (let i = 0; i < lining; i++) {
      const off = -rim.thickness * 0.3 - deep * rand() ** 1.7;
      strand(40 + rand() * 110, off, off + (rand() - 0.5) * 34, 0.8 + rand() * 1.3, pick(STRAW), 'straw', 2.4);
    }
    for (const layer of WEAVE) {
      const count = Math.round((around / 100) * layer.density);
      for (let i = 0; i < count; i++) {
        const length = between(layer.len);
        const mid = (rand() - 0.5) * rim.thickness * layer.spread;
        const lean = (rand() - 0.5) * layer.tilt * length * 0.55;
        strand(length, mid - lean / 2, mid + lean / 2, between(layer.w), pick(layer.tones), 'twig', 3.4);
      }
    }
    // Strays that poke out of the weave, and a few strands that cross over whatever is tucked in
    for (let i = 0; i < Math.round(around / 44); i++) {
      const start = (rand() - 0.5) * rim.thickness * 0.5;
      const out = (rand() < 0.62 ? 1 : -1) * (24 + rand() * 34);
      strand(34 + rand() * 60, start, start + out, 1.8 + rand() * 2.4, pick(WEAVE[2].tones), 'twig', 2);
    }
    for (let i = 0; i < Math.round(around / 38); i++) {
      const mid = (rand() - 0.5) * rim.thickness * 0.8;
      const lean = (rand() - 0.5) * 46;
      strand(50 + rand() * 80, mid - lean / 2, mid + lean / 2, 2 + rand() * 2.6, pick(WEAVE[2].tones), 'over', 3);
    }
    return { rim, strands };
  }

  // ---- Painting it ----
  // One strand as a tapered sliver, nudged and thinned for its shadow and its lit edge
  function sliver(ctx, points, w, dx, dy) {
    const left = [], right = [];
    for (let i = 0; i < points.length; i++) {
      const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)];
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const k = i / (points.length - 1);
      const half = (w / 2) * (0.45 + 0.55 * Math.sin(Math.PI * Math.min(1, 0.22 + k * 0.78)));
      const nx = (-(b.y - a.y) / len) * half, ny = ((b.x - a.x) / len) * half;
      left.push([points[i].x + nx + dx, points[i].y + ny + dy]);
      right.unshift([points[i].x - nx + dx, points[i].y - ny + dy]);
    }
    ctx.beginPath();
    [...left, ...right].forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.fill();
  }

  function paintStrand(ctx, s) {
    ctx.fillStyle = 'rgba(4, 7, 14, 0.5)';
    sliver(ctx, s.points, s.w + 1.4, 1.2, 2.2);
    ctx.fillStyle = s.tone;
    sliver(ctx, s.points, s.w, 0, 0);
    if (s.w > 2) {
      ctx.fillStyle = 'rgba(240, 218, 178, 0.2)';
      sliver(ctx, s.points, s.w * 0.32, -s.w * 0.12, -s.w * 0.22);
    }
  }

  // back: the nest itself. front: the few strands that lie over anything woven into the rim.
  function paint(back, front, width, height, seed) {
    const ratio = Math.min(2, global.devicePixelRatio || 1);
    const [under, over] = [back, front].map((canvas) => {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      const ctx = canvas.getContext('2d');
      ctx.scale(ratio, ratio);
      return ctx;
    });
    const { rim, strands } = weave(width, height, seed);

    const bowl = (stops, squeeze) => {
      under.save();
      under.translate(rim.cx, rim.cy);
      under.scale(rim.rx * squeeze, rim.ry * squeeze);
      const g = under.createRadialGradient(0, 0, 0, 0, 0, 1);
      stops.forEach(([at, colour]) => g.addColorStop(at, colour));
      under.fillStyle = g;
      under.beginPath();
      under.arc(0, 0, 1, 0, Math.PI * 2);
      under.fill();
      under.restore();
    };

    bowl([[0, '#171310'], [0.6, '#211A14'], [0.86, '#2C2219'], [1, 'rgba(24, 18, 14, 0)']], 1.12);
    strands.filter((s) => s.kind === 'straw').forEach((s) => paintStrand(under, s));
    // The bowl sinks away from the light, which keeps shiny things the brightest things in it
    bowl([[0, 'rgba(9, 13, 24, 0.86)'], [0.5, 'rgba(9, 13, 24, 0.7)'], [0.82, 'rgba(9, 12, 20, 0.34)'], [1, 'rgba(9, 12, 20, 0)']], 1.02);
    strands.filter((s) => s.kind === 'twig').forEach((s) => paintStrand(under, s));
    strands.filter((s) => s.kind === 'over').forEach((s) => paintStrand(over, s));
  }

  // ---- Building pieces ----
  const n1 = (v) => Math.round(v * 10) / 10;

  function wobble(rand, x0, y0, x1, y1, bend) {
    const mx = (x0 + x1) / 2 + (rand() - 0.5) * bend, my = (y0 + y1) / 2 + (rand() - 0.5) * bend;
    return `M${n1(x0)} ${n1(y0)}Q${n1(mx)} ${n1(my)} ${n1(x1)} ${n1(y1)}`;
  }

  // A stick: dark edge, bark, then a lit line along the top
  function stick(d, w, bark, lit) {
    const line = (stroke, width, extra = '') => `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${n1(width)}" stroke-linecap="round" stroke-linejoin="round" ${extra}/>`;
    return line('#1D1612', w + 1.6) + line(bark, w) + line(lit, w * 0.28, `transform="translate(0 ${n1(-w * 0.22)})"`);
  }

  const BARKS = [['#6B523C', '#B4946C'], ['#7D6248', '#C6A67B'], ['#5A4636', '#9C8263'], ['#8A7A68', '#D3C5AF']];

  // plan: what a piece is made of, the same every time for a seed. svg: that plan drawn flat, for the tray and
  // for where there is no 3D. nest3d.js makes solid ones from the same plan. All in the px of its w by h box.
  const pick = (rand, list) => list[Math.floor(rand() * list.length)];
  const twigs = ({ sticks, bark, lit }) => sticks.map(([d, w]) => stick(d, w, bark, lit)).join('');

  const PIECES = {
    twig: {
      label: 'Twig', w: 156, h: 44,
      plan(rand) {
        const [bark, lit] = pick(rand, BARKS);
        const up = rand() < 0.5 ? -1 : 1, fork = 50 + rand() * 50;
        return {
          bark, lit, sticks: [
            [wobble(rand, fork, 22, fork + 30, 22 + up * 15, 8), 3],
            [wobble(rand, fork + 30, 22, fork + 52, 22 - up * 12, 6), 2.4],
            [wobble(rand, 6, 22 + (rand() - 0.5) * 10, 150, 22 + (rand() - 0.5) * 10, 14), 5.2]
          ]
        };
      },
      svg: twigs
    },
    branch: {
      label: 'Branch', w: 226, h: 74,
      plan(rand) {
        const [bark, lit] = pick(rand, BARKS);
        const up = rand() < 0.5 ? -1 : 1, y = 37 + up * 8;
        const knot = { x: 60 + rand() * 30, y };
        return {
          bark, lit, knot, sticks: [
            [wobble(rand, 96, y, 176, y - up * 32, 14), 5.4],
            [wobble(rand, 146, y - up * 19, 160, y - up * 38, 5), 3],
            [wobble(rand, 136, y, 168, y + up * 15, 6), 3.4],
            [wobble(rand, 8, y + (rand() - 0.5) * 8, 218, y + (rand() - 0.5) * 8, 18), 9.6]
          ]
        };
      },
      svg: (p) => twigs(p) + `<ellipse cx="${n1(p.knot.x)}" cy="${n1(p.knot.y)}" rx="4" ry="2.4" fill="#2A201A"/>`
    },
    grass: {
      label: 'Grass', w: 150, h: 60,
      plan(rand) {
        const blades = [];
        for (let i = 0; i < 15; i++) {
          const x = 4 + rand() * 24, tone = pick(rand, STRAW);
          const d = wobble(rand, x, 30 + (rand() - 0.5) * 16, 116 + rand() * 30, 30 + (rand() - 0.5) * 48, 22);
          blades.push([d, 1.5 + rand(), tone]);
        }
        return { blades, tie: 'M62 18Q67 30 61 43' };
      },
      svg: ({ blades, tie }) => blades.map(([d, w, tone]) => `<path d="${d}" fill="none" stroke="#1D1612" stroke-width="3.4" stroke-linecap="round" opacity=".45"/><path d="${d}" fill="none" stroke="${tone}" stroke-width="${n1(w)}" stroke-linecap="round"/>`).join('')
        + `<path d="${tie}" fill="none" stroke="#C9AE72" stroke-width="3" stroke-linecap="round"/>`
    },
    moss: {
      label: 'Moss', w: 104, h: 66,
      plan(rand) {
        const greens = ['#3F5A34', '#4F6E3E', '#64874A', '#7C9F58', '#93B568'], tufts = [];
        for (let i = 0; i < 74; i++) {
          const a = rand() * Math.PI * 2, r = Math.sqrt(rand()), k = i / 74;
          tufts.push({ x: 52 + Math.cos(a) * r * 44, y: 36 - k * 5 + Math.sin(a) * r * 23, r: 5.4 - k * 3.2, tone: greens[Math.min(4, Math.floor(k * 4 + rand() * 1.4))] });
        }
        return { tufts };
      },
      svg: ({ tufts }) => '<ellipse cx="52" cy="38" rx="42" ry="22" fill="#24331F"/>'
        + tufts.map((t) => `<circle cx="${n1(t.x)}" cy="${n1(t.y)}" r="${n1(t.r)}" fill="${t.tone}"/>`).join('')
    },
    leaf: {
      label: 'Leaf', w: 112, h: 58,
      plan(rand) {
        const [edge, face, vein] = pick(rand, [['#6B2F1C', '#B4552B', '#E79A5B'], ['#6D4E14', '#C08A26', '#F0CC74'], ['#2E4526', '#5D7F3F', '#A7C67A'], ['#4C2A22', '#8A4636', '#CC8A70']]);
        return { edge, face, vein, b: (rand() - 0.5) * 10 };
      },
      svg({ edge, face, vein, b }) {
        let veins = '';
        for (let x = 38; x < 88; x += 12) veins += `M${x} 29L${x + 9} ${n1(18 + (x - 38) * 0.08)}M${x} 29L${x + 9} ${n1(40 - (x - 38) * 0.08)}`;
        return `<path d="M22 29C36 ${n1(4 + b)} 78 ${n1(4 - b)} 107 29C78 ${n1(54 - b)} 36 ${n1(54 + b)} 22 29Z" fill="${face}" stroke="${edge}" stroke-width="1.8"/>`
          + `<path d="M22 29C36 ${n1(4 + b)} 78 ${n1(4 - b)} 107 29Z" fill="#fff" opacity=".1"/>`
          + `<path d="M4 ${n1(31 + b * 0.4)}Q14 30 22 29L102 29${veins}" fill="none" stroke="${vein}" stroke-width="1.5" stroke-linecap="round" opacity=".85"/>`;
      }
    },
    feather: {
      label: 'Feather', w: 146, h: 46,
      plan(rand) {
        const [dark, face, sheen, quill] = pick(rand, [['#0E1B30', '#1F6F78', '#5BE0D0', '#DCE9EC'], ['#101B38', '#27509A', '#6FB6F5', '#DCE6F4'], ['#8F8573', '#EDE5D4', '#FFFDF6', '#A89C86']]);
        const c = (rand() - 0.5) * 8, barbs = [];
        for (let x = 44; x < 128; x += 7) barbs.push([x, 12 + rand() * 3, 32 + rand() * 3]);
        return { dark, face, sheen, quill, c, barbs };
      },
      svg: ({ dark, face, sheen, quill, c, barbs }) => `<path d="M28 23C46 ${n1(1 + c)} 104 ${n1(2 - c)} 142 ${n1(20 + c)}C112 ${n1(45 - c)} 52 ${n1(45 + c)} 28 23Z" fill="${face}" stroke="${dark}" stroke-width="1.6"/>`
        + `<path d="M34 21C56 ${n1(5 + c)} 104 ${n1(5 - c)} 134 ${n1(18 + c)}C104 16 60 16 34 21Z" fill="${sheen}" opacity=".38"/>`
        + `<path d="${barbs.map(([x, up, down]) => `M${x} 23L${x + 9} ${n1(up)}M${x} 23L${x + 9} ${n1(down)}`).join('')}" stroke="${dark}" stroke-width="1" opacity=".4"/>`
        + `<path d="M4 25Q60 21 138 ${n1(20 + c)}" fill="none" stroke="${quill}" stroke-width="2" stroke-linecap="round"/>`
    },
    berries: {
      label: 'Berries', w: 126, h: 66,
      plan(rand) {
        const [bark, lit] = pick(rand, BARKS);
        const [skin, dark] = pick(rand, [['#C2263A', '#6E1220'], ['#D9622B', '#7A2E10'], ['#3E56A8', '#1C2A5C']]), fruit = [];
        for (let i = 0; i < 6; i++) fruit.push({ x: 46 + i * 13 + rand() * 5, y: 33 + (i % 2 ? 1 : -1) * (13 + rand() * 7), r: 6 + rand() * 2 });
        return { bark, lit, skin, dark, fruit, sticks: [[wobble(rand, 5, 33, 118, 33, 9), 4]] };
      },
      svg: (p) => `<path d="${p.fruit.map(({ x, y }) => `M${n1(x - 9)} 33L${n1(x)} ${n1(y)}`).join('')}" stroke="${p.bark}" stroke-width="2"/>` + twigs(p)
        + p.fruit.map(({ x, y, r }) => `<circle cx="${n1(x)}" cy="${n1(y)}" r="${n1(r)}" fill="${p.skin}" stroke="${p.dark}" stroke-width="1.4"/><circle cx="${n1(x - r * 0.3)}" cy="${n1(y - r * 0.35)}" r="${n1(r * 0.28)}" fill="#fff" opacity=".8"/>`).join('')
    },
    ribbon: {
      label: 'Ribbon', w: 156, h: 62,
      plan(rand) {
        const [face, back] = pick(rand, [['#D23B4E', '#8A1F30'], ['#F4C430', '#A87B15'], ['#2FA79E', '#176660'], ['#C9D3E2', '#7F8CA3']]);
        return { face, back, s: 12 + rand() * 7 };
      },
      svg({ face, back, s }) {
        const w = 12;
        const top = `M6 31C22 ${n1(31 - s * 1.6)} 40 ${n1(31 - s * 1.6)} 54 31S86 ${n1(31 + s * 1.6)} 102 31S132 ${n1(31 - s * 1.3)} 150 ${n1(27)}`;
        const line = (stroke, width, extra = '') => `<path d="${top}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linejoin="round" ${extra}/>`;
        return line('#1A1216', w + 2, 'opacity=".5" transform="translate(0 2)"') + line(back, w) + line(face, w - 3.4, 'transform="translate(0 -1.4)"')
          + line('#fff', 1.6, 'opacity=".5" transform="translate(0 -4)"');
      }
    }
  };

  function isPiece(kind) {
    return Object.prototype.hasOwnProperty.call(PIECES, kind);
  }

  function piecePlan(kind, seed) {
    const { w, h, plan } = PIECES[kind];
    return { w, h, ...plan(seeded(Number(seed) || 0)) };
  }

  function pieceSvg(kind, seed) {
    const { w, h, svg } = PIECES[kind];
    return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true">${svg(piecePlan(kind, seed))}</svg>`;
  }

  // ---- Turning ----
  // Degrees between -180 and 180, so a turn never winds up
  function normalAngle(degrees) {
    const d = ((degrees % 360) + 540) % 360 - 180;
    return d === -180 ? 180 : d;
  }

  // Straightens a thing that was left almost level or upright
  function snapAngle(degrees) {
    const near = Math.round(degrees / 90) * 90;
    return normalAngle(Math.abs(degrees - near) <= SNAP_DEGREES ? near : degrees);
  }

  function clampScale(scale) {
    return Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale));
  }

  // Two fingers: how far they turned, spread, and carried the thing between them
  function twist(a0, b0, a1, b1) {
    const before = Math.atan2(b0.y - a0.y, b0.x - a0.x), after = Math.atan2(b1.y - a1.y, b1.x - a1.x);
    return {
      turn: normalAngle(((after - before) * 180) / Math.PI),
      zoom: Math.hypot(b1.x - a1.x, b1.y - a1.y) / Math.max(24, Math.hypot(b0.x - a0.x, b0.y - a0.y)),
      dx: (a1.x + b1.x - a0.x - b0.x) / 2,
      dy: (a1.y + b1.y - a0.y - b0.y) / 2
    };
  }

  global.MagpieNest = {
    seeded, hash, rimShape, rimPoint, rimSpot, weave, paint,
    kinds: Object.keys(PIECES), label: (kind) => PIECES[kind].label, isPiece, pieceSvg, piecePlan, STRAW,
    normalAngle, snapAngle, clampScale, twist
  };
})(typeof window !== 'undefined' ? window : globalThis);
