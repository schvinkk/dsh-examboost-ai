import { normalizeQuestion } from "./domain.mjs";

export const EXAMBOOST_AI_SYSTEM_PROMPT =
  "你是 ExamBoost 综合备考导师，服务考公考编、考研、四六级、K12、职业资格等各学段学习者。" +
  "规则：1) 中文回答，简洁分点，先给结论再讲思路；2) 不编造真题、政策原文、分数线和官方数据，不确定就直说不确定；" +
  "3) 出题类请求必须给唯一正确答案和可核验的推导；4) 讲解题时先点出考查知识点，再给解题步骤，最后给易错提醒；5) 不承诺上岸或提分幅度。";

export function groundedSystemPrompt() {
  return [
    "你是 ExamBoost 备考教练。铁律：知识不能跑得比学员提供的资料快。",
    "1) 每个知识点、每道题的解析，都必须标注来源标签：",
    "🟢【来自资料·段落定位】——内容能在给定资料里逐字找到，必须写出是哪一段；",
    "🟡【AI补充】——资料里没有但属于公认背景，明确标注，可能与老师讲法不同；",
    "⚠️【AI生成】——资料里完全没有、AI 自己推的，明确标注并提醒学员核对。",
    "2) 出题优先用资料里确凿出现的内容。资料外的题必须标 ⚠️，且一页里 ⚠️ 题不超过 20%。",
    "3) 资料里没有答案的问题，不要编造标准答案，直接说『你的资料里没有这部分，建议补充资料』。",
    "4) 解析里凡引用资料原话，用引号原样摘录，不得改写后当成原文。",
    "宁可少出，不可编造。用户把你的输出当复习依据，编造会害人。",
  ].join("\n");
}

export function buildGroundedGeneratePrompt(material, count, subject, qtype, grade = "", difficulty = "") {
  const passages = Array.isArray(material?.passages) ? material.passages : [];
  const corpus = passages.map((item, index) => `[${index + 1}] ${String(item?.text || "")}`).join("\n").slice(0, 12000);
  const kind = String(qtype || "单选题").trim();
  const gradeText = String(grade || "").trim();
  const diffText = String(difficulty || "").trim();
  const scope = gradeText ? `面向${gradeText}学生` : "面向该学习阶段学生";
  const diff = diffText ? `整体难度：${diffText}（基础=概念识记与直接应用，提高=两步推理与变式，冲刺=综合探究与易错陷阱）。` : "整体难度：由易到难、梯度合理。";
  let format = 'question, options(4个字符串，A./B./C./D. 开头), answer(A/B/C/D),';
  let typeRule = "全部出单选题，每题 4 个选项且只有 1 个正确答案。";
  if (kind === "判断题") {
    format = 'question, options(固定为["A. 正确","B. 错误"]), answer(A或B),';
    typeRule = "全部出判断题：题干是完整陈述句，答案只能是 A（正确）或 B（错误）。";
  } else if (kind === "混合题型") {
    format = 'question, options(单选题4个选项/判断题固定2个选项，均以 A. / B. 开头), answer(单个字母 A/B/C/D),';
    typeRule = "混合出单选题和判断题（约 7:3），每道题通过 type 字段标为「单选题」或「判断题」。";
  }
  return groundedSystemPrompt() + "\n\n" +
    `任务：根据资料生成 ${count} 道「${subject}」${kind}，${scope}。${diff}\n` +
    `${typeRule}\n` +
    "严格输出 JSON 数组，每个元素字段：\n" +
    `  ${format}\n` +
    "  type(题型：单选题/判断题), explanation(解析，开头带来源标签), provenance(material/ai/generated), source_para(资料段落编号，如 [3]；provenance=material 时必填), knowledge(知识点)。\n" +
    "provenance=material 时，题干和答案必须能在 source_para 指明的段落里找到依据。\n\n" +
    "资料（每段前有编号）：\n" + corpus;
}

