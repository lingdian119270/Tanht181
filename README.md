# 办公工具箱

手机端单页办公工具集合。打开就能用，**所有文件都在手机本地处理，不上传服务器**，不需要注册登录。

![预览](assets/preview.png)

## 功能

| 工具 | 能做什么 | 用到的库 |
| --- | --- | --- |
| 文字转 Word | 粘贴文字，套公文体例，导出真正的 `.docx`；11 种文种（公文/通知/请示/报告/纪要/讲话/制度/函/总结/通用/极简），行首加 `@右` `@顶` `@中` `@空` 控制落款、顶格、居中、空行 | 自研（内置 ZIP + OOXML 写入） |
| PDF 工具 | 合并、按页拆分、转图片、图片转 PDF、文件转 PDF（走系统打印面板）、提取文字 | pdf-lib、pdf.js、mammoth |
| 音频转 MP3 | 多选批量转 mp3（m4a/wav/flac/ogg/aac/amr 等标准格式），音质预设 96/128 省空间、192 均衡推荐、320 高音质；逐个排队、失败跳过汇总，可打包 ZIP、单独下载，桌面 Chrome 可直写文件夹/U盘；kgm/ncm/qmc 等平台加密文件不能转 | lamejs |
| 图片批量 | 压缩、改尺寸、中心裁剪比例、JPG/PNG/WebP、批量改名，多张打包 zip | 自研（Canvas + 手写 ZIP） |
| 证件照 | 默认蓝底；完整原图本地抠人像后合成，预览即成品；自动对位，可拖动、缩小放大；5 种规格与 6 寸排版 | MediaPipe Selfie Segmentation |
| 去水印 | 涂抹/框选/移动、缩放平移、放大镜、撤销重做、按住对比原图；用周围画面补齐 | 自研（距离扩散补齐） |
| Excel 工具 | 图片/拍照转可编辑表格（本地 OCR，导出 xlsx/csv）；多表按表头合并、整行/按列去重、单条件筛选、按列拆分 | Tesseract.js、SheetJS |
| 图片转文字 | 中文 OCR、进度、复制、转 Word/txt；表格草稿可导出 Excel | Tesseract.js |
| PDF 增强 | 页码、中文水印、旋转、删页/调序、手写签名或印章图片放置 | pdf-lib |
| 二维码 | 文本/链接生成 PNG，识别图片里的二维码 | qrcode-generator、jsQR |
| CAD 图纸 DXF | 本地解析查看 DXF（直线/多段线/圆弧/椭圆/文字/图块），缩放平移，转 SVG / PNG / PDF；DWG 需先在 CAD 里另存 DXF | 自研 |
| 常用模板 | 通知、申请、会议纪要、交接班填表，生成后进文字转 Word；草稿存本机浏览器 | 自研 |
| 问老弟 | 把问题整理成可复制文本，再到 Muse 粘贴；网页本身不连接 Muse、不耗额度，也不放任何账号凭据 | 自研 |

文字工具里还带：整理空行、标点转中文、金额大写、一键复制。

## 目录结构

```
office-toolkit/
├── index.html          # 构建产物：内联 css/js，可直接双击打开 / 上传静态托管
├── manifest.webmanifest # 添加到手机桌面时的名称、主题色与内嵌图标（data URI）
├── src/
│   ├── index.html      # 开发版：外链 css/js，便于阅读和修改
│   ├── style.css       # 全部样式
│   └── app.js          # 全部逻辑（DOCX 生成、PDF、音频、图像处理等）
├── tools/
│   ├── build.py        # 把 src/ 内联成根目录 index.html，并校验内嵌图标
│   └── make_icons.py   # 重新生成蓝青图标 PNG，并内嵌回 manifest 与页面
├── assets/
│   ├── icon.svg        # SVG favicon（文本文件，随仓库发布）
│   └── preview.png     # 页面预览图
└── README.md
```

改代码请改 `src/`，然后执行构建，根目录的 `index.html` 会重新生成。桌面图标 PNG（192 / 512 / maskable 512）以 base64 data URI 内嵌在 `manifest.webmanifest` 里，Apple touch icon（180）与 PNG favicon（32）内嵌在页面 head 里，所以只推送文本文件也不会丢图标、不会黑图标。`assets/icon.svg` 与 `manifest.webmanifest` 是相对路径文本资源，发布时随仓库一起上传；部署在 GitHub Pages 的 `/Tanht181/` 子路径下也能加载。本地 PNG 源文件不在仓库里，需要时运行 `python3 tools/make_icons.py` 重新生成到 `assets/` 并自动刷新内嵌图标（需 Pillow），然后再运行构建。

