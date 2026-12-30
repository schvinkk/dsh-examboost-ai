"""v4.2 学习科学内核（主动回忆 / FSRS / 交错练习 / 错因 / 掌握度地图）与开放资源检索回归测试。"""
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "app"))

import edata
import server


class OpenResourcesTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.resources = json.loads((ROOT / "app" / "open_resources.json").read_text(encoding="utf-8"))

    def test_resource_catalog_is_rich_unique_and_licensed(self):
        res = self.resources
        self.assertGreaterEqual(len(res), 53)
        ids = [r["id"] for r in res]
        self.assertEqual(len(ids), len(set(ids)), "资源 id 必须唯一")
        for r in res:
            for key in ("id", "name", "group", "url", "license", "desc"):
                self.assertTrue(str(r.get(key) or "").strip(), f"{r.get('id')} 缺少 {key}")
            self.assertTrue(r["url"].startswith("https://"), r["id"])

    def test_catalog_covers_oer_academic_and_learning_science(self):
        ids = {r["id"] for r in self.resources}
        groups = {r["group"] for r in self.resources}
        for must in ("openstax", "libretexts", "phet", "oercommons", "khan-academy", "mit-ocw",
                     "openalex", "semantic-scholar", "arxiv", "doaj", "fsrs", "testing-effect",
                     "interleaving", "distributed-practice", "power-of-feedback"):
            self.assertIn(must, ids)
        for g in ("开放教材与课程", "国内官方免费平台", "开放学术检索", "学习科学与算法方法"):
            self.assertIn(g, groups)
        integrated = [r for r in self.resources if r.get("integrated")]
        self.assertGreaterEqual(len(integrated), 4)
        selfassert = {r["id"] for r in integrated}
        self.assertTrue({"cn-math-taxonomy", "gongkao-zhenti", "kaoyan-english", "chinese-poetry"} <= selfassert)
        self.assertGreaterEqual(sum(1 for r in self.resources if r.get("applied")), 9)
        self.assertGreaterEqual(sum(1 for r in self.resources if r.get("search_url")), 17)

    def test_search_links_are_generated_and_encoded(self):
        data = server.open_resources_search("分数 函数", live=False, resources=self.resources)
        self.assertEqual(data["query"], "分数 函数")
        self.assertEqual(data["live"], [])
        self.assertGreaterEqual(len(data["links"]), 17)
        for link in data["links"]:
            self.assertIn("%E5%88%86%E6%95%B0%20%E5%87%BD%E6%95%B0", link["url"])
            self.assertTrue(link["url"].startswith("https://"))
        self.assertTrue(any(l["id"] == "openalex" for l in data["links"]))
        self.assertEqual(server.open_resources_search("", live=False, resources=self.resources)["links"], [])

    def test_live_openalex_results_are_attached_when_available(self):
        fake = [{"title": "Test-Enhanced Learning", "year": 2006, "url": "https://example.org", "is_oa": True}]
        with mock.patch.object(server, "_openalex_search", return_value=fake) as m:
            data = server.open_resources_search("testing effect", live=True, resources=self.resources)
        m.assert_called_once()
        self.assertEqual(data["live_count"], 1)
        self.assertEqual(data["live_source"], "OpenAlex")

    def test_live_search_degrades_silently_on_network_error(self):
        with mock.patch.object(server.urllib.request, "urlopen", side_effect=OSError("offline")):
            self.assertEqual(server._openalex_search("x"), [])


class ReviewEnrichmentTests(unittest.TestCase):
    def test_enriches_fsrs_cards_with_probability_and_keeps_legacy_cards(self):
        cards = [
            {"id": "c1", "question": "Q1", "stability": 10, "last_review": "2026-12-25T08:00:00"},
            {"id": "c2", "question": "Q2"},
        ]
        out = server.enrich_review_cards(cards)
        self.assertEqual(out[0]["stability_days"], 10.0)
        self.assertIsInstance(out[0]["retrievability"], int)
        self.assertGreaterEqual(out[0]["retrievability"], 0)
        self.assertLessEqual(out[0]["retrievability"], 100)
        self.assertIsNone(out[1]["retrievability"])
        self.assertIsNone(out[1]["stability_days"])
        self.assertNotIn("stability_days", cards[0], "不能修改原卡片对象")

    def test_review_frontend_is_recall_first(self):
        js = (ROOT / "app" / "static" / "app.js").read_text(encoding="utf-8")
        html = (ROOT / "app" / "index.html").read_text(encoding="utf-8")
        self.assertIn("function loadReview", js)
        self.assertIn("revealReview", js)
        self.assertIn("hintReview", js)
        self.assertIn("rvAns-", js)
        self.assertIn("hidden>", js.replace(" ", "").replace("\n", ""))
        self.assertIn("FSRS-5", html)
        self.assertIn("主动回忆", html)


