import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { stripComments } from "./lib/source-text";

test("explore 地图用共享 CSS 继承栏目颜色，不为每个点重复 fill/style", async () => {
  const page = await readFile(new URL("../src/pages/explore.astro", import.meta.url), "utf8");
  const source = stripComments(page);
  const svg = source.match(/<svg id="explore-map"[\s\S]*?<\/svg>/)?.[0];
  assert.ok(svg, "必须找到主题地图 SVG");
  assert.doesNotMatch(svg, /\s(?:fill|style)=/, "点级颜色会随日报数线性膨胀；只允许共享 CSS 继承");

  const paletteSource = source.match(/const colorMap[^=]*=\s*\{([\s\S]*?)\};/)?.[1];
  assert.ok(paletteSource, "必须找到栏目色表");
  const palette = [...paletteSource.matchAll(/(\w+):\s*"(#[0-9a-f]{6})"/g)].map(([, name, color]) => ({ name, color }));
  assert.ok(palette.length > 0);
  for (const { name, color } of palette) {
    assert.match(
      source,
      new RegExp(`#explore-map a\\[href\\^="/${name}/"\\]\\s*\\{\\s*fill:\\s*${color};`),
      `${name} 的地图颜色必须与 colorMap 一致`,
    );
  }
  const ruleCount = source.match(/#explore-map a\[href\^="/g)?.length ?? 0;
  assert.equal(ruleCount, palette.length, "每个 colorMap 栏目都必须有且只有一条地图规则");
  assert.match(
    source,
    /#explore-map a\s*\{[^}]*fill:\s*#71717a;[^}]*\}/s,
    "未来新增栏目必须继承灰色兜底，不能退回深色背景上的黑色",
  );
});
