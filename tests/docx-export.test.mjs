import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const W = require(path.join(ROOT, "app/static/docx.js"));

function readStoreZip(buf) {
  const entries = new Map();
  const eocdSig = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.subarray(i, i + 4).equals(eocdSig)) { eocd = i; break; }
  }
  assert.ok(eocd >= 0, "EOCD not found");
  const count = buf.readUInt16LE(eocd + 10);
  let pos = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(pos), 0x02014b50);
    const method = buf.readUInt16LE(pos + 10);
    const size = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOff = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    assert.equal(method, 0, "store zip expected");
    assert.equal(buf.readUInt32LE(localOff), 0x04034b50);
    const ln = buf.readUInt16LE(localOff + 26);
    const le = buf.readUInt16LE(localOff + 28);
    const start = localOff + 30 + ln + le;
    entries.set(name, buf.subarray(start, start + size).toString("utf8"));
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

const samplePaper = {
  meta: {
    title: "七年级数学期中模拟卷", subject: "数学", stage: "初中", duration: 90, school: "示例中学",
    instructions: ["答题前填写姓名", "选择题用 2B 铅笔"],
    layout: { seal_line: true, columns: "single", answer_space: true, answer_card: true, include_answers: true, score_table: true },
  },
  sections: [
    { section: "一、选择题", type: "选择题", score: 3, questions: [
      { question: "最小的数是（ ）。", options: ["A. -3", "B. -1", "C. 0", "D. 2"], answer: "A", explanation: "负数越小越靠左。", score: 3 },
      { question: "2+3×4=（ ）。", options: ["A. 20", "B. 14", "C. 12", "D. 9"], answer: "B", explanation: "先乘除后加减。", score: 3, ai: true },
    ] },
    { section: "二、解答题", type: "解答题", score: 10, questions: [
      { question: "解方程 2x+5=13。", answer: "x=4", explanation: "移项得 2x=8。", score: 10 },
    ] },
  ],
};

test("docx.js builds a valid editable paper package with tables and answer key", () => {
  const bytes = W.buildPaperBytes(samplePaper);
  assert.equal(bytes[0], 0x50); assert.equal(bytes[1], 0x4b);
  const entries = readStoreZip(Buffer.from(bytes));
  assert.equal(entries.size, 7);
  for (const name of ["[Content_Types].xml", "_rels/.rels", "word/document.xml", "word/styles.xml", "word/_rels/document.xml.rels", "docProps/core.xml", "docProps/app.xml"]) {
    assert.ok(entries.has(name), "missing " + name);
  }
  const doc = entries.get("word/document.xml");
  assert.ok(doc.includes("七年级数学期中模拟卷"));
  assert.ok(doc.includes("密　　封　　线　　内　　不　　要　　答　　题"));
  assert.ok(doc.includes("<w:tbl>"), "score table + answer card expected");
  assert.ok(doc.includes("[A]"), "answer card expected");
  assert.ok(doc.includes("参考答案与解析"));
  assert.ok(doc.includes("x=4"));
  assert.ok(doc.includes("AI 生成，请审核"));
  assert.ok(doc.includes("B0B0B0"), "writing lines expected");
  assert.ok(!/\bundefined\b/.test(doc));
  assert.ok(entries.get("[Content_Types].xml").includes("wordprocessingml.document.main+xml"));
});

test("docx.js quiz and mistakes exports include options, answers, provenance and metadata", () => {
  const q = W.buildQuizBytes("一元一次方程练习册", "数学", [
    { question: "若 x=2 是 ax-4=0 的解，则 a=（ ）。", options: ["A. 1", "B. 2", "C. 3", "D. 4"], answer: "B", explanation: "代入得 a=2。", knowledge: "一元一次方程", provenance: "material", source_para: "[1]" },
    { question: "解方程 3x-7=8。", answer: "x=5", explanation: "3x=15。", knowledge: "一元一次方程" },
  ], { includeAnswers: true, showMeta: true });
  const qdoc = readStoreZip(Buffer.from(q)).get("word/document.xml");
  assert.ok(qdoc.includes("一元一次方程练习册"));
  assert.ok(qdoc.includes("使用说明"));
  assert.ok(qdoc.includes("🟢 来自资料"));
  assert.ok(qdoc.includes("出处：资料 [1]"));
  assert.ok(qdoc.includes("参考答案与解析"));
  assert.ok(qdoc.includes("x=5"));
  const m = W.buildMistakesBytes([
    { question: "下列运算正确的是（ ）。", options: ["A. a+a", "B. a·a=a²"], answer: "B", correct_answer: "B", explanation: "同底数幂相乘。", subject: "数学", knowledge: "幂的运算", reason: "概念混淆", note: "别混淆" },
  ], { date: "2026-12-30" });
  const mdoc = readStoreZip(Buffer.from(m)).get("word/document.xml");
  assert.ok(mdoc.includes("错题重练卷"));
  assert.ok(mdoc.includes("科目：数学"));
  assert.ok(mdoc.includes("我的笔记："));
  assert.ok(mdoc.includes("概念混淆"));
});

test("docx.js XML-escapes user content and sanitizes filenames", () => {
  const bytes = W.buildQuizBytes("A/B:C<D>", "综合", [
    { question: "含特殊字符 < & > \" ' 的题", options: ["A. <x>", "B. &y"], answer: "A", explanation: "</w:t></w:r><w:r><w:t>注入" },
  ], { includeAnswers: true });
  const doc = readStoreZip(Buffer.from(bytes)).get("word/document.xml");
  assert.ok(doc.includes("&lt; &amp; &gt; &quot; &apos;"));
  assert.ok(doc.includes("&lt;/w:t&gt;&lt;/w:r&gt;"));
  assert.ok(!doc.includes("<x>"));
  assert.equal(W.filenameForPaper({ meta: { title: 'A/B:C*D?"E"|F' } }), "A_B_C_D_E_F.docx");
  const empty = W.buildPaperBytes({ meta: {}, sections: [] });
  assert.equal(readStoreZip(Buffer.from(empty)).size, 7);
});