class InterleaveTests(unittest.TestCase):
    def test_pick_interleaved_mixes_chapters_and_never_duplicates(self):
        pool = [
            {"id": f"{ch}{i}", "chapter": ch} for ch in ("A", "B", "C") for i in range(4)
        ]
        picked, mixed = server.pick_interleaved(pool, 6)
        self.assertEqual(len(picked), 6)
        self.assertEqual(len({q["id"] for q in picked}), 6)
        self.assertEqual(mixed, 3)
        chapters = [q["chapter"] for q in picked]
        self.assertGreaterEqual(len(set(chapters)), 2)
        self.assertGreaterEqual(chapters.count("A"), 1)

    def test_pick_interleaved_handles_missing_chapter_and_empty(self):
        pool = [{"id": "a", "knowledge": "K1"}, {"id": "b", "knowledge": "K2"}, {"id": "c"}]
        picked, mixed = server.pick_interleaved(pool, 10)
        self.assertEqual(len(picked), 3)
        self.assertEqual(mixed, 3)
        self.assertEqual(server.pick_interleaved([], 5), ([], 0))

    def test_frontend_exposes_interleave_mode(self):
        html = (ROOT / "app" / "index.html").read_text(encoding="utf-8")
        js = (ROOT / "app" / "static" / "app.js").read_text(encoding="utf-8")
        self.assertIn('data-m="interleave"', html)
        self.assertIn('mode: "interleave"', js)
        self.assertIn("交错练习", js)

    def test_frontend_has_error_diagnosis_chips(self):
        js = (ROOT / "app" / "static" / "app.js").read_text(encoding="utf-8")
        self.assertIn("markReason", js)
        for r in ("概念不清", "审题偏差", "计算失误", "记忆遗忘", "方法不当", "粗心大意"):
            self.assertIn(r, js)


class DummyHandler:
    _parent_brief = staticmethod(server.Handler._parent_brief)
    _student_tips = staticmethod(server.Handler._student_tips)

    def __init__(self):
        self.data = None

    def send_json(self, data, status=200):
        self.data = data


class MasteryReportTests(unittest.TestCase):
    def _run_report(self, store_data, role="student"):
        tmp = Path(tempfile.mkdtemp(prefix="eb_report_"))
        store = edata.Store(tmp)
        for name, val in store_data.items():
            store.save(name, val)
        dummy = DummyHandler()
        with mock.patch.object(server, "STORE", store):
            server.Handler.handle_report(dummy, {"role": role})
        return dummy.data

    def test_report_adds_mastery_map_and_ordered_next_steps(self):
        report = self._run_report({
            edata.F_STATS: {"total": 10, "correct": 5, "by_subject": {"数学": {"total": 10, "correct": 5}}},
            edata.F_MISTAKES: [{"id": "m1", "status": "待复习", "reason": "概念不清"}],
            edata.F_KNOWLEDGE: {
                "数学": {"prob": 0.3},
                "英语": {"prob": 0.65},
                "语文": {"prob": 0.85},
            },
            edata.F_CARDS: [{"id": "c1", "due": "2020-01-01"}],
            edata.F_CHECKIN: [],
            edata.F_PAPERS: [],
        })
        self.assertEqual([x["level"] for x in report["mastery_map"]],
                         ["初识", "巩固", "掌握"])
        self.assertEqual(report["mastery_summary"], {"掌握": 1, "巩固": 1, "初识": 1, "未开始": 0})
        self.assertEqual([s["action"] for s in report["next_steps"]],
                         ["review", "mistakes", "practice_weak"])
        self.assertIn("到期复习", report["next_steps"][0]["title"])
        self.assertIn("数学", report["next_steps"][2]["title"])

    def test_report_empty_data_suggests_interleaved_practice(self):
        report = self._run_report({})
        self.assertEqual(report["mastery_map"], [])
        self.assertEqual(report["next_steps"][0]["action"], "practice_interleave")
        self.assertEqual(report["next_steps"][0]["cta"], "来一组交错练习")

    def test_version_and_docs_exist(self):
        self.assertEqual(server.VERSION, "4.3.0")
        js = (ROOT / "app" / "static" / "app.js").read_text(encoding="utf-8")
        self.assertIn("v4.3.0", js)
        self.assertTrue((ROOT / "docs" / "LEARNING-SCIENCE.md").is_file())
        doc = (ROOT / "docs" / "LEARNING-SCIENCE.md").read_text(encoding="utf-8")
        self.assertIn("Roediger", doc)
        self.assertIn("Rohrer", doc)
        self.assertIn("FSRS", doc)


if __name__ == "__main__":
    unittest.main()
