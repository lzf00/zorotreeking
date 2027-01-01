#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const BASE_URL = (process.env.BASE_URL || "http://127.0.0.1:4321").replace(/\/$/, "");
const OUT_DIR = process.env.AI_WORKSPACE_OUT || "/tmp/ai-workspace-after";
const RESULT_FILE = path.join(OUT_DIR, "results.json");
const chromePath = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  chromium.executablePath(),
].filter((candidate) => typeof candidate === "string" && candidate.length > 0).find((candidate) => existsSync(candidate));

if (!chromePath) throw new Error("需要本机 Chrome/Chromium；可用 CHROME_PATH 指定 executablePath");
await mkdir(OUT_DIR, { recursive: true });

const report = {
  baseUrl: BASE_URL,
  buildSha: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  startedAt: new Date().toISOString(),
  browser: chromePath,
  checks: [],
  screenshots: [],
  status: "running",
};

async function saveReport() {
  await writeFile(RESULT_FILE, `${JSON.stringify(report, null, 2)}\n`, "utf8");
}

async function check(name, run) {
  try {
    const details = await run();
    report.checks.push({ name, status: "pass", ...(details ? { details } : {}) });
    console.log(`✓ ${name}${details ? ` ${JSON.stringify(details)}` : ""}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    report.checks.push({ name, status: "fail", error: message });
    console.error(`✗ ${name}: ${message}`);
  } finally {
    await saveReport();
  }
}

async function scenario(name, options, run) {
  await check(name, async () => {
    const context = await browser.newContext({
      viewport: options.viewport || { width: 1280, height: 900 },
      javaScriptEnabled: options.javaScriptEnabled !== false,
    });
    if (options.theme === "dark") {
      await context.addInitScript(() => localStorage.setItem("theme", "dark"));
    } else if (options.theme === "light") {
      await context.addInitScript(() => localStorage.setItem("theme", "light"));
    }
    if (options.preventExternal) {
      await context.addInitScript(() => {
        document.addEventListener("click", (event) => {
          if (event.target instanceof Element && event.target.closest("a.ai-feed-title")) event.preventDefault();
        });
      });
    }
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    try {
      const details = await run(page, context);
      assert.deepEqual(pageErrors, [], `浏览器 pageerror: ${pageErrors.join(" | ")}`);
      return details;
    } finally {
      await context.close();
    }
  });
}

async function goto(page, route) {
  const response = await page.goto(`${BASE_URL}${route}`, { waitUntil: "networkidle" });
  assert.ok(response && response.ok(), `${route} HTTP ${response?.status()}`);
}

async function screenshot(page, name) {
  const file = path.join(OUT_DIR, `${name}.png`);
  await page.screenshot({ path: file, fullPage: true });
  report.screenshots.push(file);
  await saveReport();
}

async function assertNoOverflow(page) {
  const dimensions = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth,
  }));
  assert.ok(dimensions.scrollWidth <= dimensions.innerWidth + 1, `横向溢出 ${JSON.stringify(dimensions)}`);
  return dimensions;
}

async function waitForResults(page) {
  await page.waitForFunction(() => {
    const root = document.querySelector("[data-ai-feed-results]");
    const status = document.querySelector("[data-ai-feed-status]")?.textContent?.trim() ?? "";
    const params = new URLSearchParams(location.search);
    const search = document.querySelector("[data-ai-feed-search]");
    const topic = document.querySelector("[data-ai-feed-topic]");
    const source = document.querySelector("[data-ai-feed-source]");
    const unread = document.querySelector("[data-ai-feed-unread]");
    const controlsMatchUrl = (params.get("q") ?? "") === (search?.value.trim().slice(0, 120) ?? "")
      && (params.get("topic") ?? "") === (topic?.value ?? "")
      && (params.get("source") ?? "") === (source?.value ?? "")
      && (params.get("unread") === "1") === Boolean(unread?.checked);
    return controlsMatchUrl && root && !root.hasAttribute("hidden") && status.length > 0 && !/正在加载|Loading/.test(status);
  });
}

function resultIds(page) {
  return page.locator("[data-ai-feed-results] .ai-feed-item").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-id")));
}

function contrastRatio(foreground, background) {
  const luminance = (color) => {
    const channels = color.match(/[\d.]+/g)?.slice(0, 3).map((value) => Number(value) / 255);
    if (!channels || channels.length !== 3) throw new Error(`无法解析颜色 ${color}`);
    const [r, g, b] = channels.map((channel) => channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const light = Math.max(luminance(foreground), luminance(background));
  const dark = Math.min(luminance(foreground), luminance(background));
  return (light + 0.05) / (dark + 0.05);
}

const browser = await chromium.launch({ executablePath: chromePath, headless: true });
const viewports = [
  { width: 1280, height: 900 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
];
const routes = [
  ["/ai/", "home"],
  ["/ai/all/", "all"],
  ["/ai/topics/", "topics"],
  ["/ai/models/", "models"],
  ["/ai/events/", "events"],
  ["/ai/starred/", "starred"],
];

try {
  for (const viewport of viewports) {
    for (const [route, name] of routes) {
      await scenario(`layout ${name} ${viewport.width}px light`, { viewport, theme: "light" }, async (page) => {
        await goto(page, route);
        const dimensions = await assertNoOverflow(page);
        assert.equal(await page.locator("html").getAttribute("lang"), "zh-CN");
        assert.equal(await page.evaluate(() => document.documentElement.classList.contains("dark")), false);
        await screenshot(page, `${name}-${viewport.width}-light`);
        return dimensions;
      });
    }
    await scenario(`layout home ${viewport.width}px dark`, { viewport, theme: "dark" }, async (page) => {
      await goto(page, "/ai/");
      const dimensions = await assertNoOverflow(page);
      assert.equal(await page.evaluate(() => document.documentElement.classList.contains("dark")), true);
      await screenshot(page, `home-${viewport.width}-dark`);
      return dimensions;
    });
    await scenario(`layout English home ${viewport.width}px`, { viewport, theme: "light" }, async (page) => {
      await goto(page, "/en/ai/");
      const dimensions = await assertNoOverflow(page);
      assert.equal(await page.locator("html").getAttribute("lang"), "en");
      await screenshot(page, `home-en-${viewport.width}-light`);
      return dimensions;
    });
  }

  await scenario("no-JS keeps SSR feed and pagination", { viewport: viewports[2], javaScriptEnabled: false }, async (page) => {
    let indexRequests = 0;
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/ai/feed-index.json") indexRequests += 1;
    });
    await goto(page, "/ai/all/");
    await page.locator("[data-ai-feed-default] .ai-feed-item").first().waitFor({ state: "visible" });
    assert.equal(await page.locator("[data-ai-feed-default] .ai-feed-item").count(), 48);
    assert.equal(await page.locator("[data-ai-filter-form]").isHidden(), true);
    assert.equal(await page.locator("[data-ai-filter-open]").isHidden(), true);
    assert.equal(await page.locator("[data-ai-feed-default] nav").first().isVisible(), true);
    assert.equal(indexRequests, 0);
    await assertNoOverflow(page);
    await screenshot(page, "nojs-all-390");
    return { indexRequests };
  });

  await scenario("no-JS hides empty bookmark transfer card", { viewport: viewports[2], javaScriptEnabled: false }, async (page) => {
    await goto(page, "/ai/starred/");
    assert.equal(await page.locator("[data-bookmark-transfer]").isHidden(), true);
    assert.equal(await page.locator("noscript").isVisible(), true);
    await screenshot(page, "nojs-starred-390");
  });

  for (const route of ["/ai/", "/ai/models/"]) {
    await scenario(`200% text zoom ${route}`, { viewport: viewports[2], theme: "light" }, async (page) => {
      await goto(page, route);
      await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
      const dimensions = await assertNoOverflow(page);
      await screenshot(page, `zoom-${route.includes("models") ? "models" : "home"}-390`);
      return dimensions;
    });
  }

  await scenario("feed module loads on demand without losing SSR read or first input", { theme: "light", preventExternal: true }, async (page) => {
    const moduleRequests = [];
    page.on("request", (request) => {
      const pathname = new URL(request.url()).pathname;
      if (pathname.endsWith("/entrypoints/ai-feed.ts") || /\/ai-feed(?:\.[\w-]+)*\.js$/.test(pathname)) moduleRequests.push(request.url());
    });
    await page.route("**/*ai-feed*", async (route) => {
      if (!route.request().url().includes("feed-index.json")) await new Promise((resolve) => setTimeout(resolve, 250));
      await route.continue();
    });
    await goto(page, "/ai/all/");
    assert.equal(moduleRequests.length, 0, "首屏仍请求了完整 feed 模块");
    const ssrRow = page.locator("[data-ai-feed-default] .ai-feed-item").first();
    const ssrId = await ssrRow.getAttribute("data-id");
    await ssrRow.locator("[data-ai-bookmark]").click();
    await page.waitForFunction(() => document.querySelector("[data-ai-bookmark]")?.getAttribute("aria-pressed") === "true");
    assert.equal(await ssrRow.locator("[data-ai-bookmark]").getAttribute("aria-pressed"), "true");
    await ssrRow.locator("a.ai-feed-title").click();
    assert.equal(await ssrRow.getAttribute("data-read"), "true");
    assert.equal(moduleRequests.length, 0, "SSR 已读不应依赖完整 feed 模块");

    const search = page.locator("[data-ai-feed-search]");
    await search.focus();
    await search.fill("Agent");
    await waitForResults(page);
    assert.ok(moduleRequests.length > 0, "聚焦后没有按需加载 feed 模块");
    assert.match(page.url(), /q=Agent/);
    assert.ok(await page.locator("[data-ai-feed-results] .ai-feed-item").count() > 0);
    return { moduleRequests: moduleRequests.length, ssrId };
  });

  await scenario("digest article without feed does not request bookmark module", { theme: "light" }, async (page) => {
    const bookmarkRequests = [];
    page.on("request", (request) => {
      if (request.url().includes("ai-bookmarks")) bookmarkRequests.push(request.url());
    });
    await goto(page, "/ai/digest-2026-12-31/");
    assert.equal(await page.locator("[data-ai-feed], [data-ai-bookmark], [data-bookmark-list]").count(), 0);
    assert.deepEqual(bookmarkRequests, []);
  });

  await scenario("lazy search renders 48 then 96 on explicit load more", { theme: "light" }, async (page) => {
    let indexRequests = 0;
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/ai/feed-index.json") indexRequests += 1;
    });
    await goto(page, "/ai/all/");
    assert.equal(indexRequests, 0, "首屏预加载了检索索引");
    await page.locator("[data-ai-feed-search]").fill("Agent");
    await waitForResults(page);
    assert.equal(indexRequests, 1);
    assert.equal(await page.locator("[data-ai-feed-results] .ai-feed-item").count(), 48);
    assert.match(page.url(), /q=Agent/);
    await page.locator("[data-ai-feed-more]").click();
    await page.waitForFunction(() => document.querySelectorAll("[data-ai-feed-results] .ai-feed-item").length === 96);
    assert.match(await page.locator("[data-ai-feed-status]").textContent() ?? "", /96/);
    await screenshot(page, "search-load-more-1280");
    return { indexRequests, firstBatch: 48, secondBatch: 96 };
  });

  await scenario("query+topic+source AND, empty state and URL restoration", { theme: "light" }, async (page) => {
    await goto(page, "/ai/all/");
    await page.locator("[data-ai-feed-search]").fill("Agent");
    await waitForResults(page);
    await page.locator("[data-ai-feed-topic]").selectOption("agents");
    await page.locator("[data-ai-feed-source]").selectOption("arxiv");
    await waitForResults(page);
    const rows = page.locator("[data-ai-feed-results] .ai-feed-item");
    assert.ok(await rows.count() > 0);
    for (const row of await rows.evaluateAll((entries) => entries.map((entry) => ({
      topic: entry.getAttribute("data-topic"),
      source: entry.querySelector(".ai-item-source")?.textContent,
    })))) {
      assert.equal(row.topic, "agents");
      assert.equal(row.source, "arxiv");
    }
    assert.match(page.url(), /q=Agent/);
    assert.match(page.url(), /topic=agents/);
    assert.match(page.url(), /source=arxiv/);

    await page.reload({ waitUntil: "networkidle" });
    await waitForResults(page);
    assert.equal(await page.locator("[data-ai-feed-search]").inputValue(), "Agent");
    assert.equal(await page.locator("[data-ai-feed-topic]").inputValue(), "agents");
    assert.equal(await page.locator("[data-ai-feed-source]").inputValue(), "arxiv");
    await page.locator("[data-ai-feed-search]").fill("zz-no-such-ai-record-9f3e7");
    await waitForResults(page);
    assert.equal(await page.locator("[data-ai-feed-results] .ai-feed-item").count(), 0);
    assert.match(await page.locator("[data-ai-feed-status]").textContent() ?? "", /没有找到/);
    await screenshot(page, "search-empty-1280");
  });

  await scenario("failed index request preserves clickable SSR feed", { theme: "light" }, async (page) => {
    await page.route("**/ai/feed-index.json", (route) => route.fulfill({ status: 500, body: "forced failure" }));
    await goto(page, "/ai/all/");
    const ssrLink = page.locator("[data-ai-feed-default] a.ai-feed-title").first();
    await ssrLink.waitFor({ state: "visible" });
    const originalHref = await ssrLink.getAttribute("href");
    await page.locator("[data-ai-feed-search]").fill("Agent");
    await page.waitForFunction(() => /暂时不可用/.test(document.querySelector("[data-ai-feed-status]")?.textContent ?? ""));
    assert.equal(await page.locator("[data-ai-feed-default]").isVisible(), true);
    assert.equal(await page.locator("[data-ai-feed-results]").isHidden(), true);
    assert.equal(await page.locator("[data-ai-feed-default] a.ai-feed-title").first().getAttribute("href"), originalHref);
    assert.match(originalHref ?? "", /^https?:\/\//);
    await screenshot(page, "search-failure-ssr-1280");
  });

  await scenario("search chunk failure exposes a retryable error and recovers", { theme: "light" }, async (page) => {
    await page.route("**/*ai-feed*", (route) => route.abort());
    await goto(page, "/ai/all/");
    await page.locator("[data-ai-feed-search]").focus();
    await page.waitForFunction(() => document.querySelector("[data-ai-feed-status]")?.textContent?.includes("检索模块加载失败"));
    assert.equal(await page.locator("[data-ai-feed-default]").isVisible(), true);
    await page.unroute("**/*ai-feed*");
    await page.locator("[data-ai-feed-search]").fill("Agent");
    await waitForResults(page);
    return { retrySucceeded: true };
  });

  await scenario("bookmark chunk failure clears pending and retries successfully", { theme: "light", viewport: viewports[2] }, async (page) => {
    await page.route("**/*ai-bookmarks*", (route) => route.abort());
    await goto(page, "/ai/");
    const button = page.locator("[data-ai-bookmark]").first();
    await button.click();
    await page.waitForFunction(() => document.querySelector("[data-bookmark-storage-warning]")?.textContent?.includes("收藏模块加载失败"));
    assert.equal(await button.getAttribute("data-ai-bookmark-pending"), null);
    await page.unroute("**/*ai-bookmarks*");
    await button.click();
    await page.waitForFunction(() => document.querySelector("[data-ai-bookmark]")?.getAttribute("aria-pressed") === "true");
    return { pendingCleared: true, retrySucceeded: true };
  });

  await scenario("search debounce and reset cancellation on a real keyboard", { theme: "light" }, async (page) => {
    await goto(page, "/ai/all/");
    await page.locator("[data-ai-feed-search]").focus();
    await page.waitForFunction(() => document.querySelector("[data-ai-feed-results]")?.getAttribute("data-ai-feed-mounted") === "true");
    await page.evaluate(() => {
      Object.assign(window, { workspaceRenderCount: 0 });
      document.addEventListener("ai:feed-rendered", () => {
        const probe = window;
        probe.workspaceRenderCount += 1;
      });
    });
    await page.locator("[data-ai-feed-search]").pressSequentially("Agent", { delay: 40 });
    await page.waitForTimeout(50);
    assert.equal(await page.evaluate(() => window.workspaceRenderCount), 0);
    await page.waitForFunction(() => window.workspaceRenderCount === 1);
    await page.locator("[data-ai-feed-search]").fill("x");
    await page.locator("[data-ai-feed-reset]").click();
    await page.waitForTimeout(250);
    assert.equal(await page.locator("[data-ai-feed-default]").isVisible(), true);
    assert.equal(await page.locator("[data-ai-feed-results]").isHidden(), true);
  });

  await scenario("cross-tab storage redraw restores unread focus", { theme: "light", preventExternal: true }, async (pageA, context) => {
    const pageB = await context.newPage();
    for (const page of [pageA, pageB]) {
      await goto(page, "/ai/all/?q=Agent&unread=1");
      await waitForResults(page);
    }
    const firstId = await pageA.locator("[data-ai-feed-results] .ai-feed-item").first().getAttribute("data-id");
    const secondId = await pageA.locator("[data-ai-feed-results] .ai-feed-item").nth(1).getAttribute("data-id");
    await pageB.locator(`[data-ai-feed-results] [data-id="${firstId}"] a.ai-feed-title`).focus();
    await pageA.locator(`[data-ai-feed-results] [data-id="${firstId}"] a.ai-feed-title`).click();
    await pageB.waitForFunction((id) => {
      const active = document.activeElement;
      return active?.matches("a.ai-feed-title") && active.closest("li")?.getAttribute("data-id") === id;
    }, secondId);
    return { firstId, secondId };
  });

  for (const theme of ["light", "dark"]) {
    await scenario(`read title and summary contrast ${theme}`, { theme, preventExternal: true }, async (page) => {
      await goto(page, "/ai/all/");
      await page.locator("[data-ai-feed-search]").fill("Agent");
      await waitForResults(page);
      const first = page.locator("[data-ai-feed-results] .ai-feed-item").first();
      await first.locator("a.ai-feed-title").click();
      assert.equal(await first.getAttribute("data-read"), "true");
      const colors = await first.evaluate((row) => {
        const card = row.querySelector(".ai-feed-card");
        const summary = document.createElement("p");
        summary.className = "ai-feed-summary";
        summary.textContent = "Contrast probe";
        card?.append(summary);
        return {
          title: getComputedStyle(row.querySelector(".ai-feed-title")).color,
          summary: getComputedStyle(summary).color,
          background: getComputedStyle(card).backgroundColor,
        };
      });
      const titleRatio = contrastRatio(colors.title, colors.background);
      const summaryRatio = contrastRatio(colors.summary, colors.background);
      assert.ok(titleRatio >= 4.5, `标题对比度 ${titleRatio}`);
      assert.ok(summaryRatio >= 4.5, `摘要对比度 ${summaryRatio}`);
      return { titleRatio, summaryRatio };
    });
  }

  await scenario("dynamic bookmark/read, unread URL restore and saved-page reuse", { theme: "light", preventExternal: true }, async (page) => {
    await goto(page, "/ai/all/");
    await page.locator("[data-ai-feed-search]").fill("Agent");
    await waitForResults(page);
    const first = page.locator("[data-ai-feed-results] .ai-feed-item").first();
    const id = await first.getAttribute("data-id");
    assert.ok(id);
    await first.locator("[data-ai-bookmark]").click();
    await page.waitForFunction(() => document.querySelector("[data-ai-feed-results] [data-ai-bookmark]")?.getAttribute("aria-pressed") === "true");
    assert.equal(await first.locator("[data-ai-bookmark]").getAttribute("aria-pressed"), "true");
    await first.locator("a.ai-feed-title").click();
    assert.equal(await first.getAttribute("data-read"), "true");
    await page.locator("[data-ai-feed-unread]").check();
    await page.waitForFunction((readId) => !Array.from(document.querySelectorAll("[data-ai-feed-results] .ai-feed-item"))
      .some((row) => row.getAttribute("data-id") === readId), id);
    assert.match(page.url(), /unread=1/);

    await page.reload({ waitUntil: "networkidle" });
    await waitForResults(page);
    assert.equal((await resultIds(page)).includes(id), false, "刷新后已读条目重新出现在未读结果");
    await page.locator("[data-ai-feed-unread]").uncheck();
    await waitForResults(page);
    const restored = page.locator(`[data-ai-feed-results] [data-id="${id}"]`);
    await restored.waitFor();
    assert.equal(await restored.getAttribute("data-read"), "true");
    await page.waitForFunction(() => document.querySelector("[data-ai-feed-results] [data-ai-bookmark]")?.getAttribute("aria-pressed") === "true");
    assert.equal(await restored.locator("[data-ai-bookmark]").getAttribute("aria-pressed"), "true");

    await goto(page, "/ai/starred/");
    const saved = page.locator(`[data-bookmark-list] [data-id="${id}"]`);
    await saved.waitFor({ state: "visible" });
    assert.equal(await saved.getAttribute("data-read"), "true");
    assert.equal(await saved.locator("[data-bookmark-remove]").count(), 1);
    assert.ok(((await saved.locator("a.ai-feed-title").textContent()) ?? "").trim().length > 0);
    await saved.locator("[data-bookmark-remove]").click();
    assert.equal(await page.locator(`[data-bookmark-list] [data-id="${id}"]`).count(), 0);
    return { id, restoredRead: true, restoredBookmark: true };
  });

  await scenario("English search and bookmark title stay visible", { theme: "light" }, async (page) => {
    await goto(page, "/en/ai/all/");
    await page.locator("[data-ai-feed-search]").fill("Agent");
    await waitForResults(page);
    const title = page.locator("[data-ai-feed-results] a.ai-feed-title").first();
    assert.ok(((await title.textContent()) ?? "").trim().length > 0);
    assert.match((await title.getAttribute("href")) ?? "", /^https?:\/\//);
    await page.evaluate(() => {
      localStorage.setItem("zoro:ai-bookmarks:v1", JSON.stringify({ version: 1, items: [{
        id: "https://example.com/english-title",
        title: "Visible English bookmark title",
        url: "https://example.com/english-title",
        source: "arxiv",
        date: "2026-12-31",
        savedAt: "2027-01-01T00:00:00.000Z",
        topic: "agents",
      }] }));
    });
    await goto(page, "/en/ai/starred/");
    const savedTitle = page.locator("[data-bookmark-list] a.ai-feed-title");
    await savedTitle.waitFor({ state: "visible" });
    assert.equal((await savedTitle.textContent())?.trim(), "Visible English bookmark title");
  });

  await scenario("mobile navigation, filter dialog, Escape and focus restoration", { viewport: viewports[2], theme: "light" }, async (page) => {
    await goto(page, "/ai/");
    const moreOpen = page.locator("[data-ai-more-open]");
    await moreOpen.click();
    assert.equal(await page.locator("[data-ai-more-dialog]").evaluate((dialog) => dialog.open), true);
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("[data-ai-more-dialog]").evaluate((dialog) => dialog.open), false);
    await page.waitForFunction(() => document.activeElement?.hasAttribute("data-ai-more-open"));
    assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute("data-ai-more-open")), true);
    await moreOpen.click();
    await page.locator("[data-ai-more-close]").click();
    await page.waitForFunction(() => document.activeElement?.hasAttribute("data-ai-more-open"));
    assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute("data-ai-more-open")), true);

    await goto(page, "/ai/all/");
    await page.keyboard.press("/");
    await page.waitForFunction(() => document.querySelector("[data-ai-filter-dialog]")?.open === true);
    await page.waitForFunction(() => document.activeElement?.hasAttribute("data-ai-feed-search"));
    assert.equal(await page.locator("[data-ai-filter-dialog]").evaluate((dialog) => dialog.open), true);
    assert.equal(await page.locator("[data-search-overlay]").count(), 0, "AI 筛选快捷键不能同时打开全站搜索");
    assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute("data-ai-feed-search")), true);
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("[data-ai-filter-dialog]").evaluate((dialog) => dialog.open), false);
    await page.waitForFunction(() => document.activeElement?.hasAttribute("data-ai-filter-open"));
    assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute("data-ai-filter-open")), true);
    await page.locator("[data-ai-filter-open]").click();
    await page.locator("[data-ai-filter-close]").click();
    await page.waitForFunction(() => document.activeElement?.hasAttribute("data-ai-filter-open"));
    assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute("data-ai-filter-open")), true);
    await screenshot(page, "mobile-dialog-focus-390");
  });

  report.status = report.checks.some((entry) => entry.status === "fail") ? "failed" : "passed";
} catch (error) {
  report.status = "failed";
  report.fatal = error instanceof Error ? error.stack : String(error);
  console.error(error);
} finally {
  report.finishedAt = new Date().toISOString();
  report.summary = {
    total: report.checks.length,
    passed: report.checks.filter((entry) => entry.status === "pass").length,
    failed: report.checks.filter((entry) => entry.status === "fail").length,
  };
  await saveReport();
  await browser.close();
}

console.log(`AI workspace: ${report.summary.passed}/${report.summary.total} passed → ${RESULT_FILE}`);
if (report.status !== "passed") process.exitCode = 1;
