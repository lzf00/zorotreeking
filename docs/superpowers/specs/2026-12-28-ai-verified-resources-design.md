# AI 学习板块：官方资料、收藏迁移与多来源事件设计

- 日期：2026-12-28
- 修订：v2（吸收独立审查意见）
- 状态：待用户确认
- 前置：AIHOT 化第一阶段已上线；本文保留其静态架构、侧栏、canonical ID 与既有数据管线。

## 1. 建议执行顺序

1. 清理 npm 废弃配置、英文复盘名称、板块翻译和 BLS 快照告警；
2. 收藏 JSON 导出/导入；
3. 官方免费额度目录、模型资料与价格表；
4. 多来源事件追踪、分维度模型比较；
5. 只对有公开官方规则的平台提供重置说明与倒计时；
6. 全量门禁、部署与生产验收。

本阶段不实现账号体系、真正的跨设备同步、全网热度榜、统一模型总榜或个人 Codex 实时重置监控。

## 2. 方案选择

### A. 静态官方数据 + 本地文件 + 保守归组（采用）

继续使用 Astro 静态页、构建期 JSON 和 vanilla TypeScript。官方资料人工核验后入库，事件从去重前原始条目在构建期生成，收藏迁移只读写本地文件。

优点是无需账号或数据库、每项事实可追溯到来源；代价是官方资料需要定期复核，事件数量可能很少。

### B. 所有资料合并为一个长页

模型、免费额度、重置规则和事件全部放进一个页面。路由更少，但内容更新互相耦合，检索和测试边界不清晰，不采用。固定重置规则与账号说明只作为 `/ai/free/` 的独立 section，不再另造 `/ai/limits/`。

### C. 实时榜单与账号后端

需要更多实时数据、隐私与安全工作；现有数据不足以支撑“全网热度”或统一模型总榜，本阶段排除。

## 3. 第一批：现有告警与数据卫生

### 3.1 npm `always-auth`

当前项目没有 `.npmrc`，告警来自用户级 `~/.npmrc` 中 Aliyun registry 作用域的 `always-auth=true`。

- 只删除精确作用域键：`//packages.aliyun.com/628f1d4ca61bf880d4ca674a/npm/npm-registry/:always-auth`。
- 不读取、打印或修改 `_auth`、`_authToken`、证书和 registry 配置，不设置全局替代值。
- 这是用户级共享配置；操作后验证警告消失，并保留私有包安装失败时恢复配置的路径。
- 仓库不为用户配置制造虚假提交；验证结果写入交付摘要。

### 3.2 英文复盘名称

以 2026-12-28 工作树为准，检查器识别 37 处残留，分布于 5 个英文 MDX，而不是旧报告中的 32 处。

- 使用现有 `npm run fix:recap-names`，与生成器和部署前回填保持同一规则。
- 预先 dry-run 并审查全部差异；现有规则还会把部分未收词典的带代码股票单元格保留为代码，并把英文要闻段改为中文版链接，不能只凭 37 处估算 diff。
- 当前 dry-run 实测为 62 个单元格、5 个 MDX 和 5 个要闻段。
- 抽查公司名、行业名、代码列和要闻链接，禁止整篇机器翻译或删除无法识别的正文。
- 跑 `finance-names`、`content-quality-gate`、`i18n-leaks` 聚焦测试。
- 服务器 `/opt/wind-recap` 独立副本是否同步不属于本次仓库修改；交付时明确复发风险，不能宣称永久消除。

### 3.3 板块英文名称

当前快照有 19 个缺译板块，以实际键名为准，包括 `Ⅱ` / `Ⅲ` 后缀。

- 只修改 `src/lib/market-i18n.ts` 的 `SECTOR_NAMES_EN`。
- 能复用 `scripts/wind/finance_names.py` 已有译法的键保持一致，其余采用人工审校的清晰英文，不宣称是上游官方英文分类。
- 新值使用纯 ASCII；不改渲染器、检查器或上游 JSON。
- `check-sector-names.mjs --strict` 必须从当前缺译失败变为通过；相关板块和 Dashboard 测试保持通过。
- 该结果只保证当前快照覆盖，后续新板块仍需补词典。

