import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildPackageManifest } from "../scripts/sync-server-api.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PYTHON_TEST = fileURLToPath(new URL("./backend_chat_service_test.py", import.meta.url));
const BACKEND = fileURLToPath(new URL("../ops/ai-agent/", import.meta.url));

test("第二批 chat session/service/route 模块保持所有权与聊天契约", () => {
  const result = spawnSync("python3", ["-B", PYTHON_TEST, "-v"], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 30_000,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});

test("目录同步包包含第二批 chat 模块", async () => {
  const pkg = await buildPackageManifest(BACKEND);
  const paths = pkg.manifest.files.map((file) => file.path);
  for (const path of ["chat/session_store.py"]) {
    assert.ok(paths.includes(path), `同步目录包遗漏 ${path}`);
  }
});
