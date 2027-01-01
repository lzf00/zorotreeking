import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";
import {
  MAX_READ_ITEMS,
  READ_STORAGE_KEY,
  loadReadIds,
  markRead,
  normalizeReadIds,
  saveReadIds,
} from "../src/lib/ai-read-store.ts";
import { readFile } from "node:fs/promises";
import { stripComments } from "./lib/source-text";

const chromeCandidates = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  chromium.executablePath(),
].filter((path): path is string => typeof path === "string" && path.length > 0);
const chromePath = chromeCandidates.find((path) => existsSync(path));
const browserTestOptions = { skip: chromePath ? false : "需要本机 Chrome 或 Chromium" };

const feedItems = [
  {
    id: "https://example.com/a",
    title: "Agent A",
    titleEn: "Agent A",
    url: "https://example.com/a",
    source: "arxiv",
    date: "2026-12-31",
    topic: "agents",
    topics: ["agents"],
    score: 80,
    band: "must",
    digest: "2026-12-31",
    entities: [],
  },
  {
    id: "https://example.com/b",
    title: "Agent B",
    titleEn: "Agent B",
    url: "https://example.com/b",
    source: "arxiv",
    date: "2026-12-30",
    topic: "agents",
    topics: ["agents"],
    score: 70,
    band: "worth",
    digest: "2026-12-30",
    entities: [],
  },
];

function feedFixture(): string {
  return `<div data-ai-feed-workspace>
    <section data-ai-filter data-lang="zh">
      <button type="button" data-ai-filter-open hidden>筛选</button>
      <dialog data-ai-filter-dialog>
        <form data-ai-filter-form hidden>
          <input type="search" data-ai-feed-search />
          <select data-ai-feed-topic><option value="">全部</option><option value="agents">Agents</option></select>
          <select data-ai-feed-source><option value="">全部</option><option value="arxiv">arxiv</option></select>
          <input type="checkbox" data-ai-feed-unread />
          <button type="reset">重置</button>
        </form>
      </dialog>
      <p data-ai-feed-status role="status" aria-live="polite"></p>
      <button type="button" data-ai-feed-more hidden>更多</button>
      <div data-ai-feed data-ai-feed-results hidden></div>
    </section>
    <div data-ai-feed-default>
      <ul><li class="ai-feed-item" data-id="https://example.com/a" data-topic="agents" data-read="false">
        <a class="ai-feed-title" href="https://example.com/a">SSR Agent A</a>
      </li></ul>
    </div>
  </div>`;
}

let feedBundle: Promise<string> | undefined;
async function mountFeedScript(page: import("playwright").Page): Promise<void> {
  feedBundle ??= build({
    entryPoints: ["src/entrypoints/ai-feed.ts"],
    bundle: true,
    write: false,
    format: "iife",
    globalName: "AiFeed",
    platform: "browser",
    target: "es2022",
  }).then((bundled) => bundled.outputFiles[0]!.text);
  await page.addScriptTag({ content: await feedBundle });
  await page.evaluate("window.mountAiFeed = AiFeed.mountAiFeed");
}

async function openFeedPage(browser: import("playwright").Browser | import("playwright").BrowserContext, url = "http://ai-read.test/ai/all/") {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.route("http://ai-read.test/ai/feed-index.json", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({ version: 1, items: feedItems }),
  }));
  await page.route(/http:\/\/ai-read\.test\/ai\/all\/.*/, (route) => route.fulfill({
    contentType: "text/html",
    body: `<!doctype html><html lang="zh-CN"><head><title>read test</title></head><body>${feedFixture()}</body></html>`,
  }));
  await page.goto(url);
  await mountFeedScript(page);
  return page;
}

async function preventNavigation(page: import("playwright").Page): Promise<void> {
  await page.evaluate(() => {
    document.addEventListener("click", (event) => {
      if (event.target instanceof Element && event.target.closest("a.ai-feed-title")) event.preventDefault();
    });
  });
}

let bookmarkBundle: Promise<string> | undefined;
async function mountBookmarkScript(page: import("playwright").Page): Promise<void> {
  bookmarkBundle ??= build({
    entryPoints: ["src/entrypoints/ai-bookmarks.ts"],
    bundle: true,
    write: false,
    format: "iife",
    globalName: "AiBookmarks",
    platform: "browser",
    target: "es2022",
  }).then((bundled) => bundled.outputFiles[0]!.text);
  await page.addScriptTag({ content: await bookmarkBundle });
  await page.evaluate("window.mountAiBookmarks = AiBookmarks.mountAiBookmarks");
}

