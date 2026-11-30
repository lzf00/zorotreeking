import { humanizeMarketError } from "../lib/api-error";
import { chinaMarketPhase, formatChinaMarketTime, isChinaATradingHours } from "../lib/china-market";

/**
 * /invest/etf/ 顶部那张 12 行宽基 ETF 成交表的原生实现（第 232 轮）。
 *
 * 原来是 258 行 React 岛，状态只有一个 fetch 结果 + 一个 60s 定时器。改成原生后
 * 这一页不再拉 React 运行时。DOM 由 `EtfLiveTurnover.astro` 在构建时 SSR 出来，
 * 这里只负责「按 code 找到那一行、把格子填上」—— 行序天然固定（DOM 顺序就是
 * registry 顺序），不会像以前那样每 60s 按接口排行重排。
 */

type EtfItem = {
  code: string;
  name: string;
  price: number | null;
  change_pct: number | null;
  turnover_yi: number | null;
  prev_turnover_yi: number | null;
  ratio_pct: number | null;
  prev_trade_date?: string | null;
};

type EtfResp = {
  ok: boolean;
  ts: number;
  trading: boolean;
  items: EtfItem[];
  requested?: number;
  succeeded?: number;
  partial?: boolean;
  error?: string;
  stale?: boolean;
  baseline_date?: string;
};

const POLL_MS = 60_000;

type RowRefs = {
  price: HTMLElement | null;
  change: HTMLElement | null;
  turnover: HTMLElement | null;
  pending: HTMLElement | null;
  bar: HTMLElement | null;
  barWrap: HTMLElement | null;
  ratioText: HTMLElement | null;
  check: HTMLElement | null;
};

function rowRefs(tr: HTMLTableRowElement): RowRefs {
  return {
    price: tr.querySelector('[data-cell="price"]'),
    change: tr.querySelector('[data-cell="change"]'),
    turnover: tr.querySelector('[data-cell="turnover"]'),
    pending: tr.querySelector("[data-ratio-pending]"),
    barWrap: tr.querySelector("[data-ratio-bar]"),
    bar: tr.querySelector("[data-bar]"),
    ratioText: tr.querySelector("[data-ratio-text]"),
    check: tr.querySelector("[data-ratio-check]"),
  };
}

function collectRows(section: HTMLElement): Map<string, RowRefs> {
  const rows = new Map<string, RowRefs>();
  for (const tr of section.querySelectorAll<HTMLTableRowElement>("[data-etf-row]")) {
    const code = tr.dataset.etfRow;
    if (!code) continue;
    rows.set(code, rowRefs(tr));
  }
  return rows;
}

/** 设置一行成交额进度条的三种形态：开盘后更新 / 基准待补采 / 进度条。 */
function renderRatio(refs: RowRefs, item: EtfItem, premarket: boolean): void {
  const ratio = item.ratio_pct;
  if (ratio == null) {
    if (refs.barWrap) refs.barWrap.hidden = true;
    if (refs.pending) {
      refs.pending.hidden = false;
      refs.pending.className = premarket
        ? "text-[11px] text-[var(--text-tertiary)]"
        : "text-[11px] etf-warn";
      refs.pending.textContent = premarket ? "开盘后更新" : "基准待补采";
      refs.pending.title = premarket
        ? "今天还没有成交额（开盘前 / 休市）。开盘后 60 秒内自动出现 vs 昨日全天的进度。"
        : "上一交易日成交额正在补采，当前实时成交额仍然有效";
    }
    return;
  }
  if (refs.pending) refs.pending.hidden = true;
  if (!refs.barWrap || !refs.bar || !refs.ratioText) return;
  const over = ratio >= 100;
  refs.barWrap.hidden = false;
  refs.barWrap.title = item.prev_trade_date ? `基准交易日：${item.prev_trade_date}` : "";
  refs.bar.style.width = `${Math.min(ratio, 100)}%`;
  refs.bar.classList.toggle("etf-bar-over", over);
  refs.ratioText.textContent = `${ratio.toFixed(0)}%`;
  refs.ratioText.className = over
    ? "text-[11px] tabular-nums font-mono w-14 text-right etf-over"
    : "text-[11px] tabular-nums font-mono w-14 text-right text-[var(--text-tertiary)]";
  if (refs.check) refs.check.hidden = !over;
}

