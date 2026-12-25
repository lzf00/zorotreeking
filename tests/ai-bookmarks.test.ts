import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  MAX_BOOKMARKS,
  normalizeBookmarks,
  toggleBookmark,
  type Bookmark,
} from "../src/entrypoints/ai-bookmarks";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const item: Bookmark = {
  id: "https://example.com/a",
  title: "A",
  url: "https://example.com/a",
  source: "arxiv",
  date: "2026-01-01",
  savedAt: "2026-01-02T00:00:00.000Z",
  topic: "foundation",
};

test("收藏按 id 保留最新副本、按 savedAt 降序且不修改输入", () => {
  const older = { ...item, title: "old", savedAt: "2026-01-02T00:00:00.000Z" };
  const other = { ...item, id: "https://example.com/b", url: "https://example.com/b", savedAt: "2026-01-03T00:00:00.000Z" };
  const newer = { ...item, title: "new", savedAt: "2026-01-04T00:00:00.000Z" };
  const input = [older, other, newer];
  const snapshot = structuredClone(input);
  const itemSnapshot = structuredClone(item);

  const normalized = normalizeBookmarks({ version: 1, items: input });
  assert.deepEqual(normalized.map((entry) => [entry.id, entry.title]), [
    ["https://example.com/a", "new"],
    ["https://example.com/b", "A"],
  ]);
  assert.deepEqual(input, snapshot);

  const added = toggleBookmark([], item);
  assert.deepEqual(added, [item]);
  assert.deepEqual(toggleBookmark([item], item), []);
  assert.deepEqual(item, itemSnapshot);
});

test("损坏存储、错误版本、缺字段、非法 URL 和非法 savedAt 均被限制", () => {
  assert.deepEqual(normalizeBookmarks(null), []);
  assert.deepEqual(normalizeBookmarks({ version: 2, items: [item] }), []);
  assert.deepEqual(normalizeBookmarks({ version: 1, items: null }), []);

  const invalid = [
    { ...item, id: " " },
    { ...item, title: "" },
    { ...item, source: "" },
    { ...item, date: "" },
    { ...item, savedAt: "" },
    { ...item, savedAt: "not-a-date" },
    { ...item, url: "javascript:alert(1)" },
    { ...item, url: "ftp://example.com/a" },
    { ...item, url: "not a URL" },
  ];
  assert.deepEqual(normalizeBookmarks({ version: 1, items: invalid }), []);
  assert.equal(normalizeBookmarks({ version: 1, items: [{ ...item, url: "http://example.com/a" }] }).length, 1);
});

test("规范化与新增都执行 200 条上限", () => {
  assert.equal(MAX_BOOKMARKS, 200);
  const many = Array.from({ length: MAX_BOOKMARKS + 5 }, (_, index) => ({
    ...item,
    id: `https://example.com/${index}`,
    url: `https://example.com/${index}`,
    savedAt: new Date(index * 1000).toISOString(),
  }));
  assert.equal(normalizeBookmarks({ version: 1, items: many }).length, MAX_BOOKMARKS);

  const added = toggleBookmark(many, { ...item, id: "https://example.com/new", url: "https://example.com/new" });
  assert.equal(added.length, MAX_BOOKMARKS);
  assert.equal(added[0]?.id, "https://example.com/new");
  assert.equal(many.length, MAX_BOOKMARKS + 5);
});

test("共享收藏按钮默认隐藏并携带 canonical id 与完整条目数据", async () => {
  const button = await read("src/components/AiBookmarkButton.astro");
  for (const attribute of [
    "hidden",
    'type="button"',
    "data-ai-bookmark",
    "data-id={id}",
    "data-title={title}",
    "data-url={url}",
    "data-source={source}",
    "data-date={date}",
    "data-topic={topic}",
    'aria-pressed="false"',
  ]) {
    assert.ok(button.includes(attribute), `共享按钮缺少 ${attribute}`);
  }
  assert.match(button, /收藏/);

  const list = await read("src/components/AiItemList.astro");
  assert.match(list, /import AiBookmarkButton/);
  assert.match(list, /<AiBookmarkButton[\s\S]*?id=\{item\.id\}/);
  assert.match(list, /href=\{item\.u\}/);

  const panel = await read("src/components/AiLearningPanel.astro");
  assert.match(panel, /import AiBookmarkButton/);
  assert.match(panel, /<AiBookmarkButton[\s\S]*?id=\{item\.id\}/);
  assert.match(panel, /href=\{item\.u\}/);
});

test("挂载逻辑处理损坏存储、内存降级、按钮同步和收藏页安全 DOM 操作", async () => {
  const source = await read("src/entrypoints/ai-bookmarks.ts");
  assert.match(source, /export function mountAiBookmarks\(/);
  assert.match(source, /zoro:ai-bookmarks:v1/);
  assert.match(source, /localStorage\.getItem/);
  assert.match(source, /JSON\.parse/);
  assert.match(source, /localStorage\.setItem/);
  assert.match(source, /仅本次会话有效/);
  assert.match(source, /querySelectorAll<HTMLButtonElement>\("\[data-ai-bookmark\]"\)/);
  assert.match(source, /aria-pressed/);
  assert.match(source, /new Date\(\)\.toISOString\(\)/);
  assert.match(source, /\[data-bookmark-list\]/);
  assert.match(source, /document\.createElement/);
  assert.match(source, /\.textContent\s*=/);
  assert.match(source, /\[data-bookmark-remove\]/);
  assert.match(source, /\[data-bookmark-clear\]/);
  assert.match(source, /window\.confirm/);
  assert.match(source, /noopener noreferrer/);
  assert.doesNotMatch(source, /innerHTML/);

  const shell = await read("src/components/AiSectionShell.astro");
  assert.match(shell, /import\s*\{\s*mountAiBookmarks\s*\}\s*from\s*"@\/entrypoints\/ai-bookmarks"/);
  assert.equal((shell.match(/mountAiBookmarks\(\);/g) ?? []).length, 1, "共享外壳只能挂载一次收藏逻辑");
});

test("中英收藏页提供状态节点、no-JS 说明和全部动态入口", async () => {
  for (const [path, allHref] of [
    ["src/pages/ai/starred.astro", 'href="/ai/all/"'],
    ["src/pages/en/ai/starred.astro", 'href="/en/ai/all/"'],
  ] as const) {
    const page = await read(path);
    assert.match(page, /BaseLayout/);
    for (const attribute of [
      "data-bookmark-list",
      "data-bookmark-count",
      "data-bookmark-empty",
      "data-bookmark-clear",
      "data-bookmark-storage-warning",
    ]) {
      assert.ok(page.includes(attribute), `${path} 缺少 ${attribute}`);
    }
    assert.match(page, /<noscript>/);
    assert.ok(page.includes(allHref), `${path} 的 no-JS 说明缺少全部动态链接`);
  }
});
