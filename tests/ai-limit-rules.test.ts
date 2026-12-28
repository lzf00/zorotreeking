import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  canRunDailyRule,
  mountAiLimitRules,
  nextDailyReset,
  type DailyRule,
} from "../src/entrypoints/ai-limit-rules";
import type { LimitRule, Offer } from "../src/lib/ai-resource-schema";
import { stripComments } from "./lib/source-text";

const utc = { timeZone: "UTC", hour: 0, minute: 0 } as const;
const pacific = { timeZone: "America/Los_Angeles", hour: 0, minute: 0 } as const;

test("UTC 与太平洋午夜复用同一套本地日界计算", () => {
  assert.equal(
    nextDailyReset(utc, Date.parse("2026-12-28T00:00:00Z")),
    Date.parse("2026-12-29T00:00:00Z"),
  );
  assert.equal(
    nextDailyReset(pacific, Date.parse("2026-07-01T06:00:00Z")),
    Date.parse("2026-07-01T07:00:00Z"),
  );
  assert.equal(
    nextDailyReset(pacific, Date.parse("2026-01-01T07:00:00Z")),
    Date.parse("2026-01-01T08:00:00Z"),
  );
});

test("DST 春秋切换都返回真实存在的下一次本地午夜", () => {
  assert.equal(
    nextDailyReset(pacific, Date.parse("2026-03-08T08:30:00Z")),
    Date.parse("2026-03-09T07:00:00Z"),
  );
  assert.equal(
    nextDailyReset(pacific, Date.parse("2026-11-01T07:30:00Z")),
    Date.parse("2026-11-02T08:00:00Z"),
  );
});

test("非法时区、非午夜规则与非法当前时间会被拒绝", () => {
  assert.throws(
    () => nextDailyReset({ ...utc, timeZone: "Mars/Olympus" } as unknown as DailyRule, Date.now()),
    /timeZone/,
  );
  assert.throws(
    () => nextDailyReset({ ...utc, hour: 1 } as unknown as DailyRule, Date.now()),
    /hour/,
  );
  assert.throws(
    () => nextDailyReset({ ...utc, minute: 1 } as unknown as DailyRule, Date.now()),
    /minute/,
  );
  assert.throws(() => nextDailyReset(utc, Number.NaN), /nowMs/);
});

test("只有未过期 Offer 关联且 30 天内的 daily 规则允许运行", () => {
  const daily: Extract<LimitRule, { type: "daily" }> = {
    id: "daily",
    type: "daily",
    offerId: "offer",
    provider: "Provider",
    timeZone: "UTC",
    hour: 0,
    minute: 0,
    officialUrl: "https://example.com/rules",
    verifiedAt: "2026-11-28",
  };
  const account: LimitRule = {
    id: "account",
    type: "account",
    provider: "Provider",
    guidance: { zh: "账号说明", en: "Account guidance" },
    officialUrl: "https://example.com/account",
    verifiedAt: "2026-12-28",
  };
  assert.equal(canRunDailyRule(daily, new Set(["offer"]), "2026-12-28"), true);
  assert.equal(canRunDailyRule({ ...daily, verifiedAt: "2026-11-27" }, new Set(["offer"]), "2026-12-28"), false);
  assert.equal(canRunDailyRule(daily, new Set(), "2026-12-28"), false);
  const { offerId: _offerId, ...withoutOffer } = daily;
  assert.equal(canRunDailyRule(withoutOffer, new Set(), "2026-12-28"), true);
  assert.equal(canRunDailyRule(account, new Set(["offer"]), "2026-12-28"), false);
});

test("有效期边界取核验第 31 天与 Offer 实际过期时刻的较早者", async () => {
  const { dailyRuleValidUntil } = await import("../src/entrypoints/ai-limit-rules");
  const rule: Extract<LimitRule, { type: "daily" }> = {
    id: "daily",
    type: "daily",
    offerId: "offer",
    provider: "Provider",
    timeZone: "UTC",
    hour: 0,
    minute: 0,
    officialUrl: "https://example.com/rules",
    verifiedAt: "2026-12-01",
  };
  const offer: Offer = {
    id: "offer",
    provider: "Provider",
    title: { zh: "额度", en: "Offer" },
    summary: { zh: "说明", en: "Summary" },
    conditions: { zh: ["条件"], en: ["Condition"] },
    officialUrl: "https://example.com/offer",
    verifiedAt: "2026-12-28",
  };
  assert.equal(dailyRuleValidUntil(rule, [offer]), Date.parse("2027-01-01T00:00:00Z"));
  assert.equal(
    dailyRuleValidUntil(rule, [{ ...offer, expiresAt: "2026-12-28" }]),
    Date.parse("2026-12-29T00:00:00Z"),
  );
  assert.equal(
    dailyRuleValidUntil(rule, [{ ...offer, expiresAt: "2026-12-28", expiresAtTimeZone: "America/Los_Angeles" }]),
    Date.parse("2026-12-29T08:00:00Z"),
  );
});

