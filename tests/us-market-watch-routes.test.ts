import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { writeUsMarketWatch } from "../scripts/lib/us-market-watch.mjs";
import { stripComments } from "./lib/source-text";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const readPage = (path: string) => {
  try {
    return stripComments(read(path));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
};

test("唯一种子必须由当前真实 latest 经 writeUsMarketWatch 生成", () => {
  const latest = JSON.parse(read("src/data/us-market-latest.json"));
  const expected = writeUsMarketWatch(root, latest, { dryRun: true });
  assert.ok(expected, "当前 latest 必须通过完整性闸门并能生成记录");

  const directory = new URL("../src/data/us-market-watch/", import.meta.url);
  assert.equal(existsSync(directory), true, "尚没有真实快照生成的归档种子目录");
  assert.deepEqual(
    readdirSync(directory).filter((name) => name.endsWith(".json")).sort(),
    [`${expected.record.date}.json`],
    "只能有当前报价日期这一份种子，不能回填历史",
  );
  const saved = JSON.parse(readFileSync(new URL(`${expected.record.date}.json`, directory), "utf8"));
  assert.deepEqual(saved, expected.record, "种子字段和数值必须逐字来自 writeUsMarketWatch");
});

test("归档索引从真实记录构建，按日期倒序并保留诚实空状态", () => {
  const page = readPage("src/pages/invest/us-market/watch/index.astro");
  assert.match(page, /loadUsMarketWatchRecords/);
  assert.match(page, /dashboardFromWatch/);
  assert.match(page, /deriveMarketWatch/);
  assert.match(read("src/lib/us-market-watch.ts"), /\.sort\(\(a,\s*b\)\s*=>\s*b\.date\.localeCompare\(a\.date\)\)/);
  assert.match(page, /rows\.length\s*===\s*0/);
  assert.match(page, /暂无每日判读记录/);
});

test("单日页只生成真实记录路径，复用共享判读渲染且前后导航来自排序记录", () => {
  const page = readPage("src/pages/invest/us-market/watch/[date].astro");
  assert.match(page, /export function getStaticPaths\(\)/);
  assert.match(page, /loadUsMarketWatchRecords/);
  assert.match(page, /dashboardFromWatch/);
  assert.match(page, /deriveMarketWatch/);
  assert.match(page, /renderMarketWatch\(dashboard\)/);
  assert.match(page, /newer:\s*sorted\[index\s*-\s*1\]\?\.date\s*\?\?\s*null/);
  assert.match(page, /older:\s*sorted\[index\s*\+\s*1\]\?\.date\s*\?\?\s*null/);
  assert.doesNotMatch(stripComments(page), /<script\b|client:(load|idle|visible|only)/, "归档页不能新增客户端运行时");
});

test("归档路由与 sitemap 共用真实记录读取层，索引和日期页全部可发现", () => {
  const library = read("src/lib/us-market-watch.ts");
  assert.match(library, /export function loadUsMarketWatchRecords\(\)/);
  for (const path of ["src/pages/invest/us-market/watch/index.astro", "src/pages/invest/us-market/watch/[date].astro"]) {
    const page = readPage(path);
    assert.match(page, /loadUsMarketWatchRecords/, `${path} 必须读取共享记录层`);
    assert.doesNotMatch(page, /import\.meta\.glob/, `${path} 不应再维护一份 glob`);
  }
  const sitemap = read("src/pages/sitemap.xml.ts");
  assert.match(sitemap, /loadUsMarketWatchRecords/);
  assert.match(sitemap, /\/invest\/us-market\/watch\/\$\{record\.date\}/);
  const staticPaths = read("src/lib/sitemap.ts");
  assert.match(staticPaths, /"\/invest\/us-market\/watch"/);
});

test("主美股页提供归档入口，但不引入新的客户端岛", () => {
  const page = readPage("src/pages/invest/us-market.astro");
  assert.match(page, /href="\/invest\/us-market\/watch\/"[^>]*>每日判读归档<\/a>/);
  assert.doesNotMatch(stripComments(page), /client:(load|idle|visible|only)/);
});
