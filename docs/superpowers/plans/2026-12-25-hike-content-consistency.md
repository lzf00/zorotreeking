# Hike Content Consistency Implementation Plan
> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
**Goal:** 修正绕证 D3–D7 订单住宿、共享表串文案、10.03 改则正文与 G317 小金摘要，且不改当前珠峰版行为、地图或 URL。
**Architecture:** 保留 `clonePlanning` 作为预约脚手架，显式覆盖绕证 D3–D7 的 route/stay 字段。继续共用一个 `AliLhasaReturnSheet`，仅增加可选 `footerItems` 与 `getWeather`，默认值保持珠峰版；绕证传入自己的 lead、footer 和空天气查询。每个内容单元先 RED 后 GREEN，最后检查全量测试、dist 与生产 HTML。
**Tech Stack:** Astro 7、TypeScript、Node 22 `node:test`、`assert/strict`、tsx、npm、静态 dist、Node fetch。
---
**范围/接口核对（已读源码确认）：** 仅改 `src/data/ali-permit-bypass-route.ts`、`src/components/travel/AliLhasaReturnSheet.astro`、`AliPermitBypassGuide.astro`、`AliPermitBypassRouteOverview.astro`、`NagquG317Guide.astro`、`src/data/travel-guides.ts`、`src/pages/hike/travel/ali-grand-loop-ali-permit-2026.astro`、`tests/hike-travel.test.ts`。`AliRouteDay.overnight` 是 string；`AliRouteDailyPlanning.stay` 含 `city/budget/bookingAdvice/hotels`；`AliRouteHotelOption` 含 `name/strengths/bookingUrl`；天气查询返回 `AliLhasaReturnWeatherDay | undefined`。不得改 `AliLhasaReturnGuide.astro`、`ali-lhasa-return-route.ts`、天气数据、G317 正式 route/几何、绕证几何、CSS、URL 或重定向。所有命令均在 `/Users/liuzf/Documents/Zoro_AI/zorotreeking-content-fixes` 执行。
### Task 1: D3–D7 数据与订单状态
**Files:** `tests/hike-travel.test.ts`; `src/data/ali-permit-bypass-route.ts:101-131,197-288`
- [ ] **Step 1: 先提交计划，再写失败测试**
```bash
git add docs/superpowers/plans/2026-12-25-hike-content-consistency.md && git commit -m "docs: plan hike content consistency fixes"
```
把下面完整测试追加到 `tests/hike-travel.test.ts`；现有 imports 已足够：
```ts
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
```
- [ ] **Step 2: RED**
Run: `node --import tsx --test --test-name-pattern="permit-bypass D3-D7" tests/hike-travel.test.ts`
Expected: FAIL，实际出现 09.30 萨嘎、云端盛景或 D6 已锁；D8/D9 守护断言应已通过。
- [ ] **Step 3: 最小实现**
D3 route `overnight` 改为 `"萨嘎强吉福酒店；已锁 09.28 一晚。"`；D4/D5 route `overnight` 分别改为 `"普兰塔尔庆大酒店；已锁 09.29–10.01 两晚，本晚为第一晚。"`、`"普兰塔尔庆大酒店连住，09.29–10.01 的第二晚。"`。D3 `stay` 覆盖为萨嘎强吉福 09.28，bookingAdvice 明确“与绕证行程一致，不按珠峰版取消”，保留现有同城备选 URL：
```ts
day3.stay = {
  ...day3.stay,
  city: "萨嘎县城",
  bookingAdvice: `${nationalDayHotelAdvice} 09.28 已锁萨嘎强吉福一晚，与绕证行程一致，不按珠峰版取消。`,
  hotels: [
    { ...day3.stay.hotels[0]!, name: "萨嘎强吉福酒店", strengths: "已锁 09.28 一晚。格桑街 172 号，是绕证版日喀则经拉孜西行的当晚住宿。" },
    { ...day3.stay.hotels[1]!, strengths: "仅作强吉福无法入住时的萨嘎同城备选。" },
  ],
};
```
在 `const day4` 前加入并在 D4/D5 分别调用 `setTaerqingStay(day4, "塔钦（巴嘎镇）")`、`setTaerqingStay(day5, "塔钦（巴嘎镇）连住")`：
```ts
const setTaerqingStay = (plan: AliRouteDailyPlanning, city: string) => {
  plan.stay = { ...plan.stay, city,
    bookingAdvice: `${nationalDayHotelAdvice} 去哪儿塔尔庆 09.29–10.01 已锁两晚，与绕证版塔钦连住日期一致，不按珠峰版取消。`,
    hotels: [
      { name: "普兰塔尔庆大酒店", strengths: "已锁 09.29–10.01 两晚普通标间，与绕证版塔钦连住一致。", bookingUrl: "https://m.ctrip.com/webapp/hotel/pulan21774" },
      { ...plan.stay.hotels[1]!, strengths: "塔尔庆无法入住时的供氧备选；订前确认停车、地暖和供氧时段。" },
    ] };
};
```
D6 `stay` 保留云朵及备选 URL，但整段替换为以下条件与状态；D6 状态扫描文本不得含“已锁”：
```ts
day6.stay = {
  ...day6.stay,
  city: "狮泉河镇",
  bookingAdvice: `${nationalDayHotelAdvice} 10.01 尚未出单，需补订并优先与 10.02 云朵同店；订前确认晚到保留房、停车和供氧。`,
  hotels: [
    { ...day6.stay.hotels[0]!, strengths: "10.01 尚未出单；优先补订云朵酒店，与 10.02 同店连住。" },
    { ...day6.stay.hotels[1]!, strengths: "10.01 云朵无法补订时的同城备选，先电话确认房态。" },
  ],
};
```
D7 primary 保持云朵 10.02 已锁，只把 bookingAdvice 改为：
```ts
day7.stay.bookingAdvice = `${nationalDayHotelAdvice} 本晚云朵酒店 10.02 已锁，与 10.01 同店连住；到店后复核改则康盛保留房和 10 月 5 日拉萨保留房。`;
```
D8–D12 的 `laterDays` 不动。
- [ ] **Step 4: GREEN、回归并提交**
Run: `node --import tsx --test --test-name-pattern="permit-bypass D3-D7|Shigatse permit-bypass" tests/hike-travel.test.ts`
Expected: PASS；地图引用、几何和狮泉河住宿旧断言均通过。
```bash
git add src/data/ali-permit-bypass-route.ts tests/hike-travel.test.ts && git commit -m "fix(hike): align permit-bypass hotel dates"
```
### Task 2: `footerItems`/天气窄参数化及绕证调用
**Files:** `tests/hike-travel.test.ts`; `src/components/travel/AliLhasaReturnSheet.astro:12-90,159-164`; `src/components/travel/AliPermitBypassGuide.astro:1-53`
- [ ] **Step 1: 写失败测试**
在现有 `Lhasa-return one-page sheet...` 测试中加入：
```ts
assert.match(sheet, /footerItems\?: \{ title: string; text: string \}\[\];/);
assert.match(sheet, /getWeather\?: \(date: string\) => AliLhasaReturnWeatherDay \| undefined;/);
assert.match(sheet, /getWeather = getAliLhasaReturnWeather/);
assert.match(sheet, /const weather = getWeather\(day\.date\)/);
assert.match(sheet, /\{footerItems\.map\(\(item\) =>/);
assert.match(sheet, /取消智行 09\.28 萨嘎强吉福/); assert.match(sheet, /09\.29 巴松约 5200/);
```
再追加绕证调用测试：
```ts
test("permit-bypass sheet injects copy and empty weather", async () => {
  const guide = await readFile(new URL("../src/components/travel/AliPermitBypassGuide.astro", import.meta.url), "utf8");
  assert.match(guide, /lead="这张表按绕证版行程/); assert.doesNotMatch(guide, /lead="[^"]*巴松/);
  assert.match(guide, /footerItems=\{footerItems\}/); assert.match(guide, /getWeather=\{getBypassWeather\}/);
  assert.match(guide, /const getBypassWeather = \(\) => undefined;/);
  assert.match(guide, /保留智行 09\.28 萨嘎强吉福和去哪儿塔尔庆 09\.29–10\.01/);
  assert.match(guide, /仅启用本版时退改我与乔木 09\.28、顺康 09\.29、萨嘎 09\.30、云端盛景 10\.01/);
  assert.match(guide, /10\.01 狮泉河需补订/); assert.match(guide, /10\.05–06 拉萨柏丽艾尚续订/);
});
```
- [ ] **Step 2: RED**
Run: `node --import tsx --test --test-name-pattern="Lhasa-return one-page sheet|permit-bypass sheet injects" tests/hike-travel.test.ts`
Expected: FAIL，缺少新 props 和绕证注入。
- [ ] **Step 3: 最小实现**
天气 import 增加 `type AliLhasaReturnWeatherDay`。Props 使用以下完整结构：
```ts
interface Props {
  days?: AliRouteDay[];
  planning?: AliRouteDailyPlanning[];
  kicker?: string;
  heading?: string;
  lead?: string;
  sheetTitle?: string;
  sheetMeta?: string;
  footerItems?: { title: string; text: string }[];
  getWeather?: (date: string) => AliLhasaReturnWeatherDay | undefined;
}
```
把现有四个表尾段落原文字移入以下 `defaultFooterItems`，destructure 增加 `footerItems = defaultFooterItems, getWeather = getAliLhasaReturnWeather`，第 67 行改为 `const weather = getWeather(day.date);`：
```ts
const defaultFooterItems = [
  { title: "出发前订单还差三件", text: "取消智行 09.28 萨嘎强吉福；取消去哪儿塔尔庆 09.29–10.01（10.01 已改住云端盛景）；续订 10.05–06 拉萨柏丽艾尚。" },
  { title: "白天天气", text: `先写白天最高。${aliLhasaReturnWeatherReviewedAt.replaceAll("-", ".")} 取值。羽绒留给巴松、塔钦早出和夜里。` },
  { title: "海拔", text: "过夜按酒店。珠峰、国王峰、冈仁波齐只远观。09.29 巴松约 5200 是睡眠最高点。" },
  { title: "红底", text: "10.01 / 10.02 是长途日。两名司机轮换，天黑不赶生路。" },
];
```
表尾改为：
```astro
<div class="rd-sheet-foot">
  {footerItems.map((item) => <p><b>{item.title}</b>{item.text}</p>)}
</div>
```
默认值必须保留“取消智行 09.28…/09.29 巴松约 5200…/10.01、10.02 红底”原文。绕证 frontmatter 增加：
```ts
const getBypassWeather = () => undefined;
const footerItems = [
  { title: "启用本版时的订单", text: "保留智行 09.28 萨嘎强吉福和去哪儿塔尔庆 09.29–10.01；仅启用本版时退改我与乔木 09.28、顺康 09.29、萨嘎 09.30、云端盛景 10.01，未启用不要操作。" },
  { title: "还需补订", text: "10.01 狮泉河需补订，优先与 10.02 云朵同店；10.02 云朵、10.03 改则、10.04 班戈保留，10.05–06 拉萨柏丽艾尚续订。" },
  { title: "白天天气", text: "绕证版住宿地与珠峰版不同，未另行核对前显示“出发前再核”，不要套用定日、巴松或塔钦天气。" },
  { title: "海拔与红底", text: "过夜按酒店。国王峰、冈仁波齐只远观；不去珠峰。10.01 / 10.02 两名司机轮换，天黑不赶生路。" },
];
```
给绕证 `<AliLhasaReturnSheet>` 增加 `lead="这张表按绕证版行程写每天路线、住宿、行程取舍和预约状态。天气未按绕证住宿地另核前先看“出发前再核”；羽绒留给塔钦早出和夜里。"`、`footerItems={footerItems}`、`getWeather={getBypassWeather}`。不改 script/style。
- [ ] **Step 4: GREEN、类型回归并提交**
Run: `node --import tsx --test --test-name-pattern="Lhasa-return one-page sheet|permit-bypass sheet injects" tests/hike-travel.test.ts && npm run check`
Expected: 两测试 PASS，Astro/TypeScript 零错误，当前珠峰版云端盛景、订单、天气断言不删且通过。
```bash
git add src/components/travel/AliLhasaReturnSheet.astro src/components/travel/AliPermitBypassGuide.astro tests/hike-travel.test.ts && git commit -m "fix(hike): isolate permit-bypass sheet content"
```
### Task 3: 10.03 改则正文、摘要与来源
**Files:** `tests/hike-travel.test.ts`; `AliPermitBypassGuide.astro`; `AliPermitBypassRouteOverview.astro`; `src/data/travel-guides.ts`; `src/pages/hike/travel/ali-grand-loop-ali-permit-2026.astro`
- [ ] **Step 1: 写失败测试并 RED**
追加测试并运行指定命令：
```ts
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
  assert.match(page, /const stops = .*"改则".*;/); assert.doesNotMatch(page, /const stops = .*"洞措".*;/);
  assert.doesNotMatch(overview, /洞措乡乡镇住宿资料|nynct\.xizang\.gov\.cn\/xwzx\/xzsn\/202411\/t20241106_445729/);
  assert.match(aliPermitBypassRouteDays[8]?.supply ?? "", /洞措只做路况观察/); assert.ok(aliPermitBypassRouteDays[8]?.pointIds.includes("dongco"));
});
```
Run: `node --import tsx --test --test-name-pattern="permit-bypass prose uses Gerze" tests/hike-travel.test.ts`
Expected: FAIL，旧的洞措住宿正文、摘要或来源仍存在；末尾 D9 数据断言应已通过。
- [ ] **Step 2: 最小实现**
`AliPermitBypassGuide.astro` 顶部 route 以“改则”替换“洞措”；lead 和第 60 行用“G317/北线按改则、班戈、拉萨三段”。第 65 行 article 的三个列表项精确改为 `10月3日：狮泉河 → 革吉 → 改则`、`10月4日：改则 → 洞措（只作路况观察）→ 尼玛 → 色林措 → 班戈`、`10月5日：班戈 → 纳木措 → 拉萨`，删除旧 400–580 km 句。第 72 行改为 `狮泉河到拉萨的 G317 段按已锁酒店走：10 月 3 日住改则康盛，10 月 4 日改则出发，洞措只作路况观察，经色林措住班戈，10 月 5 日从班戈看纳木措后回拉萨。`；第 77 行标题改为 `改则 → 色林措 → 班戈 → 纳木措 → 拉萨` 并写 10.04 班戈；第 85 行改为 `改则康盛是北线开关`，说明 10.03 已锁、不再赶洞措住宿、10.04 洞措仅观察且只到班戈。
`travel-guides.ts` 绕证 description 和页面 description 均改为 `G317 经改则、色林措、纳木措于 10 月 5 日回拉萨`；绕证索引 route 与页面 stops 均以“改则”替换“洞措”。从 `AliPermitBypassRouteOverview.astro` 仅删除 `nynct...t20241106_445729.html` 的“洞措乡乡镇住宿资料”对象，不添加替代来源，不动 10.04 `dongco` 节点或几何。
- [ ] **Step 3: GREEN 并提交**
Run: `node --import tsx --test --test-name-pattern="permit-bypass prose uses Gerze|permit-bypass D3-D7|Shigatse permit-bypass" tests/hike-travel.test.ts`
Expected: PASS。
```bash
git add src/components/travel/AliPermitBypassGuide.astro src/components/travel/AliPermitBypassRouteOverview.astro src/data/travel-guides.ts src/pages/hike/travel/ali-grand-loop-ali-permit-2026.astro tests/hike-travel.test.ts && git commit -m "fix(hike): align permit-bypass return with Gerze"
```
### Task 4: G317 小金摘要
**Files:** `tests/hike-travel.test.ts`; `src/data/travel-guides.ts:105-124`; `src/components/travel/NagquG317Guide.astro:5`
- [ ] **Step 1: 写失败测试并 RED**
```ts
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
```
Run: `node --import tsx --test --test-name-pattern="G317 summaries include Xiaojin" tests/hike-travel.test.ts`
Expected: FAIL 于索引/顶部摘要；正式 route 断言已通过。
- [ ] **Step 2: 实现、GREEN 并提交**
索引 description 精确写 `那曲沿 G317 经昌都、德格和甘孜，在炉霍转 G227、G350，经道孚、丹巴、小金和汶川抄近成都；只有 10 月 4 日清晨离开那曲，才可能 7 日抵沪。`；索引 route 与 `NagquG317Guide.astro` 顶部 route 都在丹巴、汶川间插入小金，其它 route/几何/结构化数据不动。
Run: `node --import tsx --test --test-name-pattern="G317 summaries include Xiaojin|Nagqu G317 deadline route" tests/hike-travel.test.ts`
Expected: PASS。
```bash
git add src/data/travel-guides.ts src/components/travel/NagquG317Guide.astro tests/hike-travel.test.ts && git commit -m "fix(hike): add Xiaojin to G317 summaries"
```
### Task 5: 全量回归、dist 与生产验收
- [ ] **Step 1: 全量测试、类型、构建**
```bash
npm test && npm run check && npm run build
```
Expected: 全部测试通过、Astro/TypeScript 零错误、Astro build 与 Pagefind 成功；当前珠峰版既有测试（云端盛景、订单、改则、班戈、天气）全绿。
- [ ] **Step 2: dist 内容验收**
```bash
node --input-type=module <<'NODE'
import assert from "node:assert/strict"; import { readFile } from "node:fs/promises";
const b = await readFile("dist/hike/travel/ali-grand-loop-ali-permit-2026/index.html", "utf8");
const c = await readFile("dist/hike/travel/ali-grand-loop-lhasa-return-2026/index.html", "utf8");
const h = await readFile("dist/hike/index.html", "utf8");
const g = await readFile("dist/hike/travel/ali-central-loop-nagqu-g317-chengdu-2026/index.html", "utf8");
const route = (s) => s.match(/<div class="rd-route"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? "";
assert.match(b, /10月3日：狮泉河 → 革吉 → 改则/); assert.match(b, /改则康盛是北线开关/);
assert.match(b, /普兰塔尔庆大酒店/); assert.match(b, /10\.01 尚未出单/); assert.match(b, /出发前再核/);
assert.match(b, /保留智行 09\.28 萨嘎强吉福/); assert.doesNotMatch(b, /取消智行 09\.28 萨嘎强吉福|洞措住宿是开关/);
assert.ok(route(b).includes("改则")); assert.equal(route(b).includes("洞措"), false);
assert.match(c, /取消智行 09\.28 萨嘎强吉福/); assert.match(c, /塔钦云端盛景/); assert.match(c, /09\.29 巴松约 5200/);
assert.match(c, /改则康盛/); assert.match(c, /纳木错富氧酒店/); assert.match(c, /白天8°C/); assert.match(c, /白天3°C/);
assert.match(h, /炉霍转 G227、G350，经道孚、丹巴、小金和汶川抄近成都/);
const r = route(g), d = r.indexOf("丹巴"), x = r.indexOf("小金"), w = r.indexOf("汶川"); assert.ok(d >= 0 && x > d && w > x);
console.log("dist hike content assertions passed");
NODE
```
Expected: 输出 `dist hike content assertions passed`，退出码 0。
- [ ] **Step 3: 范围和工作树检查**
Run: `git diff --check origin/main -- src tests && git diff --name-only origin/main -- src tests`
Expected: 无 whitespace 错误；仅出现本计划“范围”列出的 8 个生产/测试文件。再运行：
```bash
git diff --exit-code origin/main -- src/components/travel/AliLhasaReturnGuide.astro src/data/ali-lhasa-return-route.ts src/data/ali-lhasa-return-weather.ts src/data/ali-permit-bypass-road-geometry.ts src/data/nagqu-g317-chengdu-route.ts src/data/nagqu-g317-chengdu-road-geometry.ts src/pages/hike/travel/ali-central-loop-nagqu-g317-chengdu-2026.astro
```
Expected: 退出码 0、无输出；`AliLhasaReturnSheet.astro` diff 无 `<style>`/`<script>` hunk；`git status --short` 最终无输出。
- [ ] **Step 4: 正常发布完成后做生产验收**
Run: `npm run check:deploy-freshness -- --base=https://www.zorotreeking.online`
Expected: PASS，确认新部署已上线。随后执行：
```bash
node --input-type=module <<'NODE'
import assert from "node:assert/strict";
const base = "https://www.zorotreeking.online";
const get = async (p) => { const r = await fetch(new URL(p, base), { cache: "no-store" }); assert.equal(r.status, 200, p); return r.text(); };
const b = await get("/hike/travel/ali-grand-loop-ali-permit-2026/"), c = await get("/hike/travel/ali-grand-loop-lhasa-return-2026/");
const h = await get("/hike/"), g = await get("/hike/travel/ali-central-loop-nagqu-g317-chengdu-2026/");
assert.match(b, /10月3日：狮泉河 → 革吉 → 改则/); assert.match(b, /普兰塔尔庆大酒店/); assert.match(b, /10\.01 尚未出单/);
assert.match(b, /出发前再核/); assert.match(b, /仅启用本版时退改我与乔木 09\.28/); assert.doesNotMatch(b, /取消智行 09\.28 萨嘎强吉福|洞措住宿是开关/);
assert.match(c, /取消智行 09\.28 萨嘎强吉福/); assert.match(c, /塔钦云端盛景/); assert.match(c, /09\.29 巴松约 5200/); assert.match(c, /白天8°C/);
assert.match(h, /炉霍转 G227、G350，经道孚、丹巴、小金和汶川抄近成都/);
const route = g.match(/<div class="rd-route"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? "";
const d = route.indexOf("丹巴"), x = route.indexOf("小金"), w = route.indexOf("汶川"); assert.ok(d >= 0 && x > d && w > x);
console.log("production hike content assertions passed");
NODE
```
Expected: 输出 `production hike content assertions passed`，退出码 0；生产复核覆盖绕证日期、住宿、条件订单、天气回退、10.03 改则、当前珠峰回归、G317 索引和顶部小金。最终 `git status --short` 无输出，汇报测试数量、check/build、dist、部署新鲜度和生产断言结果。
