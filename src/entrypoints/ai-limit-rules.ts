import { needsReview } from "../lib/ai-resource-schema";
import type { LimitRule } from "../lib/ai-resource-schema";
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
      // Invalid public markup remains an empty, non-misleading time node.
    }
  }
}
