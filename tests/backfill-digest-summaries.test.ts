import assert from "node:assert/strict";
import test from "node:test";

import {
  findBackfillTargets,
  looksLikeMetaCommentary,
  replaceSummary,
} from "../scripts/backfill-digest-summaries.ts";

const item = (title: string, body: string[]) =>
  [
    `## <a href="https://example.com/a" target="_blank" rel="noopener noreferrer">${title}</a>`,
    "",
    "*HF ★ 3 · Someone · [HF 镜像](https://huggingface.co/papers/1)*",
    "",
    ...body,
    "",
    '<FeedbackButtons slug="item:test" />',
    "",
  ].join("\n");

const mdx = [
  "---",
  "lang: zh",
  "---",
  "",
  "## Hugging Face Daily Papers",
  "",
  // 已有中文摘要 → 跳过
  item("已有摘要的条目", ["这是一段中文摘要，说明方法和结论。"]),
  // 英文正文 → 目标
  item("English body item", ["We present a method that scales training environments for agents."]),
  // 正文为空 → 跳过（没有依据，不编）
  item("Empty body item", []),
].join("\n");

test("只挑「正文非空且没有中文」的条目", () => {
  const targets = findBackfillTargets(mdx);
  assert.equal(targets.length, 1);
  assert.equal(targets[0].title, "English body item");
  assert.match(targets[0].abstract, /scales training environments/);
});

test("章节标题（不带 <a href>）不会被当成条目", () => {
  const targets = findBackfillTargets(mdx);
  assert.ok(!targets.some((t) => t.title.includes("Hugging Face Daily Papers")));
});

test("空正文条目不进目标（防止模型拿标题编内容）", () => {
  assert.ok(!findBackfillTargets(mdx).some((t) => t.title.includes("Empty body item")));
});

test("replaceSummary 只替换目标那一行，并做 MDX 转义", () => {
  const targets = findBackfillTargets(mdx);
  const out = replaceSummary(mdx, targets[0].index, "新的 <摘要> {含花括号}");
  assert.match(out, /新的 &lt;摘要&gt; \\\{含花括号\\\}/);
  // 其他条目原样保留
  assert.match(out, /这是一段中文摘要，说明方法和结论。/);
  assert.match(out, /Empty body item/);
  assert.equal(out.split("\n").length, mdx.split("\n").length);
});

test("替换后该条目不再被当成目标（幂等）", () => {
  const targets = findBackfillTargets(mdx);
  const once = replaceSummary(mdx, targets[0].index, "回填后的中文摘要，够长够用。");
  assert.equal(findBackfillTargets(once).length, 0);
});

test("元评论式摘要会被判出来（实跑踩过 5 例，不能贴进正文）", () => {
  assert.equal(looksLikeMetaCommentary("当前您提供的材料仅显示这是 Google DeepMind 发布的政策更新。"), true);
  assert.equal(looksLikeMetaCommentary("你当前提供的摘要核心内容缺失，仅明确了研究对象。"), true);
  assert.equal(looksLikeMetaCommentary("OpenAI 提出统一图像生成框架 FrameForge，核心是复用视频基础模型的先验。"), false);
});
