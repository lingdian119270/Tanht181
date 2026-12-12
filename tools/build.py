#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把 src/ 下的开发版（外部 css/js）打包成根目录的单文件 index.html。

用法：
    python3 tools/build.py

产物 index.html 不依赖同目录的 style.css / app.js，
可以直接双击打开、拖到手机里离线用，或上传到任意静态托管。
"""
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'src')
OUT = os.path.join(ROOT, 'index.html')

LINK_RE = re.compile(r'<link rel="stylesheet" href="style\.css">')
SCRIPT_RE = re.compile(r'<script src="app\.js"></script>')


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

    with open(OUT, 'w', encoding='utf-8') as f:
        f.write(html)
    print('built -> %s  (%d KB)' % (os.path.relpath(OUT, ROOT), len(html.encode('utf-8')) // 1024))


if __name__ == '__main__':
    main()