# AI Reading Workspace Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将全部中英 AI 页面改造成统一的 AIHOT 式阅读工作台，保留真实数据与路由，并提供响应式导航、统一时间线、按需检索、已读和收藏。

**Architecture:** `BaseLayout` 已按 AI 路由挂载 `AiSectionShell`，本轮在该边界内加入共享设计令牌和三种导航形态。服务端仍由 Astro 输出静态内容；搜索/筛选使用构建期轻量 JSON 和原生 TypeScript 渐进增强，收藏继续复用现有本地存储，已读使用独立的有界存储。

**Tech Stack:** Astro、TypeScript、Tailwind/局部 CSS、Node test runner、Playwright、现有 `build-ai-index.ts` 与页面门禁。

**Spec:** `docs/superpowers/specs/2026-12-31-ai-reading-workspace-design.md`

---

## 文件边界

- 视觉与导航：`src/styles/ai-workspace.css`、`AiSectionShell.astro`、`AiSectionNav.astro`、`AiPageHeader.astro`
- 资讯呈现：`AiFeedItem.astro`、`AiFeedTimeline.astro`、`AiItemList.astro`、`AiFeaturedPanel.astro`
- 检索：`scripts/build-ai-index.ts`、`public/ai/feed-index.json`、`src/lib/ai-feed-search.ts`、`src/lib/ai-feed-dom.ts`、`src/entrypoints/ai-feed.ts`、`AiFilterBar.astro`
- 已读：`src/lib/ai-read-store.ts`；收藏只扩展 `src/entrypoints/ai-bookmarks.ts` 的动态条目支持
- 页面：`src/pages/{ai,en/ai}/` 下对应路由；不重写 MDX 内容或采集管线
- 验证：`tests/ai-workspace-shell.test.ts`、`tests/ai-feed-search.test.ts`、`tests/ai-read-store.test.ts`、`tests/ai-feed-components.test.ts`、`scripts/verify-ai-workspace.mjs`

## Task 1: 统一设计令牌与响应式导航

**Files:**
- Create: `src/styles/ai-workspace.css`
- Create: `src/components/AiPageHeader.astro`
- Modify: `src/components/AiSectionShell.astro`
- Modify: `src/components/AiSectionNav.astro`
- Test: `tests/ai-workspace-shell.test.ts`
- Existing: `tests/ai-section-framework.test.ts`

- [ ] **Step 1: 写失败测试，锁定作用域、令牌和三个导航形态**

```ts
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("AI workspace has scoped tokens and no global body reset", async () => {
  const css = await read("src/styles/ai-workspace.css");
  assert.match(css, /\.ai-workspace\s*{/);
  assert.match(css, /--ai-bg:\s*#FAF9F6/i);
  assert.match(css, /--ai-accent:\s*#176B75/i);
  assert.match(css, /--ai-accent:\s*#12CCD8/i);
  assert.doesNotMatch(css, /(^|\n)\s*body\s*{/);
});

test("shell exposes desktop, rail and mobile navigation", async () => {
  const shell = await read("src/components/AiSectionShell.astro");
  const css = await read("src/styles/ai-workspace.css");
  assert.match(shell, /data-ai-desktop-nav/);
  assert.match(shell, /data-ai-rail-nav/);
  assert.match(shell, /data-ai-mobile-nav/);
  assert.match(shell, /data-ai-more-dialog/);
  assert.match(css, /@media \(min-width: 941px\)/);
  assert.match(css, /@media \(min-width: 700px\) and \(max-width: 940px\)/);
  assert.match(css, /@media \(max-width: 699px\)/);
});
```

- [ ] **Step 2: 运行测试确认 RED**

Run: `node --import tsx --test tests/ai-workspace-shell.test.ts`
Expected: FAIL，找不到 `src/styles/ai-workspace.css`。

- [ ] **Step 3: 创建共享令牌和基础样式**

`src/styles/ai-workspace.css` 先包含以下确定契约，再补卡片、时间线、筛选和状态样式：

