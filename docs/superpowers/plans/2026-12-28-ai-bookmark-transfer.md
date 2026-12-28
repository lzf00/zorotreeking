# AI Bookmark Transfer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为现有本地收藏增加安全的 JSON 导出/导入，支持手动备份与跨浏览器迁移，不引入账号或后端。

**Architecture:** canonical URL 共享到 `src/lib`，存储纯函数与导入纯函数分开；导入始终从 URL 重算 ID，已有 ID 不因容量被淘汰。现有 mount 只负责 DOM、存储和焦点，浏览器测试改用 esbuild 打包真实模块。

**Tech Stack:** TypeScript、Astro、vanilla DOM、Blob/File API、Node test runner、Playwright、esbuild。

---

### Task 1: 共享 canonical URL 并保持构建行为

**Files:**
- Create: `src/lib/canonical-url.ts`
- Modify: `scripts/lib/digest-freshness.ts`
- Test: `tests/canonical-url.test.ts`

- [ ] **Step 1: 写共享函数失败测试**

```ts
import assert from "node:assert/strict";
import test from "node:test";
import { canonicalUrl } from "../src/lib/canonical-url";

test("导入和构建使用同一个 canonical URL 规则", () => {
  assert.equal(
    canonicalUrl("https://www.arxiv.org/pdf/2612.12345v2?utm_source=x#p1"),
    "https://arxiv.org/abs/2612.12345",
  );
  assert.equal(
    canonicalUrl("https://huggingface.co/papers/2612.12345-title/?utm_medium=x"),
    "https://huggingface.co/papers/2612.12345",
  );
  assert.equal(
    canonicalUrl("https://openreview.net/forum?id=abc&utm_campaign=x"),
    "https://openreview.net/forum?id=abc",
  );
});
```

Run `node --import tsx --test tests/canonical-url.test.ts`; expected RED: 模块不存在。

- [ ] **Step 2: 将现有实现原样移动到 src**

`src/lib/canonical-url.ts` 导出 `canonicalUrl(input: string): string`，完整保留 `scripts/lib/digest-freshness.ts:33-65` 的跟踪参数、锚点、arXiv、Hugging Face、OpenReview、hostname 和尾斜杠规则，不改变返回值。

`scripts/lib/digest-freshness.ts` 删除旧函数并改为：

```ts
export { canonicalUrl } from "../../src/lib/canonical-url.ts";
```

- [ ] **Step 3: 验证构建与去重不变**

```bash
node --import tsx --test tests/canonical-url.test.ts tests/ai-index.test.ts tests/ai-all-items.test.ts
npm run build:ai-index
git diff --exit-code -- src/data/ai-index.json src/data/ai-archive.json
```

Expected: 测试通过且生成 JSON 无语义变化。

### Task 2: 独立导入解析与合并

**Files:**
- Create: `src/lib/ai-bookmark-store.ts`
- Create: `src/lib/ai-bookmark-transfer.ts`
- Modify: `src/entrypoints/ai-bookmarks.ts`
- Test: `tests/ai-bookmark-transfer.test.ts`

- [ ] **Step 1: 移动既有存储纯函数并保持公共导出**

把 `Bookmark`、`MAX_BOOKMARKS`、`normalizeBookmarks`、`toggleBookmark` 原样移动到 `ai-bookmark-store.ts`。入口保留兼容导出：

```ts
import { normalizeBookmarks, toggleBookmark } from "@/lib/ai-bookmark-store";
import type { Bookmark } from "@/lib/ai-bookmark-store";
export { MAX_BOOKMARKS, normalizeBookmarks, toggleBookmark } from "@/lib/ai-bookmark-store";
export type { Bookmark } from "@/lib/ai-bookmark-store";
```

现有 `tests/ai-bookmarks.test.ts` 的导入路径和预期不变。

- [ ] **Step 2: 先写导入与容量失败测试**

