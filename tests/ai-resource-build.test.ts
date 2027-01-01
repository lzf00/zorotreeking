import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  access,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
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
const resourceKeys = ["models", "free", "events"] as const;
type ResourceKey = (typeof resourceKeys)[number];

const productionFiles = [
  "src/pages/ai/models.astro",
  "src/pages/ai/free.astro",
  "src/pages/ai/events.astro",
  "src/components/AiEventList.astro",
  "src/components/AiPageHeader.astro",
  "src/lib/ai-section-items.ts",
  "src/lib/ai-resource-schema.ts",
  "src/lib/zoned-time.ts",
  "src/lib/ai-events.ts",
  "src/lib/site-date.ts",
  "src/data/ai-offers.json",
  "src/data/ai-limit-rules.json",
  "src/data/ai-models.json",
  "src/data/ai-events.json",
  "src/data/ai-index.json",
];

async function writeJson(path: string, value: unknown): Promise<void> {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

async function emptyResource(fixture: string, key: ResourceKey): Promise<void> {
  if (key === "models") {
    await writeJson(join(fixture, "src", "data", "ai-models.json"), { version: 1, items: [] });
    return;
  }
  if (key === "free") {
    await writeJson(join(fixture, "src", "data", "ai-offers.json"), { version: 1, items: [] });
    const rulesPath = join(fixture, "src", "data", "ai-limit-rules.json");
    const rules = JSON.parse(await readFile(rulesPath, "utf8"));
    const accountRules = rules.items.filter(
      (rule: { type: string; offerId?: string }) => rule.type === "account" && !rule.offerId,
    );
    assert.ok(accountRules.length > 0, "fixture 必须保留无 offerId 的生产 account 规则");
    await writeJson(rulesPath, { ...rules, items: accountRules });
    return;
  }
  const eventsPath = join(fixture, "src", "data", "ai-events.json");
  const document = JSON.parse(await readFile(eventsPath, "utf8"));
  await writeJson(eventsPath, {
    ...document,
    meta: { ...document.meta, eventCount: 0 },
    events: [],
  });
}

async function astroBuild(fixture: string, key: ResourceKey) {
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
  process.stdout.write(`\n[empty ${key} production chain: astro build exit=${result.code}]\n${result.output}[end empty ${key} build]\n`);
  return result;
}

for (const key of resourceKeys) {
  test(`真实 Astro 生产数据链在 ${key} 为空时遵循 availability`, { timeout: 90_000 }, async () => {
    const prefix = `ai-resource-empty-${key}-`;
    const tempBase = await realpath(tmpdir());
    const fixture = await mkdtemp(join(tempBase, prefix));
    try {
      for (const path of productionFiles) {
        await mkdir(dirname(join(fixture, path)), { recursive: true });
        await copyFile(join(repoRoot, path), join(fixture, path));
      }
      await emptyResource(fixture, key);

      await mkdir(join(fixture, "src", "layouts"), { recursive: true });
      await mkdir(join(fixture, "src", "components"), { recursive: true });
      await writeFile(
        join(fixture, "src", "layouts", "BaseLayout.astro"),
        [
          "<html><head><title>{Astro.props.title}</title>",
          "{Astro.props.noindex && <meta name=\"robots\" content=\"noindex, nofollow\" />}",
          "</head><body><slot /></body></html>",
          "",
        ].join("\n"),
      );
      for (const component of ["AiModelCatalog", "AiFreeResources", "AiEventList"]) {
        if (key === "events" && component === "AiEventList") continue;
        await writeFile(
          join(fixture, "src", "components", `${component}.astro`),
          `<div>${component} stub</div>\n`,
        );
      }
      await mkdir(join(fixture, "src", "i18n"), { recursive: true });
      await writeFile(join(fixture, "src", "i18n", "ui.ts"), [
        'export type Lang = "zh" | "en";',
        'export const pathWithLang = (path: string, lang: Lang) => lang === "en" ? `/en${path}` : path;',
        "",
      ].join("\n"));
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

      const result = await astroBuild(fixture, key);
      assert.equal(typeof result.code, "number", "Astro 构建进程必须正常退出");
      if (key === "events") {
        assert.equal(result.code, 0, `空 events 必须诚实渲染而不是中断构建：${result.output}`);
        assert.doesNotMatch(result.output, /AI resource unavailable: events/);
        const html = await readFile(join(fixture, "dist", "ai", "events", "index.html"), "utf8");
        assert.match(html, /当前没有可发布的多来源事件/);
        assert.match(html, /不会制造占位事件/);
        assert.match(html, /<meta name="robots" content="noindex, nofollow"/);
        assert.doesNotMatch(html, /ai-event-card/);
        return;
      }
      assert.notEqual(result.code, 0, `生产数据链中的空 ${key} 不得构建成功`);
      assert.match(result.output, new RegExp(`AI resource unavailable: ${key}`));
      assert.doesNotMatch(
        result.output,
        /UNLOADABLE_DEPENDENCY|MISSING_EXPORT|unknown offer|limitRules\.items.*must not be empty/,
        "失败必须来自 availability，而不是模块解析或规则引用错误",
      );
      await assert.rejects(
        access(join(fixture, "dist", "ai", key, "index.html")),
        `失败构建不得产出 /ai/${key}/index.html`,
      );
    } finally {
      const resolved = await realpath(fixture);
      assert.equal(dirname(resolved), tempBase, "临时目录父目录必须未变化");
      assert.ok(basename(resolved).startsWith(prefix), "只能清理本测试创建的临时目录");
      await rm(resolved, { recursive: true, force: true });
    }
  });
}
