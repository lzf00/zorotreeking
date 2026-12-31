import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  LEARN_PATHS,
  MIN_COHORT_SAMPLES,
  TOPICS,
  bandOf,
  choosePicksFrom,
  classifyTopic,
  scoreItem,
  scoreThresholds,
  selectPicks,
  sourceCuts,
} from "../scripts/lib/ai-topics.ts";
import {
  buildAiIndexArtifacts,
  guessSource,
  parseDigestMdx,
  writeFileIfChanged,
} from "../scripts/build-ai-index.ts";

test("主题分类：论文/工程/产业各归其位", () => {
  assert.equal(classifyTopic("Scaling laws for pretraining a 1T parameter MoE model"), "foundation");
  assert.equal(classifyTopic("INT4 量化与 KV cache 压缩，把推理延迟降到一半"), "reasoning");
  assert.equal(classifyTopic("Video generation with diffusion transformers"), "multimodal");
  assert.equal(classifyTopic("Building an agent with MCP tool use and RAG"), "agents");
  assert.equal(classifyTopic("新基准 benchmark 发布，榜单前三名差距缩小"), "evaluation");
  assert.equal(classifyTopic("越狱攻击与对齐红队：安全监管新规"), "safety");
  assert.equal(classifyTopic("开源权重与许可证变更，Hugging Face 数据集上新"), "opensource");
  assert.equal(classifyTopic("公司完成新一轮融资，产品正式上线并公布定价"), "industry");
  assert.equal(classifyTopic("HBM 供应紧张，智算中心与 GPU 集群扩张"), "infra");
});

test("分类兜底：一个关键词都没命中时归到「产业与产品」，不返回空", () => {
  assert.equal(classifyTopic("Zzz"), "industry");
});

test("评分主信号是措辞，来源只做有限偏移（第 1216 轮重做）", () => {
  const paper = scoreItem({
    source: "arxiv",
    title: "A benchmark and ablation study of sparse attention",
    summary: "我们提出方法并做了对比实验，附代码与数据集。",
  });
  const media = scoreItem({ source: "qbitai", title: "某公司或将于下周发布新模型（据称）", summary: "观点与传闻。" });
  assert.ok(paper.score > media.score + 15, `论文(${paper.score}) 应明显高于传闻稿(${media.score})`);
  assert.ok(paper.rigor > media.rigor);
  // 关键：同一段文字，换个来源不该翻天。旧的"来源分级直接进公式"会让 arxiv 恒高 30 分。
  const sameTextOnArxiv = scoreItem({ source: "arxiv", title: "某公司或将于下周发布新模型（据称）", summary: "观点与传闻。" });
  const sameTextOnMedia = scoreItem({ source: "qbitai", title: "某公司或将于下周发布新模型（据称）", summary: "观点与传闻。" });
  const gap = Math.abs(sameTextOnArxiv.score - sameTextOnMedia.score);
  assert.ok(gap <= 20, `同文换来源的分数差应被压住，实际 ${gap}（arxiv ${sameTextOnArxiv.score} vs media ${sameTextOnMedia.score}）`);
});

test("标签改按分位算：必读约 10%、值得读约 30%，不再写死 70/55", () => {
  const scores = Array.from({ length: 100 }, (_, i) => 60 + i * 0.35); // 60 → 94.65
  const cuts = scoreThresholds(scores);
  assert.ok(cuts.must > cuts.worth, "必读门槛必须高于值得读");
  const bands = scores.map((score) => bandOf(score, cuts));
  const mustShare = bands.filter((band) => band === "must").length / bands.length;
  assert.ok(mustShare > 0.05 && mustShare < 0.2, `必读占比应在 5%–20%，实际 ${(mustShare * 100).toFixed(1)}%`);
  // 小样本仍退回固定阈值，避免几条数据就想当然分档
  assert.deepEqual(scoreThresholds([10, 20, 30]), { must: 70, worth: 55 });
});

