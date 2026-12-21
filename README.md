# ExamBoost AI

> 面向家长、老师、学生的教育辅助 AI 工具：AI 赋能备课、出题、组卷、刷题、复习，内置 K12 课标知识图谱与题库、免费大模型、插件市场。提供**网站嵌入板块**、**DSH 插件**、**Skill 投喂**三种形态，开源非盈利。
> Comprehensive AI exam-prep tool for parents, teachers and students: AI-powered lesson prep, question generation, paper assembly, drilling and review, with built-in K12 curriculum knowledge graph, free LLM access and plugin market. Three forms: website embed, DSH plugin, Skill. Open source, non-profit.

---

# ExamBoost AI

综合备考学习工具。覆盖小学、初中、高中、考研、考公考编、四六级、职业资格与自学，提供**网站嵌入板块**、**DSH 插件**、**Skill 投喂**三种形态，功能等价，可按需选一种。

> **v3.0.0 重大更新**：整合 cn-math-taxonomy K12 知识图谱（13 学科、4,422 知识点、17,858 题，CC BY-NC 4.0）；新增搜题、知识图谱、前置诊断、试卷工坊（题库抽取 / AI 生成 / A4 排版打印）；内置免费大模型（Kilo/Pollinations/自定义 API）与插件市场（免费模型、网盘搜索、OCR 导入）；可接入你已有网站做独立板块，联网使用，用户无需本地部署。

### 🔥 两大亮点（首页显眼入口）

1. **找资料** 🌐 — 官方考试平台（已核验）+ 全网检索，按你的目标推荐，每条带出处能核对。
2. **做题库** 📦 — 把你的资料/题目做成一个**离线刷题网页**：双击即用、多科可切（25 科）、答题进度存本地下次还在、可发给别人、带 🟢🟡⚠️ 溯源出处。这才是"把资料变成网页版题库软件"的核心功能。

**中文 | [English](README.en.md)**

---

## 这是什么

三种形态共用同一套学习引擎，功能等价，可以按需选一种，也可以混着用：

| 形态 | 位置 | 适合谁 |
|------|------|--------|
| 🌐 网站嵌入板块 | `app/`（后端 API）+ 你的网站前端 | 已有网站，想增加一个备考/出题板块，用户无需安装 |
| 📦 DSH 插件 | `dsh-go-plugin/` | 在 DSH 手机 App 里直接看进度、抽题、记错题、搜 K12 题、生成试卷 |
| 📄 Skill | `skills/examboost/` + `dist/examboost-full.md` | 复制规则发给 AI（DSH、豆包、通义千问、Claude Code 等），AI 按 ExamBoost 流程辅导 |

## 快速开始

### 形态一：网站嵌入板块（推荐）

你已有网站，想把 ExamBoost 做成一个独立板块（备课/出题/刷题/试卷工坊），用户点进去直接用，无需安装：

1. 部署一份 ExamBoost 后端（见下方「形态三：独立软件/后端 API」），得到 API 地址，如 `https://api.yourdomain.com`。
2. 在你网站里嵌入 `app/index.html` 前端（或按需二次开发），前端把 API 请求指向该地址。
3. 用户在浏览器打开板块，即可搜题、知识图谱、生成试卷、刷题复习，全部联网使用，无需本地装 Python。

前端与后端通过 REST API 通信（`/api/k12/*`、 `/api/paper/*`、 `/api/ai/*` 等），跨域按需在后端开放。

### 形态二：DSH 插件

在 DSH 手机 App 的本机环境里：

```bash
dsh plugin --profile web add /绝对路径/dsh-examboost-ai/dsh-go-plugin
```

装完立刻生效。输入框上方会出现「抽一题」「讲这题」「K12 搜题」胶囊，长按 AI 回复可以「记入错题本」，状态条实时显示今日待复习与错题数，「全部功能」里有学习看板、错题本、今日复习三个面板。插件直接读独立软件写在 `data/` 的那些文件，两边数据是同一份，不存在同步问题。

### 形态三：独立软件 / 后端 API

需要 Python 3.8+，除此之外不装任何依赖。

```bash
git clone https://github.com/schvinkk/dsh-examboost-ai.git
cd dsh-examboost-ai/app
bash deploy.sh
```

浏览器会自动打开 `http://localhost:3000`。手机连同一个 WiFi，访问部署结束时打印的局域网地址即可；在浏览器菜单里选「添加到主屏」，它就像一个独立 App。

作为网站嵌入的后端时，将部署好的 API 地址填到你网站前端的请求基址即可；也可部署到服务器对外提供 API。

也可以对你的 AI 说一句「帮我把 ExamBoost 部署到本地」，它会照着 [docs/GUIDE.md](docs/GUIDE.md) 做完这些步骤。

### Skill

把 [dist/examboost-full.md](dist/examboost-full.md) 全文复制发给你的 AI（DSH、Kimi、豆包、通义千问、Claude Code 等都可以），加一句「请按这些规则辅导我备考」。

