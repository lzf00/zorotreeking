import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  access,
  copyFile,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../", import.meta.url));

test("真实 Astro 空资源 fixture 构建失败且不得产出页面", { timeout: 90_000 }, async () => {
  const prefix = "ai-resource-empty-build-";
  const tempBase = await realpath(tmpdir());
  const fixture = await mkdtemp(join(tempBase, prefix));
  try {
    await mkdir(join(fixture, "src", "pages"), { recursive: true });
    await mkdir(join(fixture, "src", "lib"), { recursive: true });
    for (const module of ["ai-resource-schema.ts", "zoned-time.ts"]) {
      await copyFile(
        join(repoRoot, "src", "lib", module),
        join(fixture, "src", "lib", module),
      );
    }
    await symlink(join(repoRoot, "node_modules"), join(fixture, "node_modules"), "dir");
    await writeFile(join(fixture, "package.json"), JSON.stringify({ private: true, type: "module" }));
    await writeFile(join(fixture, "astro.config.mjs"), "export default { output: 'static' };\n");
    await writeFile(join(fixture, "src", "pages", "index.astro"), [
      "---",
      'import { assertAiResource } from "../lib/ai-resource-schema";',
      'assertAiResource("models", { models: false, free: false, events: false });',
      "---",
      "<html><body>This unavailable resource must not be emitted.</body></html>",
    ].join("\n"));

    const result = await new Promise<{ code: number | null; output: string }>((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [join(repoRoot, "node_modules", "astro", "bin", "astro.mjs"), "build"],
        {
          cwd: fixture,
          env: { ...process.env, ASTRO_TELEMETRY_DISABLED: "1", CI: "1" },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      let output = "";
      child.stdout.on("data", (chunk) => { output += String(chunk); });
      child.stderr.on("data", (chunk) => { output += String(chunk); });
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, output }));
      setTimeout(() => child.kill("SIGTERM"), 75_000).unref();
    });
    process.stdout.write(`\n[empty fixture: astro build exit=${result.code}]\n${result.output}[end empty fixture build]\n`);
    assert.equal(typeof result.code, "number", "Astro 构建进程必须正常退出");
    assert.notEqual(result.code, 0, "空 availability 不得构建成功");
    assert.match(result.output, /AI resource unavailable: models/);
    await assert.rejects(access(join(fixture, "dist", "index.html")), "失败构建不得产出 index.html");
  } finally {
    const resolved = await realpath(fixture);
    assert.equal(dirname(resolved), tempBase, "临时目录父目录必须未变化");
    assert.ok(basename(resolved).startsWith(prefix), "只能清理本测试创建的临时目录");
    await rm(resolved, { recursive: true, force: true });
  }
});
