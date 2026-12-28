import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { sameMacro, withMacroVerification } from "../scripts/lib/us-macro-refresh.mjs";

const macro = {
  fetched_at: 100,
  verified_at: 100,
  stale: false,
  cpi: { reference: "2026-11", actual: 3.1, expected: 3.2, previous: 3.3, preliminary: false },
  trends: { cpi: [{ date: "2026-11", value: 3.1, preliminary: false }] },
  consensus: { updated_at: "2026-12-01T00:00:00Z" },
};

test("完整内容不变时只按 72 小时推进 verified_at", () => {
  const incoming = { ...structuredClone(macro), fetched_at: 200, verified_at: 900, stale: true };
  assert.equal(sameMacro(macro, incoming), true, "运行字段和对象键顺序不应制造内容版本");
  assert.equal(withMacroVerification(macro, incoming, 200), null);
  assert.equal(withMacroVerification(macro, incoming, 100 + 72 * 3600 - 1), null);
  const next = withMacroVerification(macro, incoming, 100 + 72 * 3600);
  assert.equal(next.fetched_at, 100);
  assert.equal(next.verified_at, 100 + 72 * 3600);
});

test("旧快照缺少 verified_at 时从 fetched_at 计算核验节流", () => {
  const current = structuredClone(macro) as Partial<typeof macro>;
  delete current.verified_at;
  const incoming = { ...structuredClone(current), fetched_at: 200 };
  assert.equal(withMacroVerification(current, incoming, 100 + 72 * 3600 - 1), null);
  const next = withMacroVerification(current, incoming, 100 + 72 * 3600);
  assert.equal(next.fetched_at, 100);
  assert.equal(next.verified_at, 100 + 72 * 3600);
});

test("完整宏观 payload 的修订会同时更新内容版本与成功核验时间", () => {
  for (const mutate of [
    (value: any) => { value.cpi.reference = "2026-10"; },
    (value: any) => { value.cpi.actual = 3.0; },
    (value: any) => { value.cpi.previous = 3.4; },
    (value: any) => { value.cpi.expected = 3.0; },
    (value: any) => { value.cpi.preliminary = true; },
    (value: any) => { value.trends.cpi[0].value = 3.2; },
    (value: any) => { value.trends.cpi[0].preliminary = true; },
    (value: any) => { value.consensus.updated_at = "2026-12-02T00:00:00Z"; },
  ]) {
    const incoming = structuredClone(macro);
    mutate(incoming);
    const next = withMacroVerification(macro, incoming, 200);
    assert.equal(next.fetched_at, 200);
    assert.equal(next.verified_at, 200);
    assert.equal(sameMacro(macro, incoming), false);
  }
});

test("整份快照 ts 不随宏观心跳倒退，仅随较新的内容版本推进", async () => {
  const { nextSnapshotTs } = await import("../scripts/lib/us-macro-refresh.mjs");
  assert.equal(typeof nextSnapshotTs, "function");

  const heartbeat = withMacroVerification(macro, { ...macro, fetched_at: 200 }, 100 + 72 * 3600);
  assert.equal(heartbeat.fetched_at, 100, "心跳不能改变宏观内容版本");
  assert.equal(nextSnapshotTs(500, heartbeat.fetched_at), 500, "心跳必须保留 current.ts");

  const revised = structuredClone(macro);
  revised.cpi.previous = 3.4;
  const changed = withMacroVerification(macro, revised, 600);
  assert.equal(nextSnapshotTs(500, changed.fetched_at), 600, "较新内容版本可以推进 current.ts");
  assert.equal(nextSnapshotTs(700, changed.fetched_at), 700, "内容刷新也不能让整份快照时间倒退");
});

test("稳定比较忽略对象键顺序，但不忽略未列名的内容字段", () => {
  const reordered = {
    consensus: macro.consensus,
    trends: macro.trends,
    cpi: {
      preliminary: false,
      previous: 3.3,
      expected: 3.2,
      actual: 3.1,
      reference: "2026-11",
    },
    stale: true,
    verified_at: 999,
    fetched_at: 999,
  };
  assert.equal(sameMacro(macro, reordered), true);
  assert.equal(sameMacro(macro, { ...reordered, additional_payload_field: { revision: 2 } }), false);
});

test("官方抓取失败时不推进时间或改写快照", async () => {
  const dataUrl = new URL("../src/data/us-market-latest.json", import.meta.url);
  const script = fileURLToPath(new URL("../scripts/fetch-us-macro.mjs", import.meta.url));
  const before = await readFile(dataUrl, "utf8");
  const mock = 'globalThis.fetch = async () => { throw new Error("offline test"); };';
  const result = spawnSync(
    process.execPath,
    ["--import", `data:text/javascript,${encodeURIComponent(mock)}`, script],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /宏观抓取失败/);
  assert.equal(await readFile(dataUrl, "utf8"), before);
});
