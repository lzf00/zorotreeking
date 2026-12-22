# 美股每日判读归档实施计划

> **执行要求：** 使用 subagent-driven-development（推荐）或 executing-plans，按任务逐项实施；步骤用复选框跟踪。

**目标：** 把每天由确定性规则得出的美股判读保存为可构建、可索引、可回看的静态页面，不让历史只停留在会变化的 latest 快照里。

**架构：** 行情和宏观抓取完成后，把当日最小必要数据写入每日一个 JSON；Astro 构建时复用 `deriveMarketWatch` 生成归档索引和日期页，不增加客户端 JavaScript。纽约日期相同就覆盖同一文件，缺日期或不完整就不归档。

**技术栈：** Node.js、Astro、TypeScript、现有美股判读纯函数、Playwright。

> **完成状态（2026-12-22 复核）：** 全部步骤完成。功能提交变基后为 `5a0770653190be131bfa53bc44bff15fe4485a8c`；共享记录读取层与 sitemap 修复为 `4062f7f43b1e33ea323f86d776e2cf0be44473a6`，Action `50821367300` Success。线上归档索引、2026-12-18 单日页及两条 sitemap URL 均通过；生产 Chromium 61 秒后第二次请求并同步更新数字和结论。#22 已关闭。实现比原计划进一步共用 `loadUsMarketWatchRecords()`，避免路由与 sitemap 各自维护日期列表。

---

## 文件边界

- 新建 `scripts/lib/us-market-watch.mjs`：秒/毫秒归一、纽约日期、最小记录构造和同步写盘。
- 修改 `scripts/fetch-us-quotes.mjs`、`scripts/fetch-us-macro.mjs`：各自成功更新 latest 后重建当日记录，保证宏观后更新时不会保存旧宏观。
- 新建 `src/lib/us-market-watch.ts`：归档记录类型及转换为判读输入。
- 新建 `src/pages/invest/us-market/watch/index.astro`、`[date].astro`：静态索引和单日页。
- 修改 `src/pages/invest/us-market.astro`：增加归档入口。
- 修改两个行情刷新 workflow：检查、暂存每日记录；验证失败时同时回滚。
- 新建 `tests/us-market-watch.test.ts`、`tests/us-market-watch-workflow.test.ts`。
- 新建 `scripts/smoke-weekly-watch.mjs`：对指定线上版本做真实浏览器验收，可用参数切换周报路径。
- 新建 `src/data/us-market-watch/<真实日期>.json`：只从当前有效快照生成一份种子。

### 任务 1：日期和记录契约先失败

**文件：** 新建 `tests/us-market-watch.test.ts`

- [x] **步骤 1：写失败测试**

```ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildWatchRecord, newYorkDate } from "../scripts/lib/us-market-watch.mjs";
import { dashboardFromWatch } from "../src/lib/us-market-watch.ts";

test("纽约日期同时接受秒和毫秒，跨日不按 UTC 错记", () => {
  const seconds = Date.UTC(2026, 11, 21, 1, 0, 0) / 1000;
  assert.equal(newYorkDate(seconds), "2026-12-20");
  assert.equal(newYorkDate(seconds * 1000), "2026-12-20");
  assert.equal(newYorkDate(null), null);
});

const snapshot = {
  ok: true, ts: 1797541200, partial: false, stale: false, issues: [],
  macro: { source: "bls", source_url: "https://www.bls.gov/", fetched_at: 1797541500, stale: false, trends: {},
    cpi: { actual: 2.5, reference: "2026-11" }, core_cpi: { actual: 2.4, reference: "2026-11" },
    payroll: {}, unemployment: {}, consensus: null },
  market: {
    source: "eastmoney_delayed", source_url: "https://quote.eastmoney.com/", quote_ts: 1797541200,
    fetched_at: 1797541500, requested: 1, succeeded: 1, partial: false, stale: false,
    indices: [{ symbol: "SPX", name: "标普500", price: 5000, change: 10, change_pct: 0.2, quote_ts: 1797541200 }], companies: [],
    sectors: [{ symbol: "XLK", name: "科技", price: 100, change: 2, change_pct: 2, quote_ts: 1797541200 }],
  },
};

test("记录只保留判读必要字段，缺报价日期或不完整就不写", () => {
  const record = buildWatchRecord(snapshot);
  assert.equal(record.date, newYorkDate(snapshot.market.quote_ts));
  assert.equal(record.quoteTs, snapshot.market.quote_ts);
  assert.deepEqual(record.sectors, snapshot.market.sectors);
  assert.equal("companies" in record, false);
  assert.equal(buildWatchRecord({ ...snapshot, partial: true }), null);
  assert.equal(buildWatchRecord({ ...snapshot, market: { ...snapshot.market, quote_ts: null } }), null);
});

test("归档记录可以重建同一判读输入，不带客户端状态", () => {
  const dashboard = dashboardFromWatch(buildWatchRecord(snapshot));
  assert.equal(dashboard.market.sectors[0].change_pct, 2);
  assert.equal(dashboard.market.quote_ts, snapshot.market.quote_ts);
  assert.deepEqual(dashboard.market.indices, []);
});
```

