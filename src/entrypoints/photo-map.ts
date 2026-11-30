/**
 * 相册 GPS 地图的原生实现（第 239 轮）。
 *
 * 外壳（`PhotoMap.astro`）构建时就把标题和容器画好了，这里只做一件事：
 * 等地图容器**进入视口**后，动态 import Leaflet、加载它的 CSS、把带 GPS 的照片标出来。
 *
 * 为什么不直接在模块顶层 import Leaflet：照片页的首屏是 cover 大图，
 * 地图在页面底部；把 12 块瓦片和 140 KB 地图库挪到首屏外，和原来 `client:visible`
 * 的语义一致（第 126 轮 GPX 地图踩过同一个坑：LCP 元素变成第三方瓦片）。
 */
import { loadStylesheet } from "@/lib/lazy-css";
import { normalizeSameOriginUrl } from "@/lib/safe-url";
import leafletCssUrl from "leaflet/dist/leaflet.css?url";

type PhotoPoint = { lat: number; lng: number; thumb: string; alt: string; src: string };

function readPoints(root: HTMLElement): PhotoPoint[] {
  const script = root.querySelector<HTMLScriptElement>("[data-photo-points]");
  if (!script?.textContent) return [];
  try {
    const parsed = JSON.parse(script.textContent) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((point): point is PhotoPoint => {
      if (!point || typeof point !== "object") return false;
      const value = point as Record<string, unknown>;
      return Number.isFinite(value.lat) && Number.isFinite(value.lng);
    });
  } catch {
    return [];
  }
}

export function mountPhotoMap(root: HTMLElement): () => void {
  const container = root.querySelector<HTMLElement>("[data-photo-map]");
  const points = readPoints(root);
  if (!container || points.length === 0) return () => {};

  let disposed = false;
  let mapInstance: { remove: () => void } | null = null;
  let loading = false;

  const load = async (): Promise<void> => {
    if (loading || mapInstance || disposed) return;
    loading = true;
    try {
      const L = (await import("leaflet")).default;
      await loadStylesheet(leafletCssUrl);
      if (disposed) return;

      const map = L.map(container, { scrollWheelZoom: false, attributionControl: true });
      mapInstance = map;
      L.tileLayer("https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png", {
        attribution: "&copy; OSM &copy; CARTO",
        subdomains: "abcd",
        maxZoom: 20,
      }).addTo(map);

      const dotIcon = L.divIcon({
        className: "",
        html: `<div style="width:14px;height:14px;border-radius:50%;background:#6b21a8;border:2px solid white;box-shadow:0 1px 4px rgba(0,0,0,0.3)"></div>`,
        iconSize: [14, 14],
        iconAnchor: [7, 7],
      });

      const latlngs: Array<[number, number]> = [];
      for (const point of points) {
        const latlng: [number, number] = [point.lat, point.lng];
        latlngs.push(latlng);
        const marker = L.marker(latlng, { icon: dotIcon }).addTo(map);

        const popup = document.createElement("div");
        popup.style.cssText = "font-family:Inter,system-ui;font-size:12px";

        const link = document.createElement("a");
        link.href = normalizeSameOriginUrl(point.src, window.location.origin);
        link.target = "_blank";
        link.rel = "noopener";

        const image = document.createElement("img");
        image.src = normalizeSameOriginUrl(point.thumb, window.location.origin);
        image.alt = String(point.alt ?? "");
        image.style.cssText = "width:120px;height:auto;display:block;border-radius:6px";
        link.append(image);

        const caption = document.createElement("div");
        caption.style.cssText = "margin-top:4px;color:#6b7280";
        caption.textContent = String(point.alt ?? "");
        popup.append(link, caption);
        marker.bindPopup(popup, { maxWidth: 160 });
      }

      if (latlngs.length > 0) {
        map.fitBounds(latlngs as unknown as Parameters<typeof map.fitBounds>[0], { padding: [30, 30], maxZoom: 14 });
      }
    } catch (error) {
      console.warn("[photo-map] 地图加载失败", error);
    } finally {
      loading = false;
    }
  };

  // 等价于 `client:visible`：进视口才加载（留 200px 提前量，滚动时不至于看到空白）
  if (typeof IntersectionObserver === "function") {
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          void load();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(container);
    return () => {
      disposed = true;
      observer.disconnect();
      mapInstance?.remove();
    };
  }

  void load();
  return () => {
    disposed = true;
    mapInstance?.remove();
  };
}
