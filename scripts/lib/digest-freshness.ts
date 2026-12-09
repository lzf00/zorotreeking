/**
 * 日报的「跨期去重 + 时效门槛」（第 1212 轮）。
 *
 * 为什么需要它：`scripts/digest-fetch.ts` 每天只做**当日**去重，博客类源窗口开到
 * 180 天（`fetchLilLog(180, 1)`），于是同一个链接被反复写进不同期。实测 205 期里：
 *   - `lilianweng.github.io/posts/2026-07-04-harness/` 出现 **152 次**
 *   - `thegradient.pub/virtue-ethics-ai-alignment/` 95 次
 *   - `anthropic.com/news/hard-questions` 46 次、`announcements` 46 次
 * 316 个 URL 重复，说明「AI 每日精选」里每一天长得都差不多 —— 这对读者是噪声，
 * 对"学习板块"是致命的：看起来每天更新，其实没有新东西。
 *
 * 参考 AIHOT 的两条规则（docs/selection.md）：
 *   1. 「最近 7 期报过的不再出现」—— 我们实现为读最近 7 期 zh 日报里的 URL 建黑名单；
 *   2. 「发现时已发布超过 48 小时的资料按原文时间归档，不进今天」—— 我们放宽到 14 天，
 *      因为我们的博客源本身就是低频更新的，48 小时会直接把它们饿死。
 *
 * 这里只做纯函数（URL 规范化、过滤），读文件的部分放在 digest-fetch 里，
 * 这样规则可以单测，也不会把 fs 依赖带进页面构建。
 */

/** AIHOT 的 7 期规则：最近 N 期出现过的链接不再进新一期。 */
export const RECENT_DIGEST_WINDOW = 7;

/** 时效门槛：超过这么多天的条目不再当"今天的新东西"。 */
export const MAX_AGE_DAYS = 14;

/**
 * 规范化 URL，用于跨期比对：
 *   - 去掉 `utm_*` 等跟踪参数、锚点、末尾斜杠；
 *   - arXiv 的 abs/pdf/html 版本归一到 `/abs/<id>`；
 *   - Hugging Face 论文页去掉标题后缀，只留 `/papers/<id>`。
 */
export function canonicalUrl(input: string): string {
  if (!input) return "";
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return input.trim().replace(/[#/?].*$/, "").replace(/\/+$/, "");
  }
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_|ref|source|fbclid|gclid|spm)/i.test(key)) url.searchParams.delete(key);
  }

  const host = url.hostname.replace(/^www\./, "");
  let pathname = url.pathname.replace(/\/+$/, "");

  if (host === "arxiv.org") {
    const abs = /^\/(?:abs|pdf|html)\/(\d{4}\.\d{4,5})(?:v\d+)?/.exec(pathname);
    if (abs) return `https://arxiv.org/abs/${abs[1]}`;
  }
  if (host === "huggingface.co") {
    const paper = /^\/papers\/([^/]+)/.exec(pathname);
    if (paper) return `https://huggingface.co/papers/${paper[1]}`;
  }
  if (host === "openreview.net") {
    const id = url.searchParams.get("id");
    if (id) return `https://openreview.net/forum?id=${id}`;
  }

  pathname = pathname.replace(/\/index\.(html?|php)$/, "");
  const query = url.searchParams.toString();
  return `${url.protocol}//${host}${pathname}${query ? `?${query}` : ""}`;
}

export type FreshnessItem = { url: string; publishedAt?: string; source?: string };

export type DropReason = "duplicate" | "stale";

export type FreshnessResult<T extends FreshnessItem> = {
  kept: T[];
  dropped: { item: T; reason: DropReason }[];
};

/**
 * 过滤掉「最近 7 期出现过的」和「发布太久的」条目。
 *
 * @param items 本次抓到的条目（已经过当日去重）
 * @param options.recent 最近 N 期用过的 canonicalUrl 集合
 * @param options.today 今天（YYYY-MM-DD，北京时间）
 * @param options.maxAgeDays 时效门槛；不传则用 MAX_AGE_DAYS
 * @param options.skipAgeSources 不做时效判断的源（HF Daily / arXiv 本身就是当日更新）
 */
export function filterFresh<T extends FreshnessItem>(
  items: T[],
  options: {
    recent: Set<string>;
    today: string;
    maxAgeDays?: number;
    skipAgeSources?: string[];
    keepUrl?: (item: T) => boolean;
  },
): FreshnessResult<T> {
  const maxAge = options.maxAgeDays ?? MAX_AGE_DAYS;
  const skipAge = new Set(options.skipAgeSources ?? []);
  const todayTime = Date.parse(`${options.today}T00:00:00+08:00`);
  const kept: T[] = [];
  const dropped: { item: T; reason: DropReason }[] = [];
  const seen = new Set<string>();

  for (const item of items) {
    const key = canonicalUrl(item.url);
    if (options.keepUrl?.(item) === false) {
      dropped.push({ item, reason: "duplicate" });
      continue;
    }
    // 同一批内部也要去重：不同源可能给出同一个 URL（arxiv abs 与 pdf）
    if (seen.has(key)) {
      dropped.push({ item, reason: "duplicate" });
      continue;
    }
    if (options.recent.has(key)) {
      dropped.push({ item, reason: "duplicate" });
      continue;
    }
    if (!skipAge.has(item.source ?? "")) {
      const published = item.publishedAt ? Date.parse(item.publishedAt) : Number.NaN;
      if (Number.isFinite(published) && Number.isFinite(todayTime)) {
        const ageDays = (todayTime - published) / 86_400_000;
        if (ageDays > maxAge) {
          dropped.push({ item, reason: "stale" });
          continue;
        }
      }
    }
    seen.add(key);
    kept.push(item);
  }

  return { kept, dropped };
}

/**
 * 从 mdx 正文里抽条目 URL。只认条目标题行（`## <a href="...">`），
 * 不认 TL;DR 里出现的链接（那一块没有 `## ` 前缀）。
 */
export function itemUrlsFromMdx(mdx: string): string[] {
  const urls: string[] = [];
  for (const line of mdx.split("\n")) {
    if (!line.startsWith("## ")) continue;
    const match = /<a\s+href="([^"]+)"/.exec(line);
    if (match) urls.push(canonicalUrl(match[1]));
  }
  return urls;
}
