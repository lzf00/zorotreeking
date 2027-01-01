/**
 * 每日 digest 抓取（多源聚合）：
 *   AI 方向：
 *     - Hugging Face Daily Papers（精选高质量，~6 篇）
 *     - arxiv cs.LG（最新机器学习论文，~5 篇）
 *   投资方向：
 *     - 同花顺 7×24（~6 条）
 *     - 东方财富 7×24（~6 条）
 *
 *   流程：
 *     1) 各源并行 fetch，单源失败不阻塞
 *     2) 按 URL 去重
 *     3) 豆包逐条摘要（串行 + 重试，避开 burst rate）
 *     4) 按源分组写入 MDX（默认 draft: false 直接发布）
 *
 *   本地：npx tsx scripts/digest-fetch.ts [ai|invest|both]
 *   CI：由 .github/workflows/daily-digest.yml 触发（cron 以该文件为准；GitHub 的 schedule
 *       在本仓库实测会延迟 5–7.5 小时，所以正文里不写死「几点更新」）
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  RECENT_DIGEST_WINDOW,
  filterFresh,
  itemUrlsFromMdx,
} from "./lib/digest-freshness.ts";

import { fetchHFDailyPapers, type Paper } from "./digest-sources/ai.ts";
import { fetchArxivRSS } from "./digest-sources/ai-arxiv.ts";
import {
  fetchOpenAIBlog,
  fetchLilLog,
  fetchTheGradient,
  fetchGoogleResearch,
  fetchDeepMind,
  fetchHFBlog,
} from "./digest-sources/ai-blogs.ts";
import { fetchAnthropicNews } from "./digest-sources/ai-anthropic.ts";
import { fetchQbitAI } from "./digest-sources/ai-qbitai.ts";
import { fetchTongHuaShunNews, type NewsItem } from "./digest-sources/invest.ts";
import { fetchEastmoneyNews } from "./digest-sources/invest-eastmoney.ts";
import { fetchYahooFinance } from "./digest-sources/invest-yahoo.ts";
import { summarizeToChinese, digestTLDR, type DigestTLDR } from "./lib/llm.ts";
import { looksLikeMetaCommentary } from "./backfill-digest-summaries.ts";
import { pickCoverFromLibrary } from "./lib/cover-picker.ts";
import {
  collectFromSources,
  diagnosticsReport,
  starvationReason,
  summaryHealth,
  type CollectResult,
  type SourceSpec,
} from "./lib/digest-collect.ts";
import {
  safeExternalUrl,
  sanitizeExternalTextForMdx,
} from "./lib/content-safety.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CONTENT_DIR = path.join(ROOT, "src", "content");

// Section 标题不带 emoji——详情页在 prose 里把它弱化为 uppercase 小字。
const SOURCE_LABEL: Record<string, string> = {
  "hf-daily": "Hugging Face Daily Papers",
  "hf-blog": "Hugging Face Blog",
  "arxiv": "arXiv cs.LG",
  "openai-blog": "OpenAI",
  "anthropic": "Anthropic News",
  "google-research": "Google Research",
  "deepmind": "Google DeepMind",
  "thegradient": "The Gradient",
  "lillog": "Lil'Log",
  "qbitai": "量子位",
  "10jqka": "同花顺 7×24",
  "eastmoney": "东方财富 7×24",
  "yahoo-finance": "Yahoo Finance",
};

function todayInBeijing(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
}

/**
 * 把 (source, url) 映射成稳定的 item slug，用于 feedback 按钮。
 * 优先用 URL 中的长数字 ID（arxiv/同花顺/东方财富/量子位 都有）；
 * 否则用 URL 最后一段路径；最后兜底用简单哈希。
 */
function itemSlug(source: string, url: string): string {
  const safe = (s: string) => s.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
  if (!url) return `${source}-unknown`;
  const numMatch = url.match(/(\d{6,})/);
  if (numMatch) return `${source}-${numMatch[1]}`;
  const arxivMatch = url.match(/arxiv\.org\/abs\/([\w.]+)/);
  if (arxivMatch) return `arxiv-${safe(arxivMatch[1])}`;
  const lastSeg = url.replace(/\/$/, "").split("/").pop() || "";
  if (lastSeg) return `${source}-${safe(lastSeg)}`;
  // 兜底
  let h = 0;
  for (let i = 0; i < url.length; i++) h = (h * 31 + url.charCodeAt(i)) | 0;
  return `${source}-${(h >>> 0).toString(36)}`;
}