想装成真正的 skill 目录：

```bash
git clone https://github.com/schvinkk/dsh-examboost-ai.git
cp -r dsh-examboost-ai/skills/examboost ~/.claude/skills/    # Claude Code
cp -r dsh-examboost-ai/skills/examboost ~/.agents/skills/    # Codex
```

### dsh-go 插件

在 DSH 手机 App 的本机环境里：

```bash
dsh plugin --profile web add /绝对路径/dsh-examboost-ai/dsh-go-plugin
```

装完立刻生效。输入框上方会出现「抽一题」「讲这题」两个胶囊，长按 AI 回复可以「记入错题本」，输入框上方的状态条实时显示今日待复习与错题数，「全部功能」里有学习看板、错题本、今日复习三个面板。插件直接读独立软件写在 `data/` 的那些文件，两边数据是同一份，不存在同步问题。

## 功能

### 学习引擎

- **内置题库 320 题**，全部为模拟原创题（不冒充真题），带答案与解析：
  - 考公考编 160 题：行测 90（政治理论、常识、言语、数量、判断、资料分析）、公基 30、申论 20、面试 10、时政 10
  - 考研 / 四六级 / K12 / 职业资格 / 通用 160 题
- **按条件抽题**：学段、科目、题型、难度、关键词任意组合；连续抽取自动避免重复
- **错题本**：自动记录，同一题重复答错会累计次数，可标记「已消灭」
- **间隔复习（SM-2）**：答错的题自动进入复习队列，自评记忆效果后调整下次间隔
- **掌握度追踪（BKT）**：按科目算掌握概率，低于 60% 的自动列为薄弱项，可定向只刷薄弱
- **模拟考试**：整卷计时，交卷统一判分并出逐题解析
- **学习计划**：填考试日期与每日时长，自动切分基础 / 强化 / 冲刺三阶段，附每周任务清单
- **打卡与统计**：连续天数、分科目正确率、近 7 天答题量

### AI 能力（零配置）

不需要注册、不需要填 Key。程序按顺序自动探测这几路，哪路通用哪路，失败自动回落：

1. 本机 `dsh-our-free-model` 本地转发（装了该插件并打开开关时优先用）
2. 本机 `dsh-our-free-model` 独立服务（18900）
3. **Kilo 免费网关** —— 无需凭据，29 个免费模型，默认走这条
4. Pollinations 匿名池 —— 备用，同 IP 约 45 秒一次

有了 AI 之后可以做：

- **对话辅导**：讲题、方法、框架，内置备考导师提示词
- **资料出题**：粘贴考纲、笔记、真题解析，让 AI 出成套选择题
- **知识点拆解**：把一段资料拆成结构化知识点清单，标出可能考法
- **逐题讲解**：刷题页一键让 AI 讲当前这道题

想用自己的模型（DeepSeek、Kimi、本地 Ollama 等 OpenAI 兼容服务），在「设置 → 模型接入」里填 Base URL 即可，会排在最优先。

### 试卷工坊（新增）

- **题库抽取**：按学段/科目/题型/难度/知识点从内置 17,858 道 K12 题与内置题库中抽题，生成蓝图式试卷（单选/填空/解答，每题分值可配）。
- **AI 出题**：按蓝图调用大模型生成整份试卷，每题带答案解析，AI 生成题标 ⚠️，建议教师审核后再正式使用。
- **A4 排版**：生成可直接浏览器打印 / 另存为 PDF 的正式试卷，含密封线、考生信息栏、大题分节、解答留白、答题卡、参考答案另起页。

### 试卷模板识别（老师必备）

把老师手上已有的试卷原文粘贴进来（或拍照 OCR），AI 自动提取题型结构、题量、分值、密封线/答题卡版式，存成模板；之后一键「模板同款出新卷」——版式跟原卷一致，题目从题库抽或 AI 生成。老师不用再手动排版套模板。

### 拍照搜题 / AI 解题

拍一张题目照片 → OCR 识别 → 先在 17856 道 K12 题库里搜原题（带答案解析），搜不到就 AI 现场分步讲解，并关联知识点。文字粘贴同样支持。

### AI 批改

老师批量阅卷 / 家长检查作业：把「题目|学生答案|标准答案」逐行贴入（或拍照 OCR），AI 逐题判分、给部分分、写点评，最后输出整体学情总结。

### 学情报告（学生版 / 家长版）

基于本机刷题数据自动生成：正确率、薄弱知识点、各科目统计、待复习卡。学生版给学习建议，家长版给辅导建议（白话，直接告诉家长该做什么）。

### 插件市场（新增）

内置插件市场，小白按分步指引安装：
1. 免费大模型（Kilo / Pollinations / 自定义 API）——出题讲题能力，不用注册不用充值
2. 网盘资源搜索（PanSeek / PanHub / PanSou / 盘小子）——搜网盘上的题库、课本、卷子
3. OCR 导入——拍照/上传试卷图片识别文字，送入出题或刷题
4. K12 知识图谱——内置 13 学科课标题库

