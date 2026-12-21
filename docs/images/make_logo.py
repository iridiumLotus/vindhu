"""Build the app's looping logo animation (AnimatedLogo.kt, without the gradient circle) as an animated
SVG: the logo pieces embedded once, moved by CSS keyframes sampled from the same timeline.
Run from the repository root: python docs/images/make_logo.py
(needs Pillow; reads android/app/src/main/res/drawable-nodpi/logo_*.png, writes logo-dark.svg and
logo-light.svg next to this script)."""
import base64
import io
import math
import os
import sys
from PIL import Image, ImageChops

here = os.path.dirname(os.path.abspath(__file__))
src = os.path.join(here, "..", "..", "android", "app", "src", "main", "res", "drawable-nodpi")
out = here
MARK_W, MARK_H, AXIS = 547.0, 450.0, 273.5
PAD = 30.0
LOOP_MS, CHANGE_MS = 8000.0, 1000.0
TO_FLOWERS_1, TO_MIRRORED, TO_FLOWERS_2, TO_ICON = 700.0, 2700.0, 4400.0, 6400.0
STEP_MS = 40.0  # keyframe spacing (25 per second; the browser interpolates between them)


def white_png(name):
    """The piece as pure white with alpha; the filler blossoms' purple lines and centres become cut-outs,
    as the gradient showing through them is the page now."""
    im = Image.open(os.path.join(src, name + ".png")).convert("RGBA")
    r, g, b, a = im.split()
    m = ImageChops.darker(ImageChops.darker(r, g), b)
    keep = m.point(lambda v: max(0, min(255, round((v - 40) * 255 / (235 - 40)))))
    # A mask piece: white where the mark is, opaque black on the blossom lines and centres, so a
    # blossom drawn over another cuts its outline through, as the app's purple lines do.
    o = Image.merge("RGBA", (keep, keep, keep, a))
    buf = io.BytesIO()
    o.save(buf, "PNG", optimize=True)
    return im.size, base64.b64encode(buf.getvalue()).decode()


class P:
    def __init__(self, name, x, y, w, h, cx, cy, whole=True, mirrored=True):
        self.name, self.x, self.y, self.w, self.h, self.cx, self.cy = name, x, y, w, h, cx, cy
        self.whole, self.mirrored = whole, mirrored


heart = P("logo_heart", 0, 0, 419, 422, 209.5, 211.0)
blossoms = [
    P("logo_blossom0", 226, 322, 133, 128, 292.5, 386.0, True, False),
    P("logo_blossom1", 306, 221, 135, 129, 373.5, 285.5),
    P("logo_blossom2", 376, 128, 134, 130, 443.0, 193.0),
    P("logo_blossom3", 451, 70, 96, 91, 499.0, 115.5),
    P("logo_blossom4", 329, 4, 137, 129, 397.5, 68.5),
    P("logo_blossom5", 445, 13, 72, 72, 481.0, 49.0, False, True),
]
stickers = [
    P("logo_sticker0", 0, 0, 153, 145, 76.5, 72.5),
    P("logo_sticker1", 0, 0, 150, 146, 75.0, 73.0),
    P("logo_sticker2", 0, 0, 151, 145, 75.5, 72.5),
    P("logo_sticker3", 0, 0, 149, 144, 74.5, 72.0),
]
fills = [(273.0, 165.0), (273.0, 267.0), (362.0, 152.0), (185.0, 152.0), (311.0, 82.0), (236.0, 82.0), (211.0, 362.0),
         (336.0, 362.0), (333.0, 222.0), (214.0, 222.0), (102.0, 266.0), (445.0, 266.0), (315.0, 321.0), (232.0, 321.0),
         (116.0, 127.0), (431.0, 127.0), (44.0, 178.0), (503.0, 178.0), (393.0, 228.0), (154.0, 228.0)]


def clamp01(x): return max(0.0, min(1.0, x))
def ease_in_out(x): return 4 * x ** 3 if x < 0.5 else 1 - ((-2 * x + 2) ** 3) / 2
def ramp(u, start): return ease_in_out(clamp01((u - start) / CHANGE_MS))


def ease_out_back(x):
    c, y = 1.7, x - 1
    return 1 + (c + 1) * y ** 3 + c * y * y


def mul(a, b):
    return [[sum(a[i][k] * b[k][j] for k in range(3)) for j in range(3)] for i in range(3)]


def fmt(v, d):
    s = f"{v:.{d}f}".rstrip("0").rstrip(".")
    return "0" if s in ("-0", "") else s


def T(x, y): return [[1, 0, x], [0, 1, y], [0, 0, 1]]
def S(k): return [[k, 0, 0], [0, k, 0], [0, 0, 1]]


def transform(p, scale, rotation, dx, dy, mirror):
    """Piece-local pixels -> SVG user units, composed like AnimatedLogo's withTransform. Always the same
    list of steps with plain numbers, so the browser blends each number on its own between keyframes
    (a matrix() would be blended through an angle in -180..180 and spin the long way round)."""
    ox = PAD + (2 * AXIS if mirror else 0)
    return (f"translate({fmt(ox, 2)}px,{fmt(PAD, 2)}px) scale({-1 if mirror else 1},1) "
            f"translate({fmt(dx + p.cx, 2)}px,{fmt(dy + p.cy, 2)}px) rotate({fmt(rotation, 2)}deg) "
            f"scale({fmt(scale, 4)}) translate({fmt(p.x - p.cx, 2)}px,{fmt(p.y - p.cy, 2)}px)")


