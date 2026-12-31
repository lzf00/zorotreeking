#!/usr/bin/env node
/**
 * 线上行情接口的"数据有多旧"（第 165 轮）。
 *
 * 起因：`/api/market/us` 的 BLS 宏观块停在 2026-08-11（103 天）没人发现 ——
 * 页面能拿仓库里的静态快照兜底，所以肉眼看不出来；ETF/指数接口的契约测试只看
 * "字段全不全、能不能算 ratio"，也不看**数据多旧**。
 *
 * 判定只看接口自己带的时间戳，不看 HTTP 状态（状态 200 + 三个月前的数字，才是最危险的）。
 * **默认永不失败**：陈旧是上游/服务器问题，挡发布只会让内容一起停更（第 159/163 轮同一原则）。
 *
 * 第 1208 轮加了升级开关 `--strict`：默认仍在部署里当观测（只发 warning），
 * 但人工巡检 / 周报可以加 `--strict` 让"数据过旧"变成退出码 1 —— 观测要能被认真对待，
 * 只是不该绑在发布上。
 *
 * 用法：
 *   node scripts/check-api-freshness.mjs --base=https://www.zorotreeking.online
 *   node scripts/check-api-freshness.mjs --base=... --json
 *   node scripts/check-api-freshness.mjs --base=... --strict   # 有陈旧项就退出 1
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { decide, fingerprintOf, pickIssue } from "./lib/freshness-issue.mjs";
import { syncIssue } from "./lib/github-issues.mjs";

const BASE = (() => {
  const arg = process.argv.find((a) => a.startsWith("--base="));
  return arg ? arg.slice("--base=".length).replace(/\/$/, "") : "https://www.zorotreeking.online";
})();
const JSON_OUT = process.argv.includes("--json");
/** `--strict`：人工巡检用，把"数据过旧"升级为退出码 1；部署流程不用这个开关。 */
const STRICT = process.argv.includes("--strict");
const SYNC_ISSUE = process.argv.includes("--sync-issue");
const OUT = process.argv.find((arg) => arg.startsWith("--out="))?.slice("--out=".length) ?? null;
const OUTBOX = process.argv.find((arg) => arg.startsWith("--outbox="))?.slice("--outbox=".length) ?? null;
const DAY = 86_400_000;
export const API_ISSUE_LABEL = Object.freeze({
  name: "api/freshness",
  color: "b60205",
  description: "线上行情接口数据陈旧（独立严格巡检）",
});
export const API_ISSUE_TITLE = "线上行情接口数据陈旧（自动维护，请勿手动改名）";

/**
 * 每个接口里"真正代表数据新鲜度"的字段。
 * 注意不要用顶层的 `ts`：那是**这次响应**的时间，缓存命中时永远是"刚刚"。
 */
export const PROBES = [
  {
    path: "/api/market/us",
    label: "美股宏观（BLS）",
    at: (d) => {
      const macro = d?.macro;
      const macroVerifiedAt = macro?.verified_at ?? macro?.fetched_at;
      return (macroVerifiedAt ?? NaN) * 1000;
    },
    maxAgeDays: 7,
  },
  { path: "/api/market/us", label: "美股行情", at: (d) => (d?.market?.quote_ts ?? NaN) * 1000, maxAgeDays: 5 },
  { path: "/api/market/indices", label: "A 股指数", at: (d) => (d?.ts ?? NaN) * 1000, maxAgeDays: 5 },
  { path: "/api/market/etf", label: "ETF 基准日", at: (d) => Date.parse(`${d?.baseline_date ?? ""}T15:00:00+08:00`), maxAgeDays: 5 },
];

/** 纯判定：一组 {label, ms, maxAgeDays} → 年龄结论。 */
export function ageRows(entries, now = Date.now()) {
  return entries.map(({ label, ms, maxAgeDays }) => {
    const ageDays = Number.isFinite(ms) ? Math.max(0, Math.floor((now - ms) / DAY)) : null;
    return { label, ageDays, maxAgeDays, stale: ageDays === null || ageDays > maxAgeDays };
  });
}