```css
.ai-workspace {
  --ai-bg: #FAF9F6;
  --ai-surface: #FFFFFF;
  --ai-sidebar: #FDFDFB;
  --ai-text: #202A30;
  --ai-muted: #59656B;
  --ai-border: #DFE4E1;
  --ai-accent: #176B75;
  --ai-event: #B3402A;
  min-width: 0;
  color: var(--ai-text);
  background: var(--ai-bg);
  font-family: system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif;
}
.dark .ai-workspace {
  --ai-bg: #13191C;
  --ai-surface: #1A2226;
  --ai-sidebar: #1A2226;
  --ai-text: #E7ECEB;
  --ai-muted: #A9B6B4;
  --ai-border: #2C393D;
  --ai-accent: #12CCD8;
  --ai-event: #E7846C;
}
.ai-workspace :where(a, button, input, summary) { min-height: 44px; }
.ai-workspace :where(a, button, input, summary):focus-visible { outline: 2px solid var(--ai-accent); outline-offset: 2px; }
@media (min-width: 941px) { .ai-section-grid { grid-template-columns: 180px minmax(0, 1fr); } }
@media (min-width: 700px) and (max-width: 940px) { .ai-section-grid { grid-template-columns: 64px minmax(0, 1fr); } }
@media (max-width: 699px) { .ai-workspace { padding-bottom: calc(58px + env(safe-area-inset-bottom)); } }
@media (prefers-reduced-motion: reduce) { .ai-workspace *, .ai-workspace *::before, .ai-workspace *::after { transition: none !important; } }
```

在 `AiSectionShell.astro` frontmatter 引入 `@/styles/ai-workspace.css`，外壳添加 `ai-workspace`，同时保留 `ai-section-shell` 供旧测试定位。桌面、图标轨和手机底栏均调用同一个 `AiSectionNav`，以 `variant="desktop" | "rail" | "mobile"` 控制结构；`AiSectionNav` 只读取 `availableAiSectionItems()`，不复制导航数据。

手机底栏固定五项：`featured/all/digest/topics/starred`。其余项目放入原生 `<dialog data-ai-more-dialog>`，支持 `showModal()`、Escape、背景关闭和焦点返回；无 JS 时保留当前 `<details>` 折叠导航。

`AiPageHeader.astro` 使用明确 Props：

```astro
---
type Props = {
  title: string;
  description?: string;
  stats?: string;
  actionHref?: string;
  actionLabel?: string;
};
const { title, description, stats, actionHref, actionLabel } = Astro.props;
---
<header class="ai-page-header">
  <div><h1>{title}</h1>{description && <p>{description}</p>}</div>
  <div class="ai-page-header__aside">{stats && <span>{stats}</span>}{actionHref && <a href={actionHref}>{actionLabel}</a>}</div>
</header>
```

- [ ] **Step 4: 跑外壳和既有框架测试**

Run: `node --import tsx --test tests/ai-workspace-shell.test.ts tests/ai-section-framework.test.ts`
Expected: 全部 PASS；`BaseLayout` 仍只在 `^\/(en\/)?ai(\/|$)` 挂载外壳。

- [ ] **Step 5: Commit**

```bash
git add src/styles/ai-workspace.css src/components/AiSectionShell.astro src/components/AiSectionNav.astro src/components/AiPageHeader.astro tests/ai-workspace-shell.test.ts tests/ai-section-framework.test.ts
git commit -m "feat(ai): add responsive reading workspace shell"
```

## Task 2: 统一资讯时间线并重组首页、日报和主题页

