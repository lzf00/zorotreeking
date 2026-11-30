/**
 * 路书地图「只画哪几天」（第 247 轮）。
 *
 * 事故：第 229 轮把路线几何从 props 换成静态 JSON、第 230 轮把地图从 React 岛换成原生模块。
 * 两步之后 `AliRouteOverview` 收到的 `mapDays` 没人读了 —— 调用方精心过滤的「驾驶日」
 * 被静默丢弃，地图改画 JSON 里的全部天数：
 *   · `/hike/travel/ali-grand-loop-lhasa-return-2026/` 多画 D12（拉萨→上海返沪航班）；
 *   · `/hike/travel/chuanxi-loop-chengdu-2026/` 多画 D1、D11（上海往返成都）。
 * 有拟合几何的日子会画出「像模像样的错内容」，公路牌还会让用户点开一条页面上明说不画的日子。
 */
import assert from "node:assert/strict";
import { stripComments } from "./lib/source-text";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { filterRoadLabels, filterRouteDays, parseMapDays } from "../src/lib/route-days";
import type { AliRouteDay } from "../src/data/ali-route";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const day = (n: number) => ({ day: n } as AliRouteDay);

test("filterRouteDays：按名单挑天数，null / 空名单 = 全画", () => {
  const days = [1, 2, 3, 12].map(day);
  assert.deepEqual(filterRouteDays(days, [1, 2, 3]).map((d) => d.day), [1, 2, 3]);
  assert.deepEqual(filterRouteDays(days, null).map((d) => d.day), [1, 2, 3, 12]);
  assert.deepEqual(filterRouteDays(days, []).map((d) => d.day), [1, 2, 3, 12]);
  // 顺序保持数据里的顺序，不按名单重排
  assert.deepEqual(filterRouteDays(days, [12, 3]).map((d) => d.day), [3, 12]);
});

test("parseMapDays：只认数字数组，坏值当没写（宁可不画也不画错）", () => {
  assert.deepEqual(parseMapDays("[1,2,3]"), [1, 2, 3]);
  assert.deepEqual(parseMapDays('[1,"2",3,null]'), [1, 3]);
  assert.equal(parseMapDays(null), null);
  assert.equal(parseMapDays(""), null);
  assert.equal(parseMapDays("oops"), null);
  assert.equal(parseMapDays('{"day":1}'), null);
  assert.equal(parseMapDays("[]"), null);
});

test("filterRoadLabels：牌子只保留落在要画日子里的", () => {
  const labels = [
    { ref: "G219", days: [1, 2] },
    { ref: "返沪航班", days: [12] },
    { ref: "G318", days: [11, 12] },
  ];
  assert.deepEqual(filterRoadLabels(labels, [1, 2, 11]).map((l) => l.ref), ["G219", "G318"]);
  assert.deepEqual(filterRoadLabels(labels, null).map((l) => l.ref), ["G219", "返沪航班", "G318"]);
});

test("天数名单从页面一路传到客户端并被执行", async () => {
  const overview = stripComments(await read("src/components/travel/AliRouteOverview.astro"));
  assert.match(overview, /mapDays=\{mapDays\.map\(\(day\) => day\.day\)\}/, "页面要把「画哪几天」传给地图外壳");

  const shell = stripComments(await read("src/components/travel/AliRouteMap.astro"));
  assert.match(shell, /data-map-days=\{mapDaysAttribute\}/, "外壳要把名单落到 data 属性（客户端才读得到）");

  const client = stripComments(await read("src/entrypoints/route-map.ts"));
  assert.match(client, /parseMapDays\(shell\.dataset\.mapDays\)/, "客户端要读天数名单");
  assert.match(client, /filterRouteDays\(route\.days, allowedDays\)/, "天数要真的被过滤");
  assert.match(client, /filterRoadLabels\(route\.roadLabels, allowedDays\)/, "公路牌也要跟着过滤");
});

test("死 prop 已清：没人再往地图外壳递 `routedDayGeometry`（第 250 轮）", async () => {
  // 这个 prop 从第 229/230 轮起就没有消费者：地图改从 `/data/ali-route/<key>.json` 读几何。
  // 但 6 个路书页还在传、`AliRouteOverview` 还在 Props 里声明 —— 传了不生效、又让人以为它是活的。
  const overview = stripComments(await read("src/components/travel/AliRouteOverview.astro"));
  assert.doesNotMatch(overview, /routedDayGeometry/, "AliRouteOverview 的 Props 里不该再有这个死 prop");

  const { readdir } = await import("node:fs/promises");
  const dir = new URL("../src/components/travel/", import.meta.url);
  const offenders = [];
  for (const name of await readdir(dir)) {
    if (!name.endsWith(".astro")) continue;
    const text = stripComments(await read(`src/components/travel/${name}`));
    if (/routedDayGeometry=\{/.test(text)) offenders.push(name);
  }
  assert.deepEqual(offenders, [], `这些页面还在传死 prop：${offenders.join(", ")}`);
});
