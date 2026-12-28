import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

import type { IndexItem } from "../scripts/build-ai-index";
import {
  buildAiEvents,
  isEnglishTitle,
  publisherOf,
  toRawEventItem,
  type RawEventItem,
} from "../scripts/lib/ai-events";
import { stripComments } from "./lib/source-text";

const item = (id: string, title: string, publisher: string, date = "2026-12-20"): IndexItem => ({
  id: `https://${publisher}/${id}`,
  d: date,
  t: title,
  tEn: title,
  u: `https://${publisher}/${id}?utm_source=test`,
  s: "other",
  topic: "agents",
  score: 70,
  band: "must",
  e: ["openai"],
});

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

function eventPair(prefix: string, date: string): IndexItem[] {
  const a = item(`${prefix}-a`, `OpenAI ${prefix} shared${prefix} alpha${prefix}`, `a-${prefix}.example.com`, date);
  const b = item(`${prefix}-b`, `OpenAI ${prefix} shared${prefix} beta${prefix}`, `b-${prefix}.example.com`, date);
  return [a, b];
}

test("publisher 取 URL hostname，d 只作收录日期，原文与译题分别标记", () => {
  const original = toRawEventItem(item("a", "OpenAI launches Voyager", "www.OpenAI.com"));
  assert.equal(original.publisher, "openai.com");
  assert.equal(original.discoveredAt, "2026-12-20");
  assert.equal(original.originalTitle, "OpenAI launches Voyager");
  assert.equal(original.comparisonTitle, "OpenAI launches Voyager");
  assert.equal(original.comparisonKind, "original");
  assert.equal(original.comparisonLanguage, "en");
  assert.equal("publishedAt" in original, false);
  assert.equal(publisherOf("https://WWW.Example.COM/path?q=1"), "example.com");

  const translatedInput = item("b", "OpenAI 发布 Voyager 编程工具", "qbitai.com");
  translatedInput.tEn = "OpenAI launches Voyager for coding";
  const translated = toRawEventItem(translatedInput);
  assert.equal(translated.originalTitle, "OpenAI 发布 Voyager 编程工具");
  assert.equal(translated.translatedTitle, "OpenAI launches Voyager for coding");
  assert.equal(translated.comparisonTitle, "OpenAI launches Voyager for coding");
  assert.equal(translated.comparisonKind, "translation");
  assert.equal(translated.comparisonLanguage, "en");
  assert.equal("publishedAt" in translated, false);
});

test("英文检测要求拉丁字母并排除非拉丁文字", () => {
  assert.equal(isEnglishTitle("OpenAI launches Voyager"), true);
  assert.equal(isEnglishTitle("12345 !!!"), false);
  for (const title of [
    "OpenAI 发布 Voyager",
    "OpenAI ヴォイジャー",
    "OpenAI 보이저",
    "OpenAI запускает Voyager",
    "OpenAI يطلق Voyager",
    "OpenAI लॉन्च Voyager",
  ]) {
    assert.equal(isEnglishTitle(title), false, title);
  }
});

test("同实体但不同新闻不会成组", () => {
  const a = toRawEventItem(item("a", "OpenAI launches Voyager for coding", "openai.com"));
  const b = toRawEventItem(item("b", "OpenAI announces safety research fellowship", "qbitai.com"));
  assert.deepEqual(buildAiEvents([a, b]).events, []);
});

test("complete-linkage 拒绝 A-B/B-C 匹配但 A-C 不相关的链式归组", () => {
  const a = toRawEventItem(item("a", "OpenAI Voyager coding atlas", "openai.com"));
  const b = toRawEventItem(item("b", "OpenAI Voyager coding browser", "qbitai.com"));
  const c = toRawEventItem(item("c", "OpenAI Voyager browser canvas", "anthropic.com"));
  const result = buildAiEvents([a, b, c]);
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].sources.length, 2);
});

test("相同 canonical ID 的 UTM 变体与同 publisher 不成组", () => {
  const a = item("a", "OpenAI launches Voyager for coding", "openai.com");
  const utmVariant = item("b", "OpenAI launches Voyager for developers", "qbitai.com");
  utmVariant.id = a.id;
  assert.deepEqual(buildAiEvents([a, utmVariant]).events, []);

  const samePublisher = item("c", "OpenAI launches Voyager for teams", "www.openai.com");
  assert.deepEqual(buildAiEvents([a, samePublisher]).events, []);
});