### 3.4 BLS：内容版本与成功核验分离

现有生成器调用官方 `https://api.bls.gov/publicAPI/v1/timeseries/data/`，包含 CPI、核心 CPI、失业率和非农。当前参考期为 2026-11，`macro.fetched_at` 为 2026-12-11。2026-12-28 dry-run 已成功访问官方接口并确认参考期未变。

不能简单推进现有 `fetched_at`：`src/lib/us-market.ts` 用它比较静态快照与 API 宏观块的新旧，心跳可能让旧参考期覆盖真正的新数据。

采用三个时间概念：

- `reference period`：CPI、就业等数据所属月份；
- `macro.fetched_at`：**完整宏观内容最近一次变化的抓取时间**，继续用于新旧合并；
- `macro.verified_at`：官方接口最近一次成功核验时间，仅用于抓取链新鲜度，不参与新旧合并。

实现规则：

1. `sameMacro` 比较完整宏观内容，包括 `reference`、`actual`、`consensus`、`expected`、`previous`、`preliminary` 和 `trends`；只排除 `fetched_at`、`verified_at` 和派生的 `stale` 等运行字段。
2. 完整内容变化时，同时更新 `fetched_at` 与 `verified_at`；趋势、前值或初值标记修订也算内容变化。
3. 内容不变但官方抓取成功时，距上次 `verified_at` 满 72 小时才推进 `verified_at`；72 小时内重复运行不写文件。
4. 官方抓取失败时不推进任何时间，不修改参考期或数值。
5. 本地与生产 freshness 检查读取 `verified_at`，旧快照缺失时回退 `fetched_at`；页面同时展示参考期，不能把 `verified_at` 写成数据发布日期。
6. 72 小时低于 7 天告警阈值，同时减少每日心跳-only 提交。

测试必须覆盖：

- 参考期较新且 `fetched_at` 较晚的宏观块正常赢得合并，较大的 `verified_at` 不影响结果；
- 仅趋势、前值或初值标记修订时，内容版本时间更新；
- 同值成功核验推进 `verified_at`，但绝不改变合并优先级；
- 72 小时内重复运行不写、失败不推进、旧快照回退兼容；
- 现有宏观计算和快照结构校验。

最后通过现有官方生成器刷新快照；失败则保留旧快照并报告，不手改时间或数值。

## 4. 第一批：收藏 JSON 导出/导入

沿用当前 `zoro:ai-bookmarks:v1`、200 条上限和共享挂载，不增加第二个存储键或后端。

### 4.1 导出

- 中英收藏页增加“导出 JSON / Export JSON”按钮，默认隐藏，共享脚本成功后显示。
- 无收藏时按钮禁用；有收藏时导出 `{ "version": 1, "items": [...] }`，内容先经 `normalizeBookmarks` 清洗并按 `savedAt` 排序。
- 使用 Blob、临时下载链接和 `URL.revokeObjectURL`；文件名 `zoro-ai-bookmarks-YYYY-MM-DD.json`。
- 不上传、不调用远端 API。

### 4.2 独立导入解析器

不能只用 `normalizeBookmarks` 的 `[]` 结果推断错误原因。新增独立解析结果：

```ts
type BookmarkImportResult = {
  status: "ok" | "malformed" | "wrong-version" | "too-large" | "empty" | "read-error";
  validItems: Bookmark[];
  invalidCount: number;
  reasons: string[];
};
```

- 文件输入 `accept=".json,application/json"`，最大 512 KiB；文件读取失败也必须可见提示。
- 先校验 envelope、`version: 1` 和 `items` 数组，再逐条校验。
- **始终由 `url` 重新计算 canonical `id`，不信任文件中的 `id`**；URL 仅允许 HTTP(S)。
- `date` 必须是真实存在的 `YYYY-MM-DD` 日历日期；`savedAt` 必须能解析为有限时间并统一为 ISO 字符串。
- 非法 URL、日期、时间或缺字段计入 `invalidCount/reasons`，不能与错误版本、空文件或读取失败混为一类。
- 禁止 `innerHTML` 渲染文件内容。

