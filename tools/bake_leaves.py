#!/usr/bin/env python3
"""bake_leaves.py: draws the tree atlas, data/tex/1024/leaves.webp (1024 x 512 RGBA), from nothing but code.

Every tile is drawn leaf by leaf at 2x and filtered down, so the alpha edges are smooth. The leaf shapes follow the
species as they grow on the VIT Vellore campus (shapes from botanical descriptions and reference photos):

  neem      pinnate leaves (9-15 sickle-shaped, toothed leaflets) in rosettes at the twig ends
  rain      bipinnate leaves, 2-4 pairs of pinnae with rounded, lopsided oblong leaflets, dark and a little glossy
  gulmohar  bipinnate, fern-like: many pinnae of tiny leaflets, bright green
  flame     gulmohar in flower: scarlet-orange four-petalled flowers with a pale streaked standard, among the leaves
  ashoka    Polyalthia longifolia: long narrow wavy-edged leaves hanging from drooping twigs, deep glossy green
  copper    a yellow-flowering crown (copper pod / golden shower look): panicles of small yellow flowers
  canopy    tileable: a crown seen from afar, balls of leaves; RGB is a grey multiplier, A is the balls' height
  palm      tileable along x: a coconut frond's half, rachis on top, leaflets hanging from it
  bark      tileable: grey multiplier with vertical fissures (x runs along the trunk)

Leaf tiles hold final colours (sRGB) whose linear mean is printed for trees.js (its far crowns match them). The
colour runs on past each leaf's edge (dilated), so mipmaps never fringe dark. Deterministic: same seed, same file.

  python3 tools/bake_leaves.py [--out data/tex/1024/leaves.webp] [--preview preview.png]
"""
import argparse, math, os
import numpy as np
from PIL import Image, ImageDraw

W, H, SS = 1024, 512, 2
# x, y, w, h in atlas pixels (y down). trees.js has the same table (TILES there, in uv units).
TILES = {
    'neem': (0, 0, 256, 256), 'rain': (256, 0, 256, 256), 'gulmohar': (512, 0, 256, 256), 'flame': (768, 0, 256, 256),
    'ashoka': (0, 256, 256, 256), 'copper': (256, 256, 256, 256), 'canopy': (512, 256, 256, 256),
    'palm': (768, 256, 256, 128), 'bark': (768, 384, 256, 128),
}
# target linear mean of each leaf tile = the species' leaf colour (sRGB hex), so near and far crowns agree
BASE = {'neem': '#4b7233', 'rain': '#3c6131', 'gulmohar': '#5a8238', 'ashoka': '#33562b', 'palm': '#6f8a3e'}


def srgb2lin(c):
    c = np.asarray(c, np.float64)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def lin2srgb(c):
    c = np.clip(np.asarray(c, np.float64), 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def hexc(h):
    return np.array([int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)])


