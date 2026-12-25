import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
test("英文生成字段、领涨股策略和回填幂等", () => {
  const out = execFileSync("python3", ["tests/fixtures/english-recap-offline.py", "scripts/wind"], {
    cwd: new URL("..", import.meta.url).pathname, encoding: "utf8", env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
  });
  assert.deepEqual(JSON.parse(out), { ok: true, first: 1, second: 0, headline_changed: false });
});
