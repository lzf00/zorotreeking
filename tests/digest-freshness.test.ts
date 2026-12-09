import assert from "node:assert/strict";
import test from "node:test";

import { canonicalUrl, filterFresh, itemUrlsFromMdx } from "../scripts/lib/digest-freshness.ts";

test("canonicalUrl：去掉跟踪参数、锚点、末尾斜杠", () => {
  assert.equal(
    canonicalUrl("https://openai.com/news/foo/?utm_source=x&utm_medium=y#top"),
    "https://openai.com/news/foo",
  );
  assert.equal(canonicalUrl("https://qbitai.com/2026/12/123.html?spm=abc"), "https://qbitai.com/2026/12/123.html");
});

test("canonicalUrl：arXiv 的 abs/pdf/html 归一，版本号去掉", () => {
  const expected = "https://arxiv.org/abs/2612.01234";
  assert.equal(canonicalUrl("https://arxiv.org/abs/2612.01234v2"), expected);
  assert.equal(canonicalUrl("https://arxiv.org/pdf/2612.01234"), expected);
  assert.equal(canonicalUrl("https://www.arxiv.org/html/2612.01234v1"), expected);
});

test("canonicalUrl：Hugging Face 论文页只留 id", () => {
  assert.equal(
    canonicalUrl("https://huggingface.co/papers/2612.01234/some-title"),
    "https://huggingface.co/papers/2612.01234",
  );
});

test("最近 7 期用过的链接会被丢掉（实测 152 次重复的那篇就是这个原因）", () => {
  const recent = new Set([canonicalUrl("https://lilianweng.github.io/posts/2026-07-04-harness/")]);
  const { kept, dropped } = filterFresh(
    [
      { url: "https://lilianweng.github.io/posts/2026-07-04-harness/", publishedAt: "2026-12-08" },
      { url: "https://arxiv.org/abs/2612.00001", publishedAt: "2026-12-08" },
    ],
    { recent, today: "2026-12-09" },
  );
  assert.equal(kept.length, 1);
  assert.equal(dropped.length, 1);
  assert.equal(dropped[0].reason, "duplicate");
});

test("同一批里的同一 URL（abs 与 pdf）只留一条", () => {
  const { kept, dropped } = filterFresh(
    [
      { url: "https://arxiv.org/abs/2612.00002", publishedAt: "2026-12-09" },
      { url: "https://arxiv.org/pdf/2612.00002", publishedAt: "2026-12-09" },
    ],
    { recent: new Set(), today: "2026-12-09" },
  );
  assert.equal(kept.length, 1);
  assert.equal(dropped[0].reason, "duplicate");
});

test("超过 14 天的条目不进今天（停了 180 天窗口后的兜底）", () => {
  const { kept, dropped } = filterFresh(
    [
      { url: "https://example.com/old", publishedAt: "2026-11-01" },
      { url: "https://example.com/new", publishedAt: "2026-12-08" },
    ],
    { recent: new Set(), today: "2026-12-09" },
  );
  assert.deepEqual(kept.map((item) => item.url), ["https://example.com/new"]);
  assert.equal(dropped[0].reason, "stale");
});

test("当日榜单类源（HF Daily / arXiv）不做时效判断", () => {
  const { kept } = filterFresh([{ url: "https://arxiv.org/abs/2612.00003", publishedAt: "2026-10-01", source: "arxiv" }], {
    recent: new Set(),
    today: "2026-12-09",
    skipAgeSources: ["arxiv", "hf-daily"],
  });
  assert.equal(kept.length, 1);
});

test("没有发布时间时不按过期处理（宁可留着，也不能凭空丢）", () => {
  const { kept } = filterFresh([{ url: "https://example.com/no-date" }], { recent: new Set(), today: "2026-12-09" });
  assert.equal(kept.length, 1);
});

test("itemUrlsFromMdx 只认条目标题行，不认 TL;DR 里的裸链接", () => {
  const mdx = [
    "---",
    "title: x",
    "---",
    "",
    '## <a href="https://arxiv.org/abs/2612.00004v1" target="_blank">A</a>',
    "",
    "*HF ★ 3*",
    "",
    '## <a href="https://example.com/b">B</a>',
    "",
    "见 [链接](https://example.com/c)",
  ].join("\n");
  assert.deepEqual(itemUrlsFromMdx(mdx), ["https://arxiv.org/abs/2612.00004", "https://example.com/b"]);
});
