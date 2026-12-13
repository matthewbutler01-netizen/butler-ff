"""Draw the app icons (Fourth & Flex, '4&F') from the site's own font.

The 'play call' design: a green field, 4&F in white over a gold chalkboard route (an O and an arrow) with an X defender.
Writes public/icons/: icon-192/512 (rounded), icon-maskable-512 (full bleed, mark inside the safe zone),
apple-touch-icon (180, full bleed; iOS rounds it), badge-96 (white silhouette for Android's status bar).
Run: python3 scripts/make_icons.py   (needs Pillow and fonttools with brotli)
"""
from io import BytesIO
from pathlib import Path
from fontTools.ttLib import TTFont
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "icons"
GREEN, GOLD, WHITE = (29, 90, 57, 255), (230, 182, 12, 255), (255, 255, 255, 255)
MARK = "4&F"

def font(px):
    tt = TTFont(ROOT / "public" / "fonts" / "big-shoulders-display-latin-800-normal.woff2")
    tt.flavor = None
    buf = BytesIO(); tt.save(buf); buf.seek(0)
    return ImageFont.truetype(buf, px)

def bez(p0, p1, p2, p3, n=48):
    return [tuple((1-t)**3*a + 3*(1-t)**2*t*b + 3*(1-t)*t**2*c + t**3*d for a, b, c, d in zip(p0, p1, p2, p3)) for t in (i / n for i in range(n + 1))]

def stroke(d, pts, w, fill):
    d.line(pts, fill=fill, width=int(w), joint="curve")
    for x, y in (pts[0], pts[-1]):                  # round caps
        d.ellipse([x - w / 2, y - w / 2, x + w / 2, y + w / 2], fill=fill)

def draw(size, rounded=False, scale=1.0, mono=False):
    """The 'play call' mark: 4&F over a chalkboard route (an O running a gold arrow, an X defender).
    Artwork is laid out on a 512-unit grid, then scaled into the icon."""
    S = 4 * size                                    # draw large, then shrink: smooth edges
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d, dl = ImageDraw.Draw(im), ImageDraw.Draw(layer)
    if not mono:
        if rounded: d.rounded_rectangle([0, 0, S - 1, S - 1], radius=int(S * 0.22), fill=GREEN)
        else: d.rectangle([0, 0, S, S], fill=GREEN)
    k = S * scale / 512
    P = lambda x, y: (S / 2 + (x - 256) * k, S / 2 + (y - 256) * k)
    route = GOLD if not mono else WHITE
    # the mark
    f = font(int(210 * k))
    l, t, r, b = d.textbbox((0, 0), MARK, font=f)
    cx, cy = P(256, 222 if not mono else 214)
    d.text((cx - (r - l) / 2 - l, cy - (b - t) / 2 - t), MARK, font=f, fill=WHITE)
    # the route: O, curve, arrowhead
    w = (13 if not mono else 22) * k
    ox, oy = P(118, 384); rr = 21 * k
    d.ellipse([ox - rr, oy - rr, ox + rr, oy + rr], outline=route, width=int(w))
    stroke(d, bez(P(141, 374), P(230, 322), P(330, 414), P(394, 350)), w, route)
    stroke(d, [P(366, 342), P(398, 347), P(392, 378)], w, route)
    if not mono:                                     # the X, half-strength white
        for a, b2 in ((P(98, 106), P(134, 142)), (P(134, 106), P(98, 142))):
            stroke(dl, [a, b2], 11 * k, (255, 255, 255, 255))
        layer.putalpha(layer.getchannel("A").point(lambda v: v * 0.5))
        im = Image.alpha_composite(im, layer)
    return im.resize((size, size), Image.LANCZOS)

if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    draw(512, rounded=True).save(OUT / "icon-512.png")
    draw(192, rounded=True).save(OUT / "icon-192.png")
    draw(512, scale=0.78).save(OUT / "icon-maskable-512.png")      # Android crops maskable icons to a circle or squircle
    draw(180).save(OUT / "apple-touch-icon.png")
    draw(96, mono=True).save(OUT / "badge-96.png")
    print("icons written to", OUT)