/**
 * 把 TL;DR + tags 渲染成 MDX 顶部的浓缩区。无 TL;DR 时返回空数组。
 */
function renderTLDR(tldr: DigestTLDR | null): string[] {
  if (!tldr || !tldr.summary?.length) return [];
  const lines: string[] = [];
  lines.push('<div className="not-prose my-8 p-5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-900/40">');
  lines.push('  <div className="text-[11px] uppercase tracking-[0.16em] text-zinc-500 mb-3 font-mono">TL;DR · 30 秒看完今日</div>');
  lines.push('  <ul className="space-y-1.5 text-[15px] leading-relaxed text-zinc-700 dark:text-zinc-300 list-none p-0 m-0">');
  for (const s of tldr.summary) {
    lines.push(`    <li className="pl-4 relative before:content-[''] before:absolute before:left-0 before:top-[10px] before:w-1.5 before:h-1.5 before:rounded-full before:bg-amber-400">${escapeJsxText(s)}</li>`);
  }
  lines.push('  </ul>');
  if (tldr.tags?.length) {
    lines.push('  <div className="mt-4 flex flex-wrap gap-2">');
    for (const tag of tldr.tags) {
      lines.push(`    <span className="text-[12px] px-2 py-0.5 rounded-full bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300">${escapeJsxText(tag)}</span>`);
    }
    lines.push('  </div>');
  }
  lines.push('</div>');
  lines.push('');
  return lines;
}
function escapeJsxText(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/\{/g, "\\{").replace(/\}/g, "\\}").replace(/</g, "&lt;");
}

export type SummaryKind = "llm" | "source-excerpt" | "none";
export type SummaryResult = {
  text: string;
  ok: boolean;
  summaryKind: SummaryKind;
  /** 未经截断的来源 excerpt；展示文本可能只取前 300 字。 */
  excerpt: string;
  /** 是否真的调用了摘要模型，主动跳过不计入摘要失败率。 */
  attempted: boolean;
};

type Summarize = (source: string, options: { kind: "paper" | "news" }) => Promise<string>;

function noSummary(): { text: string; ok: false } {
  return { ok: false, text: "" };
}

function sourceExcerptFallback(fallback: string, attempted: boolean): SummaryResult {
  const excerpt = fallback.replace(/\s+/g, " ").trim();
  if (!excerpt) {
    return { ...noSummary(), summaryKind: "none", excerpt: fallback, attempted };
  }
  return {
    ok: false,
    text: `${excerpt.slice(0, 300)}${excerpt.length > 300 ? "…" : ""}`,
    summaryKind: "source-excerpt",
    excerpt: fallback,
    attempted,
  };
}

