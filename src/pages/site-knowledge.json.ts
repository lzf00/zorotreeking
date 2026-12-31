import { siteDateString } from "@/lib/site-date";
import { getCollection } from "astro:content";
import type { APIContext } from "astro";
import { getTravelGuides } from "@/data/travel-guides";

/**
 * 静态站点知识摘要（每次 build 生成）：给 AIChatWidget 后端拉去拼进 system prompt。
 *
 * 每个 section 抽最新 15 篇，字段：title / description / date / url。
 * 后端 `_load_site_knowledge()` 会 fetch 这个 JSON 后拼进 system prompt。
 *
 * 输出量：4 section × 15 篇 × ~200 字符 ≈ 12KB，塞进 8k tokens context 完全够。
 */

export async function GET(context: APIContext) {
  const [ai, invest, photo, hike] = await Promise.all([
    getCollection("ai", (p) => p.data.lang === "zh" && !p.data.draft),
    getCollection("invest", (p) => p.data.lang === "zh" && !p.data.draft),
    getCollection("photo", (p) => p.data.lang === "zh" && !p.data.draft),
    getCollection("hike", (p) => p.data.lang === "zh" && !p.data.draft),
  ]);

  const site = context.site?.toString().replace(/\/$/, "") || "https://www.zorotreeking.online";
  const travel = getTravelGuides("zh").map((guide) => ({
    title: guide.title,
    description: guide.description,
    date: guide.date,
    url: `${site}${guide.href}`,
    tags: ["旅行攻略", guide.location],
  }));

  const take = (arr: any[], section: string, N = 15) =>
    arr
      .sort((a, b) => b.data.date.getTime() - a.data.date.getTime())
      .slice(0, N)
      .map((p) => ({
        title: p.data.title,
        description: p.data.description ?? "",
        date: siteDateString(p.data.date),
        url: `${site}/${section}/${p.data.translationKey}`,
        tags: p.data.tags ?? [],
      }));

  // 第 197 轮：这行原来写 `new Date().toISOString()`，于是**每次构建**产物都不同 ——
  // 它让「构建产物只由内容决定」这个性质永远不成立（也让消费方永远无法缓存）。
  // 现在取「最新一条内容的日期」（站点时区零点），内容没变就不变。
  const newestDay = [...ai, ...invest, ...photo, ...hike]
    .map((entry) => siteDateString(entry.data.date))
    .sort()
    .at(-1);

  const payload = {
    schema_version: 1,
    content_date: newestDay ?? null,
    generated_at: newestDay ? `${newestDay}T00:00:00+08:00` : null,
    language: "zh-CN",
    // 内容不是站点代码，不能沿用代码仓库的 MIT 许可。
    license: {
      name: "All rights reserved",
      url: `${site}/terms/`,
      note: "转载文章请联系站长并保留原文链接；第三方内容权利归原权利人。",
    },
    site: {
      title: "ZoroTreeking",
      tagline: "在代码与山林之间，留一份缓慢的笔记。",
      description: "独立编辑型个人网站，包含 AI 学习、个人投资、摄影与徒步旅行四个板块；公开作品与方法，不提供私人履历。",
      url: site,
    },
    sections: {
      ai: { title: "AI 学习", desc: "AI 论文笔记、工具、思考", recent: take(ai, "ai") },
      invest: { title: "个人投资", desc: "A股 / 港股持仓、复盘、数据看板", recent: take(invest, "invest") },
      photo: { title: "摄影", desc: "镜头里的生活", recent: take(photo, "photo") },
      hike: { title: "徒步旅行", desc: "徒步路线、旅行攻略与沿途风景", recent: [...travel, ...take(hike, "hike")].slice(0, 15) },
    },
    other_pages: [
      { title: "关于这个站", url: `${site}/about` },
      { title: "留言板", url: `${site}/guestbook` },
      { title: "订阅", url: `${site}/subscribe` },
      { title: "投资看板", url: `${site}/invest` },
      { title: "ETF 三因子", url: `${site}/invest/etf` },
    ],
  };

  return new Response(JSON.stringify(payload, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
