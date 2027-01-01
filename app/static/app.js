/* kk-Ai ExamBoost — 前端逻辑（原生 JS，无构建） */
"use strict";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? "" : s)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/* ---------------- API ---------------- */
// 网站嵌入时，前端与后端可不在同一域/同一子路径。
// 优先级：script 标签 data-api-base > /api/config 返回的 api_base > 当前页面 origin
let API_BASE = "";
const _script = document.querySelector('script[src*="app.js"]');
const HAS_EXPLICIT_API_BASE = Boolean(_script && _script.dataset.apiBase);
if (HAS_EXPLICIT_API_BASE) {
  API_BASE = _script.dataset.apiBase.replace(/\/$/,"");
} else {
  try { API_BASE = (new URL(location.href)).origin; } catch(e) { API_BASE = ""; }
}
async function _fetchConfig() {
  // In the unified Cloudflare + Supabase deployment, never probe the legacy API.
  if (window.EXAMBOOST_SUPABASE_DATA_ENABLED === true) return;
  try {
    const r = await fetch((API_BASE || "") + "/api/config", {cache:"no-store"});
    if (r.ok) {
      const d = await r.json();
      // Embedded mode must retain its same-origin Worker proxy instead of
      // allowing a legacy api_base response to bypass the gateway.
      if (!HAS_EXPLICIT_API_BASE && d && d.api_base) API_BASE = d.api_base.replace(/\/$/,"");
    }
  } catch(e) { /* 忽略，保留默认 */ }
}
_fetchConfig();
/* 独立/离线模式的设备标识；嵌入主站且启用 Supabase 后，账号身份以主站登录 Key 为准。 */
function ebDevice() {
  try {
    let d = localStorage.getItem("eb_device");
    if (!d) {
      d = "dev_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 12);
      localStorage.setItem("eb_device", d);
    }
    return d;
  } catch (e) { return "dev_anon"; }
}
const EB_DEVICE = ebDevice();
/* 原生态嵌入：父页带 ?embed=1 时隐藏自带顶栏，看起来就是主站的一部分 */
if (/[?&]embed=1/.test(location.search)) {
  try {
    document.body.classList.add("embed-mode");
    /* 把底部导航挪到主内容前面，CSS 在 embed-mode 里把它改成顶部横向胶囊条，
       避免和主站自己的底部 tabbar 打架 */
    var _bn = document.querySelector(".botnav"), _mn = document.querySelector("main");
    if (_bn && _mn && _mn.parentNode) _mn.parentNode.insertBefore(_bn, _mn);
  } catch (e) {}
}
// Main-site account authentication is separate from any paid/balance relay.
// The account key is held in memory for the iframe session; no relay key is stored
// or forwarded by this migration branch.
let SITE_ACCOUNT_KEY = "";
const RELAY_KEY = "";
const ACCOUNT_KEY_ALLOWED_ORIGINS = ["https://xiaokai-useful-box.us.ci", "https://schvinkk.github.io"];
window.addEventListener("message", (event) => {
  if (!ACCOUNT_KEY_ALLOWED_ORIGINS.includes(String(event.origin || ""))) return;
  const message = event.data || {};
  if (message.type === "xkb-account-key") {
    SITE_ACCOUNT_KEY = typeof message.key === "string" ? message.key : "";
  }
});
async function downloadBackup() {
  const btn = $("btnBackup");
  if (btn) { btn.disabled = true; btn.textContent = "正在准备备份…"; }
  try {
    let exportUrl = (API_BASE || "") + "/api/export";
    const supabaseEnabled = window.EXAMBOOST_SUPABASE_DATA_ENABLED === true;
    const accountKey = siteAccountKey();
    if (supabaseEnabled && !accountKey) {
      throw new Error("请先登录主站账号，再导出完整账号备份。");
    }
    const headers = supabaseEnabled ? { Authorization: "Bearer " + accountKey } : { "X-EB-Device": EB_DEVICE };
    if (supabaseEnabled) {
      const target = new URL("/examboost-data/data", location.origin);
      target.searchParams.set("route", "/api/export");
      exportUrl = target.toString();
    }
    const response = await fetch(exportUrl, { method: "GET", cache: "no-store", headers });
    if (!response.ok) {
      let message = "备份下载失败（HTTP " + response.status + "）";
      try { const error = await response.json(); if (error.error) message = error.error; } catch (_) {}
      throw new Error(message);
    }
    const blob = await response.blob();
    if (!blob.size) throw new Error("备份文件为空，未下载");
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = "examboost-backup-" + new Date().toISOString().slice(0, 10) + ".json";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    toast("当前服务备份已开始下载，请用完整性校验器核验");
  } catch (error) {
    toast(error && error.message ? error.message : "备份下载失败");
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = window.EXAMBOOST_SUPABASE_DATA_ENABLED === true ? "下载完整账号备份" : "下载当前备份（预检）"; }
  }
}

// The canonical app can reuse the main site's existing account session.
// Keep this feature flag OFF until the full data import and route-parity gates pass.
const SUPABASE_DATA_ROUTES = new Set([
  "/api/health", "/api/config", "/api/status", "/api/export", "/api/offline-bank",
  "/api/facets", "/api/questions", "/api/questions/import", "/api/bank/stats",
  "/api/k12/meta", "/api/k12/topics", "/api/k12/questions", "/api/k12/search",
  "/api/papers", "/api/templates", "/api/paper/assemble", "/api/paper/render",
  "/api/paper/from-template", "/api/paper/recognize-template", "/api/templates/delete",
  "/api/answer", "/api/answer-batch", "/api/exam/logs",
  "/api/mistakes", "/api/mistakes/clear", "/api/mistakes/delete", "/api/mistakes/update",
  "/api/review", "/api/review/submit", "/api/knowledge", "/api/plan", "/api/stats",
  "/api/checkin", "/api/notes", "/api/notes/delete", "/api/profile", "/api/reset",
  "/api/fsrs/status",
  "/api/sources", "/api/sources/delete", "/api/sources/hub", "/api/pan-search",
  "/api/materials", "/api/analyze-file", "/api/report", "/api/market", "/api/open-resources",
  "/api/generate-tool",
  "/api/ai/providers", "/api/ai/config", "/api/ai/test", "/api/ai/chat", "/api/ai/explain",
  "/api/ai/generate", "/api/ai/analyze-material", "/api/ai/grade", "/api/ai/search-solve",
  "/api/ai/knowledge-review", "/api/ai/variant", "/api/ai/generate-paper",
]);
function siteAccountKey() {
  if (SITE_ACCOUNT_KEY) return SITE_ACCOUNT_KEY;
  try {
    const account = JSON.parse(localStorage.getItem("xz_acct") || "null");
    return account && typeof account.key === "string" ? account.key : "";
  } catch (_) { return ""; }
}
function supabaseDataRequest(path, opts, accountKey) {
  const requested = new URL(path, location.origin);
  const target = new URL("/examboost-data/data", location.origin);
  target.searchParams.set("route", requested.pathname);
  requested.searchParams.forEach((value, key) => target.searchParams.set(key, value));
  const headers = Object.assign({}, opts.headers || {});
  delete headers["X-EB-Device"];
  delete headers["X-Relay-Key"];
  headers.Authorization = "Bearer " + accountKey;
  return { url: target.toString(), options: Object.assign({}, opts, { headers }) };
}

async function api(path, opts) {
  opts = opts || {};
  let url = (path.startsWith("http") ? "" : API_BASE) + path;
  let requestOptions = Object.assign({}, opts);
  const supabaseEnabled = window.EXAMBOOST_SUPABASE_DATA_ENABLED === true;
  const accountKey = siteAccountKey();
  const routePath = path.startsWith("http") ? "" : new URL(path, location.origin).pathname;
  const routeMigrated = SUPABASE_DATA_ROUTES.has(routePath) ||
    routePath.startsWith("/api/question/") || routePath.startsWith("/api/k12/topic/") ||
    routePath.startsWith("/api/k12/diagnose/") || routePath.startsWith("/api/paper/") ||
    routePath.startsWith("/api/material/") || routePath.startsWith("/api/notes/");

  // Once the Supabase cutover flag is enabled, fail closed. Never silently send
  // account data back to the legacy Render bridge because of a missing session
  // or an endpoint that has not been migrated.
  if (supabaseEnabled && !path.startsWith("http") && routePath.startsWith("/api/")) {
    if (!accountKey) return { error: "请先登录主站账号，再使用 AI 备考。" };
    if (!routeMigrated) return { error: "此接口尚未迁移到 Supabase，已阻止旧服务器回退。" };
    const request = supabaseDataRequest(path, requestOptions, accountKey);
    url = request.url;
    requestOptions = request.options;
  } else if (!supabaseEnabled) {
    requestOptions.headers = Object.assign({ "X-EB-Device": EB_DEVICE }, requestOptions.headers || {});
  }

  const res = await fetch(url, requestOptions);
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : {}; }
  catch (e) { data = { error: `服务返回异常（HTTP ${res.status}）` }; }
  if (!res.ok && !data.error) data.error = `请求失败（HTTP ${res.status}）`;
  return data;
}
const POST = (body) => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body || {}),
});

/* ---------------- Toast ---------------- */
let toastTimer = null;
function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("on"), 2400);
}

/* ---------------- 弹层 ---------------- */
function openSheet(html) {
  $("sheet").innerHTML = '<div class="grip"></div>' + html;
  $("mask").classList.add("on");
  document.body.style.overflow = "hidden";
}
function closeSheet() {
  $("mask").classList.remove("on");
  document.body.style.overflow = "";
}

/* ---------------- 视图切换 ---------------- */
// 四个一级入口：home / gen(学) / practice(练) / sources(资料) / settings(我的)
// 次级视图（模考/错题/复习/计划/AI助手）通过「练」页内的 subnav 进入
const VIEWS = {
  home: { label: "🏠 首页" },
  gen: { label: "📥 学" },
  practice: { label: "✏️ 刷题" },
  daily: { label: "📅 每日一练" },
  favorites: { label: "⭐ 收藏夹" },
  exam: { label: "📝 模考" },
  mistakes: { label: "📕 错题本" },
  review: { label: "⏰ 复习" },
  plan: { label: "📅 计划" },
  ai: { label: "🤖 AI 助手" },
  sources: { label: "🌐 资料中枢" },
  k12search: { label: "🔍 搜题" },
  k12graph: { label: "📊 知识图谱" },
  paper: { label: "📝 试卷工坊" },
  market: { label: "🧩 插件市场" },
  grade: { label: "✅ 批改" },
  report: { label: "📊 学情报告" },
  settings: { label: "👤 设置" },
};
// 一级入口映射：次级视图归属到哪个底部 tab
const PRIMARY_OF = {
  home: "home", gen: "gen", practice: "practice", daily: "practice", favorites: "practice", exam: "practice",
  mistakes: "practice", review: "practice", plan: "practice", ai: "practice",
  sources: "sources", k12search: "sources", k12graph: "sources", paper: "paper", market: "market",
  grade: "practice", report: "practice", settings: "settings",
};
let currentView = "home";

// 已移除全局 11 项标签栏 —— 那是"菜单很乱"的根源。
// 次级导航只在「练」页面内部出现，不会和底部导航重复打架。
function renderTabs() {
  // 兼容旧调用：现在只更新「练」页内的 subnav 高亮
  document.querySelectorAll("#practiceSubnav button").forEach((b) => {
    b.classList.toggle("on", b.dataset.v === currentView);
  });
}

function go(view) {
  if (!VIEWS[view]) view = "home";
  currentView = view;
  document.querySelectorAll(".view").forEach((v) => v.classList.remove("on"));
  $("v-" + view).classList.add("on");
  // 底部一级导航高亮（次级视图归到所属一级）
  const primary = PRIMARY_OF[view] || "home";
  document.querySelectorAll(".botnav button").forEach((b) => {
    b.classList.toggle("on", b.dataset.v === primary);
  });
  renderTabs();
  const loaders = {
    home: loadHome, practice: loadPracticeInit, daily: loadDaily, favorites: loadFavorites,
    exam: loadExamInit, mistakes: loadMistakes,
    review: loadReview, plan: loadPlan, ai: loadAiInit, gen: loadGen,
    sources: loadHub, k12search: loadK12Search, k12graph: loadK12Graph,
    paper: loadPaper, market: loadMarket, grade: loadGrade, report: loadReport,
    settings: loadSettings,
  };
  (loaders[view] || (() => { }))();
  // 同步地址栏与记忆当前页
  try {
    history.replaceState(null, "", "#" + view);
    localStorage.setItem("eb_view", view);
  } catch (e) { }
  window.scrollTo({ top: 0 });
  scheduleEmbedHeight();
}

/* ============ v2：首启身份引导 ============ */
const GRADE_GROUPS = [
  { stage: "小学", label: "小学", items: [["1", "一年级"], ["2", "二年级"], ["3", "三年级"], ["4", "四年级"], ["5", "五年级"], ["6", "六年级"]] },
  { stage: "初中", label: "初中", items: [["7", "初一"], ["8", "初二"], ["9", "初三"]] },
  { stage: "高中", label: "高中", items: [["10", "高一"], ["11", "高二"], ["12", "高三"], ["13-16", "高中进阶（选修）"]] },
];
const GRADE_LABELS = Object.fromEntries(GRADE_GROUPS.flatMap((g) => g.items));
const STAGE_ID_TO_BANK = { primary: "小学", middle: "初中", high: "高中", kaogong: "考公考编", kaoyan: "考研", cert: "职业资格" };
function gradeLabel(v) { return GRADE_LABELS[String(v || "")] || ""; }
function stageFromGrade(v) {
  const n = parseInt(String(v || "0").split("-")[0], 10) || 0;
  return n >= 1 && n <= 6 ? "小学" : n >= 7 && n <= 9 ? "初中" : n >= 10 ? "高中" : "";
}
let obState = { stage: "", goal: "", grade: "", major: "", has_material: null, target_date: "", step: 1 };
let obProfileData = null;  // 缓存 /api/profile 返回的阶段与选项

async function startOnboard() {
  if (!obProfileData) obProfileData = await api("/api/profile");
  obState = { stage: "", goal: "", grade: "", major: "", has_material: null, target_date: "", step: 1 };
  const prof = obProfileData.profile || {};
  if (prof.onboarded) {
    obState = { stage: prof.stage || "", goal: prof.goal || "", grade: prof.grade || "", major: prof.major || "",
      has_material: prof.has_material, target_date: prof.target_date || "", step: 1 };
  }
  renderObStages();
  showObStep(1);
  $("onboard").style.display = "flex";
  document.body.style.overflow = "hidden";
}
function closeOnboard() { $("onboard").style.display = "none"; document.body.style.overflow = ""; }
function renderObStages() {
  $("obStages").innerHTML = (obProfileData.stages || []).map((s) =>
    `<button class="ob-choice ob-stage ${obState.stage === s.id ? "sel" : ""}" data-stage="${s.id}">
       <span class="ob-ic">${s.icon}</span><b>${s.label}</b><span class="note">${s.desc}</span></button>`).join("");
  $("obStages").querySelectorAll("[data-stage]").forEach((b) => b.onclick = () => {
    obState.stage = b.dataset.stage; renderObStages();
  });
}
function renderObGoals() {
  const goals = (obProfileData.goals || {})[obState.stage] || [];
  $("obGoals").innerHTML = goals.map((g) =>
    `<button class="ob-choice ${obState.goal === g ? "sel" : ""}" data-goal="${esc(g)}">${esc(g)}</button>`).join("");
  $("obGoals").querySelectorAll("[data-goal]").forEach((b) => b.onclick = () => {
    obState.goal = b.dataset.goal; $("obGoalCustom").value = ""; renderObGoals();
  });
}
function renderObGrades() {
  const box = $("obGradeBox"), sel = $("obGrade");
  if (!box || !sel) return;
  const st = obState.stage;
  let groups = [];
  let title = "📚 你现在几年级？（可选）";
  let help = "选好后，刷题和出题会自动按你的年级、教材章节来匹配内容。";
  if (st === "primary") groups = GRADE_GROUPS.filter((g) => g.stage === "小学");
  else if (st === "middle") groups = GRADE_GROUPS.filter((g) => g.stage === "初中");
  else if (st === "high") groups = GRADE_GROUPS.filter((g) => g.stage === "高中");
  else if (st === "parent") {
    title = "👨‍👩‍👧 孩子现在几年级？（可选）";
    help = "选好后，给孩子出题、刷题会直接按对应年级和教材章节匹配，不用再自己找。";
    groups = GRADE_GROUPS;
  } else if (st === "teacher") {
    title = "🧑‍🏫 你教哪个年级？（可选）";
    help = "选好后，出题、组卷和刷题会直接按对应年级和教材章节匹配。";
    groups = GRADE_GROUPS;
  }
  if (!groups.length) {
    box.hidden = true;
    sel.innerHTML = "";
    obState.grade = "";
    return;
  }
  box.hidden = false;
  $("obGradeTitle").textContent = title;
  $("obGradeHelp").textContent = help;
  sel.innerHTML = `<option value="">先不选（之后可在刷题页选择）</option>` + groups.map((g) =>
    `<optgroup label="${g.label}">` + g.items.map(([v, l]) =>
      `<option value="${v}">${l}</option>`).join("") + "</optgroup>").join("");
  const valid = [...sel.options].some((o) => o.value === obState.grade);
  if (!valid) obState.grade = "";
  sel.value = obState.grade || "";
  sel.onchange = () => { obState.grade = sel.value; };
}

function showObStep(n) {
  obState.step = n;
  for (let i = 1; i <= 3; i++) $("obStep" + i).style.display = (i === n ? "block" : "none");
  $("obBack").style.display = n > 1 ? "inline-block" : "none";
  $("obNext").textContent = n === 3 ? "完成，开始用 →" : "下一步";
  if (n === 2) { renderObGoals(); renderObGrades(); $("obGoalCustom").value = obState.goal && !((obProfileData.goals||{})[obState.stage]||[]).includes(obState.goal) ? obState.goal : ""; }
  if (n === 3) {
    $("obMajor").value = obState.major || "";
    $("obDate").value = obState.target_date || "";
  }
}
async function finishOnboard() {
  const custom = $("obGoalCustom").value.trim();
  if (custom) obState.goal = custom;
  obState.major = $("obMajor").value.trim();
  obState.target_date = $("obDate").value.trim();
  if ($("obGrade") && !$("obGradeBox").hidden) obState.grade = $("obGrade").value || "";
  else obState.grade = "";
  const d = await api("/api/profile", POST({ ...obState, onboarded: true }));
  if (d.error) { toast(d.error); return; }
  // 重新拉一次完整 profile（含服务端算好的 greeting）
  obProfileData = await api("/api/profile");
  closeOnboard();
  toast("设置好了，这就按你的情况来");
  go("home");
}
// 在 bind() 之外单独绑定引导按钮（元素始终存在）
function bindOnboard() {
  $("obNext").onclick = async () => {
    if (obState.step === 1) {
      if (!obState.stage) { toast("先选一个你的身份"); return; }
      showObStep(2); return;
    }
    if (obState.step === 2) {
      if (!obState.goal && !$("obGoalCustom").value.trim()) { toast("选一个目标，或自己写一个"); return; }
      showObStep(3); return;
    }
    await finishOnboard();
  };
  $("obBack").onclick = () => showObStep(Math.max(1, obState.step - 1));
  const skipBtn = $("obSkip");
  if (skipBtn) skipBtn.onclick = async () => {
    const d = await api("/api/profile", POST({ skip: true, onboarded: true }));
    obProfileData = await api("/api/profile");
    closeOnboard(); toast("已跳过引导，随时可在「我的」里补充画像"); go("home");
  };
  $("obGoalCustom").oninput = (e) => { if (e.target.value.trim()) obState.goal = ""; };
  document.querySelectorAll(".ob-choice[data-mat]").forEach((b) => b.onclick = () => {
    obState.has_material = b.dataset.mat === "yes";
    document.querySelectorAll(".ob-choice[data-mat]").forEach((x) => x.classList.remove("sel"));
    b.classList.add("sel");
  });
}

/* ============ 首页（按画像个性化） ============ */
function obIcon(stage) {
  const s = (obProfileData?.stages || []).find((x) => x.id === stage);
  return s ? s.icon : "🎯";
}
function obLabel(stage) {
  const s = (obProfileData?.stages || []).find((x) => x.id === stage);
  return s ? s.label : "学习者";
}
/* ---------- 今日学习任务（首页 / 计划共用） ---------- */
function todayKeyStr() {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
}
function daysUntilDate(dateStr) {
  if (!dateStr) return null;
  const target = new Date(dateStr + "T00:00:00");
  if (isNaN(target.getTime())) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.ceil((target.getTime() - today.getTime()) / 86400000);
}
function updateHeroMeta(prof, s) {
  const box = $("heroMeta");
  if (!box) return;
  const pills = [];
  if (prof.goal) pills.push(`<span class="hero-pill sun">🎯 ${esc(prof.goal)}</span>`);
  if (!prof.goal && !prof.target_date) pills.push(`<span class="hero-pill sun">🌱 每天进步一点点</span>`);
  const left = daysUntilDate(prof.target_date || "");
  if (left !== null) pills.push(`<span class="hero-pill ${left <= 30 ? "sun" : ""}">📅 ${left > 0 ? `距考试 ${left} 天` : (left === 0 ? "今天考试" : "考试日已过")}</span>`);
  if (s && (s.streak || 0) > 0) pills.push(`<span class="hero-pill ok">🔥 连续学习 ${s.streak} 天</span>`);
  if (s && (s.total_answered || 0) > 0) pills.push(`<span class="hero-pill">共答 ${s.total_answered} 题</span>`);
  box.innerHTML = pills.join("");
}
async function loadTodayTasks() {
  let s, rev, mk, exams, plan;
  try {
    [s, rev, mk, exams, plan] = await Promise.all([
      api("/api/stats"), api("/api/review"), api("/api/mistakes"), api("/api/exam/logs"), api("/api/plan"),
    ]);
  } catch (_) { return; }
  if (!s || s.error) return;
  const today = todayKeyStr();
  const todayRec = (s.by_day || {})[today] || {};
  const todayAnswered = Number(todayRec.total) || 0;
  const todayCorrect = Number(todayRec.correct) || 0;
  const planHours = Number(plan?.plan?.daily_hours) || 0;
  const targetQuestions = Math.max(5, Math.round(planHours ? planHours * 8 : 15));
  const due = Number(rev?.total_due) || 0;
  const mistakes = (mk && Array.isArray(mk.mistakes)) ? mk.mistakes : [];
  const pending = mistakes.filter((m) => (m.status || "待复习") !== "已消灭").length;
  const clearedToday = mistakes.filter((m) => (m.status === "已消灭") && String(m.cleared_at || "").slice(0, 10) === today).length;
  const logs = (exams && Array.isArray(exams.logs)) ? exams.logs : [];
  const examToday = logs.find((x) => String(x.created || "").slice(0, 10) === today) || null;
  const tasks = [
    { icon: "✏️", cls: "", title: `完成 ${targetQuestions} 道题`, desc: todayAnswered ? `今天已答 ${todayAnswered} 题${todayCorrect ? `，正确率 ${Math.round(todayCorrect / Math.max(1, todayAnswered) * 100)}%` : ""}${todayAnswered >= targetQuestions ? "，已达标" : `，还差 ${targetQuestions - todayAnswered} 题`}` : `今天还没开始刷题，先从 ${targetQuestions} 道小题热身`, done: todayAnswered >= targetQuestions, cta: todayAnswered >= targetQuestions ? "再加练" : "去刷题", view: "practice" },
    { icon: "⏰", cls: "sun", title: due > 0 ? `清掉 ${due} 张到期复习卡` : "今日到期复习已清空", desc: due > 0 ? "按遗忘曲线先复习，记得最牢；预计几分钟就能完成" : "没有到期卡片，也可以提前复习或刷新题", done: due === 0, cta: due > 0 ? "去复习" : "看看复习", view: "review" },
    { icon: "📕", cls: "coral", title: pending > 0 ? "消灭 2 道错题" : "错题本已全部消灭", desc: pending > 0 ? `今天已消灭 ${clearedToday} 道 · 还有 ${pending} 道待复习` : "没有待消灭错题，保持住！", done: pending === 0 || clearedToday >= 2, cta: "去错题本", view: "mistakes" },
    { icon: "🎯", cls: "sky", title: "完成 1 次模考或阶段检测", desc: examToday ? `今天已完成「${examToday.title || "模拟考试"}」，得分 ${examToday.score ?? 0} 分` : "用限时整卷检验掌握情况，交卷后自动生成薄弱点分析", done: !!examToday, cta: examToday ? "再考一套" : "去模考", view: "exam" },
  ];
  const done = tasks.filter((t) => t.done).length;
  const left = daysUntilDate(obProfileData?.profile?.target_date || "");
  const metaPills = [];
  if ((s.streak || 0) > 0) metaPills.push(`<span class="today-pill sun">🔥 连续 ${s.streak} 天</span>`);
  if (left !== null && left >= 0) metaPills.push(`<span class="today-pill">📅 距考试 ${left} 天</span>`);
  metaPills.push(`<span class="today-pill ${done === tasks.length ? "" : "coral"}">${done}/${tasks.length} 已完成</span>`);
  const html = `<div class="card today-card">
    <div class="today-head"><h3>☀️ 今日学习任务</h3><span class="sp" style="flex:1"></span><div class="today-progress">${metaPills.join("")}</div></div>
    <div class="note">任务根据你的真实学习数据自动更新：刷题、复习、错题、模考，每天挑最值得做的 4 件事。</div>
    <div class="today-bar"><i style="width:${Math.round(done / tasks.length * 100)}%"></i></div>
    <div class="task-list">
      ${tasks.map((t) => `<div class="task-row ${t.done ? "done" : ""}">
        <span class="task-ico ${t.cls}">${t.icon}</span>
        <div class="task-main"><b>${t.done ? "✓ " : ""}${esc(t.title)}</b><div class="note">${esc(t.desc)}</div></div>
        <button class="btn xs ${t.done ? "ghost" : "sec"} task-btn" type="button" onclick="go('${t.view}')">${esc(t.cta)}</button>
      </div>`).join("")}
    </div>
    <div class="note mt8">完成情况自动统计，不需要手动打卡；晚上回来看看，4 项全亮就是充实的一天。</div>
  </div>`;
  if ($("homeToday")) $("homeToday").innerHTML = html;
  if ($("planToday")) $("planToday").innerHTML = html;
  window._todayData = { s, rev, mk, exams, plan };
}

async function loadHome() {
  if (!obProfileData) obProfileData = await api("/api/profile");
  const prof = obProfileData.profile || {};
  $("heroAvatar").textContent = obIcon(prof.stage);
  $("heroTitle").textContent = prof.onboarded
    ? `${obLabel(prof.stage)} · ${prof.goal || "备考中"}` : "先认识一下你";
  $("heroGreeting").textContent = obProfileData.greeting || "先告诉我你的情况。";
  renderHomeRecommend(prof);
  const [s, rev] = await Promise.all([api("/api/stats"), api("/api/review")]);
  const st = [
    { n: s.total_answered || 0, l: "已答题", c: "" },
    { n: (s.accuracy || 0) + "%", l: "正确率", c: (s.accuracy || 0) >= 80 ? "ok" : (s.accuracy || 0) >= 60 ? "warn" : "err" },
    { n: s.mistakes_pending || 0, l: "待消灭错题", c: (s.mistakes_pending || 0) > 0 ? "err" : "ok" },
    { n: rev.total_due || 0, l: "今日待复习", c: (rev.total_due || 0) > 0 ? "warn" : "" },
  ];
  $("homeStats").innerHTML = st.map((x) =>
    `<div class="stat"><div class="n ${x.c}">${x.n}</div><div class="l">${x.l}</div></div>`).join("");
  window._homeStats = { s, rev };
  updateHeroMeta(prof, s);
  renderHomeDaily();
  loadHomeAdvice();
  loadTodayTasks();
}
function renderHomeRecommend(prof) {
  const box = $("recommendActions");
  if (!prof.onboarded) {
    box.innerHTML = `<div class="note">还没设置身份和目标。先花 30 秒设置，我才知道给你什么内容。</div>
      <button class="btn mt8" id="recOnboard">🎯 30 秒设置我的情况</button>`;
    $("recOnboard").onclick = startOnboard;
    return;
  }
  const acts = [];
  if (prof.has_material) acts.push({ i:"📥", t:"导入我的资料", d:"传 PDF/Word/图片，AI 按你的资料出题并标出处", v:"gen" });
  else acts.push({ i:"🌐", t:"帮我找资料", d:"官方平台直达 + 全网检索（外链都实测过能不能开）", v:"sources" });
  acts.push({ i:"✏️", t:"先做几题摸底", d:"系统会据此算出薄弱点，推荐才准", v:"practice" });
  box.innerHTML = acts.map((a) => `<div class="kv"><div><b>${a.i} ${a.t}</b><div class="note">${a.d}</div></div>
    <button class="btn xs" data-go="${a.v}">去</button></div>`).join("");
  box.querySelectorAll("[data-go]").forEach((b) => b.onclick = () => go(b.dataset.go));
}
function loadHomeAdvice() {
  const { s, rev } = window._homeStats || {};
  if (!s) return;
  const list = [];
  if (!s.total_answered) {
    list.push({ i: "🚀", t: "先做 5 题摸清底子", d: "系统会据此算出你的薄弱科目，之后的推荐才准", a: ["去刷题", "practice"] });
  } else {
    if ((rev.total_due || 0) > 0) list.push({ i: "⏰", t: `今天有 ${rev.total_due} 题到期复习`, d: "按 FSRS 记忆曲线复习，比刷新题更划算", a: ["去复习", "review"] });
    if ((s.mistakes_pending || 0) > 0) list.push({ i: "📕", t: `${s.mistakes_pending} 道错题待消灭`, d: "同一道题错两次以上，说明方法没掌握", a: ["去错题本", "mistakes"] });
    if (s.weakest && s.weakest.prob < 0.6) list.push({ i: "🎯", t: `最薄弱：${s.weakest.subject}（${Math.round(s.weakest.prob * 100)}%）`, d: "建议用「只刷薄弱」定向补这块", a: ["刷薄弱", "practice"] });
    if (!s.weakest || (s.weakest.prob >= 0.6 && !rev.total_due && !s.mistakes_pending)) {
      list.push({ i: "📈", t: "基础不错，可以上强度", d: "试试限时模考，或用你的资料让 AI 出模拟卷", a: ["去模考", "exam"] });
    }
  }
  $("adviceList").innerHTML = list.map((x) => `
    <div class="kv"><div><b>${esc(x.t)}</b><div class="note">${esc(x.d)}</div></div>
    <button class="btn xs" data-go="${x.a[1]}">${x.a[0]}</button></div>`).join("");
  $("adviceList").querySelectorAll("[data-go]").forEach((b) => (b.onclick = () => go(b.dataset.go)));
}

/* ============ v2：资料导入 + 溯源出题 ============ */
let genFacets = null, genBound = false, genInitStamp = "";
function genStageIsK12() { return ["小学", "初中", "高中"].includes($("genStage").value); }
function renderGenGradeOptions(preserve = true) {
  const stage = $("genStage").value;
  const wrap = $("genGradeWrap"), sel = $("genGrade");
  const show = !stage || ["小学", "初中", "高中"].includes(stage);
  wrap.hidden = !show;
  if (!show) { sel.innerHTML = '<option value="">不按年级</option>'; return; }
  const cur = preserve ? sel.value : "";
  const groups = stage ? GRADE_GROUPS.filter((g) => g.stage === stage) : GRADE_GROUPS;
  let html = `<option value="">${stage ? "全部年级 / 不指定" : "不指定年级（选年级会自动切换学段）"}</option>`;
  groups.forEach((g) => {
    html += `<optgroup label="${g.label}">` + g.items.map(([v, l]) => `<option value="${v}">${l}</option>`).join("") + `</optgroup>`;
  });
  sel.innerHTML = html;
  sel.value = [...sel.options].some((o) => o.value === cur) ? cur : "";
  $("genGradeLabel").textContent = ["parent", "teacher"].includes((obProfileData?.profile || {}).stage) ? "孩子 / 学生年级" : "年级";
}
function updateGenSummary() {
  const box = $("genSummaryText"); if (!box) return;
  const gradeT = $("genGrade").value ? gradeLabel($("genGrade").value) : "";
  const stageT = $("genStage").value;
  const diffT = { "1": "基础", "2": "提高", "3": "冲刺" }[$("genDiff").value] || "提高";
  const bits = [];
  if (gradeT) bits.push(gradeT); else if (stageT) bits.push(stageT);
  const sub = ($("genSubject").value || "").trim(); if (sub) bits.push(sub);
  const scope = ($("genScope").value || "").trim(); if (scope) bits.push(`范围：${scope}`);
  bits.push(diffT, $("genType").value || "单选题");
  box.textContent = `将生成 ${$("genCount").value || 5} 道 · ${bits.join(" · ")}`;
}
async function initGenScope() {
  if (!genFacets) genFacets = await api("/api/facets/v2");
  if (!obProfileData) obProfileData = await api("/api/profile");
  const prof = obProfileData.profile || {};
  const stamp = prof.updated || "";
  if (!genBound) {
    genBound = true;
    $("genStage").onchange = () => { renderGenGradeOptions(false); updateGenSummary(); };
    $("genGrade").onchange = () => {
      const v = $("genGrade").value;
      if (v) { $("genStage").value = stageFromGrade(v); renderGenGradeOptions(true); }
      updateGenSummary();
    };
    ["genSubject", "genScope"].forEach((id) => $(id).addEventListener("input", updateGenSummary));
    ["genType", "genDiff", "genCount"].forEach((id) => $(id).addEventListener("change", updateGenSummary));
  }
  if (genInitStamp !== stamp) {
    genInitStamp = stamp;
    const stages = Object.keys(genFacets.stages || {});
    $("genStage").innerHTML = `<option value="">不指定学段</option>` + stages.map((st) => `<option value="${esc(st)}">${esc(st)}</option>`).join("");
    const allSubs = [...new Set(Object.keys(genFacets.subjects || {}).map((k) => k.split("/").slice(1).join("/")))].sort();
    $("genSubjectList").innerHTML = allSubs.map((su) => `<option value="${esc(su)}"></option>`).join("");
    let st = "";
    if (prof.grade && ["parent", "teacher", "primary", "middle", "high"].includes(prof.stage || "")) st = stageFromGrade(prof.grade);
    else st = STAGE_ID_TO_BANK[prof.stage || ""] || "";
    $("genStage").value = [...$("genStage").options].some((o) => o.value === st) ? st : "";
    renderGenGradeOptions(false);
    if (prof.grade && ["小学", "初中", "高中"].includes(st) && [...$("genGrade").options].some((o) => o.value === prof.grade)) $("genGrade").value = prof.grade;
    const goal = String(prof.goal || "").trim();
    const cleaned = goal.replace(/^(小学|初中|高中|中考|高考)/, "");
    const subjHit = [goal, cleaned].find((g) => g && allSubs.includes(g));
    if (subjHit && !$("genSubject").value) $("genSubject").value = subjHit;
    if (!$("genScope").value && prof.major) $("genScope").value = prof.major;
    updateGenSummary();
  }
}

