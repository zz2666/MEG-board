# 财报 Quick Notes 看板

面向互联网、AI 和内容平台股票池的财报分析 dashboard。项目目标是把公司财报、历史核心指标、业务分部、市场反应、AI 相关动态和中文 Quick Notes 放在一个可追溯的数据看板里，方便快速浏览和整理投研/跟踪笔记。

当前项目是 MVP，但已经能本地完整运行：前端 dashboard、公司筛选、核心财务指标、历史趋势、业务分部展示、行情反应、AI 动态检索、官方财报 parser、AkShare/EastMoney 第三方指标 bootstrap、PostgreSQL schema、snapshot fallback 和 LLM Quick Notes 生成链路都已经接通。

核心原则：

- 财务数字必须来自结构化字段、官方 parser、第三方数据源或人工校验数据，不让 LLM 自由编数字。
- 官方 parser 覆盖到的公司标记为 `SEC verified`；第三方指标标记为 `AkShare third-party`；演示兜底数据标记为 `Demo`。
- 缺失的业务分部、费用率、营业利润率、公告日或行情反应必须显示为未接入/无数据，不用 `0` 冒充披露值。
- LLM 只负责总结、组织语言和生成 copy，不负责凭空补全财务、行情或业务判断。

## 快速启动

安装 Node 依赖：

```bash
npm install
```

启动开发服务器：

```bash
npm run dev
```

默认访问：

```text
http://localhost:3000
```

新增运营入口：

- `/admin/data`：字段级缺失原因、人工校验、任务监控与失败重跑。
- `/company/[companyId]`：公司详情、季度入口和 Markdown/CSV 导出。
- `/company/[companyId]/earnings/[period]`：单季度结构化指标、分部和来源详情。

当未配置 PostgreSQL 时，校验后台会读取 snapshot 并以只读方式展示缺口；审核写入、持久化任务状态和失败重跑需要数据库。

常用校验命令：

```bash
npm run lint
npm run build
npm run refresh:check
```

`refresh:check` 会对全部跟踪公司执行 `no-persist`、`no-snapshot`、`check-latest` 的回归检查，逐家公司输出刷新状态，并汇总 `published / needs-review / source-only / failed` 数量。存在非 `published` 结果时命令会以非零状态退出。

官方回放转写可拆成“准备音频”和“转写入库”两步。准备步骤会把 HLS/MP4 转为 PCM 并写入 `.cache/earnings-calls/asr`，中断后可复用：

```bash
npm run asr:prepare -- --company aeromexico,jd,kuaishou,meituan,meitu,zhihu,trip
npm run refresh:calls -- --company jd --period "2026 Q1" --no-llm
```

其余公司的 `refresh:calls` 命令相同，只需替换公司和期次。ASR 生成内容固定标记为 `needs-review`，不会自动当作官方逐字稿发布。完整采集协议、故障恢复和校验清单见 `docs/earnings-call-sources.md`。

本地页面默认优先读取 `data/earnings-snapshot.json`，所以即使没有 PostgreSQL 和 OpenAI key，也能打开 dashboard 查看已有 snapshot 数据。

## 财务看板怎么用

首页就是当前 MVP 的完整工作台。

### 1. 选择和搜索公司

左侧 sidebar 是 tracking list。可以用搜索框按公司名、ticker、行业或市场筛选公司。点击公司后，主区域会切换到该公司的最新财报视图。

公司卡片会显示：

- 公司名称和 ticker。
- 市场和行业。
- 最新财报期。
- 数据质量：`SEC verified`、`AkShare third-party` 或 `Demo`。
- 披露状态：已发布、待校验、抓取中。

### 2. 看最新财报结论

顶部 hero 区域展示：

- 公司 ticker、市场、行业、报告日期。
- 官方来源或第三方数据来源链接。
- 一句话 Quick Note。
- 核心亮点和主要风险。
- Market Reaction 行情反应卡片。

Market Reaction 当前按“财报公告日前/当日收盘价 -> 财报后首个交易日开盘/收盘”计算。只有拿到可靠公告日并且 AkShare/EastMoney 历史日线返回成功的公司才展示具体涨跌。没有可靠公告日的公司会显示“未接入行情源”。

### 3. 看核心 KPI

KPI 区域展示最新季度/年度的核心指标：

