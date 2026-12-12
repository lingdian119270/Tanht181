/* =========================================================================
   DOCX 生成核心（纯前端，无依赖）
   ========================================================================= */

var CRC_TABLE = (function () {
  var t = new Uint32Array(256), c, i, k;
  for (i = 0; i < 256; i++) {
    c = i;
    for (k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(u8) {
  var c = 0xFFFFFFFF;
  for (var i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

/* 生成不压缩的 zip（Word 完全接受） */
function zipStore(files) {
  if (files.length > 60000) throw new Error('文件太多，打包上限约 6 万个');
  var totalBytes = files.reduce(function(a,f){return a + (f.bytes ? f.bytes.length : 0);},0);
  if (totalBytes > 900*1024*1024) throw new Error('打包内容太大，手机内存不够，请分批处理');
  var seenNames = {};
  files = files.map(function(f){
    var n = String(f.name || '文件');
    if (n.indexOf('/') < 0 && typeof safeName === 'function') n = safeName(n);
    if (seenNames[n]) { var d=n.lastIndexOf('.'), b=d>0?n.slice(0,d):n, e=d>0?n.slice(d):'', i=++seenNames[n]; n=b+'_'+i+e; }
    seenNames[n] = seenNames[n] || 1;
    return { name:n, bytes:f.bytes };
  });
  var enc = new TextEncoder();
  var now = new Date();
  var dosTime = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)) & 0xFFFF;
  var dosDate = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xFFFF;
  var locals = [], centrals = [], offset = 0, total = 0;

  files.forEach(function (f) {
    var nameBytes = enc.encode(f.name);
    var data = f.bytes;
    var crc = crc32(data);

    var lh = new Uint8Array(30 + nameBytes.length);
    var dv = new DataView(lh.buffer);
    dv.setUint32(0, 0x04034b50, true);
    dv.setUint16(4, 20, true);
    dv.setUint16(6, 0x0800, true);
    dv.setUint16(8, 0, true);
    dv.setUint16(10, dosTime, true);
    dv.setUint16(12, dosDate, true);
    dv.setUint32(14, crc, true);
    dv.setUint32(18, data.length, true);
    dv.setUint32(22, data.length, true);
    dv.setUint16(26, nameBytes.length, true);
    dv.setUint16(28, 0, true);
    lh.set(nameBytes, 30);

    var ch = new Uint8Array(46 + nameBytes.length);
    var cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    ch.set(nameBytes, 46);

    locals.push(lh, data);
    centrals.push(ch);
    total += lh.length + data.length;
    offset += lh.length + data.length;
  });

  var cdSize = centrals.reduce(function (a, b) { return a + b.length; }, 0);
  var eocd = new Uint8Array(22);
  var ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, total, true);
  ev.setUint16(20, 0, true);

  var all = locals.concat(centrals, [eocd]);
  var out = new Uint8Array(total + cdSize + 22);
  var p = 0;
  all.forEach(function (a) { out.set(a, p); p += a.length; });
  return out;
}

function xmlEsc(s) {
  return String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

var HEAD_H1 = /^\s*(第[一二三四五六七八九十百零〇\d]+[章节篇部分讲]|[一二三四五六七八九十]+[、．.]|附[件录]\s*[一二三四五六七八九十\d]*)[\s、．.]?/;
var HEAD_H2 = /^\s*(（[一二三四五六七八九十]+）|\([一二三四五六七八九十]+\)|[（(]\d+[）)])\s*/;

/* 把纯文本切成 { kind, text } 段落 */
var MARK = /^@(右|中|顶|空)[\s:：]?(.*)$/;
function parseParagraphs(text, opt) {
  var lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  var arr = [];
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].replace(/[\s\u3000]+$/g, '').replace(/^[\s\u3000]+/g, '');
    if (!line) continue;
    arr.push(line);
  }
  var out = [];
  var startIdx = 0;
  if (opt.detectTitle && arr.length && arr[0].charAt(0) !== '@') {
    out.push({ kind: 'title', text: arr[0] });
    startIdx = 1;
  }
  for (var j = startIdx; j < arr.length; j++) {
    var t = arr[j], kind = 'body', txt = t;
    var mk = t.match(MARK);
    if (mk) {
      kind = mk[1] === '右' ? 'right' : mk[1] === '中' ? 'center' : mk[1] === '顶' ? 'flush' : 'blank';
      txt = mk[2] || '';
    } else if (opt.detectHeadings) {
      if (HEAD_H2.test(t)) kind = 'h2';
      else if (HEAD_H1.test(t) && t.length <= 40) kind = 'h1';
    }
    out.push({ kind: kind, text: txt });
  }
  if (!out.length) out.push({ kind: 'body', text: '' });
  return out;
}

function fontRPr(font, pt, bold) {
  var f = xmlEsc(font);
  var sz = Math.round(pt * 2);
  return '<w:rPr><w:rFonts w:ascii="' + f + '" w:eastAsia="' + f + '" w:hAnsi="' + f + '" w:cs="' + f + '"/>' +
    (bold ? '<w:b/><w:bCs/>' : '') +
    '<w:sz w:val="' + sz + '"/><w:szCs w:val="' + sz + '"/></w:rPr>';
}

function paraXml(p, opt) {
  var font = opt.bodyFont, pt = opt.bodyPt, bold = false;
  var jc = opt.align === 'both' ? 'both' : 'left';
  var indentChars = opt.indentChars, ind = '', spacing = '';
  var lineTwips = Math.round(240 * opt.lineFactor);
  var before = 0, after = 0;

  if (p.kind === 'title') {
    font = opt.titleFont; pt = opt.titlePt;
    jc = 'center'; indentChars = 0;
    before = 0; after = Math.round(pt * 20 * 0.6);
    bold = (font !== '方正小标宋简体');
  } else if (p.kind === 'h1') {
    font = opt.headFont || '黑体';
    pt = opt.bodyPt;
    indentChars = opt.indentChars;
    before = Math.round(pt * 20 * 0.3);
  } else if (p.kind === 'h2') {
    font = opt.head2Font || '楷体';
    pt = opt.bodyPt;
    indentChars = opt.indentChars;
    before = Math.round(pt * 20 * 0.2);
  } else if (p.kind === 'right') {
    jc = 'right'; indentChars = 0;
  } else if (p.kind === 'center') {
    jc = 'center'; indentChars = 0;
  } else if (p.kind === 'flush' || p.kind === 'blank') {
    indentChars = 0;
  }

  var pPr = '<w:pPr>';
  pPr += '<w:spacing w:before="' + before + '" w:after="' + after + '" w:line="' + lineTwips + '" w:lineRule="auto"/>';
  if (indentChars > 0) {
    pPr += '<w:ind w:firstLineChars="' + (indentChars * 100) + '" w:firstLine="' + Math.round(indentChars * pt * 20) + '"/>';
  } else {
    pPr += '<w:ind w:firstLine="0" w:firstLineChars="0"/>';
  }
  pPr += '<w:jc w:val="' + jc + '"/>';
  pPr += '<w:rPr><w:rFonts w:ascii="' + xmlEsc(font) + '" w:eastAsia="' + xmlEsc(font) + '"/><w:sz w:val="' + Math.round(pt * 2) + '"/></w:rPr>';
  pPr += '</w:pPr>';

  if (p.kind === 'blank') return '<w:p>' + pPr + '</w:p>';
  var runs = '';
  var chunks = String(p.text).split('\n');
  chunks.forEach(function (c) {
    runs += '<w:r>' + fontRPr(font, pt, bold) + '<w:t xml:space="preserve">' + xmlEsc(c) + '</w:t></w:r>';
  });
  if (!chunks.length) runs = '<w:r>' + fontRPr(font, pt, bold) + '<w:t></w:t></w:r>';
  return '<w:p>' + pPr + runs + '</w:p>';
}

function buildDocx(text, opt) {
  var enc = new TextEncoder();
  var paras = parseParagraphs(text, opt);
  var bodyXml = paras.map(function (p) { return paraXml(p, opt); }).join('');

  var m = opt.marginCm;
  var mar = ' w:top="' + cm2tw(m.top) + '" w:right="' + cm2tw(m.right) + '" w:bottom="' + cm2tw(m.bottom) + '" w:left="' + cm2tw(m.left) + '" w:header="851" w:footer="992" w:gutter="0"';

  var footerRef = opt.pageNumber ? '<w:footerReference w:type="default" r:id="rIdFooter1"/>' : '';

  var doc =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
    'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">' +
    '<w:body>' + bodyXml +
    '<w:sectPr>' + footerRef +
    '<w:pgSz w:w="11906" w:h="16838"/>' +
    '<w:pgMar' + mar + '/>' +
    '<w:cols w:space="425"/>' +
    '<w:docGrid w:type="none"/>' +
    '</w:sectPr></w:body></w:document>';

  var contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
    (opt.pageNumber ? '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>' : '') +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
    '</Types>';

  var rels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
    '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>' +
    '</Relationships>';

  var docRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    (opt.pageNumber ? '<Relationship Id="rIdFooter1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>' : '') +
    '</Relationships>';

  var styles =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:docDefaults><w:rPrDefault><w:rPr>' +
    '<w:rFonts w:ascii="' + xmlEsc(opt.bodyFont) + '" w:eastAsia="' + xmlEsc(opt.bodyFont) + '" w:hAnsi="' + xmlEsc(opt.bodyFont) + '" w:cs="' + xmlEsc(opt.bodyFont) + '"/>' +
    '<w:sz w:val="' + Math.round(opt.bodyPt * 2) + '"/><w:szCs w:val="' + Math.round(opt.bodyPt * 2) + '"/>' +
    '<w:lang w:val="en-US" w:eastAsia="zh-CN"/>' +
    '</w:rPr></w:rPrDefault>' +
    '<w:pPrDefault><w:pPr><w:spacing w:line="' + Math.round(240 * opt.lineFactor) + '" w:lineRule="auto"/></w:pPr></w:pPrDefault>' +
    '</w:docDefaults>' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
    '</w:styles>';

  var footer =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:line="240" w:lineRule="auto"/></w:pPr>' +
    '<w:r><w:rPr><w:rFonts w:ascii="宋体" w:eastAsia="宋体" w:hAnsi="宋体"/><w:sz w:val="21"/><w:szCs w:val="21"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r>' +
    '<w:r><w:rPr><w:rFonts w:ascii="宋体" w:eastAsia="宋体" w:hAnsi="宋体"/><w:sz w:val="21"/></w:rPr><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>' +
    '<w:r><w:rPr><w:rFonts w:ascii="宋体" w:eastAsia="宋体" w:hAnsi="宋体"/><w:sz w:val="21"/></w:rPr><w:fldChar w:fldCharType="separate"/></w:r>' +
    '<w:r><w:rPr><w:rFonts w:ascii="宋体" w:eastAsia="宋体" w:hAnsi="宋体"/><w:sz w:val="21"/></w:rPr><w:t>1</w:t></w:r>' +
    '<w:r><w:rPr><w:rFonts w:ascii="宋体" w:eastAsia="宋体" w:hAnsi="宋体"/><w:sz w:val="21"/></w:rPr><w:fldChar w:fldCharType="end"/></w:r>' +
    '</w:p></w:ftr>';

  var nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  var titleText = xmlEsc(opt.docTitle || '未命名文档');
  var core =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
    'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ' +
    'xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    '<dc:title>' + titleText + '</dc:title>' +
    '<dc:creator>办公工具箱</dc:creator><cp:lastModifiedBy>办公工具箱</cp:lastModifiedBy>' +
    '<dcterms:created xsi:type="dcterms:W3CDTF">' + nowIso + '</dcterms:created>' +
    '<dcterms:modified xsi:type="dcterms:W3CDTF">' + nowIso + '</dcterms:modified>' +
    '</cp:coreProperties>';

  var app =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" ' +
    'xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">' +
    '<Application>Office Toolkit</Application><DocSecurity>0</DocSecurity></Properties>';

  var files = [
    { name: '[Content_Types].xml', bytes: enc.encode(contentTypes) },
    { name: '_rels/.rels', bytes: enc.encode(rels) },
    { name: 'docProps/core.xml', bytes: enc.encode(core) },
    { name: 'docProps/app.xml', bytes: enc.encode(app) },
    { name: 'word/document.xml', bytes: enc.encode(doc) },
    { name: 'word/styles.xml', bytes: enc.encode(styles) },
    { name: 'word/_rels/document.xml.rels', bytes: enc.encode(docRels) }
  ];
  if (opt.pageNumber) files.push({ name: 'word/footer1.xml', bytes: enc.encode(footer) });

  return zipStore(files);
}

function cm2tw(cm) { return Math.round(cm * 566.929); }


/* =========================================================================
   公共工具
   ========================================================================= */
var $ = function (id) { return document.getElementById(id); };
var toastTimer = null;
function toast(msg) {
  var el = $('toast'); el.textContent = msg; el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { el.classList.remove('on'); }, Math.min(6000, 1600 + String(msg).length * 90));
}
function escHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function fmtSize(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
}
function safeName(name, fallback) {
  name = String(name || fallback || '文件').replace(/[\\/:*?"<>|\u0000-\u001F]/g, '_').replace(/^\.+/, '').replace(/[. ]+$/, '').trim();
  if (!name) name = fallback || '文件';
  var dot = name.lastIndexOf('.'), base = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : '';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(base)) base += '_';
  var enc = new TextEncoder();
  while (enc.encode(base + ext).length > 180 && base.length > 1) base = base.slice(0, -1);
  return (base || '文件') + ext;
}
function saveBlob(blob, name) { downloadBlob(blob, safeName(name)); }
function supportsShare(blob, name) {
  try {
    if (!navigator.canShare || !navigator.share) return false;
    return navigator.canShare({ files: [new File([blob], name, { type: blob.type || 'application/octet-stream' })] });
  } catch (e) { return false; }
}
function shareBlob(blob, name) {
  try {
    var f = new File([blob], name, { type: blob.type || 'application/octet-stream' });
    navigator.share({ files: [f], title: name }).catch(function (e) { if (!e || e.name !== 'AbortError') toast('分享保存没成功，请点保存'); });
  } catch (e) { toast('这台设备不支持分享保存'); }
}
function downloadBlob(blob, name) {
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(function () { a.remove(); }, 2000);
  setTimeout(function () { URL.revokeObjectURL(url); }, 300000);
}
function addDlHint(box, blob, name, isImg) {
  if (!box) return;
  var hint = box.querySelector('.dl-hint');
  if (!hint) { hint = document.createElement('div'); hint.className = 'dl-hint'; box.appendChild(hint); }
  hint.textContent = isImg ? '长按上面的图可以直接存到相册。' : '点了没反应？点右上角 ··· 选“在浏览器中打开”，再点保存。';
  if (blob && name && !box.querySelector('.dl-share') && supportsShare(blob, name)) {
    var bar = box.querySelector('.rw');
    if (bar) {
      var b = document.createElement('button');
      b.className = 'linkbtn dl-share';
      b.textContent = '分享保存';
      b.onclick = function () { shareBlob(blob, name); };
      bar.appendChild(b);
    }
  }
}
function readFile(file) {
  return new Promise(function (res, rej) {
    var r = new FileReader();
    r.onload = function () { res(r.result); };
    r.onerror = function () { rej(new Error('读取失败')); };
    r.readAsArrayBuffer(file);
  });
}
var LIBS = {};
function loadScriptOnce(url) {
  return new Promise(function (res, rej) {
    var s = document.createElement('script');
    var done = false;
    var tm = setTimeout(function () { if (!done) { done = true; s.remove(); rej(new Error('组件加载超时')); } }, 25000);
    s.src = url; s.async = true;
    s.onload = function () { if (!done) { done = true; clearTimeout(tm); res(url); } };
    s.onerror = function () { if (!done) { done = true; clearTimeout(tm); s.remove(); rej(new Error('组件加载失败')); } };
    document.head.appendChild(s);
  });
}
function loadScript(url) {
  if (!LIBS[url]) {
    var urls = [url];
    if (url.indexOf('https://fastly.jsdelivr.net/npm/') === 0) {
      var tail = url.slice('https://fastly.jsdelivr.net/npm/'.length);
      urls.push('https://cdn.jsdelivr.net/npm/' + tail);
      urls.push('https://unpkg.com/' + tail);
    }
    LIBS[url] = urls.reduce(function (chain, u) {
      return chain.catch(function () { return loadScriptOnce(u); });
    }, Promise.reject(new Error('start'))).catch(function () {
      LIBS[url] = null;
      throw new Error('组件下载失败：请换个网络后重试（文件没有上传）');
    });
  }
  return LIBS[url];
}
function canvasBlob(canvas, type, quality) {
  return new Promise(function (res, rej) {
    try { canvas.toBlob(function (b) { b ? res(b) : rej(new Error('图片导出失败，可能是尺寸太大')); }, type, quality); }
    catch (e) { rej(e); }
  });
}
function uniqueNames(names) {
  var seen = {};
  return names.map(function (n) {
    n = safeName(n);
    if (!seen[n]) { seen[n] = 1; return n; }
    var dot = n.lastIndexOf('.'), base = dot > 0 ? n.slice(0, dot) : n, ext = dot > 0 ? n.slice(dot) : '';
    var i = ++seen[n], out = base + '_' + i + ext;
    while (seen[out]) out = base + '_' + (++i) + ext;
    seen[out] = 1; return out;
  });
}
function checkFileSize(file, maxMB, label) {
  if (file && file.size > maxMB * 1024 * 1024) throw new Error((label || file.name) + ' 太大（' + fmtSize(file.size) + '），手机处理上限约 ' + maxMB + 'MB，请先压缩或拆分');
}
function isHeic(file) { return /\.(heic|heif)$/i.test(file.name || '') || /image\/(heic|heif)/i.test(file.type || ''); }
async function decodeImageFile(file) {
  checkFileSize(file, 60, '图片');
  async function tryDecode(blob) {
    if (window.createImageBitmap) {
      try { return await createImageBitmap(blob, { imageOrientation: 'from-image' }); } catch (e) {}
      try { return await createImageBitmap(blob); } catch (e) {}
    }
    return await new Promise(function (res, rej) {
      var url = URL.createObjectURL(blob), img = new Image();
      img.onload = function () { img._objectUrl = url; res(img); };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('decode')); };
      img.src = url;
    });
  }
  try { return await tryDecode(file); } catch (e) {}
  if (isHeic(file)) {
    try {
      await loadScript(CDN + 'heic2any@0.0.4/dist/heic2any.min.js');
      var converted = await window.heic2any({ blob: file, toType: 'image/jpeg', quality: 0.92 });
      return await tryDecode(Array.isArray(converted) ? converted[0] : converted);
    } catch (e2) {
      throw new Error('这张是 HEIC 照片，当前浏览器没能转换。请在相册里导出为 JPG 后再选');
    }
  }
  throw new Error('图片读不了：' + file.name + '。可先转成 JPG/PNG 再试');
}
function imageSize(img) { return { w: img.naturalWidth || img.width, h: img.naturalHeight || img.height }; }
function closeDecoded(img) {
  if (!img) return;
  if (img.close) try { img.close(); } catch (e) {}
  if (img._objectUrl) URL.revokeObjectURL(img._objectUrl);
}
function withHint(promise, el, msg) {
  var t0 = Date.now();
  var id = setInterval(function () {
    el.textContent = msg + ' ' + Math.round((Date.now() - t0) / 1000) + 's…';
  }, 400);
  return promise.then(function (v) { clearInterval(id); return v; },
    function (e) { clearInterval(id); throw e; });
}
var CDN = 'https://fastly.jsdelivr.net/npm/';
function setProg(el, pct) { el.classList.add('on'); el.querySelector('i').style.width = Math.max(0, Math.min(100, pct)) + '%'; }
function hideProg(el) { setTimeout(function () { el.classList.remove('on'); el.querySelector('i').style.width = '0%'; }, 500); }