async function loadGen() {
  const d = await api("/api/materials");
  const mats = d.materials || [];
  $("matList").innerHTML = mats.length
    ? mats.map((m) => `<div class="kv"><div><b>${esc(m.name)}</b>
        <div class="note">${m.char_count} 字 · ${m.exam || "未分类"} · ${esc((m.created||"").slice(0,10))}</div></div>
        <button class="btn xs ghost" data-del="${m.id}">删除</button></div>`).join("")
    : '<div class="empty">还没导入资料。上面粘贴或上传一份试试。</div>';
  $("matList").querySelectorAll("[data-del]").forEach((b) => b.onclick = async () => {
    if (!confirm("删除这份资料？")) return;
    await api("/api/material/" + b.dataset.del, { method: "DELETE" });
    toast("已删除"); loadGen();
  });
  $("genMatId").innerHTML = mats.length
    ? mats.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join("")
    : '<option value="">（先导入资料）</option>';
  $("matTotalTag") && ($("matTotalTag").textContent = `${mats.length} 份`);
  await initGenScope();
}
async function onFileSelected(e) {
  const f = e.target.files[0];
  if (!f) return;
  $("matFileStatus").textContent = `已选：${f.name}（${(f.size/1024).toFixed(0)} KB），正在提取文字…`;
  $("matFileStatus").classList.remove("err");
  if (!$("matName").value) $("matName").value = f.name.replace(/\.[^.]+$/, "");
  try {
    const text = await extractFileText(f);
    $("matText").value = text;
    const d = await api("/api/analyze-file", POST({ filename: f.name, text }));
    $("matPassageCount").textContent = d.ok ? `提取 ${d.char_count} 字 / ${d.passages} 段` : "";
    $("matFileStatus").textContent = d.ok
      ? `✅ 提取完成，请在下方校对后点「导入」（${d.char_count} 字）`
      : (d.error || "提取完成，请校对");
  } catch (err) {
    $("matFileStatus").textContent = "提取失败：" + err.message + "。可直接把文字粘贴到下方。";
    $("matFileStatus").classList.add("err");
  }
}
async function extractFileText(file, onProgress) {
  const name = String(file.name || "").toLowerCase();
  if (name.endsWith(".pdf")) return pdfToText(file, onProgress);
  if (name.endsWith(".docx")) { onProgress?.({ stage: "docx" }); return docxToText(file); }
  if (name.endsWith(".doc")) throw new Error("旧版 .doc 格式暂不支持，请用 Word 另存为 .docx 或 PDF 后再上传");
  if (name.endsWith(".txt") || name.endsWith(".md")) return file.text();
  if (/\.(png|jpg|jpeg|webp|bmp)$/.test(name)) return imageToText(file, onProgress);
  throw new Error("暂不支持该格式：" + (file.name || "") + "，请用 PDF / Word(.docx) / TXT / 图片，或直接粘贴文字");
}
function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result || "").split(",")[1] || "");
    fr.onerror = () => reject(new Error("读取图片失败"));
    fr.readAsDataURL(file);
  });
}
async function loadScript(src) {
  await new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
}
function setOcrStatus(text, onProgress) {
  if (onProgress) onProgress({ stage: "status", text });
  const el = document.getElementById("matFileStatus");
  if (el) el.textContent = text;
}
async function pdfToText(file, onProgress) {
  if (!window.pdfjsLib) await loadScript("https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js");
  if (!window.pdfjsLib) throw new Error("PDF 解析组件加载失败，请检查网络，或把 PDF 另存为图片后上传");
  if (window.pdfjsLib.GlobalWorkerOptions && !window.pdfjsLib.GlobalWorkerOptions.workerSrc) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";
  }
  const buf = await file.arrayBuffer();
  const CMAP_BASE = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/";
  const pdf = await window.pdfjsLib.getDocument({
    data: buf, cMapUrl: CMAP_BASE + "cmaps/", cMapPacked: true,
    standardFontDataUrl: CMAP_BASE + "standard_fonts/",
  }).promise;
  onProgress?.({ stage: "pdf", page: 0, total: pdf.numPages });
  let out = "";
  for (let i = 1; i <= pdf.numPages; i++) {
    onProgress?.({ stage: "pdf", page: i, total: pdf.numPages });
    const page = await pdf.getPage(i);
    const tc = await page.getTextContent();
    out += `\n【第${i}页】\n` + tc.items.map((x) => x.str).join(" ") + "\n";
  }
  const plain = out.replace(/【第\d+页】/g, "").replace(/\s+/g, "");
  // 扫描版 PDF：几乎没有文字层 → 把每页渲染成图片再 OCR
  if (plain.length < Math.max(20, pdf.numPages * 8)) {
    if (onProgress) onProgress({ stage: "status", text: "检测到扫描版 PDF（无文字层），正在渲染页面并 OCR，首次需要下载中文识别包，请稍候…" });
    let ocrText = "";
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const viewport = page.getViewport({ scale: 2 });
      const canvas = document.createElement("canvas");
      canvas.width = viewport.width; canvas.height = viewport.height;
      const ctx = canvas.getContext("2d");
      await page.render({ canvasContext: ctx, viewport }).promise;
      const blob = await new Promise((res) => canvas.toBlob(res, "image/png"));
      if (!blob) continue;
      const t = await imageToText(blob, (m) => {
        if (m.stage === "ocr" || m.stage === "status") onProgress?.({ ...m, page: i, total: pdf.numPages });
      });
      ocrText += `\n【第${i}页】\n${t}\n`;
    }
    if (ocrText.replace(/【第\d+页】/g, "").trim().length > plain.length) return ocrText.trim();
  }
  return out.trim();
}
async function docxToText(file) {
  if (!window.mammoth) await loadScript("https://cdn.jsdelivr.net/npm/mammoth@1.9.0/mammoth.browser.min.js");
  if (!window.mammoth) throw new Error("Word 解析组件加载失败，请检查网络，或另存为 PDF/TXT 后上传");
  const buf = await file.arrayBuffer();
  const r = await window.mammoth.extractRawText({ arrayBuffer: buf });
  return (r.value || "").trim();
}
async function imageToText(file, onProgress) {
  if (!window.Tesseract) await loadScript("https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js");
  if (!window.Tesseract) throw new Error("OCR 组件加载失败，请检查网络后重试");
  setOcrStatus("图片 OCR 识别中（首次需下载中文识别包，约 10-30 秒）…", onProgress);
  const { data } = await window.Tesseract.recognize(file, "chi_sim+eng", {
    logger: (m) => {
      if (m.status === "recognizing text") setOcrStatus(`OCR 识别中 ${Math.round((m.progress || 0) * 100)}%`, onProgress);
    }
  });
  return String(data.text || "").replace(/\n{3,}/g, "\n\n").trim();
}
/** 依次提取多份试卷文件（图片/PDF/Word/TXT）；全部在浏览器本地解析，不上传原文件。 */
async function extractPaperFiles(files, onProgress) {
  const arr = Array.from(files || []);
  const texts = [];
  const errors = [];
  for (let i = 0; i < arr.length; i++) {
    const f = arr[i];
    const label = `第 ${i + 1}/${arr.length} 份：${f.name}`;
    try {
      onProgress?.({ stage: "status", text: `${label} 解析中…` });
      const t = await extractFileText(f, (m) => {
        if (m.stage === "pdf") onProgress?.({ stage: "status", text: `${label} 读取 PDF 第 ${m.page}/${m.total} 页…` });
        else if (m.stage === "status") onProgress?.({ stage: "status", text: `【${label}】${m.text}` });
        else if (m.stage === "ocr" && m.total > 1) onProgress?.({ stage: "status", text: `【${label}】第 ${m.page}/${m.total} 页 ${m.text}` });
      });
      if (t && t.replace(/【第\d+页】/g, "").trim().length >= 2) texts.push(t.trim());
      else errors.push(`${f.name}：没有提取到文字（可能是空白图或扫描件，请拍清晰些）`);
    } catch (err) {
      errors.push(`${f.name}：${err?.message || "解析失败"}`);
    }
  }
  return { text: texts.join("\n\n").replace(/\n{3,}/g, "\n\n").trim(), errors, total: arr.length, ok: texts.length };
}
async function importMaterial() {
  const text = $("matText").value.trim();
  if (text.length < 20) { toast("资料太短（至少 20 字），请粘贴或上传"); return; }
  const d = await api("/api/materials", POST({
    name: $("matName").value.trim(), text,
    exam: $("genSubject").value.trim(),
  }));
  if (d.error) { toast(d.error); return; }
  toast(`${d.action === "updated" ? "已更新" : "已导入"}：${d.passages} 段`);
  $("matText").value = ""; $("matFile").value = "";
  loadGen();
}
async function generateFromMaterial() {
  const mid = $("genMatId").value;
  if (!mid) { toast("先导入并选择一份资料"); return; }
  const gradeVal = $("genGrade").value || "";
  const stageVal = $("genStage").value || (gradeVal ? stageFromGrade(gradeVal) : "");
  const subjectVal = $("genSubject").value.trim() || "综合";
  const scopeVal = $("genScope").value.trim();
  const qtype = $("genType").value || "单选题";
  const diffVal = $("genDiff").value || "2";
  const countVal = +$("genCount").value || 5;
  const btn = $("btnMatGen"); const old = btn.textContent;
  btn.textContent = "生成中…（免费模型较慢，请等一会儿）"; btn.disabled = true;
  $("genResult").innerHTML = `<div class="note">AI 正在按「${esc([gradeVal ? gradeLabel(gradeVal) : stageVal, subjectVal, scopeVal, qtype, { "1": "基础", "2": "提高", "3": "冲刺" }[diffVal]].filter(Boolean).join(" · "))}」出题，逐句标出处，通常需要 30 秒～2 分钟…</div>`;
  const d = await api(`/api/material/${mid}/generate`, POST({
    count: countVal, subject: subjectVal, stage: stageVal, grade: gradeVal,
    grade_label: gradeLabel(gradeVal), scope: scopeVal, type: qtype, difficulty: diffVal,
  }));
  btn.textContent = old; btn.disabled = false;
  if (d.error) { $("genResult").innerHTML = `<div class="tag err">${esc(d.error)}</div>`; return; }
  window._groundedData = d;
  const pv = d.provenance || {};
  const qs = d.questions || [];
  const tagOf = { material: ["🟢","来自资料","ok"], ai: ["🟡","AI补充","warn"], generated: ["⚠️","AI生成","err"] };
  $("genResult").innerHTML = `
    <div class="note mb8">生成 ${d.count} 题 · 🟢资料 ${pv.material||0} / 🟡补充 ${pv.ai||0} / ⚠️生成 ${pv.generated||0}</div>
    ${qs.map((q,i) => {
      const t = tagOf[q.provenance] || tagOf.generated;
      return `<div class="gen-q"><div class="row nowrap"><span class="tag ${t[2]}">${t[0]} ${t[1]}</span>
        ${q.source_para ? `<span class="tag plain">出处 ${esc(q.source_para)}</span>` : ""}</div>
        <div class="mt8"><b>${i+1}. ${esc(q.question)}</b></div>
        <div class="note mt8">${esc(q.explanation||"")}</div></div>`;
    }).join("")}
    <div class="row mt8" style="flex-wrap:wrap;gap:8px">
      <button class="btn sm" id="btnPracticeGrounded" type="button">▶️ 立即刷这组题（${d.count} 题）</button>
      <button class="btn sm sec" id="btnDownloadGroundedWord" type="button">⬇️ 下载 Word 练习册（可编辑）</button>
      <button class="btn sm ghost" id="btnDownloadGrounded" type="button">⬇️ 离线刷题网页</button>
      <button class="btn sm ghost" id="btnGenAgain" type="button">🔄 再生成一组</button>
    </div>
    <div class="note mt8">这组题已自动存入「我的题库」（新增 ${d.added !== undefined ? d.added : qs.length} 题，跳过 ${d.skipped || 0} 题），以后也能在「练」里按年级、科目和来源找到。点「下载 Word 练习册」会得到可自由修改的 .docx（含答案与解析，可打印或转 PDF）；点「离线刷题网页」会下载单独 HTML，双击就能刷。</div>`;
  // Download the REAL offline quiz HTML built from the generated questions.
  window._groundedHtml = d.html || '';
  window._groundedQuestions = qs;
  window._groundedTitle = `${mat_name_for_download()}·溯源练习`;
  $("btnDownloadGroundedWord").onclick = () => {
    downloadWordQuiz(window._groundedTitle || "溯源练习册", $("genSubject").value.trim() || subjectVal || "综合", qs, {
      includeAnswers: true, showMeta: true, note: "溯源练习 · 共 " + qs.length + " 题",
    });
  };
  $("btnDownloadGrounded").onclick = () => {
    if (!window._groundedHtml) { toast('没有可下载的内容，请重新生成'); return; }
    downloadHtml(window._groundedHtml, (window._groundedTitle || '题库') + '.html');
    toast('已下载，双击打开即可离线刷题');
  };
  $("btnPracticeGrounded").onclick = () => startGroundedPractice();
  $("btnGenAgain").onclick = () => generateFromMaterial();
}
function startGroundedPractice() {
  const d = window._groundedData;
  const list = (d && d.questions) || [];
  if (!list.length) { toast("题目已失效，请重新生成"); return; }
  const gradeVal = $("genGrade").value || "";
  const scope = ["资料出题", gradeVal ? gradeLabel(gradeVal) : ($("genStage").value || ""), $("genSubject").value.trim()].filter(Boolean).join(" · ");
  quiz = { list, idx: 0, answered: {}, ok: {}, mode: "generated", startedAt: Date.now(), finishedAt: 0, scope };
  go("practice");
  setTimeout(() => {
    $("practiceFilter")?.classList.add("is-collapsed");
    renderQuestion();
    $("practiceArea")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, 80);
}
function mat_name_for_download() {
  const sel = $('genMatId');
  return (sel && sel.selectedOptions[0] ? sel.selectedOptions[0].text : '我的题库') || '我的题库';
}

/* ============ v2：资料中枢 ============ */
let hubData = null;
/* ============ K12 搜题（文字 + 拍照） ============ */
let k12SearchMode = "text";
async function loadK12Search() {
  const meta = await api("/api/k12/meta");
  $("v-k12search").innerHTML = `<div class="card"><h3>🔍 搜题</h3>
    <p class="note">知识图谱与题库来自 cn-math-taxonomy（CC BY-NC 4.0），共 ${meta.total_questions||0} 道题。文字搜原题，拍照搜题并让 AI 讲解。</p>
    <div class="row mt8">
      <button class="btn sm ${k12SearchMode==="text"?"":"ghost"}" id="btnModeText">⌨️ 文字搜题</button>
      <button class="btn sm ${k12SearchMode==="photo"?"":"ghost"}" id="btnModePhoto">📷 拍照搜题</button>
    </div>
    <div id="k12SearchBody" class="mt8"></div>
    <div id="k12Result" class="mt8"></div></div>`;
  $("btnModeText").onclick = () => { k12SearchMode="text"; loadK12Search(); };
  $("btnModePhoto").onclick = () => { k12SearchMode="photo"; loadK12Search(); };
  renderK12SearchBody();
}
function renderK12SearchBody() {
  const box = $("k12SearchBody");
  if (k12SearchMode === "text") {
    box.innerHTML = `<div class="row"><input id="k12kw" placeholder="输入题目关键词或知识点名称" class="inp"/><button class="btn sm" id="btnK12Search">搜索</button></div>
      <div class="row mt4"><textarea id="k12SolveText" class="inp" rows="3" placeholder="或粘贴完整题目，点「AI 解题」直接讲解"></textarea></div>
      <div class="row mt4"><button class="btn sec sm" id="btnK12Solve">🤖 AI 解题（搜不到原题时）</button></div>`;
    $("btnK12Search").onclick = k12TextSearch;
    $("btnK12Solve").onclick = k12Solve;
  } else {
    box.innerHTML = `<div class="row"><input type="file" id="k12Photo" accept="image/*" capture="environment" class="inp"/>
      <button class="btn sm" id="btnK12PhotoGo">📷 识别并搜题</button></div>
      <div class="note mt4" id="k12PhotoStatus">拍照或选图 → OCR 识别文字 → 搜原题 / AI 讲解</div>`;
    $("btnK12PhotoGo").onclick = k12PhotoSearch;
  }
}
async function k12TextSearch() {
  const kw = $("k12kw").value.trim();
  if (!kw) { toast("请输入关键词"); return; }
  const r = await api("/api/k12/search?kw=" + encodeURIComponent(kw));
  renderK12Hits(r);
}
async function k12Solve() {
  const text = $("k12SolveText").value.trim();
  if (!text) { toast("请粘贴题目"); return; }
  $("k12Result").innerHTML = `<div class="card">AI 解题中…</div>`;
  const r = await api("/api/ai/search-solve", POST({ text }));
  if (r.error) { $("k12Result").innerHTML = `<div class="card err">${esc(r.error)}</div>`; return; }
  let out = "";
  if (r.mode === "bank") {
    const q = r.question;
    out = `<div class="card"><h4>✅ 题库命中原题</h4><div class="qtext">${esc(q.question)}</div>`;
    if (q.options?.length) out += `<div class="opts">${q.options.map(o=>`<span class="o">${esc(o)}</span>`).join("")}</div>`;
    out += `<div class="qsrc">答案：${esc(q.answer)} · ${esc(q.subject)}/${esc(q.stage)} · 难度 ${q.difficulty}</div>`;
    if (q.explanation) out += `<div class="note mt4">解析：${esc(q.explanation)}</div>`;
    out += `</div>`;
  } else {
    out = `<div class="card"><h4>🤖 AI 讲解</h4><div class="qtext" style="white-space:pre-wrap">${esc(r.solution)}</div></div>`;
  }
  if (r.topics?.length) {
    out += `<div class="card"><h4>相关知识点</h4>` + r.topics.slice(0,8).map(t=>`<span class="tag">${esc(t.name)}</span> `).join("") + `</div>`;
  }
  $("k12Result").innerHTML = out;
}
async function k12PhotoSearch() {
  const f = $("k12Photo").files[0];
  if (!f) { toast("请先拍照或选择图片"); return; }
  $("k12PhotoStatus").textContent = "OCR 识别中（首次加载较慢）…";
  try {
    const text = await imageToText(f);
    if (!text || text.length < 5) { $("k12PhotoStatus").textContent = "未识别到文字，请换清晰图片"; return; }
    $("k12PhotoStatus").textContent = "识别成功，正在搜题…";
    const r = await api("/api/ai/search-solve", POST({ text }));
    if (r.error) { $("k12PhotoStatus").textContent = r.error; return; }
    let out = `<div class="card"><div class="note">OCR 识别结果：</div><div class="qtext" style="white-space:pre-wrap;font-size:13px">${esc(text)}</div></div>`;
    if (r.mode === "bank") {
      const q = r.question;
      out += `<div class="card"><h4>✅ 题库命中原题</h4><div class="qtext">${esc(q.question)}</div>`;
      if (q.options?.length) out += `<div class="opts">${q.options.map(o=>`<span class="o">${esc(o)}</span>`).join("")}</div>`;
      out += `<div class="qsrc">答案：${esc(q.answer)} · ${esc(q.subject)}/${esc(q.stage)}</div></div>`;
    } else {
      out += `<div class="card"><h4>🤖 AI 讲解</h4><div class="qtext" style="white-space:pre-wrap">${esc(r.solution)}</div></div>`;
  }
    $("k12Result").innerHTML = out;
    $("k12PhotoStatus").textContent = "完成";
  } catch (e) {
    $("k12PhotoStatus").textContent = "识别失败：" + e.message;
  }
}
function renderK12Hits(r) {
  let out = `<div class="card"><h4>命中题目（${r.questions?.length||0}）</h4>`;
  for (const q of (r.questions||[]).slice(0, 12)) {
    out += `<div class="card tight mt4"><div class="qtext">${esc(q.question)}</div>`;
    if (q.options?.length) out += `<div class="opts">${q.options.map(o=>`<span class="o">${esc(o)}</span>`).join("")}</div>`;
    out += `<div class="qsrc">答案：${esc(q.answer)} · 难度 ${q.difficulty} · ${esc(q.subject)}/${esc(q.stage)}</div></div>`;
  }
  out += `<h4>命中知识点（${r.topics?.length||0}）</h4>`;
  for (const t of (r.topics||[]).slice(0, 12)) {
    out += `<div class="card tight mt4"><div style="font-weight:650">${esc(t.name)}</div>
      <div class="note">${esc(t.stage||"")} ${esc(t.subject_code||"")} · 题数 ${t.questions}</div></div>`;
  }
  out += `</div>`;
  $("k12Result").innerHTML = out;
}

/* ============ K12 知识图谱 ============ */
async function loadK12Graph() {
  const meta = await api("/api/k12/meta");
  let subs = "";
  for (const s of (meta.subjects||[])) {
    subs += `<button class="subjbar button" onclick="loadK12Subject('${s.code}')">${esc(s.name)}(${s.questions}题)</button> `;
  }
  $("v-k12graph").innerHTML = `<div class="card"><h3>📊 K12 知识图谱</h3>
  <p class="note">点击知识点看先修链与相关试题；⚠️ AI 出题标记需教师审核。</p>
  <div class="subjbar" id="k12SubjBar">${subs}</div>
  <div id="k12Graph" class="mt8"></div></div>`;
}
window.loadK12Subject = async (code) => {
  const items = await api("/api/k12/topics?subject=" + code + "&limit=40");
  let html = `<h4>${code} 知识点</h4><div class="grid c3">`;
  for (const t of items.topics||[]) {
    html += `<div class="card tight"><div style="font-weight:600">${esc(t.name)}</div>
      <div class="note">初${t.grade} · ${t.questions}题</div>
      <button class="btn xs ghost" onclick="openK12Detail('${t.id}')">详情/先修链</button></div>`;
  }
  html += `</div>`;
  $("k12Graph").innerHTML = html;
};
window.openK12Detail = async (tid) => {
  const d = await api("/api/k12/topic/" + tid + "?graph=1");
  if (d.error) { toast(d.error); return; }
  // 知识点详情里 questions 是题目数量；相关题目单独按 topicId 拉取（兼容返回数组的托管版）。
  let qList = Array.isArray(d.questions) ? d.questions : [];
  const qTotal = Array.isArray(d.questions) ? d.questions.length : (Number(d.questions) || 0);
  if (!Array.isArray(d.questions)) {
    const rq = await api("/api/k12/questions?topicId=" + encodeURIComponent(tid) + "&limit=8");
    if (Array.isArray(rq.questions)) qList = rq.questions;
  }
  let chain = (d.prerequisites||[]).map(t=>esc(t.name)).join(" ◀ ");
  let g = "";
  if (d.graph) {
    const nameOf = {};
    (d.graph.nodes || []).forEach((n) => { nameOf[n.id] = n.name; });
    const nodes = (d.graph.nodes || []).map(n=>`<li>${esc(n.name)}${n.grade ? `（${esc(String(n.grade))}年级）` : ""}${n.id === tid ? " · 当前知识点" : ""}</li>`).join("");
    const edges = (d.graph.edges || []).map(e=>`${esc(nameOf[e.from] || e.from)} → ${esc(nameOf[e.to] || e.to)}${e.strength ? `（${esc(String(e.strength))}）` : ""}`).join("； ");
    g = `<div class="card tight mt4"><h4>图谱子图（${(d.graph.nodes||[]).length} 节点 / ${(d.graph.edges||[]).length} 边）</h4>
      <ul>${nodes}</ul><div class="note">先修边：${edges || "无"}</div></div>`;
  }
  let qs = "";
  for (const q of qList.slice(0, 8)) {
    qs += `<div class="card tight mt4"><div class="qtext">${esc(q.question)}</div>`;
    if (q.options?.length) qs += `<div class="opts">${q.options.map(o=>`<span class="o">${esc(o)}</span>`).join("")}</div>`;
    qs += `<div class="qsrc">答案：${esc(q.answer)} · ${esc(q.type || "")}</div></div>`;
  }
  const qsHtml = qs || '<div class="note">暂无题目</div>';
  const descHtml = d.description ? `<div class="note">${esc(d.description)}</div>` : "";
  const chainHtml = chain || "（无，为根知识点）";
  openSheet(`<div class="card"><h3>${esc(d.name)}</h3>
    ${descHtml}
    <div class="mt4"><b>先修链：</b>${chainHtml}</div>
    ${g}
    <h4>相关试题（${qTotal || qList.length}）</h4>${qsHtml}
    <div class="row mt8"><button class="btn sm" id="btnGenReview">🤖 生成知识点复习</button>
      <button class="btn sm ghost" onclick="closeSheet()">关闭</button></div>
    <div id="reviewOut" class="mt8"></div></div>`);
  const gb = $("btnGenReview");
  if (gb) gb.onclick = () => genKnowledgeReview(tid, d);
};
window.genKnowledgeReview = async (tid, d) => {
  const out = $("reviewOut");
  out.innerHTML = `<div class="card">AI 生成复习内容中…</div>`;
  const r = await api("/api/ai/knowledge-review", POST({ topicId: tid, knowledge: d.name, subject: d.subject_code, stage: d.stage }));
  if (r.error) { out.innerHTML = `<div class="card err">${esc(r.error)}</div>`; return; }
  const v = r.review;
  const sec = (title, arr, fmt) => (arr && arr.length) ? `<h4 style="margin:8px 0 2px">${title}</h4>` + arr.map(fmt).join("") : "";
  out.innerHTML = `<div class="card">
    <div class="note">${esc(v.overview || "")}</div>
    ${sec("📌 核心概念", v.concepts, (x)=>`<div class="note">· ${esc(x)}</div>`)}
    ${sec("📐 公式/定理", v.formulas, (x)=>`<div class="note">· ${esc(x)}</div>`)}
    ${sec("🎯 常见考法", v.typical_questions, (x)=>`<div class="note">· ${esc(x)}</div>`)}
    ${sec("⚠️ 易错点", v.mistakes, (x)=>`<div class="note">· ${esc(x)}</div>`)}
    ${sec("🧠 记忆口诀", v.mnemonics, (x)=>`<div class="note">· ${esc(x)}</div>`)}
    ${sec("✍️ 自测", v.self_test, (x)=>`<div class="note">Q：${esc(x.q||"")}<br>A：${esc(x.a||"")}</div>`)}
  </div>`;
};

/* ============ 试卷工坊（原卷扫描还原 + 模板同款 + 题库组卷 + AI 整卷） ============ */
function cachePaper(paper) {
  if (!paper || !paper.id) return;
  window.__paperCache = window.__paperCache || {};
  window.__paperCache[paper.id] = paper;
  window.__lastGeneratedPaper = paper;
}
function getCachedPaper(pid) {
  if (window.__lastGeneratedPaper && window.__lastGeneratedPaper.id === pid) return window.__lastGeneratedPaper;
  return (window.__paperCache && window.__paperCache[pid]) || null;
}
async function loadPaper() {
  const meta = await api("/api/k12/meta");
  window.__ebMeta = meta;
  $("v-paper").innerHTML = `<div class="card"><h3>📝 试卷工坊</h3>
    <p class="note">给老师、学生、家长和备考者的 AI 出卷中心：<b>上传原卷（拍照/PDF/Word）→ 本地提取文字 → AI 拆解题型与版式 → 一键还原原卷或同款新卷 → A4 专业排版打印</b>，或一键导出<b>可编辑 Word（.docx）</b>。原文件与原文仅用于本次识别，不会保存到云端。</p>
    <div class="grid c2 mt8" style="gap:8px">
      <button class="btn" id="btnPaperTpl" style="text-align:left;padding:12px 14px;min-height:78px">
        <b style="font-size:15px">📷 上传原卷 · 扫描还原</b><br>
        <small style="opacity:.9">拍照/多张图片/PDF/Word → 还原成可打印原卷，或拆出模板出同款新卷</small></button>
      <button class="btn ghost" id="btnPaperFromTpl" style="text-align:left;padding:12px 14px;min-height:78px">
        <b style="font-size:15px">🧬 模板同款出新卷</b><br>
        <small>按已保存模板的题型、分值、版式生成新题（题库 / 混合 / AI）</small></button>
      <button class="btn ghost" id="btnPaperBank" style="text-align:left;padding:12px 14px;min-height:78px">
        <b style="font-size:15px">📚 题库抽取组卷</b><br>
        <small>按学段/年级/科目/章节智能配比，题目自带答案与解析</small></button>
      <button class="btn ghost" id="btnPaperAI" style="text-align:left;padding:12px 14px;min-height:78px">
        <b style="font-size:15px">🤖 AI 生成整卷</b><br>
        <small>指定科目、年级、知识点和难度，直接生成完整试卷</small></button>
    </div>
    <div class="note mt8">🔒 <b>隐私说明：</b>「上传原卷」里的文件和原文只在浏览器本地解析、并仅用于本次识别，kk-Ai ExamBoost 不保存原文件与原文；只有你主动点保存时，才会保存<b>模板（题型/分值/版式）</b>或<b>还原后的试卷</b>。</div>
    <div id="paperResult" class="mt8"></div>
    <div id="paperLibrary" class="mt8"></div></div>`;
  $("btnPaperBank").onclick = async () => { openSheet(paperBankSheet(meta)); bindBankGen(); };
  $("btnPaperAI").onclick = async () => { openSheet(paperAISheet()); bindAIGen(); };
  $("btnPaperTpl").onclick = async () => { openSheet(paperTplSheet()); bindTplRecognize(); };
  $("btnPaperFromTpl").onclick = async () => { openSheet(await paperFromTplSheet()); bindFromTplGen(); };
  loadPaperLibrary();
}
async function loadPaperLibrary() {
  const box = $("paperLibrary"); if (!box) return;
  const r = await api("/api/papers");
  if (r && r.error) { box.innerHTML = `<div class="card err">${esc(r.error)}</div>`; return; }
  const list = (r && r.papers) || [];
  box.innerHTML = `<div class="card"><h3>🗂 已保存试卷库<span class="sp"></span><span class="tag plain">${list.length} 份</span></h3>` +
    (list.length ? list.map((p) => `<div class="kv"><div style="min-width:0"><b>${esc(p.title || "未命名试卷")}</b>
      <div class="note">${esc(p.subject || "")} · ${esc(p.stage || "")} · ${p.questions || 0} 题 · ${p.score || 0} 分 · 来源：${esc(p.source || "—")} · ${esc(String(p.created || "").slice(0, 16))}</div></div>
      <div class="row" style="gap:4px;flex-wrap:wrap"><button class="btn xs" onclick="downloadPaperWord('${esc(p.id)}')">⬇️ Word</button><button class="btn xs ghost" onclick="reopenPaper('${esc(p.id)}')">👁 预览</button><button class="btn xs ghost" onclick="printPaper('${esc(p.id)}')">🖨️ 打印</button></div></div>`).join("")
      : '<div class="note">还没有保存的试卷。用上面任意方式生成并点「保存到试卷库」即可在这里随时打开打印。</div>') + `</div>`;
}
async function reopenPaper(pid) {
  const r = await api("/api/paper/" + encodeURIComponent(pid));
  const paper = r && Array.isArray(r.sections) ? r : (r && r.paper);
  if (r.error || !paper) { toast((r && r.error) || "试卷不存在"); return; }
  cachePaper(paper);
  openPaperPreview(paper);
}
function parseBlueprint(text) {
  return String(text||"").split(/[;；\n]/).map(x=>x.trim()).filter(Boolean).map(seg=>{
    const p = seg.split(/[,，]/);
    return { type: (p[0]||"选择题").trim(), count: parseInt(p[1])||5, score: parseInt(p[2])||3 };
  });
}
async function pbLoadFacets() {
  const stage = $("pbStage").value, subject = $("pbSubject").value;
  const grade = $("pbGrade") ? $("pbGrade").value : "";
  const chapter = $("pbChapter") ? $("pbChapter").value : "";
  const qs = new URLSearchParams();
  if (stage) qs.set("stage", stage);
  if (subject) qs.set("subject", subject);
  if (grade) qs.set("grade", grade);
  if (chapter) qs.set("chapter", chapter);
  const suffix = qs.toString() ? "?" + qs.toString() : "";
  const [f, bp] = await Promise.all([
    api("/api/facets/v2" + suffix),
    api("/api/paper/blueprint" + suffix),
  ]);
  window.__pbTypes = f.types || {};
  window.__pbFacets = f;
  const chSel = $("pbChapter");
  if (chSel) {
    const cur = chSel.value;
    const chapterList = Object.entries(f.chapters || {});
    chSel.innerHTML = `<option value="">全部章节 / 单元</option>` + chapterList.map(([name, n]) => `<option value="${esc(name)}">${esc(name)}（${n} 题）</option>`).join("");
    chSel.value = [...chSel.options].some((o) => o.value === cur) ? cur : "";
  }
  $("pbPoolNote").textContent = `当前题库 ${f.total || 0} 题，可选题型 ${Object.keys(f.types || {}).length} 类` + (f.total ? "，点「智能推荐」会自动分配题型和题量。" : "。条件太窄，建议把年级、章节或科目改为「全部」。");
  renderPbRows((bp && bp.blueprint) || []);
  if ($("btnPbGen")) $("btnPbGen").disabled = !(f.total > 0);
}
function renderPbRows(rows) {
  const types = window.__pbTypes || {};
  const typeNames = Object.keys(types).sort((a, b) => (types[b] || 0) - (types[a] || 0));
  const box = $("pbBpRows");
  box.innerHTML = rows.map((r, i) => `
    <div class="row mt4 pb-row" data-i="${i}" style="flex-wrap:wrap;row-gap:4px">
      <select class="pb-row-type inp" style="flex:2;min-width:130px">${typeNames.map((t) => `<option ${t === r.type ? "selected" : ""} value="${esc(t)}">${esc(t)}（${types[t] || 0}）</option>`).join("")}</select>
      <input class="pb-row-count inp" type="number" min="1" max="40" value="${r.count || 5}" style="flex:0 0 66px" title="题量">
      <input class="pb-row-score inp" type="number" min="1" max="60" value="${r.score || 3}" style="flex:0 0 66px" title="每题分值">
      <button class="btn xs ghost pb-row-del" title="删除这一大题">✕</button>
    </div>`).join("") + `<div class="note mt4">每行：题型 · 题量 · 每题分值</div>`;
  box.querySelectorAll(".pb-row-del").forEach((b) => (b.onclick = () => b.closest(".pb-row").remove()));
}
function readPbRows() {
  const rows = [];
  document.querySelectorAll("#pbBpRows .pb-row").forEach((el) => {
    rows.push({
      type: el.querySelector(".pb-row-type").value,
      count: parseInt(el.querySelector(".pb-row-count").value) || 5,
      score: parseInt(el.querySelector(".pb-row-score").value) || 3,
    });
  });
  return rows;
}
function bindBankGen() {
  const btn = $("btnPbGen"); if (!btn) return;
  (async () => {
    const f = await api("/api/facets/v2");
    const stages = Object.keys(f.stages || {}).sort((a, b) => (f.stages[b] || 0) - (f.stages[a] || 0));
    $("pbStage").innerHTML = `<option value="">全部</option>` + stages.map((x) => `<option value="${esc(x)}">${esc(x)}（${f.stages[x]} 题）</option>`).join("");
    const fillSubs = () => {
      const st = $("pbStage").value;
      const subs = [...new Set(Object.keys(f.subjects || {}).filter((k) => !st || k.startsWith(st + "/")).map((k) => k.split("/").slice(1).join("/")))];
      const cur = $("pbSubject").value;
      $("pbSubject").innerHTML = `<option value="">全部</option>` + subs.map((x) => `<option value="${esc(x)}">${esc(x)}</option>`).join("");
      $("pbSubject").value = subs.includes(cur) ? cur : "";
    };
    const fillGrades = () => {
      const st = $("pbStage").value;
      const wrap = $("pbGradeWrap");
      wrap.hidden = st && !["小学", "初中", "高中"].includes(st);
      if (wrap.hidden) { $("pbGrade").innerHTML = `<option value="">不按年级</option>`; return; }
      const groups = st ? GRADE_GROUPS.filter((g) => g.stage === st) : GRADE_GROUPS;
      const cur = $("pbGrade").value;
      let html = `<option value="">全部年级</option>`;
      groups.forEach((g) => { html += `<optgroup label="${g.label}">` + g.items.map(([v, l]) => `<option value="${v}">${l}</option>`).join("") + `</optgroup>`; });
      $("pbGrade").innerHTML = html;
      $("pbGrade").value = [...$("pbGrade").options].some((o) => o.value === cur) ? cur : "";
    };
    fillSubs(); fillGrades();
    $("pbStage").onchange = () => { fillSubs(); fillGrades(); pbLoadFacets(); };
    $("pbGrade").onchange = () => {
      const g = $("pbGrade").value;
      if (g) { const st = stageFromGrade(g); if ($("pbStage").value !== st) { $("pbStage").value = st; fillSubs(); } }
      pbLoadFacets();
    };
    $("pbSubject").onchange = () => pbLoadFacets();
    $("pbChapter").onchange = () => pbLoadFacets();
    $("btnPbSuggest").onclick = () => pbLoadFacets();
    $("btnPbAddRow").onclick = () => {
      const types = window.__pbTypes || {};
      const t = Object.keys(types)[0] || "选择题";
      const cur = readPbRows(); cur.push({ type: t, count: 5, score: 3 }); renderPbRows(cur);
    };
    await pbLoadFacets();
  })();
  btn.onclick = async () => {
    const bp = readPbRows();
    if (!bp.length) { toast("至少保留一个大题"); return; }
    if (!(window.__pbFacets && window.__pbFacets.total > 0)) { toast("当前条件下没有题，先放宽年级、章节或科目"); return; }
    $("pbOut").innerHTML = `<div class="card"><span class="spin"></span> 组卷中…</div>`;
    const r = await api("/api/paper/assemble", POST({
      title: $("pbTitle").value.trim() || "题库抽取模拟卷",
      subject: $("pbSubject").value, stage: $("pbStage").value,
      grade: $("pbGrade").value || "", grade_label: gradeLabel($("pbGrade").value),
      chapter: $("pbChapter").value || "", blueprint: bp,
    }));
    if (r.error && !r.paper) { $("pbOut").innerHTML = `<div class="card err">${esc(r.error)}</div>`; return; }
    cachePaper(r.paper);
    $("pbOut").innerHTML = paperResultHtml(r.paper) + (r.missing && r.missing.length
      ? `<div class="note mt8">题库里这类题不够：${r.missing.map((m) => `${esc(m.type)} 缺 ${m.need} 题`).join("、")}。可减少题量，或改用「AI 生成试卷」补齐。</div>` : "");
  };
}
function bindAIGen() {
  const btn = $("paGen"); if (!btn) return;
  btn.onclick = async () => {
    $("paOut").innerHTML = `<div class="card">AI 生成整卷中（约 10-40 秒）…</div>`;
    const r = await api("/api/ai/generate-paper", POST({
      title: $("paTitle").value, subject: $("paSubject").value, stage: $("paStage").value,
      grade: $("paGrade") ? $("paGrade").value : "", grade_label: gradeLabel($("paGrade") ? $("paGrade").value : ""),
      knowledge: $("paKp").value, difficulty: $("paDiff").value,
      blueprint: parseBlueprint($("paBp") ? $("paBp").value : "选择题,10,3;填空题,5,4;解答题,4,10"),
    }));
    if (r.error) { $("paOut").innerHTML = `<div class="card err">${esc(r.error)}</div>`; return; }
    cachePaper(r.paper);
    $("paOut").innerHTML = paperResultHtml(r.paper);
  };
}

/* ---- 上传原卷：拖动/多文件/多图/粘贴 + 本地 OCR ---- */
function tplSetCount() {
  const ta = $("tplText"); if (!ta) return;
  const el = $("tplCharCount");
  if (el) el.textContent = ta.value.trim().length + " 字";
}
async function tplAppendFiles(files) {
  const arr = Array.from(files || []).filter(Boolean);
  if (!arr.length) return;
  const out = $("tplOut");
  const status = $("tplFileStatus");
  if (out) out.innerHTML = "";
  if (status) status.innerHTML = `<span class="spin"></span> 正在本地解析 ${arr.length} 份文件…（首次 OCR 需下载中文识别包）`;
  const r = await extractPaperFiles(arr, (m) => {
    if (status && m.text) status.textContent = m.text;
  });
  if (r.text) {
    const ta = $("tplText");
    ta.value = (ta.value.trim() ? ta.value.trim() + "\n\n" : "") + r.text;
    tplSetCount();
  }
  const chars = $("tplText") ? $("tplText").value.trim().length : 0;
  if (status) status.innerHTML = (r.ok ? `✅ 已从 ${r.ok}/${r.total} 份文件提取约 ${chars} 字（全程本地解析，原文件未上传）。请简要校对下方文字，再选择「还原原卷」或「拆解题型与版式」。` : `⚠️ 没有提取到可用文字。`) +
    (r.errors.length ? `<div class="note" style="color:#b45309">${r.errors.map((x) => "· " + esc(x)).join("<br>")}</div>` : "");
  if (r.ok && $("tplText")) $("tplText").scrollIntoView({ block: "nearest", behavior: "smooth" });
}
function tplRenderTemplateResult(r) {
  const t = r.template;
  window.__lastRecognizedTemplate = t;
  window.__tplSavedId = "";
  const lay = t.layout || {};
  const warn = (r.warnings || []).length
    ? `<div class="note mt4" style="color:#b45309">⚠️ 校对提示：${(r.warnings || []).map(esc).join("；")}</div>` : "";
  const secs = (t.sections || []).map((x) => `<div class="card tight mt4">
    <b>${esc(x.section)}</b> <span class="tag plain">${esc(x.type)}</span>
    <div class="note">${x.count} 题 × ${x.score} 分 = ${x.count * x.score} 分${x.note ? " · 要求：" + esc(x.note) : ""}${x.answer_space ? " · 留答题区" : ""}</div></div>`).join("");
  $("tplOut").innerHTML = `<div class="card"><h4>✅ 版式拆解完成 <span class="tag plain">${esc(r.engine || t.provider || "")}</span></h4>
    <div class="note">卷首示例：${esc(t.title_example || t.title_style || t.name || "—")} · ${esc(t.subject || "")} ${esc(t.stage || "")}</div>
    <div class="note mt4">⏱ ${t.duration || 90} 分钟 · 满分 ${t.total_score || 0} 分 · 密封线：${lay.seal_line ? "有" : "无"} · 排版：${lay.columns === "double" ? "双栏" : "单栏"} · 答题卡：${lay.answer_card ? "有" : "无"} · 参考答案：${lay.include_answers ? "有" : "无"}</div>
    ${(t.instructions || []).length ? `<div class="note mt4">考生须知：${(t.instructions || []).map(esc).join(" / ")}</div>` : ""}
    ${warn}${secs}
    <div class="row mt8" style="flex-wrap:wrap;gap:6px">
      <button class="btn sm" id="btnTplSave">💾 保存这个模板</button>
      <button class="btn sm sec" id="btnTplToSame">🧬 用这个模板出同款新卷</button>
      <button class="btn sm ghost" id="btnTplDoReconstruct">🧩 顺便还原原卷（保留原题）</button>
    </div>
    <div class="note mt4">保存模板只保存题型、分值、版式与须知，<b>不保存原卷原文和原题</b>。</div></div>`;
  const saveTpl = async (silent) => {
    const cur = window.__lastRecognizedTemplate;
    if (!cur) { toast("模板数据已失效，请重新识别"); return null; }
    const rr = await api("/api/templates", POST({ template: cur }));
    if (!rr.ok) { if (!silent) toast(rr.error || "保存失败"); return null; }
    if (rr.template) { window.__lastRecognizedTemplate = rr.template; cur.id = rr.template.id || cur.id; }
    window.__tplSavedId = rr.id || cur.id;
    if (!silent) toast("模板已保存，可在「模板同款出新卷」使用");
    return window.__tplSavedId;
  };
  $("btnTplSave").onclick = async () => { await saveTpl(false); };
  $("btnTplToSame").onclick = async () => {
    const tid = await saveTpl(true);
    if (!tid) return;
    closeSheet();
    const sheetHtml = await paperFromTplSheet(tid);
    window.__ftPreselect = tid;
    openSheet(sheetHtml);
    bindFromTplGen();
  };
  $("btnTplDoReconstruct").onclick = () => doReconstruct();
  const outBox = $("tplOut");
  if (outBox && outBox.scrollIntoView) requestAnimationFrame(() => outBox.scrollIntoView({ block: "nearest", behavior: "smooth" }));
}
async function doReconstruct() {
  const ta = $("tplText"); if (!ta) return;
  const text = ta.value.trim();
  if (text.length < 30) { toast("请先上传试卷或粘贴至少 30 字的原卷文字"); return; }
  const engine = $("tplEngine") ? $("tplEngine").value : "ai";
  $("tplOut").innerHTML = `<div class="card"><span class="spin"></span> ${engine === "rule" ? "本地规则" : "AI 智能"}还原整卷中（AI 约 20-60 秒，请稍候）…</div>`;
  const r = await api("/api/paper/reconstruct", POST({ text, engine }));
  if (r.error || !r.paper) { $("tplOut").innerHTML = `<div class="card err">${esc(r.error || "还原失败")}</div>`; return; }
  const paper = r.paper;
  cachePaper(paper);
  const m = paper.meta || {};
  const count = paper.sections.reduce((n, x) => n + (x.questions || []).length, 0);
  const score = paper.sections.reduce((n, x) => n + (x.questions || []).reduce((k, q) => k + (+q.score || 0), 0), 0);
  const warn = (r.warnings || []).length
    ? `<div class="note mt4" style="color:#b45309">⚠️ 校对提示：${(r.warnings || []).map(esc).join("；")}</div>` : "";
  $("tplOut").innerHTML = `<div class="card"><h4>✅ 原卷还原完成：${esc(m.title || "")}</h4>
    <div class="note">引擎：${esc(r.provider || m.engine || "")} · ${count} 题 · 满分 ${score} 分 · 时长 ${m.duration || 90} 分钟 · 排版：${m.layout?.columns === "double" ? "双栏" : "单栏"} · 密封线：${m.layout?.seal_line ? "有" : "无"}</div>
    <div class="note mt4">🔒 原卷文字仅用于本次还原，<b>未保存原文</b>；只有你点「保存到试卷库」才会保存还原后的试卷。</div>
    ${warn}
    <div class="row mt8" style="flex-wrap:wrap;gap:6px">
      <button class="btn sm" id="btnTplWord">⬇️ 下载 Word（可编辑）</button>
      <button class="btn sm sec" id="btnTplPreview">👁 预览 A4 打印版式</button>
      <button class="btn sm ghost" id="btnTplSavePaper">💾 保存到试卷库</button>
      <button class="btn sm ghost" id="btnTplPrintNow">🖨️ 直接打印 / 导出 PDF</button>
    </div>
    <div class="note mt4">如果识别有缺漏，可以回到上方文字区修正错别字/题号后重新点「一键还原原卷」；也可以点「拆解题型与版式」后用模板出新题。</div></div>`;
  $("btnTplWord").onclick = () => downloadPaperWord(paper);
  $("btnTplPreview").onclick = () => openPaperPreview(paper);
  $("btnTplSavePaper").onclick = () => savePaper(paper.id);
  $("btnTplPrintNow").onclick = () => openPrintPreview(paper);
  const outBox = $("tplOut");
  if (outBox && outBox.scrollIntoView) requestAnimationFrame(() => outBox.scrollIntoView({ block: "nearest", behavior: "smooth" }));
}
function bindTplRecognize() {
  const pick = $("btnTplPick"), docs = $("tplDocs");
  const camera = $("btnTplCamera"), camInput = $("tplCamera");
  const drop = $("tplDrop");
  const ta = $("tplText");
  if (ta) ta.addEventListener("input", tplSetCount);
  if (pick && docs) {
    pick.onclick = () => docs.click();
    docs.onchange = async (e) => { await tplAppendFiles(e.target.files); e.target.value = ""; };
  }
  if (camera && camInput) {
    camera.onclick = () => camInput.click();
    camInput.onchange = async (e) => { await tplAppendFiles(e.target.files); e.target.value = ""; };
  }
  if (drop) {
    const stop = (e) => { e.preventDefault(); e.stopPropagation(); };
    ["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { stop(e); drop.style.background = "#eaf4ff"; }));
    ["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { stop(e); drop.style.background = "#fafcff"; }));
    drop.addEventListener("drop", async (e) => {
      const files = e.dataTransfer && e.dataTransfer.files;
      if (files && files.length) await tplAppendFiles(files);
    });
    drop.onclick = (e) => { if (e.target === drop) docs && docs.click(); };
  }
  if (ta) {
    ta.addEventListener("paste", async (e) => {
      const items = (e.clipboardData && e.clipboardData.items) || [];
      const imgs = [];
      for (const it of items) if (it.kind === "file" && /^image\//.test(it.type)) { const f = it.getAsFile(); if (f) imgs.push(f); }
      if (imgs.length) { e.preventDefault(); await tplAppendFiles(imgs.map((f, i) => new File([f], `粘贴截图${i + 1}.png`, { type: f.type || "image/png" }))); }
    });
  }
  const clearBtn = $("btnTplClear");
  if (clearBtn) clearBtn.onclick = () => {
    if ($("tplText")) $("tplText").value = "";
    tplSetCount();
    if ($("tplFileStatus")) $("tplFileStatus").textContent = "还没有添加文件";
    if ($("tplOut")) $("tplOut").innerHTML = "";
  };
  const rec = $("btnTplRecognize");
  if (rec) rec.onclick = async () => {
    const text = $("tplText").value.trim();
    if (text.length < 30) { toast("请先上传试卷或粘贴完整原文（至少 30 字）"); return; }
    const engine = $("tplEngine") ? $("tplEngine").value : "ai";
    $("tplOut").innerHTML = `<div class="card"><span class="spin"></span> ${engine === "rule" ? "本地规则" : "AI 智能"}拆解题型与版式中…</div>`;
    const r = await api("/api/paper/recognize-template", POST({ text, name: $("tplName").value, engine }));
    if (r.error) { $("tplOut").innerHTML = `<div class="card err">${esc(r.error)}</div>`; return; }
    tplRenderTemplateResult(r);
  };
  const re = $("btnTplReconstruct");
  if (re) re.onclick = () => doReconstruct();
  tplSetCount();
}
function paperTplPreviewHtml(paper) {
  const m = paper.meta || {};
  const lay = m.layout || {};
  return `<div class="note">${esc(m.title || "")} · ${esc(m.subject || "")} · ${esc(m.stage || "")} · 时长 ${m.duration || 90} 分钟 · ${m.layout?.columns === "double" ? "双栏" : "单栏"} · 密封线：${lay.seal_line ? "有" : "无"} · 答题卡：${lay.answer_card ? "有" : "无"} · 参考答案：${lay.include_answers ? "有" : "无"}</div>`;
}
window.paperTplSheet = () => `<div class="card"><h3>📷 上传原卷 · 扫描还原</h3>
  <p class="note">给老师、学生、家长和备考者：把<b>拍好的试卷照片（可多张连拍）</b>、<b>PDF</b>（扫描版会自动 OCR）、<b>Word(.docx)</b> 或 <b>TXT</b> 传进来，自动提取文字 → 还原成 A4 规范试卷，或拆出题型/分值/版式模板出同款新卷。</p>
  <div class="card tight" style="background:#f0f7ff;border:1px solid #b9dcff">🔒 <b>隐私承诺：</b>文件与原文<b>只在你的浏览器本地解析，并仅用于本次识别；kk-Ai ExamBoost 不保存原文件、不保存原卷原文到云端</b>。只有你主动点「保存模板」时才保存题型/分值/版式，点「保存到试卷库」时才保存还原后的试卷。</div>
  <div class="card tight mt4" id="tplDrop" style="border:2px dashed #9dc6ff;text-align:center;padding:14px;background:#fafcff;cursor:pointer">
    <div style="font-size:15px;font-weight:700">把试卷图片 / PDF / Word / TXT 拖到这里</div>
    <div class="note mt4">也可以点下面按钮选择；支持一次选多张照片或多个文件，按选择顺序自动合并</div>
    <div class="row mt8" style="justify-content:center;flex-wrap:wrap;gap:6px">
      <button class="btn sm" id="btnTplPick">📁 选择文件（可多选）</button>
      <button class="btn sm ghost" id="btnTplCamera">📷 拍照 / 选多张试卷图</button>
    </div>
    <div class="note mt4" id="tplFileStatus">还没有添加文件</div>
  </div>
  <input type="file" id="tplDocs" accept=".pdf,.docx,.txt,.md,image/png,image/jpeg,image/webp,image/bmp" multiple style="display:none"/>
  <input type="file" id="tplCamera" accept="image/*" capture="environment" multiple style="display:none"/>
  <div class="row mt8" style="justify-content:space-between;align-items:center"><label style="margin:0">📝 识别出的文字（可修改，也可直接粘贴）<span id="tplCharCount" class="tag plain">0 字</span></label><button class="btn xs ghost" id="btnTplClear">清空文字</button></div>
  <textarea id="tplText" class="inp mt4" rows="9" placeholder="上传后会自动填充；也可以直接 Ctrl+V 粘贴试卷文字或粘贴截图。例如：&#10;一、选择题（每题3分，共30分）&#10;1. 下列各数中最小的是（ ） A. -3  B. 0  C. 1  D. 2&#10;二、填空题（每题4分，共20分）&#10;11. 计算：2+3=____。"></textarea>
  <div class="grid c2 mt8">
    <div><label>识别引擎</label><select id="tplEngine">
      <option value="ai">🤖 AI 智能（推荐，理解复杂版式）</option>
      <option value="rule">⚡ 本地规则（离线快速，不联网）</option></select></div>
    <div><label>模板名称（保存时用）</label><input id="tplName" class="inp" placeholder="如：七年级期中数学卷"/></div>
  </div>
  <div class="row mt8" style="flex-wrap:wrap;gap:6px">
    <button class="btn" id="btnTplRecognize">🔍 拆解题型与版式</button>
    <button class="btn sec" id="btnTplReconstruct">🧩 一键还原原卷（保留原题）</button>
  </div>
  <div class="note mt4"><b>怎么选：</b>「一键还原原卷」＝把这份卷重新排成漂亮 A4（保留原题，适合打印/重发）；「拆解题型与版式」＝先提取题型、分值、版式，再一键出<b>同款新题卷</b>。AI 引擎更准，但需要已配置大模型；没网/没配置时选「本地规则」也能还原常见试卷。</div>
  <div id="tplOut" class="mt8"></div></div>`;
function syncFtTplInfo() {
  const sel = $("ftTpl"); const box = $("ftTplInfo"); if (!sel || !box) return;
  const tpl = (window.__ftTpls || []).find((t) => t.id === sel.value);
  if (!tpl) { box.innerHTML = `<div class="note">还没有模板。请先到「📷 上传原卷 · 扫描还原」上传一份原卷，点「拆解题型与版式」并保存模板。</div>`; return; }
  const lay = tpl.layout || {};
  box.innerHTML = `<div class="card tight" style="background:#fafcff"><b>${esc(tpl.name)}</b>
    <div class="note">${esc(tpl.title_example || tpl.title_style || "")} · 时长 ${tpl.duration || 90} 分钟 · 满分 ${tpl.total_score || 0} 分 · 密封线：${lay.seal_line ? "有" : "无"} · 排版：${lay.columns === "double" ? "双栏" : "单栏"} · 答题卡：${lay.answer_card ? "有" : "无"} · 参考答案：${lay.include_answers ? "有" : "无"}</div>
    <div class="note mt4">${(tpl.sections || []).map((x) => `${esc(x.section)}（${esc(x.type)} ${x.count}题×${x.score}分${x.note ? "，" + esc(x.note) : ""}）`).join("<br>")}</div>
    <div class="row mt4"><button class="btn xs ghost" id="btnFtDelTpl">🗑 删除此模板</button></div></div>`;
  if ($("ftSeal")) $("ftSeal").checked = lay.seal_line !== false;
  if ($("ftCard")) $("ftCard").checked = !!lay.answer_card;
  if ($("ftAnswers")) $("ftAnswers").checked = lay.include_answers !== false;
  if ($("ftScoreTable")) $("ftScoreTable").checked = lay.score_table !== false;
  if ($("ftColumns")) $("ftColumns").value = lay.columns === "double" ? "double" : "single";
  if ($("ftSubject") && !$("ftSubject").value) $("ftSubject").value = tpl.subject || "";
  const del = $("btnFtDelTpl");
  if (del) del.onclick = async () => {
    if (!confirm("确定删除这个模板？不影响已保存的试卷。")) return;
    const rr = await api("/api/templates/delete", POST({ id: tpl.id }));
    if (!rr.ok) { toast(rr.error || "删除失败"); return; }
    toast("模板已删除");
    const remains = (window.__ftTpls || []).filter((x) => x.id !== tpl.id);
    window.__ftTpls = remains;
    const sel2 = $("ftTpl");
    if (!remains.length) sel2.innerHTML = `<option value="">（还没有模板，先去「上传原卷 · 扫描还原」创建）</option>`;
    else sel2.innerHTML = remains.map((t) => `<option value="${t.id}">${esc(t.name)}（${(t.sections || []).length} 大题 / ${t.total_score || 0} 分）</option>`).join("");
    syncFtTplInfo();
  };
}
window.paperFromTplSheet = async (preselectId) => {
  const r = await api("/api/templates");
  const tpls = r.templates || [];
  window.__ftTpls = tpls;
  let opts = tpls.map((t) => `<option value="${t.id}">${esc(t.name)}（${(t.sections || []).length} 大题 / ${t.total_score || 0} 分）</option>`).join("");
  if (!opts) opts = `<option value="">（还没有模板，先去「📷 上传原卷 · 扫描还原」创建）</option>`;
  const dash = tpls.length ? "" : "disabled";
  return `<div class="card"><h3>🧬 模板同款出新卷</h3>
    <p class="note">按你保存的原卷模板（题型、题量、每题分值、版式）出一套全新试卷。适合老师做同款平行卷、学生做同款模拟测试。</p>
    <div class="row mt4"><label>选择模板</label><select id="ftTpl">${opts}</select></div>
    <div id="ftTplInfo" class="mt4"></div>
    <div class="row mt4"><label>出卷方式</label><select id="ftSource">
      <option value="mixed">🧩 题库优先 + AI 补缺（推荐，最接近原卷且题目够用）</option>
      <option value="bank">📚 纯题库抽取（全部自带答案，最稳妥）</option>
      <option value="ai">🤖 全部 AI 生成（题型更灵活，需要配置大模型）</option>
    </select></div>
    <div class="grid c2 mt4">
      <div><label>试卷标题（可空，自动生成）</label><input id="ftTitle" class="inp" placeholder="如：七年级期中数学·同款模拟卷"/></div>
      <div><label>科目（可空）</label><input id="ftSubject" class="inp" placeholder="如：数学"/></div>
      <div><label>学段（可空）</label><select id="ftStage"><option value="">不限</option><option value="小学">小学</option><option value="初中">初中</option><option value="高中">高中</option><option value="考公考编">考公考编</option><option value="考研">考研</option></select></div>
      <div><label>考查知识点（可空）</label><input id="ftKp" class="inp" placeholder="如：一元一次方程"/></div>
      <div><label>难度（AI 补题用）</label><select id="ftDiff"><option value="">默认</option><option value="易">易</option><option value="中">中</option><option value="难">难</option></select></div>
    </div>
    <div class="card tight mt4"><b style="font-size:13px">🎨 版式（默认沿用模板，可微调）</b>
      <div class="row mt4" style="flex-wrap:wrap;gap:10px">
        <label style="display:flex;gap:4px;align-items:center;margin:0"><input type="checkbox" id="ftSeal" checked> 密封线</label>
        <label style="display:flex;gap:4px;align-items:center;margin:0"><input type="checkbox" id="ftCard"> 选择题答题卡</label>
        <label style="display:flex;gap:4px;align-items:center;margin:0"><input type="checkbox" id="ftAnswers" checked> 附参考答案</label>
        <label style="display:flex;gap:4px;align-items:center;margin:0"><input type="checkbox" id="ftScoreTable" checked> 得分框</label>
        <label style="display:flex;gap:4px;align-items:center;margin:0">选择/填空选项：<select id="ftColumns" class="inp" style="width:auto"><option value="single">单栏</option><option value="double">双栏</option></select></label>
      </div>
    </div>
    <div class="row mt8"><button class="btn" id="btnFtGen" ${dash}>按模板出卷</button></div>
    <div id="ftOut" class="mt8"></div></div>`;
};
function bindFromTplGen() {
  const btn = $("btnFtGen"); if (!btn) return;
  const sel = $("ftTpl");
  if (sel) {
    if (window.__ftPreselect) { sel.value = window.__ftPreselect; window.__ftPreselect = ""; }
    else if (sel.value) { /* keep */ }
    sel.onchange = syncFtTplInfo;
    syncFtTplInfo();
  }
  btn.onclick = async () => {
    const tid = $("ftTpl").value;
    if (!tid) { toast("请先选择模板（没有就先上传原卷创建）"); return; }
    $("ftOut").innerHTML = `<div class="card"><span class="spin"></span> 按模板出卷中（AI 补题约 20-90 秒，请稍候）…</div>`;
    const r = await api("/api/paper/from-template", POST({
      id: tid, source: $("ftSource").value, subject: $("ftSubject") ? $("ftSubject").value : "",
      stage: $("ftStage") ? $("ftStage").value : "", title: $("ftTitle") ? $("ftTitle").value : "",
      knowledge: $("ftKp") ? $("ftKp").value : "", difficulty: $("ftDiff") ? $("ftDiff").value : "",
      seal_line: $("ftSeal") ? $("ftSeal").checked : undefined,
      answer_card: $("ftCard") ? $("ftCard").checked : undefined,
      include_answers: $("ftAnswers") ? $("ftAnswers").checked : undefined,
      score_table: $("ftScoreTable") ? $("ftScoreTable").checked : undefined,
      columns: $("ftColumns") ? $("ftColumns").value : undefined,
    }));
    if (r.error && !r.paper) {
      const miss = (r.missing || []).length ? `<div class="note mt4">缺题情况：${r.missing.map((m) => `${esc(m.section || m.type)} 缺 ${m.need} 题`).join("、")}<br>建议把「出卷方式」改为<b>「题库优先 + AI 补缺」</b>，或减少题量后重试。</div>` : "";
      $("ftOut").innerHTML = `<div class="card err">${esc(r.error)}${miss}</div>`; return;
    }
    if (!r.paper) { $("ftOut").innerHTML = `<div class="card err">出卷失败，请稍后重试</div>`; return; }
    cachePaper(r.paper);
    const warn = (r.warnings || []).length ? `<div class="note mt4" style="color:#b45309">⚠️ ${r.warnings.map(esc).join("；")}</div>` : "";
    $("ftOut").innerHTML = paperResultHtml(r.paper) + warn;
  };
}
window.paperBankSheet = () => `<div class="card"><h3>📚 题库抽取组卷</h3>
  <p class="note">按学段 → 年级 → 科目 → 章节选好范围，再点「智能推荐」自动分配题型和题量。</p>
  <div class="grid c2 mt4">
    <div><label>学段 / 考试</label><select id="pbStage"><option value="">全部</option></select></div>
    <div id="pbGradeWrap"><label>年级</label><select id="pbGrade"><option value="">全部年级</option></select></div>
    <div><label>科目</label><select id="pbSubject"><option value="">全部</option></select></div>
    <div><label>章节 / 单元</label><select id="pbChapter"><option value="">全部章节 / 单元</option></select></div>
  </div>
  <div class="mt8"><label>试卷标题</label><input id="pbTitle" class="inp" value="题库抽取模拟卷"></div>
  <div class="pw-help" id="pbPoolNote">正在读取题库…</div>
  <div class="row mt8"><b style="font-size:13px">📋 组卷蓝图</b><span class="sp"></span>
    <button class="btn xs ghost" id="btnPbSuggest">✨ 智能推荐</button>
    <button class="btn xs ghost" id="btnPbAddRow">＋ 加大题</button></div>
  <div id="pbBpRows" class="mt4"></div>
  <div class="row mt8"><button class="btn" id="btnPbGen">生成试卷</button></div>
  <div id="pbOut" class="mt8"></div></div>`;
window.paperAISheet = () => {
  return `<div class="card"><h3>AI 生成试卷</h3>
  <div class="row mt4"><label>标题</label><input id="paTitle" class="inp" value="月考模拟卷"/></div>
  <div class="row mt4"><label>科目</label><input id="paSubject" class="inp" value="数学"/></div>
  <div class="row mt4"><label>学段</label><select id="paStage"><option value="小学">小学</option><option value="初中">初中</option><option value="高中">高中</option><option value="考公考编">考公考编</option><option value="考研">考研</option><option value="通用">通用</option></select></div>
  <div class="row mt4"><label>年级</label><select id="paGrade"><option value="">不指定年级</option>${GRADE_GROUPS.map((g) => `<optgroup label="${g.label}">` + g.items.map(([v, l]) => `<option value="${v}">${l}</option>`).join("") + `</optgroup>`).join("")}</select></div>
  <div class="row mt4"><label>考查知识点（可选）</label><input id="paKp" class="inp" placeholder="如：配方法、二次函数"/></div>
  <div class="row mt4"><label>难度</label><select id="paDiff"><option value="中">中</option><option value="易">易</option><option value="难">难</option></select></div>
  <div class="row mt8"><button class="btn sec" id="paGen">AI 生成整卷</button></div>
  <div id="paOut" class="mt8"></div></div>`;
};
function paperResultHtml(paper) {
  if (!paper) return "";
  cachePaper(paper);
  const m = paper.meta || {};
  const lsrc = (m.layout && typeof m.layout === "object") ? m.layout : m;
  const lay = {
    columns: lsrc.columns === "double" ? "double" : "single",
    seal_line: lsrc.seal_line !== false,
    answer_card: Boolean(lsrc.answer_card),
    include_answers: lsrc.include_answers !== false,
    answer_space: lsrc.answer_space !== false,
  };
  const count = (paper.sections || []).reduce((n, x) => n + (x.questions || []).length, 0);
  return `<div class="card"><h4>✅ 试卷已生成：${esc(m.title||"")}</h4>
    <div class="note">${esc(m.subject||"")} · ${esc(m.stage||"")} · ${count} 题 · 时长 ${m.duration||90} 分钟 · 来源：${esc(m.source||"")}</div>
    <div class="note mt4">版式：${lay.columns === "double" ? "双栏" : "单栏"} · 密封线：${lay.seal_line ? "有" : "无"} · 答题卡：${lay.answer_card ? "有" : "无"} · 参考答案：${lay.include_answers ? "有" : "无"}</div>
    <div class="row mt8" style="flex-wrap:wrap;gap:6px">
      <button class="btn sm" onclick="downloadPaperWord('${paper.id}')">⬇️ 下载 Word（可编辑）</button>
      <button class="btn sm sec" onclick="openPaperPreview('${paper.id}')">👁 预览版式</button>
      <button class="btn sm ghost" onclick="printPaper('${paper.id}')">🖨️ 打印 / 导出 PDF</button>
      <button class="btn sm ghost" onclick="savePaper('${paper.id}')">💾 保存到试卷库</button>
    </div></div>`;
}
/** 获取可打印 HTML：支持未保存的临时试卷（POST paper，不落库）和已保存试卷 id。 */
async function fetchPaperHtml(target) {
  const supabaseEnabled = window.EXAMBOOST_SUPABASE_DATA_ENABLED === true;
  const isTransient = typeof target === "object" && target && target.id;
  let path, options;
  if (isTransient) {
    path = "/api/paper/render";
    options = { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ paper: target }) };
  } else {
    const pid = String(target || "");
    path = "/api/paper/" + encodeURIComponent(pid) + "?render=1";
    options = {};
  }
  let url, requestOptions;
  if (supabaseEnabled) {
    const accountKey = siteAccountKey();
    if (!accountKey) throw new Error("请先登录主站账号");
    const req = supabaseDataRequest(path, options, accountKey);
    url = req.url; requestOptions = req.options;
  } else {
    url = API_BASE + path;
    requestOptions = Object.assign({}, options, {
      cache: "no-store",
      headers: Object.assign({ "X-EB-Device": EB_DEVICE }, options.headers || {}),
    });
  }
  const res = await fetch(url, requestOptions);
  if (!res.ok) {
    let msg = "试卷打开失败：" + res.status;
    if (res.status === 404) msg = "试卷不存在或已被删除";
    throw new Error(msg);
  }
  return await res.text();
}
window.printPaper = (pid) => openPrintPreview(pid);
window.openPaperPreview = async (pid) => {
  const cached = typeof pid === "string" ? getCachedPaper(pid) : pid;
  const target = cached || pid;
  openSheet(`<div class="card"><h3>👁 打印版式预览</h3>
    <p class="note">下面就是 A4 打印效果。想自己改题、改分值或换格式，点「下载 Word」得到可编辑的 .docx；要直接打印，点「打印 / 导出 PDF」并在打印对话框选「另存为 PDF」。</p>
    <div class="row mb8" style="flex-wrap:wrap;gap:6px">
      <button class="btn sm" id="btnPvWord">⬇️ 下载 Word（可编辑）</button>
      <button class="btn sm sec" id="btnPvPrint">🖨️ 打印 / 导出 PDF</button>
      ${typeof target === "object" ? `<button class="btn sm ghost" id="btnPvSave">💾 保存到试卷库</button>` : ""}
      <button class="btn sm ghost" id="btnPvClose">返回修改</button>
    </div>
    <div id="paperPreviewWrap" style="border:1px solid #dde3ea;border-radius:10px;overflow:hidden;background:#fff;min-height:160px">
      <div class="note" style="padding:16px"><span class="spin"></span> 正在排版预览…</div>
    </div></div>`);
  $("btnPvPrint").onclick = () => openPrintPreview(target);
  if ($("btnPvWord")) $("btnPvWord").onclick = () => downloadPaperWord(target);
  if ($("btnPvClose")) $("btnPvClose").onclick = () => closeSheet();
  if ($("btnPvSave") && typeof target === "object") $("btnPvSave").onclick = () => savePaper(target.id);
  try {
    const html = await fetchPaperHtml(target);
    if ($("paperPreviewWrap")) {
      $("paperPreviewWrap").innerHTML = `<iframe title="试卷打印预览" style="width:100%;height:68vh;border:0;background:#fff" srcdoc="${esc(html)}"></iframe>`;
    }
  } catch (err) {
    if ($("paperPreviewWrap")) $("paperPreviewWrap").innerHTML = `<div class="note" style="padding:16px;color:#b42318">预览加载失败：${esc(err?.message || "网络错误")}</div>`;
  }
};
window.openPrintPreview = async (target) => {
  const cached = typeof target === "string" ? getCachedPaper(target) : target;
  const real = cached || target;
  const printWindow = window.open("", "_blank");
  if (!printWindow) { toast("请允许弹出窗口后重试"); return; }
  printWindow.document.write("<p>正在加载试卷…</p>");
  try {
    const html = await fetchPaperHtml(real);
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
    try { printWindow.focus(); } catch (_) {}
  } catch (error) {
    printWindow.close();
    toast(error?.message || "试卷打开失败");
  }
};
window.savePaper = async (pid) => {
  const paper = getCachedPaper(pid);
  if (!paper) { toast("当前试卷已失效，请重新生成"); return; }
  const r = await api("/api/papers", POST({ paper }));
  toast(r.ok ? "试卷已保存，可在试卷库随时打开" : (r.error || "保存失败"));
  if (r.ok) loadPaperLibrary();
};
let metaCache = null;
api("/api/k12/meta").then(r=>{ metaCache = r; });

/* ============ 批改 2.0 ============ */
let gradeState = null;
const GRADE_SAMPLE = [
  "3 的后面一个数是几？|4|4",
  "解方程 x + 2 = 5|x = 3|x = 3|移项：x = 5 - 2 = 3",
  "下列哪个是质数？A. 4 B. 7 C. 9 D. 10|B|B",
  "计算 1/2 + 1/4|3/4|3/4",
  "为什么天空是蓝色的？|因为海水是蓝色的|太阳光被大气散射，蓝光更容易被散射到人眼",
].join("\n");

async function loadGrade() {
  $("v-grade").innerHTML = `
    <div class="card pw-card">
      <div class="pw-head"><div><span class="pw-eyebrow">智能阅卷</span><h3>✅ 作业 / 试卷批改</h3></div><span class="tag sun">逐题给分 · 错因分析</span></div>
      <p class="note">把学生答案逐题贴进来，或拍照/多张图片 OCR 后整理。系统按你给的标准答案逐题判分、写点评，并汇总错因和薄弱知识点。内容只用于本次批改，不保存到云端。</p>
      <div class="grade-format">
        每行一题，用竖线 <code>|</code> 分隔：<br>
        <code>题目 | 学生答案 | 标准答案 | 解析或评分标准（可选）</code><br>
        填空题可简写为：<code>学生答案 | 标准答案</code>；选择题直接写字母，如 <code>B</code>。
      </div>
      <div class="grade-step"><span class="num">1</span><b>录入学生作答</b><span class="note">支持拍照 / 多图 / 粘贴</span></div>
      <textarea id="gradeInput" class="inp" rows="8" placeholder="每行一题，例如：&#10;3 的后面一个数是几？|4|4&#10;解方程 x + 2 = 5|x = 3|x = 3"></textarea>
      <div class="row mt8" style="flex-wrap:wrap;gap:6px">
        <button class="btn ghost sm" id="btnGradeOcr" type="button">📷 拍照 / 多图 OCR</button>
        <input type="file" id="gradePhoto" accept="image/*" multiple capture="environment" style="display:none"/>
        <button class="btn ghost sm" id="btnGradeSample" type="button">✨ 填入示例</button>
        <button class="btn ghost sm" id="btnGradeClear" type="button">清空</button>
      </div>
      <div class="note mt4" id="gradeStatus"></div>
      <div class="grade-step mt14"><span class="num">2</span><b>批改标准</b><span class="note">按需调整，默认即可</span></div>
      <div class="grade-options">
        <div><label>科目</label><input id="gradeSubject" class="inp" placeholder="如 数学 / 语文 / 英语" value=""></div>
        <div><label>批改严格度</label><select id="gradeStrict" class="inp"><option value="标准" selected>标准（推荐）</option><option value="宽松">宽松（重思路）</option><option value="严格">严格（按标准答案）</option></select></div>
        <div><label>总分</label><input id="gradeTotal" class="inp" type="number" min="1" max="1000" step="1" value="100"></div>
        <div><label>批改引擎</label><select id="gradeEngine" class="inp"><option value="auto" selected>AI 优先（自动回退）</option><option value="rule">仅本地规则（离线）</option></select></div>
      </div>
      <div class="mt8"><label>补充评分标准 / 说明（可选）</label><input id="gradeRubric" class="inp" placeholder="如：计算题按步骤给分，单位漏写扣 1 分"></div>
      <div class="row mt12" style="flex-wrap:wrap;gap:8px">
        <button class="btn lg" id="btnGradeGo" type="button">开始批改</button>
        <span class="note" id="gradeGoNote">逐题给分 + 点评 + 错因归类</span>
      </div>
      <div id="gradeOut" class="mt12"></div>
    </div>`;
  $("btnGradeGo").onclick = runGrade;
  $("btnGradeOcr").onclick = () => $("gradePhoto").click();
  $("btnGradeSample").onclick = () => { $("gradeInput").value = GRADE_SAMPLE; $("gradeStatus").textContent = "已填入示例，可直接点「开始批改」体验"; };
  $("btnGradeClear").onclick = () => { $("gradeInput").value = ""; $("gradeOut").innerHTML = ""; $("gradeStatus").textContent = ""; gradeState = null; };
  $("gradePhoto").onchange = async (e) => {
    const files = Array.from(e.target.files || []); e.target.value = "";
    if (!files.length) return;
    $("gradeStatus").textContent = `正在识别 0/${files.length} 张图片…（首次需下载中文识别包，请稍候）`;
    const chunks = [];
    try {
      for (let i = 0; i < files.length; i++) {
        const t = await imageToText(files[i], ({ stage, text }) => {
          if (text) $("gradeStatus").textContent = `识别第 ${i + 1}/${files.length} 张：${text}`;
        });
        chunks.push(t);
        $("gradeStatus").textContent = `已完成 ${i + 1}/${files.length} 张图片识别…`;
      }
      const area = $("gradeInput");
      area.value = [area.value.trim(), ...chunks].filter(Boolean).join("\n");
      $("gradeStatus").textContent = "OCR 完成：请把内容整理成「题目|学生答案|标准答案」每行一题，再点开始批改";
    } catch (err) {
      $("gradeStatus").textContent = "OCR 失败：" + (err && err.message ? err.message : "请检查网络后重试");
    }
  };
}
function parseGradeLines(raw) {
  const lines = String(raw || "").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  const out = [];
  for (const line of lines) {
    const parts = line.split(line.includes("|") ? "|" : (line.includes("｜") ? "｜" : (line.includes("\t") ? "\t" : "|"))).map((x) => x.trim());
    if (parts.length >= 4) out.push({ question: parts[0] || "", student_answer: parts[1] || "", correct_answer: parts[2] || "", explanation: parts[3] || "", knowledge: parts[4] || "" });
    else if (parts.length === 3) out.push({ question: parts[0] || "", student_answer: parts[1] || "", correct_answer: parts[2] || "", explanation: "", knowledge: "" });
    else if (parts.length === 2) out.push({ question: "", student_answer: parts[0] || "", correct_answer: parts[1] || "", explanation: "", knowledge: "" });
    else out.push({ question: "", student_answer: parts[0] || "", correct_answer: "", explanation: "", knowledge: "" });
  }
  return out;
}
async function runGrade() {
  const raw = ($("gradeInput").value || "").trim();
  if (!raw) { toast("请先录入学生作答"); return; }
  const answers = parseGradeLines(raw).map((x, i) => ({ ...x, no: i + 1 }));
  if (!answers.some((x) => x.student_answer || x.correct_answer)) { toast("没有识别到有效答案，请检查每行格式"); return; }
  const missingCorrect = answers.filter((x) => !x.correct_answer).length;
  if (missingCorrect === answers.length) { toast("请至少填写每行的标准答案（题目|学生答案|标准答案）"); return; }
  const btn = $("btnGradeGo"); if (btn) { btn.disabled = true; btn.textContent = "批改中…"; }
  $("gradeOut").innerHTML = `<div class="card"><span class="spin"></span> 正在逐题批改，请稍候…（AI 优先，不可用会自动切换本地规则）</div>`;
  let r;
  try {
    r = await api("/api/ai/grade", POST({
      answers, engine: $("gradeEngine")?.value || "auto",
      strictness: $("gradeStrict")?.value || "标准",
      subject: $("gradeSubject")?.value.trim() || "综合",
      total_score: parseFloat($("gradeTotal")?.value) || 100,
      rubric: $("gradeRubric")?.value.trim() || "",
    }));
  } catch (err) { r = { error: err && err.message ? err.message : "网络异常" }; }
  if (btn) { btn.disabled = false; btn.textContent = "开始批改"; }
  if (!r || r.error) {
    $("gradeOut").innerHTML = `<div class="card err"><b>批改失败</b><div class="note mt4">${esc(r && r.error || "请稍后重试")}</div>
      <button class="btn sm ghost mt8" type="button" onclick="runGrade()">重新批改</button></div>`;
    return;
  }
  gradeState = {
    engine: r.engine || "rule", provider: r.provider || "", fallback_reason: r.fallback_reason || "",
    disclaimer: r.disclaimer || "", summary: r.summary || "",
    results: (r.results || []).map((x) => ({ ...x, addedMistake: false })),
    subject: $("gradeSubject")?.value.trim() || "综合",
  };
  renderGradeOut();
  setTimeout(() => $("gradeOut")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
}
function gradeCalcStats(results) {
  const max = results.reduce((s, x) => s + Number(x.max_score || 0), 0);
  const got = results.reduce((s, x) => s + Number(x.score || 0), 0);
  const correct = results.filter((x) => x.correct === true).length;
  const partial = results.filter((x) => x.correct === false && Number(x.partial || 0) > 0).length;
  const blank = results.filter((x) => !String(x.student_answer || "").trim()).length;
  const errors = {}, weak = {};
  results.forEach((x) => {
    if (x.correct === true) return;
    const et = x.error_type || "其他"; errors[et] = (errors[et] || 0) + 1;
    if (x.knowledge) weak[x.knowledge] = (weak[x.knowledge] || 0) + 1;
  });
  const byError = Object.entries(errors).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const weakList = Object.entries(weak).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 6);
  return { max: Math.round(max * 10) / 10, got: Math.round(got * 10) / 10, accuracy: max ? Math.round(got / max * 1000) / 10 : 0,
    correct, partial, wrong: results.length - correct, pureWrong: results.length - correct - partial - blank, blank, byError, weakList };
}
function gradeRecalcTotal() {
  if (!gradeState) return;
  for (const x of gradeState.results) x.score = Math.round((Number(x.max_score) || 0) * Math.max(0, Math.min(100, Number(x.partial) || 0)) / 100 * 10) / 10;
}
function renderGradeOut() {
  const box = $("gradeOut");
  if (!box || !gradeState) return;
  gradeRecalcTotal();
  const st = gradeCalcStats(gradeState.results);
  const engineTxt = gradeState.engine === "ai" ? "AI 智能批改" : "本地规则批改";
  const engineCls = gradeState.engine === "ai" ? "ai" : "rule";
  const rows = gradeState.results.map((x, i) => {
    const partial = Number(x.partial || 0);
    const cls = x.correct === true ? "ok" : (partial > 0 ? "partial" : (x.correct === null ? "" : "wrong"));
    const statusTxt = x.correct === true ? "答对" : (partial > 0 ? "部分对" : (x.correct === null ? "待人工复核" : "答错"));
    const statusCls = x.correct === true ? "ok" : (partial > 0 ? "sun" : (x.correct === null ? "plain" : "coral"));
    const stuCls = x.correct === true ? "ok" : (partial > 0 ? "" : "wrong");
    return `<div class="grade-result-card ${cls}">
      <div class="grade-q-head">
        <span class="tag ${statusCls}">第 ${x.no} 题 · ${statusTxt}</span>
        ${x.knowledge ? `<span class="tag ok">${esc(x.knowledge)}</span>` : ""}
        ${x.error_type && x.correct !== true ? `<span class="tag coral">${esc(x.error_type)}</span>` : ""}
        <span class="grade-q-score">${Number(x.score || 0)} <small style="font-size:11px;color:var(--mu);font-weight:500">/ ${x.max_score}</small></span>
      </div>
      ${x.question ? `<div class="q mt6">${esc(x.question)}</div>` : ""}
      <div class="grade-answer-grid">
        <div class="grade-answer-box stu ${stuCls}"><span>学生答案</span>${esc(x.student_answer || "（未作答）")}</div>
        <div class="grade-answer-box"><span>标准答案</span>${esc(x.correct_answer || "—")}</div>
      </div>
      ${x.comment ? `<div class="grade-comment"><b>点评：</b>${esc(x.comment)}</div>` : ""}
      ${x.suggestion ? `<div class="grade-comment sug">💡 ${esc(x.suggestion)}</div>` : ""}
      <div class="grade-actions">
        <span class="lbl">老师改判：</span>
        <button class="grade-judge ${x.correct === true ? "on ok" : ""}" type="button" onclick="gradeJudge(${i},'ok')">对</button>
        <button class="grade-judge ${x.correct === false && partial > 0 ? "on partial" : ""}" type="button" onclick="gradeJudge(${i},'partial')">半对</button>
        <button class="grade-judge ${x.correct === false && partial <= 0 ? "on wrong" : ""}" type="button" onclick="gradeJudge(${i},'wrong')">错</button>
        <label class="grade-score-edit">得分 <input type="number" min="0" max="${Number(x.max_score) || 0}" step="0.5" value="${Number(x.score || 0)}" onchange="gradeSetScore(${i}, this.value)"> / ${Number(x.max_score) || 0}</label>
        <span class="sp" style="flex:1"></span>
        <button class="btn xs ${x.addedMistake ? "ghost" : "sec"}" type="button" onclick="addGradeMistake(${i})" ${x.addedMistake ? "disabled" : ""}>${x.addedMistake ? "✓ 已加入错题本" : "＋ 加入错题本"}</button>
      </div>
    </div>`;
  }).join("");
  const errorHtml = st.byError.length
    ? st.byError.map(([k, v]) => `<span class="tag coral">${esc(k)} × ${v}</span>`).join("")
    : `<span class="tag ok">没有明显错题</span>`;
  const weakHtml = st.weakList.length
    ? st.weakList.map(([k, v]) => `<span class="tag sun">${esc(k)}${v > 1 ? ` × ${v}` : ""}</span>`).join("")
    : `<span class="note">暂无薄弱知识点</span>`;
  box.innerHTML = `
    <div class="card grade-summary">
      <div class="grade-summary-top">
        <div class="grade-big-score"><b>${st.got}</b><span>/ ${st.max} 分</span></div>
        <div style="flex:1;min-width:160px">
          <div class="row" style="gap:6px;flex-wrap:wrap"><b style="font-size:14px">得分率 ${st.accuracy}%</b>
            <span class="grade-engine-badge ${engineCls}">${engineTxt}</span>
            ${gradeState.fallback_reason ? `<span class="grade-engine-badge rule">已自动回退</span>` : ""}</div>
          <div class="note mt4">${esc(gradeState.summary || "已完成逐题批改。")}</div>
        </div>
      </div>
      ${gradeState.fallback_reason ? `<div class="note mt6" style="color:var(--sun-ink)">提示：${esc(gradeState.fallback_reason)}</div>` : ""}
      <div class="exam-metrics">
        <div class="exam-metric"><b style="color:var(--ok)">${st.correct}</b><span>答对</span></div>
        <div class="exam-metric"><b style="color:var(--sun-ink)">${st.partial}</b><span>部分对</span></div>
        <div class="exam-metric"><b style="color:var(--coral)">${st.pureWrong}</b><span>答错</span></div>
        <div class="exam-metric"><b>${st.blank}</b><span>未作答</span></div>
      </div>
      <div class="exam-breakdown mt12">
        <div class="grade-panel"><h4>错因分布</h4><div class="chip-row">${errorHtml}</div></div>
        <div class="grade-panel"><h4>薄弱知识点</h4><div class="chip-row">${weakHtml}</div></div>
      </div>
      <div class="grade-total-bar">
        <button class="btn sm" type="button" id="btnGradeAddWrongAll">＋ 错题全部加入错题本</button>
        <button class="btn sm sec" type="button" id="btnGradePrint">🖨 导出/打印批改报告</button>
        <button class="btn sm ghost" type="button" id="btnGradeCopy">📋 复制评语</button>
      </div>
      <div class="note mt6">${esc(gradeState.disclaimer || "批改结果仅供学习参考，重要考试请以老师评分标准为准。")}</div>
    </div>
    ${rows}
    <div class="card"><div class="row"><span class="note">共 ${gradeState.results.length} 题 · 可点每题下方「对 / 半对 / 错」改判，总分与统计会实时重算。</span>
      <span class="sp"></span><button class="btn sm ghost" type="button" onclick="gradeReset()">重新批改</button></div></div>`;
  $("btnGradeAddWrongAll").onclick = addAllGradeMistakes;
  $("btnGradePrint").onclick = printGradeReport;
  $("btnGradeCopy").onclick = copyGradeSummary;
}
window.gradeJudge = (i, verdict) => {
  const x = gradeState && gradeState.results[i];
  if (!x) return;
  if (verdict === "ok") { x.correct = true; x.partial = 100; x.comment = "老师改判：答对"; x.suggestion = ""; x.error_type = "其他"; }
  else if (verdict === "partial") { x.correct = false; x.partial = Number(x.partial) > 0 && Number(x.partial) < 100 ? x.partial : 50; x.comment = x.comment || "老师改判：部分正确"; }
  else { x.correct = false; x.partial = 0; x.comment = "老师改判：答错，请对照标准答案订正"; x.suggestion = x.suggestion || "把标准答案拆成要点，逐点核对自己漏掉或写错的部分"; }
  renderGradeOut();
};
window.gradeSetScore = (i, raw) => {
  const x = gradeState && gradeState.results[i];
  if (!x) return;
  const max = Number(x.max_score) || 0;
  const val = Math.max(0, Math.min(max, Math.round((Number(raw) || 0) * 10) / 10));
  x.score = val;
  x.partial = max > 0 ? Math.round(val / max * 1000) / 10 : 0;
  if (x.partial >= 99.5) { x.correct = true; x.partial = 100; x.error_type = "其他"; x.comment = "老师改判：答对"; x.suggestion = ""; }
  else if (val <= 0) { x.correct = false; x.partial = 0; x.error_type = x.error_type || "其他"; x.comment = "老师改判：答错，请对照标准答案订正"; }
  else { x.correct = false; if (x.error_type === "其他" || !x.error_type) x.error_type = "其他"; if (!x.comment) x.comment = "老师改判：部分正确"; }
  renderGradeOut();
  toast(`第 ${x.no} 题已改为 ${val} / ${max} 分`);
};
window.gradeReset = () => {
  if ($("gradeOut")) $("gradeOut").innerHTML = "";
  gradeState = null;
  if ($("gradeInput")) $("gradeInput").focus();
};
async function addGradeMistakeToBook(x) {
  if (!x) return false;
  const r = await api("/api/mistakes", POST({
    question: x.question || `批改第 ${x.no} 题：${x.student_answer || "未作答"}`,
    answer: x.student_answer || "",
    correct_answer: x.correct_answer || "",
    explanation: [x.comment, x.suggestion].filter(Boolean).join(" "),
    reason: x.error_type || "作业批改",
    subject: gradeState?.subject || "综合",
    knowledge: x.knowledge || "",
    stage: "", options: [],
  }));
  if (r && r.error) { toast(r.error); return false; }
  return true;
}
window.addGradeMistake = async (i) => {
  const x = gradeState && gradeState.results[i];
  if (!x || x.addedMistake) return;
  if (await addGradeMistakeToBook(x)) {
    x.addedMistake = true; renderGradeOut(); toast(`第 ${x.no} 题已加入错题本`);
  }
};
async function addAllGradeMistakes() {
  if (!gradeState) return;
  const targets = gradeState.results.filter((x) => x.correct !== true && !x.addedMistake);
  if (!targets.length) { toast("没有需要加入的错题"); return; }
  let n = 0;
  for (const x of targets) { if (await addGradeMistakeToBook(x)) { x.addedMistake = true; n++; } }
  renderGradeOut();
  toast(n ? `已把 ${n} 道错题加入错题本` : "加入失败，请重试");
}
function gradeReportHtml() {
  if (!gradeState) return "";
  gradeRecalcTotal();
  const st = gradeCalcStats(gradeState.results);
  const items = gradeState.results.map((x) => `
    <div class="it ${x.correct === true ? "ok" : "wrong"}">
      <div class="hd"><b>第 ${x.no} 题 · ${x.correct === true ? "答对" : (Number(x.partial) > 0 ? "部分对" : "答错")}</b> <span>${x.score} / ${x.max_score} 分</span></div>
      ${x.question ? `<div class="q">${esc(x.question)}</div>` : ""}
      <div class="ans">学生：${esc(x.student_answer || "未作答")}　｜　标准：${esc(x.correct_answer || "—")}</div>
      ${x.comment ? `<div>点评：${esc(x.comment)}${x.suggestion ? "；" + esc(x.suggestion) : ""}</div>` : ""}
      ${x.knowledge || x.error_type ? `<div class="tag">${esc([x.knowledge, x.error_type].filter(Boolean).join(" · "))}</div>` : ""}
    </div>`).join("");
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>批改报告</title><style>
    body{font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:#22312c;padding:28px;line-height:1.65;max-width:820px;margin:auto}
    h1{font-size:21px;margin:0 0 4px}.meta{color:#68766f;font-size:12px}.sum{background:#f6f2e8;border-radius:12px;padding:14px;margin:14px 0}
    .big{font-size:30px;font-weight:800;color:#0f766e}.it{border:1px solid #e8e0d1;border-left:4px solid #df5a54;border-radius:10px;padding:10px 12px;margin:9px 0;page-break-inside:avoid}
    .it.ok{border-left-color:#1d9467}.hd{display:flex;justify-content:space-between;font-size:13px}.q{font-weight:600;margin:4px 0}
    .ans{font-size:12.5px;background:#f6f2e8;border-radius:6px;padding:5px 7px;margin:4px 0}.tag{font-size:11px;color:#68766f;margin-top:3px}
    @media print{body{padding:0}}
  </style></head><body>
    <h1>${esc(gradeState.subject)} 作业 / 试卷批改报告</h1>
    <div class="meta">${new Date().toLocaleString("zh-CN")} · ${gradeState.engine === "ai" ? "AI 智能批改" : "本地规则批改"} · 仅供学习参考</div>
    <div class="sum"><span class="big">${st.got} / ${st.max} 分</span>（得分率 ${st.accuracy}%）<br>
      答对 ${st.correct} 题 · 部分对 ${st.partial} 题 · 答错 ${st.pureWrong} 题 · 未作答 ${st.blank} 题<br>
      ${gradeState.summary ? esc(gradeState.summary) : ""}<br>
      错因：${st.byError.map(([k, v]) => esc(k) + " × " + v).join("、") || "无"}<br>
      薄弱知识点：${st.weakList.map(([k, v]) => esc(k)).join("、") || "无"}</div>
    ${items}</body></html>`;
}
function printGradeReport() {
  const html = gradeReportHtml();
  if (!html) return;
  const w = window.open("", "_blank");
  if (!w) { downloadHtml(html, "批改报告.html"); toast("弹窗被拦截，已下载批改报告"); return; }
  w.document.open(); w.document.write(html); w.document.close();
  setTimeout(() => { try { w.focus(); w.print(); } catch (_) {} }, 300);
}
async function copyGradeSummary() {
  if (!gradeState) return;
  gradeRecalcTotal();
  const st = gradeCalcStats(gradeState.results);
  const text = `${gradeState.subject} 批改结果：${st.got}/${st.max} 分（得分率 ${st.accuracy}%），答对 ${st.correct} 题，部分对 ${st.partial} 题，答错 ${st.pureWrong} 题。${gradeState.summary || ""}`;
  try { await navigator.clipboard.writeText(text); toast("评语已复制"); }
  catch (_) { toast("复制失败，请手动选择文本"); }
}

/* ============ 学情报告（学生版 / 家长版） ============ */
let reportRole = "student";
async function loadReport() {
  const [r, s, mk] = await Promise.all([
    api("/api/report?role=" + reportRole),
    api("/api/stats"),
    api("/api/mistakes"),
    api("/api/knowledge"),
  ]);
  const mistakes = (mk && mk.mistakes) || [];
  const rev = { total_cards: r.total_cards || 0 };
  const lv = levelInfo(s);
  const days = last14Days();
  const byDay = s.by_day || {};
  const vals = days.map((d) => (byDay[d] && byDay[d].total) || 0);
  const labels = days.map((d) => d.slice(5));
  const hasTrend = vals.some((v) => v > 0);
  const trendSvg = chartSvg(vals, labels, { height: 150 });
  const subjBars = (r.subjects || []).map((x) => hBar(x.name, x.accuracy, `${x.accuracy}% · ${x.total} 题`)).join("");
  const reasonMap = {};
  mistakes.forEach((m) => { const k = m.reason || "未分类"; reasonMap[k] = (reasonMap[k] || 0) + 1; });
  const reasonRows = Object.entries(reasonMap).sort((a, b) => b[1] - a[1]);
  const reasonMax = Math.max(1, ...reasonRows.map((x) => x[1]));
  const reasonBars = reasonRows.length
    ? reasonRows.map(([k, v]) => hBar(k, v / reasonMax * 100, `${v} 题`)).join("")
    : '<div class="note">还没有错题记录，做几题就能看到错因分布。</div>';
  const ach = buildAchievements(s, rev, mistakes);
  const unlocked = ach.filter((a) => a.ok).length;
  const body = reportRole === "parent"
    ? (r.parent_brief || []).map((t) => `<div class="card tight mt4">👉 ${esc(t)}</div>`).join("")
    : (r.student_tips || []).map((t) => `<div class="card tight mt4">💡 ${esc(t)}</div>`).join("");
  const weak = r.weak_points && r.weak_points.length
    ? `<div class="card mt8"><h4>⚡ 薄弱知识点</h4>` + r.weak_points.map((w) => `<span class="tag r">${esc(w.name)} · ${w.mastery}%</span> `).join("") + `</div>` : "";
  const nextSteps = r.next_steps || [];
  const nextHtml = nextSteps.length ? `<div class="card"><h3>🧭 下一步先做什么？<span class="sp"></span><span class="note">按学习科学排好优先级</span></h3>
    ${nextSteps.map((n) => `<div class="card tight mt4"><div class="row nowrap">
      <div style="flex:1"><b>${esc(n.icon || "👉")} ${esc(n.title)}</b><div class="note">${esc(n.detail)}</div></div>
      <button class="btn sm" type="button" onclick="runReportAction('${esc(n.action)}')">${esc(n.cta || "去做")}</button></div></div>`).join("")}</div>` : "";
  const mastery = r.mastery_map || [];
  const mSum = r.mastery_summary || {};
  const masteryHtml = mastery.length ? `<div class="card"><h3>🗺 掌握度地图<span class="sp"></span><span class="note">贝叶斯知识追踪（BKT）动态估算</span></h3>
    <div class="row mt4"><span class="tag ok">掌握 ${mSum["掌握"] || 0}</span><span class="tag plain">巩固 ${mSum["巩固"] || 0}</span><span class="tag warn">初识 ${mSum["初识"] || 0}</span><span class="tag plain">未开始 ${mSum["未开始"] || 0}</span></div>
    ${mastery.slice(0, 20).map((m) => `<div class="mt8"><div class="row"><b>${esc(m.name)}</b><span class="sp"></span><span class="tag ${m.level === "掌握" ? "ok" : m.level === "初识" ? "warn" : "plain"}">${esc(m.level)} · ${m.mastery}%</span></div><div class="qprog mt4"><i style="width:${m.mastery}%"></i></div></div>`).join("")}
    <div class="note mt8">规则：≥80% 记为「掌握」，60–79% 为「巩固」，低于 60% 为「初识」。优先补「初识」里的科目，再巩固 60–79% 的科目。</div></div>` : "";
  $("v-report").innerHTML = `
    <div class="card hero-card">
      <div class="row nowrap">
        <div class="hero-avatar">Lv.${lv.level}</div>
        <div style="flex:1">
          <h3>${esc(lv.title)} · 学情报告</h3>
          <div class="note">再答 ${Math.max(0, lv.need - lv.cur)} 题升到 Lv.${lv.level + 1}（当前经验 ${lv.cur}/${lv.need}）</div>
          <div class="qprog mt8"><i style="width:${lv.pct}%"></i></div>
        </div>
        <button class="btn xs ghost" onclick="exportReportCard()">导出报告</button>
      </div>
      <div class="grid c4 mt8">
        <div class="stat"><div class="n">${r.total_answered || 0}</div><div class="l">已答题</div></div>
        <div class="stat"><div class="n">${r.accuracy || 0}%</div><div class="l">正确率</div></div>
        <div class="stat"><div class="n">${r.open_mistakes || 0}</div><div class="l">待消灭错题</div></div>
        <div class="stat"><div class="n">${r.due_reviews || 0}</div><div class="l">到期待复习</div></div>
      </div>
    </div>
    ${nextHtml}
    ${masteryHtml}
    <div class="card">
      <div class="row">
        <button class="btn sm ${reportRole === "student" ? "" : "ghost"}" id="btnRepStu">🧑 学生版</button>
        <button class="btn sm ${reportRole === "parent" ? "" : "ghost"}" id="btnRepPar">👨‍👩‍👧 家长版</button>
        <span class="sp"></span><span class="note">累计打卡 ${r.checkin_days || 0} 天 · 保存试卷 ${r.papers_saved || 0} 份</span>
      </div>
      <div class="mt8"><h4>${reportRole === "parent" ? "给家长的辅导建议" : "给学生的学习建议"}</h4>${body}</div>
    </div>
    <div class="card"><h3>📈 近 14 天答题量</h3>
      ${hasTrend ? `<div class="chart-wrap">${trendSvg}</div>` : '<div class="empty"><div class="big">📈</div>还没有答题数据，先去刷几题吧</div>'}
    </div>
    <div class="card"><h3>📚 各科目正确率</h3>${subjBars || '<div class="note">还没有分科目数据</div>'}${weak}</div>
    <div class="card"><h3>🧯 错因分布</h3>${reasonBars}</div>
    <div class="card"><h3>🏅 成就墙<span class="sp"></span><span class="tag ok">已解锁 ${unlocked} / ${ach.length}</span></h3>
      <div class="ach-grid">${ach.map((a) => `<div class="ach ${a.ok ? "ok" : ""}">
        <div class="ach-i">${a.i}</div><div class="ach-n">${esc(a.name)}</div><div class="ach-d">${esc(a.desc)}</div>
        <div class="qprog"><i style="width:${Math.round((a.p || 0) * 100)}%"></i></div></div>`).join("")}</div>
    </div>
    <div class="note mt8">报告基于当前账号学习数据自动生成，生成时间：${esc(r.generated || "")}</div>`;
  $("btnRepStu").onclick = () => { reportRole = "student"; loadReport(); };
  $("btnRepPar").onclick = () => { reportRole = "parent"; loadReport(); };
  window.__lastReport = r;
}
window.runReportAction = async (action) => {
  if (action === "review") { go("review"); return; }
  if (action === "mistakes") { go("mistakes"); return; }
  go("practice");
  pf.mode = action === "practice_weak" ? "weak" : action === "practice_interleave" ? "interleave" : "random";
  if (typeof renderPfControls === "function") renderPfControls();
  await startPracticeFromWizard();
};
window.exportReportCard = () => {
  const r = window.__lastReport;
  if (!r) return;
  const lines = [
    `# kk-Ai ExamBoost 学情报告（${reportRole === "parent" ? "家长版" : "学生版"}）`,
    `生成时间：${r.generated || ""}`,
    ``,
    `- 已答题：${r.total_answered || 0}`,
    `- 正确率：${r.accuracy || 0}%`,
    `- 待消灭错题：${r.open_mistakes || 0}`,
    `- 到期复习：${r.due_reviews || 0}`,
    `- 累计打卡：${r.checkin_days || 0} 天`,
    ``,
    `## 建议`,
    ...(reportRole === "parent" ? (r.parent_brief || []) : (r.student_tips || [])).map((t) => `- ${t}`),
    ``,
    `## 各科目正确率`,
    ...(r.subjects || []).map((x) => `- ${x.name}：${x.accuracy}%（${x.total} 题）`),
  ];
  const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = `学情报告-${todayStr()}.md`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};

/* ============ 插件市场 ============ */
async function loadMarket() {
  const r = await api("/api/market");
  window.__marketPlugins = r.plugins || [];
  let html = `<div class="card"><h3>🧩 插件市场</h3>
  <p class="note">小白友好：点击「安装」按分步指引把能力投喂到 kk-Ai ExamBoost / 任意 AI / 技能中。</p>
  <div class="grid c2" id="marketList"></div></div>`;
  $("v-market").innerHTML = html;
  const box = $("marketList");
  for (const pl of window.__marketPlugins) {
    box.innerHTML += `<div class="card tight mt4"><div style="font-weight:600">${esc(pl.name)}${pl.installed ? ' <span class="tag ok">已安装</span>' : ""}</div>
      <div class="note">${esc(pl.desc)}</div>
      <div class="row mt4"><button class="btn sm sec" onclick="installMarket('${esc(pl.id)}')">安装</button>
      <button class="btn sm ghost" onclick="viewMarketDetail('${esc(pl.id)}')">查看</button></div></div>`;
  }
};
window.installMarket = (id) => { toast("安装指引：按步骤操作即可启用"); viewMarketDetail(id); };
window.viewMarketDetail = (id) => {
  const pl = (window.__marketPlugins || []).find((x) => x.id === id);
  if (!pl) { openSheet(`<div class="card"><h3>插件不存在</h3><div class="row mt8"><button class="btn sm" onclick="closeSheet()">关闭</button></div></div>`); return; }
  const cat = { model: "模型接入", resource: "学习资源", tool: "效率工具", data: "知识数据" }[pl.category] || "插件";
  const steps = (pl.steps || []).map((st, i) => `<div class="kv"><div>${i + 1}. ${esc(st)}</div></div>`).join("");
  openSheet(`<div class="card"><h3>${esc(pl.name)}</h3>
    <div class="row mt4"><span class="tag plain">${esc(cat)}</span>${pl.installed ? '<span class="tag ok">已安装</span>' : '<span class="tag">未安装</span>'}</div>
    <div class="note mt8">${esc(pl.desc || "")}</div>
    <h4 class="mt8">启用步骤</h4>${steps || '<div class="note">暂无步骤说明</div>'}
    <div class="row mt8"><button class="btn sm" onclick="closeSheet()">关闭</button></div></div>`);
};

async function loadHub() {
  hubData = await api("/api/sources/hub");
  const rec = hubData.recommended || [];
  $("hubRecommended").innerHTML = rec.length
    ? rec.map((s) => sourceCard(s)).join("")
    : '<div class="note">还没设置目标。设置后这里会按你的考试推荐官方源。</div>';
  $("hubOfficial").innerHTML = (hubData.official || []).map((s) => sourceCard(s)).join("");
  loadHubFavs();
  loadOpenResources();
}
async function loadOpenResources() {
  let box = $("openResBox");
  if (!box) {
    const host = $("v-sources");
    const card = document.createElement("div");
    card.className = "card";
    card.innerHTML = `<h3>🌍 开源学习资源与开放检索（全人群·免费）</h3>
      <p class="note">精选全球与国内优质开放资源，覆盖 K12 / 考公 / 考研 / 自学。标「已内置数据」的可直接在本工具刷；标「已应用」的是本工具功能背后的学习科学方法；其余点链接自行学习。所有内容均遵守各自许可，仅非商业学习使用。</p>
      <div class="row mt8"><input id="resSearchInput" placeholder="输入知识点 / 书名 / 论文关键词，如：分数、光合作用、间隔重复" style="flex:1"><button class="btn sm" id="resSearchBtn" type="button">🔎 找开放资源</button></div>
      <div class="note mt4">一次同时生成 OpenStax、LibreTexts、PhET、OER Commons、国家智慧教育平台、OpenAlex、Semantic Scholar、arXiv 等平台的一键搜索入口，并显示 OpenAlex 开放学术实时结果。</div>
      <div id="resSearchOut" class="mt8"></div>
      <div id="openResBox" class="mt8"></div>`;
    host.appendChild(card);
    box = $("openResBox");
    $("resSearchBtn").onclick = runResourceSearch;
    $("resSearchInput").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); runResourceSearch(); } });
  }
  const r = await api("/api/open-resources");
  const all = r.resources || [];
  const integrated = all.filter((x) => x.integrated);
  const rest = all.filter((x) => !x.integrated);
  const groups = {};
  for (const x of rest) { (groups[x.group || "其他"] = groups[x.group || "其他"] || []).push(x); }
  const countLine = `<div class="row mt8"><span class="tag plain">共 ${all.length} 个来源</span><span class="tag ok">已内置数据 ${integrated.length} 个</span><span class="tag plain">已应用方法 ${all.filter((x) => x.applied).length} 项</span><span class="tag plain">可一键检索 ${all.filter((x) => x.search_url).length} 个平台</span></div>`;
  const resCard = (x) => {
    const badge = x.integrated ? '<span class="tag g">已内置数据</span>'
      : x.applied ? '<span class="tag warn">已应用</span>' : '<span class="tag plain">入口</span>';
    return `<div class="kv"><div><b>${esc(x.name)}</b> ${badge}
      <div class="note">${esc(x.desc || "")}</div>
      <div class="note">许可：${esc(x.license || "见原站")}</div></div>
      <a class="btn xs" href="${esc(x.url)}" target="_blank" rel="noopener">打开</a></div>`;
  };
  let html = countLine;
  if (integrated.length) {
    html += `<h4 style="margin:12px 0 4px">✅ 已内置数据（无需联网，直接在「练」页刷）</h4>` + integrated.map(resCard).join("");
  }
  for (const g of Object.keys(groups)) {
    html += `<h4 style="margin:12px 0 4px">${esc(g)}<span class="note"> · ${groups[g].length} 个</span></h4>` + groups[g].map(resCard).join("");
  }
  box.innerHTML = html || '<div class="note">暂无资源</div>';
}

async function runResourceSearch() {
  const q = ($("resSearchInput") && $("resSearchInput").value || "").trim();
  const out = $("resSearchOut");
  if (!out) return;
  if (!q) { toast("先输入关键词，如：分数、光合作用、间隔重复"); return; }
  out.innerHTML = `<div class="note">正在检索开放资源…</div>`;
  const d = await api("/api/open-resources/search?q=" + encodeURIComponent(q));
  if (!d || d.error) { out.innerHTML = `<div class="note">检索失败：${esc((d && d.error) || "网络错误")}</div>`; return; }
  let h = `<div class="card tight"><b>🔎 正在为「${esc(q)}」找开放资源</b>`;
  const byGroup = {};
  for (const l of (d.links || [])) { (byGroup[l.group || "其他"] = byGroup[l.group || "其他"] || []).push(l); }
  for (const g of Object.keys(byGroup)) {
    h += `<div class="note mt8"><b>${esc(g)}</b></div><div class="row" style="gap:6px;flex-wrap:wrap">` +
      byGroup[g].map((l) => `<a class="btn xs sec" href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.name)} ↗</a>`).join("") + `</div>`;
  }
  h += `</div>`;
  if (d.live && d.live.length) {
    h += `<div class="card tight mt8"><b>📑 OpenAlex 实时学术结果</b><span class="note"> · 免费开放图谱</span>`;
    for (const it of d.live) {
      const meta = [(it.authors || []).join("、"), it.year, it.source, it.cited_by ? `被引 ${it.cited_by}` : ""].filter(Boolean).join(" · ");
      h += `<div class="kv"><div><b>${esc(it.title || "未命名")}</b> ${it.is_oa ? '<span class="tag ok">开放获取</span>' : '<span class="tag plain">可能有付费墙</span>'}
        <div class="note">${esc(meta)}</div></div>
        ${it.url ? `<a class="btn xs" href="${esc(it.url)}" target="_blank" rel="noopener">打开</a>` : ""}</div>`;
    }
    h += `</div>`;
  } else {
    h += `<div class="note mt4">暂未获取到 OpenAlex 实时结果（网络不可用时会自动降级）；可以点上面的学术平台入口继续搜索。</div>`;
  }
  out.innerHTML = h;
}
function sourceCard(s) {
  const verified = s.verified === true ? '<span class="tag ok">实测可达</span>'
    : s.verified === false ? '<span class="tag err">当前打不开</span>' : '<span class="tag plain">未测</span>';
  const when = s.checked ? `<span class="note"> · 测于 ${esc(s.checked)}</span>` : "";
  return `<div class="kv"><div><b>${esc(s.name)}</b> ${verified}${when}
    <div class="note">${esc(s.exam||"")} · ${esc(s.provides||"")}</div>
    <div class="note mono" style="word-break:break-all">${esc(s.url)}</div></div>
    ${s.url ? `<a class="btn xs" href="${esc(s.url)}" target="_blank" rel="noopener">打开</a>` : ""}</div>`;
}
function renderHubSearch() {
  const kw = $("hubKw").value.trim();
  if (!kw) { toast("输入关键词"); return; }
  const links = (hubData.search || []).filter((s) => s.base).map((s) => {
    const url = s.base + encodeURIComponent(s.tpl.replace("{kw}", kw));
    return `<a class="btn sm sec" style="display:inline-block;margin:4px 6px 0 0" href="${url}" target="_blank" rel="noopener">${esc(s.name)} ↗</a>`;
  }).join("");
  $("hubSearchLinks").innerHTML = links;
  $("hubSearchNote").textContent = `已生成「${kw}」的检索入口，点开后请核对来源可靠性。`;
}
async function loadHubFavs() {
  const d = await api("/api/pan-search");
  const favs = d.favorites || [];
  $("panFavList").innerHTML = favs.length
    ? favs.map((f) => `<div class="kv"><div><b>${esc(f.title)}</b><div class="note mono">${esc(f.url)}</div></div>
        <a class="btn xs" href="${esc(f.url)}" target="_blank" rel="noopener">打开</a></div>`).join("")
    : '<div class="note">还没有收藏。找到好资料可存这里。</div>';
}

/* ============ 亮点：把题库做成离线刷题网页 ============ */
async function openBankSheet() {
  const d = await api("/api/bank/stats");
  const facData = await api("/api/offline-bank?subjects=1");
  const cleanSubjects = facData.subjects || [];
  openSheet(`
    <h3>📦 做离线题库网页</h3>
    <p class="note">下载一个单独的 HTML 文件，双击就能像软件一样刷题。答题记录存在浏览器本地，下次打开还在，可发给别人用。题目自动按科目分栏，可切换。</p>
    <div class="note mt8">当前题库：内置 ${d.builtin||0} + 我的 ${d.user||0} 题</div>
    <label class="mt8">打包范围</label>
    <select id="bankScope">
      <option value="all">全部题目（内置 + 我的）</option>
      <option value="mine">只要我的资料/AI 生成的题</option>
    </select>
    <label class="mt8">只要某一科（可选）</label>
    <select id="bankSubject"><option value="">全部科目</option>${cleanSubjects.map(s=>`<option value="${esc(s)}">${esc(s)}</option>`).join('')}</select>
    <div class="row mt14">
      <button class="btn" id="btnBankDownload">⬇️ 下载离线题库</button>
    </div>
    <button class="btn full mt8" onclick="closeSheet()">关闭</button>`);
  $("btnBankDownload").onclick = async () => {
    const button = $("btnBankDownload");
    const scope = $("bankScope").value;
    const subj = $("bankSubject").value;
    const path = `/api/offline-bank?only=${encodeURIComponent(scope)}&subject=${encodeURIComponent(subj)}`;
    const accountKey = siteAccountKey();
    if (window.EXAMBOOST_SUPABASE_DATA_ENABLED === true && !accountKey) {
      toast("请先登录主站账号，再下载离线题库。");
      return;
    }
    let url = (API_BASE || "") + path;
    let options = { method: "GET", cache: "no-store",
      headers: { "X-EB-Device": EB_DEVICE } };
    if (window.EXAMBOOST_SUPABASE_DATA_ENABLED === true && accountKey) {
      const request = supabaseDataRequest(path, { method: "GET", cache: "no-store" }, accountKey);
      url = request.url;
      options = request.options;
    }
    button.disabled = true;
    button.textContent = "正在生成离线题库…";
    try {
      const response = await fetch(url, options);
      if (!response.ok) {
        const detail = await response.text();
        throw new Error(detail.slice(0, 240) || `下载失败（HTTP ${response.status}）`);
      }
      const blob = await response.blob();
      const disposition = response.headers.get("Content-Disposition") || "";
      const match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
      const filename = match ? decodeURIComponent(match[1]) : "kk-Ai-ExamBoost离线题库.html";
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objectUrl; a.download = filename;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
      toast("离线题库已生成，双击 HTML 即可刷题");
      closeSheet();
    } catch (error) {
      toast(error && error.message ? error.message : "离线题库下载失败");
    } finally {
      button.disabled = false;
      button.textContent = "⬇️ 下载离线题库";
    }
  };
}

/* ---------------- 首页 ---------------- */
function loadHomeAdvice() {
  const { s, rev } = window._homeStats || {};
  if (!s) return;
  const list = [];
  if (!s.total_answered) {
    list.push({ i: "🚀", t: "先做 5 题摸清底子", d: "系统会据此算出你的薄弱科目，之后的推荐才准", a: ["去刷题", "practice"] });
  } else {
    if ((rev.total_due || 0) > 0) list.push({ i: "⏰", t: `今天有 ${rev.total_due} 题到期复习`, d: "按 FSRS 记忆曲线复习，比刷新题更划算", a: ["去复习", "review"] });
    if ((s.mistakes_pending || 0) > 0) list.push({ i: "📕", t: `${s.mistakes_pending} 道错题待消灭`, d: "同一道题错两次以上，说明方法没掌握", a: ["去错题本", "mistakes"] });
  }
  $("adviceList").innerHTML = list.map((x) => `
    <div class="kv"><div><b>${esc(x.t)}</b><div class="note">${esc(x.d)}</div></div>
    <button class="btn xs" data-go="${x.a[1]}">${x.a[0]}</button></div>`).join("");
  $("adviceList").querySelectorAll("[data-go]").forEach((b) => (b.onclick = () => go(b.dataset.go)));
}

/* ---------------- AI 状态条 ---------------- */
let providersCache = [];
async function refreshAiChip() {
  try {
    const d = await api("/api/ai/providers");
    providersCache = d.providers || [];
    const active = providersCache.find((p) => p.id === d.active);
    const chip = $("aiChip");
    if (active) {
      chip.classList.remove("off");
      $("aiChipText").textContent = active.label + (active.anon ? "" : " ✓");
    } else {
      chip.classList.add("off");
      $("aiChipText").textContent = "AI 未就绪";
    }
  } catch (e) {
    $("aiChipText").textContent = "离线";
  }
}
async function refreshAi() {
  toast("正在扫描可用模型…");
  await api("/api/ai/config", POST({ auto: true }));
  await refreshAiChip();
  toast("扫描完成");
}

function openProviderSheet() {
  const rows = providersCache.map((p) => `
    <div class="item">
      <div class="row"><b>${esc(p.label)}</b>
        <span class="tag ${p.available ? "ok" : "plain"}">${p.available ? "可用" : "不可用"}</span>
        ${p.anon ? '<span class="tag">免登录</span>' : ""}</div>
      <div class="note">${esc(p.desc)}${p.error && !p.available ? "<br>⚠️ " + esc(String(p.error).split("\n")[0].slice(0, 120)) : ""}</div>
      <div class="acts">
        <button class="btn xs ${p.id === (window.__activeId || "") ? "" : "sec"}" onclick="chooseProvider('${p.id}')">用这一路</button>
        ${p.switch_hint ? '<span class="note">需先在当前 AI 客户端（如 DSH）设置里打开「本地转发」</span>' : ""}
      </div>
    </div>`).join("");
  openSheet(`<h3>🤖 选择模型来源</h3>
    <p class="note">按顺序自动回落：排在前面的失败会自动试下一个。免登录池无需任何配置。</p>
    <div class="mt8">${rows || '<div class="empty">没有检测到候选</div>'}</div>
    <button class="btn full mt8" onclick="closeSheet()">关闭</button>`);
}
async function chooseProvider(id) {
  const d = await api("/api/ai/config", POST({ preferred: id }));
  if (d.ok) { toast("已切换：" + (d.label || id)); closeSheet(); await refreshAiChip(); }
  else toast(d.error || "切换失败");
}

/* ---------------- 刷题（分步智能选题器） ---------------- */
let quiz = { list: [], idx: 0, answered: {}, ok: {}, mode: "normal", startedAt: 0, finishedAt: 0, scope: "" };
let pf = {
  stage: "", grade: "", subject: "", chapter: "", knowledge: "", type: "",
  difficulty: 0, keyword: "", count: 10, mode: "random", _goalTried: false, initialized: false,
};
let pfFacets = null, pfReqSeq = 0, pfKeywordTimer = null, pfBound = false;
const PF_KEY = "eb_practice_scope_v1";

function pfFilterParams() {
  const p = {};
  if (pf.stage) p.stage = pf.stage;
  if (pf.grade) p.grade = pf.grade;
  if (pf.subject) p.subject = pf.subject;
  if (pf.chapter) p.chapter = pf.chapter;
  if (pf.type) p.type = pf.type;
  if (pf.knowledge) p.knowledge = pf.knowledge;
  if (pf.difficulty) p.difficulty = String(pf.difficulty);
  if (pf.keyword && pf.keyword.trim()) p.keyword = pf.keyword.trim();
  return p;
}

function filters() {
  return {
    stage: pf.stage, subject: pf.subject, type: pf.type, difficulty: String(pf.difficulty || 0),
    keyword: (pf.keyword || "").trim(), grade: pf.grade, chapter: pf.chapter, knowledge: pf.knowledge,
  };
}

function savePfState() {
  try {
    localStorage.setItem(PF_KEY, JSON.stringify({
      v: 1, profileUpdated: (obProfileData?.profile?.updated) || "",
      stage: pf.stage, grade: pf.grade, subject: pf.subject, chapter: pf.chapter,
      knowledge: pf.knowledge, type: pf.type, difficulty: pf.difficulty,
      keyword: pf.keyword, count: pf.count, mode: pf.mode,
    }));
  } catch (e) { }
}

function restorePfState(prof) {
  try {
    const raw = JSON.parse(localStorage.getItem(PF_KEY) || "null");
    if (!raw || raw.v !== 1 || (raw.profileUpdated || "") !== (prof.updated || "")) return false;
    ["stage", "grade", "subject", "chapter", "knowledge", "type", "keyword", "mode"].forEach((k) => {
      if (raw[k] !== undefined) pf[k] = String(raw[k] || "");
    });
    pf.difficulty = Math.max(0, Math.min(3, parseInt(raw.difficulty, 10) || 0));
    pf.count = Math.max(1, Math.min(100, parseInt(raw.count, 10) || 10));
    return true;
  } catch (e) { return false; }
}

function pfApplyProfile(prof) {
  const st = prof.stage || "";
  pf.stage = "";
  pf.grade = "";
  if (st === "parent" || st === "teacher") {
    // 家长 / 老师：默认按孩子/所教年级匹配，之后仍可在刷题页随时切换
    if (prof.grade) { pf.stage = stageFromGrade(prof.grade); pf.grade = prof.grade; }
  } else if (st === "primary" || st === "middle" || st === "high") {
    pf.stage = STAGE_ID_TO_BANK[st] || "";
    if (prof.grade && stageFromGrade(prof.grade) === pf.stage) pf.grade = prof.grade;
  } else {
    pf.stage = STAGE_ID_TO_BANK[st] || "";
  }
  pf.subject = ""; pf.chapter = ""; pf.knowledge = ""; pf.type = "";
  pf.difficulty = 0; pf.keyword = ""; pf.count = 10; pf.mode = "random"; pf._goalTried = false;
}

function tryApplyGoalSubject(prof) {
  const goal = String(prof.goal || "").trim();
  if (!goal || !pfFacets) return false;
  const list = Object.entries(pfFacets.subjects || {}).map(([k, c]) => {
    const parts = k.split("/");
    return { st: parts[0], su: parts.slice(1).join("/"), c };
  }).filter((x) => !pf.stage || x.st === pf.stage);
  if (!list.length) return false;
  const cleaned = goal.replace(/^(小学|初中|高中|中考|高考)/, "");
  const hit = list.find((x) => x.su === goal) || list.find((x) => x.su === cleaned)
    || list.find((x) => x.su.length >= 2 && (goal.includes(x.su) || x.su.includes(goal)));
  if (!hit) return false;
  if (!pf.stage) pf.stage = hit.st;
  if (!pf.subject) pf.subject = hit.su;
  return true;
}

function pfModeLabel() {
  return { random: "逐题精练", interleave: "交错练习", weak: "薄弱点强化", mistakes: "错题重刷" }[pf.mode] || "逐题精练";
}

function scopeSummary() {
  const parts = [];
  if (pf.stage) parts.push(pf.stage);
  if (pf.grade && ["小学", "初中", "高中"].includes(pf.stage || stageFromGrade(pf.grade))) {
    parts.push(gradeLabel(pf.grade) || pf.grade);
  }
  if (pf.subject) parts.push(pf.subject);
  if (pf.chapter) parts.push(pf.chapter);
  if (pf.knowledge) parts.push(pf.knowledge);
  if (pf.type) parts.push(pf.type);
  if (pf.difficulty) parts.push(["基础", "提高", "冲刺"][pf.difficulty - 1] || "");
  if (pf.keyword && pf.keyword.trim()) parts.push(`含「${pf.keyword.trim()}」`);
  return parts.length ? parts.join(" · ") : "全部题库";
}

async function loadPracticeInit(opts = {}) {
  if (!obProfileData) obProfileData = await api("/api/profile");
  const prof = obProfileData.profile || {};
  if (!pf.initialized || opts.fromProfile) {
    pfApplyProfile(prof);
    if (!restorePfState(prof)) pf._goalTried = false;
    pf.initialized = true;
  }
  ensurePfBound();
  await refreshPfFacets();
  if (!pf._goalTried) {
    pf._goalTried = true;
    if (tryApplyGoalSubject(prof)) {
      savePfState();
      await refreshPfFacets();
    } else savePfState();
  }
}

function ensurePfBound() {
  if (pfBound) return;
  pfBound = true;
  $("fStage").onchange = async () => {
    pf.stage = $("fStage").value;
    pf.grade = ""; pf.subject = ""; pf.chapter = ""; pf.knowledge = ""; pf.type = "";
    pf._goalTried = true; savePfState();
    await refreshPfFacets();
  };
  $("fGrade").onchange = async () => {
    const v = $("fGrade").value;
    pf.grade = v;
    if (v) pf.stage = stageFromGrade(v);
    pf.chapter = ""; pf.knowledge = ""; pf.type = "";
    pf._goalTried = true; savePfState();
    await refreshPfFacets();
  };
  $("fSubject").onchange = async () => {
    const v = $("fSubject").value;
    if (v.includes("/")) {
      const [st, ...rest] = v.split("/");
      pf.stage = st; pf.grade = ""; pf.subject = rest.join("/");
    } else pf.subject = v;
    pf.chapter = ""; pf.knowledge = ""; pf.type = "";
    savePfState(); await refreshPfFacets();
  };
  $("fChapter").onchange = async () => {
    pf.chapter = $("fChapter").value;
    pf.knowledge = "";
    savePfState(); await refreshPfFacets();
  };
  $("fKnowledge").onchange = async () => {
    pf.knowledge = $("fKnowledge").value;
    savePfState(); await refreshPfFacets();
  };
  $("fType").onchange = async () => {
    pf.type = $("fType").value;
    savePfState(); await refreshPfFacets();
  };
  $("fKeyword").oninput = () => {
    clearTimeout(pfKeywordTimer);
    pfKeywordTimer = setTimeout(() => {
      pf.keyword = $("fKeyword").value;
      savePfState(); refreshPfFacets();
    }, 320);
  };
  $("fKeyword").onchange = () => {
    clearTimeout(pfKeywordTimer);
    pf.keyword = $("fKeyword").value;
    savePfState(); refreshPfFacets();
  };
  $("fDiffChips").onclick = (e) => {
    const b = e.target.closest("button[data-d]"); if (!b) return;
    pf.difficulty = parseInt(b.dataset.d, 10) || 0;
    savePfState(); refreshPfFacets();
  };
  $("pfCountChips").onclick = (e) => {
    const b = e.target.closest("button[data-c]"); if (!b) return;
    pf.count = Math.max(1, Math.min(100, parseInt(b.dataset.c, 10) || 10));
    $("pfCountCustom").value = "";
    savePfState(); renderPfControls();
  };
  $("pfCountCustom").onchange = () => {
    const v = Math.max(1, Math.min(100, parseInt($("pfCountCustom").value, 10) || 10));
    pf.count = v; $("pfCountCustom").value = v;
    savePfState(); renderPfControls();
  };
  $("pfModeChips").onclick = (e) => {
    const b = e.target.closest("button[data-m]"); if (!b) return;
    pf.mode = b.dataset.m || "random";
    savePfState(); renderPfControls();
  };
  $("btnStartPractice").onclick = () => startPracticeFromWizard();
  $("btnPfExpand").onclick = () => {
    $("practiceFilter").classList.remove("is-collapsed");
    $("practiceFilter").scrollIntoView({ behavior: "smooth", block: "start" });
  };
  $("pfReset").onclick = async () => resetPf();
}

async function resetPf() {
  if (!obProfileData) obProfileData = await api("/api/profile");
  const prof = obProfileData.profile || {};
  pfApplyProfile(prof);
  pf.initialized = true;
  savePfState();
  await refreshPfFacets();
  if (tryApplyGoalSubject(prof)) { savePfState(); await refreshPfFacets(); }
  $("practiceFilter").classList.remove("is-collapsed");
  toast("已按你的身份和年级重置选题范围");
}

async function refreshPfFacets() {
  const seq = ++pfReqSeq;
  const qs = new URLSearchParams(pfFilterParams()).toString();
  const f = await api("/api/facets/v2" + (qs ? "?" + qs : ""));
  if (seq !== pfReqSeq || !f || f.error) return;
  pfFacets = f;
  let changed = false;
  if (pf.stage && !(pf.stage in (f.stages || {}))) { pf.stage = ""; changed = true; }
  if (!["小学", "初中", "高中"].includes(pf.stage) && pf.grade) { pf.grade = ""; changed = true; }
  if (pf.subject && !(f.subjects || {})[`${pf.stage}/${pf.subject}`]) { pf.subject = ""; changed = true; }
  if (pf.chapter && !(f.chapters || {})[pf.chapter]) { pf.chapter = ""; changed = true; }
  if (pf.type && !(f.types || {})[pf.type]) { pf.type = ""; changed = true; }
  if (changed) { return refreshPfFacets(); }
  renderPfControls();
  savePfState();
}

function setSelectHtml(sel, html, value) {
  sel.innerHTML = html;
  const v = value || "";
  sel.value = v;
  if (sel.value !== v && v) {
    sel.insertAdjacentHTML("beforeend", `<option value="${esc(v)}">${esc(v)}</option>`);
    sel.value = v;
  }
}

function renderPfControls() {
  if (!pfFacets || !$("fStage")) return;
  const f = pfFacets;
  // ① 学段/考试
  const stageEntries = Object.entries(f.stages || {});
  setSelectHtml($("fStage"), `<option value="">全部学段 / 考试</option>` + stageEntries.map(([k, v]) =>
    `<option value="${esc(k)}">${esc(k)}（${v} 题）</option>`).join(""), pf.stage);
  // ② 年级（仅中小学学段显示）
  const isK12 = ["小学", "初中", "高中"].includes(pf.stage);
  const showGrade = !pf.stage || isK12;
  $("fGradeWrap").hidden = !showGrade;
  if (showGrade) {
    const counts = f.grades || {};
    const groups = pf.stage ? GRADE_GROUPS.filter((g) => g.stage === pf.stage) : GRADE_GROUPS;
    let ghtml = `<option value="">全部年级</option>`;
    groups.forEach((g) => {
      ghtml += `<optgroup label="${g.label}">` + g.items.map(([v, l]) => {
        const c = counts[v] || 0;
        return `<option value="${v}" ${c ? "" : "disabled"}>${l}${c ? `（${c} 题）` : "（暂无题）"}</option>`;
      }).join("") + `</optgroup>`;
    });
    if (pf.grade && !groups.some((g) => g.items.some(([v]) => v === pf.grade)))
      ghtml += `<option value="${esc(pf.grade)}">${esc(gradeLabel(pf.grade) || pf.grade)}</option>`;
    setSelectHtml($("fGrade"), ghtml, pf.grade);
  }
  $("fGradeLabel").textContent = ["parent", "teacher"].includes((obProfileData?.profile || {}).stage) && isK12
    ? (obProfileData.profile.stage === "parent" ? "孩子年级" : "所教年级") : "年级";
  const hint = $("pfGradeHint");
  hint.hidden = false;
  if (pf.stage && !showGrade) hint.textContent = `「${pf.stage}」按考试科目 / 模块划分，不按年级筛选；选好科目和题型即可开始。`;
  else if (isK12) hint.textContent = `已按「${pf.stage}」过滤；再选年级会缩小到对应学期和教材章节，选「全部年级」则练整个${pf.stage}。`;
  else hint.textContent = "不知道从哪开始？直接选一个年级（如三年级），学段和科目会自动匹配；也可以直接点「重置」使用你的画像推荐。";
  // ③ 科目
  const subjEntries = Object.entries(f.subjects || {}).filter(([k]) => !pf.stage || k.startsWith(pf.stage + "/"));
  let shtml = `<option value="">全部科目</option>`;
  if (pf.stage) {
    shtml += subjEntries.map(([k, v]) => {
      const su = k.split("/").slice(1).join("/");
      return `<option value="${esc(su)}">${esc(su)}（${v} 题）</option>`;
    }).join("");
  } else {
    const byStage = {};
    subjEntries.forEach(([k, v]) => {
      const [st, ...rest] = k.split("/");
      (byStage[st] = byStage[st] || []).push([rest.join("/"), v]);
    });
    Object.entries(byStage).forEach(([st, arr]) => {
      shtml += `<optgroup label="${esc(st)}">` + arr.map(([su, v]) =>
        `<option value="${esc(st + "/" + su)}">${esc(su)}（${v} 题）</option>`).join("") + `</optgroup>`;
    });
  }
  setSelectHtml($("fSubject"), shtml, pf.subject);
  // ④ 章节
  const chapters = Object.entries(f.chapters || {});
  let chtml = `<option value="">${chapters.length ? "全部章节 / 单元" : "该范围不分章节（直接练全部）"}</option>`;
  chtml += chapters.map(([name, n]) => `<option value="${esc(name)}">${esc(name)}（${n} 题）</option>`).join("");
  setSelectHtml($("fChapter"), chtml, pf.chapter);
  // ⑤ 知识点
  const kps = Object.entries(f.knowledge || {});
  let khtml = `<option value="">全部知识点</option>` + kps.map(([name, n]) =>
    `<option value="${esc(name)}">${esc(name)}（${n} 题）</option>`).join("");
  setSelectHtml($("fKnowledge"), khtml, pf.knowledge);
  const kTotal = f._knowledge_total || kps.length;
  $("pfKnowledgeHint").textContent = kTotal > kps.length
    ? `共有 ${kTotal} 个知识点，下拉显示前 ${kps.length} 个高频项；想找更细的知识点，请先选章节或输入关键词。`
    : (kps.length ? `当前范围共 ${kps.length} 个知识点，可直接选到最细。` : "");
  // ⑥ 题型
  const types = Object.entries(f.types || {});
  let thtml = `<option value="">全部题型</option>` + types.map(([name, n]) =>
    `<option value="${esc(name)}">${esc(name)}（${n} 题）</option>`).join("");
  setSelectHtml($("fType"), thtml, pf.type);
  // ⑦ 难度
  const diffs = f.difficulties || {};
  const totalAll = Object.values(diffs).reduce((a, b) => a + (Number(b) || 0), 0);
  document.querySelectorAll("#fDiffChips button").forEach((b) => {
    const d = parseInt(b.dataset.d, 10) || 0;
    b.classList.toggle("on", Number(pf.difficulty) === d);
    if (d === 0) b.textContent = `不限难度（${totalAll}）`;
    else b.textContent = `${["", "★ 基础", "★★ 提高", "★★★ 冲刺"][d]}（${diffs[String(d)] || 0}）`;
  });
  // ⑧ 题量 / 方式
  document.querySelectorAll("#pfCountChips button").forEach((b) => {
    b.classList.toggle("on", parseInt(b.dataset.c, 10) === Number(pf.count));
  });
  if ($("pfCountCustom") && !$("pfCountCustom").value) $("pfCountCustom").placeholder = `自定 ${pf.count}`;
  document.querySelectorAll("#pfModeChips button").forEach((b) => {
    b.classList.toggle("on", b.dataset.m === pf.mode);
  });
  // ⑨ 汇总
  const total = Number(f.total) || 0;
  const modeText = pf.mode === "mistakes" ? "📕 错题重刷（不限制范围，刷全部未消灭错题）"
    : pf.mode === "weak" ? "🔥 薄弱点强化（优先从你薄弱的知识点抽题）"
      : pf.mode === "interleave" ? `🔀 交错练习（同范围不同章节混着练）· ${pf.count} 题`
        : `📖 逐题精练 · ${pf.count} 题`;
  const text = `${scopeSummary()} · ${modeText}`;
  const summaryEl = $("pfSummaryText"); if (summaryEl) summaryEl.textContent = text;
  const collapsed = $("pfCollapsedText"); if (collapsed) collapsed.textContent = text;
  const poolEl = $("poolCount");
  if (poolEl) poolEl.textContent = pf.mode === "interleave" ? "跨章节混合" : (pf.mode === "random" ? total : "按记录匹配");
  const poolHint = $("pfPoolHint");
  if (poolHint) {
    if (pf.mode === "mistakes") poolHint.textContent = "来自错题本里还没消灭的题";
    else if (pf.mode === "weak") poolHint.textContent = "需要先做过一些题，系统才有薄弱点记录";
    else if (pf.mode === "interleave") poolHint.textContent = "会忽略「章节 / 单一知识点」限制，从同范围不同章节轮流抽题；做起来更难，但长期记得更牢";
    else if (!total) poolHint.textContent = "当前条件没有题，试着把年级、章节或难度放宽一点";
    else if (pf.count > total) poolHint.textContent = `符合条件的只有 ${total} 题，本次会练这 ${total} 题`;
    else poolHint.textContent = "系统会尽量避开最近做过的题";
  }
  const btn = $("btnStartPractice");
  if (btn) {
    if (pf.mode === "mistakes") { btn.disabled = false; btn.textContent = "📕 开始重刷错题"; }
    else if (pf.mode === "weak") { btn.disabled = false; btn.textContent = `🔥 开始薄弱强化（${pf.count} 题）`; }
    else if (pf.mode === "interleave") { btn.disabled = false; btn.textContent = `🔀 开始交错练习（${pf.count} 题）`; }
    else { btn.disabled = total <= 0; btn.textContent = total > 0 ? `开始练习（${Math.min(pf.count, total)} 题）` : "当前条件没有题，请放宽条件"; }
  }
  // 步骤提示
  const s1 = [pf.stage, pf.grade ? gradeLabel(pf.grade) : "", pf.subject].filter(Boolean).join(" · ") || "还没选，点下面选";
  const s2 = [pf.chapter, pf.knowledge, pf.type].filter(Boolean).join(" · ") || "不限章节和题型";
  const s3 = pf.difficulty ? ["", "基础", "提高", "冲刺"][pf.difficulty] : "不限难度";
  const s4 = `${pf.count} 题 · ${pfModeLabel()}`;
  if ($("pfStep1Text")) $("pfStep1Text").textContent = s1;
  if ($("pfStep2Text")) $("pfStep2Text").textContent = s2;
  if ($("pfStep3Text")) $("pfStep3Text").textContent = s3;
  if ($("pfStep4Text")) $("pfStep4Text").textContent = s4;
  document.querySelectorAll(".pw-step").forEach((el) => {
    const n = parseInt(el.dataset.step, 10);
    const done = (n === 1 && (pf.stage || pf.grade || pf.subject)) || (n === 2 && (pf.chapter || pf.knowledge || pf.type))
      || (n === 3 && pf.difficulty) || (n === 4 && pf.count);
    el.classList.toggle("done", !!done && n < 4);
    el.classList.toggle("on", n === 4);
  });
}

async function startPracticeFromWizard() {
  const n = Math.max(1, Math.min(100, Number(pf.count) || 10));
  if (pf.mode === "mistakes") return drawQuestions(Math.max(n, 20), { mode: "mistakes" });
  if (pf.mode === "weak") return drawQuestions(n, { mode: "weak" });
  if (pf.mode === "interleave") return drawQuestions(n, { mode: "interleave" });
  if (pfFacets && !(Number(pfFacets.total) > 0)) { toast("当前条件下没有题，试试把年级、章节或难度放宽一点"); return; }
  return drawQuestions(n);
}

async function drawQuestions(count, extra) {
  const f = pfFilterParams();
  const qs = new URLSearchParams(f);
  if (extra) Object.entries(extra).forEach(([k, v]) => qs.set(k, v));
  qs.set("count", count);
  const d = await api("/api/questions?" + qs.toString());
  if (d.error) { toast(d.error); return false; }
  if (!d.questions || !d.questions.length) {
    const mx = (extra || {}).mode;
    toast(mx === "mistakes" ? "错题本里还没有待复习的错题，先去练几组吧"
      : mx === "weak" ? "还没有薄弱点记录，先正常练几组题再来强化"
        : mx === "interleave" ? (d.hint || "当前范围没有可交错的题，先选一个学段或科目")
          : (d.hint || "没有符合条件的题目，试试放宽条件"));
    return false;
  }
  quiz = {
    list: d.questions, idx: 0, answered: {}, ok: {}, mode: d.mode || (extra || {}).mode || "normal",
    startedAt: Date.now(), finishedAt: 0, scope: scopeSummary(),
  };
  $("practiceFilter")?.classList.add("is-collapsed");
  renderQuestion();
  setTimeout(() => { $("practiceArea")?.scrollIntoView({ behavior: "smooth", block: "start" }); }, 60);
  return true;
}

function fillSelect(sel, values, keep) {
  const cur = keep !== undefined ? keep : sel.value;
  sel.innerHTML = '<option value="">全部</option>' +
    values.map((v) => `<option ${v === cur ? "selected" : ""}>${esc(v)}</option>`).join("");
}

function quizArea() { return $(quiz.area || "practiceArea"); }

function quizDurationText() {
  const ms = Math.max(1000, (quiz.finishedAt || Date.now()) - (quiz.startedAt || Date.now() - 1000));
  const sec = Math.round(ms / 1000);
  return sec < 60 ? `${sec} 秒` : `${Math.floor(sec / 60)} 分 ${sec % 60} 秒`;
}

function renderQuestion() {
  const area = quizArea();
  if (!area) return;
  if (!quiz.list.length) { area.innerHTML = ""; return; }
  const q = quiz.list[quiz.idx];
  const done = Object.keys(quiz.answered).length;
  const total = quiz.list.length;
  const chosen = quiz.answered[q.id];
  const opts = (q.options || []).map((op, i) => {
    const letter = /^[A-F][..、)）]/.test(op.trim()) ? op.trim()[0].toUpperCase() : String.fromCharCode(65 + i);
    const text = op.replace(/^\s*[A-F]\s*[..、)）]\s*/, "");
    let cls = "opt";
    if (chosen) {
      if (letter === q.answer) cls += " right";
      else if (letter === chosen) cls += " wrong";
    }
    return `<button class="${cls}" data-l="${letter}" ${chosen ? "disabled" : ""}>
      <span class="lt">${letter}</span><span class="tx">${esc(text)}</span></button>`;
  }).join("");
  const okFlag = quiz.ok[q.id] !== undefined ? quiz.ok[q.id] : (chosen === q.answer);
  const isFill = !(q.options && q.options.length);
  const fillBox = isFill
    ? `<div class="mt8"><label>${q.type === "诗句接龙" ? "接下一句" : "填写答案"}</label>
         <div class="row"><input class="inp" id="fillIn" placeholder="输入答案后提交，自动判分"
           value="${chosen ? esc(String(chosen)) : ""}" ${chosen ? "disabled" : ""}>
         <button class="btn" id="fillGo" ${chosen ? "disabled" : ""}>提交</button></div></div>`
    : "";
  const expl = chosen ? explHtml(!!okFlag, q) : "";
  const diagHtml = (chosen && !okFlag) ? `<div class="pw-diag" id="qDiag">
      <div class="note" style="margin-bottom:4px">🧯 这道题错在哪？点一个最接近的错因，会记入错题本和学情报告：</div>
      <div class="pw-chips" id="qDiagChips">${["概念不清", "审题偏差", "计算失误", "记忆遗忘", "方法不当", "粗心大意"].map((r) => `<button type="button" data-r="${r}" onclick="markReason('${esc(q.id)}','${r}',this)">${r}</button>`).join("")}</div></div>` : "";
  const fav = isFav(q.id);
  const cards = total > 1 ? `<div class="qcard-grid">${quiz.list.map((x, i) => {
      const a = quiz.answered[x.id];
      const cls = ["qcard", i === quiz.idx ? "cur" : "", a ? (quiz.ok[x.id] ? "ok" : "err") : ""].join(" ").trim();
      return `<button class="${cls}" data-qi="${i}">${i + 1}</button>`;
    }).join("")}</div>` : "";
  const rightCount = countRight();
  const wrongCount = total - rightCount;
  const scopeBits = [];
  if (q.grade) { const gl = gradeLabel(q.grade); if (gl) scopeBits.push(gl); }
  if (q.subject) scopeBits.push(q.subject);
  const diffTxt = ["", "基础", "提高", "冲刺"][q.difficulty || 1] || "";
  let resultHtml = "";
  if (done === total) {
    if (!quiz.finishedAt) quiz.finishedAt = Date.now();
    const pct = Math.round(rightCount / total * 100);
    const cls = pct >= 80 ? "good" : pct < 60 ? "bad" : "";
    const weak = [...new Set(quiz.list.filter((x) => quiz.ok[x.id] === false).map((x) => x.knowledge).filter(Boolean))].slice(0, 5);
    resultHtml = `<div class="pw-result" id="qResult">
      <div class="pw-result-head">
        <div class="pw-score ${cls}">${pct}%</div>
        <div class="pw-result-info">
          <b>${pct >= 80 ? "太棒了，这组掌握得不错！" : pct >= 60 ? "不错，再把错题弄懂就更稳了" : "别灰心，先把错题过一遍"}</b>
          <div class="note">共 ${total} 题 · 正确 ${rightCount} 题 · 答错 ${wrongCount} 题 · 用时 ${quizDurationText()}</div>
        </div>
      </div>
      ${weak.length ? `<div class="pw-result-tags"><span class="note">需要回看：</span>${weak.map((w) => `<span class="tag warn">${esc(w)}</span>`).join("")}</div>` : ""}
      <div class="pw-result-actions">
        ${wrongCount ? `<button class="btn sm" id="qRedoWrong" type="button">只重做这 ${wrongCount} 道错题</button>` : ""}
        <button class="btn sm sec" id="qAgain" type="button">再来一组</button>
        <button class="btn sm ghost" type="button" onclick="go('mistakes')">去错题本</button>
      </div>
    </div>`;
  }
  area.innerHTML = `
    <div class="card">
      <div class="qprog"><i style="width:${total ? Math.round(done / total * 100) : 0}%"></i></div>
      <div class="q-scope-row">
        <span class="tag">第 ${quiz.idx + 1} / ${total} 题</span>
        ${scopeBits.map((x) => `<span class="tag plain">${esc(x)}</span>`).join("")}
        ${q.chapter ? `<span class="tag plain">${esc(q.chapter)}</span>` : ""}
        ${q.type ? `<span class="tag plain">${esc(q.type)}</span>` : ""}
        ${q.knowledge ? `<span class="tag ok">${esc(q.knowledge)}</span>` : ""}
        <span class="sp"></span>
        ${diffTxt ? `<span class="note">${esc(diffTxt)}</span>` : ""}
        <button class="btn xs ghost" id="qChangeScope" type="button">⚙️ 改条件</button>
        <button class="btn xs ${fav ? "" : "ghost"}" id="qFav" type="button">${fav ? "★ 已收藏" : "☆ 收藏"}</button>
      </div>
      <div class="q-text">${esc(q.question)}</div>
      <div class="opts">${opts}</div>
      ${fillBox}
      ${expl}
      ${diagHtml}
      ${cards}
      <div class="row mt14" style="flex-wrap:wrap;row-gap:6px">
        <button class="btn sm ghost" id="qPrev" ${quiz.idx === 0 ? "disabled" : ""}>← 上一题</button>
        <button class="btn sm ghost" id="qExplain">💡 让 AI 讲解</button>
        <button class="btn sm ghost" id="qReport">⚠️ 报错</button>
        <span class="sp"></span>
        <button class="btn sm" id="qNext" ${quiz.idx >= total - 1 ? "disabled" : ""}>下一题 →</button>
      </div>
      ${resultHtml}
      <div class="note mt8">小技巧：答题时按键盘 1-4 选答案，← → 切题；答完会自动记录错题和薄弱知识点。</div>
    </div>`;
  if (done === total) setTimeout(() => { const res = $("qResult"); if (res) res.scrollIntoView({ behavior: "smooth", block: "nearest" }); }, 120);
  area.querySelectorAll(".opt:not([disabled])").forEach((b) => (b.onclick = () => answer(b.dataset.l)));
  const fgo = $("fillGo");
  if (fgo) fgo.onclick = () => answerFill();
  const fin = $("fillIn");
  if (fin) fin.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); answerFill(); } });
  $("qPrev").onclick = () => { quiz.idx--; renderQuestion(); };
  $("qNext").onclick = () => { if (quiz.idx < quiz.list.length - 1) { quiz.idx++; renderQuestion(); } };
  $("qExplain").onclick = () => explainQuestion(q);
  $("qFav").onclick = () => { const on = toggleFav(q); toast(on ? "已加入收藏夹" : "已取消收藏"); renderQuestion(); };
  $("qReport").onclick = () => reportQuestion(q);
  $("qChangeScope").onclick = () => {
    const card = $("practiceFilter");
    card.classList.remove("is-collapsed");
    card.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  $("qRedoWrong") && ($("qRedoWrong").onclick = () => {
    const wrongQs = quiz.list.filter((x) => quiz.ok[x.id] === false);
    if (!wrongQs.length) { toast("这组没有错题"); return; }
    quiz = {
      list: wrongQs, idx: 0, answered: {}, ok: {}, mode: "redo",
      startedAt: Date.now(), finishedAt: 0, scope: (quiz.scope || scopeSummary()) + " · 错题重做",
    };
    renderQuestion();
  });
  $("qAgain") && ($("qAgain").onclick = async () => {
    if (quiz.mode === "generated") { toast("这组是资料生成的题，回到「学」页再生成一组吧"); return; }
    await drawQuestions(pf.count, quiz.mode === "weak" ? { mode: "weak" } : quiz.mode === "mistakes" ? { mode: "mistakes" } : null);
  });
  area.querySelectorAll(".qcard").forEach((b) => (b.onclick = () => { quiz.idx = +b.dataset.qi; renderQuestion(); }));
}

