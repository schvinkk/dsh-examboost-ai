"""试卷工坊引擎：组卷 + 专业排版 + 打印导出。

组卷三种来源（可混合）：
  - bank  : 从题库（K12 图谱题库 / 内置 / 用户）按蓝图抽题
  - ai    : 调用免费模型按蓝图生成（带溯源标记 ⚠️）
  - mixed : 题库优先，不足的题型由 AI 补齐

排版输出：A4 可打印 HTML（浏览器直接 Ctrl+P 存 PDF）：
  密封线、考生信息栏、大题分节、选择双栏、解答留白、答题卡、参考答案另起页。

纯标准库；试卷数据经 data.Store 落盘（epaper.json）。
"""
import json
import random
import re
import time
import uuid
from html import escape

# ------------------------------------------------------------------
# 默认蓝图（按学段+学科给出卷面结构；均可被请求参数覆盖）
# ------------------------------------------------------------------
DEFAULT_BLUEPRINTS = {
    "小学": [
        {"section": "一、选择题", "type": "选择题", "count": 8, "score": 3},
        {"section": "二、填空题", "type": "填空题", "count": 6, "score": 3},
        {"section": "三、判断题", "type": "判断题", "count": 5, "score": 2},
        {"section": "四、解答题", "type": "解答题", "count": 4, "score": 8},
    ],
    "初中": [
        {"section": "一、选择题", "type": "选择题", "count": 10, "score": 3},
        {"section": "二、填空题", "type": "填空题", "count": 6, "score": 3},
        {"section": "三、解答题", "type": "解答题", "count": 7, "score": 10},
    ],
    "高中": [
        {"section": "一、单项选择题", "type": "选择题", "count": 8, "score": 5},
        {"section": "二、填空题", "type": "填空题", "count": 4, "score": 5},
        {"section": "三、解答题", "type": "解答题", "count": 5, "score": 12},
    ],
    "通用": [
        {"section": "一、选择题", "type": "选择题", "count": 10, "score": 3},
        {"section": "二、填空题", "type": "填空题", "count": 5, "score": 4},
        {"section": "三、解答题", "type": "解答题", "count": 4, "score": 10},
    ],
}

PAPER_CSS = r"""
:root{--ink:#1a1a1a;--line:#444}
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:"Times New Roman","SimSun","Songti SC",serif;color:var(--ink);
  font-size:12.5pt;line-height:1.75;background:#e8e8e8}
.sheet{width:210mm;min-height:297mm;margin:8mm auto;background:#fff;
  padding:14mm 14mm 14mm 30mm;position:relative;box-shadow:0 2px 12px rgba(0,0,0,.18)}
@media print{
  body{background:#fff}
  .sheet{margin:0;box-shadow:none;width:auto;min-height:auto;padding:0 0 0 16mm}
  .no-print{display:none!important}
  .pb{page-break-before:always}
}
/* 密封线 */
.seal{position:absolute;left:9mm;top:0;bottom:0;width:0;border-left:1px dashed var(--line)}
.seal .t{position:absolute;top:120mm;left:-9.5mm;transform:rotate(-90deg);transform-origin:center;
  font-size:9pt;letter-spacing:4px;white-space:nowrap;color:#666}
/* 页眉 */
.ph{text-align:center;margin-bottom:6mm}
.ph .exam{font-size:17pt;font-weight:700;letter-spacing:1px}
.ph .meta{font-size:11pt;margin-top:2mm;color:#333}
.ph .rule{border-top:1.5px solid var(--ink);margin-top:3mm}
/* 考生信息 */
.idrow{display:flex;gap:6mm;font-size:11pt;margin:4mm 0 2mm;align-items:baseline;flex-wrap:wrap}
.idrow .slot{flex:1 1 30mm;min-width:26mm;border-bottom:1px solid var(--ink);text-align:center;
  font-size:10pt;color:#888}
.scorebox{border:1px solid var(--ink);text-align:center;font-size:10pt;margin:2mm 0 5mm;width:52mm;margin-left:auto}
.scorebox .row{display:flex;border-bottom:1px solid var(--ink)}
.scorebox .row:last-child{border-bottom:none}
.scorebox .cell{flex:1;padding:1mm 2mm;border-right:1px solid var(--ink)}
.scorebox .cell:last-child{border-right:none}
/* 大题 */
.sec{font-weight:700;margin:5mm 0 2.5mm;font-size:13pt}
.q{margin-bottom:4.5mm;text-align:justify}
.q .stem{display:flex;gap:1.5mm}
.q .no{flex:0 0 auto}
.opts{display:flex;flex-wrap:wrap;gap:0 8mm;margin:1.5mm 0 0 7mm}
.opts .o{flex:0 0 44%;min-width:60mm}
.opts.single .o{flex:0 0 100%}
.blank{display:inline-block;min-width:22mm;border-bottom:1px solid var(--ink)}
.answer-space{height:34mm;border:1px dashed #bbb;margin:2mm 0 2mm 7mm}
.answer-space.tall{height:52mm}
.qsrc{font-size:8.5pt;color:#999;margin-left:7mm}
/* 答题卡 */
.omr{width:100%;border-collapse:collapse;font-size:10pt;margin-top:2mm}
.omr td,.omr th{border:1px solid #888;padding:1.5mm 2mm;text-align:center}
.omr th{background:#f2f2f2}
.card-btn{display:inline-block;padding:2mm 5mm;border:1px solid var(--ink);border-radius:2mm;
  text-decoration:none;color:var(--ink);font-size:10.5pt;margin-right:3mm}
.ans .q{margin-bottom:3mm}
.ans .a{margin-left:7mm}
.tag-ai{color:#b45309;font-size:9pt}
"""


