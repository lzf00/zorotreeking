/**
 * 后端同步脚本的纯逻辑与 fake SSH/SCP 行为测试。
 *
 * 所有集成测试都先把脚本复制到 /tmp 的独立仓库夹具，再把 PATH 中的 ssh/scp
 * 替换成本文件生成的假程序。测试不连接服务器、不重启服务，也不触碰仓库里的后端副本。
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import * as sync from "../scripts/sync-server-api.mjs";

const { backupStamp, decide, DEFAULT_HOST, DEFAULT_REMOTE, LOCAL_FILE, parseArgs, sha256 } = sync;
const SCRIPT_PATH = fileURLToPath(new URL("../scripts/sync-server-api.mjs", import.meta.url));
const REAL_BACKEND = fileURLToPath(new URL("../ops/ai-agent/", import.meta.url));
const FRAMEWORK_FAKES = fileURLToPath(new URL("./backend_chat_modular_test.py", import.meta.url));
const source = await readFile(SCRIPT_PATH, "utf8");

const fakeTransport = String.raw`#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const tool = path.basename(process.argv[1]);
const statePath = process.env.SYNC_FAKE_STATE;
const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
const args = process.argv.slice(2);
const save = () => fs.writeFileSync(statePath, JSON.stringify(state, null, 2));
const record = (action, command = "") => {
  state.operations.push({ tool, action, args, command });
  save();
};
const finish = (code, stdout = "", stderr = "") => {
  if (stdout) process.stdout.write(stdout);
  if (stderr) process.stderr.write(stderr);
  process.exitCode = code;
};
if (tool === "scp") {
  record("upload");
  if (state.failUpload) finish(1, "", "fake scp failure");
  else finish(0);
} else {
  const target = args.findIndex((arg) => arg.includes("@"));
  const command = target >= 0 ? args[target + 1] || "" : "";
  let action = "other-ssh";
  if (command.includes("'state'")) action = "remote-state";
  else if (command.includes("'backup'")) action = "backup";
  else if (command.includes("'prepare'")) action = "prepare";
  else if (command.includes("'import-probe'")) action = "import-probe";
  else if (command.includes("'chat-probe'")) action = "chat-probe";
  else if (command.includes("'publish'")) action = "publish";
  else if (command.includes("'activate'")) action = "activate";
  else if (command.includes("'rollback'")) action = "rollback";
  else if (command.includes("py_compile")) action = "compile";
  else if (command.includes("systemctl restart")) action = "restart";
  else if (command.includes("curl")) action = "health";
  record(action, command);
  if (state.failActions && state.failActions.includes(action)) {
    finish(1, "", "fake " + action + " failure");
  } else if (action === "remote-state") {
    if (!state.remoteAvailable) finish(255, "", "fake ssh unavailable");
    else {
      finish(0, JSON.stringify({
        entrySha: state.remoteEntrySha || "",
        manifestSha: state.remoteManifestSha || "",
        actualDrift: state.remoteActualDrift || [],
        extraPaths: state.remoteExtraPaths || [],
      }) + "\n");
    }
  } else if (action === "import-probe") {
    finish(0, "SYNC_IMPORT_PROBE_OK {\"modules\":3}\n");
  } else if (action === "chat-probe") {
    finish(0, "SYNC_CHAT_SSE_PROBE_OK {\"content\":\"deploy-probe-content\"}\n");
  } else if (action === "activate") {
    state.activePackage = "new";
    save();
    finish(0, "activated\n");
  } else if (action === "rollback") {
    state.activePackage = "old";
    state.rollbacks += 1;
    save();
    finish(0, "restored\n");
  } else if (action === "restart") {
    state.calls.restart += 1;
    save();
    const failed = state.failRestartCalls && state.failRestartCalls.includes(state.calls.restart);
    finish(failed ? 1 : 0, failed ? "inactive\n" : "active\n", failed ? "fake restart failure\n" : "");
  } else if (action === "health") {
    state.calls.health += 1;
    save();
    const failed = state.failHealthCalls && state.failHealthCalls.includes(state.calls.health);
    finish(failed ? 1 : 0, failed ? '{"ok":false}\n' : '{"ok":true}\n', failed ? "fake health failure\n" : "");
  } else {
    finish(0, "ok\n");
  }
}
`;

const fakeProbe = String.raw`#!/usr/bin/env node
import fs from "node:fs";
const statePath = process.env.SYNC_FAKE_STATE;
const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
state.calls.probe += 1;
state.operations.push({ tool: "probe", action: "probe", args: process.argv.slice(2), command: "" });
fs.writeFileSync(statePath, JSON.stringify(state, null, 2));
process.exitCode = state.failProbeCalls && state.failProbeCalls.includes(state.calls.probe) ? 1 : 0;
`;

async function makeHarness(t, options: Record<string, unknown> = {}) {
  const root = await mkdtemp(join(tmpdir(), "task9-sync-test-"));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const backend = join(root, "ops/ai-agent");
  await mkdir(join(root, "scripts"), { recursive: true });
  await mkdir(join(backend, "chat/nested"), { recursive: true });
  await mkdir(join(root, "bin"), { recursive: true });
  await copyFile(SCRIPT_PATH, join(root, "scripts/sync-server-api.mjs"));
  const scriptPath = await realpath(join(root, "scripts/sync-server-api.mjs"));
  await writeFile(join(backend, "deepseek_chat_app.py"), "# single-file FastAPI entry\nAPP = 'old-compatible'\n");
  if (options.withChat !== false) {
    await writeFile(join(backend, "chat/service.py"), "ANSWER = 'first'\n");
    await writeFile(join(backend, "chat/nested/provider.py"), "PROVIDER = 'fake'\n");
    await mkdir(join(backend, "chat/__pycache__"), { recursive: true });
    await writeFile(join(backend, "chat/__pycache__/service.pyc"), "not source");
    await writeFile(join(backend, "chat/notes.txt"), "not an authorized package path");
  }
  await writeFile(join(backend, ".env"), "SECRET=must-never-be-packaged\n");
  await writeFile(join(root, "scripts/verify-api-surface.mjs"), fakeProbe);
  await writeFile(join(root, "bin/ssh"), fakeTransport);
  await writeFile(join(root, "bin/scp"), fakeTransport);
  await chmod(join(root, "bin/ssh"), 0o755);
  await chmod(join(root, "bin/scp"), 0o755);

  const state = {
    remoteAvailable: true,
    remoteEntrySha: "legacy-entry-sha",
    remoteManifestSha: "",
    failUpload: false,
    failActions: [],
    failRestartCalls: [],
    failHealthCalls: [],
    failProbeCalls: [],
    activePackage: "old",
    rollbacks: 0,
    calls: { restart: 0, health: 0, probe: 0 },
    operations: [],
    ...options,
  };
  delete state.withChat;
  delete state.remoteName;
  const statePath = join(root, "fake-state.json");
  await writeFile(statePath, JSON.stringify(state));
  const key = join(root, "fake deploy key");
  const knownHosts = join(root, "fake known hosts");
  await writeFile(key, "fake key; never used for a network connection");
  await writeFile(knownHosts, "fake.invalid ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeFakeFakeFakeFakeFakeFakeFakeFakeFakeFake\n");

  const run = (extraArgs: string[] = []) => spawnSync(
    process.execPath,
    [
      scriptPath,
      "--host=fake.invalid",
      "--user=fake-user",
      `--remote=${join(root, "remote", options.remoteName || "deepseek_chat_app.py")}`,
      `--key=${key}`,
      `--known-hosts=${knownHosts}`,
      ...extraArgs,
    ],
    {
      cwd: root,
      encoding: "utf8",
      timeout: 20_000,
      env: {
        ...process.env,
        PATH: `${join(root, "bin")}:${process.env.PATH}`,
        SYNC_FAKE_STATE: statePath,
        VERIFY_BASE: "https://fake.invalid",
      },
    },
  );
  const readState = async () => JSON.parse(await readFile(statePath, "utf8"));
  const updateState = async (patch) => {
    const current = await readState();
    await writeFile(statePath, JSON.stringify({ ...current, ...patch }));
  };
  return { root, backend, run, readState, updateState };
}

function actions(state) {
  return state.operations.map((operation) => operation.action);
}

function assertSuccess(result) {
  assert.equal(result.status, 0, `stdout:\n${result.stdout}\nstderr:\n${result.stderr}\nerror:${result.error ?? ""}`);
}

function embeddedPython(name) {
  const marker = `const ${name} = String.raw\``;
  const start = source.indexOf(marker);
  assert.ok(start >= 0, `缺少嵌入式 Python：${name}`);
  const contentStart = start + marker.length;
  const end = source.indexOf("`;", contentStart);
  assert.ok(end > contentStart);
  return source.slice(contentStart, end);
}

async function writePythonPackage(root, pkg, directoryName) {
  const directory = join(root, directoryName);
  await mkdir(directory, { recursive: true });
  for (const item of pkg.sources) {
    const path = join(directory, ...item.path.split("/"));
    await mkdir(join(path, ".."), { recursive: true });
    await writeFile(path, item.data);
  }
  await writeFile(join(directory, ".sync-manifest.json"), pkg.manifestText);
  return directory;
}

function runPython(script, args, hint = "Python helper") {
  const result = spawnSync("python3", [script, ...args], { encoding: "utf8", timeout: 30_000 });
  assert.equal(result.status, 0, `${hint}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}\nerror:${result.error ?? ""}`);
  return result;
}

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

test("参数解析保留单文件目标，并支持固定 known_hosts", () => {
  const defaults = parseArgs([]);
  assert.equal(defaults.check, false);
  assert.equal(defaults.dryRun, false);
  assert.equal(defaults.force, false);
  assert.equal(defaults.host, DEFAULT_HOST);
  assert.equal(defaults.remote, DEFAULT_REMOTE);
  assert.equal(LOCAL_FILE, "ops/ai-agent/deepseek_chat_app.py", "systemd 的单文件入口保持不变");
  assert.ok(defaults.knownHosts, "必须固定 host key，不能回退为 accept-new");

  const custom = parseArgs(["--check", "--dry-run", "--force", "--host=1.2.3.4", "--user=deploy", "--remote=/tmp/x.py", "--known-hosts=/tmp/known_hosts"]);
  assert.equal(custom.check, true);
  assert.equal(custom.dryRun, true);
  assert.equal(custom.force, true);
  assert.equal(custom.host, "1.2.3.4");
  assert.equal(custom.user, "deploy");
  assert.equal(custom.remote, "/tmp/x.py");
  assert.equal(custom.knownHosts, "/tmp/known_hosts");
});

test("sha256 与备份时间戳格式稳定", () => {
  assert.equal(sha256("abc"), sha256("abc"));
  assert.notEqual(sha256("abc"), sha256("abd"));
  assert.equal(backupStamp(new Date(2026, 11, 7, 15, 20, 2)), "20261207_152002");
});

test("目录包 manifest 有版本和 SHA，且只含授权源码路径", async (t) => {
  const h = await makeHarness(t);
  assert.equal(typeof sync.buildPackageManifest, "function", "缺少目录包 manifest 构建器");
  const pkg = await sync.buildPackageManifest(h.backend);
  assert.equal(pkg.manifest.schemaVersion, 1);
  assert.equal(pkg.manifest.entry, "deepseek_chat_app.py");
  assert.deepEqual(pkg.manifest.files.map((file) => file.path), [
    "chat/nested/provider.py",
    "chat/service.py",
    "deepseek_chat_app.py",
  ]);
  assert.equal(pkg.manifestSha, sha256(pkg.manifestText), "版本目录必须以 manifest 内容 SHA 命名");
  assert.ok(pkg.manifest.files.every((file) => file.mode === "0644"));
  assert.ok(!pkg.manifestText.includes(".env"));
  assert.ok(!pkg.manifestText.includes("__pycache__"));
  assert.ok(!pkg.manifestText.includes("notes.txt"));
});

test("跨文件内容变化会改变 manifest SHA 并触发同步，无变化则 SHA 稳定", async (t) => {
  const h = await makeHarness(t);
  assert.equal(typeof sync.buildPackageManifest, "function");
  const before = await sync.buildPackageManifest(h.backend);
  const again = await sync.buildPackageManifest(h.backend);
  assert.equal(again.manifestSha, before.manifestSha);
  await writeFile(join(h.backend, "chat/service.py"), "ANSWER = 'changed-in-secondary-file'\n");
  const after = await sync.buildPackageManifest(h.backend);
  assert.notEqual(after.manifestSha, before.manifestSha, "入口不变时，chat 文件变化仍必须改变整包 SHA");
  assert.equal(decide({ localSha: after.manifestSha, remoteSha: before.manifestSha }).action, "sync");
});

test("单文件包仍可使用现有 deepseek_chat_app.py 与 systemd 入口", async (t) => {
  const h = await makeHarness(t, { withChat: false });
  assert.equal(typeof sync.buildPackageManifest, "function");
  const pkg = await sync.buildPackageManifest(h.backend);
  assert.deepEqual(pkg.manifest.files.map((file) => file.path), ["deepseek_chat_app.py"]);
  assert.match(source, /deepseek_chat_app\.py/);
  assert.match(source, /ai-agent/);
});

test("manifest 一致时真实入口跳过备份、上传、重启和探针", async (t) => {
  const first = await makeHarness(t);
  assert.equal(typeof sync.buildPackageManifest, "function");
  const pkg = await sync.buildPackageManifest(first.backend);
  const entryText = await readFile(join(first.backend, "deepseek_chat_app.py"), "utf8");
  const h = await makeHarness(t, {
    withChat: true,
    remoteManifestSha: pkg.manifestSha,
    remoteEntrySha: sha256(entryText),
  });
  // 第二个夹具的源码与第一个相同，manifest 必须字节稳定。
  assert.equal((await sync.buildPackageManifest(h.backend)).manifestSha, pkg.manifestSha);
  const result = h.run();
  assertSuccess(result);
  const state = await h.readState();
  assert.deepEqual(actions(state), ["remote-state"]);
  assert.match(result.stdout, /无需同步|内容一致/);
});

for (const kind of ["modified", "deleted"]) {
  test(`manifest 不变但远端模块被${kind === "modified" ? "修改" : "删除"}时，--check 与普通同步都必须修复`, async (t) => {
    const h = await makeHarness(t);
    const pkg = await sync.buildPackageManifest(h.backend);
    await h.updateState({ remoteManifestSha: pkg.manifestSha, remoteActualDrift: [`chat/service.py:${kind}`] });
    const check = h.run(["--check"]);
    assert.equal(check.status, 1, "manifest SHA 相同不能掩盖实际文件漂移");
    assert.deepEqual(actions(await h.readState()), ["remote-state"]);

    await h.updateState({ operations: [] });
    const result = h.run();
    assertSuccess(result);
    const state = await h.readState();
    assert.ok(actions(state).includes("backup"), "实际漂移必须进入备份和同步，不能直接跳过");
    assert.ok(actions(state).includes("activate"));
  });
}

test("--check 区分一致、旧单文件漂移与 SSH 不可用，且不触发任何写操作", async (t) => {
  const matching = await makeHarness(t);
  assert.equal(typeof sync.buildPackageManifest, "function");
  const pkg = await sync.buildPackageManifest(matching.backend);
  const same = await makeHarness(t, { remoteManifestSha: pkg.manifestSha, remoteEntrySha: "entry-present" });
  const sameResult = same.run(["--check"]);
  assertSuccess(sameResult);
  assert.deepEqual(actions(await same.readState()), ["remote-state"]);

  const legacy = await makeHarness(t, { remoteManifestSha: "", remoteEntrySha: "legacy-entry" });
  const legacyResult = legacy.run(["--check"]);
  assert.equal(legacyResult.status, 1, "旧服务器尚无 manifest，应报告需要迁移的漂移");
  assert.deepEqual(actions(await legacy.readState()), ["remote-state"]);

  const unavailable = await makeHarness(t, { remoteAvailable: false });
  const unavailableResult = unavailable.run(["--check"]);
  assert.equal(unavailableResult.status, 2, "SSH 不可用不能与真实漂移混为一谈");
  assert.deepEqual(actions(await unavailable.readState()), ["remote-state"]);
  assert.match(unavailableResult.stdout, /无法判断是否漂移/);
});

test("fake SSH/SCP 验证整包备份、临时上传、版本化解包、原子激活、健康与接口探针顺序", async (t) => {
  const h = await makeHarness(t);
  const result = h.run();
  assertSuccess(result);
  const state = await h.readState();
  assert.deepEqual(actions(state), [
    "remote-state",
    "backup",
    "upload",
    "prepare",
    "compile",
    "import-probe",
    "chat-probe",
    "publish",
    "activate",
    "restart",
    "health",
    "probe",
  ]);
  assert.equal(state.activePackage, "new");
  const upload = state.operations.find((operation) => operation.action === "upload");
  assert.match(upload.args.at(-1), /\.tmp$/, "SCP 只能上传到远端临时文件");
  assert.ok(upload.args.slice(0, -2).includes("StrictHostKeyChecking=yes"));
  assert.ok(upload.args.slice(0, -2).includes("UserKnownHostsFile=fake-known-hosts") || upload.args.includes("UserKnownHostsFile=" + join(h.root, "fake known hosts")));
  assert.ok(!upload.args.some((arg) => arg.includes("accept-new")));
  const pkg = await sync.buildPackageManifest(h.backend);
  const prepare = state.operations.find((operation) => operation.action === "prepare");
  assert.ok(prepare.command.includes(pkg.manifestSha), "版本化 release 路径必须包含 manifest SHA");
  for (const action of ["import-probe", "chat-probe"]) {
    const operation = state.operations.find((item) => item.action === action);
    assert.ok(operation.command.includes("/opt/ai-agent/venv/bin/python"), `${action} 必须使用 venv Python`);
    assert.ok(operation.command.includes(".sync/incoming/"), `${action} 必须在 incoming 目录执行`);
  }
  assert.match(result.stdout, /同步完成/);
});

for (const failedAction of ["import-probe", "chat-probe"]) {
  test(`${failedAction} 失败时不得激活新包，必须回滚并复检旧包`, async (t) => {
    const h = await makeHarness(t, { failActions: [failedAction] });
    const result = h.run();
    assert.equal(result.status, 1, `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
    const state = await h.readState();
    const sequence = actions(state);
    const expected = ["remote-state", "backup", "upload", "prepare", "compile", "import-probe"];
    if (failedAction === "chat-probe") expected.push("chat-probe");
    expected.push("rollback", "restart", "health", "probe");
    assert.deepEqual(sequence, expected);
    assert.ok(!sequence.includes("publish"));
    assert.ok(!sequence.includes("activate"));
    assert.equal(state.activePackage, "old");
  });
}

test("接口探针失败后恢复旧整包，并重新跑 restart、健康检查和接口探针", async (t) => {
  const h = await makeHarness(t, { failProbeCalls: [1] });
  const result = h.run();
  assert.equal(result.status, 1, `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
  const state = await h.readState();
  assert.deepEqual(actions(state), [
    "remote-state",
    "backup",
    "upload",
    "prepare",
    "compile",
    "import-probe",
    "chat-probe",
    "publish",
    "activate",
    "restart",
    "health",
    "probe",
    "rollback",
    "restart",
    "health",
    "probe",
  ]);
  assert.equal(state.activePackage, "old", "失败必须恢复备份旧包");
  assert.equal(state.rollbacks, 1);
  assert.equal(state.calls.probe, 2, "回滚后必须重新跑接口面探针");
  assert.equal(state.calls.health, 2, "回滚后必须重新跑本机健康检查");
  assert.match(result.stderr, /回滚/);
});

test("--remote=/tmp/x.py 时 backup/activate/rollback 都使用 x.py 而不是固定入口名", async (t) => {
  const h = await makeHarness(t, { remoteName: "x.py", failProbeCalls: [1] });
  const result = h.run();
  assert.equal(result.status, 1);
  const state = await h.readState();
  for (const action of ["backup", "activate", "rollback"]) {
    const operation = state.operations.find((item) => item.action === action);
    assert.ok(operation, `缺少 ${action}`);
    assert.ok(operation.command.includes("'x.py'"), `${action} 未使用自定义 basename：${operation.command.slice(-180)}`);
    assert.ok(!operation.command.includes("'deepseek_chat_app.py'"), `${action} 不应固定 deepseek_chat_app.py`);
  }
});

test("上传失败不激活新包，仍恢复旧包并验证健康与接口面", async (t) => {
  const h = await makeHarness(t, { failUpload: true });
  const result = h.run();
  assert.equal(result.status, 1, `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
  const state = await h.readState();
  assert.deepEqual(actions(state), ["remote-state", "backup", "upload", "rollback", "restart", "health", "probe"]);
  assert.equal(state.activePackage, "old");
  assert.equal(state.calls.health, 1);
  assert.equal(state.calls.probe, 1);
});

test("真实备份 helper 容忍旧 manifest 漂移，并备份当前实际 entry/chat 内容", async (t) => {
  const h = await makeHarness(t);
  const runner = join(h.root, "remote_package_runner.py");
  await writeFile(runner, embeddedPython("REMOTE_PACKAGE_RUNNER"));
  const remote = join(h.root, "drift-remote");
  await mkdir(join(remote, "chat"), { recursive: true });
  await writeFile(join(remote, "deepseek_chat_app.py"), "ACTUAL = 'hotfix'\n");
  await writeFile(join(remote, "chat/service.py"), "ACTUAL = 'module-hotfix'\n");
  await writeFile(join(remote, ".sync-manifest.json"), JSON.stringify({
    schemaVersion: 1,
    entry: "deepseek_chat_app.py",
    files: [{ path: "deepseek_chat_app.py", sha256: "0".repeat(64), size: 1, mode: "0644" }],
  }));
  const backup = join(remote, ".sync/backups/drift");
  runPython(runner, ["backup", remote, backup, "deepseek_chat_app.py"], "旧文件漂移不应阻止修复性备份");
  const manifest = JSON.parse(await readFile(join(backup, ".sync-manifest.json"), "utf8"));
  const entry = manifest.files.find((file) => file.path === "deepseek_chat_app.py");
  const module = manifest.files.find((file) => file.path === "chat/service.py");
  assert.equal(entry.sha256, sha256("ACTUAL = 'hotfix'\n"));
  assert.equal(module.sha256, sha256("ACTUAL = 'module-hotfix'\n"));
  assert.equal(await readFile(join(backup, "deepseek_chat_app.py"), "utf8"), "ACTUAL = 'hotfix'\n");
  assert.equal(await readFile(join(backup, "chat/service.py"), "utf8"), "ACTUAL = 'module-hotfix'\n");
});

test("legacy 目录的 chat 文件与自定义 x.py 在激活失败后完整回滚，.env 不变", async (t) => {
  const h = await makeHarness(t);
  const runner = join(h.root, "remote_package_runner.py");
  await writeFile(runner, embeddedPython("REMOTE_PACKAGE_RUNNER"));
  const remote = join(h.root, "legacy-remote");
  await mkdir(join(remote, "chat"), { recursive: true });
  await writeFile(join(remote, "x.py"), "CUSTOM = 'legacy'\n");
  await writeFile(join(remote, "chat/service.py"), "LEGACY = 'restore-me'\n");
  await writeFile(join(remote, "chat/legacy_only.py"), "KEEP = True\n");
  await writeFile(join(remote, ".env"), "SECRET=keep\n");
  const backup = join(remote, ".sync/backups/legacy");
  const pkg = await sync.buildPackageManifest(h.backend);
  const release = await writePythonPackage(h.root, pkg, join("release-root", pkg.manifestSha));

  runPython(runner, ["backup", remote, backup, "x.py"], "legacy 整包备份");
  runPython(runner, ["activate", remote, release, "x.py"], "自定义 basename 激活");
  assert.equal(await readFile(join(remote, "x.py"), "utf8"), "# single-file FastAPI entry\nAPP = 'old-compatible'\n");
  assert.equal(await readFile(join(remote, "chat/service.py"), "utf8"), "ANSWER = 'first'\n");
  runPython(runner, ["rollback", remote, backup, release, "x.py"], "legacy 整包回滚");
  assert.equal(await readFile(join(remote, "x.py"), "utf8"), "CUSTOM = 'legacy'\n");
  assert.equal(await readFile(join(remote, "chat/service.py"), "utf8"), "LEGACY = 'restore-me'\n");
  assert.equal(await readFile(join(remote, "chat/legacy_only.py"), "utf8"), "KEEP = True\n");
  assert.equal(await readFile(join(remote, ".env"), "utf8"), "SECRET=keep\n");
  await assert.rejects(readFile(join(remote, ".sync-manifest.json"), "utf8"), { code: "ENOENT" });
});

test("部署 SSE 探针执行真实后端 chat 链路，fake provider 不触网且输出 session/content/DONE", async (t) => {
  const h = await makeHarness(t);
  const pkg = await sync.buildPackageManifest(REAL_BACKEND);
  const incoming = await writePythonPackage(h.root, pkg, "incoming");
  const probe = join(h.root, "deploy_probe.py");
  const driver = join(h.root, "deploy_probe_driver.py");
  await writeFile(probe, embeddedPython("REMOTE_DEPLOY_PROBE"));
  await writeFile(driver, [
    "import importlib.util",
    "import runpy",
    "import sys",
    "probe, fakes, backend = sys.argv[1:4]",
    "spec = importlib.util.spec_from_file_location('_framework_fakes', fakes)",
    "module = importlib.util.module_from_spec(spec)",
    "spec.loader.exec_module(module)",
    "sys.modules.update(module.framework_fakes())",
    "sys.argv = [probe, 'chat-probe', backend]",
    "runpy.run_path(probe, run_name='__main__')",
    "",
  ].join("\n"));
  const result = runPython(driver, [probe, FRAMEWORK_FAKES, incoming], "真实 chat SSE 部署探针");
  assert.match(result.stdout, /SYNC_CHAT_SSE_PROBE_OK/);
  assert.match(result.stdout, /deploy-probe-content/);
  assert.doesNotMatch(result.stdout, /provider\.invalid.*(GET|POST)|real model/i);
});

test("SSH/SCP 固定 host key、连接超时与权限；远端激活使用同目录临时文件原子替换", () => {
  for (const required of [
    "BatchMode=yes",
    "ConnectTimeout=10",
    "StrictHostKeyChecking=yes",
    "UserKnownHostsFile=",
    "ServerAliveInterval=5",
    "ServerAliveCountMax=2",
  ]) assert.ok(source.includes(required), `缺少固定 SSH 参数 ${required}`);
  assert.ok(!source.includes("StrictHostKeyChecking=accept-new"));
  assert.ok(!source.includes("StrictHostKeyChecking=no"));
  assert.match(source, /0o644/, "包文件权限必须固定为 0644");
  assert.match(source, /0o755/, "包目录权限必须固定为 0755");
  assert.match(source, /0o600/, "上传临时包权限必须固定为 0600");
  assert.match(source, /NamedTemporaryFile/, "远端临时文件必须与目标同目录");
  assert.match(source, /os\.replace/, "远端临时文件必须用 os.replace 原子替换");
  assert.match(source, /curl -s -m 10/, "本机健康检查必须有固定超时");
});

test("仓库登记同步命令，CI 私钥和漂移检查语义保持兼容", async () => {
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.match(pkg.scripts["sync:server-api"] ?? "", /sync-server-api\.mjs/);
  assert.match(pkg.scripts["check:server-api-drift"] ?? "", /sync-server-api\.mjs --check/);
  assert.equal(parseArgs(["--key=/tmp/deploy_key"]).key, "/tmp/deploy_key");
  assert.equal(parseArgs([]).key, process.env.SSH_KEY ?? "");
  assert.match(source, /无法判断是否漂移/);
  assert.match(source, /--check/);
  assert.match(source, /--dry-run/);
  assert.match(source, /fileURLToPath\(import\.meta\.url\)/);
});

test("部署流程里跑漂移检查，但只发 warning、不阻塞发布", async () => {
  const { parse } = await import("yaml");
  const wf = parse(await readFile(new URL("../.github/workflows/deploy.yml", import.meta.url), "utf8"));
  const steps = wf.jobs["build-and-deploy"].steps as { name?: string; run?: string; "continue-on-error"?: boolean; env?: Record<string, string> }[];
  const step = steps.find((s) => (s.name ?? "").startsWith("Backend code drift"));
  assert.ok(step, "部署流程里要有后端副本漂移检查");
  assert.equal(step["continue-on-error"], true);
  assert.match(step.run ?? "", /sync-server-api\.mjs --check/);
  assert.match(step.run ?? "", /GITHUB_STEP_SUMMARY/);
  assert.match(step.run ?? "", /::warning title=后端副本漂移::/);
  assert.match(step.run ?? "", /exit 0/);
  assert.ok(step.env?.SERVER_HOST);
});
