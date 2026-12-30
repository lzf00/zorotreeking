# Agent 与 AI 自动化整体审查报告

- 日期：2026-12-30
- 范围：AI 日报/事件管线、聊天后端、自动刷新与部署、成本、安全、可观测性、长期维护
- 方法：只读源码与测试、只读 GitHub Actions 健康快照；未修改业务代码，未调用真实聊天接口或读取密钥

## 1. 总体判断

项目已经具备较强的静态发布、测试和回滚基础，不需要再引入一套 Agent 平台。当前最值得投入的不是更多模型、更多页面或更多 workflow，而是：

1. 堵住聊天 XSS 与公共调用失控风险；
2. 保证摘要、翻译、事件和自动化结果的证据与真实性；
3. 让失败同步能够补偿、降级运行不会被误记为成功；
4. 以渐进方式拆分后端和整理数据契约，而不是重写系统。

建议优先顺序为：**安全与真实性 → 自动化补偿与可观测性 → 数据质量与成本 → 渐进模块化**。

## 2. 已有优势，应该保留

- AI 分类、评分、事件归组均在构建期完成，页面只读 JSON，不在浏览器调用模型。
- canonical URL、canonical ID、来源内分位、静态分页和本地收藏边界清晰。
- 事件页明确使用收录日期，hostname 数不冒充独立求证；当前没有为凑数量放松归组阈值。
- 发布链有版本化 release、原子切换、生产验收和回滚；后端同步有备份、编译、重启和 12 接口探针。
- BLS/行情已经有“内容版本时间”和“成功核验时间”的区分，不能把心跳当成内容更新。
- `check-automation-health.mjs` 已开始检查工作流是否逾期、连续失败、从未运行和读不到记录，避免只看站点是否可访问。
- Agent 接入页明确公共只读边界，没有把 `/api/chat` 宣称为稳定公共 Agent API。

## 3. P0：应先处理的生产与真实性问题

### 3.1 聊天来源卡片存在可持久化 DOM XSS

**证据**

- `src/entrypoints/ai-chat.ts:49-65` 只用协议正则过滤来源 URL，没有处理引号、属性或标题。
- `src/lib/chat-view.ts:163-166` 将 URL、标题直接拼入 `<a>`；`:196-230` 使用 `innerHTML` 创建和更新气泡。
- DOMPurify 只处理回答正文，不处理来源卡片；历史可从 localStorage 重放。

**影响**

恶意来源标题或 URL 可注入属性/标签，并在历史恢复时再次执行，属于真实安全问题，不是样式问题。

**最小行动**

- 来源、错误信息和 URL 全部改为 DOM 节点构建；文本只走 `textContent`，链接只在验证后设置 `a.href`。
- 保留回答正文的 DOMPurify，但不再拼接来源 HTML。
- 增加恶意标题、引号/属性注入、javascript URL、localStorage 刷新重放的真实 Chrome 测试。

### 3.2 公共模型调用缺少应用层限流、预算、超时和上下文上限

**证据**

- `ops/ai-agent/deepseek_chat_app.py:482-505`：CORS 全开，ChatRequest 没有 message/system_prompt/附件数量与字符长度约束。
- `:1318-1357`：完整会话持续追加并整份发送，没有 token 上限。
- `:851-867`、`:933-942`、`:1018-1024`：provider 流式请求没有明确的连接、空闲和整体超时。
- `:1114-1118`：上传先完整读取，再检查 20MB。
- `:1066-1077`：未知模型可静默回退；`:1361-1372`：费用仍按请求模型名记录。

**影响**

公共接口可能被套取费用、耗尽内存/线程或形成长上下文 DoS；模型降级还会使计费和监控失真。前端“每分钟 20 次”不是安全控制。

**最小行动**

- 增加 IP + session 限流、provider 并发与每日 token/费用预算；返回真实 `Retry-After`。
- 限制请求体、附件、单段 system_prompt、历史条数/总 token；附件采用大小与类型白名单。
- 为连接、流空闲和整体请求分别设置超时，429/部分 5xx 有界退避，正文输出后不盲重试。
- 记录并向前端透传 `requested_model`、`resolved_model`、`fallback_reason`；未知/禁用模型直接拒绝。
- CORS 收敛到站点 origin，公共错误改稳定错误码 + request ID。

