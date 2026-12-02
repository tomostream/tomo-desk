#!/usr/bin/env python3
"""Draws the installer art, DMG background and app icon source from the Tomo sprites.
Needs: pillow, fonttools, brotli.   Run from desktop/:  python3 scripts/make-brand-art.py
Palette and fonts follow tomo-ai.fun: warm dark, mustard accent, Instrument Serif and Geist."""
import io, os
from PIL import Image, ImageDraw, ImageFont
from fontTools.ttLib import TTFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUB = os.path.join(ROOT, "public")
OUT = os.path.join(ROOT, "src-tauri", "installer")
os.makedirs(OUT, exist_ok=True)

BG = (16, 14, 12)
CARD = (26, 23, 20)
TX = (244, 238, 227)
TX2 = (196, 187, 172)
ACC = (224, 168, 46)
LINE = (52, 46, 38)

def font(name, size):
    b = io.BytesIO()
    f = TTFont(os.path.join(PUB, "fonts", name + ".woff2")); f.flavor = None; f.save(b); b.seek(0)
    return ImageFont.truetype(b, size)

def frame(sheet, col, row=0):
    im = Image.open(os.path.join(PUB, "sprites", sheet)).convert("RGBA")
    return im.crop((col * 384, row * 416, (col + 1) * 384, (row + 1) * 416))

def fit(im, h):
    return im.resize((round(im.width * h / im.height), h), Image.LANCZOS)

def paste(base, im, x, y):
    base.alpha_composite(im, (x, y))

def shadow(base, cx, y, w):
    """Soft contact shadow so Tomo stands on the ground."""
    s = Image.new("RGBA", base.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(s)
    d.ellipse((cx - w // 2, y - w // 12, cx + w // 2, y + w // 12), fill=(0, 0, 0, 90))
    base.alpha_composite(s)

def trim(im):
    return im.crop(im.getbbox())

def wordmark(d, x, y, size, anchor="la"):
    f1, f2 = font("instrument-serif", size), font("instrument-serif-italic", size)
    d.text((x, y), "Tomo", font=f1, fill=TX, anchor=anchor)
    w = d.textlength("Tomo ", font=f1)
    d.text((x + w, y), "Desk", font=f2, fill=ACC, anchor=anchor)

def save_bmp(im, name):
    im.convert("RGB").save(os.path.join(OUT, name), "BMP")

idle, cheer, point, wave = trim(frame("tomo-sprites.webp", 0)), trim(frame("cheer.webp", 4)), trim(frame("point.webp", 3)), trim(frame("tomo-sprites.webp", 1, 3))

def side_panel(w, h):
    """Left art panel: wordmark on top, Tomo waving on the ground, mustard bar."""
    im = Image.new("RGBA", (w, h), BG + (255,))
    d = ImageDraw.Draw(im)
    d.rectangle((0, 0, 5, h), fill=ACC)
    wordmark(d, 20, 22, 30)
    d.text((20, 62), "Your market companion", font=font("geist", 11), fill=TX2)
    t = fit(wave, int(h * 0.50))
    ground = h - 34
    shadow(im, w // 2 + 4, ground, t.width)
    paste(im, t, (w - t.width) // 2 + 4, ground - t.height + 6)
    d.line((20, ground + 8, w - 20, ground + 8), fill=LINE, width=1)
    d.text((20, h - 22), "tomo-ai.fun", font=font("geist-mono", 10), fill=TX2)
    return im

# NSIS: sidebar 164x314, header 150x57
save_bmp(side_panel(164, 314), "nsis-sidebar.bmp")
hd = Image.new("RGBA", (150, 57), BG + (255,))
d = ImageDraw.Draw(hd)
d.rectangle((0, 53, 150, 57), fill=ACC)
wordmark(d, 12, 12, 24)
t = fit(idle, 47)
paste(hd, t, 150 - t.width - 8, 4)
save_bmp(hd, "nsis-header.bmp")

# WiX: banner 493x58, dialog 493x312 (art on the left 164px, white elsewhere)
bn = Image.new("RGBA", (493, 58), BG + (255,))
d = ImageDraw.Draw(bn)
d.rectangle((0, 54, 493, 58), fill=ACC)
wordmark(d, 20, 12, 28)
t = fit(idle, 50)
paste(bn, t, 493 - t.width - 16, 3)
save_bmp(bn, "wix-banner.bmp")
dl = Image.new("RGBA", (493, 312), (255, 255, 255, 255))
dl.alpha_composite(side_panel(164, 312), (0, 0))
save_bmp(dl, "wix-dialog.bmp")

# DMG background, drawn at 2x and saved at 1x and 2x
def dmg(scale):
    W, H = 660 * scale, 400 * scale
    im = Image.new("RGBA", (W, H), BG + (255,))
    d = ImageDraw.Draw(im)
    d.rectangle((0, 0, W, 6 * scale), fill=ACC)
    wordmark(d, W // 2 - 0, 34 * scale, 38 * scale, anchor="ma")
    d.text((W // 2, 86 * scale), "Drag Tomo Desk into Applications to install", font=font("geist", 15 * scale), fill=TX2, anchor="ma")
    # drop zones behind the two icons (icons sit at 180,225 and 480,225)
    for cx in (180, 480):
        r = 62 * scale
        d.rounded_rectangle((cx * scale - r, 225 * scale - r, cx * scale + r, 225 * scale + r), radius=26 * scale, fill=CARD, outline=LINE, width=scale)
    # arrow
    ax0, ax1, ay = 262 * scale, 398 * scale, 225 * scale
    d.line((ax0, ay, ax1 - 8 * scale, ay), fill=ACC, width=4 * scale)
    d.polygon([(ax1, ay), (ax1 - 18 * scale, ay - 11 * scale), (ax1 - 18 * scale, ay + 11 * scale)], fill=ACC)
    t = fit(cheer, 150 * scale)
    shadow(im, W - 70 * scale, 384 * scale, t.width)
    paste(im, t, W - 70 * scale - t.width // 2, 384 * scale - t.height)
    d.text((24 * scale, 376 * scale), "Alerts only. You approve every trade in your own wallet.", font=font("geist-mono", 10 * scale), fill=TX2)
    return im
dmg(1).convert("RGB").save(os.path.join(OUT, "dmg-background.png"))
dmg(2).convert("RGB").save(os.path.join(OUT, "dmg-background@2x.png"))

# App icon source: warm dark rounded square with Tomo, no effects
S = 1024
ic = Image.new("RGBA", (S, S), (0, 0, 0, 0))
mask = Image.new("L", (S, S), 0)
ImageDraw.Draw(mask).rounded_rectangle((0, 0, S - 1, S - 1), radius=230, fill=255)
card = Image.new("RGBA", (S, S), BG + (255,))
d = ImageDraw.Draw(card)
d.rectangle((0, 0, S, 14), fill=ACC)
full = trim(frame("tomo-sprites.webp", 0))
bust = full.crop((0, 0, full.width, int(full.height * 0.66)))
t = bust.resize((860, round(bust.height * 860 / bust.width)), Image.LANCZOS)
paste(card, t, (S - t.width) // 2, S - t.height)
ic.paste(card, (0, 0), mask)
ic.save(os.path.join(ROOT, "app-icon.png"))
print("brand art written to", OUT)
