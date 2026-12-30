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

export function updateMistake(mistakes = [], body = {}, now = new Date().toISOString()) {
  const mid = String(body.id || "").trim();
  const qid = String(body.qid || "").trim();
  if (!mid && !qid) return { error: "id 或 qid 必填" };
  let updated = null;
  const next = mistakes.map((item) => {
    if (!((mid && item.id === mid) || (qid && item.qid === qid))) return item;
    const copy = { ...item };
    if ("reason" in body) copy.reason = String(body.reason || "未分类").slice(0, 40);
    if ("note" in body) copy.note = String(body.note || "").slice(0, 1000);
    if ("status" in body && (body.status === "待复习" || body.status === "已消灭")) {
      copy.status = body.status;
      if (body.status === "已消灭") copy.cleared_at = now;
      else delete copy.cleared_at;
    }
    if (body.master === true) { copy.status = "已消灭"; copy.cleared_at = now; }
    copy.updated = now;
    updated = copy;
    return copy;
  });
  if (!updated) return { error: "错题不存在" };
  return { mistakes: next, item: updated };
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
    stage: "", goal: "", grade: "", major: "", has_material: null, target_date: "",
    daily_minutes: 30, onboarded: false, updated: "",
  };
}

export function normalizeProfile(raw = {}, now = new Date()) {
  const profile = emptyProfile();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return profile;
  for (const key of ["stage", "goal", "grade", "major", "has_material", "target_date", "daily_minutes"]) {
    if (Object.prototype.hasOwnProperty.call(raw, key)) profile[key] = raw[key];
  }
  const known = new Set(STAGES.map((stage) => stage.id));
  if (profile.stage && !known.has(profile.stage)) {
    profile.custom_stage = String(profile.stage).slice(0, 40);
    profile.stage = "custom";
  }
  profile.goal = String(profile.goal || "").trim().slice(0, 80);
  const rawGrade = String(profile.grade || "").trim();
  profile.grade = "";
  if (/^\d{1,2}(-\d{1,2})?$/.test(rawGrade)) {
    const nums = rawGrade.split("-").map((n) => Number.parseInt(n, 10));
    if (nums.every((n) => n >= 1 && n <= 16) && (nums.length === 1 || nums[0] <= nums[1])) profile.grade = rawGrade;
  }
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

const GRADE_TEXT = { "1": "一年级", "2": "二年级", "3": "三年级", "4": "四年级", "5": "五年级",
  "6": "六年级", "7": "初一", "8": "初二", "9": "初三", "10": "高一", "11": "高二",
  "12": "高三", "13-16": "高中进阶（选修）" };

export function profileGreeting(profile = {}) {
  if (!profile.onboarded) return "先花 30 秒告诉我你的情况，我再给你合适的学习方法。";
  let stage = profile.stage === "custom" && profile.custom_stage
    ? profile.custom_stage
    : (STAGES.find((item) => item.id === profile.stage)?.label || "学习者");
  const grade = GRADE_TEXT[String(profile.grade || "")] || "";
  if (grade) {
    if (profile.stage === "parent") stage = `家长（孩子${grade}）`;
    else if (profile.stage === "teacher") stage = `教师（教${grade}）`;
    else stage = `${grade} · ${stage}`;
  }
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
  const totalMinutes = Math.max(15, Math.round(daily * 60));
  const mReview = Math.max(1, Math.round(totalMinutes * 0.20));
  const mLearn = Math.max(1, Math.round(totalMinutes * 0.40));
  const mPractice = Math.max(1, Math.round(totalMinutes * 0.30));
  const mWrap = Math.max(0, totalMinutes - mReview - mLearn - mPractice);
  const dailyBlocks = [
    { name: "复习旧知", minutes: mReview, desc: "先清到期复习卡，再看昨天的错题笔记（最高优先级）" },
    { name: "专项学习", minutes: mLearn, desc: "按考纲推进一个小节，或补最薄弱的 1 个知识点" },
    { name: "练习巩固", minutes: mPractice, desc: "限时做题：基础阶段按章节，强化阶段专项，冲刺阶段整卷" },
    { name: "复盘整理", minutes: mWrap, desc: "把今天错的题写清错因，记下明天要解决的 1 个问题" },
  ];
  const milestones = [
    { phase: "基础阶段", date: phases[0].end, goal: "过完考纲，建立知识框架",
      measure: "基础题正确率 ≥ 70%；每个章节至少完成 5 道基础题；错题当天录入" },
    { phase: "强化阶段", date: phases[1].end, goal: "突破薄弱专项，提升做题速度",
      measure: "阶段模考正确率较初始提升 ≥ 10%；错题消灭率 ≥ 60%；完成至少 1 次限时整卷" },
    { phase: "冲刺阶段", date: examDate, goal: "整卷模拟，稳定发挥",
      measure: "最近 2 次模考平均分达到目标；错题本清零；按真实考试时间完成 2 套整卷" },
  ];
  const tips = [
    "先复习再学新内容：到期复习卡的收益通常高于刷新题。",
    "错题不是抄一遍，而是写清「错因 + 正确思路 + 下次如何避免」。",
    "每 7 天做一次小复盘：看正确率、错因分布和最薄弱知识点是否变化。",
    "考前 3 天回归基础与错题本，保证睡眠，不临时熬夜刷偏题。",
  ];
  return {
    plan: {
      subject, exam_date: examDate, days_left: daysLeft, daily_hours: daily,
      total_hours: pythonRound(daily * daysLeft), focus, phases,
      weekly: buildWeekly(s1, daysLeft, daily, subject),
      daily_blocks: dailyBlocks, milestones, tips,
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
    else if (options.length && /^[A-F]{2,6}$/.test(upper)) type = "多选题";
    else if (options.length) type = "选择题";
    else type = "解答题";
  }
  return {
    id: String(raw.id || `${fallbackTag}_${stableTextHash(question)}`),
    stage, subject, type,
    grade: Number.parseInt(raw.grade || 0, 10) || 0,
    chapter: String(raw.chapter || "").trim(),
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

export function gradeMatches(rawGrade, spec) {
  const grade = Number.parseInt(rawGrade || 0, 10) || 0;
  if (!grade) return false;
  const text = String(spec || "").trim();
  if (!text) return true;
  if (text.includes("-")) {
    const [lo, hi] = text.split("-", 2).map((n) => Number.parseInt(n, 10));
    return Number.isFinite(lo) && Number.isFinite(hi) && grade >= lo && grade <= hi;
  }
  return grade === Number.parseInt(text, 10);
}

export function queryQuestions(builtin = [], user = [], filters = {}) {
  let items = filters.source_filter === "builtin" ? [...builtin]
    : filters.source_filter === "user" ? [...user] : [...builtin, ...user];
  if (filters.stage) items = items.filter((q) => q.stage === filters.stage);
  if (filters.grade) items = items.filter((q) => gradeMatches(q.grade, filters.grade));
  if (filters.chapter) items = items.filter((q) => String(q.chapter || "") === filters.chapter || String(q.chapter || "").includes(filters.chapter));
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

export function questionFacets(items = [], filters = {}) {
  let pool = items;
  if (filters.stage) pool = pool.filter((q) => q.stage === filters.stage);
  if (filters.subject) pool = pool.filter((q) => q.subject === filters.subject);
  const out = { stages: {}, subjects: {}, types: {}, knowledge: {}, total: pool.length };
  for (const q of pool) {
    out.stages[q.stage] = (out.stages[q.stage] || 0) + 1;
    const subjectKey = `${q.stage}/${q.subject}`;
    out.subjects[subjectKey] = (out.subjects[subjectKey] || 0) + 1;
    out.types[q.type] = (out.types[q.type] || 0) + 1;
    if (q.knowledge) out.knowledge[q.knowledge] = (out.knowledge[q.knowledge] || 0) + 1;
  }
  return out;
}

export function questionFacetsV2(items = [], filters = {}) {
  const sortEntries = (obj) => Object.fromEntries(Object.entries(obj).sort((a, b) => (b[1] - a[1]) || String(a[0]).localeCompare(String(b[0]))));
  const aggregate = (list, keyFn) => {
    const out = {};
    for (const item of list) {
      const key = keyFn(item);
      if (key === undefined || key === null || key === "") continue;
      out[key] = (out[key] || 0) + 1;
    }
    return out;
  };
  const stage = String(filters.stage || "");
  const subject = String(filters.subject || "");
  const grade = String(filters.grade || "");
  const chapter = String(filters.chapter || "");
  const qtype = String(filters.qtype || "");
  const difficulty = Number(filters.difficulty || 0) || 0;
  const keyword = String(filters.keyword || "").trim();
  const knowledge = String(filters.knowledge || "");
  const out = { stages: {}, subjects: {}, grades: {}, chapters: {}, knowledge: {}, types: {}, difficulties: {}, total: 0, total_bank: items.length };
  out.stages = sortEntries(aggregate(items, (q) => q.stage || ""));
  const stageItems = items.filter((q) => !stage || q.stage === stage);
  const subjScope = stageItems.filter((q) => !grade || gradeMatches(q.grade, grade));
  out.subjects = sortEntries(aggregate(subjScope, (q) => `${q.stage || ""}/${q.subject || ""}`));
  out.grades = sortEntries(aggregate(stageItems, (q) => String(q.grade || "")));
  let base = stageItems.filter((q) => !subject || q.subject === subject);
  if (grade) base = base.filter((q) => gradeMatches(q.grade, grade));
  out.chapters = sortEntries(aggregate(base, (q) => q.chapter || ""));
  const kpItems = base.filter((q) => !chapter || q.chapter === chapter || String(q.chapter || "").includes(chapter));
  const kpAll = sortEntries(aggregate(kpItems, (q) => q.knowledge || ""));
  out.knowledge = Object.fromEntries(Object.entries(kpAll).slice(0, 240));
  out._knowledge_total = Object.keys(kpAll).length;
  out.types = sortEntries(aggregate(kpItems, (q) => q.type || ""));
  const typed = kpItems.filter((q) => !qtype || q.type === qtype);
  out.difficulties = sortEntries(aggregate(typed, (q) => String(q.difficulty || 0)));
  let final = typed;
  if (knowledge) final = final.filter((q) => String(q.knowledge || "").includes(knowledge));
  if (difficulty) final = final.filter((q) => Number(q.difficulty || 0) === difficulty);
  if (keyword) {
    final = final.filter((q) => String(q.question || "").includes(keyword) ||
      String(q.knowledge || "").includes(keyword) || String(q.explanation || "").includes(keyword));
  }
  out.total = final.length;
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
    // last_review is stored as UTC without an offset (toISOString().slice(0, 19)).
    // new Date() would parse that as local time and skew elapsed days by the timezone offset,
    // which made fsrsReview return different intervals depending on the machine's timezone.
    const rawLast = String(card.last_review).trim();
    const previous = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(rawLast)
      ? new Date(rawLast.replace(" ", "T") + "Z")
      : new Date(rawLast);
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
    chapter: topic.chapter || "",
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

export const PAPER_DEFAULT_BLUEPRINTS = {
  "小学": [
    { section: "一、选择题", type: "选择题", count: 8, score: 3 },
    { section: "二、填空题", type: "填空题", count: 6, score: 3 },
    { section: "三、判断题", type: "判断题", count: 5, score: 2 },
    { section: "四、解答题", type: "解答题", count: 4, score: 8 },
  ],
  "初中": [
    { section: "一、选择题", type: "选择题", count: 10, score: 3 },
    { section: "二、填空题", type: "填空题", count: 6, score: 3 },
    { section: "三、解答题", type: "解答题", count: 7, score: 10 },
  ],
  "高中": [
    { section: "一、单项选择题", type: "选择题", count: 8, score: 5 },
    { section: "二、填空题", type: "填空题", count: 4, score: 5 },
    { section: "三、解答题", type: "解答题", count: 5, score: 12 },
  ],
  "通用": [
    { section: "一、选择题", type: "选择题", count: 10, score: 3 },
    { section: "二、填空题", type: "填空题", count: 5, score: 4 },
    { section: "三、解答题", type: "解答题", count: 4, score: 10 },
  ],
};

export function normalizePaperBlueprint(blueprint, stage = "通用") {
  const base = PAPER_DEFAULT_BLUEPRINTS[stage] || PAPER_DEFAULT_BLUEPRINTS["通用"];
  const source = Array.isArray(blueprint) && blueprint.length ? blueprint : base;
  const numerals = "一二三四五六";
  return source.map((section, index) => {
    const item = {
      section: String(section?.section || `${numerals[index] || index + 1}、${section?.type || "题目"}`),
      type: String(section?.type || "选择题"),
      count: Math.max(1, Math.min(40, Number.parseInt(section?.count || 5, 10) || 5)),
      score: Math.max(1, Math.min(60, Number.parseInt(section?.score || 3, 10) || 3)),
      note: String(section?.note || "").trim().slice(0, 120),
    };
    if (section && section.answer_space !== undefined && section.answer_space !== null) item.answer_space = Boolean(section.answer_space);
    return item;
  });
}

function isChoiceQuestion(question) {
  return (question?.options || []).length >= 2;
}

function typeCandidates(pool, type) {
  const typ = String(type || "").trim();
  if (!typ) return [...pool];
  const exact = pool.filter((q) => (q.type || "选择题") === typ);
  if (exact.length) return exact;
  const fuzzy = pool.filter((q) => String(q.type || "").includes(typ) || typ.includes(String(q.type || "")));
  if (fuzzy.length) return fuzzy;
  let cats = [];
  if (/选择|单选|多选/.test(typ)) {
    cats = pool.filter((q) => isChoiceQuestion(q));
  } else if (typ.includes("判断")) {
    cats = pool.filter((q) => String(q.type || "").includes("判断") ||
      (!isChoiceQuestion(q) && ["对", "错", "T", "F", "√", "×", "正确", "错误"].includes(String(q.answer || "").trim())));
  } else if (typ.includes("填空")) {
    cats = pool.filter((q) => String(q.type || "").includes("填空") ||
      (!isChoiceQuestion(q) && String(q.question || "").includes("____")));
  } else if (/解答|主观|简答|计算|问答|论述|写作|材料|分析|应用/.test(typ)) {
    cats = pool.filter((q) => !isChoiceQuestion(q));
  }
  return cats.length ? cats : [...pool];
}

export function suggestPaperBlueprint(pool = [], totalScore = 100) {
  const counts = new Map();
  const choiceTypes = new Set();
  for (const q of pool) {
    const t = String(q?.type || "选择题");
    counts.set(t, (counts.get(t) || 0) + 1);
    if (isChoiceQuestion(q)) choiceTypes.add(t);
  }
  if (!counts.size) {
    return [
      { section: "一、选择题", type: "选择题", count: 10, score: 3 },
      { section: "二、填空题", type: "填空题", count: 5, score: 4 },
      { section: "三、解答题", type: "解答题", count: 4, score: 10 },
    ];
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 4);
  const choiceLike = ranked.filter(([t]) => choiceTypes.has(t) || t.includes("选择")).map(([t]) => t);
  const other = ranked.filter(([t]) => !choiceLike.includes(t)).map(([t]) => t);
  const ordered = [...choiceLike, ...other].slice(0, 4);
  const nums = "一二三四";
  const totalN = ordered.reduce((sum, t) => sum + Math.min(counts.get(t), 15), 0) || 1;
  return ordered.map((t, i) => {
    const capped = Math.min(counts.get(t), 15);
    const cnt = Math.max(1, Math.min(15, capped, Math.max(3, Math.round(15 * capped / totalN))));
    return {
      section: `${nums[i]}、${t}`, type: t, count: cnt,
      score: Math.max(1, Math.round(totalScore / Math.max(1, totalN))),
    };
  });
}

export function assemblePaperFromBank(blueprint, pool, seed = null) {
  let state = seed === null || seed === undefined ? Math.floor(Math.random() * 0xffffffff)
    : (typeof seed === "number" ? seed >>> 0 : Number.parseInt(stableTextHash(seed), 36) >>> 0);
  const random = () => {
    state += 0x6D2B79F5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const sections = [];
  const missing = [];
  const takenIds = new Set();
  const takenStems = new Set();
  for (const section of blueprint) {
    let candidates = [...typeCandidates(pool, section.type)];
    if (String(section.type || "").includes("选择") || section.type === "选择题") {
      candidates = [
        ...candidates.filter((q) => (q.options || []).length >= 2),
        ...candidates.filter((q) => (q.options || []).length < 2),
      ];
    }
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
    }
    const picked = [];
    for (const question of candidates) {
      const qid = question?.id;
      const key = String(question.question || "").replace(/\s/g, "").slice(0, 24);
      if ((qid && takenIds.has(qid)) || takenStems.has(key)) continue;
      if (qid) takenIds.add(qid);
      takenStems.add(key);
      picked.push({ ...question, score: section.score });
      if (picked.length >= section.count) break;
    }
    sections.push({ section: section.section, type: section.type, score: section.score, note: section.note || "", answer_space: section.answer_space, questions: picked });
    if (picked.length < section.count) missing.push({
      section: section.section, type: section.type,
      need: section.count - picked.length, score: section.score,
    });
  }
  return { sections, missing };
}

export function paperBrief(paper) {
  const meta = paper?.meta || {};
  const sections = Array.isArray(paper?.sections) ? paper.sections : [];
  const questions = sections.reduce((sum, section) => sum + (section.questions || []).length, 0);
  const score = sections.reduce((sum, section) => sum +
    (section.questions || []).reduce((total, question) => total + Number(question.score || 0), 0), 0);
  return {
    id: paper?.id || "", title: meta.title || "", subject: meta.subject || "",
    stage: meta.stage || "", source: meta.source || "", created: meta.created || "", questions, score,
  };
}

function paperEscape(value) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

const PAPER_CSS = `
:root{--ink:#1a1a1a;--line:#444}*{margin:0;padding:0;box-sizing:border-box}
body{font-family:"Times New Roman","SimSun","Songti SC",serif;color:var(--ink);font-size:12.5pt;line-height:1.75;background:#e8e8e8}
.sheet{width:210mm;min-height:297mm;margin:8mm auto;background:#fff;padding:14mm 14mm 14mm 30mm;position:relative;box-shadow:0 2px 12px rgba(0,0,0,.18)}
@media print{body{background:#fff}.sheet{margin:0;box-shadow:none;width:auto;min-height:auto;padding:0 0 0 16mm}.no-print{display:none!important}.pb{page-break-before:always}}
.seal{position:absolute;left:9mm;top:0;bottom:0;width:0;border-left:1px dashed var(--line)}
.seal .t{position:absolute;top:120mm;left:-9.5mm;transform:rotate(-90deg);transform-origin:center;font-size:9pt;letter-spacing:4px;white-space:nowrap;color:#666}
.ph{text-align:center;margin-bottom:6mm}.ph .exam{font-size:17pt;font-weight:700;letter-spacing:1px}
.ph .meta{font-size:11pt;margin-top:2mm;color:#333}.ph .rule{border-top:1.5px solid var(--ink);margin-top:3mm}
.idrow{display:flex;gap:6mm;font-size:11pt;margin:4mm 0 2mm;align-items:baseline;flex-wrap:wrap}
.idrow .slot{flex:1 1 30mm;min-width:26mm;border-bottom:1px solid var(--ink);text-align:center;font-size:10pt;color:#888}
.scorebox{border:1px solid var(--ink);text-align:center;font-size:10pt;margin:2mm 0 5mm;width:52mm;margin-left:auto}
.scorebox .row{display:flex;border-bottom:1px solid var(--ink)}.scorebox .row:last-child{border-bottom:none}
.scorebox .cell{flex:1;padding:1mm 2mm;border-right:1px solid var(--ink)}.scorebox .cell:last-child{border-right:none}
.sec{font-weight:700;margin:5mm 0 2.5mm;font-size:13pt}.q{margin-bottom:4.5mm;text-align:justify}
.q .stem{display:flex;gap:1.5mm}.q .no{flex:0 0 auto}.opts{display:flex;flex-wrap:wrap;gap:0 8mm;margin:1.5mm 0 0 7mm}
.opts .o{flex:0 0 44%;min-width:60mm}.opts.single .o{flex:0 0 100%}
.blank{display:inline-block;min-width:22mm;border-bottom:1px solid var(--ink)}
.answer-space{height:34mm;border:1px dashed #bbb;margin:2mm 0 2mm 7mm}.answer-space.tall{height:52mm}
.qsrc{font-size:8.5pt;color:#999;margin-left:7mm}.omr{width:100%;border-collapse:collapse;font-size:10pt;margin-top:2mm}
.omr td,.omr th{border:1px solid #888;padding:1.5mm 2mm;text-align:center}.omr th{background:#f2f2f2}
.card-btn{display:inline-block;padding:2mm 5mm;border:1px solid var(--ink);border-radius:2mm;text-decoration:none;color:var(--ink);font-size:10.5pt;margin-right:3mm}
.ans .q{margin-bottom:3mm}.ans .a{margin-left:7mm}.tag-ai{color:#b45309;font-size:9pt}
.notice{border:1px solid var(--ink);padding:2.5mm 4mm;margin:2mm 0 4mm;font-size:10.5pt;line-height:1.6}
.sec-note{font-weight:400;font-size:10.5pt;margin-left:2mm;color:#333}
@page{size:A4;margin:12mm}
`;

export function paperNormLayout(layout = {}) {
  const src = layout && typeof layout === "object" ? layout : {};
  const cols = String(src.columns || "single").toLowerCase();
  return {
    seal_line: src.seal_line === undefined ? true : Boolean(src.seal_line),
    columns: cols === "double" ? "double" : "single",
    answer_space: src.answer_space === undefined ? true : Boolean(src.answer_space),
    answer_card: Boolean(src.answer_card ?? false),
    include_answers: src.include_answers === undefined ? true : Boolean(src.include_answers),
    score_table: src.score_table === undefined ? true : Boolean(src.score_table),
    paper_size: "A4",
  };
}

export function paperCleanInstructions(raw) {
  const parts = Array.isArray(raw) ? raw.map(String) : String(raw || "").split(/[\n；;]+/);
  const out = [];
  for (const item of parts) {
    const cleaned = String(item || "").replace(/^\s*\d+\s*[.．、)）]\s*/, "").trim();
    if (cleaned) out.push(cleaned.slice(0, 200));
  }
  return out.slice(0, 8);
}

export function paperSanitizeTemplate(tpl = {}) {
  const src = tpl && typeof tpl === "object" ? tpl : {};
  const sections = [];
  for (const [i, sec] of (Array.isArray(src.sections) ? src.sections : []).entries()) {
    if (!sec || typeof sec !== "object") continue;
    const count = Math.max(1, Math.min(100, Number.parseInt(sec.count || 5, 10) || 5));
    const score = Math.max(1, Math.min(60, Number.parseInt(sec.score || sec.score_each || 3, 10) || 3));
    const item = {
      section: String(sec.section || `第${i + 1}大题`).slice(0, 80),
      type: String(sec.type || "解答题").slice(0, 20),
      count, score,
      note: String(sec.note || "").slice(0, 120),
    };
    if (sec.answer_space !== undefined && sec.answer_space !== null) item.answer_space = Boolean(sec.answer_space);
    sections.push(item);
  }
  const duration = Math.max(10, Math.min(600, Number.parseInt(src.duration || src.duration_minutes || 90, 10) || 90));
  const computed = sections.reduce((n, x) => n + x.count * x.score, 0);
  const totalScore = Number.parseInt(src.total_score || computed, 10) || computed;
  return {
    id: String(src.id || ""),
    name: String(src.name || "识别的试卷模板").slice(0, 60),
    title_style: String(src.title_style || "").slice(0, 120),
    title_example: String(src.title_example || "").slice(0, 120),
    subject: String(src.subject || "").slice(0, 30),
    stage: String(src.stage || "").slice(0, 20),
    school: String(src.school || "").slice(0, 60),
    exam_note: String(src.exam_note || "").slice(0, 120),
    instructions: paperCleanInstructions(src.instructions),
    sections,
    layout: paperNormLayout(src.layout || {}),
    duration,
    total_score: totalScore,
    created: String(src.created || ""),
    saved_at: String(src.saved_at || ""),
    provider: String(src.provider || ""),
  };
}

export function renderPaperHtml(paper) {
  const meta = paper?.meta || {};
  const rawLayout = meta.layout && typeof meta.layout === "object" ? meta.layout : {};
  const layout = paperNormLayout({
    ...rawLayout,
    ...(meta.seal_line !== undefined ? { seal_line: meta.seal_line } : {}),
    ...(meta.include_answers !== undefined ? { include_answers: meta.include_answers } : {}),
    ...(meta.answer_card !== undefined ? { answer_card: meta.answer_card } : {}),
    ...(meta.score_table !== undefined ? { score_table: meta.score_table } : {}),
  });
  const title = paperEscape(meta.title || `${meta.subject || "综合"}试卷`);
  const subject = paperEscape(meta.subject || "");
  const stage = paperEscape(meta.stage || "");
  const duration = meta.duration || 90;
  const seal = layout.seal_line;
  const showAnswers = layout.include_answers;
  const showCard = layout.answer_card;
  const showScoreTable = layout.score_table;
  const school = paperEscape(meta.school || "");
  const examNote = paperEscape(meta.exam_note || "");
  const instructions = paperCleanInstructions(meta.instructions);
  const sections = Array.isArray(paper?.sections) ? paper.sections : [];
  const totalScore = sections.reduce((sum, section) => sum +
    (section.questions || []).reduce((n, q) => n + Number(q.score || 0), 0), 0);
  const parts = [`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>${PAPER_CSS}</style></head><body>`,
    '<div class="no-print" style="max-width:210mm;margin:6mm auto;"><a class="card-btn" href="javascript:window.print()">🖨️ 打印 / 导出 PDF</a><span style="font-size:10.5pt;color:#666">在打印对话框中选「另存为 PDF」，纸张 A4，边距设为「无」或「默认」。</span></div>',
    '<div class="sheet">'];
  if (seal) parts.push('<div class="seal"><div class="t">密────────封────────线────────内────────不────────要────────答────────题</div></div>');
  const metaBits = [];
  if (school) metaBits.push(school);
  if (stage || subject) metaBits.push(`${stage} ${subject}`.trim());
  metaBits.push(`考试时间：${duration} 分钟`);
  metaBits.push(`满分：${totalScore} 分`);
  if (examNote) metaBits.push(examNote);
  parts.push(`<div class="ph"><div class="exam">${title}</div><div class="meta">${metaBits.map(paperEscape).join(" ｜ ")}</div><div class="rule"></div></div>`);
  if (instructions.length) parts.push(`<div class="notice"><b>考生须知：</b> ${instructions.map((x, i) => `${i + 1}. ${paperEscape(x)}`).join(" ")}</div>`);
  parts.push('<div class="idrow"><span>姓名</span><span class="slot"></span><span>班级</span><span class="slot"></span><span>学号</span><span class="slot"></span></div>');
  if (showScoreTable) parts.push('<div class="scorebox"><div class="row"><div class="cell">得 分</div><div class="cell">评卷人</div></div><div class="row"><div class="cell" style="height:8mm"></div><div class="cell"></div></div></div>');
  let number = 0;
  for (const section of sections) {
    const questions = section.questions || [];
    if (!questions.length) continue;
    const sectionType = String(section.type || "");
    const secScore = Number(section.score || (questions[0]?.score || 0));
    const note = String(section.note || "").trim();
    parts.push(`<div class="sec">${paperEscape(section.section)}${note ? `<span class="sec-note">（${paperEscape(note)}）</span>` : ""}（共 ${questions.length} 题，每题 ${paperEscape(secScore)} 分，共 ${paperEscape(questions.length * secScore)} 分）</div>`);
    let choiceCols = layout.columns === "double" ? "" : "single";
    if (layout.columns !== "single" && layout.columns !== "double") {
      choiceCols = questions.some((q) => (q.options || []).some((option) => String(option).length > 26)) ? "single" : "";
    }
    let wantSpace = section.answer_space;
    if (wantSpace === undefined || wantSpace === null) wantSpace = /解答|简答|作文|计算|证明|应用|论述/.test(sectionType);
    if (!layout.answer_space) wantSpace = false;
    for (const q of questions) {
      number += 1;
      const stem = paperEscape(q.question || "").replace(/____/g, '<span class="blank"></span>').replace(/\n/g, "<br>");
      const source = meta.show_source && q.source ? `<div class="qsrc">来源：${paperEscape(q.source)}</div>` : "";
      const body = [`<div class="q"><div class="stem"><span class="no">${number}.</span><span class="txt">${stem}</span></div>`];
      if ((q.options || []).length) body.push(`<div class="opts ${choiceCols}">` + q.options.map((option) => `<span class="o">${paperEscape(option)}</span>`).join("") + "</div>");
      if (wantSpace) body.push(`<div class="answer-space${/解答|作文|论述|计算|证明/.test(sectionType) ? " tall" : ""}"></div>`);
      body.push(source + "</div>");
      parts.push(body.join(""));
    }
  }
  if (showCard) {
    const rows = [];
    let n = 0;
    for (const section of sections) {
      if (!String(section.type || "").includes("选择")) continue;
      for (const q of section.questions || []) {
        n += 1;
        const options = (q.options || []).slice(0, 6).map((option) => `<span style="margin:0 2mm">[${paperEscape(String(option)[0] || "")}]</span>`).join("");
        rows.push(`<tr><td>${n}</td><td>${options}</td></tr>`);
      }
    }
    if (rows.length) parts.push('<div class="pb sec">答题卡（选择题）</div><table class="omr"><tr><th style="width:12mm">题号</th><th>请用 2B 铅笔填涂</th></tr>' + rows.join("") + "</table>");
  }
  if (showAnswers) {
    parts.push('<div class="pb sec">参考答案与解析</div><div class="ans">');
    number = 0;
    for (const section of sections) for (const q of section.questions || []) {
      number += 1;
      const aiTag = q.ai ? ' <span class="tag-ai">⚠️AI 生成，请审核</span>' : "";
      parts.push(`<div class="q"><b>${number}.</b> <span class="a">${paperEscape(q.answer || "（原卷未提供答案）")}${aiTag}</span>${q.explanation ? `<div class="a" style="color:#555">${paperEscape(q.explanation)}</div>` : ""}</div>`);
    }
    parts.push("</div>");
  }
  parts.push("</div></body></html>");
  return parts.join("");
}

export function paperTemplatePrompt(text) {
  return `你是试卷版式分析专家。分析下面这份试卷原文，提取卷面结构与排版信息，只输出结构信息，不要输出原题内容。严格输出 JSON 对象（不要代码块标记）：
{
  "title_example": "原卷卷首标题原文（如：XX中学2026学年第一学期期中考试七年级数学试卷）",
  "title_style": "卷首标题写法描述",
  "subject": "语文/数学/英语/物理/化学/生物/历史/地理/政治/科学/行测/申论/综合，推断不出写空",
  "school": "出现的学校/机构名，没有写空",
  "exam_note": "标题下的考试说明，如 闭卷 120分钟 满分120分，没有写空",
  "instructions": ["考生须知/注意事项中的逐条要求，最多6条"],
  "sections": [
    {"section": "大题标题原文（如一、选择题）", "type": "选择题/填空题/判断题/解答题/作文/其他", "count": 题数, "score_each": 每题分值, "note": "该大题的特别要求（如多选、选做题、共几小题）", "answer_space": true}
  ],
  "layout": {"seal_line": true, "columns": "single/double", "answer_space": true, "answer_card": false, "include_answers": true, "score_table": true},
  "duration_minutes": 90,
  "total_score": 100,
  "stage": "小学/初中/高中/大学/其他"
}

试卷原文：
${String(text || "").slice(0, 12000)}`;
}

export function parsePaperTemplate(raw) {
  let text = String(raw || "").trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/gs, "");
  const match = text.match(/\{[\s\S]*\}/);
  let data;
  try { data = JSON.parse(match ? match[0] : text); } catch { return null; }
  const sections = [];
  for (const [index, section] of (data.sections || []).entries()) {
    if (!section || typeof section !== "object") continue;
    const count = Math.max(1, Math.min(100, Number.parseInt(section.count || 5, 10) || 5));
    const score = Math.max(1, Math.min(60, Number.parseInt(section.score_each || section.score || 3, 10) || 3));
    const item = {
      section: String(section.section || "").trim() || `第${index + 1}大题`,
      type: String(section.type || "解答题").trim(),
      count, score,
      note: String(section.note || "").trim(),
    };
    if (section.answer_space !== undefined && section.answer_space !== null) item.answer_space = Boolean(section.answer_space);
    sections.push(item);
  }
  if (!sections.length) return null;
  const layout = paperNormLayout(data.layout || {});
  const duration = Math.max(10, Math.min(600, Number.parseInt(data.duration_minutes || data.duration || 90, 10) || 90));
  const totalScore = Number.parseInt(data.total_score || sections.reduce((sum, item) => sum + item.count * item.score, 0), 10)
    || sections.reduce((sum, item) => sum + item.count * item.score, 0);
  return {
    title_style: String(data.title_style || "").trim().slice(0, 120),
    title_example: String(data.title_example || "").trim().slice(0, 120),
    subject: String(data.subject || "").trim().slice(0, 30),
    stage: String(data.stage || "").trim().slice(0, 20),
    school: String(data.school || "").trim().slice(0, 60),
    exam_note: String(data.exam_note || "").trim().slice(0, 120),
    instructions: paperCleanInstructions(data.instructions),
    sections,
    layout,
    duration,
    total_score: totalScore,
  };
}

export function blueprintFromTemplate(template, stage = "通用") {
  const out = [];
  for (const [i, sec] of (template?.sections || []).entries()) {
    if (!sec || typeof sec !== "object") continue;
    const item = {
      section: String(sec.section || `第${i + 1}大题`),
      type: String(sec.type || "解答题"),
      count: Math.max(1, Math.min(100, Number.parseInt(sec.count || 5, 10) || 5)),
      score: Math.max(1, Math.min(60, Number.parseInt(sec.score || sec.score_each || 3, 10) || 3)),
      note: String(sec.note || "").trim().slice(0, 120),
    };
    if (sec.answer_space !== undefined && sec.answer_space !== null) item.answer_space = Boolean(sec.answer_space);
    out.push(item);
  }
  return out;
}
export function paperTemplatePromptText(text) {
  return paperTemplatePrompt(text);
}

export function aiSectionPrompt(section, subject, stage, knowledge = "", difficulty = "") {
  const knowledgeText = knowledge ? `重点考查知识点：${knowledge}。` : "";
  const difficultyText = difficulty ? `难度：${difficulty}。` : "";
  const noteText = section.note ? `本大题特别要求：${section.note}。` : "";
  const count = section.count;
  let format;
  if (section.type === "选择题") format = '{"question":"题干","options":["A. ...","B. ...","C. ...","D. ..."],"answer":"A","explanation":"解析"}';
  else if (section.type === "填空题") format = '{"question":"题干（空用____）","answer":"答案","explanation":"解析"}';
  else if (section.type === "判断题") format = '{"question":"陈述句","answer":"√ 或 ×","explanation":"解析"}';
  else format = '{"question":"题干（可分小问）","answer":"完整解答过程与最终答案","explanation":"要点"}';
  return `你是资深${stage}${subject}命题教师。请为「${section.section || section.type}」命制 ${count} 道${section.type}，用于正规考试。${knowledgeText}${difficultyText}${noteText}
要求：题干严谨无歧义、数值合理、难度梯度排列；解析写清关键步骤；不得重复。
严格输出 JSON 数组（不要 markdown 代码块），每题格式：${format}`;
}

export function parseAiQuestions(raw) {
  let text = String(raw || "").trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/gs, "");
  let data;
  try { data = JSON.parse(text); }
  catch {
    const match = text.match(/\[[\s\S]*\]/);
    if (!match) return [];
    try { data = JSON.parse(match[0]); } catch { return []; }
  }
  const out = [];
  for (const [index, item] of (Array.isArray(data) ? data : []).entries()) {
    if (!item || typeof item !== "object" || !String(item.question || "").trim()) continue;
    const options = (Array.isArray(item.options) ? item.options : []).map(String).filter((value) => value.trim());
    out.push({
      id: `ai_${Date.now()}_${index}_${crypto.randomUUID().slice(0, 6)}`,
      question: String(item.question).trim(), options,
      answer: String(item.answer || "").trim(),
      explanation: String(item.explanation || "").trim(),
      type: options.length ? "选择题" : "解答题",
      difficulty: 2, source: "AI 生成 ⚠️（建议教师审核）", ai: true,
      knowledge: String(item.knowledge || "").trim(),
    });
  }
  return out;
}

function paperSplitStemOptions(text) {
  const t = String(text || "").trim();
  const re = /(^|\s)([A-F])\s*[.．、)）]\s*/g;
  const seq = [];
  let expected = "A";
  let m;
  while ((m = re.exec(t))) {
    if (m[2] === expected) {
      seq.push({ start: m.index + m[1].length });
      expected = String.fromCharCode(expected.charCodeAt(0) + 1);
    }
  }
  if (!seq.length) return { stem: t, options: [] };
  const stem = t.slice(0, seq[0].start).trim();
  const options = seq.map((item, i) => t.slice(item.start, i + 1 < seq.length ? seq[i + 1].start : t.length).trim());
  return { stem, options };
}

function paperInferType(label) {
  const s = String(label || "").replace(/\s+/g, "");
  if (s.includes("判断")) return "判断题";
  if (s.includes("填空")) return "填空题";
  if (s.includes("作文") || s.includes("写作")) return "作文";
  if (s.includes("选择") || s.includes("单选") || s.includes("多选")) return "选择题";
  return "解答题";
}

function paperParseAnswerKey(lines) {
  const out = new Map();
  let cur = null;
  const numRe = /^\s*(\d{1,3})\s*[.．、)）]\s*(.*)$/;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(numRe);
    if (m && !/^\s*[（(]\s*\d+\s*[）)]/.test(line)) {
      const idx = Number(m[1]);
      const content = (m[2] || "").trim();
      cur = idx;
      if (!out.has(idx)) out.set(idx, { answer: "", explanation: "" });
      const o = out.get(idx);
      let ans = content;
      let expl = "";
      const split = content.split(/【解析】|解析[：:]/);
      if (split.length > 1) { ans = split[0]; expl = split.slice(1).join(" ").trim(); }
      ans = ans.replace(/^(?:【答案】|答案[：:]?)\s*/, "").trim();
      const am = ans.match(/^([A-F]{1,6})(?![A-Za-z])/);
      if (am) {
        o.answer = am[1];
        const rest = ans.slice(am[0].length).replace(/^[ .．、:：]+/, "").trim();
        if (rest && !o.explanation) o.explanation = rest;
      } else if (ans && ans.length <= 80) o.answer = ans;
      else if (ans) o.explanation = (o.explanation + " " + ans).trim();
      if (expl) o.explanation = (o.explanation + " " + expl).trim();
      continue;
    }
    if (cur !== null) {
      const o = out.get(cur);
      if (/^(?:【解析】|解析[：:])/.test(line)) {
        o.explanation = (o.explanation + " " + line.replace(/^(?:【解析】|解析[：:])\s*/, "")).trim();
      } else if (o.answer && o.answer.length <= 8) {
        o.explanation = (o.explanation + " " + line).trim();
      } else {
        o.answer = o.answer ? (o.answer + " " + line).trim() : line;
      }
    }
  }
  return out;
}

