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
  const LEASH = 230;        // she is pulled no harder than from this far off, so a long flight is a flight and not a blur
  const LANDING = 150;      // ms for the flying and the perched magpie to change places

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

  // The first corner where she fits on screen, or failing that the roomiest. `held` is the one she already
  // has hold of, which she keeps if she can. `lie`: how the thing is seen, if not from straight above.
  function bestCorner(centre, w, h, degrees, scale, box, reach = FULL, held = -1, room = 44, stance = pose, lie = (p) => p) {
    let best = 0, bestSpill = Infinity;
    for (const i of held < 0 ? [0, 1, 2, 3] : [held, 0, 1, 2, 3]) {
      const p = lie(corner({ x: 0, y: 0 }, w, h, degrees, scale, i, reach)), { body } = stance(centre, { x: centre.x + p.x, y: centre.y + p.y });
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

  // 0 up to `from`, 1 past `to`, and gently in between
  function ramp(v, from, to) {
    const k = Math.max(0, Math.min(1, (v - from) / (to - from)));
    return k * k * (3 - 2 * k);
  }

  // Where she is one moment later. `goal` is where she is wanted now, `was` where that was a moment ago
  // (null when she has just been given something else to do).
  // What she has reached she keeps hold of, however fast it goes; what is far off she flies after.
  function follow(at, goal, was, seconds) {
    const next = { ...at };
    const near = was ? 1 - ramp(Math.hypot(was.x - at.x, was.y - at.y), 20, 200) : 0;
    const dx = was ? (goal.x - was.x) * near : 0, dy = was ? (goal.y - was.y) * near : 0;
    if (was) {
      next.x += dx;
      next.y += dy;
      next.cx += (dx / seconds - next.cx) * 0.4;
      next.cy += (dy / seconds - next.cy) * 0.4;
    } else {
      // Off to something else at the speed she was being carried along
      next.vx += Math.max(-1600, Math.min(1600, next.cx));
      next.vy += Math.max(-1600, Math.min(1600, next.cy));
      next.cx = next.cy = 0;
    }
    const away = Math.hypot(goal.x - next.x, goal.y - next.y);
    // She comes down onto things from a little above
    const rise = Math.min(60, away * 0.18) * ramp(away, 24, 120);
    const pull = Math.min(1, LEASH / (away || 1));
    const tx = next.x + (goal.x - next.x) * pull, ty = next.y + (goal.y - rise - next.y) * pull;
    for (let i = 0; i < 2; i++) {
      [next.x, next.vx] = step(next.x, next.vx, tx, seconds / 2);
      [next.y, next.vy] = step(next.y, next.vy, ty, seconds / 2);
    }
    return next;
  }

  // layer: where she is drawn. perch: the watching magpie she takes off from and lands as.
  function create({ layer, perch, still }) {
    let el = null, target = null, homing = false, timer = 0, frame = 0, last = 0, landing = 0;
    let goal = null, was = null, arrive = null, near = 0, flap = null, loot = null;
    let at = { x: 0, y: 0, vx: 0, vy: 0, cx: 0, cy: 0, tilt: 0, scale: HOME_SCALE, flip: false };

    // Her beak on the perch, facing left as she does there
    const nest = () => {
      const r = perch.getBoundingClientRect();
      return r.width
        ? { x: r.left + r.width * 0.16, y: r.top + r.height * 0.3, scale: HOME_SCALE, tilt: 0, flip: false }
        : { x: global.innerWidth + WIDTH, y: -HEIGHT, scale: HOME_SCALE };
    };

    const draw = () => {
      el.style.transform = `translate(${at.x}px, ${at.y}px) rotate(${at.tilt}deg) scale(${at.scale})`;
      el.classList.toggle('flipped', at.flip);
    };

    // Beats harder the faster she goes, and only just enough to hang on when she is there
    const beat = (speed) => {
      if (!flap) flap = el.querySelector('img').getAnimations()[0] || null;
      const rate = 0.6 + 0.8 * ramp(speed, 40, 900);
      if (flap && Math.abs(flap.playbackRate - rate) > 0.08) flap.updatePlaybackRate(rate);
    };

    const letGo = () => {
      if (loot) loot.remove();
      loot = null;
    };

    // The perched magpie appears under the flying one, already bobbing from the landing
    const touchDown = () => {
      perch.classList.remove('landed', 'poked');
      void perch.offsetWidth;
      perch.classList.add('landed');
      perch.classList.remove('away');
    };

    const gone = () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      letGo();
      frame = landing = 0;
      target = goal = was = arrive = flap = null;
      homing = false;
      el.remove();
      el = null;
    };

    const fly = (now) => {
      const seconds = Math.min(0.032, Math.max(0.001, (now - last) / 1000));
      last = now;
      if (landing && now - landing > LANDING) { gone(); return; }
      const wanted = homing ? nest : target;
      const to = wanted();
      // What she was holding is gone
      if (!to) { home(0); frame = requestAnimationFrame(fly); return; }
      if (still()) {
        // Less motion: she is simply there, without the flying about
        Object.assign(at, { scale: 1 }, to);
        draw();
        frame = requestAnimationFrame(fly);
        return;
      }
      if (wanted !== goal) { goal = wanted; was = null; }
      if (!landing) {
        at = follow(at, to, was, seconds);
        was = { x: to.x, y: to.y };
      }
      const away = Math.hypot(to.x - at.x, to.y - at.y);
      const ease = 1 - Math.exp(-seconds * 14);
      const vx = at.vx + at.cx;
      // On the way she looks where she's going; as she gets there she turns to what she's holding
      const travel = to.tilt === undefined ? 1 : ramp(away, 30, 130);
      if (travel < 0.6) at.flip = to.flip;
      else if (Math.abs(vx) > 120) at.flip = vx > 0;
      const lean = Math.max(-16, Math.min(16, vx * 0.014));
      at.tilt += (lean * travel + ((to.tilt || 0) + lean * 0.5) * (1 - travel) - at.tilt) * ease;
      at.scale += ((to.scale || 1) - at.scale) * ease;
      draw();
      beat(Math.hypot(vx, at.vy + at.cy));
      if (homing && !landing && away < 16) {
        landing = now;
        el.classList.add('landing');
        touchDown();
      }
      if (arrive && away < near) { const there = arrive; arrive = null; there(); }
      if (el) frame = requestAnimationFrame(fly);
    };

    // getTarget runs every frame: { x, y, tilt, flip, scale } for her beak, or null once there is nothing to
    // hold. Without a tilt she keeps the look of flying past.
    // linger: go home after this many ms. arrive: called once she is within `near` px of it.
    // take: makes what she picks up there.
    function help(getTarget, opts = {}) {
      clearTimeout(timer);
      const first = getTarget();
      if (!first) return;
      target = getTarget;
      arrive = opts.take ? () => { give(opts.take()); if (opts.arrive) opts.arrive(); } : opts.arrive || null;
      near = opts.near || 14;
      homing = false;
      if (!el) {
        el = document.createElement('div');
        el.className = 'helper';
        el.innerHTML = '<div class="helper-turn"><img src="icons/magpie-swoop.svg" alt="" /></div>';
        el.style.setProperty('--w', `${WIDTH}px`);
        el.style.setProperty('--h', `${HEIGHT}px`);
        el.style.setProperty('--bx', `${BEAK.x}px`);
        el.style.setProperty('--by', `${BEAK.y}px`);
        Object.assign(at, { tilt: 0, flip: false }, nest(), { vx: 0, vy: 0, cx: 0, cy: 0 });
        layer.appendChild(el);
      }
      landing = 0;
      el.classList.remove('landing');
      perch.classList.add('away');
      if (!frame) {
        draw();
        last = performance.now();
        frame = requestAnimationFrame(fly);
      }
      if (opts.linger) timer = setTimeout(() => home(0), opts.linger);
    }

    // Waits a moment first, in case the next thing to do comes right behind
    function home(wait = 220) {
      if (!el || homing) return;
      clearTimeout(timer);
      if (wait) { timer = setTimeout(() => home(0), wait); return; }
      if (still()) { gone(); touchDown(); return; }
      arrive = null;
      homing = true;
      if (!frame) { last = performance.now(); frame = requestAnimationFrame(fly); }
    }

    // Something small to carry, hanging from her beak
    function give(node) {
      letGo();
      if (!el) return;
      loot = document.createElement('div');
      loot.className = 'helper-loot';
      loot.appendChild(node);
      el.appendChild(loot);
    }

    // She keeps up with it to the edge of the screen, then heads home
    function seeOff(path, ms) {
      const clamp = (v, max) => Math.max(110, Math.min(max - 110, v));
      let end = path();
      help(() => { end = path() || end; return { x: clamp(end.x, global.innerWidth), y: clamp(end.y, global.innerHeight) }; }, { linger: ms });
    }

    // One lap of the nest, stirring it up
    function stir(spot) {
      const began = performance.now();
      help(() => {
        const a = -0.6 - ((performance.now() - began) / 620) * Math.PI * 2;
        return { x: spot.x + spot.rx * Math.cos(a), y: spot.y + spot.ry * Math.sin(a) };
      }, { linger: 640 });
    }

    function poke() {
      perch.classList.remove('poked');
      void perch.offsetWidth;
      perch.classList.add('poked');
    }

    return { solid: false, stance: pose, seeOff, stir, poke, call() {}, glance() {}, refresh() {}, help, home, letGo, follows: (getTarget) => Boolean(el) && !homing && target === getTarget, position: () => (el ? { x: at.x, y: at.y } : nest()) };
  }

  global.MagpieWings = { create, pose, corner, bestCorner, cutoutReach, step, follow };
})(typeof window !== 'undefined' ? window : globalThis);
