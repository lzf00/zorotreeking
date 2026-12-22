# 证据化周报实施计划

> **执行要求：** 使用 subagent-driven-development（推荐）或 executing-plans，按任务逐项实施；步骤用复选框跟踪。

**目标：** 把「本周看点」从自由生成的散文和日期目录，改成可复算导览、文章级精选与可折叠完整索引，并统一自动内容、英文链接和首页头条口径。

**架构：** 周报仍在构建前由脚本生成，不增加运行时依赖。精选直接读取 `ai-archive.json`，用本期实际 AI 日报日期过滤，再复用 canonical URL 去重和 `selectPicks`；正文导览只做计数，不调用 LLM。

**技术栈：** TypeScript、Astro、MDX、Node test runner、既有 AI 评分库。

> **完成状态（2026-12-22 复核）：** 全部步骤完成。功能提交变基后为 `b2420f532546fef4f25ea0633fc49c58257280e9`，最终生产提交为 `4062f7f43b1e33ea323f86d776e2cf0be44473a6`，Action `50821367300` Success。完整门禁 1264/1264；生产首页人写头条、AI 中英 W51/W50/W49 分区、W51 无 JS 键盘操作和英文链接均通过。生产实测与本地重量分开记录，未把不同周或折叠显示写成性能提升。

---

## 文件边界

- 修改 `scripts/weekly-roundup.ts`：收集、精选、渲染、写文件的单一入口；仅直接执行时运行 `main()`。
- 新建 `scripts/lib/weekly-links.ts`：英文 weekly 链接和 Original 标记的机械修正。
- 新建 `tests/weekly-roundup.test.ts`、`tests/weekly-links.test.ts`：纯函数契约。
- 修改 `scripts/translate-digest.ts`：weekly 英文写盘前调用链接修正，并保留 details/summary。
- 修改 `src/lib/home-selection.ts`、`scripts/check-home-featured.mjs`、`tests/home-selection.test.ts`、`tests/home-featured.test.ts`：weekly 不得成为人写头条。
- 修改 `src/pages/ai/index.astro`、`src/pages/en/ai/index.astro`：周报与原创笔记分区。
- 修改 `.github/workflows/weekly-roundup.yml`：生成前重建 AI 索引。
- 重建 `src/content/ai/weekly-2026-W51.{zh,en}.mdx`；历史 `weekly-*.en.mdx` 只做链接/自动标记机械迁移。

### 任务 1：精选和英文链接先写失败测试

**文件：** 新建 `tests/weekly-roundup.test.ts`、`tests/weekly-links.test.ts`

- [x] **步骤 1：写精选契约测试**

```ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { selectWeeklyHighlights } from "../scripts/weekly-roundup.ts";

const item = (d: string, u: string, s: string, score: number) => ({
  d, t: `title ${u}`, u, s, score, band: "must" as const, topic: "agents", e: [],
});

test("精选只属于本期，canonical URL 去重，同源最多两条", () => {
  const archive = { topics: { agents: [
    item("2026-12-14", "https://a.test/p?id=1", "arxiv", 90),
    item("2026-12-15", "https://a.test/p?id=1&utm_source=x", "arxiv", 91),
    item("2026-12-16", "https://a.test/2", "arxiv", 89),
    item("2026-12-17", "https://a.test/3", "arxiv", 88),
    item("2026-12-17", "https://b.test/4", "qbitai", 87),
    item("2026-12-17", "https://c.test/5", "hf-blog", 86),
    item("2026-12-17", "https://d.test/6", "openai-blog", 85),
    item("2026-12-21", "https://b.test/outside", "qbitai", 100),
  ] } };
  const picked = selectWeeklyHighlights(archive, new Set(["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17"]), 4);
  assert.equal(picked.length, 4);
  assert.equal(picked[0].score, 91);
  assert.ok(!picked.some((entry) => entry.u.includes("outside")));
  assert.ok(picked.filter((entry) => entry.s === "arxiv").length <= 2);
});

test("本期没有必读条目就返回空数组，不降档充数", () => {
  const archive = { topics: { agents: [{ ...item("2026-12-14", "https://a.test/ref", "arxiv", 20), band: "ref" as const }] } };
  assert.deepEqual(selectWeeklyHighlights(archive, new Set(["2026-12-14"])), []);
});
```

- [x] **步骤 2：写英文链接测试**

```ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { localizeWeeklyEnglish } from "../scripts/lib/weekly-links.ts";

test("英文周报只改中文内容链接，不影响外链、中文链接和已有英文链接", () => {
  const input = "[AI](/ai/digest-x/) [投](/invest/digest-x/) [外](https://a.test/ai/x) [EN](/en/ai/digest-x/)";
  const out = localizeWeeklyEnglish(input);
  assert.match(out, /\[AI\]\(\/en\/ai\/digest-x\/\)/);
  assert.match(out, /\[投\]\(\/en\/invest\/digest-x\/\)/);
  assert.match(out, /\[外\]\(https:\/\/a\.test\/ai\/x\)/);
  assert.match(out, /\[EN\]\(\/en\/ai\/digest-x\/\)/);
});

test("自动市场复盘不再标 Original", () => {
  assert.ok(!localizeWeeklyEnglish("- [Recap](/invest/market-recap-x/) · Original").includes("Original"));
});
```

- [x] **步骤 3：确认失败**

运行：`node --import tsx --test tests/weekly-roundup.test.ts tests/weekly-links.test.ts`
预期：FAIL，两个导出尚不存在。

### 任务 2：实现确定性精选和链接修正

**文件：** 修改 `scripts/weekly-roundup.ts`；新建 `scripts/lib/weekly-links.ts`

- [x] **步骤 1：实现链接纯函数**

```ts
export function localizeWeeklyEnglish(markdown: string): string {
  return markdown
    .replace(/\]\(\/(ai|invest)\//g, "](/en/$1/")
    .split("\n")
    .map((line) => line.includes("market-recap-") ? line.replace(/ · (?:原创|Original)/g, "") : line)
    .join("\n");
}
```

- [x] **步骤 2：在周报入口加入精选类型和纯函数**

```ts
import { canonicalUrl } from "./lib/digest-freshness.ts";
import { selectPicks } from "./lib/ai-topics.ts";

export type WeeklyArchiveItem = {
  d: string; t: string; tEn?: string; u: string; s: string;
  score: number; band: "must" | "worth" | "ref"; topic: string; e: string[];
};

export function selectWeeklyHighlights(
  archive: { topics: Record<string, WeeklyArchiveItem[]> },
  digestDates: ReadonlySet<string>,
  limit = 6,
): WeeklyArchiveItem[] {
  const byUrl = new Map<string, WeeklyArchiveItem>();
  for (const item of Object.values(archive.topics).flat()) {
    if (!digestDates.has(item.d) || item.band !== "must") continue;
    const key = canonicalUrl(item.u);
    const seen = byUrl.get(key);
    if (!seen || item.score > seen.score || (item.score === seen.score && item.d > seen.d)) byUrl.set(key, item);
  }
  return selectPicks([...byUrl.values()], { limit, maxPerSource: 2 });
}
```

- [x] **步骤 3：让收集函数可注入时间**

把签名和 cutoff 改为：

```ts
export async function collectRecent(daysBack: number, now = new Date()): Promise<Item[]> {
  const cutoff = now.getTime() - daysBack * 86400000;
```

给 `Item` 增加 `isRecap: boolean`，收集时写入：

```ts
isRecap: tagsRaw.includes("market-recap") || fm.translationKey.startsWith("market-recap-"),
```

- [x] **步骤 4：确认精选/链接测试通过**

运行：`node --import tsx --test tests/weekly-roundup.test.ts tests/weekly-links.test.ts`
预期：全部通过。

### 任务 3：替换自由观察文为两层周报

**文件：** 修改 `scripts/weekly-roundup.ts`；扩充 `tests/weekly-roundup.test.ts`

- [x] **步骤 1：增加渲染契约测试**

```ts
test("渲染只有可复算导览、精选和 details；自动复盘不叫原创", async () => {
  const { renderWeekly } = await import("../scripts/weekly-roundup.ts");
  const posts = [{
    collection: "invest", key: "market-recap-2026-12-18", title: "市场复盘",
    description: "", date: new Date("2026-12-18T00:00:00Z"), isDigest: false, isRecap: true,
  }];
  const html = renderWeekly({ items: posts, highlights: [], weekStr: "2026-W51", dateStr: "2026-12-20" });
  assert.match(html, /## 本周导览/);
  assert.match(html, /本期没有足够的可核验精选/);
  assert.match(html, /<details>/);
  assert.doesNotMatch(html, /原创|北向|主力资金|接近六成|站长本周观察/);
});
```

- [x] **步骤 2：删除 LLM 观察生成，新增固定结构渲染**

删除 `chat` 导入与 `generateObservation`。新增导出函数，完整输出以下结构（frontmatter 保留既有字段，description 改为实际期数，不再写“站长本周观察”）：

