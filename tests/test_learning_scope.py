"""v4.1 学习范围（学段→年级→科目→章节→知识点→题型→难度）回归测试。"""
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "app"))

import core
import edata
import eqbank


class GradeScopeTests(unittest.TestCase):
    def _make_bank(self):
        tmp = Path(tempfile.mkdtemp(prefix="eb_scope_"))
        bank_dir = tmp / eqbank.BANK_DIR_NAME
        bank_dir.mkdir(parents=True, exist_ok=True)
        data = [
            {"id": "m3a", "stage": "小学", "grade": 3, "chapter": "分数的初步认识", "subject": "数学",
             "type": "选择题", "difficulty": 1, "knowledge": "认识二分之一", "question": "1/2 怎么读？",
             "options": ["A. 一半", "B. 两倍"], "answer": "A"},
            {"id": "m3b", "stage": "小学", "grade": 3, "chapter": "分数的初步认识", "subject": "数学",
             "type": "判断题", "difficulty": 2, "knowledge": "同分母分数加减", "question": "1/4+2/4=3/4。",
             "options": ["A. 正确", "B. 错误"], "answer": "A"},
            {"id": "m4", "stage": "小学", "grade": 4, "chapter": "小数的意义", "subject": "数学",
             "type": "选择题", "difficulty": 1, "knowledge": "小数读法", "question": "0.5 读作？",
             "options": ["A. 零点五", "B. 五"], "answer": "A"},
            {"id": "e7", "stage": "初中", "grade": 7, "chapter": "有理数", "subject": "数学",
             "type": "选择题", "difficulty": 1, "knowledge": "相反数", "question": "-3 的相反数是？",
             "options": ["A. 3", "B. -3"], "answer": "A"},
            {"id": "c11", "stage": "高中", "grade": 11, "chapter": "选修下", "subject": "数学",
             "type": "填空题", "difficulty": 3, "knowledge": "导数", "question": "f(x)=x² 的导数是____。"},
            {"id": "c14", "stage": "高中", "grade": 14, "chapter": "选修进阶", "subject": "数学",
             "type": "选择题", "difficulty": 2, "knowledge": "积分", "question": "∫x dx = ?",
             "options": ["A. x²/2", "B. x²"], "answer": "A"},
        ]
        (bank_dir / "fixture.json").write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        store = edata.Store(tmp / "data")
        return eqbank.QuestionBank(tmp, store)

    def test_grade_matches_single_range_and_invalid(self):
        self.assertTrue(eqbank.grade_matches(3, "3"))
        self.assertFalse(eqbank.grade_matches(4, "3"))
        self.assertTrue(eqbank.grade_matches(14, "13-16"))
        self.assertTrue(eqbank.grade_matches(16, "13-16"))
        self.assertFalse(eqbank.grade_matches(12, "13-16"))
        self.assertFalse(eqbank.grade_matches(0, "3"))
        self.assertFalse(eqbank.grade_matches(None, "3"))
        self.assertTrue(eqbank.grade_matches(7, ""))

    def test_query_by_grade_and_chapter(self):
        bank = self._make_bank()
        self.assertEqual([q["id"] for q in bank.query(stage="小学", grade="3")], ["m3a", "m3b"])
        self.assertEqual([q["id"] for q in bank.query(stage="小学", grade="3", chapter="分数的初步认识")], ["m3a", "m3b"])
        self.assertEqual([q["id"] for q in bank.query(stage="小学", grade="3", chapter="小数的意义")], [])
        self.assertEqual([q["id"] for q in bank.query(grade="13-16")], ["c14"])
        self.assertEqual([q["id"] for q in bank.query(stage="初中", grade="7", chapter="有理数")], ["e7"])

    def test_facets_v2_cascades_by_grade_chapter_type_difficulty(self):
        bank = self._make_bank()
        f = bank.facets_v2(stage="小学", grade="3", subject="数学")
        self.assertEqual(f["total"], 2)
        self.assertEqual(f["chapters"], {"分数的初步认识": 2})
        self.assertEqual(f["types"], {"选择题": 1, "判断题": 1})
        self.assertEqual(f["difficulties"], {"1": 1, "2": 1})
        self.assertEqual(set(f["knowledge"]), {"认识二分之一", "同分母分数加减"})
        # 学段内的年级列表仍保留同级其他年级，方便切换
        self.assertEqual(f["grades"]["3"], 2)
        self.assertEqual(f["grades"]["4"], 1)
        f2 = bank.facets_v2(stage="小学", grade="3", subject="数学", chapter="分数的初步认识", qtype="选择题")
        self.assertEqual(f2["total"], 1)
        self.assertEqual(f2["difficulties"], {"1": 1})
        f3 = bank.facets_v2(stage="小学", grade="3", subject="数学", chapter="分数的初步认识", difficulty=2)
        self.assertEqual(f3["total"], 1)

    def test_facets_v2_keyword_and_chapter_narrowing(self):
        bank = self._make_bank()
        f = bank.facets_v2(stage="初中", subject="数学", chapter="有理数", keyword="相反数")
        self.assertEqual(f["total"], 1)
        self.assertEqual(f["chapters"], {"有理数": 1})
        empty = bank.facets_v2(stage="初中", subject="数学", keyword="不存在的关键词")
        self.assertEqual(empty["total"], 0)

    def test_normalize_preserves_grade_and_chapter(self):
        q = eqbank.normalize({"question": "题干", "grade": 3, "chapter": "分数的初步认识", "stage": "小学"})
        self.assertEqual(q["grade"], 3)
        self.assertEqual(q["chapter"], "分数的初步认识")


class ProfileGradeTests(unittest.TestCase):
    def test_profile_grade_validation_and_greeting(self):
        p = core.normalize_profile({"stage": "parent", "goal": "辅导作业", "grade": "3", "onboarded": True})
        self.assertEqual(p["grade"], "3")
        self.assertIn("孩子三年级", core.profile_greeting(p))
        t = core.normalize_profile({"stage": "teacher", "goal": "备课", "grade": "8", "onboarded": True})
        self.assertIn("教初二", core.profile_greeting(t))
        s = core.normalize_profile({"stage": "primary", "goal": "数学", "grade": "4", "onboarded": True})
        self.assertIn("四年级", core.profile_greeting(s))
        # 非法/超范围年级回退为空
        self.assertEqual(core.normalize_profile({"grade": "99"})["grade"], "")
        self.assertEqual(core.normalize_profile({"grade": "abc"})["grade"], "")
        self.assertEqual(core.normalize_profile({"grade": "13-16"})["grade"], "13-16")


class GroundedPromptScopeTests(unittest.TestCase):
    def test_prompt_contains_grade_difficulty_and_question_type(self):
        mat = {"name": "数学笔记", "passages": [{"text": "三角形内角和为 180 度。"}]}
        p = core.build_grounded_generate_prompt(mat, 5, "数学", "混合题型", grade="初二", difficulty="冲刺")
        self.assertIn("初二", p)
        self.assertIn("冲刺", p)
        self.assertIn("混合题型", p)
        self.assertIn("判断题", p)
        self.assertIn("type(题型", p)
        p2 = core.build_grounded_generate_prompt(mat, 3, "语文", "判断题", grade="三年级", difficulty="基础")
        self.assertIn("三年级", p2)
        self.assertIn("A. 正确", p2)
        self.assertIn("A（正确）", p2)


if __name__ == "__main__":
    unittest.main()
