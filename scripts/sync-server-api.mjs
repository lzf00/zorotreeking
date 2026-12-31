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

export function decide({ localSha, remoteSha, force = false, actualDrift = [] }) {
  if (actualDrift.length) {
    return { action: "sync", reason: `远端实际文件漂移（${actualDrift.join("、")}），manifest SHA 不能代替逐文件校验` };
  }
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
import base64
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

def verify_package(root):
    doc, raw = load_manifest(root)
    verify_files(root, doc)
    return doc, raw, hashlib.sha256(raw).hexdigest()

def verify_release(root):
    doc, raw, digest = verify_package(root)
    if os.path.basename(root) != digest:
        fail("release directory is not its manifest SHA")
    return doc, raw

def read_regular(path):
    if os.path.islink(path) or not os.path.isfile(path):
        return None
    with open(path, "rb") as handle:
        return handle.read()

def file_entry(root, relative, entry_name):
    data = read_regular(live_path(root, relative, entry_name))
    if data is None:
        return None
    return {
        "path": relative,
        "sha256": hashlib.sha256(data).hexdigest(),
        "size": len(data),
        "mode": "0644",
    }

def scan_current_files(root, entry_name):
    paths = {ENTRY}
    chat_root = os.path.join(root, "chat")
    for parent, directories, files in os.walk(chat_root, followlinks=False):
        directories[:] = [name for name in directories if name != "__pycache__" and not os.path.islink(os.path.join(parent, name))]
        for name in files:
            relative = os.path.relpath(os.path.join(parent, name), root).replace(os.sep, "/")
            if authorized(relative) and relative != ENTRY:
                paths.add(relative)
    entries = [file_entry(root, relative, entry_name) for relative in sorted(paths)]
    return [item for item in entries if item is not None]

def state(root, entry_name, expected_base64):
    expected = decode_manifest(base64.b64decode(expected_base64))
    actual_entries = scan_current_files(root, entry_name)
    actual_by_path = {item["path"]: item for item in actual_entries}
    expected_paths = {item["path"] for item in expected["files"]}
    actual_drift = []
    for item in expected["files"]:
        actual = actual_by_path.get(item["path"])
        if actual is None:
            actual_drift.append(item["path"] + ":deleted")
        elif actual["sha256"] != item["sha256"]:
            actual_drift.append(item["path"] + ":modified")
    extra_paths = sorted(set(actual_by_path) - expected_paths)
    manifest_data = read_regular(os.path.join(root, MANIFEST))
    entry_data = read_regular(live_path(root, ENTRY, entry_name))
    print(json.dumps({
        "entrySha": hashlib.sha256(entry_data).hexdigest() if entry_data is not None else "",
        "manifestSha": hashlib.sha256(manifest_data).hexdigest() if manifest_data is not None else "",
        "actualDrift": actual_drift,
        "extraPaths": extra_paths,
    }, sort_keys=True))

def load_current(root, entry_name):
    # 备份必须记录磁盘上的实际旧状态，而不是信任可能已漂移的 manifest。
    # 无 manifest 的 legacy chat 目录也由同一个扫描器完整纳入。
    manifest_path = os.path.join(root, MANIFEST)
    had_manifest = os.path.isfile(manifest_path) and not os.path.islink(manifest_path)
    original_raw = None
    if had_manifest:
        with open(manifest_path, "rb") as handle:
            original_raw = handle.read()
    doc = {"schemaVersion": 1, "entry": ENTRY, "files": scan_current_files(root, entry_name)}
    return doc, canonical(doc), had_manifest, original_raw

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
    doc, raw, had_manifest, original_manifest_raw = load_current(root, entry_name)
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
    metadata = {
        "hadManifest": had_manifest,
        "liveManifestBase64": base64.b64encode(original_manifest_raw).decode("ascii") if original_manifest_raw is not None else "",
    }
    write_atomic(backup_root, os.path.join(backup_root, ".sync-backup-meta.json"), canonical(metadata))
    verify_files(backup_root, doc)

def prepare(archive, incoming, expected_sha):
    os.chmod(archive, 0o600)
    stage = incoming + ".tmp-" + str(os.getpid())
    if os.path.exists(stage):
        shutil.rmtree(stage)
    if os.path.exists(incoming):
        fail("incoming package already exists")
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
        _, _, digest = verify_package(stage)
        if digest != expected_sha:
            fail("uploaded manifest SHA does not match release path")
        os.replace(stage, incoming)
    except Exception:
        shutil.rmtree(stage, ignore_errors=True)
        raise
    finally:
        if os.path.exists(archive):
            os.unlink(archive)

def publish(incoming, release):
    _, _, digest = verify_package(incoming)
    if os.path.basename(release) != digest:
        fail("incoming manifest SHA does not match release path")
    if os.path.exists(release):
        verify_release(release)
        shutil.rmtree(incoming)
    else:
        os.replace(incoming, release)

def activate(root, release, entry_name):
    doc, raw = verify_release(release)
    old_doc, _, _, _ = load_current(root, entry_name)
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

def rollback(root, backup_root, release, entry_name, incoming=""):
    backup_doc, _ = load_manifest(backup_root)
    verify_files(backup_root, backup_doc)
    with open(os.path.join(backup_root, ".sync-backup-meta.json"), "rb") as handle:
        metadata = json.loads(handle.read().decode("utf-8"))
    had_manifest = bool(metadata["hadManifest"])
    original_manifest_raw = base64.b64decode(metadata.get("liveManifestBase64", ""))
    if os.path.exists(release):
        attempted_doc, _ = verify_release(release)
    elif incoming and os.path.exists(incoming):
        attempted_doc, _, _ = verify_package(incoming)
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
        write_atomic(root, manifest_path, original_manifest_raw)
    elif os.path.exists(manifest_path):
        os.unlink(manifest_path)
    if incoming and os.path.exists(incoming):
        shutil.rmtree(incoming)

action = sys.argv[1]
if action == "state":
    state(sys.argv[2], sys.argv[3], sys.argv[4])
elif action == "backup":
    backup(sys.argv[2], sys.argv[3], sys.argv[4])
elif action == "prepare":
    prepare(sys.argv[2], sys.argv[3], sys.argv[4])
elif action == "publish":
    publish(sys.argv[2], sys.argv[3])
elif action == "activate":
    activate(sys.argv[2], sys.argv[3], sys.argv[4])
elif action == "rollback":
    rollback(sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5], sys.argv[6] if len(sys.argv) > 6 else "")
