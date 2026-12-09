#!/usr/bin/env node
/**
 * 回填历史日报缺失的中文摘要（第 1211 轮）。
 *
 * 背景：2026-09 到 2026-11 有一批日报的摘要是空的（LLM 当时调不通），
 * 全量扫下来是 **40 期 / 283 条**没有中文摘要。其中：
 *   - 55 条正文里还留着英文原摘要 → 有依据，可以翻译+提炼，**这份脚本只碰这 55 条**；
 *   - 228 条正文完全为空 → 没有 abstract 可依据，让模型拿标题编内容比"只有标题+链接"
 *     更糟（读者会当真），所以**故意跳过**。
 *
 * 为什么不做成"重抓当天源再生成"：`digest-fetch.ts` 只支持生成当天（没有 --date），
 * 历史日的 feed 已经消失，重抓不到当时的条目。所以只能就地补摘要，不能重生成。
 *
 * 用法：
 *   npx tsx scripts/backfill-digest-summaries.ts                 # 干跑，只报数
 *   npx tsx scripts/backfill-digest-summaries.ts --apply         # 真写文件
 *   npx tsx scripts/backfill-digest-summaries.ts --apply --limit=5
 *   npx tsx scripts/backfill-digest-summaries.ts --apply --dir=ai
 *
 * 需要 DOUBAO_API_KEY（或 ARK_API_KEY）；可用 ARK_BASE_URL 指向代理。
 */
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { summarizeToChinese } from "./lib/llm.ts";
import { sanitizeExternalTextForMdx } from "./lib/content-safety.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const STREAMS = { ai: "src/content/ai", invest: "src/content/invest" } as const;
type StreamName = keyof typeof STREAMS;

export type BackfillTarget = {
  /** 条目在文件里的序号（从 0 开始，按 `## ` 切分后的顺序） */
  index: number;
  title: string;
  /** 现在正文里的英文摘要（会被替换掉的那段） */
  abstract: string;
};

const hasCJK = (text: string): boolean => /[\u4e00-\u9fff]/.test(text);

/**
 * 「元评论」式输出：模型在对输入材料说话，而不是在写摘要。
 * 第 1211 轮实跑踩过 5 例（『当前您提供的材料仅显示…』『你当前提供的摘要核心内容缺失…』），
 * 这种句子贴在文章里读者只会觉得站坏了，所以一律不接受、重试一次，仍不合格就不改。
 */
export const META_COMMENTARY =
  /您(提供|当前)|当前您|当前你|你提供|仅显示|材料(仅|只)|核心内容缺失|摘要核心内容|缺口信息|不足以生成/;

export function looksLikeMetaCommentary(text: string): boolean {
  return META_COMMENTARY.test(text);
}
const headingLine = (line: string): boolean => line.startsWith("## ");

/**
 * 找出一个 digest mdx 里「该补摘要」的条目：正文第一段没有中文。
 * 纯函数，便于单测。正文为空的条目直接跳过（没有依据，不编）。
 */
