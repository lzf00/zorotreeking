import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { stripComments } from "./lib/source-text";

import { buildAiIndexArtifacts } from "../scripts/build-ai-index.ts";
import {
  FEED_PAGE_SIZE,
  feedQueryString,
  filterFeedItems,
  normalizeFeedQuery,
  parseFeedIndex,
  type FeedRecord,
} from "../src/lib/ai-feed-search.ts";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const localizedPages = (path: string) => [`src/pages/ai/${path}`, `src/pages/en/ai/${path}`];
const canonicalById = (archive: { topics: Record<string, Array<Record<string, any>>> }) => {
  const best = new Map<string, Record<string, any>>();
  for (const item of Object.values(archive.topics).flat()) {
    const previous = best.get(item.id);
    if (!previous || item.score > previous.score || (item.score === previous.score && item.d > previous.d)) {
      best.set(item.id, item);
    }
  }
  return best;
};

const items: FeedRecord[] = [
  {
    id: "https://a",
    title: "Agent tooling",
    titleEn: "Agent tooling",
    url: "https://a",
    source: "arxiv",
    date: "2026-12-31",
    topic: "agents",
    topics: ["agents"],
    topicLabels: ["Agent 与工具", "Agents & Tools"],
    score: 80,
    band: "must",
    digest: "2026-12-31",
    entities: ["openai"],
  },
  {
    id: "https://b",
    title: "视觉基准",
    titleEn: "Vision benchmark",
    summary: "Existing source summary",
    url: "https://b",
    source: "qbitai",
    date: "2026-12-30",
    topic: "evaluation",
    topics: ["evaluation"],
    score: 60,
    band: "worth",
    digest: "2026-12-30",
    entities: ["anthropic"],
  },
  {
    id: "https://shared",
    title: "Cross-topic paper",
    titleEn: "Cross-topic paper",
    url: "https://shared",
    source: "hf-blog",
    date: "2026-12-29",
    topic: "agents",
    topics: ["agents", "foundation"],
    score: 75,
    band: "must",
    digest: "2026-12-29",
    entities: ["openai"],
  },
];

test("FeedQuery normalizes URL input and serializes in a stable order", () => {
  const query = normalizeFeedQuery(new URLSearchParams("q=%20agent%20&topic=agents&source=arxiv&unread=1"));
  assert.deepEqual(query, { q: "agent", topic: "agents", source: "arxiv", unreadOnly: true });
  assert.equal(feedQueryString(query), "q=agent&topic=agents&source=arxiv&unread=1");
  assert.deepEqual(normalizeFeedQuery(new URLSearchParams("topic=unknown&source=unknown")), {
    q: "",
    topic: "",
    source: "unknown",
    unreadOnly: false,
  });
  assert.equal(normalizeFeedQuery(new URLSearchParams(`q=${"x".repeat(140)}`)).q.length, 120);
  assert.equal(feedQueryString({ q: "", topic: "", source: "", unreadOnly: false }), "");
});

