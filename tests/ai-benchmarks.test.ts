import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { stripComments } from "./lib/source-text";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const readJson = async (path: string) => JSON.parse(await read(path));

const modelIds = [
  "anthropic:claude-opus-5-6",
  "anthropic:claude-sonnet-5-6",
  "openai:gpt-6-3-astra",
  "google:gemini-4-neon",
  "google:gemini-helium",
];

test("同组评测只在组级保存口径，modelId 与 factId 必须有效一致", async () => {
  const [data, models] = await Promise.all([
    readJson("src/data/ai-benchmarks.json"),
    readJson("src/data/ai-models.json"),
  ]);
  assert.equal(data.version, 1);
  assert.equal(data.items.length, 3);
  const factIds = new Set(models.items.map((model: { id: string }) => model.id));

  for (const set of data.items) {
    assert.equal(set.sourceType, "vendor-self-reported");
    assert.ok(set.dataset && set.benchmarkVersion && set.metric && set.unit && set.setting);
    assert.ok(Array.isArray(set.entries) && set.entries.length > 0);
    const seen = new Set<string>();

    for (const entry of set.entries) {
      assert.match(entry.modelId, /^[a-z0-9-]+:[a-z0-9-]+$/);
      assert.ok(!seen.has(entry.modelId), `同组 modelId 重复：${entry.modelId}`);
      seen.add(entry.modelId);
      assert.equal(typeof entry.score, "number");
      assert.ok(Number.isFinite(entry.score));
      for (const key of ["dataset", "benchmarkVersion", "metric", "unit", "setting", "sourceType"]) {
        assert.equal(entry[key], undefined, `${entry.modelId} 不应在 entry 重复保存 ${key}`);
      }
      if (entry.factId !== undefined) {
        assert.equal(entry.factId, entry.modelId);
        assert.ok(factIds.has(entry.factId), `factId 必须关联既有价格记录：${entry.factId}`);
      }
      if (entry.modelId.startsWith("openai:")) {
        assert.equal(entry.factId, undefined, "OpenAI 没有价格记录，不得虚构 factId");
      }
    }
  }
});

test("Anthropic 同表三组数据严格保存计划数值、版本和来源", async () => {
  const data = await readJson("src/data/ai-benchmarks.json");
  const expected = [
    {
      id: "frontiercode-2-0-main",
      dataset: "FrontierCode 2.0 Main",
      benchmarkVersion: "2.0 Main",
      unit: "percent",
      scores: [57.6, 52.1, 44.1, 46.2, 37],
    },
    {
      id: "terminal-bench-4-1",
      dataset: "Terminal-Bench",
      benchmarkVersion: "4.1",
      unit: "percent",
      scores: [73, 67.9, 67.3, 65.2, 60],
    },
    {
      id: "aa-intelligence-index-v5-1",
      dataset: "AA Intelligence Index",
      benchmarkVersion: "v5.1",
      unit: "score",
      scores: [65, 59, 61, 59, 55],
    },
  ];

  assert.deepEqual(data.items.map((set: { id: string }) => set.id), expected.map((set) => set.id));
  data.items.forEach((set: any, index: number) => {
    const wanted = expected[index];
    assert.equal(set.dataset, wanted.dataset);
    assert.equal(set.benchmarkVersion, wanted.benchmarkVersion);
    assert.equal(set.unit, wanted.unit);
    assert.equal(settingFor(set), "Highest effort where reported");
    assert.equal(set.publisher, "Anthropic");
    assert.equal(set.sourceUrl, "https://www.anthropic.com/claude-opus-5-6-and-sonnet-5-6");
    assert.equal(set.publishedAt, "2026-12-21");
    assert.equal(set.verifiedAt, "2026-12-28");
    assert.match(set.methodologyNote.zh, /厂商公开评测，非独立榜单/);
    assert.match(set.methodologyNote.en, /Vendor-published benchmark results; not an independent leaderboard\./);
    assert.deepEqual(
      set.entries.map((entry: any) => [entry.modelId, entry.score, entry.factId]),
      modelIds.map((modelId, entryIndex) => [
        modelId,
        wanted.scores[entryIndex],
        modelId.startsWith("openai:") ? undefined : modelId,
      ]),
    );
  });
  assert.equal(data.items[0].entries[3].effort, "High");
});

function settingFor(set: { setting: string }): string {
  return set.setting;
}

test("模型页在价格区之后渲染独立评测区，不计算综合分或跨组排名", async () => {
  const [catalog, benchmarks] = await Promise.all([
    read("src/components/AiModelCatalog.astro"),
    read("src/components/AiModelBenchmarks.astro"),
  ]);
  const pricingSection = catalog.indexOf('aria-labelledby="ai-model-pricing-heading"');
  const benchmarkComponent = catalog.indexOf("<AiModelBenchmarks");
  assert.ok(pricingSection >= 0, "必须保留既有价格 section");
  assert.ok(benchmarkComponent > pricingSection, "评测组件必须位于价格区之后");
  assert.match(catalog, /import AiModelBenchmarks from "@\/components\/AiModelBenchmarks\.astro"/);
  assert.match(benchmarks, /<section[^>]*aria-labelledby="ai-model-benchmarks-heading"/);

  for (const token of [
    "dataset", "benchmarkVersion", "metric", "setting", "sourceType", "publisher",
    "sourceUrl", "publishedAt", "verifiedAt", "methodologyNote", "entry.modelId", "entry.score", "set.unit",
  ]) {
    assert.ok(benchmarks.includes(token), `评测区缺少 ${token}`);
  }
  assert.doesNotMatch(benchmarks, /entry\.unit/);
  assert.doesNotMatch(stripComments(`${catalog}\n${benchmarks}`), /综合分|overall score|cross-(?:group|benchmark) rank/i);
});
