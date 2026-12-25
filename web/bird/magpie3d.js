// Moves the magpie. The rest of the app says where and when; this file decides how her body does it.
//
//   const bird = Magpie3D.create({ layer, size: 170, still: () => reduceMotion, onEvent });
//   if (!bird) ...                      no WebGL 2 here: keep the drawn magpie
//
// All points are CSS pixels inside `layer`. A target is a point or a function that returns one, asked again
// every frame, so it may move under a finger: { x, y, facing?: 'left' | 'right', size?, above?, turn? }.
// above: from how high she is seen, in radians, kept until told otherwise. turn: how far what she stands on has
// been turned clockwise, in radians; she goes round with it. A function that
// returns null means the thing is gone, and she lets the errand go.
//
//   bird.sit(target)                    there at once, feet on the point
//   bird.land(target)                   flies there and lands, feet on the point
//   bird.flyTo(target)                  flies until her bill is at the point, and stays on the wing there
//   bird.hold(target, { stand })        same but as fast as a finger, bill shut on the point. stand: on her feet
//   bird.grab(target, node?)            flies there and takes it; node then hangs from her bill
//   bird.give(node)   bird.release()    put a DOM node in her bill, or take it back: { node, x, y, vx, vy }
//   bird.drop()       bird.throw({ vx, vy })   lets it fall, or flicks it away with her head (px per second)
//   bird.eat(target, { pecks })         lands within reach, pecks, swallows
//   bird.rummage(ms)  bird.preen()  bird.rouse()  bird.wipe()  bird.startle()   on her feet
//   bird.call({ duration, notes: [[start, end], ...] })   bill opens once a note (ms), body dips, tail flicks
//   bird.drive(target, part)            the caller flies her: 'body', 'bill' or 'feet' is exactly at target every
//                                       frame, and wingbeat, pitch, bank and tail follow from how it moves
//   bird.flick()                        the head flick of a throw, with nothing in her bill
//   bird.tail()  bird.shift()           the smallest signs of life: a tail flick, a step from foot to foot
//   bird.act(name, { side })            any of ACTS by name: flirt, bow, peer, stretch, scratch, preenwing ... side: 1 left, -1 right
//   bird.leave(target?)                 flies off the nearest side of the page (or to target) and is 'away', taking
//                                       what she carries; the next errand brings her in from outside
//   bird.lookAt(target | null)          bird.setSize(px)   bird.show(on)   bird.destroy()
//   bird.where()                        { bill, body, feet, box, facing, mode, act } right now
//
// Each errand gives back a promise: true once done, false if something else came first. A new errand always
// wins at once, from any pose. onEvent(name, detail) tells of: takeoff, beat, land, grab, letgo, peck, swallow,
// hop, step, rouse, wipe, preen, startle, rummage, call. beat has a strength from 0 to 1. frame(where) runs
// after every drawn frame.
//
// Without a page (a Worker, or a window that moves itself): create({ canvas, ratio, page: { width, height } })
// draws into that canvas, square, with her in the middle, and never starts a clock. Call bird.update(seconds)
// each frame; it draws if anything changed and says whether she is still moving. where().box is where the
// canvas belongs, and anything non-DOM in give() counts as carried (where().bill and .swing say how it hangs).
// While she holds still on a target that is a plain point, nothing runs at all until her next small movement.
// fidget: 2 makes those half as frequent. fps: 60 caps a faster screen. breathe: true keeps her breathing in between, at
// some 20 pictures a second; leave it off where she sits all day.
// detail: 'light' has fewer feathers and no self-shadow, for when she is under about 100 px.
(function (global) {
  'use strict';

  const { PI, abs, sign, min, max, hypot, sin, cos, exp, sqrt, atan2 } = Math, TAU = PI * 2;
  const clamp = (v, a, b) => max(a, min(b, v)), lerp = (a, b, k) => a + (b - a) * k;
  const ramp = (v, a, b) => { const k = clamp((v - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };

  const LENGTH = 5.35;      // bill to tail tip in model units; `size` is this many pixels
  const MIDDLE = -0.85;     // the middle of that length, along her body
  const BOX = 1.34;         // side of her canvas, in lengths
  const FAR = 30;           // camera distance: a long lens, so she keeps her shape anywhere on the page
  const STAND = 1.16;       // body above feet
  const SIDE = 1.2;         // how far she turns from facing you to facing along the page
  const GRAVITY = 1900;     // px per s² at size 170

  /* ---------- pure motion, tested without a screen ---------- */

  // One moment of a spring: w is how quick it is, z how much it settles (1 never overshoots)
  function spring(s, target, w, dt, z = 1) {
    for (let n = max(1, Math.ceil(dt * w / 0.25)), h = dt / n; n > 0; n--) { s.v += (w * w * (target - s.x) - 2 * z * w * s.v) * h; s.x += s.v * h; }
    return s.x;
  }

  // Where the point she steers by is a moment later. What she has reached she keeps hold of however fast it
  // goes; what is far off she flies after, no harder than a bird can. a: { x, y, vx, vy, cx, cy }
  function chase(a, goal, was, dt, { w, leash, rise, size }) {
    const n = { ...a }, near = was ? 1 - ramp(hypot(was.x - a.x, was.y - a.y), size * 0.12, size * 1.2) : 0;
    if (was) {
      const dx = (goal.x - was.x) * near, dy = (goal.y - was.y) * near;
      n.x += dx; n.y += dy; n.cx += (dx / dt - n.cx) * 0.4; n.cy += (dy / dt - n.cy) * 0.4;
    } else { const m = size * 9; n.vx += clamp(n.cx, -m, m); n.vy += clamp(n.cy, -m, m); n.cx = n.cy = 0; }
    const away = hypot(goal.x - n.x, goal.y - n.y), pull = min(1, leash / (away || 1));
    const up = min(size * 0.5, away * rise) * ramp(away, size * 0.15, size * 0.8);
    const X = { x: n.x, v: n.vx }, Y = { x: n.y, v: n.vy };
    spring(X, n.x + (goal.x - n.x) * pull, w, dt); spring(Y, n.y + (goal.y - up - n.y) * pull, w, dt);
    n.x = X.x; n.vx = X.v; n.y = Y.x; n.vy = Y.v;
    return n;
  }

  // Keys over time, smooth and never past them
  function curve(keys) {
    const n = keys.length, M = keys.map((_, i) => {
      if (!i || i === n - 1) return 0;
      const a = (keys[i][1] - keys[i - 1][1]) / (keys[i][0] - keys[i - 1][0]), b = (keys[i + 1][1] - keys[i][1]) / (keys[i + 1][0] - keys[i][0]);
      return a * b > 0 ? 2 * a * b / (a + b) : 0;
    });
    return (t) => {
      let i = 0; while (i < n - 2 && t > keys[i + 1][0]) i++;
      const h = keys[i + 1][0] - keys[i][0], u = clamp((t - keys[i][0]) / h, 0, 1), u2 = u * u, u3 = u2 * u;
      return (2 * u3 - 3 * u2 + 1) * keys[i][1] + (u3 - 2 * u2 + u) * h * M[i] + (3 * u2 - 2 * u3) * keys[i + 1][1] + (u3 - u2) * h * M[i + 1];
    };
  }

  /* ---------- what each part of her does when nothing asks otherwise: [standing, quickness, settling] ---------- */
  const PARTS = {
    yaw: [SIDE, 11, 1], pitch: [-0.74, 11, 0.8], roll: [0, 9, 1], fold: [1, 15, 1], amp: [0, 16, 1], mean: [0.3, 14, 1],
    spread: [0.04, 13, 1], tailPitch: [0, 17, 0.45], tailYaw: [0, 15, 0.6], tailBend: [0, 12, 1],
    gaze: [-0.24, 42, 1], neckYaw: [0, 42, 1], neckRoll: [0, 36, 1], reach: [0, 24, 1], jaw: [0, 60, 1],
    puff: [0.2, 9, 1], ruffle: [0, 14, 1], legs: [1, 13, 1], grip: [1, 18, 1], crouch: [0, 19, 0.62], blink: [0, 70, 1], hug: [0, 11, 1], above: [0, 7, 1],
    wingL: [0, 16, 0.8], wingR: [0, 16, 0.8], liftL: [0, 34, 0.9], liftR: [0, 34, 0.9], reachL: [0, 24, 1], reachR: [0, 24, 1], backL: [0, 24, 1], backR: [0, 24, 1]   // each wing let out on its own, each foot up, out and back
  };
  const NECK_EASY = 0.85;   // how far her neck bends down before her body goes with it
  const JAW_HOLD = 0.085;   // the gap a held thing leaves

  // Small things she does on her feet. Each part's keys are [share of the time, value]; `rel` parts add on top.
  const ACTS = {
    peck: { ms: 330, pitch: [[0, -0.5], [0.45, 0.34], [1, -0.25]], gaze: [[0, 0.2], [0.42, 1.25], [0.6, 1.25], [1, 0.5]], crouch: [[0, 0.1], [0.45, 0.75], [1, 0.3]], jaw: [[0, 0], [0.3, 0.05], [0.42, 0.4], [0.55, 0.06], [1, 0.06]], neckYaw: [[0, 0], [1, 0]], tailPitch: [[0, 0], [0.45, 0.16], [1, 0]], at: [[0.46, 'peck']] },
    swallow: { ms: 620, pitch: [[0, -0.5], [0.4, -0.9], [1, -0.74]], gaze: [[0, 0.2], [0.35, -0.85], [0.7, -0.85], [1, -0.24]], jaw: [[0, 0.06], [0.2, 0.3], [0.3, 0.05], [0.42, 0.34], [0.54, 0.02], [1, 0]], neckYaw: [[0, 0], [1, 0]], puff: [[0, 0.2], [0.6, 0.45], [1, 0.2]], at: [[0.5, 'swallow']] },
    flick: { ms: 420, neckYaw: [[0, 0], [0.32, -0.75], [0.56, 0.95], [1, 0.3]], neckRoll: [[0, 0], [0.32, 0.3], [0.56, -0.35], [1, 0]], gaze: [[0, 0.1], [0.32, 0.45], [0.56, -0.35], [1, -0.1]], jaw: [[0, JAW_HOLD], [0.46, JAW_HOLD], [0.56, 0.5], [0.8, 0.1], [1, 0]], at: [[0.52, 'open']] },
    toss: { ms: 640, pitch: [[0, -0.5], [0.35, 0.3], [0.6, 0.05], [1, -0.3]], gaze: [[0, 0.3], [0.32, 1.2], [0.45, 1.15], [0.66, 0.1], [1, 0.4]], neckYaw: [[0, 0], [0.4, -0.25], [0.66, 1.05], [1, 0]], neckRoll: [[0, 0], [0.4, 0], [0.66, -0.5], [1, 0]], crouch: [[0, 0.1], [0.35, 0.7], [1, 0.2]], jaw: [[0, 0], [0.25, 0.3], [0.4, JAW_HOLD], [0.6, JAW_HOLD], [0.68, 0.45], [1, 0]], tailPitch: [[0, 0], [0.35, 0.2], [0.66, -0.1], [1, 0]], at: [[0.36, 'peck'], [0.66, 'rummage']] },
    rouse: { ms: 1500, puff: [[0, 0.2], [0.3, 1.5], [0.7, 1.4], [1, 0.2]], ruffle: [[0, 0], [0.35, 0], [0.45, 4], [0.7, 3.5], [0.85, 0], [1, 0]], fold: [[0, 1], [0.3, 0.9], [0.7, 0.88], [1, 1]], shake: [[0, 0], [0.36, 0], [0.45, 1], [0.7, 0.9], [0.84, 0], [1, 0]], spread: [[0, 0.04], [0.45, 0.3], [0.7, 0.25], [1, 0.04]], crouch: [[0, 0], [0.4, 0.35], [1, 0]], at: [[0.4, 'rouse']] },
    preen: { ms: 3600, gaze: [[0, -0.2], [0.1, 0.8], [0.9, 0.85], [1, -0.2]], neckYaw: [[0, 0], [0.1, 0.75], [0.5, 0.95], [0.9, 0.7], [1, 0]], neckRoll: [[0, 0], [0.1, 0.45], [0.9, 0.5], [1, 0]], puff: [[0, 0.2], [0.1, 0.75], [0.9, 0.7], [1, 0.2]], nibble: [[0, 0], [0.12, 1], [0.86, 1], [0.92, 0], [1, 0]], at: [[0.12, 'preen']] },
    wipe: { ms: 1100, pitch: [[0, -0.74], [0.2, 0.2], [0.8, 0.2], [1, -0.74]], gaze: [[0, 0], [0.2, 1.1], [0.8, 1.1], [1, -0.24]], neckYaw: [[0, 0], [0.2, -0.45], [0.35, 0.45], [0.5, -0.45], [0.65, 0.45], [0.8, 0], [1, 0]], neckRoll: [[0, 0], [0.2, 0.75], [0.35, -0.75], [0.5, 0.75], [0.65, -0.75], [0.8, 0], [1, 0]], crouch: [[0, 0], [0.2, 0.65], [0.8, 0.65], [1, 0]], tailPitch: [[0, 0], [0.2, 0.2], [0.8, 0.2], [1, 0]], at: [[0.2, 'wipe']] },
    startle: { ms: 520, fold: [[0, 1], [0.18, 0.35], [0.5, 0.55], [1, 1]], amp: [[0, 0], [0.15, 0.5], [0.5, 0.3], [0.8, 0], [1, 0]], mean: [[0, 0.3], [0.2, 0.9], [1, 0.3]], puff: [[0, 0], [0.7, 0], [1, 0.2]], pitch: [[0, -0.74], [0.25, -0.95], [1, -0.74]], spread: [[0, 0.04], [0.25, 0.45], [1, 0.04]], gaze: [[0, -0.24], [0.2, -0.4], [1, -0.24]] },
    tail: { ms: 420, tailPitch: [[0, 0], [0.3, 0.3], [0.62, -0.14], [1, 0]], spread: [[0, 0.04], [0.3, 0.14], [1, 0.04]] },
    // One foot up and down again, then the other, with her weight over the one that stands
    shift: { ms: 820, liftL: [[0, 0], [0.14, 0.8], [0.34, 0], [1, 0]], liftR: [[0, 0], [0.46, 0], [0.6, 0.8], [0.8, 0], [1, 0]], roll: [[0, 0], [0.16, 0.07], [0.38, 0], [0.6, -0.07], [0.85, 0], [1, 0]], crouch: [[0, 0], [0.4, 0.14], [0.85, 0.12], [1, 0]], at: [[0.34, 'step'], [0.8, 'step']] },
    // A magpie's nervous flick of wings and tail together
    flirt: { ms: 460, wingL: [[0, 0], [0.2, 0.34], [0.45, 0.02], [0.62, 0.22], [1, 0]], wingR: [[0, 0], [0.2, 0.34], [0.45, 0.02], [0.62, 0.22], [1, 0]], tailPitch: [[0, 0], [0.24, 0.34], [0.5, -0.1], [0.7, 0.12], [1, 0]], spread: [[0, 0.04], [0.24, 0.26], [1, 0.04]], crouch: [[0, 0], [0.24, 0.3], [1, 0]] },
    // The slow one: a wing and the leg under it, all the way out behind her, tail fanned to that side
    stretch: { ms: 2600, wing: [[0, 0], [0.24, 0.55], [0.42, 1], [0.7, 1], [0.9, 0.1], [1, 0]], leg: [[0, 0], [0.12, 0.25], [0.4, 1], [0.7, 1], [0.88, 0.2], [1, 0]], spread: [[0, 0.04], [0.4, 0.5], [0.7, 0.5], [1, 0.04]], pitch: [[0, -0.74], [0.4, -0.28], [0.7, -0.26], [1, -0.74]], gaze: [[0, -0.24], [0.4, -0.05], [0.7, -0.05], [1, -0.24]], neckYaw: [[0, 0], [1, 0]], neckRoll: [[0, 0], [1, 0]], crouch: [[0, 0], [0.4, 0.4], [0.7, 0.4], [1, 0]], puff: [[0, 0.2], [0.4, 0.05], [1, 0.2]] },
    // Head down and over to the side, and her foot at it, very fast
    scratch: { ms: 1500, claw: [[0, 0], [0.18, 1], [0.84, 1], [1, 0]], gaze: [[0, -0.24], [0.18, 0.75], [0.84, 0.75], [1, -0.24]], pitch: [[0, -0.74], [0.2, -0.62], [0.84, -0.62], [1, -0.74]], blink: [[0, 0], [0.2, 1], [0.8, 1], [0.9, 0], [1, 0]], puff: [[0, 0.2], [0.2, 0.55], [0.84, 0.5], [1, 0.2]] },
    // One eye on something below her
    peer: { ms: 1300, neckRoll: [[0, 0], [0.12, 0.62], [0.55, 0.62], [0.62, 0.3], [0.9, 0.3], [1, 0]], gaze: [[0, -0.24], [0.12, 0.35], [0.55, 0.35], [0.62, 0.1], [1, -0.24]], neckYaw: [[0, 0], [0.12, 0.35], [0.55, 0.35], [0.62, -0.3], [0.9, -0.3], [1, 0]] },
    bow: { ms: 760, crouch: [[0, 0], [0.3, 0.5], [0.55, 0.05], [0.75, 0.35], [1, 0]], tailPitch: [[0, 0], [0.3, 0.32], [0.55, 0], [0.75, 0.24], [1, 0]], pitch: [[0, -0.74], [0.3, -0.58], [0.55, -0.76], [0.75, -0.64], [1, -0.74]] },
    // Round to her back and down the edge of a wing she lets hang open a little
    preenwing: { ms: 3900, gaze: [[0, -0.2], [0.1, 0.35], [0.5, 0.62], [0.9, 0.4], [1, -0.2]], turnhead: [[0, 0], [0.12, 1], [0.5, 1.12], [0.9, 1], [1, 0]], hang: [[0, 0], [0.14, 0.24], [0.85, 0.22], [1, 0]], puff: [[0, 0.2], [0.1, 0.5], [0.9, 0.5], [1, 0.2]], nibble: [[0, 0], [0.14, 1], [0.86, 1], [0.92, 0], [1, 0]], at: [[0.12, 'preen']] }
  };
  for (const a of Object.values(ACTS)) { a.parts = Object.entries(a).filter(([k]) => k !== 'ms' && k !== 'at').map(([k, keys]) => [k, curve(keys)]); }

  function supported() {
    if (!global.THREE || !global.MagpieModel) return false;
    try { const gl = (typeof document === 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas')).getContext('webgl2'); if (!gl) return false; gl.getExtension('WEBGL_lose_context')?.loseContext(); return true; } catch { return false; }
  }

  function create({ layer = null, canvas = null, ratio = 0, page = null, detail = 'full', size = 170, still = () => false, onEvent = () => {}, frame = null, idle = true, fidget: calm = 1, breathe = false, fps = 0, sharp = 2.5, onMove = null, seed = Date.now() } = {}) {
    if (!global.THREE || !global.MagpieModel) return null;
    const THREE = global.THREE, Model = global.MagpieModel, { LIT } = Model, V = (x, y, z) => new THREE.Vector3(x, y, z);
    const own = !canvas, el = own ? document.createElement('div') : null, isNode = (n) => typeof Node !== 'undefined' && n instanceof Node, light_ = detail === 'light';
    if (own) canvas = document.createElement('canvas');
    let R;
    try { R = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, premultipliedAlpha: true, powerPreference: 'low-power' }); } catch { return null; }
    if (!R.capabilities.isWebGL2) { R.dispose(); return null; }
    R.outputColorSpace = THREE.LinearSRGBColorSpace; R.setClearColor(0, 0);
    if (own) { el.className = 'magpie3d'; el.setAttribute('aria-hidden', 'true');
    el.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;pointer-events:none;will-change:transform';
    canvas.style.cssText = 'position:absolute;display:block';
    el.appendChild(canvas); layer.appendChild(el); }
    let height = 0, turned = null;      // how high she is seen from, and how far her perch has been turned
    const pageW = () => page?.width || layer?.clientWidth || global.innerWidth || 400, pageH = () => page?.height || layer?.clientHeight || global.innerHeight || 800;

    const scene = new THREE.Scene(), body = Model.create({ sparse: light_ ? 1.5 : 1 }), cam = new THREE.PerspectiveCamera(10, 1, 1, 60); scene.add(body.root);
    cam.position.set(0, 0, FAR); cam.fov = 2 * Math.atan(BOX * LENGTH / 2 / FAR) * 180 / PI; cam.updateProjectionMatrix();
    const SH = 1024, shadow = light_ ? null : new THREE.WebGLRenderTarget(SH, SH, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }); if (shadow) shadow.depthTexture = new THREE.DepthTexture(SH, SH, THREE.UnsignedIntType);
    const sun = new THREE.OrthographicCamera(-3.4, 3.4, 3.4, -3.4, 1, 24); sun.layers.set(1);
    const light = { key: [-0.45, 0.72, 0.62], keyColor: [2.0, 1.95, 1.85], fill: [0.75, 0.25, 0.55], fillColor: [0.85, 1.0, 1.2], ambient: [0.26, 0.30, 0.36], sheen: 0.3 };

    // Her own dice, so a test can replay her
    let dice = (seed % 2147483646) + 1; const rnd = () => (dice = (dice * 16807) % 2147483647) / 2147483647, between = (a, b) => a + (b - a) * rnd();

    const P = Model.restPose(), S = {}, T = {}; for (const [k, [x]] of Object.entries(PARTS)) { S[k] = { x, v: 0 }; T[k] = x; }
    const quat = new THREE.Quaternion(), lean = new THREE.Quaternion(), AXIS = V(1, 0, 0), inv = new THREE.Quaternion(), eu = new THREE.Euler(), mid = V(0, 0, 0), v3 = V(0, 0, 0), neg = V(0, 0, 0), ORIGIN = V(0, 0, 0), M4 = new THREE.Matrix4();

    let mode = 'away';                  // away, stand, spring (about to leap), air
    let by = 'feet';                    // the part of her the errand is about: feet or bill
    let a = { x: 0, y: 0, vx: 0, vy: 0, cx: 0, cy: 0 }, was = null, w = 1;      // the point she steers by, and how much it is `by` and not her middle
    let job = null, face = 1, phase = 0, act = null, queue = [], look = null, hop = { y: 0, v: 0 }, foot = { x: 0, y: 0 }, step = null, squat = 0, landed = 9, push = 9, coast = 0, beats = 5;
    let time = 0, last = 0, raf = 0, shown = true, dirty = true, drawn = 0, nextGlance = 0.4, nextFidget = 3, nextBlink = 2, glance = { yaw: 0, roll: 0, gaze: -0.24 }, calling = null, speed = { x: 0, y: 0 }, effort = 0, frozen = false;
    let loot = null, swing = { x: 0, v: 0 }, billWas = null, billV = { x: 0, y: 0 }, mm = { x: 0, y: 0 }, pr = 1, sum = 0, count = 0, avg = 0, wantSize = size, boxPx = 0;
    const falling = new Set();
    const unit = () => size / LENGTH, k170 = () => size / 170;
    const point = (t) => (typeof t === 'function' ? t() : t);
    const say = (name, detail) => { try { onEvent(name, detail || {}); } catch (e) { console.error(e); } };

    /* ---------- errands ---------- */
    const finish = (ok) => { const j = job; job = null; if (j) j.done(ok); };
    function begin(target, opts) {
      finish(false); act = null; queue = [];
      const goal = point(target); if (!goal) return Promise.resolve(false);
      return new Promise((done) => { job = { target, done, age: 0, there: false, ...opts }; was = null; if (goal.facing) face = goal.facing === 'left' ? -1 : 1; wakeUp(); });
    }
    const upright = () => mode === 'stand' || mode === 'spring';

    // Change what part of her she steers by without moving her
    function rebase(part) { a.x = mm.x; a.y = mm.y; by = part; w = 0; was = null; }
    function leap() {
      if (mode === 'away') { arrive(); return; }
      if (mode === 'stand') { mode = 'spring'; squat = 0; } else if (mode === 'air' && by !== job.by) rebase(job.by);
    }
    // Called in from nowhere: she comes from off the page, above and to the side
    function arrive() {
      const g = point(job.target), W = pageW(), left = g.x > W / 2;
      mm = { x: left ? -size : W + size, y: min(g.y, size) - size * 0.6 }; face = left ? 1 : -1;
      for (const k of Object.keys(PARTS)) S[k].v = 0;
      S.fold.x = 0; S.legs.x = S.grip.x = 0; S.amp.x = 0.8; S.pitch.x = 0; S.yaw.x = face * SIDE; a = { x: 0, y: 0, vx: face * size * 3, vy: 0, cx: 0, cy: 0 }; mode = 'air'; rebase(job.by);
    }
    function fly(target, opts) { const p = begin(target, { by: 'bill', quick: false, ...opts }); if (job) { if (still()) settleNow(); else leap(); } return p; }
    function settleNow() {              // less motion: simply there
      const j = job, g = point(j.target); face = g.facing ? (g.facing === 'left' ? -1 : 1) : face; by = j.by; mode = 'stand'; if (by === 'feet') foot = { ...g }; else placeFoot(g);
      for (const [k, [x]] of Object.entries(PARTS)) { S[k].x = T[k] = x; S[k].v = 0; } S.yaw.x = T.yaw = face * SIDE - (g.turn || 0); height = g.above ?? height; S.above.x = T.above = height; turned = g.turn ?? null;
      a = { x: g.x, y: g.y, vx: 0, vy: 0, cx: 0, cy: 0 }; w = 1; j.there = true; j.keep = by === 'bill'; dirty = true; j.onThere?.(); j.done(true);
    }

    /* ---------- standing about ---------- */
    function play(name, opts = {}) { if (!upright()) return Promise.resolve(false); return new Promise((done) => { queue.push({ name, done, t: 0, i: 0, side: rnd() < 0.5 ? -1 : 1, ...ACTS[name], ...opts }); wakeUp(); }); }
    function runAct(dt) {
      if (!act && queue.length) act = queue.shift();
      if (!act) return;
      act.t += dt * 1000; const u = min(1, act.t / act.ms);
      for (const [k, f] of act.parts) {
        const v = f(u);
        if (k === 'shake') { T.neckRoll = sin(time * 62) * 0.32 * v; T.roll = sin(time * 62 + 1) * 0.09 * v; T.tailYaw = sin(time * 58) * 0.12 * v; }
        else if (k === 'wing') { T[act.side > 0 ? 'wingL' : 'wingR'] = v * 0.72; T.tailYaw = act.side * 0.22 * v; T.hug = act.side * v; T.roll = act.side * -0.10 * v; }
        else if (k === 'leg') { T[act.side > 0 ? 'liftL' : 'liftR'] = min(1, v * 2) * 0.5; T[act.side > 0 ? 'backL' : 'backR'] = v; }
        else if (k === 'claw') { const L = act.side > 0, rub = v > 0.95 ? sin(time * 78) : 0; T[L ? 'liftL' : 'liftR'] = v * (1 + rub * 0.06); T[L ? 'reachL' : 'reachR'] = v + rub * 0.10; T.neckYaw = act.side * 0.42 * v; T.neckRoll = act.side * (0.62 * v + rub * 0.05); T.roll = act.side * -0.12 * v; T[L ? 'wingL' : 'wingR'] = 0.12 * v; }
        else if (k === 'turnhead') { T.neckYaw = act.side * 1.25 * v; T.neckRoll = act.side * -0.30 * v; }
        else if (k === 'hang') T[act.side > 0 ? 'wingL' : 'wingR'] = v;
        else if (k === 'nibble') { const n = sin(time * 34) * v * (sin(time * 2.3) > -0.2 ? 1 : 0); T.jaw = max(0, n) * 0.12; T.gaze += n * 0.05; }
        else T[k] = v;
      }
      while (act.at && act.i < act.at.length && u >= act.at[act.i][0]) { const e = act.at[act.i++][1]; if (e === 'open') act.onOpen?.(); else say(e); act?.onAt?.(e); if (!act) return; }
      if (u >= 1) { const d = act; act = null; d.done(true); }
    }
    function fidget(dt) {
      nextGlance -= dt; nextFidget -= dt; nextBlink -= dt;
      if (nextGlance < 0) {             // heads of birds move in jumps, and hold still between
        const wide = rnd() < 0.3; nextGlance = rnd() < 0.25 ? between(0.12, 0.3) : between(0.5, 2.6) * calm;
        glance = { yaw: (wide ? between(0.45, 0.85) : between(0, 0.4)) * (rnd() < 0.5 ? -1 : 1), roll: rnd() < 0.35 ? between(-0.34, 0.34) : between(-0.06, 0.06), gaze: rnd() < 0.22 ? between(0.15, 0.6) : between(-0.42, -0.1) };
        if (rnd() < 0.35) nextBlink = min(nextBlink, 0.02);
      }
      if (nextFidget < 0 && (loot || calling || (job && job.keep))) nextFidget = between(3, 8) * calm;
      if (nextFidget < 0 && !act && !queue.length && !calling && !loot && !(job && job.keep)) {
        nextFidget = between(3, 8) * calm; const d = rnd(); play(d < 0.24 ? 'tail' : d < 0.38 ? 'flirt' : d < 0.55 ? 'shift' : d < 0.67 ? 'peer' : d < 0.75 ? 'bow' : d < 0.81 ? 'rouse' : d < 0.87 ? 'preen' : d < 0.92 ? 'preenwing' : d < 0.955 ? 'stretch' : d < 0.985 ? 'scratch' : 'wipe');
      }
    }
    function jump(v) { hop.v = v; hop.y = min(hop.y, -0.01); S.crouch.v -= 6; }

    /* ---------- every frame: what each part wants ---------- */
    function standingPose(dt) {
      for (const [k, [x]] of Object.entries(PARTS)) T[k] = x;
      T.yaw = face * SIDE;
      if (idle) fidget(dt);
      const g = look && point(look);
      if (g) lookTo(g); else if (!(job && job.keep)) { T.neckYaw = glance.yaw; T.neckRoll = glance.roll; T.gaze = glance.gaze; }
      if (loot) { T.jaw = JAW_HOLD; T.pitch = -0.66; }
      if (job && job.keep) { T.pitch = -0.42; T.gaze = 0.18; T.crouch = 0.25; T.jaw = JAW_HOLD; T.neckYaw = T.neckRoll = 0; }
      if (step) { T.crouch = 0.2; T.spread = 0.16; }
      // Down, wings still up for a moment, then shut, and shaken into place once
      landed += dt;
      if (landed < 0.8) { T.fold = landed < 0.07 ? 0.3 : 1; T.mean = landed < 0.07 ? 0.75 : 0.3; T.wingL = T.wingR = landed > 0.34 && landed < 0.42 ? 0.2 : landed > 0.5 && landed < 0.56 ? 0.12 : 0; T.spread = landed < 0.16 ? 0.5 : 0.04; T.tailPitch = landed > 0.30 && landed < 0.42 ? 0.16 : 0; }
      runAct(dt);
      if (loot && T.jaw < JAW_HOLD) T.jaw = JAW_HOLD;
      // To look further down than her neck likes, she tips her whole body
      const over = T.gaze - T.pitch - NECK_EASY; if (over > 0) T.pitch += over * 0.8;
    }
    function lookTo(g) {
      const b = where().bill, dx = (g.x - b.x) / size, dy = (g.y - b.y) / size, face = sin(S.yaw.x) < 0 ? -1 : 1, ahead = dx * face;
      // straight ahead she tips her bill at it; off to the side she turns one eye to it
      const turn = ahead > 0.15 ? 0 : -face * lerp(0.4, 1.05, ramp(-ahead, 0, 0.9));
      T.neckYaw = turn; T.gaze = clamp(atan2(dy, max(0.35, abs(dx))), -0.75, 0.9); T.neckRoll = clamp(dy * 0.35, -0.35, 0.35) * -face * (turn ? 1 : 0.3);
    }
    function airPose(dt, goal, away) {
      const u = size, vx = speed.x / u, vy = speed.y / u, v = hypot(vx, vy);      // lengths per second
      const j = job || {}, landing = by === 'feet' ? 1 - ramp(away, u * 0.35, u * 1.7) : 0, near = 1 - ramp(away, u * 0.12, u * 0.9);
      if (abs(vx) > 0.9 && near < 0.6) face = sign(vx); else if (near > 0.5 && goal && goal.facing) face = goal.facing === 'left' ? -1 : 1;
      const slow = 1 - ramp(v, 0.6, 3.2), climb = atan2(-vy, max(abs(vx), 1.2)), falling_ = ramp(vy, 1.2, 4.5) * (1 - max(landing, near));
      T.yaw = face * (SIDE + 0.12 * (1 - slow));
      T.pitch = lerp(-climb * 0.8, -0.62, slow) - landing * 0.42; T.pitch = clamp(T.pitch, -1.1, 0.95);
      T.roll = clamp(-S.yaw.v * 0.10, -0.75, 0.75) * (1 - landing * 0.7);
      effort = clamp(0.52 + -vy * 0.10 + slow * 0.36 + landing * 0.42 + (loot ? 0.10 : 0), 0.05, 0.98) * (1 - falling_);
      T.amp = effort; T.mean = lerp(0.24, 0.42, max(landing, slow * 0.6)) - falling_ * 0.22; T.fold = falling_ * 0.52;
      // Magpies row along in bursts: a few beats, then a moment on open wings
      const cruise = away > u * 1.6 && v > 2.4 && vy > -2.2 && !falling_ && !loot && !j.follow && !j.driven;
      if (coast > 0) { coast -= dt; if (!cruise) coast = 0; if (coast <= 0) { coast = 0; beats = 3 + Math.floor(rnd() * 4); } else { T.amp = 0.03; T.mean = 0.20; T.fold = 0.10; } }
      T.spread = max(0.14, landing, slow * 0.62, clamp(abs(S.yaw.v) * 0.12, 0, 0.6)) * (1 - falling_ * 0.8);
      T.tailPitch = 0.02 * (1 - slow) - landing * 0.42 - slow * 0.12; T.tailYaw = clamp(-S.yaw.v * 0.05, -0.25, 0.25); T.tailBend = 0.02;
      T.legs = max(landing, j.by === 'bill' && slow > 0.6 && near > 0.5 ? 0.35 : 0); T.grip = 0; T.crouch = landing * -0.12;
      T.gaze = lerp(clamp(-climb * 0.7, -0.6, 0.9), 0.16, max(near, landing)); T.neckYaw = T.neckRoll = 0; T.puff = 0; T.ruffle = min(2.4, 0.35 + v * 0.16 + falling_ * 1.2); T.reach = by === 'bill' ? near * 0.05 : 0; T.blink = 0;
      const open = j.take && !j.there ? ramp(1 - away / (u * 0.9), 0, 0.6) * 0.5 : 0;
      T.jaw = loot || (j.follow && j.there) ? JAW_HOLD : open;
      if (look && !near) { const g = point(look); if (g) lookTo(g); }
    }

    /* ---------- where things are ---------- */
    function turnBody() {
      lean.setFromAxisAngle(AXIS, S.above.x); quat.setFromEuler(eu.set(S.pitch.x, S.yaw.x, S.roll.x, 'YXZ')).premultiply(lean); mid.set(0, 0, MIDDLE).applyQuaternion(quat);
    }
    // A point on her, from the middle of her box, in px. p is relative to her body's origin and already turned
    function onPage(p) { const z = p.z - mid.z, f = FAR / (FAR - z) * unit(); return { x: (p.x - mid.x) * f, y: -(p.y - mid.y) * f }; }
    function feetFrom(out = v3) { const y = S.yaw.x; return out.set(sin(y) * 0.10, -(STAND - 0.42 * S.crouch.x), cos(y) * 0.10).applyQuaternion(lean); }
    function billFrom() { body.setRoot(ORIGIN, quat); return body.bill(P, v3); }
    const partAt = (part) => part === 'body' ? onPage(ORIGIN) : onPage(part === 'bill' ? billFrom() : feetFrom());
    function placeFoot(g) {             // where to stand so that her bill is at g
      turnBody(); fillPose(0); const b = partAt('bill'), f = partAt('feet'); foot = { x: g.x - b.x + f.x, y: g.y - b.y + f.y };
    }

    function fillPose(dt) {
      const x = (k) => S[k].x, amp = max(0, x('amp')), ph = phase * TAU, c = cos(ph), sn = sin(ph), down = max(0, sn), up = max(0, -sn);
            // Down: the whole wing out flat, reaching forward, its tips bent up by the air. Up: the wrist goes first, the hand
      // hangs from it swept back and half shut, and flicks open again at the top.
      P.flap[0] = P.flap[1] = x('mean') + amp * (c + 0.10 * cos(2 * ph)); const lift = max(0, -sin(ph - 0.35));
      P.elbow = amp * (0.16 * sn - 0.06 - 0.22 * lift); P.wrist = amp * (0.40 * down - 0.86 * lift + 0.08 * c); P.bend = amp * (0.26 * sin(ph - 0.25)) + 0.03; P.twist = amp * (0.40 * down - 0.36 * up);
      P.hand = amp * 0.95 * lift; P.sweep = amp * (0.20 * down * ramp(-c, -0.6, 0.8) + 0.05 * down - 0.05 * up);
      P.fold = clamp(x('fold') + amp * 0.16 * lift, 0, 1); P.hug = x('hug'); P.folds = [P.fold - x('wingL'), P.fold - x('wingR')];
      if (x('wingL') > 0.4) P.flap[0] = lerp(P.flap[0], -0.62, ramp(x('wingL'), 0.4, 0.7)); if (x('wingR') > 0.4) P.flap[1] = lerp(P.flap[1], -0.62, ramp(x('wingR'), 0.4, 0.7));
      P.tailSpread = clamp(x('spread'), 0, 1); P.tailPitch = x('tailPitch') + amp * 0.07 * cos(ph - 1); P.tailYaw = x('tailYaw'); P.tailBend = x('tailBend') - amp * 0.05 * cos(ph - 1.9);
      // her head keeps its line while her body tips under it
      P.neckPitch = clamp(x('gaze') - x('pitch'), -0.6, 1.25); P.neckYaw = x('neckYaw'); P.neckRoll = x('neckRoll'); P.reach = x('reach'); P.jaw = max(0, x('jaw')); P.puff = max(0, x('puff') + (breathe && !still() && mode === 'stand' ? 0.035 * sin(time * 4.4) : 0)); P.ruffle = max(0, x('ruffle')); P.blink = clamp(x('blink'), 0, 1); P.t = time;
    }

    /* ---------- the clock ---------- */
    function advance(dt) {
      time += dt; if (job) job.age += dt;
      if (abs(wantSize - size) > 0.2) { size += (wantSize - size) * (1 - exp(-dt * 9)); fit(); }
      const goal = job ? point(job.target) : null;
      if (job && !goal) { finish(false); if (mode === 'air') was = null; }
      if (goal && goal.size) wantSize = goal.size;

      if (mode === 'spring') {          // down, then off
        squat += dt; standingPose(0); T.crouch = 0.95; T.pitch = -0.55; T.fold = 0.55; T.mean = 0.7; T.tailPitch = 0.12; T.spread = 0.2;
        if (goal && squat < 0.03 && abs(goal.x - mm.x) > size * 0.3) face = sign(goal.x - mm.x);
        T.neckYaw = T.neckRoll = 0; T.gaze = -0.3; act = null; queue = [];
        if (squat > (job && job.quick ? 0.05 : 0.13) || !job) {
          if (!job) mode = 'stand';
          else {
            rebase(job.by); mode = 'air'; phase = 0.02; S.amp.x = 0.7; S.crouch.v = -14;
            const dx = goal ? goal.x - mm.x : 0, dy = goal ? goal.y - mm.y : 0, d = hypot(dx, dy) || 1; a.vx += dx / d * size * 2.2; a.vy += min(0, dy / d) * size * 1.6 - size * 2.4; a.cx = a.cy = 0; push = 0; say('takeoff');
          }
        }
      }
      if (mode === 'stand') {
        standingPose(dt);
        if (job && job.stand && job.there && goal) { a.x = goal.x; a.y = goal.y; walk(goal, dt); pullAway(goal, dt); }
        else if (job && by === 'feet' && goal) { foot = { x: goal.x, y: goal.y }; if (goal.facing) turnTo(goal.facing); }
        if (hop.y < 0 || hop.v < 0) { hop.v += GRAVITY * k170() * dt; hop.y += hop.v * dt; if (hop.y >= 0) { hop.y = 0; hop.v = 0; S.crouch.v += 7; say('step'); } }
      } else if (mode === 'air' && job && job.driven && goal) {
        const vx = was ? (goal.x - was.x) / dt : 0, vy = was ? (goal.y - was.y) / dt : 0; if (was) { a.vx = goal.vx ?? vx; a.vy = goal.vy ?? vy; } a.cx = a.cy = 0; a.x = goal.x; a.y = goal.y; was = { x: goal.x, y: goal.y };
        airPose(dt, goal, size * 9); flapOn(dt);
      } else if (mode === 'air') {
        const g = goal || { x: a.x, y: a.y }, away0 = hypot(g.x - a.x, g.y - a.y), quick = job && job.quick;
        a = chase(a, g, was, dt, { w: quick ? 13.8 : by === 'feet' ? 8 : 9, leash: size * (quick ? 1.35 : 1.5), rise: quick ? 0.18 : 0.26, size }); was = goal ? { x: g.x, y: g.y } : null;
        w += (1 - ramp(away0, size * 0.25, size * 1.1) - w) * (1 - exp(-dt * 12));
        airPose(dt, goal, away0);
        flapOn(dt, quick);
      }
      // Seen from where the thing she is at is seen from, and turned as far as it has been
      if (goal && goal.above !== undefined) height = goal.above; T.above = height;
      if (goal && goal.turn !== undefined && by === 'feet') {
        if (mode === 'stand') { T.yaw -= goal.turn; if (turned !== null) S.yaw.x -= goal.turn - turned; }
        else T.yaw -= atan2(sin(goal.turn), cos(goal.turn)) * (1 - ramp(hypot(goal.x - a.x, goal.y - a.y), size * 0.3, size * 1.5));
        turned = mode === 'stand' ? goal.turn : null;
      } else turned = null;
      T.yaw += TAU * Math.round((S.yaw.x - T.yaw) / TAU);      // the short way round
      blinkNow(dt); callNow(dt);
      for (const [k, [, q, z]] of Object.entries(PARTS)) spring(S[k], T[k], act && k !== 'tailPitch' ? max(q, 26) : q, dt, z);
      turnBody(); fillPose(dt);

      // her middle, from the point she steers by
      const old = { x: mm.x, y: mm.y };
      if (mode === 'air') {
        const o = partAt(by), beat = -unit() * 0.085 * max(0, S.amp.x) * cos(phase * TAU) * (1 - S.fold.x) * -1 * (1 - w); mm = { x: a.x - o.x * w, y: a.y - o.y * w + beat };
        if (goal && job && job.stand && job.there) settleDown(goal, dt);
        const g = goal, away = g ? hypot(g.x - a.x, g.y - a.y) : 1e9, sp = hypot(a.vx, a.vy);
        push += dt; if (push > 0.075) { const f = partAt('feet'); foot = { x: mm.x + f.x, y: mm.y + f.y }; }
        if (g && job && by === 'feet' && away < size * 0.05 && w > 0.93 && sp < size * 1.6) touchDown(g, sp);
        else if (g && job && by === 'bill' && !job.there && away < (job.near ?? size * 0.09) && (w > 0.8 || job.near)) { job.there = true; job.onThere?.(); if (job && job.stand) alight(g); else if (job && !job.follow) { const j = job; j.follow = true; j.done(true); } else if (job) job.done(true); }
      } else if (mode === 'stand' && job && job.stand && job.there) {
        const o = partAt('bill'); mm = { x: a.x - o.x, y: a.y - o.y };
      } else {
        const o = partAt('feet'); mm = { x: foot.x - o.x + slip.x, y: foot.y - o.y + hop.y + slip.y }; const e = exp(-dt * 16); slip.x *= e; slip.y *= e;
      }
      if (job && job.driven && was && point(job.target)?.vx !== undefined) { speed.x = a.vx; speed.y = a.vy; }
      else if (dt > 0) { const k = 1 - exp(-dt * 14), sx = mode === 'air' ? a.vx + a.cx : (mm.x - old.x) / dt, sy = mode === 'air' ? a.vy + a.cy : (mm.y - old.y) / dt; speed.x += (sx - speed.x) * k; speed.y += (sy - speed.y) * k; }
      hangLoot(dt); fall(dt);
    }
    const slip = { x: 0, y: 0 };
    function flapOn(dt, quick) { if (coast > 0 && abs(((phase % 1) + 1) % 1 - 0.27) < 0.12) return; const before = phase; phase += lerp(5.6, 8.6, effort) * (quick ? 1.08 : 1) * dt; if (S.amp.x > 0.2 && Math.floor(phase - 0.02) > Math.floor(before - 0.02)) say('beat', { strength: effort }); if (Math.floor(phase) > Math.floor(before) && coast <= 0 && --beats < 0 && mode === 'air') coast = 0.16 + rnd() * 0.2; }
    function touchDown(g, sp) {
      const o = partAt('feet'); mode = 'stand'; foot = { x: g.x, y: g.y }; slip.x = mm.x + o.x - g.x; slip.y = mm.y + o.y - g.y;
      S.crouch.v += 7 + sp / size * 4; S.tailPitch.v += 4.5; nextGlance = 0.35; nextFidget = between(2.5, 6); glance = { yaw: 0, roll: 0, gaze: -0.2 }; landed = 0; say('land');
      const j = job; j.there = true; j.done(true);   // the errand stays, so she keeps her feet on a moving perch
    }
    function alight(g) { const f = partAt('feet'); mode = 'stand'; foot = { x: mm.x + f.x, y: mm.y + f.y }; job.keep = true; landed = 0; a.vx = a.vy = a.cx = a.cy = 0; job.done(true); say('land'); placeStep(g, true); }

    // On her feet with her bill on something that moves: she hops after it once it is out of easy reach
    function placeStep(g, now) { const o = partAt('bill'), f = partAt('feet'), to = { x: g.x - o.x + f.x, y: g.y - o.y + f.y }; const d = hypot(to.x - foot.x, to.y - foot.y); if (now || d > size * 0.055) step = { from: { ...foot }, to, t: 0, walk: d < size * 0.15, lead: strideFoot = 1 - strideFoot, high: d < size * 0.15 ? 0 : min(size * 0.10, d * 0.35) }; }
    function walk(g, dt) {
      if (g.facing) turnTo(g.facing);
      if (!step) { placeStep(g); if (step && !step.walk) say('hop'); }
      if (step) { const o = partAt('bill'), f = partAt('feet'); step.to = { x: g.x - o.x + f.x, y: g.y - o.y + f.y }; step.t = min(1, step.t + dt / (step.walk ? 0.26 : 0.15)); const k = step.t; foot = { x: lerp(step.from.x, step.to.x, k), y: lerp(step.from.y, step.to.y, k) - 4 * k * (1 - k) * step.high }; if (k >= 1) { step = null; S.crouch.v += 3; say('step'); } }
    }
    function turnTo(facing) { const f = facing === 'left' ? -1 : 1; if (f !== face) { face = f; if (mode === 'stand' && !(job && job.keep)) { jump(-size * 1.7); say('hop'); } } }

    // Pulled along too fast to hop after it, she takes wing; once it rests she puts her feet down again
    let trail = null, rest = 0, strideFoot = 0;
    function goalSpeed(g, dt) { const v = trail && dt > 0 ? hypot(g.x - trail.x, g.y - trail.y) / dt : 0; trail = { x: g.x, y: g.y }; job.pull = (job.pull || 0) + (v - (job.pull || 0)) * (1 - exp(-dt * 10)); return job.pull; }
    function pullAway(g, dt) { if (goalSpeed(g, dt) > size * 2.2) { mode = 'air'; by = 'bill'; w = 1; was = { x: g.x, y: g.y }; step = null; rest = 0; job.keep = false; act = null; S.crouch.v -= 8; say('takeoff'); } }
    function settleDown(g, dt) { rest = goalSpeed(g, dt) < size * 0.5 ? rest + dt : 0; if (rest > 0.3) { rest = 0; alight(g); } }

    let lid = 0;
    function blinkNow(dt) { if (nextBlink < 0) { nextBlink = between(1.6, 5.5) * calm; lid = 0.11; } lid -= dt; T.blink = lid > 0 ? 1 : 0; }
    function callNow(dt) {
      if (!calling) return; calling.t += dt; const u = calling.t, left = calling.s - u;
      if (left <= 0) { const c = calling; calling = null; c.done(true); return; }
      const note = calling.notes.find(([a, b]) => u >= a && u < b), open = note ? sin(PI * sqrt((u - note[0]) / (note[1] - note[0]))) : 0; T.jaw = 0.12 + 0.42 * open; T.gaze = -0.30 - 0.05 * open; T.neckYaw = T.neckRoll = 0; T.reach = 0.05;
      if (mode === 'stand') { T.pitch = -0.52 + 0.10 * open; T.crouch = 0.12 + 0.2 * open; T.tailPitch = 0.16 * open - 0.05; T.spread = 0.12; }
    }

    /* ---------- what hangs from her bill ---------- */
    const HANG = 'position:absolute;left:0;top:0;transform-origin:0 0;will-change:transform';
    function hangLoot(dt) {
      const o = partAt('bill'), b = { x: mm.x + o.x, y: mm.y + o.y };
      if (billWas && dt > 0) {
        const vx = (b.x - billWas.x) / dt, ax = clamp((vx - billV.x) / dt, -GRAVITY * 3, GRAVITY * 3), k = 1 - exp(-dt * 20); billV.x += (vx - billV.x) * k; billV.y += ((b.y - billWas.y) / dt - billV.y) * k;
        if (loot) { const L = loot.length; swing.v += (-GRAVITY * sin(swing.x) - ax * cos(swing.x) * 0.35) / L * dt; swing.v *= exp(-dt * 6); swing.x = clamp(swing.x + swing.v * dt, -1.1, 1.1); }
      }
      billWas = b;
    }
    function fall(dt) {
      for (const f of falling) {
        f.vy += GRAVITY * k170() * dt; f.x += f.vx * dt; f.y += f.vy * dt; f.r += f.vr * dt; f.age += dt;
        f.node.style.transform = `translate(${f.x}px,${f.y}px) rotate(${f.r}rad) translate(-50%,0)`;
        if (f.y > pageH() + size || f.age > 3 || (f.until !== undefined && f.y >= f.until)) { falling.delete(f); f.node.remove(); f.done(f.node); }
      }
    }
    function give(node) {
      release(); if (!node) return;
      const dom = isNode(node); if (dom) { node.style.cssText += ';' + HANG; layer.appendChild(node); }
      loot = { node, dom, length: max(24, ((dom && node.offsetHeight) || node.height || size * 0.3) * 0.6) }; swing = { x: 0, v: 0 }; wakeUp();
    }
    function release() {
      if (!loot) return null; const { node, dom } = loot; loot = null; if (dom) node.remove(); const b = where().bill; wakeUp();
      return { node, x: b.x, y: b.y, vx: billV.x, vy: billV.y, angle: swing.x };
    }
    function letFall(v = {}) {
      const r = release(); if (!r) return Promise.resolve(null); say('letgo'); S.jaw.v += 9;
      if (still() || !isNode(r.node)) return Promise.resolve(r.node);
      layer.appendChild(r.node);
      return new Promise((done) => falling.add({ ...r, vx: v.vx ?? r.vx * 0.6, vy: v.vy ?? max(0, r.vy * 0.5), r: r.angle, vr: v.spin ?? r.vx * 0.004, until: v.until, age: 0, done }));
    }

    /* ---------- drawing ---------- */
    function fit() {
      boxPx = Math.ceil(size * BOX); pr = pr || 1; const want = (ratio || min(global.devicePixelRatio || 1, sharp)) * scaleDown;
      // A little smaller for a while is no reason for a new canvas: she is only shown smaller
      const need = Math.floor(boxPx * want), have = canvas.width;
      if (pr !== want || (own ? need > have || need < have * 0.4 : need !== have)) { pr = want; R.setPixelRatio(pr); R.setSize(boxPx, boxPx, own); }
      if (own) canvas.style.width = canvas.style.height = `${boxPx}px`;
      if (own) canvas.style.left = canvas.style.top = `${-boxPx / 2}px`; dirty = true;
    }
    let scaleDown = 1, busyTill = 0;
    function pace(ms) {                 // only ever steps down, and never below a clear picture
      if (ms > 200 || performance.now() < busyTill) return; sum += ms; if (++count < 60) return; avg = sum / count; sum = count = 0;
      if (avg > 22 && pr > 1 && scaleDown > 0.5) { scaleDown *= avg > 34 ? 0.7 : 0.85; fit(); }
    }
    let pictured = false; body.ready.then(() => { pictured = true; dirty = true; if (mode !== 'away') wakeUp(); });
    // A short way she walks, one foot after the other, and further than that she hops with both
    function stepOff() {
      const o = { x: [0, 0], y: [0, 0], up: [0, 0] }; if (!step) return o;
      if (!step.walk) { o.up[0] = o.up[1] = 4 * step.t * (1 - step.t) * 0.7; return o; }
      for (const i of [0, 1]) { const u = clamp(step.t * 2 - (i === step.lead ? 0 : 1), 0, 1), k = ramp(u, 0, 1) - step.t; o.x[i] = (step.to.x - step.from.x) * k; o.y[i] = (step.to.y - step.from.y) * k; o.up[i] = 4 * u * (1 - u); }
      return o;
    }
    function draw() {
      if (!pictured) { dirty = true; return; }
      const s = 1; body.setRoot(neg.copy(mid).multiplyScalar(-1), quat, s);
      if (S.legs.x > 0.01) {
        M4.copy(body.root.matrix).invert(); P.rootInvQ = inv.copy(quat).invert(); const y = S.yaw.x, u = unit();
        P.toeDir = V(sin(y), 0, cos(y)).applyQuaternion(lean); P.down = V(0, -1, 0).applyQuaternion(lean); const fx = (foot.x + slip.x * (mode === 'stand' ? 1 : 0) - mm.x) / u, fy = -(foot.y + (mode === 'stand' ? hop.y + slip.y : 0) - mm.y) / u, fz = feetFrom().z - mid.z;
        const off = stepOff(), hopping = mode === 'stand' ? clamp(-hop.y / (size * 0.05), 0, 1) : 0, air = [0, 1].map((k) => max(hopping * 0.7, off.up[k], clamp(S[k ? 'liftR' : 'liftL'].x, 0, 1)));
        P.feet = [1, -1].map((k, i) => {
          const up = clamp(S[i ? 'liftR' : 'liftL'].x, 0, 1.2), out = S[i ? 'reachR' : 'reachL'].x, back = S[i ? 'backR' : 'backL'].x, ahead = 0.10 * up + 0.62 * out - 1.05 * back, side = 0.155 + 0.12 * out;
          return V(cos(y) * side * k + sin(y) * ahead, 0.20 * up + 0.95 * out + 0.12 * back + off.up[i] * 0.12, -sin(y) * side * k + cos(y) * ahead).applyQuaternion(lean).add(v3.set(fx + off.x[i] / u, fy - off.y[i] / u, fz)).applyMatrix4(M4);
        }); P.feet.push(clamp(S.legs.x, 0, 1), clamp(S.grip.x, 0, 1)); P.feet.air = air;
      } else P.feet = null;
      body.pose(P);
      LIT.uTime.value = time; LIT.uKey.value.set(...light.key).normalize(); LIT.uMoon.value.copy(LIT.uKey.value); LIT.uFill.value.set(...light.fill).normalize(); LIT.uKeyCol.value.setRGB(...light.keyColor); LIT.uFillCol.value.setRGB(...light.fillColor); LIT.uAmb.value.setRGB(...light.ambient); LIT.uSheen.value = light.sheen;
      sun.position.copy(LIT.uKey.value).multiplyScalar(12); sun.lookAt(0, 0, 0); sun.updateMatrixWorld(); LIT.uShadowM.value.multiplyMatrices(sun.projectionMatrix, sun.matrixWorldInverse);
      if (!shadow) { LIT.tShadow.value = null; LIT.uShadowM.value.makeScale(0, 0, 0).setPosition(9, 9, 9); }   // off the map: lit everywhere
      else { LIT.tShadow.value = null; LIT.uPass.value = 1; R.setRenderTarget(shadow); R.clear(); R.render(scene, sun); LIT.uPass.value = 0; LIT.tShadow.value = shadow.depthTexture; }
      R.setRenderTarget(null); R.render(scene, cam);
      const at = where();
      if (onMove) onMove(at); else if (own) el.style.transform = `translate(${mm.x}px,${mm.y}px)`;
      if (loot?.dom) loot.node.style.transform = `translate(${at.bill.x}px,${at.bill.y}px) rotate(${swing.x}rad) translate(-50%,0)`;
      drawn++; frame?.(at);
    }
    function where() {
      turnBody(); const b = partAt('bill'), h = unit() * 1.05;
      return { bill: { x: mm.x + b.x, y: mm.y + b.y }, body: { x: mm.x - mid.x * unit(), y: mm.y + mid.y * unit() }, feet: { x: foot.x, y: foot.y }, box: { x: mm.x - boxPx / 2, y: mm.y - boxPx / 2, size: boxPx }, reach: h, facing: face < 0 ? 'left' : 'right', mode, act: act ? act.name : null, swing: swing.x, carrying: loot ? loot.node : null };
    }
    // Is anything about her still on the move? If not, there is nothing to draw
    function moving() {
      if (mode === 'air' || mode === 'spring' || landed < 0.8 || act || calling || step || falling.size || dirty || hop.y < 0 || abs(slip.x) + abs(slip.y) > 0.1 || abs(wantSize - size) > 0.2) return true;
      if (loot && abs(swing.v) * 0.1 + abs(swing.x) > 0.01) return true;
      for (const k of Object.keys(PARTS)) if (abs(T[k] - S[k].x) > 0.002 || abs(S[k].v) > 0.01) return true;
      return false;
    }
    let at0 = '', nap = 0, napFrom = 0;
    // Nothing moves and nothing can move her but herself: no frames at all until her next glance, blink or fidget
    function canSleep() { return mode === 'stand' && !act && !queue.length && !(job && typeof job.target === 'function') && typeof look !== 'function'; }
    function sleep() { napFrom = performance.now(); nap = setTimeout(rise, idle && !still() ? clamp(min(nextGlance, nextFidget, nextBlink) * 1000, 4, 60000) : 60000); }
    function rise() { if (!nap) return; clearTimeout(nap); nap = 0; const s = (performance.now() - napFrom) / 1000; time += s; nextGlance -= s; nextFidget -= s; nextBlink -= s; if (!raf && shown && mode !== 'away') { last = performance.now(); raf = global.requestAnimationFrame(tick); } }
    // One frame of dt seconds. Draws if there is anything new, and says whether she is still on the move
    function update(dt) {
      if (mode === 'away' || !shown) return false;
      if (still()) { if (!frozen) { frozen = true; dirty = true; } holdStill(); return false; }
      frozen = false;
      for (let n = max(1, Math.ceil(dt / 0.017)), h = dt / n; n > 0; n--) advance(h);
      const key = `${mm.x.toFixed(1)},${mm.y.toFixed(1)}`, go = moving() || key !== at0;
      if (go) { dirty = false; at0 = key; draw(); }
      return go;
    }
    function tick(now) {
      raf = 0; if (!shown || mode === 'away') return;
      const ms = now - last; if (fps && ms < 1000 / fps - 3) { raf = global.requestAnimationFrame(tick); return; }
      last = now; const dt = clamp(ms / 1000, 0.001, 0.05);
      const go = update(dt); if (go && drawn > 3) pace(ms);
      if (mode === 'away' || raf) return;
      if (!go && canSleep()) { if (breathe && !still()) { dirty = true; napFrom = performance.now(); nap = setTimeout(rise, 45); } else sleep(); } else raf = global.requestAnimationFrame(tick);
    }
    function holdStill() {
      const g = job ? point(job.target) : null; if (job && !g) finish(false);
      if (job && !job.there) settleNow();
      if (g) { if (job && by === 'bill') placeFoot(g); else foot = { x: g.x, y: g.y }; if (g.facing) { face = g.facing === 'left' ? -1 : 1; S.yaw.x = face * SIDE - (g.turn || 0); } height = g.above ?? height; S.above.x = height; }
      if (calling) { calling.done(true); calling = null; } for (const q of [act, ...queue]) if (q) { for (const [, e] of q.at || []) if (e === 'open') q.onOpen?.(); q.done(true); } act = null; queue = [];
      S.jaw.x = loot ? JAW_HOLD : 0; turnBody(); fillPose(0); const o = partAt('feet'); mm = { x: foot.x - o.x, y: foot.y - o.y }; slip.x = slip.y = hop.y = 0;
      const key = `${mm.x.toFixed(1)},${mm.y.toFixed(1)},${Boolean(loot)},${S.yaw.x.toFixed(2)}`; if (dirty || key !== at0) { dirty = false; at0 = key; draw(); }
    }
    function wakeUp() { if (own) el.style.display = mode === 'away' ? 'none' : ''; rise(); if (own && !raf && shown && mode !== 'away') { last = performance.now(); raf = global.requestAnimationFrame(tick); } dirty = true; }
    canvas.addEventListener?.('webglcontextrestored', () => { dirty = true; });

    fit();
    const api = {
      el,
      sit(target) { const g = point(target); if (!g) return Promise.resolve(false); const p = begin(target, { by: 'feet' }); if (g.size) { size = wantSize = g.size; fit(); } hop.y = hop.v = 0; settleNow(); job = { target, done() {}, age: 0, there: true, by: 'feet' }; turnBody(); fillPose(0); const o = partAt('feet'); mm = { x: g.x - o.x, y: g.y - o.y }; billWas = null; wakeUp(); return p; },
      land: (target) => { const p = fly(target, { by: 'feet' }); wakeUp(); return p; },
      flyTo: (target, o = {}) => { const p = fly(target, { ...o, by: 'bill' }); wakeUp(); return p; },
      hold: (target, o = {}) => { const p = fly(target, { ...o, by: 'bill', quick: true, follow: true, take: true, keep: false }); wakeUp(); return p; },
      grab: (target, node, o = {}) => { const p = fly(target, { quick: true, ...o, by: 'bill', take: true, onThere: () => { say('grab'); S.jaw.v -= 12; if (node) give(typeof node === 'function' ? node() : node); } }); wakeUp(); return p; },
      drive(target, part = 'body') { const p = begin(target, { by: part, driven: true }); const g = job && point(target); if (g) { if (mode === 'away') { mode = 'air'; S.fold.x = S.legs.x = S.grip.x = 0; S.pitch.x = -0.2; S.yaw.x = face * SIDE; mm = { x: g.x, y: g.y }; } else if (mode !== 'air') say('takeoff'); mode = 'air'; by = part; w = 1; was = null; job.there = true; wakeUp(); } return p; },
      update, give, release, drop: (o) => letFall(o),
      throw(v = { vx: 0, vy: 0 }) {
        if (!loot) return Promise.resolve(null);
        if (!upright() || still()) return letFall({ spin: v.vx * 0.006, ...v });
        return new Promise((done) => play('flick', { onOpen: () => { const g = letFall({ spin: v.vx * 0.006, ...v }); g.then(done); } }));
      },
      async eat(target, { pecks = 4 } = {}) {
        const g0 = point(target); if (!g0) return false; const f = g0.facing ? (g0.facing === 'left' ? -1 : 1) : (mode === 'away' ? 1 : sign(g0.x - mm.x) || face);
        // feet where a full peck puts her bill on the food
        const ok = await api.land(() => { const g = point(target); return g && { ...g, x: g.x - f * size * PECK_REACH, y: g.y - size * PECK_DROP, facing: f < 0 ? 'left' : 'right' }; });
        if (!ok) return false; const mine = job;
        for (let i = 0; i < pecks; i++) { if (!(await play('peck', i ? {} : { ms: 420 })) || job !== mine) return false; }
        return (await play('swallow')) && job === mine;
      },
      async rummage(ms = 2400) { const t = time, mine = job; while ((time - t) * 1000 < ms) { if (rnd() < 0.3) { jump(-size * 1.5); say('hop'); } if (!(await play('toss')) || job !== mine) return false; if (still()) break; } return true; },
      leave(target) {
        if (mode === 'away') return Promise.resolve(true);
        const W = pageW(), left = mm.x < W / 2, off = target || { x: left ? -size * 1.2 : W + size * 1.2, y: mm.y - size * 0.9 };
        const gone = () => { mode = 'away'; look = null; release(); wakeUp(); };
        if (still()) { finish(false); gone(); return Promise.resolve(true); }
        const p = fly(off, { by: 'bill', near: size * 0.4, onThere: gone }); wakeUp(); return p;
      },
      flick: () => play('flick'), tail: () => play('tail'), shift: () => play('shift'),
      preen: (o) => play(!o && rnd() < 0.5 ? 'preenwing' : 'preen'), act: (name, o) => (ACTS[name] ? play(name, o) : Promise.resolve(false)), rouse: () => play('rouse'), wipe: () => play('wipe'),
      startle() { if (mode !== 'stand') return Promise.resolve(false); for (const q of [act, ...queue]) q?.done(false); act = null; queue = []; jump(-size * 2.5); say('startle'); nextGlance = 0; return play('startle'); },
      call(o = 900) {
        const ms = o.duration || (o > 0 ? o : 900), notes = (o.notes || Array.from({ length: Math.round(ms / 135) }, (_, i) => [i * 135, i * 135 + 105])).map(([a, b]) => [a / 1000, max(b, a + 40) / 1000]);   // left alone, a magpie's rattle: quick, even notes
        calling?.done(false); calling = null; if (mode === 'away') return Promise.resolve(false); say('call', { ms }); return new Promise((done) => { calling = { t: 0, s: ms / 1000, notes, done }; wakeUp(); }); },
      lookAt(target) { look = target || null; wakeUp(); },
      setSize(px) { wantSize = px; if (still() || mode === 'away') { size = px; fit(); } wakeUp(); },
      light(o) { Object.assign(light, o); wakeUp(); },
      show(on = true) { shown = on; if (own) el.style.visibility = on ? '' : 'hidden'; if (loot?.dom) loot.node.style.visibility = on ? '' : 'hidden'; if (on) wakeUp(); },
      where, position: () => where().bill,
      busy() { busyTill = performance.now() + 400; },   // slow frames just now are not her doing: she stays sharp
      get carrying() { return loot ? loot.node : null; }, get mode() { return mode; }, get size() { return size; },
      stats: () => ({ drawn, frameMs: avg, pixelRatio: pr, feathers: body.feathers, triangles: R.info.render.triangles }),
      // For tests: turn her head at once, { yaw, roll, gaze }
      glance(g) { glance = { ...glance, ...g }; nextGlance = 2; wakeUp(); },
      // For tests: move the clock on by hand and draw
      step(seconds) { for (let t = seconds; t > 1e-6; t -= 1 / 120) advance(min(t, 1 / 120)); draw(); return where(); },
      stop() { clearTimeout(nap); nap = 0; if (raf) global.cancelAnimationFrame(raf); raf = 0; shown = false; },
      destroy() { api.stop(); finish(false); for (const q of [act, ...queue]) q?.done(false); act = null; queue = []; for (const f of falling) { f.node.remove(); f.done(f.node); } falling.clear(); if (loot?.dom) loot.node.remove(); loot = null; scene.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); }); body.dispose(); shadow?.dispose(); R.dispose(); R.forceContextLoss(); el?.remove(); mode = 'away'; }
    };
    return api;
  }
  const PECK_REACH = 0.194, PECK_DROP = 0.054;   // where a full peck puts her bill, from her feet, in lengths

  global.Magpie3D = { create, supported, spring, chase, curve, EVENTS: ['takeoff', 'beat', 'land', 'grab', 'letgo', 'peck', 'swallow', 'hop', 'step', 'rouse', 'wipe', 'preen', 'startle', 'rummage', 'call'] };
})(typeof window !== 'undefined' ? window : globalThis);