test("query, topic, source and entity scope combine with AND without mutating input", () => {
  const query = normalizeFeedQuery(new URLSearchParams("q=agent&topic=agents&source=arxiv"));
  assert.deepEqual(filterFeedItems(items, query, new Set()).map((item) => item.id), ["https://a"]);
  assert.deepEqual(filterFeedItems(items, query, new Set(), { entity: "openai" }).map((item) => item.id), ["https://a"]);
  assert.deepEqual(filterFeedItems(items, query, new Set(), { entity: "anthropic" }), []);
  assert.deepEqual(filterFeedItems(items, { q: "Agent 与工具", topic: "", source: "", unreadOnly: false }, new Set()).map((item) => item.id), ["https://a"]);
  assert.deepEqual(filterFeedItems(items, { q: "Agents & Tools", topic: "", source: "", unreadOnly: false }, new Set()).map((item) => item.id), ["https://a"]);
  assert.deepEqual(
    filterFeedItems(items, { q: "", topic: "foundation", source: "", unreadOnly: false }, new Set()).map((item) => item.id),
    ["https://shared"],
    "固定 topic 必须覆盖同一 canonical ID 的全部主题成员关系",
  );
  assert.equal(filterFeedItems(items, { ...query, q: "existing summary" }, new Set()).length, 0);
  assert.equal(filterFeedItems(items, { q: "vision", topic: "", source: "" , unreadOnly: false }, new Set()).length, 1);
  assert.equal(filterFeedItems(items, { q: "source summary", topic: "evaluation", source: "qbitai", unreadOnly: false }, new Set()).length, 1);
  assert.equal(filterFeedItems(items, { q: "source summary", topic: "agents", source: "qbitai", unreadOnly: false }, new Set()).length, 0);
  assert.equal(items[0]?.title, "Agent tooling", "筛选不得修改真实记录");
});

test("unread filtering accepts a read-id set without owning a read store", () => {
  const query = normalizeFeedQuery(new URLSearchParams("q=agent&topic=agents&source=arxiv"));
  assert.equal(filterFeedItems(items, query, new Set(["https://a"])).length, 1);
  assert.equal(filterFeedItems(items, { ...query, unreadOnly: true }, new Set(["https://a"])).length, 0);
});

test("feed index parser accepts only version 1 records with safe transport shapes", () => {
  assert.deepEqual(parseFeedIndex({ version: 1, items }), items);
  assert.equal(FEED_PAGE_SIZE, 48);
  for (const invalid of [
    null,
    { version: 2, items },
    { version: 1, items: [{ ...items[0], url: "javascript:alert(1)" }] },
    { version: 1, items: [{ ...items[0], score: Number.NaN }] },
    { version: 1, items: [{ ...items[0], entities: [3] }] },
    { version: 1, items: [{ ...items[0], id: "" }] },
    { version: 1, items: [{ ...items[0], id: "javascript:alert(1)" }] },
    { version: 1, items: [{ ...items[0], title: " " }] },
    { version: 1, items: [{ ...items[0], source: "" }] },
  ]) {
    assert.throws(() => parseFeedIndex(invalid));
  }
});

function digestFixture(date: string, url: string, title: string): string {
  return [
    "---",
    "lang: zh",
    `date: ${date}`,
    "---",
    "",
    `## <a href="${url}" target="_blank" rel="noopener">${title}</a>`,
    "",
    '<div hidden data-summary-kind="llm" data-source-excerpt="Evidence"></div>',
    "",
    "这是包含 benchmark、代码与数据集的中文摘要。",
    "",
  ].join("\n");
}

test("builder emits a deterministic canonical feed artifact without inventing summaries", () => {
  const inputs = [
    { file: "digest-2026-12-30.zh.mdx", zh: digestFixture("2026-12-30", "https://arxiv.org/abs/2612.00001", "Benchmark with code") },
    { file: "digest-2026-12-31.zh.mdx", zh: digestFixture("2026-12-31", "https://openai.com/index/agents", "Building agent tools with OpenAI"), en: digestFixture("2026-12-31", "https://openai.com/index/agents", "Building agent tools with OpenAI") },
  ];
  const first = buildAiIndexArtifacts(inputs);
  const second = buildAiIndexArtifacts([...inputs].reverse());
  assert.equal(second.feed, first.feed);
  assert.equal(second.feedEn, first.feedEn);
  const feed = JSON.parse(first.feed) as { version: number; items: FeedRecord[]; generatedAt?: string };
  const archive = JSON.parse(first.archive) as { topics: Record<string, Array<Record<string, unknown>>> };
  const canonical = canonicalById(archive);
  assert.equal(feed.version, 1);
  assert.equal("generatedAt" in feed, false);
  assert.equal(feed.items.length, canonical.size);
  assert.equal(new Set(feed.items.map((item) => item.id)).size, feed.items.length);
  for (const record of feed.items) {
    const source = canonical.get(record.id) as Record<string, any>;
    assert.equal(record.title, source.t);
    assert.equal(record.titleEn, source.tEn);
    assert.equal(record.url, source.u);
    assert.equal(record.source, source.s);
    assert.equal(record.date, source.d);
    assert.equal(record.digest, source.d);
    assert.equal(record.topic, source.topic);
    assert.equal(record.score, source.score);
    assert.equal(record.band, source.band);
    for (const entity of source.e) assert.ok(record.entities?.includes(entity));
    assert.equal(record.summary, "这是包含 benchmark、代码与数据集的中文摘要。", "必须保留日报已有摘要");
    assert.equal("summaryEn" in record, false, "没有英文摘要时不能编造");
  }
});

