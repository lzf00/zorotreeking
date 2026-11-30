import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const SCRIPT = new URL("../scripts/check-ssr-clock.mjs", import.meta.url);
const HOLDINGS = new URL("../src/components/LiveHoldings.tsx", import.meta.url);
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

test("React 版的实时组件把时钟文案挡在挂载之后", async () => {
  const src = await readFile(HOLDINGS, "utf8");
  assert.match(src, /const \[mounted, setMounted\] = useState\(false\)/, "LiveHoldings 要有 mounted 状态");
  assert.match(src, /useEffect\(\(\) => setMounted\(true\), \[\]\)/, "LiveHoldings 要在挂载后 setMounted");
  assert.match(src, /mounted &&/, "LiveHoldings 的时钟文案要用 mounted 包住");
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
  const { stripComments } = await import("./lib/source-text");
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
