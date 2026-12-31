#!/usr/bin/env node
/**
 * 后端权威目录包 → 服务器的同步与整包回滚。
 *
 * systemd 仍使用 /opt/ai-agent/deepseek_chat_app.py:app 对应的 deepseek_chat_app:app
 * 入口；chat 目录下的 Python 模块可以渐进拆出，不会改变 unit、venv 或 .env。
 * manifest 只登记单文件入口和 chat Python 源码，版本号就是 manifest 内容的 SHA-256。
 *
 * 顺序固定为：远端 SHA → 整包备份 → 临时上传 → 版本化解包/校验 → py_compile
 * → 同目录临时文件原子替换 → restart → 本机健康 → 接口面探针。备份后的任何
 * 失败都恢复旧整包，并重新执行 restart、健康检查和接口面探针。
 *
 * --check 只读漂移；--dry-run 只打印计划；--force 强制重装同一 manifest。
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const LOCAL_PACKAGE_ROOT = fileURLToPath(new URL("../ops/ai-agent/", import.meta.url));

/** 仓库里的权威单文件入口（相对仓库根）。 */
export const LOCAL_FILE = "ops/ai-agent/deepseek_chat_app.py";
export const DEFAULT_REMOTE = "/opt/ai-agent/deepseek_chat_app.py";
export const DEFAULT_HOST = process.env.SERVER_HOST ?? "110.40.142.199";
export const DEFAULT_USER = process.env.SERVER_USER ?? "root";
export const DEFAULT_KNOWN_HOSTS = process.env.SSH_KNOWN_HOSTS ?? "~/.ssh/known_hosts";
export const PACKAGE_MANIFEST = ".sync-manifest.json";
export const SERVICE = "ai-agent";
export const LOCAL_HEALTH_URL = "http://127.0.0.1:8800/api/market/indices";
export const VERIFY_BASE = process.env.VERIFY_BASE ?? "https://www.zorotreeking.online";
const ENTRY_NAME = basename(LOCAL_FILE);
const REMOTE_PYTHON = "/opt/ai-agent/venv/bin/python";
const SSH_TIMEOUT_MS = 60_000;
const PROBE_TIMEOUT_MS = 120_000;

export function parseArgs(argv = []) {
  const valueOf = (name) => argv.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");
  return {
    check: argv.includes("--check"),
    dryRun: argv.includes("--dry-run"),
    force: argv.includes("--force"),
    help: argv.includes("--help") || argv.includes("-h"),
    host: valueOf("host") ?? DEFAULT_HOST,
    user: valueOf("user") ?? DEFAULT_USER,
    remote: valueOf("remote") ?? DEFAULT_REMOTE,
    key: valueOf("key") ?? process.env.SSH_KEY ?? "",
    // accept-new/no 都会悄悄接受新 host key；只信任预先固定的 known_hosts。
    knownHosts: valueOf("known-hosts") ?? DEFAULT_KNOWN_HOSTS,
  };
}

export function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

export function decide({ localSha, remoteSha, force = false }) {
  if (!remoteSha) return { action: "sync", reason: "读不到服务器 manifest（旧单文件尚未迁移或首次部署）" };
  if (localSha === remoteSha) {
    return force
      ? { action: "sync", reason: "内容一致，但 --force 要求强制重推" }
      : { action: "skip", reason: "仓库与服务器目录包内容一致，无需同步" };
  }
  return { action: "sync", reason: `内容不一致（本地 ${localSha.slice(0, 12)} / 线上 ${remoteSha.slice(0, 12)}）` };
}

export function backupStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function isAuthorizedPackagePath(path) {
  if (path === ENTRY_NAME) return true;
  if (!path.startsWith("chat/") || !path.endsWith(".py")) return false;
  const parts = path.split("/");
  return parts.every((part) => part && part !== "." && part !== ".." && part !== "__pycache__") && !path.includes("\\");
}

/**
 * 构建字节稳定的目录包 manifest。返回的 sources 用于从同一批字节生成归档，
 * 避免“算完 SHA 后文件又变了”导致上传包与版本号不一致。
 */