function normalizeEvidenceText(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

type NumericEvidence = { value: string; unit: string };

function canonicalNumericUnit(value: string): string {
  const unit = value.toLowerCase().replace(/\s+/g, " ").trim();
  const aliases: Record<string, string> = {
    "%": "percent", "％": "percent", percent: "percent", percentage: "percent", "百分比": "percent",
    pp: "pp", "percentage point": "pp", "percentage points": "pp", "百分点": "pp", "个百分点": "pp",
    x: "x", "×": "x", "倍": "x", "倍数": "x",
    gpu: "gpu", gpus: "gpu", tpu: "tpu", tpus: "tpu",
    count: "count", counts: "count", "计数": "count", "个": "count", "张": "count", "篇": "count",
    "次": "count", "种": "count", "款": "count", "台": "count", "座": "count", "组": "count", "名": "count", "位": "count",
    year: "year", years: "year", yr: "year", yrs: "year", "年": "year",
    month: "month", months: "month", "月": "month",
    day: "day", days: "day", "日": "day", "天": "day",
    week: "week", weeks: "week", wk: "week", wks: "week", "周": "week", "星期": "week",
    hour: "hour", hours: "hour", hr: "hour", hrs: "hour", "小时": "hour",
    minute: "minute", minutes: "minute", min: "minute", mins: "minute", "分钟": "minute",
    second: "second", seconds: "second", sec: "second", secs: "second", "秒": "second",
    thousand: "thousand", thousands: "thousand", "千": "thousand", "千行": "thousand",
    million: "million", millions: "million", "百万": "million", "百万行": "million",
    billion: "billion", billions: "billion", "十亿": "billion", "十亿行": "billion",
    "亿": "hundred-million",
    usd: "usd", "$": "usd", dollar: "usd", dollars: "usd", "美元": "usd",
    yuan: "yuan", cny: "yuan", rmb: "yuan", "¥": "yuan", "￥": "yuan", "元": "yuan",
    "€": "eur", eur: "eur", "£": "gbp", gbp: "gbp",
    "百万美元": "million-usd", "million dollar": "million-usd", "million dollars": "million-usd",
    "亿美元": "hundred-million-usd", "billion dollar": "billion-usd", "billion dollars": "billion-usd",
    "thousand dollar": "thousand-usd", "thousand dollars": "thousand-usd",
  };
  // 未识别单位必须原样保留，不能丢弃或擅自单数化后放行。
  return aliases[unit] ?? value.trim();
}

function numericEvidence(text: string): NumericEvidence[] {
  const evidence: NumericEvidence[] = [];
  const re = /([+-]?)([$€£¥￥])?\s*(\d[\d,]*(?:\.\d+)?|\.\d+)(?:\s*(?:张|个|篇|次|种|款|台|座|组|名|位)?\s*(percentage\s+points?|million\s+dollars?|billion\s+dollars?|thousand\s+dollars?|[\p{Script=Han}]+?(?=$|[^\p{Script=Han}]|[和与的])|pp\b|[a-zA-Z]+|%|％|×))?/giu;
  for (const match of text.matchAll(re)) {
    const value = `${match[1]}${match[3]}`.replace(/,/g, "");
    const currency = canonicalNumericUnit(match[2] ?? "");
    const numericUnit = canonicalNumericUnit(match[4] ?? "");
    const unit = currency && numericUnit
      ? numericUnit === currency || numericUnit.endsWith(`-${currency}`)
        ? numericUnit
        : `${numericUnit}-${currency}`
      : currency || numericUnit;
    evidence.push({ value, unit });
  }
  return evidence;
}

/** 摘要里的每个数字都要在来源出现；带单位时，数字+单位组合也必须一致。 */
function hasTraceableNumericEvidence(summary: string, source: string): boolean {
  const sourceEvidence = numericEvidence(source);
  return numericEvidence(summary).every((entry) => {
    const sameNumber = sourceEvidence.filter((candidate) => candidate.value === entry.value);
    if (sameNumber.length === 0) return false;
    return sameNumber.some((candidate) => entry.unit
      ? candidate.unit === entry.unit
      : !candidate.unit || candidate.unit === "count");
  });
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\r/g, "&#13;")
    .replace(/\n/g, "&#10;");
}

/** 把证据类型、原始 excerpt 和已知 provenance 留在 MDX，供索引构建隔离与透传。 */
export function renderDigestSummary(
  summary: Pick<SummaryResult, "text" | "summaryKind" | "excerpt">,
  provenance: { publishedAt?: string; sourceTimeZone?: string } = {},
): string[] {
  const publishedAt = provenance.publishedAt?.trim();
  const sourceTimeZone = provenance.sourceTimeZone?.trim();
  const provenanceAttributes = `${publishedAt ? ` data-published-at="${escapeHtmlAttribute(publishedAt)}"` : ""}${sourceTimeZone ? ` data-source-time-zone="${escapeHtmlAttribute(sourceTimeZone)}"` : ""}`;
  const lines = [
    `<div hidden data-summary-kind="${summary.summaryKind}" data-source-excerpt="${escapeHtmlAttribute(summary.excerpt)}"${provenanceAttributes}></div>`,
    "",
  ];
  if (summary.text.trim()) {
    const text = sanitizeExternalTextForMdx(summary.text);
    lines.push(summary.summaryKind === "source-excerpt" ? `原文摘录：${text}` : text, "");
  }
  return lines;
}

/** 返回 ok 标记：摘要失败率过高时不能出稿（见 lib/digest-collect.ts 的 summaryHealth）。 */
export async function summarizeSafe(
  text: string,
  kind: "paper" | "news",
  fallback: string = "",
  options: { title?: string; summarize?: Summarize } = {},
): Promise<SummaryResult> {
  const normalizedFallback = normalizeEvidenceText(fallback);
  const normalizedTitle = normalizeEvidenceText(options.title ?? "");
  if (!normalizedFallback || (normalizedTitle && normalizedFallback === normalizedTitle)) {
    return { ...noSummary(), summaryKind: "none", excerpt: fallback, attempted: false };
  }

  const summarize = options.summarize ?? summarizeToChinese;
  try {
    const out = (await summarize(text, { kind })).trim();
    if (!out || looksLikeMetaCommentary(out) || !hasTraceableNumericEvidence(out, `${text}\n${fallback}`)) {
      return sourceExcerptFallback(fallback, true);
    }
    return { text: out, ok: true, summaryKind: "llm", excerpt: fallback, attempted: true };
  } catch (e) {
    console.warn(`  [llm] summarize failed: ${(e as Error).message}`);
    return sourceExcerptFallback(fallback, true);
  }
}

