# AI Verified Resources Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 发布有官方来源和核验日期的免费额度目录、公开规则数据，以及六个模型的资料与标准文本 API 价格。

**Architecture:** 三份人工核验 JSON 由统一 schema 校验；`aiResourceAvailability` 同时驱动侧栏、移动 summary、sitemap、hreflang 和页面构建断言。模型页第一批只含资料价格，公开评测留到下一计划。

**Tech Stack:** Astro、TypeScript、静态 JSON、Node test runner、既有 AI 侧栏。

---

### Task 1: 数据契约与统一 availability

**Files:**
- Create: `src/lib/ai-resource-schema.ts`
- Create: `src/lib/ai-section-items.ts`
- Modify: `src/components/AiSectionNav.astro`
- Modify: `src/components/AiSectionShell.astro`
- Modify: `src/lib/sitemap.ts`
- Modify: `src/i18n/ui.ts`
- Test: `tests/ai-resource-availability.test.ts`

- [ ] **Step 1: 先写可用性失败测试**

```ts
import assert from "node:assert/strict";
import test from "node:test";
import { availabilityFor, AI_RESOURCE_META } from "../src/lib/ai-section-items";

test("availability 同时决定路径、语言与当前项", () => {
  const empty = availabilityFor({ models: [], offers: [], events: [] });
  assert.deepEqual(empty, { models: false, free: false, events: false });
  const valid = availabilityFor({ models: [{}, {}, {}, {}], offers: [{}], events: [{}] });
  assert.deepEqual(valid, { models: true, free: true, events: true });
  assert.equal(AI_RESOURCE_META.models.zh, "/ai/models");
  assert.equal(AI_RESOURCE_META.models.en, "/en/ai/models");
});
```

Run `node --import tsx --test tests/ai-resource-availability.test.ts`; expected RED: 模块不存在。

- [ ] **Step 2: 实现统一注册表**

`ai-resource-schema.ts` 只定义规格中的 `Offer`、`LimitRule`、`ModelFact`、`BenchmarkSet`。`ai-section-items.ts` 实现并导出：

```ts
export type ResourceKey = "models" | "free" | "events";
export type ResourceCounts = Record<ResourceKey, unknown[]>;
export function availabilityFor(counts: ResourceCounts) {
  return {
    models: counts.models.length >= 4,
    free: counts.offers.length >= 1,
    events: counts.events.length >= 1,
  };
}
```

`ai-section-items.ts` 导出 `AI_RESOURCE_META`：

```ts
export const AI_RESOURCE_META = {
  models: { zh: "/ai/models", en: "/en/ai/models", labelZh: "模型", labelEn: "Models" },
  free: { zh: "/ai/free", en: "/en/ai/free", labelZh: "免费额度", labelEn: "Free access" },
  events: { zh: "/ai/events", en: "/en/ai/events", labelZh: "多来源事件", labelEn: "Event tracking" },
} as const;
```

同文件导出 `resourceForPath(pathname)`，识别去掉 `/en` 和尾斜杠后的 `/ai/models|free|events`。

- [ ] **Step 3: 用同一可用性连接发布边界**

在 `ai-section-items.ts` 从 JSON 读取当前 models/offers，暂时令 `events: []`，导出 `aiResourceAvailability`。后续事件计划只改这一处输入，并在同文件实现：

```ts
export function assertAiResource(key: ResourceKey): void {
  if (!aiResourceAvailability[key]) throw new Error(`AI resource unavailable: ${key}`);
}
```

- `AiSectionNav` 和 `AiSectionShell` 改用同一份 section item 注册表，不再各自复制 currentItems；仅 availability 为 true 的资源出现。
- `getStaticSitemapPaths()` 在原有数组后用 `Set` 追加 availability 为 true 的中英路径并去重。
- `hasAlternateLanguagePath()` 在静态集合和通用 `/ai/<slug>` 之前执行：

```ts
const resource = resourceForPath(normalized);
if (resource) return aiResourceAvailability[resource];
```

- 页面 frontmatter 使用 `assertAiResource("models")` / `assertAiResource("free")`，不可用时抛错使构建失败，不输出空白 200。

- [ ] **Step 4: 验证旧路由无回归**

```bash
node --import tsx --test tests/ai-resource-availability.test.ts tests/ai-section-framework.test.ts tests/site-utils.test.ts
```

Expected: 既有 AI 路由与分页语言边界保持通过；新资源在数据文件未创建前不进入导航或 sitemap。

### Task 2: 官方 offers 与公开规则数据

**Files:**
- Create: `src/data/ai-offers.json`
- Create: `src/data/ai-limit-rules.json`
- Test: `tests/ai-official-resources-data.test.ts`

