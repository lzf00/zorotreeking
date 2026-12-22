import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { newYorkDate, writeUsMarketWatch } from "../scripts/lib/us-market-watch.mjs";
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

test("归档只保留真实纽约报价日期，当前 latest 必须可复算", () => {
  const latest = JSON.parse(read("src/data/us-market-latest.json"));
  const expected = writeUsMarketWatch(root, latest, { dryRun: true });
  assert.ok(expected, "当前 latest 必须通过完整性闸门并能生成记录");

  const directory = new URL("../src/data/us-market-watch/", import.meta.url);
  assert.equal(existsSync(directory), true, "尚没有真实快照生成的归档目录");
  const names = readdirSync(directory).filter((name) => name.endsWith(".json")).sort();
  assert.ok(names.length >= 1, "至少保留一份真实记录");
  assert.equal(new Set(names).size, names.length, "同一报价日期不能重复归档");
  assert.ok(names.includes(`${expected.record.date}.json`), "当前真实报价日期必须已归档");

  for (const name of names) {
    assert.match(name, /^\d{4}-\d{2}-\d{2}\.json$/, "不接受含糊或虚构的历史文件名");
    const saved = JSON.parse(readFileSync(new URL(name, directory), "utf8"));
    assert.equal(saved.date, name.slice(0, -5), "记录日期必须和文件名一致");
    assert.equal(newYorkDate(saved.quoteTs), saved.date, "文件名必须来自真实纽约报价时间");
    assert.ok(saved.date <= expected.record.date, "不能出现晚于当前真实报价的未来记录");
    assert.ok(Array.isArray(saved.sectors) && saved.sectors.length > 0, "真实记录必须保留判读所需板块报价");
  }

  const savedLatest = JSON.parse(readFileSync(new URL(`${expected.record.date}.json`, directory), "utf8"));
  assert.deepEqual(savedLatest, expected.record, "当前记录字段和数值必须逐字来自 writeUsMarketWatch");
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
