/**
 * 首页首屏第一张精选卡必须是「人写的内容」（第 206 轮）。
 *
 * 线上实测的 bug：首屏第一张卡是 2026-11-18 的股票日报，而当天已有 11-25 的内容。
 * 注释写着"自动生成的日报/复盘不参与"，代码只排掉了 digest；market-recap 的 tag 是
 * `market-recap/wind/daily`，靠涨跌停表格天然最长，把首屏占了一周。
 *
 * 修法在 home-selection.ts（isAutoReport），这里守的是**构建产物**：单测证明不了线上那个
 * HTML 里第一张卡是谁，只有读 dist 才知道。
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { AUTO_HREF_PREFIXES, FEATURED_CARDS, featuredLinks, judgeFeatured } from "../scripts/check-home-featured.mjs";
import { AUTO_RULES } from "../src/lib/auto-content";

const read = (rel: string) => readFile(new URL(`../${rel}`, import.meta.url), "utf8");

const card = (href: string) => `<a href="${href}" class="group relative rounded-2xl p-6">x</a>`;
const page = (cards: string[], extra = "") =>
  `<main><h2 class="x">精选阅读</h2><div class="grid">${cards.join("")}</div>${extra}<h2>最近更新</h2><a href="/archive/">归档</a></main>`;

test("抽出精选卡链接，不把区块外的链接算进来", () => {
  const html = page([card("/note/"), card("/ai/digest-2026-11-25/"), card("/photo/x/")], "");
  assert.deepEqual(featuredLinks(html), ["/note/", "/ai/digest-2026-11-25/", "/photo/x/"]);
});

test("「最近更新」里的链接不会被当成精选卡", () => {
  const html = page([card("/note/"), card("/a/"), card("/b/")]);
  assert.equal(featuredLinks(html)?.length, FEATURED_CARDS);
});

test("找不到精选区 → 不返回空数组（那会被当成通过）", () => {
  assert.equal(featuredLinks("<main>没有这个区块</main>"), null);
  assert.deepEqual(judgeFeatured(null), ["首页里找不到「精选阅读」区块 —— 要么模板改了，要么构建产物不对"]);
});

test("第一张是自动生成的日报/复盘 → 报错", () => {
  for (const prefix of AUTO_HREF_PREFIXES) {
    const problems = judgeFeatured([`${prefix}2026-11-18/`, "/ai/digest-2026-11-25/", "/photo/x/"]);
    assert.equal(problems.length, 1, `${prefix} 应该被抓到`);
    assert.match(problems[0], /自动生成/);
  }
});

test("够 3 张卡、第一张是人写的 → 通过；不足 3 张 → 报错", () => {
  assert.deepEqual(judgeFeatured(["/note/", "/ai/digest-2026-11-25/", "/photo/baokemeng/"]), []);
  assert.equal(judgeFeatured(["/note/"]).length, 1);
});

test("weekly 是自动汇总，不能占据人写头条", () => {
  assert.equal(judgeFeatured(["/ai/weekly-2026-W46/", "/ai/digest-2026-11-25/", "/photo/x/"]).length, 1);
});

test("第二、三张是自动内容没问题（精选第 2 张本来就该是最新日报）", () => {
  assert.deepEqual(judgeFeatured(["/note/", "/ai/digest-2026-11-25/", "/invest/digest-2026-11-25/"]), []);
});

test("首页最近更新 feed 与人写原创计数分开，周报不能从信息流误删", async () => {
  const source = await read("src/pages/index.astro");
  assert.match(source, /const aiFeed = aiPosts\.filter\(p => !isDailyDigest\(p\)\);/, "最近更新候选必须继续包含周报");
  assert.match(source, /const aiOriginalCount = aiPosts\.filter\(p => contentKindOfPost\(p\.data\) === null\)\.length;/, "原创计数必须排除全部显式自动类别");
  assert.match(source, /count=\{aiOriginalCount\}/, "AI 卡不能继续拿非日报 feed 的数量冒充原创");

  const recentStart = source.indexOf("const latest = pickRecent([");
  const recentEnd = source.indexOf("], 6).map", recentStart);
  assert.ok(recentStart >= 0 && recentEnd > recentStart, "必须能定位最近更新输入");
  const recentInput = source.slice(recentStart, recentEnd);
  assert.match(recentInput, /\.\.\.aiFeed\.map/, "最近更新必须继续读取 aiFeed");
  assert.doesNotMatch(recentInput, /aiOriginalCount|aiOriginals/, "修原创计数不能收窄最近更新");
});

test("独立 dist 头条校验与产品路径规则保持同一份中文前缀口径", () => {
  const sourcePrefixes = AUTO_RULES.map((rule) => rule.prefix).filter((prefix) => !prefix.startsWith("/en/"));
  assert.deepEqual([...AUTO_HREF_PREFIXES].sort(), sourcePrefixes.sort(), "两层可以独立实现，但 URL 口径不能漂移");
});

test("AI 中英页共享显式分类，首页只保留紧凑编辑与日报入口", async () => {
  for (const rel of ["src/pages/ai/index.astro", "src/pages/en/ai/index.astro"]) {
    const source = await read(rel);
    assert.match(source, /@\/lib\/auto-content/, `${rel} 必须复用共享显式分类`);
    assert.doesNotMatch(source, /const isDigest =|const isWeekly =/, `${rel} 不应再维护一份分类谓词`);
    assert.match(source, /const weeklies = all\.filter\(\(p\) => isWeeklyPost\(p\.data\)\);/, `${rel} 缺少共享周报分类`);
    assert.match(source, /const digests = all\.filter\(\(p\) => isDigestPost\(p\.data\)\);/, `${rel} 缺少共享日报分类`);
    assert.match(source, /const posts = all\.filter\(\(p\) => contentKindOfPost\(p\.data\) === null\);/, `${rel} 原创池必须排除全部显式自动类别`);
    assert.match(source, /AiFeaturedPanel/, `${rel} 必须使用统一精选面板`);
    assert.match(source, /weeklyCount=\{weeklies\.length\}/, `${rel} 必须保留真实周报计数`);
    assert.match(source, /originalCount=\{posts\.length\}/, `${rel} 必须保留真实原创计数`);
    assert.doesNotMatch(source, /AiLearningPanel|PostCard|TagChip/, `${rel} 不应恢复旧长列表`);
  }
});

test("AI 首页日报最多三张，编辑精选保留一条周报与一条原创及周报入口", async () => {
  for (const rel of ["src/pages/ai/index.astro", "src/pages/en/ai/index.astro"]) {
    const source = await read(rel);
    assert.match(source, /const digestLinks = digests\.slice\(0, 3\)/, `${rel} 要限制为最新 3 期日报`);
    assert.match(source, /weeklies\.slice\(0, 1\)/, `${rel} 编辑精选只取一条周报`);
    assert.match(source, /posts\.slice\(0, 1\)/, `${rel} 编辑精选只取一条原创`);
  }
  const panel = await read("src/components/AiFeaturedPanel.astro");
  assert.match(panel, /pathWithLang\("\/tag\/weekly", lang\)/, "精选面板必须保留全部周报入口");
});

test("本地门禁里有它，且在 build 之后", async () => {
  const pkg = JSON.parse(await read("package.json"));
  assert.match(pkg.scripts["check:home-featured"] ?? "", /check-home-featured\.mjs/);
  const gate = pkg.scripts.gate;
  assert.ok(gate.includes("npm run check:home-featured"));
  assert.ok(gate.indexOf("npm run build") < gate.indexOf("check:home-featured"), "要读构建产物");
});
