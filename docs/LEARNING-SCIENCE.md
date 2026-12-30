# 学习科学设计说明（Learning Science）

> ExamBoost v4.2 不是「堆功能」的刷题工具：每个核心学习环节都能追溯到学习科学理论与开放教育实践。
> 本文档说明「理论 → 产品设计 → 代码/界面落点 → 引用来源」，方便用户、教师、研究者审查，也方便后续版本继续演进。

## 一、总览：一条完整的学习闭环

```
诊断/入门 → 分步选题（降低认知负荷）→ 答题 + 即时反馈 + 错因诊断
      ↑                                          ↓
  学情报告 ← 掌握度地图（BKT）← 错题本 ← 主动回忆复习（FSRS-5）
      ↓
  下一步建议（到期复习 > 消灭错题 > 薄弱强化 > 交错练习）
```

| # | 学习科学原理 | 一句话结论 | v4.2 产品落点 | 文献 / 来源 |
|---|---|---|---|---|
| 1 | 提取练习 / 测试效应（Retrieval Practice） | 「先回忆再看答案」的长期保持显著优于重复阅读 | 复习页改为**主动回忆**：默认只显示题目 → 「给点提示」/「看答案」→ 按真实情况自评 | Roediger & Karpicke (2006), *Test-Enhanced Learning*, Psychological Science · [链接](https://journals.sagepub.com/stoken/default+domain/QKpMfrgJR7nVje9Ry7wg/full) |
| 2 | 掌握学习与 2σ 问题（Mastery Learning） | 一对一辅导约 +2σ，掌握学习约 +1σ；核心是形成性评估 + 针对性矫正 + 再次评估 | 学情报告新增**掌握度地图**（未开始/初识/巩固/掌握 四阶，BKT 概率驱动）；「下一步先做什么」优先推荐最薄弱点 | Bloom (1984), *The 2 Sigma Problem* · [PDF](https://web.mit.edu/5.95/readings/bloom-two-sigma.pdf) |
| 3 | 间隔重复（Spaced Repetition） | 317 项实验元分析：间隔练习显著优于集中练习；最优间隔随目标保持时长增长 | 复习排程使用 **FSRS-5**（Difficulty/Stability/Retrievability），到期卡片展示「记忆稳定度 / 当前可回忆概率」，自评后自动计算下一次间隔 | Cepeda et al. (2006), *Distributed Practice in Verbal Recall Tasks* · [链接](https://digitalcommons.usf.edu/psy_facpub/1771/)；算法参考 [open-spaced-repetition/fsrs4anki](https://github.com/open-spaced-repetition/fsrs4anki)（MIT） |
| 4 | 交错练习（Interleaving） | 数学题混合练习延迟测试 63% vs 20%（d=1.34）；练时更难、考时更好 | 刷题页新增**「🔀 交错练习」**模式：保留学段/年级/科目/难度，忽略章节限制，在不同章节/知识点间轮流抽取；报告「下一步」可直接启动 | Rohrer & Taylor (2007), *The shuffling of mathematics problems improves learning* · [链接](https://digitalcommons.usf.edu/psy_facpub/1767/) |
| 5 | 有效反馈（The Power of Feedback） | 反馈平均效应量 0.95；好反馈回答三个问题：去哪 / 现在在哪 / 下一步怎么走；对错误的解释比只判对错更有效 | 答错后即时显示正确答案 + 解析 + **错因诊断芯片**（概念不清/审题偏差/计算失误/记忆遗忘/方法不当/粗心大意），写入错题本并进入错因分布报告 | Hattie & Timperley (2007), *The Power of Feedback* · [链接](https://journals.sagepub.com/doi/abs/10.3102/003465430298487)；Black & Wiliam (1998) 形成性评价 · [剑桥简报（中文）](https://www.cambridgeinternational.org/Images/652853-assessment-for-learning-chinese-.pdf) |
| 6 | 认知负荷理论（Cognitive Load Theory） | 工作记忆有限；新手阶段用清晰步骤、样例与即时解析降低无关负荷，帮助图式建构 | 四步选题器一次只填一小步、每个选项显示真实题量、0 题禁用；答题页保留分步解析与 AI 讲解；错题可「只重做错题」逐步消化 | Sweller (1988), *Cognitive Load During Problem Solving* · [PDF](https://www.waddesdonschool.com/wp-content/uploads/2021/02/Cognitive-Load-Theory-Sweller-J-1988.pdf) |
| 7 | 金丝雀式掌握标准（N-Consecutive Correct / Khan Academy） | 同一技能连续答对多次后再前进，比按时间赶进度更有效；即时解释错误选项 | 掌握度 ≥80% 才记「掌握」，60–79%「巩固」，<60%「初识」；薄弱点优先推荐；答错立即解释 | [Khan Academy 学习科学](http://blog.khanacademy.org/an-introduction-to-learning-science-at-khan-academy/)；N-CCR 掌握启发式 · [研究](http://www.shturl.cc/a2d4e497fd8391dc50f07b09c34c8a8e) |
| 8 | 刻意练习与动机设计（Duolingo） | 小步目标、分层升级、复习练习测回忆；更高层级的练习提升长期保持 | 复习自评三档（忘了/模糊/记得）文案明确对应间隔变化；报告成就墙 + 连续打卡 + 下一步单一动作按钮，降低决策疲劳 | [Duolingo 复习与回忆测量](https://blog.duolingo.com/review-exercises-help-measure-learner-recall/) |
| 9 | 开放教育资源（OER）与开放学术检索 | 优质开放教材/课程/论文应可被普通人和老师免费找到、按许可规范使用 | 资料页「开源学习资源与开放检索」：53 个来源，覆盖开放教材与课程、国内官方平台、开放学术检索、学习科学与算法方法；输入关键词即可一键生成 17 个平台的搜索入口，并实时显示 OpenAlex 开放论文结果 | [Creative Commons OER](https://creativecommons.org/about/program-areas/education-oer)；[Vanderbilt OER 指南](https://researchguides.library.vanderbilt.edu/c.php?g=1261810&p=9249960)；[OpenAlex API](https://help.openalex.org/api/) |

## 二、关键实现说明

### 1. 复习：主动回忆 + FSRS-5
- 后端：`app/fsrs.py` 实现 FSRS-5 的核心公式（零第三方依赖），`/api/review` 返回到期卡并补充 `stability_days` 与 `retrievability`（当前可回忆概率）。
- 前端：`app/static/app.js` 的 `loadReview()` 默认折叠答案与选项，用户先看到题目 → 可点「给点提示」→ 点「看答案」后才显示选项、答案与解析 → 选择「忘了 / 模糊 / 记得」进行自评。
- 提交：`/api/review/submit` 将旧 quality 映射为 FSRS 评级（Again/Hard/Good/Easy）并更新 stability/difficulty/due。
- 设计原则：不伪造记忆数据；稳定度与概率均由真实复习历史计算。

### 2. 交错练习
- 后端 `/api/questions?mode=interleave`：保留学段/年级/科目/题型/难度，去掉章节与单一知识点限制，按 `chapter`（回退 `knowledge` / `subject`）分桶后轮流抽取，返回 `chapters_mixed`。
- 前端四步选题器新增「🔀 交错练习」芯片，汇总区会提示「忽略章节限制，从同范围不同章节轮流抽题；做起来更难，但长期记得更牢」。
- 适用边界：当用户选择很小的范围（例如只筛了一个知识点）时，交错练习会自动扩大到同科目/同年级的其它章节，避免无题可练。

### 3. 错因诊断
- `/api/answer` 在判错时写入错题并记录 `reason`；答题页在答错后展示 6 个错因芯片，点击即调用 `/api/mistakes/update`（按 `qid` 更新），同步进入学情报告的「错因分布」。
- 错因分类参考了常见元认知归因：概念不清、审题偏差、计算失误、记忆遗忘、方法不当、粗心大意。

### 4. 掌握度地图与下一步建议
- `/api/report` 新增 `mastery_map`、`mastery_summary`、`next_steps`。
- 掌握度来自 BKT 知识追踪 `prob`（0–1）：≥0.8 掌握、≥0.6 巩固、>0 初识、否则未开始。
- `next_steps` 优先级：① 到期复习卡（FSRS 收益最高）→ ② 待消灭错题 → ③ 最薄弱知识点强化 → ④ 若暂无以上数据则推荐「交错练习」。
- 前端的学情报告直接展示「🧭 下一步先做什么？」卡片，一键跳转到复习 / 错题本 / 薄弱强化 / 交错练习。

### 5. 开放资源与开放学术检索
- 数据：`app/open_resources.json`（53 项），字段包含 `id/name/group/kind/url/license/integrated/applied/desc/search_url`。
- 前端：资料页「🌍 开源学习资源与开放检索」卡片，已内置数据置顶，其次按「开放教材与课程 / 国内官方免费平台 / 开放学术检索 / 学习科学与算法方法」分组展示。
- 后端：`/api/open-resources/search?q=` 返回 17 个平台的一键搜索 URL；并调用 OpenAlex 免费接口获取最多 6 条开放论文结果。网络不可用时自动降级为仅平台链接。
- 合规：所有 OER 平台内容仅提供链接与学习指引，不在仓库内分发受限内容；PhET 为 CC BY-NC 4.0，OpenStax 当前教材多为 CC BY-NC-SA 4.0，Khan Academy 为非营利免费使用，均需遵守各自条款。

## 三、理论如何继续演进（路线图）

- **自适应出题**：将 BKT 掌握概率与 FSRS 可回忆概率结合，动态调节题目难度与到期量。
- **样例学习（Worked Example）**：为新手在「不会做」时先展示分步样例，再给同类变式题（Sweller 样例效应）。
- **更细粒度的知识点级 BKT**：目前 BKT 以科目为粒度，下一步细化到 `knowledge` 字段级别。
- **学习分析可视化**：为教师/家长提供班级维度掌握度热力图（严格遵守本地数据与隐私原则）。
- **FSRS 参数个性化**：在积累足够复习日志后，参考 FSRS 优化器思路用最大似然估计拟合个人参数（保持零依赖）。

## 四、引用与许可声明

- 本文引用的论文与博客版权归原作者/期刊/机构所有，本项目仅作学术引用与设计依据说明，**不复制其正文、图表或教材内容**。
- FSRS 算法参考 open-spaced-repetition 社区公开的 FSRS 算法文档与 MIT 许可实现思路，本项目的 `app/fsrs.py` 为独立零依赖实现。
- 开放教育资源平台的使用须遵守各自许可（详见每个来源条目及 `CREDITS.md`）；本项目不包含任何需付费或禁止再分发的第三方题库数据。
