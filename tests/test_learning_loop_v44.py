"""v4.4 学习闭环：模考 2.0 学情记录、批改 2.0 本地规则/合并、计划时间块回归测试。"""
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "app"))

import edata
import server


class ExamLogRouteTests(unittest.TestCase):
    """回归：GET /api/exam/logs?id= 的查询字符串值是标量，不能被当成列表取首字符。"""

    def _handler(self, query):
        class Dummy:
            def __init__(self):
                self.sent = []

            def query(self):
                return query

            def send_json(self, data, status=200):
                self.sent.append((status, data))

        dummy = Dummy()
        dummy.handle_api_get = lambda p: server.Handler.handle_api_get(dummy, p)
        return dummy

    def test_get_exam_log_by_id_uses_full_id(self):
        log = edata.build_exam_log(self._sample(), {"title": "详情回归"}, now="2026-12-30T10:00:00")
        with mock.patch.object(server, "STORE") as store:
            store.load.return_value = [log]
            h = self._handler({"id": log["id"]})
            h.handle_api_get("/api/exam/logs")
        self.assertEqual(h.sent[0][0], 200)
        self.assertEqual(h.sent[0][1]["log"]["id"], log["id"])
        detail = h.sent[0][1]["log"]["details"][0]
        self.assertEqual(detail["question"], "1+1=?")
        self.assertEqual(detail["answer"], "2")

    def test_get_exam_log_missing_returns_404(self):
        with mock.patch.object(server, "STORE") as store:
            store.load.return_value = []
            h = self._handler({"id": "exam_missing"})
            h.handle_api_get("/api/exam/logs")
        self.assertEqual(h.sent[0][0], 404)

    @staticmethod
    def _sample():
        return [{"id": "q1", "answered": True, "correct": True, "has_answer": True,
                 "user_answer": "2", "question": "1+1=?", "answer": "2", "explanation": "基础加法",
                 "options": ["1", "2"], "subject": "数学", "knowledge": "加法", "chapter": "数的运算",
                 "difficulty": 1, "type": "填空题"}]


class ExamLogTests(unittest.TestCase):
    def _details(self):
        return [
            {"id": "q1", "answered": True, "correct": True, "has_answer": True, "user_answer": "A",
             "subject": "数学", "knowledge": "一元一次方程", "chapter": "方程", "difficulty": 1, "type": "选择题"},
            {"id": "q2", "answered": True, "correct": False, "has_answer": True, "user_answer": "B",
             "subject": "数学", "knowledge": "一元一次方程", "chapter": "方程", "difficulty": 2, "type": "选择题"},
            {"id": "q3", "answered": False, "correct": None, "has_answer": True, "user_answer": "",
             "subject": "数学", "knowledge": "分数运算", "chapter": "代数", "difficulty": 1, "type": "填空题"},
            {"id": "q4", "answered": True, "correct": None, "has_answer": False, "user_answer": "自评",
             "subject": "数学", "knowledge": "开放题", "chapter": "综合", "difficulty": 3, "type": "解答题"},
        ]

    def test_build_exam_log_scoring_and_breakdowns(self):
        log = edata.build_exam_log(self._details(), {
            "title": "数学模拟", "subject": "数学", "elapsed_sec": 125, "duration_min": 30,
            "marked": 2, "difficulty": 2,
        }, now="2026-12-30T10:00:00")
        self.assertEqual(log["total"], 4)
        self.assertEqual(log["total_scored"], 3)   # 无标准答案的 q4 不计分
        self.assertEqual(log["answered"], 3)
        self.assertEqual(log["correct"], 1)
        self.assertEqual(log["wrong"], 2)          # 答错 1 + 未答 1
        self.assertEqual(log["blank"], 1)
        self.assertEqual(log["score"], 33.3)
        self.assertEqual(log["elapsed_sec"], 125)
        self.assertEqual(log["marked"], 2)
        self.assertEqual([x["name"] for x in log["by_difficulty"]], ["基础", "提高"])
        self.assertEqual(log["by_difficulty"][0], {"name": "基础", "total": 2, "correct": 1, "accuracy": 50.0})
        self.assertEqual(log["by_knowledge"][0]["name"], "分数运算")
        self.assertEqual(log["by_knowledge"][0]["accuracy"], 0.0)
        self.assertEqual(log["weak_points"][0]["name"], "分数运算")
        self.assertTrue(all("开放题" not in x["name"] for x in log["by_knowledge"]))
        self.assertEqual(len(log["details"]), 4)
        self.assertIn("comparison", log)
        brief = edata.exam_log_brief(log)
        self.assertNotIn("details", brief)
        self.assertEqual(brief["score"], 33.3)

    def test_build_exam_log_keeps_compact_question_details(self):
        ds = [{"id": "q1", "answered": True, "correct": True, "has_answer": True, "user_answer": "A",
               "question": "题干内容" * 100, "options": ["A. 1", "B. 2"], "answer": "A",
               "explanation": "解析内容" * 100, "subject": "数学"},
              {"id": "q2", "answered": False, "correct": None, "has_answer": True, "user_answer": "",
               "question": "第二题", "subject": "数学"}]
        log = edata.build_exam_log(ds, {}, now="2026-12-30T10:00:00")
        d0 = log["details"][0]
        self.assertEqual(len(d0["question"]), 240)
        self.assertEqual(d0["options"], ["A. 1", "B. 2"])
        self.assertEqual(d0["answer"], "A")
        self.assertEqual(len(d0["explanation"]), 240)
        self.assertEqual(log["details"][1]["options"], [])

    def test_build_exam_log_comparison_with_previous(self):
        prev = {"id": "exam_old", "score": 50.0, "accuracy": 50.0, "elapsed_sec": 200,
                "created": "2026-12-20T10:00:00"}
        log = edata.build_exam_log(self._details(), {"elapsed_sec": 100}, previous=prev,
                                   now="2026-12-30T10:00:00")
        comp = log["comparison"]
        self.assertEqual(comp["prev_id"], "exam_old")
        self.assertEqual(comp["score_delta"], -16.7)
        self.assertEqual(comp["duration_delta"], -100)

    def test_build_exam_log_handles_empty(self):
        log = edata.build_exam_log([], {}, now="2026-12-30T10:00:00")
        self.assertEqual(log["score"], 0.0)
        self.assertEqual(log["total"], 0)
        self.assertEqual(log["by_knowledge"], [])
        self.assertEqual(log["weak_points"], [])