- [x] **步骤 2：确认失败**

运行：`node --import tsx --test tests/us-market-watch.test.ts`
预期：FAIL，两个模块尚不存在。

### 任务 2：实现每日记录写入和判读转换

**文件：** 新建 `scripts/lib/us-market-watch.mjs`、`src/lib/us-market-watch.ts`

- [x] **步骤 1：实现 Node 写入侧**

```js
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { verifySnapshot } from "../verify-us-market-snapshot.mjs";

const seconds = (value) => {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return null;
  return Math.floor(number > 1e11 ? number / 1000 : number);
};

export function newYorkDate(value) {
  const stamp = seconds(value);
  if (!stamp) return null;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date(stamp * 1000));
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function buildWatchRecord(snapshot) {
  const quoteTs = seconds(snapshot?.market?.quote_ts ?? snapshot?.ts);
  const date = newYorkDate(quoteTs);
  if (!date || !snapshot?.market || snapshot.partial || !verifySnapshot(snapshot).ok) return null;
  return {
    schemaVersion: 1, date, quoteTs,
    fetchedAt: seconds(snapshot.market.fetched_at),
    partial: Boolean(snapshot.partial), stale: Boolean(snapshot.stale),
    sectors: snapshot.market.sectors ?? [], macro: snapshot.macro ?? null,
  };
}

export function writeUsMarketWatch(root, snapshot, { dryRun = false } = {}) {
  const record = buildWatchRecord(snapshot);
  if (!record) return null;
  const relative = path.join("src", "data", "us-market-watch", `${record.date}.json`);
  if (!dryRun) {
    mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
    writeFileSync(path.join(root, relative), `${JSON.stringify(record, null, 2)}\n`);
  }
  return { record, relative };
}
```

- [x] **步骤 2：实现 Astro 读取侧**

```ts
import type { UsMacroData, UsMarketDashboardData, UsQuote } from "./us-market";

export type UsMarketWatchRecord = {
  schemaVersion: 1; date: string; quoteTs: number; fetchedAt: number | null;
  partial: boolean; stale: boolean; sectors: UsQuote[]; macro: UsMacroData | null;
};

export function dashboardFromWatch(record: UsMarketWatchRecord): UsMarketDashboardData {
  return {
    ok: true, ts: record.quoteTs, partial: record.partial, stale: record.stale, issues: [],
    macro: record.macro,
    market: {
      source: "eastmoney_delayed", source_url: "https://quote.eastmoney.com/",
      fetched_at: record.fetchedAt ?? undefined, quote_ts: record.quoteTs,
      requested: record.sectors.length,
      succeeded: record.sectors.filter((quote) => quote.price !== null).length,
      partial: record.partial, stale: record.stale,
      indices: [], sectors: record.sectors, companies: [],
    },
  };
}
```

- [x] **步骤 3：确认测试通过**

运行：`node --import tsx --test tests/us-market-watch.test.ts`
预期：全部通过。