function showResult(box, titleEl, nameEl, btnEl, blob, name, title, thumb) {
  name = safeName(name);
  titleEl.textContent = title || '完成';
  nameEl.textContent = name + ' · ' + fmtSize(blob.size);
  btnEl.onclick = function () { saveBlob(blob, name); };
  if (thumb && blob.type && blob.type.indexOf('image/') === 0) {
    var img = box.querySelector('.rthumb');
    if (!img) {
      img = document.createElement('img');
      img.className = 'rthumb';
      box.insertBefore(img, titleEl.nextSibling);
    }
    if (img.dataset.url) URL.revokeObjectURL(img.dataset.url);
    var u = URL.createObjectURL(blob);
    img.src = u; img.dataset.url = u;
    img.style.display = 'block';
  } else {
    var oldImg = box.querySelector('.rthumb');
    if (oldImg) oldImg.style.display = 'none';
  }
  var oldShare = box.querySelector('.dl-share'); if (oldShare) oldShare.remove();
  addDlHint(box, blob, name, !!(thumb && blob.type.indexOf('image/') === 0));
  box.classList.add('on');
  setTimeout(function () { try { box.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {} }, 60);
}

/* =========================================================================
   路由
   ========================================================================= */
var VIEWS = ['home', 'word', 'pdf', 'audio', 'image', 'photo', 'erase', 'excel', 'ocr', 'pdfplus', 'qr', 'template'];
/* 历史栈：首页一层、每个工具一层、弹窗再一层。
   安卓返回手势、浏览器后退、页面内返回按钮都走同一条 history.back()，
   先回上一层（关弹窗 / 回上一工具 / 回首页），在首页再返回才退出网页。 */
var NavState = { view: 'home', modal: false, depth: 0 };
function navUrl(view, modal) {
  var base = location.pathname + location.search;
  if (modal) return base + '#' + (view === 'home' ? 'ask' : view + '/ask');
  return view === 'home' ? base : base + '#' + view;
}
function navEntry(view, modal, depth, scroll) {
  return { ot: 1, view: view, modal: !!modal, depth: depth, scroll: scroll || 0 };
}
function renderView(view, scrollY) {
  VIEWS.forEach(function (v) { $('view-' + v).classList.toggle('on', v === view); });
  window.scrollTo(0, scrollY || 0);
  if (view === 'word') renderPreview();
  if (view === 'photo') drawPhoto();
  if (view === 'erase') drawErase();
  if (view === 'template' && window.renderTemplateForm) renderTemplateForm();
  if (view === 'pdfplus') setTimeout(function(){window.dispatchEvent(new Event('resize'));},30);
}
function applyNavState(st) {
  NavState = { view: st.view, modal: !!st.modal, depth: st.depth || 0 };
  renderView(st.view, st.scroll || 0);
  $('ask-modal').style.display = st.modal ? 'flex' : 'none';
}
function saveNavScroll() {
  /* 离开当前层前把滚动位置写回它自己的历史记录，返回时原样恢复（首页不跳位）。 */
  try {
    history.replaceState(
      navEntry(NavState.view, NavState.modal, NavState.depth, window.scrollY),
      '', navUrl(NavState.view, NavState.modal));
  } catch (e) {}
}
function show(view) {
  if (VIEWS.indexOf(view) < 0) view = 'home';
  if (view === NavState.view && !NavState.modal) return;
  saveNavScroll();
  var st = navEntry(view, false, NavState.depth + 1, 0);
  try { history.pushState(st, '', navUrl(view, false)); } catch (e) {}
  applyNavState(st);
}
function goBack() {
  if (NavState.depth > 0) { history.back(); return; }
  if (NavState.view !== 'home' || NavState.modal) {
    var st = navEntry('home', false, 0, 0);
    try { history.replaceState(st, '', navUrl('home', false)); } catch (e) {}
    applyNavState(st);
  }
}
function openAskModalHistory() {
  if (NavState.modal) return false;
  saveNavScroll();
  var st = navEntry(NavState.view, true, NavState.depth + 1, window.scrollY);
  try { history.pushState(st, '', navUrl(st.view, true)); } catch (e) {}
  NavState = { view: st.view, modal: true, depth: st.depth };
  return true;
}
function closeAskModal() {
  /* 弹窗占一层历史：关闭按钮和点遮罩都走 history.back()，
     与系统返回手势关弹窗是同一条路，不会多退一层。 */
  if (NavState.modal && NavState.depth > 0) { history.back(); return; }
  $('ask-modal').style.display = 'none';
  NavState.modal = false;
}
function parseNavHash() {
  var h = (location.hash || '').replace(/^#\/?/, '');
  if (!h || h === 'home') return { view: 'home', modal: false };
  if (h === 'ask') return { view: 'home', modal: true };
  var parts = h.split('/');
  if (VIEWS.indexOf(parts[0]) > 0) return { view: parts[0], modal: parts[1] === 'ask' };
  return null;
}
function initRouter() {
  try { history.scrollRestoration = 'manual'; } catch (e) {}
  var cur = history.state;
  if (cur && cur.ot && VIEWS.indexOf(cur.view) >= 0) {
    /* 刷新 / 前进后退恢复：历史栈还在，按当前记录渲染，不再叠加。 */
    applyNavState(navEntry(cur.view, cur.modal, cur.depth || 0, cur.scroll || 0));
    return;
  }
  var target = parseNavHash();
  if (!target || (target.view === 'home' && !target.modal)) {
    var home = navEntry('home', false, 0, 0);
    try { history.replaceState(home, '', navUrl('home', false)); } catch (e) {}
    applyNavState(home);
    return;
  }
  /* 外部链接直接带 hash 进工具：先把当前记录垫成首页，再压一层工具，
     这样第一次返回回工具箱首页，第二次返回才离开。 */
  var base = navEntry('home', false, 0, 0);
  try { history.replaceState(base, '', navUrl('home', false)); } catch (e) {}
  NavState = { view: 'home', modal: false, depth: 0 };
  if (target.view !== 'home') show(target.view);
  if (target.modal) {
    openAskModalHistory();
    $('ask-modal').style.display = 'flex';
  }
}
window.addEventListener('popstate', function (e) {
  var st = e.state;
  if (st && st.ot && VIEWS.indexOf(st.view) >= 0) { applyNavState(st); return; }
  /* 没有我们标记的记录（例如手动改 hash）：按 hash 渲染并补上标记，避免死循环。
     #工具/ask 要补齐中间的工具层，否则返回会跳过工具直接回首页。 */
  var target = parseNavHash() || { view: 'home', modal: false };
  if (target.modal && target.view !== 'home') {
    var mid = navEntry(target.view, false, 1, 0);
    try { history.replaceState(mid, '', navUrl(mid.view, false)); } catch (err) {}
    applyNavState(mid);
    openAskModalHistory();
    $('ask-modal').style.display = 'flex';
    return;
  }
  var fixed = navEntry(target.view, target.modal, target.view === 'home' && !target.modal ? 0 : 1, 0);
  try { history.replaceState(fixed, '', navUrl(fixed.view, fixed.modal)); } catch (err) {}
  applyNavState(fixed);
});
document.querySelectorAll('[data-back]').forEach(function (b) {
  b.addEventListener('click', function () {
    if (b.style.visibility === 'hidden') return;
    goBack();
  });
});
document.querySelectorAll('[data-go]').forEach(function (b) {
  b.addEventListener('click', function () { show(b.getAttribute('data-go')); });
});

/* =========================================================================
   文字转 Word
   ========================================================================= */
var S = {
  preset: 'gongwen', titleFont: '方正小标宋简体', titlePt: 22,
  bodyFont: '仿宋_GB2312', bodyPt: 16, lineFactor: 1.5, indentChars: 2,
  align: 'both', marginKey: 'gongwen', pageNumber: true,
  detectTitle: true, detectHeadings: true
};
var MARGINS = {
  gongwen: { top: 3.7, right: 2.6, bottom: 3.5, left: 2.8, label: '公文' },
  normal: { top: 2.54, right: 2.54, bottom: 2.54, left: 2.54, label: '常规' },
  narrow: { top: 1.8, right: 1.8, bottom: 1.8, left: 1.8, label: '窄' }
};
var P_GW = { titleFont: '方正小标宋简体', titlePt: 22, bodyFont: '仿宋_GB2312', bodyPt: 16, lineFactor: 1.5, indentChars: 2, align: 'both', marginKey: 'gongwen', pageNumber: true };
var P_SPEECH = { titleFont: '黑体', titlePt: 22, bodyFont: '仿宋_GB2312', bodyPt: 16, lineFactor: 1.5, indentChars: 2, align: 'both', marginKey: 'gongwen', pageNumber: true };
var P_SUMMARY = { titleFont: '黑体', titlePt: 20, bodyFont: '仿宋_GB2312', bodyPt: 16, lineFactor: 1.5, indentChars: 2, align: 'both', marginKey: 'gongwen', pageNumber: true };
var PRESETS = {
  gongwen: P_GW,
  speech: P_SPEECH,
  summary: P_SUMMARY,
  common: { titleFont: '黑体', titlePt: 18, bodyFont: '宋体', bodyPt: 12, lineFactor: 1.5, indentChars: 2, align: 'both', marginKey: 'normal', pageNumber: false },
  minimal: { titleFont: '微软雅黑', titlePt: 16, bodyFont: '微软雅黑', bodyPt: 11, lineFactor: 1.25, indentChars: 0, align: 'left', marginKey: 'normal', pageNumber: false }
};

function todayCn() {
  var d = new Date();
  return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日';
}
var SKELETON = {
  gongwen: function () { return [
    '关于【事由】的通知',
    '@顶 【主送单位】：',
    '【导语：为……，根据……，现将有关事项通知如下。】',
    '一、【一级标题】',
    '【正文内容】',
    '（一）【二级标题】',
    '【正文内容】',
    '二、【一级标题】',
    '【正文内容】',
    '@右 【发文单位】',
    '@右 ' + todayCn()
  ].join('\n'); },
  tongzhi: function () { return [
    '关于开展【工作名称】的通知',
    '@顶 各班组：',
    '为【目的】，根据【依据】，现就【事项】通知如下。',
    '一、总体要求',
    '【内容】',
    '二、重点措施',
    '（一）【措施一】。',
    '【具体内容】',
    '（二）【措施二】。',
    '【具体内容】',
    '三、工作要求',
    '【内容】',
    '@右 【单位名称】',
    '@右 ' + todayCn()
  ].join('\n'); },
  qingshi: function () { return [
    '关于【事项】的请示',
    '@顶 【上级单位】：',
    '【背景与缘由】。现将有关情况请示如下。',
    '一、基本情况',
    '【内容】',
    '二、请示事项',
    '【内容】',
    '@顶 妥否，请批示。',
    '@右 【单位名称】',
    '@右 ' + todayCn()
  ].join('\n'); },
  baogao: function () { return [
    '关于【事项】的报告',
    '@顶 【上级单位】：',
    '按照【要求】，现将【事项】有关情况报告如下。',
    '一、工作开展情况',
    '【内容】',
    '二、存在的问题',
    '【内容】',
    '三、下一步工作打算',
    '【内容】',
    '@右 【单位名称】',
    '@右 ' + todayCn()
  ].join('\n'); },
  jiyao: function () { return [
    '【会议名称】会议纪要',
    '@顶 时间：' + todayCn() + '　地点：【会议室】',
    '@顶 主持人：【姓名】　记录人：【姓名】',
    '@顶 参加人员：【部门、姓名】',
    '一、会议议定事项',
    '（一）【事项】。',
    '【内容】',
    '二、有关要求',
    '【内容】',
    '@右 【单位名称】',
    '@右 ' + todayCn()
  ].join('\n'); },
  jianghua: function () { return [
    '在【会议名称】上的讲话',
    '@顶 同志们：',
    '今天召开这次会议，主要任务是【……】。下面，我讲三点意见。',
    '一、认清形势，提高认识',
    '【内容】',
    '二、突出重点，狠抓落实',
    '【内容】',
    '三、强化责任，确保实效',
    '【内容】'
  ].join('\n'); },
  zhidu: function () { return [
    '【制度名称】',
    '第一章　总则',
    '第一条　【目的与依据】',
    '第二条　【适用范围】',
    '第二章　【管理要求】',
    '第三条　【具体规定】',
    '（一）【内容】',
    '（二）【内容】',
    '第三章　附则',
    '第四条　本办法自【日期】起施行。'
  ].join('\n'); },
  han: function () { return [
    '关于【事项】的函',
    '@顶 【收函单位】：',
    '【事由与缘由】。现将有关事宜函告如下。',
    '一、【内容】',
    '二、【内容】',
    '@顶 请予函复。',
    '@右 【单位名称】',
    '@右 ' + todayCn()
  ].join('\n'); },
  zongjie: function () { return [
    '【年度／季度】工作总结',
    '一、主要工作及成效',
    '（一）【方面一】。',
    '【内容与数据】',
    '（二）【方面二】。',
    '【内容与数据】',
    '二、存在的问题',
    '【内容】',
    '三、下一步工作打算',
    '【内容】'
  ].join('\n'); },
  common: function () { return ['【标题】', '【正文第一段】', '【正文第二段】'].join('\n'); },
  minimal: function () { return ['【标题】', '【正文】'].join('\n'); }
};
var DOC_TYPES = [
  { k: 'gongwen', n: '公文', s: 'gongwen' },
  { k: 'tongzhi', n: '通知', s: 'gongwen' },
  { k: 'qingshi', n: '请示', s: 'gongwen' },
  { k: 'baogao', n: '报告', s: 'gongwen' },
  { k: 'jiyao', n: '纪要', s: 'gongwen' },
  { k: 'jianghua', n: '讲话', s: 'speech' },
  { k: 'zhidu', n: '制度', s: 'gongwen' },
  { k: 'han', n: '函', s: 'gongwen' },
  { k: 'zongjie', n: '总结', s: 'summary' },
  { k: 'common', n: '通用', s: 'common' },
  { k: 'minimal', n: '极简', s: 'minimal' }
];
var FONT_OPTS = ['仿宋_GB2312', '宋体', '黑体', '楷体', '微软雅黑'];
var SIZE_OPTS = [{ pt: 22, n: '二号' }, { pt: 16, n: '三号' }, { pt: 15, n: '小三' }, { pt: 14, n: '四号' }, { pt: 12, n: '小四' }];
var LINE_OPTS = [{ f: 1.0, n: '单倍' }, { f: 1.25, n: '1.25' }, { f: 1.5, n: '1.5倍' }, { f: 2.0, n: '双倍' }];
var INDENT_OPTS = [{ c: 0, n: '无' }, { c: 1, n: '1字' }, { c: 2, n: '2字' }];
var CSS_FONT = {
  '仿宋_GB2312': "'FangSong','仿宋','STFangsong',serif",
  '宋体': "'SimSun','宋体','Songti SC','STSong',serif",
  '黑体': "'SimHei','黑体','STHeiti','Heiti SC',sans-serif",
  '楷体': "'KaiTi','楷体','STKaiti',serif",
  '微软雅黑': "'Microsoft YaHei','PingFang SC',sans-serif",
  '方正小标宋简体': "'FZXiaoBiaoSong-B05S','方正小标宋简体','SimSun','宋体',serif"
};

function renderOptions() {
  var fs = $('opt-font'); fs.innerHTML = '';
  FONT_OPTS.forEach(function (f) {
    var b = document.createElement('button');
    b.className = 'chip' + (S.bodyFont === f ? ' on' : '');
    b.textContent = f.replace('_GB2312', '');
    b.onclick = function () { S.bodyFont = f; markCustom(); renderOptions(); renderPreview(); };
    fs.appendChild(b);
  });
  var ss = $('opt-size'); ss.innerHTML = '';
  SIZE_OPTS.forEach(function (o) {
    var b = document.createElement('button');
    b.className = 'chip' + (S.bodyPt === o.pt ? ' on' : '');
    b.textContent = o.n;
    b.onclick = function () { S.bodyPt = o.pt; markCustom(); renderOptions(); renderPreview(); };
    ss.appendChild(b);
  });
  var ls = $('opt-line'); ls.innerHTML = '';
  LINE_OPTS.forEach(function (o) {
    var b = document.createElement('button');
    b.className = 'chip' + (Math.abs(S.lineFactor - o.f) < 0.01 ? ' on' : '');
    b.textContent = o.n;
    b.onclick = function () { S.lineFactor = o.f; markCustom(); renderOptions(); renderPreview(); };
    ls.appendChild(b);
  });
  var is = $('opt-indent'); is.innerHTML = '';
  INDENT_OPTS.forEach(function (o) {
    var b = document.createElement('button');
    b.className = 'chip' + (S.indentChars === o.c ? ' on' : '');
    b.textContent = o.n;
    b.onclick = function () { S.indentChars = o.c; markCustom(); renderOptions(); renderPreview(); };
    is.appendChild(b);
  });
  var ms = $('opt-margin'); ms.innerHTML = '';
  Object.keys(MARGINS).forEach(function (k) {
    var b = document.createElement('button');
    b.className = 'chip' + (S.marginKey === k ? ' on' : '');
    b.textContent = MARGINS[k].label;
    b.onclick = function () { S.marginKey = k; markCustom(); renderOptions(); renderPreview(); };
    ms.appendChild(b);
  });
  $('sw-page').classList.toggle('on', S.pageNumber);
  $('sw-detect').classList.toggle('on', S.detectHeadings);
}
function markCustom() {
  var t = DOC_TYPES.filter(function (x) { return x.k === S.tpl; })[0];
  var p = t ? PRESETS[t.s] : null, ok = !!p;
  if (p) Object.keys(p).forEach(function (k) { if (S[k] !== p[k]) ok = false; });
  document.querySelectorAll('#seg-preset button').forEach(function (b) {
    b.classList.toggle('on', ok && b.getAttribute('data-key') === S.tpl);
  });
}
function renderTemplates() {
  var box = $('seg-preset');
  box.innerHTML = '';
  DOC_TYPES.forEach(function (t) {
    var b = document.createElement('button');
    b.setAttribute('data-key', t.k);
    b.textContent = t.n;
    b.className = (S.tpl === t.k ? 'on' : '');
    b.onclick = function () {
      S.tpl = t.k;
      Object.keys(PRESETS[t.s]).forEach(function (key) { S[key] = PRESETS[t.s][key]; });
      renderOptions(); renderPreview();
      box.querySelectorAll('button').forEach(function (x) { x.classList.toggle('on', x === b); });
      if (!src.value.trim()) {
        src.value = SKELETON[t.k]();
        updateStats(); renderPreview();
        toast('已套用「' + t.n + '」骨架，把【】里的内容换成你的');
      } else {
        toast('已套用「' + t.n + '」版式');
      }
    };
    box.appendChild(b);
  });
}
$('sw-page').onclick = function () { S.pageNumber = !S.pageNumber; renderOptions(); };
$('sw-detect').onclick = function () {
  S.detectHeadings = !S.detectHeadings; S.detectTitle = S.detectHeadings;
  renderOptions(); renderPreview();
};

var src = $('src');
function autoGrow() {
  var lh = 27, pad = 32;
  var max = Math.round(window.innerHeight * 0.46);
  src.style.height = 'auto';
  var need = src.scrollHeight;
  var lines = Math.max(6, Math.ceil((need - pad) / lh));
  var h = pad + lines * lh;
  if (h > max) h = pad + Math.floor((max - pad) / lh) * lh;
  src.style.height = Math.round(h) + 'px';
  src.style.overflowY = need > h + 2 ? 'auto' : 'hidden';
}
function updateStats() {
  var v = src.value;
  $('stat-char').textContent = v.replace(/\s/g, '').length;
  $('stat-para').textContent = v.split(/\n+/).filter(function (s) { return s.trim(); }).length;
  autoGrow();
  try { localStorage.setItem('ot_src', v); } catch (e) {}
}
var rafId = null;
src.addEventListener('input', function () {
  updateStats();
  if (rafId) cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(renderPreview);
});
$('btn-clear').onclick = function () {
  if (!src.value) return;
  src.value = ''; updateStats(); renderPreview(); toast('已清空');
};
$('btn-import').onclick = function () { $('file').click(); };
$('file').onchange = function (e) {
  var f = e.target.files && e.target.files[0];
  if (!f) return;
  if (f.size > 10*1024*1024) { toast('txt 太大，请控制在 10MB 内'); e.target.value=''; return; }
  readFile(f).then(function (buf) {
    var txt = '', head = new Uint8Array(buf.slice(0, 2));
    if (head[0] === 0xFF && head[1] === 0xFE) txt = new TextDecoder('utf-16le').decode(buf);
    else if (head[0] === 0xFE && head[1] === 0xFF) txt = new TextDecoder('utf-16be').decode(buf);
    else {
      try { txt = new TextDecoder('utf-8', { fatal: true }).decode(buf); }
      catch (err) { try { txt = new TextDecoder('gbk').decode(buf); } catch (e2) { txt = new TextDecoder('utf-8').decode(buf); } }
      txt = txt.replace(/^\uFEFF/, '');
    }
    src.value = txt; updateStats(); renderPreview();
    toast('已导入 ' + txt.length + ' 个字符');
    e.target.value = '';
  }).catch(function(err){ toast('导入失败：'+err.message); e.target.value=''; });
};
var DEMO = '关于加强冬季调车作业安全管理的通知\n一、总体要求\n各班组要充分认识冬季低温、冰雪、雾天对调车作业的不利影响，严格落实作业标准，坚决防止抢钩、抢点、简化作业程序等问题。\n二、重点措施\n（一）强化班前预想。每班作业前，由调车长组织对当班作业计划、天气条件、线路情况进行预想，明确关键环节和互控措施。\n（二）严格作业标准。严格执行“一度停车”和“要道还道”制度，遇冰雪天气适当降低调车速度，加强瞭望，确保信号确认无误。\n三、工作要求\n各班组要将本通知要求传达至每一名作业人员，作业区将结合日常检查进行抽查，对落实不到位的严肃考核。';
$('btn-demo').onclick = function () {
  src.value = DEMO; updateStats(); renderPreview(); toast('已填入示例，可直接改');
};

function copyText(t) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(t);
  }
  var ta = document.createElement('textarea');
  ta.value = t; document.body.appendChild(ta); ta.select();
  var ok=false; try { ok=document.execCommand('copy'); } catch (e) {}
  ta.remove(); return ok ? Promise.resolve() : Promise.reject(new Error('copy failed'));
}
function toCnPunct(v) {
  var map = { ',': '，', ';': '；', ':': '：', '?': '？', '!': '！', '(': '（', ')': '）' };
  v = v.replace(/([\u4e00-\u9fa5])\.(?=\s|$|[\u4e00-\u9fa5])/g, '$1。');
  return v.replace(/[,;:?!()]/g, function (ch, off, str) {
    var prev = str.charAt(off - 1), next = str.charAt(off + 1);
    if (/[0-9A-Za-z]/.test(prev) && /[0-9A-Za-z]/.test(next)) return ch;
    if ((ch === '(' || ch === ')') && !/[\u4e00-\u9fa5]/.test(prev + next)) return ch;
    return map[ch] || ch;
  });
}
function rmbUpper(n) {
  if (isNaN(n)) return '';
  var neg = n < 0;
  n = Math.abs(n);
  var digit = ['零', '壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖'];
  var unit1 = ['', '拾', '佰', '仟'];
  var unit2 = ['', '万', '亿', '万亿'];
  function segToCn(v) {
    var out = '', zero = false;
    for (var i = 0; i < 4; i++) {
      var d = v % 10;
      if (d === 0) {
        if (out) zero = true;
      } else {
        if (zero) { out = '零' + out; zero = false; }
        out = digit[d] + unit1[i] + out;
      }
      v = Math.floor(v / 10);
    }
    return out;
  }
  var cents = Math.round(n * 100);
  var jiao = Math.floor(cents / 10) % 10;
  var fen = cents % 10;
  var tail;
  if (!jiao && !fen) tail = '整';
  else if (jiao && !fen) tail = digit[jiao] + '角整';
  else if (jiao && fen) tail = digit[jiao] + '角' + digit[fen] + '分';
  else tail = '零' + digit[fen] + '分';

  var intNum = Math.floor(cents / 100);
  var segs = [];
  while (intNum > 0) { segs.push(intNum % 10000); intNum = Math.floor(intNum / 10000); }
  var intStr = '';
  for (var k = segs.length - 1; k >= 0; k--) {
    var v = segs[k], part = segToCn(v);
    if (part) {
      if (intStr && v < 1000) intStr += '零';
      intStr += part + unit2[k];
    }
  }
  var head;
  if (intStr) head = intStr + '元';
  else head = jiao ? '' : '零元';
  return (neg ? '负' : '') + head + tail;
}

$('btn-tidy').onclick = function () {
  if (!src.value.trim()) { toast('先贴文字'); return; }
  src.value = src.value.replace(/[ \t\u3000]+$/gm, '').replace(/^[ \t\u3000]+/gm, '')
    .replace(/\n{3,}/g, '\n\n').replace(/\n+$/, '');
  updateStats(); renderPreview(); toast('已去掉多余空行和行首尾空格');
};
$('btn-punct').onclick = function () {
  if (!src.value.trim()) { toast('先贴文字'); return; }
  var before = src.value;
  src.value = toCnPunct(before);
  updateStats(); renderPreview();
  toast(before === src.value ? '没找到需要转的英文标点' : '标点已转成中文格式');
};
$('btn-rmb').onclick = function () {
  var raw = prompt('输入金额，例如 1280.5');
  if (raw === null) return;
  var n = parseFloat(String(raw).replace(/[,，\s¥￥]/g, ''));
  if (isNaN(n)) { toast('没看懂这个金额'); return; }
  var t = rmbUpper(n);
  copyText(t).then(function(){toast(t + '（已复制）');},function(){toast(t);});
};
$('btn-copy').onclick = function () {
  if (!src.value.trim()) { toast('没有可复制的文字'); return; }
  copyText(src.value).then(function(){toast('全文已复制');},function(){toast('复制失败，请长按文字选择');});
};

