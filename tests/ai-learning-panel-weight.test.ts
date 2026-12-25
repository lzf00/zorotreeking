import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { stripComments } from "./lib/source-text";

test("AI 话题线芯片共享同一套链接样式，不为每个日报新实体重复 class", async () => {
  const component = await readFile(new URL("../src/components/AiTopicDirectory.astro", import.meta.url), "utf8");
  const source = stripComments(component);
  const list = source.match(/<ul id="ai-storylines"[\s\S]*?<\/ul>/)?.[0];
  assert.ok(list, "话题线列表必须有稳定锚点，供整组芯片共享样式");

  const links = list.match(/<a\b[^>]*>/g) ?? [];
  assert.ok(links.length > 0, "必须找到话题线链接模板");
  for (const link of links) {
    assert.doesNotMatch(link, /\sclass=/, "实体越多重复 class 越多；链接样式应收归列表级 CSS");
  }

  const shared = source.match(/#ai-storylines\s+a\s*\{\s*@apply\s+([^;]+);/s)?.[1];
  assert.ok(shared, "必须用一条共享 @apply 规则保留原有视觉样式");
  const utilities = shared.trim().split(/\s+/);
  for (const utility of [
    "inline-flex",
    "items-baseline",
    "gap-1.5",
    "rounded-full",
    "border",
    "border-[var(--border)]",
    "px-3",
    "py-1",
    "text-xs",
    "hover:border-section-ai",
    "transition-colors",
  ]) {
    assert.ok(utilities.includes(utility), `共享样式不能丢掉 ${utility}`);
  }
});
