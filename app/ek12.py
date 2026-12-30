"""K12 知识图谱与题库引擎：加载 data_k12/（来源 cn-math-taxonomy，CC BY-NC 4.0）。

能力：
- 知识点检索：按学科 / 学段 / 年级 / 关键词
- 先修链回溯：答错时沿 dependencies 向上找薄弱根因（自适应前置诊断）
- 图谱子图：目标知识点向上 N 层 + 向下 1 层，供前端画关系图
- 题目抽取与统一格式转换：无缝接入 ExamBoost 刷题池
- 诊断组题：给定目标知识点，自动配一套「先修自查 + 目标点」练习题

全部纯标准库，数据懒加载 + 线程安全。
"""
import json
import random
import re
import threading
from pathlib import Path

DATA_DIR_NAME = "data_k12"

# 学科文件 → 展示名（顺序即前端展示顺序）
SUBJECTS = [
    ("math", "数学"), ("chinese", "语文"), ("english", "英语"),
    ("physics", "物理"), ("chemistry", "化学"), ("biology", "生物"),
    ("history", "历史"), ("geography", "地理"), ("morality", "道德与法治"),
    ("politics", "思想政治"), ("science", "科学"), ("coding", "编程"),
    ("ai_literacy", "人工智能素养"),
]

DIFF_MAP = {"basic": 1, "standard": 2, "challenge": 3, "advanced": 3}
TYPE_MAP = {"choice": "选择题", "numeric": "填空题", "short": "解答题",
            "multi": "多选题", "judge": "判断题", "self": "解答题"}

# topicId 前缀 → 学科代码
ID_PREFIX = {
    "cnm": "math", "cnc": "chinese", "cne": "english", "cnp": "physics",
    "cnk": "chemistry", "cnb": "biology", "cnh": "history", "cng": "geography",
    "cnd": "morality", "cnz": "politics", "cns": "science", "cnpr": "coding",
    "cna": "ai_literacy",
}

STAGE_OF_GRADE = lambda g: "小学" if g <= 6 else ("初中" if g <= 9 else "高中")

_lock = threading.RLock()


def _norm(s):
    return re.sub(r"\s+", "", str(s or "")).lower()


