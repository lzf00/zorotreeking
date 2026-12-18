/**
 * 站内搜索的两条新断言（第 118 轮）。
 *
 * 原来的探针只问"有结果吗"，于是这两件事它永远测不出来：
 *   a) 索引是旧的 —— 页面能打开、但搜不到（pagefind 在 build 之后被跳过就会这样）；
 *   b) 命中是死链 —— 索引里残留已删页面的 URL，用户点进去是 404。
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  assertIndexed,
  assertFreshHit,
  firstHeadline,
  assertTitleRank,
  dateDigits,
  deadResultLinks,
  newestDigestDate,
  hasSwappedMonthDay,
  summarizeSearchProbe,
} from "../scripts/check-search.mjs";

test("最新日报排第 1 名：通过", () => {
  assert.equal(assertFreshHit({ rank: 1 }).ok, true);
  assert.equal(assertFreshHit({ rank: 3 }).ok, true);
});

test("最新日报跌出前 3 名：失败，并说清第几名", () => {
  const bad = assertFreshHit({ rank: 7 });
  assert.equal(bad.ok, false);
  assert.match(bad.reason, /第 7 名/);
});

test("最新日报完全搜不到：失败", () => {
  const bad = assertFreshHit(null);
  assert.equal(bad.ok, false);
  assert.match(bad.reason, /没有出现在搜索结果/);
});

test("索引里的死链能被挑出来", () => {
  const alive = (url: string) => url !== "/ai/digest-2026-11-01/";
  assert.deepEqual(deadResultLinks(["/ai/digest-2026-11-21/", "/ai/digest-2026-11-01/"], alive), [
    "/ai/digest-2026-11-01/",
  ]);
});

test("从文件列表取最新日报日期，不把周报/随笔算进来", () => {
  assert.equal(newestDigestDate(["digest-2026-11-20.zh.mdx", "digest-2026-11-21.en.mdx"]), "2026-11-21");
  assert.equal(newestDigestDate(["weekly-2026-W46.zh.mdx", "hello-world.zh.mdx"]), null);
  assert.equal(newestDigestDate([]), null);
});

test("索引旧 / 命中死链都算「搜索坏了」（原来只看报错）", () => {
  const healthy = summarizeSearchProbe([{ query: "ETF", total: 10 }]);
  assert.equal(healthy.ok, true);

  const stale = summarizeSearchProbe([
    { query: "ETF", total: 10 },
    // 第 1216 轮：判据从"排第几"改成"在不在前 10"，所以用 15 名代表"没进索引窗口"
    { query: "AI 每日精选 · 2026-11-21（索引新鲜度）", total: 200, meta: true, freshness: { url: "/ai/digest-2026-11-21/", rank: 15 } },
  ]);
  assert.equal(stale.ok, false);
  assert.equal(stale.staleIndex.length, 1);

  const dead = summarizeSearchProbe([
    { query: "ETF", total: 10 },
    { query: "搜索结果活链接（抽查 2 条）", total: 2, meta: true, deadLinks: ["/gone/"] },
  ]);
  assert.equal(dead.ok, false);
  assert.deepEqual(dead.deadLinks, ["/gone/"]);
});

// 第 134 轮：聚合页（标签页/归档页）把 189 期标题全列出来，词频天然高于单篇，
// 用完整标题查询时单篇排到第 9 名是**正常的**，不能当成"索引没更新"。
test("排在聚合页后面但压过所有旧期，算新鲜", () => {
  const top = [
    "/tag/tonghuashun/",
    "/invest/digest/",
    "/tag/digest/",
    "/tag/auto/",
    "/invest/digest-2026-11-21/",
    "/invest/digest-2026-10-21/",
  ];
  const hit = assertFreshHit({ rank: 5, url: "/invest/digest-2026-11-21/", top });
  assert.equal(hit.ok, true, hit.reason ?? "");
});

test("最新一期反而排在旧期后面，仍然要红（这才是索引没更新）", () => {
  const top = ["/invest/digest/", "/invest/digest-2026-11-20/", "/invest/digest-2026-11-21/"];
  const hit = assertFreshHit({ rank: 3, url: "/invest/digest-2026-11-21/", top });
  assert.equal(hit.ok, false);
  assert.match(hit.reason, /旧期 \/invest\/digest-2026-11-20\//);
});

test("没有旧期压在前面就算新鲜（聚合页排前面是正常的）", () => {
  const hit = assertFreshHit({ rank: 9, url: "/invest/digest-2026-11-21/", top: ["/tag/auto/", "/invest/digest/"] });
  assert.equal(hit.ok, true, hit.reason ?? "");
});

// 第 232 轮：真实事故。`2026-11-30` 在 pagefind 里被拆成 2026/11/30，正文里数字多的页面
// 全都命中（实测 464 条），最新一期日报排在第 15 名 —— 索引是新的，红的是探针的取样深度。
test("新鲜度探针用「这一期自己的一条快讯」而不是日期（日期 token 会和旧期撞）", async () => {
  const { readFile } = await import("node:fs/promises");
  const probe = await readFile(new URL("../scripts/check-search.mjs", import.meta.url), "utf8");
  // 第 1216 轮真实事故：`2026-12-18` 与 `2026-09-18` 共享 2026/18，旧期正文更长，
  // 新期被压到第 2 名 → 日期探针红，但页面其实在索引里。
  assert.match(probe, /probeQuery\(page, probeText, 10\)/, "用内容探针，深度 10 足够");
  assert.match(probe, /const probeText = item\.headline \?\? item\.date;/, "有独特标题就用它");
  assert.match(probe, /assertIndexed\(row\.freshness\.rank\)/, "判据只看存在性");
  assert.doesNotMatch(probe, /probeQuery\(page, item\.date, 60\)/, "旧的日期深挖探针已移除");
});

test("完全没有命中仍然要红", () => {
  const hit = assertFreshHit({ rank: null, url: "/invest/digest-2026-11-21/", top: [] });
  assert.equal(hit.ok, false);
});

// 第 139 轮：标题探针降级为警告。真实事故：`投资资讯日报 · 2026-11-22` 零命中，
// 但同一页面查询 `2026-11-22` 排第 1 —— 索引是新的，红的是探针不是索引。
test("标题整句搜不到：只算警告，不算搜索坏了", () => {
  const verdict = assertTitleRank(null);
  assert.equal(verdict.ok, true);
  assert.match(verdict.warning ?? "", /分词噪声/);
});

test("标题能搜到但排在旧期后面：仍然要报出来", () => {
  const verdict = assertTitleRank({
    rank: 3,
    url: "/invest/digest-2026-11-22/",
    // 榜单第 3 位才是最新一期，前面压着一期 05-22：这才是"索引没更新"的形状
    top: ["/tag/digest/", "/invest/digest-2026-05-22/", "/invest/digest-2026-11-22/"],
  });
  assert.equal(verdict.ok, false);
  assert.match(verdict.warning ?? "", /旧期/);
});

test("标题警告不参与 ok 判定（日期探针才是硬指标）", () => {
  const summary = summarizeSearchProbe([
    { query: "2026-11-22（索引新鲜度）", total: 287, freshness: { url: "/invest/digest-2026-11-22/", rank: 1, top: ["/invest/digest-2026-11-22/"], titleRank: null } },
  ]);
  assert.equal(summary.ok, true);
  assert.equal(summary.staleIndex.length, 0);
  assert.equal(summary.titleWarnings.length, 1);
});

/**
 * 日期数字相同、顺序不同的「镜像期」不算旧期压新（第 1207 轮实测量出来）。
 *
 * pagefind 把 `2026-12-07` 和 `2026-07-12` 切成同一组 token {2026, 12, 07}，不保留顺序；
 * 用最新一期标题查询时，一年前的镜像日期旧期会因为页面更短（长度归一化）排到前面：
 * `/ai/digest-2026-07-12/` 11.58 分 vs `/ai/digest-2026-12-07/` 11.25 分（第 4 名）。
 * 这是分词事实，不是"索引没更新"，所以不能让它把门禁打红。
 */
