# AI 学习板块：官方资料、收藏迁移与多来源事件设计

- 日期：2026-12-28
- 状态：待用户确认
- 前置：AIHOT 化第一阶段已上线；本文不推翻其静态架构、侧栏、canonical ID 与数据管线。

## 1. 目标与顺序

按用户确认的推荐顺序执行：

1. 清理 npm 废弃配置、英文复盘名称、板块翻译和 BLS 快照告警；
2. 收藏 JSON 导出/导入；
3. 官方免费额度目录、模型资料与价格表；
4. 多来源事件追踪、分维度模型比较；
5. 只对有公开官方规则的平台提供额度重置说明与倒计时；
6. 全量门禁、部署与生产验收。

本阶段不实现账号体系、真正的跨设备同步、全网热度榜、统一模型总榜或个人 Codex 实时重置监控。

## 2. 方案选择

### A. 静态官方数据 + 本地文件 + 保守归组（采用）

继续使用 Astro 静态页、构建期 JSON 和 vanilla TypeScript。官方资料人工核验后入库，事件由现有归档在构建期生成，收藏迁移只读写本地文件。

优点：与现有发布链一致、无需账号或数据库、每项事实都能追溯到来源。代价是官方资料需要定期复核，事件数量可能很少。

### B. 单一资源长页

把模型、免费额度、重置规则和事件全部放进一个页面。路由更少，但内容更新互相耦合，检索和测试边界不清晰，不采用。

### C. 实时榜单与账号后端

需要更多实时数据、隐私与安全工作；现有数据不足以支撑“全网热度”或统一模型总榜，本阶段明确排除。

## 3. 第一批：现有告警与数据卫生

### 3.1 npm `always-auth`

当前项目没有 `.npmrc`，告警来自用户级 `~/.npmrc` 中 Aliyun registry 作用域的 `always-auth=true`。

- 只删除该精确作用域键：`//packages.aliyun.com/628f1d4ca61bf880d4ca674a/npm/npm-registry/:always-auth`。
- 不读取、打印或修改 `_auth`、`_authToken`、证书和 registry 配置，不设置全局替代值。
- 这是用户级共享配置；操作后运行当前 npm 命令验证警告消失，并保留私有包安装失败时恢复配置的路径。
- 仓库不为这项用户配置制造虚假提交；验证结果记录在交付摘要。

### 3.2 英文复盘名称

以 2026-12-28 当前工作树为准，检查器识别 37 处残留，分布于 5 个英文 MDX，而不是旧报告中的 32 处。

- 使用现有 `npm run fix:recap-names`，与生成器和部署前回填保持同一套规则。
- 预先 dry-run 并审查全部差异；现有规则还可能把未收词典的带代码股票单元格保留为代码，并把英文要闻段改为中文版链接，不能只凭 37 处估算 diff。
- 抽查公司名、行业名、代码列和要闻链接，禁止整篇机器翻译或删除无法识别的正文。
- 跑 `finance-names`、`content-quality-gate`、`i18n-leaks` 聚焦测试。
- 服务器 `/opt/wind-recap` 独立副本是否同步不属于本次仓库修改；交付时明确说明复发风险，不能宣称永久消除。

### 3.3 板块英文名称

当前快照有 19 个缺译板块，以实际键名为准，包括 `Ⅱ` / `Ⅲ` 后缀。

- 只修改 `src/lib/market-i18n.ts` 的 `SECTOR_NAMES_EN`。
- 能复用 `scripts/wind/finance_names.py` 已有译法的键保持一致，其余采用人工审校的清晰英文，不宣称是上游官方英文分类。
- 新值使用纯 ASCII；不改渲染器、检查器或上游 JSON。
- `check-sector-names.mjs --strict` 必须从当前缺译失败变为通过；相关板块和 Dashboard 测试保持通过。
- 该结果只保证当前快照覆盖，后续新板块仍需补词典。

### 3.4 BLS 官方快照

现有生成器调用官方 `https://api.bls.gov/publicAPI/v1/timeseries/data/`，包含 CPI、核心 CPI、失业率和非农。当前数据参考期为 2026-11，但 `macro.fetched_at` 停留在 2026-12-11；月度数据同值时脚本不推进成功抓取时间，导致告警。2026-12-28 只读 dry-run 已成功访问官方接口并确认参考期仍为 2026-11，说明“同值但核验成功”是需要解决的真实情况。

