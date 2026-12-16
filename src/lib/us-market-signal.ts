/**
 * 美股「读数 → 判读」层（第 1215 轮）。
 *
 * 为什么要有这一层：`us-market-view.ts` 把**事实**摊给读者（点位、涨跌幅、CPI、行业排序），
 * 但没有一句话把"现在是什么状态"说出来。读者要自己在 11 个行业里数涨跌、比极差。
 *
 * 设计约束（重要，照抄会出事）：
 * 1. **只做确定性规则**，不调模型、不写"为什么"。参考站点 investbuddy.io 之所以能全自动，
 *    正是因为它彻底放弃了因果与前瞻 —— 只说"是什么状态"。我们保持同一条边界。
 * 2. **只用我们真有的数据**：`market.indices/sectors` 的 `change_pct` + `macro` 的
 *    CPI / 失业率 / 非农。没有成交量，所以**不编"相对量/流动性"**这类需要量能的指标
 *    （参考站点有逐个标的的成交量接口，我们没有，硬造就是假数据）。
 * 3. **纯函数、可测**：输入快照数据，输出档位 + 一句话 + 每张卡的读数与阈值说明。
 *    页面只渲染，不参与判断。
 */
import { deriveUsMacroJudgement, type UsMacroData, type UsQuote } from "@/lib/us-market";

export type MoodLevel = "risk-off" | "weak" | "neutral" | "strong" | "risk-on";

export type MarketBreadth = {
  up: number;
  down: number;
  flat: number;
  total: number;
  /** 有涨跌幅的样本数（缺数据的不算） */
  samples: number;
  /** 中位涨跌幅（%），样本为 0 时 null */
  medianPct: number | null;
  best: { name: string; pct: number } | null;
  worst: { name: string; pct: number } | null;
  /** 最强与最弱的极差（百分点），样本 < 2 时 null */
  dispersion: number | null;
};

export type MoodReading = {
  level: MoodLevel;
  label: "偏恐慌" | "偏弱" | "中性" | "偏强" | "偏贪婪";
  /** 样本不足时为 "limited"，页面要显示"样本不足"提示 */
  confidence: "full" | "limited";
};

export type Card = {
  id: "mood" | "dispersion" | "macro";
  title: string;
  /** 卡片主结论（一句话） */
  lead: string;
  readings: { label: string; value: string }[];
  /** 「判断依据」：阈值与口径，给愿意深究的读者 */
  basis: string[];
};

export type MarketWatch = {
  headline: string;
  breadth: MarketBreadth;
  mood: MoodReading;
  cards: Card[];
  /** 数据不全时页面顶部的提示；完整时为 null */
  caveat: string | null;
};

/** 情绪档位阈值（中位涨跌幅，%）。改这里就等于改全站口径，别散落到各处。 */
export const MOOD_THRESHOLDS: { level: MoodLevel; label: MoodReading["label"]; min: number }[] = [
  { level: "risk-on", label: "偏贪婪", min: 1.0 },
  { level: "strong", label: "偏强", min: 0.3 },
  { level: "neutral", label: "中性", min: -0.3 },
  { level: "weak", label: "偏弱", min: -1.0 },
  { level: "risk-off", label: "偏恐慌", min: Number.NEGATIVE_INFINITY },
];

/** 板块分化的极差阈值（百分点） */
export const DISPERSION_THRESHOLDS = { wide: 2.5, mild: 1.0 } as const;

const MIN_SAMPLES = 3;
/** 中位数：偶数样本取中间两个的均值（不然 11 个板块里"第 6 名"会被当成中位，偏乐观） */
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function readBreadth(quotes: UsQuote[]): MarketBreadth {
  const withPct = quotes.filter(
    (quote): quote is UsQuote & { change_pct: number } =>
      typeof quote.change_pct === "number" && Number.isFinite(quote.change_pct),
  );
  const up = withPct.filter((quote) => quote.change_pct > 0).length;
  const down = withPct.filter((quote) => quote.change_pct < 0).length;
  const flat = withPct.length - up - down;
  const pcts = withPct.map((quote) => quote.change_pct);
  const sortedByPct = [...withPct].sort((a, b) => a.change_pct - b.change_pct);
  const worst = sortedByPct[0] ?? null;
  const best = sortedByPct.at(-1) ?? null;
  return {
    up,
    down,
    flat,
    total: quotes.length,
    samples: withPct.length,
    medianPct: median(pcts),
    best: best ? { name: best.name, pct: best.change_pct } : null,
    worst: worst ? { name: worst.name, pct: worst.change_pct } : null,
    dispersion: best && worst ? best.change_pct - worst.change_pct : null,
  };
}

export function deriveMood(breadth: MarketBreadth): MoodReading {
  if (breadth.medianPct === null || breadth.samples < MIN_SAMPLES) {
    return { level: "neutral", label: "中性", confidence: "limited" };
  }
  const hit = MOOD_THRESHOLDS.find((threshold) => breadth.medianPct! >= threshold.min)!;
  return { level: hit.level, label: hit.label, confidence: "full" };
}

