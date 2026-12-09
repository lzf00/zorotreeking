#!/usr/bin/env node
/**
 * 日报抓源探针（第 1210 轮）。
 *
 * 起因：2026-12-08 两次定时 `Daily digest` 都在「Run digest fetcher」18 秒内失败，
 * 而 `gh run view --log` / `GET /actions/jobs/{id}/logs` 对没有 admin 权限的人一律 403
 * —— 于是「红了」这件事没有任何可读的细节。本地跑同一套源却是好的，说明差异在
 * **runner 那一侧的网络**，只能让 runner 自己把话写出来。
 *
 * 这个脚本只做体检、不生成内容、不写 src/content：
 *   - 逐个源跑一遍，记条数 / 耗时 / 错误信息；
 *   - 用与 digest-fetch 相同的 `starvationReason` 判定「今天会不会被判源全挂」；
 *   - 做一次极小的 LLM 调用（约 10 token），确认摘要链路在 runner 上通不通；
 *   - 结果写 `reports/digest-probe.json`，workflow 再把它提交到 `diag/digest-probe` 分支。
 *
 * 用法：
 *   npx tsx scripts/digest-probe.ts            # 人类可读
 *   npx tsx scripts/digest-probe.ts --json     # 只打 JSON（给 workflow 用）
 *   npx tsx scripts/digest-probe.ts --digest   # 再加一步：真跑一次 digest-fetch（端到端自证）
 *
 * `--digest` 是第 1211 轮加的：探针能证明「源通、LLM 通」，但证明不了「整条日报流水线
 * 在 runner 上跑得完」。单独跑一个 e2e workflow 时，失败了我们看不到日志
 * （`gh run view --log` 对非 admin 是 403），也不知道卡在哪一步。
 * 所以把 digest-fetch 放进探针里当子进程跑，结果写进 JSON —— JSON 是能通过
 * diag 分支拿到的，等于给自己留了一条不用 admin 权限的观测通道。
 *
 * 退出码恒为 0（它是诊断工具，红不红由 workflow 自己判断），除非加 `--strict`。
 */
import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { fetchHFDailyPapers } from "./digest-sources/ai.ts";
import { fetchArxivRSS } from "./digest-sources/ai-arxiv.ts";
import {
  fetchOpenAIBlog,
  fetchLilLog,
  fetchTheGradient,
  fetchGoogleResearch,
  fetchDeepMind,
  fetchHFBlog,
} from "./digest-sources/ai-blogs.ts";
import { fetchAnthropicNews } from "./digest-sources/ai-anthropic.ts";
import { fetchQbitAI } from "./digest-sources/ai-qbitai.ts";
import { fetchTongHuaShunNews } from "./digest-sources/invest.ts";
import { fetchEastmoneyNews } from "./digest-sources/invest-eastmoney.ts";
import { fetchYahooFinance } from "./digest-sources/invest-yahoo.ts";
import { summarizeToChinese } from "./lib/llm.ts";
import { starvationReason } from "./lib/digest-collect.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "reports", "digest-probe.json");

type Stream = "ai" | "invest";
type DigestRun = {
  attempted: boolean;
  exitCode: number | null;
  ms: number;
  tail: string;
  files: { stream: "ai" | "invest"; file: string; exists: boolean; items: number; withSummary: number }[];
};

type Row = {
  stream: Stream;
  name: string;
  ok: boolean;
  count: number;
  ms: number;
  error?: string;
};

/** 和 digest-fetch.ts 里同名调用保持一致的入参，否则探针测的不是真链路。 */
const SOURCES: { stream: Stream; name: string; run: () => Promise<unknown[]> }[] = [
  { stream: "ai", name: "Hugging Face Daily", run: () => fetchHFDailyPapers() },
  { stream: "ai", name: "arxiv cs.LG", run: () => fetchArxivRSS("cs.LG", 3) },
  { stream: "ai", name: "OpenAI Blog", run: () => fetchOpenAIBlog(14, 2) },
  { stream: "ai", name: "Anthropic News", run: () => fetchAnthropicNews(2) },
  { stream: "ai", name: "Google Research", run: () => fetchGoogleResearch(30, 2) },
  { stream: "ai", name: "DeepMind", run: () => fetchDeepMind(45, 2) },
  { stream: "ai", name: "Hugging Face Blog", run: () => fetchHFBlog(14, 2) },
  { stream: "ai", name: "The Gradient", run: () => fetchTheGradient(180, 1) },
  { stream: "ai", name: "Lil'Log", run: () => fetchLilLog(180, 1) },
  { stream: "ai", name: "量子位", run: () => fetchQbitAI(3) },
  { stream: "invest", name: "同花顺 7×24", run: () => fetchTongHuaShunNews(10) },
  { stream: "invest", name: "东方财富 7×24", run: () => fetchEastmoneyNews(10) },
  { stream: "invest", name: "Yahoo Finance", run: () => fetchYahooFinance(10) },
];

