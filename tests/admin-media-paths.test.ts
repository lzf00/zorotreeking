/**
 * 后台的「上传目录」与「引用目录」必须对得上（第 254 轮）。
 *
 * 事故线索：`public/admin/config.yml` 里三个 collection 的 `media_folder` 都写成了
 * `/public/uploads`（**前导斜杠**）。media_folder 是仓库相对路径，Decap 会把它原样
 * 拼进 GitHub contents API 的 path；以 `/` 开头的 path 在 GitHub 上是 404 —— 表现就是
 * 「选好图片、点了上传、红条报错」，和用户最初报的「无法发布图片」同一类症状。
 *
 * 另一类更隐蔽的错：media_folder 与 public_folder 指向不同子树 —— 上传成功、页面却
 * 404（图片在 public/uploads，正文引用 /photos/uploads/...）。这里把两者一起钉住。
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { test } from "node:test";

import { parse } from "yaml";

const CONFIG = new URL("../public/admin/config.yml", import.meta.url);
const config = parse(await readFile(CONFIG, "utf8")) as {
  media_folder?: string;
  public_folder?: string;
  collections: { name: string; media_folder?: string; public_folder?: string }[];
};

type MediaPair = { name: string; media_folder: string; public_folder: string };

function pairs(): MediaPair[] {
  const out: MediaPair[] = [];
  if (config.media_folder && config.public_folder) {
    out.push({ name: "全局默认", media_folder: config.media_folder, public_folder: config.public_folder });
  }
  for (const collection of config.collections) {
    if (!collection.media_folder && !collection.public_folder) continue;
    // 保留原样（含可能的前导斜杠）：「有没有斜杠」正是要检查的东西
    out.push({
      name: collection.name,
      media_folder: collection.media_folder ?? config.media_folder ?? "",
      public_folder: collection.public_folder ?? config.public_folder ?? "",
    });
  }
  return out;
}

test("media_folder 必须是仓库相对路径（不能有前导斜杠）", () => {
  const offenders = pairs()
    .filter((pair) => pair.media_folder.startsWith("/"))
    .map((pair) => pair.name);
  assert.deepEqual(offenders, [], "media_folder 以 / 开头时 GitHub contents API 会 404，上传必然失败");
});

test("config.yml 原文里不出现以斜杠开头的 media_folder（连引号写法也拦）", async () => {
  const raw = await readFile(CONFIG, "utf8");
  const lines = raw.split("\n").filter((line) => /^\s*media_folder:/.test(line));
  assert.ok(lines.length >= 3, `应至少有 3 处 media_folder，实际 ${lines.length}`);
  for (const line of lines) {
    assert.doesNotMatch(line, /media_folder:\s*["']?\//, `这一行把 media_folder 写成了绝对路径：${line.trim()}`);
  }
});

test("public_folder 必须是站点绝对路径，且与 media_folder 指向同一棵子树", () => {
  for (const pair of pairs()) {
    assert.match(pair.public_folder, /^\//, `${pair.name} 的 public_folder 必须以 / 开头`);
    // 去掉 URL 占位符后比较前缀：media=public/photos/uploads/x ↔ public=/photos/uploads/x
    const mediaTail = pair.media_folder.replace(/^\/+/, "").replace(/^public\//, "").split("{{")[0].replace(/\/$/, "");
    const publicTail = pair.public_folder.split("{{")[0].replace(/\/$/, "");
    assert.equal(
      publicTail,
      `/${mediaTail}`,
      `${pair.name}：media_folder(${pair.media_folder}) 与 public_folder(${pair.public_folder}) 不同源，会上传成功但页面 404`,
    );
  }
});

test("media_folder 的落地目录在仓库里存在（否则上传后要新建目录）", () => {
  for (const pair of pairs()) {
    const dir = pair.media_folder.replace(/^\/+/, "").split("{{")[0].replace(/\/$/, "");
    assert.ok(existsSync(new URL(`../${dir}`, import.meta.url)), `${pair.name} 的 media_folder 目录不存在：${dir}`);
  }
});
