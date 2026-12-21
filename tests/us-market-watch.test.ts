import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import {
  buildWatchRecord,
  newYorkDate,
  writeUsMarketWatch,
} from "../scripts/lib/us-market-watch.mjs";
import { dashboardFromWatch } from "../src/lib/us-market-watch.ts";

const snapshot = () => ({
  ok: true,
  ts: 1_797_541_200,
  partial: false,
  stale: false,
  issues: [],
  macro: {
    source: "bls",
    source_url: "https://www.bls.gov/",
    fetched_at: 1_797_541_500,
    stale: false,
    trends: {},
    cpi: { actual: 2.5, reference: "2026-11" },
    core_cpi: { actual: 2.4, reference: "2026-11" },
    payroll: {},
    unemployment: {},
    consensus: null,
  },
  market: {
    source: "eastmoney_delayed",
    source_url: "https://quote.eastmoney.com/",
    quote_ts: 1_797_541_200,
    fetched_at: 1_797_541_500,
    requested: 1,
    succeeded: 1,
    partial: false,
    stale: false,
    indices: [{ symbol: "SPX", name: "标普500", price: 5000, change: 10, change_pct: 0.2, quote_ts: 1_797_541_200 }],
    companies: [],
    sectors: [{ symbol: "XLK", name: "科技", price: 100, change: 2, change_pct: 2, quote_ts: 1_797_541_200 }],
  },
});

test("纽约日期同时接受秒和毫秒，跨日不按 UTC 错记", () => {
  const seconds = Date.UTC(2026, 11, 21, 1, 0, 0) / 1000;
  assert.equal(newYorkDate(seconds), "2026-12-20");
  assert.equal(newYorkDate(seconds * 1000), "2026-12-20");
  assert.equal(newYorkDate(null), null);
});

test("记录复用快照完整性闸门并额外拒绝 partial", () => {
  const missingMacro = snapshot() as any;
  delete missingMacro.macro;
  assert.equal(buildWatchRecord(missingMacro), null);

  const missingIndices = snapshot();
  missingIndices.market.indices = [];
  assert.equal(buildWatchRecord(missingIndices), null);

  for (const invalid of [
    { ...snapshot(), stale: true },
    { ...snapshot(), partial: true },
    { ...snapshot(), macro: { ...snapshot().macro, stale: true } },
    { ...snapshot(), market: { ...snapshot().market, partial: true } },
    { ...snapshot(), market: { ...snapshot().market, stale: true } },
  ]) {
    assert.equal(buildWatchRecord(invalid), null);
  }
});

test("记录只保留判读必要字段，缺报价日期就不写", () => {
  const record = buildWatchRecord(snapshot());
  assert.equal(record.date, newYorkDate(snapshot().market.quote_ts));
  assert.equal(record.quoteTs, snapshot().market.quote_ts);
  assert.deepEqual(record.sectors, snapshot().market.sectors);
  assert.equal("companies" in record, false);
  assert.equal(buildWatchRecord({ ...snapshot(), market: { ...snapshot().market, quote_ts: null } }), null);
});

test("归档记录可以重建同一判读输入，不带客户端状态", () => {
  const dashboard = dashboardFromWatch(buildWatchRecord(snapshot()));
  assert.equal(dashboard.market?.sectors[0].change_pct, 2);
  assert.equal(dashboard.market?.quote_ts, snapshot().market.quote_ts);
  assert.deepEqual(dashboard.market?.indices, []);
});

test("同一纽约日期覆盖，毫秒报价与秒报价写入同一文件", () => {
  const root = mkdtempSync(path.join(tmpdir(), "us-market-watch-"));
  try {
    const first = snapshot();
    const firstWrite = writeUsMarketWatch(root, first);
    const second = snapshot();
    second.market.quote_ts *= 1000;
    second.market.sectors[0].change_pct = 3;
    const secondWrite = writeUsMarketWatch(root, second);
    const directory = path.join(root, "src", "data", "us-market-watch");
    assert.equal(firstWrite?.relative, secondWrite?.relative);
    assert.deepEqual(readdirSync(directory), [`${newYorkDate(first.market.quote_ts)}.json`]);
    assert.equal(JSON.parse(readFileSync(path.join(directory, `${firstWrite?.record.date}.json`), "utf8")).sectors[0].change_pct, 3);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("宏观后写覆盖同日记录，不保留旧宏观", () => {
  const root = mkdtempSync(path.join(tmpdir(), "us-market-watch-"));
  try {
    writeUsMarketWatch(root, snapshot());
    const refreshed = snapshot();
    refreshed.macro.fetched_at += 60;
    refreshed.macro.cpi.actual = 9.9;
    const result = writeUsMarketWatch(root, refreshed);
    const saved = JSON.parse(readFileSync(path.join(root, result?.relative ?? ""), "utf8"));
    assert.equal(saved.macro.cpi.actual, 9.9);
    assert.equal(saved.macro.fetched_at, refreshed.macro.fetched_at);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("dry-run 和无效记录都绝不写文件", () => {
  const root = mkdtempSync(path.join(tmpdir(), "us-market-watch-dry-"));
  try {
    writeFileSync(path.join(root, "sentinel"), "keep");
    const dry = writeUsMarketWatch(root, snapshot(), { dryRun: true });
    assert.equal(dry?.record.date, newYorkDate(snapshot().market.quote_ts));
    assert.equal(writeUsMarketWatch(root, { ...snapshot(), partial: true }), null);
    assert.deepEqual(readdirSync(root), ["sentinel"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