class Canvas:
    """A tile drawn at SS x its size: straight sRGB colour and coverage, painted over (back to front)."""

    def __init__(self, w, h, rng):
        self.w, self.h, self.r = w * SS, h * SS, rng
        self.rgb = np.zeros((self.h, self.w, 3)); self.a = np.zeros((self.h, self.w))

    def _put(self, pts, fill_fn, wrap=False):
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        shifts = [0]
        if wrap:
            if min(xs) < 0: shifts.append(self.w)
            if max(xs) >= self.w: shifts.append(-self.w)
        for sx in shifts:
            x0, y0 = max(0, int(min(xs) + sx) - 1), max(0, int(min(ys)) - 1)
            x1, y1 = min(self.w, int(max(xs) + sx) + 2), min(self.h, int(max(ys)) + 2)
            if x1 <= x0 or y1 <= y0: continue
            m = Image.new('L', (x1 - x0, y1 - y0), 0)
            ImageDraw.Draw(m).polygon([(x + sx - x0, y - y0) for x, y in pts], fill=255)
            m = np.asarray(m, np.float64) / 255
            if not m.any(): continue
            yy, xx = np.mgrid[y0:y1, x0:x1]
            col = fill_fn(xx - sx, yy)
            sl = (slice(y0, y1), slice(x0, x1))
            mm = m[..., None]
            self.rgb[sl] = self.rgb[sl] * (1 - mm) + col * mm
            self.a[sl] = np.maximum(self.a[sl], m)

    def leaf(self, base, tip, width, col, shape='lance', curve=0.0, serr=0.0, wavy=0.0, gloss=0.0, asym=0.0, wrap=False):
        """One leaf blade from base to tip (canvas px). width: half-width at its widest. curve: sideways bend
        (fraction of length, sickle leaves), serr: tooth depth, wavy: undulate edge, asym: lopsided base."""
        b, t = np.array(base, float), np.array(tip, float)
        ax = t - b; L = np.linalg.norm(ax) + 1e-6; u = ax / L; v = np.array([-u[1], u[0]])
        N = 28 if (serr or wavy) else 14
        left, right = [], []
        for i in range(N + 1):
            s = i / N
            if shape == 'lance': f = math.sin(math.pi * min(1, s * 0.92 + 0.04)) ** 0.9 * (1 - 0.35 * s)
            elif shape == 'oblong': f = (max(0, s * (1 - s)) * 4) ** 0.38
            elif shape == 'obovate': f = (max(0, s * (1 - s)) * 4) ** 0.5 * (0.7 + 0.5 * s)
            elif shape == 'linear': f = (min(1, s * 8) * (1 - s ** 3)) ** 0.7
            else: f = (max(0, s * (1 - s)) * 4) ** 0.5
            c = b + ax * s + v * (curve * L * (s * s - s))
            tooth = 1 + serr * (1 if i % 2 else -1) * (0.3 < s < 0.97)
            wv = 1 + wavy * math.sin(s * 23.0)
            wl = width * f * tooth * wv * (1 + asym * (1 - s) ** 3)
            wr = width * f * tooth * (1 + wavy * math.sin(s * 23.0 + 1.7)) * (1 - asym * (1 - s) ** 3)
            left.append(tuple(c + v * wl)); right.append(tuple(c - v * wr))
        pts = left + right[::-1]
        br = 1 + (self.r.random() - 0.5) * 0.22

        def fill(xx, yy):
            px, py = xx - b[0], yy - b[1]
            s = np.clip((px * u[0] + py * u[1]) / L, 0, 1)
            d = (px * v[0] + py * v[1] - curve * L * (s * s - s)) / max(width, 1e-3)
            k = br * (0.86 + 0.2 * s) * (1 - 0.1 * d * d)
            k = k * np.where(d < 0, 0.9, 1.0)                                 # the blade's two halves fold
            k = k * (1 + 0.12 * np.exp(-(d / 0.09) ** 2))                     # midrib
            k = k * (1 + 0.035 * np.sin(s * L * 0.9 + np.abs(d) * 4.0))      # side veins
            if gloss: k = k + gloss * np.exp(-((d - 0.32) / 0.22) ** 2) * (0.4 + 0.6 * s)
            return np.clip(np.asarray(col)[None, None, :] * k[..., None], 0, 1)
        self._put(pts, fill, wrap)

    def stem(self, pts, w0, w1, col, wrap=False):
        """A tapering stalk through pts (twig, rachis)."""
        pts = [np.array(p, float) for p in pts]
        for i in range(len(pts) - 1):
            a, b = pts[i], pts[i + 1]
            d = b - a; L = np.linalg.norm(d) + 1e-6; n = np.array([-d[1], d[0]]) / L
            wa = w0 + (w1 - w0) * i / (len(pts) - 1); wb = w0 + (w1 - w0) * (i + 1) / (len(pts) - 1)
            poly = [tuple(a + n * wa), tuple(b + n * wb), tuple(b - n * wb), tuple(a - n * wa)]
            br = 1 + (self.r.random() - 0.5) * 0.1
            self._put(poly, lambda xx, yy: np.broadcast_to(np.asarray(col) * br, xx.shape + (3,)).copy(), wrap)

    def disc(self, c, rx, ry, rot, col, k=1.0):
        pts = [(c[0] + math.cos(a) * rx * math.cos(rot) - math.sin(a) * ry * math.sin(rot),
                c[1] + math.cos(a) * rx * math.sin(rot) + math.sin(a) * ry * math.cos(rot)) for a in np.linspace(0, 6.283, 14, endpoint=False)]
        self._put(pts, lambda xx, yy: np.broadcast_to(np.asarray(col) * k, xx.shape + (3,)).copy())