async function openSavedPage(browser: import("playwright").Browser) {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.addInitScript(() => {
    localStorage.setItem("zoro:ai-bookmarks:v1", JSON.stringify({ version: 1, items: [{
      id: "https://example.com/a",
      title: "Agent A",
      url: "https://example.com/a",
      source: "arxiv",
      date: "2026-12-31",
      savedAt: "2027-01-01T00:00:00.000Z",
      topic: "agents",
    }] }));
  });
  await page.route("http://ai-read.test/ai/starred/", (route) => route.fulfill({
    contentType: "text/html",
    body: `<!doctype html><html lang="zh-CN"><body>
      <a data-bookmark-all href="/ai/all/">全部动态</a>
      <p data-bookmark-storage-warning hidden role="status"></p>
      <ul data-bookmark-list></ul>
    </body></html>`,
  }));
  await page.goto("http://ai-read.test/ai/starred/");
  await mountBookmarkScript(page);
  return page;
}

test("已读 ID 规范化、去重、最新置后且最多保留 2000 条", () => {
  assert.equal(MAX_READ_ITEMS, 2000);
  assert.equal(READ_STORAGE_KEY, "zoro:ai-read:v1");
  assert.deepEqual(normalizeReadIds({ version: 1, ids: ["a", "a", 3, "b", " "] }), ["a", "b"]);
  assert.deepEqual(normalizeReadIds(null), []);
  assert.deepEqual(normalizeReadIds({ version: 2, ids: ["a"] }), []);
  assert.deepEqual(markRead(["a"], "a"), ["a"]);
  assert.deepEqual(markRead(["a", "b"], "a"), ["b", "a"]);
  const bounded = markRead(Array.from({ length: MAX_READ_ITEMS }, (_, index) => `id-${index}`), "new");
  assert.equal(bounded.length, MAX_READ_ITEMS);
  assert.equal(bounded.at(-1), "new");
  assert.equal(bounded[0], "id-1");
});

test("损坏存储保留可用 IDs，禁用存储返回内存降级状态", () => {
  assert.deepEqual(loadReadIds({ getItem: () => "{bad" }), { ids: [], status: "corrupted" });
  assert.deepEqual(
    loadReadIds({ getItem: () => JSON.stringify({ version: 1, ids: ["a", 3, "a"] }) }),
    { ids: ["a"], status: "corrupted" },
  );
  assert.deepEqual(
    loadReadIds({ getItem: () => JSON.stringify({ version: 1, ids: ["a", "b"] }) }),
    { ids: ["a", "b"], status: "ok" },
  );
  assert.deepEqual(loadReadIds({ getItem: () => { throw new DOMException("blocked"); } }), { ids: [], status: "unavailable" });
  assert.equal(saveReadIds({ setItem: () => { throw new DOMException("blocked"); } }, ["a"]), false);

  let raw = "";
  assert.equal(saveReadIds({ setItem: (_key, value) => { raw = value; } }, ["a", "a", "b"]), true);
  assert.deepEqual(JSON.parse(raw), { version: 1, ids: ["a", "b"] });
});

test("合法重复与容量截断不是损坏，只有真正非法项才报 corrupted", () => {
  assert.deepEqual(
    loadReadIds({ getItem: () => JSON.stringify({ version: 1, ids: ["a", "a", "b"] }) }),
    { ids: ["a", "b"], status: "ok" },
  );
  const validOverflow = Array.from({ length: MAX_READ_ITEMS + 1 }, (_, index) => `id-${index}`);
  const truncated = loadReadIds({ getItem: () => JSON.stringify({ version: 1, ids: validOverflow }) });
  assert.equal(truncated.status, "ok");
  assert.equal(truncated.ids.length, MAX_READ_ITEMS);
  assert.equal(truncated.ids[0], "id-1");
  assert.equal(truncated.ids.at(-1), `id-${MAX_READ_ITEMS}`);
  assert.equal(
    loadReadIds({ getItem: () => JSON.stringify({ version: 1, ids: ["a", ""] }) }).status,
    "corrupted",
  );
});

