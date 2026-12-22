import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { auditPublicationSources } from "./lib/publication-audit";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const sourceExtensions = new Set([".ts", ".tsx", ".astro", ".js", ".mjs"]);

function collectSources(directory: string, output = new Map<string, string>()): Map<string, string> {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) collectSources(absolute, output);
    else if (sourceExtensions.has(path.extname(entry.name))) output.set(absolute, readFileSync(absolute, "utf8"));
  }
  return output;
}

test("合成反例：src 直接 import、re-export、动态 import scripts 都必须报出", () => {
  const page = path.join(ROOT, "src/pages/red.ts");
  const typeOnly = path.join(ROOT, "src/lib/types.ts");
  const result = auditPublicationSources(ROOT, new Map([
    [page, `
      import { llm } from "../../scripts/lib/llm";
      export { translate } from "../../scripts/translate-digest";
      const lazy = import("../../scripts/build-ai-index");
    `],
    [typeOnly, 'import type { BuildOnly } from "../../scripts/lib/build-only-types";'],
  ]));

  assert.deepEqual(result.forbidden.map((item) => item.specifier), [
    "../../scripts/lib/llm",
    "../../scripts/translate-digest",
    "../../scripts/build-ai-index",
  ]);
  assert.ok(result.forbidden.every((item) => item.file === page));
});

test("verbatimModuleSyntax 下全内联类型导入仍是运行时代理，只有声明级 type 才跳过", () => {
  const page = path.join(ROOT, "src/pages/inline-types.ts");
  const result = auditPublicationSources(ROOT, new Map([[page, `
    import { type InlineOnly } from "../../scripts/lib/inline-import";
    export { type InlineOnly } from "../../scripts/lib/inline-export";
    import { translate, type Mixed } from "../../scripts/lib/mixed-import";
    export { translate, type Mixed } from "../../scripts/lib/mixed-export";
    import type { Erased } from "../../scripts/lib/declaration-only";
    export type { Erased } from "../../scripts/lib/declaration-only-export";
  `]]));

  // 项目实测转译：import { type T } → import {}；export { type T } → export {} from。
  // 它们仍加载模块，不能被“类型导入不建边”的简化规则误删。
  assert.deepEqual(result.forbidden.map((item) => item.specifier), [
    "../../scripts/lib/inline-import",
    "../../scripts/lib/inline-export",
    "../../scripts/lib/mixed-import",
    "../../scripts/lib/mixed-export",
  ]);
});

test("合成反例：局部双节点依赖环必须报出，无环分支不扩大告警", () => {
  const a = path.join(ROOT, "src/lib/a.ts");
  const b = path.join(ROOT, "src/lib/b.ts");
  const c = path.join(ROOT, "src/lib/c.ts");
  const result = auditPublicationSources(ROOT, new Map([
    [a, 'import "./b";'],
    [b, 'import "./a";'],
    [c, 'import "./b";'],
  ]));

  assert.equal(result.cycles.length, 1);
  assert.deepEqual(result.cycles[0].map((file) => path.basename(file)), ["a.ts", "b.ts", "a.ts"]);
});

test("Astro 客户端 script 的直接和动态越界导入不能绕过审计", () => {
  const page = path.join(ROOT, "src/pages/client-script.astro");
  const result = auditPublicationSources(ROOT, new Map([[page, `---
    const title = "client";
    ---
    <script>
      import { llm } from "../../scripts/lib/llm";
      const lazy = import("../../scripts/build-ai-index");
    </script>
    <script type="application/ld+json">{"code":"import '../../scripts/not-code'"}</script>
    <script is:inline>import "../../scripts/also-not-bundled";</script>
  `]]));

  assert.deepEqual(result.forbidden.map((item) => item.specifier), [
    "../../scripts/lib/llm",
    "../../scripts/build-ai-index",
  ]);
});

test("Astro 客户端 script 的仓库内导入也参与依赖环检测", () => {
  const astro = path.join(ROOT, "src/lib/client-a.astro");
  const tsModule = path.join(ROOT, "src/lib/client-b.ts");
  const result = auditPublicationSources(ROOT, new Map([
    [astro, '<script>import "./client-b";</script>'],
    [tsModule, 'import "./client-a.astro";'],
  ]));

  assert.equal(result.cycles.length, 1);
  assert.deepEqual(result.cycles[0].map((file) => path.basename(file)), ["client-a.astro", "client-b.ts", "client-a.astro"]);
});

test("真实 src 不直接依赖构建脚本，局部可解析依赖无环", () => {
  const sources = collectSources(path.join(ROOT, "src"));
  assert.ok(sources.size > 100, `扫描不能空转：只读到 ${sources.size} 个模块`);
  const result = auditPublicationSources(ROOT, sources);
  assert.deepEqual(result.forbidden, [], `发现 src → scripts 越界：${JSON.stringify(result.forbidden)}`);
  assert.deepEqual(result.cycles, [], `发现局部依赖环：${JSON.stringify(result.cycles)}`);
});