function countRight() {
  // 以服务端判分结果为准（填空题经过归一化，不能直接比字符串）
  return quiz.list.reduce((n, q) => n + (quiz.ok[q.id] ? 1 : 0), 0);
}

function explHtml(ok, q) {
  return `<div class="expl ${ok ? "ok" : "err"}">
    <div class="h">${ok ? "✅ 回答正确" : "❌ 回答错误 · 正确答案 " + esc(q.answer)}</div>
    ${esc(q.explanation || "这题没有解析。可以让 AI 讲解一下。")}</div>`;
}

window.markReason = async (qid, reason, btn) => {
  const box = btn && btn.parentElement;
  if (box) box.querySelectorAll("button").forEach((b) => b.classList.remove("on"));
  if (btn) btn.classList.add("on");
  const d = await api("/api/mistakes/update", POST({ qid, reason }));
  toast(d && d.ok ? "已记录错因：" + reason : ((d && d.error) || "记录失败"));
};

async function answer(letter) {
  const q = quiz.list[quiz.idx];
  if (quiz.answered[q.id]) return;
  const d = await api("/api/answer", POST({
    id: q.id, answer: letter, reason: "未分类",
  }));
  if (d.error) { toast(d.error); return; }
  if (d.self_grade) {
    quiz.answered[q.id] = letter;
    if (Object.keys(quiz.answered).length === quiz.list.length) quiz.finishedAt = Date.now();
    renderQuestion();
    toast("本题无标准答案，请自评");
    return;
  }
  quiz.ok[q.id] = !!d.correct;
  quiz.answered[q.id] = letter;
  if (Object.keys(quiz.answered).length === quiz.list.length) quiz.finishedAt = Date.now();
  syncDailyAnswer(q.id, letter, !!d.correct);
  renderQuestion();
  if (!d.correct) setTimeout(() => {
    const bad = document.querySelector(".opt.wrong");
    if (bad) bad.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, 60);
}

async function answerFill() {
  const q = quiz.list[quiz.idx];
  if (!q || quiz.answered[q.id]) return;
  const el = $("fillIn");
  const v = (el && el.value ? el.value : "").trim();
  if (!v) { toast("先输入答案再提交"); if (el) el.focus(); return; }
  await answer(v);
}

let explainCtx = null;
function openExplainSheet(q, style) {
  explainCtx = { q, style: style || "brief" };
  const userAns = quiz?.answered?.[q.id] && quiz?.ok?.[q.id] === false ? quiz.answered[q.id] : "";
  const styles = [
    ["brief", "简明讲解"], ["basic", "更基础"], ["step", "分步详解"],
    ["wrong", userAns ? "只讲我的错因" : "常见错因"],
  ];
  openSheet(`<h3>💡 题目讲解</h3>
    <div class="q-text" style="font-size:14px">${esc(q.question)}</div>
    <div class="note mt4">标准答案：<b>${esc(q.answer || "—")}</b>${q.knowledge ? ` · 知识点：${esc(q.knowledge)}` : ""}${userAns ? ` · 你的答案：${esc(userAns)}` : ""}</div>
    <div class="explain-style-row" id="explainStyles">${styles.map(([k, l]) => `<button type="button" data-es="${k}" class="${k === explainCtx.style ? "on" : ""}">${l}</button>`).join("")}</div>
    <div id="explainOut"><div class="card"><span class="spin"></span> AI 正在准备讲解…</div></div>
    ${q.explanation ? `<details class="mt8" open><summary class="note" style="cursor:pointer">查看标准解析（不依赖 AI，可先核对）</summary><div class="expl mt8">${esc(q.explanation)}</div></details>` : ""}
    <div class="row mt8"><button class="btn sm ghost" type="button" onclick="reportQuestionFromSheet()">⚠️ 题目有误</button><span class="sp" style="flex:1"></span><button class="btn sm" type="button" onclick="closeSheet()">知道了</button></div>`);
  document.querySelectorAll("#explainStyles [data-es]").forEach((b) => (b.onclick = () => {
    document.querySelectorAll("#explainStyles [data-es]").forEach((x) => x.classList.remove("on"));
    b.classList.add("on");
    loadExplain(explainCtx.q, b.dataset.es);
  }));
  loadExplain(q, explainCtx.style);
}
async function explainQuestion(q) { openExplainSheet(q, "brief"); }
window.reportQuestionFromSheet = () => { if (explainCtx?.q) reportQuestion(explainCtx.q); };
async function loadExplain(q, style) {
  const out = $("explainOut");
  if (!out) return;
  out.innerHTML = `<div class="card"><span class="spin"></span> AI 正在讲解…</div>`;
  const userAns = quiz?.answered?.[q.id] && quiz?.ok?.[q.id] === false ? quiz.answered[q.id] : "";
  let d;
  try {
    d = await api("/api/ai/explain", POST({
      question: q.question || "", options: q.options || [], answer: q.answer || "",
      explanation: q.explanation || "", style, user_answer: userAns, subject: q.subject || "",
    }));
  } catch (err) { d = { error: err && err.message ? err.message : "网络异常" }; }
  if (!out.isConnected) return;
  if (!d || d.error) {
    out.innerHTML = `<div class="card err"><b>AI 讲解暂时不可用</b><div class="note mt4">${esc(d && d.error || "请稍后再试")}<br>可以先看下面的标准解析，或换「简明讲解」重试。</div>
      <button class="btn sm ghost mt8" type="button" onclick="loadExplain(explainCtx.q,'${style}')">重试</button></div>`;
    return;
  }
  out.innerHTML = `<div class="expl ok" style="white-space:pre-wrap;line-height:1.75">${esc(d.content || "")}</div>
    <div class="note mt4">AI 讲解由 ${esc(d.provider || "模型")} 生成，仅作学习参考；如与标准答案或老师讲解不一致，请以教材和老师为准。</div>`;
}
window.loadExplain = loadExplain;

/* ---------------- 模考 2.0 ---------------- */
let exam = null;
let ef = { stage: "", grade: "", subject: "", difficulty: 0, _init: false };
let efFacets = null, efBound = false;
const EXAM_DRAFT_KEY = "eb_exam_draft_v2";

function efParams() {
  const p = {};
  if (ef.stage) p.stage = ef.stage; if (ef.grade) p.grade = ef.grade; if (ef.subject) p.subject = ef.subject;
  if (ef.difficulty) p.difficulty = String(ef.difficulty);
  return p;
}
function fmtClock(sec) {
  sec = Math.max(0, Math.round(sec || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), ss = sec % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(ss).padStart(2, "0")}` : `${m}:${String(ss).padStart(2, "0")}`;
}
function fmtDur(sec) {
  sec = Math.max(0, Math.round(sec || 0));
  const m = Math.floor(sec / 60), ss = sec % 60;
  return m >= 60 ? `${Math.floor(m / 60)} 小时 ${m % 60} 分` : (m ? `${m} 分 ${ss} 秒` : `${ss} 秒`);
}
function readExamDraft() {
  try {
    const d = JSON.parse(localStorage.getItem(EXAM_DRAFT_KEY) || "null");
    if (!d || d.v !== 2 || !Array.isArray(d.list) || !d.list.length) return null;
    return d;
  } catch (_) { return null; }
}
function saveExamDraft() {
  if (!exam || exam.submitted) return;
  try {
    const remainingMs = exam.paused ? exam.remainingMs : Math.max(0, exam.deadline - Date.now());
    localStorage.setItem(EXAM_DRAFT_KEY, JSON.stringify({
      v: 2, savedAt: Date.now(), list: exam.list, answers: exam.answers, marks: exam.marks,
      idx: exam.idx, elapsedMs: exam.elapsedMs, durationMin: exam.durationMin,
      meta: exam.meta, remainingMs, paused: !!exam.paused,
    }));
  } catch (_) { /* 本地存储满时不影响作答 */ }
}
function clearExamDraft() { try { localStorage.removeItem(EXAM_DRAFT_KEY); } catch (_) {} }

function renderExamDraftBanner() {
  const box = $("examDraftBox");
  if (!box) return;
  if (exam && !exam.submitted) { box.innerHTML = ""; return; }
  const d = readExamDraft();
  if (!d) { box.innerHTML = ""; return; }
  const answered = Object.values(d.answers || {}).filter(Boolean).length;
  const left = d.paused ? (d.remainingMs || 0) : Math.max(0, (d.savedAt || Date.now()) + (d.remainingMs || 0) - Date.now());
  box.innerHTML = `<div class="exam-draft">
    <span>📝 检测到未交卷的模考草稿：<b>${esc(d.meta?.title || "模拟考试")}</b>，已答 ${answered}/${d.list.length} 题${left > 0 ? `，约剩 ${fmtClock(left / 1000)}` : "，已超时"}</span>
    <span class="sp" style="flex:1"></span>
    <button class="btn xs" type="button" onclick="resumeExamDraft()">继续上次模考</button>
    <button class="btn xs ghost" type="button" onclick="discardExamDraft()">放弃草稿</button>
  </div>`;
}
window.resumeExamDraft = () => {
  const d = readExamDraft();
  if (!d) { toast("没有找到模考草稿"); renderExamDraftBanner(); return; }
  if (exam && exam.timer) clearInterval(exam.timer);
  const remaining = Number(d.remainingMs) || 0;
  exam = {
    list: d.list, answers: d.answers || {}, marks: d.marks || {}, idx: Math.min(Number(d.idx) || 0, d.list.length - 1),
    submitted: false, startedAt: Date.now(), elapsedMs: Number(d.elapsedMs) || 0,
    paused: !!d.paused, remainingMs: Math.max(0, remaining),
    durationMin: Number(d.durationMin) || 0, meta: d.meta || {},
    deadline: Date.now() + Math.max(0, remaining),
  };
  if ($("examSetup")) $("examSetup").hidden = true;
  if ($("examHistory")) $("examHistory").hidden = true;
  if ($("examDraftBox")) $("examDraftBox").innerHTML = "";
  renderExam();
  startExamTimer();
  setTimeout(() => $("examArea")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  if (!exam.paused && remaining <= 0) setTimeout(() => submitExam(true), 250);
  else toast("已恢复上次模考");
};
window.discardExamDraft = () => {
  clearExamDraft(); renderExamDraftBanner(); toast("已放弃草稿");
};

async function loadExamInit() {
  if (exam && !exam.submitted) {
    if ($("examSetup")) $("examSetup").hidden = true;
    if ($("examHistory")) $("examHistory").hidden = true;
    if ($("examDraftBox")) $("examDraftBox").innerHTML = "";
    renderExam();
    return;
  }
  if (!obProfileData) obProfileData = await api("/api/profile");
  const prof = obProfileData.profile || {};
  if (!ef._init) {
    if (pf.initialized) { ef.stage = pf.stage; ef.grade = pf.grade; ef.subject = pf.subject; ef.difficulty = pf.difficulty; }
    else {
      const st = prof.stage || "";
      ef.stage = (st === "parent" || st === "teacher") ? stageFromGrade(prof.grade) : STAGE_ID_TO_BANK[st] || "";
      ef.grade = ["小学", "初中", "高中"].includes(ef.stage) && ["parent", "teacher", "primary", "middle", "high"].includes(st) ? (prof.grade || "") : "";
      ef.subject = ""; ef.difficulty = 0;
    }
    ef._init = true;
  }
  ensureEfBound();
  renderExamDraftBanner();
  await refreshEfFacets();
  loadExamHistory();
}
function ensureEfBound() {
  if (efBound) return; efBound = true;
  $("efStage").onchange = async () => { ef.stage = $("efStage").value; ef.grade = ""; ef.subject = ""; await refreshEfFacets(); };
  $("efGrade").onchange = async () => { ef.grade = $("efGrade").value; if (ef.grade) ef.stage = stageFromGrade(ef.grade); ef.subject = ""; await refreshEfFacets(); };
  $("efSubject").onchange = async () => {
    const v = $("efSubject").value;
    if (v.includes("/")) {
      const [st, ...rest] = v.split("/");
      ef.stage = st; ef.grade = ""; ef.subject = rest.join("/");
    } else ef.subject = v;
    await refreshEfFacets();
  };
  $("efDiff").onchange = async () => { ef.difficulty = parseInt($("efDiff").value, 10) || 0; await refreshEfFacets(); };
  $("examCount").onchange = () => updateEfMeta();
  if ($("examDur")) $("examDur").onchange = () => updateEfMeta();
  $("btnExamStart").onclick = () => startExam();
  $("btnExamOffline").onclick = () => offlineExamPack();
}
async function refreshEfFacets() {
  const qs = new URLSearchParams(efParams()).toString();
  const f = await api("/api/facets/v2" + (qs ? "?" + qs : ""));
  if (!f || f.error) return;
  efFacets = f;
  if (ef.stage && !(ef.stage in (f.stages || {}))) ef.stage = "";
  if (!["小学", "初中", "高中"].includes(ef.stage) && ef.grade) ef.grade = "";
  if (ef.subject && !(f.subjects || {})[`${ef.stage}/${ef.subject}`]) ef.subject = "";
  renderEfControls();
}
function renderEfControls() {
  if (!efFacets || !$("efStage")) return;
  const f = efFacets;
  setSelectHtml($("efStage"), `<option value="">全部学段 / 考试</option>` + Object.entries(f.stages || {}).map(([k, v]) =>
    `<option value="${esc(k)}">${esc(k)}（${v} 题）</option>`).join(""), ef.stage);
  const isK12 = ["小学", "初中", "高中"].includes(ef.stage);
  const showGrade = !ef.stage || isK12;
  $("efGradeWrap").hidden = !showGrade;
  if (showGrade) {
    const counts = f.grades || {};
    const groups = ef.stage ? GRADE_GROUPS.filter((g) => g.stage === ef.stage) : GRADE_GROUPS;
    let html = `<option value="">${isK12 ? "全部年级" : "全部年级（选年级会自动切换学段）"}</option>`;
    groups.forEach((g) => {
      html += `<optgroup label="${g.label}">` + g.items.map(([v, l]) => {
        const c = counts[v] || 0;
        return `<option value="${v}" ${c ? "" : "disabled"}>${l}${c ? `（${c} 题）` : "（暂无题）"}</option>`;
      }).join("") + `</optgroup>`;
    });
    if (ef.grade && !groups.some((g) => g.items.some(([v]) => v === ef.grade)))
      html += `<option value="${esc(ef.grade)}">${esc(gradeLabel(ef.grade) || ef.grade)}</option>`;
    setSelectHtml($("efGrade"), html, ef.grade);
  }
  $("efGradeLabel").textContent = ["parent", "teacher"].includes((obProfileData?.profile || {}).stage) && isK12
    ? (obProfileData.profile.stage === "parent" ? "孩子年级" : "所教年级") : "年级";
  const subs = Object.entries(f.subjects || {}).filter(([k]) => !ef.stage || k.startsWith(ef.stage + "/"));
  let shtml = `<option value="">全部科目（综合卷）</option>`;
  if (ef.stage) shtml += subs.map(([k, v]) => {
    const su = k.split("/").slice(1).join("/");
    return `<option value="${esc(su)}">${esc(su)}（${v} 题）</option>`;
  }).join("");
  else {
    const by = {};
    subs.forEach(([k, v]) => { const [st, ...rest] = k.split("/"); (by[st] = by[st] || []).push([rest.join("/"), v]); });
    Object.entries(by).forEach(([st, arr]) => { shtml += `<optgroup label="${esc(st)}">` + arr.map(([su, v]) => `<option value="${esc(st + "/" + su)}">${esc(su)}（${v} 题）</option>`).join("") + `</optgroup>`; });
  }
  setSelectHtml($("efSubject"), shtml, ef.subject);
  $("efDiff").value = String(ef.difficulty || 0);
  updateEfMeta();
}
function updateEfMeta() {
  const count = parseInt($("examCount")?.value, 10) || 20;
  const total = Number(efFacets?.total) || 0;
  const autoMin = Math.max(3, Math.round(count * 1.2));
  const chosen = parseInt($("examDur")?.value, 10) || 0;
  const dur = chosen > 0 ? chosen : autoMin;
  if ($("efDuration")) $("efDuration").textContent = `约 ${dur} 分钟 · 共 ${count} 题`;
  if ($("efHint") && efFacets) {
    const scope = [ef.stage, ef.grade ? gradeLabel(ef.grade) : "", ef.subject || "混合科目", ef.difficulty ? ["", "基础", "提高", "冲刺"][ef.difficulty] : ""].filter(Boolean).join(" · ") || "全部题库";
    const per = Math.round((dur * 60 / Math.max(1, Math.min(count, total || count))) || 0);
    $("efHint").textContent = `本次范围：${scope}，共 ${total} 题可选 · 预计每题 ${per} 秒 · 交卷后生成得分、用时、知识点正确率与模考趋势。`;
  }
  if ($("btnExamStart")) $("btnExamStart").disabled = total <= 0;
}

async function startExam() {
  if (exam && !exam.submitted && exam.timer) {
    if (!window.confirm("当前有一场未交卷的模考，重新开始会丢弃当前作答，继续吗？")) return;
    clearInterval(exam.timer); exam = null;
  }
  const count = parseInt($("examCount").value) || 20;
  const qs = new URLSearchParams(efParams());
  qs.set("count", count);
  const d = await api("/api/questions?" + qs.toString());
  if (!d.questions || !d.questions.length) { toast("当前范围内没有可用题目，请放宽年级或科目"); return; }
  const n = d.questions.length;
  const chosenDur = parseInt($("examDur")?.value, 10) || 0;
  const durMin = chosenDur > 0 ? chosenDur : Math.max(3, Math.round(n * 1.2));
  const title = [ef.grade ? gradeLabel(ef.grade) : ef.stage, ef.subject || "综合"].filter(Boolean).join("") + " 模拟考试";
  exam = {
    list: d.questions, answers: {}, marks: {}, idx: 0, submitted: false, paused: false,
    startedAt: Date.now(), elapsedMs: 0, durationMin: durMin, remainingMs: durMin * 60000,
    deadline: Date.now() + durMin * 60000,
    meta: { title, subject: ef.subject || "综合", stage: ef.stage || "", grade: ef.grade || "", difficulty: ef.difficulty || 0, duration_min: durMin },
  };
  if ($("examSetup")) $("examSetup").hidden = true;
  if ($("examHistory")) $("examHistory").hidden = true;
  if ($("examDraftBox")) $("examDraftBox").innerHTML = "";
  renderExam();
  startExamTimer();
  saveExamDraft();
  setTimeout(() => { $("examArea")?.scrollIntoView({ behavior: "smooth", block: "start" }); }, 60);
}
function startExamTimer() {
  if (exam && exam.timer) clearInterval(exam.timer);
  if (!exam) return;
  exam.timer = setInterval(() => {
    if (!exam || exam.submitted) return;
    if (exam.paused) return;
    exam.elapsedMs += 1000;
    if (exam.elapsedMs % 10000 === 0) saveExamDraft();
    renderExamClock();
    const left = exam.deadline - Date.now();
    if (left <= 0) { clearInterval(exam.timer); exam.timer = null; submitExam(true); }
  }, 1000);
  renderExamClock();
}
function examLeftMs() {
  if (!exam) return 0;
  return exam.paused ? Math.max(0, exam.remainingMs || 0) : Math.max(0, exam.deadline - Date.now());
}
function renderExamClock() {
  if (!exam || exam.submitted) return;
  const left = examLeftMs();
  const el = $("examClock");
  if (el) {
    el.textContent = exam.paused ? "已暂停" : fmtClock(left / 1000);
    el.classList.toggle("low", !exam.paused && left < 60000);
    el.classList.toggle("paused", !!exam.paused);
  }
  const el2 = $("examClock2");
  if (el2) {
    el2.textContent = exam.paused ? "已暂停" : fmtClock(left / 1000);
    el2.classList.toggle("low", !exam.paused && left < 60000);
    el2.classList.toggle("paused", !!exam.paused);
  }
}
window.toggleExamPause = () => {
  if (!exam || exam.submitted) return;
  if (!exam.paused) {
    exam.remainingMs = examLeftMs();
    exam.paused = true;
  } else {
    exam.paused = false;
    exam.deadline = Date.now() + Math.max(0, exam.remainingMs || 0);
  }
  saveExamDraft(); renderExam(); renderExamClock();
};
window.toggleExamMark = () => {
  if (!exam || exam.submitted) return;
  const q = exam.list[exam.idx];
  exam.marks[q.id] = !exam.marks[q.id];
  saveExamDraft(); renderExam();
};
function renderExam() {
  const area = $("examArea");
  if (!area) return;
  if (!exam) { area.innerHTML = ""; return; }
  const q = exam.list[exam.idx];
  const answeredN = exam.list.filter((it) => String(exam.answers[it.id] ?? "").trim() !== "").length;
  const markedN = exam.list.filter((it) => exam.marks[it.id]).length;
  const isMarked = !!exam.marks[q.id];
  const opts = (q.options || []).map((op, i) => {
    const L = /^[A-F][..、)）]/.test(op.trim()) ? op.trim()[0].toUpperCase() : String.fromCharCode(65 + i);
    const sel = exam.answers[q.id] === L ? " sel" : "";
    return `<button class="opt${sel}" data-l="${L}" type="button" ${exam.paused ? "disabled" : ""}><span class="lt">${L}</span>
      <span class="tx">${esc(op.replace(/^\s*[A-F]\s*[..、)）]\s*/, ""))}</span></button>`;
  }).join("");
  const nav = exam.list.map((it, i) => {
    const ans = String(exam.answers[it.id] ?? "").trim() !== "";
    const cls = ["qcard"];
    if (ans) cls.push("answered");
    if (exam.marks[it.id]) cls.push("marked");
    if (i === exam.idx) cls.push("cur");
    return `<button class="${cls.join(" ")}" type="button" onclick="examJump(${i})" aria-label="第 ${i + 1} 题">${i + 1}</button>`;
  }).join("");
  const progress = Math.round((answeredN / exam.list.length) * 100);
  const qMeta = [q.subject, q.knowledge, q.difficulty ? ["", "★ 基础", "★★ 提高", "★★★ 冲刺"][q.difficulty] : "", q.type].filter(Boolean);
  const pausedHtml = exam.paused ? `<div class="exam-paused"><b>⏸ 考试已暂停</b><div class="note">暂停期间不计时，可以安心处理其他事情。点击下方按钮继续作答。</div>
    <button class="btn mt8" type="button" onclick="toggleExamPause()">▶ 继续考试</button></div>` : "";
  area.innerHTML = `
    <div class="card exam-running">
      <div class="row exam-toolbar">
        <span class="tag">第 ${exam.idx + 1} / ${exam.list.length} 题</span>
        <span class="exam-clock ${exam.paused ? "paused" : ""}" id="examClock2">--:--</span>
        <span class="sp"></span>
        <button class="btn xs ghost" type="button" onclick="toggleExamPause()">${exam.paused ? "▶ 继续" : "⏸ 暂停"}</button>
        <button class="btn xs ghost" type="button" onclick="resetExamSetup()">⚙️ 改范围</button>
      </div>
      <div class="qprog mt8"><i style="width:${progress}%"></i></div>
      <div class="row" style="justify-content:space-between;font-size:11.5px;color:var(--mu);margin-bottom:8px">
        <span>已答 ${answeredN} / ${exam.list.length} 题${markedN ? ` · ★ 标记 ${markedN} 题` : ""}</span>
        <span>${exam.paused ? "已暂停，不计时" : "时间到会自动交卷"}</span>
      </div>
      ${pausedHtml}
      <div class="${exam.paused ? "exam-content-paused" : ""}" ${exam.paused ? 'style="display:none"' : ""}>
        <div class="q-text">${esc(q.question)}</div>
        <div class="opts">${opts}</div>
        ${(q.options && q.options.length) ? "" : `<div class="mt8"><label>${q.type === "诗句接龙" ? "接下一句" : "作答"}</label>
          <textarea class="inp" id="examFill" rows="2" placeholder="输入答案（交卷后统一判分）">${esc(String(exam.answers[q.id] || ""))}</textarea></div>`}
        <div class="exam-qmeta">${qMeta.map((m) => `<span class="tag plain">${esc(m)}</span>`).join("")}
          ${isMarked ? `<span class="tag sun">★ 已标记</span>` : ""}</div>
        <div class="row mt14">
          <button class="btn sm ghost" type="button" onclick="examJump(${exam.idx - 1})" ${exam.idx === 0 ? "disabled" : ""}>← 上一题</button>
          <button class="btn sm ghost" type="button" onclick="toggleExamMark()">${isMarked ? "★ 取消标记" : "☆ 标记本题"}</button>
          <span class="sp"></span>
          <button class="btn sm ghost" type="button" onclick="examJump(${exam.idx + 1})" ${exam.idx >= exam.list.length - 1 ? "disabled" : ""}>下一题 →</button>
          <button class="btn sm coral" type="button" onclick="submitExam(false)">交卷</button>
        </div>
      </div>
    </div>
    <div class="card tight">
      <div class="row"><h3 style="margin:0">🗂 答题卡</h3><span class="sp"></span>
        <button class="btn sm ${answeredN === exam.list.length ? "" : "sec"}" type="button" onclick="submitExam(false)">交卷（已答 ${answeredN}/${exam.list.length}）</button></div>
      <div class="exam-legend"><span><i class="ans"></i>已答</span><span><i></i>未答</span><span><i class="mark"></i>已标记</span><span><i class="cur"></i>当前题</span></div>
      <div class="qcard-grid">${nav}</div>
    </div>`;
  area.querySelectorAll(".opt").forEach((b) => (b.onclick = () => {
    if (!exam || exam.paused) return;
    exam.answers[q.id] = b.dataset.l; saveExamDraft(); renderExam();
  }));
  const ef = $("examFill");
  if (ef) ef.addEventListener("input", () => { if (exam) { exam.answers[q.id] = ef.value; saveExamDraft(); } });
  renderExamClock();
}
window.examJump = (i) => {
  if (!exam || exam.submitted) return;
  if (exam.paused) { toast("考试已暂停，继续后再答题"); return; }
  if (i >= 0 && i < exam.list.length) { exam.idx = i; saveExamDraft(); renderExam(); }
};
window.resetExamSetup = () => {
  if (exam && !exam.submitted && exam.timer) {
    if (!window.confirm("确定放弃当前模考吗？当前作答不会保存到成绩记录。")) return;
    clearInterval(exam.timer);
  }
  exam = null; clearExamDraft();
  if ($("examSetup")) $("examSetup").hidden = false;
  if ($("examHistory")) $("examHistory").hidden = false;
  if ($("examArea")) $("examArea").innerHTML = "";
  if ($("examDraftBox")) $("examDraftBox").innerHTML = "";
  refreshEfFacets(); loadExamHistory();
  setTimeout(() => $("examSetup")?.scrollIntoView({ behavior: "smooth", block: "start" }), 40);
};
function examConfirmSubmit() {
  const blank = exam.list.filter((q) => String(exam.answers[q.id] ?? "").trim() === "").length;
  const marked = exam.list.filter((q) => exam.marks[q.id]).length;
  openSheet(`<h3>📝 确认交卷</h3>
    <p class="note">还有 <b>${blank}</b> 题未作答${marked ? `，<b>${marked}</b> 题被标记为疑难题` : ""}。交卷后会立即判分并生成模考分析，未作答按失分计入。</p>
    <div class="row mt8">
      <button class="btn ghost sm" type="button" onclick="closeSheet()">继续检查</button>
      <button class="btn sm" type="button" id="examForceSubmit">确认交卷</button>
    </div>`);
  $("examForceSubmit").onclick = () => { closeSheet(); exam._forceSubmit = true; submitExam(false); };
}
async function submitExam(auto) {
  if (!exam || exam.submitted) return;
  if (!auto && !exam._forceSubmit) {
    const blank = exam.list.filter((q) => String(exam.answers[q.id] ?? "").trim() === "").length;
    const marked = exam.list.filter((q) => exam.marks[q.id]).length;
    if (blank > 0 || marked > 0) { examConfirmSubmit(); return; }
  }
  exam.submitted = true;
  if (exam.timer) { clearInterval(exam.timer); exam.timer = null; }
  const payload = exam.list.map((q) => ({ id: q.id, answer: exam.answers[q.id] || "" }));
  const meta = Object.assign({}, exam.meta, {
    elapsed_sec: Math.max(1, Math.round((exam.elapsedMs || 0) / 1000)),
    duration_min: exam.durationMin,
    marked_count: exam.list.filter((q) => exam.marks[q.id]).length,
  });
  let d;
  try { d = await api("/api/answer-batch", POST({ answers: payload, exam: meta })); }
  catch (err) { d = { error: err && err.message ? err.message : "网络异常" }; }
  if (!d || d.error) {
    exam.submitted = false; exam._forceSubmit = false;
    if (!auto) startExamTimer(); else { exam.paused = true; exam.remainingMs = 0; }
    toast((d && d.error) || "交卷失败，请检查服务后重试");
    renderExam();
    return;
  }
  exam._forceSubmit = false;
  clearExamDraft();
  renderExamResult(d, auto);
  loadExamHistory();
}
function renderExamResult(d, auto) {
  const log = d.exam_log || {};
  const gradedMap = new Map((d.results || []).map((r) => [r.id, r.correct]));
  const score = Number(log.score ?? 0);
  const ringCls = score >= 85 ? "good" : score >= 60 ? "mid" : "low";
  const gradeTitle = score >= 90 ? "太稳了，继续保持！" : score >= 80 ? "发挥不错，再补薄弱点" : score >= 60 ? "基础尚可，重点补漏" : "别灰心，先把错题吃透";
  const comp = log.comparison || {};
  let deltaHtml = "";
  if (comp.prev_id !== undefined) {
    const delta = Number(comp.score_delta || 0);
    const cls = delta > 0 ? "up" : delta < 0 ? "down" : "";
    const txt = delta > 0 ? `↑ 较上次 +${delta} 分` : delta < 0 ? `↓ 较上次 ${delta} 分` : "与上次持平";
    deltaHtml = `<span class="exam-delta ${cls}">${txt}</span>`;
  }
  const metric = (v, l) => `<div class="exam-metric"><b>${v}</b><span>${l}</span></div>`;
  const panel = (title, rows, limit) => {
    const list = (rows || []).slice(0, limit || 8);
    if (!list.length) return "";
    return `<div class="exam-panel"><h4>${title}</h4>${list.map((x) => {
      const nm = String(x.name || ""); const short = nm.length > 16 ? nm.slice(0, 16) + "…" : nm;
      return hBar(`${short}（${x.correct}/${x.total}）`, x.accuracy);
    }).join("")}</div>`;
  };
  const weak = (log.weak_points || []).length
    ? `<div class="exam-panel"><h4>🎯 优先补强</h4><div class="chip-row">${log.weak_points.map((w) => `<span class="tag coral">${esc(w.name)} · ${w.accuracy}%</span>`).join("")}</div><p class="note mt8">建议先回到错题本，把对应知识点的题重做一遍，再刷新题巩固。</p></div>`
    : `<div class="exam-panel"><h4>🎯 优先补强</h4><p class="note">本次没有明显低于 80% 的知识点。保持节奏，可以尝试提高难度或缩短用时。</p></div>`;
  const detailsHtml = exam.list.map((q, i) => {
    let ok = gradedMap.has(q.id) ? gradedMap.get(q.id) : null;
    const a = exam.answers[q.id] || "";
    if (!gradedMap.has(q.id) && a) ok = String(a).trim().toUpperCase() === String(q.answer || "").trim().toUpperCase();
    if (!String(q.answer || "").trim()) ok = null;
    const cls = ok === true ? "right" : ok === false ? "wrong" : "blank";
    const tagTxt = ok === true ? "✓ 答对" : ok === false ? "✗ 答错" : "— 未答/未计分";
    return `<div class="exam-detail-item ${cls}">
      <div class="row"><span class="tag ${cls === "right" ? "ok" : cls === "wrong" ? "coral" : "plain"}">${i + 1} · ${tagTxt}</span>
        <span class="sp"></span><span class="note">${esc([q.subject, q.knowledge, q.difficulty ? ["", "基础", "提高", "冲刺"][q.difficulty] : ""].filter(Boolean).join(" · "))}</span></div>
      <div class="q" style="margin-top:7px">${esc(q.question)}</div>
      <div class="meta" style="margin-top:5px">你的答案：<b>${esc(a || "未作答")}</b> · 正确答案：<b>${esc(q.answer || "—")}</b></div>
      ${q.explanation ? `<div class="expl ${ok === true ? "ok" : ok === false ? "err" : ""}" style="margin-top:7px">${esc(q.explanation)}</div>` : ""}
    </div>`;
  }).join("");
  const wrongCount = (log.wrong ?? 0);
  $("examArea").innerHTML = `
    <div class="card exam-result-hero">
      <div class="exam-score-row">
        <div class="exam-score-ring ${ringCls}"><b>${score}</b><span>满分 100</span></div>
        <div class="exam-score-main">
          <h3>${auto ? "⏰ 时间到，已自动交卷" : "📝 交卷完成"} · ${gradeTitle}</h3>
          <div class="note">${esc(log.title || exam.meta.title)} · ${esc((log.created || "").slice(0, 16).replace("T", " "))}</div>
          <div class="row mt8" style="gap:6px">${deltaHtml}${log.marked ? `<span class="exam-delta">★ 标记 ${log.marked} 题</span>` : ""}</div>
        </div>
      </div>
      <div class="exam-metrics">
        ${metric(`${log.correct ?? 0}`, "答对")}${metric(`${Math.max(0, (log.wrong ?? 0) - (log.blank ?? 0))}`, "答错")}${metric(`${log.blank ?? 0}`, "未作答")}
        ${metric(`${log.accuracy ?? score}%`, "正确率")}${metric(`${fmtDur(log.elapsed_sec || 0)}`, "总用时")}${metric(`${log.total_scored ?? log.total ?? exam.list.length}`, "计分题")}
      </div>
      <div class="row mt8" style="flex-wrap:wrap;gap:6px">
        ${wrongCount > 0 ? `<button class="btn sm sec" type="button" onclick="examRedoWrong()">🔁 只重做失分题（${wrongCount}）</button>` : ""}
        <button class="btn sm sec" type="button" onclick="downloadExamWord()">⬇️ 导出本次试卷 Word</button>
        <button class="btn sm ghost" type="button" onclick="go('mistakes')">📕 去错题本</button>
        <button class="btn sm ghost" type="button" onclick="go('report')">📊 查看学情报告</button>
        <button class="btn sm ghost" type="button" onclick="resetExamSetup()">🔄 再考一套</button>
      </div>
    </div>
    <div class="card"><h3>📊 这次考得怎么样</h3>
      <div class="exam-breakdown">
        ${panel("按难度", log.by_difficulty, 4)}
        ${panel("按知识点", log.by_knowledge, 8)}
        ${panel("按章节", log.by_chapter, 6)}
        ${panel("按题型", log.by_type, 5)}
        ${weak}
      </div>
    </div>
    <div class="card"><h3>📖 逐题解析</h3>${detailsHtml}</div>`;
  const detailMap = new Map((log.details || []).map((x) => [x.id, x]));
  window.__examLastWrong = exam.list.filter((q) => {
    const dt = detailMap.get(q.id);
    if (dt) return dt.has_answer !== false && dt.correct !== true;
    const ok = gradedMap.has(q.id) ? gradedMap.get(q.id) : null;
    return ok === false || (ok === null && !String(q.answer || "").trim());
  });
  setTimeout(() => $("examArea")?.scrollIntoView({ behavior: "smooth", block: "start" }), 40);
  toast("成绩已记录，错题已自动加入错题本");
}
window.downloadExamWord = () => {
  if (!exam || !Array.isArray(exam.list) || !exam.list.length) { toast("当前没有可导出的试卷"); return; }
  downloadWordQuiz((exam.meta && exam.meta.title) || "模拟试卷", (exam.meta && exam.meta.subject) || "综合", exam.list, {
    includeAnswers: true, showMeta: true, note: "模拟考原题 · 可编辑 Word",
  });
};
window.examRedoWrong = () => {
  const wrong = (window.__examLastWrong || []).filter((q) => q && q.id);
  if (!wrong.length) { toast("本次没有失分题"); return; }
  closeSheet();
  quiz = { list: wrong, idx: 0, answered: {}, ok: {}, mode: "exam_redo" };
  go("practice");
  renderQuestion();
  toast(`已载入 ${wrong.length} 道失分题`);
};
async function loadExamHistory() {
  const box = $("examHistory");
  if (!box) return;
  const d = await api("/api/exam/logs");
  if (!d || d.error || !(d.logs || []).length) { box.innerHTML = ""; return; }
  const logs = d.logs || [];
  const vals = logs.slice(0, 8).reverse().map((x) => Number(x.score) || 0);
  const labels = logs.slice(0, 8).reverse().map((x) => String(x.created || "").slice(5, 10));
  const items = logs.slice(0, 6).map((x) => `
    <div class="exam-history-item">
      <div class="exam-history-score ${Number(x.score) < 60 ? "low" : ""}">${Number(x.score) || 0}</div>
      <div class="exam-history-main"><b>${esc(x.title || "模拟考试")}</b>
        <div class="note">${esc(String(x.created || "").slice(0, 16).replace("T", " "))} · 正确率 ${x.accuracy ?? x.score}% · 用时 ${fmtDur(x.elapsed_sec || 0)} · ${x.answered ?? 0}/${x.total ?? 0} 题${(x.weak_points || [])[0] ? ` · 薄弱：${esc(x.weak_points[0].name)}` : ""}</div></div>
      <button class="btn xs ghost" type="button" onclick="openExamLogDetail('${esc(x.id || "")}')">查看详情</button>
    </div>`).join("");
  box.innerHTML = `<div class="card">
    <div class="row"><h3 style="margin:0">📈 模考记录</h3><span class="sp"></span>
      <span class="note">共 ${d.total || logs.length} 次 · 平均 ${d.average || 0} 分 · 最高 ${d.best || 0} 分</span></div>
    ${vals.length >= 2 ? `<div class="mt8">${chartSvg(vals, labels, { height: 120 })}</div>` : ""}
    ${items}
  </div>`;
}

window.openExamLogDetail = async (id) => {
  if (!id) return;
  const d = await api("/api/exam/logs?id=" + encodeURIComponent(id));
  if (!d || d.error || !d.log) { toast((d && d.error) || "没有找到这条模考记录"); return; }
  const log = d.log;
  const score = Number(log.score ?? 0);
  const ringCls = score >= 85 ? "good" : score >= 60 ? "mid" : "low";
  const panel = (title, rows, limit) => {
    const list = (rows || []).slice(0, limit || 8);
    if (!list.length) return "";
    return `<div class="exam-panel"><h4>${title}</h4>${list.map((x) => {
      const nm = String(x.name || ""); const short = nm.length > 16 ? nm.slice(0, 16) + "…" : nm;
      return hBar(`${short}（${x.correct}/${x.total}）`, x.accuracy);
    }).join("")}</div>`;
  };
  const items = (log.details || []).map((dt, i) => {
    const a = String(dt.user_answer || "");
    const ok = dt.correct === true ? true : dt.correct === false ? false : null;
    let tag = "— 未计分", cls = "blank";
    if (dt.has_answer !== false) {
      if (!a.trim()) { tag = "— 未作答"; cls = "blank"; }
      else if (ok === true) { tag = "✓ 答对"; cls = "right"; }
      else { tag = "✗ 答错"; cls = "wrong"; }
    }
    return `<div class="exam-detail-item ${cls}">
      <div class="row"><span class="tag ${cls === "right" ? "ok" : cls === "wrong" ? "coral" : "plain"}">${i + 1} · ${tag}</span>
        <span class="sp"></span><span class="note">${esc([dt.subject, dt.knowledge, dt.difficulty ? ["", "基础", "提高", "冲刺"][dt.difficulty] : ""].filter(Boolean).join(" · "))}</span></div>
      <div class="q" style="margin-top:7px">${esc(dt.question || "（此题为旧版本记录，未保存题干）")}</div>
      ${(dt.options || []).length ? `<div class="note" style="margin-top:4px">${(dt.options || []).map((o) => esc(o)).join("　")}</div>` : ""}
      <div class="meta" style="margin-top:5px">你的答案：<b>${esc(a || "未作答")}</b> · 正确答案：<b>${esc(dt.answer || "—")}</b></div>
      ${dt.explanation ? `<div class="expl ${cls === "right" ? "ok" : cls === "wrong" ? "err" : ""}" style="margin-top:7px">${esc(dt.explanation)}</div>` : ""}
    </div>`;
  }).join("");
  const weak = (log.weak_points || []).length
    ? `<div class="exam-panel"><h4>🎯 当时优先补强</h4><div class="chip-row">${log.weak_points.map((w) => `<span class="tag coral">${esc(w.name)} · ${w.accuracy}%</span>`).join("")}</div></div>` : "";
  openSheet(`<div class="card">
    <div class="exam-score-row">
      <div class="exam-score-ring ${ringCls}"><b>${score}</b><span>满分 100</span></div>
      <div class="exam-score-main"><h3>${esc(log.title || "模拟考试")} · 历史记录</h3>
        <div class="note">${esc(String(log.created || "").slice(0, 16).replace("T", " "))} · 正确率 ${log.accuracy ?? score}% · 用时 ${fmtDur(log.elapsed_sec || 0)} · 计分题 ${log.total_scored ?? log.total ?? 0}</div>
        <div class="note" style="margin-top:4px">答对 ${log.correct ?? 0} · 答错 ${log.wrong ?? 0} · 未作答 ${log.blank ?? 0}${log.marked ? ` · 标记 ${log.marked} 题` : ""}</div></div>
    </div>
    <div class="exam-breakdown mt12">${panel("按难度", log.by_difficulty, 4)}${panel("按知识点", log.by_knowledge, 8)}${panel("按章节", log.by_chapter, 6)}${panel("按题型", log.by_type, 5)}${weak}</div>
  </div>
  <div class="card"><h3>📖 当时的逐题作答${items ? `（${(log.details || []).length} 题）` : ""}</h3>
    ${items || `<p class="note">这条记录来自旧版本，仅保存了分数与统计，没有逐题题干。之后的模考会自动保存逐题详情。</p>`}
    <div class="row mt12"><button class="btn sm ghost" type="button" onclick="closeSheet()">关闭</button></div>
  </div>`);
};

async function offlineExamPack() {
  toast("正在组卷并生成 Word…");
  const f = efParams();
  const qs = new URLSearchParams(f);
  qs.set("count", "30");
  const d = await api("/api/questions?" + qs.toString());
  if (!d.questions || !d.questions.length) { toast("当前范围内没有可用题目"); return; }
  const title = ([ef.grade ? gradeLabel(ef.grade) : ef.stage, ef.subject].filter(Boolean).join("") + " 练习卷").trim() || "综合练习卷";
  downloadWordQuiz(title, ef.subject || ef.stage || "综合", d.questions, {
    includeAnswers: true, showMeta: true, note: "Word 练习卷 · 可自由修改",
  });
}

/* ---------------- 错题本 ---------------- */
let mistakeFilter = "";
let mistakeAll = [];
let mistakeKeyword = "";
let mistakeKwTimer = null;
const MISTAKE_REASONS = ["未分类", "概念不清", "粗心审题", "计算失误", "方法不会", "记忆模糊", "时间不够", "知识漏洞", "概念混淆", "审题偏差", "表达不规范", "未作答", "作业批改"];

async function loadMistakes() {
  const d = await api("/api/mistakes");
  if (!d || d.error) { mistakeAll = []; renderMistakes(); toast((d && d.error) || "错题本加载失败，请稍后重试"); return; }
  mistakeAll = (d.mistakes || []).slice();
  // 兼容旧逻辑：加载后顺便绑定筛选工具
  bindMistakeTools();
  renderMistakes();
}
function bindMistakeTools() {
  const subj = $("mkSubject"), reason = $("mkReason"), sort = $("mkSort"), kw = $("mkKeyword");
  if (subj && !subj._bound) {
    subj._bound = true;
    subj.onchange = () => { renderMistakes(); };
    reason.onchange = () => { renderMistakes(); };
    sort.onchange = () => { renderMistakes(); };
    kw.oninput = () => { clearTimeout(mistakeKwTimer); mistakeKwTimer = setTimeout(() => { mistakeKeyword = kw.value.trim(); renderMistakes(); }, 180); };
  }
  const redo = $("btnMkRedoAll"), printBtn = $("btnMkPrint"), wordBtn = $("btnMkWord");
  if (redo && !redo._bound) { redo._bound = true; redo.onclick = redoPendingMistakes; }
  if (printBtn && !printBtn._bound) { printBtn._bound = true; printBtn.onclick = printMistakeSheet; }
  if (wordBtn && !wordBtn._bound) { wordBtn._bound = true; wordBtn.onclick = downloadMistakeWord; }
}
function currentMistakes() {
  const subj = $("mkSubject")?.value || "", reason = $("mkReason")?.value || "", sort = $("mkSort")?.value || "recent";
  const kw = mistakeKeyword.toLowerCase();
  let items = mistakeAll.filter((m) => {
    if (mistakeFilter && (m.status || "待复习") !== mistakeFilter) return false;
    if (subj && (m.subject || m.stage || "未分类") !== subj) return false;
    if (reason && (m.reason || "未分类") !== reason) return false;
    if (kw && !`${m.question || ""} ${m.knowledge || ""} ${m.note || ""} ${m.subject || ""}`.toLowerCase().includes(kw)) return false;
    return true;
  });
  if (sort === "count") items.sort((a, b) => (Number(b.count) || 1) - (Number(a.count) || 1) || String(b.created || "").localeCompare(String(a.created || "")));
  else if (sort === "subject") items.sort((a, b) => String(a.subject || a.stage || "").localeCompare(String(b.subject || b.stage || ""), "zh") || String(b.created || "").localeCompare(String(a.created || "")));
  else items.sort((a, b) => String(b.created || "").localeCompare(String(a.created || "")));
  return items;
}
function renderMistakes() {
  const all = mistakeAll;
  const total = all.length;
  const pending = all.filter((m) => (m.status || "待复习") !== "已消灭").length;
  const cleared = total - pending;
  const rate = total ? Math.round(cleared / total * 100) : 0;
  const reasonCount = {};
  all.forEach((m) => { if ((m.status || "待复习") !== "已消灭") { const r = m.reason || "未分类"; reasonCount[r] = (reasonCount[r] || 0) + 1; } });
  const topReasons = Object.entries(reasonCount).sort((a, b) => b[1] - a[1]).slice(0, 4);
  if ($("mkSummary")) {
    $("mkSummary").innerHTML = `
      <div class="mk-summary">
        <div class="mk-sum"><b>${total}</b><span>全部错题</span></div>
        <div class="mk-sum warn"><b>${pending}</b><span>待消灭</span></div>
        <div class="mk-sum ok"><b>${cleared}</b><span>已消灭</span></div>
        <div class="mk-sum sun"><b>${rate}%</b><span>消灭率</span></div>
      </div>
      <div class="note mk-summary-note">${total ? (topReasons.length ? `待消灭错因：${topReasons.map(([k, v]) => `${esc(k)} × ${v}`).join(" · ")}` : "待消灭错题已清空，可以挑战新题了") : "每次做错的题会自动收进这里，消灭一道就少一个知识漏洞。"}</div>`;
  }
  const subjSel = $("mkSubject"), reasonSel = $("mkReason");
  if (subjSel) {
    const cur = subjSel.value;
    const subjects = [...new Set(all.map((m) => m.subject || m.stage || "未分类"))].sort((a, b) => a.localeCompare(b, "zh"));
    subjSel.innerHTML = `<option value="">全部科目</option>` + subjects.map((x) => `<option value="${esc(x)}">${esc(x)}</option>`).join("");
    subjSel.value = subjects.includes(cur) ? cur : "";
  }
  if (reasonSel) {
    const cur = reasonSel.value;
    const reasons = [...new Set([...MISTAKE_REASONS, ...all.map((m) => m.reason || "未分类")])];
    reasonSel.innerHTML = `<option value="">全部错因</option>` + reasons.map((x) => `<option value="${esc(x)}">${esc(x)}</option>`).join("");
    reasonSel.value = reasons.includes(cur) ? cur : "";
  }
  document.querySelectorAll("#mkFilter button").forEach((b) => {
    b.className = "btn xs " + ((b.dataset.f || "") === mistakeFilter ? "" : "sec");
  });
  const items = currentMistakes();
  window.__mistakes = items;
  const list = $("mistakeList");
  if (!all.length) {
    list.innerHTML = `<div class="card"><div class="empty"><div class="big">🌱</div>错题本还是空的。<br><span class="note">刷题或模考做错的题会自动收进这里，也可以拍照批改后把错题一键加入。</span><br><button class="btn sm mt8" onclick="go('practice')">去刷题</button></div></div>`;
    return;
  }
  if (!items.length) {
    list.innerHTML = `<div class="card"><div class="empty"><div class="big">🔍</div>当前筛选条件下没有错题。<br><button class="btn sm sec mt8" onclick="resetMistakeFilters()">清除全部筛选</button></div></div>`;
    return;
  }
  list.innerHTML = `<div class="note" style="margin-bottom:8px">共显示 ${items.length} 道错题（全部 ${total} 道）</div>` + items.map((m, mi) => {
    const opts = (m.options || []).map((op) => {
      const L = /^[A-F][..、)）]/.test(String(op).trim()) ? String(op).trim()[0].toUpperCase() : "";
      let cls = "opt";
      if (L && L === m.correct_answer) cls += " right";
      else if (L && L === m.answer) cls += " wrong";
      return `<div class="${cls}" style="cursor:default"><span class="lt">${L || "?"}</span>
        <span class="tx">${esc(String(op).replace(/^\s*[A-F]\s*[..、)）]\s*/, ""))}</span></div>`;
    }).join("");
    return `<div class="item">
      <div class="row" style="flex-wrap:wrap;gap:5px"><span class="tag plain">${esc(m.subject || m.stage || "错题")}</span>
        ${m.knowledge ? `<span class="tag ok">${esc(m.knowledge)}</span>` : ""}
        ${m.count > 1 ? `<span class="tag coral">错 ${m.count} 次</span>` : ""}
        <span class="tag ${m.status === "已消灭" ? "ok" : "sun"}">${esc(m.status || "待复习")}</span>
        ${m.reason ? `<span class="tag berry">${esc(m.reason)}</span>` : ""}</div>
      <div class="q mt8">${esc(m.question)}</div>
      ${opts ? `<div class="opts mt8">${opts}</div>` : ""}
      ${m.explanation ? `<div class="expl err">${esc(m.explanation)}</div>` : ""}
      ${m.note ? `<div class="mk-note-box">📝 ${esc(m.note)}</div>` : ""}
      <div class="meta">你的答案：${esc(m.answer || "—")} · 正确：${esc(m.correct_answer || "—")} · 错因：${esc(m.reason || "未分类")}
        · ${esc((m.created || "").slice(0, 10))}</div>
      <div class="acts">
        <button class="btn xs sec" onclick="relearn('${esc(m.qid || "")}','${esc(m.id)}')">重做这题</button>
        <button class="btn xs ghost" onclick="editMistake(${mi})">✏️ 错因/笔记</button>
        <button class="btn xs" onclick="genVariant(${mi})">🔁 变式练习</button>
        <button class="btn xs ghost" onclick="clearMistake('${esc(m.id)}')">${m.status === "已消灭" ? "恢复待消灭" : "标记已掌握"}</button>
      </div></div>`;
  }).join("");
}
window.resetMistakeFilters = () => {
  mistakeFilter = ""; mistakeKeyword = "";
  if ($("mkSubject")) $("mkSubject").value = "";
  if ($("mkReason")) $("mkReason").value = "";
  if ($("mkSort")) $("mkSort").value = "recent";
  if ($("mkKeyword")) $("mkKeyword").value = "";
  renderMistakes();
};
async function redoPendingMistakes() {
  const pending = mistakeAll.filter((m) => (m.status || "待复习") !== "已消灭");
  if (!pending.length) { toast("全部错题都已消灭，太棒了！"); return; }
  const subj = $("mkSubject")?.value || "";
  const kw = mistakeKeyword.toLowerCase();
  const qs = new URLSearchParams({ mode: "mistakes", count: "200" });
  const d = await api("/api/questions?" + qs.toString());
  let list = (d.questions || []);
  if (subj) list = list.filter((q) => (q.subject || q.stage || "") === subj);
  if (kw) list = list.filter((q) => `${q.question || ""} ${q.knowledge || ""}`.toLowerCase().includes(kw));
  list = list.slice(0, 60);
  if (!list.length) { toast(pending.length ? "当前筛选下没有可重做的题库错题，可点单题「重做这题」" : "全部错题都已消灭，太棒了！"); return; }
  quiz = { list, idx: 0, answered: {}, ok: {}, mode: "mistakes_redo" };
  go("practice");
  renderQuestion();
  toast(`已载入 ${list.length} 道待复习错题`);
}
window.downloadMistakeWord = () => {
  if (!wordReady()) return;
  const items = window.__mistakes || [];
  if (!items.length) { toast("当前筛选下没有可导出的错题"); return; }
  try {
    const bytes = window.EBWord.buildMistakesBytes(items, { title: "错题重练卷", date: todayStr() });
    window.EBWord.downloadDocx(bytes, `错题重练卷-${todayStr()}.docx`);
    toast(`已导出 ${items.length} 道错题的 Word 文档`);
  } catch (err) {
    toast("Word 生成失败：" + (err?.message || "请重试"));
  }
};
window.printMistakeSheet = () => {
  const items = window.__mistakes || [];
  if (!items.length) { toast("当前列表没有可打印的错题"); return; }
  const qHtml = items.map((m, i) => `
    <div class="qitem"><div class="qtitle"><b>${i + 1}.</b> ${esc(m.question)}</div>
      ${(m.options || []).length ? `<div class="qopts">${(m.options || []).map((o) => `<span>${esc(o)}</span>`).join("　　")}</div>` : `<div class="blank"></div>`}
      <div class="qfoot">科目：${esc(m.subject || "—")}${m.knowledge ? "　知识点：" + esc(m.knowledge) : ""}　错因：${esc(m.reason || "—")}</div>
    </div>`).join("");
  const ansHtml = items.map((m, i) => `<div class="aitem"><b>${i + 1}.</b> 正确答案：${esc(m.correct_answer || "—")}
    ${m.explanation ? `<div>解析：${esc(m.explanation)}</div>` : ""}${m.note ? `<div>笔记：${esc(m.note)}</div>` : ""}</div>`).join("");
  const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>错题重练卷</title><style>
    @page{size:A4;margin:16mm 14mm}body{font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:#22312c;line-height:1.7;max-width:820px;margin:auto;padding:20px}
    h1{font-size:20px;margin:0 0 2px}.meta{color:#66756f;font-size:12px;margin-bottom:12px}.qitem{page-break-inside:avoid;margin:12px 0;padding-bottom:8px;border-bottom:1px dashed #ddd}
    .qtitle{font-size:14px}.qopts{font-size:13px;color:#33433d;margin:4px 0 4px 14px}.blank{height:42px;border-bottom:1px solid #bbb;margin:8px 14px 4px}.qfoot{font-size:11px;color:#68766f;margin-top:4px}
    .answers{page-break-before:always}.aitem{font-size:13px;margin:8px 0;padding:7px 9px;background:#f6f2e8;border-radius:7px;page-break-inside:avoid}
    @media print{body{padding:0}}
  </style></head><body>
    <h1>错题重练卷（${items.length} 题）</h1>
    <div class="meta">日期：${todayStr()}　姓名：____________　用时：______ 分钟　（先独立重做，再对答案）</div>
    ${qHtml}
    <div class="answers"><h1>参考答案与解析</h1>${ansHtml}</div>
  </body></html>`;
  const w = window.open("", "_blank");
  if (!w) { downloadHtml(html, `错题重练卷-${todayStr()}.html`); toast("弹窗被拦截，已下载错题重练卷"); return; }
  w.document.open(); w.document.write(html); w.document.close();
  setTimeout(() => { try { w.focus(); w.print(); } catch (_) {} }, 300);
};

