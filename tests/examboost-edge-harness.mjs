// Node-based contract harness for the hosted Supabase Edge Function
// `supabase/functions/examboost-data/index.ts`.
//
// Emulates the slice of PostgREST / RPCs / ai-auth / bank & K12 asset origin that the Edge
// Function talks to (fixtures are sliced from the repo's real data files), then drives the real
// handler end to end. Requires Node.js >= 22.6 (native TypeScript type stripping).
//
// Usage: node tests/examboost-edge-harness.mjs

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const EDGE_ENTRY = path.join(ROOT, "supabase", "functions", "examboost-data", "index.ts");

const SUPABASE_URL = "http://sb.test";
const SERVICE_KEY = "service-role-test-key";
const SITE_KEY = "site-account-key";
const ACCOUNT_ID = 77;
const BANK_BASE = "http://bank.test/examboost-bank";
const K12_BASE = "http://k12.test/examboost-k12";

// ---------------------------------------------------------------- fixtures from repo data files
const loadFixture = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));
const bankFixtures = {};
for (const stem of ["gongkao_shenlun", "gongkao_xingce", "kaogong", "kaoyan_english", "other", "poetry_recite"]) {
  const items = loadFixture(`app/data_bank/${stem}.json`);
  bankFixtures[stem] = items.slice(0, 4);
}
const k12TopicsAll = loadFixture("app/data_k12/topics.json");
const k12DepsAll = loadFixture("app/data_k12/dependencies.json");
const k12SubjectCodes = ["math", "chinese", "english", "physics", "chemistry", "biology", "history", "geography", "morality", "politics", "science", "coding", "ai_literacy"];
const k12QuestionsBySubject = {};
const k12TopicIds = new Set();
for (const code of k12SubjectCodes) {
  let items = [];
  try { items = loadFixture(`app/data_k12/questions/${code}.json`).slice(0, 2); } catch { items = []; }
  k12QuestionsBySubject[code] = items;
  for (const item of items) if (item.topicId) k12TopicIds.add(item.topicId);
}
const k12Topics = k12TopicsAll.filter((topic) => k12TopicIds.has(topic.id));
const k12Deps = k12DepsAll.filter((edge) => k12TopicIds.has(edge.topicId) && k12TopicIds.has(edge.prerequisiteId));

// ---------------------------------------------------------------- in-memory account store
const datasetStore = new Map(); // dataset -> data
const settingsStore = new Map(); // accountId -> llm_config
let accountDataDeleted = false;

const jsonResponse = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const textResponse = (text, status = 200, type = "application/json") =>
  new Response(text, { status, headers: { "content-type": type } });