### 任务 3：抓取成功后落盘，工作流必须提交

**文件：** 修改两个 fetch 脚本、两个 workflow；新建 `tests/us-market-watch-workflow.test.ts`

- [x] **步骤 1：写工作流失败测试**

```ts
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

for (const name of ["refresh-us-macro.yml", "deploy.yml"]) {
  test(`${name} 检查、暂存每日判读记录`, async () => {
    const text = await readFile(new URL(`../.github/workflows/${name}`, import.meta.url), "utf8");
    assert.match(text, /git status --porcelain -- src\/data\/us-market-latest\.json src\/data\/us-market-watch\//);
    assert.match(text, /git add src\/data\/us-market-latest\.json src\/data\/us-market-watch\//);
  });
}
```

- [x] **步骤 2：两个 fetch 脚本接入同一写入函数**

在 quotes 的 latest 写盘后、macro 的 latest 写盘后分别加入（macro 后写能覆盖同日旧宏观记录）：

```js
import { writeUsMarketWatch } from "./lib/us-market-watch.mjs";
// latest 写盘成功后：
writeUsMarketWatch(ROOT, next);
```

两个 `--dry-run` 分支都只能调用 `writeUsMarketWatch(ROOT, next, { dryRun: true })`，不得生成文件。

- [x] **步骤 3：工作流改用 porcelain 检查并暂存目录**

把“没有变化”的判断改为：

```bash
if [ -z "$(git status --porcelain -- src/data/us-market-latest.json src/data/us-market-watch/)" ]; then
```

把暂存改为：

```bash
git add src/data/us-market-latest.json src/data/us-market-watch/
```

验证失败分支除 `git checkout` 外，只清理这个明确目录里的未跟踪记录：

```bash
git clean -f -- src/data/us-market-watch/
```

- [x] **步骤 4：跑契约与既有快照测试**

运行：`node --import tsx --test tests/us-market-watch.test.ts tests/us-market-watch-workflow.test.ts tests/market-snapshot-verify.test.ts`
预期：全部通过；最新快照的现有完整性门槛不变。

### 任务 4：生成归档索引和单日静态页

**文件：** 新建两个 Astro 页面；修改 `src/pages/invest/us-market.astro`

- [x] **步骤 1：日期页从真实记录生成静态路径**

`[date].astro` 使用：

```astro
---
import BaseLayout from "@/layouts/BaseLayout.astro";
import { deriveMarketWatch } from "@/lib/us-market-signal";
import { renderMarketWatch } from "@/lib/us-market-view";
import { dashboardFromWatch, type UsMarketWatchRecord } from "@/lib/us-market-watch";

export function getStaticPaths() {
  const modules = import.meta.glob("../../../../data/us-market-watch/*.json", { eager: true, import: "default" });
  const records = Object.values(modules) as UsMarketWatchRecord[];
  const sorted = records.sort((a, b) => b.date.localeCompare(a.date));
  return sorted.map((record, index) => ({
    params: { date: record.date },
    props: { record, newer: sorted[index - 1]?.date ?? null, older: sorted[index + 1]?.date ?? null },
  }));
}

const { record, newer, older } = Astro.props;
const dashboard = dashboardFromWatch(record);
const watch = deriveMarketWatch({ indices: dashboard.market?.indices ?? [], sectors: dashboard.market?.sectors ?? [], macro: dashboard.macro });
---
<BaseLayout title={`美股每日判读 · ${record.date}`} description={`${record.date}：${watch.headline}`}>
  <main class="mx-auto max-w-4xl px-5 pb-16 pt-10">
    <a href="/invest/us-market/" class="text-sm text-section-invest hover:underline">← 返回美股观察</a>
    <h1 class="mt-3 font-serif text-4xl">美股每日判读 · {record.date}</h1>
    <p class="mt-2 text-sm text-[var(--text-secondary)]">按纽约报价日期归档；规则只描述状态，不预测点位。</p>
    <div class="mt-8" set:html={renderMarketWatch(dashboard)} />
    <nav class="mt-8 flex justify-between text-sm">
      {older ? <a class="underline" href={`/invest/us-market/watch/${older}/`}>← {older}</a> : <span />}
      {newer && <a class="underline" href={`/invest/us-market/watch/${newer}/`}>{newer} →</a>}
    </nav>
  </main>
</BaseLayout>
```

