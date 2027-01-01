import assert from "node:assert/strict";
import test from "node:test";

import * as digestFetch from "../scripts/digest-fetch.ts";
import { fetchAnthropicNews } from "../scripts/digest-sources/ai-anthropic.ts";
import * as aiIndex from "../scripts/build-ai-index.ts";
import { scoreItem } from "../scripts/lib/ai-topics.ts";
import { summaryHealth } from "../scripts/lib/digest-collect.ts";

type SummaryKind = "llm" | "source-excerpt" | "none";
type SummaryResult = {
  text: string;
  ok: boolean;
  summaryKind: SummaryKind;
  excerpt: string;
  attempted: boolean;
};
type Summarize = (source: string, options: { kind: "paper" | "news" }) => Promise<string>;
type SummarizeSafe = (
  text: string,
  kind: "paper" | "news",
  fallback?: string,
  options?: { title?: string; summarize?: Summarize },
) => Promise<SummaryResult>;

function summarizeSafe(...args: Parameters<SummarizeSafe>): ReturnType<SummarizeSafe> {
  return (digestFetch as unknown as { summarizeSafe: SummarizeSafe }).summarizeSafe(...args);
}

function summaryCountsAsFailure(summary: Pick<SummaryResult, "summaryKind" | "attempted">): boolean {
  return (digestFetch as unknown as {
    summaryCountsAsFailure: (value: Pick<SummaryResult, "summaryKind" | "attempted">) => boolean;
  }).summaryCountsAsFailure(summary);
}

function summaryModeLabel(
  summaries: Array<Pick<SummaryResult, "summaryKind">>,
  llmLabel?: "AI 摘要" | "AI 改写",
): string {
  return (digestFetch as unknown as {
    summaryModeLabel: (
      values: Array<Pick<SummaryResult, "summaryKind">>,
      label?: "AI 摘要" | "AI 改写",
    ) => string;
  }).summaryModeLabel(summaries, llmLabel);
}

function applyFreshness<T extends { url: string; publishedAt?: string; source?: string }>(
  items: T[],
  recent: Set<string>,
  today: string,
  skipAgeSources: string[],
  label: string,
): T[] {
  return (digestFetch as unknown as {
    applyFreshness: (
      values: T[],
      recentUrls: Set<string>,
      date: string,
      skipAge: string[],
      streamLabel: string,
    ) => T[];
  }).applyFreshness(items, recent, today, skipAgeSources, label);
}

function renderDigestSummary(result: SummaryResult): string[] {
  return (digestFetch as unknown as {
    renderDigestSummary: (value: SummaryResult) => string[];
  }).renderDigestSummary(result);
}

function scoringSummary(item: { summary: string; summaryKind?: SummaryKind }): string {
  return (aiIndex as unknown as {
    summaryForScoring: (value: { summary: string; summaryKind?: SummaryKind }) => string;
  }).summaryForScoring(item);
}

function digestWithSummary(result: SummaryResult): string {
  return [
    "---",
    "date: 2026-12-31",
    "---",
    "",
    '## <a href="https://arxiv.org/abs/2612.01111" target="_blank" rel="noopener">Evidence Paper</a>',
    "",
    "*HF ★ 8 · Researcher*",
    "",
    ...renderDigestSummary(result),
    '<FeedbackButtons slug="item:evidence" />',
  ].join("\n");
}

test("abstract 缺失或等于标题时不调用摘要模型，也不把标题复读成摘要", async () => {
  for (const fallback of ["", "Evidence Paper"]) {
    let calls = 0;
    const result = await summarizeSafe(
      `Title: Evidence Paper\n\nAbstract:\n${fallback}`,
      "paper",
      fallback,
      {
        title: "Evidence Paper",
        summarize: async () => {
          calls += 1;
          return "模型不该被调用。";
        },
      },
    );
    assert.equal(calls, 0);
    assert.equal(result.text, "");
    assert.equal(result.ok, false);
    assert.equal(result.summaryKind, "none");
    assert.equal(result.excerpt, fallback, "原始 excerpt 即使无可用证据也应保留");
    assert.equal(result.attempted, false, "主动跳过不能计为一次模型失败");
  }
});

test("全部 source-excerpt 是可用回退，AI 和 invest 都可以继续出稿", async () => {
  const summaries = [
    await summarizeSafe("Title: Evidence Paper\n\nAbstract:\nSource evidence", "paper", "Source evidence", {
      title: "Evidence Paper",
      summarize: async () => "",
    }),
    await summarizeSafe("Evidence News\n\nSource evidence", "news", "Source evidence", {
      title: "Evidence News",
      summarize: async () => "",
    }),
  ];
  assert.deepEqual(summaries.map((summary) => summary.summaryKind), ["source-excerpt", "source-excerpt"]);
  assert.deepEqual(summaries.map((summary) => summary.attempted), [true, true]);
  for (const stream of ["ai", "invest"] as const) {
    const failed = summaries.filter(summaryCountsAsFailure).length;
    assert.equal(failed, 0);
    assert.equal(summaryHealth(stream, failed, summaries.length).fatal, false);
  }
});

