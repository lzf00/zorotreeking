/**
 * `src/data/ai-archive.json` 的类型入口（第 1213 轮）。
 *
 * 为什么不在页面里直接 `import json`：JSON 文件生成的是"精确对象类型"，
 * 页面用 `archive.topics[meta.slug]` 这种动态键去取时会报 ts(7053)
 * （No index signature），`astro check` 直接算错。这里集中标一次类型，
 * 页面只读这个导出，生成脚本改了字段也能在这一处被发现。
 */
import raw from "@/data/ai-archive.json";

export type ArchiveItem = {
  d: string;
  t: string;
  tEn?: string;
  u: string;
  s: string;
  topic: string;
  score: number;
  band: "must" | "worth" | "ref";
  e: string[];
};

export type TopicMeta = { slug: string; zh: string; en: string; zhDesc: string; enDesc: string };
export type EntityMeta = { slug: string; zh: string; en: string; zhNote: string; enNote: string };

export type AiArchive = {
  meta: { generatedAt: string; items: number; entities: number; minEntityMentions: number };
  topicsMeta: TopicMeta[];
  entitiesMeta: EntityMeta[];
  topics: Record<string, ArchiveItem[]>;
  entities: Record<string, ArchiveItem[]>;
};

export const aiArchive = raw as unknown as AiArchive;
