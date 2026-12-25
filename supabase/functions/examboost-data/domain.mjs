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

export function fsrsDueCount(cards = [], today = new Date().toISOString().slice(0, 10)) {
  return cards.filter((card) => String(card?.due || "9999-12-31") <= today).length;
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
    reason: body.reason ?? "未分类",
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
  const rawMinutes = body.minutes;
  const parsedMinutes = typeof rawMinutes === "number" && Number.isFinite(rawMinutes)
    ? Math.trunc(rawMinutes)
    : typeof rawMinutes === "boolean"
      ? Number(rawMinutes)
      : typeof rawMinutes === "string" && /^[+-]?\d+$/.test(rawMinutes.trim())
        ? Number(rawMinutes.trim()) : 0;
  const minutes = Math.max(0, Math.min(1440, parsedMinutes));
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

export const STAGES = [
  { id: "primary", label: "小学生", icon: "🧒", desc: "小学阶段课内学习" },
  { id: "middle", label: "中学生", icon: "🧑‍🎓", desc: "初中 / 中考" },
  { id: "high", label: "高中生", icon: "🎓", desc: "高中 / 高考" },
  { id: "college", label: "大学生", icon: "📖", desc: "大学课程 / 期末" },
  { id: "kaoyan", label: "考研", icon: "🏛️", desc: "研究生入学考试" },
  { id: "kaogong", label: "考公考编", icon: "🏢", desc: "公务员 / 事业单位" },
  { id: "cert", label: "考证", icon: "📜", desc: "职业资格 / 技能证书" },
  { id: "adult", label: "在职/自学", icon: "💼", desc: "在职提升 / 终身学习" },
  { id: "parent", label: "家长", icon: "👨‍👩‍👧", desc: "辅导孩子 / 检查作业 / 看出题" },
  { id: "teacher", label: "教师", icon: "🧑‍🏫", desc: "备课 / 出题 / 组卷 / 批改" },
  { id: "custom", label: "自定义", icon: "✨", desc: "任何学习目标，自由填写，不受预设限制" },
];

export const EXAM_GOALS = {
  primary: ["语文", "数学", "英语", "科学"],
  middle: ["中考语文", "中考数学", "中考英语", "中考物理", "中考化学"],
  high: ["高考语文", "高考数学", "高考英语", "高考物理", "高考历史"],
  college: ["高数", "线性代数", "专业课", "大学英语", "期末考"],
  kaoyan: ["政治", "英语一", "英语二", "数学一", "数学二", "专业课"],
  kaogong: ["行测", "申论", "公共基础", "面试", "事业单位职测"],
  cert: ["教师资格", "法律职业", "会计", "医师/药士", "计算机等级", "四六级"],
  adult: ["学历提升", "职业培训", "语言能力", "兴趣学习"],
  parent: ["辅导作业", "检查背诵", "出题练习", "学情报告"],
  teacher: ["备课", "出题组卷", "试卷排版", "批改作业"],
  custom: [],
};

export function emptyProfile() {
  return {
    stage: "", goal: "", major: "", has_material: null, target_date: "",
    daily_minutes: 30, onboarded: false, updated: "",
  };
}

export function normalizeProfile(raw = {}, now = new Date()) {
  const profile = emptyProfile();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return profile;
  for (const key of ["stage", "goal", "major", "has_material", "target_date", "daily_minutes"]) {
    if (Object.prototype.hasOwnProperty.call(raw, key)) profile[key] = raw[key];
  }
  const known = new Set(STAGES.map((stage) => stage.id));
  if (profile.stage && !known.has(profile.stage)) {
    profile.custom_stage = String(profile.stage).slice(0, 40);
    profile.stage = "custom";
  }
  profile.goal = String(profile.goal || "").trim().slice(0, 80);
  const material = profile.has_material;
  profile.has_material = [true, "true", "yes", 1, "1"].includes(material)
    ? true
    : [false, "false", "no", 0, "0"].includes(material) ? false : null;
  const rawDaily = profile.daily_minutes;
  const daily = typeof rawDaily === "number" && Number.isFinite(rawDaily)
    ? Math.trunc(rawDaily)
    : typeof rawDaily === "boolean"
      ? Number(rawDaily)
      : typeof rawDaily === "string" && /^[+-]?\d+$/.test(rawDaily.trim())
        ? Number(rawDaily.trim()) : Number.NaN;
  profile.daily_minutes = Number.isFinite(daily) ? Math.max(5, Math.min(480, daily)) : 30;
  profile.onboarded = Boolean(raw.onboarded || raw.skip);
  profile.updated = now.toISOString().slice(0, 19);
  return profile;
}

export function profileGreeting(profile = {}) {
  if (!profile.onboarded) return "先花 30 秒告诉我你的情况，我再给你合适的学习方法。";
  const stage = profile.stage === "custom" && profile.custom_stage
    ? profile.custom_stage
    : (STAGES.find((item) => item.id === profile.stage)?.label || "学习者");
  const goal = profile.goal || "自由学习";
  const parts = [`${stage} · 目标「${goal}」`];
  if (profile.major) parts.push(`专业/方向：${profile.major}`);
  if (profile.target_date) parts.push(`目标日期：${profile.target_date}`);
  if (profile.has_material) parts.push("你已有资料 → 建议从「导入资料」开始，我按你的资料出题");
  else if (profile.has_material === false) parts.push("你还没有资料 → 建议从「找资料」开始，我帮你找带出处的来源");
  return parts.join(" ｜ ");
}

function pythonRound(value) {
  const lower = Math.floor(value);
  const fraction = value - lower;
  if (fraction < 0.5) return lower;
  if (fraction > 0.5) return lower + 1;
  return lower % 2 === 0 ? lower : lower + 1;
}

function dateText(date) {
  return date.toISOString().slice(0, 10);
}

export function buildWeekly(startDate, daysLeft, dailyHours, subject) {
  const weeks = [];
  let offset = 0;
  let weekNo = 1;
  while (offset < daysLeft && weekNo <= 24) {
    const segmentDays = Math.min(7, daysLeft - offset);
    const start = new Date(startDate.getTime() + offset * 86400000);
    const end = new Date(start.getTime() + (segmentDays - 1) * 86400000);
    const phase = offset < Math.floor(daysLeft / 3) ? "基础" : (offset < Math.floor(daysLeft * 2 / 3) ? "强化" : "冲刺");
    weeks.push({
      week: weekNo,
      start: dateText(start),
      end: dateText(end),
      phase,
      hours: pythonRound(dailyHours * segmentDays),
      goal: `${phase}阶段第 ${weekNo} 周：${subject} 按计划推进，错题当天清零`,
    });
    offset += segmentDays;
    weekNo += 1;
  }
  return weeks;
}

export function generatePlan(payload = {}, today = new Date(), now = new Date()) {
  const examDate = String(payload.exam_date || "").trim();
  let daily = Number(payload.daily_hours || 2);
  if (!Number.isFinite(daily)) daily = 2;
  daily = Math.max(0.25, Math.min(16, daily));
  const subject = String(payload.subject || "综合").trim();
  const focus = String(payload.focus || "").trim();
  const target = new Date(examDate + "T00:00:00Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(examDate) || Number.isNaN(target.getTime()) ||
      dateText(target) !== examDate) {
    return { error: "考试日期格式应为 YYYY-MM-DD" };
  }
  const todayDate = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  const daysLeft = Math.floor((target.getTime() - todayDate.getTime()) / 86400000);
  if (daysLeft <= 0) return { error: "考试日期已过，请把日期改成未来某天" };
  if (daysLeft > 1500) return { error: "距考试超过 4 年，计划价值不大，建议填更近的目标日期" };

  const n1 = Math.max(1, Math.floor(daysLeft / 3));
  const n2 = Math.max(1, Math.floor(daysLeft * 2 / 3) - n1);
  const n3 = Math.max(1, daysLeft - n1 - n2);
  const s1 = todayDate;
  const s2 = new Date(s1.getTime() + n1 * 86400000);
  const s3 = new Date(s1.getTime() + (n1 + n2) * 86400000);
  const phases = [
    {
      name: "基础阶段", start: dateText(s1), end: dateText(new Date(s2.getTime() - 86400000)),
      days: n1, hours: pythonRound(daily * n1),
      focus: "过一遍考纲与教材，建立知识框架，配套基础题",
      tasks: ["梳理考纲章节，列出知识点清单", "每个知识点做 5-10 道基础题",
        "错题当天录入错题本并写错因", "每周日做一次本周复盘"],
    },
    {
      name: "强化阶段", start: dateText(s2), end: dateText(new Date(s3.getTime() - 86400000)),
      days: n2, hours: pythonRound(daily * n2),
      focus: "专项突破薄弱模块，刷题提速，错题二刷",
      tasks: ["按薄弱点排专项训练（优先掌握度 < 60% 的科目）", "限时刷题，训练答题节奏",
        "错题二刷，三次答错的题重点标记", "整理高频考点速记卡"],
    },
    {
      name: "冲刺阶段", start: dateText(s3), end: examDate,
      days: n3, hours: pythonRound(daily * n3),
      focus: "整卷模拟，查漏补缺，调整状态",
      tasks: ["按真实考试时间做整卷模拟", "只复习错题本与标记题，不刷新题",
        "考前 3 天回归基础与考纲，停止熬夜", "准备好证件、文具与考试路线"],
    },
  ];
  return {
    plan: {
      subject, exam_date: examDate, days_left: daysLeft, daily_hours: daily,
      total_hours: pythonRound(daily * daysLeft), focus, phases,
      weekly: buildWeekly(s1, daysLeft, daily, subject),
      generated: now.toISOString().slice(0, 19),
    },
  };
}

function stableTextHash(text) {
  let hash = 2166136261;
  for (const char of String(text)) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function normalizeQuestion(raw, fallbackTag = "q") {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const question = String(raw.question || "").trim();
  if (!question) return null;
  const options = Array.isArray(raw.options)
    ? raw.options.map((item) => String(item).trim()).filter(Boolean) : [];
  const rawAnswer = String(raw.answer || "").trim();
  const upper = rawAnswer.toUpperCase();
  const singleChoice = options.length > 0 && /^[A-F]$/.test(upper);
  let difficulty = Number.parseInt(raw.difficulty || 1, 10);
  if (!Number.isFinite(difficulty)) difficulty = 1;
  difficulty = Math.max(1, Math.min(3, difficulty));
  const stage = String(raw.stage || raw.exam || "通用").trim() || "通用";
  const subject = String(raw.subject || stage).trim() || "通用";
  let type = String(raw.type || "").trim();
  if (!type) {
    if (singleChoice) type = "单选题";
    else type = "填空题";
  }
  return {
    id: String(raw.id || `${fallbackTag}_${stableTextHash(question)}`),
    stage, subject, type,
    knowledge: String(raw.knowledge || "").trim(),
    question, options,
    answer: singleChoice ? upper : rawAnswer,
    explanation: String(raw.explanation || "").trim(),
    difficulty,
    source: String(raw.source || "模拟原创题").trim(),
    is_choice: singleChoice,
    provenance: String(raw.provenance || "").trim(),
    source_para: String(raw.source_para || "").trim(),
    source_material: String(raw.source_material || "").trim(),
  };
}

export function queryQuestions(builtin = [], user = [], filters = {}) {
  let items = filters.source_filter === "builtin" ? [...builtin]
    : filters.source_filter === "user" ? [...user] : [...builtin, ...user];
  if (filters.stage) items = items.filter((q) => q.stage === filters.stage);
  if (filters.subject) items = items.filter((q) => q.subject === filters.subject);
  if (filters.qtype) items = items.filter((q) => q.type === filters.qtype);
  if (filters.knowledge) items = items.filter((q) => String(q.knowledge || "").includes(filters.knowledge));
  if (filters.difficulty) items = items.filter((q) => q.difficulty === Number(filters.difficulty));
  if (filters.keyword) {
    const keyword = String(filters.keyword).trim();
    items = items.filter((q) => String(q.question || "").includes(keyword) ||
      String(q.knowledge || "").includes(keyword) || String(q.explanation || "").includes(keyword));
  }
  if (Array.isArray(filters.exclude_ids) && filters.exclude_ids.length) {
    const excluded = new Set(filters.exclude_ids);
    items = items.filter((q) => !excluded.has(q.id));
  }
  return filters.limit > 0 ? items.slice(0, filters.limit) : items;
}

export function questionFacets(items = []) {
  const out = { stages: {}, subjects: {}, types: {}, knowledge: {}, total: items.length };
  for (const q of items) {
    out.stages[q.stage] = (out.stages[q.stage] || 0) + 1;
    const subjectKey = `${q.stage}/${q.subject}`;
    out.subjects[subjectKey] = (out.subjects[subjectKey] || 0) + 1;
    out.types[q.type] = (out.types[q.type] || 0) + 1;
    if (q.knowledge) out.knowledge[q.knowledge] = (out.knowledge[q.knowledge] || 0) + 1;
  }
  return out;
}

export function gradeAnswer(question, raw) {
  const correct = String(question?.answer || "").trim();
  const rawText = String(raw || "").trim();
  if (!correct) return { chosen: rawText, is_correct: null };
  if (question?.is_choice || correct.length === 1) {
    const chosen = rawText.toUpperCase().slice(0, 1);
    return { chosen, is_correct: chosen === correct.toUpperCase() };
  }
  const normalize = (value) => String(value || "").normalize("NFKC").toUpperCase().replace(/\p{P}/gu, "").replace(/[$+^=|~]/g, "").replace(/\s/g, "");
  return { chosen: rawText, is_correct: normalize(rawText) === normalize(correct) };
}

export function recordAnswerData(stats = {}, knowledge = {}, subject = "", isCorrect = false,
  stage = "", today = new Date().toISOString().slice(0, 10), now = new Date().toISOString().slice(0, 19)) {
  const nextStats = {
    ...stats,
    total: Number(stats.total || 0) + 1,
    correct: Number(stats.correct || 0) + (isCorrect ? 1 : 0),
    by_subject: { ...(stats.by_subject || {}) },
    by_day: { ...(stats.by_day || {}) },
  };
  const key = subject || "未分类";
  const subjectRecord = { ...(nextStats.by_subject[key] || { total: 0, correct: 0, stage }) };
  subjectRecord.total = Number(subjectRecord.total || 0) + 1;
  subjectRecord.correct = Number(subjectRecord.correct || 0) + (isCorrect ? 1 : 0);
  nextStats.by_subject[key] = subjectRecord;
  const dayRecord = { ...(nextStats.by_day[today] || { total: 0, correct: 0 }) };
  dayRecord.total = Number(dayRecord.total || 0) + 1;
  dayRecord.correct = Number(dayRecord.correct || 0) + (isCorrect ? 1 : 0);
  nextStats.by_day[today] = dayRecord;

  const nextKnowledge = { ...knowledge };
  if (subject) {
    const entry = { ...(nextKnowledge[subject] || { prob: 0.2, mastered: false }) };
    entry.prob = bktUpdate(entry.prob ?? 0.2, isCorrect);
    entry.mastered = entry.prob >= 0.8;
    entry.last = now;
    nextKnowledge[subject] = entry;
  }
  return { stats: nextStats, knowledge: nextKnowledge };
}

export function recordMistakeData(mistakes = [], question, chosen, reason = "", now = new Date().toISOString().slice(0, 19)) {
  const updated = [...mistakes];
  const qid = question.id;
  const existingIndex = updated.findIndex((item) => item.qid === qid && item.status !== "已消灭");
  if (existingIndex >= 0) {
    const existing = { ...updated[existingIndex] };
    existing.count = Number(existing.count || 1) + 1;
    existing.last_wrong = now;
    existing.reason = reason || existing.reason || "未分类";
    existing.answer = chosen;
    updated[existingIndex] = existing;
    return updated;
  }
  updated.push({
    id: "m_" + crypto.randomUUID(),
    qid,
    stage: question.stage || "",
    subject: question.subject || "",
    knowledge: question.knowledge || "",
    question: question.question || "",
    options: question.options || [],
    answer: chosen,
    correct_answer: question.answer || "",
    explanation: question.explanation || "",
    reason: reason || "未分类",
    status: "待复习",
    count: 1,
    created: now,
    last_wrong: now,
  });
  return updated;
}

export function enqueueReviewCard(cards = [], question, today = new Date().toISOString().slice(0, 10),
  now = new Date().toISOString().slice(0, 19)) {
  if (!question?.id) return [...cards];
  const updated = [...cards];
  const existingIndex = updated.findIndex((card) => card.qid === question.id);
  if (existingIndex >= 0) {
    updated[existingIndex] = { ...updated[existingIndex], due: today, reps: 0 };
    return updated;
  }
  updated.push({
    id: "c_" + crypto.randomUUID(),
    qid: question.id,
    subject: question.subject || "",
    knowledge: question.knowledge || "",
    question: question.question || "",
    answer: question.answer || "",
    explanation: question.explanation || "",
    provenance: question.provenance || "",
    source_material: question.source_material || "",
    reps: 0, lapses: 0, due: today, created: now,
  });
  return updated;
}

export function applyAnswer(question, chosen, isCorrect, datasets = {},
  today = new Date().toISOString().slice(0, 10), now = new Date().toISOString().slice(0, 19), reason = "") {
  if (isCorrect === null || isCorrect === undefined) return { error: "该题没有标准答案，请自我评价后再继续" };
  const scored = recordAnswerData(datasets.stats || {}, datasets.knowledge || {},
    question.subject || "", isCorrect, question.stage || "", today, now);
  const mistakes = isCorrect
    ? (datasets.mistakes || [])
    : recordMistakeData(datasets.mistakes || [], question, chosen, reason, now);
  const cards = isCorrect
    ? (datasets.cards || [])
    : enqueueReviewCard(datasets.cards || [], question, today, now);
  return { datasets: { stats: scored.stats, knowledge: scored.knowledge, mistakes, cards } };
}

export const SEED_QUESTIONS = [
  {
    id: "kg_000", stage: "考公考编", subject: "行测", type: "数量关系",
    knowledge: "容斥问题",
    question: "某班有 40 名学生，其中 25 人会游泳，18 人会打篮球，既会游泳又会打篮球的有 10 人。问既不会游泳也不会打篮球的有几人？",
    options: ["A. 5", "B. 6", "C. 7", "D. 8"], answer: "C",
    explanation: "容斥原理：至少会一项的有 25 + 18 - 10 = 33 人，故两项都不会的有 40 - 33 = 7 人。选 C。",
    difficulty: 1, source: "模拟原创题",
  },
  {
    id: "kg_000b", stage: "考公考编", subject: "行测", type: "判断推理",
    knowledge: "图形推理",
    question: "从所给四个选项中，选择最合适的一个填入问号处，使之呈现一定规律：第一行 ○△□，第二行 △□○，第三行 □○？",
    options: ["A. ○", "B. △", "C. □", "D. 无法确定"], answer: "A",
    explanation: "每行都是 ○△□ 三个图形的循环排列，第三行已有 □○，缺 ○。选 A。",
    difficulty: 1, source: "模拟原创题",
  },
  {
    id: "ky_000", stage: "考研", subject: "政治", type: "单选题",
    knowledge: "马原·唯物论",
    question: "马克思主义哲学认为，物质的唯一特性是？",
    options: ["A. 运动性", "B. 客观实在性", "C. 可知性", "D. 矛盾性"], answer: "B",
    explanation: "列宁指出物质的唯一特性是客观实在性，它存在于人的意识之外，可以为人的意识所反映。选 B。",
    difficulty: 1, source: "模拟原创题",
  },
];

export const FSRS_AGAIN = 1;
export const FSRS_HARD = 2;
export const FSRS_GOOD = 3;
export const FSRS_EASY = 4;
export const FSRS_DEFAULT_PARAMS = [
  0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001,
  1.8722, 0.1666, 0.796, 1.4835, 0.0614, 0.2629, 1.6483, 0.6014,
  1.8729, 0.5425, 0.0912, 0.0658, 0.1542,
];
const FSRS_STABILITY_MIN = 0.001;
const FSRS_DECAY = -FSRS_DEFAULT_PARAMS[20];
const FSRS_FACTOR = 0.9 ** (1 / FSRS_DECAY) - 1;
const FSRS_MAX_INTERVAL = 36500;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
function round4(value) {
  return pythonRound(value * 10000) / 10000;
}
export function fsrsInitialStability(rating, weights = FSRS_DEFAULT_PARAMS) {
  return Math.max(FSRS_STABILITY_MIN, weights[rating - 1]);
}
export function fsrsInitialDifficulty(rating, weights = FSRS_DEFAULT_PARAMS) {
  const difficulty = weights[4] - Math.exp(weights[5] * (rating - 1)) + 1;
  return clamp(difficulty, 1, 10);
}
export function fsrsRetrievability(elapsedDays, stability) {
  if (!stability || stability <= 0) return 0;
  return (1 + FSRS_FACTOR * Math.max(0, elapsedDays) / stability) ** FSRS_DECAY;
}
export function fsrsNextInterval(stability, desiredRetention = 0.9) {
  const interval = (stability / FSRS_FACTOR) * (desiredRetention ** (1 / FSRS_DECAY) - 1);
  return Math.max(1, Math.min(FSRS_MAX_INTERVAL, pythonRound(interval)));
}
function fsrsNextDifficulty(difficulty, rating, weights = FSRS_DEFAULT_PARAMS) {
  const arg1 = weights[4] - Math.exp(weights[5] * (FSRS_EASY - 1)) + 1;
  const delta = -(weights[6] * (rating - 3));
  const arg2 = difficulty + (10 - difficulty) * delta / 9;
  return clamp(weights[7] * arg1 + (1 - weights[7]) * arg2, 1, 10);
}
function fsrsNextForgetStability(difficulty, stability, retrievability, weights = FSRS_DEFAULT_PARAMS) {
  const longTerm = weights[11] * (difficulty ** -weights[12]) *
    (((stability + 1) ** weights[13]) - 1) * Math.exp((1 - retrievability) * weights[14]);
  const shortTerm = stability / Math.exp(weights[17] * weights[18]);
  return Math.min(longTerm, shortTerm);
}
function fsrsNextRecallStability(difficulty, stability, retrievability, rating, weights = FSRS_DEFAULT_PARAMS) {
  const hardPenalty = rating === FSRS_HARD ? weights[15] : 1;
  const easyBonus = rating === FSRS_EASY ? weights[16] : 1;
  return stability * (1 +
    Math.exp(weights[8]) * (11 - difficulty) * (stability ** -weights[9]) *
    (Math.exp((1 - retrievability) * weights[10]) - 1) * hardPenalty * easyBonus);
}
function fsrsShortTermStability(stability, rating, weights = FSRS_DEFAULT_PARAMS) {
  let increase = Math.exp(weights[17] * (rating - 3 + weights[18])) * (stability ** -weights[19]);
  if ([FSRS_HARD, FSRS_GOOD, FSRS_EASY].includes(rating)) increase = Math.max(increase, 1);
  return Math.max(FSRS_STABILITY_MIN, stability * increase);
}

export function fsrsReview(card, rating, now = new Date(), desiredRetention = 0.9) {
  const currentTime = now instanceof Date ? now : new Date(now);
  let grade = Number.parseInt(rating, 10);
  if (![FSRS_AGAIN, FSRS_HARD, FSRS_GOOD, FSRS_EASY].includes(grade)) grade = FSRS_GOOD;
  const reps = Number.parseInt(card.reps || 0, 10) || 0;
  let lapses = Number.parseInt(card.lapses || 0, 10) || 0;
  let stability = card.stability;
  let difficulty = card.difficulty;
  let elapsed = null;
  if (card.last_review) {
    const previous = new Date(card.last_review);
    if (!Number.isNaN(previous.getTime())) elapsed = Math.floor((currentTime.getTime() - previous.getTime()) / 86400000);
  }
  if (!stability || !difficulty) {
    stability = fsrsInitialStability(grade);
    difficulty = fsrsInitialDifficulty(grade);
  } else if (elapsed !== null && elapsed < 1) {
    stability = fsrsShortTermStability(stability, grade);
    difficulty = fsrsNextDifficulty(difficulty, grade);
  } else {
    const retrievability = fsrsRetrievability(elapsed || 0, stability);
    stability = grade === FSRS_AGAIN
      ? fsrsNextForgetStability(difficulty, stability, retrievability)
      : fsrsNextRecallStability(difficulty, stability, retrievability, grade);
    stability = Math.max(FSRS_STABILITY_MIN, stability);
    difficulty = fsrsNextDifficulty(difficulty, grade);
  }
  let interval;
  if (grade === FSRS_AGAIN) {
    lapses += 1;
    interval = 1;
  } else if (reps === 0) {
    interval = 1;
  } else {
    interval = fsrsNextInterval(stability, desiredRetention);
  }
  const nextDue = new Date(currentTime.getTime() + interval * 86400000);
  return {
    ...card,
    stability: round4(stability),
    difficulty: round4(difficulty),
    reps: reps + 1,
    lapses,
    last_review: currentTime.toISOString().slice(0, 19),
    due: nextDue.toISOString().slice(0, 10),
    interval,
    retrievability: round4(fsrsRetrievability(interval, stability)),
  };
}

export function fsrsToLegacy(card) {
  const interval = Number.parseInt(card.interval || 1, 10);
  return {
    repetitions: Number.parseInt(card.reps || 0, 10),
    interval,
    ease: pythonRound((1 + (10 - Number(card.difficulty ?? 5)) * 0.2) * 100) / 100,
  };
}

const SENSITIVE_DATA_KEYS = new Set([
  "api_key", "secret", "secret_key", "client_secret", "password", "passphrase",
  "token", "access_token", "refresh_token", "authorization", "cookie",
  "service_role", "service_role_key", "private_key",
]);

export function findSensitiveDataKeys(value, path = "$", found = []) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => findSensitiveDataKeys(item, `${path}[${index}]`, found));
    return found;
  }
  if (!value || typeof value !== "object") return found;
  for (const [key, item] of Object.entries(value)) {
    const normalized = key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().replace(/[^a-z0-9]+/g, "_");
    if (SENSITIVE_DATA_KEYS.has(normalized)) found.push(`${path}.${key}`);
    findSensitiveDataKeys(item, `${path}.${key}`, found);
  }
  return found;
}

