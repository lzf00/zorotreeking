import type { UsMacroData, UsMarketDashboardData, UsQuote } from "./us-market";

export type UsMarketWatchRecord = {
  schemaVersion: 1;
  date: string;
  quoteTs: number;
  fetchedAt: number | null;
  partial: boolean;
  stale: boolean;
  sectors: UsQuote[];
  macro: UsMacroData | null;
};

/** 页面与 sitemap 共用同一份真实归档，避免动态路由和可发现性清单各自漂移。 */
export function loadUsMarketWatchRecords(): UsMarketWatchRecord[] {
  const modules = import.meta.glob("../data/us-market-watch/*.json", { eager: true, import: "default" });
  return (Object.values(modules) as UsMarketWatchRecord[]).sort((a, b) => b.date.localeCompare(a.date));
}

export function dashboardFromWatch(record: UsMarketWatchRecord): UsMarketDashboardData {
  return {
    ok: true,
    ts: record.quoteTs,
    partial: record.partial,
    stale: record.stale,
    issues: [],
    macro: record.macro,
    market: {
      source: "eastmoney_delayed",
      source_url: "https://quote.eastmoney.com/",
      fetched_at: record.fetchedAt ?? undefined,
      quote_ts: record.quoteTs,
      requested: record.sectors.length,
      succeeded: record.sectors.filter((quote) => quote.price !== null).length,
      partial: record.partial,
      stale: record.stale,
      indices: [],
      sectors: record.sectors,
      companies: [],
    },
  };
}
