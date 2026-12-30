import test from "node:test";
import assert from "node:assert/strict";
import {
  addCheckin,
  applyAnswer,
  addMistake,
  addNote,
  buildWeekly,
  generatePlan,
  bktUpdate,
  buildStats,
  calcStreak,
  clearMistake,
  deleteMistake,
  deleteNote,
  dueCards,
  fsrsDueCount,
  fsrsReview,
  findSensitiveDataKeys,
  splitMaterialPassages,
  makeMaterial,
  buildLearningReport,
  makeSource,
  mutatePanFavorites,
  marketPayload,
  OFFICIAL_SOURCES,
  normalizePaperBlueprint,
  assemblePaperFromBank,
  suggestPaperBlueprint,
  updateMistake,
  paperBrief,
  renderPaperHtml,
  parsePaperTemplate,
  blueprintFromTemplate,
  k12Meta,
  k12Topics,
  k12TopicDetail,
  k12PrereqChain,
  k12Subgraph,
  k12ConvertQuestion,
  k12FilterQuestions,
  k12Search,
  k12DiagnosePack,
  listMistakes,
  reviewSummary,
  updateKnowledge,
  normalizeProfile,
  normalizeQuestion,
  queryQuestions,
  questionFacets,
  questionFacetsV2,
  gradeMatches,
  gradeAnswer,
  profileGreeting,
  STAGES,
  EXAM_GOALS,
} from "../supabase/functions/examboost-data/domain.mjs";

test("streak counts today and consecutive prior days", () => {
  const stats = { by_day: {
    "2026-12-26": {}, "2026-12-25": {}, "2026-12-24": {}, "2026-12-22": {},
  }};
  assert.equal(calcStreak(stats, "2026-12-26"), 4); // preserve legacy one-day tolerance
});

test("streak is zero when latest activity is older than yesterday", () => {
  assert.equal(calcStreak({ by_day: { "2026-12-23": {} } }, "2026-12-26"), 0);
});

test("due cards preserve legacy missing-due behavior", () => {
  const cards = [{ id: "a", due: "2026-12-25" }, { id: "b", due: "2026-12-27" }, { id: "c" }];
  assert.deepEqual(dueCards(cards, "2026-12-26").map((x) => x.id), ["a", "c"]);
});

test("FSRS status treats missing due date as not due", () => {
  const cards = [{ due: "2026-12-25" }, { due: "2026-12-27" }, {}];
  assert.equal(fsrsDueCount(cards, "2026-12-26"), 1);
});

test("backup secret-field scan rejects credential-shaped keys only", () => {
  assert.deepEqual(findSensitiveDataKeys({
    profile: { apiKey: "not-shown" },
    notes: [{ text: "normal content", token_count: 4 }],
  }), ["$.profile.apiKey"]);
});

test("grounded material paragraph matching selects the source section", async () => {
  const { matchMaterialParagraph } = await import("../supabase/functions/examboost-data/ai.mjs");
  const material = { passages: [
    { text: "行政处罚应当遵循公正公开的原则，处罚应与违法行为的事实、性质、情节以及社会危害程度相当。" },
    { text: "行政复议机关收到行政复议申请后，应当在法定期限内进行审查并作出处理。" },
  ] };
  assert.equal(matchMaterialParagraph(material, "行政复议机关收到行政复议申请后，应当审查并作出处理"), "[2]");
  assert.equal(matchMaterialParagraph({ passages: [] }, "没有对应资料"), "");
});

