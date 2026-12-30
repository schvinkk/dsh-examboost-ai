"""v4.3 试卷工坊：原卷扫描还原 / 版式模板 / 同款组卷 / 专业打印排版回归测试。"""
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "app"))

import epaper
import server

SAMPLE = """XX中学2026学年第一学期期中考试七年级数学试卷
考试时间：120分钟 满分：120分
考生须知：
1. 本试卷共三大题，满分120分。
2. 答题前请填写姓名和学号。
3. 考试结束后将试卷交回。
密封线内不要答题
一、选择题（每题3分，共12分）
1. 下列各数中最小的是（ ） A. -3 B. 0 C. 1 D. 2
2. 计算 2+3 的结果是（ ）
A. 4
B. 5
C. 6
D. 7
二、填空题（每题4分，共8分）
3. 计算：2+3=____。
4. 若 x+1=3，则 x=____。
三、解答题（每题10分，共20分）
5. 解方程：2x+1=7。
6. 证明：三角形内角和为180度。
参考答案
1. A
2. B
3. 5
4. 2
5. x=3
6. 略
"""


class PaperParserTests(unittest.TestCase):
    def test_deterministic_parser_extracts_sections_options_and_answers(self):
        parsed = epaper.parse_paper_text(SAMPLE)
        self.assertIsNotNone(parsed)
        secs = parsed["sections"]
        self.assertEqual([s["type"] for s in secs], ["选择题", "填空题", "解答题"])
        self.assertEqual([s["count"] for s in secs], [2, 2, 2])
        self.assertEqual([s["score"] for s in secs], [3, 4, 10])
        # 考生须知里的 1./2. 不能被误识别成题目
        self.assertEqual([q["number"] for s in secs for q in s["questions"]], [1, 2, 3, 4, 5, 6])
        # 同行选项与分行选项都拆成 4 个
        self.assertEqual([len(q["options"]) for q in secs[0]["questions"]], [4, 4])
        self.assertEqual([q["answer"] for s in secs for q in s["questions"]], ["A", "B", "5", "2", "x=3", "略"])
        # 版式信息
        tpl = parsed["template"]
        self.assertEqual(tpl["duration"], 120)
        self.assertIn("密封线内不要答题", tpl["instructions"])
        self.assertTrue(tpl["layout"]["seal_line"])
        self.assertEqual(tpl["layout"]["columns"], "double")
        self.assertTrue(tpl["layout"]["include_answers"])
        self.assertEqual(tpl["subject"], "数学")
        self.assertEqual(tpl["stage"], "初中")

    def test_gaokao_style_colon_headers_are_cleaned(self):
        text = """2026年高考数学模拟卷
一、选择题：本题共2小题，每小题5分，共10分。在每小题给出的四个选项中，只有一项是符合题目要求的。
1. 已知集合A={1,2}，则（ ） A. 1∈A B. 0∈A
2. 函数y=x+1在x=1处的值为（ ） A. 1 B. 2
二、解答题：本题共1小题，共10分。
3. 求函数y=x^2的导数。"""
        parsed = epaper.parse_paper_text(text)
        self.assertEqual([s["section"] for s in parsed["sections"]], ["一、选择题", "二、解答题"])
        self.assertEqual([s["count"] for s in parsed["sections"]], [2, 1])
        self.assertEqual([s["score"] for s in parsed["sections"]], [5, 10])

    def test_reconstruct_keeps_original_questions_and_layout(self):
        paper = epaper.reconstruct_from_text(SAMPLE)
        self.assertIsNotNone(paper)
        meta = paper["meta"]
        self.assertEqual(meta["title"], "XX中学2026学年第一学期期中考试七年级数学试卷")
        self.assertEqual(meta["duration"], 120)
        self.assertEqual(meta["source"], "原卷还原（原题重排）")
        self.assertTrue(meta["layout"]["seal_line"])
        self.assertEqual(len(paper["sections"]), 3)
        qs = [q for s in paper["sections"] for q in s["questions"]]
        self.assertEqual(len(qs), 6)
        self.assertTrue(all(q["source"] == "原卷还原" and q["score"] > 0 for q in qs))
        self.assertEqual(qs[0]["answer"], "A")

    def test_parse_reconstructed_falls_back_to_rule_when_ai_json_broken(self):
        paper = epaper.parse_reconstructed("这不是 JSON", SAMPLE)
        self.assertIsNotNone(paper)
        self.assertEqual(paper["meta"]["source"], "原卷还原（原题重排）")

    def test_parse_reconstructed_accepts_ai_json_and_defaults(self):
        raw = """```json
        {"title":"AI还原卷","subject":"数学","stage":"初中","duration_minutes":90,
         "instructions":["1. 闭卷考试","2. 使用2B铅笔"],
         "layout":{"seal_line":false,"columns":"single","answer_card":true,"include_answers":true,"score_table":false},
         "sections":[{"section":"一、选择题","type":"选择题","score_each":5,"note":"单选",
           "questions":[{"question":"1+1=?","options":["A. 1","B. 2","C. 3"],"answer":"B. 2","explanation":"基础"}]}]}
        ```"""
        paper = epaper.parse_reconstructed(raw, SAMPLE)
        self.assertEqual(paper["meta"]["title"], "AI还原卷")
        self.assertIn("AI", paper["meta"]["source"])
        self.assertFalse(paper["meta"]["seal_line"])
        self.assertTrue(paper["meta"]["answer_card"])
        self.assertFalse(paper["meta"]["score_table"])
        q = paper["sections"][0]["questions"][0]
        self.assertEqual(q["answer"], "B")
        self.assertEqual(q["score"], 5)
        self.assertEqual(paper["meta"]["instructions"], ["闭卷考试", "使用2B铅笔"])