export async function buildPackageManifest(packageRoot = LOCAL_PACKAGE_ROOT) {
  const relativePaths = [ENTRY_NAME];
  const chatRoot = join(packageRoot, "chat");
  const walk = async (directory, relativeDirectory) => {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (error.code === "ENOENT") return;
      throw error;
    }
    entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    for (const entry of entries) {
      const relative = `${relativeDirectory}/${entry.name}`;
      if (entry.isSymbolicLink()) throw new Error(`目录包禁止符号链接：${relative}`);
      if (entry.isDirectory()) {
        if (entry.name !== "__pycache__") await walk(join(directory, entry.name), relative);
      } else if (entry.isFile() && isAuthorizedPackagePath(relative)) {
        relativePaths.push(relative);
      }
    }
  };
  await walk(chatRoot, "chat");
  relativePaths.sort();

  const sources = [];
  const files = [];
  for (const path of relativePaths) {
    const data = await readFile(join(packageRoot, ...path.split("/")));
    sources.push({ path, data });
    files.push({ path, sha256: createHash("sha256").update(data).digest("hex"), size: data.length, mode: "0644" });
  }
  const manifest = { schemaVersion: 1, entry: ENTRY_NAME, files };
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  return { manifest, manifestText, manifestSha: sha256(manifestText), sources };
}