/** API 陈旧有独立 issue 身份，绝不复用网站发布/内容停更的结论。 */
export function buildApiFreshnessIssue({ base, referencePeriod, rows }) {
  const stale = rows.filter((row) => row.stale);
  const action = stale.length ? "open" : "close";
  const errorCategory = stale.length ? stale.map((row) => row.label).sort().join("|") : "recovered";
  const fingerprint = fingerprintOf({ source: API_ISSUE_LABEL.name, referencePeriod, errorCategory });
  return {
    action,
    title: API_ISSUE_TITLE,
    fingerprint,
    body: [
      `<!-- automation-fingerprint:${fingerprint} -->`,
      action === "open" ? "## ✗ 线上行情接口数据陈旧" : "## ✓ 线上行情接口数据已恢复",
      "",
      `参考期：${referencePeriod}；接口根地址：${base}。`,
      "",
      "此告警**独立于网站发布**/部署状态：页面使用静态快照兜底，不代表生产 API 的抓取链路健康。",
      "",
      "| 数据 | 年龄（天） | 阈值（天） | 状态 |",
      "| --- | ---: | ---: | --- |",
      ...rows.map((row) => `| ${row.label} | ${row.ageDays ?? "读不出来"} | ${row.maxAgeDays} | ${row.stale ? "陈旧" : "正常"} |`),
      "",
      action === "open" ? "请检查 Refresh US market data 的步骤 outcome、产物版本和 fallback SHA；恢复后本 issue 自动关闭。" : "本次严格巡检全部在阈值内。",
    ].join("\n"),
  };
}

async function main() {
  const cache = new Map();
  const entries = [];
  for (const probe of PROBES) {
    if (!cache.has(probe.path)) {
      try {
        const response = await fetch(`${BASE}${probe.path}`, { signal: AbortSignal.timeout(20_000) });
        cache.set(probe.path, response.ok ? await response.json() : null);
      } catch {
        cache.set(probe.path, null);
      }
    }
    const payload = cache.get(probe.path);
    entries.push({ label: probe.label, ms: payload ? probe.at(payload) : Number.NaN, maxAgeDays: probe.maxAgeDays });
  }
  const rows = ageRows(entries);
  const generatedAt = new Date().toISOString();
  const report = { generatedAt, base: BASE, strict: STRICT, independent: true, rows };
  if (JSON_OUT) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`线上行情接口数据年龄（${BASE}）\n`);
    console.log("| 数据 | 距今 | 阈值 | 结论 |");
    console.log("| --- | --- | --- | --- |");
    for (const row of rows) {
      const age = row.ageDays === null ? "读不出来" : `${row.ageDays} 天`;
      console.log(`| ${row.label} | ${age} | ${row.maxAgeDays} 天 | ${row.stale ? "⚠️ 过旧" : "✅"} |`);
    }
  }
  const stale = rows.filter((row) => row.stale);
  if (OUT) {
    mkdirSync(path.dirname(OUT), { recursive: true });
    writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`);
  }
  if (SYNC_ISSUE) {
    const token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN;
    const repo = process.env.GITHUB_REPOSITORY;
    if (!token || !repo) {
      console.error("::warning title=API 新鲜度告警未投递::--sync-issue 需要 GITHUB_TOKEN 与 GITHUB_REPOSITORY");
    } else {
      const desired = buildApiFreshnessIssue({ base: BASE, referencePeriod: generatedAt.slice(0, 10), rows });
      const receipt = await syncIssue({
        desired,
        label: API_ISSUE_LABEL,
        token,
        repo,
        pickIssue,
        decide,
        outboxFile: OUTBOX,
        log: (message) => console.log(message),
      });
      if (!receipt.delivered) {
        console.error(`::warning title=API 新鲜度告警未投递::payload ${OUTBOX ? `已保存到 ${OUTBOX}，下轮优先重试` : "没有 outbox，无法跨轮重试"}`);
      }
    }
  }
  if (stale.length) {
    console.log(
      `::warning title=线上行情接口过旧::${stale
        .map((row) => `${row.label}（${row.ageDays === null ? "时间戳读不出来" : `${row.ageDays} 天`}）`)
        .join("；")} —— 页面有静态快照兜底，但这说明服务端抓取链路停了`,
    );
  }
  if (STRICT && stale.length) {
    console.error(`\n✗ --strict：${stale.length} 项数据过旧，退出 1（哪一项见上表）`);
    process.exit(1); // 只在 --strict 下生效：默认仍是观测，不是闸门
  }
  // 默认永远 exit 0：这是观测，不是闸门
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