```ts
export function renderWeekly(input: {
  items: Item[]; highlights: WeeklyArchiveItem[]; weekStr: string; dateStr: string;
}): string {
  const { items, highlights, weekStr, dateStr } = input;
  const count = (collection: string) => items.filter((item) => item.collection === collection).length;
  const lines = [
    "---", "lang: zh", `translationKey: weekly-${weekStr}`, `title: "本周看点 · ${weekStr}"`,
    `description: "${items.length} 期更新 · AI ${count("ai")} · 投资 ${count("invest")} · 徒步 ${count("hike")}"`,
    `date: ${dateStr}`, "tags: [weekly, auto, roundup]", "category: thoughts", "draft: false", "---", "",
    "## 本周导览", "",
    `本周共收录 ${items.length} 期更新：AI ${count("ai")}、投资 ${count("invest")}、徒步 ${count("hike")}。精选只来自本期 AI 日报中已评分、去重的条目；其余更新按日期完整保留。`, "",
    "## 本周精选", "",
  ];
  if (highlights.length === 0) lines.push("本期没有足够的可核验精选。", "");
  for (const item of highlights) lines.push(`- [${item.t}](${item.u}) · ${item.s} · ${item.score} 分 · [所属日报](/ai/digest-${item.d}/)`);
  lines.push("", "## 本周全部更新", "", "<details>", `<summary>展开查看 ${items.length} 期更新</summary>`, "");
  for (const item of items) {
    const date = item.date.toISOString().slice(0, 10);
    const flag = item.isDigest ? " · 自动汇总" : item.isRecap ? " · 自动复盘" : " · 原创";
    lines.push(`- [${item.title}](/${item.collection}/${item.key}/) · ${date}${flag}`);
  }
  lines.push("", "</details>", "");
  return lines.join("\n");
}
```

- [x] **步骤 3：main 支持指定日期和强制重建**

```ts
const dateArg = process.argv.find((arg) => arg.startsWith("--date="))?.slice(7);
const today = dateArg && /^\d{4}-\d{2}-\d{2}$/.test(dateArg) ? new Date(`${dateArg}T12:00:00Z`) : new Date();
const force = process.argv.includes("--force");
const items = await collectRecent(7, today);
const archive = JSON.parse(await fs.readFile(path.join(ROOT, "src/data/ai-archive.json"), "utf8"));
const digestDates = new Set(items.filter((item) => item.collection === "ai" && item.key.startsWith("digest-")).map((item) => item.date.toISOString().slice(0, 10)));
const highlights = selectWeeklyHighlights(archive, digestDates);
const markdown = renderWeekly({ items, highlights, weekStr, dateStr: today.toISOString().slice(0, 10) });
```

已存在时仍跳过，除非 `force === true`。文件末尾改为只在直接执行时运行：

```ts
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error); process.exit(1); });
}
```

- [x] **步骤 4：weekly workflow 在生成前重建索引**

在 `Run weekly roundup` 前加入：

```yaml
      - name: Refresh AI archive before weekly selection
        run: npm run build:ai-index
```

删除该步骤不再需要的 LLM 环境变量；提交时同时暂存 `src/data/ai-index.json src/data/ai-archive.json`，若只有索引时间无关变化则按现有 diff 规则处理。

- [x] **步骤 5：跑测试**

运行：`node --import tsx --test tests/weekly-roundup.test.ts tests/weekly-links.test.ts tests/ai-index.test.ts`
预期：全部通过。

### 任务 4：统一自动内容和首页头条口径

**文件：** 修改 `src/lib/home-selection.ts`、`scripts/check-home-featured.mjs`、两份对应测试

- [x] **步骤 1：先把错误预期改成失败测试**

`tests/home-featured.test.ts` 的合法头条改为 `/note/`，并新增：

```ts
test("weekly 是自动汇总，不能占据人写头条", () => {
  assert.equal(judgeFeatured(["/ai/weekly-2026-W46/", "/ai/digest-2026-11-25/", "/photo/x/"]).length, 1);
});
```

`tests/home-selection.test.ts` 新增：

```ts
test("weekly 不参与人写头条竞争", () => {
  assert.equal(isAutoReport({ data: { translationKey: "weekly-2026-W46", tags: ["weekly", "auto"], date: new Date() } }), true);
});
```

- [x] **步骤 2：实现最小修复**

`isAutoReport` 返回值加入：

```ts
post.data.translationKey.startsWith("weekly-") || tags.includes("weekly")
```

`AUTO_HREF_PREFIXES` 加入：

```js
"/ai/weekly-",
```

