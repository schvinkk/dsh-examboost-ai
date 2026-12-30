// kk-Ai ExamBoost data API authenticated through the site's existing ai-auth account system.
import {
  addCheckin, addMistake, addNote, applyAnswer, buildStats, calcStreak, clearMistake,
  deleteMistake, deleteNote, dueCards, fsrsDueCount, generatePlan, gradeAnswer, listMistakes,
  normalizeProfile, normalizeQuestion, profileGreeting, questionFacets, questionFacetsV2, queryQuestions, gradeMatches,
  reviewSummary, SEED_QUESTIONS, STAGES, EXAM_GOALS, updateKnowledge, fsrsReview, fsrsRetrievability, findSensitiveDataKeys,
  K12_SUBJECTS, k12Meta, k12Topics, k12TopicDetail, k12PrereqChain, k12Subgraph,
  k12FilterQuestions, k12Search, k12DiagnosePack, k12ConvertQuestion,
  normalizePaperBlueprint, assemblePaperFromBank, suggestPaperBlueprint, paperBrief, renderPaperHtml,
  updateMistake,
  parsePaperTemplate, blueprintFromTemplate, splitMaterialPassages, makeMaterial,
  parsePaperText, paperSanitizeTemplate, paperReconstructFromText, paperReconstructPrompt,
  paperParseReconstructed, paperNormLayout,
  buildLearningReport, OFFICIAL_SOURCES, RESOURCE_SEARCH, recommendedOfficialSources,
  makeSource, mutatePanFavorites, marketPayload,
  aiSectionPrompt, paperTemplatePrompt,
  buildExamLog, examLogBrief, ruleGradePayload, mergeAiGradeResults,
} from "./domain.mjs";
import {
  EXAMBOOST_AI_SYSTEM_PROMPT, groundedSystemPrompt, buildGroundedGeneratePrompt,
  parseJsonArray, parseJsonObject, parseAiQuestions, buildQuizHtml, matchMaterialParagraph,
} from "./ai.mjs";
// Custom account keys are validated by ai-auth; the service-role key stays inside this function.
const DATASETS = new Set([
  "stats", "mistakes", "knowledge", "cards", "plan", "checkin", "notes",
  "sources_custom", "pan_favorites", "questions_custom", "questions_ai",
  "exam_log", "profile", "materials", "papers", "market_installed",
  "k12_questions", "paper_templates", "reports",
]);
const AUTH_BASE = Deno.env.get("EXAMBOOST_AUTH_URL") ?? "https://kcbnsjcrhnekkltdxuhi.supabase.co/functions/v1/ai-auth/ai";
const ALLOWED_ORIGINS = new Set([
  "https://xiaokai-useful-box.us.ci",
  "https://schvinkk.github.io",
]);
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  const record = value as Record<string, unknown>;
  return "{" + Object.keys(record).sort().map(
    (key) => JSON.stringify(key) + ":" + canonicalJson(record[key])
  ).join(",") + "}";
}
async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

const BANK_COMMIT = "9f56d09cbd649f7a67fb49c9fffd7f71f74ac38e";
const BANK_BASE = (Deno.env.get("EXAMBOOST_BANK_BASE") ??
  "https://xiaokai-useful-box.us.ci/examboost-bank").replace(/\/$/, "");
const BANK_FALLBACK_BASE = "https://raw.githubusercontent.com/schvinkk/kk-ai-examboost/" + BANK_COMMIT + "/app/data_bank";
const BANK_FILES = [
  "gongkao_shenlun", "gongkao_xingce", "kaogong",
  "kaoyan_english", "other", "poetry_recite",
];
const BANK_PREFIXES: Record<string, string> = {
  gks: "gongkao_shenlun",
  gkx: "gongkao_xingce",
  kg: "kaogong",
  kye: "kaoyan_english",
  qt: "other",
  pt: "poetry_recite",
  sj: "poetry_recite",
};
const bankCache = new Map<string, { at: number; questions: any[] }>();
const STATIC_APP_JSON = new Set(["sources.json", "pan_search.json", "open_resources.json"]);
const appJsonCache = new Map<string, { at: number; data: any }>();

async function loadStaticAppJson(filename: string): Promise<any> {
  if (!STATIC_APP_JSON.has(filename)) throw new Error("static_asset_not_allowed");
  const cached = appJsonCache.get(filename);
  if (cached && Date.now() - cached.at < 6 * 60 * 60 * 1000) return cached.data;
  const url = `https://raw.githubusercontent.com/schvinkk/kk-ai-examboost/${BANK_COMMIT}/app/${filename}`;
  const response = await fetch(url, { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error("static_data_unavailable");
  const data = await response.json();
  appJsonCache.set(filename, { at: Date.now(), data });
  return data;
}

let allBankCache: { at: number; questions: any[] } | null = null;
const recentAsked = new Map<number, string[]>();

const K12_DATA_BASE = (Deno.env.get("EXAMBOOST_K12_BASE") ??
  "https://xiaokai-useful-box.us.ci/examboost-k12").replace(/\/$/, "");
const K12_RAW_BASE = "https://raw.githubusercontent.com/schvinkk/kk-ai-examboost/" + BANK_COMMIT + "/app/data_k12";
const k12AssetCache = new Map<string, { at: number; data: any }>();
let k12ContextCache: { at: number; context: any } | null = null;

async function loadK12Asset(path: string): Promise<any> {
  const cached = k12AssetCache.get(path);
  if (cached && Date.now() - cached.at < 6 * 60 * 60 * 1000) return cached.data;
  const allowed = path === "topics.json" || path === "dependencies.json" ||
    /^questions\/(math|chinese|english|physics|chemistry|biology|history|geography|morality|politics|science|coding|ai_literacy)\.json$/.test(path);
  if (!allowed) throw new Error("k12_asset_not_allowed");
  let response = await fetch(`${K12_DATA_BASE}/${path}`, { headers: { accept: "application/json" } });
  if (!response.ok) response = await fetch(`${K12_RAW_BASE}/${path}`, { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error("k12_data_unavailable");
  const data = await response.json();
  k12AssetCache.set(path, { at: Date.now(), data });
  return data;
}

async function loadK12Context(): Promise<any> {
  if (k12ContextCache && Date.now() - k12ContextCache.at < 6 * 60 * 60 * 1000) return k12ContextCache.context;
  const [topicsRaw, dependenciesRaw] = await Promise.all([
    loadK12Asset("topics.json"), loadK12Asset("dependencies.json"),
  ]);
  const topics = Array.isArray(topicsRaw) ? topicsRaw : [];
  const topicsById = new Map(topics.map((topic) => [topic.id, topic]));
  const deps: Record<string, string[]> = {};
  const rdeps: Record<string, string[]> = {};
  const edgeStrength: Record<string, string> = {};
  for (const edge of Array.isArray(dependenciesRaw) ? dependenciesRaw : []) {
    (deps[edge.topicId] ||= []).push(edge.prerequisiteId);
    (rdeps[edge.prerequisiteId] ||= []).push(edge.topicId);
    edgeStrength[`${edge.topicId}|${edge.prerequisiteId}`] = edge.strength || "hard";
  }
  const questionsBySubject: Record<string, any[]> = {};
  const questionIndex: Record<string, any[]> = {};
  const subjectFiles = await Promise.all(K12_SUBJECTS.map(async ([code]) => {
    const raw = await loadK12Asset(`questions/${code}.json`).catch(() => []);
    return [code, raw] as const;
  }));
  for (const [code, raw] of subjectFiles) {
    const mapped = (Array.isArray(raw) ? raw : [])
      .map((question) => k12ConvertQuestion(code, question, topicsById));
    const converted = mapped.filter((question): question is NonNullable<typeof question> => question !== null);
    questionsBySubject[code] = converted;
    for (const question of converted) (questionIndex[question.topicId] ||= []).push(question);
  }
  const qindex = Object.fromEntries(Object.entries(questionIndex).map(([id, list]) => [id, list.length]));
  const context = {
    topics, topicsById, deps, rdeps, edgeStrength,
    questionsBySubject, questionIndex,
    allQuestions: Object.values(questionsBySubject).flat(),
    qindex,
  };
  k12ContextCache = { at: Date.now(), context };
  return context;
}

async function loadBankFile(stem: string): Promise<any[]> {
  const cached = bankCache.get(stem);
  if (cached && Date.now() - cached.at < 6 * 60 * 60 * 1000) return cached.questions;
  let response = await fetch(`${BANK_BASE}/${stem}.json`, { headers: { accept: "application/json" } });
  if (!response.ok) {
    response = await fetch(`${BANK_FALLBACK_BASE}/${stem}.json`, { headers: { accept: "application/json" } });
  }
  if (!response.ok) throw new Error("question_bank_unavailable");
  const raw = await response.json();
  if (!Array.isArray(raw)) throw new Error("question_bank_invalid");
  const questions = raw.map((item) => normalizeQuestion(item, stem)).filter(Boolean);
  bankCache.set(stem, { at: Date.now(), questions });
  return questions;
}

async function loadBuiltinQuestions(): Promise<any[]> {
  if (allBankCache && Date.now() - allBankCache.at < 6 * 60 * 60 * 1000) return allBankCache.questions;
  const files = await Promise.all(BANK_FILES.map(loadBankFile));
  const seen = new Set<string>();
  const questions: any[] = [];
  for (const item of [...files.flat(), ...SEED_QUESTIONS.map((q) => normalizeQuestion(q, "seed"))]) {
    if (item && !seen.has(item.id)) {
      seen.add(item.id);
      questions.push(item);
    }
  }
  allBankCache = { at: Date.now(), questions };
  return questions;
}

async function loadAllExamQuestions(
  supabaseUrl: string, serviceKey: string, accountId: number,
): Promise<any[]> {
  const [builtin, user, k12] = await Promise.all([
    loadBuiltinQuestions(), loadUserQuestions(supabaseUrl, serviceKey, accountId), loadK12Context(),
  ]);
  return [...builtin, ...user, ...k12.allQuestions];
}

async function loadUserQuestions(
  supabaseUrl: string, serviceKey: string, accountId: number,
): Promise<any[]> {
  const [custom, ai] = await Promise.all([
    readUserDataset(supabaseUrl, serviceKey, accountId, "questions_custom", []),
    readUserDataset(supabaseUrl, serviceKey, accountId, "questions_ai", []),
  ]);
  const merged = [
    ...(Array.isArray(custom) ? custom.map((q) => normalizeQuestion(q, "custom")) : []),
    ...(Array.isArray(ai) ? ai.map((q) => normalizeQuestion(q, "ai")) : []),
  ];
  return merged.filter((question): question is NonNullable<typeof question> => question !== null);
}

async function getQuestionById(
  qid: string, supabaseUrl: string, serviceKey: string, accountId: number,
): Promise<any | null> {
  const seed = SEED_QUESTIONS.map((q) => normalizeQuestion(q, "seed")).find((q) => q?.id === qid);
  if (seed) return seed;
  const prefix = qid.split("_")[0];
  const stem = BANK_PREFIXES[prefix];
  if (stem) {
    const questions = await loadBankFile(stem);
    const match = questions.find((q) => q.id === qid);
    if (match) return match;
  }
  const userQuestions = await loadUserQuestions(supabaseUrl, serviceKey, accountId);
  const userMatch = userQuestions.find((q) => q.id === qid);
  if (userMatch) return userMatch;
  const allBuiltin = await loadBuiltinQuestions();
  const builtinMatch = allBuiltin.find((q) => q.id === qid);
  if (builtinMatch) return builtinMatch;
  if (qid.startsWith("k12_")) {
    const k12 = await loadK12Context();
    return k12.allQuestions.find((q: any) => q.id === qid) || null;
  }
  return null;
}

function shuffle(items: any[]): any[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function pickWithoutRepeat(pool: any[], count: number, accountId: number): any[] {
  const history = recentAsked.get(accountId) ?? [];
  const recent = new Set(history.slice(-Math.max(20, Math.floor(pool.length / 2))));
  const fresh = pool.filter((q) => !recent.has(q.id));
  const picked = shuffle(fresh.length ? fresh : pool).slice(0, Math.min(count, fresh.length || pool.length));
  const next = [...history, ...picked.map((q) => q.id)];
  recentAsked.set(accountId, next.length > 2000 ? next.slice(-1000) : next);
  return picked;
}

const AI_KILO_BASE = "https://ai-gateway.kilo.ai/api/v1";
const AI_ANON_BASE = "https://text.pollinations.ai/v1";
const AI_KILO_MODELS = ["kilo-auto/free", "openrouter/free", "nvidia/nemotron-3.5-lightning:free"];
const AI_SYSTEM_PROMPT = "你是 kk-Ai ExamBoost 综合备考导师，服务考公考编、考研、四六级、K12、职业资格等各学段学习者。规则：1) 中文回答，简洁分点，先给结论再讲思路；2) 不编造真题、政策原文、分数线和官方数据，不确定就直说不确定；3) 出题类请求必须给唯一正确答案和可核验的推导；4) 讲解题时先点出考查知识点，再给解题步骤，最后给易错提醒；5) 不承诺上岸或提分幅度。";

function aiContent(data: any): string {
  const choice = (data?.choices || [])[0] || {};
  const message = choice.message || {};
  const value = message.content ?? choice.text ?? "";
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) return value.map((part) => typeof part === "string" ? part : String(part?.text || "")).join("").trim();
  return "";
}

async function requestAiProvider(
  provider: string, model: string, messages: any[], options: any = {}, config: any = {},
): Promise<any> {
  let base = AI_KILO_BASE;
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json" };
  if (provider === "custom") {
    base = String(config.base_url || "").replace(/\/$/, "");
    if (config.api_key) headers.authorization = "Bearer " + String(config.api_key);
  } else if (provider === "kilo") {
    headers["http-referer"] = "https://kilo.ai/";
    headers["x-title"] = "kk-Ai ExamBoost";
    headers["user-agent"] = "kk-Ai-ExamBoost/4.5";
  } else {
    base = AI_ANON_BASE;
  }
  const payload: Record<string, unknown> = {
    model, messages,
    temperature: Number.isFinite(Number(options.temperature)) ? Number(options.temperature) : 0.7,
  };
  if (options.max_tokens) payload.max_tokens = Math.max(128, Math.min(20000, Number(options.max_tokens)));
  const response = await fetch(base.replace(/\/$/, "") + "/chat/completions", {
    method: "POST", headers, body: JSON.stringify(payload),
    signal: AbortSignal.timeout(Math.max(15000, Math.min(110000, Number(options.timeout_ms || 90000)))),
  });
  const text = await response.text();
  let data: any;
  try { data = JSON.parse(text); } catch { data = { error: text.slice(0, 600) }; }
  return { status: response.status, data, content: response.ok ? aiContent(data) : "" };
}

async function chatWithFallback(_req: Request, messages: any[], options: any = {}, config: any = {}): Promise<any> {
  const preferred = String(options.provider || "");
  // This migration path is intentionally free-only. It never calls the
  // account-balance relay or the metered llm-proxy; Kilo/Pollinations can rate-limit.
  const providers = [
    ...(config.base_url ? [{ id: "custom", models: [String(config.model || "default")] }] : []),
    { id: "kilo", models: AI_KILO_MODELS },
    { id: "anon", models: ["openai", "searchgpt"] },
  ];
  if (preferred) providers.sort((a, b) => (a.id === preferred ? -1 : b.id === preferred ? 1 : 0));
  const errors: string[] = [];
  for (const provider of providers) {
    for (const [index, model] of provider.models.entries()) {
      try {
        const result = await requestAiProvider(provider.id, model, messages, options, config);
        if (result.status === 200 && result.content) {
          return { ok: true, content: result.content, provider: provider.id, fallbacks: errors.length, errors };
        }
        const detail = result.data?.error?.message || result.data?.error || result.data?.detail || result.data?.message || result.status;
        errors.push(`${provider.id}/${model}: HTTP ${result.status} ${String(detail).slice(0, 180)}`);
        if ([402, 429].includes(result.status)) break;
        if (![400, 404, 503].includes(result.status) && index + 1 >= provider.models.length) break;
      } catch (error) {
        errors.push(`${provider.id}/${model}: ${String(error).slice(0, 180)}`);
        break;
      }
    }
  }
  return { ok: false, error: errors.slice(-3).join("；") || "没有可用的 AI 通道", errors };
}

function extractJsonPayload(raw: string): any {
  const text = String(raw || "").trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/gs, "");
  const match = text.match(/\{[\s\S]*\}/);
  try { return JSON.parse(match ? match[0] : text); } catch { return null; }
}

async function accountChat(
  supabaseUrl: string, serviceKey: string, accountId: number,
  req: Request, messages: any[], options: any = {},
): Promise<any> {
  const config = await readAccountLlmConfig(supabaseUrl, serviceKey, accountId);
  return await chatWithFallback(req, messages, options, config);
}

async function readAccountLlmConfig(
  supabaseUrl: string, serviceKey: string, accountId: number,
): Promise<Record<string, any>> {
  const url = new URL(`${supabaseUrl}/rest/v1/eb_account_settings`);
  url.searchParams.set("account_id", `eq.${accountId}`);
  url.searchParams.set("select", "llm_config");
  const response = await fetch(url, { headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}` } });
  if (!response.ok) throw new Error("account_settings_read_failed");
  const rows = await response.json();
  const config = Array.isArray(rows) && rows.length ? rows[0].llm_config : {};
  return config && typeof config === "object" && !Array.isArray(config) ? config : {};
}

async function writeAccountLlmConfig(
  supabaseUrl: string, serviceKey: string, accountId: number, config: Record<string, any>,
): Promise<void> {
  const response = await fetch(`${supabaseUrl}/rest/v1/eb_account_settings?on_conflict=account_id`, {
    method: "POST",
    headers: {
      apikey: serviceKey, authorization: `Bearer ${serviceKey}`,
      "content-type": "application/json", prefer: "resolution=merge-duplicates,return=minimal",
    },
    body: JSON.stringify({ account_id: accountId, llm_config: config, updated_at: new Date().toISOString() }),
  });
  if (!response.ok) throw new Error("account_settings_write_failed");
}

function maskedApiKey(value: string): string {
  const key = String(value || "");
  return key.length > 8 ? key.slice(0, 4) + "…" + key.slice(-4) : (key ? "已设置" : "");
}

function validCustomAiBase(value: unknown): string {
  const raw = String(value || "").trim();
  if (!raw) return "";
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error("Base URL 格式无效"); }
  const host = url.hostname.toLowerCase();
  const blockedHost = host === "localhost" || host.endsWith(".localhost") ||
    host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".lan") ||
    host === "metadata.google.internal" || host === "169.254.169.254" ||
    /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) || host === "0.0.0.0" || host === "::1";
  if (url.protocol !== "https:" || url.username || url.password || blockedHost) {
    throw new Error("自定义模型地址必须是公网 HTTPS 地址");
  }
  return raw.replace(/\/$/, "").slice(0, 400);
}

function accountAiProviders(config: Record<string, any> = {}) {
  const providers: any[] = [];
  if (config.base_url) providers.push({
    id: "custom", label: "自定义服务", desc: config.base_url,
    base_url: config.base_url, model: config.model || "", available: true,
    models: config.model ? [config.model] : [], error: "", anon: false, weight: 0,
  });
  providers.push({
    id: "kilo", label: "Kilo 免费网关（推荐）",
    desc: "无需 Key；上游免费额度和速率限制以服务方为准。",
    base_url: AI_KILO_BASE, model: AI_KILO_MODELS[0], available: true,
    models: AI_KILO_MODELS, error: "", anon: true, weight: 3,
  });
  providers.push({
    id: "anon", label: "Pollinations 匿名池（备用）",
    desc: "无需 Key；可能遇到共享速率限制。",
    base_url: AI_ANON_BASE, model: "openai", available: true,
    models: ["openai", "searchgpt"], error: "", anon: true, weight: 4,
  });
  const preferred = String(config.preferred || "");
  providers.sort((a, b) => (a.id === preferred ? -1 : b.id === preferred ? 1 : a.weight - b.weight));
  return providers;
}

async function testAiProvider(
  provider: string, config: Record<string, any>, selected: any,
): Promise<any> {
  let base = provider === "custom" ? String(config.base_url || "") :
    provider === "kilo" ? AI_KILO_BASE : provider === "anon" ? AI_ANON_BASE : "";
  if (!base) return { ok: false, provider, error: "没有可测试的模型通道" };
  const headers: Record<string, string> = { accept: "application/json" };
  if (provider === "custom" && config.api_key) headers.authorization = "Bearer " + String(config.api_key);
  if (provider === "kilo") {
    headers["http-referer"] = "https://kilo.ai/";
    headers["x-title"] = "kk-Ai ExamBoost";
  }
  try {
    const response = await fetch(base.replace(/\/$/, "") + "/models", {
      headers, signal: AbortSignal.timeout(12000),
    });
    const text = await response.text();
    let data: any = {};
    try { data = JSON.parse(text); } catch { data = {}; }
    const models = Array.isArray(data?.data) ? data.data.map((item: any) => item.id).filter(Boolean).slice(0, 40) :
      Array.isArray(data?.models) ? data.models.map((item: any) => item.id || item).filter(Boolean).slice(0, 40) : [];
    return { ok: response.ok, provider, label: selected?.label || provider, models, count: models.length,
      error: response.ok ? "" : `HTTP ${response.status}` };
  } catch {
    return { ok: false, provider, label: selected?.label || provider, models: [], count: 0, error: "通道暂时无法连接" };
  }
}

async function readUserDataset(
  supabaseUrl: string,
  serviceKey: string,
  accountId: number,
  dataset: string,
  fallback: unknown,
): Promise<any> {
  const restUrl = new URL(`${supabaseUrl}/rest/v1/eb_account_data`);
  restUrl.searchParams.set("account_id", `eq.${accountId}`);
  restUrl.searchParams.set("dataset", `eq.${dataset}`);
  restUrl.searchParams.set("select", "data");
  const response = await fetch(restUrl, { headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}` } });
  if (!response.ok) throw new Error("dataset_read_failed");
  const rows = await response.json();
  return Array.isArray(rows) && rows.length ? rows[0].data : fallback;
}

async function writeUserDataset(
  supabaseUrl: string,
  serviceKey: string,
  accountId: number,
  dataset: string,
  data: unknown,
): Promise<void> {
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/eb_upsert_account_dataset`, {
    method: "POST",
    headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, "content-type": "application/json" },
    body: JSON.stringify({ p_account_id: accountId, p_dataset: dataset, p_data: data, p_schema_version: 1 }),
  });
  if (!response.ok) throw new Error("dataset_write_failed");
}

async function writeUserDatasets(
  supabaseUrl: string,
  serviceKey: string,
  accountId: number,
  datasets: Record<string, unknown>,
): Promise<void> {
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/eb_upsert_account_datasets`, {
    method: "POST",
    headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, "content-type": "application/json" },
    body: JSON.stringify({ p_account_id: accountId, p_datasets: datasets, p_schema_version: 1 }),
  });
  if (!response.ok) throw new Error("dataset_write_failed");
}

