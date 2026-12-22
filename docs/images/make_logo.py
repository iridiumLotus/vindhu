"""Build the README logo: the white heart with its cherry blossoms travelling round it in a ring.

One loop: the heart is made of blossoms; the whole bunch then moves off to the right as one, goes
round the right side and behind the heart, which is left plain; it comes round the left side, sweeps
across the front from left to right and settles into the flower heart again.

The result is an animated SVG that needs no script: the pieces are embedded once and moved by CSS
keyframes. Every blossom is drawn twice, behind the heart and in front of it; the copy in front is
only shown while the blossom is on the near half of the ring, and it comes and goes at the far left
and right of the ring, where the blossom is clear of the heart.

Usage:  python make_logo.py <repository root> [output folder] [--at SECONDS]
Needs Pillow. Reads ios/Vindhu/Assets.xcassets/Logo, writes logo-dark.svg and logo-light.svg
(to docs/images of the repository unless an output folder is given). --at writes a paused copy of
the loop at that time instead, for checking single frames (give it another output folder).
"""
import base64
import bisect
import io
import math
import os
import sys
from PIL import Image, ImageChops, ImageFilter

AXIS = 273.5            # the heart's vertical centre line, in the artwork's pixels (547 x 450)
LOOP = 7.0               # seconds
RING_RX = 296.0         # half width of the ring
RING_Y = 284.0          # height of the ring's centre: below the heart's widest part
RING_TILT = 46.0        # the near side of the ring hangs this much lower, the far side higher
NEAR_SCALE, FAR_SCALE = 0.74, 0.42
FAR_DIM = 0.55          # opacity of a blossom at the very back
FILL_SCALE = 0.85
STICKER_R = 73.0        # no sticker reaches further than this from its centre
SWITCH = 0.16           # seconds a blossom takes to pass between the layer behind the heart and the one in front
SPIN = 2.0              # turns of a blossom about itself per trip round the ring

# The icon's blossoms: centre, size against a sticker, and the turn that matches the artwork. The
# small tucked-in one is last.
ICON = [(499.0, 115.5, 0.72, 54.0), (443.0, 193.0, 1.0, -2.0), (397.5, 68.5, 1.0, -4.0),
        (373.5, 285.5, 1.0, 0.0), (292.5, 386.0, 1.0, 2.0), (481.0, 49.0, 0.56, 36.0)]
# The other places of the flower heart: the icon's blossoms mirrored onto the left half (not the one
# at the tip), and the fillers between them. Together with the icon's they cover the heart.
FILLS = [(547.0 - x, y, s) for x, y, s, _ in ICON if x > 300] + [(x, y, FILL_SCALE) for x, y in (
    (273.0, 165.0), (273.0, 267.0), (362.0, 152.0), (185.0, 152.0), (311.0, 82.0), (236.0, 82.0), (211.0, 362.0),
    (336.0, 362.0), (333.0, 222.0), (214.0, 222.0), (102.0, 266.0), (445.0, 266.0), (232.0, 321.0), (44.0, 178.0),
    (503.0, 178.0))]

# Timeline, seconds. The loop starts in the middle of the flower heart's rest.
REST = 0.72             # the bunch stays settled until this long after the start, and from this long before the end
BEHIND = 1.1            # seconds the bunch spends passing straight behind the heart
STAGGER = 0.26          # the right-most blossom is this far ahead of the left-most, leaving and arriving
GATHER = 0.5            # how much closer together (in angle) the bunch is at the back than in its places
REACH = 80.0            # degrees of the trip over which a blossom leaves (or finds) its place


def smooth(x):
    x = max(0.0, min(1.0, x))
    return x * x * x * (x * (6 * x - 15) + 10)


def fmt(v, d=1):
    s = f"{v:.{d}f}".rstrip("0").rstrip(".")
    if s in ("-0", ""):
        return "0"
    return s[1:] if s.startswith("0.") else ("-" + s[2:] if s.startswith("-0.") else s)