window.genVariant = async (mi) => {
  const m = (window.__mistakes || [])[mi];
  if (!m) { toast("题目数据丢失"); return; }
  openSheet(`<div class="card"><h3>🔁 变式练习 · 举一反三</h3>
    <p class="note">原错题：${esc(String(m.question || "").slice(0, 120))}</p>
    <div class="row mt8"><label>生成几道</label><select id="varCount"><option>3</option><option>5</option></select>
      <button class="btn sm" id="btnVarGo">生成变式题</button></div>
    <div id="varOut" class="mt8"></div>
    <div class="row mt8"><button class="btn ghost sm" onclick="closeSheet()">关闭</button></div></div>`);
  $("btnVarGo").onclick = async () => {
    $("varOut").innerHTML = `<div class="card">AI 出题中…</div>`;
    const r = await api("/api/ai/variant", POST({
      question: m.question, answer: m.correct_answer || m.answer,
      knowledge: m.knowledge, count: parseInt($("varCount").value) || 3,
    }));
    if (r.error) { $("varOut").innerHTML = `<div class="card err">${esc(r.error)}</div>`; return; }
    let html = "";
    (r.questions || []).forEach((q, i) => {
      html += `<div class="card tight mt4"><b>变式 ${i + 1}.</b> <span class="qtext">${esc(q.question)}</span>`;
      if (q.options && q.options.length) html += `<div class="opts mt4">${q.options.map(o=>`<span class="o">${esc(o)}</span>`).join("")}</div>`;
      html += `<details style="margin-top:6px"><summary class="note" style="cursor:pointer">看答案与解析</summary>
        <div class="note mt4">答案：${esc(q.answer)}<br>解析：${esc(q.explanation || "")}</div></details></div>`;
    });
    $("varOut").innerHTML = html || `<div class="card">没有生成变式题</div>`;
  };
};
window.clearMistake = async (id) => {
  await api("/api/mistakes/clear", POST({ id }));
  toast("已更新"); loadMistakes();
};
window.relearn = async (qid, mid) => {
  if (!qid) { toast("该题已不在题库中，无法重做"); return; }
  const q = await api("/api/question/" + encodeURIComponent(qid));
  if (q.error || !q.question) { toast("题目已不存在"); return; }
  quiz = { list: [q], idx: 0, answered: {}, ok: {}, mode: "retry" };
  go("practice");
  renderQuestion();
  toast("已载入，重新作答");
};

