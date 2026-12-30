#!/usr/bin/env python3
"""kk-Ai ExamBoost — 综合备考学习引擎（本地服务）

启动后提供 Web 界面与 REST API，浏览器/手机直接访问。
学习数据全部写在本地 data/ 目录，不上传任何内容。

设计要点：
- 纯 Python 标准库，零第三方依赖，装了 Python 就能跑
- ThreadingHTTPServer，多人/多标签并发不阻塞
- AI 能力零配置：自动探测本机免费模型 → 匿名免费池，开箱即用
"""
import argparse
import hashlib
import json
import os
import random
import re
import socket
import sys
import threading
import time
import urllib.parse
import urllib.request
import urllib.error
from datetime import datetime, timedelta
from html import escape
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import edata
import ellm
import epaper
import eqbank
import eqiz
import core
import ek12
import fsrs

APP_DIR = Path(__file__).resolve().parent
DATA_DIR = APP_DIR / "data"
VERSION = "4.5.0"
K12_VERSION = "v2026.12.11 (cn-math-taxonomy)"
DEFAULT_PORT = 3000

# CORS 白名单：默认只放主站。自建实例用 EB_ALLOWED_ORIGINS 追加自己的父站域名（逗号分隔）。
ALLOWED_ORIGINS = {o.strip().rstrip("/") for o in (os.environ.get("EB_ALLOWED_ORIGINS") or "").split(",") if o.strip()}
ALLOWED_ORIGINS |= {"https://xiaokai-useful-box.us.ci", "https://schvinkk.github.io"}

# 允许通过 HTTP 直接取用的公开文件（其余目录一律不外发）
PUBLIC_FILES = {"index.html", "sw.js", "manifest.json", "config.json"}

ROOT_STORE = edata.Store(DATA_DIR)

# ---- 多租户：按请求头 X-EB-Device 隔离学习数据 ----
# 公网部署时每台设备写自己的 data/devices/<id>/ 子目录，
# 否则所有访客共享同一份错题本/画像/试卷。
# 不带头的请求（单机本地使用）仍走 data/ 根目录，行为与旧版一致。
_TL = threading.local()
_DEV_STORES = {}
_DEV_LOCK = threading.Lock()
_DEV_ID_RE = re.compile(r"^[A-Za-z0-9_-]{8,64}$")
_DEV_CACHE_MAX = 4096

def _device_dir_name(dev: str) -> str:
    if _DEV_ID_RE.match(dev):
        return dev
    return "h" + hashlib.sha256(dev.encode("utf-8", "ignore")).hexdigest()[:31]

# 可选远程持久层：配置 EB_SUPABASE_URL + EB_SUPABASE_KEY 后，
# 每个设备的学习数据同步存进 Supabase（免费容器平台磁盘不持久）。
_SYNC_URL = os.environ.get("EB_SUPABASE_URL", "").strip()
_SYNC_KEY = os.environ.get("EB_SUPABASE_KEY", "").strip()

def _scoped_store():
    dev = getattr(_TL, "device", "")
    if not dev:
        return ROOT_STORE
    with _DEV_LOCK:
        st = _DEV_STORES.get(dev)
        if st is None:
            if len(_DEV_STORES) >= _DEV_CACHE_MAX:
                _DEV_STORES.clear()
            dev_id = _device_dir_name(dev)
            root = ROOT_STORE.root / "devices" / dev_id
            if _SYNC_URL and _SYNC_KEY:
                st = edata.SyncStore(root, _SYNC_URL, _SYNC_KEY, dev_id)
            else:
                st = edata.Store(root)
            _DEV_STORES[dev] = st
        return st

class _ScopedStoreProxy:
    """把 STORE 的属性访问转发到当前请求线程所属设备的数据目录，
    全部 STORE.load/save/mutate 调用点无需改动。"""
    def __getattr__(self, name):
        return getattr(_scoped_store(), name)

STORE = _ScopedStoreProxy()
BANK = eqbank.QuestionBank(APP_DIR, STORE)

REASONS = ["概念不清", "公式记错", "审题失误", "计算粗心", "方法选错", "时间不够", "蒙错", "未分类"]

# 抽题防重复：记住近期出过的题
_asked = {"ids": [], "lock": threading.Lock()}


# ------------------------------------------------------------------
#  LLM 配置与调用
# ------------------------------------------------------------------
def llm_config():
    return STORE.load(edata.F_LLM, {})


_PUNCT_MAP = str.maketrans("", "", "，。、；：？！,.;:?!「」『』\"'‘’“”()（）《》〈〉【】[] 　\t\n\r")


def _norm_text(s) -> str:
    return str(s or "").translate(_PUNCT_MAP).strip()


def _grade_answer(q, raw):
    """统一判分：带选项 / 单字答案按字母比对；填空与诗句接龙按全串比对（忽略空白标点）。

    返回 (chosen, is_correct)；无标准答案时 is_correct 为 None（调用方跳过计分）。
    """
    correct = str(q.get("answer") or "").strip()
    raw_s = str(raw or "").strip()
    if not correct:
        return raw_s, None
    if (q.get("options") or []) or len(correct) == 1:
        chosen = raw_s.upper()[:1]
        return chosen, chosen == correct.upper()
    return raw_s, _norm_text(raw_s) == _norm_text(correct)


def provider_chain(relay_key=None):
    """按优先级给出可用模型链（含缓存，避免每次请求都探测）。

    relay_key：小K 中转站的用户 API Key（来自 X-Relay-Key 头）。
    有值时把中转站通道插到链首，走用户站内余额；失败自动降级到免费通道。
    """
    if relay_key is None:
        relay_key = getattr(_TL, "relay_key", "") or ""
    base = _provider_chain_base()
    if relay_key:
        return [ellm.relay_provider(relay_key)] + [p for p in base if p.get("id") != "relay"]
    return base


def _prov_cache_key():
    return getattr(_TL, "device", "") or "__root__"


def _discover_providers(cfg):
    custom = None
    if cfg.get("base_url"):
        custom = {"base_url": cfg["base_url"], "api_key": cfg.get("api_key", ""),
                  "model": cfg.get("model", ""),
                  "ofm_standalone_key": cfg.get("ofm_standalone_key", "")}
    providers = ellm.discover(custom)
    chosen = cfg.get("preferred")
    if chosen:
        providers.sort(key=lambda p: 0 if p["id"] == chosen else 1)
    return providers


def _refresh_provider_cache_bg(key, gen, cfg):
    global _prov_refreshing
    providers = None
    try:
        providers = _discover_providers(cfg)
    except Exception:
        providers = None
    finally:
        with _prov_condition:
            if providers is not None and gen == _prov_gen.get(key, 0):
                _prov_cache[key] = {"at": datetime.now().timestamp(), "providers": providers}
            _prov_refreshing[key] = False
            _prov_condition.notify_all()


def _provider_chain_base():
    """按设备缓存模型候选链；过期先返回旧值并后台刷新，冷启动仅并发探测一次。"""
    key = _prov_cache_key()
    cfg = llm_config()
    with _prov_condition:
        now = datetime.now().timestamp()
        cached = _prov_cache.get(key)
        if cached and now - cached["at"] < 60:
            return cached["providers"]
        if cached:
            if not _prov_refreshing.get(key):
                _prov_refreshing[key] = True
                gen = _prov_gen.get(key, 0)
                threading.Thread(target=_refresh_provider_cache_bg,
                                 args=(key, gen, cfg), daemon=True).start()
            return cached["providers"]
        if _prov_refreshing.get(key):
            # 已有后台探测在跑：先用乐观候选链，绝不阻塞界面请求
            custom = None
            if cfg.get("base_url"):
                custom = {"base_url": cfg["base_url"], "api_key": cfg.get("api_key", ""),
                          "model": cfg.get("model", ""),
                          "ofm_standalone_key": cfg.get("ofm_standalone_key", "")}
            return ellm.quick_providers(custom)
        _prov_refreshing[key] = True
        gen = _prov_gen.get(key, 0)
        # 冷启动也直接返回乐观候选链，真实探测在后台进行（最长 6 秒不再阻塞首屏）
        threading.Thread(target=_refresh_provider_cache_bg,
                         args=(key, gen, cfg), daemon=True).start()
        custom = None
        if cfg.get("base_url"):
            custom = {"base_url": cfg["base_url"], "api_key": cfg.get("api_key", ""),
                      "model": cfg.get("model", ""),
                      "ofm_standalone_key": cfg.get("ofm_standalone_key", "")}
        return ellm.quick_providers(custom)
    providers = None
    try:
        providers = _discover_providers(cfg)
    finally:
        with _prov_condition:
            if providers is not None and gen == _prov_gen.get(key, 0):
                _prov_cache[key] = {"at": datetime.now().timestamp(), "providers": providers}
            _prov_refreshing[key] = False
            _prov_condition.notify_all()
    return providers if providers is not None else []


_prov_cache = {}
_prov_refreshing = {}
_prov_gen = {}
_prov_condition = threading.Condition(threading.RLock())


def invalidate_provider_cache():
    key = _prov_cache_key()
    with _prov_condition:
        _prov_cache.pop(key, None)
        _prov_gen[key] = _prov_gen.get(key, 0) + 1
        _prov_condition.notify_all()

def active_provider():
    """当前实际会用的那一个。"""
    chain = provider_chain()
    pref = llm_config().get("preferred")
    if pref:
        for p in chain:
            if p["id"] == pref:
                return p
    return ellm.pick_default(chain)


# ------------------------------------------------------------------
#  业务逻辑
# ------------------------------------------------------------------
def build_stats():
    stats = STORE.load(edata.F_STATS)
    knowledge = STORE.load(edata.F_KNOWLEDGE)
    mistakes = STORE.load(edata.F_MISTAKES)
    cards = STORE.load(edata.F_CARDS)
    total = stats.get("total", 0)
    correct = stats.get("correct", 0)
    acc = round(correct / total * 100, 1) if total else 0.0
    pending = [m for m in mistakes if m.get("status") != "已消灭"]
    today = edata.today()
    due = [c for c in cards if c.get("due", today) <= today]
    weakest = None
    if knowledge:
        items = [(k, v) for k, v in knowledge.items() if isinstance(v, dict) and "prob" in v]
        if items:
            k, v = min(items, key=lambda x: x[1]["prob"])
            weakest = {"subject": k, "prob": v["prob"]}
    return {
        "total_answered": total,
        "correct": correct,
        "accuracy": acc,
        "mistakes": len(mistakes),
        "mistakes_pending": len(pending),
        "cards": len(cards),
        "due_today": len(due),
        "weakest": weakest,
        "knowledge": knowledge,
        "by_subject": stats.get("by_subject", {}),
        "by_day": stats.get("by_day", {}),
        "streak": calc_streak(),
    }


def calc_streak():
    """连续打卡天数（今天或昨天有答题即算连续）。"""
    stats = STORE.load(edata.F_STATS)
    days = sorted((stats.get("by_day") or {}).keys(), reverse=True)
    if not days:
        return 0
    today = datetime.strptime(edata.today(), "%Y-%m-%d")
    streak = 0
    cursor = today
    last = datetime.strptime(days[0], "%Y-%m-%d")
    if (cursor - last).days > 1:
        return 0
    for d in days:
        dd = datetime.strptime(d, "%Y-%m-%d")
        if (cursor - dd).days == 0:
            streak += 1
            cursor = cursor - timedelta(days=1)
        elif (cursor - dd).days == 1:
            streak += 1
            cursor = dd
        else:
            break
    return streak


def record_answer(subject, knowledge, is_correct, stage=""):
    def mutate(stats):
        stats["total"] = stats.get("total", 0) + 1
        if is_correct:
            stats["correct"] = stats.get("correct", 0) + 1
        key = subject or "未分类"
        bs = stats.setdefault("by_subject", {})
        rec = bs.setdefault(key, {"total": 0, "correct": 0, "stage": stage})
        rec["total"] += 1
        if is_correct:
            rec["correct"] += 1
        day = edata.today()
        bd = stats.setdefault("by_day", {})
        drec = bd.setdefault(day, {"total": 0, "correct": 0})
        drec["total"] += 1
        if is_correct:
            drec["correct"] += 1
        return stats
    STORE.mutate(edata.F_STATS, mutate)

    if subject:
        def mut_k(knowledge_map):
            entry = knowledge_map.setdefault(subject, {"prob": 0.2, "mastered": False})
            entry["prob"] = edata.bkt_update(entry.get("prob", 0.2), is_correct)
            entry["mastered"] = entry["prob"] >= 0.8
            entry["last"] = edata.now_iso()
            return knowledge_map
        STORE.mutate(edata.F_KNOWLEDGE, mut_k)


def record_mistake(q, chosen, reason):
    def mutate(items):
        qid = q.get("id")
        for m in items:
            if m.get("qid") == qid and m.get("status") != "已消灭":
                m["count"] = m.get("count", 1) + 1
                m["last_wrong"] = edata.now_iso()
                m["reason"] = reason or m.get("reason", "未分类")
                m["answer"] = chosen
                return items
        items.append({
            "id": edata.uid("m"),
            "qid": qid,
            "stage": q.get("stage", ""),
            "subject": q.get("subject", ""),
            "knowledge": q.get("knowledge", ""),
            "question": q.get("question", ""),
            "options": q.get("options", []),
            "answer": chosen,
            "correct_answer": q.get("answer", ""),
            "explanation": q.get("explanation", ""),
            "reason": reason or "未分类",
            "status": "待复习",
            "count": 1,
            "created": edata.now_iso(),
            "last_wrong": edata.now_iso(),
        })
        return items
    STORE.mutate(edata.F_MISTAKES, mutate)


def enqueue_card(q):
    """答错 → 进入 FSRS 复习队列（新卡首评时初始化 stability/difficulty）。"""
    if not q.get("id"):
        return
    def mutate(cards):
        for c in cards:
            if c.get("qid") == q["id"]:
                c["due"] = edata.today()
                c["reps"] = 0
                return cards
        cards.append({
            "id": edata.uid("c"),
            "qid": q["id"],
            "subject": q.get("subject", ""),
            "knowledge": q.get("knowledge", ""),
            "question": q.get("question", ""),
            "answer": q.get("answer", ""),
            "explanation": q.get("explanation", ""),
            "provenance": q.get("provenance", ""),
            "source_material": q.get("source_material", ""),
            "reps": 0,
            "lapses": 0,
            "due": edata.today(),
            "created": edata.now_iso(),
        })
        return cards
    STORE.mutate(edata.F_CARDS, mutate)


def due_cards():
    today = edata.today()
    cards = STORE.load(edata.F_CARDS, [])
    return [c for c in cards if c.get("due", today) <= today]


def enrich_review_cards(cards):
    """为到期复习卡补充 FSRS 可解释信息：记忆稳定度与当前可回忆概率。

    主动回忆 + FSRS 间隔重复（open-spaced-repetition FSRS 算法，MIT）：
    复习页只展示题目，先回忆再揭晓答案，自评后由 FSRS 计算下一次间隔。
    """
    today = datetime.now().date()
    out = []
    for c in cards:
        item = dict(c)
        stability = float(item.get("stability") or 0)
        if stability > 0:
            last = item.get("last_review")
            try:
                elapsed = max(0, (today - datetime.fromisoformat(str(last)[:10]).date()).days) if last else 0
            except (ValueError, TypeError):
                elapsed = 0
            item["retrievability"] = round(fsrs.retrievability(elapsed, stability) * 100)
            item["stability_days"] = round(stability, 1)
        else:
            item["retrievability"] = None
            item["stability_days"] = None
        out.append(item)
    return out


def _openalex_search(query, limit=6, timeout=3.5):
    """OpenAlex 开放学术检索（免费、无需 Key）。失败时静默返回空列表。"""
    q = str(query or "").strip()[:80]
    if not q:
        return []
    url = ("https://api.openalex.org/works?search=" + urllib.parse.quote(q)
           + f"&per-page={int(limit)}"
           + "&select=id,display_name,publication_year,doi,open_access,primary_location,authorships,cited_by_count")
    req = urllib.request.Request(url, headers={
        "User-Agent": "kk-Ai-ExamBoost/4.5 (open-education resource search)",
        "Accept": "application/json",
    })
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8", "ignore"))
    except Exception:
        return []
    out = []
    for w in data.get("results") or []:
        authors = [a.get("author", {}).get("display_name", "") for a in (w.get("authorships") or [])][:3]
        oa = w.get("open_access") or {}
        loc = w.get("primary_location") or {}
        source = (loc.get("source") or {}).get("display_name", "")
        out.append({
            "title": w.get("display_name", ""),
            "year": w.get("publication_year"),
            "doi": w.get("doi", ""),
            "url": oa.get("oa_url") or loc.get("landing_page_url") or w.get("doi") or w.get("id", ""),
            "is_oa": bool(oa.get("is_oa")),
            "cited_by": w.get("cited_by_count", 0),
            "authors": authors,
            "source": source,
        })
    return out


