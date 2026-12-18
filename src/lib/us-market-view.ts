/**
 * `/invest/us-market/` 面板的 HTML 渲染器（第 235 轮）。
 *
 * 为什么是「一个渲染器、两处调用」而不是「Astro 模板 + 原生模块各写一份」：
 * 这个面板有 1 张温度计 + 3 张宏观卡 + 4 张趋势图 + 4 个指数 + 11 个板块 + 8 家公司，
 * 每 60 秒轮询后要整体换一遍数字。如果 SSR 用 Astro 模板、客户端用模板克隆重建，
 * 同一套 markup 就有两份，改一处忘一处是必然的（第 232 轮刚为此红过三天 CI）。
 *
 * 所以：**纯函数返回 HTML 字符串**，构建时 `set:html` 用它、浏览器里 `innerHTML` 也用它。
 * 所有动态文本都过 `esc()`；数值由格式化函数统一处理，SSR 与客户端不可能对不上。
 *
 * 时钟相关的文案（「N 天前」「纽约常规交易时段」）只由客户端写：
 * 构建时传 `nowMs: null`，渲染器就只输出与时钟无关的绝对日期。
 */
import {
  deriveUsMacroJudgement,
  type UsMacroData,
  type UsMacroMetric,
  type UsMarketDashboardData,
  type UsQuote,
  type UsTrendPoint,
} from "./us-market";
import { deriveMarketWatch, type MarketWatch } from "./us-market-signal";
import { absoluteStamp, describeIsoSnapshot, describeSnapshot } from "./snapshot-age";

const esc = (value: unknown): string =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

export function formatPercent(value: number | null, digits = 1): string {
  return finite(value) ? `${value.toFixed(digits)}%` : "—";
}

