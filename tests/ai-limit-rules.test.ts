import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  canRunDailyRule,
  mountAiLimitRules,
  nextDailyReset,
  type DailyRule,
} from "../src/entrypoints/ai-limit-rules";
import type { LimitRule } from "../src/lib/ai-resource-schema";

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

test("mount 用注入时间写绝对 ISO，跳过非法节点且模块幂等", () => {
  const validUtc = {
    dataset: { timeZone: "UTC", hour: "0", minute: "0" },
    dateTime: "",
    textContent: null,
  };
  const validPacific = {
    dataset: { timeZone: "America/Los_Angeles", hour: "0", minute: "0" },
    dateTime: "",
    textContent: null,
  };
  const invalid = {
    dataset: { timeZone: "Mars/Olympus", hour: "0", minute: "0" },
    dateTime: "",
    textContent: null,
  };
  const elements = [validUtc, validPacific, invalid];
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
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
    assert.equal(invalid.dateTime, "");
    assert.equal(invalid.textContent, null);
    assert.equal(nowCalls, 1);

    mountAiLimitRules(() => {
      throw new Error("重复 mount 不应再次读取时间");
    });
    assert.equal(validUtc.textContent, "2026-12-29T00:00:00.000Z");
    assert.equal(nowCalls, 1);
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument);
    else delete (globalThis as { document?: unknown }).document;
  }
});

test("公开运行时只读 dataset，不读账号存储也不注入 HTML", async () => {
  const source = await readFile(new URL("../src/entrypoints/ai-limit-rules.ts", import.meta.url), "utf8");
  assert.match(source, /querySelectorAll<HTMLTimeElement>\("time\[data-reset-rule\]"\)/);
  assert.doesNotMatch(source, /localStorage|sessionStorage|fetch\(|XMLHttpRequest|innerHTML|setInterval|requestAnimationFrame/);
});
