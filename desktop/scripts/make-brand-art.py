#!/usr/bin/env python3
"""Draws the installer art, DMG background and app icon source from the Tomo sprites.
Needs: pillow, fonttools, brotli.   Run from desktop/:  python3 scripts/make-brand-art.py
Palette and fonts follow tomo-ai.fun: warm dark #100e0c, mustard accent, Heros, DINish Cn and Plex Mono, square corners."""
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

def spaced(d, x, y, text, f, fill, track, anchor="l"):
    """Letter-spaced text, like the uppercase labels on tomo-ai.fun. Returns the end x."""
    total = sum(d.textlength(c, font=f) + track for c in text) - track
    if anchor == "m":
        x -= total / 2
    for c in text:
        d.text((x, y), c, font=f, fill=fill, anchor="ls")
        x += d.textlength(c, font=f) + track
    return x

def wordmark(d, x, y, size, anchor="la"):
    """3px mustard bar, TOMO in Heros bold with wide tracking, DESK in the accent. y is the cap top."""
    f = font("heros-700", size)
    base = y + size
    track = size * 0.2
    if anchor == "ma":
        total = sum(d.textlength(c, font=f) + track for c in "TOMO DESK") - track
        x = x - total / 2
    else:
        d.rectangle((x, y + 1, x + max(3, size // 9), y + size), fill=ACC)
        x += max(3, size // 9) + size * 0.55
    x = spaced(d, x, base, "TOMO ", f, TX, track)
    spaced(d, x, base, "DESK", f, ACC, track)

def save_bmp(im, name):
    im.convert("RGB").save(os.path.join(OUT, name), "BMP")

idle, cheer, point, wave = trim(frame("tomo-sprites.webp", 0)), trim(frame("cheer.webp", 4)), trim(frame("point.webp", 3)), trim(frame("tomo-sprites.webp", 1, 3))

def side_panel(w, h):
    """Left art panel: wordmark on top, Tomo waving on the ground, mustard bar."""
    im = Image.new("RGBA", (w, h), BG + (255,))
    d = ImageDraw.Draw(im)
    d.rectangle((0, 0, 4, h), fill=ACC)
    f = font("heros-700", 26)
    d.rectangle((20, 24, 23, 24 + 62), fill=ACC)
    spaced(d, 32, 24 + 26, "TOMO", f, TX, 5)
    spaced(d, 32, 24 + 62, "DESK", f, ACC, 5)
    spaced(d, 20, 112, "YOUR MARKET COMPANION", font("ibm-plex-mono-500", 8), TX2, 1.0)
    t = fit(wave, int(h * 0.50))
    ground = h - 34
    shadow(im, w // 2 + 4, ground, t.width)
    paste(im, t, (w - t.width) // 2 + 4, ground - t.height + 6)
    d.line((20, ground + 8, w - 20, ground + 8), fill=LINE, width=1)
    spaced(d, 20, h - 14, "TOMO-AI.FUN", font("ibm-plex-mono-400", 9), TX2, 1.4)
    return im

# NSIS: sidebar 164x314, header 150x57
save_bmp(side_panel(164, 314), "nsis-sidebar.bmp")
hd = Image.new("RGBA", (150, 57), BG + (255,))
d = ImageDraw.Draw(hd)
d.rectangle((0, 53, 150, 57), fill=ACC)
wordmark(d, 10, 18, 13)
t = fit(idle, 47)
paste(hd, t, 150 - t.width - 8, 4)
save_bmp(hd, "nsis-header.bmp")

# WiX: banner 493x58, dialog 493x312 (art on the left 164px, white elsewhere)
bn = Image.new("RGBA", (493, 58), BG + (255,))
d = ImageDraw.Draw(bn)
d.rectangle((0, 54, 493, 58), fill=ACC)
wordmark(d, 20, 16, 22)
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
    wordmark(d, W // 2, 30 * scale, 34 * scale, anchor="ma")
    spaced(d, W // 2, 100 * scale, "DRAG TOMO DESK INTO APPLICATIONS TO INSTALL", font("ibm-plex-mono-500", 11 * scale), TX2, 1.5 * scale, anchor="m")
    # drop zones behind the two icons (icons sit at 180,225 and 480,225)
    for cx in (180, 480):
        r = 62 * scale
        d.rectangle((cx * scale - r, 225 * scale - r, cx * scale + r, 225 * scale + r), fill=CARD, outline=LINE, width=scale)
        d.rectangle((cx * scale - r, 225 * scale - r, cx * scale - r + 36 * scale, 225 * scale - r + 3 * scale), fill=ACC)
    # arrow
    ax0, ax1, ay = 262 * scale, 398 * scale, 225 * scale
    d.line((ax0, ay, ax1 - 8 * scale, ay), fill=ACC, width=4 * scale)
    d.polygon([(ax1, ay), (ax1 - 18 * scale, ay - 11 * scale), (ax1 - 18 * scale, ay + 11 * scale)], fill=ACC)
    t = fit(cheer, 150 * scale)
    shadow(im, W - 70 * scale, 384 * scale, t.width)
    paste(im, t, W - 70 * scale - t.width // 2, 384 * scale - t.height)
    spaced(d, 24 * scale, 380 * scale, "ALERTS ONLY. YOU APPROVE EVERY TRADE IN YOUR OWN WALLET.", font("ibm-plex-mono-400", 9 * scale), TX2, 1.2 * scale)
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
