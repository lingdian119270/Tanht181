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
var VIEWS = ['home', 'word', 'pdf', 'audio', 'image', 'photo', 'erase', 'excel', 'ocr', 'pdfplus', 'qr', 'template', 'dxf'];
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
/* 二维码生成库 qrcode-generator 1.4.4（内嵌，不依赖 CDN；MIT 许可证，见下方库内注释） */
//---------------------------------------------------------------------
//
// QR Code Generator for JavaScript
//
// Copyright (c) 2009 Kazuhiko Arase
//
// URL: http://www.d-project.com/
//
// Licensed under the MIT license:
//  http://www.opensource.org/licenses/mit-license.php
//
// The word 'QR Code' is registered trademark of
// DENSO WAVE INCORPORATED
//  http://www.denso-wave.com/qrcode/faqpatent-e.html
//
//---------------------------------------------------------------------

var qrcode = function() {

  //---------------------------------------------------------------------
  // qrcode
  //---------------------------------------------------------------------

  /**
   * qrcode
   * @param typeNumber 1 to 40
   * @param errorCorrectionLevel 'L','M','Q','H'
   */
  var qrcode = function(typeNumber, errorCorrectionLevel) {

    var PAD0 = 0xEC;
    var PAD1 = 0x11;

    var _typeNumber = typeNumber;
    var _errorCorrectionLevel = QRErrorCorrectionLevel[errorCorrectionLevel];
    var _modules = null;
    var _moduleCount = 0;
    var _dataCache = null;
    var _dataList = [];

    var _this = {};

    var makeImpl = function(test, maskPattern) {

      _moduleCount = _typeNumber * 4 + 17;
      _modules = function(moduleCount) {
        var modules = new Array(moduleCount);
        for (var row = 0; row < moduleCount; row += 1) {
          modules[row] = new Array(moduleCount);
          for (var col = 0; col < moduleCount; col += 1) {
            modules[row][col] = null;
          }
        }
        return modules;
      }(_moduleCount);

      setupPositionProbePattern(0, 0);
      setupPositionProbePattern(_moduleCount - 7, 0);
      setupPositionProbePattern(0, _moduleCount - 7);
      setupPositionAdjustPattern();
      setupTimingPattern();
      setupTypeInfo(test, maskPattern);

      if (_typeNumber >= 7) {
        setupTypeNumber(test);
      }

      if (_dataCache == null) {
        _dataCache = createData(_typeNumber, _errorCorrectionLevel, _dataList);
      }

      mapData(_dataCache, maskPattern);
    };

    var setupPositionProbePattern = function(row, col) {

      for (var r = -1; r <= 7; r += 1) {

        if (row + r <= -1 || _moduleCount <= row + r) continue;

        for (var c = -1; c <= 7; c += 1) {

          if (col + c <= -1 || _moduleCount <= col + c) continue;

          if ( (0 <= r && r <= 6 && (c == 0 || c == 6) )
              || (0 <= c && c <= 6 && (r == 0 || r == 6) )
              || (2 <= r && r <= 4 && 2 <= c && c <= 4) ) {
            _modules[row + r][col + c] = true;
          } else {
            _modules[row + r][col + c] = false;
          }
        }
      }
    };

    var getBestMaskPattern = function() {

      var minLostPoint = 0;
      var pattern = 0;

      for (var i = 0; i < 8; i += 1) {

        makeImpl(true, i);

        var lostPoint = QRUtil.getLostPoint(_this);

        if (i == 0 || minLostPoint > lostPoint) {
          minLostPoint = lostPoint;
          pattern = i;
        }
      }

      return pattern;
    };

    var setupTimingPattern = function() {

      for (var r = 8; r < _moduleCount - 8; r += 1) {
        if (_modules[r][6] != null) {
          continue;
        }
        _modules[r][6] = (r % 2 == 0);
      }

      for (var c = 8; c < _moduleCount - 8; c += 1) {
        if (_modules[6][c] != null) {
          continue;
        }
        _modules[6][c] = (c % 2 == 0);
      }
    };

    var setupPositionAdjustPattern = function() {

      var pos = QRUtil.getPatternPosition(_typeNumber);

      for (var i = 0; i < pos.length; i += 1) {

        for (var j = 0; j < pos.length; j += 1) {

          var row = pos[i];
          var col = pos[j];

          if (_modules[row][col] != null) {
            continue;
          }

          for (var r = -2; r <= 2; r += 1) {

            for (var c = -2; c <= 2; c += 1) {

              if (r == -2 || r == 2 || c == -2 || c == 2
                  || (r == 0 && c == 0) ) {
                _modules[row + r][col + c] = true;
              } else {
                _modules[row + r][col + c] = false;
              }
            }
          }
        }
      }
    };

    var setupTypeNumber = function(test) {

      var bits = QRUtil.getBCHTypeNumber(_typeNumber);

      for (var i = 0; i < 18; i += 1) {
        var mod = (!test && ( (bits >> i) & 1) == 1);
        _modules[Math.floor(i / 3)][i % 3 + _moduleCount - 8 - 3] = mod;
      }

      for (var i = 0; i < 18; i += 1) {
        var mod = (!test && ( (bits >> i) & 1) == 1);
        _modules[i % 3 + _moduleCount - 8 - 3][Math.floor(i / 3)] = mod;
      }
    };

    var setupTypeInfo = function(test, maskPattern) {

      var data = (_errorCorrectionLevel << 3) | maskPattern;
      var bits = QRUtil.getBCHTypeInfo(data);

      // vertical
      for (var i = 0; i < 15; i += 1) {

        var mod = (!test && ( (bits >> i) & 1) == 1);

        if (i < 6) {
          _modules[i][8] = mod;
        } else if (i < 8) {
          _modules[i + 1][8] = mod;
        } else {
          _modules[_moduleCount - 15 + i][8] = mod;
        }
      }

      // horizontal
      for (var i = 0; i < 15; i += 1) {

        var mod = (!test && ( (bits >> i) & 1) == 1);

        if (i < 8) {
          _modules[8][_moduleCount - i - 1] = mod;
        } else if (i < 9) {
          _modules[8][15 - i - 1 + 1] = mod;
        } else {
          _modules[8][15 - i - 1] = mod;
        }
      }

      // fixed module
      _modules[_moduleCount - 8][8] = (!test);
    };

    var mapData = function(data, maskPattern) {

      var inc = -1;
      var row = _moduleCount - 1;
      var bitIndex = 7;
      var byteIndex = 0;
      var maskFunc = QRUtil.getMaskFunction(maskPattern);

      for (var col = _moduleCount - 1; col > 0; col -= 2) {

        if (col == 6) col -= 1;

        while (true) {

          for (var c = 0; c < 2; c += 1) {

            if (_modules[row][col - c] == null) {

              var dark = false;

              if (byteIndex < data.length) {
                dark = ( ( (data[byteIndex] >>> bitIndex) & 1) == 1);
              }

              var mask = maskFunc(row, col - c);

              if (mask) {
                dark = !dark;
              }

              _modules[row][col - c] = dark;
              bitIndex -= 1;

              if (bitIndex == -1) {
                byteIndex += 1;
                bitIndex = 7;
              }
            }
          }

          row += inc;

          if (row < 0 || _moduleCount <= row) {
            row -= inc;
            inc = -inc;
            break;
          }
        }
      }
    };

    var createBytes = function(buffer, rsBlocks) {

      var offset = 0;

      var maxDcCount = 0;
      var maxEcCount = 0;

      var dcdata = new Array(rsBlocks.length);
      var ecdata = new Array(rsBlocks.length);

      for (var r = 0; r < rsBlocks.length; r += 1) {

        var dcCount = rsBlocks[r].dataCount;
        var ecCount = rsBlocks[r].totalCount - dcCount;

        maxDcCount = Math.max(maxDcCount, dcCount);
        maxEcCount = Math.max(maxEcCount, ecCount);

        dcdata[r] = new Array(dcCount);

        for (var i = 0; i < dcdata[r].length; i += 1) {
          dcdata[r][i] = 0xff & buffer.getBuffer()[i + offset];
        }
        offset += dcCount;

        var rsPoly = QRUtil.getErrorCorrectPolynomial(ecCount);
        var rawPoly = qrPolynomial(dcdata[r], rsPoly.getLength() - 1);

        var modPoly = rawPoly.mod(rsPoly);
        ecdata[r] = new Array(rsPoly.getLength() - 1);
        for (var i = 0; i < ecdata[r].length; i += 1) {
          var modIndex = i + modPoly.getLength() - ecdata[r].length;
          ecdata[r][i] = (modIndex >= 0)? modPoly.getAt(modIndex) : 0;
        }
      }

      var totalCodeCount = 0;
      for (var i = 0; i < rsBlocks.length; i += 1) {
        totalCodeCount += rsBlocks[i].totalCount;
      }

      var data = new Array(totalCodeCount);
      var index = 0;

      for (var i = 0; i < maxDcCount; i += 1) {
        for (var r = 0; r < rsBlocks.length; r += 1) {
          if (i < dcdata[r].length) {
            data[index] = dcdata[r][i];
            index += 1;
          }
        }
      }

      for (var i = 0; i < maxEcCount; i += 1) {
        for (var r = 0; r < rsBlocks.length; r += 1) {
          if (i < ecdata[r].length) {
            data[index] = ecdata[r][i];
            index += 1;
          }
        }
      }

      return data;
    };

    var createData = function(typeNumber, errorCorrectionLevel, dataList) {

      var rsBlocks = QRRSBlock.getRSBlocks(typeNumber, errorCorrectionLevel);

      var buffer = qrBitBuffer();

      for (var i = 0; i < dataList.length; i += 1) {
        var data = dataList[i];
        buffer.put(data.getMode(), 4);
        buffer.put(data.getLength(), QRUtil.getLengthInBits(data.getMode(), typeNumber) );
        data.write(buffer);
      }

      // calc num max data.
      var totalDataCount = 0;
      for (var i = 0; i < rsBlocks.length; i += 1) {
        totalDataCount += rsBlocks[i].dataCount;
      }

      if (buffer.getLengthInBits() > totalDataCount * 8) {
        throw 'code length overflow. ('
          + buffer.getLengthInBits()
          + '>'
          + totalDataCount * 8
          + ')';
      }

      // end code
      if (buffer.getLengthInBits() + 4 <= totalDataCount * 8) {
        buffer.put(0, 4);
      }

      // padding
      while (buffer.getLengthInBits() % 8 != 0) {
        buffer.putBit(false);
      }

      // padding
      while (true) {

        if (buffer.getLengthInBits() >= totalDataCount * 8) {
          break;
        }
        buffer.put(PAD0, 8);

        if (buffer.getLengthInBits() >= totalDataCount * 8) {
          break;
        }
        buffer.put(PAD1, 8);
      }

      return createBytes(buffer, rsBlocks);
    };

    _this.addData = function(data, mode) {

      mode = mode || 'Byte';

      var newData = null;

      switch(mode) {
      case 'Numeric' :
        newData = qrNumber(data);
        break;
      case 'Alphanumeric' :
        newData = qrAlphaNum(data);
        break;
      case 'Byte' :
        newData = qr8BitByte(data);
        break;
      case 'Kanji' :
        newData = qrKanji(data);
        break;
      default :
        throw 'mode:' + mode;
      }

      _dataList.push(newData);
      _dataCache = null;
    };

    _this.isDark = function(row, col) {
      if (row < 0 || _moduleCount <= row || col < 0 || _moduleCount <= col) {
        throw row + ',' + col;
      }
      return _modules[row][col];
    };

    _this.getModuleCount = function() {
      return _moduleCount;
    };

    _this.make = function() {
      if (_typeNumber < 1) {
        var typeNumber = 1;

        for (; typeNumber < 40; typeNumber++) {
          var rsBlocks = QRRSBlock.getRSBlocks(typeNumber, _errorCorrectionLevel);
          var buffer = qrBitBuffer();

          for (var i = 0; i < _dataList.length; i++) {
            var data = _dataList[i];
            buffer.put(data.getMode(), 4);
            buffer.put(data.getLength(), QRUtil.getLengthInBits(data.getMode(), typeNumber) );
            data.write(buffer);
          }

          var totalDataCount = 0;
          for (var i = 0; i < rsBlocks.length; i++) {
            totalDataCount += rsBlocks[i].dataCount;
          }

          if (buffer.getLengthInBits() <= totalDataCount * 8) {
            break;
          }
        }

        _typeNumber = typeNumber;
      }

      makeImpl(false, getBestMaskPattern() );
    };

    _this.createTableTag = function(cellSize, margin) {

      cellSize = cellSize || 2;
      margin = (typeof margin == 'undefined')? cellSize * 4 : margin;

      var qrHtml = '';

      qrHtml += '<table style="';
      qrHtml += ' border-width: 0px; border-style: none;';
      qrHtml += ' border-collapse: collapse;';
      qrHtml += ' padding: 0px; margin: ' + margin + 'px;';
      qrHtml += '">';
      qrHtml += '<tbody>';

      for (var r = 0; r < _this.getModuleCount(); r += 1) {

        qrHtml += '<tr>';

        for (var c = 0; c < _this.getModuleCount(); c += 1) {
          qrHtml += '<td style="';
          qrHtml += ' border-width: 0px; border-style: none;';
          qrHtml += ' border-collapse: collapse;';
          qrHtml += ' padding: 0px; margin: 0px;';
          qrHtml += ' width: ' + cellSize + 'px;';
          qrHtml += ' height: ' + cellSize + 'px;';
          qrHtml += ' background-color: ';
          qrHtml += _this.isDark(r, c)? '#000000' : '#ffffff';
          qrHtml += ';';
          qrHtml += '"/>';
        }

        qrHtml += '</tr>';
      }

      qrHtml += '</tbody>';
      qrHtml += '</table>';

      return qrHtml;
    };

    _this.createSvgTag = function(cellSize, margin, alt, title) {

      var opts = {};
      if (typeof arguments[0] == 'object') {
        // Called by options.
        opts = arguments[0];
        // overwrite cellSize and margin.
        cellSize = opts.cellSize;
        margin = opts.margin;
        alt = opts.alt;
        title = opts.title;
      }

      cellSize = cellSize || 2;
      margin = (typeof margin == 'undefined')? cellSize * 4 : margin;

      // Compose alt property surrogate
      alt = (typeof alt === 'string') ? {text: alt} : alt || {};
      alt.text = alt.text || null;
      alt.id = (alt.text) ? alt.id || 'qrcode-description' : null;

      // Compose title property surrogate
      title = (typeof title === 'string') ? {text: title} : title || {};
      title.text = title.text || null;
      title.id = (title.text) ? title.id || 'qrcode-title' : null;

      var size = _this.getModuleCount() * cellSize + margin * 2;
      var c, mc, r, mr, qrSvg='', rect;

      rect = 'l' + cellSize + ',0 0,' + cellSize +
        ' -' + cellSize + ',0 0,-' + cellSize + 'z ';

      qrSvg += '<svg version="1.1" xmlns="http://www.w3.org/2000/svg"';
      qrSvg += !opts.scalable ? ' width="' + size + 'px" height="' + size + 'px"' : '';
      qrSvg += ' viewBox="0 0 ' + size + ' ' + size + '" ';
      qrSvg += ' preserveAspectRatio="xMinYMin meet"';
      qrSvg += (title.text || alt.text) ? ' role="img" aria-labelledby="' +
          escapeXml([title.id, alt.id].join(' ').trim() ) + '"' : '';
      qrSvg += '>';
      qrSvg += (title.text) ? '<title id="' + escapeXml(title.id) + '">' +
          escapeXml(title.text) + '</title>' : '';
      qrSvg += (alt.text) ? '<description id="' + escapeXml(alt.id) + '">' +
          escapeXml(alt.text) + '</description>' : '';
      qrSvg += '<rect width="100%" height="100%" fill="white" cx="0" cy="0"/>';
      qrSvg += '<path d="';

      for (r = 0; r < _this.getModuleCount(); r += 1) {
        mr = r * cellSize + margin;
        for (c = 0; c < _this.getModuleCount(); c += 1) {
          if (_this.isDark(r, c) ) {
            mc = c*cellSize+margin;
            qrSvg += 'M' + mc + ',' + mr + rect;
          }
        }
      }

      qrSvg += '" stroke="transparent" fill="black"/>';
      qrSvg += '</svg>';

      return qrSvg;
    };

    _this.createDataURL = function(cellSize, margin) {

      cellSize = cellSize || 2;
      margin = (typeof margin == 'undefined')? cellSize * 4 : margin;

      var size = _this.getModuleCount() * cellSize + margin * 2;
      var min = margin;
      var max = size - margin;

      return createDataURL(size, size, function(x, y) {
        if (min <= x && x < max && min <= y && y < max) {
          var c = Math.floor( (x - min) / cellSize);
          var r = Math.floor( (y - min) / cellSize);
          return _this.isDark(r, c)? 0 : 1;
        } else {
          return 1;
        }
      } );
    };

    _this.createImgTag = function(cellSize, margin, alt) {

      cellSize = cellSize || 2;
      margin = (typeof margin == 'undefined')? cellSize * 4 : margin;

      var size = _this.getModuleCount() * cellSize + margin * 2;

      var img = '';
      img += '<img';
      img += '\u0020src="';
      img += _this.createDataURL(cellSize, margin);
      img += '"';
      img += '\u0020width="';
      img += size;
      img += '"';
      img += '\u0020height="';
      img += size;
      img += '"';
      if (alt) {
        img += '\u0020alt="';
        img += escapeXml(alt);
        img += '"';
      }
      img += '/>';

      return img;
    };

    var escapeXml = function(s) {
      var escaped = '';
      for (var i = 0; i < s.length; i += 1) {
        var c = s.charAt(i);
        switch(c) {
        case '<': escaped += '&lt;'; break;
        case '>': escaped += '&gt;'; break;
        case '&': escaped += '&amp;'; break;
        case '"': escaped += '&quot;'; break;
        default : escaped += c; break;
        }
      }
      return escaped;
    };

    var _createHalfASCII = function(margin) {
      var cellSize = 1;
      margin = (typeof margin == 'undefined')? cellSize * 2 : margin;

      var size = _this.getModuleCount() * cellSize + margin * 2;
      var min = margin;
      var max = size - margin;

      var y, x, r1, r2, p;

      var blocks = {
        '██': '█',
        '█ ': '▀',
        ' █': '▄',
        '  ': ' '
      };

      var blocksLastLineNoMargin = {
        '██': '▀',
        '█ ': '▀',
        ' █': ' ',
        '  ': ' '
      };

      var ascii = '';
      for (y = 0; y < size; y += 2) {
        r1 = Math.floor((y - min) / cellSize);
        r2 = Math.floor((y + 1 - min) / cellSize);
        for (x = 0; x < size; x += 1) {
          p = '█';

          if (min <= x && x < max && min <= y && y < max && _this.isDark(r1, Math.floor((x - min) / cellSize))) {
            p = ' ';
          }

          if (min <= x && x < max && min <= y+1 && y+1 < max && _this.isDark(r2, Math.floor((x - min) / cellSize))) {
            p += ' ';
          }
          else {
            p += '█';
          }

          // Output 2 characters per pixel, to create full square. 1 character per pixels gives only half width of square.
          ascii += (margin < 1 && y+1 >= max) ? blocksLastLineNoMargin[p] : blocks[p];
        }

        ascii += '\n';
      }

      if (size % 2 && margin > 0) {
        return ascii.substring(0, ascii.length - size - 1) + Array(size+1).join('▀');
      }

      return ascii.substring(0, ascii.length-1);
    };

    _this.createASCII = function(cellSize, margin) {
      cellSize = cellSize || 1;

      if (cellSize < 2) {
        return _createHalfASCII(margin);
      }

      cellSize -= 1;
      margin = (typeof margin == 'undefined')? cellSize * 2 : margin;

      var size = _this.getModuleCount() * cellSize + margin * 2;
      var min = margin;
      var max = size - margin;

      var y, x, r, p;

      var white = Array(cellSize+1).join('██');
      var black = Array(cellSize+1).join('  ');

      var ascii = '';
      var line = '';
      for (y = 0; y < size; y += 1) {
        r = Math.floor( (y - min) / cellSize);
        line = '';
        for (x = 0; x < size; x += 1) {
          p = 1;

          if (min <= x && x < max && min <= y && y < max && _this.isDark(r, Math.floor((x - min) / cellSize))) {
            p = 0;
          }

          // Output 2 characters per pixel, to create full square. 1 character per pixels gives only half width of square.
          line += p ? white : black;
        }

        for (r = 0; r < cellSize; r += 1) {
          ascii += line + '\n';
        }
      }

      return ascii.substring(0, ascii.length-1);
    };

    _this.renderTo2dContext = function(context, cellSize) {
      cellSize = cellSize || 2;
      var length = _this.getModuleCount();
      for (var row = 0; row < length; row++) {
        for (var col = 0; col < length; col++) {
          context.fillStyle = _this.isDark(row, col) ? 'black' : 'white';
          context.fillRect(row * cellSize, col * cellSize, cellSize, cellSize);
        }
      }
    }

    return _this;
  };

  //---------------------------------------------------------------------
  // qrcode.stringToBytes
  //---------------------------------------------------------------------

  qrcode.stringToBytesFuncs = {
    'default' : function(s) {
      var bytes = [];
      for (var i = 0; i < s.length; i += 1) {
        var c = s.charCodeAt(i);
        bytes.push(c & 0xff);
      }
      return bytes;
    }
  };

  qrcode.stringToBytes = qrcode.stringToBytesFuncs['default'];

  //---------------------------------------------------------------------
  // qrcode.createStringToBytes
  //---------------------------------------------------------------------

  /**
   * @param unicodeData base64 string of byte array.
   * [16bit Unicode],[16bit Bytes], ...
   * @param numChars
   */
  qrcode.createStringToBytes = function(unicodeData, numChars) {

    // create conversion map.

    var unicodeMap = function() {

      var bin = base64DecodeInputStream(unicodeData);
      var read = function() {
        var b = bin.read();
        if (b == -1) throw 'eof';
        return b;
      };

      var count = 0;
      var unicodeMap = {};
      while (true) {
        var b0 = bin.read();
        if (b0 == -1) break;
        var b1 = read();
        var b2 = read();
        var b3 = read();
        var k = String.fromCharCode( (b0 << 8) | b1);
        var v = (b2 << 8) | b3;
        unicodeMap[k] = v;
        count += 1;
      }
      if (count != numChars) {
        throw count + ' != ' + numChars;
      }

      return unicodeMap;
    }();

    var unknownChar = '?'.charCodeAt(0);

    return function(s) {
      var bytes = [];
      for (var i = 0; i < s.length; i += 1) {
        var c = s.charCodeAt(i);
        if (c < 128) {
          bytes.push(c);
        } else {
          var b = unicodeMap[s.charAt(i)];
          if (typeof b == 'number') {
            if ( (b & 0xff) == b) {
              // 1byte
              bytes.push(b);
            } else {
              // 2bytes
              bytes.push(b >>> 8);
              bytes.push(b & 0xff);
            }
          } else {
            bytes.push(unknownChar);
          }
        }
      }
      return bytes;
    };
  };

  //---------------------------------------------------------------------
  // QRMode
  //---------------------------------------------------------------------

  var QRMode = {
    MODE_NUMBER :    1 << 0,
    MODE_ALPHA_NUM : 1 << 1,
    MODE_8BIT_BYTE : 1 << 2,
    MODE_KANJI :     1 << 3
  };

  //---------------------------------------------------------------------
  // QRErrorCorrectionLevel
  //---------------------------------------------------------------------

  var QRErrorCorrectionLevel = {
    L : 1,
    M : 0,
    Q : 3,
    H : 2
  };

  //---------------------------------------------------------------------
  // QRMaskPattern
  //---------------------------------------------------------------------

  var QRMaskPattern = {
    PATTERN000 : 0,
    PATTERN001 : 1,
    PATTERN010 : 2,
    PATTERN011 : 3,
    PATTERN100 : 4,
    PATTERN101 : 5,
    PATTERN110 : 6,
    PATTERN111 : 7
  };

  //---------------------------------------------------------------------
  // QRUtil
  //---------------------------------------------------------------------

  var QRUtil = function() {

    var PATTERN_POSITION_TABLE = [
      [],
      [6, 18],
      [6, 22],
      [6, 26],
      [6, 30],
      [6, 34],
      [6, 22, 38],
      [6, 24, 42],
      [6, 26, 46],
      [6, 28, 50],
      [6, 30, 54],
      [6, 32, 58],
      [6, 34, 62],
      [6, 26, 46, 66],
      [6, 26, 48, 70],
      [6, 26, 50, 74],
      [6, 30, 54, 78],
      [6, 30, 56, 82],
      [6, 30, 58, 86],
      [6, 34, 62, 90],
      [6, 28, 50, 72, 94],
      [6, 26, 50, 74, 98],
      [6, 30, 54, 78, 102],
      [6, 28, 54, 80, 106],
      [6, 32, 58, 84, 110],
      [6, 30, 58, 86, 114],
      [6, 34, 62, 90, 118],
      [6, 26, 50, 74, 98, 122],
      [6, 30, 54, 78, 102, 126],
      [6, 26, 52, 78, 104, 130],
      [6, 30, 56, 82, 108, 134],
      [6, 34, 60, 86, 112, 138],
      [6, 30, 58, 86, 114, 142],
      [6, 34, 62, 90, 118, 146],
      [6, 30, 54, 78, 102, 126, 150],
      [6, 24, 50, 76, 102, 128, 154],
      [6, 28, 54, 80, 106, 132, 158],
      [6, 32, 58, 84, 110, 136, 162],
      [6, 26, 54, 82, 110, 138, 166],
      [6, 30, 58, 86, 114, 142, 170]
    ];
    var G15 = (1 << 10) | (1 << 8) | (1 << 5) | (1 << 4) | (1 << 2) | (1 << 1) | (1 << 0);
    var G18 = (1 << 12) | (1 << 11) | (1 << 10) | (1 << 9) | (1 << 8) | (1 << 5) | (1 << 2) | (1 << 0);
    var G15_MASK = (1 << 14) | (1 << 12) | (1 << 10) | (1 << 4) | (1 << 1);

    var _this = {};

    var getBCHDigit = function(data) {
      var digit = 0;
      while (data != 0) {
        digit += 1;
        data >>>= 1;
      }
      return digit;
    };

    _this.getBCHTypeInfo = function(data) {
      var d = data << 10;
      while (getBCHDigit(d) - getBCHDigit(G15) >= 0) {
        d ^= (G15 << (getBCHDigit(d) - getBCHDigit(G15) ) );
      }
      return ( (data << 10) | d) ^ G15_MASK;
    };

    _this.getBCHTypeNumber = function(data) {
      var d = data << 12;
      while (getBCHDigit(d) - getBCHDigit(G18) >= 0) {
        d ^= (G18 << (getBCHDigit(d) - getBCHDigit(G18) ) );
      }
      return (data << 12) | d;
    };

    _this.getPatternPosition = function(typeNumber) {
      return PATTERN_POSITION_TABLE[typeNumber - 1];
    };

    _this.getMaskFunction = function(maskPattern) {

      switch (maskPattern) {

      case QRMaskPattern.PATTERN000 :
        return function(i, j) { return (i + j) % 2 == 0; };
      case QRMaskPattern.PATTERN001 :
        return function(i, j) { return i % 2 == 0; };
      case QRMaskPattern.PATTERN010 :
        return function(i, j) { return j % 3 == 0; };
      case QRMaskPattern.PATTERN011 :
        return function(i, j) { return (i + j) % 3 == 0; };
      case QRMaskPattern.PATTERN100 :
        return function(i, j) { return (Math.floor(i / 2) + Math.floor(j / 3) ) % 2 == 0; };
      case QRMaskPattern.PATTERN101 :
        return function(i, j) { return (i * j) % 2 + (i * j) % 3 == 0; };
      case QRMaskPattern.PATTERN110 :
        return function(i, j) { return ( (i * j) % 2 + (i * j) % 3) % 2 == 0; };
      case QRMaskPattern.PATTERN111 :
        return function(i, j) { return ( (i * j) % 3 + (i + j) % 2) % 2 == 0; };

      default :
        throw 'bad maskPattern:' + maskPattern;
      }
    };

    _this.getErrorCorrectPolynomial = function(errorCorrectLength) {
      var a = qrPolynomial([1], 0);
      for (var i = 0; i < errorCorrectLength; i += 1) {
        a = a.multiply(qrPolynomial([1, QRMath.gexp(i)], 0) );
      }
      return a;
    };

    _this.getLengthInBits = function(mode, type) {

      if (1 <= type && type < 10) {

        // 1 - 9

        switch(mode) {
        case QRMode.MODE_NUMBER    : return 10;
        case QRMode.MODE_ALPHA_NUM : return 9;
        case QRMode.MODE_8BIT_BYTE : return 8;
        case QRMode.MODE_KANJI     : return 8;
        default :
          throw 'mode:' + mode;
        }

      } else if (type < 27) {

        // 10 - 26

        switch(mode) {
        case QRMode.MODE_NUMBER    : return 12;
        case QRMode.MODE_ALPHA_NUM : return 11;
        case QRMode.MODE_8BIT_BYTE : return 16;
        case QRMode.MODE_KANJI     : return 10;
        default :
          throw 'mode:' + mode;
        }

      } else if (type < 41) {

        // 27 - 40

        switch(mode) {
        case QRMode.MODE_NUMBER    : return 14;
        case QRMode.MODE_ALPHA_NUM : return 13;
        case QRMode.MODE_8BIT_BYTE : return 16;
        case QRMode.MODE_KANJI     : return 12;
        default :
          throw 'mode:' + mode;
        }

      } else {
        throw 'type:' + type;
      }
    };

    _this.getLostPoint = function(qrcode) {

      var moduleCount = qrcode.getModuleCount();

      var lostPoint = 0;

      // LEVEL1

      for (var row = 0; row < moduleCount; row += 1) {
        for (var col = 0; col < moduleCount; col += 1) {

          var sameCount = 0;
          var dark = qrcode.isDark(row, col);

          for (var r = -1; r <= 1; r += 1) {

            if (row + r < 0 || moduleCount <= row + r) {
              continue;
            }

            for (var c = -1; c <= 1; c += 1) {

              if (col + c < 0 || moduleCount <= col + c) {
                continue;
              }

              if (r == 0 && c == 0) {
                continue;
              }

              if (dark == qrcode.isDark(row + r, col + c) ) {
                sameCount += 1;
              }
            }
          }

          if (sameCount > 5) {
            lostPoint += (3 + sameCount - 5);
          }
        }
      };

      // LEVEL2

      for (var row = 0; row < moduleCount - 1; row += 1) {
        for (var col = 0; col < moduleCount - 1; col += 1) {
          var count = 0;
          if (qrcode.isDark(row, col) ) count += 1;
          if (qrcode.isDark(row + 1, col) ) count += 1;
          if (qrcode.isDark(row, col + 1) ) count += 1;
          if (qrcode.isDark(row + 1, col + 1) ) count += 1;
          if (count == 0 || count == 4) {
            lostPoint += 3;
          }
        }
      }

      // LEVEL3

      for (var row = 0; row < moduleCount; row += 1) {
        for (var col = 0; col < moduleCount - 6; col += 1) {
          if (qrcode.isDark(row, col)
              && !qrcode.isDark(row, col + 1)
              &&  qrcode.isDark(row, col + 2)
              &&  qrcode.isDark(row, col + 3)
              &&  qrcode.isDark(row, col + 4)
              && !qrcode.isDark(row, col + 5)
              &&  qrcode.isDark(row, col + 6) ) {
            lostPoint += 40;
          }
        }
      }

      for (var col = 0; col < moduleCount; col += 1) {
        for (var row = 0; row < moduleCount - 6; row += 1) {
          if (qrcode.isDark(row, col)
              && !qrcode.isDark(row + 1, col)
              &&  qrcode.isDark(row + 2, col)
              &&  qrcode.isDark(row + 3, col)
              &&  qrcode.isDark(row + 4, col)
              && !qrcode.isDark(row + 5, col)
              &&  qrcode.isDark(row + 6, col) ) {
            lostPoint += 40;
          }
        }
      }

      // LEVEL4

      var darkCount = 0;

      for (var col = 0; col < moduleCount; col += 1) {
        for (var row = 0; row < moduleCount; row += 1) {
          if (qrcode.isDark(row, col) ) {
            darkCount += 1;
          }
        }
      }

      var ratio = Math.abs(100 * darkCount / moduleCount / moduleCount - 50) / 5;
      lostPoint += ratio * 10;

      return lostPoint;
    };

    return _this;
  }();

  //---------------------------------------------------------------------
  // QRMath
  //---------------------------------------------------------------------

  var QRMath = function() {

    var EXP_TABLE = new Array(256);
    var LOG_TABLE = new Array(256);

    // initialize tables
    for (var i = 0; i < 8; i += 1) {
      EXP_TABLE[i] = 1 << i;
    }
    for (var i = 8; i < 256; i += 1) {
      EXP_TABLE[i] = EXP_TABLE[i - 4]
        ^ EXP_TABLE[i - 5]
        ^ EXP_TABLE[i - 6]
        ^ EXP_TABLE[i - 8];
    }
    for (var i = 0; i < 255; i += 1) {
      LOG_TABLE[EXP_TABLE[i] ] = i;
    }

    var _this = {};

    _this.glog = function(n) {

      if (n < 1) {
        throw 'glog(' + n + ')';
      }

      return LOG_TABLE[n];
    };

    _this.gexp = function(n) {

      while (n < 0) {
        n += 255;
      }

      while (n >= 256) {
        n -= 255;
      }

      return EXP_TABLE[n];
    };

    return _this;
  }();

  //---------------------------------------------------------------------
  // qrPolynomial
  //---------------------------------------------------------------------

  function qrPolynomial(num, shift) {

    if (typeof num.length == 'undefined') {
      throw num.length + '/' + shift;
    }

    var _num = function() {
      var offset = 0;
      while (offset < num.length && num[offset] == 0) {
        offset += 1;
      }
      var _num = new Array(num.length - offset + shift);
      for (var i = 0; i < num.length - offset; i += 1) {
        _num[i] = num[i + offset];
      }
      return _num;
    }();

    var _this = {};

    _this.getAt = function(index) {
      return _num[index];
    };

    _this.getLength = function() {
      return _num.length;
    };

    _this.multiply = function(e) {

      var num = new Array(_this.getLength() + e.getLength() - 1);

      for (var i = 0; i < _this.getLength(); i += 1) {
        for (var j = 0; j < e.getLength(); j += 1) {
          num[i + j] ^= QRMath.gexp(QRMath.glog(_this.getAt(i) ) + QRMath.glog(e.getAt(j) ) );
        }
      }

      return qrPolynomial(num, 0);
    };

    _this.mod = function(e) {

      if (_this.getLength() - e.getLength() < 0) {
        return _this;
      }

      var ratio = QRMath.glog(_this.getAt(0) ) - QRMath.glog(e.getAt(0) );

      var num = new Array(_this.getLength() );
      for (var i = 0; i < _this.getLength(); i += 1) {
        num[i] = _this.getAt(i);
      }

      for (var i = 0; i < e.getLength(); i += 1) {
        num[i] ^= QRMath.gexp(QRMath.glog(e.getAt(i) ) + ratio);
      }

      // recursive call
      return qrPolynomial(num, 0).mod(e);
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // QRRSBlock
  //---------------------------------------------------------------------

  var QRRSBlock = function() {

    var RS_BLOCK_TABLE = [

      // L
      // M
      // Q
      // H

      // 1
      [1, 26, 19],
      [1, 26, 16],
      [1, 26, 13],
      [1, 26, 9],

      // 2
      [1, 44, 34],
      [1, 44, 28],
      [1, 44, 22],
      [1, 44, 16],

      // 3
      [1, 70, 55],
      [1, 70, 44],
      [2, 35, 17],
      [2, 35, 13],

      // 4
      [1, 100, 80],
      [2, 50, 32],
      [2, 50, 24],
      [4, 25, 9],

      // 5
      [1, 134, 108],
      [2, 67, 43],
      [2, 33, 15, 2, 34, 16],
      [2, 33, 11, 2, 34, 12],

      // 6
      [2, 86, 68],
      [4, 43, 27],
      [4, 43, 19],
      [4, 43, 15],

      // 7
      [2, 98, 78],
      [4, 49, 31],
      [2, 32, 14, 4, 33, 15],
      [4, 39, 13, 1, 40, 14],

      // 8
      [2, 121, 97],
      [2, 60, 38, 2, 61, 39],
      [4, 40, 18, 2, 41, 19],
      [4, 40, 14, 2, 41, 15],

      // 9
      [2, 146, 116],
      [3, 58, 36, 2, 59, 37],
      [4, 36, 16, 4, 37, 17],
      [4, 36, 12, 4, 37, 13],

      // 10
      [2, 86, 68, 2, 87, 69],
      [4, 69, 43, 1, 70, 44],
      [6, 43, 19, 2, 44, 20],
      [6, 43, 15, 2, 44, 16],

      // 11
      [4, 101, 81],
      [1, 80, 50, 4, 81, 51],
      [4, 50, 22, 4, 51, 23],
      [3, 36, 12, 8, 37, 13],

      // 12
      [2, 116, 92, 2, 117, 93],
      [6, 58, 36, 2, 59, 37],
      [4, 46, 20, 6, 47, 21],
      [7, 42, 14, 4, 43, 15],

      // 13
      [4, 133, 107],
      [8, 59, 37, 1, 60, 38],
      [8, 44, 20, 4, 45, 21],
      [12, 33, 11, 4, 34, 12],

      // 14
      [3, 145, 115, 1, 146, 116],
      [4, 64, 40, 5, 65, 41],
      [11, 36, 16, 5, 37, 17],
      [11, 36, 12, 5, 37, 13],

      // 15
      [5, 109, 87, 1, 110, 88],
      [5, 65, 41, 5, 66, 42],
      [5, 54, 24, 7, 55, 25],
      [11, 36, 12, 7, 37, 13],

      // 16
      [5, 122, 98, 1, 123, 99],
      [7, 73, 45, 3, 74, 46],
      [15, 43, 19, 2, 44, 20],
      [3, 45, 15, 13, 46, 16],

      // 17
      [1, 135, 107, 5, 136, 108],
      [10, 74, 46, 1, 75, 47],
      [1, 50, 22, 15, 51, 23],
      [2, 42, 14, 17, 43, 15],

      // 18
      [5, 150, 120, 1, 151, 121],
      [9, 69, 43, 4, 70, 44],
      [17, 50, 22, 1, 51, 23],
      [2, 42, 14, 19, 43, 15],

      // 19
      [3, 141, 113, 4, 142, 114],
      [3, 70, 44, 11, 71, 45],
      [17, 47, 21, 4, 48, 22],
      [9, 39, 13, 16, 40, 14],

      // 20
      [3, 135, 107, 5, 136, 108],
      [3, 67, 41, 13, 68, 42],
      [15, 54, 24, 5, 55, 25],
      [15, 43, 15, 10, 44, 16],

      // 21
      [4, 144, 116, 4, 145, 117],
      [17, 68, 42],
      [17, 50, 22, 6, 51, 23],
      [19, 46, 16, 6, 47, 17],

      // 22
      [2, 139, 111, 7, 140, 112],
      [17, 74, 46],
      [7, 54, 24, 16, 55, 25],
      [34, 37, 13],

      // 23
      [4, 151, 121, 5, 152, 122],
      [4, 75, 47, 14, 76, 48],
      [11, 54, 24, 14, 55, 25],
      [16, 45, 15, 14, 46, 16],

      // 24
      [6, 147, 117, 4, 148, 118],
      [6, 73, 45, 14, 74, 46],
      [11, 54, 24, 16, 55, 25],
      [30, 46, 16, 2, 47, 17],

      // 25
      [8, 132, 106, 4, 133, 107],
      [8, 75, 47, 13, 76, 48],
      [7, 54, 24, 22, 55, 25],
      [22, 45, 15, 13, 46, 16],

      // 26
      [10, 142, 114, 2, 143, 115],
      [19, 74, 46, 4, 75, 47],
      [28, 50, 22, 6, 51, 23],
      [33, 46, 16, 4, 47, 17],

      // 27
      [8, 152, 122, 4, 153, 123],
      [22, 73, 45, 3, 74, 46],
      [8, 53, 23, 26, 54, 24],
      [12, 45, 15, 28, 46, 16],

      // 28
      [3, 147, 117, 10, 148, 118],
      [3, 73, 45, 23, 74, 46],
      [4, 54, 24, 31, 55, 25],
      [11, 45, 15, 31, 46, 16],

      // 29
      [7, 146, 116, 7, 147, 117],
      [21, 73, 45, 7, 74, 46],
      [1, 53, 23, 37, 54, 24],
      [19, 45, 15, 26, 46, 16],

      // 30
      [5, 145, 115, 10, 146, 116],
      [19, 75, 47, 10, 76, 48],
      [15, 54, 24, 25, 55, 25],
      [23, 45, 15, 25, 46, 16],

      // 31
      [13, 145, 115, 3, 146, 116],
      [2, 74, 46, 29, 75, 47],
      [42, 54, 24, 1, 55, 25],
      [23, 45, 15, 28, 46, 16],

      // 32
      [17, 145, 115],
      [10, 74, 46, 23, 75, 47],
      [10, 54, 24, 35, 55, 25],
      [19, 45, 15, 35, 46, 16],

      // 33
      [17, 145, 115, 1, 146, 116],
      [14, 74, 46, 21, 75, 47],
      [29, 54, 24, 19, 55, 25],
      [11, 45, 15, 46, 46, 16],

      // 34
      [13, 145, 115, 6, 146, 116],
      [14, 74, 46, 23, 75, 47],
      [44, 54, 24, 7, 55, 25],
      [59, 46, 16, 1, 47, 17],

      // 35
      [12, 151, 121, 7, 152, 122],
      [12, 75, 47, 26, 76, 48],
      [39, 54, 24, 14, 55, 25],
      [22, 45, 15, 41, 46, 16],

      // 36
      [6, 151, 121, 14, 152, 122],
      [6, 75, 47, 34, 76, 48],
      [46, 54, 24, 10, 55, 25],
      [2, 45, 15, 64, 46, 16],

      // 37
      [17, 152, 122, 4, 153, 123],
      [29, 74, 46, 14, 75, 47],
      [49, 54, 24, 10, 55, 25],
      [24, 45, 15, 46, 46, 16],

      // 38
      [4, 152, 122, 18, 153, 123],
      [13, 74, 46, 32, 75, 47],
      [48, 54, 24, 14, 55, 25],
      [42, 45, 15, 32, 46, 16],

      // 39
      [20, 147, 117, 4, 148, 118],
      [40, 75, 47, 7, 76, 48],
      [43, 54, 24, 22, 55, 25],
      [10, 45, 15, 67, 46, 16],

      // 40
      [19, 148, 118, 6, 149, 119],
      [18, 75, 47, 31, 76, 48],
      [34, 54, 24, 34, 55, 25],
      [20, 45, 15, 61, 46, 16]
    ];

    var qrRSBlock = function(totalCount, dataCount) {
      var _this = {};
      _this.totalCount = totalCount;
      _this.dataCount = dataCount;
      return _this;
    };

    var _this = {};

    var getRsBlockTable = function(typeNumber, errorCorrectionLevel) {

      switch(errorCorrectionLevel) {
      case QRErrorCorrectionLevel.L :
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 0];
      case QRErrorCorrectionLevel.M :
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 1];
      case QRErrorCorrectionLevel.Q :
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 2];
      case QRErrorCorrectionLevel.H :
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 3];
      default :
        return undefined;
      }
    };

    _this.getRSBlocks = function(typeNumber, errorCorrectionLevel) {

      var rsBlock = getRsBlockTable(typeNumber, errorCorrectionLevel);

      if (typeof rsBlock == 'undefined') {
        throw 'bad rs block @ typeNumber:' + typeNumber +
            '/errorCorrectionLevel:' + errorCorrectionLevel;
      }

      var length = rsBlock.length / 3;

      var list = [];

      for (var i = 0; i < length; i += 1) {

        var count = rsBlock[i * 3 + 0];
        var totalCount = rsBlock[i * 3 + 1];
        var dataCount = rsBlock[i * 3 + 2];

        for (var j = 0; j < count; j += 1) {
          list.push(qrRSBlock(totalCount, dataCount) );
        }
      }

      return list;
    };

    return _this;
  }();

  //---------------------------------------------------------------------
  // qrBitBuffer
  //---------------------------------------------------------------------

  var qrBitBuffer = function() {

    var _buffer = [];
    var _length = 0;

    var _this = {};

    _this.getBuffer = function() {
      return _buffer;
    };

    _this.getAt = function(index) {
      var bufIndex = Math.floor(index / 8);
      return ( (_buffer[bufIndex] >>> (7 - index % 8) ) & 1) == 1;
    };

    _this.put = function(num, length) {
      for (var i = 0; i < length; i += 1) {
        _this.putBit( ( (num >>> (length - i - 1) ) & 1) == 1);
      }
    };

    _this.getLengthInBits = function() {
      return _length;
    };

    _this.putBit = function(bit) {

      var bufIndex = Math.floor(_length / 8);
      if (_buffer.length <= bufIndex) {
        _buffer.push(0);
      }

      if (bit) {
        _buffer[bufIndex] |= (0x80 >>> (_length % 8) );
      }

      _length += 1;
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // qrNumber
  //---------------------------------------------------------------------

  var qrNumber = function(data) {

    var _mode = QRMode.MODE_NUMBER;
    var _data = data;

    var _this = {};

    _this.getMode = function() {
      return _mode;
    };

    _this.getLength = function(buffer) {
      return _data.length;
    };

    _this.write = function(buffer) {

      var data = _data;

      var i = 0;

      while (i + 2 < data.length) {
        buffer.put(strToNum(data.substring(i, i + 3) ), 10);
        i += 3;
      }

      if (i < data.length) {
        if (data.length - i == 1) {
          buffer.put(strToNum(data.substring(i, i + 1) ), 4);
        } else if (data.length - i == 2) {
          buffer.put(strToNum(data.substring(i, i + 2) ), 7);
        }
      }
    };

    var strToNum = function(s) {
      var num = 0;
      for (var i = 0; i < s.length; i += 1) {
        num = num * 10 + chatToNum(s.charAt(i) );
      }
      return num;
    };

    var chatToNum = function(c) {
      if ('0' <= c && c <= '9') {
        return c.charCodeAt(0) - '0'.charCodeAt(0);
      }
      throw 'illegal char :' + c;
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // qrAlphaNum
  //---------------------------------------------------------------------

  var qrAlphaNum = function(data) {

    var _mode = QRMode.MODE_ALPHA_NUM;
    var _data = data;

    var _this = {};

    _this.getMode = function() {
      return _mode;
    };

    _this.getLength = function(buffer) {
      return _data.length;
    };

    _this.write = function(buffer) {

      var s = _data;

      var i = 0;

      while (i + 1 < s.length) {
        buffer.put(
          getCode(s.charAt(i) ) * 45 +
          getCode(s.charAt(i + 1) ), 11);
        i += 2;
      }

      if (i < s.length) {
        buffer.put(getCode(s.charAt(i) ), 6);
      }
    };

    var getCode = function(c) {

      if ('0' <= c && c <= '9') {
        return c.charCodeAt(0) - '0'.charCodeAt(0);
      } else if ('A' <= c && c <= 'Z') {
        return c.charCodeAt(0) - 'A'.charCodeAt(0) + 10;
      } else {
        switch (c) {
        case ' ' : return 36;
        case '$' : return 37;
        case '%' : return 38;
        case '*' : return 39;
        case '+' : return 40;
        case '-' : return 41;
        case '.' : return 42;
        case '/' : return 43;
        case ':' : return 44;
        default :
          throw 'illegal char :' + c;
        }
      }
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // qr8BitByte
  //---------------------------------------------------------------------

  var qr8BitByte = function(data) {

    var _mode = QRMode.MODE_8BIT_BYTE;
    var _data = data;
    var _bytes = qrcode.stringToBytes(data);

    var _this = {};

    _this.getMode = function() {
      return _mode;
    };

    _this.getLength = function(buffer) {
      return _bytes.length;
    };

    _this.write = function(buffer) {
      for (var i = 0; i < _bytes.length; i += 1) {
        buffer.put(_bytes[i], 8);
      }
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // qrKanji
  //---------------------------------------------------------------------

  var qrKanji = function(data) {

    var _mode = QRMode.MODE_KANJI;
    var _data = data;

    var stringToBytes = qrcode.stringToBytesFuncs['SJIS'];
    if (!stringToBytes) {
      throw 'sjis not supported.';
    }
    !function(c, code) {
      // self test for sjis support.
      var test = stringToBytes(c);
      if (test.length != 2 || ( (test[0] << 8) | test[1]) != code) {
        throw 'sjis not supported.';
      }
    }('\u53cb', 0x9746);

    var _bytes = stringToBytes(data);

    var _this = {};

    _this.getMode = function() {
      return _mode;
    };

    _this.getLength = function(buffer) {
      return ~~(_bytes.length / 2);
    };

    _this.write = function(buffer) {

      var data = _bytes;

      var i = 0;

      while (i + 1 < data.length) {

        var c = ( (0xff & data[i]) << 8) | (0xff & data[i + 1]);

        if (0x8140 <= c && c <= 0x9FFC) {
          c -= 0x8140;
        } else if (0xE040 <= c && c <= 0xEBBF) {
          c -= 0xC140;
        } else {
          throw 'illegal char at ' + (i + 1) + '/' + c;
        }

        c = ( (c >>> 8) & 0xff) * 0xC0 + (c & 0xff);

        buffer.put(c, 13);

        i += 2;
      }

      if (i < data.length) {
        throw 'illegal char at ' + (i + 1);
      }
    };

    return _this;
  };

  //=====================================================================
  // GIF Support etc.
  //

  //---------------------------------------------------------------------
  // byteArrayOutputStream
  //---------------------------------------------------------------------

  var byteArrayOutputStream = function() {

    var _bytes = [];

    var _this = {};

    _this.writeByte = function(b) {
      _bytes.push(b & 0xff);
    };

    _this.writeShort = function(i) {
      _this.writeByte(i);
      _this.writeByte(i >>> 8);
    };

    _this.writeBytes = function(b, off, len) {
      off = off || 0;
      len = len || b.length;
      for (var i = 0; i < len; i += 1) {
        _this.writeByte(b[i + off]);
      }
    };

    _this.writeString = function(s) {
      for (var i = 0; i < s.length; i += 1) {
        _this.writeByte(s.charCodeAt(i) );
      }
    };

    _this.toByteArray = function() {
      return _bytes;
    };

    _this.toString = function() {
      var s = '';
      s += '[';
      for (var i = 0; i < _bytes.length; i += 1) {
        if (i > 0) {
          s += ',';
        }
        s += _bytes[i];
      }
      s += ']';
      return s;
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // base64EncodeOutputStream
  //---------------------------------------------------------------------

  var base64EncodeOutputStream = function() {

    var _buffer = 0;
    var _buflen = 0;
    var _length = 0;
    var _base64 = '';

    var _this = {};

    var writeEncoded = function(b) {
      _base64 += String.fromCharCode(encode(b & 0x3f) );
    };

    var encode = function(n) {
      if (n < 0) {
        // error.
      } else if (n < 26) {
        return 0x41 + n;
      } else if (n < 52) {
        return 0x61 + (n - 26);
      } else if (n < 62) {
        return 0x30 + (n - 52);
      } else if (n == 62) {
        return 0x2b;
      } else if (n == 63) {
        return 0x2f;
      }
      throw 'n:' + n;
    };

    _this.writeByte = function(n) {

      _buffer = (_buffer << 8) | (n & 0xff);
      _buflen += 8;
      _length += 1;

      while (_buflen >= 6) {
        writeEncoded(_buffer >>> (_buflen - 6) );
        _buflen -= 6;
      }
    };

    _this.flush = function() {

      if (_buflen > 0) {
        writeEncoded(_buffer << (6 - _buflen) );
        _buffer = 0;
        _buflen = 0;
      }

      if (_length % 3 != 0) {
        // padding
        var padlen = 3 - _length % 3;
        for (var i = 0; i < padlen; i += 1) {
          _base64 += '=';
        }
      }
    };

    _this.toString = function() {
      return _base64;
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // base64DecodeInputStream
  //---------------------------------------------------------------------

  var base64DecodeInputStream = function(str) {

    var _str = str;
    var _pos = 0;
    var _buffer = 0;
    var _buflen = 0;

    var _this = {};

    _this.read = function() {

      while (_buflen < 8) {

        if (_pos >= _str.length) {
          if (_buflen == 0) {
            return -1;
          }
          throw 'unexpected end of file./' + _buflen;
        }

        var c = _str.charAt(_pos);
        _pos += 1;

        if (c == '=') {
          _buflen = 0;
          return -1;
        } else if (c.match(/^\s$/) ) {
          // ignore if whitespace.
          continue;
        }

        _buffer = (_buffer << 6) | decode(c.charCodeAt(0) );
        _buflen += 6;
      }

      var n = (_buffer >>> (_buflen - 8) ) & 0xff;
      _buflen -= 8;
      return n;
    };

    var decode = function(c) {
      if (0x41 <= c && c <= 0x5a) {
        return c - 0x41;
      } else if (0x61 <= c && c <= 0x7a) {
        return c - 0x61 + 26;
      } else if (0x30 <= c && c <= 0x39) {
        return c - 0x30 + 52;
      } else if (c == 0x2b) {
        return 62;
      } else if (c == 0x2f) {
        return 63;
      } else {
        throw 'c:' + c;
      }
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // gifImage (B/W)
  //---------------------------------------------------------------------

  var gifImage = function(width, height) {

    var _width = width;
    var _height = height;
    var _data = new Array(width * height);

    var _this = {};

    _this.setPixel = function(x, y, pixel) {
      _data[y * _width + x] = pixel;
    };

    _this.write = function(out) {

      //---------------------------------
      // GIF Signature

      out.writeString('GIF87a');

      //---------------------------------
      // Screen Descriptor

      out.writeShort(_width);
      out.writeShort(_height);

      out.writeByte(0x80); // 2bit
      out.writeByte(0);
      out.writeByte(0);

      //---------------------------------
      // Global Color Map

      // black
      out.writeByte(0x00);
      out.writeByte(0x00);
      out.writeByte(0x00);

      // white
      out.writeByte(0xff);
      out.writeByte(0xff);
      out.writeByte(0xff);

      //---------------------------------
      // Image Descriptor

      out.writeString(',');
      out.writeShort(0);
      out.writeShort(0);
      out.writeShort(_width);
      out.writeShort(_height);
      out.writeByte(0);

      //---------------------------------
      // Local Color Map

      //---------------------------------
      // Raster Data

      var lzwMinCodeSize = 2;
      var raster = getLZWRaster(lzwMinCodeSize);

      out.writeByte(lzwMinCodeSize);

      var offset = 0;

      while (raster.length - offset > 255) {
        out.writeByte(255);
        out.writeBytes(raster, offset, 255);
        offset += 255;
      }

      out.writeByte(raster.length - offset);
      out.writeBytes(raster, offset, raster.length - offset);
      out.writeByte(0x00);

      //---------------------------------
      // GIF Terminator
      out.writeString(';');
    };

    var bitOutputStream = function(out) {

      var _out = out;
      var _bitLength = 0;
      var _bitBuffer = 0;

      var _this = {};

      _this.write = function(data, length) {

        if ( (data >>> length) != 0) {
          throw 'length over';
        }

        while (_bitLength + length >= 8) {
          _out.writeByte(0xff & ( (data << _bitLength) | _bitBuffer) );
          length -= (8 - _bitLength);
          data >>>= (8 - _bitLength);
          _bitBuffer = 0;
          _bitLength = 0;
        }

        _bitBuffer = (data << _bitLength) | _bitBuffer;
        _bitLength = _bitLength + length;
      };

      _this.flush = function() {
        if (_bitLength > 0) {
          _out.writeByte(_bitBuffer);
        }
      };

      return _this;
    };

    var getLZWRaster = function(lzwMinCodeSize) {

      var clearCode = 1 << lzwMinCodeSize;
      var endCode = (1 << lzwMinCodeSize) + 1;
      var bitLength = lzwMinCodeSize + 1;

      // Setup LZWTable
      var table = lzwTable();

      for (var i = 0; i < clearCode; i += 1) {
        table.add(String.fromCharCode(i) );
      }
      table.add(String.fromCharCode(clearCode) );
      table.add(String.fromCharCode(endCode) );

      var byteOut = byteArrayOutputStream();
      var bitOut = bitOutputStream(byteOut);

      // clear code
      bitOut.write(clearCode, bitLength);

      var dataIndex = 0;

      var s = String.fromCharCode(_data[dataIndex]);
      dataIndex += 1;

      while (dataIndex < _data.length) {

        var c = String.fromCharCode(_data[dataIndex]);
        dataIndex += 1;

        if (table.contains(s + c) ) {

          s = s + c;

        } else {

          bitOut.write(table.indexOf(s), bitLength);

          if (table.size() < 0xfff) {

            if (table.size() == (1 << bitLength) ) {
              bitLength += 1;
            }

            table.add(s + c);
          }

          s = c;
        }
      }

      bitOut.write(table.indexOf(s), bitLength);

      // end code
      bitOut.write(endCode, bitLength);

      bitOut.flush();

      return byteOut.toByteArray();
    };

    var lzwTable = function() {

      var _map = {};
      var _size = 0;

      var _this = {};

      _this.add = function(key) {
        if (_this.contains(key) ) {
          throw 'dup key:' + key;
        }
        _map[key] = _size;
        _size += 1;
      };

      _this.size = function() {
        return _size;
      };

      _this.indexOf = function(key) {
        return _map[key];
      };

      _this.contains = function(key) {
        return typeof _map[key] != 'undefined';
      };

      return _this;
    };

    return _this;
  };

  var createDataURL = function(width, height, getPixel) {
    var gif = gifImage(width, height);
    for (var y = 0; y < height; y += 1) {
      for (var x = 0; x < width; x += 1) {
        gif.setPixel(x, y, getPixel(x, y) );
      }
    }

    var b = byteArrayOutputStream();
    gif.write(b);

    var base64 = base64EncodeOutputStream();
    var bytes = b.toByteArray();
    for (var i = 0; i < bytes.length; i += 1) {
      base64.writeByte(bytes[i]);
    }
    base64.flush();

    return 'data:image/gif;base64,' + base64;
  };

  //---------------------------------------------------------------------
  // returns qrcode function.

  return qrcode;
}();

// multibyte support
!function() {

  qrcode.stringToBytesFuncs['UTF-8'] = function(s) {
    // http://stackoverflow.com/questions/18729405/how-to-convert-utf8-string-to-byte-array
    function toUTF8Array(str) {
      var utf8 = [];
      for (var i=0; i < str.length; i++) {
        var charcode = str.charCodeAt(i);
        if (charcode < 0x80) utf8.push(charcode);
        else if (charcode < 0x800) {
          utf8.push(0xc0 | (charcode >> 6),
              0x80 | (charcode & 0x3f));
        }
        else if (charcode < 0xd800 || charcode >= 0xe000) {
          utf8.push(0xe0 | (charcode >> 12),
              0x80 | ((charcode>>6) & 0x3f),
              0x80 | (charcode & 0x3f));
        }
        // surrogate pair
        else {
          i++;
          // UTF-16 encodes 0x10000-0x10FFFF by
          // subtracting 0x10000 and splitting the
          // 20 bits of 0x0-0xFFFFF into two halves
          charcode = 0x10000 + (((charcode & 0x3ff)<<10)
            | (str.charCodeAt(i) & 0x3ff));
          utf8.push(0xf0 | (charcode >>18),
              0x80 | ((charcode>>12) & 0x3f),
              0x80 | ((charcode>>6) & 0x3f),
              0x80 | (charcode & 0x3f));
        }
      }
      return utf8;
    }
    return toUTF8Array(s);
  };

}();

(function (factory) {
  if (typeof define === 'function' && define.amd) {
      define([], factory);
  } else if (typeof exports === 'object') {
      module.exports = factory();
  }
}(function () {
    return qrcode;
}));
//---------------------------------------------------------------------
//
// QR Code Generator for JavaScript UTF8 Support (optional)
//
// Copyright (c) 2011 Kazuhiko Arase
//
// URL: http://www.d-project.com/
//
// Licensed under the MIT license:
//  http://www.opensource.org/licenses/mit-license.php
//
// The word 'QR Code' is registered trademark of
// DENSO WAVE INCORPORATED
//  http://www.denso-wave.com/qrcode/faqpatent-e.html
//
//---------------------------------------------------------------------

!function(qrcode) {

  //---------------------------------------------------------------------
  // overwrite qrcode.stringToBytes
  //---------------------------------------------------------------------

  qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];

}(qrcode);

/* 二维码识别库 jsQR 1.4.0（内嵌压缩版，不依赖 CDN；Apache License 2.0，Copyright (c) 2017 Cosmo Wolfe，许可证全文见 https://www.apache.org/licenses/LICENSE-2.0 ） */
!function(o,e){"object"==typeof exports&&"object"==typeof module?module.exports=e():"function"==typeof define&&define.amd?define([],e):"object"==typeof exports?exports.jsQR=e():o.jsQR=e()}("undefined"!=typeof self?self:this,function(){return function(o){var e={};function r(t){if(e[t])return e[t].exports;var c=e[t]={i:t,l:!1,exports:{}};return o[t].call(c.exports,c,c.exports,r),c.l=!0,c.exports}return r.m=o,r.c=e,r.d=function(o,e,t){r.o(o,e)||Object.defineProperty(o,e,{configurable:!1,enumerable:!0,get:t})},r.n=function(o){var e=o&&o.__esModule?function(){return o.default}:function(){return o};return r.d(e,"a",e),e},r.o=function(o,e){return Object.prototype.hasOwnProperty.call(o,e)},r.p="",r(r.s=3)}([function(o,e,r){"use strict";Object.defineProperty(e,"__esModule",{value:!0});var t=function(){function o(o,e){this.width=e,this.height=o.length/e,this.data=o}return o.createEmpty=function(e,r){return new o(new Uint8ClampedArray(e*r),e)},o.prototype.get=function(o,e){return!(o<0||o>=this.width||e<0||e>=this.height)&&!!this.data[e*this.width+o]},o.prototype.set=function(o,e,r){this.data[e*this.width+o]=r?1:0},o.prototype.setRegion=function(o,e,r,t,c){for(var s=e;s<e+t;s++)for(var a=o;a<o+r;a++)this.set(a,s,!!c)},o}();e.BitMatrix=t},function(o,e,r){"use strict";Object.defineProperty(e,"__esModule",{value:!0});var t=r(2);e.addOrSubtractGF=function(o,e){return o^e};var c=function(){function o(o,e,r){this.primitive=o,this.size=e,this.generatorBase=r,this.expTable=new Array(this.size),this.logTable=new Array(this.size);for(var c=1,s=0;s<this.size;s++)this.expTable[s]=c,(c*=2)>=this.size&&(c=(c^this.primitive)&this.size-1);for(s=0;s<this.size-1;s++)this.logTable[this.expTable[s]]=s;this.zero=new t.default(this,Uint8ClampedArray.from([0])),this.one=new t.default(this,Uint8ClampedArray.from([1]))}return o.prototype.multiply=function(o,e){return 0===o||0===e?0:this.expTable[(this.logTable[o]+this.logTable[e])%(this.size-1)]},o.prototype.inverse=function(o){if(0===o)throw new Error("Can't invert 0");return this.expTable[this.size-this.logTable[o]-1]},o.prototype.buildMonomial=function(o,e){if(o<0)throw new Error("Invalid monomial degree less than 0");if(0===e)return this.zero;var r=new Uint8ClampedArray(o+1);return r[0]=e,new t.default(this,r)},o.prototype.log=function(o){if(0===o)throw new Error("Can't take log(0)");return this.logTable[o]},o.prototype.exp=function(o){return this.expTable[o]},o}();e.default=c},function(o,e,r){"use strict";Object.defineProperty(e,"__esModule",{value:!0});var t=r(1),c=function(){function o(o,e){if(0===e.length)throw new Error("No coefficients.");this.field=o;var r=e.length;if(r>1&&0===e[0]){for(var t=1;t<r&&0===e[t];)t++;if(t===r)this.coefficients=o.zero.coefficients;else{this.coefficients=new Uint8ClampedArray(r-t);for(var c=0;c<this.coefficients.length;c++)this.coefficients[c]=e[t+c]}}else this.coefficients=e}return o.prototype.degree=function(){return this.coefficients.length-1},o.prototype.isZero=function(){return 0===this.coefficients[0]},o.prototype.getCoefficient=function(o){return this.coefficients[this.coefficients.length-1-o]},o.prototype.addOrSubtract=function(e){var r;if(this.isZero())return e;if(e.isZero())return this;var c=this.coefficients,s=e.coefficients;c.length>s.length&&(c=(r=[s,c])[0],s=r[1]);for(var a=new Uint8ClampedArray(s.length),n=s.length-c.length,d=0;d<n;d++)a[d]=s[d];for(d=n;d<s.length;d++)a[d]=t.addOrSubtractGF(c[d-n],s[d]);return new o(this.field,a)},o.prototype.multiply=function(e){if(0===e)return this.field.zero;if(1===e)return this;for(var r=this.coefficients.length,t=new Uint8ClampedArray(r),c=0;c<r;c++)t[c]=this.field.multiply(this.coefficients[c],e);return new o(this.field,t)},o.prototype.multiplyPoly=function(e){if(this.isZero()||e.isZero())return this.field.zero;for(var r=this.coefficients,c=r.length,s=e.coefficients,a=s.length,n=new Uint8ClampedArray(c+a-1),d=0;d<c;d++)for(var l=r[d],i=0;i<a;i++)n[d+i]=t.addOrSubtractGF(n[d+i],this.field.multiply(l,s[i]));return new o(this.field,n)},o.prototype.multiplyByMonomial=function(e,r){if(e<0)throw new Error("Invalid degree less than 0");if(0===r)return this.field.zero;for(var t=this.coefficients.length,c=new Uint8ClampedArray(t+e),s=0;s<t;s++)c[s]=this.field.multiply(this.coefficients[s],r);return new o(this.field,c)},o.prototype.evaluateAt=function(o){var e=0;if(0===o)return this.getCoefficient(0);var r=this.coefficients.length;if(1===o)return this.coefficients.forEach(function(o){e=t.addOrSubtractGF(e,o)}),e;e=this.coefficients[0];for(var c=1;c<r;c++)e=t.addOrSubtractGF(this.field.multiply(o,e),this.coefficients[c]);return e},o}();e.default=c},function(o,e,r){"use strict";Object.defineProperty(e,"__esModule",{value:!0});var t=r(4),c=r(5),s=r(11),a=r(12);function n(o){var e=a.locate(o);if(!e)return null;for(var r=0,t=e;r<t.length;r++){var n=t[r],d=s.extract(o,n),l=c.decode(d.matrix);if(l)return{binaryData:l.bytes,data:l.text,chunks:l.chunks,version:l.version,location:{topRightCorner:d.mappingFunction(n.dimension,0),topLeftCorner:d.mappingFunction(0,0),bottomRightCorner:d.mappingFunction(n.dimension,n.dimension),bottomLeftCorner:d.mappingFunction(0,n.dimension),topRightFinderPattern:n.topRight,topLeftFinderPattern:n.topLeft,bottomLeftFinderPattern:n.bottomLeft,bottomRightAlignmentPattern:n.alignmentPattern}}}return null}var d={inversionAttempts:"attemptBoth"};function l(o,e,r,c){void 0===c&&(c={});var s=d;Object.keys(s||{}).forEach(function(o){s[o]=c[o]||s[o]});var a="attemptBoth"===s.inversionAttempts||"invertFirst"===s.inversionAttempts,l="onlyInvert"===s.inversionAttempts||"invertFirst"===s.inversionAttempts,i=t.binarize(o,e,r,a),B=i.binarized,k=i.inverted,u=n(l?k:B);return u||"attemptBoth"!==s.inversionAttempts&&"invertFirst"!==s.inversionAttempts||(u=n(l?B:k)),u}l.default=l,e.default=l},function(o,e,r){"use strict";Object.defineProperty(e,"__esModule",{value:!0});var t=r(0);function c(o,e,r){return o<e?e:o>r?r:o}var s=function(){function o(o,e){this.width=o,this.data=new Uint8ClampedArray(o*e)}return o.prototype.get=function(o,e){return this.data[e*this.width+o]},o.prototype.set=function(o,e,r){this.data[e*this.width+o]=r},o}();e.binarize=function(o,e,r,a){if(o.length!==e*r*4)throw new Error("Malformed data passed to binarizer.");for(var n=new s(e,r),d=0;d<e;d++)for(var l=0;l<r;l++){var i=o[4*(l*e+d)+0],B=o[4*(l*e+d)+1],k=o[4*(l*e+d)+2];n.set(d,l,.2126*i+.7152*B+.0722*k)}for(var u=Math.ceil(e/8),C=Math.ceil(r/8),m=new s(u,C),f=0;f<C;f++)for(var w=0;w<u;w++){var P=0,v=1/0,h=0;for(l=0;l<8;l++)for(d=0;d<8;d++){var y=n.get(8*w+d,8*f+l);P+=y,v=Math.min(v,y),h=Math.max(h,y)}var p=P/Math.pow(8,2);if(h-v<=24&&(p=v/2,f>0&&w>0)){var b=(m.get(w,f-1)+2*m.get(w-1,f)+m.get(w-1,f-1))/4;v<b&&(p=b)}m.set(w,f,p)}var g=t.BitMatrix.createEmpty(e,r),x=null;for(a&&(x=t.BitMatrix.createEmpty(e,r)),f=0;f<C;f++)for(w=0;w<u;w++){for(var M=c(w,2,u-3),L=c(f,2,C-3),N=(P=0,-2);N<=2;N++)for(var I=-2;I<=2;I++)P+=m.get(M+N,L+I);var O=P/25;for(N=0;N<8;N++)for(I=0;I<8;I++){d=8*w+N,l=8*f+I;var z=n.get(d,l);g.set(d,l,z<=O),a&&x.set(d,l,!(z<=O))}}return a?{binarized:g,inverted:x}:{binarized:g}}},function(o,e,r){"use strict";Object.defineProperty(e,"__esModule",{value:!0});var t=r(0),c=r(6),s=r(9),a=r(10);function n(o,e){for(var r=o^e,t=0;r;)t++,r&=r-1;return t}function d(o,e){return e<<1|o}var l=[{bits:21522,formatInfo:{errorCorrectionLevel:1,dataMask:0}},{bits:20773,formatInfo:{errorCorrectionLevel:1,dataMask:1}},{bits:24188,formatInfo:{errorCorrectionLevel:1,dataMask:2}},{bits:23371,formatInfo:{errorCorrectionLevel:1,dataMask:3}},{bits:17913,formatInfo:{errorCorrectionLevel:1,dataMask:4}},{bits:16590,formatInfo:{errorCorrectionLevel:1,dataMask:5}},{bits:20375,formatInfo:{errorCorrectionLevel:1,dataMask:6}},{bits:19104,formatInfo:{errorCorrectionLevel:1,dataMask:7}},{bits:30660,formatInfo:{errorCorrectionLevel:0,dataMask:0}},{bits:29427,formatInfo:{errorCorrectionLevel:0,dataMask:1}},{bits:32170,formatInfo:{errorCorrectionLevel:0,dataMask:2}},{bits:30877,formatInfo:{errorCorrectionLevel:0,dataMask:3}},{bits:26159,formatInfo:{errorCorrectionLevel:0,dataMask:4}},{bits:25368,formatInfo:{errorCorrectionLevel:0,dataMask:5}},{bits:27713,formatInfo:{errorCorrectionLevel:0,dataMask:6}},{bits:26998,formatInfo:{errorCorrectionLevel:0,dataMask:7}},{bits:5769,formatInfo:{errorCorrectionLevel:3,dataMask:0}},{bits:5054,formatInfo:{errorCorrectionLevel:3,dataMask:1}},{bits:7399,formatInfo:{errorCorrectionLevel:3,dataMask:2}},{bits:6608,formatInfo:{errorCorrectionLevel:3,dataMask:3}},{bits:1890,formatInfo:{errorCorrectionLevel:3,dataMask:4}},{bits:597,formatInfo:{errorCorrectionLevel:3,dataMask:5}},{bits:3340,formatInfo:{errorCorrectionLevel:3,dataMask:6}},{bits:2107,formatInfo:{errorCorrectionLevel:3,dataMask:7}},{bits:13663,formatInfo:{errorCorrectionLevel:2,dataMask:0}},{bits:12392,formatInfo:{errorCorrectionLevel:2,dataMask:1}},{bits:16177,formatInfo:{errorCorrectionLevel:2,dataMask:2}},{bits:14854,formatInfo:{errorCorrectionLevel:2,dataMask:3}},{bits:9396,formatInfo:{errorCorrectionLevel:2,dataMask:4}},{bits:8579,formatInfo:{errorCorrectionLevel:2,dataMask:5}},{bits:11994,formatInfo:{errorCorrectionLevel:2,dataMask:6}},{bits:11245,formatInfo:{errorCorrectionLevel:2,dataMask:7}}],i=[function(o){return(o.y+o.x)%2==0},function(o){return o.y%2==0},function(o){return o.x%3==0},function(o){return(o.y+o.x)%3==0},function(o){return(Math.floor(o.y/2)+Math.floor(o.x/3))%2==0},function(o){return o.x*o.y%2+o.x*o.y%3==0},function(o){return(o.y*o.x%2+o.y*o.x%3)%2==0},function(o){return((o.y+o.x)%2+o.y*o.x%3)%2==0}];function B(o,e,r){for(var c=i[r.dataMask],s=o.height,a=function(o){var e=17+4*o.versionNumber,r=t.BitMatrix.createEmpty(e,e);r.setRegion(0,0,9,9,!0),r.setRegion(e-8,0,8,9,!0),r.setRegion(0,e-8,9,8,!0);for(var c=0,s=o.alignmentPatternCenters;c<s.length;c++)for(var a=s[c],n=0,d=o.alignmentPatternCenters;n<d.length;n++){var l=d[n];6===a&&6===l||6===a&&l===e-7||a===e-7&&6===l||r.setRegion(a-2,l-2,5,5,!0)}return r.setRegion(6,9,1,e-17,!0),r.setRegion(9,6,e-17,1,!0),o.versionNumber>6&&(r.setRegion(e-11,0,3,6,!0),r.setRegion(0,e-11,6,3,!0)),r}(e),n=[],l=0,B=0,k=!0,u=s-1;u>0;u-=2){6===u&&u--;for(var C=0;C<s;C++)for(var m=k?s-1-C:C,f=0;f<2;f++){var w=u-f;if(!a.get(w,m)){B++;var P=o.get(w,m);c({y:m,x:w})&&(P=!P),l=d(P,l),8===B&&(n.push(l),B=0,l=0)}}k=!k}return n}function k(o){var e=function(o){var e=o.height,r=Math.floor((e-17)/4);if(r<=6)return a.VERSIONS[r-1];for(var t=0,c=5;c>=0;c--)for(var s=e-9;s>=e-11;s--)t=d(o.get(s,c),t);var l=0;for(s=5;s>=0;s--)for(c=e-9;c>=e-11;c--)l=d(o.get(s,c),l);for(var i,B=1/0,k=0,u=a.VERSIONS;k<u.length;k++){var C=u[k];if(C.infoBits===t||C.infoBits===l)return C;var m=n(t,C.infoBits);m<B&&(i=C,B=m),(m=n(l,C.infoBits))<B&&(i=C,B=m)}return B<=3?i:void 0}(o);if(!e)return null;var r=function(o){for(var e=0,r=0;r<=8;r++)6!==r&&(e=d(o.get(r,8),e));for(var t=7;t>=0;t--)6!==t&&(e=d(o.get(8,t),e));var c=o.height,s=0;for(t=c-1;t>=c-7;t--)s=d(o.get(8,t),s);for(r=c-8;r<c;r++)s=d(o.get(r,8),s);for(var a=1/0,i=null,B=0,k=l;B<k.length;B++){var u=k[B],C=u.bits,m=u.formatInfo;if(C===e||C===s)return m;var f=n(e,C);f<a&&(i=m,a=f),e!==s&&(f=n(s,C))<a&&(i=m,a=f)}return a<=3?i:null}(o);if(!r)return null;var t=function(o,e,r){var t=e.errorCorrectionLevels[r],c=[],s=0;if(t.ecBlocks.forEach(function(o){for(var e=0;e<o.numBlocks;e++)c.push({numDataCodewords:o.dataCodewordsPerBlock,codewords:[]}),s+=o.dataCodewordsPerBlock+t.ecCodewordsPerBlock}),o.length<s)return null;o=o.slice(0,s);for(var a=t.ecBlocks[0].dataCodewordsPerBlock,n=0;n<a;n++)for(var d=0,l=c;d<l.length;d++)l[d].codewords.push(o.shift());if(t.ecBlocks.length>1){var i=t.ecBlocks[0].numBlocks,B=t.ecBlocks[1].numBlocks;for(n=0;n<B;n++)c[i+n].codewords.push(o.shift())}for(;o.length>0;)for(var k=0,u=c;k<u.length;k++)u[k].codewords.push(o.shift());return c}(B(o,e,r),e,r.errorCorrectionLevel);if(!t)return null;for(var i=t.reduce(function(o,e){return o+e.numDataCodewords},0),k=new Uint8ClampedArray(i),u=0,C=0,m=t;C<m.length;C++){var f=m[C],w=s.decode(f.codewords,f.codewords.length-f.numDataCodewords);if(!w)return null;for(var P=0;P<f.numDataCodewords;P++)k[u++]=w[P]}try{return c.decode(k,e.versionNumber)}catch(o){return null}}e.decode=function(o){if(null==o)return null;var e=k(o);if(e)return e;for(var r=0;r<o.width;r++)for(var t=r+1;t<o.height;t++)o.get(r,t)!==o.get(t,r)&&(o.set(r,t,!o.get(r,t)),o.set(t,r,!o.get(t,r)));return k(o)}},function(o,e,r){"use strict";Object.defineProperty(e,"__esModule",{value:!0});var t,c,s=r(7),a=r(8);function n(o,e){for(var r=[],t="",c=[10,12,14][e],s=o.readBits(c);s>=3;){if((l=o.readBits(10))>=1e3)throw new Error("Invalid numeric value above 999");var a=Math.floor(l/100),n=Math.floor(l/10)%10,d=l%10;r.push(48+a,48+n,48+d),t+=a.toString()+n.toString()+d.toString(),s-=3}if(2===s){if((l=o.readBits(7))>=100)throw new Error("Invalid numeric value above 99");a=Math.floor(l/10),n=l%10;r.push(48+a,48+n),t+=a.toString()+n.toString()}else if(1===s){var l;if((l=o.readBits(4))>=10)throw new Error("Invalid numeric value above 9");r.push(48+l),t+=l.toString()}return{bytes:r,text:t}}!function(o){o.Numeric="numeric",o.Alphanumeric="alphanumeric",o.Byte="byte",o.Kanji="kanji",o.ECI="eci"}(t=e.Mode||(e.Mode={})),function(o){o[o.Terminator=0]="Terminator",o[o.Numeric=1]="Numeric",o[o.Alphanumeric=2]="Alphanumeric",o[o.Byte=4]="Byte",o[o.Kanji=8]="Kanji",o[o.ECI=7]="ECI"}(c||(c={}));var d=["0","1","2","3","4","5","6","7","8","9","A","B","C","D","E","F","G","H","I","J","K","L","M","N","O","P","Q","R","S","T","U","V","W","X","Y","Z"," ","$","%","*","+","-",".","/",":"];function l(o,e){for(var r=[],t="",c=[9,11,13][e],s=o.readBits(c);s>=2;){var a=o.readBits(11),n=Math.floor(a/45),l=a%45;r.push(d[n].charCodeAt(0),d[l].charCodeAt(0)),t+=d[n]+d[l],s-=2}if(1===s){n=o.readBits(6);r.push(d[n].charCodeAt(0)),t+=d[n]}return{bytes:r,text:t}}function i(o,e){for(var r=[],t="",c=[8,16,16][e],s=o.readBits(c),a=0;a<s;a++){var n=o.readBits(8);r.push(n)}try{t+=decodeURIComponent(r.map(function(o){return"%"+("0"+o.toString(16)).substr(-2)}).join(""))}catch(o){}return{bytes:r,text:t}}function B(o,e){for(var r=[],t="",c=[8,10,12][e],s=o.readBits(c),n=0;n<s;n++){var d=o.readBits(13),l=Math.floor(d/192)<<8|d%192;l+=l<7936?33088:49472,r.push(l>>8,255&l),t+=String.fromCharCode(a.shiftJISTable[l])}return{bytes:r,text:t}}e.decode=function(o,e){for(var r,a,d,k,u=new s.BitStream(o),C=e<=9?0:e<=26?1:2,m={text:"",bytes:[],chunks:[],version:e};u.available()>=4;){var f=u.readBits(4);if(f===c.Terminator)return m;if(f===c.ECI)0===u.readBits(1)?m.chunks.push({type:t.ECI,assignmentNumber:u.readBits(7)}):0===u.readBits(1)?m.chunks.push({type:t.ECI,assignmentNumber:u.readBits(14)}):0===u.readBits(1)?m.chunks.push({type:t.ECI,assignmentNumber:u.readBits(21)}):m.chunks.push({type:t.ECI,assignmentNumber:-1});else if(f===c.Numeric){var w=n(u,C);m.text+=w.text,(r=m.bytes).push.apply(r,w.bytes),m.chunks.push({type:t.Numeric,text:w.text})}else if(f===c.Alphanumeric){var P=l(u,C);m.text+=P.text,(a=m.bytes).push.apply(a,P.bytes),m.chunks.push({type:t.Alphanumeric,text:P.text})}else if(f===c.Byte){var v=i(u,C);m.text+=v.text,(d=m.bytes).push.apply(d,v.bytes),m.chunks.push({type:t.Byte,bytes:v.bytes,text:v.text})}else if(f===c.Kanji){var h=B(u,C);m.text+=h.text,(k=m.bytes).push.apply(k,h.bytes),m.chunks.push({type:t.Kanji,bytes:h.bytes,text:h.text})}}if(0===u.available()||0===u.readBits(u.available()))return m}},function(o,e,r){"use strict";Object.defineProperty(e,"__esModule",{value:!0});var t=function(){function o(o){this.byteOffset=0,this.bitOffset=0,this.bytes=o}return o.prototype.readBits=function(o){if(o<1||o>32||o>this.available())throw new Error("Cannot read "+o.toString()+" bits");var e=0;if(this.bitOffset>0){var r=8-this.bitOffset,t=o<r?o:r,c=255>>8-t<<(s=r-t);e=(this.bytes[this.byteOffset]&c)>>s,o-=t,this.bitOffset+=t,8===this.bitOffset&&(this.bitOffset=0,this.byteOffset++)}if(o>0){for(;o>=8;)e=e<<8|255&this.bytes[this.byteOffset],this.byteOffset++,o-=8;if(o>0){var s;c=255>>(s=8-o)<<s;e=e<<o|(this.bytes[this.byteOffset]&c)>>s,this.bitOffset+=o}}return e},o.prototype.available=function(){return 8*(this.bytes.length-this.byteOffset)-this.bitOffset},o}();e.BitStream=t},function(o,e,r){"use strict";Object.defineProperty(e,"__esModule",{value:!0}),e.shiftJISTable={32:32,33:33,34:34,35:35,36:36,37:37,38:38,39:39,40:40,41:41,42:42,43:43,44:44,45:45,46:46,47:47,48:48,49:49,50:50,51:51,52:52,53:53,54:54,55:55,56:56,57:57,58:58,59:59,60:60,61:61,62:62,63:63,64:64,65:65,66:66,67:67,68:68,69:69,70:70,71:71,72:72,73:73,74:74,75:75,76:76,77:77,78:78,79:79,80:80,81:81,82:82,83:83,84:84,85:85,86:86,87:87,88:88,89:89,90:90,91:91,92:165,93:93,94:94,95:95,96:96,97:97,98:98,99:99,100:100,101:101,102:102,103:103,104:104,105:105,106:106,107:107,108:108,109:109,110:110,111:111,112:112,113:113,114:114,115:115,116:116,117:117,118:118,119:119,120:120,121:121,122:122,123:123,124:124,125:125,126:8254,33088:12288,33089:12289,33090:12290,33091:65292,33092:65294,33093:12539,33094:65306,33095:65307,33096:65311,33097:65281,33098:12443,33099:12444,33100:180,33101:65344,33102:168,33103:65342,33104:65507,33105:65343,33106:12541,33107:12542,33108:12445,33109:12446,33110:12291,33111:20189,33112:12293,33113:12294,33114:12295,33115:12540,33116:8213,33117:8208,33118:65295,33119:92,33120:12316,33121:8214,33122:65372,33123:8230,33124:8229,33125:8216,33126:8217,33127:8220,33128:8221,33129:65288,33130:65289,33131:12308,33132:12309,33133:65339,33134:65341,33135:65371,33136:65373,33137:12296,33138:12297,33139:12298,33140:12299,33141:12300,33142:12301,33143:12302,33144:12303,33145:12304,33146:12305,33147:65291,33148:8722,33149:177,33150:215,33152:247,33153:65309,33154:8800,33155:65308,33156:65310,33157:8806,33158:8807,33159:8734,33160:8756,33161:9794,33162:9792,33163:176,33164:8242,33165:8243,33166:8451,33167:65509,33168:65284,33169:162,33170:163,33171:65285,33172:65283,33173:65286,33174:65290,33175:65312,33176:167,33177:9734,33178:9733,33179:9675,33180:9679,33181:9678,33182:9671,33183:9670,33184:9633,33185:9632,33186:9651,33187:9650,33188:9661,33189:9660,33190:8251,33191:12306,33192:8594,33193:8592,33194:8593,33195:8595,33196:12307,33208:8712,33209:8715,33210:8838,33211:8839,33212:8834,33213:8835,33214:8746,33215:8745,33224:8743,33225:8744,33226:172,33227:8658,33228:8660,33229:8704,33230:8707,33242:8736,33243:8869,33244:8978,33245:8706,33246:8711,33247:8801,33248:8786,33249:8810,33250:8811,33251:8730,33252:8765,33253:8733,33254:8757,33255:8747,33256:8748,33264:8491,33265:8240,33266:9839,33267:9837,33268:9834,33269:8224,33270:8225,33271:182,33276:9711,33359:65296,33360:65297,33361:65298,33362:65299,33363:65300,33364:65301,33365:65302,33366:65303,33367:65304,33368:65305,33376:65313,33377:65314,33378:65315,33379:65316,33380:65317,33381:65318,33382:65319,33383:65320,33384:65321,33385:65322,33386:65323,33387:65324,33388:65325,33389:65326,33390:65327,33391:65328,33392:65329,33393:65330,33394:65331,33395:65332,33396:65333,33397:65334,33398:65335,33399:65336,33400:65337,33401:65338,33409:65345,33410:65346,33411:65347,33412:65348,33413:65349,33414:65350,33415:65351,33416:65352,33417:65353,33418:65354,33419:65355,33420:65356,33421:65357,33422:65358,33423:65359,33424:65360,33425:65361,33426:65362,33427:65363,33428:65364,33429:65365,33430:65366,33431:65367,33432:65368,33433:65369,33434:65370,33439:12353,33440:12354,33441:12355,33442:12356,33443:12357,33444:12358,33445:12359,33446:12360,33447:12361,33448:12362,33449:12363,33450:12364,33451:12365,33452:12366,33453:12367,33454:12368,33455:12369,33456:12370,33457:12371,33458:12372,33459:12373,33460:12374,33461:12375,33462:12376,33463:12377,33464:12378,33465:12379,33466:12380,33467:12381,33468:12382,33469:12383,33470:12384,33471:12385,33472:12386,33473:12387,33474:12388,33475:12389,33476:12390,33477:12391,33478:12392,33479:12393,33480:12394,33481:12395,33482:12396,33483:12397,33484:12398,33485:12399,33486:12400,33487:12401,33488:12402,33489:12403,33490:12404,33491:12405,33492:12406,33493:12407,33494:12408,33495:12409,33496:12410,33497:12411,33498:12412,33499:12413,33500:12414,33501:12415,33502:12416,33503:12417,33504:12418,33505:12419,33506:12420,33507:12421,33508:12422,33509:12423,33510:12424,33511:12425,33512:12426,33513:12427,33514:12428,33515:12429,33516:12430,33517:12431,33518:12432,33519:12433,33520:12434,33521:12435,33600:12449,33601:12450,33602:12451,33603:12452,33604:12453,33605:12454,33606:12455,33607:12456,33608:12457,33609:12458,33610:12459,33611:12460,33612:12461,33613:12462,33614:12463,33615:12464,33616:12465,33617:12466,33618:12467,33619:12468,33620:12469,33621:12470,33622:12471,33623:12472,33624:12473,33625:12474,33626:12475,33627:12476,33628:12477,33629:12478,33630:12479,33631:12480,33632:12481,33633:12482,33634:12483,33635:12484,33636:12485,33637:12486,33638:12487,33639:12488,33640:12489,33641:12490,33642:12491,33643:12492,33644:12493,33645:12494,33646:12495,33647:12496,33648:12497,33649:12498,33650:12499,33651:12500,33652:12501,33653:12502,33654:12503,33655:12504,33656:12505,33657:12506,33658:12507,33659:12508,33660:12509,33661:12510,33662:12511,33664:12512,33665:12513,33666:12514,33667:12515,33668:12516,33669:12517,33670:12518,33671:12519,33672:12520,33673:12521,33674:12522,33675:12523,33676:12524,33677:12525,33678:12526,33679:12527,33680:12528,33681:12529,33682:12530,33683:12531,33684:12532,33685:12533,33686:12534,33695:913,33696:914,33697:915,33698:916,33699:917,33700:918,33701:919,33702:920,33703:921,33704:922,33705:923,33706:924,33707:925,33708:926,33709:927,33710:928,33711:929,33712:931,33713:932,33714:933,33715:934,33716:935,33717:936,33718:937,33727:945,33728:946,33729:947,33730:948,33731:949,33732:950,33733:951,33734:952,33735:953,33736:954,33737:955,33738:956,33739:957,33740:958,33741:959,33742:960,33743:961,33744:963,33745:964,33746:965,33747:966,33748:967,33749:968,33750:969,33856:1040,33857:1041,33858:1042,33859:1043,33860:1044,33861:1045,33862:1025,33863:1046,33864:1047,33865:1048,33866:1049,33867:1050,33868:1051,33869:1052,33870:1053,33871:1054,33872:1055,33873:1056,33874:1057,33875:1058,33876:1059,33877:1060,33878:1061,33879:1062,33880:1063,33881:1064,33882:1065,33883:1066,33884:1067,33885:1068,33886:1069,33887:1070,33888:1071,33904:1072,33905:1073,33906:1074,33907:1075,33908:1076,33909:1077,33910:1105,33911:1078,33912:1079,33913:1080,33914:1081,33915:1082,33916:1083,33917:1084,33918:1085,33920:1086,33921:1087,33922:1088,33923:1089,33924:1090,33925:1091,33926:1092,33927:1093,33928:1094,33929:1095,33930:1096,33931:1097,33932:1098,33933:1099,33934:1100,33935:1101,33936:1102,33937:1103,33951:9472,33952:9474,33953:9484,33954:9488,33955:9496,33956:9492,33957:9500,33958:9516,33959:9508,33960:9524,33961:9532,33962:9473,33963:9475,33964:9487,33965:9491,33966:9499,33967:9495,33968:9507,33969:9523,33970:9515,33971:9531,33972:9547,33973:9504,33974:9519,33975:9512,33976:9527,33977:9535,33978:9501,33979:9520,33980:9509,33981:9528,33982:9538,34975:20124,34976:21782,34977:23043,34978:38463,34979:21696,34980:24859,34981:25384,34982:23030,34983:36898,34984:33909,34985:33564,34986:31312,34987:24746,34988:25569,34989:28197,34990:26093,34991:33894,34992:33446,34993:39925,34994:26771,34995:22311,34996:26017,34997:25201,34998:23451,34999:22992,35e3:34427,35001:39156,35002:32098,35003:32190,35004:39822,35005:25110,35006:31903,35007:34999,35008:23433,35009:24245,35010:25353,35011:26263,35012:26696,35013:38343,35014:38797,35015:26447,35016:20197,35017:20234,35018:20301,35019:20381,35020:20553,35021:22258,35022:22839,35023:22996,35024:23041,35025:23561,35026:24799,35027:24847,35028:24944,35029:26131,35030:26885,35031:28858,35032:30031,35033:30064,35034:31227,35035:32173,35036:32239,35037:32963,35038:33806,35039:34915,35040:35586,35041:36949,35042:36986,35043:21307,35044:20117,35045:20133,35046:22495,35047:32946,35048:37057,35049:30959,35050:19968,35051:22769,35052:28322,35053:36920,35054:31282,35055:33576,35056:33419,35057:39983,35058:20801,35059:21360,35060:21693,35061:21729,35062:22240,35063:23035,35064:24341,35065:39154,35066:28139,35067:32996,35068:34093,35136:38498,35137:38512,35138:38560,35139:38907,35140:21515,35141:21491,35142:23431,35143:28879,35144:32701,35145:36802,35146:38632,35147:21359,35148:40284,35149:31418,35150:19985,35151:30867,35152:33276,35153:28198,35154:22040,35155:21764,35156:27421,35157:34074,35158:39995,35159:23013,35160:21417,35161:28006,35162:29916,35163:38287,35164:22082,35165:20113,35166:36939,35167:38642,35168:33615,35169:39180,35170:21473,35171:21942,35172:23344,35173:24433,35174:26144,35175:26355,35176:26628,35177:27704,35178:27891,35179:27945,35180:29787,35181:30408,35182:31310,35183:38964,35184:33521,35185:34907,35186:35424,35187:37613,35188:28082,35189:30123,35190:30410,35191:39365,35192:24742,35193:35585,35194:36234,35195:38322,35196:27022,35197:21421,35198:20870,35200:22290,35201:22576,35202:22852,35203:23476,35204:24310,35205:24616,35206:25513,35207:25588,35208:27839,35209:28436,35210:28814,35211:28948,35212:29017,35213:29141,35214:29503,35215:32257,35216:33398,35217:33489,35218:34199,35219:36960,35220:37467,35221:40219,35222:22633,35223:26044,35224:27738,35225:29989,35226:20985,35227:22830,35228:22885,35229:24448,35230:24540,35231:25276,35232:26106,35233:27178,35234:27431,35235:27572,35236:29579,35237:32705,35238:35158,35239:40236,35240:40206,35241:40644,35242:23713,35243:27798,35244:33659,35245:20740,35246:23627,35247:25014,35248:33222,35249:26742,35250:29281,35251:20057,35252:20474,35253:21368,35254:24681,35255:28201,35256:31311,35257:38899,35258:19979,35259:21270,35260:20206,35261:20309,35262:20285,35263:20385,35264:20339,35265:21152,35266:21487,35267:22025,35268:22799,35269:23233,35270:23478,35271:23521,35272:31185,35273:26247,35274:26524,35275:26550,35276:27468,35277:27827,35278:28779,35279:29634,35280:31117,35281:31166,35282:31292,35283:31623,35284:33457,35285:33499,35286:33540,35287:33655,35288:33775,35289:33747,35290:34662,35291:35506,35292:22057,35293:36008,35294:36838,35295:36942,35296:38686,35297:34442,35298:20420,35299:23784,35300:25105,35301:29273,35302:30011,35303:33253,35304:33469,35305:34558,35306:36032,35307:38597,35308:39187,35309:39381,35310:20171,35311:20250,35312:35299,35313:22238,35314:22602,35315:22730,35316:24315,35317:24555,35318:24618,35319:24724,35320:24674,35321:25040,35322:25106,35323:25296,35324:25913,35392:39745,35393:26214,35394:26800,35395:28023,35396:28784,35397:30028,35398:30342,35399:32117,35400:33445,35401:34809,35402:38283,35403:38542,35404:35997,35405:20977,35406:21182,35407:22806,35408:21683,35409:23475,35410:23830,35411:24936,35412:27010,35413:28079,35414:30861,35415:33995,35416:34903,35417:35442,35418:37799,35419:39608,35420:28012,35421:39336,35422:34521,35423:22435,35424:26623,35425:34510,35426:37390,35427:21123,35428:22151,35429:21508,35430:24275,35431:25313,35432:25785,35433:26684,35434:26680,35435:27579,35436:29554,35437:30906,35438:31339,35439:35226,35440:35282,35441:36203,35442:36611,35443:37101,35444:38307,35445:38548,35446:38761,35447:23398,35448:23731,35449:27005,35450:38989,35451:38990,35452:25499,35453:31520,35454:27179,35456:27263,35457:26806,35458:39949,35459:28511,35460:21106,35461:21917,35462:24688,35463:25324,35464:27963,35465:28167,35466:28369,35467:33883,35468:35088,35469:36676,35470:19988,35471:39993,35472:21494,35473:26907,35474:27194,35475:38788,35476:26666,35477:20828,35478:31427,35479:33970,35480:37340,35481:37772,35482:22107,35483:40232,35484:26658,35485:33541,35486:33841,35487:31909,35488:21e3,35489:33477,35490:29926,35491:20094,35492:20355,35493:20896,35494:23506,35495:21002,35496:21208,35497:21223,35498:24059,35499:21914,35500:22570,35501:23014,35502:23436,35503:23448,35504:23515,35505:24178,35506:24185,35507:24739,35508:24863,35509:24931,35510:25022,35511:25563,35512:25954,35513:26577,35514:26707,35515:26874,35516:27454,35517:27475,35518:27735,35519:28450,35520:28567,35521:28485,35522:29872,35523:29976,35524:30435,35525:30475,35526:31487,35527:31649,35528:31777,35529:32233,35530:32566,35531:32752,35532:32925,35533:33382,35534:33694,35535:35251,35536:35532,35537:36011,35538:36996,35539:37969,35540:38291,35541:38289,35542:38306,35543:38501,35544:38867,35545:39208,35546:33304,35547:20024,35548:21547,35549:23736,35550:24012,35551:29609,35552:30284,35553:30524,35554:23721,35555:32747,35556:36107,35557:38593,35558:38929,35559:38996,35560:39e3,35561:20225,35562:20238,35563:21361,35564:21916,35565:22120,35566:22522,35567:22855,35568:23305,35569:23492,35570:23696,35571:24076,35572:24190,35573:24524,35574:25582,35575:26426,35576:26071,35577:26082,35578:26399,35579:26827,35580:26820,35648:27231,35649:24112,35650:27589,35651:27671,35652:27773,35653:30079,35654:31048,35655:23395,35656:31232,35657:32e3,35658:24509,35659:35215,35660:35352,35661:36020,35662:36215,35663:36556,35664:36637,35665:39138,35666:39438,35667:39740,35668:20096,35669:20605,35670:20736,35671:22931,35672:23452,35673:25135,35674:25216,35675:25836,35676:27450,35677:29344,35678:30097,35679:31047,35680:32681,35681:34811,35682:35516,35683:35696,35684:25516,35685:33738,35686:38816,35687:21513,35688:21507,35689:21931,35690:26708,35691:27224,35692:35440,35693:30759,35694:26485,35695:40653,35696:21364,35697:23458,35698:33050,35699:34384,35700:36870,35701:19992,35702:20037,35703:20167,35704:20241,35705:21450,35706:21560,35707:23470,35708:24339,35709:24613,35710:25937,35712:26429,35713:27714,35714:27762,35715:27875,35716:28792,35717:29699,35718:31350,35719:31406,35720:31496,35721:32026,35722:31998,35723:32102,35724:26087,35725:29275,35726:21435,35727:23621,35728:24040,35729:25298,35730:25312,35731:25369,35732:28192,35733:34394,35734:35377,35735:36317,35736:37624,35737:28417,35738:31142,35739:39770,35740:20136,35741:20139,35742:20140,35743:20379,35744:20384,35745:20689,35746:20807,35747:31478,35748:20849,35749:20982,35750:21332,35751:21281,35752:21375,35753:21483,35754:21932,35755:22659,35756:23777,35757:24375,35758:24394,35759:24623,35760:24656,35761:24685,35762:25375,35763:25945,35764:27211,35765:27841,35766:29378,35767:29421,35768:30703,35769:33016,35770:33029,35771:33288,35772:34126,35773:37111,35774:37857,35775:38911,35776:39255,35777:39514,35778:20208,35779:20957,35780:23597,35781:26241,35782:26989,35783:23616,35784:26354,35785:26997,35786:29577,35787:26704,35788:31873,35789:20677,35790:21220,35791:22343,35792:24062,35793:37670,35794:26020,35795:27427,35796:27453,35797:29748,35798:31105,35799:31165,35800:31563,35801:32202,35802:33465,35803:33740,35804:34943,35805:35167,35806:35641,35807:36817,35808:37329,35809:21535,35810:37504,35811:20061,35812:20534,35813:21477,35814:21306,35815:29399,35816:29590,35817:30697,35818:33510,35819:36527,35820:39366,35821:39368,35822:39378,35823:20855,35824:24858,35825:34398,35826:21936,35827:31354,35828:20598,35829:23507,35830:36935,35831:38533,35832:20018,35833:27355,35834:37351,35835:23633,35836:23624,35904:25496,35905:31391,35906:27795,35907:38772,35908:36705,35909:31402,35910:29066,35911:38536,35912:31874,35913:26647,35914:32368,35915:26705,35916:37740,35917:21234,35918:21531,35919:34219,35920:35347,35921:32676,35922:36557,35923:37089,35924:21350,35925:34952,35926:31041,35927:20418,35928:20670,35929:21009,35930:20804,35931:21843,35932:22317,35933:29674,35934:22411,35935:22865,35936:24418,35937:24452,35938:24693,35939:24950,35940:24935,35941:25001,35942:25522,35943:25658,35944:25964,35945:26223,35946:26690,35947:28179,35948:30054,35949:31293,35950:31995,35951:32076,35952:32153,35953:32331,35954:32619,35955:33550,35956:33610,35957:34509,35958:35336,35959:35427,35960:35686,35961:36605,35962:38938,35963:40335,35964:33464,35965:36814,35966:39912,35968:21127,35969:25119,35970:25731,35971:28608,35972:38553,35973:26689,35974:20625,35975:27424,35976:27770,35977:28500,35978:31348,35979:32080,35980:34880,35981:35363,35982:26376,35983:20214,35984:20537,35985:20518,35986:20581,35987:20860,35988:21048,35989:21091,35990:21927,35991:22287,35992:22533,35993:23244,35994:24314,35995:25010,35996:25080,35997:25331,35998:25458,35999:26908,36e3:27177,36001:29309,36002:29356,36003:29486,36004:30740,36005:30831,36006:32121,36007:30476,36008:32937,36009:35211,36010:35609,36011:36066,36012:36562,36013:36963,36014:37749,36015:38522,36016:38997,36017:39443,36018:40568,36019:20803,36020:21407,36021:21427,36022:24187,36023:24358,36024:28187,36025:28304,36026:29572,36027:29694,36028:32067,36029:33335,36030:35328,36031:35578,36032:38480,36033:20046,36034:20491,36035:21476,36036:21628,36037:22266,36038:22993,36039:23396,36040:24049,36041:24235,36042:24359,36043:25144,36044:25925,36045:26543,36046:28246,36047:29392,36048:31946,36049:34996,36050:32929,36051:32993,36052:33776,36053:34382,36054:35463,36055:36328,36056:37431,36057:38599,36058:39015,36059:40723,36060:20116,36061:20114,36062:20237,36063:21320,36064:21577,36065:21566,36066:23087,36067:24460,36068:24481,36069:24735,36070:26791,36071:27278,36072:29786,36073:30849,36074:35486,36075:35492,36076:35703,36077:37264,36078:20062,36079:39881,36080:20132,36081:20348,36082:20399,36083:20505,36084:20502,36085:20809,36086:20844,36087:21151,36088:21177,36089:21246,36090:21402,36091:21475,36092:21521,36160:21518,36161:21897,36162:22353,36163:22434,36164:22909,36165:23380,36166:23389,36167:23439,36168:24037,36169:24039,36170:24055,36171:24184,36172:24195,36173:24218,36174:24247,36175:24344,36176:24658,36177:24908,36178:25239,36179:25304,36180:25511,36181:25915,36182:26114,36183:26179,36184:26356,36185:26477,36186:26657,36187:26775,36188:27083,36189:27743,36190:27946,36191:28009,36192:28207,36193:28317,36194:30002,36195:30343,36196:30828,36197:31295,36198:31968,36199:32005,36200:32024,36201:32094,36202:32177,36203:32789,36204:32771,36205:32943,36206:32945,36207:33108,36208:33167,36209:33322,36210:33618,36211:34892,36212:34913,36213:35611,36214:36002,36215:36092,36216:37066,36217:37237,36218:37489,36219:30783,36220:37628,36221:38308,36222:38477,36224:38917,36225:39321,36226:39640,36227:40251,36228:21083,36229:21163,36230:21495,36231:21512,36232:22741,36233:25335,36234:28640,36235:35946,36236:36703,36237:40633,36238:20811,36239:21051,36240:21578,36241:22269,36242:31296,36243:37239,36244:40288,36245:40658,36246:29508,36247:28425,36248:33136,36249:29969,36250:24573,36251:24794,36252:39592,36253:29403,36254:36796,36255:27492,36256:38915,36257:20170,36258:22256,36259:22372,36260:22718,36261:23130,36262:24680,36263:25031,36264:26127,36265:26118,36266:26681,36267:26801,36268:28151,36269:30165,36270:32058,36271:33390,36272:39746,36273:20123,36274:20304,36275:21449,36276:21766,36277:23919,36278:24038,36279:24046,36280:26619,36281:27801,36282:29811,36283:30722,36284:35408,36285:37782,36286:35039,36287:22352,36288:24231,36289:25387,36290:20661,36291:20652,36292:20877,36293:26368,36294:21705,36295:22622,36296:22971,36297:23472,36298:24425,36299:25165,36300:25505,36301:26685,36302:27507,36303:28168,36304:28797,36305:37319,36306:29312,36307:30741,36308:30758,36309:31085,36310:25998,36311:32048,36312:33756,36313:35009,36314:36617,36315:38555,36316:21092,36317:22312,36318:26448,36319:32618,36320:36001,36321:20916,36322:22338,36323:38442,36324:22586,36325:27018,36326:32948,36327:21682,36328:23822,36329:22524,36330:30869,36331:40442,36332:20316,36333:21066,36334:21643,36335:25662,36336:26152,36337:26388,36338:26613,36339:31364,36340:31574,36341:32034,36342:37679,36343:26716,36344:39853,36345:31545,36346:21273,36347:20874,36348:21047,36416:23519,36417:25334,36418:25774,36419:25830,36420:26413,36421:27578,36422:34217,36423:38609,36424:30352,36425:39894,36426:25420,36427:37638,36428:39851,36429:30399,36430:26194,36431:19977,36432:20632,36433:21442,36434:23665,36435:24808,36436:25746,36437:25955,36438:26719,36439:29158,36440:29642,36441:29987,36442:31639,36443:32386,36444:34453,36445:35715,36446:36059,36447:37240,36448:39184,36449:26028,36450:26283,36451:27531,36452:20181,36453:20180,36454:20282,36455:20351,36456:21050,36457:21496,36458:21490,36459:21987,36460:22235,36461:22763,36462:22987,36463:22985,36464:23039,36465:23376,36466:23629,36467:24066,36468:24107,36469:24535,36470:24605,36471:25351,36472:25903,36473:23388,36474:26031,36475:26045,36476:26088,36477:26525,36478:27490,36480:27515,36481:27663,36482:29509,36483:31049,36484:31169,36485:31992,36486:32025,36487:32043,36488:32930,36489:33026,36490:33267,36491:35222,36492:35422,36493:35433,36494:35430,36495:35468,36496:35566,36497:36039,36498:36060,36499:38604,36500:39164,36501:27503,36502:20107,36503:20284,36504:20365,36505:20816,36506:23383,36507:23546,36508:24904,36509:25345,36510:26178,36511:27425,36512:28363,36513:27835,36514:29246,36515:29885,36516:30164,36517:30913,36518:31034,36519:32780,36520:32819,36521:33258,36522:33940,36523:36766,36524:27728,36525:40575,36526:24335,36527:35672,36528:40235,36529:31482,36530:36600,36531:23437,36532:38635,36533:19971,36534:21489,36535:22519,36536:22833,36537:23241,36538:23460,36539:24713,36540:28287,36541:28422,36542:30142,36543:36074,36544:23455,36545:34048,36546:31712,36547:20594,36548:26612,36549:33437,36550:23649,36551:34122,36552:32286,36553:33294,36554:20889,36555:23556,36556:25448,36557:36198,36558:26012,36559:29038,36560:31038,36561:32023,36562:32773,36563:35613,36564:36554,36565:36974,36566:34503,36567:37034,36568:20511,36569:21242,36570:23610,36571:26451,36572:28796,36573:29237,36574:37196,36575:37320,36576:37675,36577:33509,36578:23490,36579:24369,36580:24825,36581:20027,36582:21462,36583:23432,36584:25163,36585:26417,36586:27530,36587:29417,36588:29664,36589:31278,36590:33131,36591:36259,36592:37202,36593:39318,36594:20754,36595:21463,36596:21610,36597:23551,36598:25480,36599:27193,36600:32172,36601:38656,36602:22234,36603:21454,36604:21608,36672:23447,36673:23601,36674:24030,36675:20462,36676:24833,36677:25342,36678:27954,36679:31168,36680:31179,36681:32066,36682:32333,36683:32722,36684:33261,36685:33311,36686:33936,36687:34886,36688:35186,36689:35728,36690:36468,36691:36655,36692:36913,36693:37195,36694:37228,36695:38598,36696:37276,36697:20160,36698:20303,36699:20805,36700:21313,36701:24467,36702:25102,36703:26580,36704:27713,36705:28171,36706:29539,36707:32294,36708:37325,36709:37507,36710:21460,36711:22809,36712:23487,36713:28113,36714:31069,36715:32302,36716:31899,36717:22654,36718:29087,36719:20986,36720:34899,36721:36848,36722:20426,36723:23803,36724:26149,36725:30636,36726:31459,36727:33308,36728:39423,36729:20934,36730:24490,36731:26092,36732:26991,36733:27529,36734:28147,36736:28310,36737:28516,36738:30462,36739:32020,36740:24033,36741:36981,36742:37255,36743:38918,36744:20966,36745:21021,36746:25152,36747:26257,36748:26329,36749:28186,36750:24246,36751:32210,36752:32626,36753:26360,36754:34223,36755:34295,36756:35576,36757:21161,36758:21465,36759:22899,36760:24207,36761:24464,36762:24661,36763:37604,36764:38500,36765:20663,36766:20767,36767:21213,36768:21280,36769:21319,36770:21484,36771:21736,36772:21830,36773:21809,36774:22039,36775:22888,36776:22974,36777:23100,36778:23477,36779:23558,36780:23567,36781:23569,36782:23578,36783:24196,36784:24202,36785:24288,36786:24432,36787:25215,36788:25220,36789:25307,36790:25484,36791:25463,36792:26119,36793:26124,36794:26157,36795:26230,36796:26494,36797:26786,36798:27167,36799:27189,36800:27836,36801:28040,36802:28169,36803:28248,36804:28988,36805:28966,36806:29031,36807:30151,36808:30465,36809:30813,36810:30977,36811:31077,36812:31216,36813:31456,36814:31505,36815:31911,36816:32057,36817:32918,36818:33750,36819:33931,36820:34121,36821:34909,36822:35059,36823:35359,36824:35388,36825:35412,36826:35443,36827:35937,36828:36062,36829:37284,36830:37478,36831:37758,36832:37912,36833:38556,36834:38808,36835:19978,36836:19976,36837:19998,36838:20055,36839:20887,36840:21104,36841:22478,36842:22580,36843:22732,36844:23330,36845:24120,36846:24773,36847:25854,36848:26465,36849:26454,36850:27972,36851:29366,36852:30067,36853:31331,36854:33976,36855:35698,36856:37304,36857:37664,36858:22065,36859:22516,36860:39166,36928:25325,36929:26893,36930:27542,36931:29165,36932:32340,36933:32887,36934:33394,36935:35302,36936:39135,36937:34645,36938:36785,36939:23611,36940:20280,36941:20449,36942:20405,36943:21767,36944:23072,36945:23517,36946:23529,36947:24515,36948:24910,36949:25391,36950:26032,36951:26187,36952:26862,36953:27035,36954:28024,36955:28145,36956:30003,36957:30137,36958:30495,36959:31070,36960:31206,36961:32051,36962:33251,36963:33455,36964:34218,36965:35242,36966:35386,36967:36523,36968:36763,36969:36914,36970:37341,36971:38663,36972:20154,36973:20161,36974:20995,36975:22645,36976:22764,36977:23563,36978:29978,36979:23613,36980:33102,36981:35338,36982:36805,36983:38499,36984:38765,36985:31525,36986:35535,36987:38920,36988:37218,36989:22259,36990:21416,36992:36887,36993:21561,36994:22402,36995:24101,36996:25512,36997:27700,36998:28810,36999:30561,37e3:31883,37001:32736,37002:34928,37003:36930,37004:37204,37005:37648,37006:37656,37007:38543,37008:29790,37009:39620,37010:23815,37011:23913,37012:25968,37013:26530,37014:36264,37015:38619,37016:25454,37017:26441,37018:26905,37019:33733,37020:38935,37021:38592,37022:35070,37023:28548,37024:25722,37025:23544,37026:19990,37027:28716,37028:30045,37029:26159,37030:20932,37031:21046,37032:21218,37033:22995,37034:24449,37035:24615,37036:25104,37037:25919,37038:25972,37039:26143,37040:26228,37041:26866,37042:26646,37043:27491,37044:28165,37045:29298,37046:29983,37047:30427,37048:31934,37049:32854,37050:22768,37051:35069,37052:35199,37053:35488,37054:35475,37055:35531,37056:36893,37057:37266,37058:38738,37059:38745,37060:25993,37061:31246,37062:33030,37063:38587,37064:24109,37065:24796,37066:25114,37067:26021,37068:26132,37069:26512,37070:30707,37071:31309,37072:31821,37073:32318,37074:33034,37075:36012,37076:36196,37077:36321,37078:36447,37079:30889,37080:20999,37081:25305,37082:25509,37083:25666,37084:25240,37085:35373,37086:31363,37087:31680,37088:35500,37089:38634,37090:32118,37091:33292,37092:34633,37093:20185,37094:20808,37095:21315,37096:21344,37097:23459,37098:23554,37099:23574,37100:24029,37101:25126,37102:25159,37103:25776,37104:26643,37105:26676,37106:27849,37107:27973,37108:27927,37109:26579,37110:28508,37111:29006,37112:29053,37113:26059,37114:31359,37115:31661,37116:32218,37184:32330,37185:32680,37186:33146,37187:33307,37188:33337,37189:34214,37190:35438,37191:36046,37192:36341,37193:36984,37194:36983,37195:37549,37196:37521,37197:38275,37198:39854,37199:21069,37200:21892,37201:28472,37202:28982,37203:20840,37204:31109,37205:32341,37206:33203,37207:31950,37208:22092,37209:22609,37210:23720,37211:25514,37212:26366,37213:26365,37214:26970,37215:29401,37216:30095,37217:30094,37218:30990,37219:31062,37220:31199,37221:31895,37222:32032,37223:32068,37224:34311,37225:35380,37226:38459,37227:36961,37228:40736,37229:20711,37230:21109,37231:21452,37232:21474,37233:20489,37234:21930,37235:22766,37236:22863,37237:29245,37238:23435,37239:23652,37240:21277,37241:24803,37242:24819,37243:25436,37244:25475,37245:25407,37246:25531,37248:25805,37249:26089,37250:26361,37251:24035,37252:27085,37253:27133,37254:28437,37255:29157,37256:20105,37257:30185,37258:30456,37259:31379,37260:31967,37261:32207,37262:32156,37263:32865,37264:33609,37265:33624,37266:33900,37267:33980,37268:34299,37269:35013,37270:36208,37271:36865,37272:36973,37273:37783,37274:38684,37275:39442,37276:20687,37277:22679,37278:24974,37279:33235,37280:34101,37281:36104,37282:36896,37283:20419,37284:20596,37285:21063,37286:21363,37287:24687,37288:25417,37289:26463,37290:28204,37291:36275,37292:36895,37293:20439,37294:23646,37295:36042,37296:26063,37297:32154,37298:21330,37299:34966,37300:20854,37301:25539,37302:23384,37303:23403,37304:23562,37305:25613,37306:26449,37307:36956,37308:20182,37309:22810,37310:22826,37311:27760,37312:35409,37313:21822,37314:22549,37315:22949,37316:24816,37317:25171,37318:26561,37319:33333,37320:26965,37321:38464,37322:39364,37323:39464,37324:20307,37325:22534,37326:23550,37327:32784,37328:23729,37329:24111,37330:24453,37331:24608,37332:24907,37333:25140,37334:26367,37335:27888,37336:28382,37337:32974,37338:33151,37339:33492,37340:34955,37341:36024,37342:36864,37343:36910,37344:38538,37345:40667,37346:39899,37347:20195,37348:21488,37349:22823,37350:31532,37351:37261,37352:38988,37353:40441,37354:28381,37355:28711,37356:21331,37357:21828,37358:23429,37359:25176,37360:25246,37361:25299,37362:27810,37363:28655,37364:29730,37365:35351,37366:37944,37367:28609,37368:35582,37369:33592,37370:20967,37371:34552,37372:21482,37440:21481,37441:20294,37442:36948,37443:36784,37444:22890,37445:33073,37446:24061,37447:31466,37448:36799,37449:26842,37450:35895,37451:29432,37452:40008,37453:27197,37454:35504,37455:20025,37456:21336,37457:22022,37458:22374,37459:25285,37460:25506,37461:26086,37462:27470,37463:28129,37464:28251,37465:28845,37466:30701,37467:31471,37468:31658,37469:32187,37470:32829,37471:32966,37472:34507,37473:35477,37474:37723,37475:22243,37476:22727,37477:24382,37478:26029,37479:26262,37480:27264,37481:27573,37482:30007,37483:35527,37484:20516,37485:30693,37486:22320,37487:24347,37488:24677,37489:26234,37490:27744,37491:30196,37492:31258,37493:32622,37494:33268,37495:34584,37496:36933,37497:39347,37498:31689,37499:30044,37500:31481,37501:31569,37502:33988,37504:36880,37505:31209,37506:31378,37507:33590,37508:23265,37509:30528,37510:20013,37511:20210,37512:23449,37513:24544,37514:25277,37515:26172,37516:26609,37517:27880,37518:34411,37519:34935,37520:35387,37521:37198,37522:37619,37523:39376,37524:27159,37525:28710,37526:29482,37527:33511,37528:33879,37529:36015,37530:19969,37531:20806,37532:20939,37533:21899,37534:23541,37535:24086,37536:24115,37537:24193,37538:24340,37539:24373,37540:24427,37541:24500,37542:25074,37543:25361,37544:26274,37545:26397,37546:28526,37547:29266,37548:30010,37549:30522,37550:32884,37551:33081,37552:33144,37553:34678,37554:35519,37555:35548,37556:36229,37557:36339,37558:37530,37559:38263,37560:38914,37561:40165,37562:21189,37563:25431,37564:30452,37565:26389,37566:27784,37567:29645,37568:36035,37569:37806,37570:38515,37571:27941,37572:22684,37573:26894,37574:27084,37575:36861,37576:37786,37577:30171,37578:36890,37579:22618,37580:26626,37581:25524,37582:27131,37583:20291,37584:28460,37585:26584,37586:36795,37587:34086,37588:32180,37589:37716,37590:26943,37591:28528,37592:22378,37593:22775,37594:23340,37595:32044,37596:29226,37597:21514,37598:37347,37599:40372,37600:20141,37601:20302,37602:20572,37603:20597,37604:21059,37605:35998,37606:21576,37607:22564,37608:23450,37609:24093,37610:24213,37611:24237,37612:24311,37613:24351,37614:24716,37615:25269,37616:25402,37617:25552,37618:26799,37619:27712,37620:30855,37621:31118,37622:31243,37623:32224,37624:33351,37625:35330,37626:35558,37627:36420,37628:36883,37696:37048,37697:37165,37698:37336,37699:40718,37700:27877,37701:25688,37702:25826,37703:25973,37704:28404,37705:30340,37706:31515,37707:36969,37708:37841,37709:28346,37710:21746,37711:24505,37712:25764,37713:36685,37714:36845,37715:37444,37716:20856,37717:22635,37718:22825,37719:23637,37720:24215,37721:28155,37722:32399,37723:29980,37724:36028,37725:36578,37726:39003,37727:28857,37728:20253,37729:27583,37730:28593,37731:3e4,37732:38651,37733:20814,37734:21520,37735:22581,37736:22615,37737:22956,37738:23648,37739:24466,37740:26007,37741:26460,37742:28193,37743:30331,37744:33759,37745:36077,37746:36884,37747:37117,37748:37709,37749:30757,37750:30778,37751:21162,37752:24230,37753:22303,37754:22900,37755:24594,37756:20498,37757:20826,37758:20908,37760:20941,37761:20992,37762:21776,37763:22612,37764:22616,37765:22871,37766:23445,37767:23798,37768:23947,37769:24764,37770:25237,37771:25645,37772:26481,37773:26691,37774:26812,37775:26847,37776:30423,37777:28120,37778:28271,37779:28059,37780:28783,37781:29128,37782:24403,37783:30168,37784:31095,37785:31561,37786:31572,37787:31570,37788:31958,37789:32113,37790:21040,37791:33891,37792:34153,37793:34276,37794:35342,37795:35588,37796:35910,37797:36367,37798:36867,37799:36879,37800:37913,37801:38518,37802:38957,37803:39472,37804:38360,37805:20685,37806:21205,37807:21516,37808:22530,37809:23566,37810:24999,37811:25758,37812:27934,37813:30643,37814:31461,37815:33012,37816:33796,37817:36947,37818:37509,37819:23776,37820:40199,37821:21311,37822:24471,37823:24499,37824:28060,37825:29305,37826:30563,37827:31167,37828:31716,37829:27602,37830:29420,37831:35501,37832:26627,37833:27233,37834:20984,37835:31361,37836:26932,37837:23626,37838:40182,37839:33515,37840:23493,37841:37193,37842:28702,37843:22136,37844:23663,37845:24775,37846:25958,37847:27788,37848:35930,37849:36929,37850:38931,37851:21585,37852:26311,37853:37389,37854:22856,37855:37027,37856:20869,37857:20045,37858:20970,37859:34201,37860:35598,37861:28760,37862:25466,37863:37707,37864:26978,37865:39348,37866:32260,37867:30071,37868:21335,37869:26976,37870:36575,37871:38627,37872:27741,37873:20108,37874:23612,37875:24336,37876:36841,37877:21250,37878:36049,37879:32905,37880:34425,37881:24319,37882:26085,37883:20083,37884:20837,37952:22914,37953:23615,37954:38894,37955:20219,37956:22922,37957:24525,37958:35469,37959:28641,37960:31152,37961:31074,37962:23527,37963:33905,37964:29483,37965:29105,37966:24180,37967:24565,37968:25467,37969:25754,37970:29123,37971:31896,37972:20035,37973:24316,37974:20043,37975:22492,37976:22178,37977:24745,37978:28611,37979:32013,37980:33021,37981:33075,37982:33215,37983:36786,37984:35223,37985:34468,37986:24052,37987:25226,37988:25773,37989:35207,37990:26487,37991:27874,37992:27966,37993:29750,37994:30772,37995:23110,37996:32629,37997:33453,37998:39340,37999:20467,38e3:24259,38001:25309,38002:25490,38003:25943,38004:26479,38005:30403,38006:29260,38007:32972,38008:32954,38009:36649,38010:37197,38011:20493,38012:22521,38013:23186,38014:26757,38016:26995,38017:29028,38018:29437,38019:36023,38020:22770,38021:36064,38022:38506,38023:36889,38024:34687,38025:31204,38026:30695,38027:33833,38028:20271,38029:21093,38030:21338,38031:25293,38032:26575,38033:27850,38034:30333,38035:31636,38036:31893,38037:33334,38038:34180,38039:36843,38040:26333,38041:28448,38042:29190,38043:32283,38044:33707,38045:39361,38046:40614,38047:20989,38048:31665,38049:30834,38050:31672,38051:32903,38052:31560,38053:27368,38054:24161,38055:32908,38056:30033,38057:30048,38058:20843,38059:37474,38060:28300,38061:30330,38062:37271,38063:39658,38064:20240,38065:32624,38066:25244,38067:31567,38068:38309,38069:40169,38070:22138,38071:22617,38072:34532,38073:38588,38074:20276,38075:21028,38076:21322,38077:21453,38078:21467,38079:24070,38080:25644,38081:26001,38082:26495,38083:27710,38084:27726,38085:29256,38086:29359,38087:29677,38088:30036,38089:32321,38090:33324,38091:34281,38092:36009,38093:31684,38094:37318,38095:29033,38096:38930,38097:39151,38098:25405,38099:26217,38100:30058,38101:30436,38102:30928,38103:34115,38104:34542,38105:21290,38106:21329,38107:21542,38108:22915,38109:24199,38110:24444,38111:24754,38112:25161,38113:25209,38114:25259,38115:26e3,38116:27604,38117:27852,38118:30130,38119:30382,38120:30865,38121:31192,38122:32203,38123:32631,38124:32933,38125:34987,38126:35513,38127:36027,38128:36991,38129:38750,38130:39131,38131:27147,38132:31800,38133:20633,38134:23614,38135:24494,38136:26503,38137:27608,38138:29749,38139:30473,38140:32654,38208:40763,38209:26570,38210:31255,38211:21305,38212:30091,38213:39661,38214:24422,38215:33181,38216:33777,38217:32920,38218:24380,38219:24517,38220:30050,38221:31558,38222:36924,38223:26727,38224:23019,38225:23195,38226:32016,38227:30334,38228:35628,38229:20469,38230:24426,38231:27161,38232:27703,38233:28418,38234:29922,38235:31080,38236:34920,38237:35413,38238:35961,38239:24287,38240:25551,38241:30149,38242:31186,38243:33495,38244:37672,38245:37618,38246:33948,38247:34541,38248:39981,38249:21697,38250:24428,38251:25996,38252:27996,38253:28693,38254:36007,38255:36051,38256:38971,38257:25935,38258:29942,38259:19981,38260:20184,38261:22496,38262:22827,38263:23142,38264:23500,38265:20904,38266:24067,38267:24220,38268:24598,38269:25206,38270:25975,38272:26023,38273:26222,38274:28014,38275:29238,38276:31526,38277:33104,38278:33178,38279:33433,38280:35676,38281:36e3,38282:36070,38283:36212,38284:38428,38285:38468,38286:20398,38287:25771,38288:27494,38289:33310,38290:33889,38291:34154,38292:37096,38293:23553,38294:26963,38295:39080,38296:33914,38297:34135,38298:20239,38299:21103,38300:24489,38301:24133,38302:26381,38303:31119,38304:33145,38305:35079,38306:35206,38307:28149,38308:24343,38309:25173,38310:27832,38311:20175,38312:29289,38313:39826,38314:20998,38315:21563,38316:22132,38317:22707,38318:24996,38319:25198,38320:28954,38321:22894,38322:31881,38323:31966,38324:32027,38325:38640,38326:25991,38327:32862,38328:19993,38329:20341,38330:20853,38331:22592,38332:24163,38333:24179,38334:24330,38335:26564,38336:20006,38337:34109,38338:38281,38339:38491,38340:31859,38341:38913,38342:20731,38343:22721,38344:30294,38345:30887,38346:21029,38347:30629,38348:34065,38349:31622,38350:20559,38351:22793,38352:29255,38353:31687,38354:32232,38355:36794,38356:36820,38357:36941,38358:20415,38359:21193,38360:23081,38361:24321,38362:38829,38363:20445,38364:33303,38365:37610,38366:22275,38367:25429,38368:27497,38369:29995,38370:35036,38371:36628,38372:31298,38373:21215,38374:22675,38375:24917,38376:25098,38377:26286,38378:27597,38379:31807,38380:33769,38381:20515,38382:20472,38383:21253,38384:21574,38385:22577,38386:22857,38387:23453,38388:23792,38389:23791,38390:23849,38391:24214,38392:25265,38393:25447,38394:25918,38395:26041,38396:26379,38464:27861,38465:27873,38466:28921,38467:30770,38468:32299,38469:32990,38470:33459,38471:33804,38472:34028,38473:34562,38474:35090,38475:35370,38476:35914,38477:37030,38478:37586,38479:39165,38480:40179,38481:40300,38482:20047,38483:20129,38484:20621,38485:21078,38486:22346,38487:22952,38488:24125,38489:24536,38490:24537,38491:25151,38492:26292,38493:26395,38494:26576,38495:26834,38496:20882,38497:32033,38498:32938,38499:33192,38500:35584,38501:35980,38502:36031,38503:37502,38504:38450,38505:21536,38506:38956,38507:21271,38508:20693,38509:21340,38510:22696,38511:25778,38512:26420,38513:29287,38514:30566,38515:31302,38516:37350,38517:21187,38518:27809,38519:27526,38520:22528,38521:24140,38522:22868,38523:26412,38524:32763,38525:20961,38526:30406,38528:25705,38529:30952,38530:39764,38531:40635,38532:22475,38533:22969,38534:26151,38535:26522,38536:27598,38537:21737,38538:27097,38539:24149,38540:33180,38541:26517,38542:39850,38543:26622,38544:40018,38545:26717,38546:20134,38547:20451,38548:21448,38549:25273,38550:26411,38551:27819,38552:36804,38553:20397,38554:32365,38555:40639,38556:19975,38557:24930,38558:28288,38559:28459,38560:34067,38561:21619,38562:26410,38563:39749,38564:24051,38565:31637,38566:23724,38567:23494,38568:34588,38569:28234,38570:34001,38571:31252,38572:33032,38573:22937,38574:31885,38575:27665,38576:30496,38577:21209,38578:22818,38579:28961,38580:29279,38581:30683,38582:38695,38583:40289,38584:26891,38585:23167,38586:23064,38587:20901,38588:21517,38589:21629,38590:26126,38591:30431,38592:36855,38593:37528,38594:40180,38595:23018,38596:29277,38597:28357,38598:20813,38599:26825,38600:32191,38601:32236,38602:38754,38603:40634,38604:25720,38605:27169,38606:33538,38607:22916,38608:23391,38609:27611,38610:29467,38611:30450,38612:32178,38613:32791,38614:33945,38615:20786,38616:26408,38617:40665,38618:30446,38619:26466,38620:21247,38621:39173,38622:23588,38623:25147,38624:31870,38625:36016,38626:21839,38627:24758,38628:32011,38629:38272,38630:21249,38631:20063,38632:20918,38633:22812,38634:29242,38635:32822,38636:37326,38637:24357,38638:30690,38639:21380,38640:24441,38641:32004,38642:34220,38643:35379,38644:36493,38645:38742,38646:26611,38647:34222,38648:37971,38649:24841,38650:24840,38651:27833,38652:30290,38720:35565,38721:36664,38722:21807,38723:20305,38724:20778,38725:21191,38726:21451,38727:23461,38728:24189,38729:24736,38730:24962,38731:25558,38732:26377,38733:26586,38734:28263,38735:28044,38736:29494,38737:29495,38738:30001,38739:31056,38740:35029,38741:35480,38742:36938,38743:37009,38744:37109,38745:38596,38746:34701,38747:22805,38748:20104,38749:20313,38750:19982,38751:35465,38752:36671,38753:38928,38754:20653,38755:24188,38756:22934,38757:23481,38758:24248,38759:25562,38760:25594,38761:25793,38762:26332,38763:26954,38764:27096,38765:27915,38766:28342,38767:29076,38768:29992,38769:31407,38770:32650,38771:32768,38772:33865,38773:33993,38774:35201,38775:35617,38776:36362,38777:36965,38778:38525,38779:39178,38780:24958,38781:25233,38782:27442,38784:27779,38785:28020,38786:32716,38787:32764,38788:28096,38789:32645,38790:34746,38791:35064,38792:26469,38793:33713,38794:38972,38795:38647,38796:27931,38797:32097,38798:33853,38799:37226,38800:20081,38801:21365,38802:23888,38803:27396,38804:28651,38805:34253,38806:34349,38807:35239,38808:21033,38809:21519,38810:23653,38811:26446,38812:26792,38813:29702,38814:29827,38815:30178,38816:35023,38817:35041,38818:37324,38819:38626,38820:38520,38821:24459,38822:29575,38823:31435,38824:33870,38825:25504,38826:30053,38827:21129,38828:27969,38829:28316,38830:29705,38831:30041,38832:30827,38833:31890,38834:38534,38835:31452,38836:40845,38837:20406,38838:24942,38839:26053,38840:34396,38841:20102,38842:20142,38843:20698,38844:20001,38845:20940,38846:23534,38847:26009,38848:26753,38849:28092,38850:29471,38851:30274,38852:30637,38853:31260,38854:31975,38855:33391,38856:35538,38857:36988,38858:37327,38859:38517,38860:38936,38861:21147,38862:32209,38863:20523,38864:21400,38865:26519,38866:28107,38867:29136,38868:29747,38869:33256,38870:36650,38871:38563,38872:40023,38873:40607,38874:29792,38875:22593,38876:28057,38877:32047,38878:39006,38879:20196,38880:20278,38881:20363,38882:20919,38883:21169,38884:23994,38885:24604,38886:29618,38887:31036,38888:33491,38889:37428,38890:38583,38891:38646,38892:38666,38893:40599,38894:40802,38895:26278,38896:27508,38897:21015,38898:21155,38899:28872,38900:35010,38901:24265,38902:24651,38903:24976,38904:28451,38905:29001,38906:31806,38907:32244,38908:32879,38976:34030,38977:36899,38978:37676,38979:21570,38980:39791,38981:27347,38982:28809,38983:36034,38984:36335,38985:38706,38986:21172,38987:23105,38988:24266,38989:24324,38990:26391,38991:27004,38992:27028,38993:28010,38994:28431,38995:29282,38996:29436,38997:31725,38998:32769,38999:32894,39e3:34635,39001:37070,39002:20845,39003:40595,39004:31108,39005:32907,39006:37682,39007:35542,39008:20525,39009:21644,39010:35441,39011:27498,39012:36036,39013:33031,39014:24785,39015:26528,39016:40434,39017:20121,39018:20120,39019:39952,39020:35435,39021:34241,39022:34152,39023:26880,39024:28286,39025:30871,39026:33109,39071:24332,39072:19984,39073:19989,39074:20010,39075:20017,39076:20022,39077:20028,39078:20031,39079:20034,39080:20054,39081:20056,39082:20098,39083:20101,39084:35947,39085:20106,39086:33298,39087:24333,39088:20110,39089:20126,39090:20127,39091:20128,39092:20130,39093:20144,39094:20147,39095:20150,39096:20174,39097:20173,39098:20164,39099:20166,39100:20162,39101:20183,39102:20190,39103:20205,39104:20191,39105:20215,39106:20233,39107:20314,39108:20272,39109:20315,39110:20317,39111:20311,39112:20295,39113:20342,39114:20360,39115:20367,39116:20376,39117:20347,39118:20329,39119:20336,39120:20369,39121:20335,39122:20358,39123:20374,39124:20760,39125:20436,39126:20447,39127:20430,39128:20440,39129:20443,39130:20433,39131:20442,39132:20432,39133:20452,39134:20453,39135:20506,39136:20520,39137:20500,39138:20522,39139:20517,39140:20485,39141:20252,39142:20470,39143:20513,39144:20521,39145:20524,39146:20478,39147:20463,39148:20497,39149:20486,39150:20547,39151:20551,39152:26371,39153:20565,39154:20560,39155:20552,39156:20570,39157:20566,39158:20588,39159:20600,39160:20608,39161:20634,39162:20613,39163:20660,39164:20658,39232:20681,39233:20682,39234:20659,39235:20674,39236:20694,39237:20702,39238:20709,39239:20717,39240:20707,39241:20718,39242:20729,39243:20725,39244:20745,39245:20737,39246:20738,39247:20758,39248:20757,39249:20756,39250:20762,39251:20769,39252:20794,39253:20791,39254:20796,39255:20795,39256:20799,39257:20800,39258:20818,39259:20812,39260:20820,39261:20834,39262:31480,39263:20841,39264:20842,39265:20846,39266:20864,39267:20866,39268:22232,39269:20876,39270:20873,39271:20879,39272:20881,39273:20883,39274:20885,39275:20886,39276:20900,39277:20902,39278:20898,39279:20905,39280:20906,39281:20907,39282:20915,39283:20913,39284:20914,39285:20912,39286:20917,39287:20925,39288:20933,39289:20937,39290:20955,39291:20960,39292:34389,39293:20969,39294:20973,39296:20976,39297:20981,39298:20990,39299:20996,39300:21003,39301:21012,39302:21006,39303:21031,39304:21034,39305:21038,39306:21043,39307:21049,39308:21071,39309:21060,39310:21067,39311:21068,39312:21086,39313:21076,39314:21098,39315:21108,39316:21097,39317:21107,39318:21119,39319:21117,39320:21133,39321:21140,39322:21138,39323:21105,39324:21128,39325:21137,39326:36776,39327:36775,39328:21164,39329:21165,39330:21180,39331:21173,39332:21185,39333:21197,39334:21207,39335:21214,39336:21219,39337:21222,39338:39149,39339:21216,39340:21235,39341:21237,39342:21240,39343:21241,39344:21254,39345:21256,39346:30008,39347:21261,39348:21264,39349:21263,39350:21269,39351:21274,39352:21283,39353:21295,39354:21297,39355:21299,39356:21304,39357:21312,39358:21318,39359:21317,39360:19991,39361:21321,39362:21325,39363:20950,39364:21342,39365:21353,39366:21358,39367:22808,39368:21371,39369:21367,39370:21378,39371:21398,39372:21408,39373:21414,39374:21413,39375:21422,39376:21424,39377:21430,39378:21443,39379:31762,39380:38617,39381:21471,39382:26364,39383:29166,39384:21486,39385:21480,39386:21485,39387:21498,39388:21505,39389:21565,39390:21568,39391:21548,39392:21549,39393:21564,39394:21550,39395:21558,39396:21545,39397:21533,39398:21582,39399:21647,39400:21621,39401:21646,39402:21599,39403:21617,39404:21623,39405:21616,39406:21650,39407:21627,39408:21632,39409:21622,39410:21636,39411:21648,39412:21638,39413:21703,39414:21666,39415:21688,39416:21669,39417:21676,39418:21700,39419:21704,39420:21672,39488:21675,39489:21698,39490:21668,39491:21694,39492:21692,39493:21720,39494:21733,39495:21734,39496:21775,39497:21780,39498:21757,39499:21742,39500:21741,39501:21754,39502:21730,39503:21817,39504:21824,39505:21859,39506:21836,39507:21806,39508:21852,39509:21829,39510:21846,39511:21847,39512:21816,39513:21811,39514:21853,39515:21913,39516:21888,39517:21679,39518:21898,39519:21919,39520:21883,39521:21886,39522:21912,39523:21918,39524:21934,39525:21884,39526:21891,39527:21929,39528:21895,39529:21928,39530:21978,39531:21957,39532:21983,39533:21956,39534:21980,39535:21988,39536:21972,39537:22036,39538:22007,39539:22038,39540:22014,39541:22013,39542:22043,39543:22009,39544:22094,39545:22096,39546:29151,39547:22068,39548:22070,39549:22066,39550:22072,39552:22123,39553:22116,39554:22063,39555:22124,39556:22122,39557:22150,39558:22144,39559:22154,39560:22176,39561:22164,39562:22159,39563:22181,39564:22190,39565:22198,39566:22196,39567:22210,39568:22204,39569:22209,39570:22211,39571:22208,39572:22216,39573:22222,39574:22225,39575:22227,39576:22231,39577:22254,39578:22265,39579:22272,39580:22271,39581:22276,39582:22281,39583:22280,39584:22283,39585:22285,39586:22291,39587:22296,39588:22294,39589:21959,39590:22300,39591:22310,39592:22327,39593:22328,39594:22350,39595:22331,39596:22336,39597:22351,39598:22377,39599:22464,39600:22408,39601:22369,39602:22399,39603:22409,39604:22419,39605:22432,39606:22451,39607:22436,39608:22442,39609:22448,39610:22467,39611:22470,39612:22484,39613:22482,39614:22483,39615:22538,39616:22486,39617:22499,39618:22539,39619:22553,39620:22557,39621:22642,39622:22561,39623:22626,39624:22603,39625:22640,39626:27584,39627:22610,39628:22589,39629:22649,39630:22661,39631:22713,39632:22687,39633:22699,39634:22714,39635:22750,39636:22715,39637:22712,39638:22702,39639:22725,39640:22739,39641:22737,39642:22743,39643:22745,39644:22744,39645:22757,39646:22748,39647:22756,39648:22751,39649:22767,39650:22778,39651:22777,39652:22779,39653:22780,39654:22781,39655:22786,39656:22794,39657:22800,39658:22811,39659:26790,39660:22821,39661:22828,39662:22829,39663:22834,39664:22840,39665:22846,39666:31442,39667:22869,39668:22864,39669:22862,39670:22874,39671:22872,39672:22882,39673:22880,39674:22887,39675:22892,39676:22889,39744:22904,39745:22913,39746:22941,39747:20318,39748:20395,39749:22947,39750:22962,39751:22982,39752:23016,39753:23004,39754:22925,39755:23001,39756:23002,39757:23077,39758:23071,39759:23057,39760:23068,39761:23049,39762:23066,39763:23104,39764:23148,39765:23113,39766:23093,39767:23094,39768:23138,39769:23146,39770:23194,39771:23228,39772:23230,39773:23243,39774:23234,39775:23229,39776:23267,39777:23255,39778:23270,39779:23273,39780:23254,39781:23290,39782:23291,39783:23308,39784:23307,39785:23318,39786:23346,39787:23248,39788:23338,39789:23350,39790:23358,39791:23363,39792:23365,39793:23360,39794:23377,39795:23381,39796:23386,39797:23387,39798:23397,39799:23401,39800:23408,39801:23411,39802:23413,39803:23416,39804:25992,39805:23418,39806:23424,39808:23427,39809:23462,39810:23480,39811:23491,39812:23495,39813:23497,39814:23508,39815:23504,39816:23524,39817:23526,39818:23522,39819:23518,39820:23525,39821:23531,39822:23536,39823:23542,39824:23539,39825:23557,39826:23559,39827:23560,39828:23565,39829:23571,39830:23584,39831:23586,39832:23592,39833:23608,39834:23609,39835:23617,39836:23622,39837:23630,39838:23635,39839:23632,39840:23631,39841:23409,39842:23660,39843:23662,39844:20066,39845:23670,39846:23673,39847:23692,39848:23697,39849:23700,39850:22939,39851:23723,39852:23739,39853:23734,39854:23740,39855:23735,39856:23749,39857:23742,39858:23751,39859:23769,39860:23785,39861:23805,39862:23802,39863:23789,39864:23948,39865:23786,39866:23819,39867:23829,39868:23831,39869:23900,39870:23839,39871:23835,39872:23825,39873:23828,39874:23842,39875:23834,39876:23833,39877:23832,39878:23884,39879:23890,39880:23886,39881:23883,39882:23916,39883:23923,39884:23926,39885:23943,39886:23940,39887:23938,39888:23970,39889:23965,39890:23980,39891:23982,39892:23997,39893:23952,39894:23991,39895:23996,39896:24009,39897:24013,39898:24019,39899:24018,39900:24022,39901:24027,39902:24043,39903:24050,39904:24053,39905:24075,39906:24090,39907:24089,39908:24081,39909:24091,39910:24118,39911:24119,39912:24132,39913:24131,39914:24128,39915:24142,39916:24151,39917:24148,39918:24159,39919:24162,39920:24164,39921:24135,39922:24181,39923:24182,39924:24186,39925:40636,39926:24191,39927:24224,39928:24257,39929:24258,39930:24264,39931:24272,39932:24271,4e4:24278,40001:24291,40002:24285,40003:24282,40004:24283,40005:24290,40006:24289,40007:24296,40008:24297,40009:24300,40010:24305,40011:24307,40012:24304,40013:24308,40014:24312,40015:24318,40016:24323,40017:24329,40018:24413,40019:24412,40020:24331,40021:24337,40022:24342,40023:24361,40024:24365,40025:24376,40026:24385,40027:24392,40028:24396,40029:24398,40030:24367,40031:24401,40032:24406,40033:24407,40034:24409,40035:24417,40036:24429,40037:24435,40038:24439,40039:24451,40040:24450,40041:24447,40042:24458,40043:24456,40044:24465,40045:24455,40046:24478,40047:24473,40048:24472,40049:24480,40050:24488,40051:24493,40052:24508,40053:24534,40054:24571,40055:24548,40056:24568,40057:24561,40058:24541,40059:24755,40060:24575,40061:24609,40062:24672,40064:24601,40065:24592,40066:24617,40067:24590,40068:24625,40069:24603,40070:24597,40071:24619,40072:24614,40073:24591,40074:24634,40075:24666,40076:24641,40077:24682,40078:24695,40079:24671,40080:24650,40081:24646,40082:24653,40083:24675,40084:24643,40085:24676,40086:24642,40087:24684,40088:24683,40089:24665,40090:24705,40091:24717,40092:24807,40093:24707,40094:24730,40095:24708,40096:24731,40097:24726,40098:24727,40099:24722,40100:24743,40101:24715,40102:24801,40103:24760,40104:24800,40105:24787,40106:24756,40107:24560,40108:24765,40109:24774,40110:24757,40111:24792,40112:24909,40113:24853,40114:24838,40115:24822,40116:24823,40117:24832,40118:24820,40119:24826,40120:24835,40121:24865,40122:24827,40123:24817,40124:24845,40125:24846,40126:24903,40127:24894,40128:24872,40129:24871,40130:24906,40131:24895,40132:24892,40133:24876,40134:24884,40135:24893,40136:24898,40137:24900,40138:24947,40139:24951,40140:24920,40141:24921,40142:24922,40143:24939,40144:24948,40145:24943,40146:24933,40147:24945,40148:24927,40149:24925,40150:24915,40151:24949,40152:24985,40153:24982,40154:24967,40155:25004,40156:24980,40157:24986,40158:24970,40159:24977,40160:25003,40161:25006,40162:25036,40163:25034,40164:25033,40165:25079,40166:25032,40167:25027,40168:25030,40169:25018,40170:25035,40171:32633,40172:25037,40173:25062,40174:25059,40175:25078,40176:25082,40177:25076,40178:25087,40179:25085,40180:25084,40181:25086,40182:25088,40183:25096,40184:25097,40185:25101,40186:25100,40187:25108,40188:25115,40256:25118,40257:25121,40258:25130,40259:25134,40260:25136,40261:25138,40262:25139,40263:25153,40264:25166,40265:25182,40266:25187,40267:25179,40268:25184,40269:25192,40270:25212,40271:25218,40272:25225,40273:25214,40274:25234,40275:25235,40276:25238,40277:25300,40278:25219,40279:25236,40280:25303,40281:25297,40282:25275,40283:25295,40284:25343,40285:25286,40286:25812,40287:25288,40288:25308,40289:25292,40290:25290,40291:25282,40292:25287,40293:25243,40294:25289,40295:25356,40296:25326,40297:25329,40298:25383,40299:25346,40300:25352,40301:25327,40302:25333,40303:25424,40304:25406,40305:25421,40306:25628,40307:25423,40308:25494,40309:25486,40310:25472,40311:25515,40312:25462,40313:25507,40314:25487,40315:25481,40316:25503,40317:25525,40318:25451,40320:25449,40321:25534,40322:25577,40323:25536,40324:25542,40325:25571,40326:25545,40327:25554,40328:25590,40329:25540,40330:25622,40331:25652,40332:25606,40333:25619,40334:25638,40335:25654,40336:25885,40337:25623,40338:25640,40339:25615,40340:25703,40341:25711,40342:25718,40343:25678,40344:25898,40345:25749,40346:25747,40347:25765,40348:25769,40349:25736,40350:25788,40351:25818,40352:25810,40353:25797,40354:25799,40355:25787,40356:25816,40357:25794,40358:25841,40359:25831,40360:33289,40361:25824,40362:25825,40363:25260,40364:25827,40365:25839,40366:25900,40367:25846,40368:25844,40369:25842,40370:25850,40371:25856,40372:25853,40373:25880,40374:25884,40375:25861,40376:25892,40377:25891,40378:25899,40379:25908,40380:25909,40381:25911,40382:25910,40383:25912,40384:30027,40385:25928,40386:25942,40387:25941,40388:25933,40389:25944,40390:25950,40391:25949,40392:25970,40393:25976,40394:25986,40395:25987,40396:35722,40397:26011,40398:26015,40399:26027,40400:26039,40401:26051,40402:26054,40403:26049,40404:26052,40405:26060,40406:26066,40407:26075,40408:26073,40409:26080,40410:26081,40411:26097,40412:26482,40413:26122,40414:26115,40415:26107,40416:26483,40417:26165,40418:26166,40419:26164,40420:26140,40421:26191,40422:26180,40423:26185,40424:26177,40425:26206,40426:26205,40427:26212,40428:26215,40429:26216,40430:26207,40431:26210,40432:26224,40433:26243,40434:26248,40435:26254,40436:26249,40437:26244,40438:26264,40439:26269,40440:26305,40441:26297,40442:26313,40443:26302,40444:26300,40512:26308,40513:26296,40514:26326,40515:26330,40516:26336,40517:26175,40518:26342,40519:26345,40520:26352,40521:26357,40522:26359,40523:26383,40524:26390,40525:26398,40526:26406,40527:26407,40528:38712,40529:26414,40530:26431,40531:26422,40532:26433,40533:26424,40534:26423,40535:26438,40536:26462,40537:26464,40538:26457,40539:26467,40540:26468,40541:26505,40542:26480,40543:26537,40544:26492,40545:26474,40546:26508,40547:26507,40548:26534,40549:26529,40550:26501,40551:26551,40552:26607,40553:26548,40554:26604,40555:26547,40556:26601,40557:26552,40558:26596,40559:26590,40560:26589,40561:26594,40562:26606,40563:26553,40564:26574,40565:26566,40566:26599,40567:27292,40568:26654,40569:26694,40570:26665,40571:26688,40572:26701,40573:26674,40574:26702,40576:26803,40577:26667,40578:26713,40579:26723,40580:26743,40581:26751,40582:26783,40583:26767,40584:26797,40585:26772,40586:26781,40587:26779,40588:26755,40589:27310,40590:26809,40591:26740,40592:26805,40593:26784,40594:26810,40595:26895,40596:26765,40597:26750,40598:26881,40599:26826,40600:26888,40601:26840,40602:26914,40603:26918,40604:26849,40605:26892,40606:26829,40607:26836,40608:26855,40609:26837,40610:26934,40611:26898,40612:26884,40613:26839,40614:26851,40615:26917,40616:26873,40617:26848,40618:26863,40619:26920,40620:26922,40621:26906,40622:26915,40623:26913,40624:26822,40625:27001,40626:26999,40627:26972,40628:27e3,40629:26987,40630:26964,40631:27006,40632:26990,40633:26937,40634:26996,40635:26941,40636:26969,40637:26928,40638:26977,40639:26974,40640:26973,40641:27009,40642:26986,40643:27058,40644:27054,40645:27088,40646:27071,40647:27073,40648:27091,40649:27070,40650:27086,40651:23528,40652:27082,40653:27101,40654:27067,40655:27075,40656:27047,40657:27182,40658:27025,40659:27040,40660:27036,40661:27029,40662:27060,40663:27102,40664:27112,40665:27138,40666:27163,40667:27135,40668:27402,40669:27129,40670:27122,40671:27111,40672:27141,40673:27057,40674:27166,40675:27117,40676:27156,40677:27115,40678:27146,40679:27154,40680:27329,40681:27171,40682:27155,40683:27204,40684:27148,40685:27250,40686:27190,40687:27256,40688:27207,40689:27234,40690:27225,40691:27238,40692:27208,40693:27192,40694:27170,40695:27280,40696:27277,40697:27296,40698:27268,40699:27298,40700:27299,40768:27287,40769:34327,40770:27323,40771:27331,40772:27330,40773:27320,40774:27315,40775:27308,40776:27358,40777:27345,40778:27359,40779:27306,40780:27354,40781:27370,40782:27387,40783:27397,40784:34326,40785:27386,40786:27410,40787:27414,40788:39729,40789:27423,40790:27448,40791:27447,40792:30428,40793:27449,40794:39150,40795:27463,40796:27459,40797:27465,40798:27472,40799:27481,40800:27476,40801:27483,40802:27487,40803:27489,40804:27512,40805:27513,40806:27519,40807:27520,40808:27524,40809:27523,40810:27533,40811:27544,40812:27541,40813:27550,40814:27556,40815:27562,40816:27563,40817:27567,40818:27570,40819:27569,40820:27571,40821:27575,40822:27580,40823:27590,40824:27595,40825:27603,40826:27615,40827:27628,40828:27627,40829:27635,40830:27631,40832:40638,40833:27656,40834:27667,40835:27668,40836:27675,40837:27684,40838:27683,40839:27742,40840:27733,40841:27746,40842:27754,40843:27778,40844:27789,40845:27802,40846:27777,40847:27803,40848:27774,40849:27752,40850:27763,40851:27794,40852:27792,40853:27844,40854:27889,40855:27859,40856:27837,40857:27863,40858:27845,40859:27869,40860:27822,40861:27825,40862:27838,40863:27834,40864:27867,40865:27887,40866:27865,40867:27882,40868:27935,40869:34893,40870:27958,40871:27947,40872:27965,40873:27960,40874:27929,40875:27957,40876:27955,40877:27922,40878:27916,40879:28003,40880:28051,40881:28004,40882:27994,40883:28025,40884:27993,40885:28046,40886:28053,40887:28644,40888:28037,40889:28153,40890:28181,40891:28170,40892:28085,40893:28103,40894:28134,40895:28088,40896:28102,40897:28140,40898:28126,40899:28108,40900:28136,40901:28114,40902:28101,40903:28154,40904:28121,40905:28132,40906:28117,40907:28138,40908:28142,40909:28205,40910:28270,40911:28206,40912:28185,40913:28274,40914:28255,40915:28222,40916:28195,40917:28267,40918:28203,40919:28278,40920:28237,40921:28191,40922:28227,40923:28218,40924:28238,40925:28196,40926:28415,40927:28189,40928:28216,40929:28290,40930:28330,40931:28312,40932:28361,40933:28343,40934:28371,40935:28349,40936:28335,40937:28356,40938:28338,40939:28372,40940:28373,40941:28303,40942:28325,40943:28354,40944:28319,40945:28481,40946:28433,40947:28748,40948:28396,40949:28408,40950:28414,40951:28479,40952:28402,40953:28465,40954:28399,40955:28466,40956:28364,161:65377,162:65378,163:65379,164:65380,165:65381,166:65382,167:65383,168:65384,169:65385,170:65386,171:65387,172:65388,173:65389,174:65390,175:65391,176:65392,177:65393,178:65394,179:65395,180:65396,181:65397,182:65398,183:65399,184:65400,185:65401,186:65402,187:65403,188:65404,189:65405,190:65406,191:65407,192:65408,193:65409,194:65410,195:65411,196:65412,197:65413,198:65414,199:65415,200:65416,201:65417,202:65418,203:65419,204:65420,205:65421,206:65422,207:65423,208:65424,209:65425,210:65426,211:65427,212:65428,213:65429,214:65430,215:65431,216:65432,217:65433,218:65434,219:65435,220:65436,221:65437,222:65438,223:65439,57408:28478,57409:28435,57410:28407,57411:28550,57412:28538,57413:28536,57414:28545,57415:28544,57416:28527,57417:28507,57418:28659,57419:28525,57420:28546,57421:28540,57422:28504,57423:28558,57424:28561,57425:28610,57426:28518,57427:28595,57428:28579,57429:28577,57430:28580,57431:28601,57432:28614,57433:28586,57434:28639,57435:28629,57436:28652,57437:28628,57438:28632,57439:28657,57440:28654,57441:28635,57442:28681,57443:28683,57444:28666,57445:28689,57446:28673,57447:28687,57448:28670,57449:28699,57450:28698,57451:28532,57452:28701,57453:28696,57454:28703,57455:28720,57456:28734,57457:28722,57458:28753,57459:28771,57460:28825,57461:28818,57462:28847,57463:28913,57464:28844,57465:28856,57466:28851,57467:28846,57468:28895,57469:28875,57470:28893,57472:28889,57473:28937,57474:28925,57475:28956,57476:28953,57477:29029,57478:29013,57479:29064,57480:29030,57481:29026,57482:29004,57483:29014,57484:29036,57485:29071,57486:29179,57487:29060,57488:29077,57489:29096,57490:29100,57491:29143,57492:29113,57493:29118,57494:29138,57495:29129,57496:29140,57497:29134,57498:29152,57499:29164,57500:29159,57501:29173,57502:29180,57503:29177,57504:29183,57505:29197,57506:29200,57507:29211,57508:29224,57509:29229,57510:29228,57511:29232,57512:29234,57513:29243,57514:29244,57515:29247,57516:29248,57517:29254,57518:29259,57519:29272,57520:29300,57521:29310,57522:29314,57523:29313,57524:29319,57525:29330,57526:29334,57527:29346,57528:29351,57529:29369,57530:29362,57531:29379,57532:29382,57533:29380,57534:29390,57535:29394,57536:29410,57537:29408,57538:29409,57539:29433,57540:29431,57541:20495,57542:29463,57543:29450,57544:29468,57545:29462,57546:29469,57547:29492,57548:29487,57549:29481,57550:29477,57551:29502,57552:29518,57553:29519,57554:40664,57555:29527,57556:29546,57557:29544,57558:29552,57559:29560,57560:29557,57561:29563,57562:29562,57563:29640,57564:29619,57565:29646,57566:29627,57567:29632,57568:29669,57569:29678,57570:29662,57571:29858,57572:29701,57573:29807,57574:29733,57575:29688,57576:29746,57577:29754,57578:29781,57579:29759,57580:29791,57581:29785,57582:29761,57583:29788,57584:29801,57585:29808,57586:29795,57587:29802,57588:29814,57589:29822,57590:29835,57591:29854,57592:29863,57593:29898,57594:29903,57595:29908,57596:29681,57664:29920,57665:29923,57666:29927,57667:29929,57668:29934,57669:29938,57670:29936,57671:29937,57672:29944,57673:29943,57674:29956,57675:29955,57676:29957,57677:29964,57678:29966,57679:29965,57680:29973,57681:29971,57682:29982,57683:29990,57684:29996,57685:30012,57686:30020,57687:30029,57688:30026,57689:30025,57690:30043,57691:30022,57692:30042,57693:30057,57694:30052,57695:30055,57696:30059,57697:30061,57698:30072,57699:30070,57700:30086,57701:30087,57702:30068,57703:30090,57704:30089,57705:30082,57706:30100,57707:30106,57708:30109,57709:30117,57710:30115,57711:30146,57712:30131,57713:30147,57714:30133,57715:30141,57716:30136,57717:30140,57718:30129,57719:30157,57720:30154,57721:30162,57722:30169,57723:30179,57724:30174,57725:30206,57726:30207,57728:30204,57729:30209,57730:30192,57731:30202,57732:30194,57733:30195,57734:30219,57735:30221,57736:30217,57737:30239,57738:30247,57739:30240,57740:30241,57741:30242,57742:30244,57743:30260,57744:30256,57745:30267,57746:30279,57747:30280,57748:30278,57749:30300,57750:30296,57751:30305,57752:30306,57753:30312,57754:30313,57755:30314,57756:30311,57757:30316,57758:30320,57759:30322,57760:30326,57761:30328,57762:30332,57763:30336,57764:30339,57765:30344,57766:30347,57767:30350,57768:30358,57769:30355,57770:30361,57771:30362,57772:30384,57773:30388,57774:30392,57775:30393,57776:30394,57777:30402,57778:30413,57779:30422,57780:30418,57781:30430,57782:30433,57783:30437,57784:30439,57785:30442,57786:34351,57787:30459,57788:30472,57789:30471,57790:30468,57791:30505,57792:30500,57793:30494,57794:30501,57795:30502,57796:30491,57797:30519,57798:30520,57799:30535,57800:30554,57801:30568,57802:30571,57803:30555,57804:30565,57805:30591,57806:30590,57807:30585,57808:30606,57809:30603,57810:30609,57811:30624,57812:30622,57813:30640,57814:30646,57815:30649,57816:30655,57817:30652,57818:30653,57819:30651,57820:30663,57821:30669,57822:30679,57823:30682,57824:30684,57825:30691,57826:30702,57827:30716,57828:30732,57829:30738,57830:31014,57831:30752,57832:31018,57833:30789,57834:30862,57835:30836,57836:30854,57837:30844,57838:30874,57839:30860,57840:30883,57841:30901,57842:30890,57843:30895,57844:30929,57845:30918,57846:30923,57847:30932,57848:30910,57849:30908,57850:30917,57851:30922,57852:30956,57920:30951,57921:30938,57922:30973,57923:30964,57924:30983,57925:30994,57926:30993,57927:31001,57928:31020,57929:31019,57930:31040,57931:31072,57932:31063,57933:31071,57934:31066,57935:31061,57936:31059,57937:31098,57938:31103,57939:31114,57940:31133,57941:31143,57942:40779,57943:31146,57944:31150,57945:31155,57946:31161,57947:31162,57948:31177,57949:31189,57950:31207,57951:31212,57952:31201,57953:31203,57954:31240,57955:31245,57956:31256,57957:31257,57958:31264,57959:31263,57960:31104,57961:31281,57962:31291,57963:31294,57964:31287,57965:31299,57966:31319,57967:31305,57968:31329,57969:31330,57970:31337,57971:40861,57972:31344,57973:31353,57974:31357,57975:31368,57976:31383,57977:31381,57978:31384,57979:31382,57980:31401,57981:31432,57982:31408,57984:31414,57985:31429,57986:31428,57987:31423,57988:36995,57989:31431,57990:31434,57991:31437,57992:31439,57993:31445,57994:31443,57995:31449,57996:31450,57997:31453,57998:31457,57999:31458,58e3:31462,58001:31469,58002:31472,58003:31490,58004:31503,58005:31498,58006:31494,58007:31539,58008:31512,58009:31513,58010:31518,58011:31541,58012:31528,58013:31542,58014:31568,58015:31610,58016:31492,58017:31565,58018:31499,58019:31564,58020:31557,58021:31605,58022:31589,58023:31604,58024:31591,58025:31600,58026:31601,58027:31596,58028:31598,58029:31645,58030:31640,58031:31647,58032:31629,58033:31644,58034:31642,58035:31627,58036:31634,58037:31631,58038:31581,58039:31641,58040:31691,58041:31681,58042:31692,58043:31695,58044:31668,58045:31686,58046:31709,58047:31721,58048:31761,58049:31764,58050:31718,58051:31717,58052:31840,58053:31744,58054:31751,58055:31763,58056:31731,58057:31735,58058:31767,58059:31757,58060:31734,58061:31779,58062:31783,58063:31786,58064:31775,58065:31799,58066:31787,58067:31805,58068:31820,58069:31811,58070:31828,58071:31823,58072:31808,58073:31824,58074:31832,58075:31839,58076:31844,58077:31830,58078:31845,58079:31852,58080:31861,58081:31875,58082:31888,58083:31908,58084:31917,58085:31906,58086:31915,58087:31905,58088:31912,58089:31923,58090:31922,58091:31921,58092:31918,58093:31929,58094:31933,58095:31936,58096:31941,58097:31938,58098:31960,58099:31954,58100:31964,58101:31970,58102:39739,58103:31983,58104:31986,58105:31988,58106:31990,58107:31994,58108:32006,58176:32002,58177:32028,58178:32021,58179:32010,58180:32069,58181:32075,58182:32046,58183:32050,58184:32063,58185:32053,58186:32070,58187:32115,58188:32086,58189:32078,58190:32114,58191:32104,58192:32110,58193:32079,58194:32099,58195:32147,58196:32137,58197:32091,58198:32143,58199:32125,58200:32155,58201:32186,58202:32174,58203:32163,58204:32181,58205:32199,58206:32189,58207:32171,58208:32317,58209:32162,58210:32175,58211:32220,58212:32184,58213:32159,58214:32176,58215:32216,58216:32221,58217:32228,58218:32222,58219:32251,58220:32242,58221:32225,58222:32261,58223:32266,58224:32291,58225:32289,58226:32274,58227:32305,58228:32287,58229:32265,58230:32267,58231:32290,58232:32326,58233:32358,58234:32315,58235:32309,58236:32313,58237:32323,58238:32311,58240:32306,58241:32314,58242:32359,58243:32349,58244:32342,58245:32350,58246:32345,58247:32346,58248:32377,58249:32362,58250:32361,58251:32380,58252:32379,58253:32387,58254:32213,58255:32381,58256:36782,58257:32383,58258:32392,58259:32393,58260:32396,58261:32402,58262:32400,58263:32403,58264:32404,58265:32406,58266:32398,58267:32411,58268:32412,58269:32568,58270:32570,58271:32581,58272:32588,58273:32589,58274:32590,58275:32592,58276:32593,58277:32597,58278:32596,58279:32600,58280:32607,58281:32608,58282:32616,58283:32617,58284:32615,58285:32632,58286:32642,58287:32646,58288:32643,58289:32648,58290:32647,58291:32652,58292:32660,58293:32670,58294:32669,58295:32666,58296:32675,58297:32687,58298:32690,58299:32697,58300:32686,58301:32694,58302:32696,58303:35697,58304:32709,58305:32710,58306:32714,58307:32725,58308:32724,58309:32737,58310:32742,58311:32745,58312:32755,58313:32761,58314:39132,58315:32774,58316:32772,58317:32779,58318:32786,58319:32792,58320:32793,58321:32796,58322:32801,58323:32808,58324:32831,58325:32827,58326:32842,58327:32838,58328:32850,58329:32856,58330:32858,58331:32863,58332:32866,58333:32872,58334:32883,58335:32882,58336:32880,58337:32886,58338:32889,58339:32893,58340:32895,58341:32900,58342:32902,58343:32901,58344:32923,58345:32915,58346:32922,58347:32941,58348:20880,58349:32940,58350:32987,58351:32997,58352:32985,58353:32989,58354:32964,58355:32986,58356:32982,58357:33033,58358:33007,58359:33009,58360:33051,58361:33065,58362:33059,58363:33071,58364:33099,58432:38539,58433:33094,58434:33086,58435:33107,58436:33105,58437:33020,58438:33137,58439:33134,58440:33125,58441:33126,58442:33140,58443:33155,58444:33160,58445:33162,58446:33152,58447:33154,58448:33184,58449:33173,58450:33188,58451:33187,58452:33119,58453:33171,58454:33193,58455:33200,58456:33205,58457:33214,58458:33208,58459:33213,58460:33216,58461:33218,58462:33210,58463:33225,58464:33229,58465:33233,58466:33241,58467:33240,58468:33224,58469:33242,58470:33247,58471:33248,58472:33255,58473:33274,58474:33275,58475:33278,58476:33281,58477:33282,58478:33285,58479:33287,58480:33290,58481:33293,58482:33296,58483:33302,58484:33321,58485:33323,58486:33336,58487:33331,58488:33344,58489:33369,58490:33368,58491:33373,58492:33370,58493:33375,58494:33380,58496:33378,58497:33384,58498:33386,58499:33387,58500:33326,58501:33393,58502:33399,58503:33400,58504:33406,58505:33421,58506:33426,58507:33451,58508:33439,58509:33467,58510:33452,58511:33505,58512:33507,58513:33503,58514:33490,58515:33524,58516:33523,58517:33530,58518:33683,58519:33539,58520:33531,58521:33529,58522:33502,58523:33542,58524:33500,58525:33545,58526:33497,58527:33589,58528:33588,58529:33558,58530:33586,58531:33585,58532:33600,58533:33593,58534:33616,58535:33605,58536:33583,58537:33579,58538:33559,58539:33560,58540:33669,58541:33690,58542:33706,58543:33695,58544:33698,58545:33686,58546:33571,58547:33678,58548:33671,58549:33674,58550:33660,58551:33717,58552:33651,58553:33653,58554:33696,58555:33673,58556:33704,58557:33780,58558:33811,58559:33771,58560:33742,58561:33789,58562:33795,58563:33752,58564:33803,58565:33729,58566:33783,58567:33799,58568:33760,58569:33778,58570:33805,58571:33826,58572:33824,58573:33725,58574:33848,58575:34054,58576:33787,58577:33901,58578:33834,58579:33852,58580:34138,58581:33924,58582:33911,58583:33899,58584:33965,58585:33902,58586:33922,58587:33897,58588:33862,58589:33836,58590:33903,58591:33913,58592:33845,58593:33994,58594:33890,58595:33977,58596:33983,58597:33951,58598:34009,58599:33997,58600:33979,58601:34010,58602:34e3,58603:33985,58604:33990,58605:34006,58606:33953,58607:34081,58608:34047,58609:34036,58610:34071,58611:34072,58612:34092,58613:34079,58614:34069,58615:34068,58616:34044,58617:34112,58618:34147,58619:34136,58620:34120,58688:34113,58689:34306,58690:34123,58691:34133,58692:34176,58693:34212,58694:34184,58695:34193,58696:34186,58697:34216,58698:34157,58699:34196,58700:34203,58701:34282,58702:34183,58703:34204,58704:34167,58705:34174,58706:34192,58707:34249,58708:34234,58709:34255,58710:34233,58711:34256,58712:34261,58713:34269,58714:34277,58715:34268,58716:34297,58717:34314,58718:34323,58719:34315,58720:34302,58721:34298,58722:34310,58723:34338,58724:34330,58725:34352,58726:34367,58727:34381,58728:20053,58729:34388,58730:34399,58731:34407,58732:34417,58733:34451,58734:34467,58735:34473,58736:34474,58737:34443,58738:34444,58739:34486,58740:34479,58741:34500,58742:34502,58743:34480,58744:34505,58745:34851,58746:34475,58747:34516,58748:34526,58749:34537,58750:34540,58752:34527,58753:34523,58754:34543,58755:34578,58756:34566,58757:34568,58758:34560,58759:34563,58760:34555,58761:34577,58762:34569,58763:34573,58764:34553,58765:34570,58766:34612,58767:34623,58768:34615,58769:34619,58770:34597,58771:34601,58772:34586,58773:34656,58774:34655,58775:34680,58776:34636,58777:34638,58778:34676,58779:34647,58780:34664,58781:34670,58782:34649,58783:34643,58784:34659,58785:34666,58786:34821,58787:34722,58788:34719,58789:34690,58790:34735,58791:34763,58792:34749,58793:34752,58794:34768,58795:38614,58796:34731,58797:34756,58798:34739,58799:34759,58800:34758,58801:34747,58802:34799,58803:34802,58804:34784,58805:34831,58806:34829,58807:34814,58808:34806,58809:34807,58810:34830,58811:34770,58812:34833,58813:34838,58814:34837,58815:34850,58816:34849,58817:34865,58818:34870,58819:34873,58820:34855,58821:34875,58822:34884,58823:34882,58824:34898,58825:34905,58826:34910,58827:34914,58828:34923,58829:34945,58830:34942,58831:34974,58832:34933,58833:34941,58834:34997,58835:34930,58836:34946,58837:34967,58838:34962,58839:34990,58840:34969,58841:34978,58842:34957,58843:34980,58844:34992,58845:35007,58846:34993,58847:35011,58848:35012,58849:35028,58850:35032,58851:35033,58852:35037,58853:35065,58854:35074,58855:35068,58856:35060,58857:35048,58858:35058,58859:35076,58860:35084,58861:35082,58862:35091,58863:35139,58864:35102,58865:35109,58866:35114,58867:35115,58868:35137,58869:35140,58870:35131,58871:35126,58872:35128,58873:35148,58874:35101,58875:35168,58876:35166,58944:35174,58945:35172,58946:35181,58947:35178,58948:35183,58949:35188,58950:35191,58951:35198,58952:35203,58953:35208,58954:35210,58955:35219,58956:35224,58957:35233,58958:35241,58959:35238,58960:35244,58961:35247,58962:35250,58963:35258,58964:35261,58965:35263,58966:35264,58967:35290,58968:35292,58969:35293,58970:35303,58971:35316,58972:35320,58973:35331,58974:35350,58975:35344,58976:35340,58977:35355,58978:35357,58979:35365,58980:35382,58981:35393,58982:35419,58983:35410,58984:35398,58985:35400,58986:35452,58987:35437,58988:35436,58989:35426,58990:35461,58991:35458,58992:35460,58993:35496,58994:35489,58995:35473,58996:35493,58997:35494,58998:35482,58999:35491,59e3:35524,59001:35533,59002:35522,59003:35546,59004:35563,59005:35571,59006:35559,59008:35556,59009:35569,59010:35604,59011:35552,59012:35554,59013:35575,59014:35550,59015:35547,59016:35596,59017:35591,59018:35610,59019:35553,59020:35606,59021:35600,59022:35607,59023:35616,59024:35635,59025:38827,59026:35622,59027:35627,59028:35646,59029:35624,59030:35649,59031:35660,59032:35663,59033:35662,59034:35657,59035:35670,59036:35675,59037:35674,59038:35691,59039:35679,59040:35692,59041:35695,59042:35700,59043:35709,59044:35712,59045:35724,59046:35726,59047:35730,59048:35731,59049:35734,59050:35737,59051:35738,59052:35898,59053:35905,59054:35903,59055:35912,59056:35916,59057:35918,59058:35920,59059:35925,59060:35938,59061:35948,59062:35960,59063:35962,59064:35970,59065:35977,59066:35973,59067:35978,59068:35981,59069:35982,59070:35988,59071:35964,59072:35992,59073:25117,59074:36013,59075:36010,59076:36029,59077:36018,59078:36019,59079:36014,59080:36022,59081:36040,59082:36033,59083:36068,59084:36067,59085:36058,59086:36093,59087:36090,59088:36091,59089:36100,59090:36101,59091:36106,59092:36103,59093:36111,59094:36109,59095:36112,59096:40782,59097:36115,59098:36045,59099:36116,59100:36118,59101:36199,59102:36205,59103:36209,59104:36211,59105:36225,59106:36249,59107:36290,59108:36286,59109:36282,59110:36303,59111:36314,59112:36310,59113:36300,59114:36315,59115:36299,59116:36330,59117:36331,59118:36319,59119:36323,59120:36348,59121:36360,59122:36361,59123:36351,59124:36381,59125:36382,59126:36368,59127:36383,59128:36418,59129:36405,59130:36400,59131:36404,59132:36426,59200:36423,59201:36425,59202:36428,59203:36432,59204:36424,59205:36441,59206:36452,59207:36448,59208:36394,59209:36451,59210:36437,59211:36470,59212:36466,59213:36476,59214:36481,59215:36487,59216:36485,59217:36484,59218:36491,59219:36490,59220:36499,59221:36497,59222:36500,59223:36505,59224:36522,59225:36513,59226:36524,59227:36528,59228:36550,59229:36529,59230:36542,59231:36549,59232:36552,59233:36555,59234:36571,59235:36579,59236:36604,59237:36603,59238:36587,59239:36606,59240:36618,59241:36613,59242:36629,59243:36626,59244:36633,59245:36627,59246:36636,59247:36639,59248:36635,59249:36620,59250:36646,59251:36659,59252:36667,59253:36665,59254:36677,59255:36674,59256:36670,59257:36684,59258:36681,59259:36678,59260:36686,59261:36695,59262:36700,59264:36706,59265:36707,59266:36708,59267:36764,59268:36767,59269:36771,59270:36781,59271:36783,59272:36791,59273:36826,59274:36837,59275:36834,59276:36842,59277:36847,59278:36999,59279:36852,59280:36869,59281:36857,59282:36858,59283:36881,59284:36885,59285:36897,59286:36877,59287:36894,59288:36886,59289:36875,59290:36903,59291:36918,59292:36917,59293:36921,59294:36856,59295:36943,59296:36944,59297:36945,59298:36946,59299:36878,59300:36937,59301:36926,59302:36950,59303:36952,59304:36958,59305:36968,59306:36975,59307:36982,59308:38568,59309:36978,59310:36994,59311:36989,59312:36993,59313:36992,59314:37002,59315:37001,59316:37007,59317:37032,59318:37039,59319:37041,59320:37045,59321:37090,59322:37092,59323:25160,59324:37083,59325:37122,59326:37138,59327:37145,59328:37170,59329:37168,59330:37194,59331:37206,59332:37208,59333:37219,59334:37221,59335:37225,59336:37235,59337:37234,59338:37259,59339:37257,59340:37250,59341:37282,59342:37291,59343:37295,59344:37290,59345:37301,59346:37300,59347:37306,59348:37312,59349:37313,59350:37321,59351:37323,59352:37328,59353:37334,59354:37343,59355:37345,59356:37339,59357:37372,59358:37365,59359:37366,59360:37406,59361:37375,59362:37396,59363:37420,59364:37397,59365:37393,59366:37470,59367:37463,59368:37445,59369:37449,59370:37476,59371:37448,59372:37525,59373:37439,59374:37451,59375:37456,59376:37532,59377:37526,59378:37523,59379:37531,59380:37466,59381:37583,59382:37561,59383:37559,59384:37609,59385:37647,59386:37626,59387:37700,59388:37678,59456:37657,59457:37666,59458:37658,59459:37667,59460:37690,59461:37685,59462:37691,59463:37724,59464:37728,59465:37756,59466:37742,59467:37718,59468:37808,59469:37804,59470:37805,59471:37780,59472:37817,59473:37846,59474:37847,59475:37864,59476:37861,59477:37848,59478:37827,59479:37853,59480:37840,59481:37832,59482:37860,59483:37914,59484:37908,59485:37907,59486:37891,59487:37895,59488:37904,59489:37942,59490:37931,59491:37941,59492:37921,59493:37946,59494:37953,59495:37970,59496:37956,59497:37979,59498:37984,59499:37986,59500:37982,59501:37994,59502:37417,59503:38e3,59504:38005,59505:38007,59506:38013,59507:37978,59508:38012,59509:38014,59510:38017,59511:38015,59512:38274,59513:38279,59514:38282,59515:38292,59516:38294,59517:38296,59518:38297,59520:38304,59521:38312,59522:38311,59523:38317,59524:38332,59525:38331,59526:38329,59527:38334,59528:38346,59529:28662,59530:38339,59531:38349,59532:38348,59533:38357,59534:38356,59535:38358,59536:38364,59537:38369,59538:38373,59539:38370,59540:38433,59541:38440,59542:38446,59543:38447,59544:38466,59545:38476,59546:38479,59547:38475,59548:38519,59549:38492,59550:38494,59551:38493,59552:38495,59553:38502,59554:38514,59555:38508,59556:38541,59557:38552,59558:38549,59559:38551,59560:38570,59561:38567,59562:38577,59563:38578,59564:38576,59565:38580,59566:38582,59567:38584,59568:38585,59569:38606,59570:38603,59571:38601,59572:38605,59573:35149,59574:38620,59575:38669,59576:38613,59577:38649,59578:38660,59579:38662,59580:38664,59581:38675,59582:38670,59583:38673,59584:38671,59585:38678,59586:38681,59587:38692,59588:38698,59589:38704,59590:38713,59591:38717,59592:38718,59593:38724,59594:38726,59595:38728,59596:38722,59597:38729,59598:38748,59599:38752,59600:38756,59601:38758,59602:38760,59603:21202,59604:38763,59605:38769,59606:38777,59607:38789,59608:38780,59609:38785,59610:38778,59611:38790,59612:38795,59613:38799,59614:38800,59615:38812,59616:38824,59617:38822,59618:38819,59619:38835,59620:38836,59621:38851,59622:38854,59623:38856,59624:38859,59625:38876,59626:38893,59627:40783,59628:38898,59629:31455,59630:38902,59631:38901,59632:38927,59633:38924,59634:38968,59635:38948,59636:38945,59637:38967,59638:38973,59639:38982,59640:38991,59641:38987,59642:39019,59643:39023,59644:39024,59712:39025,59713:39028,59714:39027,59715:39082,59716:39087,59717:39089,59718:39094,59719:39108,59720:39107,59721:39110,59722:39145,59723:39147,59724:39171,59725:39177,59726:39186,59727:39188,59728:39192,59729:39201,59730:39197,59731:39198,59732:39204,59733:39200,59734:39212,59735:39214,59736:39229,59737:39230,59738:39234,59739:39241,59740:39237,59741:39248,59742:39243,59743:39249,59744:39250,59745:39244,59746:39253,59747:39319,59748:39320,59749:39333,59750:39341,59751:39342,59752:39356,59753:39391,59754:39387,59755:39389,59756:39384,59757:39377,59758:39405,59759:39406,59760:39409,59761:39410,59762:39419,59763:39416,59764:39425,59765:39439,59766:39429,59767:39394,59768:39449,59769:39467,59770:39479,59771:39493,59772:39490,59773:39488,59774:39491,59776:39486,59777:39509,59778:39501,59779:39515,59780:39511,59781:39519,59782:39522,59783:39525,59784:39524,59785:39529,59786:39531,59787:39530,59788:39597,59789:39600,59790:39612,59791:39616,59792:39631,59793:39633,59794:39635,59795:39636,59796:39646,59797:39647,59798:39650,59799:39651,59800:39654,59801:39663,59802:39659,59803:39662,59804:39668,59805:39665,59806:39671,59807:39675,59808:39686,59809:39704,59810:39706,59811:39711,59812:39714,59813:39715,59814:39717,59815:39719,59816:39720,59817:39721,59818:39722,59819:39726,59820:39727,59821:39730,59822:39748,59823:39747,59824:39759,59825:39757,59826:39758,59827:39761,59828:39768,59829:39796,59830:39827,59831:39811,59832:39825,59833:39830,59834:39831,59835:39839,59836:39840,59837:39848,59838:39860,59839:39872,59840:39882,59841:39865,59842:39878,59843:39887,59844:39889,59845:39890,59846:39907,59847:39906,59848:39908,59849:39892,59850:39905,59851:39994,59852:39922,59853:39921,59854:39920,59855:39957,59856:39956,59857:39945,59858:39955,59859:39948,59860:39942,59861:39944,59862:39954,59863:39946,59864:39940,59865:39982,59866:39963,59867:39973,59868:39972,59869:39969,59870:39984,59871:40007,59872:39986,59873:40006,59874:39998,59875:40026,59876:40032,59877:40039,59878:40054,59879:40056,59880:40167,59881:40172,59882:40176,59883:40201,59884:40200,59885:40171,59886:40195,59887:40198,59888:40234,59889:40230,59890:40367,59891:40227,59892:40223,59893:40260,59894:40213,59895:40210,59896:40257,59897:40255,59898:40254,59899:40262,59900:40264,59968:40285,59969:40286,59970:40292,59971:40273,59972:40272,59973:40281,59974:40306,59975:40329,59976:40327,59977:40363,59978:40303,59979:40314,59980:40346,59981:40356,59982:40361,59983:40370,59984:40388,59985:40385,59986:40379,59987:40376,59988:40378,59989:40390,59990:40399,59991:40386,59992:40409,59993:40403,59994:40440,59995:40422,59996:40429,59997:40431,59998:40445,59999:40474,6e4:40475,60001:40478,60002:40565,60003:40569,60004:40573,60005:40577,60006:40584,60007:40587,60008:40588,60009:40594,60010:40597,60011:40593,60012:40605,60013:40613,60014:40617,60015:40632,60016:40618,60017:40621,60018:38753,60019:40652,60020:40654,60021:40655,60022:40656,60023:40660,60024:40668,60025:40670,60026:40669,60027:40672,60028:40677,60029:40680,60030:40687,60032:40692,60033:40694,60034:40695,60035:40697,60036:40699,60037:40700,60038:40701,60039:40711,60040:40712,60041:30391,60042:40725,60043:40737,60044:40748,60045:40766,60046:40778,60047:40786,60048:40788,60049:40803,60050:40799,60051:40800,60052:40801,60053:40806,60054:40807,60055:40812,60056:40810,60057:40823,60058:40818,60059:40822,60060:40853,60061:40860,60062:40864,60063:22575,60064:27079,60065:36953,60066:29796,60067:20956,60068:29081}},function(o,e,r){"use strict";Object.defineProperty(e,"__esModule",{value:!0});var t=r(1),c=r(2);e.decode=function(o,e){var r=new Uint8ClampedArray(o.length);r.set(o);for(var s=new t.default(285,256,0),a=new c.default(s,r),n=new Uint8ClampedArray(e),d=!1,l=0;l<e;l++){var i=a.evaluateAt(s.exp(l+s.generatorBase));n[n.length-1-l]=i,0!==i&&(d=!0)}if(!d)return r;var B=new c.default(s,n),k=function(o,e,r,t){var c;e.degree()<r.degree()&&(e=(c=[r,e])[0],r=c[1]);for(var s=e,a=r,n=o.zero,d=o.one;a.degree()>=t/2;){var l=s,i=n;if(n=d,(s=a).isZero())return null;a=l;for(var B=o.zero,k=s.getCoefficient(s.degree()),u=o.inverse(k);a.degree()>=s.degree()&&!a.isZero();){var C=a.degree()-s.degree(),m=o.multiply(a.getCoefficient(a.degree()),u);B=B.addOrSubtract(o.buildMonomial(C,m)),a=a.addOrSubtract(s.multiplyByMonomial(C,m))}if(d=B.multiplyPoly(n).addOrSubtract(i),a.degree()>=s.degree())return null}var f=d.getCoefficient(0);if(0===f)return null;var w=o.inverse(f);return[d.multiply(w),a.multiply(w)]}(s,s.buildMonomial(e,1),B,e);if(null===k)return null;var u=function(o,e){var r=e.degree();if(1===r)return[e.getCoefficient(1)];for(var t=new Array(r),c=0,s=1;s<o.size&&c<r;s++)0===e.evaluateAt(s)&&(t[c]=o.inverse(s),c++);return c!==r?null:t}(s,k[0]);if(null==u)return null;for(var C=function(o,e,r){for(var c=r.length,s=new Array(c),a=0;a<c;a++){for(var n=o.inverse(r[a]),d=1,l=0;l<c;l++)a!==l&&(d=o.multiply(d,t.addOrSubtractGF(1,o.multiply(r[l],n))));s[a]=o.multiply(e.evaluateAt(n),o.inverse(d)),0!==o.generatorBase&&(s[a]=o.multiply(s[a],n))}return s}(s,k[1],u),m=0;m<u.length;m++){var f=r.length-1-s.log(u[m]);if(f<0)return null;r[f]=t.addOrSubtractGF(r[f],C[m])}return r}},function(o,e,r){"use strict";Object.defineProperty(e,"__esModule",{value:!0}),e.VERSIONS=[{infoBits:null,versionNumber:1,alignmentPatternCenters:[],errorCorrectionLevels:[{ecCodewordsPerBlock:7,ecBlocks:[{numBlocks:1,dataCodewordsPerBlock:19}]},{ecCodewordsPerBlock:10,ecBlocks:[{numBlocks:1,dataCodewordsPerBlock:16}]},{ecCodewordsPerBlock:13,ecBlocks:[{numBlocks:1,dataCodewordsPerBlock:13}]},{ecCodewordsPerBlock:17,ecBlocks:[{numBlocks:1,dataCodewordsPerBlock:9}]}]},{infoBits:null,versionNumber:2,alignmentPatternCenters:[6,18],errorCorrectionLevels:[{ecCodewordsPerBlock:10,ecBlocks:[{numBlocks:1,dataCodewordsPerBlock:34}]},{ecCodewordsPerBlock:16,ecBlocks:[{numBlocks:1,dataCodewordsPerBlock:28}]},{ecCodewordsPerBlock:22,ecBlocks:[{numBlocks:1,dataCodewordsPerBlock:22}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:1,dataCodewordsPerBlock:16}]}]},{infoBits:null,versionNumber:3,alignmentPatternCenters:[6,22],errorCorrectionLevels:[{ecCodewordsPerBlock:15,ecBlocks:[{numBlocks:1,dataCodewordsPerBlock:55}]},{ecCodewordsPerBlock:26,ecBlocks:[{numBlocks:1,dataCodewordsPerBlock:44}]},{ecCodewordsPerBlock:18,ecBlocks:[{numBlocks:2,dataCodewordsPerBlock:17}]},{ecCodewordsPerBlock:22,ecBlocks:[{numBlocks:2,dataCodewordsPerBlock:13}]}]},{infoBits:null,versionNumber:4,alignmentPatternCenters:[6,26],errorCorrectionLevels:[{ecCodewordsPerBlock:20,ecBlocks:[{numBlocks:1,dataCodewordsPerBlock:80}]},{ecCodewordsPerBlock:18,ecBlocks:[{numBlocks:2,dataCodewordsPerBlock:32}]},{ecCodewordsPerBlock:26,ecBlocks:[{numBlocks:2,dataCodewordsPerBlock:24}]},{ecCodewordsPerBlock:16,ecBlocks:[{numBlocks:4,dataCodewordsPerBlock:9}]}]},{infoBits:null,versionNumber:5,alignmentPatternCenters:[6,30],errorCorrectionLevels:[{ecCodewordsPerBlock:26,ecBlocks:[{numBlocks:1,dataCodewordsPerBlock:108}]},{ecCodewordsPerBlock:24,ecBlocks:[{numBlocks:2,dataCodewordsPerBlock:43}]},{ecCodewordsPerBlock:18,ecBlocks:[{numBlocks:2,dataCodewordsPerBlock:15},{numBlocks:2,dataCodewordsPerBlock:16}]},{ecCodewordsPerBlock:22,ecBlocks:[{numBlocks:2,dataCodewordsPerBlock:11},{numBlocks:2,dataCodewordsPerBlock:12}]}]},{infoBits:null,versionNumber:6,alignmentPatternCenters:[6,34],errorCorrectionLevels:[{ecCodewordsPerBlock:18,ecBlocks:[{numBlocks:2,dataCodewordsPerBlock:68}]},{ecCodewordsPerBlock:16,ecBlocks:[{numBlocks:4,dataCodewordsPerBlock:27}]},{ecCodewordsPerBlock:24,ecBlocks:[{numBlocks:4,dataCodewordsPerBlock:19}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:4,dataCodewordsPerBlock:15}]}]},{infoBits:31892,versionNumber:7,alignmentPatternCenters:[6,22,38],errorCorrectionLevels:[{ecCodewordsPerBlock:20,ecBlocks:[{numBlocks:2,dataCodewordsPerBlock:78}]},{ecCodewordsPerBlock:18,ecBlocks:[{numBlocks:4,dataCodewordsPerBlock:31}]},{ecCodewordsPerBlock:18,ecBlocks:[{numBlocks:2,dataCodewordsPerBlock:14},{numBlocks:4,dataCodewordsPerBlock:15}]},{ecCodewordsPerBlock:26,ecBlocks:[{numBlocks:4,dataCodewordsPerBlock:13},{numBlocks:1,dataCodewordsPerBlock:14}]}]},{infoBits:34236,versionNumber:8,alignmentPatternCenters:[6,24,42],errorCorrectionLevels:[{ecCodewordsPerBlock:24,ecBlocks:[{numBlocks:2,dataCodewordsPerBlock:97}]},{ecCodewordsPerBlock:22,ecBlocks:[{numBlocks:2,dataCodewordsPerBlock:38},{numBlocks:2,dataCodewordsPerBlock:39}]},{ecCodewordsPerBlock:22,ecBlocks:[{numBlocks:4,dataCodewordsPerBlock:18},{numBlocks:2,dataCodewordsPerBlock:19}]},{ecCodewordsPerBlock:26,ecBlocks:[{numBlocks:4,dataCodewordsPerBlock:14},{numBlocks:2,dataCodewordsPerBlock:15}]}]},{infoBits:39577,versionNumber:9,alignmentPatternCenters:[6,26,46],errorCorrectionLevels:[{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:2,dataCodewordsPerBlock:116}]},{ecCodewordsPerBlock:22,ecBlocks:[{numBlocks:3,dataCodewordsPerBlock:36},{numBlocks:2,dataCodewordsPerBlock:37}]},{ecCodewordsPerBlock:20,ecBlocks:[{numBlocks:4,dataCodewordsPerBlock:16},{numBlocks:4,dataCodewordsPerBlock:17}]},{ecCodewordsPerBlock:24,ecBlocks:[{numBlocks:4,dataCodewordsPerBlock:12},{numBlocks:4,dataCodewordsPerBlock:13}]}]},{infoBits:42195,versionNumber:10,alignmentPatternCenters:[6,28,50],errorCorrectionLevels:[{ecCodewordsPerBlock:18,ecBlocks:[{numBlocks:2,dataCodewordsPerBlock:68},{numBlocks:2,dataCodewordsPerBlock:69}]},{ecCodewordsPerBlock:26,ecBlocks:[{numBlocks:4,dataCodewordsPerBlock:43},{numBlocks:1,dataCodewordsPerBlock:44}]},{ecCodewordsPerBlock:24,ecBlocks:[{numBlocks:6,dataCodewordsPerBlock:19},{numBlocks:2,dataCodewordsPerBlock:20}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:6,dataCodewordsPerBlock:15},{numBlocks:2,dataCodewordsPerBlock:16}]}]},{infoBits:48118,versionNumber:11,alignmentPatternCenters:[6,30,54],errorCorrectionLevels:[{ecCodewordsPerBlock:20,ecBlocks:[{numBlocks:4,dataCodewordsPerBlock:81}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:1,dataCodewordsPerBlock:50},{numBlocks:4,dataCodewordsPerBlock:51}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:4,dataCodewordsPerBlock:22},{numBlocks:4,dataCodewordsPerBlock:23}]},{ecCodewordsPerBlock:24,ecBlocks:[{numBlocks:3,dataCodewordsPerBlock:12},{numBlocks:8,dataCodewordsPerBlock:13}]}]},{infoBits:51042,versionNumber:12,alignmentPatternCenters:[6,32,58],errorCorrectionLevels:[{ecCodewordsPerBlock:24,ecBlocks:[{numBlocks:2,dataCodewordsPerBlock:92},{numBlocks:2,dataCodewordsPerBlock:93}]},{ecCodewordsPerBlock:22,ecBlocks:[{numBlocks:6,dataCodewordsPerBlock:36},{numBlocks:2,dataCodewordsPerBlock:37}]},{ecCodewordsPerBlock:26,ecBlocks:[{numBlocks:4,dataCodewordsPerBlock:20},{numBlocks:6,dataCodewordsPerBlock:21}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:7,dataCodewordsPerBlock:14},{numBlocks:4,dataCodewordsPerBlock:15}]}]},{infoBits:55367,versionNumber:13,alignmentPatternCenters:[6,34,62],errorCorrectionLevels:[{ecCodewordsPerBlock:26,ecBlocks:[{numBlocks:4,dataCodewordsPerBlock:107}]},{ecCodewordsPerBlock:22,ecBlocks:[{numBlocks:8,dataCodewordsPerBlock:37},{numBlocks:1,dataCodewordsPerBlock:38}]},{ecCodewordsPerBlock:24,ecBlocks:[{numBlocks:8,dataCodewordsPerBlock:20},{numBlocks:4,dataCodewordsPerBlock:21}]},{ecCodewordsPerBlock:22,ecBlocks:[{numBlocks:12,dataCodewordsPerBlock:11},{numBlocks:4,dataCodewordsPerBlock:12}]}]},{infoBits:58893,versionNumber:14,alignmentPatternCenters:[6,26,46,66],errorCorrectionLevels:[{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:3,dataCodewordsPerBlock:115},{numBlocks:1,dataCodewordsPerBlock:116}]},{ecCodewordsPerBlock:24,ecBlocks:[{numBlocks:4,dataCodewordsPerBlock:40},{numBlocks:5,dataCodewordsPerBlock:41}]},{ecCodewordsPerBlock:20,ecBlocks:[{numBlocks:11,dataCodewordsPerBlock:16},{numBlocks:5,dataCodewordsPerBlock:17}]},{ecCodewordsPerBlock:24,ecBlocks:[{numBlocks:11,dataCodewordsPerBlock:12},{numBlocks:5,dataCodewordsPerBlock:13}]}]},{infoBits:63784,versionNumber:15,alignmentPatternCenters:[6,26,48,70],errorCorrectionLevels:[{ecCodewordsPerBlock:22,ecBlocks:[{numBlocks:5,dataCodewordsPerBlock:87},{numBlocks:1,dataCodewordsPerBlock:88}]},{ecCodewordsPerBlock:24,ecBlocks:[{numBlocks:5,dataCodewordsPerBlock:41},{numBlocks:5,dataCodewordsPerBlock:42}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:5,dataCodewordsPerBlock:24},{numBlocks:7,dataCodewordsPerBlock:25}]},{ecCodewordsPerBlock:24,ecBlocks:[{numBlocks:11,dataCodewordsPerBlock:12},{numBlocks:7,dataCodewordsPerBlock:13}]}]},{infoBits:68472,versionNumber:16,alignmentPatternCenters:[6,26,50,74],errorCorrectionLevels:[{ecCodewordsPerBlock:24,ecBlocks:[{numBlocks:5,dataCodewordsPerBlock:98},{numBlocks:1,dataCodewordsPerBlock:99}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:7,dataCodewordsPerBlock:45},{numBlocks:3,dataCodewordsPerBlock:46}]},{ecCodewordsPerBlock:24,ecBlocks:[{numBlocks:15,dataCodewordsPerBlock:19},{numBlocks:2,dataCodewordsPerBlock:20}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:3,dataCodewordsPerBlock:15},{numBlocks:13,dataCodewordsPerBlock:16}]}]},{infoBits:70749,versionNumber:17,alignmentPatternCenters:[6,30,54,78],errorCorrectionLevels:[{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:1,dataCodewordsPerBlock:107},{numBlocks:5,dataCodewordsPerBlock:108}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:10,dataCodewordsPerBlock:46},{numBlocks:1,dataCodewordsPerBlock:47}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:1,dataCodewordsPerBlock:22},{numBlocks:15,dataCodewordsPerBlock:23}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:2,dataCodewordsPerBlock:14},{numBlocks:17,dataCodewordsPerBlock:15}]}]},{infoBits:76311,versionNumber:18,alignmentPatternCenters:[6,30,56,82],errorCorrectionLevels:[{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:5,dataCodewordsPerBlock:120},{numBlocks:1,dataCodewordsPerBlock:121}]},{ecCodewordsPerBlock:26,ecBlocks:[{numBlocks:9,dataCodewordsPerBlock:43},{numBlocks:4,dataCodewordsPerBlock:44}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:17,dataCodewordsPerBlock:22},{numBlocks:1,dataCodewordsPerBlock:23}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:2,dataCodewordsPerBlock:14},{numBlocks:19,dataCodewordsPerBlock:15}]}]},{infoBits:79154,versionNumber:19,alignmentPatternCenters:[6,30,58,86],errorCorrectionLevels:[{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:3,dataCodewordsPerBlock:113},{numBlocks:4,dataCodewordsPerBlock:114}]},{ecCodewordsPerBlock:26,ecBlocks:[{numBlocks:3,dataCodewordsPerBlock:44},{numBlocks:11,dataCodewordsPerBlock:45}]},{ecCodewordsPerBlock:26,ecBlocks:[{numBlocks:17,dataCodewordsPerBlock:21},{numBlocks:4,dataCodewordsPerBlock:22}]},{ecCodewordsPerBlock:26,ecBlocks:[{numBlocks:9,dataCodewordsPerBlock:13},{numBlocks:16,dataCodewordsPerBlock:14}]}]},{infoBits:84390,versionNumber:20,alignmentPatternCenters:[6,34,62,90],errorCorrectionLevels:[{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:3,dataCodewordsPerBlock:107},{numBlocks:5,dataCodewordsPerBlock:108}]},{ecCodewordsPerBlock:26,ecBlocks:[{numBlocks:3,dataCodewordsPerBlock:41},{numBlocks:13,dataCodewordsPerBlock:42}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:15,dataCodewordsPerBlock:24},{numBlocks:5,dataCodewordsPerBlock:25}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:15,dataCodewordsPerBlock:15},{numBlocks:10,dataCodewordsPerBlock:16}]}]},{infoBits:87683,versionNumber:21,alignmentPatternCenters:[6,28,50,72,94],errorCorrectionLevels:[{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:4,dataCodewordsPerBlock:116},{numBlocks:4,dataCodewordsPerBlock:117}]},{ecCodewordsPerBlock:26,ecBlocks:[{numBlocks:17,dataCodewordsPerBlock:42}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:17,dataCodewordsPerBlock:22},{numBlocks:6,dataCodewordsPerBlock:23}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:19,dataCodewordsPerBlock:16},{numBlocks:6,dataCodewordsPerBlock:17}]}]},{infoBits:92361,versionNumber:22,alignmentPatternCenters:[6,26,50,74,98],errorCorrectionLevels:[{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:2,dataCodewordsPerBlock:111},{numBlocks:7,dataCodewordsPerBlock:112}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:17,dataCodewordsPerBlock:46}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:7,dataCodewordsPerBlock:24},{numBlocks:16,dataCodewordsPerBlock:25}]},{ecCodewordsPerBlock:24,ecBlocks:[{numBlocks:34,dataCodewordsPerBlock:13}]}]},{infoBits:96236,versionNumber:23,alignmentPatternCenters:[6,30,54,74,102],errorCorrectionLevels:[{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:4,dataCodewordsPerBlock:121},{numBlocks:5,dataCodewordsPerBlock:122}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:4,dataCodewordsPerBlock:47},{numBlocks:14,dataCodewordsPerBlock:48}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:11,dataCodewordsPerBlock:24},{numBlocks:14,dataCodewordsPerBlock:25}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:16,dataCodewordsPerBlock:15},{numBlocks:14,dataCodewordsPerBlock:16}]}]},{infoBits:102084,versionNumber:24,alignmentPatternCenters:[6,28,54,80,106],errorCorrectionLevels:[{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:6,dataCodewordsPerBlock:117},{numBlocks:4,dataCodewordsPerBlock:118}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:6,dataCodewordsPerBlock:45},{numBlocks:14,dataCodewordsPerBlock:46}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:11,dataCodewordsPerBlock:24},{numBlocks:16,dataCodewordsPerBlock:25}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:30,dataCodewordsPerBlock:16},{numBlocks:2,dataCodewordsPerBlock:17}]}]},{infoBits:102881,versionNumber:25,alignmentPatternCenters:[6,32,58,84,110],errorCorrectionLevels:[{ecCodewordsPerBlock:26,ecBlocks:[{numBlocks:8,dataCodewordsPerBlock:106},{numBlocks:4,dataCodewordsPerBlock:107}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:8,dataCodewordsPerBlock:47},{numBlocks:13,dataCodewordsPerBlock:48}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:7,dataCodewordsPerBlock:24},{numBlocks:22,dataCodewordsPerBlock:25}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:22,dataCodewordsPerBlock:15},{numBlocks:13,dataCodewordsPerBlock:16}]}]},{infoBits:110507,versionNumber:26,alignmentPatternCenters:[6,30,58,86,114],errorCorrectionLevels:[{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:10,dataCodewordsPerBlock:114},{numBlocks:2,dataCodewordsPerBlock:115}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:19,dataCodewordsPerBlock:46},{numBlocks:4,dataCodewordsPerBlock:47}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:28,dataCodewordsPerBlock:22},{numBlocks:6,dataCodewordsPerBlock:23}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:33,dataCodewordsPerBlock:16},{numBlocks:4,dataCodewordsPerBlock:17}]}]},{infoBits:110734,versionNumber:27,alignmentPatternCenters:[6,34,62,90,118],errorCorrectionLevels:[{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:8,dataCodewordsPerBlock:122},{numBlocks:4,dataCodewordsPerBlock:123}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:22,dataCodewordsPerBlock:45},{numBlocks:3,dataCodewordsPerBlock:46}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:8,dataCodewordsPerBlock:23},{numBlocks:26,dataCodewordsPerBlock:24}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:12,dataCodewordsPerBlock:15},{numBlocks:28,dataCodewordsPerBlock:16}]}]},{infoBits:117786,versionNumber:28,alignmentPatternCenters:[6,26,50,74,98,122],errorCorrectionLevels:[{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:3,dataCodewordsPerBlock:117},{numBlocks:10,dataCodewordsPerBlock:118}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:3,dataCodewordsPerBlock:45},{numBlocks:23,dataCodewordsPerBlock:46}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:4,dataCodewordsPerBlock:24},{numBlocks:31,dataCodewordsPerBlock:25}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:11,dataCodewordsPerBlock:15},{numBlocks:31,dataCodewordsPerBlock:16}]}]},{infoBits:119615,versionNumber:29,alignmentPatternCenters:[6,30,54,78,102,126],errorCorrectionLevels:[{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:7,dataCodewordsPerBlock:116},{numBlocks:7,dataCodewordsPerBlock:117}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:21,dataCodewordsPerBlock:45},{numBlocks:7,dataCodewordsPerBlock:46}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:1,dataCodewordsPerBlock:23},{numBlocks:37,dataCodewordsPerBlock:24}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:19,dataCodewordsPerBlock:15},{numBlocks:26,dataCodewordsPerBlock:16}]}]},{infoBits:126325,versionNumber:30,alignmentPatternCenters:[6,26,52,78,104,130],errorCorrectionLevels:[{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:5,dataCodewordsPerBlock:115},{numBlocks:10,dataCodewordsPerBlock:116}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:19,dataCodewordsPerBlock:47},{numBlocks:10,dataCodewordsPerBlock:48}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:15,dataCodewordsPerBlock:24},{numBlocks:25,dataCodewordsPerBlock:25}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:23,dataCodewordsPerBlock:15},{numBlocks:25,dataCodewordsPerBlock:16}]}]},{infoBits:127568,versionNumber:31,alignmentPatternCenters:[6,30,56,82,108,134],errorCorrectionLevels:[{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:13,dataCodewordsPerBlock:115},{numBlocks:3,dataCodewordsPerBlock:116}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:2,dataCodewordsPerBlock:46},{numBlocks:29,dataCodewordsPerBlock:47}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:42,dataCodewordsPerBlock:24},{numBlocks:1,dataCodewordsPerBlock:25}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:23,dataCodewordsPerBlock:15},{numBlocks:28,dataCodewordsPerBlock:16}]}]},{infoBits:133589,versionNumber:32,alignmentPatternCenters:[6,34,60,86,112,138],errorCorrectionLevels:[{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:17,dataCodewordsPerBlock:115}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:10,dataCodewordsPerBlock:46},{numBlocks:23,dataCodewordsPerBlock:47}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:10,dataCodewordsPerBlock:24},{numBlocks:35,dataCodewordsPerBlock:25}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:19,dataCodewordsPerBlock:15},{numBlocks:35,dataCodewordsPerBlock:16}]}]},{infoBits:136944,versionNumber:33,alignmentPatternCenters:[6,30,58,86,114,142],errorCorrectionLevels:[{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:17,dataCodewordsPerBlock:115},{numBlocks:1,dataCodewordsPerBlock:116}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:14,dataCodewordsPerBlock:46},{numBlocks:21,dataCodewordsPerBlock:47}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:29,dataCodewordsPerBlock:24},{numBlocks:19,dataCodewordsPerBlock:25}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:11,dataCodewordsPerBlock:15},{numBlocks:46,dataCodewordsPerBlock:16}]}]},{infoBits:141498,versionNumber:34,alignmentPatternCenters:[6,34,62,90,118,146],errorCorrectionLevels:[{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:13,dataCodewordsPerBlock:115},{numBlocks:6,dataCodewordsPerBlock:116}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:14,dataCodewordsPerBlock:46},{numBlocks:23,dataCodewordsPerBlock:47}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:44,dataCodewordsPerBlock:24},{numBlocks:7,dataCodewordsPerBlock:25}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:59,dataCodewordsPerBlock:16},{numBlocks:1,dataCodewordsPerBlock:17}]}]},{infoBits:145311,versionNumber:35,alignmentPatternCenters:[6,30,54,78,102,126,150],errorCorrectionLevels:[{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:12,dataCodewordsPerBlock:121},{numBlocks:7,dataCodewordsPerBlock:122}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:12,dataCodewordsPerBlock:47},{numBlocks:26,dataCodewordsPerBlock:48}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:39,dataCodewordsPerBlock:24},{numBlocks:14,dataCodewordsPerBlock:25}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:22,dataCodewordsPerBlock:15},{numBlocks:41,dataCodewordsPerBlock:16}]}]},{infoBits:150283,versionNumber:36,alignmentPatternCenters:[6,24,50,76,102,128,154],errorCorrectionLevels:[{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:6,dataCodewordsPerBlock:121},{numBlocks:14,dataCodewordsPerBlock:122}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:6,dataCodewordsPerBlock:47},{numBlocks:34,dataCodewordsPerBlock:48}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:46,dataCodewordsPerBlock:24},{numBlocks:10,dataCodewordsPerBlock:25}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:2,dataCodewordsPerBlock:15},{numBlocks:64,dataCodewordsPerBlock:16}]}]},{infoBits:152622,versionNumber:37,alignmentPatternCenters:[6,28,54,80,106,132,158],errorCorrectionLevels:[{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:17,dataCodewordsPerBlock:122},{numBlocks:4,dataCodewordsPerBlock:123}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:29,dataCodewordsPerBlock:46},{numBlocks:14,dataCodewordsPerBlock:47}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:49,dataCodewordsPerBlock:24},{numBlocks:10,dataCodewordsPerBlock:25}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:24,dataCodewordsPerBlock:15},{numBlocks:46,dataCodewordsPerBlock:16}]}]},{infoBits:158308,versionNumber:38,alignmentPatternCenters:[6,32,58,84,110,136,162],errorCorrectionLevels:[{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:4,dataCodewordsPerBlock:122},{numBlocks:18,dataCodewordsPerBlock:123}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:13,dataCodewordsPerBlock:46},{numBlocks:32,dataCodewordsPerBlock:47}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:48,dataCodewordsPerBlock:24},{numBlocks:14,dataCodewordsPerBlock:25}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:42,dataCodewordsPerBlock:15},{numBlocks:32,dataCodewordsPerBlock:16}]}]},{infoBits:161089,versionNumber:39,alignmentPatternCenters:[6,26,54,82,110,138,166],errorCorrectionLevels:[{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:20,dataCodewordsPerBlock:117},{numBlocks:4,dataCodewordsPerBlock:118}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:40,dataCodewordsPerBlock:47},{numBlocks:7,dataCodewordsPerBlock:48}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:43,dataCodewordsPerBlock:24},{numBlocks:22,dataCodewordsPerBlock:25}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:10,dataCodewordsPerBlock:15},{numBlocks:67,dataCodewordsPerBlock:16}]}]},{infoBits:167017,versionNumber:40,alignmentPatternCenters:[6,30,58,86,114,142,170],errorCorrectionLevels:[{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:19,dataCodewordsPerBlock:118},{numBlocks:6,dataCodewordsPerBlock:119}]},{ecCodewordsPerBlock:28,ecBlocks:[{numBlocks:18,dataCodewordsPerBlock:47},{numBlocks:31,dataCodewordsPerBlock:48}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:34,dataCodewordsPerBlock:24},{numBlocks:34,dataCodewordsPerBlock:25}]},{ecCodewordsPerBlock:30,ecBlocks:[{numBlocks:20,dataCodewordsPerBlock:15},{numBlocks:61,dataCodewordsPerBlock:16}]}]}]},function(o,e,r){"use strict";Object.defineProperty(e,"__esModule",{value:!0});var t=r(0);function c(o,e,r,t){var c=o.x-e.x+r.x-t.x,s=o.y-e.y+r.y-t.y;if(0===c&&0===s)return{a11:e.x-o.x,a12:e.y-o.y,a13:0,a21:r.x-e.x,a22:r.y-e.y,a23:0,a31:o.x,a32:o.y,a33:1};var a=e.x-r.x,n=t.x-r.x,d=e.y-r.y,l=t.y-r.y,i=a*l-n*d,B=(c*l-n*s)/i,k=(a*s-c*d)/i;return{a11:e.x-o.x+B*e.x,a12:e.y-o.y+B*e.y,a13:B,a21:t.x-o.x+k*t.x,a22:t.y-o.y+k*t.y,a23:k,a31:o.x,a32:o.y,a33:1}}e.extract=function(o,e){for(var r,s,a=function(o,e,r,t){var s=c(o,e,r,t);return{a11:s.a22*s.a33-s.a23*s.a32,a12:s.a13*s.a32-s.a12*s.a33,a13:s.a12*s.a23-s.a13*s.a22,a21:s.a23*s.a31-s.a21*s.a33,a22:s.a11*s.a33-s.a13*s.a31,a23:s.a13*s.a21-s.a11*s.a23,a31:s.a21*s.a32-s.a22*s.a31,a32:s.a12*s.a31-s.a11*s.a32,a33:s.a11*s.a22-s.a12*s.a21}}({x:3.5,y:3.5},{x:e.dimension-3.5,y:3.5},{x:e.dimension-6.5,y:e.dimension-6.5},{x:3.5,y:e.dimension-3.5}),n=c(e.topLeft,e.topRight,e.alignmentPattern,e.bottomLeft),d=(s=a,{a11:(r=n).a11*s.a11+r.a21*s.a12+r.a31*s.a13,a12:r.a12*s.a11+r.a22*s.a12+r.a32*s.a13,a13:r.a13*s.a11+r.a23*s.a12+r.a33*s.a13,a21:r.a11*s.a21+r.a21*s.a22+r.a31*s.a23,a22:r.a12*s.a21+r.a22*s.a22+r.a32*s.a23,a23:r.a13*s.a21+r.a23*s.a22+r.a33*s.a23,a31:r.a11*s.a31+r.a21*s.a32+r.a31*s.a33,a32:r.a12*s.a31+r.a22*s.a32+r.a32*s.a33,a33:r.a13*s.a31+r.a23*s.a32+r.a33*s.a33}),l=t.BitMatrix.createEmpty(e.dimension,e.dimension),i=function(o,e){var r=d.a13*o+d.a23*e+d.a33;return{x:(d.a11*o+d.a21*e+d.a31)/r,y:(d.a12*o+d.a22*e+d.a32)/r}},B=0;B<e.dimension;B++)for(var k=0;k<e.dimension;k++){var u=i(k+.5,B+.5);l.set(k,B,o.get(Math.floor(u.x),Math.floor(u.y)))}return{matrix:l,mappingFunction:i}}},function(o,e,r){"use strict";Object.defineProperty(e,"__esModule",{value:!0});var t=function(o,e){return Math.sqrt(Math.pow(e.x-o.x,2)+Math.pow(e.y-o.y,2))};function c(o){return o.reduce(function(o,e){return o+e})}function s(o,e,r,c){var s,a,n,d,l=[{x:Math.floor(o.x),y:Math.floor(o.y)}],i=Math.abs(e.y-o.y)>Math.abs(e.x-o.x);i?(s=Math.floor(o.y),a=Math.floor(o.x),n=Math.floor(e.y),d=Math.floor(e.x)):(s=Math.floor(o.x),a=Math.floor(o.y),n=Math.floor(e.x),d=Math.floor(e.y));for(var B=Math.abs(n-s),k=Math.abs(d-a),u=Math.floor(-B/2),C=s<n?1:-1,m=a<d?1:-1,f=!0,w=s,P=a;w!==n+C;w+=C){var v=i?P:w,h=i?w:P;if(r.get(v,h)!==f&&(f=!f,l.push({x:v,y:h}),l.length===c+1))break;if((u+=k)>0){if(P===d)break;P+=m,u-=B}}for(var y=[],p=0;p<c;p++)l[p]&&l[p+1]?y.push(t(l[p],l[p+1])):y.push(0);return y}function a(o,e,r,t){var c,a=e.y-o.y,n=e.x-o.x,d=s(o,e,r,Math.ceil(t/2)),l=s(o,{x:o.x-n,y:o.y-a},r,Math.ceil(t/2)),i=d.shift()+l.shift()-1;return(c=l.concat(i)).concat.apply(c,d)}function n(o,e){var r=c(o)/c(e),t=0;return e.forEach(function(e,c){t+=Math.pow(o[c]-e*r,2)}),{averageSize:r,error:t}}function d(o,e,r){try{var t=a(o,{x:-1,y:o.y},r,e.length),c=a(o,{x:o.x,y:-1},r,e.length),s=a(o,{x:Math.max(0,o.x-o.y)-1,y:Math.max(0,o.y-o.x)-1},r,e.length),d=a(o,{x:Math.min(r.width,o.x+o.y)+1,y:Math.min(r.height,o.y+o.x)+1},r,e.length),l=n(t,e),i=n(c,e),B=n(s,e),k=n(d,e),u=Math.sqrt(l.error*l.error+i.error*i.error+B.error*B.error+k.error*k.error),C=(l.averageSize+i.averageSize+B.averageSize+k.averageSize)/4;return u+(Math.pow(l.averageSize-C,2)+Math.pow(i.averageSize-C,2)+Math.pow(B.averageSize-C,2)+Math.pow(k.averageSize-C,2))/C}catch(o){return 1/0}}function l(o,e){for(var r=Math.round(e.x);o.get(r,Math.round(e.y));)r--;for(var t=Math.round(e.x);o.get(t,Math.round(e.y));)t++;for(var c=(r+t)/2,s=Math.round(e.y);o.get(Math.round(c),s);)s--;for(var a=Math.round(e.y);o.get(Math.round(c),a);)a++;return{x:c,y:(s+a)/2}}function i(o,e,r,s,n){var l,i,B;try{l=function(o,e,r,s){var n=(c(a(o,r,s,5))/7+c(a(o,e,s,5))/7+c(a(r,o,s,5))/7+c(a(e,o,s,5))/7)/4;if(n<1)throw new Error("Invalid module size");var d=Math.round(t(o,e)/n),l=Math.round(t(o,r)/n),i=Math.floor((d+l)/2)+7;switch(i%4){case 0:i++;break;case 2:i--}return{dimension:i,moduleSize:n}}(s,r,n,o),i=l.dimension,B=l.moduleSize}catch(o){return null}var k=r.x-s.x+n.x,u=r.y-s.y+n.y,C=(t(s,n)+t(s,r))/2/B,m=1-3/C,f={x:s.x+m*(k-s.x),y:s.y+m*(u-s.y)},w=e.map(function(e){var r=(e.top.startX+e.top.endX+e.bottom.startX+e.bottom.endX)/4,s=(e.top.y+e.bottom.y+1)/2;if(o.get(Math.floor(r),Math.floor(s))){var a=[e.top.endX-e.top.startX,e.bottom.endX-e.bottom.startX,e.bottom.y-e.top.y+1];c(a);return{x:r,y:s,score:d({x:Math.floor(r),y:Math.floor(s)},[1,1,1],o)+t({x:r,y:s},f)}}}).filter(function(o){return!!o}).sort(function(o,e){return o.score-e.score});return{alignmentPattern:C>=15&&w.length?w[0]:f,dimension:i}}e.locate=function(o){for(var e=[],r=[],s=[],a=[],n=function(t){for(var n=0,d=!1,l=[0,0,0,0,0],i=function(e){var s=o.get(e,t);if(s===d)n++;else{l=[l[1],l[2],l[3],l[4],n],n=1,d=s;var i=c(l)/7,B=Math.abs(l[0]-i)<i&&Math.abs(l[1]-i)<i&&Math.abs(l[2]-3*i)<3*i&&Math.abs(l[3]-i)<i&&Math.abs(l[4]-i)<i&&!s,k=c(l.slice(-3))/3,u=Math.abs(l[2]-k)<k&&Math.abs(l[3]-k)<k&&Math.abs(l[4]-k)<k&&s;if(B){var C=e-l[3]-l[4],m=C-l[2],f={startX:m,endX:C,y:t};(w=r.filter(function(o){return m>=o.bottom.startX&&m<=o.bottom.endX||C>=o.bottom.startX&&m<=o.bottom.endX||m<=o.bottom.startX&&C>=o.bottom.endX&&l[2]/(o.bottom.endX-o.bottom.startX)<1.5&&l[2]/(o.bottom.endX-o.bottom.startX)>.5})).length>0?w[0].bottom=f:r.push({top:f,bottom:f})}if(u){var w,P=e-l[4],v=P-l[3];f={startX:v,y:t,endX:P};(w=a.filter(function(o){return v>=o.bottom.startX&&v<=o.bottom.endX||P>=o.bottom.startX&&v<=o.bottom.endX||v<=o.bottom.startX&&P>=o.bottom.endX&&l[2]/(o.bottom.endX-o.bottom.startX)<1.5&&l[2]/(o.bottom.endX-o.bottom.startX)>.5})).length>0?w[0].bottom=f:a.push({top:f,bottom:f})}}},B=-1;B<=o.width;B++)i(B);e.push.apply(e,r.filter(function(o){return o.bottom.y!==t&&o.bottom.y-o.top.y>=2})),r=r.filter(function(o){return o.bottom.y===t}),s.push.apply(s,a.filter(function(o){return o.bottom.y!==t})),a=a.filter(function(o){return o.bottom.y===t})},B=0;B<=o.height;B++)n(B);e.push.apply(e,r.filter(function(o){return o.bottom.y-o.top.y>=2})),s.push.apply(s,a);var k=e.filter(function(o){return o.bottom.y-o.top.y>=2}).map(function(e){var r=(e.top.startX+e.top.endX+e.bottom.startX+e.bottom.endX)/4,t=(e.top.y+e.bottom.y+1)/2;if(o.get(Math.round(r),Math.round(t))){var s=[e.top.endX-e.top.startX,e.bottom.endX-e.bottom.startX,e.bottom.y-e.top.y+1],a=c(s)/s.length;return{score:d({x:Math.round(r),y:Math.round(t)},[1,1,3,1,1],o),x:r,y:t,size:a}}}).filter(function(o){return!!o}).sort(function(o,e){return o.score-e.score}).map(function(o,e,r){if(e>4)return null;var t=r.filter(function(o,r){return e!==r}).map(function(e){return{x:e.x,y:e.y,score:e.score+Math.pow(e.size-o.size,2)/o.size,size:e.size}}).sort(function(o,e){return o.score-e.score});if(t.length<2)return null;var c=o.score+t[0].score+t[1].score;return{points:[o].concat(t.slice(0,2)),score:c}}).filter(function(o){return!!o}).sort(function(o,e){return o.score-e.score});if(0===k.length)return null;var u=function(o,e,r){var c,s,a,n,d,l,i,B=t(o,e),k=t(e,r),u=t(o,r);return k>=B&&k>=u?(d=(c=[e,o,r])[0],l=c[1],i=c[2]):u>=k&&u>=B?(d=(s=[o,e,r])[0],l=s[1],i=s[2]):(d=(a=[o,r,e])[0],l=a[1],i=a[2]),(i.x-l.x)*(d.y-l.y)-(i.y-l.y)*(d.x-l.x)<0&&(d=(n=[i,d])[0],i=n[1]),{bottomLeft:d,topLeft:l,topRight:i}}(k[0].points[0],k[0].points[1],k[0].points[2]),C=u.topRight,m=u.topLeft,f=u.bottomLeft,w=i(o,s,C,m,f),P=[];w&&P.push({alignmentPattern:{x:w.alignmentPattern.x,y:w.alignmentPattern.y},bottomLeft:{x:f.x,y:f.y},dimension:w.dimension,topLeft:{x:m.x,y:m.y},topRight:{x:C.x,y:C.y}});var v=l(o,C),h=l(o,m),y=l(o,f),p=i(o,s,v,h,y);return p&&P.push({alignmentPattern:{x:p.alignmentPattern.x,y:p.alignmentPattern.y},bottomLeft:{x:y.x,y:y.y},topLeft:{x:h.x,y:h.y},topRight:{x:v.x,y:v.y},dimension:p.dimension}),0===P.length?null:P}}]).default});