## 构建

只依赖 Python 3，不需要 node；构建只校验 SVG、manifest 与内嵌 data URI，不要求本地 PNG 文件存在，干净克隆也能构建。

```bash
python3 tools/build.py
```

## 部署

**GitHub Pages（本仓库附带）**
1. 仓库 → Settings → Pages
2. Source 选 `Deploy from a branch`，Branch 选 `main` + `/ (root)`
3. 等一两分钟，访问 `https://lingdian119270.github.io/Tanht181/`

**Cloudflare Pages / Vercel / Netlify**
上传整个仓库即可，无需构建命令。只传 `index.html` 也能用工具且带内嵌 favicon/Apple 图标，但添加到桌面时拿不到 manifest，安卓桌面图标可能不完整。

**离线使用**
把 `index.html` 传到手机，用浏览器打开即可（除 CDN 库需联网外，其余全在本地）；要完整桌面图标，再连同 `assets/icon.svg` 与 `manifest.webmanifest` 一起保留相对位置，PNG 图标已内嵌、无需单独带。

## 依赖（全部走 CDN，按需懒加载）

前缀：`https://fastly.jsdelivr.net/npm/`

| 库 | 版本 | 用途 |
| --- | --- | --- |
| pdf-lib | 1.17.1 | 合并 / 拆页 / 图片转 PDF |
| pdfjs-dist | 3.11.174 | PDF 转图片、提取文字（含 worker） |
| lamejs | 1.2.1 | 音频编码成 MP3 |
| mammoth | 1.6.0 | 读取 .docx 转 HTML，供打印成 PDF |
| @mediapipe/selfie_segmentation | 0.1.1675465747 | 证件照人像分割（首次下载模型，浏览器会缓存） |
| xlsx（SheetJS） | 0.20.3（官方 CDN；失败时回退 jsDelivr 0.18.5） | Excel/CSV 读取与导出 |
| tesseract.js | 5.1.1 + chi_sim 精简中文包 | 图片转文字（首次约 6–8MB，之后缓存） |
| qrcode-generator | 1.4.4 | 二维码生成 |
| jsqr | 1.4.0 | 二维码识别 |
| heic2any | 0.0.4 | HEIC/HEIF 转 JPG（按需加载） |

想完全离线，可以把这些文件下载到本地 `vendor/` 目录，把 `src/app.js` 里的 `CDN` 常量改成相对路径，并把 `SEG_BASE` 一起改掉。

## 使用要点

- **返回上一层**：打开工具、工具之间跳转、打开“问老弟”弹窗都会记一层浏览器历史。安卓返回手势、浏览器后退和页面内返回按钮一致：先关弹窗 / 回上一工具 / 回首页（首页滚动位置保留），在首页再返回才退出。地址带 `#excel`、`#word` 等 hash 可直接打开对应工具，返回先回首页。
- **导出是两步**：先点生成，出结果卡（显示文件名、大小、预览），再点“保存”。手机浏览器里 `a.download` 可能被拦，图片类可直接长按保存。
- **证件照**：选图后先在本地识别人像，识别完成前不生成差结果；预览就是最终合成效果。模型失败可重新识别，颜色识别只是明确提示的备用办法。用原图，别用带边框截图。
- **去水印**：涂抹、框选、移动三种模式；双指缩放，放大镜避开手指遮挡。处理后可继续修，也可撤销或恢复原图。复杂花纹、人脸和大面积遮挡只能尽量接近。
- **文件转 PDF**：调用系统打印面板，选“存储为 PDF”。微信等内置浏览器可能没有这个面板，用系统浏览器打开。
- **图片转表格**：在 Excel 工具顶部选图或拍照，识别前会自动擦掉横贯画面的表格框线，本地识别后先在可编辑格子里改错字、错位，再导出 Excel/CSV；也可展开 TSV 文本整段修改。空单元格会保留，普通数字导出为数字，长车号/身份证号保留文本。
- **添加到桌面**：已提供蓝青渐变图标、Apple touch icon 与 manifest，PNG 图标内嵌在文本文件里，不怕只推文本丢图。以前添加的黑图标快捷方式可能缓存旧图，更新后请删掉旧快捷方式，再从浏览器重新添加到桌面。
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