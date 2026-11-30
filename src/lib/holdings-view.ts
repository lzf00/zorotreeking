/**
 * 基金持仓估值块的 HTML 渲染器（第 237 轮）。
 *
 * 这是最后一个 React 岛（369 行）。它比第 236 轮搬的那四个难一点，因为要算估值：
 * 净值市值 / 当日盈亏 / 累计盈亏 / 覆盖率，全部来自 `portfolio-valuation.ts` 的纯函数。
 * 但结构还是同一套：**一个纯渲染器，构建时与轮询后共用**。
 *
 * 两个必须守住的历史结论（别在重构里丢）：
 *  1. 不要「行情还没到就不渲染表格」：第 67 轮线上 CLS 0.069–0.073 全来自 420px 骨架屏
 *     水合后长到 ~1000px。持仓的代码/名称/份额是构建时就有的，缺的净值格子显示破折号。
 *  2. 时钟文案（净值发布窗口）只能由客户端给：构建时传 `inNavWindow: null`。
 */
import {
  formatChinaMarketTime,
  isFundNavRefreshWindow,
} from "./china-market";
import {
  formatSignedCurrency,
  normalizePublishedFundQuote,
  summarizePortfolioValuation,
  valueFundPosition,
  type PublishedFundQuote,
} from "./portfolio-valuation";
import { marketLabels, type MarketLang, type MarketLabels } from "./market-i18n";
import { escapeHtml as esc } from "./html";
import type { RenderOptions } from "./invest-widgets-view";

export type Holding = {
  symbol: string;
  name: string;
  nameEn?: string;
  shares: number;
  costAvg: number;
  initialCapital?: number;
  baselineDate?: string;
  subscriptionFeePct?: number;
};

export type FundQuote = {
  code: string;
  name?: string | null;
  nav?: number | null;
  nav_date?: string | null;
  unit_nav?: number | null;
  unit_nav_date?: string | null;
  previous_unit_nav?: number | null;
  previous_unit_nav_date?: string | null;
  cumulative_nav?: number | null;
  day_pct?: number | null;
  source?: string | null;
  quality_issues?: string[];
  stale?: boolean;
};

export type DataMode = "placeholder" | "simulation" | "actual";

export type HoldingsState = {
  holdings: Holding[];
  dataMode: DataMode;
  simulationStartDate?: string;
  quotes: Record<string, FundQuote> | null;
  updated: number | null;
  error: string | null;
  loading: boolean;
  partial: { succeeded: number; requested: number } | null;
};

export type HoldingsOptions = RenderOptions & {
  /** 净值发布窗口：客户端传 isFundNavRefreshWindow()，构建时传 null（不输出这类文案） */
  inNavWindow?: boolean | null;
};

type Row = {
  h: Holding;
  q: PublishedFundQuote | null;
  nav: number | null;
  pct: number | null;
  marketValue: number | null;
  costValue: number | null;
  pnl: number | null;
  pnlPct: number | null;
  todayPnl: number | null;
  valuedShares: number | null;
};

const fmt = (value: number, digits = 2): string => {
  if (!Number.isFinite(value)) return "—";
  return value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
};

export function computeHoldingRows(holdings: Holding[], quotes: Record<string, FundQuote> | null, dataMode: DataMode): Row[] {
  return holdings.map((h) => {
    const rawQuote = quotes?.[h.symbol];
    const q = normalizePublishedFundQuote(rawQuote, h.symbol);
    const valuation = q ? valueFundPosition(h, q, dataMode) : null;
    const marketValue = valuation?.marketValue ?? null;
    const costValue =
      valuation?.costValue ??
      (dataMode === "actual" ? h.costAvg * h.shares : dataMode === "simulation" ? (h.initialCapital ?? null) : null);
    const pnl = marketValue != null && costValue != null ? marketValue - costValue : null;
    return {
      h,
      q,
      nav: valuation?.nav ?? null,
      pct: valuation?.dayPct ?? null,
      marketValue,
      costValue,
      pnl,
      pnlPct: marketValue != null && costValue != null && costValue > 0 ? (marketValue / costValue - 1) * 100 : null,
      todayPnl: valuation?.dayPnl ?? null,
      valuedShares: valuation?.valuedShares ?? null,
    };
  });
}