/* ---------------- 复习 ---------------- */
async function loadReview() {
  const d = await api("/api/review");
  $("rvTotal").textContent = d.total_cards;
  $("rvDue").textContent = d.total_due;
  window.__reviewMap = Object.fromEntries((d.due || []).map((c) => [c.id, c]));
  const list = $("reviewList");
  if (!d.due.length) {
    list.innerHTML = `<div class="card"><div class="empty"><div class="big">${d.total_cards ? "✅" : "🗓"}</div>
      ${d.total_cards ? "今日复习已完成，队列里还有 " + d.total_cards + " 题" : "复习队列为空<br><span class='note'>答错的题会自动进入队列</span>"}
      ${d.total_cards ? '<div class="note mt8">明天到期时会自动提醒；想多练可以去「练」页选「交错练习」。</div>' : ""}</div></div>`;
    return;
  }
  list.innerHTML = `<div class="card tight"><div class="note">🧠 <b>主动回忆法</b>：先只看题目在心里作答，再揭晓答案并自评。研究显示「先回忆再看答案」的长期记忆效果显著优于直接看解析（Roediger &amp; Karpicke, 2006）。${d.algorithm ? ` 排程算法：${esc(d.algorithm)}。` : ""}</div></div>` +
    d.due.map((c) => {
      const opts = (c.options || []).map((op, i) => {
        const L = /^[A-F][..、)）]/.test(String(op).trim()) ? String(op).trim()[0].toUpperCase() : String.fromCharCode(65 + i);
        return `<div class="opt${L === c.answer ? " right" : ""}" style="cursor:default">
          <span class="lt">${L}</span><span class="tx">${esc(String(op).replace(/^\s*[A-F]\s*[..、)）]\s*/, ""))}</span></div>`;
      }).join("");
      const stability = c.stability_days != null ? `<span class="tag plain">记忆稳定度 ${esc(String(c.stability_days))} 天</span>` : "";
      const recall = c.retrievability != null ? `<span class="tag warn">当前可回忆约 ${esc(String(c.retrievability))}%</span>` : "";
      return `<div class="card">
      <div class="row"><span class="tag plain">${esc(c.subject || "")}</span>
        ${c.knowledge ? `<span class="tag ok">${esc(c.knowledge)}</span>` : ""}
        ${stability}${recall}
        <span class="sp"></span><span class="note">已复习 ${c.repetitions || c.reps || 0} 次</span></div>
      <div class="q-text">${esc(c.question)}</div>
      <div id="rvCover-${esc(c.id)}" class="mt8">
        <div class="card tight" style="background:var(--bg2,#f7f9fc)">
          <div class="note">📝 先别看答案：在心里或草稿纸上完整回想一遍（公式 / 步骤 / 关键词）。想好或实在想不起，再揭晓。</div>
          <div class="row mt8">
            <button class="btn sm sec" type="button" onclick="revealReview('${esc(c.id)}')">👀 看答案</button>
            <button class="btn sm ghost" type="button" onclick="hintReview('${esc(c.id)}')">💡 给点提示</button>
          </div>
          <div class="note mt8" id="rvHint-${esc(c.id)}" hidden></div>
        </div>
      </div>
      <div id="rvAns-${esc(c.id)}" hidden>
        <div class="opts">${opts}</div>
        ${opts ? "" : `<div class="expl ok">参考答案：${esc(c.answer || "")}</div>`}
        ${c.explanation ? `<div class="expl ok">${esc(c.explanation)}</div>` : ""}
        <label class="mt8">回忆得怎么样？（按真实情况选，会决定下次复习间隔）</label>
        <div class="row">
          <button class="btn sm err" type="button" onclick="gradeCard('${esc(c.id)}',1)">😵 忘了（尽快再复习）</button>
          <button class="btn sm" style="background:var(--warn)" type="button" onclick="gradeCard('${esc(c.id)}',3)">🤔 模糊（较快再复习）</button>
          <button class="btn sm ok" type="button" onclick="gradeCard('${esc(c.id)}',5)">😄 记得（拉长间隔）</button>
        </div>
      </div>
    </div>`;
    }).join("");
}
window.hintReview = (id) => {
  const el = $("rvHint-" + id);
  if (!el) return;
  const c = (window.__reviewMap || {})[id] || {};
  const bits = [c.subject, c.knowledge].filter(Boolean).join(" · ");
  el.hidden = false;
  el.textContent = `提示：这题属于「${bits || "当前复习范围"}」。先想它的定义、公式或解题第一步，再试着完整作答。`;
};
window.revealReview = (id) => {
  const ans = $("rvAns-" + id);
  if (ans) ans.hidden = false;
  const cover = $("rvCover-" + id);
  if (cover) cover.remove();
  if (ans) setTimeout(() => ans.scrollIntoView({ behavior: "smooth", block: "nearest" }), 60);
};
window.gradeCard = async (id, quality) => {
  const d = await api("/api/review/submit", POST({ id, quality }));
  if (d.error) { toast(d.error); return; }
  toast(`已记录，下次 ${d.card.interval} 天后复习`);
  loadReview();
};

