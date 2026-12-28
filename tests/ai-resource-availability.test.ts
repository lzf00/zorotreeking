import assert from "node:assert/strict";
import test from "node:test";

import {
  AI_RESOURCE_META,
  aiResourceAvailability,
  assertAiResource,
  availabilityFor,
  availableAiSectionItems,
  currentAiSectionItem,
  resourceForPath,
} from "../src/lib/ai-section-items";
import { hasAlternateLanguagePath } from "../src/i18n/ui";
import { getStaticSitemapPaths } from "../src/lib/sitemap";

const empty = { models: [], offers: [], events: [] };

test("availability 由数据量阈值决定，并保留固定中英路径", () => {
  assert.deepEqual(availabilityFor(empty), { models: false, free: false, events: false });
  assert.deepEqual(
    availabilityFor({ models: [{}, {}, {}], offers: [{}], events: [] }),
    { models: false, free: true, events: false },
  );
  assert.deepEqual(
    availabilityFor({ models: [{}, {}, {}, {}], offers: [{}], events: [{}] }),
    { models: true, free: true, events: true },
  );
  assert.deepEqual(AI_RESOURCE_META.models, {
    zh: "/ai/models",
    en: "/en/ai/models",
    labelZh: "模型",
    labelEn: "Models",
  });
  assert.equal(AI_RESOURCE_META.free.zh, "/ai/free");
  assert.equal(AI_RESOURCE_META.free.en, "/en/ai/free");
});

test("resourceForPath 只识别规范化后的资源路由", () => {
  for (const [path, expected] of [
    ["/ai/models", "models"],
    ["/en/ai/models/", "models"],
    ["/ai/free/", "free"],
    ["/en/ai/events", "events"],
    ["/ai/all", undefined],
    ["/ai/models/history", undefined],
  ] as const) {
    assert.equal(resourceForPath(path), expected);
  }
});

test("空数据不发布入口，页面构建断言仍拒绝空资源", () => {
  const availability = availabilityFor(empty);
  const items = availableAiSectionItems(availability);
  assert.equal(items.some((item) => item.resource === "models"), false);
  assert.equal(items.some((item) => item.resource === "free"), false);
  assert.equal(items.some((item) => item.resource === "events"), false);
  assert.equal(currentAiSectionItem("/ai/models", availability), undefined);
  const paths = getStaticSitemapPaths(availability);
  assert.equal(paths.includes("/ai/models"), false);
  assert.equal(paths.includes("/en/ai/free"), false);
  assert.equal(hasAlternateLanguagePath("/ai/models", availability), false);
  assert.equal(hasAlternateLanguagePath("/en/ai/free/", availability), false);
  assert.throws(
    () => assertAiResource("models", availability),
    /AI resource unavailable: models/,
  );
});

test("当前有效数据只发布 models 与 free，事件仍无入口", () => {
  assert.deepEqual(aiResourceAvailability, { models: true, free: true, events: false });
  assert.doesNotThrow(() => assertAiResource("models"));
  assert.doesNotThrow(() => assertAiResource("free"));
  assert.throws(() => assertAiResource("events"), /AI resource unavailable: events/);

  const items = availableAiSectionItems();
  assert.equal(items.some((item) => item.resource === "models"), true);
  assert.equal(items.some((item) => item.resource === "free"), true);
  assert.equal(items.some((item) => item.resource === "events"), false);
  assert.equal(currentAiSectionItem("/en/ai/models/")?.labelEn, "Models");
  assert.equal(currentAiSectionItem("/ai/free/")?.labelZh, "免费额度");
  assert.equal(currentAiSectionItem("/ai/events/"), undefined);
});

test("页面沿用的 assertAiResource 委托纯 schema 并保留默认 availability", async () => {
  const schema = await import("../src/lib/ai-resource-schema");
  assert.equal(typeof schema.assertAiResource, "function");
  assert.throws(
    () => schema.assertAiResource("models", { models: false, free: false, events: false }),
    /AI resource unavailable: models/,
  );
  assert.doesNotThrow(() => assertAiResource("models"));
});

test("同一 availability 驱动 sitemap 与 hreflang，且不改变既有边界", () => {
  const paths = getStaticSitemapPaths();
  for (const path of ["/ai/models", "/en/ai/models", "/ai/free", "/en/ai/free"]) {
    assert.ok(paths.includes(path), `sitemap 缺少 ${path}`);
    assert.equal(hasAlternateLanguagePath(path), true, `hreflang 缺少 ${path}`);
  }
  for (const path of ["/ai/events", "/en/ai/events"]) {
    assert.equal(paths.includes(path), false);
    assert.equal(hasAlternateLanguagePath(path), false);
  }
  assert.equal(new Set(paths).size, paths.length);
  assert.equal(hasAlternateLanguagePath("/ai/all/0"), false);
  assert.equal(hasAlternateLanguagePath("/ai/all/not-a-page"), false);
});