class GradeRuleTests(unittest.TestCase):
    def test_rule_grades_choice_numeric_fraction_blank(self):
        clean = [
            {"no": 1, "question": "1+1", "student_answer": "2", "correct_answer": "2", "knowledge": "加法"},
            {"no": 2, "question": "分数", "student_answer": "0.5", "correct_answer": "1/2", "knowledge": "分数"},
            {"no": 3, "question": "选择", "student_answer": "B", "correct_answer": "A", "knowledge": "概念"},
            {"no": 4, "question": "空题", "student_answer": "", "correct_answer": "x=3", "knowledge": "方程"},
            {"no": 5, "question": "无标准", "student_answer": "略", "correct_answer": "", "knowledge": "开放"},
        ]
        payload = server.Handler._rule_grade_payload(clean, 100, "标准")
        results = payload["results"]
        self.assertEqual([r["correct"] for r in results], [True, True, False, False, None])
        self.assertEqual([r["score"] for r in results], [20.0, 20.0, 0.0, 0.0, 0.0])
        self.assertEqual(results[3]["error_type"], "未作答")
        self.assertEqual(results[4]["confidence"], 0.0)
        st = payload["stats"]
        self.assertEqual(st["total"], 5)
        self.assertEqual(st["score"], 40.0)
        self.assertEqual(st["accuracy"], 40.0)
        self.assertEqual(st["correct_count"], 2)
        self.assertEqual(st["blank_count"], 1)
        err_names = {x["name"] for x in st["by_error_type"]}
        self.assertIn("概念混淆", err_names)
        self.assertIn("未作答", err_names)
        self.assertNotIn("其他", err_names)  # 无标准答案的题不计入错因

    def test_rule_strict_vs_loose_text(self):
        item = {"student_answer": "因为光合作用需要阳光", "correct_answer": "光合作用需要阳光"}
        exact = {"student_answer": "光合作用需要阳光", "correct_answer": "光合作用需要阳光"}
        strict = server.Handler._rule_single_grade(item, "严格")
        loose = server.Handler._rule_single_grade(item, "宽松")
        self.assertFalse(strict["correct"])      # 多写了「因为」→ 严格模式判错
        self.assertTrue(loose["correct"])        # 宽松模式按要点包含判对
        self.assertTrue(server.Handler._rule_single_grade(exact, "严格")["correct"])
        partial_item = {"student_answer": "太阳光被大气散射", "correct_answer": "太阳光被大气散射，蓝光更容易被散射"}
        self.assertFalse(server.Handler._rule_single_grade(partial_item, "严格")["correct"])
        self.assertTrue(server.Handler._rule_single_grade(partial_item, "宽松")["correct"])

    def test_merge_ai_results_normalizes_partial_and_invalid_error_type(self):
        clean = [
            {"no": 1, "question": "解方程", "student_answer": "x=2", "correct_answer": "x=3", "knowledge": "方程"},
            {"no": 2, "question": "简答", "student_answer": "要点一", "correct_answer": "要点一、要点二", "knowledge": "概念"},
        ]
        ai = [
            {"no": 1, "correct": False, "partial": 0, "comment": "移项错", "suggestion": "注意符号",
             "knowledge": "方程", "error_type": "计算失误", "confidence": 0.92},
            {"no": 2, "correct": False, "partial": "50%", "comment": "答到一半", "suggestion": "补全要点",
             "knowledge": "概念", "error_type": "不存在的错因", "confidence": "0.8"},
        ]
        payload = server.Handler._merge_grade_results(clean, ai, "整体不错", 100, "标准")
        r1, r2 = payload["results"]
        self.assertFalse(r1["correct"])
        self.assertEqual(r1["score"], 0.0)
        self.assertEqual(r1["comment"], "移项错")
        self.assertFalse(r2["correct"])
        self.assertEqual(r2["partial"], 50.0)
        self.assertEqual(r2["score"], 25.0)
        self.assertIn(r2["error_type"], {"知识漏洞", "概念混淆", "审题偏差", "计算失误", "方法不当", "表达不规范", "粗心漏答", "未作答", "其他"})
        self.assertEqual(payload["summary"], "整体不错")
        self.assertEqual(payload["stats"]["score"], 25.0)
        self.assertEqual(payload["stats"]["partial_count"], 1)

    def test_merge_ai_results_fills_missing_with_rule(self):
        clean = [{"no": 1, "question": "1+1", "student_answer": "2", "correct_answer": "2", "knowledge": "加法"}]
        payload = server.Handler._merge_grade_results(clean, [], "", 100, "标准")
        self.assertTrue(payload["results"][0]["correct"])
        self.assertEqual(payload["stats"]["score"], 100.0)


