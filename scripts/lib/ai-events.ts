import { createHash } from "node:crypto";

import type { IndexItem } from "../build-ai-index";

export type RawEventItem = {
  canonicalId: string;
  publisher: string;
  publishedAt?: string;
  sourceTimeZone?: string;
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
  publishedAt?: string;
  sourceTimeZone?: string;
  discoveredAt: string;
  originalTitle: string;
  translatedTitle?: string;
  url: string;
};

export type AiEventObservation = AiEventSource & {
  topic: string;
  entities: string[];
  score: number;
};

export type AiEvent = {
  id: string;
  originalTitle: string;
  translatedTitle?: string;
  publishedAt?: string;
  sourceTimeZone?: string;
  topic: string;
  entities: string[];
  firstSeen: string;
  lastSeen: string;
  publisherCount: number;
  sources: AiEventSource[];
  possibleMirror: boolean;
  latestObservation: AiEventObservation;
  bestScore: number;
  /** 事件排序分；与原始条目的 bestScore 不是同一口径。 */
  score: number;
};

export type AiEventsDocument = {
  version: 1;
  meta: { latestDiscoveredAt: string; windowDays: 30; eventCount: number };
  events: AiEvent[];
};

type ObservedEventItem = RawEventItem & {
  bestObservation: RawEventItem;
  observedDates: string[];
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
    ...(item.publishedAt ? { publishedAt: item.publishedAt } : {}),
    ...(item.sourceTimeZone ? { sourceTimeZone: item.sourceTimeZone } : {}),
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

function compareObservationRepresentative(a: RawEventItem, b: RawEventItem): number {
  return compareText(b.discoveredAt, a.discoveredAt)
    || b.score - a.score
    || compareText(a.canonicalId, b.canonicalId)
    || compareText(a.publisher, b.publisher)
    || compareText(a.url, b.url);
}

function compareObserved(a: ObservedEventItem, b: ObservedEventItem): number {
  return compareText(a.observedDates[0], b.observedDates[0])
    || compareText(a.canonicalId, b.canonicalId)
    || compareText(a.publisher, b.publisher);
}

function dayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / DAY_MS;
}

function meaningfulTokens(title: string): Set<string> {
  const words = title.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return new Set(words.filter((word) => !STOP_WORDS.has(word)));
}

function pairSimilarity(a: ObservedEventItem, b: ObservedEventItem): number | null {
  if (a.canonicalId === b.canonicalId || a.publisher === b.publisher) return null;
  if (!a.entities.some((entity) => b.entities.includes(entity))) return null;
  const withinWindow = a.observedDates.some((aDate) =>
    b.observedDates.some((bDate) => Math.abs(dayNumber(aDate) - dayNumber(bDate)) <= 3));
  if (!withinWindow) return null;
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

function hasPossibleMirror(members: ObservedEventItem[]): boolean {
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
    ...(item.publishedAt ? { publishedAt: item.publishedAt } : {}),
    ...(item.sourceTimeZone ? { sourceTimeZone: item.sourceTimeZone } : {}),
    discoveredAt: item.discoveredAt,
    originalTitle: item.originalTitle,
    ...(item.translatedTitle ? { translatedTitle: item.translatedTitle } : {}),
    url: item.url,
  };
}

function toObservation(item: RawEventItem): AiEventObservation {
  return {
    ...toSource(item),
    topic: item.topic,
    entities: [...item.entities],
    score: item.score,
  };
}

/** 每个 canonical 分别保留最新观测与最高分观测，日期集合保留完整生命周期。 */
function mergeObservations(items: RawEventItem[]): ObservedEventItem[] {
  const byCanonicalId = new Map<string, {
    latest: RawEventItem;
    best: RawEventItem;
    observedDates: Set<string>;
  }>();
  for (const item of items) {
    const existing = byCanonicalId.get(item.canonicalId);
    if (!existing) {
      byCanonicalId.set(item.canonicalId, {
        latest: item,
        best: item,
        observedDates: new Set([item.discoveredAt]),
      });
      continue;
    }
    existing.observedDates.add(item.discoveredAt);
    if (compareObservationRepresentative(item, existing.latest) < 0) existing.latest = item;
    if (compareRepresentative(item, existing.best) < 0) existing.best = item;
  }
  return [...byCanonicalId.values()]
    .map(({ latest, best, observedDates }) => ({
      ...latest,
      bestObservation: best,
      observedDates: [...observedDates].sort(compareText),
    }))
    .sort(compareObserved);
}

export function buildAiEvents(items: readonly (IndexItem | RawEventItem)[]): AiEventsDocument {
  const rawItems = items.map((item) => isRawEventItem(item) ? item : toRawEventItem(item)).sort(compareRaw);
  const latestDiscoveredAt = rawItems.reduce(
    (latest, item) => item.discoveredAt > latest ? item.discoveredAt : latest,
    "",
  );
  const observedItems = mergeObservations(rawItems);

  const groups: ObservedEventItem[][] = [];
  for (const item of observedItems) {
    const group = groups.find((members) =>
      members.length < MAX_GROUP_SIZE && members.every((member) => pairSimilarity(member, item) !== null));
    if (group) group.push(item);
    else groups.push([item]);
  }

  const events = groups
    .filter((members) => new Set(members.map((member) => member.publisher)).size >= 2)
    .map((members): AiEvent | null => {
      const orderedSources = [...members].sort(compareRepresentative);
      const bestObservations = members.map((member) => member.bestObservation).sort(compareRepresentative);
      const seed = [...members].sort(compareObserved)[0];
      const representative = bestObservations[0];
      const latestObservation = [...members].sort(compareObservationRepresentative)[0];
      const firstSeen = seed.observedDates[0];
      const lastSeen = members.reduce(
        (latest, member) => {
          const memberLastSeen = member.observedDates.at(-1)!;
          return memberLastSeen > latest ? memberLastSeen : latest;
        },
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
        ...(representative.publishedAt ? { publishedAt: representative.publishedAt } : {}),
        ...(representative.sourceTimeZone ? { sourceTimeZone: representative.sourceTimeZone } : {}),
        topic: representative.topic,
        entities: [...new Set(members.flatMap((member) => member.entities))].sort(compareText),
        firstSeen,
        lastSeen,
        publisherCount,
        sources: orderedSources.slice(0, MAX_SOURCES).map(toSource),
        possibleMirror,
        latestObservation: toObservation(latestObservation),
        bestScore: representative.score,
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
