import assert from "node:assert/strict";
import { stripComments } from "./lib/source-text";
import { access, readFile } from "node:fs/promises";
import test from "node:test";

import { aliRoadLabels, aliRoutedDayGeometry } from "../src/data/ali-road-geometry";
import { aliRouteDays, aliRoutePoints } from "../src/data/ali-route";
import {
  aliCentralChengduRoadLabels,
  aliCentralChengduRoutedDayGeometry,
  aliCentralLanzhouRoadLabels,
  aliCentralLanzhouRoutedDayGeometry,
} from "../src/data/ali-central-road-geometry";
import {
  aliCentralChengduRouteDays,
  aliCentralChengduRoutePoints,
  aliCentralLanzhouRouteDays,
  aliCentralLanzhouRoutePoints,
} from "../src/data/ali-central-route";
import {
  aliLhasaReturnRoadLabels,
  aliLhasaReturnRoutedDayGeometry,
} from "../src/data/ali-lhasa-return-road-geometry";
import * as aliLhasaReturnData from "../src/data/ali-lhasa-return-route";
import { aliLhasaReturnWeatherByDate, aliLhasaReturnWeatherReviewedAt } from "../src/data/ali-lhasa-return-weather";
import {
  aliLhasaReturnExecAltitudeByDate,
  aliLhasaReturnExecNoteByDate,
} from "../src/data/ali-lhasa-return-exec-sheet";
import {
  aliPermitBypassRoadLabels,
  aliPermitBypassRoutedDayGeometry,
} from "../src/data/ali-permit-bypass-road-geometry";
import {
  aliPermitBypassDailyPlanning,
  aliPermitBypassRouteDays,
  aliPermitBypassRoutePoints,
} from "../src/data/ali-permit-bypass-route";
import {
  lhasaLanzhouRoadLabels,
  lhasaLanzhouRoutedDayGeometry,
} from "../src/data/lhasa-lanzhou-road-geometry";
import {
  lhasaLanzhouRouteDays,
  lhasaLanzhouRoutePoints,
} from "../src/data/lhasa-lanzhou-route";
import {
  nagquG317RoadLabels,
  nagquG317RoutedDayGeometry,
} from "../src/data/nagqu-g317-chengdu-road-geometry";
import {
  nagquG317DeadlineRouteDays,
  nagquG317RoutePoints,
} from "../src/data/nagqu-g317-chengdu-route";
import { getTravelGuides } from "../src/data/travel-guides";
import { wgs84ToGcj02 } from "../src/utils/amap-coordinate";
import {
  chuanxiLoopRoadLabels,
  chuanxiLoopRoutedDayGeometry,
} from "../src/data/chuanxi-loop-road-geometry";
import {
  chuanxiLoopDailyPlanning,
  chuanxiLoopDepartures,
  chuanxiLoopRooms,
  chuanxiLoopRouteDays,
  chuanxiLoopRoutePoints,
  chuanxiLoopSheetRemarks,
} from "../src/data/chuanxi-loop-route";

const {
  aliLhasaReturnRouteDays,
  aliLhasaReturnRoutePoints,
  aliLhasaReturnDailyPlanning,
} = aliLhasaReturnData;

