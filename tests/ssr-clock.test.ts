import assert from "node:assert/strict";
import { stripComments } from "./lib/source-text";
import { readFile } from "node:fs/promises";
import test from "node:test";

const SCRIPT = new URL("../scripts/check-ssr-clock.mjs", import.meta.url);
const HOLDINGS_VIEW = new URL("../src/lib/holdings-view.ts", import.meta.url);
const INVEST_ENTRY = new URL("../src/entrypoints/invest-widgets.ts", import.meta.url);
const ETF_SHELL = new URL("../src/components/EtfLiveTurnover.astro", import.meta.url);
const ETF_CLIENT = new URL("../src/entrypoints/etf-turnover.ts", import.meta.url);
const PKG = new URL("../package.json", import.meta.url);

test("SSR 时钟文案检查收的是「时钟推导」的文案，并给出改法", async () => {
  const src = await readFile(SCRIPT, "utf8");
  assert.match(src, /净值发布窗口/);
  assert.match(src, /（未开盘）/);
  assert.match(src, /mounted/, "报错信息要指向挂载后再渲染");
  assert.match(src, /process\.exit\(1\)/);
});

test("持仓块的时钟文案（净值发布窗口）只在运行时输出（第 237 轮转原生）", async () => {
  const view = await readFile(HOLDINGS_VIEW, "utf8");
  const entry = await readFile(INVEST_ENTRY, "utf8");
  // 渲染器不许自己判断窗口：构建时传 null，客户端才传 isFundNavRefreshWindow()
  assert.match(view, /options\.inNavWindow != null/, "净值窗口文案要用注入的 inNavWindow 包住");
  assert.match(view, /export const navWindowOpen = \(\)[^=]*=> isFundNavRefreshWindow\(\)/, "窗口判断要收敛到一处");
  assert.match(entry, /inNavWindow: navWindowOpen\(\)/, "入口在运行时算窗口，再交给渲染器");
  assert.match(entry, /windowOpen: navWindowOpen/, "轮询也要用同一个窗口判断");
  // 渲染器里不许出现「读时钟」的写法
  assert.doesNotMatch(stripComments(view), /new Date\(\)|Date\.now\(/, "渲染器不许读时钟，否则 SSR 与客户端不一致");
});

test("原生版的 ETF 表：SSR 不写任何时钟文案，全部在运行时填（第 232 轮）", async () => {
  const shell = await readFile(ETF_SHELL, "utf8");
  const client = await readFile(ETF_CLIENT, "utf8");
  // 外壳里不许调用时钟：SSR 出来的 HTML 必须与「现在几点」无关。
  for (const banned of ["chinaMarketPhase", "isChinaATradingHours", "new Date(", "Date.now("]) {
    assert.ok(!shell.includes(banned), `外壳里出现了 ${banned}，SSR 文案会随构建时刻漂移`);
  }
  // 原生模块没有 SSR/水合之分，但仍要在运行时才读时钟（并写进 data-market-note）。
  assert.match(client, /chinaMarketPhase\(\)/);
  assert.match(client, /noteSlot\.textContent/, "时段文案要写进 data-market-note，而不是在 SSR 里渲染");
  assert.match(shell, /<span data-market-note><\/span>/, "SSR 里这个 span 必须是空的");
});

test("门禁里有 check:ssr-clock（静态扫描，跑在 build 之后）", async () => {
  const pkg = JSON.parse(await readFile(PKG, "utf8")) as { scripts: Record<string, string> };
  assert.ok(pkg.scripts["check:ssr-clock"], "要有独立脚本");
  assert.match(pkg.scripts.gate, /check:ssr-clock/, "gate 要跑它");
  assert.ok(
    pkg.scripts.gate.indexOf("npm run build") < pkg.scripts.gate.indexOf("check:ssr-clock"),
    "必须 build 之后再扫 HTML",
  );
});

test("「（非今日）」进了 SSR 黑名单，而且有跨天动态场景兜底（第 216 轮）", async () => {
  const script = await readFile(new URL("../scripts/check-ssr-clock.mjs", import.meta.url), "utf8");
  assert.match(script, /（非今日）/, "新鲜度后缀必须进黑名单，否则又会被写回 SSR");

  const smoke = await readFile(new URL("../scripts/check-interactions.mjs", import.meta.url), "utf8");
  assert.match(smoke, /跨天访问：行情页都不许 hydration 报错/, "要有跨天访问的动态场景");
  for (const route of ["/invest/", "/invest/etf/", "/invest/us-market/"]) {
    assert.ok(smoke.includes(`"${route}"`), `跨天场景要覆盖 ${route}`);
  }
  assert.match(smoke, /10 \* 24 \* 3600 \* 1000/, "场景要真的把时钟拨走");
});

test("美股页也不在渲染里读时钟（第 216 轮：它当时每次跨天访问都抛 #418）", async () => {
  // 第 235 轮：markup 搬到共享渲染器 —— 渲染器必须**完全不读时钟**，now 由调用方注入
  const view = await readFile(new URL("../src/lib/us-market-view.ts", import.meta.url), "utf8");
  const viewCode = stripComments(view);
  assert.equal((viewCode.match(/Date\.now\(\)/g) ?? []).length, 0, "渲染器不许读时钟");
  assert.equal((viewCode.match(/new Date\(/g) ?? []).length, 0, "渲染器不许构造 Date");
  assert.match(viewCode, /nowMs: number \| null/, "now 要由调用方传入");
  assert.match(viewCode, /nowMs === null[\s\S]{0,200}absoluteStamp/, "构建时（nowMs=null）只写绝对日期");
  assert.match(viewCode, /function formatQuoteTime\([\s\S]{0,160}nowMs: number \| null\)/, "formatQuoteTime 要接 now");

  // 客户端入口只在一处取 now（首屏渲染与每次重绘），且不在模块顶层
  const entry = stripComments(await readFile(new URL("../src/entrypoints/us-market.ts", import.meta.url), "utf8"));
  const entryClockReads = entry.match(/Date\.now\(\)/g) ?? [];
  assert.equal(entryClockReads.length, 1, `入口里 Date.now() 只该出现一次，现在 ${entryClockReads.length} 次`);
  const paintAt = entry.indexOf("const paint = ");
  assert.ok(paintAt > 0 && entry.indexOf("Date.now()") > paintAt, "取 now 要在绘制函数里，不能进模块顶层");
});

test("黑名单的例外是「静态文档正文」，不是「让渲染读时钟」（第 216 轮）", async () => {
  const src = await readFile(new URL("../scripts/check-ssr-clock.mjs", import.meta.url), "utf8");
  const allow = /const ALLOW = \[([\s\S]*?)\];/.exec(src)?.[1] ?? "";
  for (const [frag, why] of [["changelog/index.html", "更新日志"], ["now/index.html", "「现在」页"]]) {
    assert.ok(allow.includes(frag), `${why} 的例外要登记`);
  }
  // 例外只能登记「整页 + 具体文案」，不能写成空文案（那等于关掉这项检查）
  for (const line of allow.split("\n").filter((l) => l.trim().startsWith("["))) {
    assert.ok(line.includes("（非今日）"), `例外必须写明具体文案：${line.trim()}`);
  }
});

test("更新日志分页的静态正文也享受例外（第 216 轮）", async () => {
  const src = await readFile(new URL("../scripts/check-ssr-clock.mjs", import.meta.url), "utf8");
  assert.match(src, /\["changelog\/", "（非今日）"\]/, "分页更新日志的静态正文也必须被例外覆盖");
});