/** 确定性规则解析原卷文本（无模型/离线兜底），返回 {template, sections, title, warnings} 或 null。 */
export function parsePaperText(text) {
  const raw = String(text || "").replace(/\r\n?/g, "\n").replace(/【第\s*\d+\s*[页张份][^】]*】/g, "\n");
  const lines = raw.split("\n").map((x) => x.replace(/[ \t　]+/g, " ").trim()).filter(Boolean);
  if (lines.join("").length < 20) return null;
  const bodyLines = [];
  const answerLines = [];
  let inAnswers = false;
  for (const line of lines) {
    if (/^\s*(?:参考答案(?:与解析|及解析|及评分标准)?|答案与解析|答案及解析)\s*$/.test(line)) { inAnswers = true; continue; }
    (inAnswers ? answerLines : bodyLines).push(line);
  }
  const ansMap = answerLines.length ? paperParseAnswerKey(answerLines) : new Map();
  const title = (bodyLines.slice(0, 6).find((x) => x.length <= 60)) || "原卷";
  const head = raw.slice(0, 500);
  let subject = "", stage = "";
  for (const x of ["数学", "语文", "英语", "物理", "化学", "生物", "历史", "地理", "政治", "道德与法治", "科学", "行测", "申论", "综合"]) {
    if (head.includes(x)) { subject = x; break; }
  }
  for (const [kw, st] of [["小学", "小学"], ["初中", "初中"], ["七年级", "初中"], ["八年级", "初中"], ["九年级", "初中"], ["中考", "初中"], ["高一", "高中"], ["高二", "高中"], ["高三", "高中"], ["高考", "高中"], ["高中", "高中"]]) {
    if (head.includes(kw)) { stage = st; break; }
  }
  const dm = raw.match(/(?:考试时间|考试用时|时间)\s*[:：]?\s*(\d{2,3})\s*分钟/) || raw.match(/(\d{2,3})\s*分钟\s*(?:满分|完成)/);
  const duration = dm ? Number(dm[1]) : 90;
  const sm = raw.match(/(?:满分|总分)\s*[:：]?\s*(\d{2,3})\s*分/);
  const statedTotal = sm ? Number(sm[1]) : 0;
  const instructions = [];
  for (let i = 0; i < bodyLines.length; i++) {
    if (/考生须知|注意事项|考试说明/.test(bodyLines[i])) {
      for (const nxt of bodyLines.slice(i + 1, i + 9)) {
        if (/^[一二三四五六七八九十]+\s*[、.．]/.test(nxt)) break;
        const cl = nxt.replace(/^\s*\d+\s*[.．、)）]\s*/, "").trim();
        if (cl && cl.length >= 4) instructions.push(cl.slice(0, 200));
      }
      break;
    }
  }
  const sealLine = raw.includes("密封线") || raw.includes("密封");
  const secHeadRe = /^\s*([一二三四五六七八九十]+)\s*[、.．]\s*(.+?)\s*$/;
  const qStartRe = /^\s*(?:第\s*(\d{1,3})\s*题\s*[:：.．、]?|(\d{1,3})\s*[.．、)）])\s*(.*)$/;
  const hasSectionHead = bodyLines.some((x) => {
    const m = x.match(secHeadRe);
    return Boolean(m && /选择|单选|多选|填空|判断|解答|计算|证明|应用|综合|简答|实验|材料|分析|论述|作文|写作|问答|题/.test(m[2]));
  });
  const sections = [];
  let cur = null;
  let curQ = null;
  for (const line of bodyLines) {
    const hm = line.match(secHeadRe);
    if (hm && /选择|单选|多选|填空|判断|解答|计算|证明|应用|综合|简答|实验|材料|分析|论述|作文|写作|问答|题/.test(hm[2])) {
      const labelRaw = hm[2].trim();
      let core = labelRaw.replace(/[（(][^）)]*[）)]/g, "").trim();
      core = core.replace(/\s*(?:本题)?共\s*\d+.*$/, "").trim();
      core = core.split(/[：:，,。]/)[0].trim() || paperInferType(labelRaw);
      const noteParts = [];
      let pm;
      const pRe = /[（(]([^）)]*)[）)]/g;
      while ((pm = pRe.exec(labelRaw))) {
        const p = pm[1].trim();
        if (p && !/共\s*\d|每题|每空|\d+\s*分/.test(p)) noteParts.push(p);
      }
      const sm2 = labelRaw.match(/每(?:小?题|空|题)\s*(\d+)\s*分/);
      const cm2 = labelRaw.match(/共\s*(\d+)\s*(?:小?题|道)/);
      const tm2 = labelRaw.match(/共\s*(\d+)\s*分/);
      cur = {
        section: `${hm[1]}、${core}`, type: paperInferType(labelRaw),
        score: sm2 ? Number(sm2[1]) : 0,
        _declaredCount: cm2 ? Number(cm2[1]) : 0,
        _declaredTotal: tm2 ? Number(tm2[1]) : 0,
        note: noteParts.join("；").slice(0, 120), questions: [],
      };
      sections.push(cur);
      curQ = null;
      continue;
    }
    if (!cur) {
      if (!hasSectionHead && qStartRe.test(line)) {
        cur = { section: "一、题目", type: "解答题", score: 3, _declaredCount: 0, _declaredTotal: 0, note: "", questions: [] };
        sections.push(cur);
      } else continue;
    }
    const qm = line.match(qStartRe);
    if (qm) {
      const num = Number(qm[1] || qm[2]);
      const rest = (qm[3] || "").trim();
      const parsed = rest ? paperSplitStemOptions(rest) : { stem: "", options: [] };
      curQ = { number: num, question: parsed.stem, options: parsed.options, answer: "", explanation: "" };
      cur.questions.push(curQ);
      continue;
    }
    if (!curQ) continue;
    if (/^[A-F]\s*[.．、)）]\s*/.test(line)) {
      const parsed = paperSplitStemOptions(line);
      if (parsed.options.length) curQ.options.push(...parsed.options);
      else curQ.options.push(line.trim());
    } else if (curQ.options.length && !/^[（(]\s*\d+\s*[）)]/.test(line) && !line.startsWith("【")) {
      curQ.options[curQ.options.length - 1] = `${curQ.options[curQ.options.length - 1]} ${line}`.trim();
    } else {
      curQ.question = `${curQ.question}\n${line}`.trim();
    }
  }
  const useful = sections.filter((x) => x.questions.length);
  if (!useful.length) return null;
  const warnings = [];
  let seq = 0;
  for (const sec of useful) {
    sec.count = sec.questions.length;
    if (!sec.score) {
      sec.score = sec._declaredTotal
        ? Math.max(1, Math.round(sec._declaredTotal / Math.max(1, sec._declaredCount || sec.count)))
        : 3;
    }
    sec.answer_space = ["解答题", "作文", "简答题"].includes(sec.type);
    delete sec._declaredCount; delete sec._declaredTotal;
    for (const q of sec.questions) {
      seq += 1;
      const key = ansMap.get(seq) || ansMap.get(q.number);
      if (key) { q.answer = key.answer || ""; q.explanation = key.explanation || ""; }
      q.type = sec.type; q.score = sec.score; q.id = `orig_${String(seq).padStart(3, "0")}`;
      q.source = "原卷还原"; q.difficulty = 2;
      if (sec.type === "选择题" && !q.options.length) warnings.push(`第 ${q.number} 题未识别到选项，请在原文中补全后重试`);
    }
  }
  const totalScore = useful.reduce((n, x) => n + x.count * x.score, 0);
  if (statedTotal && Math.abs(totalScore - statedTotal) > Math.max(5, statedTotal * 0.15)) warnings.push(`识别出的分值合计 ${totalScore} 分，与卷首标注 ${statedTotal} 分不一致，请校对`);
  let optLen = 0, optN = 0;
  for (const sec of useful) for (const q of sec.questions) for (const o of q.options) { optLen += String(o).length; optN += 1; }
  const layout = paperNormLayout({ seal_line: sealLine, columns: optN && optLen / optN <= 16 ? "double" : "single", answer_space: true, answer_card: raw.includes("答题卡"), include_answers: ansMap.size > 0, score_table: true });
  const template = {
    title_style: "原卷卷首标题", title_example: title, subject, stage, school: "", exam_note: "",
    instructions: instructions.slice(0, 8),
    sections: useful.map((x) => ({ section: x.section, type: x.type, count: x.count, score: x.score, note: x.note, answer_space: x.answer_space })),
    layout, duration, total_score: statedTotal || totalScore,
  };
  return { template, sections: useful, title, warnings: warnings.slice(0, 8) };
}

