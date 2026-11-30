/**
 * GPX 轨迹地图的原生实现（第 234 轮）。
 *
 * 外壳（`GpxMap.astro`）在构建时就把轨迹预览画好了，这里只负责一件事：
 * **用户点「加载交互地图」之后**，才动态 import Leaflet、加载它的 CSS、把轨迹画上去。
 *
 * 这条顺序是 LCP 的命根子（第 126 轮）：地图一进视口就水合 Leaflet，LCP 元素会变成
 * 第三方瓦片图（实测 3.82 s，预算 3.5 s）。所以：
 *   · `import("leaflet")` 必须写在点击回调里，不许出现在模块顶层
 *   · `loadStylesheet(leafletCssUrl)` 必须在 `L.map()` 之前完成，否则地图未定位会错位
 *   · 没点按钮之前，一个瓦片请求都不该发出去
 */
import { loadStylesheet } from "@/lib/lazy-css";
import leafletCssUrl from "leaflet/dist/leaflet.css?url";

type LatLng = [number, number];

function readPoints(root: HTMLElement): LatLng[] {
  const data = root.querySelector<HTMLScriptElement>("[data-gpx-points]");
  if (!data?.textContent) return [];
  try {
    const parsed = JSON.parse(data.textContent) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (pair): pair is LatLng =>
        Array.isArray(pair) && pair.length === 2 && Number.isFinite(pair[0]) && Number.isFinite(pair[1]),
    );
  } catch {
    return [];
  }
}

export function mountGpxMap(root: HTMLElement): () => void {
  const button = root.querySelector<HTMLButtonElement>("[data-gpx-load]");
  const preview = root.querySelector<HTMLElement>('[data-gpx-map="preview"]');
  const mount = root.querySelector<HTMLElement>('[data-gpx-map="leaflet"]');
  const points = readPoints(root);
  const lang = root.dataset.lang === "en" ? "en" : "zh";
  if (!button || !preview || !mount || points.length < 2) return () => {};

  let disposed = false;
  let map: { remove: () => void } | null = null;

  const load = async (): Promise<void> => {
    button.disabled = true;
    try {
      const L = await import("leaflet");
      await loadStylesheet(leafletCssUrl);
      if (disposed) return;

      preview.hidden = true;
      mount.hidden = false;

      const instance = L.map(mount, { scrollWheelZoom: false, attributionControl: true });
      map = instance;
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "&copy; OpenStreetMap contributors",
        maxZoom: 19,
      }).addTo(instance);

      const line = L.polyline(points, { color: "#16a34a", weight: 4, opacity: 0.85 }).addTo(instance);
      instance.fitBounds(line.getBounds(), { padding: [20, 20] });

      const start = points[0];
      const end = points[points.length - 1];
      const startLabel = lang === "en" ? "Start" : "起点";
      const endLabel = lang === "en" ? "Finish" : "终点";
      L.circleMarker(start, { radius: 6, color: "#16a34a", fillColor: "#fff", fillOpacity: 1, weight: 2 })
        .addTo(instance)
        .bindTooltip(startLabel);
      L.circleMarker(end, { radius: 6, color: "#dc2626", fillColor: "#fff", fillOpacity: 1, weight: 2 })
        .addTo(instance)
        .bindTooltip(endLabel);
    } catch (error) {
      // 地图加载失败不能把用户卡在空白框上：恢复预览和按钮，让人能重试
      console.warn("[gpx-map] 交互地图加载失败：", error);
      preview.hidden = false;
      mount.hidden = true;
      map?.remove();
      map = null;
      button.disabled = false;
    }
  };

  const onClick = (): void => {
    void load();
  };
  button.addEventListener("click", onClick);

  return () => {
    disposed = true;
    button.removeEventListener("click", onClick);
    map?.remove();
    map = null;
  };
}
