import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build } from "esbuild";
import { chromium, type Browser, type Page } from "playwright";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const chromeCandidates = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  chromium.executablePath(),
].filter((path): path is string => typeof path === "string" && path.length > 0);
const chromePath = chromeCandidates.find((path) => existsSync(path));
const browserTestOptions = { skip: chromePath ? false : "需要本机 Chrome 或 Chromium" };

const maliciousTitle = '\"><img src=x onerror=alert(1)>';
const quoteInjectionUrl = 'https://example.com/?x=" onmouseover=alert(1)';
const javascriptUrl = "javascript:alert(1)";
const maliciousError = '<img src=x onerror=alert(1)>';

let entryBundle: Promise<string> | undefined;
let viewBundle: Promise<string> | undefined;

function browserBundle(entryPoint: string, globalName: string): Promise<string> {
  return build({
    absWorkingDir: projectRoot,
    entryPoints: [entryPoint],
    bundle: true,
    write: false,
    format: "iife",
    globalName,
    platform: "browser",
    target: "es2022",
    tsconfig: fileURLToPath(new URL("../tsconfig.json", import.meta.url)),
  }).then((bundled) => bundled.outputFiles[0]!.text);
}

async function openChatPage(browser: Browser): Promise<{ page: Page; dialogs: string[] }> {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const dialogs: string[] = [];
  page.on("dialog", async (dialog) => {
    dialogs.push(dialog.message());
    await dialog.dismiss();
  });
  // 未显式 mock 的请求一律阻断，包括恶意图片的 /x，测试不能依赖真实网络。
  await page.route("**/*", (route) => route.abort("blockedbyclient"));
  await page.route("http://ai-chat.test/", (route) => route.fulfill({
    contentType: "text/html",
    body: '<!doctype html><html lang="zh-CN"><head><title>chat source test</title></head><body><div id="chat"></div></body></html>',
  }));
  await page.route("http://ai-chat.test/api/models", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({ models: ["Kimi-K2.5"], default: "Kimi-K2.5" }),
  }));
  await page.goto("http://ai-chat.test/");
  return { page, dialogs };
}

async function mountChat(page: Page): Promise<void> {
  entryBundle ??= browserBundle("src/entrypoints/ai-chat.ts", "AiChat");
  await page.addScriptTag({ content: await entryBundle });
  await page.evaluate("window.mountAiChat = AiChat.mountAiChat");
  await page.evaluate("window.mountAiChat(document.getElementById('chat'))");
}

async function mountView(page: Page): Promise<void> {
  viewBundle ??= browserBundle("src/lib/chat-view.ts", "ChatView");
  await page.addScriptTag({ content: await viewBundle });
}

async function mockChatEvents(page: Page, events: Array<Record<string, unknown>>): Promise<void> {
  const body = `${events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("")}data: [DONE]\n\n`;
  await page.route("http://ai-chat.test/api/chat", (route) => route.fulfill({
    contentType: "text/event-stream",
    body,
  }));
}

async function sendMessage(page: Page): Promise<void> {
  await page.locator("[data-chat-input]").fill("测试来源");
  await page.locator("[data-chat-input]").press("Enter");
}

async function settleImages(page: Page): Promise<void> {
  await page.waitForFunction(() => [...document.images].every((image) => image.complete));
}