def make_paper_id():
    return f"pp_{int(time.time() * 1000)}_{uuid.uuid4().hex[:6]}"


def normalize_blueprint(blueprint, stage="通用"):
    """把请求里的 sections 归一为内部结构。"""
    out = []
    base = DEFAULT_BLUEPRINTS.get(stage, DEFAULT_BLUEPRINTS["通用"])
    src = blueprint if isinstance(blueprint, list) and blueprint else base
    for i, s in enumerate(src):
        out.append({
            "section": str(s.get("section") or f"{'一二三四五六'[i] if i < 6 else i + 1}、{s.get('type', '题目')}"),
            "type": str(s.get("type") or "选择题"),
            "count": max(1, min(40, int(s.get("count") or 5))),
            "score": max(1, min(60, int(s.get("score") or 3))),
        })
    return out


def assemble_from_bank(blueprint, pool, seed=None):
    """从统一格式题库池抽题组卷。返回 (sections, missing)。"""
    rng = random.Random(seed)
    by_type = {}
    for q in pool:
        by_type.setdefault(q.get("type", "选择题"), []).append(q)
    sections, missing = [], []
    for sec in blueprint:
        cands = list(by_type.get(sec["type"], []))
        if sec["type"] == "选择题":
            cands = [q for q in cands if len(q.get("options") or []) >= 2] + \
                    [q for q in cands if len(q.get("options") or []) < 2]
        rng.shuffle(cands)
        picked, used = [], set()
        for q in cands:
            key = re.sub(r"\s+", "", q.get("question", ""))[:24]
            if key in used:
                continue
            used.add(key)
            picked.append(q)
            if len(picked) >= sec["count"]:
                break
        for q in picked:
            q["score"] = sec["score"]
        sections.append({"section": sec["section"], "type": sec["type"],
                         "score": sec["score"], "questions": picked})
        if len(picked) < sec["count"]:
            missing.append({"section": sec["section"], "type": sec["type"],
                            "need": sec["count"] - len(picked), "score": sec["score"]})
    return sections, missing


def ai_section_prompt(sec, subject, stage, knowledge="", difficulty=""):
    """为一个大题节生成 AI 出题 prompt（JSON 输出）。"""
    kd = f"重点考查知识点：{knowledge}。" if knowledge else ""
    df = f"难度：{difficulty}。" if difficulty else ""
    need = sec["count"]
    if sec["type"] == "选择题":
        fmt = '{"question":"题干","options":["A. ...","B. ...","C. ...","D. ..."],"answer":"A","explanation":"解析"}'
    elif sec["type"] == "填空题":
        fmt = '{"question":"题干（空用____）","answer":"答案","explanation":"解析"}'
    elif sec["type"] == "判断题":
        fmt = '{"question":"陈述句","answer":"√ 或 ×","explanation":"解析"}'
    else:
        fmt = '{"question":"题干（可分小问）","answer":"完整解答过程与最终答案","explanation":"要点"}'
    return (
        f"你是资深{stage}{subject}命题教师。请命制 {need} 道{sec['type']}，用于正规考试。{kd}{df}\n"
        f"要求：题干严谨无歧义、数值合理、难度梯度排列；解析写清关键步骤；不得重复。"
        f"严格输出 JSON 数组（不要 markdown 代码块），每题格式：{fmt}"
    )


