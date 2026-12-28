# AI Data Hygiene Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 清理精确 npm 配置与当前英文名称/板块告警，并修复 BLS 内容版本与成功核验混用的问题。

**Architecture:** npm 只修改用户级一个废弃键；英文复盘沿用现有回填器；板块只补 UI 词典。BLS 新增纯函数模块处理完整内容比较和核验时间，`fetched_at` 继续决定合并，`verified_at` 只表示抓取链健康。

**Tech Stack:** npm、Python 回填器、TypeScript、Node test runner、Astro/静态 JSON。

---

### Task 1: 精确清理 npm `always-auth`

**Files:**
- User config only: `/Users/liuzf/.npmrc`（不得读取或提交完整文件）
- Evidence: `/tmp/aihot-npm-always-auth-before.txt`

- [ ] **Step 1: 只保存精确布尔键的备份**

```bash
npm config get '//packages.aliyun.com/628f1d4ca61bf880d4ca674a/npm/npm-registry/:always-auth' --location=user > /tmp/aihot-npm-always-auth-before.txt
```

Expected: 文件只含 `true`，不得备份相邻 token。

- [ ] **Step 2: 删除精确作用域键并验证**

```bash
npm config delete '//packages.aliyun.com/628f1d4ca61bf880d4ca674a/npm/npm-registry/:always-auth' --location=user
npm config get '//packages.aliyun.com/628f1d4ca61bf880d4ca674a/npm/npm-registry/:always-auth' --location=user
npm --version
```

Expected: 精确键为空；`npm --version` 不再输出 `Unknown user config "always-auth"`。不得设置 `always-auth=false`，不得修改 `_auth`、`_authToken`、证书或 registry。

- [ ] **Step 3: 检查工作树**

```bash
git status --short
```

Expected: 没有 npm 配置产生的仓库变更；本任务没有虚假提交。

### Task 2: 回填英文名称并补齐当前 19 个板块译名

**Files:**
- Modify: `src/content/invest/market-recap-2026-12-{22,23,24,25,28}.en.mdx`（由现有脚本生成）
- Modify: `src/lib/market-i18n.ts`
- Test: `tests/finance-names.test.ts`
- Test: `tests/check-sector-names.test.ts`
- Test: `tests/market-sector-names.test.ts`

- [ ] **Step 1: 记录 dry-run 并运行既有回填器**

```bash
PYTHONDONTWRITEBYTECODE=1 python3 scripts/wind/backfill_en_names.py --headlines --dry-run
npm run fix:recap-names
git diff -- src/content/invest/market-recap-*.en.mdx
```

Expected dry-run: 62 格、5 个 MDX、5 个要闻段。逐文件确认公司/行业名称、代码列和中文版要闻链接，不做整篇机器翻译。

- [ ] **Step 2: 加入人工审校的板块译名**

在 `SECTOR_NAMES_EN` 中加入且仅加入当前缺失键；与 `finance_names.py` 重叠的键保持相同译法：

```ts
"通信线缆及配套": "Telecom Cables",
"机床工具": "Machine Tools",
"玻纤制造": "Fiberglass Manufacturing",
"种子": "Seeds",
"纺织服装设备": "Textile & Garment Machinery",
"玻璃玻纤": "Glass & Fiberglass",
"航空装备Ⅲ": "Aviation Equipment III",
"航空装备Ⅱ": "Aviation Equipment II",
"锂电专用设备": "Lithium Battery Equipment",
"印制电路板": "Printed Circuit Boards",
"光伏电池组件": "Solar Cells & Modules",
"卫浴制品": "Bathroom Fixtures",
"特钢Ⅲ": "Specialty Steel III",
"特钢Ⅱ": "Specialty Steel II",
"其他黑色家电": "Other Black Goods",
"风电零部件": "Wind Power Components",
"大众出版": "Consumer Publishing",
"厨房电器": "Kitchen Appliances",
"其他电子Ⅲ": "Other Electronics III",
```

- [ ] **Step 3: 验证名称与板块**

```bash
node scripts/check-sector-names.mjs --strict
node scripts/check-content-quality.mjs --non-blocking
node --import tsx --test tests/finance-names.test.ts tests/content-quality-gate.test.ts tests/i18n-leaks.test.ts tests/check-sector-names.test.ts tests/market-sector-names.test.ts
```

Expected: 板块 strict 通过；英文复盘中文名检查不再列出当前残留；相关测试全绿。若远端自动生成新增了板块，只补新出现的实际键并重新审校，不放宽检查器。

### Task 3: BLS 内容版本与核验时间分离

**Files:**
- Create: `scripts/lib/us-macro-refresh.mjs`
- Modify: `scripts/fetch-us-macro.mjs`
- Modify: `src/lib/us-market.ts`
- Modify: `scripts/check-market-data-age.mjs`
- Modify: `scripts/check-api-freshness.mjs`
- Test: `tests/us-macro-refresh.test.ts`
- Test: `tests/us-market.test.ts`
- Test: `tests/market-data-age.test.ts`
- Test: `tests/api-freshness.test.ts`

- [ ] **Step 1: 先写纯函数失败测试**