def pick_interleaved(pool, count):
    """交错抽取：按章节/知识点分桶，轮流从各桶取题（Rohrer & Taylor, 2007）。"""
    buckets = {}
    for item in pool or []:
        key = item.get("chapter") or item.get("knowledge") or item.get("subject") or "综合"
        buckets.setdefault(key, []).append(item)
    order = list(buckets.keys())
    random.shuffle(order)
    for k in order:
        random.shuffle(buckets[k])
    picked = []
    while len(picked) < count and any(buckets[k] for k in order):
        for k in order:
            if buckets[k] and len(picked) < count:
                picked.append(buckets[k].pop())
    return picked, len(buckets)


def open_resources_search(query, live=True, resources=None):
    """开放教育资源检索：返回各开放平台的一键检索链接 + OpenAlex 实时学术结果。"""
    q = str(query or "").strip()[:80]
    if resources is None:
        resources = _read_json(APP_DIR / "open_resources.json", [])
    links = []
    if q:
        for r in resources:
            tpl = r.get("search_url")
            if not tpl:
                continue
            links.append({
                "id": r.get("id", ""), "name": r.get("name", ""),
                "group": r.get("group", ""), "kind": r.get("kind", "oer"),
                "license": r.get("license", ""),
                "url": tpl.replace("{q}", urllib.parse.quote(q)),
            })
    live_items = _openalex_search(q) if (q and live) else []
    return {"query": q, "links": links, "live": live_items,
            "live_source": "OpenAlex", "live_count": len(live_items)}