/** 只有尝试过模型且没有任何可用原文回退，才属于真正的摘要失败。 */
export function summaryCountsAsFailure(
  summary: Pick<SummaryResult, "summaryKind" | "attempted">,
): boolean {
  return summary.attempted === true && summary.summaryKind === "none";
}

/** 日报对外只能说明实际使用的内容方式，不能把原文回退写成 AI 摘要。 */
export function summaryModeLabel(
  summaries: Array<Pick<SummaryResult, "summaryKind">>,
  llmLabel: "AI 摘要" | "AI 改写" = "AI 摘要",
): string {
  const hasLlm = summaries.some((summary) => summary.summaryKind === "llm");
  if (!hasLlm) return "原文摘录";
  const hasExcerpt = summaries.some((summary) => summary.summaryKind !== "llm");
  return hasExcerpt ? "AI 摘要与原文摘录" : llmLabel;
}

/** 摘要失败率过高就抛错，别把占位符文章发出去。 */
function assertSummaryHealth(stream: "ai" | "invest", failed: number, total: number): void {
  const health = summaryHealth(stream, failed, total);
  if (health.fatal) {
    const reason = health.reason ?? "摘要失败过多";
    console.error(`\n[digest] ✗ ${reason}`);
    throw new Error(reason);
  }
  if (failed > 0) console.warn(`  [digest] ${failed}/${total} 条摘要失败（未超阈值，继续）`);
}

export async function writeIfNew(filePath: string, content: string, force = false): Promise<boolean> {
  if (!force) {
    try {
      await fs.access(filePath);
      console.log(`  → already exists, skip: ${path.relative(ROOT, filePath)}`);
      return false;
    } catch {
      // not exists, write
    }
  }
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content, "utf8");
  console.log(`  ✓ ${force ? "overwrote" : "wrote"}: ${path.relative(ROOT, filePath)}`);
  return true;
}

// 多源收集 + 体检都在 lib/digest-collect.ts（可单测）。这里只负责把「源全挂」变成失败：
// 以前 0 条时只打一行日志就 return、退出码 0，于是停更三天没人知道。
/**
 * 读最近 N 期日报里已经用过的条目 URL（第 1212 轮）。
 *
 * AIHOT 的规则是「最近 7 期报过的不再出现」（docs/selection.md 第 7 条）。
 * 我们这边实测：`lilianweng.github.io` 那篇出现了 152 次、anthropic 的
 * `hard-questions` 46 次 —— 因为博客源窗口开到 180 天、又只做当日去重。
 * 读历史 mdx 建黑名单是最省的实现：不依赖数据库，也不改抓取源。
 */
async function recentDigestUrls(stream: "ai" | "invest", count = RECENT_DIGEST_WINDOW): Promise<Set<string>> {
  const dir = path.join(CONTENT_DIR, stream);
  const files = (await fs.readdir(dir).catch(() => [] as string[]))
    .filter((file) => /^digest-.*\.zh\.mdx$/.test(file))
    .sort()
    .reverse()
    .slice(0, count);
  const urls = new Set<string>();
  for (const file of files) {
    const raw = await fs.readFile(path.join(dir, file), "utf8");
    for (const url of itemUrlsFromMdx(raw)) urls.add(url);
  }
  return urls;
}

/**
 * 跨期去重 + 时效门槛，返回要写的条目；低于 MIN_ITEMS 时用「只是旧、不重复」的条目补齐，
 * 避免把日报饿成 1 条（那会让 check-digest-placeholders 的降级提示反复触发）。
 */
