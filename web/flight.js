// Magpie flight maths: the arc she flies, and whether a flick throws a find out of the nest.
// No DOM here, so it can be tested on its own.
(function (global) {
  'use strict';

  const FLICK_WINDOW_MS = 100;  // only the last moments before letting go count as the flick
  const FLICK_STALE_MS = 60;    // a finger that stopped before lifting is placing, not flinging
  const FLING_MIN_SPEED = 0.7;  // px per ms
  const FLING_REACH_MS = 420;   // how far ahead a flick carries when deciding if it clears the rim
  const THROW_MIN_SPEED = 1.1;
  const GRAVITY = 0.0018;       // px per ms²

  // samples: [{ t, x, y }] oldest first. Returns px per ms at the moment of letting go.
  function releaseVelocity(samples, releasedAt) {
    const recent = samples.filter((s) => releasedAt - s.t <= FLICK_WINDOW_MS);
    if (recent.length < 2) return { vx: 0, vy: 0 };
    const first = recent[0], last = recent[recent.length - 1];
    if (releasedAt - last.t > FLICK_STALE_MS) return { vx: 0, vy: 0 };
    const dt = Math.max(8, last.t - first.t);
    return { vx: (last.x - first.x) / dt, vy: (last.y - first.y) / dt };
  }

  // A fling is fast and heading over the rim. A quick nudge within the nest is just a move.
  function clearsRim(x, y, vx, vy, width, height) {
    if (Math.hypot(vx, vy) < FLING_MIN_SPEED) return false;
    const endX = x + vx * FLING_REACH_MS, endY = y + vy * FLING_REACH_MS;
    return endX < 0 || endX > width || endY < 0 || endY > height;
  }

  // Path of a thrown find until it is off the screen. Points are evenly spaced in time.
  function throwPath(x, y, vx, vy, width, height, margin) {
    const speed = Math.hypot(vx, vy) || 1;
    const boost = Math.max(1, THROW_MIN_SPEED / speed);
    const ux = vx * boost, uy = vy * boost;
    const points = [{ x, y }];
    let t = 0;
    while (t < 2400) {
      t += 40;
      const p = { x: x + ux * t, y: y + uy * t + (GRAVITY * t * t) / 2 };
      points.push(p);
      // Above the top edge it can still fall back into view, so only the other three sides end it
      if (p.x < -margin || p.x > width + margin || p.y > height + margin) break;
    }
    return { points, duration: t, spin: Math.max(-540, Math.min(540, ux * 260 || 120)) };
  }

  // Quadratic curve from one point to another, bent through a control point
  function arc(from, bend, to, steps = 20) {
    const points = [];
    for (let i = 0; i <= steps; i++) {
      const k = i / steps, j = 1 - k;
      points.push({
        x: j * j * from.x + 2 * j * k * bend.x + k * k * to.x,
        y: j * j * from.y + 2 * j * k * bend.y + k * k * to.y
      });
    }
    return points;
  }

  global.MagpieFlight = { releaseVelocity, clearsRim, throwPath, arc };
})(typeof window !== 'undefined' ? window : globalThis);
