import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { parse } from "yaml";

const sourcePath = new URL("../scripts/weekly-roundup.ts", import.meta.url);
const loadRoundup = () => import("../scripts/weekly-roundup.ts");

const item = (d: string, u: string, s: string, score: number) => ({
  d,
  t: `title ${u}`,
  u,
  s,
  score,
  band: "must" as const,
  topic: "agents",
  e: [],
});

const post = (input: {
  collection: string;
  key: string;
  title: string;
  date: string;
  isDigest: boolean;
  isRecap: boolean;
}) => ({
  ...input,
  description: "",
  date: new Date(`${input.date}T00:00:00Z`),
});

test("脚本只有直接执行时才运行 main，可被测试安全 import", async () => {
  const source = await readFile(sourcePath, "utf8");
  assert.match(
    source,
    /process\.argv\[1\]\s*&&\s*path\.resolve\(process\.argv\[1\]\)\s*===\s*fileURLToPath\(import\.meta\.url\)/,
  );
  assert.doesNotMatch(source, /^main\(\)\.catch/m);
});

test("精选只属于本期，canonical URL 去重，同源最多两条", async () => {
  const { selectWeeklyHighlights } = await loadRoundup();
  const archive = {
    topics: {
      agents: [
        item("2026-12-14", "https://a.test/p?id=1", "arxiv", 90),
        item("2026-12-15", "https://a.test/p?id=1&utm_source=x", "arxiv", 91),
        item("2026-12-16", "https://a.test/2", "arxiv", 89),
        item("2026-12-17", "https://a.test/3", "arxiv", 88),
        item("2026-12-17", "https://b.test/4", "qbitai", 87),
        item("2026-12-17", "https://c.test/5", "hf-blog", 86),
        item("2026-12-17", "https://d.test/6", "openai-blog", 85),
        item("2026-12-21", "https://b.test/outside", "qbitai", 100),
      ],
    },
  };
  const picked = selectWeeklyHighlights(
    archive,
    new Set(["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17"]),
    4,
  );
  assert.equal(picked.length, 4);
  assert.equal(picked[0].score, 91);
  assert.ok(!picked.some((entry) => entry.u.includes("outside")));
  assert.ok(picked.filter((entry) => entry.s === "arxiv").length <= 2);
});

test("周报先选本周原始观测再 canonical 去重，不沿用归档的跨期代表记录", async () => {
  const { selectWeeklyHighlights } = await loadRoundup();
  const archive = {
    topics: {
      agents: [item("2026-12-21", "https://a.test/p?id=1", "arxiv", 100)],
    },
    weeklyObservations: [
      item("2026-12-14", "https://a.test/p?id=1", "arxiv", 90),
      item("2026-12-15", "https://a.test/p?id=1&utm_source=x", "arxiv", 91),
      item("2026-12-16", "https://a.test/2", "arxiv", 89),
      item("2026-12-21", "https://a.test/outside", "arxiv", 100),
    ],
  };
  const picked = selectWeeklyHighlights(
    archive,
    new Set(["2026-12-14", "2026-12-15", "2026-12-16"]),
    3,
  );
  assert.deepEqual(picked.map((entry) => entry.score), [91, 89]);
  assert.ok(picked.every((entry) => entry.d <= "2026-12-16"));
  const builder = await readFile(new URL("../scripts/build-ai-index.ts", import.meta.url), "utf8");
  assert.match(builder, /weeklyObservations:\s*all\.filter\(\(entry\) => entry\.d >= weekFrom\)/);
});

test("单一来源不足时不溢出补位，严格保持每源最多两条", async () => {
  const { selectWeeklyHighlights } = await loadRoundup();
  const archive = {
    topics: {
      agents: Array.from({ length: 5 }, (_, index) =>
        item("2026-12-14", `https://a.test/${index}`, "arxiv", 90 - index),
      ),
    },
  };
  const picked = selectWeeklyHighlights(archive, new Set(["2026-12-14"]), 5);
  assert.equal(picked.length, 2);
  assert.deepEqual(picked.map((entry) => entry.score), [90, 89]);
});

test("本期没有必读条目就返回空数组，不降档充数", async () => {
  const { selectWeeklyHighlights } = await loadRoundup();
  const archive = {
    topics: {
      agents: [{ ...item("2026-12-14", "https://a.test/ref", "arxiv", 20), band: "ref" as const }],
    },
  };
  assert.deepEqual(selectWeeklyHighlights(archive, new Set(["2026-12-14"])), []);
});

test("collectRecent 使用注入的 now，并识别日报、周报和市场复盘", async () => {
  const { collectRecent } = await loadRoundup();
  const items = await collectRecent(7, new Date("2026-12-20T12:00:00Z"));
  const digest = items.find((entry) => entry.key === "digest-2026-12-14");
  const weekly = items.find((entry) => entry.key === "weekly-2026-W51");
  const recap = items.find((entry) => entry.key === "market-recap-2026-12-18");
  assert.equal(digest?.isDigest, true);
  assert.equal(digest?.isRecap, false);
  assert.equal(weekly?.isDigest, true);
  assert.equal(weekly?.isRecap, false);
  assert.equal(recap?.isDigest, false);
  assert.equal(recap?.isRecap, true);
  assert.equal(items.find((entry) => entry.key === "digest-2026-12-21"), undefined, "历史回补不能混入 now 之后的日报");
  assert.ok(items.every((entry) => entry.date.getTime() <= new Date("2026-12-20T12:00:00Z").getTime()));
});