function card(label: string, value: string, sub?: string, color?: string): string {
  return `<div class="rounded-2xl bg-[var(--bg-soft)] p-4">
      <div class="text-xs text-[var(--text-tertiary)] mb-1">${esc(label)}</div>
      <div class="text-xl font-semibold tabular-nums leading-none mb-1"${color ? ` style="color:${color}"` : ""}>${esc(value)}</div>
      ${sub ? `<div class="text-xs text-[var(--text-tertiary)] tabular-nums">${esc(sub)}</div>` : ""}
    </div>`;
}

function tint(value: number | null): string | undefined {
  if (value == null) return undefined;
  return value > 0 ? "var(--market-up)" : value < 0 ? "var(--market-down)" : undefined;
}

function noteBox(text: string, kind: "amber" | "blue" = "amber", role: "note" | "status" = "note"): string {
  const palette =
    kind === "blue"
      ? "border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-300"
      : "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300";
  return `<div role="${role}" class="rounded-lg border ${palette} px-3 py-2 text-xs leading-relaxed">${text}</div>`;
}

export function renderLiveHoldings(state: HoldingsState, options: HoldingsOptions): string {
  const L: MarketLabels = marketLabels(options.lang);
  const { holdings, dataMode } = state;
  const rows = computeHoldingRows(holdings, state.quotes, dataMode);
  const summary = summarizePortfolioValuation(rows);
  const publishedNavCount = rows.filter((row) => row.q !== null).length;
  const hasMV = summary.valuedCount > 0;
  const hasTodayValue = summary.todayCount > 0;
  const valuationCoverage = L.valuationCoverage(summary.valuedCount, rows.length);
  const navDates = [...new Set(rows.map((row) => row.q?.navDate).filter(Boolean))].sort();
  const baselineDates = [...new Set(rows.map((row) => row.h.baselineDate).filter(Boolean))].sort();
  const qualityIssues = [...new Set(rows.flatMap((row) => row.q?.qualityIssues ?? []))];
  const navDateSummary =
    navDates.length === 0
      ? L.none
      : navDates.length === 1
        ? (navDates[0] ?? L.none)
        : L.dateRange(navDates[0] ?? L.none, navDates[navDates.length - 1] ?? L.none);
  const holdingsFailure = !state.quotes && state.error !== null;

  const banners: string[] = [];
  if (dataMode === "placeholder") banners.push(noteBox(esc(L.placeholderNote)));
  if (dataMode === "simulation") {
    banners.push(
      noteBox(esc(L.simulationNote(state.simulationStartDate ?? "2026-02-01", baselineDates[0] ?? L.none)), "blue"),
    );
  }
  if (state.error) {
    banners.push(
      noteBox(
        `<span>${esc(holdingsFailure ? L.holdingsLoadFailed : L.refreshFailedKeep)}${esc(state.error)}${esc(L.sentenceEnd)}</span><button type="button" data-invest-retry class="underline ml-1">${esc(L.retry)}</button>`,
        "amber",
        "status",
      ),
    );
  }
  if (qualityIssues.length > 0) {
    banners.push(
      noteBox(
        esc(L.qualityTitle) +
          (qualityIssues.includes("nav_date_regression") ? esc(L.qualityNavRegression) : "") +
          (qualityIssues.includes("large_nav_move") ? esc(L.qualityLargeMove) : "") +
          (qualityIssues.includes("reported_day_pct_mismatch") ? esc(L.qualityPctMismatch) : ""),
        "amber",
        "status",
      ),
    );
  }

  const summaryCards =
    dataMode !== "placeholder"
      ? [
          card(
            dataMode === "simulation" ? L.mvSimulated : L.mvNav,
            hasMV ? `¥${fmt(summary.totalMarketValue, 0)}` : L.none,
            hasMV ? valuationCoverage : L.waitingQuotes,
          ),
          card(
            L.todayPnl,
            hasTodayValue ? formatSignedCurrency(summary.todayPnl, 2) : L.none,
            summary.todayPnlPct !== null ? `${summary.todayPnlPct >= 0 ? "+" : ""}${fmt(summary.todayPnlPct, 2)}%` : L.none,
            tint(summary.todayPnl),
          ),
          card(
            dataMode === "simulation" ? L.totalPnlSimulated : L.totalPnl,
            hasMV ? formatSignedCurrency(summary.totalPnl, 0) : L.none,
            summary.totalPnlPct !== null ? `${summary.totalPnlPct >= 0 ? "+" : ""}${fmt(summary.totalPnlPct, 2)}%` : L.none,
            tint(summary.totalPnl),
          ),
          card(
            dataMode === "simulation" ? L.capitalSimulated : L.holdingCount,
            dataMode === "simulation" ? `¥${fmt(summary.totalCost, 0)}` : String(holdings.length),
            dataMode === "simulation" ? L.perFund(holdings.length) : L.costOccupied(fmt(summary.totalCost, 0)),
          ),
        ].join("")
      : [
          card(L.dataMethod, L.officialNav, L.noIntradayEstimate),
          card(L.navCoverage, `${publishedNavCount}/${rows.length}`, L.exactCodeMatch),
          card(L.latestNavDate, navDateSummary, L.perFundAnnouncement),
          card(L.fundCount, String(holdings.length), L.notLinked),
        ].join("");

  const head =
    `<th scope="col" class="text-left p-2 sm:p-3 font-semibold">${esc(L.colCode)}</th>` +
    `<th scope="col" class="text-left p-2 sm:p-3 font-semibold">${esc(L.colFund)}</th>` +
    (dataMode !== "placeholder"
      ? `<th scope="col" class="hidden sm:table-cell text-right p-2 sm:p-3 font-semibold">${esc(dataMode === "simulation" ? L.colSharesSimulated : L.colShares)}</th>` +
        `<th scope="col" class="hidden sm:table-cell text-right p-2 sm:p-3 font-semibold">${esc(dataMode === "simulation" ? L.colBaselineNav : L.colCostNav)}</th>`
      : "") +
    `<th scope="col" class="text-right p-2 sm:p-3 font-semibold">${esc(L.colNav)}</th>` +
    `<th scope="col" class="text-right p-2 sm:p-3 font-semibold">${esc(L.colNavChange)}</th>` +
    (dataMode !== "placeholder"
      ? `<th scope="col" class="text-right p-2 sm:p-3 font-semibold">${esc(dataMode === "simulation" ? L.colMvSimulated : L.colMv)}</th>` +
        `<th scope="col" class="text-right p-2 sm:p-3 font-semibold">${esc(L.colPnl)}</th>`
      : "");

  const body = rows
    .map((row) => {
      const pctColor = row.pct == null ? "var(--text-tertiary)" : row.pct > 0 ? "var(--market-up)" : row.pct < 0 ? "var(--market-down)" : "var(--text-tertiary)";
      const pnlColor = row.pnl == null ? "var(--text-tertiary)" : row.pnl > 0 ? "var(--market-up)" : row.pnl < 0 ? "var(--market-down)" : "var(--text-tertiary)";
      const displayName = options.lang === "en" ? (row.h.nameEn ?? row.h.name) : row.h.name;
      const cells = [
        `<td class="p-2 sm:p-3 font-mono text-xs">${esc(row.h.symbol)}</td>`,
        `<td class="p-2 sm:p-3 max-w-[110px] sm:max-w-[180px] truncate" title="${esc(displayName)}">${esc(displayName)}</td>`,
      ];
      if (dataMode !== "placeholder") {
        cells.push(
          `<td class="hidden sm:table-cell p-2 sm:p-3 text-right tabular-nums"><div>${esc(row.valuedShares != null ? fmt(row.valuedShares, 2) : L.none)}</div>${
            dataMode === "simulation" && row.h.initialCapital != null
              ? `<div class="mt-0.5 text-[10px] text-[var(--text-tertiary)]">${esc(L.principal(fmt(row.h.initialCapital, 0)))}</div>`
              : ""
          }</td>`,
        );
        cells.push(
          `<td class="hidden sm:table-cell p-2 sm:p-3 text-right tabular-nums text-[var(--text-secondary)]"><div>${esc(fmt(row.h.costAvg, 4))}</div>${
            dataMode === "simulation" && row.h.baselineDate
              ? `<div class="mt-0.5 text-[10px] text-[var(--text-tertiary)]">${esc(row.h.baselineDate)}</div>`
              : ""
          }</td>`,
        );
      }
      cells.push(
        `<td class="p-2 sm:p-3 text-right tabular-nums"><div>${esc(row.nav != null ? fmt(row.nav, 4) : L.none)}</div>${
          row.q?.navDate ? `<div class="mt-0.5 text-[10px] text-[var(--text-tertiary)]">${esc(row.q.navDate)}</div>` : ""
        }</td>`,
      );
      cells.push(
        `<td class="p-2 sm:p-3 text-right tabular-nums" style="color:${pctColor}">${esc(row.pct != null ? `${row.pct > 0 ? "+" : ""}${fmt(row.pct, 2)}%` : L.none)}</td>`,
      );
      if (dataMode !== "placeholder") {
        cells.push(`<td class="p-2 sm:p-3 text-right tabular-nums">${esc(row.marketValue != null ? `¥${fmt(row.marketValue, 0)}` : L.none)}</td>`);
        cells.push(
          `<td class="p-2 sm:p-3 text-right tabular-nums" style="color:${pnlColor}">${esc(
            row.pnl != null && row.pnlPct != null
              ? `${formatSignedCurrency(row.pnl, 0)}  (${row.pnlPct >= 0 ? "+" : ""}${fmt(row.pnlPct, 2)}%)`
              : L.none,
          )}</td>`,
        );
      }
      return `<tr class="border-t border-[var(--border)]">${cells.join("")}</tr>`;
    })
    .join("");

  const footer: string[] = [
    `${esc(L.holdingsSource)} · ${esc(L.navDateLabel)} ${esc(navDateSummary)} · ${esc(L.apiResponse)} ${esc(
      state.updated ? formatChinaMarketTime(state.updated) : L.none,
    )}`,
  ];
  if (options.inNavWindow != null) {
    footer.push(`<span class="ml-2">${esc(options.inNavWindow ? L.inNavWindow : L.outNavWindow)}</span>`);
  }
  if (dataMode === "simulation") {
    footer.push(`<span class="ml-2">${esc(L.simulationStart(state.simulationStartDate ?? "2026-02-01"))}</span>`);
  }
  if (state.partial) {
    footer.push(
      `<span class="ml-2 text-amber-700 dark:text-amber-400">${esc(L.partialMissing(state.partial.succeeded, state.partial.requested))}</span>`,
    );
  }
  if (state.loading) footer.push(`<span class="ml-2">…</span>`);

  return `<div class="space-y-4">
      ${banners.join("")}
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">${summaryCards}</div>
      <div class="rounded-2xl border border-[var(--border)] overflow-hidden">
        <div class="overflow-x-auto min-w-0 max-w-full" tabindex="0" role="group">
          <table class="w-full text-sm">
            <thead class="bg-[var(--bg-soft)] text-xs text-[var(--text-secondary)]"><tr>${head}</tr></thead>
            <tbody>${body}</tbody>
          </table>
        </div>
      </div>
      <p class="text-[11px] text-[var(--text-tertiary)] font-mono tracking-wide">${footer.join("")}</p>
    </div>`;
}

/** 客户端用：把接口返回折算成 `partial` 与 `quotes`，顺带算出错误文案 */
export function applyFundQuotes(
  holdings: Holding[],
  payload: any,
  L: MarketLabels,
): { quotes: Record<string, FundQuote>; partial: { succeeded: number; requested: number } | null } {
  const requested = new Set(holdings.map((holding) => holding.symbol));
  const map: Record<string, FundQuote> = {};
  for (const fund of payload?.funds ?? []) {
    if (fund && typeof fund.code === "string" && requested.has(fund.code) && !map[fund.code]) map[fund.code] = fund;
  }
  if (Object.keys(map).length === 0) throw new Error(L.holdingsBadShape);
  const validCount = holdings.filter((holding) => normalizePublishedFundQuote(map[holding.symbol], holding.symbol)).length;
  return {
    quotes: map,
    partial: validCount < holdings.length ? { succeeded: validCount, requested: holdings.length } : null,
  };
}

/** 客户端用判断「当前是否在净值发布窗口」；构建时不要调用 */
export const navWindowOpen = (): boolean => isFundNavRefreshWindow();