function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  const record = value;
  return "{" + Object.keys(record).sort().map((key) => JSON.stringify(key) + ":" + canonicalJson(record[key])).join(",") + "}";
}
async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
  const method = (init.method || "GET").toUpperCase();
  const bodyText = init.body ? String(init.body) : "";
  const parsedUrl = new URL(url);
  const pathname = parsedUrl.pathname;

  if (url.startsWith(`${SUPABASE_URL}/rest/v1/eb_account_data`)) {
    if (method === "GET") {
      const dsMatch = (parsedUrl.searchParams.get("dataset") || "").match(/^eq\.(.*)$/);
      const datasets = dsMatch ? [dsMatch[1]] : [...datasetStore.keys()];
      // emulate PostgREST row per dataset; `select=data` responses read rows[0].data
      return jsonResponse(datasets.filter((name) => datasetStore.has(name)).map((dataset) => ({
        dataset, data: datasetStore.get(dataset), schema_version: 1, revision: 1, updated_at: new Date().toISOString(),
      })));
    }
    if (method === "DELETE") { datasetStore.clear(); accountDataDeleted = true; return jsonResponse([]); }
    return jsonResponse({ error: "unsupported" }, 405);
  }
  if (url.startsWith(`${SUPABASE_URL}/rest/v1/rpc/eb_upsert_account_datasets`)) {
    const body = JSON.parse(bodyText || "{}");
    for (const [key, value] of Object.entries(body.p_datasets || {})) datasetStore.set(key, value);
    return jsonResponse({ ok: true });
  }
  if (url.startsWith(`${SUPABASE_URL}/rest/v1/rpc/eb_upsert_account_dataset`)) {
    const body = JSON.parse(bodyText || "{}");
    datasetStore.set(String(body.p_dataset), body.p_data);
    return jsonResponse({ ok: true });
  }
  if (url.startsWith(`${SUPABASE_URL}/rest/v1/rpc/eb_import_account_datasets`)) {
    const body = JSON.parse(bodyText || "{}");
    datasetStore.clear();
    for (const [key, value] of Object.entries(body.p_datasets || {})) datasetStore.set(key, value);
    return jsonResponse({ imported: Object.keys(body.p_datasets || {}).length });
  }
  if (url.startsWith(`${SUPABASE_URL}/rest/v1/eb_account_settings`)) {
    if (method === "GET") {
      const config = settingsStore.get(ACCOUNT_ID);
      return jsonResponse(config ? [{ llm_config: config }] : []);
    }
    if (method === "POST") {
      const body = JSON.parse(bodyText || "{}");
      settingsStore.set(ACCOUNT_ID, body.llm_config || {});
      return jsonResponse(null, 201);
    }
  }
  if (url === `${SUPABASE_URL}/functions/v1/ai-auth/ai/auth/me`) {
    const auth = new Headers(init.headers || {});
    return auth.get("authorization") === "Bearer " + SITE_KEY ? jsonResponse({ id: ACCOUNT_ID }) : jsonResponse({ error: "unauthorized" }, 401);
  }
  if (url.startsWith(`${BANK_BASE}/`)) {
    const stem = pathname.split("/").pop().replace(/\.json$/, "");
    if (stem in bankFixtures) return jsonResponse(bankFixtures[stem]);
    return jsonResponse({ error: "not found" }, 404);
  }
  if (url.startsWith(`${K12_BASE}/`)) {
    const rel = pathname.slice(new URL(K12_BASE).pathname.length + 1);
    if (rel === "topics.json") return jsonResponse(k12Topics);
    if (rel === "dependencies.json") return jsonResponse(k12Deps);
    const match = rel.match(/^questions\/([a-z_]+)\.json$/);
    if (match && match[1] in k12QuestionsBySubject) return jsonResponse(k12QuestionsBySubject[match[1]]);
    return jsonResponse({ error: "not found" }, 404);
  }
  if (url.includes("raw.githubusercontent.com/schvinkk/kk-ai-examboost/")) {
    const match = pathname.match(/\/app\/(sources\.json|pan_search\.json|open_resources\.json)$/);
    if (match) return jsonResponse(loadFixture(`app/${match[1]}`));
    return jsonResponse({ error: "not found" }, 404);
  }
  if (url.includes("ai-gateway.kilo.ai") && url.endsWith("/models")) {
    return jsonResponse({ data: [{ id: "test-model" }] });
  }
  if (url.endsWith("/chat/completions")) {
    const payload = bodyText ? JSON.parse(bodyText) : {};
    const messages = Array.isArray(payload.messages) ? payload.messages : [];
    const last = messages[messages.length - 1] || {};
    const userText = String(last.content || "");
    let content = "{\"answer\":\"示例回答\",\"explanation\":\"示例解析\"}";
    if (userText.includes("题目") || userText.includes("出题")) {
      content = JSON.stringify({ questions: [{ type: "选择题", question: "1+1=?", options: ["A. 1", "B. 2"], answer: "B", explanation: "基础加法", knowledge: "算术" }] });
    }
    return jsonResponse({ choices: [{ message: { role: "assistant", content } }] });
  }
  throw new Error(`unexpected fetch: ${method} ${url}`);
};

// ---------------------------------------------------------------- Deno stub + import
let edgeHandler = null;
globalThis.Deno = {
  env: {
    get: (key) => ({
      SUPABASE_URL,
      SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
      EXAMBOOST_AUTH_URL: `${SUPABASE_URL}/functions/v1/ai-auth/ai`,
      EXAMBOOST_BANK_BASE: BANK_BASE,
      EXAMBOOST_K12_BASE: K12_BASE,
    }[key] ?? ""),
  },
  serve: (handler) => { edgeHandler = handler; return { finished: Promise.resolve() }; },
};
await import(EDGE_ENTRY);
assert.equal(typeof edgeHandler, "function", "ExamBoost Edge handler was not registered");

