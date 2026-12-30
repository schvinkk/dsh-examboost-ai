# ExamBoost v4.4.0 产品对标与设计依据

> 目标：把 ExamBoost 做成普通学生、家长、老师都能直接上手的学习产品，而不是「功能堆叠」。以下记录本轮实际参考的公开产品做法与学习科学依据，以及它们在本项目里的落点。所有外部链接均为公开资料；产品形态会持续更新，描述以链接页面为准。

## 一、对标对象与借鉴点

| 维度 | 行业参考 | 公开做法 | ExamBoost v4.4 的落地 |
| --- | --- | --- | --- |
| 掌握学习与练习反馈 | Khan Academy 掌握学习（Course/Unit Mastery） | 按技能/单元追踪掌握度，练习提供即时解释与提示，掌握后再推进 | 学情报告掌握度地图（BKT）、答错即时解析、模考按知识点/章节/难度/题型四维拆解、薄弱点定向强化与「下一步」建议 |
| 连续学习与每日习惯 | Duolingo Streak / Daily Practice | 用连续天数、轻量目标与清晰进度降低每天启动成本 | 首页「今日学习任务」自动判定 4 项（题量/复习/错题/模考），连续学习胶囊与今日一练；不靠手动打卡也能反馈真实进度 |
| 拍照/作业批改 | 小猿 AI（拍照检查、作业批改、AI 讲解） | 多题拍照/上传后逐题判对错、给解析与薄弱点，支持整页批改 | 批改中心 2.0：多图 OCR、逐行粘贴、科目/严格度/总分/引擎可选；本地规则离线兜底，AI 缺题自动回退；老师逐题改判与自定义得分实时重算；一键加入错题本/打印报告 |
| 试卷与可编辑交付 | 教师常用的 Word 排版工作流（学校/机构模板习惯） | 老师拿到试卷后需要能改题、改分值、换题、打印或转 PDF | 纯前端零依赖 `.docx` 导出：A4、密封线、考生信息/得分表、单双栏、作答横线、答题卡、参考答案与解析页；覆盖试卷工坊、模考、资料出题、错题本等出口 |
| 低门槛首启体验 | 主流教育 App 的分层画像引导 | 先问身份/年级/目标，再匹配内容，避免一上来就刷题 | 首启画像 3 步（身份 → 目标/年级 → 资料情况），学段卡一屏放完；首页按画像生成今日任务与建议；家长/教师/学生各有对应入口 |

## 二、学习科学依据（延续 v4.2）

- **主动回忆与间隔复习**：复习先给题，支持「提示 → 看答案 → 自评」；FSRS-5 调度，见 [docs/LEARNING-SCIENCE.md](LEARNING-SCIENCE.md)。
- **检索练习与即时反馈**：刷题答完立即判分、给解析与错因；模考交卷后逐题解析并支持只重做失分题。
- **交错练习**：同范围跨章节混合抽题，避免按单一题型机械重复。
- **掌握度而非完成量**：BKT 掌握概率分为掌握/巩固/初识/未开始，薄弱点优先进入今日任务。
- **形成性评价**：批改中心把总分、错因分布、薄弱知识点、教师改判放在同一页，面向下一步教学决策，而不只是打一个分数。

## 三、公开参考链接

- Khan Academy — What is self-paced Mastery: <https://support.khanacademy.org/hc/en-us/articles/360007253831-What-is-self-paced-Mastery->
- Khan Academy — Course and Unit Mastery: <https://support.khanacademy.org/hc/en-us/articles/115002552631-What-are-Course-and-Unit-Mastery>
- Khan Academy — Mastery help: <https://support.khanacademy.org/hc/en-us/articles/5548760867853>
- Duolingo — What is a streak: <https://www.duolingo.com/help/what-is-a-streak> · <https://www.duolingo.cn/help/5/what-is-a-streak>
- 小猿 AI 学习机: <https://xykspt.yuanfudao.com/> · 小猿口算 FAQ: <https://kousuan.yuanfudao.com/faq>
- 小猿 AI 相关公开报道（新华网）: <http://www.xinhuanet.com.cn/tech/20250415/1e8c3693f109417db01f73d7d94e27a6/c.html>
- 小猿 AI 相关公开报道（IT之家）: <https://www.ithome.com/1/036/757.htm>

## 四、边界与诚实说明

- **AI 不是标准答案**：AI 生成的题目、批改与讲解均标注来源/置信提示；主观题批改结果需要老师或学生复核，批改页始终显示「AI/本地规则」引擎标识与说明。
- **本地规则批改只适合答案明确的题**：选择题按字母、填空/计算按标准化与数值容差；作文、论述、证明过程等主观题请用 AI 或教师改判。
- **Word 导出是结构化可编辑文本**：导出的是按卷面结构重新排版的 `.docx`（题干、选项、作答横线、表格等均为 Word 原生元素），不是把原卷照片铺成图片，所以可以自由改题改分；它不会嵌入原卷扫描图。
- **OCR 依赖本地识别包**：扫描版 PDF/照片首次 OCR 需下载中文识别包，离线环境需预热；识别后请人工核对题干与公式。
- **不替代老师与教材**：题库与开放资源持续校对，但覆盖不可能穷尽；发现错题可报错或导入自己的题目。

## 五、本轮验证记录

- Python `unittest` 80 项通过（含 DOCX OOXML 校验、模考日志单条查询路由回归、100 分 6 题评分上限精确分配回归）。
- Node `tests/*.test.mjs` 49 项通过；Edge 契约 harness 74 项通过；`node --check app/static/app.js app/static/docx.js` 通过。
- Playwright 真实浏览器综合 E2E 32 项通过（桌面 1440×900 + 手机 390px 无横向溢出），覆盖首页今日任务、批改改判与自定义得分、模考标记/暂停/草稿恢复/交卷/历史详情、计划三模块、题库组卷、试卷工坊 Word、预览 Word、模考 Word、错题 Word。
- 生成的三份真实 UI 下载 `.docx`（试卷 / 模考练习卷 / 错题册）均通过 zip 完整性与 `python-docx` 打开校验；试卷工坊与模考导出文件另经 LibreOffice 转 PDF 检查版面。