function renderPreview() {
  var paper = $('paper');
  var m = MARGINS[S.marginKey];
  var PT = 96 / 72, CM = 37.795;
  paper.style.padding = (m.top * CM) + 'px ' + (m.right * CM) + 'px ' + (m.bottom * CM) + 'px ' + (m.left * CM) + 'px';
  var text = src.value.trim();
  var html = '';
  if (!text) {
    html = "<div style=\"color:#BDBDBD;font-family:'PingFang SC',sans-serif;font-size:14px;line-height:2;text-align:center;padding-top:180px;\">在左侧输入文字后<br>这里会实时显示排版效果</div>";
  } else {
    var paras = parseParagraphs(text, { detectTitle: S.detectTitle, detectHeadings: S.detectHeadings });
    paras.forEach(function (p) {
      if (p.kind === 'title') {
        var tf = CSS_FONT[S.titleFont] || 'serif';
        html += '<div class="pv-t" style="font-family:' + tf + ';font-size:' + (S.titlePt * PT) + 'px;font-weight:700;text-align:center;margin:0 0 ' + (S.titlePt * 0.6) + 'pt;line-height:' + S.lineFactor + ';">' + escHtml(p.text) + '</div>';
      } else if (p.kind === 'blank') {
        html += '<p class="pv-p" style="font-size:' + (S.bodyPt * PT) + 'px;line-height:' + S.lineFactor + ';margin:0;">&nbsp;</p>';
      } else {
        var font, pt, al = (S.align === 'both' ? 'justify' : 'left'), ind = S.indentChars;
        if (p.kind === 'h1') { font = CSS_FONT['黑体']; pt = S.bodyPt; }
        else if (p.kind === 'h2') { font = CSS_FONT['楷体']; pt = S.bodyPt; }
        else { font = CSS_FONT[S.bodyFont] || 'serif'; pt = S.bodyPt; }
        if (p.kind === 'right') { al = 'right'; ind = 0; }
        if (p.kind === 'center') { al = 'center'; ind = 0; }
        if (p.kind === 'flush') { ind = 0; }
        html += '<p class="pv-p" style="font-family:' + font + ';font-size:' + (pt * PT) + 'px;line-height:' + S.lineFactor +
          ';text-align:' + al + ';text-indent:' + (ind * pt * PT) + 'px;margin:0;">' + escHtml(p.text) + '</p>';
      }
    });
  }
  paper.innerHTML = html;
  fitPaper();
}
function fitPaper() {
  var holder = $('holder'), paper = $('paper');
  var w = holder.clientWidth;
  if (!w) return;
  var k = w / 794;
  paper.style.transform = 'scale(' + k + ')';
  var h = Math.max(paper.offsetHeight, 1123);
  holder.style.height = (h * k) + 'px';
  $('pager').textContent = '约 ' + Math.max(1, Math.ceil(h / 1123)) + ' 页';
}
window.addEventListener('resize', function () { if ($('view-word').classList.contains('on')) fitPaper(); });

$('btn-export').onclick = function () {
  var text = src.value.trim();
  if (!text) { toast('先粘贴或输入文字'); return; }
  var btn = this, old = btn.innerHTML;
  btn.disabled = true; btn.innerHTML = '正在生成…';
  setTimeout(function () {
    try {
      var opt = {
        titleFont: S.titleFont, titlePt: S.titlePt, bodyFont: S.bodyFont, bodyPt: S.bodyPt,
        lineFactor: S.lineFactor, indentChars: S.indentChars, align: S.align,
        marginCm: MARGINS[S.marginKey], pageNumber: S.pageNumber,
        detectTitle: S.detectTitle, detectHeadings: S.detectHeadings,
        headFont: '黑体', head2Font: '楷体',
        docTitle: ($('fname').value || '未命名文档').trim()
      };
      var bytes = buildDocx(text, opt);
      var blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
      var name = safeName(($('fname').value || '未命名文档').trim(), '未命名文档');
      showResult($('word-result'), $('word-result-title'), $('word-result-name'), $('word-result-dl'), blob, name + '.docx', 'Word 文档已生成');
      toast('已生成，点“保存文档”存到手机');
    } catch (err) {
      toast('生成失败：' + err.message);
    }
    btn.disabled = false; btn.innerHTML = old;
  }, 40);
};

/* =========================================================================
   PDF 工具
   ========================================================================= */
var PdfState = { files: [], splitMode: 'each', scale: 2 };

document.querySelectorAll('#pdf-tabs button').forEach(function (b) {
  b.addEventListener('click', function () {
    var tab = b.getAttribute('data-tab');
    document.querySelectorAll('#pdf-tabs button').forEach(function (x) { x.classList.toggle('on', x === b); });
    document.querySelectorAll('.pdftab').forEach(function (v) { v.style.display = (v.id === 'tab-' + tab) ? 'block' : 'none'; });
    $('pdf-result').classList.remove('on');
    $('pdf-status').textContent = '';
    if (tab === 'toimg' || tab === 'text') {
      loadScript(CDN + 'pdfjs-dist@3.11.174/build/pdf.min.js').catch(function () {});
    } else if (tab === 'merge' || tab === 'split' || tab === 'imgpdf') {
      loadScript(CDN + 'pdf-lib@1.17.1/dist/pdf-lib.min.js').catch(function () {});
    }
  });
});

function renderFileList(box, files, onRemove, onMove) {
  box.innerHTML = '';
  files.forEach(function (f, i) {
    var row = document.createElement('div');
    row.className = 'frow';
    row.innerHTML = '<span class="idx">' + (i + 1) + '</span><span class="nm">' + escHtml(f.name) + '</span><span class="sz">' + fmtSize(f.size) + '</span>';
    if (onMove) {
      [['↑',-1],['↓',1]].forEach(function(pair){
        var mv=document.createElement('button'); mv.className='x move'; mv.textContent=pair[0]; mv.title=pair[1]<0?'上移':'下移';
        mv.disabled=(pair[1]<0&&i===0)||(pair[1]>0&&i===files.length-1);
        mv.onclick=function(){ onMove(i,pair[1]); }; row.appendChild(mv);
      });
    }
    var x = document.createElement('button');
    x.className = 'x'; x.textContent = '×';
    x.onclick = function () { onRemove(i); };
    row.appendChild(x);
    box.appendChild(row);
  });
}

function fileBytes(f) {
  checkFileSize(f, 120, '文件');
  return f.arrayBuffer ? f.arrayBuffer() : readFile(f);
}
function friendlyPdfError(err, name) {
  var m = String(err && err.message || err || '');
  if (/password|encrypted|encryption/i.test(m)) return (name ? name + '：' : '') + '这份 PDF 有密码保护，请先在原软件里解除密码再处理';
  if (/Invalid PDF|No PDF header|Missing PDF|FormatError/i.test(m)) return (name ? name + '：' : '') + '这不是能读的 PDF，或文件已损坏';
  return m || '处理失败';
}
async function loadPdfLibDoc(buf, name) {
  try { return await window.PDFLib.PDFDocument.load(buf, { ignoreEncryption: false }); }
  catch (e) { throw new Error(friendlyPdfError(e, name)); }
}

/* ---- 合并 ---- */
function refreshMergeList() {
  renderFileList($('merge-list'), PdfState.files, function (i) {
    PdfState.files.splice(i, 1);
    refreshMergeList();
  }, function(i,dir){ var j=i+dir; if(j<0||j>=PdfState.files.length)return; var t=PdfState.files[i]; PdfState.files[i]=PdfState.files[j]; PdfState.files[j]=t; refreshMergeList(); });
  $('btn-merge').disabled = PdfState.files.length < 2;
}
$('pdf-merge-input').onchange = function (e) {
  var fs = Array.prototype.slice.call(e.target.files || []);
  PdfState.files = PdfState.files.concat(fs);
  refreshMergeList();
  e.target.value = '';
};

$('btn-merge').onclick = async function () {
  if (PdfState.files.length < 2) { toast('至少选两个 PDF'); return; }
  var btn = this; btn.disabled = true;
  setProg($('pdf-prog'), 5); $('pdf-status').textContent = '首次使用需下载转换组件，请稍候…';
  try {
    if (PdfState.files.reduce(function(a,f){return a+f.size;},0) > 150*1024*1024) throw new Error('选的 PDF 总大小超过 150MB，手机内存不够，请分批合并');
    await withHint(loadScript(CDN + 'pdf-lib@1.17.1/dist/pdf-lib.min.js'), $('pdf-status'), '首次使用需下载组件');
    var PDFDocument = window.PDFLib.PDFDocument;
    var out = await PDFDocument.create();
    for (var i = 0; i < PdfState.files.length; i++) {
      $('pdf-status').textContent = '合并中 ' + (i + 1) + ' / ' + PdfState.files.length;
      setProg($('pdf-prog'), 5 + (i / PdfState.files.length) * 90);
      var buf = await fileBytes(PdfState.files[i]);
      var doc = await loadPdfLibDoc(buf, PdfState.files[i].name);
      var pages = await out.copyPages(doc, doc.getPageIndices());
      pages.forEach(function (p) { out.addPage(p); });
    }
    var bytes = await out.save();
    var blob = new Blob([bytes], { type: 'application/pdf' });
    setProg($('pdf-prog'), 100);
    $('pdf-status').textContent = '共 ' + out.getPageCount() + ' 页';
    showResult($('pdf-result'), $('pdf-result-title'), $('pdf-result-name'), $('pdf-result-dl'), blob, '合并结果.pdf', '合并完成');
  } catch (err) {
    $('pdf-status').textContent = '失败：' + err.message;
    toast('合并失败：' + err.message);
  }
  hideProg($('pdf-prog')); btn.disabled = false;
};

/* ---- 拆页 ---- */
$('pdf-split-input').onchange = function (e) {
  var f = e.target.files && e.target.files[0];
  if (!f) return;
  PdfState.splitFile = f;
  renderFileList($('split-list'), [f], function () { PdfState.splitFile = null; $('split-list').innerHTML = ''; $('btn-split').disabled = true; });
  $('btn-split').disabled = false;
  e.target.value = '';
};
document.querySelectorAll('[data-split]').forEach(function (b) {
  b.onclick = function () {
    document.querySelectorAll('[data-split]').forEach(function (x) { x.classList.toggle('on', x === b); });
    PdfState.splitMode = b.getAttribute('data-split');
    $('split-range-row').style.display = PdfState.splitMode === 'range' ? 'grid' : 'none';
  };
});
function parseRange(str, max) {
  var out = [];
  str.split(/[,，\s]+/).forEach(function (seg) {
    if (!seg) return;
    var m = seg.match(/^(\d+)\s*[-~—]\s*(\d+)$/);
    if (m) {
      var a = Math.max(1, Math.min(max, parseInt(m[1], 10))), b = Math.max(1, Math.min(max, parseInt(m[2], 10)));
      for (var i = Math.min(a, b); i <= Math.max(a, b); i++) out.push(i - 1);
    } else if (/^\d+$/.test(seg)) {
      var n = parseInt(seg, 10);
      if (n >= 1 && n <= max) out.push(n - 1);
    }
  });
  return out.filter(function (v, i, arr) { return arr.indexOf(v) === i; });
}
$('btn-split').onclick = async function () {
  if (!PdfState.splitFile) { toast('先选择一个 PDF'); return; }
  var btn = this; btn.disabled = true;
  setProg($('pdf-prog'), 8); $('pdf-status').textContent = '首次使用需下载转换组件，请稍候…';
  try {
    await withHint(loadScript(CDN + 'pdf-lib@1.17.1/dist/pdf-lib.min.js'), $('pdf-status'), '首次使用需下载组件');
    var PDFDocument = window.PDFLib.PDFDocument;
    var buf = await fileBytes(PdfState.splitFile);
    var srcDoc = await loadPdfLibDoc(buf, PdfState.splitFile.name);
    var total = srcDoc.getPageCount();
    if (PdfState.splitMode === 'each' && total > 300) throw new Error('这份 PDF 有 ' + total + ' 页，逐页拆分会占很多内存；请改用“提取页码”分批处理');
    var baseName = PdfState.splitFile.name.replace(/\.pdf$/i, '');
    var blob, name;

    if (PdfState.splitMode === 'each') {
      var zf = [];
      for (var i = 0; i < total; i++) {
        $('pdf-status').textContent = '拆分第 ' + (i + 1) + ' / ' + total + ' 页';
        setProg($('pdf-prog'), 8 + (i / total) * 88);
        var d = await PDFDocument.create();
        var ps = await d.copyPages(srcDoc, [i]);
        d.addPage(ps[0]);
        var bytes = await d.save();
        zf.push({ name: baseName + '_第' + (i + 1) + '页.pdf', bytes: bytes });
        await new Promise(function (r) { setTimeout(r, 0); });
      }
      blob = new Blob([zipStore(zf)], { type: 'application/zip' });
      name = baseName + '_单页.zip';
      $('pdf-status').textContent = '共 ' + total + ' 页，已打包';
    } else {
      var idx = parseRange($('split-range').value, total);
      if (!idx.length) throw new Error('页码填得不对，例如 1-3,5');
      var nd = await PDFDocument.create();
      var copied = await nd.copyPages(srcDoc, idx);
      copied.forEach(function (p) { nd.addPage(p); });
      blob = new Blob([await nd.save()], { type: 'application/pdf' });
      name = baseName + '_提取.pdf';
      $('pdf-status').textContent = '已提取 ' + idx.length + ' 页';
    }
    setProg($('pdf-prog'), 100);
    showResult($('pdf-result'), $('pdf-result-title'), $('pdf-result-name'), $('pdf-result-dl'), blob, name, '拆分完成');
  } catch (err) {
    $('pdf-status').textContent = '失败：' + err.message;
    toast('拆分失败：' + err.message);
  }
  hideProg($('pdf-prog')); btn.disabled = false;
};

async function loadPdfJs(file) {
  var used = await withHint(loadScript(CDN + 'pdfjs-dist@3.11.174/build/pdf.min.js'), $('pdf-status'), '首次使用需下载组件');
  var base = String(used || CDN + 'pdfjs-dist@3.11.174/build/pdf.min.js').replace(/build\/pdf\.min\.js.*$/, '');
  var pdfjsLib = window.pdfjsLib;
  pdfjsLib.GlobalWorkerOptions.workerSrc = base + 'build/pdf.worker.min.js';
  var buf = await fileBytes(file);
  try {
    return await pdfjsLib.getDocument({
      data: new Uint8Array(buf.slice(0)),
      cMapUrl: base + 'cmaps/', cMapPacked: true,
      standardFontDataUrl: base + 'standard_fonts/'
    }).promise;
  } catch (e) { throw new Error(friendlyPdfError(e, file.name)); }
}
/* ---- 转图片 ---- */
var SCALES = [{ v: 1.5, n: '标清' }, { v: 2, n: '高清' }, { v: 3, n: '超清' }];
(function initScale() {
  var box = $('opt-scale');
  SCALES.forEach(function (s) {
    var b = document.createElement('button');
    b.className = 'chip' + (PdfState.scale === s.v ? ' on' : '');
    b.textContent = s.n;
    b.onclick = function () {
      PdfState.scale = s.v;
      box.querySelectorAll('.chip').forEach(function (x) { x.classList.toggle('on', x === b); });
    };
    box.appendChild(b);
  });
})();
$('pdf-img-input').onchange = function (e) {
  var f = e.target.files && e.target.files[0];
  if (!f) return;
  PdfState.imgFile = f;
  renderFileList($('img-list'), [f], function () { PdfState.imgFile = null; $('img-list').innerHTML = ''; $('btn-toimg').disabled = true; });
  $('btn-toimg').disabled = false;
  e.target.value = '';
};
$('btn-toimg').onclick = async function () {
  if (!PdfState.imgFile) { toast('先选择一个 PDF'); return; }
  var btn = this; btn.disabled = true;
  setProg($('pdf-prog'), 6); $('pdf-status').textContent = '首次使用需下载转换组件，请稍候…';
  try {
    var pdf = await loadPdfJs(PdfState.imgFile);
    if (pdf.numPages > 100) { if (pdf.destroy) await pdf.destroy(); throw new Error('这份 PDF 有 ' + pdf.numPages + ' 页，转图片上限 100 页，请先拆分'); }
    var baseName = PdfState.imgFile.name.replace(/\.pdf$/i, '');
    var zf = [];
    for (var i = 1; i <= pdf.numPages; i++) {
      $('pdf-status').textContent = '渲染第 ' + i + ' / ' + pdf.numPages + ' 页';
      setProg($('pdf-prog'), 6 + (i / pdf.numPages) * 90);
      var page = await pdf.getPage(i);
      var vp = page.getViewport({ scale: PdfState.scale });
      if (vp.width * vp.height > 16000000) throw new Error('第 ' + i + ' 页尺寸太大，请把清晰度调低');
      var canvas = document.createElement('canvas');
      canvas.width = Math.floor(vp.width); canvas.height = Math.floor(vp.height);
      var ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      var blob = await canvasBlob(canvas, 'image/png');
      zf.push({ name: baseName + '_第' + i + '页.png', bytes: new Uint8Array(await blob.arrayBuffer()) });
      canvas.width = canvas.height = 0; if (page.cleanup) page.cleanup();
      await new Promise(function (r) { setTimeout(r, 0); });
    }
    if (pdf.destroy) await pdf.destroy();
    setProg($('pdf-prog'), 100);
    var zipBlob = new Blob([zipStore(zf)], { type: 'application/zip' });
    $('pdf-status').textContent = '共 ' + pdf.numPages + ' 张图片';
    showResult($('pdf-result'), $('pdf-result-title'), $('pdf-result-name'), $('pdf-result-dl'), zipBlob, baseName + '_图片.zip', '转换完成');
  } catch (err) {
    $('pdf-status').textContent = '失败：' + err.message;
    toast('转换失败：' + err.message);
  }
  hideProg($('pdf-prog')); btn.disabled = false;
};