async function one(spec: (typeof SOURCES)[number]): Promise<Row> {
  const started = Date.now();
  try {
    const items = await spec.run();
    const count = Array.isArray(items) ? items.length : 0;
    return { stream: spec.stream, name: spec.name, ok: true, count, ms: Date.now() - started };
  } catch (error) {
    return {
      stream: spec.stream,
      name: spec.name,
      ok: false,
      count: 0,
      ms: Date.now() - started,
      error: (error as Error).message.slice(0, 300),
    };
  }
}

/**
 * Node 的 undici 抛出的是 `TypeError: fetch failed`，真正的原因藏在 `error.cause`
 * （code / syscall / hostname）。第 1210 轮踩过：只打 message 就等于什么都没说。
 */
export function describeFetchError(error: unknown): string {
  const parts: string[] = [];
  let cursor: unknown = error;
  for (let depth = 0; depth < 4 && cursor; depth += 1) {
    const err = cursor as { message?: string; code?: unknown; syscall?: unknown; hostname?: unknown; cause?: unknown };
    if (err.message) parts.push(err.message);
    if (err.code) parts.push(`code=${String(err.code)}`);
    if (err.syscall) parts.push(`syscall=${String(err.syscall)}`);
    if (err.hostname) parts.push(`host=${String(err.hostname)}`);
    cursor = err.cause;
  }
  return parts.join(" | ").slice(0, 300) || String(error).slice(0, 300);
}

const LLM_HOST = "ark.cn-beijing.volces.com";

/** 直连一次 LLM 主机（不带密钥），把 DNS / TCP / TLS 哪一层断的说清楚。 */
async function llmReachability(): Promise<{ ok: boolean; ms: number; detail: string }> {
  const started = Date.now();
  try {
    const resp = await fetch(`https://${LLM_HOST}/api/v3/models`, {
      method: "GET",
      signal: AbortSignal.timeout(10_000),
    });
    return { ok: true, ms: Date.now() - started, detail: `HTTP ${resp.status}（有应答即视为网络可达）` };
  } catch (error) {
    return { ok: false, ms: Date.now() - started, detail: describeFetchError(error) };
  }
}

/** 一次最小 LLM 调用：能通说明「摘要全失败」不是 runner 的网络问题。 */
async function llmCheck(): Promise<{
  attempted: boolean;
  ok: boolean;
  ms: number;
  error?: string;
  host: string;
}> {
  const keyed = Boolean(process.env.DOUBAO_API_KEY || process.env.ARK_API_KEY);
  if (!keyed) {
    return { attempted: false, ok: false, ms: 0, error: "没有 DOUBAO_API_KEY / ARK_API_KEY", host: LLM_HOST };
  }
  const started = Date.now();
  try {
    const out = await summarizeToChinese("Title: ping\n\nAbstract: Reply with the single word ok.", {
      kind: "paper",
      lengthHint: "两个字以内",
    });
    return { attempted: true, ok: out.length > 0, ms: Date.now() - started, host: LLM_HOST };
  } catch (error) {
    return { attempted: true, ok: false, ms: Date.now() - started, error: describeFetchError(error), host: LLM_HOST };
  }
}

/** 真跑一次 `digest-fetch`（子进程），把退出码/耗时/产物条数写进报告。 */
async function runDigest(): Promise<DigestRun> {
  const started = Date.now();
  const out = await new Promise<{ code: number | null; tail: string }>((resolve) => {
    const child = spawn(process.execPath, ["--import", "tsx", "scripts/digest-fetch.ts", "both", "--force"], {
      cwd: ROOT,
      env: { ...process.env, TZ: process.env.TZ ?? "Asia/Shanghai" },
    });
    let buffer = "";
    child.stdout.on("data", (chunk) => {
      buffer = `${buffer}${String(chunk)}`.slice(-4000);
    });
    child.stderr.on("data", (chunk) => {
      buffer = `${buffer}${String(chunk)}`.slice(-4000);
    });
    child.on("close", (code) => resolve({ code, tail: buffer.split("\n").slice(-12).join("\n") }));
    child.on("error", () => resolve({ code: null, tail: "spawn 失败" }));
  });

  // 产物核对：今天的 zh mdx 是否存在、条目里有多少条带中文摘要
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date());
  const files: DigestRun["files"] = [];
  for (const stream of ["ai", "invest"] as const) {
    const rel = `src/content/${stream}/digest-${today}.zh.mdx`;
    try {
      const text = await readFile(path.join(ROOT, rel), "utf8");
      const chunks = text.split(/\n## /).slice(1).filter((c) => c.trimStart().startsWith("<a href="));
      const withSummary = chunks.filter((chunk) => {
        const body = chunk.split("\n").slice(2).join("\n");
        const para =
          body.split("\n").find((line) => line.trim() && !line.trimStart().startsWith("*") && !line.trimStart().startsWith("<")) ??
          "";
        return /[\u4e00-\u9fff]/.test(para);
      }).length;
      files.push({ stream, file: rel, exists: true, items: chunks.length, withSummary });
    } catch {
      files.push({ stream, file: rel, exists: false, items: 0, withSummary: 0 });
    }
  }
  return { attempted: true, exitCode: out.code, ms: Date.now() - started, tail: out.tail, files };
}

