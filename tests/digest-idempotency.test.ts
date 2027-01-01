/**
 * 日报流水线必须"跑两次等于跑一次"（第 106 轮）。
 *
 * 现实：本仓库的 `schedule` 实测延迟 5–7.5 小时，11-21 那天干脆整天没触发，内容缺了三天。
 * 所以加了备用 cron。但重复触发不能变成重复花钱：`digest-fetch.ts` 原来只在**写文件**时
 * 判断"已存在"，抓源和 LLM 摘要早就跑完了 —— 备用 cron 会白烧一遍模型调用。
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

import { digestTargets, existingTargets, planDigestRuns, writeIfNew } from "../scripts/digest-fetch.ts";

test("both 模式要两个文件，单流模式只要一个", () => {
  assert.deepEqual(
    digestTargets("both", "2026-11-21").map((t) => `${t.stream}/${t.file}`),
    ["ai/digest-2026-11-21.zh.mdx", "invest/digest-2026-11-21.zh.mdx"],
  );
  assert.deepEqual(digestTargets("ai", "2026-11-21").map((t) => t.stream), ["ai"]);
});

test("按流判断已有产物：AI 有了投资没写时，只补缺的那一路", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "digest-"));
  await mkdir(path.join(dir, "ai"), { recursive: true });
  await writeFile(path.join(dir, "ai", "digest-2026-11-21.zh.mdx"), "x");
  const done = await existingTargets("both", "2026-11-21", dir);
  assert.deepEqual(done.map((t) => t.stream), ["ai"], "不该把已有的那路重复生成");
  const all = await existingTargets("ai", "2026-11-21", dir);
  assert.equal(all.length, 1, "单流模式下当天已有就该全部跳过");
});

test("当天什么都没有时返回空（必须真的去生成）", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "digest-"));
  assert.deepEqual(await existingTargets("both", "2026-11-21", dir), []);
});

test("force 会把新内容真正覆盖到已有日报", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "digest-force-"));
  const file = path.join(dir, "digest-2026-11-21.zh.mdx");
  await writeFile(file, "old digest", "utf8");

  assert.equal(await writeIfNew(file, "new digest", true), true);
  assert.equal(await readFile(file, "utf8"), "new digest");
});

test("普通模式当天两路都已存在时零重复 LLM 调用", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "digest-no-repeat-"));
  for (const stream of ["ai", "invest"]) {
    await mkdir(path.join(dir, stream), { recursive: true });
    await writeFile(path.join(dir, stream, "digest-2026-11-21.zh.mdx"), "existing");
  }
  let llmCalls = 0;
  const runners = {
    ai: async () => { llmCalls += 1; },
    invest: async () => { llmCalls += 1; },
  };

  await planDigestRuns({ mode: "both", date: "2026-11-21", contentDir: dir, runners });
  assert.equal(llmCalls, 0, "已有日报不能在写盘前重新抓源并调用摘要模型");
});

test("both 只执行缺失的一路", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "digest-missing-"));
  await mkdir(path.join(dir, "ai"), { recursive: true });
  await writeFile(path.join(dir, "ai", "digest-2026-11-21.zh.mdx"), "existing");
  const calls: string[] = [];
  const runners = {
    ai: async () => { calls.push("ai"); },
    invest: async () => { calls.push("invest"); },
  };

  await planDigestRuns({ mode: "both", date: "2026-11-21", contentDir: dir, runners });
  assert.deepEqual(calls, ["invest"], "AI 已存在时只能补投资日报");
});

test("force 重跑两路并把 force 传给执行器", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "digest-force-plan-"));
  for (const stream of ["ai", "invest"]) {
    await mkdir(path.join(dir, stream), { recursive: true });
    await writeFile(path.join(dir, stream, "digest-2026-11-21.zh.mdx"), "existing");
  }
  const calls: { stream: string; date: string; force: boolean }[] = [];
  const runners = {
    ai: async (date: string, options: { force: boolean }) => {
      calls.push({ stream: "ai", date, force: options.force });
    },
    invest: async (date: string, options: { force: boolean }) => {
      calls.push({ stream: "invest", date, force: options.force });
    },
  };

  await planDigestRuns({ mode: "both", date: "2026-11-21", contentDir: dir, force: true, runners });
  assert.deepEqual(calls, [
    { stream: "ai", date: "2026-11-21", force: true },
    { stream: "invest", date: "2026-11-21", force: true },
  ], `force 执行顺序不符合预期：${JSON.stringify(calls)}`);
});

test("Wind 一次发布只读取一个 as_of，并传透所有 MDX/JSON", () => {
  const probe = String.raw`
import datetime
import importlib.util
import json
import os
import sys
import types

spec = importlib.util.spec_from_file_location("wind_publisher_test", sys.argv[1])
publisher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(publisher)

quality = types.ModuleType("quality")
quality.is_publishable = lambda data: True
quality.looks_like_credit_failure = lambda data: False
fetcher = types.ModuleType("fetcher")
fetcher._en_name = lambda name: name
fetcher.build_report_en = lambda *args, **kwargs: ("English recap", "English body")
sys.modules["quality"] = quality
sys.modules["fetcher"] = fetcher

real_datetime = datetime.datetime
class AdvancingClock(real_datetime):
    calls = 0
    @classmethod
    def now(cls, tz=None):
        cls.calls += 1
        return real_datetime(2026, 12, 31, 15, 30) + datetime.timedelta(seconds=cls.calls)
publisher.datetime.datetime = AdvancingClock

captured = []
publisher._publish_via_api = lambda payloads, date_str, token, dry_run: captured.append(payloads) or True
os.environ["GITHUB_TOKEN"] = "offline-test"
data = {
    "indices": [{"name": "上证指数", "change_pct": 1.2}],
    "sentiment": {},
    "watchlist": [{"code": "000001", "name": "平安银行"}],
    "hk_indices": [{"name": "恒生指数"}],
    "hk_watchlist": [{"code": "00700", "name": "腾讯控股"}],
    "details": {"000001": {"pe": 5}},
}
assert publisher.publish_to_zorotreeking("日报", "正文", data, dry_run=True)
payloads = captured[0]
json_payloads = [json.loads(text) for rel, text in payloads if rel.endswith(".json")]
assert len(json_payloads) == 3
stamps = [payload["asOf"] for payload in json_payloads]
assert len(set(stamps)) == 1, f"同一次发布产生了多个 as_of: {stamps}"
assert AdvancingClock.calls == 1, f"datetime.now() 被读取了 {AdvancingClock.calls} 次"
for payload in json_payloads:
    assert payload["date"] == "2026-12-31"
for rel, text in payloads:
    if rel.endswith(".mdx"):
        assert "date: 2026-12-31" in text
`;
  const result = spawnSync("python3", [
    "-B", "-c", probe, fileURLToPath(new URL("../scripts/wind/publisher.py", import.meta.url)),
  ], { encoding: "utf8" });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});

test("Wind 本地发布内容未变时不写盘", () => {
  const probe = String.raw`
import importlib.util
import os
import subprocess
import sys
import tempfile
from pathlib import Path

spec = importlib.util.spec_from_file_location("wind_publisher_noop_test", sys.argv[1])
publisher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(publisher)
with tempfile.TemporaryDirectory() as root:
    # pre-push 会注入主仓库 GIT_DIR；测试必须让临时仓库独立初始化。
    for key in ("GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_COMMON_DIR"):
        os.environ.pop(key, None)
    repo = Path(root)
    subprocess.run(["git", "init", str(repo)], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    target = repo / "src/data/snapshot.json"
    target.parent.mkdir(parents=True)
    target.write_text("same bytes", encoding="utf-8")
    os.utime(target, ns=(1_000_000_000, 1_000_000_000))
    before = target.stat().st_mtime_ns
    os.environ["ZOROTREEKING_REPO_PATH"] = str(repo)
    assert publisher._publish_via_local_git([("src/data/snapshot.json", "same bytes")], "2026-12-31", True)
    assert target.stat().st_mtime_ns == before, "内容相同仍写盘并改变了 mtime"
`;
  const result = spawnSync("python3", [
    "-B", "-c", probe, fileURLToPath(new URL("../scripts/wind/publisher.py", import.meta.url)),
  ], { encoding: "utf8" });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});

test("工作流有备用 cron，且 --force 能在需要时覆盖幂等", async () => {
  const wf = parse(await (await import("node:fs/promises")).readFile(
    new URL("../.github/workflows/daily-digest.yml", import.meta.url),
    "utf8",
  ));
  const crons = wf.on.schedule.map((s: { cron: string }) => s.cron);
  assert.equal(crons.length, 2, `应该有两条 cron（主 + 备用），实际：${crons.join(" / ")}`);
  assert.ok(crons.includes("17 18 * * *"));
  const source = await (await import("node:fs/promises")).readFile(
    new URL("../scripts/digest-fetch.ts", import.meta.url),
    "utf8",
  );
  assert.match(source, /--force/, "没有 --force 就只能改文件时间戳才能重跑");
});