class Curve:
    """A smooth curve through (time, value) points that never overshoots (monotone cubic)."""

    def __init__(self, pts):
        self.x = [p[0] for p in pts]
        self.y = [p[1] for p in pts]
        n = len(pts)
        d = [(self.y[i + 1] - self.y[i]) / (self.x[i + 1] - self.x[i]) for i in range(n - 1)]
        m = [d[0]] + [0.0 if d[i - 1] * d[i] <= 0 else (d[i - 1] + d[i]) / 2 for i in range(1, n - 1)] + [d[-1]]
        for i in range(n - 1):
            if d[i] == 0:
                m[i] = m[i + 1] = 0.0
            else:
                a, b = m[i] / d[i], m[i + 1] / d[i]
                s = a * a + b * b
                if s > 9:
                    k = 3 / math.sqrt(s)
                    m[i], m[i + 1] = k * a * d[i], k * b * d[i]
        self.m = m

    def __call__(self, t):
        i = max(0, min(len(self.x) - 2, bisect.bisect_right(self.x, t) - 1))
        h = self.x[i + 1] - self.x[i]
        u = (t - self.x[i]) / h
        return ((2 * u ** 3 - 3 * u ** 2 + 1) * self.y[i] + (u ** 3 - 2 * u ** 2 + u) * h * self.m[i]
                + (-2 * u ** 3 + 3 * u ** 2) * self.y[i + 1] + (u ** 3 - u ** 2) * h * self.m[i + 1])


# The whole bunch's turn round the ring over one loop, in degrees: at rest, briskly round the right
# side, slowly along the back (the heart is plain meanwhile), briskly round the left side, at rest.
TRIP = Curve([(k * LOOP + t, k * 360.0 + a) for k in (-1, 0, 1)
              for t, a in ((REST, 0.0), (LOOP / 2 - BEHIND / 2, 162.0), (LOOP / 2 + BEHIND / 2, 198.0), (LOOP - REST, 360.0))])


class Flower:
    """One blossom's loop. All blossoms turn round the ring together; each one is ahead of or behind
    the middle of the bunch by the angle of its own place in the flower heart, and leaves the ring
    for that place while the bunch is at the front."""

    def __init__(self, i, place, on_icon):
        self.i, self.place = i, place
        x, y = place[0], place[1]
        # Its own height on the ring (blossoms from high on the heart ride higher), and its own
        # distance out: wider where it passes higher, as the heart is.
        self.lane = max(-34.0, min(34.0, (y - 225.0) * 0.2 + 9.0 * math.sin(i * 2.4)))
        self.rx = RING_RX - 0.4 * self.lane
        self.home = math.degrees(math.asin(max(-0.95, min(0.95, (x - AXIS) / self.rx))))
        self.ahead = STAGGER * (self.home + 60) / 120
        self.turn0 = (place[3] if on_icon else 37.0 * i) - SPIN * self.home

    def state(self, t):
        """(x, y, scale, turn, near, dim) at time t, 0 <= t <= LOOP."""
        p = TRIP(t + self.ahead)
        back = (1 - math.cos(math.radians(p))) / 2
        a = p + self.home * (1 - GATHER * back)
        ar = math.radians(a)
        z = math.cos(ar)
        x = AXIS + self.rx * math.sin(ar)
        y = RING_Y + RING_TILT * z + self.lane
        s = FAR_SCALE + (NEAR_SCALE - FAR_SCALE) * (z + 1) / 2
        # How far it is in its place: all the way while the bunch rests, not at all by the time it
        # reaches the end of the ring on its way out, or before it has come round the other end.
        d = (p + 180) % 360 - 180
        reach = min(REACH, 0.85 * (90 - self.home) if d > 0 else 0.85 * (90 + self.home))
        w = 1 - smooth(abs(d) / reach)
        x += w * (self.place[0] - x)
        y += w * (self.place[1] - y)
        s += w * (self.place[2] - s)
        turn = self.turn0 + SPIN * a
        dim = 1 - (1 - FAR_DIM) * smooth((-z - 0.3) / 0.6)
        return x, y, s, turn, z > 0, dim