else:
    fail("unknown package action")
if action != "state":
    print("SYNC_" + action.upper() + "_OK")
`;
const REMOTE_RUNNER_BASE64 = Buffer.from(REMOTE_PACKAGE_RUNNER).toString("base64");

/**
 * 在 incoming 的真实目录包上执行导入与 chat SSE 链路探针。
 * provider、网络、检索、敏感词记录和统计写库全部替换；生产 venv 中运行真实入口，
 * 本地回归则复用仓库 framework fakes。不会启动 HTTP 服务或调用真实模型。
 */
const REMOTE_DEPLOY_PROBE = String.raw`
import asyncio
import builtins
import importlib
import io
import json
import os
import socket
import sys
import types

mode = sys.argv[1]
root = os.path.abspath(sys.argv[2])
if root not in sys.path:
    sys.path.insert(0, root)
with open(os.path.join(root, ".sync-manifest.json"), "r", encoding="utf-8") as handle:
    manifest = json.load(handle)

def network_blocked(*args, **kwargs):
    raise RuntimeError("deployment probe network access is blocked")

import requests
requests.get = network_blocked
requests.post = network_blocked
try:
    requests.sessions.Session.request = network_blocked
except AttributeError:
    pass
socket.create_connection = network_blocked
os.environ["ARK_API_KEY"] = ""
os.environ["DOUBAO_API_KEY"] = ""
os.environ["BOCHA_API_KEY"] = ""

