"""Builds the magpie in Blender and writes web/bird/body.js, which the app loads.

    blender --background --factory-startup --python art/bird/build.py

Lays over 6,000 contour feathers over the body and bakes them down to a light mesh, makes the flight feathers
barb by barb and pictures them into one sheet, and works out how every
wing feather lies when the wing is shut. Add `-- --keep <folder>` to keep the pictures too. All shapes come from shape.py; nothing here is drawn by hand."""
import base64, json, os, sys, time
import bpy
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import shape as sh

OUT, TMP = os.path.join(HERE, '..', '..', 'web', 'bird', 'body.js'), os.path.join(bpy.app.tempdir, 'magpie')
os.makedirs(TMP, exist_ok=True)
rng = np.random.default_rng(7)
MAP, SHEET = 1024, 1024
T0 = time.time()
say = lambda *a: print(f'[{time.time() - T0:5.1f}s]', *a, flush=True)
Z0, Z1 = sh.LOOSE[0, 0], sh.LOOSE[-1, 0]

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 16
scene.cycles.use_denoising = False
scene.view_settings.view_transform = 'Raw'
try:
    prefs = bpy.context.preferences.addons['cycles'].preferences
    for kind in ('OPTIX', 'CUDA'):
        try:
            prefs.compute_device_type = kind
            prefs.get_devices()
            for d in prefs.devices: d.use = d.type != 'CPU'
            if any(d.use for d in prefs.devices):
                scene.cycles.device = 'GPU'
                break
        except TypeError: pass
except Exception as e: say('no GPU:', e)
say('device', scene.cycles.device)

bl = lambda p: np.stack([p[..., 0], -p[..., 2], p[..., 1]], -1)       # the app's axes to Blender's


def mesh(name, verts, faces, colors=None, uvs=None, mat=None, smooth=True):
    """verts in the app's axes, quads or triangles, colors per vertex (raw), uvs per vertex"""
    m = bpy.data.meshes.new(name)
    v, f = bl(np.asarray(verts, float)), np.asarray(faces, np.int32)
    n = f.shape[1]
    m.vertices.add(len(v)); m.vertices.foreach_set('co', v.astype(np.float32).ravel())
    m.loops.add(f.size); m.loops.foreach_set('vertex_index', f.ravel())
    m.polygons.add(len(f)); m.polygons.foreach_set('loop_start', np.arange(0, f.size, n, dtype=np.int32))
    m.update(calc_edges=True)
    m.polygons.foreach_set('use_smooth', np.full(len(f), smooth))
    if colors is not None:
        a = m.attributes.new('tint', 'FLOAT_COLOR', 'POINT')
        a.data.foreach_set('color', np.concatenate([colors, np.ones((len(v), 1))], 1).astype(np.float32).ravel())
    if uvs is not None:
        m.uv_layers.new(name='uv').data.foreach_set('uv', np.asarray(uvs, np.float32)[f.ravel()].ravel())
    if mat: m.materials.append(mat)
    o = bpy.data.objects.new(name, m)
    scene.collection.objects.link(o)
    return o


def glow(name):
    m = bpy.data.materials.new(name); m.use_nodes = True
    t = m.node_tree; t.nodes.clear()
    a, e, o = t.nodes.new('ShaderNodeAttribute'), t.nodes.new('ShaderNodeEmission'), t.nodes.new('ShaderNodeOutputMaterial')
    a.attribute_name = 'tint'
    t.links.new(a.outputs['Color'], e.inputs['Color']); t.links.new(e.outputs[0], o.inputs['Surface'])
    return m


def grid(rows, cols):
    a = (np.arange(rows)[:, None] * (cols + 1) + np.arange(cols)[None]).ravel()
    return np.stack([a, a + cols + 1, a + cols + 2, a + 1], 1)


def save(pixels, path, quality=92):
    h, w = pixels.shape[:2]
    img = bpy.data.images.new('out', w, h, alpha=False, float_buffer=False)
    img.colorspace_settings.name = 'Non-Color'
    img.pixels.foreach_set(np.concatenate([np.clip(pixels[..., :3], 0, 1), np.ones((h, w, 1))], -1).astype(np.float32).ravel())
    s = scene.render.image_settings; s.file_format = 'WEBP'; s.quality = quality; s.color_mode = 'RGB'
    img.save_render(path, scene=scene)
    bpy.data.images.remove(img)
    return open(path, 'rb').read()