- 总营收。
- 毛利润。
- 毛利率。
- 营业利润、营业利润率，只有官方 parser 抽到时显示。
- 归母净利润。
- YoY / QoQ。
- source anchor 和来源链接。

鼠标移动到指标来源区域可以查看该指标来自哪个公告或数据源。

### 4. 看历史趋势

Financial Trend 面板可以切换指标：

- 总营收。
- 毛利润。
- 归母净利润。
- 毛利率。
- 营业利润率。
- 费用率。

时间窗口支持最近 1Q、2Q、4Q、8Q。没有结构化数据的指标不会强行画图。

### 5. 看业务分部

Business Segments 面板展示公司业务分部的收入、占比、同比、环比、毛利率和驱动说明。

当前只有官方 parser 已抽取到分部的公司会展示完整分部。AkShare/EastMoney 第三方指标只覆盖公司级核心指标，所以多数 `AkShare third-party` 公司会显示“业务分部等待官方公告 parser”。

### 6. 生成中文财报摘要

右侧 AI Report Writer 可以生成中文 Quick Notes。

限制：

- 只对 `SEC verified` 的官方校验数据开放。
- `AkShare third-party` 和 `Demo` 数据不能生成，避免把第三方或演示数据包装成官方结论。
- 生成内容只基于结构化字段、来源信息和已有 AI 动态，不允许模型新增财务数字。

需要 `.env` 中配置 OpenAI-compatible API。

### 7. 看 AI 相关动态

右侧 AI Tracker 会按当前公司检索近三个月 AI 相关新闻和公司动态。后端会查询：

- AI HOT public API。
- Google News RSS。
- GDELT。

如果抓不到足够高置信条目，会展示本地记录或待补充入口，不编造新闻。

## 技术栈

### 前端

- `Next.js 16.2.10` App Router。
- `React 19.2.4`。
- `TypeScript` strict mode。
- `Tailwind CSS 4`，当前主要样式集中在 `src/app/globals.css`。
- `lucide-react` 用于图标。
- 自定义 SVG chart components：`src/lib/charts.tsx`。

主要页面：

- `src/app/page.tsx`：dashboard 主界面。
- `src/app/layout.tsx`：应用 layout 和 metadata。
- `src/app/globals.css`：全局样式、布局、卡片、图表和响应式规则。

### 后端 API

使用 Next.js Route Handlers：

- `src/app/api/companies/route.ts`：返回 dashboard 公司数据。
- `src/app/api/generate-note/route.ts`：调用 LLM 生成财报 Quick Notes。
- `src/app/api/ai-news/route.ts`：抓取 AI 相关新闻。

### 数据库和存储

- `PostgreSQL 16`。
- `Prisma 7.8`。
- `@prisma/client` + `@prisma/adapter-pg`。
- 本地 snapshot fallback：`data/earnings-snapshot.json`。
- Prisma schema：`prisma/schema.prisma`。

核心模型：

- `Company`：股票池公司。
- `EarningsReport`：财报记录。
- `FinancialMetric`：结构化财务指标。
- `BusinessSegment`：业务分部。
- `QuickNote`：财报摘要和观察点。
- `AIDevelopment`：AI 相关动态。
- `SourceDocument`：官方公告、PDF、HTML、新闻原文和 source hash。
- `ProcessingJob`：抓取、解析、LLM、校验等任务记录。

### 数据源和解析

官方/半官方来源：

- SEC submissions / Archives / CompanyFacts。
- HKEX 官方公告搜索与 CNINFO 官方财务公告自动发现，`knownReports` 作为网络或 parser 失败时的兜底。
- `pdf-parse` 用于 PDF 文本抽取。

第三方 bootstrap：

- Python `.venv`。
- `AkShare 1.18.64`。
- AkShare/EastMoney 财务指标和历史日线。

解析层：

- `src/lib/sources/parser.ts`：统一 parser 入口。
- `src/lib/sources/netease-profile.ts`：网易 2026 Q1 deterministic parser。
- `src/lib/sources/baidu-profile.ts`：百度 2026 Q1 deterministic parser。
- `src/lib/sources/sec-6k-standard-profile.ts`：SEC 6-K 通用 parser scaffold。
- `src/lib/sources/sec-companyfacts-profile.ts`：美股 10-Q / CompanyFacts parser scaffold。
- `src/lib/sources/pdf-text-profile.ts`：PDF 文本 parser scaffold。
- `src/lib/sources/akshare.ts`：AkShare payload 到 dashboard 数据结构的转换。

