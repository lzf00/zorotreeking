import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const readJson = async (path: string) => JSON.parse(await read(path));

test("三份官方 Offer 有双语条件、真实核验日且无禁用来源", async () => {
  const offers = await readJson("src/data/ai-offers.json");
  assert.equal(offers.version, 1);
  assert.equal(offers.items.length, 3);
  assert.deepEqual(
    offers.items.map((offer: { id: string }) => offer.id),
    ["cloudflare-workers-ai", "openrouter-free-models", "gemini-free-tier"],
  );
  for (const offer of offers.items) {
    assert.match(offer.officialUrl, /^https:\/\//);
    assert.equal(offer.verifiedAt, "2026-12-28");
    assert.ok(offer.conditions.zh.length > 0 && offer.conditions.en.length > 0);
    assert.equal("expiresAt" in offer, false);
    assert.ok(!/github\.com\/features\/models|aihot/i.test(JSON.stringify(offer)));
    assert.ok(!/永久免费|permanently free/i.test(JSON.stringify(offer)));
  }
  assert.match(offers.items[0].summary.zh, /10,000 Neurons/);
  assert.match(offers.items[0].conditions.zh.join(" "), /Workers Paid.*AI Gateway credits/);
  assert.match(offers.items[1].summary.zh, /20 RPM/);
  assert.match(offers.items[1].conditions.zh.join(" "), /少于 10 credits.*50 次.*至少 10 credits.*1000 次/);
  assert.match(offers.items[2].conditions.zh.join(" "), /内容可能用于改进产品/);
});

test("公开规则包含三条 daily 与一条 account，不伪造账号重置", async () => {
  const [offers, rules] = await Promise.all([
    readJson("src/data/ai-offers.json"),
    readJson("src/data/ai-limit-rules.json"),
  ]);
  const offerIds = new Set(offers.items.map((offer: { id: string }) => offer.id));
  assert.equal(rules.version, 1);
  assert.equal(rules.items.length, 4);
  assert.equal(rules.items.filter((rule: { type: string }) => rule.type === "daily").length, 3);
  assert.equal(rules.items.filter((rule: { type: string }) => rule.type === "account").length, 1);
  for (const rule of rules.items) {
    assert.match(rule.officialUrl, /^https:\/\//);
    assert.equal(rule.verifiedAt, "2026-12-28");
    if (rule.type === "daily") {
      assert.ok(offerIds.has(rule.offerId));
      assert.equal(rule.hour, 0);
      assert.equal(rule.minute, 0);
      assert.ok(["UTC", "America/Los_Angeles"].includes(rule.timeZone));
      assert.equal("guidance" in rule, false);
    } else {
      assert.equal(rule.id, "openai-codex-account");
      assert.match(rule.guidance.zh, /设置 → 用量/);
      assert.match(rule.guidance.en, /Settings → Usage/);
      assert.equal("offerId" in rule, false);
      assert.equal("timeZone" in rule, false);
    }
  }
});

test("六个模型保留官方价格变体、1M 上下文和标准文本计费边界", async () => {
  const models = await readJson("src/data/ai-models.json");
  assert.equal(models.version, 1);
  assert.equal(models.items.length, 6);
  assert.deepEqual(
    models.items.map((model: { id: string }) => model.id),
    [
      "anthropic:claude-opus-5-6",
      "anthropic:claude-sonnet-5-6",
      "google:gemini-4-neon",
      "google:gemini-helium",
      "deepseek:v4-1-flash-1214",
      "deepseek:v4-pro-0813",
    ],
  );
  const expectedPrices = new Map([
    ["anthropic:claude-opus-5-6", [["standard", 4, 20, undefined]]],
    ["anthropic:claude-sonnet-5-6", [["standard", 2, 10, undefined]]],
    ["google:gemini-4-neon", [["standard", 3, 15, undefined]]],
    ["google:gemini-helium", [["standard", 1.5, 7.5, undefined]]],
    ["deepseek:v4-1-flash-1214", [["peak", 0.3, 1.2, 0.006], ["off-peak", 0.15, 0.6, 0.003]]],
    ["deepseek:v4-pro-0813", [["peak", 1.32, 3.96, 0.044], ["off-peak", 0.66, 1.98, 0.022]]],
  ]);
  for (const model of models.items) {
    assert.equal(model.contextTokens, 1_000_000);
    assert.match(model.officialUrl, /^https:\/\//);
    assert.equal(model.verifiedAt, "2026-12-28");
    assert.ok(model.notes.zh && model.notes.en);
    assert.ok(!/github\.com\/features\/models|aihot/i.test(JSON.stringify(model)));
    assert.deepEqual(
      model.priceVariants.map((price: { id: string; input: number; output: number; cacheHitInput?: number }) => [
        price.id, price.input, price.output, price.cacheHitInput,
      ]),
      expectedPrices.get(model.id),
    );
    for (const price of model.priceVariants) {
      assert.equal(price.currency, "USD");
      assert.equal(price.unit, "1M tokens");
      assert.ok(price.input >= 0 && price.output >= 0);
      assert.match(price.conditions.zh, /标准文本 API/);
      assert.match(price.conditions.en, /standard text API/i);
      assert.match(price.conditions.zh, /音频.*搜索工具/);
      assert.match(price.conditions.en, /audio.*search tools/);
    }
  }
  assert.match(models.items[2].notes.zh, /无免费层/);
  assert.match(models.items[3].notes.zh, /免费层.*内容可能用于改进产品/);
  for (const model of models.items.slice(4)) {
    for (const price of model.priceVariants) {
      assert.match(price.conditions.zh, /01:00–04:00.*06:00–10:00.*中国法定节假日/);
      assert.match(price.conditions.en, /01:00–04:00.*06:00–10:00.*Chinese public holidays/);
      assert.ok(
        price.conditions.zh.includes("其余时间为空闲，周末及中国法定节假日全天空闲"),
        `${model.id}/${price.id} 中文条件不能只写高峰`,
      );
      assert.ok(
        price.conditions.en.includes("All other hours are off-peak, including weekends and Chinese public holidays."),
        `${model.id}/${price.id} English conditions must include the off-peak rule`,
      );
    }
  }
});

test("schema 接受空目录供 availability 隐藏，但拒绝非法与未来数据", async () => {
  const [offers, rules, models, schema] = await Promise.all([
    readJson("src/data/ai-offers.json"),
    readJson("src/data/ai-limit-rules.json"),
    readJson("src/data/ai-models.json"),
    import("../src/lib/ai-resource-schema"),
  ]);
  assert.deepEqual(schema.parseOffers({ version: 1, items: [] }, "2026-12-28"), []);
  assert.deepEqual(schema.parseModels({ version: 1, items: [] }, "2026-12-28"), []);
  assert.equal(schema.parseOffers(offers, "2026-12-28").length, 3);
  assert.equal(schema.parseLimitRules(rules, schema.parseOffers(offers, "2026-12-28"), "2026-12-28").length, 4);
  assert.equal(schema.parseModels(models, "2026-12-28").length, 6);
  assert.throws(
    () => schema.parseLimitRules({ version: 1, items: [] }, [], "2026-12-28"),
    /must not be empty/,
  );

  const offer = offers.items[0];
  assert.throws(
    () => schema.parseOffers({ version: 1, items: [{ ...offer, verifiedAt: "2026-02-30" }] }, "2026-12-28"),
    /verifiedAt/,
  );
  assert.throws(
    () => schema.parseOffers({ version: 1, items: [{ ...offer, verifiedAt: "2026-12-29" }] }, "2026-12-28"),
    /verifiedAt/,
  );
  assert.throws(
    () => schema.parseOffers({ version: 1, items: [{ ...offer, officialUrl: "http://example.com" }] }, "2026-12-28"),
    /officialUrl/,
  );
  assert.throws(
    () => schema.parseModels({ version: 1, items: [{ ...models.items[0], priceVariants: [{ ...models.items[0].priceVariants[0], input: -1 }] }] }, "2026-12-28"),
    /input/,
  );
  assert.throws(
    () => schema.parseLimitRules({ version: 1, items: [{ ...rules.items[0], offerId: "missing" }] }, schema.parseOffers(offers, "2026-12-28"), "2026-12-28"),
    /offerId/,
  );
});

test("过期 Offer 不进入当前目录，核验状态严格按 30 天边界", async () => {
  const [offers, schema] = await Promise.all([
    readJson("src/data/ai-offers.json"),
    import("../src/lib/ai-resource-schema"),
  ]);
  const current = schema.parseOffers(offers, "2026-12-28");
  const expired = { ...current[0], id: "expired-offer", expiresAt: "2026-12-27" };
  const inclusive = { ...current[0], id: "last-day-offer", expiresAt: "2026-12-28" };
  assert.deepEqual(
    schema.currentOffers([...current, expired, inclusive], "2026-12-28").map((offer: { id: string }) => offer.id),
    [...current.map((offer: { id: string }) => offer.id), "last-day-offer"],
  );
  assert.equal(schema.needsReview("2026-11-28", "2026-12-28"), false);
  assert.equal(schema.needsReview("2026-11-27", "2026-12-28"), true);
});