def parse_ai_questions(text):
    """宽松解析 AI 返回的题目 JSON。"""
    t = text.strip()
    t = re.sub(r"^```(?:json)?\s*|\s*```$", "", t, flags=re.S)
    try:
        arr = json.loads(t)
    except json.JSONDecodeError:
        m = re.search(r"\[.*\]", t, flags=re.S)
        if not m:
            return []
        try:
            arr = json.loads(m.group(0))
        except json.JSONDecodeError:
            return []
    out = []
    for i, q in enumerate(arr if isinstance(arr, list) else []):
        if not isinstance(q, dict) or not str(q.get("question", "")).strip():
            continue
        opts = [str(o) for o in (q.get("options") or []) if str(o).strip()]
        out.append({
            "id": f"ai_{int(time.time() * 1000)}_{i}",
            "question": str(q.get("question", "")).strip(),
            "options": opts, "answer": str(q.get("answer", "")).strip(),
            "explanation": str(q.get("explanation", "")).strip(),
            "type": "选择题" if opts else "解答题",
            "difficulty": 2, "source": "AI 生成 ⚠️（建议教师审核）",
            "ai": True,
        })
    return out


# ------------------------------------------------------------------
# 渲染
# ------------------------------------------------------------------
def _esc(s):
    return escape(str(s or ""))


def render_paper_html(paper):
    """试卷 dict → A4 可打印 HTML。"""
    head = paper.get("meta", {})
    title = _esc(head.get("title") or f"{head.get('subject', '综合')}试卷")
    subject = _esc(head.get("subject", ""))
    stage = _esc(head.get("stage", ""))
    duration = head.get("duration") or 90
    seal = head.get("seal_line", True)
    show_answers = bool(head.get("include_answers", True))
    show_card = bool(head.get("answer_card", True))
    school = _esc(head.get("school", ""))
    exam_note = _esc(head.get("exam_note", ""))

    total_score = sum(q.get("score", 0) for s in paper.get("sections", [])
                      for q in s.get("questions", []))

    parts = [f"""<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{title}</title>
<style>{PAPER_CSS}</style></head><body>
<div class="no-print" style="max-width:210mm;margin:6mm auto;">
  <a class="card-btn" href="javascript:window.print()">🖨️ 打印 / 导出 PDF</a>
  <span style="font-size:10.5pt;color:#666">在打印对话框中选「另存为 PDF」，纸张 A4，边距设为「无」或「默认」。</span>
</div>
<div class="sheet">"""]
    if seal:
        parts.append('<div class="seal"><div class="t">密────────封────────线────────内────────不────────要────────答────────题</div></div>')

    parts.append(f"""<div class="ph">
  <div class="exam">{title}</div>
  <div class="meta">{'（' + school + '） ' if school else ''}{stage} {subject}
   ｜考试时间：{escape(str(duration))} 分钟｜满分：{total_score} 分{('｜' + exam_note) if exam_note else ''}</div>
  <div class="rule"></div></div>""")
    parts.append("""<div class="idrow">
  <span>姓名</span><span class="slot"></span><span>班级</span><span class="slot"></span>
  <span>学号</span><span class="slot"></span></div>
<div class="scorebox"><div class="row"><div class="cell">得 分</div><div class="cell">评卷人</div></div>
<div class="row"><div class="cell" style="height:8mm"></div><div class="cell"></div></div></div>""")

    num = 0
    for sec in paper.get("sections", []):
        if not sec.get("questions"):
            continue
        parts.append(f'<div class="sec">{_esc(sec["section"])}（共 {len(sec["questions"])} 题，'
                     f'每题 {sec["score"]} 分）</div>')
        choice_cols = "single" if any(len(str(o)) > 26 for q in sec["questions"]
                                      for o in (q.get("options") or [])) else ""
        for q in sec["questions"]:
            num += 1
            stem = _esc(q.get("question", "")).replace("____", '<span class="blank"></span>')
            src = ""
            if head.get("show_source") and q.get("source"):
                src = f'<div class="qsrc">来源：{_esc(q["source"])}</div>'
            body = [f'<div class="q"><div class="stem"><span class="no">{num}.</span>'
                    f'<span>{stem}</span></div>']
            if q.get("options"):
                body.append(f'<div class="opts {choice_cols}">' +
                            "".join(f'<span class="o">{_esc(o)}</span>' for o in q["options"]) +
                            "</div>")
            if sec["type"] in ("解答题", "简答题", "作文"):
                body.append('<div class="answer-space tall"></div>')
            body.append(src + "</div>")
            parts.append("".join(body))

    if show_card:
        card_rows = []
        n = 0
        for sec in paper.get("sections", []):
            if sec["type"] != "选择题":
                continue
            for q in sec["questions"]:
                n += 1
                opts = "".join(f'<span style="margin:0 2mm">[{_esc(str(o)[0])}]</span>'
                               for o in (q.get("options") or [])[:6])
                card_rows.append(f"<tr><td>{n}</td><td>{opts}</td></tr>")
        if card_rows:
            parts.append('<div class="pb sec">答题卡（选择题）</div>'
                         '<table class="omr"><tr><th style="width:12mm">题号</th>'
                         '<th>请用 2B 铅笔填涂</th></tr>' + "".join(card_rows) + "</table>")

    if show_answers:
        parts.append('<div class="pb sec">参考答案与解析</div><div class="ans">')
        n = 0
        for sec in paper.get("sections", []):
            for q in sec.get("questions", []):
                n += 1
                ai_tag = ' <span class="tag-ai">⚠️AI 生成，请审核</span>' if q.get("ai") else ""
                parts.append(
                    f'<div class="q"><b>{n}.</b> <span class="a">{_esc(q.get("answer", ""))}'
                    f'{ai_tag}</span>'
                    + (f'<div class="a" style="color:#555">{_esc(q.get("explanation", ""))}</div>'
                       if q.get("explanation") else "") + "</div>")
        parts.append("</div>")

    parts.append("</div></body></html>")
    return "".join(parts)


