export const MAX_READ_ITEMS = 2000;
export const READ_STORAGE_KEY = "zoro:ai-read:v1";

export type ReadStorageResult = {
  ids: string[];
  status: "ok" | "corrupted" | "unavailable";
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function normalizeReadIds(raw: unknown): string[] {
  if (!isRecord(raw) || raw.version !== 1 || !Array.isArray(raw.ids)) return [];
  const seen = new Set<string>();
  for (const value of raw.ids) {
    if (typeof value !== "string") continue;
    const id = value.trim();
    if (id) seen.add(id);
  }
  return [...seen].slice(-MAX_READ_ITEMS);
}

/** Re-marking an item moves it to the newest end without changing its cardinality. */
export function markRead(ids: readonly string[], id: string): string[] {
  const clean = id.trim();
  if (!clean) return normalizeReadIds({ version: 1, ids });
  return normalizeReadIds({ version: 1, ids: [...ids.filter((entry) => entry !== clean), clean] });
}

export function loadReadIds(storage: Pick<Storage, "getItem">): ReadStorageResult {
  let stored: string | null;
  try {
    stored = storage.getItem(READ_STORAGE_KEY);
  } catch {
    return { ids: [], status: "unavailable" };
  }
  if (stored === null) return { ids: [], status: "ok" };
  try {
    const parsed: unknown = JSON.parse(stored);
    if (!isRecord(parsed) || parsed.version !== 1 || !Array.isArray(parsed.ids)) {
      return { ids: [], status: "corrupted" };
    }
    const ids = normalizeReadIds(parsed);
    const hasInvalidEntry = parsed.ids.some((value) => typeof value !== "string" || !value.trim());
    return { ids, status: hasInvalidEntry ? "corrupted" : "ok" };
  } catch {
    return { ids: [], status: "corrupted" };
  }
}

/** Returns false when persistence is blocked; callers keep the normalized IDs in memory. */
export function saveReadIds(storage: Pick<Storage, "setItem">, ids: readonly string[]): boolean {
  try {
    storage.setItem(READ_STORAGE_KEY, JSON.stringify({
      version: 1,
      ids: normalizeReadIds({ version: 1, ids }),
    }));
    return true;
  } catch {
    return false;
  }
}