export function paperReconstructFromText(text, overrides = {}) {
  const parsed = parsePaperText(text);
  if (!parsed) return null;
  const tpl = parsed.template;
  const now = new Date().toISOString().slice(0, 19);
  const meta = {
    title: String(overrides.title || parsed.title || "还原试卷").slice(0, 80),
    subject: String(overrides.subject || tpl.subject || ""),
    stage: String(overrides.stage || tpl.stage || ""),
    duration: tpl.duration || 90, created: now,
    source: "原卷还原（原题重排）", show_source: false,
    seal_line: tpl.layout.seal_line, answer_card: tpl.layout.answer_card,
    include_answers: tpl.layout.include_answers, score_table: tpl.layout.score_table,
    layout: tpl.layout, instructions: tpl.instructions || [], exam_note: "", school: "",
  };
  return { id: `paper_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 6)}`, meta, sections: parsed.sections, warnings: parsed.warnings };
}

export function paperReconstructPrompt(text) {
  return `你是资深试卷排版与命题扫描专家。请把下面这份原卷（可能来自拍照 OCR 或文档提取）还原成结构化试卷，保留原题顺序、题干、选项、分值、大题标题和版式信息；原文没有答案/解析就留空字符串，绝不编造答案。严格输出 JSON 对象（不要代码块标记），格式：
{
  "title": "试卷标题", "subject": "科目", "stage": "小学/初中/高中/其他",
  "duration_minutes": 90, "total_score": 100,
  "school": "学校名或空", "exam_note": "考试说明或空", "instructions": ["考生须知"],
  "layout": {"seal_line": true, "columns": "single/double", "answer_space": true, "answer_card": false, "include_answers": false, "score_table": true},
  "sections": [
    {"section": "一、选择题", "type": "选择题", "note": "多选/选做等要求", "score_each": 3,
     "questions": [{"question": "题干", "options": ["A. ...", "B. ..."], "answer": "A", "explanation": ""}]}
  ]
}
注意：选择题必须有 options；填空题/解答题 options 为 []；同一题内不要重复编号。

原卷文本：
${String(text || "").slice(0, 12000)}`;
}

