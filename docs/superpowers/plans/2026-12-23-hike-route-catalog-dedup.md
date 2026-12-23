# 徒步旅行路线列表精确归组 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将 `/hike/` 的 8 张同等级路书卡改为 6 张主卡与 2 个关联入口，同时保留全部详情 URL、发布清单和既有消费者。

**Architecture:** `travelGuides` 仍是完整 8 条发布清单；新增显式 `relatedTo` 元数据和纯函数目录选择器，只让栏目页使用归组结果。卡片由单个整卡链接改为 `article + 主链接 + 关联链接区域`，筛选继续操作主卡并同时汇总关联数量，不改详情、sitemap、首页最近更新或地图数据。

**Tech Stack:** Astro、TypeScript、Node `node:test`、静态 dist、Python Playwright + 系统 Chrome。

---

### Task 1: 用 TDD 建立显式路书归组选择器

**Files:**
- Modify: `src/data/travel-guides.ts`
- Create: `tests/hike-catalog.test.ts`
- Read: `src/pages/sitemap.xml.ts:226-228`

- [ ] **Step 1: 保存未改代码时的 dist 基线**

Run:

```bash
npm run build
mkdir -p /tmp/hike-catalog-baseline
cp dist/index.html dist/sitemap.xml /tmp/hike-catalog-baseline/
for slug in \
  ali-grand-loop-lhasa-return-2026 \
  ali-grand-loop-ali-permit-2026 \
  ali-grand-loop-2026 \
  ali-grand-loop-lhasa-lanzhou-2026 \
  ali-central-loop-nagqu-chengdu-2026 \
  ali-central-loop-lhasa-lanzhou-2026 \
  ali-central-loop-nagqu-g317-chengdu-2026 \
  chuanxi-loop-chengdu-2026
do
  mkdir -p "/tmp/hike-catalog-baseline/hike/travel/$slug"
  cp "dist/hike/travel/$slug/index.html" "/tmp/hike-catalog-baseline/hike/travel/$slug/index.html"
done
```

Expected: build exit 0，基线包含首页、sitemap 和 8 个详情 HTML。不要删除或覆盖其它 `/tmp` 目录。

- [ ] **Step 2: 写归组选择器的失败测试**

Create `tests/hike-catalog.test.ts`：

```ts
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
```

- [ ] **Step 3: 运行测试并观察预期 RED**

Run:

```bash
node --import tsx --test tests/hike-catalog.test.ts
```

Expected: FAIL，错误指出 `buildTravelGuideCatalog` / `getTravelGuideCatalog` 尚未导出；此时不得先改页面让测试“看起来通过”。

- [ ] **Step 4: 实现最小元数据和纯函数选择器**

在 `TravelGuide` 类型末尾、`status` 字段后增加：

```ts
  relatedTo?: string;
  relatedLabel?: string;
  catalogLabel?: string;
```

在 `TravelGuideFilters` 后增加：

```ts
export type TravelCatalogItem = {
  guide: TravelGuide;
  related: TravelGuide[];
};
```

给 `ali-grand-loop-lhasa-return-2026` 增加：

```ts
    catalogLabel: "当前执行",
```

给 `ali-grand-loop-ali-permit-2026` 增加：

```ts
    relatedTo: "ali-grand-loop-lhasa-return-2026",
    relatedLabel: "定日不放行时的绕证备用",
```

给 `ali-grand-loop-2026` 增加：

```ts
    relatedTo: "ali-grand-loop-lhasa-return-2026",
    relatedLabel: "13 天原始版",
```

在现有 `getTravelGuides()` 后增加：

