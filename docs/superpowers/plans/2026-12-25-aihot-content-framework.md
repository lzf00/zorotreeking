# AIHOT 化内容框架第一阶段 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在保留现有日报与 Astro 静态发布架构的前提下，交付 AI 页内侧栏、全局去重动态流、主题目录、本地收藏、Agent/关于/更多及中英页面。

**Architecture:** `BaseLayout` 仅对 AI 路由挂载共享外壳，所有既有 AI 页面自动获得桌面侧栏和手机折叠导航。构建期给条目增加 canonical `id`，页面只读 JSON；收藏用原生 TypeScript + localStorage，无后端、无 React、无 AIHOT 数据或品牌资产。

**Tech Stack:** Astro、TypeScript、Node `node:test`、JSON 构建索引、vanilla TS localStorage、Python Playwright + 系统 Chrome。

---

### Task 1: 用 TDD 建立 canonical ID 与全部动态选择器

**Files:**
- Modify: `scripts/build-ai-index.ts:40-59,180-193`
- Modify: `src/lib/ai-archive.ts`
- Create: `tests/ai-all-items.test.ts`
- Modify: `tests/ai-index.test.ts`

- [ ] **Step 1: 写选择器和 ID 的失败测试**

Create `tests/ai-all-items.test.ts`：

```ts
import assert from "node:assert/strict";
import test from "node:test";
import { getAllAiItems, selectAllAiItems, type AiArchive, type ArchiveItem } from "../src/lib/ai-archive";

const item = (id: string, score: number, d: string, topic = "agents", tEn?: string): ArchiveItem => ({
  id, u: `${id}?utm=copy`, t: `标题-${id}`, tEn, s: "arxiv", topic, score, band: "ref", d, e: [],
});
const archive: AiArchive = {
  meta: { items: 4, entities: 0, minEntityMentions: 8 }, topicsMeta: [], entitiesMeta: [],
  topics: {
    agents: [item("https://example.com/a", 50, "2026-01-02", "agents", "A"), item("https://example.com/b", 90, "2026-01-03")],
    foundation: [item("https://example.com/a", 80, "2026-01-04", "foundation", "A newer"), item("https://example.com/c", 70, "2026-01-01", "foundation", "C")],
  },
  entities: { openai: [item("https://example.com/a", 99, "2026-01-05", "agents", "duplicate entity")],
};

test("全部动态跨主题按 id 去重，保留高分/最新并忽略实体副本", () => {
  const all = selectAllAiItems(archive, "zh");
  assert.deepEqual(all.map((entry) => entry.id), ["https://example.com/a", "https://example.com/b", "https://example.com/c"]);
  assert.equal(all[0]?.score, 80);
  assert.equal(all[0]?.d, "2026-01-04");
});

test("英文只显示有英文标题的条目，原始收录与动态数分开", () => {
  const all = selectAllAiItems(archive, "en");
  assert.deepEqual(all.map((entry) => entry.id), ["https://example.com/a", "https://example.com/c"]);
  assert.notEqual(all.length, archive.meta.items);
});

test("实际 JSON 的 ID 唯一且与原文 URL 分离", () => {
  const all = getAllAiItems("zh");
  assert.ok(all.length > 0);
  assert.equal(new Set(all.map((entry) => entry.id)).size, all.length);
  assert.ok(all.every((entry) => entry.id.startsWith("https://") || entry.id.startsWith("http://"));
});
```

在 `tests/ai-index.test.ts` 的“构建产物 ai-index.json 与内容对得上”测试中加入：

```ts
for (const topic of raw.topics) {
  for (const entry of topic.latest) assert.ok(entry.id?.startsWith("http"), `${entry.u} 缺 canonical id`);
}
for (const pick of raw.picks) assert.ok(pick.id?.startsWith("http"), `${pick.u} 缺 canonical id`);
```

- [ ] **Step 2: 观察 RED**