test("全部 none 且确实尝试过模型时仍然超过失败阈值", () => {
  const summaries: SummaryResult[] = [
    { text: "", ok: false, summaryKind: "none", excerpt: "", attempted: true },
    { text: "", ok: false, summaryKind: "none", excerpt: "", attempted: true },
  ];
  for (const stream of ["ai", "invest"] as const) {
    const failed = summaries.filter(summaryCountsAsFailure).length;
    assert.equal(failed, 2);
    assert.equal(summaryHealth(stream, failed, summaries.length).fatal, true);
  }
});

test("title-only 主动跳过模型，不会误计为摘要失败", async () => {
  let calls = 0;
  const summary = await summarizeSafe("Title: Evidence Paper\n\nAbstract:\nEvidence Paper", "paper", "Evidence Paper", {
    title: "Evidence Paper",
    summarize: async () => {
      calls += 1;
      return "不应生成";
    },
  });
  assert.equal(calls, 0);
  assert.equal(summary.summaryKind, "none");
  assert.equal(summary.attempted, false);
  assert.equal(summaryCountsAsFailure(summary), false);
  assert.equal(summaryHealth("ai", [summary].filter(summaryCountsAsFailure).length, 1).fatal, false);
});

test("摘要模式文案如实区分全 LLM、全原文回退和混合模式", () => {
  const llm = { summaryKind: "llm" } as const;
  const excerpt = { summaryKind: "source-excerpt" } as const;
  const none = { summaryKind: "none" } as const;
  assert.equal(summaryModeLabel([llm, llm]), "AI 摘要");
  assert.equal(summaryModeLabel([llm], "AI 改写"), "AI 改写", "投资全 LLM 保留原有改写文案");
  assert.equal(summaryModeLabel([excerpt, excerpt]), "原文摘录");
  assert.equal(summaryModeLabel([excerpt, none]), "原文摘录", "无 LLM 时不能宣称 AI 摘要或豆包改写");
  assert.equal(summaryModeLabel([llm, excerpt, none]), "AI 摘要与原文摘录");
});

test("只有重复项、没有 stale 可补位时必须停止出稿", () => {
  const items = [
    { url: "https://example.com/duplicate-1", publishedAt: "2026-12-31" },
    { url: "https://example.com/duplicate-2", publishedAt: "2026-12-31" },
  ];
  const recent = new Set(items.map((item) => item.url));
  assert.throws(
    () => applyFreshness(items, recent, "2027-01-01", [], "AI 测试"),
    /低于最少 3 条，不出稿/,
  );
});

test("stale 非重复条目可以补足到最低数量", () => {
  const items = [
    { url: "https://example.com/fresh", publishedAt: "2026-12-31" },
    { url: "https://example.com/stale-1", publishedAt: "2026-12-01" },
    { url: "https://example.com/stale-2", publishedAt: "2026-12-01" },
  ];
  const selected = applyFreshness(items, new Set(), "2027-01-01", [], "AI 测试");
  assert.equal(selected.length, 3);
  assert.deepEqual(selected.map((item) => item.url), items.map((item) => item.url));
});

test("topUp 后非 stale 条目仍不足最低数量时也必须停止出稿", () => {
  const items = [
    { url: "https://example.com/fresh-1", publishedAt: "2026-12-31" },
    { url: "https://example.com/fresh-2", publishedAt: "2026-12-31" },
  ];
  assert.throws(
    () => applyFreshness(items, new Set(), "2027-01-01", [], "投资测试"),
    /低于最少 3 条，不出稿/,
  );
});

test("Anthropic 缺 OG description 时保留 canonical URL，但不再用标题伪装 abstract", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url === "https://www.anthropic.com/news") {
      return new Response('<a href="/news/evidence-post">Evidence Post</a>', { status: 200 });
    }
    if (url === "https://www.anthropic.com/news/evidence-post") {
      return new Response('<meta property="og:title" content="Evidence Post | Anthropic">', { status: 200 });
    }
    throw new Error(`unexpected fetch: ${url}`);
  };

  const items = await fetchAnthropicNews(1);
  assert.equal(items.length, 1);
  assert.equal(items[0].url, "https://www.anthropic.com/news/evidence-post");
  assert.equal(items[0].abstract, "");
});

