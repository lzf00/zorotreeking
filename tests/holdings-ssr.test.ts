import assert from "node:assert/strict";
import { stripComments } from "./lib/source-text";
import { readFile } from "node:fs/promises";
import test from "node:test";

const COMPONENT = new URL("../src/lib/holdings-view.ts", import.meta.url);

test("持仓表不能在水合前交白卷（曾有 420px 骨架屏，线上 CLS 0.073）", async () => {
  const src = await readFile(COMPONENT, "utf8");
  assert.ok(!src.includes("h-[420px]"), "骨架屏会让首屏高度从 420px 长到 ~1000px，把下面板块全推下去");
  assert.ok(!/if \(!quotes\) \{\s*return/.test(src), "加载中也要把表格画出来（缺的格子用破折号）");
  assert.match(src, /row\.nav != null \? fmt\(row\.nav, 4\) : L\.none/, "缺净值时写破折号，不是空行");
  assert.match(src, /holdingsFailure/, "失败时只加提示条，不要整块不渲染");
});

test(" hydrated 与 SSR 用同一份表格结构", async () => {
  const src = await readFile(COMPONENT, "utf8");
  // rows 必须无条件由 holdings 推导出来（不是 quotes 有值才算）
  assert.match(src, /const rows = computeHoldingRows\(holdings, state\.quotes, dataMode\)/);
});

test("ETF 成交表也不能交白卷（曾有 360px 骨架屏，CLS 0.066）", async () => {
  // 第 232 轮：从 React 岛改成 Astro 外壳（SSR 12 行）+ 原生模块填格子。
  const shell = await readFile(new URL("../src/components/EtfLiveTurnover.astro", import.meta.url), "utf8");
  const client = await readFile(new URL("../src/entrypoints/etf-turnover.ts", import.meta.url), "utf8");
  assert.ok(!shell.includes("h-[360px]"), "骨架屏会在拿到数据后塌缩");
  assert.match(shell, /import registryJson from "@\/data\/etf-registry\.json"/, "SSR 的表格行来自 etf-registry.json");
  assert.match(shell, /<tr data-etf-row=\{item\.code\}/, "12 行必须由构建时数据无条件渲染出来");
  assert.match(shell, /data-cell="price" class="[^"]*">—</, "缺的格子先显示破折号，不是空白行");
  // 原生模块只按 code 回填，永不重排 DOM —— 行序就是 SSR 顺序。
  // 按 code 找行：registry 里有的直接回填，没有的按模板追加到末尾（不插队）。
  assert.match(client, /ensureRow\(item\.code, item\.name\)/, "回填前先按 code 定位行");
  assert.match(client, /const known = rows\.get\(code\)/, "已有的行按 code 查表命中");
  assert.match(client, /tbody\.append\(tr\)/, "未知代码只能追加到表尾");
  assert.doesNotMatch(stripComments(client), /\.sort\(/, "行序不能跟接口排行走（否则每 60s 重排一次，CLS 0.077）");
  assert.doesNotMatch(stripComments(client), /innerHTML\s*=/, "整块重写 innerHTML 会把行的身份和焦点一起丢掉");
});

test("行情岛卡片/说明恒高，名字长度不再影响行高（/en/invest/ 位移 0.074 的修法）", async () => {
  // 第 236 轮：指数栏搬到共享渲染器（src/lib/invest-widgets-view.ts）
  const src = await readFile(new URL("../src/lib/invest-widgets-view.ts", import.meta.url), "utf8");
  assert.match(src, /truncate" title="\$\{esc\(indexName/, "指数名要截断成一行");
  assert.match(src, /min-h-\[34px\]/, "说明文字要固定两行高度");
  // 时段文案只由客户端给（closed 由入口算），构建时传 false
  assert.match(src, /if \(options\.closed\)/, "时段文案要按 closed 标记输出");
});

test("两个图表（净值线 / 持仓环）是构建时画好的 SVG，不引入 recharts（第 237 轮）", async () => {
  const net = await readFile(new URL("../src/components/NetValueChart.astro", import.meta.url), "utf8");
  const pie = await readFile(new URL("../src/components/HoldingsPie.astro", import.meta.url), "utf8");
  for (const [name, src] of [["NetValueChart", net], ["HoldingsPie", pie]] as const) {
    assert.ok(!/<script/.test(src), `${name} 里不许有客户端脚本，图必须构建时画完`);
    assert.match(src, /role="img"/, `${name} 的 SVG 要有可读名称`);
    assert.match(src, /<title>/, `${name} 用原生 title 做悬停提示（读屏也能读）`);
    assert.doesNotMatch(stripComments(src), /from ["']recharts["']/, `${name} 不许再引 recharts`);
  }
  // 全仓库不许再 import recharts：那是 202 KB React 之外最大的一块图表运行时
  const page = await readFile(new URL("../src/pages/en/invest/index.astro", import.meta.url), "utf8");
  assert.doesNotMatch(stripComments(page), /client:(load|idle|visible|only)/, "英文投资页不该再有岛");
});
