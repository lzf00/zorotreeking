/**
 * `/invest/us-market/` 的原生实现（第 235 轮）。
 *
 * 页面 SSR 已经把整个面板画好了（用的是仓库里的快照），这个模块只做三件事：
 *   1. 每 60 秒（且纽约常规交易时段、标签页可见时）拉 `/api/market/us`
 *   2. 用 `mergeUsMarketDashboardData` 合并 —— **哪个更新用哪个**，接口比页面旧时不覆盖
 *      （第 139 轮的真实事故：接口返回三个月前的数据，页面先显示新数字、眨眼退回旧数字）
 *   3. 重新渲染：markup 来自 `src/lib/us-market-view.ts`，和构建时用的是同一个函数
 *
 * 读时钟的文案（「N 天前」「纽约常规交易时段」「行情为…的缓存快照」的严重程度）只在这里产生：
 * 构建时 `nowMs: null`，SSR 只写绝对日期。
 */
import { humanizeMarketError } from "@/lib/api-error";
import { isUsRegularMarketHours, mergeUsMarketDashboardData, type UsMarketDashboardData } from "@/lib/us-market";
import { renderUsMarketDashboard, renderUsMarketSkeleton } from "@/lib/us-market-view";

const POLL_MS = 60_000;

function sessionInfo(): { open: boolean; label: string } {
  const open = isUsRegularMarketHours();
  return { open, label: open ? "纽约常规交易时段" : "纽约市场休市 / 盘外" };
}

export function mountUsMarketDashboard(root: HTMLElement): () => void {
  const outlet = root.querySelector<HTMLElement>("[data-us-root]");
  const initialNode = root.querySelector<HTMLScriptElement>("[data-us-initial]");
  if (!outlet) return () => {};

  let state: UsMarketDashboardData | null = null;
  if (initialNode?.textContent) {
    try {
      state = JSON.parse(initialNode.textContent) as UsMarketDashboardData;
    } catch (error) {
      console.warn("[us-market] 初始快照解析失败，退回接口数据：", error);
    }
  }

  let error: string | null = null;
  let loading = false;
  let inFlight = false;
  let disposed = false;

  const paint = (): void => {
    if (disposed) return;
    const options = { nowMs: Date.now(), error, loading, session: sessionInfo() };
    // 快照没解析出来时给骨架 + 错误提示，别留一块空白
    outlet.innerHTML = state ? renderUsMarketDashboard(state, options) : renderUsMarketSkeleton(options);
  };

  const load = async (): Promise<void> => {
    if (inFlight || disposed) return;
    inFlight = true;
    loading = true;
    paint();
    try {
      const response = await fetch("/api/market/us", { cache: "no-store" });
      const payload = (await response.json()) as UsMarketDashboardData & { error?: string };
      if (!response.ok || !payload?.ok) {
        // 原始 error 可能是上游 Python 异常，只进 console；页面显示人话（第 207 轮）
        if (payload?.error) console.warn("[us-market] 接口报错：", payload.error);
        throw new Error(humanizeMarketError(payload?.error ?? null, "zh"));
      }
      state = mergeUsMarketDashboardData(state, payload);
      error = null;
    } catch (reason) {
      error = reason instanceof Error ? reason.message : humanizeMarketError(null, "zh");
    } finally {
      inFlight = false;
      loading = false;
      paint();
    }
  };

  // 首屏先按快照渲染一遍（补上「N 天前」这类只有客户端能算的文案），再拉接口
  if (state) paint();
  void load();

  const timer = window.setInterval(() => {
    if (!document.hidden && isUsRegularMarketHours()) void load();
  }, POLL_MS);
  const onVisibility = (): void => {
    if (!document.hidden) void load();
  };
  document.addEventListener("visibilitychange", onVisibility);

  return () => {
    disposed = true;
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}