Run: `node --import tsx --test tests/ai-all-items.test.ts tests/ai-index.test.ts`
Expected: FAIL，`selectAllAiItems` 尚未导出，现有 JSON 条目尚无 `id`。

- [ ] **Step 3: 生成 ID 并实现只读选择器**

在 `scripts/build-ai-index.ts` 的 `IndexItem` 中给 `d` 前增加 `id: string`。在生成每个条目的对象字面量中、`d` 字段前加入：

```ts
id: canonicalUrl(item.u),
```

在 `src/lib/ai-archive.ts` 的 `ArchiveItem` 中同样加入 `id: string`，并追加：

```ts
import type { Lang } from "@/i18n/ui";

export function selectAllAiItems(source: AiArchive, lang: Lang): ArchiveItem[] {
  const best = new Map<string, ArchiveItem>();
  for (const item of Object.values(source.topics).flat()) {
    if (lang === "en" && !(item.tEn ?? "").trim()) continue;
    const previous = best.get(item.id);
    if (!previous || item.score > previous.score || (item.score === previous.score && item.d > previous.d)) {
      best.set(item.id, item);
    }
  }
  return [...best.values()].sort((a, b) =>
    b.d.localeCompare(a.d) || b.score - a.score || a.id.localeCompare(b.id),
  );
}

export function getAllAiItems(lang: Lang): ArchiveItem[] {
  return selectAllAiItems(aiArchive, lang);
}
```

Run: `npm run build:ai-index`
Expected: `ai-index.json` 与 `ai-archive.json` 重新生成且原有 meta 语义不变。

- [ ] **Step 4: 观察 GREEN**

Run: `node --import tsx --test tests/ai-all-items.test.ts tests/ai-index.test.ts`
Expected: 全部通过。

- [ ] **Step 5: 提交数据层**

```bash
git add scripts/build-ai-index.ts src/lib/ai-archive.ts src/data/ai-index.json src/data/ai-archive.json tests/ai-all-items.test.ts tests/ai-index.test.ts
git commit -m "feat(ai): 为全部动态建立 canonical 条目键" -m "统一精选、归档和后续收藏的 ID，避免跨主题重复项和各自去重规则分叉。"
```

### Task 2: 用 TDD 接入共享侧栏与独立主题目录

**Files:**
- Create: `src/components/AiSectionNav.astro`
- Create: `src/components/AiSectionShell.astro`
- Create: `src/components/AiTopicDirectory.astro`
- Create: `src/pages/ai/topics.astro`
- Create: `src/pages/en/ai/topics.astro`
- Modify: `src/layouts/BaseLayout.astro:1-15,350-365`
- Modify: `src/components/AiLearningPanel.astro`
- Modify: `tests/ai-learning-panel-weight.test.ts`
- Create: `tests/ai-section-framework.test.ts`

- [ ] **Step 1: 写共享外壳和主题目录的失败测试**

Create `tests/ai-section-framework.test.ts`：

```ts
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("BaseLayout 只在 AI 路由挂载共享外壳", async () => {
  const layout = await read("src/layouts/BaseLayout.astro");
  assert.match(layout, /AiSectionShell/);
  assert.ok(layout.includes('^\\/(en\\/)?ai(\\/|$)'));
});
test("主题目录与精选页不重复渲染", async () => {
  const directory = await read("src/components/AiTopicDirectory.astro");
  const panel = await read("src/components/AiLearningPanel.astro");
  const topics = await read("src/pages/ai/topics.astro");
  assert.match(directory, /id="ai-storylines"/);
  assert.match(directory, /id={`topic-\${topic.slug}`}/);
  assert.doesNotMatch(panel, /AiTopicDirectory|id="ai-storylines"/);
  assert.match(topics, /AiTopicDirectory/);
});
```

把 `tests/ai-learning-panel-weight.test.ts` 的目标文件从 `AiLearningPanel.astro` 改为 `AiTopicDirectory.astro`，保留 `#ai-storylines` 和共享 `@apply` 断言。

