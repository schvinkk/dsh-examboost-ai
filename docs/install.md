# kk-Ai ExamBoost 安装指南

三种形态互不依赖，按需选一种即可：**独立软件 / 网站嵌入 / Skill 投喂**。核心引擎相同。

---

## 一、独立软件

### 要求

- Python 3.8 及以上（只用标准库，不需要 pip 装任何东西）
- 能联网（AI 功能需要；纯刷题、错题、复习离线也能用）

检查：

```bash
python3 --version
```

### 安装并启动

```bash
git clone https://github.com/schvinkk/kk-ai-examboost.git
cd kk-ai-examboost/app
bash deploy.sh
```

脚本会检查环境、准备目录、启动服务、尝试打开浏览器，最后打印本机与局域网地址。

常用参数：

```bash
bash deploy.sh --port 8080              # 换端口
bash deploy.sh --data-dir ~/my-study    # 数据放别处，升级程序不会覆盖
bash deploy.sh --no-open                # 不自动开浏览器
```

不想用脚本，直接跑也可以：

```bash
cd app && python3 server.py --port 3000
```

启动时会打印：

```
kk-Ai ExamBoost v4.5.0 已启动
  本机访问   : http://localhost:3000
  手机/平板  : http://192.168.x.x:3000  （需同一 WiFi）
  内置题库   : 323 题，用户题库 0 题
  AI 模型    : Kilo 免费网关（推荐）
```

最后一行就是当前生效的 AI 通道。显示「未检测到」时看下面的排障。

### 停止 / 重启 / 看日志

```bash
kill $(cat ~/kk-Ai ExamBoost/server.pid)     # 停止
bash deploy.sh                          # 重启（会自动先停旧实例）
tail -f ~/kk-Ai ExamBoost/server.log          # 日志
```

### 手机端

1. 手机与电脑连同一个 WiFi
2. 手机浏览器打开部署结束时打印的局域网地址
3. 浏览器菜单 →「添加到主屏」，之后从桌面图标进入就是全屏独立窗口（PWA）

Android 上如果用 Termux 之类的环境跑服务，`deploy.sh` 会自动尝试 `termux-open-url`。

### Windows

没有 bash 的话，装 Python 后在项目目录打开命令行：

```
cd app
python server.py
```

然后浏览器访问 `http://localhost:3000`。

---

## 二、Skill

不需要安装任何东西，复制文本给 AI 就行。

### 手机 / 网页聊天

1. 打开 [dist/examboost-full.md](../dist/examboost-full.md)
2. 全选复制，发给你的 AI（豆包、Kimi、通义千问、Claude、ChatGPT、Claude Code 等）
3. 后面加一句：`请按这些规则辅导我备考`

单文件版已经把 12 个模块参考合并进去了，不用另外找 references 文件。

### Claude Code / Codex

```bash
git clone https://github.com/schvinkk/kk-ai-examboost.git
cp -r kk-ai-examboost/skills/examboost ~/.claude/skills/    # Claude Code
cp -r kk-ai-examboost/skills/examboost ~/.agents/skills/    # Codex
```

目录结构：

```
skills/examboost/
├── SKILL.md              主规则
├── references/           12 个模块参考
│   ├── xingce.md  shenlun.md  zhice.md  zongying.md
│   ├── gongji.md  gongwen.md  interview.md  shizheng.md
│   ├── baokao.md  k12.md  review.md  study.md
└── scripts/deploy.md     让 AI 照着部署独立软件的说明
```

### Kimi / 豆包 / 通义千问

各家入口名称不同，思路一致：找到「技能 / Skill / 自定义指令」入口，把 SKILL.md 内容（或 dist 单文件）粘进去，或上传 `skills/examboost` 目录。

---

## 三、网站嵌入板块

已有网站时，可以只部署后端，把前端页面/脚本嵌进你的网站：

1. 部署 `app/` 后端（`python3 server.py --host 127.0.0.1 --port 3000`，生产环境加 HTTPS 反向代理）。
2. 在你的网站页面引入 `app/index.html` 的结构与 `app/static/` 资源，并把脚本改为指向后端：

   ```html
   <script src="/static/app.js" data-api-base="https://api.yourdomain.com"></script>
   ```

3. API 默认已配置 CORS；账号、权限与付费由你的网站负责，学习数据落在后端 `app/data/`（或 `--data-dir` 指定目录），请定期备份。
4. 打开 `/api/health` 应返回 `"name": "kk-Ai ExamBoost"` 与 `"version": "4.5.0"`。

---

## 排障

| 现象 | 处理 |
|------|------|
| 端口被占用 | `deploy.sh` 会自动改用邻近端口并打印实际端口；也可以 `--port 8080` 指定 |
| 浏览器没自动打开 | 手动访问启动日志里打印的地址 |
| 手机打不开局域网地址 | 确认同一 WiFi；电脑防火墙放行该端口；路由器开了 AP 隔离就关掉 |
| 顶栏显示「AI 未就绪」 | 检查网络；或设置 → 模型接入 → 填自己的 OpenAI 兼容 Base URL |
| AI 出题等很久 | 匿名免费池高峰期会排队，正常 10-60 秒；换自己的模型最快 |
| 刷新页面还是旧版 | 已修（Service Worker 走网络优先）；仍异常就浏览器强制刷新 Ctrl+Shift+R |
| 想清空学习数据 | 设置 → 数据 → 清空学习数据（会二次确认），或直接备份后删 `app/data/` |
| 题库文件报错 | `python3 tools/validate_bank.py` 自检 |

### 手动验证服务是否正常

```bash
curl http://localhost:3000/api/health
curl http://localhost:3000/api/status
curl http://localhost:3000/api/ai/providers
```

`/api/ai/providers` 会列出每一路通道的可用性与失败原因，AI 有问题先看这里。
