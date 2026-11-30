/**
 * `/invest/` 实时区块的原生实现（第 236 轮起，第 237 轮补上持仓块）。
 *
 * 六个区块本来行为一模一样：进页面拉一次 → 交易时段内按间隔轮询 → 标签页隐藏暂停、
 * 切回来补一次 → 拉失败时保留旧数据。所以这里只有一份 `mountWidget`，
 * 每个区块在 `WIDGETS` 里声明「接口地址 / 轮询间隔 / 怎么合并 / 怎么画」。
 *
 * markup 全部来自 `src/lib/*-view.ts`：构建时（Astro）与轮询后（这里）用的是同一份，
 * 所以两边不会漂移，也不会出现「SSR 一套结构、水合后另一套」的位移。
 */
import { humanizeMarketError } from "@/lib/api-error";
import { isChinaATradingHours } from "@/lib/china-market";
import { marketLabels, type MarketLang } from "@/lib/market-i18n";
import {
  renderIndices,
  renderMarketSentiment,
  renderSectorRanking,
  renderStockSpotlight,
  type IndicesState,
  type Quote,
  type SectorsState,
  type SentimentState,
  type SpotlightState,
  type StockSeed,
} from "@/lib/invest-widgets-view";
import {
  applyFundQuotes,
  navWindowOpen,
  renderLiveHoldings,
  type FundQuote,
  type Holding,
  type HoldingsState,
} from "@/lib/holdings-view";

type Kind = "indices" | "sentiment" | "sectors" | "spotlight" | "holdings";

type Baseline = Record<string, unknown>;

type PaintOptions = { nowMs: number; lang: MarketLang; closed: boolean; inNavWindow: boolean };

type WidgetConfig = {
  pollMs: number;
  url: (state: any) => string;
  createState: (baseline: Baseline) => any;
  /** 合并接口返回；抛错 = 这次数据不可用（错误消息直接面向读者） */
  apply: (state: any, payload: any, lang: MarketLang) => void;
  paint: (state: any, options: PaintOptions) => string;
  hasData: (state: any) => boolean;
  /** 有旧数据时也显示错误条（持仓块：「刷新失败，保留上次数据」） */
  showErrorWithData?: boolean;
  /** 轮询窗口守卫，默认 A 股交易时段 */
  windowOpen?: () => boolean;
};

const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

function readBaseline(root: HTMLElement): Baseline {
  const node = root.querySelector<HTMLScriptElement>("[data-invest-baseline]");
  if (!node?.textContent) return {};
  try {
    const parsed = JSON.parse(node.textContent) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Baseline) : {};
  } catch (error) {
    console.warn("[invest-widgets] 初始快照解析失败：", error);
    return {};
  }
}

