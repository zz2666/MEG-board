# Earnings Call 来源验证记录

最近复核：2026-07-28（补充 SEC 2006-2026 历史样本、CNINFO 全历史检索和官方回放状态）。

| 来源 | 实测结果 | 项目决策 |
| --- | --- | --- |
| EarningsCall API / `earningscall-python` | 官方 SDK 活跃；demo 无 Key 可访问 Apple、Microsoft。实测 AAPL 2026Q2 level 2 返回 63 个 speaker turns、speaker 名称/职位映射和约 54KB 正文；MSFT events 覆盖到 2026Q3；NTES demo 返回 403。 | 已接入。默认 demo 覆盖 AAPL/MSFT，配置 `EARNINGSCALL_API_KEY` 后尝试更多公司。第三方全文默认只展示引用片段。 |
| API Ninjas | 正确 endpoint 为 `/v1/earningstranscript`，使用 `X-Api-Key`；未带 Key 返回 `Missing API Key`，无效 Key 返回 `Invalid API Key`。当前环境无有效 Key，未验证实际响应字段和套餐覆盖。 | 已接为可选 Provider，兼容字符串或 speaker 数组响应；必须配置 `API_NINJAS_API_KEY`。正式上线前需用有效 Key 做 fixture 验证。 |
| Reportify | 当前 API host 为 `api.reportify.cn`；`POST /v2/search/conference-calls` 存在但无 token 返回 401 `Invalid user authorization`。公开 OpenAPI/Swagger 为 404，官网帮助文档需要飞书登录。 | 暂不接入。需要有效 token 和私有文档确认 Authorization 格式、POST body、返回字段与再分发权限，不能猜测协议。 |
| DefeatBeta API | Apache-2.0，仓库活跃，2026-07-14 仍有提交；数据来自 Hugging Face Parquet，文档样例含 TSLA 2026Q1。运行依赖 Python 3.11、DuckDB、Pandas 等；当前部署环境直连 Hugging Face 持续超时。 | 不放入在线请求链。后续可做独立离线同步任务，并固定数据集版本与来源许可。 |
| `foolcalls` | 工程包含本地/S3、限速与结构化输出，但仓库无许可证，最后代码提交在 2022 年，底层直接抓取 fool.com。 | 不接入生产。代码许可证和内容再分发权都不明确。 |
| `motley-fool-scraper` | BSD-2-Clause 只覆盖代码；README 明确为教学用途、只抓第一页，并明确 Motley Fool Terms 禁止 scraping。 | 禁止接入。 |
| SeekingAlpha scraper 项目 | 多为低维护教学脚本，无稳定接口与内容授权，依赖目标站反爬策略。 | 禁止接入。 |
| Alpha Vantage | demo 已验证能返回结构化 speaker/title/content；完整使用需要免费 API Key。 | 已接入为可选后备 Provider。 |

## 官方发现与三层材料

官方 IR 不再要求预先配置逐字稿 URL。每次刷新会从公司 IR 首页和公司适配器提供的季度结果页开始，有限深度遍历同站链接，并按当前期次和材料信号排序：

1. HTML/PDF transcript：原文解析后标记 `materialType=transcript`、`official-verbatim`。
2. prepared remarks、演示材料或投资者关系活动记录：作为官方电话会材料展示，标记 `materialType=prepared-remarks`、`official-non-verbatim`，UI 明确提示不是逐字稿。
3. webcast/audio：解析并抽取回放；配置 OpenAI-compatible ASR，或配置不需要 Key 的 `multipart-pcm` 服务后，保存机器文本并标记 `materialType=audio-asr`、`machine-generated-pending-review`。没有可用 ASR 时会继续走后备 Provider，不会伪造逐字稿。

已为 tracking list 全部公司配置默认期次或专属官网入口。京东、快手、哔哩哔哩、美团、美图、知乎、携程还保存了已核验的官方回放 URL；脚本即使没有 ASR 凭证，也会在失败结果中打印 `officialReplayUrls`，不再把“已找到官网回放但尚未转写”误报成“没有信息源”。所有发现结果都会保留 `discoveredFrom` 和（ASR 时）`mediaUrl`。

