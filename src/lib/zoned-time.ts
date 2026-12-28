type ZonedParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  const cached = formatters.get(timeZone);
  if (cached) return cached;
  try {
    const value = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    formatters.set(timeZone, value);
    return value;
  } catch {
    throw new Error(`Invalid IANA time zone: ${timeZone}`);
  }
}

function partsAt(instant: Date, timeZone: string): ZonedParts {
  const values = new Map<string, number>();
  for (const part of formatter(timeZone).formatToParts(instant)) {
    if (part.type !== "literal") values.set(part.type, Number(part.value));
  }
  const parts = {
    year: values.get("year"),
    month: values.get("month"),
    day: values.get("day"),
    hour: values.get("hour"),
    minute: values.get("minute"),
    second: values.get("second"),
  };
  if (Object.values(parts).some((value) => value === undefined || !Number.isFinite(value))) {
    throw new Error(`Unable to read zoned time parts for ${timeZone}`);
  }
  return parts as ZonedParts;
}

function instant(value: Date | string): Date {
  const result = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (!Number.isFinite(result.getTime())) throw new Error(`Invalid instant: ${String(value)}`);
  return result;
}

function calendarTimestamp(date: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`Invalid calendar date: ${date}`);
  const timestamp = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== date) {
    throw new Error(`Invalid calendar date: ${date}`);
  }
  return timestamp;
}

function offsetMilliseconds(instant: Date, timeZone: string): number {
  const parts = partsAt(instant, timeZone);
  const zonedAsUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  return zonedAsUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

export function zonedMidnight(date: string, timeZone: string): Date {
  const target = calendarTimestamp(date);
  formatter(timeZone);
  let candidate = target;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const next = target - offsetMilliseconds(new Date(candidate), timeZone);
    if (next === candidate) break;
    candidate = next;
  }
  const result = new Date(candidate);
  const parts = partsAt(result, timeZone);
  const localDate = `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
  if (localDate !== date || parts.hour !== 0 || parts.minute !== 0 || parts.second !== 0) {
    throw new Error(`No exact local midnight for ${date} in ${timeZone}`);
  }
  return result;
}

export function nextDailyReset(value: Date | string, timeZone: string): Date {
  const now = instant(value);
  const parts = partsAt(now, timeZone);
  const localDate = `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
  const midnight = zonedMidnight(localDate, timeZone);
  if (midnight.getTime() > now.getTime()) return midnight;
  const nextDate = new Date(calendarTimestamp(localDate) + 86_400_000).toISOString().slice(0, 10);
  return zonedMidnight(nextDate, timeZone);
}
