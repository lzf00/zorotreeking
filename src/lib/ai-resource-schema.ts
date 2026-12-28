import { nextDailyReset, zonedMidnight } from "./zoned-time";
import { siteDateString } from "./site-date";

export type LocalizedText = { zh: string; en: string };
export type ResourceKey = "models" | "free" | "events";
export type ResourceAvailability = Record<ResourceKey, boolean>;

export function assertAiResource(key: ResourceKey, availability: ResourceAvailability): void {
  if (!availability[key]) throw new Error(`AI resource unavailable: ${key}`);
}

export type Offer = {
  id: string;
  provider: string;
  title: LocalizedText;
  summary: LocalizedText;
  conditions: { zh: string[]; en: string[] };
  officialUrl: string;
  verifiedAt: string;
  expiresAt?: string;
  expiresAtTimeZone?: string;
};

export type LimitRule =
  | {
      id: string;
      type: "daily";
      offerId?: string;
      provider: string;
      timeZone: "UTC" | "America/Los_Angeles";
      hour: 0;
      minute: 0;
      officialUrl: string;
      verifiedAt: string;
    }
  | {
      id: string;
      type: "account";
      provider: string;
      guidance: LocalizedText;
      officialUrl: string;
      verifiedAt: string;
    };

export type ModelFact = {
  id: string;
  provider: string;
  name: string;
  version: string;
  officialUrl: string;
  contextTokens?: number;
  priceVariants: Array<{
    id: "standard" | "peak" | "off-peak";
    currency: "USD";
    unit: "1M tokens";
    input: number;
    output: number;
    cacheHitInput?: number;
    conditions: LocalizedText;
  }>;
  notes: LocalizedText;
  verifiedAt: string;
};

export type BenchmarkSet = {
  id: string;
  dataset: string;
  benchmarkVersion: string;
  metric: string;
  unit: "percent" | "elo" | "score";
  setting: string;
  sourceType: "vendor-self-reported" | "third-party";
  publisher: string;
  sourceUrl: string;
  publishedAt: string;
  verifiedAt: string;
  methodologyNote: LocalizedText;
  entries: Array<{
    modelId: string;
    factId?: string;
    score: number;
    effort?: string;
  }>;
};

type JsonObject = Record<string, unknown>;

const today = () => siteDateString(new Date());
function fail(path: string, message: string): never {
  throw new Error(`Invalid AI resource at ${path}: ${message}`);
}

function object(value: unknown, path: string): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    fail(path, "expected an object");
  }
  return value as JsonObject;
}

function exactKeys(value: JsonObject, allowed: readonly string[], path: string): void {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) fail(path, `unknown field(s): ${unknown.join(", ")}`);
}

function text(value: unknown, path: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    fail(path, "expected a non-empty string");
  }
  return value;
}

function localized(value: unknown, path: string): LocalizedText {
  const input = object(value, path);
  exactKeys(input, ["zh", "en"], path);
  return { zh: text(input.zh, `${path}.zh`), en: text(input.en, `${path}.en`) };
}

function localizedList(value: unknown, path: string): { zh: string[]; en: string[] } {
  const input = object(value, path);
  exactKeys(input, ["zh", "en"], path);
  const readList = (key: "zh" | "en") => {
    const list = input[key];
    if (!Array.isArray(list) || list.length === 0) fail(`${path}.${key}`, "expected a non-empty array");
    return list.map((entry, index) => text(entry, `${path}.${key}[${index}]`));
  };
  return { zh: readList("zh"), en: readList("en") };
}

function httpsUrl(value: unknown, path: string): string {
  const url = text(value, path);
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || !parsed.hostname) fail(path, "expected a valid HTTPS URL");
  } catch {
    fail(path, "expected a valid HTTPS URL");
  }
  return url;
}

function calendarDate(value: unknown, path: string): string {
  const date = text(value, path);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fail(path, "expected YYYY-MM-DD");
  const timestamp = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(timestamp) || siteDateString(new Date(timestamp)) !== date) {
    fail(path, "expected a real calendar date");
  }
  return date;
}

function verifiedDate(value: unknown, path: string, buildDate: string): string {
  const date = calendarDate(value, path);
  if (date > buildDate) fail(path, `verification date is after build date ${buildDate}`);
  return date;
}

