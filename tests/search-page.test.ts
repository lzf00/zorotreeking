/**
 * `/search/` 真页面（第 187 轮）。
 *
 * 事故：站内搜索只有浮层，`/search/` 直接 404（`docs/known-debt.md` 里挂着的一条），
 * 而且搜到的词没法分享 —— 结果全在 React state 里，刷新就没了。
 *
 * 这个测试守四件事：
 *   1. 页面存在且是 noindex（结果页对搜索引擎是薄内容）；
 *   2. 它不在 sitemap 的静态清单里（noindex 的页面出现在 sitemap 里会被 check:seo 判红，
 *      而那条规则正是第 112 轮加的）；
 *   3. 搜索岛支持页面模式和 `?q=` 深链；
 *   4. 深链里的关键词是唯一事实来源（输入时写回地址栏，可分享）。
 */
import assert from "node:assert/strict";
import { stripComments } from "./lib/source-text";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("/search/ 是真页面，且 noindex", async () => {
  const page = await read("src/pages/search.astro");
  assert.match(page, /<BaseLayout[^>]*noindex/, "结果页必须 noindex");
  assert.match(page, /<SearchBox lang="zh" \/>/, "页面模式由 SearchBox 渲染（SSR 外壳 + 原生交互）");
  assert.match(page, /<noscript>/, "没有 JS 时也要给出路（归档/日报索引）");
});

test("/search/ 不在 sitemap 的静态清单里", async () => {
  const sitemap = await read("src/lib/sitemap.ts");
  assert.doesNotMatch(stripComments(sitemap), /"\/search"/, "noindex 页面不能出现在 sitemap 里");
});

test("搜索支持页面模式和 ?q= 深链", async () => {
  const view = await read("src/lib/search-view.ts");
  const entry = await read("src/entrypoints/search.ts");
  assert.match(view, /export type SearchMode = "modal" \| "page"/);
  assert.match(entry, /params\.get\("q"\)/, "进来要读 ?q=");
  assert.match(entry, /history\.replaceState/, "输入要写回地址栏（可分享、可后退）");
  assert.match(view, /role="search"/, "页面模式用 landmark 而不是 modal 语义");
  assert.match(view, /copy\.more\(/, "浮层要能跳到真页面看全部结果");
  assert.match(view, /在搜索页查看全部/, "文案本身不能丢");
  // 空结果时容器里只剩输入框，焦点陷阱会把 Tab 绕回自己 —— 必须是 length < 2 就放行
  assert.match(entry, /focusable\.length < 2\) return/, "单元素时不能做焦点陷阱");
  // 页面模式那段 markup 里不许出现 aria-modal（那会让读屏把整页当对话框）
  const pageStart = view.indexOf("export function searchPageMarkup");
  const pageBlock = view.slice(pageStart, view.indexOf("/**", pageStart + 10) > 0 ? view.indexOf("export function searchModalMarkup") : pageStart + 1200);
  assert.doesNotMatch(pageBlock, /aria-modal/, "页面模式不是模态对话框，不该声明 aria-modal");
});