**Files:**
- Create: `src/components/AiFeedItem.astro`
- Create: `src/components/AiFeedTimeline.astro`
- Create: `src/components/AiFeaturedPanel.astro`
- Modify: `src/components/AiItemList.astro`
- Modify: `src/pages/ai/index.astro`
- Modify: `src/pages/en/ai/index.astro`
- Modify: `src/pages/ai/topics.astro`
- Modify: `src/pages/en/ai/topics.astro`
- Modify: `src/pages/ai/digest/[...page].astro`
- Modify: `src/pages/en/ai/digest/[...page].astro`
- Modify: `src/pages/ai/topic/[slug].astro`
- Modify: `src/pages/en/ai/topic/[slug].astro`
- Modify: `src/pages/ai/entity/[slug].astro`
- Modify: `src/pages/en/ai/entity/[slug].astro`
- Test: `tests/ai-feed-components.test.ts`

- [ ] **Step 1: 写失败测试，锁定统一组件与首页顺序**

```ts
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("home, all-items and topics share one feed item component", async () => {
  for (const path of ["src/components/AiFeaturedPanel.astro", "src/components/AiItemList.astro"]) {
    const source = await read(path);
    assert.match(source, /import AiFeedItem from "@\/components\/AiFeedItem\.astro"/);
  }
  const home = await read("src/pages/ai/index.astro");
  assert.ok(home.indexOf("AiPageHeader") >= 0 && home.indexOf("AiPageHeader") < home.indexOf("AiFeaturedPanel"));
  assert.doesNotMatch(home, /三条学习路径/);
  const topics = await read("src/pages/ai/topics.astro");
  assert.match(topics, /三条学习路径/);
});

test("feed item keeps canonical id, language and bookmark contract", async () => {
  const item = await read("src/components/AiFeedItem.astro");
  assert.match(item, /data-id=\{item.id\}/);
  assert.match(item, /data-topic=\{item.topic\}/);
  assert.match(item, /AiBookmarkButton/);
  assert.match(item, /lang === "zh" \? item.t : \(item.tEn \?\? ""\)/);
});
```

- [ ] **Step 2: 运行确认 RED**

Run: `node --import tsx --test tests/ai-feed-components.test.ts`
Expected: FAIL，缺少 `AiFeedItem.astro` / `AiFeaturedPanel.astro`。

- [ ] **Step 3: 实现统一 SSR 条目和时间线**

`AiFeedItem.astro` 接受 `{ item, lang }`，输出稳定契约：

```astro
<li class="ai-feed-item" data-id={item.id} data-topic={item.topic} data-read="false">
  <div class="ai-feed-rail"><time datetime={item.d}>{item.d}</time><span aria-hidden="true" /></div>
  <article class="ai-feed-card">
    <div class="ai-feed-meta"><span class="ai-item-source">{item.s}</span>{item.band === "must" && <span>{lang === "zh" ? "精选" : "Featured"} · {item.score}</span>}<AiBookmarkButton lang={lang} /></div>
    <a class="ai-feed-title" href={item.u} target="_blank" rel="noopener noreferrer">{lang === "zh" ? item.t : (item.tEn ?? "")}</a>
    <div class="ai-feed-details"><time datetime={item.d}>{item.d}</time>{item.topic && <span>{item.topic}</span>}<a href={pathWithLang(`/ai/digest-${item.d}`, lang)}>{lang === "zh" ? "本期日报" : "Digest"}</a></div>
  </article>
</li>
```

过滤空英文标题的逻辑留在列表层。`AiFeedTimeline.astro` 按 `d` 分组，空列表不渲染；`AiItemList.astro` 保留原 Props 和截断说明，仅把条目渲染委托给 `AiFeedItem`，避免重复实现。

`AiFeaturedPanel.astro` 接收现有 `aiIndex`，本任务顺序为真实事件 → 近期必读 → 最新日报/编辑精选，Task 3 再把 `AiFilterBar` 接到事件之前。首页使用 `AiPageHeader`，移除三条学习路径及完整周报/原创/日报长列表；学习路径移动到 `topics.astro` 顶部。最新日报使用紧凑链接和真实封面缩略图，没有已加载图片时不输出大块空容器。

- [ ] **Step 4: 跑组件、AI 索引和路由测试**

