import test from "node:test";
import assert from "node:assert/strict";
import {
  addCheckin,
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
  listMistakes,
  reviewSummary,
  updateKnowledge,
  normalizeProfile,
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