def jit(rng, col, h=0.05, v=0.12):
    """A colour near col: per-leaf value and a little warm/cool shift."""
    c = np.asarray(col, float) * (1 + (rng.random() - 0.5) * v)
    w = (rng.random() - 0.5) * h
    return np.clip(c + np.array([w, w * 0.4, -w]), 0, 1)


def polar(o, ang, r):  # ang 0 = up (toward the top of the tile), positive = clockwise (to the right)
    return (o[0] + math.sin(ang) * r, o[1] - math.cos(ang) * r)


# ---- species ----------------------------------------------------------------------------------------------------
def neem(cv):
    r, S = cv.r, cv.w
    green, twig = hexc('#4c7a30'), hexc('#5b5a3a')
    def compound(o, ang, L, depth):
        n = r.integers(9, 14); pts = [o]
        bend = (r.random() - 0.5) * 0.5 + 0.35 * math.sin(ang)               # leaves droop outward
        for i in range(1, 9): pts.append(polar(pts[-1], ang + bend * i / 8, L / 8))
        cv.stem(pts, S * 0.004, S * 0.002, twig * 0.9)
        for i in range(n):
            s = 0.18 + 0.8 * i / (n - 1); j = min(7, int(s * 8)); p = np.array(pts[j]) + (np.array(pts[j + 1]) - pts[j]) * (s * 8 - j)
            side = 1 if i % 2 else -1; a = ang + bend * s + side * (0.9 + r.random() * 0.25) - side * 0.25 * s
            ll = L * (0.2 + 0.06 * math.sin(math.pi * s)) * (0.85 + r.random() * 0.3)
            col = jit(r, green * depth)
            cv.leaf(p, polar(p, a, ll), ll * 0.17, col, 'lance', curve=-side * 0.22, serr=0.12, asym=0.25)
        e = pts[-1]; cv.leaf(e, polar(e, ang + bend, L * 0.2), L * 0.033, jit(r, green * depth), 'lance', serr=0.12)
    for depth, k in ((0.62, 3), (0.8, 3), (1.0, 3)):                           # back to front, darker behind
        for _ in range(k):
            o = (S * (0.28 + r.random() * 0.44), S * (0.4 + r.random() * 0.3))
            tw = [(o[0] + (r.random() - 0.5) * S * 0.1, o[1] + S * 0.16), o]
            cv.stem(tw, S * 0.007, S * 0.005, twig * depth)
            for m in range(r.integers(6, 9)):
                cv_ang = -2.3 + 4.6 * (m + r.random() * 0.6) / 8
                compound(o, cv_ang, S * (0.24 + r.random() * 0.1), depth)


def rain(cv):
    r, S = cv.r, cv.w
    green, twig = hexc('#3d6630'), hexc('#5a5236')
    def bipinnate(o, ang, L, depth):
        pts = [o]
        for i in range(1, 7): pts.append(polar(pts[-1], ang + 0.25 * math.sin(ang) * i / 6, L / 6))
        cv.stem(pts, S * 0.004, S * 0.003, twig * depth)
        pairs = r.integers(2, 4)
        for q in range(pairs + 1):
            s = 0.35 + 0.65 * q / pairs; j = min(5, int(s * 6)); p = pts[min(6, int(round(s * 6)))]
            for side in ((-1, 1) if q < pairs else (0,)):
                a = ang + side * (0.75 + r.random() * 0.2); pl = L * (0.55 + 0.25 * q / pairs)
                pp = [p]
                for i in range(1, 6): pp.append(polar(pp[-1], a + 0.15 * side * i / 5, pl / 5))
                cv.stem(pp, S * 0.0025, S * 0.0015, twig * depth)
                nl = r.integers(3, 6)
                for i in range(nl):
                    s2 = (i + 0.7) / (nl + 0.2); k = min(4, int(s2 * 5)); c = np.array(pp[k]) + (np.array(pp[k + 1]) - pp[k]) * (s2 * 5 - k)
                    for sd in (-1, 1):
                        ll = pl * (0.2 + 0.18 * s2) * (0.85 + r.random() * 0.3)
                        aa = a + sd * (1.05 + r.random() * 0.2) - sd * 0.2
                        cv.leaf(c, polar(c, aa, ll), ll * 0.32, jit(r, green * depth, 0.04, 0.16), 'oblong', curve=sd * 0.12, asym=0.3, gloss=0.08)
                end = pp[-1]; ll = pl * 0.36
                cv.leaf(end, polar(end, a + 0.1 * side, ll), ll * 0.34, jit(r, green * depth), 'obovate', gloss=0.08)
    for depth, k in ((0.6, 3), (0.8, 3), (1.0, 3)):
        for _ in range(k):
            o = (S * (0.22 + r.random() * 0.56), S * (0.5 + r.random() * 0.3))
            cv.stem([(o[0] + (r.random() - 0.5) * S * 0.1, o[1] + S * 0.12), o], S * 0.006, S * 0.005, twig * depth)
            for m in range(r.integers(2, 4)):
                bipinnate(o, -1.2 + 2.4 * (m + r.random()) / 3, S * (0.3 + r.random() * 0.12), depth)


