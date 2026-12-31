import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PYTHON_TEST = fileURLToPath(new URL("./backend_chat_limits_test.py", import.meta.url));

test("公共聊天后端通过 fake provider/search 的限制与 SSE 行为测试", () => {
  const result = spawnSync("python3", ["-B", PYTHON_TEST], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
    timeout: 30_000,
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});
