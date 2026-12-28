import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { stripComments } from "./lib/source-text";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("四个静态页面在 frontmatter 断言资源可构建并复用 BaseLayout", async () => {
  for (const [path, resource, lang] of [
    ["src/pages/ai/free.astro", "free", "zh"],
    ["src/pages/en/ai/free.astro", "free", "en"],
    ["src/pages/ai/models.astro", "models", "zh"],
    ["src/pages/en/ai/models.astro", "models", "en"],
  ] as const) {
    const source = await read(path);
    assert.match(source, new RegExp(`assertAiResource\\("${resource}"\\)`));
    assert.match(source, /BaseLayout/);
    assert.match(source, new RegExp(`const lang = "${lang}"`));
    assert.match(source, /title=/);
    assert.match(source, /description=/);
    assert.match(source, resource === "free" ? /AiFreeResources/ : /AiModelCatalog/);
  }
});

test("免费目录保留官方条件，并为公开 daily 规则提供 SSR 空节点", async () => {
  const source = await read("src/components/AiFreeResources.astro");
  for (const token of ["provider", "summary", "conditions", "officialUrl", "verifiedAt", "expiresAt", "needsReview"]) {
    assert.ok(source.includes(token), `免费目录缺少 ${token}`);
  }
  assert.match(source, /需要复核/);
  assert.match(source, /Needs review/);
  assert.match(source, /未公布固定结束日/);
  assert.match(source, /No fixed end date published/);
  assert.match(source, /<section class="ai-limit-rules" aria-labelledby="ai-limit-rules-heading">/);
  assert.match(source, /aiLimitRules\.map/);
  assert.match(source, /canRunDailyRule\(rule, activeOfferIds, buildDate\)/);
  assert.match(source, /needsReview\(rule\.verifiedAt, buildDate\)/);
  assert.match(
    source,
    /<time data-reset-rule data-time-zone=\{rule\.timeZone\} data-hour=\{rule\.hour\} data-minute=\{rule\.minute\} data-valid-until=\{dailyRuleValidUntil\(rule, aiOffers\)\}><\/time>/,
    "SSR 必须输出带公开 dataset 的空 time 节点",
  );
  assert.match(
    source,
    /:\s*\(\s*<p>\{rule\.guidance\[lang\]\}<\/p>\s*\)/s,
    "account/OpenAI 分支只能显示官方 guidance，不能生成个人倒计时",
  );
  assert.doesNotMatch(stripComments(source), /data-countdown|nextReset|setInterval|requestAnimationFrame|localStorage/);
});

test("模型目录只做资料价格，表格可键盘聚焦且有可访问名称", async () => {
  const source = await read("src/components/AiModelCatalog.astro");
  for (const token of ["provider", "version", "contextTokens", "priceVariants", "input", "output", "cacheHitInput", "conditions", "officialUrl", "verifiedAt", "needsReview"]) {
    assert.ok(source.includes(token), `模型目录缺少 ${token}`);
  }
  assert.match(source, /需要复核/);
  assert.match(source, /Needs review/);
  assert.match(source, /tabindex="0"/);
  assert.match(source, /aria-label=/);
  assert.match(source, /:focus-visible/);
  assert.doesNotMatch(stripComments(source), /综合分|overall score|ai-benchmarks|BenchmarkSet|实时价格|real-time price/i);
});

test("共享导航与移动 summary 使用同一注册表，不维护两份 currentItems", async () => {
  const [nav, shell, registry] = await Promise.all([
    read("src/components/AiSectionNav.astro"),
    read("src/components/AiSectionShell.astro"),
    read("src/lib/ai-section-items.ts"),
  ]);
  assert.match(nav, /availableAiSectionItems/);
  assert.match(shell, /currentAiSectionItem/);
  assert.doesNotMatch(stripComments(nav + shell), /const currentItems\s*=/);
  assert.match(registry, /aiResourceAvailability/);
  assert.match(registry, /resourceItem\("events"\)/);
});