// ---------------------------------------------------------------- request helpers & assertions
let passed = 0;
async function call(method, pathWithQuery, { token = SITE_KEY, body = null, origin = "https://xiaokai-useful-box.us.ci" } = {}) {
  const target = new URL("https://edge.test/");
  const [routePath, query = ""] = pathWithQuery.split("?");
  if (routePath) target.searchParams.set("route", routePath);
  for (const [key, value] of new URLSearchParams(query)) target.searchParams.set(key, value);
  const headers = {};
  if (origin) headers.origin = origin;
  if (token) headers.authorization = "Bearer " + token;
  if (body !== null) headers["content-type"] = "application/json";
  const request = new Request(target.toString(), {
    method, headers, body: body === null ? undefined : JSON.stringify(body),
  });
  return edgeHandler(request);
}
const readJson = async (res) => await res.json();
function check(name, condition, detail = "") {
  if (!condition) { console.error("FAIL", name, detail); throw new Error("assertion failed: " + name + " " + detail); }
  passed += 1;
  console.log("ok -", name);
}

// ---------------------------------------------------------------- tests
// health / origin / auth gate
{
  const health = await call("GET", "/api/health", { token: null, origin: null });
  const data = await readJson(health);
  check("health 200 + version 4.5.0", health.status === 200 && data.ok === true && data.version === "4.5.0" && data.backend === "supabase", JSON.stringify(data));
  const badOrigin = await call("GET", "/api/config", { origin: "https://evil.example" });
  check("disallowed origin 403", badOrigin.status === 403);
  const noAuth = await call("GET", "/api/stats", { token: null });
  check("protected route rejects missing key", noAuth.status === 401);
  const badKey = await call("GET", "/api/stats", { token: "wrong-key" });
  check("protected route rejects wrong key", badKey.status === 401);
  const cfg = await readJson(await call("GET", "/api/config"));
  check("config version 4.5.0", cfg.version === "4.5.0" && cfg.backend === "supabase" && cfg.k12 === true, JSON.stringify(cfg));
  const status = await readJson(await call("GET", "/api/status"));
  check("status initialized with bank", status.initialized === true && status.version === "4.5.0" && status.total_questions > 20 && status.builtin_questions === status.total_questions, JSON.stringify(status));
  const bankStats = await readJson(await call("GET", "/api/bank/stats"));
  check("bank stats", bankStats.builtin > 20 && bankStats.user === 0 && bankStats.total === bankStats.builtin, JSON.stringify(bankStats));
}