def generate_plan(payload):
    exam_date = str(payload.get("exam_date") or "").strip()
    try:
        daily = float(payload.get("daily_hours") or 2)
    except (TypeError, ValueError):
        daily = 2.0
    daily = max(0.25, min(16.0, daily))
    subject = str(payload.get("subject") or "综合").strip()
    focus = str(payload.get("focus") or "").strip()
    try:
        target = datetime.strptime(exam_date, "%Y-%m-%d").date()
    except (ValueError, TypeError):
        return None, "考试日期格式应为 YYYY-MM-DD"
    today = datetime.now().date()
    days_left = (target - today).days
    if days_left <= 0:
        return None, "考试日期已过，请把日期改成未来某天"
    if days_left > 1500:
        return None, "距考试超过 4 年，计划价值不大，建议填更近的目标日期"

    n1 = max(1, days_left // 3)
    n2 = max(1, days_left * 2 // 3 - n1)
    n3 = max(1, days_left - n1 - n2)
    s1 = today
    s2 = today + timedelta(days=n1)
    s3 = today + timedelta(days=n1 + n2)
    phases = [
        {"name": "基础阶段", "start": s1.isoformat(), "end": (s2 - timedelta(days=1)).isoformat(),
         "days": n1, "hours": round(daily * n1),
         "focus": "过一遍考纲与教材，建立知识框架，配套基础题",
         "tasks": ["梳理考纲章节，列出知识点清单", "每个知识点做 5-10 道基础题",
                   "错题当天录入错题本并写错因", "每周日做一次本周复盘"]},
        {"name": "强化阶段", "start": s2.isoformat(), "end": (s3 - timedelta(days=1)).isoformat(),
         "days": n2, "hours": round(daily * n2),
         "focus": "专项突破薄弱模块，刷题提速，错题二刷",
         "tasks": ["按薄弱点排专项训练（优先掌握度 < 60% 的科目）", "限时刷题，训练答题节奏",
                   "错题二刷，三次答错的题重点标记", "整理高频考点速记卡"]},
        {"name": "冲刺阶段", "start": s3.isoformat(), "end": target.isoformat(),
         "days": n3, "hours": round(daily * n3),
         "focus": "整卷模拟，查漏补缺，调整状态",
         "tasks": ["按真实考试时间做整卷模拟", "只复习错题本与标记题，不刷新题",
                   "考前 3 天回归基础与考纲，停止熬夜", "准备好证件、文具与考试路线"]},
    ]
    total_minutes = max(15, int(round(daily * 60)))
    m_review = max(1, int(round(total_minutes * 0.20)))
    m_learn = max(1, int(round(total_minutes * 0.40)))
    m_practice = max(1, int(round(total_minutes * 0.30)))
    m_wrap = max(0, total_minutes - m_review - m_learn - m_practice)
    daily_blocks = [
        {"name": "复习旧知", "minutes": m_review, "desc": "先清到期复习卡，再看昨天的错题笔记（最高优先级）"},
        {"name": "专项学习", "minutes": m_learn, "desc": "按考纲推进一个小节，或补最薄弱的 1 个知识点"},
        {"name": "练习巩固", "minutes": m_practice, "desc": "限时做题：基础阶段按章节，强化阶段专项，冲刺阶段整卷"},
        {"name": "复盘整理", "minutes": m_wrap, "desc": "把今天错的题写清错因，记下明天要解决的 1 个问题"},
    ]
    milestones = [
        {"phase": "基础阶段", "date": phases[0]["end"], "goal": "过完考纲，建立知识框架",
         "measure": "基础题正确率 ≥ 70%；每个章节至少完成 5 道基础题；错题当天录入"},
        {"phase": "强化阶段", "date": phases[1]["end"], "goal": "突破薄弱专项，提升做题速度",
         "measure": "阶段模考正确率较初始提升 ≥ 10%；错题消灭率 ≥ 60%；完成至少 1 次限时整卷"},
        {"phase": "冲刺阶段", "date": exam_date, "goal": "整卷模拟，稳定发挥",
         "measure": "最近 2 次模考平均分达到目标；错题本清零；按真实考试时间完成 2 套整卷"},
    ]
    plan = {
        "subject": subject,
        "exam_date": exam_date,
        "days_left": days_left,
        "daily_hours": daily,
        "total_hours": round(daily * days_left),
        "focus": focus,
        "phases": phases,
        "weekly": build_weekly(s1, days_left, daily, subject),
        "daily_blocks": daily_blocks,
        "milestones": milestones,
        "tips": [
            "先复习再学新内容：到期复习卡的收益通常高于刷新题。",
            "错题不是抄一遍，而是写清「错因 + 正确思路 + 下次如何避免」。",
            "每 7 天做一次小复盘：看正确率、错因分布和最薄弱知识点是否变化。",
            "考前 3 天回归基础与错题本，保证睡眠，不临时熬夜刷偏题。",
        ],
        "generated": edata.now_iso(),
    }
    STORE.save(edata.F_PLAN, plan)
    return plan, ""


def build_weekly(start, days_left, daily, subject):
    """按周切分，给出每周里程碑。"""
    weeks = []
    i = 0
    week_no = 1
    while i < days_left and week_no <= 24:
        seg = min(7, days_left - i)
        ws = start + timedelta(days=i)
        we = ws + timedelta(days=seg - 1)
        phase = "基础" if i < days_left // 3 else ("强化" if i < days_left * 2 // 3 else "冲刺")
        weeks.append({
            "week": week_no,
            "start": ws.isoformat(),
            "end": we.isoformat(),
            "phase": phase,
            "hours": round(daily * seg),
            "goal": f"{phase}阶段第 {week_no} 周：{subject} 按计划推进，错题当天清零",
        })
        i += seg
        week_no += 1
    return weeks


# ------------------------------------------------------------------
#  HTTP Handler
# ------------------------------------------------------------------
class Handler(SimpleHTTPRequestHandler):
    server_version = f"kk-Ai-ExamBoost/{VERSION}"
    protocol_version = "HTTP/1.1"

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(APP_DIR), **kw)

    # ---------- 基础 ----------
    def _cors_origin(self):
        # 只在 Origin 命中白名单时才回显；命中不了就不发这个头，浏览器自会拦下跨站读取。
        # 同源请求浏览器不带 Origin，天然不受影响。
        origin = (self.headers.get("Origin") or "").strip().rstrip("/")
        return origin if origin in ALLOWED_ORIGINS else ""

    def send_json(self, data, status=200):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        origin = self._cors_origin()
        if origin:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def send_html(self, html, filename=None, status=200):
        body = html.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if filename:
            self.send_header("Content-Disposition",
                             f'attachment; filename="{urllib.parse.quote(filename)}"')
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def read_body(self):
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0:
            return {}
        if length > 4_000_000:
            return {}
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode("utf-8"))
            return data if isinstance(data, dict) else {}
        except (json.JSONDecodeError, UnicodeDecodeError):
            return {}

    def query(self):
        try:
            path = self.path.encode("latin1").decode("utf-8")
        except (UnicodeEncodeError, UnicodeDecodeError):
            path = self.path
        parsed = urllib.parse.urlparse(path)
        return {k: v[0] for k, v in urllib.parse.parse_qs(parsed.query).items()}

    def route_path(self):
        p = self.path.split("?", 1)[0]
        try:
            p = urllib.parse.unquote(p)
        except Exception:
            pass
        return p

    # ---------- 静态文件（保护 data/） ----------
    def _bind_device(self):
        _TL.device = (self.headers.get("X-EB-Device") or "").strip()[:64]
        _TL.relay_key = (self.headers.get("X-Relay-Key") or "").strip()[:200]

    def do_GET(self):
        self._bind_device()
        p = self.route_path()
        if p.startswith("/data/") or p.startswith("/data%2F"):
            self.send_json({"error": "学习数据不允许通过网页直接访问"}, 403)
            return
        if p.startswith("/api/"):
            self.handle_api_get(p)
            return
        # 导航请求走网络，禁用缓存，改了立刻生效
        if p in ("/", "/index.html") or not Path(p).suffix or Path(p).suffix in (".html", ".htm"):
            # 解码后的路径可能带 ../ ，必须确认仍落在 APP_DIR 内才读盘
            try:
                file_path = (APP_DIR / (p.lstrip("/") or "index.html")).resolve()
                file_path.relative_to(APP_DIR)
            except (ValueError, OSError):
                self.send_json({"error": "not found"}, 404)
                return
            if file_path.is_file():
                self.serve_file(file_path, no_cache=True)
                return
        # 其余只放行公开静态资源：源码、题库原始文件一律不外发
        rel = p.lstrip("/")
        if rel.startswith("static/") or rel in PUBLIC_FILES:
            super().do_GET()
            return
        self.send_json({"error": "not found"}, 404)

    def serve_file(self, file_path: Path, no_cache=False):
        try:
            data = file_path.read_bytes()
        except OSError:
            self.send_error(404)
            return
        ext = file_path.suffix.lower()
        ctype = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
                 ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
                 ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon",
                 ".webmanifest": "application/manifest+json"}.get(ext, "application/octet-stream")
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store" if no_cache or ext == ".html" else "no-cache")
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_OPTIONS(self):
        self.send_response(204)
        origin = self._cors_origin()
        if origin:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET,POST,DELETE,OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, X-EB-Device, X-Relay-Key")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_POST(self):
        self._bind_device()
        p = self.route_path()
        if not p.startswith("/api/"):
            self.send_json({"error": "not found"}, 404)
            return
        self.handle_api_post(p)

    def do_DELETE(self):
        self._bind_device()
        p = self.route_path()
        if p.startswith("/api/"):
            self.handle_api_delete(p)
        else:
            self.send_json({"error": "not found"}, 404)

    # ---------- GET 路由 ----------
    def handle_api_get(self, p):
        q = self.query()
        try:
            if p == "/api/health":
                self.send_json({"ok": True, "app": "ExamBoost", "name": "kk-Ai ExamBoost", "version": VERSION,
                                "time": edata.now_iso()})
            elif p == "/api/config":
                self.send_json({"api_base": "", "name": "kk-Ai ExamBoost", "version": VERSION,
                                "k12": BANK.k12.available(),
                                "k12_version": K12_VERSION})
            elif p == "/api/status":
                self.handle_status()
            elif p == "/api/facets":
                # 旧版接口保持兼容：仅学段/科目
                self.send_json(BANK.facets(stage=q.get("stage", ""), subject=q.get("subject", "")))
            elif p == "/api/facets/v2":
                # 分步选题器：学段 → 年级 → 科目 → 章节 → 知识点 → 题型 → 难度 级联统计
                self.send_json(BANK.facets_v2(
                    stage=q.get("stage", ""),
                    subject=q.get("subject", ""),
                    grade=q.get("grade", ""),
                    chapter=q.get("chapter", ""),
                    qtype=q.get("type", ""),
                    difficulty=_int(q.get("difficulty"), 0, 0, 3),
                    keyword=q.get("keyword", ""),
                    knowledge=q.get("knowledge", ""),
                    source_filter=q.get("source", "")
                    if q.get("source", "") in ("user", "builtin") else ""))
            elif p == "/api/questions":
                self.handle_questions(q)
            elif p == "/api/question":
                self.send_json({"error": "请用 /api/question/<题目id>"}, 400)
            elif p.startswith("/api/question/"):
                qid = p.rsplit("/", 1)[-1]
                item = BANK.get(qid)
                self.send_json(item or {"error": "题目不存在"}, 200 if item else 404)
            elif p == "/api/mistakes":
                items = STORE.load(edata.F_MISTAKES, [])
                status = q.get("status", "")
                if status:
                    items = [m for m in items if m.get("status") == status]
                self.send_json({"mistakes": items, "total": len(items)})
            elif p == "/api/review":
                due = enrich_review_cards(due_cards())
                self.send_json({"due": due, "total_due": len(due),
                                "total_cards": len(STORE.load(edata.F_CARDS, [])),
                                "algorithm": "FSRS-5",
                                "recall_first": True})
            elif p == "/api/knowledge":
                k = STORE.load(edata.F_KNOWLEDGE, {})
                self.send_json({"knowledge": k, "total": len(k)})
            elif p == "/api/plan":
                self.send_json({"plan": STORE.load(edata.F_PLAN, None)})
            elif p == "/api/stats":
                self.send_json(build_stats())
            elif p == "/api/checkin":
                self.send_json({"days": STORE.load(edata.F_CHECKIN, []),
                                "streak": calc_streak()})
            elif p == "/api/notes":
                self.send_json({"notes": STORE.load(edata.F_NOTES, [])})
            elif p == "/api/ai/providers":
                self.handle_providers()
            elif p == "/api/ai/config":
                cfg = llm_config()
                key = cfg.get("api_key", "")
                masked = (key[:4] + "…" + key[-4:]) if len(key) > 8 else ("已设置" if key else "")
                active = active_provider()
                self.send_json({
                    "base_url": cfg.get("base_url", ""),
                    "model": cfg.get("model", ""),
                    "has_key": bool(key),
                    "key_fingerprint": masked,
                    "preferred": cfg.get("preferred", ""),
                    "auto": bool(cfg.get("auto", True)),
                    "active": {"id": active["id"], "label": active["label"],
                               "model": active.get("model", ""), "anon": active.get("anon", False)}
                    if active else None,
                })
            elif p == "/api/ai/test":
                self.handle_ai_test(q)
            elif p == "/api/sources":
                builtin = _read_json(APP_DIR / "sources.json", [])
                custom = STORE.load(edata.F_SOURCES, [])
                self.send_json({"sources": builtin + custom, "total": len(builtin) + len(custom),
                                "builtin": len(builtin), "custom": len(custom)})
            elif p == "/api/pan-search":
                services = _read_json(APP_DIR / "pan_search.json", [])
                favs = STORE.load(edata.F_PAN_FAV, [])
                self.send_json({"services": services, "favorites": favs,
                                "service_count": len(services), "total_favorites": len(favs)})
            elif p == "/api/export":
                self.handle_export()
            elif p == "/api/offline-bank":
                self.handle_offline_bank(q)
            elif p == "/api/bank/stats":
                self.send_json({"builtin": BANK.builtin_count(),
                                "user": len(BANK.user_questions()),
                                "total": len(BANK.all_questions())})
            elif p == "/api/profile":
                prof = STORE.load(edata.F_PROFILE, {})
                self.send_json({"profile": prof, "stages": core.STAGES,
                                "goals": core.EXAM_GOALS,
                                "greeting": core.profile_greeting(prof)})
            elif p == "/api/materials":
                mats = STORE.load(edata.F_MATERIALS, [])
                # 列表不返回全文，只返回摘要
                brief = [{k: m[k] for k in ("id", "name", "exam", "source_url",
                                            "char_count", "created") if k in m}
                         for m in mats]
                self.send_json({"materials": brief, "total": len(brief)})
            elif p.startswith("/api/material/"):
                mid = p.rsplit("/", 1)[-1]
                mats = STORE.load(edata.F_MATERIALS, [])
                m = next((x for x in mats if x.get("id") == mid), None)
                self.send_json(m or {"error": "资料不存在"}, 200 if m else 404)
            elif p == "/api/sources/hub":
                prof = STORE.load(edata.F_PROFILE, {})
                self.send_json({"official": core.OFFICIAL_SOURCES,
                                "search": core.RESOURCE_SEARCH,
                                "recommended": core.profile_recommend_sources(prof),
                                "provenance": core.PROVENANCE})
            elif p == "/api/fsrs/status":
                cards = STORE.load(edata.F_CARDS, [])
                self.send_json({"total": len(cards), "due": fsrs.due_count(cards),
                                "algorithm": "FSRS-5 (py-fsrs 官方公式)"})
            elif p == "/api/k12/meta":
                self.send_json(BANK.k12.meta())
            elif p == "/api/k12/topics":
                items, total = BANK.k12.topics(
                    subject=q.get("subject", ""),
                    grade=int(q.get("grade") or 0),
                    keyword=q.get("q", ""),
                    limit=min(200, int(q.get("limit") or 80)),
                    offset=int(q.get("offset") or 0))
                self.send_json({"topics": items, "total": total})
            elif p.startswith("/api/k12/topic/"):
                tid = p.rsplit("/", 1)[-1]
                detail = BANK.k12.topic_detail(tid)
                if detail is None:
                    self.send_json({"error": "知识点不存在"}, 404)
                else:
                    if q.get("graph"):
                        detail["graph"] = BANK.k12.subgraph(
                            tid, up=int(q.get("up") or 3), down=int(q.get("down") or 1))
                    self.send_json(detail)
            elif p.startswith("/api/k12/diagnose/"):
                tid = p.rsplit("/", 1)[-1]
                pack = BANK.k12.diagnose_pack(tid)
                self.send_json(pack or {"error": "知识点不存在"}, 200 if pack else 404)
            elif p == "/api/k12/questions":
                items = BANK.k12.questions(
                    subject=q.get("subject", ""),
                    grade=int(q.get("grade") or 0),
                    topic_id=q.get("topicId", ""),
                    difficulty=int(q.get("difficulty") or 0),
                    qtype=q.get("type", ""),
                    keyword=q.get("q", ""),
                    limit=min(50, int(q.get("limit") or 10)),
                    seed=q.get("seed") or None)
                self.send_json({"questions": items, "total": len(items)})
            elif p == "/api/k12/search":
                self.send_json(BANK.k12.search(q.get("kw", ""),
                                               limit=min(30, int(q.get("limit") or 12))))
            elif p == "/api/market":
                self.send_json(self.market_payload())
            elif p == "/api/open-resources":
                res = _read_json(APP_DIR / "open_resources.json", [])
                group = q.get("group", "")
                if group:
                    res = [r for r in res if r.get("group") == group]
                self.send_json({"resources": res, "total": len(res),
                                "integrated": sum(1 for r in res if r.get("integrated")),
                                "applied": sum(1 for r in res if r.get("applied"))})
            elif p == "/api/open-resources/search":
                query = q.get("q", "")
                live = q.get("live", "1") not in ("0", "false", "no")
                payload = open_resources_search(query, live=live)
                self.send_json(payload)
            elif p == "/api/templates":
                tpls = STORE.load(edata.F_TEMPLATES, [])
                self.send_json({"templates": tpls[::-1], "total": len(tpls)})
            elif p == "/api/report":
                self.handle_report(q)
            elif p == "/api/exam/logs":
                logs = STORE.load(edata.F_EXAMLOG, [])
                if not isinstance(logs, list):
                    logs = []
                log_id = str(q.get("id") or "").strip() if isinstance(q, dict) else ""
                if log_id:
                    found = next((x for x in reversed(logs) if isinstance(x, dict) and x.get("id") == log_id), None)
                    if not found:
                        self.send_json({"error": "模考记录不存在"}, 404)
                        return
                    self.send_json({"log": found})
                    return
                scores = [float(x.get("score") or 0) for x in logs if isinstance(x, dict)]
                briefs = [edata.exam_log_brief(x) for x in reversed(logs) if isinstance(x, dict)][:30]
                self.send_json({
                    "logs": briefs,
                    "total": len(logs),
                    "best": max(scores) if scores else 0,
                    "average": round(sum(scores) / len(scores), 1) if scores else 0,
                })
            elif p == "/api/paper/blueprint":
                # 按当前学段/年级/科目池的真实题型分布，给出一份可直接用的组卷蓝图
                stage = q.get("stage", "")
                subject = q.get("subject", "")
                grade = q.get("grade", "")
                chapter = q.get("chapter", "")
                difficulty = _int(q.get("difficulty"), 0, 0, 3)
                if stage or subject or grade or chapter or difficulty:
                    pool = BANK.query(stage=stage, subject=subject, grade=grade,
                                      chapter=chapter, difficulty=difficulty)
                else:
                    pool = BANK.all_questions()
                self.send_json({"blueprint": epaper.suggest_blueprint(pool),
                                "pool_size": len(pool), "stage": stage, "subject": subject,
                                "grade": grade, "chapter": chapter})
            elif p == "/api/papers":
                papers = STORE.load(edata.F_PAPERS, [])
                self.send_json({"papers": [epaper.paper_brief(x) for x in papers][::-1],
                                "total": len(papers)})
            elif p.startswith("/api/paper/"):
                pid = p.rsplit("/", 1)[-1]
                paper = next((x for x in STORE.load(edata.F_PAPERS, [])
                              if x.get("id") == pid), None)
                if paper is None:
                    self.send_json({"error": "试卷不存在"}, 404)
                elif q.get("render"):
                    self.send_html(epaper.render_paper_html(paper))
                else:
                    self.send_json(paper)
            else:
                self.send_json({"error": "未知接口", "path": p}, 404)
        except Exception as e:
            self.send_json({"error": f"服务端异常：{type(e).__name__}: {e}"}, 500)

    # ---------- POST 路由 ----------
    def handle_api_post(self, p):
        body = self.read_body()
        try:
            if p == "/api/answer":
                self.handle_answer(body)
            elif p == "/api/answer-batch":
                self.handle_answer_batch(body)
            elif p == "/api/mistakes":
                self.handle_add_mistake(body)
            elif p == "/api/mistakes/clear":
                self.handle_clear_mistake(body)
            elif p == "/api/mistakes/update":
                self.handle_update_mistake(body)
            elif p == "/api/mistakes/delete":
                mid = body.get("id", "")
                items = [m for m in STORE.load(edata.F_MISTAKES, []) if m.get("id") != mid]
                STORE.save(edata.F_MISTAKES, items)
                self.send_json({"ok": True})
            elif p == "/api/review/submit":
                self.handle_submit_review(body)
            elif p == "/api/knowledge":
                self.handle_add_knowledge(body)
            elif p == "/api/plan":
                self.handle_generate_plan(body)
            elif p == "/api/checkin":
                self.handle_checkin(body)
            elif p == "/api/notes":
                self.handle_add_note(body)
            elif p == "/api/notes/delete":
                nid = body.get("id", "")
                notes = [n for n in STORE.load(edata.F_NOTES, []) if n.get("id") != nid]
                STORE.save(edata.F_NOTES, notes)
                self.send_json({"ok": True})
            elif p == "/api/ai/chat":
                self.handle_ai_chat(body)
            elif p == "/api/ai/config":
                self.handle_save_llm_config(body)
            elif p == "/api/ai/generate":
                self.handle_generate_from_text(body)
            elif p == "/api/ai/explain":
                self.handle_ai_explain(body)
            elif p == "/api/ai/analyze-material":
                self.handle_analyze_material(body)
            elif p == "/api/sources":
                self.handle_add_source(body)
            elif p == "/api/sources/delete":
                sid = body.get("id", "")
                items = [s for s in STORE.load(edata.F_SOURCES, []) if s.get("id") != sid]
                STORE.save(edata.F_SOURCES, items)
                self.send_json({"ok": True})
            elif p == "/api/pan-search":
                self.handle_pan_favorite(body)
            elif p == "/api/generate-tool":
                self.handle_generate_tool(body)
            elif p == "/api/questions/import":
                self.handle_import_questions(body)
            elif p == "/api/ai/generate-paper":
                self.handle_ai_generate_paper(body)
            elif p == "/api/paper/assemble":
                self.handle_paper_assemble(body)
            elif p == "/api/papers":
                self.handle_save_paper(body)
            elif p == "/api/paper/render":
                self.handle_paper_render(body)
            elif p == "/api/paper/recognize-template":
                self.handle_recognize_template(body)
            elif p == "/api/paper/reconstruct":
                self.handle_paper_reconstruct(body)
            elif p == "/api/templates":
                self.handle_save_template(body)
            elif p == "/api/templates/delete":
                tid = str(body.get("id") or "").strip()
                tpls = STORE.load(edata.F_TEMPLATES, [])
                left = [x for x in tpls if x.get("id") != tid]
                STORE.save(edata.F_TEMPLATES, left)
                self.send_json({"ok": True, "deleted": len(tpls) - len(left)})
            elif p == "/api/paper/from-template":
                self.handle_paper_from_template(body)
            elif p == "/api/ai/grade":
                self.handle_ai_grade(body)
            elif p == "/api/ai/search-solve":
                self.handle_search_solve(body)
            elif p == "/api/ai/knowledge-review":
                self.handle_knowledge_review(body)
            elif p == "/api/ai/variant":
                self.handle_variant(body)
            elif p == "/api/profile":
                self.handle_save_profile(body)
            elif p == "/api/analyze-file":
                # 前端已提取好文本，这里做分段预览与字数统计（不落库，供校对页显示）
                text = str(body.get("text") or "").strip()
                mat = core.make_material(str(body.get("filename") or "文件"), text)
                self.send_json({"ok": True, "char_count": mat["char_count"],
                                "passages": len(mat["passages"]),
                                "preview": [p["text"][:60] for p in mat["passages"][:5]]})
            elif p == "/api/materials":
                self.handle_add_material(body)
            elif p.endswith("/generate") and p.startswith("/api/material/"):
                mid = p[len("/api/material/"):-len("/generate")]
                self.handle_material_generate(mid, body)
            elif p == "/api/reset":
                self.handle_reset(body)
            else:
                self.send_json({"error": "未知接口", "path": p}, 404)
        except Exception as e:
            self.send_json({"error": f"服务端异常：{type(e).__name__}: {e}"}, 500)

    def handle_api_delete(self, p):
        try:
            if p.startswith("/api/question/"):
                qid = p.rsplit("/", 1)[-1]
                n = BANK.delete_user_question(qid)
                self.send_json({"ok": True, "deleted": n}, 200 if n else 404)
            elif p.startswith("/api/notes/"):
                nid = p.rsplit("/", 1)[-1]
                notes = [n for n in STORE.load(edata.F_NOTES, []) if n.get("id") != nid]
                STORE.save(edata.F_NOTES, notes)
                self.send_json({"ok": True})
            elif p.startswith("/api/material/"):
                mid = p.rsplit("/", 1)[-1]
                mats = STORE.load(edata.F_MATERIALS, [])
                left = [m for m in mats if m.get("id") != mid]
                STORE.save(edata.F_MATERIALS, left)
                self.send_json({"ok": True, "deleted": len(mats) - len(left)})
            else:
                self.send_json({"error": "未知接口"}, 404)
        except Exception as e:
            self.send_json({"error": f"服务端异常：{e}"}, 500)

    # ---------- 各接口实现 ----------
    def handle_status(self):
        self.send_json({
            "initialized": True,
            "version": VERSION,
            "total_questions": len(BANK.all_questions()),
            "builtin_questions": BANK.builtin_count(),
            "user_questions": len(BANK.user_questions()),
            "total_mistakes": len(STORE.load(edata.F_MISTAKES, [])),
            "total_knowledge": len(STORE.load(edata.F_KNOWLEDGE, {})),
            "due_today": len(due_cards()),
            "stats": STORE.load(edata.F_STATS),
            # 不触发网络探测：内置 Kilo 匿名通道始终作为兜底候选，冷启动也不会阻塞首页。
            "ai_ready": True,
        })

    def handle_questions(self, q):
        count = _int(q.get("count"), 1, 1, 200)
        filters = {
            "stage": q.get("stage", ""),
            "grade": q.get("grade", ""),
            "chapter": q.get("chapter", ""),
            "subject": q.get("subject", ""),
            "qtype": q.get("type", ""),
            "knowledge": q.get("knowledge", ""),
            "difficulty": _int(q.get("difficulty"), 0, 0, 3),
            "keyword": q.get("keyword", ""),
            "source_filter": q.get("source", ""),
        }
        mode = q.get("mode", "random")
        if mode == "mistakes":
            items = [m for m in STORE.load(edata.F_MISTAKES, []) if m.get("status") != "已消灭"]
            out = []
            for m in items:
                full = BANK.get(m.get("qid", ""))
                if full:
                    out.append(full)
                else:
                    out.append(eqbank.normalize(m, "mistake"))
            out = [o for o in out if o]
            self.send_json({"questions": out[:count], "total": len(out), "mode": "mistakes"})
            return
        if mode == "weak":
            k = STORE.load(edata.F_KNOWLEDGE, {})
            weak = [s for s, v in k.items() if isinstance(v, dict) and v.get("prob", 0) < 0.6]
            pool = []
            for s in weak:
                pool.extend(BANK.query(subject=s, **{k2: v2 for k2, v2 in filters.items()
                                                     if k2 not in ("subject",) and v2}))
            if not pool:
                pool = BANK.query(**filters)
            random.shuffle(pool)
            self.send_json({"questions": pool[:count], "total": len(pool), "mode": "weak",
                            "weak_subjects": weak})
            return

        if mode == "interleave":
            # 交错练习（Rohrer & Taylor, 2007）：保留学段/年级/科目/难度，忽略章节与单一知识点，
            # 把不同章节/知识点的题轮流混合抽取，训练「先判断考什么，再解题」的能力。
            broad = {k: v for k, v in filters.items() if k not in ("chapter", "knowledge")}
            pool = BANK.query(**broad)
            if not pool:
                pool = BANK.query(stage=filters.get("stage", ""), grade=filters.get("grade", ""),
                                  subject=filters.get("subject", ""), qtype=filters.get("qtype", ""),
                                  difficulty=filters.get("difficulty", 0))
            if not pool:
                self.send_json({"questions": [], "total": 0, "matched": 0, "mode": "interleave",
                                "hint": "当前范围没有可交错的题，试试换一个学段或科目"})
                return
            picked, mixed = pick_interleaved(pool, count)
            self.send_json({"questions": picked, "total": len(picked), "matched": len(pool),
                            "mode": "interleave", "chapters_mixed": mixed})
            return

        pool = BANK.query(**filters)
        if not pool:
            self.send_json({"questions": [], "total": 0, "matched": 0,
                             "hint": "没有符合条件的题目，试试放宽筛选或导入自己的题目"})
            return
        picked = _pick_without_repeat(pool, count)
        self.send_json({"questions": picked, "total": len(picked), "matched": len(pool)})

    def handle_answer(self, body):
        qid = str(body.get("id") or body.get("qid") or "").strip()
        q = BANK.get(qid) if qid else None
        if q is None:
            # 允许前端直接带完整题目（例如 AI 生成的临时题）
            q = eqbank.normalize({
                "id": qid or edata.uid("tmp"),
                "question": body.get("question", ""),
                "options": body.get("options", []),
                "answer": body.get("correct_answer", ""),
                "explanation": body.get("explanation", ""),
                "subject": body.get("subject", ""),
                "knowledge": body.get("knowledge", ""),
                "stage": body.get("stage", ""),
            }, "tmp")
        if not q or not q.get("question"):
            self.send_json({"error": "题目不存在或已删除"}, 404)
            return
        correct_answer = str(q.get("answer") or "").strip()
        chosen, is_correct = _grade_answer(q, body.get("answer"))
        if is_correct is None:
            self.send_json({"error": "本题未设置标准答案，请自评后手动记入错题本",
                            "self_grade": True}, 200)
            return
        reason = str(body.get("reason") or "").strip()
        record_answer(q.get("subject", ""), q.get("knowledge", ""), is_correct, q.get("stage", ""))
        if not is_correct:
            record_mistake(q, chosen, reason)
            enqueue_card(q)
        stats = build_stats()
        self.send_json({"ok": True, "correct": is_correct, "answer": correct_answer,
                        "explanation": q.get("explanation", ""),
                        "knowledge": q.get("knowledge", ""), "stats": stats})

    def handle_answer_batch(self, body):
        """整卷回传成绩：模拟考试 / 离线刷题工具。"""
        items = body.get("answers") or []
        if not isinstance(items, list) or not items:
            self.send_json({"error": "answers 为空"}, 400)
            return
        right = 0
        recorded = 0
        results = []
        details = []
        for it in items[:150]:
            if not isinstance(it, dict):
                continue
            qid = str(it.get("id") or "").strip()
            q = BANK.get(qid)
            if not q:
                continue
            raw_answer = str(it.get("answer") or "").strip()
            base_detail = {
                "id": qid,
                "answered": bool(raw_answer),
                "question": q.get("question", ""),
                "options": q.get("options", []) if isinstance(q.get("options"), list) else [],
                "answer": q.get("answer", ""),
                "explanation": q.get("explanation", ""),
                "subject": q.get("subject", ""),
                "knowledge": q.get("knowledge", ""),
                "chapter": q.get("chapter", ""),
                "difficulty": q.get("difficulty", 0),
                "type": q.get("type", ""),
                "stage": q.get("stage", ""),
                "has_answer": bool(str(q.get("answer") or "").strip()),
            }
            if not raw_answer:   # 未作答：不计分、不记错题、不污染统计；考试报告里按空白/失分统计
                results.append({"id": qid, "correct": None})
                details.append({**base_detail, "correct": None, "user_answer": ""})
                continue
            chosen, ok = _grade_answer(q, raw_answer)
            if ok is None:      # 无标准答案：跳过计分，不误判为错题
                results.append({"id": qid, "correct": None})
                details.append({**base_detail, "has_answer": False, "correct": None,
                                "user_answer": chosen if chosen is not None else raw_answer})
                continue
            recorded += 1
            results.append({"id": qid, "correct": bool(ok)})
            details.append({**base_detail, "correct": bool(ok),
                            "user_answer": chosen if chosen is not None else raw_answer})
            if ok:
                right += 1
            else:
                record_mistake(q, chosen, str(it.get("reason") or "未分类"))
                enqueue_card(q)
            record_answer(q.get("subject", ""), q.get("knowledge", ""), ok, q.get("stage", ""))
        payload = {"ok": True, "recorded": recorded, "correct": right,
                   "results": results, "stats": build_stats()}
        exam_meta = body.get("exam")
        if isinstance(exam_meta, dict):
            logs = STORE.load(edata.F_EXAMLOG, [])
            if not isinstance(logs, list):
                logs = []
            prev = logs[-1] if logs else None
            log = edata.build_exam_log(details, exam_meta, previous=prev)
            logs.append(log)
            STORE.save(edata.F_EXAMLOG, logs[-80:])
            payload["exam_log"] = log
            payload["comparison"] = log.get("comparison", {})
        self.send_json(payload)

    def handle_add_mistake(self, body):
        item = {
            "id": edata.uid("m"),
            "qid": body.get("id", ""),
            "stage": body.get("stage", ""),
            "subject": body.get("subject", ""),
            "knowledge": body.get("knowledge", ""),
            "question": body.get("question", ""),
            "options": body.get("options", []),
            "answer": body.get("answer", ""),
            "correct_answer": body.get("correct_answer", ""),
            "explanation": body.get("explanation", ""),
            "reason": body.get("reason", "未分类"),
            "status": "待复习",
            "count": 1,
            "created": edata.now_iso(),
        }
        if not item["question"]:
            self.send_json({"error": "question 必填"}, 400)
            return
        items = STORE.load(edata.F_MISTAKES, [])
        items.append(item)
        STORE.save(edata.F_MISTAKES, items)
        self.send_json({"ok": True, "id": item["id"]})

    def handle_clear_mistake(self, body):
        mid = body.get("id", "")
        qid = body.get("qid", "")
        def mutate(items):
            for m in items:
                if (mid and m.get("id") == mid) or (qid and m.get("qid") == qid):
                    m["status"] = "已消灭"
                    m["cleared_at"] = edata.now_iso()
            return items
        STORE.mutate(edata.F_MISTAKES, mutate)
        self.send_json({"ok": True, "stats": build_stats()})

    def handle_update_mistake(self, body):
        """错题本增强：修改错因/笔记/状态（待复习 ↔ 已消灭），或调整掌握程度。"""
        mid = str(body.get("id") or "").strip()
        qid = str(body.get("qid") or "").strip()
        if not mid and not qid:
            self.send_json({"error": "id 或 qid 必填"}, 400)
            return
        updated = []

        def mutate(items):
            for m in items:
                if (mid and m.get("id") == mid) or (qid and m.get("qid") == qid):
                    if "reason" in body:
                        m["reason"] = str(body.get("reason") or "未分类")[:40]
                    if "note" in body:
                        m["note"] = str(body.get("note") or "")[:1000]
                    if "status" in body and body["status"] in ("待复习", "已消灭"):
                        m["status"] = body["status"]
                        if body["status"] == "已消灭":
                            m["cleared_at"] = edata.now_iso()
                        else:
                            m.pop("cleared_at", None)
                    if body.get("master") is True:
                        m["status"] = "已消灭"
                        m["cleared_at"] = edata.now_iso()
                    m["updated"] = edata.now_iso()
                    updated.append(m)
            return items

        STORE.mutate(edata.F_MISTAKES, mutate)
        if not updated:
            self.send_json({"error": "错题不存在"}, 404)
            return
        self.send_json({"ok": True, "mistake": updated[-1], "stats": build_stats()})

    def handle_submit_review(self, body):
        """复习提交：FSRS-5 调度（旧 quality 0-5 兼容映射到 1-4 评级）。"""
        cid = body.get("id", "")
        try:
            quality = max(0, min(5, int(body.get("quality", 3))))
        except (TypeError, ValueError):
            quality = 3
        rating = body.get("rating")
        if rating is not None:
            try:
                rating = max(1, min(4, int(rating)))
            except (TypeError, ValueError):
                rating = fsrs.GOOD
        else:
            # quality 0-1→忘记, 2→吃力, 3→良好, 4-5→轻松
            rating = fsrs.AGAIN if quality <= 1 else fsrs.HARD if quality == 2 \
                else fsrs.EASY if quality >= 4 else fsrs.GOOD
        cards = STORE.load(edata.F_CARDS, [])
        idx = next((i for i, c in enumerate(cards) if c.get("id") == cid), None)
        if idx is None:
            self.send_json({"error": "卡片不存在"}, 404)
            return
        cards[idx] = fsrs.review(cards[idx], rating)
        cards[idx]["mastered"] = cards[idx]["reps"] >= 4 and cards[idx].get("stability", 0) >= 21
        STORE.save(edata.F_CARDS, cards)
        self.send_json({"ok": True, "card": cards[idx], "algorithm": "FSRS-5"})

    def handle_add_knowledge(self, body):
        subject = str(body.get("subject") or "").strip()
        if not subject:
            self.send_json({"error": "subject 必填"}, 400)
            return
        def mutate(k):
            entry = k.setdefault(subject, {"prob": 0.2, "mastered": False})
            if body.get("notes"):
                entry["notes"] = body["notes"]
            if body.get("prob") is not None:
                try:
                    entry["prob"] = max(0.0, min(1.0, float(body["prob"])))
                    entry["mastered"] = entry["prob"] >= 0.8
                except (TypeError, ValueError):
                    pass
            return k
        STORE.mutate(edata.F_KNOWLEDGE, mutate)
        self.send_json({"ok": True, "knowledge": STORE.load(edata.F_KNOWLEDGE, {})})

    def handle_generate_plan(self, body):
        plan, err = generate_plan(body)
        if err:
            self.send_json({"error": err}, 400)
            return
        self.send_json({"ok": True, "plan": plan})

    def handle_checkin(self, body):
        day = edata.today()
        note = str(body.get("note") or "").strip()[:200]
        minutes = _int(body.get("minutes"), 0, 0, 1440)
        def mutate(items):
            for it in items:
                if it.get("date") == day:
                    it["note"] = note or it.get("note", "")
                    it["minutes"] = it.get("minutes", 0) + minutes
                    return items
            items.append({"date": day, "note": note, "minutes": minutes,
                          "answered": STORE.load(edata.F_STATS, {}).get("total", 0),
                          "created": edata.now_iso()})
            return items
        STORE.mutate(edata.F_CHECKIN, mutate)
        self.send_json({"ok": True, "days": STORE.load(edata.F_CHECKIN, []),
                        "streak": calc_streak()})

    def handle_add_note(self, body):
        text = str(body.get("text") or "").strip()
        if not text:
            self.send_json({"error": "text 必填"}, 400)
            return
        item = {"id": edata.uid("n"), "text": text[:4000],
                "subject": str(body.get("subject") or "").strip(),
                "created": edata.now_iso()}
        notes = STORE.load(edata.F_NOTES, [])
        notes.append(item)
        STORE.save(edata.F_NOTES, notes)
        self.send_json({"ok": True, "note": item})

    def handle_providers(self):
        providers = provider_chain()
        active = active_provider()
        self.send_json({
            "providers": [{k: v for k, v in p.items() if k != "key"} for p in providers],
            "active": active["id"] if active else None,
            "ready": active is not None,
            "hint": ("已找到可用模型，AI 功能开箱即用" if active
                     else "未检测到可用模型，请检查网络或在设置中填写自定义服务"),
        })

    def handle_ai_test(self, q):
        pid = q.get("provider", "")
        chain = provider_chain()
        target = next((p for p in chain if p["id"] == pid), None) if pid else active_provider()
        if not target:
            self.send_json({"ok": False, "error": "没有可测试的模型，请先选择一路"})
            return
        ok, models, err = ellm.probe_models(target["base_url"], target.get("key", ""))
        self.send_json({"ok": ok, "provider": target["id"], "label": target["label"],
                        "models": models[:40], "count": len(models), "error": err})

    def handle_save_llm_config(self, body):
        cfg = llm_config()
        for k in ("base_url", "model", "preferred"):
            if k in body:
                cfg[k] = str(body[k]).strip()
        if body.get("api_key"):
            cfg["api_key"] = str(body["api_key"]).strip()
        if "auto" in body:
            cfg["auto"] = bool(body["auto"])
        cfg["updated"] = edata.now_iso()
        STORE.save(edata.F_LLM, cfg)
        invalidate_provider_cache()
        # Avoid blocking the settings save on external provider probes; the client
        # refreshes the full provider list asynchronously right after saving.
        pref = str(cfg.get("preferred") or "").strip()
        labels = {"custom": "自定义服务", "kilo": "Kilo 免费网关（推荐）",
                  "anon": "Pollinations 匿名池（备用）",
                  "ofm-forward": "本机免费模型（本地转发）",
                  "ofm-standalone": "本机免费模型（独立服务）"}
        active_id = pref if pref in labels else ("custom" if cfg.get("base_url") and not pref else None)
        self.send_json({"ok": True, "saved": True,
                        "active": active_id,
                        "label": labels.get(active_id, "") if active_id else ""})

    def handle_ai_chat(self, body):
        messages = body.get("messages") or []
        if not isinstance(messages, list) or not messages:
            self.send_json({"error": "消息为空"}, 400)
            return
        clean = [{"role": m.get("role", "user"), "content": str(m.get("content", ""))[:8000]}
                 for m in messages if isinstance(m, dict) and m.get("content")]
        if not clean:
            self.send_json({"error": "消息内容为空"}, 400)
            return
        system = {"role": "system", "content": SYSTEM_PROMPT}
        chain = provider_chain()
        pid = body.get("provider")
        if pid:
            chain = sorted(chain, key=lambda p: 0 if p["id"] == pid else 1)
        ok, text, used, errs = ellm.chat_chain(chain, [system] + clean[-12:],
                                               temperature=float(body.get("temperature", 0.7)))
        if not ok:
            self.send_json({"error": "所有模型都调用失败：" + "；".join(errs[-3:])
                            if errs else "未找到可用模型，请在设置中添加服务",
                            "detail": errs}, 502)
            return
        self.send_json({"ok": True, "content": text, "provider": used,
                        "fallbacks": len(errs)})

    def handle_ai_explain(self, body):
        """AI 讲解 / 题目复核：按风格生成针对性讲解，不再只给泛泛解题思路。"""
        q = str(body.get("question") or "").strip()
        if not q:
            self.send_json({"error": "question 必填"}, 400)
            return
        style = str(body.get("style") or "brief").strip().lower()
        options = body.get("options") if isinstance(body.get("options"), list) else []
        answer = str(body.get("answer") or "").strip()
        explanation = str(body.get("explanation") or "").strip()
        user_answer = str(body.get("user_answer") or "").strip()
        subject = str(body.get("subject") or "").strip()[:40]
        ctx = f"题目：{q[:1800]}"
        if options:
            ctx += "\n选项：" + "；".join(str(x)[:300] for x in options[:8])
        if subject:
            ctx += f"\n科目：{subject}"
        if answer:
            ctx += f"\n标准答案：{answer[:300]}"
        if explanation:
            ctx += f"\n标准解析（仅供参考，如发现错误请指出）：{explanation[:900]}"
        if user_answer:
            ctx += f"\n学生这次选的答案：{user_answer[:200]}"
        styles = {
            "brief": "请用中文简明讲解这道题（不超过 320 字）：先给答案结论，再分点说清关键步骤和易错点，最后用一句话总结方法。",
            "basic": "请面向基础薄弱的学生讲解这道题（不超过 450 字）：先用生活化比喻或最简单的话讲清题目涉及的概念，再列出每一步，不要跳步，不要用没解释过的术语。",
            "step": "请分步骤详细讲解这道题（不超过 500 字）：用 1. 2. 3. 编号，每一步写出依据（公式/定理/题干关键词）和容易出错的地方，最后检查答案。",
            "wrong": ("请只针对学生的错误答案讲解（不超过 350 字）：先指出他的答案错在哪一步/哪个概念，再给出正确思路，最后提醒下次遇到同类题如何避免，不要泛泛而谈。"
                     if user_answer else "请讲解这道题最容易掉进的 2 个错误思路（不超过 350 字）：说明错误原因、正确思路和下次如何避免。"),
            "verify": ("你是一名严谨的教研员，请复核这道题（不超过 350 字）：检查题干是否完整、选项是否有歧义、标准答案和解析是否正确一致。"
                       "请明确输出「结论：题目无误」或「结论：可能有问题」，并逐条说明理由；如果没有标准答案，请自己推导答案并指出可能性。"),
        }
        instruction = styles.get(style, styles["brief"])
        ok, text, used, errs = ellm.chat_chain(provider_chain(), [{"role": "user", "content": instruction + "\n\n" + ctx[:4200]}],
                                               temperature=0.35 if style != "verify" else 0.15, timeout=150)
        if not ok:
            self.send_json({"error": "讲解失败：" + "；".join(errs[-2:])}, 502)
            return
        self.send_json({"ok": True, "content": text, "provider": used, "style": style})

    def handle_analyze_material(self, body):
        text = str(body.get("text") or "").strip()
        if len(text) < 20:
            self.send_json({"error": "资料太短（至少 20 字）"}, 400)
            return
        prompt = (
            "你是备考辅导老师。请把下面资料拆解成结构化知识点清单，输出 JSON 数组，"
            "每个元素形如 {\"knowledge\":\"知识点名称\",\"points\":[\"要点1\",\"要点2\"],"
            "\"exam\":\"可能考法\"}。只输出 JSON，不要额外文字。控制在 12 个知识点以内。\n\n资料：\n"
            + text[:9000]
        )
        ok, raw, used, errs = ellm.chat_chain(provider_chain(),
                                              [{"role": "user", "content": prompt}],
                                              temperature=0.3, timeout=180)
        if not ok:
            self.send_json({"error": "解析失败：" + "；".join(errs[-2:])}, 502)
            return
        points = _parse_json_array(raw)
        self.send_json({"ok": True, "points": points, "raw": raw if not points else "",
                        "provider": used})

    def handle_generate_from_text(self, body):
        text = str(body.get("text") or "").strip()
        if len(text) < 10:
            self.send_json({"error": "资料文本太短，请粘贴知识点、考纲或真题内容"}, 400)
            return
        count = _int(body.get("count"), 10, 1, 50)
        subject = str(body.get("subject") or "综合").strip()
        title = str(body.get("title") or f"{subject}模拟卷").strip()
        qtype = str(body.get("type") or "单选题").strip()
        grade_label = str(body.get("grade_label") or "").strip()
        level = f"面向{grade_label}学生，" if grade_label else ""
        prompt = (
            f"你是出题老师。根据以下学习资料，生成 {count} 道「{subject}」{qtype}，{level}由易到难。"
            "要求：题干完整自洽，不依赖外部图表；每题 4 个选项，分别以 \"A. \" \"B. \" \"C. \" \"D. \" 开头；"
            "答案唯一且正确，解析要写清推导。"
            "严格输出 JSON 数组，每个元素含 question/options(字符串数组)/answer(单个字母)/"
            "explanation/knowledge，不要任何额外文字或代码块标记。\n\n"
            "学习资料：\n" + text[:9000]
        )
        ok, raw, used, errs = ellm.chat_chain(
            provider_chain(), [{"role": "user", "content": prompt}],
            temperature=0.4, timeout=240,
            max_tokens=min(16000, 600 + count * 420))
        if not ok:
            self.send_json({"error": "出题失败：" + "；".join(errs[-3:])}, 502)
            return
        questions = _parse_questions(raw)
        if not questions:
            self.send_json({"error": "模型返回的内容无法解析成题目，请减少资料长度或降低题量后重试",
                            "raw": raw[:1500]}, 502)
            return
        for i, q in enumerate(questions):
            q.setdefault("id", f"ai_{abs(hash((title, i, q['question']))) % 10**8}")
            q["subject"] = q.get("subject") or subject
            q["stage"] = body.get("stage") or subject
        html = eqiz.make_quiz_html(title, subject, questions)
        self.send_json({"ok": True, "title": title, "subject": subject,
                        "count": len(questions), "questions": questions,
                        "html": html, "provider": used})

    def handle_generate_tool(self, body):
        title = str(body.get("title") or "模拟试卷").strip()
        subject = str(body.get("subject") or "综合").strip()
        questions = body.get("questions") or []
        if not isinstance(questions, list) or not questions:
            self.send_json({"error": "题目列表为空"}, 400)
            return
        clean = []
        for q in questions:
            n = eqbank.normalize(q, "manual")
            if n and n["is_choice"]:
                clean.append(n)
        if not clean:
            self.send_json({"error": "没有有效题目：每题都需要题干、4 个选项和正确选项字母"}, 400)
            return
        html = eqiz.make_quiz_html(title, subject, clean)
        self.send_json({"ok": True, "title": title, "subject": subject,
                        "count": len(clean), "html": html})

    def handle_import_questions(self, body):
        items = body.get("questions") or []
        source = "ai" if body.get("source") == "ai" else "custom"
        if not isinstance(items, list) or not items:
            self.send_json({"error": "questions 为空"}, 400)
            return
        added, skipped = BANK.add_user_questions(items, source)
        self.send_json({"ok": True, "added": added, "skipped": skipped,
                        "total": len(BANK.all_questions())})

    def handle_ai_generate_paper(self, body):
        """AI 按蓝图生成整份试卷，返回 sections（未落库），供前端预览/保存。"""
        title = str(body.get("title") or "AI 生成试卷").strip()
        subject = str(body.get("subject") or "综合").strip()
        stage = str(body.get("stage") or "通用").strip()
        grade_label = str(body.get("grade_label") or body.get("grade") or "").strip()
        duration = _int(body.get("duration"), 90, 20, 300)
        blueprint = epaper.normalize_blueprint(body.get("blueprint"), stage)
        knowledge = str(body.get("knowledge") or "").strip()
        difficulty = str(body.get("difficulty") or "中").strip()
        prompt_stage = f"{stage}{grade_label}" if grade_label else stage
        prompt_parts = []
        for sec in blueprint:
            prompt_parts.append(epaper.ai_section_prompt(sec, subject, prompt_stage,
                                                         knowledge, difficulty))
        prompt = "\n\n".join(prompt_parts)
        prompt += "\n\n全部输出为一个 JSON 对象，形如 {\"sections\":[{\"section\":...,\"type\":...,\"questions\":[...]}]}。不要代码块标记。"
        ok, raw, used, errs = ellm.chat_chain(
            provider_chain(), [{"role": "user", "content": prompt}],
            temperature=0.4, timeout=240,
            max_tokens=min(20000, 1200 + sum(s["count"] for s in blueprint) * 500))
        if not ok:
            self.send_json({"error": "AI 组卷失败：" + "；".join(errs[-3:])}, 502)
            return
        raw = raw.replace("```json", "").replace("```", "").strip()
        m = re.search(r"\{.*\}", raw, flags=re.S)
        try:
            data = json.loads(m.group(0) if m else raw)
        except json.JSONDecodeError:
            self.send_json({"error": "模型返回无法解析为试卷 JSON，请减少题量或更换模型后重试",
                            "raw": raw[:1500]}, 502)
            return
        sections = []
        for s in data.get("sections", []):
            qs = epaper.parse_ai_questions(json.dumps(s.get("questions", [])))
            if qs:
                sections.append({"section": str(s.get("section") or "大题"),
                                 "type": str(s.get("type") or "选择题"),
                                 "score": max(1, min(60, int(s.get("score") or 3))),
                                 "questions": qs})
        if not sections:
            self.send_json({"error": "AI 未产出可用试卷，请重试", "raw": raw[:1500]}, 502)
            return
        meta = {"title": title, "subject": subject, "stage": stage,
                "grade": grade_label,
                "duration": duration, "created": edata.now_iso(),
                "source": "AI 生成 ⚠️", "show_source": True,
                "include_answers": bool(body.get("include_answers", True)),
                "answer_card": bool(body.get("answer_card", True)),
                "seal_line": bool(body.get("seal_line", True)),
                "school": str(body.get("school") or "").strip()}
        paper = {"id": epaper.make_paper_id(), "meta": meta, "sections": sections}
        self.send_json({"ok": True, "paper": paper, "provider": used,
                        "count": sum(len(s["questions"]) for s in sections),
                        "score": sum(q.get("score", 0) for s in sections
                                     for q in s["questions"])})

    def handle_paper_assemble(self, body):
        """从题库（含 K12）按蓝图抽题组卷，不落库。"""
        title = str(body.get("title") or "题库抽取试卷").strip()
        subject = str(body.get("subject") or "").strip()
        stage = str(body.get("stage") or "").strip()
        grade_spec = str(body.get("grade") or "").strip()
        seed = body.get("seed") or None
        blueprint = epaper.normalize_blueprint(body.get("blueprint"), stage or "通用")
        chapter = str(body.get("chapter") or "").strip()
        knowledge = str(body.get("knowledge") or "").strip()
        difficulty = _int(body.get("difficulty"), 0, 0, 3)
        pool = BANK.all_questions()
        if subject:
            pool = [q for q in pool if q["subject"] == subject]
        if stage:
            pool = [q for q in pool if q["stage"] == stage]
        if grade_spec:
            pool = [q for q in pool if eqbank.grade_matches(q.get("grade"), grade_spec)]
        if chapter:
            pool = [q for q in pool if chapter == q.get("chapter", "") or chapter in q.get("chapter", "")]
        if knowledge:
            pool = [q for q in pool if knowledge in q.get("knowledge", "")]
        if difficulty:
            pool = [q for q in pool if q.get("difficulty") == difficulty]
        sections, missing = epaper.assemble_from_bank(blueprint, pool, seed=seed)
        meta = {"title": title, "subject": subject or "混合科目", "stage": stage or "混合学段",
                "grade": str(body.get("grade_label") or grade_spec or ""),
                "duration": _int(body.get("duration"), 90, 20, 300),
                "created": edata.now_iso(), "source": "题库抽取",
                "show_source": True, "include_answers": True,
                "answer_card": True, "seal_line": True}
        paper = {"id": epaper.make_paper_id(), "meta": meta, "sections": sections}
        self.send_json({"ok": True, "paper": paper, "count":
                        sum(len(s["questions"]) for s in sections),
                        "score": sum(q.get("score", 0) for s in sections
                                     for q in s["questions"]),
                        "missing": missing})

    def handle_save_paper(self, body):
        """把生成/组装好的试卷落库（元数据 + HTML）。"""
        paper = body.get("paper") or body
        if not paper or not paper.get("sections"):
            self.send_json({"error": "试卷内容为空"}, 400)
            return
        pid = paper.get("id") or epaper.make_paper_id()
        paper["id"] = pid
        html = epaper.render_paper_html(paper)
        paper["html"] = html
        paper["saved_at"] = edata.now_iso()
        papers = STORE.load(edata.F_PAPERS, [])
        papers = [p for p in papers if p.get("id") != pid]
        papers.append(paper)
        STORE.save(edata.F_PAPERS, papers)
        self.send_json({"ok": True, "id": pid,
                        "count": sum(len(s["questions"]) for s in paper["sections"]),
                        "score": sum(q.get("score", 0) for s in paper["sections"]
                                     for q in s["questions"])})

    # ---------- 试卷模板识别 / 保存 / 复用 ----------
    def handle_recognize_template(self, body):
        """原卷文字 → 提取版式模板。隐私：text 只用于本次识别，不写入模板/磁盘。"""
        text = str(body.get("text") or "").strip()
        if len(text) < 30:
            self.send_json({"error": "原卷内容太短（至少 30 字），请上传完整试卷或先在校对区补齐文字"}, 400)
            return
        engine = str(body.get("engine") or "ai").strip().lower()
        warnings = []
        used = "rule"
        tpl = None
        if engine == "rule":
            parsed = epaper.parse_paper_text(text)
            if parsed:
                tpl = parsed["template"]
                warnings = parsed.get("warnings") or []
            else:
                self.send_json({"error": "本地规则未能识别出大题/题号，请检查原文格式，或切换「AI 智能」引擎"}, 400)
                return
        else:
            ok, raw, used_ai, errs = ellm.chat_chain(
                provider_chain(), [{"role": "user", "content": epaper.template_prompt(text)}],
                temperature=0.2, timeout=180)
            if ok:
                tpl = epaper.parse_template(raw)
                if tpl:
                    used = used_ai
            if not tpl:
                parsed = epaper.parse_paper_text(text)
                if parsed:
                    tpl = parsed["template"]
                    warnings = parsed.get("warnings") or []
                    warnings.append("AI 暂不可用，已用本地规则识别，请重点校对大题与分值")
                    used = "rule(兜底)"
                else:
                    msg = "模板识别失败：" + ("；".join(errs[-2:]) if not ok else "无法解析卷面结构")
                    self.send_json({"error": msg, "raw": raw[:800] if ok else ""}, 502)
                    return
        if not tpl.get("stage"):
            head = text[:120]
            for kw, st in (("小学", "小学"), ("初中", "初中"), ("七年级", "初中"), ("八年级", "初中"),
                           ("九年级", "初中"), ("中考", "初中"), ("高中", "高中"), ("高一", "高中"),
                           ("高二", "高中"), ("高三", "高中"), ("高考", "高中")):
                if kw in head:
                    tpl["stage"] = st
                    break
        tpl["id"] = f"tpl_{int(time.time() * 1000)}"
        tpl["name"] = str(body.get("name") or "").strip() or (tpl.get("title_example") or tpl.get("title_style") or "识别的试卷模板")[:30]
        tpl["created"] = edata.now_iso()
        tpl["provider"] = used
        tpl = epaper.sanitize_template(tpl)
        self.send_json({"ok": True, "template": tpl, "engine": used, "warnings": warnings,
                        "privacy": "原卷文字仅用于本次识别，未保存"})

    def handle_paper_reconstruct(self, body):
        """原卷文字 → 保留原题的规范可打印试卷（AI 优先，失败自动退回本地规则；原文不保存）。"""
        text = str(body.get("text") or "").strip()
        if len(text) < 30:
            self.send_json({"error": "原卷内容太短（至少 30 字），请上传完整试卷或先在校对区补齐文字"}, 400)
            return
        engine = str(body.get("engine") or "ai").strip().lower()
        overrides = {k: str(body.get(k) or "").strip() for k in ("title", "subject", "stage")}
        warnings = []
        provider = "rule"
        paper = None
        if engine != "rule":
            ok, raw, used, errs = ellm.chat_chain(
                provider_chain(), [{"role": "user", "content": epaper.reconstruct_prompt(text)}],
                temperature=0.1, timeout=240, max_tokens=18000)
            if ok:
                paper = epaper.parse_reconstructed(raw, text)
                if paper and 'meta' in paper:
                    provider = used if "AI" in str(paper.get("meta", {}).get("source", "")) else "rule"
            if not paper:
                warnings.append("AI 未返回可用结构，已用本地规则还原，请在打印前逐题校对")
        if not paper:
            paper = epaper.reconstruct_from_text(text, overrides)
            provider = "rule"
        if not paper:
            self.send_json({"error": "无法从内容中还原题目，请检查文字是否包含题号（如 1. / 一、选择题）或切换引擎"}, 400)
            return
        if overrides:
            for k in ("title", "subject", "stage"):
                if overrides.get(k):
                    paper["meta"][k] = overrides[k]
        paper["meta"]["engine"] = provider
        paper_warnings = (paper.get("warnings") or []) + warnings
        self.send_json({"ok": True, "paper": paper, "provider": provider,
                        "warnings": paper_warnings[:10],
                        "privacy": "原卷文字仅用于本次还原，未保存原文；仅在你点「保存到试卷库」时保存还原后的试卷"})

    def handle_save_template(self, body):
        tpl = epaper.sanitize_template(body.get("template") or {})
        if not tpl.get("sections"):
            self.send_json({"error": "模板内容为空"}, 400)
            return
        tid = tpl.get("id") or f"tpl_{int(time.time() * 1000)}"
        tpl["id"] = tid
        tpl["saved_at"] = edata.now_iso()
        tpls = STORE.load(edata.F_TEMPLATES, [])
        tpls = [x for x in tpls if x.get("id") != tid]
        tpls.append(tpl)
        STORE.save(edata.F_TEMPLATES, tpls)
        self.send_json({"ok": True, "id": tid, "total": len(tpls), "template": tpl,
                        "privacy": "模板只保存题型/分值/版式，不保存原文与原题"})

    def handle_paper_from_template(self, body):
        """按已识别模板出同款新卷：source=bank 题库抽取 / ai 模型生成 / mixed 题库优先+AI 补足。"""
        tid = str(body.get("id") or "").strip()
        tpls = STORE.load(edata.F_TEMPLATES, [])
        tpl = next((x for x in tpls if x.get("id") == tid), None)
        if not tpl:
            self.send_json({"error": "模板不存在"}, 404)
            return
        blueprint = epaper.blueprint_from_template(tpl, str(body.get("stage") or "通用"))
        source = str(body.get("source") or "bank").strip().lower()
        if source not in ("bank", "ai", "mixed"):
            source = "bank"
        title = str(body.get("title") or "").strip() or f"{tpl.get('name', '同款卷')} · 同款新卷"
        layout = epaper._norm_layout(dict(tpl.get("layout") or {}))
        for k in ("seal_line", "answer_card", "include_answers", "score_table", "columns", "answer_space"):
            if k in body and body[k] is not None:
                layout[k] = body[k]
        layout = epaper._norm_layout(layout)
        meta = {
            "title": title,
            "subject": str(body.get("subject") or tpl.get("subject") or "").strip(),
            "stage": str(body.get("stage") or tpl.get("stage") or "").strip(),
            "duration": tpl.get("duration") or 90,
            "created": edata.now_iso(),
            "source": f"模板组卷（{tpl.get('name', '')}）",
            "template_id": tid,
            "show_source": bool(body.get("show_source", True)),
            "include_answers": layout["include_answers"],
            "answer_card": layout["answer_card"],
            "seal_line": layout["seal_line"],
            "score_table": layout["score_table"],
            "school": str(body.get("school") or tpl.get("school") or "").strip(),
            "exam_note": str(body.get("exam_note") or tpl.get("exam_note") or "").strip(),
            "instructions": tpl.get("instructions") or [],
            "layout": layout,
        }
        knowledge = str(body.get("knowledge") or "").strip()
        difficulty = str(body.get("difficulty") or "").strip()

        def ai_fill(section_req):
            prompt = epaper.ai_section_prompt(section_req, meta["subject"] or "综合",
                                              meta["stage"] or "通用", knowledge, difficulty)
            ok, raw, used, errs = ellm.chat_chain(
                provider_chain(), [{"role": "user", "content": prompt}],
                temperature=0.4, timeout=200,
                max_tokens=min(16000, 600 + int(section_req["count"]) * 500))
            if not ok:
                return [], "", "；".join(errs[-2:])
            return epaper.parse_ai_questions(raw), used, ""

        sections, missing, warnings, provider = [], [], [], ""
        if source in ("bank", "mixed"):
            subject, stage = meta["subject"], meta["stage"]
            pool = BANK.all_questions()
            if subject:
                pool = [q for q in pool if q["subject"] == subject]
            if stage:
                pool = [q for q in pool if q["stage"] == stage]
            sections, missing = epaper.assemble_from_bank(blueprint, pool, seed=body.get("seed"))
            if source == "bank" and missing:
                self.send_json({"ok": True, "paper": None, "sections": None, "missing": missing,
                                "error": f"题库不足以填满模板（缺 {sum(m['need'] for m in missing)} 题），"
                                         f"建议改用「混合同款」或「AI 生成」"}, 200)
                return
            if source == "mixed":
                for i, sec in enumerate(sections):
                    need = blueprint[i]["count"] - len(sec["questions"])
                    if need <= 0:
                        continue
                    req = dict(blueprint[i]); req["count"] = need
                    qs, used, err = ai_fill(req)
                    if qs:
                        for q in qs[:need]:
                            q["score"] = sec["score"]; q["type"] = sec["type"]
                            sec["questions"].append(q)
                        provider = used or provider
                    if len(sec["questions"]) < blueprint[i]["count"]:
                        warnings.append(f"{sec['section']} 还差 {blueprint[i]['count'] - len(sec['questions'])} 题（AI 补题失败{('：' + err) if err else ''}）")
                missing = [{"section": sec["section"], "type": sec["type"],
                            "need": blueprint[i]["count"] - len(sec["questions"]), "score": sec["score"]}
                           for i, sec in enumerate(sections) if len(sec["questions"]) < blueprint[i]["count"]]
                if not any(s["questions"] for s in sections):
                    self.send_json({"error": "题库缺题且 AI 补题失败：" + ("；".join(warnings[-3:]) or "请检查 AI 配置"),
                                    "missing": missing, "warnings": warnings}, 502)
                    return
        else:  # ai：逐个大题生成，单节失败不影响其它大题
            for bp in blueprint:
                qs, used, err = ai_fill(bp)
                if qs:
                    sections.append({
                        "section": bp["section"], "type": bp["type"], "score": bp["score"],
                        "note": bp.get("note", ""), "answer_space": bp.get("answer_space"),
                        "questions": qs[:bp["count"]],
                    })
                    provider = used or provider
                if len(qs) < bp["count"]:
                    warnings.append(f"{bp['section']} 只生成 {min(len(qs), bp['count'])}/{bp['count']} 题"
                                    + (f"（{err}）" if err else ""))
            if not sections:
                self.send_json({"error": "AI 组卷失败：" + ("；".join(warnings[-3:]) or "未产出可用题目")}, 502)
                return
            missing = [{"section": bp["section"], "type": bp["type"],
                        "need": bp["count"] - min(bp["count"], len(next(
                            (x for x in sections if x["section"] == bp["section"]), {}).get("questions", []))),
                        "score": bp["score"]} for bp in blueprint]
            missing = [m for m in missing if m["need"] > 0]
        if source == "mixed":
            meta["source"] = f"混合同款组卷（题库 + AI 补题 ⚠️）"
        elif source == "ai":
            meta["source"] = f"AI 同款组卷 ⚠️（{provider}）"
        paper = {"id": epaper.make_paper_id(), "meta": meta, "sections": sections}
        count = sum(len(x["questions"]) for x in sections)
        score = sum(q.get("score", 0) for x in sections for q in x["questions"])
        self.send_json({"ok": True, "paper": paper, "count": count, "score": score,
                        "provider": provider, "missing": missing, "warnings": warnings})

    def handle_ai_grade(self, body):
        """作业/试卷批改 2.0：AI 逐题给分 + 错因归类，AI 不可用时自动退回本地规则。"""
        answers = body.get("answers") or []
        if not isinstance(answers, list) or not answers:
            self.send_json({"error": "answers 为空，格式 [{question, student_answer, correct_answer, explanation}]"}, 400)
            return
        clean = []
        for i, a in enumerate(answers[:80]):
            if not isinstance(a, dict):
                continue
            clean.append({
                "no": i + 1,
                "question": str(a.get("question") or "")[:600],
                "student_answer": str(a.get("student_answer") or "")[:400],
                "correct_answer": str(a.get("correct_answer") or "")[:400],
                "explanation": str(a.get("explanation") or "")[:500],
                "knowledge": str(a.get("knowledge") or "")[:80],
            })
        if not clean:
            self.send_json({"error": "没有有效答案"}, 400)
            return
        engine = str(body.get("engine") or "auto").strip().lower()
        strictness = str(body.get("strictness") or "标准").strip()[:10]
        subject = str(body.get("subject") or "综合").strip()[:40]
        try:
            total_score = float(body.get("total_score") if body.get("total_score") not in (None, "") else 100)
        except (TypeError, ValueError):
            total_score = 100.0
        total_score = max(1.0, min(1000.0, total_score))
        rubric = str(body.get("rubric") or "").strip()[:600]
        if engine == "rule":
            payload = self._rule_grade_payload(clean, total_score, strictness)
            payload.update({"ok": True, "engine": "rule", "provider": "local-rule",
                            "disclaimer": "本地规则批改（离线可用），适合选择/填空等答案明确的题；主观题建议配合 AI 或老师复核。"})
            self.send_json(payload)
            return
        prompt = (
            f"你是资深{subject}阅卷老师。请逐题批改下面学生作答，判定对错并给分。\n"
            f"批改严格度：{strictness}；本次总分 {total_score:g} 分，按题目数量均摊到每题（每题满分 = 总分 / 题数）。\n"
            "判定规则：选择题字母一致即对；填空题语义等价即可（如 2/3 与 0.667 视题目要求）；"
            "解答题按关键步骤给部分分；未作答判错并归为「未作答」。\n"
            "错因 type 必须从以下选一个：知识漏洞、概念混淆、审题偏差、计算失误、方法不当、表达不规范、粗心漏答、未作答、其他。\n"
            "严格输出 JSON 对象（不要代码块、不要额外文字）：\n"
            "{\"results\":[{\"no\":1,\"correct\":true/false,\"partial\":0-100给分百分比,"
            "\"comment\":\"简短点评，指出得分点或失分点\",\"suggestion\":\"一句话改进建议\","
            "\"knowledge\":\"考查知识点\",\"error_type\":\"错因\",\"confidence\":0-1}],"
            "\"summary\":\"2-3 句整体学情：优势 + 最需补的薄弱点 + 下一步\"}\n"
            + (f"老师提供的评分标准/说明：{rubric}\n" if rubric else "")
            + "\n题目与学生作答：\n" + json.dumps(clean, ensure_ascii=False)[:14000]
        )
        ok, raw, used, errs = ellm.chat_chain(
            provider_chain(), [{"role": "user", "content": prompt}],
            temperature=0.2, timeout=240,
            max_tokens=min(12000, 500 + len(clean) * 260))
        fallback_reason = ""
        if not ok:
            fallback_reason = "AI 暂不可用（" + "；".join(errs[-1:])[:120] + "），已用本地规则完成批改"
        else:
            raw = raw.replace("```json", "").replace("```", "").strip()
            m = re.search(r"\{.*\}", raw, flags=re.S)
            try:
                d = json.loads(m.group(0) if m else raw)
            except json.JSONDecodeError:
                d = None
            if isinstance(d, dict) and isinstance(d.get("results"), list) and d.get("results"):
                payload = self._merge_grade_results(clean, d.get("results") or [], d.get("summary") or "",
                                                    total_score, strictness)
                payload.update({"ok": True, "engine": "ai", "provider": used,
                                "disclaimer": "AI 批改结果仅供学习参考；重要考试请以老师/标准评分细则为准。"})
                if fallback_reason:
                    payload["fallback_reason"] = fallback_reason
                self.send_json(payload)
                return
            fallback_reason = "AI 返回格式异常，已用本地规则完成批改"
        payload = self._rule_grade_payload(clean, total_score, strictness)
        payload.update({"ok": True, "engine": "rule", "provider": "local-rule",
                        "fallback_reason": fallback_reason,
                        "disclaimer": "AI 暂不可用，已用本地规则批改；主观题结果请人工复核。"})
        self.send_json(payload)

    @staticmethod
    def _norm_grade_text(value):
        import unicodedata
        text = unicodedata.normalize("NFKC", str(value or "")).strip().lower()
        return re.sub(r"[\s，。,.；;：:！!？?、（）()【】\[\]\"'“”‘’]", "", text)

    @staticmethod
    def _parse_grade_number(value):
        import unicodedata
        text = unicodedata.normalize("NFKC", str(value or "")).strip().lower()
        text = re.sub(r"\s+", "", text).replace("％", "%").rstrip("。;；,，")
        if not text:
            return None
        try:
            if "/" in text and re.fullmatch(r"-?\d+(?:\.\d+)?/-?\d+(?:\.\d+)?", text):
                a, b = text.split("/", 1)
                return float(a) / float(b) if float(b) != 0 else None
            if text.endswith("%"):
                return float(text[:-1]) / 100.0
            if re.fullmatch(r"[-+]?\d+(?:\.\d+)?", text):
                return float(text)
        except (ValueError, ZeroDivisionError):
            return None
        return None

    @staticmethod
    def _rule_single_grade(item, strictness="标准"):
        student = str(item.get("student_answer") or "").strip()
        correct = str(item.get("correct_answer") or "").strip()
        if not correct:
            return {"correct": None, "partial": 0, "comment": "缺少标准答案，无法自动判定，请补充标准答案或人工复核",
                    "suggestion": "补充参考答案后再批改", "error_type": "其他", "confidence": 0.0,
                    "knowledge": item.get("knowledge", "")}
        if not student:
            return {"correct": False, "partial": 0, "comment": "未作答", "suggestion": "先读题，尝试写出已知条件和第一步",
                    "error_type": "未作答", "confidence": 1.0, "knowledge": item.get("knowledge", "")}
        s_norm = Handler._norm_grade_text(student)
        c_norm = Handler._norm_grade_text(correct)
        # 选择题：提取字母比较（兼容 A / A. / a）
        s_letters = re.sub(r"[^a-f]", "", s_norm)
        c_letters = re.sub(r"[^a-f]", "", c_norm)
        is_choice = bool(re.fullmatch(r"[a-f]+", s_letters or "x")) and bool(re.fullmatch(r"[a-f]+", c_letters or "x")) \
            and len(s_norm) <= 12 and len(c_norm) <= 12
        if is_choice:
            ok = "".join(sorted(set(s_letters))) == "".join(sorted(set(c_letters)))
            return {"correct": ok, "partial": 100 if ok else 0,
                    "comment": "选项正确" if ok else "选项与标准答案不一致",
                    "suggestion": "" if ok else "逐项排除干扰项，再核对题干关键词",
                    "error_type": "其他" if ok else "概念混淆", "confidence": 0.92 if ok else 0.82,
                    "knowledge": item.get("knowledge", "")}
        # 数值/分数/百分数比较
        s_num, c_num = Handler._parse_grade_number(student), Handler._parse_grade_number(correct)
        if s_num is not None and c_num is not None:
            tol = 0.0 if strictness == "严格" else (0.05 if strictness == "宽松" else 0.01)
            ok = abs(s_num - c_num) <= tol * max(1.0, abs(c_num))
            return {"correct": ok, "partial": 100 if ok else 0,
                    "comment": "数值正确" if ok else "数值与标准答案不一致",
                    "suggestion": "" if ok else "检查计算步骤和单位，重新代入验算",
                    "error_type": "其他" if ok else "计算失误", "confidence": 0.9 if ok else 0.82,
                    "knowledge": item.get("knowledge", "")}
        if s_norm == c_norm:
            return {"correct": True, "partial": 100, "comment": "与标准答案一致", "suggestion": "",
                    "error_type": "其他", "confidence": 0.92, "knowledge": item.get("knowledge", "")}
        if strictness != "严格" and len(c_norm) >= 2 and (c_norm in s_norm or (strictness == "宽松" and len(s_norm) >= 2 and s_norm in c_norm)):
            return {"correct": True, "partial": 100, "comment": "要点与标准答案一致", "suggestion": "",
                    "error_type": "其他", "confidence": 0.78, "knowledge": item.get("knowledge", "")}
        return {"correct": False, "partial": 0, "comment": "与标准答案不一致，请对照参考答案检查",
                "suggestion": "把标准答案拆成要点，逐点核对自己漏掉或写错的部分",
                "error_type": "知识漏洞", "confidence": 0.72, "knowledge": item.get("knowledge", "")}

    @staticmethod
    def _score_caps(total_score, n):
        """把总分按 0.1 分精度公平分给 n 道题，保证各题满分之和严格等于总分。

        例：100 分 6 题 → 16.7×4 + 16.6×2 = 100.0（而不是每題 round(16.666,1)=16.7 导致合计 100.2）。
        """
        if n <= 0:
            return []
        tenths = max(0, int(round(float(total_score or 0) * 10)))
        base, rem = divmod(tenths, n)
        return [round((base + (1 if i < rem else 0)) / 10.0, 1) for i in range(n)]

    @classmethod
    def _rule_grade_payload(cls, clean, total_score=100.0, strictness="标准"):
        n = len(clean)
        caps = cls._score_caps(total_score, n)
        results = []
        for idx, item in enumerate(clean):
            per_max = caps[idx]
            g = cls._rule_single_grade(item, strictness)
            partial = max(0, min(100, g.get("partial", 0)))
            score = min(per_max, round(per_max * partial / 100.0, 1))
            results.append({
                "no": item["no"], "question": item["question"],
                "student_answer": item["student_answer"], "correct_answer": item["correct_answer"],
                "correct": g.get("correct") if g.get("correct") in (True, False) else None,
                "partial": partial, "score": score, "max_score": per_max,
                "comment": g.get("comment", ""), "suggestion": g.get("suggestion", ""),
                "knowledge": g.get("knowledge", "") or item.get("knowledge", ""),
                "error_type": g.get("error_type", "其他"), "confidence": g.get("confidence", 0.7),
            })
        return cls._grade_payload(results, total_score, "本地规则逐题比对：选择题按字母、填空题/计算题按标准化结果与数值容差判定；主观题请人工复核。")

    @classmethod
    def _merge_grade_results(cls, clean, ai_results, summary, total_score=100.0, strictness="标准"):
        n = len(clean)
        caps = cls._score_caps(total_score, n)
        by_no = {}
        for idx, r in enumerate(ai_results):
            if not isinstance(r, dict):
                continue
            no = r.get("no")
            try:
                no = int(no) if no is not None else idx + 1
            except (TypeError, ValueError):
                no = idx + 1
            by_no[no] = r
        allowed_errors = {"知识漏洞", "概念混淆", "审题偏差", "计算失误", "方法不当", "表达不规范", "粗心漏答", "未作答", "其他"}
        results = []
        for idx, item in enumerate(clean):
            per_max = caps[idx] if idx < len(caps) else 0.0
            rule = cls._rule_single_grade(item, strictness)
            ar = by_no.get(item["no"]) or (ai_results[idx] if idx < len(ai_results) and isinstance(ai_results[idx], dict) else {})
            if not ar:
                partial = 100.0 if rule.get("correct") is True else 0.0
                correct_val = rule.get("correct") is True
                conf = float(rule.get("confidence", 0.7) or 0.7)
                err_type = rule.get("error_type", "其他") if not correct_val else "其他"
                comment = rule.get("comment", "")
                suggestion = rule.get("suggestion", "")
                knowledge = item.get("knowledge", "")
            else:
                partial_raw = ar.get("partial")
                try:
                    if partial_raw is None:
                        partial = 100.0 if ar.get("correct") is True else 0.0
                    elif isinstance(partial_raw, str) and partial_raw.endswith("%"):
                        partial = float(partial_raw[:-1])
                    else:
                        partial = float(partial_raw)
                except (TypeError, ValueError):
                    partial = 100.0 if ar.get("correct") is True else 0.0
                partial = max(0.0, min(100.0, partial))
                if partial <= 0 and ar.get("correct") is True:
                    partial = 100.0
                correct_val = ar.get("correct")
                if correct_val is None:
                    correct_val = partial >= 99.5
                elif isinstance(correct_val, str):
                    correct_val = correct_val.strip().lower() in ("true", "yes", "1", "对", "正确")
                if partial >= 99.5:
                    correct_val = True
                elif partial <= 0 and ar.get("correct") is False:
                    correct_val = False
                elif partial > 0 and partial < 99.5:
                    correct_val = False
                try:
                    conf = max(0.0, min(1.0, float(ar.get("confidence", 0.8))))
                except (TypeError, ValueError):
                    conf = 0.8
                err_type = str(ar.get("error_type") or "").strip()
                if err_type not in allowed_errors:
                    err_type = rule.get("error_type", "其他") if not correct_val else "其他"
                comment = str(ar.get("comment") or rule.get("comment") or "").strip()[:240]
                suggestion = str(ar.get("suggestion") or rule.get("suggestion") or "").strip()[:240]
                knowledge = str(ar.get("knowledge") or item.get("knowledge") or "").strip()[:80]
            score = min(per_max, round(per_max * partial / 100.0, 1))
            results.append({
                "no": item["no"], "question": item["question"],
                "student_answer": item["student_answer"], "correct_answer": item["correct_answer"],
                "correct": bool(correct_val), "partial": round(partial, 1),
                "score": score, "max_score": per_max,
                "comment": comment, "suggestion": suggestion,
                "knowledge": knowledge, "error_type": err_type,
                "confidence": round(conf, 2),
            })
        return cls._grade_payload(results, total_score, summary or "已完成逐题批改，请结合每题点评查看薄弱点。")

    @staticmethod
    def _grade_payload(results, total_score, summary):
        max_score = round(float(total_score), 1)
        got = round(sum(float(x.get("score") or 0) for x in results), 1)
        correct_n = sum(1 for x in results if x.get("correct") is True)
        partial_n = sum(1 for x in results if x.get("correct") is False and float(x.get("partial") or 0) > 0)
        blank_n = sum(1 for x in results if not str(x.get("student_answer") or "").strip())
        wrong_n = len(results) - correct_n
        err_map = {}
        know_map = {}
        for x in results:
            if x.get("correct") is True or x.get("correct") is None:
                continue
            et = x.get("error_type") or "其他"
            err_map[et] = err_map.get(et, 0) + 1
            kn = str(x.get("knowledge") or "").strip()
            if kn:
                know_map[kn] = know_map.get(kn, 0) + 1
        by_error = [{"name": k, "count": v} for k, v in sorted(err_map.items(), key=lambda kv: (-kv[1], kv[0]))]
        weak = [{"name": k, "count": v} for k, v in sorted(know_map.items(), key=lambda kv: (-kv[1], kv[0]))][:6]
        return {
            "results": results, "summary": summary,
            "stats": {
                "total": len(results), "max_score": max_score, "score": got,
                "accuracy": round(got / max_score * 100, 1) if max_score else 0.0,
                "correct_count": correct_n, "partial_count": partial_n,
                "wrong_count": wrong_n, "blank_count": blank_n,
                "by_error_type": by_error, "weak_knowledge": weak,
            },
        }

    # ---------- AI 知识点复习生成 ----------
    def handle_knowledge_review(self, body):
        """给定知识点（名称或 K12 topicId），AI 生成结构化复习内容。"""
        knowledge = str(body.get("knowledge") or "").strip()
        subject = str(body.get("subject") or "").strip()
        stage = str(body.get("stage") or "").strip()
        tid = str(body.get("topicId") or "").strip()
        extra = ""
        if tid:
            detail = BANK.k12.topic_detail(tid)
            if detail:
                knowledge = detail.get("name", knowledge)
                subject = subject or detail.get("subject_code", "")
                pre = "、".join(p.get("name", "") for p in detail.get("prerequisites", []))
                mc = "；".join(detail.get("mastery_criteria", [])[:3])
                extra = f"\n该知识点先修：{pre or '无'}。掌握标准：{mc or '见课标'}。"
        if not knowledge:
            self.send_json({"error": "knowledge 或 topicId 必填"}, 400)
            return
        prompt = (
            f"你是资深{stage or ''}{subject or ''}教研老师。为知识点「{knowledge}」生成一份系统复习内容。"
            f"{extra}\n严格输出 JSON 对象（不要代码块标记）：\n"
            "{\"overview\":\"一句话概括这个知识点\"，"
            "\"concepts\":[\"核心概念/定义，逐条\"],"
            "\"formulas\":[\"公式/定理/规则，含简短说明\"],"
            "\"typical_questions\":[\"常见考法/题型\"],"
            "\"mistakes\":[\"易错点/易混点\"],"
            "\"mnemonics\":[\"记忆口诀/助记（没有就空数组）\"],"
            "\"self_test\":[{\"q\":\"自测题\",\"a\":\"答案\"}] 3-5 道自测\"}"
        )
        ok, raw, used, errs = ellm.chat_chain(
            provider_chain(), [{"role": "user", "content": prompt}],
            temperature=0.4, timeout=180, max_tokens=4000)
        if not ok:
            self.send_json({"error": "复习生成失败：" + "；".join(errs[-2:])}, 502)
            return
        raw = raw.replace("```json", "").replace("```", "").strip()
        m = re.search(r"\{.*\}", raw, flags=re.S)
        try:
            d = json.loads(m.group(0) if m else raw)
        except json.JSONDecodeError:
            self.send_json({"error": "复习内容解析失败", "raw": raw[:800]}, 502)
            return
        d["knowledge"] = knowledge
        d["provider"] = used
        self.send_json({"ok": True, "review": d})

    # ---------- 错题变式题（举一反三） ----------
    def handle_variant(self, body):
        """基于一道错题生成同考点变式题，换数字/情境/角度，考点不变。"""
        question = str(body.get("question") or "").strip()
        answer = str(body.get("answer") or "").strip()
        knowledge = str(body.get("knowledge") or "").strip()
        count = _int(body.get("count"), 3, 1, 8)
        if not question:
            self.send_json({"error": "question 必填"}, 400)
            return
        prompt = (
            f"你是命题老师。基于这道错题，出 {count} 道「举一反三」变式题：考查知识点不变，"
            f"但更换数字/情境/设问角度，让学生真正掌握而非背答案。\n"
            f"原错题：{question[:600]}\n"
            f"原答案：{answer[:200] or '（未提供）'}\n考查知识点：{knowledge or '（自行判断）'}\n"
            "严格输出 JSON 数组（不要代码块），每题字段：question/options(字符串数组,非选择题留空)/"
            "answer/explanation/knowledge。"
        )
        ok, raw, used, errs = ellm.chat_chain(
            provider_chain(), [{"role": "user", "content": prompt}],
            temperature=0.6, timeout=180, max_tokens=2000 + count * 400)
        if not ok:
            self.send_json({"error": "变式题生成失败：" + "；".join(errs[-2:])}, 502)
            return
        qs = epaper.parse_ai_questions(raw)
        if not qs:
            self.send_json({"error": "变式题解析失败", "raw": raw[:800]}, 502)
            return
        for i, q in enumerate(qs):
            q["id"] = f"var_{int(time.time() * 1000)}_{i}"
            q["knowledge"] = q.get("knowledge") or knowledge
            q["variant_of"] = question[:80]
        self.send_json({"ok": True, "questions": qs, "provider": used})

    # ---------- 搜题 + AI 解题 ----------
    def handle_search_solve(self, body):
        """先在题库/知识图谱搜原题，搜不到就 AI 现场解题。"""
        text = str(body.get("text") or "").strip()
        if not text:
            self.send_json({"error": "题目内容为空"}, 400)
            return
        hits = BANK.k12.search(text, limit=5)
        qhits = hits.get("questions") or []
        if qhits:
            best = qhits[0]
            self.send_json({"ok": True, "mode": "bank", "question": best,
                            "similar": qhits[1:], "topics": hits.get("topics") or []})
            return
        prompt = (
            "学生发来一道题求解答。请：1) 判断题目完整性，缺条件就指出；2) 给出详细解题步骤"
            "（分步、说清每一步依据）；3) 给出最终答案；4) 点出考查知识点与易错点。"
            "语言通俗，适合中小学生。题目：\n" + text[:3000]
        )
        ok, raw, used, errs = ellm.chat_chain(
            provider_chain(), [{"role": "user", "content": prompt}],
            temperature=0.3, timeout=180)
        if not ok:
            self.send_json({"error": "解题失败：" + "；".join(errs[-2:])}, 502)
            return
        self.send_json({"ok": True, "mode": "ai", "solution": raw, "provider": used,
                        "topics": hits.get("topics") or []})

    # ---------- 学情报告（学生版 / 家长版） ----------
    def handle_report(self, q):
        for_role = str(q.get("role") or "student").strip()
        stats = STORE.load(edata.F_STATS, {})
        mistakes = STORE.load(edata.F_MISTAKES, [])
        knowledge = STORE.load(edata.F_KNOWLEDGE, {})
        cards = STORE.load(edata.F_CARDS, [])
        checkin = STORE.load(edata.F_CHECKIN, [])
        papers = STORE.load(edata.F_PAPERS, [])
        total = stats.get("total", 0)
        correct = stats.get("correct", 0)
        acc = round(correct / total * 100, 1) if total else 0.0
        pending = [m for m in mistakes if m.get("status") != "已消灭"]
        today = edata.today()
        due = [c for c in cards if c.get("due", today) <= today]
        weak = sorted([(k, v) for k, v in knowledge.items()
                       if isinstance(v, dict) and "prob" in v and v["prob"] < 0.6],
                      key=lambda x: x[1]["prob"])[:5]
        by_subject = stats.get("by_subject", {})
        subj_rows = sorted(by_subject.items(),
                           key=lambda x: -(x[1].get("correct", 0) / max(1, x[1].get("total", 1))))
        report = {
            "role": for_role,
            "generated": edata.now_iso(),
            "total_answered": total, "correct": correct, "accuracy": acc,
            "open_mistakes": len(pending),
            "due_reviews": len(due),
            "total_cards": len(cards),
            "checkin_days": len(set(checkin)) if isinstance(checkin, list) else 0,
            "papers_saved": len(papers),
            "weak_points": [{"name": k, "mastery": round(v.get("prob", 0) * 100)}
                            for k, v in weak],
            "subjects": [{"name": k, "total": v.get("total", 0),
                          "accuracy": round(v.get("correct", 0) / max(1, v.get("total", 1)) * 100, 1)}
                         for k, v in subj_rows[:10]],
        }
        # 掌握度地图（BKT 掌握概率 → 未开始/初识/巩固/掌握 四阶）
        mastery_map = []
        for name, val in knowledge.items():
            if not isinstance(val, dict):
                continue
            prob = max(0.0, min(1.0, float(val.get("prob", 0) or 0)))
            level = "掌握" if prob >= 0.8 else "巩固" if prob >= 0.6 else "初识" if prob > 0 else "未开始"
            mastery_map.append({"name": name, "mastery": round(prob * 100), "level": level,
                                "last": val.get("last", "")})
        mastery_map.sort(key=lambda x: (x["mastery"], x["name"]))
        report["mastery_map"] = mastery_map
        report["mastery_summary"] = {lv: sum(1 for x in mastery_map if x["level"] == lv)
                                     for lv in ("掌握", "巩固", "初识", "未开始")}

        # 依据学习科学给出「下一步先做什么」：到期复习 > 待消灭错题 > 薄弱点 > 新题/交错练习
        next_steps = []
        if len(due) > 0:
            next_steps.append({"icon": "🔁", "action": "review", "cta": "去复习",
                               "title": f"先清掉 {len(due)} 张到期复习卡",
                               "detail": "间隔重复（FSRS）告诉我们：到期复习的收益最高，先复习再刷新题。"})
        if len(pending) > 0:
            next_steps.append({"icon": "🧯", "action": "mistakes", "cta": "去错题本",
                               "title": f"消灭 {len(pending)} 道待复习错题",
                               "detail": "错题重做 + 写明错因（概念/审题/计算）是最直接的提分动作。"})
        if weak:
            wname, wval = weak[0]
            next_steps.append({"icon": "🎯", "action": "practice_weak", "cta": "开始强化",
                               "title": f"强化最薄弱的知识点：{wname}",
                               "detail": f"当前掌握度约 {round(wval.get('prob', 0) * 100)}%，建议先看解析再做 5–10 道基础题（掌握学习）。"})
        if not next_steps:
            next_steps.append({"icon": "🔀", "action": "practice_interleave", "cta": "来一组交错练习",
                               "title": "来一组交错练习，检验真实掌握度",
                               "detail": "把不同章节的题混在一起练，虽然做的时候更难，但长期测试表现显著更好（Rohrer & Taylor, 2007）。"})
        report["next_steps"] = next_steps[:3]

        if for_role == "parent":
            report["parent_brief"] = self._parent_brief(report)
        else:
            report["student_tips"] = self._student_tips(report)
        self.send_json(report)

    @staticmethod
    def _parent_brief(r):
        tips = []
        if r["total_answered"] == 0:
            tips.append("孩子还没有开始刷题，先一起完成一次入门测评，摸清水平。")
        elif r["accuracy"] < 60:
            tips.append(f"近期正确率 {r['accuracy']}%，偏低。建议先补薄弱知识点，而不是盲目加量。")
        elif r["accuracy"] < 80:
            tips.append(f"正确率 {r['accuracy']}%，中等。错题本里有 {r['open_mistakes']} 道待消灭错题，每周清一次。")
        else:
            tips.append(f"正确率 {r['accuracy']}%，状态不错，可以适当上强度做真题模拟。")
        if r["due_reviews"] > 0:
            tips.append(f"今天有 {r['due_reviews']} 张复习卡到期，提醒孩子先复习再学新内容。")
        if r["weak_points"]:
            names = "、".join(w["name"] for w in r["weak_points"][:3])
            tips.append(f"薄弱点：{names}。这些点不补，后面的内容会越学越吃力。")
        tips.append("建议固定每天的学习时间，比周末突击效果好得多。")
        return tips

    @staticmethod
    def _student_tips(r):
        tips = []
        if r["weak_points"]:
            tips.append("优先补这些薄弱点：" + "、".join(w["name"] for w in r["weak_points"][:3]))
        if r["open_mistakes"] > 5:
            tips.append(f"错题本积压 {r['open_mistakes']} 道，先消灭错题再刷新题，否则旧的还会错。")
        if r["due_reviews"]:
            tips.append(f"有 {r['due_reviews']} 张到期复习卡，按记忆曲线复习比预习新课划算。")
        if r["accuracy"] >= 80 and r["total_answered"] >= 50:
            tips.append("正确率稳定，可以开始限时训练，把会做的题做快。")
        return tips or ["数据还少，先坚持刷题三天，报告会自动给出针对性建议。"]

    def market_payload(self):
        """插件市场清单：免费模型 / 网盘搜索 / OCR 等，带分步安装指引。"""
        installed = STORE.load(edata.F_MARKET, [])
        inst_ids = {x.get("id") for x in installed if isinstance(x, dict)}
        plugins = [
            {"id": "free-llm-kilo", "name": "免费大模型（Kilo 网关）",
             "desc": "无需 Key、无需登录，29+ 免费模型，主力通道，适合家长/老师直接用。",
             "steps": ["设置→模型→选择 Kilo 匿名网关", "点击测试连接", "返回 AI 助手即可对话"],
             "category": "model"},
            {"id": "free-llm-pollinations", "name": "免费大模型（Pollinations）",
             "desc": "无需 Key 备用池，每 IP 约 45 秒 1 次，作为 Kilo 兜底。",
             "steps": ["设置→模型→选择 Pollinations 备用池", "测试连接", "启用"],
             "category": "model"},
            {"id": "custom-llm", "name": "自定义大模型 API",
             "desc": "接入 DeepSeek / 豆包 / 通义千问等任意 OpenAI 兼容接口，用自己的积分/Key。",
             "steps": ["获取模型平台 API Key 与 Base URL", "设置→模型→填写 Base URL/Key/Model", "保存并测试"],
             "category": "model"},
            {"id": "pan-search", "name": "网盘资源搜索",
             "desc": "聚合 PanSeek/PanHub/PanSou/盘小子等，搜索网盘上的题库、课本、卷子资源。",
             "steps": ["资料中枢→网盘搜索→输入关键词", "点开链接转存/下载", "导入题库做题"],
             "category": "resource"},
            {"id": "ocr-import", "name": "试卷/文档 OCR 导入",
             "desc": "拍照/上传试卷图片，识别文字后送入出题或刷题流程。",
             "steps": ["首页→学→上传图片/粘贴文本", "AI 校对并导入题库", "生成试卷或刷题"],
             "category": "tool"},
            {"id": "k12-taxonomy", "name": "K12 知识图谱（cn-math-taxonomy）",
             "desc": "内置 13 学科 4422 知识点 + 17856 题，按课标逐条核对，非商业免费。",
             "steps": ["搜题页面选择学段/科目", "点知识点看先修链与相关题", "加入刷题或组卷"],
             "category": "data"},
        ]
        out = []
        for pl in plugins:
            out.append({**pl, "installed": pl["id"] in inst_ids})
        return {"plugins": out, "total": len(out)}

    def handle_paper_render(self, body):
        """渲染可打印 HTML：优先渲染请求里未保存的 paper（不落库），否则按 id 读已保存试卷。"""
        transient = body.get("paper")
        if isinstance(transient, dict) and isinstance(transient.get("sections"), list)                 and str(transient.get("meta", {}).get("title") or "").strip():
            self.send_html(epaper.render_paper_html(transient))
            return
        pid = str(body.get("id") or "").strip()
        if not pid:
            self.send_json({"error": "id 必填"}, 400)
            return
        paper = next((x for x in STORE.load(edata.F_PAPERS, [])
                      if x.get("id") == pid), None)
        if not paper:
            self.send_json({"error": "试卷不存在"}, 404)
            return
        self.send_html(epaper.render_paper_html(paper))

    # ---------- v2 统一内核：画像 / 资料 / 溯源出题 ----------
    def handle_save_profile(self, body):
        prof = core.normalize_profile(body)
        STORE.save(edata.F_PROFILE, prof)
        self.send_json({"ok": True, "profile": prof,
                        "greeting": core.profile_greeting(prof)})

    def handle_add_material(self, body):
        """导入资料：文本 → 分段 → 带稳定 id 存库。支持去重。"""
        name = str(body.get("name") or "").strip()
        text = str(body.get("text") or "").strip()
        source_url = str(body.get("source_url") or "").strip()
        exam = str(body.get("exam") or "").strip()
        if len(text) < 20:
            self.send_json({"error": "资料太短（至少 20 字），请粘贴或上传后确认内容"}, 400)
            return
        mat = core.make_material(name or "未命名资料", text, source_url, exam)
        mats = STORE.load(edata.F_MATERIALS, [])
        dup = next((i for i, m in enumerate(mats) if m.get("id") == mat["id"]), None)
        if dup is not None:
            # 重复导入：更新而非新增
            mats[dup] = {**mat, "created": mats[dup].get("created", mat["created"])}
            action = "updated"
        else:
            mats.append(mat)
            action = "added"
        STORE.save(edata.F_MATERIALS, mats)
        self.send_json({"ok": True, "action": action, "id": mat["id"],
                        "name": mat["name"], "passages": len(mat["passages"]),
                        "char_count": mat["char_count"], "total": len(mats)})

    def handle_material_generate(self, mid, body):
        """从溯源资料出题：强制逐句标注来源，写回题库。"""
        mats = STORE.load(edata.F_MATERIALS, [])
        mat = next((m for m in mats if m.get("id") == mid), None)
        if not mat:
            self.send_json({"error": "资料不存在，请先导入"}, 404)
            return
        count = _int(body.get("count"), 5, 1, 20)
        subject = str(body.get("subject") or mat.get("exam") or "综合").strip()
        qtype = str(body.get("type") or "单选题").strip()
        if qtype not in ("单选题", "判断题", "混合题型"):
            qtype = "单选题"
        stage = str(body.get("stage") or "").strip()
        grade = str(body.get("grade") or "").strip()
        grade_label = str(body.get("grade_label") or "").strip()
        scope = str(body.get("scope") or "").strip()
        difficulty = str(body.get("difficulty") or "").strip()
        diff_map = {"1": 1, "2": 2, "3": 3, "基础": 1, "易": 1, "提高": 2, "中": 2, "中等": 2,
                    "冲刺": 3, "难": 3, "较难": 3}
        diff_val = diff_map.get(difficulty, 2)
        diff_label = {1: "基础", 2: "提高", 3: "冲刺"}.get(diff_val, "提高")
        prompt = core.build_grounded_generate_prompt(
            mat, count, subject, qtype, grade=grade_label, difficulty=diff_label)
        if scope:
            prompt += f"\n考查范围/知识点：{scope}。只出这些范围内、资料能支撑的题。\n"
        if grade and not stage:
            try:
                gnum = int(str(grade).split("-")[0])
                stage = "小学" if gnum <= 6 else ("初中" if gnum <= 9 else "高中")
            except (TypeError, ValueError):
                stage = "通用"
        # 带溯源引用的题每题约 350-450 token（题干+选项+原文引用+段落号），
        # 旧预算 320+220*n 会把输出切在半路导致整批解析失败，这里给足。
        max_tok = min(8000, 600 + count * 480)
        ok, raw, used, errs = ellm.chat_chain(
            provider_chain(),
            [{"role": "system", "content": core.grounded_system_prompt()},
             {"role": "user", "content": prompt}],
            temperature=0.3, timeout=180, max_tokens=max_tok)
        if not ok:
            self.send_json({"error": "出题失败：" + "；".join(errs[-3:])}, 502)
            return
        questions = _parse_questions(raw)
        if not questions:
            self.send_json({"error": "模型返回无法解析成题目，请缩短资料或降低题量",
                            "raw": raw[:1500]}, 502)
            return
        # 补全溯源字段 + 来源资料 id + 写回题库
        # 容错：模型常把溯源写进 explanation 文本而非结构化字段，这里反解回来
        prof = STORE.load(edata.F_PROFILE, {})
        for i, q in enumerate(questions):
            expl = str(q.get("explanation") or "")
            # 文本证据优先：解析里明确标了标签就以文本为准，
            # 因为模型常把溯源写进 explanation 而没有填结构化字段。
            if "🟢" in expl or "来自资料" in expl or "来自你的资料" in expl:
                prov = "material"
            elif "🟡" in expl or "AI补充" in expl or "AI 补充" in expl:
                prov = "ai"
            elif "⚠️" in expl or "AI生成" in expl or "AI 生成" in expl:
                prov = "generated"
            else:
                # 文本没标，再看结构化字段
                field = str(q.get("provenance") or "").strip().lower()
                prov = field if field in ("material", "ai", "generated") else "generated"
            q["provenance"] = prov
            para = str(q.get("source_para") or "").strip()
            if not para:
                m = re.search(r"资料\s*\[?(\d+)\]?\s*(段|原文|指出|列举)", expl)
                if m:
                    para = f"[{m.group(1)}]"
            if not para and prov == "material":
                # 反查：题目/解析与哪个资料段落最相似，用共同字符覆盖率定位
                para = _match_paragraph(mat, q.get("question", "") + " " + expl)
            q["source_para"] = para[:20]
            q["source_material"] = mid
            q["id"] = q.get("id") or f"g_{abs(hash((mid, i, q['question']))) % 10**8}"
            q["subject"] = q.get("subject") or subject
            q["stage"] = stage or "通用"
            try:
                q["grade"] = int(str(grade).split("-")[0]) if grade else 0
            except (TypeError, ValueError):
                q["grade"] = 0
            q["chapter"] = scope[:80] if scope else ""
            q["difficulty"] = diff_val
            q["type"] = q.get("type") or ("判断题" if qtype == "判断题" else "单选题")
            if not q.get("knowledge") and scope:
                q["knowledge"] = scope[:40]
        added, skipped = BANK.add_user_questions(questions, "grounded")
        prov_count = {k: sum(1 for q in questions if q["provenance"] == k)
                      for k in ("material", "ai", "generated")}
        html = eqiz.make_quiz_html(f"{mat['name']}·溯源练习", subject, questions)
        self.send_json({"ok": True, "material_id": mid, "subject": subject,
                        "count": len(questions), "questions": questions,
                        "provenance": prov_count, "added": added, "skipped": skipped,
                        "html": html, "provider": used})

    def handle_submit_review_fsrs(self, body):
        """FSRS 复习提交：用评级 1-4 更新卡片调度。"""
        cards = STORE.load(edata.F_CARDS, [])
        cid = str(body.get("id") or "")
        rating = _int(body.get("rating"), fsrs.GOOD, 1, 4)
        idx = next((i for i, c in enumerate(cards) if c.get("id") == cid), None)
        if idx is None:
            self.send_json({"error": "卡片不存在"}, 404)
            return
        cards[idx] = fsrs.review(cards[idx], rating)
        STORE.save(edata.F_CARDS, cards)
        self.send_json({"ok": True, "card": cards[idx]})

    def handle_add_source(self, body):
        name = str(body.get("name") or "").strip()
        url = str(body.get("url") or "").strip()
        if not name or not url:
            self.send_json({"error": "名称和网址必填"}, 400)
            return
        if not url.startswith(("http://", "https://")):
            self.send_json({"error": "网址需以 http:// 或 https:// 开头"}, 400)
            return
        items = STORE.load(edata.F_SOURCES, [])
        item = {"id": edata.uid("c"), "name": name[:60], "url": url[:500],
                "category": str(body.get("category") or "自定义")[:20],
                "exam": str(body.get("exam") or "")[:40],
                "desc": str(body.get("desc") or "")[:200],
                "custom": True}
        items.append(item)
        STORE.save(edata.F_SOURCES, items)
        self.send_json({"ok": True, "id": item["id"]})

    def handle_pan_favorite(self, body):
        action = body.get("action", "add")
        items = STORE.load(edata.F_PAN_FAV, [])
        if action == "add":
            title = str(body.get("title") or "").strip()
            url = str(body.get("url") or "").strip()
            if not title or not url:
                self.send_json({"error": "标题和链接必填"}, 400)
                return
            item = {"id": edata.uid("p"), "title": title[:120], "url": url[:600],
                    "desc": str(body.get("desc") or "")[:200], "created": edata.now_iso()}
            items.append(item)
            STORE.save(edata.F_PAN_FAV, items)
            self.send_json({"ok": True, "id": item["id"]})
        elif action == "delete":
            fid = body.get("id", "")
            STORE.save(edata.F_PAN_FAV, [f for f in items if f.get("id") != fid])
            self.send_json({"ok": True})
        else:
            self.send_json({"error": "未知操作"}, 400)

    def handle_offline_bank(self, q):
        """把所有题目打包成一个多科离线刷题 HTML，直接下载。

        支持 ?subject=行测 过滤；不带参数则打包全部（内置+我的），按科目分栏。
        这正是用户要的亮点：把题库做成网页版软件，多科可切，进度存本地。
        """
        only = str(q.get("only", "") or "")  # all = 只我的题；空 = 全部
        subject_filter = str(q.get("subject", "") or "").strip()
        # ?subjects=1 只返回科目列表（给前端下拉用，用题库里真实的 subject 值）
        if str(q.get("subjects", "")) == "1":
            names = sorted({str(x.get("subject", "")).strip() for x in BANK.all_questions()
                            if str(x.get("subject", "")).strip()})
            self.send_json({"subjects": names})
            return
        items = BANK.all_questions() if only != "mine" else BANK.user_questions()
        if subject_filter:
            items = [x for x in items if subject_filter in str(x.get("subject", ""))]
        # 按科目排序，让同科题聚在一起
        items = sorted(items, key=lambda x: (str(x.get("subject", "")), str(x.get("id", ""))))
        title = "我的多科题库" if only == "mine" else "kk-Ai ExamBoost 综合题库"
        if subject_filter:
            title = f"{subject_filter}题库"
        html = eqiz.make_quiz_html(title, "综合", items)
        data = html.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Disposition",
                         "attachment; filename*=UTF-8''" + urllib.parse.quote(title + ".html"))
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def handle_export(self):
        """完整导出全部学习数据；排除可能含凭据的 llm_config.json。"""
        datasets = edata.export_datasets(STORE)
        canonical = edata.canonical_json(datasets).encode("utf-8")
        payload = {
            "app": "ExamBoost",
            "version": VERSION,
            "format_version": 2,
            "exported": edata.now_iso(),
            "dataset_count": len(datasets),
            "dataset_names": sorted(datasets.keys()),
            "dataset_counts": {
                key: len(value) if isinstance(value, (list, dict)) else (0 if value is None else 1)
                for key, value in datasets.items()
            },
            "sha256": hashlib.sha256(canonical).hexdigest(),
            "datasets": datasets,
            # 兼容旧版导出使用者：保留原有顶层字段。
            "stats": datasets.get("stats", {}),
            "mistakes": datasets.get("mistakes", []),
            "knowledge": datasets.get("knowledge", {}),
            "cards": datasets.get("cards", []),
            "plan": datasets.get("plan"),
            "checkin": datasets.get("checkin", []),
            "notes": datasets.get("notes", []),
            "questions_custom": datasets.get("questions_custom", []),
        }
        body = json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Disposition",
                        f'attachment; filename="examboost-backup-{edata.today()}.json"')
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def handle_reset(self, body):
        if body.get("confirm") != "YES":
            self.send_json({"error": "危险操作：需要传 confirm=YES 才会清空学习数据"}, 400)
            return
        keep_llm = body.get("keep_llm", True)
        removed = []
        for name in edata.ALL_DATA_FILES:
            if keep_llm and name == edata.F_LLM:
                continue
            p = STORE.path(name)
            if p.exists():
                p.unlink()
                removed.append(name)
        invalidate_provider_cache()
        self.send_json({"ok": True, "removed": removed})

    def log_message(self, fmt, *args):
        sys.stderr.write(f"[{self.log_date_time_string()}] {fmt % args}\n")