## 当前来源顺序

1. 已知官方 IR URL（兼容历史配置）。
2. 官方 IR 自动发现（三层材料）。
3. EarningsCall API。
4. Reportify（需 `REPORTIFY_API_TOKEN`，协议字段可由环境变量覆盖）。
5. API Ninjas。
6. Alpha Vantage。
7. 人工粘贴或上传文本、HTML、PDF。

Provider 失败会继续尝试后备来源。API Key 仅通过服务端环境变量读取，不写入 URL 日志或客户端响应。

## 官方回放转写流程

### Media Server 回放

`edge.media-server.com/mmc/p/<hash>` 不是音频文件，而是播放器入口。适配器按公开播放器协议完成以下步骤：

1. 从 landing HTML 读取 `VERSIONTIME` 和 `PLAYER_HASH`，初始化 player session 并保留 Cookie、`player_view_id` 和语言。
2. 如果播放器要求 guestbook，只提交 `container=GUESTBOOK` 的真实输入字段。`welcome` 等 `container=LAYOUT` 的页面配置不能当作必填输入；当前通用值为非个人化的 Research 身份，携程的必填 `salutation` 使用播放器接受的 `Mr.`。
3. 注册后读取 playlist/item hash，再加载 item payload；优先取 `clip.master_path`，否则取 `clip.meta_path`，得到真实 HLS URL。成功结果按 replay URL 缓存；本轮六条已验证的 HLS 元数据也固化在公司配置中，后续官网入口瞬时失败时仍可继续使用最近一次已验证结果。
4. `ffmpeg-static` 在当前环境直接读这些 HTTPS 加密 HLS 时会崩溃，因此本地启动仅监听 `127.0.0.1` 的 HTTP relay。relay 只允许同一上游主机，转发 Range，并解析同主机的 HLS 分片和 AES-128 key。直接 MP4 同样通过 Range 读取，不会先下载 4GB 原视频。

2026-07-29 实测解析成功的回放如下；这些媒体 URL 由播放器动态解析，生产任务仍以配置中的官方 replay URL 为入口：

| 公司 | 期次 | 回放结果 |
| --- | --- | --- |
| Aeromexico | 2026 Q2 | `tvzukdqq_en_enc1_audio_part1.m3u8`，标题和 2026-07-14 举办时间已读出。 |
| 京东 | 2026 Q1 | `qomeu8n9_en_enc2_audio_part1.m3u8`，标题和 2026-05-12 举办时间已读出。 |
| 快手 | 2026 Q1 | `o3o739my_en_enc1_audio_part1.m3u8`，标题和 2026-05-27 举办时间已读出。 |
| 美团 | 2026 Q1 | `g4tb9oyb_en_enc1_audio_part1.m3u8`，标题和 2026-06-01 举办时间已读出。 |
| 美图 | 2025 FY | 官网直链 MP4；已验证对 4.05GB 文件按 Range 抽取 PCM。 |
| 知乎 | 2026 Q1 | `pan6sbtt_en_enc1_audio_part1.m3u8`，标题和 2026-06-03 举办时间已读出。 |
| 携程 | 2026 Q1 | `ge5wo4h6_en_enc1_part1.m3u8`，标题和 2026-06-25 举办时间已读出。 |

### PCM、分段与断点恢复

运行一次完整音频准备：

```bash
npm run asr:prepare -- --company aeromexico,jd,kuaishou,meituan,meitu,zhihu,trip
```

输出统一为 16kHz、单声道、16-bit little-endian PCM。PCM 以“源 URL + 采样率 + 声道数”的 SHA-256 缓存到 `.cache/earnings-calls/asr/pcm`；写入使用临时文件后原子 rename，失败不会留下可误用的半文件。ASR 初始以最多 600 秒分段；若 forced-aligner OOM，失败段自动二分为 300、150、75 秒，必要时继续到约 `ASR_MIN_CHUNK_SECONDS`（默认 10 秒），不会重跑已成功的大段。成功文字按“服务地址 + 模型 + PCM 内容”缓存到 `transcripts`；后续重跑会跳过已完成分段。

逐家转写并写入 snapshot：

