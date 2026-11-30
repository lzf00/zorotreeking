/**
 * `/invest/` 五个实时区块的 HTML 渲染器（第 236 轮）。
 *
 * 和 `/invest/us-market/` 同一套路（第 235 轮）：**一个纯函数渲染器，构建时与轮询后共用**。
 * 这些区块原来各是一个 React 岛，加起来 709 行；它们的共同点很鲜明：
 *   - SSR 时用构建快照画内容（`loadInvestDashboard` 已经在页面里备好了）
 *   - 进页面拉一次接口，拿到新数据后把同一块内容换掉
 *   - 都依赖「现在几点」（非交易时段提示、快照是否今日）—— 所以 `nowMs` 由调用方注入
 *
 * 这轮搬过来的是 4 个（指数 / 情绪 / 板块 / 个股聚焦，共 5 个岛）；持仓估值块
 * （`LiveHoldings`，369 行）逻辑更重，留到下一轮。渲染器不读时钟、不碰 DOM，
 * 构建时传 `nowMs: null`、客户端传 `Date.now()` 与 `closed` 标记。
 */
import {
  classifyLaggingSectors,
} from "./market-quality";
import { formatChinaMarketTime, formatSnapshotWithFreshness } from "./china-market";
import { formatYi, indexName, marketLabels, sectorName, type MarketLang, type MarketLabels } from "./market-i18n";
import { escapeHtml as esc } from "./html";

export type RenderOptions = {
  /** 客户端传 Date.now()；构建时传 null（只输出与时钟无关的文案） */
  nowMs: number | null;
  lang: MarketLang;
  /** 「非交易时段」提示：只有客户端能判断（读时钟），构建时传 false */
  closed?: boolean;
};

export type Index = {
  code: string;
  name: string;
  market: "A" | "HK" | "US";
  price: number | null;
  change: number | null;
  change_pct: number | null;
};

export type IndicesState = {
  indices: Index[] | null;
  updated: number | null;
  source: "live" | "wind_snapshot";
  error: string | null;
  loading: boolean;
};

export type SentimentState = {
  data: {
    ok: boolean;
    ts: number;
    turnover?: { sh: number; sz: number; total: number };
    // 构建快照只带涨跌停家数（Wind 快照里没有全量宽度），所以宽度字段是可选的
    breadth?: Partial<{
      total: number;
      ups: number;
      downs: number;
      flats: number;
      limit_up: number;
      limit_up_breakdown: { "10cm": number; "20cm": number };
      limit_down: number;
      limit_down_breakdown: { "10cm": number; "20cm": number };
    }> & { limit_up: number; limit_down: number };
    stale?: boolean;
    error?: string;
  } | null;
  error: string | null;
};

export type Sector = { code: string; name: string; price: number | null; change_pct: number | null };

export type SectorsState = {
  data: {
    ok: boolean;
    ts: number;
    total?: number;
    top_up?: Sector[];
    top_down?: Sector[];
    stale?: boolean;
    source?: string;
    error?: string;
  } | null;
  error: string | null;
};

export type StockSeed = { secid: string; display_name?: string; note?: string };

export type Quote = {
  secid: string;
  code: string;
  name: string | null;
  price: number | null;
  change: number | null;
  change_pct: number | null;
};

export type SpotlightState = {
  stocks: StockSeed[];
  quotes: Record<string, Quote> | null;
  updated: number | null;
  source: string;
  error: string | null;
};

const num = (value: number | null | undefined, digits = 2): string =>
  value == null ? "—" : value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });

const signed = (value: number | null | undefined): string => (value != null && value > 0 ? "+" : "");

/** 涨跌配色：A 股红涨绿跌，用 CSS 变量（跟站点主题一致） */
function pctColor(value: number | null | undefined): string {
  if (value == null) return "var(--text-tertiary)";
  return value > 0 ? "var(--market-up)" : value < 0 ? "var(--market-down)" : "var(--text-tertiary)";
}

function retryButton(L: MarketLabels): string {
  return `<button type="button" data-invest-retry class="underline ml-1">${esc(L.retry)}</button>`;
}

function errorBox(text: string, L: MarketLabels): string {
  return `<div class="rounded-2xl bg-[var(--bg-soft)] p-5 text-sm text-[var(--text-tertiary)]">${esc(text)}${retryButton(L)}</div>`;
}