采用两部分修复：

1. 修改 `scripts/fetch-us-macro.mjs`：同值且官方抓取成功时，以 24 小时节流推进 `macro.fetched_at`；短时间重复运行不写文件。
2. 通过现有官方生成器刷新快照并校验结构；失败时保留旧快照并报告，不手改时间或数值。

必须区分：

- `reference period`：CPI、就业等数据所属月份；
- `macro.fetched_at`：官方接口最近一次成功核验时间；
- 顶层 `ts`：整份行情快照时间，不能代替 BLS 时间。

测试覆盖同值成功抓取推进心跳、24 小时内重复运行不写、失败不推进，以及现有宏观计算和快照校验。

## 4. 第一批：收藏 JSON 导出/导入

沿用当前 `zoro:ai-bookmarks:v1`、canonical ID、200 条上限和共享挂载，不增加第二个存储键或后端。

### 4.1 导出

- 中英收藏页增加“导出 JSON / Export JSON”按钮，默认隐藏，共享脚本成功后显示。
- 无收藏时按钮禁用；有收藏时导出 `{ "version": 1, "items": [...] }`，内容先经 `normalizeBookmarks` 清洗并按 `savedAt` 排序。
- 使用 Blob、临时下载链接和 `URL.revokeObjectURL`；文件名 `zoro-ai-bookmarks-YYYY-MM-DD.json`。
- 不上传、不调用远端 API。

### 4.2 导入

- 使用 `accept=".json,application/json"` 的文件输入，限制文件最大 512 KiB。
- 提供显式“导入 JSON / Import JSON”按钮；只采用“合并”策略，不静默覆盖现有收藏。
- 合并时按 canonical `id` 去重，保留较新的 `savedAt`，最终最多 200 条。
- 损坏 JSON、错误版本、超大文件、非法 URL/时间和没有有效条目分别给出可见提示；合法条目被导入时同时报告导入数与忽略数。
- 同一次导入完成后清空文件输入，允许再次选择同一文件；焦点留在导入按钮，结果通过 live region 宣告。
- 禁止 `innerHTML` 渲染文件内容。

### 4.3 验证

真实 Chrome 覆盖：下载内容可解析、合并保留最新副本、重复导入不重复、200 条上限、损坏/错误版本/超大文件、非法 payload、无收藏导出禁用、键盘焦点、中英文及刷新后持久化。

## 5. 第一批：官方免费额度与模型资料

### 5.1 路由

创建以下中英页面，只有对应数据通过校验后才注册侧栏、sitemap 和语言互链：

- `/ai/free/`：官方免费额度与试用；
- `/ai/models/`：模型资料、价格与分维度公开评测。

导航沿用现有 AI 侧栏，不另做全站导航或视觉系统。

### 5.2 `src/data/ai-offers.json`

人工维护、逐项核验，结构：

```ts
type Offer = {
  id: string;
  provider: string;
  title: { zh: string; en: string };
  summary: { zh: string; en: string };
  conditions: { zh: string[]; en: string[] };
  officialUrl: string;
  verifiedAt: string;       // YYYY-MM-DD
  expiresAt?: string;       // 官方未公布结束日时省略
  resetRule?: ResetRule;
};

type ResetRule =
  | { type: "daily"; timeZone: "UTC" | "America/Los_Angeles"; hour: 0; minute: 0 }
  | { type: "account"; officialUrl: string };
```

页面必须显示适用条件、官方链接、核验日期和“未公布固定结束日/具体结束日”。`expiresAt` 已过期的条目不进入当前目录；`verifiedAt` 超过 30 天时显示“需要复核”，不能继续写成“当前有效”。

首批候选仅来自官方来源：

- Cloudflare Workers AI：官方价格页写明每日 10,000 Neurons 免费额度，00:00 UTC 重置；部分模型要求付费方式，需要作为条件展示。
- OpenRouter：官方 limits 文档说明 `:free` 模型的每分钟/每日限制及按累计充值区分的每日上限，UTC 日界重置；页面不把较高上限写成所有账号都有。
- Gemini API：官方 rate-limit 正文说明免费层限制随模型而变，RPD 按太平洋时间午夜重置。2026-12-28 已在 AI Studio 官方文档核实：免费层提供部分模型的免费输入/输出 token，且免费层内容可能用于改进产品；这些条件必须与额度一起展示，不能只写“免费”。