class GradeScoreCapTests(unittest.TestCase):
    def test_caps_sum_exactly_to_total(self):
        caps = server.Handler._score_caps(100, 6)
        self.assertEqual(caps, [16.7, 16.7, 16.7, 16.7, 16.6, 16.6])
        self.assertEqual(round(sum(caps), 1), 100.0)
        self.assertEqual(server.Handler._score_caps(100, 3), [33.4, 33.3, 33.3])
        self.assertEqual(round(sum(server.Handler._score_caps(100, 3)), 1), 100.0)
        self.assertEqual(server.Handler._score_caps(0, 4), [0.0, 0.0, 0.0, 0.0])
        self.assertEqual(server.Handler._score_caps(100, 0), [])

    def test_six_correct_scores_full_100_not_100_2(self):
        clean = [{"no": i + 1, "question": f"Q{i + 1}", "student_answer": "2",
                  "correct_answer": "2", "knowledge": "加法"} for i in range(6)]
        payload = server.Handler._rule_grade_payload(clean, 100, "标准")
        self.assertEqual(round(sum(r["max_score"] for r in payload["results"]), 1), 100.0)
        self.assertEqual(payload["stats"]["max_score"], 100.0)
        self.assertEqual(payload["stats"]["score"], 100.0)
        self.assertEqual(payload["stats"]["accuracy"], 100.0)
        merged = server.Handler._merge_grade_results(clean, [], "", 100, "标准")
        self.assertEqual(round(sum(r["max_score"] for r in merged["results"]), 1), 100.0)
        self.assertEqual(merged["stats"]["score"], 100.0)


class PlanV44Tests(unittest.TestCase):
    def test_plan_has_daily_blocks_milestones_tips(self):
        plan, err = server.generate_plan({"exam_date": "2027-03-01", "daily_hours": 2, "subject": "数学"})
        self.assertEqual(err, "")
        self.assertIsInstance(plan, dict)
        blocks = plan["daily_blocks"]
        self.assertEqual([b["name"] for b in blocks], ["复习旧知", "专项学习", "练习巩固", "复盘整理"])
        self.assertEqual(sum(b["minutes"] for b in blocks), 120)
        self.assertTrue(all(b["minutes"] >= 0 for b in blocks))
        self.assertEqual(len(plan["milestones"]), 3)
        self.assertEqual(plan["milestones"][-1]["date"], "2027-03-01")
        self.assertTrue(all(m.get("measure") for m in plan["milestones"]))
        self.assertEqual(len(plan["tips"]), 4)

    def test_plan_short_horizon_still_allocates_minutes(self):
        plan, err = server.generate_plan({"exam_date": "2026-12-31", "daily_hours": 0.25, "subject": "综合"})
        self.assertEqual(err, "")
        self.assertEqual(sum(b["minutes"] for b in plan["daily_blocks"]), 15)
        self.assertTrue(all(b["minutes"] >= 0 for b in plan["daily_blocks"]))


if __name__ == "__main__":
    unittest.main()