// facets + questions + blueprint (v4)
let sampleQuestion = null;
{
  const facets = await readJson(await call("GET", "/api/facets"));
  check("facets shape", facets.total > 20 && Array.isArray(Object.keys(facets.stages)) && Array.isArray(Object.keys(facets.subjects)) && facets.types && facets.knowledge, JSON.stringify({ total: facets.total, stages: Object.keys(facets.stages).slice(0, 3) }));
  const stage = Object.keys(facets.stages)[0];
  const filtered = await readJson(await call("GET", "/api/facets?stage=" + encodeURIComponent(stage)));
  check("facets stage filter", filtered.total > 0 && filtered.total <= facets.total && Object.keys(filtered.stages).length <= 1, JSON.stringify({ total: filtered.total, stage }));
  const facetsV2 = await readJson(await call("GET", "/api/facets/v2?stage=" + encodeURIComponent("小学") + "&grade=3&subject=" + encodeURIComponent("英语")));
  check("facets v2 grade/chapter cascade", facetsV2.total > 0 && facetsV2.grades && facetsV2.chapters && typeof facetsV2._knowledge_total === "number", JSON.stringify({ total: facetsV2.total, chapters: Object.keys(facetsV2.chapters || {}).slice(0, 2) }));
  const gradeQuestions = await readJson(await call("GET", "/api/questions?stage=" + encodeURIComponent("小学") + "&grade=3&subject=" + encodeURIComponent("英语") + "&count=5"));
  check("questions grade filter includes K12 pool", gradeQuestions.questions?.length > 0 && gradeQuestions.questions.every((q) => Number(q.grade) === 3), JSON.stringify({ len: gradeQuestions.questions?.length, grades: gradeQuestions.questions?.map((q) => q.grade) }));
  const questions = await readJson(await call("GET", "/api/questions?count=3"));
  check("questions random", Array.isArray(questions.questions) && questions.questions.length === 3 && questions.matched > 20, JSON.stringify({ len: questions.questions?.length, matched: questions.matched }));
  const samplePool = await readJson(await call("GET", "/api/questions?count=20"));
  sampleQuestion = (samplePool.questions || []).find((q) => q.options && q.options.length >= 2 && /^[A-Za-z]$/.test(String(q.answer || "").trim()))
    || (samplePool.questions || []).find((q) => q.answer)
    || questions.questions[0];
  const userOnly = await readJson(await call("GET", "/api/questions?source=user&count=5"));
  check("questions source=user empty initially", userOnly.questions.length === 0 && userOnly.total === 0, JSON.stringify(userOnly));
  const weak = await readJson(await call("GET", "/api/questions?count=5&mode=weak"));
  check("questions mode=weak", weak.mode === "weak" && Array.isArray(weak.questions) && weak.questions.length > 0, JSON.stringify({ mode: weak.mode, len: weak.questions?.length }));
  const keyword = await readJson(await call("GET", "/api/questions?keyword=" + encodeURIComponent("的") + "&count=5"));
  check("questions keyword search", Array.isArray(keyword.questions) && keyword.total >= 0);
  const blueprint = await readJson(await call("GET", "/api/paper/blueprint"));
  check("paper blueprint", Array.isArray(blueprint.blueprint) && blueprint.blueprint.length >= 1 && blueprint.pool_size > 20, JSON.stringify({ bp: blueprint.blueprint, pool: blueprint.pool_size }));
  const blueprintFiltered = await readJson(await call("GET", "/api/paper/blueprint?stage=" + encodeURIComponent(stage)));
  check("paper blueprint filtered", Array.isArray(blueprintFiltered.blueprint) && blueprintFiltered.pool_size > 0 && blueprintFiltered.stage === stage, JSON.stringify({ pool: blueprintFiltered.pool_size }));
  const chineseIdDetail = await call("GET", "/api/question/" + encodeURIComponent("kye_1998_英语_Sectio_2"));
  const chineseDetailData = await chineseIdDetail.json();
  check("question detail decodes percent-encoded id", chineseIdDetail.status === 200 && chineseDetailData.id === "kye_1998_英语_Sectio_2", JSON.stringify(chineseDetailData).slice(0, 160));
  const questionDetail = await call("GET", "/api/question/" + encodeURIComponent(sampleQuestion.id));
  const detailData = await questionDetail.json();
  check("question detail", questionDetail.status === 200 && detailData.id === sampleQuestion.id, JSON.stringify({ id: sampleQuestion.id, status: questionDetail.status, detailData }).slice(0, 300));
  const missingQuestion = await call("GET", "/api/question/no-such-id");
  check("question detail 404", missingQuestion.status === 404);
}

