import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { sectorName } from "../src/lib/market-i18n";

const REQUIRED = {
  "开发区": "Development Zones", "汽车制造": "Automobiles", "纺织机械": "Textile Machinery", "机械行业": "Machinery",
  "其它行业": "Other Industries", "仪器仪表": "Instruments", "发电设备": "Power Generation Equipment", "摩托车": "Motorcycles",
  "电子信息": "Electronic Information", "传媒娱乐": "Media & Entertainment", "酿酒行业": "Alcoholic Beverages", "食品行业": "Food",
  "酒店旅游": "Hotels & Travel", "家电行业": "Home Appliances", "农药化肥": "Pesticides & Fertilizers", "煤炭行业": "Coal",
  "石油行业": "Oil & Gas", "陶瓷行业": "Ceramics",
  "金融行业": "Financials",
  "公路桥梁": "Highways & Bridges",
  "飞机制造": "Aircraft Manufacturing",
  "物资外贸": "Trading & Foreign Trade",
  "生物制药": "Biopharmaceuticals",
  "综合行业": "Conglomerates",
  "电子器件": "Electronic Devices",
  "塑料制品": "Plastics",
  "玻璃行业": "Glass",
  "印刷包装": "Printing & Packaging",
  "次新股": "Newly Listed Stocks",
  "电力行业": "Utilities",
  "供水供气": "Water & Gas Utilities",
  "钢铁行业": "Steel",
  "商业百货": "Department Stores",
  "餐饮": "Restaurants",
  "横向通用软件": "General-Purpose Software",
  "其他计算机设备": "Other Computer Equipment",
  "其他饰品": "Other Accessories",
  "通信网络设备及器件": "Telecom Network Equipment",
  "通信线缆及配套": "Telecom Cables",
  "文字媒体": "Text Media",
  "其他专业工程": "Other Professional Engineering",
  "其他医疗服务": "Other Healthcare Services",
  "金属制品": "Metal Products",
  "游戏Ⅲ": "Gaming III",
  "游戏Ⅱ": "Gaming II",
  "膜材料": "Membrane Materials",
  "调味发酵品Ⅲ": "Seasonings & Fermented Products III",
  "调味发酵品Ⅱ": "Seasonings & Fermented Products II",
} as const;

test("当前 48 个板块在 Python 与 TS 同步覆盖且领涨股策略不变", () => {
  const names = Object.keys(REQUIRED);
  assert.equal(names.length, 48, "REQUIRED 必须恰好覆盖原有 33 项和新增 15 项");
  const out = execFileSync("python3", ["-c", `import json, sys
sys.path.insert(0, 'scripts/wind')
import finance_names as f
keys = json.loads(sys.argv[1]) + ["高新发展"]
print(json.dumps({k: f.en_name(k) for k in keys}, ensure_ascii=False))`, JSON.stringify(names)], {
    cwd: new URL("..", import.meta.url).pathname, encoding: "utf8", env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
  });
  const py = JSON.parse(out) as Record<string, string>;
  for (const [zh, en] of Object.entries(REQUIRED)) {
    assert.equal(py[zh], en, `Python ${zh}`); assert.equal(sectorName(zh, "en"), en, `TS ${zh}`);
  }
  assert.equal(py["高新发展"], "高新发展", "不得编造领涨股英文名");
});

test("常见申万板块在英文页有译文", () => {
  assert.equal(sectorName("银行", "en"), "Banks");
  assert.equal(sectorName("分立器件", "en"), "Discrete Devices");
  assert.equal(sectorName("集成电路封测", "en"), "IC Packaging & Testing");
  assert.equal(sectorName("半导体设备", "en"), "Semiconductor Equipment");
  assert.equal(sectorName("化妆品", "en"), "Cosmetics");
});

test("中文页永远显示原名，不翻译", () => {
  assert.equal(sectorName("分立器件", "zh"), "分立器件");
  assert.equal(sectorName("银行", "zh"), "银行");
});

test("没收录的板块回落到中文原名，而不是空串或英文占位", () => {
  assert.equal(sectorName("某个未来才出现的新板块", "en"), "某个未来才出现的新板块");
  assert.equal(sectorName("", "en"), "—");
  assert.equal(sectorName(null, "en"), "—");
  assert.equal(sectorName(undefined, "zh"), "—");
});

test("译文是纯 ASCII，避免英文页里冒中文", async () => {
  const src = await readFile(new URL("../src/lib/market-i18n.ts", import.meta.url), "utf8");
  const start = src.indexOf("const SECTOR_NAMES_EN");
  const block = src.slice(start, src.indexOf("};", start));
  const values = [...block.matchAll(/:\s*"([^"]+)"/g)].map((m) => m[1]);
  assert.ok(values.length >= 80, `译文条数太少：${values.length}`);
  for (const value of values) {
    assert.match(value, /^[\x20-\x7E]+$/, `译文含非 ASCII 字符：${value}`);
  }
});

test("看板把 lang 传到了板块列表，英文页才会翻译", async () => {
  // 第 236 轮：板块榜搬到共享渲染器，lang 一路传到 sectorName()
  const src = await readFile(new URL("../src/lib/invest-widgets-view.ts", import.meta.url), "utf8");
  assert.match(src, /sectorName\(item\.name, lang\)/);
  assert.equal((src.match(/sectorList\(/g) ?? []).length, 3, "sectorList 定义 + 两个列表各一次");
  assert.match(src, /renderSectorRanking[\s\S]{0,600}options\.lang/, "渲染入口要把 lang 传下去");
});