test("feed 使用真实 readIds 且只在原文点击时标记，不观察视口", async () => {
  const source = await readFile(new URL("../src/entrypoints/ai-feed.ts", import.meta.url), "utf8");
  assert.match(source, /loadReadIds/);
  assert.match(source, /saveReadIds/);
  assert.match(source, /markRead/);
  assert.match(source, /filterFeedItems\([\s\S]*?readIds/);
  assert.match(source, /a\.ai-feed-title/);
  assert.match(source, /data-read/);
  assert.match(source, /仅本次会话有效/);
  assert.doesNotMatch(stripComments(source), /IntersectionObserver|data-ai-read-store/);
});

test("真实 Chrome：动态结果点击已读、未读过滤与刷新持久化，进入视口不自动已读", browserTestOptions, async (t) => {
  const browser = await chromium.launch({ executablePath: chromePath, headless: true });
  t.after(() => browser.close());
  const page = await openFeedPage(browser);
  let requests = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/ai/feed-index.json")) requests += 1;
  });
  await page.evaluate("window.mountAiFeed()");
  await preventNavigation(page);
  assert.equal(requests, 0, "首屏不得预加载索引");
  assert.equal(await page.evaluate(() => localStorage.getItem("zoro:ai-read:v1")), null);
  assert.equal(await page.locator("[data-ai-feed-default] [data-id]").getAttribute("data-read"), "false");

  await page.locator("[data-ai-feed-search]").fill("Agent");
  await page.locator("[data-ai-feed-results] .ai-feed-item").first().waitFor();
  assert.equal(requests, 1);
  assert.equal(await page.locator("[data-ai-feed-results] .ai-feed-item").count(), 2);
  assert.equal(await page.evaluate(() => localStorage.getItem("zoro:ai-read:v1")), null, "可见结果不能自动标记已读");

  await page.locator('[data-ai-feed-results] [data-id="https://example.com/a"] a.ai-feed-title').click();
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("zoro:ai-read:v1") ?? "{}").ids), ["https://example.com/a"]);
  assert.equal(await page.locator('[data-ai-feed-results] [data-id="https://example.com/a"]').getAttribute("data-read"), "true");

  await page.locator("[data-ai-feed-unread]").check();
  await page.waitForFunction(() => {
    const ids = Array.from(document.querySelectorAll<HTMLElement>("[data-ai-feed-results] .ai-feed-item"), (row) => row.dataset.id);
    return ids.length === 1 && ids[0] === "https://example.com/b";
  });

  await page.goto("http://ai-read.test/ai/all/?q=Agent&unread=1");
  await mountFeedScript(page);
  await page.evaluate("window.mountAiFeed()");
  await preventNavigation(page);
  await page.locator('[data-ai-feed-results] [data-id="https://example.com/b"]').waitFor();
  assert.equal(await page.locator("[data-ai-feed-results] .ai-feed-item").count(), 1, "刷新后应从存储恢复已读并应用 unread=1");

  await page.locator('[data-ai-feed-results] [data-id="https://example.com/b"] a.ai-feed-title').click();
  await page.waitForFunction(() => document.querySelectorAll("[data-ai-feed-results] .ai-feed-item").length === 0);
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("zoro:ai-read:v1") ?? "{}").ids), [
    "https://example.com/a",
    "https://example.com/b",
  ]);
  assert.match(await page.locator("[data-ai-feed-status]").textContent() ?? "", /没有找到/);
});

test("真实 Chrome：禁用存储时点击仍在内存已读并明确提示", browserTestOptions, async (t) => {
  const browser = await chromium.launch({ executablePath: chromePath, headless: true });
  t.after(() => browser.close());
  const page = await openFeedPage(browser);
  await page.evaluate(() => {
    Storage.prototype.getItem = () => { throw new DOMException("blocked", "SecurityError"); };
    Storage.prototype.setItem = () => { throw new DOMException("blocked", "SecurityError"); };
  });
  await page.evaluate("window.mountAiFeed()");
  await preventNavigation(page);
  await page.locator("[data-ai-feed-search]").fill("Agent");
  await page.locator("[data-ai-feed-results] .ai-feed-item").first().waitFor();
  await page.locator('[data-ai-feed-results] [data-id="https://example.com/a"] a.ai-feed-title').click();
  assert.equal(await page.locator('[data-ai-feed-results] [data-id="https://example.com/a"]').getAttribute("data-read"), "true");
  assert.match(await page.locator("[data-ai-feed-status]").textContent() ?? "", /仅本次会话有效/);
});

