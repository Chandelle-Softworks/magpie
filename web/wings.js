// The magpie lending a hand: one bird who leaves her perch, keeps hold of whatever is being
// moved, turned or thrown, and goes home when there is nothing left to do.
// She only ever follows. Nothing waits for her, so she never slows a finger down.
(function (global) {
  'use strict';

  const WIDTH = 116;
  const HEIGHT = WIDTH * 251 / 346;
  // Where her beak tip is in the swoop artwork, which faces left
  const BEAK = { x: 0.07 * WIDTH, y: 0.79 * HEIGHT };
  const BODY = { x: WIDTH * 0.52 - BEAK.x, y: HEIGHT * 0.55 - BEAK.y };
  const BODY_BEARING = Math.atan2(BODY.y, BODY.x);
  const BODY_REACH = Math.hypot(BODY.x, BODY.y);
  const LEAN = 0.6;         // how far she swings round to keep her body clear of what she holds
  const STIFF = 190;        // spring towards where she is needed
  const HOME_SCALE = 0.68;

  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

  // How she holds on at `grip` to a thing centred on `centre`: which way she faces, her lean in
  // degrees, and where her body ends up. She stays on the outside so she doesn't cover it.
  function pose(centre, grip, flipped = false) {
    const out = Math.atan2(grip.y - centre.y, grip.x - centre.x);
    const side = Math.cos(out);
    // Near the top and bottom she keeps facing as she was, instead of flickering between the two
    const flip = Math.abs(side) < 0.2 ? flipped : side < 0;
    const natural = flip ? Math.PI - BODY_BEARING : BODY_BEARING;
    const lean = wrap(out - natural) * LEAN;
    return {
      flip,
      tilt: (lean * 180) / Math.PI,
      body: { x: grip.x + Math.cos(natural + lean) * BODY_REACH, y: grip.y + Math.sin(natural + lean) * BODY_REACH }
    };
  }

  // The corners of a turned, scaled thing: [right or left, down or up]. `reach` says how far out towards
  // each corner there is anything to hold, as shares of half its width and height.
  const CORNERS = [[1, -1], [-1, -1], [1, 1], [-1, 1]];
  const FULL = CORNERS.map(() => [0.86, 0.86]);
  function corner(centre, w, h, degrees, scale, which, reach = FULL) {
    const a = (degrees * Math.PI) / 180, [sx, sy] = CORNERS[which];
    const x = (w / 2) * sx * reach[which][0] * scale, y = (h / 2) * sy * reach[which][1] * scale;
    return { x: centre.x + x * Math.cos(a) - y * Math.sin(a), y: centre.y + x * Math.sin(a) + y * Math.cos(a) };
  }

  // Reach of a cut-out from its see-through parts: from each corner inwards to the first solid spot.
  // solid(x, y) answers for a grid `size` wide and high.
  function cutoutReach(solid, size) {
    return CORNERS.map(([sx, sy]) => {
      for (let k = 1; k > 0.1; k -= 1 / size) {
        const at = (s) => Math.min(size - 1, Math.floor((size / 2) * (1 + s * k)));
        if (solid(at(sx), at(sy))) return [k * 0.94, k * 0.94];
      }
      return [0.5, 0.5];
    });
  }

  // The first corner where she fits on screen, or failing that the roomiest
  function bestCorner(centre, w, h, degrees, scale, box, reach = FULL, room = 44) {
    let best = 0, bestSpill = Infinity;
    for (let i = 0; i < CORNERS.length; i++) {
      const { body } = pose(centre, corner(centre, w, h, degrees, scale, i, reach));
      const spill = Math.max(0, box.left + room - body.x, body.x - box.right + room, box.top + room - body.y, body.y - box.bottom + room);
      if (spill === 0) return i;
      if (spill < bestSpill) { best = i; bestSpill = spill; }
    }
    return best;
  }

  // One step of a critically damped spring: quick off the mark, no overshoot
  function step(at, speed, target, seconds, stiff = STIFF) {
    const next = speed + (stiff * (target - at) - 2 * Math.sqrt(stiff) * speed) * seconds;
    return [at + next * seconds, next];
  }

  // layer: where she is drawn. perch: the watching magpie she takes off from and lands as.
  function create({ layer, perch, still }) {
    let el = null, target = null, homing = false, timer = 0, frame = 0, last = 0;
    const at = { x: 0, y: 0, vx: 0, vy: 0, tilt: 0, scale: HOME_SCALE, flip: false };

    const nest = () => {
      const r = perch.getBoundingClientRect();
      return r.width
        ? { x: r.left + r.width * 0.16, y: r.top + r.height * 0.3, scale: HOME_SCALE }
        : { x: global.innerWidth + WIDTH, y: -HEIGHT, scale: HOME_SCALE };
    };

    const draw = () => {
      el.style.transform = `translate(${at.x}px, ${at.y}px) rotate(${at.tilt}deg) scale(${at.scale})`;
      el.classList.toggle('flipped', at.flip);
    };

    const land = () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      frame = 0;
      target = null;
      homing = false;
      if (!el) return;
      el.remove();
      el = null;
      perch.classList.remove('away');
    };

    const fly = (now) => {
      const seconds = Math.min(0.032, Math.max(0.001, (now - last) / 1000));
      last = now;
      const to = homing ? nest() : target();
      // What she was holding is gone
      if (!to) { home(0); frame = requestAnimationFrame(fly); return; }
      if (still()) {
        // Less motion: she is simply there, without the flying about
        Object.assign(at, { scale: 1 }, to);
        draw();
        frame = requestAnimationFrame(fly);
        return;
      }
      const away = Math.hypot(to.x - at.x, to.y - at.y);
      for (let i = 0; i < 2; i++) {
        [at.x, at.vx] = step(at.x, at.vx, to.x, seconds / 2);
        [at.y, at.vy] = step(at.y, at.vy, to.y, seconds / 2);
      }
      if (to.snug) Object.assign(at, { x: to.x, y: to.y, vx: 0, vy: 0 });
      const ease = 1 - Math.exp(-seconds * 14);
      const travelling = (away > 90 && !to.snug) || to.tilt === undefined;
      // On the way she looks where she's going; once there she turns to what she's holding
      if (!travelling) at.flip = to.flip;
      else if (Math.abs(at.vx) > 60) at.flip = at.vx > 0;
      const lean = travelling ? Math.max(-16, Math.min(16, at.vx * 0.014)) : to.tilt;
      at.tilt += (lean - at.tilt) * ease;
      at.scale += ((to.scale || 1) - at.scale) * ease;
      draw();
      if (homing && away < 12) {
        land();
        perch.classList.remove('landed', 'poked');
        void perch.offsetWidth;
        perch.classList.add('landed');
        return;
      }
      frame = requestAnimationFrame(fly);
    };

    // getTarget runs every frame: { x, y, tilt, flip } for her beak, or null once there is nothing to hold.
    // linger: go home after this many ms.
    function help(getTarget, linger = 0) {
      clearTimeout(timer);
      const first = getTarget();
      if (!first) return;
      target = getTarget;
      homing = false;
      if (!el) {
        el = document.createElement('div');
        el.className = 'helper';
        el.innerHTML = '<div class="helper-turn"><img src="icons/magpie-swoop.svg" alt="" /></div>';
        el.style.setProperty('--w', `${WIDTH}px`);
        el.style.setProperty('--h', `${HEIGHT}px`);
        el.style.setProperty('--bx', `${BEAK.x}px`);
        el.style.setProperty('--by', `${BEAK.y}px`);
        Object.assign(at, nest(), { vx: 0, vy: 0, tilt: 0, flip: false });
        perch.classList.add('away');
        layer.appendChild(el);
      }
      if (!frame) {
        draw();
        last = performance.now();
        frame = requestAnimationFrame(fly);
      }
      if (linger) timer = setTimeout(() => home(0), linger);
    }

    // Waits a moment first, in case the next thing to do comes right behind
    function home(wait = 220) {
      if (!el) return;
      clearTimeout(timer);
      if (wait) { timer = setTimeout(() => home(0), wait); return; }
      if (still()) { land(); return; }
      homing = true;
      if (!frame) { last = performance.now(); frame = requestAnimationFrame(fly); }
    }

    return { help, home, land, position: () => (el ? { x: at.x, y: at.y } : nest()) };
  }

  global.MagpieWings = { create, pose, corner, bestCorner, cutoutReach, step };
})(typeof window !== 'undefined' ? window : globalThis);