### 4.3 合并与 200 条上限

只采用“合并”，不静默替换整份收藏，也**不因导入淘汰任何已有 ID**：

1. 同 canonical `id` 的副本保留较新的 `savedAt`，记为 `updated`；完全一致记为 `unchanged`。
2. 新 ID 按 `savedAt` 降序加入剩余容量，记为 `added`。
3. 容量不足时，仅把未加入的**新 ID**计为 `capDropped`，已有收藏全部保留；合法但未保存的条目不能算作导入成功或损坏数据。
4. 结果分别报告 `added / updated / unchanged / invalid / capDropped`，有 `capDropped` 时明确显示“有合法条目未保存”。

只有导入副本严格更新才替换并计为 `updated`；较旧副本、完全一致的副本，以及 `savedAt` 相同但其他字段不同的副本均保留现有记录并计为 `unchanged`。文件内同 canonical ID 先合并再计算这些计数；导入解析器不得提前截断到 200 条，否则无法准确计算 `capDropped`。

导入后清空文件输入，允许再次选择同一文件；成功和失败路径都恢复焦点到导入按钮，并通过 live region 宣告结果。

### 4.4 验证

真实 Chrome 覆盖：下载内容可解析、canonical ID 重算、合并保留最新副本、重复导入不重复、满 200 条时更新旧副本但不淘汰已有 ID、较新/较旧新 ID、损坏/错误版本/超大/读取失败、非法日期和 URL、capDropped 提示、存储失败、无收藏导出禁用、键盘焦点、中英文及刷新持久化。

## 5. 第一批：官方免费额度与模型资料

### 5.1 路由

创建以下中英页面：

- `/ai/free/`：官方免费额度与试用；第二批再增加公开重置规则 section；
- `/ai/models/`：第一批只发布模型资料与价格，第二批再增加公开评测 section。

导航沿用现有 AI 侧栏，不另做全站导航或视觉系统。

### 5.2 `src/data/ai-offers.json`

只承载免费额度与试用，不混入付费套餐窗口：

```ts
type Offer = {
  id: string;
  provider: string;
  title: { zh: string; en: string };
  summary: { zh: string; en: string };
  conditions: { zh: string[]; en: string[] };
  officialUrl: string;
  verifiedAt: string;       // 真实 YYYY-MM-DD，不得晚于构建日
  expiresAt?: string;       // 官方未公布结束日时省略
  expiresAtTimeZone?: string; // IANA 时区；省略时按 UTC
};
```

- `expiresAt` 包含当天，在提供者时区的次日 00:00 才过期；未给提供者时区时使用 UTC。
- 过期条目不进入当前目录；`verifiedAt` 超过 30 天显示“需要复核”，不能继续写成“当前有效”。
- 首批只使用官方来源：Cloudflare Workers AI、OpenRouter、Gemini API。
- Cloudflare 每日 10,000 Neurons、00:00 UTC 重置；部分模型要求付费方式，必须作为条件展示。
- OpenRouter `:free` 模型按官方 limits 文档展示每分钟/每日限制及累计充值分档，不能把高档上限写成所有账号共有。
- Gemini 免费层限制随模型而变，RPD 按太平洋时间午夜重置；免费层内容可能用于改进产品，必须与“免费输入/输出”同时展示。
- GitHub Models 已于 2026-07-30 退役，不收录。

### 5.3 `src/data/ai-limit-rules.json`

免费 Offer 与账号规则分表。固定规则可引用 `offerId`，OpenAI 等付费套餐说明使用独立 `account` 记录：

```ts
type LimitRule =
  | {
      id: string;
      type: "daily";
      offerId?: string;
      provider: string;
      timeZone: "UTC" | "America/Los_Angeles";
      hour: 0;
      minute: 0;
      officialUrl: string;
      verifiedAt: string;
    }
  | {
      id: string;
      type: "account";
      provider: string;
      guidance: { zh: string; en: string };
      officialUrl: string;
      verifiedAt: string;
    };
```