Run: `node --import tsx --test tests/ai-feed-components.test.ts tests/ai-index.test.ts tests/ai-section-framework.test.ts`
Expected: 全部 PASS；精选算法、来源上限、英文标题过滤和路由不变。

- [ ] **Step 5: 构建并检查首页产物**

Run: `npm run build:ai-index && npm run build`
Expected: 构建成功；`dist/ai/index.html` 中近期必读在编辑入口之前，`dist/en/ai/index.html` 不含空标题链接。

- [ ] **Step 6: Commit**

```bash
git add src/components/AiFeedItem.astro src/components/AiFeedTimeline.astro src/components/AiFeaturedPanel.astro src/components/AiItemList.astro src/pages/ai src/pages/en/ai tests/ai-feed-components.test.ts
git commit -m "feat(ai): unify feed timeline and featured homepage"
```

## Task 3: 构建轻量检索索引与真实搜索/筛选

**Files:**
- Create: `src/lib/ai-feed-search.ts`
- Create: `src/lib/ai-feed-dom.ts`
- Create: `src/components/AiFilterBar.astro`
- Create: `src/entrypoints/ai-feed.ts`
- Create: `public/ai/feed-index.json`（生成物，不手编）
- Modify: `scripts/build-ai-index.ts`
- Modify: `src/components/AiFeaturedPanel.astro`
- Modify: `src/pages/ai/all/[...page].astro`
- Modify: `src/pages/en/ai/all/[...page].astro`
- Modify: `src/pages/ai/topic/[slug].astro`
- Modify: `src/pages/en/ai/topic/[slug].astro`
- Modify: `src/pages/ai/entity/[slug].astro`
- Modify: `src/pages/en/ai/entity/[slug].astro`
- Test: `tests/ai-feed-search.test.ts`
- Existing: `tests/ai-index.test.ts`

- [ ] **Step 1: 写纯筛选、URL 和索引失败测试**

```ts
import assert from "node:assert/strict";
import { filterFeedItems, normalizeFeedQuery, feedQueryString, type FeedRecord } from "../src/lib/ai-feed-search.ts";
const items: FeedRecord[] = [
  { id: "https://a", title: "Agent tooling", url: "https://a", source: "arxiv", date: "2026-12-31", topic: "agents", score: 80, band: "must", digest: "2026-12-31" },
  { id: "https://b", title: "Vision benchmark", titleEn: "Vision benchmark", url: "https://b", source: "qbitai", date: "2026-12-30", topic: "evaluation", score: 60, band: "worth", digest: "2026-12-30" },
];
const query = normalizeFeedQuery(new URLSearchParams("q=agent&topic=agents&source=arxiv"));
assert.deepEqual(filterFeedItems(items, query, new Set()).map(x => x.id), ["https://a"]);
assert.equal(feedQueryString(query), "q=agent&topic=agents&source=arxiv");
assert.equal(filterFeedItems(items, query, new Set(["https://a"])).length, 1);
assert.equal(filterFeedItems(items, { ...query, unreadOnly: true }, new Set(["https://a"])).length, 0);
assert.deepEqual(normalizeFeedQuery(new URLSearchParams("topic=unknown&source=unknown")), { q: "", topic: "", source: "unknown", unreadOnly: false });
```

索引测试读取 `public/ai/feed-index.json`，断言 `version === 1`、条目 ID 唯一、无 `generatedAt`、URL 为 http(s)、首屏 Astro 页面没有引用该 JSON 的 `<script>` 或 `<link>`。

- [ ] **Step 2: 运行确认 RED**

Run: `node --import tsx --test tests/ai-feed-search.test.ts`
Expected: FAIL，`ai-feed-search.ts` 或生成索引不存在。

- [ ] **Step 3: 实现纯检索助手与确定性索引**

`src/lib/ai-feed-search.ts` 使用以下统一类型和规则：

