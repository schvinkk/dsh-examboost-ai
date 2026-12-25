import test from "node:test";
import assert from "node:assert/strict";
import {
  buildStats,
  calcStreak,
  dueCards,
  listMistakes,
  reviewSummary,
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
