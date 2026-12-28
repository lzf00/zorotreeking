import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_BOOKMARKS,
  normalizeBookmarks,
  toggleBookmark,
  type Bookmark,
} from "../src/lib/ai-bookmark-store";
import {
  MAX_IMPORT_BYTES,
  mergeImportedBookmarks,
  parseBookmarkImport,
  serializeBookmarks,
} from "../src/lib/ai-bookmark-transfer";

const base: Bookmark = {
  id: "ignored-by-import",
  title: "A",
  url: "https://example.com/a?utm_source=file",
  source: "arxiv",
  date: "2026-01-01",
  savedAt: "2026-01-02T00:00:00.000Z",
};

test("存储纯函数保留去重、排序、切换和 200 条上限", () => {
  const older = { ...base, id: "https://example.com/a", url: "https://example.com/a", title: "old" };
  const newer = { ...older, title: "new", savedAt: "2027-01-01T00:00:00.000Z" };
  const input = [older, newer];
  const snapshot = structuredClone(input);
  assert.deepEqual(normalizeBookmarks({ version: 1, items: input }).map((item) => item.title), ["new"]);
  assert.deepEqual(input, snapshot);
  assert.equal(toggleBookmark([older], older).length, 0);
  assert.equal(MAX_BOOKMARKS, 200);
});

const importText = (items: unknown[]) => JSON.stringify({ version: 1, items });

test("导入重算 canonical id，区分错误版本、损坏结构与非法日期", () => {
  const parsed = parseBookmarkImport(importText([base]), 200);
  assert.equal(parsed.status, "ok");
  assert.equal(parsed.validItems[0]?.id, "https://example.com/a");
  assert.equal(parsed.validItems[0]?.url, base.url);
  assert.equal(parseBookmarkImport("{bad", 4).status, "malformed");
  assert.equal(parseBookmarkImport("null", 4).status, "wrong-version");
  assert.equal(parseBookmarkImport('{"version":2,"items":[]}', 20).status, "wrong-version");
  assert.equal(parseBookmarkImport('{"version":1,"items":null}', 24).status, "malformed");
  const invalidDate = parseBookmarkImport(importText([{ ...base, date: "2026-02-30" }]), 200);
  assert.equal(invalidDate.status, "empty");
  assert.equal(invalidDate.invalidCount, 1);
  assert.deepEqual(invalidDate.reasons, ["invalid-date"]);
});

test("导入先执行 512 KiB 限制并逐条报告固定错误枚举", () => {
  assert.equal(MAX_IMPORT_BYTES, 512 * 1024);
  assert.equal(parseBookmarkImport("{bad", MAX_IMPORT_BYTES + 1).status, "too-large");

  const secretTitle = "payload-must-not-be-echoed";
  const invalid = [
    { ...base, title: " ", url: "https://example.com/missing-title" },
    { ...base, source: "", url: "https://example.com/missing-source" },
    { ...base, url: "javascript:alert(1)" },
    { ...base, url: "ftp://example.com/a" },
    { ...base, date: "2025-02-29", title: secretTitle },
    { ...base, savedAt: "not-a-date" },
    null,
  ];
  const parsed = parseBookmarkImport(importText(invalid), 4096);
  assert.equal(parsed.status, "empty");
  assert.equal(parsed.invalidCount, invalid.length);
  assert.deepEqual(parsed.reasons, [
    "missing-field",
    "missing-field",
    "invalid-url",
    "invalid-url",
    "invalid-date",
    "invalid-saved-at",
    "missing-field",
  ]);
  assert.ok(parsed.reasons.every((reason) => !reason.includes(secretTitle)));
});

test("真实日历接受闰日并统一 savedAt，文件内同 ID 只保留严格较新副本", () => {
  const parsed = parseBookmarkImport(importText([
    { ...base, date: "2024-02-29", savedAt: "2026-01-02T00:00:00+08:00", title: "older" },
    { ...base, url: "https://www.example.com/a/?utm_medium=copy", savedAt: "2027-01-01T00:00:00.000Z", title: "newer" },
    { ...base, url: "https://example.com/a#fragment", savedAt: "2026-01-01T00:00:00.000Z", title: "oldest" },
    { ...base, url: "https://example.com/leap", date: "2024-02-29", savedAt: "2026-01-02T00:00:00+08:00" },
  ]), 4096);
  assert.equal(parsed.status, "ok");
  assert.equal(parsed.validItems.length, 2);
  assert.equal(parsed.validItems.find((item) => item.id === "https://example.com/a")?.title, "newer");
  assert.equal(parsed.validItems.find((item) => item.id === "https://example.com/leap")?.date, "2024-02-29");
  assert.equal(parsed.validItems.find((item) => item.id === "https://example.com/leap")?.savedAt, "2026-01-01T16:00:00.000Z");
});