/** 指数卡：名字截断成一行，卡片高度与名字长度无关（第 71 轮归因的 CLS 0.074） */
function indexCard(item: Index, lang: MarketLang): string {
  const color = pctColor(item.change_pct);
  const arrow = (item.change_pct ?? 0) > 0 ? "▲" : (item.change_pct ?? 0) < 0 ? "▼" : "—";
  return `<div class="rounded-2xl bg-[var(--bg-soft)] hover:bg-[var(--bg-soft-2)] transition-colors p-4 min-h-[92px]">
      <div class="flex items-center justify-between gap-2 mb-2">
        <span class="text-xs text-[var(--text-tertiary)] truncate" title="${esc(indexName(item.code, item.name, lang))}">${esc(indexName(item.code, item.name, lang))}</span>
        <span class="text-[10px] font-mono text-[var(--text-secondary)]">${esc(item.market)}</span>
      </div>
      <div class="text-xl font-semibold tabular-nums leading-none mb-2">${esc(num(item.price))}</div>
      <div class="text-xs tabular-nums" style="color:${color}">${arrow} ${esc(signed(item.change))}${esc(num(item.change))} (${esc(signed(item.change_pct))}${esc(num(item.change_pct))}%)</div>
    </div>`;
}

export function renderIndices(state: IndicesState, options: RenderOptions): string {
  const L = marketLabels(options.lang);
  if (!state.indices && state.error) {
    return errorBox(`${L.indicesLoadFailed}${state.error}${L.sentenceEnd}`, L);
  }
  if (!state.indices) {
    return `<div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-3">${Array.from({ length: 7 }, () => `<div class="rounded-2xl bg-[var(--bg-soft)] p-4 h-[92px] animate-pulse"></div>`).join("")}</div>`;
  }

  const mounted = options.nowMs !== null;
  const stamp = state.updated
    ? state.source === "live"
      ? formatChinaMarketTime(state.updated)
      : formatSnapshotWithFreshness(state.updated, mounted ? new Date(options.nowMs as number) : null)
    : L.none;
  const parts = [
    `${esc(L.sourcePrefix)}${esc(state.source === "live" ? L.sourceEastmoney : L.sourceWindSnapshot)} · ${esc(state.source === "live" ? L.apiResponse : L.snapshotTime)} ${esc(stamp)}`,
  ];
  if (state.source === "wind_snapshot") {
    parts.push(`<span class="ml-2 text-amber-700 dark:text-amber-400">${esc(L.liveNotUpdated)}</span>`);
  }
  if (options.closed) parts.push(`<span class="ml-2">${esc(L.marketClosedNote)}</span>`);
  if (state.loading) parts.push(`<span class="ml-2">…</span>`);

  return `<section>
      <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-3">${state.indices.map((item) => indexCard(item, options.lang)).join("")}</div>
      <p class="mt-3 text-[11px] text-[var(--text-tertiary)] font-mono tracking-wide min-h-[34px]">${parts.join("")}</p>
    </section>`;
}

function fmtYi(value: number, lang: MarketLang): string {
  if (value <= 0) return "—";
  return formatYi(value / 1e8, lang);
}