// answer -> mistake -> mistakes/update -> review submit -> stats
let mistakeQid = null, mistakeId = null;
{
  const q = sampleQuestion;
  const correctLetter = String(q.answer || "").trim().toUpperCase()[0] || "";
  let wrongAnswer = correctLetter && correctLetter.length === 1 ? "Z" : "错误答案___";
  if (q.options && q.options.length) {
    const letters = q.options.map((opt) => String(opt).trim().toUpperCase()[0]);
    wrongAnswer = letters.find((letter) => letter !== correctLetter) || "Z";
  }
  const wrong = await call("POST", "/api/answer", { body: { id: q.id, answer: wrongAnswer, reason: "概念不清" } });
  const wrongData = await readJson(wrong);
  check("answer wrong recorded", wrong.status === 200 && wrongData.ok === true && wrongData.correct === false && wrongData.stats, JSON.stringify({ ok: wrongData.ok, correct: wrongData.correct }));
  const right = await call("POST", "/api/answer", { body: { id: q.id, answer: q.answer } });
  const rightData = await readJson(right);
  check("answer right recorded", right.status === 200 && rightData.ok === true && rightData.correct === true, JSON.stringify({ ok: rightData.ok, correct: rightData.correct }));
  const mistakes = await readJson(await call("GET", "/api/mistakes"));
  const list = mistakes.mistakes || mistakes.items || mistakes;
  check("mistake added", Array.isArray(list) && list.length >= 1 && list.some((m) => m.qid === q.id), JSON.stringify(mistakes).slice(0, 200));
  const mistake = list.find((m) => m.qid === q.id);
  mistakeQid = q.id; mistakeId = mistake && mistake.id;
  const updated = await call("POST", "/api/mistakes/update", { body: { qid: q.id, status: "已消灭", note: "已复习掌握", reason: "已理解" } });
  const updatedData = await readJson(updated);
  check("mistakes/update v4", updated.status === 200 && updatedData.ok === true && updatedData.mistake.status === "已消灭" && updatedData.mistake.note === "已复习掌握", JSON.stringify(updatedData).slice(0, 250));
  const updatedMissing = await call("POST", "/api/mistakes/update", { body: { qid: "missing-id", status: "待复习" } });
  check("mistakes/update unknown 404", updatedMissing.status === 404);
  const batch = await call("POST", "/api/answer-batch", { body: { answers: [{ id: q.id, answer: q.answer }, { id: q.id, answer: wrongAnswer }] } });
  const batchData = await readJson(batch);
  check("answer-batch", batch.status === 200 && batchData.ok === true && batchData.recorded === 2 && batchData.stats, JSON.stringify({ ok: batchData.ok, recorded: batchData.recorded, correct: batchData.correct }));
  const batchBlank = await call("POST", "/api/answer-batch", { body: { answers: [{ id: q.id, answer: "" }, { id: q.id, answer: q.answer }] } });
  const batchBlankData = await readJson(batchBlank);
  check("answer-batch skips blanks & returns graded results", batchBlank.status === 200 && batchBlankData.ok === true && batchBlankData.recorded === 1 && batchBlankData.correct === 1 && Array.isArray(batchBlankData.results) && batchBlankData.results.length === 2 && batchBlankData.results[0].correct === null && batchBlankData.results[1].correct === true, JSON.stringify(batchBlankData).slice(0, 300));
  const examBatch = await call("POST", "/api/answer-batch", { body: {
    answers: [{ id: q.id, answer: q.answer }, { id: "__missing__", answer: "x" }],
    exam: { title: "契约模考", subject: "测试", elapsed_sec: 60, duration_min: 10, marked_count: 1 },
  } });
  const examBatchData = await readJson(examBatch);
  check("answer-batch exam log v4.4", examBatch.status === 200 && examBatchData.exam_log && examBatchData.exam_log.score === 100 && examBatchData.exam_log.total === 1 && examBatchData.exam_log.correct === 1 && Array.isArray(examBatchData.exam_log.by_knowledge), JSON.stringify(examBatchData.exam_log || {}).slice(0, 260));
  const examLogs = await readJson(await call("GET", "/api/exam/logs"));
  check("exam logs list v4.4", examLogs.total === 1 && examLogs.logs.length === 1 && examLogs.logs[0].title === "契约模考" && !("details" in examLogs.logs[0]), JSON.stringify(examLogs).slice(0, 260));
  const examDetail = await readJson(await call("GET", `/api/exam/logs?id=${encodeURIComponent(examBatchData.exam_log.id)}`));
  check("exam log detail v4.4", examDetail.log && examDetail.log.id === examBatchData.exam_log.id && Array.isArray(examDetail.log.details) && examDetail.log.details[0].question === String(q.question || "").slice(0, 240) && examDetail.log.details[0].answer === String(q.answer || "").slice(0, 80), JSON.stringify(examDetail).slice(0, 260));
  const examDetailMissing = await call("GET", "/api/exam/logs?id=exam_missing");
  check("exam log detail missing 404", examDetailMissing.status === 404);
  const gradeRule = await call("POST", "/api/ai/grade", { body: {
    answers: [
      { question: "1+1=?", student_answer: "2", correct_answer: "2", knowledge: "加法" },
      { question: "x+2=5", student_answer: "x=2", correct_answer: "x=3", knowledge: "方程" },
    ], engine: "rule", total_score: 100,
  } });
  const gradeRuleData = await readJson(gradeRule);
  check("ai/grade local rule v4.4", gradeRule.status === 200 && gradeRuleData.engine === "rule" && gradeRuleData.stats.score === 50 && gradeRuleData.results.map((r) => r.correct).join(",") === "true,false", JSON.stringify(gradeRuleData).slice(0, 300));
  const gradeAuto = await call("POST", "/api/ai/grade", { body: {
    answers: [{ question: "1+1=?", student_answer: "2", correct_answer: "2" }], engine: "auto", total_score: 10,
  } });
  const gradeAutoData = await readJson(gradeAuto);
  check("ai/grade auto fallback v4.4", gradeAuto.status === 200 && gradeAutoData.ok === true && gradeAutoData.engine === "rule" && Boolean(gradeAutoData.fallback_reason) && gradeAutoData.stats.score === 10, JSON.stringify(gradeAutoData).slice(0, 300));

  // review queue: wrong answers enqueue FSRS cards
  const review = await readJson(await call("GET", "/api/review"));
  const cards = review.due || [];
  check("review summary has due cards", review.total_cards >= 1 && review.total_due >= 1 && Array.isArray(review.due), JSON.stringify({ total_cards: review.total_cards, total_due: review.total_due }));
  const card = cards[0];
  if (card) {
    const reviewed = await call("POST", "/api/review/submit", { body: { id: card.id, rating: 3 } });
    const reviewedData = await readJson(reviewed);
    check("review/submit", reviewed.status === 200 && reviewedData.ok === true && reviewedData.algorithm === "FSRS-5" && reviewedData.card.reps >= 1, JSON.stringify({ ok: reviewedData.ok, reps: reviewedData.card?.reps }));
    const missingCard = await call("POST", "/api/review/submit", { body: { id: "no-card", rating: 3 } });
    check("review/submit unknown 404", missingCard.status === 404);
  } else {
    check("review submit skipped (no card returned)", true);
  }
}

