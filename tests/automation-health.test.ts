/**
 * 自动化体检：找出「悄悄死了」的 workflow（第 179 轮）。
 *
 * 前两轮的故障都不是站点坏了，而是自动化没了：日报 cron 四天 startup_failure、
 * 停更报警器自己红在第一步。站点构建、门禁、巡检全绿，只有产出/告警消失。
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";

import { auditAutomation, cadenceDaysOf, expectationOf } from "../scripts/check-automation-health.mjs";
import * as automationHealth from "../scripts/check-automation-health.mjs";
import * as apiFreshness from "../scripts/check-api-freshness.mjs";

const health = automationHealth as any;
const api = apiFreshness as any;

const NOW = new Date("2026-11-23T00:00:00Z");
const read = (p: string) => readFile(new URL(`../${p}`, import.meta.url), "utf8");
const cron = (file: string, days: number | null = 1) => ({ file, expectation: { kind: "cron", days } });

test("cron 频率：每天 / 每周", () => {
  assert.equal(cadenceDaysOf("17 18 * * *"), 1);
  assert.equal(cadenceDaysOf("0 9 * * 0"), 7);
  assert.equal(cadenceDaysOf("30 7 * * 1-5"), 1, "工作日也是每天运行，不能给七天宽限");
  assert.equal(cadenceDaysOf("30 7 * * 1,2,3,4,5"), 1);
  assert.equal(cadenceDaysOf("bad cron"), null);
});

test("触发方式决定要不要判逾期：只有 cron 才判，纯事件驱动永不逾期", () => {
  assert.deepEqual(expectationOf({ on: { schedule: [{ cron: "0 9 * * *" }] } }), { kind: "cron", days: 1 });
  assert.deepEqual(expectationOf({ on: { schedule: [{ cron: "0 9 * * 0" }], workflow_run: { workflows: ["x"] } } }), { kind: "mixed", days: 7 });
  assert.deepEqual(expectationOf({ on: { push: { branches: ["main"] } } }), { kind: "event", days: null });
});

test("连续失败会被抓出来（日报那次就是 startup_failure ×3）", () => {
  const { problems } = auditAutomation([cron("daily-digest.yml")], {
    "daily-digest.yml": [
      { created_at: "2026-11-21T06:00:00Z", conclusion: "startup_failure" },
      { created_at: "2026-11-20T06:00:00Z", conclusion: "startup_failure" },
      { created_at: "2026-11-19T06:00:00Z", conclusion: "startup_failure" },
    ],
  }, NOW);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /连续 3 次失败/);
});

test("逾期会被抓出来：期望每天一次，却 10 天没成功", () => {
  const { rows, problems } = auditAutomation([cron("daily-digest.yml")], {
    "daily-digest.yml": [{ created_at: "2026-11-13T06:00:00Z", conclusion: "success" }],
  }, NOW);
  assert.equal(rows[0].verdict, "problem");
  assert.match(problems[0], /逾期 9 天/);
});

test("只有 cron 却从来没跑过 = problem；事件驱动没跑过不算", () => {
  const cronNever = auditAutomation([cron("a11y.yml", 7)], {}, NOW);
  assert.equal(cronNever.problems.length, 1);
  assert.match(cronNever.problems[0], /从来没有运行过/);
  const pushNever = auditAutomation([{ file: "x.yml", expectation: { kind: "event", days: null } }], {}, NOW);
  assert.deepEqual(pushNever.problems, []);
});

test("健康样本保持安静（防止检查逻辑自己写空到一个永远红的程度）", () => {
  const { problems } = auditAutomation([cron("deploy.yml", 1)], {
    "deploy.yml": [{ created_at: "2026-11-22T18:00:00Z", conclusion: "success" }],
  }, NOW);
  assert.deepEqual(problems, []);
});

test("运行证据保留 run/attempt、关键步骤、degraded 连击、产物版本与 fallback SHA", () => {
  const { rows, problems } = auditAutomation([cron("refresh-us-macro.yml")], {
    "refresh-us-macro.yml": [
      {
        id: 902,
        run_attempt: 2,
        created_at: "2026-11-22T10:00:00Z",
        run_started_at: "2026-11-22T10:00:00Z",
        updated_at: "2026-11-22T10:01:00Z",
        conclusion: "success",
        degraded: true,
        artifact_version: "snapshot-v3",
        fallback_sha: "abc123",
        jobs: [{ steps: [{ name: "Report refresh status", key: true, outcome: "degraded" }] }],
      },
      {
        id: 901,
        run_attempt: 1,
        created_at: "2026-11-21T10:00:00Z",
        conclusion: "success",
        degraded: true,
      },
      { id: 900, run_attempt: 1, created_at: "2026-11-20T10:00:00Z", conclusion: "success" },
    ],
  }, NOW);
  assert.equal(rows[0].lastRunId, 902);
  assert.equal(rows[0].lastRunAttempt, 2);
  assert.deepEqual(rows[0].lastSteps, [{ name: "Report refresh status", outcome: "degraded" }]);
  assert.equal(rows[0].degradedStreak, 2);
  assert.equal(rows[0].lastArtifactVersion, "snapshot-v3");
  assert.equal(rows[0].lastFallbackSha, "abc123");
  assert.equal(rows[0].lastDurationSeconds, 60);
  assert.ok(problems.some((problem: string) => /连续 2 次 degraded/.test(problem)));
});

test("run conclusion 为 success 也挡不住关键步骤的真实失败 outcome", () => {
  const { rows, problems } = auditAutomation([cron("daily-digest.yml")], {
    "daily-digest.yml": [{
      id: 7,
      run_attempt: 1,
      created_at: "2026-11-22T10:00:00Z",
      conclusion: "success",
      jobs: [{ steps: [{ name: "Assert today's digest really landed", key: true, outcome: "failure", conclusion: "success" }] }],
    }],
  }, NOW);
  assert.equal(rows[0].verdict, "problem");
  assert.equal(rows[0].lastSteps[0].outcome, "failure");
  assert.ok(problems.some((problem: string) => /关键步骤.*Assert today's digest/.test(problem)));
});

test("完成戳分离 attemptedAt/completedAt，只有达到覆盖范围才完成", () => {
  assert.equal(typeof health.completionRecord, "function");
  const input = {
    attemptedAt: "2026-11-23T00:00:00Z",
    now: new Date("2026-11-23T00:10:00Z"),
    expectedPages: 2,
    actualPages: 2,
    runId: 44,
    runAttempt: 3,
  };
  assert.deepEqual(health.completionRecord(input), {
    schemaVersion: 1,
    attemptedAt: "2026-11-23T00:00:00Z",
    completedAt: "2026-11-23T00:10:00.000Z",
    status: "completed",
    expectedPages: 2,
    actualPages: 2,
    coverage: 1,
    runId: 44,
    runAttempt: 3,
  });
  const partial = health.completionRecord({ ...input, actualPages: 1 });
  assert.equal(partial.status, "incomplete");
  assert.equal(partial.completedAt, null);
  assert.equal(partial.coverage, 0.5);
  assert.equal(health.completionRecord({ ...input, expectedPages: 0, actualPages: 0 }).status, "incomplete");
});

test("共用写入协议固定顺序、冲突失败、新基线重算与有界 push", () => {
  assert.deepEqual(health.SHARED_WRITE_PROTOCOL?.phases, [
    "base-sha",
    "write-lock",
    "fetch-rebase",
    "conflict-fail",
    "recompute-new-base",
    "bounded-push",
  ]);
  assert.equal(health.SHARED_WRITE_PROTOCOL.lock, "automation-content-writers");
  assert.equal(health.SHARED_WRITE_PROTOCOL.maxPushAttempts, 3);
  assert.equal(health.SHARED_WRITE_PROTOCOL.onConflict, "fail");
  assert.equal(health.SHARED_WRITE_PROTOCOL.artifactFirst, true);
});

test("site-audit 默认上传 attempted/completed artifact，仓库写戳仅显式兼容", async () => {
  const workflow = parse(await read(".github/workflows/site-audit.yml"));
  const steps = workflow.jobs.audit.steps;
  const upload = steps.find((step: { name?: string }) => step.name === "Upload report artifact");
  assert.match(upload.with.path, /site-audit-attempt\.json/);
  assert.match(upload.with.path, /site-audit-completion\.json/);
  assert.match(upload.with.path, /site-audit-stamp\.json/);
  const legacy = steps.find((step: { name?: string }) => step.name === "Record the audit stamp");
  assert.match(legacy.if, /SITE_AUDIT_COMMIT_STAMP/);
  assert.match(legacy.if, /steps\.completion\.outputs\.completed == 'true'/);
});

test("API 陈旧使用独立严格 job 和可重试 issue，不混进网站发布结论", async () => {
  const workflow = parse(await read(".github/workflows/site-audit.yml"));
  const job = workflow.jobs["api-freshness"];
  assert.ok(job, "独立 API 新鲜度 job 不存在");
  assert.equal(job.permissions.contents, "read");
  assert.equal(job.permissions.issues, "write");
  const strict = job.steps.find((step: { id?: string }) => step.id === "api_freshness");
  assert.match(strict.run, /--strict/);
  assert.match(strict.run, /--sync-issue/);
  assert.match(strict.run, /--outbox=\/tmp\/api-freshness-artifact\/outbox\.json/);
  assert.ok(job.steps.some((step: { uses?: string }) => step.uses === "actions/upload-artifact@v4"));
  const auditRuns = workflow.jobs.audit.steps.map((step: { run?: string }) => step.run ?? "").join("\n");
  assert.doesNotMatch(auditRuns, /check-api-freshness/, "网站审计 job 不应吞并 API 严格结论");

  assert.equal(typeof api.buildApiFreshnessIssue, "function");
  const desired = api.buildApiFreshnessIssue({
    base: "https://example.test",
    referencePeriod: "2026-11-23",
    rows: [{ label: "美股宏观（BLS）", ageDays: 9, maxAgeDays: 7, stale: true }],
  });
  assert.equal(desired.action, "open");
  assert.match(desired.body, /独立于网站发布/);
  assert.match(desired.body, /BLS/);
  assert.ok(desired.fingerprint);
});

test("已接进每周巡检，且巡检步骤带了 token", async () => {
  const audit = await read("scripts/weekly-audit.mjs");
  assert.match(audit, /check-automation-health\.mjs/);
  assert.match(audit, /自动化体检/);
  const deploy = await read(".github/workflows/deploy.yml");
  assert.match(deploy, /id: weekly-audit\n\s+env:\n(?:.*\n)*?\s+GITHUB_TOKEN: \$\{\{ github\.token \}\}/);
});

async function refreshStatus(env: Record<string, string>) {
  const workflow = parse(await read(".github/workflows/refresh-us-macro.yml"));
  const status = workflow.jobs.refresh.steps.find((candidate: { id?: string }) => candidate.id === "status");
  assert.ok(status, "缺少统一的 refresh 状态汇总步骤");
  const root = await mkdtemp(join(tmpdir(), "us-macro-status-"));
  try {
    const output = join(root, "output");
    const summary = join(root, "summary");
    await Promise.all([writeFile(output, ""), writeFile(summary, "")]);
    const result = spawnSync("bash", ["-euo", "pipefail", "-c", status.run], {
      encoding: "utf8",
      env: {
        ...process.env,
        GITHUB_OUTPUT: output,
        GITHUB_STEP_SUMMARY: summary,
        SNAPSHOT_DEGRADED: "",
        ...env,
      },
    });
    return {
      status: result.status,
      output: await readFile(output, "utf8"),
      summary: await readFile(summary, "utf8"),
      stderr: result.stderr,
    };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("refresh-us-macro：两个上游失败必须显示 degraded，不能显示完整成功", async () => {
  const result = await refreshStatus({
    QUOTES_OUTCOME: "failure",
    MACRO_OUTCOME: "failure",
    COMMIT_OUTCOME: "success",
    SYNC_OUTCOME: "success",
    SNAPSHOT_DEGRADED: "true",
  });
  assert.notEqual(result.status, 0, "两个上游失败不能以成功退出");
  assert.match(result.output, /refresh_status=degraded/);
  assert.doesNotMatch(result.output, /refresh_status=success/);
  assert.match(result.summary, /degraded/);
});

test("refresh-us-macro：同步失败显示 failed；全链路成功才显示 success", async () => {
  const base = {
    QUOTES_OUTCOME: "success",
    MACRO_OUTCOME: "success",
    COMMIT_OUTCOME: "success",
  };
  const failed = await refreshStatus({ ...base, SYNC_OUTCOME: "failure" });
  assert.notEqual(failed.status, 0);
  assert.match(failed.output, /refresh_status=failed/);
  assert.doesNotMatch(failed.output, /refresh_status=success/);

  const healthy = await refreshStatus({ ...base, SYNC_OUTCOME: "success" });
  assert.equal(healthy.status, 0, healthy.stderr);
  assert.match(healthy.output, /refresh_status=success/);
});