```ts
export type FeedRecord = {
  id: string; title: string; titleEn?: string; url: string;
  source: string; date: string; topic: string; score: number;
  band: string; digest: string; summary?: string; summaryEn?: string;
};
export type FeedQuery = { q: string; topic: string; source: string; unreadOnly: boolean };
const clean = (v: string | null) => (v ?? "").trim().slice(0, 120);
export function normalizeFeedQuery(params: URLSearchParams): FeedQuery {
  const allowedTopics = new Set(["foundation", "reasoning", "multimodal", "agents", "evaluation", "safety", "opensource", "industry", "infra"]);
  const topic = clean(params.get("topic"));
  return { q: clean(params.get("q")), topic: allowedTopics.has(topic) ? topic : "", source: clean(params.get("source")), unreadOnly: params.get("unread") === "1" };
}
export function filterFeedItems(items: readonly FeedRecord[], query: FeedQuery, readIds: ReadonlySet<string>): FeedRecord[] {
  const needle = query.q.toLocaleLowerCase();
  return items.filter(item => {
    if (query.topic && item.topic !== query.topic) return false;
    if (query.source && item.source !== query.source) return false;
    if (query.unreadOnly && readIds.has(item.id)) return false;
    if (!needle) return true;
    return [item.title, item.titleEn, item.summary, item.summaryEn, item.source, item.topic].filter(Boolean).join(" ").toLocaleLowerCase().includes(needle);
  });
}
export function feedQueryString(query: FeedQuery): string {
  const p = new URLSearchParams();
  if (query.q) p.set("q", query.q);
  if (query.topic) p.set("topic", query.topic);
  if (query.source) p.set("source", query.source);
  if (query.unreadOnly) p.set("unread", "1");
  return p.toString();
}
```

`build-ai-index.ts` 复用现有 canonical 去重结果，将 `t/tEn/u/s/d/topic/score/band/digest` 映射为上述字段，写入 `public/ai/feed-index.json`：先 `mkdir(..., {recursive:true})`，再 `JSON.stringify({version:1, items}, null, 2) + "\n"`。没有摘要字段时不虚构。

- [ ] **Step 4: 实现按需加载和动态结果**

`AiFilterBar.astro` 输出真实主题 select、来源 select、搜索 input、只看未读 checkbox 和状态区。控件初始 `hidden`，`ai-feed.ts` 成功后显示；无 JS 时原 SSR 列表和分页仍可读。

`ai-feed.ts`：

- 只在 `[data-ai-feed]` 挂载；
- 第一次输入/筛选时 `fetch("/ai/feed-index.json")`，不在首屏预加载；
- 使用 `normalizeFeedQuery` / `filterFeedItems`，首批 48 条，点击“加载更多”每次增加 48；
- 使用 `ai-feed-dom.ts` 的 `createFeedItem` 创建与 SSR 相同的 `li[data-id][data-topic]`、`.ai-item-source`、`time`、标题链接和 `[data-ai-bookmark]`；
- 所有文本通过 `textContent` 写入，外部链接加 `target="_blank" rel="noopener noreferrer"`；
- 用 `history.replaceState` 写入 `feedQueryString`，加载失败和无结果写入 `[data-ai-feed-status]`；
- 每次重绘后触发 `document.dispatchEvent(new CustomEvent("ai:feed-rendered"))`，供收藏和已读同步；
- `/` 仅在非输入控件焦点时聚焦搜索，Escape 关闭手机筛选对话框。

- [ ] **Step 5: 跑检索、索引与既有测试**

Run: `npm run build:ai-index && node --import tsx --test tests/ai-feed-search.test.ts tests/ai-index.test.ts`
Expected: 全部 PASS；`public/ai/feed-index.json` 被 Astro 构建复制到 `dist/ai/feed-index.json`，首屏 HTML 不预加载它。

- [ ] **Step 6: Commit**

```bash
git add scripts/build-ai-index.ts public/ai/feed-index.json src/lib/ai-feed-search.ts src/lib/ai-feed-dom.ts src/components/AiFilterBar.astro src/entrypoints/ai-feed.ts src/components/AiFeaturedPanel.astro src/pages/ai src/pages/en/ai tests/ai-feed-search.test.ts tests/ai-index.test.ts
git commit -m "feat(ai): add lazy feed search and filters"
```