- [x] **步骤 3：跑测试**

运行：`node --import tsx --test tests/home-selection.test.ts tests/home-featured.test.ts tests/auto-disclosure.test.ts`
预期：全部通过，三张精选卡规则不变。

### 任务 5：AI 栏目把周报与原创分区

**文件：** 修改 `src/pages/ai/index.astro`、`src/pages/en/ai/index.astro`

- [x] **步骤 1：拆分数据**

两种语言都使用：

```ts
const isWeekly = (p: { data: { translationKey: string } }) => p.data.translationKey.startsWith("weekly-");
const weeklies = all.filter(isWeekly);
const posts = all.filter(p => !isDigest(p) && !isWeekly(p));
const digests = all.filter(isDigest);
```

- [x] **步骤 2：在原创笔记前插入周报区**

中文标题为 `本周看点`，右侧写 `自动汇总 · {weeklies.length} 期`；英文为 `Weekly highlights` / `Auto-summarised · {weeklies.length} issues`。复用当前 `PostCard`（中文）和现有英文列表样式，链接继续走 `pathWithLang`，不新增字体或客户端脚本。

- [x] **步骤 3：构建检查**

运行：`npm run build`
预期：`/ai/` 与 `/en/ai/` 都出现独立周报区，原创笔记数量为 0 或真实人写数量，不含 weekly。

### 任务 6：迁移英文链接并重建 W51

**文件：** 修改 `scripts/translate-digest.ts`、全部 `src/content/ai/weekly-*.en.mdx`、W51 中英文

- [x] **步骤 1：翻译写盘前统一修正**

导入 `localizeWeeklyEnglish`，把最终写盘内容改为：

```ts
const localized = rel.startsWith("ai/weekly-") ? localizeWeeklyEnglish(sanitized) : sanitized;
await fs.writeFile(dstPath, localized + (localized.endsWith("\n") ? "" : "\n"), "utf-8");
```

翻译系统提示的保留标签列表加入 `<details> / <summary>`。

- [x] **步骤 2：重建 W51 中文**

运行：`npx tsx scripts/weekly-roundup.ts --date=2026-12-20 --force`
预期：W51 出现导览、至多 6 条本期精选和 details；没有旧观察文及自动复盘“原创”。

- [x] **步骤 3：同步重建 W51 英文**

优先运行 `npx tsx scripts/translate-digest.ts --all --limit=1 --expect=weekly-2026-W51`，使用本地已有密钥且不得打印密钥。若环境没有密钥，不得留下中英结构不一致：根据同一份 W51 中文和 archive 的 `tEn` 写完英文镜像后再继续。

- [x] **步骤 4：机械迁移历史英文周报**

对每个 `src/content/ai/weekly-*.en.mdx` 调用 `localizeWeeklyEnglish`，不改其他文字。新增内容测试：所有英文 weekly 中 `](/ai/`、`](/invest/` 均为 0，市场复盘行不含 Original。

- [x] **步骤 5：回归并提交**

运行：`npm test && npm run build && node scripts/check-home-featured.mjs`
预期：0 fail；W51 中/英均生成；首页第一卡不是 weekly。

```bash
git add scripts/weekly-roundup.ts scripts/lib/weekly-links.ts scripts/translate-digest.ts \
  tests/weekly-roundup.test.ts tests/weekly-links.test.ts tests/home-selection.test.ts tests/home-featured.test.ts \
  src/lib/home-selection.ts scripts/check-home-featured.mjs src/pages/ai/index.astro src/pages/en/ai/index.astro \
  .github/workflows/weekly-roundup.yml src/content/ai/weekly-*.mdx
git commit -m "feat(weekly): 用可核验精选替代无依据观察文"
```

### 任务 7：发布并核对真实页面

- [x] **步骤 1：同步、完整门禁、推送**

运行：`git pull --rebase origin main && npm run gate && git push origin HEAD:main`。rebase 若带入新日报，先重建索引，避免再次触发同一个新鲜度失败。

- [x] **步骤 2：核对线上内容**

等 `/deploy-meta.json` 到目标提交后，请求 W51 中/英、`/ai/`、`/en/ai/` 和首页：全部 200；首页没有 weekly 人写头条；英文 W51 正文没有中文内容链接；精选原文和所属日报链接均有效。

- [x] **步骤 3：保存前后重量证据**

对 W51 记录 raw、gzip、开始标签数，与本轮优化前线上 W50 的 157967 B、约 33.9 KB gzip、385 个开始标签分开标注“不同周，仅作预算参照”，不冒充同页性能提升。