test("AI output parsers salvage JSON and preserve normalized question metadata", async () => {
  const { parseJsonArray, parseJsonObject, parseAiQuestions, buildGroundedGeneratePrompt, groundedSystemPrompt, aiSectionPrompt, buildQuizHtml } =
    await import("../supabase/functions/examboost-data/ai.mjs");
  assert.deepEqual(parseJsonArray('[{"question":"A"},{"question":"B"}]'), [{question:"A"},{question:"B"}]);
  assert.deepEqual(parseJsonObject('prefix ```json\n{"ok":true}\n```'), {ok:true});
  const parsed = parseAiQuestions('{"question":"AI 题目","options":["A. 1","B. 2"],"answer":"A","explanation":"推导"}');
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].ai, true);
  assert.equal(parsed[0].source, "AI 生成 ⚠️（建议教师审核）");
  assert.ok(groundedSystemPrompt().includes("宁可少出，不可编造"));
  const prompt = buildGroundedGeneratePrompt({ passages:[{text:"第一段资料"}] }, 3, "数学", "单选题");
  assert.ok(prompt.includes("[1] 第一段资料"));
  assert.ok(aiSectionPrompt({type:"判断题",count:2}, "综合", "小学").includes("2 道判断题"));
  const html = buildQuizHtml("测试<script>", "数学", parsed);
  assert.ok(html.includes("测试&lt;script&gt;"));
  assert.ok(html.includes("参考答案"));
  assert.ok(!html.includes("<script>测试"));
});

test("material import splits long text, derives stable ids and retains provenance metadata", async () => {
  const text = "第一段内容。".repeat(80) + "\n\n" + "第二段内容。".repeat(20);
  const passages = splitMaterialPassages(text, 80);
  assert.ok(passages.length > 2);
  assert.equal(passages[0].loc, "第1段");
  const now = new Date("2026-12-26T00:00:00Z");
  const one = await makeMaterial("资料", text, "https://example.com/source", "考公", now);
  const two = await makeMaterial("资料", text, "https://example.com/other", "行测", now);
  assert.equal(one.id, two.id);
  assert.equal(one.char_count, text.length);
  assert.equal(one.created, "2026-12-26T00:00:00");
  assert.equal(one.passages[0].loc, "第1段");
});

test("source links and pan favorites validate and mutate per-account data", () => {
  assert.ok(makeSource({ name: "入口", url: "javascript:alert(1)" }).error);
  const source = makeSource({ name: "入口", url: "https://example.com", exam: "考研" });
  assert.equal(source.item.custom, true);
  const added = mutatePanFavorites([], { title: "资料", url: "https://example.com/a" }, "2026-12-26");
  assert.equal(added.item.created, "2026-12-26");
  const removed = mutatePanFavorites(added.items, { action: "delete", id: added.item.id });
  assert.equal(removed.items.length, 0);
  assert.ok(mutatePanFavorites([], {}).error);
  assert.equal(OFFICIAL_SOURCES.length, 8);
});

test("market and learning report preserve existing response fields", () => {
  const market = marketPayload([{ id: "pan-search" }]);
  assert.equal(market.total, 6);
  assert.equal(market.plugins.find((item) => item.id === "pan-search").installed, true);
  const report = buildLearningReport({
    stats: { total: 20, correct: 14, by_subject: { 数学: { total: 10, correct: 8 } } },
    mistakes: [{ status: "待复习" }],
    knowledge: { 代数: { prob: 0.4 } },
    cards: [{ due: "2026-12-25" }],
    checkin: [{ date: "2026-12-26" }],
    papers: [{ id: "p1" }],
  }, "parent", new Date("2026-12-26T00:00:00Z"));
  assert.equal(report.accuracy, 70);
  assert.equal(report.open_mistakes, 1);
  assert.equal(report.due_reviews, 1);
  assert.equal(report.checkin_days, 1);
  assert.equal(report.papers_saved, 1);
  assert.ok(report.parent_brief.length >= 2);
});