test("hike section is presented as hiking and travel across navigation and home", async () => {
  const [ui, home, section] = await Promise.all([
    readFile(new URL("../src/i18n/ui.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/index.astro", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/hike/index.astro", import.meta.url), "utf8"),
  ]);

  assert.match(ui, /"nav\.hike": "徒步旅行"/);
  assert.match(ui, /"section\.hike\.desc": "徒步路线、旅行攻略与沿途风景"/);
  assert.match(home, /hikes\.length \+ travelPosts\.length/);
  assert.match(section, />自驾路线/);
  assert.match(section, />徒步路线</);
});

test("Ali travel guide is indexed and keeps its complete standalone roadbook", async () => {
  const guides = getTravelGuides("zh");
  assert.equal(guides.length, 8);
  assert.equal(guides[0]?.slug, "ali-grand-loop-lhasa-return-2026");
  assert.equal(guides[1]?.slug, "chuanxi-loop-chengdu-2026");
  assert.equal(guides[2]?.slug, "ali-grand-loop-ali-permit-2026");
  assert.equal(guides[3]?.slug, "ali-central-loop-nagqu-g317-chengdu-2026");
  assert.ok(guides.some((guide) => guide.slug === "ali-central-loop-nagqu-chengdu-2026"));
  assert.ok(guides.some((guide) => guide.slug === "ali-central-loop-lhasa-lanzhou-2026"));
  assert.ok(guides.some((guide) => guide.slug === "ali-grand-loop-lhasa-lanzhou-2026"));
  assert.ok(guides.some((guide) => guide.slug === "ali-grand-loop-2026"));
  assert.equal(new Set(guides.map((guide) => guide.slug)).size, guides.length);
  assert.equal(new Set(guides.map((guide) => guide.href)).size, guides.length);

  const section = await readFile(new URL("../src/pages/hike/index.astro", import.meta.url), "utf8");
  assert.match(section, /\{catalogItems\.map\(\(\{ guide, related \}, index\) =>/);
  assert.match(section, /href=\{guide\.href\}/);
  assert.match(section, /data-route-card=\{guide\.slug\}/);
  assert.doesNotMatch(stripComments(section), /decisionGuides|featuredGuide|<AliGrandLoopGuide/);

  const html = await readFile(
    new URL("../src/data/ali-grand-loop-2026-source.html", import.meta.url),
    "utf8",
  );
  assert.match(html, /<title>向西 · 阿里大环线 2026<\/title>/);
  // 返回链接靠可见文案识别：aria-label 与可见文本重复时已删掉（a11y 冗余标注）
  assert.match(html, /<a class="brand" href="\/hike">← ZoroTreeking · 徒步旅行<\/a>/);
  assert.match(html, /id="itinerary"/);
  assert.match(html, /id="roadbook"/);
  assert.match(html, /id="permit"/);
  assert.match(html, /id="budget"/);
  assert.match(html, /沪公网安备31011502406842号/);
  assert.doesNotMatch(stripComments(html), /target="_blank" rel="noreferrer"/);
});

test("travel guide catalog separates complete routes from destination-specific return segments", () => {
  const chengduGuides = getTravelGuides("zh", { destination: "chengdu" });
  assert.deepEqual(
    chengduGuides.map((guide) => guide.slug),
    [
      "chuanxi-loop-chengdu-2026",
      "ali-central-loop-nagqu-g317-chengdu-2026",
      "ali-central-loop-nagqu-chengdu-2026",
    ],
  );

  const completeGuides = getTravelGuides("zh", { scope: "complete" });
  assert.equal(completeGuides.length, 7);
  assert.ok(completeGuides.every((guide) => guide.scope === "complete"));
  assert.ok(completeGuides.every((guide) => guide.status === "planning"));
  assert.ok(completeGuides.every((guide) => /^2026-\d{2}-\d{2}$/.test(guide.updated)));
  assert.ok(
    !completeGuides.some((guide) => guide.slug === "ali-central-loop-nagqu-g317-chengdu-2026"),
    "the four-day Nagqu-Chengdu leg must not be presented as a complete Ali itinerary",
  );
});

test("the original Ali roadbook URL is rendered through the complete shared route atlas", async () => {
  const pageUrl = new URL(
    "../src/pages/hike/travel/ali-grand-loop-2026.astro",
    import.meta.url,
  );
  const legacyPublicUrl = new URL(
    "../public/hike/travel/ali-grand-loop-2026/index.html",
    import.meta.url,
  );
  const pageExists = await access(pageUrl).then(
    () => true,
    () => false,
  );
  const legacyPublicExists = await access(legacyPublicUrl).then(
    () => true,
    () => false,
  );

  assert.equal(
    pageExists,
    true,
    "the original route URL needs an Astro page instead of serving the incomplete public SVG directly",
  );
  assert.equal(
    legacyPublicExists,
    false,
    "the legacy public HTML must not shadow the Astro route during production builds",
  );

  const page = await readFile(pageUrl, "utf8");
  assert.match(page, /import BaseLayout from/);
  assert.match(page, /import AliGrandLoopGuide from/);
  assert.match(page, /<BaseLayout/);
  assert.match(page, /<AliGrandLoopGuide \/>/);
  assert.match(page, /"@type": "TouristTrip"/);
});

test("G317 Chengdu and Lhasa-return loop are independent indexed roadbooks", async () => {
  const [g317Page, g317Guide, loopPage, loopGuide, loopOverview] = await Promise.all([
    readFile(
      new URL("../src/pages/hike/travel/ali-central-loop-nagqu-g317-chengdu-2026.astro", import.meta.url),
      "utf8",
    ),
    readFile(new URL("../src/components/travel/NagquG317Guide.astro", import.meta.url), "utf8"),
    readFile(
      new URL("../src/pages/hike/travel/ali-grand-loop-lhasa-return-2026.astro", import.meta.url),
      "utf8",
    ),
    readFile(new URL("../src/components/travel/AliLhasaReturnGuide.astro", import.meta.url), "utf8"),
    readFile(new URL("../src/components/travel/AliLhasaReturnRouteOverview.astro", import.meta.url), "utf8"),
  ]);

  assert.match(g317Page, /<NagquG317Guide/);
  assert.match(g317Guide, /G317.*G350/s);
  assert.match(g317Guide, /10 月 4 日清晨/);
  assert.match(g317Guide, /10 月 3 日晚前到那曲/);
  assert.match(loopPage, /<AliLhasaReturnGuide/);
  assert.match(loopGuide, /<AliLhasaReturnSheet/);
  assert.match(loopGuide, /#loop-sheet/);
  assert.match(loopGuide, /9 月 29 日上午进珠峰景区/);
  assert.match(loopGuide, /顺康富氧/);
  assert.match(loopGuide, /G317.*改则.*纳木措/s);
  assert.match(loopGuide, /10 月 5 日晚回拉萨住宿/);
  assert.doesNotMatch(loopGuide, /阿里昆莎机场|阿里普兰机场|最晚10月5日到上海|朋友/);
  assert.match(loopGuide, /出发前订单/);
  assert.match(loopGuide, /10\.04 纳木错富氧保持不变/);
  assert.match(loopGuide, /取消智行 09.28 萨嘎强吉福/);
  assert.match(loopGuide, /不去班公湖/);
  assert.match(loopGuide, /09.27 白居寺和 10.01 拉昂措/);
  assert.match(loopGuide, /狮泉河只做补给/);
  assert.match(loopGuide, /#loop-pack/);
  assert.match(loopGuide, /润唇膏/);
  assert.match(loopGuide, /冲锋衣/);
  assert.match(loopGuide, /pack-sheet/);
  assert.match(loopGuide, /绕证方案/);
  assert.match(loopGuide, /可进入定日和珠峰/);
  assert.match(loopGuide, /ali-grand-loop-ali-permit-2026/);
  assert.match(loopOverview, /point\.id !== "shanghai"/);
  assert.doesNotMatch(loopOverview, /point\.id !== "shanghai" && point\.id !== "namtso"/);
  assert.match(loopOverview, /day\.day < 12/);
  assert.match(loopOverview, /mapPoints=\{drivingMapPoints\}/);
  assert.match(loopOverview, /珠峰、国王峰、冈仁波齐/);
});

test("the Lhasa-return roadbook audits reservations and permits for every day", () => {
  type DailyPlanning = {
    day: number;
    reservations: Array<{
      subject: string;
      status: string;
      leadTime: string;
      channel: string;
      documents: string;
      note: string;
      sourceUrl: string;
    }>;
  };

  const dailyPlanning = (
    aliLhasaReturnData as typeof aliLhasaReturnData & {
      aliLhasaReturnDailyPlanning?: DailyPlanning[];
    }
  ).aliLhasaReturnDailyPlanning;

  assert.ok(dailyPlanning, "the route needs a dedicated daily reservation audit");
  assert.deepEqual(
    dailyPlanning.map((plan) => plan.day),
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  );

  for (const plan of dailyPlanning) {
    assert.ok(plan.reservations.length > 0, `day ${plan.day} needs a checked booking item`);
    for (const item of plan.reservations) {
      assert.ok(["必须提前", "建议提前", "现场办理", "无需预约", "出发前复核"].includes(item.status));
      assert.ok(item.subject.length > 0);
      assert.ok(item.leadTime.length > 0);
      assert.ok(item.channel.length > 0);
      assert.ok(item.documents.length > 0);
      assert.ok(item.note.length > 0);
      assert.match(item.sourceUrl, /^https:\/\//);
    }
  }

  const reservationSubjects = dailyPlanning.flatMap((plan) =>
    plan.reservations.map((item) => item.subject),
  );
  for (const requiredSubject of [
    "电子边境通行证",
    "羊卓雍措",
    "扎什伦布寺",
    "珠峰景区",
    "神山圣湖景区",
    "冈仁波齐塔钦远观",
    "札达土林",
    "古格遗址",
    "色林措",
    "纳木措",
    "拉萨同城还车",
  ]) {
    assert.ok(
      reservationSubjects.some((subject) => subject.includes(requiredSubject)),
      `${requiredSubject} needs an explicit booking decision`,
    );
  }
});

test("the Lhasa-return roadbook offers budget hotel fallbacks for every overnight", () => {
  type DailyPlanning = {
    day: number;
    stay: {
      city: string;
      budget: string;
      bookingAdvice: string;
      noHotelNeeded?: boolean;
      hotels: Array<{
        name: string;
        strengths: string;
        bookingUrl: string;
      }>;
    };
  };

  const dailyPlanning = (
    aliLhasaReturnData as typeof aliLhasaReturnData & {
      aliLhasaReturnDailyPlanning?: DailyPlanning[];
    }
  ).aliLhasaReturnDailyPlanning;

  assert.ok(dailyPlanning, "the route needs a dedicated daily hotel plan");
  for (const plan of dailyPlanning.slice(0, 11)) {
    assert.equal(plan.stay.budget, "¥200–400 / 标间");
    assert.ok(plan.stay.city.length > 0);
    assert.ok(plan.stay.bookingAdvice.includes("国庆"));
    assert.ok(plan.stay.hotels.length >= 2, `day ${plan.day} needs a primary and backup hotel`);
    assert.equal(new Set(plan.stay.hotels.map((hotel) => hotel.name)).size, plan.stay.hotels.length);
    for (const hotel of plan.stay.hotels) {
      assert.ok(hotel.strengths.length > 0);
      assert.match(hotel.bookingUrl, /^https:\/\//);
    }
  }

  const finalDay = dailyPlanning[11];
  assert.equal(finalDay?.stay.noHotelNeeded, true);
  assert.equal(finalDay?.stay.hotels.length, 0);
});

test("two independent Ali central-line guides are indexed without replacing earlier routes", async () => {
  const [lanzhouPage, chengduPage, component] = await Promise.all([
    readFile(
      new URL("../src/pages/hike/travel/ali-central-loop-lhasa-lanzhou-2026.astro", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL("../src/pages/hike/travel/ali-central-loop-nagqu-chengdu-2026.astro", import.meta.url),
      "utf8",
    ),
    readFile(new URL("../src/components/travel/AliCentralLoopGuide.astro", import.meta.url), "utf8"),
  ]);

  assert.match(lanzhouPage, /variant="lanzhou"/);
  assert.match(chengduPage, /variant="chengdu"/);
  assert.match(component, /狮泉河.*霍尔.*亚热.*仁多.*措勤.*文布南村.*尼玛/s);
  assert.match(component, /那曲直驾成都至少增加 3 天/);
  assert.match(component, /10 月 7 日必须抵达上海/);
});

test("Lhasa to Lanzhou guide is integrated into hike and has a dedicated shareable page", async () => {
  const [page, guide] = await Promise.all([
    readFile(
      new URL("../src/pages/hike/travel/ali-grand-loop-lhasa-lanzhou-2026.astro", import.meta.url),
      "utf8",
    ),
    readFile(new URL("../src/components/travel/LhasaLanzhouGuide.astro", import.meta.url), "utf8"),
  ]);

  assert.match(page, /<LhasaLanzhouGuide/);
  assert.match(guide, /09\.26 — 10\.07/);
  assert.match(guide, /异地还车书面确认/);
  assert.match(guide, /G109/);
  assert.match(guide, /10 月 7 日必须抵达上海/);
  assert.match(guide, /10 月 6 日晚发、10 月 7 日前抵沪的高铁/);
  assert.match(guide, /LhasaLanzhouRouteOverview/);
});

test("the original Ali roadbook stays independent while retaining the complete map implementation", async () => {
  const [section, component, atlas, mapShell, map] = await Promise.all([
    readFile(new URL("../src/pages/hike/index.astro", import.meta.url), "utf8"),
    readFile(new URL("../src/components/travel/AliGrandLoopGuide.astro", import.meta.url), "utf8"),
    readFile(new URL("../src/components/travel/AliRouteOverview.astro", import.meta.url), "utf8"),
    readFile(new URL("../src/components/travel/AliRouteMap.astro", import.meta.url), "utf8"),
    readFile(new URL("../src/entrypoints/route-map.ts", import.meta.url), "utf8"),
  ]);

  assert.doesNotMatch(stripComments(section), /<AliGrandLoopGuide \/>/);
  assert.doesNotMatch(stripComments(section), /id="travel-guide-ali"/);
  assert.match(section, /打开独立路书/);
  assert.match(component, /guideMain/);
  assert.match(component, /ali-grand-loop-2026-source\.html\?raw/);
  assert.doesNotMatch(component, /readFileSync/);
  assert.match(component, /data-ali-guide/);
  assert.match(component, /@scope \(\.ali-guide\)/);
  assert.match(component, /<AliRouteOverview \/>/);
  assert.match(component, /route-atlas/);
  assert.match(component, /map-panel reveal/);
  assert.match(atlas, /高德地图优先/);
  assert.match(atlas, /OpenStreetMap 自动备用/);
  assert.match(atlas, /公路走向/);
  assert.match(atlas, /道路拟合/);
  assert.match(atlas, /重点峰体/);
  assert.match(atlas, /逐日道路、节点、补给与退出条件/);
  assert.match(map, /tile\.openstreetmap\.org/);
  // 第 231 轮：Leaflet 样式不再静态 import（那会被 inlineStylesheets:"always" 塞进每页 HTML），
  // 改成 `?url` + 运行期插 <link>，并且必须在创建地图之前就位。
  assert.match(map, /import leafletCssUrl from "leaflet\/dist\/leaflet\.css\?url"/);
  assert.match(map, /loadStylesheet\(leafletCssUrl\)/);
  assert.doesNotMatch(map, /^import "leaflet\/dist\/leaflet\.css";/m);
  const cssLoadAt = map.indexOf("loadStylesheet(leafletCssUrl)");
  const mapAt = map.indexOf("const map = L.map(");
  assert.ok(cssLoadAt > 0 && mapAt > cssLoadAt, "要先等样式加载完再建地图，否则底图会闪一下没样式");
  // 第 230 轮：地图不再是 React 岛，外壳是 Astro、绘制是原生模块。
  // 先去掉注释再断言 —— 文件头注释里会写「上一版是 client:visible」，直接匹配会误报（第 228 轮踩过）。
  const shellCode = mapShell.replace(/\/\*[\s\S]*?\*\//g, "").replace(/<!--[\s\S]*?-->/g, "");
  assert.doesNotMatch(shellCode, /client:/, "地图外壳不允许再用 client:* 指令");
  assert.doesNotMatch(map, /from "react"|require\("react"\)/, "地图模块不许再依赖 React");
  assert.match(shellCode, /import\("@\/entrypoints\/route-map"\)/, "地图模块必须按需动态 import");
  assert.match(shellCode, /IntersectionObserver/, "滚到可视区才加载");
  assert.match(shellCode, /data-route-map/);
  assert.match(map, /export function mountRouteMap/);
  // 不许残留旧实现：地图一旦又变回 React 岛，这条守卫会先红。
  await assert.rejects(
    readFile(new URL("../src/components/travel/AliRouteMap.tsx", import.meta.url), "utf8"),
    "AliRouteMap.tsx 应该已被 AliRouteMap.astro 取代",
  );
  assert.match(map, /OpenStreetMap contributors/);
  assert.match(map, /webapi\.amap\.com\/maps\?v=2\.0/);
  assert.match(map, /PUBLIC_AMAP_JS_KEY/);
  assert.match(map, /PUBLIC_AMAP_SECURITY_CODE/);
  // provider 状态落在外壳的 data-map-provider 上（CSS 和集成测试都读这个属性），
  // 第 230 轮由原生模块写入：`shell.dataset.mapProvider = ...`。
  assert.match(mapShell, /data-map-provider="loading"/);
  assert.match(map, /dataset\.mapProvider = provider/);
  assert.match(map, /securitypolicyviolation/);
  assert.match(map, /高德地图 Web Worker 被 CSP 阻止/);
  // 第 229 轮：路线几何不再进 HTML（Astro 的 props 序列化会把数组套成二元组，
  // 单页 props 47–84 KB，gzip 后仍占整页 20–25 KB）。改成滚到地图时取静态 JSON。
  assert.match(map, /routedDayGeometry/, "地图仍要按几何画折线");
  assert.match(atlas, /<AliRouteMap[^>]*dataUrl=\{`\/data\/ali-route\/\$\{dataKey\}\.json`\}/, "地图数据要按 URL 取，不许塞回 props");
  assert.doesNotMatch(atlas, /routedDayGeometry=\{routedDayGeometry\}/, "不要再把几何当 props 传");
  assert.doesNotMatch(map, /import \{[^}]*aliRoutedDayGeometry/, "组件不该再 import 默认几何（会和数据文件重复）");
  assert.match(map, /fetch\(dataUrl/, "地图要自己取数据");
  // 数据文件由构建期端点生成，key 用页面 slug
  const registry = await readFile(new URL("../src/data/route-datasets.ts", import.meta.url), "utf8");
  for (const key of [
    "ali-grand-loop-2026",
    "ali-grand-loop-ali-permit-2026",
    "ali-grand-loop-lhasa-return-2026",
    "ali-grand-loop-lhasa-lanzhou-2026",
    "ali-central-loop-lhasa-lanzhou-2026",
    "ali-central-loop-nagqu-chengdu-2026",
    "ali-central-loop-nagqu-g317-chengdu-2026",
    "chuanxi-loop-chengdu-2026",
  ]) {
    assert.match(registry, new RegExp(`"${key}":`), `数据清单缺 ${key}`);
  }
  const endpoint = await readFile(new URL("../src/pages/data/ali-route/[key].json.ts", import.meta.url), "utf8");
  assert.match(endpoint, /getStaticPaths/, "端点要在构建期把 8 份数据都吐出来");
  assert.match(endpoint, /application\/json/, "要有正确的 content-type");
  assert.match(map, /公路走向与编号/);
  assert.match(map, /重点峰体/);
  assert.match(map, /hasPermanentLabel/);
  assert.match(map, /control\.scale/);
  assert.match(map, /scrollWheelZoom: false/);
});

test("AMap integration uses encrypted deployment secrets and a tested coordinate conversion", async () => {
  const workflow = await readFile(new URL("../.github/workflows/deploy.yml", import.meta.url), "utf8");
  assert.match(workflow, /PUBLIC_AMAP_JS_KEY: \$\{\{ secrets\.PUBLIC_AMAP_JS_KEY \}\}/);
  assert.match(workflow, /PUBLIC_AMAP_SECURITY_CODE: \$\{\{ secrets\.PUBLIC_AMAP_SECURITY_CODE \}\}/);
  assert.match(workflow, /Verify AMap build configuration/);
  assert.match(workflow, /Reconcile AMap CSP allowlist/);
  assert.match(workflow, /https:\/\/webapi\.amap\.com/);
  assert.match(workflow, /https:\/\/restapi\.amap\.com/);
  assert.match(workflow, /https:\/\/jsapi-service\.amap\.com/);
  assert.match(workflow, /https:\/\/mapplugin\.amap\.com/);
  assert.match(workflow, /worker-src/);
  assert.match(workflow, /blob:/);
  assert.match(workflow, /https:\/\/\*\.amap\.com/);
  assert.match(workflow, /AMap CSP allowlist missing from production response/);
  assert.doesNotMatch(workflow, /\b[0-9a-f]{32}\b/i, "workflow must not contain a literal AMap credential");

  const [shanghaiLat, shanghaiLng] = wgs84ToGcj02(31.2304, 121.4737);
  assert.ok(shanghaiLat > 31.228 && shanghaiLat < 31.231);
  assert.ok(shanghaiLng > 121.477 && shanghaiLng < 121.479);

  const [lhasaLat, lhasaLng] = wgs84ToGcj02(29.652, 91.1721);
  assert.ok(lhasaLat > 29.648 && lhasaLat < 29.654);
  assert.ok(lhasaLng > 91.173 && lhasaLng < 91.177);

  assert.deepEqual(wgs84ToGcj02(51.5074, -0.1278), [51.5074, -0.1278]);
});

test("Ali route atlas has complete, internally consistent day and marker data", () => {
  assert.equal(aliRouteDays.length, 13);
  assert.ok(aliRoutePoints.length >= 35);

  const pointIds = aliRoutePoints.map((point) => point.id);
  assert.equal(new Set(pointIds).size, pointIds.length, "route point IDs must be unique");

  const knownIds = new Set(pointIds);
  for (const point of aliRoutePoints) {
    assert.ok(point.lat >= 27 && point.lat <= 34, `${point.id} latitude is outside the route region`);
    assert.ok(point.lng >= 79 && point.lng <= 92, `${point.id} longitude is outside the route region`);
    assert.ok(point.name.length > 1);
    assert.ok(point.detail.length >= 20, `${point.id} needs a useful map description`);
  }

  for (const [index, day] of aliRouteDays.entries()) {
    assert.equal(day.day, index + 1);
    assert.ok(day.pointIds.length >= 2, `D${day.day} needs at least two map nodes`);
    assert.ok(day.distance.length > 0 && day.driving.length > 0 && day.roads.length > 0);
    assert.ok(day.highlights.length >= 2);
    assert.ok(day.supply.length >= 20 && day.risk.length >= 20 && day.decision.length >= 20);
    for (const pointId of day.pointIds) {
      assert.ok(knownIds.has(pointId), `D${day.day} references unknown point ${pointId}`);
    }
  }

  const markerKinds = new Set(aliRoutePoints.map((point) => point.kind));
  assert.deepEqual(
    markerKinds,
    new Set(["airport", "overnight", "city", "attraction", "viewpoint", "peak", "supply"]),
  );
});

test("Ali road overlay follows routed geometry and labels every major highway", () => {
  assert.deepEqual(
    Object.keys(aliRoutedDayGeometry).map(Number),
    Array.from({ length: 13 }, (_, index) => index + 1),
  );

  let coordinateCount = 0;
  for (const day of aliRouteDays) {
    const coordinates = aliRoutedDayGeometry[day.day];
    assert.ok(coordinates && coordinates.length >= 2, `D${day.day} needs road-following geometry`);
    coordinateCount += coordinates.length;
    for (const [lat, lng] of coordinates) {
      assert.ok(lat >= 27 && lat <= 34, `D${day.day} road latitude is outside the route region`);
      assert.ok(lng >= 79 && lng <= 92, `D${day.day} road longitude is outside the route region`);
    }
  }
  assert.ok(coordinateCount >= 1_000, "road overlay must retain enough detail to show road curvature");

  const roadRefs = new Set(aliRoadLabels.map((road) => road.ref));
  for (const expected of ["G109", "G219", "G317", "G318", "G349", "G565"]) {
    assert.ok(roadRefs.has(expected), `${expected} needs a visible road shield`);
  }
  for (const road of aliRoadLabels) {
    assert.ok(road.days.length > 0);
    assert.ok(road.description.length >= 15);
    assert.ok(road.lat >= 27 && road.lat <= 34);
    assert.ok(road.lng >= 79 && road.lng <= 92);
  }
});

test("Lhasa to Lanzhou route covers all 12 dates and the complete eastbound handoff", () => {
  assert.equal(lhasaLanzhouRouteDays.length, 12);
  assert.equal(lhasaLanzhouRouteDays[0]?.date, "09.26");
  assert.equal(lhasaLanzhouRouteDays[1]?.date, "09.27");
  assert.equal(lhasaLanzhouRouteDays[11]?.date, "10.07");
  assert.match(lhasaLanzhouRouteDays[9]?.title ?? "", /那曲.*格尔木/);
  assert.match(lhasaLanzhouRouteDays[10]?.title ?? "", /格尔木.*西宁/);
  assert.match(lhasaLanzhouRouteDays[11]?.title ?? "", /西宁.*兰州.*上海/);

  const pointIds = new Set(lhasaLanzhouRoutePoints.map((point) => point.id));
  for (const id of ["lhasa", "shiquanhe", "nagqu", "golmud", "xining", "lanzhou-west", "shanghai"]) {
    assert.ok(pointIds.has(id), `route is missing ${id}`);
  }
  for (const day of lhasaLanzhouRouteDays) {
    assert.ok(day.pointIds.length >= 2, `D${day.day} needs map nodes`);
    for (const id of day.pointIds) assert.ok(pointIds.has(id), `D${day.day} references unknown ${id}`);
  }
});

test("Lhasa to Lanzhou map uses road-following geometry and labels the Tibet-Qinghai-Gansu roads", () => {
  assert.deepEqual(
    Object.keys(lhasaLanzhouRoutedDayGeometry).map(Number),
    Array.from({ length: 12 }, (_, index) => index + 1),
  );

  let coordinateCount = 0;
  for (const day of lhasaLanzhouRouteDays) {
    const coordinates = lhasaLanzhouRoutedDayGeometry[day.day];
    assert.ok(coordinates && coordinates.length >= 2, `D${day.day} needs routed geometry`);
    coordinateCount += coordinates.length;
  }
  assert.ok(coordinateCount >= 350, "eastbound road overlay needs enough points to show road curvature");

  const roadRefs = new Set(lhasaLanzhouRoadLabels.map((road) => road.ref));
  for (const expected of ["G219", "G317", "G109", "G6"]) {
    assert.ok(roadRefs.has(expected), `${expected} needs a visible road shield`);
  }
});

test("Ali central-line variants share the requested middle section and keep 12 dated days", () => {
  for (const days of [aliCentralLanzhouRouteDays, aliCentralChengduRouteDays]) {
    assert.equal(days.length, 12);
    assert.deepEqual(days.map((day) => day.day), Array.from({ length: 12 }, (_, index) => index + 1));
    assert.equal(days[0]?.date, "09.26");
    assert.equal(days[11]?.date, "10.07");
    assert.deepEqual(days[5]?.pointIds, ["shiquanhe", "hol", "yare"]);
    assert.deepEqual(days[6]?.pointIds, ["yare", "rinduo", "coqen"]);
    assert.deepEqual(days[7]?.pointIds, ["coqen", "wenbu-south", "nyima"]);
    assert.match(days[4]?.title ?? "", /塔钦.*札达.*狮泉河/);
    assert.match(days[8]?.title ?? "", /尼玛.*那曲/);
  }

  assert.match(aliCentralLanzhouRouteDays[9]?.title ?? "", /那曲.*格尔木/);
  assert.match(aliCentralLanzhouRouteDays[11]?.title ?? "", /兰州.*上海/);
  assert.match(aliCentralChengduRouteDays[9]?.title ?? "", /那曲.*拉萨.*成都/);
  assert.match(aliCentralChengduRouteDays[10]?.title ?? "", /成都.*机动/);
  assert.match(aliCentralChengduRouteDays[11]?.title ?? "", /成都.*上海/);

  const expectedMiddle = ["hol", "yare", "rinduo", "coqen", "wenbu-south"];
  for (const points of [aliCentralLanzhouRoutePoints, aliCentralChengduRoutePoints]) {
    const ids = new Set(points.map((point) => point.id));
    for (const id of expectedMiddle) assert.ok(ids.has(id), `central route is missing ${id}`);
  }
  assert.ok(aliCentralLanzhouRoutePoints.some((point) => point.id === "lanzhou-west"));
  assert.ok(aliCentralChengduRoutePoints.some((point) => point.id === "chengdu"));
});

test("Ali central-line maps retain road geometry and label the new corridor", () => {
  for (const [days, geometry] of [
    [aliCentralLanzhouRouteDays, aliCentralLanzhouRoutedDayGeometry],
    [aliCentralChengduRouteDays, aliCentralChengduRoutedDayGeometry],
  ] as const) {
    assert.deepEqual(Object.keys(geometry).map(Number), Array.from({ length: 12 }, (_, index) => index + 1));
    for (const day of days) {
      assert.ok(geometry[day.day]?.length >= 2, `D${day.day} needs central-line geometry`);
    }
  }

  const lanzhouRefs = new Set(aliCentralLanzhouRoadLabels.map((road) => road.ref));
  const chengduRefs = new Set(aliCentralChengduRoadLabels.map((road) => road.ref));
  for (const expected of ["G219", "S302", "阿里中线", "G109"]) {
    assert.ok(lanzhouRefs.has(expected), `Lanzhou route is missing ${expected}`);
    assert.ok(chengduRefs.has(expected), `Chengdu route is missing ${expected}`);
  }
  assert.ok(lanzhouRefs.has("G6"));
  assert.ok(chengduRefs.has("空中转场"));
});

test("Lhasa-return loop covers Sep 26 through Oct 7 without early-flight friend exits", () => {
  assert.equal(aliLhasaReturnRouteDays.length, 12);
  assert.deepEqual(
    aliLhasaReturnRouteDays.map((day) => day.day),
    Array.from({ length: 12 }, (_, index) => index + 1),
  );
  assert.equal(aliLhasaReturnRouteDays[0]?.date, "09.26");
  assert.equal(aliLhasaReturnRouteDays[1]?.date, "09.27");
  assert.equal(aliLhasaReturnRouteDays[5]?.date, "10.01");
  assert.equal(aliLhasaReturnRouteDays[6]?.date, "10.02");
  assert.equal(aliLhasaReturnRouteDays[7]?.date, "10.03");
  assert.equal(aliLhasaReturnRouteDays[8]?.date, "10.04");
  assert.equal(aliLhasaReturnRouteDays[9]?.date, "10.05");
  assert.equal(aliLhasaReturnRouteDays[10]?.date, "10.06");
  assert.equal(aliLhasaReturnRouteDays[11]?.date, "10.07");
  assert.match(aliLhasaReturnRouteDays[3]?.title ?? "", /定日.*珠峰景区.*巴松顺康/);
  assert.match(aliLhasaReturnRouteDays[4]?.title ?? "", /巴松顺康.*萨嘎/);
  assert.match(aliLhasaReturnRouteDays[5]?.title ?? "", /萨嘎.*塔钦/);
  assert.match(aliLhasaReturnRouteDays[6]?.title ?? "", /塔钦.*狮泉河/);
  assert.match(aliLhasaReturnRouteDays[7]?.title ?? "", /狮泉河.*改则/);
  assert.match(aliLhasaReturnRouteDays[8]?.title ?? "", /改则.*色林措.*班戈/);
  assert.match(aliLhasaReturnRouteDays[9]?.title ?? "", /班戈.*纳木措.*拉萨/);
  assert.match(aliLhasaReturnRouteDays[10]?.title ?? "", /拉萨.*还车/);
  assert.match(aliLhasaReturnRouteDays[11]?.title ?? "", /拉萨.*上海/);

  const pointIds = new Set(aliLhasaReturnRoutePoints.map((point) => point.id));
  for (const id of ["lhasa", "shiquanhe", "dongco", "namtso", "shanghai", "ebc", "king-peak", "kailash"]) {
    assert.ok(pointIds.has(id), `Lhasa-return route is missing ${id}`);
  }
  for (const id of ["ebc", "king-peak", "kailash"]) {
    const peak = aliLhasaReturnRoutePoints.find((point) => point.id === id);
    assert.equal(peak?.kind, "peak", `${id} should be a focus peak`);
    assert.ok(peak?.shortName && !peak.shortName.includes("远观") && !peak.shortName.includes("大本营"));
  }
  assert.equal(pointIds.has("kunsha-airport"), false);
  assert.equal(pointIds.has("purang-airport"), false);
  for (const day of aliLhasaReturnRouteDays) {
    for (const id of day.pointIds) assert.ok(pointIds.has(id), `D${day.day} references unknown ${id}`);
    assert.ok(aliLhasaReturnRoutedDayGeometry[day.day]?.length >= 2, `D${day.day} needs mapped geometry`);
  }

  const refs = new Set(aliLhasaReturnRoadLabels.map((road) => road.ref));
  for (const expected of ["G219", "G317", "G109", "返沪航班"]) {
    assert.ok(refs.has(expected), `Lhasa-return map is missing ${expected}`);
  }
  assert.equal(refs.has("昆莎航班"), false);
  assert.ok(refs.has("环湖路"), "Lhasa-return map needs the Namtso scenic road");
});

test("Lhasa-return one-page sheet lists sights, distance, and hotels for every day", async () => {
  const sheet = await readFile(
    new URL("../src/components/travel/AliLhasaReturnSheet.astro", import.meta.url),
    "utf8",
  );
  assert.match(sheet, /id="loop-sheet"/);
  assert.match(sheet, /12 日执行总表/);
  assert.match(sheet, /白天天气/);
  assert.match(sheet, /data-print-sheet/);
  assert.match(sheet, /getAliLhasaReturnWeather/);
  assert.match(sheet, /aliLhasaReturnExecNoteByDate/);
  assert.match(sheet, /footerItems\?: \{ title: string; text: string \}\[\];/);
  assert.match(sheet, /getWeather\?: \(date: string\) => AliLhasaReturnWeatherDay \| undefined;/);
  assert.match(sheet, /getWeather = getAliLhasaReturnWeather/);
  assert.match(sheet, /const weather = getWeather\(day\.date\)/);
  assert.match(sheet, /\{footerItems\.map\(\(item\) =>/);
  assert.match(sheet, /取消智行 09\.28 萨嘎强吉福/); assert.match(sheet, /09\.29 巴松约 5200/);
  assert.match(sheet, /10\.01 \/ 10\.02 是长途日/);

  assert.equal(aliLhasaReturnRouteDays.length, aliLhasaReturnDailyPlanning.length);
  for (const day of aliLhasaReturnRouteDays) {
    const planning = aliLhasaReturnDailyPlanning.find((plan) => plan.day === day.day);
    assert.ok(planning, `D${day.day} needs a stay plan for the one-page sheet`);
    assert.ok(day.highlights.length > 0, `D${day.day} needs sights`);
    assert.match(day.distance, /\d/);
    const note = aliLhasaReturnExecNoteByDate[day.date];
    const altitude = aliLhasaReturnExecAltitudeByDate[day.date];
    const weather = aliLhasaReturnWeatherByDate[day.date];
    assert.ok(note, `D${day.day} ${day.date} needs an exec-sheet note`);
    assert.ok(altitude, `D${day.day} ${day.date} needs overnight altitude`);
    assert.ok(weather, `D${day.day} ${day.date} needs overnight weather`);
    assert.ok(weather.summary.length > 0);
    assert.match(weather.range, /白天.*°C/);
    assert.ok(weather.dayHighC >= weather.nightLowC);
    if (!["09.29", "10.01"].includes(day.date)) {
      assert.ok(weather.dayHighC >= 6, `D${day.day} daytime ${weather.dayHighC} looks like a night low`);
    }
    if (planning.stay.noHotelNeeded) {
      assert.equal(planning.stay.hotels.length, 0);
    } else {
      assert.ok(planning.stay.city.length > 0);
      assert.ok(planning.stay.hotels[0]?.name.length > 0, `D${day.day} needs a primary hotel`);
    }
  }
  assert.match(aliLhasaReturnRouteDays[3]?.highlights.join(" ") ?? "", /珠峰/);
  assert.match(aliLhasaReturnRouteDays[8]?.highlights.join(" ") ?? "", /色林措/);
  assert.match(aliLhasaReturnRouteDays[9]?.highlights.join(" ") ?? "", /纳木措/);
  assert.match(aliLhasaReturnRouteDays[1]?.decision ?? "", /白居寺/);
  assert.match(aliLhasaReturnRouteDays[5]?.highlights.join(" ") ?? "", /拉昂措/);
  assert.match(aliLhasaReturnRouteDays[6]?.decision ?? "", /班公湖/);
  assert.match(aliLhasaReturnDailyPlanning[3]?.stay.hotels[0]?.name ?? "", /顺康富氧/);
  assert.match(aliLhasaReturnDailyPlanning[5]?.stay.hotels[0]?.name ?? "", /云端盛景/);
  assert.match(aliLhasaReturnRouteDays[5]?.overnight ?? "", /云端盛景/);
  assert.match(aliLhasaReturnDailyPlanning[3]?.stay.city ?? "", /定日巴松村/);
  assert.doesNotMatch(aliLhasaReturnDailyPlanning[3]?.stay.city ?? "", /顺康富氧/);
  assert.doesNotMatch(aliLhasaReturnDailyPlanning[7]?.stay.hotels[1]?.name ?? "", /洞措/);
  assert.equal(aliLhasaReturnWeatherByDate["09.29"]?.dayHighC, 8);
  assert.equal(aliLhasaReturnWeatherByDate["10.01"]?.dayHighC, 3);
  assert.match(aliLhasaReturnWeatherByDate["10.05"]?.note ?? "", /纳木措/);
  assert.equal(aliLhasaReturnWeatherByDate["10.06"]?.kind, "forecast");
  assert.equal(aliLhasaReturnWeatherByDate["10.07"]?.kind, "forecast");
  assert.equal(aliLhasaReturnWeatherReviewedAt, "2026-09-24");
  assert.match(aliLhasaReturnDailyPlanning[8]?.stay.city ?? "", /班戈/);
  assert.match(aliLhasaReturnDailyPlanning[8]?.stay.hotels[0]?.name ?? "", /纳木错富氧/);
  assert.match(aliLhasaReturnRouteDays[8]?.overnight ?? "", /纳木错富氧/);
  assert.match(aliLhasaReturnDailyPlanning[8]?.stay.hotels[1]?.name ?? "", /班戈/);
  assert.match(aliLhasaReturnDailyPlanning[9]?.stay.city ?? "", /拉萨/);
});

test("permit-bypass sheet injects copy and empty weather", async () => {
  const guide = await readFile(new URL("../src/components/travel/AliPermitBypassGuide.astro", import.meta.url), "utf8");
  const guideText = stripComments(guide);
  assert.match(guide, /lead="这张表按绕证版行程/); assert.doesNotMatch(guideText, /lead="[^"]*巴松/);
  assert.match(guide, /footerItems=\{footerItems\}/); assert.match(guide, /getWeather=\{getBypassWeather\}/);
  assert.match(guide, /const getBypassWeather = \(\) => undefined;/);
  assert.match(guide, /保留智行 09\.28 萨嘎强吉福和去哪儿塔尔庆 09\.29–10\.01/);
  assert.match(guide, /仅启用本版时退改我与乔木 09\.28、顺康 09\.29、萨嘎 09\.30、云端盛景 10\.01/);
  assert.match(guide, /10\.01 狮泉河需补订/); assert.match(guide, /10\.05–06 拉萨柏丽艾尚续订/);
  assert.match(guide, /不要套用定日、巴松或塔钦天气/);
  assert.doesNotMatch(guideText, /取消智行 09\.28 萨嘎强吉福/);
});

test("Nagqu G317 deadline route keeps the shortest north-line handoff and mapped daily exits", () => {
  assert.equal(nagquG317DeadlineRouteDays.length, 4);
  assert.deepEqual(nagquG317DeadlineRouteDays.map((day) => day.date), ["10.04", "10.05", "10.06", "10.07"]);
  assert.match(nagquG317DeadlineRouteDays[0]?.title ?? "", /那曲.*昌都/);
  assert.match(nagquG317DeadlineRouteDays[1]?.title ?? "", /昌都.*炉霍/);
  assert.match(nagquG317DeadlineRouteDays[2]?.title ?? "", /炉霍.*成都/);
  assert.match(nagquG317DeadlineRouteDays[3]?.title ?? "", /成都.*上海/);

  const pointIds = new Set(nagquG317RoutePoints.map((point) => point.id));
  for (const id of ["nagqu", "chamdo", "dege", "garze", "luhuo", "danba", "chengdu", "shanghai"]) {
    assert.ok(pointIds.has(id), `G317 route is missing ${id}`);
  }
  let coordinateCount = 0;
  for (const day of nagquG317DeadlineRouteDays) {
    const geometry = nagquG317RoutedDayGeometry[day.day];
    assert.ok(geometry?.length >= 2, `G317 D${day.day} needs road geometry`);
    coordinateCount += geometry.length;
    for (const id of day.pointIds) assert.ok(pointIds.has(id), `G317 D${day.day} references unknown ${id}`);
  }
  assert.ok(coordinateCount >= 500, "G317 map needs enough road detail to show the mountain corridor");

  const refs = new Set(nagquG317RoadLabels.map((road) => road.ref));
  for (const expected of ["G317", "G227", "G350", "G4217", "返沪航班"]) {
    assert.ok(refs.has(expected), `G317 map is missing ${expected}`);
  }
});

test("Shigatse permit-bypass loop skips Everest and stays in Shiquanhe after Zanda sold out", async () => {
  const [page, guide, overview] = await Promise.all([
    readFile(
      new URL("../src/pages/hike/travel/ali-grand-loop-ali-permit-2026.astro", import.meta.url),
      "utf8",
    ),
    readFile(new URL("../src/components/travel/AliPermitBypassGuide.astro", import.meta.url), "utf8"),
    readFile(
      new URL("../src/components/travel/AliPermitBypassRouteOverview.astro", import.meta.url),
      "utf8",
    ),
  ]);

  assert.match(page, /<AliPermitBypassGuide/);
  assert.match(guide, /只办阿里证/);
  assert.match(guide, /狮泉河连住/);
  assert.match(guide, /前往地含阿里整区或日土/);
  assert.match(guide, /不去定日、珠峰和吉隆/);
  assert.match(guide, /备用路书/);
  assert.match(guide, /当前执行：珠峰过夜拉萨还车版/);
  assert.match(guide, /n897453\/c1797217/);
  assert.doesNotMatch(guide, /吉山吉舍|9 月 29 日上午进珠峰景区/);
  assert.doesNotMatch(guide, /阿里昆莎机场|阿里普兰机场|最晚10月5日到上海|朋友分流/);
  assert.match(overview, /point\.id !== "shanghai"/);
  assert.match(overview, /day\.day < 12/);
  assert.match(overview, /珠峰方位、国王峰和冈仁波齐/);

  assert.equal(aliPermitBypassRouteDays.length, 12);
  assert.deepEqual(
    aliPermitBypassRouteDays.map((day) => day.day),
    Array.from({ length: 12 }, (_, index) => index + 1),
  );
  assert.equal(aliPermitBypassRouteDays[0]?.date, "09.26");
  assert.match(aliPermitBypassRouteDays[2]?.title ?? "", /日喀则.*拉孜.*萨嘎/);
  assert.match(aliPermitBypassRouteDays[3]?.title ?? "", /萨嘎.*塔钦/);
  assert.match(aliPermitBypassRouteDays[4]?.title ?? "", /塔钦/);
  assert.match(aliPermitBypassRouteDays[5]?.title ?? "", /土林.*狮泉河/);
  assert.match(aliPermitBypassRouteDays[6]?.title ?? "", /班公湖/);
  assert.match(aliPermitBypassDailyPlanning[5]?.stay.city ?? "", /狮泉河/);
  assert.match(aliPermitBypassDailyPlanning[6]?.stay.city ?? "", /狮泉河/);
  assert.match(aliPermitBypassDailyPlanning[6]?.reservations[0]?.subject ?? "", /班公湖/);
  assert.match(aliPermitBypassRouteDays[5]?.overnight ?? "", /狮泉河/);
  assert.doesNotMatch(aliPermitBypassRouteDays[5]?.overnight ?? "", /札达/);
  assert.match(aliPermitBypassDailyPlanning[0]?.reservations[1]?.note ?? "", /写阿里地区整区或已列日土，一般不必重办/);
  assert.match(aliPermitBypassDailyPlanning[0]?.reservations[0]?.subject ?? "", /日喀则电子边境通行证停发/);

  const pointIds = new Set(aliPermitBypassRoutePoints.map((point) => point.id));
  for (const id of ["tingri", "gawula", "rongbuk"]) {
    assert.equal(pointIds.has(id), false, `bypass map should not include ${id}`);
  }
  for (const id of ["ebc", "king-peak", "kailash"]) {
    assert.equal(pointIds.has(id), true, `bypass map should still mark ${id}`);
    assert.equal(
      aliPermitBypassRoutePoints.find((point) => point.id === id)?.kind,
      "peak",
      `${id} should be a focus peak on the bypass map`,
    );
  }
  for (const id of ["pangong", "rutog"]) {
    assert.equal(pointIds.has(id), true, `bypass map should still mark ${id}`);
  }
  for (const day of aliPermitBypassRouteDays) {
    for (const id of day.pointIds) assert.ok(pointIds.has(id), `bypass D${day.day} references unknown ${id}`);
    assert.equal(day.pointIds.includes("ebc"), false, `bypass D${day.day} must not drive to Everest`);
    assert.ok(aliPermitBypassRoutedDayGeometry[day.day]?.length >= 2, `bypass D${day.day} needs mapped geometry`);
  }

  const refs = new Set(aliPermitBypassRoadLabels.map((road) => road.ref));
  for (const expected of ["G219", "G317", "G109", "返沪航班"]) {
    assert.ok(refs.has(expected), `bypass map is missing ${expected}`);
  }
  assert.equal(refs.has("昆莎航班"), false);
});

test("Western Sichuan Chengdu loop is indexed with the 11-day hotel table", async () => {
  const [page, guide, overview] = await Promise.all([
    readFile(
      new URL("../src/pages/hike/travel/chuanxi-loop-chengdu-2026.astro", import.meta.url),
      "utf8",
    ),
    readFile(new URL("../src/components/travel/ChuanxiLoopGuide.astro", import.meta.url), "utf8"),
    readFile(
      new URL("../src/components/travel/ChuanxiLoopRouteOverview.astro", import.meta.url),
      "utf8",
    ),
  ]);

  assert.match(page, /<ChuanxiLoopGuide/);
  assert.match(guide, /武侯大道铁佛段 317 号/);
  assert.match(guide, /莲宝叶则/);
  assert.match(guide, /亚丁两海/);
  assert.match(guide, /四姑娘山/);
  assert.doesNotMatch(guide, /朋友分流|昆莎|日喀则电子边境通行证停发/);
  assert.match(overview, /point\.id !== "shanghai"/);
  assert.match(overview, /day\.day >= 2 && day\.day <= 10/);
  assert.match(overview, /includeCoreSources=\{false\}/);

  assert.equal(chuanxiLoopRouteDays.length, 11);
  assert.equal(chuanxiLoopRouteDays[0]?.date, "10.02");
  assert.equal(chuanxiLoopRouteDays[10]?.date, "10.12");
  assert.match(chuanxiLoopDailyPlanning[0]?.stay.hotels[0]?.name ?? "", /南武/);
  assert.match(chuanxiLoopDailyPlanning[6]?.stay.hotels[0]?.name ?? "", /止山下/);
  assert.equal(chuanxiLoopDailyPlanning[10]?.stay.noHotelNeeded, true);
  assert.equal(chuanxiLoopRooms[1], "一间三人间、一间双床");
  assert.equal(chuanxiLoopDepartures[2], "04:00");
  assert.match(chuanxiLoopSheetRemarks[1] ?? "", /亚朵酒店双流机场店/);

  const ids = chuanxiLoopRoutePoints.map((point) => point.id);
  assert.equal(new Set(ids).size, ids.length);
  const known = new Set(ids);
  for (const day of chuanxiLoopRouteDays) {
    for (const id of day.pointIds) assert.ok(known.has(id), `D${day.day} references unknown ${id}`);
    assert.ok((chuanxiLoopRoutedDayGeometry[day.day]?.length ?? 0) >= 1, `D${day.day} needs geometry`);
  }
  for (const id of ["genie", "yala", "siguniang"]) {
    assert.equal(chuanxiLoopRoutePoints.find((point) => point.id === id)?.kind, "peak");
  }
  const refs = new Set(chuanxiLoopRoadLabels.map((road) => road.ref));
  for (const expected of ["G4217", "G318", "甘白路", "亚丁路", "返沪航班"]) {
    assert.ok(refs.has(expected), `chuanxi map is missing ${expected}`);
  }
});

test("permit-bypass D3-D7 use their own hotel dates and states", () => {
  const text = (i: number) => `${aliPermitBypassRouteDays[i]?.overnight ?? ""} ${aliPermitBypassDailyPlanning[i]?.stay.hotels[0]?.strengths ?? ""} ${aliPermitBypassDailyPlanning[i]?.stay.bookingAdvice ?? ""}`;
  assert.equal(aliPermitBypassRouteDays[2]?.date, "09.28");
  assert.match(aliPermitBypassDailyPlanning[2]?.stay.hotels[0]?.name ?? "", /萨嘎强吉福/);
  assert.match(text(2), /09\.28/); assert.doesNotMatch(text(2), /09\.30 已锁|执行珠峰版/);
  for (const i of [3, 4]) {
    assert.match(aliPermitBypassRouteDays[i]?.overnight ?? "", /普兰塔尔庆/);
    assert.match(aliPermitBypassDailyPlanning[i]?.stay.hotels[0]?.name ?? "", /普兰塔尔庆/);
    assert.match(text(i), /09\.29–10\.01/); assert.doesNotMatch(text(i), /云端盛景/);
  }
  assert.match(aliPermitBypassDailyPlanning[4]?.stay.city ?? "", /连住/);
  assert.match(aliPermitBypassDailyPlanning[5]?.stay.hotels[0]?.name ?? "", /云朵酒店/);
  assert.match(text(5), /10\.01[\s\S]*尚未出单/); assert.doesNotMatch(text(5), /已锁/);
  assert.match(text(6), /10\.02 已锁/); assert.match(text(6), /改则康盛/); assert.doesNotMatch(text(6), /洞措住宿/);
  assert.match(aliPermitBypassRouteDays[7]?.overnight ?? "", /改则康盛/);
  assert.match(aliPermitBypassRouteDays[8]?.title ?? "", /改则.*色林措.*班戈/);
  assert.ok(aliPermitBypassRouteDays[8]?.pointIds.includes("dongco"));
});

test("permit-bypass prose uses Gerze and keeps Dongco pass-through", async () => {
  const [page, guide, overview] = await Promise.all([
    readFile(new URL("../src/pages/hike/travel/ali-grand-loop-ali-permit-2026.astro", import.meta.url), "utf8"),
    readFile(new URL("../src/components/travel/AliPermitBypassGuide.astro", import.meta.url), "utf8"),
    readFile(new URL("../src/components/travel/AliPermitBypassRouteOverview.astro", import.meta.url), "utf8")]);
  const meta = getTravelGuides("zh").find((x) => x.slug === "ali-grand-loop-ali-permit-2026"); assert.ok(meta);
  assert.match(guide, /10月3日：狮泉河 → 革吉 → 改则/);
  assert.match(guide, /10月4日：改则 → 洞措（只作路况观察）→ 尼玛 → 色林措 → 班戈/);
  assert.match(guide, /10月5日：班戈 → 纳木措 → 拉萨/); assert.match(guide, /改则康盛是北线开关/);
  assert.doesNotMatch(guide, /10月3日：狮泉河 → 洞措|洞措住宿是开关|G317 按洞措/);
  assert.match(meta.description, /G317 经改则、色林措、纳木措/); assert.ok(meta.route.includes("改则")); assert.equal(meta.route.includes("洞措"), false);
  assert.match(page, /const description = "[^"]*G317 经改则、色林措、纳木措/);
  assert.match(page, /const stops = .*"改则".*;/); assert.doesNotMatch(page, /const stops = .*"洞措".*;/);
  assert.match(guide, /const route = \[[^\]]*"班公湖", "改则", "色林措"/);
  assert.doesNotMatch(overview, /洞措乡乡镇住宿资料|nynct\.xizang\.gov\.cn\/xwzx\/xzsn\/202411\/t20241106_445729/);
  assert.match(aliPermitBypassRouteDays[8]?.supply ?? "", /洞措只做路况观察/); assert.ok(aliPermitBypassRouteDays[8]?.pointIds.includes("dongco"));
});

test("G317 summaries include Xiaojin without changing route data", async () => {
  const meta = getTravelGuides("zh").find((x) => x.slug === "ali-central-loop-nagqu-g317-chengdu-2026"); assert.ok(meta);
  assert.match(meta.description, /炉霍转 G227、G350，经道孚、丹巴、小金和汶川抄近成都/);
  const d = meta.route.indexOf("丹巴"), x = meta.route.indexOf("小金"), w = meta.route.indexOf("汶川");
  assert.ok(d >= 0 && x === d + 1 && w === x + 1);
  const guide = await readFile(new URL("../src/components/travel/NagquG317Guide.astro", import.meta.url), "utf8");
  assert.match(guide, /const route = .*"丹巴", "小金", "汶川".*;/);
  assert.equal(nagquG317RoutePoints.find((p) => p.id === "xiaojin")?.shortName, "小金");
  assert.ok(nagquG317DeadlineRouteDays[2]?.pointIds.includes("xiaojin"));
});