test("镜像日期（2026-07-12 vs 2026-12-07）排在前面不算索引过期", () => {
  const ok = assertFreshHit({
    rank: 4,
    url: "/ai/digest-2026-12-07/",
    top: ["/ai/digest/", "/ai/digest-2026-07-12/", "/explore/", "/ai/digest-2026-12-07/"],
  });
  assert.equal(ok.ok, true, ok.reason ?? "");
});

test("日期确实不同的旧期压在前面，仍然判红", () => {
  const bad = assertFreshHit({
    rank: 4,
    url: "/ai/digest-2026-12-07/",
    top: ["/ai/digest/", "/ai/digest-2026-11-20/", "/explore/", "/ai/digest-2026-12-07/"],
  });
  assert.equal(bad.ok, false);
  assert.match(bad.reason, /旧期 \/ai\/digest-2026-11-20\//);
});

test("dateDigits 归一化：顺序无关，非日期 URL 返回 null", () => {
  assert.equal(dateDigits("/ai/digest-2026-07-12/"), dateDigits("/ai/digest-2026-12-07/"));
  assert.notEqual(dateDigits("/ai/digest-2026-11-20/"), dateDigits("/ai/digest-2026-12-07/"));
  assert.equal(dateDigits("/ai/digest/"), null);
});

test("月/日互换重号的旧期：不算「压在上面」（第 1211 轮实测误报）", () => {
  // 查 2026-12-09 时 /invest/digest-2026-09-22/ 第 11 名压在前面，但 09 是前者的日、后者的月
  assert.equal(hasSwappedMonthDay("/invest/digest-2026-12-09/", "/invest/digest-2026-09-22/"), true);
  assert.equal(hasSwappedMonthDay("/invest/digest-2026-12-07/", "/ai/digest-2026-07-12/"), true);
  // 同月不同日 / 同日不同月：pagefind 能区分，不豁免
  assert.equal(hasSwappedMonthDay("/invest/digest-2026-11-21/", "/invest/digest-2026-11-20/"), false);
  assert.equal(hasSwappedMonthDay("/invest/digest-2026-11-22/", "/invest/digest-2026-05-22/"), false);

  const verdict = assertFreshHit({
    rank: 11,
    url: "/invest/digest-2026-12-09/",
    top: ["/invest/digest/", "/archive/", "/invest/digest-2026-09-22/"],
  });
  assert.equal(verdict.ok, true, verdict.reason ?? "");
});

test("完全不相关的旧期压在前面：仍然失败", () => {
  const verdict = assertFreshHit({
    rank: 11,
    url: "/invest/digest-2026-12-09/",
    top: ["/invest/digest/", "/archive/", "/invest/digest-2025-03-04/"],
  });
  assert.equal(verdict.ok, false);
  assert.match(verdict.reason, /2025-03-04/);
});

// ── 第 1216 轮：新鲜度不再测"排序"，只测"进没进索引" ─────────────────────

test("assertIndexed：能搜到（哪怕排在旧期后面）就算索引是新的", () => {
  assert.equal(assertIndexed(1).ok, true);
  assert.equal(assertIndexed(2).ok, true, "12-18 被 09-18 压到第 2 名，但页面确实在索引里");
  assert.equal(assertIndexed(10).ok, true);
  assert.equal(assertIndexed(11).ok, false);
  assert.match(assertIndexed(11).reason, /第 11 名/);
  assert.equal(assertIndexed(null).ok, false, "索引没重跑时页面根本搜不到，必须红");
});

test("firstHeadline：取日报第一条快讯标题当内容探针", () => {
  const raw = [
    "---",
    'title: "投资资讯日报 · 2026-12-18"',
    "---",
    "",
    "## 一、今日要闻",
    "## <a href='https://x' target='_blank'>央行开展 5000 亿元逆回购操作</a>",
    "",
  ].join("\n");
  assert.equal(firstHeadline(raw), "央行开展 5000 亿元逆回购操作");
  assert.equal(firstHeadline("## 短"), null, "太短的标题没辨识度，要跳过");
  assert.equal(firstHeadline(""), null);
});