function finitePrice(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    fail(path, "expected a finite non-negative number");
  }
  return value;
}

function envelope(value: unknown, label: string): unknown[] {
  const input = object(value, label);
  exactKeys(input, ["version", "items"], label);
  if (input.version !== 1) fail(`${label}.version`, "expected 1");
  if (!Array.isArray(input.items)) fail(`${label}.items`, "expected an array");
  return input.items;
}

function uniqueIds(items: Array<{ id: string }>, label: string): void {
  if (new Set(items.map((item) => item.id)).size !== items.length) {
    fail(label, "duplicate id");
  }
}

export function parseOffers(value: unknown, buildDate = today()): Offer[] {
  calendarDate(buildDate, "buildDate");
  const items = envelope(value, "offers").map((entry, index): Offer => {
    const path = `offers.items[${index}]`;
    const input = object(entry, path);
    exactKeys(input, [
      "id", "provider", "title", "summary", "conditions", "officialUrl",
      "verifiedAt", "expiresAt", "expiresAtTimeZone",
    ], path);
    const offer: Offer = {
      id: text(input.id, `${path}.id`),
      provider: text(input.provider, `${path}.provider`),
      title: localized(input.title, `${path}.title`),
      summary: localized(input.summary, `${path}.summary`),
      conditions: localizedList(input.conditions, `${path}.conditions`),
      officialUrl: httpsUrl(input.officialUrl, `${path}.officialUrl`),
      verifiedAt: verifiedDate(input.verifiedAt, `${path}.verifiedAt`, buildDate),
    };
    if (input.expiresAt !== undefined) {
      offer.expiresAt = calendarDate(input.expiresAt, `${path}.expiresAt`);
    }
    if (input.expiresAtTimeZone !== undefined) {
      const timeZone = text(input.expiresAtTimeZone, `${path}.expiresAtTimeZone`);
      try {
        new Intl.DateTimeFormat("en", { timeZone }).format(0);
      } catch {
        fail(`${path}.expiresAtTimeZone`, "expected an IANA time zone");
      }
      offer.expiresAtTimeZone = timeZone;
    }
    if (offer.expiresAtTimeZone && !offer.expiresAt) {
      fail(`${path}.expiresAtTimeZone`, "requires expiresAt");
    }
    return offer;
  });
  uniqueIds(items, "offers.items");
  return items;
}

export function offerExpiryMs(offer: Offer): number {
  if (!offer.expiresAt) return Number.POSITIVE_INFINITY;
  const timeZone = offer.expiresAtTimeZone ?? "UTC";
  const startOfExpiryDay = zonedMidnight(offer.expiresAt, timeZone);
  return nextDailyReset(startOfExpiryDay, timeZone).getTime();
}

export function currentOffers(offers: Offer[], value: Date | string = new Date()): Offer[] {
  const now = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(now.getTime())) throw new Error("Invalid AI resource at currentOffers.instant");
  return offers.filter((offer) => now.getTime() < offerExpiryMs(offer));
}

export function parseLimitRules(value: unknown, offers: Offer[] = [], buildDate = today()): LimitRule[] {
  calendarDate(buildDate, "buildDate");
  const offerIds = new Set(offers.map((offer) => offer.id));
  const items = envelope(value, "limitRules").map((entry, index): LimitRule => {
    const path = `limitRules.items[${index}]`;
    const input = object(entry, path);
    const common = {
      id: text(input.id, `${path}.id`),
      provider: text(input.provider, `${path}.provider`),
      officialUrl: httpsUrl(input.officialUrl, `${path}.officialUrl`),
      verifiedAt: verifiedDate(input.verifiedAt, `${path}.verifiedAt`, buildDate),
    };
    if (input.type === "daily") {
      exactKeys(input, [
        "id", "type", "offerId", "provider", "timeZone", "hour", "minute", "officialUrl", "verifiedAt",
      ], path);
      if (input.timeZone !== "UTC" && input.timeZone !== "America/Los_Angeles") {
        fail(`${path}.timeZone`, "unsupported time zone");
      }
      if (input.hour !== 0) fail(`${path}.hour`, "expected 0");
      if (input.minute !== 0) fail(`${path}.minute`, "expected 0");
      const rule: Extract<LimitRule, { type: "daily" }> = {
        ...common,
        type: "daily",
        timeZone: input.timeZone,
        hour: 0,
        minute: 0,
      };
      if (input.offerId !== undefined) {
        const offerId = text(input.offerId, `${path}.offerId`);
        if (!offerIds.has(offerId)) fail(`${path}.offerId`, `unknown offer ${offerId}`);
        rule.offerId = offerId;
      }
      return rule;
    }
    if (input.type === "account") {
      exactKeys(input, ["id", "type", "provider", "guidance", "officialUrl", "verifiedAt"], path);
      return { ...common, type: "account", guidance: localized(input.guidance, `${path}.guidance`) };
    }
    return fail(`${path}.type`, "expected daily or account");
  });
  if (items.length === 0) fail("limitRules.items", "must not be empty");
  uniqueIds(items, "limitRules.items");
  return items;
}