```ts
export function buildTravelGuideCatalog(
  guides: TravelGuide[],
  filters: TravelGuideFilters = {},
): TravelCatalogItem[] {
  const bySlug = new Map(guides.map((guide) => [guide.slug, guide]));

  for (const guide of guides) {
    if (!guide.relatedTo) {
      if (guide.relatedLabel) throw new Error(`${guide.slug} 主路书不能单独填写 relatedLabel`);
      continue;
    }
    if (guide.relatedTo === guide.slug) throw new Error(`${guide.slug} 不能关联自身`);
    if (!guide.relatedLabel) throw new Error(`${guide.slug} 缺少 relatedLabel`);
    const primary = bySlug.get(guide.relatedTo);
    if (!primary) throw new Error(`${guide.slug} 找不到主路书 ${guide.relatedTo}`);
    if (primary.relatedTo) throw new Error(`${guide.slug} 不支持多级关联`);
    if (primary.lang !== guide.lang) throw new Error(`${guide.slug} 与主路书语言不一致`);
    if (primary.destination !== guide.destination) throw new Error(`${guide.slug} 与主路书终点不一致`);
    if (primary.scope !== guide.scope) throw new Error(`${guide.slug} 与主路书行程范围不一致`);
  }

  return guides
    .filter((guide) => !guide.relatedTo)
    .filter((guide) => !filters.destination || guide.destination === filters.destination)
    .filter((guide) => !filters.scope || guide.scope === filters.scope)
    .map((guide) => ({
      guide,
      related: guides.filter((candidate) => candidate.relatedTo === guide.slug),
    }));
}

export function getTravelGuideCatalog(
  lang: "zh" | "en",
  filters: TravelGuideFilters = {},
): TravelCatalogItem[] {
  return buildTravelGuideCatalog(getTravelGuides(lang), filters);
}
```

关联顺序直接继承 `getTravelGuides()` 的日期倒序，因此为 2026-09-01 的绕证版在前、2026-08-04 的原版在后；不再写第二套排序规则。

- [ ] **Step 5: 运行选择器测试并观察 GREEN**

Run:

```bash
node --import tsx --test tests/hike-catalog.test.ts tests/hike-travel.test.ts
```

Expected: exit 0；`hike-catalog.test.ts` 5/5，既有完整清单、地图和详情契约不退化。

- [ ] **Step 6: 提交独立的数据层改动**

```bash
git add src/data/travel-guides.ts tests/hike-catalog.test.ts
git commit -m "feat: 明确拉萨取还路书的版本关系" -m "完整发布清单仍保留八份路书；显式关联让栏目可以收起历史版和备用版，而不靠标题或目的地猜测重复。"
```

### Task 2: 用 TDD 改为 6 张主卡和可访问的关联链接

**Files:**
- Modify: `src/pages/hike/index.astro`
- Modify: `tests/hike-travel.test.ts:90-108`
- Modify: `tests/hike-catalog.test.ts`

- [ ] **Step 1: 写页面结构的失败测试并更新旧结构断言**

在 `tests/hike-catalog.test.ts` 顶部增加：

```ts
import { readFile } from "node:fs/promises";
```

在文件末尾增加：

```ts
test("hike template renders catalog articles with separate primary and related links", async () => {
  const section = await readFile(new URL("../src/pages/hike/index.astro", import.meta.url), "utf8");
  assert.match(section, /getTravelGuideCatalog/);
  assert.match(section, /\{catalogItems\.map\(\(\{ guide, related \}, index\) =>/);
  assert.match(section, /<article[\s\S]*?data-route-card=\{guide\.slug\}/);
  assert.match(section, /class="route-card__main"/);
  assert.match(section, /data-related-count=\{related\.length\}/);
  assert.match(section, /class="route-card__related"/);
  assert.match(section, /href=\{item\.href\}/);
});
```

把 `tests/hike-travel.test.ts` 中旧的结构断言：

```ts
assert.match(section, /\{guides\.map\(\(guide, index\) =>/);
```

改为：

```ts
assert.match(section, /\{catalogItems\.map\(\(\{ guide, related \}, index\) =>/);
```

保留原有 8 个唯一 slug/href、`data-route-card={guide.slug}` 和不恢复 `decisionGuides` / 内嵌完整路书的断言。

- [ ] **Step 2: 运行测试并观察页面 RED**

Run:

```bash
node --import tsx --test tests/hike-catalog.test.ts tests/hike-travel.test.ts
```

Expected: 新增模板测试和修改后的旧结构断言失败，因为页面仍直接 `guides.map`，没有独立关联链接区域。

- [ ] **Step 3: 替换 frontmatter、卡片和筛选实现**

在 `src/pages/hike/index.astro` 中：

1. 把 `getTravelGuides` 导入改为 `getTravelGuideCatalog`。
2. 把 `const guides = getTravelGuides(lang);` 改为：

```ts
const catalogItems = getTravelGuideCatalog(lang);
const relatedCount = catalogItems.reduce((sum, item) => sum + item.related.length, 0);
```