test("真实 Chrome：来源、历史与错误信息不能注入 DOM 或脚本", browserTestOptions, async (t) => {
  const browser = await chromium.launch({ executablePath: chromePath, headless: true });
  t.after(() => browser.close());

  await t.test("恶意来源标题只保留原文，不创建 img、不执行 alert", async () => {
    const { page, dialogs } = await openChatPage(browser);
    await mockChatEvents(page, [
      { type: "sources", sources: [{ title: maliciousTitle, url: "https://example.com/" }] },
      { type: "content", text: "**安全回答**" },
    ]);
    await mountChat(page);
    await sendMessage(page);
    await page.locator(".zc-source").waitFor();
    await page.locator(".zc-text strong").waitFor();
    await settleImages(page);

    const result = {
      images: await page.locator(".zc-sources img").count(),
      label: await page.locator(".zc-source-name").textContent(),
      sourceCount: await page.locator(".zc-source").count(),
      answer: await page.locator(".zc-text strong").textContent(),
      dialogs,
    };
    assert.deepEqual(result, {
      images: 0,
      label: maliciousTitle,
      sourceCount: 1,
      answer: "安全回答",
      dialogs: [],
    }, JSON.stringify(result));
  });

  await t.test("URL 引号不能注入事件属性，链接文本与 URL 原样保留", async () => {
    const { page, dialogs } = await openChatPage(browser);
    await mockChatEvents(page, [
      { type: "sources", sources: [{ title: "引用来源", url: quoteInjectionUrl }] },
      { type: "content", text: "完成" },
    ]);
    await mountChat(page);
    await sendMessage(page);
    const link = page.locator(".zc-source");
    await link.waitFor();
    await link.hover();

    const result = {
      hrefAttribute: await link.getAttribute("href"),
      hrefProperty: await link.evaluate((element) => (element as HTMLAnchorElement).href),
      mouseover: await link.getAttribute("onmouseover"),
      label: await link.locator(".zc-source-name").textContent(),
      dialogs,
    };
    assert.deepEqual(result, {
      hrefAttribute: quoteInjectionUrl,
      hrefProperty: new URL(quoteInjectionUrl).href,
      mouseover: null,
      label: "引用来源",
      dialogs: [],
    }, JSON.stringify(result));
  });

  await t.test("javascript URL 不进入来源卡片 href", async () => {
    const { page, dialogs } = await openChatPage(browser);
    await mountView(page);
    await page.evaluate((message) => {
      const view = (window as unknown as { ChatView: { createBubble: (value: unknown) => HTMLElement } }).ChatView;
      document.body.append(view.createBubble(message));
    }, {
      role: "assistant",
      text: "回答",
      html: "回答",
      sources: [{ title: "危险链接", url: javascriptUrl }],
    });

    const link = page.locator(".zc-source");
    await link.waitFor();
    const result = {
      hrefAttribute: await link.getAttribute("href"),
      protocol: await link.evaluate((element) => (element as HTMLAnchorElement).protocol),
      label: await link.locator(".zc-source-name").textContent(),
      dialogs,
    };
    assert.deepEqual(result, {
      hrefAttribute: "#",
      protocol: "http:",
      label: "危险链接",
      dialogs: [],
    }, JSON.stringify(result));
  });

  await t.test("相对 URL 按解析后 origin 拒绝 TAB/反斜杠跨源，绝对 HTTP(S) 仍允许", async () => {
    const { page } = await openChatPage(browser);
    const cases = [
      { url: "/safe/path", href: "/safe/path", origin: "http://ai-chat.test" },
      { url: "https://example.com/safe", href: "https://example.com/safe", origin: "https://example.com" },
      { url: "http://example.com/safe", href: "http://example.com/safe", origin: "http://example.com" },
      { url: "/\\evil.example/x", href: "#", origin: "http://ai-chat.test" },
      { url: "/\\\\evil.example/x", href: "#", origin: "http://ai-chat.test" },
      { url: "/\t/evil.example/x", href: "#", origin: "http://ai-chat.test" },
      { url: "/\t\\evil.example/x", href: "#", origin: "http://ai-chat.test" },
    ];
    for (const item of cases.slice(3)) {
      assert.notEqual(new URL(item.url, "http://ai-chat.test").origin, "http://ai-chat.test", `攻击夹具未跨源：${JSON.stringify(item.url)}`);
    }

    await mountView(page);
    await page.evaluate((items) => {
      const view = (window as unknown as { ChatView: { createBubble: (value: unknown) => HTMLElement } }).ChatView;
      for (const [index, item] of items.entries()) {
        document.body.append(view.createBubble({
          role: "assistant",
          text: "回答",
          html: "回答",
          sources: [{ title: `链接 ${index}`, url: item.url }],
        }));
      }
    }, cases);
    await page.locator(".zc-source").nth(cases.length - 1).waitFor();

    const actual = await page.locator(".zc-source").evaluateAll((elements) => elements.map((element) => ({
      href: element.getAttribute("href"),
      origin: (element as HTMLAnchorElement).origin,
    })));
    assert.deepEqual(actual, cases.map(({ href, origin }) => ({ href, origin })), JSON.stringify(actual));
  });

  await t.test("localStorage 历史重放经过同样的来源消毒", async () => {
    const { page, dialogs } = await openChatPage(browser);
    await page.evaluate(({ historyKey, title, quoteUrl, jsUrl }) => {
      localStorage.setItem(historyKey, JSON.stringify([{
        role: "assistant",
        text: "历史回答",
        sources: [
          { title, url: quoteUrl },
          { title: "历史危险链接", url: jsUrl },
        ],
      }]));
    }, { historyKey: "zoro-chat-history", title: maliciousTitle, quoteUrl: quoteInjectionUrl, jsUrl: javascriptUrl });
    await mountChat(page);
    await page.locator(".zc-source").nth(1).waitFor();
    await settleImages(page);

    const sources = await page.locator(".zc-source").evaluateAll((elements) => elements.map((element) => ({
      href: element.getAttribute("href"),
      mouseover: element.getAttribute("onmouseover"),
      label: element.querySelector(".zc-source-name")?.textContent,
    })));
    const result = {
      images: await page.locator(".zc-sources img").count(),
      sources,
      title: await page.locator(".zc-sources-title").textContent(),
      dialogs,
    };
    assert.deepEqual(result, {
      images: 0,
      sources: [
        { href: quoteInjectionUrl, mouseover: null, label: maliciousTitle },
        { href: "#", mouseover: null, label: "历史危险链接" },
      ],
      title: "参考来源 · 2",
      dialogs: [],
    }, JSON.stringify(result));
  });

  await t.test("流式错误信息使用文本节点而不是 HTML", async () => {
    const { page, dialogs } = await openChatPage(browser);
    await mockChatEvents(page, [{ type: "error", text: maliciousError }]);
    await mountChat(page);
    await sendMessage(page);
    await page.locator(".zc-text--error").waitFor();
    await settleImages(page);

    const result = {
      images: await page.locator(".zc-text--error img").count(),
      text: await page.locator(".zc-text--error").textContent(),
      dialogs,
    };
    assert.deepEqual(result, {
      images: 0,
      text: `请求失败：${maliciousError}`,
      dialogs: [],
    }, JSON.stringify(result));
  });

  await t.test("回答 Markdown、DOMPurify、流式更新与 sources 数量保持原契约", async () => {
    const { page, dialogs } = await openChatPage(browser);
    await mockChatEvents(page, [
      { type: "content", text: "**加粗**" },
      {
        type: "sources",
        sources: [
          { title: "来源一", url: "https://example.com/one" },
          { title: "来源二", url: "https://example.com/two" },
        ],
      },
      { type: "content", text: "与*流式*更新<img src=x onerror=alert(1)>" },
    ]);
    await mountChat(page);
    await sendMessage(page);
    await page.locator(".zc-source").nth(1).waitFor();
    await page.locator(".zc-text em").waitFor();
    await settleImages(page);

    const result = {
      strong: await page.locator(".zc-text strong").textContent(),
      emphasis: await page.locator(".zc-text em").textContent(),
      answerDangerousAttributes: await page.locator(".zc-text img").evaluateAll((images) => images.flatMap((image) =>
        [...image.attributes]
          .filter((attribute) => /^on/i.test(attribute.name) || /javascript:/i.test(attribute.value))
          .map((attribute) => `${attribute.name}=${attribute.value}`),
      )),
      sourceCount: await page.locator(".zc-source").count(),
      sourceTitle: await page.locator(".zc-sources-title").textContent(),
      dialogs,
    };
    assert.deepEqual(result, {
      strong: "加粗",
      emphasis: "流式",
      answerDangerousAttributes: [],
      sourceCount: 2,
      sourceTitle: "参考来源 · 2",
      dialogs: [],
    }, JSON.stringify(result));
  });
});
