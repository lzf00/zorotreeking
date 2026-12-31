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

test("AI 只读 JSON 端点复用已验证数据并声明静态快照契约", async () => {
  const [{ aiModels, aiOffers }, { aiEventsDocument, aiEventsMeta }] = await Promise.all([
    import("../src/lib/ai-section-items"),
    import("../src/lib/ai-events"),
  ]);
  const latestVerification = (items: Array<{ verifiedAt: string }>) =>
    items.map((item) => item.verifiedAt).sort().at(-1) ?? null;
  const site = "https://www.zorotreeking.online";
  const cacheControl = "public, max-age=3600, stale-while-revalidate=86400, stale-if-error=604800";
  const cases = [
    {
      resource: "models",
      page: "models",
      items: aiModels,
      contentDate: latestVerification(aiModels),
      sourceUrls: aiModels.map((item) => item.officialUrl),
    },
    {
      resource: "offers",
      page: "free",
      items: aiOffers,
      contentDate: latestVerification(aiOffers),
      sourceUrls: aiOffers.map((item) => item.officialUrl),
    },
    {
      resource: "events",
      page: "events",
      items: aiEventsDocument.events,
      contentDate: aiEventsMeta.latestDiscoveredAt || null,
      sourceUrls: aiEventsDocument.events.flatMap((event) => event.sources.map((source) => source.url)),
    },
  ] as const;

  for (const fixture of cases) {
    const endpoint = await import(`../src/pages/api/ai/${fixture.resource}.json.ts`);
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      assert.equal(endpoint[method], undefined, `${fixture.resource} 不得暴露公共写方法 ${method}`);
    }

    const response = await endpoint.GET();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Content-Type"), "application/json; charset=utf-8");
    assert.equal(response.headers.get("Cache-Control"), cacheControl);
    const payload = await response.json();
    assert.equal(payload.schema_version, 1);
    assert.equal(payload.content_date, fixture.contentDate);
    assert.match(payload.content_date, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(payload.language, "zh-CN");
    assert.equal(payload.license.name, "All rights reserved");
    assert.equal(payload.license.url, `${site}/terms/`);
    assert.match(payload.license.note, /第三方内容权利归原权利人/);
    assert.equal(payload.source_url, `${site}/ai/${fixture.page}`);
    assert.deepEqual(payload.cache, {
      max_age_seconds: 3600,
      stale_while_revalidate_seconds: 86400,
      stale_if_error_seconds: 604800,
    });
    assert.deepEqual(payload.degradation, {
      strategy: "static-last-known-good",
      runtime_upstream: false,
    });
    assert.deepEqual(payload[fixture.resource], fixture.items, `${fixture.resource} 必须直接复用已验证数据`);
    assert.ok(fixture.sourceUrls.length > 0);
    for (const sourceUrl of fixture.sourceUrls) assert.match(sourceUrl, /^https:\/\//);
    if (fixture.resource === "events") assert.deepEqual(payload.meta, aiEventsMeta);
  }
});

test("Agent 指南链接真实静态端点并继续声明聊天接口边界", async () => {
  const source = await read("src/components/AiAgentGuide.astro");
  for (const path of ["/api/ai/events.json", "/api/ai/models.json", "/api/ai/offers.json"]) {
    assert.ok(source.includes(`path: "${path}"`), `Agent 指南缺少 ${path}`);
    assert.ok(source.includes(`curl -fsS \${site}${path}`), `curl 示例缺少 ${path}`);
  }
  assert.match(source, /<a href=\{endpoint\.path\}/);
  assert.doesNotMatch(stripComments(source), /path: "\/api\/models"/);
  assert.match(source, /\/api\/chat 服务于本站聊天挂件，不是稳定公共 Agent API/);
  assert.match(source, /\/api\/chat powers this site's chat widget\. It is not a stable public Agent API/);
});
