import { createHash } from "node:crypto";

import type { IndexItem } from "../build-ai-index";

export type RawEventItem = {
  canonicalId: string;
  publisher: string;
  publishedAt?: string;
  discoveredAt: string;
  originalTitle: string;
  translatedTitle?: string;
  comparisonTitle: string;
  comparisonKind: "original" | "translation";
  comparisonLanguage: "en" | "other";
  topic: string;
  entities: string[];
  score: number;
  url: string;
};

export type AiEventSource = {
  canonicalId: string;
  publisher: string;
  discoveredAt: string;
  originalTitle: string;
  translatedTitle?: string;
  url: string;
};

export type AiEvent = {
  id: string;
  originalTitle: string;
  translatedTitle?: string;
  topic: string;
  entities: string[];
  firstSeen: string;
  lastSeen: string;
  publisherCount: number;
  sources: AiEventSource[];
  possibleMirror: boolean;
  score: number;
};

export type AiEventsDocument = {
  version: 1;
  meta: { latestDiscoveredAt: string; windowDays: 30; eventCount: number };
  events: AiEvent[];
};

const NON_LATIN = /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af\u0400-\u04ff\u0600-\u06ff\u0900-\u097f]/u;
const STOP_WORDS = new Set("the a an and or of to in on for with from by is are was were be been being this that these those it its as at into over after before new latest how what why can could will would should ai openai chatgpt gpt gemini google deepmind claude anthropic deepseek model models llm agent agents".split(" "));
const DAY_MS = 86_400_000;
const MAX_GROUP_SIZE = 12;
const MAX_EVENTS = 30;
const MAX_SOURCES = 6;

export function isEnglishTitle(value: string): boolean {
  return /[A-Za-z]/.test(value) && !NON_LATIN.test(value);
}

export function publisherOf(url: string): string {
  return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
}

export function toRawEventItem(item: IndexItem): RawEventItem {
  const originalEnglish = isEnglishTitle(item.t);
  const translatedEnglish = Boolean(item.tEn && isEnglishTitle(item.tEn));
  const comparisonTitle = originalEnglish ? item.t : translatedEnglish ? item.tEn! : "";
  return {
    canonicalId: item.id,
    publisher: publisherOf(item.u),
    discoveredAt: item.d,
    originalTitle: item.t,
    ...(item.tEn ? { translatedTitle: item.tEn } : {}),
    comparisonTitle,
    comparisonKind: originalEnglish ? "original" : "translation",
    comparisonLanguage: comparisonTitle ? "en" : "other",
    topic: item.topic,
    entities: item.e,
    score: item.score,
    url: item.u,
  };
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareRaw(a: RawEventItem, b: RawEventItem): number {
  return compareText(a.discoveredAt, b.discoveredAt)
    || compareText(a.canonicalId, b.canonicalId)
    || compareText(a.publisher, b.publisher);
}

function compareRepresentative(a: RawEventItem, b: RawEventItem): number {
  return b.score - a.score
    || compareText(b.discoveredAt, a.discoveredAt)
    || compareText(a.canonicalId, b.canonicalId)
    || compareText(a.publisher, b.publisher)
    || compareText(a.url, b.url);
}

function dayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / DAY_MS;
}

function meaningfulTokens(title: string): Set<string> {
  const words = title.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return new Set(words.filter((word) => !STOP_WORDS.has(word)));
}

function pairSimilarity(a: RawEventItem, b: RawEventItem): number | null {
  if (a.canonicalId === b.canonicalId || a.publisher === b.publisher) return null;
  if (!a.entities.some((entity) => b.entities.includes(entity))) return null;
  if (Math.abs(dayNumber(a.discoveredAt) - dayNumber(b.discoveredAt)) > 3) return null;
  if (a.comparisonLanguage !== "en" || b.comparisonLanguage !== "en") return null;
  if (a.comparisonKind !== "original" && b.comparisonKind !== "original") return null;

  const aTokens = meaningfulTokens(a.comparisonTitle);
  const bTokens = meaningfulTokens(b.comparisonTitle);
  const shared = [...aTokens].filter((token) => bTokens.has(token));
  if (shared.length < 2) return null;
  const union = new Set([...aTokens, ...bTokens]);
  const similarity = shared.length / union.size;
  return similarity >= 0.22 ? similarity : null;
}