## Task 4: 已读状态与动态收藏/收藏页统一

**Files:**
- Create: `src/lib/ai-read-store.ts`
- Modify: `src/entrypoints/ai-feed.ts`
- Modify: `src/entrypoints/ai-bookmarks.ts`
- Modify: `src/lib/ai-feed-dom.ts`
- Modify: `src/pages/ai/starred.astro`
- Modify: `src/pages/en/ai/starred.astro`
- Test: `tests/ai-read-store.test.ts`
- Existing: `tests/ai-bookmarks.test.ts`
- Existing: `tests/ai-bookmark-transfer.test.ts`

- [ ] **Step 1: 写已读与动态收藏失败测试**

```ts
import assert from "node:assert/strict";
import { normalizeReadIds, markRead, MAX_READ_ITEMS } from "../src/lib/ai-read-store.ts";
assert.deepEqual(normalizeReadIds({ version: 1, ids: ["a", "a", 3, "b"] }), ["a", "b"]);
assert.deepEqual(normalizeReadIds(null), []);
assert.deepEqual(markRead(["a"], "a"), ["a"]);
assert.deepEqual(markRead(["a", "b"], "a"), ["b", "a"]);
assert.ok(markRead(Array.from({ length: MAX_READ_ITEMS + 1 }, (_, i) => `id-${i}`), "new").length <= MAX_READ_ITEMS);
```

收藏测试在 mount 后新增一个搜索结果 `li[data-id]`，触发 `ai:feed-rendered`，断言按钮可同步并可收藏；重复 mount 不重复添加事件监听。

- [ ] **Step 2: 运行确认 RED**

Run: `node --import tsx --test tests/ai-read-store.test.ts tests/ai-bookmarks.test.ts`
Expected: FAIL，已读模块不存在；动态插入按钮不工作。

- [ ] **Step 3: 实现有界已读存储**

```ts
export const MAX_READ_ITEMS = 2000;
export function normalizeReadIds(raw: unknown): string[] {
  if (typeof raw !== "object" || raw === null) return [];
  const ids = (raw as { version?: unknown; ids?: unknown });
  if (ids.version !== 1 || !Array.isArray(ids.ids)) return [];
  const seen = new Set<string>();
  for (const value of ids.ids) if (typeof value === "string" && value.trim()) seen.add(value.trim());
  return [...seen].slice(-MAX_READ_ITEMS);
}
export function markRead(ids: readonly string[], id: string): string[] {
  const clean = id.trim();
  if (!clean) return normalizeReadIds({ version: 1, ids });
  return normalizeReadIds({ version: 1, ids: [...ids.filter(x => x !== clean), clean] });
}
```

浏览器 key 为 `zoro:ai-read:v1`。`ai-feed.ts` 读取失败时退化为内存 Set 并显示“仅本次会话有效”；点击原文调用 `markRead`，同步 `li[data-read="true"]`，已读只降权，不因进入视口自动标记。

- [ ] **Step 4: 把收藏改为动态条目可用**

`ai-bookmarks.ts`：

- `syncButtons()` 每次重新查询 `[data-ai-bookmark]`，不缓存首次按钮数组；
- 将每个按钮的独立 click listener 改为一个 document 级事件委托，仍从最近的 `li[data-id]` 提取 canonical ID、标题、URL、来源、日期和主题；
- 监听 `ai:feed-rendered` 调用 `syncButtons()`；
- 保留现有导入导出、容量、清空、焦点恢复和异常恢复；
- 收藏页渲染复用 `createFeedItem`，并附加“移除”按钮，避免与普通资讯条目样式再次分裂。

- [ ] **Step 5: 跑已读、收藏与检索测试**

