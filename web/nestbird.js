// The 3D magpie on the app's own screens: where she goes and when. How her body does it is bird/magpie3d.js.
// She has the same errands as the drawn magpie in wings.js, who stands in where there is no WebGL 2.
// She only ever follows. Nothing waits for her, so she never slows a finger down.
(function (global) {
  'use strict';

  const SIZE = 150;          // bill to tail tip while she works, in px
  const TIRED_MS = 700;      // a magpie can't hover for long: held still this long, she stands
  const OFF_AGAIN = 60;      // px a held thing may move before she takes to the wing again
  const BODY = { x: SIZE * 0.42, y: SIZE * 0.05 };   // from her bill to the middle of her body

  // How she holds on at `grip` to a thing centred on `centre`: which way she faces and where her body
  // ends up. She stays on the outside so she doesn't cover it.
  function stance(centre, grip, flipped = false) {
    const dx = grip.x - centre.x, dy = grip.y - centre.y;
    // Near the top and bottom she keeps facing as she was, instead of flickering between the two
    const flip = Math.abs(dx) < Math.hypot(dx, dy) * 0.2 ? flipped : dx < 0;
    return { flip, tilt: 0, body: { x: grip.x + (flip ? -BODY.x : BODY.x), y: grip.y + BODY.y } };
  }

  // Whether something held under a finger should be held flying or standing. was: { stand, x, y, since }
  function footing(was, at, now) {
    if (!was) return { stand: false, x: at.x, y: at.y, since: now };
    const moved = Math.hypot(at.x - was.x, at.y - was.y);
    if (was.stand) return moved > OFF_AGAIN ? { stand: false, x: at.x, y: at.y, since: now } : was;
    if (moved > 3) return { stand: false, x: at.x, y: at.y, since: now };
    return now - was.since > TIRED_MS ? { ...was, stand: true } : was;
  }

  const KEY = `<svg viewBox="0 0 40 96" aria-hidden="true"><defs>
    <linearGradient id="kb" x1="0" x2="1"><stop offset="0" stop-color="#6d4a12"/><stop offset=".3" stop-color="#f7dc8a"/><stop offset=".5" stop-color="#c8952c"/><stop offset="1" stop-color="#5a3b0d"/></linearGradient></defs>
    <path d="M20 3a15 15 0 1 1 0 30a15 15 0 0 1 0-30zm0 7a8 8 0 1 0 0 16a8 8 0 0 0 0-16z" fill="url(#kb)" fill-rule="evenodd"/>
    <path d="M15.5 32h9v4h-9zM17 36h6v55a3 3 0 0 1-6 0zM23 72h11v6h-4v4h4v7H23z" fill="url(#kb)"/></svg>`;

  // layer: where she is drawn. place(): where she belongs when nobody needs her, { id, x, y, facing, size, key },
  // or null for off the page. above(): from how high the nest is seen, so she is seen the same. onFrame(where) runs whenever she has moved.
  function create({ layer, place, still, above = () => 0, onEvent, onFrame }) {
    const bird = global.Magpie3D && global.Magpie3D.create({ layer, size: SIZE, still, onEvent, breathe: true, frame: onFrame });
    if (!bird) return null;
    // Her bill keeps time with the recording that plays
    const speak = (ms) => {
      const sounds = global.MagpieSounds;
      // She calls now and then. In between her bill stays shut, rather than open without a sound.
      if (!sounds) bird.call(ms); else if (sounds.callDue()) bird.call(sounds.pickCall());
    };
    // task: what she is busy with, null when she is home or on her way. at: the place she is or is heading for
    // perch: the very point she stands on. It is a plain object, not a function, so that she can rest between
    // movements; it is changed when the page moves under her.
    let task = null, at, perch = null, timer = 0, glance = 0, key = null;

    const dropKey = () => {
      if (key && bird.carrying === key) bird.drop();
      key = null;
    };
    const makeKey = (size) => {
      key = document.createElement('div');
      key.className = 'her-key';
      key.innerHTML = KEY;
      fitKey(size);
      return key;
    };
    const fitKey = (size) => { key.firstElementChild.style.height = `${Math.round(size * 0.29)}px`; };
    const begin = (job) => {
      clearTimeout(timer);
      dropKey();
      bird.lookAt(null);
      at = null;
      task = job;
      return () => task === job;
    };

    // getTarget runs every frame: { x, y, flip } for her bill, or null once there is nothing to hold.
    // hold: her bill is shut on it and she keeps up however fast it goes. stand: on her feet.
    // take: what she picks up there. linger: go home after this many ms. arrive: called once she is there.
    function help(getTarget, { arrive, near, linger, hold = false, stand = false, take } = {}) {
      if (!getTarget()) return;
      if (hold && task && task.getTarget === getTarget && task.stand === stand && !arrive) { clearTimeout(timer); return; }
      const job = { getTarget, stand, feet: null }, mine = begin(job);
      const later = (fn) => queueMicrotask(() => { if (mine()) fn(); });
      const target = () => {
        const t = getTarget();
        if (!t) { later(() => home(0)); return null; }
        if (hold && !stand) {
          const before = job.feet;
          job.feet = footing(before, t, performance.now());
          if (before && before.stand !== job.feet.stand) later(() => bird.hold(target, { stand: job.feet.stand }));
        }
        return { x: t.x, y: t.y, facing: t.flip === undefined ? undefined : t.flip ? 'right' : 'left', size: SIZE, above: above() };
      };
      const going = hold ? bird.hold(target, { stand })
        : take ? bird.grab(target, take, { near })
        : bird.flyTo(target, { near, quick: true });
      going.then((there) => { if (there && mine() && arrive) arrive(); });
      if (linger) timer = setTimeout(() => home(0), linger);
    }

    // Waits a moment first, in case the next thing to do comes right behind
    function home(wait = 220) {
      if (!task) return;
      clearTimeout(timer);
      if (wait) { timer = setTimeout(() => home(0), wait); return; }
      task = null;
      settle();
    }

    // Goes to where she belongs now, unless she is there or busy
    function refresh() {
      if (task) return;
      const spot = place();
      if (at === undefined || (spot ? spot.id : 'out') !== at) settle();
      else if (spot && (Math.abs(spot.x - perch.x) > 0.5 || Math.abs(spot.y - perch.y) > 0.5 || (spot.turn || 0) !== (perch.turn || 0))) {
        Object.assign(perch, spot);
        bird.lookAt(null);   // wakes her, and she keeps her feet on it
      }
    }

    function settle() {
      const spot = place(), first = at === undefined, id = spot ? spot.id : 'out';
      at = id;
      bird.lookAt(null);
      if (!spot) {
        dropKey();
        bird.leave();
        return;
      }
      layer.classList.toggle('above', id === 'settings');
      perch = spot;
      if (!spot.key) dropKey();
      if (key) fitKey(spot.size);
      if (first || still()) {
        bird.sit(perch);
        if (spot.key && !key) bird.give(makeKey(spot.size));
      } else if (spot.key && !key && spot.keyAt) {
        // The key is where the finger was; she picks it up on the way
        bird.grab(spot.keyAt, makeKey(spot.size), { near: 24 }).then((got) => { if (got && at === id && !task) bird.land(perch); });
      } else {
        if (spot.key && !key) bird.give(makeKey(spot.size));
        bird.land(perch);
      }
    }

    // It has left her bill; she watches it go, then heads home. path(): where it is now, null once it is gone
    function seeOff(path, ms) {
      const b = bird.where(), standing = b.mode === 'stand', mine = begin({});
      bird.flick();
      if (!standing) bird.flyTo({ x: b.bill.x, y: b.bill.y - 24 }, { quick: true });
      let last = path();
      bird.lookAt(() => (last = path() || last));
      timer = setTimeout(() => { if (mine()) home(0); }, ms);
    }

    // Down into the nest, turning things over with her bill, the way magpies look for food
    async function stir(spot, ms) {
      const mine = begin({});
      if (await bird.land(spot) && mine()) await bird.rummage(ms);
      if (mine()) home(0);
    }

    // Over whatever is on screen for a moment, with a call
    function moment(spot, ms) {
      const mine = begin({});
      layer.classList.add('above');
      bird.flyTo(spot, { quick: true });
      speak(Math.min(900, ms * 0.8));
      timer = setTimeout(() => {
        if (!mine()) return;
        task = null;
        settle();
      }, ms);
    }

    return {
      solid: true, stance, help, home, refresh, seeOff, stir, moment,
      letGo: () => { bird.release(); },
      poke: () => { bird.startle(); speak(700); },
      call: speak,
      // Something moved near her; she looks for a moment
      glance(x, y) {
        if (task || !at || at === 'out' || still()) return;
        clearTimeout(glance);
        bird.lookAt({ x, y });
        glance = setTimeout(() => { if (!task) bird.lookAt(null); }, 1200);
      },
      follows: (getTarget) => Boolean(task) && task.getTarget === getTarget,
      position: () => bird.where().bill,
      bird
    };
  }

  global.MagpieNestBird = { create, stance, footing, SIZE };
})(typeof window !== 'undefined' ? window : globalThis);