SYSTEM_PROMPT = (
    "你是 kk-Ai ExamBoost 综合备考导师，服务考公考编、考研、四六级、K12、职业资格等各学段学习者。"
    "规则：1) 中文回答，简洁分点，先给结论再讲思路；2) 不编造真题、政策原文、分数线和官方数据，"
    "不确定就直说不确定；3) 出题类请求必须给唯一正确答案和可核验的推导；"
    "4) 讲解题时先点出考查知识点，再给解题步骤，最后给易错提醒；"
    "5) 不承诺上岸或提分幅度。"
)


# ------------------------------------------------------------------
#  工具函数
# ------------------------------------------------------------------
def _bigrams(text):
    s = re.sub(r"[\s，。、；：（）()\[\]《》“”\"']", "", str(text or ""))
    return {s[i:i + 2] for i in range(len(s) - 1)}


def _match_paragraph(material, text):
    """把一段文本反查到资料里最相似的段落，返回 [N]。用于补全 AI 漏标的溯源定位。"""
    target = _bigrams(text)
    if not target:
        return ""
    best_i, best_score = 0, 0.0
    for i, p in enumerate(material.get("passages", []), 1):
        grams = _bigrams(p.get("text", ""))
        if not grams:
            continue
        score = len(target & grams) / len(grams)  # 覆盖段落的比例
        if score > best_score:
            best_i, best_score = i, score
    return f"[{best_i}]" if best_score > 0.08 else ""


