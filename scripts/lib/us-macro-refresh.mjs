const OPERATIONAL_KEYS = new Set(["fetched_at", "verified_at", "stale"]);

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value).sort().map((key) => [key, stableValue(value[key])]),
    );
  }
  return value;
}

function contentOf(macro) {
  return stableValue(Object.fromEntries(
    Object.entries(macro ?? {}).filter(([key]) => !OPERATIONAL_KEYS.has(key)),
  ));
}

export function sameMacro(a, b) {
  if (!a || !b) return false;
  return JSON.stringify(contentOf(a)) === JSON.stringify(contentOf(b));
}

export function withMacroVerification(current, incoming, nowSeconds) {
  const now = Math.floor(nowSeconds);
  if (!sameMacro(current, incoming)) {
    return { ...incoming, fetched_at: now, verified_at: now };
  }
  const previous = Number(current.verified_at ?? current.fetched_at ?? 0);
  if (now - previous < 72 * 3600) return null;
  return { ...incoming, fetched_at: current.fetched_at, verified_at: now };
}

export function nextSnapshotTs(currentTs, macroFetchedAt) {
  return Math.max(Number(currentTs ?? 0), Number(macroFetchedAt ?? 0));
}