def module_name(path):
    if path == "deepseek_chat_app.py":
        return "deepseek_chat_app"
    name = path[:-3].replace("/", ".")
    return name[:-9] if name.endswith(".__init__") else name

chat_modules = sorted(
    module_name(item["path"])
    for item in manifest["files"]
    if item["path"] != "deepseek_chat_app.py"
)
for name in chat_modules:
    importlib.import_module(name)

fake_model = {
    "model": "deploy-probe-upstream",
    "protocol": "openai",
    "url": "https://provider.invalid/v1/chat",
    "no_auth": True,
    "max_tokens": 16,
    "temperature": 0,
    "price_input": 0,
    "price_output": 0,
}

def fake_models():
    return {"fake": dict(fake_model)}, "fake"

# models.yaml 是服务器配置而不是授权代码包内容；探针使用显式 fake 配置。
# 同时覆盖旧单文件的内部加载器与新 chat.providers 加载器，不往包内补配置文件。
model_path = os.path.join(root, "models.yaml")
model_yaml = """default: fake
models:
  fake:
    model: deploy-probe-upstream
    protocol: openai
    url: https://provider.invalid/v1/chat
    no_auth: true
    max_tokens: 16
    price_input: 0
    price_output: 0
"""
real_exists = os.path.exists
real_open = builtins.open
os.path.exists = lambda path: True if os.fspath(path) == model_path else real_exists(path)
builtins.open = lambda path, *args, **kwargs: (
    io.StringIO(model_yaml) if os.fspath(path) == model_path else real_open(path, *args, **kwargs)
)
try:
    if "chat.providers" in chat_modules:
        providers = importlib.import_module("chat.providers")
        providers._load_models_config = fake_models
    entry = importlib.import_module("deepseek_chat_app")
finally:
    os.path.exists = real_exists
    builtins.open = real_open
if mode == "import-probe":
    print("SYNC_IMPORT_PROBE_OK " + json.dumps({"modules": len(chat_modules) + 1}))
    raise SystemExit(0)
if mode != "chat-probe":
    raise RuntimeError("unknown deployment probe mode: " + mode)

entry.MODELS, entry.DEFAULT_MODEL = fake_models()
entry.API_KEY = ""
entry.DAILY_TOKEN_BUDGET = 1_000_000
entry._check_rate_limit = lambda request, session_id: None
entry._visitor_fingerprint = lambda request: "deploy-probe-visitor"
entry._visitor_ip = lambda request: "127.0.0.1"
entry.check_sensitive = lambda text: []
entry.record_filtered_chat = lambda **kwargs: None
entry.record_llm_call = lambda **kwargs: None
entry._build_system_prompt = lambda prompt="": ""
entry.compute_cost_cny = lambda model, prompt_tokens, completion_tokens: 0.0
entry.gather_context = network_blocked

def probe_provider_error(exc):
    raise RuntimeError("chat probe provider chain failed: " + type(exc).__name__ + ": " + str(exc)) from exc

entry._public_provider_error = probe_provider_error
provider_calls = []

def fake_provider(messages, model_key):
    provider_calls.append({"messages": messages, "model": model_key})
    yield "content", "deploy-probe-content"
    yield "usage", {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2}

entry.call_model_stream = fake_provider
request_payload = types.SimpleNamespace(
    session_id="deploy-probe-session",
    message="deployment probe",
    model="fake",
    system_prompt="",
    attachments=[],
    web_search=False,
    yingji_enabled=False,
)
request = types.SimpleNamespace(
    headers={"x-request-id": "deploy-probe-request", "x-real-ip": "127.0.0.1"},
    client=types.SimpleNamespace(host="127.0.0.1"),
    state=types.SimpleNamespace(),
)
response = asyncio.run(entry.chat(request_payload, request))
if not str(getattr(response, "media_type", "")).startswith("text/event-stream"):
    raise RuntimeError("chat probe did not return text/event-stream")
