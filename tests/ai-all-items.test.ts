import assert from "node:assert/strict";
import test from "node:test";
import { canonicalUrl } from "../scripts/lib/digest-freshness.ts";
import { getAllAiItems, selectAllAiItems, type AiArchive, type ArchiveItem } from "../src/lib/ai-archive";

const item = (id: string, score: number, d: string, topic = "agents", tEn?: string): ArchiveItem => ({
  id, u: `${id}?utm=copy`, t: `标题-${id}`, tEn, s: "arxiv", topic, score, band: "ref", d, e: [],
});
const archive: AiArchive = {
  meta: { items: 4, entities: 0, minEntityMentions: 8 }, topicsMeta: [], entitiesMeta: [],
  topics: {
    agents: [item("https://example.com/a", 50, "2026-01-02", "agents", "A"), item("https://example.com/b", 90, "2026-01-03")],
    foundation: [item("https://example.com/a", 80, "2026-01-04", "foundation", "A newer"), item("https://example.com/c", 70, "2026-01-01", "foundation", "C")],
  },
  entities: { openai: [item("https://example.com/a", 99, "2026-01-05", "agents", "duplicate entity")] },
};

test("全部动态跨主题按 id 去重，保留高分/最新并忽略实体副本", () => {
  const all = selectAllAiItems(archive, "zh");
  assert.deepEqual(all.map((entry) => entry.id), ["https://example.com/a", "https://example.com/b", "https://example.com/c"]);
  assert.equal(all[0]?.score, 80);
  assert.equal(all[0]?.d, "2026-01-04");
});

test("英文只显示有英文标题的条目，原始收录与动态数分开", () => {
  const all = selectAllAiItems(archive, "en");
  assert.deepEqual(all.map((entry) => entry.id), ["https://example.com/a", "https://example.com/c"]);
  assert.notEqual(all.length, archive.meta.items);
});

test("英文在归并后过滤，不用低分翻译副本替换高分无英文标题的记录", () => {
  const source: AiArchive = {
    ...archive,
    topics: {
      agents: [item("https://example.com/a", 90, "2026-01-03")],
      foundation: [item("https://example.com/a", 50, "2026-01-02", "foundation", "Lower scored translation")],
    },
  };
  assert.deepEqual(selectAllAiItems(source, "en"), []);
});

test("同一 id 同分时保留日期更新的记录", () => {
  const source: AiArchive = {
    ...archive,
    topics: {
      agents: [item("https://example.com/a", 50, "2026-01-02")],
      foundation: [item("https://example.com/a", 50, "2026-01-04", "foundation")],
    },
  };
  const all = selectAllAiItems(source, "zh");
  assert.equal(all.length, 1);
  assert.equal(all[0]?.d, "2026-01-04");
});

test("同日期同分按 id 稳定排序", () => {
  const source: AiArchive = {
    ...archive,
    topics: {
      agents: [item("https://example.com/b", 50, "2026-01-02"), item("https://example.com/c", 50, "2026-01-02")],
      foundation: [item("https://example.com/a", 50, "2026-01-02", "foundation")],
    },
  };
  assert.deepEqual(selectAllAiItems(source, "zh").map((entry) => entry.id), [
    "https://example.com/a",
    "https://example.com/b",
    "https://example.com/c",
  ]);
});

test("实际 JSON 的 ID 唯一且与原文 URL 分离", () => {
  const all = getAllAiItems("zh");
  assert.ok(all.length > 0);
  assert.equal(new Set(all.map((entry) => entry.id)).size, all.length);
  for (const entry of all) assert.equal(entry.id, canonicalUrl(entry.u), `${entry.u} 的 id 不是 canonical URL`);
});
