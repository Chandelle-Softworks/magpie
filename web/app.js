// Magpie — Visible Dimmed Refine, Tap & Drag Select, Steady Target Lock & Borderless Nest
(function () {
  'use strict';

  const LAYER_SIZE = 40;
  const TARGET_SWITCH_LINGER_MS = 2500;
  const $ = (id) => document.getElementById(id);

  const WATCHER_QUIPS = [
    'Ooh, shiny.',
    'All mine.',
    'Keep looking.',
    'Needs more gold.',
    'No regrets.'
  ];

  const HUNGRY_QUIPS = ['Hungry.', 'Find me a photo of food.', 'I can’t hear you over my stomach.'];

  const DISCARD_QUIPS = [
    'Out it goes.',
    'Not shiny enough.',
    'Over the rim.'
  ];

  const state = {
    nests: [],
    activeNestId: 'nest-main',
    finds: [],
    layerIndex: 0,
    isGridView: false,
    glintQuery: '',
    glintRgb: null,
    reduceMotion: window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    lastUndoAction: null,
    toastTimer: null,
    maxZ: 10,
    justStashedId: null,
    // A find in the magpie's beak: already saved, but not shown in the nest until she drops it
    carryingId: null,
    flight: null,
    isRummaging: false,
    // Building: while on, fingers move nest pieces instead of finds
    building: false,
    // The find or piece the turn knob belongs to: { el, get, save }
    picked: null,
    // The find or piece under a finger, waiting to see if a second finger joins in to turn it
    held: null,
    // Tapped open from the nest; gets the turn knob when its sheet closes
    lookedAt: null,
    knobTimer: null,
    // Too hungry to do as she is told: she ignores advice and fetches back what was flung out
    hungry: false,
    // Something has been in a nest here before. Until then this is the first setup, the one time she
    // stands in the empty nest with the key.
    movedIn: false,

    // Studio state
    studioMode: 'object',
    cameraStream: null,
    isLiveCamera: false,
    sourceCanvas: null,
    sourceImageData: null,
    workMask: null,
    refineMaskHistory: [],
    refineTool: 'tap',
    isBrushing: false,
    tapNormX: 0.5,
    tapNormY: 0.5,
    hasUserTap: false,
    // A ring the finger drew round the target (normalised points), or null for a plain tap
    targetLoop: null,
    targetLoopGen: 0,
    refineTrail: null,
    autoLock: null,
    autoLockGen: 0,
    pendingAutoLock: null,
    previewSteady: null,
    previewTimer: null,
    lastPreviewOk: false,
    pickedColor: { r: 244, g: 196, b: 48, hex: '#F4C430', name: 'Tarnished Brass' },
    recuttingFindId: null,
    inspectingFindId: null,
    selectedSwatch: null
  };

  function haptic(kind) {
    try {
      if (window.MagpieAndroid && typeof window.MagpieAndroid.haptic === 'function') {
        window.MagpieAndroid.haptic(kind);
      } else if (navigator.vibrate) {
        navigator.vibrate(kind === 'mine' ? [18, 30, 22] : 14);
      }
    } catch (_) {}
  }

  function queueCloudBackup() {
    if (window.MagpieCloud && typeof MagpieCloud.scheduleAutoBackup === 'function') {
      MagpieCloud.scheduleAutoBackup();
    }
  }

  // ---- The magpie's mind: what she learns, and being fed ----
  const FETCH_EVERY_MS = 40000;
  const FETCH_CHANCE = 0.3;

  async function changeTaste(change) {
    const taste = await MagpieStore.updateSetting('taste', change);
    queueCloudBackup();
    showHunger(taste);
    return taste;
  }

  // Tells her what became of a find. False if she was too hungry to listen. She can only learn from
  // finds she has had a look at (perch.js gives them one while she is out).
  async function teachMagpie(find, kind) {
    const look = find.look || ((await MagpieStore.getFind(find.id)) || {}).look;
    const listening = !state.hungry;
    let heard = listening;
    if (look) await changeTaste((t) => { const res = MagpieTaste.teach(t, find.id, kind, look); heard = res.heard; return res.taste; });
    return heard || listening;
  }

  // She eats what she finds on the screen while she is out, so only where she can go out does she get hungry
  function showHunger(taste) {
    state.hungry = Boolean(perchBridge) && MagpieTaste.hungry(taste);
    $('perch-hunger').textContent = state.hungry
      ? 'Hungry. She’s not listening.'
      : 'Fed. She’s listening.';
  }

  async function checkHunger() {
    // Her first meal is on the house: a new magpie gets hungry a day after she arrives
    showHunger(await MagpieStore.updateSetting('taste', (t) => {
      const taste = MagpieTaste.tidy(t);
      return taste.fedAt ? taste : { ...taste, fedAt: Date.now() };
    }));
  }

  // Hungry, she goes out and brings back something you flung out
  async function fetchFlungBack() {
    if (!state.hungry || document.hidden || turningNest() || state.flight || state.held || state.building || tossUndoShowing()) return;
    if (document.querySelector('.modal:not(.hidden)') || Math.random() > FETCH_CHANCE) return;
    const mine = (await MagpieStore.getFlung()).filter(({ find }) => find.nestId === state.activeNestId || !state.nests.some((n) => n.id === find.nestId));
    if (!mine.length) return;
    const find = { ...mine[Math.floor(Math.random() * mine.length)].find, nestId: state.activeNestId, updatedAt: Date.now() };
    find.zIndex = ++state.maxZ;
    find.x = Math.max(0.12, Math.min(0.88, find.x ?? 0.5));
    find.y = Math.max(0.14, Math.min(0.86, find.y ?? 0.5));
    await MagpieStore.saveFind(find);
    await MagpieStore.dropFlung(find.id);
    state.finds = [...state.finds.filter((f) => f.id !== find.id), find];
    queueCloudBackup();
    state.layerIndex = 0;
    await carryToNest(find, () => showToast('She’s hungry. She wants this back.'), outside());
  }

  // ---- The Magpie Trinket Hoard ----
  function openHoard() {
    const list = $('hoard-list');
    if (!list.childElementCount) {
      for (const trinket of MagpieHoard.TRINKETS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'hoard-trinket';
        btn.append(MagpieHoard.draw(trinket), trinket.name);
        btn.addEventListener('click', () => {
          $('hoard-modal').classList.add('hidden');
          stashFind(MagpieHoard.make(trinket.id), null, middleOf($('btn-hoard')));
        });
        list.appendChild(btn);
      }
    }
    $('hoard-modal').classList.remove('hidden');
  }

  // How likely she is to throw a trinket out each time she thinks about it (FETCH_EVERY_MS)
  const THROW_CHANCE = 0.2;

  // Now and then she goes off a trinket and throws it out. Only ever something out of the hoard: see hoard.js.
  async function throwTrinketOut() {
    const busy = () => document.hidden || turningNest() || state.flight || state.carryingId || state.held || state.picked || state.building || state.isGridView || state.isRummaging
      || Boolean(document.querySelector('.modal:not(.hidden)')) || !$('toast').classList.contains('hidden') || !$('bird-overlay').classList.contains('hidden');
    if (busy() || Math.random() > THROW_CHANCE) return;
    const shown = MagpieHoard.throwable(state.finds).map((find) => [find, findElement(find.id)]).filter(([, el]) => el);
    if (!shown.length) return;
    const [find, el] = shown[Math.floor(Math.random() * shown.length)];
    if (!state.reduceMotion) {
      await new Promise((there) => {
        takeHold(el, () => find, undefined, there, true);
        setTimeout(there, 1400);
      });
      // The user may be doing something by now, and that comes first
      if (busy() || !isHolding(el) || !el.isConnected || !state.finds.includes(find) || !MagpieHoard.mayThrow(find)) {
        if (isHolding(el) && !state.held && !state.picked) wings.home(0);
        return;
      }
      throwOff(el, find, (find.x ?? 0.5) < 0.5 ? -0.9 : 0.9, -0.9);
    }
    await tossOut(find, `She’s gone off the ${MagpieHoard.named(find.hoard).name}.`, false, true);
  }

  // What she brought in while she was out over other apps
  async function welcomeHaul() {
    const brought = await MagpieStore.getSetting('perchHaul', 0);
    if (!brought) return;
    await MagpieStore.updateSetting('perchHaul', (n) => Math.max(0, (n || 0) - brought));
    state.finds = await MagpieStore.getFindsByNest(state.activeNestId);
    state.maxZ = state.finds.reduce((m, f) => Math.max(m, f.zIndex || 10), state.maxZ);
    render();
    queueCloudBackup();
    if (!tossUndoShowing()) showToast(brought === 1 ? 'She brought something home.' : `She brought ${brought} things home.`);
  }

  // ---- Sending her out over other apps (Android only) ----
  const perchBridge = window.MagpieAndroid && typeof window.MagpieAndroid.startPerch === 'function' ? window.MagpieAndroid : null;

  function refreshPerchUI() {
    if (!perchBridge) return;
    const { out, auto } = JSON.parse(perchBridge.perchStatus());
    $('perch-out').classList.remove('hidden');
    $('btn-nest-perch').classList.remove('hidden');
    $('btn-perch').textContent = $('nest-perch-label').textContent = out ? 'Call her home' : 'Send her out';
    $('toggle-perch-auto').checked = auto;
  }

  // The Android app calls this when she has gone out or come home
  window.MagpiePerchChanged = function (note) {
    refreshPerchUI();
    welcomeHaul();
    checkHunger();
    if (note) showToast(note);
  };

  // "Edit" on something she is carrying: it is in the nest by now, so open it for another cut
  window.MagpieRecut = async function (id) {
    await welcomeHaul();
    const find = state.finds.find((f) => f.id === id) || await MagpieStore.getFind(id);
    if (!find) return;
    if (!state.finds.includes(find)) state.finds.push(find);
    openStudio('photo', find.kind, find);
  };

  function formatRelativeSync(ts) {
    if (!ts) return 'Not backed up yet';
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 15) return 'Last backed up: Just now';
    if (diffSec < 60) return `Last backed up: ${diffSec}s ago`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `Last backed up: ${diffMin}m ago`;
    return 'Last backed up: ' + new Date(ts).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }

  async function refreshCloudUI() {
    if (!window.MagpieCloud) return;
    const status = await MagpieCloud.getStatus();
    const unlinked = $('cloud-unlinked');
    const linked = $('cloud-linked');
    if (!unlinked || !linked) return;
    if (status.linked) {
      unlinked.classList.add('hidden');
      linked.classList.remove('hidden');
      const providerLabel = status.provider || 'Cloud Drive';
      const fileLabel = status.fileName || 'magpie-nest-backup.magpie.json';
      $('cloud-status-title').textContent = `☁ ${providerLabel} · ${fileLabel}`;
      $('cloud-status-time').textContent = formatRelativeSync(status.lastSyncedAt);
      $('toggle-cloud-auto').checked = Boolean(status.autoEnabled);
    } else {
      linked.classList.add('hidden');
      unlinked.classList.remove('hidden');
    }
  }

  function showToast(text, undoAction = null) {
    $('toast-text').textContent = text;
    state.lastUndoAction = undoAction;
    $('btn-toast-undo').classList.toggle('hidden', !undoAction);
    const t = $('toast');
    t.classList.remove('hidden');
    t.style.animation = 'none';
    void t.offsetWidth;
    t.style.animation = '';
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      t.classList.add('hidden');
      state.lastUndoAction = null;
    }, !undoAction ? 2600 : undoAction.type === 'stash' ? 5200 : 8000);
  }

  // Small talk must not replace the way back for something just thrown out
  function tossUndoShowing() {
    return Boolean(state.lastUndoAction && state.lastUndoAction.type === 'discard');
  }

  function showBirdMoment(line, durationMs = 920, carriedPayload = null, variant = 'stash') {
    return new Promise((resolve) => {
      $('bird-speech').textContent = line;
      const overlay = $('bird-overlay');
      if (wings.solid) {
        const ms = state.reduceMotion ? Math.min(420, durationMs) : durationMs;
        overlay.classList.remove('hidden');
        const size = Math.min(260, window.innerWidth * 0.62);
        wings.moment({ x: window.innerWidth / 2 - size * 0.42, y: window.innerHeight / 2 - (state.reduceMotion ? 110 : 40), facing: 'left', size, above: 0 }, ms);
        setTimeout(() => { overlay.classList.add('hidden'); resolve(); }, ms);
        return;
      }
      const carrier = $('bird-carrier');
      const loot = $('carried-loot');

      carrier.classList.toggle('discard-flight', variant === 'discard');

      if (carriedPayload) {
        loot.classList.remove('hidden');
        if (carriedPayload.kind === 'color') {
          loot.innerHTML = `<div class="mini-chip"><span style="background:${carriedPayload.hex || '#F4C430'}"></span></div>`;
        } else if (carriedPayload.stickerDataUrl) {
          loot.innerHTML = `<img src="${carriedPayload.stickerDataUrl}" alt="" />`;
        } else {
          loot.classList.add('hidden');
        }
      } else {
        loot.classList.add('hidden');
        loot.innerHTML = '';
      }

      overlay.classList.remove('hidden');
      if (!state.reduceMotion) {
        carrier.style.animation = 'none';
        loot.style.animation = 'none';
        void carrier.offsetWidth;
        carrier.style.animation = '';
        loot.style.animation = '';
      }
      setTimeout(() => {
        overlay.classList.add('hidden');
        carrier.classList.remove('discard-flight');
        loot.classList.add('hidden');
        resolve();
      }, state.reduceMotion ? Math.min(420, durationMs) : durationMs);
    });
  }

  // ---- Drop-off flight ----
  const LOOT_SIZE = 88;
  const CARRY_SCALE = 1.35; // she comes a little closer when she has a find in her beak
  const DROP_HEIGHT = 54;

  // A hidden page can pause animations, so never wait on one for longer than it should take
  function played(anim, ms) {
    return Promise.race([anim.finished.catch(() => {}), new Promise((r) => setTimeout(r, ms + 200))]);
  }

  function findElement(id) {
    return document.querySelector(`${state.isGridView ? '#grid-view .grid-card' : '#nest-canvas .nest-item'}[data-id="${id}"]`);
  }

  // ---- Her helping out ----
  const still = () => state.reduceMotion;
  // What she does is told to the page as 'magpie' events ({ name, ... }), for sounds and the like
  const tell = (name, detail) => window.dispatchEvent(new CustomEvent('magpie', { detail: { name, ...detail } }));
  const wings = MagpieNestBird.create({ layer: $('magpie-layer'), place: herPlace, still, above: highUp, onEvent: tell, onFrame: aroundHer })
    || MagpieWings.create({ layer: $('flight-layer'), perch: $('nest-watcher'), still });
  document.body.classList.toggle('bird3d', wings.solid);
  // The nest in the round, drawn with her light. Without it nest.js draws the flat one.
  let nest3d = wings.solid && window.MagpieNest3D ? MagpieNest3D.create({ onBack: () => { wovenNest = ''; if (!state.isGridView) drawNest(); } }) : null;
  if (nest3d) { nest3d.canvas.id = 'nest-solid'; nest3d.canvas.className = 'nest-weave bare'; $('nest-back').before(nest3d.canvas); }
  document.body.classList.toggle('solid-nest', Boolean(nest3d));
  if (wings.solid) $('empty-branch').append(pieceLook('branch', 11));

  // ---- One viewpoint for the nest, what lies in it, and her ----
  // Seen at a slant a nest looks shorter than it is, so on a tall screen it is made a little longer, but not so long that it turns small side on
  const LONGER = 1.15, LONGEST = 1.7;
  let nestTurn = 0, viewed = null;      // how far the nest has been turned, in radians
  function nestView() {
    // The page doesn't change size while the nest is being turned, and asking would hold every frame up
    if (viewed && spin.moving && viewed.solid && viewed.yaw === nestTurn) return viewed;
    const canvas = $('nest-canvas'), width = canvas.clientWidth || viewed?.width || window.innerWidth, page = canvas.clientHeight || viewed?.page || window.innerHeight - 160;
    const solid = Boolean(nest3d), height = solid && page > width ? Math.min(page * LONGER, width * LONGEST) : page;
    if (!viewed || viewed.width !== width || viewed.page !== page || viewed.yaw !== (solid ? nestTurn : 0) || viewed.solid !== solid) {
      viewed = MagpieNest3D.viewOf(solid ? { width, height, page, yaw: nestTurn, rim: MagpieNest.rimShape(width, height), reach: width < window.innerWidth ? 0.92 : 1.03 } : { width, height, tilt: 0 });
      viewed.solid = solid;
    }
    return viewed;
  }
  // How far above level she and the nest are seen from
  function highUp() { const v = nestView(); return v.tilt ? Math.PI / 2 - v.tilt : 0; }
  const RIM_TOP = 16;                   // the twigs on the rim, above its ground
  const LYING = 12;                     // how far above the ground a thing's middle lies, in px
  // Where a thing in the nest is on the page, from the nest's own corner
  function spotOf(thing) {
    const v = nestView(), x = (thing.x ?? 0.5) * v.width, y = (thing.y ?? 0.5) * v.height;
    return v.project(x, y, restOf(thing)?.z ?? v.ground(x, y) + LYING);
  }
  // How a find lies, once the nest has worked out what it lies on
  const restOf = (thing) => (nest3d ? nest3d.restOf(thing.id) : undefined);
  // How a thing lying there is seen: foreshortened, turned with the nest, and leaning a little where the nest slopes.
  // A thing in the hand is held level.
  function lieOf(thing, level = false) {
    const v = nestView(), [a, b, c, d] = v.flat;
    if (level || !v.tilt) return [a, b, c, d];
    const rest = restOf(thing);
    if (rest) return [a, b - v.up * rest.gx, c, d - v.up * rest.gy];
    const x = (thing.x ?? 0.5) * v.width, y = (thing.y ?? 0.5) * v.height, by = 36, k = (0.4 * v.up) / (by * 2);
    return [a, b - k * (v.ground(x + by, y) - v.ground(x - by, y)), c, d - k * (v.ground(x, y + by) - v.ground(x, y - by))];
  }
  const through = ([a, b, c, d], p) => ({ x: a * p.x + c * p.y, y: b * p.x + d * p.y });
  // Where her bill takes hold of a thing whose middle is at `middle`
  function gripOf(el, thing, middle, corner) {
    const p = through(lieOf(thing), MagpieWings.corner({ x: 0, y: 0 }, el.offsetWidth, el.offsetHeight, thing.angle ?? 0, thing.scale ?? 1, corner, reachOf(el)));
    return { x: middle.x + p.x, y: middle.y + p.y };
  }
  const degrees = (radians) => (radians * 180) / Math.PI;

  // Where she belongs when there is nothing to do: feet on something real, or null for off the page
  function herPlace() {
    if (!$('settings-modal').classList.contains('hidden')) {
      const r = $('settings-modal').firstElementChild.getBoundingClientRect();
      return { id: 'settings', x: r.right - 92, y: r.top + 3, facing: 'left', size: 150, above: 0, key: true, keyAt: middleOf($('btn-settings')) };
    }
    if (!$('studio-modal').classList.contains('hidden') || state.isGridView) return null;
    if (!state.finds.length && !nest3d) {
      const r = $('empty-branch').getBoundingClientRect();
      return { id: 'empty', x: r.left + r.width * 0.46, y: r.top + r.height * 0.5, facing: 'left', size: 250, above: 0, key: !state.movedIn };
    }
    const r = $('nest-canvas').getBoundingClientRect(), v = nestView(), rim = MagpieNest.rimShape(v.width, v.height);
    const empty = !state.finds.length, on = MagpieNest.rimPoint(rim, empty ? -1.42 : -1.08, nest3d ? 0 : -rim.thickness * 0.34), p = v.project(on.x, on.y, nest3d ? v.ground(on.x, on.y) + RIM_TOP : 0);
    return { id: empty ? 'empty' : 'rim', x: r.left + p.x, y: r.top + p.y, facing: 'left', key: empty && !state.movedIn, size: nest3d ? (empty ? 235 : 205) * v.zoom : 160, above: highUp(), turn: nest3d ? v.yaw - 0.25 : 0 };
  }

  // The parts of the page a finger can touch her by go where she goes
  function aroundHer({ body, feet, mode }) {
    castShadow(body, feet, mode);
    const watcher = $('nest-watcher'), knob = $('turn-knob');
    const place = (el, box) => { el.style.left = `${body.x - box.left}px`; el.style.top = `${body.y - box.top}px`; };
    if (!knob.classList.contains('hidden')) place(knob, $('nest-canvas').getBoundingClientRect());
    else if (!watcher.classList.contains('hidden')) {
      place(watcher, $('nest-canvas').getBoundingClientRect());
      watcher.classList.toggle('away', mode !== 'stand');
    }
  }

  // Her shadow on the nest, down and to the right of her like every other
  function castShadow(body, feet, mode) {
    const el = $('her-shadow'), standing = mode === 'stand', k = nestView().zoom, box = nest3d && !state.isGridView && mode !== 'away' ? $('nest-canvas').getBoundingClientRect() : null;
    const from = standing ? feet : body, dx = (standing ? 14 : 30) * k, dy = (standing ? 2 : 80) * k;
    const on = Boolean(box) && from.x > box.left && from.x < box.right && from.y > box.top && from.y < box.bottom;
    el.classList.toggle('near', on && standing);
    el.classList.toggle('far', on && !standing);
    if (on) el.style.transform = `translate(${(from.x - box.left + dx).toFixed(1)}px, ${(from.y - box.top + dy).toFixed(1)}px) scale(${k.toFixed(3)})`;
  }

  // Where the middle of something in the nest is right now, mid-animation or not
  function middleOf(el) {
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }

  // Where there is something to hold: a cut-out's own edge, or the ends of a nest piece
  const PIECE_REACH = [[0.88, 0.3], [0.88, 0.3], [0.88, 0.3], [0.88, 0.3]];
  const reaches = new WeakMap();
  function reachOf(el) {
    if (el.classList.contains('nest-piece')) return PIECE_REACH;
    const img = el.querySelector('img');
    if (!img || !img.complete || !img.naturalWidth) return undefined;
    if (!reaches.has(img)) {
      const size = 48, canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      // The picture sits inside its box without stretching
      const fit = Math.min(img.offsetWidth / img.naturalWidth, img.offsetHeight / img.naturalHeight);
      const w = (size * img.naturalWidth * fit) / img.offsetWidth, h = (size * img.naturalHeight * fit) / img.offsetHeight;
      ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
      const { data } = ctx.getImageData(0, 0, size, size);
      reaches.set(img, MagpieWings.cutoutReach((x, y) => data[(y * size + x) * 4 + 3] > 100, size));
    }
    return reaches.get(img);
  }

  function roomiestCorner(el, thing) {
    return MagpieWings.bestCorner(middleOf(el), el.offsetWidth, el.offsetHeight, thing.angle ?? 0, thing.scale ?? 1, $('nest-canvas').getBoundingClientRect(), reachOf(el), heldCorner(el), wings.solid ? 60 : 44, wings.stance, (p) => through(lieOf(thing), p));
  }

  let hold = null;
  const isHolding = (el) => Boolean(hold) && hold.el === el && wings.follows(hold.where);
  const heldCorner = (el) => (isHolding(el) ? hold.corner : -1);

  // She takes hold of it by a corner and keeps hold wherever it goes. stand: it is staying put, so she does it
  // on her feet
  function takeHold(el, get, corner = roomiestCorner(el, get()), arrive = null, stand = false) {
    finishFlight();
    if (!isHolding(el) || hold.corner !== corner) {
      let flip = false;
      hold = {
        el, corner,
        where() {
          if (!el.isConnected || !el.offsetWidth) return null;
          const thing = get(), middle = middleOf(el);
          const grip = gripOf(el, thing, middle, corner);
          const pose = wings.stance(middle, grip, flip);
          flip = pose.flip;
          return { x: grip.x, y: grip.y, tilt: pose.tilt, flip };
        }
      };
    }
    wings.help(hold.where, { arrive, hold: true, stand });
  }

  // She brings a nest piece in from wherever she is, already holding it the way she'll set it down.
  // Returns the corner she has it by.
  function bringIn(el, get) {
    const thing = get(), corner = roomiestCorner(el, thing);
    if (state.reduceMotion) return corner;
    const from = wings.position(), pose = el.style.transform;
    const grip = gripOf(el, thing, middleOf(el), corner);
    const dx = from.x - grip.x, dy = from.y - grip.y;
    el.animate([
      { transform: `translate(${dx}px, ${dy}px) ${pose}`, easing: 'cubic-bezier(0.4, 0, 0.3, 1)' },
      { transform: `translate(0, -12px) ${pose}`, offset: 0.82, easing: 'ease-in' },
      { transform: `translate(0, 0) ${pose}` }
    ], { duration: 540 });
    return corner;
  }

  // Ends a flight early with everything where it belongs
  function finishFlight() {
    if (state.flight) state.flight.finish();
  }

  // Where the last thing flung out went, for when she fetches it back
  function outside() {
    return state.wentOut || { x: window.innerWidth + 130, y: window.innerHeight * 0.4 };
  }

  // What she carries it as
  function lootOf(find) {
    if (find.kind === 'color') {
      const chip = document.createElement('div');
      chip.className = 'loot-chip';
      const swatch = document.createElement('span');
      swatch.style.background = find.hex || '#F4C430';
      chip.appendChild(swatch);
      return chip;
    }
    const img = document.createElement('img');
    img.src = MagpieDepth.srcOf(find.stickerDataUrl);
    img.alt = '';
    return img;
  }

  // She picks a find up at `from`, drops it on its spot, then goes home. New finds come up from the
  // shutter button. Resolves when it drops.
  // The find is already saved, so closing the app mid-flight loses nothing.
  async function carryToNest(find, onDrop, from = middleOf($('btn-open-camera'))) {
    finishFlight();
    hideKnob();
    state.carryingId = find.id;
    render();
    let dropped = false;

    const drop = () => {
      if (dropped) return;
      dropped = true;
      if (state.carryingId === find.id) state.carryingId = null;
      const el = findElement(find.id);
      if (el) {
        el.classList.remove('carried');
        settleDown(el, find);
        if (!state.reduceMotion) {
          looseFor(el, 'landing', 460);
          const base = el.classList.contains('nest-item') ? el.style.transform : '';
          el.animate([
            { transform: `translateY(${-DROP_HEIGHT}px) ${base} scale(0.6)`, easing: 'cubic-bezier(0.5, 0, 0.9, 0.6)' },
            { transform: `translateY(0) ${base} scale(1.05, 0.94)`, offset: 0.5, easing: 'ease-out' },
            { transform: `translateY(-12px) ${base} scale(1)`, offset: 0.74, easing: 'ease-in' },
            { transform: `translateY(0) ${base} scale(1)` }
          ], { duration: 460 });
          if (!state.isGridView) setTimeout(() => spawnLandingGlint(parseFloat(el.style.left), parseFloat(el.style.top)), 220);
        }
      }
      haptic('stash');
      if (onDrop) onDrop();
    };

    if (state.reduceMotion) {
      await showBirdMoment('Ooh, shiny.', 420, find, 'stash');
      drop();
      return;
    }

    const el = findElement(find.id);
    if (!el) { drop(); return; }
    if (state.isGridView) el.scrollIntoView({ block: 'nearest' });

    let spot = middleOf(el);
    const over = (up) => () => {
      const now = findElement(find.id);
      if (now && now.offsetWidth) spot = middleOf(now);
      return { x: spot.x, y: spot.y - DROP_HEIGHT - LOOT_SIZE / 2 - up, scale: CARRY_SCALE };
    };

    await new Promise((resolve) => {
      const flight = {
        over: false,
        finish() {
          if (flight.over) return;
          flight.over = true;
          clearTimeout(flight.late);
          if (state.flight === flight) state.flight = null;
          wings.letGo();
          drop();
          // Up a little with the weight gone, then home, unless there is something else to do
          wings.help(over(26), { linger: 200 });
          resolve();
        }
      };
      state.flight = flight;
      // A hidden page draws no frames, and then she never gets there
      flight.late = setTimeout(flight.finish, 3500);
      wings.help(() => ({ ...from, scale: CARRY_SCALE }), {
        near: 34,
        take: () => lootOf(find),
        arrive: () => wings.help(over(0), { arrive: flight.finish })
      });
    });
  }

  function spawnLandingGlint(px, py) {
    if (state.reduceMotion) return;
    const canvas = $('nest-canvas');
    const ripple = document.createElement('div');
    ripple.className = 'glint-ripple';
    ripple.style.left = `${px}px`;
    ripple.style.top = `${py}px`;
    canvas.appendChild(ripple);
    setTimeout(() => ripple.remove(), 700);

    const offsets = [[-46, -34], [48, -28], [-38, 42], [44, 36], [0, -56]];
    offsets.forEach(([dx, dy], idx) => {
      const mote = document.createElement('div');
      mote.className = 'sparkle-mote';
      mote.textContent = idx % 2 === 0 ? '✦' : '✧';
      mote.style.left = `${px}px`;
      mote.style.top = `${py}px`;
      mote.style.setProperty('--dx', `${dx}px`);
      mote.style.setProperty('--dy', `${dy}px`);
      canvas.appendChild(mote);
      setTimeout(() => mote.remove(), 760);
    });
  }

  // ---- Glint Search & Layering ----
  function computeGlintScores() {
    const q = state.glintQuery.trim().toLowerCase();
    const hasSearch = Boolean(q || state.glintRgb);
    const scores = new Map();
    if (!hasSearch) return { hasSearch: false, scores, matchCount: state.finds.length };

    let targetRgb = state.glintRgb;
    let recipe = null;
    if (!targetRgb && q) {
      if (MagpieColor.GLINT_RECIPES[q]) recipe = MagpieColor.GLINT_RECIPES[q];
      else if (MagpieColor.NAMED_COLORS[q]) targetRgb = MagpieColor.hexToRgb(MagpieColor.NAMED_COLORS[q]);
      else if (/^#?[0-9a-f]{3}([0-9a-f]{3})?$/i.test(q)) targetRgb = MagpieColor.hexToRgb(q);
    }

    let matchCount = 0;
    for (const f of state.finds) {
      let score = 0;
      if (recipe) score = MagpieColor.scorePaletteAgainstRecipe(f.palette, recipe);
      else if (targetRgb) score = MagpieColor.scorePaletteAgainstRgb(f.palette, targetRgb.r, targetRgb.g, targetRgb.b);
      if (q) {
        const hay = [f.note, f.fontName, f.colorName, f.hex, f.title, f.kind].filter(Boolean).join(' ').toLowerCase();
        if (hay.includes(q)) score = Math.max(score, 0.92);
      }
      const matched = score >= 0.34;
      if (matched) matchCount++;
      scores.set(f.id, { score, matched });
    }
    return { hasSearch: true, scores, matchCount };
  }

  function getVisibleLayerFinds() {
    const mine = state.finds.filter((f) => f.level === 'mine');
    const rest = state.finds
      .filter((f) => f.level !== 'mine')
      .sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));

    const slotsPerLayer = Math.max(10, LAYER_SIZE - mine.length);
    const totalLayers = Math.max(1, Math.ceil(rest.length / slotsPerLayer));
    if (state.layerIndex >= totalLayers) state.layerIndex = totalLayers - 1;
    if (state.layerIndex < 0) state.layerIndex = 0;

    const start = state.layerIndex * slotsPerLayer;
    const slice = rest.slice(start, start + slotsPerLayer);
    return { visible: state.layerIndex === 0 ? [...slice, ...mine] : slice, totalLayers };
  }

  function escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function buildFindVisual(find) {
    if (find.kind === 'color') {
      if (nest3d) return MagpieDepth.wrap(cardPicture(find), drawSoon);
      const card = document.createElement('div');
      card.className = 'paint-chip-card';
      card.innerHTML = `
        <div class="paint-chip-swatch" style="background:${find.hex || '#F4C430'}"></div>
        <div class="paint-chip-hex">${find.hex || '#F4C430'}</div>
        <div class="paint-chip-name">${escapeHtml(find.colorName || 'Shiny Swatch')}</div>
      `;
      return card;
    }
    const img = document.createElement('img');
    img.src = find.stickerDataUrl;
    img.alt = find.note || find.fontName || find.title || 'Shiny find';
    img.draggable = false;
    return MagpieDepth.wrap(img, drawSoon);
  }

  // A colour's card as a picture, so that it can lie in the solid nest like any other find
  function cardPicture(find) {
    const k = 3, w = 116, h = 142, c = document.createElement('canvas'), ctx = c.getContext('2d'), style = getComputedStyle(document.documentElement), font = (name) => style.getPropertyValue(name).trim() || 'serif';
    c.width = w * k; c.height = h * k;
    ctx.scale(k, k);
    const box = (x, y, bw, bh, r, colour) => { ctx.fillStyle = colour; ctx.beginPath(); ctx.roundRect(x, y, bw, bh, r); ctx.fill(); };
    box(0, 0, w, h, 8, '#F6F1E5');
    box(8, 8, w - 16, 82, 5, find.hex || '#F4C430');
    ctx.fillStyle = '#1A2233';
    ctx.font = '700 12.5px ' + font('--font-mono');
    ctx.fillText(find.hex || '#F4C430', 8, 109, w - 16);
    ctx.fillStyle = '#475569';
    ctx.font = '11.5px ' + font('--font-display');
    let name = find.colorName || 'Shiny Swatch';
    while (name.length > 2 && ctx.measureText(name).width > w - 16) name = name.replace(/…$/, '').slice(0, -1) + '…';
    ctx.fillText(name, 8, 127);
    const img = document.createElement('img');
    img.className = 'card-picture';
    img.src = c.toDataURL();
    img.alt = (find.colorName || 'Shiny Swatch') + ' ' + (find.hex || '');
    img.draggable = false;
    return img;
  }

  // ---- Finds lying in the solid nest ----
  // At rest a find is part of the nest's drawing, so the rim and the twigs hide it like anything else in there.
  // In the hand, in the air or picked out by a search it is loose, on top of everything.
  const LOOSE = ['dragging', 'settling', 'rummaging', 'carried', 'landing', 'just-stashed', 'glinting', 'dimmed'];
  const isLoose = (el) => state.building || LOOSE.some((c) => el.classList.contains(c));
  let soon = 0;
  function drawSoon() { clearTimeout(soon); soon = setTimeout(() => { if (!state.isGridView) drawNest(); }, 40); }
  function looseFor(el, why, ms) {
    el.classList.add(why);
    setTimeout(() => { el.classList.remove(why); if (!state.isGridView) drawNest(); }, ms);
  }
  // A find with its picture, the way nest3d.js wants it, or null while there is no picture
  function sheetOf(el, find) {
    const cut = el.querySelector('.cut'), face = cut && MagpieDepth.faceOf(cut);
    return face ? { id: find.id, x: find.x, y: find.y, angle: find.angle, scale: find.scale, face } : null;
  }
  function findSheets(all = false) {
    const finds = new Map(state.finds.map((f) => [f.id, f]));
    return [...$('nest-canvas').querySelectorAll('.nest-item')].filter((el) => finds.has(el.dataset.id) && (all || !isLoose(el)))
      .sort((a, b) => a.style.zIndex - b.style.zIndex).map((el) => sheetOf(el, finds.get(el.dataset.id))).filter(Boolean);
  }
  // Works out how a find is going to lie before it is put down, so that it doesn't jump when it gets there
  function settleDown(el, find) {
    const sheet = nest3d && el.classList.contains('nest-item') ? sheetOf(el, find) : null;
    if (sheet && nest3d.settle(sheet)) lay(el, find);
  }
  // Where in the nest something let go of at a spot of the page ends up
  function dropSpot(el, thing, X, Y) {
    const v = nestView(), sheet = nest3d ? sheetOf(el, thing) : null, first = sheet && nest3d.at(v, X, Y);
    if (!first) return v.find(X, Y, LYING);
    let p = first;
    for (let i = 0; i < 4; i++) { const rest = nest3d.settle({ ...sheet, x: p.x / v.width, y: p.y / v.height }); p = v.unproject(X, Y, rest ? rest.z : first.z); }
    return p;
  }
  // The find to be seen where a finger came down, or just next to it. What the rim hides can't be taken hold of.
  function findUnder(e) {
    const box = $('nest-canvas').getBoundingClientRect(), v = nestView(), look = (dx, dy) => nest3d.at(v, e.clientX - box.left + dx, e.clientY - box.top + dy)?.id;
    for (const r of [0, 7, 14]) for (let i = 0; i < (r ? 8 : 1); i++) { const id = look(r * Math.cos(i * 0.785), r * Math.sin(i * 0.785)); if (id) return findElement(id); }
    return null;
  }
  // Nothing there but nest
  function bareAt(e) {
    if (e.target.closest('button, .nest-piece')) return false;
    const el = e.target.closest('.nest-item');
    return !el || Boolean(nest3d && el.classList.contains('woven') && !findUnder(e));
  }
  // A find's little badge goes behind the rim with it
  function hideBadges() {
    const v = nestView();
    for (const el of $('nest-canvas').querySelectorAll('.mine-tier, .very-shiny-tier')) {
      const find = state.finds.find((f) => f.id === el.dataset.id), rest = find && restOf(find);
      if (!rest || !el.classList.contains('woven')) { el.classList.remove('behind'); continue; }
      const at = spotOf(find), p = through(lieOf(find), MagpieWings.corner({ x: 0, y: 0 }, el.offsetWidth, el.offsetHeight, find.angle ?? 0, find.scale ?? 1, 0)), seen = nest3d.at(v, at.x + p.x, at.y + p.y);
      el.classList.toggle('behind', Boolean(seen) && seen.id !== find.id && seen.z > rest.z + 16);
    }
  }

  // Keeps the light coming from the same side while a thing turns
  let litAt = 0;
  function relight(el, thing, now = true) {
    const cut = el.querySelector('.cut'), angle = (thing.angle ?? 0) + degrees(nestView().yaw);
    if (cut) { MagpieDepth.light(cut, angle); return; }
    const look = el.querySelector('.piece-look');
    if (look) lightLook(look, angle, thing.scale, now, thing.angle ?? 0);
  }

  function lightLook(look, angle, scale, now = true, lies = angle) {
    if (!nest3d || Math.abs((look.angle ?? 999) - angle) < 4 || (!now && performance.now() - litAt < 90)) return;
    litAt = performance.now();
    if (nest3d.sprite(look.dataset.kind, look.dataset.seed, { angle: lies, scale, view: look.closest('.nest-piece') ? nestView() : null, canvas: look.firstChild })) look.angle = angle;
    else if (!nest3d.away()) flatNest();
  }

  function render() {
    const activeNest = state.nests.find((n) => n.id === state.activeNestId) || state.nests[0];
    $('nest-name').textContent = activeNest && activeNest.name !== 'My Nest' ? activeNest.name : 'Magpie';
    $('nest-count').textContent = String(state.finds.length);
    if (!state.isGridView) renderNestPieces(activeNest);

    const { hasSearch, scores, matchCount } = computeGlintScores();
    const statusEl = $('glint-status');
    if (hasSearch) {
      statusEl.classList.remove('hidden');
      statusEl.textContent = matchCount > 0
        ? `${matchCount} shiny match${matchCount === 1 ? '' : 'es'} glinting at the top.`
        : 'Nothing that glints like that.';
    } else {
      statusEl.classList.add('hidden');
    }

    const empty = state.finds.length === 0;
    if (!empty) moveIn();
    else showEmptyMagpie();
    $('empty-state').classList.toggle('hidden', !empty || state.isGridView);
    $('nest-watcher').classList.toggle('hidden', empty || state.isGridView);

    const { visible, totalLayers } = getVisibleLayerFinds();
    const showLayers = !state.isGridView && totalLayers > 1;
    $('layer-bar').classList.toggle('hidden', !showLayers);
    if (showLayers) {
      $('layer-label').textContent = state.layerIndex === 0
        ? `Top Layer · 1 / ${totalLayers}`
        : `Depth ${state.layerIndex + 1} / ${totalLayers}`;
      $('btn-layer-up').disabled = state.layerIndex === 0;
      $('btn-layer-down').disabled = state.layerIndex >= totalLayers - 1;
    }

    if (state.isGridView) {
      $('nest-canvas').classList.add('hidden');
      $('grid-view').classList.remove('hidden');
      renderGridView(hasSearch, scores);
    } else {
      $('grid-view').classList.add('hidden');
      $('nest-canvas').classList.remove('hidden');
      renderNestCanvas(hasSearch ? state.finds : visible, hasSearch, scores);
      drawNest();
    }
    placeKnob();
    wings.refresh();
  }

  function moveIn() {
    if (state.movedIn) return;
    state.movedIn = true;
    MagpieStore.setSetting('movedIn', true);
  }

  function showEmptyMagpie() {
    const img = $('empty-magpie');
    const src = state.movedIn ? 'icons/magpie-perched.svg' : 'icons/magpie-key.svg';
    if (img.getAttribute('src') === src) return;
    img.src = src;
    img.alt = state.movedIn ? 'Magpie standing in the empty nest' : 'Magpie holding a brass key';
  }

  function renderNestCanvas(items, hasSearch, scores) {
    const canvas = $('nest-canvas');
    const existingMap = new Map();
    canvas.querySelectorAll('.nest-item').forEach((el) => existingMap.set(el.dataset.id, el));

    const keepIds = new Set(items.map((f) => f.id));
    for (const [id, el] of existingMap.entries()) {
      if (!keepIds.has(id)) {
        el.remove();
        existingMap.delete(id);
      }
    }

    for (const find of items) {
      let el = existingMap.get(find.id);
      const isNew = !el;
      if (isNew) {
        el = document.createElement('div');
        el.className = 'nest-item';
        el.dataset.id = find.id;
        el.dataset.ver = String(find.updatedAt || find.createdAt);
        el.appendChild(buildFindVisual(find));
        attachHandling(el, {
          get: () => state.finds.find((f) => f.id === find.id) || find,
          save: (f) => { MagpieStore.saveFind(f); queueCloudBackup(); },
          raise: (f) => { f.zIndex = ++state.maxZ; el.style.zIndex = String(f.zIndex); },
          tap: (f, handle) => { openInspector(f.id); state.lookedAt = handle; },
          fling: (f, vx, vy) => flingOut(el, f, vx, vy),
          margin: { x: 0.08, y: 0.1 }
        });
        canvas.appendChild(el);
      } else {
        const ver = String(find.updatedAt || find.createdAt);
        if (el.dataset.ver !== ver && !state.isRummaging) {
          el.dataset.ver = ver;
          el.innerHTML = '';
          el.appendChild(buildFindVisual(find));
        }
      }

      el.classList.toggle('mine-tier', find.level === 'mine');
      el.classList.toggle('very-shiny-tier', find.level === 'very_shiny');
      el.classList.toggle('rummaging', state.isRummaging);
      el.classList.toggle('carried', state.carryingId === find.id);

      if (hasSearch) {
        const info = scores.get(find.id);
        el.classList.toggle('glinting', Boolean(info && info.matched));
        el.classList.toggle('dimmed', !info || !info.matched);
      } else {
        el.classList.remove('glinting', 'dimmed');
      }

      const { x: px, y: py } = lay(el, find);
      el.style.zIndex = String(find.zIndex || 10);
      relight(el, find);

      if (state.justStashedId === find.id) {
        state.justStashedId = null;
        looseFor(el, 'just-stashed', 620);
        spawnLandingGlint(px, py);
      }
    }
  }

  const flatness = (thing, level) => `matrix(${lieOf(thing, level).map((n) => n.toFixed(4)).join()}, 0, 0)`;

  // Puts a thing where it lies
  function lay(el, thing) {
    const at = spotOf(thing);
    el.style.left = `${at.x.toFixed(1)}px`;
    el.style.top = `${at.y.toFixed(1)}px`;
    el.style.transform = restingPose(thing);
    return at;
  }

  function restingPose(thing, lift = 1) {
    return `translate(-50%, -50%) ${flatness(thing, lift > 1)} rotate(${thing.angle ?? 0}deg) scale(${(thing.scale ?? 1) * lift})`;
  }

  // Moving, turning, resizing and flinging, the same for finds and for the pieces the nest is built from.
  // One finger moves it. A second finger anywhere turns and resizes it. Shift + wheel turns, wheel resizes.
  const downs = new WeakMap();
  function attachHandling(el, { get, save, raise, tap, fling, margin }) {
    const canvas = $('nest-canvas');
    const fingers = new Map();
    let start = null, moved = false, trail = [], held = { x: 0, y: 0 }, thing = null;

    // Movement is measured from here; starts over whenever a finger joins or leaves
    const rebase = () => {
      start = { at: [...fingers.values()].map((p) => ({ ...p })), x: held.x, y: held.y, angle: thing.angle ?? 0, scale: thing.scale ?? 1 };
      trail = [];
    };

    const join = (e) => {
      if (fingers.size >= 2) return;
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try { el.setPointerCapture(e.pointerId); } catch (_) {}
      rebase();
    };

    const down = (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      e.stopPropagation();
      if (state.held && state.held.el.isConnected) return;
      fingers.clear();
      thing = get();
      hideKnob(el);
      held = spotOf(thing);
      moved = false;
      state.held = { el, join };
      join(e);
      trail = [{ t: e.timeStamp, x: e.clientX, y: e.clientY }];
      raise(thing);
      relight(el, thing);
      el.classList.add('dragging');
      drawNest();
      el.style.transform = restingPose(thing, 1.07);
    };
    downs.set(el, down);
    el.addEventListener('pointerdown', (e) => {
      if (!nest3d || !el.classList.contains('woven') || el.classList.contains('nest-piece') || state.held) { down(e); return; }
      const seen = findUnder(e);
      if (seen && downs.has(seen)) downs.get(seen)(e);
    });

    el.addEventListener('pointermove', (e) => {
      const finger = fingers.get(e.pointerId);
      if (!finger) return;
      finger.x = e.clientX;
      finger.y = e.clientY;
      const now = [...fingers.values()];
      if (now.length === 2) {
        const { turn, zoom, dx, dy } = MagpieNest.twist(start.at[0], start.at[1], now[0], now[1]);
        if (!moved) takeHold(el, get);
        moved = true;
        thing.angle = MagpieNest.normalAngle(start.angle + turn);
        thing.scale = MagpieNest.clampScale(start.scale * zoom);
        held = { x: start.x + dx, y: start.y + dy };
        el.style.transform = restingPose(thing, 1.07);
        relight(el, thing, false);
      } else {
        const dx = finger.x - start.at[0].x, dy = finger.y - start.at[0].y;
        if (!moved && Math.hypot(dx, dy) > 6) {
          moved = true;
          if (!state.reduceMotion) takeHold(el, get);
        }
        if (!moved) return;
        trail.push({ t: e.timeStamp, x: e.clientX, y: e.clientY });
        if (trail.length > 40) trail.shift();
        // It follows the finger right to the rim; letting go decides whether it stays
        held = { x: start.x + dx, y: start.y + dy };
      }
      el.style.left = `${Math.round(held.x)}px`;
      el.style.top = `${Math.round(held.y)}px`;
    });

    const finish = (e, cancelled) => {
      if (!fingers.delete(e.pointerId)) return;
      if (fingers.size) { rebase(); return; }
      state.held = null;
      el.classList.remove('dragging');
      if (moved) {
        const rect = canvas.getBoundingClientRect();
        const { vx, vy } = MagpieFlight.releaseVelocity(trail, e.timeStamp);
        if (!cancelled && MagpieFlight.clearsRim(held.x, held.y, vx, vy, rect.width, rect.height)) {
          fling(thing, vx, vy);
          return;
        }
        const v = nestView(), at = dropSpot(el, thing, held.x, held.y);
        thing.x = Math.max(margin.x, Math.min(1 - margin.x, at.x / v.width));
        thing.y = Math.max(margin.y, Math.min(1 - margin.y, at.y / v.height));
        looseFor(el, 'settling', 280);
        settleDown(el, thing);
        lay(el, thing);
      }
      el.style.transform = restingPose(thing);
      relight(el, thing);
      if (moved) save(thing);
      if (moved || state.building) pick({ el, get, save });
      if (!moved && !state.building) wings.home();
      if (!moved && tap && !cancelled) tap(thing, { el, get, save });
    };
    el.addEventListener('pointerup', (e) => finish(e, false));
    el.addEventListener('pointercancel', (e) => finish(e, true));
    // Keep the browser's own gestures out of it. Otherwise the tap that opens a sheet goes on to click
    // whatever the sheet put under the finger, and the first tap after a flick is swallowed.
    el.addEventListener('touchstart', (e) => {
      e.preventDefault();
      if (document.activeElement) document.activeElement.blur();
    }, { passive: false });

    el.addEventListener('wheel', (e) => {
      if (bareAt(e)) return;
      e.preventDefault();
      const t = get(), delta = e.deltaY || e.deltaX;
      if (e.shiftKey) t.angle = MagpieNest.normalAngle((t.angle || 0) + (delta > 0 ? 7 : -7));
      else t.scale = MagpieNest.clampScale((t.scale || 1) + (delta > 0 ? -0.07 : 0.07));
      el.style.transform = restingPose(t);
      relight(el, t);
      save(t);
      if (state.picked && state.picked.el === el) { drawNest(); placeKnob(); restKnob(); }
      else pick({ el, get, save });
    }, { passive: false });
  }

  // ---- The turn knob ----
  function pick(picked) {
    if (state.picked) state.picked.el.classList.remove('picked');
    state.picked = picked;
    relight(picked.el, picked.get());
    picked.el.classList.add('picked');
    drawNest();
    $('btn-piece-out').disabled = !state.building;
    placeKnob();
    restKnob();
  }

  // `held` is what the finger just took, which she needn't let go of
  function hideKnob(held = null) {
    clearTimeout(state.knobTimer);
    if (state.picked) state.picked.el.classList.remove('picked');
    state.picked = null;
    drawNest();
    $('turn-knob').classList.add('hidden');
    $('turn-hint').classList.add('hidden');
    if (!state.flight && !(held && isHolding(held))) wings.home();
    $('btn-piece-out').disabled = true;
  }

  // Outside building it goes away by itself, so it never sits on top of the finds
  function restKnob() {
    clearTimeout(state.knobTimer);
    if (!state.building) state.knobTimer = setTimeout(() => hideKnob(), 6000);
  }

  function placeKnob() {
    const p = state.picked;
    if (!p) return;
    if (!p.el.isConnected || state.isGridView || state.isRummaging) { hideKnob(); return; }
    const { el } = p, thing = p.get(), canvas = $('nest-canvas');
    const middle = spotOf(thing);
    const shape = [middle, el.offsetWidth, el.offsetHeight, thing.angle ?? 0, thing.scale ?? 1];
    const corner = MagpieWings.bestCorner(...shape, { left: 0, top: 0, right: canvas.clientWidth, bottom: canvas.clientHeight }, reachOf(el), heldCorner(el), wings.solid ? 60 : 44, wings.stance, (q) => through(lieOf(thing), q));
    p.corner = corner;
    takeHold(el, p.get, corner, null, true);
    const grip = gripOf(el, thing, middle, corner);
    const { body } = wings.stance(middle, grip);
    const knob = $('turn-knob');
    knob.style.left = `${body.x}px`;
    knob.style.top = `${body.y}px`;
    knob.classList.remove('hidden');
    drawTurnHint(middle, grip);
    $('turn-hint').classList.remove('hidden');
  }

  // A direction on the page, as one in the nest
  function flatten(p) {
    const [a, b, c, d] = nestView().flat, k = a * d - b * c;
    return { x: (d * p.x - c * p.y) / k, y: (a * p.y - b * p.x) / k };
  }

  // Little arrows either side of her, along the way she swings
  function drawTurnHint(middle, grip) {
    const lie = nestView().flat, g = flatten({ x: grip.x - middle.x, y: grip.y - middle.y });
    const r = Math.max(46, Math.hypot(g.x, g.y)) + 12;
    const at = Math.atan2(g.y, g.x);
    const point = (a, reach) => { const p = through(lie, { x: Math.cos(a) * reach, y: Math.sin(a) * reach }); return `${(middle.x + p.x).toFixed(1)} ${(middle.y + p.y).toFixed(1)}`; };
    const gap = 30 / r, tip = gap + 34 / r, barb = tip - 8 / r;
    $('turn-hint').firstElementChild.setAttribute('d', [1, -1].map((way) =>
      `M${[0, 1, 2, 3, 4, 5, 6].map((i) => point(at + (gap + ((tip - gap) * i) / 6) * way, r)).join('L')}`
      + `M${point(at + barb * way, r - 6)}L${point(at + tip * way, r)}L${point(at + barb * way, r + 6)}`).join(''));
  }

  function bindKnob() {
    const knob = $('turn-knob');
    let turning = null;
    knob.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      const p = state.picked;
      if (!p || turning) return;
      clearTimeout(state.knobTimer);
      const rect = $('nest-canvas').getBoundingClientRect(), thing = p.get();
      const mid = spotOf(thing);
      const bearing = (ev) => { const p = flatten({ x: ev.clientX - rect.left - mid.x, y: ev.clientY - rect.top - mid.y }); return degrees(Math.atan2(p.y, p.x)); };
      turning = { id: e.pointerId, p, thing, bearing, from: bearing(e), angle: thing.angle ?? 0 };
      try { knob.setPointerCapture(e.pointerId); } catch (_) {}
      p.el.classList.add('dragging');
      drawNest();
    });
    knob.addEventListener('pointermove', (e) => {
      if (!turning || e.pointerId !== turning.id) return;
      turning.thing.angle = MagpieNest.snapAngle(turning.angle + turning.bearing(e) - turning.from);
      turning.p.el.style.transform = restingPose(turning.thing);
      relight(turning.p.el, turning.thing, false);
      const { el, corner } = turning.p, { thing } = turning, middle = spotOf(thing);
      drawTurnHint(middle, gripOf(el, thing, middle, corner));
    });
    const letGo = (e) => {
      if (!turning || e.pointerId !== turning.id) return;
      const { p, thing } = turning;
      turning = null;
      p.el.classList.remove('dragging');
      relight(p.el, thing);
      settleDown(p.el, thing);
      drawNest();
      p.save(thing);
      haptic('tap');
      placeKnob();
      restKnob();
    };
    knob.addEventListener('pointerup', letGo);
    knob.addEventListener('pointercancel', letGo);
    knob.addEventListener('keydown', (e) => {
      const step = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5 }[e.key];
      if (!step || !state.picked) return;
      e.preventDefault();
      const { el, get, save } = state.picked, thing = get();
      thing.angle = MagpieNest.normalAngle((thing.angle ?? 0) + step);
      el.style.transform = restingPose(thing);
      relight(el, thing);
      save(thing);
      drawNest();
      placeKnob();
      restKnob();
    });

    // A second finger joins whatever is already held, wherever it lands
    const canvas = $('nest-canvas');
    canvas.addEventListener('pointerdown', (e) => {
      if (!state.held || !state.held.el.isConnected) return;
      e.stopPropagation();
      state.held.join(e);
    }, true);
    canvas.addEventListener('pointerdown', (e) => { if (!e.target.closest('button')) hideKnob(); });
  }

  // ---- Turning the whole nest ----
  // A finger on any bare part of it takes hold there and the nest comes along, like something on a table.
  // Let go in a turn, it runs on a little.
  const spin = { id: null, moving: false, speed: 0, frame: 0, last: 0, at: null, from: null, due: 0 };
  const turningNest = () => spin.id !== null || spin.moving;

  function turnNest() {
    const pieces = new Map((activeNest()?.pieces || []).map((p) => [p.id, p])), finds = new Map(state.finds.map((f) => [f.id, f]));
    wings.bird.busy();
    nest3d.turn(nestView(), spin.moving);
    for (const el of $('nest-canvas').querySelectorAll('.nest-item')) {
      const find = finds.get(el.dataset.id);
      if (find && !el.classList.contains('dragging')) lay(el, find);
    }
    // The pieces are in the nest's own drawing; their places only have to be right for the next finger
    if (!spin.moving) for (const el of $('nest-pieces').children) if (pieces.has(el.dataset.id)) lay(el, pieces.get(el.dataset.id));
    if (!spin.moving || spin.due % 3 === 0) hideBadges();
    // Fresh light on one loose find a frame, and on all of them at the end
    const lit = [...$('nest-canvas').querySelectorAll('.nest-item:not(.woven)')];
    for (const el of spin.moving ? lit.slice(spin.due % (lit.length || 1), (spin.due++ % (lit.length || 1)) + 1) : lit) if (finds.has(el.dataset.id)) relight(el, finds.get(el.dataset.id));
    wings.refresh();
  }

  function spinOn(now) {
    spin.frame = 0;
    const dt = Math.min(0.05, (now - spin.last) / 1000);
    spin.last = now;
    if (spin.id === null) {
      nestTurn += spin.speed * dt;
      spin.speed *= Math.exp(-dt * 3.4);
      // Nearly the right way round is meant to be the right way round
      const off = Math.atan2(Math.sin(nestTurn), Math.cos(nestTurn));
      if (Math.abs(off) < 0.13 && Math.abs(spin.speed) < 0.6) { nestTurn -= off * (1 - Math.exp(-dt * 9)); spin.speed *= Math.exp(-dt * 9); if (Math.abs(off) < 0.002) { nestTurn -= off; spin.speed = 0; } }
      if (Math.abs(spin.speed) < 0.02 && (Math.abs(off) >= 0.13 || nestTurn === 0 || Math.abs(off) < 0.002)) { stopSpin(); return; }
    }
    turnNest();
    spin.frame = requestAnimationFrame(spinOn);
  }

  function stopSpin() {
    cancelAnimationFrame(spin.frame);
    spin.frame = 0;
    spin.speed = 0;
    if (!spin.moving) return;
    spin.moving = false;
    if (nest3d) turnNest();
    $('app').classList.remove('turning');
  }

  // How far a finger that went from a to b has turned the nest. In the middle, where there is nothing to turn
  // about, it counts as the near side.
  function turnedBy(a, b) {
    const v = nestView(), flat = Math.cos(v.tilt), least = Math.min(v.width, v.height) * 0.28, box = $('nest-canvas').getBoundingClientRect();
    const x = (a.x + b.x) / 2 - box.left - v.cx;
    let y = ((a.y + b.y) / 2 - box.top - v.cy + v.up * 40) / flat;
    const far = Math.hypot(x, y);
    if (far < least) y += least - far;
    const r = Math.max(least * 0.7, Math.hypot(x, y));
    return (x * ((b.y - a.y) / flat) - y * (b.x - a.x)) / (r * r);
  }

  function bindTurning() {
    const canvas = $('nest-canvas');
    canvas.addEventListener('pointerdown', (e) => {
      if (!nest3d || spin.id !== null || state.held || state.isRummaging || (e.button !== 0 && e.pointerType === 'mouse') || !bareAt(e)) return;
      spin.id = e.pointerId;
      spin.speed = 0;
      spin.from = spin.at = { x: e.clientX, y: e.clientY };
      spin.trail = [];
      try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
    });
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerId !== spin.id || !nest3d) return;
      const to = { x: e.clientX, y: e.clientY };
      if (!spin.moving) {
        if (Math.hypot(to.x - spin.from.x, to.y - spin.from.y) < 6) return;
        finishFlight();
        spin.moving = true;
        spin.at = to;
        $('app').classList.add('turning');
        spin.last = performance.now();
        if (!spin.frame) spin.frame = requestAnimationFrame(spinOn);
        return;
      }
      const by = turnedBy(spin.at, to);
      nestTurn += by;
      spin.trail.push({ t: e.timeStamp, by });
      if (spin.trail.length > 40) spin.trail.shift();
      spin.at = to;
    });
    const letGo = (e) => {
      if (e.pointerId !== spin.id) return;
      spin.id = null;
      if (!spin.moving) return;
      const recent = spin.trail.filter((s) => e.timeStamp - s.t < 90);
      const speed = recent.length > 1 ? (recent.reduce((sum, s) => sum + s.by, 0) / Math.max(16, e.timeStamp - recent[0].t)) * 1000 : 0;
      spin.speed = state.reduceMotion || Math.abs(speed) < 0.25 ? 0 : Math.max(-9, Math.min(9, speed));
      spin.last = performance.now();
    };
    canvas.addEventListener('pointerup', letGo);
    canvas.addEventListener('pointercancel', letGo);
    canvas.addEventListener('wheel', (e) => {
      if (!nest3d || !bareAt(e)) return;
      e.preventDefault();
      hideKnob();
      if (!spin.moving) { spin.moving = true; $('app').classList.add('turning'); spin.last = performance.now(); if (!spin.frame) spin.frame = requestAnimationFrame(spinOn); }
      spin.speed = Math.max(-5, Math.min(5, spin.speed + (e.deltaY || e.deltaX) * 0.006));
    }, { passive: false });
  }

  // ---- The nest and what it is built from ----
  let drawnNest = '';
  function drawNest() {
    const canvas = $('nest-canvas'), w = canvas.clientWidth, h = canvas.clientHeight;
    if (nest3d && w && h) { weaveNest(w, h); return; }
    const key = `${state.activeNestId} ${w}x${h}`;
    if (!w || !h || key === drawnNest) return;
    drawnNest = key;
    MagpieNest.paint($('nest-back'), $('nest-front'), w, h, MagpieNest.hash(state.activeNestId));
  }

  // The solid nest is drawn again whenever a piece in it changes. A piece that is held or chosen lies loose on
  // top; let go, it is woven in with twigs over it.
  let wovenNest = '', shownNest = '';
  const faceNumbers = new WeakMap();
  let facesSeen = 0;
  const faceNumber = (data) => { if (!faceNumbers.has(data)) faceNumbers.set(data, ++facesSeen); return faceNumbers.get(data); };
  function weaveNest(w, h) {
    const nest = activeNest(), back = nest3d.canvas;
    if (!nest || state.isGridView) return;
    const els = new Map([...$('nest-pieces').children].map((el) => [el.dataset.id, el]));
    const loose = (id) => { const el = els.get(id); return Boolean(el) && (el.classList.contains('dragging') || el.classList.contains('picked')); };
    const pieces = (nest.pieces || []).filter((p) => MagpieNest.isPiece(p.kind) && !loose(p.id)).map(({ id, kind, seed, x, y, angle, scale }) => ({ id, kind, seed, x, y, angle, scale }));
    const sheets = findSheets(), items = [...$('nest-canvas').querySelectorAll('.nest-item')], finds = new Map(state.finds.map((f) => [f.id, f]));
    for (const el of items) if (el.classList.contains('woven') && isLoose(el)) { el.classList.remove('woven', 'behind'); if (finds.has(el.dataset.id)) relight(el, finds.get(el.dataset.id)); }
    const key = JSON.stringify([nest.id, w, h, nestView().height, window.devicePixelRatio, pieces, sheets.map(({ face, ...f }) => [f, face.width, face.height, faceNumber(face.data)])]);
    if (key === wovenNest) return;
    wovenNest = key;
    if (shownNest !== nest.id) back.classList.add('bare');
    nest3d.draw(nestView(), MagpieNest.hash(nest.id), pieces, sheets, nestView).then((drawn) => {
      if (drawn === null) { if (!nest3d || !nest3d.away()) flatNest(); return; }
      if (!drawn) return;
      shownNest = nest.id;
      back.classList.remove('bare');
      const ids = new Set(pieces.map((p) => p.id));
      for (const el of $('nest-pieces').children) el.classList.toggle('woven', ids.has(el.dataset.id));
      const lying = new Set(sheets.map((f) => f.id));
      for (const el of $('nest-canvas').querySelectorAll('.nest-item')) {
        const there = lying.has(el.dataset.id) && !isLoose(el), find = state.finds.find((f) => f.id === el.dataset.id);
        el.classList.toggle('woven', there);
        if (there && find) lay(el, find);
      }
      hideBadges();
    });
  }

  // The graphics chip gave up: on with the drawn nest, so that nobody is left without one
  function flatNest() {
    if (!nest3d) return;
    nest3d.canvas.remove();
    nest3d = null;
    stopSpin();
    document.body.classList.remove('solid-nest');
    for (const look of document.querySelectorAll('.piece-look')) look.innerHTML = MagpieNest.pieceSvg(look.dataset.kind, look.dataset.seed);
    for (const el of document.querySelectorAll('.woven')) el.classList.remove('woven', 'behind');
    render();
  }

  // A piece on its own. In the round it is only drawn once it is wanted: in the nest it is part of the nest.
  function pieceLook(kind, seed, draw = true) {
    const look = document.createElement('div');
    look.className = 'piece-look';
    look.dataset.kind = kind;
    look.dataset.seed = seed;
    if (!nest3d) { look.innerHTML = MagpieNest.pieceSvg(kind, seed); return look; }
    const { w, h } = MagpieNest.piecePlan(kind, seed), pad = MagpieNest3D.PAD, canvas = document.createElement('canvas');
    look.style.width = `${w}px`;
    look.style.maxWidth = '100%';
    look.style.aspectRatio = `${w} / ${h}`;
    canvas.style.cssText = `left:${(-100 * pad) / w}%;top:${(-100 * pad) / h}%;width:${100 + (200 * pad) / w}%;height:${100 + (200 * pad) / h}%`;
    look.append(canvas);
    if (draw) nest3d.ready.then(() => lightLook(look, 0, 1));
    return look;
  }

  // What the tray shows. Drawn when building first starts.
  // One at a time, so the tray opens at once.
  async function fillTray() {
    const chips = [...$('build-tray').querySelectorAll('.piece-chip:not(.filled)')];
    for (const chip of chips) { chip.classList.add('filled'); chip.prepend(document.createElement('canvas')); }
    for (const chip of chips) {
      await new Promise((r) => setTimeout(r, 16));
      const { kind } = chip.dataset;
      if (nest3d && nest3d.sprite(kind, 7, { pad: 3, canvas: chip.firstChild })) continue;
      chip.firstChild.remove();
      chip.insertAdjacentHTML('afterbegin', MagpieNest.pieceSvg(kind, 7));
    }
  }

  function activeNest() {
    return state.nests.find((n) => n.id === state.activeNestId) || state.nests[0];
  }

  function saveNestPieces(nest) {
    MagpieStore.saveNest(nest);
    queueCloudBackup();
  }

  function renderNestPieces(nest) {
    const layer = $('nest-pieces');
    // Looked up each time, because restoring a backup swaps the nest objects
    const home = () => state.nests.find((n) => n.id === nest.id) || nest;
    // A piece from a newer version is left out of the drawing but kept in the nest
    const pieces = ((nest && nest.pieces) || []).filter((p) => MagpieNest.isPiece(p.kind));
    const ids = new Set(pieces.map((p) => p.id));
    const shown = new Map();
    for (const el of [...layer.children]) {
      if (ids.has(el.dataset.id)) shown.set(el.dataset.id, el);
      else el.remove();
    }
    pieces.forEach((piece, i) => {
      let el = shown.get(piece.id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'nest-piece';
        el.dataset.id = piece.id;
        el.append(pieceLook(piece.kind, piece.seed, false));
        const get = () => (home().pieces || []).find((p) => p.id === piece.id) || piece;
        attachHandling(el, {
          get,
          save: () => saveNestPieces(home()),
          raise: (p) => {
            const own = home();
            own.pieces = [...own.pieces.filter((other) => other.id !== p.id), p];
            const order = new Map(own.pieces.map((other, z) => [other.id, z]));
            for (const other of layer.children) other.style.zIndex = String(order.get(other.dataset.id));
          },
          fling: (p, vx, vy) => { throwOff(el, p, vx, vy); takeOutPiece(p.id); },
          margin: { x: 0.02, y: 0.02 }
        });
        layer.appendChild(el);
      }
      el.style.zIndex = String(i);
      lay(el, piece);
    });
  }

  function addPiece(kind, spot) {
    const nest = activeNest();
    const piece = {
      id: 'piece-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
      kind, seed: Math.floor(Math.random() * 1e9), scale: 1,
      ...(spot || MagpieNest.rimSpot(nest.pieces || [], nestView().width, nestView().height))
    };
    nest.pieces = [...(nest.pieces || []), piece];
    render();
    return $('nest-pieces').querySelector(`[data-id="${piece.id}"]`);
  }

  function takeOutPiece(id) {
    const nest = activeNest();
    const piece = (nest.pieces || []).find((p) => p.id === id);
    if (!piece) return;
    nest.pieces = nest.pieces.filter((p) => p.id !== id);
    hideKnob();
    render();
    saveNestPieces(nest);
    const last = state.lastUndoAction;
    const pieces = last && last.type === 'piece' && last.nestId === nest.id ? [...last.pieces, piece] : [piece];
    showToast(pieces.length > 1 ? `${pieces.length} pieces out.` : 'Out it goes.', { type: 'piece', nestId: nest.id, pieces });
  }

  function setBuilding(on) {
    finishFlight();
    hideKnob();
    state.building = on;
    $('app').classList.toggle('building', on);
    $('build-bar').classList.toggle('hidden', !on);
    $('build-tray').classList.toggle('hidden', !on);
    if (on) fillTray();
    if (on && !tossUndoShowing()) showToast('Tap a piece, or drag it in.');
    render();
  }

  function bindBuilding() {
    const tray = $('build-tray');
    for (const kind of MagpieNest.kinds) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'piece-chip';
      const label = document.createElement('span');
      label.textContent = MagpieNest.label(kind);
      chip.dataset.kind = kind;
      chip.append(label);
      let from = null, dragged = false;

      // Pulled up out of the tray it comes along under the finger; sideways scrolls the tray
      chip.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        dragged = false;
        from = { id: e.pointerId, x: e.clientX, y: e.clientY };
      });
      chip.addEventListener('pointermove', (e) => {
        if (!from || e.pointerId !== from.id || from.y - e.clientY < 12) return;
        from = null;
        dragged = true;
        const rect = $('nest-canvas').getBoundingClientRect();
        const v = nestView(), down = v.find(e.clientX - rect.left, e.clientY - rect.top, LYING);
        const el = addPiece(kind, { x: down.x / v.width, y: down.y / v.height, angle: Math.round((Math.random() - 0.5) * 50) });
        saveNestPieces(activeNest());
        // Hand the finger over to the new piece, which takes it from here
        el.dispatchEvent(new PointerEvent('pointerdown', { pointerId: e.pointerId, pointerType: e.pointerType, clientX: e.clientX, clientY: e.clientY, button: 0, bubbles: true }));
      });
      chip.addEventListener('pointerup', () => { from = null; });
      chip.addEventListener('pointercancel', () => { from = null; });
      chip.addEventListener('click', (e) => {
        if (dragged && e.detail) return;
        const nest = activeNest();
        const el = addPiece(kind);
        saveNestPieces(nest);
        haptic('stash');
        const get = () => nest.pieces.find((p) => p.id === el.dataset.id);
        bringIn(el, get);
        pick({ el, get, save: () => saveNestPieces(nest) });
      });
      tray.appendChild(chip);
    }
    $('btn-build').addEventListener('click', () => setBuilding(true));
    $('btn-build-done').addEventListener('click', () => setBuilding(false));
    $('btn-piece-out').addEventListener('click', () => {
      if (!state.picked) return;
      const { el, get } = state.picked;
      throwOff(el, get(), Math.random() < 0.5 ? -0.8 : 0.8, -0.9);
      takeOutPiece(el.dataset.id);
    });
    new ResizeObserver(() => { if (!state.held && !state.isGridView) render(); }).observe($('nest-canvas'));
  }

  function renderGridView(hasSearch, scores) {
    const grid = $('grid-view');
    grid.innerHTML = '';
    if (state.finds.length === 0) {
      grid.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:48px 16px;color:var(--muted)" class="serif-title">Nothing shiny. Tragic.</div>';
      return;
    }

    const sorted = [...state.finds].sort((a, b) => {
      if (hasSearch) {
        const sa = (scores.get(a.id) || {}).score || 0;
        const sb = (scores.get(b.id) || {}).score || 0;
        if (sb !== sa) return sb - sa;
      }
      const rank = { mine: 3, very_shiny: 2, shiny: 1 };
      return rank[b.level] !== rank[a.level] ? rank[b.level] - rank[a.level] : b.createdAt - a.createdAt;
    });

    for (const find of sorted) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'grid-card';
      btn.dataset.id = find.id;
      btn.classList.toggle('carried', state.carryingId === find.id);
      btn.setAttribute('role', 'listitem');
      if (hasSearch) {
        const info = scores.get(find.id);
        btn.classList.add(info && info.matched ? 'glinting' : 'dimmed');
      }
      btn.appendChild(buildFindVisual(find));
      const meta = document.createElement('div');
      meta.className = 'grid-card-meta';
      meta.textContent = (find.level === 'mine' ? '♛ ' : find.level === 'very_shiny' ? '✦✦ ' : '✦ ') + (find.note || find.fontName || find.colorName || find.title || find.kind);
      btn.appendChild(meta);
      btn.addEventListener('click', () => openInspector(find.id));
      grid.appendChild(btn);
    }
  }

  function rummageNest() {
    if (state.finds.length === 0) {
      showToast('Nothing shiny. Tragic.');
      return;
    }
    haptic('rummage');
    state.layerIndex = 0;
    state.isRummaging = true;

    const env = $('nest-environment');
    env.classList.remove('rustle');
    void env.offsetWidth;
    env.classList.add('rustle');
    if (!state.reduceMotion) {
      finishFlight();
      hideKnob();
      const box = state.isGridView ? null : $('nest-canvas').getBoundingClientRect();
      if (box) wings.stir({ x: box.left + box.width * 0.5, y: box.top + box.height * 0.5, rx: box.width * 0.3, ry: box.height * 0.28 }, 1700);
    }

    const now = Date.now();
    const shuffled = [...state.finds].sort(() => Math.random() - 0.5);
    const lying = new Map(shuffled.map((f, idx) => [f.id, idx]));
    shuffled.forEach((f, idx) => {
      f.x = 0.16 + Math.random() * 0.68;
      f.y = 0.16 + Math.random() * 0.66;
      f.angle = Math.round((Math.random() - 0.5) * 40);
      f.zIndex = 10 + idx;
      f.updatedAt = now - idx * 50;
      MagpieStore.saveFind(f);
    });
    state.maxZ = 15 + shuffled.length;
    if (nest3d && !state.isGridView) nest3d.plan(findSheets(true).sort((a, b) => lying.get(a.id) - lying.get(b.id)));
    render();
    queueCloudBackup();
    if (!tossUndoShowing()) showToast('Rummaged the nest.');
    setTimeout(() => {
      state.isRummaging = false;
      $('nest-canvas').querySelectorAll('.nest-item.rummaging').forEach((el) => el.classList.remove('rummaging'));
      if (!state.isGridView) drawNest();
    }, 620);
  }

  let lastShakeTime = 0;
  window.addEventListener('devicemotion', (e) => {
    const acc = e.accelerationIncludingGravity;
    if (!acc) return;
    if (Math.hypot(acc.x || 0, acc.y || 0, acc.z || 0) > 24 && Date.now() - lastShakeTime > 1600) {
      lastShakeTime = Date.now();
      if ($('studio-modal').classList.contains('hidden') && !state.building) rummageNest();
    }
  });

  // ---- Live Capture Preview Loop ----
  function stopLivePreviewLoop() {
    if (state.previewTimer) {
      clearTimeout(state.previewTimer);
      state.previewTimer = null;
    }
  }

  function clearLivePreview() {
    const pc = $('preview-canvas');
    if (pc && pc.width && pc.height) {
      pc.getContext('2d').clearRect(0, 0, pc.width, pc.height);
    }
  }

  function updateTargetHud(status, isShiny) {
    const pill = $('target-pill');
    const resetBtn = $('btn-reset-target');
    const reticle = $('reticle');
    const hideHud = state.studioMode === 'color' || state.studioMode === 'picture';

    $('target-hud').classList.toggle('hidden', hideHud);
    if (hideHud) {
      reticle.classList.remove('general');
      return;
    }

    resetBtn.classList.toggle('hidden', !state.hasUserTap);
    pill.classList.remove('general', 'idle');
    reticle.classList.remove('general');

    if (status === 'locked') {
      if (state.hasUserTap) {
        pill.textContent = state.targetLoop
          ? (isShiny ? '✦ Circled shiny' : '◎ Circled')
          : (isShiny ? '✦ Tapped shiny' : '◎ Target locked');
        if (!isShiny) { pill.classList.add('general'); reticle.classList.add('general'); }
      } else if (isShiny) {
        pill.textContent = '✦ Shiny lock';
      } else {
        pill.textContent = '◎ Object lock';
        pill.classList.add('general');
        reticle.classList.add('general');
      }
    } else {
      pill.textContent = 'Tap or circle an object';
      pill.classList.add('idle');
    }
  }

  function refreshLivePreview() {
    if ($('studio-modal').classList.contains('hidden') || !$('studio-refine').classList.contains('hidden')) return;

    if (state.studioMode === 'color' || state.studioMode === 'picture') {
      clearLivePreview();
      updateTargetHud('idle', false);
      return;
    }

    const mediaEl = state.isLiveCamera ? $('camera-video') : state.sourceCanvas;
    if (!mediaEl) return;
    if (state.isLiveCamera && (!mediaEl.videoWidth || !mediaEl.videoHeight)) return;

    let seg;
    if (state.hasUserTap) {
      seg = MagpieCutter.segmentPreview(mediaEl, state.tapNormX, state.tapNormY, state.targetLoop ? { loop: state.targetLoop } : null);
    } else {
      const lock = state.isLiveCamera ? state.autoLock : null;
      // The cutter gives the locked target a head start, so two close scores can't trade places every frame
      const candidate = MagpieCutter.segmentPreview(mediaEl, null, null, lock ? { prefer: { x: lock.cx, y: lock.cy } } : null);
      const now = Date.now();

      if (!lock) {
        seg = candidate;
        if (candidate.ok) {
          state.autoLock = { cx: candidate.cx, cy: candidate.cy, isShiny: candidate.isShiny, misses: 0 };
          state.autoLockGen++;
          state.pendingAutoLock = null;
        }
      } else if (candidate.ok && Math.hypot(candidate.cx - lock.cx, candidate.cy - lock.cy) < 0.14) {
        // Same target moving slightly: track smoothly and reset any pending switch
        lock.cx = lock.cx * 0.65 + candidate.cx * 0.35;
        lock.cy = lock.cy * 0.65 + candidate.cy * 0.35;
        lock.isShiny = candidate.isShiny;
        lock.misses = 0;
        state.pendingAutoLock = null;
        seg = candidate;
      } else if (candidate.ok) {
        // Different target spotted: require lingering ~2.5s before switching
        if (!state.pendingAutoLock || Math.hypot(candidate.cx - state.pendingAutoLock.cx, candidate.cy - state.pendingAutoLock.cy) > 0.15) {
          state.pendingAutoLock = { cx: candidate.cx, cy: candidate.cy, since: now };
        } else {
          state.pendingAutoLock.cx = state.pendingAutoLock.cx * 0.7 + candidate.cx * 0.3;
          state.pendingAutoLock.cy = state.pendingAutoLock.cy * 0.7 + candidate.cy * 0.3;
        }

        if (now - state.pendingAutoLock.since >= TARGET_SWITCH_LINGER_MS) {
          state.autoLock = { cx: candidate.cx, cy: candidate.cy, isShiny: candidate.isShiny, misses: 0 };
          state.autoLockGen++;
          state.pendingAutoLock = null;
          seg = candidate;
          updateReticlePosition(true);
        } else {
          // Stay locked on the current target while the new candidate lingers
          seg = holdLockedTarget(mediaEl, lock) || candidate;
        }
      } else {
        seg = holdLockedTarget(mediaEl, lock) || candidate;
        if (seg.ok) {
          lock.misses = 0;
        } else if (++lock.misses > 2) {
          // Gone for three frames running: let go and look again
          state.autoLock = null;
          state.pendingAutoLock = null;
        }
      }
    }

    const pc = $('preview-canvas');
    const pw = seg.w || 156;
    const ph = seg.h || 156;
    if (pc.width !== pw || pc.height !== ph) {
      pc.width = pw;
      pc.height = ph;
    }
    const pctx = pc.getContext('2d');

    const shown = steadyPreview(seg);
    if (shown) {
      state.lastPreviewOk = true;
      const outlineColor = shown.isShiny ? [244, 196, 48] : [245, 239, 226];
      MagpieCutter.drawMaskContourOverlay(pctx, shown.mask, pw, ph, pw, ph, {
        dimAlpha: 0.34,
        outlineColor,
        outlineAlpha: 245,
        thickness: 2,
        clearFirst: true
      });
      if (!state.hasUserTap && seg.ok) {
        state.tapNormX = state.autoLock ? state.autoLock.cx : seg.cx;
        state.tapNormY = state.autoLock ? state.autoLock.cy : seg.cy;
        updateReticlePosition(false);
      }
      updateTargetHud('locked', shown.isShiny);
    } else {
      state.lastPreviewOk = false;
      pctx.clearRect(0, 0, pw, ph);
      updateTargetHud('idle', false);
    }
  }

  // The locked target as the same auto detection sees it, or grown from the lock point if that lost it
  function holdLockedTarget(mediaEl, lock) {
    const held = MagpieCutter.segmentPreview(mediaEl, null, null, { prefer: { x: lock.cx, y: lock.cy, hold: true } });
    if (held.ok && Math.hypot(held.cx - lock.cx, held.cy - lock.cy) < 0.14) return held;
    const seeded = MagpieCutter.segmentPreview(mediaEl, lock.cx, lock.cy);
    return seeded.ok ? seeded : null;
  }

  // Live camera only: every frame is cut afresh, so sensor noise makes the outline shimmer and the
  // shiny verdict flip. Blend each new outline into a short memory of the last few, and make the
  // verdict cross a wider gap to change than to stay. A still photo is shown exactly as cut.
  function steadyPreview(seg) {
    const usable = Boolean(seg.ok && seg.mask);
    if (!state.isLiveCamera) {
      state.previewSteady = null;
      return usable ? { mask: seg.mask, isShiny: seg.isShiny } : null;
    }

    const key = state.hasUserTap
      ? `tap:${state.tapNormX.toFixed(3)}:${state.tapNormY.toFixed(3)}:${state.targetLoop ? state.targetLoopGen : ''}`
      : `auto:${state.autoLockGen}`;
    let steady = state.previewSteady;
    const sameTarget = steady && steady.key === key && steady.w === seg.w && steady.h === seg.h;

    if (!usable) {
      // One or two bad frames keep the last outline instead of blinking it off
      if (sameTarget && steady.misses < 2) {
        steady.misses++;
        return { mask: steady.shown, isShiny: steady.shiny };
      }
      state.previewSteady = null;
      return null;
    }

    if (!sameTarget) {
      steady = state.previewSteady = {
        key, w: seg.w, h: seg.h,
        acc: Float32Array.from(seg.mask),
        shown: seg.mask,
        shine: seg.shine || 0,
        shiny: seg.isShiny,
        misses: 0
      };
      return { mask: steady.shown, isShiny: steady.shiny };
    }

    // New pixels show at once; dropped ones wait one more frame, so a one-frame dropout never shows
    const n = seg.mask.length;
    const shownMask = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const a = steady.acc[i] * 0.5 + seg.mask[i] * 0.5;
      steady.acc[i] = a;
      if (a >= 100) shownMask[i] = 255;
    }
    steady.shown = shownMask;
    steady.misses = 0;
    steady.shine = steady.shine * 0.6 + (seg.shine || 0) * 0.4;
    if (steady.shiny ? steady.shine < 0.42 : steady.shine > 0.58) steady.shiny = !steady.shiny;
    return { mask: shownMask, isShiny: steady.shiny };
  }

  function startLivePreviewLoop() {
    stopLivePreviewLoop();
    refreshLivePreview();
    if (!state.isLiveCamera) return;
    // Each look at the camera waits at least three times as long as the last one took, so a slow
    // phone stays free for the finger
    const tick = () => {
      const began = performance.now();
      refreshLivePreview();
      if (!state.previewTimer) return;
      state.previewTimer = setTimeout(tick, Math.max(240, (performance.now() - began) * 3));
    };
    state.previewTimer = setTimeout(tick, 240);
  }

  // ---- Studio (Point -> Snatch -> Refine -> Stash) ----
  function openStudio(initialSource = 'camera', mode = 'object', recutFind = null) {
    state.recuttingFindId = recutFind ? recutFind.id : null;
    state.hasUserTap = false;
    state.targetLoop = null;
    state.autoLock = null;
    state.pendingAutoLock = null;
    state.tapNormX = 0.5;
    state.tapNormY = 0.5;
    setStudioMode(recutFind ? recutFind.kind : mode);
    $('studio-modal').classList.remove('hidden');
    $('studio-point').classList.remove('hidden');
    $('studio-refine').classList.add('hidden');
    updateReticlePosition(false);

    // Nothing to look at yet
    state.sourceCanvas = state.sourceImageData = null;
    $('source-canvas').width = $('source-canvas').width;
    $('stage-hint').classList.add('hidden');
    clearLivePreview();
    updateTargetHud('idle', false);

    if (recutFind && recutFind.originalDataUrl) {
      loadDataUrlIntoStudio(recutFind.originalDataUrl, true, recutFind.cutDataUrl);
      return;
    }
    if (initialSource === 'camera') startCamera(); else stopCamera();
  }

  function closeStudio() {
    stopLivePreviewLoop();
    stopCamera();
    $('studio-modal').classList.add('hidden');
    state.recuttingFindId = null;
  }

  function setStudioMode(mode) {
    state.studioMode = mode;
    document.querySelectorAll('.mode-tab').forEach((t) => t.classList.toggle('active', t.dataset.mode === mode));
    $('color-loupe').classList.toggle('hidden', mode !== 'color');
    $('btn-snatch').textContent = mode === 'color' ? 'Save Paint Chip' : mode === 'picture' ? 'Stash Print' : 'Snatch';
    if (mode === 'color') sampleColorAtReticle();
    refreshLivePreview();
  }

  async function startCamera() {
    stopCamera();
    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 1280 } },
          audio: false
        });
        state.cameraStream = stream;
        state.isLiveCamera = true;
        const vid = $('camera-video');
        vid.srcObject = stream;
        vid.classList.remove('hidden');
        $('source-canvas').classList.add('hidden');
        await vid.play();
        startLivePreviewLoop();
        return;
      } catch (_) {}
    }
    // A photo may have been picked while the camera was being asked for
    if (!state.sourceCanvas) $('stage-hint').classList.remove('hidden');
  }

  function stopCamera() {
    stopLivePreviewLoop();
    if (state.cameraStream) {
      state.cameraStream.getTracks().forEach((t) => t.stop());
      state.cameraStream = null;
    }
    state.isLiveCamera = false;
    $('camera-video').classList.add('hidden');
    $('source-canvas').classList.remove('hidden');
  }

  function setStudioSourceCanvas(canvas) {
    const fitted = MagpieCutter.fitCanvas(canvas, 520);
    if (!fitted) return;
    $('stage-hint').classList.add('hidden');
    state.sourceCanvas = fitted.canvas;
    state.sourceImageData = fitted.ctx.getImageData(0, 0, fitted.w, fitted.h);
    // A lock found in the previous picture means nothing in this one
    state.autoLock = null;
    state.pendingAutoLock = null;
    state.lastPreviewOk = false;
    const view = $('source-canvas');
    view.style.opacity = '0.35';
    view.width = fitted.w;
    view.height = fitted.h;
    view.getContext('2d').drawImage(fitted.canvas, 0, 0);
    view.classList.remove('hidden');
    requestAnimationFrame(() => {
      view.style.opacity = '1';
      refreshLivePreview();
    });
    if (state.studioMode === 'color') sampleColorAtReticle();
  }

  // cutDataUrl = where the magpie cut it out herself, to start from
  function loadDataUrlIntoStudio(dataUrl, autoSnatch = false, cutDataUrl = '') {
    const img = new Image();
    img.onload = () => {
      stopCamera();
      state.hasUserTap = false;
      state.targetLoop = null;
      setStudioSourceCanvas(img);
      if (cutDataUrl) startFromCut(cutDataUrl);
      else if (autoSnatch) runSnatch();
    };
    img.src = dataUrl;
  }

  function startFromCut(cutDataUrl) {
    const cut = new Image();
    cut.onload = () => {
      const { width: w, height: h } = state.sourceImageData;
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.drawImage(cut, 0, 0, w, h);
      const { data } = ctx.getImageData(0, 0, w, h);
      state.workMask = new Uint8Array(w * h);
      for (let i = 0; i < w * h; i++) if (data[i * 4 + 3] >= 128) state.workMask[i] = 255;
      openRefineStep('Her cut. Tap to add or remove a part.');
    };
    cut.onerror = () => runSnatch();
    cut.src = cutDataUrl;
  }

  function updateReticlePosition(pulse = true) {
    const r = $('reticle');
    r.style.left = `${(state.tapNormX * 100).toFixed(1)}%`;
    r.style.top = `${(state.tapNormY * 100).toFixed(1)}%`;
    if (pulse && !state.reduceMotion) {
      r.classList.remove('pulse');
      void r.offsetWidth;
      r.classList.add('pulse');
    }
  }

  function captureCurrentFrameToCanvas() {
    if (state.isLiveCamera) {
      const fitted = MagpieCutter.fitCanvas($('camera-video'), 520);
      if (fitted) {
        state.sourceCanvas = fitted.canvas;
        state.sourceImageData = fitted.ctx.getImageData(0, 0, fitted.w, fitted.h);
      }
    }
    return state.sourceCanvas;
  }

  function sampleColorAtReticle() {
    const c = captureCurrentFrameToCanvas();
    if (!c || !state.sourceImageData) return;
    const x = Math.max(0, Math.min(state.sourceImageData.width - 1, Math.round(state.tapNormX * state.sourceImageData.width)));
    const y = Math.max(0, Math.min(state.sourceImageData.height - 1, Math.round(state.tapNormY * state.sourceImageData.height)));
    const p = (y * state.sourceImageData.width + x) * 4;
    const r = state.sourceImageData.data[p], g = state.sourceImageData.data[p + 1], b = state.sourceImageData.data[p + 2];
    const hex = MagpieColor.rgbToHex(r, g, b), name = MagpieColor.nameColorPoetically(r, g, b);
    state.pickedColor = { r, g, b, hex, name };
    $('loupe-swatch').style.background = hex;
    $('loupe-hex').textContent = hex;
    $('loupe-name').textContent = name;
  }

  const NOTHING_YET = 'Circle the object you want.';

  async function runSnatch(forceFullPhoto = false) {
    captureCurrentFrameToCanvas();
    if (!state.sourceCanvas || !state.sourceImageData) return;
    haptic('snatch');

    if (state.studioMode === 'color' && !forceFullPhoto) {
      sampleColorAtReticle();
      const { r, g, b, hex, name } = state.pickedColor;
      const lab = MagpieColor.rgbToOklab(r, g, b);
      const payload = {
        kind: 'color', hex, colorName: name, title: `${name} (${hex})`,
        palette: [{ hex, r, g, b, ...lab, weight: 1 }],
        stickerDataUrl: '', originalDataUrl: state.sourceCanvas.toDataURL('image/jpeg', 0.72)
      };
      const recutId = state.recuttingFindId;
      closeStudio();
      await stashFind(payload, recutId);
      return;
    }

    if (forceFullPhoto || state.studioMode === 'picture') {
      const printUrl = MagpieCutter.renderPrintDataUrl(state.sourceCanvas);
      const palette = MagpieColor.extractPaletteFromImageData(state.sourceImageData, null, 5);
      const payload = {
        kind: 'picture', title: 'Photo print', palette,
        stickerDataUrl: printUrl, originalDataUrl: state.sourceCanvas.toDataURL('image/jpeg', 0.72)
      };
      const recutId = state.recuttingFindId;
      closeStudio();
      await stashFind(payload, recutId);
      return;
    }

    // With no tap, take the object the preview outlined, not whatever scores best in the full-size frame
    const lock = !state.hasUserTap && state.lastPreviewOk ? state.autoLock : null;
    const seg = MagpieCutter.segmentSubject(
      state.sourceImageData,
      state.hasUserTap ? state.tapNormX : null,
      state.hasUserTap ? state.tapNormY : null,
      state.hasUserTap && state.targetLoop
        ? { loop: state.targetLoop }
        : lock ? { prefer: { x: lock.cx, y: lock.cy, hold: true } } : null
    );
    state.workMask = seg.mask;
    if (!seg.ok) {
      await showBirdMoment('Point right at it?', 880);
      openRefineStep(NOTHING_YET);
      return;
    }

    await showBirdMoment(seg.isShiny ? 'Ooh, shiny.' : 'Got it.', 720);
    openRefineStep(seg.isShiny ? 'Ooh, shiny.' : 'Clean snatch.');
  }

  function pushRefineHistory() {
    if (!state.workMask) return;
    state.refineMaskHistory.push(new Uint8Array(state.workMask));
    if (state.refineMaskHistory.length > 15) state.refineMaskHistory.shift();
    const undoBtn = $('btn-refine-undo');
    if (undoBtn) undoBtn.classList.remove('hidden');
  }

  function openRefineStep(bannerText) {
    stopLivePreviewLoop();
    state.refineMaskHistory = [];
    const undoBtn = $('btn-refine-undo');
    if (undoBtn) undoBtn.classList.add('hidden');
    $('studio-point').classList.add('hidden');
    $('studio-refine').classList.remove('hidden');
    $('refine-banner').textContent = bannerText;
    $('font-name-row').classList.toggle('hidden', state.studioMode !== 'font');
    drawRefinePreview();
  }

  function drawRefinePreview() {
    const rc = $('refine-canvas'), w = state.sourceImageData.width, h = state.sourceImageData.height;
    rc.width = w; rc.height = h;
    const ctx = rc.getContext('2d');

    // Draw crisp full source photo dimmed with a translucent dark veil so background stays clearly visible
    ctx.drawImage(state.sourceCanvas, 0, 0);
    ctx.fillStyle = 'rgba(7, 12, 23, 0.54)';
    ctx.fillRect(0, 0, w, h);

    // Draw selected cutout pixels at full brightness on top
    const fg = new ImageData(new Uint8ClampedArray(state.sourceImageData.data), w, h);
    for (let i = 0; i < w * h; i++) if (!state.workMask || state.workMask[i] < 128) fg.data[i * 4 + 3] = 0;
    const tmp = document.createElement('canvas');
    tmp.width = w; tmp.height = h;
    tmp.getContext('2d').putImageData(fg, 0, 0);
    ctx.drawImage(tmp, 0, 0);

    // Draw crisp gold contour around the selection without clearing the dimmed photo
    if (state.workMask) {
      MagpieCutter.drawMaskContourOverlay(ctx, state.workMask, w, h, w, h, {
        dimAlpha: 0,
        outlineColor: [244, 196, 48],
        outlineAlpha: 245,
        thickness: 2,
        clearFirst: false
      });
    }

    // The finger's path during a slide, so a ring being drawn can be seen
    const trail = state.refineTrail;
    if (trail && trail.length > 1) {
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(trail[0].x, trail[0].y);
      for (let i = 1; i < trail.length; i++) ctx.lineTo(trail[i].x, trail[i].y);
      ctx.strokeStyle = 'rgba(7, 12, 23, 0.55)';
      ctx.lineWidth = Math.max(4, w / 110);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(245, 239, 226, 0.95)';
      ctx.lineWidth = Math.max(2, w / 220);
      ctx.stroke();
    }
  }

  function applyBrushAt(canvasX, canvasY, isAdd) {
    if (!state.workMask || !state.sourceImageData) return;
    const w = state.sourceImageData.width, h = state.sourceImageData.height;
    const r = Math.max(12, Math.round(Math.min(w, h) * 0.045)), r2 = r * r, val = isAdd ? 255 : 0;
    for (let y = Math.max(0, Math.round(canvasY - r)); y <= Math.min(h - 1, Math.round(canvasY + r)); y++) {
      const dy = y - canvasY;
      for (let x = Math.max(0, Math.round(canvasX - r)); x <= Math.min(w - 1, Math.round(canvasX + r)); x++) {
        const dx = x - canvasX;
        if (dx * dx + dy * dy <= r2) state.workMask[y * w + x] = val;
      }
    }
    drawRefinePreview();
  }

  async function confirmStashCutout() {
    if (!state.workMask || !state.sourceImageData) return;
    let count = 0;
    for (let i = 0; i < state.workMask.length; i++) if (state.workMask[i] >= 128) count++;
    if (count < 40) { $('refine-banner').textContent = NOTHING_YET; return; }

    const fontName = state.studioMode === 'font' ? $('input-font-name').value.trim() : '';
    const stickerDataUrl = MagpieCutter.renderStickerDataUrl(state.sourceImageData, state.workMask, state.studioMode, fontName);
    const palette = MagpieColor.extractPaletteFromImageData(state.sourceImageData, state.workMask, 5);
    const payload = {
      kind: state.studioMode, fontName, note: fontName,
      title: fontName || (state.studioMode === 'stamp' ? 'Stamp' : state.studioMode === 'font' ? 'Font scrap' : 'Shiny find'),
      palette, stickerDataUrl, originalDataUrl: state.sourceCanvas.toDataURL('image/jpeg', 0.72)
    };
    const recutId = state.recuttingFindId;
    closeStudio();
    await stashFind(payload, recutId);
  }

  // recutId = the find this is a new cut of, which keeps its place, title and note
  async function stashFind(payload, recutId = null, from = undefined) {
    if (recutId) {
      const existing = state.finds.find((f) => f.id === recutId);
      if (existing) {
        const { title, note } = existing;
        Object.assign(existing, payload, { title: title || payload.title, note: note || payload.note, updatedAt: Date.now() });
        delete existing.look;
        delete existing.cutDataUrl;
        delete existing.hoard; // it may be cut from another photo by now, so it is no longer hers to throw out
        await MagpieStore.saveFind(existing);
        queueCloudBackup();
        await carryToNest(existing, () => showToast('Stashed.'));
        return;
      }
    }

    state.maxZ++;
    const now = Date.now();
    const find = {
      id: 'find-' + now + '-' + Math.random().toString(36).slice(2, 7),
      nestId: state.activeNestId,
      kind: payload.kind || 'object',
      title: payload.title || 'Shiny find',
      fontName: payload.fontName || '',
      note: payload.note || '',
      hex: payload.hex || '',
      colorName: payload.colorName || '',
      level: 'shiny',
      stickerDataUrl: payload.stickerDataUrl || '',
      originalDataUrl: payload.originalDataUrl || '',
      palette: payload.palette || [],
      x: 0.24 + Math.random() * 0.52,
      y: 0.24 + Math.random() * 0.48,
      angle: Math.round((Math.random() - 0.5) * 26),
      scale: 1,
      zIndex: state.maxZ,
      createdAt: now,
      updatedAt: now
    };
    if (payload.hoard) find.hoard = payload.hoard;
    state.finds.push(find);
    await MagpieStore.saveFind(find);
    queueCloudBackup();
    state.layerIndex = 0;
    await carryToNest(find, () => showToast('Stashed.', { type: 'stash', findId: find.id }), from);
  }

  // Takes a find out at once. Undo covers everything tossed while it is on screen, not just the last.
  // Flung finds she can still fetch back when hungry; thrown out from its sheet, a find is gone for good.
  // hers: her own idea, so there is no lesson in it for her
  async function tossOut(find, line, flung = false, hers = false) {
    const earlier = tossUndoShowing() ? state.lastUndoAction.finds : [];
    const finds = [...earlier, { ...find }];
    state.finds = state.finds.filter((f) => f.id !== find.id);
    render();
    showToast(finds.length > 1 ? `${finds.length} tossed out.` : line, { type: 'discard', finds });
    const removal = (async () => {
      const heard = hers || await teachMagpie(find, 'flung');
      if (flung) await MagpieStore.addFlung(find);
      await MagpieStore.deleteFind(find.id);
      return heard;
    })();
    // A quick Undo waits for this, or the removal would land after the find was put back
    state.removing = Promise.allSettled([state.removing, removal]);
    const heard = await removal;
    queueCloudBackup();
    if (!heard && flung && tossUndoShowing() && state.lastUndoAction.finds === finds) $('toast-text').textContent = `${line} She’s too hungry to care.`;
  }

  // It sails off the way it was thrown
  function throwOff(el, find, vx, vy) {
    haptic('rummage');
    if (!state.reduceMotion) {
      const rect = el.getBoundingClientRect();
      const from = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      const { points, duration, spin } = MagpieFlight.throwPath(from.x, from.y, vx, vy, window.innerWidth, window.innerHeight, 160);
      const flung = el.cloneNode(true), drawn = el.querySelectorAll('canvas');
      flung.querySelectorAll('canvas').forEach((c, i) => { if (drawn[i].width && drawn[i].height) c.getContext('2d').drawImage(drawn[i], 0, 0); });
      flung.classList.remove('woven');
      flung.removeAttribute('data-id');
      flung.style.left = '0';
      flung.style.top = '0';
      $('flight-layer').appendChild(flung);
      const angle = find.angle ?? 0, scale = find.scale ?? 1, lie = flatness(find, true);
      const anim = flung.animate(points.map((p, i) => {
        const k = i / (points.length - 1);
        return { transform: `translate(${p.x}px, ${p.y}px) translate(-50%, -50%) ${lie} rotate(${angle + spin * k}deg) scale(${scale * (1.07 - 0.3 * k)})` };
      }), { duration, fill: 'forwards' });
      played(anim, duration).then(() => flung.remove());
      // She sees it off, then heads home
      const thrown = performance.now();
      const clamp = (v, max, rim) => Math.max(rim, Math.min(max - rim, v));
      wings.seeOff(() => {
        const k = Math.min(1, (performance.now() - thrown) / duration) * (points.length - 1);
        const a = points[Math.floor(k)], b = points[Math.ceil(k)], part = k % 1;
        return { x: a.x + (b.x - a.x) * part, y: a.y + (b.y - a.y) * part };
      }, wings.solid ? 700 : 420);
      const end = points[points.length - 1];
      state.wentOut = { x: clamp(end.x, window.innerWidth, -130), y: clamp(end.y, window.innerHeight, -130) };
    }
  }

  // Flicked over the rim: no questions asked
  function flingOut(el, find, vx, vy) {
    throwOff(el, find, vx, vy);
    tossOut(find, DISCARD_QUIPS[Math.floor(Math.random() * DISCARD_QUIPS.length)], true);
  }

  // Thrown out from its sheet: she flies over, takes it by a corner and slings it out
  async function discardFindWithAnimation(find) {
    closeInspector();
    const quip = DISCARD_QUIPS[Math.floor(Math.random() * DISCARD_QUIPS.length)];
    const el = $('nest-canvas').querySelector(`.nest-item[data-id="${find.id}"]`);
    const card = wings.solid && state.isGridView && !state.reduceMotion && findElement(find.id);
    if (card) {
      // From the grid she picks it up and flies off with it
      const spot = middleOf(card);
      await new Promise((gone) => {
        setTimeout(gone, 1100);
        wings.help(() => spot, { near: 30, take: () => { card.classList.add('carried'); return lootOf(find); }, arrive: () => { gone(); wings.home(0); } });
      });
      if (state.finds.includes(find)) await tossOut(find, quip);
      return;
    }
    if (!el || state.isGridView || state.reduceMotion) {
      haptic('rummage');
      await showBirdMoment(quip, 1550, find, 'discard');
      await tossOut(find, 'Tossed out.');
      return;
    }
    el.style.pointerEvents = 'none';
    await new Promise((there) => {
      takeHold(el, () => find, undefined, there, true);
      setTimeout(there, 900);
    });
    if (!state.finds.includes(find)) return;
    if (el.isConnected) throwOff(el, find, (find.x ?? 0.5) < 0.5 ? -0.9 : 0.9, -0.9);
    await tossOut(find, quip);
  }

  function selectInspectorSwatch(sw, btnEl) {
    const alreadySelected = state.selectedSwatch && state.selectedSwatch.hex === sw.hex && btnEl.classList.contains('selected');
    document.querySelectorAll('#insp-palette .palette-dot').forEach((b) => b.classList.remove('selected'));

    if (alreadySelected) {
      state.selectedSwatch = null;
      $('swatch-detail').classList.add('hidden');
      return;
    }

    state.selectedSwatch = sw;
    btnEl.classList.add('selected');
    const rgb = (sw.r != null) ? { r: sw.r, g: sw.g, b: sw.b } : MagpieColor.hexToRgb(sw.hex);
    const poeticName = MagpieColor.nameColorPoetically(rgb.r, rgb.g, rgb.b);
    const pct = sw.weight ? ` · ${Math.round(sw.weight * 100)}%` : '';

    $('swatch-detail-chip').style.background = sw.hex;
    $('swatch-detail-name').textContent = poeticName;
    $('swatch-detail-hex').textContent = `${sw.hex.toUpperCase()}${pct}`;
    $('swatch-detail').classList.remove('hidden');
  }

  function openInspector(id) {
    const find = state.finds.find((f) => f.id === id);
    if (!find) return;
    state.inspectingFindId = id;
    state.lookedAt = null;
    state.selectedSwatch = null;
    $('swatch-detail').classList.add('hidden');

    if (find.kind === 'color') {
      $('insp-find').classList.add('hidden');
      const chip = $('insp-paint-chip');
      chip.classList.remove('hidden');
      chip.innerHTML = `<div class="paint-chip-swatch" style="height:105px;background:${find.hex}"></div><div class="paint-chip-hex" style="font-size:0.95rem">${find.hex}</div><div class="paint-chip-name" style="font-size:0.84rem">${escapeHtml(find.colorName || '')}</div>`;
    } else {
      $('insp-paint-chip').classList.add('hidden');
      const img = document.createElement('img');
      img.className = 'insp-img';
      img.alt = 'Selected find';
      img.src = find.stickerDataUrl;
      $('insp-find').classList.remove('hidden');
      $('insp-find').replaceChildren(MagpieDepth.wrap(img));
    }
    document.querySelectorAll('.level-btn').forEach((b) => b.classList.toggle('active', b.dataset.level === find.level));

    const pal = $('insp-palette');
    pal.innerHTML = '';
    const swatches = find.palette || [];
    swatches.forEach((sw) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'palette-dot';
      btn.style.background = sw.hex;
      btn.setAttribute('aria-label', `Color swatch ${sw.hex}`);
      btn.title = `${sw.hex} (${Math.round((sw.weight || 0) * 100)}%)`;
      btn.addEventListener('click', () => {
        haptic('tap');
        selectInspectorSwatch(sw, btn);
      });
      pal.appendChild(btn);
    });

    $('insp-note').value = find.note || find.fontName || '';
    $('insp-date').textContent = 'Stashed ' + new Date(find.createdAt).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
    $('btn-insp-recut').classList.toggle('hidden', !find.originalDataUrl || find.kind === 'color');
    $('inspector-modal').classList.remove('hidden');
  }

  function closeInspector() {
    $('inspector-modal').classList.add('hidden');
    state.inspectingFindId = null;
    state.selectedSwatch = null;
  }

  async function shareSingleFind(find) {
    let dataUrl = find.stickerDataUrl;
    if (find.kind === 'color') {
      const c = document.createElement('canvas'); c.width = 360; c.height = 440; const ctx = c.getContext('2d');
      ctx.fillStyle = '#F6F1E5'; ctx.fillRect(0, 0, 360, 440); ctx.fillStyle = find.hex || '#F4C430'; ctx.fillRect(24, 24, 312, 300);
      ctx.fillStyle = '#1A2233'; ctx.font = '700 28px monospace'; ctx.fillText(find.hex || '#F4C430', 26, 372);
      ctx.font = 'italic 700 22px "DM Sans", sans-serif'; ctx.fillText(find.colorName || 'Shiny Swatch', 26, 408);
      dataUrl = c.toDataURL('image/png');
    }
    const filename = `magpie-${find.id}.png`;
    if (window.MagpieAndroid && typeof window.MagpieAndroid.shareImage === 'function') { window.MagpieAndroid.shareImage(dataUrl, filename, 'Ooh, shiny.'); return; }
    try {
      const blob = await (await fetch(dataUrl)).blob(), file = new File([blob], filename, { type: 'image/png' });
      if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'Magpie — Ooh, shiny.' }); return; }
    } catch (_) {}
    const a = document.createElement('a'); a.href = dataUrl; a.download = filename; a.click(); showToast('Fine. Sticker saved.');
  }

  function openNestsModal() {
    const list = $('nests-list'); list.innerHTML = '';
    for (const nest of state.nests) {
      const row = document.createElement('button'); row.type = 'button';
      row.className = 'nest-row' + (nest.id === state.activeNestId ? ' active' : '');
      row.innerHTML = `<span class="serif-title">${escapeHtml(nest.name)}</span><span>${nest.id === state.activeNestId ? 'Active' : 'Open'}</span>`;
      row.addEventListener('click', async () => {
        state.activeNestId = nest.id; state.layerIndex = 0;
        MagpieStore.setSetting('activeNest', nest.id);
        state.finds = await MagpieStore.getFindsByNest(state.activeNestId);
        finishFlight();
        $('nests-modal').classList.add('hidden'); render();
      });
      list.appendChild(row);
    }
    $('nests-modal').classList.remove('hidden');
  }

  function copyTextQuietly(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch (_) {}
      ta.remove();
    }
  }

  function bindEvents() {
    bindKnob();
    bindTurning();
    bindBuilding();

    $('nest-watcher').addEventListener('click', () => {
      wings.poke();
      haptic('tap');
      if (!tossUndoShowing()) {
        const quips = state.hungry ? HUNGRY_QUIPS : WATCHER_QUIPS;
        showToast(quips[Math.floor(Math.random() * quips.length)]);
      }
    });

    $('btn-glint-search').addEventListener('click', () => {
      const bar = $('glint-bar'); bar.classList.toggle('hidden');
      $('btn-glint-search').classList.toggle('active', !bar.classList.contains('hidden'));
      if (!bar.classList.contains('hidden')) $('glint-text').focus();
    });
    $('glint-text').addEventListener('input', (e) => {
      state.glintQuery = e.target.value; state.glintRgb = null;
      $('btn-glint-clear').classList.toggle('hidden', !state.glintQuery); render();
    });
    document.querySelectorAll('.glint-chip[data-query]').forEach((chip) => {
      chip.addEventListener('click', () => {
        state.glintQuery = chip.dataset.query; state.glintRgb = null;
        $('glint-text').value = state.glintQuery; $('btn-glint-clear').classList.remove('hidden'); render();
      });
    });
    $('glint-color-picker').addEventListener('input', (e) => {
      const hex = e.target.value.toUpperCase(); state.glintRgb = MagpieColor.hexToRgb(hex);
      state.glintQuery = hex; $('glint-text').value = hex; $('btn-glint-clear').classList.remove('hidden'); render();
    });
    $('btn-glint-clear').addEventListener('click', () => {
      state.glintQuery = ''; state.glintRgb = null; $('glint-text').value = '';
      $('btn-glint-clear').classList.add('hidden'); render();
    });
    $('btn-grid-toggle').addEventListener('click', () => {
      finishFlight();
      state.isGridView = !state.isGridView; $('btn-grid-toggle').classList.toggle('active', state.isGridView); render();
    });
    $('btn-rummage').addEventListener('click', rummageNest);
    $('btn-layer-up').addEventListener('click', () => { if (state.layerIndex > 0) { state.layerIndex--; render(); } });
    $('btn-layer-down').addEventListener('click', () => { state.layerIndex++; render(); });

    $('btn-empty-steal').addEventListener('click', () => openStudio('camera', 'object'));
    $('btn-empty-hoard').addEventListener('click', openHoard);
    $('btn-open-camera').addEventListener('click', () => openStudio('camera', 'object'));
    $('btn-hoard').addEventListener('click', openHoard);
    $('btn-hoard-close').addEventListener('click', () => $('hoard-modal').classList.add('hidden'));
    $('btn-upload-photo').addEventListener('click', () => $('file-input').click());
    $('btn-studio-gallery').addEventListener('click', () => $('file-input').click());

    $('file-input').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0]; if (!file) return;
      const reader = new FileReader();
      reader.onload = () => { if ($('studio-modal').classList.contains('hidden')) openStudio('photo', 'object'); loadDataUrlIntoStudio(reader.result, false); };
      reader.readAsDataURL(file); e.target.value = '';
    });

    $('btn-studio-close').addEventListener('click', closeStudio);
    document.querySelectorAll('.mode-tab').forEach((tab) => tab.addEventListener('click', () => setStudioMode(tab.dataset.mode)));

    // Pointing at the target: a tap picks the object under the finger, a ring drawn round
    // something picks the object inside the ring. Any other slide counts as a tap in its middle.
    const stage = $('media-stage');
    const GESTURE_START_PX = 8;
    let aim = null;

    const stagePoint = (e) => {
      const rect = stage.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top, w: rect.width, h: rect.height };
    };
    const drawAimTrail = () => {
      const line = $('aim-trail-line');
      if (!aim || !aim.drawing) { line.setAttribute('points', ''); return; }
      line.setAttribute('points', aim.path.map((p) => `${((p.x / aim.w) * 100).toFixed(2)},${((p.y / aim.h) * 100).toFixed(2)}`).join(' '));
    };
    const aimAt = (normX, normY, loop) => {
      state.tapNormX = Math.max(0.02, Math.min(0.98, normX));
      state.tapNormY = Math.max(0.02, Math.min(0.98, normY));
      state.targetLoop = loop;
      if (loop) state.targetLoopGen++;
      state.hasUserTap = true;
      haptic('tap');
      updateReticlePosition(true);
      if (state.studioMode === 'color') sampleColorAtReticle();
      else refreshLivePreview();
    };

    stage.addEventListener('pointerdown', (e) => {
      const pt = stagePoint(e);
      if (!pt.w || !pt.h) return;
      if (state.studioMode === 'color' || state.studioMode === 'picture') { aimAt(pt.x / pt.w, pt.y / pt.h, null); return; }
      aim = { id: e.pointerId, w: pt.w, h: pt.h, path: [{ x: pt.x, y: pt.y }], drawing: false };
      try { stage.setPointerCapture(e.pointerId); } catch (_) {}
    });

    stage.addEventListener('pointermove', (e) => {
      if (!aim || e.pointerId !== aim.id) return;
      const pt = stagePoint(e);
      const last = aim.path[aim.path.length - 1];
      if (Math.hypot(pt.x - last.x, pt.y - last.y) < 2) return;
      aim.path.push({ x: pt.x, y: pt.y });
      if (!aim.drawing && Math.hypot(pt.x - aim.path[0].x, pt.y - aim.path[0].y) >= GESTURE_START_PX) aim.drawing = true;
      drawAimTrail();
    });

    const endAim = (e, cancelled) => {
      if (!aim || e.pointerId !== aim.id) return;
      const a = aim;
      aim = null;
      drawAimTrail();
      if (cancelled) return;
      if (!a.drawing) { aimAt(a.path[0].x / a.w, a.path[0].y / a.h, null); return; }
      const ring = MagpieCutter.closedLoop(a.path, Math.max(24, Math.min(a.w, a.h) * 0.1));
      const pts = ring || a.path;
      let sx = 0, sy = 0;
      for (const p of pts) { sx += p.x; sy += p.y; }
      aimAt(sx / pts.length / a.w, sy / pts.length / a.h, ring ? ring.map((p) => ({ x: p.x / a.w, y: p.y / a.h })) : null);
    };
    stage.addEventListener('pointerup', (e) => endAim(e, false));
    stage.addEventListener('pointercancel', (e) => endAim(e, true));

    $('btn-reset-target').addEventListener('click', (e) => {
      e.stopPropagation();
      state.hasUserTap = false;
      state.targetLoop = null;
      state.autoLock = null;
      state.pendingAutoLock = null;
      haptic('tap');
      refreshLivePreview();
    });

    $('btn-snatch').addEventListener('click', () => runSnatch(false));
    $('btn-keep-full').addEventListener('click', () => runSnatch(true));
    $('btn-refine-full').addEventListener('click', () => runSnatch(true));
    $('btn-refine-undo').addEventListener('click', () => {
      if (state.refineMaskHistory.length === 0) return;
      state.workMask = state.refineMaskHistory.pop();
      $('btn-refine-undo').classList.toggle('hidden', state.refineMaskHistory.length === 0);
      $('refine-banner').textContent = 'Undone.';
      haptic('tap');
      drawRefinePreview();
    });
    $('btn-refine-back').addEventListener('click', () => {
      $('studio-refine').classList.add('hidden');
      $('studio-point').classList.remove('hidden');
      startLivePreviewLoop();
    });
    $('btn-stash-confirm').addEventListener('click', confirmStashCutout);

    document.querySelectorAll('.tool-chip[data-tool]').forEach((btn) => btn.addEventListener('click', () => {
      state.refineTool = btn.dataset.tool;
      document.querySelectorAll('.tool-chip[data-tool]').forEach((b) => b.classList.toggle('active', b === btn));
    }));

    const rc = $('refine-canvas');
    const getRefineCoords = (e) => {
      const rect = rc.getBoundingClientRect();
      return { x: ((e.clientX - rect.left) / rect.width) * rc.width, y: ((e.clientY - rect.top) / rect.height) * rc.height, nx: (e.clientX - rect.left) / rect.width, ny: (e.clientY - rect.top) / rect.height };
    };
    // The smart tool. Start off the cutout to add, on it to remove.
    //   tap    the part under the finger, never more than a twentieth of the picture
    //   slide  what the finger passes over, up to the edges beside it
    //   ring   the object inside the ring becomes the cutout
    const SMART_DRAG_START_PX = 8;
    let stroke = null;
    let strokeFrame = 0;

    const dropRefineHistory = () => {
      state.refineMaskHistory.pop();
      $('btn-refine-undo').classList.toggle('hidden', state.refineMaskHistory.length === 0);
    };

    const renderStroke = () => {
      strokeFrame = 0;
      if (!stroke || !stroke.dragging) return;
      const res = MagpieCutter.applyRegion(stroke.base, stroke.smart.region(), !stroke.removing);
      state.workMask = res.mask;
      stroke.changed = res.changed;
      drawRefinePreview();
    };

    rc.addEventListener('pointerdown', (e) => {
      if (!state.sourceImageData || stroke || state.isBrushing) return;
      const pt = getRefineCoords(e);
      const pushed = Boolean(state.workMask);
      pushRefineHistory();
      try { rc.setPointerCapture(e.pointerId); } catch (_) {}
      if (state.refineTool === 'tap') {
        const w = state.sourceImageData.width, h = state.sourceImageData.height;
        const base = state.workMask ? new Uint8Array(state.workMask) : new Uint8Array(w * h);
        const ix = Math.max(0, Math.min(w - 1, Math.round(pt.x)));
        const iy = Math.max(0, Math.min(h - 1, Math.round(pt.y)));
        stroke = {
          id: e.pointerId, x0: e.clientX, y0: e.clientY, pt, base, pushed,
          removing: base[iy * w + ix] >= 128,
          hasExisting: base.some((v) => v >= 128),
          dragging: false, smart: null, changed: 0, path: [{ x: pt.x, y: pt.y }]
        };
      } else {
        state.isBrushing = true; applyBrushAt(pt.x, pt.y, state.refineTool === 'add');
      }
    });

    rc.addEventListener('pointermove', (e) => {
      if (stroke && e.pointerId === stroke.id) {
        if (!stroke.dragging) {
          if (Math.hypot(e.clientX - stroke.x0, e.clientY - stroke.y0) < SMART_DRAG_START_PX) return;
          stroke.dragging = true;
          stroke.smart = MagpieCutter.beginSmartStroke(state.sourceImageData, stroke.pt.nx, stroke.pt.ny);
          state.refineTrail = stroke.path;
          $('refine-banner').textContent = stroke.removing ? 'Removing under your finger.' : 'Adding under your finger.';
        }
        const pt = getRefineCoords(e);
        const last = stroke.path[stroke.path.length - 1];
        if (Math.hypot(pt.x - last.x, pt.y - last.y) < 1.5) return;
        stroke.path.push({ x: pt.x, y: pt.y });
        stroke.smart.moveTo(pt.nx, pt.ny);
        if (!strokeFrame) strokeFrame = requestAnimationFrame(renderStroke);
        return;
      }
      if (!state.isBrushing) return;
      const pt = getRefineCoords(e);
      applyBrushAt(pt.x, pt.y, state.refineTool === 'add');
    });

    const endRefinePointer = (e, cancelled) => {
      state.isBrushing = false;
      if (!stroke || e.pointerId !== stroke.id) return;
      if (strokeFrame) { cancelAnimationFrame(strokeFrame); strokeFrame = 0; }
      const s = stroke;
      const img = state.sourceImageData;

      if (cancelled) {
        stroke = null;
        state.refineTrail = null;
        state.workMask = s.base;
        if (s.pushed) dropRefineHistory();
        drawRefinePreview();
        return;
      }

      if (s.dragging) {
        const ring = MagpieCutter.closedLoop(s.path, Math.max(24, Math.min(img.width, img.height) * 0.1));
        if (ring) {
          // A ring round something: the object in it becomes the cutout. Undo brings the old one back.
          const res = MagpieCutter.objectInLoop(img, ring.map((p) => ({ x: p.x / img.width, y: p.y / img.height })));
          stroke = null;
          state.refineTrail = null;
          state.workMask = res.mask;
          $('refine-banner').textContent = res.found ? 'Took what you circled.' : 'Took the circled area.';
          haptic('tap');
          drawRefinePreview();
          return;
        }
        renderStroke();
        stroke = null;
        state.refineTrail = null;
        drawRefinePreview();
        if (s.changed > 0) {
          $('refine-banner').textContent = s.removing ? 'Removed.' : 'Added.';
          haptic('tap');
        } else {
          if (s.pushed) dropRefineHistory();
          $('refine-banner').textContent = s.removing ? 'Slide over what to remove.' : 'Slide over what to add.';
        }
        return;
      }

      stroke = null;
      const res = MagpieCutter.beginSmartStroke(img, s.pt.nx, s.pt.ny).tap(s.base, !s.removing);
      state.workMask = res.mask;
      if (res.changed <= 20) {
        if (s.pushed) dropRefineHistory();
        $('refine-banner').textContent = s.removing ? 'Slide to remove a little.' : 'Tap another part to add.';
      } else if (s.removing) {
        $('refine-banner').textContent = res.whole ? 'Removed that part.' : 'Removed a bit. Tap next to it for more.';
      } else if (!s.hasExisting) {
        $('refine-banner').textContent = 'Added a bit. Circle it to take it whole.';
      } else {
        $('refine-banner').textContent = res.whole ? 'Added that part.' : 'Added a bit. Tap next to it for more.';
      }
      haptic('tap');
      drawRefinePreview();
    };
    rc.addEventListener('pointerup', (e) => endRefinePointer(e, false));
    rc.addEventListener('pointercancel', (e) => endRefinePointer(e, true));

    document.querySelectorAll('.level-btn').forEach((btn) => btn.addEventListener('click', async () => {
      const find = state.finds.find((f) => f.id === state.inspectingFindId); if (!find) return;
      find.level = btn.dataset.level; find.updatedAt = Date.now(); await MagpieStore.saveFind(find);
      queueCloudBackup();
      document.querySelectorAll('.level-btn').forEach((b) => b.classList.toggle('active', b.dataset.level === find.level));
      render();
      const heard = await teachMagpie(find, find.level === 'shiny' ? (find.swooped ? 'kept' : 'chosen') : 'mine');
      if (find.level === 'mine') { haptic('mine'); showToast(heard ? 'Mine.' : 'Mine. She’s too hungry to notice.'); }
    }));

    $('btn-swatch-find').addEventListener('click', () => {
      const sw = state.selectedSwatch;
      if (!sw) return;
      const hex = sw.hex.toUpperCase();
      state.glintRgb = (sw.r != null) ? { r: sw.r, g: sw.g, b: sw.b } : MagpieColor.hexToRgb(hex);
      state.glintQuery = hex;
      $('glint-text').value = hex;
      $('btn-glint-clear').classList.remove('hidden');
      $('glint-bar').classList.remove('hidden');
      $('btn-glint-search').classList.add('active');
      closeInspector();
      render();
    });

    $('btn-swatch-copy').addEventListener('click', () => {
      const sw = state.selectedSwatch;
      if (!sw) return;
      const hex = sw.hex.toUpperCase();
      copyTextQuietly(hex);
      showToast(`Copied ${hex}.`);
    });

    $('insp-note').addEventListener('change', async (e) => {
      const find = state.finds.find((f) => f.id === state.inspectingFindId); if (!find) return;
      find.note = e.target.value.trim(); if (find.kind === 'font') find.fontName = find.note;
      await MagpieStore.saveFind(find); queueCloudBackup(); render();
    });
    $('btn-insp-recut').addEventListener('click', () => { const find = state.finds.find((f) => f.id === state.inspectingFindId); closeInspector(); if (find) openStudio('photo', find.kind, find); });
    $('btn-insp-share').addEventListener('click', () => { const find = state.finds.find((f) => f.id === state.inspectingFindId); if (find) shareSingleFind(find); });
    $('btn-insp-delete').addEventListener('click', () => {
      const find = state.finds.find((f) => f.id === state.inspectingFindId);
      if (find) discardFindWithAnimation(find);
    });
    $('btn-insp-close').addEventListener('click', () => {
      const looked = state.lookedAt;
      closeInspector();
      if (looked && looked.el.isConnected && !state.isGridView) pick(looked);
    });

    $('btn-toast-undo').addEventListener('click', async () => {
      const act = state.lastUndoAction;
      if (!act) return;
      state.lastUndoAction = null;
      $('toast').classList.add('hidden');
      if (act.type === 'stash') {
        state.finds = state.finds.filter((f) => f.id !== act.findId);
        await MagpieStore.deleteFind(act.findId);
        await changeTaste((t) => MagpieTaste.forget(t, act.findId));
        queueCloudBackup();
        render();
      } else if (act.type === 'piece') {
        const nest = state.nests.find((n) => n.id === act.nestId);
        if (!nest) return;
        nest.pieces = [...(nest.pieces || []), ...act.pieces];
        saveNestPieces(nest);
        render();
        // She fetches the last one herself; any others are simply back in place
        const el = $('nest-pieces').querySelector(`[data-id="${CSS.escape(act.pieces[act.pieces.length - 1].id)}"]`);
        if (el && !state.isGridView) {
          const get = () => nest.pieces.find((p) => p.id === el.dataset.id);
          takeHold(el, get, bringIn(el, get));
          wings.home(700);
        }
      } else if (act.type === 'discard') {
        await state.removing;
        const now = Date.now();
        const restored = act.finds.map((f, i) => ({ ...f, updatedAt: now + i }));
        for (const f of restored) {
          await MagpieStore.saveFind(f);
          await MagpieStore.dropFlung(f.id);
          await changeTaste((t) => MagpieTaste.forget(t, f.id));
          await teachMagpie(f, f.swooped ? 'kept' : 'chosen');
        }
        queueCloudBackup();
        // The nest may have been switched since; those finds are back in their own nest
        const here = restored.filter((f) => f.nestId === state.activeNestId);
        state.finds.push(...here);
        state.layerIndex = 0;
        showToast(restored.length > 1 ? `Brought ${restored.length} back.` : 'Brought it back.');
        // She fetches the last one herself; any others are simply back in place
        if (here.length) await carryToNest(here[here.length - 1], null, outside());
        else render();
      }
    });

    $('btn-nests').addEventListener('click', openNestsModal);
    $('btn-nests-close').addEventListener('click', () => $('nests-modal').classList.add('hidden'));
    $('btn-create-nest').addEventListener('click', async () => {
      const name = $('new-nest-input').value.trim(); if (!name) return;
      const nest = { id: 'nest-' + Date.now(), name, createdAt: Date.now() };
      await MagpieStore.saveNest(nest); state.nests.push(nest); state.activeNestId = nest.id;
      MagpieStore.setSetting('activeNest', nest.id);
      queueCloudBackup();
      $('new-nest-input').value = ''; state.finds = await MagpieStore.getFindsByNest(state.activeNestId);
      $('nests-modal').classList.add('hidden'); render();
    });

    $('btn-settings').addEventListener('click', () => {
      $('toggle-reduce-motion').checked = state.reduceMotion;
      $('toggle-sounds').checked = MagpieSounds.isOn();
      refreshCloudUI();
      refreshPerchUI();
      $('settings-modal').classList.remove('hidden');
    });
    // Opening or closing a sheet can change where she belongs
    const sheets = new MutationObserver(() => {
      // A sheet slides in, and she lands on its edge
      const until = performance.now() + 600;
      const along = () => { wings.refresh(); if (performance.now() < until) requestAnimationFrame(along); };
      along();
    });
    new ResizeObserver(() => wings.refresh()).observe($('settings-modal').firstElementChild);
    for (const id of ['settings-modal', 'studio-modal']) sheets.observe($(id), { attributes: true, attributeFilter: ['class'] });
    for (const kind of ['pointerdown', 'pointermove']) window.addEventListener(kind, (e) => wings.glance(e.clientX, e.clientY), { passive: true });
    for (const id of ['btn-perch', 'btn-nest-perch']) $(id).addEventListener('click', () => {
      if (!perchBridge) return;
      if (JSON.parse(perchBridge.perchStatus()).out) perchBridge.stopPerch();
      else perchBridge.startPerch();
    });
    $('toggle-perch-auto').addEventListener('change', (e) => { if (perchBridge) perchBridge.setPerchAuto(e.target.checked); });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      welcomeHaul();
      checkHunger();
      refreshPerchUI();
    });
    setInterval(async () => { if (!document.hidden) { await checkHunger(); await fetchFlungBack(); await throwTrinketOut(); } }, FETCH_EVERY_MS);
    $('btn-settings-close').addEventListener('click', () => $('settings-modal').classList.add('hidden'));
    $('toggle-sounds').addEventListener('change', async (e) => {
      MagpieSounds.setOn(e.target.checked);
      await MagpieStore.setSetting('sounds', e.target.checked);
    });
    $('toggle-reduce-motion').addEventListener('change', async (e) => {
      state.reduceMotion = e.target.checked; document.body.classList.toggle('reduce-motion', state.reduceMotion);
      await MagpieStore.setSetting('reduceMotion', state.reduceMotion);
    });

    document.querySelectorAll('.cloud-provider-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!window.MagpieCloud) return;
        const provider = btn.dataset.provider;
        const res = await MagpieCloud.connectNew(provider);
        await refreshCloudUI();
        if (res.cancelled) return;
        if (res.ok && res.finds) {
          state.nests = await MagpieStore.ensureDefaultNest();
          state.finds = await MagpieStore.getFindsByNest(state.activeNestId);
          render();
          showToast(`Linked ${res.provider}. Brought back ${res.finds} finds.`);
        } else if (res.ok && res.onPhone) {
          showToast(`That saved on this phone, not ${provider}. Unlink, then pick ${provider} from the ☰ menu.`);
        } else if (res.ok) {
          showToast(res.shared ? `Shared backup to ${provider}.` : `Linked ${res.provider || provider}.`);
        } else {
          showToast(res.error || 'Could not link cloud backup.');
        }
      });
    });

    $('btn-cloud-link-existing').addEventListener('click', async () => {
      if (!window.MagpieCloud) { $('import-input').click(); return; }
      const res = await MagpieCloud.linkAndRestoreExisting();
      if (res.useFileInput) { $('import-input').click(); return; }
      await refreshCloudUI();
      if (res.cancelled) return;
      if (res.ok) {
        state.nests = await MagpieStore.ensureDefaultNest();
        state.finds = await MagpieStore.getFindsByNest(state.activeNestId);
        $('settings-modal').classList.add('hidden');
        render();
        showToast(`Restored ${res.finds} shiny finds.`);
      } else {
        showToast(res.error || 'Could not restore cloud backup.');
      }
    });

    $('toggle-cloud-auto').addEventListener('change', async (e) => {
      if (!window.MagpieCloud) return;
      await MagpieCloud.setAutoBackup(e.target.checked);
      showToast(e.target.checked ? 'Auto-backup on.' : 'Auto-backup paused.');
    });

    $('btn-cloud-backup-now').addEventListener('click', async () => {
      if (!window.MagpieCloud) return;
      const res = await MagpieCloud.backupNow(false);
      await refreshCloudUI();
      if (res.ok && res.finds) location.reload();
      else if (res.ok) showToast('Backed up to cloud.');
      else if (res.needsPermission) showToast('Tap Back up now again to grant access.');
      else showToast(res.error || 'Backup failed.');
    });

    $('btn-cloud-restore-now').addEventListener('click', async () => {
      if (!window.MagpieCloud) return;
      const res = await MagpieCloud.restoreFromLinked();
      await refreshCloudUI();
      if (res.ok) {
        state.nests = await MagpieStore.ensureDefaultNest();
        state.finds = await MagpieStore.getFindsByNest(state.activeNestId);
        $('settings-modal').classList.add('hidden');
        render();
        showToast(`Restored ${res.finds} shiny finds.`);
      } else {
        showToast(res.error || 'Could not restore from cloud.');
      }
    });

    $('btn-cloud-unlink').addEventListener('click', async () => {
      if (!window.MagpieCloud) return;
      await MagpieCloud.unlink();
      await refreshCloudUI();
      showToast('Cloud backup unlinked.');
    });

    $('btn-export-nest').addEventListener('click', async () => {
      const json = JSON.stringify(await MagpieStore.exportAll()), filename = `magpie-nest-${new Date().toISOString().slice(0, 10)}.magpie.json`;
      if (window.MagpieAndroid && typeof window.MagpieAndroid.exportNestFile === 'function') { window.MagpieAndroid.exportNestFile(json, filename); return; }
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json' })), a = document.createElement('a'); a.href = url; a.download = filename; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000); showToast('Nest exported.');
    });
    $('btn-import-nest').addEventListener('click', () => $('import-input').click());
    $('import-input').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0]; if (!file) return;
      try {
        const res = await MagpieStore.importAll(JSON.parse(await file.text()));
        state.nests = await MagpieStore.ensureDefaultNest();
        state.finds = await MagpieStore.getFindsByNest(state.activeNestId);
        queueCloudBackup();
        $('settings-modal').classList.add('hidden'); render(); showToast(`Imported ${res.finds} shiny finds.`);
      } catch (err) { showToast(err.message || 'Could not import backup.'); }
      e.target.value = '';
    });

    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (!file || !file.type.startsWith('image/')) return;
      const reader = new FileReader();
      reader.onload = () => { openStudio('photo', 'object'); loadDataUrlIntoStudio(reader.result, true); };
      reader.readAsDataURL(file);
    });
  }

  window.MagpieReceiveSharedImage = function (dataUrl) {
    if (!dataUrl) return;
    openStudio('photo', 'object');
    loadDataUrlIntoStudio(dataUrl, true);
  };

  // The Android app calls this when a newer release is out. status: '', 'downloading' or 'failed'.
  window.MagpieUpdate = function (version, status) {
    const button = $('btn-update');
    button.classList.toggle('hidden', !version);
    if (!version) return;
    button.textContent = status === 'downloading' ? `Downloading Magpie ${version}…`
      : status === 'failed' ? `Update didn’t install. Try Magpie ${version} again`
      : `Update to ${version}`;
    button.disabled = status === 'downloading';
  };
  $('btn-update').addEventListener('click', () => window.MagpieAndroid?.installUpdate?.());

  async function init() {
    bindEvents();
    state.nests = await MagpieStore.ensureDefaultNest();
    state.activeNestId = state.nests[0].id;
    MagpieStore.setSetting('activeNest', state.activeNestId);
    state.finds = await MagpieStore.getFindsByNest(state.activeNestId);
    state.maxZ = state.finds.reduce((m, f) => Math.max(m, f.zIndex || 10), 10);
    state.movedIn = await MagpieStore.getSetting('movedIn', false);
    // Nests from before this was kept track of
    if (!state.movedIn && ((await MagpieStore.getAllFinds()).length || (await MagpieStore.getFlung()).length)) moveIn();
    MagpieSounds.setOn(await MagpieStore.getSetting('sounds', true));
    const savedRM = await MagpieStore.getSetting('reduceMotion', null);
    if (savedRM !== null) state.reduceMotion = Boolean(savedRM);
    document.body.classList.toggle('reduce-motion', state.reduceMotion);
    if (window.MagpieCloud) {
      MagpieCloud.onStatusChange(refreshCloudUI);
      refreshCloudUI();
    }
    render();
    refreshPerchUI();
    await checkHunger();
    await welcomeHaul();
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  init();
})();
