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
  return String(s)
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
function saveBlob(blob, name) { downloadBlob(blob, name); }
function supportsShare(blob, name) {
  try {
    if (!navigator.canShare || !navigator.share) return false;
    return navigator.canShare({ files: [new File([blob], name, { type: blob.type || 'application/octet-stream' })] });
  } catch (e) { return false; }
}
function shareBlob(blob, name) {
  try {
    var f = new File([blob], name, { type: blob.type || 'application/octet-stream' });
    navigator.share({ files: [f], title: name }).catch(function () {});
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
  setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
}
function addDlHint(box, blob, name, isImg) {
  if (!box) return;
  if (!box.querySelector('.dl-hint')) {
    var d = document.createElement('div');
    d.className = 'dl-hint';
    d.textContent = isImg
      ? '长按上面的图可以直接存到相册。'
      : '点了没反应？点右上角 ··· 选“在浏览器中打开”，再点保存。';
    box.appendChild(d);
  }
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
function loadScript(url) {
  if (!LIBS[url]) {
    LIBS[url] = new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = url;
      s.onload = res;
      s.onerror = function () { LIBS[url] = null; rej(new Error('组件加载失败，请检查网络')); };
      document.head.appendChild(s);
    });
  }
  return LIBS[url];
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
  }
  addDlHint(box, blob, name, !!(thumb && blob.type.indexOf('image/') === 0));
  box.classList.add('on');
  setTimeout(function () { try { box.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {} }, 60);
}

/* =========================================================================
   路由
   ========================================================================= */