export function paperParseReconstructed(raw, fallbackText = "") {
  let t = String(raw || "").trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/gs, "");
  const match = t.match(/\{[\s\S]*\}/);
  let d = null;
  try { d = JSON.parse(match ? match[0] : t); } catch { d = null; }
  if (!d || !Array.isArray(d.sections)) return paperReconstructFromText(fallbackText);
  const layout = paperNormLayout(d.layout || {});
  const sections = [];
  let seq = 0;
  for (const sec of d.sections) {
    if (!sec || typeof sec !== "object") continue;
    const typ = String(sec.type || paperInferType(sec.section || ""));
    const score = Math.max(1, Math.min(60, Number.parseInt(sec.score_each || sec.score || 3, 10) || 3));
    const qs = [];
    for (const q of (sec.questions || [])) {
      if (!q || typeof q !== "object" || !String(q.question || "").trim()) continue;
      seq += 1;
      const opts = (Array.isArray(q.options) ? q.options : []).map(String).filter((x) => x.trim());
      let ans = String(q.answer || "").trim();
      const am = ans.match(/^([A-F]{1,6})(?![A-Za-z])/);
      if (opts.length && am) ans = am[1];
      qs.push({
        id: `orig_${String(seq).padStart(3, "0")}`, question: String(q.question).trim(),
        options: opts, answer: ans, explanation: String(q.explanation || "").trim(),
        type: typ, difficulty: 2, score, source: "原卷还原",
      });
    }
    if (qs.length) sections.push({
      section: String(sec.section || `第${sections.length + 1}大题`), type: typ, score,
      note: String(sec.note || "").trim().slice(0, 120),
      answer_space: Boolean(sec.answer_space ?? ["解答题", "作文", "简答题"].includes(typ)), questions: qs,
    });
  }
  if (!sections.length) return paperReconstructFromText(fallbackText);
  const duration = Math.max(10, Math.min(600, Number.parseInt(d.duration_minutes || d.duration || 90, 10) || 90));
  const total = sections.reduce((n, s) => n + s.score * s.questions.length, 0);
  const meta = {
    title: String(d.title || "原卷还原").trim().slice(0, 80),
    subject: String(d.subject || "").trim().slice(0, 30),
    stage: String(d.stage || "").trim().slice(0, 20),
    duration, created: new Date().toISOString().slice(0, 19),
    source: "原卷还原（AI 校对）", show_source: false,
    seal_line: layout.seal_line, answer_card: layout.answer_card, include_answers: layout.include_answers,
    score_table: layout.score_table, layout,
    instructions: paperCleanInstructions(d.instructions),
    exam_note: String(d.exam_note || "").trim().slice(0, 120),
    school: String(d.school || "").trim().slice(0, 60),
  };
  return { id: `paper_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 6)}`, meta, sections, warnings: [], total_score: total };
}