3. 所有 `destinationFilters` 的 `guides` 改为 `catalogItems`；英雄区的 `guides.length + hikes.length` 改为 `catalogItems.reduce((sum, item) => sum + 1 + item.related.length, hikes.length)`，保持总数 9。
4. 初始结果文案改为：

```astro
<span class="text-sm text-[var(--text-tertiary)]" data-route-result-count aria-live="polite">
  {catalogItems.length} 条主路线 · {relatedCount} 份关联路书
</span>
```

5. 用以下结构替换现有 `guides.map` 整卡：

```astro
{catalogItems.map(({ guide, related }, index) => (
  <article
    class="route-card group"
    style={`--route-accent:${routeAccents[index % routeAccents.length]}`}
    data-route-card={guide.slug}
    data-route-destination={guide.destination}
    data-route-scope={guide.scope}
    data-related-count={related.length}
  >
    <a href={guide.href} class="route-card__main">
      <div class="route-card__top">
        <span>ROUTE {String(index + 1).padStart(2, "0")}</span>
        <span>{guide.catalogLabel ?? guide.scopeLabel}</span>
      </div>
      <h3>{guide.title}</h3>
      <p>{guide.description}</p>
      <div class="route-card__path" title={guide.route.join(" → ")}>{guide.route.join(" → ")}</div>
      <div class="route-card__meta">
        <span class="route-card__destination">终点 {guide.destinationLabel}</span>
        <span>{guide.season}</span>
        <span>{guide.days} 天</span>
        <span>约 {guide.distanceKm.toLocaleString()} km</span>
        <span>{guide.travelMode}</span>
      </div>
      <div class="route-card__action">
        <span>打开独立路书</span>
        <small>{travelStatusLabel[guide.status]} · 更新 {guide.updated.slice(5).replace("-", ".")}</small>
        <b aria-hidden="true">↗</b>
      </div>
    </a>
    {related.length > 0 && (
      <nav class="route-card__related" aria-label={`${guide.title}的关联路书`}>
        <span>关联路书</span>
        <ul>
          {related.map((item) => (
            <li><a href={item.href}>{item.relatedLabel} ↗</a></li>
          ))}
        </ul>
      </nav>
    )}
  </article>
))}
```

6. 用以下逻辑替换 `applyFilter()` 内部计数：

```ts
const applyFilter = (destination: string) => {
  let visibleCount = 0;
  let visibleRelated = 0;
  for (const card of cards) {
    const visible = destination === "all" || card.dataset.routeDestination === destination;
    card.hidden = !visible;
    if (visible) {
      visibleCount += 1;
      visibleRelated += Number(card.dataset.relatedCount ?? 0);
    }
  }
  for (const button of buttons) {
    button.setAttribute("aria-pressed", String(button.dataset.routeFilter === destination));
  }
  resultCount.textContent = `${visibleCount} 条主路线 · ${visibleRelated} 份关联路书`;
};
```

7. 保留 `.route-card` 的 article 外观，新增/调整以下 CSS；把旧 `.route-card > p` 改为 `.route-card__main > p`，把旧 `.route-card:focus-visible` 改为 `.route-card__main:focus-visible`：

```css
.route-card__main {
  display: flex;
  flex: 1;
  flex-direction: column;
  color: inherit;
}
.route-card__main:focus-visible { outline: 3px solid var(--route-accent); outline-offset: 4px; }
.route-card__related {
  margin-top: 1rem;
  border-top: 1px solid rgba(23, 32, 29, .14);
  padding-top: .85rem;
}
.route-card__related > span {
  color: #62685f;
  font: 600 .65rem/1.5 ui-monospace, SFMono-Regular, Menlo, monospace;
}
.route-card__related ul {
  display: flex;
  flex-wrap: wrap;
  gap: .25rem .9rem;
  margin: .35rem 0 0;
  padding: 0;
  list-style: none;
}
.route-card__related a {
  display: inline-flex;
  min-height: 44px;
  align-items: center;
  color: #315f45;
  font-size: .75rem;
  font-weight: 700;
  text-decoration: underline;
  text-underline-offset: .2em;
}
.route-card__related a:focus-visible { outline: 3px solid var(--route-accent); outline-offset: 3px; }
@media (max-width: 640px) {
  .route-card__related > span,
  .route-card__related a { font-size: 12px; line-height: 1.55; }
}
```

