import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { chromium, type Browser, type Page } from "playwright";
import { ModuleKind, ScriptTarget, transpileModule } from "typescript";
import { stripComments } from "./lib/source-text";
import {
  MAX_BOOKMARKS,
  normalizeBookmarks,
  toggleBookmark,
  type Bookmark,
} from "../src/entrypoints/ai-bookmarks";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const chromeCandidates = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  chromium.executablePath(),
].filter((path): path is string => typeof path === "string" && path.length > 0);
const chromePath = chromeCandidates.find((path) => existsSync(path));
const browserTestOptions = { skip: chromePath ? false : "需要本机 Chrome 或 Chromium" };

async function openBookmarkPage(browser: Browser, body: string): Promise<Page> {
  const page = await browser.newPage();
  await page.route("http://ai-bookmarks.test/", (route) => route.fulfill({
    contentType: "text/html",
    body: `<!doctype html><html lang="zh-CN"><head><title>bookmark test</title></head><body>${body}</body></html>`,
  }));
  await page.goto("http://ai-bookmarks.test/");
  const source = await read("src/entrypoints/ai-bookmarks.ts");
  const { outputText } = transpileModule(source, {
    compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 },
  });
  await page.addScriptTag({
    content: `(() => { const exports = {}; ${outputText}; window.mountAiBookmarks = exports.mountAiBookmarks; })();`,
  });
  return page;
}

function bookmarkRow(id: string): string {
  const url = `https://example.com/${id}`;
  return `<li data-id="${url}" data-topic="foundation">
    <time datetime="2026-01-01">26-01-01</time>
    <div><a href="${url}">Title ${id}</a><div><span class="ai-item-source">arxiv</span></div></div>
    <button type="button" data-ai-bookmark>收藏</button>
  </li>`;
}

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

test("共享按钮不重复条目数据，列表与精选在行内提供推导字段", async () => {
  const button = await read("src/components/AiBookmarkButton.astro");
  for (const attribute of [
    "hidden",
    'type="button"',
    "data-ai-bookmark",
    'aria-pressed="false"',
  ]) {
    assert.ok(button.includes(attribute), `共享按钮缺少 ${attribute}`);
  }
  for (const attribute of ["data-id", "data-title", "data-url", "data-source", "data-date", "data-topic", "data-label-save", "data-label-saved"]) {
    assert.doesNotMatch(stripComments(button), new RegExp(attribute), `共享按钮不应重复 ${attribute}`);
  }
  assert.match(button, /收藏/);
  assert.match(button, /class="ai-bookmark-button"/);
  assert.match(button, /\.ai-bookmark-button\s*\{[^}]*@apply inline-flex/s);
  assert.match(button, /\.ai-bookmark-button\[hidden\]\s*\{\s*display:\s*none\s*!important;?\s*\}/s);

  const list = await read("src/components/AiItemList.astro");
  assert.match(list, /import AiBookmarkButton/);
  assert.match(list, /<li data-id=\{item\.id\} data-topic=\{item\.topic\}/);
  assert.match(list, /<time datetime=\{item\.d\}/);
  assert.match(list, /<span class="ai-item-source">\{item\.s\}<\/span>/);
  assert.match(list, /<AiBookmarkButton lang=\{lang\} \/>/);
  assert.match(list, /href=\{item\.u\}/);

  const panel = await read("src/components/AiLearningPanel.astro");
  assert.match(panel, /import AiBookmarkButton/);
  assert.match(panel, /<li data-id=\{item\.id\} data-topic=\{item\.topic\}/);
  assert.match(panel, /<time datetime=\{item\.d\}>\{item\.d\}<\/time>/);
  assert.match(panel, /<span class="ai-item-source">\{item\.s \?\? ""\}<\/span>/);
  assert.match(panel, /<AiBookmarkButton lang=\{lang\} \/>/);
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
  assert.match(source, /closest<HTMLLIElement>\("li\[data-id\]"\)/);
  assert.match(source, /\.dateTime/);
  assert.match(source, /ai-item-source/);
  assert.match(source, /aria-pressed/);
  assert.match(source, /new Date\(\)\.toISOString\(\)/);
  assert.match(source, /\[data-bookmark-list\]/);
  assert.match(source, /document\.createElement/);
  assert.match(source, /\.textContent\s*=/);
  assert.match(source, /\[data-bookmark-remove\]/);
  assert.match(source, /\[data-bookmark-clear\]/);
  assert.match(source, /window\.confirm/);
  assert.match(source, /noopener noreferrer/);
  assert.doesNotMatch(stripComments(source), /innerHTML/);

  const shell = await read("src/components/AiSectionShell.astro");
  assert.match(shell, /import\s*\{\s*mountAiBookmarks\s*\}\s*from\s*"@\/entrypoints\/ai-bookmarks"/);
  assert.equal((shell.match(/mountAiBookmarks\(\);/g) ?? []).length, 1, "共享外壳只能挂载一次收藏逻辑");
});

