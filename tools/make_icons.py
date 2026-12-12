#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""生成办公工具箱桌面图标：蓝青渐变底 + 白色表格文档，小尺寸也能认。

生成的 PNG 留在本地 assets/ 供查看；同时把量化后的 PNG 以 base64 data URI
内嵌进 manifest.webmanifest 和 src/index.html。这样只推送文本文件时，
手机桌面图标也不会因为 PNG 二进制文件没上传而变成黑图标。
"""
import base64
import io
import json
import os
import re
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, "assets")
S = 1024


def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def gradient(size=S):
    top_left = (11, 99, 206)      # 明亮蓝
    bottom_right = (18, 181, 201)  # 青色
    img = Image.new("RGB", (size, size))
    px = img.load()
    for y in range(size):
        for x in range(size):
            px[x, y] = lerp(top_left, bottom_right, (x + y) / (2 * (size - 1)))
    return img.convert("RGBA")


def draw_icon(maskable=False, rounded=True):
    img = gradient()
    d = ImageDraw.Draw(img, "RGBA")

    # 柔和光斑，避免纯色发闷；单独叠加，不能把底图 alpha 画穿。
    glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse((-210, -260, 430, 380), fill=(255, 255, 255, 34))
    gd.ellipse((690, 650, 1220, 1180), fill=(255, 255, 255, 28))
    img.alpha_composite(glow)
    base = img.copy()  # 半透明阴影最后要压回这层底色，避免 maskable/apple 图标带透明边
    d = ImageDraw.Draw(img, "RGBA")

    # maskable 图标把主体收进安全区，普通图标可以大一点。
    scale = 0.80 if maskable else 0.92
    cx = cy = S / 2

    def P(x, y):
        return (cx + (x - cx) * scale, cy + (y - cy) * scale)

    def box(x0, y0, x1, y1):
        a, b = P(x0, y0), P(x1, y1)
        return (a[0], a[1], b[0], b[1])

    def w(v):
        return max(1, round(v * scale))

    # 工具箱提手
    d.rounded_rectangle(box(392, 178, 632, 330), radius=w(76),
                        outline=(255, 255, 255, 255), width=w(48))
    # 白色表格文档主体 + 轻阴影
    d.rounded_rectangle(box(252, 292, 788, 836), radius=w(74),
                        fill=(5, 62, 116, 72))
    d.rounded_rectangle(box(232, 268, 768, 812), radius=w(74),
                        fill=(255, 255, 255, 255))
    # 表头
    d.rounded_rectangle(box(232, 268, 768, 430), radius=w(74),
                        fill=(22, 119, 210, 255))
    d.rectangle(box(232, 356, 768, 430), fill=(22, 119, 210, 255))
    # 表头里的白色小格，缩到桌面尺寸仍像表格
    for x in (300, 438, 576):
        d.rounded_rectangle(box(x, 322, x + 82, 376), radius=w(18),
                            fill=(255, 255, 255, 238))
    # 表格线
    line = (174, 205, 229, 255)
    for y in (532, 638, 744):
        d.line([P(292, y), P(708, y)], fill=line, width=w(18))
    for x in (430, 570):
        d.line([P(x, 462), P(x, 776)], fill=line, width=w(18))
    # 内容块：蓝、青、橙三色，醒目但不花
    blocks = [
        (306, 478, 390, 508, (22, 119, 210, 255)),
        (452, 478, 536, 508, (18, 181, 201, 255)),
        (592, 478, 676, 508, (245, 158, 11, 255)),
        (306, 584, 390, 614, (18, 181, 201, 255)),
        (452, 584, 536, 614, (245, 158, 11, 255)),
        (592, 584, 676, 614, (22, 119, 210, 255)),
        (306, 690, 390, 720, (245, 158, 11, 255)),
        (452, 690, 536, 720, (22, 119, 210, 255)),
        (592, 690, 676, 720, (18, 181, 201, 255)),
    ]
    for x0, y0, x1, y1, color in blocks:
        d.rounded_rectangle(box(x0, y0, x1, y1), radius=w(15), fill=color)

    base.alpha_composite(img)
    img = base
    if rounded:
        mask = Image.new("L", (S, S), 0)
        ImageDraw.Draw(mask).rounded_rectangle((0, 0, S - 1, S - 1), radius=225, fill=255)
        img.putalpha(mask)
    return img


def png_bytes(img, size):
    """缩到目标尺寸并量化到 256 色；图标是渐变+平色，清晰度足够，体积约降到 1/4。"""
    out = img.resize((size, size), Image.LANCZOS)
    out = out.quantize(colors=256, method=Image.Quantize.FASTOCTREE,
                       dither=Image.Dither.FLOYDSTEINBERG)
    buf = io.BytesIO()
    out.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def save(img, name, size):
    data = png_bytes(img, size)
    with open(os.path.join(ASSETS, name), "wb") as f:
        f.write(data)
    print(name, f"{size}x{size}", f"{len(data)} bytes")
    return "data:image/png;base64," + base64.b64encode(data).decode("ascii")


def embed(icon192, icon512, maskable512, apple180, favicon32):
    """把图标内嵌进 manifest 与 src/index.html，发布时不依赖 PNG 文件本身。"""
    manifest_path = os.path.join(ROOT, "manifest.webmanifest")
    manifest = {}
    if os.path.isfile(manifest_path):
        with open(manifest_path, encoding="utf-8") as f:
            manifest = json.load(f)
    manifest.update({
        "name": "办公工具箱",
        "short_name": "办公工具箱",
        "description": "文件在手机本地处理的办公工具集合",
        "lang": "zh-CN",
        "start_url": ".",
        "scope": ".",
        "display": "standalone",
        "background_color": "#EAF6FF",
        "theme_color": "#1677D2",
        "icons": [
            {"src": icon192, "sizes": "192x192", "type": "image/png", "purpose": "any"},
            {"src": icon512, "sizes": "512x512", "type": "image/png", "purpose": "any"},
            {"src": maskable512, "sizes": "512x512", "type": "image/png", "purpose": "maskable"},
        ],
    })
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
        f.write("\n")

    src_path = os.path.join(SRC := os.path.join(ROOT, "src"), "index.html")
    with open(src_path, encoding="utf-8") as f:
        html = f.read()
    html, n1 = re.subn(r'<link rel="icon" type="image/png" sizes="32x32" href="[^"]*">',
                       f'<link rel="icon" type="image/png" sizes="32x32" href="{favicon32}">', html)
    html, n2 = re.subn(r'<link rel="apple-touch-icon" sizes="180x180" href="[^"]*">',
                       f'<link rel="apple-touch-icon" sizes="180x180" href="{apple180}">', html)
    if n1 != 1 or n2 != 1:
        raise SystemExit("src/index.html 里找不到 favicon/apple-touch-icon 链接，内嵌失败")
    with open(src_path, "w", encoding="utf-8") as f:
        f.write(html)
    print("embedded -> manifest.webmanifest, src/index.html")


def main():
    os.makedirs(ASSETS, exist_ok=True)
    normal = draw_icon(maskable=False, rounded=True)
    square = draw_icon(maskable=False, rounded=False)  # iOS 会自己切圆角
    maskable = draw_icon(maskable=True, rounded=False)
    icon192 = save(normal, "icon-192.png", 192)
    icon512 = save(normal, "icon-512.png", 512)
    maskable512 = save(maskable, "icon-maskable-512.png", 512)
    apple180 = save(square, "apple-touch-icon.png", 180)
    favicon32 = save(normal, "favicon-32.png", 32)
    save(normal, "favicon-16.png", 16)
    embed(icon192, icon512, maskable512, apple180, favicon32)


if __name__ == "__main__":
    main()
