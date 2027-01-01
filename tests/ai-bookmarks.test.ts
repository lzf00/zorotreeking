import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { build } from "esbuild";
import { chromium, type Browser, type Page } from "playwright";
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

let bookmarkBundle: Promise<string> | undefined;

async function mountBookmarkScript(page: Page): Promise<void> {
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

async function openBookmarkPage(browser: Browser, body: string, lang = "zh-CN"): Promise<Page> {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.route("http://ai-bookmarks.test/", (route) => route.fulfill({
    contentType: "text/html",
    body: `<!doctype html><html lang="${lang}"><head><title>bookmark test</title></head><body>${body}</body></html>`,
  }));
  await page.goto("http://ai-bookmarks.test/");
  await mountBookmarkScript(page);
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

function transferControls(lang: "zh" | "en" = "zh"): string {
  const zh = lang === "zh";
  return `<div class="ai-bookmark-transfer" aria-label="${zh ? "收藏备份与迁移" : "Bookmark backup and transfer"}">
    <button hidden type="button" data-bookmark-export>${zh ? "导出 JSON" : "Export JSON"}</button>
    <button hidden type="button" data-bookmark-import>${zh ? "导入 JSON" : "Import JSON"}</button>
    <input hidden data-bookmark-import-file type="file" accept=".json,application/json" tabindex="-1" />
    <p data-bookmark-import-status role="status" aria-live="polite"></p>
  </div>`;
}

async function selectImportFile(page: Page, contents: string | Buffer, name = "bookmarks.json"): Promise<void> {
  await page.locator("[data-bookmark-import-file]").setInputFiles({
    name,
    mimeType: "application/json",
    buffer: Buffer.isBuffer(contents) ? contents : Buffer.from(contents),
  });
  await page.waitForFunction(() => {
    const input = document.querySelector<HTMLInputElement>("[data-bookmark-import-file]");
    return input?.value === "" && document.activeElement === document.querySelector("[data-bookmark-import]");
  });
}

async function savedBookmarks(page: Page): Promise<Bookmark[]> {
  return page.evaluate(() => JSON.parse(localStorage.getItem("zoro:ai-bookmarks:v1") ?? '{"items":[]}').items);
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

  for (const path of ["src/components/AiItemList.astro", "src/components/AiFeaturedPanel.astro"]) {
    const source = await read(path);
    assert.match(source, /AiFeedTimeline/);
  }
  const item = await read("src/components/AiFeedItem.astro");
  assert.match(item, /import AiBookmarkButton/);
  assert.match(item, /<li class="ai-feed-item" data-id=\{item\.id\} data-topic=\{item\.topic\}/);
  assert.match(item, /<time datetime=\{item\.d\}/);
  assert.match(item, /<span class="ai-item-source">\{item\.s\}<\/span>/);
  assert.match(item, /<AiBookmarkButton lang=\{lang\} \/>/);
  assert.match(item, /href=\{item\.u\}/);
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
  assert.match(source, /document\.addEventListener\("click"/);
  assert.match(source, /document\.addEventListener\("ai:feed-rendered"/);
  assert.match(source, /import \{ createFeedItem \} from "@\/lib\/ai-feed-dom"/);
  assert.match(source, /createFeedItem\(/);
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
  assert.match(await read("src/lib/ai-feed-dom.ts"), /noopener noreferrer/);
  assert.doesNotMatch(stripComments(source), /innerHTML/);

  const shell = await read("src/components/AiSectionShell.astro");
  assert.doesNotMatch(stripComments(shell), /import\s*\{\s*mountAiBookmarks\s*\}\s*from\s*"@\/entrypoints\/ai-bookmarks"/);
  assert.match(shell, /import\("@\/entrypoints\/ai-bookmarks"\)/);
  assert.match(shell, /if \(document\.querySelector\("\[data-bookmark-list\]"\) \|\| hasSavedBookmarks\) void loadBookmarks\(\)/);
  assert.match(shell, /closest<HTMLButtonElement>\("\[data-ai-bookmark\]"\)/);
  assert.equal((shell.match(/import\("@\/entrypoints\/ai-bookmarks"\)/g) ?? []).length, 1, "共享外壳只能动态挂载一次收藏逻辑");
});

test("共享外壳提供唯一存储提示出口，写入失败在真实 DOM 中显示 sessionOnly", browserTestOptions, async (t) => {
  const shell = await read("src/components/AiSectionShell.astro");
  assert.equal((shell.match(/<p data-bookmark-storage-warning/g) ?? []).length, 1);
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

test("真实 Chrome 动态搜索条目经 feed-rendered 同步后可收藏，重复挂载与事件不重复切换", browserTestOptions, async (t) => {
  const browser = await chromium.launch({ executablePath: chromePath, headless: true });
  t.after(() => browser.close());
  const page = await openBookmarkPage(browser, `
    <p data-bookmark-storage-warning hidden role="status" aria-live="polite"></p>
    <ul>${bookmarkRow("a")}</ul>
  `);
  await page.evaluate("window.mountAiBookmarks(); window.mountAiBookmarks();");
  await page.evaluate((row) => {
    document.querySelector("ul")?.insertAdjacentHTML("beforeend", row);
    document.dispatchEvent(new CustomEvent("ai:feed-rendered"));
    document.dispatchEvent(new CustomEvent("ai:feed-rendered"));
  }, bookmarkRow("b"));

  const dynamicButton = page.locator('[data-id="https://example.com/b"] [data-ai-bookmark]');
  await dynamicButton.waitFor({ state: "visible" });
  await dynamicButton.click();
  assert.deepEqual((await savedBookmarks(page)).map((entry) => entry.id), ["https://example.com/b"]);
  assert.equal(await dynamicButton.getAttribute("aria-pressed"), "true");

  await dynamicButton.click();
  assert.deepEqual(await savedBookmarks(page), [], "重复 mount/listener 不能让一次点击切换两次");
});

test("双语备份控件默认隐藏，状态使用 live region 并插入两个收藏列表前", async () => {
  const component = await read("src/components/AiBookmarkTransferControls.astro");
  assert.match(component, /const \{ lang = "zh" \} = Astro\.props/);
  assert.match(component, /<button hidden type="button" data-bookmark-export/);
  assert.match(component, /<button hidden type="button" data-bookmark-import/);
  assert.match(component, /<input hidden data-bookmark-import-file type="file" accept="\.json,application\/json" tabindex="-1"/);
  assert.match(component, /data-bookmark-import-status role="status" aria-live="polite"/);
  assert.match(component, /导出 JSON/);
  assert.match(component, /Export JSON/);
  assert.match(component, /\.ai-bookmark-transfer-button\[hidden\]\s*\{\s*display:\s*none\s*!important;?\s*\}/s);

  for (const [path, lang] of [
    ["src/pages/ai/starred.astro", "zh"],
    ["src/pages/en/ai/starred.astro", "en"],
  ] as const) {
    const page = await read(path);
    assert.match(page, /import AiBookmarkTransferControls from "@\/components\/AiBookmarkTransferControls\.astro"/);
    assert.ok(page.includes(`<AiBookmarkTransferControls lang="${lang}" />`));
    assert.ok(page.indexOf("<AiBookmarkTransferControls") < page.indexOf('data-bookmark-list class='));
  }
});

test("真实 Chrome 导出 Blob 下载，空收藏禁用且内容可解析", browserTestOptions, async (t) => {
  const browser = await chromium.launch({ executablePath: chromePath, headless: true });
  t.after(() => browser.close());
  const page = await openBookmarkPage(browser, `
    ${transferControls()}
    <p data-bookmark-storage-warning hidden role="status" aria-live="polite"></p>
    <p data-bookmark-count></p><p data-bookmark-empty hidden></p>
    <ul data-bookmark-list></ul><ul>${bookmarkRow("a")}</ul>
  `);
  assert.equal(await page.locator("[data-bookmark-export]").isHidden(), true);
  assert.equal(await page.locator("[data-bookmark-import]").isHidden(), true);
  await page.evaluate("window.mountAiBookmarks()");
  assert.equal(await page.locator("[data-bookmark-export]").isVisible(), true);
  assert.equal(await page.locator("[data-bookmark-export]").isDisabled(), true);
  assert.equal(await page.locator("[data-bookmark-import]").isVisible(), true);

  await page.click("[data-ai-bookmark]");
  assert.equal(await page.locator("[data-bookmark-export]").isEnabled(), true);
  const downloadPromise = page.waitForEvent("download");
  await page.locator("[data-bookmark-export]").click();
  const download = await downloadPromise;
  assert.match(download.suggestedFilename(), /^zoro-ai-bookmarks-\d{4}-\d{2}-\d{2}\.json$/);
  const exported = JSON.parse(await readFile((await download.path())!, "utf8"));
  assert.equal(exported.version, 1);
  assert.equal(exported.items.length, 1);
  assert.equal(exported.items[0].id, "https://example.com/a");
});

test("真实 Chrome 导入重算 ID、严格合并、重复导入且刷新后保留", browserTestOptions, async (t) => {
  const browser = await chromium.launch({ executablePath: chromePath, headless: true });
  t.after(() => browser.close());
  const page = await openBookmarkPage(browser, `
    ${transferControls()}<p data-bookmark-count></p><p data-bookmark-empty hidden></p>
    <ul data-bookmark-list></ul>
  `);
  await page.evaluate("window.mountAiBookmarks(); window.mountAiBookmarks();");
  const legacy = {
    ...item,
    id: "ignored-by-import",
    url: "https://www.example.com/a/?utm_source=file",
  };
  const backup = JSON.stringify({ version: 1, items: [legacy] });
  await selectImportFile(page, backup);
  assert.match(await page.locator("[data-bookmark-import-status]").textContent() ?? "", /新增 1/);
  assert.equal((await savedBookmarks(page)).length, 1);
  assert.equal((await savedBookmarks(page))[0]?.id, "https://example.com/a");

  await selectImportFile(page, backup);
  assert.match(await page.locator("[data-bookmark-import-status]").textContent() ?? "", /未变更 1/);
  assert.equal((await savedBookmarks(page)).length, 1);

  await selectImportFile(page, JSON.stringify({
    version: 1,
    items: [{ ...legacy, title: "newer", savedAt: "2027-01-01T00:00:00.000Z" }],
  }));
  assert.match(await page.locator("[data-bookmark-import-status]").textContent() ?? "", /更新 1/);
  assert.equal((await savedBookmarks(page))[0]?.title, "newer");

  await page.reload();
  await mountBookmarkScript(page);
  await page.evaluate("window.mountAiBookmarks()");
  assert.match(await page.locator("[data-bookmark-list]").textContent() ?? "", /newer/);
  assert.equal(await page.locator("[data-bookmark-remove]").count(), 1);
});

test("真实 Chrome 分类损坏、版本、超大、非法日期 URL 和读取失败且恢复焦点", browserTestOptions, async (t) => {
  const browser = await chromium.launch({ executablePath: chromePath, headless: true });
  t.after(() => browser.close());
  const page = await openBookmarkPage(browser, `
    ${transferControls()}<p data-bookmark-count></p><p data-bookmark-empty hidden></p>
    <ul data-bookmark-list></ul>
  `);
  await page.evaluate("window.mountAiBookmarks()");
  const status = page.locator("[data-bookmark-import-status]");
  assert.equal(await status.getAttribute("role"), "status");
  assert.equal(await status.getAttribute("aria-live"), "polite");

  for (const [contents, pattern] of [
    ["{bad", /损坏|格式/],
    [JSON.stringify({ version: 2, items: [] }), /版本/],
    [Buffer.alloc(512 * 1024 + 1, 32), /512 KiB/],
    [JSON.stringify({ version: 1, items: [] }), /没有可导入的有效收藏/],
    [JSON.stringify({ version: 1, items: [
      { ...item, date: "2026-02-30" },
      { ...item, url: "javascript:alert(1)" },
    ] }), /无效 2/],
  ] as const) {
    await selectImportFile(page, contents);
    assert.match(await status.textContent() ?? "", pattern);
    assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute("data-bookmark-import")), true);
    assert.equal(await page.locator("[data-bookmark-import-file]").inputValue(), "");
  }
  assert.equal((await savedBookmarks(page)).length, 0);

  await page.evaluate(() => {
    Object.assign(window, { originalBookmarkFileText: File.prototype.text });
    File.prototype.text = () => Promise.reject(new Error("read blocked"));
  });
  await selectImportFile(page, JSON.stringify({ version: 1, items: [item] }));
  assert.match(await status.textContent() ?? "", /无法读取/);
  assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute("data-bookmark-import")), true);
  await page.evaluate(() => {
    File.prototype.text = (window as unknown as { originalBookmarkFileText: typeof File.prototype.text }).originalBookmarkFileText;
  });
});

test("真实 Chrome 满 200 条仍更新已有 ID，并明确报告 capDropped", browserTestOptions, async (t) => {
  const browser = await chromium.launch({ executablePath: chromePath, headless: true });
  t.after(() => browser.close());
  const page = await openBookmarkPage(browser, `
    ${transferControls()}<p data-bookmark-count></p><p data-bookmark-empty hidden></p>
    <ul data-bookmark-list></ul>
  `);
  const current = Array.from({ length: MAX_BOOKMARKS }, (_, index) => ({
    ...item,
    id: `https://example.com/${index}`,
    url: `https://example.com/${index}`,
    savedAt: new Date(index + 1).toISOString(),
  }));
  await page.evaluate((value) => localStorage.setItem("zoro:ai-bookmarks:v1", value), JSON.stringify({ version: 1, items: current }));
  await page.evaluate("window.mountAiBookmarks()");
  await selectImportFile(page, JSON.stringify({ version: 1, items: [
    { ...item, id: "ignored", url: "https://example.com/0", savedAt: "2027-01-01T00:00:00.000Z" },
    { ...item, id: "also-ignored", url: "https://example.com/new", savedAt: "2027-01-02T00:00:00.000Z" },
  ] }));
  const status = await page.locator("[data-bookmark-import-status]").textContent() ?? "";
  assert.match(status, /更新 1/);
  assert.match(status, /容量未保存 1/);
  assert.match(status, /有合法条目未保存/);
  const stored = await savedBookmarks(page);
  assert.equal(stored.length, MAX_BOOKMARKS);
  assert.ok(stored.some((entry) => entry.id === "https://example.com/199"));
  assert.ok(!stored.some((entry) => entry.id === "https://example.com/new"));
});

test("真实 Chrome 导入 XSS 只进入文本节点，存储失败仍显示 sessionOnly", browserTestOptions, async (t) => {
  const browser = await chromium.launch({ executablePath: chromePath, headless: true });
  t.after(() => browser.close());
  const page = await openBookmarkPage(browser, `
    ${transferControls()}<p data-bookmark-storage-warning hidden role="status" aria-live="polite"></p>
    <p data-bookmark-count></p><p data-bookmark-empty hidden></p><ul data-bookmark-list></ul>
  `);
  await page.evaluate(() => {
    Object.assign(window, { bookmarkXss: 0 });
    Storage.prototype.setItem = () => { throw new DOMException("blocked", "QuotaExceededError"); };
  });
  await page.evaluate("window.mountAiBookmarks()");
  const payload = '<img src=x onerror="window.bookmarkXss=1">';
  await selectImportFile(page, JSON.stringify({ version: 1, items: [{ ...item, title: payload }] }));
  assert.match(await page.locator("[data-bookmark-import-status]").textContent() ?? "", /新增 1/);
  assert.doesNotMatch(await page.locator("[data-bookmark-import-status]").textContent() ?? "", /已持久化/);
  assert.match(await page.locator("[data-bookmark-storage-warning]").textContent() ?? "", /仅本次会话有效/);
  assert.equal(await page.locator("[data-bookmark-list] img").count(), 0);
  assert.match(await page.locator("[data-bookmark-list]").textContent() ?? "", /<img src=x/);
  assert.equal(await page.evaluate(() => (window as unknown as { bookmarkXss: number }).bookmarkXss), 0);
});

test("真实 Chrome 英文导入控件与五类计数可用", browserTestOptions, async (t) => {
  const browser = await chromium.launch({ executablePath: chromePath, headless: true });
  t.after(() => browser.close());
  const page = await openBookmarkPage(browser, `
    ${transferControls("en")}<p data-bookmark-count></p><p data-bookmark-empty hidden></p>
    <ul data-bookmark-list></ul>
  `, "en-US");
  await page.evaluate("window.mountAiBookmarks()");
  assert.equal(await page.locator("[data-bookmark-export]").textContent(), "Export JSON");
  assert.equal(await page.locator("[data-bookmark-import]").textContent(), "Import JSON");
  await selectImportFile(page, JSON.stringify({ version: 1, items: [item] }));
  const status = await page.locator("[data-bookmark-import-status]").textContent() ?? "";
  assert.match(status, /1 added/);
  assert.match(status, /0 updated/);
  assert.match(status, /0 unchanged/);
  assert.match(status, /0 invalid/);
  assert.match(status, /0 not saved/);
  assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute("data-bookmark-import")), true);
  const visibleTitle = page.locator("[data-bookmark-list] a.ai-feed-title");
  await visibleTitle.waitFor({ state: "visible" });
  assert.equal((await visibleTitle.textContent())?.trim(), "A", "英文收藏页必须显示英文标题而不是空链接");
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