test("元评论被现有检查拦截并回退到原文，原始 excerpt 不丢失", async () => {
  const excerpt = "We introduce a stable method.\n\nIt reports ablations.";
  let calls = 0;
  const result = await summarizeSafe(`Title: Evidence Paper\n\nAbstract:\n${excerpt}`, "paper", excerpt, {
    title: "Evidence Paper",
    summarize: async () => {
      calls += 1;
      return "当前您提供的材料仅显示这是一项研究。";
    },
  });

  assert.equal(calls, 1);
  assert.equal(result.ok, false);
  assert.equal(result.summaryKind, "source-excerpt");
  assert.equal(result.excerpt, excerpt);
  assert.match(result.text, /We introduce a stable method/);
  assert.doesNotMatch(result.text, /当前您提供/);
});

test("摘要中的数字或数字单位组合无法回溯时退回原文", async () => {
  const excerpt = "The method uses 8 GPUs and achieves 42% accuracy.";
  for (const output of [
    "该方法使用 8 张 GPU，准确率达到 99%。",
    "该方法使用 8 TB 显存，准确率达到 42%。",
    "该方法使用 8 张 TPU，准确率达到 42%。",
  ]) {
    const result = await summarizeSafe(`Title: Evidence Paper\n\nAbstract:\n${excerpt}`, "paper", excerpt, {
      title: "Evidence Paper",
      summarize: async () => output,
    });
    assert.equal(result.ok, false, output);
    assert.equal(result.summaryKind, "source-excerpt", output);
    assert.equal(result.text.includes("99%"), false);
    assert.equal(result.text.includes("8 TB"), false);
    assert.equal(result.excerpt, excerpt);
  }
});

test("数字正负号必须可回溯，不能把来源 -42% 改写成 +42%", async () => {
  const excerpt = "The benchmark reports a -42% change in accuracy.";
  const result = await summarizeSafe(`Title: Evidence Paper\n\nAbstract:\n${excerpt}`, "paper", excerpt, {
    title: "Evidence Paper",
    summarize: async () => "基准的准确率变化为 +42%。",
  });
  assert.equal(result.ok, false);
  assert.equal(result.summaryKind, "source-excerpt");
  assert.equal(result.excerpt, excerpt);
});

test("相同数字也不能跨单位换义：8 GPUs 不能改写成速度提升 8 倍", async () => {
  const excerpt = "The method uses 8 GPUs and achieves 42% accuracy.";
  const result = await summarizeSafe(`Title: Evidence Paper\n\nAbstract:\n${excerpt}`, "paper", excerpt, {
    title: "Evidence Paper",
    summarize: async () => "速度提升 8 倍，准确率达到 42%。",
  });
  assert.equal(result.ok, false);
  assert.equal(result.summaryKind, "source-excerpt");
  assert.equal(result.excerpt, excerpt);
});

test("合法单位别名替换仍通过：GPU、倍、百分比、pp 与 count", async () => {
  const cases = [
    {
      excerpt: "The method is 2x faster, uses 8 GPUs and achieves 42 percent accuracy.",
      output: "速度提升 2 倍，使用 8 张 GPU，准确率为 42 百分比。",
    },
    {
      excerpt: "The report lists 3 counts and a 2 percentage points change.",
      output: "报告列出 3 个计数和 2 个百分点的变化。",
    },
  ];
  for (const { excerpt, output } of cases) {
    const result = await summarizeSafe(`Title: Evidence Paper\n\nAbstract:\n${excerpt}`, "paper", excerpt, {
      title: "Evidence Paper",
      summarize: async () => output,
    });
    assert.equal(result.ok, true, output);
    assert.equal(result.summaryKind, "llm");
    assert.equal(result.excerpt, excerpt);
  }
});

test("货币和时间单位不得被省略或跨义改写", async () => {
  const cases = [
    {
      excerpt: "The training run cost $8 million.",
      output: "这次训练花费了 8 亿美元。",
    },
    {
      excerpt: "The method uses 8 GPUs.",
      output: "训练持续 8 年。",
    },
  ];
  const results: SummaryResult[] = [];
  for (const { excerpt, output } of cases) {
    results.push(await summarizeSafe(`Title: Evidence Paper\n\nAbstract:\n${excerpt}`, "paper", excerpt, {
      title: "Evidence Paper",
      summarize: async () => output,
    }));
  }
  assert.deepEqual(results.map((result) => result.ok), [false, false]);
  assert.deepEqual(results.map((result) => result.summaryKind), ["source-excerpt", "source-excerpt"]);
});

test("无单位数字不能匹配 GPU、年、美元或未知单位", async () => {
  const cases = [
    { excerpt: "The method uses 8 GPUs.", output: "数量为 8。" },
    { excerpt: "Training lasted 8 years.", output: "持续值为 8。" },
    { excerpt: "The price is $8.", output: "价格为 8。" },
    { excerpt: "The method uses 8 GPUs.", output: "训练持续 8 光年。" },
    { excerpt: "The report lists 8 counts.", output: "报告有 8 未知单位)。" },
    { excerpt: "The dataset has 8 million rows.", output: "数据集有 8 百万亿行。" },
  ];
  const results: SummaryResult[] = [];
  for (const { excerpt, output } of cases) {
    results.push(await summarizeSafe(`Title: Evidence Paper\n\nAbstract:\n${excerpt}`, "paper", excerpt, {
      title: "Evidence Paper",
      summarize: async () => output,
    }));
  }
  assert.deepEqual(results.map((result) => result.ok), [false, false, false, false, false, false]);
});