var VIEWS = ['home', 'word', 'pdf', 'audio', 'image', 'photo', 'erase'];
function show(view) {
  VIEWS.forEach(function (v) { $('view-' + v).classList.toggle('on', v === view); });
  window.scrollTo(0, 0);
  if (view === 'word') renderPreview();
  if (view === 'photo') drawPhoto();
  if (view === 'erase') drawErase();
}
document.querySelectorAll('[data-back]').forEach(function (b) {
  b.addEventListener('click', function () {
    if (b.style.visibility === 'hidden') return;
    show('home');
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
  readFile(f).then(function (buf) {
    var txt = '';
    try { txt = new TextDecoder('utf-8', { fatal: true }).decode(buf); }
    catch (err) { try { txt = new TextDecoder('gbk').decode(buf); } catch (e2) { txt = new TextDecoder('utf-8').decode(buf); } }
    src.value = txt; updateStats(); renderPreview();
    toast('已导入 ' + txt.length + ' 个字符');
    e.target.value = '';
  });
};
var DEMO = '关于加强冬季调车作业安全管理的通知\n一、总体要求\n各班组要充分认识冬季低温、冰雪、雾天对调车作业的不利影响，严格落实作业标准，坚决防止抢钩、抢点、简化作业程序等问题。\n二、重点措施\n（一）强化班前预想。每班作业前，由调车长组织对当班作业计划、天气条件、线路情况进行预想，明确关键环节和互控措施。\n（二）严格作业标准。严格执行“一度停车”和“要道还道”制度，遇冰雪天气适当降低调车速度，加强瞭望，确保信号确认无误。\n三、工作要求\n各班组要将本通知要求传达至每一名作业人员，作业区将结合日常检查进行抽查，对落实不到位的严肃考核。';
$('btn-demo').onclick = function () {
  src.value = DEMO; updateStats(); renderPreview(); toast('已填入示例，可直接改');
};

function copyText(t) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(t).catch(function () {});
    return;
  }
  var ta = document.createElement('textarea');
  ta.value = t; document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); } catch (e) {}
  ta.remove();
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
  copyText(t);
  toast(t + '（已复制）');
};
$('btn-copy').onclick = function () {
  if (!src.value.trim()) { toast('没有可复制的文字'); return; }
  copyText(src.value); toast('全文已复制');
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
      var name = ($('fname').value || '未命名文档').trim().replace(/[\\/:*?"<>|]/g, '_') || '未命名文档';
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

function renderFileList(box, files, onRemove) {
  box.innerHTML = '';
  files.forEach(function (f, i) {
    var row = document.createElement('div');
    row.className = 'frow';
    row.innerHTML = '<span class="idx">' + (i + 1) + '</span><span class="nm">' + escHtml(f.name) + '</span><span class="sz">' + fmtSize(f.size) + '</span>';
    var x = document.createElement('button');
    x.className = 'x'; x.textContent = '×';
    x.onclick = function () { onRemove(i); };
    row.appendChild(x);
    box.appendChild(row);
  });
}

/* 文件读取缓存：同一文件只读一次 */
var fileCache = new Map();
function fileBytes(f) {
  if (!fileCache.has(f)) fileCache.set(f, readFile(f));
  return fileCache.get(f);
}

/* ---- 合并 ---- */
function refreshMergeList() {
  renderFileList($('merge-list'), PdfState.files, function (i) {
    PdfState.files.splice(i, 1);
    refreshMergeList();
  });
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
    await withHint(loadScript(CDN + 'pdf-lib@1.17.1/dist/pdf-lib.min.js'), $('pdf-status'), '首次使用需下载组件');
    var PDFDocument = window.PDFLib.PDFDocument;
    var out = await PDFDocument.create();
    for (var i = 0; i < PdfState.files.length; i++) {
      $('pdf-status').textContent = '合并中 ' + (i + 1) + ' / ' + PdfState.files.length;
      setProg($('pdf-prog'), 5 + (i / PdfState.files.length) * 90);
      var buf = await fileBytes(PdfState.files[i]);
      var doc = await PDFDocument.load(buf, { ignoreEncryption: true });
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
      var a = parseInt(m[1], 10), b = parseInt(m[2], 10);
      for (var i = Math.min(a, b); i <= Math.max(a, b); i++) if (i >= 1 && i <= max) out.push(i - 1);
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
    var srcDoc = await PDFDocument.load(buf, { ignoreEncryption: true });
    var total = srcDoc.getPageCount();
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
    await withHint(loadScript(CDN + 'pdfjs-dist@3.11.174/build/pdf.min.js'), $('pdf-status'), '首次使用需下载组件');
    var pdfjsLib = window.pdfjsLib;
    pdfjsLib.GlobalWorkerOptions.workerSrc = CDN + 'pdfjs-dist@3.11.174/build/pdf.worker.min.js';
    var buf = await fileBytes(PdfState.imgFile);
    var pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise;
    var baseName = PdfState.imgFile.name.replace(/\.pdf$/i, '');
    var zf = [];
    for (var i = 1; i <= pdf.numPages; i++) {
      $('pdf-status').textContent = '渲染第 ' + i + ' / ' + pdf.numPages + ' 页';
      setProg($('pdf-prog'), 6 + (i / pdf.numPages) * 90);
      var page = await pdf.getPage(i);
      var vp = page.getViewport({ scale: PdfState.scale });
      var canvas = document.createElement('canvas');
      canvas.width = Math.floor(vp.width); canvas.height = Math.floor(vp.height);
      var ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      var blob = await new Promise(function (res) { canvas.toBlob(res, 'image/png'); });
      zf.push({ name: baseName + '_第' + i + '页.png', bytes: new Uint8Array(await blob.arrayBuffer()) });
      await new Promise(function (r) { setTimeout(r, 0); });
    }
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
      inner = '<div style="' + bodyCss + '">' + r.value + '</div>';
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
  });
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
    for (var i = 0; i < total; i++) {
      $('pdf-status').textContent = '排版 ' + (i + 1) + ' / ' + total;
      setProg($('pdf-prog'), 4 + (i / total) * 90);
      var obj = await loadImage(ImgPdfState.files[i]);
      var iw = obj.img.naturalWidth, ih = obj.img.naturalHeight;
      var canvas = document.createElement('canvas');
      canvas.width = iw; canvas.height = ih;
      var ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, iw, ih);
      ctx.drawImage(obj.img, 0, 0);
      URL.revokeObjectURL(obj.url);
      var jblob = await new Promise(function (res) { canvas.toBlob(res, 'image/jpeg', 0.85); });
      var jpg = await doc.embedJpg(new Uint8Array(await jblob.arrayBuffer()));
      if (ImgPdfState.size === 'a4') {
        var land = iw > ih;
        var pw = land ? 842 : 595, ph = land ? 595 : 842, pad = 16;
        var page = doc.addPage([pw, ph]);
        var k = Math.min((pw - pad * 2) / iw, (ph - pad * 2) / ih);
        var w = iw * k, h = ih * k;
        page.drawImage(jpg, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
      } else {
        var page2 = doc.addPage([iw * 0.75, ih * 0.75]);
        page2.drawImage(jpg, { x: 0, y: 0, width: iw * 0.75, height: ih * 0.75 });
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
    await withHint(loadScript(CDN + 'pdfjs-dist@3.11.174/build/pdf.min.js'), $('pdf-status'), '首次使用需下载组件');
    var pdfjsLib = window.pdfjsLib;
    pdfjsLib.GlobalWorkerOptions.workerSrc = CDN + 'pdfjs-dist@3.11.174/build/pdf.worker.min.js';
    var buf = await fileBytes(PdfState.textFile);
    var pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise;
    var lines = [];
    for (var i = 1; i <= pdf.numPages; i++) {
      $('pdf-status').textContent = '读取第 ' + i + ' / ' + pdf.numPages + ' 页';
      setProg($('pdf-prog'), 6 + (i / pdf.numPages) * 90);
      var page = await pdf.getPage(i);
      var tc = await page.getTextContent();
      var line = '';
      tc.items.forEach(function (it) {
        line += it.str;
        if (it.hasEOL) { lines.push(line); line = ''; }
      });
      if (line) { lines.push(line); line = ''; }
      await new Promise(function (r) { setTimeout(r, 0); });
    }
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
var AudioState = { file: null, kbps: 128, mono: false };

(function initAudio() {
  var bb = $('opt-bitrate');
  [128, 192, 320].forEach(function (k) {
    var b = document.createElement('button');
    b.className = 'chip' + (AudioState.kbps === k ? ' on' : '');
    b.textContent = k + ' kbps';
    b.onclick = function () {
      AudioState.kbps = k;
      bb.querySelectorAll('.chip').forEach(function (x) { x.classList.toggle('on', x === b); });
    };
    bb.appendChild(b);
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
})();

$('audio-input').onchange = function (e) {
  var f = e.target.files && e.target.files[0];
  if (!f) return;
  AudioState.file = f;
  renderFileList($('audio-list'), [f], function () { AudioState.file = null; $('audio-list').innerHTML = ''; $('btn-audio').disabled = true; });
  $('btn-audio').disabled = false;
  $('audio-result').classList.remove('on');
  $('audio-status').textContent = '';
  e.target.value = '';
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
function floatTo16(f) {
  var out = new Int16Array(f.length);
  for (var i = 0; i < f.length; i++) {
    var v = Math.max(-1, Math.min(1, f[i]));
    out[i] = v < 0 ? v * 0x8000 : v * 0x7FFF;
  }
  return out;
}

$('btn-audio').onclick = async function () {
  if (!AudioState.file) { toast('先选一个音频文件'); return; }
  var btn = this; btn.disabled = true;
  $('audio-result').classList.remove('on');
  setProg($('audio-prog'), 4); $('audio-status').textContent = '正在解码，时长较长时需要等一会儿…';
  try {
    await loadScript(CDN + 'lamejs@1.2.1/lame.min.js');
    var buf = await fileBytes(AudioState.file);
    var Ctx = window.AudioContext || window.webkitAudioContext;
    var ctx = new Ctx();
    var audioBuf = await new Promise(function (res, rej) {
      var p = ctx.decodeAudioData(buf.slice(0));
      if (p && p.then) p.then(res, function () { rej(new Error('这个格式手机解不了')); });
      else ctx.decodeAudioData(buf.slice(0), res, function () { rej(new Error('这个格式手机解不了')); });
    });
    setProg($('audio-prog'), 18);
    var sr = audioBuf.sampleRate > 48000 ? 44100 : audioBuf.sampleRate;
    var L = resample(audioBuf.getChannelData(0), audioBuf.sampleRate, sr);
    var R = audioBuf.numberOfChannels > 1 ? resample(audioBuf.getChannelData(1), audioBuf.sampleRate, sr) : null;
    var mono = AudioState.mono || !R;
    var li = floatTo16(L), ri = mono ? li : floatTo16(R);
    var enc = new window.lamejs.Mp3Encoder(mono ? 1 : 2, sr, AudioState.kbps);
    var block = 1152 * 20, parts = [];
    for (var i = 0; i < li.length; i += block) {
      var lc = li.subarray(i, i + block);
      var rc = ri.subarray(i, i + block);
      var out = mono ? enc.encodeBuffer(lc) : enc.encodeBuffer(lc, rc);
      if (out.length) parts.push(new Int8Array(out));
      if ((i / block) % 12 === 0) {
        setProg($('audio-prog'), 18 + (i / li.length) * 80);
        $('audio-status').textContent = '编码中 ' + Math.round((i / li.length) * 100) + '%';
        await new Promise(function (r) { setTimeout(r, 0); });
      }
    }
    var tail = enc.flush();
    if (tail.length) parts.push(new Int8Array(tail));
    var blob = new Blob(parts, { type: 'audio/mpeg' });
    if (ctx.close) ctx.close();
    setProg($('audio-prog'), 100);
    $('audio-status').textContent = '原文件 ' + fmtSize(AudioState.file.size) + ' → mp3 ' + fmtSize(blob.size);
    var base = AudioState.file.name.replace(/\.[^.]+$/, '');
    showResult($('audio-result'), $('audio-result-title'), $('audio-result-name'), $('audio-result-dl'), blob, base + '.mp3', '转换完成');
  } catch (err) {
    $('audio-status').textContent = '失败：' + err.message;
    toast('转换失败：' + err.message);
  }
  hideProg($('audio-prog')); btn.disabled = false;
};

/* =========================================================================
   图片压缩
   ========================================================================= */
var ImgState = { files: [], maxSide: 1920, quality: 0.8, format: 'image/jpeg' };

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
  [{ v: 'image/jpeg', n: 'JPG' }, { v: 'image/webp', n: 'WEBP' }].forEach(function (o) {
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

function loadImage(file) {
  return new Promise(function (res, rej) {
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () { res({ img: img, url: url }); };
    img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('图片读不了：' + file.name)); };
    img.src = url;
  });
}

$('btn-image').onclick = async function () {
  if (!ImgState.files.length) { toast('先选图片'); return; }
  var btn = this; btn.disabled = true;
  $('img-result').classList.remove('on');
  var total = ImgState.files.length, before = 0, out = [], zipEntries = [];
  setProg($('img-prog'), 2);
  try {
    for (var i = 0; i < total; i++) {
      var f = ImgState.files[i];
      before += f.size;
      $('img-status').textContent = '处理中 ' + (i + 1) + ' / ' + total;
      setProg($('img-prog'), 2 + (i / total) * 94);
      var obj = await loadImage(f);
      var w = obj.img.naturalWidth, h = obj.img.naturalHeight;
      var scale = 1;
      if (ImgState.maxSide > 0 && Math.max(w, h) > ImgState.maxSide) scale = ImgState.maxSide / Math.max(w, h);
      var cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale));
      var canvas = document.createElement('canvas');
      canvas.width = cw; canvas.height = ch;
      var ctx = canvas.getContext('2d');
      if (ImgState.format === 'image/jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cw, ch); }
      ctx.drawImage(obj.img, 0, 0, cw, ch);
      URL.revokeObjectURL(obj.url);
      var blob = await new Promise(function (res) { canvas.toBlob(res, ImgState.format, ImgState.quality); });
      if (!blob) throw new Error('导出失败：' + f.name);
      var ext = ImgState.format === 'image/jpeg' ? '.jpg' : '.webp';
      var nm = f.name.replace(/\.[^.]+$/, '') + ext;
      out.push({ name: nm, size: blob.size });
      zipEntries.push({ name: nm, bytes: new Uint8Array(await blob.arrayBuffer()) });
      await new Promise(function (r) { setTimeout(r, 0); });
    }
    setProg($('img-prog'), 100);
    var after = out.reduce(function (a, b) { return a + b.size; }, 0);
    var blobOut, nameOut;
    if (out.length === 1) {
      blobOut = new Blob([zipEntries[0].bytes], { type: ImgState.format });
      nameOut = out[0].name;
    } else {
      blobOut = new Blob([zipStore(zipEntries)], { type: 'application/zip' });
      nameOut = '压缩图片_' + out.length + '张.zip';
    }
    $('img-status').textContent = fmtSize(before) + ' → ' + fmtSize(after) + '，省了 ' + Math.max(0, Math.round((1 - after / before) * 100)) + '%';
    showResult($('img-result'), $('img-result-title'), $('img-result-name'), $('img-result-dl'), blobOut, nameOut, '压缩完成', out.length === 1);
  } catch (err) {
    $('img-status').textContent = '失败：' + err.message;
    toast('处理失败：' + err.message);
  }
  hideProg($('img-prog')); btn.disabled = false;
};

/* =========================================================================
   证件照
   ========================================================================= */
var SPECS = [
  { k: 'one', n: '一寸', w: 295, h: 413, sheet: 8 },
  { k: 'two', n: '二寸', w: 413, h: 579, sheet: 4 },
  { k: 's2', n: '小二寸', w: 413, h: 531, sheet: 4 },
  { k: 'b1', n: '大一寸', w: 390, h: 567, sheet: 4 },
  { k: 's1', n: '小一寸', w: 260, h: 378, sheet: 8 }
];
var BGS = [
  { k: 'none', n: '原背景', c: null },
  { k: 'white', n: '白底', c: '#FFFFFF' },
  { k: 'blue', n: '蓝底', c: '#438EDB' },
  { k: 'red', n: '红底', c: '#D8362F' },
  { k: 'gray', n: '灰底', c: '#E8E8E8' }
];
var PhotoState = { img: null, spec: 'one', bg: 'none', tol: 34, zoom: 1, ox: 0, oy: 0, W: 0, H: 0 };
function specOf(k) { return SPECS.filter(function (x) { return x.k === k; })[0]; }
function bgOf(k) { return BGS.filter(function (x) { return x.k === k; })[0]; }

/* 从四边向内泛洪，把与边框近似色的像素换成目标色 */
function floodReplace(canvas, tol, hex) {
  var w = canvas.width, h = canvas.height;
  var ctx = canvas.getContext('2d');
  var id = ctx.getImageData(0, 0, w, h), d = id.data;
  var srcPx = new Uint8ClampedArray(d);
  var tr = parseInt(hex.substr(1, 2), 16), tg = parseInt(hex.substr(3, 2), 16), tb = parseInt(hex.substr(5, 2), 16);

  /* 参考色：取画面顶部条带里出现最多的颜色（人像上方一定是背景） */
  var bandH = Math.max(6, Math.round(h * 0.09));
  var buckets = {}, maxN = 0, maxKey = null;
  for (var yy = 0; yy < bandH; yy += 2) {
    for (var xx = 0; xx < w; xx += 2) {
      var ii = (yy * w + xx) * 4;
      var key = (srcPx[ii] >> 4) * 256 + (srcPx[ii + 1] >> 4) * 16 + (srcPx[ii + 2] >> 4);
      var bk = buckets[key];
      if (!bk) { bk = buckets[key] = { n: 0, r: 0, g: 0, b: 0 }; }
      bk.n++; bk.r += srcPx[ii]; bk.g += srcPx[ii + 1]; bk.b += srcPx[ii + 2];
      if (bk.n > maxN) { maxN = bk.n; maxKey = key; }
    }
  }
  var ref = buckets[maxKey];
  var R = ref.r / ref.n, G = ref.g / ref.n, B = ref.b / ref.n;
  var y0 = 0.299 * R + 0.587 * G + 0.114 * B;
  var cb0 = 128 - 0.168736 * R - 0.331264 * G + 0.5 * B;
  var cr0 = 128 + 0.5 * R - 0.418688 * G - 0.081312 * B;

  var t2 = tol * tol;
  var vis = new Uint8Array(w * h);
  var q = new Int32Array(w * h), qh = 0, qt = 0;

  /* 亮度差 + 加重色度差：白墙与肤色亮度接近时靠色度区分，避免把脸吃掉 */
  function push(px, py) {
    var p = py * w + px;
    if (vis[p]) return;
    var i3 = p * 4;
    var r3 = srcPx[i3], g3 = srcPx[i3 + 1], b3 = srcPx[i3 + 2];
    var y1 = 0.299 * r3 + 0.587 * g3 + 0.114 * b3;
    var cb1 = 128 - 0.168736 * r3 - 0.331264 * g3 + 0.5 * b3;
    var cr1 = 128 + 0.5 * r3 - 0.418688 * g3 - 0.081312 * b3;
    var dy = y1 - y0, dcb = cb1 - cb0, dcr = cr1 - cr0;
    if (dy * dy + 6 * (dcb * dcb + dcr * dcr) > t2) return;
    vis[p] = 1;
    d[i3] = tr; d[i3 + 1] = tg; d[i3 + 2] = tb; d[i3 + 3] = 255;
    q[qt++] = p;
  }
  var x, y;
  for (x = 0; x < w; x++) { push(x, 0); push(x, h - 1); }
  for (y = 0; y < h; y++) { push(0, y); push(w - 1, y); }
  while (qh < qt) {
    var p2 = q[qh++], px2 = p2 % w, py2 = (p2 - px2) / w;
    if (px2 > 0) push(px2 - 1, py2);
    if (px2 < w - 1) push(px2 + 1, py2);
    if (py2 > 0) push(px2, py2 - 1);
    if (py2 < h - 1) push(px2, py2 + 1);
  }

  /* 二轮补漏：墙阴影亮度可能差很多，但颜色仍然中性，放宽亮度判据再走一遍 */
  var tolLoose = tol * 1.9, tolChroma = tol * 0.55;
  var q2 = new Int32Array(w * h), qh2 = 0, qt2 = 0, pp;
  for (pp = 0; pp < w * h; pp++) if (vis[pp]) q2[qt2++] = pp;
  while (qh2 < qt2) {
    var pa = q2[qh2++], ax = pa % w, ay = (pa - ax) / w;
    for (var k2 = 0; k2 < 4; k2++) {
      var bx = ax + (k2 === 0 ? -1 : k2 === 1 ? 1 : 0);
      var by = ay + (k2 === 2 ? -1 : k2 === 3 ? 1 : 0);
      if (bx < 0 || by < 0 || bx >= w || by >= h) continue;
      var pb = by * w + bx;
      if (vis[pb]) continue;
      var ib = pb * 4;
      var rb = srcPx[ib], gb = srcPx[ib + 1], bb = srcPx[ib + 2];
      var yb = 0.299 * rb + 0.587 * gb + 0.114 * bb;
      var cbb = 128 - 0.168736 * rb - 0.331264 * gb + 0.5 * bb;
      var crb = 128 + 0.5 * rb - 0.418688 * gb - 0.081312 * bb;
      if (Math.abs(yb - y0) > tolLoose) continue;
      if (Math.sqrt((cbb - cb0) * (cbb - cb0) + (crb - cr0) * (crb - cr0)) > tolChroma) continue;
      vis[pb] = 1;
      d[ib] = tr; d[ib + 1] = tg; d[ib + 2] = tb; d[ib + 3] = 255;
      q2[qt2++] = pb;
    }
  }

  /* 边界两圈再偏一点目标色，压掉锯齿和残边 */
  var edge = new Uint8Array(w * h);
  var p3, ex, ey;
  for (p3 = 0; p3 < w * h; p3++) {
    if (!vis[p3]) continue;
    ex = p3 % w; ey = (p3 - ex) / w;
    if ((ex > 0 && !vis[p3 - 1]) || (ex < w - 1 && !vis[p3 + 1]) ||
        (ey > 0 && !vis[p3 - w]) || (ey < h - 1 && !vis[p3 + w])) edge[p3] = 1;
  }
  for (var pass = 0; pass < 2; pass++) {
    var grow = [];
    for (var p4 = 0; p4 < w * h; p4++) {
      if (vis[p4] && !edge[p4]) {
        var gx = p4 % w, gy = (p4 - gx) / w;
        if ((gx > 0 && edge[p4 - 1]) || (gx < w - 1 && edge[p4 + 1]) ||
            (gy > 0 && edge[p4 - w]) || (gy < h - 1 && edge[p4 + w])) grow.push(p4);
      }
    }
    for (var gi = 0; gi < grow.length; gi++) edge[grow[gi]] = 1;
  }
  for (var p5 = 0; p5 < w * h; p5++) {
    if (!edge[p5]) continue;
    var i5 = p5 * 4;
    d[i5] = d[i5] * 0.65 + tr * 0.35;
    d[i5 + 1] = d[i5 + 1] * 0.65 + tg * 0.35;
    d[i5 + 2] = d[i5 + 2] * 0.65 + tb * 0.35;
  }
  ctx.putImageData(id, 0, 0);
}

(function initPhoto() {
  var sp = $('opt-spec');
  SPECS.forEach(function (o) {
    var b = document.createElement('button');
    b.className = 'chip' + (PhotoState.spec === o.k ? ' on' : '');
    b.textContent = o.n;
    b.onclick = function () {
      PhotoState.spec = o.k; PhotoState.ox = 0; PhotoState.oy = 0; PhotoState.zoom = 1;
      $('photo-zoom').value = 100;
      sp.querySelectorAll('.chip').forEach(function (x) { x.classList.toggle('on', x === b); });
      drawPhoto();
    };
    sp.appendChild(b);
  });
  var bp = $('opt-bg');
  BGS.forEach(function (o) {
    var b = document.createElement('button');
    b.className = 'chip' + (PhotoState.bg === o.k ? ' on' : '');
    b.textContent = o.n;
    b.onclick = function () {
      PhotoState.bg = o.k;
      bp.querySelectorAll('.chip').forEach(function (x) { x.classList.toggle('on', x === b); });
      drawPhoto();
    };
    bp.appendChild(b);
  });
  var tp = $('opt-tol');
  [{ v: 22, n: '小' }, { v: 34, n: '中' }, { v: 50, n: '大' }].forEach(function (o) {
    var b = document.createElement('button');
    b.className = 'chip' + (PhotoState.tol === o.v ? ' on' : '');
    b.textContent = o.n;
    b.onclick = function () {
      PhotoState.tol = o.v;
      tp.querySelectorAll('.chip').forEach(function (x) { x.classList.toggle('on', x === b); });
    };
    tp.appendChild(b);
  });
})();

function drawPhoto() {
  var img = PhotoState.img, stage = $('photo-stage'), c = $('photo-canvas');
  if (!img || stage.style.display === 'none') return;
  var W = stage.clientWidth;
  if (!W) return;
  var sp = specOf(PhotoState.spec);
  var H = Math.round(W * sp.h / sp.w);
  var maxH = Math.min(Math.round(window.innerHeight * 0.44), 430);
  if (H > maxH) { H = maxH; W = Math.round(H * sp.w / sp.h); }
  var dpr = Math.min(2, window.devicePixelRatio || 1);
  c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
  c.style.width = W + 'px'; c.style.height = H + 'px';
  c.style.margin = '0 auto';
  var ctx = c.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  var bg = bgOf(PhotoState.bg);
  ctx.fillStyle = bg.c || '#FFFFFF';
  ctx.fillRect(0, 0, W, H);
  var k = Math.max(W / img.naturalWidth, H / img.naturalHeight) * PhotoState.zoom;
  var dw = img.naturalWidth * k, dh = img.naturalHeight * k;
  PhotoState.W = W; PhotoState.H = H;
  ctx.drawImage(img, (W - dw) / 2 + PhotoState.ox, (H - dh) / 2 + PhotoState.oy, dw, dh);
}

$('photo-input').onchange = function (e) {
  var f = e.target.files && e.target.files[0];
  if (!f) return;
  var img = new Image();
  img.onload = function () {
    PhotoState.img = img;
    PhotoState.src = img.src;
    PhotoState.ox = 0; PhotoState.oy = 0; PhotoState.zoom = 1;
    $('photo-zoom').value = 100;
    $('photo-pick').style.display = 'none';
    $('photo-stage').style.display = 'block';
    $('photo-change').style.display = 'block';
    $('btn-photo').disabled = false;
    $('photo-result').classList.remove('on');
    $('photo-status').textContent = '';
    drawPhoto();
    ensureSeg();
  };
  img.onerror = function () { toast('这张图读不了，换一张试试'); };
  img.src = URL.createObjectURL(f);
  e.target.value = '';
};

(function bindPhotoDrag() {
  var c = $('photo-canvas');
  var dragging = false, sx = 0, sy = 0, ox0 = 0, oy0 = 0;
  c.addEventListener('pointerdown', function (e) {
    if (!PhotoState.img) return;
    dragging = true; sx = e.clientX; sy = e.clientY;
    ox0 = PhotoState.ox; oy0 = PhotoState.oy;
    try { c.setPointerCapture(e.pointerId); } catch (err) {}
    e.preventDefault();
  });
  c.addEventListener('pointermove', function (e) {
    if (!dragging || !PhotoState.img) return;
    var img = PhotoState.img, W = PhotoState.W, H = PhotoState.H;
    var k = Math.max(W / img.naturalWidth, H / img.naturalHeight) * PhotoState.zoom;
    var dw = img.naturalWidth * k, dh = img.naturalHeight * k;
    var mx = Math.max(0, (dw - W) / 2), my = Math.max(0, (dh - H) / 2);
    PhotoState.ox = Math.max(-mx, Math.min(mx, ox0 + (e.clientX - sx)));
    PhotoState.oy = Math.max(-my, Math.min(my, oy0 + (e.clientY - sy)));
    drawPhoto();
    e.preventDefault();
  });
  var end = function () { dragging = false; };
  c.addEventListener('pointerup', end);
  c.addEventListener('pointercancel', end);
})();

window.addEventListener('resize', function () {
  if ($('photo-stage').style.display !== 'none' && PhotoState.img) drawPhoto();
  if ($('erase-stage').style.display !== 'none' && EraseState.base) eraseRedraw();
});

$('photo-change').onclick = function () {
  PhotoState.img = null;
  $('photo-stage').style.display = 'none';
  $('photo-pick').style.display = 'block';
  this.style.display = 'none';
  $('btn-photo').disabled = true;
  $('photo-result').classList.remove('on');
  $('photo-status').textContent = '';
  $('photo-input').click();
};
$('erase-change').onclick = function () {
  EraseState.base = null; EraseState.strokes = [];
  $('erase-stage').style.display = 'none';
  $('erase-pick').style.display = 'block';
  $('btn-erase').disabled = true;
  $('erase-result').classList.remove('on');
  $('erase-status').textContent = '';
  $('erase-input').click();
};
$('photo-zoom').oninput = function () {
  PhotoState.zoom = (+this.value) / 100;
  PhotoState.ox = 0; PhotoState.oy = 0;
  drawPhoto();
};

function buildSheet(photo, sp) {
  var PW = 1795, PH = 1205, pad = 50, gap = 18;
  var c = document.createElement('canvas');
  c.width = PW; c.height = PH;
  var ctx = c.getContext('2d');
  ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, PW, PH);
  var maxCols = Math.max(1, Math.floor((PW - pad * 2 + gap) / (sp.w + gap)));
  var maxRows = Math.max(1, Math.floor((PH - pad * 2 + gap) / (sp.h + gap)));
  /* 优先选能整除的列数，排出来是齐的方阵 */
  var useCols = Math.min(maxCols, sp.sheet), useRows = Math.ceil(sp.sheet / useCols);
  for (var cc = Math.min(maxCols, sp.sheet); cc >= 1; cc--) {
    var rr = Math.ceil(sp.sheet / cc);
    if (sp.sheet % cc === 0 && rr <= maxRows) { useCols = cc; useRows = rr; break; }
  }
  var total = Math.min(sp.sheet, useCols * useRows);
  var totalH = useRows * sp.h + (useRows - 1) * gap;
  var y0 = (PH - totalH) / 2;
  var n = 0;
  for (var r = 0; r < useRows && n < total; r++) {
    var inRow = Math.min(useCols, total - n);
    var rowW = inRow * sp.w + (inRow - 1) * gap;
    var rx = (PW - rowW) / 2;
    for (var cix = 0; cix < inRow; cix++) {
      var x = rx + cix * (sp.w + gap), y = y0 + r * (sp.h + gap);
      ctx.drawImage(photo, x, y, sp.w, sp.h);
      ctx.strokeStyle = 'rgba(0,0,0,.16)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, sp.w - 1, sp.h - 1);
      n++;
    }
  }
  return c;
}

/* ---- 人像分割（自动换底的前置步骤） ---- */
var SEG_BASE = CDN + '@mediapipe/selfie_segmentation@0.1.1675465747/';
var segReady = null, segObj = null;

function ensureSeg() {
  if (segReady) return segReady;
  var load = loadScript(SEG_BASE + 'selfie_segmentation.js').then(function () {
    try {
      if (!segObj) {
        segObj = new SelfieSegmentation({ locateFile: function (f) { return SEG_BASE + f; } });
        segObj.setOptions({ modelSelection: 1 });
      }
      return segObj;
    } catch (e) { return null; }
  }).catch(function () { return null; });
  var giveUp = new Promise(function (res) { setTimeout(function () { res(null); }, 20000); });
  segReady = Promise.race([load, giveUp]).then(function (v) {
    if (!v) setTimeout(function () { segReady = null; }, 50); // 失败后可再试
    return v;
  });
  return segReady;
}

/* 去掉孤立的小碎块（背景里被误认成人的杂点），只留主体 */
function cleanMask(c) {
  var ctx = c.getContext('2d'), W = c.width, H = c.height, n = W * H;
  var id, d;
  try { id = ctx.getImageData(0, 0, W, H); } catch (e) { return c; }
  d = id.data;
  var lab = new Int32Array(n), sizes = [0], cur = 0, q = new Int32Array(n);
  for (var i = 0; i < n; i++) {
    if (lab[i] || d[i * 4 + 3] < 20) continue;
    cur++; var head = 0, tail = 0, cnt = 0;
    q[tail++] = i; lab[i] = cur;
    while (head < tail) {
      var p = q[head++]; cnt++;
      var x = p % W, y = (p / W) | 0, nb;
      if (x > 0 && !lab[nb = p - 1] && d[nb * 4 + 3] >= 20) { lab[nb] = cur; q[tail++] = nb; }
      if (x < W - 1 && !lab[nb = p + 1] && d[nb * 4 + 3] >= 20) { lab[nb] = cur; q[tail++] = nb; }
      if (y > 0 && !lab[nb = p - W] && d[nb * 4 + 3] >= 20) { lab[nb] = cur; q[tail++] = nb; }
      if (y < H - 1 && !lab[nb = p + W] && d[nb * 4 + 3] >= 20) { lab[nb] = cur; q[tail++] = nb; }
    }
    sizes[cur] = cnt;
  }
  if (!cur) return c;
  var max = 0, maxi = 1;
  for (var k = 1; k <= cur; k++) if (sizes[k] > max) { max = sizes[k]; maxi = k; }
  var keep = new Uint8Array(cur + 1);
  for (var k2 = 1; k2 <= cur; k2++) keep[k2] = (sizes[k2] >= max * 0.25 && sizes[k2] >= n * 0.004) ? 1 : 0;
  keep[maxi] = 1;
  for (var j = 0; j < n; j++) {
    var l = lab[j];
    if (l && !keep[l]) d[j * 4 + 3] = 0;
  }
  ctx.putImageData(id, 0, 0);
  return c;
}

function personMask(srcCanvas) {
  return ensureSeg().then(function (seg) {
    if (!seg) return null;
    return new Promise(function (resolve) {
      var done = false;
      function fin(v) { if (done) return; done = true; clearTimeout(tm); resolve(v); }
      var tm = setTimeout(function () { fin(null); }, 120000);
      seg.onResults(function (r) {
        try {
          var m = r.segmentationMask, c = document.createElement('canvas');
          if (m && m.data) { c.width = m.width; c.height = m.height; c.getContext('2d').putImageData(m, 0, 0); }
          else { c.width = m.width; c.height = m.height; c.getContext('2d').drawImage(m, 0, 0); }
          fin(cleanMask(c));
        } catch (e) { fin(null); }
      });
      try { seg.send({ image: srcCanvas }); } catch (e) { fin(null); }
    });
  });
}

/* 按当前对位把照片裁到目标尺寸（不含底色），scale 为超采样倍数 */
function renderCrop(sp, scale) {
  var img = PhotoState.img;
  var W = Math.round(sp.w * scale), H = Math.round(sp.h * scale);
  var c = document.createElement('canvas');
  c.width = W; c.height = H;
  var ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  var k = Math.max(W / img.naturalWidth, H / img.naturalHeight) * PhotoState.zoom;
  var dw = img.naturalWidth * k, dh = img.naturalHeight * k;
  var sx = W / (PhotoState.W || W), sy = H / (PhotoState.H || H);
  ctx.drawImage(img, (W - dw) / 2 + PhotoState.ox * sx, (H - dh) / 2 + PhotoState.oy * sy, dw, dh);
  return c;
}

var segOk = false, photoBusy = false;

$('btn-photo').onclick = function () {
  var img = PhotoState.img;
  if (!img) { toast('先选一张照片'); return; }
  if (photoBusy) { toast('人像模型还在准备，几秒后再点'); return; }
  var btn = this; btn.disabled = true;
  var sp = specOf(PhotoState.spec), bg = bgOf(PhotoState.bg);
  var status = $('photo-status');
  var out = document.createElement('canvas');
  out.width = sp.w; out.height = sp.h;
  var ctx = out.getContext('2d');
  var crop = renderCrop(sp, 2);
  var key = (PhotoState.src || '') + '|' + PhotoState.spec + '|' +
            Math.round(PhotoState.ox) + '|' + Math.round(PhotoState.oy) + '|' + PhotoState.zoom;

  function samePos() {
    return key === ((PhotoState.src || '') + '|' + PhotoState.spec + '|' +
      Math.round(PhotoState.ox) + '|' + Math.round(PhotoState.oy) + '|' + PhotoState.zoom);
  }
  function paintMask(mask) {
    ctx.fillStyle = bg.c;
    ctx.fillRect(0, 0, sp.w, sp.h);
    var tmp = document.createElement('canvas');
    tmp.width = crop.width; tmp.height = crop.height;
    var tc = tmp.getContext('2d');
    tc.drawImage(crop, 0, 0);
    tc.globalCompositeOperation = 'destination-in';
    tc.drawImage(mask, 0, 0, crop.width, crop.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(tmp, 0, 0, sp.w, sp.h);
  }
  function paintColor() {
    ctx.fillStyle = bg.c || '#FFFFFF';
    ctx.fillRect(0, 0, sp.w, sp.h);
    ctx.drawImage(crop, 0, 0, sp.w, sp.h);
    floodReplace(out, PhotoState.tol, bg.c);
  }
  function output(note) {
    var sheet = buildSheet(out, sp);
    var name = '证件照_' + sp.n;
    out.toBlob(function (b1) {
      sheet.toBlob(function (b2) {
        $('photo-result-title').textContent = '生成完成';
        $('photo-result-name').textContent = name + '.jpg · ' + sp.w + '×' + sp.h + ' · ' + fmtSize(b1.size);
        $('photo-sheet-name').textContent = '6 寸相纸排版（可直接打印）· ' + fmtSize(b2.size);
        $('photo-result-dl').onclick = function () { saveBlob(b1, name + '.jpg'); };
        $('photo-sheet-dl').onclick = function () { saveBlob(b2, name + '_6寸排版.jpg'); };
        $('photo-thumb').src = URL.createObjectURL(b1); $('photo-thumb').style.display = 'block';
        $('photo-sheet-thumb').src = URL.createObjectURL(b2); $('photo-sheet-thumb').style.display = 'block';
        addDlHint($('photo-result'), null, null, true);
        $('photo-result').classList.add('on');
        setTimeout(function () { try { $('photo-result').scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {} }, 60);
        status.textContent = note || '';
        btn.disabled = false;
      }, 'image/jpeg', 0.93);
    }, 'image/jpeg', 0.95);
  }

  setTimeout(function () {
    // 原背景：只裁剪，不识别
    if (!bg.c) {
      ctx.drawImage(crop, 0, 0, sp.w, sp.h);
      output('');
      return;
    }
    // 同一张照片同一对位：直接用上次的人像蒙版
    if (PhotoState.maskKey === key && PhotoState.mask) {
      paintMask(PhotoState.mask);
      output('');
      return;
    }
    // 模型已就绪：直接识别人像（1-2 秒）
    if (segOk) {
      status.textContent = '正在识别人像…';
      photoBusy = true;
      personMask(crop).then(function (m) {
        photoBusy = false;
        if (m) { PhotoState.mask = m; PhotoState.maskKey = key; paintMask(m); output(''); }
        else { paintColor(); output('人像模型没连上，这次用颜色识别；纯色墙面照片最稳。'); }
      }).catch(function () {
        photoBusy = false; paintColor(); output('');
      });
      return;
    }
    // 还没就绪：先出图，后台准备模型，好了自动重做
    paintColor();
    output('先用颜色识别出图了；人像模型在后台准备，好了会自动重做。');
    if (PhotoState.warming) return;
    PhotoState.warming = true;
    status.textContent = '正在后台准备人像模型（首次约 6MB）…';
    personMask(crop).then(function (m) {
      PhotoState.warming = false;
      if (!m) {
        status.textContent = '人像模型没连上，这次先用颜色识别；网络好了再点一次生成就行。';
        return;
      }
      segOk = true;
      PhotoState.mask = m; PhotoState.maskKey = key;
      if (!samePos()) { status.textContent = '人像模型已就绪，再点一次生成就是人像模式。'; return; }
      paintMask(m);
      output('已自动用人像模式重做，边缘更干净。');
    }).catch(function () {
      PhotoState.warming = false;
      status.textContent = '人像模型没连上，这次先用颜色识别。';
    });
  }, 30);
};

/* =========================================================================
   去水印
   ========================================================================= */
var EraseState = { base: null, brush: 32, strokes: [], k: 1, blob: null };

function eraseRedraw() {
  var c = $('erase-canvas'), st = $('erase-stage');
  if (!EraseState.base) return;
  var W = st.clientWidth;
  if (!W) return;
  var bw = EraseState.base.width, bh = EraseState.base.height;
  var H = Math.round(W * bh / bw);
  var maxH = Math.round(window.innerHeight * 0.56);
  st.classList.toggle('tall', H > maxH);
  var dpr = Math.min(2, window.devicePixelRatio || 1);
  c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
  c.style.width = W + 'px'; c.style.height = H + 'px';
  c.style.margin = '0 auto';
  var ctx = c.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.drawImage(EraseState.base, 0, 0, W, H);
  EraseState.k = W / bw;
  var k = EraseState.k;
  ctx.fillStyle = 'rgba(216,54,47,.42)';
  ctx.strokeStyle = 'rgba(216,54,47,.42)';
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  EraseState.strokes.forEach(function (s) {
    if (s.pts.length === 1) {
      ctx.beginPath();
      ctx.arc(s.pts[0].x * k, s.pts[0].y * k, Math.max(3, s.w * k / 2), 0, 6.2832);
      ctx.fill();
      return;
    }
    ctx.lineWidth = Math.max(6, s.w * k);
    ctx.beginPath();
    ctx.moveTo(s.pts[0].x * k, s.pts[0].y * k);
    for (var i = 1; i < s.pts.length; i++) ctx.lineTo(s.pts[i].x * k, s.pts[i].y * k);
    ctx.stroke();
  });
}

function eraseCanvasPos(e) {
  var c = $('erase-canvas');
  var r = c.getBoundingClientRect();
  var k = EraseState.k || 1;
  return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k };
}

(function bindErase() {
  var c = $('erase-canvas');
  var cur = null;
  c.addEventListener('pointerdown', function (e) {
    if (!EraseState.base || EraseState.mode === 'view') return;
    var p = eraseCanvasPos(e);
    cur = { w: EraseState.brush / (EraseState.k || 1), pts: [p] };
    EraseState.strokes.push(cur);
    eraseRedraw();
    try { c.setPointerCapture(e.pointerId); } catch (err) {}
    e.preventDefault();
  });
  c.addEventListener('pointermove', function (e) {
    if (!cur) return;
    cur.pts.push(eraseCanvasPos(e));
    eraseRedraw();
    e.preventDefault();
  });
  var end = function () { cur = null; };
  c.addEventListener('pointerup', end);
  c.addEventListener('pointercancel', end);
})();

$('erase-brush').oninput = function () { EraseState.brush = +this.value; };
$('erase-undo').onclick = function () { EraseState.strokes.pop(); eraseRedraw(); };
$('erase-reset').onclick = function () { EraseState.strokes = []; eraseRedraw(); };
$('erase-input').onchange = function (e) {
  var f = e.target.files && e.target.files[0];
  if (!f) return;
  var img = new Image();
  img.onload = function () {
    var MAX = 1600;
    var iw = img.naturalWidth, ih = img.naturalHeight;
    var s2 = Math.min(1, MAX / Math.max(iw, ih));
    var base = document.createElement('canvas');
    base.width = Math.max(1, Math.round(iw * s2));
    base.height = Math.max(1, Math.round(ih * s2));
    base.getContext('2d').drawImage(img, 0, 0, base.width, base.height);
    EraseState.base = base;
    EraseState.strokes = [];
    $('erase-stage').style.display = 'block';
    $('erase-pick').style.display = 'none';
    $('btn-erase').disabled = false;
    $('erase-result').classList.remove('on');
    eraseRedraw();
    var tall = $('erase-stage').classList.contains('tall');
    $('erase-status').textContent = tall ? '图比较长：切「浏览」可上下滑动，切回「涂抹」开始涂。' : '';
    if (tall) toast('图比较长，切「浏览」可上下滑动');
  };
  img.onerror = function () { toast('这张图读不了，换一张试试'); };
  img.src = URL.createObjectURL(f);
  e.target.value = '';
};

EraseState.mode = 'brush';
function setEraseMode(m) {
  EraseState.mode = m;
  $('erase-stage').classList.toggle('view', m === 'view');
  var box = $('opt-gesture');
  box.querySelectorAll('.chip').forEach(function (b) { b.classList.toggle('on', b.dataset.m === m); });
}
(function initGesture() {
  var box = $('opt-gesture');
  [['brush', '涂抹'], ['view', '浏览']].forEach(function (o) {
    var b = document.createElement('button');
    b.className = 'chip' + (o[0] === 'brush' ? ' on' : '');
    b.dataset.m = o[0];
    b.textContent = o[1];
    b.onclick = function () { setEraseMode(o[0]); };
    box.appendChild(b);
  });
})();

function stamp(cx, cy, r, w, h, mask) {
  var x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(w - 1, Math.ceil(cx + r));
  var y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(h - 1, Math.ceil(cy + r));
  var r2 = r * r;
  for (var y = y0; y <= y1; y++) {
    for (var x = x0; x <= x1; x++) {
      var dx = x - cx, dy = y - cy;
      if (dx * dx + dy * dy <= r2) mask[y * w + x] = 1;
    }
  }
}

/* 由外向内用邻域已知像素补齐，再做几轮柔化 */
function inpaint(id, mask, w, h) {
  var d = id.data, n = w * h;
  var known = new Uint8Array(n), unknown = 0, i;
  for (i = 0; i < n; i++) { if (mask[i]) unknown++; else known[i] = 1; }
  if (!unknown) return;
  var q = new Int32Array(unknown), qh = 0, qt = 0, queued = new Uint8Array(n);
  var p, x, y;
  for (p = 0; p < n; p++) {
    if (!mask[p]) continue;
    x = p % w; y = (p - x) / w;
    if ((x > 0 && known[p - 1]) || (x < w - 1 && known[p + 1]) || (y > 0 && known[p - w]) || (y < h - 1 && known[p + w])) {
      q[qt++] = p; queued[p] = 1;
    }
  }
  while (qh < qt) {
    p = q[qh++];
    x = p % w; y = (p - x) / w;
    var r = 0, g = 0, b = 0, c = 0;
    for (var dy = -1; dy <= 1; dy++) {
      for (var dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        var nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        var q2 = ny * w + nx;
        if (!known[q2]) continue;
        r += d[q2 * 4]; g += d[q2 * 4 + 1]; b += d[q2 * 4 + 2]; c++;
      }
    }
    if (c) { d[p * 4] = r / c; d[p * 4 + 1] = g / c; d[p * 4 + 2] = b / c; }
    known[p] = 1;
    if (x > 0 && mask[p - 1] && !queued[p - 1]) { queued[p - 1] = 1; q[qt++] = p - 1; }
    if (x < w - 1 && mask[p + 1] && !queued[p + 1]) { queued[p + 1] = 1; q[qt++] = p + 1; }
    if (y > 0 && mask[p - w] && !queued[p - w]) { queued[p - w] = 1; q[qt++] = p - w; }
    if (y < h - 1 && mask[p + w] && !queued[p + w]) { queued[p + w] = 1; q[qt++] = p + w; }
  }
  var list = new Int32Array(unknown), li = 0;
  for (p = 0; p < n; p++) if (mask[p]) list[li++] = p;
  for (var pass = 0; pass < 3; pass++) {
    var copy = new Uint8ClampedArray(d);
    for (var ii = 0; ii < li; ii++) {
      p = list[ii]; x = p % w; y = (p - x) / w;
      var rr = 0, gg = 0, bb = 0, cc = 0;
      for (var dy2 = -1; dy2 <= 1; dy2++) {
        for (var dx2 = -1; dx2 <= 1; dx2++) {
          var nx2 = x + dx2, ny2 = y + dy2;
          if (nx2 < 0 || ny2 < 0 || nx2 >= w || ny2 >= h) continue;
          var q3 = ny2 * w + nx2;
          rr += copy[q3 * 4]; gg += copy[q3 * 4 + 1]; bb += copy[q3 * 4 + 2]; cc++;
        }
      }
      d[p * 4] = rr / cc; d[p * 4 + 1] = gg / cc; d[p * 4 + 2] = bb / cc;
    }
  }
}

function drawErase() { eraseRedraw(); }

$('btn-erase').onclick = function () {
  if (!EraseState.base || !EraseState.strokes.length) { toast('先在图上涂一下要抹掉的地方'); return; }
  var btn = this; btn.disabled = true;
  $('erase-status').textContent = '正在用周围颜色补齐…';
  setTimeout(function () {
    try {
      var base = EraseState.base;
      var w = base.width, h = base.height;
      var out = document.createElement('canvas');
      out.width = w; out.height = h;
      var octx = out.getContext('2d');
      octx.drawImage(base, 0, 0);
      var id = octx.getImageData(0, 0, w, h);
      var mask = new Uint8Array(w * h);
      EraseState.strokes.forEach(function (s) {
        var rad = Math.max(2, s.w / 2);
        for (var i = 0; i < s.pts.length; i++) {
          stamp(s.pts[i].x, s.pts[i].y, rad, w, h, mask);
          if (i) {
            var a = s.pts[i - 1], b = s.pts[i];
            var dist = Math.sqrt((b.x - a.x) * (b.x - a.x) + (b.y - a.y) * (b.y - a.y));
            var steps = Math.max(1, Math.round(dist / Math.max(2, rad * 0.6)));
            for (var t = 1; t < steps; t++) {
              stamp(a.x + (b.x - a.x) * t / steps, a.y + (b.y - a.y) * t / steps, rad, w, h, mask);
            }
          }
        }
      });
      inpaint(id, mask, w, h);
      octx.putImageData(id, 0, 0);
      EraseState.base = out;
      EraseState.strokes = [];
      eraseRedraw();
      out.toBlob(function (blob) {
        EraseState.blob = blob;
        $('erase-result-name').textContent = '结果 · ' + w + '×' + h + ' · ' + fmtSize(blob.size);
        $('erase-result-dl').onclick = function () { saveBlob(blob, '去水印_' + Date.now() + '.jpg'); };
        $('erase-thumb').src = URL.createObjectURL(blob); $('erase-thumb').style.display = 'block';
        addDlHint($('erase-result'), null, null, true);
        $('erase-result').classList.add('on');
        setTimeout(function () { try { $('erase-result').scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {} }, 60);
        $('erase-status').textContent = '好了。还差点意思就接着涂，再点一次。';
        btn.disabled = false;
      }, 'image/jpeg', 0.94);
    } catch (err) {
      $('erase-status').textContent = '失败：' + err.message;
      toast('处理失败：' + err.message);
      btn.disabled = false;
    }
  }, 30);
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
  renderTemplates(); renderOptions(); updateStats(); renderPreview();
})();

window.addEventListener('scroll', function () {
  document.querySelectorAll('.topbar').forEach(function (t) {
    t.classList.toggle('scrolled', window.scrollY > 4);
  });
}, { passive: true });