test("强制重建排除当前周报自身，不错误增加期数或生成自链", async () => {
  const { collectRecent } = await loadRoundup();
  const items = await collectRecent(7, new Date("2026-12-21T12:00:00Z"), "weekly-2026-W51");
  assert.equal(items.find((entry) => entry.key === "weekly-2026-W51"), undefined);
  assert.ok(items.some((entry) => entry.key === "digest-2026-12-21"), "只能排除当前周报，不能误删同期日报");
});

test("空周仍渲染可解释空状态，脚本不依赖 LLM", async () => {
  const { renderWeekly } = await loadRoundup();
  const html = renderWeekly({ items: [], highlights: [], weekStr: "2026-W51", dateStr: "2026-12-20" });
  assert.match(html, /本周共收录 0 期更新：AI 0、投资 0、徒步 0/);
  assert.match(html, /本期没有足够的可核验精选/);
  assert.match(html, /<summary>展开查看 0 期更新<\/summary>/);
  const source = await readFile(sourcePath, "utf8");
  assert.doesNotMatch(source, /from "\.\/lib\/llm\.ts"|generateObservation/);
  assert.doesNotMatch(source, /本周没有新内容，跳过生成/);
});

test("渲染只有可复算导览、精选和 details；自动复盘不叫原创", async () => {
  const { renderWeekly } = await loadRoundup();
  const posts = [
    post({
      collection: "invest",
      key: "market-recap-2026-12-18",
      title: "市场复盘",
      date: "2026-12-18",
      isDigest: false,
      isRecap: true,
    }),
  ];
  const html = renderWeekly({ items: posts, highlights: [], weekStr: "2026-W51", dateStr: "2026-12-20" });
  assert.match(html, /## 本周导览/);
  assert.match(html, /本期没有足够的可核验精选/);
  assert.match(html, /<details>/);
  assert.doesNotMatch(html, /原创|北向|主力资金|接近六成|站长本周观察/);
});

test("日报、周报、市场复盘和原创的标签与链接各自正确", async () => {
  const { renderWeekly } = await loadRoundup();
  const items = [
    post({ collection: "ai", key: "digest-2026-12-18", title: "AI 日报", date: "2026-12-18", isDigest: true, isRecap: false }),
    post({ collection: "ai", key: "weekly-2026-W50", title: "上周周报", date: "2026-12-13", isDigest: true, isRecap: false }),
    post({ collection: "invest", key: "market-recap-2026-12-18", title: "市场复盘", date: "2026-12-18", isDigest: false, isRecap: true }),
    post({ collection: "ai", key: "agent-note", title: "手写笔记", date: "2026-12-17", isDigest: false, isRecap: false }),
  ];
  const html = renderWeekly({ items, highlights: [], weekStr: "2026-W51", dateStr: "2026-12-20" });
  assert.match(html, /- \[AI 日报\]\(\/ai\/digest-2026-12-18\/\) · 2026-12-18 · 自动汇总/);
  assert.match(html, /- \[上周周报\]\(\/ai\/weekly-2026-W50\/\) · 2026-12-13 · 自动汇总/);
  assert.match(html, /- \[市场复盘\]\(\/invest\/market-recap-2026-12-18\/\) · 2026-12-18 · 自动复盘/);
  assert.match(html, /- \[手写笔记\]\(\/ai\/agent-note\/\) · 2026-12-17 · 原创/);
});

test("精选保留原文链接，并链接到实际所属日报", async () => {
  const { renderWeekly } = await loadRoundup();
  const highlight = item("2026-12-15", "https://a.test/p?id=1&utm_source=x", "arxiv", 91);
  const html = renderWeekly({ items: [], highlights: [highlight], weekStr: "2026-W51", dateStr: "2026-12-20" });
  assert.match(html, /- \[title https:\/\/a\.test\/p\?id=1&utm_source=x\]\(https:\/\/a\.test\/p\?id=1&utm_source=x\) · arxiv · 91 分 · \[所属日报\]\(\/ai\/digest-2026-12-15\/\)/);
});

test("workflow 在生成前重建并暂存两个 AI 索引，不再注入 LLM 环境变量", async () => {
  const raw = await readFile(new URL("../.github/workflows/weekly-roundup.yml", import.meta.url), "utf8");
  const workflow = parse(raw);
  const steps = workflow.jobs["generate-and-commit"].steps as {
    id?: string;
    name?: string;
    run?: string;
    env?: Record<string, string>;
  }[];
  const refreshIndex = steps.findIndex((step) => step.run === "npm run build:ai-index");
  const roundupIndex = steps.findIndex((step) => step.run?.includes("scripts/weekly-roundup.ts"));
  assert.ok(refreshIndex >= 0, "缺少 AI 索引重建步骤");
  assert.ok(refreshIndex < roundupIndex, "索引必须在周报生成前重建");
  assert.equal(steps[roundupIndex].env, undefined);
  const commit = steps.find((step) => step.id === "commit");
  assert.match(commit?.run ?? "", /src\/data\/ai-index\.json/);
  assert.match(commit?.run ?? "", /src\/data\/ai-archive\.json/);
});