test("双方英文译题而没有英文原题时不匹配，非英文标题不参与比较", () => {
  const aInput = item("a", "OpenAI 发布 Voyager 编程工具", "openai.com");
  const bInput = item("b", "OpenAI 推出 Voyager 开发者工具", "qbitai.com");
  aInput.tEn = "OpenAI launches Voyager for coding";
  bInput.tEn = "OpenAI launches Voyager for coding";
  assert.deepEqual(buildAiEvents([aInput, bInput]).events, []);

  bInput.tEn = undefined;
  const englishOriginal = item("c", "OpenAI launches Voyager for coding", "anthropic.com");
  assert.deepEqual(buildAiEvents([aInput, bInput, englishOriginal]).events.length, 1);
  const noComparison = toRawEventItem(bInput);
  assert.equal(noComparison.comparisonLanguage, "other");
  assert.equal(buildAiEvents([noComparison, toRawEventItem(englishOriginal)]).events.length, 0);
});

test("英文译题可以参与匹配，高度相似只标 possibleMirror", () => {
  const a = toRawEventItem(item("a", "OpenAI launches Voyager for coding", "openai.com"));
  const translated = item("b", "ignored", "qbitai.com", "2026-12-21");
  translated.t = "OpenAI 发布 Voyager 编程工具";
  translated.tEn = "OpenAI launches Voyager for coding";
  const b = toRawEventItem(translated);
  const result = buildAiEvents([a, b]);
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].possibleMirror, true);
  assert.equal(b.comparisonKind, "translation");
  assert.equal(result.events[0].sources.some((source) => source.originalTitle === translated.t), true);
});

test("追加较新成员不改变 seed 事件 ID，出版方数按 hostname 计算", () => {
  const a = toRawEventItem(item("a", "OpenAI launches Voyager for coding", "www.openai.com"));
  const b = toRawEventItem(item("b", "OpenAI launches Voyager for developers", "qbitai.com", "2026-12-21"));
  const c = toRawEventItem(item("c", "OpenAI launches Voyager for teams", "deepmind.google", "2026-12-22"));
  assert.equal(buildAiEvents([a]).events.length, 0);
  const first = buildAiEvents([a, b]).events[0];
  const second = buildAiEvents([a, b, c]).events[0];
  const expectedId = `evt-${createHash("sha1").update(a.canonicalId).digest("hex").slice(0, 12)}`;
  assert.equal(first.id, expectedId);
  assert.equal(second.id, expectedId);
  assert.equal(second.publisherCount, 3);
  assert.equal(second.firstSeen, "2026-12-20");
  assert.equal(second.lastSeen, "2026-12-22");
  assert.equal(second.possibleMirror, false);
});

test("同一 canonical 来源跨期重复收录只产生一个事件并保留首末收录", () => {
  const result = buildAiEvents([
    ...eventPair("repeat", "2026-12-06"),
    ...eventPair("repeat", "2026-12-07"),
  ]);
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].firstSeen, "2026-12-06");
  assert.equal(result.events[0].lastSeen, "2026-12-07");
  assert.equal(result.events[0].sources.length, 2);
  assert.equal(new Set(result.events[0].sources.map((source) => source.canonicalId)).size, 2);
  assert.ok(result.events[0].sources.every((source) => source.discoveredAt === "2026-12-07"));
});

test("A/B 跨期重复后新增 C 不产生同 ID 的拆分事件", () => {
  const initial = eventPair("grow", "2026-12-20");
  const repeated = eventPair("grow", "2026-12-21");
  const c = item("grow-c", "OpenAI grow sharedgrow gammagrow", "c-grow.example.com", "2026-12-21");
  const first = buildAiEvents(initial).events[0];
  const result = buildAiEvents([...initial, ...repeated, c]);
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].id, first.id);
  assert.equal(result.events[0].publisherCount, 3);
  assert.equal(result.events[0].sources.length, 3);
  assert.equal(new Set(result.events[0].sources.map((source) => source.canonicalId)).size, 3);
  assert.equal(result.events[0].lastSeen, "2026-12-21");
});

test("A/B 成组后仅 A 再收录也推进 lastSeen 并更新 A 代表记录", () => {
  const initial = eventPair("solo-repeat", "2026-12-20");
  const repeatedA = { ...initial[0], d: "2026-12-24", score: initial[0].score - 1 };
  const first = buildAiEvents(initial).events[0];
  const result = buildAiEvents([...initial, repeatedA]);
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].id, first.id);
  assert.equal(result.events[0].firstSeen, "2026-12-20");
  assert.equal(result.events[0].lastSeen, "2026-12-24");
  assert.equal(
    result.events[0].sources.find((source) => source.canonicalId === initial[0].id)?.discoveredAt,
    "2026-12-24",
  );
  assert.equal(
    result.events[0].sources.find((source) => source.canonicalId === initial[1].id)?.discoveredAt,
    "2026-12-20",
  );
});