export const K12_SUBJECTS = [
  ["math", "数学"], ["chinese", "语文"], ["english", "英语"],
  ["physics", "物理"], ["chemistry", "化学"], ["biology", "生物"],
  ["history", "历史"], ["geography", "地理"], ["morality", "道德与法治"],
  ["politics", "思想政治"], ["science", "科学"], ["coding", "编程"],
  ["ai_literacy", "人工智能素养"],
];
const K12_DIFF_MAP = { basic: 1, standard: 2, challenge: 3, advanced: 3 };
const K12_TYPE_MAP = {
  choice: "选择题", numeric: "填空题", short: "解答题",
  multi: "多选题", judge: "判断题", self: "解答题",
};
const K12_ID_PREFIX = {
  cnm: "math", cnc: "chinese", cne: "english", cnp: "physics",
  cnk: "chemistry", cnb: "biology", cnh: "history", cng: "geography",
  cnd: "morality", cnz: "politics", cns: "science", cnpr: "coding",
  cna: "ai_literacy",
};
export function k12Norm(value) {
  return String(value || "").replace(/\s/g, "").toLowerCase();
}
export function k12StageOfGrade(grade) {
  return grade <= 6 ? "小学" : grade <= 9 ? "初中" : "高中";
}
export function k12SubjectCodeOf(topic) {
  const id = String(topic?.id || "");
  for (const [prefix, code] of Object.entries(K12_ID_PREFIX)) {
    if (id.startsWith(prefix)) return code;
  }
  return "math";
}
export function k12SubjectName(code) {
  return K12_SUBJECTS.find(([item]) => item === code)?.[1] || code;
}
export function k12ConvertQuestion(code, raw, topicsById) {
  if (!raw?.prompt) return null;
  const topic = topicsById.get(raw.topicId) || {};
  const choices = Array.isArray(raw.choices) ? raw.choices : [];
  const options = choices.map((choice) => `${choice.key || ""}. ${choice.text || ""}`);
  const difficulty = K12_DIFF_MAP[raw.difficulty] ?? 2;
  const grade = Number(topic.grade || 0);
  const answer = String(raw.answer ?? "");
  const answerKey = answer.trim().toUpperCase();
  const isChoice = options.length > 0 && ["A", "B", "C", "D", "E", "F"].includes(answerKey);
  return {
    id: `k12_${raw.id}`,
    is_choice: isChoice,
    answer,
    stage: grade ? k12StageOfGrade(grade) : "K12",
    subject: k12SubjectName(code),
    type: K12_TYPE_MAP[raw.type] || raw.type || "选择题",
    knowledge: topic.name || "",
    question: raw.prompt,
    options,
    explanation: raw.explanation || "",
    difficulty,
    source: "cn-math-taxonomy (CC BY-NC 4.0)",
    topicId: raw.topicId || "",
    grade,
    k12_subject: code,
  };
}
export function k12TopicBrief(topic, deps = {}, qindex = {}) {
  const grade = Number(topic?.grade || 0);
  const id = topic?.id || "";
  return {
    id, name: topic?.name || "", grade,
    stage: grade ? k12StageOfGrade(grade) : "",
    chapter: topic?.chapter || "", domain: topic?.domain || "",
    subject_code: k12SubjectCodeOf(topic),
    questions: Number(qindex[id] || 0),
    prereq_count: (deps[id] || []).length,
  };
}
export function k12Meta(topics, deps, questionsBySubject) {
  const bySubject = new Map();
  for (const topic of topics) {
    const code = k12SubjectCodeOf(topic);
    if (!bySubject.has(code)) bySubject.set(code, []);
    bySubject.get(code).push(topic);
  }
  const subjects = [];
  for (const [code, name] of K12_SUBJECTS) {
    const questions = questionsBySubject[code] || [];
    const topicList = bySubject.get(code) || [];
    if (!questions.length && !topicList.length) continue;
    const grades = [...new Set(topicList.map((topic) => Number(topic.grade || 0)).filter(Boolean))].sort((a,b)=>a-b);
    subjects.push({ code, name, questions: questions.length, topics: topicList.length, grades });
  }
  return {
    available: true,
    data_version: "v2026.12.11",
    source: "cn-math-taxonomy (CC BY-NC 4.0)",
    total_topics: topics.length,
    total_dependencies: Object.values(deps).reduce((sum, value) => sum + value.length, 0),
    total_questions: Object.values(questionsBySubject).reduce((sum, value) => sum + value.length, 0),
    subjects,
  };
}
export function k12Topics(topics, deps, qindex, { subject = "", grade = 0, keyword = "", limit = 80, offset = 0 } = {}) {
  const pool = subject ? topics.filter((topic) => k12SubjectCodeOf(topic) === subject) : topics;
  const kw = k12Norm(keyword);
  const out = pool.filter((topic) => {
    if (grade && Number(topic.grade || 0) !== grade) return false;
    if (kw && !k12Norm(topic.name).includes(kw) && !k12Norm(topic.description).includes(kw)) return false;
    return true;
  }).map((topic) => k12TopicBrief(topic, deps, qindex));
  return { topics: out.slice(offset, offset + limit), total: out.length };
}
export function k12TopicDetail(tid, topicsById, deps, rdeps, qindex, mastery = []) {
  const topic = topicsById.get(tid);
  if (!topic) return null;
  const brief = k12TopicBrief(topic, deps, qindex);
  return {
    ...brief,
    description: topic.description || "",
    mastery_criteria: topic.mastery_criteria || [],
    prerequisites: (deps[tid] || []).map((id) => topicsById.get(id)).filter(Boolean)
      .map((item) => k12TopicBrief(item, deps, qindex)),
    dependents: (rdeps[tid] || []).map((id) => topicsById.get(id)).filter(Boolean)
      .slice(0, 20).map((item) => k12TopicBrief(item, deps, qindex)),
    diagnostic_question: topic.diagnostic_question || null,
    standards: (topic.standards || []).map((item) => item.id).slice(0, 6),
  };
}
export function k12PrereqChain(tid, topicsById, deps, qindex, maxDepth = 12) {
  const chain = [];
  const seen = new Set([tid]);
  let current = tid;
  for (let i = 0; i < maxDepth; i++) {
    const next = (deps[current] || []).find((id) => topicsById.has(id) && !seen.has(id));
    if (!next) break;
    current = next;
    seen.add(current);
    chain.push(k12TopicBrief(topicsById.get(current), deps, qindex));
  }
  return chain.reverse();
}
export function k12Subgraph(tid, topicsById, deps, rdeps, edgeStrength, qindex, up = 3, down = 1) {
  if (!topicsById.has(tid)) return null;
  const nodes = new Set();
  const edges = [];
  let layer = new Set([tid]);
  for (let i = 0; i < Math.max(0, up); i++) {
    const next = new Set();
    for (const current of layer) {
      for (const prereq of deps[current] || []) {
        if (!topicsById.has(prereq)) continue;
        edges.push({ from: prereq, to: current, strength: edgeStrength[`${current}|${prereq}`] || "hard" });
        if (!nodes.has(prereq)) next.add(prereq);
      }
    }
    for (const item of next) nodes.add(item);
    layer = next;
  }
  layer = new Set([tid]);
  for (let i = 0; i < Math.max(0, down); i++) {
    const next = new Set();
    for (const current of layer) {
      for (const child of rdeps[current] || []) {
        if (!topicsById.has(child)) continue;
        edges.push({ from: current, to: child, strength: edgeStrength[`${child}|${current}`] || "hard" });
        if (!nodes.has(child)) next.add(child);
      }
    }
    for (const item of next) nodes.add(item);
    layer = next;
  }
  nodes.add(tid);
  return {
    center: tid,
    nodes: [...nodes].filter((id) => topicsById.has(id))
      .map((id) => k12TopicBrief(topicsById.get(id), deps, qindex)),
    edges,
  };
}
function k12Shuffle(items) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function k12FilterQuestions(questions, { grade = 0, topicId = "", difficulty = 0, qtype = "", keyword = "", limit = 10 } = {}) {
  const kw = k12Norm(keyword);
  const pool = questions.filter((question) => {
    if (grade && Number(question.grade || 0) !== grade) return false;
    if (topicId && question.topicId !== topicId) return false;
    if (difficulty && Number(question.difficulty) !== difficulty) return false;
    if (qtype && question.type !== qtype) return false;
    if (kw && !k12Norm(question.question).includes(kw)) return false;
    return true;
  });
  return k12Shuffle(pool).slice(0, limit);
}
export function k12Search(keyword, questions, topics, deps, qindex, limit = 12) {
  const kw = k12Norm(keyword);
  if (!kw) return { questions: [], topics: [] };
  const qHits = [];
  for (const question of questions) {
    if (qHits.length >= limit) break;
    if (k12Norm(question.question).includes(kw) || k12Norm(question.explanation).includes(kw)) qHits.push(question);
  }
  const tHits = [];
  for (const topic of topics) {
    if (tHits.length >= 12) break;
    if (k12Norm(topic.name).includes(kw) || k12Norm(topic.description).includes(kw)) {
      tHits.push(k12TopicBrief(topic, deps, qindex));
    }
  }
  return { questions: qHits, topics: tHits };
}
export function k12DiagnosePack(tid, topicsById, deps, rdeps, qindex, questionIndex) {
  if (!topicsById.has(tid)) return null;
  const chain = k12PrereqChain(tid, topicsById, deps, qindex);
  const questions = [];
  for (const topic of chain) {
    const list = questionIndex[topic.id] || [];
    if (list.length) questions.push(list[Math.floor(Math.random() * list.length)]);
  }
  questions.push(...(questionIndex[tid] || []).slice(0, 5));
  return {
    target: k12TopicDetail(tid, topicsById, deps, rdeps, qindex),
    chain, questions, prereq_per_layer: 1,
  };
}
