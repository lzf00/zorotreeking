import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const workflow = await readFile(new URL("../.github/workflows/daily-digest.yml", import.meta.url), "utf8");

test("日报首次提交前重建并暂存 AI 索引", () => {
  const commitAt = workflow.indexOf("- name: Commit digest mdx first");
  assert.ok(commitAt > 0);
  assert.match(workflow.slice(0, commitAt), /npm run build:ai-index/);
  const commitBlock = workflow.slice(commitAt, workflow.indexOf("- name: Translate posts", commitAt));
  assert.match(commitBlock, /src\/data\/ai-index\.json/);
  assert.match(commitBlock, /src\/data\/ai-archive\.json/);
});

test("翻译后再次重建索引，后续提交也保存索引", () => {
  const followupAt = workflow.indexOf("- name: Commit embeddings.json + en translations if changed");
  assert.ok(followupAt > 0);
  const block = workflow.slice(followupAt);
  assert.match(block, /npm run build:ai-index/);
  assert.match(block, /src\/data\/ai-index\.json/);
  assert.match(block, /src\/data\/ai-archive\.json/);
});
