"""v4.0 新增能力的单元测试：智能组卷兜底、子池 facets、蓝图推荐、错题更新逻辑。"""
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "app"))

import edata
import epaper
import ek12
import ellm
import eqbank


class PaperAssemblyFallbackTests(unittest.TestCase):
    def setUp(self):
        self.pool = [
            {"id": "a1", "type": "言语理解", "question": "选词填空 1", "options": ["A. 甲", "B. 乙"], "answer": "A"},
            {"id": "a2", "type": "言语理解", "question": "选词填空 2", "options": ["A. 丙", "B. 丁"], "answer": "B"},
            {"id": "b1", "type": "数量关系", "question": "计算 1+1", "options": ["A. 1", "B. 2"], "answer": "B"},
            {"id": "c1", "type": "申论", "question": "归纳概括材料要点", "answer": "要点一；要点二"},
            {"id": "c2", "type": "申论", "question": "写一篇议论文", "answer": "略"},
        ]

    def test_default_blueprint_never_returns_empty_for_civil_service_bank(self):
        bp = epaper.normalize_blueprint(None, "考公考编")
        sections, missing = epaper.assemble_from_bank(bp, self.pool, seed=1)
        total = sum(len(s["questions"]) for s in sections)
        self.assertGreater(total, 0, "默认蓝图对真实题型必须能组出题")

    def test_choice_section_prefers_questions_with_options(self):
        bp = epaper.normalize_blueprint([
            {"type": "选择题", "count": 2, "score": 3},
            {"type": "解答题", "count": 2, "score": 10},
        ], "考公考编")
        sections, missing = epaper.assemble_from_bank(bp, self.pool, seed=7)
        self.assertEqual(len(sections[0]["questions"]), 2)
        self.assertTrue(all(len(q.get("options") or []) >= 2 for q in sections[0]["questions"]))
        self.assertEqual(len(sections[1]["questions"]), 2)
        self.assertTrue(all(not q.get("options") for q in sections[1]["questions"]))
        ids = [q["id"] for s in sections for q in s["questions"]]
        self.assertEqual(len(ids), len(set(ids)), "跨大题不能重复出题")
        self.assertEqual(sections[1]["questions"][0]["score"], 10)

    def test_does_not_mutate_source_pool(self):
        bp = epaper.normalize_blueprint([{"type": "选择题", "count": 1, "score": 5}], "通用")
        epaper.assemble_from_bank(bp, self.pool, seed=2)
        self.assertTrue(all("score" not in q for q in self.pool))

    def test_semantic_subject_word_aliases(self):
        # 公文写作题 → 主观题类
        bp = [{"section": "一、写作", "type": "公文写作", "count": 1, "score": 20}]
        sections, missing = epaper.assemble_from_bank(bp, self.pool, seed=3)
        self.assertEqual(len(sections[0]["questions"]), 1)
        self.assertEqual(sections[0]["questions"][0]["type"], "申论")

    def test_missing_reported_when_pool_smaller_than_blueprint(self):
        bp = [{"section": "一、选择题", "type": "选择题", "count": 10, "score": 3}]
        sections, missing = epaper.assemble_from_bank(bp, self.pool, seed=4)
        self.assertEqual(len(sections[0]["questions"]), 3)
        self.assertEqual(missing[0]["need"], 7)

    def test_suggest_blueprint_uses_real_types(self):
        bp = epaper.suggest_blueprint(self.pool)
        self.assertTrue(1 <= len(bp) <= 4)
        self.assertEqual(bp[0]["type"], "言语理解")
        self.assertTrue(all(s["count"] >= 1 and s["score"] >= 1 for s in bp))
        # 主观题排在选择题类之后
        types = [s["type"] for s in bp]
        if "申论" in types:
            self.assertEqual(types[-1], "申论")

    def test_suggest_blueprint_empty_pool_falls_back(self):
        bp = epaper.suggest_blueprint([])
        self.assertTrue(bp)
        self.assertEqual(bp[0]["type"], "选择题")


class FacetFilterTests(unittest.TestCase):
    def _make_bank(self):
        tmp = Path(tempfile.mkdtemp(prefix="eb_facets_"))
        bank_dir = tmp / eqbank.BANK_DIR_NAME
        bank_dir.mkdir(parents=True, exist_ok=True)
        data = [
            {"id": "q1", "stage": "测试学段甲", "subject": "测试科目甲", "type": "言语理解",
             "difficulty": 1, "question": "q1", "options": ["A", "B"], "answer": "A"},
            {"id": "q2", "stage": "测试学段甲", "subject": "测试科目乙", "type": "归纳概括",
             "difficulty": 2, "question": "q2", "answer": "要点"},
            {"id": "q3", "stage": "测试学段乙", "subject": "测试科目丙", "type": "选择题",
             "difficulty": 1, "question": "q3", "options": ["A", "B"], "answer": "B"},
        ]
        import json
        (bank_dir / "fixture.json").write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        store = edata.Store(tmp / "data")
        return eqbank.QuestionBank(tmp, store), tmp

    def test_filtered_facets(self):
        bank, _ = self._make_bank()
        all_f = bank.facets()
        self.assertGreaterEqual(all_f["total"], 3)
        self.assertEqual(bank.facets(stage="测试学段乙")["total"], 1)
        self.assertEqual(bank.facets(stage="测试学段甲")["total"], 2)
        sub = bank.facets(stage="测试学段甲", subject="测试科目甲")
        self.assertEqual(sub["total"], 1)
        self.assertEqual(list(sub["types"].keys()), ["言语理解"])
        self.assertEqual(list(sub["subjects"].keys()), ["测试学段甲/测试科目甲"])

    def test_no_filter_matches_legacy_shape(self):
        bank, _ = self._make_bank()
        f = bank.facets()
        self.assertEqual(set(f.keys()), {"stages", "subjects", "types", "knowledge", "total"})


if __name__ == "__main__":
    unittest.main()

def server_grade(question, answer):
    import server
    return server._grade_answer(question, answer)


class ProviderPriorityTests(unittest.TestCase):
    def test_custom_provider_precedes_builtin_ofm_channels(self):
        providers = [
            {"id": "ofm-forward", "available": True, "weight": 1},
            {"id": "custom", "available": True, "weight": 0},
            {"id": "kilo", "available": True, "weight": 3},
        ]
        self.assertEqual(ellm.pick_default(providers)["id"], "custom")

    def test_relay_still_precedes_custom_when_present(self):
        providers = [
            {"id": "relay", "available": True, "weight": -1},
            {"id": "custom", "available": True, "weight": 0},
        ]
        self.assertEqual(ellm.pick_default(providers)["id"], "relay")


class AnswerBatchGradingTests(unittest.TestCase):
    def test_grade_answer_normalizes_choice_letter_and_fill_punctuation(self):
        choice = {"options": ["A. 甲", "B. 乙"], "answer": "B"}
        self.assertEqual(server_grade(choice, "b "), ("B", True))
        fill = {"options": [], "answer": "2/3"}
        self.assertEqual(server_grade(fill, " 2/3。 "), ("2/3。", True))