/* ---- 文件转 PDF（打印） ---- */
$('doc-input').onchange = function (e) {
  var f = e.target.files && e.target.files[0];
  if (!f) return;
  PdfState.docFile = f;
  renderFileList($('doc-list'), [f], function () { PdfState.docFile = null; $('doc-list').innerHTML = ''; $('btn-doc').disabled = true; });
  $('btn-doc').disabled = false;
  e.target.value = '';
};
var __printing = false;
function printHtml(inner) {
  if (__printing) return;
  __printing = true;
  var m = MARGINS[S.marginKey];
  $('pagestyle').textContent = '@page{size:A4;margin:' + m.top + 'cm ' + m.right + 'cm ' + m.bottom + 'cm ' + m.left + 'cm;}';
  $('printroot').innerHTML = inner;
  setTimeout(function () {
    try { window.print(); } catch (e) {}
    setTimeout(function () { __printing = false; }, 1500);
  }, 220);
}
$('btn-doc').onclick = async function () {
  if (!PdfState.docFile) { toast('先选一个文件'); return; }
  var f = PdfState.docFile;
  var btn = this; btn.disabled = true;
  setProg($('pdf-prog'), 20); $('pdf-status').textContent = '正在生成打印稿…';
  try {
    var bodyCss = 'font-family:' + (CSS_FONT[S.bodyFont] || 'serif') + ';font-size:' + S.bodyPt + 'pt;line-height:' + S.lineFactor + ';text-align:justify;text-indent:' + (S.indentChars * S.bodyPt) + 'pt;margin:0 0 0 0;';
    var inner = '';
    if (/\.docx$/i.test(f.name)) {
      await loadScript(CDN + 'mammoth@1.6.0/mammoth.browser.min.js');
      var buf = await fileBytes(f);
      var r = await window.mammoth.convertToHtml({ arrayBuffer: buf });
      var clean = r.value.replace(/<(script|iframe|object|embed|form|link|meta)[\s\S]*?<\/\1\s*>/gi,'')
        .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi,'')
        .replace(/\s(href|src)\s*=\s*(["'])\s*javascript:[\s\S]*?\2/gi,'');
      inner = '<div style="' + bodyCss + '">' + clean + '</div>';
    } else {
      var tb = await fileBytes(f);
      var txt = '';
      try { txt = new TextDecoder('utf-8', { fatal: true }).decode(tb); }
      catch (e1) { try { txt = new TextDecoder('gbk').decode(tb); } catch (e2) { txt = new TextDecoder('utf-8').decode(tb); } }
      var ps = parseParagraphs(txt, { detectTitle: S.detectTitle, detectHeadings: S.detectHeadings });
      inner = ps.map(function (p) {
        if (p.kind === 'title') return '<p style="font-family:' + (CSS_FONT[S.titleFont] || 'serif') + ';font-size:' + S.titlePt + 'pt;font-weight:700;text-align:center;margin:0 0 12pt;">' + escHtml(p.text) + '</p>';
        var fam = p.kind === 'h1' ? (CSS_FONT['黑体']) : (p.kind === 'h2' ? CSS_FONT['楷体'] : (CSS_FONT[S.bodyFont] || 'serif'));
        return '<p style="font-family:' + fam + ';font-size:' + S.bodyPt + 'pt;line-height:' + S.lineFactor + ';text-align:' + (S.align === 'both' ? 'justify' : 'left') + ';text-indent:' + (S.indentChars * S.bodyPt) + 'pt;margin:0;">' + escHtml(p.text) + '</p>';
      }).join('');
    }
    setProg($('pdf-prog'), 100);
    $('pdf-status').textContent = '已打开打印面板，选“存储为 PDF”';
    printHtml(inner);
  } catch (err) {
    $('pdf-status').textContent = '失败：' + err.message;
    toast('生成失败：' + err.message);
  }
  hideProg($('pdf-prog')); btn.disabled = false;
};

/* ---- 图片转 PDF ---- */
var ImgPdfState = { files: [], size: 'a4' };
(function initPageSize() {
  var box = $('opt-pagesize');
  [{ v: 'a4', n: 'A4 每页一张' }, { v: 'fit', n: '跟随图片' }].forEach(function (o) {
    var b = document.createElement('button');
    b.className = 'chip' + (ImgPdfState.size === o.v ? ' on' : '');
    b.textContent = o.n;
    b.onclick = function () {
      ImgPdfState.size = o.v;
      box.querySelectorAll('.chip').forEach(function (x) { x.classList.toggle('on', x === b); });
    };
    box.appendChild(b);
  });
})();
function refreshImgPdfList() {
  renderFileList($('imgpdf-list'), ImgPdfState.files, function (i) {
    ImgPdfState.files.splice(i, 1);
    refreshImgPdfList();
  }, function(i,dir){ var j=i+dir; if(j<0||j>=ImgPdfState.files.length)return; var t=ImgPdfState.files[i]; ImgPdfState.files[i]=ImgPdfState.files[j]; ImgPdfState.files[j]=t; refreshImgPdfList(); });
  $('btn-imgpdf').disabled = ImgPdfState.files.length === 0;
}
$('imgpdf-input').onchange = function (e) {
  ImgPdfState.files = ImgPdfState.files.concat(Array.prototype.slice.call(e.target.files || []));
  refreshImgPdfList();
  e.target.value = '';
};
$('btn-imgpdf').onclick = async function () {
  if (!ImgPdfState.files.length) { toast('先选图片'); return; }
  var btn = this; btn.disabled = true;
  setProg($('pdf-prog'), 4); $('pdf-status').textContent = '首次使用需下载转换组件，请稍候…';
  try {
    await withHint(loadScript(CDN + 'pdf-lib@1.17.1/dist/pdf-lib.min.js'), $('pdf-status'), '首次使用需下载组件');
    var PDFDocument = window.PDFLib.PDFDocument;
    var doc = await PDFDocument.create();
    var total = ImgPdfState.files.length;
    if (total > 100 || ImgPdfState.files.reduce(function(a,f){return a+f.size;},0) > 200*1024*1024) throw new Error('图片太多或总大小超过 200MB，请分批处理');
    for (var i = 0; i < total; i++) {
      $('pdf-status').textContent = '排版 ' + (i + 1) + ' / ' + total;
      setProg($('pdf-prog'), 4 + (i / total) * 90);
      var decoded = await decodeImageFile(ImgPdfState.files[i]);
      var dims = imageSize(decoded), iw = dims.w, ih = dims.h;
      var cap = Math.min(1, 2400 / Math.max(iw, ih));
      var canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(iw * cap)); canvas.height = Math.max(1, Math.round(ih * cap));
      var ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(decoded, 0, 0, canvas.width, canvas.height);
      closeDecoded(decoded);
      var jblob = await canvasBlob(canvas, 'image/jpeg', 0.88);
      var jpg = await doc.embedJpg(new Uint8Array(await jblob.arrayBuffer()));
      if (ImgPdfState.size === 'a4') {
        var land = iw > ih;
        var pw = land ? 842 : 595, ph = land ? 595 : 842, pad = 16;
        var page = doc.addPage([pw, ph]);
        var k = Math.min((pw - pad * 2) / iw, (ph - pad * 2) / ih);
        var w = iw * k, h = ih * k;
        page.drawImage(jpg, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
      } else {
        var fitK = Math.min(1, 14400 / Math.max(iw, ih)) * 0.75;
        var page2 = doc.addPage([iw * fitK, ih * fitK]);
        page2.drawImage(jpg, { x: 0, y: 0, width: iw * fitK, height: ih * fitK });
      }
      await new Promise(function (r) { setTimeout(r, 0); });
    }
    var bytes = await doc.save();
    setProg($('pdf-prog'), 100);
    $('pdf-status').textContent = '共 ' + total + ' 页';
    var blob = new Blob([bytes], { type: 'application/pdf' });
    showResult($('pdf-result'), $('pdf-result-title'), $('pdf-result-name'), $('pdf-result-dl'), blob, '图片合成.pdf', '生成完成');
  } catch (err) {
    $('pdf-status').textContent = '失败：' + err.message;
    toast('生成失败：' + err.message);
  }
  hideProg($('pdf-prog')); btn.disabled = false;
};

/* ---- 提取文字 ---- */
$('pdf-text-input').onchange = function (e) {
  var f = e.target.files && e.target.files[0];
  if (!f) return;
  PdfState.textFile = f;
  renderFileList($('text-list'), [f], function () { PdfState.textFile = null; $('text-list').innerHTML = ''; $('btn-extract').disabled = true; });
  $('btn-extract').disabled = false;
  e.target.value = '';
};
$('btn-extract').onclick = async function () {
  if (!PdfState.textFile) { toast('先选一个 PDF'); return; }
  var btn = this; btn.disabled = true;
  setProg($('pdf-prog'), 6); $('pdf-status').textContent = '首次使用需下载转换组件，请稍候…';
  try {
    var pdf = await loadPdfJs(PdfState.textFile);
    if (pdf.numPages > 300) { if (pdf.destroy) await pdf.destroy(); throw new Error('这份 PDF 有 ' + pdf.numPages + ' 页，提文字上限 300 页，请先拆分'); }
    var lines = [];
    for (var i = 1; i <= pdf.numPages; i++) {
      $('pdf-status').textContent = '读取第 ' + i + ' / ' + pdf.numPages + ' 页';
      setProg($('pdf-prog'), 6 + (i / pdf.numPages) * 90);
      var page = await pdf.getPage(i);
      var tc = await page.getTextContent();
      lines.push('—— 第 ' + i + ' 页 ——');
      var line = '', lastEnd = null;
      tc.items.forEach(function (it) {
        if (lastEnd !== null && it.transform && it.transform[4] - lastEnd > 2 && line && !/\s$/.test(line) && !/^\s/.test(it.str)) line += ' ';
        line += it.str;
        if (it.transform) lastEnd = it.transform[4] + (it.width || 0);
        if (it.hasEOL) { lines.push(line); line = ''; lastEnd = null; }
      });
      if (line) { lines.push(line); line = ''; }
      await new Promise(function (r) { setTimeout(r, 0); });
    }
    if (pdf.destroy) await pdf.destroy();
    var text = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    $('pdf-text').value = text;
    setProg($('pdf-prog'), 100);
    $('pdf-status').textContent = text ? '共提取 ' + text.replace(/\s/g, '').length + ' 个字' : '这份 PDF 没有可复制的文字（可能是扫描件）';
    if (!text) toast('没提取到文字，可能是扫描版');
  } catch (err) {
    $('pdf-status').textContent = '失败：' + err.message;
    toast('提取失败：' + err.message);
  }
  hideProg($('pdf-prog')); btn.disabled = false;
};
$('btn-copy-text').onclick = function () {
  var t = $('pdf-text').value;
  if (!t) { toast('还没有文字'); return; }
  var done = function () { toast('已复制'); };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(t).then(done, function () { fallbackCopy(); });
  } else { fallbackCopy(); }
  function fallbackCopy() {
    var ta = $('pdf-text');
    ta.focus(); ta.select();
    try { document.execCommand('copy'); done(); } catch (e) { toast('复制失败，请长按选择'); }
  }
};
$('btn-text-toword').onclick = function () {
  var t = $('pdf-text').value;
  if (!t) { toast('先提取文字'); return; }
  src.value = t; updateStats(); show('word'); renderPreview();
  toast('已送到排版页');
};

/* =========================================================================
   音频转 MP3
   ========================================================================= */
var AudioState = { files: [], kbps: 192, mono: false, busy: false, outputs: [] };
var AUDIO_PRESETS = [
  { k: 96, n: '96 省空间', d: '96 省空间：文件最小，适合录音、语音、听个响；听歌会发闷。' },
  { k: 128, n: '128 省空间', d: '128 省空间：适合录音、语音和普通歌曲，文件不大。' },
  { k: 192, n: '192 均衡·推荐', d: '192 均衡（推荐）：日常听歌、放 U 盘选这个，音质和文件大小都合适。' },
  { k: 320, n: '320 高音质', d: '320 高音质：文件明显变大；原文件音质差时调到 320 也不会变好。' }
];
var AUDIO_ENCRYPTED = /\.(kgm|kgma|ncm|qmc|qmc0|qmc3|qmcflac|qmcogg|mgg|mflac|mggl|bkc|kwm)$/i;
var AUDIO_MAX_FILES = 50, AUDIO_MAX_TOTAL = 500 * 1024 * 1024;

function audioFolderSupported() {
  return !!(window.showDirectoryPicker && window.isSecureContext);
}
function refreshAudioList() {
  var files = AudioState.files;
  renderFileList($('audio-list'), files, function (i) {
    if (AudioState.busy) return;
    files.splice(i, 1); refreshAudioList();
  });
  var total = files.reduce(function (a, f) { return a + f.size; }, 0);
  var sum = $('audio-summary');
  sum.className = 'audio-summary' + (files.length ? ' on' : '');
  sum.innerHTML = '';
  if (files.length) {
    var span = document.createElement('span');
    span.className = 'grow';
    span.textContent = '已选 ' + files.length + ' 个文件，共 ' + fmtSize(total) + '（一次最多 ' + AUDIO_MAX_FILES + ' 个、总大小约 500MB，逐个转换不占内存）';
    var clear = document.createElement('button');
    clear.className = 'btn btn-sm'; clear.textContent = '清空';
    clear.onclick = function () {
      if (AudioState.busy) return;
      AudioState.files = []; refreshAudioList();
      $('audio-result').classList.remove('on'); $('audio-status').textContent = '';
    };
    sum.appendChild(span); sum.appendChild(clear);
  }
  var btn = $('btn-audio'), folderBtn = $('btn-audio-folder');
  btn.disabled = !files.length || AudioState.busy;
  btn.textContent = AudioState.busy ? '正在批量转换…' : (files.length > 1 ? '批量转换 ' + files.length + ' 个音频' : '转换这个音频');
  folderBtn.disabled = !files.length || AudioState.busy || !audioFolderSupported();
  $('audio-folder-note').textContent = audioFolderSupported()
    ? '电脑上可把转好的 MP3 直接写进所选文件夹或 U 盘；同名文件会被覆盖。'
    : '当前浏览器不能直接写文件夹/U盘（手机网页都不行）：请批量转换后下载 ZIP，解压再复制到 U 盘。';
}

(function initAudio() {
  var bb = $('opt-bitrate');
  AUDIO_PRESETS.forEach(function (p) {
    var b = document.createElement('button');
    b.className = 'chip' + (AudioState.kbps === p.k ? ' on' : '');
    b.textContent = p.n;
    b.onclick = function () {
      AudioState.kbps = p.k;
      bb.querySelectorAll('.chip').forEach(function (x) { x.classList.toggle('on', x === b); });
      $('audio-quality-desc').textContent = p.d;
    };
    bb.appendChild(b);
    if (AudioState.kbps === p.k) $('audio-quality-desc').textContent = p.d;
  });
  var cb = $('opt-channel');
  [{ v: false, n: '保持原声' }, { v: true, n: '单声道' }].forEach(function (o) {
    var b = document.createElement('button');
    b.className = 'chip' + (AudioState.mono === o.v ? ' on' : '');
    b.textContent = o.n;
    b.onclick = function () {
      AudioState.mono = o.v;
      cb.querySelectorAll('.chip').forEach(function (x) { x.classList.toggle('on', x === b); });
    };
    cb.appendChild(b);
  });
  refreshAudioList();
})();

$('audio-input').onchange = function (e) {
  var picked = Array.prototype.slice.call(e.target.files || []);
  e.target.value = '';
  if (!picked.length) return;
  var encrypted = [], added = 0, skipped = 0, mp3Count = 0;
  var total = AudioState.files.reduce(function (a, f) { return a + f.size; }, 0);
  picked.forEach(function (f) {
    if (AUDIO_ENCRYPTED.test(f.name || '')) { encrypted.push(f.name); return; }
    var dup = AudioState.files.some(function (x) {
      return x.name === f.name && x.size === f.size && x.lastModified === f.lastModified;
    });
    if (dup) { skipped++; return; }
    if (AudioState.files.length >= AUDIO_MAX_FILES || total + f.size > AUDIO_MAX_TOTAL) { skipped++; return; }
    AudioState.files.push(f); total += f.size; added++;
    if (/\.mp3$/i.test(f.name || '')) mp3Count++;
  });
  refreshAudioList();
  $('audio-result').classList.remove('on');
  var notes = [];
  if (added) notes.push('已加入 ' + added + ' 个');
  if (mp3Count) notes.push('其中 ' + mp3Count + ' 个已经是 MP3，不用重复转，可点 × 去掉');
  if (skipped) notes.push(skipped + ' 个没加入（重复、超过 ' + AUDIO_MAX_FILES + ' 个或总大小超约 500MB）');
  if (encrypted.length) {
    notes.push(encrypted.length + ' 个平台加密文件不能转（' + encrypted.slice(0, 3).join('、') +
      (encrypted.length > 3 ? ' 等' : '') + '）：kgm/ncm/qmc 这类请先在原平台导出标准 MP3/FLAC/WAV');
  }
  $('audio-status').textContent = notes.join('；');
  if (encrypted.length) toast('平台加密文件转不了，请在原平台导出标准格式');
};

function resample(data, from, to) {
  if (from === to) return data;
  var ratio = to / from;
  var len = Math.round(data.length * ratio);
  var out = new Float32Array(len);
  for (var i = 0; i < len; i++) {
    var pos = i / ratio, idx = Math.floor(pos), frac = pos - idx;
    var a = data[idx] || 0, b = data[idx + 1] || a;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

function audioDuration(file) {
  return new Promise(function(res){
    var url=URL.createObjectURL(file),a=document.createElement('audio'),done=false;
    function finish(v){if(done)return;done=true;URL.revokeObjectURL(url);res(v);}
    a.preload='metadata';a.onloadedmetadata=function(){finish(isFinite(a.duration)?a.duration:0);};
    a.onerror=function(){finish(0);};setTimeout(function(){finish(0);},5000);a.src=url;
  });
}

async function convertAudioFile(file, onFrac) {
  if (AUDIO_ENCRYPTED.test(file.name || ''))
    throw new Error('平台加密文件不能转，请在原平台导出标准 MP3/FLAC/WAV');
  checkFileSize(file, 200, '音频');
  var dur = await audioDuration(file);
  if (dur > 60 * 60) throw new Error('约 ' + Math.round(dur / 60) + ' 分钟，超过 60 分钟上限，请先分段');
  await loadScript(CDN + 'lamejs@1.2.1/lame.min.js');
  var buf = await fileBytes(file);
  var Ctx = window.AudioContext || window.webkitAudioContext;
  var ctx = new Ctx();
  try {
    if (ctx.resume) { try { await ctx.resume(); } catch (e) {} }
    var audioBuf = await new Promise(function (res, rej) {
      var settled = false;
      function ok(v) { if (!settled) { settled = true; res(v); } }
      function bad() { if (!settled) { settled = true; rej(new Error('这个格式浏览器解不了（加密或损坏文件都会这样）')); } }
      try {
        var p = ctx.decodeAudioData(buf.slice(0), ok, bad);
        if (p && p.then) p.then(ok, bad);
      } catch (e) { bad(); }
    });
    buf = null;
    if (audioBuf.duration > 60 * 60) throw new Error('超过 60 分钟，手机内存不够，请先分段');
    var supported = [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000];
    var sr = supported.reduce(function (best, v) {
      return Math.abs(v - audioBuf.sampleRate) < Math.abs(best - audioBuf.sampleRate) ? v : best;
    }, 44100);
    var channels = [];
    for (var ci = 0; ci < Math.min(2, audioBuf.numberOfChannels); ci++)
      channels.push(resample(audioBuf.getChannelData(ci), audioBuf.sampleRate, sr));
    audioBuf = null;
    var mono = AudioState.mono || channels.length < 2, len = channels[0].length;
    var enc = new window.lamejs.Mp3Encoder(mono ? 1 : 2, sr, AudioState.kbps);
    var block = 1152 * 20, parts = [];
    function to16(data, start, count, mix) {
      var out = new Int16Array(count);
      for (var i = 0; i < count; i++) {
        var v = mix ? ((data[start + i] || 0) + (mix[start + i] || 0)) / 2 : (data[start + i] || 0);
        v = Math.max(-1, Math.min(1, v));
        out[i] = v < 0 ? v * 0x8000 : v * 0x7FFF;
      }
      return out;
    }
    for (var i = 0; i < len; i += block) {
      var count = Math.min(block, len - i);
      var lc = to16(channels[0], i, count, mono && channels[1] ? channels[1] : null);
      var out = mono ? enc.encodeBuffer(lc) : enc.encodeBuffer(lc, to16(channels[1], i, count, null));
      if (out.length) parts.push(new Int8Array(out));
      if ((i / block) % 12 === 0) {
        if (onFrac) onFrac(i / len);
        await new Promise(function (r) { setTimeout(r, 0); });
      }
    }
    var tail = enc.flush();
    if (tail.length) parts.push(new Int8Array(tail));
    channels = null; enc = null;
    if (onFrac) onFrac(1);
    return new Blob(parts, { type: 'audio/mpeg' });
  } finally {
    if (ctx && ctx.close) { try { await ctx.close(); } catch (e) {} }
  }
}

function renderAudioOutputs(outputs, failures, folderName) {
  var box = $('audio-result'), list = $('audio-result-list');
  list.innerHTML = '';
  outputs.forEach(function (o) {
    var row = document.createElement('div');
    row.className = 'frow';
    row.innerHTML = '<span class="nm">' + escHtml(o.name) + '</span><span class="sz">' + fmtSize(o.blob.size) + '</span>';
    var dl = document.createElement('button');
    dl.className = 'dl'; dl.textContent = '下载';
    dl.onclick = function () { saveBlob(o.blob, o.name); };
    row.appendChild(dl);
    list.appendChild(row);
  });
  var totalOut = outputs.reduce(function (a, o) { return a + o.blob.size; }, 0);
  $('audio-result-title').textContent = folderName
    ? '已保存到文件夹「' + folderName + '」'
    : '转换完成 ' + outputs.length + ' 个';
  $('audio-result-name').textContent = outputs.length + ' 个 MP3，共 ' + fmtSize(totalOut) +
    (failures.length ? '；失败跳过 ' + failures.length + ' 个' : '');
  var zipBtn = $('audio-result-dl');
  zipBtn.style.display = outputs.length ? '' : 'none';
  zipBtn.onclick = async function () {
    zipBtn.disabled = true;
    try {
      var entries = [];
      for (var i = 0; i < outputs.length; i++)
        entries.push({ name: outputs[i].name, bytes: new Uint8Array(await outputs[i].blob.arrayBuffer()) });
      saveBlob(new Blob([zipStore(entries)], { type: 'application/zip' }),
        '转换好的MP3_' + outputs.length + '个.zip');
    } catch (err) { toast('打包失败：' + err.message); }
    zipBtn.disabled = false;
  };
  box.classList.toggle('on', outputs.length > 0);
  if (outputs.length) setTimeout(function () {
    try { box.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
  }, 60);
}

async function runAudioBatch(dirHandle) {
  var files = AudioState.files.slice();
  if (!files.length || AudioState.busy) return;
  AudioState.busy = true; AudioState.outputs = [];
  refreshAudioList();
  $('audio-result').classList.remove('on');
  var names = uniqueNames(files.map(function (f) {
    return (f.name.replace(/\.[^.]+$/, '') || '音频') + '.mp3';
  }));
  var outputs = [], failures = [];
  for (var i = 0; i < files.length; i++) {
    var file = files[i];
    var label = '第 ' + (i + 1) + '/' + files.length + ' 个：' + file.name;
    $('audio-status').textContent = label + '，正在转换…';
    setProg($('audio-prog'), (i / files.length) * 100);
    try {
      var blob = await convertAudioFile(file, function (frac) {
        setProg($('audio-prog'), ((i + frac) / files.length) * 100);
        $('audio-status').textContent = label + '，编码中 ' + Math.round(frac * 100) + '%';
      });
      if (dirHandle) {
        var fh = await dirHandle.getFileHandle(names[i], { create: true });
        var writable = await fh.createWritable();
        await writable.write(blob);
        await writable.close();
      }
      outputs.push({ name: names[i], blob: blob });
    } catch (err) {
      failures.push({ name: file.name, reason: err.message });
    }
    setProg($('audio-prog'), ((i + 1) / files.length) * 100);
  }
  AudioState.outputs = outputs;
  AudioState.busy = false;
  refreshAudioList();
  setProg($('audio-prog'), 100);
  var summary = '完成 ' + outputs.length + '/' + files.length + ' 个';
  if (dirHandle && outputs.length) summary += '，已直接保存到「' + (dirHandle.name || '所选文件夹') + '」';
  if (failures.length) summary += '；失败跳过 ' + failures.length + ' 个：' +
    failures.map(function (f) { return f.name + '（' + f.reason + '）'; }).join('；');
  $('audio-status').textContent = summary;
  toast(outputs.length ? summary.split('；')[0] : '没有转换成功，看下面的失败原因');
  renderAudioOutputs(outputs, failures, dirHandle ? (dirHandle.name || '所选文件夹') : '');
  hideProg($('audio-prog'));
}

$('btn-audio').onclick = function () { runAudioBatch(null); };
$('btn-audio-folder').onclick = async function () {
  if (!audioFolderSupported()) {
    toast('当前浏览器不能直接写文件夹，请下载 ZIP 后复制到 U 盘');
    return;
  }
  var dir = null;
  try {
    dir = await window.showDirectoryPicker({ mode: 'readwrite' });
  } catch (e) {
    if (e && e.name !== 'AbortError') toast('没选上文件夹：' + e.message);
    return;
  }
  runAudioBatch(dir);
};

/* =========================================================================
   图片压缩
   ========================================================================= */
var ImgState = { files: [], maxSide: 1920, quality: 0.85, format: 'image/jpeg', crop: 0 };

(function initImg() {
  var ms = $('opt-maxside');
  [{ v: 1280, n: '1280' }, { v: 1920, n: '1920' }, { v: 0, n: '原尺寸' }].forEach(function (o) {
    var b = document.createElement('button');
    b.className = 'chip' + (ImgState.maxSide === o.v ? ' on' : '');
    b.textContent = o.n;
    b.onclick = function () {
      ImgState.maxSide = o.v;
      ms.querySelectorAll('.chip').forEach(function (x) { x.classList.toggle('on', x === b); });
    };
    ms.appendChild(b);
  });
  var qs = $('opt-quality');
  [{ v: 0.6, n: '小' }, { v: 0.75, n: '中' }, { v: 0.85, n: '高' }, { v: 0.95, n: '极高' }].forEach(function (o) {
    var b = document.createElement('button');
    b.className = 'chip' + (Math.abs(ImgState.quality - o.v) < 0.01 ? ' on' : '');
    b.textContent = o.n;
    b.onclick = function () {
      ImgState.quality = o.v;
      qs.querySelectorAll('.chip').forEach(function (x) { x.classList.toggle('on', x === b); });
    };
    qs.appendChild(b);
  });
  var fs = $('opt-format');
  [{ v: 'image/jpeg', n: 'JPG' }, { v: 'image/png', n: 'PNG' }, { v: 'image/webp', n: 'WEBP' }].forEach(function (o) {
    var b = document.createElement('button');
    b.className = 'chip' + (ImgState.format === o.v ? ' on' : '');
    b.textContent = o.n;
    b.onclick = function () {
      ImgState.format = o.v;
      fs.querySelectorAll('.chip').forEach(function (x) { x.classList.toggle('on', x === b); });
    };
    fs.appendChild(b);
  });
})();

(function initCrop(){
  var box=$('opt-crop'); if(!box)return;
  [{v:0,n:'不裁'},{v:1,n:'1:1'},{v:4/3,n:'4:3'},{v:3/4,n:'3:4'},{v:16/9,n:'16:9'},{v:9/16,n:'9:16'}].forEach(function(o){
    var b=document.createElement('button');b.className='chip'+(ImgState.crop===o.v?' on':'');b.textContent=o.n;
    b.onclick=function(){ImgState.crop=o.v;box.querySelectorAll('.chip').forEach(function(x){x.classList.toggle('on',x===b);});};
    box.appendChild(b);
  });
})();
function refreshPicList() {
  renderFileList($('pic-list'), ImgState.files, function (i) {
    ImgState.files.splice(i, 1);
    refreshPicList();
  });
  $('btn-image').disabled = ImgState.files.length === 0;
}
$('img-input').onchange = function (e) {
  var fs = Array.prototype.slice.call(e.target.files || []);
  ImgState.files = ImgState.files.concat(fs);
  refreshPicList();
  $('img-result').classList.remove('on');
  e.target.value = '';
};

async function loadImage(file) {
  var img = await decodeImageFile(file);
  return { img: img, url: img._objectUrl || '' };
}

$('btn-image').onclick = async function () {
  if (!ImgState.files.length) { toast('先选图片'); return; }
  var btn = this; btn.disabled = true;
  $('img-result').classList.remove('on');
  var total = ImgState.files.length, before = 0,
      totalBytesIn = ImgState.files.reduce(function(a,f){return a+f.size;},0), out = [], zipEntries = [], failures = [];
  var wantW = parseInt($('img-width').value, 10) || 0;
  var wantH = parseInt($('img-height').value, 10) || 0;
  if (wantW > 8000 || wantH > 8000) { toast('指定尺寸太大了，请控制在 8000 以内'); btn.disabled=false; return; }
  if (total > 100 || totalBytesIn > 200*1024*1024) { toast('图片太多或总大小超过 200MB，请分批处理'); btn.disabled=false; return; }
  setProg($('img-prog'), 2);
  try {
    for (var i = 0; i < total; i++) {
      var f = ImgState.files[i]; before += f.size;
      $('img-status').textContent = '处理中 ' + (i + 1) + ' / ' + total;
      setProg($('img-prog'), 2 + (i / total) * 94);
      try {
        var obj = await loadImage(f);
        var dims = imageSize(obj.img), w = dims.w, h = dims.h;
        var sx = 0, sy = 0, sw = w, sh = h;
        if (ImgState.crop > 0) {
          if (w / h > ImgState.crop) { sw = Math.round(h * ImgState.crop); sx = Math.round((w - sw) / 2); }
          else { sh = Math.round(w / ImgState.crop); sy = Math.round((h - sh) / 2); }
        }
        var cw, ch;
        if (wantW && wantH) { cw = wantW; ch = wantH; }
        else if (wantW) { cw = wantW; ch = Math.max(1, Math.round(sh * wantW / sw)); }
        else if (wantH) { ch = wantH; cw = Math.max(1, Math.round(sw * wantH / sh)); }
        else {
          var scale = ImgState.maxSide > 0 ? Math.min(1, ImgState.maxSide / Math.max(sw, sh)) : 1;
          cw = Math.max(1, Math.round(sw * scale)); ch = Math.max(1, Math.round(sh * scale));
        }
        if (cw * ch > 24000000) throw new Error('输出尺寸太大，请调小一点');
        var canvas = document.createElement('canvas'); canvas.width = cw; canvas.height = ch;
        var ctx = canvas.getContext('2d'); ctx.imageSmoothingQuality = 'high';
        if (ImgState.format === 'image/jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cw, ch); }
        ctx.drawImage(obj.img, sx, sy, sw, sh, 0, 0, cw, ch);
        closeDecoded(obj.img);
        var blob = await canvasBlob(canvas, ImgState.format, ImgState.quality);
        var actualType = blob.type || ImgState.format;
        var ext = actualType === 'image/png' ? '.png' : actualType === 'image/webp' ? '.webp' : '.jpg';
        var base = f.name.replace(/\.[^.]+$/, '');
        var pattern = ($('img-rename').value || '{原名}_{序号}').trim();
        var nm = pattern.replace(/\{原名\}/g, base).replace(/\{序号\}/g, String(i + 1).padStart(2,'0'))
          .replace(/\{宽\}/g, cw).replace(/\{高\}/g, ch).replace(/\.[^.]+$/, '') + ext;
        out.push({ name: nm, size: blob.size, type: actualType });
        zipEntries.push({ name: nm, bytes: new Uint8Array(await blob.arrayBuffer()) });
      } catch (e) { failures.push(f.name + '：' + e.message); }
      await new Promise(function (r) { setTimeout(r, 0); });
    }
    if (!out.length) throw new Error(failures.join('；') || '没有处理成功');
    var names = uniqueNames(zipEntries.map(function(x){return x.name;}));
    zipEntries.forEach(function(x,i){x.name=names[i];out[i].name=names[i];});
    setProg($('img-prog'), 100);
    var after = out.reduce(function (a, b) { return a + b.size; }, 0);
    var blobOut, nameOut;
    if (out.length === 1) { blobOut = new Blob([zipEntries[0].bytes], { type: out[0].type }); nameOut = out[0].name; }
    else { blobOut = new Blob([zipStore(zipEntries)], { type: 'application/zip' }); nameOut = '处理图片_' + out.length + '张.zip'; }
    $('img-status').textContent = fmtSize(before) + ' → ' + fmtSize(after) + (failures.length ? '；' + failures.length + ' 张没成功：' + failures.join('；') : '');
    showResult($('img-result'), $('img-result-title'), $('img-result-name'), $('img-result-dl'), blobOut, nameOut, '处理完成', out.length === 1);
  } catch (err) {
    $('img-status').textContent = '失败：' + err.message;
    toast('处理失败：' + err.message);
  }
  hideProg($('img-prog')); btn.disabled = false;
};

/* =========================================================================
   证件照（完整原图抠人像 -> 预览即成品）
   ========================================================================= */
var SPECS = [
  { k: 'one', n: '一寸', w: 295, h: 413, sheet: 8 },
  { k: 'two', n: '二寸', w: 413, h: 579, sheet: 4 },
  { k: 's2', n: '小二寸', w: 413, h: 531, sheet: 4 },
  { k: 'b1', n: '大一寸', w: 390, h: 567, sheet: 4 },
  { k: 's1', n: '小一寸', w: 260, h: 378, sheet: 8 }
];
var BGS = [
  { k: 'blue', n: '蓝底', c: '#438EDB' },
  { k: 'white', n: '白底', c: '#FFFFFF' },
  { k: 'red', n: '红底', c: '#D8362F' },
  { k: 'gray', n: '灰底', c: '#E8E8E8' },
  { k: 'none', n: '原背景', c: null }
];
var PhotoState = {
  img: null, source: null, cutout: null, bbox: null, spec: 'one', bg: 'blue', tol: 34,
  userScale: 1, dx: 0, dy: 0, W: 0, H: 0, ready: false, failed: false, busy: false, fallback: false, fileName: ''
};
function specOf(k) { return SPECS.filter(function (x) { return x.k === k; })[0]; }
function bgOf(k) { return BGS.filter(function (x) { return x.k === k; })[0]; }

function floodReplace(canvas, tol, hex) {
  var w = canvas.width, h = canvas.height, ctx = canvas.getContext('2d');
  var id = ctx.getImageData(0, 0, w, h), d = id.data, src = new Uint8ClampedArray(d);
  var tr = parseInt(hex.substr(1,2),16), tg = parseInt(hex.substr(3,2),16), tb = parseInt(hex.substr(5,2),16);
  var bandH = Math.max(6, Math.round(h * 0.09)), buckets = {}, maxN = 0, maxKey = null;
  for (var yy = 0; yy < bandH; yy += 2) for (var xx = 0; xx < w; xx += 2) {
    var ii = (yy*w+xx)*4, key = (src[ii]>>4)*256+(src[ii+1]>>4)*16+(src[ii+2]>>4);
    var bk = buckets[key] || (buckets[key] = {n:0,r:0,g:0,b:0});
    bk.n++; bk.r += src[ii]; bk.g += src[ii+1]; bk.b += src[ii+2];
    if (bk.n > maxN) { maxN = bk.n; maxKey = key; }
  }
  var ref = buckets[maxKey], R=ref.r/ref.n, G=ref.g/ref.n, B=ref.b/ref.n;
  var vis = new Uint8Array(w*h), q = new Int32Array(w*h), qh=0, qt=0;
  function dist(i) {
    var dr=src[i]-R, dg=src[i+1]-G, db=src[i+2]-B;
    return Math.sqrt(dr*dr*0.30 + dg*dg*0.45 + db*db*0.25);
  }
  function push(x,y) {
    if (x<0||y<0||x>=w||y>=h) return;
    var p=y*w+x; if (vis[p] || dist(p*4) > tol*1.55) return;
    vis[p]=1; q[qt++]=p;
  }
  for (var x=0;x<w;x++){push(x,0);push(x,h-1);}
  for (var y=0;y<h;y++){push(0,y);push(w-1,y);}
  while(qh<qt){var p=q[qh++],px=p%w,py=(p-px)/w;push(px-1,py);push(px+1,py);push(px,py-1);push(px,py+1);}
  for (var j=0;j<w*h;j++) if (vis[j]) { d[j*4]=tr; d[j*4+1]=tg; d[j*4+2]=tb; d[j*4+3]=255; }
  ctx.putImageData(id,0,0);
}

function photoStatus(msg) { $('photo-status').textContent = msg || ''; }
function photoButtons() {
  var has = !!PhotoState.img;
  $('photo-auto').style.display = has ? 'block' : 'none';
  $('photo-change').style.display = has ? 'block' : 'none';
  $('photo-retry').style.display = has && (PhotoState.failed || PhotoState.fallback) ? 'block' : 'none';
  $('photo-fallback-row').style.display = has && PhotoState.fallback ? 'grid' : 'none';
  $('btn-photo').disabled = !has || PhotoState.busy || (!PhotoState.ready && !PhotoState.fallback && !!bgOf(PhotoState.bg).c);
  $('btn-photo').textContent = PhotoState.busy ? '正在识别人像…' : '生成证件照';
}
(function initPhoto() {
  var sp = $('opt-spec'), bp = $('opt-bg'), tp = $('opt-tol');
  SPECS.forEach(function(o){
    var b=document.createElement('button'); b.className='chip'+(PhotoState.spec===o.k?' on':''); b.textContent=o.n;
    b.onclick=function(){PhotoState.spec=o.k;sp.querySelectorAll('.chip').forEach(function(x){x.classList.toggle('on',x===b);});drawPhoto();};
    sp.appendChild(b);
  });
  BGS.forEach(function(o){
    var b=document.createElement('button'); b.className='chip'+(PhotoState.bg===o.k?' on':''); b.textContent=o.n;
    b.onclick=function(){PhotoState.bg=o.k;bp.querySelectorAll('.chip').forEach(function(x){x.classList.toggle('on',x===b);});photoButtons();drawPhoto();};
    bp.appendChild(b);
  });
  [{v:22,n:'小'},{v:34,n:'中'},{v:50,n:'大'}].forEach(function(o){
    var b=document.createElement('button'); b.className='chip'+(PhotoState.tol===o.v?' on':''); b.textContent=o.n;
    b.onclick=function(){PhotoState.tol=o.v;tp.querySelectorAll('.chip').forEach(function(x){x.classList.toggle('on',x===b);});};
    tp.appendChild(b);
  });
})();

function photoTransform(W,H) {
  var src = PhotoState.source; if (!src) return null;
  var bg = bgOf(PhotoState.bg);
  if (!bg.c || !PhotoState.cutout || !PhotoState.bbox) {
    var k0 = Math.max(W/src.width, H/src.height) * PhotoState.userScale;
    return { k:k0, x:(W-src.width*k0)/2 + PhotoState.dx*W, y:(H-src.height*k0)/2 + PhotoState.dy*H };
  }
  var bb = PhotoState.bbox;
  var k = Math.min((W*0.94)/bb.w, (H*0.92)/bb.h);
  // 全身照按肩宽取景，避免人物缩得太小；头顶仍留空
  if (bb.h > bb.w * 2.15) k = (W*0.88)/bb.w;
  k *= PhotoState.userScale;
  return {
    k:k,
    x: W/2 - (bb.x + bb.w/2)*k + PhotoState.dx*W,
    y: H*0.055 - bb.y*k + PhotoState.dy*H
  };
}
function drawPhotoCanvas(ctx,W,H) {
  var bg = bgOf(PhotoState.bg), src = PhotoState.source;
  ctx.fillStyle = bg.c || '#FFFFFF'; ctx.fillRect(0,0,W,H);
  if (!src) return;
  var t = photoTransform(W,H);
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  var layer = (bg.c && PhotoState.cutout) ? PhotoState.cutout : src;
  ctx.drawImage(layer, t.x, t.y, src.width*t.k, src.height*t.k);
}
function drawPhoto() {
  var stage=$('photo-stage'), c=$('photo-canvas');
  if (!PhotoState.img || stage.style.display==='none') return;
  var W=(stage.parentElement?stage.parentElement.clientWidth-28:stage.clientWidth); if(!W) return;
  var sp=specOf(PhotoState.spec), H=Math.round(W*sp.h/sp.w);
  var maxH=Math.min(Math.round(window.innerHeight*0.48),460);
  if(H>maxH){H=maxH;W=Math.round(H*sp.w/sp.h);}
  var dpr=Math.min(2,window.devicePixelRatio||1);
  c.width=Math.round(W*dpr); c.height=Math.round(H*dpr);
  c.style.width=W+'px'; c.style.height=H+'px'; c.style.margin='0 auto';
  PhotoState.W=W; PhotoState.H=H; stage.style.width=W+'px'; stage.style.marginLeft='auto'; stage.style.marginRight='auto';
  var ctx=c.getContext('2d'); ctx.setTransform(dpr,0,0,dpr,0,0);
  drawPhotoCanvas(ctx,W,H);
}
function autoPhoto() {
  PhotoState.userScale=1; PhotoState.dx=0; PhotoState.dy=0; $('photo-zoom').value=100; drawPhoto();
}
$('photo-auto').onclick=function(){autoPhoto();toast('已按人像自动对位');};
$('photo-zoom').oninput=function(){PhotoState.userScale=(+this.value)/100;drawPhoto();};

var SEG_BASE = CDN + '@mediapipe/selfie_segmentation@0.1.1675465747/';
var segReady=null, segObj=null, segQueue=Promise.resolve();
function ensureSeg() {
  if (segReady) return segReady;
  segReady = loadScript(SEG_BASE+'selfie_segmentation.js').then(function(){
    if (!window.SelfieSegmentation) throw new Error('人像组件没加载完整');
    if (!segObj) {
      segObj = new SelfieSegmentation({ locateFile:function(f){return SEG_BASE+f;} });
      segObj.setOptions({ modelSelection:0 });
    }
    return segObj;
  }).catch(function(e){ segReady=null; throw e; });
  return segReady;
}
function refineMask(maskCanvas) {
  var w=maskCanvas.width,h=maskCanvas.height,n=w*h,ctx=maskCanvas.getContext('2d');
  var id=ctx.getImageData(0,0,w,h),d=id.data,alpha=new Float32Array(n);
  for(var i=0;i<n;i++) alpha[i]=d[i*4+3]/255;
  // 连通域：保留最大主体和与主体相近的大块，去背景碎点
  var lab=new Int32Array(n),sizes=[0],cur=0,q=new Int32Array(n);
  for(i=0;i<n;i++){
    if(lab[i]||alpha[i]<0.28)continue;
    cur++;var head=0,tail=0,cnt=0;q[tail++]=i;lab[i]=cur;
    while(head<tail){var p=q[head++];cnt++;var x=p%w,y=(p/w)|0,nb;
      if(x>0&&!lab[nb=p-1]&&alpha[nb]>=0.28){lab[nb]=cur;q[tail++]=nb;}
      if(x<w-1&&!lab[nb=p+1]&&alpha[nb]>=0.28){lab[nb]=cur;q[tail++]=nb;}
      if(y>0&&!lab[nb=p-w]&&alpha[nb]>=0.28){lab[nb]=cur;q[tail++]=nb;}
      if(y<h-1&&!lab[nb=p+w]&&alpha[nb]>=0.28){lab[nb]=cur;q[tail++]=nb;}
    } sizes[cur]=cnt;
  }
  if(!cur) return null;
  var max=0,maxi=1;for(var k=1;k<=cur;k++)if(sizes[k]>max){max=sizes[k];maxi=k;}
  if(max<n*0.015) return null;
  var keep=new Uint8Array(cur+1);keep[maxi]=1;
  for(k=1;k<=cur;k++) if(sizes[k]>=max*0.12) keep[k]=1;
  // 填内部小洞：从边界泛洪背景，未到达的低alpha区视为洞
  var outside=new Uint8Array(n),qh=0,qt=0;
  function pushOut(p){if(p<0||p>=n||outside[p]||alpha[p]>=0.45)return;outside[p]=1;q[qt++]=p;}
  for(var x=0;x<w;x++){pushOut(x);pushOut((h-1)*w+x);}
  for(var y=0;y<h;y++){pushOut(y*w);pushOut(y*w+w-1);}
  while(qh<qt){var pp=q[qh++],px=pp%w,py=(pp/w)|0;if(px>0)pushOut(pp-1);if(px<w-1)pushOut(pp+1);if(py>0)pushOut(pp-w);if(py<h-1)pushOut(pp+w);}
  for(i=0;i<n;i++){
    var a=alpha[i];
    if(lab[i]&&!keep[lab[i]]) a=0;
    if(!outside[i]&&a<0.45) a=Math.max(a,0.92);
    // 平滑曲线 + 轻微收缩，压光晕但保留头发半透明
    var t=Math.max(0,Math.min(1,(a-0.34)/0.42));
    a=t*t*(3-2*t);
    d[i*4]=d[i*4+1]=d[i*4+2]=255;d[i*4+3]=Math.round(a*255);
  }
  ctx.putImageData(id,0,0);
  return maskCanvas;
}
function makeCutout(source,mask) {
  var w=source.width,h=source.height;
  var maskBig=document.createElement('canvas');maskBig.width=w;maskBig.height=h;
  var mc=maskBig.getContext('2d');mc.imageSmoothingEnabled=true;mc.imageSmoothingQuality='high';
  try{mc.filter='blur(1px)';}catch(e){}
  mc.drawImage(mask,0,0,w,h);
  try{mc.filter='none';}catch(e){}
  var out=document.createElement('canvas');out.width=w;out.height=h;
  var ctx=out.getContext('2d');ctx.drawImage(source,0,0);
  var id=ctx.getImageData(0,0,w,h),d=id.data;
  var md=mc.getImageData(0,0,w,h).data;
  // 估计原背景色，边缘去色边（unmultiply）
  var br=0,bgc=0,bb=0,bc=0;
  for(var x=0;x<w;x+=Math.max(1,(w/80)|0)){var ii=x*4;br+=d[ii];bgc+=d[ii+1];bb+=d[ii+2];bc++;}
  br/=bc;bgc/=bc;bb/=bc;
  var minx=w,miny=h,maxx=-1,maxy=-1;
  for(var i=0;i<w*h;i++){
    var a=md[i*4+3]/255;
    if(a>0.04&&a<0.96){
      var inv=1/Math.max(a,0.18);
      d[i*4]=Math.max(0,Math.min(255,(d[i*4]-(1-a)*br)*inv));
      d[i*4+1]=Math.max(0,Math.min(255,(d[i*4+1]-(1-a)*bgc)*inv));
      d[i*4+2]=Math.max(0,Math.min(255,(d[i*4+2]-(1-a)*bb)*inv));
    }
    d[i*4+3]=Math.round(a*255);
    if(a>0.42){var px=i%w,py=(i/w)|0;if(px<minx)minx=px;if(px>maxx)maxx=px;if(py<miny)miny=py;if(py>maxy)maxy=py;}
  }
  ctx.putImageData(id,0,0);
  if(maxx<0) return null;
  return {canvas:out,bbox:{x:minx,y:miny,w:maxx-minx+1,h:maxy-miny+1}};
}
function segmentPhoto(source) {
  var run=function(){
    return ensureSeg().then(function(seg){
      return new Promise(function(resolve,reject){
        var done=false;
        var tm=setTimeout(function(){if(!done){done=true;reject(new Error('人像识别超时'));}},60000);
        seg.onResults(function(r){
          if(done)return;done=true;clearTimeout(tm);
          try{
            var m=r.segmentationMask,c=document.createElement('canvas');
            c.width=m.width;c.height=m.height;
            if(m.data)c.getContext('2d').putImageData(m,0,0);else c.getContext('2d').drawImage(m,0,0);
            var refined=refineMask(c);
            if(!refined)reject(new Error('没识别到清楚的人像，请换正面、光线均匀的照片'));
            else resolve(refined);
          }catch(e){reject(e);}
        });
        // 模型输入压到长边1024，手机更快，蒙版再放大精修
        var input=source;
        if(Math.max(source.width,source.height)>1024){
          var k=1024/Math.max(source.width,source.height);
          input=document.createElement('canvas');input.width=Math.round(source.width*k);input.height=Math.round(source.height*k);
          input.getContext('2d').drawImage(source,0,0,input.width,input.height);
        }
        try{seg.send({image:input});}catch(e){if(!done){done=true;clearTimeout(tm);reject(e);}}
      });
    });
  };
  segQueue=segQueue.then(run,run);
  return segQueue;
}
async function preparePhoto() {
  if(!PhotoState.source)return;
  PhotoState.busy=true;PhotoState.ready=false;PhotoState.failed=false;PhotoState.fallback=false;photoButtons();
  photoStatus('正在手机本地识别人像，首次要下载模型，请稍等…');
  var token=PhotoState.token;
  try{
    var mask=await segmentPhoto(PhotoState.source);
    if(token!==PhotoState.token)return;
    var made=makeCutout(PhotoState.source,mask);
    if(!made)throw new Error('没识别到清楚的人像');
    PhotoState.cutout=made.canvas;PhotoState.bbox=made.bbox;PhotoState.ready=true;
    autoPhoto();photoStatus('人像已抠好，预览就是生成效果。可拖动或调大小。');
  }catch(e){
    if(token!==PhotoState.token)return;
    PhotoState.failed=true;PhotoState.fallback=true;
    photoStatus('人像识别没成功：'+e.message+'。可点“重新识别”；现在生成会用颜色备用办法，纯色墙面才稳。');
    drawPhoto();
  }finally{
    if(token===PhotoState.token){PhotoState.busy=false;photoButtons();}
  }
}
$('photo-retry').onclick=function(){preparePhoto();};
$('photo-input').onchange=async function(e){
  var f=e.target.files&&e.target.files[0];e.target.value='';if(!f)return;
  try{
    photoStatus('正在读取照片…');
    var decoded=await decodeImageFile(f),dims=imageSize(decoded);
    if(Math.max(dims.w,dims.h)<240)throw new Error('照片太小，证件照会糊，请换原图');
    var k=Math.min(1,1800/Math.max(dims.w,dims.h));
    var source=document.createElement('canvas');
    source.width=Math.max(1,Math.round(dims.w*k));source.height=Math.max(1,Math.round(dims.h*k));
    var ctx=source.getContext('2d');ctx.imageSmoothingQuality='high';ctx.drawImage(decoded,0,0,source.width,source.height);
    closeDecoded(decoded);
    PhotoState.img=source;PhotoState.source=source;PhotoState.cutout=null;PhotoState.bbox=null;
    PhotoState.fileName=f.name;PhotoState.token=(PhotoState.token||0)+1;
    $('photo-pick').style.display='none';$('photo-stage').style.display='block';
    $('photo-result').classList.remove('on');autoPhoto();photoButtons();
    preparePhoto();
  }catch(err){toast(err.message);photoStatus(err.message);}
};
(function bindPhotoDrag(){
  var c=$('photo-canvas'),pointers=new Map(),last=null,lastDist=0;
  c.addEventListener('pointerdown',function(e){
    if(!PhotoState.img)return;pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    last={x:e.clientX,y:e.clientY};
    if(pointers.size===2){var a=[...pointers.values()];lastDist=Math.hypot(a[0].x-a[1].x,a[0].y-a[1].y);}
    try{c.setPointerCapture(e.pointerId);}catch(err){}e.preventDefault();
  });
  c.addEventListener('pointermove',function(e){
    if(!pointers.has(e.pointerId))return;pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(pointers.size===2){
      var a=[...pointers.values()],dist=Math.hypot(a[0].x-a[1].x,a[0].y-a[1].y);
      if(lastDist>0){PhotoState.userScale=Math.max(0.45,Math.min(2.2,PhotoState.userScale*dist/lastDist));$('photo-zoom').value=Math.round(PhotoState.userScale*100);}
      lastDist=dist;
    }else if(last){
      PhotoState.dx+=(e.clientX-last.x)/(PhotoState.W||300);
      PhotoState.dy+=(e.clientY-last.y)/(PhotoState.H||400);
      PhotoState.dx=Math.max(-0.8,Math.min(0.8,PhotoState.dx));
      PhotoState.dy=Math.max(-0.8,Math.min(0.8,PhotoState.dy));
      last={x:e.clientX,y:e.clientY};
    }
    drawPhoto();e.preventDefault();
  });
  function end(e){pointers.delete(e.pointerId);last=null;lastDist=0;}
  c.addEventListener('pointerup',end);c.addEventListener('pointercancel',end);
})();
window.addEventListener('resize',function(){
  if($('photo-stage').style.display!=='none'&&PhotoState.img)drawPhoto();
  if($('erase-stage').style.display!=='none'&&EraseState.base)eraseRedraw();
});
$('photo-change').onclick=function(){$('photo-input').click();};
function buildSheet(photo,sp){
  var PW=1795,PH=1205,pad=42,gap=16,c=document.createElement('canvas');c.width=PW;c.height=PH;
  var ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,PW,PH);ctx.imageSmoothingQuality='high';
  var maxCols=Math.max(1,Math.floor((PW-pad*2+gap)/(sp.w+gap)));
  var maxRows=Math.max(1,Math.floor((PH-pad*2+gap)/(sp.h+gap)));
  var cols=Math.min(maxCols,sp.sheet),rows=Math.ceil(sp.sheet/cols);
  for(var cc=cols;cc>=1;cc--){var rr=Math.ceil(sp.sheet/cc);if(sp.sheet%cc===0&&rr<=maxRows){cols=cc;rows=rr;break;}}
  var total=Math.min(sp.sheet,cols*rows),totalH=rows*sp.h+(rows-1)*gap,y0=(PH-totalH)/2,n=0;
  for(var r=0;r<rows&&n<total;r++){
    var inRow=Math.min(cols,total-n),rowW=inRow*sp.w+(inRow-1)*gap,x0=(PW-rowW)/2;
    for(var i=0;i<inRow;i++){var x=x0+i*(sp.w+gap),y=y0+r*(sp.h+gap);
      ctx.drawImage(photo,x,y,sp.w,sp.h);ctx.strokeStyle='rgba(0,0,0,.18)';ctx.strokeRect(x+0.5,y+0.5,sp.w-1,sp.h-1);n++;}
  }
  return c;
}
$('btn-photo').onclick=async function(){
  if(!PhotoState.img){toast('先选一张照片');return;}
  var bg=bgOf(PhotoState.bg);
  if(bg.c&&!PhotoState.ready&&!PhotoState.fallback){toast('人像还在识别，等好了再生成');return;}
  var btn=this;btn.disabled=true;
  try{
    var sp=specOf(PhotoState.spec),scale=3;
    var big=document.createElement('canvas');big.width=sp.w*scale;big.height=sp.h*scale;
    drawPhotoCanvas(big.getContext('2d'),big.width,big.height);
    if(bg.c&&!PhotoState.ready&&PhotoState.fallback)floodReplace(big,PhotoState.tol,bg.c);
    var out=document.createElement('canvas');out.width=sp.w;out.height=sp.h;
    var octx=out.getContext('2d');octx.imageSmoothingQuality='high';octx.drawImage(big,0,0,sp.w,sp.h);
    var sheet=buildSheet(out,sp),name='证件照_'+sp.n;
    var b1=await canvasBlob(out,'image/jpeg',0.96),b2=await canvasBlob(sheet,'image/jpeg',0.94);
    $('photo-result-title').textContent='生成完成';
    $('photo-result-name').textContent=name+'.jpg · '+sp.w+'×'+sp.h+' · '+fmtSize(b1.size);
    $('photo-sheet-name').textContent='6寸相纸排版（可直接打印）· '+fmtSize(b2.size);
    $('photo-result-dl').onclick=function(){saveBlob(b1,name+'.jpg');};
    $('photo-sheet-dl').onclick=function(){saveBlob(b2,name+'_6寸排版.jpg');};
    [['photo-thumb',b1],['photo-sheet-thumb',b2]].forEach(function(pair){
      var img=$(pair[0]);if(img.dataset.url)URL.revokeObjectURL(img.dataset.url);
      var u=URL.createObjectURL(pair[1]);img.src=u;img.dataset.url=u;img.style.display='block';
    });
    var oldShare=$('photo-result').querySelector('.dl-share');if(oldShare)oldShare.remove();
    addDlHint($('photo-result'),b1,name+'.jpg',true);
    $('photo-result').classList.add('on');
    photoStatus(PhotoState.ready?'已按预览效果生成。':'已用颜色备用办法生成，边缘请放大检查。');
    setTimeout(function(){try{$('photo-result').scrollIntoView({block:'center',behavior:'smooth'});}catch(e){}},60);
  }catch(e){photoStatus('生成失败：'+e.message);toast('生成失败：'+e.message);}
  btn.disabled=false;photoButtons();
};

/* =========================================================================
   去水印（缩放平移 + 涂抹/框选 + 历史）
   ========================================================================= */
var EraseState={base:null,original:null,brush:36,actions:[],redoActions:[],history:[],redoHistory:[],mode:'brush',view:{scale:1,tx:0,ty:0},compare:false,fileName:''};
function eraseStageSize(){var st=$('erase-stage');return{w:st.clientWidth,h:st.clientHeight};}
function eraseFit(){
  if(!EraseState.base)return;var st=$('erase-stage');st.style.height=Math.max(260,Math.min(window.innerHeight*0.56,st.clientWidth*EraseState.base.height/EraseState.base.width))+'px';var s=eraseStageSize();
  var scale=Math.min(s.w/EraseState.base.width,s.h/EraseState.base.height);
  EraseState.view={scale:scale,tx:(s.w-EraseState.base.width*scale)/2,ty:(s.h-EraseState.base.height*scale)/2};
  eraseRedraw();
}
function eraseZoom(factor,cx,cy){
  if(!EraseState.base)return;var s=eraseStageSize();cx=cx==null?s.w/2:cx;cy=cy==null?s.h/2:cy;
  var v=EraseState.view,fit=Math.min(s.w/EraseState.base.width,s.h/EraseState.base.height);
  var next=Math.max(fit*0.7,Math.min(fit*8,v.scale*factor)),ratio=next/v.scale;
  v.tx=cx-(cx-v.tx)*ratio;v.ty=cy-(cy-v.ty)*ratio;v.scale=next;eraseRedraw();
}
function eraseRedraw(){
  var c=$('erase-canvas'),ov=$('erase-overlay'),st=$('erase-stage');
  if(!EraseState.base||st.style.display==='none')return;
  var s=eraseStageSize();if(!s.w||!s.h)return;
  var dpr=Math.min(2,window.devicePixelRatio||1);
  [c,ov].forEach(function(cv){cv.width=Math.round(s.w*dpr);cv.height=Math.round(s.h*dpr);});
  var ctx=c.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);
  ctx.fillStyle='#DDDAD2';ctx.fillRect(0,0,s.w,s.h);
  var v=EraseState.view,img=EraseState.compare&&EraseState.original?EraseState.original:EraseState.base;
  ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
  ctx.drawImage(img,v.tx,v.ty,img.width*v.scale,img.height*v.scale);
  var o=ov.getContext('2d');o.setTransform(dpr,0,0,dpr,0,0);o.clearRect(0,0,s.w,s.h);
  o.translate(v.tx,v.ty);o.scale(v.scale,v.scale);
  o.fillStyle='rgba(216,54,47,.45)';o.strokeStyle='rgba(216,54,47,.55)';o.lineCap='round';o.lineJoin='round';
  EraseState.actions.forEach(function(a){
    if(a.type==='rect'){o.fillRect(a.x,a.y,a.w,a.h);return;}
    o.lineWidth=a.w;o.beginPath();
    a.pts.forEach(function(p,i){if(i===0)o.moveTo(p.x,p.y);else o.lineTo(p.x,p.y);});
    if(a.pts.length===1){o.arc(a.pts[0].x,a.pts[0].y,a.w/2,0,6.2832);o.fill();}else o.stroke();
  });
  var fit=Math.min(s.w/EraseState.base.width,s.h/EraseState.base.height);
  $('erase-zoom-label').textContent=Math.round(v.scale/fit*100)+'%';
  $('erase-undo').disabled=!EraseState.actions.length&&!EraseState.history.length;
  $('erase-redo').disabled=!EraseState.redoActions.length&&!EraseState.redoHistory.length;
}
function drawErase(){eraseRedraw();}
function erasePoint(e){
  var r=$('erase-stage').getBoundingClientRect(),v=EraseState.view;
  return {sx:e.clientX-r.left,sy:e.clientY-r.top,x:(e.clientX-r.left-v.tx)/v.scale,y:(e.clientY-r.top-v.ty)/v.scale};
}
function setEraseMode(m){
  EraseState.mode=m;
  $('opt-gesture').querySelectorAll('.chip').forEach(function(b){b.classList.toggle('on',b.dataset.m===m);});
  $('erase-stage').style.cursor=m==='move'?'grab':'crosshair';
}
(function initEraseTools(){
  var box=$('opt-gesture');
  [['brush','涂抹'],['rect','框选'],['move','移动']].forEach(function(o){
    var b=document.createElement('button');b.className='chip'+(o[0]==='brush'?' on':'');b.dataset.m=o[0];b.textContent=o[1];
    b.onclick=function(){setEraseMode(o[0]);};box.appendChild(b);
  });
  function brushUi(){var v=+$('erase-brush').value;EraseState.brush=v;$('erase-brush-label').textContent=v;
    var d=Math.max(6,Math.min(34,v*0.55));$('erase-brush-dot').style.width=d+'px';$('erase-brush-dot').style.height=d+'px';}
  $('erase-brush').oninput=brushUi;brushUi();
  $('erase-zoom-in').onclick=function(){eraseZoom(1.35);};
  $('erase-zoom-out').onclick=function(){eraseZoom(1/1.35);};
  $('erase-fit').onclick=eraseFit;
  var cmp=$('erase-compare');
  function cmpOn(e){if(e)e.preventDefault();EraseState.compare=true;eraseRedraw();}
  function cmpOff(){EraseState.compare=false;eraseRedraw();}
  cmp.addEventListener('pointerdown',cmpOn);cmp.addEventListener('pointerup',cmpOff);cmp.addEventListener('pointercancel',cmpOff);cmp.addEventListener('pointerleave',cmpOff);
})();
(function bindErase(){
  var st=$('erase-stage'),pointers=new Map(),cur=null,pan=null,pinch=null,raf=0;
  function schedule(){if(!raf)raf=requestAnimationFrame(function(){raf=0;eraseRedraw();});}
  function showRing(p){
    var ring=$('erase-ring'),mag=$('erase-mag');
    if(EraseState.mode!=='brush'){ring.style.display='none';mag.style.display='none';return;}
    ring.style.display='block';ring.style.left=p.sx+'px';ring.style.top=p.sy+'px';
    ring.style.width=ring.style.height=EraseState.brush+'px';
    var s=eraseStageSize(),mx=Math.max(4,Math.min(s.w-116,p.sx-56)),my=p.sy>150?p.sy-142:p.sy+34;
    mag.style.display='block';mag.style.left=mx+'px';mag.style.top=my+'px';
    var mc=$('erase-mag-canvas').getContext('2d'),v=EraseState.view,zoom=2.4;
    mc.fillStyle='#fff';mc.fillRect(0,0,112,112);
    mc.save();mc.translate(56,56);mc.scale(v.scale*zoom,v.scale*zoom);mc.translate(-p.x,-p.y);
    mc.drawImage(EraseState.base,0,0);mc.restore();
    mc.strokeStyle='rgba(216,54,47,.9)';mc.lineWidth=2;mc.beginPath();mc.arc(56,56,EraseState.brush*zoom/2,0,6.2832);mc.stroke();
  }
  function hideRing(){$('erase-ring').style.display='none';$('erase-mag').style.display='none';}
  st.addEventListener('pointerdown',function(e){
    if(!EraseState.base)return;
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    try{st.setPointerCapture(e.pointerId);}catch(err){}
    if(pointers.size===2){
      if(cur&&cur.pts&&cur.pts.length<2){EraseState.actions.pop();}
      cur=null;hideRing();
      var a=[...pointers.values()];pinch={dist:Math.hypot(a[0].x-a[1].x,a[0].y-a[1].y),cx:(a[0].x+a[1].x)/2,cy:(a[0].y+a[1].y)/2};
      e.preventDefault();return;
    }
    var p=erasePoint(e);
    if(EraseState.mode==='move'){pan={x:e.clientX,y:e.clientY,tx:EraseState.view.tx,ty:EraseState.view.ty};}
    else if(EraseState.mode==='rect'){cur={type:'rect',x:p.x,y:p.y,w:0,h:0,x0:p.x,y0:p.y};EraseState.actions.push(cur);EraseState.redoActions=[];}
    else{cur={type:'brush',w:EraseState.brush/EraseState.view.scale,pts:[{x:p.x,y:p.y}]};EraseState.actions.push(cur);EraseState.redoActions=[];showRing(p);}
    schedule();e.preventDefault();
  });
  st.addEventListener('pointermove',function(e){
    if(!pointers.has(e.pointerId))return;pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(pointers.size===2&&pinch){
      var a=[...pointers.values()],dist=Math.hypot(a[0].x-a[1].x,a[0].y-a[1].y);
      var r=st.getBoundingClientRect(),cx=(a[0].x+a[1].x)/2-r.left,cy=(a[0].y+a[1].y)/2-r.top;
      if(pinch.dist>0)eraseZoom(dist/pinch.dist,cx,cy);
      EraseState.view.tx+=cx-(pinch.cx-r.left);EraseState.view.ty+=cy-(pinch.cy-r.top);
      pinch={dist:dist,cx:(a[0].x+a[1].x)/2,cy:(a[0].y+a[1].y)/2};schedule();e.preventDefault();return;
    }
    var p=erasePoint(e);
    if(pan){EraseState.view.tx=pan.tx+e.clientX-pan.x;EraseState.view.ty=pan.ty+e.clientY-pan.y;}
    else if(cur&&cur.type==='rect'){cur.x=Math.min(cur.x0,p.x);cur.y=Math.min(cur.y0,p.y);cur.w=Math.abs(p.x-cur.x0);cur.h=Math.abs(p.y-cur.y0);}
    else if(cur&&cur.type==='brush'){
      var last=cur.pts[cur.pts.length-1];
      if(Math.hypot(p.x-last.x,p.y-last.y)>cur.w*0.12)cur.pts.push({x:p.x,y:p.y});
      showRing(p);
    }
    schedule();e.preventDefault();
  });
  function end(e){
    pointers.delete(e.pointerId);
    if(cur&&cur.type==='rect'&&(cur.w<3||cur.h<3)){EraseState.actions.pop();}
    cur=null;pan=null;pinch=null;hideRing();schedule();
  }
  st.addEventListener('pointerup',end);st.addEventListener('pointercancel',end);
})();
$('erase-undo').onclick=function(){
  if(EraseState.actions.length)EraseState.redoActions.push(EraseState.actions.pop());
  else if(EraseState.history.length){EraseState.redoHistory.push(EraseState.base);EraseState.base=EraseState.history.pop();$('erase-status').textContent='已撤销上一次处理。';}
  eraseRedraw();
};
$('erase-redo').onclick=function(){
  if(EraseState.redoActions.length)EraseState.actions.push(EraseState.redoActions.pop());
  else if(EraseState.redoHistory.length){EraseState.history.push(EraseState.base);EraseState.base=EraseState.redoHistory.pop();}
  eraseRedraw();
};
$('erase-reset').onclick=function(){EraseState.actions=[];EraseState.redoActions=[];eraseRedraw();};
$('erase-restore').onclick=function(){
  if(!EraseState.original)return;
  EraseState.history.push(EraseState.base);EraseState.base=cloneCanvas(EraseState.original);
  EraseState.actions=[];EraseState.redoActions=[];EraseState.redoHistory=[];
  $('erase-status').textContent='已恢复原图。';eraseRedraw();
};
function cloneCanvas(c){var o=document.createElement('canvas');o.width=c.width;o.height=c.height;o.getContext('2d').drawImage(c,0,0);return o;}
$('erase-change').onclick=function(){$('erase-input').click();};
$('erase-input').onchange=async function(e){
  var f=e.target.files&&e.target.files[0];e.target.value='';if(!f)return;
  try{
    $('erase-status').textContent='正在读取图片…';
    var decoded=await decodeImageFile(f),dims=imageSize(decoded);
    var k=Math.min(1,2400/Math.max(dims.w,dims.h));
    var base=document.createElement('canvas');base.width=Math.max(1,Math.round(dims.w*k));base.height=Math.max(1,Math.round(dims.h*k));
    var ctx=base.getContext('2d');ctx.imageSmoothingQuality='high';ctx.drawImage(decoded,0,0,base.width,base.height);
    closeDecoded(decoded);
    EraseState.base=base;EraseState.original=cloneCanvas(base);EraseState.fileName=f.name;
    EraseState.actions=[];EraseState.redoActions=[];EraseState.history=[];EraseState.redoHistory=[];
    $('erase-stage').style.display='block';$('erase-tools').style.display='block';$('erase-pick').style.display='none';
    $('btn-erase').disabled=false;$('erase-result').classList.remove('on');
    requestAnimationFrame(function(){eraseFit();});
    $('erase-status').textContent='涂抹或框选要去掉的地方；双指可缩放，移动模式可拖动画布。';
  }catch(err){toast(err.message);$('erase-status').textContent=err.message;}
};
function stamp(cx,cy,r,w,h,mask){
  var x0=Math.max(0,Math.floor(cx-r)),x1=Math.min(w-1,Math.ceil(cx+r));
  var y0=Math.max(0,Math.floor(cy-r)),y1=Math.min(h-1,Math.ceil(cy+r)),r2=r*r;
  for(var y=y0;y<=y1;y++)for(var x=x0;x<=x1;x++){var dx=x-cx,dy=y-cy;if(dx*dx+dy*dy<=r2)mask[y*w+x]=1;}
}
function inpaint(id,mask,w,h){
  var d=id.data,n=w*h,unknown=0,i;
  for(i=0;i<n;i++)if(mask[i])unknown++;
  if(!unknown)return;
  if(unknown>n*0.65)throw new Error('涂选面积太大了，周围没有足够画面可补，请分小块处理');
  var dist=new Int32Array(n).fill(-1),q=new Int32Array(n),qh=0,qt=0;
  for(i=0;i<n;i++)if(!mask[i]){dist[i]=0;q[qt++]=i;}
  while(qh<qt){var p=q[qh++],x=p%w,y=(p/w)|0;
    [[1,0],[-1,0],[0,1],[0,-1]].forEach(function(dir){
      var nx=x+dir[0],ny=y+dir[1];if(nx<0||ny<0||nx>=w||ny>=h)return;
      var np=ny*w+nx;if(dist[np]<0){dist[np]=dist[p]+1;q[qt++]=np;}
    });
  }
  var order=[];for(i=0;i<n;i++)if(mask[i])order.push(i);
  order.sort(function(a,b){return dist[a]-dist[b];});
  // 先由近到远补，再做带边界权重的扩散，保留渐变而不是一团糊色
  order.forEach(function(p){
    var x=p%w,y=(p/w)|0,r=0,g=0,b=0,ws=0;
    for(var dy=-2;dy<=2;dy++)for(var dx=-2;dx<=2;dx++){
      var nx=x+dx,ny=y+dy;if(nx<0||ny<0||nx>=w||ny>=h)continue;
      var np=ny*w+nx;if(dist[np]>=dist[p])continue;
      var weight=1/(1+Math.abs(dx)+Math.abs(dy));
      r+=d[np*4]*weight;g+=d[np*4+1]*weight;b+=d[np*4+2]*weight;ws+=weight;
    }
    if(ws){d[p*4]=r/ws;d[p*4+1]=g/ws;d[p*4+2]=b/ws;}
  });
  var passes=unknown>250000?18:42;
  for(var pass=0;pass<passes;pass++){
    var copy=new Uint8ClampedArray(d);
    for(var oi=0;oi<order.length;oi++){
      var pp=order[oi],xx=pp%w,yy=(pp/w)|0,rr=0,gg=0,bb=0,cc=0;
      [[1,0],[-1,0],[0,1],[0,-1]].forEach(function(dir){
        var nx=xx+dir[0],ny=yy+dir[1];if(nx<0||ny<0||nx>=w||ny>=h)return;
        var np=ny*w+nx;rr+=copy[np*4];gg+=copy[np*4+1];bb+=copy[np*4+2];cc++;
      });
      var blend=dist[pp]<=2?0.35:0.72;
      d[pp*4]=copy[pp*4]*(1-blend)+(rr/cc)*blend;
      d[pp*4+1]=copy[pp*4+1]*(1-blend)+(gg/cc)*blend;
      d[pp*4+2]=copy[pp*4+2]*(1-blend)+(bb/cc)*blend;
    }
  }
}
$('btn-erase').onclick=async function(){
  if(!EraseState.base||!EraseState.actions.length){toast('先涂抹或框选要去掉的地方');return;}
  var btn=this;btn.disabled=true;$('erase-status').textContent='正在用周围画面补齐…';
  await new Promise(function(r){setTimeout(r,30);});
  try{
    var base=EraseState.base,w=base.width,h=base.height,out=cloneCanvas(base),ctx=out.getContext('2d');
    var id=ctx.getImageData(0,0,w,h),mask=new Uint8Array(w*h);
    EraseState.actions.forEach(function(a){
      if(a.type==='rect'){
        var x0=Math.max(0,Math.floor(a.x)),y0=Math.max(0,Math.floor(a.y));
        var x1=Math.min(w-1,Math.ceil(a.x+a.w)),y1=Math.min(h-1,Math.ceil(a.y+a.h));
        for(var y=y0;y<=y1;y++)for(var x=x0;x<=x1;x++)mask[y*w+x]=1;
      }else{
        var rad=Math.max(2,a.w/2);
        a.pts.forEach(function(p,i){
          stamp(p.x,p.y,rad,w,h,mask);
          if(i){var prev=a.pts[i-1],dist=Math.hypot(p.x-prev.x,p.y-prev.y),steps=Math.max(1,Math.round(dist/Math.max(2,rad*0.5)));
            for(var t=1;t<steps;t++)stamp(prev.x+(p.x-prev.x)*t/steps,prev.y+(p.y-prev.y)*t/steps,rad,w,h,mask);}
        });
      }
    });
    inpaint(id,mask,w,h);ctx.putImageData(id,0,0);
    EraseState.history.push(base);if(EraseState.history.length>8)EraseState.history.shift();
    EraseState.redoHistory=[];EraseState.base=out;EraseState.actions=[];EraseState.redoActions=[];
    eraseRedraw();
    var blob=await canvasBlob(out,'image/jpeg',0.95);
    var name='去水印_'+safeName((EraseState.fileName||'图片').replace(/\.[^.]+$/,''),'图片')+'.jpg';
    $('erase-result-name').textContent=name+' · '+w+'×'+h+' · '+fmtSize(blob.size);
    $('erase-result-dl').onclick=function(){saveBlob(blob,name);};
    var img=$('erase-thumb');if(img.dataset.url)URL.revokeObjectURL(img.dataset.url);
    var u=URL.createObjectURL(blob);img.src=u;img.dataset.url=u;img.style.display='block';
    var oldShare=$('erase-result').querySelector('.dl-share');if(oldShare)oldShare.remove();
    addDlHint($('erase-result'),blob,name,true);
    $('erase-result').classList.add('on');
    $('erase-status').textContent='好了。还差一点就接着涂；不满意可撤销这一次处理。';
  }catch(err){$('erase-status').textContent='失败：'+err.message;toast('处理失败：'+err.message);}
  btn.disabled=false;
};

/* =========================================================================
   Excel 工具
   ========================================================================= */
var ExcelState={files:[],sets:[],headers:[],mode:'merge',format:'xlsx'};
function loadXlsx(){
  return loadScript('https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js')
    .catch(function(){return loadScript(CDN+'xlsx@0.18.5/dist/xlsx.full.min.js');})
    .then(function(){if(!window.XLSX)throw new Error('Excel 组件没加载完整');return window.XLSX;});
}
function chipGroup(id,items,current,onPick){
  var box=$(id);box.innerHTML='';
  items.forEach(function(o){
    var b=document.createElement('button');b.className='chip'+(current===o.v?' on':'');b.textContent=o.n;b.dataset.v=o.v;
    b.onclick=function(){box.querySelectorAll('.chip').forEach(function(x){x.classList.toggle('on',x===b);});onPick(o.v);};
    box.appendChild(b);
  });
}
chipGroup('excel-mode',[{v:'merge',n:'合并'},{v:'dedupe',n:'去重'},{v:'filter',n:'筛选'},{v:'split',n:'按列拆分'}],ExcelState.mode,function(v){
  ExcelState.mode=v;$('excel-filter-row').style.display=v==='filter'?'grid':'none';
});
$('excel-filter-row').style.display='none';
chipGroup('excel-format',[{v:'xlsx',n:'Excel'},{v:'csv',n:'CSV'}],ExcelState.format,function(v){ExcelState.format=v;});
function excelCell(v){
  if(v instanceof Date){
    var p=function(n){return String(n).padStart(2,'0');};
    return v.getFullYear()+'-'+p(v.getMonth()+1)+'-'+p(v.getDate())+(v.getHours()||v.getMinutes()?' '+p(v.getHours())+':'+p(v.getMinutes()):'');
  }
  return v==null?'':v;
}
async function parseExcelFiles(){
  var XLSX=await loadXlsx();ExcelState.sets=[];var headerSet=[];
  for(var i=0;i<ExcelState.files.length;i++){
    var f=ExcelState.files[i];checkFileSize(f,20,'表格');
    $('excel-status').textContent='正在读取 '+(i+1)+' / '+ExcelState.files.length+'：'+f.name;
    var wb=XLSX.read(await fileBytes(f),{type:'array',cellDates:true});
    var ws=wb.Sheets[wb.SheetNames[0]];
    var aoa=XLSX.utils.sheet_to_json(ws,{header:1,defval:'',raw:true});
    aoa=aoa.filter(function(r){return r.some(function(c){return String(excelCell(c)).trim()!=='';});});
    if(!aoa.length)throw new Error(f.name+' 里没有数据');
    var headers=aoa[0].map(function(h,j){return String(excelCell(h)).trim()||('列'+(j+1));});
    headers.forEach(function(h){if(headerSet.indexOf(h)<0)headerSet.push(h);});
    var rows=aoa.slice(1).map(function(r){
      var obj={};headers.forEach(function(h,j){obj[h]=excelCell(r[j]);});return obj;
    });
    if(rows.length>100000)throw new Error(f.name+' 行数太多，手机处理上限约 10 万行');
    ExcelState.sets.push({name:f.name,headers:headers,rows:rows});
  }
  ExcelState.headers=headerSet;
  var sel=$('excel-column');sel.innerHTML='<option value="__all">整行（去重用）</option>';
  headerSet.forEach(function(h){var o=document.createElement('option');o.value=h;o.textContent=h;sel.appendChild(o);});
  if(headerSet.length)sel.value=headerSet[0];
  var total=ExcelState.sets.reduce(function(a,s){return a+s.rows.length;},0);
  $('excel-info').textContent='已读取 '+ExcelState.sets.length+' 个文件、共 '+total+' 行数据。导出为纯数据表，原样式和公式不保留。';
  $('excel-status').textContent='';
  $('btn-excel').disabled=!ExcelState.sets.length;
}
function refreshExcelList(){
  renderFileList($('excel-list'),ExcelState.files,function(i){ExcelState.files.splice(i,1);refreshExcelList();parseExcelFiles().catch(function(e){$('excel-status').textContent=e.message;});});
  if(!ExcelState.files.length){ExcelState.sets=[];$('btn-excel').disabled=true;$('excel-column').innerHTML='<option value="">先选文件</option>';}
}
$('excel-input').onchange=function(e){
  ExcelState.files=ExcelState.files.concat(Array.prototype.slice.call(e.target.files||[]));e.target.value='';
  refreshExcelList();setProg($('excel-prog'),20);
  parseExcelFiles().then(function(){setProg($('excel-prog'),100);hideProg($('excel-prog'));})
    .catch(function(err){hideProg($('excel-prog'));$('excel-status').textContent='读取失败：'+err.message;toast(err.message);});
};
function rowsToAoa(headers,rows){return [headers].concat(rows.map(function(r){return headers.map(function(h){return r[h]==null?'':r[h];});}));}
function csvAoaBlob(aoa){
  function esc(v){v=String(v==null?'':v);return /[",\n\r]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v;}
  var text='\ufeff'+(aoa||[]).map(function(r){return r.map(esc).join(',');}).join('\r\n');
  return new Blob([text],{type:'text/csv;charset=utf-8'});
}
function csvBlob(headers,rows){return csvAoaBlob(rowsToAoa(headers,rows));}
function typedCellValue(v){
  if(typeof v!=='string')return v==null?'':v;
  var t=v.trim();
  // 只把无前导零的普通整数/小数转成数字，车号、身份证号等长串保留文本。
  if(/^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(t))return Number(t);
  return v;
}
function rowsForExport(rows){
  return (rows||[]).map(function(r){return r.map(typedCellValue);});
}
async function exportRowsXlsx(rows,filename,sheetTitle){
  var XLSX=await loadXlsx();
  var aoa=rowsForExport(rows);
  var ws=XLSX.utils.aoa_to_sheet(aoa);
  var cols=aoa.reduce(function(m,r){return Math.max(m,r.length);},0);
  ws['!cols']=Array.from({length:cols},function(_,j){
    var len=aoa.reduce(function(m,r){return Math.max(m,String(r[j]==null?'':r[j]).length);},0);
    return {wch:Math.min(34,Math.max(11,len*1.7+4))};
  });
  if(aoa.length>1&&cols)ws['!autofilter']={ref:XLSX.utils.encode_range({s:{r:0,c:0},e:{r:aoa.length-1,c:cols-1}})};
  var wb=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb,ws,sheetTitle||'识别结果');
  saveBlob(new Blob([XLSX.write(wb,{bookType:'xlsx',type:'array'})],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),filename);
}
function sheetName(name,used){
  name=String(name||'表').replace(/[\\/?*\[\]:]/g,'_').slice(0,31)||'表';
  var base=name,i=2;while(used[name]){var suf='_'+i++;name=base.slice(0,31-suf.length)+suf;}
  used[name]=1;return name;
}
$('btn-excel').onclick=async function(){
  if(!ExcelState.sets.length){toast('先选表格');return;}
  var btn=this;btn.disabled=true;setProg($('excel-prog'),15);
  try{
    var XLSX=await loadXlsx(),headers=ExcelState.headers.slice();
    var rows=[];ExcelState.sets.forEach(function(s){rows=rows.concat(s.rows);});
    var col=$('excel-column').value,blob,name,title='处理完成';
    if(ExcelState.mode==='dedupe'){
      var seen={},before=rows.length;
      rows=rows.filter(function(r){
        var key=col==='__all'?headers.map(function(h){return String(r[h]).trim();}).join('\u0001'):String(r[col]==null?'':r[col]).trim();
        if(seen[key])return false;seen[key]=1;return true;
      });
      title='去重完成：'+before+' 行 → '+rows.length+' 行';
    }else if(ExcelState.mode==='filter'){
      if(col==='__all')throw new Error('筛选要选一列');
      var op=$('excel-op').value,val=$('excel-value').value.trim();
      rows=rows.filter(function(r){
        var cell=String(r[col]==null?'':r[col]).trim();
        if(op==='contains')return cell.indexOf(val)>=0;
        if(op==='equals')return cell===val;
        if(op==='notempty')return cell!=='';
        var a=parseFloat(cell),b=parseFloat(val);if(isNaN(a)||isNaN(b))return false;
        return op==='gt'?a>b:a<b;
      });
      title='筛选完成：剩 '+rows.length+' 行';
    }
    setProg($('excel-prog'),70);
    if(ExcelState.mode==='split'){
      if(col==='__all')throw new Error('拆分要选一列');
      var groups={},order=[];
      rows.forEach(function(r){var k=String(r[col]==null||r[col]===''?'空值':r[col]);if(!groups[k]){groups[k]=[];order.push(k);}groups[k].push(r);});
      if(order.length>100)throw new Error('这一列有 '+order.length+' 种值，拆出来太多，请换一列');
      if(ExcelState.format==='csv'){
        var used={},entries=order.map(function(k){
          return {name:sheetName(k,used)+'.csv',bytes:new Uint8Array()};
        });
        for(var i=0;i<order.length;i++)entries[i].bytes=new Uint8Array(await csvBlob(headers,groups[order[i]]).arrayBuffer());
        blob=new Blob([zipStore(entries)],{type:'application/zip'});name='按'+col+'拆分.zip';
      }else{
        var wb=XLSX.utils.book_new(),used2={};
        order.forEach(function(k){
          var ws=XLSX.utils.aoa_to_sheet(rowsToAoa(headers,groups[k]));
          ws['!cols']=headers.map(function(h){return{wch:Math.min(28,Math.max(10,String(h).length*2+4))};});
          XLSX.utils.book_append_sheet(wb,ws,sheetName(k,used2));
        });
        blob=new Blob([XLSX.write(wb,{bookType:'xlsx',type:'array'})],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
        name='按'+col+'拆分.xlsx';
      }
      title='拆分完成：'+order.length+' 组';
    }else if(ExcelState.format==='csv'){
      blob=csvBlob(headers,rows);name='表格处理结果.csv';
    }else{
      var wb2=XLSX.utils.book_new(),ws2=XLSX.utils.aoa_to_sheet(rowsToAoa(headers,rows));
      ws2['!cols']=headers.map(function(h){return{wch:Math.min(28,Math.max(10,String(h).length*2+4))};});
      ws2['!autofilter']={ref:XLSX.utils.encode_range({s:{r:0,c:0},e:{r:rows.length,c:headers.length-1}})};
      XLSX.utils.book_append_sheet(wb2,ws2,'处理结果');
      blob=new Blob([XLSX.write(wb2,{bookType:'xlsx',type:'array'})],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
      name='表格处理结果.xlsx';
    }
    setProg($('excel-prog'),100);$('excel-status').textContent=title;
    showResult($('excel-result'),$('excel-result-title'),$('excel-result-name'),$('excel-result-dl'),blob,name,title);
  }catch(err){$('excel-status').textContent='失败：'+err.message;toast(err.message);}
  hideProg($('excel-prog'));btn.disabled=false;
};

/* =========================================================================
   图片转文字 OCR
   ========================================================================= */
var OcrState={files:[],mode:'text',worker:null};
chipGroup('ocr-mode',[{v:'text',n:'普通文字'},{v:'table',n:'表格草稿'}],OcrState.mode,function(v){OcrState.mode=v;});
function refreshOcrList(){
  renderFileList($('ocr-list'),OcrState.files,function(i){OcrState.files.splice(i,1);refreshOcrList();});
  $('btn-ocr').disabled=!OcrState.files.length;
}
$('ocr-input').onchange=function(e){OcrState.files=OcrState.files.concat(Array.prototype.slice.call(e.target.files||[]));e.target.value='';refreshOcrList();};
function removeLongTableLines(data,width,height){
  // 表格框线会把整页连成一个大块，Tesseract 很容易只认出几个字。
  // 只擦掉横贯/竖贯画面且很薄的深色线，普通文字行不会达到这个覆盖率。
  var rowDark=new Uint32Array(height),colDark=new Uint32Array(width);
  for(var y=0;y<height;y++){
    var base=y*width*4;
    for(var x=0;x<width;x++){
      if(data[base+x*4]<180){rowDark[y]++;colDark[x]++;}
    }
  }
  function thinRuns(counts,total,need,maxThick){
    var marked=new Uint8Array(counts.length),start=-1;
    for(var i=0;i<=counts.length;i++){
      var hit=i<counts.length&&counts[i]>total*need;
      if(hit&&start<0)start=i;
      if(!hit&&start>=0){
        if(i-start<=maxThick){
          for(var j=Math.max(0,start-1);j<Math.min(counts.length,i+1);j++)marked[j]=1;
        }
        start=-1;
      }
    }
    return marked;
  }
  var rows=thinRuns(rowDark,width,0.30,Math.max(8,height*0.018));
  var cols=thinRuns(colDark,height,0.30,Math.max(8,width*0.012));
  for(var yy=0;yy<height;yy++){
    var rowBase=yy*width*4;
    for(var xx=0;xx<width;xx++){
      if(rows[yy]||cols[xx]){
        var idx=rowBase+xx*4;
        data[idx]=data[idx+1]=data[idx+2]=255;
      }
    }
  }
}
async function ocrCanvas(file,mode){
  var decoded=await decodeImageFile(file),dims=imageSize(decoded);
  var k=Math.min(1,2200/Math.max(dims.w,dims.h));
  if(Math.max(dims.w,dims.h)<900)k=Math.min(2,1100/Math.max(dims.w,dims.h));
  var c=document.createElement('canvas');c.width=Math.round(dims.w*k);c.height=Math.round(dims.h*k);
  var ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);
  ctx.imageSmoothingQuality='high';ctx.drawImage(decoded,0,0,c.width,c.height);closeDecoded(decoded);
  var id=ctx.getImageData(0,0,c.width,c.height),d=id.data;
  for(var i=0;i<d.length;i+=4){
    var g=0.299*d[i]+0.587*d[i+1]+0.114*d[i+2];
    g=Math.max(0,Math.min(255,(g-128)*1.18+128));
    d[i]=d[i+1]=d[i+2]=g;
  }
  if(mode==='table')removeLongTableLines(d,c.width,c.height);
  ctx.putImageData(id,0,0);return c;
}
function normalizeOcrCell(text){
  return String(text||'')
    .replace(/[０-９]/g,function(ch){return String.fromCharCode(ch.charCodeAt(0)-0xFEE0);})
    .replace(/[，]/g,',').replace(/[．]/g,'.').replace(/[：]/g,':').replace(/[％]/g,'%')
    .replace(/([\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/g,'$1')
    .replace(/\s+/g,' ').trim();
}
function joinOcrWords(words){
  var out='';
  (words||[]).forEach(function(w){
    var t=normalizeOcrCell(w.text);if(!t)return;
    if(out&&/[A-Za-z0-9]$/.test(out)&&/^[A-Za-z0-9]/.test(t))out+=' ';
    out+=t;
  });
  return normalizeOcrCell(out);
}
function wordsToRows(words){
  words=(words||[]).filter(function(w){
    return w&&w.text&&w.text.trim()&&w.bbox&&
      w.bbox.x1>w.bbox.x0&&w.bbox.y1>w.bbox.y0&&
      (typeof w.confidence!=='number'||w.confidence>=18);
  }).map(function(w){
    return {text:w.text,bbox:w.bbox,confidence:w.confidence,
      cx:(w.bbox.x0+w.bbox.x1)/2,cy:(w.bbox.y0+w.bbox.y1)/2,
      w:w.bbox.x1-w.bbox.x0,h:w.bbox.y1-w.bbox.y0};
  });
  if(!words.length)return [];
  var heights=words.map(function(w){return w.h;}).sort(function(a,b){return a-b;});
  var med=heights[Math.floor(heights.length/2)]||20;
  words.sort(function(a,b){return a.cy-b.cy||a.bbox.x0-b.bbox.x0;});
  var lines=[];
  words.forEach(function(w){
    var best=null,bestDist=Infinity;
    lines.forEach(function(line){
      var dist=Math.abs(line.cy-w.cy);
      var overlap=Math.min(line.y1,w.bbox.y1)-Math.max(line.y0,w.bbox.y0);
      if((dist<Math.max(med,w.h)*0.62||overlap>Math.min(line.y1-line.y0,w.h)*0.45)&&dist<bestDist){
        best=line;bestDist=dist;
      }
    });
    if(!best){best={cy:w.cy,y0:w.bbox.y0,y1:w.bbox.y1,words:[]};lines.push(best);}
    best.words.push(w);
    best.y0=Math.min(best.y0,w.bbox.y0);best.y1=Math.max(best.y1,w.bbox.y1);
    best.cy=best.words.reduce(function(a,x){return a+x.cy;},0)/best.words.length;
  });
  lines.sort(function(a,b){return a.cy-b.cy;});
  lines.forEach(function(line){line.words.sort(function(a,b){return a.bbox.x0-b.bbox.x0;});});

  // 从各行反复出现的大间距里找列分界；这样某一行中间为空时，后面的列也不会往前串。
  var gapNeed=Math.max(16,med*0.82),candidates=[];
  lines.forEach(function(line){
    for(var i=1;i<line.words.length;i++){
      var prev=line.words[i-1],cur=line.words[i],gap=cur.bbox.x0-prev.bbox.x1;
      if(gap>=gapNeed)candidates.push({x:(prev.bbox.x1+cur.bbox.x0)/2,gap:gap});
    }
  });
  candidates.sort(function(a,b){return a.x-b.x;});
  var clusters=[];
  candidates.forEach(function(c){
    var last=clusters[clusters.length-1];
    if(last&&Math.abs(c.x-last.x)<=Math.max(24,med*1.25)){
      last.items.push(c);last.x=last.items.reduce(function(a,x){return a+x.x;},0)/last.items.length;
    }else clusters.push({x:c.x,items:[c]});
  });
  var minSupport=lines.length>=3?2:1;
  var separators=clusters.filter(function(c){return c.items.length>=minSupport;})
    .map(function(c){return c.x;}).sort(function(a,b){return a-b;});
  // 分界太密通常是把词间空格误认成列，只保留彼此有足够距离的分界。
  separators=separators.filter(function(x,i){return i===0||x-separators[i-1]>=Math.max(34,med*1.7);});

  var rows=lines.map(function(line){
    if(!separators.length){
      var cells=[],cur=[],last=null;
      line.words.forEach(function(w){
        if(last&&w.bbox.x0-last.bbox.x1>=gapNeed){cells.push(joinOcrWords(cur));cur=[];}
        cur.push(w);last=w;
      });
      if(cur.length)cells.push(joinOcrWords(cur));
      return cells;
    }
    var grouped=Array.from({length:separators.length+1},function(){return [];});
    line.words.forEach(function(w){
      var col=0;while(col<separators.length&&w.cx>separators[col])col++;
      grouped[col].push(w);
    });
    return grouped.map(joinOcrWords);
  }).filter(function(r){return r.some(function(c){return c!=='';});});

  var cols=rows.reduce(function(m,r){return Math.max(m,r.length);},0);
  rows=rows.map(function(r){while(r.length<cols)r.push('');return r;});
  // 去掉整列都空的首尾列，中间空列保留。
  while(cols>1&&rows.every(function(r){return r[0]==='';})){rows.forEach(function(r){r.shift();});cols--;}
  while(cols>1&&rows.every(function(r){return r[cols-1]==='';})){rows.forEach(function(r){r.pop();});cols--;}
  return rows;
}
function wordsToTsv(words){
  return wordsToRows(words).map(function(r){return r.join('\t');}).join('\n');
}
function parseTsvRows(text){
  var rows=String(text||'').replace(/\r\n?/g,'\n').split('\n')
    .filter(function(line){return line.trim()!=='';})
    .map(function(line){
      return (line.indexOf('\t')>=0?line.split('\t'):line.split(/ {2,}/))
        .map(function(c){return c.trim();});
    })
    .filter(function(r){return r.some(function(c){return c!=='';});});
  var cols=rows.reduce(function(m,r){return Math.max(m,r.length);},0);
  rows.forEach(function(r){while(r.length<cols)r.push('');});
  return rows;
}
async function runOcrFiles(files,mode,hooks){
  hooks=hooks||{};
  var onStatus=hooks.status||function(){},onProgress=hooks.progress||function(){};
  await loadScript(CDN+'tesseract.js@5.1.1/dist/tesseract.min.js');
  if(!window.Tesseract)throw new Error('识别组件没加载完整');
  var base=CDN+'tesseract.js@5.1.1/dist/',current=0;
  onStatus('正在准备中文识别组件，首次下载较久…');
  var worker=await Tesseract.createWorker('chi_sim',1,{
    workerPath:base+'worker.min.js',
    corePath:CDN+'tesseract.js-core@5.1.1',
    langPath:CDN+'@tesseract.js-data/chi_sim@1.0.0/4.0.0_best_int',
    logger:function(m){
      if(m&&typeof m.progress==='number'){
        var pct=files.length?((current+m.progress)/files.length)*100:m.progress*100;
        onProgress(Math.max(3,Math.min(96,pct)));
        onStatus('识别中 '+Math.round(Math.max(0,Math.min(100,pct)))+'%（在手机本地处理）');
      }
    }
  });
  try{
    if(worker.setParameters)await worker.setParameters({
      tessedit_pageseg_mode:mode==='table'?'6':'3',preserve_interword_spaces:'1'
    });
    var outputs=[];
    for(var i=0;i<files.length;i++){
      current=i;
      onStatus('正在识别第 '+(i+1)+' / '+files.length+' 张…');
      var canvas=await ocrCanvas(files[i],mode);
      var result=await worker.recognize(canvas);
      var data=result.data||{};
      var rows=mode==='table'?wordsToRows(data.words):[];
      var text=mode==='table'
        ?(rows.length?rows.map(function(r){return r.join('\t');}).join('\n'):(data.text||''))
        :((data.text||'').replace(/([\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/g,'$1'));
      outputs.push({file:files[i],text:text.trim(),rows:rows,data:data});
      current=i+1;onProgress(Math.min(100,current/files.length*100));
    }
    return outputs;
  }finally{try{await worker.terminate();}catch(e){}}
}
$('btn-ocr').onclick=async function(){
  if(!OcrState.files.length){toast('先选图片');return;}
  var btn=this;btn.disabled=true;setProg($('ocr-prog'),3);
  try{
    var outputs=await runOcrFiles(OcrState.files,OcrState.mode,{
      status:function(t){$('ocr-status').textContent=t;},
      progress:function(p){setProg($('ocr-prog'),p);}
    });
    $('ocr-text').value=outputs.map(function(o){
      return (OcrState.files.length>1?'【'+o.file.name+'】\n':'')+o.text;
    }).join('\n\n').trim();
    setProg($('ocr-prog'),100);
    $('ocr-status').textContent=$('ocr-text').value?'识别完成，请检查错字后再使用。':'没识别到文字，换一张更清楚、正一点的图试试。';
  }catch(err){
    $('ocr-status').textContent='识别失败：'+err.message+'。请检查网络后重试，图片没有上传。';
    toast('识别失败，请检查网络后重试');
  }
  hideProg($('ocr-prog'));btn.disabled=false;
};
$('ocr-copy').onclick=function(){var t=$('ocr-text').value;if(!t){toast('还没有识别结果');return;}copyText(t).then(function(){toast('已复制');},function(){toast('复制失败，请长按选择');});};
$('ocr-toword').onclick=function(){var t=$('ocr-text').value;if(!t){toast('还没有识别结果');return;}src.value=t;updateStats();show('word');renderPreview();toast('已送到文字转 Word');};
$('ocr-txt').onclick=function(){var t=$('ocr-text').value;if(!t){toast('还没有识别结果');return;}saveBlob(new Blob(['\ufeff'+t],{type:'text/plain;charset=utf-8'}),'图片文字.txt');};
$('ocr-xlsx').onclick=async function(){
  var rows=parseTsvRows($('ocr-text').value);
  if(!rows.length){toast('还没有识别结果');return;}
  try{await exportRowsXlsx(rows,'图片表格.xlsx','识别结果');}
  catch(e){toast('导出失败：'+e.message);}
};

/* Excel 工具里的图片转表格：复用上面的本地 OCR，只把结果落成可编辑行列。 */
var ExcelImageState={files:[],rows:[]};
function refreshExcelImageList(){
  renderFileList($('excel-image-list'),ExcelImageState.files,function(i){
    ExcelImageState.files.splice(i,1);refreshExcelImageList();
  });
  $('btn-excel-image').disabled=!ExcelImageState.files.length;
}
$('excel-image-input').onchange=function(e){
  ExcelImageState.files=ExcelImageState.files.concat(Array.prototype.slice.call(e.target.files||[]));
  e.target.value='';refreshExcelImageList();
};
function excelImageTsv(){
  return ExcelImageState.rows.map(function(r){return r.join('\t');}).join('\n');
}
function renderExcelImageGrid(syncTsv){
  var rows=ExcelImageState.rows,wrap=$('excel-image-grid');
  $('excel-image-editor').hidden=!rows.length;
  if(syncTsv!==false)$('excel-image-tsv').value=excelImageTsv();
  if(!rows.length){wrap.innerHTML='';$('excel-image-summary').textContent='';return;}
  var cols=rows[0].length;
  $('excel-image-summary').textContent=rows.length+' 行 × '+cols+' 列，点格子就能改';
  var table=document.createElement('table');table.className='sheet-grid';
  var thead=document.createElement('thead'),hr=document.createElement('tr');
  var corner=document.createElement('th');corner.textContent='行';hr.appendChild(corner);
  for(var j=0;j<cols;j++){
    var th=document.createElement('th');th.textContent='列 '+(j+1);hr.appendChild(th);
  }
  thead.appendChild(hr);table.appendChild(thead);
  var tbody=document.createElement('tbody');
  rows.forEach(function(row,i){
    var tr=document.createElement('tr'),num=document.createElement('td');
    num.textContent=i+1;tr.appendChild(num);
    row.forEach(function(cell,j){
      var td=document.createElement('td'),input=document.createElement('input');
      input.value=cell;input.setAttribute('aria-label','第 '+(i+1)+' 行第 '+(j+1)+' 列');
      input.oninput=function(){
        ExcelImageState.rows[i][j]=input.value;
        $('excel-image-tsv').value=excelImageTsv();
      };
      td.appendChild(input);tr.appendChild(td);
    });
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);wrap.innerHTML='';wrap.appendChild(table);
}
$('excel-image-tsv').addEventListener('input',function(){
  ExcelImageState.rows=parseTsvRows(this.value);
  renderExcelImageGrid(false);
});
$('btn-excel-image').onclick=async function(){
  if(!ExcelImageState.files.length){toast('先选表格图片');return;}
  var btn=this;btn.disabled=true;setProg($('excel-image-prog'),3);
  try{
    var outputs=await runOcrFiles(ExcelImageState.files,'table',{
      status:function(t){$('excel-image-status').textContent=t;},
      progress:function(p){setProg($('excel-image-prog'),p);}
    });
    var rows=[];
    outputs.forEach(function(o){
      var part=o.rows&&o.rows.length?o.rows:parseTsvRows(o.text);
      rows=rows.concat(part);
    });
    if(!rows.length)throw new Error('没识别到表格文字，换一张更清楚、正一点的图试试');
    var cols=rows.reduce(function(m,r){return Math.max(m,r.length);},0);
    rows.forEach(function(r){while(r.length<cols)r.push('');});
    ExcelImageState.rows=rows;
    renderExcelImageGrid(true);
    setProg($('excel-image-prog'),100);
    $('excel-image-status').textContent='识别完成：'+rows.length+' 行 × '+cols+' 列。请检查错字和错位，改好再导出。';
    $('excel-image-editor').scrollIntoView({behavior:'smooth',block:'start'});
  }catch(err){
    $('excel-image-status').textContent='识别失败：'+err.message+'。请检查网络后重试，图片没有上传。';
    toast('识别失败，请检查网络后重试');
  }
  hideProg($('excel-image-prog'));btn.disabled=false;
};
$('excel-image-add-row').onclick=function(){
  var cols=ExcelImageState.rows.length?ExcelImageState.rows[0].length:1;
  ExcelImageState.rows.push(Array.from({length:cols},function(){return '';}));
  renderExcelImageGrid(true);
};
$('excel-image-add-col').onclick=function(){
  if(!ExcelImageState.rows.length)ExcelImageState.rows=[[]];
  ExcelImageState.rows.forEach(function(r){r.push('');});
  renderExcelImageGrid(true);
};
$('excel-image-copy').onclick=function(){
  var t=excelImageTsv();if(!t){toast('还没有表格');return;}
  copyText(t).then(function(){toast('已复制，可粘贴到 Excel');},function(){toast('复制失败，请在 TSV 文本里长按选择');});
};
$('excel-image-xlsx').onclick=async function(){
  if(!ExcelImageState.rows.length){toast('还没有表格');return;}
  try{await exportRowsXlsx(ExcelImageState.rows,'图片转表格.xlsx','图片转表格');}
  catch(e){toast('导出失败：'+e.message);}
};
$('excel-image-csv').onclick=function(){
  if(!ExcelImageState.rows.length){toast('还没有表格');return;}
  saveBlob(csvAoaBlob(rowsForExport(ExcelImageState.rows)),'图片转表格.csv');
};

/* =========================================================================
   PDF 增强
   ========================================================================= */
var PdfPlusState={file:null,stampFile:null,rotate:0,pagenum:'bottom',sigDrawn:false};
chipGroup('pdfplus-rotate',[{v:0,n:'不转'},{v:90,n:'右转90°'},{v:180,n:'转180°'},{v:270,n:'左转90°'}],0,function(v){PdfPlusState.rotate=v;});
chipGroup('pdfplus-pagenum',[{v:'none',n:'不加'},{v:'bottom',n:'底部'},{v:'top',n:'顶部'}],PdfPlusState.pagenum,function(v){PdfPlusState.pagenum=v;});
$('pdfplus-input').onchange=function(e){
  var f=e.target.files&&e.target.files[0];e.target.value='';if(!f)return;
  PdfPlusState.file=f;
  renderFileList($('pdfplus-list'),[f],function(){PdfPlusState.file=null;$('pdfplus-list').innerHTML='';$('btn-pdfplus').disabled=true;});
  $('btn-pdfplus').disabled=false;$('pdfplus-result').classList.remove('on');
};
$('pdfplus-stamp').onchange=function(e){
  var f=e.target.files&&e.target.files[0];e.target.value='';if(!f)return;
  PdfPlusState.stampFile=f;$('pdfplus-stamp-name').textContent=f.name;
};
(function initSignature(){
  var c=$('pdfplus-sig'),ctx=c.getContext('2d'),drawing=false,last=null;
  function size(){var r=c.getBoundingClientRect(),dpr=Math.min(2,window.devicePixelRatio||1);
    var old=PdfPlusState.sigDrawn?cloneCanvas(c):null;
    c.width=Math.round(r.width*dpr);c.height=Math.round(150*dpr);ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.lineWidth=2.4;ctx.lineCap='round';ctx.lineJoin='round';ctx.strokeStyle='#16181C';
    if(old)ctx.drawImage(old,0,0,r.width,150);}
  requestAnimationFrame(size);window.addEventListener('resize',function(){if($('view-pdfplus').classList.contains('on'))size();});
  function pos(e){var r=c.getBoundingClientRect();return{x:e.clientX-r.left,y:e.clientY-r.top};}
  c.addEventListener('pointerdown',function(e){drawing=true;last=pos(e);PdfPlusState.sigDrawn=true;try{c.setPointerCapture(e.pointerId);}catch(err){}e.preventDefault();});
  c.addEventListener('pointermove',function(e){if(!drawing)return;var p=pos(e);ctx.beginPath();ctx.moveTo(last.x,last.y);ctx.lineTo(p.x,p.y);ctx.stroke();last=p;e.preventDefault();});
  function end(){drawing=false;}
  c.addEventListener('pointerup',end);c.addEventListener('pointercancel',end);
  $('pdfplus-sig-clear').onclick=function(){ctx.clearRect(0,0,c.width,c.height);PdfPlusState.sigDrawn=false;};
})();
function watermarkPng(text){
  var c=document.createElement('canvas');c.width=1200;c.height=800;var ctx=c.getContext('2d');
  ctx.clearRect(0,0,c.width,c.height);ctx.translate(600,400);ctx.rotate(-Math.PI/6);
  ctx.font='700 92px "PingFang SC","Microsoft YaHei",sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
  ctx.fillStyle='rgba(90,100,115,0.16)';ctx.fillText(text,0,0);
  return canvasBlob(c,'image/png');
}
$('btn-pdfplus').onclick=async function(){
  if(!PdfPlusState.file){toast('先选 PDF');return;}
  var btn=this;btn.disabled=true;setProg($('pdfplus-prog'),8);$('pdfplus-status').textContent='正在处理…';
  try{
    checkFileSize(PdfPlusState.file,80,'PDF');
    await loadScript(CDN+'pdf-lib@1.17.1/dist/pdf-lib.min.js');
    var PDFLib=window.PDFLib,srcDoc=await loadPdfLibDoc(await fileBytes(PdfPlusState.file),PdfPlusState.file.name);
    var total=srcDoc.getPageCount(),orderText=$('pdfplus-order').value.trim(),deleteText=$('pdfplus-delete').value.trim();
    if(orderText&&deleteText)throw new Error('页序和删页选一个填就行，不要同时填');
    var indices;
    if(orderText){indices=parseRange(orderText,total);if(!indices.length)throw new Error('页序填得不对，例如 3,1,2,5-8');}
    else if(deleteText){
      var del=parseRange(deleteText,total);
      indices=srcDoc.getPageIndices().filter(function(i){return del.indexOf(i)<0;});
      if(!indices.length)throw new Error('不能把所有页都删掉');
    }else indices=srcDoc.getPageIndices();
    var out=await PDFLib.PDFDocument.create();
    var pages=await out.copyPages(srcDoc,indices);pages.forEach(function(p){out.addPage(p);});
    var font=await out.embedFont(PDFLib.StandardFonts.Helvetica);
    var wmText=$('pdfplus-watermark').value.trim(),wmImg=null;
    if(wmText)wmImg=await out.embedPng(new Uint8Array(await (await watermarkPng(wmText)).arrayBuffer()));
    var stampImg=null;
    if(PdfPlusState.sigDrawn){
      stampImg=await out.embedPng(new Uint8Array(await (await canvasBlob($('pdfplus-sig'),'image/png')).arrayBuffer()));
    }else if(PdfPlusState.stampFile){
      var decoded=await decodeImageFile(PdfPlusState.stampFile),dims=imageSize(decoded);
      var sc=document.createElement('canvas');var k=Math.min(1,900/Math.max(dims.w,dims.h));
      sc.width=Math.round(dims.w*k);sc.height=Math.round(dims.h*k);sc.getContext('2d').drawImage(decoded,0,0,sc.width,sc.height);closeDecoded(decoded);
      stampImg=await out.embedPng(new Uint8Array(await (await canvasBlob(sc,'image/png')).arrayBuffer()));
    }
    var stampPage=$('pdfplus-stamp-page').value,stampPos=$('pdfplus-stamp-pos').value,stampPct=+$('pdfplus-stamp-size').value/100;
    out.getPages().forEach(function(page,i){
      if(PdfPlusState.rotate)page.setRotation(PDFLib.degrees(((page.getRotation().angle||0)+PdfPlusState.rotate)%360));
      var size=page.getSize(),rot=page.getRotation().angle||0;
      var pw=(rot===90||rot===270)?size.height:size.width,ph=(rot===90||rot===270)?size.width:size.height;
      if(wmImg){var ww=pw*0.86,wh=ww*wmImg.height/wmImg.width;page.drawImage(wmImg,{x:(size.width-ww)/2,y:(size.height-wh)/2,width:ww,height:wh,opacity:0.9});}
      if(PdfPlusState.pagenum!=='none'){
        var label=String(i+1)+' / '+out.getPageCount(),tw=font.widthOfTextAtSize(label,10);
        page.drawText(label,{x:(size.width-tw)/2,y:PdfPlusState.pagenum==='top'?size.height-28:22,size:10,font:font,color:PDFLib.rgb(0.35,0.38,0.42)});
      }
      var useStamp=stampImg&&(stampPage==='all'||(stampPage==='first'&&i===0)||(stampPage==='last'&&i===out.getPageCount()-1));
      if(useStamp){
        var sw=pw*stampPct,sh=sw*stampImg.height/stampImg.width;
        var x=stampPos==='bl'?36:stampPos==='center'?(size.width-sw)/2:size.width-sw-36;
        var y=stampPos==='tr'?size.height-sh-36:stampPos==='center'?(size.height-sh)/2:36;
        page.drawImage(stampImg,{x:x,y:y,width:sw,height:sh,opacity:0.96});
      }
      setProg($('pdfplus-prog'),15+((i+1)/out.getPageCount())*75);
    });
    var blob=new Blob([await out.save()],{type:'application/pdf'});
    var name=PdfPlusState.file.name.replace(/\.pdf$/i,'')+'_增强.pdf';
    setProg($('pdfplus-prog'),100);$('pdfplus-status').textContent='完成，共 '+out.getPageCount()+' 页';
    showResult($('pdfplus-result'),$('pdfplus-result-title'),$('pdfplus-result-name'),$('pdfplus-result-dl'),blob,name,'PDF 已生成');
  }catch(err){$('pdfplus-status').textContent='失败：'+err.message;toast(err.message);}
  hideProg($('pdfplus-prog'));btn.disabled=false;
};

/* =========================================================================
   二维码
   ========================================================================= */
var QrState={size:640,blob:null};
chipGroup('qr-size',[{v:420,n:'小'},{v:640,n:'中'},{v:1024,n:'大'}],QrState.size,function(v){QrState.size=v;});
$('btn-qr-make').onclick=async function(){
  var text=$('qr-text').value.trim();if(!text){toast('先填二维码内容');return;}
  try{
    await loadScript(CDN+'qrcode-generator@1.4.4/qrcode.min.js');
    if(!window.qrcode)throw new Error('二维码组件没加载完整');
    qrcode.stringToBytes=qrcode.stringToBytesFuncs['UTF-8'];
    var qr=qrcode(0,'M');qr.addData(text);qr.make();
    var count=qr.getModuleCount(),size=QrState.size,margin=Math.max(16,Math.round(size*0.05));
    var cell=(size-margin*2)/count,canvas=$('qr-canvas');canvas.width=size;canvas.height=size;
    var ctx=canvas.getContext('2d');ctx.fillStyle='#FFFFFF';ctx.fillRect(0,0,size,size);ctx.fillStyle='#16181C';
    for(var y=0;y<count;y++)for(var x=0;x<count;x++)if(qr.isDark(y,x))
      ctx.fillRect(Math.floor(margin+x*cell),Math.floor(margin+y*cell),Math.ceil(cell),Math.ceil(cell));
    QrState.blob=await canvasBlob(canvas,'image/png');
    $('qr-out').style.display='block';$('qr-status').textContent='二维码已生成，可长按保存或点保存 PNG。';
  }catch(e){$('qr-status').textContent='生成失败：'+e.message;toast('生成失败，内容可能太长');}
};
$('qr-download').onclick=function(){if(QrState.blob)saveBlob(QrState.blob,'二维码.png');};
$('qr-input').onchange=async function(e){
  var f=e.target.files&&e.target.files[0];e.target.value='';if(!f)return;
  try{
    $('qr-status').textContent='正在识别…';
    await loadScript(CDN+'jsqr@1.4.0/dist/jsQR.js');
    var decoded=await decodeImageFile(f),dims=imageSize(decoded);
    var scales=[1200,800,1600],found=null;
    for(var si=0;si<scales.length&&!found;si++){
      var k=Math.min(1,scales[si]/Math.max(dims.w,dims.h));
      var c=document.createElement('canvas');c.width=Math.round(dims.w*k);c.height=Math.round(dims.h*k);
      var ctx=c.getContext('2d');ctx.drawImage(decoded,0,0,c.width,c.height);
      var id=ctx.getImageData(0,0,c.width,c.height);
      found=jsQR(id.data,c.width,c.height,{inversionAttempts:'attemptBoth'});
    }
    closeDecoded(decoded);
    if(!found)throw new Error('没找到二维码，换一张更清楚或把二维码裁大一点');
    $('qr-result').value=found.data;$('qr-status').textContent='识别成功。';
  }catch(err){$('qr-status').textContent=err.message;toast(err.message);}
};
$('qr-copy').onclick=function(){var t=$('qr-result').value;if(!t){toast('还没有识别结果');return;}copyText(t).then(function(){toast('已复制');});};
$('qr-open').onclick=function(){
  var t=$('qr-result').value.trim();
  if(!/^https?:\/\//i.test(t)){toast('识别结果不是网址');return;}
  window.open(t,'_blank','noopener');
};

/* =========================================================================
   常用模板 + 问老弟
   ========================================================================= */
var TEMPLATES=[
 {k:'notice',n:'通知',type:'tongzhi',fields:[['title','标题','关于开展【工作】的通知'],['to','发给谁','各班组'],['purpose','目的','为进一步加强……'],['body','正文','一、总体要求\n【内容】\n二、重点措施\n【内容】\n三、工作要求\n【内容】','area'],['unit','落款单位','【单位名称】']],
  make:function(v){return [v.title,'@顶 '+v.to+'：',v.purpose+'，现将有关事项通知如下。',v.body,'@右 '+v.unit,'@右 '+todayCn()].join('\n');}},
 {k:'apply',n:'申请',type:'qingshi',fields:[['title','标题','关于【事项】的申请'],['to','申请对象','【上级单位】'],['reason','缘由','因……，现申请……'],['detail','具体内容','【时间、地点、人员、费用等】','area'],['unit','申请人/单位','【姓名或单位】']],
  make:function(v){return [v.title,'@顶 '+v.to+'：',v.reason,v.detail,'@顶 妥否，请批示。','@右 '+v.unit,'@右 '+todayCn()].join('\n');}},
 {k:'minutes',n:'会议纪要',type:'jiyao',fields:[['title','会议名称','【会议名称】会议纪要'],['time','时间',todayCn()],['place','地点','【会议室】'],['host','主持人','【姓名】'],['people','参加人员','【部门、姓名】'],['body','议定事项','一、【事项】\n【内容】\n二、有关要求\n【内容】','area'],['unit','落款单位','【单位名称】']],
  make:function(v){return [v.title,'@顶 时间：'+v.time+'　地点：'+v.place,'@顶 主持人：'+v.host,'@顶 参加人员：'+v.people,v.body,'@右 '+v.unit,'@右 '+todayCn()].join('\n');}},
 {k:'handover',n:'交接班',type:'common',fields:[['title','标题','交接班记录'],['shift','班次','【日期/班次】'],['done','本班完成','【完成事项】','area'],['todo','待办事项','【未完成及注意事项】','area'],['risk','安全提醒','【风险、设备、线路情况】','area'],['from','交班人','【姓名】'],['to','接班人','【姓名】']],
  make:function(v){return [v.title,'@顶 班次：'+v.shift,'一、本班完成情况',v.done,'二、待办事项',v.todo,'三、安全提醒',v.risk,'@右 交班人：'+v.from,'@右 接班人：'+v.to].join('\n');}}
];
var TemplateState={k:'notice'};
function templateValues(){
  var t=TEMPLATES.filter(function(x){return x.k===TemplateState.k;})[0],v={};
  t.fields.forEach(function(f){var el=$('tpl-'+f[0]);v[f[0]]=el?el.value.trim():'';});
  return {t:t,v:v};
}
function updateTemplatePreview(){
  var x=templateValues();$('template-preview').value=x.t.make(x.v);
  try{localStorage.setItem('ot_template_'+x.t.k,JSON.stringify(x.v));}catch(e){}
}
window.renderTemplateForm=function(){
  var box=$('template-types');box.innerHTML='';
  TEMPLATES.forEach(function(t){
    var b=document.createElement('button');b.textContent=t.n;b.className=TemplateState.k===t.k?'on':'';
    b.onclick=function(){TemplateState.k=t.k;renderTemplateForm();};box.appendChild(b);
  });
  var t=TEMPLATES.filter(function(x){return x.k===TemplateState.k;})[0],saved={};
  try{saved=JSON.parse(localStorage.getItem('ot_template_'+t.k)||'{}');}catch(e){}
  var form=$('template-form');form.innerHTML='';
  t.fields.forEach(function(f){
    var row=document.createElement('div');row.className='form-row';
    var label=document.createElement('label');label.textContent=f[1];row.appendChild(label);
    var input=document.createElement(f[3]==='area'?'textarea':'input');input.id='tpl-'+f[0];
    input.value=saved[f[0]]!=null?saved[f[0]]:f[2];input.addEventListener('input',updateTemplatePreview);
    row.appendChild(input);form.appendChild(row);
  });
  updateTemplatePreview();
};
$('template-clear').onclick=function(){
  try{localStorage.removeItem('ot_template_'+TemplateState.k);}catch(e){}
  renderTemplateForm();toast('本模板草稿已清空');
};
$('template-copy').onclick=function(){copyText($('template-preview').value).then(function(){toast('成品已复制');});};
$('template-toword').onclick=function(){
  var x=templateValues();src.value=$('template-preview').value;
  var type=DOC_TYPES.filter(function(d){return d.k===x.t.type;})[0];
  if(type){S.tpl=type.k;Object.keys(PRESETS[type.s]).forEach(function(key){S[key]=PRESETS[type.s][key];});renderTemplates();renderOptions();}
  $('fname').value=(x.v.title||x.t.n).replace(/[【】]/g,'');
  updateStats();show('word');renderPreview();toast('已送到文字转 Word，检查后点生成');
};
function openAsk(prefill){
  if(!openAskModalHistory())return;
  $('ask-modal').style.display='flex';
  if(prefill)$('ask-text').value=prefill;
  $('ask-status').textContent='';
  setTimeout(function(){$('ask-text').focus();},60);
}
$('ask-home').onclick=function(){openAsk('');};
$('btn-ask-word').onclick=function(){
  var text=src.value.trim();
  openAsk(text?('老弟，帮我处理下面这份材料：\n\n'+text):'老弟，帮我写一份……');
};
$('ask-close').onclick=function(){closeAskModal();};
$('ask-modal').addEventListener('click',function(e){if(e.target===this)closeAskModal();});
$('ask-copy').onclick=function(){
  var t=$('ask-text').value.trim();if(!t){toast('先写要问什么');return;}
  copyText(t).then(function(){$('ask-status').textContent='已复制。打开 Muse 粘贴发送就行。';toast('问题已复制');},
    function(){$('ask-status').textContent='复制失败，请长按文字选择复制。';});
};

/* =========================================================================
   初始化
   ========================================================================= */
(function init() {
  var saved = '';
  try { saved = localStorage.getItem('ot_src') || ''; } catch (e) {}
  if (saved) src.value = saved;
  Object.keys(PRESETS.gongwen).forEach(function (k) { S[k] = PRESETS.gongwen[k]; });
  S.tpl = 'gongwen';
  renderTemplates(); renderOptions(); updateStats(); renderPreview(); renderTemplateForm();
  initRouter();
})();

window.addEventListener('scroll', function () {
  document.querySelectorAll('.topbar').forEach(function (t) {
    t.classList.toggle('scrolled', window.scrollY > 4);
  });
}, { passive: true });