### AI 和外部服务

- OpenAI-compatible Responses API。
- AI HOT public API。
- Google News RSS。
- GDELT document API。

LLM 相关代码：

- `src/lib/llm.ts`：Prompt、schema、API 调用和结果解析。
- `src/app/api/generate-note/route.ts`：LLM 生成入口。

### 工程工具

- `ESLint 9`。
- `tsx`。
- `tsconfig-paths`。
- `Docker Compose`，用于本地 PostgreSQL。
- `dotenv`。

## 已实现功能

### Dashboard 交互

- 公司 tracking list。
- 公司搜索和选择。
- 最新财报 hero。
- 数据质量 badge。
- 核心 KPI 卡片。
- 指标来源展示和外链。
- 近 1Q / 2Q / 4Q / 8Q 趋势图。
- 趋势图 hover tooltip。
- 业务分部 tab 和总览。
- Market Reaction 卡片。
- AI Report Writer。
- AI Tracker。
- 复制 Quick Notes 文案。
- 公司首屏 Earnings Call Brief。
- 电话会管理层表态、业绩指引、重点 Q&A 和逐字稿引用。
- 官方 URL、Alpha Vantage 和人工文本/PDF 导入。

### Earnings Calls

电话会模块只展示已经结束并取得逐字稿的会议。读取顺序为 PostgreSQL、`data/earnings-calls-snapshot.json`，没有记录时展示可操作空状态。
完整来源实测记录见 [`docs/earnings-call-sources.md`](docs/earnings-call-sources.md)。

- 官方 transcript URL 优先，支持 HTML、纯文本和 PDF。
- 官方 IR 会自动遍历结果页，识别 transcript、prepared remarks/会议纪要和 webcast/audio，并在来源元数据中区分三层材料。
- AI 电话会解析采用固定中文国际惯例结构：核心结论、管理层表态、关键 KPI、战略主题与语气、业绩指引、风险与逆风、资本配置、重点 Q&A 和后续观察；每项都保留逐字稿 turn 引用。
- 对已入库逐字稿批量生成/刷新标准化 AI 解析：`npm run analyze:calls -- --all --force`；单家公司使用 `--company apple`。
- 只刷新全局中文核心结论并重算 speaker/Q&A 结构：`npm run analyze:calls -- --all --headlines --force`。
- tracking list 中的公司都配置了默认期次或官网专属发现入口；批量运行 `npm run refresh:calls -- --all --discover-only`，加 `--no-llm` 可用抽取式摘要入库。官方回放但没有 ASR 凭证时，脚本返回 `official-media-only` 并输出 `officialReplayUrls`，不会把回放误报成逐字稿。
- webcast/audio 只有在配置 ASR 凭证或自建 PCM 接口后才会下载并调用语音识别，结果标记为“ASR 生成、待校验”。
- 单独验收开发提供的 PCM 文件可运行 `npm run asr:transcribe -- --file /path/to/call.pcm`；命令使用同一 ASR 接口、响应解析和限流队列。
- 配置 `ALPHA_VANTAGE_API_KEY` 后，会尝试免费 `EARNINGS_CALL_TRANSCRIPT` 接口。
- Apple 和 Microsoft 默认使用 EarningsCall 官方 SDK 对应的 demo API；配置 `EARNINGSCALL_API_KEY` 后可扩展到更多公司。
- 配置 `REPORTIFY_API_TOKEN` 后，会在 EarningsCall API 之后尝试 Reportify；可用 `REPORTIFY_SEARCH_BODY_JSON` 覆盖私有接口请求体。
- 配置 `API_NINJAS_API_KEY` 后，会尝试 API Ninjas `earningstranscript` 接口。
- 本地开发允许粘贴逐字稿或上传 `.txt`、`.md`、`.html`、`.pdf`。
- 配置 OpenAI-compatible API 时生成带逐字稿引用的中文摘要；未配置时保存抽取式草稿并标记待校验。
- 第三方 API 全文默认不对外返回，只展示摘要引用片段；明确取得展示权限后可打开全文开关。

当前覆盖为 7 家已有文字材料、6 家仅有官方回放、5 家缺少可用会后材料。ASR 只适用于 6 家官方回放；Aeromexico、中文在线、微博、网易、百度仍需官方 IR/CDN 直链、具备内容授权的第三方来源或人工补录。`data/coverage-report.json` 会为这 5 家记录官方发现状态、入口 URL 和下一步动作。

