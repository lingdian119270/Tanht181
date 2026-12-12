# 办公工具箱

手机端单页办公工具集合。打开就能用，**所有文件都在手机本地处理，不上传服务器**，不需要注册登录。

![预览](assets/preview.png)

## 功能

| 工具 | 能做什么 | 用到的库 |
| --- | --- | --- |
| 文字转 Word | 粘贴文字，套公文体例，导出真正的 `.docx`；11 种文种（公文/通知/请示/报告/纪要/讲话/制度/函/总结/通用/极简），行首加 `@右` `@顶` `@中` `@空` 控制落款、顶格、居中、空行 | 自研（内置 ZIP + OOXML 写入） |
| PDF 工具 | 合并、按页拆分、转图片、图片转 PDF、文件转 PDF（走系统打印面板）、提取文字 | pdf-lib、pdf.js、mammoth |
| 音频转 MP3 | m4a / wav / amr 等统一转 mp3，可调码率、声道 | lamejs |
| 图片压缩 | 批量压缩，指定最长边与质量，多张打包成 zip | 自研（Canvas + 手写 ZIP） |
| 证件照 | 5 种规格、白/蓝/红/灰/原背景，AI 识别人像换底，出单张 + 6 寸相纸排版（可直接打印裁切） | MediaPipe Selfie Segmentation |
| 去水印 | 手指涂抹要抹掉的区域，用周围颜色补齐，适合文字水印、日期戳、纯色背景上的杂物 | 自研（分层 BFS 补洞 + 柔化） |

文字工具里还带：整理空行、标点转中文、金额大写、一键复制。

## 目录结构

```
office-toolkit/
├── index.html          # 构建产物：单文件，可直接双击打开 / 上传静态托管
├── src/
│   ├── index.html      # 开发版：外链 css/js，便于阅读和修改
│   ├── style.css       # 全部样式
│   └── app.js          # 全部逻辑（DOCX 生成、PDF、音频、图像处理等）
├── tools/
│   └── build.py        # 把 src/ 内联成根目录 index.html
├── assets/
│   └── preview.png     # 页面预览图
└── README.md
```

改代码请改 `src/`，然后执行构建，根目录的 `index.html` 会重新生成（单文件版用于发布和离线使用）。

## 构建

只依赖 Python 3，不需要 node。

```bash
python3 tools/build.py
```

## 部署

**GitHub Pages（本仓库附带）**
1. 仓库 → Settings → Pages
2. Source 选 `Deploy from a branch`，Branch 选 `main` + `/ (root)`
3. 等一两分钟，访问 `https://<用户名>.github.io/office-toolkit/`

**Cloudflare Pages / Vercel / Netlify**
上传整个仓库或 `index.html` 单文件即可，无需构建命令。

**豆包 doubao.link**
用 `lark-cli apps +deploy --file-path ./index.html` 发布，注意平台会叠一个右下角标识，属于外壳。

**离线使用**
把 `index.html` 传到手机，用浏览器打开即可（除 CDN 库需联网外，其余全在本地）。

## 依赖（全部走 CDN，按需懒加载）

前缀：`https://fastly.jsdelivr.net/npm/`

| 库 | 版本 | 用途 |
| --- | --- | --- |
| pdf-lib | 1.17.1 | 合并 / 拆页 / 图片转 PDF |
| pdfjs-dist | 3.11.174 | PDF 转图片、提取文字（含 worker） |
| lamejs | 1.2.1 | 音频编码成 MP3 |
| mammoth | 1.6.0 | 读取 .docx 转 HTML，供打印成 PDF |
| @mediapipe/selfie_segmentation | 0.1.1675465747 | 证件照人像分割（首次约 6MB，浏览器会缓存） |

想完全离线，可以把这些文件下载到本地 `vendor/` 目录，把 `src/app.js` 里的 `CDN` 常量改成相对路径，并把 `SEG_BASE` 一起改掉。

## 使用要点

- **导出是两步**：先点生成，出结果卡（显示文件名、大小、预览），再点“保存”。手机浏览器里 `a.download` 可能被拦，图片类可直接长按保存。
- **证件照**：首次用人像模式会下载约 6MB 模型，期间先给一版结果，模型就绪后自动重做。用手机拍摄的**原图**，别用截图（截图边框会被当成画面内容）。
- **去水印**：默认“涂抹”，手指即画笔；长图切“浏览”可上下滑动，位置对准后再切回“涂抹”。一次抹不干净就接着抹，结果会留在画布上。
- **文件转 PDF**：调用系统打印面板，选“存储为 PDF”。微信等内置浏览器可能没有这个面板，用系统浏览器打开。
- **扫描版 PDF** 提不到文字（没有 OCR 层）。

## 自定义

- 文种版式：`src/app.js` 的 `PRESETS`（每种文种的标题/正文字体、字号、行距、页边距）
- 文种骨架文字：`SKELETON`（点文种时自动填进输入框的模板，含【】占位和当天日期）
- 当前默认排版：`S`
- 字体档位：`FONT_OPTS`；页边距：`MARGINS`
- 证件照规格：`SPECS`；底色：`BGS`
- 依赖 CDN 前缀：`CDN` / `SEG_BASE`（改成本地目录即可离线）

## 浏览器要求

Chrome / Edge / Safari / 各类安卓浏览器近年版本均可。需要 WebGL（人像分割）与 Canvas。

## 许可

个人自用为主，代码可自行修改。第三方库遵循各自协议。