- [x] **步骤 2：索引页复用同一 glob 和判读**

```astro
---
import BaseLayout from "@/layouts/BaseLayout.astro";
import { deriveMarketWatch } from "@/lib/us-market-signal";
import { dashboardFromWatch, type UsMarketWatchRecord } from "@/lib/us-market-watch";
const modules = import.meta.glob("../../../../data/us-market-watch/*.json", { eager: true, import: "default" });
const records = (Object.values(modules) as UsMarketWatchRecord[]).sort((a, b) => b.date.localeCompare(a.date));
const rows = records.map((record) => {
  const data = dashboardFromWatch(record);
  return { record, watch: deriveMarketWatch({ indices: [], sectors: record.sectors, macro: data.macro }) };
});
---
<BaseLayout title="美股每日判读归档" description="按纽约报价日期保存的美股情绪、板块分化与宏观背景；只归档实际有报价的日期。">
  <main class="mx-auto max-w-4xl px-5 pb-16 pt-10">
    <a href="/invest/us-market/" class="text-sm text-section-invest hover:underline">← 返回美股观察</a>
    <h1 class="mt-3 font-serif text-4xl">美股每日判读归档</h1>
    <p class="mt-2 text-sm text-[var(--text-secondary)]">只归档实际有报价的日期；历史判读按当前公开规则重算，不预测点位。</p>
    <ul class="mt-8 divide-y divide-[var(--border)]">
      {rows.map(({ record, watch }) => <li class="py-5">
        <a href={`/invest/us-market/watch/${record.date}/`} class="font-mono text-sm underline">{record.date}</a>
        <span class="ml-3 text-xs text-[var(--text-tertiary)]">{watch.mood.label}</span>
        <p class="mt-2 text-sm text-[var(--text-secondary)]">{watch.headline}</p>
      </li>)}
    </ul>
  </main>
</BaseLayout>
```

主美股页头部加入：

```astro
<a href="/invest/us-market/watch/" class="text-sm text-section-invest hover:underline">每日判读归档</a>
```

- [x] **步骤 3：从当前有效快照生成种子**

先运行 `node scripts/verify-us-market-snapshot.mjs`；通过后用 `writeUsMarketWatch(ROOT, snapshot)` 写一份。若当前快照不完整，先刷新，不得手工编日期或数值。

- [x] **步骤 4：构建验证**

运行：`npm run build`
预期：生成 `/invest/us-market/watch/index.html` 和种子日期页面；无主面板额外客户端包；日期页前后导航不指向不存在记录。

### 任务 5：真实浏览器验收并提交

- [x] **步骤 1：新建真实浏览器冒烟脚本**