export function applyFreshness<T extends { url: string; publishedAt?: string; source?: string }>(
  items: T[],
  recent: Set<string>,
  today: string,
  skipAgeSources: string[],
  label: string,
): T[] {
  const { kept, dropped } = filterFresh(items, { recent, today, skipAgeSources });
  const duplicates = dropped.filter((entry) => entry.reason === "duplicate").length;
  const stale = dropped.length - duplicates;
  let selected = kept;
  if (selected.length < MIN_ITEMS) {
    const topUp = dropped
      .filter((entry) => entry.reason === "stale")
      .map((entry) => entry.item)
      .slice(0, MIN_ITEMS - selected.length);
    if (topUp.length > 0) {
      console.log(`  ${label}：新鲜条目只有 ${selected.length} 条，用 ${topUp.length} 条偏旧的补齐（不是重复稿）`);
      selected = [...selected, ...topUp];
    }
  }
  console.log(`  ${label}：跨期去重丢弃 ${duplicates} 条（最近 ${RECENT_DIGEST_WINDOW} 期已用）、过期 ${stale} 条，保留 ${selected.length} 条`);
  if (selected.length < MIN_ITEMS) {
    throw new Error(`${label} 去重与过期补位后仅 ${selected.length} 条，低于最少 ${MIN_ITEMS} 条，不出稿`);
  }
  return selected;
}

const MIN_ITEMS = 3;

async function collectOrFail<T extends { url?: string }>(
  stream: "ai" | "invest",
  sources: SourceSpec<T>[],
): Promise<T[]> {
  const result = await collectFromSources<T>(sources, (line) => console.log(line));
  await writeSourceReport(stream, result);
  const reason = starvationReason(stream, result, MIN_ITEMS);
  if (reason) {
    console.error(`\n[digest] ✗ ${reason}`);
    throw new Error(reason);
  }
  return result.items;
}

/** 把逐源体检写到 reports/digest-sources-*.json，失败时 workflow 会把它贴进 run 页面。 */
async function writeSourceReport<T>(stream: "ai" | "invest", result: CollectResult<T>): Promise<void> {
  const file = path.join(ROOT, "reports", `digest-sources-${stream}.json`);
  try {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, `${JSON.stringify({ ...diagnosticsReport(stream, result as CollectResult<unknown>, MIN_ITEMS), at: new Date().toISOString() }, null, 2)}\n`);
  } catch (error) {
    console.warn(`  [digest] 写逐源报告失败（不影响出稿）：${(error as Error).message}`);
  }
}

