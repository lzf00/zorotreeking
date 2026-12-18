/**
 * 内容层的构建阻断守门（第 1216 轮）。
 *
 * 事故：`translate-digest.ts` 把 arXiv 作者名里的 LaTeX 原样抄进 en 日报
 * （`Rafa{\l} Stachowiak`），MDX 把 `{...}` 当 JS 表达式编译，`\l` 不是合法 JS，
 * **整个站构建失败**；而失败发生在 CI 部署里，线上没人报错——站点只是安静地停在两天前。
 *
 * 所以内容也要有"编译期前"的检查：花括号里带反斜杠命令的一律要求已转义。
 * 这类内容不是代码，按"内容闸只告警"的既有口径……但这里会**硬失败**，
 * 因为它不是质量问题，而是会让全站 0 输出的事故。
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

const CONTENT_ROOT = path.resolve(import.meta.dirname, "../src/content");
const UNESCAPED_LATEX = /(?<!\\)\{[^{}\n]*\\[a-zA-Z'^_][^{}\n]*(?<!\\)\}/;

function mdxFiles(root: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) out.push(...mdxFiles(full));
    else if (entry.name.endsWith(".mdx")) out.push(full);
  }
  return out;
}

test("所有 mdx 里没有未转义的 LaTeX 花括号（会直接炸掉全站构建）", () => {
  const offenders: string[] = [];
  for (const file of mdxFiles(CONTENT_ROOT)) {
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, index) => {
      if (UNESCAPED_LATEX.test(line)) offenders.push(`${path.relative(CONTENT_ROOT, file)}:${index + 1} ${line.trim().slice(0, 60)}`);
    });
  }
  assert.deepEqual(offenders, [], `这些行会让 MDX 编译失败：\n${offenders.join("\n")}`);
});

test("守卫本身能认出事故里的那种写法（防止正则退化成永远绿）", () => {
  assert.ok(UNESCAPED_LATEX.test("*Tomasz P. Pawlak, Rafa{\\l} Stachowiak*"), "必须能抓到未转义写法");
  assert.ok(!UNESCAPED_LATEX.test("*Rafa\\{\\l\\} Stachowiak*"), "已转义的不能误报");
});
