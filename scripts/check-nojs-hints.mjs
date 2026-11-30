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
  }

  if (failures.length) {
    console.error(`❌ ${failures.length} 个页面在关脚本时没有任何说明：`);
    for (const failure of failures.slice(0, 15)) console.error(`  ${failure}`);
    process.exit(1);
  }
  console.log(`✅ no-JS 兜底说明齐全（扫描 ${files.length} 个页面）`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