### 3.3 摘要证据不足，生成内容还会反向影响评分与精选

**证据**

- `scripts/digest-sources/ai-anthropic.ts:69-76` 在缺 OG description 时用 title 充当 abstract。
- `scripts/digest-fetch.ts:281-295` 继续交给摘要模型；`summarizeSafe()` 没有证据充分性或元评论检查。
- `scripts/backfill-digest-summaries.ts:48-52` 已有 `looksLikeMetaCommentary()`，主流程没有复用。
- `scripts/build-ai-index.ts:186-196` 将摘要用于分类、评分和实体识别，周报继续从 `band === "must"` 选择。
- 已发布样本 `src/content/ai/digest-2026-12-08.zh.mdx:101-105` 出现“公开摘要仅提及……暂未披露……”。

**影响**

标题-only 输入可能被扩写为看似事实的内容，并进一步影响主题、分数、精选和事件代表，而不是只影响展示文案。

**最小行动**

- abstract 缺失或等于标题时不调用摘要模型，只保留标题与链接。
- 主流程复用元评论检查；输出中的数字/单位需能回溯到来源字符串，否则退回有标记的原文摘录。
- 保存 `summaryKind: llm | source-excerpt | none` 和原始 excerpt；只有通过校验的证据参与评分。
- 共用空输出与异常时的原文回退函数，不丢掉已有 fallback。无需增加第二个 LLM“事实审查员”。

### 3.4 `refresh-us-macro` 同步失败后不能补偿，且上游失败可能被记为绿色成功

**证据**

- `.github/workflows/refresh-us-macro.yml:42-48`：数据无变化时直接退出。
- `:69-75`：同步步骤依赖 `env.committed`；若上次 push 成功而 SCP/SSH 失败，main 已含新快照，下次不会再提交，也不会补偿同步。
- `:34-47`：两个抓取步骤都 `continue-on-error`；两者都失败且无文件变化时，run 仍可表现为成功。
- `check-automation-health.mjs:96-117` 只看 run conclusion，无法表达 degraded。

**影响**

生产 fallback 可长期停留在旧版本，同时健康面板仍显示成功。JSON 合法也不能证明后端 loader 接受它。

**最小行动**

- 改成期望状态调和：比较 main 快照 SHA 与生产 fallback SHA，只有不同才同步；与本次是否产生 commit 解耦。
- 同步后服务器读回 SHA，并调用真实 `_load_us_macro_fallback` / `_load_us_quote_fallback` 验证。
- 失败时恢复备份并重新验收；支持“push 成功、SCP 失败”后的自动补偿。
- 上游失败时 run 标为 failed/degraded，但保留旧好快照、不提交半成品；不要让静态发布与刷新任务共用同一个“成功”定义。
- 做受控 `workflow_dispatch`：正常、幂等重跑、SCP 失败补偿、BLS 429/503/超时、东方财富全失败/部分失败/缺时间戳矩阵。

### 3.5 `weekly-roundup` 与事件生命周期存在真实自动化断点

**健康证据**