```ts
import assert from "node:assert/strict";
import test from "node:test";
import { mergeImportedBookmarks, parseBookmarkImport, serializeBookmarks } from "../src/lib/ai-bookmark-transfer";
import { MAX_BOOKMARKS, type Bookmark } from "../src/lib/ai-bookmark-store";

const base: Bookmark = {
  id: "ignored-by-import",
  title: "A",
  url: "https://example.com/a?utm_source=file",
  source: "arxiv",
  date: "2026-01-01",
  savedAt: "2026-01-02T00:00:00.000Z",
};

test("导入重算 canonical id，区分错误版本与非法日期", () => {
  const parsed = parseBookmarkImport(JSON.stringify({ version: 1, items: [base] }), 200);
  assert.equal(parsed.status, "ok");
  assert.equal(parsed.validItems[0]?.id, "https://example.com/a");
  assert.equal(parseBookmarkImport("{bad", 4).status, "malformed");
  assert.equal(parseBookmarkImport('{"version":2,"items":[]}', 20).status, "wrong-version");
  assert.equal(parseBookmarkImport(JSON.stringify({ version: 1, items: [{ ...base, date: "2026-02-30" }] }), 200).status, "empty");
});

test("满 200 条时更新重复项但不淘汰已有 ID", () => {
  const current = Array.from({ length: MAX_BOOKMARKS }, (_, index) => ({
    ...base,
    id: `https://example.com/${index}`,
    url: `https://example.com/${index}`,
    savedAt: new Date(index + 1).toISOString(),
  }));
  const incoming = [
    { ...base, id: "https://example.com/0", url: "https://example.com/0", savedAt: "2027-01-01T00:00:00.000Z" },
    { ...base, id: "new", url: "https://example.com/new", savedAt: "2027-01-02T00:00:00.000Z" },
  ];
  const result = mergeImportedBookmarks(current, incoming);
  assert.deepEqual(result.counts, { added: 0, updated: 1, unchanged: 0, capDropped: 1 });
  assert.equal(result.items.length, MAX_BOOKMARKS);
  assert.ok(result.items.some((item) => item.id === "https://example.com/199"));
});

test("导出仍是可解析的 version 1", () => {
  const exported = JSON.parse(serializeBookmarks([base]));
  assert.equal(exported.version, 1);
  assert.equal(exported.items.length, 1);
});
```

Run `node --import tsx --test tests/ai-bookmark-transfer.test.ts`; expected RED: 模块不存在。

- [ ] **Step 3: 实现解析结果和真实日历校验**

`ai-bookmark-transfer.ts` 导出：

```ts
export const MAX_IMPORT_BYTES = 512 * 1024;

export type BookmarkImportResult = {
  status: "ok" | "malformed" | "wrong-version" | "too-large" | "empty" | "read-error";
  validItems: Bookmark[];
  invalidCount: number;
  reasons: string[];
};
```

`parseBookmarkImport(text, byteLength)` 必须按以下顺序执行：

1. `byteLength > MAX_IMPORT_BYTES` 返回 `too-large`；
2. `JSON.parse` 失败返回 `malformed`；
3. envelope 不是对象、`version !== 1` 或 `items` 非数组分别返回 `wrong-version` 或 `malformed`；
4. 每条只接受 HTTP(S) URL、非空 title/source、真实 `YYYY-MM-DD` 和有限 `savedAt`，`id = canonicalUrl(url)`；
5. 非法条目累计 `invalidCount/reasons`，reason 只使用固定枚举，不回显文件 payload；
6. 文件内同 ID 先保留较新的 `savedAt`，同时间保留先出现者，不提前截断到 200；
7. 无有效条目返回 `empty`，否则返回 `ok`。

真实日历日期使用：

```ts
function validCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}
```

- [ ] **Step 4: 实现不淘汰已有 ID 的合并**

```ts
export function mergeImportedBookmarks(current: readonly Bookmark[], incoming: readonly Bookmark[]) {
  const byId = new Map(normalizeBookmarks({ version: 1, items: current }).map((item) => [item.id, item]));
  const counts = { added: 0, updated: 0, unchanged: 0, capDropped: 0 };
  const ordered = [...incoming].sort((a, b) => b.savedAt.localeCompare(a.savedAt) || a.id.localeCompare(b.id));

  for (const item of ordered) {
    const previous = byId.get(item.id);
    if (previous) {
      if (Date.parse(item.savedAt) > Date.parse(previous.savedAt)) {
        byId.set(item.id, item);
        counts.updated += 1;
      } else {
        counts.unchanged += 1;
      }
    } else if (byId.size < MAX_BOOKMARKS) {
      byId.set(item.id, item);
      counts.added += 1;
    } else {
      counts.capDropped += 1;
    }
  }
  return {
    items: normalizeBookmarks({ version: 1, items: [...byId.values()] }),
    counts,
  };
}
```

`serializeBookmarks(items)` 返回 `JSON.stringify({ version: 1, items: normalizeBookmarks({ version: 1, items }) }, null, 2) + "\n"`。

- [ ] **Step 5: 跑纯函数回归**

```bash
node --import tsx --test tests/canonical-url.test.ts tests/ai-bookmark-transfer.test.ts tests/ai-bookmarks.test.ts
```

Expected: 纯函数全绿；浏览器测试若因模块拆分无法注入，在下一任务改为打包后恢复，不删除测试。

### Task 3: 导出/导入控件与真实 Chrome 验收

**Files:**
- Create: `src/components/AiBookmarkTransferControls.astro`
- Modify: `src/pages/ai/starred.astro`
- Modify: `src/pages/en/ai/starred.astro`
- Modify: `src/entrypoints/ai-bookmarks.ts`
- Modify: `tests/ai-bookmarks.test.ts`

- [ ] **Step 1: 添加默认隐藏的双语控件**

组件 props 为 `{ lang?: "zh" | "en" }`，完整结构：

```astro
---
const { lang = "zh" } = Astro.props;
const zh = lang === "zh";
---
<div class="ai-bookmark-transfer" aria-label={zh ? "收藏备份与迁移" : "Bookmark backup and transfer"}>
  <button hidden type="button" data-bookmark-export class="ai-bookmark-transfer-button">{zh ? "导出 JSON" : "Export JSON"}</button>
  <button hidden type="button" data-bookmark-import class="ai-bookmark-transfer-button">{zh ? "导入 JSON" : "Import JSON"}</button>
  <input hidden data-bookmark-import-file type="file" accept=".json,application/json" tabindex="-1" />
  <p data-bookmark-import-status role="status" aria-live="polite" class="ai-bookmark-import-status"></p>
