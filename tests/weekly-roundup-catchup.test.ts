/**
 * 「本周看点」自愈（第 161 轮）。
 *
 * `weekly-roundup.yml` 只有 cron，而这个仓库的 schedule 会延迟甚至整天不触发 ——
 * 周日没跑就等于永久缺一期，而站点照常构建、门禁全绿。这条自愈挂在部署流程里：
 * 目标周 = 最近一个周日的 ISO 周，缺才生成。
 */
import assert from "node:assert/strict";
import { access, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { parse } from "yaml";

import { isoWeek, roundupState, targetWeek, weekLabel } from "../scripts/check-weekly-roundup.mjs";
import { commandOutput, makeScriptSandbox, runTypeScriptEntry } from "./lib/task10-script-harness.ts";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("ISO 周：常规周一为起点", () => {
  assert.equal(weekLabel(isoWeek(2026, 11, 22)), "2026-W47", "周日属于本 ISO 周");
  assert.equal(weekLabel(isoWeek(2026, 11, 15)), "2026-W46");
  assert.equal(weekLabel(isoWeek(2026, 1, 1)), "2026-W01");
});

test("ISO 周：跨年边界（最容易写错的地方）", () => {
  // 2027-01-01 是周五，属于 2026 年的第 53 周
  assert.equal(weekLabel(isoWeek(2027, 1, 1)), "2026-W53");
  // 2024-12-30 是周一，属于 2025 年第 1 周
  assert.equal(weekLabel(isoWeek(2024, 12, 30)), "2025-W01");
});

test("目标周：周日当天是本周，之后归到刚结束的那周", () => {
  const sunday = new Date("2026-11-22T02:00:00Z"); // 北京 10:00 周日
  assert.equal(weekLabel(targetWeek(sunday)), "2026-W47");
  const monday = new Date("2026-11-23T02:00:00Z");
  assert.equal(weekLabel(targetWeek(monday)), "2026-W47", "周一还要认上周末那周");
  const saturday = new Date("2026-11-28T02:00:00Z");
  assert.equal(weekLabel(targetWeek(saturday)), "2026-W47", "周六也不该提前生成下一周");
});

test("状态判定：缺 zh 要生成、缺 en 要翻译、都有就收手", () => {
  assert.equal(roundupState({ zh: false, en: false }).exitCode, 10);
  assert.equal(roundupState({ zh: true, en: false }).exitCode, 11);
  assert.equal(roundupState({ zh: true, en: true }).exitCode, 0);
});

test("部署流程里挂着这条自愈，且带质量闸", async () => {
  const workflow = parse(await read(".github/workflows/deploy.yml"));
  const steps = workflow.jobs["catch-up-digest"].steps as { name?: string; run?: string; env?: Record<string, string> }[];
  const step = steps.find((s) => (s.name ?? "").includes("Weekly roundup"));
  assert.ok(step, "catch-up-digest 里要有周报自愈步骤");
  assert.match(step.run ?? "", /check-weekly-roundup\.mjs/, "用检查器判断缺不缺");
  assert.match(step.run ?? "", /weekly-roundup\.ts/, "缺的时候才生成");
  assert.match(step.run ?? "", /translate-digest\.ts/, "生成完要补英文版（缺 en 会死链）");
  assert.match(step.run ?? "", /check-digest-placeholders/, "占位符不许发出去");
  assert.match(step.run ?? "", /git checkout -- src\/content/, "任何一道闸不过都要回滚");
  assert.match(step.run ?? "", /dispatches/, "机器人 push 不触发 workflow，要手动 dispatch");
  assert.equal(step.env?.DOUBAO_API_KEY, "${{ secrets.DOUBAO_API_KEY }}");
});

test("周报脚本自己仍然只写中文（英文由翻译补齐，别指望它）", async () => {
  const script = await read("scripts/weekly-roundup.ts");
  assert.match(script, /\.zh\.mdx/);
  assert.doesNotMatch(script, /\.en\.mdx/, "en 版是 translate-digest 产出的");
});

test("翻译失败必须留下原因（日志接口 403，只打日志等于没打）", async () => {
  const workflow = parse(await read(".github/workflows/deploy.yml"));
  const steps = workflow.jobs["catch-up-digest"].steps as { name?: string; run?: string }[];
  const step = steps.find((x) => (x.name ?? "").includes("Weekly roundup"));
  assert.match(step?.run ?? "", /--expect="weekly-\$\{WEEK\}"/, "要用 --expect 断言目标文件真产出了");
  assert.match(step?.run ?? "", /for ATTEMPT in 1 2/, "LLM 抖动要重试");
  // ✗ 行必须被摘出来写进 annotation，否则下次还是只看到"缺英文版"
  assert.match(step?.run ?? "", /note "::warning::周报英文版第 \$ATTEMPT 次翻译失败/);
});

const WEEKLY_MDX = `---
lang: zh
translationKey: weekly-2026-W01
title: "本周 AI 看点"
description: "用于验证真实翻译入口的确定性 fixture"
date: 2026-01-04
tags: [digest, weekly]
draft: false
---

# 本周看点

这里有一段足够长的中文正文，用来通过翻译输出长度检查。它描述模型、检索、引用和自动化质量门禁，避免把短输出误认为成功。

- [阅读原始 AI 文章](/ai/example-post/)
- [阅读投资复盘](/invest/example-recap/)

<details><summary>展开细节</summary>保留这些 MDX 标签与结构。</details>
`;

async function weeklyFixture(t) {
  const root = await makeScriptSandbox(t);
  const dir = path.join(root, "src", "content", "ai");
  await mkdir(dir, { recursive: true });
  const srcPath = path.join(dir, "weekly-2026-W01.zh.mdx");
  const dstPath = path.join(dir, "weekly-2026-W01.en.mdx");
  await writeFile(srcPath, WEEKLY_MDX);
  return { root, dir, srcPath, dstPath };
}

function translateFixture(root: string, scenario: "translate-fail" | "translate-ok", fakeLog: string) {
  return runTypeScriptEntry(root, "scripts/translate-digest.ts", ["--expect=weekly-2026-W01"], {
    fakeTarget: "translate",
    env: {
      DOUBAO_API_KEY: "fixture-only-key",
      ARK_API_KEY: "",
      TASK10_FAKE_SCENARIO: scenario,
      TASK10_FAKE_LOG: fakeLog,
    },
  });
}

test("translate --expect 真实入口：无 key 时退出 2 且不伪造英文文件", async (t) => {
  const { root, dstPath } = await weeklyFixture(t);
  const result = runTypeScriptEntry(root, "scripts/translate-digest.ts", ["--expect=weekly-2026-W01"], {
    env: { DOUBAO_API_KEY: "", ARK_API_KEY: "" },
  });
  assert.equal(result.status, 2, commandOutput(result));
  await assert.rejects(access(dstPath));
});

test("translate --expect 真实入口：stub chat 连续失败时退出 2 且不写目标文件", async (t) => {
  const { root, dstPath } = await weeklyFixture(t);
  const fakeLog = path.join(root, "translate-calls.jsonl");
  const result = translateFixture(root, "translate-fail", fakeLog);
  assert.equal(result.status, 2, commandOutput(result));
  assert.match(commandOutput(result), /fake translator unavailable/);
  await assert.rejects(access(dstPath));
  const calls = await readFile(fakeLog, "utf8");
  assert.equal((calls.match(/"operation":"chat"/g) ?? []).length, 2, "真实重试策略应执行两次");
});

test("translate --expect 真实入口：stub chat 成功写 MDX、哈希和本地化链接，再跑不重复调用", async (t) => {
  const { root, dir, dstPath } = await weeklyFixture(t);
  const fakeLog = path.join(root, "translate-calls.jsonl");
  const first = translateFixture(root, "translate-ok", fakeLog);
  assert.equal(first.status, 0, commandOutput(first));
  const translated = await readFile(dstPath, "utf8");
  assert.match(translated, /^lang: en$/m);
  assert.match(translated, /^sourceHash: "[a-f0-9]{64}"$/m);
  assert.match(translated, /\]\(\/en\/ai\/example-post\/\)/);
  assert.match(translated, /\]\(\/en\/invest\/example-recap\/\)/);
  assert.match(translated, /<details><summary>展开细节<\/summary>/);
  assert.equal((await readdir(dir)).filter((name) => name.endsWith(".tmp")).length, 0, "原子写临时文件必须清理");

  const second = translateFixture(root, "translate-ok", fakeLog);
  assert.equal(second.status, 0, commandOutput(second));
  assert.equal(await readFile(dstPath, "utf8"), translated);
  const calls = await readFile(fakeLog, "utf8");
  assert.equal((calls.match(/"operation":"chat"/g) ?? []).length, 1, "sourceHash 未变时不得重复翻译");
});

test("daily digest 的目标翻译失败不得被 continue-on-error 吞掉", async () => {
  const workflow = parse(await read(".github/workflows/daily-digest.yml"));
  const steps = workflow.jobs["fetch-and-commit"].steps as { name?: string; "continue-on-error"?: boolean }[];
  const step = steps.find((candidate) => (candidate.name ?? "").includes("Translate posts"));
  assert.ok(step, "daily digest 必须有翻译步骤");
  assert.equal(step["continue-on-error"], undefined, "翻译步骤失败必须让 job 失败");
});
