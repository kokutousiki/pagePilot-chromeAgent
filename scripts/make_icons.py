"""Generate PagePilot extension icons from a single vector-like drawing."""

from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

SIZE = 1024
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "icons"


def gradient() -> Image.Image:
    y, x = np.mgrid[0:SIZE, 0:SIZE]
    t = np.clip((x / SIZE) * 0.58 + (y / SIZE) * 0.42, 0, 1)
    start = np.array([52, 92, 255], dtype=np.float32)
    end = np.array([122, 83, 246], dtype=np.float32)
    rgb = start[None, None, :] * (1 - t[..., None]) + end[None, None, :] * t[..., None]
    alpha = np.full((SIZE, SIZE, 1), 255, dtype=np.float32)
    return Image.fromarray(np.concatenate([rgb, alpha], axis=2).astype(np.uint8), "RGBA")


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    base = gradient()

    # Soft radial highlight in the upper-left corner.
    glow = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    glow_draw = ImageDraw.Draw(glow)
    for radius in range(500, 0, -20):
        alpha = int(16 * (1 - radius / 500))
        glow_draw.ellipse(
            (140 - radius, -120 - radius, 140 + radius, -120 + radius),
            fill=(255, 255, 255, max(1, alpha)),
        )

    base = Image.alpha_composite(base, glow)

    # Rounded-square mask.
    mask = Image.new("L", (SIZE, SIZE), 0)
    ImageDraw.Draw(mask).rounded_rectangle((32, 32, SIZE - 32, SIZE - 32), radius=238, fill=255)
    icon = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    icon.paste(base, (0, 0), mask)

    # Inner top highlight.
    shine = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    shine_draw = ImageDraw.Draw(shine)
    shine_draw.rounded_rectangle(
        (60, 58, SIZE - 60, SIZE - 60),
        radius=212,
        outline=(255, 255, 255, 48),
        width=6,
    )
    icon = Image.alpha_composite(icon, shine)

    # Paper plane built from two facets, with a soft drop shadow.
    plane = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    draw = ImageDraw.Draw(plane)
    draw.polygon([(803, 230), (218, 431), (475, 557)], fill=(255, 255, 255, 255))
    draw.polygon([(803, 230), (475, 557), (568, 816)], fill=(244, 247, 255, 245))
    # Fold detail.
    draw.line([(803, 230), (475, 557)], fill=(70, 82, 220, 70), width=9)
    draw.line([(475, 557), (531, 488)], fill=(255, 255, 255, 110), width=6)

    shadow = plane.filter(ImageFilter.GaussianBlur(24))
    shadow_layer = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    shadow_layer.paste((20, 20, 60, 95), (0, 18), shadow)
    icon = Image.alpha_composite(icon, shadow_layer)
    icon = Image.alpha_composite(icon, plane)

    for size in (16, 32, 48, 128):
        resized = icon.resize((size, size), Image.Resampling.LANCZOS)
        resized.save(OUT / f"icon{size}.png", optimize=True)
        print(f"wrote {OUT / f'icon{size}.png'}")


if __name__ == "__main__":
    main()
