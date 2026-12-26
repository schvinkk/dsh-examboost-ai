"""ExamBoost 本地存储层（纯标准库，零依赖）。

所有学习数据写在 data/ 目录，绝不上传。写操作加进程内锁，避免并发损坏。
"""
import json
import os
import queue
import threading
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path

_LOCK = threading.RLock()

F_STATS = "stats.json"
F_MISTAKES = "mistakes.json"
F_KNOWLEDGE = "knowledge.json"
F_CARDS = "cards.json"
F_PLAN = "plan.json"
F_CHECKIN = "checkin.json"
F_NOTES = "notes.json"
F_LLM = "llm_config.json"
F_SOURCES = "sources_custom.json"
F_PAN_FAV = "pan_favorites.json"
F_QCUSTOM = "questions_custom.json"
F_QAI = "questions_ai.json"
F_EXAMLOG = "exam_log.json"
F_PROFILE = "profile.json"       # 学习者画像（谁/考什么/专业/有无资料）
F_MATERIALS = "materials.json"   # 溯源资料库
F_PAPERS = "papers.json"         # 试卷工坊（已保存试卷元数据）
F_MARKET = "market_installed.json"  # 插件市场已安装记录
F_K12_Q = "k12_questions.json"   # K12 题池缓存/增补
F_TEMPLATES = "paper_templates.json"  # 试卷模板库（老师识别保存的原卷版式）
F_REPORT = "reports.json"              # 学情报告缓存

ALL_DATA_FILES = [
    F_STATS, F_MISTAKES, F_KNOWLEDGE, F_CARDS, F_PLAN, F_CHECKIN, F_NOTES,
    F_SOURCES, F_PAN_FAV, F_QCUSTOM, F_QAI, F_EXAMLOG, F_PROFILE, F_MATERIALS,
    F_PAPERS, F_MARKET, F_K12_Q, F_TEMPLATES, F_REPORT,
]

_DEFAULTS = {
    F_STATS: {"total": 0, "correct": 0, "by_subject": {}, "by_day": {}},
    F_MISTAKES: [],
    F_KNOWLEDGE: {},
    F_CARDS: [],
    F_PLAN: None,
    F_CHECKIN: [],
    F_NOTES: [],
    F_LLM: {},
    F_SOURCES: [],
    F_PAN_FAV: [],
    F_QCUSTOM: [],
    F_QAI: [],
    F_EXAMLOG: [],
    F_PROFILE: {},
    F_MATERIALS: [],
    F_PAPERS: [],
    F_MARKET: [],
    F_K12_Q: [],
    F_TEMPLATES: [],
    F_REPORT: {},
}


def export_datasets(store):
    """Return every user-owned dataset, keyed by stable dataset name.

    Secrets/configuration such as llm_config.json are deliberately excluded.
    """
    return {name[:-5]: store.load(name) for name in ALL_DATA_FILES}


def canonical_json(value) -> str:
    """RFC-8785-style deterministic JSON for backup checksums.

    Object keys are sorted recursively; floats use ECMAScript-compatible
    JSON number formatting so the browser and Edge Function can verify the
    same SHA-256 value.
    """
    from decimal import Decimal
    import math

    def number_text(number):
        if isinstance(number, bool):
            return "true" if number else "false"
        if isinstance(number, int):
            return str(number)
        if not math.isfinite(number):
            raise ValueError("Non-finite numbers are not valid JSON")
        if number == 0:
            return "0"
        raw = repr(number)
        magnitude = abs(number)
        if 1e-6 <= magnitude < 1e21:
            fixed = format(Decimal(raw), "f")
            if "." in fixed:
                fixed = fixed.rstrip("0").rstrip(".")
            return fixed
        if "e" not in raw.lower():
            raw = format(number, ".17e")
        mantissa, exponent = raw.lower().split("e", 1)
        if mantissa.endswith(".0"):
            mantissa = mantissa[:-2]
        exp = int(exponent)
        return mantissa + "e" + ("+" if exp >= 0 else "-") + str(abs(exp))

    def encode(item):
        if item is None:
            return "null"
        if isinstance(item, bool):
            return "true" if item else "false"
        if isinstance(item, (int, float)):
            return number_text(item)
        if isinstance(item, str):
            return json.dumps(item, ensure_ascii=False, separators=(",", ":"))
        if isinstance(item, list):
            return "[" + ",".join(encode(x) for x in item) + "]"
        if isinstance(item, dict):
            if not all(isinstance(key, str) for key in item):
                raise TypeError("JSON object keys must be strings")
            pairs = []
            for key in sorted(item, key=lambda value: value.encode("utf-16-be", "surrogatepass")):
                pairs.append(
                    json.dumps(key, ensure_ascii=False, separators=(",", ":"))
                    + ":"
                    + encode(item[key])
                )
            return "{" + ",".join(pairs) + "}"
        raise TypeError(f"Unsupported JSON value: {type(item).__name__}")

    return encode(value)


def today() -> str:
    return datetime.now().strftime("%Y-%m-%d")


def now_iso() -> str:
    return datetime.now().isoformat(timespec="seconds")


def uid(prefix: str = "id") -> str:
    return f"{prefix}_{int(time.time() * 1000)}_{os.getpid() % 997}"