async function main(): Promise<void> {
  const jsonOnly = process.argv.includes("--json");
  const rows: Row[] = [];
  for (const spec of SOURCES) {
    const row = await one(spec);
    rows.push(row);
    if (!jsonOnly) {
      const tag = row.ok ? (row.count > 0 ? "✓" : "∅") : "✗";
      console.log(
        `${tag} ${row.stream.padEnd(6)} ${row.name.padEnd(18)} ${String(row.count).padStart(3)} 条 ` +
          `${String(row.ms).padStart(5)}ms ${row.error ?? ""}`,
      );
    }
  }

  const ai = rows.filter((r) => r.stream === "ai");
  const invest = rows.filter((r) => r.stream === "invest");
  // 用与 digest-fetch 完全相同的判定，否则探针「看着正常」而正式流程仍会抛错。
  const verdict = {
    ai: starvationReason("ai", toResult(ai, "ai"), 3) ?? null,
    invest: starvationReason("invest", toResult(invest, "invest"), 3) ?? null,
  };
  const [llm, reach] = await Promise.all([llmCheck(), llmReachability()]);
  const digest = process.argv.includes("--digest") ? await runDigest() : null;

  const report = {
    at: new Date().toISOString(),
    where: {
      runner: process.env.RUNNER_NAME ?? null,
      githubRunId: process.env.GITHUB_RUN_ID ?? null,
      headSha: process.env.GITHUB_SHA ?? null,
      platform: process.platform,
      node: process.version,
    },
    sources: rows,
    totals: {
      ai: { items: ai.reduce((sum, r) => sum + r.count, 0), sources: ai.filter((r) => r.count > 0).length },
      invest: { items: invest.reduce((sum, r) => sum + r.count, 0), sources: invest.filter((r) => r.count > 0).length },
    },
    starvation: verdict,
    llm: { ...llm, reachability: reach },
    ...(digest ? { digest } : {}),
  };

  await mkdir(path.dirname(OUT), { recursive: true });
  await writeFile(OUT, `${JSON.stringify(report, null, 2)}\n`, "utf8");

  if (jsonOnly) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log("");
    console.log(`AI 合计 ${report.totals.ai.items} 条 / ${report.totals.ai.sources} 个源有货`);
    console.log(`投资合计 ${report.totals.invest.items} 条 / ${report.totals.invest.sources} 个源有货`);
    console.log(`判死：${JSON.stringify(verdict)}`);
    console.log(
      `LLM：${llm.attempted ? (llm.ok ? "通" : `失败（${llm.error}）`) : "未尝试"} ${llm.ms}ms；` +
        `直连 ${llm.host}：${reach.ok ? "可达" : "不可达"}（${reach.detail}）`,
    );
    if (digest) {
      console.log(
        `端到端：digest-fetch 退出码 ${digest.exitCode}（${digest.ms}ms）` +
          digest.files.map((f) => `；${f.stream} ${f.exists ? `${f.items} 条 / ${f.withSummary} 条有摘要` : "没产物"}`).join(""),
      );
    }
    console.log(`报告已写 ${path.relative(ROOT, OUT)}`);
  }

  if (process.argv.includes("--strict")) {
    const fatal =
      verdict.ai ||
      verdict.invest ||
      (llm.attempted && !llm.ok) ||
      (digest ? digest.exitCode !== 0 || digest.files.some((f) => !f.exists || f.withSummary === 0) : false);
    if (fatal) process.exit(1);
  }
}

/** 把探针结果折成 digest-collect 的判定入参（它只看 items.length 与 diagnostics）。 */
function toResult(rows: Row[], stream: Stream): Parameters<typeof starvationReason>[1] {
  return {
    stream,
    items: rows.flatMap((r) => Array.from({ length: r.count }, () => ({}))),
    diagnostics: rows.map((r) => ({ name: r.name, count: r.count, ok: r.ok, error: r.error, ms: r.ms })),
  } as unknown as Parameters<typeof starvationReason>[1];
}

const invokedDirectly = process.argv[1]
  ? new URL(`file://${path.resolve(process.argv[1])}`).href === import.meta.url
  : false;
if (invokedDirectly) {
  main().catch((error) => {
    console.error("[probe] fatal:", error);
    process.exit(1);
  });
}
