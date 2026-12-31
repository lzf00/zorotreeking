import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildPackageManifest } from "../scripts/sync-server-api.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PYTHON_TEST = fileURLToPath(new URL("./backend_chat_modular_test.py", import.meta.url));
const BACKEND = fileURLToPath(new URL("../ops/ai-agent/", import.meta.url));

test("第一批 chat 模块真实导入、AST 与 fake provider 行为", () => {
  const result = spawnSync("python3", ["-B", PYTHON_TEST, "-v"], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 30_000,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});

test("deepseek_chat_app:app 的现有目录同步包包含全部新模块", async () => {
  const pkg = await buildPackageManifest(BACKEND);
  const paths = pkg.manifest.files.map((file) => file.path);
  assert.equal(pkg.manifest.entry, "deepseek_chat_app.py");
  assert.ok(paths.includes("deepseek_chat_app.py"));
  for (const path of [
    "chat/__init__.py",
    "chat/providers.py",
    "chat/retrieval.py",
    "chat/knowledge.py",
    "chat/attachments.py",
  ]) {
    assert.ok(paths.includes(path), `同步目录包遗漏 ${path}`);
  }
  assert.ok(paths.every((path) => path === "deepseek_chat_app.py" || /^chat\/.*\.py$/.test(path)));
  assert.ok(!pkg.manifestText.includes(".env"));
  assert.ok(!pkg.manifestText.includes("__pycache__"));
});