- [ ] **Step 4: 运行聚焦测试并观察 GREEN**

Run:

```bash
node --import tsx --test tests/hike-catalog.test.ts tests/hike-travel.test.ts
npm run check
```

Expected: 两个测试文件全部通过，Astro check 为 0 errors / 0 warnings / 0 hints。

- [ ] **Step 5: 提交独立页面改动**

```bash
git add src/pages/hike/index.astro tests/hike-catalog.test.ts tests/hike-travel.test.ts
git commit -m "refactor: 将拉萨取还版本收为一个路书入口" -m "栏目只把真正的当前版、备用版和历史版归组，其余五条路线保持独立；主链接和关联链接分离，避免嵌套锚点并保留全部 URL。"
```

### Task 3: 验证 dist 不变量与真实浏览器行为

**Files:**
- Verify: `dist/hike/index.html`
- Verify: `dist/index.html`
- Verify: `dist/sitemap.xml`
- Verify: `/tmp/hike-catalog-baseline/`
- Create outside repository: `/tmp/hike_catalog_browser.py`

- [ ] **Step 1: 构建并执行 dist 契约断言**

Run:

```bash
npm run build
node --input-type=module - <<'NODE'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const html = readFileSync('dist/hike/index.html', 'utf8');
const sitemap = readFileSync('dist/sitemap.xml', 'utf8');
const slugs = [
  'ali-grand-loop-lhasa-return-2026',
  'ali-grand-loop-ali-permit-2026',
  'ali-grand-loop-2026',
  'ali-grand-loop-lhasa-lanzhou-2026',
  'ali-central-loop-nagqu-chengdu-2026',
  'ali-central-loop-lhasa-lanzhou-2026',
  'ali-central-loop-nagqu-g317-chengdu-2026',
  'chuanxi-loop-chengdu-2026',
];
assert.equal((html.match(/<article\b[^>]*data-route-card=/g) ?? []).length, 6);
assert.equal((html.match(/class="route-card__main"/g) ?? []).length, 6);
assert.equal((html.match(/class="route-card__related"/g) ?? []).length, 1);
for (const slug of slugs) {
  assert.ok(html.includes(`href="/hike/travel/${slug}/"`), `栏目缺少 ${slug}`);
  assert.ok(sitemap.includes(`/hike/travel/${slug}/`), `sitemap 缺少 ${slug}`);
}
assert.doesNotMatch(html, /<a\b[^>]*>(?:(?!<\/?a\b)[\s\S])*<a\b/, '存在嵌套链接');
assert.ok(html.includes('6 条主路线 · 2 份关联路书'));
console.log('dist: 6 主卡 / 2 关联入口 / 8 sitemap URL / 无嵌套链接');
NODE
```

Expected: build exit 0，最后输出 `dist: 6 主卡 / 2 关联入口 / 8 sitemap URL / 无嵌套链接`。

- [ ] **Step 2: 对比首页、8 个详情和 sitemap 基线**

Run:

```bash
node --input-type=module - <<'NODE'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const files = ['index.html', 'sitemap.xml'];
const slugs = [
  'ali-grand-loop-lhasa-return-2026', 'ali-grand-loop-ali-permit-2026', 'ali-grand-loop-2026',
  'ali-grand-loop-lhasa-lanzhou-2026', 'ali-central-loop-nagqu-chengdu-2026',
  'ali-central-loop-lhasa-lanzhou-2026', 'ali-central-loop-nagqu-g317-chengdu-2026',
  'chuanxi-loop-chengdu-2026',
];
for (const slug of slugs) files.push(`hike/travel/${slug}/index.html`);
for (const file of files) {
  const before = readFileSync(`/tmp/hike-catalog-baseline/${file}`, 'utf8');
  const after = readFileSync(`dist/${file}`, 'utf8');
  assert.equal(after, before, `${file} 出现非预期变化`);
}
console.log(`baseline: ${files.length} 个非目标产物逐字节一致`);
NODE
```

Expected: 输出 `baseline: 10 个非目标产物逐字节一致`。若不同，先检查 Astro 自动生成内容是否由同期自动提交变化造成，再基于同一代码提交重建基线，不直接忽略差异。

- [ ] **Step 3: 启动本地 preview 并写真实浏览器断言**

用 managed background job 启动：

```bash
npm run preview -- --host 127.0.0.1 --port 4322
```