### 数据读取

`/api/companies` 当前读取顺序：

1. 如果配置了非本地模板的 `DATABASE_URL`，优先读取 PostgreSQL 中已发布的结构化财报。
2. 如果存在 `data/earnings-snapshot.json`，读取本地 snapshot。
3. 如果没有 snapshot，尝试 live SEC fallback 拉取网易官方 6-K。
4. 如果 live SEC 失败，使用本地 seed 数据兜底。

这个顺序保证本地 demo 不依赖数据库，同时接上真实数据库后可以自然切到 SQL-first。

### 官方 parser

`parser:plan` 状态已拆分为 `validated`、`registered-unverified`、`not-configured`。注册了 profile 只代表代码路径存在；只有真实官方解析结果进入当前快照后，才标记为 `validated / official-published`。运行 `npm run coverage:report` 可生成 `data/coverage-report.json`。

当前已实现 deterministic parser：

- 网易 2026 Q1：SEC 6-K Exhibit 99.1。
- 百度 2026 Q1：SEC 6-K Exhibit 99.1。
- Aeromexico 2025 FY：SEC 20-F inline XBRL。
- Alphabet、Meta、Apple、微软：SEC CompanyFacts 公司级指标与 10-Q HTML 分部表。
- 阿里、京东、携程、微博、知乎：SEC 6-K Exhibit HTML 公司级指标和主要收入分部。

支持内容：

- 总营收。
- 毛利润。
- 毛利率。
- 营业利润和营业利润率，视公告表格而定。
- 归母净利润。
- YoY / QoQ。
- 业务分部收入、占比、同比、环比。
- source anchor。
- Quick Note seed。
- SQL 持久化和 snapshot 输出。

Alphabet、Meta、Apple、微软的 10-Q 分部 parser 已用真实 SEC 文件验收，分别覆盖 3、2、5、3 个分部，并保留当前期与上年同期值。分部趋势优先展示官方历史；只有明确披露增速且没有历史表时才反推比较期，并在界面标记为“增速反推”。

### 外部 parser 选型

- SEC：优先参考 `edgartools` 的 XBRL / CompanyFacts 思路，但当前项目先直接调用 SEC 官方 CompanyFacts JSON，在 TypeScript parser 内归一化到 `ParsedEarningsReport`，避免把 Python 运行时嵌进 Next API。
- 中概 6-K：继续使用现有 deterministic row-label parser，`edgar-parser` 类项目只适合作为 8-K/6-K exhibit 发现和 fact 对齐参考。
- A 股 / 港股 PDF：ZenParse 和 FilingDelta 更适合做 PDF 预处理、引用定位和表格 JSON，不直接作为主 parser 依赖；后续可把它们的“父子分块 + 表格组”思路接到 `SourceDocument`。
- AkShare：继续作为第三方 fallback 和行情反应 bootstrap，不替代官方 parser。
- Smart-Finance-Rating：偏 AI 提数和评分，不适合作为 deterministic parser 主链路。

### AkShare/EastMoney 第三方指标

AkShare bootstrap 已经覆盖当前 tracking list 的 18 家公司，能拉到公司级核心财务指标：

- 总营收。
- 毛利润。
- 毛利率。
- 归母净利润。
- YoY / QoQ。
- 多期历史趋势。

AkShare 数据与官方快照按期次合并：同一报告边界始终保留官方指标、来源和分部，仅用第三方数据补多期历史；只有官方 parser 缺失或第三方期次更新时才标记为 `AkShare third-party`，这类数据不开放 LLM 财报生成。

### 行情反应

已接入 AkShare/EastMoney 历史日线，用于计算财报后首个交易日反应。

当前 snapshot 有 5 家同季度可用结果：

- `chineseall`：中文在线。
- `meta`：Meta。
- `apple`：Apple。
- `netease`：网易。
- `baidu`：百度。

计算口径：

```text
按盘前/盘中/盘后公告时段选择基准收盘 -> 首个可交易反应窗口的开盘价/收盘价
```