if int(getattr(response, "status_code", 200)) != 200:
    raise RuntimeError("chat probe returned non-200 response")

async def collect_body():
    chunks = []
    if hasattr(response, "body_iterator"):
        async for chunk in response.body_iterator:
            chunks.append(chunk.decode("utf-8") if isinstance(chunk, bytes) else str(chunk))
    else:
        for chunk in response.content:
            chunks.append(chunk.decode("utf-8") if isinstance(chunk, bytes) else str(chunk))
    return "".join(chunks)

raw = asyncio.run(collect_body())
frames = [frame.strip() for frame in raw.split("\n\n") if frame.strip()]
if not frames or frames[-1] != "data: [DONE]":
    raise RuntimeError("chat SSE probe is missing terminal [DONE]")
events = []
for frame in frames:
    if not frame.startswith("data: "):
        raise RuntimeError("invalid SSE frame in chat probe")
    payload = frame[6:]
    if payload != "[DONE]":
        events.append(json.loads(payload))
if not any(event.get("session_id") == "deploy-probe-session" for event in events):
    raise RuntimeError("chat SSE probe is missing session_id")
if any(event.get("type") == "error" for event in events):
    codes = [event.get("code", "unknown") for event in events if event.get("type") == "error"]
    raise RuntimeError("chat SSE probe emitted an error event: " + ",".join(codes))
content = "".join(event.get("text", "") for event in events if event.get("type") == "content")
if "deploy-probe-content" not in content:
    raise RuntimeError("chat SSE probe is missing fake provider content")
if len(provider_calls) != 1 or provider_calls[0]["model"] != "fake":
    raise RuntimeError("fake provider was not called exactly once")
print("SYNC_CHAT_SSE_PROBE_OK " + json.dumps({"content": content, "events": len(events), "providerCalls": len(provider_calls)}))
`;
const REMOTE_DEPLOY_PROBE_BASE64 = Buffer.from(REMOTE_DEPLOY_PROBE).toString("base64");

function shellQuote(value) {
  return `'${String(value).replaceAll("'", `'"'"'`)}'`;
}

