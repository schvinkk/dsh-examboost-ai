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
      : typeof rawMinutes === "string" && /^[+-]?\\d+$/.test(rawMinutes.trim())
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
      : typeof rawDaily === "string" && /^[+-]?\\d+$/.test(rawDaily.trim())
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
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(examDate) || Number.isNaN(target.getTime()) ||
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