test("feed index keeps real summaries as bounded search excerpts", () => {
  const longSummary = "检索".repeat(500);
  const source = digestFixture("2026-12-31", "https://openai.com/index/agents", "Building agent tools").replace("这是包含 benchmark、代码与数据集的中文摘要。", longSummary);
  const { feed } = buildAiIndexArtifacts([{ file: "digest-2026-12-31.zh.mdx", zh: source }]);
  const [record] = JSON.parse(feed).items as FeedRecord[];
  assert.ok(record.summary && record.summary.length <= 301, "索引摘要必须有界");
  assert.match(record.summary ?? "", /…$/);
});

test("feed indexes split summaries by language without changing canonical ids", async () => {
  const [zh, en] = await Promise.all([
    read("public/ai/feed-index.json"),
    read("public/ai/feed-index.en.json"),
  ]);
  const zhItems = (JSON.parse(zh) as { items: FeedRecord[] }).items;
  const enItems = (JSON.parse(en) as { items: FeedRecord[] }).items;
  assert.deepEqual(zhItems.map((item) => item.id), enItems.map((item) => item.id));
  assert.ok(zhItems.every((item) => item.summaryEn === undefined));
  assert.ok(enItems.every((item) => item.summary === undefined));
  assert.ok(zhItems.some((item) => item.summary));
  assert.ok(enItems.some((item) => item.summaryEn));
});

