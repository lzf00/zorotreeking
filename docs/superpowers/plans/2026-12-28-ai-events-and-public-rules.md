# AI Events, Benchmarks and Public Rules Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 发布保守的多来源事件追踪、同口径公开评测，以及有官方依据的固定重置倒计时和账号型说明。

**Architecture:** 事件在去重前由 `IndexItem[]` 构建，publisher 来自 URL，日期只叫收录日期，complete-linkage 防止误归组。评测与价格分离。固定重置用纯函数和 `Intl` 在运行时计算，账号型规则永不生成倒计时。

**Tech Stack:** TypeScript、Node crypto、Astro、静态 JSON、vanilla DOM、Node test runner、Playwright。

---

### Task 1: 去重前事件生成与页面

**Files:**
- Create: `scripts/lib/ai-events.ts`
- Modify: `scripts/build-ai-index.ts`
- Create: `src/data/ai-events.json`（生成物）
- Create: `src/lib/ai-events.ts`
- Create: `src/components/AiEventList.astro`
- Create: `src/pages/ai/events.astro`
- Create: `src/pages/en/ai/events.astro`
- Modify: `src/lib/ai-section-items.ts`
- Test: `tests/ai-events.test.ts`

- [ ] **Step 1: 先写 complete-linkage 失败测试**

```ts
import assert from "node:assert/strict";
import test from "node:test";
import { buildAiEvents, toRawEventItem } from "../scripts/lib/ai-events";

const item = (id: string, title: string, publisher: string, date = "2026-12-20") => ({
  id: `https://${publisher}/${id}`,
  d: date,
  t: title,
  tEn: title,
  u: `https://${publisher}/${id}?utm_source=test`,
  s: "other",
  topic: "agents",
  score: 70,
  band: "must" as const,
  e: ["openai"],
});

test("同实体但不同新闻不会成组，A-B/B-C 但 A-C 不相关也不会成组", () => {
  const a = toRawEventItem(item("a", "OpenAI launches Voyager for coding", "openai.com"));
  const b = toRawEventItem(item("b", "OpenAI launches Voyager for developers", "qbitai.com"));
  const c = toRawEventItem(item("c", "OpenAI launches a new image model", "anthropic.com"));
  const events = buildAiEvents([a, b, c]);
  assert.equal(events.length, 1);
  assert.equal(events[0].sources.length, 2);
});

test("publisher 来自 URL，日期叫收录日期，追加较新成员不改变事件 ID", () => {
  const a = toRawEventItem(item("a", "OpenAI launches Voyager for coding", "www.openai.com"));
  const b = toRawEventItem(item("b", "OpenAI launches Voyager for developers", "qbitai.com", "2026-12-21"));
  const c = toRawEventItem(item("c", "OpenAI launches Voyager for teams", "deepmind.google", "2026-12-22"));
  assert.equal(buildAiEvents([a]).length, 0);
  const first = buildAiEvents([a, b])[0];
  const second = buildAiEvents([a, b, c])[0];
  assert.equal(a.publisher, "openai.com");
  assert.equal(a.discoveredAt, "2026-12-20");
  assert.equal(first.id, second.id);
  assert.equal(second.publisherCount, 3);
});

test("英文译题可以参与匹配，高度相似只标 possibleMirror", () => {
  const a = toRawEventItem(item("a", "OpenAI launches Voyager for coding", "openai.com"));
  const translated = item("b", "ignored", "qbitai.com", "2026-12-21");
  translated.t = "OpenAI 发布 Voyager 编程工具";
  translated.tEn = "OpenAI launches Voyager for coding";
  const b = toRawEventItem(translated);
  const events = buildAiEvents([a, b]);
  assert.equal(events.length, 1);
  assert.equal(events[0].possibleMirror, true);
  assert.equal(b.comparisonKind, "translation");
});
```

Run `node --import tsx --test tests/ai-events.test.ts`; expected RED: 模块不存在。

- [ ] **Step 2: 实现 RawEventItem 与英文/译题分离**

`toRawEventItem` 输入现有 `IndexItem`，输出规格中的 `RawEventItem`：

```ts
const NON_LATIN = /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af\u0400-\u04ff\u0600-\u06ff\u0900-\u097f]/u;
export function isEnglishTitle(value: string): boolean {
  return /[A-Za-z]/.test(value) && !NON_LATIN.test(value);
}

export function publisherOf(url: string): string {
  return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
}