const WIDGETS: Record<Kind, WidgetConfig> = {
  indices: {
    pollMs: 60_000,
    url: () => "/api/market/indices",
    createState: (baseline): IndicesState => ({
      indices: (baseline.indices as IndicesState["indices"]) ?? null,
      updated: num(baseline.updated),
      source: (baseline.source as IndicesState["source"]) ?? "live",
      error: null,
      loading: false,
    }),
    apply: (state, payload) => {
      if (!payload?.ok) throw new Error(humanizeMarketError(payload?.error ?? null, "zh"));
      state.indices = payload.indices ?? state.indices;
      state.updated = num(payload.ts) ?? state.updated;
      state.source = "live";
    },
    paint: (state, options) => renderIndices(state, options),
    hasData: (state) => Boolean(state.indices),
  },
  sentiment: {
    pollMs: 120_000,
    url: () => "/api/market/sentiment",
    createState: (baseline): SentimentState => ({ data: (baseline.data as SentimentState["data"]) ?? null, error: null }),
    apply: (state, payload, lang) => {
      if (!payload?.ok) throw new Error(humanizeMarketError(payload?.error ?? null, lang));
      state.data = payload;
    },
    paint: (state, options) => renderMarketSentiment(state, options),
    hasData: (state) => Boolean(state.data),
  },
  sectors: {
    pollMs: 60_000,
    url: () => "/api/market/sectors",
    createState: (baseline): SectorsState => ({ data: (baseline.data as SectorsState["data"]) ?? null, error: null }),
    apply: (state, payload, lang) => {
      if (!payload?.ok) throw new Error(humanizeMarketError(payload?.error ?? null, lang));
      state.data = payload;
    },
    paint: (state, options) => renderSectorRanking(state, options),
    hasData: (state) => Boolean(state.data),
  },
  spotlight: {
    pollMs: 60_000,
    url: (state: SpotlightState) => `/api/market/stocks?codes=${state.stocks.map((stock) => stock.secid).join(",")}`,
    createState: (baseline): SpotlightState => ({
      stocks: (baseline.stocks as StockSeed[]) ?? [],
      quotes: (baseline.quotes as Record<string, Quote> | null) ?? null,
      updated: num(baseline.updated),
      source: (baseline.source as string) ?? "",
      error: null,
    }),
    apply: (state, payload, lang) => {
      if (!payload?.ok) throw new Error(humanizeMarketError(payload?.error ?? null, lang));
      const map: Record<string, Quote> = {};
      for (const quote of payload.stocks ?? []) map[quote.secid] = quote;
      state.quotes = map;
      state.updated = num(payload.ts) ?? state.updated;
      state.source = payload.source || "eastmoney";
    },
    paint: (state, options) => renderStockSpotlight(state, options),
    hasData: (state) => Boolean(state.quotes),
  },
  holdings: {
    // 5 分钟：覆盖收盘后的净值发布窗口，净值本身一天只更新一次
    pollMs: 5 * 60_000,
    url: (state: HoldingsState) => `/api/market/funds?codes=${state.holdings.map((holding) => holding.symbol).join(",")}`,
    createState: (baseline): HoldingsState => ({
      holdings: (baseline.holdings as Holding[]) ?? [],
      dataMode: (baseline.dataMode as HoldingsState["dataMode"]) ?? "placeholder",
      simulationStartDate: (baseline.simulationStartDate as string | undefined) ?? undefined,
      quotes: (baseline.quotes as Record<string, FundQuote> | null) ?? null,
      updated: num(baseline.updated),
      error: null,
      loading: false,
      partial: (baseline.partial as HoldingsState["partial"]) ?? null,
    }),
    apply: (state, payload, lang) => {
      const L = marketLabels(lang);
      if (!payload?.ok) throw new Error(humanizeMarketError(payload?.error ?? null, lang));
      if (!Array.isArray(payload.funds) || payload.funds.length === 0) throw new Error(L.holdingsNoData);
      const { quotes, partial } = applyFundQuotes(state.holdings, payload, L);
      state.quotes = quotes;
      state.updated = num(payload.ts);
      state.partial = partial;
    },
    paint: (state, options) => renderLiveHoldings(state, { nowMs: options.nowMs, lang: options.lang, inNavWindow: options.inNavWindow }),
    hasData: () => true, // 持仓的代码/名称/份额构建时就有，表格永远能画
    showErrorWithData: true,
    windowOpen: navWindowOpen,
  },
};

export function mountInvestWidget(root: HTMLElement): () => void {
  const kind = root.dataset.investWidget as Kind | undefined;
  const outlet = root.querySelector<HTMLElement>("[data-invest-outlet]");
  if (!kind || !(kind in WIDGETS) || !outlet) return () => {};

  const lang: MarketLang = root.dataset.lang === "en" ? "en" : "zh";
  const config = WIDGETS[kind];
  const state: any = config.createState(readBaseline(root));
  const isOpen = config.windowOpen ?? isChinaATradingHours;

  let inFlight = false;
  let disposed = false;
  let retryHandler: (() => void) | null = null;

  const render = (): void => {
    if (disposed) return;
    outlet.innerHTML = config.paint(state, {
      nowMs: Date.now(),
      lang,
      closed: !isChinaATradingHours(),
      inNavWindow: navWindowOpen(),
    });
    // 错误分支里的「重试」按钮每次都是新节点，得重新挂
    const retry = outlet.querySelector<HTMLButtonElement>("[data-invest-retry]");
    if (retry) {
      retryHandler = () => {
        state.loading = true;
        render();
        void load();
      };
      retry.addEventListener("click", retryHandler);
    }
  };

  const load = async (): Promise<void> => {
    if (inFlight || disposed) return;
    inFlight = true;
    try {
      const response = await fetch(config.url(state), { cache: "no-store" });
      if (!response.ok) throw new Error(`接口响应异常：${response.status} ${response.statusText}`);
      const payload = await response.json();
      config.apply(state, payload, lang);
      state.error = null;
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : humanizeMarketError(null, lang);
      // 有旧数据时：持仓块照旧提示「刷新失败」，其他区块静默保留
      if (config.showErrorWithData || !config.hasData(state)) state.error = message;
      if (!config.hasData(state)) console.warn(`[invest-widgets] ${kind} 拉取失败：`, message);
    } finally {
      inFlight = false;
      state.loading = false;
      render();
    }
  };

  render();
  void load();

  const timer = window.setInterval(() => {
    if (document.hidden || !isOpen()) return;
    void load();
  }, config.pollMs);
  const onVisibility = (): void => {
    if (!document.hidden) void load();
  };
  document.addEventListener("visibilitychange", onVisibility);

  return () => {
    disposed = true;
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisibility);
    const retry = outlet.querySelector<HTMLButtonElement>("[data-invest-retry]");
    if (retry && retryHandler) retry.removeEventListener("click", retryHandler);
  };
}

export function mountInvestWidgets(scope: ParentNode = document): Array<() => void> {
  return Array.from(scope.querySelectorAll<HTMLElement>("[data-invest-widget]")).map(mountInvestWidget);
}
