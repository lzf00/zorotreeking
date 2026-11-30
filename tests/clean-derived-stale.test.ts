/**
 * `clean:derived --stale` 的判据（第 256 轮）。
 *
 * 背景：照片被删/改名后，它的派生变体（`.thumb.webp` / `.hero.webp` / `.og.jpg` …）会留在
 * `public/photos` 里跟着每次部署一起发出去。原来的 `clean:derived` 只清"未跟踪"的文件，
 * 对这些 git 已跟踪的过期件无效。
 *
 * 判据故意窄：**只有「同目录下原图已经不在了」才算过期**。宽判据（只看有没有被引用）会假阳性 ——
 * `xxx.og.w960.jpg` 这类派生-of-派生在 HTML 里不出现，只被 cover-variants 的清单引用。
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { isDerivedName, originalStem, staleDerivedFiles } from "../scripts/clean-derived-images.mjs";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("originalStem：派生-of-派生也能追到原图主干（先剥扩展名再剥派生后缀）", () => {
  assert.equal(originalStem("a.hero.webp"), "a");
  assert.equal(originalStem("a.thumb480.webp"), "a");
  assert.equal(originalStem("a.mid.webp"), "a");
  assert.equal(originalStem("a.og.jpg"), "a");
  assert.equal(originalStem("a.og.w960.jpg"), "a");
  assert.equal(originalStem("a.w640.jpg"), "a");
  // 原图本身：剥掉扩展名就停
  assert.equal(originalStem("a.jpg"), "a");
  assert.equal(originalStem("a.jpeg"), "a");
  assert.equal(originalStem("微信图片_2026.jpg"), "微信图片_2026");
});

test("isDerivedName：只认派生后缀，别把原片当派生删了", () => {
  for (const name of ["a.thumb.webp", "a.thumb480.webp", "a.hero.webp", "a.mid.webp", "a.og.jpg", "a.w960.jpg", "a.og.w640.jpg"]) {
    assert.equal(isDerivedName(name), true, `${name} 应视为派生`);
  }
  for (const name of ["a.jpg", "a.jpeg", "a.png", "a.webp", "baokemeng-11.jpg"]) {
    assert.equal(isDerivedName(name), false, `${name} 是原图，不能删`);
  }
});

test("原图还在 → 派生件不算过期（哪怕当前没人引用）", () => {
  const files = ["album/p.jpg", "album/p.hero.webp", "album/p.thumb.webp"];
  assert.deepEqual(staleDerivedFiles({ files, corpus: "" }), []);
});

test("原图没了、也没人引用 → 判为过期", () => {
  const files = ["album/p.hero.webp", "album/p.thumb.webp", "album/other.jpg"];
  const stale = staleDerivedFiles({ files, corpus: "" });
  assert.deepEqual(stale.map((s) => s.file).sort(), ["album/p.hero.webp", "album/p.thumb.webp"]);
  assert.equal(stale[0].stem, "p", "stem 是文件名主干（不含目录），目录在 file 里");
});

test("原图没了但清单里还引用着 → 不算过期（日报封面变体就属于这种）", () => {
  const files = ["album/p.og.w960.jpg"];
  const corpus = '<img src="/photos/album/p.og.w960.jpg">';
  assert.deepEqual(staleDerivedFiles({ files, corpus }), []);
});

test("CLI 契约：默认只列清单，--write 才删，已跟踪的要额外 --include-tracked", async () => {
  const source = await read("scripts/clean-derived-images.mjs");
  assert.match(source, /--stale/);
  assert.match(source, /--write/);
  assert.match(source, /--include-tracked/);
  assert.match(source, /这只是清单。确认无误后加 --write 才会真删/);
  // 顶层不许有删除动作：第 256 轮 import 即执行，一口气删了 267 个派生图片
  assert.match(source, /if \(process\.argv\[1\] && path\.resolve\(process\.argv\[1\]\) === fileURLToPath\(import\.meta\.url\)\)/);
});