第一批只建立数据契约与校验，不显示倒计时；第二批在 `/ai/free/` 增加公开规则 section。

### 5.4 `src/data/ai-models.json`

每条记录包含：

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
    conditions: { zh: string; en: string };
  }>;
  notes: { zh: string; en: string };
  verifiedAt: string;
};
```

- 首版只比较官方**标准文本 API**价格；每个价格变体必须带适用条件。
- 未核验的上下文阶梯、缓存、批量、音频、搜索工具等不得暗示已包含在表内。
- 价格同样显示 `verifiedAt`；超过 30 天标为“需要复核”，不能继续写成实时价格。
- 首版至少 4 条已核验记录才发布页面；当前可组成 6 条：

| 模型 | 上下文 | 官方标准价格（每 1M tokens，USD） | 核验条件 |
|---|---:|---:|---|
| Claude Opus 5.6 | 1M | 输入 4 / 输出 20 | Anthropic 官方 Opus 页面 |
| Claude Sonnet 5.6 | 1M | 输入 2 / 输出 10 | Anthropic 官方 Sonnet 页面 |
| Gemini 4 Neon | 1M | 输入 3 / 输出 15 | AI Studio 官方价格页；无免费层 |
| Gemini Helium | 1M | 输入 1.5 / 输出 7.5 | AI Studio 官方价格页；免费层输入/输出免费，内容可能用于改进产品 |
| DeepSeek V4.1 Flash 1214 | 1M | 高峰缓存未命中输入 0.3 / 输出 1.2；空闲输入 0.15 / 输出 0.6 | 缓存命中高峰 0.006 / 空闲 0.003 |
| DeepSeek V4 Pro 0813 | 1M | 高峰缓存未命中输入 1.32 / 输出 3.96；空闲输入 0.66 / 输出 1.98 | 缓存命中高峰 0.044 / 空闲 0.022 |

DeepSeek 官方高峰时段为 UTC 周一至周五 01:00–04:00、06:00–10:00，排除中国法定节假日；其余时间为空闲时段，周末和法定节假日全天均为空闲。每个变体的 `conditions` 必须保存这一口径，而不是只写“空闲减半”。

## 6. 第二批：分维度公开评测

新增 `src/data/ai-benchmarks.json`，并在既有 `/ai/models/` 增加独立评测 section；第一批不提前展示空评测表。

```ts
type BenchmarkSet = {
  id: string;
  dataset: string;
  benchmarkVersion: string;
  metric: string;
  unit: "percent" | "elo" | "score";
  setting: string;
  sourceType: "vendor-self-reported" | "third-party";
  publisher: string;
  sourceUrl: string;
  publishedAt: string;
  verifiedAt: string;
  methodologyNote: { zh: string; en: string };
  entries: Array<{
    modelId: string;       // 稳定的 provider:model-version
    factId?: string;       // 仅当 ai-models.json 存在对应记录时关联
    score: number;
    effort?: string;
  }>;
};
```

- 同组必须共享 dataset、版本、metric、unit 和 setting，校验器拒绝混排。
- 可使用 Anthropic 官方 Opus 5.6 / Sonnet 5.6 页面中的同表评测，但 `sourceType` 必须为 `vendor-self-reported`，页面明确“厂商公开评测，非独立榜单”。
- 不计算综合分、不跨指标排名、不把厂商自报包装成第三方实测。

## 7. 第二批：多来源事件追踪

### 7.1 定位

新页面 `/ai/events/` 及英文镜像，名称为“多来源事件追踪 / Multi-source event tracking”，不是热点榜。

简单“同实体、同一天”会误分组；现有归档探索中，加入共享实体、72 小时窗口和标题相似度后只有约 3 对候选、约 2 个事件。页面允许事件少，不允许凑数。

### 7.2 使用去重前原始条目

不能直接用现有 `ArchiveItem` 推断发布时间、独立出版方或原始英文标题。事件生成器必须在 canonical 去重前读取原始条目，并构造：

```ts
type RawEventItem = {
  canonicalId: string;
  publisher: string;          // 从原文 URL hostname 归一化，不使用 other/source slug 代替
  publishedAt?: string;       // 没有可靠原文发布时间时省略
  discoveredAt: string;       // 日报收录日期，页面明确标为“收录日期”
  originalTitle: string;
  translatedTitle?: string;
  comparisonTitle: string;
  comparisonKind: "original" | "translation";
  comparisonLanguage: "en" | "other";
  topic: string;
  entities: string[];
  score: number;
  url: string;
};
```

- `publisher` 使用 URL hostname 小写并去掉开头 `www.`，不能依赖粗粒度 `s`。
- `d` 只能作为 `discoveredAt`，不能冒充发布时间。
- `comparisonKind` 只表示标题来自原文还是译题，`comparisonLanguage` 单独判断能否按英文比较。英文检测必须排除 Han、假名、Hangul、Cyrillic、Arabic、Devanagari 等非拉丁文字，不能仅凭“无 CJK”判为英文。
- 中文原题匹配到的英文 `tEn` 标为 `translation`，不能统称“原始英文标题”。
- 只有 `comparisonLanguage === "en"` 的标题参与 token 相似度计算，且每对候选至少一方是英文 `original`，另一方可为英文原文或英文译题。
- 每对候选至少一方使用 `original` 英文标题，另一方可为原文或译题；页面展示原题及可用译题。
- canonical 去重前的不同 URL、不同出版方 provenance 必须保留，不能先被归档合并掉。

### 7.3 complete-linkage 归组

候选条件：

1. 至少共享一个实体；
2. `discoveredAt` 相差不超过 72 小时；
3. canonical `id` 不同、publisher 不同；
4. 比较标题至少有 2 个非通用实义 token 重叠，Jaccard 不低于 0.22。

采用确定性 complete-linkage：新条目必须与组内**所有现有成员**满足最低条件，而不是只匹配任一成员或代表标题。输入固定按 `discoveredAt`、canonical `id`、publisher 排序，同分使用相同 tie-breaker；单组最多 12 条，仅有一个出版方的组不发布。

代表标题按原始 score、较新收录日期、canonical `id` 字典序确定性选择。事件 ID 由最早条目的 canonical `id` 派生，后续新增较新成员时保持稳定。

每条事件保存：稳定 ID、代表原题/译题、主题、实体、首次/最近收录日期、出版方数、来源链接和 `possibleMirror` 标记。事件 ID 只保证追加较新成员时稳定；30 天窗口淘汰最早成员或历史回填出现更早成员时允许重建 ID。`possibleMirror` 在任一来源对相似度不低于 0.85 时为 true，只能解释为“至少一对标题高度相似，可能同步稿”，不能断言转载或独立求证。

### 7.4 排序与降级

以原始条目最新 `discoveredAt` 为确定性基准，仅保留最近 30 天：

```text
weight = possibleMirror ? 0.5 : 1
ageDays = max(0, latestDiscoveredAt - eventLastSeen)
score = weight × publisherCount × exp(-ageDays / 7)
```

按 score 降序，再按最近收录日期、事件 ID 排序。页面明确“来源数只是不同出版方数，不是独立求证，也不是全网热度”。

最多 30 个事件，每个最多 6 个来源链接。没有有效事件时，availability 为 false 且页面构建失败，不能输出空白 200 页面。当前全部生成结果由主会话人工抽查；误分组则不发布，而不是降低阈值。

测试覆盖：同实体不同新闻拒绝、原文/译题匹配、UTM 变体、同 publisher 排除、possibleMirror 措辞、A–B/B–C 匹配但 A–C 不相关时拒绝成组、增量成员事件 ID 稳定、空数据不发布。

## 8. 第二批：公开额度与重置规则

在 `/ai/free/` 增加独立 section，读取 `ai-limit-rules.json`，不读取用户账号。

固定规则：Cloudflare 00:00 UTC、OpenRouter UTC 日界、Gemini RPD 的 America/Los_Angeles 午夜。

- 固定规则只有在 `verifiedAt` 未超过 30 天且关联 Offer 未过期时才运行倒计时；需要复核时只显示官方规则和“需要复核”。
- vanilla TypeScript 在运行时计算下一次重置，使用 `Intl.DateTimeFormat` 处理时区和 DST；SSR 只输出绝对规则与空状态节点，避免 hydration mismatch。
- 测试注入时间，覆盖 UTC 午夜、太平洋冬夏时、非法规则、未来核验日期和过期规则。
- OpenAI Codex 使用 `account` 记录：官方只公开套餐窗口，个人剩余额度与重置时间在“设置 → 用量”查看。只提供官方入口和“本站无法读取个人额度”，不生成倒计时，不宣称存在公开个人重置 API。

## 9. 统一发布可用性

建立单一 `aiResourceAvailability`，由有效数据驱动：

- `AiSectionNav` 的链接和分组；
- `AiSectionShell` 的移动 summary 当前项；
- 中英 sitemap；
- `hasAlternateLanguagePath` 与 hreflang。

新资源路径必须在通用 `/ai/<slug>` 规则前检查 availability，避免无页面时仍自动生成语言互链。

静态页面在数据为空或非法时通过显式断言使构建失败；availability 同时隐藏所有入口。空数据测试只断言构建失败，以及侧栏无链接、移动标题无该项、sitemap 与 hreflang 均无对应 URL，不把失败构建当作正常 dist 验收；有效数据构建成功后再检查 dist 页面存在。不得只手工维护三套清单。

## 10. 性能、可访问性与品牌边界

- 英文页面只使用已核验英文文案，不能回退中文拼凑。
- 新交互按钮默认隐藏，JS 成功后显示；横向表格/代码容器可键盘聚焦。
- 保持 44px 目标、键盘焦点、reduced motion、390px 无横向溢出、200% 缩放、no-JS 阅读与原文链接。
- 不提高 220KB HTML 预算；事件与模型表格限制条目数，样式复用共享 class。
- 不引入 AIHOT API 镜像、Logo、数据库、账号系统、React 或新 Worker。

## 11. 验收与交付顺序

每个实现任务先写失败测试，取得与缺失功能一致的 RED，再最小实现取得 GREEN；子代理实现、主会话复审，关键任务另有只读独立审查。

第一批按以下顺序交付并分别提交：

1. npm 配置验证与名称/板块/BLS 修复；
2. 收藏导出/导入；
3. 官方免费额度、公开规则数据契约、模型资料与价格。

第二批再交付：事件追踪、分维度评测、公开重置规则 section。若官方来源或事件质量未通过，只交付通过项，并明确说明未发布原因。

最终要求：

- `git diff --check && npm run gate` 通过；
- dist 路由、canonical、hreflang、sitemap、JSON 数据和页面重量通过；
- 真实 Chrome 验证导出/导入、固定重置倒计时、中英页面、移动导航、no-JS、存储异常与控制台；
- pre-push 门禁、Build & Deploy 成功；
- 生产 deploy-meta 与最终提交一致，生产原始页面和浏览器复测通过。

## 12. 官方来源基线

以下链接用于实现时逐项复核，页面仍需保存本次 `verifiedAt`：

- Cloudflare Workers AI Pricing：https://developers.cloudflare.com/workers-ai/platform/pricing/
- OpenRouter API Credit & Rate Limits：https://openrouter.ai/docs/api_reference/limits
- Gemini API Rate Limits：https://ai.google.dev/gemini-api/docs/rate-limits
- Gemini API Pricing（当前官方正文）：https://aistudio.google.com/docs/pricing
- OpenAI Shared Usage Limits：https://help.openai.com/en/articles/20001625-understanding-chatgpt-and-codex-shared-usage-limits
- Anthropic Opus：https://www.anthropic.com/claude/opus
- Anthropic Sonnet：https://www.anthropic.com/claude/sonnet
- Anthropic Opus 5.6 / Sonnet 5.6：https://www.anthropic.com/claude-opus-5-6-and-sonnet-5-6
- DeepSeek Models & Pricing：https://api-docs.deepseek.com/quick_start/pricing/
- BLS Public API：https://api.bls.gov/publicAPI/v1/timeseries/data/
- GitHub Models 退役说明：https://docs.github.com/en/github-models
