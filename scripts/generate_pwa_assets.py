#!/usr/bin/env python3
"""Generate crisp anti-aliased PWA app icons (180, 192, 512) and manifest/SW."""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path("/home/antigravity/tawjih-app")
TARGETS = [ROOT / "public", ROOT / "docs"]


def render_icon(size: int) -> Image.Image:
    # Draw at 4x resolution for super-crisp anti-aliasing
    s = size * 4
    img = Image.new("RGBA", (s, s), (15, 118, 110, 255))
    draw = ImageDraw.Draw(img)

    # Subtle radial-like top-to-bottom teal gradient
    for y in range(s):
        t = y / s
        r = int(17 * (1 - t) + 11 * t)
        g = int(134 * (1 - t) + 92 * t)
        b = int(124 * (1 - t) + 88 * t)
        draw.line([(0, y), (s, y)], fill=(r, g, b, 255))

    # Subtle decorative inner ring
    pad = int(s * 0.09)
    draw.rounded_rectangle(
        [pad, pad, s - pad, s - pad],
        radius=int(s * 0.18),
        outline=(255, 255, 255, 45),
        width=max(2, int(s * 0.012)),
    )

    cx, cy = s // 2, int(s * 0.45)

    # Graduation cap top diamond (white)
    cap_w = int(s * 0.34)
    cap_h = int(s * 0.16)
    diamond = [
        (cx, cy - cap_h),
        (cx + cap_w, cy),
        (cx, cy + cap_h),
        (cx - cap_w, cy),
    ]
    draw.polygon(diamond, fill=(255, 255, 255, 255))

    # Cap base cylinder (white slightly soft)
    base_w = int(s * 0.19)
    base_top = cy + int(cap_h * 0.45)
    base_bot = cy + int(s * 0.21)
    draw.rectangle(
        [cx - base_w, base_top, cx + base_w, base_bot],
        fill=(241, 245, 249, 255),
    )
    draw.ellipse(
        [cx - base_w, base_bot - int(s * 0.065), cx + base_w, base_bot + int(s * 0.065)],
        fill=(241, 245, 249, 255),
    )
    # Re-draw top diamond cleanly on top
    draw.polygon(diamond, fill=(255, 255, 255, 255))

    # Gold tassel on right side of cap
    tx = cx + int(cap_w * 0.78)
    ty_start = cy + int(cap_h * 0.18)
    ty_end = cy + int(s * 0.22)
    draw.line([(tx, ty_start), (tx, ty_end)], fill=(251, 191, 36, 255), width=max(4, int(s * 0.022)))
    r_dot = int(s * 0.032)
    draw.ellipse([tx - r_dot, ty_end - r_dot, tx + r_dot, ty_end + r_dot], fill=(251, 191, 36, 255))

    # Subtle bottom emerald accent bar ("2026" visual balance)
    bar_w = int(s * 0.28)
    bar_y = int(s * 0.78)
    bar_h = int(s * 0.042)
    draw.rounded_rectangle(
        [cx - bar_w, bar_y, cx + bar_w, bar_y + bar_h],
        radius=bar_h // 2,
        fill=(52, 211, 153, 220),
    )

    return img.resize((size, size), Image.Resampling.LANCZOS)


def main():
    for d in TARGETS:
        d.mkdir(parents=True, exist_ok=True)
        render_icon(180).save(d / "apple-touch-icon.png", "PNG", optimize=True)
        render_icon(192).save(d / "icon-192.png", "PNG", optimize=True)
        render_icon(512).save(d / "icon-512.png", "PNG", optimize=True)
    print("Generated crisp PNG PWA icons in public/ and docs/.")


if __name__ == "__main__":
    main()
