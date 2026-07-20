# 财报 Quick Notes 看板 PRD

## 目标

面向部门 tracking 的港股/美股公司，自动沉淀历史财务数据、抓取新财报、生成标准化中文 Quick Notes，并在一个高信息密度看板中展示公司、季度、分业务、利润率、股价反应和 AI 相关动态。

## MVP 范围

- 覆盖 5-20 家 tracking 公司。
- 使用 PostgreSQL 保存结构化历史财务数据。
- 使用官方 IR、SEC、HKEX、公告和可信新闻作为优先来源。
- 财务数字由解析器或人工录入进入数据库，LLM 不凭空生成。
- Earning calls 首版覆盖会后逐字稿、中文摘要、管理层指引和重点 Q&A；来源采用官方 IR、可选免费 API 与人工补录。

## 页面结构

- `/dashboard`：股票池总览，搜索公司、查看最新财报摘要和处理状态。
- `/company/[ticker]`：公司详情，展示历史趋势、业务分部、Quick Notes 和 AI 动态。
- `/company/[ticker]/earnings/[period]`：单季度财报详情，展示完整财报 notes、来源和人工校验记录。
- `/admin/data`：数据管理，处理抓取失败、人工补录和人工校验。
- `/admin/companies`：股票池维护。

当前 MVP 先用首页承载完整演示体验，后续拆分路由。

## 数据流

1. 在 `Company` 表维护股票池。
2. 初始化历史财报，可来自官方财报、SEC/HKEX、公司 IR、Excel 或已有 notes。
3. 标准化写入 `EarningsReport`、`FinancialMetric` 和 `BusinessSegment`。
4. 新财报发布后创建 `ProcessingJob`。
5. crawler 下载原始文件，保存 `SourceDocument`。
6. parser 抽取财务指标并计算 YoY/QoQ。
7. LLM 基于结构化数据和来源材料生成 `QuickNote`。
8. AI 动态由 crawler 抓取来源，LLM 去重、分类、摘要后写入 `AIDevelopment`。
9. 低置信结果进入人工校验。

## Quick Notes 结构

- 一句话结论。
- 核心亮点。
- 主要弱项。
- 业务分部点评。
- 利润率变化原因。
- AI 相关进展。
- 后续观察点。
- 市场反应。
- 来源映射。

## LLM 边界

LLM 负责总结、分类、结构化和解释草稿。财务数字必须来自数据库或人工校验记录。没有来源的 AI 收入或商业化判断必须标记为未知或暂无明确披露。

## 技术栈

- Next.js App Router + TypeScript。
- Tailwind CSS。
- lucide-react。
- PostgreSQL + Prisma。
- Redis + BullMQ，后续用于抓取和 LLM 任务队列。
- OpenAI Responses API，后续用于结构化 JSON 输出。
- 本地 `storage/` 起步，生产可切 S3/R2。

## 下一阶段实施计划

### 1. 接入语音识别 API

- 选择并开通支持 `whisper-1`、`gpt-4o-mini-transcribe` 或等价模型的正式 ASR 渠道。
- 复用现有 `ASR_API_KEY`、`ASR_BASE_URL`、`ASR_MODEL` 配置和官方回放下载链路。
- 对长音频实现切片、重试、超时、幂等和费用上限；保存原始媒体 URL、机器逐字稿和处理状态。
- ASR 结果统一标记为“机器生成、待校验”，随后进入 speaker/Q&A 标准化和中文 AI 解析。
- 验收：京东、快手、美团、美图、知乎、携程的已核验官方回放均可转写、解析并显示在看板。

### 2. 接入公司数据库

- 获取公司 PostgreSQL 连接信息、网络白名单、SSL 要求和最小权限服务账号。
- 评审 Prisma schema 和公司现有表结构，制定迁移、字段映射、索引、备份及回滚方案。
- 将财报、原始来源、电话会、AI 解析、处理任务和审计状态切换为 SQL-first；snapshot 仅保留为开发/灾备回退。
- 对写入使用唯一键和内容哈希保证幂等，敏感凭证只进入部署环境的密钥管理。
- 验收：重启或多实例部署后数据一致，重复任务不产生重复季度或重复电话会。

### 3. 每日 08:00 自动刷新

- 调度时区固定为 `Asia/Shanghai`，每天 08:00 触发全量公司检查。
- 任务顺序固定为：发现最新财报 → 下载与解析 → 写库并更新 Quick Notes → 发现对应电话会 → 获取逐字稿或 ASR → 中文标准化 AI 解析 → 发布看板。
- 使用 Redis/BullMQ 或部署平台的 Cron 触发持久化任务；接口请求不承担长任务执行。
- 增加分布式锁、幂等键、并发/速率限制、指数退避、失败重试、单公司隔离和断点续跑。
- 记录每次运行的开始/结束时间、公司级结果、来源 URL、失败阶段和费用，并配置失败告警与人工重跑入口。
- 验收：连续 7 天在 08:00 准时运行；单家公司失败不阻塞其他公司；新材料发布后当次或次日自动反映到看板。

实施顺序：先验证并接通 ASR，同时准备公司数据库迁移；数据库上线后再启用每日调度和告警。在数据库迁移完成前不启用生产定时写入。

### 已完成的可靠性基线

- 财报和电话会统一使用规范化 `fiscalYear + fiscalQuarter + periodKey`，支持非自然年公司；已修正 Microsoft、Apple 和 Alibaba 的期次配置。
- 快照合并遵循“先比较期次，同一财年末边界官方优先”，避免 AkShare 第三方数据覆盖同一期官方解析结果；历史趋势会丢弃 `PQ` 等非规范占位期次。
- Parser 状态拆分为 `validated`、`registered-unverified` 和 `not-configured`，不再将“存在 profile”视为已验收。
- `data/coverage-report.json` 固化 18 家公司的财报来源、分部和电话会覆盖状态，作为下一阶段官方财报验收基线。
- 2026-07-17 官方财报验收已完成：18/18 家均为 `published`，快照均为 `official-published` / `validated`；阿里巴巴 Q4/FY 同财年末合并时官方源优先。
- ASR 已补充 25MB 上传上限、120 秒超时和指数重试；公司数据库的 `ProcessingJob` 已增加唯一 `dedupeKey`，重复刷新更新原任务而不是重复插入。
- 在 ASR 凭证和公司数据库连接完成前，生产每日 08:00 调度保持关闭。
- 缺失状态已细分为来源未发现、抓取失败、parser 未覆盖/失败、未披露、不适用、低置信度、待人工确认和行情源不可用，并在 `/admin/data` 统一处理。
- 人工校验支持指标修正、接受未披露、退回和审计记录；任务后台支持状态、尝试次数、下次重试和失败重跑。
- 已增加公司/季度详情页与 Markdown/CSV 导出；行情反应保存基准日、反应日、开收盘变化和计算口径，SEC CompanyFacts 公司接入分部表 parser。