GitHub Models 已于 2026-07-30 退役，不列入目录。

### 5.3 `src/data/ai-models.json`

每条模型记录包含：

```ts
type ModelFact = {
  id: string;
  provider: string;
  name: string;
  version: string;
  officialUrl: string;
  contextTokens?: number;
  priceVariants: Array<{
    id: "standard" | "peak" | "off-peak";
    currency: "USD";
    unit: "1M tokens";
    input: number;
    output: number;
    cacheHitInput?: number;
  }>;
  notes: { zh: string; en: string };
  verifiedAt: string;
};
```

- 价格只写官方明确给出的值和单位；上下文未核实就省略，不能从二手文章补齐。
- DeepSeek 的高峰/空闲价格分开展示，不用一个数值掩盖计费条件。
- 首版至少 4 条已核验模型记录才发布页面；少于 4 条时不创建空壳路由。
- 2026-12-28 已核验、可组成首版的 6 条记录如下；实现时仍逐项保存官方 URL 与 `verifiedAt`，不把下表当成免复核的永久价格：

| 模型 | 上下文 | 官方标准价格（每 1M tokens，USD） | 条件 |
|---|---:|---:|---|
| Claude Opus 5.6 | 1M | 输入 4 / 输出 20 | Anthropic 官方 Opus 页面 |
| Claude Sonnet 5.6 | 1M | 输入 2 / 输出 10 | Anthropic 官方 Sonnet 页面 |
| Gemini 4 Neon | 1M | 输入 3 / 输出 15 | AI Studio 官方价格页；无免费层 |
| Gemini Helium | 1M | 输入 1.5 / 输出 7.5 | AI Studio 官方价格页；免费层输入/输出免费，内容可能用于改进产品 |
| DeepSeek V4.1 Flash 1214 | 1M | 高峰输入 0.3 / 输出 1.2 | 空闲价格减半，缓存命中另列 |
| DeepSeek V4 Pro 0813 | 1M | 高峰输入 1.32 / 输出 3.96 | 空闲价格减半，缓存命中另列 |

### 5.4 `src/data/ai-benchmarks.json`

公开评测与价格资料分开维护：每条包含 `metric`、`publisher`、`sourceUrl`、`publishedAt`、`verifiedAt`、`methodologyNote` 和 `{ model, score, unit, effort? }[]`。

- 只比较同一来源、同一 metric、同一单位的数据。
- 可使用 Anthropic 官方 Opus 5.6 / Sonnet 5.6 页面中的同表评测，但必须标注“厂商公开评测，非独立榜单”，并保留 effort 和方法说明。
- 不计算综合分、不跨指标排名、不把厂商自报包装成第三方实测。

## 6. 第二批：多来源事件追踪

### 6.1 定位

新页面 `/ai/events/` 及英文镜像，名称为“多来源事件追踪 / Multi-source event tracking”，不是热点榜。

现有归档探索表明：简单的“同实体、同一天”会产生大量误分组；加入共享实体、72 小时窗口和标题相似度后，当前只有约 3 对候选、约 2 个事件。页面允许事件少，但不允许用无关内容凑数。

### 6.2 构建期生成

新增纯函数归组器和生成脚本，输出 `src/data/ai-events.json`；页面只读结果，不在浏览器聚类。

候选条件：

1. 至少共享一个实体；
2. 日期差不超过 72 小时；
3. canonical `id` 不同、发布方不同；
4. 英文标题至少有 2 个非通用实义 token 重叠，Jaccard 相似度不低于 0.22；
5. 使用原始英文标题，避免中文标题因翻译差异无法比较。

归组必须避免传递链把不相关事件连成一团：新条目除与任一成员匹配外，还要与组内代表标题匹配；单组最多 12 条。仅有一个来源的候选不发布。

每条事件保存：稳定事件 ID、代表标题、主题、实体、首次/最近日期、来源数、来源列表、原始链接和 `mirror` 标记。相似度不低于 0.85 的同步稿件标为 `mirror`，不能当作独立求证；来源数只表示不同发布方，不声称编辑独立性。

### 6.3 排序与降级