test("代表条目固定按分数、收录日期、canonical ID 决胜", () => {
  const inputs = [
    item("a", "OpenAI launches Voyager coding atlas", "a.example.com", "2026-12-20"),
    item("b", "OpenAI launches Voyager coding browser", "b.example.com", "2026-12-20"),
    item("c", "OpenAI launches Voyager coding canvas", "c.example.com", "2026-12-22"),
    item("d", "OpenAI launches Voyager coding delta", "d.example.com", "2026-12-22"),
  ];
  inputs[0].id = "https://canonical.test/z";
  inputs[1].id = "https://canonical.test/b";
  inputs[2].id = "https://canonical.test/c";
  inputs[3].id = "https://canonical.test/a";
  inputs[1].score = 90;
  inputs[2].score = 90;
  inputs[3].score = 90;
  const result = buildAiEvents(inputs);
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].originalTitle, inputs[3].t);
  assert.equal(result.events[0].translatedTitle, inputs[3].tEn);
});

test("候选只接受 72 小时内的成员", () => {
  const a = item("a", "OpenAI launches Voyager for coding", "openai.com", "2026-12-20");
  const within = item("b", "OpenAI launches Voyager for developers", "qbitai.com", "2026-12-23");
  const outside = item("c", "OpenAI launches Voyager for teams", "anthropic.com", "2026-12-24");
  assert.equal(buildAiEvents([a, within]).events.length, 1);
  assert.deepEqual(buildAiEvents([a, outside]).events, []);
});

test("共享实义 token 少于两个或 Jaccard 过低时不匹配", () => {
  const oneShared = item("a", "OpenAI launches Voyager coding", "openai.com");
  const noOverlap = item("b", "OpenAI launches safety research", "qbitai.com");
  assert.deepEqual(buildAiEvents([oneShared, noOverlap]).events, []);

  const lowJaccard = item(
    "c",
    "OpenAI alpha beta one two three four five six seven",
    "anthropic.com",
  );
  const other = item(
    "d",
    "OpenAI alpha beta eight nine ten eleven twelve thirteen fourteen fifteen",
    "deepmind.google",
  );
  assert.deepEqual(buildAiEvents([lowJaccard, other]).events, []);
});

test("30 天窗口以全体原始条目的最新收录日为基准并保留边界", () => {
  const latest = item("latest", "Latest unrelated original title", "latest.example.com", "2026-12-20");
  const result = buildAiEvents([
    ...eventPair("expired", "2026-11-19"),
    ...eventPair("boundary", "2026-11-20"),
    latest,
  ]);
  assert.equal(result.meta.latestDiscoveredAt, "2026-12-20");
  assert.equal(result.meta.windowDays, 30);
  assert.equal(result.events.length, 1);
  assert.equal(
    result.events[0].sources.some((source) => source.canonicalId.includes("boundary")),
    true,
  );
  assert.deepEqual(buildAiEvents([]), {
    version: 1,
    meta: { latestDiscoveredAt: "", windowDays: 30, eventCount: 0 },
    events: [],
  });
});

test("单组最多 12 条且每个事件最多展示 6 个来源", () => {
  const inputs = Array.from({ length: 13 }, (_, index) => {
    const suffix = String(index).padStart(2, "0");
    const entry = item(`source-${suffix}`, "OpenAI launches Voyager for coding", `p${suffix}.example.com`);
    entry.id = `https://canonical.test/${suffix}`;
    return entry;
  });
  const result = buildAiEvents(inputs);
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].publisherCount, 12);
  assert.equal(result.events[0].sources.length, 6);
});

test("最多 30 个事件，同分时按最近收录日和事件 ID 确定性排序", () => {
  const inputs = Array.from({ length: 31 }, (_, index) => eventPair(`story${index}`, "2026-12-20")).flat();
  const first = buildAiEvents(inputs);
  const second = buildAiEvents([...inputs].reverse());
  assert.equal(first.events.length, 30);
  assert.equal(first.meta.eventCount, 30);
  assert.deepEqual(first, second);
  const ids = first.events.map((event) => event.id);
  assert.deepEqual(ids, [...ids].sort());
});