export function toRawEventItem(item: IndexItem): RawEventItem {
  const originalEnglish = isEnglishTitle(item.t);
  const translatedEnglish = Boolean(item.tEn && isEnglishTitle(item.tEn));
  const comparisonTitle = originalEnglish ? item.t : translatedEnglish ? item.tEn! : "";
  return {
    canonicalId: item.id,
    publisher: publisherOf(item.u),
    discoveredAt: item.d,
    originalTitle: item.t,
    ...(item.tEn ? { translatedTitle: item.tEn } : {}),
    comparisonTitle,
    comparisonKind: originalEnglish ? "original" : "translation",
    comparisonLanguage: comparisonTitle ? "en" : "other",
    topic: item.topic,
    entities: item.e,
    score: item.score,
    url: item.u,
  };
}
```

无 `publishedAt` 时不创建该字段，页面不得把 `d` 写成发布时间。

- [ ] **Step 3: 实现确定性 complete-linkage**

定义 `STOP_WORDS` 为以下精确集合，不得把 `launches`、`voyager`、`coding`、`developers`、`teams` 等业务 token 加入：

```ts
const STOP_WORDS = new Set("the a an and or of to in on for with from by is are was were be been being this that these those it its as at into over after before new latest how what why can could will would should ai openai chatgpt gpt gemini google deepmind claude anthropic deepseek model models llm agent agents".split(" "));
```

`pairSimilarity` 只有在共享实体、72 小时、不同 canonical ID/publisher、双方英文、至少一方 `comparisonKind === "original"` 时，才计算非通用 token；共享 token 少于 2 或 Jaccard 小于 0.22 返回 null。

`buildAiEvents(items)`：

1. `map(toRawEventItem)` 后按 `discoveredAt`、canonicalId、publisher 排序；
2. 新条目只加入与**所有成员**均匹配的首个组，否则新建组；组最多 12 条；
3. 只保留 publisher 数不少于 2 的组；
4. 代表条目按 score 降序、收录日期降序、canonicalId 升序；
5. 事件 ID 为 `evt-${createHash("sha1").update(seed.canonicalId).digest("hex").slice(0, 12)}`，seed 是组内最早且 ID 最小者；
6. 任一来源对相似度 ≥0.85 时 `possibleMirror = true`；
7. `weight = possibleMirror ? 0.5 : 1`，`ageDays = max(0, latestDiscoveredAt - lastSeen)`，`score = weight × publisherCount × exp(-ageDays / 7)`；
8. 只保留最近 30 天，按 score、lastSeen、ID 排序，最多 30 个事件、每个最多 6 个来源。

输出：

```ts
{
  version: 1,
  meta: { latestDiscoveredAt, windowDays: 30, eventCount },
  events,
}
```

- [ ] **Step 4: 在现有构建的去重前生成 JSON**

`build-ai-index.ts` 在 `const all = digests.flatMap(...)` 后、`uniqueByUrl` 前调用 `buildAiEvents(all)`，写入 `src/data/ai-events.json`。不要修改 `ai-index.json`、`ai-archive.json`、分类、评分或 canonical 去重结果。

- [ ] **Step 5: 人工审查当前全部事件**

```bash
npm run build:ai-index
node --input-type=module - <<'NODE'
import { readFileSync } from 'node:fs';
const data = JSON.parse(readFileSync('src/data/ai-events.json', 'utf8'));
console.log(JSON.stringify(data, null, 2));
NODE
node --import tsx --test tests/ai-events.test.ts tests/ai-index.test.ts tests/ai-all-items.test.ts
```

Expected: 原有两份 JSON 无变化；主会话逐条确认事件不是同实体不同新闻。误分组则不发布并报告，不降低阈值。

- [ ] **Step 6: 发布事件页面与 availability**

`src/lib/ai-events.ts` 给生成 JSON 标类型；`ai-section-items.ts` 将 events 输入从 `[]` 改为有效事件数组。

`AiEventList` 展示代表原题/可用译题、主题、首次/最近收录日期、出版方数、最多 6 个原始来源；`possibleMirror` 显示“标题高度相似，可能同步稿 / Highly similar titles; possibly syndicated”。页面固定写明“不是独立求证或全网热度”。

两个 wrapper 使用 `assertAiResource("events")` 和 `BaseLayout`。没有事件时构建失败，availability 隐藏所有入口。

- [ ] **Step 7: 提交**

```bash
git add scripts/lib/ai-events.ts scripts/build-ai-index.ts src/data/ai-events.json src/lib/ai-events.ts src/lib/ai-section-items.ts src/components/AiEventList.astro src/pages/ai/events.astro src/pages/en/ai/events.astro tests/ai-events.test.ts
git commit -m "feat(ai): 增加保守的多来源事件追踪"
```

### Task 2: 同口径公开评测

**Files:**
- Create: `src/data/ai-benchmarks.json`
- Create: `src/components/AiModelBenchmarks.astro`
- Modify: `src/components/AiModelCatalog.astro`
- Test: `tests/ai-benchmarks.test.ts`

- [ ] **Step 1: 先写同组一致性失败测试**

```ts
const data = JSON.parse(await read("src/data/ai-benchmarks.json"));
assert.equal(data.version, 1);
for (const set of data.items) {
  assert.equal(set.sourceType, "vendor-self-reported");
  assert.ok(set.dataset && set.benchmarkVersion && set.metric && set.unit && set.setting);
  for (const entry of set.entries) {
    assert.match(entry.modelId, /^[a-z0-9-]+:[a-z0-9-]+$/);
    assert.equal(typeof entry.score, "number");
    assert.equal(entry.unit, undefined);
  }
}
```

Run 后确认 RED: 文件不存在。

- [ ] **Step 2: 写入 Anthropic 同表的三组公开评测**

三组均使用 `sourceType: "vendor-self-reported"`、`publisher: "Anthropic"`、`sourceUrl: "https://www.anthropic.com/claude-opus-5-6-and-sonnet-5-6"`、`publishedAt: "2026-12-21"`、`verifiedAt: "2026-12-28"`、`setting: "Highest effort where reported"`，并保存方法说明“厂商公开评测，非独立榜单”。

1. `FrontierCode 2.0 Main` / `benchmarkVersion: "2.0 Main"` / `unit: "percent"`：Opus 5.6 = 57.6、Sonnet 5.6 = 52.1、GPT-6.3 Astra = 44.1、Gemini 4 Neon = 46.2（High）、Gemini Helium = 37.0。
2. `Terminal-Bench` / `benchmarkVersion: "4.1"` / `unit: "percent"`：依次为 73.0、67.9、67.3、65.2、60.0。
3. `AA Intelligence Index` / `benchmarkVersion: "v5.1"` / `unit: "score"`：依次为 65、59、61、59、55。

`modelId` 使用 `anthropic:claude-opus-5-6`、`anthropic:claude-sonnet-5-6`、`openai:gpt-6-3-astra`、`google:gemini-4-neon`、`google:gemini-helium`；只有前两者和 Google 两者有对应价格记录时设置 `factId`，OpenAI 不虚构价格关联。

- [ ] **Step 3: 在既有模型页增加独立评测区**

`AiModelBenchmarks` 每组显示 dataset/version/metric/setting、来源类型、发布与核验日期和方法说明，再按 entry.score 展示模型与数值。`unit` 只从组级读取；不得计算综合分或跨组排名。

在 `AiModelCatalog` 的价格区之后插入组件，价格区和评测区使用不同 `<section aria-labelledby>`。

- [ ] **Step 4: 验证并提交**

```bash
node --import tsx --test tests/ai-benchmarks.test.ts tests/ai-official-resources-data.test.ts tests/ai-resource-pages.test.ts
npm run check
git add src/data/ai-benchmarks.json src/components/AiModelBenchmarks.astro src/components/AiModelCatalog.astro tests/ai-benchmarks.test.ts
git commit -m "feat(ai): 增加同口径公开模型评测"
```

### Task 3: 公开固定重置倒计时与账号说明

**Files:**
- Create: `src/entrypoints/ai-limit-rules.ts`
- Modify: `src/components/AiFreeResources.astro`
- Test: `tests/ai-limit-rules.test.ts`

- [ ] **Step 1: 先写时区失败测试**

```ts
import assert from "node:assert/strict";
import test from "node:test";
import { nextDailyReset } from "../src/entrypoints/ai-limit-rules";