def _read_json(path: Path, default):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return default


def _int(v, default, lo, hi):
    try:
        n = int(v)
    except (TypeError, ValueError):
        return default
    return max(lo, min(hi, n))


def _pick_without_repeat(pool, count):
    """抽题尽量不与近期重复；池子太小时自动放开。"""
    with _asked["lock"]:
        recent = set(_asked["ids"][-max(20, len(pool) // 2):])
        fresh = [q for q in pool if q["id"] not in recent]
        picked = random.sample(fresh, min(count, len(fresh))) if fresh else \
            random.sample(pool, min(count, len(pool)))
        for q in picked:
            _asked["ids"].append(q["id"])
        if len(_asked["ids"]) > 2000:
            _asked["ids"] = _asked["ids"][-1000:]
        return picked


def _parse_json_array(text):
    s = str(text or "").strip()
    if "```" in s:
        import re
        blocks = re.findall(r"```(?:json)?\s*([\s\S]*?)```", s)
        if blocks:
            s = blocks[0].strip()
    try:
        data = json.loads(s)
        return data if isinstance(data, list) else [data]
    except json.JSONDecodeError:
        pass
    import re
    m = re.search(r"\[[\s\S]*\]", s)
    if m:
        for cand in (m.group(0),):
            try:
                data = json.loads(cand)
                if isinstance(data, list):
                    return data
            except json.JSONDecodeError:
                continue
    # 抢救被截断的输出：模型按顺序吐对象，把每个闭合的 {...} 单独抽出来
    # （输出被 max_tokens 切在半路时，前面的题目其实已经完整，不能整批丢弃）
    salvaged = []
    depth = 0
    start = None
    in_str = False
    esc = False
    for i, ch in enumerate(s):
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
        elif ch == "{":
            if depth == 0:
                start = i
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0 and start is not None:
                frag = s[start:i + 1]
                try:
                    obj = json.loads(frag)
                    if isinstance(obj, dict):
                        salvaged.append(obj)
                except json.JSONDecodeError:
                    pass
                start = None
    return salvaged


def _parse_questions(content):
    arr = _parse_json_array(content)
    out = []
    for q in arr:
        n = eqbank.normalize(q, "ai")
        if n and n["question"] and n["options"] and n["answer"]:
            out.append(n)
    return out


def get_lan_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.settimeout(1.5)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except OSError:
        return "127.0.0.1"


def port_in_use(host, port):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.6)
        return s.connect_ex((host, port)) == 0


def find_free_port(host, start, tries=20):
    for p in range(start, start + tries):
        if not port_in_use(host if host != "0.0.0.0" else "127.0.0.1", p):
            return p
    return start


def main():
    parser = argparse.ArgumentParser(description="kk-Ai ExamBoost Server")
    parser.add_argument("--port", type=int,
                        default=int(os.environ.get("PORT") or DEFAULT_PORT),
                        help="监听端口（默认读环境变量 PORT，其次 3000）")
    parser.add_argument("--host", default="0.0.0.0",
                        help="绑定地址：0.0.0.0 允许局域网访问，127.0.0.1 仅本机")
    parser.add_argument("--data-dir", default=str(DATA_DIR), help="学习数据目录")
    parser.add_argument("--no-auto-port", action="store_true", help="端口被占用时直接报错")
    args = parser.parse_args()

    global ROOT_STORE, BANK
    data_dir = Path(args.data_dir)
    ROOT_STORE = edata.Store(data_dir)
    BANK = eqbank.QuestionBank(APP_DIR, STORE)

    host = args.host
    port = args.port
    probe_host = "127.0.0.1" if host in ("0.0.0.0", "") else host
    if port_in_use(probe_host, port) and not args.no_auto_port:
        new_port = find_free_port(probe_host, port + 1)
        print(f"⚠️  端口 {port} 已被占用，自动改用 {new_port}")
        port = new_port

    try:
        server = ThreadingHTTPServer((host, port), Handler)
    except OSError as e:
        print(f"❌ 启动失败：{e}\n   请换个端口重试：python3 server.py --port 3001")
        sys.exit(1)
    server.daemon_threads = True

    lan = get_lan_ip()
    print(f"kk-Ai ExamBoost v{VERSION} 已启动")
    print(f"  本机访问   : http://localhost:{port}")
    if host == "0.0.0.0":
        print(f"  手机/平板  : http://{lan}:{port}  （需同一 WiFi）")
    print(f"  数据目录   : {data_dir}")
    print(f"  内置题库   : {BANK.builtin_count()} 题，用户题库 {len(BANK.user_questions())} 题")
    _cfg = llm_config()
    _ai_label = (f"自定义服务（{_cfg['base_url']}）" if _cfg.get("base_url")
                 else "后台探测中（Kilo 免费网关兜底）")
    print(f"  AI 模型    : {_ai_label}")
    print("  按 Ctrl+C 停止")
    sys.stdout.flush()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n正在关闭…")
        server.shutdown()


if __name__ == "__main__":
    main()