test("生成 JSON 通过统一 availability 发布，空事件仍拒绝构建", async () => {
  const [{ aiEvents }, registry, section] = await Promise.all([
    import("../src/lib/ai-events"),
    read("src/lib/ai-section-items.ts"),
    import("../src/lib/ai-section-items"),
  ]);
  const document = JSON.parse(await read("src/data/ai-events.json"));
  assert.equal(document.version, 1);
  assert.equal(document.meta.windowDays, 30);
  assert.equal(document.meta.eventCount, document.events.length);
  assert.equal(aiEvents.length, document.events.length);
  assert.equal(section.aiResourceAvailability.events, aiEvents.length > 0);
  assert.match(registry, /events:\s*aiEvents/);
  assert.doesNotMatch(registry, /events:\s*\[\]/);
  assert.equal(section.availabilityFor({ models: [], offers: [], events: [] }).events, false);
  assert.throws(
    () => section.assertAiResource("events", { models: false, free: false, events: false }),
    /AI resource unavailable: events/,
  );

  for (const event of aiEvents) {
    assert.match(event.id, /^evt-[a-f0-9]{12}$/);
    assert.ok(event.originalTitle);
    assert.ok(event.firstSeen <= event.lastSeen);
    assert.ok(event.publisherCount >= 2);
    assert.ok(event.sources.length >= 2 && event.sources.length <= 6);
    assert.equal(typeof event.possibleMirror, "boolean");
    assert.equal("publishedAt" in event, false);
    for (const source of event.sources) {
      assert.equal(source.publisher, publisherOf(source.url));
      assert.match(source.discoveredAt, /^\d{4}-\d{2}-\d{2}$/);
      assert.equal("publishedAt" in source, false);
    }
  }
  assert.equal(new Set(aiEvents.map((event) => event.id)).size, aiEvents.length, "生成事件 ID 必须唯一");
  for (const event of aiEvents) {
    assert.equal(new Set(event.sources.map((source) => source.canonicalId)).size, event.sources.length);
  }
  const jointStatement = aiEvents.find((event) => event.id === "evt-819f28e69b8a");
  assert.ok(jointStatement, "联合声明事件必须保留");
  assert.equal(jointStatement.firstSeen, "2026-12-06");
  assert.equal(jointStatement.lastSeen, "2026-12-17");
  const anthropicSource = jointStatement.sources.find((source) => source.publisher === "anthropic.com");
  assert.ok(anthropicSource);
  assert.equal(anthropicSource.discoveredAt, "2026-12-17");
  if (aiEvents.length === 0) {
    assert.throws(() => section.assertAiResource("events"), /AI resource unavailable: events/);
  } else {
    assert.doesNotThrow(() => section.assertAiResource("events"));
    assert.equal(section.availableAiSectionItems().some((entry) => entry.resource === "events"), true);
  }
});

test("事件组件明确收录日期、非独立求证与非热度，并展示镜像提示", async () => {
  const source = await read("src/components/AiEventList.astro");
  for (const token of [
    "originalTitle", "translatedTitle", "topic", "entities", "firstSeen", "lastSeen",
    "publisherCount", "sources", "possibleMirror", "discoveredAt",
    "首次收录", "最近收录", "First discovered", "Last discovered",
    "不是独立求证", "全网热度", "not independent verification", "sitewide popularity",
    "标题高度相似，可能同步稿", "Highly similar titles; possibly syndicated",
  ]) {
    assert.ok(source.includes(token), `事件组件缺少 ${token}`);
  }
  assert.doesNotMatch(stripComments(source), /publishedAt|发布时间|published at/i);
  assert.match(source, /target="_blank"/);
  assert.match(source, /rel="noopener noreferrer"/);
  assert.match(source, /:focus-visible/);
});

test("中英 wrapper 使用同一组件、BaseLayout 和资源断言", async () => {
  for (const [path, lang] of [
    ["src/pages/ai/events.astro", "zh"],
    ["src/pages/en/ai/events.astro", "en"],
  ] as const) {
    const source = await read(path);
    assert.match(source, /assertAiResource\("events"\)/);
    assert.match(source, /BaseLayout/);
    assert.match(source, new RegExp(`const lang = "${lang}"`));
    assert.match(source, /<AiEventList lang=\{lang\} \/>/);
    assert.match(source, /title=/);
    assert.match(source, /description=/);
  }
});