export function renderMarketSentiment(state: SentimentState, options: RenderOptions): string {
  const L = marketLabels(options.lang);
  if (!state.data && state.error) {
    return errorBox(`${L.loadFailedPrefix(L.sectionSentiment)}${state.error}${L.sentenceEnd}`, L);
  }
  if (!state.data) {
    return `<div class="grid grid-cols-1 sm:grid-cols-3 gap-3">${[1, 2, 3].map(() => `<div class="rounded-2xl bg-[var(--bg-soft)] h-[180px] animate-pulse"></div>`).join("")}</div>`;
  }

  const { breadth } = state.data;
  const turnover = state.data.turnover;
  const breadthTotal = breadth?.total ?? 0;
  const breadthUps = breadth?.ups ?? 0;
  const breadthDowns = breadth?.downs ?? 0;
  const breadthFlats = breadth?.flats ?? 0;
  const upRate = breadthTotal > 0 ? (breadthUps / breadthTotal) * 100 : 0;
  const downRate = breadthTotal > 0 ? (breadthDowns / breadthTotal) * 100 : 0;
  const flatRate = breadthTotal > 0 ? (breadthFlats / breadthTotal) * 100 : 0;
  const missingBreadth = !breadth;

  const breadthBody = missingBreadth
    ? `<div class="text-sm text-[var(--text-tertiary)]">${esc(L.breadthMissing)}</div>`
    : `<div class="flex flex-wrap items-baseline gap-x-3 gap-y-1 mb-3 tabular-nums">
          <span class="text-2xl font-semibold" style="color:var(--market-up)">${esc(String(breadthUps))}</span>
          <span class="text-[var(--text-tertiary)]">/</span>
          <span class="text-2xl font-semibold" style="color:var(--market-down)">${esc(String(breadthDowns))}</span>
          <span class="text-xs text-[var(--text-tertiary)] ml-auto">${esc(L.flatShort(breadthFlats))}</span>
        </div>
        <div class="flex h-2 rounded-full overflow-hidden bg-[var(--border)] mb-2">
          <div style="width:${upRate}%;background:#dc2626"></div>
          <div style="width:${flatRate}%;background:#9ca3af"></div>
          <div style="width:${downRate}%;background:#16a34a"></div>
        </div>
        <div class="text-[11px] text-[var(--text-tertiary)] tabular-nums">${esc(L.breadthRates(upRate.toFixed(1), flatRate.toFixed(1), downRate.toFixed(1)))}</div>`;

  const limitBody = missingBreadth
    ? `<div class="text-sm text-[var(--text-tertiary)]">${esc(L.limitMissing)}</div>`
    : `<div class="flex flex-wrap items-baseline gap-x-3 gap-y-1 mb-3 tabular-nums">
          <span class="text-2xl font-semibold" style="color:var(--market-up)">${esc(String(breadth!.limit_up))}</span>
          <span class="text-[var(--text-tertiary)]">/</span>
          <span class="text-2xl font-semibold" style="color:var(--market-down)">${esc(String(breadth!.limit_down))}</span>
        </div>
        <div class="text-xs text-[var(--text-secondary)] space-y-1 tabular-nums">
          ${breadth!.limit_up_breakdown ? `<div class="flex justify-between"><span>${esc(L.limitUp)}</span><span style="color:var(--market-up)">${esc(String(breadth!.limit_up_breakdown["10cm"]))} / ${esc(String(breadth!.limit_up_breakdown["20cm"]))}</span></div>` : ""}
          ${breadth!.limit_down_breakdown ? `<div class="flex justify-between"><span>${esc(L.limitDown)}</span><span style="color:var(--market-down)">${esc(String(breadth!.limit_down_breakdown["10cm"]))} / ${esc(String(breadth!.limit_down_breakdown["20cm"]))}</span></div>` : ""}
        </div>`;

  return `<div>
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div class="rounded-2xl bg-[var(--bg-soft)] p-5">
          <div class="text-xs text-[var(--text-tertiary)] mb-3">${esc(L.turnoverTitle)}${turnover ? "" : `<span class="ml-2 text-[10px]">${esc(options.lang === "zh" ? "更新中" : "updating")}</span>`}</div>
          <div class="text-2xl font-semibold tabular-nums mb-3">${esc(fmtYi(turnover?.total ?? 0, options.lang))}</div>
          <div class="text-xs text-[var(--text-secondary)] space-y-1 tabular-nums">
            <div class="flex justify-between"><span>${esc(L.shanghai)}</span><span>${esc(fmtYi(turnover?.sh ?? 0, options.lang))}</span></div>
            <div class="flex justify-between"><span>${esc(L.shenzhen)}</span><span>${esc(fmtYi(turnover?.sz ?? 0, options.lang))}</span></div>
          </div>
        </div>
        <div class="rounded-2xl bg-[var(--bg-soft)] p-5">
          <div class="text-xs text-[var(--text-tertiary)] mb-3">${esc(L.breadthTitle)} ${breadth ? `<span class="text-[var(--text-secondary)]">${esc(L.breadthCount(breadthTotal))}</span>` : ""}</div>
          ${breadthBody}
        </div>
        <div class="rounded-2xl bg-[var(--bg-soft)] p-5">
          <div class="text-xs text-[var(--text-tertiary)] mb-3">${esc(L.limitTitle)}</div>
          ${limitBody}
        </div>
      </div>
      <p class="mt-3 text-[11px] text-[var(--text-tertiary)] font-mono">${esc(L.sentimentSource)}${state.data.ts ? ` · ${esc(L.apiResponse)} ${esc(formatChinaMarketTime(state.data.ts))}` : ""}${state.data.stale ? `<span class="ml-2" style="color:var(--market-up)">${esc(L.staleNote)}</span>` : ""}</p>
    </div>`;
}

