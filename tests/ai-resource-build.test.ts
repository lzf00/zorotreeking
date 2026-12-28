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

test("真实 Astro 生产数据链在 models 为空时构建失败且不得产出页面", { timeout: 90_000 }, async () => {
  const prefix = "ai-resource-real-chain-";
  const tempBase = await realpath(tmpdir());
  const fixture = await mkdtemp(join(tempBase, prefix));
  try {
    const productionFiles = [
      "src/pages/ai/models.astro",
      "src/lib/ai-section-items.ts",
      "src/lib/ai-resource-schema.ts",
      "src/lib/zoned-time.ts",
      "src/data/ai-offers.json",
      "src/data/ai-limit-rules.json",
      "src/data/ai-models.json",
    ];
    for (const path of productionFiles) {
      await mkdir(dirname(join(fixture, path)), { recursive: true });
      await copyFile(join(repoRoot, path), join(fixture, path));
    }
    await writeFile(
      join(fixture, "src", "data", "ai-models.json"),
      `${JSON.stringify({ version: 1, items: [] }, null, 2)}\n`,
    );

    await mkdir(join(fixture, "src", "layouts"), { recursive: true });
    await mkdir(join(fixture, "src", "components"), { recursive: true });
    await writeFile(
      join(fixture, "src", "layouts", "BaseLayout.astro"),
      "<html><head><title>{Astro.props.title}</title></head><body><slot /></body></html>\n",
    );
    await writeFile(
      join(fixture, "src", "components", "AiModelCatalog.astro"),
      "<div>Model catalog stub</div>\n",
    );
    await symlink(join(repoRoot, "node_modules"), join(fixture, "node_modules"), "dir");
    await writeFile(join(fixture, "package.json"), JSON.stringify({ private: true, type: "module" }));
    await writeFile(join(fixture, "astro.config.mjs"), [
      'import { fileURLToPath } from "node:url";',
      "export default {",
      "  output: 'static',",
      "  vite: { resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } } },",
      "};",
      "",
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
      const timer = setTimeout(() => child.kill("SIGTERM"), 75_000);
      timer.unref();
      child.on("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        resolve({ code, output });
      });
    });
    process.stdout.write(`\n[real empty-model chain: astro build exit=${result.code}]\n${result.output}[end real empty-model chain build]\n`);
    assert.equal(typeof result.code, "number", "Astro 构建进程必须正常退出");
    assert.notEqual(result.code, 0, "生产数据链中的空 models 不得构建成功");
    assert.match(result.output, /AI resource unavailable: models/);
    await assert.rejects(
      access(join(fixture, "dist", "ai", "models", "index.html")),
      "失败构建不得产出 /ai/models/index.html",
    );
  } finally {
    const resolved = await realpath(fixture);
    assert.equal(dirname(resolved), tempBase, "临时目录父目录必须未变化");
    assert.ok(basename(resolved).startsWith(prefix), "只能清理本测试创建的临时目录");
    await rm(resolved, { recursive: true, force: true });
  }
});