class K12Bank:
    def __init__(self, app_dir: Path):
        self.data_dir = Path(app_dir) / DATA_DIR_NAME
        self._topics = None          # {id: topic}
        self._by_subject = {}        # subject_code -> [topic]
        self._topic_index = None     # 拼音/名称归一索引
        self._deps = None            # {topicId: [prereqIds]}
        self._rdeps = None           # {prereqId: [topicIds]}
        self._questions = {}         # subject_code -> [统一格式题]
        self._qindex = {}            # topicId -> [题]
        self._loaded = False
        self.load_error = None

    # ---------------- 加载 ----------------
    def _ensure(self):
        if self._loaded:
            return
        with _lock:
            if self._loaded:
                return
            try:
                self._load()
                self._loaded = True
            except Exception as e:  # 数据缺失/损坏时降级为无 K12 模式
                self.load_error = f"{type(e).__name__}: {e}"
                self._loaded = True

    def _load(self):
        topics = json.loads((self.data_dir / "topics.json").read_text(encoding="utf-8"))
        self._topics = {t["id"]: t for t in topics}
        self._by_subject = {}
        self._topic_index = {}
        for t in topics:
            code = self.subject_code_of(t)
            self._by_subject.setdefault(code, []).append(t)
            for token in {t.get("name", ""), self._chapter_key(t)}:
                if token:
                    self._topic_index.setdefault(_norm(token), []).append(t["id"])
        self._deps, self._rdeps = {}, {}
        self._edge_strength = {}
        deps = json.loads((self.data_dir / "dependencies.json").read_text(encoding="utf-8"))
        for d in deps:
            self._deps.setdefault(d["topicId"], []).append(d["prerequisiteId"])
            self._rdeps.setdefault(d["prerequisiteId"], []).append(d["topicId"])
            self._edge_strength[(d["topicId"], d["prerequisiteId"])] = d.get("strength", "hard")
        for code, name in SUBJECTS:
            path = self.data_dir / "questions" / f"{code}.json"
            if not path.exists():
                continue
            raw = json.loads(path.read_text(encoding="utf-8"))
            self._questions[code] = [self._convert(code, q) for q in raw if q.get("prompt")]
        for code, qs in self._questions.items():
            for q in qs:
                self._qindex.setdefault(q["topicId"], []).append(q)

    @staticmethod
    def subject_code_of(topic):
        tid = topic.get("id", "")
        for pref, code in ID_PREFIX.items():
            if tid.startswith(pref):
                return code
        return "math"

    @staticmethod
    def _chapter_key(t):
        ch = t.get("chapter", "")
        return ch.split(" ")[0] if ch else ""

    def _convert(self, code, q):
        t = self._topics.get(q.get("topicId", ""), {})
        choices = q.get("choices") or []
        opts = [f"{c.get('key','')}. {c.get('text','')}" for c in choices] if choices else []
        diff = DIFF_MAP.get(q.get("difficulty"), 2)
        grade = t.get("grade") or 0
        ans_key = str(q.get("answer", "")).strip().upper()
        is_choice = bool(opts) and ans_key in ("A", "B", "C", "D", "E", "F")
        return {
            "id": f"k12_{q['id']}",
            "is_choice": is_choice,
            "answer": q.get("answer", ""),
            "stage": STAGE_OF_GRADE(grade) if grade else "K12",
            "subject": self.subject_name(code),
            "type": TYPE_MAP.get(q.get("type"), q.get("type", "选择题")),
            "knowledge": t.get("name", ""),
            "question": q["prompt"],
            "options": opts,
            "explanation": q.get("explanation", ""),
            "difficulty": diff,
            "source": "cn-math-taxonomy (CC BY-NC 4.0)",
            "topicId": q.get("topicId", ""),
            "grade": grade,
            "chapter": t.get("chapter", ""),
            "k12_subject": code,
        }

    @staticmethod
    def subject_name(code):
        for c, n in SUBJECTS:
            if c == code:
                return n
        return code

    # ---------------- 元信息 ----------------
    def available(self):
        self._ensure()
        return self._topics is not None

    def meta(self):
        self._ensure()
        if not self.available():
            return {"available": False, "error": self.load_error or "data_k12/ 缺失"}
        subs = []
        for code, name in SUBJECTS:
            qs = self._questions.get(code, [])
            if not qs and not self._by_subject.get(code):
                continue
            grades = sorted({t.get("grade", 0) for t in self._by_subject.get(code, []) if t.get("grade")})
            subs.append({
                "code": code, "name": name, "questions": len(qs),
                "topics": len(self._by_subject.get(code, [])),
                "grades": grades,
            })
        return {
            "available": True,
            "data_version": "v2026.12.11",
            "source": "cn-math-taxonomy (CC BY-NC 4.0)",
            "total_topics": len(self._topics),
            "total_dependencies": sum(len(v) for v in self._deps.values()),
            "total_questions": sum(len(v) for v in self._questions.values()),
            "subjects": subs,
        }

    # ---------------- 知识点 ----------------
    def topics(self, subject="", grade=0, keyword="", limit=80, offset=0):
        self._ensure()
        if not self.available():
            return [], 0
        pool = self._by_subject.get(subject, []) if subject else list(self._topics.values())
        kw = _norm(keyword)
        out = []
        for t in pool:
            if grade and (t.get("grade") or 0) != grade:
                continue
            if kw and kw not in _norm(t.get("name", "")) and kw not in _norm(t.get("description", "")):
                continue
            out.append(self._topic_brief(t))
        total = len(out)
        return out[offset:offset + limit], total

    def _topic_brief(self, t):
        g = t.get("grade") or 0
        nq = len(self._qindex.get(t["id"], []))
        return {
            "id": t["id"], "name": t.get("name", ""), "grade": g,
            "stage": STAGE_OF_GRADE(g) if g else "",
            "chapter": t.get("chapter", ""), "domain": t.get("domain", ""),
            "subject_code": self.subject_code_of(t),
            "questions": nq,
            "prereq_count": len(self._deps.get(t["id"], [])),
        }

    def topic_detail(self, tid):
        self._ensure()
        t = self._topics.get(tid)
        if not t:
            return None
        brief = self._topic_brief(t)
        brief.update({
            "description": t.get("description", ""),
            "mastery_criteria": t.get("mastery_criteria", []),
            "prerequisites": [self._topic_brief(self._topics[p]) for p in self._deps.get(tid, []) if p in self._topics],
            "dependents": [self._topic_brief(self._topics[p]) for p in self._rdeps.get(tid, []) if p in self._topics][:20],
            "diagnostic_question": t.get("diagnostic_question"),
            "standards": [s.get("id") for s in (t.get("standards") or [])][:6],
        })
        return brief

    def prereq_chain(self, tid, max_depth=12):
        """沿先修边向上回溯一条主干链（每层取第一个先修），供诊断展示。"""
        self._ensure()
        chain, seen, cur = [], {tid}, tid
        for _ in range(max_depth):
            pres = [p for p in self._deps.get(cur, []) if p in self._topics and p not in seen]
            if not pres:
                break
            cur = pres[0]
            seen.add(cur)
            chain.append(self._topic_brief(self._topics[cur]))
        chain.reverse()  # 最根 -> 目标
        return chain

    def subgraph(self, tid, up=3, down=1):
        """图谱子图：节点 + 先修边（供前端渲染）。"""
        self._ensure()
        if tid not in self._topics:
            return None
        nodes, edges = set(), []
        # 向上
        layer = {tid}
        for _ in range(max(0, up)):
            nxt = set()
            for x in layer:
                for p in self._deps.get(x, []):
                    if p in self._topics:
                        edges.append({"from": p, "to": x,
                                      "strength": self._edge_strength.get((x, p), "hard")})
                        if p not in nodes:
                            nxt.add(p)
            nodes.update(nxt)
            layer = nxt
        # 向下
        layer = {tid}
        for _ in range(max(0, down)):
            nxt = set()
            for x in layer:
                for c in self._rdeps.get(x, []):
                    if c in self._topics:
                        edges.append({"from": x, "to": c,
                                      "strength": self._edge_strength.get((c, x), "hard")})
                        if c not in nodes:
                            nxt.add(c)
            nodes.update(nxt)
            layer = nxt
        nodes.add(tid)
        return {
            "center": tid,
            "nodes": [self._topic_brief(self._topics[n]) for n in nodes if n in self._topics],
            "edges": edges,
        }

    # ---------------- 题目 ----------------
    def questions(self, subject="", grade=0, topic_id="", difficulty=0, qtype="",
                  keyword="", limit=20, seed=None):
        self._ensure()
        if not self.available():
            return []
        pool = []
        codes = [subject] if subject else [c for c, _ in SUBJECTS]
        for code in codes:
            pool.extend(self._questions.get(code, []))
        kw = _norm(keyword)
        rng = random.Random(seed)
        picked = []
        for q in pool:
            if grade and (q.get("grade") or 0) != grade:
                continue
            if topic_id and q.get("topicId") != topic_id:
                continue
            if difficulty and q.get("difficulty") != difficulty:
                continue
            if qtype and q.get("type") != qtype:
                continue
            if kw and kw not in _norm(q.get("question", "")):
                continue
            picked.append(q)
        rng.shuffle(picked)
        return picked[:limit]

    def questions_for_topic(self, tid, limit=10):
        return self._qindex.get(tid, [])[:limit]

    def diagnose_pack(self, tid, per_prereq=1, target=5):
        """自适应诊断：先修链上每层抽 1 题 + 目标点若干题。"""
        self._ensure()
        if tid not in self._topics:
            return None
        chain = self.prereq_chain(tid)
        items = []
        for t in chain:
            qs = self._qindex.get(t["id"], [])
            if qs:
                items.append(random.choice(qs))
        items.extend(self._qindex.get(tid, [])[:target])
        return {
            "target": self.topic_detail(tid),
            "chain": chain,
            "questions": items,
            "prereq_per_layer": per_prereq,
        }

    def all_questions(self):
        """供刷题池合并：展开全部 K12 题（统一格式）。"""
        self._ensure()
        if not self.available():
            return []
        out = []
        for qs in self._questions.values():
            out.extend(qs)
        return out

    def search(self, keyword, limit=12):
        """搜题：题干/解析全文匹配 + 知识点名匹配，返回题目与知识点双结果。"""
        self._ensure()
        if not self.available():
            return {"questions": [], "topics": []}
        kw = _norm(keyword)
        q_hits, t_hits = [], []
        for qs in self._questions.values():
            for q in qs:
                if len(q_hits) >= limit:
                    break
                if kw in _norm(q.get("question", "")) or kw in _norm(q.get("explanation", "")):
                    q_hits.append(q)
        for tid, t in self._topics.items():
            if len(t_hits) >= 12:
                break
            if kw in _norm(t.get("name", "")) or kw in _norm(t.get("description", "")):
                t_hits.append(self._topic_brief(t))
        return {"questions": q_hits, "topics": t_hits}