```ts
import assert from "node:assert/strict";
import test from "node:test";
import { sameMacro, withMacroVerification } from "../scripts/lib/us-macro-refresh.mjs";

const macro = {
  fetched_at: 100,
  verified_at: 100,
  stale: false,
  cpi: { reference: "2026-11", actual: 3.1, expected: 3.2, previous: 3.3, preliminary: false },
  trends: { cpi: [{ date: "2026-11", value: 3.1, preliminary: false }] },
  consensus: { updated_at: "2026-12-01T00:00:00Z" },
};

test("完整内容不变时只按 72 小时推进 verified_at", () => {
  const incoming = { ...macro, fetched_at: 200 };
  assert.equal(withMacroVerification(macro, incoming, 200), null);
  const next = withMacroVerification(macro, incoming, 100 + 72 * 3600);
  assert.equal(next.fetched_at, 100);
  assert.equal(next.verified_at, 100 + 72 * 3600);
});

test("previous、expected、preliminary 或 trends 修订会更新内容版本", () => {
  for (const mutate of [
    (value) => { value.cpi.previous = 3.4; },
    (value) => { value.cpi.expected = 3.0; },
    (value) => { value.cpi.preliminary = true; },
    (value) => { value.trends.cpi[0].preliminary = true; },
  ]) {
    const incoming = structuredClone(macro);
    mutate(incoming);
    const next = withMacroVerification(macro, incoming, 200);
    assert.equal(next.fetched_at, 200);
    assert.equal(next.verified_at, 200);
    assert.equal(sameMacro(macro, incoming), false);
  }
});
```

Run:

```bash
node --import tsx --test tests/us-macro-refresh.test.ts
```

Expected RED: 模块不存在。

- [ ] **Step 2: 实现完整内容比较与 72 小时核验**

```js
const OPERATIONAL_KEYS = new Set(["fetched_at", "verified_at", "stale"]);

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value).sort().map((key) => [key, stableValue(value[key])]),
    );
  }
  return value;
}

function contentOf(macro) {
  return stableValue(Object.fromEntries(
    Object.entries(macro ?? {}).filter(([key]) => !OPERATIONAL_KEYS.has(key)),
  ));
}

export function sameMacro(a, b) {
  if (!a || !b) return false;
  return JSON.stringify(contentOf(a)) === JSON.stringify(contentOf(b));
}

export function withMacroVerification(current, incoming, nowSeconds) {
  const now = Math.floor(nowSeconds);
  if (!sameMacro(current, incoming)) {
    return { ...incoming, fetched_at: now, verified_at: now };
  }
  const previous = Number(current.verified_at ?? current.fetched_at ?? 0);
  if (now - previous < 72 * 3600) return null;
  return { ...incoming, fetched_at: current.fetched_at, verified_at: now };
}
```

- [ ] **Step 3: 接入抓取脚本且不让心跳赢得合并**

`fetch-us-macro.mjs` 删除旧 `sameMacro`，导入 `withMacroVerification`，用以下逻辑替换主判断与 `next`：

```js
import { withMacroVerification } from "./lib/us-macro-refresh.mjs";

const verifiedMacro = withMacroVerification(current.macro, result.macro, Math.floor(Date.now() / 1000));
if (!verifiedMacro) {
  console.log(`= 宏观内容未变且未到 72 小时核验写入间隔（CPI ${result.macro.cpi.reference}）`);
  return;
}
const next = {
  ...current,
  ts: verifiedMacro.fetched_at,
  stale: current.market?.stale ?? true,
  macro: verifiedMacro,
};
```

`UsMacroData` 增加：

```ts
verified_at?: number;
```

两个 freshness 检查统一使用：

```ts
const macroVerifiedAt = macro.verified_at ?? macro.fetched_at;
```

- [ ] **Step 4: 增加合并回归测试**

在 `tests/us-market.test.ts` 的 `SAMPLE` 之后加入：

```ts
test("verified_at 不参与宏观块的新旧合并", () => {
  const current = structuredClone(SAMPLE);
  const incoming = structuredClone(SAMPLE);
  current.macro!.fetched_at = 200;
  current.macro!.verified_at = 100;
  incoming.macro!.fetched_at = 100;
  incoming.macro!.verified_at = 999;
  incoming.macro!.cpi.reference = "2026-10";
  current.macro!.cpi.reference = "2026-11";

  const merged = mergeUsMarketDashboardData(current, incoming);
  assert.equal(merged.macro, current.macro);
});
```

Run:

```bash
node --import tsx --test tests/us-macro-refresh.test.ts tests/us-market.test.ts tests/us-macro-workflow.test.ts tests/market-data-age.test.ts tests/api-freshness.test.ts tests/market-snapshot-verify.test.ts
```

Expected: 全部通过，且证明 `verified_at` 不参与合并。

- [ ] **Step 5: 官方刷新、验证并提交**

```bash
node scripts/fetch-us-macro.mjs
node scripts/verify-us-market-snapshot.mjs
node scripts/check-market-data-age.mjs
node --import tsx --test tests/us-macro-refresh.test.ts tests/us-market.test.ts tests/market-data-age.test.ts tests/api-freshness.test.ts
```

Expected: 官方成功时 `verified_at` 更新，参考期不因心跳伪造；失败则保留旧文件并报告。审查 `us-market-latest.json` 和必要的 watch diff 后提交：

```bash
git add scripts/lib/us-macro-refresh.mjs scripts/fetch-us-macro.mjs src/lib/us-market.ts scripts/check-market-data-age.mjs scripts/check-api-freshness.mjs src/data/us-market-latest.json src/data/us-market-watch tests/us-macro-refresh.test.ts tests/us-market.test.ts tests/market-data-age.test.ts tests/api-freshness.test.ts
git commit -m "fix: 区分 BLS 内容版本与成功核验"
```

Task 2 单独提交：

```bash
git add src/content/invest/market-recap-*.en.mdx src/lib/market-i18n.ts
git commit -m "fix: 清理英文名称并补齐板块译名"
```