test("generated public feed index exactly mirrors canonical archive data", async () => {
  const [rawFeed, rawArchive] = await Promise.all([
    read("public/ai/feed-index.json"),
    read("src/data/ai-archive.json"),
  ]);
  assert.doesNotMatch(rawFeed, /"generatedAt"/);
  const feed = JSON.parse(rawFeed) as { version: number; items: FeedRecord[] };
  const archive = JSON.parse(rawArchive) as { topics: Record<string, Array<Record<string, any>>> };
  const canonical = canonicalById(archive);
  assert.equal(feed.version, 1);
  assert.equal(feed.items.length, canonical.size);
  assert.equal(new Set(feed.items.map((item) => item.id)).size, feed.items.length);
  assert.deepEqual(parseFeedIndex(feed), feed.items);
  for (const record of feed.items) {
    const source = canonical.get(record.id);
    assert.ok(source, `feed 中出现归档没有的 ${record.id}`);
    assert.equal(record.title, source.t);
    assert.equal(record.titleEn, source.tEn);
    assert.equal(record.url, source.u);
    assert.match(record.url, /^https?:\/\//);
    assert.equal(record.source, source.s);
    assert.equal(record.date, source.d);
    assert.equal(record.digest, source.d);
    assert.equal(record.topic, source.topic);
    assert.equal(record.score, source.score);
    assert.equal(record.band, source.band);
    for (const entity of source.e) assert.ok(record.entities?.includes(entity));
  }
});

test("feed scope memberships cover every SSR topic and entity archive item", async () => {
  const [rawFeed, rawArchive] = await Promise.all([
    read("public/ai/feed-index.json"),
    read("src/data/ai-archive.json"),
  ]);
  const feed = JSON.parse(rawFeed) as { items: Array<FeedRecord & { topics: string[] }> };
  const archive = JSON.parse(rawArchive) as {
    topics: Record<string, Array<{ id: string }>>;
    entities: Record<string, Array<{ id: string }>>;
  };
  const byId = new Map(feed.items.map((item) => [item.id, item]));
  for (const [scope, records] of Object.entries(archive.topics)) {
    for (const record of records) assert.ok(byId.get(record.id)?.topics.includes(scope), `${scope} 漏了 ${record.id}`);
  }
  for (const [scope, records] of Object.entries(archive.entities)) {
    for (const record of records) assert.ok(byId.get(record.id)?.entities?.includes(scope), `${scope} 漏了 ${record.id}`);
  }
});

test("filter bar has real localized topics/sources and progressive dialog controls", async () => {
  const component = await read("src/components/AiFilterBar.astro");
  assert.match(component, /aiIndex\.topics/);
  assert.match(component, /archive\.topics/);
  assert.match(component, /data-ai-filter/);
  assert.match(component, /data-ai-filter-form[^>]*hidden/);
  assert.match(component, /type="search"/);
  assert.match(component, /data-ai-feed-search/);
  assert.match(component, /data-ai-feed-topic/);
  assert.match(component, /data-ai-feed-source/);
  assert.match(component, /type="checkbox"/);
  assert.match(component, /data-ai-feed-unread/);
  assert.match(component, /data-ai-filter-dialog/);
  assert.match(component, /data-ai-feed-status[^>]*role="status"[^>]*aria-live="polite"/);
  assert.match(component, /data-ai-feed-more[^>]*hidden/);
  assert.match(component, /data-ai-feed[^>]*data-ai-feed-results[^>]*hidden/);
  assert.match(component, /不是全文搜索|not full-text search/);
  assert.match(component, /检索模块加载失败/);
  assert.match(component, /loaded &&/);
  assert.match(component, /addEventListener\("input"/);
  assert.match(component, /stopImmediatePropagation/);
  assert.match(component, /addEventListener\("keydown",[\s\S]*?true\)/);
  assert.doesNotMatch(stripComments(component), /throw error/);
});

test("browser entrypoint lazily fetches once and keeps SSR on failure or reset", async () => {
  const source = await read("src/entrypoints/ai-feed.ts");
  assert.match(source, /querySelectorAll<HTMLElement>\("\[data-ai-feed\]\[data-ai-feed-results\]"\)/);
  assert.match(source, /async function loadFeedItems/);
  assert.match(source, /fetch\(indexUrl\)/);
  assert.match(source, /\/ai\/feed-index\.en\.json/);
  assert.match(source, /normalizeFeedQuery/);
  assert.match(source, /filterFeedItems/);
  assert.match(source, /history\.replaceState/);
  assert.match(source, /addEventListener\("popstate"/);
  assert.match(source, /FEED_PAGE_SIZE/);
  assert.match(source, /visibleCount \+= FEED_PAGE_SIZE/);
  assert.match(source, /createFeedItem/);
  assert.match(source, /document\.dispatchEvent\(new CustomEvent\("ai:feed-rendered"\)\)/);
  assert.match(source, /defaultContent\.hidden = false/);
  assert.match(source, /resultRoot\.hidden = true/);
  assert.match(source, /event\.key === "\/"/);
  assert.match(source, /event\.key === "Escape"/);
  assert.match(source, /showModal/);
  assert.match(source, /@\/lib\/ai-read-store/);
  assert.match(source, /loadReadIds/);
  assert.match(source, /markRead/);
  assert.match(source, /saveReadIds/);
  assert.doesNotMatch(stripComments(source), /IntersectionObserver/);
  for (const path of [
    "src/components/AiFeaturedPanel.astro",
    ...localizedPages("all/[...page].astro"),
    ...localizedPages("topic/[slug].astro"),
    ...localizedPages("entity/[slug].astro"),
  ]) {
    assert.doesNotMatch(await read(path), /feed-index\.json|<link[^>]*preload[^>]*feed-index/);
  }
});

test("dynamic feed DOM keeps canonical ids, SSR fields and bookmark hooks safe", async () => {
  const source = await read("src/lib/ai-feed-dom.ts");
  assert.match(source, /export function createFeedItem/);
  assert.match(source, /row\.dataset\.id = item\.id/);
  assert.match(source, /row\.dataset\.topic = item\.topic/);
  assert.match(source, /row\.dataset\.read = "false"/);
  assert.match(source, /ai-item-source/);
  assert.match(source, /ai-feed-title/);
  assert.match(source, /setAttribute\("data-ai-bookmark", ""\)/);
  assert.match(source, /link\.target = "_blank"/);
  assert.match(source, /link\.rel = "noopener noreferrer"/);
  assert.match(source, /textContent/);
  assert.doesNotMatch(stripComments(source), /innerHTML|outerHTML|insertAdjacentHTML/);
});

test("home, all, topic and entity routes mount the same progressive search in both languages", async () => {
  const paths = [
    "src/components/AiFeaturedPanel.astro",
    ...localizedPages("all/[...page].astro"),
    ...localizedPages("topic/[slug].astro"),
    ...localizedPages("entity/[slug].astro"),
  ];
  for (const path of paths) {
    const source = await read(path);
    assert.match(source, /import AiFilterBar from "@\/components\/AiFilterBar\.astro"/, path);
    assert.match(source, /<AiFilterBar/, path);
    assert.match(source, /data-ai-feed-workspace/, path);
    assert.match(source, /data-ai-feed-default/, path);
  }
  for (const path of localizedPages("topic/[slug].astro")) {
    assert.match(await read(path), /<AiFilterBar lang=\{lang\} topic=\{meta\.slug\} \/>/);
  }
  for (const path of localizedPages("entity/[slug].astro")) {
    assert.match(await read(path), /<AiFilterBar lang=\{lang\} entity=\{meta\.slug\} \/>/);
  }
});

test("filter styles retain mobile dialog, desktop layout and hidden-state behavior", async () => {
  const css = await read("public/styles/ai-workspace.css");
  assert.match(css, /\.ai-workspace \.ai-filter-dialog/);
  assert.match(css, /\.ai-workspace \.ai-filter-form\[hidden\]/);
  assert.match(css, /\.ai-workspace \.ai-filter-results\[hidden\]/);
  assert.match(css, /\.ai-workspace \.ai-filter-open\[hidden\]/);
  assert.match(css, /@media \(max-width: 699px\)[\s\S]*?\.ai-filter-bar--modal \.ai-filter-dialog/);
  assert.match(css, /@media \(min-width: 700px\)[\s\S]*?\.ai-filter-form/);
});

test("read titles and summaries use semantic colors instead of low-contrast opacity", async () => {
  const css = await read("public/styles/ai-workspace.css");
  const readRule = css.match(/\.ai-workspace \.ai-feed-item\[data-read="true"\][\s\S]*?\{[^}]*\}/)?.[0] ?? "";
  assert.ok(readRule);
  assert.doesNotMatch(readRule, /opacity:\s*0\.58/);
  assert.match(readRule, /color:\s*var\(--ai-muted\)/);
  assert.match(readRule, /font-weight:/);
});

test("search input debounces for 150ms and reset cancels the pending timer", async () => {
  const source = await read("src/entrypoints/ai-feed.ts");
  assert.match(source, /150/);
  assert.match(source, /setTimeout/);
  assert.match(source, /clearTimeout/);
  const reset = source.match(/form\.addEventListener\("reset"[\s\S]*?\}\)/)?.[0] ?? "";
  assert.match(reset, /clearTimeout|cancelSearch/);
});
