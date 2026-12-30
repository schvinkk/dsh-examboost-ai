import test from "node:test";
import assert from "node:assert/strict";
import {
  buildExamLog, examLogBrief, ruleGradePayload, mergeAiGradeResults, generatePlan, allocateScoreCaps,
} from "../supabase/functions/examboost-data/domain.mjs";

test("Edge buildExamLog scores, excludes open questions and builds breakdowns", () => {
  const details = [
    { id: "q1", answered: true, correct: true, has_answer: true, subject: "数学", knowledge: "方程", chapter: "代数", difficulty: 1, type: "选择题" },
    { id: "q2", answered: true, correct: false, has_answer: true, subject: "数学", knowledge: "方程", chapter: "代数", difficulty: 2, type: "选择题" },
    { id: "q3", answered: false, correct: null, has_answer: true, subject: "数学", knowledge: "分数", chapter: "代数", difficulty: 1, type: "填空题" },
    { id: "q4", answered: true, correct: null, has_answer: false, subject: "数学", knowledge: "开放题", chapter: "综合", difficulty: 3, type: "解答题" },
  ];
  const log = buildExamLog(details, { title: "模拟", elapsed_sec: 125, marked: 2, duration_min: 30 }, null, new Date("2026-12-30T10:00:00Z"));
  assert.equal(log.total, 4);
  assert.equal(log.total_scored, 3);
  assert.equal(log.correct, 1);
  assert.equal(log.wrong, 2);
  assert.equal(log.blank, 1);
  assert.equal(log.score, 33.3);
  assert.equal(log.marked, 2);
  assert.deepEqual(log.by_difficulty.map((x) => x.name), ["基础", "提高"]);
  assert.equal(log.by_knowledge[0].name, "分数");
  assert.equal(log.weak_points[0].name, "分数");
  assert.ok(!log.by_knowledge.some((x) => x.name === "开放题"));
  assert.equal(log.details.length, 4);
  assert.equal(log.comparison.prev_id, undefined);

  const brief = examLogBrief(log);
  assert.equal(brief.score, 33.3);
  assert.equal("details" in brief, false);
});

test("Edge buildExamLog compares with previous exam", () => {
  const prev = { id: "exam_old", score: 50, accuracy: 50, elapsed_sec: 200, created: "2026-12-20T10:00:00" };
  const log = buildExamLog([
    { id: "q1", answered: true, correct: true, has_answer: true, knowledge: "K", difficulty: 1 },
    { id: "q2", answered: true, correct: false, has_answer: true, knowledge: "K", difficulty: 1 },
  ], { elapsed_sec: 100 }, prev, new Date("2026-12-30T10:00:00Z"));
  assert.equal(log.score, 50);
  assert.equal(log.comparison.prev_id, "exam_old");
  assert.equal(log.comparison.score_delta, 0);
  assert.equal(log.comparison.duration_delta, -100);
});

test("Edge ruleGradePayload mirrors Python for choice, fraction, blank, open", () => {
  const payload = ruleGradePayload([
    { no: 1, question: "1+1", student_answer: "2", correct_answer: "2", knowledge: "加法" },
    { no: 2, question: "分数", student_answer: "0.5", correct_answer: "1/2", knowledge: "分数" },
    { no: 3, question: "选择", student_answer: "B", correct_answer: "A", knowledge: "概念" },
    { no: 4, question: "空", student_answer: "", correct_answer: "x=3", knowledge: "方程" },
    { no: 5, question: "开放", student_answer: "略", correct_answer: "", knowledge: "开放" },
  ], 100, "标准");
  assert.deepEqual(payload.results.map((r) => r.correct), [true, true, false, false, null]);
  assert.deepEqual(payload.results.map((r) => r.score), [20, 20, 0, 0, 0]);
  assert.equal(payload.results[3].error_type, "未作答");
  assert.equal(payload.results[4].confidence, 0);
  assert.equal(payload.stats.score, 40);
  assert.equal(payload.stats.accuracy, 40);
  assert.equal(payload.stats.correct_count, 2);
  assert.equal(payload.stats.blank_count, 1);
});

test("Edge mergeAiGradeResults handles partial scores and invalid error_type", () => {
  const clean = [
    { no: 1, question: "解方程", student_answer: "x=2", correct_answer: "x=3", knowledge: "方程" },
    { no: 2, question: "简答", student_answer: "要点一", correct_answer: "要点一、要点二", knowledge: "概念" },
  ];
  const payload = mergeAiGradeResults(clean, [
    { no: 1, correct: false, partial: 0, comment: "移项错", suggestion: "注意符号", knowledge: "方程", error_type: "计算失误", confidence: 0.92 },
    { no: 2, correct: false, partial: "50%", comment: "答到一半", suggestion: "补全要点", knowledge: "概念", error_type: "不存在的错因", confidence: "0.8" },
  ], "整体不错", 100, "标准");
  const [r1, r2] = payload.results;
  assert.equal(r1.correct, false);
  assert.equal(r1.score, 0);
  assert.equal(r1.comment, "移项错");
  assert.equal(r2.correct, false);
  assert.equal(r2.partial, 50);
  assert.equal(r2.score, 25);
  assert.ok(["知识漏洞", "概念混淆", "审题偏差", "计算失误", "方法不当", "表达不规范", "粗心漏答", "未作答", "其他"].includes(r2.error_type));
  assert.equal(payload.summary, "整体不错");
  assert.equal(payload.stats.score, 25);
  assert.equal(payload.stats.partial_count, 1);
});

test("Edge generatePlan includes daily blocks whose minutes sum to daily total", () => {
  const { plan } = generatePlan({ exam_date: "2027-03-01", daily_hours: 2, subject: "数学" }, new Date("2026-12-30T00:00:00Z"));
  assert.deepEqual(plan.daily_blocks.map((b) => b.name), ["复习旧知", "专项学习", "练习巩固", "复盘整理"]);
  assert.equal(plan.daily_blocks.reduce((s, b) => s + b.minutes, 0), 120);
  assert.equal(plan.milestones.length, 3);
  assert.equal(plan.milestones[2].date, "2027-03-01");
  assert.equal(plan.tips.length, 4);
});

test("Edge mergeAiGradeResults falls back to rule when AI item missing", () => {
  const clean = [{ no: 1, question: "1+1", student_answer: "2", correct_answer: "2", knowledge: "加法" }];
  const payload = mergeAiGradeResults(clean, [], "", 100, "标准");
  assert.equal(payload.results[0].correct, true);
  assert.equal(payload.results[0].score, 100);
  assert.equal(payload.stats.score, 100);
});


test("Edge score caps sum exactly to total and avoid 100.2 rounding drift", () => {
  const clean = Array.from({ length: 6 }, (_, i) => ({
    no: i + 1, question: `Q${i + 1}`, student_answer: "2", correct_answer: "2", knowledge: "加法",
  }));
  assert.deepEqual(allocateScoreCaps(100, 6), [16.7, 16.7, 16.7, 16.7, 16.6, 16.6]);
  const payload = ruleGradePayload(clean, 100, "标准");
  const caps = payload.results.map((r) => r.max_score);
  assert.equal(Math.round(caps.reduce((a, b) => a + b, 0) * 10) / 10, 100);
  assert.equal(payload.stats.score, 100);
  assert.equal(payload.stats.accuracy, 100);
  const merged = mergeAiGradeResults(clean, [], "", 100, "标准");
  assert.equal(Math.round(merged.results.reduce((a, r) => a + r.max_score, 0) * 10) / 10, 100);
  assert.equal(merged.stats.score, 100);
});
