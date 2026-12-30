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
from datetime import datetime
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
.notice{border:1px solid var(--ink);padding:2.5mm 4mm;margin:2mm 0 4mm;font-size:10.5pt;line-height:1.6}
.notice b{font-size:10.5pt}
.sec-note{font-weight:400;font-size:10.5pt;margin-left:2mm;color:#333}
.q .stem .txt{flex:1;min-width:0}
@page{size:A4;margin:12mm}
"""


def make_paper_id():
    return f"pp_{int(time.time() * 1000)}_{uuid.uuid4().hex[:6]}"


def normalize_blueprint(blueprint, stage="通用"):
    """把请求里的 sections 归一为内部结构。"""
    out = []
    base = DEFAULT_BLUEPRINTS.get(stage, DEFAULT_BLUEPRINTS["通用"])
    src = blueprint if isinstance(blueprint, list) and blueprint else base
    for i, s in enumerate(src):
        item = {
            "section": str(s.get("section") or f"{'一二三四五六'[i] if i < 6 else i + 1}、{s.get('type', '题目')}"),
            "type": str(s.get("type") or "选择题"),
            "count": max(1, min(40, int(s.get("count") or 5))),
            "score": max(1, min(60, int(s.get("score") or 3))),
            "note": str(s.get("note") or "").strip()[:120],
        }
        if s.get("answer_space") is not None:
            item["answer_space"] = bool(s.get("answer_space"))
        out.append(item)
    return out


def _is_choice(q):
    return len(q.get("options") or []) >= 2


def _type_candidates(pool, typ):
    """按题型语义挑候选：精确题型 → 智能归类（选择/判断/填空/主观）→ 子串 → 整池兜底。

    真实题库的题型叫「言语理解」「数量关系」「单项选择题」「cloze」…… 老师写蓝图时
    只会写「选择题 / 填空题 / 解答题」。旧实现只做精确匹配，导致考公/考研卷面空白。
    这里做语义归类，保证默认蓝图一定能组出题。
    """
    typ = str(typ or "").strip()
    if not typ:
        return list(pool)
    exact = [q for q in pool if q.get("type", "选择题") == typ]
    if exact:
        return exact
    fuzzy = [q for q in pool if typ in str(q.get("type", "")) or str(q.get("type", "")) in typ]
    if fuzzy:
        return fuzzy
    if "选择" in typ or "单选" in typ or "多选" in typ:
        cats = [q for q in pool if _is_choice(q)]
    elif "判断" in typ:
        cats = [q for q in pool if "判断" in str(q.get("type", ""))
                or (not _is_choice(q) and str(q.get("answer", "")).strip() in ("对", "错", "T", "F", "√", "×", "正确", "错误"))]
    elif "填空" in typ:
        cats = [q for q in pool if "填空" in str(q.get("type", ""))
                or (not _is_choice(q) and "____" in str(q.get("question", "")))]
    elif any(k in typ for k in ("解答", "主观", "简答", "计算", "问答", "论述", "写作", "材料", "分析", "应用")):
        cats = [q for q in pool if not _is_choice(q)]
    else:
        cats = []
    if cats:
        return cats
    # 最终兜底：整池都能用，避免「蓝图题型名和题库对不上 → 整卷 0 题」
    return list(pool)


def assemble_from_bank(blueprint, pool, seed=None):
    """从统一格式题库池抽题组卷。返回 (sections, missing)。

    - 题型语义归类（见 _type_candidates），默认蓝图对任意题库都能出题
    - 跨大题去重，同一道题不会在一张卷子里出现两次
    - 不修改传入的题目对象（复制后写 score）
    """
    rng = random.Random(seed)
    sections, missing = [], []
    taken_ids, taken_stems = set(), set()
    for sec in blueprint:
        cands = [q for q in _type_candidates(pool, sec["type"])]
        if "选择" in str(sec["type"]) or sec["type"] == "选择题":
            cands = [q for q in cands if _is_choice(q)] + [q for q in cands if not _is_choice(q)]
        rng.shuffle(cands)
        picked = []
        for q in cands:
            qid = q.get("id")
            stem = re.sub(r"\s+", "", q.get("question", ""))[:24]
            if (qid and qid in taken_ids) or stem in taken_stems:
                continue
            if qid:
                taken_ids.add(qid)
            taken_stems.add(stem)
            item = dict(q)
            item["score"] = sec["score"]
            picked.append(item)
            if len(picked) >= sec["count"]:
                break
        sections.append({"section": sec["section"], "type": sec["type"],
                         "score": sec["score"], "note": sec.get("note", ""),
                         "answer_space": sec.get("answer_space"), "questions": picked})
        if len(picked) < sec["count"]:
            missing.append({"section": sec["section"], "type": sec["type"],
                            "need": sec["count"] - len(picked), "score": sec["score"]})
    return sections, missing


def suggest_blueprint(pool, total_score=100):
    """根据题库真实题型分布，给出一份可直接用的蓝图（数量/分值自动算）。

    返回 [{type, count, score, section}]，覆盖不超过 4 个大题，总分尽量贴近 total_score。
    """
    counts, choice_types = {}, set()
    for q in pool:
        t = str(q.get("type") or "选择题")
        counts[t] = counts.get(t, 0) + 1
        if _is_choice(q):
            choice_types.add(t)
    if not counts:
        return [dict(x) for x in DEFAULT_BLUEPRINTS["通用"]]
    ranked = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))[:4]
    # 有选项的题型（选择题类）排前面，主观题放最后
    choice_like = [t for t, _ in ranked if t in choice_types or "选择" in t]
    other = [t for t, _ in ranked if t not in choice_like]
    ordered = (choice_like + other)[:4] or [ranked[0][0]]
    nums = "一二三四"
    total_n = sum(min(counts[t], 15) for t in ordered) or 1
    out = []
    for i, t in enumerate(ordered):
        cnt = max(1, min(15, counts[t], max(3, round(15 * min(counts[t], 15) / total_n))))
        score = max(1, round(total_score / max(1, total_n)))
        out.append({"section": f"{nums[i]}、{t}", "type": t, "count": cnt, "score": score})
    return out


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
    nt = f"本大题特别要求：{sec['note']}。" if sec.get("note") else ""
    return (
        f"你是资深{stage}{subject}命题教师。请为「{sec.get('section', sec['type'])}」命制 {need} 道{sec['type']}，用于正规考试。{kd}{df}{nt}\n"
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
    """试卷 dict → A4 可打印 HTML（支持原卷版式：须知、密封线、单/双栏、答题卡、分值表、留白）。"""
    head = paper.get("meta", {}) or {}
    layout = _norm_layout(head.get("layout") or {
        k: head.get(k) for k in ("seal_line", "columns", "answer_space", "answer_card",
                                 "include_answers", "score_table") if k in head
    })
    title = _esc(head.get("title") or f"{head.get('subject', '综合')}试卷")
    subject = _esc(head.get("subject", ""))
    stage = _esc(head.get("stage", ""))
    duration = head.get("duration") or 90
    seal = bool(layout.get("seal_line", True))
    show_answers = bool(layout.get("include_answers", head.get("include_answers", True)))
    show_card = bool(layout.get("answer_card", head.get("answer_card", False)))
    show_score_table = bool(layout.get("score_table", head.get("score_table", True)))
    columns_pref = layout.get("columns", "single")
    allow_space = bool(layout.get("answer_space", True))
    school = _esc(head.get("school", ""))
    exam_note = _esc(head.get("exam_note", ""))
    instructions = _clean_instructions(head.get("instructions"))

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

    meta_bits = []
    if school:
        meta_bits.append(school)
    if stage or subject:
        meta_bits.append(" ".join(x for x in (stage, subject) if x))
    meta_bits.append(f"考试时间：{escape(str(duration))} 分钟")
    meta_bits.append(f"满分：{total_score} 分")
    if exam_note:
        meta_bits.append(exam_note)
    parts.append(f"""<div class="ph">
  <div class="exam">{title}</div>
  <div class="meta">{' ｜ '.join(_esc(x) for x in meta_bits)}</div>
  <div class="rule"></div></div>""")
    if instructions:
        parts.append('<div class="notice"><b>考生须知：</b> ' + " ".join(
            f"{i + 1}. {_esc(x)}" for i, x in enumerate(instructions)) + "</div>")
    parts.append("""<div class="idrow">
  <span>姓名</span><span class="slot"></span><span>班级</span><span class="slot"></span>
  <span>学号</span><span class="slot"></span></div>""")
    if show_score_table:
        parts.append("""<div class="scorebox"><div class="row"><div class="cell">得 分</div><div class="cell">评卷人</div></div>
<div class="row"><div class="cell" style="height:8mm"></div><div class="cell"></div></div></div>""")

    num = 0
    for sec in paper.get("sections", []):
        if not sec.get("questions"):
            continue
        sec_type = str(sec.get("type", ""))
        sec_count = len(sec["questions"])
        sec_score = sec.get("score", 0) or (sec["questions"][0].get("score", 0) if sec["questions"] else 0)
        sec_note = str(sec.get("note") or "").strip()
        head_html = _esc(sec["section"]) + (f'<span class="sec-note">（{_esc(sec_note)}）</span>' if sec_note else "")
        head_html += f'（共 {sec_count} 题，每题 {sec_score} 分，共 {sec_count * (sec_score or 0)} 分）'
        parts.append(f'<div class="sec">{head_html}</div>')
        if columns_pref == "single":
            choice_cols = "single"
        elif columns_pref == "double":
            choice_cols = ""
        else:
            choice_cols = "single" if any(len(str(o)) > 26 for q in sec["questions"]
                                          for o in (q.get("options") or [])) else ""
        want_space = sec.get("answer_space")
        if want_space is None:
            want_space = sec_type in ("解答题", "作文", "简答题", "计算题", "证明题") or any(
                k in sec_type for k in ("解答", "作文", "简答", "计算", "证明", "应用", "论述"))
        if not allow_space:
            want_space = bool(sec.get("answer_space") is True and allow_space)
        for q in sec["questions"]:
            num += 1
            stem = _esc(q.get("question", "")).replace("____", '<span class="blank"></span>').replace("\n", "<br>")
            src = ""
            if head.get("show_source") and q.get("source"):
                src = f'<div class="qsrc">来源：{_esc(q["source"])}</div>'
            body = [f'<div class="q"><div class="stem"><span class="no">{num}.</span>'
                    f'<span class="txt">{stem}</span></div>']
            if q.get("options"):
                body.append(f'<div class="opts {choice_cols}">' +
                            "".join(f'<span class="o">{_esc(o)}</span>' for o in q["options"]) +
                            "</div>")
            if want_space:
                tall = " tall" if any(k in sec_type for k in ("解答", "作文", "论述", "计算", "证明")) else ""
                body.append(f'<div class="answer-space{tall}"></div>')
            body.append(src + "</div>")
            parts.append("".join(body))

    if show_card:
        card_rows = []
        n = 0
        for sec in paper.get("sections", []):
            if "选择" not in str(sec.get("type", "")):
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
                ans_text = _esc(q.get("answer") or "（原卷未提供答案）")
                parts.append(
                    f'<div class="q"><b>{n}.</b> <span class="a">{ans_text}{ai_tag}</span>'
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
        "source": m.get("source", ""), "created": m.get("created", ""),
        "questions": sum(len(s.get("questions", [])) for s in paper.get("sections", [])),
        "score": sum(q.get("score", 0) for s in paper.get("sections", [])
                     for q in s.get("questions", [])),
    }


# ------------------------------------------------------------------
# 试卷模板识别与复用（老师上传原卷 → 提取版式蓝图 → 一键同款出新卷）
# ------------------------------------------------------------------
def template_prompt(text):
    """让模型从原卷文本提取卷面结构（只提取版式，不输出原题，避免原文落库）。"""
    return (
        "你是试卷版式分析专家。分析下面这份试卷原文，提取卷面结构与排版信息，"
        "只输出结构信息，不要输出原题内容。严格输出 JSON 对象（不要代码块标记）：\n"
        "{\n"
        '  "title_example": "原卷卷首标题原文（如：XX中学2026学年第一学期期中考试七年级数学试卷）",\n'
        '  "title_style": "卷首标题写法描述",\n'
        '  "subject": "语文/数学/英语/物理/化学/生物/历史/地理/政治/科学/行测/申论/综合，推断不出写空",\n'
        '  "school": "出现的学校/机构名，没有写空",\n'
        '  "exam_note": "标题下的考试说明，如 闭卷 120分钟 满分120分，没有写空",\n'
        '  "instructions": ["考生须知/注意事项中的逐条要求，最多6条"],\n'
        '  "sections": [\n'
        '    {"section": "大题标题原文（如一、选择题）", "type": "选择题/填空题/判断题/解答题/作文/其他", '
        '"count": 题数, "score_each": 每题分值, "note": "该大题的特别要求（如多选、选做题、共几小题）", '
        '"answer_space": true/false}\n'
        '  ],\n'
        '  "layout": {"seal_line": true/false, "columns": "single/double", "answer_space": true/false, '
        '"answer_card": true/false, "include_answers": true/false, "score_table": true/false},\n'
        '  "duration_minutes": 考试时长分钟数（找不到写90）,\n'
        '  "total_score": 总分,\n'
        '  "stage": "从标题/内容推断学段：小学/初中/高中/大学/其他，推断不出写空字符串"\n'
        "}\n\n"
        "试卷原文：\n" + str(text)[:12000]
    )


def _norm_layout(layout):
    layout = layout if isinstance(layout, dict) else {}
    cols = str(layout.get("columns") or "single").lower()
    if cols not in ("single", "double"):
        cols = "single"
    return {
        "seal_line": bool(layout.get("seal_line", True)),
        "columns": cols,
        "answer_space": bool(layout.get("answer_space", True)),
        "answer_card": bool(layout.get("answer_card", False)),
        "include_answers": bool(layout.get("include_answers", True)),
        "score_table": bool(layout.get("score_table", True)),
        "paper_size": "A4",
    }


def _clean_instructions(raw):
    if isinstance(raw, str):
        parts = re.split(r"[\n；;]+", raw)
    elif isinstance(raw, list):
        parts = [str(x or "") for x in raw]
    else:
        parts = []
    out = []
    for p in parts:
        p = re.sub(r"^\s*\d+\s*[.．、)）]\s*", "", str(p).strip())
        if p:
            out.append(p[:200])
    return out[:8]


def parse_template(raw):
    """解析模板 JSON，归一为可保存结构（只含版式，不含原题与原文）。"""
    t = str(raw or "").strip()
    t = re.sub(r"^```(?:json)?\s*|\s*```$", "", t, flags=re.S)
    m = re.search(r"\{.*\}", t, flags=re.S)
    try:
        d = json.loads(m.group(0) if m else t)
    except json.JSONDecodeError:
        return None
    if not isinstance(d, dict):
        return None
    secs = []
    for i, sec in enumerate(d.get("sections") or []):
        if not isinstance(sec, dict):
            continue
        label = str(sec.get("section") or "").strip() or f"第{i+1}大题"
        try:
            count = max(1, min(100, int(sec.get("count") or 5)))
        except (TypeError, ValueError):
            count = 5
        try:
            score = max(1, min(60, int(sec.get("score_each") or sec.get("score") or 3)))
        except (TypeError, ValueError):
            score = 3
        answer_space = sec.get("answer_space")
        secs.append({
            "section": label,
            "type": str(sec.get("type") or "解答题").strip(),
            "count": count,
            "score": score,
            "note": str(sec.get("note") or "").strip()[:120],
            "answer_space": bool(answer_space) if answer_space is not None else None,
        })
    if not secs:
        return None
    layout = _norm_layout(d.get("layout") or {})
    try:
        duration = max(10, min(600, int(d.get("duration_minutes") or d.get("duration") or 90)))
    except (TypeError, ValueError):
        duration = 90
    computed = sum(x["count"] * x["score"] for x in secs)
    try:
        total_score = int(d.get("total_score") or computed)
    except (TypeError, ValueError):
        total_score = computed
    return {
        "title_style": str(d.get("title_style") or "").strip()[:120],
        "title_example": str(d.get("title_example") or "").strip()[:120],
        "subject": str(d.get("subject") or "").strip()[:30],
        "stage": str(d.get("stage") or "").strip()[:20],
        "school": str(d.get("school") or "").strip()[:60],
        "exam_note": str(d.get("exam_note") or "").strip()[:120],
        "instructions": _clean_instructions(d.get("instructions")),
        "sections": secs,
        "layout": layout,
        "duration": duration,
        "total_score": total_score,
    }


def _infer_type(label):
    s = re.sub(r"\s+", "", str(label or ""))
    if "判断" in s:
        return "判断题"
    if "填空" in s:
        return "填空题"
    if "作文" in s or "写作" in s:
        return "作文"
    if "选择" in s or "单选" in s or "多选" in s:
        return "选择题"
    if any(k in s for k in ("解答", "计算", "证明", "应用", "综合", "探究", "简答", "实验", "材料", "分析", "论述", "问答")):
        return "解答题"
    return "解答题"


def _detect_subject_stage(text):
    head = str(text or "")[:500]
    subject, stage = "", ""
    for s in ("数学", "语文", "英语", "物理", "化学", "生物", "历史", "地理", "政治",
              "道德与法治", "科学", "行测", "申论", "综合"):
        if s in head:
            subject = s
            break
    for kw, st in (("小学", "小学"), ("初中", "初中"), ("七年级", "初中"), ("八年级", "初中"),
                   ("九年级", "初中"), ("中考", "初中"), ("高一", "高中"), ("高二", "高中"),
                   ("高三", "高中"), ("高考", "高中"), ("高中", "高中")):
        if kw in head:
            stage = st
            break
    return subject, stage


def _split_stem_options(text):
    """把一行中的题干与 A/B/C/D 选项分开（支持同行排版）。"""
    t = str(text or "").strip()
    ms = list(re.finditer(r"(?:(?<=\s)|^)([A-F])\s*[.．、)）]\s*", t))
    seq, expected = [], "A"
    for m in ms:
        if m.group(1) == expected:
            seq.append(m)
            expected = chr(ord(expected) + 1)
    if not seq:
        return t, []
    if seq[0].start() == 0:
        stem = ""
    else:
        stem = t[:seq[0].start()].strip()
    opts = []
    for i, m in enumerate(seq):
        end = seq[i + 1].start() if i + 1 < len(seq) else len(t)
        opts.append(t[m.start():end].strip())
    return stem, opts


def _parse_answer_key(lines):
    """解析参考答案区的题号→答案/解析。"""
    out = {}
    cur = None
    for raw in lines:
        line = raw.strip()
        if not line:
            continue
        m = re.match(r"^\s*(\d{1,3})\s*[.．、)）]\s*(.*)$", line)
        if m and not re.match(r"^\s*[（(]\s*\d+\s*[）)]", line):
            idx = int(m.group(1))
            content = m.group(2).strip()
            cur = idx
            out.setdefault(idx, {"answer": "", "explanation": ""})
            if "【解析】" in content or "解析：" in content or "解析:" in content:
                head, tail = re.split(r"【解析】|解析[：:]", content, maxsplit=1)
                ans = head
                expl = tail.strip()
            else:
                ans, expl = content, ""
            ans = re.sub(r"^(?:【答案】|答案[：:]?)\s*", "", ans).strip()
            am = re.match(r"^([A-F]{1,6})(?![A-Za-z])", ans)
            if am:
                out[cur]["answer"] = am.group(1)
                rest = ans[am.end():].strip(" .．、:：")
                if rest and not out[cur]["explanation"]:
                    out[cur]["explanation"] = rest
            elif ans and len(ans) <= 80:
                out[cur]["answer"] = ans
            elif ans:
                out[cur]["explanation"] = (out[cur]["explanation"] + " " + ans).strip()
            if expl:
                out[cur]["explanation"] = (out[cur]["explanation"] + " " + expl).strip()
            continue
        if cur is not None:
            if re.match(r"^(?:【解析】|解析[：:])", line):
                line = re.sub(r"^(?:【解析】|解析[：:])\s*", "", line)
                out[cur]["explanation"] = (out[cur]["explanation"] + " " + line).strip()
            elif out[cur]["answer"] and len(out[cur]["answer"]) <= 8:
                out[cur]["explanation"] = (out[cur]["explanation"] + " " + line).strip()
            else:
                out[cur]["answer"] = (out[cur]["answer"] + " " + line).strip() if out[cur]["answer"] else line
    return out


def parse_paper_text(text):
    """确定性规则解析原卷文本 → {template, sections, title, warnings}。

    作为无网络/无模型时的兜底，也用于快速本地还原（不读取外网）。
    """
    raw = str(text or "").replace("\r\n", "\n").replace("\r", "\n")
    raw = re.sub(r"【第\s*\d+\s*[页张份][^】]*】", "\n", raw)
    lines = [re.sub(r"[ \t　]+", " ", x).strip() for x in raw.split("\n")]
    lines = [x for x in lines if x]
    if len("".join(lines)) < 20:
        return None
    # 切出参考答案区
    body_lines, answer_lines, in_answers = [], [], False
    for line in lines:
        if re.match(r"^\s*(?:参考答案(?:与解析|及解析|及评分标准)?|答案与解析|答案及解析|参考答案)\s*$", line):
            in_answers = True
            continue
        if re.match(r"^\s*(?:参考答案|答案与解析)", line) and len(line) <= 12:
            in_answers = True
            continue
        (answer_lines if in_answers else body_lines).append(line)
    ans_map = _parse_answer_key(answer_lines) if answer_lines else {}

    first_lines = [x for x in body_lines[:6] if len(x) <= 60]
    title = first_lines[0] if first_lines else "原卷"
    subject, stage = _detect_subject_stage(raw)
    joined = "\n".join(body_lines[:20])
    dm = re.search(r"(?:考试时间|考试用时|时间)\s*[:：]?\s*(\d{2,3})\s*分钟", raw) or re.search(r"(\d{2,3})\s*分钟\s*(?:满分|完成)", raw)
    duration = int(dm.group(1)) if dm else 90
    sm = re.search(r"(?:满分|总分)\s*[:：]?\s*(\d{2,3})\s*分", raw)
    stated_total = int(sm.group(1)) if sm else 0
    # 考生须知
    instructions = []
    for i, line in enumerate(body_lines):
        if re.search(r"考生须知|注意事项|考试说明", line):
            for nxt in body_lines[i + 1: i + 9]:
                if re.match(r"^[一二三四五六七八九十]+\s*[、.．]", nxt):
                    break
                cl = re.sub(r"^\s*\d+\s*[.．、)）]\s*", "", nxt).strip()
                if cl and len(cl) >= 4:
                    instructions.append(cl[:200])
            break
    seal_line = "密封线" in raw or "密封" in raw

    sec_head_re = re.compile(r"^\s*([一二三四五六七八九十]+)\s*[、.．]\s*(.+?)\s*$")
    q_start_re = re.compile(r"^\s*(?:第\s*(\d{1,3})\s*题\s*[:：.．、]?|(\d{1,3})\s*[.．、)）])\s*(.*)$")
    has_section_head = False
    for x in body_lines:
        hm0 = sec_head_re.match(x)
        if hm0 and re.search(r"选择|单选|多选|填空|判断|解答|计算|证明|应用|综合|简答|实验|材料|分析|论述|作文|写作|问答|题", hm0.group(2)):
            has_section_head = True
            break
    sections = []
    cur = None  # current section dict
    cur_q = None
    for line in body_lines:
        hm = sec_head_re.match(line)
        if hm and re.search(r"选择|单选|多选|填空|判断|解答|计算|证明|应用|综合|简答|实验|材料|分析|论述|作文|写作|问答|题", hm.group(2)):
            label_raw = hm.group(2).strip()
            core = re.sub(r"[（(][^）)]*[）)]", "", label_raw).strip()
            core = re.sub(r"\s*(?:本题)?共\s*\d+.*$", "", core).strip()
            core = re.split(r"[：:，,。]", core)[0].strip() or _infer_type(label_raw)
            note_parts = re.findall(r"[（(]([^）)]*)[）)]", label_raw)
            note = "；".join(p.strip() for p in note_parts if p.strip() and not re.search(r"共\s*\d|每题|每空|\d+\s*分", p))[:120]
            qtype = _infer_type(label_raw)
            sm2 = re.search(r"每(?:小?题|空|题)\s*(\d+)\s*分", label_raw)
            cm2 = re.search(r"共\s*(\d+)\s*(?:小?题|道)", label_raw)
            tm2 = re.search(r"共\s*(\d+)\s*分", label_raw)
            cur = {
                "section": f"{hm.group(1)}、{core}",
                "type": qtype,
                "score": int(sm2.group(1)) if sm2 else 0,
                "_declared_count": int(cm2.group(1)) if cm2 else 0,
                "_declared_total": int(tm2.group(1)) if tm2 else 0,
                "_note": note,
                "questions": [],
            }
            sections.append(cur)
            cur_q = None
            continue
        if cur is None:
            if has_section_head:
                continue
            # 没有任何大题标题时才启用默认大题
            qm0 = q_start_re.match(line)
            if qm0:
                cur = {"section": "一、题目", "type": "解答题", "score": 3,
                       "_declared_count": 0, "_declared_total": 0, "_note": "", "questions": []}
                sections.append(cur)
            else:
                continue
        qm = q_start_re.match(line)
        if qm:
            n = qm.group(1) or qm.group(2)
            rest = (qm.group(3) or "").strip()
            stem, opts = _split_stem_options(rest) if rest else ("", [])
            cur_q = {"number": int(n), "question": stem, "options": opts, "answer": "", "explanation": ""}
            cur["questions"].append(cur_q)
            continue
        if cur_q is None:
            continue
        # 选项行 / 续行
        opt_m = re.match(r"^[A-F]\s*[.．、)）]\s*", line)
        if opt_m:
            _, opts = _split_stem_options(line)
            if opts:
                cur_q["options"].extend(opts)
            else:
                cur_q["options"].append(line.strip())
        elif cur_q["options"] and not re.match(r"^[（(]\s*\d+\s*[）)]", line) and not line.startswith("【"):
            # 上一条选项的续行
            cur_q["options"][-1] = (cur_q["options"][-1] + " " + line).strip()
        else:
            cur_q["question"] = (cur_q["question"] + "\n" + line).strip()

    sections = [x for x in sections if x["questions"]]
    if not sections:
        return None
    warnings = []
    # 统计题量、分值；答案按全卷顺序或题号填充
    seq = 0
    for sec in sections:
        qs = sec["questions"]
        sec["count"] = len(qs)
        if not sec["score"]:
            if sec["_declared_total"]:
                sec["score"] = max(1, round(sec["_declared_total"] / max(1, sec["_declared_count"] or len(qs))))
            else:
                sec["score"] = 3
        sec["note"] = sec.pop("_note", "")
        sec.pop("_declared_count", None)
        sec.pop("_declared_total", None)
        sec["answer_space"] = sec["type"] in ("解答题", "作文", "简答题")
        for q in qs:
            seq += 1
            key = ans_map.get(seq) or ans_map.get(q["number"])
            if key:
                q["answer"] = key.get("answer", "")
                q["explanation"] = key.get("explanation", "")
            q["type"] = sec["type"]
            q["score"] = sec["score"]
            q["id"] = f"orig_{seq:03d}"
            q["source"] = "原卷还原"
            q["difficulty"] = 2
            if sec["type"] == "选择题" and not q["options"]:
                warnings.append(f"第 {q['number']} 题未识别到选项，请在原文中补全后重试")
    total_score = sum(s["count"] * s["score"] for s in sections)
    if stated_total and abs(total_score - stated_total) > max(5, stated_total * 0.15):
        warnings.append(f"识别出的分值合计 {total_score} 分，与卷首标注 {stated_total} 分不一致，请校对")
    avg_opt = sum(len(o) for s in sections for q in s["questions"] for o in q["options"])
    opt_n = sum(len(q["options"]) for s in sections for q in s["questions"])
    columns = "double" if opt_n and avg_opt / max(1, opt_n) <= 16 else "single"
    layout = {
        "seal_line": seal_line,
        "columns": columns,
        "answer_space": True,
        "answer_card": "答题卡" in raw,
        "include_answers": bool(ans_map),
        "score_table": True,
        "paper_size": "A4",
    }
    tpl = {
        "title_style": "原卷卷首标题",
        "title_example": title,
        "subject": subject, "stage": stage, "school": "", "exam_note": "",
        "instructions": instructions[:8],
        "sections": [{"section": x["section"], "type": x["type"], "count": x["count"],
                      "score": x["score"], "note": x["note"], "answer_space": x["answer_space"]}
                     for x in sections],
        "layout": layout, "duration": duration,
        "total_score": stated_total or total_score,
    }
    return {"template": tpl, "sections": sections, "title": title, "warnings": warnings[:8]}


def reconstruct_from_text(text, overrides=None):
    """规则还原原卷为可打印 paper dict；失败返回 None。"""
    parsed = parse_paper_text(text)
    if not parsed:
        return None
    tpl = parsed["template"]
    meta = {
        "title": str((overrides or {}).get("title") or parsed["title"] or "还原试卷"),
        "subject": str((overrides or {}).get("subject") or tpl.get("subject") or ""),
        "stage": str((overrides or {}).get("stage") or tpl.get("stage") or ""),
        "duration": tpl.get("duration") or 90,
        "created": datetime.now().isoformat(timespec="seconds"),
        "source": "原卷还原（原题重排）",
        "show_source": False,
        "seal_line": tpl["layout"]["seal_line"],
        "answer_card": tpl["layout"]["answer_card"],
        "include_answers": tpl["layout"]["include_answers"],
        "score_table": tpl["layout"]["score_table"],
        "layout": tpl["layout"],
        "instructions": tpl.get("instructions") or [],
        "exam_note": tpl.get("exam_note") or "",
        "school": tpl.get("school") or "",
    }
    return {"id": make_paper_id(), "meta": meta, "sections": parsed["sections"],
            "warnings": parsed["warnings"]}


def reconstruct_prompt(text):
    return (
        "你是资深试卷排版与命题扫描专家。请把下面这份原卷（可能来自拍照 OCR 或文档提取）还原成结构化试卷，"
        "保留原题顺序、题干、选项、分值、大题标题和版式信息；原文没有答案/解析就留空字符串，绝不编造答案。"
        "严格输出 JSON 对象（不要代码块标记），格式：\n"
        "{\n"
        '  "title": "试卷标题", "subject": "科目", "stage": "小学/初中/高中/其他",\n'
        '  "duration_minutes": 90, "total_score": 100,\n'
        '  "school": "学校名或空", "exam_note": "考试说明或空", "instructions": ["考生须知"],\n'
        '  "layout": {"seal_line": true, "columns": "single/double", "answer_space": true, '
        '"answer_card": false, "include_answers": false, "score_table": true},\n'
        '  "sections": [\n'
        '    {"section": "一、选择题", "type": "选择题", "note": "多选/选做等要求", "score_each": 3,\n'
        '     "questions": [{"question": "题干（数学公式可用普通文本）", "options": ["A. ...", "B. ..."], '
        '"answer": "A", "explanation": ""}]}\n'
        "  ]\n"
        "}\n"
        "注意：选择题必须有 options；填空题/解答题 options 为 []；同一题内不要重复编号。\n\n"
        "原卷文本：\n" + str(text)[:12000]
    )


def parse_reconstructed(raw, fallback_text=""):
    """解析模型还原的试卷 JSON；失败时退回规则还原。"""
    t = str(raw or "").strip()
    t = re.sub(r"^```(?:json)?\s*|\s*```$", "", t, flags=re.S)
    m = re.search(r"\{.*\}", t, flags=re.S)
    try:
        d = json.loads(m.group(0) if m else t)
    except json.JSONDecodeError:
        d = None
    if not isinstance(d, dict) or not isinstance(d.get("sections"), list):
        return reconstruct_from_text(fallback_text)
    layout = _norm_layout(d.get("layout") or {})
    sections = []
    seq = 0
    for sec in d.get("sections") or []:
        if not isinstance(sec, dict):
            continue
        typ = str(sec.get("type") or _infer_type(sec.get("section", "")))
        try:
            score = max(1, min(60, int(sec.get("score_each") or sec.get("score") or 3)))
        except (TypeError, ValueError):
            score = 3
        qs = []
        for q in sec.get("questions") or []:
            if not isinstance(q, dict):
                continue
            stem = str(q.get("question") or "").strip()
            if not stem:
                continue
            seq += 1
            opts = [str(o).strip() for o in (q.get("options") or []) if str(o).strip()]
            ans = str(q.get("answer") or "").strip()
            am = re.match(r"^([A-F]{1,6})(?![A-Za-z])", ans)
            if opts and am:
                ans = am.group(1)
            qs.append({
                "id": f"orig_{seq:03d}", "question": stem, "options": opts,
                "answer": ans, "explanation": str(q.get("explanation") or "").strip(),
                "type": typ, "difficulty": 2, "score": score, "source": "原卷还原",
            })
        if qs:
            sections.append({
                "section": str(sec.get("section") or f"第{len(sections)+1}大题"),
                "type": typ, "score": score, "note": str(sec.get("note") or "").strip()[:120],
                "answer_space": bool(sec.get("answer_space", typ in ("解答题", "作文", "简答题"))),
                "questions": qs,
            })
    if not sections:
        return reconstruct_from_text(fallback_text)
    try:
        duration = max(10, min(600, int(d.get("duration_minutes") or d.get("duration") or 90)))
    except (TypeError, ValueError):
        duration = 90
    total = sum(s["score"] * len(s["questions"]) for s in sections)
    meta = {
        "title": str(d.get("title") or "原卷还原").strip()[:80],
        "subject": str(d.get("subject") or "").strip()[:30],
        "stage": str(d.get("stage") or "").strip()[:20],
        "duration": duration,
        "created": datetime.now().isoformat(timespec="seconds"),
        "source": "原卷还原（AI 校对）",
        "show_source": False,
        "seal_line": layout["seal_line"], "answer_card": layout["answer_card"],
        "include_answers": layout["include_answers"], "score_table": layout["score_table"],
        "layout": layout,
        "instructions": _clean_instructions(d.get("instructions")),
        "exam_note": str(d.get("exam_note") or "").strip()[:120],
        "school": str(d.get("school") or "").strip()[:60],
    }
    return {"id": make_paper_id(), "meta": meta, "sections": sections, "warnings": [],
            "total_score": total}


def sanitize_template(tpl):
    """落盘前清洗模板：只允许版式字段，绝不保存原文/原题/文件内容。"""
    tpl = tpl if isinstance(tpl, dict) else {}
    secs = []
    for i, sec in enumerate(tpl.get("sections") or []):
        if not isinstance(sec, dict):
            continue
        try:
            count = max(1, min(100, int(sec.get("count") or 5)))
            score = max(1, min(60, int(sec.get("score") or sec.get("score_each") or 3)))
        except (TypeError, ValueError):
            count, score = 5, 3
        item = {"section": str(sec.get("section") or f"第{i+1}大题")[:80],
                "type": str(sec.get("type") or "解答题")[:20],
                "count": count, "score": score,
                "note": str(sec.get("note") or "")[:120]}
        if sec.get("answer_space") is not None:
            item["answer_space"] = bool(sec.get("answer_space"))
        secs.append(item)
    try:
        duration = max(10, min(600, int(tpl.get("duration") or 90)))
    except (TypeError, ValueError):
        duration = 90
    try:
        total_score = int(tpl.get("total_score") or sum(x["count"] * x["score"] for x in secs))
    except (TypeError, ValueError):
        total_score = sum(x["count"] * x["score"] for x in secs)
    out = {
        "id": str(tpl.get("id") or ""),
        "name": str(tpl.get("name") or "识别的试卷模板")[:60],
        "title_style": str(tpl.get("title_style") or "")[:120],
        "title_example": str(tpl.get("title_example") or "")[:120],
        "subject": str(tpl.get("subject") or "")[:30],
        "stage": str(tpl.get("stage") or "")[:20],
        "school": str(tpl.get("school") or "")[:60],
        "exam_note": str(tpl.get("exam_note") or "")[:120],
        "instructions": _clean_instructions(tpl.get("instructions")),
        "sections": secs,
        "layout": _norm_layout(tpl.get("layout") or {}),
        "duration": duration,
        "total_score": total_score,
        "created": str(tpl.get("created") or ""),
        "saved_at": str(tpl.get("saved_at") or ""),
        "provider": str(tpl.get("provider") or ""),
    }
    return out


def blueprint_from_template(tpl, stage="通用"):
    """模板 → 组卷蓝图（sections 直接复用，label / note / answer_space 保留原卷写法）。"""
    out = []
    for i, sec in enumerate(tpl.get("sections") or []):
        if not isinstance(sec, dict):
            continue
        item = {
            "section": str(sec.get("section") or f"第{i+1}大题"),
            "type": str(sec.get("type") or "解答题"),
            "count": max(1, min(100, int(sec.get("count") or 5))),
            "score": max(1, min(60, int(sec.get("score") or sec.get("score_each") or 3))),
            "note": str(sec.get("note") or "").strip()[:120],
        }
        if sec.get("answer_space") is not None:
            item["answer_space"] = bool(sec.get("answer_space"))
        out.append(item)
    return out