test("paper blueprint assembly, template parsing and printable HTML preserve paper contract", () => {
  const blueprint = normalizePaperBlueprint([
    { section: "一、选择题", type: "选择题", count: 2, score: 3 },
    { section: "二、填空题", type: "填空题", count: 1, score: 5 },
  ], "通用");
  const pool = [
    { id: "p1", type: "选择题", question: "题一", options: ["A", "B"], answer: "A", score: 0 },
    { id: "p2", type: "选择题", question: "题二", options: ["A", "B"], answer: "B", score: 0 },
    { id: "p3", type: "填空题", question: "填空____", options: [], answer: "3", score: 0 },
  ];
  const assembled = assemblePaperFromBank(blueprint, pool, 42);
  assert.equal(assembled.sections[0].questions.length, 2);
  assert.equal(assembled.sections[1].questions.length, 1);
  assert.deepEqual(assembled.missing, []);
  const paper = {
    id: "p_test",
    meta: { title: "测试试卷 <script>", subject: "数学", stage: "小学", duration: 60, include_answers: true },
    sections: assembled.sections,
  };
  const brief = paperBrief(paper);
  assert.equal(brief.questions, 3);
  assert.equal(brief.score, 11);
  const html = renderPaperHtml(paper);
  assert.ok(html.includes("测试试卷 &lt;script&gt;"));
  assert.ok(html.includes("参考答案与解析"));
  assert.ok(!html.includes("<script>"));
  const template = parsePaperTemplate('{"title_style":"学校期末卷","sections":[{"section":"一、选择题","type":"选择题","count":8,"score_each":2}],"layout":{"seal_line":true},"duration_minutes":90}');
  assert.equal(template.sections[0].score, 2);
  assert.equal(blueprintFromTemplate(template, "小学")[0].count, 8);
});

test("K12 taxonomy, prerequisite graph and diagnostic pack preserve source structure", () => {
  const topics = [
    { id: "cnm001", name: "整数加法", grade: 3, chapter: "第一章 数与运算", domain: "数与代数", description: "整数的加法" },
    { id: "cnm002", name: "分数加法", grade: 5, chapter: "第二章 分数", domain: "数与代数", description: "分数的加法" },
  ];
  const topicsById = new Map(topics.map((topic) => [topic.id, topic]));
  const deps = { cnm002: ["cnm001"] };
  const rdeps = { cnm001: ["cnm002"] };
  const edgeStrength = { "cnm002|cnm001": "hard" };
  const q1 = k12ConvertQuestion("math", {
    id: "q1", topicId: "cnm001", prompt: "1+1=?", choices: [{ key: "A", text: "2" }],
    answer: "A", difficulty: "basic", type: "choice", explanation: "基础加法",
  }, topicsById);
  const q2 = k12ConvertQuestion("math", {
    id: "q2", topicId: "cnm002", prompt: "1/2+1/2=?", choices: [],
    answer: "1", difficulty: "standard", type: "numeric",
  }, topicsById);
  const qindex = { cnm001: 1, cnm002: 1 };
  const questionIndex = { cnm001: [q1], cnm002: [q2] };
  assert.equal(q1.id, "k12_q1");
  assert.equal(q1.stage, "小学");
  assert.equal(q1.is_choice, true);
  assert.equal(q2.type, "填空题");
  assert.equal(k12Meta(topics, deps, { math: [q1, q2] }).total_questions, 2);
  assert.equal(k12Topics(topics, deps, qindex, { grade: 5 }).total, 1);
  assert.equal(k12TopicDetail("cnm002", topicsById, deps, rdeps, qindex).prerequisites[0].id, "cnm001");
  assert.deepEqual(k12PrereqChain("cnm002", topicsById, deps, qindex).map((x) => x.id), ["cnm001"]);
  assert.equal(k12Subgraph("cnm002", topicsById, deps, rdeps, edgeStrength, qindex, 1, 1).edges.length, 1);
  assert.equal(k12FilterQuestions([q1, q2], { grade: 3, limit: 10 }).length, 1);
  assert.equal(k12Search("整数", [q1, q2], topics, deps, qindex).topics.length, 1);
  assert.equal(k12DiagnosePack("cnm002", topicsById, deps, rdeps, qindex, questionIndex).questions.length, 2);
});

test("FSRS-5 matches the legacy scheduler for new, same-day and long-term reviews", () => {
  const initial = fsrsReview(
    { id: "c1", reps: 0, lapses: 0, due: "2026-12-26" },
    3, new Date("2026-12-26T12:00:00Z"),
  );
  assert.equal(initial.stability, 2.3065);
  assert.equal(initial.difficulty, 2.1181);
  assert.equal(initial.interval, 1);
  assert.equal(initial.due, "2026-12-27");
  assert.equal(initial.retrievability, 0.9468);

  const sameDay = fsrsReview(initial, 4, new Date("2026-12-26T15:00:00Z"));
  assert.equal(sameDay.stability, 3.9461);
  assert.equal(sameDay.difficulty, 1);
  assert.equal(sameDay.interval, 4);
  assert.equal(sameDay.due, "2026-12-30");

  const longTerm = fsrsReview(sameDay, 3, new Date("2026-12-31T12:00:00Z"));
  assert.equal(longTerm.stability, 21.0246);
  assert.equal(longTerm.interval, 21);
  assert.equal(longTerm.due, "2027-01-21");
  assert.equal(longTerm.retrievability, 0.9001);
});