function sectorSourceLabel(data: NonNullable<SectorsState["data"]>, L: MarketLabels): string {
  if (data.source === "sina_hy") return L.sourceSinaSector;
  if (data.source === "eastmoney") return L.sourceEastmoney;
  if (data.stale) return L.sourceSnapshot;
  return L.sourceEastmoney;
}

function sectorList(title: string, items: Sector[], color: string, arrow: string, noData: string, lang: MarketLang): string {
  const rows = items.length
    ? items
        .map(
          (item, index) => `<li class="px-4 py-2.5 border-t border-[var(--border)] flex items-center justify-between">
            <div class="flex items-center gap-3 min-w-0">
              <span class="text-xs font-mono text-[var(--text-tertiary)] w-5 text-right">${index + 1}</span>
              <span class="text-sm truncate">${esc(sectorName(item.name, lang))}</span>
            </div>
            <span class="text-sm font-semibold tabular-nums whitespace-nowrap" style="color:${color}">${item.change_pct != null ? `${esc(signed(item.change_pct))}${item.change_pct.toFixed(2)}%` : "—"}</span>
          </li>`,
        )
        .join("")
    : `<li class="px-4 py-6 text-sm text-[var(--text-tertiary)] text-center">${esc(noData)}</li>`;
  return `<div class="rounded-2xl border border-[var(--border)] overflow-hidden">
      <div class="px-4 py-3 bg-[var(--bg-soft)] flex items-baseline justify-between">
        <h3 class="text-sm font-semibold">${esc(title)}</h3>
        <span class="text-[10px] font-mono uppercase tracking-wide" style="color:${color}">${arrow} Top 10</span>
      </div>
      <ul>${rows}</ul>
    </div>`;
}

export function renderSectorRanking(state: SectorsState, options: RenderOptions): string {
  const L = marketLabels(options.lang);
  if (!state.data && state.error) {
    return errorBox(`${L.loadFailedPrefix(L.sectionSectors)}${state.error}${L.sentenceEnd}`, L);
  }
  if (!state.data) {
    return `<div class="grid grid-cols-1 sm:grid-cols-2 gap-3"><div class="rounded-2xl bg-[var(--bg-soft)] h-[260px] animate-pulse"></div><div class="rounded-2xl bg-[var(--bg-soft)] h-[260px] animate-pulse"></div></div>`;
  }

  const ups = state.data.top_up ?? [];
  const lagging = classifyLaggingSectors(state.data.top_down ?? []);
  const mounted = options.nowMs !== null;
  const stamp = state.data.ts
    ? `${state.data.stale ? L.snapshotTime : L.apiResponse} ${
        state.data.stale
          ? formatSnapshotWithFreshness(state.data.ts, mounted ? new Date(options.nowMs as number) : null)
          : formatChinaMarketTime(state.data.ts)
      }`
    : L.none;

  const downTitle =
    lagging.items.length === 0 ? L.sectorDownPending : lagging.kind === "decliners" ? L.sectorDownTitle : L.sectorRelativeBottomTitle;

  return `<div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        ${sectorList(L.sectorUpTitle, ups, "var(--market-up)", "▲", L.sectorNoData, options.lang)}
        ${sectorList(downTitle, lagging.items, lagging.direction === "down" ? "var(--market-down)" : "var(--market-up)", lagging.direction === "down" ? "▼" : "▲", L.sectorNoData, options.lang)}
      </div>
      <p class="mt-3 text-[11px] text-[var(--text-tertiary)] font-mono">${esc(L.sourcePrefix)}${esc(sectorSourceLabel(state.data, L))} · ${esc(L.sectorCount(String(state.data.total ?? "?")))} · ${esc(stamp)}${state.data.stale ? `<span class="ml-2 text-amber-700 dark:text-amber-400">${esc(L.liveNotUpdated)}</span>` : ""}</p>
    </div>`;
}