const json = (body: unknown, status = 200, origin = "") =>
  new Response(JSON.stringify(body), { status, headers: {
    "content-type": "application/json; charset=utf-8", "cache-control": "no-store",
    ...(origin ? { "access-control-allow-origin": origin, vary: "Origin" } : {}),
  }});
function safePathId(route: string): string {
  const raw = route.split("/").pop() || "";
  try { return decodeURIComponent(raw); } catch { return raw; }
}

Deno.serve(async (req: Request) => {
  const requestOrigin = req.headers.get("origin") ?? "";
  if (requestOrigin && !ALLOWED_ORIGINS.has(requestOrigin)) return json({ error: "origin_not_allowed" }, 403);
  const origin = requestOrigin && ALLOWED_ORIGINS.has(requestOrigin) ? requestOrigin : "";
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: {
    ...(origin ? { "access-control-allow-origin": origin, vary: "Origin" } : {}),
    "access-control-allow-methods": "GET, PUT, POST, DELETE, OPTIONS",
    "access-control-allow-headers": "authorization, apikey, content-type",
    "access-control-max-age": "86400",
  }});
  if (req.method !== "GET" && req.method !== "PUT" && req.method !== "POST" && req.method !== "DELETE") return json({ error: "method_not_allowed" }, 405, origin);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const url = new URL(req.url);
  const route = url.searchParams.get("route") ?? "";

  // Public, non-sensitive health probe. User data routes still require the main-site account key.
  if (req.method === "GET" && route === "/api/health") {
    const configured = Boolean(supabaseUrl && serviceKey);
    return json({ ok: configured, app: "ExamBoost", name: "kk-Ai ExamBoost", version: "4.5.0", backend: "supabase",
      time: new Date().toISOString() }, configured ? 200 : 503, origin);
  }

  const authorization = req.headers.get("authorization") ?? "";
  if (!supabaseUrl || !serviceKey || !authorization.startsWith("Bearer ")) return json({ error: "authentication_required" }, 401, origin);

  // Reuse the existing main-site account. Never trust an account id supplied by the browser.
  const authResponse = await fetch(`${AUTH_BASE}/auth/me`, { headers: { authorization } });
  if (!authResponse.ok) return json({ error: "invalid_account_key" }, 401, origin);
  const account = await authResponse.json();
  const accountId = Number(account?.id ?? account?.user_id);
  if (!Number.isSafeInteger(accountId) || accountId <= 0) return json({ error: "invalid_account_key" }, 401, origin);

  if (req.method === "GET" && route) {
    try {
      if (route === "/api/config") {
        return json({ api_base: "", name: "kk-Ai ExamBoost", version: "4.5.0", backend: "supabase", k12: true, k12_version: "v2026.12.11" }, 200, origin);
      }
      if (route === "/api/export") {
        const names = [...DATASETS].sort();
        const entries = await Promise.all(names.map(async (name) => [
          name, await readUserDataset(supabaseUrl, serviceKey, accountId, name, null),
        ] as const));
        const datasets = Object.fromEntries(entries);
        const datasetCounts = Object.fromEntries(names.map((name) => {
          const value = datasets[name];
          const count = Array.isArray(value) || (value !== null && typeof value === "object")
            ? Object.keys(value).length : (value === null ? 0 : 1);
          return [name, count];
        }));
        const checksum = await sha256Hex(canonicalJson(datasets));
        return json({
          app: "ExamBoost", format_version: 2, exported: new Date().toISOString(),
          dataset_count: names.length, dataset_names: names, dataset_counts: datasetCounts,
          sha256: checksum, datasets,
        }, 200, origin);
      }
      if (route === "/api/status") {
        const [allQuestions, mistakes, knowledge, cards, stats, settings] = await Promise.all([
          loadAllExamQuestions(supabaseUrl, serviceKey, accountId),
          readUserDataset(supabaseUrl, serviceKey, accountId, "mistakes", []),
          readUserDataset(supabaseUrl, serviceKey, accountId, "knowledge", {}),
          readUserDataset(supabaseUrl, serviceKey, accountId, "cards", []),
          readUserDataset(supabaseUrl, serviceKey, accountId, "stats", {}),
          readAccountLlmConfig(supabaseUrl, serviceKey, accountId),
        ]);
        const mine = await loadUserQuestions(supabaseUrl, serviceKey, accountId);
        return json({
          initialized: true, version: "4.5.0", backend: "supabase", total_questions: allQuestions.length,
          builtin_questions: Math.max(0, allQuestions.length - mine.length),
          user_questions: mine.length,
          total_mistakes: Array.isArray(mistakes) ? mistakes.length : 0,
          total_knowledge: knowledge && typeof knowledge === "object" ? Object.keys(knowledge).length : 0,
          due_today: fsrsDueCount(Array.isArray(cards) ? cards : []),
          stats: stats || {}, ai_ready: true,
          ai_provider: accountAiProviders(settings)[0]?.id || "kilo",
        }, 200, origin);
      }
      if (route === "/api/offline-bank") {
        const onlyMine = url.searchParams.get("only") === "mine";
        const subjectFilter = String(url.searchParams.get("subject") || "").trim();
        let items = onlyMine
          ? await loadUserQuestions(supabaseUrl, serviceKey, accountId)
          : await loadAllExamQuestions(supabaseUrl, serviceKey, accountId);
        if (subjectFilter) items = items.filter((item) => String(item.subject || "").includes(subjectFilter));
        items = items.slice().sort((a, b) =>
          String(a.subject || "").localeCompare(String(b.subject || "")) ||
          String(a.id || "").localeCompare(String(b.id || "")));
        if (url.searchParams.get("subjects") === "1") {
          return json({ subjects: [...new Set(items.map((item) => String(item.subject || "").trim()).filter(Boolean))].sort() }, 200, origin);
        }
        const title = subjectFilter ? `${subjectFilter}题库` : (onlyMine ? "我的多科题库" : "kk-Ai ExamBoost 综合题库");
        const html = buildQuizHtml(title, "综合", items);
        const filename = encodeURIComponent(title + ".html");
        return new Response(html, { status: 200, headers: {
          "content-type": "text/html; charset=utf-8",
          "content-disposition": `attachment; filename*=UTF-8''${filename}`,
          "cache-control": "no-store",
          ...(origin ? { "access-control-allow-origin": origin, vary: "Origin" } : {}),
        }});
      }
      if (route === "/api/ai/providers" || route === "/api/ai/config") {
        const config = await readAccountLlmConfig(supabaseUrl, serviceKey, accountId);
        const providers = accountAiProviders(config);
        const active = providers[0] || null;
        if (route === "/api/ai/providers") {
          return json({
            providers, active: active?.id || null, ready: Boolean(active),
            hint: active ? "免费 AI 通道已配置；若上游限流会自动尝试备用通道" : "没有可用 AI 通道",
          }, 200, origin);
        }
        return json({
          base_url: config.base_url || "", model: config.model || "",
          has_key: Boolean(config.api_key), key_fingerprint: maskedApiKey(config.api_key || ""),
          preferred: config.preferred || "", auto: config.auto !== false,
          active: active ? { id: active.id, label: active.label, model: active.model, anon: active.anon } : null,
        }, 200, origin);
      }
      if (route === "/api/ai/test") {
        const config = await readAccountLlmConfig(supabaseUrl, serviceKey, accountId);
        const providers = accountAiProviders(config);
        const selectedId = url.searchParams.get("provider") || providers[0]?.id || "";
        const selected = providers.find((item) => item.id === selectedId);
        return json(await testAiProvider(selectedId, config, selected), 200, origin);
      }
      if (route === "/api/sources") {
        const [builtin, custom] = await Promise.all([
          loadStaticAppJson("sources.json"),
          readUserDataset(supabaseUrl, serviceKey, accountId, "sources_custom", []),
        ]);
        const customItems = Array.isArray(custom) ? custom : [];
        const builtinItems = Array.isArray(builtin) ? builtin : [];
        return json({ sources: [...builtinItems, ...customItems], total: builtinItems.length + customItems.length,
          builtin: builtinItems.length, custom: customItems.length }, 200, origin);
      }
      if (route === "/api/pan-search") {
        const [services, favorites] = await Promise.all([
          loadStaticAppJson("pan_search.json"),
          readUserDataset(supabaseUrl, serviceKey, accountId, "pan_favorites", []),
        ]);
        return json({ services, favorites: Array.isArray(favorites) ? favorites : [],
          service_count: Array.isArray(services) ? services.length : 0,
          total_favorites: Array.isArray(favorites) ? favorites.length : 0 }, 200, origin);
      }
      if (route === "/api/materials") {
        const materials = await readUserDataset(supabaseUrl, serviceKey, accountId, "materials", []);
        const list = Array.isArray(materials) ? materials : [];
        const brief = list.map((item) => Object.fromEntries(
          ["id", "name", "exam", "source_url", "char_count", "created"]
            .filter((key) => Object.prototype.hasOwnProperty.call(item || {}, key))
            .map((key) => [key, item[key]])
        ));
        return json({ materials: brief, total: brief.length }, 200, origin);
      }
      if (route.startsWith("/api/material/")) {
        const id = safePathId(route);
        const materials = await readUserDataset(supabaseUrl, serviceKey, accountId, "materials", []);
        const item = (Array.isArray(materials) ? materials : []).find((material) => material.id === id);
        return item ? json(item, 200, origin) : json({ error: "资料不存在" }, 404, origin);
      }
      if (route === "/api/sources/hub") {
        const profile = await readUserDataset(supabaseUrl, serviceKey, accountId, "profile", {});
        return json({ official: OFFICIAL_SOURCES, search: RESOURCE_SEARCH,
          recommended: recommendedOfficialSources(profile || {}), provenance: {
            material: { tag: "🟢", label: "来自你的资料", desc: "可追溯到资料和段落，能核对" },
            ai: { tag: "🟡", label: "AI 补充", desc: "AI 加的背景知识，可能和老师讲的不一样" },
            generated: { tag: "⚠️", label: "AI 生成", desc: "资料里没有，AI 自己编的，务必自己核对" },
          } }, 200, origin);
      }
      if (route === "/api/report") {
        const [stats, mistakes, knowledge, cards, checkin, papers] = await Promise.all([
          readUserDataset(supabaseUrl, serviceKey, accountId, "stats", {}),
          readUserDataset(supabaseUrl, serviceKey, accountId, "mistakes", []),
          readUserDataset(supabaseUrl, serviceKey, accountId, "knowledge", {}),
          readUserDataset(supabaseUrl, serviceKey, accountId, "cards", []),
          readUserDataset(supabaseUrl, serviceKey, accountId, "checkin", []),
          readUserDataset(supabaseUrl, serviceKey, accountId, "papers", []),
        ]);
        return json(buildLearningReport({ stats, mistakes, knowledge, cards, checkin, papers },
          url.searchParams.get("role") || "student"), 200, origin);
      }
      if (route === "/api/market") {
        const installed = await readUserDataset(supabaseUrl, serviceKey, accountId, "market_installed", []);
        return json(marketPayload(installed), 200, origin);
      }
      if (route === "/api/open-resources") {
        const resources = await loadStaticAppJson("open_resources.json");
        const all = Array.isArray(resources) ? resources : [];
        const group = url.searchParams.get("group") || "";
        const items = group ? all.filter((item) => item.group === group) : all;
        return json({ resources: items, total: items.length,
          integrated: all.filter((item) => item.integrated).length,
          applied: all.filter((item) => item.applied).length }, 200, origin);
      }
      if (route === "/api/open-resources/search") {
        const query = String(url.searchParams.get("q") || "").trim().slice(0, 80);
        const live = !["0", "false", "no"].includes(url.searchParams.get("live") || "1");
        const resources = await loadStaticAppJson("open_resources.json");
        const links = [];
        if (query) {
          for (const r of (Array.isArray(resources) ? resources : [])) {
            if (!r || !r.search_url) continue;
            links.push({
              id: r.id || "", name: r.name || "", group: r.group || "", kind: r.kind || "oer",
              license: r.license || "", url: String(r.search_url).replace("{q}", encodeURIComponent(query)),
            });
          }
        }
        let liveItems = [];
        if (query && live) {
          try {
            const resp = await fetch("https://api.openalex.org/works?search=" + encodeURIComponent(query) +
              "&per-page=6&select=id,display_name,publication_year,doi,open_access,primary_location,authorships,cited_by_count", {
              headers: { "User-Agent": "kk-Ai-ExamBoost/4.5 (open-education resource search)", accept: "application/json" },
              signal: AbortSignal.timeout(3500),
            });
            if (resp.ok) {
              const data = await resp.json();
              liveItems = (data?.results || []).map((w: any) => {
                const oa = w.open_access || {};
                const loc = w.primary_location || {};
                const source = loc.source || {};
                return {
                  title: w.display_name || "", year: w.publication_year || null, doi: w.doi || "",
                  url: oa.oa_url || loc.landing_page_url || w.doi || w.id || "",
                  is_oa: !!oa.is_oa, cited_by: w.cited_by_count || 0,
                  authors: (w.authorships || []).slice(0, 3).map((a: any) => a?.author?.display_name || "").filter(Boolean),
                  source: source.display_name || "",
                };
              });
            }
          } catch { liveItems = []; }
        }
        return json({ query, links, live: liveItems, live_source: "OpenAlex", live_count: liveItems.length }, 200, origin);
      }

      if (route === "/api/papers") {
        const papers = await readUserDataset(supabaseUrl, serviceKey, accountId, "papers", []);
        const list = Array.isArray(papers) ? papers : [];
        return json({ papers: list.map(paperBrief).reverse(), total: list.length }, 200, origin);
      }
      if (route === "/api/templates") {
        const templates = await readUserDataset(supabaseUrl, serviceKey, accountId, "paper_templates", []);
        const list = (Array.isArray(templates) ? templates : []).map((item) => paperSanitizeTemplate(item));
        return json({ templates: list.slice().reverse(), total: list.length }, 200, origin);
      }
      if (route === "/api/paper/blueprint") {
        const stageValue = url.searchParams.get("stage") || "";
        const subjectValue = url.searchParams.get("subject") || "";
        const gradeValue = url.searchParams.get("grade") || "";
        const chapterValue = url.searchParams.get("chapter") || "";
        const difficultyValue = Math.max(0, Math.min(3, Number.parseInt(url.searchParams.get("difficulty") || "0", 10) || 0));
        let pool = await loadAllExamQuestions(supabaseUrl, serviceKey, accountId);
        pool = queryQuestions(pool, [], { stage: stageValue, subject: subjectValue, grade: gradeValue,
          chapter: chapterValue, difficulty: difficultyValue });
        return json({ blueprint: suggestPaperBlueprint(pool), pool_size: pool.length,
          stage: stageValue, subject: subjectValue, grade: gradeValue, chapter: chapterValue }, 200, origin);
      }
      if (route.startsWith("/api/paper/")) {
        const id = safePathId(route);
        const papers = await readUserDataset(supabaseUrl, serviceKey, accountId, "papers", []);
        const paper = (Array.isArray(papers) ? papers : []).find((item) => item.id === id);
        if (!paper) return json({ error: "试卷不存在" }, 404, origin);
        if (url.searchParams.get("render")) {
          return new Response(renderPaperHtml(paper), { status: 200, headers: {
            "content-type": "text/html; charset=utf-8", "cache-control": "no-store",
            ...(origin ? { "access-control-allow-origin": origin, vary: "Origin" } : {}),
          }});
        }
        return json(paper, 200, origin);
      }
      if (route.startsWith("/api/k12/")) {
        try {
          const context = await loadK12Context();
          if (route === "/api/k12/meta") {
            return json(k12Meta(context.topics, context.deps, context.questionsBySubject), 200, origin);
          }
          if (route === "/api/k12/topics") {
            const grade = Number.parseInt(url.searchParams.get("grade") || "0", 10) || 0;
            const limit = Math.max(1, Math.min(200, Number.parseInt(url.searchParams.get("limit") || "80", 10) || 80));
            const offset = Math.max(0, Number.parseInt(url.searchParams.get("offset") || "0", 10) || 0);
            return json(k12Topics(context.topics, context.deps, context.qindex, {
              subject: url.searchParams.get("subject") || "",
              grade, keyword: url.searchParams.get("q") || "", limit, offset,
            }), 200, origin);
          }
          if (route.startsWith("/api/k12/topic/")) {
            const tid = safePathId(route);
            const detail: any = k12TopicDetail(tid, context.topicsById, context.deps, context.rdeps, context.qindex);
            if (!detail) return json({ error: "知识点不存在" }, 404, origin);
            if (url.searchParams.get("graph")) {
              const up = Math.max(0, Math.min(12, Number.parseInt(url.searchParams.get("up") || "3", 10) || 3));
              const down = Math.max(0, Math.min(5, Number.parseInt(url.searchParams.get("down") || "1", 10) || 1));
              detail.graph = k12Subgraph(tid, context.topicsById, context.deps, context.rdeps, context.edgeStrength, context.qindex, up, down);
            }
            return json(detail, 200, origin);
          }
          if (route.startsWith("/api/k12/diagnose/")) {
            const tid = safePathId(route);
            const pack = k12DiagnosePack(tid, context.topicsById, context.deps, context.rdeps, context.qindex, context.questionIndex);
            return pack ? json(pack, 200, origin) : json({ error: "知识点不存在" }, 404, origin);
          }
          if (route === "/api/k12/questions") {
            const limit = Math.max(1, Math.min(50, Number.parseInt(url.searchParams.get("limit") || "10", 10) || 10));
            const grade = Number.parseInt(url.searchParams.get("grade") || "0", 10) || 0;
            const difficulty = Number.parseInt(url.searchParams.get("difficulty") || "0", 10) || 0;
            const subject = url.searchParams.get("subject") || "";
            const pool = subject ? (context.questionsBySubject[subject] || []) : context.allQuestions;
            const questions = k12FilterQuestions(pool, {
              grade, topicId: url.searchParams.get("topicId") || "",
              difficulty, qtype: url.searchParams.get("type") || "",
              keyword: url.searchParams.get("q") || "", limit,
            });
            return json({ questions, total: questions.length }, 200, origin);
          }
          if (route === "/api/k12/search") {
            const limit = Math.max(1, Math.min(30, Number.parseInt(url.searchParams.get("limit") || "12", 10) || 12));
            return json(k12Search(url.searchParams.get("kw") || "", context.allQuestions,
              context.topics, context.deps, context.qindex, limit), 200, origin);
          }
          return json({ error: "route_not_migrated", route }, 404, origin);
        } catch {
          return json({ error: "k12_data_unavailable" }, 503, origin);
        }
      }
      if (route === "/api/bank/stats") {
        const [builtin, userQuestions] = await Promise.all([
          loadBuiltinQuestions(), loadUserQuestions(supabaseUrl, serviceKey, accountId),
        ]);
        return json({ builtin: builtin.length, user: userQuestions.length, total: builtin.length + userQuestions.length }, 200, origin);
      }
      if (route === "/api/facets") {
        const [builtin, userQuestions] = await Promise.all([
          loadBuiltinQuestions(), loadUserQuestions(supabaseUrl, serviceKey, accountId),
        ]);
        const facets = questionFacets([...builtin, ...userQuestions], {
          stage: url.searchParams.get("stage") || "",
          subject: url.searchParams.get("subject") || "",
        });
        return json(facets, 200, origin);
      }
      if (route === "/api/facets/v2") {
        const sourceParam = url.searchParams.get("source") || "";
        let allItems: any[];
        if (sourceParam === "user") {
          allItems = await loadUserQuestions(supabaseUrl, serviceKey, accountId);
        } else if (sourceParam === "builtin") {
          const [builtin, k12] = await Promise.all([loadBuiltinQuestions(), loadK12Context()]);
          allItems = [...builtin, ...k12.allQuestions];
        } else {
          allItems = await loadAllExamQuestions(supabaseUrl, serviceKey, accountId);
        }
        const facets = questionFacetsV2(allItems, {
          stage: url.searchParams.get("stage") || "",
          subject: url.searchParams.get("subject") || "",
          grade: url.searchParams.get("grade") || "",
          chapter: url.searchParams.get("chapter") || "",
          qtype: url.searchParams.get("type") || "",
          difficulty: Math.max(0, Math.min(3, Number.parseInt(url.searchParams.get("difficulty") || "0", 10) || 0)),
          keyword: url.searchParams.get("keyword") || "",
          knowledge: url.searchParams.get("knowledge") || "",
        });
        return json(facets, 200, origin);
      }
      if (route === "/api/questions") {
        const [builtin, userQuestions, k12] = await Promise.all([
          loadBuiltinQuestions(), loadUserQuestions(supabaseUrl, serviceKey, accountId), loadK12Context(),
        ]);
        const builtinAll = [...builtin, ...k12.allQuestions];
        const countValue = Number.parseInt(url.searchParams.get("count") || "1", 10);
        const count = Number.isFinite(countValue) ? Math.max(1, Math.min(200, countValue)) : 1;
        const filters = {
          stage: url.searchParams.get("stage") || "",
          grade: url.searchParams.get("grade") || "",
          chapter: url.searchParams.get("chapter") || "",
          subject: url.searchParams.get("subject") || "",
          qtype: url.searchParams.get("type") || "",
          knowledge: url.searchParams.get("knowledge") || "",
          difficulty: Math.max(0, Math.min(3, Number.parseInt(url.searchParams.get("difficulty") || "0", 10) || 0)),
          keyword: url.searchParams.get("keyword") || "",
          source_filter: url.searchParams.get("source") || "",
        };
        const mode = url.searchParams.get("mode") || "random";
        if (mode === "mistakes") {
          const mistakes = await readUserDataset(supabaseUrl, serviceKey, accountId, "mistakes", []);
          const pending = (Array.isArray(mistakes) ? mistakes : []).filter((item) => item.status !== "已消灭");
          const byId = new Map([...builtinAll, ...userQuestions].map((q) => [q.id, q]));
          const out = pending.map((item) => byId.get(item.qid) || normalizeQuestion(item, "mistake")).filter(Boolean);
          return json({ questions: out.slice(0, count), total: out.length, mode: "mistakes" }, 200, origin);
        }
        if (mode === "weak") {
          const knowledge = await readUserDataset(supabaseUrl, serviceKey, accountId, "knowledge", {});
          const weak = Object.entries((knowledge || {}) as Record<string, any>)
            .filter(([, value]) => value && typeof value === "object" && Number(value.prob ?? 0) < 0.6)
            .map(([subject]) => subject);
          let pool = [];
          for (const subject of weak) pool.push(...queryQuestions(builtinAll, userQuestions, { ...filters, subject }));
          if (!pool.length) pool = queryQuestions(builtinAll, userQuestions, filters);
          return json({ questions: shuffle(pool).slice(0, count), total: pool.length, mode: "weak", weak_subjects: weak }, 200, origin);
        }
        if (mode === "interleave") {
          const broad = { ...filters, chapter: "", knowledge: "" };
          let pool = queryQuestions(builtinAll, userQuestions, broad);
          if (!pool.length) {
            pool = queryQuestions(builtinAll, userQuestions, {
              stage: filters.stage, grade: filters.grade, subject: filters.subject,
              qtype: filters.qtype, difficulty: filters.difficulty,
            });
          }
          if (!pool.length) {
            return json({ questions: [], total: 0, matched: 0, mode: "interleave",
              hint: "当前范围没有可交错的题，试试换一个学段或科目" }, 200, origin);
          }
          const buckets = new Map();
          for (const item of pool) {
            const key = item.chapter || item.knowledge || item.subject || "综合";
            if (!buckets.has(key)) buckets.set(key, []);
            buckets.get(key).push(item);
          }
          const keys = shuffle([...buckets.keys()]);
          for (const key of keys) buckets.set(key, shuffle(buckets.get(key)));
          const picked = [];
          while (picked.length < count && keys.some((key) => buckets.get(key).length)) {
            for (const key of keys) {
              if (picked.length >= count) break;
              if (buckets.get(key).length) picked.push(buckets.get(key).pop());
            }
          }
          return json({ questions: picked, total: picked.length, matched: pool.length,
            mode: "interleave", chapters_mixed: buckets.size }, 200, origin);
        }
        const pool = queryQuestions(builtinAll, userQuestions, filters);
        if (!pool.length) {
          return json({ questions: [], total: 0, matched: 0, hint: "没有符合条件的题目，试试放宽筛选或导入自己的题目" }, 200, origin);
        }
        const picked = pickWithoutRepeat(pool, count, accountId);
        return json({ questions: picked, total: picked.length, matched: pool.length }, 200, origin);
      }
      if (route.startsWith("/api/question/")) {
        const qid = safePathId(route);
        const item = await getQuestionById(qid, supabaseUrl, serviceKey, accountId);
        return item ? json(item, 200, origin) : json({ error: "题目不存在" }, 404, origin);
      }
      if (route === "/api/question") return json({ error: "请用 /api/question/<题目id>" }, 400, origin);
      if (route === "/api/mistakes") {
        const mistakes = await readUserDataset(supabaseUrl, serviceKey, accountId, "mistakes", []);
        return json(listMistakes(Array.isArray(mistakes) ? mistakes : [], url.searchParams.get("status") ?? ""), 200, origin);
      }
      if (route === "/api/review") {
        const cards = await readUserDataset(supabaseUrl, serviceKey, accountId, "cards", []);
        const summary = reviewSummary(Array.isArray(cards) ? cards : []);
        const today = new Date().toISOString().slice(0, 10);
        const due = (summary.due || []).map((card) => {
          const item = { ...card };
          const stability = Number(item.stability || 0);
          if (stability > 0) {
            let elapsed = 0;
            const last = String(item.last_review || "").slice(0, 10);
            if (last) {
              const a = Date.parse(last + "T00:00:00Z");
              const b = Date.parse(today + "T00:00:00Z");
              if (Number.isFinite(a) && Number.isFinite(b)) elapsed = Math.max(0, Math.round((b - a) / 86400000));
            }
            item.retrievability = Math.round(fsrsRetrievability(elapsed, stability) * 100);
            item.stability_days = Math.round(stability * 10) / 10;
          } else {
            item.retrievability = null;
            item.stability_days = null;
          }
          return item;
        });
        return json({ ...summary, due, algorithm: "FSRS-5", recall_first: true }, 200, origin);
      }
      if (route === "/api/knowledge") {
        const knowledge = await readUserDataset(supabaseUrl, serviceKey, accountId, "knowledge", {});
        return json({ knowledge, total: Object.keys(knowledge || {}).length }, 200, origin);
      }
      if (route === "/api/plan") {
        const plan = await readUserDataset(supabaseUrl, serviceKey, accountId, "plan", null);
        return json({ plan }, 200, origin);
      }
      if (route === "/api/notes") {
        const notes = await readUserDataset(supabaseUrl, serviceKey, accountId, "notes", []);
        return json({ notes }, 200, origin);
      }
      if (route === "/api/profile") {
        const profile = await readUserDataset(supabaseUrl, serviceKey, accountId, "profile", {});
        return json({ profile, stages: STAGES, goals: EXAM_GOALS, greeting: profileGreeting(profile || {}) }, 200, origin);
      }
      if (route === "/api/checkin") {
        const [days, stats] = await Promise.all([
          readUserDataset(supabaseUrl, serviceKey, accountId, "checkin", []),
          readUserDataset(supabaseUrl, serviceKey, accountId, "stats", {}),
        ]);
        return json({ days, streak: calcStreak(stats || {}) }, 200, origin);
      }
      if (route === "/api/stats") {
        const [stats, knowledge, mistakes, cards] = await Promise.all([
          readUserDataset(supabaseUrl, serviceKey, accountId, "stats", {}),
          readUserDataset(supabaseUrl, serviceKey, accountId, "knowledge", {}),
          readUserDataset(supabaseUrl, serviceKey, accountId, "mistakes", []),
          readUserDataset(supabaseUrl, serviceKey, accountId, "cards", []),
        ]);
        return json(buildStats(stats || {}, knowledge || {}, mistakes || [], cards || []), 200, origin);
      }
      if (route === "/api/exam/logs") {
        const rawLogs = await readUserDataset(supabaseUrl, serviceKey, accountId, "exam_log", []);
        const logs = Array.isArray(rawLogs) ? rawLogs.filter((item) => item && typeof item === "object") : [];
        const logId = url.searchParams.get("id") || "";
        if (logId) {
          const found = logs.slice().reverse().find((item) => item.id === logId);
          if (!found) return json({ error: "模考记录不存在" }, 404, origin);
          return json({ log: found }, 200, origin);
        }
        const scores = logs.map((item) => Number(item.score) || 0);
        return json({
          logs: logs.slice().reverse().slice(0, 30).map(examLogBrief),
          total: logs.length,
          best: scores.length ? Math.max(...scores) : 0,
          average: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length * 10) / 10 : 0,
        }, 200, origin);
      }
      if (route === "/api/fsrs/status") {
        const cards = await readUserDataset(supabaseUrl, serviceKey, accountId, "cards", []);
        return json({ total: cards.length, due: fsrsDueCount(cards), algorithm: "FSRS-5 (py-fsrs 官方公式)" }, 200, origin);
      }
      return json({ error: "route_not_migrated", route }, 404, origin);
    } catch {
      return json({ error: "dataset_read_failed" }, 502, origin);
    }
  }

  if (req.method === "DELETE" && route) {
    try {
      if (route.startsWith("/api/material/")) {
        const id = safePathId(route);
        const materials = await readUserDataset(supabaseUrl, serviceKey, accountId, "materials", []);
        const list = Array.isArray(materials) ? materials : [];
        const remaining = list.filter((item) => item.id !== id);
        await writeUserDataset(supabaseUrl, serviceKey, accountId, "materials", remaining);
        return json({ ok: true, deleted: list.length - remaining.length }, 200, origin);
      }
      if (route.startsWith("/api/question/")) {
        const id = safePathId(route);
        const [custom, ai] = await Promise.all([
          readUserDataset(supabaseUrl, serviceKey, accountId, "questions_custom", []),
          readUserDataset(supabaseUrl, serviceKey, accountId, "questions_ai", []),
        ]);
        const customList = Array.isArray(custom) ? custom : [];
        const aiList = Array.isArray(ai) ? ai : [];
        const nextCustom = customList.filter((item) => item.id !== id);
        const nextAi = aiList.filter((item) => item.id !== id);
        const deleted = customList.length - nextCustom.length + aiList.length - nextAi.length;
        if (deleted) await writeUserDatasets(supabaseUrl, serviceKey, accountId, {
          questions_custom: nextCustom, questions_ai: nextAi,
        });
        return json({ ok: true, deleted }, deleted ? 200 : 404, origin);
      }
      if (route.startsWith("/api/notes/")) {
        const id = safePathId(route);
        const notes = await readUserDataset(supabaseUrl, serviceKey, accountId, "notes", []);
        const list = Array.isArray(notes) ? notes : [];
        const remaining = list.filter((item) => item.id !== id);
        await writeUserDataset(supabaseUrl, serviceKey, accountId, "notes", remaining);
        return json({ ok: true }, 200, origin);
      }
      return json({ error: "route_not_migrated", route }, 404, origin);
    } catch {
      return json({ error: "dataset_delete_failed" }, 502, origin);
    }
  }

  if (req.method === "POST" && route) {
    const rawBody = await req.text();
    if (rawBody.length > 3_000_000) return json({ error: "payload_too_large" }, 413, origin);
    let body: Record<string, unknown>;
    try { body = JSON.parse(rawBody); } catch { return json({ error: "invalid_json" }, 400, origin); }
    try {
      if (route === "/api/ai/config") {
        const current = await readAccountLlmConfig(supabaseUrl, serviceKey, accountId);
        const config: Record<string, any> = { ...current };
        if (Object.prototype.hasOwnProperty.call(body, "base_url")) {
          try { config.base_url = validCustomAiBase(body.base_url); }
          catch (error) { return json({ error: String(error).replace(/^Error: /, "") }, 400, origin); }
        }
        if (Object.prototype.hasOwnProperty.call(body, "model")) config.model = String(body.model || "").trim().slice(0, 160);
        if (Object.prototype.hasOwnProperty.call(body, "preferred")) {
          const preferred = String(body.preferred || "").trim();
          if (preferred && !["custom", "kilo", "anon"].includes(preferred)) return json({ error: "不支持的模型通道" }, 400, origin);
          config.preferred = preferred;
        }
        if (typeof body.api_key === "string" && body.api_key.trim()) config.api_key = body.api_key.trim().slice(0, 4096);
        if (body.remove_key === true) delete config.api_key;
        if (Object.prototype.hasOwnProperty.call(body, "auto")) config.auto = Boolean(body.auto);
        config.updated = new Date().toISOString();
        await writeAccountLlmConfig(supabaseUrl, serviceKey, accountId, config);
        const active = accountAiProviders(config)[0];
        return json({ ok: true, saved: true, has_key: Boolean(config.api_key),
          key_fingerprint: maskedApiKey(config.api_key || ""), active: active?.id || null,
          label: active?.label || "" }, 200, origin);
      }
      if (route === "/api/ai/chat") {
        const messages = Array.isArray(body.messages) ? body.messages as any[] : [];
        if (!messages.length) return json({ error: "消息为空" }, 400, origin);
        const clean = messages.filter((item) => item && typeof item === "object" &&
          ["user", "assistant"].includes(String(item.role || "user")))
          .map((item) => ({ role: String(item.role || "user"), content: String(item.content || "").slice(0, 8000) }))
          .filter((item) => item.content).slice(-12);
        if (!clean.length) return json({ error: "消息内容为空" }, 400, origin);
        const result = await accountChat(supabaseUrl, serviceKey, accountId, req,
          [{ role: "system", content: EXAMBOOST_AI_SYSTEM_PROMPT }, ...clean], {
            provider: String(body.provider || ""),
            temperature: Math.max(0, Math.min(1.5, Number(body.temperature ?? 0.7))),
            timeout_ms: 90000,
          });
        if (!result.ok) return json({ error: "所有免费/自定义模型通道均调用失败：" + result.error, detail: result.errors }, 502, origin);
        return json({ ok: true, content: result.content, provider: result.provider, fallbacks: result.fallbacks }, 200, origin);
      }
      if (route === "/api/ai/explain") {
        const q = String(body.question || "").trim();
        if (!q) return json({ error: "question 必填" }, 400, origin);
        const style = String(body.style || "brief").trim().toLowerCase();
        const options = Array.isArray(body.options) ? body.options : [];
        const answer = String(body.answer || "").trim();
        const explanation = String(body.explanation || "").trim();
        const userAnswer = String(body.user_answer || "").trim();
        const subject = String(body.subject || "").trim().slice(0, 40);
        let ctx = `题目：${q.slice(0, 1800)}`;
        if (options.length) ctx += "\n选项：" + options.slice(0, 8).map((x: any) => String(x).slice(0, 300)).join("；");
        if (subject) ctx += `\n科目：${subject}`;
        if (answer) ctx += `\n标准答案：${answer.slice(0, 300)}`;
        if (explanation) ctx += `\n标准解析（仅供参考，如发现错误请指出）：${explanation.slice(0, 900)}`;
        if (userAnswer) ctx += `\n学生这次选的答案：${userAnswer.slice(0, 200)}`;
        const styleMap: Record<string, string> = {
          brief: "请用中文简明讲解这道题（不超过 320 字）：先给答案结论，再分点说清关键步骤和易错点，最后用一句话总结方法。",
          basic: "请面向基础薄弱的学生讲解这道题（不超过 450 字）：先用生活化比喻或最简单的话讲清题目涉及的概念，再列出每一步，不要跳步，不要用没解释过的术语。",
          step: "请分步骤详细讲解这道题（不超过 500 字）：用 1. 2. 3. 编号，每一步写出依据（公式/定理/题干关键词）和容易出错的地方，最后检查答案。",
          wrong: userAnswer
            ? "请只针对学生的错误答案讲解（不超过 350 字）：先指出他的答案错在哪一步/哪个概念，再给出正确思路，最后提醒下次遇到同类题如何避免，不要泛泛而谈。"
            : "请讲解这道题最容易掉进的 2 个错误思路（不超过 350 字）：说明错误原因、正确思路和下次如何避免。",
          verify: "你是一名严谨的教研员，请复核这道题（不超过 350 字）：检查题干是否完整、选项是否有歧义、标准答案和解析是否正确一致。请明确输出「结论：题目无误」或「结论：可能有问题」，并逐条说明理由；如果没有标准答案，请自己推导答案并指出可能性。",
        };
        const instruction = styleMap[style] || styleMap.brief;
        const result = await accountChat(supabaseUrl, serviceKey, accountId, req,
          [{ role: "user", content: instruction + "\n\n" + ctx.slice(0, 4200) }],
          { temperature: style === "verify" ? 0.15 : 0.35, timeout_ms: 105000 });
        if (!result.ok) return json({ error: "讲解失败：" + result.error }, 502, origin);
        return json({ ok: true, content: result.content, provider: result.provider, style }, 200, origin);
      }
      if (route === "/api/ai/generate") {
        const text = String(body.text || "").trim();
        if (text.length < 10) return json({ error: "资料文本太短，请粘贴知识点、考纲或真题内容" }, 400, origin);
        const count = Math.max(1, Math.min(50, Number.parseInt(String(body.count || 10), 10) || 10));
        const subject = String(body.subject || "综合").trim();
        const title = String(body.title || `${subject}模拟卷`).trim();
        const qtype = String(body.type || "单选题").trim();
        const gradeLabel = String(body.grade_label || "").trim();
        const level = gradeLabel ? `面向${gradeLabel}学生，` : "";
        const prompt = `你是出题老师。根据以下学习资料，生成 ${count} 道「${subject}」${qtype}，${level}由易到难。要求：题干完整自洽，不依赖外部图表；每题 4 个选项，分别以 "A. " "B. " "C. " "D. " 开头；答案唯一且正确，解析要写清推导。严格输出 JSON 数组，每个元素含 question/options(字符串数组)/answer(单个字母)/explanation/knowledge，不要任何额外文字或代码块标记。\n\n学习资料：\n${text.slice(0, 9000)}`;
        const result = await accountChat(supabaseUrl, serviceKey, accountId, req,
          [{ role: "user", content: prompt }], {
            provider: String(body.provider || ""), temperature: 0.4,
            max_tokens: Math.min(16000, 600 + count * 420), timeout_ms: 110000,
          });
        if (!result.ok) return json({ error: "出题失败：" + result.error }, 502, origin);
        const questions = parseAiQuestions(result.content, "ai");
        if (!questions.length) return json({ error: "模型返回的内容无法解析成题目，请减少资料长度或降低题量后重试", raw: result.content.slice(0, 1500) }, 502, origin);
        questions.forEach((question: any, index: number) => {
          question.id = question.id || `ai_${Date.now()}_${index}`;
          question.subject = question.subject || subject;
          question.stage = question.stage || String(body.stage || subject);
        });
        return json({ ok: true, title, subject, count: questions.length, questions,
          html: buildQuizHtml(title, subject, questions), provider: result.provider }, 200, origin);
      }
      if (route === "/api/ai/analyze-material") {
        const text = String(body.text || "").trim();
        if (text.length < 20) return json({ error: "资料太短（至少 20 字）" }, 400, origin);
        const prompt = "你是备考辅导老师。请把下面资料拆解成结构化知识点清单，输出 JSON 数组，每个元素形如 {\\\"knowledge\\\":\\\"知识点名称\\\",\\\"points\\\":[\\\"要点1\\\",\\\"要点2\\\"],\\\"exam\\\":\\\"可能考法\\\"}。只输出 JSON，不要额外文字。控制在 12 个知识点以内。\\n\\n资料：\\n" + text.slice(0, 9000);
        const result = await accountChat(supabaseUrl, serviceKey, accountId, req,
          [{ role: "user", content: prompt }], { temperature: 0.3, timeout_ms: 110000 });
        if (!result.ok) return json({ error: "解析失败：" + result.error }, 502, origin);
        const points = parseJsonArray(result.content);
        return json({ ok: true, points, raw: points.length ? "" : result.content, provider: result.provider }, 200, origin);
      }
      if (route === "/api/ai/grade") {
        const rawAnswers = Array.isArray(body.answers) ? (body.answers as any[]).slice(0, 80) : [];
        if (!rawAnswers.length) return json({ error: "answers 为空，格式 [{question, student_answer, correct_answer, explanation}]" }, 400, origin);
        const clean = rawAnswers.filter((item) => item && typeof item === "object").map((item, index) => ({
          no: index + 1, question: String(item.question || "").slice(0, 600),
          student_answer: String(item.student_answer || "").slice(0, 400),
          correct_answer: String(item.correct_answer || "").slice(0, 400),
          explanation: String(item.explanation || "").slice(0, 500),
          knowledge: String(item.knowledge || "").slice(0, 80),
        }));
        if (!clean.length) return json({ error: "没有有效答案" }, 400, origin);
        const engine = String(body.engine || "auto").trim().toLowerCase();
        const strictness = String(body.strictness || "标准").trim().slice(0, 10);
        const subject = String(body.subject || "综合").trim().slice(0, 40);
        let totalScore = Number(body.total_score ?? 100);
        if (!Number.isFinite(totalScore)) totalScore = 100;
        totalScore = Math.max(1, Math.min(1000, totalScore));
        const rubric = String(body.rubric || "").trim().slice(0, 600);
        if (engine === "rule") {
          const payload = ruleGradePayload(clean, totalScore, strictness);
          return json({ ok: true, ...payload, engine: "rule", provider: "local-rule",
            disclaimer: "本地规则批改（离线可用），适合选择/填空等答案明确的题；主观题建议配合 AI 或老师复核。" }, 200, origin);
        }
        const prompt = `你是资深${subject}阅卷老师。请逐题批改下面学生作答，判定对错并给分。\n` +
          `批改严格度：${strictness}；本次总分 ${totalScore} 分，按题目数量均摊到每题（每题满分 = 总分 / 题数）。\n` +
          "判定规则：选择题字母一致即对；填空题语义等价即可（如 2/3 与 0.667 视题目要求）；解答题按关键步骤给部分分；未作答判错并归为「未作答」。\n" +
          "错因 type 必须从以下选一个：知识漏洞、概念混淆、审题偏差、计算失误、方法不当、表达不规范、粗心漏答、未作答、其他。\n" +
          "严格输出 JSON 对象（不要代码块、不要额外文字）：\n" +
          "{\"results\":[{\"no\":1,\"correct\":true/false,\"partial\":0-100给分百分比,\"comment\":\"简短点评，指出得分点或失分点\",\"suggestion\":\"一句话改进建议\",\"knowledge\":\"考查知识点\",\"error_type\":\"错因\",\"confidence\":0-1}],\"summary\":\"2-3 句整体学情：优势 + 最需补的薄弱点 + 下一步\"}\n" +
          (rubric ? `老师提供的评分标准/说明：${rubric}\n` : "") +
          "\n题目与学生作答：\n" + JSON.stringify(clean).slice(0, 14000);
        const result = await accountChat(supabaseUrl, serviceKey, accountId, req,
          [{ role: "user", content: prompt }], {
            temperature: 0.2, timeout_ms: 110000, max_tokens: Math.min(12000, 500 + clean.length * 260),
          });
        let fallbackReason = "";
        if (!result.ok) {
          fallbackReason = `AI 暂不可用（${String(result.error || "").slice(0, 120)}），已用本地规则完成批改`;
        } else {
          const data = parseJsonObject(result.content);
          if (data && Array.isArray((data as any).results) && (data as any).results.length) {
            const payload = mergeAiGradeResults(clean, (data as any).results, String((data as any).summary || ""), totalScore, strictness);
            return json({ ok: true, ...payload, engine: "ai", provider: result.provider,
              disclaimer: "AI 批改结果仅供学习参考；重要考试请以老师/标准评分细则为准。" }, 200, origin);
          }
          fallbackReason = "AI 返回格式异常，已用本地规则完成批改";
        }
        const payload = ruleGradePayload(clean, totalScore, strictness);
        return json({ ok: true, ...payload, engine: "rule", provider: "local-rule", fallback_reason: fallbackReason,
          disclaimer: "AI 暂不可用，已用本地规则批改；主观题结果请人工复核。" }, 200, origin);
      }
      if (route === "/api/ai/search-solve") {
        const text = String(body.text || "").trim();
        if (!text) return json({ error: "题目内容为空" }, 400, origin);
        const k12 = await loadK12Context();
        const hits = k12Search(text, k12.allQuestions, k12.topics, k12.deps, k12.qindex, 5);
        if (hits.questions.length) return json({ ok: true, mode: "bank", question: hits.questions[0], similar: hits.questions.slice(1), topics: hits.topics }, 200, origin);
        const prompt = "学生发来一道题求解答。请：1) 判断题目完整性，缺条件就指出；2) 给出详细解题步骤（分步、说清每一步依据）；3) 给出最终答案；4) 点出考查知识点与易错点。语言通俗，适合中小学生。题目：\n" + text.slice(0, 3000);
        const result = await accountChat(supabaseUrl, serviceKey, accountId, req, [{ role: "user", content: prompt }],
          { temperature: 0.3, timeout_ms: 110000 });
        if (!result.ok) return json({ error: "解题失败：" + result.error }, 502, origin);
        return json({ ok: true, mode: "ai", solution: result.content, provider: result.provider, topics: hits.topics }, 200, origin);
      }
      if (route === "/api/ai/knowledge-review") {
        let knowledge = String(body.knowledge || "").trim();
        const subject = String(body.subject || "").trim();
        const stage = String(body.stage || "").trim();
        const topicId = String(body.topicId || "").trim();
        let extra = "";
        if (topicId) {
          const k12 = await loadK12Context();
          const detail: any = k12TopicDetail(topicId, k12.topicsById, k12.deps, k12.rdeps, k12.qindex);
          if (detail) {
            knowledge = detail.name || knowledge;
            const prerequisites = (detail.prerequisites || []).map((item: any) => item.name).join("、");
            const criteria = (detail.mastery_criteria || []).slice(0, 3).join("；");
            extra = `\n该知识点先修：${prerequisites || "无"}。掌握标准：${criteria || "见课标"}。`;
          }
        }
        if (!knowledge) return json({ error: "knowledge 或 topicId 必填" }, 400, origin);
        const prompt = `你是资深${stage}${subject}教研老师。为知识点「${knowledge}」生成一份系统复习内容。${extra}\n严格输出 JSON 对象（不要代码块标记）：\n{"overview":"一句话概括这个知识点","concepts":["核心概念/定义，逐条"],"formulas":["公式/定理/规则，含简短说明"],"typical_questions":["常见考法/题型"],"mistakes":["易错点/易混点"],"mnemonics":["记忆口诀/助记（没有就空数组）"],"self_test":[{"q":"自测题","a":"答案"}]}`;
        const result = await accountChat(supabaseUrl, serviceKey, accountId, req,
          [{ role: "user", content: prompt }], { temperature: 0.4, timeout_ms: 110000, max_tokens: 4000 });
        if (!result.ok) return json({ error: "复习生成失败：" + result.error }, 502, origin);
        const review = parseJsonObject(result.content);
        if (!review) return json({ error: "复习内容解析失败", raw: result.content.slice(0, 800) }, 502, origin);
        review.knowledge = knowledge;
        review.provider = result.provider;
        return json({ ok: true, review }, 200, origin);
      }
      if (route === "/api/ai/variant") {
        const question = String(body.question || "").trim();
        const answer = String(body.answer || "").trim();
        const knowledge = String(body.knowledge || "").trim();
        const count = Math.max(1, Math.min(8, Number.parseInt(String(body.count || 3), 10) || 3));
        if (!question) return json({ error: "question 必填" }, 400, origin);
        const prompt = `你是命题老师。基于这道错题，出 ${count} 道「举一反三」变式题：考查知识点不变，但更换数字/情境/设问角度，让学生真正掌握而非背答案。\n原错题：${question.slice(0, 600)}\n原答案：${answer.slice(0, 200) || "（未提供）"}\n考查知识点：${knowledge || "（自行判断）"}\n严格输出 JSON 数组（不要代码块），每题字段：question/options(字符串数组,非选择题留空)/answer/explanation/knowledge。`;
        const result = await accountChat(supabaseUrl, serviceKey, accountId, req,
          [{ role: "user", content: prompt }], { temperature: 0.6, timeout_ms: 110000, max_tokens: 2000 + count * 400 });
        if (!result.ok) return json({ error: "变式题生成失败：" + result.error }, 502, origin);
        const questions = parseAiQuestions(result.content, "variant");
        if (!questions.length) return json({ error: "变式题解析失败", raw: result.content.slice(0, 800) }, 502, origin);
        questions.forEach((item: any, index: number) => {
          item.id = `var_${Date.now()}_${index}`;
          item.knowledge = item.knowledge || knowledge;
          item.variant_of = question.slice(0, 80);
        });
        return json({ ok: true, questions, provider: result.provider }, 200, origin);
      }

            if (route === "/api/material/" && route.endsWith("/generate")) {
        return json({ error: "资料 ID 缺失" }, 400, origin);
      }
      if (route.startsWith("/api/material/") && route.endsWith("/generate")) {
        const materialId = safePathId(route.slice("/api/material/".length, -"/generate".length));
        const materials = await readUserDataset(supabaseUrl, serviceKey, accountId, "materials", []);
        const material = (Array.isArray(materials) ? materials : []).find((item) => item.id === materialId);
        if (!material) return json({ error: "资料不存在，请先导入" }, 404, origin);
        const count = Math.max(1, Math.min(20, Number.parseInt(String(body.count || 5), 10) || 5));
        const subject = String(body.subject || material.exam || "综合").trim();
        let questionType = String(body.type || "单选题").trim();
        if (!["单选题", "判断题", "混合题型"].includes(questionType)) questionType = "单选题";
        const stageValue = String(body.stage || "").trim();
        const gradeValue = String(body.grade || "").trim();
        const gradeLabel = String(body.grade_label || "").trim();
        const scopeValue = String(body.scope || "").trim();
        const diffRaw = String(body.difficulty || "").trim();
        const diffMap: Record<string, number> = { "1": 1, "2": 2, "3": 3, "基础": 1, "易": 1, "提高": 2, "中": 2, "中等": 2, "冲刺": 3, "难": 3, "较难": 3 };
        const diffVal = diffMap[diffRaw] || 2;
        const diffLabel = ({ 1: "基础", 2: "提高", 3: "冲刺" } as Record<number, string>)[diffVal] || "提高";
        let prompt = buildGroundedGeneratePrompt(material, count, subject, questionType, gradeLabel, diffLabel);
        if (scopeValue) prompt += `\n考查范围/知识点：${scopeValue}。只出这些范围内、资料能支撑的题。\n`;
        let stageResolved = stageValue;
        if (!stageResolved && gradeValue) {
          const gnum = Number.parseInt(gradeValue.split("-")[0], 10) || 0;
          if (gnum) stageResolved = gnum <= 6 ? "小学" : gnum <= 9 ? "初中" : "高中";
        }
        const result = await accountChat(supabaseUrl, serviceKey, accountId, req,
          [
            { role: "system", content: groundedSystemPrompt() },
            { role: "user", content: prompt },
          ],
          { temperature: 0.3, timeout_ms: 110000, max_tokens: Math.min(8000, 600 + count * 480) });
        if (!result.ok) return json({ error: "资料出题失败：" + result.error, detail: result.errors }, 502, origin);
        const questions = parseAiQuestions(result.content, "grounded");
        if (!questions.length) return json({ error: "模型返回无法解析成题目，请缩短资料或降低题量", raw: result.content.slice(0, 1500) }, 502, origin);
        const profile = await readUserDataset(supabaseUrl, serviceKey, accountId, "profile", {});
        for (const [index, question] of questions.entries()) {
          const explanation = String(question.explanation || "");
          let provenance = "generated";
          if (explanation.includes("🟢") || explanation.includes("来自资料") || explanation.includes("来自你的资料")) provenance = "material";
          else if (explanation.includes("🟡") || explanation.includes("AI补充") || explanation.includes("AI 补充")) provenance = "ai";
          else if (explanation.includes("⚠️") || explanation.includes("AI生成") || explanation.includes("AI 生成")) provenance = "generated";
          else if (["material", "ai", "generated"].includes(String(question.provenance || ""))) provenance = String(question.provenance);
          let sourcePara = String(question.source_para || "").trim();
          if (!sourcePara) {
            const match = explanation.match(/资料\s*\[?(\d+)\]?\s*(段|原文|指出|列举)/);
            if (match) sourcePara = `[${match[1]}]`;
          }
          if (!sourcePara && provenance === "material") {
            sourcePara = matchMaterialParagraph(material, question.question + " " + explanation);
          }
          question.id = "g_" + crypto.randomUUID().replace(/-/g, "").slice(0, 16) + "_" + index;
          question.subject = question.subject || subject;
          question.stage = stageResolved || "通用";
          question.grade = Number.parseInt(String(gradeValue || "").split("-")[0], 10) || 0;
          question.chapter = scopeValue ? scopeValue.slice(0, 80) : "";
          question.difficulty = diffVal;
          question.type = question.type || (questionType === "判断题" ? "判断题" : "单选题");
          if (!question.knowledge && scopeValue) question.knowledge = scopeValue.slice(0, 40);
          question.provenance = provenance;
          question.source_para = sourcePara.slice(0, 20);
          question.source_material = materialId;
        }
        const current = await readUserDataset(supabaseUrl, serviceKey, accountId, "questions_ai", []);
        const existing = Array.isArray(current) ? current : [];
        const known = new Set(existing.map((item) => item.id));
        const addedItems = questions.filter((item) => !known.has(item.id));
        const skipped = questions.length - addedItems.length;
        await writeUserDataset(supabaseUrl, serviceKey, accountId, "questions_ai", [...existing, ...addedItems]);
        const provenance = Object.fromEntries(["material", "ai", "generated"].map((key) =>
          [key, questions.filter((item) => item.provenance === key).length]));
        const html = buildQuizHtml(`${material.name}·溯源练习`, subject, questions);
        return json({
          ok: true, material_id: materialId, subject, count: questions.length,
          questions, provenance, added: addedItems.length, skipped,
          html, provider: result.provider,
        }, 200, origin);
      }
      if (route === "/api/questions/import") {
        const incoming = Array.isArray(body.questions) ? body.questions.slice(0, 2000) : [];
        if (!incoming.length) return json({ error: "questions 为空" }, 400, origin);
        const target = body.source === "ai" ? "questions_ai" : "questions_custom";
        const current = await readUserDataset(supabaseUrl, serviceKey, accountId, target, []);
        const existing = Array.isArray(current) ? current : [];
        const knownIds = new Set(existing.map((item) => item.id));
        const knownQuestions = new Set(existing.map((item) => String(item.question || "").replace(/\s/g, "")));
        const added: any[] = [];
        let skipped = 0;
        for (const [index, raw] of incoming.entries()) {
          const question = normalizeQuestion(raw, target === "questions_ai" ? "ai" : "custom");
          if (!question) { skipped++; continue; }
          if (!question.id) question.id = target.slice(0, 2) + "_" + index + "_" + crypto.randomUUID().slice(0, 8);
          const dedupeKey = String(question.question || "").replace(/\s/g, "");
          if (knownIds.has(question.id) || knownQuestions.has(dedupeKey)) { skipped++; continue; }
          knownIds.add(question.id); knownQuestions.add(dedupeKey); added.push(question);
        }
        if (added.length) await writeUserDataset(supabaseUrl, serviceKey, accountId, target, [...existing, ...added]);
        const [custom, ai] = await Promise.all([
          readUserDataset(supabaseUrl, serviceKey, accountId, "questions_custom", []),
          readUserDataset(supabaseUrl, serviceKey, accountId, "questions_ai", []),
        ]);
        const total = await loadBuiltinQuestions().then((builtin) =>
          builtin.length + (Array.isArray(custom) ? custom.length : 0) + (Array.isArray(ai) ? ai.length : 0));
        return json({ ok: true, added: added.length, skipped, total }, 200, origin);
      }
      if (route === "/api/generate-tool") {
        const title = String(body.title || "模拟试卷").trim();
        const subject = String(body.subject || "综合").trim();
        const rawQuestions = Array.isArray(body.questions) ? body.questions : [];
        if (!rawQuestions.length) return json({ error: "题目列表为空" }, 400, origin);
        const questions = rawQuestions.map((item) => normalizeQuestion(item, "manual"))
          .filter((item): item is NonNullable<typeof item> => Boolean(item?.is_choice));
        if (!questions.length) return json({ error: "没有有效题目：每题都需要题干、选项和正确选项字母" }, 400, origin);
        return json({ ok: true, title, subject, count: questions.length,
          html: buildQuizHtml(title, subject, questions) }, 200, origin);
      }
      if (route === "/api/ai/generate-paper") {
        const title = String(body.title || "AI 生成试卷").trim();
        const subject = String(body.subject || "综合").trim();
        const stage = String(body.stage || "通用").trim();
        const gradeLabel = String(body.grade_label || body.grade || "").trim();
        const duration = Math.max(20, Math.min(300, Number.parseInt(String(body.duration || 90), 10) || 90));
        type PaperBlueprintSection = { section: string; type: string; count: number; score: number };
        const blueprint = normalizePaperBlueprint(body.blueprint, stage) as PaperBlueprintSection[];
        const knowledge = String(body.knowledge || "").trim();
        const difficulty = String(body.difficulty || "中").trim();
        const promptStage = gradeLabel ? `${stage}${gradeLabel}` : stage;
        const parts = blueprint.map((section: PaperBlueprintSection) => aiSectionPrompt(section, subject, promptStage, knowledge, difficulty));
        const requestedCount = blueprint.reduce<number>((sum: number, item: PaperBlueprintSection) => sum + item.count, 0);
        const prompt = parts.join("\n\n") +
          "\n\n全部输出为一个 JSON 对象，形如 {\"sections\":[{\"section\":...,\"type\":...,\"questions\":[...]}]}。不要代码块标记。";
        const result = await accountChat(supabaseUrl, serviceKey, accountId, req,
          [{ role: "user", content: prompt }], {
            temperature: 0.4, timeout_ms: 110000,
            max_tokens: Math.min(20000, 1200 + requestedCount * 500),
          });
        if (!result.ok) return json({ error: "AI 组卷失败：" + result.error, detail: result.errors }, 502, origin);
        const parsed = parseJsonObject(result.content);
        if (!parsed || !Array.isArray(parsed.sections)) {
          return json({ error: "模型返回无法解析为试卷 JSON，请减少题量或更换免费通道后重试", raw: result.content.slice(0, 1500) }, 502, origin);
        }
        const sections: any[] = [];
        for (const section of parsed.sections) {
          const questions: Array<Record<string, any>> = parseAiQuestions(JSON.stringify(section?.questions || [])) as Array<Record<string, any>>;
          if (!questions.length) continue;
          const score = Math.max(1, Math.min(60, Number.parseInt(String(section.score || 3), 10) || 3));
          questions.forEach((question: Record<string, any>) => { question.score = score; });
          sections.push({
            section: String(section.section || "大题"),
            type: String(section.type || "选择题"),
            score, questions,
          });
        }
        if (!sections.length) return json({ error: "AI 未产出可用试卷", raw: result.content.slice(0, 1200) }, 502, origin);
        const paper = {
          id: "p_" + Date.now() + "_" + crypto.randomUUID().slice(0, 8),
          meta: {
            title, subject, stage, grade: gradeLabel, duration, created: new Date().toISOString().slice(0, 19),
            source: "AI 生成 ⚠️", show_source: true,
            include_answers: Boolean(body.include_answers ?? true),
            answer_card: Boolean(body.answer_card ?? true),
            seal_line: Boolean(body.seal_line ?? true),
            school: String(body.school || "").trim(),
          },
          sections,
        };
        const typedSections = sections as Array<{ questions: Array<{ score?: unknown }> }>;
        const count = typedSections.reduce<number>((sum: number, section) => sum + section.questions.length, 0);
        const score = typedSections.reduce<number>((sum: number, section) =>
          sum + section.questions.reduce<number>((total: number, question) => total + Number(question.score || 0), 0), 0);
        return json({ ok: true, paper, provider: result.provider, count, score }, 200, origin);
      }
      if (route === "/api/paper/recognize-template") {
        const text = String(body.text || "").trim();
        if (text.length < 30) return json({ error: "原卷内容太短（至少 30 字），请上传完整试卷或先在校对区补齐文字" }, 400, origin);
        const engine = String(body.engine || "ai").trim().toLowerCase();
        let warnings: string[] = [];
        let template: Record<string, any> | null = null;
        let used = "rule";
        if (engine === "rule") {
          const parsed = parsePaperText(text) as Record<string, any> | null;
          if (!parsed) return json({ error: "本地规则未能识别出大题/题号，请检查原文格式，或切换「AI 智能」引擎" }, 400, origin);
          template = { ...(parsed.template as Record<string, any>) };
          warnings = Array.isArray(parsed.warnings) ? parsed.warnings as string[] : [];
        } else {
          const result = await accountChat(supabaseUrl, serviceKey, accountId, req,
            [{ role: "user", content: paperTemplatePrompt(text) }], { temperature: 0.2, timeout_ms: 110000, max_tokens: 6000 });
          if (result.ok) {
            const parsedTpl = parsePaperTemplate(result.content) as Record<string, any> | null;
            if (parsedTpl) { template = { ...parsedTpl }; used = result.provider; }
          }
          if (!template) {
            const parsed = parsePaperText(text) as Record<string, any> | null;
            if (parsed) {
              template = { ...(parsed.template as Record<string, any>) };
              warnings = Array.isArray(parsed.warnings) ? parsed.warnings as string[] : [];
              warnings.push("AI 暂不可用，已用本地规则识别，请重点校对大题与分值");
              used = "rule(兜底)";
            } else {
              return json({ error: "模板识别失败：" + (result.ok ? "无法解析卷面结构" : result.error) }, 502, origin);
            }
          }
        }
        if (!template.stage) {
          const head = text.slice(0, 120);
          for (const [keyword, stageName] of [["小学", "小学"], ["初中", "初中"], ["七年级", "初中"], ["八年级", "初中"],
            ["九年级", "初中"], ["中考", "初中"], ["高中", "高中"], ["高一", "高中"],
            ["高二", "高中"], ["高三", "高中"], ["高考", "高中"]] as Array<[string, string]>) {
            if (head.includes(keyword)) { template.stage = stageName; break; }
          }
        }
        template.id = "tpl_" + Date.now() + "_" + crypto.randomUUID().slice(0, 6);
        template.name = String(body.name || template.title_example || template.title_style || "识别的试卷模板").trim().slice(0, 60);
        template.created = new Date().toISOString().slice(0, 19);
        template.provider = used;
        const clean = paperSanitizeTemplate(template);
        return json({ ok: true, template: clean, engine: used, warnings,
          privacy: "原卷文字仅用于本次识别，未保存" }, 200, origin);
      }
      if (route === "/api/sources") {
        const result = makeSource(body);
        if (result.error) return json({ error: result.error }, 400, origin);
        if (!result.item) return json({ error: "invalid_source" }, 400, origin);
        const sources = await readUserDataset(supabaseUrl, serviceKey, accountId, "sources_custom", []);
        const list = [...(Array.isArray(sources) ? sources : []), result.item];
        await writeUserDataset(supabaseUrl, serviceKey, accountId, "sources_custom", list);
        return json({ ok: true, id: result.item.id }, 200, origin);
      }
      if (route === "/api/sources/delete") {
        const id = String(body.id || "");
        const sources = await readUserDataset(supabaseUrl, serviceKey, accountId, "sources_custom", []);
        const list = Array.isArray(sources) ? sources : [];
        await writeUserDataset(supabaseUrl, serviceKey, accountId, "sources_custom",
          list.filter((item) => item.id !== id));
        return json({ ok: true }, 200, origin);
      }
      if (route === "/api/pan-search") {
        const current = await readUserDataset(supabaseUrl, serviceKey, accountId, "pan_favorites", []);
        const result = mutatePanFavorites(Array.isArray(current) ? current : [], body);
        if (result.error) return json({ error: result.error }, 400, origin);
        await writeUserDataset(supabaseUrl, serviceKey, accountId, "pan_favorites", result.items);
        return result.item
          ? json({ ok: true, id: result.item.id }, 200, origin)
          : json({ ok: true }, 200, origin);
      }
      if (route === "/api/materials") {
        const name = String(body.name || "").trim();
        const rawText = String(body.text || "").trim();
        if (rawText.length < 20) return json({ error: "资料太短（至少 20 字），请粘贴或上传后确认内容" }, 400, origin);
        const material = await makeMaterial(name || "未命名资料", rawText,
          String(body.source_url || ""), String(body.exam || ""));
        const current = await readUserDataset(supabaseUrl, serviceKey, accountId, "materials", []);
        const list = Array.isArray(current) ? [...current] : [];
        const duplicateIndex = list.findIndex((item) => item.id === material.id);
        let action = "added";
        if (duplicateIndex >= 0) {
          material.created = list[duplicateIndex].created || material.created;
          list[duplicateIndex] = material;
          action = "updated";
        } else list.push(material);
        await writeUserDataset(supabaseUrl, serviceKey, accountId, "materials", list);
        return json({ ok: true, action, id: material.id, name: material.name,
          passages: material.passages.length, char_count: material.char_count, total: list.length }, 200, origin);
      }
      if (route === "/api/analyze-file") {
        const text = String(body.text || "").trim();
        const material = await makeMaterial(String(body.filename || "文件"), text);
        return json({ ok: true, char_count: material.char_count, passages: material.passages.length,
          preview: material.passages.slice(0, 5).map((item) => item.text.slice(0, 60)) }, 200, origin);
      }
      if (route === "/api/reset") {
        if (body.confirm !== "YES") return json({ error: "危险操作：需要传 confirm=YES 才会清空学习数据" }, 400, origin);
        const removed = await fetch(`${supabaseUrl}/rest/v1/eb_account_data?account_id=eq.${accountId}`, {
          method: "DELETE",
          headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, prefer: "return=representation" },
        });
        if (!removed.ok) return json({ error: "reset_failed" }, 502, origin);
        return json({ ok: true, removed: DATASETS.size ? [...DATASETS] : [] }, 200, origin);
      }
      if (route === "/api/answer" || route === "/api/answer-batch") {
        const questionIndex = new Map<string, any>();
        if (route === "/api/answer-batch") {
          const [builtin, userQuestions, k12] = await Promise.all([
            loadBuiltinQuestions(), loadUserQuestions(supabaseUrl, serviceKey, accountId), loadK12Context(),
          ]);
          for (const question of [...builtin, ...userQuestions, ...k12.allQuestions]) questionIndex.set(question.id, question);
        }
        const [stats, knowledge, mistakes, cards, examLogs] = await Promise.all([
          readUserDataset(supabaseUrl, serviceKey, accountId, "stats", {}),
          readUserDataset(supabaseUrl, serviceKey, accountId, "knowledge", {}),
          readUserDataset(supabaseUrl, serviceKey, accountId, "mistakes", []),
          readUserDataset(supabaseUrl, serviceKey, accountId, "cards", []),
          readUserDataset(supabaseUrl, serviceKey, accountId, "exam_log", []),
        ]);
        let current = { stats: stats || {}, knowledge: knowledge || {}, mistakes: mistakes || [], cards: cards || [], exam_log: Array.isArray(examLogs) ? examLogs : [] };
        let right = 0;
        let recorded = 0;
        const results: Array<{ id: string; correct: boolean | null }> = [];
        const examDetails: any[] = [];
        if (route === "/api/answer") {
          const qid = String(body.id || body.qid || "").trim();
          let question = qid ? await getQuestionById(qid, supabaseUrl, serviceKey, accountId) : null;
          if (!question) {
            question = normalizeQuestion({
              id: qid || ("tmp_" + crypto.randomUUID()),
              question: body.question || "",
              options: body.options || [],
              answer: body.correct_answer || "",
              explanation: body.explanation || "",
              subject: body.subject || "",
              knowledge: body.knowledge || "",
              stage: body.stage || "",
            }, "tmp");
          }
          if (!question || !question.question) return json({ error: "题目不存在或已删除" }, 404, origin);
          const graded = gradeAnswer(question, body.answer);
          if (graded.is_correct === null) {
            return json({ error: "本题未设置标准答案，请自评后手动记入错题本", self_grade: true }, 200, origin);
          }
          const result = applyAnswer(question, graded.chosen, graded.is_correct, current,
            new Date().toISOString().slice(0, 10), new Date().toISOString().slice(0, 19),
            String(body.reason || "").trim());
          if (result.error) return json({ error: result.error, self_grade: true }, 200, origin);
          if (!result.datasets) return json({ error: "answer_recording_failed" }, 500, origin);
          current = result.datasets as typeof current;
          right = graded.is_correct ? 1 : 0;
          await writeUserDatasets(supabaseUrl, serviceKey, accountId, current);
          return json({
            ok: true, correct: graded.is_correct, answer: question.answer,
            explanation: question.explanation || "", knowledge: question.knowledge || "",
            stats: buildStats(current.stats, current.knowledge, current.mistakes, current.cards),
          }, 200, origin);
        }

        const answers = Array.isArray(body.answers) ? body.answers : [];
        if (!answers.length) return json({ error: "answers 为空" }, 400, origin);
        for (const item of answers.slice(0, 150)) {
          if (!item || typeof item !== "object") continue;
          const qid = String(item.id || "").trim();
          const question = questionIndex.get(qid);
          if (!question) continue;
          const rawAnswer = String(item.answer || "").trim();
          const baseDetail = {
            id: qid, answered: Boolean(rawAnswer), question: question.question || "",
            options: Array.isArray(question.options) ? question.options : [],
            answer: question.answer || "", explanation: question.explanation || "",
            subject: question.subject || "", knowledge: question.knowledge || "",
            chapter: question.chapter || "", difficulty: question.difficulty || 0,
            type: question.type || "", stage: question.stage || "",
            has_answer: Boolean(String(question.answer || "").trim()),
          };
          if (!rawAnswer) {
            results.push({ id: qid, correct: null });
            examDetails.push({ ...baseDetail, correct: null, user_answer: "" });
            continue;
          }
          const graded = gradeAnswer(question, rawAnswer);
          if (graded.is_correct === null) {
            results.push({ id: qid, correct: null });
            examDetails.push({ ...baseDetail, has_answer: false, correct: null,
              user_answer: graded.chosen ?? rawAnswer });
            continue;
          }
          recorded += 1;
          results.push({ id: qid, correct: graded.is_correct === true });
          examDetails.push({ ...baseDetail, correct: graded.is_correct === true,
            user_answer: graded.chosen ?? rawAnswer });
          if (graded.is_correct) right += 1;
          const result = applyAnswer(question, graded.chosen, graded.is_correct, current,
            new Date().toISOString().slice(0, 10), new Date().toISOString().slice(0, 19),
            String(item.reason || "未分类").trim());
          if (result.datasets) current = result.datasets as typeof current;
        }
        let examLog: any = null;
        if (body.exam && typeof body.exam === "object" && !Array.isArray(body.exam)) {
          const logs = Array.isArray(current.exam_log) ? [...current.exam_log] : [];
          const prev = logs.length ? logs[logs.length - 1] : null;
          examLog = buildExamLog(examDetails, body.exam, prev, new Date());
          logs.push(examLog);
          current.exam_log = logs.slice(-80);
        }
        await writeUserDatasets(supabaseUrl, serviceKey, accountId, current);
        return json({
          ok: true, recorded, correct: right, results,
          stats: buildStats(current.stats, current.knowledge, current.mistakes, current.cards),
          ...(examLog ? { exam_log: examLog, comparison: examLog.comparison || {} } : {}),
        }, 200, origin);
      }
      if (route === "/api/review/submit") {
        const id = String(body.id || "");
        const cards = await readUserDataset(supabaseUrl, serviceKey, accountId, "cards", []);
        const list = Array.isArray(cards) ? [...cards] : [];
        const index = list.findIndex((card) => card.id === id);
        if (index < 0) return json({ error: "卡片不存在" }, 404, origin);
        const parseStrictInteger = (value: unknown, fallback: number): number => {
          if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
          if (typeof value === "boolean") return Number(value);
          if (typeof value === "string" && /^[+-]?\\d+$/.test(value.trim())) return Number(value.trim());
          return fallback;
        };
        let rating;
        if (body.rating !== undefined && body.rating !== null) {
          rating = Math.max(1, Math.min(4, parseStrictInteger(body.rating, 3)));
        } else {
          const quality = Math.max(0, Math.min(5, parseStrictInteger(body.quality ?? 3, 3)));
          rating = quality <= 1 ? 1 : quality === 2 ? 2 : quality >= 4 ? 4 : 3;
        }
        const updated = fsrsReview(list[index], rating);
        updated.mastered = updated.reps >= 4 && Number(updated.stability || 0) >= 21;
        list[index] = updated;
        await writeUserDataset(supabaseUrl, serviceKey, accountId, "cards", list);
        return json({ ok: true, card: updated, algorithm: "FSRS-5" }, 200, origin);
      }
      if (route === "/api/paper/assemble") {
        const title = String(body.title || "题库抽取试卷").trim();
        const subject = String(body.subject || "").trim();
        const stage = String(body.stage || "").trim();
        const gradeSpec = String(body.grade || "").trim();
        const blueprint = normalizePaperBlueprint(body.blueprint, stage || "通用");
        let pool = await loadAllExamQuestions(supabaseUrl, serviceKey, accountId);
        if (subject) pool = pool.filter((question) => question.subject === subject);
        if (stage) pool = pool.filter((question) => question.stage === stage);
        if (gradeSpec) pool = pool.filter((question) => gradeMatches(question.grade, gradeSpec));
        const chapterFilter = String(body.chapter || "").trim();
        if (chapterFilter) pool = pool.filter((question) => String(question.chapter || "") === chapterFilter || String(question.chapter || "").includes(chapterFilter));
        const knowledgeFilter = String(body.knowledge || "").trim();
        const difficultyFilter = Math.max(0, Math.min(3, Number.parseInt(String(body.difficulty || 0), 10) || 0));
        if (knowledgeFilter) pool = pool.filter((question) => String(question.knowledge || "").includes(knowledgeFilter));
        if (difficultyFilter) pool = pool.filter((question) => Number(question.difficulty || 0) === difficultyFilter);
        const seed = typeof body.seed === "string" || typeof body.seed === "number" ? body.seed : null;
        const assembled = assemblePaperFromBank(blueprint, pool, seed as null);
        const meta = {
          title, subject: subject || "混合科目", stage: stage || "混合学段",
          grade: String(body.grade_label || gradeSpec || ""),
          duration: Math.max(20, Math.min(300, Number.parseInt(String(body.duration || 90), 10) || 90)),
          created: new Date().toISOString().slice(0, 19),
          source: "题库抽取", show_source: true, include_answers: true,
          answer_card: true, seal_line: true,
        };
        const paper = {
          id: "p_" + Date.now() + "_" + crypto.randomUUID().slice(0, 8),
          meta, sections: assembled.sections,
        };
        const count = assembled.sections.reduce((sum, section) => sum + section.questions.length, 0);
        const score = assembled.sections.reduce((sum, section) =>
          sum + section.questions.reduce((total, question) => total + Number(question.score || 0), 0), 0);
        return json({ ok: true, paper, count, score, missing: assembled.missing }, 200, origin);
      }
      if (route === "/api/papers") {
        const paper: Record<string, any> = body.paper && typeof body.paper === "object" ? body.paper as Record<string, any> : body;
        if (!paper || !Array.isArray(paper.sections) || !paper.sections.length) {
          return json({ error: "试卷内容为空" }, 400, origin);
        }
        const saved: Record<string, any> = { ...paper, id: paper.id || ("p_" + Date.now() + "_" + crypto.randomUUID().slice(0, 8)) };
        saved.html = renderPaperHtml(saved);
        saved.saved_at = new Date().toISOString().slice(0, 19);
        const papers = await readUserDataset(supabaseUrl, serviceKey, accountId, "papers", []);
        const list = Array.isArray(papers) ? papers.filter((item) => item.id !== saved.id) : [];
        list.push(saved);
        await writeUserDataset(supabaseUrl, serviceKey, accountId, "papers", list);
        const paperSections = saved.sections as Array<{ questions?: Array<{ score?: unknown }> }>;
        const count = paperSections.reduce<number>((sum: number, section) =>
          sum + (section.questions || []).length, 0);
        const score = paperSections.reduce<number>((sum: number, section) =>
          sum + (section.questions || []).reduce<number>((total: number, question) =>
            total + Number(question.score || 0), 0), 0);
        return json({ ok: true, id: saved.id, count, score }, 200, origin);
      }
      if (route === "/api/paper/render") {
        const transient = body.paper as Record<string, any> | undefined;
        if (transient && typeof transient === "object" && Array.isArray(transient.sections) &&
            String(transient?.meta?.title || "").trim()) {
          return new Response(renderPaperHtml(transient), { status: 200, headers: {
            "content-type": "text/html; charset=utf-8", "cache-control": "no-store",
            ...(origin ? { "access-control-allow-origin": origin, vary: "Origin" } : {}),
          }});
        }
        const id = String(body.id || "").trim();
        if (!id) return json({ error: "id 必填" }, 400, origin);
        const papers = await readUserDataset(supabaseUrl, serviceKey, accountId, "papers", []);
        const paper = (Array.isArray(papers) ? papers : []).find((item) => item.id === id);
        if (!paper) return json({ error: "试卷不存在" }, 404, origin);
        return new Response(renderPaperHtml(paper), { status: 200, headers: {
          "content-type": "text/html; charset=utf-8", "cache-control": "no-store",
          ...(origin ? { "access-control-allow-origin": origin, vary: "Origin" } : {}),
        }});
      }
      if (route === "/api/templates") {
        const template: Record<string, any> = paperSanitizeTemplate(body.template && typeof body.template === "object" ? body.template : {});
        if (!Array.isArray(template.sections) || !template.sections.length) {
          return json({ error: "模板内容为空" }, 400, origin);
        }
        const saved = { ...template, id: template.id || ("tpl_" + Date.now() + "_" + crypto.randomUUID().slice(0, 6)),
          saved_at: new Date().toISOString().slice(0, 19) };
        const templates = await readUserDataset(supabaseUrl, serviceKey, accountId, "paper_templates", []);
        const list = Array.isArray(templates) ? templates.filter((item) => item.id !== saved.id) : [];
        list.push(saved);
        await writeUserDataset(supabaseUrl, serviceKey, accountId, "paper_templates", list);
        return json({ ok: true, id: saved.id, total: list.length, template: saved,
          privacy: "模板只保存题型/分值/版式，不保存原文与原题" }, 200, origin);
      }
      if (route === "/api/templates/delete") {
        const id = String(body.id || "").trim();
        const templates = await readUserDataset(supabaseUrl, serviceKey, accountId, "paper_templates", []);
        const list = Array.isArray(templates) ? templates : [];
        const remaining = list.filter((item) => item.id !== id);
        await writeUserDataset(supabaseUrl, serviceKey, accountId, "paper_templates", remaining);
        return json({ ok: true, deleted: list.length - remaining.length }, 200, origin);
      }
      if (route === "/api/paper/from-template") {
        const id = String(body.id || "").trim();
        const templates = await readUserDataset(supabaseUrl, serviceKey, accountId, "paper_templates", []);
        const foundTemplate = (Array.isArray(templates) ? templates : []).find((item) => item.id === id);
        if (!foundTemplate) return json({ error: "模板不存在" }, 404, origin);
        const template = paperSanitizeTemplate(foundTemplate) as Record<string, any>;
        const stage = String(body.stage || template.stage || "").trim();
        const blueprint = blueprintFromTemplate(template, stage || "通用") as Array<Record<string, any>>;
        const requestedSource = String(body.source || "bank").trim().toLowerCase();
        const source = ["bank", "ai", "mixed"].includes(requestedSource) ? requestedSource : "bank";
        const title = String(body.title || "").trim() || `${template.name || "同款卷"} · 同款新卷`;
        const layout: Record<string, any> = paperNormLayout(template.layout || {});
        for (const key of ["seal_line", "answer_card", "include_answers", "score_table", "columns", "answer_space"] as string[]) {
          if (body[key] !== undefined && body[key] !== null) {
            if (key === "columns") layout.columns = body[key] === "double" ? "double" : "single";
            else layout[key] = Boolean(body[key]);
          }
        }
        const cleanLayout = paperNormLayout(layout) as Record<string, any>;
        const meta: Record<string, any> = {
          title,
          subject: String(body.subject || template.subject || "").trim(),
          stage: String(body.stage || template.stage || "").trim(),
          duration: template.duration || 90,
          created: new Date().toISOString().slice(0, 19),
          source: `模板组卷（${template.name || ""}）`,
          template_id: id,
          show_source: body.show_source === undefined ? true : Boolean(body.show_source),
          include_answers: cleanLayout.include_answers,
          answer_card: cleanLayout.answer_card,
          seal_line: cleanLayout.seal_line,
          score_table: cleanLayout.score_table,
          school: String(body.school || template.school || "").trim(),
          exam_note: String(body.exam_note || template.exam_note || "").trim(),
          instructions: Array.isArray(template.instructions) ? template.instructions : [],
          layout: cleanLayout,
        };
        const knowledge = String(body.knowledge || "").trim();
        const difficulty = String(body.difficulty || "").trim();
        const fillSection = async (sectionReq: Record<string, any>): Promise<{ questions: Array<Record<string, any>>; provider: string; error: string }> => {
          const prompt = aiSectionPrompt(sectionReq, meta.subject || "综合", meta.stage || "通用", knowledge, difficulty);
          const result = await accountChat(supabaseUrl, serviceKey, accountId, req,
            [{ role: "user", content: prompt }], { temperature: 0.4, timeout_ms: 110000,
              max_tokens: Math.min(16000, 600 + Number(sectionReq.count || 5) * 500) });
          if (!result.ok) return { questions: [], provider: "", error: result.error || "AI 调用失败" };
          const qs = parseAiQuestions(result.content) as Array<Record<string, any>>;
          return { questions: qs, provider: result.provider, error: "" };
        };
        let sections: Array<Record<string, any>> = [];
        let missing: Array<Record<string, any>> = [];
        const warnings: string[] = [];
        let provider = "";
        if (source === "bank" || source === "mixed") {
          let pool = await loadAllExamQuestions(supabaseUrl, serviceKey, accountId);
          if (meta.subject) pool = pool.filter((question) => question.subject === meta.subject);
          if (meta.stage) pool = pool.filter((question) => question.stage === meta.stage);
          const seed = typeof body.seed === "string" || typeof body.seed === "number" ? body.seed : null;
          const assembled = assemblePaperFromBank(blueprint, pool, seed as null) as Record<string, any>;
          sections = (assembled.sections || []) as Array<Record<string, any>>;
          missing = (assembled.missing || []) as Array<Record<string, any>>;
          if (source === "bank" && missing.length) {
            const missingCount = missing.reduce((sum: number, item: Record<string, any>) => sum + Number(item.need || 0), 0);
            return json({ ok: true, paper: null, sections: null, missing,
              error: `题库不足以填满模板（缺 ${missingCount} 题），建议改用「混合同款」或「AI 生成」` }, 200, origin);
          }
          if (source === "mixed") {
            for (let i = 0; i < sections.length; i++) {
              const sec = sections[i];
              const need = Number(blueprint[i]?.count || 0) - (sec.questions || []).length;
              if (need <= 0) continue;
              const reqSection = { ...blueprint[i], count: need };
              const filled = await fillSection(reqSection);
              if (filled.questions.length) {
                filled.questions.slice(0, need).forEach((question: Record<string, any>) => {
                  question.score = sec.score; question.type = sec.type; (sec.questions || []).push(question);
                });
                if (filled.provider) provider = filled.provider;
              }
              const left = Number(blueprint[i]?.count || 0) - (sec.questions || []).length;
              if (left > 0) warnings.push(`${sec.section} 还差 ${left} 题（AI 补题失败${filled.error ? "：" + filled.error : ""}）`);
            }
            missing = sections.map((sec: Record<string, any>, i: number) => ({
              section: sec.section, type: sec.type, score: sec.score,
              need: Number(blueprint[i]?.count || 0) - (sec.questions || []).length,
            })).filter((item: Record<string, any>) => item.need > 0);
            if (!sections.some((sec: Record<string, any>) => (sec.questions || []).length > 0)) {
              return json({ error: "题库缺题且 AI 补题失败：" + (warnings.slice(-3).join("；") || "请检查 AI 配置"),
                missing, warnings }, 502, origin);
            }
          }
        } else {
          for (const bp of blueprint) {
            const filled = await fillSection(bp);
            const qs = filled.questions.slice(0, Number(bp.count || 0));
            if (qs.length) {
              qs.forEach((question: Record<string, any>) => { question.score = bp.score; question.type = bp.type; });
              sections.push({ section: bp.section, type: bp.type, score: bp.score, note: bp.note || "",
                answer_space: bp.answer_space, questions: qs });
              if (filled.provider) provider = filled.provider;
            }
            if (qs.length < Number(bp.count || 0)) {
              warnings.push(`${bp.section} 只生成 ${qs.length}/${bp.count} 题${filled.error ? "（" + filled.error + "）" : ""}`);
            }
          }
          if (!sections.length) return json({ error: "AI 同款组卷失败：" + (warnings.slice(-3).join("；") || "未产出可用题目") }, 502, origin);
          missing = sections.map((sec: Record<string, any>, i: number) => ({
            section: sec.section, type: sec.type, score: sec.score,
            need: Number(blueprint[i]?.count || 0) - (sec.questions || []).length,
          })).filter((item: Record<string, any>) => item.need > 0);
        }
        if (source === "mixed") meta.source = "混合同款组卷（题库 + AI 补题 ⚠️）";
        else if (source === "ai") meta.source = `AI 同款组卷 ⚠️（${provider}）`;
        const paper = {
          id: "p_" + Date.now() + "_" + crypto.randomUUID().slice(0, 8),
          meta, sections,
        };
        const count = sections.reduce((sum: number, section: Record<string, any>) => sum + (section.questions || []).length, 0);
        const score = sections.reduce((sum: number, section: Record<string, any>) =>
          sum + (section.questions || []).reduce((total: number, question: Record<string, any>) => total + Number(question.score || 0), 0), 0);
        return json({ ok: true, paper, count, score, provider, missing, warnings }, 200, origin);
      }
      if (route === "/api/paper/reconstruct") {
        const text = String(body.text || "").trim();
        if (text.length < 30) return json({ error: "原卷内容太短（至少 30 字），请上传完整试卷或先在校对区补齐文字" }, 400, origin);
        const engine = String(body.engine || "ai").trim().toLowerCase();
        const overrides = {
          title: String(body.title || "").trim(), subject: String(body.subject || "").trim(),
          stage: String(body.stage || "").trim(),
        };
        let warnings: string[] = [];
        let paper: Record<string, any> | null = null;
        let provider = "rule";
        if (engine !== "rule") {
          const result = await accountChat(supabaseUrl, serviceKey, accountId, req,
            [{ role: "user", content: paperReconstructPrompt(text) }], { temperature: 0.1, timeout_ms: 110000, max_tokens: 16000 });
          if (result.ok) {
            const parsed = paperParseReconstructed(result.content, text) as Record<string, any> | null;
            if (parsed) {
              paper = parsed;
              provider = String(parsed?.meta?.source || "").includes("AI") ? result.provider : "rule";
            }
          }
          if (!paper) warnings.push("AI 未返回可用结构，已用本地规则还原，请在打印前逐题校对");
        }
        if (!paper) {
          paper = paperReconstructFromText(text, overrides) as Record<string, any> | null;
          provider = "rule";
        }
        if (!paper) return json({ error: "无法从内容中还原题目，请检查文字是否包含题号（如 1. / 一、选择题）或切换引擎" }, 400, origin);
        for (const key of ["title", "subject", "stage"] as string[]) {
          if (overrides[key as keyof typeof overrides]) paper.meta[key] = overrides[key as keyof typeof overrides];
        }
        paper.meta.engine = provider;
        const paperWarnings = ([...(Array.isArray(paper.warnings) ? paper.warnings : []), ...warnings]).slice(0, 10);
        return json({ ok: true, paper, provider, warnings: paperWarnings,
          privacy: "原卷文字仅用于本次还原，未保存原文；仅在你点「保存到试卷库」时保存还原后的试卷" }, 200, origin);
      }
      if (route === "/api/mistakes") {
        const current = await readUserDataset(supabaseUrl, serviceKey, accountId, "mistakes", []);
        const result = addMistake(Array.isArray(current) ? current : [], body);
        if (result.error) return json({ error: result.error }, 400, origin);
        if (!result.item) return json({ error: "mistake_creation_failed" }, 500, origin);
        await writeUserDataset(supabaseUrl, serviceKey, accountId, "mistakes", result.mistakes);
        return json({ ok: true, id: result.item.id }, 200, origin);
      }
      if (route === "/api/mistakes/clear") {
        const current = await readUserDataset(supabaseUrl, serviceKey, accountId, "mistakes", []);
        const mistakes = clearMistake(Array.isArray(current) ? current : [], body);
        await writeUserDataset(supabaseUrl, serviceKey, accountId, "mistakes", mistakes);
        const [stats, knowledge, cards] = await Promise.all([
          readUserDataset(supabaseUrl, serviceKey, accountId, "stats", {}),
          readUserDataset(supabaseUrl, serviceKey, accountId, "knowledge", {}),
          readUserDataset(supabaseUrl, serviceKey, accountId, "cards", []),
        ]);
        return json({ ok: true, stats: buildStats(stats || {}, knowledge || {}, mistakes, cards || []) }, 200, origin);
      }
      if (route === "/api/mistakes/update") {
        const current = await readUserDataset(supabaseUrl, serviceKey, accountId, "mistakes", []);
        const result = updateMistake(Array.isArray(current) ? current : [], body);
        if (result.error) return json({ error: result.error }, result.error === "错题不存在" ? 404 : 400, origin);
        await writeUserDataset(supabaseUrl, serviceKey, accountId, "mistakes", result.mistakes);
        const [stats, knowledge, cards] = await Promise.all([
          readUserDataset(supabaseUrl, serviceKey, accountId, "stats", {}),
          readUserDataset(supabaseUrl, serviceKey, accountId, "knowledge", {}),
          readUserDataset(supabaseUrl, serviceKey, accountId, "cards", []),
        ]);
        return json({ ok: true, mistake: result.item, stats: buildStats(stats || {}, knowledge || {}, result.mistakes, cards || []) }, 200, origin);
      }
      if (route === "/api/mistakes/delete") {
        const current = await readUserDataset(supabaseUrl, serviceKey, accountId, "mistakes", []);
        await writeUserDataset(supabaseUrl, serviceKey, accountId, "mistakes",
          deleteMistake(Array.isArray(current) ? current : [], String(body.id || "")));
        return json({ ok: true }, 200, origin);
      }
      if (route === "/api/knowledge") {
        const current = await readUserDataset(supabaseUrl, serviceKey, accountId, "knowledge", {});
        const result = updateKnowledge(current || {}, body);
        if (result.error) return json({ error: result.error }, 400, origin);
        await writeUserDataset(supabaseUrl, serviceKey, accountId, "knowledge", result.knowledge);
        return json({ ok: true, knowledge: result.knowledge }, 200, origin);
      }
      if (route === "/api/checkin") {
        const [current, stats] = await Promise.all([
          readUserDataset(supabaseUrl, serviceKey, accountId, "checkin", []),
          readUserDataset(supabaseUrl, serviceKey, accountId, "stats", {}),
        ]);
        const days = addCheckin(Array.isArray(current) ? current : [], stats || {}, body);
        await writeUserDataset(supabaseUrl, serviceKey, accountId, "checkin", days);
        return json({ ok: true, days, streak: calcStreak(stats || {}) }, 200, origin);
      }
      if (route === "/api/notes") {
        const current = await readUserDataset(supabaseUrl, serviceKey, accountId, "notes", []);
        const result = addNote(Array.isArray(current) ? current : [], body);
        if (result.error) return json({ error: result.error }, 400, origin);
        await writeUserDataset(supabaseUrl, serviceKey, accountId, "notes", result.notes);
        return json({ ok: true, note: result.note }, 200, origin);
      }
      if (route === "/api/profile") {
        const profile = normalizeProfile(body);
        await writeUserDataset(supabaseUrl, serviceKey, accountId, "profile", profile);
        return json({ ok: true, profile, greeting: profileGreeting(profile) }, 200, origin);
      }
      if (route === "/api/plan") {
        const result = generatePlan(body);
        if (result.error) return json({ error: result.error }, 400, origin);
        await writeUserDataset(supabaseUrl, serviceKey, accountId, "plan", result.plan);
        return json({ ok: true, plan: result.plan }, 200, origin);
      }
      if (route === "/api/notes/delete") {
        const current = await readUserDataset(supabaseUrl, serviceKey, accountId, "notes", []);
        await writeUserDataset(supabaseUrl, serviceKey, accountId, "notes",
          deleteNote(Array.isArray(current) ? current : [], String(body.id || "")));
        return json({ ok: true }, 200, origin);
      }
      return json({ error: "route_not_migrated", route }, 404, origin);
    } catch {
      return json({ error: "dataset_write_failed" }, 502, origin);
    }
  }

  if (req.method === "POST" && url.searchParams.get("action") === "import") {
    const rawArchive = await req.text();
    if (rawArchive.length > 5_000_000) return json({ error: "archive_too_large" }, 413, origin);
    let archive: { format_version?: number; dataset_count?: number; dataset_names?: string[];
      dataset_counts?: Record<string, number>; sha256?: string; datasets?: Record<string, unknown> };
    try { archive = JSON.parse(rawArchive); } catch { return json({ error: "invalid_archive_json" }, 400, origin); }
    const names = [...DATASETS].sort();
    const datasets = archive?.datasets;
    if (archive?.format_version !== 2 || !datasets || typeof datasets !== "object" || Array.isArray(datasets)) {
      return json({ error: "unsupported_backup_format" }, 400, origin);
    }
    const actualNames = Object.keys(datasets).sort();
    const sensitiveFields = findSensitiveDataKeys(datasets);
    if (sensitiveFields.length) {
      return json({ error: "sensitive_fields_in_backup", fields: sensitiveFields.slice(0, 20) }, 400, origin);
    }
    if (actualNames.length !== names.length || actualNames.some((name, i) => name !== names[i]) ||
        archive.dataset_count !== names.length ||
        !Array.isArray(archive.dataset_names) ||
        archive.dataset_names.length !== names.length ||
        archive.dataset_names.some((name, i) => name !== names[i]) ||
        typeof archive.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(archive.sha256)) {
      return json({ error: "incomplete_or_invalid_backup" }, 400, origin);
    }
    const counts: Record<string, number> = {};
    for (const [key, value] of Object.entries(datasets)) {
      counts[key] = Array.isArray(value) || (value !== null && typeof value === "object")
        ? Object.keys(value).length : (value === null ? 0 : 1);
    }
    if (canonicalJson(counts) !== canonicalJson(archive.dataset_counts)) {
      return json({ error: "backup_count_mismatch" }, 400, origin);
    }
    const actualChecksum = await sha256Hex(canonicalJson(datasets));
    if (actualChecksum !== archive.sha256) {
      return json({ error: "backup_checksum_mismatch" }, 400, origin);
    }
    const imported = await fetch(`${supabaseUrl}/rest/v1/rpc/eb_import_account_datasets`, {
      method: "POST",
      headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, "content-type": "application/json" },
      body: JSON.stringify({ p_account_id: accountId, p_datasets: datasets, p_schema_version: 1 }),
    });
    return new Response(await imported.text() || "0", { status: imported.status, headers: {
      "content-type": "application/json; charset=utf-8", "cache-control": "no-store",
      ...(origin ? { "access-control-allow-origin": origin, vary: "Origin" } : {}),
    }});
  }

  const dataset = url.searchParams.get("dataset") ?? "";
  if (!DATASETS.has(dataset)) return json({ error: "invalid_dataset" }, 400, origin);
  const restUrl = new URL(`${supabaseUrl}/rest/v1/eb_account_data`);
  restUrl.searchParams.set("account_id", `eq.${accountId}`);
  restUrl.searchParams.set("dataset", `eq.${dataset}`);
  restUrl.searchParams.set("select", "dataset,data,schema_version,revision,updated_at");

  if (req.method === "GET") {
    const response = await fetch(restUrl, { headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}` } });
    return new Response(await response.text() || "[]", { status: response.status, headers: {
      "content-type": "application/json; charset=utf-8", "cache-control": "no-store",
      ...(origin ? { "access-control-allow-origin": origin, vary: "Origin" } : {}),
    }});
  }

  const raw = await req.text();
  if (raw.length > 1_000_000) return json({ error: "payload_too_large" }, 413, origin);
  let body: { data?: unknown };
  try { body = JSON.parse(raw); } catch { return json({ error: "invalid_json" }, 400, origin); }
  if (!Object.prototype.hasOwnProperty.call(body, "data")) return json({ error: "data_required" }, 400, origin);

  // RPC is callable only by service_role; accountId was resolved by ai-auth above.
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/eb_upsert_account_dataset`, {
    method: "POST",
    headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, "content-type": "application/json" },
    body: JSON.stringify({ p_account_id: accountId, p_dataset: dataset, p_data: body.data, p_schema_version: 1 }),
  });
  return new Response(await response.text() || "[]", { status: response.status, headers: {
    "content-type": "application/json; charset=utf-8", "cache-control": "no-store",
    ...(origin ? { "access-control-allow-origin": origin, vary: "Origin" } : {}),
  }});
});