/** 远端仅执行固定动作；包内每个文件都以同目录临时文件 + os.replace 原子替换。 */
const REMOTE_PACKAGE_RUNNER = String.raw`
import hashlib
import json
import os
import re
import shutil
import sys
import tarfile
import tempfile

ENTRY = "deepseek_chat_app.py"
MANIFEST = ".sync-manifest.json"
os.umask(0o022)

def fail(message):
    raise RuntimeError(message)

def authorized(path):
    if not path or path.startswith("/") or "\\" in path:
        return False
    parts = path.split("/")
    if any(part in ("", ".", "..", "__pycache__") for part in parts):
        return False
    return path == ENTRY or (path.startswith("chat/") and path.endswith(".py"))

def canonical(doc):
    return (json.dumps(doc, ensure_ascii=False, indent=2) + "\n").encode("utf-8")

def decode_manifest(raw):
    doc = json.loads(raw.decode("utf-8"))
    if not isinstance(doc, dict) or doc.get("schemaVersion") != 1 or doc.get("entry") != ENTRY:
        fail("unsupported package manifest")
    files = doc.get("files")
    if not isinstance(files, list):
        fail("manifest files must be a list")
    paths = []
    for item in files:
        if not isinstance(item, dict):
            fail("invalid manifest file entry")
        path = item.get("path")
        digest = item.get("sha256")
        size = item.get("size")
        if not authorized(path) or not isinstance(digest, str) or not re.fullmatch(r"[0-9a-f]{64}", digest):
            fail("unauthorized path or invalid SHA in manifest")
        if not isinstance(size, int) or size < 0 or item.get("mode") != "0644":
            fail("invalid size or mode in manifest")
        paths.append(path)
    if paths != sorted(paths) or len(paths) != len(set(paths)):
        fail("manifest paths must be sorted and unique")
    return doc

def load_manifest(root):
    manifest_path = os.path.join(root, MANIFEST)
    with open(manifest_path, "rb") as handle:
        raw = handle.read()
    return decode_manifest(raw), raw

def live_path(root, relative, entry_name):
    target = entry_name if relative == ENTRY else relative
    base = os.path.abspath(root)
    path = os.path.abspath(os.path.join(base, target))
    if os.path.commonpath([base, path]) != base:
        fail("package path escapes live root")
    return path

def verify_files(root, doc, entry_name=ENTRY):
    for item in doc["files"]:
        path = live_path(root, item["path"], entry_name)
        if os.path.islink(path) or not os.path.isfile(path):
            fail("missing or non-regular package file: " + item["path"])
        with open(path, "rb") as handle:
            data = handle.read()
        if len(data) != item["size"] or hashlib.sha256(data).hexdigest() != item["sha256"]:
            fail("package content does not match manifest: " + item["path"])

def verify_release(root):
    doc, raw = load_manifest(root)
    verify_files(root, doc)
    digest = hashlib.sha256(raw).hexdigest()
    if os.path.basename(root) != digest:
        fail("release directory is not its manifest SHA")
    return doc, raw

def load_current(root, entry_name):
    manifest_path = os.path.join(root, MANIFEST)
    if os.path.exists(manifest_path):
        doc, raw = load_manifest(root)
        verify_files(root, doc, entry_name)
        return doc, raw, True
    files = []
    entry_path = live_path(root, ENTRY, entry_name)
    if os.path.lexists(entry_path):
        if os.path.islink(entry_path) or not os.path.isfile(entry_path):
            fail("legacy entry is not a regular file")
        with open(entry_path, "rb") as handle:
            data = handle.read()
        files.append({
            "path": ENTRY,
            "sha256": hashlib.sha256(data).hexdigest(),
            "size": len(data),
            "mode": "0644",
        })
    doc = {"schemaVersion": 1, "entry": ENTRY, "files": files}
    return doc, canonical(doc), False

def write_atomic(root, target, data):
    parent = os.path.dirname(target)
    os.makedirs(parent, mode=0o755, exist_ok=True)
    if os.path.abspath(parent) != os.path.abspath(root):
        os.chmod(parent, 0o755)
    handle = tempfile.NamedTemporaryFile(prefix=".sync-", dir=parent, delete=False)
    temporary = handle.name
    try:
        with handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.chmod(temporary, 0o644)
        os.replace(temporary, target)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)

def copy_atomic(root, source, target):
    with open(source, "rb") as handle:
        data = handle.read()
    write_atomic(root, target, data)

def remove_file(root, path):
    if os.path.lexists(path):
        if os.path.isdir(path) and not os.path.islink(path):
            fail("refusing to remove a directory as a package file")
        os.unlink(path)
    parent = os.path.dirname(path)
    root = os.path.abspath(root)
    while os.path.abspath(parent) != root and os.path.commonpath([root, os.path.abspath(parent)]) == root:
        try:
            os.rmdir(parent)
        except OSError:
            break
        parent = os.path.dirname(parent)

def backup(root, backup_root, entry_name):
    doc, raw, had_manifest = load_current(root, entry_name)
    sync_root = os.path.dirname(os.path.dirname(backup_root))
    for name in ("incoming", "releases"):
        directory = os.path.join(sync_root, name)
        os.makedirs(directory, mode=0o755, exist_ok=True)
        os.chmod(directory, 0o755)
    if os.path.exists(backup_root):
        fail("backup already exists")
    os.makedirs(backup_root, mode=0o755)
    for item in doc["files"]:
        source = live_path(root, item["path"], entry_name)
        target = live_path(backup_root, item["path"], ENTRY)
        copy_atomic(backup_root, source, target)
    write_atomic(backup_root, os.path.join(backup_root, MANIFEST), raw)
    write_atomic(backup_root, os.path.join(backup_root, ".sync-backup-meta.json"), canonical({"hadManifest": had_manifest}))
    verify_files(backup_root, doc)

def prepare(archive, release):
    os.chmod(archive, 0o600)
    stage = release + ".tmp-" + str(os.getpid())
    if os.path.exists(stage):
        shutil.rmtree(stage)
    os.makedirs(stage, mode=0o755)
    seen = set()
    try:
        with tarfile.open(archive, "r:gz") as bundle:
            for member in bundle:
                name = member.name
                while name.startswith("./"):
                    name = name[2:]
                if not name:
                    continue
                if name.startswith("/") or "\\" in name or ".." in name.split("/"):
                    fail("unsafe archive path")
                if member.isdir():
                    continue
                if not member.isfile() or (name != MANIFEST and not authorized(name)) or name in seen:
                    fail("unauthorized, duplicate, or non-regular archive member: " + name)
                seen.add(name)
                extracted = bundle.extractfile(member)
                if extracted is None:
                    fail("cannot read archive member")
                target = os.path.join(stage, *name.split("/"))
                write_atomic(stage, target, extracted.read())
        doc, raw = load_manifest(stage)
        verify_files(stage, doc)
        digest = hashlib.sha256(raw).hexdigest()
        if os.path.basename(release) != digest:
            fail("uploaded manifest SHA does not match release path")
        if os.path.exists(release):
            verify_release(release)
            shutil.rmtree(stage)
        else:
            os.replace(stage, release)
    except Exception:
        shutil.rmtree(stage, ignore_errors=True)
        raise
    finally:
        if os.path.exists(archive):
            os.unlink(archive)

def activate(root, release, entry_name):
    doc, raw = verify_release(release)
    old_doc, _, _ = load_current(root, entry_name)
    os.makedirs(root, mode=0o755, exist_ok=True)
    new_paths = {item["path"] for item in doc["files"]}
    for item in doc["files"]:
        source = live_path(release, item["path"], ENTRY)
        target = live_path(root, item["path"], entry_name)
        copy_atomic(root, source, target)
    for item in old_doc["files"]:
        if item["path"] not in new_paths:
            remove_file(root, live_path(root, item["path"], entry_name))
    write_atomic(root, os.path.join(root, MANIFEST), raw)

def rollback(root, backup_root, release, entry_name):
    backup_doc, backup_raw = load_manifest(backup_root)
    verify_files(backup_root, backup_doc)
    with open(os.path.join(backup_root, ".sync-backup-meta.json"), "rb") as handle:
        had_manifest = bool(json.loads(handle.read().decode("utf-8"))["hadManifest"])
    if os.path.exists(release):
        attempted_doc, _ = verify_release(release)
    else:
        attempted_doc = {"files": []}
    old_paths = {item["path"] for item in backup_doc["files"]}
    for item in backup_doc["files"]:
        source = live_path(backup_root, item["path"], ENTRY)
        target = live_path(root, item["path"], entry_name)
        copy_atomic(root, source, target)
    for item in attempted_doc["files"]:
        if item["path"] not in old_paths:
            remove_file(root, live_path(root, item["path"], entry_name))
    manifest_path = os.path.join(root, MANIFEST)
    if had_manifest:
        write_atomic(root, manifest_path, backup_raw)
    elif os.path.exists(manifest_path):
        os.unlink(manifest_path)

action = sys.argv[1]
if action == "backup":
    backup(sys.argv[2], sys.argv[3], sys.argv[4])
elif action == "prepare":
    prepare(sys.argv[2], sys.argv[3])
elif action == "activate":
    activate(sys.argv[2], sys.argv[3], sys.argv[4])
elif action == "rollback":
    rollback(sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5])
else:
    fail("unknown package action")
print("SYNC_" + action.upper() + "_OK")
`;
const REMOTE_RUNNER_BASE64 = Buffer.from(REMOTE_PACKAGE_RUNNER).toString("base64");