def read(img):
    a = np.empty(img.size[0] * img.size[1] * 4, np.float32)
    img.pixels.foreach_get(a)
    return a.reshape(img.size[1], img.size[0], 4)


# ---------------------------------------------------------------- the light mesh
ROWS, COLS = 58, 40
vz = np.linspace(0, 1, ROWS + 1)
zs = np.interp(vz, [0, .12, .55, .95, 1], [Z0, -1.12, .60, 1.50, Z1])
ths = np.linspace(-np.pi, np.pi, COLS + 1)
Zg, Tg = np.meshgrid(zs, ths, indexing='ij')
low = sh.skin(Zg, Tg).reshape(-1, 3)
low_n = sh.skin_n(Zg, Tg).reshape(-1, 3)
if (low_n * (low - [0, .05, 0]))[ROWS // 2 * (COLS + 1) + 5].sum() < 0: low_n = -low_n
tight = sh.skin(Zg, Tg, 0.).reshape(-1, 3) - low
uv = np.stack([(Tg.ravel() + np.pi) / (2 * np.pi), (Zg.ravel() - Z0) / (Z1 - Z0)], 1)
quads = grid(ROWS, COLS)
f0 = quads[len(quads) // 2]
if np.dot(np.cross(low[f0[1]] - low[f0[0]], low[f0[2]] - low[f0[0]]), low_n[f0[0]]) < 0: quads = quads[:, ::-1]

# ---------------------------------------------------------------- the coat, feather by feather
eye = sh.skin(sh.EYE_Z, sh.EYE_TH)


def lay():
    roots, row, z = [], 0, Z1 - .03
    while z > Z0 + .02:
        head = sh.smooth(.75, 1.15, z)
        sp = (.050 * (1 - head) + .021 * head) * (1 + .15 * sh.smooth(-.3, -.9, z))
        r = sh.ring(z)
        n = max(8, int(np.pi * (r[1] + (r[2] + r[3]) / 2) / (sp * .95)))
        th = (np.arange(n) + (row % 2) * .5 + rng.uniform(-.28, .28, n)) / n * 2 * np.pi - np.pi
        roots.append(np.stack([z + rng.uniform(-.35, .35, n) * sp, th, np.full(n, sp)], 1))
        z -= sp * .62; row += 1
    a = np.concatenate(roots)
    p = sh.skin(a[:, 0], a[:, 1])
    keep = np.minimum(np.linalg.norm(p - eye, axis=1), np.linalg.norm(p * [-1, 1, 1] - eye, axis=1)) > sh.EYE_R + .012
    return a[keep]


def groom(a):
    """Every feather follows the skin under it, a little higher towards its tip, so each lies over the next"""
    R, C = 8, 6
    t, x = np.linspace(0, 1, R + 1), np.linspace(-1, 1, C + 1)
    N = len(a); z0, th0, sp = a.T
    belly = sh.white(z0, th0)
    L = sp * (3.6 + 1.3 * belly) * rng.uniform(.85, 1.2, N); W = sp * (.92 + .25 * belly) * rng.uniform(.9, 1.12, N)
    r = sh.ring(z0); rad = (r[:, 1] + np.where(np.cos(th0) > 0, r[:, 2], r[:, 3])) / 2
    out = np.sqrt(np.clip(1 - np.clip((t - .62) / .38, 0, 1) ** 2.2, 0, 1)) * (.55 + .45 * sh.smooth(0, .4, t)); out[-1] = .10
    tt, xx = t[None, :, None], x[None, None, :]
    lean = (rng.normal(0, .10, N) + .12 * np.sin(th0) * sh.smooth(.2, .9, z0))[:, None, None]
    ragged = rng.uniform(-.06, .06, (N, 1, C + 1)) * tt ** 3
    Zp = z0[:, None, None] - L[:, None, None] * (tt * (1 - .06 * xx ** 2) + ragged)
    Tp = th0[:, None, None] + (W[:, None, None] * xx * out[None, :, None] + lean * L[:, None, None] * tt) / rad[:, None, None]
    Zc = np.clip(Zp, Z0, Z1)
    p, n = sh.skin(Zc, Tp), sh.skin_n(Zc, Tp)
    if (n[N // 2, 0, 0] * p[N // 2, 0, 0]).sum() < 0: n = -n
    lift = (.004 + sp[:, None, None] * (.42 * tt + .10 * tt ** 3 - .16 * xx ** 2)) + rng.uniform(0, .004, N)[:, None, None]
    p = p + n * lift[..., None]; p[..., 2] += Zp - Zc
    wob = np.sin(th0 * 9.3 + z0 * 14) * .5 + rng.normal(0, .35, N)
    w = (sh.white(z0 - L * .6, th0, wob) > .5).astype(float) * np.where((z0 < -.5) & (np.abs(th0) < 1.2), .8, 1.)
    ribs = 1 - .06 * (np.arange(C + 1) % 2)
    ao = np.clip(.42 + .75 * tt - .16 * np.abs(xx) ** 3, 0, 1) * ribs
    col = np.stack([np.broadcast_to(w[:, None, None], p.shape[:3]), np.broadcast_to(ao, p.shape[:3]), np.broadcast_to(rng.uniform(0, 1, N)[:, None, None], p.shape[:3])], -1)
    f = (grid(R, C)[None] + (np.arange(N) * (R + 1) * (C + 1))[:, None, None]).reshape(-1, 4)
    return p.reshape(-1, 3), f, col.reshape(-1, 3)


a = lay()
gp, gf, gc = groom(a)
say(len(a), 'coat feathers,', len(gf), 'faces')
coat = mesh('Coat', gp, gf, gc, mat=glow('coat'))
body = mesh('Body', low, quads, uvs=uv)
under = np.repeat([[0., .3, .5]], len(low), 0); under[:, 0] = sh.white(Zg.ravel(), Tg.ravel()) > .5
inner = mesh('Skin', low - low_n * .004, quads, under, mat=coat.data.materials[0])


def bake(kind):
    img = bpy.data.images.new('bake', MAP, MAP, float_buffer=True); img.colorspace_settings.name = 'Non-Color'
    m = bpy.data.materials.new('bake'); m.use_nodes = True
    n = m.node_tree.nodes.new('ShaderNodeTexImage'); n.image = img; m.node_tree.nodes.active = n
    body.data.materials.clear(); body.data.materials.append(m)
    for o in scene.objects: o.select_set(o in (coat, inner, body))
    bpy.context.view_layer.objects.active = body
    b = dict(use_selected_to_active=True, cage_extrusion=.10, max_ray_distance=.16, margin=8)
    if kind == 'NORMAL': bpy.ops.object.bake(type='NORMAL', normal_space='OBJECT', normal_r='POS_X', normal_g='POS_Z', normal_b='NEG_Y', **b)   # back to the app's axes
    else: bpy.ops.object.bake(type='EMIT', **b)
    return read(img)


scene.cycles.samples = 12
nor = bake('NORMAL'); say('normals baked')
msk = bake('EMIT'); say('pattern baked')
# colour of the feathers round the eye runs in under the lid
norB, mskB = save(nor, TMP + '/nor.webp', 90), save(msk, TMP + '/msk.webp', 90)
say('maps', len(norB) // 1024, len(mskB) // 1024, 'KB')

# ---------------------------------------------------------------- one sheet of feathers, made barb by barb
CELLS = ['finger', 'primary', 'secondary', 'tail', 'covert', 'scapular', 'contour', 'wisp']
ASPECT = 8.


def outline(kind, t):
    """Half widths of the two vanes, leading (x < 0) and trailing, at t along the feather"""
    tip = {'finger': .80, 'primary': .80, 'secondary': .86, 'tail': .90, 'covert': .72, 'scapular': .62, 'contour': .55, 'wisp': .2}[kind]
    q = np.clip((t - tip) / (1 - tip), 0, 1)
    round_ = np.sqrt(np.clip(1 - q ** (2.0 if kind != 'finger' else 1.5), 0, 1))
    base = {'covert': .55, 'scapular': .5, 'contour': .55, 'wisp': .15}.get(kind, .30)
    grow = base + (1 - base) * sh.smooth(0, .30, t)
    l, r = {'finger': (.42, .92), 'primary': (.50, .94), 'secondary': (.70, .95), 'tail': (.86, .94), 'wisp': (.5, .5)}.get(kind, (.93, .93))
    L, Rr = np.full_like(t, l), np.full_like(t, r)
    if kind == 'finger': L = l * (1 - .45 * sh.smooth(.42, .60, t)); Rr = r * (1 - .42 * sh.smooth(.50, .74, t))
    return L * grow * round_, Rr * grow * round_


def feather(cell, kind):
    soft = {'covert': .2, 'scapular': .45, 'contour': .6, 'wisp': 1.}.get(kind, .08)
    n = {'wisp': 34, 'contour': 120, 'scapular': 130, 'covert': 130}.get(kind, 190)
    V, F, C, off = [], [], [], 0
    S = 9
    u = np.linspace(0, 1, S + 1)
    long_ = ASPECT / {'covert': 3.2, 'contour': 3.2, 'scapular': 2.4, 'wisp': 2.}.get(kind, 1.)     # wide feathers: barbs set at a true angle
    for side in (-1, 1):
        clump = np.cumsum(rng.uniform(0, 1, n) < (.05 if soft < .2 else .16))
        drift = rng.normal(0, 1, clump[-1] + 1)[clump]
        ends = rng.uniform(0, 1, n)
        for i in range(n):
            reach = (.92 / long_ * 2.0) * (1 + .5 * soft)                                # how far up the feather a barb runs before the edge
            s0 = -reach * .8 + (i + .5) / n * (1 + reach * .8) if kind != 'wisp' else (i + .5) / n * .7   # the lowest start below the picture, so the root is full too
            t = s0 + reach * (u ** 1.15) * (1 - .35 * max(0, s0)) + drift[i] * .004 * (1 + 2.2 * soft) * u ** 2
            wl, wr = outline(kind, np.clip(t, 0, 1))
            full = (wl if side < 0 else wr)
            x = np.minimum(u * 1.02, 1) * np.maximum(full, 0) if kind != 'wisp' else u * .4 * (1 - .5 * s0)
            x = x * (1 - soft * .16 * ends[i] * u ** 2)
            top = min(1, .985 - .03 * soft * ends[i])
            t = np.clip(t, 0, top + .01 * u)
            # as wide as the gap to the next barb, measured across the barb however steeply it runs
            gx, gz = np.gradient(side * x * .48), np.gradient(t * 8); gl = np.maximum(np.hypot(gx, gz), 1e-6); gx /= gl; gz /= gl
            half = (np.maximum(4. / n * np.abs(gx), .010) * (1.35 - (.75 * soft) * u ** 2)) * (1 if kind != 'wisp' else .8)
            down = 1 - sh.smooth(.0, .22, s0) if soft > .5 else 0
            for k, (hw, tilt) in enumerate(((-1, -1), (0, 0), (1, 1))):
                V.append(np.stack([side * x - side * hw * half * gz / .48, np.full(S + 1, .02 * (i % 2) + (0 if k != 1 else .01) + i * 1e-4), t + hw * half * np.abs(gx) / 8], 1))
                nx = .5 + .42 * tilt * (1 - .4 * soft) * np.ones(S + 1)
                tone = np.clip(.62 + .07 * np.sin(clump[i] * 2.4 + side) * (1 - soft * .5) + .10 * (ends[i] - .5) - .10 * abs(tilt) - .30 * down + .22 * np.exp(-(x / .05) ** 2), 0, 1)
                C.append(np.stack([nx, np.ones(S + 1), tone], 1))
            q = grid(2, S) + off
            F.append(q); off += 3 * (S + 1)
    # the shaft
    sw = .05 if soft < .2 else .022
    t = np.linspace(0, .97, 24)
    for k, tilt in enumerate((-1, 0, 1)):
        V.append(np.stack([tilt * sw * (1 - .75 * t), np.full(24, .2 + (.02 if k == 1 else 0)), t], 1))
        C.append(np.stack([np.full(24, .5), np.ones(24), np.full(24, 1. if soft < .2 else .75)], 1))
    F.append(grid(2, 23) + off)
    v = np.concatenate(V)
    v[:, 0] = (cell + .5 + v[:, 0] * .48) * 1.                 # cells side by side, one unit wide, eight tall
    v[:, 2] = (.004 + v[:, 2] * .992) * 8
    return v, np.concatenate(F), np.concatenate(C)


for o in (coat, inner, body): o.hide_render = True
stock = [mesh('Feather ' + k, *feather(i, k), mat=coat.data.materials[0], smooth=False) for i, k in enumerate(CELLS)]
cam = bpy.data.objects.new('Sheet', bpy.data.cameras.new('Sheet')); scene.collection.objects.link(cam)
cam.data.type = 'ORTHO'; cam.data.ortho_scale = 8; cam.location = (4, -4, 20)
import math
# seen from above her back: x across, z (which is -y in Blender) up the picture
cam.rotation_euler = (0, 0, math.pi); scene.camera = cam
r = scene.render; r.resolution_x = r.resolution_y = SHEET; r.film_transparent = True; r.image_settings.file_format = 'OPEN_EXR'; r.image_settings.color_mode = 'RGBA'
scene.cycles.samples = 48; r.filepath = TMP + '/sheet.exr'
bpy.ops.render.render(write_still=True)
s = read(bpy.data.images.load(r.filepath))
if s[:, :SHEET // 8, 3].sum() == 0 or True: s = s[:, ::-1]                                     # the camera is upside down: x runs the other way
alpha = s[..., 3]; rgb = np.where(alpha[..., None] > .004, s[..., :3] / np.maximum(alpha[..., None], .004), 0)
# spread the colours past the edges, so nothing dark creeps in when it is made smaller
fill, wt = rgb * alpha[..., None], alpha.copy()
have = alpha > .2
for _ in range(24):
    b, w = np.zeros_like(rgb), np.zeros_like(alpha)
    for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
        h = np.roll(have, (dy, dx), (0, 1)); b += np.roll(rgb, (dy, dx), (0, 1)) * h[..., None]; w += h
    new = (~have) & (w > 0); rgb[new] = (b[new] / w[new][:, None]); have |= new
rgb[~have] = [.5, 1, .6]
sheet = np.stack([rgb[..., 0], alpha, rgb[..., 2]], -1)
sheetB = save(sheet, TMP + '/sheet.webp', 90)
say('sheet', len(sheetB) // 1024, 'KB')

# ---------------------------------------------------------------- how the feathers are set
FULL = sh.FOLD_FROM - sh.FOLD_TO
WING = []


def put(cell, seg, t, ang, length, w, s1, t1, out, t0=None, up=0., fwd=0., hue=.6, white=0., roll=.10, flex=0., tip=0., lining=False):
    if cell == 'covert': ang += rng.normal(0, 2.4); length *= rng.uniform(.9, 1.1); t += rng.normal(0, .010); w *= rng.uniform(.92, 1.1)
    s0 = max(.0, s1 - length / FULL)
    o, d, n, sag = sh.fold_frame(s0, t1 if t0 is None else t0, s1, t1, out, tip)
    WING.append([CELLS.index(cell), seg, t, np.radians(ang), length, w, up, fwd, hue, white, roll, flex, *o, *(d / np.linalg.norm(d)), *n, np.clip(sag / length * -4, -.2, .2), 1. if lining else 0.])


lerp = lambda a, b, k: a + (b - a) * k
PL = [1.16, 1.21, 1.28, 1.36, 1.44, 1.50, 1.51, 1.43, 1.20, .80]
TIP = [.70, .73, .77, .815, .86, .905, .955, .985, .95, .80]
for i in range(10):
    put('finger' if i > 3 else 'primary', 2, .05 + i * .1, lerp(-82, -12, (i / 9) ** .95), PL[i], lerp(.150, .118, i / 9), TIP[i], lerp(.66, .40, i / 9), .014 - .001 * i, t0=.30,
        up=-.004 * i, hue=.60, white=lerp(.30, 1., min(1, i / 5)), roll=.13, flex=1.)
for i in range(10):
    k = i / 9
    put('secondary', 1, .03 + i * .1, lerp(-98, -84, k), lerp(1.12, 1.20, k), .150, lerp(.70, .755, k), lerp(.62, .34, k), .030 - .0014 * i, t0=lerp(.52, .28, k), up=.022 - .002 * i, hue=.63 + .05 * k, flex=.5)
for i in range(5):
    k = i / 4
    put('secondary', 0, .25 + i * .18, lerp(-101, -97, k), lerp(.84, 1.08, k), .150, lerp(.57, .69, k), lerp(.66, .60, k), .046 - .003 * i, t0=lerp(.70, .56, k), up=.036 - .003 * i, hue=.61, flex=.4)
for i in range(9): put('covert', 2, .04 + i * .11, lerp(-80, -20, i / 8), .54 - .02 * i, .095, .46 - .004 * i, .24 - .008 * i, .036, t0=.20, up=.030, hue=.64, flex=.3)
for i in range(13):
    k = i / 12
    put('covert', 1, i * .08, lerp(-98, -83, k), .54, .102, lerp(.415, .45, k), lerp(.74, .26, k), .052 - .0008 * i, up=.050, hue=.64, flex=.3)
for i in range(9): put('covert', 0, .02 + i * .12, -98, .50, .100, .40, lerp(.90, .76, i / 8), .056, up=.060, hue=.62, flex=.2)
for r, (length, w, up, fwd, hue, s1) in enumerate([(.36, .080, .070, .00, .62, .315), (.27, .070, .084, .03, .64, .245), (.20, .058, .090, .06, .67, .180), (.15, .050, .084, .085, .70, .120), (.13, .046, .056, .125, .72, .065)]):
    n = 12 + r
    for i in range(n): put('covert', 1, (i + (r % 2) * .5) / n, lerp(-98, -84, i / n), length, w, s1 + rng.uniform(-.008, .008), lerp(.80, .20, i / n), .062 + .004 * r, up=up, fwd=fwd, hue=hue + rng.uniform(0, .05))
    for i in range(8): put('covert', 2, (i + (r % 2) * .5) / 8, lerp(-80, -34, i / 8), length * .85, w * .95, s1 + .01, lerp(.22, .10, i / 8), .058 + .004 * r, up=up - .014, fwd=fwd * .75, hue=hue + .05)
    for i in range(8): put('covert', 0, (i + (r % 2) * .5) / 8, -97, length, w, s1 - .01, lerp(.92, .80, i / 8), .064 + .004 * r, up=up + .004, fwd=fwd, hue=hue + .02)
for r, (length, w, up, fwd) in enumerate([(.52, .100, -.022, 0), (.34, .082, -.040, .02), (.22, .064, -.050, .055), (.15, .052, -.042, .085), (.13, .046, -.018, .118)]):
    c = dict(up=up, fwd=fwd, hue=.6, roll=-.06, lining=True)
    for i in range(12): put('covert', 1, (i + (r % 2) * .5) / 12, lerp(-98, -83, i / 12), length, w, .4, lerp(.7, .2, i / 12), .004, **c)
    for i in range(8): put('covert', 2, (i + (r % 2) * .5) / 8, lerp(-80, -26, i / 8), length * .85, w * .9, .4, .1, .004, **c)
    for i in range(8): put('covert', 0, (i + (r % 2) * .5) / 8, -98, length * 1.05, w, .4, .8, .004, **c)
for i in range(3): put('covert', 2, .06 + i * .03, -30 + i * 7, .40 - .06 * i, .055, .30 - .03 * i, .07 + .02 * i, .074 + .004 * i, up=.080 + .006 * i, fwd=.05, hue=.6)

TAIL = []
for i in range(12):
    k = (i - 5.5) / 5.5; e = abs(k)
    TAIL.append([k, lerp(2.62, 1.30, max(0, (e - .09) / .91) ** .85), lerp(.172, .140, e), .013 * (6 - abs(i - 5.5))])

# loose feathers over the bake: they break up her outline and lift when she fluffs up. root, side, direction, look
LOOSE = []


def tuft(z, th, length, w, lift, cell, white, hue=.6, out=0., drift=(0, 0, 0), bend=-.06, forward=False):
    p, n = sh.skin(z, th), sh.skin_n(z, th)
    if np.dot(n, p - [0, sh.ring(z)[0], z]) < 0: n = -n
    d = sh.skin(z - .03, th) - p
    d = d / np.linalg.norm(d) * (-1 if forward else 1) + np.asarray(drift, float)
    d -= n * np.dot(d, n); d /= np.linalg.norm(d)
    d = d + n * lift; d /= np.linalg.norm(d)
    s = np.cross(n, d); s /= np.linalg.norm(s)
    n2 = np.cross(d, s)
    q = p + n * out
    LOOSE.append([*q, bend, *(s * w), 0, *(d * length), np.sign(np.dot(n2, n)), CELLS.index(cell), hue, white, rng.uniform(), *(sh.skin(z, th, 0.) - sh.skin(z, th))])


for z0, th0, sp in a[::5]:
    if z0 > .56 or z0 < -1.2: continue
    w = float(sh.white(z0 - sp * 2, th0) > .5)
    if .15 < z0 < .6 and .55 < abs(th0) < 1.3: continue                         # the scapulars go here
    big = 1.25 + .15 * w
    tuft(z0, th0, sp * 3.4 * big, sp * .95 * big, .055, 'contour', w * (.8 if abs(th0) < 1.2 else 1), .78 if z0 > .8 else .70, out=.010, drift=(0, -.10 * abs(np.sin(th0)), 0))
for s in (1, -1):
    for r in range(7):                                                          # the bold white shoulders
        for i in range(12):
            k = i / 11
            z, th = lerp(.56, -.10, k) + rng.uniform(-.02, .02), np.radians(lerp(60, 40, k) - r * lerp(7.0, 3.2, k) + rng.uniform(-1.5, 1.5))
            tuft(z, th * s, lerp(.24, .46, k), lerp(.085, .100, k), .02, 'scapular', 1., out=.062 + .006 * (6 - r) + .02 * np.sin(k * 3), drift=(-.05 * s, 0, 0), bend=-.10)
    for i in range(20):                                                         # flank feathers wrap up over the edge of the shut wing
        k = i / 19
        tuft(lerp(.42, -.30, k), np.radians(lerp(97, 104, k)) * s, .26, .085, .02, 'contour', 1., out=.040, drift=(0, .10, 0), bend=-.12)
    for i in range(16): tuft(rng.uniform(1.40, 1.47), np.radians(rng.uniform(8, 82)) * s, rng.uniform(.13, .20), .030, .05, 'wisp', 0., out=.004, forward=True)
    for i in range(6): tuft(1.42, np.radians(rng.uniform(96, 120)) * s, rng.uniform(.08, .12), .022, .12, 'wisp', 0., out=.004, forward=True)
for r in range(5):                                                              # above and below the root of the tail
    for i in range(12):
        th = np.radians((i + .5 * (r % 2)) * 30 - 180)
        tuft(-.80 - r * .085, th, .66 - .05 * r, .100, .01, 'covert', 0., .5, out=.010, bend=-.02)

# ---------------------------------------------------------------- bill and eyes
HARD = dict(p=[], n=[], c=[], k=[], i=[])


def add(v, f, c, gloss, jaw):
    v, f = np.asarray(v, float), np.asarray(f, int)
    tri = np.concatenate([f[:, :3], f[:, [0, 2, 3]]]) if f.shape[1] == 4 else f
    fn = np.cross(v[tri[:, 1]] - v[tri[:, 0]], v[tri[:, 2]] - v[tri[:, 0]])
    n = np.zeros_like(v)
    for k in range(3): np.add.at(n, tri[:, k], fn)
    # the seam of a loft is one line, not two
    key = np.round(v, 5); _, inv = np.unique(key, axis=0, return_inverse=True); inv = inv.ravel()
    m = np.zeros((inv.max() + 1, 3)); np.add.at(m, inv, n); n = m[inv]
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
    mid = v.mean(0)
    if np.sum(n * (v - mid)) < 0: n = -n; tri = tri[:, ::-1]
    c = np.asarray(c, float)
    HARD['i'].append(tri + sum(len(x) for x in HARD['p'])); HARD['p'].append(v); HARD['n'].append(n)
    HARD['c'].append(np.concatenate([np.broadcast_to(c, v.shape), np.full((len(v), 1), gloss)], 1)); HARD['k'].append(np.full(len(v), float(jaw)))


def loft(nu, nv, f):
    u, v = np.meshgrid(np.linspace(0, 1, nu + 1), np.linspace(-np.pi, np.pi, nv + 1), indexing='ij')
    return f(u, v).reshape(-1, 3), grid(nu, nv)


GAPE, TIPZ = 1.355, 1.875


def upper(u, a):
    z = GAPE + (TIPZ - GAPE) * u
    line = .205 - .050 * u ** 3.2                                               # the cutting edge, turning down at the tip
    high = .116 * np.clip(1 - u ** 2.15, 0, 1) ** .72 + .004
    wide = .092 * (1 - u) ** .60 * (1 - .10 * np.sin(u * np.pi)) + .005
    c, s = np.cos(a), np.sin(a)
    return np.stack([wide * np.sign(s) * np.abs(s) ** .85, line + np.where(c > 0, high * np.abs(c) ** 1.15, -.010 * (1 - u) * np.abs(c)), z], -1)


def lower(u, a):
    z = GAPE + (TIPZ - .035 - GAPE) * u
    line = .203 - .036 * u ** 3
    deep = .066 * np.clip(1 - u ** 2.4, 0, 1) ** .9 + .003
    wide = .082 * (1 - u) ** .62 + .004
    c, s = np.cos(a), np.sin(a)
    return np.stack([wide * np.sign(s) * np.abs(s) ** .8, line - np.where(c < 0, deep * np.abs(c), -.004), z], -1)


horn = [.020, .021, .025]
add(*loft(22, 20, upper), horn, .55, 0)
add(*loft(18, 18, lower), horn, .5, 1)
for s in (1, -1):
    p, n = sh.skin(sh.EYE_Z, sh.EYE_TH), sh.skin_n(sh.EYE_Z, sh.EYE_TH)
    if n[0] < 0: n = -n
    e1 = np.cross([0, 1, 0], n); e1 /= np.linalg.norm(e1); e2 = np.cross(n, e1)
    c0 = p - n * .022
    v, f = loft(14, 24, lambda u, a: c0 + sh.EYE_R * (np.cos(u * 1.75)[..., None] * n + np.sin(u * 1.75)[..., None] * (np.cos(a)[..., None] * e1 + np.sin(a)[..., None] * e2)))
    turn = np.arccos(np.clip(((v - c0) @ n) / sh.EYE_R, -1, 1))
    col = np.where((turn < .46)[:, None], [[.002, .002, .003]], np.where((turn < .95)[:, None], [[.012, .007, .005]], [[.006, .005, .005]]))
    add(v * [s, 1, 1], f, col, 1., 0)
    ringv, ringf = loft(26, 8, lambda u, a: p + n * (.004 + .009 * np.sin(a))[..., None] + (sh.EYE_R * .93 + .010 * np.cos(a))[..., None] * (np.cos(u * 2 * np.pi)[..., None] * e1 * 1.06 + np.sin(u * 2 * np.pi)[..., None] * e2 * .94))
    add(ringv * [s, 1, 1], ringf, [.014, .014, .017], .3, 0)

# ---------------------------------------------------------------- out
f32 = lambda x: base64.b64encode(np.asarray(x, '<f4').tobytes()).decode()
u16 = lambda x: base64.b64encode(np.asarray(x, '<u2').tobytes()).decode()
tri = np.concatenate([quads[:, :3], quads[:, [0, 2, 3]]])
hp = np.concatenate(HARD['p'])
data = dict(
    body=dict(p=f32(low), n=f32(low_n), t=f32(tight), uv=f32(uv), i=u16(tri)),
    hard=dict(p=f32(hp), n=f32(np.concatenate(HARD['n'])), c=f32(np.concatenate(HARD['c'])), k=f32(np.concatenate(HARD['k'])), i=u16(np.concatenate(HARD['i']))),
    loose=f32(LOOSE), wing=f32(WING), tail=f32(TAIL), wingSize=len(WING[0]), looseSize=len(LOOSE[0]),
    neck=[sh.NECK_FROM, sh.NECK_LONG, sh.NECK_HIGH], bill=[0, .172, TIPZ], jaw=[0, .205, GAPE], eyeZ=sh.EYE_Z,
    normal='data:image/webp;base64,' + base64.b64encode(norB).decode(), pattern='data:image/webp;base64,' + base64.b64encode(mskB).decode(), sheet='data:image/webp;base64,' + base64.b64encode(sheetB).decode())
with open(OUT, 'w', newline='\n') as fo:
    fo.write('// Made by art/bird/build.py in Blender. Do not edit by hand: change that script or shape.py and run it again.\n')
    fo.write("(typeof window !== 'undefined' ? window : globalThis).MagpieBody = " + json.dumps(data) + ';\n')
say(len(LOOSE), 'loose,', len(WING), 'per wing;', os.path.getsize(OUT) // 1024, 'KB')
if '--keep' in sys.argv:
    import shutil
    for n in ('nor', 'msk', 'sheet'): shutil.copy(f'{TMP}/{n}.webp', os.path.join(sys.argv[sys.argv.index('--keep') + 1], n + '.webp'))
