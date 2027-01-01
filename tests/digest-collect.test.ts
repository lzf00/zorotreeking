/**
 * 日报收集链路的失败可见性（scripts/lib/digest-collect.ts + digest-fetch.ts 接线）。
 *
 * 两个真实事故驱动了这些断言：
 *  - 2026-11-19 起 AI 日报静默停更 3 天：0 条也「成功」，workflow 一直是绿的
 *  - 本地无 key 跑一遍：20 条摘要全失败，仍写出占位符文章并退出 0 —— 比停更更糟
 */
import assert from "node:assert/strict";
import { access, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { collectFromSources, diagnosticsReport, starvationReason, summaryHealth } from "../scripts/lib/digest-collect.ts";
import { commandOutput, makeScriptSandbox, runTypeScriptEntry } from "./lib/task10-script-harness.ts";

const source = (name, items, limit = 5) => ({ name, fetch: async () => items, limit });
const failing = (name, message) => ({ name, fetch: async () => { throw new Error(message); }, limit: 5 });
const paper = (url) => ({ url, title: url, source: "test" });

const DIGEST_WF = new URL("../.github/workflows/daily-digest.yml", import.meta.url);

test("单源失败不拖垮整天：其余源照常收集，失败被记录", async () => {
  const { items, diagnostics } = await collectFromSources([
    source("ok-a", [paper("a1"), paper("a2")]),
    failing("broken", "boom"),
    source("ok-b", [paper("b1")]),
  ]);
  assert.deepEqual(items.map((item) => item.url), ["a1", "a2", "b1"]);
  assert.equal(diagnostics.length, 3);
  assert.equal(diagnostics[1].ok, false);
  assert.match(diagnostics[1].detail, /boom/);
});

test("按 URL 去重，并按每源 limit 截断", async () => {
  const { items, diagnostics } = await collectFromSources([
    source("a", [paper("same"), paper("a2")], 2),
    source("b", [paper("same"), paper("b2")], 2),
  ]);
  assert.deepEqual(items.map((item) => item.url), ["same", "a2", "b2"]);
  assert.equal(diagnostics[1].kept, 2, "kept 记的是截断后保留数");
});

test("全部源失败 → 判定为饥饿，并指出「像是 IP 被挡」", async () => {
  const result = await collectFromSources([failing("x", "403"), failing("y", "timeout")]);
  const reason = starvationReason("ai", result, 3);
  assert.ok(reason, "全挂必须给出叫停理由");
  assert.match(reason, /只收到 0 条/);
  assert.match(reason, /全部源都失败/);
  assert.match(reason, /出口 IP/, "要提示最可能的运维原因");
});

test("只收到一点（少于阈值）也算饥饿，但提示是「部分源失败」", async () => {
  const result = await collectFromSources([source("ok", [paper("only-one")]), failing("bad", "502")]);
  const reason = starvationReason("ai", result, 3);
  assert.ok(reason);
  assert.match(reason, /部分源失败/);
});

test("收到足够条目就不叫停（正常日子不能被误伤）", async () => {
  const result = await collectFromSources([source("ok", [paper("1"), paper("2"), paper("3"), paper("4")])]);
  assert.equal(starvationReason("ai", result, 3), null);
});

test("诊断报告可序列化，verdict 能区分 ok / starved", async () => {
  const starved = diagnosticsReport("ai", await collectFromSources([failing("x", "403")]), 3);
  assert.equal(starved.verdict, "starved");
  assert.equal(starved.collected, 0);
  const healthy = diagnosticsReport("invest", await collectFromSources([source("y", [paper("1"), paper("2"), paper("3")])]), 3);
  assert.equal(healthy.verdict, "ok");
  assert.doesNotThrow(() => JSON.stringify(starved));
});

test("摘要失败率：偶尔一条可以忍，过半必须叫停", () => {
  assert.equal(summaryHealth("ai", 0, 20).fatal, false);
  assert.equal(summaryHealth("ai", 1, 20).fatal, false, "5% 失败属正常抖动");
  assert.equal(summaryHealth("ai", 20, 20).fatal, true, "全失败必须叫停（否则发布占位符）");
  const half = summaryHealth("invest", 5, 10);
  assert.equal(half.fatal, true);
  assert.match(half.reason, /不出稿/);
  assert.equal(summaryHealth("ai", 0, 0).fatal, false, "空集合交给 starvation 判断，不在这里重复报");
});

async function runDigestFailure(t, scenario: "sources-fail" | "summaries-fail", expectFailure = true) {
  const root = await makeScriptSandbox(t);
  const fakeLog = path.join(root, "fake-calls.jsonl");
  await mkdir(path.join(root, "src", "content", "ai"), { recursive: true });
  const result = runTypeScriptEntry(root, "scripts/digest-fetch.ts", ["ai"], {
    fakeTarget: "digest",
    env: { TASK10_FAKE_SCENARIO: scenario, TASK10_FAKE_LOG: fakeLog },
  });
  const output = commandOutput(result);
  assert.equal(result.status, expectFailure ? 1 : 0, output);
  const date = result.stdout.match(/\[digest\] target date: (\d{4}-\d{2}-\d{2})/)?.[1];
  assert.ok(date, output);
  const mdxPath = path.join(root, "src", "content", "ai", `digest-${date}.zh.mdx`);
  if (expectFailure) await assert.rejects(access(mdxPath), output);
  const report = JSON.parse(await readFile(path.join(root, "reports", "digest-sources-ai.json"), "utf8"));
  return { fakeLog, output, report, mdxPath };
}

test("真实 digest-fetch 入口：全部 fake sources 失败时非零退出且不写稿", async (t) => {
  const { fakeLog, output, report } = await runDigestFailure(t, "sources-fail");
  assert.equal(report.verdict, "starved");
  assert.equal(report.collected, 0);
  assert.match(output, /全部源都失败/);
  const calls = await readFile(fakeLog, "utf8");
  assert.match(calls, /"operation":"source:/, "入口必须真的执行 fake sources");
  assert.doesNotMatch(calls, /"operation":"(?:summarize|tldr)"/, "收集阶段失败就不能调用 chat/TLDR");
});

test("真实 digest-fetch 入口：fake chat 全失败时只写原文摘录，不伪造 LLM 摘要", async (t) => {
  const { fakeLog, report, mdxPath } = await runDigestFailure(t, "summaries-fail", false);
  assert.equal(report.verdict, "ok", "源收集健康，失败必须来自摘要体检");
  assert.equal(report.collected, 3);
  const calls = await readFile(fakeLog, "utf8");
  assert.equal((calls.match(/"operation":"summarize"/g) ?? []).length, 3);
  const mdx = await readFile(mdxPath, "utf8");
  assert.match(mdx, /原文摘录：/);
  assert.match(mdx, /data-summary-kind="source-excerpt"/);
  assert.doesNotMatch(mdx, /data-summary-kind="llm"/);
});

test("接线：workflow 会把逐源报告贴进 run 页面", async () => {
  const workflow = await readFile(DIGEST_WF, "utf8");
  assert.match(workflow, /reports\/digest-sources-\*\.json/);
  assert.match(workflow, /GITHUB_STEP_SUMMARY/);
});