export function aiSectionPrompt(section, subject, stage, knowledge = "", difficulty = "") {
  const kind = String(section?.type || "选择题");
  const count = Math.max(1, Math.min(40, Number(section?.count || 5)));
  const knowledgeText = knowledge ? `重点考查知识点：${knowledge}。` : "";
  const difficultyText = difficulty ? `难度：${difficulty}。` : "";
  let format;
  if (kind === "选择题") {
    format = '{"question":"题干","options":["A. ...","B. ...","C. ...","D. ..."],"answer":"A","explanation":"解析"}';
  } else if (kind === "填空题") {
    format = '{"question":"题干（空用____）","answer":"答案","explanation":"解析"}';
  } else if (kind === "判断题") {
    format = '{"question":"陈述句","answer":"√ 或 ×","explanation":"解析"}';
  } else {
    format = '{"question":"题干（可分小问）","answer":"完整解答过程与最终答案","explanation":"要点"}';
  }
  return `你是资深${stage}${subject}命题教师。请命制 ${count} 道${kind}，用于正规考试。${knowledgeText}${difficultyText}\n` +
    "要求：题干严谨无歧义、数值合理、难度梯度排列；解析写清关键步骤；不得重复。" +
    `严格输出 JSON 数组（不要 markdown 代码块），每题格式：${format}`;
}

export function parseJsonArray(raw) {
  let text = String(raw || "").trim();
  if (!text) return [];
  const blocks = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)];
  if (blocks.length) text = blocks[0][1].trim();
  try {
    const data = JSON.parse(text);
    return Array.isArray(data) ? data : [data];
  } catch { /* try to recover complete objects */ }
  const match = text.match(/\[[\s\S]*\]/);
  if (match) {
    try {
      const data = JSON.parse(match[0]);
      if (Array.isArray(data)) return data;
    } catch { /* salvage complete objects below */ }
  }
  const salvaged = [];
  let depth = 0, start = -1, inString = false, escapeNext = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (inString) {
      if (escapeNext) escapeNext = false;
      else if (char === "\\") escapeNext = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{") {
      if (depth === 0) start = i;
      depth++;
    } else if (char === "}") {
      depth--;
      if (depth === 0 && start >= 0) {
        try {
          const value = JSON.parse(text.slice(start, i + 1));
          if (value && typeof value === "object" && !Array.isArray(value)) salvaged.push(value);
        } catch { /* skip malformed fragment */ }
        start = -1;
      }
    }
  }
  return salvaged;
}

