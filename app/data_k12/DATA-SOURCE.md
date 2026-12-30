# K12 数据来源与授权说明

本目录（`app/data_k12/`）包含的知识图谱与题库数据来自开源项目
**[cn-math-taxonomy](https://github.com/xiaoyang111222/cn-math-taxonomy)**（中小学·高中知识图谱，数据版本 v2026.12.11）。

- 数据规模：13 个学科、4,422 个知识点、7,077 条先修关系、17,856 道题，按国家课程标准逐条核对。
- 覆盖学科：数学、语文、英语、物理、化学、生物、历史、地理、道德与法治、思想政治、科学、编程、人工智能素养。

## 授权

原作者对数据采用 **[CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/)** 授权：

> 个人学习、教学、研究可免费使用；**商业使用（付费课程、付费 App、机构收费服务等）需单独授权**。

本数据随本项目分发时保留该授权。因此 **kk-Ai ExamBoost（原 ExamBoost AI）及其衍生发行版在分发本数据时必须保持非商业**；
任何基于本项目的付费服务、机构收费部署不得包含本目录数据（可由使用者自行替换或获取授权）。

## 字段说明（转换后）

`ek12.py` 在加载时把原始题目转换为 ExamBoost 统一题目格式，字段映射：

| 原字段 | 转换后 | 说明 |
| --- | --- | --- |
| `id` | `id`（加 `k12_` 前缀） | 全局唯一 |
| `prompt` | `question` | 题干 |
| `choices` | `options` | 选择题选项（`A. xxx` 文本数组） |
| `answer` | `answer` | 选择题为选项字母；其余为文本答案 |
| `explanation` | `explanation` | 解析 |
| `difficulty` | `difficulty` | basic→1 / standard→2 / challenge·advanced→3 |
| `topicId` | `topicId` | 关联知识点，用于图谱联动与先修诊断 |
| `type` | `type` | choice→选择题 / numeric→填空题 / short→解答题 |

知识点（`topics.json`）与先修关系（`dependencies.json`）原样加载，
用于「知识图谱浏览」「薄弱点先修回溯」「按知识点组卷」。

## 署名

任何包含本数据的公开分发版本，请在 README 或关于页保留以下署名：

> K12 知识图谱与题库数据来自 [cn-math-taxonomy](https://github.com/xiaoyang111222/cn-math-taxonomy)（CC BY-NC 4.0）。