// ── AI ───────────────────────────────────────────────────────
async function buildAIDigest(date: string, options: { force?: boolean } = {}): Promise<void> {
  console.log("\n── AI digest ──");
  const papers = await collectOrFail<Paper>("ai", [
    { name: "Hugging Face Daily", fetch: () => fetchHFDailyPapers(date).catch(() => fetchHFDailyPapers()), limit: 5 },
    { name: "arxiv cs.LG",        fetch: () => fetchArxivRSS("cs.LG", 3), limit: 3 },
    { name: "OpenAI Blog",        fetch: () => fetchOpenAIBlog(14, 2),    limit: 2 },
    { name: "Anthropic News",     fetch: () => fetchAnthropicNews(2),     limit: 2 },
    { name: "Google Research",    fetch: () => fetchGoogleResearch(30, 2), limit: 2 },
    { name: "DeepMind",           fetch: () => fetchDeepMind(45, 2),      limit: 2 },
    { name: "Hugging Face Blog",  fetch: () => fetchHFBlog(14, 2),        limit: 2 },
    { name: "The Gradient",       fetch: () => fetchTheGradient(180, 1),  limit: 1 },
    { name: "Lil'Log",            fetch: () => fetchLilLog(180, 1),       limit: 1 },
    { name: "量子位",              fetch: () => fetchQbitAI(3),            limit: 3 },
  ]);
  const aiRecent = await recentDigestUrls("ai");
  // HF Daily / arXiv 本身就是当日榜，不做 14 天时效判断（否则周五到周一容易空）
  const freshPapers = applyFreshness(papers, aiRecent, date, ["hf-daily", "arxiv"], "AI 新鲜度");
  console.log(`  total ${freshPapers.length} papers after dedupe, summarizing...`);

  const summaries: (Paper & { zhSummary: string; summaryKind: SummaryKind; excerpt: string })[] = [];
  let summaryFailures = 0;
  for (let i = 0; i < freshPapers.length; i++) {
    const p = freshPapers[i];
    console.log(`  [${i + 1}/${papers.length}] (${p.source}) ${p.title.slice(0, 60)}`);
    const summary = await summarizeSafe(
      `Title: ${p.title}\n\nAbstract:\n${p.abstract}`,
      "paper",
      p.abstract,
      { title: p.title },
    );
    if (summaryCountsAsFailure(summary)) summaryFailures += 1;
    summaries.push({
      ...p,
      zhSummary: summary.text,
      summaryKind: summary.summaryKind,
      excerpt: summary.excerpt,
    });
    if (i < freshPapers.length - 1) await new Promise((r) => setTimeout(r, 500));
  }
  assertSummaryHealth("ai", summaryFailures, summaries.length);

  const grouped: Record<string, (Paper & { zhSummary: string; summaryKind: SummaryKind; excerpt: string })[]> = {};
  for (const s of summaries) {
    (grouped[s.source] ??= []).push(s);
  }

  // tag 主题化：digest + auto 保留，按 source 自动派生具体主题 tag。
  // 老的 [digest, auto, ai-papers] 三个固定 tag 检索没价值。
  const sourceTagMap: Record<string, string> = {
    "hf-daily": "hf-papers",
    "hf-blog": "hf-blog",
    "arxiv": "arxiv",
    "openai-blog": "openai",
    "anthropic": "anthropic",
    "google-research": "google-research",
    "deepmind": "deepmind",
    "thegradient": "the-gradient",
    "lillog": "lil-log",
    "qbitai": "qbitai",
  };
  const themeTags = Array.from(new Set(
    Object.keys(grouped).map((k) => sourceTagMap[k] ?? k).filter(Boolean),
  ));
  const tagList = ["digest", "auto", ...themeTags].slice(0, 8);

  // ── TL;DR：浓缩到 3 句话 + 5 个 emoji 标签 ────────────────────
  console.log("  generating TL;DR…");
  const titleBrief = summaries.map((p, i) => `${i + 1}. [${p.source}] ${p.title}`).join("\n");
  const tldr = await digestTLDR("ai", titleBrief).catch(() => null);

  // ── 封面图：从本站相册库随机选一张（同一天选同一张） ───────────
  const coverPath = await pickCoverFromLibrary(`ai-${date}`).catch(() => null);
  if (coverPath) console.log(`  cover picked: ${coverPath}`);

  const lines: string[] = [];
  const summaryMode = summaryModeLabel(summaries);
  lines.push("---");
  lines.push(`lang: zh`);
  lines.push(`translationKey: digest-${date}`);
  lines.push(`title: "AI 每日精选 · ${date}"`);
  lines.push(`description: "${summaries.length} 篇论文 · 多源聚合 + ${summaryMode}"`);
  lines.push(`date: ${date}`);
  lines.push(`tags: [${tagList.join(", ")}]`);
  lines.push(`category: paper`);
  if (coverPath) lines.push(`cover: "${coverPath}"`);
  lines.push(`draft: false`);
  lines.push("---");
  lines.push("");
  lines.push('import FeedbackButtons from "@/components/FeedbackButtons.astro";');
  lines.push("");
  // TL;DR 浓缩区（不阻塞主流程，没有就不渲染）
  for (const l of renderTLDR(tldr)) lines.push(l);

  for (const sourceKey of Object.keys(grouped)) {
    const label = SOURCE_LABEL[sourceKey] || sourceKey;
    lines.push(`# ${label}`);
    lines.push("");
    for (const p of grouped[sourceKey]) {
      // 标题本身是外链（点击新窗口打开 arxiv）。URL 中的 " 转义掉避免破属性。
      // 不带编号——苹果 newsroom 每篇 article 独立，编号是 noise。
      const arxivHref = safeExternalUrl(p.url);
      const title = sanitizeExternalTextForMdx(p.title);
      lines.push(arxivHref
        ? `## <a href="${arxivHref}" target="_blank" rel="noopener noreferrer">${title}</a>`
        : `## ${title}`);
      lines.push("");
      // meta 合并单行：HF ★ N · 作者前 3 个… · HF 镜像
      const metaParts: string[] = [];
      if (p.upvotes != null) metaParts.push(`HF ★ ${p.upvotes}`);
      if (p.authors.length > 0) {
        const authorStr = p.authors.slice(0, 3).join(", ") + (p.authors.length > 3 ? "…" : "");
        metaParts.push(sanitizeExternalTextForMdx(authorStr));
      }
      if (p.hfUrl) metaParts.push(`[HF 镜像](${p.hfUrl})`);
      if (metaParts.length > 0) {
        lines.push(`*${metaParts.join(" · ")}*`);
        lines.push("");
      }
      for (const line of renderDigestSummary({
        text: p.zhSummary,
        summaryKind: p.summaryKind,
        excerpt: p.excerpt,
      }, { publishedAt: p.publishedAt, sourceTimeZone: p.sourceTimeZone })) lines.push(line);
      lines.push(`<FeedbackButtons slug="item:${itemSlug(p.source, p.url)}" />`);
      lines.push("");
    }
  }

  const outPath = path.join(CONTENT_DIR, "ai", `digest-${date}.zh.mdx`);
  await writeIfNew(outPath, lines.join("\n"), options.force);
}