test("stats summary matches legacy response contract", () => {
  const result = buildStats(
    { total: 10, correct: 7, by_subject: { 数学: { total: 10, correct: 7 } },
      by_day: { "2026-12-26": {} } },
    { 数学: { prob: 0.4 }, 英语: { prob: 0.7 } },
    [{ id: "m1", status: "待复习" }, { id: "m2", status: "已消灭" }],
    [{ id: "c1", due: "2026-12-26" }],
    "2026-12-26",
  );
  assert.equal(result.total_answered, 10);
  assert.equal(result.correct, 7);
  assert.equal(result.accuracy, 70);
  assert.equal(result.mistakes, 2);
  assert.equal(result.mistakes_pending, 1);
  assert.equal(result.due_today, 1);
  assert.deepEqual(result.weakest, { subject: "数学", prob: 0.4 });
  assert.equal(result.streak, 1);
});

test("mistake and review wrappers preserve response shapes", () => {
  const mistakes = [{ status: "待复习" }, { status: "已消灭" }];
  assert.deepEqual(listMistakes(mistakes, "待复习"), { mistakes: [mistakes[0]], total: 1 });
  assert.deepEqual(reviewSummary([{ due: "2026-12-26" }, { due: "2026-12-27" }], "2026-12-26"),
    { due: [{ due: "2026-12-26" }], total_due: 1, total_cards: 2 });
});

test("question normalization and filtering preserve bank contract", () => {
  const q1 = normalizeQuestion({
    id: "kg_1", question: "  题干  ", options: [" A ", "B"], answer: "a",
    difficulty: 9, stage: "考公", subject: "行测", knowledge: "资料分析",
  });
  const q2 = normalizeQuestion({ id: "custom_1", question: "填空题", answer: "答案" }, "custom");
  assert.equal(q1.answer, "A");
  assert.equal(q1.is_choice, true);
  assert.equal(q1.difficulty, 3);
  assert.equal(q1.type, "单选题");
  assert.equal(q2.type, "解答题");
  const pool = queryQuestions([q1], [q2], { subject: "行测" });
  assert.deepEqual(pool.map((q) => q.id), ["kg_1"]);
  assert.equal(queryQuestions([q1], [q2], { source_filter: "user" }).length, 1);
  const facets = questionFacets([q1, q2]);
  assert.equal(facets.total, 2);
  assert.equal(facets.stages["考公"], 1);
});

test("answer grading handles choices and punctuation-insensitive text", () => {
  const choice = normalizeQuestion({ id: "q1", question: "题目", options: ["A", "B"], answer: "b" });
  assert.deepEqual(gradeAnswer(choice, "b"), { chosen: "B", is_correct: true });
  const fill = normalizeQuestion({ id: "q2", question: "填空", answer: "你好，世界！" });
  assert.deepEqual(gradeAnswer(fill, " 你好 世界 "), { chosen: "你好 世界", is_correct: true });
  const multi = normalizeQuestion({ id: "q3", question: "多选", options: ["A", "B"], answer: "AB" });
  assert.equal(multi.is_choice, false);
  assert.equal(gradeAnswer(multi, "A,B").is_correct, true);
});

test("answer mutation atomically prepares stats, knowledge, mistakes and review card data", () => {
  const question = normalizeQuestion({
    id: "kg_2", question: "题干", options: ["A", "B"], answer: "A",
    stage: "考公", subject: "行测", knowledge: "数量关系",
  });
  const result = applyAnswer(question, "B", false, {}, "2026-12-26", "2026-12-26T00:00:00");
  assert.equal(result.datasets.stats.total, 1);
  assert.equal(result.datasets.stats.correct, 0);
  assert.equal(result.datasets.stats.by_subject["行测"].total, 1);
  assert.equal(result.datasets.knowledge["行测"].mastered, false);
  assert.equal(result.datasets.mistakes[0].qid, "kg_2");
  assert.equal(result.datasets.cards[0].qid, "kg_2");
  assert.equal(applyAnswer(question, "B", null, {}).error, "该题没有标准答案，请自我评价后再继续");
});

