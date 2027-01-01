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

import {
  ENTITIES,
  LEARN_PATHS,
  MIN_ENTITY_MENTIONS,
  TOPICS,
  classifyTopic,
  matchEntities,
  bandOf,
  scoreItem,
  scoreThresholds,
  selectPicks,
  choosePicksFrom,
  sourceCuts,
} from "./lib/ai-topics.ts";
import { canonicalUrl, RECENT_DIGEST_WINDOW } from "./lib/digest-freshness.ts";
import { buildAiEvents } from "./lib/ai-events.ts";
import type { SummaryKind } from "./digest-fetch.ts";
import type { FeedRecord } from "../src/lib/ai-feed-search.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const AI_DIR = path.join(ROOT, "src/content/ai");
const OUT = path.join(ROOT, "src/data/ai-index.json");
const ARCHIVE_OUT = path.join(ROOT, "src/data/ai-archive.json");
const EVENTS_OUT = path.join(ROOT, "src/data/ai-events.json");
const FEED_OUT = path.join(ROOT, "public/ai/feed-index.json");
const FEED_EN_OUT = path.join(ROOT, "public/ai/feed-index.en.json");
const PICKS_FALLBACK_DIGEST_WINDOW = 14;

export type IndexItem = {
  /** 跨精选、归档和收藏共用的 canonical 条目键 */
  id: string;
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
  /** 命中的话题线（实体）slug，可能为空 */
  e: string[];
  /** 英文标题（来自同日的 .en.mdx）。en 页面用它，绝不回退中文 */
  tEn?: string;
  /** 日报里已经存在的中英摘要；没有就保持缺省，绝不新生成 */
  summary?: string;
  summaryEn?: string;
  /** 来源明确给出的发布日期；未知时保持缺省，不能用收录日倒填 */
  publishedAt?: string;
  /** 来源明确给出的 IANA 时区 */
  sourceTimeZone?: string;
};

export type IndexTopic = {
  slug: string;
  zh: string;
  en: string;
  zhDesc: string;
  enDesc: string;
  count: number;
  /** 有英文标题的条数（/en/ 页面只渲染这些，卡片上要显示真实可读条数） */
  countEn: number;
  /** 最近 7 期里有多少条 */
  week: number;
  /** 最近 7 期里有英文标题的条数 */
  weekEn: number;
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
  meta: { digests: number; items: number; itemsEn: number; topics: number };
  topics: IndexTopic[];
  /** 本周「必读」：最近 N 期里两轴均分 ≥70 的条目，按分数倒序取前 6 */
  picks: IndexItem[];
  /** 话题线（实体）摘要，够格建页的才在列表里 */
  entities: { slug: string; zh: string; en: string; count: number; countEn: number; week: number }[];
  /**
   * 跨期重复出现的链接。**这不是热点，是诊断数据**：
   * 实测最高的 `lilianweng.github.io` 那篇出现 152 次，原因是博客源窗口开到 180 天、
   * 又只做当日去重，于是同一篇旧文天天被写进日报。页面不要渲染它；
   * 修复在 `scripts/lib/digest-freshness.ts`（最近 7 期去重 + 14 天时效门槛）。
   */
  repeats: IndexHot[];
  paths: { slug: string; zh: string; en: string; zhNote: string; enNote: string; steps: string[] }[];
};

export type ParsedDigestItem = {
  url: string;
  title: string;
  summary: string;
  summaryKind: SummaryKind;
  excerpt: string;
  publishedAt?: string;
  sourceTimeZone?: string;
};

