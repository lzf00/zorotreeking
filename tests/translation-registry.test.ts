import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";

const SCRIPT_URL = new URL("../scripts/build-translation-registry.ts", import.meta.url).href;

function source(lang: "zh" | "en", translationKey: string, draft = false): string {
  return `---\nlang: ${lang}\ntranslationKey: ${translationKey}\ndraft: ${draft}\n---\n`;
}

function buildRegistry(documents: { collection: "ai" | "invest"; source: string }[]) {
  const result = spawnSync(process.execPath, [
    "--import",
    "tsx",
    "--input-type=module",
    "--eval",
    [
      `import { buildTranslationRegistry } from ${JSON.stringify(SCRIPT_URL)};`,
      "const documents = JSON.parse(process.env.TRANSLATION_FIXTURES ?? '[]');",
      "process.stdout.write(JSON.stringify(buildTranslationRegistry(documents)));",
    ].join("\n"),
  ], {
    encoding: "utf8",
    env: { ...process.env, TRANSLATION_FIXTURES: JSON.stringify(documents) },
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test("译文 registry 只收录同一 translationKey 的非草稿中英 pairs", () => {
  const registry = buildRegistry([
    { collection: "ai", source: source("zh", "shared") },
    { collection: "ai", source: source("en", "shared") },
    { collection: "ai", source: source("zh", "chinese-only") },
    { collection: "ai", source: source("en", "english-only") },
    { collection: "ai", source: source("zh", "draft-pair") },
    { collection: "ai", source: source("en", "draft-pair", true) },
    { collection: "invest", source: source("zh", "shared") },
    { collection: "invest", source: source("en", "other-key") },
  ]);

  assert.deepEqual(registry, { ai: ["shared"], invest: [] });
});

test("提交的 registry 与 content frontmatter 保持一致", () => {
  const result = spawnSync(process.execPath, [
    "--import",
    "tsx",
    "scripts/build-translation-registry.ts",
    "--check",
  ], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test("构建在 Astro 前生成 registry，并在脚本索引中说明职责", async () => {
  const [pkgText, operations] = await Promise.all([
    readFile(new URL("../package.json", import.meta.url), "utf8"),
    readFile(new URL("../docs/operations.md", import.meta.url), "utf8"),
  ]);
  const pkg = JSON.parse(pkgText);
  const build = pkg.scripts.build as string;
  assert.ok(build.includes("build-translation-registry.ts"), "build 必须接线 registry 生成器");
  assert.ok(
    build.indexOf("build-translation-registry.ts") < build.indexOf("astro build"),
    "registry 必须先于 Astro 页面构建生成",
  );
  assert.match(operations, /scripts\/build-translation-registry\.ts/);
});