export function splitMaterialPassages(rawText, maxChars = 600) {
  const text = String(rawText || "").replace(/\r\n?/g, "\n").trim();
  if (!text) return [];
  const blocks = text.split(/\n\s*\n+/).map((item) => item.trim()).filter(Boolean);
  const passages = [];
  let cursor = 1;
  for (const block of blocks) {
    if (block.length <= maxChars) {
      passages.push({ loc: `第${cursor}段`, text: block });
      cursor += 1;
      continue;
    }
    const sentences = block.split(/(?<=[。！？.!?；;])\s*/);
    let buffer = "";
    for (const sentence of sentences) {
      if (buffer.length + sentence.length > maxChars && buffer) {
        passages.push({ loc: `第${cursor}段`, text: buffer.trim() });
        cursor += 1;
        buffer = "";
      }
      buffer += sentence;
    }
    if (buffer.trim()) {
      passages.push({ loc: `第${cursor}段`, text: buffer.trim() });
      cursor += 1;
    }
  }
  return passages;
}

export async function makeMaterial(name, rawText, sourceUrl = "", exam = "", now = new Date()) {
  const cleanName = String(name || "未命名资料").slice(0, 80);
  const text = String(rawText || "");
  const payload = new TextEncoder().encode(cleanName + "\n" + text);
  const digest = await crypto.subtle.digest("SHA-256", payload);
  const hash = Array.from(new Uint8Array(digest)).slice(0, 6)
    .map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const passages = splitMaterialPassages(text);
  return {
    id: "mat_" + hash,
    name: cleanName,
    source_url: String(sourceUrl || "").slice(0, 500),
    exam: String(exam || "").slice(0, 60),
    text,
    passages,
    char_count: text.length,
    created: now.toISOString().slice(0, 19),
  };
}

