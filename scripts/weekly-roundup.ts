/**
 * 每周日生成一篇“本周看点” MDX，写入 src/content/ai/weekly-YYYY-Www.zh.mdx。
 *
 * 内容完全由本期更新和 ai-archive.json 中对应日报的已评分条目机械生成：
 * 本周导览、本周精选、可折叠的完整更新索引；不调用 LLM。
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalUrl } from "./lib/digest-freshness.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export interface Item {
  collection: string;
  key: string;
  title: string;
  description?: string;
  date: Date;
  isDigest: boolean;
  isRecap: boolean;
}

export type WeeklyArchiveItem = {
  d: string;
  t: string;
  tEn?: string;
  u: string;
  s: string;
  score: number;
  band: "must" | "worth" | "ref";
  topic: string;
  e: string[];
};

function isoWeek(d: Date): { year: number; week: number } {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayN = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dayN);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((+t - +yearStart) / 86400000 + 1) / 7);
  return { year: t.getUTCFullYear(), week };
}

function parseFrontmatter(raw: string): Record<string, string> | null {
  const m = raw.match(/^---\n([\s\S]*?)\n---\n/);
  if (!m) return null;
  const obj: Record<string, string> = {};
  for (const line of m[1].split("\n")) {
    const lm = line.match(/^(\w+):\s*"?([^"\n]+?)"?\s*$/);
    if (lm) obj[lm[1]] = lm[2];
  }
  return obj;
}

export function selectWeeklyHighlights(
  archive: {
    topics: Record<string, WeeklyArchiveItem[]>;
    weeklyObservations?: WeeklyArchiveItem[];
  },
  digestDates: ReadonlySet<string>,
  limit = 6,
): WeeklyArchiveItem[] {
  const byUrl = new Map<string, WeeklyArchiveItem>();
  // 新 archive 保留原始观测；topics 仅是旧产物回退，里面已经跨期去重，不能作为首选输入。
  const observations = archive.weeklyObservations ?? Object.values(archive.topics).flat();
  for (const item of observations) {
    if (!digestDates.has(item.d) || item.band !== "must") continue;
    const key = canonicalUrl(item.u);
    const seen = byUrl.get(key);
    if (!seen || item.score > seen.score || (item.score === seen.score && item.d > seen.d)) {
      byUrl.set(key, item);
    }
  }

  const sorted = [...byUrl.values()].sort(
    (a, b) => b.score - a.score || b.d.localeCompare(a.d) || canonicalUrl(a.u).localeCompare(canonicalUrl(b.u)),
  );
  const picked: WeeklyArchiveItem[] = [];
  const perSource = new Map<string, number>();
  for (const item of sorted) {
    if (picked.length >= limit) break;
    const used = perSource.get(item.s) ?? 0;
    if (used >= 2) continue;
    perSource.set(item.s, used + 1);
    picked.push(item);
  }
  return picked;
}

export async function collectRecent(daysBack: number, now = new Date(), excludeKey?: string): Promise<Item[]> {
  const cutoff = now.getTime() - daysBack * 86400000;
  const out: Item[] = [];
  for (const col of ["ai", "invest", "hike"]) {
    const dir = path.join(ROOT, "src", "content", col);
    let files: string[] = [];
    try {
      files = await fs.readdir(dir);
    } catch {
      continue;
    }
    for (const f of files) {
      if (!f.endsWith(".zh.mdx")) continue;
      const full = path.join(dir, f);
      const raw = await fs.readFile(full, "utf-8");
      const fm = parseFrontmatter(raw);
      if (!fm?.date || !fm?.title || !fm?.translationKey || fm.translationKey === excludeKey) continue;
      const dt = new Date(fm.date + "T00:00:00Z");
      if (dt.getTime() < cutoff || dt.getTime() > now.getTime()) continue;
      const tagsRaw = (fm.tags ?? "").toString();
      const isDigest =
        tagsRaw.includes("digest") || fm.translationKey.startsWith("digest-") || fm.translationKey.startsWith("weekly-");
      const isRecap = tagsRaw.includes("market-recap") || fm.translationKey.startsWith("market-recap-");
      out.push({
        collection: col,
        key: fm.translationKey,
        title: fm.title,
        description: fm.description,
        date: dt,
        isDigest,
        isRecap,
      });
    }
  }
  return out.sort((a, b) => b.date.getTime() - a.date.getTime());
}

export function renderWeekly(input: {
  items: Item[];
  highlights: WeeklyArchiveItem[];
  weekStr: string;
  dateStr: string;
}): string {
  const { items, highlights, weekStr, dateStr } = input;
  const count = (collection: string) => items.filter((item) => item.collection === collection).length;
  const lines = [
    "---",
    "lang: zh",
    `translationKey: weekly-${weekStr}`,
    `title: "本周看点 · ${weekStr}"`,
    `description: "${items.length} 期更新 · AI ${count("ai")} · 投资 ${count("invest")} · 徒步 ${count("hike")}"`,
    `date: ${dateStr}`,
    "tags: [weekly, auto, roundup]",
    "category: thoughts",
    "draft: false",
    "---",
    "",
    "## 本周导览",
    "",
    `本周共收录 ${items.length} 期更新：AI ${count("ai")}、投资 ${count("invest")}、徒步 ${count("hike")}。精选只来自本期 AI 日报中已评分、去重的条目；其余更新按日期完整保留。`,
    "",
    "## 本周精选",
    "",
  ];
  if (highlights.length === 0) lines.push("本期没有足够的可核验精选。", "");
  for (const item of highlights) {
    lines.push(`- [${item.t}](${item.u}) · ${item.s} · ${item.score} 分 · [所属日报](/ai/digest-${item.d}/)`);
  }
  lines.push("", "## 本周全部更新", "", "<details>", `<summary>展开查看 ${items.length} 期更新</summary>`, "");
  for (const item of items) {
    const date = item.date.toISOString().slice(0, 10);
    const flag = item.isDigest ? " · 自动汇总" : item.isRecap ? " · 自动复盘" : " · 原创";
    lines.push(`- [${item.title}](/${item.collection}/${item.key}/) · ${date}${flag}`);
  }
  lines.push("", "</details>", "");
  return lines.join("\n");
}

async function main() {
  const dateArg = process.argv.find((arg) => arg.startsWith("--date="))?.slice(7);
  const today = dateArg && /^\d{4}-\d{2}-\d{2}$/.test(dateArg) ? new Date(`${dateArg}T12:00:00Z`) : new Date();
  const force = process.argv.includes("--force");
  const { year, week } = isoWeek(today);
  const weekStr = `${year}-W${String(week).padStart(2, "0")}`;
  const items = await collectRecent(7, today, `weekly-${weekStr}`);
  const outPath = path.join(ROOT, "src", "content", "ai", `weekly-${weekStr}.zh.mdx`);

  if (!force) {
    try {
      await fs.access(outPath);
      console.log(`[weekly] ${outPath.split("/").pop()} 已存在，跳过`);
      return;
    } catch {
      /* 不存在 → 继续生成 */
    }
  }

  const archive = JSON.parse(
    await fs.readFile(path.join(ROOT, "src/data/ai-archive.json"), "utf8"),
  ) as {
    topics: Record<string, WeeklyArchiveItem[]>;
    weeklyObservations?: WeeklyArchiveItem[];
  };
  const digestDates = new Set(
    items
      .filter((item) => item.collection === "ai" && item.key.startsWith("digest-"))
      .map((item) => item.date.toISOString().slice(0, 10)),
  );
  const highlights = selectWeeklyHighlights(archive, digestDates);
  const markdown = renderWeekly({
    items,
    highlights,
    weekStr,
    dateStr: today.toISOString().slice(0, 10),
  });

  console.log(`[weekly] 本周新内容 ${items.length} 篇，生成 ${weekStr}...`);
  await fs.writeFile(outPath, markdown, "utf-8");
  console.log(`[weekly] ✓ 写入 ${outPath.split("/").pop()}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error); process.exit(1); });
}
