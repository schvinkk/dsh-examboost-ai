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

export function bktUpdate(prob, correct, pLearn = 0.25, pGuess = 0.2, pSlip = 0.1) {
  prob = Math.min(0.99, Math.max(0.01, Number(prob)));
  let num, den;
  if (correct) {
    num = prob * (1 - pSlip);
    den = num + (1 - prob) * pGuess;
  } else {
    num = prob * pSlip;
    den = num + (1 - prob) * (1 - pGuess);
  }
  let next = den ? num / den : prob;
  if (correct) next = Math.min(0.99, next + (1 - next) * pLearn);
  return Math.round(Math.max(0.01, Math.min(0.99, next)) * 1000) / 1000;
}

export function addMistake(mistakes = [], body = {}, now = new Date().toISOString()) {
  if (!String(body.question || "").trim()) return { error: "question 必填" };
  const item = {
    id: "m_" + crypto.randomUUID(),
    qid: body.id || "",
    stage: body.stage || "",
    subject: body.subject || "",
    knowledge: body.knowledge || "",
    question: body.question || "",
    options: body.options || [],
    answer: body.answer || "",
    correct_answer: body.correct_answer || "",
    explanation: body.explanation || "",
    reason: body.reason || "未分类",
    status: "待复习",
    count: 1,
    created: now,
  };
  return { mistakes: [...mistakes, item], item };
}

export function clearMistake(mistakes = [], body = {}, now = new Date().toISOString()) {
  const updated = mistakes.map((item) => {
    if ((body.id && item.id === body.id) || (body.qid && item.qid === body.qid)) {
      return { ...item, status: "已消灭", cleared_at: now };
    }
    return item;
  });
  return updated;
}

export function deleteMistake(mistakes = [], id = "") {
  return mistakes.filter((item) => item.id !== id);
}

export function updateKnowledge(knowledge = {}, body = {}) {
  const subject = String(body.subject || "").trim();
  if (!subject) return { error: "subject 必填" };
  const updated = { ...knowledge };
  const entry = { ...(updated[subject] || { prob: 0.2, mastered: false }) };
  if (body.notes) entry.notes = body.notes;
  if (body.prob !== undefined && body.prob !== null) {
    const probability = Number(body.prob);
    if (Number.isFinite(probability)) {
      entry.prob = Math.max(0, Math.min(1, probability));
      entry.mastered = entry.prob >= 0.8;
    }
  }
  updated[subject] = entry;
  return { knowledge: updated };
}

export function addCheckin(days = [], stats = {}, body = {}, today = new Date().toISOString().slice(0, 10), now = new Date().toISOString()) {
  const note = String(body.note || "").trim().slice(0, 200);
  const minutes = Math.max(0, Math.min(1440, Number.parseInt(body.minutes, 10) || 0));
  const updated = [...days];
  const index = updated.findIndex((item) => item.date === today);
  if (index >= 0) {
    updated[index] = {
      ...updated[index],
      note: note || updated[index].note || "",
      minutes: (Number(updated[index].minutes) || 0) + minutes,
    };
  } else {
    updated.push({ date: today, note, minutes, answered: Number(stats.total || 0), created: now });
  }
  return updated;
}

export function addNote(notes = [], body = {}, now = new Date().toISOString()) {
  const text = String(body.text || "").trim();
  if (!text) return { error: "text 必填" };
  const note = {
    id: "n_" + crypto.randomUUID(),
    text: text.slice(0, 4000),
    subject: String(body.subject || "").trim(),
    created: now,
  };
  return { notes: [...notes, note], note };
}

export function deleteNote(notes = [], id = "") {
  return notes.filter((note) => note.id !== id);
}
