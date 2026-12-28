import offersDocument from "@/data/ai-offers.json";
import limitRulesDocument from "@/data/ai-limit-rules.json";
import modelsDocument from "@/data/ai-models.json";
import { aiEvents } from "@/lib/ai-events";
import {
  assertAiResource as assertSchemaAiResource,
  currentOffers,
  parseLimitRules,
  parseModels,
  parseOffers,
  type ResourceAvailability,
  type ResourceKey,
} from "@/lib/ai-resource-schema";

export type { ResourceAvailability, ResourceKey } from "@/lib/ai-resource-schema";
export type ResourceCounts = {
  models: unknown[];
  offers: unknown[];
  events: unknown[];
};

export const AI_RESOURCE_META = {
  models: { zh: "/ai/models", en: "/en/ai/models", labelZh: "模型", labelEn: "Models" },
  free: { zh: "/ai/free", en: "/en/ai/free", labelZh: "免费额度", labelEn: "Free access" },
  events: { zh: "/ai/events", en: "/en/ai/events", labelZh: "多来源事件", labelEn: "Event tracking" },
} as const;

export function availabilityFor(counts: ResourceCounts): ResourceAvailability {
  return {
    models: counts.models.length >= 4,
    free: counts.offers.length >= 1,
    events: counts.events.length >= 1,
  };
}

export function resourceForPath(pathname: string): ResourceKey | undefined {
  const normalized = pathname
    .replace(/^\/en(?=\/|$)/, "")
    .replace(/\/+$/, "") || "/";
  if (normalized === "/ai/models") return "models";
  if (normalized === "/ai/free") return "free";
  if (normalized === "/ai/events") return "events";
  return undefined;
}

const parsedOffers = parseOffers(offersDocument);
export const aiOffers = currentOffers(parsedOffers);
export const aiModels = parseModels(modelsDocument);
export const aiLimitRules = parseLimitRules(limitRulesDocument, parsedOffers);
export { aiEvents } from "@/lib/ai-events";

export const aiResourceAvailability = availabilityFor({
  models: aiModels,
  offers: aiOffers,
  events: aiEvents,
});

export function assertAiResource(
  key: ResourceKey,
  availability: ResourceAvailability = aiResourceAvailability,
): void {
  assertSchemaAiResource(key, availability);
}

export type AiSectionItem = {
  id: string;
  labelZh: string;
  labelEn: string;
  href: string;
  group: "content" | "tools";
  active: (path: string) => boolean;
  resource?: ResourceKey;
};

const resourceItem = (key: ResourceKey): AiSectionItem => ({
  id: key,
  labelZh: AI_RESOURCE_META[key].labelZh,
  labelEn: AI_RESOURCE_META[key].labelEn,
  href: AI_RESOURCE_META[key].zh,
  group: "content",
  active: (path) => resourceForPath(path) === key,
  resource: key,
});

export const AI_SECTION_ITEMS: readonly AiSectionItem[] = [
  { id: "featured", labelZh: "精选", labelEn: "Featured", href: "/ai", group: "content", active: (path) => path === "/ai" },
  { id: "all", labelZh: "全部 AI 动态", labelEn: "All AI updates", href: "/ai/all", group: "content", active: (path) => path.startsWith("/ai/all") },
  { id: "digest", labelZh: "AI 日报", labelEn: "Daily", href: "/ai/digest", group: "content", active: (path) => path.startsWith("/ai/digest") },
  { id: "topics", labelZh: "主题", labelEn: "Topics", href: "/ai/topics", group: "content", active: (path) => path.startsWith("/ai/topics") || path.startsWith("/ai/topic/") || path.startsWith("/ai/entity/") },
  resourceItem("models"),
  resourceItem("free"),
  resourceItem("events"),
  { id: "starred", labelZh: "收藏", labelEn: "Starred", href: "/ai/starred", group: "content", active: (path) => path.startsWith("/ai/starred") },
  { id: "agent", labelZh: "Agent 接入", labelEn: "Agent access", href: "/ai/agent", group: "tools", active: (path) => path.startsWith("/ai/agent") },
  { id: "about", labelZh: "关于", labelEn: "About", href: "/ai/about", group: "tools", active: (path) => path.startsWith("/ai/about") },
  { id: "more", labelZh: "更多", labelEn: "More", href: "/ai/more", group: "tools", active: (path) => path.startsWith("/ai/more") },
];

export function availableAiSectionItems(
  availability: ResourceAvailability = aiResourceAvailability,
): AiSectionItem[] {
  return AI_SECTION_ITEMS.filter((item) => !item.resource || availability[item.resource]);
}

export function currentAiSectionItem(
  pathname: string,
  availability: ResourceAvailability = aiResourceAvailability,
): AiSectionItem | undefined {
  const path = pathname.replace(/^\/en(?=\/|$)/, "").replace(/\/+$/, "") || "/";
  return availableAiSectionItems(availability).find((item) => item.active(path));
}