# Every drawn instance: (piece, function of u -> (alpha, scale, rotation, dx, dy), mirror), in draw order.
def left(u, d): return 1 - ramp(u - d, TO_FLOWERS_1) + ramp(u - d, TO_ICON)
def right(u, d): return ramp(u - d, TO_MIRRORED) - ramp(u - d, TO_FLOWERS_2)
def turn(u): return 72 * (ramp(u, TO_FLOWERS_1) + ramp(u, TO_MIRRORED) + ramp(u, TO_FLOWERS_2) + ramp(u, TO_ICON))


inst = [(heart, lambda u: (left(u, 0), 1, 0, 0, 0), False),
        (heart, lambda u: (right(u, 0), 1, 0, 0, 0), True)]
for i, b in enumerate(blossoms):
    if b.mirrored:
        def f(u, i=i, b=b):
            v = 1 - left(u, i * 60)
            return (clamp01(v * 2), ease_out_back(v) if v > 0 else 0, turn(u) if b.whole else 0, 0, 0)
        inst.append((b, f, True))
for i, b in enumerate(blossoms):
    def f(u, i=i, b=b):
        v = 1 - right(u, i * 60) if b.mirrored else 1.0
        return (clamp01(v * 2), ease_out_back(v) if v > 0 else 0, turn(u) if b.whole else 0, 0, 0)
    inst.append((b, f, False))
for i, (fx, fy) in enumerate(fills):
    st = stickers[i % len(stickers)]
    def f(u, i=i, st=st, fx=fx, fy=fy):
        v = 1 - left(u, i * 30) - right(u, i * 30)
        return (clamp01(v * 2), 0.85 * ease_out_back(v) if v > 0 else 0, 37 * i + turn(u), fx - st.cx, fy - st.cy)
    inst.append((st, f, False))

n = int(LOOP_MS / STEP_MS)
used = {}
css, body = [], []


for k, (p, fn, mirror) in enumerate(inst):
    used.setdefault(p.name, None)
    stops = []
    for j in range(n + 1):
        # The last stop is the end of the loop: the same picture as the start, with the blossoms
        # four fifths of a turn on (they have five petals), so no stop spins them back.
        u = j * STEP_MS if j < n else LOOP_MS - 0.001
        a, sc, rot, dx, dy = fn(u)
        sc = max(sc, 0.0001)
        val = (transform(p, sc, rot, dx, dy, mirror), fmt(a, 3))
        stops.append((j * 100.0 / n, val))
    # Drop stops in the middle of runs that don't change.
    kept = [stops[0]]
    for j in range(1, len(stops) - 1):
        if not (stops[j][1] == stops[j - 1][1] == stops[j + 1][1]):
            kept.append(stops[j])
    kept.append(stops[-1])
    first = stops[0][1]
    if all(s[1] == first for s in stops):
        body.append(f'<use href="#{p.name}" style="transform:{first[0]};opacity:{first[1]}"/>')
        continue
    frames = "".join(f"{fmt(pc, 3)}%{{transform:{v[0]};opacity:{v[1]}}}" for pc, v in kept)
    css.append(f"@keyframes k{k}{{{frames}}}.i{k}{{transform:{first[0]};opacity:{first[1]};animation:k{k} 8s linear infinite}}")
    body.append(f'<use href="#{p.name}" class="i{k}"/>')

defs = []
for name in used:
    (w, h), data = white_png(name)
    defs.append(f'<image id="{name}" width="{w}" height="{h}" href="data:image/png;base64,{data}"/>')

VW, VH = MARK_W + 2 * PAD, MARK_H + 2 * PAD
style = ("<style>use{transform-box:view-box;transform-origin:0 0}" + "".join(css) +
         "@media (prefers-reduced-motion:reduce){use{animation:none!important}}</style>")
pieces = "".join(body)
head = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {fmt(VW, 1)} {fmt(VH, 1)}" width="{int(VW)}" height="{int(VH)}" role="img" aria-label="Vindhu">'
os.makedirs(out, exist_ok=True)

# The pieces make a luminance mask over a fill: white for dark pages (the mark as it sits on the app
# icon), the icon's gradient for light pages.
fills_by_file = {
    "logo-dark.svg": ("", "#FFFFFF"),
    "logo-light.svg": ('<linearGradient id="g" x1="0" y1="0" x2="1" y2="1">'
                       '<stop offset="0" stop-color="#382585"/><stop offset="1" stop-color="#E33D7A"/></linearGradient>', "url(#g)"),
}
for fname, (gdef, fill) in fills_by_file.items():
    with open(os.path.join(out, fname), "w", encoding="utf-8", newline="\n") as fh:
        fh.write(f'{head}<title>Vindhu</title><defs>{"".join(defs)}{gdef}'
                 f'<mask id="m" maskUnits="userSpaceOnUse" x="0" y="0" width="{fmt(VW, 1)}" height="{fmt(VH, 1)}">{pieces}</mask></defs>'
                 f'{style}<rect width="100%" height="100%" fill="{fill}" mask="url(#m)"/></svg>\n')

for f in ("logo-dark.svg", "logo-light.svg"):
    print(f, os.path.getsize(os.path.join(out, f)) // 1024, "KB")
