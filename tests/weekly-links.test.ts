import assert from "node:assert/strict";
import { test } from "node:test";
import { localizeWeeklyEnglish } from "../scripts/lib/weekly-links.ts";

test("英文周报只改中文内容链接，不影响外链和已有英文链接", () => {
  const input = "[AI](/ai/digest-x/) [投](/invest/digest-x/) [外](https://a.test/ai/x) [EN](/en/ai/digest-x/)";
  const out = localizeWeeklyEnglish(input);
  assert.match(out, /\[AI\]\(\/en\/ai\/digest-x\/\)/);
  assert.match(out, /\[投\]\(\/en\/invest\/digest-x\/\)/);
  assert.match(out, /\[外\]\(https:\/\/a\.test\/ai\/x\)/);
  assert.match(out, /\[EN\]\(\/en\/ai\/digest-x\/\)/);
});

test("自动市场复盘不再标 Original 或原创", () => {
  assert.ok(!localizeWeeklyEnglish("- [Recap](/invest/market-recap-x/) · Original").includes("Original"));
  assert.ok(!localizeWeeklyEnglish("- [复盘](/invest/market-recap-x/) · 原创").includes("原创"));
});