test("共享外壳提供唯一存储提示出口，写入失败在真实 DOM 中显示 sessionOnly", browserTestOptions, async (t) => {
  const shell = await read("src/components/AiSectionShell.astro");
  assert.equal((shell.match(/data-bookmark-storage-warning/g) ?? []).length, 1);
  assert.match(shell, /data-bookmark-storage-warning[^>]*role="status"[^>]*aria-live="polite"/);
  for (const path of ["src/pages/ai/starred.astro", "src/pages/en/ai/starred.astro"]) {
    assert.doesNotMatch(await read(path), /data-bookmark-storage-warning/);
  }

  const browser = await chromium.launch({ executablePath: chromePath, headless: true });
  t.after(() => browser.close());
  const page = await openBookmarkPage(browser, `
    <p data-bookmark-storage-warning hidden role="status" aria-live="polite"></p>
    <ul>${bookmarkRow("a")}</ul>
  `);
  await page.evaluate(() => {
    Storage.prototype.setItem = () => { throw new DOMException("blocked", "QuotaExceededError"); };
  });
  await page.evaluate("window.mountAiBookmarks()");
  await page.click("[data-ai-bookmark]");

  const warning = page.locator("[data-bookmark-storage-warning]");
  await warning.waitFor({ state: "visible" });
  assert.match(await warning.textContent() ?? "", /仅本次会话有效/);
});

test("真实 DOM 移除时继承焦点，空列表与确认清空后聚焦全部动态", browserTestOptions, async (t) => {
  const browser = await chromium.launch({ executablePath: chromePath, headless: true });
  t.after(() => browser.close());
  const page = await openBookmarkPage(browser, `
    <a data-bookmark-all href="/ai/all/">全部 AI 动态</a>
    <p data-bookmark-storage-warning hidden role="status" aria-live="polite"></p>
    <p data-bookmark-count></p>
    <button data-bookmark-clear hidden>清空收藏</button>
    <p data-bookmark-empty hidden></p>
    <ul data-bookmark-list></ul>
    <ul>${["a", "b"].map((id) => bookmarkRow(id)).join("")}</ul>
  `);
  const stored = ["a", "b", "c"].map((id) => ({
    ...item,
    id: `https://example.com/${id}`,
    title: id,
    url: `https://example.com/${id}`,
  }));
  await page.evaluate((value) => localStorage.setItem("zoro:ai-bookmarks:v1", value), JSON.stringify({ version: 1, items: stored }));
  await page.evaluate("window.mountAiBookmarks()");

  const removeButtons = page.locator("[data-bookmark-remove]");
  await removeButtons.nth(1).click();
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-bookmark-remove")), "https://example.com/c");

  await page.locator("[data-bookmark-remove]").nth(1).click();
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-bookmark-remove")), "https://example.com/a");

  await page.locator("[data-bookmark-remove]").click();
  assert.equal(await page.locator("[data-bookmark-remove]").count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-bookmark-all")), "");

  await page.locator("[data-ai-bookmark]").nth(0).click();
  await page.locator("[data-ai-bookmark]").nth(1).click();
  await page.evaluate(() => { window.confirm = () => true; });
  await page.locator("[data-bookmark-clear]").click();
  assert.equal(await page.locator("[data-bookmark-remove]").count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-bookmark-all")), "");
});

test("真实 DOM 点击从最近 li 行内推导完整收藏数据", browserTestOptions, async (t) => {
  const browser = await chromium.launch({ executablePath: chromePath, headless: true });
  t.after(() => browser.close());
  const page = await openBookmarkPage(browser, `
    <p data-bookmark-storage-warning hidden role="status" aria-live="polite"></p>
    <ul>${bookmarkRow("a")}</ul>
  `);
  await page.evaluate("window.mountAiBookmarks()");
  await page.click("[data-ai-bookmark]");
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("zoro:ai-bookmarks:v1") ?? '{"items":[]}').items[0]);

  assert.deepEqual({
    id: saved?.id,
    title: saved?.title,
    url: saved?.url,
    source: saved?.source,
    date: saved?.date,
    topic: saved?.topic,
  }, {
    id: "https://example.com/a",
    title: "Title a",
    url: "https://example.com/a",
    source: "arxiv",
    date: "2026-01-01",
    topic: "foundation",
  });
  assert.ok(Number.isFinite(Date.parse(saved?.savedAt)));
});