export function buildLearningReport(datasets = {}, role = "student", now = new Date()) {
  const stats = datasets.stats || {};
  const mistakes = Array.isArray(datasets.mistakes) ? datasets.mistakes : [];
  const knowledge = datasets.knowledge || {};
  const cards = Array.isArray(datasets.cards) ? datasets.cards : [];
  const checkin = Array.isArray(datasets.checkin) ? datasets.checkin : [];
  const papers = Array.isArray(datasets.papers) ? datasets.papers : [];
  const total = Number(stats.total || 0);
  const correct = Number(stats.correct || 0);
  const accuracy = total ? Math.round((correct / total) * 1000) / 10 : 0;
  const pending = mistakes.filter((item) => item?.status !== "已消灭");
  const today = now.toISOString().slice(0, 10);
  const due = cards.filter((card) => String(card?.due || today) <= today);
  const weak = Object.entries(knowledge)
    .filter(([, value]) => value && typeof value === "object" &&
      Object.prototype.hasOwnProperty.call(value, "prob") && Number(value.prob) < 0.6)
    .sort((a, b) => Number(a[1].prob) - Number(b[1].prob))
    .slice(0, 5);
  const bySubject = stats.by_subject || {};
  const subjectRows = Object.entries(bySubject).sort((a, b) =>
    Number(b[1]?.correct || 0) / Math.max(1, Number(b[1]?.total || 1)) -
    Number(a[1]?.correct || 0) / Math.max(1, Number(a[1]?.total || 1)));
  const uniqueCheckins = new Set(checkin.map((item) =>
    typeof item === "string" ? item : String(item?.date || "" )).filter(Boolean));
  const report = {
    role,
    generated: now.toISOString().slice(0, 19),
    total_answered: total,
    correct,
    accuracy,
    open_mistakes: pending.length,
    due_reviews: due.length,
    total_cards: cards.length,
    checkin_days: uniqueCheckins.size,
    papers_saved: papers.length,
    weak_points: weak.map(([name, value]) => ({ name, mastery: Math.round(Number(value.prob || 0) * 100) })),
    subjects: subjectRows.slice(0, 10).map(([name, value]) => ({
      name,
      total: Number(value?.total || 0),
      accuracy: Math.round((Number(value?.correct || 0) / Math.max(1, Number(value?.total || 1))) * 1000) / 10,
    })),
  };
  const masteryMap = Object.entries(knowledge)
    .filter(([, value]) => value && typeof value === "object")
    .map(([name, value]) => {
      const prob = Math.max(0, Math.min(1, Number(value.prob || 0)));
      const level = prob >= 0.8 ? "掌握" : prob >= 0.6 ? "巩固" : prob > 0 ? "初识" : "未开始";
      return { name, mastery: Math.round(prob * 100), level, last: value.last || "" };
    })
    .sort((a, b) => a.mastery - b.mastery || a.name.localeCompare(b.name));
  report.mastery_map = masteryMap;
  report.mastery_summary = Object.fromEntries(["掌握", "巩固", "初识", "未开始"].map((lv) =>
    [lv, masteryMap.filter((item) => item.level === lv).length]));
  const nextSteps = [];
  if (due.length > 0) {
    nextSteps.push({ icon: "🔁", action: "review", cta: "去复习", title: `先清掉 ${due.length} 张到期复习卡`,
      detail: "间隔重复（FSRS）告诉我们：到期复习的收益最高，先复习再刷新题。" });
  }
  if (pending.length > 0) {
    nextSteps.push({ icon: "🧯", action: "mistakes", cta: "去错题本", title: `消灭 ${pending.length} 道待复习错题`,
      detail: "错题重做 + 写明错因（概念/审题/计算）是最直接的提分动作。" });
  }
  if (weak.length) {
    const [wname, wval] = weak[0];
    nextSteps.push({ icon: "🎯", action: "practice_weak", cta: "开始强化", title: `强化最薄弱的知识点：${wname}`,
      detail: `当前掌握度约 ${Math.round(Number(wval.prob || 0) * 100)}%，建议先看解析再做 5–10 道基础题（掌握学习）。` });
  }
  if (!nextSteps.length) {
    nextSteps.push({ icon: "🔀", action: "practice_interleave", cta: "来一组交错练习", title: "来一组交错练习，检验真实掌握度",
      detail: "把不同章节的题混在一起练，虽然做的时候更难，但长期测试表现显著更好（Rohrer & Taylor, 2007）。" });
  }
  report.next_steps = nextSteps.slice(0, 3);
  if (role === "parent") {
    const tips = [];
    if (!total) tips.push("孩子还没有开始刷题，先一起完成一次入门测评，摸清水平。");
    else if (accuracy < 60) tips.push(`近期正确率 ${accuracy}%，偏低。建议先补薄弱知识点，而不是盲目加量。`);
    else if (accuracy < 80) tips.push(`正确率 ${accuracy}%，中等。错题本里有 ${pending.length} 道待消灭错题，每周清一次。`);
    else tips.push(`正确率 ${accuracy}%，状态不错，可以适当上强度做真题模拟。`);
    if (due.length) tips.push(`今天有 ${due.length} 张复习卡到期，提醒孩子先复习再学新内容。`);
    if (weak.length) tips.push(`薄弱点：${weak.slice(0, 3).map(([name]) => name).join("、")}。这些点不补，后面的内容会越学越吃力。`);
    tips.push("建议固定每天的学习时间，比周末突击效果好得多。");
    report.parent_brief = tips;
  } else {
    const tips = [];
    if (weak.length) tips.push("优先补这些薄弱点：" + weak.slice(0, 3).map(([name]) => name).join("、"));
    if (pending.length > 5) tips.push(`错题本积压 ${pending.length} 道，先消灭错题再刷新题，否则旧的还会错。`);
    if (due.length) tips.push(`有 ${due.length} 张到期复习卡，按记忆曲线复习比预习新课划算。`);
    if (accuracy >= 80 && total >= 50) tips.push("正确率稳定，可以开始限时训练，把会做的题做快。");
    report.student_tips = tips.length ? tips : ["数据还少，先坚持刷题三天，报告会自动给出针对性建议。"];
  }
  return report;
}

export const OFFICIAL_SOURCES = [
  { name: "研招网", exam: "考研", url: "https://yz.chsi.com.cn/", verified: true, checked: "2026-11-21", provides: "考研报名/考纲/调剂" },
  { name: "中国教育考试网", exam: "四六级", url: "https://cet.neea.edu.cn/", verified: true, checked: "2026-11-21", provides: "四六级报名/成绩" },
  { name: "中国教育考试网(总站)", exam: "综合", url: "https://www.neea.edu.cn/", verified: true, checked: "2026-11-21", provides: "各类教育考试公告" },
  { name: "中小学教师资格考试", exam: "教资", url: "https://ntce.neea.edu.cn/", verified: true, checked: "2026-11-21", provides: "教资报名/考纲" },
  { name: "中国人事考试网", exam: "职业资格", url: "http://www.cpta.com.cn/", verified: true, checked: "2026-11-21", provides: "职业资格报名/考纲" },
  { name: "国家公务员局", exam: "考公", url: "http://www.scs.gov.cn/", verified: true, checked: "2026-11-21", provides: "国考公告/大纲" },
  { name: "阳光高考信息平台", exam: "高考", url: "https://gaokao.chsi.com.cn/", verified: false, checked: "2026-11-21", provides: "高考招生信息" },
  { name: "各省人事考试网", exam: "考公考编", url: "http://www.mohrss.gov.cn/", verified: true, checked: "2026-11-21", provides: "省考/事业单位公告" },
];
export const RESOURCE_SEARCH = [
  { name: "GitHub 题库/资料", kind: "code", base: "https://github.com/search?q=", tpl: "{kw} 题库", desc: "搜开源题库与学习资料", verified: true },
  { name: "网盘资源聚合", kind: "pan", base: "", tpl: "{kw}", desc: "聚合检索网盘分享（跳转第三方）", verified: null },
  { name: "Bing 学习资料", kind: "web", base: "https://www.bing.com/search?q=", tpl: "{kw} 考纲 PDF", desc: "全网搜考纲/真题 PDF", verified: true },
];

