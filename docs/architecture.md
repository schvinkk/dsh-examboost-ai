# kk-Ai ExamBoost 架构说明

## 分层

后端按职责切成八个模块，每个都能单独读懂：

```
app/
├── server.py    HTTP 服务 + API 路由 + 业务编排
├── edata.py     存储层（JSON 读写、原子替换、损坏自愈）+ SM-2 / BKT 算法
├── eqbank.py    题库层（内置 + K12 + 自定义 + AI，统一 normalize 与筛选抽题）
├── ek12.py      K12 知识图谱引擎（检索、先修链回溯、图谱子图、前置诊断）
├── epaper.py    试卷引擎（组卷、模板识别、A4 排版渲染）
├── ellm.py      模型层（通道探测、优先级回落、限流冷却、备用模型重试）
├── core.py      画像、溯源资料库、防幻觉提示词、资源中枢
└── eqiz.py      离线刷题包生成器（单 HTML 模板 + 数据注入）
```

前端是 `index.html` + `static/style.css` + `static/app.js`，无构建步骤，无框架。

题库数据分两处：`data_bank/`（内置考公/考研/模拟原创，随仓库分发）与 `data_k12/`（K12 知识图谱与题库，CC BY-NC），`eqbank.all_questions()` 合并两者 + 用户题，统一对外。

## 模型接入

这是「部署完打开就能用 AI」的关键，按顺序探测，第一个能用的先用，失败自动换下一个：

| 顺序 | 通道 | 条件 | 说明 |
|------|------|------|------|
| 1 | 自定义服务 | 设置页填了 Base URL | 用户自己的 DeepSeek / Kimi / Ollama 等 OpenAI 兼容端点 |
| 2 | 本机免费模型（可选转发） | 本机已运行 `dsh-our-free-model` 的本地转发 | 读 `~/.dsh/our-free-model/settings.json` 里的 `forwardKey`，端口默认 18899；不是运行前置条件 |
| 3 | 本机免费模型（可选独立服务） | 18900 端口在听 | 本机已运行该独立服务时自动使用 |
| 4 | **Kilo 免费网关** | 联网即可 | `ai-gateway.kilo.ai`，无需 Key 无需登录，29 个免费模型，默认实际生效的通道 |
| 5 | Pollinations 匿名池 | 联网即可 | 备用；同 IP 约 45 秒一次 |

限流处理：识别 HTTP 402/429 与 `Retry-After`（也解析响应文本里的 `Retry after Ns`），给该通道登记冷却时间戳，冷却期内直接跳过换下一个，而不是原地干等。所以用户看到的效果是「多等几秒但一定有结果」。

探测结果缓存 60 秒，避免每个请求都去探一遍。改配置会立即失效缓存。

## 学习闭环

```
抽题 ──▶ 作答 ──▶ 判分
                   │
        ┌──────────┴──────────┐
        │ 答对                │ 答错
        ▼                     ▼
   更新 BKT 掌握度       写错题本（重复错则累计 count）
   更新统计/打卡          生成 SM-2 复习卡片（due=今天）
                              │
                              ▼
                        复习页到期 → 自评质量 0-5
                              │
                              ▼
                        SM-2 算新 interval → 推 due 日期
```

错题本按 `qid` 去重：同一道题再次答错不新增条目，只把 `count` 加一并更新错因，避免错题本被刷爆。

## 数据存储

位置 `app/data/`，全部 JSON，可 `--data-dir` 指到程序目录外以免升级覆盖。

| 文件 | 内容 |
|------|------|
| `stats.json` | 总答题数、正确数、分科目、分日期 |
| `mistakes.json` | 错题本（含完整题目与选项，可重做） |
| `knowledge.json` | 各科目 BKT 掌握概率 |
| `cards.json` | SM-2 复习卡片 |
| `plan.json` | 学习计划 |
| `checkin.json` | 打卡记录 |
| `notes.json` | 学习笔记 |
| `questions_custom.json` | 用户导入的题目 |
| `questions_ai.json` | AI 生成并入库的题目 |
| `llm_config.json` | 模型配置（权限 0600，接口只回显指纹） |
| `sources_custom.json` | 自定义信息源 |
| `pan_favorites.json` | 网盘收藏 |
| `papers.json` | 试卷工坊已保存的试卷 |
| `paper_templates.json` | 识别保存的试卷模板 |
| `reports.json` | 学情报告缓存 |

写入策略：临时文件 + `os.replace` 原子替换，进程内 `RLock` 串行化；读到损坏 JSON 时把坏文件改名备份再返回默认值，不让服务崩掉。

内置题库在 `app/data_bank/` 与 `app/data_k12/`（随仓库分发，只读），与 `data/` 分开，升级不会覆盖用户数据，也不会把用户数据当题库。

## 并发

`ThreadingHTTPServer`，每请求一线程。AI 出题这类长请求（可达 2-4 分钟）不会阻塞其他页面操作。写文件靠上面的锁保护。

## 安全边界

- 只监听本机或局域网，不主动对外
- `/data/` 路径 HTTP 直接访问返回 403
- API 不回显完整 Key，只给 `sk-a…z9` 形式的指纹
- 清空数据需要显式 `confirm=YES`
- 无任何遥测、无自动更新、不外传学习内容

## 三重形态的关系

| 形态 | 载体 | 数据来源 |
|------|------|----------|
| 独立软件（PWA） | `app/` | `app/data/` |
| 网站嵌入板块 | 你的网站前端 + `app/` API | 与独立软件共用同一后端与 `app/data/`，不另存副本 |
| Skill 投喂 | `skills/examboost/`、`dist/examboost-full.md` | 由任意 AI 客户端按规则执行，不依赖部署 |

网站嵌入不重复实现业务逻辑：你的网站负责外壳、账号和付费，kk-Ai ExamBoost API 负责出题、组卷、批改、错题与学情数据；独立软件升级后，网站板块自然同步。Skill 则是通用规则文本，投喂给豆包、通义、Kimi、Claude、ChatGPT 等任意 AI 即可使用，不绑定特定客户端。
