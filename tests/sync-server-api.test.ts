/**
 * 后端同步脚本的判定逻辑与安全网（第 1208 轮）。
 *
 * 这个脚本会**直接改生产**：上传、重启、必要时回滚。它的风险不在"功能对不对"，
 * 而在"某天有人顺手删掉一行备份/回滚，没人发现"。所以这里钉两件事：
 *   1) 纯逻辑（什么时候该同步、什么时候该跳过）必须可测，不能靠跑一遍线上验证；
 *   2) 安全网（sha 比对、备份、py_compile、restart、自检、探针、回滚）必须在源码里可见。
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { backupStamp, decide, DEFAULT_HOST, DEFAULT_REMOTE, LOCAL_FILE, parseArgs, sha256 } from "../scripts/sync-server-api.mjs";

const text = await readFile(new URL("../scripts/sync-server-api.mjs", import.meta.url), "utf8");

test("sha 一致就跳过：不做无意义的重启", () => {
  const plan = decide({ localSha: "aaa", remoteSha: "aaa" });
  assert.equal(plan.action, "skip");
  assert.match(plan.reason, /一致/);
});

test("sha 不同就要同步，并说清两边各是哪一版", () => {
  const plan = decide({ localSha: "aaaaaaaaaaaaaaaa", remoteSha: "bbbbbbbbbbbbbbbb" });
  assert.equal(plan.action, "sync");
  assert.match(plan.reason, /aaaaaaaaaaaa/);
  assert.match(plan.reason, /bbbbbbbbbbbb/);
});

test("--force 时内容一致也重推；读不到线上 sha 时按需要同步处理", () => {
  assert.equal(decide({ localSha: "aaa", remoteSha: "aaa", force: true }).action, "sync");
  assert.equal(decide({ localSha: "aaa", remoteSha: "" }).action, "sync");
  assert.match(decide({ localSha: "aaa", remoteSha: "" }).reason, /读不到/);
});

test("参数解析：默认值与覆盖", () => {
  const defaults = parseArgs([]);
  assert.equal(defaults.check, false);
  assert.equal(defaults.dryRun, false);
  assert.equal(defaults.force, false);
  assert.equal(defaults.host, DEFAULT_HOST);
  assert.equal(defaults.remote, DEFAULT_REMOTE);
  assert.equal(LOCAL_FILE, "ops/ai-agent/deepseek_chat_app.py", "同步的必须就是仓库里那份权威副本");

  const custom = parseArgs(["--check", "--dry-run", "--force", "--host=1.2.3.4", "--user=deploy", "--remote=/tmp/x.py"]);
  assert.equal(custom.check, true);
  assert.equal(custom.dryRun, true);
  assert.equal(custom.force, true);
  assert.equal(custom.host, "1.2.3.4");
  assert.equal(custom.user, "deploy");
  assert.equal(custom.remote, "/tmp/x.py");
});

test("sha256 与备份时间戳格式稳定（备份名要能被人肉认出来）", () => {
  assert.equal(sha256("abc"), sha256("abc"));
  assert.notEqual(sha256("abc"), sha256("abd"));
  assert.equal(backupStamp(new Date(2026, 11, 7, 15, 20, 2)), "20261207_152002");
});

test("安全网齐全：备份 → 上传 → 编译 → 重启 → 自检 → 探针 → 回滚", () => {
  const rails = [
    [/sha256sum/, "比对 sha 的步骤"],
    [/\.bak\./, "带时间戳的备份名"],
    [/py_compile/, "语法检查（坏文件不能直接上生产）"],
    [/systemctl restart/, "重启服务"],
    [/api\/market\/indices/, "本机接口自检（后端真正活着的证据）"],
    [/verify-api-surface\.mjs/, "12 条接口面探针"],
    [/rollback|回滚/, "失败自动回滚"],
    [/scp/, "上传用 scp"],
  ];
  for (const [pattern, hint] of rails) {
    assert.match(text, pattern, `缺少${hint}：生产脚本不能只靠人记得`);
  }
  assert.match(text, /--check/, "要能只查漂移不改线上");
  assert.match(text, /--dry-run/, "要能先看再做");
  assert.match(text, /fileURLToPath\(import\.meta\.url\)/, "被测试 import 的脚本必须有 main guard");
});

test("回滚通过 SSH 在服务器内 cp 备份，不用 remote-to-local SCP", () => {
  const start = text.indexOf("const rollback = async");
  const end = text.indexOf('console.log("[2/5] 上传")', start);
  assert.ok(start >= 0 && end > start, "要能定位完整回滚块");
  const rollback = text.slice(start, end);

  assert.match(
    rollback,
    /const restored = await run\("ssh", sshTarget\(args, \[`cp \$\{backup\} \$\{args\.remote\}`\]\)/,
    "备份与目标都在服务器上，恢复必须走 SSH 服务器内 cp",
  );
  assert.doesNotMatch(
    rollback,
    /`\$\{args\.user\}@\$\{args\.host\}:\$\{backup\}`/,
    "禁止把远端备份作为 SCP 源、把服务器目标误当本地路径",
  );
  const restored = rollback.indexOf("const restored = await run");
  const restarted = rollback.indexOf("const restarted = await run");
  assert.ok(restored >= 0 && restarted > restored, "文件恢复后沿用现有 restart");
});

test("仓库里登记了这两个命令（否则等于没写）", async () => {
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.match(pkg.scripts["sync:server-api"] ?? "", /sync-server-api\.mjs/);
  assert.match(pkg.scripts["check:server-api-drift"] ?? "", /sync-server-api\.mjs --check/);
});

test("支持 CI 用临时私钥：--key 或 SSH_KEY", () => {
  assert.equal(parseArgs(["--key=/tmp/deploy_key"]).key, "/tmp/deploy_key");
  assert.equal(parseArgs([]).key, process.env.SSH_KEY ?? "");
  assert.match(text, /"-i"/, "ssh/scp 要能带私钥：CI 的密钥在 ~/.ssh/deploy_key，不是默认位置");
});

test("--check 不把『读不到』当成『不一致』：CI 里这类误报会天天响", () => {
  assert.match(text, /无法判断是否漂移/);
  assert.match(text, /if \(!remote\)[\s\S]{0,200}return 2/, "读不到要给独立的退出码，不能混成漂移");
});

test("部署流程里跑漂移检查，但只发 warning、不阻塞发布（第 1208 轮）", async () => {
  const { parse } = await import("yaml");
  const wf = parse(await readFile(new URL("../.github/workflows/deploy.yml", import.meta.url), "utf8"));
  const steps = wf.jobs["build-and-deploy"].steps as { name?: string; run?: string; "continue-on-error"?: boolean; env?: Record<string, string> }[];
  const step = steps.find((s) => (s.name ?? "").startsWith("Backend code drift"));
  assert.ok(step, "部署流程里要有后端副本漂移检查");
  assert.equal(step["continue-on-error"], true, "漂移检查不能阻塞发布");
  assert.match(step.run ?? "", /sync-server-api\.mjs --check/);
  assert.match(step.run ?? "", /GITHUB_STEP_SUMMARY/, "结果要写进 step summary，否则没人看");
  assert.match(step.run ?? "", /::warning title=后端副本漂移::/);
  assert.match(step.run ?? "", /exit 0/, "无论结果如何都不能让这步失败");
  assert.ok(step.env?.SERVER_HOST, "要复用部署用的 SSH_HOST，别另起一套配置");
});