test("时间、数量级、货币及通用 count 的合法别名仍可回溯", async () => {
  const cases = [
    {
      excerpt: "The run lasted 1 year, 2 months, 3 days, 4 weeks, 5 hours, 6 minutes and 7 seconds.",
      output: "运行持续 1 年、2 个月、3 天、4 周、5 小时、6 分钟和 7 秒。",
    },
    {
      excerpt: "The dataset has 1 thousand rows, 2 million rows and 3 billion rows.",
      output: "数据集包含 1 千行、2 百万行和 3 十亿行。",
    },
    {
      excerpt: "The training run cost $8 million.",
      output: "这次训练花费了 8 百万美元。",
    },
    {
      excerpt: "The report lists 8 counts.",
      output: "报告数量为 8。",
    },
  ];
  for (const { excerpt, output } of cases) {
    const result = await summarizeSafe(`Title: Evidence Paper\n\nAbstract:\n${excerpt}`, "paper", excerpt, {
      title: "Evidence Paper",
      summarize: async () => output,
    });
    assert.equal(result.ok, true, output);
    assert.equal(result.summaryKind, "llm");
  }
});

test("空输出与异常共用有标记的原文 fallback", async (t) => {
  t.mock.method(console, "warn", () => {});
  const excerpt = "A reproducible benchmark with public code.";
  const outcomes = [
    async () => "",
    async () => {
      throw new Error("provider unavailable");
    },
  ];
  for (const summarize of outcomes) {
    const result = await summarizeSafe(`Title: Evidence Paper\n\nAbstract:\n${excerpt}`, "paper", excerpt, {
      title: "Evidence Paper",
      summarize,
    });
    assert.equal(result.ok, false);
    assert.equal(result.attempted, true);
    assert.equal(result.summaryKind, "source-excerpt");
    assert.equal(result.excerpt, excerpt);
    assert.equal(result.text, excerpt);
    const rendered = renderDigestSummary(result).join("\n");
    assert.match(rendered, /原文摘录：A reproducible benchmark/);
    assert.doesNotMatch(rendered, /provider unavailable|请手动补充|摘要失败/);
  }
});

test("通过回溯校验的摘要保留为 llm，并在 MDX 中保存 summaryKind 与原始 excerpt", async () => {
  const excerpt = "The method uses 8 GPUs & achieves 42% accuracy.";
  const output = "方法使用 8 张 GPU，准确率提升 42%，并进行了对比实验。";
  const result = await summarizeSafe(`Title: Evidence Paper\n\nAbstract:\n${excerpt}`, "paper", excerpt, {
    title: "Evidence Paper",
    summarize: async () => output,
  });
  assert.equal(result.ok, true);
  assert.equal(result.summaryKind, "llm");
  assert.equal(result.excerpt, excerpt);

  const parsed = aiIndex.parseDigestMdx(digestWithSummary(result));
  assert.equal(parsed.items[0].summary, output);
  assert.equal(parsed.items[0].summaryKind, "llm");
  assert.equal(parsed.items[0].excerpt, excerpt);
});

test("只有校验通过的 llm 摘要进入评分，原文 fallback 不影响精选分数", () => {
  const llm = aiIndex.parseDigestMdx(digestWithSummary({
    text: "我们提出方法并进行了对比实验。",
    ok: true,
    summaryKind: "llm",
    excerpt: "We propose a method and report comparisons.",
    attempted: true,
  })).items[0];
  const fallback = aiIndex.parseDigestMdx(digestWithSummary({
    text: "We propose a method and report comparisons.",
    ok: false,
    summaryKind: "source-excerpt",
    excerpt: "We propose a method and report comparisons.",
    attempted: true,
  })).items[0];

  const base = scoreItem({ source: "arxiv", title: llm.title, summary: "" });
  const withValidatedSummary = scoreItem({ source: "arxiv", title: llm.title, summary: scoringSummary(llm) });
  const withFallback = scoreItem({ source: "arxiv", title: fallback.title, summary: scoringSummary(fallback) });
  assert.ok(withValidatedSummary.score > base.score, "校验通过的实验证据应能参与评分");
  assert.equal(withFallback.score, base.score, "未通过校验的摘要不能以原文形式反向加分");
  assert.equal(fallback.summaryKind, "source-excerpt");
  assert.equal(fallback.excerpt, "We propose a method and report comparisons.");
});
