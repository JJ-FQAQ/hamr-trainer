#!/usr/bin/env python3
"""
Generate the PWA icon set for HAMR Trainer.

Run:  python3 scripts/generate-icons.py

Outputs into public/:
  icon-192.png            192x192   manifest, purpose "any"
  icon-512.png            512x512   manifest, purpose "any" + install splash
  icon-512-maskable.png   512x512   manifest, purpose "maskable"
  apple-touch-icon.png    180x180   iOS Home Screen (WebKit prefers this over
                                    the manifest icons, so it must exist)

Design constraints, not taste:
  - No gradients and no thin strokes. A Home Screen icon is rendered at ~60 px
    on a phone; anything subtle turns to mush.
  - Full-bleed background, no transparency and no pre-rounded corners: iOS
    applies its own mask, and a transparent icon renders black-on-black.
  - The maskable variant keeps all content inside the inner ~62%, because
    Android crops a maskable icon to an arbitrary shape and only the middle
    40% radius is guaranteed to survive.
"""

from __future__ import annotations

import os
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
PUBLIC = os.path.join(os.path.dirname(HERE), "public")

BG = (11, 16, 23, 255)        # #0B1017 — matches theme_color / background_color
TEXT = (255, 255, 255, 255)   # white wordmark
ACCENT = (255, 176, 32, 255)  # #FFB020 — the "line" you sprint between

FONT_CANDIDATES = [
    "/System/Library/Fonts/Supplemental/Impact.ttf",
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/System/Library/Fonts/HelveticaNeue.ttc",
    "/System/Library/Fonts/Helvetica.ttc",
]

# Supersample, then downscale: gives clean edges without any AA guesswork.
SS = 4


def load_font(px: int) -> ImageFont.FreeTypeFont:
    for path in FONT_CANDIDATES:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, px)
            except OSError:
                continue
    raise SystemExit("No usable system font found for the icon wordmark")


def fit_font(draw: ImageDraw.ImageDraw, text: str, target_w: int) -> ImageFont.FreeTypeFont:
    """Binary-search the point size whose rendered width matches target_w."""
    lo, hi = 8, target_w * 3
    best = load_font(lo)
    while lo <= hi:
        mid = (lo + hi) // 2
        font = load_font(mid)
        width = draw.textbbox((0, 0), text, font=font)[2] - draw.textbbox((0, 0), text, font=font)[0]
        if width <= target_w:
            best = font
            lo = mid + 1
        else:
            hi = mid - 1
    return best


def render(size: int, content_scale: float) -> Image.Image:
    """content_scale 1.0 = full bleed layout; 0.62 = maskable safe zone."""
    s = size * SS
    img = Image.new("RGBA", (s, s), BG)
    draw = ImageDraw.Draw(img)

    box = s * content_scale
    left = (s - box) / 2
    top = (s - box) / 2

    # Wordmark, occupying the upper portion of the content box.
    text = "HAMR"
    font = fit_font(draw, text, int(box * 0.86))
    bbox = draw.textbbox((0, 0), text, font=font)
    tw = bbox[2] - bbox[0]
    th = bbox[3] - bbox[1]
    tx = left + (box - tw) / 2 - bbox[0]
    ty = top + box * 0.28 - th / 2 - bbox[1]
    draw.text((tx, ty), text, font=font, fill=TEXT)

    # The accent rule under the wordmark: the 20 m line, with the two turn
    # points marked. Rectangles only — nothing here can blur at small sizes.
    bar_h = box * 0.10
    bar_w = box * 0.86
    bar_x = left + (box - bar_w) / 2
    bar_y = top + box * 0.72
    draw.rounded_rectangle(
        [bar_x, bar_y, bar_x + bar_w, bar_y + bar_h],
        radius=bar_h / 2,
        fill=ACCENT,
    )

    # Two upright posts at the ends of the rule = the lines you shuttle between.
    post_w = box * 0.10
    post_h = box * 0.24
    post_top = bar_y + bar_h - post_h
    for px in (bar_x, bar_x + bar_w - post_w):
        draw.rounded_rectangle(
            [px, post_top, px + post_w, bar_y + bar_h],
            radius=post_w / 2.2,
            fill=ACCENT,
        )

    return img.resize((size, size), Image.LANCZOS).convert("RGB")


def write(name: str, size: int, content_scale: float) -> None:
    path = os.path.join(PUBLIC, name)
    render(size, content_scale).save(path, "PNG", optimize=True)
    print(f"{name:24s} {size}x{size}  {os.path.getsize(path):>7,} bytes")


def main() -> None:
    os.makedirs(PUBLIC, exist_ok=True)
    write("icon-192.png", 192, 0.84)
    write("icon-512.png", 512, 0.84)
    write("icon-512-maskable.png", 512, 0.62)
    write("apple-touch-icon.png", 180, 0.84)


if __name__ == "__main__":
    main()