function decodeHtmlAttribute(value: string): string {
  return value
    .replace(/&#10;/g, "\n")
    .replace(/&#13;/g, "\r")
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");
}

/** 从 mdx 正文里抽条目：标题行 + 元信息行（来源 tag 由文件名外的调用方给）。 */
export function parseDigestMdx(mdx: string): { date: string; items: ParsedDigestItem[] } {
  const date = /^date:\s*"?'?(\d{4}-\d{2}-\d{2})/m.exec(mdx)?.[1] ?? "";
  const items: ParsedDigestItem[] = [];
  const chunks = mdx.split(/\n## /).slice(1);
  for (const chunk of chunks) {
    const head = /^<a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(chunk.trimStart());
    if (!head) continue;
    const title = head[2].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    const body = chunk.split("\n").slice(1).join("\n");
    const evidence = /<div\s+hidden\s+data-summary-kind="(llm|source-excerpt|none)"\s+data-source-excerpt="([^"]*)"(?:\s+data-published-at="([^"]*)")?(?:\s+data-source-time-zone="([^"]*)")?\s*><\/div>/.exec(body);
    const rawSummary =
      body
        .split("\n")
        .find((line) => {
          const trimmed = line.trimStart();
          return line.trim() && !trimmed.startsWith("*") && !trimmed.startsWith("<") && !trimmed.startsWith("#");
        }) ?? "";
    // 老日报没有证据元数据；其正文是历史 LLM 摘要。新 fallback 必须显式标成 source-excerpt。
    const summaryKind = (evidence?.[1] as SummaryKind | undefined) ?? (rawSummary ? "llm" : "none");
    const summary = summaryKind === "source-excerpt" ? rawSummary.replace(/^原文摘录：/, "") : rawSummary;
    items.push({
      url: head[1],
      title,
      summary,
      summaryKind,
      excerpt: evidence ? decodeHtmlAttribute(evidence[2]) : "",
      ...(evidence?.[3] ? { publishedAt: decodeHtmlAttribute(evidence[3]) } : {}),
      ...(evidence?.[4] ? { sourceTimeZone: decodeHtmlAttribute(evidence[4]) } : {}),
    });
  }
  return { date, items };
}

/** 只有通过校验的 LLM 摘要可以影响分数、主题、实体和后续精选。 */
export function summaryForScoring(item: { summary: string; summaryKind?: SummaryKind }): string {
  return item.summaryKind === "llm" ? item.summary : "";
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

/** 中日韩统一表意文字：用来判断一个标题是不是真英文 */
const CJK = /[\u4e00-\u9fff]/;

export type AiIndexInput = { file: string; zh: string; en?: string };
export type AiIndexArtifacts = { index: string; archive: string; events: string; feed: string; feedEn: string };

/** 内容完全相同就保留原文件，避免无意义 mtime 变化与自动提交噪声。 */
export async function writeFileIfChanged(filePath: string, content: string): Promise<boolean> {
  const current = await readFile(filePath, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (current === content) return false;
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, content, "utf8");
  return true;
}

/** 纯生成器：不读时钟、不读目录、不写盘；相同文档集合的字节输出稳定。 */
export function buildAiIndexArtifacts(inputs: readonly AiIndexInput[]): AiIndexArtifacts {
  const files = [...inputs].sort((a, b) => a.file < b.file ? -1 : a.file > b.file ? 1 : 0);
  const digests: { date: string; items: IndexItem[] }[] = [];

  // 英文标题：en 页面不能出现中文标题（check:i18n-leaks 会红），
  // 所以同一天的 .en.mdx 按 canonicalUrl 建一张表；查不到就不给，页面会跳过。
  const enTitles = new Map<string, string>();
  const enSummaries = new Map<string, string>();
  for (const { en: raw = "" } of files) {
    if (!raw) continue;
    for (const item of parseDigestMdx(raw).items) {
      if (item.summary && !CJK.test(item.summary)) enSummaries.set(canonicalUrl(item.url), item.summary);
    }
    for (const chunk of raw.split(/\n## /).slice(1)) {
      const head = /^<a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(chunk.trimStart());
      if (!head) continue;
      const title = head[2].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
      // 只收真的是英文的标题：qbitai 的 .en.mdx 有一批「保留了原中文标题」的条目
      // （2026-12 实测 52 条），照收会让 /en/ 主题页、话题线页出现中文标题，
      // 而 check:i18n-leaks 只扫正文/4 个属性、还跳过 `#` 开头行，结构性抓不到。
      if (title && !CJK.test(title)) enTitles.set(canonicalUrl(head[1]), title);
    }
  }

  for (const { zh: raw } of files) {
    const { date, items } = parseDigestMdx(raw);
    if (!date) continue;
    digests.push({
      date,
      items: items.map((item) => {
        const source = guessSource(item.url, raw);
        const evidenceSummary = summaryForScoring(item);
        const scored = scoreItem({ source, title: item.title, summary: evidenceSummary });
        return {
          id: canonicalUrl(item.url),
          d: date,
          t: item.title,
          u: item.url,
          s: source,
          topic: classifyTopic(`${item.title} ${evidenceSummary}`),
          score: scored.score,
          band: "ref" as const, // 占位：下面按语料分位统一重新贴标签
          e: matchEntities(`${item.title} ${evidenceSummary}`),
          ...(item.summary ? { summary: item.summary } : {}),
          ...(enTitles.has(canonicalUrl(item.url)) ? { tEn: enTitles.get(canonicalUrl(item.url))! } : {}),
          ...(enSummaries.has(canonicalUrl(item.url)) ? { summaryEn: enSummaries.get(canonicalUrl(item.url))! } : {}),
          ...(item.publishedAt ? { publishedAt: item.publishedAt } : {}),
          ...(item.sourceTimeZone ? { sourceTimeZone: item.sourceTimeZone } : {}),
        } satisfies IndexItem;
      }),
    });
  }

  const all = digests.flatMap((digest) => digest.items);
  const eventsDocument = buildAiEvents(all);
  const events = `${JSON.stringify(eventsDocument, null, 2)}\n`;
  const latestDates = digests.map((digest) => digest.date).sort();
  const weekFrom = latestDates.at(-RECENT_DIGEST_WINDOW) ?? latestDates[0] ?? "";

  // 标签按语料自己的分数分布来贴（第 1216 轮）。旧口径是写死 70/55，结果"必读"
  // 变成来源白名单（arxiv 100% 必读、qbitai 0%），且占比随语料膨胀到 73.7%。
  // 现在用去重后的语料算分位 cut：必读≈10%、值得读≈30%，标签回到"排序"的本义。
  const uniqueByUrl = new Map<string, IndexItem>();
  for (const item of all) {
    const key = canonicalUrl(item.u);
    const seen = uniqueByUrl.get(key);
    if (!seen || item.score > seen.score) uniqueByUrl.set(key, item);
  }
  const dedupedItems = [...uniqueByUrl.values()];
  const globalCuts = scoreThresholds(dedupedItems.map((item) => item.score));
  const cutsBySource = sourceCuts(dedupedItems);
  for (const item of all) item.band = bandOf(item.score, cutsBySource.get(item.s) ?? globalCuts);

  // 去重：同一篇会被多期日报反复收进来（债条 #16：316 个 URL、最高 152 次），
  // 主题页/话题线页必须按 canonicalUrl 只留一条，否则会出现"连续 9 行同一篇"。
  // 计数也走去重后的口径，否则 /ai/ 卡片上的 N 条与列表页「共 N 条」对不上。
  const dedupe = (items: IndexItem[]): IndexItem[] => {
    const best = new Map<string, IndexItem>();
    for (const item of items) {
      const key = canonicalUrl(item.u);
      const prev = best.get(key);
      // 同一篇留"分最高、日期最新"的那次记录；分数相同再比日期
      if (!prev || item.score > prev.score || (item.score === prev.score && item.d > prev.d)) {
        best.set(key, item);
      }
    }
    // 新→旧
    return [...best.values()].sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0));
  };
  const dedupedTopics = new Map<string, IndexItem[]>(
    TOPICS.map((topic) => [topic.slug, dedupe(all.filter((item) => item.topic === topic.slug))]),
  );

  const topics: IndexTopic[] = TOPICS.map((topic) => {
    const items = dedupedTopics.get(topic.slug) ?? [];
    return {
      slug: topic.slug,
      zh: topic.zh,
      en: topic.en,
      zhDesc: topic.zhDesc,
      enDesc: topic.enDesc,
      count: items.length,
      // en 页面只渲染有英文标题的条目，卡片上显示总数会与列表页的「共 N 条」打架
      countEn: items.filter((item) => item.tEn).length,
      week: items.filter((item) => item.d >= weekFrom).length,
      weekEn: items.filter((item) => item.d >= weekFrom && item.tEn).length,
      latest: items.slice(0, 3),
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

  // 近期必读：优先「最近 7 期」。若其中必读候选不足 3 个来源，扩至 14 期，
  // 解决稀疏周只覆盖 arxiv/qbitai 的结构性盲区；不放宽分数或同源上限。
  const pickFrom = choosePicksFrom(all, weekFrom, latestDates.at(-PICKS_FALLBACK_DIGEST_WINDOW) ?? latestDates[0] ?? "");

  // 还要按 canonicalUrl 再合一次：跨期重复的同一篇论文会在 3 天里各出现一次
  // （见 repeats 的说明），留着就会出现"同一篇占满 3 个席位"。
  const byUrl = new Map<string, IndexItem>();
  for (const item of all.filter((entry) => entry.d >= pickFrom && entry.band === "must")) {
    const key = canonicalUrl(item.u);
    const existing = byUrl.get(key);
    if (!existing || item.score > existing.score || (item.score === existing.score && item.d > existing.d)) {
      byUrl.set(key, item);
    }
  }
  // 来源多样性：旧实现取分数前 6，实测 6/6 全是 arxiv。现在同源最多 2 条（见 selectPicks）。
  const picks = selectPicks(
    [...byUrl.values()].sort((a, b) => b.score - a.score || (a.d < b.d ? 1 : -1)),
    { limit: 6, maxPerSource: 2 },
  );

  // ── 归档层：主题页与话题线页要"全部条目"，单独一份文件，别把 ai-index.json 撑大 ──
  //
  // 必须按 canonicalUrl 去重：同一篇会被多期日报反复收进来（债条 #16 记的 316 个 URL、
  // 最高 152 次），不去重的话 /ai/entity/anthropic/ 394 行里只有 102 个唯一链接、
  // 会出现"连续 9 行同一篇"。picks 早就这么做了，归档层以前忘了。
  const topicItems: Record<string, IndexItem[]> = Object.fromEntries(dedupedTopics);
  const entityItems: Record<string, IndexItem[]> = {};
  for (const entity of ENTITIES) {
    const items = dedupe(all.filter((item) => item.e.includes(entity.slug)));
    // 太少的实体不建页：三两条撑不起一条"线"
    if (items.length >= MIN_ENTITY_MENTIONS) entityItems[entity.slug] = items;
  }

  const archive = {
    meta: {
      // 不写 generatedAt：全仓库没有读取方，写了只会让 1.4 MB 的入库文件每次
      // `npm run build` 都变成 dirty（下一个人的 git add -A 会带上它）。
      items: all.length,
      entities: Object.keys(entityItems).length,
      minEntityMentions: MIN_ENTITY_MENTIONS,
    },
    topicsMeta: TOPICS.map(({ slug, zh, en, zhDesc, enDesc }) => ({ slug, zh, en, zhDesc, enDesc })),
    entitiesMeta: ENTITIES.filter((entity) => entityItems[entity.slug])
      .map(({ slug, zh, en, zhNote, enNote }) => ({ slug, zh, en, zhNote, enNote })),
    topics: topicItems,
    entities: entityItems,
    // 周报必须先拿到近期每期原始观测，再按本周日期与 canonical 去重；不能复用上方归档代表记录。
    weeklyObservations: all.filter((entry) => entry.d >= weekFrom),
  };

  // 搜索只复用上面的 canonical 去重结果，不重新分类、不打分、不生成摘要。
  // 实体页沿用已有的 e 匹配结果限定范围；其它页面不依赖这个可选字段。
  const canonicalFeedItems = new Map<string, IndexItem>();
  for (const item of Object.values(topicItems).flat()) {
    const previous = canonicalFeedItems.get(item.id);
    if (!previous || item.score > previous.score || (item.score === previous.score && item.d > previous.d)) {
      canonicalFeedItems.set(item.id, item);
    }
  }
  const topicsById = new Map<string, string[]>();
  for (const [topic, items] of Object.entries(topicItems)) {
    for (const item of items) {
      const memberships = topicsById.get(item.id) ?? [];
      memberships.push(topic);
      topicsById.set(item.id, memberships);
    }
  }
  const entitiesById = new Map<string, string[]>();
  for (const [entity, items] of Object.entries(entityItems)) {
    for (const item of items) {
      const memberships = entitiesById.get(item.id) ?? [];
      memberships.push(entity);
      entitiesById.set(item.id, memberships);
    }
  }
  // 搜索保留真实摘要的有界摘录；完整正文仍在日报/归档，不把长摘要复制进首包索引。
  const searchExcerpt = (value: string) => value.length > 300 ? `${value.slice(0, 300).trimEnd()}…` : value;
  const feedItems = [...canonicalFeedItems.values()]
    .toSorted((a, b) => b.d.localeCompare(a.d) || b.score - a.score || a.id.localeCompare(b.id))
    .map((item): FeedRecord => {
      const entities = [...new Set([...(entitiesById.get(item.id) ?? []), ...item.e])].toSorted();
      return {
        id: item.id,
        title: item.t,
        ...(item.tEn ? { titleEn: item.tEn } : {}),
        url: item.u,
        source: item.s,
        date: item.d,
        topic: item.topic,
      topics: (topicsById.get(item.id) ?? [item.topic]).toSorted(),
      topicLabels: (topicsById.get(item.id) ?? [item.topic]).flatMap((slug) => {
        const topic = TOPICS.find((entry) => entry.slug === slug);
        return topic ? [topic.zh, topic.en] : [];
      }),
      score: item.score,
      band: item.band,
      digest: item.d,
      ...(item.summary ? { summary: searchExcerpt(item.summary) } : {}),
      ...(item.summaryEn ? { summaryEn: searchExcerpt(item.summaryEn) } : {}),
      ...(entities.length > 0 ? { entities } : {}),
      };
    });
  const feed = `${JSON.stringify({ version: 1, items: feedItems.map((item) => {
    const { summaryEn: _summaryEn, ...zhItem } = item;
    return zhItem;
  }) }, null, 2)}\n`;
  const feedEn = `${JSON.stringify({ version: 1, items: feedItems.map((item) => {
    const { summary: _summary, ...enItem } = item;
    return enItem;
  }) }, null, 2)}\n`;

  const index: AiIndex = {
    meta: {
      digests: digests.length,
      items: all.length,
      itemsEn: all.filter((item) => item.tEn).length,
      topics: TOPICS.length,
    },
    topics,
    picks,
    entities: ENTITIES.filter((entity) => (entityItems[entity.slug] ?? []).length > 0)
      .map((entity) => {
        const items = entityItems[entity.slug];
        return {
          slug: entity.slug,
          zh: entity.zh,
          en: entity.en,
          count: items.length,
          countEn: items.filter((item) => item.tEn).length,
          week: items.filter((item) => item.d >= weekFrom).length,
        };
      })
      .sort((a, b) => b.count - a.count),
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

  return {
    index: `${JSON.stringify(index, null, 2)}\n`,
    archive: `${JSON.stringify(archive)}\n`,
    events,
    feed,
    feedEn,
  };
}

async function main(): Promise<void> {
  const files = (await readdir(AI_DIR)).filter((file) => /^digest-.*\.zh\.mdx$/.test(file)).sort();
  const inputs = await Promise.all(files.map(async (file): Promise<AiIndexInput> => ({
    file,
    zh: await readFile(path.join(AI_DIR, file), "utf8"),
    en: await readFile(path.join(AI_DIR, file.replace(/\.zh\.mdx$/, ".en.mdx")), "utf8").catch(() => ""),
  })));
  const artifacts = buildAiIndexArtifacts(inputs);
  await mkdir(path.dirname(OUT), { recursive: true });
  await writeFileIfChanged(EVENTS_OUT, artifacts.events);
  await writeFileIfChanged(ARCHIVE_OUT, artifacts.archive);
  await writeFileIfChanged(OUT, artifacts.index);
  await writeFileIfChanged(FEED_OUT, artifacts.feed);
  await writeFileIfChanged(FEED_EN_OUT, artifacts.feedEn);

  const index = JSON.parse(artifacts.index) as AiIndex;
  const archive = JSON.parse(artifacts.archive) as { entities: Record<string, IndexItem[]> };
  const eventsDocument = JSON.parse(artifacts.events) as ReturnType<typeof buildAiEvents>;

  console.log(
    `[ai-index] ${index.meta.digests} 期 / ${index.meta.items} 条 → ${TOPICS.length} 个主题、${index.picks.length} 条近期必读、${index.repeats.length} 条跨期重复（诊断用）`,
  );
  console.log(
    `[ai-index] 归档层 ${index.meta.items} 条 → 话题线 ${Object.keys(archive.entities).length} 条（≥${MIN_ENTITY_MENTIONS} 次才建页）`,
  );
  console.log(`[ai-events] 最近 30 天保留 ${eventsDocument.meta.eventCount} 个多来源事件`);
  console.log(`[ai-index] 写入 ${path.relative(ROOT, OUT)}、${path.relative(ROOT, ARCHIVE_OUT)} 与 ${path.relative(ROOT, FEED_OUT)}`);
  for (const topic of index.topics) console.log(`  ${topic.zh.padEnd(7)} ${String(topic.count).padStart(5)} 条，本周 +${topic.week}`);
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
