import assert from "node:assert/strict";
import test from "node:test";

import { renderUsMarketDashboard } from "../src/lib/us-market-view";
import {
  deriveUsMacroJudgement,
  isUsRegularMarketHours,
  mergeUsMarketDashboardData,
  type UsMarketDashboardData,
} from "../src/lib/us-market";

test("weak inflation and payroll surprises produce a dovish judgement", () => {
  const result = deriveUsMacroJudgement({
    cpi: { actual: 3.5, expected: 3.8, previous: 4.2 },
    payroll: { actual: -23, expected: 83, previous: 20 },
    unemployment: { actual: 4.1, expected: null, previous: 4.2 },
  });

  assert.deepEqual(result, {
    stance: "dovish",
    label: "偏鸽",
    employment: "就业降温",
    inflation: "通胀降温",
    policy: "降息压力上升",
    confidence: "full",
    summary: "本月通胀与就业数据均低于市场预期，美联储降息压力上升。",
  });
});

test("missing consensus is disclosed as limited confidence instead of being invented", () => {
  const result = deriveUsMacroJudgement({
    cpi: { actual: 2.8, expected: null, previous: 2.9 },
    payroll: { actual: 105, expected: null, previous: 147 },
    unemployment: { actual: 4.2, expected: null, previous: 4.1 },
  });

  assert.equal(result.stance, "dovish");
  assert.equal(result.confidence, "limited");
  assert.match(result.summary, /一致预期暂缺/);
});

test("US regular-session detection uses New York time across daylight saving time", () => {
  assert.equal(isUsRegularMarketHours(new Date("2026-08-11T13:29:00Z")), false);
  assert.equal(isUsRegularMarketHours(new Date("2026-08-11T13:30:00Z")), true);
  assert.equal(isUsRegularMarketHours(new Date("2026-08-11T20:00:00Z")), true);
  assert.equal(isUsRegularMarketHours(new Date("2026-08-11T20:01:00Z")), false);
  assert.equal(isUsRegularMarketHours(new Date("2026-01-12T14:30:00Z")), true);
  assert.equal(isUsRegularMarketHours(new Date("2026-08-15T15:00:00Z")), false);
});

test("partial live responses retain the last verified macro snapshot", () => {
  const previousMacro = { source: "bls", cpi: { actual: 3.5 } };
  const previous = {
    ok: true,
    ts: 1,
    partial: false,
    stale: true,
    issues: [],
    macro: previousMacro,
    market: null,
  } as UsMarketDashboardData;
  const live = {
    ok: true,
    ts: 2,
    partial: true,
    stale: false,
    issues: ["macro: upstream denied"],
    macro: null,
    market: { source: "eastmoney_delayed", requested: 23, succeeded: 23 },
  } as UsMarketDashboardData;

  const merged = mergeUsMarketDashboardData(previous, live);

  assert.equal(merged.macro, previousMacro);
  assert.equal(merged.market, live.market);
  assert.equal(merged.partial, true);
  assert.equal(merged.stale, true);
});

test("US dashboard renders the macro thermometer, trends, indices, sectors, and companies", () => {
  const point = (date: string, value: number) => ({ date, value });
  const html = renderUsMarketDashboard({
      ok: true,
      ts: 1786456000,
      partial: false,
      stale: false,
      issues: [],
      macro: {
        source: "bls",
        source_url: "https://www.bls.gov/developers/api_signature_v2.htm",
        fetched_at: 1786455000,
        cpi: { reference: "2026-06", actual: 3.5, expected: 3.8, previous: 4.2, preliminary: false },
        core_cpi: { reference: "2026-06", actual: 2.6, expected: null, previous: 2.9, preliminary: false },
        payroll: { reference: "2026-07", actual: -23, expected: 80, previous: 20, preliminary: true },
        unemployment: { reference: "2026-07", actual: 4.1, expected: null, previous: 4.2, preliminary: false },
        trends: {
          cpi: [point("2026-05", 4.2), point("2026-06", 3.5)],
          core_cpi: [point("2026-05", 2.9), point("2026-06", 2.6)],
          payroll: [point("2026-06", 20), point("2026-07", -23)],
          unemployment: [point("2026-06", 4.2), point("2026-07", 4.1)],
        },
        consensus: { source: "Test consensus", source_url: "https://example.com", updated_at: "2026-08-07T13:00:00Z" },
      },
      market: {
        source: "eastmoney_delayed",
        source_url: "https://quote.eastmoney.com/usstocklist.html",
        fetched_at: 1786456000,
        quote_ts: 1786455990,
        requested: 3,
        succeeded: 3,
        partial: false,
        indices: [{ symbol: "SPX", name: "标普 500", price: 7000.5, change: 17.2, change_pct: 0.25, quote_ts: 1786455990 }],
        sectors: [{ symbol: "XLK", name: "信息技术", price: 185.9, change: -0.38, change_pct: -0.2, quote_ts: 1786455990 }],
        companies: [{ symbol: "AAPL", name: "苹果", price: 305.9, change: -2.34, change_pct: -0.76, quote_ts: 1786455990 }],
      },
  }, { nowMs: null });

  assert.match(html, /美国经济温度计/);
  assert.match(html, /偏鸽/);
  assert.match(html, /实际/);
  assert.match(html, /3\.5%/);
  assert.match(html, /最近 12 个月趋势/);
  assert.match(html, /标普 500/);
  assert.match(html, /热门板块/);
  assert.match(html, /苹果/);
});