```bash
npm run refresh:calls -- --company aeromexico --period "2026 Q2" --no-llm
npm run refresh:calls -- --company jd --period "2026 Q1" --no-llm
npm run refresh:calls -- --company kuaishou --period "2026 Q1" --no-llm
npm run refresh:calls -- --company meituan --period "2026 Q1" --no-llm
npm run refresh:calls -- --company meitu --period "2025 FY" --no-llm
npm run refresh:calls -- --company zhihu --period "2026 Q1" --no-llm
npm run refresh:calls -- --company trip --period "2026 Q1" --no-llm
```

### ASR 故障诊断

开发 PCM 服务先检查 `GET http://10.138.183.147:8017/health`。重点看 `max_audio_seconds`、`queue_size`、`completed/failed`、`disable_align` 和 `last_error`。当前服务声明单段最多 600 秒；若 `last_error` 为 forced-aligner `CUDA out of memory`，即使上游 Qwen3-ASR 已完成也不会返回正文。OpenAPI 没有由客户端关闭 aligner 的参数，8007 上游只监听远端 localhost，当前机器不能直连，因此不要用高频重试加重队列；等待 GPU 释放、由服务维护者释放显存，或等待健康页显示服务端 `disable_align=true` 后，重新执行同一条 `refresh:calls` 即可从缓存续跑。

入库后必须核对 `materialType=audio-asr`、`verification=machine-generated-pending-review`、`status=needs-review`、正文长度和 `source.mediaUrl`。最后运行 `npm run coverage:report`、`npm test`、`npx tsc --noEmit` 和 `git diff --check`。

### 2026-07-29 七场转写结果

七场官方回放已全部完成 PCM 准备、ASR、snapshot 入库和覆盖报告刷新。ASR 块只作为审核边界，speaker 固定为 `ASR segment N`，不把分段边界伪装成真实说话人；所有记录保持待人工复核状态。

| 公司 | 期次 | 音频时长 | ASR 字符 | 分段 | 入库状态 |
| --- | --- | ---: | ---: | ---: | --- |
| Aeromexico | 2026 Q2 | 43:32 | 37,630 | 5 | `needs-review` |
| 京东 | 2026 Q1 | 80:23 | 47,901 | 9 | `needs-review` |
| 快手 | 2026 Q1 | 66:17 | 52,783 | 7 | `needs-review` |
| 美团 | 2026 Q1 | 58:21 | 41,286 | 6 | `needs-review` |
| 美图 | 2025 FY | 69:38 | 20,913 | 7 | `needs-review` |
| 知乎 | 2026 Q1 | 59:34 | 38,877 | 6 | `needs-review` |
| 携程 | 2026 Q1 | 49:10 | 37,545 | 5 | `needs-review` |

合计约 7 小时 7 分钟、276,935 字符。覆盖报告中七家均为 `earningsCall=machine-generated-pending-review`、`earningsCallSourceStatus=material-published`，不再是 `official-media-only`。

## 2026-07-15 批量实测

| 公司/适配器 | 期次 | 结果 |
| --- | --- | --- |
| Microsoft | 2026 Q3 | EarningsCall demo 逐字稿跑通并入快照；本轮官方页未发现可直接解析的 transcript。 |
| Alphabet | 2026 Q1 | Q4 FinancialReport feed 定位 `Webcast & Transcript` 官方页，解析约 54K 字符并入快照。 |
| Meta | 2026 Q1 | Q4 FinancialReport feed 定位官方 Earnings Call Transcript PDF，解析约 58K 字符并入快照。 |
| 腾讯 | 2026 Q1 | 官方 IR 发现业绩演示 PDF，按 prepared remarks/官方非逐字稿入快照。 |
| 中文在线 / CNINFO | 2026 Q1 | CNINFO 只有“召开 2025 年度业绩说明会”的会前公告，未发现会后活动记录；邀请/通知已明确排除，未入库。 |
| 网易 | 2026 Q1 | 公司 IR/Q4 feed 在当前网络持续超时；EarningsCall demo 返回 403，缺少正式 `EARNINGSCALL_API_KEY` / `REPORTIFY_API_TOKEN`，暂未入库。 |
| 百度 | 2026 Q1 | 公司 IR/Q4 feed 在当前网络持续超时；EarningsCall demo 返回 403，缺少正式 `EARNINGSCALL_API_KEY` / `REPORTIFY_API_TOKEN`，暂未入库。 |