- [ ] **Step 2: 观察 RED**

Run: `node --import tsx --test tests/ai-section-framework.test.ts tests/ai-learning-panel-weight.test.ts`
Expected: 文件或断言缺失，测试失败。

- [ ] **Step 3: 实现导航和外壳**

`AiSectionNav.astro` 使用 `Astro.url.pathname` 计算当前项，输出两个语义导航分组：

```astro
---
import { pathWithLang, getLangFromUrl } from "@/i18n/ui";
const lang = getLangFromUrl(Astro.url);
const path = Astro.url.pathname.replace(/^\/en(?=\/)/, "").replace(/\/$/, "") || "/";
const items = [
  ["精选", "Featured", "/ai", (p: string) => p === "/ai"],
  ["全部 AI 动态", "All AI updates", "/ai/all", (p: string) => p.startsWith("/ai/all")],
  ["AI 日报", "Daily", "/ai/digest", (p: string) => p.startsWith("/ai/digest")],
  ["主题", "Topics", "/ai/topics", (p: string) => p.startsWith("/ai/topics") || p.startsWith("/ai/topic/") || p.startsWith("/ai/entity/")],
  ["收藏", "Starred", "/ai/starred", (p: string) => p.startsWith("/ai/starred")],
] as const;
---
<nav aria-label={lang === "zh" ? "AI 学习板块" : "AI learning section"} class="ai-section-nav">
  <strong>{lang === "zh" ? "内容" : "Content"}</strong>
  <ul>{items.map(([zh, en, href, active]) => <li><a href={pathWithLang(href, lang)} aria-current={active(path) ? "page" : undefined}>{lang === "zh" ? zh : en}</a></li>)}</ul>
  <strong>{lang === "zh" ? "工具与说明" : "Tools & notes"}</strong>
  <ul>
    <li><a href={pathWithLang("/ai/agent", lang)} aria-current={path.startsWith("/ai/agent") ? "page" : undefined}>{lang === "zh" ? "Agent 接入" : "Agent access"}</a></li>
    <li><a href={pathWithLang("/ai/about", lang)} aria-current={path.startsWith("/ai/about") ? "page" : undefined}>{lang === "zh" ? "关于" : "About"}</a></li>
    <li><a href={pathWithLang("/changelog", lang)}>{lang === "zh" ? "更新日志" : "Changelog"}</a></li>
    <li><a href={pathWithLang("/ai/more", lang)} aria-current={path.startsWith("/ai/more") ? "page" : undefined}>{lang === "zh" ? "更多" : "More"}</a></li>
  </ul>
</nav>
```

`AiSectionShell.astro` 提供桌面 `aside`、手机 `<details>/<summary>` 和 `<slot />`。手机导航原生可展开，增强脚本只在对应 details 上处理 Escape/外部点击；所有目标至少 44px，内容列使用 `min-width:0`，桌面约 220px 侧栏。

结构固定为：

```astro
<div class="ai-section-shell">
  <details class="ai-section-mobile">
    <summary>AI 学习 · 板块导航</summary>
    <AiSectionNav />
  </details>
  <div class="ai-section-grid">
    <aside class="ai-section-sidebar"><AiSectionNav /></aside>
    <div class="ai-section-content"><slot /></div>
  </div>
</div>
```

手机 summary 的当前项文字从 `Astro.url.pathname` 计算，不能只写死“精选”。样式只在 lg 断点切换显示，不给桌面和手机导航生成重复 ID。

`BaseLayout.astro` 顶部导入 `AiSectionShell`，计算：

```ts
const isAiSection = /^\/(en\/)?ai(\/|$)/.test(Astro.url.pathname);
```

把现有 `<slot />` 替换为：

```astro
{isAiSection ? <AiSectionShell><slot /></AiSectionShell> : <slot />}
```

- [ ] **Step 4: 抽取主题目录，精选只保留路径和必读**

