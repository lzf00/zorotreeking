import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { buildAiIndexArtifacts, parseDigestMdx, type IndexItem } from "../scripts/build-ai-index";
import { renderDigestSummary } from "../scripts/digest-fetch";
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

const sameStoryCases = [
  ["voyager", "OpenAI launches Voyager coding assistant", "OpenAI unveils Voyager coding assistant"],
  ["atlas", "OpenAI releases Atlas browser for developers", "OpenAI introduces Atlas browser for developers"],
  ["cipher", "OpenAI publishes Cipher safety evaluation", "OpenAI shares Cipher safety evaluation"],
  ["harbor", "OpenAI opens Harbor robotics laboratory", "OpenAI launches Harbor robotics laboratory"],
  ["prism", "OpenAI announces Prism video model", "OpenAI reveals Prism video model"],
  ["orbit", "OpenAI expands Orbit enterprise search", "OpenAI updates Orbit enterprise search"],
  ["relay", "OpenAI ships Relay developer tools", "OpenAI releases Relay developer tools"],
  ["sable", "OpenAI tests Sable reasoning benchmark", "OpenAI publishes Sable reasoning benchmark"],
  ["ember", "OpenAI launches Ember education grants", "OpenAI announces Ember education grants"],
  ["lattice", "OpenAI builds Lattice training infrastructure", "OpenAI unveils Lattice training infrastructure"],
  ["mosaic", "OpenAI releases Mosaic multimodal dataset", "OpenAI publishes Mosaic multimodal dataset"],
  ["summit", "OpenAI hosts Summit policy workshop", "OpenAI holds Summit policy workshop"],
  ["tempo", "OpenAI improves Tempo music generation", "OpenAI updates Tempo music generation"],
  ["vector", "OpenAI adds Vector retrieval API", "OpenAI launches Vector retrieval API"],
  ["willow", "OpenAI opens Willow research fellowship", "OpenAI announces Willow research fellowship"],
  ["zephyr", "OpenAI releases Zephyr speech model", "OpenAI introduces Zephyr speech model"],
  ["quartz", "OpenAI launches Quartz science initiative", "OpenAI starts Quartz science initiative"],
  ["nebula", "OpenAI previews Nebula coding benchmark", "OpenAI reveals Nebula coding benchmark"],
  ["cobalt", "OpenAI publishes Cobalt security standard", "OpenAI shares Cobalt security standard"],
  ["meadow", "OpenAI expands Meadow climate research", "OpenAI announces Meadow climate research"],
] as const;

const differentStoryCases = [
  ["coding-vs-policy", "OpenAI launches Voyager coding assistant", "OpenAI publishes usage policy update"],
  ["browser-vs-grant", "OpenAI releases Atlas browser", "OpenAI announces education research grants"],
  ["music-vs-security", "OpenAI updates Tempo music generation", "OpenAI publishes Cobalt security standard"],
  ["speech-vs-search", "OpenAI releases Zephyr speech model", "OpenAI expands Orbit enterprise search"],
  ["video-vs-robotics", "OpenAI announces Prism video model", "OpenAI opens Harbor robotics laboratory"],
  ["dataset-vs-workshop", "OpenAI releases Mosaic multimodal dataset", "OpenAI hosts Summit policy workshop"],
  ["climate-vs-training", "OpenAI expands Meadow climate research", "OpenAI builds Lattice training infrastructure"],
  ["fellowship-vs-api", "OpenAI opens Willow research fellowship", "OpenAI adds Vector retrieval API"],
  ["reasoning-vs-developer", "OpenAI tests Sable reasoning benchmark", "OpenAI ships Relay developer tools"],
  ["science-vs-speech", "OpenAI launches Quartz science initiative", "OpenAI releases Zephyr speech model"],
  ["policy-vs-video", "OpenAI publishes usage policy update", "OpenAI announces Prism video model"],
  ["security-vs-music", "OpenAI publishes Cipher safety evaluation", "OpenAI improves Tempo music generation"],
  ["robotics-vs-coding", "OpenAI opens Harbor robotics laboratory", "OpenAI previews Nebula coding benchmark"],
  ["grants-vs-dataset", "OpenAI launches Ember education grants", "OpenAI releases Mosaic multimodal dataset"],
  ["search-vs-speech", "OpenAI expands Orbit enterprise search", "OpenAI previews Zephyr speech capabilities"],
] as const;

const fixtureItem = (id: string, title: string, publisher: string, date = "2026-12-20"): IndexItem =>
  item(id, title, publisher, date);

