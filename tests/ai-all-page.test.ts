import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { stripComments } from "./lib/source-text";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const pagePaths = ["src/pages/ai/all/[...page].astro", "src/pages/en/ai/all/[...page].astro"];

test("全部动态按 48 条静态分页，只把当前页交给列表", async () => {
  for (const path of pagePaths) {
    const source = await read(path);
    assert.match(source, /getAllAiItems/, `${path} 未使用 canonical 去重选择器`);
    assert.match(source, /paginate\(items,\s*\{\s*pageSize:\s*48\s*\}\)/, `${path} 不是 48 条分页`);
    assert.match(source, /<AiItemList[^>]*items=\{page\.data\}/, `${path} 必须只渲染当前页`);
    assert.match(source, /page\.currentPage/, `${path} 缺当前页码`);
    assert.match(source, /pagefindIgnore=\{pageNumber\s*>\s*1\}/, `${path} 后续页不应进入 Pagefind`);
    assert.match(source, /canonical/i, `${path} 描述未说明 canonical 去重口径`);
    assert.match(source, /items\.length/, `${path} 描述未使用去重后的总数`);
    assert.doesNotMatch(source, /<script|client:(?:load|idle|visible|only)/, `${path} 不得把归档交给浏览器筛选`);
  }
});

test("分页保留 prev/next 尾斜杠并只在对端页数足够时同页码互链", async () => {
  for (const path of pagePaths) {
    const source = await read(path);
    assert.match(source, /page\.url\.prev/, `${path} 缺上一页`);
    assert.match(source, /page\.url\.next/, `${path} 缺下一页`);
    assert.match(source, /rel="prev"/, `${path} 缺 rel=prev`);
    assert.match(source, /rel="next"/, `${path} 缺 rel=next`);
    assert.match(source, /href=\{`\$\{page\.url\.prev\}\/`\}/, `${path} 上一页缺尾斜杠`);
    assert.match(source, /href=\{`\$\{page\.url\.next\}\/`\}/, `${path} 下一页缺尾斜杠`);
    assert.match(source, /pageCount\(otherItems\.length,\s*48\)\s*>=\s*pageNumber/, `${path} 未校验对端同页码是否存在`);
    assert.match(source, /hasCounterpart/, `${path} 缺条件语言互链`);
  }
});

test("sitemap 与 i18n 注册所有已创建的 AI 静态路由", async () => {
  const [sitemap, i18n] = await Promise.all([read("src/lib/sitemap.ts"), read("src/i18n/ui.ts")]);
  for (const path of ["/ai/all", "/ai/topics", "/ai/starred", "/ai/agent", "/ai/about", "/ai/more"]) {
    assert.ok(sitemap.includes(`"${path}"`), `sitemap 缺 ${path}`);
    assert.ok(i18n.includes(`"${path}"`), `i18n 缺 ${path}`);
  }
  for (const path of ["/ai/agent", "/ai/about", "/ai/more"]) {
    await Promise.all([
      read(`src/pages${path}.astro`),
      read(`src/pages/en${path}.astro`),
    ]);
  }
});

test("sitemap 注册两种语言的全部分页并使用各语言最新条目日期", async () => {
  const source = await read("src/pages/sitemap.xml.ts");
  assert.match(source, /import\s*\{[^}]*getAllAiItems[^}]*\}\s*from\s*"@\/lib\/ai-archive"/);
  assert.match(source, /pagePaths\("\/ai\/all",\s*getAllAiItems\("zh"\)\.length,\s*48\)/);
  assert.match(source, /pagePaths\("\/en\/ai\/all",\s*getAllAiItems\("en"\)\.length,\s*48\)/);
  assert.match(source, /latestBySection[\s\S]*?"\/ai\/all"/, "中文全部动态首页缺 lastmod 来源");
  assert.match(source, /latestBySection[\s\S]*?"\/en\/ai\/all"/, "英文全部动态首页缺 lastmod 来源");
  assert.match(source, /pushAiAllPages[\s\S]*?newestOnPage[\s\S]*?lastmod/, "分页 lastmod 未取当页最新条目");
});

test("共享条目携带 canonical id 和收藏按钮，列表只做语言过滤与委托", async () => {
  const list = await read("src/components/AiItemList.astro");
  assert.match(list, /AiFeedTimeline/);
  assert.match(list, /const usable = items\.filter\(\(item\) => label\(item\)\.trim\(\)\.length > 0\)/);
  assert.doesNotMatch(stripComments(list), /localStorage/, "列表组件不得直接操作收藏存储");
  const item = await read("src/components/AiFeedItem.astro");
  assert.match(item, /data-id=\{item\.id\}/);
  assert.match(item, /data-ai-bookmark-slot/);
  assert.match(item, /<AiBookmarkButton lang=\{lang\} \/>/);
  assert.match(item, /href=\{item\.u\}/);
});