Create `/tmp/hike_catalog_browser.py`：

```python
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

base = os.environ.get("HIKE_BASE", "http://127.0.0.1:4322").rstrip("/")
artifacts = Path(os.environ.get("HIKE_ARTIFACTS", "/tmp/hike-catalog-browser"))
artifacts.mkdir(parents=True, exist_ok=True)
slugs = {
    "ali-grand-loop-lhasa-return-2026", "ali-grand-loop-ali-permit-2026", "ali-grand-loop-2026",
    "ali-grand-loop-lhasa-lanzhou-2026", "ali-central-loop-nagqu-chengdu-2026",
    "ali-central-loop-lhasa-lanzhou-2026", "ali-central-loop-nagqu-g317-chengdu-2026",
    "chuanxi-loop-chengdu-2026",
}
expected_filters = {
    "all": (6, 2), "lhasa": (1, 2), "lanzhou": (2, 0), "chengdu": (3, 0),
}
results = []
with sync_playwright() as p:
    browser = p.chromium.launch(
        executable_path="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        headless=True,
    )
    for name, width, height in [("desktop", 1280, 900), ("mobile", 390, 844)]:
        page = browser.new_page(viewport={"width": width, "height": height})
        errors = []
        page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)
        page.goto(f"{base}/hike/", wait_until="networkidle")
        assert page.locator("[data-route-card]").count() == 6
        assert page.locator("a.route-card__main").count() == 6
        assert page.locator(".route-card__related a").count() == 2
        hrefs = page.locator("[data-route-card] a").evaluate_all("els => els.map(a => new URL(a.href).pathname)")
        assert {f"/hike/travel/{slug}/" for slug in slugs}.issubset(set(hrefs))
        assert " ".join(page.locator("[data-route-result-count]").inner_text().split()) == "6 条主路线 · 2 份关联路书"
        for key, (cards, related) in expected_filters.items():
            page.locator(f"[data-route-filter='{key}']").click()
            assert page.locator("[data-route-card]:visible").count() == cards
            text = " ".join(page.locator("[data-route-result-count]").inner_text().split())
            assert text == f"{cards} 条主路线 · {related} 份关联路书", text
        page.locator("[data-route-filter='all']").click()
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
        assert not errors, errors
        page.screenshot(path=str(artifacts / f"hike-{name}.png"), full_page=True)
        results.append({"viewport": name, "cards": 6, "related": 2, "consoleErrors": errors})
        page.close()

    page = browser.new_page()
    page.goto(f"{base}/hike/", wait_until="networkidle")
    for selector, slug in [
        ("a.route-card__main", "ali-grand-loop-lhasa-return-2026"),
        (".route-card__related a", "ali-grand-loop-ali-permit-2026"),
    ]:
        link = page.locator(selector).first
        link.focus()
        assert page.evaluate("(element) => document.activeElement === element", link.element_handle())
        page.keyboard.press("Enter")
        page.wait_for_url(f"**/hike/travel/{slug}/")
        page.goto(f"{base}/hike/", wait_until="networkidle")
    page.close()

    context = browser.new_context(java_script_enabled=False)
    page = context.new_page()
    page.goto(f"{base}/hike/")
    assert page.locator("[data-route-card]:visible").count() == 6
    assert page.locator(".route-card__related a:visible").count() == 2
    context.close()
    browser.close()
print(json.dumps({"results": results, "keyboard": "primary and related links passed", "nojs": "8 links readable"}, ensure_ascii=False))
```

Run:

```bash
python /tmp/hike_catalog_browser.py
```

Expected: JSON 中桌面、手机均通过，键盘主/关联链接通过，no-JS 可读 8 个链接。保存实际输出到 `/tmp/hike-catalog-browser-result.json`。完成后用 `job_kill` 停止本步骤返回的 preview job id，不杀其它进程。

- [ ] **Step 4: 检查构建后的工作树**

Run:

```bash
git status --short
git diff --check
```

Expected: 除 Task 1/2 已提交内容外无生成文件漂移，`git diff --check` 无输出。

### Task 4: 独立审查、完整门禁、文档和生产验收

**Files:**
- Modify: `docs/operations.md`
- Modify: `docs/superpowers/specs/2026-12-23-hike-route-catalog-dedup-design.md:4`
- Review: `src/data/travel-guides.ts`
- Review: `src/pages/hike/index.astro`
- Review: `tests/hike-catalog.test.ts`
- Review: `tests/hike-travel.test.ts`