export function findBackfillTargets(mdx: string): BackfillTarget[] {
  const lines = mdx.split("\n");
  const targets: BackfillTarget[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (!headingLine(lines[i])) continue;
    // 只处理条目标题（`## <a href=...>`），章节标题（`## Hugging Face Daily Papers`）跳过
    if (!lines[i].includes("<a href=")) continue;
    const heading = lines[i];
    const bodyStart = i + 1;
    let end = bodyStart;
    while (end < lines.length && !headingLine(lines[end])) end += 1;

    // 元信息行（`*HF ★ ...*`）之后的第一段正文
    let paragraphAt = -1;
    for (let j = bodyStart; j < end; j += 1) {
      const line = lines[j];
      if (!line.trim()) continue;
      if (line.trimStart().startsWith("*")) continue;
      if (line.trimStart().startsWith("<")) continue;
      paragraphAt = j;
      break;
    }
    if (paragraphAt === -1) continue; // 正文为空：没有 abstract，不编
    const paragraph = lines[paragraphAt];
    if (hasCJK(paragraph)) continue; // 已经有中文摘要

    const title = heading
      .replace(/^##\s*/, "")
      .replace(/<[^>]+>/g, "")
      .replace(/\s+/g, " ")
      .trim();
    targets.push({ index: i, title, abstract: paragraph });
    i = end - 1;
  }
  return targets;
}

/** 把第 `index` 行的那段正文替换成中文摘要，返回新内容（找不到就原样返回）。 */
export function replaceSummary(mdx: string, index: number, summary: string): string {
  const lines = mdx.split("\n");
  if (!lines[index]) return mdx;
  lines[index] = sanitizeExternalTextForMdx(summary).replace(/\s+/g, " ").trim();
  return lines.join("\n");
}

async function digestFiles(streamFilter: StreamName | null): Promise<{ stream: StreamName; file: string }[]> {
  const out: { stream: StreamName; file: string }[] = [];
  for (const [stream, dir] of Object.entries(STREAMS) as [StreamName, string][]) {
    if (streamFilter && stream !== streamFilter) continue;
    for (const file of await readdir(path.join(ROOT, dir))) {
      if (/^digest-.*\.zh\.mdx$/.test(file)) out.push({ stream, file: path.join(ROOT, dir, file) });
    }
  }
  return out.sort((a, b) => a.file.localeCompare(b.file));
}

function argValue(name: string): string | null {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
}

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const limit = Number(argValue("limit") ?? "0") || Infinity;
  const dirArg = argValue("dir");
  const streamFilter = (dirArg === "ai" || dirArg === "invest" ? dirArg : null) as StreamName | null;

  if (apply && !process.env.DOUBAO_API_KEY && !process.env.ARK_API_KEY) {
    console.error("✗ --apply 需要 DOUBAO_API_KEY / ARK_API_KEY");
    process.exit(1);
  }

  let planned = 0;
  let written = 0;
  let failed = 0;
  let skippedFiles = 0;

  for (const { stream, file } of await digestFiles(streamFilter)) {
    const mdx = await readFile(file, "utf8");
    const targets = findBackfillTargets(mdx);
    if (targets.length === 0) {
      skippedFiles += 1;
      continue;
    }

    const rel = path.relative(ROOT, file);
    let current = mdx;
    let changed = 0;
    for (const target of targets) {
      if (planned >= limit) break;
      planned += 1;
      if (!apply) {
        console.log(`  [dry] ${rel} · ${target.title.slice(0, 60)}`);
        continue;
      }
      try {
        const prompt = `Title: ${target.title}\n\nAbstract:\n${target.abstract}`;
        const kind = stream === "ai" ? "paper" : "news";
        let text = (await summarizeToChinese(prompt, { kind })).replace(/\s+/g, " ").trim();
        if (looksLikeMetaCommentary(text)) {
          // 重试一次：明确要求「不要评论输入材料，直接写摘要」
          text = (
            await summarizeToChinese(`${prompt}\n\n（直接输出 120 字中文摘要，不要评论你收到的材料是否充分。）`, { kind })
          )
            .replace(/\s+/g, " ")
            .trim();
        }
        if (!hasCJK(text) || text.length < 20 || looksLikeMetaCommentary(text)) {
          failed += 1;
          console.warn(`  [skip] ${rel} · 摘要不合格（${text.length} 字，${looksLikeMetaCommentary(text) ? "元评论" : "太短"}）`);
          continue;
        }
        current = replaceSummary(current, target.index, text);
        changed += 1;
        written += 1;
        console.log(`  ✓ ${rel} · ${target.title.slice(0, 50)} → ${text.slice(0, 40)}…`);
        await new Promise((resolve) => setTimeout(resolve, 500));
      } catch (error) {
        failed += 1;
        console.warn(`  ✗ ${rel} · ${(error as Error).message.slice(0, 120)}`);
      }
      if (planned >= limit) break;
    }
    if (apply && changed > 0) await writeFile(file, current, "utf8");
  }

  console.log("");
  console.log(
    apply
      ? `已回填 ${written} 条，失败 ${failed} 条（无中文摘要的文件跳过 ${skippedFiles} 个）`
      : `干跑：将回填 ${planned} 条；加 --apply 才会真写文件`,
  );
  if (failed > 0) process.exitCode = 1;
}

const invokedDirectly = process.argv[1]
  ? new URL(`file://${path.resolve(process.argv[1])}`).href === import.meta.url
  : false;
if (invokedDirectly) {
  main().catch((error) => {
    console.error("[backfill] fatal:", error);
    process.exit(1);
  });
}