// paper assemble + save + list + render
{
  const blueprint = [{ type: "选择题", count: 2, score: 3 }];
  const assembled = await call("POST", "/api/paper/assemble", { body: { title: "托管组卷测试", blueprint, seed: 7 } });
  const paperData = await readJson(assembled);
  const totalCount = (paperData.paper?.sections || []).reduce((sum, s) => sum + (s.questions || []).length, 0);
  check("paper assemble", assembled.status === 200 && paperData.ok === true && totalCount >= 1 && paperData.count === totalCount && paperData.score > 0, JSON.stringify({ count: paperData.count, score: paperData.score, missing: paperData.missing }));
  const saved = await call("POST", "/api/papers", { body: { paper: paperData.paper } });
  const savedData = await readJson(saved);
  check("paper save", saved.status === 200 && savedData.ok === true && savedData.id, JSON.stringify(savedData).slice(0, 180));
  const paperId = savedData.id;
  const list = await readJson(await call("GET", "/api/papers"));
  check("papers list", list.total >= 1 && list.papers.some((p) => p.id === paperId), JSON.stringify({ total: list.total }));
  const render = await call("GET", "/api/paper/" + encodeURIComponent(paperId) + "?render=1");
  const renderText = await render.text();
  check("paper render html", render.status === 200 && String(render.headers.get("content-type")).includes("text/html") && renderText.includes("<html"), renderText.slice(0, 80));
  const detail = await readJson(await call("GET", "/api/paper/" + encodeURIComponent(paperId)));
  check("paper detail", detail.id === paperId && Array.isArray(detail.sections));
}

