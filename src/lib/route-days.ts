import type { AliRouteDay } from "@/data/ali-route";

/**
 * 按「地图要画的日子」过滤路线天数（第 247 轮）。
 *
 * 事故背景：第 229 轮把路线几何从 props 挪到静态 JSON，第 230 轮把地图从 React 岛改成
 * 原生模块。两步之后 `AliRouteOverview` 收到的 `mapDays` 没有人读了 —— 各页调用方精心
 * 过滤出来的「只在地图上画这几天」被静默丢弃，地图改画 JSON 里的全部天数：
 *   · `ali-grand-loop-lhasa-return-2026`（调用方只画 D1–D11）多画了 D12；
 *   · `chuanxi-loop-chengdu-2026`（调用方只画 D2–D10）多画了 D1、D11。
 *
 * 多画的不只是「多一条线」：`routedDayGeometry` 里这些天有拟合好的公路线，所以画出来
 * 是像模像样的错内容；如果没有几何，还会退化成把两个点直接连起来的直线。
 *
 * 过滤值由页面经 `data-map-days` 传到客户端（见 `AliRouteMap.astro`），这里只管按名单挑。
 * `null` / 空数组 = 不过滤（大多数路线页就是这个语义）。
 */
export function filterRouteDays(days: AliRouteDay[], allowed: readonly number[] | null | undefined): AliRouteDay[] {
  if (!allowed || allowed.length === 0) return days;
  const keep = new Set(allowed);
  return days.filter((day) => keep.has(day.day));
}

/** 解析 `data-map-days` 属性；认不出来就当没写，宁可不画也不画错。 */
export function parseMapDays(raw: string | null | undefined): number[] | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return null;
    const days = value.filter((item): item is number => typeof item === "number" && Number.isFinite(item));
    return days.length > 0 ? days : null;
  } catch {
    return null;
  }
}

/**
 * 公路牌 / 航线牌也只保留「至少落在一个要画的日子里」的。
 *
 * 和天数一起被漏掉的还有这个：`ali-grand-loop-lhasa-return-2026` 页把 D12（返沪航班）
 * 排除在地图之外，但牌子上写着 `返沪航班 · D12` 依然画在图上 —— 用户点开看到一条
 * 页面上明说「不在地图上」的航线。
 */
export function filterRoadLabels<T extends { days: number[] }>(
  labels: T[],
  allowed: readonly number[] | null | undefined,
): T[] {
  if (!allowed || allowed.length === 0) return labels;
  const keep = new Set(allowed);
  return labels.filter((label) => label.days.some((day) => keep.has(day)));
}