test("mistake CRUD preserves legacy fields and status behavior", () => {
  const added = addMistake([], { id: "q1", question: "题干", answer: "B" }, "2026-12-26T00:00:00Z");
  assert.equal(added.item.qid, "q1");
  assert.equal(added.item.status, "待复习");
  assert.equal(added.item.created, "2026-12-26T00:00:00Z");
  const cleared = clearMistake(added.mistakes, { qid: "q1" }, "2026-12-27T00:00:00Z");
  assert.equal(cleared[0].status, "已消灭");
  assert.equal(deleteMistake(cleared, added.item.id).length, 0);
  assert.ok(addMistake([], {}).error);
});

test("knowledge updates and BKT calculations preserve bounds", () => {
  assert.ok(bktUpdate(0.2, true) > 0.2);
  assert.ok(bktUpdate(0.2, false) < 0.2);
  const updated = updateKnowledge({}, { subject: "数学", prob: 0.85, notes: "函数" });
  assert.equal(updated.knowledge["数学"].mastered, true);
  assert.ok(updateKnowledge({}, {}).error);
});

test("check-in accumulates minutes and notes", () => {
  const first = addCheckin([], { total: 12 }, { note: "复习", minutes: 20 }, "2026-12-26", "now");
  const second = addCheckin(first, {}, { note: "", minutes: 10 }, "2026-12-26", "later");
  assert.equal(second.length, 1);
  assert.equal(second[0].minutes, 30);
  assert.equal(second[0].note, "复习");
  assert.equal(second[0].answered, 12);
  const invalid = addCheckin([], {}, { minutes: "2.5" }, "2026-12-27", "later");
  assert.equal(invalid[0].minutes, 0);
});

test("notes create, validate and delete", () => {
  const created = addNote([], { text: "  记住公式  ", subject: "数学" }, "now");
  assert.equal(created.note.text, "记住公式");
  assert.equal(created.note.created, "now");
  assert.equal(deleteNote(created.notes, created.note.id).length, 0);
  assert.ok(addNote([], {}).error);
});

test("profile normalization preserves free-text stage and clamps daily time", () => {
  const profile = normalizeProfile({
    stage: "专升本考生", goal: "  专升本  ", has_material: "yes",
    daily_minutes: 999, skip: true,
  }, new Date("2026-12-26T00:00:00Z"));
  assert.equal(profile.stage, "custom");
  assert.equal(profile.custom_stage, "专升本考生");
  assert.equal(profile.goal, "专升本");
  assert.equal(profile.has_material, true);
  assert.equal(profile.daily_minutes, 480);
  assert.equal(profile.onboarded, true);
  assert.equal(profile.updated, "2026-12-26T00:00:00");
  assert.ok(profileGreeting(profile).includes("专升本考生"));
  assert.equal(STAGES.length, 11);
  assert.ok(EXAM_GOALS.kaogong.includes("行测"));
});

test("study plan generation preserves phase and weekly contract", () => {
  const result = generatePlan(
    { exam_date: "2027-01-25", daily_hours: 2.5, subject: "行测", focus: "资料分析" },
    new Date("2026-12-26T00:00:00Z"),
    new Date("2026-12-26T01:02:03Z"),
  );
  assert.ok(result.plan);
  assert.equal(result.plan.days_left, 30);
  assert.equal(result.plan.total_hours, 75);
  assert.equal(result.plan.phases.reduce((sum, phase) => sum + phase.days, 0), 30);
  assert.equal(result.plan.weekly.length, 5);
  assert.equal(result.plan.weekly[0].start, "2026-12-26");
  assert.equal(result.plan.generated, "2026-12-26T01:02:03");
  assert.equal(generatePlan({ exam_date: "bad" }, new Date("2026-12-26T00:00:00Z")).error,
    "考试日期格式应为 YYYY-MM-DD");
});

