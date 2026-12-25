import assert from "node:assert/strict";
import test from "node:test";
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

test("实际 JSON 的 ID 唯一且与原文 URL 分离", () => {
  const all = getAllAiItems("zh");
  assert.ok(all.length > 0);
  assert.equal(new Set(all.map((entry) => entry.id)).size, all.length);
  assert.ok(all.every((entry) => entry.id.startsWith("https://") || entry.id.startsWith("http://")));
});