test("/en/search/ 存在、是英文界面、同样 noindex", async () => {
  const page = await read("src/pages/en/search.astro");
  assert.match(page, /<BaseLayout[\s\S]{0,160}noindex/);
  assert.match(page, /lang="en"/, "英文页要把 lang 传给搜索岛");

  const view = await read("src/lib/search-view.ts");
  assert.match(view, /export const COPY = \{/, "文案要按语言拆表");
  assert.match(view, /en: \{[\s\S]{0,400}Search posts, digests, notes/, "英文文案要有");
  // 只截到 en 对象结束（后面的类型定义里有中文注释，不算文案）
  const start = view.indexOf("  en: {");
  const end = view.indexOf("} as const;", start);
  const enBlock = view.slice(start, end);
  assert.doesNotMatch(enBlock, /[\u4e00-\u9fff]/, "英文文案里不许混中文");
});

test("浮层的语言跟页面走（英文页面不该弹中文浮层）", async () => {
  const entry = await read("src/entrypoints/search.ts");
  const view = await read("src/lib/search-view.ts");
  assert.match(entry, /document\.documentElement\.lang === "en"/, "按 <html lang> 判断");
  assert.match(entry, /searchModalMarkup\(lang\)/, "把语言传给渲染器");
  assert.match(view, /dialog: "站内搜索"/, "中文可读名");
  assert.match(view, /dialog: "Search this site"/, "英文可读名");
});

test("中英两版搜索页互链（check:lang-switch 要求成对）", async () => {
  const zh = await read("src/pages/search.astro");
  const en = await read("src/pages/en/search.astro");
  assert.match(zh, /href="\/en\/search\/"[^>]*>English</, "中文页要有 English 切换");
  assert.match(en, /href="\/search\/"[^>]*>中文</, "英文页要有 中文 切换");
});

test("「加载更多」不能把上一个查询的结果混进新查询（第 242 轮）", async () => {
  const entry = await read("src/entrypoints/search.ts");
  const start = entry.indexOf("async function loadMore");
  const end = entry.indexOf("function setActive");
  assert.ok(start > 0 && end > start, "找不到 loadMore");
  const block = entry.slice(start, end);

  // 事故：点「加载更多」（按钮要等几十上百毫秒）→ 用户改关键词 → 新结果先落地
  // → 旧的一批追加进来，页面出现两种查询的结果，状态栏却只报新的条数。
  assert.match(block, /const token = seq;/, "loadMore 要记住发起时的查询令牌");
  assert.match(block, /if \(token !== seq \|\| destroyed\) return;/, "令牌变了就必须丢弃这批结果");
  // 新查询开始时要清掉挂起标记，否则后续「加载更多」会被 pendingMore 永远挡住
  assert.match(entry, /loading = true;\s*pendingMore = false;/, "run() 开始时要重置 pendingMore");
});

test("页面版与浮层版的结果 id 不冲突（第 243 轮）", async () => {
  const { searchPageMarkup, searchModalMarkup, PAGE_RESULT_LIST_ID, RESULT_LIST_ID } = await import(
    "../src/lib/search-view"
  );
  const pageHtml = searchPageMarkup("zh");
  const modalHtml = searchModalMarkup("zh");

  // 事故：/search/ 页上按 / 会再挂一层浮层，两棵树的 listbox 与每条结果都同名。
  // 输入框的 aria-controls / aria-activedescendant 会按文档顺序解析到错误的那棵树。
  assert.match(pageHtml, new RegExp(`id="${PAGE_RESULT_LIST_ID}"`), "页面版要用自己的 listbox id");
  assert.match(modalHtml, new RegExp(`id="${RESULT_LIST_ID}"`), "浮层保留原来的 id");
  assert.doesNotMatch(pageHtml, new RegExp(`id="${RESULT_LIST_ID}"`), "页面不许占用浮层的 id");
  assert.doesNotMatch(modalHtml, /id="search-page-results"/, "浮层不许占用页面版的 id");
  assert.match(pageHtml, /aria-controls="search-page-results"/, "页面输入框要指向自己的 listbox");
  assert.match(modalHtml, /aria-controls="search-results"/, "浮层输入框要指向自己的 listbox");

  const ids = [...`${pageHtml}${modalHtml}`.matchAll(/id="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(new Set(ids).size, ids.length, `两棵树同时存在时 id 不能重复：${ids.join(", ")}`);
});

test("页面已有搜索框时，/ 与放大镜只聚焦它，不叠一层浮层", async () => {
  const launcher = await read("src/components/SearchLauncher.astro");
  assert.match(launcher, /function focusPageSearch\(\): boolean/, "要有「页面版优先」的聚焦函数");
  assert.match(launcher, /if \(focusPageSearch\(\)\) return;\s*\n\s*loadSearch\(true\);/, "斜杠键先尝试聚焦页面搜索框");
  assert.match(
    launcher,
    /__openSearch = \(\) => \{\s*\n\s*if \(focusPageSearch\(\)\) return;/,
    "放大镜/页脚入口同理",
  );
  // 焦点函数必须是真聚焦，不能只看存在
  assert.match(launcher, /input\.focus\(\)/, "聚焦页面输入框");
});