var QrState={size:640,type:'url',blob:null};
var QR_TYPES=[
 {v:'url',n:'网址',fields:[['url','网址','例：www.baidu.com，不用写 https://','url']]},
 {v:'text',n:'文字',fields:[['text','文字','扫码后显示的文字','area']]},
 {v:'tel',n:'电话',fields:[['tel','电话号码','例：13800138000','tel']]},
 {v:'sms',n:'短信',fields:[['tel','电话号码','例：13800138000','tel'],['msg','短信内容','扫码后自动填好的短信，可不填','area']]},
 {v:'mail',n:'邮件',fields:[['email','邮箱','例：name@example.com','email'],['subject','主题','可不填','text'],['body','正文','可不填','area']]},
 {v:'wifi',n:'Wi-Fi',fields:[['ssid','Wi-Fi 名称','例：家里WiFi','text'],['pass','Wi-Fi 密码','没有密码就空着','text']]},
 {v:'card',n:'名片',fields:[['name','姓名','例：张三','text'],['tel','电话','例：13800138000','tel'],['org','单位','可不填','text'],['email','邮箱','可不填','email']]}
];
function qrRenderFields(){
  var t=QR_TYPES.filter(function(x){return x.v===QrState.type;})[0];
  $('qr-fields').innerHTML=t.fields.map(function(f){
    var input=f[3]==='area'
      ?'<textarea id="qr-f-'+f[0]+'" placeholder="'+f[2]+'"></textarea>'
      :'<input id="qr-f-'+f[0]+'" type="'+f[3]+'" placeholder="'+f[2]+'" autocomplete="off">';
    return '<div class="form-row"><label>'+f[1]+'</label>'+input+'</div>';
  }).join('');
}
chipGroup('qr-type',QR_TYPES,QrState.type,function(v){QrState.type=v;qrRenderFields();});
qrRenderFields();
chipGroup('qr-size',[{v:420,n:'小'},{v:640,n:'中'},{v:1024,n:'大'}],QrState.size,function(v){QrState.size=v;});
function qrVal(k){var el=$('qr-f-'+k);return el?el.value.trim():'';}
function qrPhone(s){return s.replace(/[\s\-()]/g,'');}
function qrWifiEsc(s){return s.replace(/([\\;,:"])/g,'\\$1');}
function qrVcardEsc(s){return s.replace(/\\/g,'\\\\').replace(/;/g,'\\;').replace(/,/g,'\\,').replace(/\n/g,'\\n');}
function qrPayload(){
  var t=QrState.type;
  if(t==='url'){
    var u=qrVal('url');if(!u)throw new Error('先填网址');
    u=u.replace(/\s+/g,'');
    if(!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(u))u='https://'+u;
    return u;
  }
  if(t==='text'){var x=$('qr-f-text').value;if(!x.trim())throw new Error('先填文字');return x;}
  if(t==='tel'){var p=qrPhone(qrVal('tel'));if(!p)throw new Error('先填电话号码');return 'tel:'+p;}
  if(t==='sms'){var p2=qrPhone(qrVal('tel'));if(!p2)throw new Error('先填电话号码');return 'SMSTO:'+p2+':'+qrVal('msg');}
  if(t==='mail'){
    var e=qrVal('email');if(!e)throw new Error('先填邮箱');
    var q=[];if(qrVal('subject'))q.push('subject='+encodeURIComponent(qrVal('subject')));
    if(qrVal('body'))q.push('body='+encodeURIComponent(qrVal('body')));
    return 'mailto:'+e+(q.length?'?'+q.join('&'):'');
  }
  if(t==='wifi'){
    var ssid=qrVal('ssid');if(!ssid)throw new Error('先填 Wi-Fi 名称');
    var pass=$('qr-f-pass').value;
    return pass?'WIFI:T:WPA;S:'+qrWifiEsc(ssid)+';P:'+qrWifiEsc(pass)+';;'
               :'WIFI:T:nopass;S:'+qrWifiEsc(ssid)+';;';
  }
  if(t==='card'){
    var name=qrVal('name');if(!name)throw new Error('先填姓名');
    var lines=['BEGIN:VCARD','VERSION:3.0','N:'+qrVcardEsc(name)+';;;;','FN:'+qrVcardEsc(name)];
    if(qrVal('org'))lines.push('ORG:'+qrVcardEsc(qrVal('org')));
    if(qrVal('tel'))lines.push('TEL;TYPE=CELL:'+qrPhone(qrVal('tel')));
    if(qrVal('email'))lines.push('EMAIL:'+qrVal('email'));
    lines.push('END:VCARD');
    return lines.join('\r\n');
  }
  throw new Error('先选类型');
}
$('btn-qr-make').onclick=async function(){
  var payload;
  try{payload=qrPayload();}catch(e){toast(e.message);$('qr-status').textContent=e.message;return;}
  try{
    qrcode.stringToBytes=qrcode.stringToBytesFuncs['UTF-8'];
    var qr=qrcode(0,'M');qr.addData(payload);qr.make();
    var count=qr.getModuleCount(),quiet=4,total=count+quiet*2;
    var cell=Math.max(1,Math.floor(QrState.size/total)),size=cell*total;
    var canvas=$('qr-canvas');canvas.width=size;canvas.height=size;
    var ctx=canvas.getContext('2d');ctx.fillStyle='#FFFFFF';ctx.fillRect(0,0,size,size);ctx.fillStyle='#000000';
    for(var y=0;y<count;y++)for(var x=0;x<count;x++)if(qr.isDark(y,x))
      ctx.fillRect((x+quiet)*cell,(y+quiet)*cell,cell,cell);
    QrState.blob=await canvasBlob(canvas,'image/png');
    $('qr-img').src=canvas.toDataURL('image/png');
    $('qr-out').style.display='block';
    /* 自检：回读画布，扫得出来才算生成成功 */
    $('qr-decoded').textContent='正在自检能不能扫出来…';
    var id=ctx.getImageData(0,0,size,size);
    var found=window.jsQR?jsQR(id.data,size,size,{inversionAttempts:'dontInvert'}):null;
    if(found&&found.data===payload){
      $('qr-decoded').textContent='自检通过，扫出来是：\n'+found.data;
      $('qr-status').textContent='二维码已生成并自检通过，可长按保存或点保存 PNG。';
    }else if(found){
      $('qr-decoded').textContent='自检扫出的内容和填的不一致：\n'+found.data;
      $('qr-status').textContent='自检没通过，先别用，检查内容再生成一次。';toast('自检没通过');
    }else{
      $('qr-decoded').textContent='自检没扫出来，内容可能太长。换大一号尺寸或缩短内容再生成。';
      $('qr-status').textContent='自检失败：这张码可能扫不出来，先别发。';toast('自检失败');
    }
  }catch(e){
    if($('qr-out').style.display==='block'&&QrState.blob){
      $('qr-decoded').textContent='二维码已生成，但自检出错，没法验证能不能扫。再生成一次试试。';
      $('qr-status').textContent='已生成，未自检（自检出错）。';
    }else{$('qr-status').textContent='生成失败：'+e.message;toast('生成失败，内容可能太长');}
  }
};
$('qr-download').onclick=function(){if(QrState.blob)saveBlob(QrState.blob,'二维码.png');};
$('qr-input').onchange=async function(e){
  var f=e.target.files&&e.target.files[0];e.target.value='';if(!f)return;
  try{
    $('qr-status').textContent='正在识别…';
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
   CAD 图纸 DXF 查看与转换（纯前端本地解析，无依赖）
   支持 LINE / LWPOLYLINE / POLYLINE / CIRCLE / ARC / ELLIPSE / SPLINE /
   TEXT / MTEXT / INSERT 图块 / POINT / SOLID / 3DFACE / LEADER / DIMENSION 图块
   ========================================================================= */
var DXF = { prims: [], bounds: null, name: '', stats: null, s: 1, tx: 0, ty: 0, svgW: 0, svgH: 0 };

var ACI = {1:'#e03131',2:'#d4a017',3:'#2f9e44',4:'#1098ad',5:'#1971c2',6:'#c2255c',7:'#111418',8:'#868e96',9:'#ced4da',
  250:'#343a40',251:'#495057',252:'#868e96',253:'#adb5bd',254:'#dee2e6',255:'#f1f3f5'};
function dxfColor(idx, trueColor, layerColor) {
  if (trueColor != null && trueColor > 0) {
    var r = (trueColor >> 16) & 255, g = (trueColor >> 8) & 255, b = trueColor & 255;
    if (r > 235 && g > 235 && b > 235) return '#111418';
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }
  if (idx == null || idx === 256 || idx === 0) idx = layerColor;
  if (idx == null) return '#111418';
  idx = Math.abs(idx);
  if (ACI[idx]) return ACI[idx];
  return 'hsl(' + ((idx * 137) % 360) + ',65%,42%)';
}
function dxfPairs(text) {
  var lines = text.split(/\r\n|\r|\n/), pairs = [];
  for (var i = 0; i + 1 < lines.length; i += 2) {
    var code = parseInt(lines[i].trim(), 10);
    if (isNaN(code)) { i -= 1; continue; }
    pairs.push([code, lines[i + 1].replace(/\s+$/, '')]);
  }
  return pairs;
}
/* 把 pairs 切成实体流：[{type, pairs:[[code,val]...], map:{code:[val...]}}]，按 SECTION 分组 */
function dxfSections(pairs) {
  var sections = {}, cur = null, ent = null;
  function flush() { if (ent && cur) { (sections[cur] = sections[cur] || []).push(ent); } ent = null; }
  for (var i = 0; i < pairs.length; i++) {
    var code = pairs[i][0], val = pairs[i][1];
    if (code === 0) {
      flush();
      if (val === 'SECTION') {
        var nm = (pairs[i + 1] && pairs[i + 1][0] === 2) ? pairs[i + 1][1].trim() : '';
        cur = nm; i += 1; continue;
      }
      if (val === 'ENDSEC' || val === 'EOF') { cur = null; continue; }
      ent = { type: val.trim(), pairs: [], map: {} };
      continue;
    }
    if (ent) {
      ent.pairs.push([code, val]);
      (ent.map[code] = ent.map[code] || []).push(val);
    }
  }
  flush();
  return sections;
}
function dxfNum(ent, code, dft) {
  var v = ent.map[code];
  if (!v || v[0] === undefined) return dft;
  var n = parseFloat(v[0]);
  return isNaN(n) ? dft : n;
}
function dxfStr(ent, code, dft) {
  var v = ent.map[code];
  return (v && v[0] !== undefined) ? v[0] : (dft || '');
}
/* 按顺序取顶点序列（10/20 配对，42 为凸度 bulge） */
function dxfVertices(ent) {
  var pts = [], cur = null;
  ent.pairs.forEach(function (pr) {
    if (pr[0] === 10) { cur = { x: parseFloat(pr[1]) || 0, y: 0, bulge: 0 }; pts.push(cur); }
    else if (pr[0] === 20 && cur) cur.y = parseFloat(pr[1]) || 0;
    else if (pr[0] === 42 && cur) cur.bulge = parseFloat(pr[1]) || 0;
  });
  return pts;
}
function dxfBulgePts(p1, p2, bulge, out) {
  if (!bulge) { out.push([p2.x, p2.y]); return; }
  var dx = p2.x - p1.x, dy = p2.y - p1.y, chord = Math.hypot(dx, dy);
  if (!chord) return;
  var theta = 4 * Math.atan(bulge);
  var r = chord / (2 * Math.sin(Math.abs(theta) / 2));
  var mx = (p1.x + p2.x) / 2, my = (p1.y + p2.y) / 2;
  var d = Math.sqrt(Math.max(0, r * r - chord * chord / 4));
  var ux = -dy / chord, uy = dx / chord;
  var sign = bulge > 0 ? 1 : -1;
  var cx = mx + sign * ux * d * (Math.abs(theta) > Math.PI ? -1 : 1);
  var cy = my + sign * uy * d * (Math.abs(theta) > Math.PI ? -1 : 1);
  var a1 = Math.atan2(p1.y - cy, p1.x - cx), a2 = Math.atan2(p2.y - cy, p2.x - cx);
  var sweep = theta;
  var steps = Math.max(4, Math.min(48, Math.round(Math.abs(sweep) / (Math.PI / 24))));
  for (var i = 1; i <= steps; i++) {
    var a = a1 + sweep * i / steps;
    out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
}
function dxfCleanText(s) {
  return String(s || '')
    .replace(/\\U\+([0-9A-Fa-f]{4})/g, function (m, h) { return String.fromCharCode(parseInt(h, 16)); })
    .replace(/%%[cCdD]/g, 'ø').replace(/%%[pP]/g, '±').replace(/%%[oOuU]/g, '')
    .replace(/\\P/g, '\n').replace(/\\~/g, ' ')
    .replace(/\{\\[^;{}]*;/g, '').replace(/[{}]/g, '')
    .replace(/\\[A-Za-z][^;\\]*;/g, '').replace(/\\\\/g, '\\');
}

function dxfParse(text) {
  var pairs = dxfPairs(text);
  var sections = dxfSections(pairs);
  var layers = {};
  (sections.TABLES || []).forEach(function (e) {
    if (e.type === 'LAYER') {
      var nm = dxfStr(e, 2, '0');
      layers[nm] = { color: dxfNum(e, 62, 7), off: dxfNum(e, 62, 7) < 0 || (dxfNum(e, 70, 0) & 1) === 1 };
    }
  });
  var blocks = {}, curBlock = null;
  (sections.BLOCKS || []).forEach(function (e) {
    if (e.type === 'BLOCK') {
      curBlock = { name: dxfStr(e, 2, '') || dxfStr(e, 3, ''), base: [dxfNum(e, 10, 0), dxfNum(e, 20, 0)], ents: [] };
      blocks[curBlock.name] = curBlock;
    } else if (e.type === 'ENDBLK') { curBlock = null; }
    else if (curBlock) curBlock.ents.push(e);
  });

  var prims = [], unsupported = {}, entCount = 0;
  var IDENT = [1, 0, 0, 1, 0, 0];
  function xf(m, x, y) { return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; }
  function compose(m, tx, ty, rotDeg, sx, sy) {
    var r = (rotDeg || 0) * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
    var local = [c * sx, s * sx, -s * sy, c * sy, tx, ty];
    return [
      m[0] * local[0] + m[2] * local[1],
      m[1] * local[0] + m[3] * local[1],
      m[0] * local[2] + m[2] * local[3],
      m[1] * local[2] + m[3] * local[3],
      m[0] * local[4] + m[2] * local[5] + m[4],
      m[1] * local[4] + m[3] * local[5] + m[5]
    ];
  }
  function colorOf(e) {
    var layer = layers[dxfStr(e, 8, '0')] || {};
    return dxfColor(e.map[62] ? dxfNum(e, 62, null) : null,
      e.map[420] ? dxfNum(e, 420, null) : null, layer.color);
  }
  function layerOff(e) { var l = layers[dxfStr(e, 8, '0')]; return !!(l && l.off); }
  function addPath(pts, m, color, closed, fill) {
    if (pts.length < 2 && !fill) return;
    prims.push({ kind: 'path', pts: pts.map(function (p) { return xf(m, p[0], p[1]); }),
      color: color, closed: !!closed, fill: !!fill });
  }
  function arcPts(cx, cy, r, a1, a2) {
    var sweep = a2 - a1;
    while (sweep <= 0) sweep += Math.PI * 2;
    var steps = Math.max(6, Math.min(96, Math.round(sweep / (Math.PI / 36)))), pts = [];
    for (var i = 0; i <= steps; i++) {
      var a = a1 + sweep * i / steps;
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
    return pts;
  }

  function walk(ents, m, depth) {
    for (var i = 0; i < ents.length; i++) {
      var e = ents[i];
      if (depth === 0) entCount++;
      if (layerOff(e) && e.type !== 'INSERT') continue;
      var color = colorOf(e);
      switch (e.type) {
        case 'LINE':
          addPath([[dxfNum(e, 10, 0), dxfNum(e, 20, 0)], [dxfNum(e, 11, 0), dxfNum(e, 21, 0)]], m, color);
          break;
        case 'LWPOLYLINE': {
          var vs = dxfVertices(e), closed = (dxfNum(e, 70, 0) & 1) === 1, pts = [];
          if (vs.length) {
            pts.push([vs[0].x, vs[0].y]);
            for (var j = 1; j < vs.length; j++) dxfBulgePts(vs[j - 1], vs[j], vs[j - 1].bulge, pts);
            if (closed && vs.length > 1) dxfBulgePts(vs[vs.length - 1], vs[0], vs[vs.length - 1].bulge, pts);
          }
          addPath(pts, m, color, closed);
          break;
        }
        case 'POLYLINE': {
          var pclosed = (dxfNum(e, 70, 0) & 1) === 1, vlist = [];
          while (i + 1 < ents.length && ents[i + 1].type === 'VERTEX') {
            i++;
            vlist.push({ x: dxfNum(ents[i], 10, 0), y: dxfNum(ents[i], 20, 0), bulge: dxfNum(ents[i], 42, 0) });
          }
          if (i + 1 < ents.length && ents[i + 1].type === 'SEQEND') i++;
          var ppts = [];
          if (vlist.length) {
            ppts.push([vlist[0].x, vlist[0].y]);
            for (var k = 1; k < vlist.length; k++) dxfBulgePts(vlist[k - 1], vlist[k], vlist[k - 1].bulge, ppts);
            if (pclosed && vlist.length > 1) dxfBulgePts(vlist[vlist.length - 1], vlist[0], vlist[vlist.length - 1].bulge, ppts);
          }
          addPath(ppts, m, color, pclosed);
          break;
        }
        case 'CIRCLE':
          addPath(arcPts(dxfNum(e, 10, 0), dxfNum(e, 20, 0), dxfNum(e, 40, 0), 0, Math.PI * 2), m, color, true);
          break;
        case 'ARC':
          addPath(arcPts(dxfNum(e, 10, 0), dxfNum(e, 20, 0), dxfNum(e, 40, 0),
            dxfNum(e, 50, 0) * Math.PI / 180, dxfNum(e, 51, 0) * Math.PI / 180), m, color);
          break;
        case 'ELLIPSE': {
          var cx = dxfNum(e, 10, 0), cy = dxfNum(e, 20, 0);
          var mx = dxfNum(e, 11, 0), my = dxfNum(e, 21, 0), ratio = dxfNum(e, 40, 1);
          var a1 = dxfNum(e, 41, 0), a2 = dxfNum(e, 42, Math.PI * 2);
          var sweep = a2 - a1; while (sweep <= 0) sweep += Math.PI * 2;
          var epts = [], esteps = 72;
          for (var q = 0; q <= esteps; q++) {
            var t = a1 + sweep * q / esteps;
            epts.push([cx + mx * Math.cos(t) - my * ratio * Math.sin(t),
                       cy + mx * ratio * Math.sin(t) + my * Math.cos(t)]);
          }
          addPath(epts, m, color, sweep >= Math.PI * 2 - 0.01);
          break;
        }
        case 'SPLINE': {
          var fit = [], ctrl = [];
          e.pairs.forEach(function (pr) {
            if (pr[0] === 11) fit.push({ x: parseFloat(pr[1]) || 0, y: 0 });
            else if (pr[0] === 21 && fit.length) fit[fit.length - 1].y = parseFloat(pr[1]) || 0;
            else if (pr[0] === 10) ctrl.push({ x: parseFloat(pr[1]) || 0, y: 0 });
            else if (pr[0] === 20 && ctrl.length) ctrl[ctrl.length - 1].y = parseFloat(pr[1]) || 0;
          });
          var src = fit.length >= 2 ? fit : ctrl;
          var spts = src.map(function (p) { return [p.x, p.y]; });
          if (fit.length < 2 && spts.length > 2) { /* 控制点 Chaikin 平滑两轮 */
            for (var it = 0; it < 2; it++) {
              var np = [spts[0]];
              for (var w = 0; w < spts.length - 1; w++) {
                np.push([spts[w][0] * 0.75 + spts[w + 1][0] * 0.25, spts[w][1] * 0.75 + spts[w + 1][1] * 0.25]);
                np.push([spts[w][0] * 0.25 + spts[w + 1][0] * 0.75, spts[w][1] * 0.25 + spts[w + 1][1] * 0.75]);
              }
              np.push(spts[spts.length - 1]); spts = np;
            }
          }
          addPath(spts, m, color, (dxfNum(e, 70, 0) & 1) === 1);
          break;
        }
        case 'POINT':
          prims.push({ kind: 'point', p: xf(m, dxfNum(e, 10, 0), dxfNum(e, 20, 0)), color: color });
          break;
        case 'SOLID': case '3DFACE': {
          var sp = [[dxfNum(e, 10, 0), dxfNum(e, 20, 0)], [dxfNum(e, 11, 0), dxfNum(e, 21, 0)],
                    [dxfNum(e, 13, 0), dxfNum(e, 23, 0)], [dxfNum(e, 12, 0), dxfNum(e, 22, 0)]];
          addPath(sp, m, color, true, true);
          break;
        }
        case 'LEADER': case 'MLINE': {
          var lv = dxfVertices(e);
          addPath(lv.map(function (p) { return [p.x, p.y]; }), m, color);
          break;
        }
        case 'TEXT': case 'ATTRIB': case 'ATTDEF': {
          var halign = dxfNum(e, 72, 0);
          var tx = (halign > 0 && e.map[11]) ? dxfNum(e, 11, 0) : dxfNum(e, 10, 0);
          var ty = (halign > 0 && e.map[21]) ? dxfNum(e, 21, 0) : dxfNum(e, 20, 0);
          var tp = xf(m, tx, ty);
          var tscale = Math.hypot(m[0], m[1]) || 1;
          prims.push({ kind: 'text', p: tp, h: Math.abs(dxfNum(e, 40, 2.5)) * tscale,
            rot: dxfNum(e, 50, 0) + Math.atan2(m[1], m[0]) * 180 / Math.PI,
            str: dxfCleanText(dxfStr(e, 1, '')), color: color,
            anchor: halign === 1 || halign === 4 ? 'middle' : (halign === 2 ? 'end' : 'start') });
          break;
        }
        case 'MTEXT': {
          var raw = (e.map[3] || []).join('') + dxfStr(e, 1, '');
          var mp = xf(m, dxfNum(e, 10, 0), dxfNum(e, 20, 0));
          var mscale = Math.hypot(m[0], m[1]) || 1;
          var attach = dxfNum(e, 71, 1);
          prims.push({ kind: 'text', p: mp, h: Math.abs(dxfNum(e, 40, 2.5)) * mscale,
            rot: dxfNum(e, 50, 0) + Math.atan2(m[1], m[0]) * 180 / Math.PI,
            str: dxfCleanText(raw), color: color,
            anchor: (attach % 3 === 2) ? 'middle' : (attach % 3 === 0 ? 'end' : 'start') });
          break;
        }
        case 'INSERT': {
          var blk = blocks[dxfStr(e, 2, '')];
          if (blk && depth < 8) {
            var nm = compose(m, dxfNum(e, 10, 0), dxfNum(e, 20, 0), dxfNum(e, 50, 0),
              dxfNum(e, 41, 1) || 1, dxfNum(e, 42, 1) || 1);
            nm = compose(nm, -blk.base[0], -blk.base[1], 0, 1, 1);
            walk(blk.ents, nm, depth + 1);
          } else if (!blk) unsupported['INSERT(缺图块)'] = (unsupported['INSERT(缺图块)'] || 0) + 1;
          break;
        }
        case 'DIMENSION': {
          var dblk = blocks[dxfStr(e, 2, '')];
          if (dblk && depth < 8) walk(dblk.ents, m, depth + 1);
          else unsupported.DIMENSION = (unsupported.DIMENSION || 0) + 1;
          break;
        }
        case 'VERTEX': case 'SEQEND': case 'ENDBLK': case 'BLOCK': break;
        default:
          unsupported[e.type] = (unsupported[e.type] || 0) + 1;
      }
    }
  }
  walk(sections.ENTITIES || [], IDENT, 0);

  var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  prims.forEach(function (p) {
    var pts = p.pts || [p.p];
    pts.forEach(function (q) {
      if (q[0] < minX) minX = q[0]; if (q[0] > maxX) maxX = q[0];
      if (q[1] < minY) minY = q[1]; if (q[1] > maxY) maxY = q[1];
    });
    if (p.kind === 'text') { maxY = Math.max(maxY, p.p[1] + p.h); maxX = Math.max(maxX, p.p[0] + p.h * String(p.str).length * 0.6); }
  });
  if (!isFinite(minX)) throw new Error('图纸里没找到能画的图形（可能全是填充/三维实体，或图层关闭）');
  return { prims: prims, bounds: { minX: minX, minY: minY, maxX: maxX, maxY: maxY },
    stats: { entities: entCount, prims: prims.length, layers: Object.keys(layers).length, unsupported: unsupported } };
}

function dxfSvg(widthPx) {
  var b = DXF.bounds, pad = Math.max(b.maxX - b.minX, b.maxY - b.minY) * 0.03 + 1e-6;
  var W = (b.maxX - b.minX) + pad * 2, H = (b.maxY - b.minY) + pad * 2;
  var diag = Math.hypot(W, H), sw = diag / 900;
  function X(x) { return (x - b.minX + pad).toFixed(3); }
  function Y(y) { return (b.maxY - y + pad).toFixed(3); }
  var out = [];
  var wAttr = widthPx ? ' width="' + widthPx + '" height="' + Math.round(widthPx * H / W) + '"' : '';
  out.push('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W.toFixed(3) + ' ' + H.toFixed(3) + '"' + wAttr + '>');
  out.push('<rect x="0" y="0" width="' + W.toFixed(3) + '" height="' + H.toFixed(3) + '" fill="#ffffff"/>');
  DXF.prims.forEach(function (p) {
    if (p.kind === 'path') {
      var d = p.pts.map(function (q, i) { return (i ? 'L' : 'M') + X(q[0]) + ' ' + Y(q[1]); }).join('') + (p.closed ? 'Z' : '');
      out.push('<path d="' + d + '" fill="' + (p.fill ? p.color : 'none') + '" stroke="' + p.color +
        '" stroke-width="' + sw.toFixed(4) + '" stroke-linejoin="round" stroke-linecap="round"/>');
    } else if (p.kind === 'point') {
      out.push('<circle cx="' + X(p.p[0]) + '" cy="' + Y(p.p[1]) + '" r="' + (diag / 350).toFixed(4) + '" fill="' + p.color + '"/>');
    } else if (p.kind === 'text' && p.str) {
      var lines = String(p.str).split('\n');
      var tspans = lines.map(function (ln, i) {
        return '<tspan x="' + X(p.p[0]) + '" dy="' + (i ? (p.h * 1.25).toFixed(3) : '0') + '">' + xmlEsc(ln) + '</tspan>';
      }).join('');
      out.push('<text x="' + X(p.p[0]) + '" y="' + Y(p.p[1]) + '" font-size="' + p.h.toFixed(3) +
        '" fill="' + p.color + '" text-anchor="' + p.anchor + '" font-family="sans-serif"' +
        (p.rot ? ' transform="rotate(' + (-p.rot).toFixed(2) + ' ' + X(p.p[0]) + ' ' + Y(p.p[1]) + ')"' : '') +
        '>' + tspans + '</text>');
    }
  });
  out.push('</svg>');
  DXF.svgW = W; DXF.svgH = H;
  return out.join('\n');
}

function dxfApplyTransform() {
  $('dxf-wrap').style.transform = 'translate(' + DXF.tx + 'px,' + DXF.ty + 'px) scale(' + DXF.s + ')';
}
function dxfFit() {
  var stage = $('dxf-stage'), wrap = $('dxf-wrap');
  var swd = stage.clientWidth || 340, sh = stage.clientHeight || 360;
  wrap.style.width = swd + 'px';
  var svgH = swd * DXF.svgH / DXF.svgW;
  DXF.s = Math.min(1, sh / svgH);
  DXF.tx = (swd - swd * DXF.s) / 2;
  DXF.ty = (sh - svgH * DXF.s) / 2;
  dxfApplyTransform();
}
function dxfZoom(factor, cx, cy) {
  var stage = $('dxf-stage');
  cx = cx == null ? stage.clientWidth / 2 : cx;
  cy = cy == null ? stage.clientHeight / 2 : cy;
  var ns = Math.max(0.05, Math.min(40, DXF.s * factor));
  DXF.tx = cx - (cx - DXF.tx) * ns / DXF.s;
  DXF.ty = cy - (cy - DXF.ty) * ns / DXF.s;
  DXF.s = ns;
  dxfApplyTransform();
}
function dxfShow(parsed, name) {
  DXF.prims = parsed.prims; DXF.bounds = parsed.bounds; DXF.stats = parsed.stats; DXF.name = name;
  var svg = dxfSvg(0);
  $('dxf-wrap').innerHTML = svg;
  var svgEl = $('dxf-wrap').querySelector('svg');
  svgEl.style.width = '100%'; svgEl.style.height = 'auto'; svgEl.style.display = 'block';
  $('dxf-stage').style.display = 'block';
  $('dxf-zoombar').style.display = 'flex';
  $('dxf-exportbar').style.display = 'flex';
  var b = parsed.bounds, uns = Object.keys(parsed.stats.unsupported);
  var info = '<strong>' + escHtml(name) + '</strong><br>图形 ' + parsed.stats.prims + ' 个 · 实体 ' +
    parsed.stats.entities + ' 个 · 图层 ' + parsed.stats.layers + ' 个 · 范围 ' +
    (b.maxX - b.minX).toFixed(1) + ' × ' + (b.maxY - b.minY).toFixed(1) + '（图纸单位）';
  if (uns.length) info += '<br>未画出的类型：' + escHtml(uns.map(function (k) {
    return k + '×' + parsed.stats.unsupported[k]; }).join('、')) + '（填充/三维等暂不支持，其余照常）';
  var infoEl = $('dxf-info');
  infoEl.innerHTML = info; infoEl.style.display = 'block';
  requestAnimationFrame(dxfFit);
}
function dxfRaster(longSide, type, quality) {
  return new Promise(function (res, rej) {
    var aspect = DXF.svgH / DXF.svgW;
    var w = aspect <= 1 ? longSide : Math.round(longSide / aspect);
    var svg = dxfSvg(w);
    var url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
    var img = new Image();
    img.onload = function () {
      var c = document.createElement('canvas');
      c.width = w; c.height = Math.round(w * aspect);
      var ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      c.toBlob(function (blob) { blob ? res({ blob: blob, w: c.width, h: c.height }) : rej(new Error('导出失败')); }, type, quality);
    };
    img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('图纸渲染失败')); };
    img.src = url;
  });
}
function dxfPdfFromJpeg(jpegBytes, imgW, imgH) {
  var landscape = imgW >= imgH;
  var pageW = landscape ? 841.89 : 595.28, pageH = landscape ? 595.28 : 841.89, margin = 36;
  var scale = Math.min((pageW - margin * 2) / imgW, (pageH - margin * 2) / imgH);
  var dw = imgW * scale, dh = imgH * scale;
  var dx = (pageW - dw) / 2, dy = (pageH - dh) / 2;
  var enc = new TextEncoder();
  var content = 'q ' + dw.toFixed(2) + ' 0 0 ' + dh.toFixed(2) + ' ' + dx.toFixed(2) + ' ' + dy.toFixed(2) + ' cm /Im0 Do Q';
  var objs = [];
  objs[1] = enc.encode('<< /Type /Catalog /Pages 2 0 R >>');
  objs[2] = enc.encode('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  objs[3] = enc.encode('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + pageW + ' ' + pageH +
    '] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>');
  var imgHead = enc.encode('<< /Type /XObject /Subtype /Image /Width ' + imgW + ' /Height ' + imgH +
    ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + jpegBytes.length + ' >>\nstream\n');
  var imgTail = enc.encode('\nendstream');
  var imgObj = new Uint8Array(imgHead.length + jpegBytes.length + imgTail.length);
  imgObj.set(imgHead, 0); imgObj.set(jpegBytes, imgHead.length); imgObj.set(imgTail, imgHead.length + jpegBytes.length);
  objs[4] = imgObj;
  objs[5] = enc.encode('<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream');
  var parts = [enc.encode('%PDF-1.4\n')], offsets = [0], pos = parts[0].length;
  for (var i = 1; i <= 5; i++) {
    offsets[i] = pos;
    var head = enc.encode(i + ' 0 obj\n'), tail = enc.encode('\nendobj\n');
    parts.push(head, objs[i], tail);
    pos += head.length + objs[i].length + tail.length;
  }
  var xrefPos = pos;
  var xref = 'xref\n0 6\n0000000000 65535 f \n';
  for (var j = 1; j <= 5; j++) xref += ('0000000000' + offsets[j]).slice(-10) + ' 00000 n \n';
  xref += 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xrefPos + '\n%%EOF';
  parts.push(enc.encode(xref));
  var total = parts.reduce(function (a, p) { return a + p.length; }, 0);
  var out = new Uint8Array(total), at = 0;
  parts.forEach(function (p) { out.set(p, at); at += p.length; });
  return out;
}
function dxfBaseName() { return (DXF.name || '图纸').replace(/\.dxf$/i, ''); }

$('dxf-input').addEventListener('change', function (ev) {
  var file = ev.target.files && ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  var status = $('dxf-status');
  if (/\.dwg$/i.test(file.name)) {
    status.textContent = '这是 DWG，闭源格式网页打不开。请在 AutoCAD / EPLAN 里另存为 DXF 再选进来。';
    return;
  }
  status.textContent = '正在本地解析 ' + file.name + ' …';
  readFile(file).then(function (buf) {
    var bytes = new Uint8Array(buf);
    var head = '';
    for (var i = 0; i < Math.min(64, bytes.length); i++) head += String.fromCharCode(bytes[i]);
    if (head.indexOf('AutoCAD Binary DXF') >= 0) throw new Error('这是二进制 DXF，请在 CAD 里另存为 ASCII DXF 再试');
    if (/^AC10\d\d/.test(head)) throw new Error('这其实是 DWG 文件改了后缀，请在 CAD 里另存为 DXF');
    var text = new TextDecoder('utf-8').decode(bytes);
    var bad = (text.match(/�/g) || []).length;
    if (bad > 20) { try { text = new TextDecoder('gb18030').decode(bytes); } catch (e) {} }
    var parsed = dxfParse(text);
    dxfShow(parsed, file.name);
    status.textContent = '解析完成，文件没离开这台手机。可缩放看图，或保存 SVG / PNG / PDF。';
  }).catch(function (err) {
    status.textContent = '没打开：' + (err && err.message ? err.message : err);
  });
});
$('dxf-demo').onclick = function () {
  var demo = ['0','SECTION','2','ENTITIES',
    '0','LWPOLYLINE','8','0','90','4','70','1','10','0','20','0','10','120','20','0','10','120','20','80','10','0','20','80',
    '0','CIRCLE','8','0','62','1','10','35','20','40','40','22',
    '0','ARC','8','0','62','5','10','85','20','40','40','18','50','30','51','300',
    '0','LINE','8','0','62','3','10','10','20','10','11','110','21','70',
    '0','TEXT','8','0','10','8','20','86','40','7','1','示例图纸 DXF 查看转换',
    '0','TEXT','8','0','10','18','20','12','40','5','1','圆 R22',
    '0','ENDSEC','0','EOF'].join('\n');
  try {
    dxfShow(dxfParse(demo), '示例图纸.dxf');
    $('dxf-status').textContent = '这是示例图。选你自己的 DXF 文件就能看真图纸。';
  } catch (err) { $('dxf-status').textContent = '示例图生成失败：' + err.message; }
};
$('dxf-zin').onclick = function () { dxfZoom(1.35); };
$('dxf-zout').onclick = function () { dxfZoom(1 / 1.35); };
$('dxf-fit').onclick = dxfFit;
$('dxf-svg').onclick = function () {
  if (!DXF.prims.length) return;
  saveBlob(new Blob([dxfSvg(1600)], { type: 'image/svg+xml;charset=utf-8' }), dxfBaseName() + '.svg');
  toast('SVG 已保存');
};
$('dxf-png').onclick = function () {
  if (!DXF.prims.length) return;
  $('dxf-status').textContent = '正在生成 PNG …';
  dxfRaster(2400, 'image/png').then(function (r) {
    saveBlob(r.blob, dxfBaseName() + '.png');
    $('dxf-status').textContent = 'PNG 已保存（' + r.w + '×' + r.h + '）。';
  }).catch(function (err) { $('dxf-status').textContent = 'PNG 失败：' + err.message; });
};
$('dxf-pdf').onclick = function () {
  if (!DXF.prims.length) return;
  $('dxf-status').textContent = '正在生成 PDF …';
  dxfRaster(2480, 'image/jpeg', 0.92).then(function (r) {
    return r.blob.arrayBuffer().then(function (buf) {
      var pdf = dxfPdfFromJpeg(new Uint8Array(buf), r.w, r.h);
      saveBlob(new Blob([pdf], { type: 'application/pdf' }), dxfBaseName() + '.pdf');
      $('dxf-status').textContent = 'PDF 已保存（A4 ' + (r.w >= r.h ? '横版' : '竖版') + '，图纸铺满一页）。';
    });
  }).catch(function (err) { $('dxf-status').textContent = 'PDF 失败：' + err.message; });
};
/* 查看器手势：单指拖动、双指捏合、滚轮缩放 */
(function () {
  var stage = $('dxf-stage'), pointers = {}, pinchD = 0;
  stage.addEventListener('pointerdown', function (ev) {
    pointers[ev.pointerId] = { x: ev.clientX, y: ev.clientY };
    stage.setPointerCapture(ev.pointerId);
    var ids = Object.keys(pointers);
    if (ids.length === 2) {
      pinchD = Math.hypot(pointers[ids[0]].x - pointers[ids[1]].x, pointers[ids[0]].y - pointers[ids[1]].y);
    }
  });
  stage.addEventListener('pointermove', function (ev) {
    var p = pointers[ev.pointerId];
    if (!p) return;
    var ids = Object.keys(pointers);
    if (ids.length === 1) {
      DXF.tx += ev.clientX - p.x; DXF.ty += ev.clientY - p.y;
      dxfApplyTransform();
    }
    pointers[ev.pointerId] = { x: ev.clientX, y: ev.clientY };
    if (ids.length === 2 && pinchD > 0) {
      var a = pointers[ids[0]], b = pointers[ids[1]];
      var d = Math.hypot(a.x - b.x, a.y - b.y);
      var rect = stage.getBoundingClientRect();
      dxfZoom(d / pinchD, (a.x + b.x) / 2 - rect.left, (a.y + b.y) / 2 - rect.top);
      pinchD = d;
    }
  });
  function up(ev) { delete pointers[ev.pointerId]; pinchD = 0; }
  stage.addEventListener('pointerup', up);
  stage.addEventListener('pointercancel', up);
  stage.addEventListener('wheel', function (ev) {
    ev.preventDefault();
    var rect = stage.getBoundingClientRect();
    dxfZoom(ev.deltaY < 0 ? 1.12 : 1 / 1.12, ev.clientX - rect.left, ev.clientY - rect.top);
  }, { passive: false });
})();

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