def fern_leaf(cv, o, ang, L, green, twig, depth, pinnae=(10, 14), leaflets=(12, 17), lw=0.011):
    """A gulmohar-type bipinnate leaf: a rachis with many pinnae of tiny leaflets."""
    r, S = cv.r, cv.w
    pts = [o]; bend = 0.35 * math.sin(ang) + (r.random() - 0.5) * 0.3
    for i in range(1, 9): pts.append(polar(pts[-1], ang + bend * i / 8, L / 8))
    cv.stem(pts, S * 0.003, S * 0.0015, twig * depth)
    n = r.integers(*pinnae)
    for q in range(n):
        s = 0.1 + 0.88 * q / (n - 1); j = min(7, int(s * 8)); p = np.array(pts[j]) + (np.array(pts[j + 1]) - pts[j]) * (s * 8 - j)
        for side in (-1, 1):
            a = ang + bend * s + side * (1.15 + r.random() * 0.15) - side * 0.35 * s
            pl = L * 0.3 * (0.65 + 0.5 * math.sin(math.pi * (0.25 + 0.6 * s)))
            e = polar(p, a, pl)
            cv.stem([tuple(p), e], S * 0.0014, S * 0.001, twig * depth * 1.1)
            m = r.integers(*leaflets)
            for i in range(m):
                s2 = 0.08 + 0.9 * i / (m - 1); c = (p[0] + (e[0] - p[0]) * s2, p[1] + (e[1] - p[1]) * s2)
                col = jit(r, green * depth, 0.04, 0.18)
                for sd in (-1, 1):
                    ll = S * lw * (1.15 - 0.4 * s2)
                    cv.leaf(c, polar(c, a + sd * 1.25, ll), ll * 0.42, col, 'oblong')


def gulmohar(cv):
    r, S = cv.r, cv.w
    green, twig = hexc('#5c8a35'), hexc('#6a6a40')
    for depth, k in ((0.62, 3), (0.82, 3), (1.0, 3)):
        for _ in range(k):
            o = (S * (0.2 + r.random() * 0.6), S * (0.62 + r.random() * 0.3))
            fern_leaf(cv, o, -1.3 + 2.6 * r.random(), S * (0.42 + r.random() * 0.14), green, twig, depth)


def flower(cv, c, R, rot, petal, standard, depth=1.0):
    """A gulmohar flower: four spoon-shaped scarlet petals and a paler streaked standard, red stamens."""
    r = cv.r
    for i in range(5):
        a = rot + i * 1.2566 + (r.random() - 0.5) * 0.3
        st = i == 0
        col = (standard if st else jit(r, petal, 0.06, 0.12)) * depth
        tip = polar(c, a, R * (1.05 if st else 1.0))
        cv.leaf(c, tip, R * 0.4, col, 'obovate', wavy=0.08)
        if st:  # red streaks on the standard
            for k in (-1, 0, 1):
                m = polar(c, a + k * 0.18, R * 0.8)
                cv.stem([c, m], R * 0.025, R * 0.01, petal * 0.8 * depth)
    for k in range(7):
        a = rot + 0.6 + k * 0.5 + (r.random() - 0.5) * 0.3
        cv.stem([c, polar(c, a, R * 0.55), polar(c, a + 0.35, R * 0.85)], R * 0.03, R * 0.02, petal * 0.75 * depth)


