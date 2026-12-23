import assert from "node:assert/strict";
import test from "node:test";

import {
  buildTravelGuideCatalog,
  getTravelGuideCatalog,
  getTravelGuides,
  travelGuides,
  type TravelGuide,
} from "../src/data/travel-guides";

const primarySlug = "ali-grand-loop-lhasa-return-2026";
const permitSlug = "ali-grand-loop-ali-permit-2026";
const originalSlug = "ali-grand-loop-2026";

function guide(slug: string): TravelGuide {
  const found = travelGuides.find((item) => item.slug === slug);
  assert.ok(found, `missing fixture ${slug}`);
  return { ...found };
}

test("catalog collapses only the Lhasa-return family and preserves all eight publications", () => {
  const items = getTravelGuideCatalog("zh");
  assert.equal(getTravelGuides("zh").length, 8);
  assert.equal(items.length, 6);

  const primary = items.find((item) => item.guide.slug === primarySlug);
  assert.ok(primary);
  assert.equal(primary.guide.catalogLabel, "当前执行");
  assert.deepEqual(primary.related.map((item) => item.slug), [permitSlug, originalSlug]);
  assert.deepEqual(primary.related.map((item) => item.relatedLabel), [
    "定日不放行时的绕证备用",
    "13 天原始版",
  ]);

  const independent = items.filter((item) => item.guide.slug !== primarySlug);
  assert.equal(independent.length, 5);
  assert.ok(independent.every((item) => item.related.length === 0));
});

test("catalog filters primary cards and carries their related links", () => {
  const all = getTravelGuideCatalog("zh");
  const lhasa = getTravelGuideCatalog("zh", { destination: "lhasa" });
  const lanzhou = getTravelGuideCatalog("zh", { destination: "lanzhou" });
  const chengdu = getTravelGuideCatalog("zh", { destination: "chengdu" });
  assert.deepEqual([all, lhasa, lanzhou, chengdu].map((items) => items.length), [6, 1, 2, 3]);
  assert.deepEqual(
    [all, lhasa, lanzhou, chengdu].map((items) => items.reduce((sum, item) => sum + item.related.length, 0)),
    [2, 2, 0, 0],
  );
});

test("catalog rejects a related guide without its primary", () => {
  assert.throws(
    () => buildTravelGuideCatalog([guide(permitSlug)]),
    /主路书/,
  );
});

test("catalog rejects self and multi-level relations", () => {
  const primary = guide(primarySlug);
  const permit = guide(permitSlug);
  const self = { ...primary, relatedTo: primary.slug, relatedLabel: "自关联" };
  assert.throws(() => buildTravelGuideCatalog([self]), /不能关联自身|多级关联/);

  const nested = {
    ...guide(originalSlug),
    slug: "nested-related",
    relatedTo: permit.slug,
    relatedLabel: "多级关联",
  };
  assert.throws(() => buildTravelGuideCatalog([primary, permit, nested]), /多级关联/);
});

test("catalog rejects incomplete or inconsistent relations", () => {
  const primary = guide(primarySlug);
  const permit = guide(permitSlug);
  assert.throws(
    () => buildTravelGuideCatalog([primary, { ...permit, relatedLabel: undefined }]),
    /relatedLabel/,
  );
  assert.throws(
    () => buildTravelGuideCatalog([primary, { ...permit, lang: "en" }]),
    /语言/,
  );
  assert.throws(
    () => buildTravelGuideCatalog([primary, { ...permit, destination: "chengdu", destinationLabel: "成都" }]),
    /终点/,
  );
  assert.throws(
    () => buildTravelGuideCatalog([primary, { ...permit, scope: "segment", scopeLabel: "返程接驳段" }]),
    /行程范围/,
  );
});