test("重复挂载不会重复写入、切换状态或弹出清空确认", browserTestOptions, async (t) => {
  const browser = await chromium.launch({ executablePath: chromePath, headless: true });
  t.after(() => browser.close());
  const page = await openBookmarkPage(browser, `
    <a data-bookmark-all href="/ai/all/">全部 AI 动态</a>
    <p data-bookmark-storage-warning hidden role="status" aria-live="polite"></p>
    <p data-bookmark-count></p>
    <button data-bookmark-clear hidden>清空收藏</button>
    <p data-bookmark-empty hidden></p>
    <ul data-bookmark-list></ul>
    <ul>${bookmarkRow("a")}</ul>
  `);
  await page.evaluate(() => {
    const probe = window as Window & { bookmarkWrites: number; bookmarkConfirmCalls: number };
    probe.bookmarkWrites = 0;
    probe.bookmarkConfirmCalls = 0;
    const originalSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      probe.bookmarkWrites += 1;
      originalSetItem.call(this, key, value);
    };
    window.confirm = () => {
      probe.bookmarkConfirmCalls += 1;
      return true;
    };
  });

  await page.evaluate("window.mountAiBookmarks(); window.mountAiBookmarks();");
  await page.click("[data-ai-bookmark]");
  const afterAdd = await page.evaluate(() => {
    const stored = JSON.parse(localStorage.getItem("zoro:ai-bookmarks:v1") ?? "{}");
    return {
      storedItems: stored.items?.length,
      pressed: document.querySelector("[data-ai-bookmark]")?.getAttribute("aria-pressed"),
      writes: (window as Window & { bookmarkWrites: number }).bookmarkWrites,
    };
  });
  await page.click("[data-bookmark-clear]");
  const afterClear = await page.evaluate(() => ({
    confirmCalls: (window as Window & { bookmarkConfirmCalls: number }).bookmarkConfirmCalls,
    totalWrites: (window as Window & { bookmarkWrites: number }).bookmarkWrites,
    storedItems: JSON.parse(localStorage.getItem("zoro:ai-bookmarks:v1") ?? "{}").items?.length,
  }));

  assert.deepEqual(
    { afterAdd, afterClear },
    {
      afterAdd: { storedItems: 1, pressed: "true", writes: 1 },
      afterClear: { confirmCalls: 1, totalWrites: 2, storedItems: 0 },
    },
  );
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
      "data-bookmark-all",
    ]) {
      assert.ok(page.includes(attribute), `${path} 缺少 ${attribute}`);
    }
    assert.doesNotMatch(page, /data-bookmark-storage-warning/);
    assert.match(page, /<noscript>/);
    assert.ok(page.includes(allHref), `${path} 的 no-JS 说明缺少全部动态链接`);
  }
});