function shellQuote(value) {
  return `'${String(value).replaceAll("'", `'"'"'`)}'`;
}

function remoteManifestPath(remote) {
  return posix.join(posix.dirname(remote), PACKAGE_MANIFEST);
}

function remoteLayout(args, pkg) {
  const root = posix.dirname(args.remote);
  const syncRoot = posix.join(root, ".sync");
  return {
    root,
    release: posix.join(syncRoot, "releases", pkg.manifestSha),
    backup: posix.join(syncRoot, "backups", `${backupStamp()}-${process.pid}`),
    archive: posix.join(syncRoot, "incoming", `${pkg.manifestSha}-${process.pid}.tar.gz.tmp`),
  };
}

function run(command, args, { capture = false, cwd = ROOT, timeoutMs = SSH_TIMEOUT_MS, env = process.env } = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, env, stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit" });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, timeoutMs);
    timer.unref();
    const done = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    if (capture) {
      child.stdout.on("data", (data) => (stdout += data));
      child.stderr.on("data", (data) => (stderr += data));
    }
    child.on("error", (error) => done({ code: 127, stdout: stdout.trim(), stderr: error.message }));
    child.on("close", (code) => done({
      code: code ?? 1,
      stdout: stdout.trim(),
      stderr: timedOut ? `命令超过 ${timeoutMs}ms，已终止` : stderr.trim(),
    }));
  });
}

function commonOptions(args) {
  const options = [
    "-o", "BatchMode=yes",
    "-o", "ConnectTimeout=10",
    "-o", "StrictHostKeyChecking=yes",
    "-o", `UserKnownHostsFile=${args.knownHosts}`,
    "-o", "ServerAliveInterval=5",
    "-o", "ServerAliveCountMax=2",
    "-o", "ConnectionAttempts=1",
  ];
  if (args.key) options.push("-i", args.key, "-o", "IdentitiesOnly=yes");
  return options;
}

function sshTarget(args, extra = []) {
  return [...commonOptions(args), `${args.user}@${args.host}`, ...extra];
}

function runRemote(args, command) {
  return run("ssh", sshTarget(args, [command]), { capture: true, timeoutMs: SSH_TIMEOUT_MS });
}

