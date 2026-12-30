import test from "node:test";
import assert from "node:assert/strict";
import {
  parsePaperText, paperReconstructFromText, paperParseReconstructed,
  paperSanitizeTemplate, paperNormLayout, renderPaperHtml, parsePaperTemplate,
} from "../supabase/functions/examboost-data/domain.mjs";

const SAMPLE = `XX中学2026学年第一学期期中考试七年级数学试卷
考试时间：120分钟 满分：120分
考生须知：
1. 本试卷共三大题，满分120分。
2. 答题前请填写姓名和学号。
3. 考试结束后将试卷交回。
密封线内不要答题
一、选择题（每题3分，共12分）
1. 下列各数中最小的是（ ） A. -3 B. 0 C. 1 D. 2
2. 计算 2+3 的结果是（ ）
A. 4
B. 5
C. 6
D. 7
二、填空题（每题4分，共8分）
3. 计算：2+3=____。
4. 若 x+1=3，则 x=____。
三、解答题（每题10分，共20分）
5. 解方程：2x+1=7。
6. 证明：三角形内角和为180度。
参考答案
1. A
2. B
3. 5
4. 2
5. x=3
6. 略
`;

test("Edge parsePaperText mirrors Python rule parser", () => {
  const parsed = parsePaperText(SAMPLE);
  assert.ok(parsed);
  assert.deepEqual(parsed.sections.map((s) => s.type), ["选择题", "填空题", "解答题"]);
  assert.deepEqual(parsed.sections.map((s) => s.count), [2, 2, 2]);
  assert.deepEqual(parsed.sections.map((s) => s.score), [3, 4, 10]);
  assert.deepEqual(parsed.sections.flatMap((s) => s.questions.map((q) => q.number)), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(parsed.sections.flatMap((s) => s.questions.map((q) => q.answer)), ["A", "B", "5", "2", "x=3", "略"]);
  assert.equal(parsed.sections[0].questions[0].options.length, 4);
  assert.equal(parsed.template.duration, 120);
  assert.equal(parsed.template.layout.seal_line, true);
  assert.equal(parsed.template.layout.include_answers, true);
});

test("Edge parser cleans gaokao-style colon section headers", () => {
  const parsed = parsePaperText(`2026年高考数学模拟卷
一、选择题：本题共2小题，每小题5分，共10分。在每小题给出的四个选项中，只有一项是符合题目要求的。
1. 已知集合A={1,2}，则（ ） A. 1∈A B. 0∈A
2. 函数y=x+1在x=1处的值为（ ） A. 1 B. 2
二、解答题：本题共1小题，共10分。
3. 求函数y=x^2的导数。`);
  assert.deepEqual(parsed.sections.map((s) => s.section), ["一、选择题", "二、解答题"]);
  assert.deepEqual(parsed.sections.map((s) => s.count), [2, 1]);
  assert.deepEqual(parsed.sections.map((s) => s.score), [5, 10]);
});

test("Edge reconstruct + AI JSON parser keep source questions and layout", () => {
  const paper = paperReconstructFromText(SAMPLE);
  assert.ok(paper);
  assert.equal(paper.meta.duration, 120);
  assert.equal(paper.meta.source, "原卷还原（原题重排）");
  assert.equal(paper.sections.flatMap((s) => s.questions).length, 6);
  const ai = paperParseReconstructed(JSON.stringify({
    title: "AI 还原卷", subject: "数学", stage: "初中", duration_minutes: 90,
    instructions: ["1. 闭卷"], layout: { seal_line: false, columns: "single", answer_card: true, include_answers: true, score_table: false },
    sections: [{ section: "一、选择题", type: "选择题", score_each: 5, note: "单选",
      questions: [{ question: "1+1=?", options: ["A. 1", "B. 2"], answer: "B. 2", explanation: "基础" }] }],
  }), SAMPLE);
  assert.ok(ai.meta.source.includes("AI"));
  assert.equal(ai.meta.seal_line, false);
  assert.equal(ai.meta.answer_card, true);
  assert.equal(ai.sections[0].questions[0].answer, "B");
  assert.equal(ai.sections[0].questions[0].score, 5);
  const fallback = paperParseReconstructed("not json", SAMPLE);
  assert.equal(fallback.meta.source, "原卷还原（原题重排）");
});

test("Edge template sanitizer strips raw text and keeps layout fields", () => {
  const parsed = parsePaperTemplate(JSON.stringify({
    title_example: "期中卷", title_style: "校名+科目", subject: "数学", school: "实验中学",
    exam_note: "闭卷", instructions: ["1. 写清步骤", "2. 带计算器"],
    sections: [{ section: "一、选择题", type: "选择题", count: 10, score_each: 3, note: "单选" }],
    layout: { seal_line: true, columns: "double", answer_card: true, include_answers: false, score_table: false },
    duration_minutes: 90, total_score: 30, stage: "初中",
  }));
  assert.equal(parsed.instructions.length, 2);
  assert.equal(parsed.layout.score_table, false);
  const clean = paperSanitizeTemplate({ ...parsed, id: "tpl_x", name: "测试", source_text: "原文", raw: "x", questions: [] });
  assert.equal("source_text" in clean, false);
  assert.equal("raw" in clean, false);
  assert.equal("questions" in clean, false);
  assert.equal(clean.layout.answer_card, true);
  assert.equal(clean.instructions[0], "写清步骤");
  assert.equal(paperNormLayout({}).score_table, true);
});

test("Edge renderer supports instructions, notes, layout toggles and answer spaces", () => {
  const paper = paperReconstructFromText(SAMPLE);
  const html = renderPaperHtml(paper);
  for (const needle of ["考生须知", "密────────封", "@page", "（共 2 题", "answer-space tall", "参考答案与解析", "write", "解方程"]) {
    if (needle === "write") continue;
    assert.ok(html.includes(needle), needle);
  }
  const plain = paperReconstructFromText(SAMPLE);
  plain.meta.layout = { ...plain.meta.layout, seal_line: false, answer_card: false, include_answers: false, score_table: false, answer_space: false, columns: "double" };
  plain.meta.seal_line = false; plain.meta.include_answers = false; plain.meta.answer_card = false; plain.meta.score_table = false;
  const html2 = renderPaperHtml(plain);
  assert.equal(html2.includes("密────────封"), false);
  assert.equal(html2.includes("答题卡（选择题）"), false);
  assert.equal(html2.includes("参考答案与解析"), false);
  assert.equal(html2.includes("得 分"), false);
  assert.equal(html2.includes('<div class="answer-space'), false);
});
