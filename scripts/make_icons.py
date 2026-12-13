"""Draw the app icons (Fourth & Flex, '4&F') from the site's own font.

Same design as before: a green field with yard-line hash marks, the mark in white, a gold underline.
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

def draw(size, rounded=False, scale=1.0, mono=False):
    S = 4 * size                                    # draw large, then shrink: smooth edges
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    if not mono:
        if rounded: d.rounded_rectangle([0, 0, S - 1, S - 1], radius=int(S * 0.19), fill=GREEN)
        else: d.rectangle([0, 0, S, S], fill=GREEN)
    c, k = S / 2, S * scale                          # centre, and the size of the artwork
    ink = WHITE
    if not mono:                                     # yard-line hash marks above and below
        for row in (-0.29, 0.29):
            for i in range(5):
                x = c + (i - 2) * k * 0.135
                d.rectangle([x - k * 0.006, c + row * k - k * 0.035, x + k * 0.006, c + row * k + k * 0.035], fill=ink)
    f = font(int(k * (0.40 if not mono else 0.52)))
    l, t, r, b = d.textbbox((0, 0), MARK, font=f)
    w, h = r - l, b - t
    y = c - h / 2 - t - (k * 0.035 if not mono else k * 0.06)
    d.text((c - w / 2 - l, y), MARK, font=f, fill=ink)
    bar_y = y + t + h + k * (0.045 if not mono else 0.05)
    d.rectangle([c - w / 2, bar_y, c + w / 2, bar_y + k * (0.045 if not mono else 0.07)], fill=GOLD if not mono else ink)
    return im.resize((size, size), Image.LANCZOS)

if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    draw(512, rounded=True).save(OUT / "icon-512.png")
    draw(192, rounded=True).save(OUT / "icon-192.png")
    draw(512, scale=0.78).save(OUT / "icon-maskable-512.png")      # Android crops maskable icons to a circle or squircle
    draw(180).save(OUT / "apple-touch-icon.png")
    draw(96, mono=True).save(OUT / "badge-96.png")
    print("icons written to", OUT)
