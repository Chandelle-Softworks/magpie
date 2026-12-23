// The nest in the round: the same twigs nest.js weaves and the same building pieces, as solid things lying over
// and under each other in one light, the light the 3D magpie stands in.
// It is seen from above at a slant, and can be turned like something on a table. Lying still it costs nothing:
// it is only drawn when it turns or when somebody builds.
//
//   const view = MagpieNest3D.viewOf({ width, height, yaw, rim })  where things in the nest are on the page
//   const nest3d = MagpieNest3D.create({ onError, onBack });       null without WebGL 2: nest.js paints it flat
//   nest3d.canvas                                                  put this on the page
//   await nest3d.draw(view, seed, pieces)      true once it is on the page, false if a newer one came first
//   nest3d.turn(view, moving)                  the same nest from another side, at once
//   nest3d.sprite(kind, seed, { angle, view })  one loose piece lying flat, lit as if turned by angle
(function (global) {
  'use strict';

  const { PI, min, max, abs, hypot, sin, cos, sqrt, floor, ceil, round } = Math, TAU = PI * 2;
  const KEY = [-0.45, 0.72, 0.62];   // where the light comes from, as seen: magpie3d.js has the same
  const FILL = [0.75, 0.25, 0.55];
  const PAD = 12;                    // px round a loose piece's box, for what sticks out of it
  const MOST_PIXELS = 4.5e6;
  const TILT = 0.84;                 // how far from straight above it is seen, in radians

  const smooth = (v) => { const k = max(0, min(1, v)); return k * k * (3 - 2 * k); };
  const mix = (a, b, k) => a + (b - a) * k;

  /* ---------- the lie of the land, tested without a screen ---------- */

  const rimHeight = (rim) => rim.thickness * 1.25;

  // How high the weave is under a point: a round rim, falling away outside and sloping into the bowl
  function groundAt(rim, x, y) {
    const dx = x - rim.cx, dy = y - rim.cy, from = hypot(dx, dy), high = rimHeight(rim);
    const share = (abs(dx / rim.rx) ** 2.4 + abs(dy / rim.ry) ** 2.4) ** (1 / 2.4);
    if (share < 1e-4) return 0;
    const off = from * (1 - 1 / share);         // px outside the rim's middle line; less than 0 is inside
    if (off > 0) return high * sqrt(max(0, 1 - (off / (rim.thickness * 0.95)) ** 2));
    return high * (1 - smooth(-off / (min(rim.rx, rim.ry) * 0.78))) ** 1.15;
  }

  // From places in the nest (x right, y down as saved, z up, in px of a nest seen from straight above) to places
  // on the page and back. yaw turns it clockwise, in radians. It draws back as its long side comes round.
  // width, height: the nest's own. page: how high the piece of page is that it is seen on; that is as wide as the nest.
  function viewOf({ width, height, page = height, yaw = 0, tilt = TILT, rim }) {
    const c = cos(yaw), s = sin(yaw), ct = cos(tilt), st = sin(tilt), a = width / 2, b = height / 2, q = 2.4 / 1.4;
    const span = (u, v) => ((a * abs(u)) ** q + (b * abs(v)) ** q) ** (1 / q), high = rim && tilt ? rimHeight(rim) : 0;
    // Turned, it leaves her some room at the sides
    const zoom = tilt ? min(1, (mix(1.03, 0.95, min(1, 2 * s * s)) * a) / span(c, s), (0.48 * page) / (span(s, c) * ct + (high * st) / 2)) : 1;
    const cx = a, cy = page / 2 + (high * st * zoom) / 2;
    const view = {
      width, height, page, yaw, tilt, zoom, cx, cy, rim, up: st * zoom,
      // What a flat thing lying there looks like, as the first four numbers of a CSS matrix
      flat: [zoom * c, zoom * s * ct, -zoom * s, zoom * c * ct],
      project(x, y, z = 0) { const dx = x - a, dy = y - b; return { x: cx + zoom * (dx * c - dy * s), y: cy + zoom * ((dx * s + dy * c) * ct - z * st) }; },
      unproject(X, Y, z = 0) { const u = (X - cx) / zoom, v = ((Y - cy) / zoom + z * st) / ct; return { x: a + u * c + v * s, y: b - u * s + v * c }; },
      ground: (x, y) => (rim && tilt ? groundAt(rim, x, y) : 0),
      // The spot on the nest under a point of the page, for something that lies `above` it
      find(X, Y, above = 0) {
        let p = view.unproject(X, Y, above), z = 0;
        for (let i = 0; i < 40; i++) { z += (view.ground(p.x, p.y) - z) * 0.35; p = view.unproject(X, Y, z + above); }
        return p;
      },
      // From what the eye sees (right, up, towards you) to the nest's own directions
      inward([x, y, z]) { const v = y * ct - z * st, w = y * st + z * ct; return [x * c - v * s, x * s + v * c, w]; }
    };
    return view;
  }

  // Points along the "M x y Q x y x y" paths the pieces are planned with
  function along(d, steps) {
    const [x0, y0, mx, my, x1, y1] = d.match(/-?\d+(\.\d+)?/g).map(Number);
    return Array.from({ length: steps + 1 }, (_, i) => {
      const t = i / steps, a = (1 - t) ** 2, b = 2 * t * (1 - t), c = t * t;
      return [a * x0 + b * mx + c * x1, a * y0 + b * my + c * y1];
    });
  }
  const bezier = (a, b, c, d) => (t) => { const u = 1 - t; return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d; };

  // Painted colours to the light's own scale
  const colours = new Map();
  function tint(hex) {
    if (!colours.has(hex)) colours.set(hex, [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2));
    return colours.get(hex);
  }
  const shade = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
  const blend = (a, b, k) => [mix(a[0], b[0], k), mix(a[1], b[1], k), mix(a[2], b[2], k)];

  /* ---------- solid shapes. x right, y down as on the page, z towards you, all in px ---------- */
  function clay() {
    const WIDE = 13, self = { dim: 1 };      // place 3, normal 3, colour 3, then: px along, share round, grain, gloss
    let points = new Float32Array(WIDE * 4096), index = new Uint32Array(3 * 8192), count = 0, corners = 0;
    const put = (x, y, z, nx, ny, nz, c, u, v, grain, gloss) => {
      let i = count * WIDE;
      if (i + WIDE > points.length) { const more = new Float32Array(points.length * 2); more.set(points); points = more; }
      points[i++] = x; points[i++] = -y; points[i++] = z; points[i++] = nx; points[i++] = -ny; points[i++] = nz;
      points[i++] = c[0] * self.dim; points[i++] = c[1] * self.dim; points[i++] = c[2] * self.dim;
      points[i++] = u; points[i++] = v; points[i++] = grain; points[i] = gloss;
      return count++;
    };
    const face = (a, b, c) => {
      if (corners + 3 > index.length) { const more = new Uint32Array(index.length * 2); more.set(index); index = more; }
      index[corners++] = a; index[corners++] = b; index[corners++] = c;
    };

    // A round stick through points, thick(k) px in radius along it. ends: the colour of the broken ends
    function stick(line, thick, sides, c, { grain = 1, gloss = 0.15, ends = null, from = 0 } = {}) {
      const n = line.length - 1, first = count;
      let reached = from;
      for (let i = 0; i <= n; i++) {
        const p = line[i], a = line[max(0, i - 1)], b = line[min(n, i + 1)];
        let tx = b[0] - a[0], ty = b[1] - a[1], tz = b[2] - a[2];
        const len = hypot(tx, ty, tz) || 1; tx /= len; ty /= len; tz /= len;
        const flat = hypot(tx, ty) || 1, sx = -ty / flat, sy = tx / flat;     // sideways, level
        const ux = -tz * sy, uy = tz * sx, uz = tx * sy - ty * sx;            // up from the stick
        if (i) reached += hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1]);
        const r = thick(i / n);
        for (let j = 0; j <= sides; j++) {
          const w = (j / sides) * TAU - PI / 2, cw = cos(w), sw = sin(w);     // the seam is underneath
          const nx = sx * cw + ux * sw, ny = sy * cw + uy * sw, nz = uz * sw;
          put(p[0] + nx * r, p[1] + ny * r, p[2] + nz * r, nx, ny, nz, c, reached, j / sides, grain, gloss);
        }
        if (i) for (let j = 0, k = first + i * (sides + 1); j < sides; j++) { face(k + j, k + j + 1, k + j - sides - 1); face(k + j + 1, k + j - sides, k + j - sides - 1); }
      }
      for (const [i, j] of [[0, 1], [n, n - 1]]) {
        const p = line[i], q = line[j], d = hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) || 1, r = thick(i / n) * 0.35;
        const nx = (p[0] - q[0]) / d, ny = (p[1] - q[1]) / d, nz = (p[2] - q[2]) / d;
        const tip = put(p[0] + nx * r, p[1] + ny * r, p[2] + nz * r, nx, ny, nz, ends || c, 0, 0, 0, 0.1), ring = count;
        for (let k = 0; k <= sides; k++) {
          const e = (first + i * (sides + 1) + k) * WIDE;
          put(points[e], -points[e + 1], points[e + 2], nx, ny, nz, ends || c, 0, 0, 0, 0.1);
          if (k) face(tip, ring + k - 1, ring + k);
        }
      }
    }

    // A thin thing: point(u, v) gives its shape and paint(u, v) its colour. Its normals come from its shape.
    function sheet(across, down, point, paint, { grain = 0, gloss = 0.2 } = {}) {
      const first = count, e = 0.004;
      for (let i = 0; i <= across; i++) for (let j = 0; j <= down; j++) {
        const u = i / across, v = j / down, p = point(u, v), a = point(min(1, u + e), v), b = point(max(0, u - e), v), c = point(u, min(1, v + e)), d = point(u, max(0, v - e));
        const ax = a[0] - b[0], ay = a[1] - b[1], az = a[2] - b[2], bx = c[0] - d[0], by = c[1] - d[1], bz = c[2] - d[2];
        let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
        const len = (hypot(nx, ny, nz) || 1) * (nz < 0 ? -1 : 1);
        put(p[0], p[1], p[2], nx / len, ny / len, len === 1 ? 1 : nz / len, paint(u, v, p), u * 100, v, grain, gloss);
        if (i && j) { const k = first + i * (down + 1) + j; face(k, k - 1, k - down - 2); face(k, k - down - 2, k - down - 1); }
      }
    }

    function ball(x, y, z, r, c, { gloss = 0.2, grain = 0, round: n = 8, squash = 1 } = {}) {
      const first = count, rings = max(4, round(n * 0.6));
      for (let i = 0; i <= rings; i++) for (let j = 0; j <= n; j++) {
        const a = (i / rings) * PI * 0.72, b = (j / n) * TAU, nx = sin(a) * cos(b), ny = sin(a) * sin(b), nz = cos(a);
        put(x + nx * r, y + ny * r, z + nz * r * squash, nx, ny, nz, c, nx * 9 + x, ny * 0.5 + 0.5, grain, gloss);
        if (i && j) { const k = first + i * (n + 1) + j; face(k, k - 1, k - n - 2); face(k, k - n - 2, k - n - 1); }
      }
    }

    return Object.assign(self, { stick, sheet, ball, parts: () => ({ points: points.slice(0, count * WIDE), index: index.slice(0, corners) }) });
  }

  /* ---------- the woven nest ---------- */
  // What lies how high above the ground: the weave's layers, then the pieces, then the few strands that hold them in
  const LIFT = { straw: 1, twig: 3, piece: 21, over: 33 };

  // Hands back in between, so that the page can go on while a few thousand twigs are laid
  function* buildNest(Nest, width, height, seed) {
    const { rim, strands } = Nest.weave(width, height, seed), rand = Nest.seeded(seed ^ 0x51ED), earthwork = clay(), high = rimHeight(rim);
    // In patches, so that a change in one place only needs the twigs around it
    const patches = new Map(), patch = ([x, y]) => {
      const id = `${floor(x / 150)} ${floor(y / 150)}`;
      if (!patches.has(id)) patches.set(id, clay());
      return patches.get(id);
    };
    const deepen = (z) => mix(0.2, 1, smooth(z / (high * 0.85)));    // the bowl sinks away, so shiny things stay the brightest
    // Packed earth and old grass under it all
    const earth = tint('#2C2219');
    earthwork.sheet(96, 22, (u, v) => {
      const p = Nest.rimPoint(rim, u * TAU, rim.thickness * 0.12), x = mix(rim.cx, p.x, v), y = mix(rim.cy, p.y, v);
      return [x, y, groundAt(rim, x, y) - 7];
    }, (u, v, p) => shade(earth, deepen(p[2] + 7)), { grain: 1, gloss: 0 });

    // Dry grass strewn over the floor, every which way
    for (let i = round((rim.rx * rim.ry) / 44); i > 0; i--) {
      if (i % 40 === 0) yield;
      const a = rand() * TAU, far = sqrt(rand()) * 0.8, x = rim.cx + cos(a) * far * rim.rx, y = rim.cy + sin(a) * far * rim.ry;
      const way = rand() * PI, long = 18 + rand() * 40, bend = (rand() - 0.5) * 26, up = rand() * 7, r = 0.45 + rand() * 0.55, tone = Nest.STRAW[floor(rand() * Nest.STRAW.length)];
      patch([x, y]).stick(Array.from({ length: 5 }, (_, j) => {
        const k = j / 4 - 0.5, b = bend * (0.25 - k * k), px = x + cos(way) * long * k - sin(way) * b, py = y + sin(way) * long * k + cos(way) * b;
        return [px, py, groundAt(rim, px, py) - 6 + up + (rand() - 0.5) * 1.5];
      }), (k) => r * (1.05 - 0.6 * k), 4, shade(tint(tone), mix(0.1, 0.3, rand()) + 0.3 * smooth(groundAt(rim, x, y) / high)), { from: rand() * 900, grain: 0.25, gloss: 0.05 });
    }

    const twigs = strands.filter((s) => s.kind === 'twig').length;
    let laid = 0, n = 0;
    for (const s of strands) {
      if (++n % 30 === 0) yield;
      const straw = s.kind === 'straw';
      const pile = straw ? rand() * 5 : s.kind === 'over' ? 0 : (laid++ / twigs) * 13 + rand() * 4;
      const lean = (rand() - 0.5) * (straw ? 5 : 11), bow = straw ? rand() * 4 : 2 + rand() * 4, last = s.points.length - 1;
      const points = s.points.map((p, i) => {
        const k = i / last;
        return [p.x, p.y, groundAt(rim, p.x, p.y) + LIFT[s.kind] + pile + lean * (k - 0.5) + bow * sin(k * PI) + s.w / 2];
      });
      // Outside its ground a stray would drop to the page; it was pushed in there, so it keeps its height
      for (let i = 1; i <= last; i++) points[i][2] = max(points[i][2], points[i - 1][2] - 9);
      for (let i = last - 1; i >= 0; i--) points[i][2] = max(points[i][2], points[i + 1][2] - 9);
      const mid = points[last >> 1], c = shade(tint(s.tone), deepen(mid[2] - 4) * mix(0.85, 1.25, rand())), r = s.w / 2, knot = rand();
      patch(mid).stick(points, straw
        ? (k) => r * (1.05 - 0.6 * k)
        : (k) => r * (0.55 + 0.5 * sin(PI * min(1, 0.22 + k * 0.78))) * (1 + 0.22 * max(0, 1 - abs(k - knot) * 9)),
      straw ? 4 : s.w > 4 ? 8 : 6, c, { from: rand() * 900, grain: straw ? 0.25 : 1, gloss: straw ? 0.3 : 0.14, ends: straw ? null : shade(tint('#A98A62'), deepen(mid[2])) });
    }
    return { patches: [earthwork, ...patches.values()].map((one) => one.parts()), rim };
  }

  /* ---------- building pieces ---------- */
  // place(x, y, z): from the piece's own box to where it lies. scale: how much bigger that is.
  const taper = (r, rand, thin = 0.6) => { const a = rand() * 9, b = rand(); return (k) => r * mix(1.08, thin, k) * (1 + 0.07 * sin(k * 17 + a)) * (1 + 0.2 * max(0, 1 - abs(k - b) * 11)); };

  const SOLID = {
    twig(out, p, place, scale, rand) {
      const stem = along(p.sticks[p.sticks.length - 1][0], 40);
      const off = (x, y) => stem.reduce((a, b) => (abs(b[0] - x) < abs(a[0] - x) ? b : a))[1] - y;   // how far the stem is from where a shoot was planned
      const shoots = p.sticks.map(([d]) => along(d, 7)[0]), nudge = shoots.map(([x, y], i) => (i === 1 ? off(...shoots[0]) : off(x, y)));
      p.sticks.forEach(([d, w], i) => {
        const main = i === p.sticks.length - 1, rise = main ? 0 : 5 + rand() * 5, c = blend(tint(p.bark), tint(p.lit), 0.22);
        const lift = i === 1 ? 7 : 0;      // the side shoot's own shoot starts where that ends
        out.stick(along(d, main ? 14 : 7).map(([x, y], k, all) => place(x, main ? y : y + nudge[i], w / 2 + 1 + lift + (main ? sin((k / (all.length - 1)) * PI) * 2 : (rise * k) / (all.length - 1)))),
          taper((w / 2) * 1.12 * scale, rand, main ? 0.55 : 0.35), 12, c, { from: rand() * 900, ends: tint(p.lit) });
      });
      if (p.knot) { const [x, y, z] = place(p.knot.x, p.knot.y + off(p.knot.x, p.knot.y) + 0.5, 9.4); out.ball(x, y, z, 3 * scale, tint('#2A201A'), { grain: 1, gloss: 0, squash: 0.5 }); }
    },
    grass(out, p, place, scale, rand) {
      const middle = 64;
      for (const [d, w, tone] of p.blades) {
        const up = rand() * 5, end = rand() * 9;
        out.stick(along(d, 12).map(([x, y]) => {
          const loose = min(1, abs(x - middle) / 60);     // tied in the middle, springing apart at the ends
          return place(x, mix(30 + (y - 30) * 0.55, y, loose), 2.5 + mix(up * 0.8, up + end, loose * loose));
        }), (k) => (w / 2) * 1.15 * scale * mix(1, 0.35, k), 5, shade(tint(tone), mix(0.8, 1.2, rand())), { from: rand() * 900, grain: 0.3, gloss: 0.3 });
      }
      for (const dx of [-1.4, 1.2]) out.stick(Array.from({ length: 11 }, (_, i) => {
        const a = (i / 10) * PI; return place(64.5 + dx + sin(a) * 1.6, 30.5 - cos(a) * 9.5, 1.5 + sin(a) * 9);
      }), () => 1.15 * scale, 6, tint('#C9AE72'), { grain: 0.4, gloss: 0.3 });
    },
    moss(out, p, place, scale, rand) {
      const dome = (x, y) => 11 * sqrt(max(0, 1 - ((x - 52) / 48) ** 2 - ((y - 35) / 27) ** 2));
      out.sheet(28, 10, (u, v) => {
        const x = 52 + cos(u * TAU) * 41 * v, y = 35 + sin(u * TAU) * 21 * v;
        return place(x, y, dome(x, y) * 0.8);
      }, () => tint('#24331F'), { grain: 0.6, gloss: 0 });
      for (const t of p.tufts) {
        const [x, y, z] = place(t.x, t.y, dome(t.x, t.y) * 0.9 - t.r * 0.4 + 2);
        out.ball(x, y, z, t.r * 1.25 * scale, shade(tint(t.tone), 0.62), { gloss: 0, grain: 0.6 });
        for (let i = 0; i < 9; i++) {       // little shoots, leaning every way
          const a = rand() * TAU, r = t.r * (0.3 + rand() * 0.9), lean = 1.2 + rand() * 2.6, x0 = t.x + cos(a) * r, y0 = t.y + sin(a) * r, z0 = dome(x0, y0) + 1, tall = 2.6 + rand() * 3;
          out.stick([place(x0, y0, z0), place(x0 + cos(a) * lean * 0.4, y0 + sin(a) * lean * 0.4, z0 + tall * 0.6), place(x0 + cos(a) * lean, y0 + sin(a) * lean, z0 + tall)],
            (k) => (0.85 - 0.6 * k) * scale, 4, shade(tint(t.tone), mix(0.8, 1.35, rand())), { gloss: 0.12, grain: 0 });
        }
      }
    },
    leaf(out, p, place, scale, rand) {
      const { b } = p, X = bezier(22, 36, 78, 107), top = bezier(29, 4 + b, 4 - b, 29), low = bezier(29, 54 + b, 54 - b, 29);
      const face = tint(p.face), edge = tint(p.edge), vein = tint(p.vein), bend = 5 + rand() * 5, twist = (rand() - 0.5) * 8;
      const ribs = (u, side) => { const r = (u * 7.2 - side * 1.15) % 1, k = abs(((r + 1) % 1) - 0.5) * 2; return k; };    // 1 on a side vein, 0 between two
      out.sheet(84, 30, (u, v) => {
        const side = abs(v - 0.5) * 2, y = mix(top(u), low(u), v);
        return place(X(u), y, 2 + 6.5 * side ** 1.5 * sin(PI * min(1, u * 1.1)) + bend * (u - 0.5) ** 2 * 4 + twist * (u - 0.4) * (v - 0.5) * 2 - 0.9 * ribs(u, side) * side + 0.5 * sin(u * 23 + v * 9));
      }, (u, v) => {
        const side = abs(v - 0.5) * 2, r = ribs(u, side), line = max(smooth((r - 0.86) / 0.14) * 0.7, smooth(1 - side * 11));
        return blend(blend(face, edge, max(smooth((side - 0.72) / 0.28) * 0.75, 0.3 * (0.5 + 0.5 * sin(u * 31 + v * 13) * sin(v * 17 - u * 9)))), vein, line * 0.8);
      }, { gloss: 0.35, grain: 0.15 });
      out.stick([[4, 31 + b * 0.4, 7], [13, 30, 4], [22, 29, 3], [60, 29, 2.2], [98, 29, 3.4]].map((q) => place(...q)), (k) => mix(1.25, 0.45, k) * scale, 7, shade(vein, 0.85), { grain: 0.3, gloss: 0.2 });
    },
    feather(out, p, place, scale, rand) {
      const { c } = p, face = tint(p.face), dark = tint(p.dark), sheen = tint(p.sheen);
      const X = bezier(28, 46, 104, 142), top = bezier(23, 1 + c, 2 - c, 20 + c), low = bezier(23, 45 + c, 45 - c, 20 + c);
      const middle = (u) => mix(24, 20 + c, u), arch = 7 + rand() * 4, gap = 0.35 + rand() * 0.4, gapSide = rand() < 0.5 ? 0 : 1;
      out.sheet(120, 24, (u, v) => {
        const up = v < 0.5, side = abs(v - 0.5) * 2, split = (up ? 0 : 1) === gapSide ? max(0, 1 - abs(u - gap - side * 0.05) * 60) * side : 0;
        const y = mix(middle(u), up ? top(u) : low(u), side * (1 - split * 0.55) * (1 + 0.025 * sin(u * 190)));
        return place(X(u) + side * 3, y, 2.4 + arch * sin(u * PI * 0.9) - 3.6 * side * side + 0.35 * sin((u * 118 - side * 9) * 1.9));
      }, (u, v) => {
        const side = abs(v - 0.5) * 2, barb = 0.5 + 0.5 * sin((u * 118 - side * 9) * 1.9);
        const base = blend(face, sheen, 0.42 * smooth(1 - abs(side - 0.45) * 1.8) * (v < 0.5 ? 1 : 0.5));
        return blend(base, dark, min(0.85, 0.28 * barb + 0.5 * smooth((side - 0.8) / 0.2) + 0.45 * smooth((u - 0.82) / 0.18)));
      }, { gloss: 0.7, grain: 0 });
      out.stick([[4, 25], [28, 23.6], [60, middle(0.3)], [100, middle(0.65)], [136, middle(0.97)]].map(([x, y]) => place(x, y, 3.2 + arch * sin(max(0, (x - 28) / 114) * PI * 0.9))), (k) => mix(1.35, 0.4, k) * scale, 8, tint(p.quill), { grain: 0, gloss: 0.6 });
    },
    berries(out, p, place, scale, rand) {
      SOLID.twig(out, p, place, scale, rand);
      for (const f of p.fruit) {
        const x0 = f.x - 9, high = 5 + rand() * 4;
        out.stick([place(x0, 33, 4), place(mix(x0, f.x, 0.5), mix(33, f.y, 0.45), high + 4), place(f.x, f.y, high + 2)], () => 0.95 * scale, 6, tint(p.bark), { grain: 0.4 });
        const [x, y, z] = place(f.x, f.y, high);
        out.ball(x, y, z, f.r * scale, blend(tint(p.skin), tint(p.dark), rand() * 0.35), { gloss: 1.5, round: 20 });
        const [ex, ey, ez] = place(f.x + f.r * 0.45, f.y + f.r * 0.4, high + f.r * 0.72);
        out.ball(ex, ey, ez, 1.3 * scale, tint('#1D1612'), { gloss: 0, squash: 0.6 });
      }
    },
    ribbon(out, p, place, scale, rand) {
      const { s } = p, face = tint(p.face), back = tint(p.back), turn = rand() * 1.5;
      // The three bends of the flat one, end to end
      const bends = [[6, 31, 22, 31 - s * 1.6, 40, 31 - s * 1.6, 54, 31], [54, 31, 68, 31 + s * 1.6, 86, 31 + s * 1.6, 102, 31], [102, 31, 118, 31 - s * 1.6, 132, 31 - s * 1.3, 150, 27]]
        .map((q) => [bezier(q[0], q[2], q[4], q[6]), bezier(q[1], q[3], q[5], q[7])]);
      const line = (u) => { const k = min(2.9999, max(0, u) * 3), i = floor(k); return [bends[i][0](k - i), bends[i][1](k - i)]; };
      const tilt = (u) => 1.05 * sin(u * TAU * 1.5 + turn);
      out.sheet(90, 8, (u, v) => {
        const [x, y] = line(u), a = line(u - 0.01), b = line(u + 0.01), len = hypot(b[0] - a[0], b[1] - a[1]) || 1, w = (v - 0.5) * 14, t = tilt(u);
        return place(x - ((b[1] - a[1]) / len) * w * cos(t), y + ((b[0] - a[0]) / len) * w * cos(t), 8 + 4 * sin(u * TAU * 1.5 + turn + 1) + w * sin(t));
      }, (u, v) => blend(face, back, smooth(-sin(u * TAU * 1.5 + turn) * 0.8) * 0.7 + (abs(v - 0.5) > 0.43 ? 0.3 : 0)), { gloss: 1, grain: 0 });
    }
  };
  SOLID.branch = SOLID.twig;
  const STIFF = new Set(['twig', 'branch', 'berries']);    // these keep their shape; the rest drape over what they lie on

  const DEPTH_OF_COLOUR = { twig: 0.8, branch: 0.8, grass: 0.75, moss: 0.72, leaf: 0.55, feather: 0.42, berries: 0.62, ribbon: 0.46 };
  function addPiece(Nest, out, piece, land, lift) {
    out.dim = DEPTH_OF_COLOUR[piece.kind];
    const plan = Nest.piecePlan(piece.kind, piece.seed), scale = piece.scale ?? 1, a = ((piece.angle ?? 0) * PI) / 180, ca = cos(a), sa = sin(a);
    const spot = (x, y) => { const dx = (x - plan.w / 2) * scale, dy = (y - plan.h / 2) * scale; return [piece.px + dx * ca - dy * sa, piece.py + dx * sa + dy * ca]; };
    let under = (x, y) => land(x, y);
    if (STIFF.has(piece.kind)) {
      // Rests on the two highest things it touches
      const [l, m, r] = [0.12, 0.5, 0.88].map((k) => land(...spot(plan.w * k, plan.h / 2)));
      const slope = (r - l) / 0.76, middle = max(m, (l + r) / 2);
      under = (x, y, k) => middle + slope * (k - 0.5);
    }
    const place = (x, y, z) => { const [px, py] = spot(x, y); return [px, py, under(px, py, x / plan.w) + lift + z * scale]; };
    SOLID[piece.kind](out, plan, place, scale, Nest.seeded((Number(piece.seed) || 0) ^ 0xA11CE));
  }

  // One piece as it lies on bare ground, and how far up the weave holds it. The last one put in lies on top.
  function buildPiece(Nest, piece, rim) {
    const out = clay();
    addPiece(Nest, out, piece, (x, y) => groundAt(rim, x, y), 0);
    return out.parts();
  }
  const liftOf = (piece, i, rim) => mix(5, LIFT.piece, smooth((groundAt(rim, piece.px, piece.py) / rimHeight(rim)) * 1.6)) + (piece.kind === 'berries' ? 7 : 0) + min(9, i * 0.7);

  /* ---------- light ---------- */
  const COMMON = /* glsl */`
precision highp float;
uniform vec3 uKey,uFillAt,uEye;
uniform vec4 uPage;            // the part of the page in view: left, top, width, height
uniform float uCeiling;
uniform float uBias;
uniform float uReach;          // how soft a shadow's edge is
uniform mat4 uShadowM;
uniform highp sampler2D tShadow,tHigh;
float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
varying vec3 vW,vN,vC;
varying vec4 vM;
`;
  const VERTEX = COMMON + /* glsl */`
invariant gl_Position;
attribute vec3 aColour;
attribute vec4 aStuff;
void main(){vW=(modelMatrix*vec4(position,1.)).xyz;vN=normal;vC=aColour;vM=aStuff;gl_Position=projectionMatrix*viewMatrix*vec4(vW,1.);}`;
  const FRAGMENT = COMMON + /* glsl */`
float lit(vec3 w,vec3 N){
  vec4 p=uShadowM*vec4(w+N*.7+uKey*.5,1.);vec3 s=p.xyz*.5+.5;
  if(s.x<.001||s.y<.001||s.x>.999||s.y>.999)return 1.;
  float r=0.,a=.6;
  for(int i=0;i<20;i++){float k=(float(i)+.5)/20.,t=a+float(i)*2.39996;
    r+=step(s.z-uBias,textureLod(tShadow,s.xy+vec2(cos(t),sin(t))*sqrt(k)*uReach,0.).r);}
  return r/20.;}
// How much of the sky a spot sees, from how high its surroundings stand
float open(vec3 w,float grain){
  float o=0.,a=grain*6.2832;
  for(int i=0;i<28;i++){float k=(float(i)+.5)/28.,t=a+float(i)*2.39996,d=2.+k*k*34.;
    vec2 q=w.xy+vec2(cos(t),sin(t))*d;
    float z=(1.-textureLod(tHigh,vec2((q.x-uPage.x)/uPage.z,1.+(q.y+uPage.y)/uPage.w),0.).r)*uCeiling-20.;
    o+=clamp((z-w.z-.6)/(d*1.1),0.,1.);}
  return 1.-o/28.;}
void main(){
  vec3 V=uEye,N=normalize(vN);if(dot(N,V)<0.)N=-N;
  float grain=h21(gl_FragCoord.xy);
  vec3 alb=vC;
  // Bark: long cracks and scales, felt by the light as well as seen
  float bark=vn(vec2(vM.x*.16,vM.y*15.))*.6+vn(vec2(vM.x*.55+9.,vM.y*31.))*.4;
  float ringy=smoothstep(.80,.97,vn(vec2(vM.x*.31,vM.y*2.+4.)));
  if(vM.z>0.){
    alb*=mix(1.,.42+1.12*bark,vM.z)*(1.-.35*ringy*vM.z);
    vec3 dx=dFdx(vW),dy=dFdy(vW),a=cross(dy,N),b=cross(N,dx);float det=dot(dx,a),h=bark*vM.z*1.1;
    if(abs(det)>1e-6)N=normalize(abs(det)*N-sign(det)*(clamp(dFdx(h),-.6,.6)*a+clamp(dFdy(h),-.6,.6)*b));
  }
  vec3 fill=uFillAt;
  float sh=lit(vW,normalize(vN)*sign(dot(vN,V)+1e-4)),ao=open(vW,grain);ao*=ao;
  float nl=max(dot(N,uKey),0.),nf=max(dot(N,fill)*.75+.25,0.);
  vec3 key=vec3(3.3,3.05,2.7),cool=vec3(.62,.76,.98);
  vec3 c=alb*(key*nl*sh*mix(.55,1.,ao)+cool*nf*.62*ao+vec3(.24,.28,.35)*ao);
  float g=vM.w,pw=mix(12.,70.,clamp(g,0.,1.));
  vec3 H=normalize(uKey+V),Hf=normalize(fill+V);
  c+=(mix(vec3(1.),alb*3.,.35))*g*(key*pow(max(dot(N,H),0.),pw)*sh*.22+cool*pow(max(dot(N,Hf),0.),pw)*.10*ao);
  c=clamp((c*(2.51*c+.03))/(c*(2.43*c+.59)+.14),0.,1.);
  gl_FragColor=vec4(pow(c,vec3(1./2.2)),1.);}`;

  /* ---------- drawing ---------- */
  function create({ onError = (e) => console.warn('No 3D nest:', e), onBack = null } = {}) {
    const THREE = global.THREE, Nest = global.MagpieNest;
    if (!THREE || !Nest) return null;
    let R;
    try { R = new THREE.WebGLRenderer({ alpha: true, antialias: true, premultipliedAlpha: true }); } catch { return null; }
    if (!R.capabilities.isWebGL2) { R.dispose(); return null; }
    R.outputColorSpace = THREE.LinearSRGBColorSpace; R.setClearColor(0, 0); R.autoClear = false;
    const gl = R.getContext(), CEILING = 260, BEYOND = 60, SHADOW = min(2048, R.capabilities.maxTextureSize);
    const vec = (v) => new THREE.Vector3(...v).normalize();
    const uniforms = {
      uKey: { value: vec(KEY) }, uFillAt: { value: vec(FILL) }, uEye: { value: vec([0, 0, 1]) }, uPage: { value: new THREE.Vector4() }, uCeiling: { value: CEILING },
      uShadowM: { value: new THREE.Matrix4() }, tShadow: { value: null }, tHigh: { value: null }, uReach: { value: 0 }, uBias: { value: 0 }
    };
    const paint = new THREE.ShaderMaterial({ uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT, side: THREE.DoubleSide, depthFunc: THREE.EqualDepth, depthWrite: false });
    const plain = new THREE.ShaderMaterial({ uniforms, vertexShader: VERTEX, fragmentShader: COMMON + 'void main(){gl_FragColor=vec4(1.);}', side: THREE.DoubleSide });
    // Only fills in what is in front, for the light to be worked out where it shows
    const front = new THREE.ShaderMaterial({ uniforms, vertexShader: VERTEX, fragmentShader: COMMON + 'void main(){gl_FragColor=vec4(1.);}', side: THREE.DoubleSide, colorWrite: false });
    // Turns a loose piece's picture the right way up and its see-through edges into what a canvas wants
    const flip = new THREE.ShaderMaterial({
      uniforms: { t: { value: null } }, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
      vertexShader: 'varying vec2 u;void main(){u=vec2(uv.x,1.-uv.y);gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader: 'uniform sampler2D t;varying vec2 u;void main(){vec4 c=texture2D(t,u);gl_FragColor=c.a>0.?vec4(c.rgb/c.a,c.a):vec4(0.);}'
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), flip); quad.frustumCulled = false;
    const last = new THREE.Scene(); last.add(quad);
    const anywhere = new THREE.OrthographicCamera(0, 1, 0, -1, 0, CEILING);

    const depth = (w, h) => {
      const t = new THREE.WebGLRenderTarget(w, h, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
      t.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
      return t;
    };
    const drop = (t) => { if (t) { t.depthTexture?.dispose(); t.dispose(); } };
    function solid({ points, index }) {
      const g = new THREE.BufferGeometry(), all = new THREE.InterleavedBuffer(points, 13), set = (name, n, from) => g.setAttribute(name, new THREE.InterleavedBufferAttribute(all, n, from));
      set('position', 3, 0); set('normal', 3, 3); set('aColour', 3, 6); set('aStuff', 4, 9);
      g.setIndex(new THREE.BufferAttribute(index, 1));
      return new THREE.Mesh(g, paint);
    }
    function render(target, scene, cam, material) {
      R.setRenderTarget(target);
      if (material) R.clear();
      scene.overrideMaterial = material;
      R.render(scene, cam);
    }

    // How high everything stands in a box of the nest, from straight above. Stays true while the nest turns.
    function heights(scene, [x, y, w, h], target) {
      const above = new THREE.OrthographicCamera(x, x + w, -y, -y - h, 0, CEILING); above.position.z = CEILING - 20; above.updateMatrixWorld();
      render(target, scene, above, plain);
      return above;
    }
    // What the light sees, in a square that fits the box from any side
    function shadows(scene, [x, y, w, h], target, key) {
      const far = hypot(w, h) / 2 + 40, sun = new THREE.OrthographicCamera(-far, far, far, -far, 0, far * 2 + 400), c = new THREE.Vector3(x + w / 2, -y - h / 2, 40);
      sun.position.copy(c).addScaledVector(key, far + 200); sun.up.set(0, abs(key.z) > 0.99 ? 1 : 0, abs(key.z) > 0.99 ? 0 : 1); sun.lookAt(c); sun.updateMatrixWorld();
      render(target, scene, sun, plain);
      uniforms.uShadowM.value.multiplyMatrices(sun.projectionMatrix, sun.matrixWorldInverse);
      uniforms.uBias.value = 1.1 / (sun.far - sun.near); uniforms.uReach.value = 0.65 / far;
    }
    function lamps(inward) {
      uniforms.uKey.value.set(...inward(KEY)).normalize(); uniforms.uFillAt.value.set(...inward(FILL)).normalize(); uniforms.uEye.value.set(...inward([0, 0, 1])).normalize();
    }

    /* ---- the nest on the page ---- */
    const scene = new THREE.Scene(), laid = new Map(), eye = new THREE.OrthographicCamera();
    scene.matrixWorldAutoUpdate = false; eye.matrixAutoUpdate = eye.matrixWorldAutoUpdate = false;
    let woven = null, turn = 0, high = null, shadow = null, box = null, stirred = true, seen = null;
    const clear = () => {
      for (const m of [...laid.values(), ...(woven ? woven.meshes : [])]) m.geometry.dispose();
      laid.clear(); scene.clear(); woven = seen = null; stirred = true;
    };
    function look(v) {
      const { width: w, height: h, page, zoom, cx, cy, yaw, tilt } = v, D = w + h + 300, c = cos(yaw), s = sin(yaw), ct = cos(tilt), st = sin(tilt), x = w / 2, y = -h / 2;
      eye.matrixWorldInverse.set(
        c, s, 0, -c * x - s * y,
        -s * ct, c * ct, st, s * ct * x - c * ct * y,
        s * st, -c * st, ct, -s * st * x + c * st * y - D,
        0, 0, 0, 1);
      eye.matrixWorld.copy(eye.matrixWorldInverse).invert();
      Object.assign(eye, { left: -cx / zoom, right: (w - cx) / zoom, top: cy / zoom, bottom: (cy - page) / zoom, near: 1, far: D * 2 }); eye.updateProjectionMatrix();
    }

    // Sharp when it lies still. Turning, it may give up some of that to keep up with the finger.
    let warm = false, ease = 1, before = 0, slow = 0, ran = 0;
    function show(v, moving = false) {
      const now = performance.now(), ms = now - before; before = now;
      if (moving && ms < 200) { slow += ms; if (++ran === 10) { if (slow / ran > 24) ease = max(0.4, ease * 0.65); slow = ran = 0; } } else slow = ran = 0;
      const { width: w, height: h } = v, full = min(2.5, max(1, global.devicePixelRatio || 1), sqrt(MOST_PIXELS / (w * v.page))), ratio = full * (moving ? ease : 1);
      const W = round(w * ratio), H = round(v.page * ratio);
      if (R.domElement.width !== W || R.domElement.height !== H) R.setSize(W, H, false);
      const size = [-BEYOND, -BEYOND, w + BEYOND * 2, h + BEYOND * 2];
      if (!high || high.width !== round(size[2]) || high.height !== round(size[3])) { drop(high); high = depth(round(size[2]), round(size[3])); stirred = true; }
      if (!shadow) shadow = depth(SHADOW, SHADOW);
      uniforms.tShadow.value = uniforms.tHigh.value = null;
      lamps(v.inward);
      if (stirred) heights(scene, size, high);
      if (stirred || !seen || seen.yaw !== v.yaw || seen.tilt !== v.tilt) shadows(scene, size, shadow, uniforms.uKey.value);
      stirred = false; box = size; seen = v;
      uniforms.uPage.value.set(...box); uniforms.tShadow.value = shadow.depthTexture; uniforms.tHigh.value = high.depthTexture;
      look(v);
      render(null, scene, eye, front);
      render(null, scene, eye, null);
    }

    async function draw(v, seed, pieces, latest = () => v) {
      const { width: w, height: h } = v, mine = ++turn, key = `${w}x${h} ${seed}`, stale = () => mine !== turn;
      await ready;
      if (stale()) return false;
      if (gl.isContextLost()) throw new Error('no graphics just now');
      if (!woven || woven.key !== key) {
        const building = buildNest(Nest, w, h, seed);
        let step = building.next(), since = performance.now();
        while (!step.done) {
          if (performance.now() - since > 9) { await new Promise((r) => setTimeout(r)); if (stale()) return false; since = performance.now(); }
          step = building.next();
        }
        clear();
        woven = { key, rim: step.value.rim, meshes: step.value.patches.map(solid) };
        scene.add(...woven.meshes);
      }
      const now = new Set();
      pieces.forEach((p, i) => {
        const piece = { ...p, px: (p.x ?? 0.5) * w, py: (p.y ?? 0.5) * h }, id = JSON.stringify([p.kind, p.seed, p.x, p.y, p.angle, p.scale]);
        if (now.has(id)) return;
        now.add(id);
        if (!laid.has(id)) { laid.set(id, solid(buildPiece(Nest, piece, woven.rim))); scene.add(laid.get(id)); }
        const mesh = laid.get(id);
        mesh.position.z = liftOf(piece, i, woven.rim); mesh.updateMatrixWorld(true);
      });
      for (const [id, m] of laid) if (!now.has(id)) { m.geometry.dispose(); scene.remove(m); laid.delete(id); }
      stirred = true;
      show(latest());
      // The first loose piece takes the graphics chip a moment to get ready for. Better now than when one is picked up.
      if (!warm) { warm = true; setTimeout(() => safely(() => { if (!gl.isContextLost()) sprite('twig', 1); }), 400); }
      return true;
    }

    /* ---- one loose piece ---- */
    function sprite(kind, seed, { angle = 0, scale = 1, view = null, canvas = document.createElement('canvas'), pad = PAD } = {}) {
      const out = clay(), { w, h } = Nest.piecePlan(kind, seed), bw = w + pad * 2, bh = h + pad * 2;
      const ratio = min(4, max(1, min(2.5, global.devicePixelRatio || 1)) * max(1, scale)), W = round(bw * ratio), H = round(bh * ratio);
      addPiece(Nest, out, { kind, seed, px: bw / 2, py: bh / 2 }, () => 0, 0);
      const mesh = solid(out.parts()), alone = new THREE.Scene(), size = [0, 0, bw, bh]; alone.add(mesh);
      const a = (angle * PI) / 180, inward = view ? view.inward : (v) => v;
      const under = depth(round(bw), round(bh)), dark = depth(512, 512), picture = new THREE.WebGLRenderTarget(W, H, { samples: 4, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }), finished = new THREE.WebGLRenderTarget(W, H, { depthBuffer: false });
      try {
        uniforms.tShadow.value = uniforms.tHigh.value = null;
        lamps((v) => { const [x, y, z] = inward(v); return [x * cos(a) - y * sin(a), x * sin(a) + y * cos(a), z]; });
        const above = heights(alone, size, under);
        shadows(alone, size, dark, uniforms.uKey.value);
        uniforms.uPage.value.set(...size); uniforms.tShadow.value = dark.depthTexture; uniforms.tHigh.value = under.depthTexture;
        render(picture, alone, above, front);
        alone.overrideMaterial = null; R.render(alone, above);
        flip.uniforms.t.value = picture.texture;
        R.setRenderTarget(finished); R.render(last, anywhere);
        const bytes = new Uint8ClampedArray(W * H * 4);
        gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(bytes.buffer));
        canvas.width = W; canvas.height = H;
        canvas.getContext('2d').putImageData(new ImageData(bytes, W, H), 0, 0);
      } finally {
        uniforms.tShadow.value = uniforms.tHigh.value = flip.uniforms.t.value = null;
        R.setRenderTarget(null);
        mesh.geometry.dispose();
        for (const t of [under, dark, picture, finished]) drop(t);
      }
      return canvas;
    }

    // The slow part of the very first drawing, done while the page goes on
    const ready = (async () => {
      const first = new THREE.Scene(), out = clay();
      out.ball(0, 0, 0, 1, [1, 1, 1]);
      const parts = out.parts(), meshes = [paint, plain, front].map((material) => { const m = solid(parts); m.material = material; first.add(m); return m; });
      try { await R.compileAsync(first, anywhere); } catch (e) { onError(e); }
      meshes.forEach((m) => m.geometry.dispose());
    })();
    R.domElement.addEventListener('webglcontextrestored', () => { drop(high); drop(shadow); high = shadow = null; clear(); if (onBack) setTimeout(onBack, 50); });

    const safely = (fn, otherwise) => { try { return fn(); } catch (e) { onError(e); return otherwise; } };
    return {
      canvas: R.domElement, ready,
      draw: (...a) => draw(...a).catch((e) => { onError(e); return null; }),
      turn(v, moving) { if (woven && !gl.isContextLost()) safely(() => show(v, moving)); },
      sprite: (...a) => safely(() => (gl.isContextLost() ? null : sprite(...a)), null),
      away: () => gl.isContextLost(),      // the graphics chip is gone for now; onBack tells when it is back
      stats: () => ({ ease, triangles: R.info.render.triangles }),
      forget() { turn++; clear(); }
    };
  }

  global.MagpieNest3D = { create, viewOf, groundAt, rimHeight, buildNest, buildPiece, liftOf, PAD, KEY, TILT };
})(typeof window !== 'undefined' ? window : globalThis);