结构化字段已包含公告时段、基准与反应日成交量、成交量变化、换手率、基准指数/ETF 涨跌和超额收益，并已贯通 snapshot、PostgreSQL、首页和公司详情页。只在存在可靠公告时点且历史行情请求成功时写入；当前 EastMoney 价格接口会间歇性断开，未成功的 13 家继续显示不可用。Alphabet 已更新到 2026 Q2，因此没有沿用旧 Q1 行情。

### 历史季度档案

- 公司详情页可进入任一已保存季度，并按真实历史基数计算 YoY/QoQ；比较期缺失时显示“未披露”，不再填 0。
- 利润率变化使用百分点，收入和利润使用增长率。
- 历史页和 Markdown/CSV 导出共用同一个季度模型，保留该期来源、Quick Note、分部和缺失状态。
- 当前 18 家都有 8 个历史点；17 家有多期营业利润率，16 家有多期费用率。费用率在未直接披露时按 `(毛利润 - 营业利润) / 营收` 计算。

### AI 相关新闻

`/api/ai-news` 已实现：

- 公司别名生成。
- AI HOT 查询。
- Google News RSS 查询。
- GDELT 查询。
- 近三个月窗口。
- 去重、相关性过滤和排序。
- 最多展示三条。
- 保留原始 source URL。
- 失败时 fallback 到本地记录或待补充项。

### LLM Quick Notes

已实现：

- 只允许 `SEC verified` 公司调用。
- 输入使用结构化指标、业务分部、AI 动态和 source 信息。
- JSON schema 输出。
- 输出字段包括 `headline`、`summary`、`financials`、`segments`、`aiDynamics`、`watchItems`、`copyText`。
- 前端支持重新生成和复制。

## 待实现功能

### 官方 parser 覆盖

18 家当前期官方 deterministic parser 已通过快照验收。后续重点是增加更老季度的官方分部表和 source archive，尤其是当前只有单期分部历史的 Aeromexico；第三方历史只作为趋势补充，不替代官方档案。

### 公告日和行情反应

还需要：

- 给未覆盖公司补可靠到分钟的 `knownReports.releaseDate` 或公告发现逻辑。
- 接入稳定、具备授权的行情 API，并补齐港股/美股/A 股正式交易日历。
- 在现有基准、成交量和换手率字段上增加异常波动阈值与告警。
- 后续如需商用，应替换为正式授权行情 API。

### 数据平台

待实现：

- 把 snapshot 流程迁移到 SQL-first 的定时任务。
- 把现有人工校验和 ProcessingJob 模型接到正式公司数据库与权限系统。
- 将当前进程内刷新升级为独立队列 worker、失败重试和告警。
- Redis/BullMQ 目前只在 PRD 里规划，代码中尚未落地。

### 产品功能

待实现：

- 股票池维护页 `/admin/companies`。
- PDF 导出；Markdown 和 CSV 已完成。
- 用户权限和登录。
- 估值和一致预期对比。

## 环境变量

复制 `.env.example` 到 `.env`，按需填写。

```bash
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/earnings_dashboard?schema=public"
OPENAI_API_KEY=""
OPENAI_BASE_URL="https://oneapi-comate.baidu-int.com/v1"
OPENAI_MODEL="gpt-5.5-coding-plan"
OPENAI_DISABLE_RESPONSE_STORAGE="true"
OPENAI_REASONING_EFFORT="xhigh"
EARNINGS_CALLS_ENABLED="true"
ENABLE_MANUAL_CALL_IMPORT="true"
ALPHA_VANTAGE_API_KEY=""
EARNINGSCALL_API_KEY=""
API_NINJAS_API_KEY=""
REPORTIFY_API_TOKEN=""
REPORTIFY_API_URL="https://api.reportify.cn/v2/search/conference-calls"
REPORTIFY_AUTH_SCHEME="Bearer"
REPORTIFY_SEARCH_BODY_JSON=""
ASR_API_KEY=""
ASR_PROTOCOL="openai"
ASR_BASE_URL="https://api.openai.com/v1"
ASR_TRANSCRIBE_PATH="/audio/transcriptions"
ASR_MODEL="gpt-4o-mini-transcribe"
ASR_MAX_FILE_BYTES="26214400"
ASR_MAX_PCM_BYTES="268435456"
ASR_CHUNK_SECONDS="600"
ASR_MIN_CHUNK_SECONDS="10"
ASR_CACHE_DIR=".cache/earnings-calls/asr"
ASR_MEDIA_FETCH_TIMEOUT_MS="300000"
MEDIA_SERVER_CACHE_DIR=".cache/earnings-calls/asr/media-server"
ASR_TIMEOUT_MS="1800000"
ASR_MAX_ATTEMPTS="3"
ASR_REQUEST_INTERVAL_MS="2000"
ASR_MAX_REQUEST_INTERVAL_MS="60000"
ASR_PCM_SAMPLE_RATE="16000"
ASR_PCM_CHANNELS="1"
OFFICIAL_IR_FETCH_TIMEOUT_MS="12000"
OFFICIAL_IR_MAX_PAGES="8"
OFFICIAL_IR_TOTAL_TIMEOUT_MS="60000"
ALLOW_THIRD_PARTY_TRANSCRIPT_DISPLAY="false"
REDIS_URL="redis://localhost:6379"
```