/* ---------------- 计划 ---------------- */
async function loadPlan() {
  const d = await api("/api/plan");
  loadTodayTasks();
  if (d.plan) {
    renderPlan(d.plan);
    if ($("planDate") && !$("planDate").value) $("planDate").value = d.plan.exam_date || "";
    if ($("planHours") && d.plan.daily_hours) $("planHours").value = d.plan.daily_hours;
    if ($("planSubject") && d.plan.subject) $("planSubject").value = d.plan.subject;
  } else if ($("planArea")) {
    $("planArea").innerHTML = `<div class="card"><div class="empty"><div class="big">📅</div>还没有学习计划。<br><span class="note">填下面的考试日期和每天可用时间，30 秒生成基础 → 强化 → 冲刺三阶段计划，并给出每日时间分配。</span></div></div>`;
  }
}
async function genPlan() {
  const d = await api("/api/plan", POST({
    exam_date: $("planDate").value,
    daily_hours: parseFloat($("planHours").value) || 3,
    subject: $("planSubject").value || "综合",
  }));
  if (d.error) { toast(d.error); return; }
  renderPlan(d.plan);
  loadTodayTasks();
  toast("计划已生成并保存");
}
function renderPlan(p) {
  const phases = (p.phases || []).map((x, idx) => `
    <div class="card" style="border-left:4px solid ${["var(--p)", "var(--sun)", "var(--coral)"][idx % 3]}">
      <h3>${esc(x.name)}<span class="sp"></span><span class="tag plain">${x.days} 天 · ${x.hours} 小时</span></h3>
      <div class="note">${esc(x.start)} ~ ${esc(x.end)}</div>
      <p class="mt8">${esc(x.focus)}</p>
      <ul style="margin:8px 0 0 18px;font-size:13px;color:var(--mu);line-height:1.8">
        ${(x.tasks || []).map((t) => `<li>${esc(t)}</li>`).join("")}</ul>
    </div>`).join("");
  const weeks = (p.weekly || []).slice(0, 12).map((w) =>
    `<div class="kv"><span>第 ${w.week} 周 · ${esc(w.phase)} <span class="note">${esc(w.start)}</span></span>
     <b>${w.hours}h</b></div>`).join("");
  const blocks = (p.daily_blocks || []).length ? `<div class="card"><h3>⏱ 每日时间分配（建议）</h3>
    <div class="plan-blocks">${p.daily_blocks.map((b) => `<div class="plan-block"><b>${esc(b.name)}</b><div class="mins">${b.minutes}<small style="font-size:11px;font-weight:500"> 分钟</small></div><div class="note">${esc(b.desc)}</div></div>`).join("")}</div></div>` : "";
  const milestones = (p.milestones || []).length ? `<div class="card"><h3>🚩 阶段验收标准</h3>
    ${p.milestones.map((m, i) => `<div class="milestone-row"><span class="milestone-dot">${i + 1}</span><div class="milestone-main"><b>${esc(m.phase)} · ${esc(m.goal)}</b><div class="note">截止 ${esc(m.date)} · 验收：${esc(m.measure)}</div></div></div>`).join("")}</div>` : "";
  const tips = (p.tips || []).length ? `<div class="card"><h3>💡 执行小贴士</h3><ul class="tips-list">${p.tips.map((t) => `<li>${esc(t)}</li>`).join("")}</ul></div>` : "";
  $("planArea").innerHTML = `
    <div class="card hero"><h3 style="color:#fff">📅 ${esc(p.subject)} 冲刺计划</h3>
      <div class="grid c3" style="margin-top:10px">
        <div class="stat"><div class="n">${p.days_left}</div><div class="l">剩余天数</div></div>
        <div class="stat"><div class="n">${p.daily_hours}h</div><div class="l">每日投入</div></div>
        <div class="stat"><div class="n">${p.total_hours}</div><div class="l">总时长</div></div>
      </div>
      <p class="mt8">考试日 ${esc(p.exam_date)}。按基础 → 强化 → 冲刺推进，每周末回看错题本清零。</p>
    </div>${blocks}${milestones}${phases}
    <div class="card"><h3>🗓 每周里程碑</h3>${weeks || '<div class="note">周期太短，无需按周拆分</div>'}</div>${tips}`;
}

