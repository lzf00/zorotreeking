#!/usr/bin/env node
/**
 * 关掉 JavaScript 时，交互区域有没有说清楚（第 251 轮）。
 *
 * 全站有四处「没有脚本就等于空」的区域：路书地图（`data-route-map`）、相册地图
 * （`data-photo-map`）、留言表单（`data-gb-form`）、Giscus 评论区。第 245 轮给相册地图
 * 补过说明，其余三处一直没补 —— 关脚本的人看到的是一块空色块或一个点了没反应的表单，
 * 而且**没有任何提示**，最容易被读成"这个网站坏了"。
 *
 * 这个检查只看产出物：谁的页面里有这些挂载点，就必须同时有一个提到「需要 JavaScript」
 * 的 `<noscript>`。它不判断文案好坏（那是人的事），只保证"空白旁边有一句话"。
 *
 * 第 258 轮补第二类：**默认隐藏、靠 JS 才显形的内容**。`/hike/travel/ali-grand-loop-2026/`
 * 的 60 个 `.reveal` 块在 CSS 里是 `opacity:0`，只有 IntersectionObserver 加上 `.on` 才可见 ——
 * 关脚本时整页正文是空白，而旁边还写着「下方的逐日道路……不依赖脚本，信息完整可读」。
 * 所以：页面里只要定义了 `.reveal{opacity:0`，就必须有一段 noscript 样式把它还原。
 */
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIST = "dist";

/** 挂载点 → 人话名字（出现即代表该区域离了脚本就空） */
export const MOUNTS = [
  { marker: "data-route-map", label: "路书地图" },
  { marker: "data-photo-map", label: "相册地图" },
  { marker: "data-gb-form", label: "留言表单" },
  { marker: "giscus.app/client.js", label: "Giscus 评论区" },
];

/**
 * 「默认不可见、靠 JS 显形」的样式特征。命中即代表：关脚本时这块内容是空白。
 * 只认 `opacity:0`（`display:none` 由组件自己决定，不在本检查范围）。
 */
export const JS_ONLY_REVEAL = /\.reveal\s*\{[^}]*opacity\s*:\s*0(?![.\d])/;

/** noscript 里必须有还原样式的规则（允许带 !important，因为作用域样式优先级更高） */
export const REVEAL_RESET = /\.reveal\s*\{[^}]*opacity\s*:\s*1/;

/** `<noscript>` 里必须提到脚本，否则读者不知道空白是因为脚本 */
export const HINT = /需要\s*JavaScript|need(?:s)? JavaScript|require[sd]? JavaScript/i;

/**
 * 纯函数：一页 HTML 里哪些挂载点缺少 no-JS 说明（给测试用，也方便将来换判定口径）。
 * @param {string} html
 * @returns {{ marker: string, label: string }[]}
 */
export function missingNoJsHints(html, mounts = MOUNTS, hint = HINT) {
  const noscripts = [...html.matchAll(/<noscript>([\s\S]*?)<\/noscript>/g)].map((m) => m[1]);
  return mounts.filter(({ marker }) => html.includes(marker) && !noscripts.some((body) => hint.test(body)));
}

/**
 * 纯函数：页面是否「用 JS 才显示内容、却又没有 noscript 还原」。
 * @param {string} html
 * @returns {boolean}
 */
export function hidesContentWithoutJs(html, revealRule = JS_ONLY_REVEAL, resetRule = REVEAL_RESET) {
  if (!revealRule.test(html)) return false;
  const noscripts = [...html.matchAll(/<noscript>([\s\S]*?)<\/noscript>/g)].map((m) => m[1]);
  return !noscripts.some((body) => resetRule.test(body));
}

async function walk(dir, out = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(full, out);
    else if (entry.name.endsWith(".html")) out.push(full);
  }
  return out;
}

/**
 * 只在本文件被直接执行时扫产出物。
 *
 * 事故（就在本轮）：这个脚本先被 `tests/nojs-hints.test.ts` import 来测纯函数，
 * 顶层就 `await walk("dist")` —— 本地有 dist 所以绿，CI 里 `npm test` 跑在 `build` 之前、
 * 没有 dist，整个测试文件直接 ENOENT 崩掉，部署卡在第 11 步 "Unit and guard tests"。
 * 教训：**想到可以被 import 的脚本，一律加 main guard**，别让 import 产生副作用。
 */
async function main() {
  const failures = [];
  const files = await walk(DIST);
  for (const file of files) {
  const html = await readFile(file, "utf8");
    for (const { label } of missingNoJsHints(html)) {
      failures.push(`${file.replace(`${DIST}/`, "/")}：有${label}，但没有提到「需要 JavaScript」的 <noscript>`);
    }
    if (hidesContentWithoutJs(html)) {
      failures.push(`${file.replace(`${DIST}/`, "/")}：内容默认 opacity:0 靠 JS 显形，但没有 noscript 还原样式（关脚本=空白页）`);
    }
  }

  if (failures.length) {
    console.error(`❌ ${failures.length} 个页面在关脚本时没有任何说明：`);
    for (const failure of failures.slice(0, 15)) console.error(`  ${failure}`);
    process.exit(1);
  }
  console.log(`✅ no-JS 兜底说明齐全（扫描 ${files.length} 个页面）`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
