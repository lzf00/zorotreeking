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
