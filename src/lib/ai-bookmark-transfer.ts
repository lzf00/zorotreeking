import { canonicalUrl } from "@/lib/canonical-url";
import { MAX_BOOKMARKS, normalizeBookmarks, type Bookmark } from "@/lib/ai-bookmark-store";

export const MAX_IMPORT_BYTES = 512 * 1024;

export type BookmarkImportResult = {
  status: "ok" | "malformed" | "wrong-version" | "too-large" | "empty" | "read-error";
  validItems: Bookmark[];
  invalidCount: number;
  reasons: string[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

function validCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function emptyResult(status: BookmarkImportResult["status"]): BookmarkImportResult {
  return { status, validItems: [], invalidCount: 0, reasons: [] };
}

/** Parse an untrusted backup independently from the forgiving local-storage normalizer. */
export function parseBookmarkImport(text: string, byteLength: number): BookmarkImportResult {
  if (byteLength > MAX_IMPORT_BYTES) return emptyResult("too-large");

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return emptyResult("malformed");
  }
  if (!isRecord(raw) || raw.version !== 1) return emptyResult("wrong-version");
  if (!Array.isArray(raw.items)) return emptyResult("malformed");

  const byId = new Map<string, Bookmark>();
  const reasons: string[] = [];
  let invalidCount = 0;

  for (const entry of raw.items) {
    const reject = (reason: string) => {
      invalidCount += 1;
      reasons.push(reason);
    };
    if (!isRecord(entry)) {
      reject("missing-field");
      continue;
    }

    const title = typeof entry.title === "string" ? entry.title.trim() : "";
    const url = typeof entry.url === "string" ? entry.url.trim() : "";
    const source = typeof entry.source === "string" ? entry.source.trim() : "";
    const date = typeof entry.date === "string" ? entry.date.trim() : "";
    const savedAt = typeof entry.savedAt === "string" ? entry.savedAt.trim() : "";
    const topic = typeof entry.topic === "string" ? entry.topic.trim() : "";

    if (!title || !url || !source || !date || !savedAt) {
      reject("missing-field");
      continue;
    }
    if (!validHttpUrl(url)) {
      reject("invalid-url");
      continue;
    }
    if (!validCalendarDate(date)) {
      reject("invalid-date");
      continue;
    }
    const timestamp = Date.parse(savedAt);
    if (!Number.isFinite(timestamp)) {
      reject("invalid-saved-at");
      continue;
    }

    const bookmark: Bookmark = {
      id: canonicalUrl(url),
      title,
      url,
      source,
      date,
      savedAt: new Date(timestamp).toISOString(),
    };
    if (topic) bookmark.topic = topic;

    const previous = byId.get(bookmark.id);
    if (!previous || Date.parse(bookmark.savedAt) > Date.parse(previous.savedAt)) {
      byId.set(bookmark.id, bookmark);
    }
  }

  if (byId.size === 0) return { ...emptyResult("empty"), invalidCount, reasons };
  return { status: "ok", validItems: [...byId.values()], invalidCount, reasons };
}

/** Merge backups without evicting an existing id when the 200-item capacity is full. */
export function mergeImportedBookmarks(current: readonly Bookmark[], incoming: readonly Bookmark[]) {
  const byId = new Map(normalizeBookmarks({ version: 1, items: current }).map((item) => [item.id, item]));
  const counts = { added: 0, updated: 0, unchanged: 0, capDropped: 0 };
  const ordered = [...incoming].sort((a, b) => b.savedAt.localeCompare(a.savedAt) || a.id.localeCompare(b.id));

  for (const item of ordered) {
    const previous = byId.get(item.id);
    if (previous) {
      if (Date.parse(item.savedAt) > Date.parse(previous.savedAt)) {
        byId.set(item.id, item);
        counts.updated += 1;
      } else {
        counts.unchanged += 1;
      }
    } else if (byId.size < MAX_BOOKMARKS) {
      byId.set(item.id, item);
      counts.added += 1;
    } else {
      counts.capDropped += 1;
    }
  }
  return {
    items: normalizeBookmarks({ version: 1, items: [...byId.values()] }),
    counts,
  };
}

export function serializeBookmarks(items: readonly Bookmark[]): string {
  return JSON.stringify({ version: 1, items: normalizeBookmarks({ version: 1, items }) }, null, 2) + "\n";
}