export function formatPayroll(value: number | null): string {
  if (!finite(value)) return "—";
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${Math.abs(value / 10).toFixed(1)}万`;
}

export function formatPrice(value: number | null): string {
  return finite(value)
    ? value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 3 })
    : "—";
}

export function formatQuoteTime(value: number | null | undefined, nowMs: number | null): string {
  if (!finite(value)) return "—";
  // 「（今天）／（N 天前）」是读时钟算的，只能由客户端写；构建时给与时钟无关的绝对日期
  return nowMs === null ? absoluteStamp(value) : describeSnapshot(value, nowMs).text;
}

function metricDirection(metric: UsMacroMetric): "down" | "up" | "flat" {
  if (!finite(metric.actual) || !finite(metric.previous)) return "flat";
  return metric.actual < metric.previous ? "down" : metric.actual > metric.previous ? "up" : "flat";
}

function quoteChange(value: number | null): { text: string; tone: string } {
  const positive = finite(value) && value > 0;
  const negative = finite(value) && value < 0;
  const text = finite(value) ? `${value > 0 ? "+" : ""}${value.toFixed(2)}%` : "—";
  const tone = positive
    ? "text-emerald-700 dark:text-emerald-400"
    : negative
      ? "text-rose-600 dark:text-rose-400"
      : "text-[var(--text-tertiary)]";
  return { text, tone };
}

type TrendGeometry = {
  path: string;
  coords: { x: number; y: number }[];
  min: number;
  max: number;
};

const CHART = { width: 360, height: 126, padX: 12, padY: 16 } as const;

function trendGeometry(data: UsTrendPoint[]): TrendGeometry | null {
  const values = data.map((point) => point.value).filter(Number.isFinite);
  if (values.length < 2) return null;
  const minRaw = Math.min(...values);
  const maxRaw = Math.max(...values);
  const range = maxRaw - minRaw || 1;
  const min = minRaw - range * 0.12;
  const max = maxRaw + range * 0.12;
  const coords = data.map((point, index) => ({
    x: CHART.padX + (index / Math.max(data.length - 1, 1)) * (CHART.width - CHART.padX * 2),
    y: CHART.padY + ((max - point.value) / Math.max(max - min, 1)) * (CHART.height - CHART.padY * 2),
  }));
  const path = coords.map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(" ");
  return { path, coords, min, max };
}

const TONES = { navy: "#17324d", red: "#b24a3a", green: "#18705a", gold: "#a97824" } as const;

const TREND_CHARTS: { key: "cpi" | "core_cpi" | "payroll" | "unemployment"; title: string; unit: string; tone: keyof typeof TONES }[] = [
  { key: "cpi", title: "CPI", unit: "同比 · %", tone: "red" },
  { key: "core_cpi", title: "核心 CPI", unit: "同比 · %", tone: "gold" },
  { key: "payroll", title: "非农就业", unit: "月增量 · 千人", tone: "navy" },
  { key: "unemployment", title: "失业率", unit: "季调 · %", tone: "green" },
];

function metricRow(label: string, value: string, emphasize = false): string {
  return `<div class="flex items-baseline justify-between gap-4 border-t border-slate-900/10 py-2.5 first:border-0 dark:border-white/10">
      <span class="text-[11px] uppercase tracking-[0.16em] text-[var(--text-tertiary)]">${esc(label)}</span>
      <span class="font-mono tabular-nums ${emphasize ? "text-base font-semibold" : "text-sm text-[var(--text-secondary)]"}">${esc(value)}</span>
    </div>`;
}

function macroCard(eyebrow: string, title: string, metric: UsMacroMetric, formatter: (value: number | null) => string, note: string): string {
  const direction = metricDirection(metric);
  const arrow = direction === "down" ? "↓" : direction === "up" ? "↑" : "→";
  const arrowTone =
    direction === "down" ? "text-emerald-700 dark:text-emerald-400" : direction === "up" ? "text-rose-600 dark:text-rose-400" : "text-[var(--text-tertiary)]";
  const arrowLabel = direction === "down" ? "较前值下降" : direction === "up" ? "较前值上升" : "与前值持平";
  return `<article class="rounded-[1.35rem] border border-slate-900/10 bg-white/75 p-5 shadow-[0_18px_55px_rgba(15,23,42,0.05)] dark:border-white/10 dark:bg-white/[0.035]">
      <div class="flex items-start justify-between gap-4">
        <div>
          <p class="text-[10px] font-semibold uppercase tracking-[0.24em] text-[#64748b] dark:text-[#94a3b8]">${esc(eyebrow)}</p>
          <h3 class="mt-2 text-2xl font-semibold tracking-tight">${esc(title)}</h3>
        </div>
        <span class="text-3xl font-light ${arrowTone}" aria-label="${esc(arrowLabel)}">${arrow}</span>
      </div>
      <div class="mt-5">
        ${metricRow("实际", formatter(metric.actual), true)}
        ${metricRow("预期", formatter(metric.expected))}
        ${metricRow("前值", formatter(metric.previous))}
      </div>
      <p class="mt-3 text-[11px] leading-relaxed text-[var(--text-tertiary)]">${esc(metric.reference ?? "参考期未知")}${metric.preliminary ? " · 初值" : ""} · ${esc(note)}</p>
    </article>`;
}

function trendCard(chart: (typeof TREND_CHARTS)[number], data: UsTrendPoint[]): string {
  const geometry = trendGeometry(data);
  const latest = data.at(-1);
  const latestText = latest ? latest.value.toFixed(chart.title.includes("非农") ? 0 : 1) : "—";
  const svg = geometry
    ? `<svg class="mt-3 h-[126px] w-full overflow-visible" viewBox="0 0 ${CHART.width} ${CHART.height}" role="img" aria-label="${esc(`${chart.title}最近 ${data.length} 个月趋势`)}">
          <line x1="${CHART.padX}" y1="${CHART.height - CHART.padY}" x2="${CHART.width - CHART.padX}" y2="${CHART.height - CHART.padY}" stroke="currentColor" stroke-opacity="0.1" />
          ${geometry.min < 0 && geometry.max > 0 ? `<line x1="${CHART.padX}" y1="${(CHART.padY + (geometry.max / (geometry.max - geometry.min)) * (CHART.height - CHART.padY * 2)).toFixed(2)}" x2="${CHART.width - CHART.padX}" y2="${(CHART.padY + (geometry.max / (geometry.max - geometry.min)) * (CHART.height - CHART.padY * 2)).toFixed(2)}" stroke="currentColor" stroke-opacity="0.16" stroke-dasharray="3 4" />` : ""}
          <path d="${geometry.path}" fill="none" stroke="${TONES[chart.tone]}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />
          ${geometry.coords.map((point, index) => `<circle cx="${point.x.toFixed(2)}" cy="${point.y.toFixed(2)}" r="${index === geometry.coords.length - 1 ? 3.5 : 2}" fill="${TONES[chart.tone]}" opacity="${index === geometry.coords.length - 1 ? 1 : 0.55}" />`).join("")}
        </svg>`
    : `<div class="mt-3 flex h-[126px] items-center justify-center text-xs text-[var(--text-tertiary)]">趋势数据暂缺</div>`;

  return `<article class="rounded-2xl border border-slate-900/10 bg-white/55 p-4 dark:border-white/10 dark:bg-white/[0.025]">
      <div class="flex items-start justify-between gap-3">
        <div>
          <h3 class="text-sm font-semibold tracking-tight">${esc(chart.title)}</h3>
          <p class="mt-1 text-[10px] uppercase tracking-[0.15em] text-[var(--text-tertiary)]">${esc(chart.unit)}</p>
        </div>
        <div class="text-right">
          <div class="font-mono text-lg font-semibold tabular-nums">${esc(latestText)}</div>
          <div class="text-[10px] text-[var(--text-tertiary)]">${esc(latest?.date ?? "暂无")}</div>
        </div>
      </div>
      ${svg}
      <div class="mt-1 flex justify-between font-mono text-[10px] text-[var(--text-tertiary)]">
        <span>${esc(data[0]?.date ?? "—")}</span>
        <span>${esc(latest?.date ?? "—")}</span>
      </div>
    </article>`;
}

function quoteChangeHtml(value: number | null): string {
  const { text, tone } = quoteChange(value);
  return `<span class="font-mono tabular-nums ${tone}">${esc(text)}</span>`;
}

function indexCard(quote: UsQuote): string {
  return `<article class="border-l border-slate-900/15 py-2 pl-4 first:border-l-0 first:pl-0 dark:border-white/15 sm:first:border-l sm:first:pl-4">
      <div class="flex items-center justify-between gap-2">
        <span class="text-xs text-[var(--text-secondary)]">${esc(quote.name)}</span>
        <span class="font-mono text-[10px] text-[var(--text-tertiary)]">${esc(quote.symbol)}</span>
      </div>
      <div class="mt-3 font-mono text-2xl font-semibold tabular-nums tracking-tight">${esc(formatPrice(quote.price))}</div>
      <div class="mt-1 text-xs">${quoteChangeHtml(quote.change_pct)}</div>
    </article>`;
}

function sectorRows(quotes: UsQuote[]): string {
  const sorted = [...quotes].sort((a, b) => (b.change_pct ?? -Infinity) - (a.change_pct ?? -Infinity));
  const maxAbs = Math.max(1, ...sorted.map((quote) => Math.abs(quote.change_pct ?? 0)));
  if (!sorted.length) return "";
  return sorted
    .map((quote, index) => {
      const pct = quote.change_pct;
      const width = finite(pct) ? Math.max(5, (Math.abs(pct) / maxAbs) * 100) : 0;
      const barTone = (pct ?? 0) >= 0 ? "bg-emerald-600" : "bg-rose-600";
      return `<div class="grid grid-cols-[1.75rem_minmax(0,1fr)_4rem] items-center gap-3 py-3">
            <span class="font-mono text-[10px] text-[var(--text-tertiary)]">${String(index + 1).padStart(2, "0")}</span>
            <div class="min-w-0">
              <div class="flex items-baseline justify-between gap-3">
                <span class="truncate text-sm font-medium">${esc(quote.name)}</span>
                <span class="font-mono text-[10px] text-[var(--text-tertiary)]">${esc(quote.symbol)}</span>
              </div>
              <div class="mt-2 h-1 overflow-hidden rounded-full bg-slate-900/[0.06] dark:bg-white/[0.08]">
                <div class="h-full rounded-full ${barTone}" style="width:${width.toFixed(1)}%"></div>
              </div>
            </div>
            <div class="text-right text-sm">${quoteChangeHtml(pct)}</div>
          </div>`;
    })
    .join("");
}

function companyCard(quote: UsQuote): string {
  return `<article class="bg-[var(--bg)] p-4">
      <div class="flex items-center justify-between gap-2">
        <span class="text-sm font-medium">${esc(quote.name)}</span>
        <span class="font-mono text-[10px] text-[var(--text-tertiary)]">${esc(quote.symbol)}</span>
      </div>
      <div class="mt-4 flex items-end justify-between gap-3">
        <span class="font-mono text-xl font-semibold tabular-nums">$${esc(formatPrice(quote.price))}</span>
        <span class="shrink-0 text-xs">${quoteChangeHtml(quote.change_pct)}</span>
      </div>
    </article>`;
}

export type RenderOptions = {
  /** 客户端传入 Date.now()；构建时传 null，只输出与时钟无关的文案 */
  nowMs: number | null;
  /** 实时刷新失败时的人话错误 */
  error?: string | null;
  /** 正在拉数据（只影响会话指示点） */
  loading?: boolean;
  /** 客户端才会算的市场状态；构建时给 null（SSR 不读时钟） */
  session?: { open: boolean; label: string } | null;
};

const BADGES = {
  dovish: {
    dot: "bg-emerald-500",
    text: "text-emerald-700 dark:text-emerald-400",
    ring: "border-emerald-500/25 bg-emerald-500/[0.07]",
  },
  hawkish: {
    dot: "bg-rose-500",
    text: "text-rose-700 dark:text-rose-400",
    ring: "border-rose-500/25 bg-rose-500/[0.07]",
  },
  neutral: {
    dot: "bg-amber-500",
    text: "text-amber-700 dark:text-amber-400",
    ring: "border-amber-500/25 bg-amber-500/[0.07]",
  },
} as const;

/** 数据完全没有时的骨架（首屏兜底，正常不会走到） */
export function renderUsMarketSkeleton(options: RenderOptions): string {
  return `<div class="space-y-4" aria-live="polite">
    <div class="h-48 animate-pulse rounded-[1.5rem] bg-[var(--bg-soft)]"></div>
    <div class="grid grid-cols-1 gap-4 sm:grid-cols-3">
      ${Array.from({ length: 3 }, () => `<div class="h-72 animate-pulse rounded-[1.35rem] bg-[var(--bg-soft)]"></div>`).join("")}
    </div>
    ${options.error ? `<p class="text-sm text-rose-600 dark:text-rose-400">美股数据暂时拉不到：${esc(options.error)}，稍后再试即可。</p>` : ""}
  </div>`;
}

/**
 * 「今日判读」区（第 1215 轮加，第 1216 轮挪进渲染器）。
 *
 * 为什么必须在渲染器里而不是 Astro 模板里：页面挂载后每 60 秒会拉 `/api/market/us` 重新渲染
 * 整个面板。判读一旦写在模板里，刷新后上方结论还是构建时的，下面数字却变了 —— 同一屏两套数字。
 * 挪进来以后 SSR 和客户端刷新走同一个函数，结论永远跟着当前数据走（债 #18 关闭）。
 */
export function renderMarketWatch(data: UsMarketDashboardData): string {
  const watch: MarketWatch = deriveMarketWatch({
    indices: data.market?.indices ?? [],
    sectors: data.market?.sectors ?? [],
    macro: data.macro ?? null,
  });
  const cards = watch.cards
    .map(
      (card) => `<article class="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-4">
              <h3 class="text-[10px] font-semibold uppercase tracking-[0.24em] text-[var(--text-secondary)]">${esc(card.title)}</h3>
              <p class="mt-2 text-sm font-medium leading-snug text-[var(--text-primary)]">${esc(card.lead)}</p>
              <dl class="mt-3 space-y-1.5">
                ${card.readings
                  .map(
                    (reading) => `<div class="flex items-baseline justify-between gap-2 text-xs">
                    <dt class="text-[var(--text-tertiary)]">${esc(reading.label)}</dt>
                    <dd class="font-mono tabular-nums text-[var(--text-secondary)]">${esc(reading.value)}</dd>
                  </div>`,
                  )
                  .join("")}
              </dl>
              <details class="mt-3 group">
                <summary class="cursor-pointer list-none text-[11px] text-[var(--text-tertiary)] hover:text-section-invest">
                  判断依据 ↓
                </summary>
                <ul class="mt-2 space-y-1 text-[11px] leading-relaxed text-[var(--text-tertiary)]">
                  ${card.basis.map((line) => `<li>${esc(line)}</li>`).join("")}
                </ul>
              </details>
            </article>`,
    )
    .join("");

  return `<section class="mt-8" aria-labelledby="watch-heading">
      <div class="rounded-[1.35rem] border border-[var(--border)] bg-[var(--bg-soft)] p-5 sm:p-6">
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="watch-heading" class="text-lg font-semibold tracking-tight text-[#17324d] dark:text-[#dceaf2]">
            今日判读
          </h2>
          <span class="font-mono text-[11px] text-[var(--text-tertiary)]">规则判读 · 不含预测</span>
        </div>
        <p class="mt-3 text-base leading-relaxed text-[var(--text-primary)] sm:text-lg">${esc(watch.headline)}</p>
        ${watch.caveat ? `<p class="mt-2 text-xs leading-relaxed text-[var(--text-tertiary)]">⚠️ ${esc(watch.caveat)}</p>` : ""}
        <div class="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">${cards}</div>
      </div>
    </section>`;
}

export function renderUsMarketDashboard(data: UsMarketDashboardData, options: RenderOptions): string {
  const { nowMs, error = null, loading = false, session = null } = options;
  const macro: UsMacroData | null = data.macro ?? null;
  const market = data.market ?? null;
  const judgement = deriveUsMacroJudgement({
    cpi: macro?.cpi ?? { actual: null, expected: null, previous: null },
    payroll: macro?.payroll ?? { actual: null, expected: null, previous: null },
    unemployment: macro?.unemployment ?? { actual: null, expected: null, previous: null },
  });
  const badge = BADGES[judgement.stance];
  const consensusAge = nowMs === null ? null : describeIsoSnapshot(macro?.consensus?.updated_at ?? null, nowMs, { severeAfterDays: 60 });

  const sessionDot = loading
    ? "animate-pulse bg-amber-500"
    : session
      ? session.open
        ? "bg-emerald-500"
        : "bg-slate-400"
      : "bg-slate-400";
  const sessionText = session?.label ?? "";
  const macroStaleNote = macro?.stale
    ? `<p class="mt-4 rounded-xl border border-[#b24a3a]/25 bg-[#b24a3a]/8 px-3.5 py-2.5 text-sm leading-relaxed text-[#8c3a2d] dark:border-[#e8a396]/30 dark:bg-[#e8a396]/10 dark:text-[#f0b8ab]">
          ⚠️ 宏观数据停在 <span class="font-mono">${esc(absoluteStamp(macro.fetched_at))}</span>：上面这个「当前状态」和下面的 CPI / 非农
          都是那一刻之前的数字（CPI 参考期 ${esc(macro.cpi?.reference ?? "—")}、非农 ${esc(macro.payroll?.reference ?? "—")}），
          <strong class="font-semibold">不代表最新月份</strong>。
        </p>`
    : "";

  const macroCards = macro
    ? `<div class="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
        ${macroCard("Inflation", "CPI", macro.cpi, (value) => formatPercent(value), "同比，未经季调")}
        ${macroCard("Employment", "非农", macro.payroll, formatPayroll, "就业人数月增量，季调")}
        <article class="rounded-[1.35rem] border p-5 ${badge.ring}">
          <p class="text-[10px] font-semibold uppercase tracking-[0.24em] text-[var(--text-secondary)]">Combined Read</p>
          <div class="mt-4 flex items-center gap-3">
            <span class="h-3 w-3 rounded-full ${badge.dot}"></span>
            <h3 class="text-3xl font-semibold tracking-tight ${badge.text}">${esc(judgement.label)}</h3>
          </div>
          <p class="mt-5 text-sm leading-7 text-[var(--text-secondary)]">${esc(judgement.summary)}</p>
          <div class="mt-5 border-t border-current/10 pt-3 text-[11px] leading-relaxed text-[var(--text-secondary)]">
            失业率 ${esc(formatPercent(macro.unemployment.actual))} · 核心 CPI ${esc(formatPercent(macro.core_cpi.actual))}
            ${judgement.confidence === "limited" ? `<span class="ml-1 font-medium text-amber-800 dark:text-amber-300">· 低置信度</span>` : ""}
          </div>
        </article>
      </div>`
    : `<div class="mt-4 rounded-2xl border border-dashed border-rose-500/30 p-6 text-sm text-rose-700 dark:text-rose-300">美国宏观数据暂不可用。</div>`;

  const trends = macro
    ? `<section aria-labelledby="us-trends-title">
        <div class="mb-4 flex items-end justify-between gap-4">
          <div>
            <p class="text-[10px] font-semibold uppercase tracking-[0.24em] text-[#64748b] dark:text-[#94a3b8]">12 Month Tape</p>
            <h2 id="us-trends-title" class="mt-1 text-2xl font-semibold tracking-tight">最近 12 个月趋势</h2>
          </div>
          <span class="text-[10px] text-[var(--text-tertiary)]">不同指标发布日期可能相差一个月</span>
        </div>
        <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
          ${TREND_CHARTS.map((chart) => trendCard(chart, macro.trends[chart.key] ?? [])).join("")}
        </div>
      </section>`
    : "";

  const indices = market
    ? `<div class="grid grid-cols-1 gap-5 border-y border-slate-900/10 py-5 dark:border-white/10 sm:grid-cols-2 lg:grid-cols-4 lg:gap-0">
        ${market.indices.map(indexCard).join("")}
      </div>`
    : `<div class="rounded-2xl border border-dashed border-rose-500/30 p-6 text-sm text-rose-700 dark:text-rose-300">美国市场行情暂不可用。</div>`;

  const sectorSection = market
    ? `<section class="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]" aria-label="热门板块和大型公司">
        <div>
          <div class="mb-4">
            <p class="text-[10px] font-semibold uppercase tracking-[0.24em] text-[#64748b] dark:text-[#94a3b8]">Sector Pulse</p>
            <h2 class="mt-1 text-2xl font-semibold tracking-tight">热门板块</h2>
            <p class="mt-1 text-xs text-[var(--text-tertiary)]">标普行业 ETF 当日涨跌排序</p>
          </div>
          <div class="divide-y divide-slate-900/10 dark:divide-white/10">${sectorRows(market.sectors)}</div>
        </div>
        <div>
          <div class="mb-4">
            <p class="text-[10px] font-semibold uppercase tracking-[0.24em] text-[#64748b] dark:text-[#94a3b8]">Mega Caps</p>
            <h2 class="mt-1 text-2xl font-semibold tracking-tight">大型公司</h2>
            <p class="mt-1 text-xs text-[var(--text-tertiary)]">核心科技与平台公司观察池</p>
          </div>
          <div class="grid grid-cols-1 gap-px overflow-hidden rounded-2xl border border-slate-900/10 bg-slate-900/10 dark:border-white/10 dark:bg-white/10 sm:grid-cols-2">
            ${market.companies.map(companyCard).join("")}
          </div>
        </div>
      </section>`
    : "";

  const marketStale = market?.stale
    ? (() => {
        const snap = nowMs === null
          ? { text: absoluteStamp(market.quote_ts ?? data.ts), severe: false }
          : describeSnapshot(market.quote_ts ?? data.ts, nowMs);
        return `<span class="mr-2 text-amber-700 dark:text-amber-400">行情为 ${esc(snap.text)} 的缓存快照${snap.severe ? "，不是当前行情" : ""}。</span>`;
      })()
    : "";
  const macroStaleFooter = macro?.stale
    ? (() => {
        const snap = nowMs === null
          ? { text: absoluteStamp(macro.fetched_at), severe: false }
          : describeSnapshot(macro.fetched_at, nowMs);
        return `<span class="mr-2 text-amber-700 dark:text-amber-400">宏观数据自 ${esc(snap.text)} 起未更新${snap.severe ? "，CPI/非农的参考期可能已过时" : ""}。</span>`;
      })()
    : "";

  return `<div class="space-y-12" aria-live="polite">
    ${renderMarketWatch(data)}
      <section aria-labelledby="us-thermometer-title">
        <div class="rounded-[1.6rem] border border-[#17324d]/15 bg-[#f4f1e8] px-5 py-7 text-[#13283b] shadow-[0_26px_80px_rgba(23,50,77,0.08)] dark:border-white/10 dark:bg-[#14202b] dark:text-[#edf4f7] sm:px-8 sm:py-9">
          <div class="flex flex-col justify-between gap-6 sm:flex-row sm:items-end">
            <div>
              <p class="text-[10px] font-semibold uppercase tracking-[0.3em] text-[#b24a3a] dark:text-[#e8a396]">United States · Macro Pulse</p>
              <h2 id="us-thermometer-title" class="mt-3 font-serif text-3xl tracking-tight sm:text-4xl">🇺🇸 美国经济温度计</h2>
              <p class="mt-4 text-base leading-relaxed text-[#405467] dark:text-[#b8c7d2] sm:text-lg">
                当前状态：${esc(judgement.employment)} <span class="mx-1 text-[#a97824]">/</span> ${esc(judgement.inflation)} <span class="mx-1 text-[#a97824]">/</span> ${esc(judgement.policy)}
              </p>
              ${macroStaleNote}
            </div>
            <div class="flex items-center gap-3 text-xs text-[#475569] dark:text-[#9fb0bd]" data-us-session${session ? "" : " hidden"}>
              <span class="h-2 w-2 rounded-full ${sessionDot}" data-us-session-dot></span>
              <span data-us-session-label>${esc(sessionText)}</span>
            </div>
          </div>
        </div>
        ${macroCards}
      </section>

      ${trends}

      <section aria-labelledby="us-indices-title">
        <div class="mb-4 flex items-end justify-between gap-4">
          <div>
            <p class="text-[10px] font-semibold uppercase tracking-[0.24em] text-[#64748b] dark:text-[#94a3b8]">Market Benchmarks</p>
            <h2 id="us-indices-title" class="mt-1 text-2xl font-semibold tracking-tight">美股大盘</h2>
          </div>
          <span class="font-mono text-[10px] text-[var(--text-tertiary)]">延迟行情 · ${esc(formatQuoteTime(market?.quote_ts, nowMs))}</span>
        </div>
        ${indices}
      </section>

      ${sectorSection}

      <section class="border-t border-slate-900/10 pt-4 text-[11px] leading-6 text-[var(--text-tertiary)] dark:border-white/10" aria-label="数据来源和质量说明">
        <p>
          宏观实际值与历史序列：<a class="underline decoration-current/30 underline-offset-2 hover:text-[var(--text)]" href="${esc(macro?.source_url ?? "https://www.bls.gov/developers/api_signature_v2.htm")}" target="_blank" rel="noreferrer">美国劳工统计局 BLS</a>
          ${macro?.consensus?.source
            ? ` · 一致预期：<a class="underline decoration-current/30 underline-offset-2 hover:text-[var(--text)]" href="${esc(macro.consensus.source_url ?? "https://tradingeconomics.com/united-states/calendar")}" target="_blank" rel="noreferrer">${esc(macro.consensus.source)}</a>${consensusAge?.severe ? `<span class="ml-1 text-amber-700 dark:text-amber-400">（数据为 ${esc(consensusAge.text)}）</span>` : ""}`
            : ""}
          ${market ? ` · 行情：<a class="underline decoration-current/30 underline-offset-2 hover:text-[var(--text)]" href="${esc(market.source_url)}" target="_blank" rel="noreferrer">东方财富公开延迟行情</a>` : ""}。
        </p>
        <p>
          ${market?.partial ? `<span class="mr-2 text-amber-700 dark:text-amber-400">行情覆盖 ${esc(String(market.succeeded))}/${esc(String(market.requested))}，缺失项保留为“—”。</span>` : ""}
          ${marketStale}
          ${macroStaleFooter}
          ${error ? `<span class="mr-2 text-amber-700 dark:text-amber-400">实时刷新暂时失败：${esc(error)}。</span>` : ""}
          数据仅供研究记录，不构成投资建议。
        </p>
      </section>
    </div>`;
}