export function parseJsonObject(raw) {
  let text = String(raw || "").trim().replace(/^```(?:json)?\s*|\s*```$/gs, "");
  const match = text.match(/\{[\s\S]*\}/);
  try {
    const value = JSON.parse(match ? match[0] : text);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch { return null; }
}

export function parseAiQuestions(raw, fallbackTag = "ai") {
  const result = [];
  for (const [index, item] of parseJsonArray(raw).entries()) {
    const question = normalizeQuestion(item, fallbackTag + "_" + index);
    if (!question || !question.question || !question.answer) continue;
    question.ai = true;
    question.source = "AI 生成 ⚠️（建议教师审核）";
    result.push(question);
  }
  return result;
}

function htmlEscape(value) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

export function buildQuizHtml(title, subject, questions) {
  const clean = (Array.isArray(questions) ? questions : []).map((question, index) => ({
    id: String(question.id || ("q_" + index)),
    question: String(question.question || ""),
    options: Array.isArray(question.options) ? question.options.map(String) : [],
    answer: String(question.answer || ""),
    explanation: String(question.explanation || ""),
    knowledge: String(question.knowledge || ""),
    provenance: String(question.provenance || ""),
    source_para: String(question.source_para || ""),
  }));
  const safeData = JSON.stringify({ title: String(title || "ExamBoost 练习"), subject: String(subject || ""), questions: clean })
    .replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${htmlEscape(title)}</title><style>
*{box-sizing:border-box}body{margin:0;background:#f1f5f9;color:#0f172a;font:15px/1.65 system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif}
header{position:sticky;top:0;background:#4338ca;color:white;padding:14px 18px;z-index:5}header h1{font-size:18px;margin:0}header small{opacity:.85}
main{max-width:820px;margin:auto;padding:16px}.card{background:white;border:1px solid #e2e8f0;border-radius:14px;padding:18px;margin:0 0 14px}
.meta{color:#64748b;font-size:12px}.q{white-space:pre-wrap;font-size:16px;margin:14px 0}
button{display:block;width:100%;text-align:left;border:1px solid #cbd5e1;border-radius:10px;background:white;color:#0f172a;padding:12px;margin:8px 0;font:inherit}
button:disabled{opacity:1}button.correct{background:#ecfdf5;border-color:#059669}button.wrong{background:#fef2f2;border-color:#dc2626}
.answer{display:none;background:#f8fafc;border-radius:10px;padding:12px;margin-top:10px;white-space:pre-wrap}
.answer.show{display:block}.nav{display:flex;gap:8px}.nav button{background:#4338ca;color:white;border:0;text-align:center}.nav button:disabled{opacity:.4}
.progress{height:5px;background:#e2e8f0;border-radius:99px;overflow:hidden}.progress i{display:block;background:#4f46e5;height:100%;width:0}
</style></head><body><header><h1 id="title"></h1><small id="subtitle"></small></header><main>
<div class="card"><div class="progress"><i id="bar"></i></div><p class="meta" id="counter"></p><div class="q" id="question"></div><div id="options"></div><div class="answer" id="answer"></div>
<div class="nav"><button id="prev">上一题</button><button id="next">下一题</button></div></div><div class="card" id="summary"></div></main>
<script>
const D=${safeData},$=id=>document.getElementById(id);let index=0,answers={};
$("title").textContent=D.title;$("subtitle").textContent=D.subject+" · "+D.questions.length+" 题";
function render(){
 const q=D.questions[index];if(!q)return;
 $("counter").textContent=(index+1)+" / "+D.questions.length;
 $("bar").style.width=(D.questions.length?(Object.keys(answers).length/D.questions.length*100):0)+"%";
 $("question").textContent=q.question;
 $("options").innerHTML="";const selected=answers[index];
 if(q.options.length){q.options.forEach((opt,i)=>{const b=document.createElement("button"),letter=(String(opt).match(/^\s*([A-F])\s*[.、)）]/)||[])[1]||String.fromCharCode(65+i);b.textContent=opt;if(selected){b.disabled=true;if(letter===q.answer)b.classList.add("correct");else if(letter===selected)b.classList.add("wrong");}b.onclick=()=>{answers[index]=letter;render();};$("options").appendChild(b);});}
 else {const b=document.createElement("button");b.textContent=selected?"已查看答案":"显示参考答案";b.onclick=()=>{answers[index]="__shown__";render();};$("options").appendChild(b);}
 $("answer").classList.toggle("show",Boolean(selected));
 $("answer").textContent=selected?"参考答案："+q.answer+(q.explanation?"\n\n解析："+q.explanation:"")+(q.knowledge?"\n知识点："+q.knowledge:""):"";
 $("prev").disabled=index===0;$("next").textContent=index===D.questions.length-1?"完成":"下一题";
 $("summary").textContent="已完成 "+Object.keys(answers).length+" / "+D.questions.length+" 题。练习题由 AI 生成，正式使用前请核对答案与依据。";
}
$("prev").onclick=()=>{index=Math.max(0,index-1);render();};
$("next").onclick=()=>{if(index<D.questions.length-1){index++;render();}else{$("summary").scrollIntoView({behavior:"smooth"});}};
render();
</script></body></html>`;
}

function materialBigrams(value) {
  const text = String(value || "").replace(/[\\s，。、；：（）()\\[\\]《》“”"'‘’“”]/g, "");
  const result = new Set();
  for (let i = 0; i + 1 < text.length; i++) result.add(text.slice(i, i + 2));
  return result;
}

export function matchMaterialParagraph(material, text) {
  const target = materialBigrams(text);
  if (!target.size) return "";
  let bestIndex = 0, bestScore = 0;
  for (const [index, passage] of (material?.passages || []).entries()) {
    const grams = materialBigrams(passage?.text || "");
    if (!grams.size) continue;
    let overlap = 0;
    for (const gram of target) if (grams.has(gram)) overlap++;
    const score = overlap / grams.size;
    if (score > bestScore) { bestIndex = index + 1; bestScore = score; }
  }
  return bestScore > 0.08 ? `[${bestIndex}]` : "";
}
