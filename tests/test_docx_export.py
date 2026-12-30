"""Word(.docx) 导出：用真实 Node 生成 OOXML 包，验证可被标准解析器打开且结构正确。"""
import json
import os
import shutil
import subprocess
import tempfile
import unittest
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

NODE_SCRIPT = r"""
const fs = require("fs");
const path = require("path");
const root = process.env.EB_ROOT;
const out = process.env.EB_OUT;
const W = require(path.join(root, "app/static/docx.js"));
const paper = JSON.parse(process.env.EB_PAPER);
const quiz = JSON.parse(process.env.EB_QUIZ);
fs.writeFileSync(path.join(out, "paper.docx"), W.buildPaperBytes(paper));
fs.writeFileSync(path.join(out, "quiz.docx"), W.buildQuizBytes(quiz.title, quiz.subject, quiz.questions, { includeAnswers: true, showMeta: true }));
"""

PAPER = {
    "meta": {"title": "七年级数学期中模拟卷", "subject": "数学", "stage": "初中", "duration": 90,
             "instructions": ["答题前填写姓名", "选择题用 2B 铅笔"],
             "layout": {"seal_line": True, "columns": "single", "answer_space": True,
                        "answer_card": True, "include_answers": True, "score_table": True}},
    "sections": [
        {"section": "一、选择题", "type": "选择题", "score": 3, "questions": [
            {"question": "最小的数是（ ）。", "options": ["A. -3", "B. -1", "C. 0", "D. 2"],
             "answer": "A", "explanation": "负数越小越靠左。", "score": 3},
            {"question": "2+3×4=（ ）。", "options": ["A. 20", "B. 14", "C. 12", "D. 9"],
             "answer": "B", "explanation": "先乘除后加减。", "score": 3, "ai": True},
        ]},
        {"section": "二、解答题", "type": "解答题", "score": 10, "questions": [
            {"question": "解方程 2x+5=13。", "answer": "x=4", "explanation": "移项得 2x=8。", "score": 10},
        ]},
    ],
}
QUIZ = {"title": "一元一次方程练习册", "subject": "数学", "questions": [
    {"question": "若 x=2 是 ax-4=0 的解，则 a=（ ）。", "options": ["A. 1", "B. 2", "C. 3", "D. 4"],
     "answer": "B", "explanation": "代入得 a=2。", "knowledge": "一元一次方程"},
    {"question": "解方程 3x-7=8。", "answer": "x=5", "explanation": "3x=15。", "knowledge": "一元一次方程"},
]}


@unittest.skipUnless(shutil.which("node"), "需要 Node.js 运行前端 DOCX 生成器")
class DocxExportTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        env = dict(os.environ, EB_ROOT=str(ROOT), EB_OUT=cls.tmp.name,
                   EB_PAPER=json.dumps(PAPER, ensure_ascii=False),
                   EB_QUIZ=json.dumps(QUIZ, ensure_ascii=False))
        subprocess.run(["node", "-e", NODE_SCRIPT], check=True, env=env, cwd=str(ROOT))
        cls.paper = Path(cls.tmp.name) / "paper.docx"
        cls.quiz = Path(cls.tmp.name) / "quiz.docx"

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def _open_zip(self, path):
        z = zipfile.ZipFile(path)
        self.assertIsNone(z.testzip())
        names = set(z.namelist())
        for required in ("[Content_Types].xml", "_rels/.rels", "word/document.xml",
                         "word/styles.xml", "word/_rels/document.xml.rels"):
            self.assertIn(required, names)
        for name in names:
            if name.endswith(".xml") or name.endswith(".rels"):
                ET.fromstring(z.read(name))  # 所有 XML 必须合法
        return z

    def test_paper_docx_is_valid_ooxml_with_tables_and_answers(self):
        z = self._open_zip(self.paper)
        doc = z.read("word/document.xml").decode("utf-8")
        for needle in ("七年级数学期中模拟卷", "考生须知", "姓名", "答题卡（选择题）",
                       "参考答案与解析", "AI 生成，请审核", "x=4", "<w:tbl>"):
            self.assertIn(needle, doc)
        self.assertNotIn("undefined", doc)

    def test_quiz_docx_is_valid_and_editable(self):
        z = self._open_zip(self.quiz)
        doc = z.read("word/document.xml").decode("utf-8")
        for needle in ("一元一次方程练习册", "使用说明", "参考答案与解析", "x=5", "知识点：一元一次方程"):
            self.assertIn(needle, doc)
        try:
            from docx import Document  # 可选：本机装了 python-docx 时再用真实 Word 库打开一次
        except Exception:
            return
        d = Document(str(self.quiz))
        text = "\n".join(p.text for p in d.paragraphs if p.text.strip())
        self.assertIn("一元一次方程练习册", text)
        self.assertIn("参考答案与解析", text)
        dp = Document(str(self.paper))
        self.assertEqual(len(dp.tables), 2)  # 得分框 + 选择题答题卡
        self.assertIn("七年级数学期中模拟卷", "\n".join(p.text for p in dp.paragraphs))


if __name__ == "__main__":
    unittest.main()
