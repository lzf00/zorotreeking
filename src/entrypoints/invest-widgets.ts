/**
 * `/invest/` 实时区块的原生实现（第 236 轮）。
 *
 * 一轮里替换了 5 个岛（指数 / 情绪 / 板块 / 个股聚焦 ×2），它们的行为本来一模一样：
 *   进页面拉一次 → 交易时段内按间隔轮询 → 标签页隐藏时暂停、切回来补一次 →
 *   拉失败时保留旧数据，只有"从来没拿到过数据"才显示错误。
 *
 * 所以这里只写一份 `mountWidget`：每种区块只声明「接口地址 / 轮询间隔 / 怎么合并数据」，
 * markup 全部交给 `src/lib/invest-widgets-view.ts`（构建时用的是同一份）。
 */
import { humanizeMarketError } from "@/lib/api-error";
import { isChinaATradingHours } from "@/lib/china-market";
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
import type { MarketLang } from "@/lib/market-i18n";

type Kind = "indices" | "sentiment" | "sectors" | "spotlight";

type Baseline = Record<string, unknown>;

const INDICES_STATE = (baseline: Baseline): IndicesState => ({
  indices: (baseline.indices as IndicesState["indices"]) ?? null,
  updated: (baseline.updated as number | null) ?? null,
  source: (baseline.source as IndicesState["source"]) ?? "live",
  error: null,
  loading: false,
});

const SENTIMENT_STATE = (baseline: Baseline): SentimentState => ({
  data: (baseline.data as SentimentState["data"]) ?? null,
  error: null,
});

const SECTORS_STATE = (baseline: Baseline): SectorsState => ({
  data: (baseline.data as SectorsState["data"]) ?? null,
  error: null,
});

const SPOTLIGHT_STATE = (baseline: Baseline): SpotlightState => ({
  stocks: (baseline.stocks as StockSeed[]) ?? [],
  quotes: (baseline.quotes as Record<string, Quote> | null) ?? null,
  updated: (baseline.updated as number | null) ?? null,
  source: (baseline.source as string) ?? "",
  error: null,
});

const KINDS: Record<Kind, { pollMs: number; url: (state: any) => string; hasData: (state: any) => boolean }> = {
  indices: { pollMs: 60_000, url: () => "/api/market/indices", hasData: (state: IndicesState) => Boolean(state.indices) },
  sentiment: { pollMs: 120_000, url: () => "/api/market/sentiment", hasData: (state: SentimentState) => Boolean(state.data) },
  sectors: { pollMs: 60_000, url: () => "/api/market/sectors", hasData: (state: SectorsState) => Boolean(state.data) },
  spotlight: {
    pollMs: 60_000,
    url: (state: SpotlightState) => `/api/market/stocks?codes=${state.stocks.map((stock) => stock.secid).join(",")}`,
    hasData: (state: SpotlightState) => Boolean(state.quotes),
  },
};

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

function paint(kind: Kind, state: unknown, lang: MarketLang): string {
  const options = { nowMs: Date.now(), lang, closed: !isChinaATradingHours() };
  switch (kind) {
    case "indices":
      return renderIndices(state as IndicesState, options);
    case "sentiment":
      return renderMarketSentiment(state as SentimentState, options);
    case "sectors":
      return renderSectorRanking(state as SectorsState, options);
    case "spotlight":
      return renderStockSpotlight(state as SpotlightState, options);
  }
}

/** 把接口返回合并进当前状态；返回 false 表示这次数据不可用 */
function apply(kind: Kind, state: any, payload: any): boolean {
  if (!payload || typeof payload !== "object" || !payload.ok) return false;
  switch (kind) {
    case "indices":
      state.indices = payload.indices ?? state.indices;
      state.updated = payload.ts ?? state.updated;
      state.source = "live";
      state.error = null;
      return true;
    case "sentiment":
      state.data = payload;
      state.error = null;
      return true;
    case "sectors":
      state.data = payload;
      state.error = null;
      return true;
    case "spotlight": {
      const map: Record<string, Quote> = {};
      for (const quote of payload.stocks ?? []) map[quote.secid] = quote;
      state.quotes = map;
      state.updated = payload.ts ?? state.updated;
      state.source = payload.source || "eastmoney";
      state.error = null;
      return true;
    }
  }
}

export function mountInvestWidget(root: HTMLElement): () => void {
  const kind = root.dataset.investWidget as Kind | undefined;
  const outlet = root.querySelector<HTMLElement>("[data-invest-outlet]");
  if (!kind || !(kind in KINDS) || !outlet) return () => {};

  const lang: MarketLang = root.dataset.lang === "en" ? "en" : "zh";
  const baseline = readBaseline(root);
  const state: any =
    kind === "indices" ? INDICES_STATE(baseline) : kind === "sentiment" ? SENTIMENT_STATE(baseline) : kind === "sectors" ? SECTORS_STATE(baseline) : SPOTLIGHT_STATE(baseline);

  const config = KINDS[kind];
  let inFlight = false;
  let disposed = false;
  let retryHandler: (() => void) | null = null;

  const render = (): void => {
    if (disposed) return;
    outlet.innerHTML = paint(kind, state, lang);
    // 错误分支里的「重试」按钮是重新渲染出来的，每次都得重新挂
    const retry = outlet.querySelector<HTMLButtonElement>("[data-invest-retry]");
    if (retry) {
      retryHandler = () => void load();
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
      if (!apply(kind, state, payload)) {
        // 有旧数据就静默保留；从来没成功过才把接口错误翻成人话显示出来
        if (!config.hasData(state)) {
          if (payload?.error) console.warn(`[invest-widgets] ${kind} 接口报错：`, payload.error);
          state.error = humanizeMarketError(payload?.error ?? null, lang);
        }
      }
    } catch (reason) {
      if (!config.hasData(state)) {
        state.error = reason instanceof Error ? reason.message : humanizeMarketError(null, lang);
      }
    } finally {
      inFlight = false;
      render();
    }
  };

  // 首帧：用当前快照 + 客户端时钟重绘一次（补上「非交易时段」「非今日」这类文案）
  render();
  void load();

  const timer = window.setInterval(() => {
    if (document.hidden || !isChinaATradingHours()) return;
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
