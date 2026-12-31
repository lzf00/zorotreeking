import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

for (const script of ["test_fetcher.py", "test_quality.py"]) {
  test(`Wind 离线行为：${script} 通过 node:test 执行且不使用网络`, () => {
    const result = spawnSync("python3", ["-B", `scripts/wind/${script}`], {
      cwd: ROOT,
      encoding: "utf8",
      timeout: 30_000,
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", WIND_ENABLED: "0" },
    });
    const output = `${result.stdout}\n${result.stderr}\n${result.error?.message ?? ""}`;
    assert.equal(result.status, 0, output);
    assert.match(result.stdout, /✅ \d+ 个测试全部通过/, output);
  });
}