def paper_brief(paper):
    m = paper.get("meta", {})
    return {
        "id": paper.get("id", ""), "title": m.get("title", ""),
        "subject": m.get("subject", ""), "stage": m.get("stage", ""),
        "created": m.get("created", ""),
        "questions": sum(len(s.get("questions", [])) for s in paper.get("sections", [])),
        "score": sum(q.get("score", 0) for s in paper.get("sections", [])
                     for q in s.get("questions", [])),
    }


# ------------------------------------------------------------------
# 试卷模板识别与复用（老师上传原卷 → 提取版式蓝图 → 一键同款出新卷）
# ------------------------------------------------------------------
def template_prompt(text):
    """让模型从原卷文本提取卷面结构。"""
    return (
        "你是试卷版式分析专家。分析下面这份试卷原文，提取卷面结构，"
        "输出 JSON 对象（不要代码块标记）：\n"
        "{\n"
        '  "title_style": "卷首标题写法描述（如：学校+学年+学期+考试类型）",\n'
        '  "sections": [\n'
        '    {"section": "大题标题原文（如一、选择题）", "type": "选择题/填空题/判断题/解答题/其他", '
        '"count": 题数, "score_each": 每题分值, "note": "该大题的特殊要求（如多选、选做题）"}\n'
        '  ],\n'
        '  "layout": {"seal_line": true/false, "columns": "single/double", "answer_space": true/false, '
        '"answer_card": true/false, "include_answers": true/false},\n'
        '  "duration_minutes": 考试时长分钟数（找不到写90）,\n'
        '  "total_score": 总分,\n'
        '  "stage": "从标题/内容推断学段：小学/初中/高中/大学/其他，推断不出写空字符串"\n'
        "}\n\n试卷原文：\n" + str(text)[:9000]
    )


def parse_template(raw):
    """解析模板 JSON，归一为可保存结构。"""
    t = str(raw or "").strip()
    t = re.sub(r"^```(?:json)?\s*|\s*```$", "", t, flags=re.S)
    m = re.search(r"\{.*\}", t, flags=re.S)
    try:
        d = json.loads(m.group(0) if m else t)
    except json.JSONDecodeError:
        return None
    secs = []
    for i, sec in enumerate(d.get("sections") or []):
        if not isinstance(sec, dict):
            continue
        label = str(sec.get("section") or "").strip() or f"第{i+1}大题"
        secs.append({
            "section": label,
            "type": str(sec.get("type") or "解答题").strip(),
            "count": max(1, min(40, int(sec.get("count") or 5))),
            "score": max(1, min(60, int(sec.get("score_each") or sec.get("score") or 3))),
            "note": str(sec.get("note") or "").strip(),
        })
    if not secs:
        return None
    layout = d.get("layout") or {}
    return {
        "title_style": str(d.get("title_style") or "").strip(),
        "sections": secs,
        "layout": {
            "seal_line": bool(layout.get("seal_line", True)),
            "columns": str(layout.get("columns") or "single"),
            "answer_space": bool(layout.get("answer_space", True)),
            "answer_card": bool(layout.get("answer_card", False)),
            "include_answers": bool(layout.get("include_answers", True)),
        },
        "duration": int(d.get("duration_minutes") or 90),
        "total_score": int(d.get("total_score") or sum(
            x["count"] * x["score"] for x in secs)),
    }


def blueprint_from_template(tpl, stage="通用"):
    """模板 → 组卷蓝图（sections 直接复用，label 保留原卷写法）。"""
    return normalize_blueprint(tpl.get("sections") or [], stage)