def flame(cv):
    r, S = cv.r, cv.w
    green, twig = hexc('#4f7d33'), hexc('#6a6a40')
    petal, standard = hexc('#e2401c'), hexc('#f4d6a0')
    for _ in range(6):
        o = (S * (0.15 + r.random() * 0.7), S * (0.45 + r.random() * 0.45))
        fern_leaf(cv, o, -2.0 + 4.0 * r.random(), S * (0.36 + r.random() * 0.1), green, twig, 0.7)
    for cl in range(6):  # corymbs: flowers on stalks from a common point
        o = (S * (0.2 + 0.6 * r.random()), S * (0.2 + 0.6 * r.random()))
        for k in range(r.integers(6, 10)):
            a = -1.6 + 3.2 * r.random(); d = S * (0.03 + r.random() * 0.12)
            c = polar(o, a, d)
            cv.stem([o, c], S * 0.002, S * 0.002, twig * 0.8)
            if r.random() < 0.2: cv.disc(c, S * 0.012, S * 0.02, a, hexc('#7d2a18'))  # a bud
            else: flower(cv, c, S * (0.042 + r.random() * 0.02), r.random() * 6.28, petal, standard, 0.75 + 0.25 * r.random())


def copper(cv):
    r, S = cv.r, cv.w
    green, twig, yellow = hexc('#3f6a2c'), hexc('#6b5a35'), hexc('#f0b928')
    for _ in range(5):
        o = (S * (0.15 + r.random() * 0.7), S * (0.75 + r.random() * 0.2))
        fern_leaf(cv, o, -1.2 + 2.4 * r.random(), S * (0.38 + r.random() * 0.1), green, twig, 0.72, (7, 10), (8, 12), 0.018)
    for pn in range(8):  # upright panicles of small yellow flowers
        o = (S * (0.12 + 0.76 * r.random()), S * (0.5 + 0.4 * r.random()))
        ang = (r.random() - 0.5) * 1.4; L = S * (0.3 + 0.15 * r.random())
        axis = [o]
        for i in range(1, 7): axis.append(polar(axis[-1], ang * i / 6, L / 6))
        cv.stem(axis, S * 0.004, S * 0.002, twig)
        for i in range(34):
            s = i / 25; j = min(5, int(s * 6)); p = np.array(axis[j]) + (np.array(axis[j + 1]) - axis[j]) * (s * 6 - j)
            c = polar(p, ang + (r.random() - 0.5) * 2.6, S * 0.09 * (1 - s * 0.6) * r.random())
            R = S * (0.016 + 0.01 * r.random()) * (1 - 0.4 * s)
            for q in range(5):
                cv.leaf(c, polar(c, q * 1.2566 + r.random(), R), R * 0.55, jit(r, yellow, 0.05, 0.2), 'obovate', wavy=0.1)


def ashoka(cv):
    r, S = cv.r, cv.w
    green, twig = hexc('#2f5428'), hexc('#4a4030')
    for depth, k in ((0.6, 2), (0.8, 2), (1.0, 2)):
        for _ in range(k):
            x = S * (0.15 + r.random() * 0.7)
            tw = [(x, S * 0.02)]
            for i in range(1, 7): tw.append((tw[-1][0] + (r.random() - 0.5) * S * 0.04, tw[-1][1] + S * 0.06))
            cv.stem(tw, S * 0.006, S * 0.003, twig * depth)
            for i in range(r.integers(7, 11)):
                p = tw[min(6, int(r.random() * 6.5))]
                a = math.pi + (r.random() - 0.5) * 1.2                      # hanging: pointing down
                L = S * (0.36 + r.random() * 0.16)
                cv.leaf(p, polar(p, a, L), L * 0.075, jit(r, green * depth, 0.04, 0.14), 'linear',
                        curve=(r.random() - 0.5) * 0.25, wavy=0.16, gloss=0.22)