说明：

- `DATABASE_URL`：PostgreSQL 连接串。当前 `/api/companies` 默认不会主动使用本地模板库，避免本机没有数据库时页面卡住。
- `OPENAI_API_KEY`：生成 Quick Notes 必需。
- `OPENAI_BASE_URL`：OpenAI-compatible API 地址。
- `OPENAI_MODEL`：生成财报摘要使用的模型。
- `EARNINGS_CALLS_ENABLED`：设为 `false` 时关闭电话会刷新写入接口。
- `ENABLE_MANUAL_CALL_IMPORT`：生产环境中显式开启人工补录接口；开发环境默认可用。
- `ALPHA_VANTAGE_API_KEY`：可选的免费电话会 transcript API Key。
- `EARNINGSCALL_API_KEY`：可选；未配置时 demo 仅覆盖 Apple 和 Microsoft。
- `API_NINJAS_API_KEY`：可选的 API Ninjas transcript Key。
- `REPORTIFY_API_TOKEN`：可选的 Reportify token；当前接口需要有效授权，未配置时不会请求。
- `REPORTIFY_SEARCH_BODY_JSON`：可选，覆盖 Reportify 搜索请求体，以适配账户对应的私有协议。
- `ASR_API_KEY`：可选的音频转写凭证；未配置时官方 webcast 只会被识别为候选，不会生成伪造文本。自建内网接口不要求鉴权时留空即可。
- `ASR_PROTOCOL` / `ASR_BASE_URL` / `ASR_TRANSCRIBE_PATH`：语音识别协议和地址。OpenAI 兼容接口使用 `openai`；开发提供的 PCM multipart 接口使用 `multipart-pcm`、`http://10.138.183.147:8017` 和 `/transcribe`，请求只发送 `file` 字段。
- `ASR_MODEL`：OpenAI 兼容接口的模型字段；`multipart-pcm` 接口不会发送该字段。
- `ASR_MAX_FILE_BYTES` / `ASR_MAX_PCM_BYTES`：普通音频下载和完整 PCM 缓存的大小上限，默认分别为 25MB、256MB。媒体直链使用 Range/HLS 流式抽取，不受 25MB 原文件限制。
- `ASR_CHUNK_SECONDS` / `ASR_MIN_CHUNK_SECONDS` / `ASR_CACHE_DIR`：PCM 分段秒数、OOM 自动二分阈值和缓存目录。`multipart-pcm` 会强制限制为最多 600 秒；若 forced-aligner OOM，当前段会自动二分到约 10 秒。完整 PCM 和每个成功分段的文字都会持久缓存。
- `ASR_MEDIA_FETCH_TIMEOUT_MS`：本地媒体 relay 读取单个 HLS/Range 响应的超时，默认 5 分钟。
- `MEDIA_SERVER_CACHE_DIR`：播放器 replay URL 到真实 HLS 元数据的缓存目录；官网入口瞬时失败时回退最近一次成功解析。
- `ASR_TIMEOUT_MS` / `ASR_MAX_ATTEMPTS`：单次 ASR 超时和可重试次数，默认 30 分钟、3 次。
- `ASR_REQUEST_INTERVAL_MS` / `ASR_MAX_REQUEST_INTERVAL_MS`：ASR 全局单请求队列的最小间隔和上限，默认 2 秒；超过 3 分钟的音频按时长线性增加间隔，避免服务器被突发请求压垮。队列在单个 Node 进程内生效；多实例部署需要把刷新任务收敛到单 worker 或接入共享队列。
- `ASR_PCM_SAMPLE_RATE` / `ASR_PCM_CHANNELS`：PCM 约定，默认转换为 16kHz、单声道、16-bit little-endian PCM；转换使用项目依赖 `ffmpeg-static`，也可通过 `FFMPEG_PATH` 覆盖。
- `ALLOW_THIRD_PARTY_TRANSCRIPT_DISPLAY`：是否返回第三方 API 全文，默认只返回引用片段。
- `REDIS_URL`：预留给后续任务队列，当前未实际使用。