### 离线刷题包

把题目打包成**单个 HTML 文件**：零依赖、双击就开、完全离线。文件内自带刷题、背题、错题、SM-2 复习、统计、进度导出导入，答题记录存在浏览器 localStorage 里，关掉再打开还在。可以直接发给同学。

### 资料渠道

- **资源中心**：内置国考专题网站、研招网、中国教育考试网、中国人事考试网、阳光高考等官方平台，以及华图、中公、粉笔等培训机构入口，可自行增删
- **网盘检索**：聚合 PanSeek、PanHub、PanSou、盘小子四个开源网盘搜索服务，输入关键词直达结果页，支持收藏

## 项目结构

```
dsh-examboost-ai/
├── app/                      # 独立软件 / 后端 API
│   ├── README.md             # 包内快速上手（解压后先看这个）
│   ├── server.py             # HTTP 服务与 API 路由（标准库）
│   ├── edata.py              # 存储层 + SM-2 / BKT 算法
│   ├── ellm.py               # 模型接入：探测、回落、限流重试
│   ├── eqbank.py             # 题库加载（内置 + K12 + 用户）、筛选、抽题
│   ├── ek12.py               # K12 知识图谱与题库引擎（cn-math-taxonomy 数据）
│   ├── epaper.py             # 试卷生成与 A4 排版引擎
│   ├── eqiz.py               # 离线刷题包生成器
│   ├── index.html            # 前端界面
│   ├── static/               # 样式、前端逻辑、图标
│   ├── data_bank/            # 内置题库（320 题）
│   ├── data_k12/             # K12 知识图谱与题库（cn-math-taxonomy，CC BY-NC 4.0）
│   ├── sources.json          # 资源中心信息源
│   ├── pan_search.json       # 网盘搜索服务配置
│   ├── manifest.json / sw.js # PWA
│   └── deploy.sh             # 一键部署
├── skills/examboost/         # Skill 形态
│   ├── SKILL.md              # 主规则
│   ├── references/           # 12 个模块参考（行测、申论、公基、公文、面试、时政、报考、职测、综应、K12、复习、通用学习）
│   └── scripts/deploy.md     # 供 AI 执行的部署说明
├── dist/examboost-full.md    # Skill 单文件合并版
├── dsh-go-plugin/            # DSH 手机 App 原生插件
├── docs/                     # 教程、架构、安装、对比、更新日志
├── CREDITS.md                # 借鉴的开源项目署名
└── LICENSE                   # MIT
```

## 数据与隐私

### 数据来源署名

K12 知识图谱与题库数据来自 **[cn-math-taxonomy](https://github.com/xiaoyang111222/cn-math-taxonomy)**（中小学·高中知识图谱，数据版本 v2026.12.11，CC BY-NC 4.0）：

> 个人学习、教学、研究可免费使用；**商业使用（付费课程、付费 App、机构收费服务等）需单独授权**。

本项目**开源非盈利**，随本仓库分发的 `app/data_k12/` 数据保留该授权。任何基于本项目的付费服务、机构收费部署不得包含本目录数据（可由使用者自行替换或获取授权）。

署名：K12 知识图谱与题库数据来自 [cn-math-taxonomy](https://github.com/xiaoyang111222/cn-math-taxonomy)（CC BY-NC 4.0）。

### 学习数据隐私

学习数据全部写在 `app/data/` 下的 JSON 文件里，程序不上传任何内容。`llm_config.json` 权限设为 0600，接口不会回显完整 Key，`/data/` 路径禁止通过网页直接访问。

需要注意：走匿名免费模型通道时，请求内容会经过第三方网关，这些服务通常会记录 prompt 用于改进模型。**不要把身份证号、账号密码这类敏感信息粘进去。** 介意这一点的话，在设置里换成自己的模型服务。

## 已知限制

- 题库 320 题是内置起步量，覆盖主要考点但不可能穷尽；支持导入自己的题目（JSON 或 AI 生成后入库）
- 申论、面试类题目采用客观化考法（给材料选最准确的一项），不是真正的写作批改
- 匿名免费池有速率限制，高峰期出题可能要等十几秒
- 离线刷题包的进度存在浏览器 localStorage，换浏览器或清缓存会丢，重要数据用「导出存档」备份

## 文档

- [docs/GUIDE.md](docs/GUIDE.md) —— 保姆级教程，每个文件在哪用、怎么用
- [docs/install.md](docs/install.md) —— 三种形态的安装细节
- [docs/architecture.md](docs/architecture.md) —— 架构与模块划分
- [docs/COMPARISON.md](docs/COMPARISON.md) —— 与同类开源项目的差异
- [docs/changelog.md](docs/changelog.md) —— 更新日志

## License

[MIT](LICENSE)。借鉴的开源项目均在 [CREDITS.md](CREDITS.md) 实名署名。