def palm(cv):
    r, S, Hh = cv.r, cv.w, cv.h
    green, rachis = hexc('#6e8c3a'), hexc('#a09a55')
    n = 24; dx = S / n
    for i in range(n):  # leaflets, periodic in x
        x0 = i * dx + (r.random() - 0.5) * dx * 0.3
        a = 2.5 + (r.random() - 0.5) * 0.2                                   # from the rachis, down and along
        L = Hh * (1.25 + r.random() * 0.2)
        tip = (x0 + math.sin(a) * L * 0.6, Hh * 0.02 - math.cos(a) * L)
        cv.leaf((x0, Hh * 0.03), tip, dx * 0.32, jit(r, green, 0.06, 0.2), 'linear', curve=-0.12, gloss=0.12, wrap=True)
    cv.stem([(-4, Hh * 0.02), (S + 4, Hh * 0.02)], Hh * 0.035, Hh * 0.035, rachis, wrap=True)


# ---- tileable noise tiles ----------------------------------------------------------------------------------------
def pnoise(rng, h, w, scale_x, scale_y):
    """Periodic band-limited noise (unit std): white noise filtered in Fourier space."""
    f = np.fft.fft2(rng.standard_normal((h, w)))
    ky = np.fft.fftfreq(h)[:, None] * scale_y; kx = np.fft.fftfreq(w)[None, :] * scale_x  # cycles per feature
    n = np.real(np.fft.ifft2(f * np.exp(-4.0 * (kx * kx + ky * ky))))
    return (n - n.mean()) / (n.std() + 1e-9)


def canopy(rng, w, h):
    """Leaf balls on a torus: height (A) and a grey multiplier (RGB, linear mean 0.5)."""
    S = w * SS; yy, xx = np.mgrid[0:S, 0:S].astype(np.float64)
    hgt = np.zeros((S, S)); val = np.ones((S, S))
    for _ in range(150):
        cx, cy, R = rng.random() * S, rng.random() * S, S * (0.06 + rng.random() * 0.08)
        dx = (xx - cx + S / 2) % S - S / 2; dy = (yy - cy + S / 2) % S - S / 2
        d2 = (dx * dx + dy * dy) / (R * R)
        cap = np.sqrt(np.clip(1 - d2, 0, 1)) * (0.6 + 0.4 * rng.random()) + 0.25 * rng.random()
        top = cap > hgt
        hgt = np.where(top, cap, hgt); val = np.where(top, 0.85 + 0.3 * rng.random(), val)
    leaf = pnoise(rng, S, S, 2.5, 2.5)                                       # leaf-sized speckle
    mid = pnoise(rng, S, S, 9, 9)
    hn = hgt + 0.06 * leaf + 0.04 * mid
    hn = np.clip((hn - hn.min()) / (np.ptp(hn) + 1e-9), 0, 1)
    lum = val * (0.2 + 0.8 * hn ** 0.9) * (1 + 0.2 * leaf) * (1 + 0.08 * mid)
    lum = lum / lum.mean() * 0.5
    return np.repeat(lum[..., None], 3, 2), 0.15 + 0.85 * hn                 # A >= 0.15: RGB survives premultiplying


def bark(rng, w, h):
    """Vertical fissures (x runs along the trunk): a grey multiplier, linear mean 0.5."""
    Sx, Sy = w * SS, h * SS
    ridge = pnoise(rng, Sy, Sx, 60, 5)                                        # long along the trunk, narrow around
    fine = pnoise(rng, Sy, Sx, 6, 3); spots = pnoise(rng, Sy, Sx, 8, 8)
    crack = np.clip((0.35 - np.abs(ridge)) / 0.35, 0, 1) ** 2                 # dark fissures between plates
    lum = (1 - 0.55 * crack) * (1 + 0.12 * fine) * (1 + 0.15 * np.clip(spots - 1.2, 0, 2))
    lum = lum / lum.mean() * 0.5
    return np.repeat(lum[..., None], 3, 2), np.ones((Sy, Sx))


# ---- assembly ----------------------------------------------------------------------------------------------------
def down(rgb, a, premul=True):
    """Filter a 2x canvas down to its tile size: premultiplied box filter, then un-premultiplied."""
    h, w = a.shape[0] // SS, a.shape[1] // SS
    if premul: rgb = rgb * a[..., None]
    rgb = rgb.reshape(h, SS, w, SS, 3).mean((1, 3)); a2 = a.reshape(h, SS, w, SS).mean((1, 3))
    if premul: rgb = np.where(a2[..., None] > 1e-4, rgb / np.maximum(a2[..., None], 1e-4), 0)
    return rgb, a2