function remoteAction(args, action, actionArgs) {
  const bootstrap = `import base64;exec(base64.b64decode('${REMOTE_RUNNER_BASE64}'))`;
  const command = [REMOTE_PYTHON, "-c", shellQuote(bootstrap), ...[action, ...actionArgs].map(shellQuote)].join(" ");
  return runRemote(args, command);
}

async function remoteState(args) {
  const result = await runRemote(args, `sha256sum -- ${shellQuote(args.remote)} ${shellQuote(remoteManifestPath(args.remote))} 2>/dev/null || true`);
  if (result.code !== 0) return { available: false, entrySha: "", manifestSha: "" };
  let entrySha = "";
  let manifestSha = "";
  for (const line of result.stdout.split("\n")) {
    const match = line.match(/^(\S+)\s+(.+)$/);
    if (!match) continue;
    if (match[2].trim().endsWith(PACKAGE_MANIFEST)) manifestSha = match[1];
    else entrySha = match[1];
  }
  return { available: true, entrySha, manifestSha };
}

async function stagePackageArchive(pkg, workDirectory) {
  const stage = join(workDirectory, "package");
  await mkdir(stage, { recursive: true, mode: 0o755 });
  for (const source of pkg.sources) {
    const target = join(stage, ...source.path.split("/"));
    await mkdir(dirname(target), { recursive: true, mode: 0o755 });
    await writeFile(target, source.data, { mode: 0o644 });
    await chmod(target, 0o644);
  }
  await writeFile(join(stage, PACKAGE_MANIFEST), pkg.manifestText, { mode: 0o644 });
  const archive = join(workDirectory, "package.tar.gz");
  // macOS bsdtar 默认把扩展属性写成 ._._ / ._<file> AppleDouble 成员；
  // 这些不是后端源码，必须禁止进入授权目录包（GNU tar 会忽略此环境变量）。
  const packed = await run("tar", ["-czf", archive, "-C", stage, "."], {
    capture: true,
    cwd: workDirectory,
    env: { ...process.env, COPYFILE_DISABLE: "1" },
  });
  if (packed.code !== 0) throw new Error(`本地打包失败：${packed.stderr || packed.stdout}`);
  return archive;
}

async function restartService(args) {
  return runRemote(args, `systemctl restart ${SERVICE} && sleep 5 && systemctl is-active ${SERVICE}`);
}

async function healthCheck(args) {
  return runRemote(args, `curl -s -m 10 ${shellQuote(LOCAL_HEALTH_URL)}`);
}

async function surfaceProbe() {
  return run(process.execPath, ["scripts/verify-api-surface.mjs", `--base=${VERIFY_BASE}`], {
    cwd: ROOT,
    timeoutMs: PROBE_TIMEOUT_MS,
  });
}

function serviceActive(result) {
  return result.code === 0 && result.stdout.split("\n").pop() === "active";
}