test("study plan preserves Python half-to-even hour rounding", () => {
  const weeks = buildWeekly(new Date("2026-12-26T00:00:00Z"), 1, 2.5, "数学");
  assert.equal(weeks[0].hours, 2);
});

test("weekly phase boundaries match Python integer division", () => {
  const weeks = buildWeekly(new Date("2026-12-26T00:00:00Z"), 31, 2, "数学");
  assert.deepEqual(weeks.map((week) => week.phase), ["基础", "基础", "强化", "冲刺", "冲刺"]);
});

test("bank assembly falls back semantically when blueprint type differs from bank types", () => {
  const pool = [
    { id: "a1", type: "言语理解", question: "选词填空 1", options: ["A. 甲", "B. 乙"], answer: "A" },
    { id: "a2", type: "言语理解", question: "选词填空 2", options: ["A. 丙", "B. 丁"], answer: "B" },
    { id: "b1", type: "数量关系", question: "计算 1+1", options: ["A. 1", "B. 2"], answer: "B" },
    { id: "c1", type: "申论", question: "归纳概括材料要点", answer: "要点一；要点二" },
  ];
  const blueprint = normalizePaperBlueprint([
    { type: "选择题", count: 2, score: 3 },
    { type: "解答题", count: 1, score: 10 },
  ], "考公考编");
  const out = assemblePaperFromBank(blueprint, pool, 7);
  assert.equal(out.sections[0].questions.length, 2);
  assert.ok(out.sections[0].questions.every((q) => (q.options || []).length >= 2));
  assert.equal(out.sections[1].questions.length, 1);
  assert.equal(out.sections[1].questions[0].id, "c1");
  assert.equal(out.sections[1].questions[0].score, 10);
  // 跨大题不重复
  const ids = out.sections.flatMap((s) => s.questions.map((q) => q.id));
  assert.equal(new Set(ids).size, ids.length);
});

test("suggestPaperBlueprint uses the pool's real type distribution", () => {
  const pool = [
    ...Array.from({ length: 8 }, (_, i) => ({ id: "x" + i, type: "言语理解", options: ["A", "B"], answer: "A" })),
    ...Array.from({ length: 4 }, (_, i) => ({ id: "y" + i, type: "资料分析", options: ["A", "B"], answer: "A" })),
    { id: "z1", type: "申论", question: "写一篇议论文", answer: "略" },
  ];
  const bp = suggestPaperBlueprint(pool);
  assert.ok(bp.length >= 2 && bp.length <= 4);
  assert.equal(bp[0].type, "言语理解");
  assert.ok(bp.every((s) => s.count >= 1 && s.score >= 1));
});

test("questionFacets supports stage/subject sub-pool filtering", () => {
  const items = [
    { stage: "考公考编", subject: "行测", type: "言语理解", knowledge: "逻辑填空" },
    { stage: "考公考编", subject: "申论", type: "归纳概括", knowledge: "" },
    { stage: "高中", subject: "数学", type: "选择题", knowledge: "函数" },
  ];
  const all = questionFacets(items);
  assert.equal(all.total, 3);
  const sub = questionFacets(items, { stage: "考公考编", subject: "行测" });
  assert.equal(sub.total, 1);
  assert.deepEqual(sub.types, { "言语理解": 1 });
  assert.deepEqual(Object.keys(sub.subjects), ["考公考编/行测"]);
});

test("updateMistake edits reason/note/status without touching other records", () => {
  const list = [
    { id: "m1", qid: "q1", reason: "未分类", status: "待复习" },
    { id: "m2", qid: "q2", reason: "粗心", status: "待复习" },
  ];
  const res = updateMistake(list, { id: "m1", reason: "概念不清", note: "回看第三节" }, "2026-12-27T00:00:00Z");
  assert.equal(res.item.reason, "概念不清");
  assert.equal(res.item.note, "回看第三节");
  assert.equal(res.item.status, "待复习");
  const done = updateMistake(res.mistakes, { qid: "q1", status: "已消灭" }, "2026-12-27T00:00:01Z");
  assert.equal(done.item.status, "已消灭");
  assert.equal(done.item.cleared_at, "2026-12-27T00:00:01Z");
  assert.equal(done.mistakes.find((x) => x.id === "m2").reason, "粗心");
  assert.ok(updateMistake(list, {}).error);
  assert.ok(updateMistake(list, { id: "nope", note: "x" }).error);
});


