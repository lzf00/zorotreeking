import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

const localizedPages = (path: string) => [`src/pages/ai/${path}`, `src/pages/en/ai/${path}`];

test("home, all-items and topics share one feed item component", async () => {
  for (const path of ["src/components/AiFeaturedPanel.astro", "src/components/AiItemList.astro"]) {
    const source = await read(path);
    assert.match(source, /import AiFeedItem from "@\/components\/AiFeedItem\.astro"/);
    assert.match(source, /AiFeedTimeline/);
  }
  const timeline = await read("src/components/AiFeedTimeline.astro");
  assert.match(timeline, /import AiFeedItem from "@\/components\/AiFeedItem\.astro"/);

  for (const path of localizedPages("index.astro")) {
    const home = await read(path);
    assert.ok(home.indexOf("AiPageHeader") >= 0 && home.indexOf("AiPageHeader") < home.indexOf("AiFeaturedPanel"));
    assert.doesNotMatch(home, /三条学习路径|Three reading paths/);
    assert.doesNotMatch(home, /AiLearningPanel|PostCard|TagChip/);
  }
  assert.match(await read("src/pages/ai/topics.astro"), /三条学习路径/);
  assert.match(await read("src/pages/en/ai/topics.astro"), /Three reading paths/);
});

test("feed item keeps canonical id, language and bookmark contract", async () => {
  const item = await read("src/components/AiFeedItem.astro");
  assert.match(item, /data-id=\{item\.id\}/);
  assert.match(item, /data-topic=\{item\.topic\}/);
  assert.match(item, /data-read="false"/);
  assert.match(item, /AiBookmarkButton/);
  assert.match(item, /lang === "zh" \? item\.t : \(item\.tEn \?\? ""\)/);
  assert.match(item, /class="ai-feed-title"/);
  assert.match(item, /target="_blank"/);
  assert.match(item, /rel="noopener noreferrer"/);
  assert.match(item, /pathWithLang\(`\/ai\/digest-\$\{item\.d\}`, lang\)/);
  assert.match(item, /slice\(0, 180\)/, "卡片摘要必须服务端截断，索引全文仍用于检索");
});