test("标签按「来源内前 10%」贴：媒体源也有自己的必读，不再等于来源白名单", () => {
  const items = [
    ...Array.from({ length: 100 }, (_, i) => ({ s: "arxiv", score: 70 + (i % 20) })),
    ...Array.from({ length: 100 }, (_, i) => ({ s: "qbitai", score: 40 + (i % 20) })),
    ...Array.from({ length: 2 }, (_, i) => ({ s: "tiny-blog", score: 99 - i })),
  ];
  const cuts = sourceCuts(items);
  const mustOf = (source: string) =>
    items.filter((item) => item.s === source && bandOf(item.score, cuts.get(source)! ?? { must: 101, worth: 0 }) === "must");
  assert.ok(mustOf("arxiv").length >= 8, "arxiv 应有自己的必读");
  assert.ok(mustOf("qbitai").length >= 8, "媒体源 qbitai 也必须有必读，否则标签还是来源白名单");
  // 小来源不给必读名额：只有 2 篇的博客不能 50% 必读
  assert.equal(bandOf(99, cuts.get("tiny-blog")!), "worth");
  assert.ok(MIN_COHORT_SAMPLES >= 10);
});

test("本周必读强制来源多样性：同源最多 2 条，至少覆盖 3 个来源", () => {
  const picks = selectPicks(
    [
      ...Array.from({ length: 8 }, (_, i) => ({ s: "arxiv", score: 90 - i })),
      ...Array.from({ length: 3 }, (_, i) => ({ s: "hf-blog", score: 80 - i })),
      ...Array.from({ length: 2 }, (_, i) => ({ s: "qbitai", score: 70 - i })),
    ],
    { limit: 6, maxPerSource: 2 },
  );
  assert.equal(picks.length, 6);
  const bySource = new Map<string, number>();
  for (const pick of picks) bySource.set(pick.s, (bySource.get(pick.s) ?? 0) + 1);
  assert.ok(bySource.size >= 3, `覆盖来源应 ≥3，实际 ${[...bySource.keys()].join(",")}`);
  for (const [source, count] of bySource) assert.ok(count <= 2, `${source} 超过 2 条`);
});

test("稀疏语料也严守同源上限：不足六个就留白，不用超额条目补位", () => {
  const picks = selectPicks(
    Array.from({ length: 8 }, (_, i) => ({ s: "arxiv", score: 90 - i })),
    { limit: 6, maxPerSource: 2 },
  );
  assert.deepEqual(picks.map((pick) => pick.score), [90, 89]);
});

test("近期必读窗口只在候选不足 3 个来源时回退，且回退后仍守同源上限", () => {
  const items = [
    { d: "2026-12-22", s: "arxiv", band: "must" as const, score: 90 },
    { d: "2026-12-23", s: "qbitai", band: "must" as const, score: 80 },
    { d: "2026-12-15", s: "hf-blog", band: "must" as const, score: 70 },
    { d: "2026-12-14", s: "openai-blog", band: "must" as const, score: 60 },
  ];
  assert.equal(choosePicksFrom(items, "2026-12-22", "2026-12-15"), "2026-12-15", "两来源必须回退");
  const withThirdSource = [...items, { d: "2026-12-24", s: "hf-blog", band: "must" as const, score: 85 }];
  assert.equal(choosePicksFrom(withThirdSource, "2026-12-22", "2026-12-15"), "2026-12-22", "三来源不回退");
  const picks = selectPicks(items, { limit: 6, maxPerSource: 2 });
  const perSource = new Map<string, number>();
  for (const pick of picks) perSource.set(pick.s, (perSource.get(pick.s) ?? 0) + 1);
  for (const count of perSource.values()) assert.ok(count <= 2, "回退候选也不能超过同源 2 条");
});

test("稀疏语料只有两个必读来源：保留 4 条 / 2 源，不拿值得读补第三源", () => {
  // 与构建器一致，候选池已经按 band === "must" 过滤；不塞入其他来源的 worth 条目。
  const picks = selectPicks(
    [
      ...Array.from({ length: 4 }, (_, i) => ({ s: "arxiv", band: "must", score: 86 - i })),
      ...Array.from({ length: 6 }, (_, i) => ({ s: "qbitai", band: "must", score: 57 - i })),
    ],
    { limit: 6, maxPerSource: 2 },
  );
  assert.equal(picks.length, 4);
  assert.deepEqual(picks.map((pick) => pick.score), [86, 85, 57, 56]);
  const bySource = new Map<string, number>();
  for (const pick of picks) bySource.set(pick.s, (bySource.get(pick.s) ?? 0) + 1);
  assert.equal(bySource.size, 2);
  for (const [source, count] of bySource) assert.ok(count <= 2, `${source} 超过 2 条`);
});