test("gradeMatches supports single grade and 13-16 range", () => {
  assert.equal(gradeMatches(3, "3"), true);
  assert.equal(gradeMatches(4, "3"), false);
  assert.equal(gradeMatches(14, "13-16"), true);
  assert.equal(gradeMatches(12, "13-16"), false);
  assert.equal(gradeMatches(0, "3"), false);
  assert.equal(gradeMatches(7, ""), true);
});

test("normalizeQuestion keeps grade and chapter and queryQuestions filters them", () => {
  const a = normalizeQuestion({ question: "分数题", stage: "小学", grade: 3, chapter: "分数的初步认识", subject: "数学", options: ["A. 1", "B. 2"], answer: "A" });
  const b = normalizeQuestion({ question: "小数题", stage: "小学", grade: 4, chapter: "小数的意义", subject: "数学", options: ["A. 1", "B. 2"], answer: "B" });
  const c = normalizeQuestion({ question: "选修题", stage: "高中", grade: 14, chapter: "选修进阶", subject: "数学", options: ["A. 1", "B. 2"], answer: "A" });
  assert.equal(a.grade, 3);
  assert.equal(a.chapter, "分数的初步认识");
  assert.deepEqual(queryQuestions([a, b, c], [], { stage: "小学", grade: "3" }).map((q) => q.id), [a.id]);
  assert.deepEqual(queryQuestions([a, b, c], [], { grade: "13-16" }).map((q) => q.id), [c.id]);
  assert.deepEqual(queryQuestions([a, b, c], [], { stage: "小学", chapter: "小数的意义" }).map((q) => q.id), [b.id]);
});

test("questionFacetsV2 cascades grade/chapter/type/difficulty and narrows total", () => {
  const mk = (id, stage, subject, grade, chapter, type, difficulty, knowledge) => ({
    id, stage, subject, grade, chapter, type, difficulty, knowledge, question: id, options: [], answer: "",
  });
  const items = [
    mk("a", "小学", "数学", 3, "分数", "选择题", 1, "二分之一"),
    mk("b", "小学", "数学", 3, "分数", "判断题", 2, "同分母加减"),
    mk("c", "小学", "数学", 4, "小数", "选择题", 1, "小数读法"),
  ];
  const f = questionFacetsV2(items, { stage: "小学", grade: "3", subject: "数学" });
  assert.equal(f.total, 2);
  assert.deepEqual(f.chapters, { "分数": 2 });
  assert.deepEqual(f.types, { "选择题": 1, "判断题": 1 });
  assert.deepEqual(f.difficulties, { "1": 1, "2": 1 });
  assert.equal(f.grades["4"], 1);
  const narrow = questionFacetsV2(items, { stage: "小学", grade: "3", subject: "数学", chapter: "分数", qtype: "选择题" });
  assert.equal(narrow.total, 1);
  assert.deepEqual(narrow.difficulties, { "1": 1 });
});

test("k12ConvertQuestion keeps chapter and profile grade round-trips", () => {
  const topics = new Map([["t1", { id: "t1", name: "分数的意义", grade: 3, chapter: "分数的初步认识" }]]);
  const q = k12ConvertQuestion("math", { id: "q1", topicId: "t1", prompt: "1/2 表示什么？", choices: [{ key: "A", text: "一半" }, { key: "B", text: "两倍" }], answer: "A", difficulty: "easy" }, topics);
  assert.equal(q.grade, 3);
  assert.equal(q.chapter, "分数的初步认识");
  const p = normalizeProfile({ stage: "parent", goal: "辅导作业", grade: "3", onboarded: true });
  assert.equal(p.grade, "3");
  assert.ok(profileGreeting(p).includes("孩子三年级"));
});