```js
#!/usr/bin/env node
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { chromePath } from "./lib/serve-dist.mjs";

const args = process.argv.slice(2);
const option = (name, fallback) => args.find((arg) => arg.startsWith(`--${name}=`))?.split("=").slice(1).join("=") ?? fallback;
const base = option("base", "https://www.zorotreeking.online").replace(/\/$/, "");
const weekly = option("weekly", "/ai/weekly-2026-W51/");
const browser = await chromium.launch({ executablePath: chromePath(), args: ["--no-sandbox"] });
const errors = [];
try {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  for (const path of [weekly, `/en${weekly}`, "/invest/us-market/watch/"]) {
    const response = await page.goto(base + path, { waitUntil: "load", timeout: 60_000 });
    assert.equal(response?.status(), 200, path);
  }
  await page.goto(base + `/en${weekly}`);
  const badLinks = await page.locator('article a[href^="/ai/"], article a[href^="/invest/"]').count();
  assert.equal(badLinks, 0, "英文语境不能跳回中文");
  await page.goto(base + weekly);
  const summary = page.locator("details summary").first();
  await summary.focus();
  await summary.press("Enter");
  assert.equal(await page.locator("details").first().getAttribute("open"), "");
  const watchIndex = await context.newPage();
  await watchIndex.goto(base + "/invest/us-market/watch/");
  const firstDate = watchIndex.locator('a[href^="/invest/us-market/watch/20"]').first();
  assert.ok(await firstDate.count());
  const dateResponse = await watchIndex.goto(base + await firstDate.getAttribute("href"));
  assert.equal(dateResponse?.status(), 200);
  await context.close();

  if (args.includes("--refresh")) {
    const live = await browser.newPage();
    live.on("pageerror", (error) => errors.push(error.message));
    let direction = -2;
    await live.route("**/api/market/us", async (route) => {
      const response = await route.fetch();
      const data = await response.json();
      const now = Math.floor(Date.now() / 1000);
      data.ts = now;
      data.stale = false;
      data.partial = false;
      data.market.quote_ts = now;
      data.market.fetched_at = now;
      data.market.stale = false;
      data.market.partial = false;
      data.market.sectors = data.market.sectors.map((quote) => ({ ...quote, change_pct: direction, quote_ts: now }));
      await route.fulfill({ response, json: data });
    });
    await live.goto(base + "/invest/us-market/", { waitUntil: "load", timeout: 60_000 });
    await live.waitForFunction(() => {
      const text = document.querySelector("[data-us-root]")?.textContent ?? "";
      return text.includes("偏恐慌") && text.includes("-2.00%");
    }, undefined, { timeout: 20_000 });
    direction = 2;
    await live.waitForFunction(() => {
      const text = document.querySelector("[data-us-root]")?.textContent ?? "";
      return text.includes("偏贪婪") && text.includes("+2.00%");
    }, undefined, { timeout: 75_000 });
  }
  assert.deepEqual(errors, []);
  console.log("✓ 周报、归档和动态判读的真实浏览器检查通过");
} finally {
  await browser.close();
}
```

运行：`node scripts/smoke-weekly-watch.mjs --base=http://127.0.0.1:4321 --refresh`（本地预览）；线上验收时把 base 换成正式域名，weekly 换成实际最新周报路径。线上只能读取页面，拦截仅作用于测试浏览器。

- [x] **步骤 2：验证 60 秒刷新同时更新数字和结论**

确认脚本第一次断言同时看到 `-2.00%` 与“偏恐慌”，第二次同时看到 `+2.00%` 与“偏贪婪”；不能只打印接口 JSON 就算通过。

- [x] **步骤 3：完整回归**

运行：`npm test && npm run gate`
预期：0 fail；记录任何独立环境故障，不能用跳过测试代替结论。

- [x] **步骤 4：记录页面重量和线上版本**

部署后以 `/deploy-meta.json` 确认目标提交已上线，再对最新周报中/英、归档索引、单日页分别记录 raw、gzip 和开始标签数；沿用现有 220 KB HTML、120 KB 内联 CSS、60 KB gzip、3000 标签预算。`details` 的视觉收折不得被写成字节下降。

- [x] **步骤 5：更新运维、架构与债条**

`docs/operations.md` 记录本轮部署停摆、根因、恢复提交、浏览器与缓存实测；`docs/architecture.md` 增加“每日快照 → 每日记录 → 静态判读页”的数据流；`docs/known-debt.md` 只在路由和线上验证都通过后关闭每日判读债条。没有验证的项目保留打开状态。

- [x] **步骤 6：提交**

```bash
git add scripts/lib/us-market-watch.mjs scripts/fetch-us-quotes.mjs scripts/fetch-us-macro.mjs \
  scripts/smoke-weekly-watch.mjs src/lib/us-market-watch.ts src/pages/invest/us-market.astro \
  src/pages/invest/us-market/watch src/data/us-market-watch tests/us-market-watch.test.ts \
  tests/us-market-watch-workflow.test.ts .github/workflows/refresh-us-macro.yml .github/workflows/deploy.yml \
  docs/operations.md docs/architecture.md docs/known-debt.md
git commit -m "feat(invest): 将每日美股判读保存为可索引静态页面"
```