</div>
<style>
  .ai-bookmark-transfer { display: flex; flex-wrap: wrap; gap: .75rem; margin: 1rem 0; }
  .ai-bookmark-transfer-button { @apply min-h-11 rounded-md border border-[var(--border)] px-3 text-xs; }
  .ai-bookmark-transfer-button[hidden] { display: none !important; }
  .ai-bookmark-import-status { flex-basis: 100%; margin: 0; font-size: .875rem; color: var(--text-secondary); }
</style>
```

在两个 starred 页面收藏列表前插入 `<AiBookmarkTransferControls lang="zh" />` / `lang="en"`。

- [ ] **Step 2: 将浏览器测试改成真实模块打包**

`openBookmarkPage` 改用：

```ts
import { build } from "esbuild";

const bundled = await build({
  entryPoints: ["src/entrypoints/ai-bookmarks.ts"],
  bundle: true,
  write: false,
  format: "iife",
  globalName: "AiBookmarks",
  platform: "browser",
  target: "es2022",
});
await page.addScriptTag({ content: bundled.outputFiles[0]!.text });
await page.evaluate("window.mountAiBookmarks = AiBookmarks.mountAiBookmarks");
```

保留现有存储、焦点、XSS 和幂等测试，不改成只查源码。

- [ ] **Step 3: 接入导出**

在 mount 中查询 `data-bookmark-export`，并在 `renderPage` 设置：

```ts
if (exportButton) {
  exportButton.hidden = false;
  exportButton.disabled = bookmarks.length === 0;
}
```

点击时：

```ts
const blob = new Blob([serializeBookmarks(bookmarks)], { type: "application/json;charset=utf-8" });
const url = URL.createObjectURL(blob);
const link = document.createElement("a");
link.href = url;
link.download = `zoro-ai-bookmarks-${new Date().toISOString().slice(0, 10)}.json`;
link.click();
setTimeout(() => URL.revokeObjectURL(url), 0);
```

- [ ] **Step 4: 接入导入、状态与焦点**

导入按钮触发文件输入；`change` 中先检查 `file.size`，再 `await file.text()`，调用 `parseBookmarkImport` 和 `mergeImportedBookmarks`。只有合法内容才 `commit(result.items)`；状态分别显示五类计数，不用原始 payload。

`finally` 必须执行：

```ts
fileInput.value = "";
importButton.focus();
```

导入按钮在 mount 成功后显示；存储失败仍沿用共享 `sessionOnly` 警告，导入状态不能谎报已持久化。

- [ ] **Step 5: 真实 Chrome 验收**

新增 Playwright 场景：

```ts
await page.locator("[data-bookmark-import-file]").setInputFiles({
  name: "bookmarks.json",
  mimeType: "application/json",
  buffer: Buffer.from(JSON.stringify({ version: 1, items: [base] })),
});
assert.match(await page.locator("[data-bookmark-import-status]").textContent(), /added|新增/);

const downloadPromise = page.waitForEvent("download");
await page.locator("[data-bookmark-export]").click();
const download = await downloadPromise;
assert.match(download.suggestedFilename(), /^zoro-ai-bookmarks-\d{4}-\d{2}-\d{2}\.json$/);
```

另测损坏 JSON、错误版本、512 KiB + 1、非法日期、满 200 条 capDropped、同文件重复导入、XSS payload、焦点与中英文。

```bash
node --import tsx --test tests/ai-bookmark-transfer.test.ts tests/ai-bookmarks.test.ts tests/canonical-url.test.ts
npm run check
```

Expected: 全部通过。

- [ ] **Step 6: 提交**

```bash
git add src/lib/canonical-url.ts src/lib/ai-bookmark-store.ts src/lib/ai-bookmark-transfer.ts src/entrypoints/ai-bookmarks.ts src/components/AiBookmarkTransferControls.astro src/pages/ai/starred.astro src/pages/en/ai/starred.astro scripts/lib/digest-freshness.ts tests/canonical-url.test.ts tests/ai-bookmark-transfer.test.ts tests/ai-bookmarks.test.ts
git commit -m "feat(ai): 增加收藏 JSON 导出与合并导入"
```