test("每条学习路径的每一步都指向真实存在的主题", () => {
  const slugs = new Set(TOPICS.map((topic) => topic.slug));
  for (const path of LEARN_PATHS) {
    assert.ok(path.steps.length >= 2, `${path.slug} 步骤太少`);
    for (const step of path.steps) assert.ok(slugs.has(step), `${path.slug} 指向了不存在的主题 ${step}`);
  }
});

test("主题 slug 不重复，中英文名都不为空", () => {
  const slugs = TOPICS.map((topic) => topic.slug);
  assert.equal(new Set(slugs).size, slugs.length);
  for (const topic of TOPICS) {
    assert.ok(topic.zh.length > 0 && topic.en.length > 0, `${topic.slug} 缺名字`);
    assert.ok(topic.keywords.length >= 5, `${topic.slug} 关键词太少，分类会不稳`);
  }
});

test("parseDigestMdx 能取到期号、标题与摘要首段", () => {
  const mdx = [
    "---",
    "lang: zh",
    "date: 2026-12-09",
    "---",
    "",
    '## <a href="https://arxiv.org/abs/2612.01111" target="_blank" rel="noopener">Paper Title</a>',
    "",
    "*HF ★ 26 · 作者*",
    "",
    "这是中文摘要。",
    "",
    '<FeedbackButtons slug="item:x" />',
  ].join("\n");
  const parsed = parseDigestMdx(mdx);
  assert.equal(parsed.date, "2026-12-09");
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].title, "Paper Title");
  assert.equal(parsed.items[0].summary, "这是中文摘要。");
});

test("guessSource 按域名判来源，认不出来也不崩", () => {
  assert.equal(guessSource("https://huggingface.co/papers/2612.01111", ""), "hf-daily");
  assert.equal(guessSource("https://arxiv.org/abs/2612.01111", ""), "arxiv");
  assert.equal(guessSource("https://openai.com/index/x", ""), "openai-blog");
  assert.equal(guessSource("https://www.qbitai.com/2026/12/x.html", ""), "qbitai");
  assert.equal(guessSource("not a url", ""), "other");
});

test("归档层 ai-archive.json：每个主题都有条目，每条都有英文标题", async () => {
  const archive = JSON.parse(await readFile(new URL("../src/data/ai-archive.json", import.meta.url), "utf8"));
  assert.equal(archive.topicsMeta.length, TOPICS.length);
  for (const topic of archive.topicsMeta) {
    const items = archive.topics[topic.slug];
    assert.ok(Array.isArray(items) && items.length > 0, `主题 ${topic.slug} 没有条目`);
  }
  const all = Object.values(archive.topics).flat();
  const missingEn = all.filter((item) => !item.tEn).length;
  // 第 1215 轮起不再要求 100%：qbitai 的 .en.mdx 有一批沿用了中文标题，
  // 现在这类条目**故意不给 tEn**（en 页面跳过它，而不是渲染中文）。
  // 所以守的是"覆盖率够高" + 另一条测试守"任何 tEn 都不含中日韩字符"。
  assert.ok(
    missingEn / all.length < 0.05,
    `${missingEn}/${all.length} 条缺英文标题（>5%），en 主题页会明显缺条目`,
  );
});

test("话题线（实体）页：够格才建页，且都有注释文案", async () => {
  const archive = JSON.parse(await readFile(new URL("../src/data/ai-archive.json", import.meta.url), "utf8"));
  const slugs = new Set(archive.entitiesMeta.map((entity: { slug: string }) => entity.slug));
  for (const [slug, items] of Object.entries(archive.entities)) {
    assert.ok(slugs.has(slug), `实体 ${slug} 没有 meta，页面拿不到名字`);
    assert.ok(items.length >= archive.meta.minEntityMentions, `${slug} 只有 ${items.length} 条，不该建页`);
  }
  assert.ok(Object.keys(archive.entities).length >= 8, "话题线太少，检查别名是否写错");
});