class TemplateTests(unittest.TestCase):
    def test_parse_and_sanitize_template_drops_raw_text_and_unknown_fields(self):
        raw = """{"title_example":"七年级期中卷","title_style":"学校+学期+科目","subject":"数学",
          "school":"实验中学","exam_note":"闭卷 90分钟","instructions":["1. 带计算器","2. 写清步骤"],
          "sections":[{"section":"一、选择题","type":"选择题","count":10,"score_each":3,"note":"单选","answer_space":false}],
          "layout":{"seal_line":true,"columns":"double","answer_space":true,"answer_card":true,"include_answers":false,"score_table":false},
          "duration_minutes":90,"total_score":30,"stage":"初中"}"""
        tpl = epaper.parse_template(raw)
        self.assertEqual(tpl["title_example"], "七年级期中卷")
        self.assertEqual(tpl["instructions"], ["带计算器", "写清步骤"])
        self.assertTrue(tpl["layout"]["answer_card"])
        self.assertTrue(tpl["layout"]["columns"] == "double")
        self.assertFalse(tpl["layout"]["score_table"])
        dirty = dict(tpl, source_text="原卷原文不该落盘", raw="whatever", questions=[{"question": "原题"}])
        clean = epaper.sanitize_template(dirty)
        self.assertNotIn("source_text", clean)
        self.assertNotIn("raw", clean)
        self.assertNotIn("questions", clean)
        self.assertEqual(clean["school"], "实验中学")
        self.assertEqual(clean["instructions"], ["带计算器", "写清步骤"])

    def test_rule_template_prompt_and_reconstruct_prompt_carry_privacy_contract(self):
        self.assertIn("不要输出原题", epaper.template_prompt("x"))
        self.assertIn("绝不编造答案", epaper.reconstruct_prompt("x"))


class RenderTests(unittest.TestCase):
    def _paper(self, **layout):
        base = {"seal_line": True, "columns": "single", "answer_space": True,
                "answer_card": True, "include_answers": True, "score_table": True}
        base.update(layout)
        return {
            "id": "p_test",
            "meta": {"title": "期末冲刺卷", "subject": "数学", "stage": "初中", "duration": 90,
                     "school": "实验中学", "exam_note": "闭卷", "instructions": ["写清姓名", "不得使用计算器"],
                     "layout": base, "source": "测试"},
            "sections": [
                {"section": "一、选择题", "type": "选择题", "score": 3, "note": "单选", "questions": [
                    {"question": "1+1=?", "options": ["A. 1", "B. 2", "C. 3"], "answer": "B", "score": 3},
                ]},
                {"section": "二、解答题", "type": "解答题", "score": 10, "note": "写过程", "questions": [
                    {"question": "解方程：2x+1=7。", "options": [], "answer": "x=3", "score": 10},
                ]},
            ],
        }

    def test_render_includes_notice_seal_note_card_answer_space_and_answers(self):
        html = epaper.render_paper_html(self._paper())
        for needle in ("考生须知", "写清姓名", "密────────封", "@page", "（单选）", "（写过程）",
                       "answer-space tall", "答题卡（选择题）", "参考答案与解析", "x=3", "class=\"opts single\""):
            self.assertIn(needle, html, needle)

    def test_render_respects_layout_toggles_and_double_columns(self):
        html = epaper.render_paper_html(self._paper(seal_line=False, answer_card=False,
                                                    include_answers=False, score_table=False,
                                                    columns="double", answer_space=False))
        self.assertNotIn("密────────封", html)
        self.assertNotIn("答题卡（选择题）", html)
        self.assertNotIn("参考答案与解析", html)
        self.assertNotIn("得 分", html)
        self.assertNotIn('<div class="answer-space', html)
        self.assertIn('class="opts "', html)

    def test_render_keeps_newlines_in_stem(self):
        paper = self._paper()
        paper["sections"][1]["questions"][0]["question"] = "阅读材料：\n第一段\n回答问题"
        html = epaper.render_paper_html(paper)
        self.assertIn("第一段<br>回答问题", html)