test("真实 Chrome：两个共享标签合并写入并通过 storage 事件同步显示", browserTestOptions, async (t) => {
  const browser = await chromium.launch({ executablePath: chromePath, headless: true });
  t.after(() => browser.close());
  const context = await browser.newContext();
  const pageA = await openFeedPage(context);
  const pageB = await openFeedPage(context);
  for (const page of [pageA, pageB]) {
    await page.evaluate("window.mountAiFeed()");
    await preventNavigation(page);
    await page.locator("[data-ai-feed-search]").fill("Agent");
    await page.locator("[data-ai-feed-results] .ai-feed-item").first().waitFor();
  }

  await pageA.locator('[data-ai-feed-results] [data-id="https://example.com/a"] a.ai-feed-title').click();
  await pageB.waitForFunction(() => {
    return document.querySelector('[data-ai-feed-results] [data-id="https://example.com/a"]')?.getAttribute("data-read") === "true";
  });
  await pageB.locator('[data-ai-feed-results] [data-id="https://example.com/b"] a.ai-feed-title').click();
  await pageA.waitForFunction(() => {
    return document.querySelector('[data-ai-feed-results] [data-id="https://example.com/b"]')?.getAttribute("data-read") === "true";
  });

  for (const page of [pageA, pageB]) {
    const ids = await page.evaluate(() => JSON.parse(localStorage.getItem("zoro:ai-read:v1") ?? "{}").ids);
    assert.deepEqual(new Set(ids), new Set(["https://example.com/a", "https://example.com/b"]));
  }
});

test("真实 Chrome：未读结果重绘后聚焦下一条，无结果聚焦搜索框", browserTestOptions, async (t) => {
  const browser = await chromium.launch({ executablePath: chromePath, headless: true });
  t.after(() => browser.close());
  const page = await openFeedPage(browser);
  await page.evaluate("window.mountAiFeed()");
  await preventNavigation(page);
  await page.locator("[data-ai-feed-search]").fill("Agent");
  await page.locator("[data-ai-feed-results] .ai-feed-item").first().waitFor();
  await page.locator("[data-ai-feed-unread]").check();
  await page.waitForFunction(() => document.querySelectorAll("[data-ai-feed-results] .ai-feed-item").length === 2);

  const first = page.locator('[data-ai-feed-results] [data-id="https://example.com/a"] a.ai-feed-title');
  await first.focus();
  await first.press("Enter");
  await page.waitForFunction(() => {
    const active = document.activeElement;
    return active?.matches('a.ai-feed-title') && active.closest("li")?.getAttribute("data-id") === "https://example.com/b";
  });

  const second = page.locator('[data-ai-feed-results] [data-id="https://example.com/b"] a.ai-feed-title');
  await second.press("Enter");
  await page.waitForFunction(() => {
    return document.querySelectorAll("[data-ai-feed-results] .ai-feed-item").length === 0
      && document.activeElement?.matches("[data-ai-feed-search]");
  });
});

test("真实 Chrome：共享标签 storage 事件移除未读结果时恢复下一条与搜索焦点", browserTestOptions, async (t) => {
  const browser = await chromium.launch({ executablePath: chromePath, headless: true });
  t.after(() => browser.close());
  const context = await browser.newContext();
  const pageA = await openFeedPage(context);
  const pageB = await openFeedPage(context);
  for (const page of [pageA, pageB]) {
    await page.evaluate("window.mountAiFeed()");
    await preventNavigation(page);
    await page.locator("[data-ai-feed-search]").fill("Agent");
    await page.locator("[data-ai-feed-results] .ai-feed-item").first().waitFor();
    await page.locator("[data-ai-feed-unread]").check();
    await page.waitForFunction(() => document.querySelectorAll("[data-ai-feed-results] .ai-feed-item").length === 2);
  }

  await pageB.locator('[data-ai-feed-results] [data-id="https://example.com/a"] a.ai-feed-title').focus();
  await pageA.locator('[data-ai-feed-results] [data-id="https://example.com/a"] a.ai-feed-title').click();
  await pageB.waitForFunction(() => {
    const active = document.activeElement;
    return active?.matches("a.ai-feed-title") && active.closest("li")?.getAttribute("data-id") === "https://example.com/b";
  });

  await pageB.locator('[data-ai-feed-results] [data-id="https://example.com/b"] a.ai-feed-title').focus();
  await pageA.locator('[data-ai-feed-results] [data-id="https://example.com/b"] a.ai-feed-title').click();
  await pageB.waitForFunction(() => {
    return document.querySelectorAll("[data-ai-feed-results] .ai-feed-item").length === 0
      && document.activeElement?.matches("[data-ai-feed-search]");
  });
});