test("构建产物 ai-index.json 与内容对得上（防止忘了重新生成）", async () => {
  const raw = JSON.parse(await readFile(new URL("../src/data/ai-index.json", import.meta.url), "utf8"));
  const archive = JSON.parse(await readFile(new URL("../src/data/ai-archive.json", import.meta.url), "utf8"));
  assert.equal(raw.topics.length, TOPICS.length, "主题数与配置不一致，跑一次 npm run build:ai-index");
  assert.ok(raw.meta.items > 3000, `条目数异常：${raw.meta.items}`);
  assert.ok(raw.meta.digests > 150, `期数异常：${raw.meta.digests}`);
  assert.ok(raw.picks.length <= 6);
  type ArchiveCandidate = { id: string; d: string; s: string; score: number; band: string };
  const archiveItems = Object.values(archive.topics).flat() as ArchiveCandidate[];
  const recentDates = new Set([...new Set(archiveItems.map((item) => item.d))].sort().slice(-7));
  const sourcesWithin = (dates: Set<string>) => new Set(
    archiveItems.filter((item) => dates.has(item.d) && item.band === "must").map((item) => item.s),
  );
  // 与生成器同一规则：最近 7 期不足 3 个必读来源时，扩至 14 期。
  const picksDates = sourcesWithin(recentDates).size >= 3
    ? recentDates
    : new Set([...new Set(archiveItems.map((item) => item.d))].sort().slice(-14));
  const candidatesById = new Map<string, ArchiveCandidate>();
  for (const item of archiveItems) {
    if (!picksDates.has(item.d) || item.band !== "must") continue;
    const seen = candidatesById.get(item.id);
    if (!seen || item.score > seen.score || (item.score === seen.score && item.d > seen.d)) {
      candidatesById.set(item.id, item);
    }
  }
  const eligibleMustCandidates = [...candidatesById.values()];
  const eligiblePerSource = new Map<string, number>();
  for (const item of eligibleMustCandidates) {
    eligiblePerSource.set(item.s, (eligiblePerSource.get(item.s) ?? 0) + 1);
  }
  const eligibleMustSources = new Set(eligiblePerSource.keys());
  const expectedPickCount = Math.min(
    6,
    [...eligiblePerSource.values()].reduce((sum, count) => sum + Math.min(2, count), 0),
  );
  // picks：不重复引用同一篇，且来源要多样（第 1216 轮：以前 6/6 全是 arxiv）
  const urls = new Set<string>();
  const pickSources = new Set<string>();
  const pickSourceCounts = new Map<string, number>();
  for (const pick of raw.picks) {
    assert.ok(!urls.has(pick.u), `picks 里重复了 ${pick.u}`);
    urls.add(pick.u);
    assert.equal(pick.band, "must", `${pick.u} 不是必读，不能拿来补来源`);
    assert.ok(candidatesById.has(pick.id), `${pick.u} 的 canonical id ${pick.id} 不在近期去重必读候选里`);
    assert.ok(eligibleMustSources.has(pick.s), `${pick.u} 的来源 ${pick.s} 不在近期必读候选里`);
    pickSources.add(pick.s);
    pickSourceCounts.set(pick.s, (pickSourceCounts.get(pick.s) ?? 0) + 1);
  }
  assert.ok(
    pickSources.size >= Math.min(3, eligibleMustSources.size),
    `本周必读覆盖 ${pickSources.size}/${eligibleMustSources.size} 个候选来源：${[...pickSources].join(",")}`,
  );
  assert.equal(
    raw.picks.length,
    expectedPickCount,
    `近期有 ${eligibleMustCandidates.length} 条去重必读候选，按同源至多 2 条应选 ${expectedPickCount} 条`,
  );
  for (const [source, count] of pickSourceCounts) assert.ok(count <= 2, `${source} 超过 2 条`);
  for (const topic of raw.topics) {
    for (const entry of topic.latest) assert.ok(entry.id?.startsWith("http"), `${entry.u} 缺 canonical id`);
  }
  for (const pick of raw.picks) assert.ok(pick.id?.startsWith("http"), `${pick.u} 缺 canonical id`);
  // repeats 只是诊断数据，页面不渲染；但阈值要保证它真的只装"反复出现"的
  for (const item of raw.repeats) assert.ok(item.count >= 3);
});

// ── 第 1215 轮：审查里查出的三个「静默错误」各补一条守门 ──────────────────

const CJK = /[\u4e00-\u9fff]/;