- [ ] **Step 1: 写数据契约失败测试**

```ts
const offers = JSON.parse(await read("src/data/ai-offers.json"));
const rules = JSON.parse(await read("src/data/ai-limit-rules.json"));
assert.equal(offers.version, 1);
assert.equal(rules.version, 1);
assert.equal(offers.items.length, 3);
for (const offer of offers.items) {
  assert.match(offer.officialUrl, /^https:\/\//);
  assert.match(offer.verifiedAt, /^2026-12-28$/);
  assert.ok(offer.conditions.zh.length > 0 && offer.conditions.en.length > 0);
  assert.ok(!/github\.com\/features\/models/i.test(offer.officialUrl));
}
assert.equal(rules.items.filter((rule) => rule.type === "daily").length, 3);
assert.equal(rules.items.filter((rule) => rule.type === "account").length, 1);
```

Run 后确认 RED: JSON 文件不存在。

- [ ] **Step 2: 写入三份官方 Offer**

使用 `{ "version": 1, "items": [...] }`，每项均为 `verifiedAt: "2026-12-28"`、无固定 `expiresAt`：

1. `cloudflare-workers-ai`：官方 URL `https://developers.cloudflare.com/workers-ai/platform/pricing/`；摘要为每日 10,000 Neurons 免费额度；条件包含部分模型要求 Workers Paid 或预付 AI Gateway credits。
2. `openrouter-free-models`：官方 URL `https://openrouter.ai/docs/api_reference/limits`；仅 `:free` 变体，20 RPM；少于 10 credits 每日 50 次、至少 10 credits 每日 1000 次，以账号当前规则为准。
3. `gemini-free-tier`：官方 URL `https://aistudio.google.com/docs/pricing`；仅部分模型免费输入/输出，限额随模型变化；免费层内容可能用于改进产品。

每项 `conditions.zh` 与 `conditions.en` 必须表达同一限制，不写“永久免费”。

- [ ] **Step 3: 写入独立 LimitRule**

三条 `daily` 分别引用上述 `offerId`：

```json
{"id":"cloudflare-daily","type":"daily","offerId":"cloudflare-workers-ai","provider":"Cloudflare","timeZone":"UTC","hour":0,"minute":0,"officialUrl":"https://developers.cloudflare.com/workers-ai/platform/pricing/","verifiedAt":"2026-12-28"}
{"id":"openrouter-daily","type":"daily","offerId":"openrouter-free-models","provider":"OpenRouter","timeZone":"UTC","hour":0,"minute":0,"officialUrl":"https://openrouter.ai/docs/api_reference/limits","verifiedAt":"2026-12-28"}
{"id":"gemini-rpd-daily","type":"daily","offerId":"gemini-free-tier","provider":"Google Gemini API","timeZone":"America/Los_Angeles","hour":0,"minute":0,"officialUrl":"https://ai.google.dev/gemini-api/docs/rate-limits","verifiedAt":"2026-12-28"}
```

OpenAI 只写 `account`：

```json
{"id":"openai-codex-account","type":"account","provider":"OpenAI Codex","guidance":{"zh":"个人剩余额度与重置时间请在官方“设置 → 用量”中查看；本站无法读取，不生成倒计时。","en":"Check Settings → Usage for your remaining allowance and reset time. This site cannot read account quotas and shows no countdown."},"officialUrl":"https://help.openai.com/en/articles/20001625-understanding-chatgpt-and-codex-shared-usage-limits","verifiedAt":"2026-12-28"}
```

### Task 3: 六个模型与价格变体

**Files:**
- Create: `src/data/ai-models.json`
- Test: `tests/ai-official-resources-data.test.ts`

- [ ] **Step 1: 写模型校验失败测试**

```ts
const models = JSON.parse(await read("src/data/ai-models.json"));
assert.equal(models.version, 1);
assert.equal(models.items.length, 6);
for (const model of models.items) {
  assert.equal(model.contextTokens, 1_000_000);
  assert.match(model.officialUrl, /^https:\/\//);
  assert.match(model.verifiedAt, /^2026-12-28$/);
  assert.ok(model.priceVariants.length >= 1);
  for (const price of model.priceVariants) {
    assert.equal(price.currency, "USD");
    assert.equal(price.unit, "1M tokens");
    assert.ok(price.input >= 0 && price.output >= 0);
    assert.ok(price.conditions.zh && price.conditions.en);
  }
}
```

- [ ] **Step 2: 写入六个模型及实际价格**

顶层为 `{ "version": 1, "items": [...] }`，`id` 使用 `provider:model-version`：