## 本地数据库

启动 PostgreSQL：

```bash
docker compose up -d postgres
```

生成 Prisma Client：

```bash
npm run db:generate
```

推送 schema：

```bash
npm run db:push
```

写入 tracking companies：

```bash
npm run db:seed
```

如果要连接云数据库或公司数据库，把 `.env` 中的 `DATABASE_URL` 换成目标连接串，再执行同样命令。

## 数据导入和维护脚本

查看 parser 覆盖状态：

```bash
npm run parser:plan
```

抓官方财报并入库：

```bash
npm run import:earnings -- --company netease --period 2026Q1
```

只 dry-run，不入库：

```bash
npm run import:earnings -- --company netease --period 2026Q1 --dry-run
```

生成官方 parser snapshot：

```bash
npm run snapshot:earnings
```

抽取官方来源文本但不解析：

```bash
npm run extract:source -- --company jd
npm run extract:source -- --company tencent --source-url https://example.com/results.pdf
```

安装 AkShare Python 依赖：

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-akshare.txt
```

验证 AkShare 覆盖，不写文件：

```bash
npm run import:akshare -- --all --dry-run
```

生成合并 snapshot：

```bash
npm run snapshot:akshare
```

修复历史 snapshot 中的缺失值占位：

```bash
npm run snapshot:repair
```

## 目录结构

```text
src/app/page.tsx                       Dashboard 主页面
src/app/api/companies/route.ts          公司数据 API
src/app/api/generate-note/route.ts      LLM Quick Notes API
src/app/api/ai-news/route.ts            AI 新闻 API
src/lib/charts.tsx                      图表组件
src/lib/mock-data.ts                    前端数据类型和 demo fallback
src/lib/parsed-to-dashboard.ts          parser 结果转 dashboard 数据
src/lib/db-to-dashboard.ts              SQL 结果转 dashboard 数据
src/lib/snapshot.ts                     snapshot 读写
src/lib/llm.ts                          LLM 调用和 schema
src/lib/sources/*                       数据源、parser、profile 和持久化逻辑
scripts/import-earnings.ts              官方财报导入
scripts/import-akshare.ts               AkShare 第三方指标导入
scripts/akshare-provider.py             AkShare Python provider
scripts/list-parser-plan.ts             parser 覆盖检查
scripts/repair-snapshot.ts              snapshot 修复脚本
prisma/schema.prisma                    数据库模型
data/earnings-snapshot.json             本地 snapshot
docs/PRD.md                             产品需求说明
```

## 数据质量说明

`SEC verified`：

- 官方 SEC 来源。
- 已经过 deterministic parser。
- source URL 和 source anchor 可追溯。
- 可以使用 LLM Quick Notes。

`AkShare third-party`：

- AkShare/EastMoney 第三方指标。
- 适合做 tracking list 和趋势预览。
- 不替代官方 parser。
- 不开放 LLM 财报生成。

`Demo`：

- 本地 seed/fallback 演示数据。
- 只用于页面兜底。

## 当前已知限制

- 当前期官方 parser 已覆盖 18 家；更早季度仍缺少完整官方分部、Quick Note 和逐字段来源档案。
- AkShare/EastMoney 是第三方公开数据源，可能因上游字段、网络或限流变化导致抓取失败。
- 行情反应依赖可靠公告日，不能用财报报告期截止日替代。
- 公司详情、历史季度详情和数据管理页已拆分；股票池维护页仍待实现。
- Redis/BullMQ、权限、定时任务、人工校验后台尚未实现。
- LLM 生成依赖外部 OpenAI-compatible 服务和 API key。

## 设计和实现原则

- 先结构化，再总结。
- 先官方来源，再第三方补齐。
- 有来源才展示数字。
- 缺失就明确显示缺失。
- 让 parser 和数据质量决定功能开关，而不是让 UI 或 LLM 掩盖数据边界。