def dilate(rgb, a, steps=24):
    """Run each leaf's colour on into the transparent pixels around it (mips and bilinear then never fringe)."""
    rgb = rgb.copy(); have = a > 0.02
    w = have.astype(np.float64); c = rgb * w[..., None]
    for _ in range(steps):
        if have.all(): break
        cs = sum(np.roll(c, s, ax) for s in (-1, 1) for ax in (0, 1)) + c
        ws = sum(np.roll(w, s, ax) for s in (-1, 1) for ax in (0, 1)) + w
        new = (~have) & (ws > 0)
        rgb[new] = cs[new] / ws[new][:, None]
        have = have | new; w = have.astype(np.float64); c = rgb * w[..., None]
    if not have.all(): rgb[~have] = (rgb[have].mean(0))
    return rgb


def build(seed=7):
    rng = np.random.default_rng(seed)
    out = np.zeros((H, W, 4))
    means = {}
    draw = {'neem': neem, 'rain': rain, 'gulmohar': gulmohar, 'flame': flame, 'ashoka': ashoka, 'copper': copper, 'palm': palm}
    for name, (x, y, w, h) in TILES.items():
        r = np.random.default_rng([seed, sum(map(ord, name))])
        if name in draw:
            cv = Canvas(w, h, r); draw[name](cv)
            rgb, a = down(cv.rgb, cv.a)
            if name != 'palm':  # 4 px gutter: no leaf touches a neighbour tile
                g = np.ones_like(a); g[:4, :] = g[-4:, :] = 0; g[:, :4] = g[:, -4:] = 0; a = a * g
            lin = srgb2lin(rgb)
            if name in BASE:  # scale (linear) so the coverage-weighted mean has the species' luminance
                m = (lin * a[..., None]).sum((0, 1)) / max(a.sum(), 1e-6)
                t = srgb2lin(hexc(BASE[name])); k = (t @ [0.2126, 0.7152, 0.0722]) / (m @ [0.2126, 0.7152, 0.0722])
                lin = lin * k
            m = (lin * a[..., None]).sum((0, 1)) / max(a.sum(), 1e-6)
            means[name] = (m, a.mean())
            rgb = dilate(lin2srgb(lin), a)
        else:
            lin, a = {'canopy': canopy, 'bark': bark}[name](r, w, h)
            rgb, a = down(lin2srgb(lin), a, premul=False)
            means[name] = (srgb2lin(rgb).mean((0, 1)), 1.0)
        out[y:y + h, x:x + w, :3] = rgb; out[y:y + h, x:x + w, 3] = a
    return out, means


def main():
    ap = argparse.ArgumentParser()
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
    ap.add_argument('--out', default=os.path.join(root, 'data/tex/1024/leaves.webp'))
    ap.add_argument('--preview', default=None, help='also save the atlas over grey as a PNG, to look at')
    ap.add_argument('--seed', type=int, default=7)
    a = ap.parse_args()
    img, means = build(a.seed)
    u8 = np.clip(np.round(img * 255), 0, 255).astype(np.uint8)
    Image.fromarray(u8, 'RGBA').save(a.out, 'WEBP', quality=92, alpha_quality=100, method=6)
    print(f'{a.out}: {os.path.getsize(a.out) // 1024} KB, {W}x{H}')
    for k, (m, cov) in means.items():
        print(f'  {k:9s} linear mean {m[0]:.4f} {m[1]:.4f} {m[2]:.4f}  coverage {cov:.2f}')
    if a.preview:
        bg = np.full((H, W, 3), 0.55); al = img[..., 3:4]
        sel = np.zeros((H, W, 1));
        for k in ('canopy', 'bark'):
            x, y, w, h = TILES[k]; sel[y:y + h, x:x + w] = 1
        al = np.where(sel > 0, 1, al)
        Image.fromarray(np.uint8(np.clip(img[..., :3] * al + bg * (1 - al), 0, 1) * 255)).save(a.preview)


if __name__ == '__main__':
    main()
