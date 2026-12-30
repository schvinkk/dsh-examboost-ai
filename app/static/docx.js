/* kk-Ai ExamBoost — 纯前端 Word(.docx) 导出器（零依赖，离线可用）
 * 生成的 .docx 为 OOXML 标准包，可用 Microsoft Word / WPS / LibreOffice 打开并自由修改。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.EBWord = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
  }

  function runXml(text, o) {
    o = o || {};
    let pr = "";
    if (o.b || o.bold) pr += "<w:b/><w:bCs/>";
    if (o.i || o.italic) pr += "<w:i/><w:iCs/>";
    if (o.u || o.underline) pr += '<w:u w:val="single"/>';
    if (o.sz) pr += `<w:sz w:val="${Number(o.sz) || 21}"/><w:szCs w:val="${Number(o.sz) || 21}"/>`;
    if (o.color) pr += `<w:color w:val="${esc(String(o.color).replace(/^#/, "").toUpperCase())}"/>`;
    if (o.font) pr += `<w:rFonts w:ascii="${esc(o.font)}" w:hAnsi="${esc(o.font)}" w:eastAsia="${esc(o.font)}" w:cs="${esc(o.font)}"/>`;
    let body = "";
    String(text == null ? "" : text).split(/(\n|\t)/).forEach((part) => {
      if (part === "\n") body += "<w:br/>";
      else if (part === "\t") body += "<w:tab/>";
      else if (part !== "") body += `<w:t xml:space="preserve">${esc(part)}</w:t>`;
    });
    return `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ""}${body}</w:r>`;
  }

  function para(content, o) {
    o = o || {};
    let ppr = "";
    if (o.style) ppr += `<w:pStyle w:val="${esc(o.style)}"/>`;
    if (o.pageBreakBefore) ppr += "<w:pageBreakBefore/>";
    if (o.keepNext) ppr += "<w:keepNext/>";
    if (o.align) ppr += `<w:jc w:val="${esc(o.align)}"/>`;
    if (o.indentLeft || o.indentRight || o.firstLine || o.hanging) {
      ppr += `<w:ind${o.indentLeft ? ` w:left="${Number(o.indentLeft)}"` : ""}${o.indentRight ? ` w:right="${Number(o.indentRight)}"` : ""}${o.firstLine ? ` w:firstLine="${Number(o.firstLine)}"` : ""}${o.hanging ? ` w:hanging="${Number(o.hanging)}"` : ""}/>`;
    }
    if (o.tabs && o.tabs.length) ppr += `<w:tabs>${o.tabs.map((pos) => `<w:tab w:val="left" w:pos="${Number(pos)}"/>`).join("")}</w:tabs>`;
    const sp = [];
    if (o.before != null) sp.push(`w:before="${Number(o.before)}"`);
    if (o.after != null) sp.push(`w:after="${Number(o.after)}"`);
    if (o.line != null) sp.push(`w:line="${Number(o.line)}" w:lineRule="auto"`);
    if (sp.length) ppr += `<w:spacing ${sp.join(" ")}/>`;
    if (o.borderBottom) ppr += `<w:pBdr><w:bottom w:val="single" w:sz="${Number(o.borderBottom.sz) || 6}" w:space="2" w:color="${esc(o.borderBottom.color || "777777")}"/></w:pBdr>`;
    if (o.shd) ppr += `<w:shd w:val="clear" w:color="auto" w:fill="${esc(o.shd)}"/>`;
    let runs = "";
    if (Array.isArray(content)) {
      content.forEach((item) => {
        if (item == null) return;
        if (typeof item === "string") runs += runXml(item, o);
        else runs += runXml(item.text == null ? "" : item.text, Object.assign({}, o, item));
      });
    } else {
      runs = runXml(content == null ? "" : content, o);
    }
    return `<w:p>${ppr ? `<w:pPr>${ppr}</w:pPr>` : ""}${runs}</w:p>`;
  }

  function blanks(n, size) {
    let out = "";
    for (let i = 0; i < n; i++) out += `<w:p><w:pPr><w:spacing w:after="0" w:line="360" w:lineRule="auto"/></w:pPr>${runXml(" ", { sz: size || 24 })}</w:p>`;
    return out;
  }

  function writingLines(n) {
    let out = "";
    for (let i = 0; i < n; i++) {
      const bdColor = i % 2 === 0 ? "B0B0B0" : "B2B2B2";
      out += `<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="4" w:space="1" w:color="${bdColor}"/></w:pBdr><w:spacing w:after="320" w:line="420" w:lineRule="exact"/></w:pPr><w:r><w:rPr><w:sz w:val="24"/></w:rPr><w:t xml:space="preserve"> </w:t></w:r></w:p>`;
    }
    return out;
  }

  function cellXml(cell, width, opts) {
    const c = (cell && typeof cell === "object" && !Array.isArray(cell)) ? cell : { text: cell == null ? "" : String(cell) };
    const w = Number(c.width) || width;
    let tcPr = `<w:tcW w:w="${w}" w:type="dxa"/><w:vAlign w:val="center"/>`;
    if (c.fill) tcPr += `<w:shd w:val="clear" w:color="auto" w:fill="${esc(c.fill)}"/>`;
    const pOpt = { align: c.align || (opts && opts.align) || "center", b: c.b || false, sz: (opts && opts.sz) || 21, after: 30, before: 30, keepNext: false };
    let inner = "";
    String(c.text == null ? "" : c.text).split("\n").forEach((line) => { inner += para(line, Object.assign({}, pOpt, { b: c.b })); });
    if (!inner) inner = para("", pOpt);
    return `<w:tc><w:tcPr>${tcPr}</w:tcPr>${inner}</w:tc>`;
  }

  function tableXml(rows, opts) {
    opts = opts || {};
    rows = Array.isArray(rows) ? rows : [];
    const cols = rows.reduce((m, r) => Math.max(m, Array.isArray(r) ? r.length : 1), 1);
    const total = Number(opts.totalWidth) || 9000;
    let widths = Array.isArray(opts.widths) && opts.widths.length === cols ? opts.widths.map(Number) : Array(cols).fill(Math.floor(total / cols));
    const border = opts.border === false ? "" : `<w:tblBorders><w:top w:val="single" w:sz="6" w:space="0" w:color="666666"/><w:left w:val="single" w:sz="6" w:space="0" w:color="666666"/><w:bottom w:val="single" w:sz="6" w:space="0" w:color="666666"/><w:right w:val="single" w:sz="6" w:space="0" w:color="666666"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="999999"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="999999"/></w:tblBorders>`;
    let xml = `<w:tbl><w:tblPr><w:tblW w:w="${total}" w:type="dxa"/>${border}<w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>`;
    rows.forEach((row) => {
      const cells = Array.isArray(row) ? row : [row];
      const height = opts.rowHeight && (typeof row === "object" && !Array.isArray(row) && row.height) ? row.height : null;
      xml += `<w:tr>${height ? `<w:trPr><w:trHeight w:val="${Number(height)}" w:hRule="atLeast"/></w:trPr>` : ""}`;
      for (let i = 0; i < cols; i++) xml += cellXml(cells[i] == null ? "" : cells[i], widths[i], opts);
      xml += "</w:tr>";
    });
    xml += "</w:tbl>";
    return xml;
  }

  // ---------------------------------------------------------------- ZIP（store 模式，无压缩，零依赖）
  let CRC_TABLE = null;
  function crc32(bytes) {
    if (!CRC_TABLE) {
      CRC_TABLE = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        CRC_TABLE[n] = c >>> 0;
      }
    }
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function zipStore(files) {
    const enc = new TextEncoder();
    const now = new Date();
    const dosTime = ((now.getHours() & 31) << 11) | ((now.getMinutes() & 63) << 5) | ((now.getSeconds() >> 1) & 31);
    const dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 127) << 9) | (((now.getMonth() + 1) & 15) << 5) | (now.getDate() & 31);
    const chunks = [];
    const central = [];
    let offset = 0;
    files.forEach((f) => {
      const name = enc.encode(f.name);
      const data = typeof f.content === "string" ? enc.encode(f.content) : f.content;
      const crc = crc32(data);
      const local = new Uint8Array(30 + name.length);
      const dv = new DataView(local.buffer);
      dv.setUint32(0, 0x04034B50, true); dv.setUint16(4, 20, true); dv.setUint16(6, 0x0800, true);
      dv.setUint16(8, 0, true); dv.setUint16(10, dosTime, true); dv.setUint16(12, dosDate, true);
      dv.setUint32(14, crc, true); dv.setUint32(18, data.length, true); dv.setUint32(22, data.length, true);
      dv.setUint16(26, name.length, true); dv.setUint16(28, 0, true); local.set(name, 30);
      chunks.push(local); chunks.push(data);
      const cen = new Uint8Array(46 + name.length);
      const cv = new DataView(cen.buffer);
      cv.setUint32(0, 0x02014B50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true); cv.setUint16(10, 0, true); cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true); cv.setUint32(16, crc, true); cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true); cv.setUint16(28, name.length, true); cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true); cv.setUint16(34, 0, true); cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true); cv.setUint32(42, offset, true); cen.set(name, 46);
      central.push(cen);
      offset += local.length + data.length;
    });
    let cenSize = 0;
    central.forEach((c) => { chunks.push(c); cenSize += c.length; });
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054B50, true); ev.setUint16(4, 0, true); ev.setUint16(6, 0, true);
    ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
    ev.setUint32(12, cenSize, true); ev.setUint32(16, offset, true); ev.setUint16(20, 0, true);
    chunks.push(eocd);
    const total = chunks.reduce((n, c) => n + c.length, 0);
    const out = new Uint8Array(total);
    let pos = 0;
    chunks.forEach((c) => { out.set(c, pos); pos += c.length; });
    return out;
  }

  // ---------------------------------------------------------------- OOXML 包
  function stylesXml() {
    return XML_HEAD + '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="宋体" w:cs="Times New Roman"/><w:sz w:val="21"/><w:szCs w:val="21"/><w:lang w:val="en-US" w:eastAsia="zh-CN"/></w:rPr></w:rPrDefault>' +
      '<w:pPrDefault><w:pPr><w:spacing w:after="60" w:line="320" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
      '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="60" w:line="320" w:lineRule="auto"/></w:pPr></w:style>' +
      '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:before="120" w:after="120"/><w:jc w:val="center"/></w:pPr><w:rPr><w:rFonts w:eastAsia="黑体"/><w:b/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr></w:style>' +
      '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="260" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:rFonts w:eastAsia="黑体"/><w:b/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:style>' +
      '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="160" w:after="80"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:rFonts w:eastAsia="黑体"/><w:b/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:style>' +
      '</w:styles>';
  }

  function buildDocx(bodyXml, opts) {
    opts = opts || {};
    const title = esc(opts.title || "文档");
    const now = new Date();
    const iso = now.toISOString().replace(/\.\d{3}Z$/, "Z");
    const documentXml = XML_HEAD + `<w:document ${W_NS}><w:body>${bodyXml}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="720" w:footer="720" w:gutter="0"/><w:cols w:space="425"/><w:docGrid w:type="lines" w:linePitch="312"/></w:sectPr></w:body></w:document>`;
    const contentTypes = XML_HEAD + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
      '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
      '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
      '</Types>';
    const rootRels = XML_HEAD + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
      '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>' +
      '</Relationships>';
    const docRels = XML_HEAD + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>';
    const core = XML_HEAD + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
      `<dc:title>${title}</dc:title><dc:creator>kk-Ai ExamBoost</dc:creator><cp:lastModifiedBy>kk-Ai ExamBoost</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">${iso}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${iso}</dcterms:modified></cp:coreProperties>`;
    const app = XML_HEAD + '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>kk-Ai ExamBoost</Application></Properties>';
    return zipStore([
      { name: "[Content_Types].xml", content: contentTypes },
      { name: "_rels/.rels", content: rootRels },
      { name: "word/document.xml", content: documentXml },
      { name: "word/styles.xml", content: stylesXml() },
      { name: "word/_rels/document.xml.rels", content: docRels },
      { name: "docProps/core.xml", content: core },
      { name: "docProps/app.xml", content: app },
    ]);
  }

  // ---------------------------------------------------------------- 通用构建辅助
  function safeName(title) {
    return String(title || "文档").replace(/[\\/:*?"<>|\r\n]+/g, "_").trim().slice(0, 80) || "文档";
  }
  function optionLabel(o, idx) {
    const s = String(o == null ? "" : o).trim();
    if (/^[A-Ha-h][.、．)）:：\s]/.test(s)) return s;
    return String.fromCharCode(65 + idx) + ". " + s;
  }
  function optionLetter(o, idx) {
    const s = String(o == null ? "" : o).trim();
    const m = s.match(/^([A-Ha-h])[.、．)）:：\s]/);
    return (m ? m[1] : String.fromCharCode(65 + idx)).toUpperCase();
  }
  function chooseTwoCols(labels) {
    return labels.length > 1 && labels.length % 2 === 0 && labels.every((x) => x.length <= 24);
  }
  function optionsXml(options, base, columnsPref) {
    const labels = (options || []).filter((x) => String(x == null ? "" : x).trim() !== "").map(optionLabel);
    if (!labels.length) return "";
    let xml = "";
    const two = columnsPref === "double" ? (labels.length > 1 && labels.length % 2 === 0) : columnsPref === "single" ? false : chooseTwoCols(labels);
    if (two) {
      for (let i = 0; i < labels.length; i += 2) {
        xml += para(`${labels[i]}\t${labels[i + 1]}`, Object.assign({}, base, { indentLeft: 420, tabs: [4300], after: 20, keepNext: true }));
      }
    } else {
      labels.forEach((x) => { xml += para(x, Object.assign({}, base, { indentLeft: 420, after: 20, keepNext: true })); });
    }
    return xml;
  }
  function isSubjective(type) {
    return /解答|作文|简答|计算|证明|应用|论述/.test(String(type || ""));
  }
  function answerLinesFor(sec, q) {
    const type = String(sec.type || "");
    if (/作文/.test(type)) return 8;
    if (/解答|计算|证明|论述/.test(type)) return 5;
    if (/简答|应用|其他/.test(type)) return 3;
    if (/填空|判断/.test(type)) return 1;
    return 0;
  }
  function paperLayout(meta) {
    const m = meta || {};
    const src = (m.layout && typeof m.layout === "object") ? m.layout : {
      seal_line: m.seal_line, columns: m.columns, answer_space: m.answer_space,
      answer_card: m.answer_card, include_answers: m.include_answers, score_table: m.score_table,
    };
    return {
      seal_line: src.seal_line !== false,
      columns: src.columns === "double" ? "double" : "single",
      answer_space: src.answer_space !== false,
      answer_card: Boolean(src.answer_card),
      include_answers: src.include_answers !== false,
      score_table: src.score_table !== false,
    };
  }
  function cleanInstructions(list) {
    if (!Array.isArray(list)) return [];
    return list.map((x) => String(x == null ? "" : x).trim()).filter(Boolean).slice(0, 8);
  }

  // ---------------------------------------------------------------- 试卷 Word
  function buildPaperBody(paper) {
    const m = (paper && paper.meta) || {};
    const layout = paperLayout(m);
    const title = String(m.title || `${m.subject || "综合"}试卷`);
    const school = String(m.school || "").trim();
    const examNote = String(m.exam_note || "").trim();
    const instructions = cleanInstructions(m.instructions);
    const sections = Array.isArray(paper && paper.sections) ? paper.sections : [];
    const all = [];
    sections.forEach((sec) => {
      (sec.questions || []).forEach((q) => all.push({ sec, q }));
    });
    const totalScore = all.reduce((n, x) => n + (Number(x.q.score) || 0), 0);
    let xml = "";
    if (layout.seal_line) {
      xml += para("密　　封　　线　　内　　不　　要　　答　　题", { align: "center", sz: 17, color: "777777", after: 80 });
    }
    xml += para(title, { style: "Title", align: "center", b: true, sz: 36, font: "黑体", after: 100 });
    const metaBits = [];
    if (school) metaBits.push(school);
    if (m.stage || m.subject) metaBits.push([m.stage, m.subject].filter(Boolean).join(" "));
    metaBits.push(`考试时间：${Number(m.duration) || 90} 分钟`);
    metaBits.push(`满分：${totalScore} 分`);
    if (examNote) metaBits.push(examNote);
    xml += para(metaBits.join(" ｜ "), { align: "center", sz: 21, color: "555555", after: 80 });
    xml += `<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="8" w:space="1" w:color="333333"/></w:pBdr><w:spacing w:after="100"/></w:pPr></w:p>`;
    if (instructions.length) {
      xml += para([{ text: "考生须知：", b: true, sz: 19 }, { text: instructions.map((x, i) => `${i + 1}. ${x}`).join("　"), sz: 19, color: "444444" }], { line: 300, after: 100 });
    }
    xml += para("姓名：______________　　班级：______________　　学号：______________", { sz: 22, after: 100 });
    if (layout.score_table) {
      xml += tableXml([
        [{ text: "得 分", b: true, fill: "F2F2F2" }, { text: "评卷人", b: true, fill: "F2F2F2" }],
        [{ text: "", height: 520 }, { text: "", height: 520 }],
      ], { widths: [4500, 4500], rowHeight: 520, sz: 21 });
      xml += para("", { after: 80 });
    }
    let num = 0;
    const numbered = [];
    sections.forEach((sec) => {
      const qs = Array.isArray(sec.questions) ? sec.questions : [];
      if (!qs.length) return;
      const secType = String(sec.type || "");
      const secScore = Number(sec.score) || (Number(qs[0] && qs[0].score) || 0);
      const secNote = String(sec.note || "").trim();
      const head = `${sec.section || "大题"}${secNote ? `（${secNote}）` : ""}（共 ${qs.length} 题，每题 ${secScore} 分，共 ${qs.length * secScore} 分）`;
      xml += para(head, { style: "Heading2", b: true, sz: 24, font: "黑体", before: 240, after: 90, keepNext: true });
      let wantSpace = sec.answer_space;
      if (wantSpace === undefined || wantSpace === null) wantSpace = isSubjective(secType) || /填空|判断/.test(secType);
      if (layout.answer_space === false) wantSpace = sec.answer_space === true;
      qs.forEach((q) => {
        num += 1;
        numbered.push({ sec, q, num });
        const stem = String(q.question || "").replace(/\n+/g, "\n");
        xml += para([{ text: `${num}. `, b: true }, { text: stem }], { sz: 21, line: 340, after: q.options && q.options.length ? 20 : 60, keepNext: Boolean((q.options && q.options.length) || wantSpace) });
        if (q.options && q.options.length) {
          xml += optionsXml(q.options, { sz: 21, line: 320, keepNext: wantSpace || Boolean(q.source) }, layout.columns);
        }
        if (wantSpace) {
          const lines = answerLinesFor(sec, q);
          if (lines > 0) xml += writingLines(lines);
        }
        if (m.show_source && q.source) {
          xml += para(`来源：${q.source}`, { indentLeft: 420, sz: 18, color: "777777", after: 60 });
        }
      });
    });
    if (layout.answer_card) {
      const cardRows = numbered.filter((x) => /选择/.test(String(x.sec.type || "")));
      if (cardRows.length) {
        xml += para("答题卡（选择题）", { style: "Heading1", align: "center", pageBreakBefore: true, b: true, sz: 28, font: "黑体", after: 140 });
        const rows = [[{ text: "题号", b: true, fill: "F2F2F2" }, { text: "请用 2B 铅笔填涂", b: true, fill: "F2F2F2" }]];
        cardRows.forEach((x) => {
          const opts = (x.q.options || []).slice(0, 6).map((o, i) => `[${optionLetter(o, i)}]`).join("　　");
          rows.push([String(x.num), opts]);
        });
        xml += tableXml(rows, { widths: [1200, 7800], sz: 20 });
      }
    }
    if (layout.include_answers) {
      xml += para("参考答案与解析", { style: "Heading1", align: "center", pageBreakBefore: true, b: true, sz: 28, font: "黑体", after: 160 });
      numbered.forEach((x) => {
        const q = x.q;
        const runs = [{ text: `${x.num}. `, b: true }, { text: `答案：${q.answer || "（未提供答案）"}`, b: true }];
        if (q.ai) runs.push({ text: "（AI 生成，请审核）", color: "C0504D", sz: 18 });
        xml += para(runs, { sz: 21, after: (q.explanation ? 30 : 100), keepNext: Boolean(q.explanation) });
        if (q.explanation) xml += para([{ text: "解析：", b: true }, { text: String(q.explanation) }], { indentLeft: 240, sz: 20, color: "444444", line: 320, after: 100 });
      });
    }
    return { xml, title, count: numbered.length, totalScore };
  }

  function buildPaperBytes(paper) {
    const b = buildPaperBody(paper);
    return buildDocx(b.xml, { title: b.title });
  }

  // ---------------------------------------------------------------- 练习册 / 错题册 Word
  function buildQuizBody(title, subject, questions, opts) {
    opts = opts || {};
    const qs = Array.isArray(questions) ? questions.filter((q) => q && String(q.question || "").trim()) : [];
    const showAnswers = opts.includeAnswers !== false;
    let xml = "";
    xml += para(String(title || "练习册"), { style: "Title", align: "center", b: true, sz: 36, font: "黑体", after: 100 });
    xml += para(`${subject || "综合"} · 共 ${qs.length} 题${opts.note ? " · " + opts.note : ""}`, { align: "center", sz: 21, color: "555555", after: 80 });
    xml += `<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="8" w:space="1" w:color="333333"/></w:pBdr><w:spacing w:after="100"/></w:pPr></w:p>`;
    xml += para("姓名：______________　　日期：______________　　用时：________ 分钟", { sz: 21, after: 80 });
    xml += para(String(opts.instructions || "使用说明：先独立完成全部题目，再翻到最后一页对照参考答案与解析；错题请写清错因。"), { sz: 19, color: "555555", after: 140 });
    if (!qs.length) xml += para("（暂无题目）", { align: "center", color: "777777", before: 200 });
    qs.forEach((q, i) => {
      const num = i + 1;
      const qType = String(q.type || (q.options && q.options.length ? "选择" : ""));
      xml += para([{ text: `${num}. `, b: true }, { text: String(q.question || "").replace(/\n+/g, "\n") }], { sz: 21, line: 340, after: q.options && q.options.length ? 20 : 60, keepNext: Boolean(q.options && q.options.length) });
      if (q.options && q.options.length) xml += optionsXml(q.options, { sz: 21, line: 320, keepNext: true }, "auto");
      const lines = q.options && q.options.length ? 0 : (/解答|计算|证明|作文|简答|应用|论述/.test(qType) ? 5 : 3);
      if (lines) xml += writingLines(lines);
      if (opts.showMeta && (q.knowledge || q.subject)) {
        xml += para([q.knowledge ? `知识点：${q.knowledge}` : "", q.subject ? `科目：${q.subject}` : ""].filter(Boolean).join("　"), { indentLeft: 420, sz: 17, color: "777777", after: 60 });
      }
    });
    if (showAnswers) {
      xml += para(opts.answerTitle || "参考答案与解析", { style: "Heading1", align: "center", pageBreakBefore: true, b: true, sz: 28, font: "黑体", after: 160 });
      qs.forEach((q, i) => {
        const runs = [{ text: `${i + 1}. `, b: true }, { text: `答案：${q.answer || q.correct_answer || "（未提供答案）"}`, b: true }];
        if (q.ai) runs.push({ text: "（AI 生成，请审核）", color: "C0504D", sz: 18 });
        const expl = String(q.explanation || "").trim();
        xml += para(runs, { sz: 21, after: expl ? 30 : 100, keepNext: Boolean(expl) });
        if (expl) xml += para([{ text: "解析：", b: true }, { text: expl }], { indentLeft: 240, sz: 20, color: "444444", line: 320, after: 100 });
        if (q.provenance) {
          const provTxt = { material: "🟢 来自资料", ai: "🟡 AI 补充", generated: "⚠️ AI 生成，请审核" }[q.provenance] || "";
          if (provTxt) xml += para(`可信度标注：${provTxt}${q.source_para ? " · 出处：资料 " + q.source_para : ""}`, { indentLeft: 240, sz: 18, color: "777777", after: 80 });
        }
        if (opts.showMeta && q.knowledge) xml += para(`知识点：${q.knowledge}`, { indentLeft: 240, sz: 18, color: "777777", after: 80 });
      });
    }
    return { xml, title: safeName(title || "练习册"), count: qs.length };
  }

  function buildQuizBytes(title, subject, questions, opts) {
    const b = buildQuizBody(title, subject, questions, opts);
    return buildDocx(b.xml, { title: b.title });
  }

  function buildMistakesBody(items, opts) {
    opts = opts || {};
    const list = Array.isArray(items) ? items.filter(Boolean) : [];
    const title = opts.title || "错题重练卷";
    let xml = "";
    xml += para(title, { style: "Title", align: "center", b: true, sz: 36, font: "黑体", after: 100 });
    xml += para(`共 ${list.length} 题 · ${opts.date || new Date().toISOString().slice(0, 10)}`, { align: "center", sz: 21, color: "555555", after: 80 });
    xml += para("姓名：______________　　日期：______________　　（先独立重做，再对照答案）", { sz: 21, after: 140 });
    list.forEach((m, i) => {
      xml += para([{ text: `${i + 1}. `, b: true }, { text: String(m.question || "") }], { sz: 21, line: 340, after: m.options && m.options.length ? 20 : 60, keepNext: Boolean(m.options && m.options.length) });
      if (m.options && m.options.length) xml += optionsXml(m.options, { sz: 21, line: 320, keepNext: true }, "auto");
      xml += writingLines(m.options && m.options.length ? 0 : 3);
      const foot = ["科目：" + (m.subject || "—"), m.knowledge ? "知识点：" + m.knowledge : "", "错因：" + (m.reason || "—")].filter(Boolean).join("　");
      xml += para(foot, { indentLeft: 420, sz: 17, color: "777777", after: 120 });
    });
    xml += para("参考答案与解析", { style: "Heading1", align: "center", pageBreakBefore: true, b: true, sz: 28, font: "黑体", after: 160 });
    list.forEach((m, i) => {
      xml += para([{ text: `${i + 1}. `, b: true }, { text: `正确答案：${m.correct_answer || m.answer || "—"}`, b: true }], { sz: 21, after: m.explanation || m.note ? 30 : 100, keepNext: Boolean(m.explanation || m.note) });
      if (m.explanation) xml += para([{ text: "解析：", b: true }, { text: String(m.explanation) }], { indentLeft: 240, sz: 20, color: "444444", line: 320, after: 60 });
      if (m.note) xml += para([{ text: "我的笔记：", b: true }, { text: String(m.note) }], { indentLeft: 240, sz: 20, color: "444444", line: 320, after: 60 });
      xml += para("", { after: 60 });
    });
    return { xml, title };
  }

  function buildMistakesBytes(items, opts) {
    const b = buildMistakesBody(items, opts);
    return buildDocx(b.xml, { title: b.title });
  }

  function downloadDocx(bytes, filename) {
    if (typeof document === "undefined") return false;
    const blob = new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = /\.docx$/i.test(filename) ? filename : filename + ".docx";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    return true;
  }

  return {
    buildDocx, buildPaperBytes, buildQuizBytes, buildMistakesBytes,
    downloadDocx,
    safeName,
    filenameForPaper: (paper) => safeName(((paper && paper.meta && paper.meta.title) || "试卷")) + ".docx",
  };
});