test("真实 Chrome：搜索 150ms 去抖且 reset 取消待执行过滤", browserTestOptions, async (t) => {
  const browser = await chromium.launch({ executablePath: chromePath, headless: true });
  t.after(() => browser.close());
  const page = await openFeedPage(browser);
  let indexRequests = 0;
  page.on("request", (request) => { if (request.url().endsWith("/ai/feed-index.json")) indexRequests += 1; });
  await page.evaluate("window.mountAiFeed()");
  await page.evaluate(() => {
    Object.assign(window, { renderedCount: 0 });
    document.addEventListener("ai:feed-rendered", () => {
      const probe = window as Window & { renderedCount: number };
      probe.renderedCount += 1;
    });
  });
  await page.locator("[data-ai-feed-search]").pressSequentially("Agent", { delay: 40 });
  await page.waitForTimeout(50);
  assert.equal(await page.evaluate(() => (window as Window & { renderedCount: number }).renderedCount), 0, "最后一键 150ms 内不应逐键过滤");
  await page.waitForFunction(() => (window as Window & { renderedCount: number }).renderedCount === 1);
  assert.equal(indexRequests, 1);

  await page.locator("[data-ai-feed-search]").fill("x");
  await page.locator("button[type=reset]").click();
  await page.waitForTimeout(250);
  assert.equal(indexRequests, 1, "reset 后仍执行了待定的搜索/索引请求");
  assert.equal(await page.locator("[data-ai-feed-default]").isVisible(), true);
  assert.equal(await page.locator("[data-ai-feed-results]").isHidden(), true);
});

test("真实 Chrome：收藏条目点击已读、刷新恢复 data-read，且不与 feed 重复处理", browserTestOptions, async (t) => {
  const browser = await chromium.launch({ executablePath: chromePath, headless: true });
  t.after(() => browser.close());
  const page = await openSavedPage(browser);
  await preventNavigation(page);
  await page.evaluate("window.mountAiBookmarks()");
  const row = page.locator("[data-bookmark-list] [data-id]");
  await row.waitFor();
  assert.equal(await row.getAttribute("data-read"), "false");
  await row.locator("a.ai-feed-title").click();
  assert.equal(await row.getAttribute("data-read"), "true");
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("zoro:ai-read:v1") ?? "{}").ids), ["https://example.com/a"]);

  await page.reload();
  await mountBookmarkScript(page);
  await page.evaluate("window.mountAiBookmarks()");
  assert.equal(await page.locator("[data-bookmark-list] [data-id]").getAttribute("data-read"), "true");
  const feedSource = await readFile(new URL("../src/entrypoints/ai-feed.ts", import.meta.url), "utf8");
  assert.match(feedSource, /closest\("\[data-bookmark-list\]"\)/);
});

test("真实 Chrome：收藏页已读写入失败仍内存降级并提示", browserTestOptions, async (t) => {
  const browser = await chromium.launch({ executablePath: chromePath, headless: true });
  t.after(() => browser.close());
  const page = await openSavedPage(browser);
  await preventNavigation(page);
  await page.evaluate("window.mountAiBookmarks()");
  await page.evaluate(() => {
    Storage.prototype.setItem = () => { throw new DOMException("blocked", "SecurityError"); };
  });
  const row = page.locator("[data-bookmark-list] [data-id]");
  await row.locator("a.ai-feed-title").click();
  assert.equal(await row.getAttribute("data-read"), "true");
  assert.match(await page.locator("[data-bookmark-storage-warning]").textContent() ?? "", /已读状态仅本次会话有效/);
});
