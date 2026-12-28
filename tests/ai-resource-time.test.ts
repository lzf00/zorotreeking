import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { currentOffers, parseOffers, type Offer } from "../src/lib/ai-resource-schema";

async function expiringOffer(timeZone?: string): Promise<Offer> {
  const source = JSON.parse(await readFile(new URL("../src/data/ai-offers.json", import.meta.url), "utf8"));
  const [offer] = parseOffers(source, "2026-12-28");
  return {
    ...offer,
    id: `expiring-${timeZone ?? "UTC"}`,
    expiresAt: "2026-12-28",
    ...(timeZone ? { expiresAtTimeZone: timeZone } : {}),
  };
}

test("expiresAt 在 America/Los_Angeles 包含当天，次日午夜才过期", async () => {
  const offer = await expiringOffer("America/Los_Angeles");
  assert.equal(currentOffers([offer], "2026-12-29T07:59:59Z").length, 1);
  assert.equal(currentOffers([offer], "2026-12-29T08:00:00Z").length, 0);
});

test("expiresAt 在 UTC 与 Asia/Shanghai 使用各自次日午夜边界", async () => {
  const utc = await expiringOffer();
  assert.equal(currentOffers([utc], new Date("2026-12-28T23:59:59Z")).length, 1);
  assert.equal(currentOffers([utc], new Date("2026-12-29T00:00:00Z")).length, 0);

  const shanghai = await expiringOffer("Asia/Shanghai");
  assert.equal(currentOffers([shanghai], "2026-12-28T15:59:59Z").length, 1);
  assert.equal(currentOffers([shanghai], "2026-12-28T16:00:00Z").length, 0);
});

test("zonedMidnight 与 nextDailyReset 提供同一套时区日界", async () => {
  const { nextDailyReset, zonedMidnight } = await import("../src/lib/zoned-time");
  assert.equal(zonedMidnight("2026-12-29", "UTC").toISOString(), "2026-12-29T00:00:00.000Z");
  assert.equal(
    zonedMidnight("2026-12-29", "America/Los_Angeles").toISOString(),
    "2026-12-29T08:00:00.000Z",
  );
  assert.equal(
    zonedMidnight("2026-07-01", "America/Los_Angeles").toISOString(),
    "2026-07-01T07:00:00.000Z",
  );
  assert.equal(
    zonedMidnight("2026-12-29", "Asia/Shanghai").toISOString(),
    "2026-12-28T16:00:00.000Z",
  );
  assert.equal(
    nextDailyReset("2026-12-29T07:59:59Z", "America/Los_Angeles").toISOString(),
    "2026-12-29T08:00:00.000Z",
  );
  assert.equal(
    nextDailyReset("2026-12-29T08:00:00Z", "America/Los_Angeles").toISOString(),
    "2026-12-30T08:00:00.000Z",
  );
  assert.equal(
    nextDailyReset(new Date("2026-12-28T15:59:59Z"), "Asia/Shanghai").toISOString(),
    "2026-12-28T16:00:00.000Z",
  );
});