test("第 30 天全天 SSR 与运行时均可运行，第 31 天 00:00 一致复核", async () => {
  const { dailyRuleValidUntil } = await import("../src/entrypoints/ai-limit-rules");
  const rule: Extract<LimitRule, { type: "daily" }> = {
    id: "daily",
    type: "daily",
    provider: "Provider",
    timeZone: "UTC",
    hour: 0,
    minute: 0,
    officialUrl: "https://example.com/rules",
    verifiedAt: "2026-11-28",
  };
  const validUntil = dailyRuleValidUntil(rule, []);
  const day30 = Date.parse("2026-12-28T15:00:00Z");
  const day31 = Date.parse("2026-12-29T00:00:00Z");
  assert.equal(validUntil, day31);

  assert.equal(day30 < validUntil, true, "第 30 天 15:00Z 运行时仍可运行");
  assert.equal(canRunDailyRule(rule, new Set(), "2026-12-28"), true, "第 30 天 SSR 仍可运行");
  assert.equal(day31 < validUntil, false, "第 31 天 00:00Z 运行时需要复核");
  assert.equal(canRunDailyRule(rule, new Set(), "2026-12-29"), false, "第 31 天 SSR 需要复核");
});

function fakeTime(dataset: Record<string, string>) {
  const element = {
    dataset: { resetRule: "", ...dataset },
    dateTime: "",
    textContent: null as string | null,
    removeAttribute(name: string) {
      if (name === "data-reset-rule") delete element.dataset.resetRule;
    },
  };
  return element;
}

test("mount 在浏览器过期后显示复核，有效对照仍计算且模块幂等", () => {
  const validUntil = String(Date.parse("2027-01-01T00:00:00Z"));
  const validUtc = fakeTime({ timeZone: "UTC", hour: "0", minute: "0", validUntil });
  const validPacific = fakeTime({ timeZone: "America/Los_Angeles", hour: "0", minute: "0", validUntil });
  const expired = fakeTime({
    timeZone: "UTC",
    hour: "0",
    minute: "0",
    validUntil: String(Date.parse("2026-12-28T00:00:00Z")),
  });
  const missingValidUntil = fakeTime({ timeZone: "UTC", hour: "0", minute: "0" });
  const malformedValidUntil = fakeTime({ timeZone: "UTC", hour: "0", minute: "0", validUntil: "invalid" });
  const invalid = fakeTime({ timeZone: "Mars/Olympus", hour: "0", minute: "0", validUntil });
  const elements = [validUtc, validPacific, expired, missingValidUntil, malformedValidUntil, invalid];
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      documentElement: { lang: "zh-CN" },
      querySelectorAll(selector: string) {
        assert.equal(selector, "time[data-reset-rule]");
        return elements;
      },
    },
  });
  let nowCalls = 0;
  try {
    mountAiLimitRules(() => {
      nowCalls += 1;
      return Date.parse("2026-12-28T00:00:00Z");
    });
    assert.equal(validUtc.dateTime, "2026-12-29T00:00:00.000Z");
    assert.equal(validUtc.textContent, validUtc.dateTime);
    assert.equal(validPacific.dateTime, "2026-12-28T08:00:00.000Z");
    assert.equal(validPacific.textContent, validPacific.dateTime);
    assert.equal(validUtc.dataset.resetRule, "");
    assert.equal(validPacific.dataset.resetRule, "");
    for (const stale of [expired, missingValidUntil, malformedValidUntil, invalid]) {
      assert.equal("resetRule" in stale.dataset, false, "过期或非法节点必须移除 data-reset-rule");
      assert.equal(stale.dateTime, "");
      assert.equal(stale.textContent, "需要复核");
    }
    assert.equal(nowCalls, 1);

    mountAiLimitRules(() => {
      throw new Error("重复 mount 不应再次读取时间");
    });
    assert.equal(validUtc.textContent, "2026-12-29T00:00:00.000Z");
    assert.equal(expired.textContent, "需要复核");
    assert.equal(nowCalls, 1);
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument);
    else delete (globalThis as { document?: unknown }).document;
  }
});

test("公开运行时只读 dataset，不读账号存储也不注入 HTML", async () => {
  const source = await readFile(new URL("../src/entrypoints/ai-limit-rules.ts", import.meta.url), "utf8");
  assert.match(source, /querySelectorAll<HTMLTimeElement>\("time\[data-reset-rule\]"\)/);
  assert.doesNotMatch(stripComments(source), /localStorage|sessionStorage|fetch\(|XMLHttpRequest|innerHTML|setInterval|requestAnimationFrame/);
});