1. `anthropic:claude-opus-5-6`，officialUrl `https://www.anthropic.com/claude/opus`，standard 4/20。
2. `anthropic:claude-sonnet-5-6`，officialUrl `https://www.anthropic.com/claude/sonnet`，standard 2/10。
3. `google:gemini-4-neon`，officialUrl `https://aistudio.google.com/docs/pricing`，standard 3/15，notes 标明无免费层。
4. `google:gemini-helium`，officialUrl 同上，standard 1.5/7.5；notes 标明免费层输入/输出免费、免费层内容可能用于改进产品。
5. `deepseek:v4-1-flash-1214`，officialUrl `https://api-docs.deepseek.com/quick_start/pricing/`：
   - peak：input 0.3、output 1.2、cacheHitInput 0.006；
   - off-peak：input 0.15、output 0.6、cacheHitInput 0.003。
6. `deepseek:v4-pro-0813`，officialUrl 同上：
   - peak：input 1.32、output 3.96、cacheHitInput 0.044；
   - off-peak：input 0.66、output 1.98、cacheHitInput 0.022。

DeepSeek 两个变体的 conditions 必须写明：UTC 周一至周五 01:00–04:00、06:00–10:00 为高峰，排除中国法定节假日；其余为空闲，周末和法定节假日全天空闲。

所有记录 `contextTokens: 1000000`、`currency: "USD"`、`unit: "1M tokens"`、`verifiedAt: "2026-12-28"`；`conditions` 说明仅标准文本 API，未覆盖音频、搜索工具或其他未列计费项。

### Task 4: 中英页面与数据复核状态

**Files:**
- Create: `src/components/AiFreeResources.astro`
- Create: `src/components/AiModelCatalog.astro`
- Create: `src/pages/ai/free.astro`
- Create: `src/pages/en/ai/free.astro`
- Create: `src/pages/ai/models.astro`
- Create: `src/pages/en/ai/models.astro`
- Test: `tests/ai-resource-pages.test.ts`

- [ ] **Step 1: 先写页面契约失败测试**

```ts
for (const path of ["src/pages/ai/free.astro", "src/pages/en/ai/free.astro", "src/pages/ai/models.astro", "src/pages/en/ai/models.astro"]) {
  const source = await read(path);
  assert.match(source, /assertAiResource/);
  assert.match(source, /BaseLayout/);
}
const models = await read("src/components/AiModelCatalog.astro");
assert.match(models, /verifiedAt/);
assert.match(models, /需要复核|needs review/);
assert.doesNotMatch(stripComments(models), /综合分|overall score/i);
```

- [ ] **Step 2: 实现静态卡片与价格表**

`AiFreeResources` 遍历 offers，展示 provider、双语 summary、conditions、officialUrl、verifiedAt、expiresAt/未公布固定结束日。固定重置 section 本任务不显示倒计时，保留到下一计划。

`AiModelCatalog` 遍历模型，展示 provider/name/version/context、官方链接和每个 priceVariant 的 input/output/cacheHitInput、conditions、verifiedAt。计算：

```ts
const needsReview = (verifiedAt: string, buildDate: string) =>
  Math.floor((Date.parse(`${buildDate}T00:00:00Z`) - Date.parse(`${verifiedAt}T00:00:00Z`)) / 86_400_000) > 30;
```

构建日取 `new Date().toISOString().slice(0, 10)`；超过 30 天显示“需要复核 / Needs review”，不得显示“实时价格”。表格容器加 `tabindex="0"` 和可访问名称。

- [ ] **Step 3: 验证数据、路由和 Astro**

```bash
node --import tsx --test tests/ai-official-resources-data.test.ts tests/ai-resource-availability.test.ts tests/ai-resource-pages.test.ts tests/ai-section-framework.test.ts tests/site-utils.test.ts
npm run check
```

Expected: 全部通过；中英文 `/ai/free`、`/ai/models` 才进入侧栏和 sitemap；`events` 仍无入口。

- [ ] **Step 4: 提交**

```bash
git add src/lib/ai-resource-schema.ts src/lib/ai-section-items.ts src/components/AiSectionNav.astro src/components/AiSectionShell.astro src/lib/sitemap.ts src/i18n/ui.ts src/data/ai-offers.json src/data/ai-limit-rules.json src/data/ai-models.json src/components/AiFreeResources.astro src/components/AiModelCatalog.astro src/pages/ai/free.astro src/pages/en/ai/free.astro src/pages/ai/models.astro src/pages/en/ai/models.astro tests/ai-resource-availability.test.ts tests/ai-official-resources-data.test.ts tests/ai-resource-pages.test.ts
git commit -m "feat(ai): 增加官方免费资源与模型价格"
```