const SAMPLE = {
  ok: true,
  ts: 1786456000,
  partial: false,
  stale: true,
  issues: [],
  macro: {
    source: "bls",
    source_url: "https://www.bls.gov/developers/api_signature_v2.htm",
    fetched_at: 1786455000,
    stale: true,
    cpi: { reference: "2026-06", actual: 3.5, expected: 3.8, previous: 4.2, preliminary: false },
    core_cpi: { reference: "2026-06", actual: 2.6, expected: null, previous: 2.9, preliminary: false },
    payroll: { reference: "2026-07", actual: -23, expected: 80, previous: 20, preliminary: true },
    unemployment: { reference: "2026-07", actual: 4.1, expected: null, previous: 4.2, preliminary: false },
    trends: {
      cpi: [{ date: "2026-05", value: 4.2 }, { date: "2026-06", value: 3.5 }],
      core_cpi: [{ date: "2026-05", value: 2.9 }, { date: "2026-06", value: 2.6 }],
      payroll: [{ date: "2026-06", value: 20 }, { date: "2026-07", value: -23 }],
      unemployment: [{ date: "2026-06", value: 4.2 }, { date: "2026-07", value: 4.1 }],
    },
    consensus: { source: "Test consensus", source_url: "https://example.com", updated_at: "2026-05-01T13:00:00Z" },
  },
  market: {
    source: "eastmoney_delayed",
    source_url: "https://quote.eastmoney.com/usstocklist.html",
    fetched_at: 1786456000,
    quote_ts: 1786455990,
    requested: 3,
    succeeded: 2,
    partial: true,
    stale: true,
    indices: [{ symbol: "SPX", name: "标普 500", price: 7000.5, change: 17.2, change_pct: 0.25, quote_ts: 1786455990 }],
    sectors: [
      { symbol: "XLK", name: "信息技术", price: 185.9, change: 5.1, change_pct: 2.8, quote_ts: 1786455990 },
      { symbol: "XLE", name: "能源", price: 88.4, change: -1.2, change_pct: -1.4, quote_ts: 1786455990 },
    ],
    companies: [{ symbol: "AAPL", name: "苹果", price: 305.9, change: -2.34, change_pct: -0.76, quote_ts: 1786455990 }],
  },
} as unknown as UsMarketDashboardData;

test("verified_at 不参与宏观块的新旧合并", () => {
  const current = structuredClone(SAMPLE);
  const incoming = structuredClone(SAMPLE);
  current.macro!.fetched_at = 200;
  current.macro!.verified_at = 100;
  incoming.macro!.fetched_at = 100;
  incoming.macro!.verified_at = 999;
  incoming.macro!.cpi.reference = "2026-10";
  current.macro!.cpi.reference = "2026-11";

  const merged = mergeUsMarketDashboardData(current, incoming);
  assert.equal(merged.macro, current.macro);
});

test("构建时只写绝对日期：SSR 里不许出现「N 天前」或交易时段判断（第 235 轮）", () => {
  const html = renderUsMarketDashboard(SAMPLE, { nowMs: null });
  assert.match(html, /行情为 2026-08-11 的缓存快照/, "陈旧提示要带绝对日期");
  assert.doesNotMatch(html, /天前/, "构建时读不了时钟，不能写相对时间");
  assert.doesNotMatch(html, /纽约常规交易时段|纽约市场休市/, "交易时段是读时钟的，只能由客户端写");
  assert.match(html, /data-us-session hidden/, "指示器在 SSR 里要先藏起来");
  assert.doesNotMatch(html, /<astro-island/, "不该再有 hydration 占位");
});