class Store:
    """一个数据目录 = 一个 Store。"""

    def __init__(self, root: Path):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)

    def path(self, name: str) -> Path:
        return self.root / name

    def load(self, name: str, default=None):
        with _LOCK:
            p = self.path(name)
            if default is None:
                default = _DEFAULTS.get(name)
            if not p.exists():
                return _clone(default)
            try:
                return json.loads(p.read_text(encoding="utf-8"))
            except (json.JSONDecodeError, UnicodeDecodeError, OSError):
                # 损坏时改名备份并返回默认值，不让整个应用崩掉
                try:
                    p.rename(self.path(f"{name}.broken-{int(time.time())}"))
                except OSError:
                    pass
                return _clone(default)

    def save(self, name: str, data) -> None:
        with _LOCK:
            # 目录可能在运行期间被用户手动删除（排障时会这么做），写入前重建
            self.root.mkdir(parents=True, exist_ok=True)
            p = self.path(name)
            tmp = self.path(f"{name}.tmp")
            tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
            os.replace(tmp, p)
            try:
                os.chmod(p, 0o600)
            except OSError:
                pass

    def mutate(self, name: str, fn):
        """读-改-写原子操作：fn(data) 就地修改或返回新值。"""
        with _LOCK:
            data = self.load(name)
            result = fn(data)
            self.save(name, data if result is None else result)
            return data if result is None else result

    def protected_names(self):
        return set(ALL_DATA_FILES) | {F_LLM}


class SyncStore(Store):
    """本地目录当缓存、Supabase 表 eb_device_data 当持久层的 Store。

    公网部署在免费容器平台（Render 等）时磁盘随重启清空，
    没有远程同步用户的学习数据就会丢。读写策略：
    - save：先写本地（权威），再丢进后台队列异步 upsert 远端，不阻塞请求；
    - load：本地有就用本地；本地没有时同步查一次远端——
      查到就落盘返回，确认远端也没有就把默认值落盘（避免每次都打远端），
      远端请求失败（网络/5xx）时只返回默认值、不落盘，防止用默认值覆盖真数据。
    未配置远端时 server.py 仍用普通 Store，单机行为完全不变。
    """

    def __init__(self, root: Path, url: str, key: str, device: str, timeout: float = 6.0):
        super().__init__(root)
        self._url = url.rstrip("/")
        self._key = key
        self._device = device
        self._timeout = timeout
        self._q = queue.Queue(maxsize=512)
        threading.Thread(target=self._drain, daemon=True).start()

    # ---- 远端 IO（纯标准库）----
    def _headers(self, extra=None):
        h = {"apikey": self._key, "Authorization": "Bearer " + self._key,
             "Content-Type": "application/json"}
        if extra:
            h.update(extra)
        return h

    def _remote_get(self, name):
        """返回 (found, data)；网络/服务异常返回 None（调用方不得落盘默认值）。"""
        q = urllib.parse.urlencode({
            "device_id": "eq." + self._device,
            "name": "eq." + name,
            "select": "data",
        })
        req = urllib.request.Request(
            self._url + "/rest/v1/eb_device_data?" + q, headers=self._headers())
        try:
            with urllib.request.urlopen(req, timeout=self._timeout) as r:
                rows = json.loads(r.read().decode("utf-8"))
            if isinstance(rows, list) and rows:
                return True, rows[0].get("data")
            return False, None
        except Exception:
            return None

    def _drain(self):
        while True:
            name, blob = self._q.get()
            try:
                body = json.dumps([{
                    "device_id": self._device,
                    "name": name,
                    "data": json.loads(blob),
                    "updated_at": now_iso(),
                }]).encode("utf-8")
                req = urllib.request.Request(
                    self._url + "/rest/v1/eb_device_data", data=body,
                    headers=self._headers({"Prefer": "resolution=merge-duplicates"}),
                    method="POST")
                urllib.request.urlopen(req, timeout=self._timeout).read()
            except Exception:
                pass  # 尽力而为：本地已写入，远端故障等下一次 save 再补
            finally:
                self._q.task_done()

    # ---- Store 覆写 ----
    def load(self, name: str, default=None):
        if not self.path(name).exists():
            got = self._remote_get(name)
            if got is not None:
                found, data = got
                if found and data is not None:
                    super().save(name, data)
                    return data
                base = _DEFAULTS.get(name) if default is None else default
                super().save(name, _clone(base))
        return super().load(name, default)

    def save(self, name: str, data) -> None:
        super().save(name, data)
        try:
            blob = json.dumps(data, ensure_ascii=False)
        except (TypeError, ValueError):
            return
        try:
            self._q.put_nowait((name, blob))
        except queue.Full:
            pass


def _clone(v):
    if isinstance(v, (dict, list)):
        return json.loads(json.dumps(v))
    return v


# ---------------- 算法 ----------------

def sm2_review(repetitions: int, interval: int, ease: float, quality: int):
    """SM-2 间隔重复。quality 0-5，<3 视为忘记。"""
    quality = max(0, min(5, int(quality)))
    if quality >= 3:
        if repetitions == 0:
            interval = 1
        elif repetitions == 1:
            interval = 3
        else:
            interval = max(1, round(interval * ease))
        repetitions += 1
    else:
        repetitions = 0
        interval = 1
    ease = ease + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02))
    ease = max(1.3, min(3.0, ease))
    return repetitions, interval, round(ease, 2)


def bkt_update(prob: float, correct: bool, p_learn=0.25, p_guess=0.2, p_slip=0.1) -> float:
    """BKT 掌握度更新，返回新的 P(learned)。"""
    prob = min(0.99, max(0.01, float(prob)))
    if correct:
        num = prob * (1 - p_slip)
        den = num + (1 - prob) * p_guess
    else:
        num = prob * p_slip
        den = num + (1 - prob) * (1 - p_guess)
    new_p = num / den if den else prob
    if correct:
        new_p = min(0.99, new_p + (1 - new_p) * p_learn)
    return round(max(0.01, min(0.99, new_p)), 3)


def add_days(date_str: str, n: int) -> str:
    d = datetime.strptime(date_str, "%Y-%m-%d") + timedelta(days=n)
    return d.strftime("%Y-%m-%d")


def date_range(start: str, days: int):
    return [add_days(start, i) for i in range(max(0, days))]