// ── 投资 ──────────────────────────────────────────────────────
async function buildInvestDigest(date: string, options: { force?: boolean } = {}): Promise<void> {
  console.log("\n── Invest digest ──");
  const news = await collectOrFail<NewsItem>("invest", [
    { name: "同花顺 7×24",    fetch: () => fetchTongHuaShunNews(8), limit: 6 },
    { name: "东方财富 7×24",   fetch: () => fetchEastmoneyNews(8),    limit: 6 },
    { name: "Yahoo Finance", fetch: () => fetchYahooFinance(3),     limit: 3 },
  ]);
  const investRecent = await recentDigestUrls("invest");
  const freshNews = applyFreshness(news, investRecent, date, ["10jqka", "eastmoney", "yahoo-finance"], "投资新鲜度");
  console.log(`  total ${freshNews.length} news after dedupe, summarizing...`);

  const items: (NewsItem & { zhSummary: string; summaryKind: SummaryKind; excerpt: string })[] = [];
  let summaryFailures = 0;
  for (let i = 0; i < freshNews.length; i++) {
    const n = freshNews[i];
    console.log(`  [${i + 1}/${news.length}] (${n.source}) ${n.title.slice(0, 50)}`);
    const summary = await summarizeSafe(`${n.title}\n\n${n.digest}`, "news", n.digest, { title: n.title });
    if (summaryCountsAsFailure(summary)) summaryFailures += 1;
    items.push({
      ...n,
      zhSummary: summary.text,
      summaryKind: summary.summaryKind,
      excerpt: summary.excerpt,
    });
    if (i < freshNews.length - 1) await new Promise((r) => setTimeout(r, 500));
  }
  assertSummaryHealth("invest", summaryFailures, items.length);

  const grouped: Record<string, (NewsItem & { zhSummary: string; summaryKind: SummaryKind; excerpt: string })[]> = {};
  for (const it of items) {
    (grouped[it.source] ??= []).push(it);
  }

  const lines: string[] = [];
  // tag 主题化：按本批新闻里出现的 source 派生具体标签
  const investSourceTagMap: Record<string, string> = {
    "10jqka": "tonghuashun",
    "eastmoney": "eastmoney",
    "yahoo-finance": "yahoo",
  };
  const themeTags = Array.from(new Set(
    Object.keys(grouped).map((k) => investSourceTagMap[k] ?? k).filter(Boolean),
  ));
  const tagList = ["digest", "auto", "market-news", ...themeTags].slice(0, 8);

  // ── TL;DR + 封面图（封面图来自本站相册库） ─────────────────────
  console.log("  generating TL;DR…");
  const titleBrief = items.map((n, i) => `${i + 1}. [${n.source}] ${n.title}`).join("\n");
  const tldr = await digestTLDR("invest", titleBrief).catch(() => null);
  const coverPath = await pickCoverFromLibrary(`invest-${date}`).catch(() => null);
  if (coverPath) console.log(`  cover picked: ${coverPath}`);

  const summaryMode = summaryModeLabel(items, "AI 改写");
  lines.push("---");
  lines.push(`lang: zh`);
  lines.push(`translationKey: digest-${date}`);
  lines.push(`title: "投资资讯日报 · ${date}"`);
  lines.push(`description: "${items.length} 条快讯 · 多源聚合 + ${summaryMode}"`);
  lines.push(`date: ${date}`);
  lines.push(`tags: [${tagList.join(", ")}]`);
  if (coverPath) lines.push(`cover: "${coverPath}"`);
  lines.push(`draft: false`);
  lines.push("---");
  lines.push("");
  lines.push('import FeedbackButtons from "@/components/FeedbackButtons.astro";');
  lines.push("");
  // 不写具体钟点：cron 改过两次，写死的时间会随时间烂掉（第 103 轮）。
  lines.push(`> 由 cron 每日自动从同花顺 + 东方财富抓取，${summaryMode}。**仅作信息整理，不构成投资建议。**`);
  lines.push("");
  // TL;DR
  for (const l of renderTLDR(tldr)) lines.push(l);

  for (const sourceKey of Object.keys(grouped)) {
    const label = SOURCE_LABEL[sourceKey] || sourceKey;
    lines.push(`# ${label}`);
    lines.push("");
    for (const n of grouped[sourceKey]) {
      const timeStr = new Date(n.publishedAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" });
      // 标题本身就是原文外链（新窗口）；不带编号
      const newsHref = safeExternalUrl(n.url);
      if (newsHref) {
        lines.push(`## <a href="${newsHref}" target="_blank" rel="noopener noreferrer">${sanitizeExternalTextForMdx(n.title)}</a>`);
      } else {
        lines.push(`## ${sanitizeExternalTextForMdx(n.title)}`);
      }
      lines.push("");
      // meta 合并单行：时间 · 涉及：A, B, C
      const metaParts: string[] = [timeStr];
      if (n.stocks && n.stocks.length > 0) {
        metaParts.push(`涉及：${n.stocks.slice(0, 5).join("、")}`);
      }
      lines.push(`*${metaParts.join(" · ")}*`);
      lines.push("");
      for (const line of renderDigestSummary({
        text: n.zhSummary,
        summaryKind: n.summaryKind,
        excerpt: n.excerpt,
      })) lines.push(line);
      lines.push(`<FeedbackButtons slug="item:${itemSlug(n.source, n.url)}" />`);
      lines.push("");
    }
  }

  const outPath = path.join(CONTENT_DIR, "invest", `digest-${date}.zh.mdx`);
  await writeIfNew(outPath, lines.join("\n"), options.force);
}

// ── 入口 ──────────────────────────────────────────────────────
/** 某一天、某个模式的产物流水线（AI 日报 / 投资复盘各一个文件）。 */
export function digestTargets(mode: string, date: string): { stream: "ai" | "invest"; file: string }[] {
  const wanted = mode === "ai" || mode === "invest" ? [mode] : ["ai", "invest"];
  return wanted.map((stream) => ({ stream: stream as "ai" | "invest", file: `digest-${date}.zh.mdx` }));
}

/** 已存在的产物（按流判断，避免"AI 有了投资还没有"时把整轮都跳过）。 */
export async function existingTargets(
  mode: string,
  date: string,
  contentDir: string = CONTENT_DIR,
): Promise<{ stream: "ai" | "invest"; file: string }[]> {
  const found: { stream: "ai" | "invest"; file: string }[] = [];
  for (const target of digestTargets(mode, date)) {
    try {
      await fs.access(path.join(contentDir, target.stream, target.file));
      found.push(target);
    } catch {
      // 不存在，需要生成
    }
  }
  return found;
}

type DigestRunner = (date: string, options: { force: boolean }) => Promise<void>;

/** 规划并执行缺失的日报；测试可注入执行器，避免重复抓源与 LLM 调用。 */
export async function planDigestRuns(options: {
  mode: string;
  date: string;
  contentDir?: string;
  force?: boolean;
  runners?: { ai: DigestRunner; invest: DigestRunner };
}): Promise<void> {
  const { mode, date, force = false } = options;
  const contentDir = options.contentDir ?? CONTENT_DIR;
  const runners = options.runners ?? { ai: buildAIDigest, invest: buildInvestDigest };
  const wanted = digestTargets(mode, date);
  const done = force ? [] : await existingTargets(mode, date, contentDir);
  const doneStreams = new Set(done.map((target) => target.stream));

  if (!force && done.length === wanted.length) {
    console.log(`  → 当天产物已存在（${done.map((d) => d.stream).join(", ")}），跳过；要重跑加 --force`);
    return;
  }
  if (!force && done.length > 0) {
    console.log(`  → 已有 ${done.map((d) => d.stream).join(", ")}，只补缺失的那一路`);
  }

  for (const target of wanted) {
    if (doneStreams.has(target.stream)) continue;
    await runners[target.stream](date, { force });
  }
}

async function main() {
  const arg = (process.argv[2] || "both").toLowerCase();
  const force = process.argv.includes("--force");
  const date = todayInBeijing();
  console.log(`[digest] target date: ${date} (Asia/Shanghai)`);
  console.log(`[digest] mode: ${arg}`);

  // 幂等早退（第 106 轮）：重复触发不能重新抓源或重复调用 LLM。
  await planDigestRuns({ mode: arg, date, force });

  console.log("\n[digest] done.");
}

// 只有直接执行才跑；被测试 import 时不能自动执行（否则单测会真的去联网抓 13 个源）。
const invokedDirectly = process.argv[1] ? pathToFileURL(process.argv[1]).href === import.meta.url : false;
if (invokedDirectly) {
  main().catch((e) => {
    console.error("[digest] fatal:", e);
    process.exit(1);
  });
}