function isRawEventItem(item: IndexItem | RawEventItem): item is RawEventItem {
  return "canonicalId" in item && "url" in item;
}

function hasPossibleMirror(members: RawEventItem[]): boolean {
  for (let left = 0; left < members.length; left += 1) {
    for (let right = left + 1; right < members.length; right += 1) {
      const similarity = pairSimilarity(members[left], members[right]);
      if (similarity !== null && similarity >= 0.85) return true;
    }
  }
  return false;
}

function toSource(item: RawEventItem): AiEventSource {
  return {
    canonicalId: item.canonicalId,
    publisher: item.publisher,
    discoveredAt: item.discoveredAt,
    originalTitle: item.originalTitle,
    ...(item.translatedTitle ? { translatedTitle: item.translatedTitle } : {}),
    url: item.url,
  };
}

/** 同一 canonical 来源集合的跨期记录是重复观测，不是新的独立来源。 */
function mergeRepeatedGroups(groups: RawEventItem[][]): RawEventItem[][] {
  const bySources = new Map<string, RawEventItem[]>();
  for (const group of groups) {
    const signature = JSON.stringify([...new Set(group.map((member) => member.canonicalId))].sort(compareText));
    const existing = bySources.get(signature);
    if (existing) existing.push(...group);
    else bySources.set(signature, [...group]);
  }
  return [...bySources.values()];
}

function latestCanonicalMembers(members: RawEventItem[]): RawEventItem[] {
  const byCanonicalId = new Map<string, RawEventItem>();
  for (const member of members) {
    const existing = byCanonicalId.get(member.canonicalId);
    if (!existing || compareRepresentative(member, existing) < 0) byCanonicalId.set(member.canonicalId, member);
  }
  return [...byCanonicalId.values()].sort(compareRepresentative);
}

export function buildAiEvents(items: readonly (IndexItem | RawEventItem)[]): AiEventsDocument {
  const rawItems = items.map((item) => isRawEventItem(item) ? item : toRawEventItem(item)).sort(compareRaw);
  const latestDiscoveredAt = rawItems.reduce(
    (latest, item) => item.discoveredAt > latest ? item.discoveredAt : latest,
    "",
  );

  const groups: RawEventItem[][] = [];
  for (const item of rawItems) {
    const group = groups.find((members) =>
      members.length < MAX_GROUP_SIZE && members.every((member) => pairSimilarity(member, item) !== null));
    if (group) group.push(item);
    else groups.push([item]);
  }

  const publishableGroups = groups
    .filter((members) => new Set(members.map((member) => member.publisher)).size >= 2);
  const events = mergeRepeatedGroups(publishableGroups)
    .map((members): AiEvent | null => {
      const ordered = latestCanonicalMembers(members);
      const seed = [...members].sort(compareRaw)[0];
      const representative = ordered[0];
      const firstSeen = seed.discoveredAt;
      const lastSeen = members.reduce(
        (latest, member) => member.discoveredAt > latest ? member.discoveredAt : latest,
        firstSeen,
      );
      const ageDays = Math.max(0, dayNumber(latestDiscoveredAt) - dayNumber(lastSeen));
      if (ageDays > 30) return null;
      const possibleMirror = hasPossibleMirror(members);
      const publisherCount = new Set(members.map((member) => member.publisher)).size;
      return {
        id: `evt-${createHash("sha1").update(seed.canonicalId).digest("hex").slice(0, 12)}`,
        originalTitle: representative.originalTitle,
        ...(representative.translatedTitle ? { translatedTitle: representative.translatedTitle } : {}),
        topic: representative.topic,
        entities: [...new Set(members.flatMap((member) => member.entities))].sort(compareText),
        firstSeen,
        lastSeen,
        publisherCount,
        sources: ordered.slice(0, MAX_SOURCES).map(toSource),
        possibleMirror,
        score: (possibleMirror ? 0.5 : 1) * publisherCount * Math.exp(-ageDays / 7),
      };
    })
    .filter((event): event is AiEvent => event !== null)
    .sort((a, b) => b.score - a.score || compareText(b.lastSeen, a.lastSeen) || compareText(a.id, b.id))
    .slice(0, MAX_EVENTS);

  return {
    version: 1,
    meta: { latestDiscoveredAt, windowDays: 30, eventCount: events.length },
    events,
  };
}