test("feed item maps topic slugs to localized labels and featured filters empty English picks", async () => {
  const item = await read("src/components/AiFeedItem.astro");
  assert.match(item, /aiIndex\.topics/);
  assert.match(item, /topicLabel/);
  assert.match(item, /lang === "zh" \? topic\.zh : topic\.en/);
  const panel = await read("src/components/AiFeaturedPanel.astro");
  assert.match(panel, /const picks = .*\.filter\(/);
});

test("timeline groups filtered items by date and renders nothing for an empty list", async () => {
  const timeline = await read("src/components/AiFeedTimeline.astro");
  assert.match(timeline, /Map<string/);
  assert.match(timeline, /item\.d/);
  assert.match(timeline, /item\.tEn[\s\S]*trim\(\)/);
  assert.match(timeline, /groups\.length > 0/);
  assert.match(timeline, /class="ai-feed-timeline"/);
  assert.match(timeline, /class="ai-feed-day"/);

  const list = await read("src/components/AiItemList.astro");
  assert.match(list, /const usable = items\.filter/);
  assert.match(list, /const shown = usable\.slice\(0, limit\)/);
  assert.match(list, /usable\.length > shown\.length/);
  assert.match(list, /<AiFeedTimeline/);
});

test("featured homepage keeps real events first, then must-reads and compact editorial links", async () => {
  const panel = await read("src/components/AiFeaturedPanel.astro");
  const markup = panel.split("---").at(-1) ?? panel;
  const events = markup.indexOf("AiEventList");
  const picks = markup.indexOf("ai-featured-must");
  const compact = markup.indexOf("ai-compact-list");
  assert.ok(events >= 0 && picks > events && compact > picks, "事件、必读、紧凑入口顺序不正确");
  assert.match(panel, /aiEvents\.length > 0/);
  assert.match(panel, /<AiFeedTimeline/);
  assert.match(panel, /lightCover/);
  assert.match(panel, /class="ai-compact-thumb"/);
  assert.match(panel, /loading="lazy"/);
  assert.match(panel, /pathWithLang\("\/ai\/all", lang\)/);
});

test("homepage events use a compact summary while the full event page keeps evidence", async () => {
  const panel = await read("src/components/AiFeaturedPanel.astro");
  assert.match(panel, /<AiEventList lang=\{lang\} compact \/>/);
  const events = await read("src/components/AiEventList.astro");
  assert.match(events, /compact\?: boolean/);
  assert.match(events, /compact = false/);
  assert.match(events, /compact &&/);
  assert.match(events, /compact \? 2 : aiEvents\.length/);
  assert.match(events, /pathWithLang\("\/ai\/events", lang\)/);
  assert.match(events, /aiIndex\.topics/);
  assert.match(events, /eventTopicLabel/);
});

test("learning paths move above the existing topic directory in both languages", async () => {
  for (const path of localizedPages("topics.astro")) {
    const source = await read(path);
    assert.match(source, /AiPageHeader/);
    assert.match(source, /aiIndex\.paths/);
    assert.match(source, /class="ai-learning-paths"/);
    assert.ok(source.indexOf("ai-learning-paths") < source.indexOf("<AiTopicDirectory"));
    assert.match(source, /<AiTopicDirectory lang=\{lang\} \/>/);
  }
});

test("topic, entity and all-items routes retain the shared list and 48-item pagination", async () => {
  for (const path of [
    ...localizedPages("topic/[slug].astro"),
    ...localizedPages("entity/[slug].astro"),
    ...localizedPages("all/[...page].astro"),
  ]) {
    const source = await read(path);
    assert.match(source, /AiItemList/);
    if (path.includes("/all/")) assert.match(source, /pageSize:\s*48/);
    if (path.includes("/topic/") || path.includes("/entity/")) {
      assert.match(source, /limit=\{48\}/, `${path} 应与其他资讯页一样限制为48条`);
      assert.match(source, /AiItemList/);
    }
  }
});

test("digest archives use compact timelines with real optional thumbnails and retain pagination", async () => {
  for (const path of localizedPages("digest/[...page].astro")) {
    const source = await read(path);
    assert.match(source, /AiPageHeader/);
    assert.match(source, /class="ai-digest-timeline"/);
    assert.match(source, /class="ai-digest-thumb"/);
    assert.match(source, /coverThumbnail/);
    assert.match(source, /srcset=\{cover\.srcSet\}/);
    assert.match(source, /DIGEST_PAGE_SIZE/);
    assert.match(source, /page\.url\.prev/);
    assert.match(source, /page\.url\.next/);
    assert.doesNotMatch(source, /DigestArchiveGrid|FEATURED_COUNT/);
  }
});

test("desktop cards and mobile compact rows have distinct scoped CSS", async () => {
  const css = await read("public/styles/ai-workspace.css");
  assert.match(css, /\.ai-workspace \.ai-feed-item\s*\{/);
  assert.match(css, /\.ai-workspace \.ai-feed-card\s*\{/);
  assert.match(css, /\.ai-workspace \.ai-feed-rail\s*\{\s*display:\s*none/s);
  assert.match(css, /@media \(min-width: 700px\)[\s\S]*?\.ai-workspace \.ai-feed-item\s*\{[\s\S]*?display:\s*grid/);
  assert.match(css, /@media \(min-width: 700px\)[\s\S]*?\.ai-workspace \.ai-feed-card\s*\{[\s\S]*?border:\s*1px solid/);
  assert.match(css, /\.ai-workspace \.ai-feed-title\s*\{[\s\S]*?-webkit-line-clamp:\s*2/);
  assert.match(css, /\.ai-workspace \.ai-digest-thumb\s*\{[\s\S]*?object-fit:\s*cover/);
});

test("Task 3 mounts the shared filter bar on home, all, topic and entity pages", async () => {
  for (const path of [
    "src/components/AiFeaturedPanel.astro",
    ...localizedPages("all/[...page].astro"),
    ...localizedPages("topic/[slug].astro"),
    ...localizedPages("entity/[slug].astro"),
  ]) {
    assert.match(await read(path), /AiFilterBar/);
  }
});