function healthy(result) {
  return result.code === 0 && /"ok":\s*true/.test(result.stdout);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log([
      "用法：node scripts/sync-server-api.mjs [--check|--dry-run|--force] [--host=…] [--user=…] [--remote=…]",
      "      [--key=…] [--known-hosts=…]",
      "目录包仅含 deepseek_chat_app.py 与 chat/**/*.py；不会同步 .env、venv 或 systemd 文件。",
    ].join("\n"));
    return 0;
  }
  if (!posix.isAbsolute(args.remote) || !basename(args.remote)) {
    throw new Error("远端目标必须是带文件名的绝对路径");
  }

  const pkg = await buildPackageManifest();
  const remote = await remoteState(args);
  const plan = decide({ localSha: pkg.manifestSha, remoteSha: remote.manifestSha, force: args.force });
  console.log(`目录包：${LOCAL_FILE} + chat/**/*.py  manifest=${pkg.manifestSha.slice(0, 12)}  files=${pkg.manifest.files.length}`);
  console.log(`服务器：${args.user}@${args.host}:${args.remote}  manifest=${remote.manifestSha ? remote.manifestSha.slice(0, 12) : "(旧单文件/读不到)"}`);
  console.log(`判定：${plan.reason}`);

  if (args.check) {
    if (!remote.available) {
      console.log("⚠ 读不到服务器状态（ssh 不可用 / host key 未固定 / 没权限），无法判断是否漂移");
      return 2;
    }
    console.log(plan.action === "skip" ? "✓ 没有漂移" : "✗ 有漂移或旧单文件尚未迁移：跑 npm run sync:server-api 同步");
    return plan.action === "skip" ? 0 : 1;
  }
  if (plan.action === "skip") return 0;
  if (args.dryRun) {
    console.log("--dry-run：整包备份 → 临时上传 → manifest 校验/版本化解包 → py_compile → 原子激活 → restart → 健康/接口探针（失败整包回滚并复检）");
    return 0;
  }

  const layout = remoteLayout(args, pkg);
  const workDirectory = await mkdtemp(join(tmpdir(), "sync-server-api-"));
  try {
    const archive = await stagePackageArchive(pkg, workDirectory);

    console.log(`\n[1/7] 备份远端旧整包 → ${layout.backup}`);
    const backup = await remoteAction(args, "backup", [layout.root, layout.backup, ENTRY_NAME]);
    if (backup.code !== 0) {
      console.error(`✗ 整包备份失败，未上传新包：${backup.stderr || backup.stdout}`);
      return 1;
    }

    const rollback = async (why) => {
      console.error(`\n✗ ${why} —— 开始整包回滚`);
      const restored = await remoteAction(args, "rollback", [layout.root, layout.backup, layout.release, ENTRY_NAME]);
      if (restored.code !== 0) {
        console.error(`✗ 旧包恢复失败：${restored.stderr || restored.stdout}`);
        return 3;
      }
      const restarted = await restartService(args);
      if (!serviceActive(restarted)) {
        console.error(`✗ 回滚后服务未恢复：${restarted.stdout || restarted.stderr}`);
        return 3;
      }
      const health = await healthCheck(args);
      if (!healthy(health)) {
        console.error(`✗ 回滚后本机健康检查失败：${health.stdout || health.stderr}`);
        return 3;
      }
      const probe = await surfaceProbe();
      if (probe.code !== 0) {
        console.error("✗ 回滚后接口面探针仍失败");
        return 3;
      }
      console.error("  旧整包已恢复，restart、健康检查与接口面探针均通过");
      return 1;
    };

    console.log("[2/7] 整包上传至远端临时文件");
    const uploaded = await run("scp", [...commonOptions(args), archive, `${args.user}@${args.host}:${layout.archive}`], {
      capture: true,
      timeoutMs: SSH_TIMEOUT_MS,
    });
    if (uploaded.code !== 0) return rollback(`上传失败：${uploaded.stderr || uploaded.stdout}`);

    console.log("[3/7] 校验并原子生成版本化 release");
    const prepared = await remoteAction(args, "prepare", [layout.archive, layout.release]);
    if (prepared.code !== 0) return rollback(`版本化解包/校验失败：${prepared.stderr || prepared.stdout}`);

    console.log("[4/7] 对 release 内所有 Python 文件执行 py_compile");
    const compilePaths = pkg.manifest.files.map((file) => shellQuote(posix.join(layout.release, ...file.path.split("/"))));
    const compiled = await runRemote(args, `set -eu; ${REMOTE_PYTHON} -m py_compile ${compilePaths.join(" ")}`);
    if (compiled.code !== 0) return rollback(`语法检查失败：${compiled.stderr || compiled.stdout}`);

    console.log("[5/7] 同目录临时文件原子替换并更新 manifest");
    const activated = await remoteAction(args, "activate", [layout.root, layout.release, ENTRY_NAME]);
    if (activated.code !== 0) return rollback(`目录包激活失败：${activated.stderr || activated.stdout}`);

    console.log("[6/7] restart 与本机健康检查");
    const restarted = await restartService(args);
    if (!serviceActive(restarted)) return rollback(`服务没起来（${restarted.stdout || restarted.stderr}）`);
    const health = await healthCheck(args);
    if (!healthy(health)) return rollback(`本机接口自检没过：${health.stdout.slice(0, 200) || health.stderr}`);
    console.log("  /api/market/indices → ok:true");

    console.log("[7/7] 接口面探针（12 条）");
    const probe = await surfaceProbe();
    if (probe.code !== 0) return rollback("接口面探针没过");

    console.log(`\n✓ 同步完成：${pkg.manifestSha.slice(0, 12)} 已上线，接口面自检通过`);
    console.log(`  整包回滚备份：${layout.backup}`);
    return 0;
  } finally {
    await rm(workDirectory, { recursive: true, force: true });
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const code = await main();
  process.exit(code);
}
