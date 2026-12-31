/**
 * 宏观刷新工作流的约束（第 136 轮）。
 *
 * 数据陈旧 102 天的根因不是"抓不到"（BLS 公开 API 一直是通的），而是**没有定时任务**。
 * 这个工作流每天跑一次、只在数字变化时提交；这里锁住几件容易改坏的事。
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { parse } from "yaml";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

type WorkflowStep = {
  id?: string;
  name?: string;
  run?: string;
  if?: string;
};

const workflow = parse(await read(".github/workflows/refresh-us-macro.yml")) as {
  jobs: { refresh: { steps: WorkflowStep[] } };
};
const refreshSteps = workflow.jobs.refresh.steps;
const step = (id: string, name: string) => {
  const found = refreshSteps.find((candidate) => candidate.id === id || candidate.name === name);
  assert.ok(found, `缺少 ${id} / ${name} 步骤`);
  return found;
};

const gitStub = `#!/usr/bin/env node
import { appendFileSync, copyFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
const root = process.env.FIXTURE_ROOT;
const args = process.argv.slice(2);
appendFileSync(join(root, "logs/git.log"), JSON.stringify(args) + "\\n");
if (args[0] === "status") {
  process.stdout.write(process.env.FAKE_GIT_STATUS ?? "");
} else if (args[0] === "show") {
  process.stdout.write(readFileSync(join(root, "main-snapshot.json"), "utf8"));
} else if (args[0] === "checkout") {
  copyFileSync(join(root, "main-snapshot.json"), join(root, "src/data/us-market-latest.json"));
} else if (args[0] === "clean") {
  rmSync(join(root, "src/data/us-market-watch/untracked.json"), { force: true });
}
`;

const scpStub = `#!/usr/bin/env node
import { appendFileSync, copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
const root = process.env.FIXTURE_ROOT;
const args = process.argv.slice(2);
appendFileSync(join(root, "logs/scp.log"), JSON.stringify(args) + "\\n");
if (process.env.FAKE_SCP_FAIL === "1") {
  console.error("fixture: SCP failed");
  process.exit(1);
}
const source = args.at(-2);
const destination = args.at(-1);
const remotePath = destination.slice(destination.indexOf(":") + 1).replace(/^\\/+/, "");
const target = join(root, "remote", remotePath);
mkdirSync(dirname(target), { recursive: true });
copyFileSync(source, target);
`;

const sshStub = `#!/usr/bin/env node
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
const root = process.env.FIXTURE_ROOT;
const remoteRoot = join(root, "remote/opt/ai-agent");
const args = process.argv.slice(2);
appendFileSync(join(root, "logs/ssh.log"), JSON.stringify(args) + "\\n");
const separator = args.indexOf("--");
if (separator >= 0 && args.includes("-s")) {
  const script = readFileSync(0, "utf8").replaceAll("/opt/ai-agent", remoteRoot);
  const scriptPath = join(root, "logs/remote.sh");
  writeFileSync(scriptPath, script);
  const remoteArgs = args.slice(separator + 1).map((value) => value.replaceAll("/opt/ai-agent", remoteRoot));
  const result = spawnSync("bash", [scriptPath, ...remoteArgs], { env: process.env, stdio: "inherit" });
  process.exit(result.status ?? 1);
}
const target = join(remoteRoot, "us-market-latest.json");
if (existsSync(target)) {
  const sha = createHash("sha256").update(readFileSync(target)).digest("hex");
  console.log(sha);
}
`;

const shaStub = `#!/usr/bin/env node
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
for (const file of process.argv.slice(2)) {
  appendFileSync(join(process.env.FIXTURE_ROOT, "logs/sha.log"), file + "\\n");
  console.log(createHash("sha256").update(readFileSync(file)).digest("hex") + "  " + file);
}
`;

const loaderStub = `#!/usr/bin/env node
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const root = process.env.FIXTURE_ROOT;
const code = readFileSync(0, "utf8");
const path = process.env.US_MACRO_FALLBACK_PATH;
const sha = createHash("sha256").update(readFileSync(path)).digest("hex");
appendFileSync(join(root, "logs/loader.log"), JSON.stringify({ path, sha, code }) + "\\n");
if (!code.includes("_load_us_macro_fallback") || !code.includes("_load_us_quote_fallback")) {
  console.error("fixture: production loaders were not called");
  process.exit(2);
}
const consumed = join(root, "loader-failure-consumed");
if (process.env.FAKE_LOADER_FAIL_ONCE === "1" && !existsSync(consumed)) {
  writeFileSync(consumed, "failed");
  console.error("fixture: loader rejected new snapshot");
  process.exit(1);
}
`;

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "us-macro-workflow-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const directory of [
    "bin", "logs", "scripts", "src/data/us-market-watch", "remote/opt/ai-agent/venv/bin",
  ]) await mkdir(join(root, directory), { recursive: true });
  await copyFile(new URL("../scripts/verify-us-market-snapshot.mjs", import.meta.url), join(root, "scripts/verify-us-market-snapshot.mjs"));
  for (const [path, source] of Object.entries({
    "bin/git": gitStub,
    "bin/scp": scpStub,
    "bin/ssh": sshStub,
    "bin/sha256sum": shaStub,
    "remote/opt/ai-agent/venv/bin/python": loaderStub,
  })) {
    await writeFile(join(root, path), source);
    await chmod(join(root, path), 0o755);
  }
  await writeFile(join(root, "bin/ssh-keygen"), "#!/bin/sh\nexit 0\n");
  await chmod(join(root, "bin/ssh-keygen"), 0o755);

  const oldSnapshot = JSON.parse(await read("src/data/us-market-latest.json"));
  const nextSnapshot = {
    ...oldSnapshot,
    ts: oldSnapshot.ts + 1,
    macro: { ...oldSnapshot.macro, fetched_at: oldSnapshot.macro.fetched_at + 1 },
  };
  await writeFile(join(root, "old-snapshot.json"), JSON.stringify(oldSnapshot, null, 2) + "\n");
  await writeFile(join(root, "main-snapshot.json"), JSON.stringify(nextSnapshot, null, 2) + "\n");
  await writeFile(join(root, "src/data/us-market-latest.json"), JSON.stringify(nextSnapshot, null, 2) + "\n");
  await writeFile(join(root, "remote/opt/ai-agent/us-market-latest.json"), JSON.stringify(oldSnapshot, null, 2) + "\n");
  return { root, oldSnapshot, nextSnapshot };
}

async function runStep(root: string, candidate: WorkflowStep, label: string, extraEnv: Record<string, string> = {}) {
  const output = join(root, `logs/${label}.output`);
  const summary = join(root, `logs/${label}.summary`);
  await Promise.all([writeFile(output, ""), writeFile(summary, "")]);
  const result = spawnSync("bash", ["-euo", "pipefail", "-c", candidate.run ?? ""], {
    cwd: root,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${join(root, "bin")}:${process.env.PATH}`,
      FIXTURE_ROOT: root,
      HOME: root,
      GITHUB_OUTPUT: output,
      GITHUB_STEP_SUMMARY: summary,
      GITHUB_RUN_ID: "12345",
      GITHUB_RUN_ATTEMPT: "1",
      SSH_HOST: "fixture.invalid",
      SSH_USER: "fixture",
      SSH_DEPLOY_KEY: Buffer.from("not-a-real-key").toString("base64"),
      ...extraEnv,
    },
  });
  return {
    ...result,
    output: await readFile(output, "utf8"),
    summary: await readFile(summary, "utf8"),
  };
}

function shouldRun(candidate: WorkflowStep, context: { committed: string; commitOutcome: string }) {
  if (!candidate.if) return true;
  if (candidate.if.includes("steps.commit.outputs.committed")) return context.committed === "true";
  if (candidate.if.includes("steps.commit.outcome")) return context.commitOutcome === "success";
  assert.fail(`测试夹具不认识同步条件：${candidate.if}`);
}

async function readJson(root: string, path: string) {
  return JSON.parse(await readFile(join(root, path), "utf8"));
}

const snapshotSha = (snapshot: unknown) => createHash("sha256")
  .update(JSON.stringify(snapshot, null, 2) + "\n")
  .digest("hex");

test("美股数据刷新工作流：每天定时 + 手动触发 + 只在有变化时提交", async () => {
  const workflow = await read(".github/workflows/refresh-us-macro.yml");
  assert.match(workflow, /cron: "20 22 \* \* \*"/, "要有每日常规刷新");
  assert.match(workflow, /workflow_dispatch:/, "要能手动补跑");
  assert.match(workflow, /node scripts\/fetch-us-macro\.mjs/, "调用宏观抓取脚本");
  assert.match(workflow, /node scripts\/fetch-us-quotes\.mjs/, "调用行情抓取脚本（第 137 轮）");
  // 两个脚本各自 try：宏观挂了不该让行情也刷不了（反之亦然）
  assert.equal((workflow.match(/continue-on-error: true/g) ?? []).length, 2);
  assert.match(workflow, /git status --porcelain -- src\/data\/us-market-latest\.json src\/data\/us-market-watch\//, "没变化就不提交，未跟踪的每日记录也要算变化");
  assert.match(workflow, /contents: write/, "需要写权限才能提交");
});

test("push 成功但 SCP 失败后，重跑没有 commit 也会按 SHA 补偿同步", async (t) => {
  const { root, oldSnapshot, nextSnapshot } = await fixture(t);
  const sync = step("sync", "Sync verified snapshot to production fallback");

  assert.ok(shouldRun(sync, { committed: "true", commitOutcome: "success" }), "push 成功后应该执行同步");
  const first = await runStep(root, sync, "first", { FAKE_SCP_FAIL: "1" });
  assert.notEqual(first.status, 0, "SCP 失败不能伪装成功");
  assert.deepEqual(await readJson(root, "remote/opt/ai-agent/us-market-latest.json"), oldSnapshot, "SCP 失败不能碰旧快照");

  const retryContext = { committed: "", commitOutcome: "success" };
  assert.ok(shouldRun(sync, retryContext), "无 commit 的重跑仍要进入期望状态调和");
  const retry = await runStep(root, sync, "retry", { GITHUB_RUN_ATTEMPT: "2" });
  assert.equal(retry.status, 0, `${retry.stdout}\n${retry.stderr}`);
  assert.deepEqual(
    await readJson(root, "remote/opt/ai-agent/us-market-latest.json"),
    nextSnapshot,
    "重跑必须把 main 已有但生产缺失的快照补齐",
  );
  const loaderCalls = await readFile(join(root, "logs/loader.log"), "utf8");
  assert.match(loaderCalls, /_load_us_macro_fallback/, "同步后要调用生产宏观 loader 验收");
  assert.match(loaderCalls, /_load_us_quote_fallback/, "同步后要调用生产行情 loader 验收");
  const shaReads = await readFile(join(root, "logs/sha.log"), "utf8");
  assert.match(shaReads, /us-market-latest\.json/, "替换后必须重新读生产文件 SHA，不能相信 scp 退出码");
});

test("main 与生产 SHA 已一致时不重复 SCP，但仍读回并跑真实 loader", async (t) => {
  const { root, nextSnapshot } = await fixture(t);
  await copyFile(join(root, "main-snapshot.json"), join(root, "remote/opt/ai-agent/us-market-latest.json"));
  const sync = step("sync", "Sync verified snapshot to production fallback");
  assert.ok(shouldRun(sync, { committed: "", commitOutcome: "success" }));
  const result = await runStep(root, sync, "already-reconciled");
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.deepEqual(await readJson(root, "remote/opt/ai-agent/us-market-latest.json"), nextSnapshot);
  await assert.rejects(readFile(join(root, "logs/scp.log"), "utf8"), { code: "ENOENT" });
  assert.match(await readFile(join(root, "logs/loader.log"), "utf8"), /_load_us_macro_fallback/);
});

test("读回或 loader 验收失败时恢复备份，并用旧好快照重新验收", async (t) => {
  const { root, oldSnapshot, nextSnapshot } = await fixture(t);
  const sync = step("sync", "Sync verified snapshot to production fallback");
  assert.ok(shouldRun(sync, { committed: "true", commitOutcome: "success" }));
  const result = await runStep(root, sync, "rollback", { FAKE_LOADER_FAIL_ONCE: "1" });
  assert.notEqual(result.status, 0, "新快照验收失败必须让同步失败");
  assert.deepEqual(
    await readJson(root, "remote/opt/ai-agent/us-market-latest.json"),
    oldSnapshot,
    "验收失败后必须恢复替换前的备份",
  );
  const loaderCalls = (await readFile(join(root, "logs/loader.log"), "utf8")).trim().split("\n")
  .map((line) => JSON.parse(line));
  assert.equal(loaderCalls.length, 2, "新快照拒绝一次后，必须对恢复的旧快照再验收一次");
  assert.equal(loaderCalls[0].sha, snapshotSha(nextSnapshot), "第一次验收的是刚替换的新快照");
  assert.equal(loaderCalls[1].sha, snapshotSha(oldSnapshot), "第二次验收必须发生在旧备份恢复之后");
});

test("两个上游失败时恢复旧好快照，不提交本次半成品", async (t) => {
  const { root, oldSnapshot, nextSnapshot } = await fixture(t);
  await writeFile(join(root, "main-snapshot.json"), JSON.stringify(oldSnapshot, null, 2) + "\n");
  await writeFile(join(root, "src/data/us-market-watch/untracked.json"), "{}");
  const commit = step("commit", "Commit if the numbers moved");
  const result = await runStep(root, commit, "upstream-failed", {
    QUOTES_OUTCOME: "failure",
    MACRO_OUTCOME: "failure",
    FAKE_GIT_STATUS: " M src/data/us-market-latest.json\n",
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.deepEqual(await readJson(root, "src/data/us-market-latest.json"), oldSnapshot);
  assert.notDeepEqual(await readJson(root, "src/data/us-market-latest.json"), nextSnapshot);
  await assert.rejects(readFile(join(root, "src/data/us-market-watch/untracked.json"), "utf8"), { code: "ENOENT" });
  assert.match(result.output, /degraded=true/, "上游失败必须输出 degraded 状态");
  const gitCalls = await readFile(join(root, "logs/git.log"), "utf8");
  assert.doesNotMatch(gitCalls, /\["commit"/, "上游失败时不能提交半抓取结果");
  assert.doesNotMatch(gitCalls, /\["push"/, "上游失败时不能推送半抓取结果");
});

test("刷新脚本只碰宏观块，不动行情块", async () => {
  const script = await read("scripts/fetch-us-macro.mjs");
  assert.match(script, /macro: result\.macro/);
  // 行情块（东方财富）不在本仓库的采集范围：整份 JSON 里只允许覆盖 macro/ts/stale
  assert.doesNotMatch(script, /market:\s*\{/, "不要在宏观脚本里伪造行情数据");
  assert.match(script, /--dry-run/, "要能空跑检查");
});

test("页面用到的宏观字段都必须被写入（含 unemployment.reference）", async () => {
  const { computeUsMacro } = await import("../scripts/lib/us-macro-compute.mjs");
  const row = (year: string, month: number, value: number) => ({
    year, period: `M${String(month).padStart(2, "0")}`, value: String(value), footnotes: [{}],
  });
  const flat = (base: number) => Array.from({ length: 26 }, (_, index) => row(String(2024 + Math.floor(index / 12)), (index % 12) + 1, base + index));
  const result = computeUsMacro({
    cpi: flat(100), core_cpi: flat(100), payroll: flat(159_000), unemployment: flat(4),
  }, { fetchedAt: 1_800_000_000 });
  assert.equal(result.ok, true);
  for (const key of ["cpi", "core_cpi", "payroll", "unemployment"]) {
    const metric = result.macro[key];
    assert.equal(typeof metric.reference, "string", `${key}.reference 必须是字符串（页面拿它显示参考期）`);
    assert.equal(typeof metric.actual, "number", `${key}.actual 必须是数字`);
  }
});