def flowers():
    """All blossoms, the first to come round first: from right to left, but the icon's small
    tucked-in one last, so that it lies lowest."""
    places = [(p, True) for p in ICON] + [(p + (0.0,), False) for p in FILLS]
    tucked = ICON[-1]
    places.sort(key=lambda q: (q[0] is tucked, -q[0][0], q[0][1]))
    return [Flower(i, p, on_icon) for i, (p, on_icon) in enumerate(places)]


def load(root, name):
    return Image.open(os.path.join(root, "ios", "Vindhu", "Assets.xcassets", "Logo", name + ".imageset",
                                   name + ".png")).convert("RGBA")


def png(im):
    buf = io.BytesIO()
    im.save(buf, "PNG", optimize=True)
    return base64.b64encode(buf.getvalue()).decode()


def sticker_mask(root, name):
    """A blossom as a mask piece: white petals, opaque black lines and centre, so that it cuts its
    outline into whatever it is drawn over."""
    im = load(root, name)
    r, g, b, a = im.split()
    m = ImageChops.darker(ImageChops.darker(r, g), b)
    keep = m.point(lambda v: max(0, min(255, round((v - 40) * 255 / (235 - 40)))))
    keep = keep.point(lambda v: v // 8 * 8 + (7 if v >= 248 else 0))      # fewer greys: a smaller file
    a = a.point(lambda v: v // 8 * 8 + (7 if v >= 248 else 0))
    return im.size, Image.merge("LA", (keep, a))


def whole_heart(root):
    """The complete heart (the artwork's heart has blossom-shaped bites out of its right side): the left
    outline mirrored, with the tip carried on down to a point. Returned with a thin black rim around
    it, which keeps a blossom passing behind from merging into the heart."""
    src = load(root, "LogoHeart").split()[3]
    W, H = 547, 470
    left = Image.new("L", (W, H), 0)
    left.paste(src, (0, 0))
    px = left.load()
    edge = {}
    for y in range(src.height):
        xs = [x for x in range(int(AXIS)) if px[x, y] >= 128]
        if xs:
            edge[y] = xs[0]
    ys = [y for y in range(360, 410) if y in edge]
    slope = (edge[ys[-1]] - edge[ys[0]]) / (ys[-1] - ys[0])
    out = Image.new("L", (W, H), 0)
    op = out.load()
    for y in range(H):
        if y < 200:
            for x in range(W):
                op[x, y] = max(px[x, y], px[W - 1 - x, y])
            continue
        e = edge[y] if y in edge and y < 400 else edge[ys[-1]] + slope * (y - ys[-1])
        if e >= AXIS:
            break
        for x in range(int(AXIS) + 1):
            v = px[x, y] if (y < 400 and x < e + 2) else round(255 * max(0.0, min(1.0, x - e + 0.5)))
            op[x, y] = v
            op[W - 1 - x, y] = v
    # Round the point a little.
    soft = out.filter(ImageFilter.GaussianBlur(5)).point(lambda v: max(0, min(255, round((v - 96) * 4))))
    gate = Image.new("L", (W, H), 0)
    gate.paste(255, (0, 425, W, H))
    gate = gate.filter(ImageFilter.GaussianBlur(8))
    out = Image.composite(soft, out, gate)
    box = out.getbbox()
    rim = out.filter(ImageFilter.MaxFilter(11)).filter(ImageFilter.GaussianBlur(1.2))
    rim = rim.point(lambda v: max(0, min(255, round((v - 40) * 2))))
    return out, Image.merge("LA", (out, ImageChops.lighter(rim, out))), box


def simplify(samples, tol):
    """Keep only the samples needed for straight lines between them to stay within tol of the rest."""
    keep = [0]
    i, n = 0, len(samples)
    while i < n - 1:
        j = i + 1
        while j + 1 < n:
            ok = True
            a, b = samples[i], samples[j + 1]
            for k in range(i + 1, j + 1):
                f = (samples[k][0] - a[0]) / (b[0] - a[0])
                if any(abs(a[1][c] + f * (b[1][c] - a[1][c]) - samples[k][1][c]) > tol[c] for c in range(len(tol))):
                    ok = False
                    break
            if not ok:
                break
            j += 1
        keep.append(j)
        i = j
    return [samples[k] for k in keep]


def build(root, at=None):
    """The two files' text: {"logo-dark.svg": ..., "logo-light.svg": ...}."""
    heart, heart_piece, hbox = whole_heart(root)
    hp = heart.load()
    fl = flowers()
    N = 1000
    SWITCH_N = round(SWITCH / 2 * N / LOOP)
    times = [LOOP * k / N for k in range(N + 1)]

    defs, sizes = [], []
    for k in range(4):
        (w, h), im = sticker_mask(root, f"LogoSticker{k}")
        sizes.append((w, h))
        defs.append(f'<image id="s{k}" x="{fmt(-w / 2)}" y="{fmt(-h / 2)}" width="{w}" height="{h}" '
                    f'href="data:image/png;base64,{png(im)}"/>')
    defs.append(f'<image id="h" width="{heart.width}" height="{heart.height}" '
                f'href="data:image/png;base64,{png(heart_piece)}"/>')

    # Extent of everything over the loop, and the check that a blossom is clear of the heart when its
    # front copy is switched.
    x0, y0, x1, y1 = hbox
    tracks = []
    for f in fl:
        st = [f.state(t) for t in times]
        tracks.append(st)
        for k, (x, y, s, turn, near, dim) in enumerate(st):
            r = STICKER_R * s
            x0, y0, x1, y1 = min(x0, x - r), min(y0, y - r), max(x1, x + r), max(y1, y + r)
        for k in range(1, N + 1):
            if st[k][4] == st[k - 1][4]:
                continue
            # At the switch nothing of the blossom may be over the heart; at the two ends of its
            # short fade, when the copy in front is all but gone, at most its petal tips.
            for j, part in ((k, 1.0), (k - SWITCH_N, 0.8), (k + SWITCH_N, 0.8)):
                x, y, s = st[j % N][:3]
                rr = STICKER_R * s * part + (2 if j == k else 0)
                for yy in range(int(y - rr), int(y + rr) + 1):
                    for xx in range(int(x - rr), int(x + rr) + 1):
                        if 0 <= xx < heart.width and 0 <= yy < heart.height and hp[xx, yy] > 0 \
                                and (xx - x) ** 2 + (yy - y) ** 2 <= rr * rr:
                            raise SystemExit(f"blossom {f.i} touches the heart where it changes layer "
                                             f"(t={times[j % N]:.2f}, x={x:.0f}, y={y:.0f}): widen the ring")
    pad = 8
    ox, oy = pad - x0, pad - y0
    VW, VH = math.ceil(x1 - x0 + 2 * pad), math.ceil(y1 - y0 + 2 * pad)

    def tf(v):
        return (f"translate({fmt(v[0] + ox)}px,{fmt(v[1] + oy)}px) rotate({fmt(v[3])}deg) scale({fmt(v[2], 3)})")

    def pct(t):
        return fmt(100 * t / LOOP, 2) + "%"

    dur = fmt(LOOP, 2) + "s"
    css, back, front = [], {}, {}
    for f, st in zip(fl, tracks):
        i = f.i
        mv = simplify([(times[k], (s[0], s[1], s[2] * 100, s[3])) for k, s in enumerate(st)], (0.25, 0.25, 0.25, 0.6))
        frames = "".join(f"{pct(t)}{{transform:{tf((v[0], v[1], v[2] / 100, v[3]))}}}" for t, v in mv)
        css.append(f"@keyframes m{i}{{{frames}}}")
        dm = simplify([(times[k], (s[5],)) for k, s in enumerate(st)], (0.012,))
        css.append(f"@keyframes d{i}{{" + "".join(f"{pct(t)}{{opacity:{fmt(v[0], 2)}}}" for t, v in dm) + "}")
        # The front copy comes and goes at the ring's two ends with a short fade, so that blossoms
        # overlapping each other there change places softly.
        sw = [(0.0, st[0][4])]
        for k in range(1, N + 1):
            if st[k][4] != st[k - 1][4]:
                sw += [(times[k] - SWITCH / 2, st[k - 1][4]), (times[k] + SWITCH / 2, st[k][4])]
        sw.append((LOOP, st[N][4]))
        css.append(f"@keyframes n{i}{{" + "".join(f"{pct(t)}{{opacity:{1 if v else 0}}}" for t, v in sw) + "}")
        base = f"transform:{tf(st[0])}"
        css.append(f".b{i}{{{base};opacity:{fmt(st[0][5], 2)};animation:m{i} {dur} linear infinite,d{i} {dur} linear infinite}}")
        css.append(f".f{i}{{{base};opacity:{1 if st[0][4] else 0};animation:m{i} {dur} linear infinite,n{i} {dur} linear infinite}}")
        back[i] = f'<use href="#s{i % 4}" class="b{i}"/>'
        front[i] = f'<use href="#s{i % 4}" class="f{i}"/>'
    # Both layers are stacked in the order the blossoms come round, the first on top: a blossom coming
    # to the front then stays above those still behind it and below those already there.
    order = [f.i for f in reversed(fl)]
    pieces = ("".join(back[i] for i in order) + f'<use href="#h" style="transform:translate({fmt(ox)}px,{fmt(oy)}px)"/>'
              + "".join(front[i] for i in order))
    style = ("<style>use{transform-box:view-box;transform-origin:0 0}" + "".join(css)
             + "@media (prefers-reduced-motion:reduce){use{animation:none!important}}")
    if at is not None:
        style += f"use{{animation-delay:{fmt(-at, 3)}s!important;animation-play-state:paused!important}}"
    style += "</style>"
    head = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {VW} {VH}" width="{VW}" height="{VH}" '
            f'role="img" aria-label="Vindhu">')
    # The pieces make a mask over a fill: white for dark pages (the mark as it sits on the app icon),
    # the icon's gradient for light pages.
    gx0, gy0, gx1, gy1 = hbox[0] + ox, hbox[1] + oy, hbox[2] + ox, hbox[3] + oy
    fills = {
        "logo-dark.svg": ("", "#FFFFFF"),
        "logo-light.svg": (f'<linearGradient id="g" gradientUnits="userSpaceOnUse" x1="{fmt(gx0)}" y1="{fmt(gy0)}" '
                           f'x2="{fmt(gx1)}" y2="{fmt(gy1)}"><stop offset="0" stop-color="#382585"/>'
                           '<stop offset="1" stop-color="#E33D7A"/></linearGradient>', "url(#g)"),
    }
    out = {}
    for name, (gdef, fill) in fills.items():
        out[name] = (f'{head}<title>Vindhu</title><defs>{"".join(defs)}{gdef}'
                     f'<mask id="m" maskUnits="userSpaceOnUse" x="0" y="0" width="{VW}" height="{VH}">{pieces}</mask></defs>'
                     f'{style}<rect width="{VW}" height="{VH}" fill="{fill}" mask="url(#m)"/></svg>\n')
    return out


def main(argv):
    args = [a for a in argv if not a.startswith("--")]
    at = None
    if "--at" in argv:
        at = float(argv[argv.index("--at") + 1])
        args.remove(argv[argv.index("--at") + 1])
    if not args:
        raise SystemExit(__doc__)
    root = args[0]
    dest = args[1] if len(args) > 1 else os.path.join(root, "docs", "images")
    os.makedirs(dest, exist_ok=True)
    for name, text in build(root, at).items():
        path = os.path.join(dest, name)
        with open(path, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(text)
        print(name, os.path.getsize(path) // 1024, "KB")


if __name__ == "__main__":
    main(sys.argv[1:])
