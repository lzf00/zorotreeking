import { needsReview, offerExpiryMs } from "../lib/ai-resource-schema";
import type { LimitRule, Offer } from "../lib/ai-resource-schema";
import { nextDailyReset as nextZonedDailyReset } from "../lib/zoned-time";

export type DailyRule = Pick<Extract<LimitRule, { type: "daily" }>, "timeZone" | "hour" | "minute">;

let aiLimitRulesMounted = false;

export function canRunDailyRule(
  rule: LimitRule,
  activeOfferIds: ReadonlySet<string>,
  buildDate: string,
): boolean {
  return rule.type === "daily" &&
    !needsReview(rule.verifiedAt, buildDate) &&
    (rule.offerId === undefined || activeOfferIds.has(rule.offerId));
}

export function dailyRuleValidUntil(
  rule: Extract<LimitRule, { type: "daily" }>,
  offers: readonly Offer[],
): number {
  const verifiedUntil = Date.parse(`${rule.verifiedAt}T00:00:00Z`) + 30 * 86_400_000;
  if (!rule.offerId) return verifiedUntil;
  const offer = offers.find((candidate) => candidate.id === rule.offerId);
  return offer ? Math.min(verifiedUntil, offerExpiryMs(offer)) : Number.NaN;
}

export function nextDailyReset(rule: DailyRule, nowMs: number): number {
  if (!Number.isFinite(nowMs)) throw new Error("Invalid nowMs for daily reset");
  if (rule.timeZone !== "UTC" && rule.timeZone !== "America/Los_Angeles") {
    throw new Error(`Unsupported daily reset timeZone: ${String(rule.timeZone)}`);
  }
  if (rule.hour !== 0) throw new Error("Daily reset hour must be 0");
  if (rule.minute !== 0) throw new Error("Daily reset minute must be 0");
  return nextZonedDailyReset(new Date(nowMs), rule.timeZone).getTime();
}

export function mountAiLimitRules(now: () => number = () => Date.now()): void {
  if (aiLimitRulesMounted || typeof document === "undefined") return;
  aiLimitRulesMounted = true;

  const nowMs = now();
  for (const element of document.querySelectorAll<HTMLTimeElement>("time[data-reset-rule]")) {
    const showNeedsReview = () => {
      element.removeAttribute("data-reset-rule");
      element.dateTime = "";
      element.textContent = document.documentElement.lang.toLowerCase().startsWith("en")
        ? "Needs review"
        : "需要复核";
    };
    const validUntil = Number(element.dataset.validUntil);
    if (!Number.isFinite(nowMs) || !Number.isFinite(validUntil) || nowMs >= validUntil) {
      showNeedsReview();
      continue;
    }
    try {
      const rule = {
        timeZone: element.dataset.timeZone,
        hour: Number(element.dataset.hour),
        minute: Number(element.dataset.minute),
      } as DailyRule;
      const iso = new Date(nextDailyReset(rule, nowMs)).toISOString();
      element.dateTime = iso;
      element.textContent = iso;
    } catch {
      showNeedsReview();
    }
  }
}