把 `AiLearningPanel.astro` 第 84–151 行的主题矩阵与话题线完整移动到新 `AiTopicDirectory.astro`，同时移动 `TOPIC_EMOJI`、`entities` 和 `#ai-storylines` 样式。学习路径的主题锚点改为：

```ts
pathWithLang(`/ai/topics`, lang) + `#topic-${step}`
```

`AiLearningPanel.astro` 保留路径、必读、现有评分说明，不再渲染主题矩阵或话题线。`topics.astro` 与英文镜像只负责标题、描述和 `<AiTopicDirectory lang={lang} />`。

- [ ] **Step 5: 观察 GREEN 并提交**

Run: `node --import tsx --test tests/ai-section-framework.test.ts tests/ai-learning-panel-weight.test.ts tests/ai-index.test.ts && npm run check`
Expected: 全部通过、0 errors。

```bash
git add src/components/AiSectionNav.astro src/components/AiSectionShell.astro src/components/AiTopicDirectory.astro src/components/AiLearningPanel.astro src/layouts/BaseLayout.astro src/pages/ai/topics.astro src/pages/en/ai/topics.astro tests/ai-section-framework.test.ts tests/ai-learning-panel-weight.test.ts
git commit -m "feat(ai): 建立板块侧栏和独立主题目录" -m "由 BaseLayout 统一挂载，避免逐篇修改日报；精选与主题目录各自承担单一职责。"
```

### Task 3: 用 TDD 实现全部动态分页与中英路由

**Files:**
- Create: `src/pages/ai/all/[...page].astro`
- Create: `src/pages/en/ai/all/[...page].astro`
- Modify: `src/lib/sitemap.ts`
- Modify: `src/pages/sitemap.xml.ts`
- Modify: `src/i18n/ui.ts:123-168`
- Modify: `src/components/AiItemList.astro`
- Create: `tests/ai-all-page.test.ts`

- [ ] **Step 1: 写路由与 sitemap 的失败测试**

Create `tests/ai-all-page.test.ts`：

```ts
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("全部动态有中英分页、去重计数和发布注册", async () => {
  const zh = await read("src/pages/ai/all/[...page].astro");
  const en = await read("src/pages/en/ai/all/[...page].astro");
  const sitemap = await read("src/lib/sitemap.ts");
  const i18n = await read("src/i18n/ui.ts");
  for (const source of [zh, en]) {
    assert.match(source, /getAllAiItems/);
    assert.match(source, /pageSize:\s*48/);
    assert.match(source, /AiItemList/);
    assert.match(source, /page\.currentPage/);
  }
  for (const path of ["/ai/all", "/ai/topics", "/ai/starred", "/ai/agent", "/ai/about", "/ai/more"]) {
    assert.ok(sitemap.includes(`"${path}"`), `sitemap 缺 ${path}`);
    assert.ok(i18n.includes(`"${path}"`), `i18n 缺 ${path}`);
  }
  assert.ok(i18n.includes('/^\\/ai\\/all\\/\\d+$/'));
});
```

- [ ] **Step 2: 观察 RED**

Run: `node --import tsx --test tests/ai-all-page.test.ts`
Expected: 新路由和注册缺失。

- [ ] **Step 3: 实现分页页面**

两个页面均使用 `getAllAiItems(lang)`，在 `getStaticPaths` 中 `paginate(items, { pageSize: 48 })`，`AiItemList` 只渲染 `page.data`。标题分别使用“全部 AI 动态 / All AI updates”，描述明确“canonical 去重后的 N 条，不是原始收录数”。

分页要求：

- `pagefindIgnore={pageNumber > 1}`；
- `page.url.prev` / `page.url.next` 保留 rel 和尾斜杠；
- 对端页数 `pageCount(otherItems.length, 48) >= pageNumber` 时才给同页码语言链接；
- 不在页面或浏览器加载完整归档做筛选。

在 `src/lib/sitemap.ts` 与 `TRANSLATED_STATIC_PATHS` 注册全部静态新路由；`hasAlternateLanguagePath` 另允许 `/ai/all/<数字>`。

`sitemap.xml.ts` 使用 `pagePaths("/ai/all", getAllAiItems("zh").length, 48)` 和英文对端注册全部分页，lastmod 取该语言最新条目日期。

- [ ] **Step 4: 给条目列表加收藏按钮位置**

`AiItemList` 的 `Item` 增加 `id: string`，为后续共享 `AiBookmarkButton` 预留右侧操作区，不改变 `u` 原文链接和英文过滤。

- [ ] **Step 5: 观察 GREEN 并提交**

Run: `node --import tsx --test tests/ai-all-page.test.ts tests/ai-all-items.test.ts tests/site-utils.test.ts && npm run check`
Expected: 全部通过。

```bash
git add src/pages/ai/all src/pages/en/ai/all src/lib/sitemap.ts src/pages/sitemap.xml.ts src/i18n/ui.ts src/components/AiItemList.astro tests/ai-all-page.test.ts
git commit -m "feat(ai): 增加全局去重动态时间流" -m "逐条动态与日报期归档分离，48条分页和中英同页码互链避免超重与语义混用。"
```

### Task 4: 用 TDD 实现本地收藏与收藏页

**Files:**
- Create: `src/components/AiBookmarkButton.astro`
- Create: `src/entrypoints/ai-bookmarks.ts`
- Create: `src/pages/ai/starred.astro`
- Create: `src/pages/en/ai/starred.astro`
- Modify: `src/components/AiItemList.astro`
- Modify: `src/components/AiLearningPanel.astro`
- Modify: `src/components/AiSectionShell.astro`
- Create: `tests/ai-bookmarks.test.ts`

- [ ] **Step 1: 写收藏数据规则失败测试**

Create `tests/ai-bookmarks.test.ts`：

```ts
import assert from "node:assert/strict";
import test from "node:test";
import { normalizeBookmarks, toggleBookmark, MAX_BOOKMARKS, type Bookmark } from "../src/entrypoints/ai-bookmarks";

