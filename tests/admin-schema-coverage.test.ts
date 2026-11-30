/**
 * 后台 schema 要覆盖内容的每个前置字段（第 255 轮）。
 *
 * 事故：相册 collection 少了 `tags` 字段，而 `src/content.config.ts` 的 `i18nBase`
 * 是**所有** collection 共享、且带 `tags` 的。于是 `baokemeng` 这类带 tags 的相册，
 * 在后台打开 → 点保存 → `tags` 被 Decap 按「不认识就不写」静默丢掉。
 * 这类问题不会报错、不会红门禁，只会在某天发现「数据怎么少了一块」。
 *
 * 这里做的是**双向对账**：仓库内容的每个顶层前置字段，后台必须认识；
 * 后台声明的每个 collection 目录，仓库里必须真实存在。
 */
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { test } from "node:test";

import { parse } from "yaml";

type Field = { name: string; fields?: Field[]; widget?: string };
type Collection = { name: string; folder?: string; files?: { file: string }[]; fields?: Field[] };

const root = new URL("../", import.meta.url);
const config = parse(await readFile(new URL("public/admin/config.yml", root), "utf8")) as {
  collections: Collection[];
};

const folderCollections = config.collections.filter((collection) => collection.folder);

/** 前置 matter 提取：只取顶层键（Decap 按字段名写回，嵌套由 list/object 组件负责）。 */
function frontmatterKeys(text: string): string[] {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return [];
  const data = parse(match[1]) as Record<string, unknown> | null;
  return data ? Object.keys(data) : [];
}

test("每个 collection 的 folder 都真实存在，且里面有 md/mdx 文件", async () => {
  for (const collection of folderCollections) {
    const dir = new URL(`${collection.folder}/`, root);
    assert.ok(existsSync(dir), `${collection.name} 的 folder 不存在：${collection.folder}`);
    const files = (await readdir(dir)).filter((file) => /\.(md|mdx)$/.test(file));
    assert.ok(files.length > 0, `${collection.name} 的 folder 里没有 md/mdx：${collection.folder}`);
  }
});

test("内容里出现的每个顶层前置字段，后台 schema 都认识（否则保存会丢字段）", async () => {
  const offenders: string[] = [];
  for (const collection of folderCollections) {
    const declared = new Set((collection.fields ?? []).map((field) => field.name));
    const dir = new URL(`${collection.folder}/`, root);
    for (const file of await readdir(dir)) {
      if (!/\.(md|mdx)$/.test(file)) continue;
      const text = await readFile(new URL(file, dir), "utf8");
      for (const key of frontmatterKeys(text)) {
        if (!declared.has(key)) offenders.push(`${collection.folder}/${file}: ${key}`);
      }
    }
  }
  assert.deepEqual(offenders, [], `这些字段在内容里有、后台没有，在 CMS 里保存会被丢掉：\n${offenders.join("\n")}`);
});

test("后台声明的字段名不重复（重复会让 Decap 只认最后一个）", () => {
  for (const collection of config.collections) {
    const names = (collection.fields ?? []).map((field) => field.name);
    assert.equal(new Set(names).size, names.length, `${collection.name} 有重复字段名：${names.join(",")}`);
  }
});

test("相册 collection 必须认 tags（历史上漏过，单独钉一条）", () => {
  const photo = config.collections.find((collection) => collection.name === "photo");
  assert.ok(photo, "找不到 photo collection");
  const names = (photo.fields ?? []).map((field) => field.name);
  for (const required of ["title", "translationKey", "date", "lang", "draft", "tags"]) {
    assert.ok(names.includes(required), `photo collection 少了 ${required}`);
  }
});
