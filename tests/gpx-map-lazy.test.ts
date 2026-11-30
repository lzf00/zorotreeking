/**
 * 地图默认不加载 Leaflet（第 126 轮）。
 *
 * 起因：Lighthouse CI 里 `/hike/sample-route/` 连续失败，逐 URL 分数显示
 * perf 68 / **LCP 3.82 s**（预算 3.5 s），而 LCP 元素就是 Leaflet 的瓦片图。
 * 一张"可以点开"的地图不该让首屏等第三方瓦片，也不该每开一次页面就给
 * openstreetmap.org 发一串请求。
 *
 * 现在：先画内联 SVG 轨迹预览，点「加载交互地图」才水合 Leaflet。
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { trackPreview } from "../src/lib/gpx-preview";
import { stripComments } from "./lib/source-text";

const POINTS = [
  { lat: 40.5, lng: 115.8 },
  { lat: 40.55, lng: 115.86 },
  { lat: 40.6, lng: 115.9 },
];

test("轨迹投影成 SVG 路径：起终点在画布内、路径以 M 开头", () => {
  const preview = trackPreview(POINTS, { width: 640, height: 360, padding: 24 });
  assert.ok(preview, "三个点应当能画出轨迹");
  assert.match(preview!.path, /^M[\d.]+ [\d.]+ L/);
  for (const point of [preview!.start, preview!.end]) {
    assert.ok(point.x >= 24 && point.x <= 616, `x 越界：${point.x}`);
    assert.ok(point.y >= 24 && point.y <= 336, `y 越界：${point.y}`);
  }
});

test("等比缩放：短边居中，不把轨迹拉扁", () => {
  // 南北向 0.1°、东西向 0.001°（很扁的轨迹）——等比缩放后 y 跨度应明显大于 x 跨度
  const tall = trackPreview([{ lat: 40.0, lng: 115.8 }, { lat: 40.1, lng: 115.801 }])!;
  const dy = Math.abs(tall.end.y - tall.start.y);
  const dx = Math.abs(tall.end.x - tall.start.x);
  const ratio = dy / dx;
  const rawRatio = 0.1 / (0.001 * Math.cos((40.05 * Math.PI) / 180));
  assert.ok(Math.abs(ratio - rawRatio) / rawRatio < 0.05, `纵横比失真：${ratio.toFixed(1)} vs ${rawRatio.toFixed(1)}`);
});

test("点不够或非法坐标返回 null（没轨迹就不画）", () => {
  assert.equal(trackPreview([]), null);
  assert.equal(trackPreview([{ lat: 40, lng: 115 }]), null);
  assert.equal(trackPreview([{ lat: Number.NaN, lng: 1 }, { lat: 1, lng: 2 }]), null);
});

test("组件默认走静态预览，Leaflet 只在点击后加载（第 234 轮改成 .astro + 原生模块）", async () => {
  const shell = await readFile(new URL("../src/components/GpxMap.astro", import.meta.url), "utf8");
  const client = stripComments(await readFile(new URL("../src/entrypoints/gpx-map.ts", import.meta.url), "utf8"));

  // 预览由构建时算好的 SVG 承担，按钮是唯一入口
  assert.match(shell, /trackPreview\(points/, "预览应当在构建时算好");
  assert.match(shell, /data-gpx-map="preview"/);
  assert.match(shell, /data-gpx-map="leaflet"/);
  assert.match(shell, /data-gpx-load/, "缺少加载按钮的钩子");
  assert.match(shell, /加载交互地图/, "缺少切换按钮文案");

  // 动态 import 必须发生在点击回调里：模块顶层出现 import("leaflet") 就等于一进页面就下载
  const topLevel = client.split("export function mountGpxMap")[0];
  assert.doesNotMatch(topLevel, /import\("leaflet"\)/, "Leaflet 不许在模块顶层 import");
  // 不按行号排（load() 定义在监听器之前，行号顺序说明不了任何事）：
  // 只认「Leaflet 全文件只 import 一次，且那一次在 load() 里，load() 只被点击回调调用」
  assert.equal(client.split('import("leaflet")').length - 1, 1, "Leaflet 应当只动态 import 一次");
  assert.match(client, /const load = async \(\): Promise<void> => \{[\s\S]*?await import\("leaflet"\)/, "Leaflet 的 import 要在 load() 里");
  assert.match(client, /const onClick = \(\): void => \{\s*void load\(\);/, "点击回调应当调用 load()");
  assert.match(client, /button\.addEventListener\("click", onClick\)/, "按钮没有绑到 onClick");

  // 样式必须先于 L.map() 完成，否则地图容器未定位会错位
  const cssIdx = client.indexOf("loadStylesheet(leafletCssUrl)");
  const mapIdx = client.indexOf("L.map(");
  assert.ok(cssIdx !== -1 && mapIdx !== -1 && cssIdx < mapIdx, "Leaflet CSS 要在建图之前加载完");
});

test("探针要先点按钮再看地图（否则永远找不到 .leaflet-container）", async () => {
  const probe = await readFile(new URL("../scripts/inp-probe.mjs", import.meta.url), "utf8");
  const clickIdx = probe.indexOf("加载交互地图");
  const mapIdx = probe.indexOf('.leaflet-container');
  assert.ok(clickIdx !== -1 && mapIdx !== -1, "探针缺少点击或地图定位");
  assert.ok(clickIdx < mapIdx, "要点按钮在前，找地图在后");
});

test("海拔曲线改成纯 SSR：组件里不许有 <script>，页面里不许有 client:*（第 234 轮）", async () => {
  const chart = await readFile(new URL("../src/components/ElevationChart.astro", import.meta.url), "utf8");
  assert.doesNotMatch(stripComments(chart), /<script/, "海拔曲线是纯函数渲染，不该带客户端脚本");
  assert.match(chart, /Math\.min\(\.\.\.samples\)/, "低/高点标签要在构建时算出来");
  for (const page of ["../src/pages/hike/[slug].astro", "../src/pages/en/hike/[slug].astro"]) {
    const src = stripComments(await readFile(new URL(page, import.meta.url), "utf8"));
    assert.doesNotMatch(src, /client:(load|idle|visible|only)/, `${page} 还有 hydration 指令`);
    assert.match(src, /<GpxMap[^>]*points=\{stats\.points\}/, `${page} 的 GpxMap 调用变了`);
  }
  // 地图页是 LCP 预算页：默认（未点按钮）一个瓦片请求都不该发出去 —— 这条靠原生模块的懒加载保证
  const client = stripComments(await readFile(new URL("../src/entrypoints/gpx-map.ts", import.meta.url), "utf8"));
  assert.match(client, /loadStylesheet\(leafletCssUrl\)/, "Leaflet CSS 仍要走懒加载");
});