const item: Bookmark = { id: "https://example.com/a", title: "A", url: "https://example.com/a", source: "arxiv", date: "2026-01-01", savedAt: "2026-01-02T00:00:00.000Z" };

test("收藏按 id 去重并按 savedAt 排序", () => {
  assert.deepEqual(normalizeBookmarks({ version: 1, items: [item, item] }).length, 1);
  assert.equal(toggleBookmark([], item).length, 1);
  assert.equal(toggleBookmark([item], item).length, 0);
});

test("损坏存储、非法 URL、错误版本和超量均被限制", () => {
  assert.deepEqual(normalizeBookmarks(null), []);
  assert.deepEqual(normalizeBookmarks({ version: 2, items: [item] }), []);
  assert.deepEqual(normalizeBookmarks({ version: 1, items: [{ ...item, url: "javascript:alert(1)" }] }), []);
  const many = Array.from({ length: MAX_BOOKMARKS + 5 }, (_, i) => ({ ...item, id: `https://e/${i}`, url: `https://e/${i}`, savedAt: new Date(i * 1000).toISOString() }));
  assert.equal(normalizeBookmarks({ version: 1, items: many }).length, MAX_BOOKMARKS);
  assert.equal(toggleBookmark(many, { ...item, id: "https://new", url: "https://new" }).length, MAX_BOOKMARKS);
});
```

- [ ] **Step 2: 观察 RED**

Run: `node --import tsx --test tests/ai-bookmarks.test.ts`
Expected: `normalizeBookmarks` / `toggleBookmark` 尚不存在。

- [ ] **Step 3: 实现纯存储函数**

`ai-bookmarks.ts` 导出 `Bookmark`、`MAX_BOOKMARKS = 200`、`normalizeBookmarks(raw)` 和 `toggleBookmark(items, item)`。

`normalizeBookmarks` 必须：拒绝错误版本和非数组；过滤空 id/title/source/date/savedAt、非法 http(s) URL、非法时间；按 id 去重，按 savedAt 降序，最多 200 条。`toggleBookmark` 已有 ID 则移除，否则添加并同样限制 200 条，不改变原数组。

- [ ] **Step 4: 实现共享按钮与挂载逻辑**

`AiBookmarkButton.astro` 输出默认 `hidden` 的 button，携带 `data-ai-bookmark`、`data-id`、`data-title`、`data-url`、`data-source`、`data-date`、`data-topic`、`aria-pressed="false"` 和“收藏”文本。Astro 负责 HTML 转义。

`mountAiBookmarks()` 在 `AiSectionShell` 中调用：

- 读取 `zoro:ai-bookmarks:v1`，损坏时回退为空并显示非阻断提示；
- 写入失败时保留内存态并提示“仅本次会话有效”；
- 成功后显示按钮，使用 `aria-pressed` 和文本同步状态；
- 点击用 canonical ID toggle，savedAt 使用 ISO 时间；
- `/ai/starred/` 用 DOM API 和 `textContent` 渲染，不使用 innerHTML；链接保留 `target="_blank" rel="noopener noreferrer"`；
- 支持移除和带确认文案的清空。

`AiItemList` 和本周精选使用共享按钮，原链接不变。

- [ ] **Step 5: 实现中英收藏页并观察 GREEN**

`starred.astro` 与英文镜像包含 `data-bookmark-list/count/empty/clear/storage-warning`，no-JS 时解释限制并链接全部动态。`AiSectionShell` 只挂载一次 `mountAiBookmarks()`。

Run: `node --import tsx --test tests/ai-bookmarks.test.ts tests/ai-section-framework.test.ts && npm run check`
Expected: 全部通过。

- [ ] **Step 6: 提交收藏功能**

```bash
git add src/components/AiBookmarkButton.astro src/entrypoints/ai-bookmarks.ts src/pages/ai/starred.astro src/pages/en/ai/starred.astro src/components/AiItemList.astro src/components/AiLearningPanel.astro src/components/AiSectionShell.astro tests/ai-bookmarks.test.ts
git commit -m "feat(ai): 增加当前浏览器收藏与稍后读" -m "以 canonical id 去重并限制200条，存储降级不阻断阅读，不上传个人数据也不引入账号系统。"
```

### Task 5: 完成 Agent、关于、更多与全站发布注册

**Files:**
- Create: `src/components/AiAgentGuide.astro`
- Create: `src/components/AiAboutContent.astro`
- Create: `src/components/AiMoreLinks.astro`
- Create: `src/pages/ai/agent.astro`, `src/pages/ai/about.astro`, `src/pages/ai/more.astro`
- Create: `src/pages/en/ai/agent.astro`, `src/pages/en/ai/about.astro`, `src/pages/en/ai/more.astro`
- Create: `tests/ai-info-pages.test.ts`

- [ ] **Step 1: 写真实能力与品牌边界失败测试**

`tests/ai-info-pages.test.ts` 读取上述组件，断言存在 `/rss.xml`、`/atom.xml`、`/site-knowledge.json`、`/api/models`；`AiAboutContent` 读取 `aiIndex.meta`；`AiMoreLinks` 链接 `/changelog` 和 GitHub；不得出现 AIHOT Logo、品牌图片或 `/api/v1/items` 镜像端点。

- [ ] **Step 2: 观察 RED**

Run: `node --import tsx --test tests/ai-info-pages.test.ts`
Expected: 组件不存在。

- [ ] **Step 3: 实现真实说明页**

`AiAgentGuide.astro`：中英列出 RSS/Atom、site-knowledge、models 与公开只读市场接口、curl 示例；明确没有独立公开 MCP Server、管理写接口或稳定公共 Agent 写 API。

`AiAboutContent.astro`：使用当前 `aiIndex.meta` 展示期数/原始收录/英文标题/主题，说明分类、来源内分位、canonical 去重、翻译和更正边界。

`AiMoreLinks.astro`：链接收藏、Agent、RSS/Atom、关于、全站更新日志和 GitHub，不创建第二套主题状态。

页面 wrapper 只传标题、描述和组件；`BaseLayout` 自动加侧栏。

- [ ] **Step 4: 观察 GREEN 并提交**

Run: `node --import tsx --test tests/ai-info-pages.test.ts tests/ai-all-page.test.ts && npm run check`
Expected: 全部通过。

```bash
git add src/components/AiAgentGuide.astro src/components/AiAboutContent.astro src/components/AiMoreLinks.astro src/pages/ai/agent.astro src/pages/ai/about.astro src/pages/ai/more.astro src/pages/en/ai/agent.astro src/pages/en/ai/about.astro src/pages/en/ai/more.astro tests/ai-info-pages.test.ts
git commit -m "feat(ai): 补齐 Agent 接入与方法说明" -m "只公开真实读取能力、动态计数和现有更新出口，不冒充AIHOT品牌或承诺不存在的MCP与账号服务。"
```

### Task 6: dist、真实浏览器、完整门禁与生产验收

**Files:**
- Verify: `dist/ai/`, `dist/en/ai/`, `dist/sitemap.xml`
- Create outside repository: `/tmp/aihot_browser.py`
- Verify: `/tmp/aihot_browser.py` and production artifacts

- [ ] **Step 1: 构建并检查 dist**

Run: `npm run build`

断言：

1. `/ai/`、`/ai/all/`、`/ai/topics/`、`/ai/starred/`、`/ai/agent/`、`/ai/about/`、`/ai/more/` 及英文镜像均存在；
2. 第一页全部动态 48 条、无重复 `data-id`；
3. sitemap 包含全部静态新页和全部分页；
4. 精选页没有 `id="ai-storylines"`，主题目录恰有一份；
5. 无 AIHOT Logo、名称冒充或 API 镜像链接。

- [ ] **Step 2: 用真实浏览器验证交互**

用受管 preview 和系统 Chrome，桌面 1280px 与手机 390px：

- 侧栏/折叠导航、当前页 aria-current、Escape/外部点击、键盘和焦点；
- 全部动态分页和中英同页码；
- 收藏按钮出现、收藏/取消、刷新持久化、收藏页移除、清空确认；
- 注入损坏 localStorage 后仍可阅读，禁用存储时只提示会话级；
- no-JS 下全部动态和原文可读、按钮不显示、收藏说明存在；
- 200% 缩放、深浅色、reduced-motion、至少 44px 的交互目标、无横向溢出、无控制台错误。

保存 `/tmp/aihot-browser-result.json` 和桌面/手机截图，不只信源码正则。

- [ ] **Step 3: 独立代码审查和完整 gate**

派发只读 reviewer 检查 canonical ID、发布边界、收藏 XSS/存储、导航/no-JS、旧主题与测试是否退化；Critical/Important 必须先写失败测试并修复。

Run: `git diff --check && npm run gate`
Expected: exit 0，全部既有重量、SEO、运行时、无障碍和发布测试通过。

- [ ] **Step 4: 推送并验收真实部署**

1. `git fetch origin main && git rebase origin/main && git push origin main`，pre-push 不得跳过；
2. 找到包含本次提交的 Build & Deploy 并等待最终 Success；
3. 确认生产 `/deploy-meta.json` 为本次 SHA 或包含它的后续自动 SHA；
4. 对生产重跑 dist 路由检查与 `/tmp/aihot_browser.py`；
5. 报告实际提交、Action、生产 SHA、6 个核心新页面、全部动态去重数、收藏/导航/no-JS 结果及任何遗留问题。
