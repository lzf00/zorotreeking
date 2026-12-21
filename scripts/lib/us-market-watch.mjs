import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { verifySnapshot } from "../verify-us-market-snapshot.mjs";

const seconds = (value) => {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return null;
  return Math.floor(number > 1e11 ? number / 1000 : number);
};

export function newYorkDate(value) {
  const stamp = seconds(value);
  if (!stamp) return null;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(stamp * 1000));
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function buildWatchRecord(snapshot) {
  const quoteTs = seconds(snapshot?.market?.quote_ts);
  const date = newYorkDate(quoteTs);
  if (
    !date
    || snapshot.partial
    || snapshot.market.partial
    || snapshot.market.stale
    || !verifySnapshot(snapshot).ok
  ) return null;
  return {
    schemaVersion: 1,
    date,
    quoteTs,
    fetchedAt: seconds(snapshot.market.fetched_at),
    partial: Boolean(snapshot.partial),
    stale: Boolean(snapshot.stale),
    sectors: snapshot.market.sectors ?? [],
    macro: snapshot.macro ?? null,
  };
}

export function writeUsMarketWatch(root, snapshot, { dryRun = false } = {}) {
  const record = buildWatchRecord(snapshot);
  if (!record) return null;
  const relative = path.join("src", "data", "us-market-watch", `${record.date}.json`);
  if (!dryRun) {
    mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
    writeFileSync(path.join(root, relative), `${JSON.stringify(record, null, 2)}\n`);
  }
  return { record, relative };
}