- 以归档最新日期为确定性基准，仅保留最近 30 天。
- 排序由最近更新、来源数和时间衰减构成，同步稿降低权重；页面明确“不是全网热度”。
- 最多展示 30 个事件，每个最多 6 个来源链接，避免页面超重。
- 没有通过规则的事件时不创建路由或侧栏入口。
- 生成结果由主会话人工抽查当前全部事件；误分组则不发布，而不是降低阈值凑量。

测试覆盖：同实体不同新闻拒绝、同义标题接受、UTM 变体去重、同源排除、同步稿标记、传递链限制、确定性输出、空结果不发布。

## 7. 第二批：公开额度与重置规则

新页面 `/ai/limits/` 及英文镜像复用 `ai-offers.json` 中的官方规则，不读取用户账号。

可实现的固定规则：

- Cloudflare：每日 00:00 UTC；
- OpenRouter：UTC 日界；
- Gemini RPD：America/Los_Angeles 午夜；
- OpenAI Codex：官方帮助页只公开套餐窗口规则，个人剩余额度与重置时间在“设置 → 用量”中查看。

固定规则由 vanilla TypeScript 在运行时计算下一次重置，使用 `Intl.DateTimeFormat` 处理时区和 DST；SSR 只输出绝对规则与空状态节点，避免 hydration mismatch。测试使用注入时间覆盖 UTC 午夜、太平洋冬夏时和无效规则。

`account` 类型只提供官方设置入口与“本站无法读取个人额度”的说明，不生成倒计时。页面不能宣称存在 OpenAI 公开重置 API。

## 8. 发布、性能与可访问性

- 新静态路由只有在文件和有效数据同时存在时加入 `src/lib/sitemap.ts`、i18n 白名单和侧栏。
- 英文页面只使用已核验英文文案，不能回退中文拼凑。
- 所有新交互按钮默认隐藏，JS 成功后显示；横向表格/代码容器可键盘聚焦。
- 保持 44px 目标、键盘焦点、reduced motion、390px 无横向溢出、200% 缩放、no-JS 阅读与原文链接。
- 不提高 220KB HTML 预算；事件与模型表格限制条目数，样式复用共享 class。
- 不引入 AIHOT API 镜像、Logo、数据库、账号系统、React 或新 Worker。

## 9. 验收与交付顺序

每个实现任务先写失败测试，取得与缺失功能一致的 RED，再最小实现并取得 GREEN；子代理实现、主会话复审，关键任务另有只读独立审查。

第一批按以下顺序交付并分别提交：

1. npm 配置验证与名称/板块/BLS 修复；
2. 收藏导出/导入；
3. 官方免费额度与模型资料。

第二批再交付：事件追踪、分维度评测、公开重置规则。若官方来源或事件质量未通过，只交付通过项，并明确说明未发布原因。

最终要求：

- `git diff --check && npm run gate` 通过；
- dist 路由、canonical、hreflang、sitemap、JSON 数据和页面重量通过；
- 真实 Chrome 验证导出/导入、固定重置倒计时、中英页面、移动导航、no-JS、存储异常与控制台；
- pre-push 门禁、Build & Deploy 成功；
- 生产 deploy-meta 与最终提交一致，生产原始页面和浏览器复测通过。

## 10. 官方来源基线

以下链接用于实现时逐项复核，页面仍需保存本次 `verifiedAt`：

- Cloudflare Workers AI Pricing：https://developers.cloudflare.com/workers-ai/platform/pricing/
- OpenRouter API Credit & Rate Limits：https://openrouter.ai/docs/api_reference/limits
- Gemini API Rate Limits：https://ai.google.dev/gemini-api/docs/rate-limits
- Gemini API Pricing（当前官方正文）：https://aistudio.google.com/docs/pricing
- OpenAI Shared Usage Limits：https://help.openai.com/en/articles/20001625-understanding-chatgpt-and-codex-shared-usage-limits
- Anthropic Opus：https://www.anthropic.com/claude/opus
- Anthropic Opus 5.6 / Sonnet 5.6：https://www.anthropic.com/claude-opus-5-6-and-sonnet-5-6
- DeepSeek Models & Pricing：https://api-docs.deepseek.com/quick_start/pricing/
- BLS Public API：https://api.bls.gov/publicAPI/v1/timeseries/data/
- GitHub Models 退役说明：https://docs.github.com/en/github-models