test("客户端渲染：相对时间、严重陈旧提示、覆盖比例（第 235 轮）", () => {
  const now = 1786456000 * 1000 + 12 * 86_400_000; // 12 天后再看
  const html = renderUsMarketDashboard(SAMPLE, { nowMs: now, session: { open: false, label: "纽约市场休市 / 盘外" } });
  assert.match(html, /缓存快照，不是当前行情/, "超过 7 天要升级成「不是当前行情」");
  assert.match(html, /参考期可能已过时/, "宏观块同样要升级措辞");
  assert.match(html, /行情覆盖 2\/3/, "部分失败要写出覆盖比例");
  assert.match(html, /纽约市场休市/, "客户端要把交易时段写进去");
  assert.match(html, /天前/, "要有人类可读的相对时间");
});

test("渲染器是纯函数：转义外部文本，面板结构与旧的 React 版一致（第 235 轮）", () => {
  const evil = structuredClone(SAMPLE) as any;
  evil.market.companies[0].name = '<img src=x onerror="alert(1)">';
  const html = renderUsMarketDashboard(evil, { nowMs: null });
  assert.doesNotMatch(html, /<img src=x/, "行情名字必须转义");
  assert.match(html, /&lt;img src=x/);
  // 骨架分支（快照缺失时）
  const skeleton = renderUsMarketDashboard(SAMPLE, { nowMs: null }).length;
  assert.ok(skeleton > 3000, "整块面板要真的渲染出来");
});

test("面板不再有 React 岛：页面、入口、删除的 TSX 三处都对不上（第 235 轮）", async () => {
  const { readFile } = await import("node:fs/promises");
  const { stripComments } = await import("./lib/source-text");
  const read = async (path: string) => stripComments(await readFile(new URL(`../${path}`, import.meta.url), "utf8"));

  const page = await read("src/pages/invest/us-market.astro");
  assert.doesNotMatch(page, /client:(load|idle|visible|only)/, "页面不该再有 hydration 指令");
  assert.match(page, /renderUsMarketDashboard\(snapshot, \{ nowMs: null \}\)/, "SSR 要用共享渲染器");
  assert.match(page, /data-us-initial/, "要把快照交给客户端当合并基线（第 139 轮）");

  const entry = await read("src/entrypoints/us-market.ts");
  assert.match(entry, /renderUsMarketDashboard/, "客户端也必须是同一个渲染器");
  assert.match(entry, /mergeUsMarketDashboardData/, "合并策略不能丢");
  assert.match(entry, /isUsRegularMarketHours\(\)/, "交易时段只能在客户端判断");

  const view = await read("src/lib/us-market-view.ts");
  assert.match(view, /export function renderUsMarketDashboard/, "渲染器要导出");

  const fs = await import("node:fs");
  assert.equal(fs.existsSync(new URL("../src/components/UsMarketDashboard.tsx", import.meta.url)), false, "旧 TSX 应当已删除");
});

// ── 第 1216 轮：判读区必须跟着刷新一起重算（债 #18 关闭） ─────────────────

test("dashboard 渲染里带「今日判读」，且同一函数用新数据重渲染时结论会变", () => {
  const quote = (name: string, pct: number) => ({
    symbol: name, name, price: 100, change: pct, change_pct: pct, quote_ts: 1_797_578_990,
  });
  const dashboard = (sectors: ReturnType<typeof quote>[]): UsMarketDashboardData =>
    ({
      ok: true,
      ts: 1_797_578_990,
      partial: false,
      stale: false,
      issues: [],
      macro: null,
      market: {
        source: "eastmoney_delayed",
        source_url: "https://quote.eastmoney.com/usstocklist.html",
        fetched_at: 1_797_578_990,
        quote_ts: 1_797_578_990,
        requested: sectors.length,
        succeeded: sectors.length,
        partial: false,
        indices: [quote("SPX", sectors[0]?.change_pct ?? 0)],
        sectors,
        companies: [],
      },
    }) as UsMarketDashboardData;

  const falling = renderUsMarketDashboard(dashboard([quote("科技", -1.5), quote("金融", -1.4), quote("能源", -1.6)]), { nowMs: null });
  assert.match(falling, /今日判读/, "判读区必须由渲染器输出，否则刷新后不会重算");
  assert.match(falling, /市场情绪偏恐慌/);

  // 模拟 60 秒后接口返回了完全不同的行情：同一个渲染器必须跟着变
  const rising = renderUsMarketDashboard(dashboard([quote("科技", 1.6), quote("金融", 1.7), quote("能源", 1.5)]), { nowMs: null });
  assert.match(rising, /市场情绪偏贪婪/);
  assert.notEqual(falling, rising, "重渲染结果不能和旧数据一样");
});