// knowledge, notes, checkin, profile, plan, materials
{
  const knowledgePost = await call("POST", "/api/knowledge", { body: { subject: "言语理解", prob: 0.9, notes: "掌握良好" } });
  const knowledgeData = await readJson(knowledgePost);
  check("knowledge update", knowledgePost.status === 200 && knowledgeData.knowledge["言语理解"].prob === 0.9 && knowledgeData.knowledge["言语理解"].mastered === true, JSON.stringify(knowledgeData));
  const knowledgeGet = await readJson(await call("GET", "/api/knowledge"));
  check("knowledge get", knowledgeGet.total >= 1 && knowledgeGet.knowledge["言语理解"]?.prob === 0.9, JSON.stringify(knowledgeGet));
  const notePost = await call("POST", "/api/notes", { body: { text: "记住这个公式", subject: "数量关系" } });
  const noteData = await readJson(notePost);
  check("note add", notePost.status === 200 && noteData.note?.text === "记住这个公式", JSON.stringify(noteData));
  const notes = await readJson(await call("GET", "/api/notes"));
  check("notes list", notes.notes.length === 1);
  const noteDel = await call("POST", "/api/notes/delete", { body: { id: noteData.note.id } });
  const notesAfter = await readJson(await call("GET", "/api/notes"));
  check("note delete", noteDel.status === 200 && notesAfter.notes.length === 0);
  const checkin = await call("POST", "/api/checkin", { body: { minutes: 45, note: "完成一套题" } });
  const checkinData = await readJson(checkin);
  check("checkin", checkin.status === 200 && checkinData.ok === true && checkinData.days.length === 1 && checkinData.days[0].minutes === 45, JSON.stringify(checkinData));
  const profile = await call("POST", "/api/profile", { body: { stage: "kaogong", goal: "上岸", daily_minutes: 120 } });
  const profileData = await readJson(profile);
  check("profile update", profile.status === 200 && profileData.ok === true && profileData.profile.goal === "上岸" && typeof profileData.greeting === "string", JSON.stringify(profileData).slice(0, 200));
  const profileGet = await readJson(await call("GET", "/api/profile"));
  check("profile get", profileGet.profile.goal === "上岸" && Array.isArray(profileGet.stages), JSON.stringify({ goal: profileGet.profile?.goal }));
  const plan = await call("POST", "/api/plan", { body: { exam_date: "2027-06-01", daily_hours: 3, subject: "行测", focus: "言语" } });
  const planData = await readJson(plan);
  check("plan generate", plan.status === 200 && planData.ok === true && Array.isArray(planData.plan.weekly) && planData.plan.weekly.length > 0, JSON.stringify(planData).slice(0, 200));
  const material = await call("POST", "/api/materials", { body: { name: "测试资料", text: "这是一段用于测试材料拆分的文本内容，重复若干次以便达到最小长度要求。".repeat(3) } });
  const materialData = await readJson(material);
  check("material create", material.status === 200 && materialData.ok === true && materialData.id && materialData.passages >= 1, JSON.stringify(materialData));
  const materialGet = await readJson(await call("GET", "/api/material/" + encodeURIComponent(materialData.id)));
  check("material detail", materialGet && (materialGet.name === "测试资料" || materialGet.material?.name === "测试资料"), JSON.stringify(materialGet).slice(0, 160));
}

// AI providers/config (no network model calls needed for list)
{
  const providers = await readJson(await call("GET", "/api/ai/providers"));
  check("ai providers", Array.isArray(providers.providers) && providers.providers.some((p) => p.id === "kilo"), JSON.stringify(providers).slice(0, 200));
  const configGet = await readJson(await call("GET", "/api/ai/config"));
  check("ai config", configGet && typeof configGet === "object" && (configGet.preferred !== undefined || configGet.providers), JSON.stringify(configGet).slice(0, 200));
}

// backup export -> import round-trip + reset
{
  const exported = await call("GET", "/api/export");
  const archive = await readJson(exported);
  check("export archive", exported.status === 200 && archive.format_version === 2 && archive.dataset_count === 19 && archive.dataset_names.length === 19 && /^[a-f0-9]{64}$/.test(archive.sha256) && archive.datasets.mistakes.length >= 1, JSON.stringify({ count: archive.dataset_count, sha: archive.sha256?.slice(0, 8), mistakes: archive.datasets?.mistakes?.length }));
  // verify checksum matches canonical JSON
  const expectedSha = await sha256Hex(canonicalJson(archive.datasets));
  check("export checksum valid", expectedSha === archive.sha256, expectedSha);
  // round-trip import
  const importRes = await call("POST", "?action=import", { body: archive });
  check("import archive", importRes.status === 200, `status=${importRes.status}`);
  const statsAfter = await readJson(await call("GET", "/api/status"));
  check("data persisted after import", statsAfter.total_knowledge >= 1 && statsAfter.total_mistakes >= 1, JSON.stringify({ knowledge: statsAfter.total_knowledge, mistakes: statsAfter.total_mistakes }));
  // tampered archive rejected
  const tampered = JSON.parse(JSON.stringify(archive));
  tampered.datasets.mistakes = [];
  const badImport = await call("POST", "?action=import", { body: tampered });
  const badImportData = await readJson(badImport);
  check("tampered archive rejected", badImport.status === 400 && badImportData.error, JSON.stringify(badImportData));
  // sensitive fields rejected
  const sensitive = JSON.parse(JSON.stringify(archive));
  sensitive.datasets.notes = [{ text: "x", api_key: "sk-leak" }];
  sensitive.sha256 = await sha256Hex(canonicalJson(sensitive.datasets));
  sensitive.dataset_counts = Object.fromEntries(Object.entries(sensitive.datasets).map(([k, v]) => [k, Array.isArray(v) || (v && typeof v === "object") ? Object.keys(v).length : v === null ? 0 : 1]));
  const sensitiveRes = await call("POST", "?action=import", { body: sensitive });
  const sensitiveData = await readJson(sensitiveRes);
  check("sensitive fields rejected", sensitiveRes.status === 400 && sensitiveData.error === "sensitive_fields_in_backup", JSON.stringify(sensitiveData));
  // reset requires confirm
  const resetBad = await call("POST", "/api/reset", { body: {} });
  check("reset requires confirm", resetBad.status === 400);
  const resetOk = await call("POST", "/api/reset", { body: { confirm: "YES" } });
  const resetData = await readJson(resetOk);
  check("reset clears data", resetOk.status === 200 && resetData.ok === true && accountDataDeleted && datasetStore.size === 0, JSON.stringify(resetData));
}