此前的 7 个验证目标中，4 个已读到材料并入快照；网易、百度的发现链路已配置，但在现有网络和凭证条件下无法取得正文；中文在线未发布可验证的会后材料。批量脚本会打印缺失的可选凭证，不会把财报新闻稿或说明会邀请冒充电话会材料。

## 2026-07-16 新增 10 家逐个官网实测

| 公司 | 期次 | 官网结果 | 当前处理 |
| --- | --- | --- | --- |
| 阿里巴巴 | 2026 Q4 | 官方 IR 当前返回 403；SEC 官方结果公告可访问，但未发现逐字稿/会后材料。 | 不把结果公告冒充电话会材料；保留官网种子重试。 |
| 京东 | 2026 Q1 | 官方会议页、回放和 9 页 Financial and Operational Highlights 均已定位。 | CLI 状态 `official-media-only`；回放 URL 已固化，等待 ASR。 |
| 快手 | 2026 Q1 | 官方 Events 页定位 `zuzns632` 财报会回放。 | CLI 状态 `official-media-only`；回放 URL 已固化，等待 ASR。 |
| 哔哩哔哩 | 2026 Q1 | 官方 IR 发布 `bili-1q-2026-conference-call-transcript.pdf`。 | 14,845 字符官方逐字稿已写入 snapshot。 |
| 美团 | 2026 Q1 | 官方投资者关系页定位 `gu9tts8z` 电话会录音。 | CLI 状态 `official-media-only`；回放 URL 已固化，等待 ASR。 |
| 美图 | 2025 FY | 官方投资者页定位年度业绩发布会 MP4。 | CLI 状态 `official-media-only`；回放 URL 已固化，等待 ASR。 |
| 知乎 | 2026 Q1 | 官方 Webcasts 页定位 `f7bed2yo` 回放。 | CLI 状态 `official-media-only`；回放 URL 已固化，等待 ASR。 |
| 携程 | 2026 Q1 | 官方 Webcasts 页定位 `up9dq6oz` 回放。 | CLI 状态 `official-media-only`；回放 URL 已固化，等待 ASR。 |
| 微博 | 2026 Q1 | 官方 IR 在当前网络持续超时，未取得正文或可核验回放。 | 保留三组官网种子；不降级伪造材料。 |
| Aeromexico | 2026 Q2 | 官网 `/investors` 为通用航旅站；未发现电话会材料。SEC 官方 Q2 6-K 财报正文可访问。 | 电话会不入库；保留官网入口重试。 |

这 10 家均已逐个执行官网发现。结论是：B 站已完整跑通并入库；京东等 6 家有官方回放，但当前 `.env` 未配置 `ASR_API_KEY`，不能生成机器逐字稿；阿里、微博和 Aeromexico 暂无可核验的会后电话会正文。

## 2026-07-17 复核

- 18 家重新执行官网发现：7 家已有可用文字材料（其中 5 家官方、2 家第三方）、6 家只有官方回放、5 家仍未发现会后材料。
- 阿里官网季度结果页新增/已暴露 `transcriptUrl`、`presentationUrl`、`webcastUrl`。已验证英文 transcript PDF 为 18 页、37,245 字符，并写入本地快照；来源标记为 `official-verbatim`。
- 官方发现器现会解析阿里 SSR 页面中的 `QuarterlyData` manifest，后续不再依赖手工固化 URL。
- 京东、快手、美团、美图、知乎、携程的官方回放页未发现可下载的 transcript、字幕或 presentation 文本，仍需 ASR。
- 网易、百度官网在本轮网络环境连接失败，微博官网返回 Akamai 403；中文在线仅发现会前说明会公告；Aeromexico 未发现对应电话会。因此不把新闻稿或普通财报公告冒充电话会材料。
- 2026-07-24 再次对 Aeromexico、中文在线、微博、网易、百度运行 discovery-only，仍未取得可入库材料；当前环境同时缺少可选 `EARNINGSCALL_API_KEY`、`REPORTIFY_API_TOKEN` 和 `ASR_API_KEY`。覆盖报告已将 5 家统一标为 `official-discovery-empty`，但只有已找到媒体直链的 6 家 `official-media-only` 适合进入 ASR。