const specialNegativeCases: IndexItem[][] = [
  (() => {
    const a = fixtureItem("same-host-a", "OpenAI launches Voyager coding assistant", "openai.com");
    const b = fixtureItem("same-host-b", "OpenAI launches Voyager coding assistant", "www.openai.com");
    return [a, b];
  })(),
  (() => {
    const a = fixtureItem("canonical-a", "OpenAI launches Voyager coding assistant", "openai.com");
    const b = fixtureItem("canonical-b", "OpenAI launches Voyager coding assistant", "qbitai.com");
    b.id = a.id;
    return [a, b];
  })(),
  (() => {
    const a = fixtureItem("translations-a", "OpenAI 发布 Voyager 编程助手", "openai.com");
    const b = fixtureItem("translations-b", "OpenAI 推出 Voyager 编程助手", "qbitai.com");
    a.tEn = "OpenAI launches Voyager coding assistant";
    b.tEn = "OpenAI launches Voyager coding assistant";
    return [a, b];
  })(),
  (() => {
    const a = fixtureItem("window-a", "OpenAI launches Voyager coding assistant", "openai.com", "2026-12-20");
    const b = fixtureItem("window-b", "OpenAI launches Voyager coding assistant", "qbitai.com", "2026-12-24");
    return [a, b];
  })(),
  (() => {
    const a = fixtureItem("language-a", "OpenAI 发布 Voyager 编程助手", "openai.com");
    const b = fixtureItem("language-b", "OpenAI 推出 Voyager 编程助手", "qbitai.com");
    return [a, b];
  })(),
];

const EVENT_PAIR_FIXTURE = {
  version: 1,
  cases: [
    ...sameStoryCases.map(([id, aTitle, bTitle], index) => ({
      id,
      expected: true,
      items: [
        fixtureItem(`${id}-a`, aTitle, `a-${index}.example.com`),
        fixtureItem(`${id}-b`, bTitle, `b-${index}.example.com`, "2026-12-21"),
      ],
    })),
    ...differentStoryCases.map(([id, aTitle, bTitle], index) => ({
      id,
      expected: false,
      items: [
        fixtureItem(`${id}-a`, aTitle, `c-${index}.example.com`),
        fixtureItem(`${id}-b`, bTitle, `d-${index}.example.com`),
      ],
    })),
    ...specialNegativeCases.map((items, index) => ({
      id: `special-negative-${index + 1}`,
      expected: false,
      items,
    })),
  ],
};

