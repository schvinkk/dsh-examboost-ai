// Pure ExamBoost domain helpers ported from app/server.py.
// Keep these deterministic and independent of HTTP/database access.
export function calcStreak(stats = {}, today = new Date().toISOString().slice(0, 10)) {
  const days = Object.keys(stats.by_day || {}).sort().reverse();
  if (!days.length) return 0;
  const dayNumber = (value) => {
    const [year, month, day] = value.split("-").map(Number);
    return Math.floor(Date.UTC(year, month - 1, day) / 86400000);
  };
  const todayNumber = dayNumber(today);
  if (todayNumber - dayNumber(days[0]) > 1) return 0;
  let streak = 0;
  let cursor = todayNumber;
  for (const value of days) {
    const diff = cursor - dayNumber(value);
    if (diff === 0) {
      streak += 1;
      cursor -= 1;
    } else if (diff === 1) {
      streak += 1;
      cursor = dayNumber(value);
    } else {
      break;
    }
  }
  return streak;
}

export function dueCards(cards = [], today = new Date().toISOString().slice(0, 10)) {
  return cards.filter((card) => String(card?.due || today) <= today);
}

export function buildStats(
  stats = {},
  knowledge = {},
  mistakes = [],
  cards = [],
  today = new Date().toISOString().slice(0, 10),
) {
  const total = Number(stats.total || 0);
  const correct = Number(stats.correct || 0);
  const pending = mistakes.filter((item) => item?.status !== "已消灭");
  let weakest = null;
  for (const [subject, value] of Object.entries(knowledge)) {
    if (!value || typeof value !== "object" || !Object.prototype.hasOwnProperty.call(value, "prob")) continue;
    if (weakest === null || Number(value.prob) < Number(weakest.prob)) {
      weakest = { subject, prob: value.prob };
    }
  }
  return {
    total_answered: total,
    correct,
    accuracy: total ? Math.round((correct / total) * 1000) / 10 : 0,
    mistakes: mistakes.length,
    mistakes_pending: pending.length,
    cards: cards.length,
    due_today: dueCards(cards, today).length,
    weakest,
    knowledge,
    by_subject: stats.by_subject || {},
    by_day: stats.by_day || {},
    streak: calcStreak(stats, today),
  };
}

export function listMistakes(mistakes = [], status = "") {
  const items = status ? mistakes.filter((item) => item?.status === status) : mistakes;
  return { mistakes: items, total: items.length };
}

export function reviewSummary(cards = [], today = new Date().toISOString().slice(0, 10)) {
  const due = dueCards(cards, today);
  return { due, total_due: due.length, total_cards: cards.length };
}