function remoteLayout(args, pkg) {
  const root = posix.dirname(args.remote);
  const syncRoot = posix.join(root, ".sync");
  return {
    root,
    release: posix.join(syncRoot, "releases", pkg.manifestSha),
    backup: posix.join(syncRoot, "backups", `${backupStamp()}-${process.pid}`),
    archive: posix.join(syncRoot, "incoming", `${pkg.manifestSha}-${process.pid}.tar.gz.tmp`),
    incomingPackage: posix.join(syncRoot, "incoming", `${pkg.manifestSha}-${process.pid}.package`),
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

function remoteDeployProbe(args, mode, incoming) {
  const bootstrap = `import base64;exec(base64.b64decode('${REMOTE_DEPLOY_PROBE_BASE64}'))`;
  const command = [REMOTE_PYTHON, "-c", shellQuote(bootstrap), shellQuote(mode), shellQuote(incoming)].join(" ");
  return runRemote(args, command);
}

async function remoteState(args, pkg) {
  const expectedManifest = Buffer.from(pkg.manifestText).toString("base64");
  const result = await remoteAction(args, "state", [posix.dirname(args.remote), basename(args.remote), expectedManifest]);
  if (result.code !== 0) return { available: false, entrySha: "", manifestSha: "", actualDrift: [], extraPaths: [] };
  try {
    const state = JSON.parse(result.stdout.split("\n").find((line) => line.trim().startsWith("{")) ?? "{}");
    return {
      available: true,
      entrySha: state.entrySha ?? "",
      manifestSha: state.manifestSha ?? "",
      actualDrift: Array.isArray(state.actualDrift) ? state.actualDrift : ["state_invalid"],
      extraPaths: Array.isArray(state.extraPaths) ? state.extraPaths : [],
    };
  } catch {
    return { available: false, entrySha: "", manifestSha: "", actualDrift: [], extraPaths: [] };
  }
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
  const remoteEntryName = basename(args.remote);

  const pkg = await buildPackageManifest();
  const remote = await remoteState(args, pkg);
  const actualDrift = [...remote.actualDrift, ...remote.extraPaths.map((path) => `${path}:extra`)];
  const plan = decide({ localSha: pkg.manifestSha, remoteSha: remote.manifestSha, force: args.force, actualDrift });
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

    console.log(`\n[1/9] 备份远端旧整包 → ${layout.backup}`);
    const backup = await remoteAction(args, "backup", [layout.root, layout.backup, remoteEntryName]);
    if (backup.code !== 0) {
      console.error(`✗ 整包备份失败，未上传新包：${backup.stderr || backup.stdout}`);
      return 1;
    }

    const rollback = async (why) => {
      console.error(`\n✗ ${why} —— 开始整包回滚`);
      const restored = await remoteAction(args, "rollback", [layout.root, layout.backup, layout.release, remoteEntryName, layout.incomingPackage]);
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

    console.log("[2/9] 整包上传至远端临时文件");
    const uploaded = await run("scp", [...commonOptions(args), archive, `${args.user}@${args.host}:${layout.archive}`], {
      capture: true,
      timeoutMs: SSH_TIMEOUT_MS,
    });
    if (uploaded.code !== 0) return rollback(`上传失败：${uploaded.stderr || uploaded.stdout}`);

    console.log("[3/9] 在 incoming 解包并校验目录包");
    const prepared = await remoteAction(args, "prepare", [layout.archive, layout.incomingPackage, pkg.manifestSha]);
    if (prepared.code !== 0) return rollback(`版本化解包/校验失败：${prepared.stderr || prepared.stdout}`);

    console.log("[4/9] 对 incoming 内所有 Python 文件执行 py_compile");
    const compilePaths = pkg.manifest.files.map((file) => shellQuote(posix.join(layout.incomingPackage, ...file.path.split("/"))));
    const compiled = await runRemote(args, `set -eu; ${REMOTE_PYTHON} -m py_compile ${compilePaths.join(" ")}`);
    if (compiled.code !== 0) return rollback(`语法检查失败：${compiled.stderr || compiled.stdout}`);

    console.log("[5/9] 用 venv Python 导入 manifest 全部模块");
    const imported = await remoteDeployProbe(args, "import-probe", layout.incomingPackage);
    if (imported.code !== 0 || !imported.stdout.includes("SYNC_IMPORT_PROBE_OK")) {
      return rollback(`模块导入探针失败：${imported.stderr || imported.stdout}`);
    }

    console.log("[6/9] fake provider 真实 chat SSE 探针（禁止网络）");
    const chatProbe = await remoteDeployProbe(args, "chat-probe", layout.incomingPackage);
    if (chatProbe.code !== 0 || !chatProbe.stdout.includes("SYNC_CHAT_SSE_PROBE_OK")) {
      return rollback(`chat SSE 探针失败：${chatProbe.stderr || chatProbe.stdout}`);
    }

    console.log("[7/9] 探针通过，发布版本化 release 并原子激活");
    const published = await remoteAction(args, "publish", [layout.incomingPackage, layout.release]);
    if (published.code !== 0) return rollback(`release 发布失败：${published.stderr || published.stdout}`);
    const activated = await remoteAction(args, "activate", [layout.root, layout.release, remoteEntryName]);
    if (activated.code !== 0) return rollback(`目录包激活失败：${activated.stderr || activated.stdout}`);

    console.log("[8/9] restart 与本机健康检查");
    const restarted = await restartService(args);
    if (!serviceActive(restarted)) return rollback(`服务没起来（${restarted.stdout || restarted.stderr}）`);
    const health = await healthCheck(args);
    if (!healthy(health)) return rollback(`本机接口自检没过：${health.stdout.slice(0, 200) || health.stderr}`);
    console.log("  /api/market/indices → ok:true");

    console.log("[9/9] 接口面探针（12 条）");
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
