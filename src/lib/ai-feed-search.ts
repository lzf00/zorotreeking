export type FeedRecord = {
  id: string;
  title: string;
  titleEn?: string;
  url: string;
  source: string;
  date: string;
  topic: string;
  topics: string[];
  score: number;
  band: string;
  digest: string;
  /** Existing deterministic entity matches; used only to scope entity pages. */
  entities?: string[];
  /** Localized labels for all topic memberships, used only for matching text. */
  topicLabels?: string[];
  summary?: string;
  summaryEn?: string;
};

export type FeedQuery = {
  q: string;
  topic: string;
  source: string;
  unreadOnly: boolean;
};

export type FeedScope = { entity?: string };

export const FEED_PAGE_SIZE = 48;

const ALLOWED_TOPICS = new Set([
  "foundation",
  "reasoning",
  "multimodal",
  "agents",
  "evaluation",
  "safety",
  "opensource",
  "industry",
  "infra",
]);

const clean = (value: string | null) => (value ?? "").trim().slice(0, 120);

export function normalizeFeedQuery(params: URLSearchParams): FeedQuery {
  const topic = clean(params.get("topic"));
  return {
    q: clean(params.get("q")),
    topic: ALLOWED_TOPICS.has(topic) ? topic : "",
    source: clean(params.get("source")),
    unreadOnly: params.get("unread") === "1",
  };
}

export function filterFeedItems(
  items: readonly FeedRecord[],
  query: FeedQuery,
  readIds: ReadonlySet<string>,
  scope: FeedScope = {},
): FeedRecord[] {
  const needle = query.q.toLocaleLowerCase();
  return items.filter((item) => {
    if (scope.entity && !item.entities?.includes(scope.entity)) return false;
    if (query.topic && !item.topics.includes(query.topic)) return false;
    if (query.source && item.source !== query.source) return false;
    if (query.unreadOnly && readIds.has(item.id)) return false;
    if (!needle) return true;
    return [item.title, item.titleEn, item.summary, item.summaryEn, item.source, item.topic, ...(item.topicLabels ?? [])]
      .filter(Boolean)
      .join(" ")
      .toLocaleLowerCase()
      .includes(needle);
  });
}

export function feedQueryString(query: FeedQuery): string {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  if (query.topic) params.set("topic", query.topic);
  if (query.source) params.set("source", query.source);
  if (query.unreadOnly) params.set("unread", "1");
  return params.toString();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function optionalString(record: Record<string, unknown>, key: string): boolean {
  return record[key] === undefined || typeof record[key] === "string";
}

function validFeedRecord(value: unknown): value is FeedRecord {
  if (!isRecord(value)) return false;
  for (const key of ["id", "title", "url", "source", "date", "topic", "band", "digest"]) {
    if (typeof value[key] !== "string" || !(value[key] as string).trim()) return false;
  }
  if (typeof value.score !== "number" || !Number.isFinite(value.score)) return false;
  if (!["titleEn", "summary", "summaryEn"].every((key) => optionalString(value, key))) return false;
  if (!Array.isArray(value.topics) || value.topics.length === 0 || !value.topics.every((entry) => typeof entry === "string" && entry.trim())) return false;
  if (value.topicLabels !== undefined && (!Array.isArray(value.topicLabels) || !value.topicLabels.every((entry) => typeof entry === "string"))) return false;
  if (value.entities !== undefined && (!Array.isArray(value.entities) || !value.entities.every((entry) => typeof entry === "string"))) {
    return false;
  }
  try {
    const url = new URL(value.url as string);
    const id = new URL(value.id as string);
    return [url.protocol, id.protocol].every((protocol) => protocol === "http:" || protocol === "https:");
  } catch {
    return false;
  }
}

/** Malformed data fails the enhancement, leaving the server-rendered feed intact. */
export function parseFeedIndex(raw: unknown): FeedRecord[] {
  if (!isRecord(raw) || raw.version !== 1 || !Array.isArray(raw.items) || !raw.items.every(validFeedRecord)) {
    throw new Error("Invalid AI feed index");
  }
  return raw.items;
}