export function parseModels(value: unknown, buildDate = today()): ModelFact[] {
  calendarDate(buildDate, "buildDate");
  const items = envelope(value, "models").map((entry, index): ModelFact => {
    const path = `models.items[${index}]`;
    const input = object(entry, path);
    exactKeys(input, [
      "id", "provider", "name", "version", "officialUrl", "contextTokens",
      "priceVariants", "notes", "verifiedAt",
    ], path);
    if (!Array.isArray(input.priceVariants) || input.priceVariants.length === 0) {
      fail(`${path}.priceVariants`, "expected a non-empty array");
    }
    const priceVariants = input.priceVariants.map((entry, priceIndex): ModelFact["priceVariants"][number] => {
      const pricePath = `${path}.priceVariants[${priceIndex}]`;
      const price = object(entry, pricePath);
      exactKeys(price, [
        "id", "currency", "unit", "input", "output", "cacheHitInput", "conditions",
      ], pricePath);
      if (price.id !== "standard" && price.id !== "peak" && price.id !== "off-peak") {
        fail(`${pricePath}.id`, "unsupported price variant");
      }
      if (price.currency !== "USD") fail(`${pricePath}.currency`, "expected USD");
      if (price.unit !== "1M tokens") fail(`${pricePath}.unit`, "expected 1M tokens");
      const result: ModelFact["priceVariants"][number] = {
        id: price.id,
        currency: "USD",
        unit: "1M tokens",
        input: finitePrice(price.input, `${pricePath}.input`),
        output: finitePrice(price.output, `${pricePath}.output`),
        conditions: localized(price.conditions, `${pricePath}.conditions`),
      };
      if (price.cacheHitInput !== undefined) {
        result.cacheHitInput = finitePrice(price.cacheHitInput, `${pricePath}.cacheHitInput`);
      }
      return result;
    });
    uniqueIds(priceVariants, `${path}.priceVariants`);
    const model: ModelFact = {
      id: text(input.id, `${path}.id`),
      provider: text(input.provider, `${path}.provider`),
      name: text(input.name, `${path}.name`),
      version: text(input.version, `${path}.version`),
      officialUrl: httpsUrl(input.officialUrl, `${path}.officialUrl`),
      priceVariants,
      notes: localized(input.notes, `${path}.notes`),
      verifiedAt: verifiedDate(input.verifiedAt, `${path}.verifiedAt`, buildDate),
    };
    if (input.contextTokens !== undefined) {
      if (!Number.isSafeInteger(input.contextTokens) || (input.contextTokens as number) <= 0) {
        fail(`${path}.contextTokens`, "expected a positive integer");
      }
      model.contextTokens = input.contextTokens as number;
    }
    return model;
  });
  uniqueIds(items, "models.items");
  return items;
}

export function needsReview(verifiedAt: string, buildDate: string): boolean {
  calendarDate(verifiedAt, "verifiedAt");
  calendarDate(buildDate, "buildDate");
  return Math.floor(
    (Date.parse(`${buildDate}T00:00:00Z`) - Date.parse(`${verifiedAt}T00:00:00Z`)) / 86_400_000,
  ) > 30;
}