Run: `node --import tsx --test tests/ai-read-store.test.ts tests/ai-bookmarks.test.ts tests/ai-bookmark-transfer.test.ts tests/ai-feed-search.test.ts`
Expected: 全部 PASS；动态搜索结果和 SSR 条目都可收藏，已读容量为 2000。

- [ ] **Step 6: Commit**

```bash
git add src/lib/ai-read-store.ts src/lib/ai-feed-dom.ts src/entrypoints/ai-feed.ts src/entrypoints/ai-bookmarks.ts src/pages/ai/starred.astro src/pages/en/ai/starred.astro tests/ai-read-store.test.ts tests/ai-bookmarks.test.ts
git commit -m "feat(ai): add read state and dynamic bookmark support"
```

## Task 5: 统一模型、额度、事件、收藏与说明页

**Files:**
- Modify: `src/components/AiModelCatalog.astro`
- Modify: `src/components/AiModelBenchmarks.astro`
- Modify: `src/components/AiFreeResources.astro`
- Modify: `src/components/AiEventList.astro`
- Modify: `src/components/AiBookmarkTransferControls.astro`
- Modify: `src/pages/ai/models.astro`
- Modify: `src/pages/ai/free.astro`
- Modify: `src/pages/ai/events.astro`
- Modify: `src/pages/ai/agent.astro`
- Modify: `src/pages/ai/about.astro`
- Modify: `src/pages/ai/more.astro`
- Modify: `src/pages/en/ai/models.astro`
- Modify: `src/pages/en/ai/free.astro`
- Modify: `src/pages/en/ai/events.astro`
- Modify: `src/pages/en/ai/agent.astro`
- Modify: `src/pages/en/ai/about.astro`
- Modify: `src/pages/en/ai/more.astro`
- Modify: `src/pages/ai/[slug].astro`
- Modify: `src/pages/en/ai/[slug].astro`
- Modify: `src/styles/ai-workspace.css`
- Existing: `tests/ai-resource-pages.test.ts`
- Existing: `tests/ai-info-pages.test.ts`
- Existing: `tests/ai-section-framework.test.ts`

- [ ] **Step 1: 扩展失败测试，锁定统一页头和真实数据保留**

```ts
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

for (const path of ["src/pages/ai/models.astro", "src/pages/ai/free.astro", "src/pages/ai/events.astro", "src/pages/ai/agent.astro", "src/pages/ai/about.astro", "src/pages/ai/more.astro"]) {
  const source = await read(path);
  assert.match(source, /AiPageHeader/);
  assert.doesNotMatch(source, /text-5xl sm:text-6xl/);
}
const events = await read("src/components/AiEventList.astro");
assert.match(events, /非独立求证|not independently verified/i);
assert.match(events, /ai-data-card/);
const models = await read("src/components/AiModelCatalog.astro");
assert.match(models, /ai-data-card/);
assert.match(models, /tabindex="0"/);
```

- [ ] **Step 2: 运行确认 RED**

Run: `node --import tsx --test tests/ai-resource-pages.test.ts tests/ai-info-pages.test.ts tests/ai-section-framework.test.ts`
Expected: 新契约断言 FAIL，现有数据测试仍运行。

- [ ] **Step 3: 统一页面外壳与数据卡**

各路由使用 `AiPageHeader`，说明和统计放在页头，正文使用 `ai-data-card`、`ai-data-grid`、`ai-document`。模型价格表保留 `tabindex="0"` 和 region 标签；事件继续显示非独立求证、来源和首末收录；免费额度继续使用核验日期和真实规则；说明页代码块和目录纳入 `ai-document`。

`[slug].astro` 只改外壳标题和元信息，不改 MDX 正文、文章路由、翻译入口和文章内容。英文镜像使用相同组件，不回退中文标题。

- [ ] **Step 4: 跑资源、信息页和框架测试**

Run: `node --import tsx --test tests/ai-resource-pages.test.ts tests/ai-info-pages.test.ts tests/ai-section-framework.test.ts tests/ai-limit-rules.test.ts tests/ai-events.test.ts`
Expected: 全部 PASS；数据 schema、核验状态和路由可用性不变。