const utc = { timeZone: "UTC", hour: 0, minute: 0 } as const;
const pacific = { timeZone: "America/Los_Angeles", hour: 0, minute: 0 } as const;

test("UTC 与太平洋午夜按本地日界计算", () => {
  assert.equal(nextDailyReset(utc, Date.parse("2026-12-28T00:00:00Z")), Date.parse("2026-12-29T00:00:00Z"));
  assert.equal(nextDailyReset(pacific, Date.parse("2026-07-01T06:00:00Z")), Date.parse("2026-07-01T07:00:00Z"));
  assert.equal(nextDailyReset(pacific, Date.parse("2026-01-01T07:00:00Z")), Date.parse("2026-01-01T08:00:00Z"));
});

test("DST 切换不生成不存在的本地时间", () => {
  const spring = nextDailyReset(pacific, Date.parse("2026-03-08T08:30:00Z"));
  assert.equal(spring, Date.parse("2026-03-09T07:00:00Z"));
});
```

Run `node --import tsx --test tests/ai-limit-rules.test.ts`; expected RED: 模块不存在。

- [ ] **Step 2: 用 Intl 实现确定性下一次本地午夜**

```ts
type DailyRule = { timeZone: "UTC" | "America/Los_Angeles"; hour: 0; minute: 0 };

