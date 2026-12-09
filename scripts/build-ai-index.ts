#!/usr/bin/env node
/**
 * 生成 AI 学习板块的索引（第 1212 轮）。参考 AIHOT 的「公开读取层」：
 * 页面不自己算东西，只读构建期算好的结果。
 *
 * 输入：src/content/ai/*.zh.mdx（205 期、3526 条）+ 对应的 .en.mdx（取英文标题）
 * 输出：src/data/ai-index.json
 *   - topics：9 个主题的条数、本周新增、最新 3 条
 *   - hot：跨期被反复提到的同一件事（AIHOT 的「事件」概念，按出现期数排）
 *   - paths：3 条学习路径（静态配置 + 每个主题的入口）
 *   - meta：期数、条数、生成时间
 *
 * 为什么放在构建期而不是页面里：3526 条的扫描 + 分类是确定性计算，放进页面会让
 * 每次构建都重算、还会把数据带进客户端包。JSON 只有几十 KB，页面直接读。
 */
import { readdir, readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { TOPICS, LEARN_PATHS, classifyTopic, scoreItem } from "./lib/ai-topics.ts";
import { canonicalUrl, RECENT_DIGEST_WINDOW } from "./lib/digest-freshness.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const AI_DIR = path.join(ROOT, "src/content/ai");
const OUT = path.join(ROOT, "src/data/ai-index.json");

export type IndexItem = {
  /** 期号日期 YYYY-MM-DD */
  d: string;
  /** 中文标题 */
  t: string;
  /** 原文链接 */
  u: string;
  /** 来源 slug（与日报 tag 一致） */
  s: string;
  /** 主题 */
  topic: string;
  /** 两轴平均分 */
  score: number;
  /** 档位 */
  band: "must" | "worth" | "ref";
};

export type IndexTopic = {
  slug: string;
  zh: string;
  en: string;
  zhDesc: string;
  enDesc: string;
  count: number;
  /** 最近 7 期里有多少条 */
  week: number;
  latest: IndexItem[];
};

export type IndexHot = {
  u: string;
  t: string;
  /** 出现过的期数 */
  count: number;
  /** 涉及来源数 */
  sources: string[];
  first: string;
  last: string;
};

export type AiIndex = {
  meta: { generatedAt: string; digests: number; items: number; topics: number };
  topics: IndexTopic[];
  /** 本周「必读」：最近 N 期里两轴均分 ≥70 的条目，按分数倒序取前 6 */
  picks: IndexItem[];
  /**
   * 跨期重复出现的链接。**这不是热点，是诊断数据**：
   * 实测最高的 `lilianweng.github.io` 那篇出现 152 次，原因是博客源窗口开到 180 天、
   * 又只做当日去重，于是同一篇旧文天天被写进日报。页面不要渲染它；
   * 修复在 `scripts/lib/digest-freshness.ts`（最近 7 期去重 + 14 天时效门槛）。
   */
  repeats: IndexHot[];
  paths: { slug: string; zh: string; en: string; zhNote: string; enNote: string; steps: string[] }[];
};

/** 从 mdx 正文里抽条目：标题行 + 元信息行（来源 tag 由文件名外的调用方给）。 */
export function parseDigestMdx(mdx: string): { date: string; items: { url: string; title: string; summary: string }[] } {
  const date = /^date:\s*"?'?(\d{4}-\d{2}-\d{2})/m.exec(mdx)?.[1] ?? "";
  const items: { url: string; title: string; summary: string }[] = [];
  const chunks = mdx.split(/\n## /).slice(1);
  for (const chunk of chunks) {
    const head = /^<a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(chunk.trimStart());
    if (!head) continue;
    const title = head[2].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    const body = chunk.split("\n").slice(1).join("\n");
    const summary =
      body
        .split("\n")
        .find((line) => line.trim() && !line.trimStart().startsWith("*") && !line.trimStart().startsWith("<")) ?? "";
    items.push({ url: head[1], title, summary });
  }
  return { date, items };
}

/** 从元信息行和链接里猜来源 slug：优先 HF 论文 / arXiv，其次域名。 */
export function guessSource(url: string, metaLine: string): string {
  const host = (() => {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch {
      return "";
    }
  })();
  if (/huggingface\.co\/papers/.test(url)) return "hf-daily";
  if (host === "arxiv.org") return "arxiv";
  if (host === "openai.com") return "openai-blog";
  if (host === "anthropic.com") return "anthropic";
  if (host === "deepmind.google") return "deepmind";
  if (host === "research.google" || host === "blog.google") return "google-research";
  if (host === "huggingface.co") return "hf-blog";
  if (host === "lilianweng.github.io") return "lillog";
  if (host === "thegradient.pub") return "thegradient";
  if (host === "qbitai.com") return "qbitai";
  if (/quantumbit|qbitai/i.test(metaLine)) return "qbitai";
  return "other";
}

async function main(): Promise<void> {
  const files = (await readdir(AI_DIR)).filter((file) => /^digest-.*\.zh\.mdx$/.test(file)).sort();
  const digests: { date: string; items: IndexItem[] }[] = [];

  for (const file of files) {
    const raw = await readFile(path.join(AI_DIR, file), "utf8");
    const { date, items } = parseDigestMdx(raw);
    if (!date) continue;
    digests.push({
      date,
      items: items.map((item) => {
        const source = guessSource(item.url, raw);
        const scored = scoreItem({ source, title: item.title, summary: item.summary });
        return {
          d: date,
          t: item.title,
          u: item.url,
          s: source,
          topic: classifyTopic(`${item.title} ${item.summary}`),
          score: scored.score,
          band: scored.band,
        } satisfies IndexItem;
      }),
    });
  }

  const all = digests.flatMap((digest) => digest.items);
  const latestDates = digests.map((digest) => digest.date).sort();
  const weekFrom = latestDates.at(-RECENT_DIGEST_WINDOW) ?? latestDates[0] ?? "";

  const topics: IndexTopic[] = TOPICS.map((topic) => {
    const items = all.filter((item) => item.topic === topic.slug);
    return {
      slug: topic.slug,
      zh: topic.zh,
      en: topic.en,
      zhDesc: topic.zhDesc,
      enDesc: topic.enDesc,
      count: items.length,
      week: items.filter((item) => item.d >= weekFrom).length,
      latest: items.slice(-3).reverse(),
    };
  });

  // 跨期聚簇：同一个 canonicalUrl 在不同期出现多次 = 同一件事被反复提到。
  // 这是 AIHOT「事件」概念在我们这种稳态日报里的最小可用版本（没有模型、没有综述）。
  const clusters = new Map<string, IndexHot & { seenDates: Set<string> }>();
  for (const digest of digests) {
    for (const item of digest.items) {
      const key = canonicalUrl(item.u);
      const existing = clusters.get(key);
      if (existing) {
        existing.seenDates.add(digest.date);
        existing.count = existing.seenDates.size;
        existing.last = digest.date;
        if (!existing.sources.includes(item.s)) existing.sources.push(item.s);
      } else {
        clusters.set(key, {
          u: item.u,
          t: item.t,
          count: 1,
          sources: [item.s],
          first: digest.date,
          last: digest.date,
          seenDates: new Set([digest.date]),
        });
      }
    }
  }
  const repeats = [...clusters.values()]
    .filter((cluster) => cluster.count >= 3)
    .sort((a, b) => b.count - a.count || b.sources.length - a.sources.length)
    .slice(0, 8)
    .map(({ seenDates: _seenDates, ...rest }) => rest);

  // 本周必读：只有「最近 7 期」且"两轴均分 ≥70"的才进，避免用老文章充数。
  // 还要按 canonicalUrl 再合一次：跨期重复的同一篇论文会在 3 天里各出现一次
  // （见 repeats 的说明），留着就会出现"同一篇占满 3 个席位"。
  const byUrl = new Map<string, IndexItem>();
  for (const item of all.filter((entry) => entry.d >= weekFrom && entry.band === "must")) {
    const key = canonicalUrl(item.u);
    const existing = byUrl.get(key);
    if (!existing || item.score > existing.score || (item.score === existing.score && item.d > existing.d)) {
      byUrl.set(key, item);
    }
  }
  const picks = [...byUrl.values()]
    .sort((a, b) => b.score - a.score || (a.d < b.d ? 1 : -1))
    .slice(0, 6);

  const index: AiIndex = {
    meta: {
      generatedAt: new Date().toISOString(),
      digests: digests.length,
      items: all.length,
      topics: TOPICS.length,
    },
    topics,
    picks,
    repeats,
    paths: LEARN_PATHS.map((path) => ({
      slug: path.slug,
      zh: path.zh,
      en: path.en,
      zhNote: path.zhNote,
      enNote: path.enNote,
      steps: [...path.steps],
    })),
  };

  await mkdir(path.dirname(OUT), { recursive: true });
  await writeFile(OUT, `${JSON.stringify(index, null, 2)}\n`, "utf8");

  console.log(
    `[ai-index] ${digests.length} 期 / ${all.length} 条 → ${TOPICS.length} 个主题、${picks.length} 条本周必读、${repeats.length} 条跨期重复（诊断用）`,
  );
  console.log(`[ai-index] 写入 ${path.relative(ROOT, OUT)}`);
  for (const topic of topics) console.log(`  ${topic.zh.padEnd(7)} ${String(topic.count).padStart(5)} 条，本周 +${topic.week}`);
}

const invokedDirectly = process.argv[1]
  ? new URL(`file://${path.resolve(process.argv[1])}`).href === import.meta.url
  : false;
if (invokedDirectly) {
  main().catch((error) => {
    console.error("[ai-index] fatal:", error);
    process.exit(1);
  });
}