/* ---------------- AI 助手 ---------------- */
const chatHistory = [];
const QUICKS = [
  "帮我出 5 道行测资料分析题",
  "讲讲申论归纳概括的采分点",
  "用口诀帮我记马原唯物论",
  "结构化面试综合分析怎么搭框架",
  "把这段知识点编成 3 道选择题",
  "我高数薄弱，给一周补强安排",
];
function loadAiInit() {
  if (!$("aiQuick").dataset.done) {
    $("aiQuick").innerHTML = QUICKS.map((q) => `<button>${esc(q)}</button>`).join("");
    $("aiQuick").querySelectorAll("button").forEach((b) => (b.onclick = () => {
      $("chatInput").value = b.textContent; sendChat();
    }));
    $("aiQuick").dataset.done = "1";
  }
}
async function sendChat() {
  const text = $("chatInput").value.trim();
  if (!text) return;
  $("chatInput").value = "";
  const box = $("chatBox");
  box.insertAdjacentHTML("beforeend",
    `<div class="msg me"><div class="av">我</div><div class="bub">${esc(text)}</div></div>`);
  const loadId = "ld" + Date.now();
  box.insertAdjacentHTML("beforeend",
    `<div class="msg" id="${loadId}"><div class="av">🤖</div><div class="bub"><span class="spin dark"></span> 正在思考…</div></div>`);
  box.scrollTop = box.scrollHeight;
  chatHistory.push({ role: "user", content: text });
  const d = await api("/api/ai/chat", POST({ messages: chatHistory.slice(-12) }));
  const node = $(loadId);
  if (node) node.remove();
  if (d.ok) {
    chatHistory.push({ role: "assistant", content: d.content });
    $("aiUsedTag").textContent = d.provider || "";
    box.insertAdjacentHTML("beforeend",
      `<div class="msg"><div class="av">🤖</div><div class="bub">${esc(d.content)}
        ${d.fallbacks ? `<div class="note mt8" style="opacity:.7">（已自动回落 ${d.fallbacks} 次）</div>` : ""}</div></div>`);
  } else {
    box.insertAdjacentHTML("beforeend",
      `<div class="msg"><div class="av">⚠️</div><div class="bub err">${esc(d.error || "调用失败")}
        <div class="row mt8"><button class="btn xs" onclick="go('settings')">去检查模型配置</button></div></div></div>`);
  }
  box.scrollTop = box.scrollHeight;
}