const pct = (value: number | null) => (value === null ? "—" : `${value > 0 ? "+" : ""}${value.toFixed(2)}%`);
const signed = (value: number | null) => (value === null ? "—" : `${value > 0 ? "+" : ""}${value.toFixed(1)}`);

export function deriveMarketWatch(input: {
  indices: UsQuote[];
  sectors: UsQuote[];
  macro: UsMacroData | null;
}): MarketWatch {
  // 行业 ETF 更能代表"广度"，指数只有 4 个样本；两者都算，但结论按行业。
  const breadth = readBreadth(input.sectors.length > 0 ? input.sectors : input.indices);
  const mood = deriveMood(breadth);
  const caveat =
    breadth.samples < MIN_SAMPLES
      ? `行情样本只有 ${breadth.samples} 个，判读仅供参考。`
      : null;

  const dispersion = breadth.dispersion;
  const dispersionVerdict =
    dispersion === null
      ? "板块涨跌不可比"
      : dispersion >= DISPERSION_THRESHOLDS.wide
        ? "板块分化明显，选股比择时重要"
        : dispersion >= DISPERSION_THRESHOLDS.mild
          ? "板块有分化，但不算极端"
          : "板块基本同涨同跌，是整体性行情";

  const macro = input.macro;
  const judgement = deriveUsMacroJudgement({
    cpi: macro?.cpi ?? { actual: null, expected: null, previous: null },
    payroll: macro?.payroll ?? { actual: null, expected: null, previous: null },
    unemployment: macro?.unemployment ?? { actual: null, expected: null, previous: null },
  });

  const headline = breadth.medianPct === null
    ? "行情数据不全，今天不给情绪判读。"
    : `市场情绪${mood.label}：${breadth.samples} 个行业 ${breadth.up} 涨 ${breadth.down} 跌，中位 ${pct(breadth.medianPct)}，${
        dispersion === null ? "分化无从比较" : `极差 ${dispersion.toFixed(1)} 个百分点`
      }。`;

  const cards: Card[] = [
    {
      id: "mood",
      title: "市场情绪",
      lead: `${mood.label}（中位 ${pct(breadth.medianPct)}）`,
      readings: [
        { label: "上涨 / 下跌 / 平盘", value: `${breadth.up} / ${breadth.down} / ${breadth.flat}` },
        { label: "中位涨跌幅", value: pct(breadth.medianPct) },
        { label: "样本数", value: `${breadth.samples} 个行业` },
      ],
      basis: [
        "档位只看「中位涨跌幅」，不看指数点位：中位 ≥ +1.0% 偏贪婪，≥ +0.3% 偏强，≥ −0.3% 中性，≥ −1.0% 偏弱，其余偏恐慌。",
        "用中位数而不是均值：单只权重股暴涨会把均值拉偏。",
        `样本少于 ${MIN_SAMPLES} 个时强制给"中性 + 样本不足"。`,
      ],
    },
    {
      id: "dispersion",
      title: "板块分化",
      lead: dispersionVerdict,
      readings: [
        { label: "最强", value: breadth.best ? `${breadth.best.name} ${pct(breadth.best.pct)}` : "—" },
        { label: "最弱", value: breadth.worst ? `${breadth.worst.name} ${pct(breadth.worst.pct)}` : "—" },
        { label: "极差", value: dispersion === null ? "—" : `${dispersion.toFixed(1)} pp` },
      ],
      basis: [
        `极差 = 最强行业涨跌幅 − 最弱行业涨跌幅：≥ ${DISPERSION_THRESHOLDS.wide} 个百分点算分化明显，≥ ${DISPERSION_THRESHOLDS.mild} 算有分化，其余算同涨同跌。`,
        "行业取标普 11 个行业 ETF（XLK / XLF / XLE …），不是个股。",
      ],
    },
    {
      id: "macro",
      title: "宏观背景",
      lead: `${judgement.inflation}、${judgement.employment}，${judgement.policy}`,
      readings: [
        { label: "CPI 同比", value: macro?.cpi?.actual == null ? "—" : `${macro.cpi.actual.toFixed(1)}%` },
        { label: "失业率", value: macro?.unemployment?.actual == null ? "—" : `${macro.unemployment.actual.toFixed(1)}%` },
        { label: "非农月增", value: macro?.payroll?.actual == null ? "—" : `${signed(macro.payroll.actual)} 万` },
        { label: "政策倾向", value: judgement.label },
      ],
      basis: [
        "通胀/就业各自与「市场预期和前值」比较，合成一个 −2…+2 的分值：≥ +1 偏鸽（降息压力上升），≤ −1 偏鹰，其余中性。",
        judgement.confidence === "limited" ? "市场一致预期暂缺，判断置信度有限。" : "市场一致预期齐全，置信度正常。",
        "宏观是月度数据，不随当天涨跌变；它只说明背景，不预测点位。",
      ],
    },
  ];

  return { headline, breadth, mood, cards, caveat };
}
