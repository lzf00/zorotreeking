/**
 * 关掉 JavaScript 时，交互区域不能只是「空着」（第 251 轮）。
 *
 * 事故：路书地图、相册地图、留言表单、Giscus 评论区都依赖脚本；关掉脚本后它们是无说明的
 * 空白（地图）或点了没反应的控件（表单）。第 245 轮给相册地图补过一句说明，其余三处漏了。
 * 这里守两件事：判定逻辑本身对，以及四个组件在源码里确实带了说明。
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { MOUNTS, missingNoJsHints } from "../scripts/check-nojs-hints.mjs";
import { stripComments } from "./lib/source-text";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const hint = "<noscript><p>地图需要 JavaScript，文字版行程在下方。</p></noscript>";

test("missingNoJsHints：有挂载点 + 有说明 = 通过", () => {
  assert.deepEqual(missingNoJsHints(`<div data-route-map></div>${hint}`), []);
});

test("missingNoJsHints：有挂载点但没说明 = 抓出来", () => {
  const missing = missingNoJsHints("<div data-route-map></div>");
  assert.deepEqual(missing.map((m) => m.label), ["路书地图"]);
});

test("missingNoJsHints：说明里不提脚本不算数（读者不知道为什么空）", () => {
  assert.equal(missingNoJsHints("<div data-gb-form></div><noscript>留言板</noscript>").length, 1);
});

test("missingNoJsHints：没有挂载点的页面不需要说明", () => {
  assert.deepEqual(missingNoJsHints("<main>纯静态</main>"), []);
});

test("四个依赖脚本的区域在源码里都有 no-JS 说明", async () => {
  const sources: Record<string, string> = {
    "data-route-map": "src/components/travel/AliRouteMap.astro",
    "data-photo-map": "src/components/PhotoMap.astro",
    "data-gb-form": "src/components/GuestbookBoard.astro",
    "giscus.app/client.js": "src/components/Giscus.astro",
  };
  assert.deepEqual(
    Object.keys(sources),
    MOUNTS.filter((m) => m.marker !== "giscus.app/client.js").map((m) => m.marker).concat("giscus.app/client.js"),
    "挂载点清单与这里保持一致，别悄悄加新的依赖脚本区域",
  );
  for (const [marker, file] of Object.entries(sources)) {
    const text = stripComments(await read(file));
    assert.ok(text.includes(marker), `${file} 里应有 ${marker}`);
    // 说明可能是字面量，也可能来自变量（AliRouteMap 把文案提成了 noscriptHint 常量），
    // 所以只要求「有 noscript + 整个文件里提到 JavaScript」。
    assert.match(text, /<noscript>/, `${file} 缺少 no-JS 说明`);
    assert.match(text, /JavaScript/, `${file} 的说明里要提到 JavaScript`);
  }
});

// ── 第 258 轮：默认 opacity:0、靠 JS 显形的内容 ─────────────────────────────
// 事故：/hike/travel/ali-grand-loop-2026/ 的 60 个 .reveal 块由 IntersectionObserver 加 .on
// 才显形，关脚本时整页空白，而旁边的 noscript 还写着「下方内容不依赖脚本，可读」。
import { JS_ONLY_REVEAL, REVEAL_RESET, hidesContentWithoutJs } from "../scripts/check-nojs-hints.mjs";

test("页面用 opacity:0 藏正文、又没有 noscript 还原 → 判为 JS-only 内容", () => {
  const html = `<style>.reveal{opacity:0;transform:translateY(18px)}</style><section class="reveal">正文</section>`;
  assert.equal(hidesContentWithoutJs(html), true);
});

test("有 noscript 还原样式就不算（允许 !important 压过作用域优先级）", () => {
  const html = [
    `<style>.reveal{opacity:0}</style>`,
    `<noscript><style is:inline>.ali-guide .reveal{opacity:1!important;transform:none!important}</style></noscript>`,
    `<section class="reveal">正文</section>`,
  ].join("");
  assert.equal(hidesContentWithoutJs(html), false);
});

test("noscript 里只有文案、没有还原样式 → 仍然判失败（说明文字救不了空白页）", () => {
  const html = [
    `<style>.reveal{opacity:0}</style>`,
    `<noscript><p>需要 JavaScript 才能看地图</p></noscript>`,
    `<section class="reveal">正文</section>`,
  ].join("");
  assert.equal(hidesContentWithoutJs(html), true);
});

test("没有 .reveal 隐藏规则的页面不受影响（不能误伤）", () => {
  const html = `<style>.reveal{opacity:1}</style><section class="reveal">正文</section>`;
  assert.equal(hidesContentWithoutJs(html), false);
});

test("noscript 里的规则必须是静态文本（Astro 不插值，写成模板串会原样输出）", async () => {
  const source = await readFile(new URL("../src/components/travel/AliGrandLoopGuide.astro", import.meta.url), "utf8");
  // 注释里也提到了 <noscript>，不去掉注释会从注释开始匹配（第一版就这么红了一次）
  const noscript = stripComments(source).match(/<noscript>([\s\S]*?)<\/noscript>/)?.[1] ?? "";
  assert.match(noscript, /<style[^>]*>\s*\.ali-guide \.reveal\{opacity:1!important/);
  assert.doesNotMatch(noscript, /\{`/, "noscript 里不要用模板字符串插值（Astro 会当纯文本）");
});

test("常量口径自检：JS_ONLY_REVEAL 只认 opacity:0，REVEAL_RESET 只认 opacity:1", () => {
  assert.ok(JS_ONLY_REVEAL.test(".reveal{opacity: 0}"));
  assert.ok(!JS_ONLY_REVEAL.test(".reveal{opacity: 0.5}"));
  assert.ok(REVEAL_RESET.test(".reveal{opacity:1!important}"));
  assert.ok(!REVEAL_RESET.test(".reveal{opacity:0}"));
});
