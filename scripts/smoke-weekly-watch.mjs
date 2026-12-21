#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { chromium } from "playwright";
import { chromePath } from "./lib/serve-dist.mjs";

const args = process.argv.slice(2);
const option = (name, fallback) =>
  args.find((arg) => arg.startsWith(`--${name}=`))?.split("=").slice(1).join("=") ?? fallback;
const base = option("base", "https://www.zorotreeking.online").replace(/\/$/, "");
const weekly = option("weekly", "/ai/weekly-2026-W51/");
const local = /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(base);
const browser = await chromium.launch({ executablePath: chromePath(), args: ["--no-sandbox"] });
const errors = [];

async function gotoOk(page, path) {
  const response = await page.goto(base + path, { waitUntil: "load", timeout: 60_000 });
  assert.equal(response?.status(), 200, path);
}

try {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));

  // 中文和英文都真实用键盘开合原生 details；禁用 JS，证明静态内容本身可用。
  for (const path of [weekly, `/en${weekly}`]) {
    await gotoOk(page, path);
    const details = page.locator("main details:visible").first();
    assert.equal(await details.count(), 1, `${path} 缺少 details`);
    const summary = details.locator("summary").first();
    await summary.focus();
    if (await details.getAttribute("open") !== null) await summary.press("Enter");
    await summary.press("Enter");
    assert.equal(await details.getAttribute("open"), "", `${path} Enter 应展开 details`);
    await summary.press("Enter");
    assert.equal(await details.getAttribute("open"), null, `${path} 再次 Enter 应收起 details`);
  }

  await gotoOk(page, `/en${weekly}`);
  const badLinks = await page.locator('.prose a[href^="/ai/"], .prose a[href^="/invest/"]').count();
  assert.equal(badLinks, 0, "英文周报语境不能跳回中文");

  await gotoOk(page, "/invest/us-market/");
  assert.equal(await page.locator('a[href="/invest/us-market/watch/"]').count(), 1, "主美股页缺归档入口");

  await gotoOk(page, "/invest/us-market/watch/");
  const dateLinks = await page
    .locator('main a[href^="/invest/us-market/watch/20"]')
    .evaluateAll((links) => links.map((link) => link.getAttribute("href")).filter(Boolean));
  assert.ok(dateLinks.length > 0, "归档索引至少要列出真实种子");
  assert.equal(new Set(dateLinks).size, dateLinks.length, "同一日期不能重复出现");
  const dates = dateLinks.map((href) => href.match(/watch\/(\d{4}-\d{2}-\d{2})\//)?.[1]);
  assert.deepEqual(dates, [...dates].sort().reverse(), "归档索引必须按日期倒序");

  const dateHref = dateLinks[0];
  const date = dates[0];
  assert.ok(dateHref && date);
  await gotoOk(page, dateHref);
  assert.match(await page.locator("h1").innerText(), new RegExp(date));
  assert.equal(await page.locator('section[aria-labelledby="watch-heading"]').count(), 1, "单日页要渲染共享判读");
  assert.equal(await page.locator("[data-us-dashboard], [data-us-initial]").count(), 0, "归档页不能挂载主面板客户端运行时");
  const adjacent = await page
    .locator('nav[aria-label="每日判读前后导航"] a')
    .evaluateAll((links) => links.map((link) => link.getAttribute("href")).filter(Boolean));
  for (const href of adjacent) {
    assert.ok(dateLinks.includes(href), `前后导航不能指向未归档记录：${href}`);
    await gotoOk(page, href);
  }
  await context.close();
  console.log(`✓ W51 中英 details、主美股入口、归档索引与 ${date} 单日页通过（JavaScript 禁用）`);

  if (args.includes("--refresh")) {
    const liveContext = await browser.newContext();
    // 把测试浏览器放在纽约常规交易时段，保留真实 60 秒 setInterval；不改变服务器或生产数据。
    await liveContext.addInitScript((iso) => {
      const NativeDate = Date;
      const nativeStart = NativeDate.now();
      const marketStart = NativeDate.parse(iso);
      class MarketOpenDate extends NativeDate {
        constructor(...values) {
          super(...(values.length ? values : [marketStart + NativeDate.now() - nativeStart]));
        }
        static now() {
          return marketStart + NativeDate.now() - nativeStart;
        }
      }
      globalThis.Date = MarketOpenDate;
    }, "2026-12-21T15:00:00Z");
    const live = await liveContext.newPage();
    live.on("pageerror", (error) => errors.push(error.message));
    let direction = -2;
    let apiCalls = 0;
    await live.route("**/api/market/us", async (route) => {
      apiCalls += 1;
      let data;
      if (local) {
        data = JSON.parse(await readFile(new URL("../src/data/us-market-latest.json", import.meta.url), "utf8"));
      } else {
        const response = await route.fetch();
        assert.equal(response.ok(), true, "线上行情接口必须可用");
        data = await response.json();
      }
      const now = Math.floor(Date.now() / 1000);
      data.ts = now;
      data.stale = false;
      data.partial = false;
      data.market.quote_ts = now;
      data.market.fetched_at = now;
      data.market.stale = false;
      data.market.partial = false;
      data.market.sectors = data.market.sectors.map((quote) => ({ ...quote, change_pct: direction, quote_ts: now }));
      await route.fulfill({ json: data });
    });
    const started = Date.now();
    await gotoOk(live, "/invest/us-market/");
    await live.waitForFunction(() => {
      const text = document.querySelector("[data-us-root]")?.textContent ?? "";
      return text.includes("偏恐慌") && text.includes("-2.00%");
    }, undefined, { timeout: 20_000 });
    assert.equal(apiCalls, 1, "首屏应只消费第一次拦截行情");
    console.log("✓ 首次行情：-2.00% 与「偏恐慌」同时出现");

    direction = 2;
    await live.waitForFunction(() => {
      const text = document.querySelector("[data-us-root]")?.textContent ?? "";
      return text.includes("偏贪婪") && text.includes("+2.00%");
    }, undefined, { timeout: 75_000 });
    assert.ok(apiCalls >= 2, "第二次结论必须来自 60 秒后的再次请求");
    const elapsed = Math.round((Date.now() - started) / 1000);
    assert.ok(elapsed >= 55, `刷新等待不足 60 秒：${elapsed}s`);
    console.log(`✓ ${elapsed}s 后刷新：+2.00% 与「偏贪婪」同时出现（API ${apiCalls} 次）`);
    await liveContext.close();
  }
  assert.deepEqual(errors, [], "浏览器不应产生 pageerror");
} finally {
  await browser.close();
}
