export type Bookmark = {
  id: string;
  title: string;
  url: string;
  source: string;
  date: string;
  savedAt: string;
  topic?: string;
};

export const MAX_BOOKMARKS = 200;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function validHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

/** Validate untrusted storage, keep the newest copy of each id, and cap the list. */
export function normalizeBookmarks(raw: unknown): Bookmark[] {
  if (!isRecord(raw) || raw.version !== 1 || !Array.isArray(raw.items)) return [];

  const valid: Bookmark[] = [];
  for (const entry of raw.items) {
    if (!isRecord(entry)) continue;
    const id = typeof entry.id === "string" ? entry.id.trim() : "";
    const title = typeof entry.title === "string" ? entry.title.trim() : "";
    const url = typeof entry.url === "string" ? entry.url.trim() : "";
    const source = typeof entry.source === "string" ? entry.source.trim() : "";
    const date = typeof entry.date === "string" ? entry.date.trim() : "";
    const savedAt = typeof entry.savedAt === "string" ? entry.savedAt.trim() : "";
    const topic = typeof entry.topic === "string" ? entry.topic.trim() : "";
    if (!id || !title || !url || !source || !date || !savedAt || !validHttpUrl(url)) continue;
    const timestamp = Date.parse(savedAt);
    if (!Number.isFinite(timestamp)) continue;

    const bookmark: Bookmark = {
      id,
      title,
      url,
      source,
      date,
      savedAt: new Date(timestamp).toISOString(),
    };
    if (topic) bookmark.topic = topic;
    valid.push(bookmark);
  }

  valid.sort((a, b) => b.savedAt.localeCompare(a.savedAt) || a.id.localeCompare(b.id));
  const byId = new Map<string, Bookmark>();
  for (const bookmark of valid) {
    if (!byId.has(bookmark.id)) byId.set(bookmark.id, bookmark);
  }
  return [...byId.values()].slice(0, MAX_BOOKMARKS);
}

/** Toggle by canonical id without mutating the caller's array. */
export function toggleBookmark(items: readonly Bookmark[], item: Bookmark): Bookmark[] {
  const current = normalizeBookmarks({ version: 1, items });
  if (current.some((entry) => entry.id === item.id)) {
    return current.filter((entry) => entry.id !== item.id);
  }
  return normalizeBookmarks({ version: 1, items: [...current, item] });
}
