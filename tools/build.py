#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把 src/ 下的开发版（外部 css/js）打包成根目录的单文件 index.html。

用法：
    python3 tools/build.py

产物 index.html 不依赖同目录的 style.css / app.js，可以直接双击打开或上传静态托管。
桌面图标 PNG 以 base64 data URI 内嵌在 manifest.webmanifest 与页面 head 里，
只推送文本文件也不会丢图标；assets/icon.svg 与 manifest 仍是相对路径，
GitHub Pages 子路径下也能正确加载。本地 PNG 可由 tools/make_icons.py 重新生成，
构建不依赖 PNG 文件存在。
"""
import base64
import binascii
import json
import os
import re
import struct
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'src')
OUT = os.path.join(ROOT, 'index.html')

LINK_RE = re.compile(r'<link rel="stylesheet" href="style\.css">')
SCRIPT_RE = re.compile(r'<script src="app\.js"></script>')

DATA_PNG_RE = re.compile(r'^data:image/png;base64,([A-Za-z0-9+/=]+)$')


def png_size_from_data_uri(uri, label):
    m = DATA_PNG_RE.match(uri or '')
    if not m:
        sys.exit(label + ' 不是 data:image/png;base64 内嵌图标；运行 python3 tools/make_icons.py 重新内嵌')
    try:
        data = base64.b64decode(m.group(1), validate=True)
    except (binascii.Error, ValueError):
        sys.exit(label + ' 的 base64 无法解码；运行 python3 tools/make_icons.py 重新内嵌')
    if len(data) < 24 or data[:8] != b'\x89PNG\r\n\x1a\n' or data[12:16] != b'IHDR':
        sys.exit(label + ' 内嵌内容不是有效 PNG')
    return struct.unpack('>II', data[16:24])


def check_icons(html):
    """只校验文本资源：SVG、manifest 与内嵌 data URI；不要求本地 PNG 文件存在。"""
    for name in ('manifest.webmanifest', 'assets/icon.svg'):
        if not os.path.isfile(os.path.join(ROOT, name)):
            sys.exit('缺少文本图标资源：' + name)
    if 'href="assets/icon.svg"' not in html:
        sys.exit('index.html 里找不到 SVG favicon：assets/icon.svg')
    if 'href="manifest.webmanifest"' not in html:
        sys.exit('index.html 里找不到 manifest 链接')
    if re.search(r'(?:href|src)="[^"]*assets/[^"]*\.png"', html):
        sys.exit('index.html 仍引用 assets/*.png 文件，文本推送后会 404；改用 data URI 内嵌')

    for label, pattern, size in (
        ('favicon-32', r'<link rel="icon" type="image/png" sizes="32x32" href="([^"]+)">', (32, 32)),
        ('apple-touch-icon', r'<link rel="apple-touch-icon" sizes="180x180" href="([^"]+)">', (180, 180)),
    ):
        m = re.search(pattern, html)
        if not m:
            sys.exit('index.html 里找不到 ' + label + ' 链接')
        actual = png_size_from_data_uri(m.group(1), label)
        if actual != size:
            sys.exit('%s 内嵌 PNG 尺寸是 %sx%s，应为 %sx%s' % (label, actual[0], actual[1], size[0], size[1]))

    try:
        with open(os.path.join(ROOT, 'manifest.webmanifest'), encoding='utf-8') as f:
            manifest = json.load(f)
    except (OSError, ValueError) as e:
        sys.exit('manifest.webmanifest 不是有效 JSON：' + str(e))
    expected = {(192, 192, 'any'), (512, 512, 'any'), (512, 512, 'maskable')}
    seen = set()
    for icon in manifest.get('icons', []):
        sizes = icon.get('sizes', '')
        purpose = icon.get('purpose', 'any')
        if icon.get('type') != 'image/png':
            sys.exit('manifest 图标 type 不是 image/png：' + repr(icon.get('type')))
        actual = png_size_from_data_uri(icon.get('src', ''), 'manifest 图标 ' + sizes + '/' + purpose)
        if sizes != '%dx%d' % actual:
            sys.exit('manifest 图标 sizes=%s 与内嵌 PNG 实际尺寸 %dx%d 不一致' % (sizes, actual[0], actual[1]))
        seen.add((actual[0], actual[1], purpose))
    if seen != expected:
        sys.exit('manifest 图标应为 192 any、512 any、512 maskable，实际为：' + repr(sorted(seen)))


def read(name):
    with open(os.path.join(SRC, name), encoding='utf-8') as f:
        return f.read()


def main():
    html = read('index.html')
    css = read('style.css')
    js = read('app.js')

    if '</script>' in js:
        sys.exit('app.js 里出现了 </script>，会截断内联脚本，先转义再构建')
    if '</style>' in css:
        sys.exit('style.css 里出现了 </style>，会截断内联样式，先转义再构建')

    if not LINK_RE.search(html):
        sys.exit('src/index.html 里找不到 <link rel="stylesheet" href="style.css">')
    if not SCRIPT_RE.search(html):
        sys.exit('src/index.html 里找不到 <script src="app.js"></script>')

    html = LINK_RE.sub(lambda m: '<style>\n' + css.rstrip('\n') + '\n</style>', html, count=1)
    html = SCRIPT_RE.sub(lambda m: '<script>\n' + js.rstrip('\n') + '\n</script>', html, count=1)

    # src/index.html 从 src/ 引用上一级资源；根目录产物改成同级相对路径，
    # 这样部署在 /Tanht181/ 子路径时不会误指向域名根目录。
    html = html.replace('../assets/', 'assets/').replace('../manifest.webmanifest', 'manifest.webmanifest')
    check_icons(html)

    with open(OUT, 'w', encoding='utf-8') as f:
        f.write(html)
    print('built -> %s  (%d KB)' % (os.path.relpath(OUT, ROOT), len(html.encode('utf-8')) // 1024))


if __name__ == '__main__':
    main()