function evaluatePairwiseFixture() {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  for (const fixtureCase of EVENT_PAIR_FIXTURE.cases) {
    const predicted = buildAiEvents(fixtureCase.items).events.length === 1;
    if (predicted && fixtureCase.expected) tp += 1;
    else if (predicted) fp += 1;
    else if (fixtureCase.expected) fn += 1;
    else tn += 1;
  }
  return {
    version: EVENT_PAIR_FIXTURE.version,
    cases: EVENT_PAIR_FIXTURE.cases.length,
    tp,
    fp,
    fn,
    tn,
    precision: tp / (tp + fp),
    recall: tp / (tp + fn),
  };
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

test("publishedAt 与来源时区仅在有证据时保存，绝不与 discoveredAt 互相倒填", () => {
  const input = {
    ...item("provenance", "OpenAI launches Voyager", "openai.com", "2026-12-20"),
    publishedAt: "2026-12-18",
    sourceTimeZone: "America/Los_Angeles",
  };
  const raw = toRawEventItem(input);
  assert.equal(raw.publishedAt, "2026-12-18");
  assert.equal(raw.sourceTimeZone, "America/Los_Angeles");
  assert.equal(raw.discoveredAt, "2026-12-20");

  const unknown = toRawEventItem(item("unknown", "OpenAI launches Voyager", "openai.com", "2026-12-21"));
  assert.equal(unknown.discoveredAt, "2026-12-21");
  assert.equal("publishedAt" in unknown, false);
  assert.equal("sourceTimeZone" in unknown, false);
});

test("MDX writer 将采集 provenance 透传到 IndexItem 与事件最新观测", () => {
  const digest = (
    date: string,
    url: string,
    title: string,
    publishedAt: string,
    sourceTimeZone: string,
  ) => [
    "---",
    `date: ${date}`,
    "---",
    "",
    `## <a href="${url}" target="_blank" rel="noopener">${title}</a>`,
    "",
    "*OpenAI*",
    "",
    ...renderDigestSummary(
      { text: "发布开发工具并公开技术细节。", summaryKind: "llm", excerpt: "Launch details" },
      { publishedAt, sourceTimeZone },
    ),
    '<FeedbackButtons slug="item:provenance" />',
  ].join("\n");
  const artifacts = buildAiIndexArtifacts([
    {
      file: "digest-2026-12-20.zh.mdx",
      zh: digest(
        "2026-12-20",
        "https://openai.com/voyager",
        "OpenAI launches Voyager coding assistant",
        "2026-12-18",
        "UTC",
      ),
    },
    {
      file: "digest-2026-12-21.zh.mdx",
      zh: digest(
        "2026-12-21",
        "https://qbitai.com/voyager",
        "OpenAI unveils Voyager coding assistant",
        "2026-12-20",
        "Asia/Shanghai",
      ),
    },
  ]);
  const archive = JSON.parse(artifacts.archive) as {
    weeklyObservations: IndexItem[];
  };
  const first = archive.weeklyObservations.find((entry) => entry.id === "https://openai.com/voyager");
  const second = archive.weeklyObservations.find((entry) => entry.id === "https://qbitai.com/voyager");
  assert.equal(first?.publishedAt, "2026-12-18");
  assert.equal(first?.sourceTimeZone, "UTC");
  assert.equal(first?.d, "2026-12-20");
  assert.equal(second?.publishedAt, "2026-12-20");
  assert.equal(second?.sourceTimeZone, "Asia/Shanghai");

  const events = JSON.parse(artifacts.events) as ReturnType<typeof buildAiEvents>;
  assert.equal(events.events.length, 1);
  assert.equal(events.events[0].latestObservation.discoveredAt, "2026-12-21");
  assert.equal(events.events[0].latestObservation.publishedAt, "2026-12-20");
  assert.equal(events.events[0].latestObservation.sourceTimeZone, "Asia/Shanghai");
  assert.equal(typeof events.events[0].bestScore, "number");

  const withoutProvenance = parseDigestMdx(digestFixtureWithoutProvenance()).items[0];
  assert.equal("publishedAt" in withoutProvenance, false);
  assert.equal("sourceTimeZone" in withoutProvenance, false);
});

function digestFixtureWithoutProvenance(): string {
  return [
    "---",
    "date: 2026-12-20",
    "---",
    "",
    '## <a href="https://openai.com/unknown">OpenAI unknown provenance</a>',
    "",
    ...renderDigestSummary({ text: "", summaryKind: "none", excerpt: "" }),
  ].join("\n");
}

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

test("40 个版本化难例报告 pairwise precision/recall，覆盖 hostname 非独立求证", () => {
  assert.equal(EVENT_PAIR_FIXTURE.cases.length, 40);
  assert.equal(new Set(EVENT_PAIR_FIXTURE.cases.map((fixtureCase) => fixtureCase.id)).size, 40);
  const metrics = evaluatePairwiseFixture();
  console.log(`[ai-events pairwise] ${JSON.stringify(metrics)}`);
  assert.ok(metrics.tp > 0 && metrics.tn > 0, "评测不能由单一类别构成");
  assert.ok(metrics.precision >= 0.9, `pairwise precision 过低: ${metrics.precision}`);
  assert.ok(metrics.recall >= 0.9, `pairwise recall 过低: ${metrics.recall}`);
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

test("latestObservation 保留最新原始观测，bestScore 独立保留历史最高分", () => {
  const best = {
    ...item("best", "OpenAI launches Voyager coding atlas", "a.example.com", "2026-12-20"),
    publishedAt: "2026-12-19",
    sourceTimeZone: "America/Los_Angeles",
    score: 95,
  };
  const peer = item("peer", "OpenAI launches Voyager coding browser", "b.example.com", "2026-12-20");
  const latest = {
    ...best,
    d: "2026-12-22",
    t: "OpenAI launches Voyager coding atlas update",
    score: 65,
    publishedAt: undefined,
    sourceTimeZone: undefined,
  };
  const event = buildAiEvents([best, peer, latest]).events[0];
  assert.equal(event.bestScore, 95);
  assert.equal(event.originalTitle, best.t);
  assert.equal(event.publishedAt, "2026-12-19");
  assert.equal(event.latestObservation.canonicalId, best.id);
  assert.equal(event.latestObservation.discoveredAt, "2026-12-22");
  assert.equal(event.latestObservation.score, 65);
  assert.equal(event.latestObservation.originalTitle, latest.t);
  assert.equal("publishedAt" in event.latestObservation, false);
  assert.equal("sourceTimeZone" in event.latestObservation, false);
  const source = event.sources.find((candidate) => candidate.canonicalId === best.id);
  assert.equal(source?.discoveredAt, "2026-12-22");
  assert.equal(source && "publishedAt" in source, false, "较旧观测的发布时间不得倒填到最新观测");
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

test("生成 JSON 通过统一 availability 发布，空事件隐藏导航、sitemap 与语言入口", async () => {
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
  const emptyAvailability = { models: true, free: true, events: false };
  const [{ getStaticSitemapPaths }, { hasAlternateLanguagePath }] = await Promise.all([
    import("../src/lib/sitemap"),
    import("../src/i18n/ui"),
  ]);
  assert.equal(section.availableAiSectionItems(emptyAvailability).some((entry) => entry.resource === "events"), false);
  assert.equal(getStaticSitemapPaths(emptyAvailability).some((path) => path.includes("/ai/events")), false);
  assert.equal(hasAlternateLanguagePath("/ai/events", emptyAvailability), false);
  assert.equal(hasAlternateLanguagePath("/en/ai/events", emptyAvailability), false);

  for (const event of aiEvents) {
    assert.match(event.id, /^evt-[a-f0-9]{12}$/);
    assert.ok(event.originalTitle);
    assert.ok(event.firstSeen <= event.lastSeen);
    assert.ok(event.publisherCount >= 2);
    assert.ok(event.sources.length >= 2 && event.sources.length <= 6);
    assert.equal(typeof event.possibleMirror, "boolean");
    for (const source of event.sources) {
      assert.equal(source.publisher, publisherOf(source.url));
      assert.match(source.discoveredAt, /^\d{4}-\d{2}-\d{2}$/);
      if (source.publishedAt) assert.match(source.publishedAt, /^\d{4}-\d{2}-\d{2}/);
    }
  }
  assert.equal(new Set(aiEvents.map((event) => event.id)).size, aiEvents.length, "生成事件 ID 必须唯一");
  for (const event of aiEvents) {
    assert.equal(new Set(event.sources.map((source) => source.canonicalId)).size, event.sources.length);
  }
  if (aiEvents.length === 0) {
    assert.equal(section.aiResourceAvailability.events, false);
  } else {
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
    "publishedAt", "sourceTimeZone", "发布日期", "Published", "来源时区", "Source time zone",
    "当前没有可发布的多来源事件", "No multi-source events are currently available",
    "不会制造占位事件", "No placeholder events are created",
  ]) {
    assert.ok(source.includes(token), `事件组件缺少 ${token}`);
  }
  assert.match(source, /target="_blank"/);
  assert.match(source, /rel="noopener noreferrer"/);
  assert.match(source, /:focus-visible/);
});

test("中英 wrapper 使用同一组件，空事件可构建且仅在有事件时索引", async () => {
  for (const [path, lang] of [
    ["src/pages/ai/events.astro", "zh"],
    ["src/pages/en/ai/events.astro", "en"],
  ] as const) {
    const source = await read(path);
    assert.doesNotMatch(stripComments(source), /assertAiResource\("events"\)/);
    assert.match(source, /BaseLayout/);
    assert.match(source, /noindex=\{!aiResourceAvailability\.events\}/);
    assert.match(source, new RegExp(`const lang = "${lang}"`));
    assert.match(source, /<AiEventList lang=\{lang\} \/>/);
    assert.match(source, /title=/);
    assert.match(source, /description=/);
  }
});

test("三处自动提交清单都包含 ai-events 产物", async () => {
  const { parse } = await import("yaml");
  const runs: string[] = [];
  for (const path of [".github/workflows/daily-digest.yml", ".github/workflows/weekly-roundup.yml"]) {
    const workflow = parse(await read(path));
    for (const job of Object.values(workflow.jobs) as { steps?: { run?: string }[] }[]) {
      for (const step of job.steps ?? []) {
        if (step.run?.includes("git add ")) runs.push(step.run);
      }
    }
  }
  assert.equal(runs.length, 3);
  for (const run of runs) assert.match(run, /src\/data\/ai-events\.json/);
});

test("rawSummary 不把空 Anthropic 条目后的节标题误标为 LLM 摘要", () => {
  const parsed = parseDigestMdx([
    "---",
    "date: 2026-12-20",
    "---",
    "# Anthropic News",
    "",
    '## <a href="https://anthropic.example/empty">Empty Anthropic item</a>',
    "",
    "*Anthropic*",
    "",
    "<FeedbackButtons />",
    "",
    "# Google DeepMind",
    "",
    '## <a href="https://deepmind.example/next">Next item</a>',
    "",
    "*Google DeepMind*",
    "",
    "真实摘要",
  ].join("\n"));
  assert.equal(parsed.items[0].summary, "");
  assert.equal(parsed.items[0].summaryKind, "none");
  assert.equal(parsed.items[1].summary, "真实摘要");
});

test("真实日报样例中的空 Anthropic 条目保持摘要未知", async () => {
  const parsed = parseDigestMdx(await read("src/content/ai/digest-2026-10-12.zh.mdx"));
  const empty = parsed.items.find((entry) => entry.title === "2026 Usage Policy update");
  assert.ok(empty, "真实回归样例必须存在");
  assert.equal(empty.summary, "");
  assert.equal(empty.summaryKind, "none");
});