class EndpointTests(unittest.TestCase):
    def _call(self, handler, body):
        captured = {}

        class Fake:
            def send_json(self, obj, status=200):
                captured.update(status=status, body=obj)

            def send_html(self, html, status=200):
                captured.update(status=status, html=html)

        server.Handler.__dict__[handler].__get__(Fake(), Fake) if False else None
        getattr(server.Handler, handler)(Fake(), body)
        return captured

    def test_recognize_template_rule_never_returns_raw_text(self):
        out = self._call("handle_recognize_template", {"text": SAMPLE, "engine": "rule", "name": "测试模板"})
        self.assertEqual(out["status"], 200)
        tpl = out["body"]["template"]
        self.assertTrue(out["body"]["ok"])
        self.assertNotIn("source_text", tpl)
        self.assertEqual(len(tpl["sections"]), 3)
        self.assertIn("未保存", out["body"]["privacy"])

    def test_reconstruct_rule_returns_transient_paper(self):
        out = self._call("handle_paper_reconstruct", {"text": SAMPLE, "engine": "rule"})
        self.assertEqual(out["status"], 200)
        paper = out["body"]["paper"]
        self.assertEqual(paper["meta"]["engine"], "rule")
        self.assertEqual(sum(len(s["questions"]) for s in paper["sections"]), 6)
        self.assertNotIn("source_text", paper["meta"])

    def test_save_template_strips_private_fields(self):
        fake_store = SimpleNamespace(data=[], load=lambda key, default: fake_store.data,
                                    save=lambda key, value: setattr(fake_store, "data", value))
        with mock.patch.object(server, "STORE", fake_store):
            out = self._call("handle_save_template", {
                "template": {"id": "tpl_1", "name": "我的模板", "source_text": "秘密原文",
                             "sections": [{"section": "一、选择题", "type": "选择题", "count": 5, "score": 3}]},
            })
        self.assertTrue(out["body"]["ok"])
        saved = fake_store.data[0]
        self.assertNotIn("source_text", saved)
        self.assertIn("layout", saved)

    def test_paper_brief_exposes_source_for_library(self):
        paper = epaper.reconstruct_from_text(SAMPLE)
        brief = epaper.paper_brief(paper)
        self.assertEqual(brief["source"], "原卷还原（原题重排）")
        self.assertEqual(brief["questions"], 6)

    def test_paper_render_supports_transient_paper(self):
        paper = epaper.reconstruct_from_text(SAMPLE)
        out = self._call("handle_paper_render", {"paper": paper})
        self.assertEqual(out["status"], 200)
        self.assertIn("考生须知", out["html"])
        self.assertIn("参考答案与解析", out["html"])


class FrontendAndEdgeContractTests(unittest.TestCase):
    def test_frontend_has_multifile_upload_ocr_reconstruct_preview(self):
        js = (ROOT / "app" / "static" / "app.js").read_text(encoding="utf-8")
        for needle in ("extractPaperFiles", "tplDocs", "capture=\"environment\"", "multiple",
                       "dragenter", "paste", "/api/paper/reconstruct", "openPaperPreview",
                       "openPrintPreview", '"mixed"', "不保存原文件", "本地规则"):
            self.assertIn(needle, js, needle)
        self.assertIn('id="tplDocs" accept=".pdf,.docx,.txt,.md,image/png,image/jpeg,image/webp,image/bmp" multiple', js)
        self.assertIn("检测到扫描版 PDF", js)
        self.assertIn("fetchPaperHtml", js)

    def test_edge_has_parity_routes_and_no_raw_template_storage(self):
        ts = (ROOT / "supabase" / "functions" / "examboost-data" / "index.ts").read_text(encoding="utf-8")
        domain = (ROOT / "supabase" / "functions" / "examboost-data" / "domain.mjs").read_text(encoding="utf-8")
        self.assertIn('route === "/api/paper/reconstruct"', ts)
        self.assertIn("paperSanitizeTemplate", ts)
        self.assertIn("paperParseReconstructed", ts)
        self.assertNotIn("source_text", ts)
        self.assertNotIn("source_text", domain)
        for fn in ("parsePaperText", "paperReconstructFromText", "paperReconstructPrompt",
                   "paperParseReconstructed", "paperSanitizeTemplate"):
            self.assertIn(f"export function {fn}", domain)
        self.assertIn("混合", ts)


if __name__ == "__main__":
    unittest.main()