// sources / hub / open resources / offline bank
{
  const hub = await readJson(await call("GET", "/api/sources/hub"));
  check("sources hub", hub && Array.isArray(hub.official) && hub.official.length > 0 && Array.isArray(hub.recommended) && hub.provenance, JSON.stringify(hub).slice(0, 160));
  const fsrs = await readJson(await call("GET", "/api/fsrs/status"));
  check("fsrs status", typeof fsrs.total === "number" && typeof fsrs.due === "number" && String(fsrs.algorithm).includes("FSRS"), JSON.stringify(fsrs));
  const report = await readJson(await call("GET", "/api/report"));
  check("learning report", report && typeof report === "object" && (Array.isArray(report.sections) || Object.keys(report).length >= 2), JSON.stringify(report).slice(0, 160));
  const k12meta = await readJson(await call("GET", "/api/k12/meta"));
  check("k12 meta", k12meta && Array.isArray(k12meta.subjects) && k12meta.subjects.length >= 1, JSON.stringify(k12meta).slice(0, 160));
  const k12topics = await readJson(await call("GET", "/api/k12/topics?limit=5"));
  check("k12 topics", Array.isArray(k12topics.topics) && k12topics.topics.length >= 1 && k12topics.total >= k12topics.topics.length, JSON.stringify(k12topics).slice(0, 160));
  const k12all = await call("GET", "/api/offline-bank");
  const k12allText = await k12all.text();
  check("offline bank full html download", k12all.status === 200 && String(k12all.headers.get("content-type")).includes("text/html") && k12allText.includes("<html") && String(k12all.headers.get("content-disposition") || "").includes("attachment"), k12allText.slice(0, 80));
  const openResources = await call("GET", "/api/open-resources");
  check("open resources 200", openResources.status === 200);
  const offlineSubjects = await readJson(await call("GET", "/api/offline-bank?only=mine&subjects=1"));
  check("offline bank mine has no subjects initially", Array.isArray(offlineSubjects.subjects) && offlineSubjects.subjects.length === 0, JSON.stringify(offlineSubjects));
  const importQuestions = await call("POST", "/api/questions/import", { body: { source: "custom", questions: [{ type: "选择题", question: "自定义题 1+2=?", options: ["A. 2", "B. 3"], answer: "B", explanation: "简单加法", knowledge: "算术" }] } });
  const importData = await readJson(importQuestions);
  check("questions/import custom", importQuestions.status === 200 && importData.added >= 1, JSON.stringify(importData));
  const userOnly = await readJson(await call("GET", "/api/questions?source=user&count=10"));
  check("questions source=user after import", userOnly.questions.length >= 1 && userOnly.questions[0].question.includes("1+2"), JSON.stringify(userOnly).slice(0, 200));
  const mineSubjects = await readJson(await call("GET", "/api/offline-bank?only=mine&subjects=1"));
  check("offline bank mine subjects after import", mineSubjects.subjects.length >= 1, JSON.stringify(mineSubjects));
  const mineHtml = await call("GET", "/api/offline-bank?only=mine");
  const mineHtmlText = await mineHtml.text();
  check("offline bank mine html", mineHtml.status === 200 && mineHtmlText.includes("自定义题"), mineHtmlText.slice(0, 80));
}

console.log(`\nAll ${passed} kk-Ai ExamBoost hosted Edge contract checks passed.`);