export function mountEtfTurnover(section: HTMLElement): () => void {
  const rows = collectRows(section);
  const summaryOver = section.querySelector<HTMLElement>("[data-summary-over]");
  const summaryPartial = section.querySelector<HTMLElement>("[data-summary-partial]");
  const baselineSlot = section.querySelector<HTMLElement>("[data-baseline]");
  const updatedSlot = section.querySelector<HTMLElement>("[data-updated]");
  const staleSlot = section.querySelector<HTMLElement>("[data-stale]");
  const noteSlot = section.querySelector<HTMLElement>("[data-market-note]");
  const refreshingSlot = section.querySelector<HTMLElement>("[data-refreshing]");
  const banner = section.querySelector<HTMLElement>("[data-error-banner]");
  const bannerPrefix = section.querySelector<HTMLElement>("[data-error-prefix]");
  const bannerMessage = section.querySelector<HTMLElement>("[data-error-message]");
  const retry = section.querySelector<HTMLButtonElement>("[data-retry]");

  const tbody = section.querySelector("tbody");
  const template = section.querySelector<HTMLTableRowElement>("[data-etf-row]");

  /**
   * 接口返回了 registry 里没有的代码时，按模板复制一行追加到末尾。
   * registry 里的 12 只永远保持 SSR 顺序；未知代码只往后排，不会插到中间重排。
   */
  const ensureRow = (code: string, name: string): RowRefs | null => {
    const known = rows.get(code);
    if (known) return known;
    if (!template || !tbody) return null;
    const tr = template.cloneNode(true) as HTMLTableRowElement;
    tr.dataset.etfRow = code;
    const nameSlot = tr.querySelector("[data-etf-name]");
    if (nameSlot) nameSlot.textContent = name;
    const codeSlot = tr.querySelector("[data-etf-code]");
    if (codeSlot) codeSlot.textContent = code;
    for (const cell of tr.querySelectorAll("[data-cell]")) {
      cell.textContent = "—";
      cell.classList.remove("etf-up", "etf-down");
    }
    const cloned = rowRefs(tr);
    if (cloned.pending) {
      cloned.pending.hidden = false;
      cloned.pending.textContent = "—";
    }
    if (cloned.barWrap) cloned.barWrap.hidden = true;
    if (cloned.check) cloned.check.hidden = true;
    tbody.append(tr);
    rows.set(code, cloned);
    return cloned;
  };

  let hasData = false;
  let trading: boolean | null = null;
  let inFlight = false;
  let disposed = false;

  const setLoading = (loading: boolean) => {
    if (refreshingSlot) {
      refreshingSlot.hidden = !loading;
      // 文案在客户端写：SSR 里出现「刷新中…」会被 check:ssr-clock 当成时间派生文案。
      refreshingSlot.textContent = loading ? "刷新中…" : "";
    }
    section.toggleAttribute("aria-busy", loading);
  };

  const showError = (message: string) => {
    if (!banner || !bannerPrefix || !bannerMessage) return;
    banner.hidden = false;
    banner.className = "mb-3 rounded-lg px-3 py-2 text-xs etf-error-box";
    bannerPrefix.textContent = hasData
      ? "刷新失败，正在保留上次数据："
      : "实时成交暂时加载失败（表格里是构建时的 ETF 清单）：";
    bannerMessage.textContent = message;
  };

  const clearError = () => {
    if (banner) banner.hidden = true;
  };

  const apply = (payload: EtfResp) => {
    const items = Array.isArray(payload.items) ? payload.items : [];
    if (items.length === 0) throw new Error("接口未返回可展示的 ETF 数据");
    hasData = true;
    trading = typeof payload.trading === "boolean" ? payload.trading : null;

    const noTurnoverYet = items.every((item) => (item.turnover_yi ?? 0) === 0);
    const premarket = noTurnoverYet && trading !== true;
    let over100 = 0;

    for (const item of items) {
      const refs = ensureRow(item.code, item.name);
      if (!refs) continue;
      if (refs.price) {
        refs.price.textContent = item.price?.toFixed(3) ?? "—";
      }
      if (refs.change) {
        const pct = item.change_pct;
        refs.change.textContent = pct == null ? "—" : `${pct > 0 ? "+" : ""}${pct.toFixed(2)}%`;
        refs.change.classList.remove("etf-up", "etf-down");
        if (pct != null && pct > 0) refs.change.classList.add("etf-up");
        if (pct != null && pct < 0) refs.change.classList.add("etf-down");
      }
      if (refs.turnover) {
        refs.turnover.textContent = item.turnover_yi != null ? `${item.turnover_yi.toFixed(1)} 亿` : "—";
      }
      renderRatio(refs, item, premarket);
      if ((item.ratio_pct ?? 0) >= 100) over100 += 1;
    }

    if (summaryOver) {
      summaryOver.hidden = over100 === 0;
      summaryOver.className = "font-semibold etf-summary-over";
      summaryOver.textContent = over100 > 0 ? `${over100} 只成交额已超昨日全天` : "";
    }
    if (summaryPartial) {
      const partial =
        payload.partial && typeof payload.succeeded === "number"
          ? { succeeded: payload.succeeded, requested: typeof payload.requested === "number" ? payload.requested : items.length }
          : null;
      summaryPartial.hidden = partial === null;
      summaryPartial.className = "ml-2 etf-summary-partial";
      summaryPartial.textContent = partial ? `昨日基准仅 ${partial.succeeded}/${partial.requested} 只可用` : "";
    }
    if (baselineSlot) {
      baselineSlot.textContent = typeof payload.baseline_date === "string" ? ` ${payload.baseline_date}` : "";
    }
    if (updatedSlot) {
      updatedSlot.textContent = Number.isFinite(payload.ts) ? formatChinaMarketTime(payload.ts) : "—";
    }
    if (staleSlot) {
      staleSlot.hidden = !payload.stale;
      // 同上：SSR 里不留这个词（check:ssr-clock 黑名单）。
      staleSlot.textContent = payload.stale ? "（回退缓存）" : "";
    }
    // 时钟推导出来的文案只在客户端写：SSR 阶段这些 span 是空的（check:ssr-clock 会扫）。
    if (noteSlot) {
      const phase = chinaMarketPhase();
      noteSlot.textContent = isChinaATradingHours()
        ? ""
        : phase === "premarket"
          ? "（未开盘）"
          : phase === "weekend"
            ? "（周末休市）"
            : phase === "lunch"
              ? "（午间休市）"
              : "（已收盘）";
    }
  };

  const load = async (): Promise<void> => {
    if (inFlight || disposed) return;
    inFlight = true;
    setLoading(true);
    try {
      const response = await fetch("/api/market/etf", { cache: "no-store" });
      if (!response.ok) throw new Error(`接口响应异常：${response.status} ${response.statusText}`);
      const raw: unknown = await response.json();
      const payload = (raw && typeof raw === "object" ? raw : {}) as EtfResp;
      if (!payload.ok) throw new Error(humanizeMarketError(payload.error, "zh"));
      apply(payload);
      clearError();
    } catch (error: unknown) {
      showError(error instanceof Error ? error.message : "网络异常");
    } finally {
      inFlight = false;
      if (!disposed) setLoading(false);
    }
  };

  retry?.addEventListener("click", () => void load());
  void load();

  const timer = window.setInterval(() => {
    if (document.hidden) return;
    if (!isChinaATradingHours()) return;
    void load();
  }, POLL_MS);
  const onVisibility = () => {
    if (!document.hidden) void load();
  };
  document.addEventListener("visibilitychange", onVisibility);

  return () => {
    disposed = true;
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}