function localParts(ms: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(ms);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour"), minute: get("minute"), second: get("second") };
}

export function nextDailyReset(rule: DailyRule, nowMs: number): number {
  const now = localParts(nowMs, rule.timeZone);
  for (let dayOffset = 0; dayOffset < 4; dayOffset += 1) {
    const day = new Date(Date.UTC(now.year, now.month - 1, now.day + dayOffset));
    const y = day.getUTCFullYear();
    const m = day.getUTCMonth();
    const d = day.getUTCDate();
    const candidates: number[] = [];
    for (let offset = -14; offset <= 14; offset += 1) {
      const candidate = Date.UTC(y, m, d, rule.hour, rule.minute, 0) - offset * 3_600_000;
      const local = localParts(candidate, rule.timeZone);
      if (local.year === y && local.month === m + 1 && local.day === d &&
          local.hour === rule.hour && local.minute === rule.minute && local.second === 0 && candidate > nowMs) {
        candidates.push(candidate);
      }
    }
    if (candidates.length) return Math.min(...candidates);
  }
  throw new Error("Unable to calculate next daily reset");
}
```

- [ ] **Step 3: 在免费页增加公开规则 section**

只为 `daily` 且 `verifiedAt` 未超过 30 天、关联 Offer 未过期的规则输出：

```astro
<time data-reset-rule data-time-zone={rule.timeZone} data-hour={rule.hour} data-minute={rule.minute}></time>
```

需要复核的规则只显示绝对规则与“需要复核”，不带 `data-reset-rule`。`account` 只显示 guidance 和官方链接。

组件底部脚本：

```ts
import { mountAiLimitRules } from "@/entrypoints/ai-limit-rules";
mountAiLimitRules();
```

`mountAiLimitRules(now = () => Date.now())` 读取 dataset，调用 `nextDailyReset`，设置 `dateTime` 为 ISO，并用 `textContent` 显示绝对时间；模块级幂等，不读取 localStorage 或账号。

- [ ] **Step 4: 验证并提交**

```bash
node --import tsx --test tests/ai-limit-rules.test.ts tests/ai-resource-pages.test.ts tests/ai-section-framework.test.ts
npm run check
git add src/entrypoints/ai-limit-rules.ts src/components/AiFreeResources.astro tests/ai-limit-rules.test.ts
git commit -m "feat(ai): 增加公开额度重置规则"
```

### Task 4: 全量验收与生产发布

**Files:**
- Evidence: `/tmp/ai-phase2-gate.log`
- Evidence: `/tmp/ai-phase2-browser-result.json`
- Evidence: `/tmp/ai-phase2-production-result.json`

- [ ] **Step 1: 完整本地门禁**

```bash
set -o pipefail
git diff --check && npm run gate | tee /tmp/ai-phase2-gate.log
```

Expected: 所有测试、构建、链接、SEO、重量、运行时和 axe 通过；不得提高页面重量预算。

- [ ] **Step 2: dist 与真实浏览器**

检查 `/ai/free/`、`/ai/models/`、`/ai/events/` 及英文镜像、canonical、hreflang、sitemap、6 个模型、3 个 Offer、3 条固定规则、1 条账号说明和事件来源链接。

真实 Chrome 验证：收藏导出下载、导入合并与 capDropped、损坏文件、满 200 条不淘汰已有 ID；固定规则倒计时、OpenAI 无倒计时；390px 导航、键盘、no-JS、reduced motion、200% 缩放、深浅色、控制台零错误。将结果写为 `/tmp/ai-phase2-browser-result.json`，不得只查源码。

- [ ] **Step 3: 同步、pre-push 与部署**

```bash
git status --short
git fetch origin main
git rebase origin/main
git push origin main
```

Expected: pre-push 自动执行并通过相应完整门禁，不使用 skip hooks。

- [ ] **Step 4: 生产验收**

确认对应 Build & Deploy Success，生产 `/deploy-meta.json` 等于目标提交或其后代，再验证：

- 新页面及英文镜像 HTTP 200、有效数据和官方来源链接；
- sitemap、hreflang、canonical 与 availability 一致；
- 收藏导入/导出、固定重置、账号说明、移动导航与控制台；
- 无空白事件页、无 GitHub Models、无个人 Codex 倒计时、无全网热度或统一模型总分。

将部署 SHA、Action URL、原始检查与浏览器结果保存到 `/tmp/ai-phase2-production-result.json`。