export function recommendedOfficialSources(profile = {}) {
  const goal = String(profile.goal || "").toLowerCase();
  const stageMap = {
    kaoyan: ["考研"], kaogong: ["考公", "考公考编"],
    high: ["高考"], middle: ["中考"], cert: ["职业资格", "教资", "四六级"],
  };
  const targets = new Set(stageMap[profile.stage] || []);
  for (const exam of ["考研", "考公", "四六级", "高考", "中考", "教资", "职业资格"]) {
    if (goal.includes(exam.toLowerCase())) targets.add(exam);
  }
  let rec = OFFICIAL_SOURCES.filter((item) => targets.has(item.exam));
  if (!rec.length) rec = OFFICIAL_SOURCES.filter((item) => item.exam === "综合");
  return rec;
}

export function makeSource(body = {}) {
  const name = String(body.name || "").trim();
  const url = String(body.url || "").trim();
  if (!name || !url) return { error: "名称和网址必填" };
  if (!/^https?:\/\//i.test(url)) return { error: "网址需以 http:// 或 https:// 开头" };
  return {
    item: {
      id: "c_" + crypto.randomUUID(),
      name: name.slice(0, 60),
      url: url.slice(0, 500),
      category: String(body.category || "自定义").slice(0, 20),
      exam: String(body.exam || "").slice(0, 40),
      desc: String(body.desc || "").slice(0, 200),
      custom: true,
    },
  };
}

export function mutatePanFavorites(items = [], body = {}, now = new Date().toISOString().slice(0, 19)) {
  const action = body.action || "add";
  if (action === "delete") return { items: items.filter((item) => item.id !== body.id), ok: true };
  if (action !== "add") return { error: "未知操作" };
  const title = String(body.title || "").trim();
  const url = String(body.url || "").trim();
  if (!title || !url) return { error: "标题和链接必填" };
  const item = {
    id: "p_" + crypto.randomUUID(),
    title: title.slice(0, 120),
    url: url.slice(0, 600),
    desc: String(body.desc || "").slice(0, 200),
    created: now,
  };
  return { items: [...items, item], item, ok: true };
}


// ================= v4.4：模考学情记录 + 批改本地规则（与 Python 服务端同构） =================
function asNumberRound1(value) {
  const n = Number(value || 0);
  return Number.isFinite(n) ? Math.round(n * 10) / 10 : 0;
}

function examBucket(rows, keyFn) {
  const buckets = new Map();
  for (const row of rows) {
    if (row.has_answer === false) continue;
    const key = keyFn(row);
    if (!key) continue;
    if (!buckets.has(key)) buckets.set(key, { name: key, total: 0, correct: 0 });
    const bucket = buckets.get(key);
    bucket.total += 1;
    if (row.correct === true) bucket.correct += 1;
  }
  return [...buckets.values()].map((item) => ({
    ...item, accuracy: item.total ? asNumberRound1(item.correct / item.total * 100) : 0,
  }));
}

export function buildExamLog(details = [], meta = {}, previous = null, now = new Date()) {
  const list = (Array.isArray(details) ? details : []).filter((item) => item && typeof item === "object");
  const m = meta && typeof meta === "object" ? meta : {};
  const iso = now.toISOString().slice(0, 19);
  const total = list.length;
  const answered = list.filter((d) => d.answered).length;
  const scored = list.filter((d) => d.has_answer !== false);
  const totalScored = scored.length;
  const correct = scored.filter((d) => d.correct === true).length;
  const wrong = totalScored - correct;
  const blank = total - answered;
  const score = totalScored ? asNumberRound1(correct / totalScored * 100) : 0;

  const diffOrder = { "基础": 1, "提高": 2, "冲刺": 3, "未分级": 4 };
  const difficultyLabel = (value) => ({ 1: "基础", 2: "提高", 3: "冲刺" }[Number(value)] || "未分级");
  const byDifficulty = examBucket(scored, (d) => difficultyLabel(d.difficulty))
    .sort((a, b) => (diffOrder[a.name] || 9) - (diffOrder[b.name] || 9));
  const sortGroup = (items) => items.sort((a, b) => a.accuracy - b.accuracy || b.total - a.total || a.name.localeCompare(b.name));
  const byKnowledge = sortGroup(examBucket(scored, (d) => String(d.knowledge || "").trim()));
  const bySubject = sortGroup(examBucket(scored, (d) => String(d.subject || "").trim()));
  const byChapter = sortGroup(examBucket(scored, (d) => String(d.chapter || "").trim()));
  const byType = sortGroup(examBucket(scored, (d) => String(d.type || "").trim()));
  const weakPoints = byKnowledge.filter((x) => x.accuracy < 80).slice(0, 5)
    .map((x) => ({ name: x.name, accuracy: x.accuracy, total: x.total, correct: x.correct }));

  const elapsed = Math.max(0, Math.min(86400, Number.parseInt(String(m.elapsed_sec ?? 0), 10) || 0));
  const durationMin = Math.max(0, Math.min(1440, Number.parseInt(String(m.duration_min ?? 0), 10) || 0));
  const marked = Math.max(0, Number.parseInt(String(m.marked ?? m.marked_count ?? 0), 10) || 0);
  let comparison = {};
  if (previous && typeof previous === "object" && previous.score !== undefined && previous.score !== null) {
    const prevScore = Number(previous.score) || 0;
    const prevAccuracy = Number(previous.accuracy ?? prevScore) || 0;
    const prevElapsed = Number(previous.elapsed_sec) || 0;
    comparison = {
      prev_id: previous.id || "",
      prev_score: prevScore,
      prev_accuracy: prevAccuracy,
      prev_elapsed_sec: prevElapsed,
      score_delta: asNumberRound1(score - prevScore),
      accuracy_delta: asNumberRound1(score - prevAccuracy),
      duration_delta: Math.round(elapsed - prevElapsed),
      prev_created: previous.created || "",
    };
  }
  const compactDetails = list.slice(0, 150).map((d) => ({
    id: String(d.id || ""),
    answered: Boolean(d.answered),
    correct: d.correct === true ? true : (d.correct === false ? false : null),
    has_answer: d.has_answer !== false,
    user_answer: String(d.user_answer || "").slice(0, 200),
    question: String(d.question || "").slice(0, 240),
    options: (Array.isArray(d.options) ? d.options : []).slice(0, 6).map((x) => String(x).slice(0, 120)),
    answer: String(d.answer || "").slice(0, 80),
    explanation: String(d.explanation || "").slice(0, 240),
    subject: String(d.subject || "").slice(0, 60),
    knowledge: String(d.knowledge || "").slice(0, 80),
    chapter: String(d.chapter || "").slice(0, 80),
    difficulty: Number.parseInt(String(d.difficulty || 0), 10) || 0,
    type: String(d.type || "").slice(0, 40),
    stage: String(d.stage || "").slice(0, 40),
  }));
  return {
    id: `exam_${iso.replace(/[-:T]/g, "").slice(0, 15)}_${Date.now() % 100000}`,
    created: iso,
    title: String(m.title || "模拟考试").trim().slice(0, 80) || "模拟考试",
    subject: String(m.subject || "综合").trim().slice(0, 60) || "综合",
    stage: String(m.stage || "").trim().slice(0, 40),
    grade: String(m.grade || "").trim().slice(0, 20),
    difficulty: Number.parseInt(String(m.difficulty || 0), 10) || 0,
    duration_min: durationMin, elapsed_sec: elapsed, marked,
    total, total_scored: totalScored, answered, correct, wrong, blank,
    score, accuracy: score,
    by_difficulty: byDifficulty, by_knowledge: byKnowledge.slice(0, 20),
    by_subject: bySubject.slice(0, 12), by_chapter: byChapter.slice(0, 12),
    by_type: byType.slice(0, 12), weak_points: weakPoints,
    details: compactDetails, comparison,
  };
}

export function examLogBrief(log) {
  if (!log || typeof log !== "object") return null;
  const keep = ["id", "created", "title", "subject", "stage", "grade", "difficulty",
    "duration_min", "elapsed_sec", "marked", "total", "total_scored", "answered",
    "correct", "wrong", "blank", "score", "accuracy", "weak_points", "comparison"];
  const out = {};
  for (const key of keep) if (Object.prototype.hasOwnProperty.call(log, key)) out[key] = log[key];
  return out;
}

function normGradeText(value) {
  return String(value || "").normalize("NFKC").trim().toLowerCase()
    .replace(/[\s，。,.；;：:！!？?、（）()【】\[\]"'“”‘’]/g, "");
}

function parseGradeNumber(value) {
  let text = String(value || "").normalize("NFKC").trim().toLowerCase();
  text = text.replace(/\s+/g, "").replace(/％/g, "%").replace(/[。;；,，]+$/g, "");
  if (!text) return null;
  if (/^-?\d+(?:\.\d+)?\/-?\d+(?:\.\d+)?$/.test(text)) {
    const [a, b] = text.split("/");
    const denominator = Number(b);
    return denominator === 0 ? null : Number(a) / denominator;
  }
  if (text.endsWith("%") && /^[-+]?\d+(?:\.\d+)?%$/.test(text)) return Number(text.slice(0, -1)) / 100;
  if (/^[-+]?\d+(?:\.\d+)?$/.test(text)) return Number(text);
  return null;
}

function ruleSingleGrade(item, strictness = "标准") {
  const student = String(item.student_answer || "").trim();
  const correct = String(item.correct_answer || "").trim();
  const knowledge = String(item.knowledge || "");
  if (!correct) {
    return { correct: null, partial: 0, comment: "缺少标准答案，无法自动判定，请补充标准答案或人工复核",
      suggestion: "补充参考答案后再批改", error_type: "其他", confidence: 0, knowledge };
  }
  if (!student) {
    return { correct: false, partial: 0, comment: "未作答", suggestion: "先读题，尝试写出已知条件和第一步",
      error_type: "未作答", confidence: 1, knowledge };
  }
  const sNorm = normGradeText(student);
  const cNorm = normGradeText(correct);
  const sLetters = sNorm.replace(/[^a-f]/g, "");
  const cLetters = cNorm.replace(/[^a-f]/g, "");
  const isChoice = /^[a-f]+$/.test(sLetters) && /^[a-f]+$/.test(cLetters) && sNorm.length <= 12 && cNorm.length <= 12;
  if (isChoice) {
    const ok = [...new Set(sLetters)].sort().join("") === [...new Set(cLetters)].sort().join("");
    return { correct: ok, partial: ok ? 100 : 0,
      comment: ok ? "选项正确" : "选项与标准答案不一致",
      suggestion: ok ? "" : "逐项排除干扰项，再核对题干关键词",
      error_type: ok ? "其他" : "概念混淆", confidence: ok ? 0.92 : 0.82, knowledge };
  }
  const sNum = parseGradeNumber(student);
  const cNum = parseGradeNumber(correct);
  if (sNum !== null && cNum !== null) {
    const tol = strictness === "严格" ? 0 : (strictness === "宽松" ? 0.05 : 0.01);
    const ok = Math.abs(sNum - cNum) <= tol * Math.max(1, Math.abs(cNum));
    return { correct: ok, partial: ok ? 100 : 0,
      comment: ok ? "数值正确" : "数值与标准答案不一致",
      suggestion: ok ? "" : "检查计算步骤和单位，重新代入验算",
      error_type: ok ? "其他" : "计算失误", confidence: ok ? 0.9 : 0.82, knowledge };
  }
  if (sNorm === cNorm) {
    return { correct: true, partial: 100, comment: "与标准答案一致", suggestion: "",
      error_type: "其他", confidence: 0.92, knowledge };
  }
  if (strictness !== "严格" && cNorm.length >= 2 && (sNorm.includes(cNorm) || (strictness === "宽松" && sNorm.length >= 2 && cNorm.includes(sNorm)))) {
    return { correct: true, partial: 100, comment: "要点与标准答案一致", suggestion: "",
      error_type: "其他", confidence: 0.78, knowledge };
  }
  return { correct: false, partial: 0, comment: "与标准答案不一致，请对照参考答案检查",
    suggestion: "把标准答案拆成要点，逐点核对自己漏掉或写错的部分",
    error_type: "知识漏洞", confidence: 0.72, knowledge };
}

export function gradePayload(results, totalScore, summary = "") {
  const maxScore = asNumberRound1(totalScore);
  const got = asNumberRound1(results.reduce((sum, item) => sum + Number(item.score || 0), 0));
  const correctCount = results.filter((x) => x.correct === true).length;
  const partialCount = results.filter((x) => x.correct === false && Number(x.partial || 0) > 0).length;
  const blankCount = results.filter((x) => !String(x.student_answer || "").trim()).length;
  const wrongCount = results.length - correctCount;
  const errors = new Map();
  const weak = new Map();
  for (const item of results) {
    if (item.correct === true || item.correct === null) continue;
    const et = item.error_type || "其他";
    errors.set(et, (errors.get(et) || 0) + 1);
    const kn = String(item.knowledge || "").trim();
    if (kn) weak.set(kn, (weak.get(kn) || 0) + 1);
  }
  const byError = [...errors.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name, count]) => ({ name, count }));
  const weakKnowledge = [...weak.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 6).map(([name, count]) => ({ name, count }));
  return {
    results, summary,
    stats: {
      total: results.length, max_score: maxScore, score: got,
      accuracy: maxScore ? asNumberRound1(got / maxScore * 100) : 0,
      correct_count: correctCount, partial_count: partialCount,
      wrong_count: wrongCount, blank_count: blankCount,
      by_error_type: byError, weak_knowledge: weakKnowledge,
    },
  };
}

export function allocateScoreCaps(totalScore = 100, n = 0) {
  if (!n || n <= 0) return [];
  const tenths = Math.max(0, Math.round((Number(totalScore) || 0) * 10));
  const base = Math.floor(tenths / n);
  const rem = tenths % n;
  return Array.from({ length: n }, (_, i) => (base + (i < rem ? 1 : 0)) / 10);
}

export function ruleGradePayload(clean = [], totalScore = 100, strictness = "标准") {
  const caps = allocateScoreCaps(totalScore, clean.length);
  const results = clean.map((item, idx) => {
    const perMax = caps[idx] ?? 0;
    const g = ruleSingleGrade(item, strictness);
    const partial = Math.max(0, Math.min(100, Number(g.partial) || 0));
    return {
      no: item.no, question: item.question || "", student_answer: item.student_answer || "",
      correct_answer: item.correct_answer || "",
      correct: g.correct === true ? true : (g.correct === false ? false : null),
      partial, score: Math.min(perMax, asNumberRound1(perMax * partial / 100)), max_score: perMax,
      comment: g.comment || "", suggestion: g.suggestion || "",
      knowledge: g.knowledge || item.knowledge || "", error_type: g.error_type || "其他",
      confidence: Number(g.confidence ?? 0.7),
    };
  });
  return gradePayload(results, totalScore, "本地规则逐题比对：选择题按字母、填空题/计算题按标准化结果与数值容差判定；主观题请人工复核。");
}

export function mergeAiGradeResults(clean = [], aiResults = [], summary = "", totalScore = 100, strictness = "标准") {
  const caps = allocateScoreCaps(totalScore, clean.length);
  const byNo = new Map();
  (Array.isArray(aiResults) ? aiResults : []).forEach((item, idx) => {
    if (!item || typeof item !== "object") return;
    const no = item.no === undefined || item.no === null ? idx + 1 : (Number.parseInt(String(item.no), 10) || idx + 1);
    byNo.set(no, item);
  });
  const allowed = new Set(["知识漏洞", "概念混淆", "审题偏差", "计算失误", "方法不当", "表达不规范", "粗心漏答", "未作答", "其他"]);
  const results = clean.map((item, idx) => {
    const perMax = caps[idx] ?? 0;
    const rule = ruleSingleGrade(item, strictness);
    const ai = byNo.get(item.no) || (idx < aiResults.length && aiResults[idx] && typeof aiResults[idx] === "object" ? aiResults[idx] : {});
    let partial, correctVal, confidence, errorType, comment, suggestion, knowledge;
    if (!ai || Object.keys(ai).length === 0) {
      partial = rule.correct === true ? 100 : 0;
      correctVal = rule.correct === true;
      confidence = Number(rule.confidence ?? 0.7);
      errorType = correctVal ? "其他" : (rule.error_type || "其他");
      comment = rule.comment || "";
      suggestion = rule.suggestion || "";
      knowledge = item.knowledge || "";
    } else {
      let partialRaw = ai.partial;
      if (partialRaw === undefined || partialRaw === null) partial = ai.correct === true ? 100 : 0;
      else if (typeof partialRaw === "string" && partialRaw.endsWith("%")) partial = Number(partialRaw.slice(0, -1));
      else partial = Number(partialRaw);
      if (!Number.isFinite(partial)) partial = ai.correct === true ? 100 : 0;
      partial = Math.max(0, Math.min(100, partial));
      if (partial <= 0 && ai.correct === true) partial = 100;
      correctVal = ai.correct;
      if (correctVal === undefined || correctVal === null) correctVal = partial >= 99.5;
      else if (typeof correctVal === "string") correctVal = ["true", "yes", "1", "对", "正确"].includes(correctVal.trim().toLowerCase());
      else correctVal = Boolean(correctVal);
      if (partial >= 99.5) correctVal = true;
      else if (partial <= 0 && ai.correct === false) correctVal = false;
      else if (partial > 0 && partial < 99.5) correctVal = false;
      confidence = Number(ai.confidence ?? 0.8);
      if (!Number.isFinite(confidence)) confidence = 0.8;
      confidence = Math.max(0, Math.min(1, confidence));
      errorType = String(ai.error_type || "").trim();
      if (!allowed.has(errorType)) errorType = correctVal ? "其他" : (rule.error_type || "其他");
      comment = String(ai.comment || rule.comment || "").trim().slice(0, 240);
      suggestion = String(ai.suggestion || rule.suggestion || "").trim().slice(0, 240);
      knowledge = String(ai.knowledge || item.knowledge || "").trim().slice(0, 80);
    }
    return {
      no: item.no, question: item.question || "", student_answer: item.student_answer || "",
      correct_answer: item.correct_answer || "", correct: Boolean(correctVal),
      partial: Math.round(partial * 10) / 10, score: Math.min(perMax, asNumberRound1(perMax * partial / 100)),
      max_score: perMax,
      comment, suggestion, knowledge,
      error_type: errorType, confidence: Math.round(confidence * 100) / 100,
    };
  });
  return gradePayload(results, totalScore, summary || "已完成逐题批改，请结合每题点评查看薄弱点。");
}

export function marketPayload(installed = []) {
  const installedIds = new Set((Array.isArray(installed) ? installed : [])
    .filter((item) => item && typeof item === "object").map((item) => item.id));
  const plugins = [
    { id: "free-llm-kilo", name: "免费大模型（Kilo 网关）", desc: "无需 Key、无需登录，29+ 免费模型，主力通道，适合家长/老师直接用。", steps: ["设置→模型→选择 Kilo 匿名网关", "点击测试连接", "返回 AI 助手即可对话"], category: "model" },
    { id: "free-llm-pollinations", name: "免费大模型（Pollinations）", desc: "无需 Key 备用池，每 IP 约 45 秒 1 次，作为 Kilo 兜底。", steps: ["设置→模型→选择 Pollinations 备用池", "测试连接", "启用"], category: "model" },
    { id: "custom-llm", name: "自定义大模型 API", desc: "接入 DeepSeek / 豆包 / 通义千问等任意 OpenAI 兼容接口，用自己的积分/Key。", steps: ["获取模型平台 API Key 与 Base URL", "设置→模型→填写 Base URL/Key/Model", "保存并测试"], category: "model" },
    { id: "pan-search", name: "网盘资源搜索", desc: "聚合 PanSeek/PanHub/PanSou/盘小子等，搜索网盘上的题库、课本、卷子资源。", steps: ["资料中枢→网盘搜索→输入关键词", "点开链接转存/下载", "导入题库做题"], category: "resource" },
    { id: "ocr-import", name: "试卷/文档 OCR 导入", desc: "拍照/上传试卷图片，识别文字后送入出题或刷题流程。", steps: ["首页→学→上传图片/粘贴文本", "AI 校对并导入题库", "生成试卷或刷题"], category: "tool" },
    { id: "k12-taxonomy", name: "K12 知识图谱（cn-math-taxonomy）", desc: "内置 13 学科 4422 知识点 + 17856 题，按课标逐条核对，非商业免费。", steps: ["搜题页面选择学段/科目", "点知识点看先修链与相关题", "加入刷题或组卷"], category: "data" },
  ];
  const result = plugins.map((item) => ({ ...item, installed: installedIds.has(item.id) }));
  return { plugins: result, total: result.length };
}