function quoteSourceLabel(source: string, L: MarketLabels): string {
  if (source === "tencent") return L.sourceTencent;
  if (source === "snapshot") return L.sourceSnapshot;
  return L.sourceEastmoney;
}

export function renderStockSpotlight(state: SpotlightState, options: RenderOptions): string {
  const L = marketLabels(options.lang);
  if (!state.quotes && state.error) {
    return errorBox(`${L.loadFailed}${L.sentenceEnd}${state.error}`, L);
  }
  if (!state.quotes) {
    return `<div class="rounded-2xl bg-[var(--bg-soft)] p-5 h-[280px] animate-pulse"></div>`;
  }

  const valid = state.stocks
    .map((stock) => state.quotes?.[stock.secid]?.change_pct)
    .filter((value): value is number => value != null);
  const avg = valid.length ? valid.reduce((sum, value) => sum + value, 0) / valid.length : null;
  const mounted = options.nowMs !== null;
  const stampText = state.updated
    ? `${quoteSourceLabel(state.source, L)} ${
        state.source === "snapshot"
          ? formatSnapshotWithFreshness(state.updated, mounted ? new Date(options.nowMs as number) : null)
          : formatChinaMarketTime(state.updated)
      }`
    : "";

  const rows = state.stocks
    .map((stock) => {
      const quote = state.quotes?.[stock.secid];
      const pct = quote?.change_pct;
      const color = pctColor(pct);
      const name = options.lang === "en" ? stock.display_name || quote?.name || stock.secid : quote?.name || stock.display_name || stock.secid;
      return `<tr class="border-t border-[var(--border)]">
            <td class="p-3 font-mono text-xs">${esc(quote?.code || stock.secid.split(".")[1])}</td>
            <td class="p-3 whitespace-nowrap">${esc(name)}</td>
            <td class="p-3 text-right tabular-nums">${quote?.price != null ? quote.price.toFixed(2) : "—"}</td>
            <td class="p-3 text-right tabular-nums" style="color:${color}">${quote?.change != null ? `${esc(signed(quote.change))}${quote.change.toFixed(2)}` : "—"}</td>
            <td class="p-3 text-right tabular-nums" style="color:${color}">${pct != null ? `${esc(signed(pct))}${pct.toFixed(2)}%` : "—"}</td>
            <td class="p-3 text-xs text-[var(--text-secondary)] hidden sm:table-cell whitespace-nowrap">${esc(stock.note || L.none)}</td>
          </tr>`;
    })
    .join("");

  return `<div class="space-y-3">
      <div class="text-xs text-[var(--text-tertiary)] flex items-baseline gap-4">
        <span>${esc(L.sectorAvg)}<span class="font-semibold tabular-nums ml-1" style="color:${avg == null ? "var(--text-tertiary)" : avg > 0 ? "var(--market-up)" : avg < 0 ? "var(--market-down)" : "var(--text-tertiary)"}">${avg == null ? esc(L.none) : `${esc(signed(avg))}${avg.toFixed(2)}%`}</span></span>
        <span class="font-mono text-[10.5px]">${esc(stampText)}</span>
      </div>
      <div class="rounded-2xl border border-[var(--border)] overflow-hidden">
        <div class="overflow-x-auto min-w-0 max-w-full" tabindex="0" role="group">
          <table class="w-full text-sm">
            <thead class="bg-[var(--bg-soft)] text-xs text-[var(--text-secondary)]">
              <tr>
                <th scope="col" class="text-left p-3 font-semibold">${esc(L.colCode)}</th>
                <th scope="col" class="text-left p-3 font-semibold">${esc(L.colName)}</th>
                <th scope="col" class="text-right p-3 font-semibold">${esc(L.colPrice)}</th>
                <th scope="col" class="text-right p-3 font-semibold">${esc(L.colChange)}</th>
                <th scope="col" class="text-right p-3 font-semibold">${esc(L.colChangePct)}</th>
                <th scope="col" class="text-left p-3 font-semibold hidden sm:table-cell">${esc(L.colBusiness)}</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    </div>`;
}