- [ ] **Step 1: 进行聚焦独立代码审查**

派发只读 subagent，使用以下完整任务：

```text
仓库 /Users/liuzf/Documents/Zoro_AI/zorotreeking。只读审查当前路线归组实现，不改文件、不跑完整 gate。
对照 docs/superpowers/specs/2026-12-23-hike-route-catalog-dedup-design.md，重点检查：
1) 是否只合并拉萨取还族，其余五条仍独立；2) travelGuides/sitemap/首页/site-knowledge 是否仍为完整 8 份；
3) buildTravelGuideCatalog 对缺失主路书、自关联、多级关联、语言/终点/scope 不一致是否会误放行；
4) article + 主链接 + 关联链接是否存在嵌套交互、筛选计数或 no-JS 回归；5) 测试是否可能假绿。
只返回有文件/行号证据的 Critical/Important；若无则明确 Ready。不要扩大到详情内容重构或视觉重做。
```

若有 Critical/Important，先为每个真实问题写失败测试，再做最小修复并重跑 Task 1–3；非证据性扩展建议不纳入本次范围。

- [ ] **Step 2: 运行最终完整门禁**

Run:

```bash
npm run gate
git diff --check
```

Expected: gate exit 0；测试、Astro check、build、链接、no-JS、页面重量等所有既有检查通过。不得通过提高页面重量预算或删除断言掩盖回归。

- [ ] **Step 3: 记录本地实现与验证事实**

在 `docs/operations.md` 顶部当前状态区域追加一段，保持实际测得数字，不提前写生产成功：

```md
## 徒步路线列表精确归组（2026-12-23）

- 栏目由 8 张同等级卡片改为 6 张主卡 + 2 个关联入口；只有拉萨取还当前版、绕证备用和 13 天原始版归组。
- `travelGuides`、详情 URL、sitemap、首页最近更新、站点知识和地图 dataset 仍是完整 8 份。
- 目的地主卡数为全部 6 / 拉萨 1 / 兰州 2 / 成都 3；关联数为 2 / 2 / 0 / 0。
- 本地 dist 的 10 个非目标产物与基线逐字节一致；桌面、390px、键盘和 no-JS 浏览器断言通过。
- 绕证正文/执行表冲突与 G317 摘要漏“小金”属于另立内容修正任务，本次未隐式改写。
```

把设计文档第 4 行状态改为：

```md
- 状态：方案 A 已实施并通过本地验证，待生产验收
```

- [ ] **Step 4: 提交文档**

```bash
git add docs/operations.md docs/superpowers/specs/2026-12-23-hike-route-catalog-dedup-design.md
git commit -m "docs: 记录徒步路线归组的验证边界" -m "保留本地 dist、浏览器和完整门禁证据，并明确生产结果必须以部署 SHA 和线上复测为准。"
```

- [ ] **Step 5: 推送并验收实际部署**

Run:

```bash
git fetch origin main
git rebase origin/main
git push origin main
```

Expected: pre-push 判为 full 并通过。随后：

1. 用公开 Actions HTML 或认证 `gh api` 找到包含本次提交的 Action，等待最终 `Success`；queued/running/cancelled 均不算成功。
2. 读取 `https://www.zorotreeking.online/deploy-meta.json`，确认生产 SHA 等于本次推送 SHA，或是 Git 历史中明确包含本次提交的后续自动 SHA。
3. 对生产运行同一浏览器脚本：

```bash
HIKE_BASE=https://www.zorotreeking.online \
HIKE_ARTIFACTS=/tmp/hike-catalog-production-browser \
python /tmp/hike_catalog_browser.py
```

4. 抓取生产 `/hike/` 和 `/sitemap.xml`，重跑 Task 3 Step 1 的 6 主卡、2 关联入口、8 URL 断言。
5. 若 Action 失败，记录具体失败步骤和回滚状态，不把旧生产版本当本次上线。

- [ ] **Step 6: 最终报告**

用中文报告：6/2/8 的实际结果、提交 SHA、Action、生产 SHA、测试与浏览器证据、保留的 URL/消费者，以及工具或测试问题。另列出仍未处理的绕证内容冲突和 G317“小金”摘要漂移，不把它们误报为本次已修复。