### 中文在线、微博、网易、百度定向复核

| 公司 | 官方证据 | 可抓取结果 | 状态判断 |
| --- | --- | --- | --- |
| 中文在线 | 巨潮官方接口在 2026-03-01 至 2026-07-17 分别检索“业绩说明会”“投资者关系活动记录”“调研”；仅命中 2026-05-07 的[会前公告](https://static.cninfo.com.cn/finalpage/2026-05-07/1225282622.PDF)。 | 未发现会后活动记录、会议纪要、文字实录或回放附件。 | `未发布会后材料`；不入电话会库。 |
| 微博 | [2026 Q1 官方 6-K 附件](https://www.sec.gov/Archives/edgar/data/1595761/000110465926067141/tm2615571d1_ex99-1.htm)给出[会议注册页](https://register-conf.media-server.com/register/BIb549b1f6935046d98b52a0fe61be918e)，并声明 live/archived webcast 位于微博 IR。注册平台公开事件元数据显示会议已于 2026-05-28 完成。 | 注册页可访问，但事件元数据没有 replay/media URL；微博 IR 当前返回 403。 | `官方确认有归档回放，但官网不可达/缺媒体直链`；不能进入 ASR。 |
| 网易 | [2026 Q1 官方 6-K 附件](https://www.sec.gov/Archives/edgar/data/1110646/000110465926064764/tm2615053d1_ex99-1.htm)明确电话会有同步 webcast，并说明 webcast 与 replay 在网易 IR 保留 12 个月。 | 网易 IR 首页及公开 `FinancialReport` feed 当前连接失败；SEC 附件没有媒体直链。 | `官方确认有归档回放，但官网不可达/缺媒体直链`；不能进入 ASR。 |
| 百度 | [2026 Q1 官方 6-K 附件](https://www.sec.gov/Archives/edgar/data/1329099/000119312526228123/d156481dex991.htm)明确 live/archived webcast 位于百度 IR，并给出会议注册链接。 | 百度 IR 首页及公开 `FinancialReport` feed 当前连接失败；会议注册链接当前返回 404。 | `官方确认有归档回放，但官网不可达/缺媒体直链`；不能进入 ASR。 |

这里的 6-K 附件只用来证明电话会和归档 webcast 的存在。附件正文仍是财报新闻稿，不作为 transcript 或 prepared remarks 入库；只有后续拿到可访问的官方媒体 URL，才把对应公司转成 `official-media-only` 并进入 ASR 队列。

### 访问障碍诊断与后续动作

这些故障并非由“美股身份”直接导致，也不能简单归类为必须翻墙。微博、网易和百度的 IR 站点由境外投资者关系服务与 Akamai CDN 承载，当前采集服务器的公网出口到对应 CDN 节点不稳定或被边缘策略拒绝：

- 微博：DNS、TCP 和 TLS 均正常，Akamai 明确返回 HTTP 403，属于出口 IP、地域或自动化流量策略层面的拒绝。
- 网易：TCP/TLS 能完成；HTTP/2 返回 `INTERNAL_ERROR`，HTTP/1.1 请求则长时间无响应，更像 CDN 边缘节点或 WAF 对当前出口处理异常。
- 百度：部分 Akamai 节点 TCP 超时；切换节点后 TLS 可以完成，但 HTTP 层仍无响应，属于跨境路由/CDN 边缘可达性问题。
- 中文在线：巨潮接口正常，不存在网络壁垒；当前缺失是公司没有公开会后材料。

已验证更换浏览器 User-Agent、强制 IPv4、HTTP/1.1、TLS 1.2 和不同 CDN 节点均未解决问题。因此不继续通过伪装请求头或高频代理对抗 WAF。建议后续：

1. 用本地家庭网络、手机热点或已有的合规境外网络出口打开三家 IR 网站，确认是否仅服务器出口受限。
2. 浏览器可以访问时，保存季度 webcast 页面 URL；如需提取媒体，可在开发者工具的 Media/XHR 中查找 `.mp3`、`.m3u8`、`.mp4`、`media-server`、`webcast` 或 `playback`，同时保留页面或 HAR，避免只保存会过期的签名 URL。
3. 生产采集可部署香港、新加坡或美国的低频只读 Worker，记录出口地区、HTTP 状态、最终 URL、HTML/文件哈希和抓取时间，再同步回主服务。
4. 无法获得媒体直链时，联系公司 IR 索取归档回放或文字稿，或接入具备内容授权的第三方 transcript Provider。
5. 缺失状态应细分为：中文在线 `not_published`；微博 `official_replay_confirmed/access_denied`；网易 `official_replay_confirmed/upstream_timeout`；百度 `official_replay_confirmed/network_unreachable`。

## 2026-07-28 历史披露结论

本轮对五家“没有解析成功/没有可用资源”的公司做了逐项补查。SEC 6-K 只作为公司确实召开电话会、提供 webcast/replay 的证据，不把新闻稿正文当成 transcript；中文在线使用巨潮官方公告，开源项目只作为发现线索，不绕过内容授权。

| 公司 | 历史电话会披露 | 已核验的官方证据 | 当前可落地状态 |
| --- | --- | --- | --- |
| Aeromexico | 美国重新上市后的 2025 Q3、2025 FY、2026 Q1、2026 Q2 均在 SEC 6-K/业绩附件中给出 webcast；对应回放为 [`ewusf8an`](https://edge.media-server.com/mmc/p/ewusf8an)、[`38azfj59`](https://edge.media-server.com/mmc/p/38azfj59)、[`ta78xgyw`](https://edge.media-server.com/mmc/p/ta78xgyw)、[`jid2bv5a`](https://edge.media-server.com/mmc/p/jid2bv5a/)。 | [2025 Q3 Exhibit](https://www.sec.gov/Archives/edgar/data/1561861/000119312525276200/d39921dex992.htm)、[2025 FY Exhibit](https://www.sec.gov/Archives/edgar/data/1561861/000119312526052732/d89476dex991.htm)、[2026 Q1 Exhibit](https://www.sec.gov/Archives/edgar/data/1561861/000119312526171463/d332308dex991.htm)、[2026 Q2 Exhibit](https://www.sec.gov/Archives/edgar/data/1561861/000119312526302103/d112634dex991.htm)。 | `official-media-only`；已有官方媒体 URL，待 ASR/人工校验，不再标记为无资源。 |
| 中文在线 | 2014-2020 年度公告标题为“网上说明会”，2021-2025 年为“业绩说明会”；未发现季度电话会制度。全历史 CNINFO 检索未命中“投资者关系活动记录”“机构调研”“电话会议”会后材料。 | [2026 年度业绩说明会会前公告](https://static.cninfo.com.cn/finalpage/2026-05-07/1225282622.PDF)。 | `not-published`；只有会前通知，不能入电话会库；需公司授权纪要/回放或人工材料。 |
| 微博 | 自 2014 IPO 至 2026 Q1 均按季度披露管理层 conference call；历史样本同时给出 live webcast 和电话 replay，近年改为预注册后发送拨入信息。 | [2014 Q1](https://www.sec.gov/Archives/edgar/data/1595761/000119312514210710/d733345d6k.htm)、[2018 Q1](https://www.sec.gov/Archives/edgar/data/1595761/000110465918031881/a18-13196_1ex99d1.htm)、[2022 Q1](https://www.sec.gov/Archives/edgar/data/1595761/000110465922062210/tm2215814d1_ex99-1.htm)、[2026 Q1](https://www.sec.gov/Archives/edgar/data/1595761/000110465926067141/tm2615571d1_ex99-1.htm)。 | `official-replay-confirmed-access-denied`；2026 Q1 注册页为 [`BIb549...`](https://register-conf.media-server.com/register/BIb549b1f6935046d98b52a0fe61be918e)，事件已完成但 IR/CDN 返回 403，未暴露稳定媒体 URL。 |
| 网易 | 至少从 2006 Q2 起每季披露 conference/teleconference、同步 live webcast、电话 replay；2006 Q2 写明 webcast 保留 90 天，2006 Q3 起写明 IR 归档 12 个月，之后延续到 2026 Q1。 | [2006 Q2](https://www.sec.gov/Archives/edgar/data/1110646/000119312506114276/d6k.htm)、[2006 Q4](https://www.sec.gov/Archives/edgar/data/1110646/000119312506227432/d6k.htm)、[2009 FY](https://www.sec.gov/Archives/edgar/data/1110646/000119312509038037/d6k.htm)、[2026 Q1](https://www.sec.gov/Archives/edgar/data/1110646/000110465926064764/tm2615053d1_ex99-1.htm)。 | `official-replay-confirmed-upstream-timeout`；当前 SEC 只给出 IR 入口，网易 IR/feed 在采集出口超时，无法提取媒体。 |
| 百度 | 至少从 2006 Q2 起每季披露 earnings conference call、电话 replay 和 IR live/archived webcast；2006-2007 样本可见 replay 一周左右，2026 Q1 仍保留 archived webcast。 | [2006 Q2](https://www.sec.gov/Archives/edgar/data/1329099/000119312506106844/d6k.htm)、[2006 Q4](https://www.sec.gov/Archives/edgar/data/1329099/000119312506219843/d6k.htm)、[2007 Q1](https://www.sec.gov/Archives/edgar/data/1329099/000119312507094780/d6k.htm)、[2026 Q1](https://www.sec.gov/Archives/edgar/data/1329099/000119312526228123/d156481dex991.htm)。 | `official-replay-confirmed-network-unreachable`；2026 Q1 注册页为 [`10054331-iu876y`](https://s1.c-conf.com/diamondpass/10054331-iu876y.html)，百度 IR/CDN 在当前出口不可达。 |

### 历史样本的关键细节

- 网易 2006 Q2 的官方公告明确写出电话拨入、live webcast、电话 replay 截止日和 90 天 archived webcast；同年 Q3 已变为 IR 页面保留 12 个月，说明“当前回放过期”不等于“历史上没有电话会”。
- 百度 2006 Q2/Q4 和 2007 Q1 的 SEC 公告均明确写出 replay 截止日以及 `live and archived webcast`；这是一条自上市早期延续至今的季度披露惯例。
- 微博 2014 Q1、2018 Q1 和 2026 Q1 的公告均含 conference-call 段落；2022 Q1 改为预注册，但仍同时承诺 live webcast 和 telephone replay。
- Aeromexico 的历史证据集中在 2025 年美国重新上市后的 SEC 6-K，当前 Q2 直链已写入 `company-config.ts`，可以直接进入媒体/ASR 队列。

### 开源/API 路线复核

| 项目 | 结果 | 处理 |
| --- | --- | --- |
| [`tomstocks-ai/earnings_fetcher`](https://github.com/tomstocks-ai/earnings_fetcher) | SEC-only 取数，仓库未见许可证；不能恢复未在 SEC 备案的逐字稿。 | 不接入生产。 |
| [`johnisanerd/Apify-Earnings-Call-Transcript-API`](https://github.com/johnisanerd/Apify-Earnings-Call-Transcript-API) | 依赖 Apify token，仓库未见许可证；五家公司覆盖范围无法从公开样例确认。 | 仅作线索。 |
| [`krichards-gr/earnings-call-collector`](https://github.com/krichards-gr/earnings-call-collector) | 未授权的 DefeatBeta/Hugging Face 包装器，部署依赖较重。 | 不放入在线请求链。 |
| [`Rogersurf/earnings-call-transcripts`](https://huggingface.co/datasets/Rogersurf/earnings-call-transcripts) | 约 440 MB Parquet，标注 research/educational-only；数据服务本轮超时，未能可靠核验五家 ticker 覆盖。 | 只能离线研究，不能直接对外再分发。 |

GitHub API 本轮达到匿名 rate limit；因此没有把“搜索不到”当作“项目不存在”，也没有用未验证的第三方数据替代 SEC/CNINFO 官方证据。当前实现优先保留官方来源、记录证据链接和访问障碍，等有合规网络出口或授权媒体后再做 ASR。
