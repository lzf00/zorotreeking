import assert from "node:assert/strict";
import test from "node:test";
import { canonicalUrl } from "../src/lib/canonical-url";
import { filterFresh, itemUrlsFromMdx } from "../scripts/lib/digest-freshness";

test("导入和构建使用同一个 canonical URL 规则", () => {
  assert.equal(
    canonicalUrl("https://www.arxiv.org/pdf/2612.12345v2?utm_source=x#p1"),
    "https://arxiv.org/abs/2612.12345",
  );
  assert.equal(
    canonicalUrl("https://huggingface.co/papers/2612.12345-title/?utm_medium=x"),
    "https://huggingface.co/papers/2612.12345-title",
  );
  assert.equal(
    canonicalUrl("https://openreview.net/forum?id=abc&utm_campaign=x"),
    "https://openreview.net/forum?id=abc",
  );
});

test("canonical URL 保留跟踪参数、锚点、主机名和尾斜杠的既有规则", () => {
  assert.equal(canonicalUrl(""), "");
  assert.equal(canonicalUrl("  not a url/path?x=1#top  "), "not a url");
  assert.equal(
    canonicalUrl("https://www.example.com/papers/index.html/?ref=home&keep=1#intro"),
    "https://example.com/papers?keep=1",
  );
  assert.equal(
    canonicalUrl("http://arxiv.org/html/2612.12345v3#section"),
    "https://arxiv.org/abs/2612.12345",
  );
});

test("日报构建辅助函数继续调用共享 canonical URL", () => {
  const result = filterFresh([
    { url: "https://www.arxiv.org/pdf/2612.12345v2?utm_source=x", source: "arxiv" },
  ], { recent: new Set(), today: "2026-12-28" });
  assert.equal(result.kept.length, 1);
  assert.deepEqual(
    itemUrlsFromMdx('## <a href="https://openreview.net/forum?id=abc&utm_campaign=x">Paper</a>'),
    ["https://openreview.net/forum?id=abc"],
  );
});