- [ ] **Step 5: Commit**

```bash
git add src/components/AiModelCatalog.astro src/components/AiModelBenchmarks.astro src/components/AiFreeResources.astro src/components/AiEventList.astro src/components/AiBookmarkTransferControls.astro src/pages/ai src/pages/en/ai src/styles/ai-workspace.css tests/ai-resource-pages.test.ts tests/ai-info-pages.test.ts tests/ai-section-framework.test.ts
git commit -m "feat(ai): unify resource and document pages"
```

## Task 6: 浏览器验收、独立审查、完整门禁与发布

**Files:**
- Create: `scripts/verify-ai-workspace.mjs`
- Modify: `docs/operations.md`
- Modify: `docs/architecture.md`
- Create: `/tmp/ai-workspace-{before,after}/`（截图，不入库）

- [ ] **Step 1: 写浏览器验证脚本**

脚本使用现有 Playwright 和系统 Chrome，读取 `BASE_URL`（默认 `http://127.0.0.1:4321`），对 `/ai/`、`/ai/all/`、`/ai/topics/`、`/ai/models/`、`/ai/events/`、`/ai/starred/`、`/en/ai/` 检查：

```js
for (const viewport of [{width:1280,height:900},{width:768,height:1024},{width:390,height:844}]) {
  await page.setViewportSize(viewport);
  await page.goto(`${base}/ai/`, {waitUntil:"networkidle"});
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({path:`/tmp/ai-workspace-after/home-${viewport.width}.png`, fullPage:true});
}
await page.getByRole("textbox", {name:/搜索|Search/}).fill("Agent");
await expect(page.locator("[data-ai-feed-status]")).not.toHaveText("");
await page.locator(".ai-feed-item a.ai-feed-title").first().click();
assert.ok(await page.evaluate(() => JSON.parse(localStorage.getItem("zoro:ai-read:v1") || "{}").version === 1));
```

脚本另外覆盖：主题筛选、URL 参数恢复、无结果、加载更多、动态收藏、刷新持久化、损坏存储、深色主题、no-JS、200% 缩放、Escape/焦点返回和英文标题。搜索失败通过 Playwright route 让 `feed-index.json` 返回 500，必须出现可理解的失败状态，原 SSR 列表仍可点击。

- [ ] **Step 2: 本地预览并跑浏览器验证**

Run: `npm run build && npm run preview -- --host 127.0.0.1`
Run: `BASE_URL=http://127.0.0.1:4321 node scripts/verify-ai-workspace.mjs`
Expected: 三种宽度、深浅主题、搜索/筛选/已读/收藏/no-JS 全部 PASS，截图写入 `/tmp/ai-workspace-after/`。

- [ ] **Step 3: 独立审查并修正发现**

委派两个只读审查：一个检查数据/交互/无障碍，另一个检查组件重复、响应式和样式作用域。Critical/Important 必须修复并补回归测试，再重新运行 Task 1–5 相关测试。

- [ ] **Step 4: 更新文档并跑完整门禁**

`docs/operations.md` 记录轻量索引、已读存储 key、按需加载和验证命令；`docs/architecture.md` 记录共享工作台与组件边界。

Run: `npm run gate`
Expected: exit 0；不关闭现有检查，不提高 baseline，不忽略生成文件漂移。

- [ ] **Step 5: 发布并验证生产**

```bash
git fetch origin main
git rebase origin/main
git push origin HEAD:main
```

- 从公开 Checks/Actions HTML 找到对应 Build & Deploy，等待 Success；Cancelled 后验收包含本次修复的最新成功提交；
- 读取 `https://www.zorotreeking.online/deploy-meta.json`，确认生产 SHA 包含本次修复；
- 对生产运行 `BASE_URL=https://www.zorotreeking.online node scripts/verify-ai-workspace.mjs`；
- 最终报告实际门禁、Action URL、生产 SHA、关键截图和任何遗留限制。