/* ---------------- 生成刷题 ---------------- */
async function genFromText() {
  const text = $("genText").value.trim();
  if (text.length < 10) { toast("请先粘贴学习资料（至少 10 字）"); return; }
  $("genResult").innerHTML = '<div class="alert info"><span class="spin"></span> AI 正在出题，资料长时可能需要 1-2 分钟…</div>';
  $("btnGenAi").disabled = true;
  const d = await api("/api/ai/generate", POST({
    text, count: parseInt($("genCount").value) || 10,
    subject: $("genSubject").value || "综合",
    title: $("genTitle").value || "模拟试卷",
    type: $("genType").value,
  }));
  $("btnGenAi").disabled = false;
  if (d.error) {
    $("genResult").innerHTML = `<div class="alert err">${esc(d.error)}</div>
      ${d.raw ? `<details><summary class="note" style="cursor:pointer">查看模型原始返回</summary>
      <div class="mono" style="white-space:pre-wrap;font-size:11px">${esc(d.raw)}</div></details>` : ""}`;
    return;
  }
  window.__lastGen = d;
  $("genResult").innerHTML = `
    <div class="alert ok">✅ 已生成 ${d.count} 道题（模型：${esc(d.provider || "—")}）</div>
    <div class="row">
      <button class="btn sm" onclick="downloadGenWord()">⬇️ 下载 Word 习题册</button>
      <button class="btn sm sec" onclick="downloadGen()">⬇️ 离线刷题包</button>
      <button class="btn sm ghost" onclick="saveGenToBank()">存进我的题库</button>
      <button class="btn sm ghost" onclick="previewGen()">预览题目</button>
    </div>`;
}
function downloadGen() {
  const d = window.__lastGen;
  if (!d) return;
  downloadHtml(d.html, (d.title || "试卷") + ".html");
  toast("已下载，双击即可离线刷题");
}
function downloadGenWord() {
  const d = window.__lastGen;
  if (!d) return;
  downloadWordQuiz(d.title || "练习册", d.subject || "综合", d.questions || [], { includeAnswers: true, showMeta: true });
}
async function saveGenToBank() {
  const d = window.__lastGen;
  if (!d) return;
  const r = await api("/api/questions/import", POST({ questions: d.questions, source: "ai" }));
  if (r.error) { toast(r.error); return; }
  toast(`已入库 ${r.added} 题${r.skipped ? "（跳过重复 " + r.skipped + "）" : ""}`);
}
function previewGen() {
  const d = window.__lastGen;
  if (!d) return;
  openSheet(`<h3>👀 题目预览（${d.count} 题）</h3>` +
    d.questions.map((q, i) => `<div class="item"><div class="q"><b>${i + 1}.</b> ${esc(q.question)}</div>
      <div class="opts mt8">${(q.options || []).map((op) => `<div class="opt" style="cursor:default"><span class="tx">${esc(op)}</span></div>`).join("")}</div>
      <div class="meta">答案 ${esc(q.answer)} · ${esc(q.knowledge || "")}</div></div>`).join("") +
    `<button class="btn full mt8" onclick="closeSheet()">关闭</button>`);
}
async function analyzeMaterial() {
  const text = $("genText").value.trim();
  if (text.length < 20) { toast("资料太短，无法拆解"); return; }
  $("genResult").innerHTML = '<div class="alert info"><span class="spin"></span> 正在拆解知识点…</div>';
  const d = await api("/api/ai/analyze-material", POST({ text }));
  if (d.error) { $("genResult").innerHTML = `<div class="alert err">${esc(d.error)}</div>`; return; }
  if (!d.points.length) {
    $("genResult").innerHTML = `<div class="alert warn">没解析出结构化结果，模型原始输出：<div class="mono mt8">${esc(d.raw || "")}</div></div>`;
    return;
  }
  $("genResult").innerHTML = `<div class="alert ok">✅ 拆出 ${d.points.length} 个知识点</div>` +
    d.points.map((p) => `<div class="item"><b>${esc(p.knowledge || "")}</b>
      <ul style="margin:6px 0 0 18px;font-size:13px;color:var(--mu)">${(p.points || []).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
      ${p.exam ? `<div class="meta">可能考法：${esc(p.exam)}</div>` : ""}</div>`).join("") +
    `<button class="btn full mt8" onclick="closeSheet()">完成</button>`;
}
async function importJson(makeQuiz) {
  let items;
  try { items = JSON.parse($("genJson").value.trim()); }
  catch (e) { $("genJsonResult").innerHTML = `<div class="alert err">JSON 格式错误：${esc(e.message)}</div>`; return; }
  if (!Array.isArray(items) || !items.length) {
    $("genJsonResult").innerHTML = '<div class="alert err">请粘贴题目数组（以 [ 开头）</div>'; return;
  }
  const r = await api("/api/questions/import", POST({ questions: items, source: "custom" }));
  if (r.error) { $("genJsonResult").innerHTML = `<div class="alert err">${esc(r.error)}</div>`; return; }
  let msg = `<div class="alert ok">✅ 入库 ${r.added} 题，跳过 ${r.skipped} 题</div>`;
  if (makeQuiz) {
    if (window.EBWord) {
      downloadWordQuiz($("genTitle").value || "手动组卷", $("genSubject").value || "综合", items, { includeAnswers: true, showMeta: true });
      msg += `<div class="note">Word 试卷已下载（可编辑，共 ${items.length} 题）</div>`;
    } else msg += `<div class="alert err">Word 导出组件未加载，请刷新页面后重试</div>`;
  }
  $("genJsonResult").innerHTML = msg;
}
function wordReady() {
  if (window.EBWord) return true;
  toast("Word 导出组件未加载，请刷新页面后重试");
  return false;
}
function downloadWordQuiz(title, subject, questions, opts) {
  if (!wordReady()) return false;
  const list = Array.isArray(questions) ? questions.filter((q) => q && String(q.question || "").trim()) : [];
  if (!list.length) { toast("当前没有可导出的题目"); return false; }
  try {
    const bytes = window.EBWord.buildQuizBytes(title || "练习册", subject || "综合", list, Object.assign({ includeAnswers: true, showMeta: true }, opts || {}));
    const filename = window.EBWord.safeName(title || "练习册") + ".docx";
    window.EBWord.downloadDocx(bytes, filename);
    toast("Word 文档已下载，可用 Word / WPS 直接修改");
    return true;
  } catch (err) {
    toast("Word 生成失败：" + (err?.message || "请重试"));
    return false;
  }
}
async function downloadPaperWord(target) {
  if (!wordReady()) return;
  let paper = null;
  if (typeof target === "string") {
    paper = getCachedPaper(target);
    if (!paper || !Array.isArray(paper.sections)) {
      const r = await api("/api/paper/" + encodeURIComponent(target));
      if (r && !r.error) {
        paper = Array.isArray(r.sections) ? r : r.paper;
        if (paper) cachePaper(paper);
      }
    }
  } else if (target && Array.isArray(target.sections)) {
    paper = target;
  }
  if (!paper || !Array.isArray(paper.sections) || !paper.sections.length) { toast("试卷不存在或已被删除"); return; }
  try {
    const bytes = window.EBWord.buildPaperBytes(paper);
    window.EBWord.downloadDocx(bytes, window.EBWord.filenameForPaper(paper));
    toast("Word 试卷已下载，可用 Word / WPS 直接修改");
  } catch (err) {
    toast("Word 生成失败：" + (err?.message || "请重试"));
  }
}
function downloadHtml(html, filename) {
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* ---------------- 资源中心 ---------------- */
let allSources = [], srcFilter = "";
async function loadSources() {
  const d = await api("/api/sources");
  allSources = d.sources || [];
  renderSources();
}
function renderSources() {
  const list = $("sourceList");
  let items = srcFilter ? allSources.filter((s) => (s.category || "自定义") === srcFilter) : allSources;
  if (!items.length) { list.innerHTML = '<div class="card"><div class="empty">该分类暂无信息源</div></div>'; return; }
  const groups = { "官方": "🏛️ 官方考试平台（公告 / 考纲）", "培训机构": "🎓 培训机构（资源 / 资料）", "自定义": "➕ 自定义" };
  list.innerHTML = Object.entries(groups).map(([g, title]) => {
    const arr = items.filter((s) => (s.category || "自定义") === g);
    if (!arr.length) return "";
    return `<div class="card tight"><h3>${title}</h3>` + arr.map((s) => `
      <div class="kv"><div style="min-width:0"><b>${esc(s.name)}</b>
        <div class="note">${esc(s.desc || "")}${s.note ? " · ⚠️ " + esc(s.note) : ""}</div></div>
        <div class="row nowrap"><span class="tag plain">${esc(s.exam || "")}</span>
          <a class="btn xs" href="${esc(s.url)}" target="_blank" rel="noopener">打开</a>
          ${s.custom ? `<button class="btn xs ghost" onclick="delSource('${esc(s.id)}')">删</button>` : ""}</div></div>`).join("") + "</div>";
  }).join("");
}
window.delSource = async (id) => {
  const d = await api("/api/sources/delete", POST({ id }));
  toast(d && d.error ? d.error : "已删除信息源");
  loadSources();
};
function addSourceSheet() {
  openSheet(`<h3>➕ 添加信息源</h3>
    <label>名称 *</label><input id="nsName" placeholder="如：某省人事考试网">
    <label>网址 *</label><input id="nsUrl" placeholder="https://…">
    <label>分类</label><select id="nsCat"><option>官方</option><option>培训机构</option><option>自定义</option></select>
    <label>适用考试</label><input id="nsExam" placeholder="如：公务员">
    <label>说明</label><input id="nsDesc" placeholder="这个网站提供什么">
    <button class="btn full mt8" onclick="saveSource()">保存</button>`);
}
window.saveSource = async () => {
  const d = await api("/api/sources", POST({
    name: $("nsName").value.trim(), url: $("nsUrl").value.trim(),
    category: $("nsCat").value, exam: $("nsExam").value.trim(), desc: $("nsDesc").value.trim(),
  }));
  if (d.error) { toast(d.error); return; }
  closeSheet(); toast("已添加"); loadSources();
};

/* ---------------- 网盘搜 ---------------- */
let panServices = [];
async function loadPan() {
  const d = await api("/api/pan-search");
  panServices = d.services || [];
  const sel = $("panService");
  sel.innerHTML = panServices.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join("");
  renderPanDetail();
  renderPanFav(d.favorites || []);
}
function renderPanDetail() {
  const s = panServices.find((x) => x.id === $("panService").value);
  if (!s) { $("panSvcDetail").textContent = ""; return; }
  $("panSvcDetail").innerHTML = `${esc(s.desc)}<br>作者：${esc(s.author)} · ${esc(s.license)} ·
    <a href="${esc(s.repo)}" target="_blank" rel="noopener">仓库</a>
    ${s.docker && s.docker.startsWith("docker") ? `<div class="mono mt8" style="background:var(--bg);padding:8px;border-radius:8px;overflow-x:auto">${esc(s.docker)}</div>` : ""}`;
}
function panSearch() {
  const kw = $("panKw").value.trim();
  if (!kw) { toast("请输入关键词"); return; }
  const s = panServices.find((x) => x.id === $("panService").value);
  if (!s) return;
  window.open((s.search || s.home).replace("{kw}", encodeURIComponent(kw)), "_blank");
}
function renderPanFav(favs) {
  $("panFavCount").textContent = favs.length;
  const list = $("panFavList");
  if (!favs.length) { list.innerHTML = '<div class="empty">还没有收藏</div>'; return; }
  list.innerHTML = favs.slice().reverse().map((f) => `
    <div class="kv"><div style="min-width:0"><b>${esc(f.title)}</b>
      ${f.desc ? `<div class="note">${esc(f.desc)}</div>` : ""}</div>
      <div class="row nowrap"><a class="btn xs" href="${esc(f.url)}" target="_blank" rel="noopener">打开</a>
        <button class="btn xs ghost" onclick="delFav('${esc(f.id)}')">删</button></div></div>`).join("");
}
window.delFav = async (id) => {
  await api("/api/pan-search", POST({ action: "delete", id }));
  loadPan();
};

/* ---------------- 设置 ---------------- */
async function loadSettings() {
  if ($("providerList") && !$("providerList").children.length) {
    $("providerList").innerHTML = '<div class="note">正在检测可用模型通道…</div>';
  }
  const [cfg, prov] = await Promise.all([api("/api/ai/config"), api("/api/ai/providers")]);
  providersCache = prov.providers || [];
  window.__activeId = cfg.active ? cfg.active.id : "";
  const list = $("providerList");
  list.innerHTML = providersCache.map((p) => `
    <div class="item"><div class="row"><b>${esc(p.label)}</b>
      <span class="tag ${p.available ? "ok" : "plain"}">${p.available ? "可用" : "不可用"}</span>
      ${cfg.active && cfg.active.id === p.id ? '<span class="tag">使用中</span>' : ""}
      ${p.anon ? '<span class="tag plain">免登录</span>' : ""}</div>
      <div class="note">${esc(p.desc)}${p.error && !p.available ? "<br>⚠️ " + esc(String(p.error).split("\n")[0].slice(0, 120)) : ""}</div>
      <div class="acts"><button class="btn xs ${cfg.active && cfg.active.id === p.id ? "" : "sec"}"
        onclick="chooseProvider('${p.id}')">${cfg.active && cfg.active.id === p.id ? "正在使用" : "切换到这里"}</button></div></div>`).join("");

  $("llmUrl").value = cfg.base_url || "";
  $("llmModel").value = cfg.model || "";
  if (cfg.has_key) $("llmKey").placeholder = `已设置（${cfg.key_fingerprint}），留空不修改`;

  const bank = await api("/api/bank/stats");
  $("myBankCount").textContent = bank.user;
  renderQrPlatforms();
  bindQrActions();
}
async function saveLlm() {
  const body = { base_url: $("llmUrl").value.trim(), model: $("llmModel").value.trim() };
  if ($("llmKey").value) body.api_key = $("llmKey").value.trim();
  const d = await api("/api/ai/config", POST(body));
  if (d.error) { $("llmResult").innerHTML = `<div class="alert err">${esc(d.error)}</div>`; return; }
  $("llmResult").innerHTML = `<div class="alert ok">✅ 已保存${d.label ? "，当前使用：" + esc(d.label) : ""}</div>`;
  await refreshAiChip(); await loadSettings();
}
async function testLlm() {
  await saveLlm();
  $("llmResult").innerHTML = '<div class="alert info"><span class="spin"></span> 正在连接…</div>';
  const d = await api("/api/ai/test");
  if (d.ok) {
    $("llmResult").innerHTML = `<div class="alert ok">✅ 连接成功，${d.count} 个模型：<div class="row mt8" style="gap:5px">
      ${d.models.slice(0, 20).map((m) => `<span class="tag plain">${esc(m)}</span>`).join("")}</div></div>`;
    if (d.models.length && !$("llmModel").value) $("llmModel").value = d.models[0];
  } else {
    $("llmResult").innerHTML = `<div class="alert err">❌ ${esc(d.error || "连接失败")}</div>`;
  }
}
async function viewMyBank() {
  const d = await api("/api/questions?source=user&count=100");
  const box = $("myBankList");
  if (!d.questions.length) { box.innerHTML = '<div class="note">还没有自己的题目</div>'; return; }
  box.innerHTML = d.questions.map((q) => `
    <div class="kv"><div style="min-width:0"><div class="note" style="font-size:12.5px">${esc(q.question.slice(0, 60))}</div>
      <span class="tag plain">${esc(q.subject || "")}</span></div>
      <button class="btn xs ghost" onclick="delQuestion('${esc(q.id)}')">删除</button></div>`).join("");
}
window.delQuestion = async (id) => {
  const d = await api("/api/question/" + encodeURIComponent(id), { method: "DELETE" });
  if (d.ok) {
    toast("已删除");
    await viewMyBank();
    const bank = await api("/api/bank/stats");
    if ($("myBankCount") && bank && !bank.error) $("myBankCount").textContent = bank.user;
  } else toast(d.error || "删除失败");
};
async function clearMyBank() {
  if (!confirm("确定清空自己导入的所有题目？错题与统计不受影响。")) return;
  const d = await api("/api/questions?source=user&count=500");
  for (const q of d.questions) {
    await api("/api/question/" + encodeURIComponent(q.id), { method: "DELETE" });
  }
  toast("已清空"); loadSettings();
}
function about() {
  openSheet(`<h3>ℹ️ 关于 kk-Ai ExamBoost</h3>
    <p class="note">综合备考学习引擎 v4.5.0 · 非商业开源（禁止商用/收费）</p>
    <div class="mt8">
      <div class="kv"><span>形态</span><b>独立软件 + 网站嵌入 + Skill 投喂（不绑定任何特定 AI 客户端）</b></div>
      <div class="kv"><span>数据</span><b>按主站账号隔离，持久化到 Supabase</b></div>
      <div class="kv"><span>部署</span><b>GitHub + Cloudflare Worker + Supabase</b></div>
      <div class="kv"><span>AI</span><b>Kilo / Pollinations 免费优先，可选自定义模型</b></div>
      <div class="kv"><span>题目</span><b>模拟原创题，非真题</b></div>
    </div>
    <div class="alert warn mt8">免费模型池可能记录请求内容，请勿粘贴身份证号等敏感信息。</div>
    <button class="btn full mt8" onclick="closeSheet()">关闭</button>`);
}
async function resetData() {
  if (!confirm("这会删除全部答题记录、错题、复习队列与计划。确认？")) return;
  const d = await api("/api/reset", POST({ confirm: "YES" }));
  if (d.ok) { toast("已清空，可重新开始"); go("home"); } else toast(d.error || "失败");
}


/* ============ v4.0：每日一练 / 收藏夹 / 搜题 / 成就 / 图表 ============ */
const DAILY_KEY = "eb_daily_v1";
const FAV_KEY = "eb_fav_v1";
const DAILY_STREAK_KEY = "eb_daily_streak_v1";

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function readDaily() { try { return JSON.parse(localStorage.getItem(DAILY_KEY) || "null"); } catch (e) { return null; } }
function writeDaily(rec) { try { localStorage.setItem(DAILY_KEY, JSON.stringify(rec)); } catch (e) { } }
function dailyStreakInfo() { try { return JSON.parse(localStorage.getItem(DAILY_STREAK_KEY) || "{}") || {}; } catch (e) { return {}; } }
function bumpDailyStreak(dateStr) {
  const info = dailyStreakInfo();
  if (info.lastDate === dateStr) return info;
  const prev = new Date(dateStr + "T00:00:00"); prev.setDate(prev.getDate() - 1);
  const y = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}-${String(prev.getDate()).padStart(2, "0")}`;
  const next = { lastDate: dateStr, count: info.lastDate === y ? (info.count || 0) + 1 : 1 };
  try { localStorage.setItem(DAILY_STREAK_KEY, JSON.stringify(next)); } catch (e) { }
  return next;
}
async function ensureDaily() {
  const today = todayStr();
  let rec = readDaily();
  if (rec && rec.date === today && rec.questions && rec.questions.length) return rec;
  let d = await api("/api/questions?count=10&mode=weak");
  let qs = (d && d.questions) || [];
  if (qs.length < 5) { d = await api("/api/questions?count=10"); qs = (d && d.questions) || []; }
  rec = { date: today, questions: qs, answered: {}, ok: {}, done: false, correct: 0, total: qs.length };
  writeDaily(rec);
  return rec;
}
function syncDailyAnswer(qid, ans, ok) {
  if (!quiz || !quiz.daily) return;
  const rec = quiz.daily;
  rec.answered[qid] = ans;
  rec.ok[qid] = !!ok;
  const total = rec.questions.length;
  if (Object.keys(rec.answered).length >= total && !rec.done) {
    rec.done = true;
    rec.correct = rec.questions.reduce((n, q) => n + (rec.ok[q.id] ? 1 : 0), 0);
    rec.finishedAt = Date.now();
    bumpDailyStreak(rec.date);
    toast(`🎉 今日一练完成，正确 ${rec.correct}/${total}`);
  }
  writeDaily(rec);
  if (currentView === "daily") { renderDailyHeader(rec); renderDailySummary(rec); }
  if (currentView === "home") renderHomeDaily();
}
function renderHomeDaily() {
  const box = $("homeDaily");
  if (!box) return;
  const rec = readDaily(), today = todayStr(), st = dailyStreakInfo();
  let info = `<span class="tag">今日未开始</span>`;
  if (rec && rec.date === today && rec.questions && rec.questions.length) {
    const total = rec.questions.length, done = Object.keys(rec.answered || {}).length;
    info = rec.done ? `<span class="tag ok">✅ 已完成 ${rec.correct || 0}/${total}</span>`
      : `<span class="tag warn">进行中 ${done}/${total}</span>`;
  }
  box.innerHTML = `<div class="card daily-card">
    <div class="row nowrap">
      <div class="hero-avatar" style="background:linear-gradient(135deg,#f59e0b,#ef4444)">📅</div>
      <div style="flex:1"><h3>每日一练</h3>
        <div class="note">每天 10 题，优先薄弱科目 · 每日一练已连续 <b>${st.count || 0}</b> 天</div></div>
      <button class="btn sm" id="btnGoDaily">${rec && rec.date === today && rec.done ? "看结果" : "开始"}</button>
    </div>
    <div class="mt8">${info}</div>
  </div>`;
  $("btnGoDaily").onclick = () => go("daily");
}
function renderDailyHeader(rec) {
  const el = $("dailyHead");
  if (!el) return;
  const total = rec.questions.length, done = Object.keys(rec.answered || {}).length;
  const right = rec.questions.reduce((n, q) => n + ((rec.ok || {})[q.id] ? 1 : 0), 0);
  const st = dailyStreakInfo();
  el.innerHTML = `<div class="row nowrap">
      <div class="hero-avatar" style="background:linear-gradient(135deg,#f59e0b,#ef4444)">📅</div>
      <div style="flex:1"><h3>每日一练 · ${esc(rec.date)}</h3>
        <p class="note">10 题小测：优先薄弱科目，答错自动进错题本与复习队列。</p></div>
      <div style="text-align:right"><div style="font-size:22px;font-weight:800">${done}/${total}</div><div class="note">已答</div></div>
    </div>
    <div class="qprog mt8"><i style="width:${Math.round(done / Math.max(1, total) * 100)}%"></i></div>
    <div class="row mt8" style="flex-wrap:wrap;gap:6px">
      <span class="tag plain">🔥 连续打卡 ${st.count || 0} 天</span>
      <span class="tag ok">✅ 正确 ${right}</span>
      <span class="tag err">❌ 错误 ${done - right}</span>
      ${rec.done ? '<span class="tag ok">今日已完成</span>' : ""}
    </div>`;
}
function renderDailySummary(rec) {
  const el = $("dailySummary");
  if (!el) return;
  if (!rec.done) {
    el.innerHTML = `<h3>📌 今日目标</h3><div class="note">完成全部 ${rec.questions.length} 题即算打卡成功，现在完成 ${Object.keys(rec.answered || {}).length} 题。答错的题会自动进入错题本和复习队列。</div>`;
    return;
  }
  const total = rec.questions.length, right = rec.correct || 0;
  const wrong = rec.questions.filter((q) => rec.answered[q.id] && !rec.ok[q.id]);
  el.innerHTML = `<h3>🎉 今日一练已完成</h3>
    <div class="grid c3 mt8">
      <div class="stat"><div class="n">${right}</div><div class="l">答对</div></div>
      <div class="stat"><div class="n ${total - right ? "err" : "ok"}">${total - right}</div><div class="l">答错</div></div>
      <div class="stat"><div class="n">${Math.round(right / Math.max(1, total) * 100)}%</div><div class="l">正确率</div></div>
    </div>
    ${wrong.length ? `<div class="note mt8">答错的题：</div>${wrong.map((q) => `<div class="kv"><span>${esc((q.question || "").slice(0, 46))}</span></div>`).join("")}` : '<div class="note mt8">全对，太强了！</div>'}
    <div class="row mt8"><button class="btn sm" onclick="go('mistakes')">去消灭错题</button>
      <button class="btn sm ghost" onclick="go('practice')">继续刷题</button></div>`;
}
async function loadDaily() {
  const v = $("v-daily");
  v.innerHTML = `<div class="card"><div class="empty"><span class="spin"></span> 正在准备今日一练…</div></div>`;
  let rec = readDaily();
  if (!rec || rec.date !== todayStr() || !(rec.questions || []).length) rec = await ensureDaily();
  const total = (rec.questions || []).length;
  if (!total) { v.innerHTML = `<div class="card"><div class="empty"><div class="big">📅</div>题库暂时没有可用题目</div></div>`; return; }
  v.innerHTML = `<div class="card hero-card" id="dailyHead"></div><div id="dailyArea"></div><div class="card" id="dailySummary"></div>`;
  renderDailyHeader(rec);
  renderDailySummary(rec);
  if (rec.done) {
    $("dailyArea").innerHTML = `<div class="card"><div class="empty"><div class="big">🎉</div>今日一练已完成，明天再来！<br><span class="note">答错的题已进入错题本和复习队列</span></div></div>`;
    return;
  }
  let idx = rec.questions.findIndex((q) => !rec.answered[q.id]);
  if (idx < 0) idx = 0;
  quiz = { list: rec.questions, idx, answered: { ...rec.answered }, ok: { ...rec.ok }, mode: "daily", daily: rec, area: "dailyArea" };
  renderQuestion();
}

/* ---------- 收藏夹（本地持久化，离线/云端部署通用） ---------- */
function getFavs() { try { const o = JSON.parse(localStorage.getItem(FAV_KEY) || "{}"); return o && typeof o === "object" ? o : {}; } catch (e) { return {}; } }
function isFav(id) { return !!getFavs()[id]; }
function toggleFav(q) {
  const m = getFavs();
  if (m[q.id]) delete m[q.id];
  else m[q.id] = { id: q.id, question: q.question, options: q.options || [], answer: q.answer, explanation: q.explanation || "", subject: q.subject || "", stage: q.stage || "", type: q.type || "", knowledge: q.knowledge || "", difficulty: q.difficulty || 1, added: Date.now() };
  try { localStorage.setItem(FAV_KEY, JSON.stringify(m)); } catch (e) { }
  return !!m[q.id];
}
window.unfav = (id) => { const m = getFavs(); delete m[id]; try { localStorage.setItem(FAV_KEY, JSON.stringify(m)); } catch (e) { } loadFavorites(); };
window.relearnSnapshot = (id) => {
  const q = getFavs()[id] || ((readDaily() || {}).questions || []).find((x) => x.id === id);
  if (!q) { toast("题目快照已失效，请在题库中重新抽取"); return; }
  quiz = { list: [q], idx: 0, answered: {}, ok: {}, mode: "retry" };
  go("practice");
  renderQuestion();
  toast("已载入，重新作答");
};
function loadFavorites() {
  const v = $("v-favorites");
  const favs = Object.values(getFavs()).sort((a, b) => (b.added || 0) - (a.added || 0));
  if (!favs.length) {
    v.innerHTML = `<div class="card"><div class="empty"><div class="big">⭐</div>收藏夹还是空的<br><span class="note">刷题时点题目右上角「☆ 收藏」把好题存进来</span></div>
      <div class="row"><button class="btn sm" onclick="go('practice')">去刷题</button></div></div>`;
    return;
  }
  v.innerHTML = `<div class="card"><h3>⭐ 收藏夹<span class="sp"></span><span class="tag plain">${favs.length} 题</span></h3>
      <p class="note">收藏的题保存在本机，重做时直接调出原题与解析。</p></div>` +
    favs.map((q) => {
      const opts = (q.options || []).map((op, i) => {
        const L = /^[A-F][..、)）]/.test(String(op).trim()) ? String(op).trim()[0].toUpperCase() : String.fromCharCode(65 + i);
        return `<div class="opt${L === q.answer ? " right" : ""}" style="cursor:default"><span class="lt">${L}</span><span class="tx">${esc(String(op).replace(/^\s*[A-F]\s*[..、)）]\s*/, ""))}</span></div>`;
      }).join("");
      const expl = q.options && q.options.length ? "" : `<div class="note mt8">答案：${esc(q.answer || "—")}</div>`;
      return `<div class="card">
        <div class="row" style="flex-wrap:wrap;row-gap:6px">
          ${q.subject ? `<span class="tag plain">${esc(q.subject)}</span>` : ""}
          ${q.type ? `<span class="tag plain">${esc(q.type)}</span>` : ""}
          ${q.knowledge ? `<span class="tag ok">${esc(q.knowledge)}</span>` : ""}
          <span class="sp"></span><span class="note">${"★".repeat(q.difficulty || 1)}</span>
        </div>
        <div class="q-text">${esc(q.question)}</div>
        ${opts ? `<div class="opts mt8">${opts}</div>` : ""}${expl}
        ${q.explanation ? `<details class="mt8"><summary class="note" style="cursor:pointer">查看解析</summary><div class="expl ok mt8">${esc(q.explanation)}</div></details>` : ""}
        <div class="row mt8"><button class="btn sm sec" onclick="relearnSnapshot('${esc(q.id)}')">重做这题</button>
          <button class="btn sm ghost" onclick="unfav('${esc(q.id)}')">移除收藏</button></div>
      </div>`;
    }).join("");
}

/* ---------- 全库搜题 ---------- */
async function searchQuestionBank() {
  const kw = ($("qSearchInput") && $("qSearchInput").value || "").trim();
  if (!kw) { toast("先输入关键词"); if ($("qSearchInput")) $("qSearchInput").focus(); return; }
  openSheet(`<h3>🔍 搜题：${esc(kw)}</h3><div id="qSearchOut" class="mt8"><div class="card"><span class="spin"></span> 搜索中…</div></div>`);
  const d = await api("/api/questions?keyword=" + encodeURIComponent(kw) + "&count=30");
  const out = $("qSearchOut");
  const list = (d && d.questions) || [];
  if (!list.length) { out.innerHTML = `<div class="card"><div class="empty"><div class="big">🔍</div>没有找到「${esc(kw)}」相关题目<br><span class="note">换个关键词，或减少筛选条件</span></div></div>`; return; }
  out.innerHTML = `<div class="note">找到 ${list.length} 道相关题目，点「练这题」直接开刷。</div>` + list.map((q, i) => `
    <div class="card tight mt8">
      <div class="row" style="flex-wrap:wrap;row-gap:4px">
        ${q.subject ? `<span class="tag plain">${esc(q.subject)}</span>` : ""}
        ${q.type ? `<span class="tag plain">${esc(q.type)}</span>` : ""}
        ${q.knowledge ? `<span class="tag ok">${esc(q.knowledge)}</span>` : ""}
      </div>
      <div class="q mt4">${esc(String(q.question || "").slice(0, 110))}${String(q.question || "").length > 110 ? "…" : ""}</div>
      <div class="row mt4"><button class="btn xs sec" onclick="practiceOne(${i})">练这题</button></div>
    </div>`).join("");
  window.__qSearchList = list;
}
window.practiceOne = (i) => {
  const q = (window.__qSearchList || [])[i];
  if (!q) return;
  closeSheet();
  quiz = { list: [q], idx: 0, answered: {}, ok: {}, mode: "search" };
  go("practice");
  renderQuestion();
  toast("已载入，开始作答");
};

/* ---------- 题目报错 ---------- */
let reportCtx = null;
function reportQuestion(q) {
  reportCtx = { q, picked: "题干有误" };
  const reasons = ["题干有误", "答案/解析错误", "选项缺失", "重复题", "其他"];
  openSheet(`<h3>⚠️ 题目报错与复核</h3>
    <div class="note">题目 ID：${esc(q.id || "")}。反馈只保存在本机；可以先让 AI 教研员帮你复核，再决定是否报错。</div>
    <div class="q-text mt8" style="font-size:13.5px">${esc(String(q.question || "").slice(0, 240))}${String(q.question || "").length > 240 ? "…" : ""}</div>
    <div class="note mt4">标准答案：<b>${esc(q.answer || "—")}</b></div>
    <div class="row mt8" style="flex-wrap:wrap;gap:6px">${reasons.map((r, i) => `<button class="btn xs ${i === 0 ? "" : "ghost"}" data-rr="${esc(r)}" type="button">${esc(r)}</button>`).join("")}</div>
    <textarea id="qReportText" class="inp mt8" rows="2" placeholder="补充说明（可选）：你认为哪里有问题？"></textarea>
    <div class="row mt8" style="flex-wrap:wrap;gap:6px">
      <button class="btn sm sec" id="qAiReview" type="button">🤖 AI 复核这道题</button>
      <button class="btn sm" id="qReportSave" type="button">提交报错</button>
      <button class="btn sm ghost" type="button" onclick="closeSheet()">取消</button>
    </div>
    <div id="qAiReviewOut"></div>`);
  document.querySelectorAll("[data-rr]").forEach((b) => (b.onclick = () => {
    reportCtx.picked = b.dataset.rr;
    document.querySelectorAll("[data-rr]").forEach((x) => x.className = "btn xs ghost");
    b.className = "btn xs";
  }));
  $("qAiReview").onclick = async () => {
    const out = $("qAiReviewOut");
    out.innerHTML = `<div class="ai-review-box"><span class="spin"></span> AI 教研员正在核对题干、选项与答案…</div>`;
    let d;
    try {
      d = await api("/api/ai/explain", POST({
        question: q.question || "", options: q.options || [], answer: q.answer || "",
        explanation: q.explanation || "", style: "verify", subject: q.subject || "",
      }));
    } catch (err) { d = { error: err && err.message ? err.message : "网络异常" }; }
    if (d && d.ok) out.innerHTML = `<div class="ai-review-box">${esc(d.content || "")}\n\n<span style="opacity:.75">复核结果仅供参考；如仍认为有误，请点「提交报错」并写明理由。</span></div>`;
    else out.innerHTML = `<div class="note mt8" style="color:var(--err)">AI 复核暂不可用：${esc(d && d.error || "请稍后再试")}。你仍可以提交报错。</div>`;
  };
  $("qReportSave").onclick = () => {
    try {
      const arr = JSON.parse(localStorage.getItem("eb_reports_v1") || "[]");
      arr.push({ id: q.id, reason: reportCtx.picked, text: ($("qReportText").value || "").trim(), at: Date.now() });
      localStorage.setItem("eb_reports_v1", JSON.stringify(arr.slice(-200)));
    } catch (e) { }
    closeSheet(); toast("已记录报错，感谢反馈");
  };
}

/* ---------- 成就 / 等级 ---------- */
function levelInfo(s) {
  const total = s.total_answered || 0;
  const level = Math.floor(total / 50) + 1;
  const cur = total % 50;
  const titles = ["初出茅庐", "小试牛刀", "渐入佳境", "刷题达人", "题海蛟龙", "登峰造极"];
  return { level, cur, need: 50, title: titles[Math.min(titles.length - 1, level - 1)], pct: Math.round(cur / 50 * 100) };
}
function buildAchievements(s, rev, mistakes) {
  const total = s.total_answered || 0, acc = s.accuracy || 0;
  const days = Object.keys(s.by_day || {}).length;
  const cleared = (mistakes || []).filter((m) => m.status === "已消灭").length;
  const list = [
    { i: "🌱", name: "初次开刷", desc: "完成第 1 道题", ok: total >= 1, p: Math.min(1, total / 1) },
    { i: "💯", name: "百题斩", desc: "累计答 100 题", ok: total >= 100, p: Math.min(1, total / 100) },
    { i: "🏆", name: "千题斩", desc: "累计答 1000 题", ok: total >= 1000, p: Math.min(1, total / 1000) },
    { i: "🎯", name: "神射手", desc: "答满 20 题且正确率 ≥ 80%", ok: total >= 20 && acc >= 80, p: total >= 20 ? Math.min(1, acc / 80) : 0 },
    { i: "🔥", name: "连续 3 天", desc: "连续 3 天保持练习", ok: (s.streak || 0) >= 3, p: Math.min(1, (s.streak || 0) / 3) },
    { i: "🗓️", name: "坚持一周", desc: "累计 7 天有学习记录", ok: days >= 7, p: Math.min(1, days / 7) },
    { i: "🧹", name: "错题清道夫", desc: "消灭 10 道错题", ok: cleared >= 10, p: Math.min(1, cleared / 10) },
    { i: "📚", name: "复习标兵", desc: "建立 20 张复习卡", ok: (rev.total_cards || 0) >= 20, p: Math.min(1, (rev.total_cards || 0) / 20) },
  ];
  return list;
}
function chartSvg(values, labels, opts = {}) {
  const w = 560, h = opts.height || 140, padB = 20, padT = 8, gap = 5;
  const max = Math.max(1, ...values);
  const bw = (w - gap * Math.max(0, values.length - 1)) / Math.max(1, values.length);
  let bars = "";
  values.forEach((v, i) => {
    const bh = Math.max(2, Math.round((v / max) * (h - padB - padT)));
    const x = i * (bw + gap), y = h - padB - bh;
    const color = (opts.colors && opts.colors[i]) || "var(--p)";
    bars += `<rect x="${x.toFixed(1)}" y="${y}" width="${bw.toFixed(1)}" height="${bh}" rx="3" fill="${color}"><title>${esc(labels[i])}：${v}</title></rect>`;
    if (labels[i] && (values.length <= 16 || i % 2 === 0)) bars += `<text x="${(x + bw / 2).toFixed(1)}" y="${h - 5}" font-size="9" text-anchor="middle" fill="var(--mu)">${esc(labels[i])}</text>`;
  });
  return `<svg class="chart-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img">${bars}</svg>`;
}
function hBar(label, pct, extra) {
  const v = Math.max(0, Math.min(100, Math.round(pct)));
  const cls = v >= 80 ? "ok" : v >= 60 ? "warn" : "err";
  return `<div class="hbar"><div class="row"><span>${esc(label)}</span><span class="note">${extra || (v + "%")}</span></div>
    <div class="hbar-track"><i class="${cls}" style="width:${v}%"></i></div></div>`;
}
function last14Days() {
  const out = [];
  const now = new Date();
  for (let i = 13; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
  }
  return out;
}

/* ---------- 错题本增强：错因/笔记、导出 ---------- */
window.editMistake = (mi) => {
  const m = (window.__mistakes || [])[mi];
  if (!m) { toast("数据丢失"); return; }
  const reasons = [...new Set([...MISTAKE_REASONS, "概念不清", "粗心审题", "计算失误", "方法不会", "记忆模糊", "时间不够"])];
  openSheet(`<h3>✏️ 错因归类与笔记</h3>
    <div class="note q">${esc(String(m.question || "").slice(0, 100))}</div>
    <label class="mt8">错误原因</label>
    <select id="mkReasonEdit" class="inp">${reasons.map((r) => `<option ${r === (m.reason || "未分类") ? "selected" : ""}>${r}</option>`).join("")}</select>
    <label class="mt8">我的笔记</label>
    <textarea id="mkNoteEdit" class="inp" rows="3" placeholder="记录踩坑点、正确思路、下次如何避免…">${esc(m.note || "")}</textarea>
    <div class="row mt8"><button class="btn sm" id="mkEditSave">保存</button><button class="btn sm ghost" onclick="closeSheet()">取消</button></div>`);
  $("mkEditSave").onclick = async () => {
    const d = await api("/api/mistakes/update", POST({
      id: m.id, qid: m.qid || "", reason: $("mkReasonEdit").value, note: $("mkNoteEdit").value.trim(),
    }));
    if (d.error) { toast(d.error); return; }
    closeSheet(); toast("已保存"); loadMistakes();
  };
};
function exportMistakes() {
  const items = (window.__mistakes || []).filter((m) => mistakeFilter ? m.status === mistakeFilter : true);
  if (!items.length) { toast("当前列表没有错题"); return; }
  let md = `# 错题本（${todayStr()} 导出，共 ${items.length} 题）\n\n`;
  items.forEach((m, i) => {
    md += `## ${i + 1}. ${m.subject || m.stage || "未分类"}${m.knowledge ? " · " + m.knowledge : ""}\n\n`;
    md += `${m.question}\n\n`;
    (m.options || []).forEach((o) => { md += `- ${o}\n`; });
    md += `\n**我的答案**：${m.answer || "—"}　**正确答案**：${m.correct_answer || "—"}　**错因**：${m.reason || "未分类"}　**状态**：${m.status || ""}\n\n`;
    if (m.note) md += `> 笔记：${m.note}\n\n`;
    if (m.explanation) md += `**解析**：${m.explanation}\n\n`;
    md += `---\n\n`;
  });
  const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `错题本-${todayStr()}.md`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast("已导出 Markdown");
}

/* ---------------- 绑定 ---------------- */
function bind() {
  document.querySelectorAll(".botnav button").forEach((b) => (b.onclick = () => go(b.dataset.v)));
  document.querySelectorAll("#practiceSubnav button").forEach((b) => (b.onclick = () => go(b.dataset.v)));
  $("btnQSearch").onclick = searchQuestionBank;
  $("qSearchInput").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); searchQuestionBank(); } });
  $("btnMkRefresh").onclick = () => loadMistakes();
  $("btnMkExport").onclick = exportMistakes;
  $("btnExamStart").onclick = startExam;
  $("btnExamOffline").onclick = offlineExamPack;
  $("btnPlanGen").onclick = genPlan;
  $("btnChatSend").onclick = sendChat;
  $("chatInput").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendChat(); } });
  // —— v2 新增：画像 / 资料 / 溯源出题 / 资料中枢 ——
  $("btnEditProfile").onclick = startOnboard;
  $("hlFind").onclick = () => go("sources");
  $("hlBank").onclick = openBankSheet;
  $("btnRefreshAdvice").onclick = loadHomeAdvice;
  $("btnMatImport").onclick = importMaterial;
  $("matFile").onchange = onFileSelected;
  $("btnMatGen").onclick = generateFromMaterial;
  $("btnHubSearch").onclick = renderHubSearch;
  $("hubKw").addEventListener("keydown", (e) => { if (e.key === "Enter") renderHubSearch(); });
  $("btnPanFav").onclick = async () => {
    const d = await api("/api/pan-search", POST({ action: "add", title: $("panFavTitle").value.trim(), url: $("panFavUrl").value.trim() }));
    if (d.error) { toast(d.error); return; }
    $("panFavTitle").value = ""; $("panFavUrl").value = ""; toast("已收藏"); loadHubFavs();
  };
  $("btnRescan").onclick = async () => { await refreshAi(); await loadSettings(); toast("扫描完成"); };
  $("btnLlmSave").onclick = saveLlm;
  $("btnLlmTest").onclick = testLlm;
  $("btnMyBankView").onclick = viewMyBank;
  $("btnMyBankClear").onclick = clearMyBank;
  $("btnAbout").onclick = about;
  $("btnBackup").onclick = downloadBackup;
  const importButton = $("btnImportBackup");
  const backupInput = $("backupFile");
  if (importButton && backupInput && window.EXAMBOOST_SUPABASE_DATA_ENABLED === true) {
    importButton.hidden = false;
    importButton.onclick = () => backupInput.click();
    backupInput.onchange = async () => {
      const file = backupInput.files && backupInput.files[0];
      backupInput.value = "";
      if (!file) return;
      try {
        if (file.size > 5_000_000) throw new Error("备份超过 5 MB 上限，请拆分或先压缩数据");
        const raw = await file.text();
        const archive = JSON.parse(raw);
        if (archive?.app !== "ExamBoost" || archive?.format_version !== 2 ||
            !archive.datasets || typeof archive.datasets !== "object" ||
            Object.keys(archive.datasets).length !== 19 || archive.dataset_count !== 19) {
          throw new Error("不是完整的 kk-Ai ExamBoost v2 备份，必须包含全部 19 类数据");
        }
        const key = siteAccountKey();
        if (!key) throw new Error("当前账号尚未登录，不能导入到账号数据空间");
        const confirmed = window.confirm(
          "即将把这份完整备份导入当前登录账号。它会覆盖该账号已有的 19 类学习数据，不能自动合并。\n\n请确认这是正确账号且已另外保存当前数据。继续导入吗？"
        );
        if (!confirmed) return;
        importButton.disabled = true;
        importButton.textContent = "正在校验并导入…";
        const target = new URL("/examboost-data/data", location.origin);
        target.searchParams.set("action", "import");
        const response = await fetch(target, {
          method: "POST",
          headers: {
            Authorization: "Bearer " + key,
            "Content-Type": "application/json",
          },
          body: raw,
        });
        const responseText = await response.text();
        if (!response.ok) {
          let message = responseText;
          try { const result = JSON.parse(responseText); message = result.error || responseText; } catch (_) {}
          throw new Error("导入失败：" + message);
        }
        const imported = Number(JSON.parse(responseText));
        if (imported !== 19) throw new Error("导入结果异常：服务端确认写入 " + imported + " 类数据");
        toast("19 类学习数据已导入当前账号，正在刷新页面");
        setTimeout(() => location.reload(), 900);
      } catch (error) {
        toast(error && error.message ? error.message : "备份导入失败");
      } finally {
        importButton.disabled = false;
        importButton.textContent = "导入完整备份";
      }
    };
  }
  $("btnReset").onclick = resetData;
  document.querySelectorAll("#mkFilter button").forEach((b) => (b.onclick = () => {
    mistakeFilter = b.dataset.f;
    document.querySelectorAll("#mkFilter button").forEach((x) => x.className = "btn xs sec");
    b.className = "btn xs";
    loadMistakes();
  }));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeSheet();
    if (currentView === "exam" && exam && !exam.submitted && !e.target.matches("input,textarea,select")) {
      const k = String(e.key || "").toLowerCase();
      if (k === "m") { e.preventDefault(); window.toggleExamMark(); return; }
      if (e.key === "ArrowLeft") { e.preventDefault(); window.examJump(exam.idx - 1); return; }
      if (e.key === "ArrowRight") { e.preventDefault(); window.examJump(exam.idx + 1); return; }
      if (!exam.paused && /^[1-6a-f]$/.test(k)) {
        const q = exam.list[exam.idx];
        const idx = /^\d$/.test(k) ? (+k - 1) : (k.charCodeAt(0) - 97);
        const op = (q.options || [])[idx];
        if (op != null) {
          const L = /^[A-F][..、)）]/.test(String(op).trim()) ? String(op).trim()[0].toUpperCase() : String.fromCharCode(65 + idx);
          exam.answers[q.id] = L; saveExamDraft(); renderExam();
        }
        return;
      }
    }
    if (/^[1-6]$/.test(e.key) && currentView === "practice" && !e.target.matches("input,textarea,select")) {
      const q = quiz.list[quiz.idx];
      if (q && !quiz.answered[q.id]) {
        const i = +e.key - 1;
        if (i < (q.options || []).length) {
          const L = /^[A-F][..、)）]/.test(q.options[i].trim()) ? q.options[i].trim()[0].toUpperCase() : String.fromCharCode(65 + i);
          answer(L);
        }
      }
    }
    if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && currentView === "practice") {
      const btn = e.key === "ArrowLeft" ? $("qPrev") : $("qNext");
      if (btn && !btn.disabled) btn.click();
    }
  });
}

/* ============ 扫码添加大模型 ============ */
const QR_LIBS = [
  "https://cdn.jsdelivr.net/gh/davidshimjs/qrcodejs/qrcode.min.js",
  "https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js",
];
let _qrLibsLoaded = false;
async function ensureQrLibs() {
  if (_qrLibsLoaded && window.QRCode && window.jsQR) return true;
  try {
    for (const src of QR_LIBS) { if (!window.QRCode || !window.jsQR) await loadScript(src); }
    _qrLibsLoaded = !!(window.QRCode && window.jsQR);
  } catch (e) { _qrLibsLoaded = false; }
  return _qrLibsLoaded;
}
const QR_PLATFORMS = [
  { name: "Kilo 免费网关", desc: "无需 Key、无需登录，29+ 免费模型。扫码了解，回到工具直接选它即可用。", url: "https://kilo.ai" },
  { name: "DeepSeek 开放平台", desc: "低成本国产模型，扫码打开 API Key 页面获取 Key。", url: "https://platform.deepseek.com/api_keys" },
  { name: "阿里云百炼（通义千问）", desc: "新用户有免费额度，扫码打开 API-KEY 页面。", url: "https://bailian.console.aliyun.com/?apiKey=1" },
  { name: "硅基流动 SiliconFlow", desc: "含免费模型的开放平台，扫码查看模型与 Key。", url: "https://cloud.siliconflow.cn/models" },
];
async function renderQrPlatforms() {
  const box = $("qrPlatforms");
  if (!box) return;
  const ok = await ensureQrLibs();
  if (!ok) {
    box.innerHTML = `<div class="card tight"><div class="note">二维码库加载失败（需联网）。可直接点链接打开平台：<br>` +
      QR_PLATFORMS.map((p) => `<a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.name)} ↗</a>`).join(" · ") + `</div></div>`;
    return;
  }
  box.innerHTML = QR_PLATFORMS.map((p, i) => `
    <div class="card tight"><b>${esc(p.name)}</b>
      <div class="note">${esc(p.desc)}</div>
      <div id="qrPlat${i}" style="display:flex;justify-content:center;margin:8px 0"></div>
      <a class="btn xs ghost" href="${esc(p.url)}" target="_blank" rel="noopener" style="width:100%;text-align:center">或直接打开 ↗</a>
    </div>`).join("");
  QR_PLATFORMS.forEach((p, i) => {
    const el = $("qrPlat" + i);
    if (el) { try { new window.QRCode(el, { text: p.url, width: 120, height: 120, correctLevel: window.QRCode.CorrectLevel.M }); } catch (e) { el.innerHTML = `<span class="note">二维码生成失败</span>`; } }
  });
}
function _llmConfigPayload() {
  return {
    type: "examboost-llm",
    base_url: $("llmUrl").value.trim(),
    model: $("llmModel").value.trim(),
    api_key: $("llmKey").value.trim(),
  };
}
async function genMyQr() {
  const box = $("qrMineBox");
  const ok = await ensureQrLibs();
  const payload = _llmConfigPayload();
  const codeStr = "EXAMBOOST_LLM:" + JSON.stringify(payload);
  if (!payload.base_url) { toast("请先在上方填写 Base URL 和模型 ID"); return; }
  if (!ok) {
    box.innerHTML = `<div class="card tight"><div class="note">二维码库未加载，复制下面的配置码文本发给另一台设备粘贴导入：</div>
      <textarea class="inp mt4" rows="3" readonly>${esc(codeStr)}</textarea></div>`;
    return;
  }
  box.innerHTML = `<div class="card tight"><div class="note">用另一台设备「扫码/传图导入」扫这个码即可同步配置（含 Key，勿公开）：</div>
    <div id="qrMine" style="display:flex;justify-content:center;margin:8px 0"></div>
    <details><summary class="note" style="cursor:pointer">或复制配置码文本</summary>
    <textarea class="inp mt4" rows="3" readonly>${esc(codeStr)}</textarea></details></div>`;
  const el = $("qrMine");
  try { new window.QRCode(el, { text: codeStr, width: 160, height: 160, correctLevel: window.QRCode.CorrectLevel.M }); }
  catch (e) { el.innerHTML = `<span class="note">生成失败，请用下方文本</span>`; }
}
function _applyLlmConfig(obj) {
  if (!obj || obj.type !== "examboost-llm") return false;
  if (obj.base_url) $("llmUrl").value = obj.base_url;
  if (obj.model) $("llmModel").value = obj.model;
  if (obj.api_key) $("llmKey").value = obj.api_key;
  return true;
}
function _parseConfigText(text) {
  const t = String(text || "").trim();
  const i = t.indexOf("{");
  if (i < 0) return null;
  try { return JSON.parse(t.slice(i)); } catch (e) { return null; }
}
async function scanImportFile(file) {
  const box = $("qrScanBox");
  const ok = await ensureQrLibs();
  if (!ok) { box.innerHTML = `<div class="card tight err">二维码识别库加载失败（需联网）。可改用下方粘贴配置码。</div>`; return; }
  const img = new Image();
  const url = URL.createObjectURL(file);
  img.onload = async () => {
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1200 / Math.max(img.width, img.height));
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const code = window.jsQR(data.data, canvas.width, canvas.height);
    URL.revokeObjectURL(url);
    if (!code || !code.data) { box.innerHTML = `<div class="card tight err">没识别到二维码，换清晰的图或直接用粘贴导入</div>`; return; }
    const obj = _parseConfigText(code.data);
    if (obj && _applyLlmConfig(obj)) {
      box.innerHTML = `<div class="card tight ok">✅ 已识别配置：${esc(obj.base_url || "")} · ${esc(obj.model || "")}。点上方「保存」生效。</div>`;
      toast("配置已填入，记得点保存");
    } else {
      box.innerHTML = `<div class="card tight err">二维码内容不是 kk-Ai ExamBoost 配置码</div>`;
    }
  };
  img.onerror = () => { box.innerHTML = `<div class="card tight err">图片加载失败</div>`; };
  img.src = url;
}
function bindQrActions() {
  const bm = $("btnQrMine");
  if (bm && !bm.__bound) { bm.__bound = true; bm.onclick = genMyQr; }
  const bs = $("btnQrScan");
  const fi = $("qrScanFile");
  if (bs && fi && !bs.__bound) {
    bs.__bound = true;
    bs.onclick = () => fi.click();
    fi.onchange = (e) => { const f = e.target.files[0]; if (f) scanImportFile(f); };
  }
  // 粘贴导入入口（追加到扫码卡片）
  const box = $("qrScanBox");
  if (box && !box.__init) {
    box.__init = true;
    box.innerHTML = `<div class="card tight"><div class="note">或粘贴配置码文本导入：</div>
      <textarea id="qrPasteBox" class="inp mt4" rows="2" placeholder="粘贴 EXAMBOOST_LLM:{...} 配置码"></textarea>
      <button class="btn sm sec mt4" id="btnQrPaste">导入粘贴的配置</button></div>`;
    $("btnQrPaste").onclick = () => {
      const obj = _parseConfigText($("qrPasteBox").value);
      if (obj && _applyLlmConfig(obj)) { toast("配置已填入，记得点保存"); $("qrScanBox").querySelector(".card").classList.add("ok"); }
      else toast("配置码格式不对");
    };
  }
}


/* Same-origin host embedding: report content height so the parent page can
   scroll normally instead of trapping the app inside a nested 1000px viewport. */
let embedHeightFrame = 0;
function notifyEmbeddedHeight() {
  if (window.parent === window) return;
  const height = Math.max(
    document.documentElement ? document.documentElement.scrollHeight : 0,
    document.body ? document.body.scrollHeight : 0,
  );
  if (height > 0) {
    window.parent.postMessage({ type: "examboost-size", height }, location.origin);
  }
}
function scheduleEmbedHeight() {
  if (window.parent === window || embedHeightFrame) return;
  embedHeightFrame = requestAnimationFrame(() => {
    embedHeightFrame = 0;
    notifyEmbeddedHeight();
  });
}
if (window.parent !== window) {
  window.addEventListener("load", scheduleEmbedHeight);
  window.addEventListener("resize", scheduleEmbedHeight);
  document.addEventListener("click", scheduleEmbedHeight, true);
  if ("ResizeObserver" in window && document.body) {
    new ResizeObserver(scheduleEmbedHeight).observe(document.body);
  }
  if ("MutationObserver" in window && document.body) {
    const embedObserver = new MutationObserver(scheduleEmbedHeight);
    embedObserver.observe(document.body, { childList: true, subtree: true, characterData: true });
  }
  scheduleEmbedHeight();
  // 告诉父页子应用已就绪，父页据此贴平登录态与高度
  try { window.parent.postMessage({ type: "seam-ready" }, location.origin); } catch (_) {}
}

/* ---------------- 启动 ---------------- */
function viewFromHash() {
  const h = String(location.hash || "").replace(/^#\/?/, "").trim();
  return VIEWS[h] ? h : null;
}

(async function boot() {
  bind();
  bindOnboard();
  renderTabs();
  refreshAiChip();   // 并行探测，不阻塞首屏/引导；首启跳过引导后也能得到真实状态
  // 先加载画像，决定是否弹引导
  obProfileData = await api("/api/profile");
  const prof = obProfileData.profile || {};
  if (!prof.onboarded) {
    startOnboard();   // 首启：先问身份，不上来刷题
    return;
  }
  // 入口优先级：地址栏 hash（PWA 快捷方式）> 上次停留页 > 首页
  let start = viewFromHash();
  if (!start) { try { start = localStorage.getItem("eb_view"); } catch (e) { } }
  if (start && VIEWS[start] && start !== "home") go(start); else loadHome();
  window.addEventListener("hashchange", () => {
    const v = viewFromHash();
    if (v && v !== currentView) go(v);
  });
  const s = await api("/api/status");
  if (s.version) $("topSub").textContent = `综合备考引擎 v${s.version} · ${s.total_questions || 0} 题`;
  await refreshAiChip();
  const backupNote = $("backupNote");
if (backupNote && window.EXAMBOOST_SUPABASE_DATA_ENABLED === true) {
  backupNote.textContent = "完整账号备份：导出当前登录账号的 19 类学习数据并带 SHA-256 校验。导入会覆盖当前账号数据，模型密钥不包含在备份中。";
}
const backupButton = $("btnBackup");
if (backupButton && window.EXAMBOOST_SUPABASE_DATA_ENABLED === true) {
  backupButton.textContent = "下载完整账号备份";
}
if ("serviceWorker" in navigator) {
    const appScope = location.pathname.startsWith("/examboost-app/") ? "/examboost-app/" : "/";
    navigator.serviceWorker.register(appScope + "sw.js", { scope: appScope }).catch(() => {});
  }
})();