- 2026-12-30 健康快照：`weekly-roundup.yml` 最近成功停在 2026-12-13，已逾期 16 天。
- 最近失败：[52071264736](https://github.com/lzf00/zorotreeking/actions/runs/52071264736) 涉及字体覆盖与 AI 索引；[50588253199](https://github.com/lzf00/zorotreeking/actions/runs/50588253199) 涉及索引过期和构建未完成。
- 不能简单重跑或只增加报警；要区分数据/字体/索引/运行器问题。

**事件生命周期证据**

- `scripts/build-ai-index.ts:204-205` 每次生成 `src/data/ai-events.json`，但 `daily-digest.yml:155-156`、`251-255` 和 `weekly-roundup.yml:59-60` 未纳入提交清单。
- `scripts/lib/ai-events.ts:221-222` 会正常淘汰超过 30 天的事件。
- `src/pages/ai/events.astro:7` 在零事件时直接抛 `AI resource unavailable`。
- `tests/ai-events.test.ts:318-324` 固定要求生产事件 ID 与日期，正常老化后也会红。

**最小行动**

- 三处提交清单及对应 workflow 测试加入 `ai-events.json`，保持构建产物与仓库一致。
- 零事件改为诚实的无索引空状态，隐藏导航与 sitemap 入口，不抛构建错误，不制造占位事件。
- 生产数据只守 schema/不变量，固定 ID 和日期移到 fixture，另加显式零事件构建用例。
- 周报先修当前真实失败类型，并评估 actions/checkout/setup-node 的运行时升级，不把 Node 20 警告当作根因掩盖过去。

## 4. P1：提高数据质量、成本可控性与可维护性

### 4.1 翻译镜像需要 `sourceHash` 和失败语义，而不是“en 文件存在即完成”

**证据**

- `scripts/translate-digest.ts:121-153` 非 `--all` 只处理 en 不存在；`--all` 全量重译。
- `:156-161` 无 API key 直接成功返回，发生在 `expectSatisfied()` 前。
- `daily-digest.yml:184-196` 翻译步骤 `continue-on-error: true`。
- 只读扫描发现 13 期中英链接结构差异，英文侧有 49 个中文已无可解析对应链接的条目。

**行动**

- `sourceHash = hash(zh 内容 + prompt/glossary 版本 + 翻译模型)`；缺失或变化才翻译，重复运行零调用。
- 老文件用 `--limit` 分批回填，不全量重译；写盘采用临时文件 + rename。
- 无 key 且设置 `--expect` 必须非零退出；目标失败不能被整体 continue-on-error 吞掉。
- 增加中文删除条目后英文失效、无 key + expect、重复运行零调用测试。

### 4.2 补齐发布时间、最新观测和事件评测，而不是继续调阈值

**证据**

- 采集器已有 `Paper.publishedAt`，但 `digest-fetch.ts:361-379` 写 MDX 时丢失；`RawEventItem` 实际没有填写 `publishedAt`。
- `build-ai-index.ts:226-237` 优先保留高分旧观测，可能吞掉近期出现事实。
- 只读统计中，317 个重复 canonical 有 156 个保留记录日期早于最新观测。
- 当前事件阈值集中在 `ai-events.ts:128-144`，没有版本化人工同事件/不同事件评测集。

**行动**

- 保存可选 `publishedAt`、来源时区与 `discoveredAt`，未知保持未知，禁止用期号倒填。
- `latestObservation` 与 `bestScore` 分开：展示用最新观测，评分另存最佳值；周报先选本周原始观测，再 canonical 去重。
- 建立 30–50 个版本化难例，统计 pairwise precision/recall；再决定是否调整 token、窗口或镜像规则。
- hostname 继续只叫“出版方主机数”，不生成独立求证、可信度、全网热度或趋势预测。

### 4.3 检索与附件需要 prompt-injection 隔离、真实引用和隐私边界

**证据**

- `deepseek_chat_app.py:1212-1238` 非空 system_prompt 可替换默认角色与规则。
- `:1296-1319` 网页、Yingji、附件原文与指令拼接，增强后的 enriched_message 又进入长期会话。
- `site-knowledge.json.ts:32-42` 只有各板块最近 15 篇元数据，不是正文 RAG。
- `:312-324` 保存含用户原问题的改写查询；`:1741-1765` 自助删除未覆盖 search/LLM 记录；`:1353-1373` 原始异常可经 SSE 返回。

**行动**

- 安全策略只能由服务端固定；外部内容标为不可信数据并逐项限长。
- 会话保存原始问题与引用元数据，不保存整段检索输出；返回稳定 `source_id` 并校验引用。
- 默认不存原查询，存意图、长度、轮换盐哈希；定义保留期与删除覆盖。
- 正文问答可复用构建期公开内容索引做 top-k 片段检索，不需要新增向量数据库或在线 Agent 检索层。

### 4.4 自动化健康需要从 run conclusion 升级为步骤、产物和降级状态

**证据**

- `check-automation-health.mjs:168-182` 只取最近 10 条的 created_at/conclusion/status，没有 run_id/run_attempt、关键步骤 outcome、产物版本或 fallback SHA。
- `:41-48` 将工作日 cron 当成每周一次，给部署 15 天宽限。
- `freshness-issue.mjs:83-93` 固定标题下反复 PATCH，缺少内容 fingerprint 和投递回执。
- `site-audit.yml:257-282` 只要 audit 非 skipped 就写戳，基础设施失败/空报告也可能被视为本周已跑。

**行动**

- 复用现有 `freshness-watch`，记录事件维度的最近成功、关键步骤真实 outcome、连续 degraded、时长、产物版本和 fallback SHA。
- 按“来源 + 参考期/日期 + 错误类别”生成 fingerprint，内容不变不更新；未投递 payload 留 artifact 下轮重试。
- 审计分离 attemptedAt 与 completedAt，只有达到覆盖范围才推进完成戳。
- API 陈旧用独立 Issue/严格巡检，不把刷新失败和网站发布失败混成一个状态。

### 4.5 后端先做可部署的渐进拆分，不要直接重写 6300 行单体

**证据**

- `ops/ai-agent/deepseek_chat_app.py` 约 6300 行，混合 LLM、检索、会话、行情、反馈、后台和两套巨型 HTML。
- `scripts/sync-server-api.mjs:35-44` 当前主要面向单文件同步；直接拆成多文件会破坏现有部署与回滚。

**行动顺序**

1. 先把同步升级为版本化目录包、manifest SHA 和整包回滚，保留 `deepseek_chat_app:app` 薄入口与 systemd。
2. 第一批抽 `chat/providers`、`retrieval.py`、`knowledge.py`、`attachments.py`，这些与行情/后台耦合较低。
3. 第二批抽 `session_store.py`、`chat/service.py`、`chat/routes.py`，固定 SSE、usage、错误、历史、引用、429/超时契约。
4. 再按 market/community/admin/usage 拆分；HTML 移为 templates。
5. 行情缓存统一 SnapshotMeta/CacheEntry 形状，last-good 原子写，但各端点保留自己的 TTL/重试策略，不造全局框架。

### 4.6 自动提交与文档也需要收敛

- 日报、周报和美股刷新共用一个写入器协议：base SHA → 跨 workflow 写锁 → fetch/rebase → 冲突明确失败 → 新基线重算验证 → 有界 push。
- 审计报告、运行戳记、外链缓存优先改 artifact/外部状态，停止继续制造 main 上的自动提交噪声。
- `operations.md` 只留当前工作流、门禁、runbook 和待决策；历史轮次移入 `architecture.md`。
- `known-debt` 活跃表只留 open/blocked/wontfix，closed 单独归档，避免已解决事项反复出现。

## 5. P2：测试、幂等与 Agent 接入优化

### 5.1 将关键源码正则测试升级为真实行为测试

- `digest-collect`：fake sources/chat 执行入口，验证失败不写稿。
- `translate --expect`：MDX fixture + stub chat，验证退出码和实际文件。
- `sync-server-api`：fake SSH/SCP runner，验证上传、重启、探针和回滚顺序。
- 后端 fallback：过渡到 TestClient + mock requests，再随模块化迁为真实 import/路由契约测试。
- 将 `scripts/wind/test_fetcher.py`、`test_quality.py` 的现有离线测试通过 node:test 包装接入默认 gate，不新增测试技术栈。

### 5.2 修正日报执行计划的幂等和确定性

- `digest-fetch.ts:166-177` 的 `writeIfNew` 无条件跳过旧文件，但 `:513-536` 的 force 只在 main 绕过前置早退，导致重新抓源和调用 LLM 后仍不覆盖。
- 抽出 `planDigestRuns()`，只执行缺失项，将 force 传到 writer；source/chat/clock/writer 依赖注入。
- 一次运行只产生一个 `as_of` 并传透 MDX/JSON；翻译按内容日期或路径决胜，不按 mtime。
- AI index/archive 主过程纯函数化，增加“同输入生成两次 + 输入乱序一次，三者字节一致”。
- 模型正文不要求跨模型一致，但 prompt/model/version 和重放边界必须可追踪。

### 5.3 公共 Agent 接入继续保持只读，补数据契约即可

当前不需要公共 MCP、工具调用、写 API 或 Agent 编排平台。可以后续为静态 AI 资源增加：

- `schema_version`、内容日期、语言、许可与来源 URL；
- 事件、模型、Offer 的稳定只读 JSON 表示；
- 明确的缓存与降级语义。

不要把 `/api/chat` 开放为公共 Agent API，不要新增公共 shell、文件、SQL、任意 URL 工具、自动发布或自动交易。

## 6. 建议的 90 天顺序

### 第 1–15 天：安全与自动化真实性

1. 修复聊天来源 XSS 和公共模型限流/预算/超时。
2. 增加摘要证据门槛与元评论/数字回溯校验。
3. 将 `refresh-us-macro` 改成 SHA 期望状态调和，补失败补偿和 degraded。
4. 修 `weekly-roundup` 当前失败类型，提交 `ai-events.json`，处理零事件与生产 fixture。

### 第 16–30 天：数据契约与可观测性

1. 翻译 sourceHash、无 key/expect 失败、中文删除条目失效。
2. 保存 publishedAt/discoveredAt，分离 latestObservation/bestScore。
3. 建立事件评测集，输出 precision/recall。
4. 健康记录升级为步骤 outcome、产物 SHA、degraded、告警回执与重试。
5. 统一跨 workflow 写入器协议。

### 第 31–60 天：后端可拆且可安全上线

1. 目录包同步与整包回滚。
2. 抽 providers/retrieval/knowledge/attachments/session/service/routes。
3. 固定安全策略、引用 source_id、隐私保留与公共错误码。
4. 统一行情 SnapshotMeta 与原子 last-good。
5. 将关键源码断言升级为真实行为测试。

### 第 61–90 天：成本与文档固化

1. 日报 planner/writer、单次 as_of、稳定翻译排序和生成字节一致性。
2. Wind codes/provider/report/snapshot 去重，统一代码与时间边界。
3. operations 当前事实与历史归档、known-debt 活跃与 closed 分离。
4. 只为静态 AI 资源补只读 schema，不增加新的 Agent 平台。

## 7. 明确不建议新增

- LLM 两两归组、多 Agent 事件审编、自动事件综述或 LLM 裁判链。
- 独立来源数、可信度、全网热度、趋势预测或统一模型总榜。
- 公共 MCP/工具调用、任意 URL/shell/SQL/文件工具、自主发布或交易。
- 新 DAG/工作流引擎、通用 Retry/Fallback/Cache 框架、多 Agent 总线。
- 新向量数据库、在线 Agent 检索层、后台 React 重写或整个后端重写。
- 为日报、周报、美股刷新继续叠加 cron/补跑 workflow 或自动提交。

## 8. 立即可量化的验收标准

- 恶意来源标题/URL 无法执行脚本，刷新重放同样安全。
- 公共聊天在限流、预算、超时和上下文上限内失败可解释，unknown model 不计费成默认模型。
- title-only 不再生成事实型摘要，评分不消费无法回溯的摘要。
- `refresh-us-macro` 在 SCP 失败后的重跑能够补偿；两个上游同时失败不会显示完整成功。
- 零事件不导致部署失败，事件产物能被自动化提交；生产测试不依赖固定 ID/日期。
- 中文删除条目会使英文镜像失效；重复翻译/日报执行不再重复调用模型。
- 每次刷新都能从 run 记录追到步骤结果、产物 SHA、fallback SHA 和最终 API 结果。
- 后端每次拆分都通过同一个版本化同步与整包回滚上线，不出现“代码已拆但无法部署”。