test("文件内同 ID 同 savedAt 保留先出现者，且不提前截断到 200", () => {
  const duplicate = [
    { ...base, title: "first" },
    { ...base, url: "https://example.com/a#other", title: "second" },
  ];
  const unique = Array.from({ length: MAX_BOOKMARKS + 1 }, (_, index) => ({
    ...base,
    id: `untrusted-${index}`,
    url: `https://example.com/${index}`,
    savedAt: new Date(index + 1).toISOString(),
  }));
  const parsed = parseBookmarkImport(importText([...duplicate, ...unique]), 100_000);
  assert.equal(parsed.status, "ok");
  assert.equal(parsed.validItems.length, MAX_BOOKMARKS + 2);
  assert.equal(parsed.validItems.find((item) => item.id === "https://example.com/a")?.title, "first");
});

test("满 200 条时更新重复项但不淘汰已有 ID", () => {
  const current = Array.from({ length: MAX_BOOKMARKS }, (_, index) => ({
    ...base,
    id: `https://example.com/${index}`,
    url: `https://example.com/${index}`,
    savedAt: new Date(index + 1).toISOString(),
  }));
  const incoming = [
    { ...base, id: "https://example.com/0", url: "https://example.com/0", savedAt: "2027-01-01T00:00:00.000Z" },
    { ...base, id: "new", url: "https://example.com/new", savedAt: "2027-01-02T00:00:00.000Z" },
  ];
  const result = mergeImportedBookmarks(current, incoming);
  assert.deepEqual(result.counts, { added: 0, updated: 1, unchanged: 0, capDropped: 1 });
  assert.equal(result.items.length, MAX_BOOKMARKS);
  assert.ok(result.items.some((item) => item.id === "https://example.com/199"));
  assert.ok(result.items.some((item) => item.id === "https://example.com/0" && item.savedAt === "2027-01-01T00:00:00.000Z"));
});

test("合并且仅更新严格较新的副本，同时间不同字段也保持不变", () => {
  const current = [{ ...base, id: "https://example.com/a", url: "https://example.com/a", title: "current" }];
  const older = mergeImportedBookmarks(current, [{ ...current[0]!, title: "older", savedAt: "2025-01-01T00:00:00.000Z" }]);
  const equal = mergeImportedBookmarks(current, [{ ...current[0]!, title: "different" }]);
  const newer = mergeImportedBookmarks(current, [{ ...current[0]!, title: "newer", savedAt: "2027-01-01T00:00:00.000Z" }]);
  assert.deepEqual(older.counts, { added: 0, updated: 0, unchanged: 1, capDropped: 0 });
  assert.deepEqual(equal.counts, { added: 0, updated: 0, unchanged: 1, capDropped: 0 });
  assert.deepEqual(newer.counts, { added: 0, updated: 1, unchanged: 0, capDropped: 0 });
  assert.equal(older.items[0]?.title, "current");
  assert.equal(equal.items[0]?.title, "current");
  assert.equal(newer.items[0]?.title, "newer");
});

test("剩余容量只接纳按 savedAt 降序的新 ID，并准确计算 capDropped", () => {
  const current = Array.from({ length: MAX_BOOKMARKS - 1 }, (_, index) => ({
    ...base,
    id: `https://example.com/${index}`,
    url: `https://example.com/${index}`,
    savedAt: new Date(index + 1).toISOString(),
  }));
  const incoming = [
    { ...base, id: "https://example.com/old", url: "https://example.com/old", savedAt: "2027-01-01T00:00:00.000Z" },
    { ...base, id: "https://example.com/new", url: "https://example.com/new", savedAt: "2027-01-02T00:00:00.000Z" },
  ];
  const snapshot = structuredClone({ current, incoming });
  const result = mergeImportedBookmarks(current, incoming);
  assert.deepEqual(result.counts, { added: 1, updated: 0, unchanged: 0, capDropped: 1 });
  assert.ok(result.items.some((item) => item.id === "https://example.com/new"));
  assert.ok(!result.items.some((item) => item.id === "https://example.com/old"));
  assert.deepEqual({ current, incoming }, snapshot);
});

test("导出是可再次解析的 version 1，先规范化并保留末尾换行", () => {
  const exported = serializeBookmarks([{ ...base, id: "https://example.com/a", url: "https://example.com/a" }]);
  assert.ok(exported.endsWith("\n"));
  const envelope = JSON.parse(exported);
  assert.equal(envelope.version, 1);
  assert.equal(envelope.items.length, 1);
  const parsed = parseBookmarkImport(exported, Buffer.byteLength(exported));
  assert.equal(parsed.status, "ok");
  assert.equal(parsed.validItems[0]?.id, "https://example.com/a");
});
