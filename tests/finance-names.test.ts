/**
 * 注意：扫描"已发布内容"的那条断言已搬到 `scripts/check-content-quality.mjs`（第 202 轮）——
 * 它依赖外部生成端的产出，放在 `npm test` 里会让生成端一抖就冻住整站发布。
 * 这里只留纯逻辑与生成端接线的断言。
 */
/**
 * 英文日报的名字对照表（第 156 轮）。
 *
 * 事故：`build_report_en` 只有 16 个名字的对照表，`## 🔥 Top Gainers` 和
 * `## 💰 Hot Sectors` 直接输出中文名 —— 同一张表里一半 "Banking"、一半 "酿酒行业"。
 * 20 个 `market-recap-*.en.mdx` 累计 157 个中文表格单元格。
 *
 * 修法：`scripts/wind/finance_names.py`（板块名可以安全意译；个股只收有公开英文名的，
 * 查不到就保留中文 —— 编一个像官方译名的名字比留着中文更糟），
 * `fetcher.py` 的英文版对热股/板块/领涨股都走 `_en_name`，另加一次性回填脚本。
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

function python<T>(code: string): T {
  const out = execFileSync("python3", ["-c", code], {
    cwd: new URL("..", import.meta.url).pathname,
    encoding: "utf8",
  });
  return JSON.parse(out) as T;
}

test("对照表能独立 import（服务器上 fetcher.py 不一定装了第三方包）", async () => {
  const source = await read("scripts/wind/finance_names.py");
  assert.doesNotMatch(source, /^\s*import (akshare|requests|pandas)/m, "不能依赖第三方包");
  const counts = python<{ sectors: number; stocks: number }>(
    "import sys, json; sys.path.insert(0, 'scripts/wind'); import finance_names as f; print(json.dumps({'sectors': len(f.SECTOR_EN), 'stocks': len(f.STOCK_EN)}))",
  );
  assert.ok(counts.sectors >= 100, `板块名至少 100 条，实际 ${counts.sectors}`);
  assert.ok(counts.stocks >= 100, `个股名至少 100 条，实际 ${counts.stocks}`);
});

test("板块名翻译成英文，未知名字原样保留", () => {
  const got = python<Record<string, string>>(`
import sys, json
sys.path.insert(0, 'scripts/wind')
from finance_names import en_name
print(json.dumps({
  "sector": en_name("酿酒行业"),
  "stock": en_name("北方华创"),
  "unknown": en_name("量子科技某公司"),
  "empty": en_name(""),
}))
`);
  assert.equal(got.sector, "Alcoholic Beverages");
  assert.equal(got.stock, "NAURA Technology");
  assert.equal(got.unknown, "量子科技某公司", "没把握的名字必须原样保留，不能瞎翻");
  assert.equal(got.empty, "");
});

test("英文日报的热股、板块、领涨股都走对照表", async () => {
  const fetcher = await read("scripts/wind/fetcher.py");
  assert.match(fetcher, /_en_name\(h\['name'\]\)/, "Top Gainers 要走对照表");
  assert.match(fetcher, /_en_name\(s\['name'\]\)/, "Hot Sectors 要走对照表");
  assert.match(fetcher, /_en_name\(s\.get\('lead_stock'\)\)/, "领涨股要走对照表");
  assert.match(fetcher, /from finance_names import en_name/, "要真的用上那个模块");
});

test("生成端在发布前自己回填，不靠「事后一次性脚本」（第 183 轮）", async () => {
  // 事故：回填脚本只跑过一次，新生成的英文日报照样把中文名写进表格 ——
  // 撞上本文件的守卫后**每次部署都失败**，线上停在 02:00 的旧版本（2026-11-23）。
  const publisher = await read("scripts/wind/publisher.py");
  assert.match(publisher, /from backfill_en_names import fix_markdown/, "发布前必须调用回填");
  assert.match(publisher, /fix_markdown\(en_mdx\)/, "要作用在英文正文上");

  // 用 chr(10) 拼换行，避免测试里三层转义（TS 模板 → Python 字符串 → markdown）
  const fixed = python<{ cells: number; text: string }>(`
import sys, json
sys.path.insert(0, 'scripts/wind')
from backfill_en_names import fix_markdown
nl = chr(10)
table = nl.join(["| Stock | Price |", "|---|---|", "| 🔴 新易盛 | 170 |", "| 🟢 CATL | 225 |", ""])
text, n = fix_markdown(table)
print(json.dumps({"cells": n, "text": text}))
`);
  assert.equal(fixed.cells, 1, "只改表格单元格里的已知名字");
  assert.match(fixed.text, /Eoptolink Technology/);
  assert.match(fixed.text, /CATL/, "已经是英文的不动");
});

test("部署流程在跑测试前就地回填（生成端是服务器上的独立副本）", async () => {
  // 事故复现两次：修复先进了仓库，但 `/opt/wind-recap` 上的生成端副本没更新，
  // 下一条自动日报又把中文名带回来 → `npm test` 红 → 整站部署失败。
  const deploy = await read(".github/workflows/deploy.yml");
  assert.match(deploy, /python3 scripts\/wind\/backfill_en_names\.py --headlines/, "部署里要自动回填表格名字和要闻段");
  const repair = deploy.indexOf("Repair English recap names");
  const tests = deploy.indexOf("name: Unit and guard tests");
  assert.ok(repair > 0 && tests > 0 && repair < tests, "回填必须排在单元测试之前，否则测试照样红");
  assert.match(deploy, /已在构建前回填/, "回填过要留注解，否则没人知道生成端落后了");
});

test("历史 Top Gainers 保留中文名和代码，新未知代码仍降级且二次回填幂等", () => {
  const got = python<{ first: string; firstCount: number; second: string; secondCount: number }>(`
import sys, json
sys.path.insert(0, 'scripts/wind')
from backfill_en_names import fix_markdown
rows = [
  '铭利达 \`301268.SZ\`', 'ST南都 \`300068.SZ\`', '嘉戎技术 \`301148.SZ\`', '瑞晟智能 \`688215.SH\`', '海达股份 \`300320.SZ\`',
  'N优邦 \`301639.SZ\`', '绿控传动 \`301655.SZ\`', '中创环保 \`300056.SZ\`', '家联科技 \`301193.SZ\`', '兴齐眼药 \`300573.SZ\`',
  '舜宇精工 \`920906.SZ\`', '南模生物 \`688265.SH\`', '翔楼新材 \`301160.SZ\`', '恒工精密 \`301261.SZ\`', '斯菱智驱 \`301550.SZ\`',
  'N羲禾 \`688815.SH\`', '科恒股份 \`300340.SZ\`', '*ST开元 \`300338.SZ\`', '九菱科技 \`920505.SZ\`', '三川智慧 \`300066.SZ\`',
  '*ST赛为 \`300044.SZ\`', '远信工业 \`301053.SZ\`', '长进光子 \`688635.SH\`', '善水科技 \`301190.SZ\`', '众捷股份 \`301560.SZ\`',
]
lines = [f'| {i + 1} | {cell} | 1.0 | **+20.00%** |' for i, cell in enumerate(rows)]
lines.append('| 99 | 新未知公司 \`399999.SZ\` | 1.0 | **+20.00%** |')
first, first_count = fix_markdown(chr(10).join(lines))
second, second_count = fix_markdown(first)
print(json.dumps({'first': first, 'firstCount': first_count, 'second': second, 'secondCount': second_count}, ensure_ascii=False))
`);
  for (const cell of [
    "铭利达", "ST南都", "嘉戎技术", "瑞晟智能", "海达股份",
    "N优邦", "绿控传动", "中创环保", "家联科技", "兴齐眼药",
    "舜宇精工", "南模生物", "翔楼新材", "恒工精密", "斯菱智驱",
    "N羲禾", "科恒股份", "*ST开元", "九菱科技", "三川智慧",
    "*ST赛为", "远信工业", "长进光子", "善水科技", "众捷股份",
  ]) assert.match(got.first, new RegExp(cell.replace("*", "\\*")), `必须保留 ${cell} 和代码`);
  assert.doesNotMatch(got.first, /新未知公司/, "新出现的未知股票仍只保留代码");
  assert.match(got.first, /`399999\.SZ`/);
  assert.equal(got.firstCount, 1, "只允许新的未知代码单元格被降级");
  assert.equal(got.secondCount, 0, "历史 25 格恢复后不能再次被回填修改");
  assert.equal(got.second, got.first);
});

test("回填不会误伤正文和代码列", () => {
  const got = python<{ cells: number; text: string }>(`
import sys, json
sys.path.insert(0, 'scripts/wind')
from backfill_en_names import fix_markdown
nl = chr(10)
bt = chr(96)
body = nl.join(["正文里提到新易盛也不能动。", "", "| Stock | Code |", "|---|---|",
                "| 新易盛 | " + bt + "300502.SZ" + bt + " |", ""])
text, n = fix_markdown(body)
print(json.dumps({"cells": n, "text": text}))
`);
  assert.equal(got.cells, 1);
  assert.match(got.text, /正文里提到新易盛也不能动/, "正文一个字不碰");
  // 代码本来就在自己的单元格里，回填只换名字那一格
  assert.match(got.text, /\| Eoptolink Technology \| `300502\.SZ` \|/, "股票代码要留在表里");
});
