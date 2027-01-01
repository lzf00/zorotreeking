#!/usr/bin/env node
/**
 * 从真实 content frontmatter 生成可互切的文章键。
 * 页面运行时只 import JSON；只有这个构建脚本读取文件系统。
 */
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "src/data/translation-registry.json");
const COLLECTIONS = ["ai", "invest"] as const;

type Collection = (typeof COLLECTIONS)[number];
type Lang = "zh" | "en";
export type TranslationDocument = {
  collection: Collection;
  source: string;
  file?: string;
};
export type TranslationRegistry = Record<Collection, string[]>;

/** 只发布同 collection、同 translationKey 且非草稿的中英 pair。 */
export function buildTranslationRegistry(
  documents: readonly TranslationDocument[],
): TranslationRegistry {
  const languages: Record<Collection, Map<string, Set<Lang>>> = {
    ai: new Map(),
    invest: new Map(),
  };

  for (const { collection, source, file } of documents) {
    const label = file ?? `${collection} content`;
    const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(source)?.[1];
    if (!frontmatter) throw new Error(`${label}: 缺少完整 frontmatter`);
    const data = parse(frontmatter) as Record<string, unknown> | null;
    const lang = data?.lang;
    const translationKey = data?.translationKey;
    if ((lang !== "zh" && lang !== "en") || typeof translationKey !== "string" || !translationKey) {
      throw new Error(`${label}: lang 或 translationKey 无效`);
    }
    if (data?.draft === true) continue;

    const key = translationKey;
    const pair = languages[collection].get(key) ?? new Set<Lang>();
    pair.add(lang);
    languages[collection].set(key, pair);
  }

  const bilingualKeys = (entries: Map<string, Set<Lang>>) => [...entries]
    .filter(([, pair]) => pair.has("zh") && pair.has("en"))
    .map(([key]) => key)
    .sort();
  return {
    ai: bilingualKeys(languages.ai),
    invest: bilingualKeys(languages.invest),
  };
}

async function readDocuments(): Promise<TranslationDocument[]> {
  const documents: TranslationDocument[] = [];
  for (const collection of COLLECTIONS) {
    const dir = path.join(ROOT, "src/content", collection);
    const files = (await readdir(dir)).filter((file) => /\.mdx?$/.test(file)).sort();
    for (const file of files) {
      documents.push({
        collection,
        file: `src/content/${collection}/${file}`,
        source: await readFile(path.join(dir, file), "utf8"),
      });
    }
  }
  return documents;
}

async function main() {
  const registry = buildTranslationRegistry(await readDocuments());
  const serialized = `${JSON.stringify(registry, null, 2)}\n`;
  const current = await readFile(OUT, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });

  if (process.argv.includes("--check")) {
    if (current !== serialized) {
      console.error("✗ translation-registry.json 已过期，请运行 npm run build:translations");
      process.exitCode = 1;
      return;
    }
    console.log(`✓ 译文 registry 与 content 一致（AI ${registry.ai.length} · 投资 ${registry.invest.length}）`);
    return;
  }
  if (current !== serialized) await writeFile(OUT, serialized, "utf8");
  console.log(`✓ 译文 registry：AI ${registry.ai.length} · 投资 ${registry.invest.length}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
