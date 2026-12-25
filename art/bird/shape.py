"""Her shape as numbers: the body surface, where the coat changes colour, and how the feathers lie.

Coordinates are the app's: x to her left, y up, z towards her bill, with her neck stretched straight ahead.
One unit is about 8.4 cm; bill tip to tail tip is 5.35. Measured off photographs of Pica pica."""
import numpy as np

# z, height of the middle, half width, up, down   (standing, feathers loose)
LOOSE = np.array([
    [-1.34, .115, .035, .030, .035], [-1.18, .095, .120, .085, .110], [-.92, .070, .245, .180, .270], [-.62, .035, .365, .285, .440],
    [-.30, .000, .455, .365, .570], [.00, .000, .495, .420, .640], [.28, .010, .490, .440, .630], [.52, .045, .450, .425, .560],
    [.74, .110, .375, .355, .440], [.92, .168, .310, .290, .335], [1.08, .205, .272, .262, .262], [1.22, .218, .246, .240, .222],
    [1.34, .218, .204, .196, .172], [1.43, .212, .154, .144, .126], [1.50, .205, .104, .095, .086], [1.56, .198, .048, .043, .043]])
# The same with feathers pulled tight, as in flight
TIGHT = LOOSE * np.array([1, 1, 1, 1, 1])
_k = np.clip((LOOSE[:, 0] + 1.2) / .3, 0, 1) * np.clip((1.25 - LOOSE[:, 0]) / .4, 0, 1)
TIGHT[:, 2] *= 1 - .15 * _k
TIGHT[:, 3] *= 1 - .10 * _k
TIGHT[:, 4] *= 1 - .37 * _k
NECK_FROM, NECK_LONG, NECK_HIGH = .44, .66, .16
EYE_Z, EYE_TH, EYE_R = 1.225, np.radians(74), .056


def smooth(a, b, x):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def ring(z, table=LOOSE):
    """Monotone cubic through the table: [height, half width, up, down] at z"""
    z = np.clip(np.asarray(z, float), table[0, 0], table[-1, 0])
    X, Y = table[:, 0], table[:, 1:]
    h, d = np.diff(X), np.diff(Y, axis=0) / np.diff(X)[:, None]
    m = np.zeros_like(Y)
    m[0], m[-1] = d[0], d[-1]
    a, b = d[:-1], d[1:]
    w1, w2 = (2 * h[1:] + h[:-1])[:, None], (h[1:] + 2 * h[:-1])[:, None]
    with np.errstate(divide='ignore', invalid='ignore'):
        m[1:-1] = np.where(a * b > 0, (w1 + w2) / (w1 / a + w2 / b), 0)
    i = np.clip(np.searchsorted(X, z, side='right') - 1, 0, len(X) - 2)
    t = ((z - X[i]) / h[i])[..., None]
    H = h[i][..., None]
    t2, t3 = t * t, t * t * t
    return (2*t3 - 3*t2 + 1) * Y[i] + (t3 - 2*t2 + t) * H * m[i] + (3*t2 - 2*t3) * Y[i+1] + (t3 - t2) * H * m[i+1]


def skin(z, th, loose=1.):
    """A point of the body. th: 0 along the back, pi under the belly, positive on her left"""
    z, th = np.broadcast_arrays(np.asarray(z, float), np.asarray(th, float))
    r = ring(z) * loose + ring(z, TIGHT) * (1 - loose)
    c, s = np.cos(th), np.sin(th)
    a = np.abs(th)
    # full cheeks behind and below the eye, a shallow socket, a brow, a flat crown
    head = np.exp(-((z - 1.10) / .10) ** 2 - ((a - 1.95) / .5) ** 2) * .016
    head -= np.exp(-((z - EYE_Z - .01) / .06) ** 2 - ((a - EYE_TH) / .24) ** 2) * .020
    head += np.exp(-((z - EYE_Z - .02) / .10) ** 2 - ((a - .86) / .2) ** 2) * .010
    head -= np.exp(-((z - 1.24) / .16) ** 2 - (a / .5) ** 2) * .012
    # shoulders fill out where the folded wing starts; the breast has two halves
    head += np.exp(-((z - .42) / .22) ** 2 - ((a - 1.35) / .4) ** 2) * .020
    x = r[..., 1] * np.sign(s) * np.abs(s) ** .92
    y = r[..., 0] + np.where(c > 0, r[..., 2], r[..., 3]) * np.sign(c) * np.abs(c) ** .96
    return np.stack([x + head * s, y + head * c, z], -1)


def skin_n(z, th, loose=1.):
    e = 2e-3
    dz = skin(z + e, th, loose) - skin(z - e, th, loose)
    dt = skin(z, th + e, loose) - skin(z, th - e, loose)
    n = np.cross(dz, dt)
    return n / np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-9)


def th_at(z, y, loose=1.):
    """The angle at which the flank is at height y"""
    t = np.linspace(.02, np.pi - .02, 400)
    return float(np.interp(-y, -skin(np.full(400, z), t, loose)[:, 1], t))


def white(z, th, wob=0.):
    """How white the coat is: belly and flanks, and a narrow pale rump"""
    a = np.degrees(np.abs(th))
    z = z + wob * .035
    # the bib runs from the bend of the wing down and forward to the middle of the breast
    front = .60 - .32 * smooth(150, 78, a) + .04 * smooth(165, 180, a)
    belly = smooth(front + .02, front - .02, z) * smooth(70, 78, a + wob * 4) * smooth(-.52, -.44, z + .16 * smooth(150, 100, a))
    rump = smooth(-.90, -.84, z) * smooth(-.60, -.68, z) * smooth(62, 46, a)
    return np.maximum(belly, rump * .8)


# ---- the folded wing: a sheet over her side. s: 0 at the bend of the wing, 1 at the tip. t: 0 lower edge, 1 upper
FOLD_FROM, FOLD_TO = .60, -1.72


def fold_at(s, t, out=0.):
    z = FOLD_FROM + (FOLD_TO - FOLD_FROM) * s
    low = -.17 + .43 * s ** 1.1 + .16 * np.exp(-(s / .10) ** 2)
    tall = .40 * smooth(-.10, .20, s) * (1 - .86 * smooth(.26, .86, s))
    y = low + tall * t
    if z > -.55:
        x = skin(z, th_at(z, y))[0]
    else:
        x0 = skin(-.55, th_at(-.55, min(y, .20)))[0]
        x = .075 + (x0 - .075) * (1 - smooth(-.55, -1.75, z))
    x = max(x, .07) - .10 * max(0, t - .55) ** 1.5 * smooth(.35, .8, s)
    return np.array([x + out, y, z])


def fold_frame(s0, t0, s1, t1, out=0., tip=0.):
    """Root, direction with length, and outward normal of a feather lying from (s0,t0) to (s1,t1)"""
    a, b = fold_at(s0, t0, out), fold_at(s1, t1, out + tip)
    m, up = fold_at((s0 + s1) / 2, (t0 + t1) / 2, out), fold_at((s0 + s1) / 2, (t0 + t1) / 2 + .15, out)
    d = b - a
    n = np.cross(up - m, d)
    n /= np.linalg.norm(n)
    if n[0] < 0:
        n = -n
    sag = float(np.dot(m - (a + b) / 2, n))
    return a, d, n, sag
