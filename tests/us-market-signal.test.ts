import assert from "node:assert/strict";
import test from "node:test";

import {
  DISPERSION_THRESHOLDS,
  MOOD_THRESHOLDS,
  deriveMarketWatch,
  deriveMood,
  median,
  readBreadth,
} from "../src/lib/us-market-signal.ts";
import type { UsQuote } from "../src/lib/us-market.ts";

const quote = (name: string, pct: number | null): UsQuote => ({
  symbol: name,
  name,
  price: 100,
  change: pct,
  change_pct: pct,
  quote_ts: 1_797_350_700,
});

const sectors = (...pcts: number[]) => pcts.map((p, i) => quote(`行业${i}`, p));

test("中位数：偶数样本取中间两个的均值，不用第 n/2 个", () => {
  assert.equal(median([1, 2, 3]), 2);
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.equal(median([]), null);
});

test("广度：涨跌平分开数，极差与最强/最弱都对得上", () => {
  const breadth = readBreadth(sectors(1.2, 0.4, 0, -0.5, -1.4, null as unknown as number));
  assert.equal(breadth.up, 2);
  assert.equal(breadth.down, 2);
  assert.equal(breadth.flat, 1);
  assert.deepEqual(breadth.samples, 5, "change_pct 为 null 的不进样本");
  assert.equal(breadth.best?.pct, 1.2);
  assert.equal(breadth.worst?.pct, -1.4);
  assert.equal(breadth.dispersion?.toFixed(1), "2.6");
});

test("情绪档位：中位落在哪一档就用哪一档，五档边界都测得出来", () => {
  const cases: [number, string][] = [
    [1.5, "偏贪婪"],
    [0.4, "偏强"],
    [0.0, "中性"],
    [-0.6, "偏弱"],
    [-2.0, "偏恐慌"],
  ];
  for (const [pct, label] of cases) {
    const breadth = readBreadth(sectors(pct, pct, pct));
    assert.equal(deriveMood(breadth).label, label, `中位 ${pct}% 应该是 ${label}`);
  }
  // 阈值表本身：从高到低、单调下降，别写乱
  for (let i = 1; i < MOOD_THRESHOLDS.length; i++) {
    assert.ok(MOOD_THRESHOLDS[i]!.min < MOOD_THRESHOLDS[i - 1]!.min, "阈值必须从高到低排列");
  }
});

test("样本不足时强制中性 + limited，不硬判", () => {
  const breadth = readBreadth(sectors(3.0, 3.0));
  const mood = deriveMood(breadth);
  assert.equal(mood.confidence, "limited");
  assert.equal(mood.label, "中性");
});

test("空数据不抛异常：全部读数为空、给 caveat", () => {
  const watch = deriveMarketWatch({ indices: [], sectors: [], macro: null });
  assert.equal(watch.breadth.samples, 0);
  assert.equal(watch.mood.confidence, "limited");
  assert.ok(watch.caveat && watch.caveat.includes("样本"));
  assert.match(watch.headline, /数据不全/);
  assert.equal(watch.cards.length, 3);
  for (const card of watch.cards) assert.ok(card.basis.length >= 2, `${card.id} 缺判断依据`);
});

test("一句话结论包含档位、涨跌家数与中位涨跌幅", () => {
  const watch = deriveMarketWatch({
    indices: [quote("标普 500", -0.5)],
    sectors: sectors(0.6, 0.2, -0.1, -0.4, 1.1),
    macro: null,
  });
  // 中位 = 排序后正中那个（0.2%），落在「≥ −0.3%」这一档 → 中性
  assert.match(watch.headline, /市场情绪中性/);
  assert.match(watch.headline, /3 涨 2 跌/);
  assert.match(watch.headline, /中位 \+0\.20%/);
});

test("分化文案跟着阈值走（≥2.5 明显 / ≥1.0 有分化 / 否则同步）", () => {
  const wide = deriveMarketWatch({ indices: [], sectors: sectors(3, 0, -1), macro: null });
  assert.match(wide.cards[1]!.lead, /分化明显/);
  const mild = deriveMarketWatch({ indices: [], sectors: sectors(1.5, 0, 0.2), macro: null });
  assert.match(mild.cards[1]!.lead, /有分化/);
  const sync = deriveMarketWatch({ indices: [], sectors: sectors(0.3, 0.1, -0.2), macro: null });
  assert.match(sync.cards[1]!.lead, /同涨同跌/);
  assert.ok(DISPERSION_THRESHOLDS.wide > DISPERSION_THRESHOLDS.mild);
});

test("纯函数：同一份输入两次结果完全一致（不吃时钟、不吃随机）", () => {
  const input = { indices: [quote("标普 500", -1.2)], sectors: sectors(0.5, -0.5, 0.1), macro: null };
  assert.deepEqual(deriveMarketWatch(input), deriveMarketWatch(input));
});

test("卡片文案是纯文本：不能漏出 markdown 星号（页面用 text 渲染，星号会原样显示）", () => {
  const watch = deriveMarketWatch({
    indices: [quote("标普 500", -0.5)],
    sectors: sectors(0.5, -0.2, 0.1),
    macro: null,
  });
  const texts = [watch.headline, ...watch.cards.flatMap((card) => [card.lead, ...card.basis])];
  for (const text of texts) assert.doesNotMatch(text, /\*\*/, `文案里出现了 markdown 星号：${text}`);
});