test("en 标题只收真英文：归档里任何 tEn 都不能含中日韩字符", async () => {
  const archive = JSON.parse(await readFile(new URL("../src/data/ai-archive.json", import.meta.url), "utf8"));
  const bad: string[] = [];
  for (const [slug, items] of Object.entries<{ tEn?: string; t: string }>(archive.topics)) {
    for (const item of items) if (item.tEn && CJK.test(item.tEn)) bad.push(`${slug} · ${item.tEn.slice(0, 30)}`);
  }
  for (const [slug, items] of Object.entries<{ tEn?: string; t: string }>(archive.entities)) {
    for (const item of items) if (item.tEn && CJK.test(item.tEn)) bad.push(`${slug} · ${item.tEn.slice(0, 30)}`);
  }
  // 实测 2026-12 有 52 条 qbitai 的 .en.mdx 直接沿用了中文标题，
  // 结果 /en/ 话题线页出现中文标题链接；check:i18n-leaks 跳 `#` 行抓不到。
  assert.deepEqual(bad.slice(0, 5), [], `归档里有 ${bad.length} 条中文 tEn`);
});

test("归档层按 canonical ID 去重：同一篇不能在同一个主题/话题线里出现两次", async () => {
  const archive = JSON.parse(await readFile(new URL("../src/data/ai-archive.json", import.meta.url), "utf8"));
  for (const group of [archive.topics, archive.entities] as Array<Record<string, { id: string; u: string }[]>>) {
    for (const [slug, items] of Object.entries(group)) {
      const ids = new Set<string>();
      for (const item of items) {
        // canonical ID 不变量：同组内每个 id 只能出现一次，不能比较可能带 UTM 变体的原文 URL。
        assert.ok(!ids.has(item.id), `${slug} 里 ${item.u} 的 canonical id ${item.id} 出现了不止一次`);
        ids.add(item.id);
      }
    }
  }
});

test("构建产物不能过期：meta.digests / items 必须与磁盘上的日报文件对得上", async () => {
  const raw = JSON.parse(await readFile(new URL("../src/data/ai-index.json", import.meta.url), "utf8"));
  const dir = new URL("../src/content/ai/", import.meta.url);
  const files = (await readdir(dir)).filter((name) => /^digest-.*\.zh\.mdx$/.test(name));
  // 以前这里只断言 `digests > 150`，于是「忘了重新生成」也能全绿
  // （2026-12 实测提交里 208 期、磁盘已 210 期）。改成和磁盘比。
  assert.equal(raw.meta.digests, files.length, "ai-index.json 过期了，跑 npm run build:ai-index");
  assert.ok(raw.meta.itemsEn > 0 && raw.meta.itemsEn <= raw.meta.items, "itemsEn 口径不对");
  assert.equal("generatedAt" in raw.meta, false, "generatedAt 没有读取方，写了只会让入库 JSON 每次构建都变脏");
});

function digestFixture(date: string, url: string, title: string): string {
  return [
    "---",
    "lang: zh",
    `date: ${date}`,
    "---",
    "",
    `## <a href="${url}" target="_blank" rel="noopener">${title}</a>`,
    "",
    '<div hidden data-summary-kind="llm" data-source-excerpt="Evidence"></div>',
    "",
    "这是包含 benchmark、代码与数据集的中文摘要。",
    "",
    '<FeedbackButtons slug="item:test" />',
  ].join("\n");
}

test("AI 索引同输入生成两次及文档乱序一次，三份产物字节一致", () => {
  const inputs = [
    {
      file: "digest-2026-12-30.zh.mdx",
      zh: digestFixture("2026-12-30", "https://arxiv.org/abs/2612.00001", "Benchmark with code"),
    },
    {
      file: "digest-2026-12-31.zh.mdx",
      zh: digestFixture("2026-12-31", "https://openai.com/index/agents", "Building agent tools"),
    },
  ];

  const first = buildAiIndexArtifacts(inputs);
  const second = buildAiIndexArtifacts(inputs);
  const shuffled = buildAiIndexArtifacts([...inputs].reverse());
  assert.deepEqual(second, first, "同输入连续生成两次必须字节一致");
  assert.deepEqual(shuffled, first, "输入文档乱序不能改变任何一份产物字节");
});

test("AI 索引产物内容未变时不写盘", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "ai-index-noop-"));
  const file = path.join(dir, "ai-index.json");
  await writeFile(file, "same bytes\n", "utf8");
  const timestamp = new Date("2026-01-01T00:00:00Z");
  await utimes(file, timestamp, timestamp);
  const before = (await stat(file)).mtimeMs;

  assert.equal(await writeFileIfChanged(file, "same bytes\n"), false);
  assert.equal((await stat(file)).mtimeMs, before, "相同内容不能更新 mtime");
});
