/**
 * AI 日报条目的主题分类、两轴评分与学习路径（第 1212 轮）。
 *
 * 参考 AIHOT（github.com/KKKKhazix/AIHOT）的架构：它把「判断与写作」放在 worker 里，
 * 产出**公开读取层**，页面只读已经算好的结果、不调模型。我们这里没有数据库和 worker，
 * 等价物就是：构建期脚本按规则算好 JSON，页面只渲染 JSON。
 *
 * 为什么是规则而不是模型：
 *   - 3526 条历史条目，按条调模型要花钱又不稳定，而且分数一变页面就跟着抖；
 *   - 规则可以单测、可以解释（页面上能说清"为什么它是必读"）；
 *   - AIHOT 的双评分（两次独立 0–100）是给"要不要进精选"用的，我们这里没有候选池，
 *     只需要一个稳定的排序信号，两轴（严谨度 / 实用性）足够。
 *
 * 主题只有 9 个，是刻意的：主题太多等于没有主题。每加一个都要能说出"它和现有的哪个
 * 不一样"，否则就并进已有主题。
 */

export type TopicSlug =
  | "foundation"
  | "reasoning"
  | "multimodal"
  | "agents"
  | "evaluation"
  | "safety"
  | "opensource"
  | "industry"
  | "infra";

export type Topic = {
  slug: TopicSlug;
  zh: string;
  en: string;
  /** 一句话说明这个主题收什么，页面上直接用 */
  zhDesc: string;
  enDesc: string;
  /** 命中即加分的关键词（小写比较） */
  keywords: string[];
};

export const TOPICS: Topic[] = [
  {
    slug: "foundation",
    zh: "基础模型",
    en: "Foundation Models",
    zhDesc: "预训练、架构、参数规模、MoE 与蒸馏——把模型本身做出来的那条线。",
    enDesc: "Pretraining, architectures, scale, MoE and distillation — how the model itself gets built.",
    keywords: ["大模型", "llm", "预训练", "pretrain", "scaling", "moe", "混合专家", "蒸馏", "distill", "transformer", "decoder", "参数", "1t", "万亿参数"],
  },
  {
    slug: "reasoning",
    zh: "推理与效率",
    en: "Inference & Efficiency",
    zhDesc: "推理成本、量化、KV cache、稀疏与端侧部署——把模型跑得动的工程。",
    enDesc: "Inference cost, quantization, KV cache, sparsity and on-device deployment.",
    keywords: ["推理", "inference", "量化", "quantiz", "kv cache", "稀疏", "sparse", "剪枝", "prune", "延迟", "latency", "吞吐", "throughput", "int4", "int8", "fp8", "awq", "gptq", "端侧", "on-device"],
  },
  {
    slug: "multimodal",
    zh: "多模态与生成",
    en: "Multimodal & Generation",
    zhDesc: "视频/图像/3D/语音生成与理解，含世界模型与扩散模型。",
    enDesc: "Video, image, 3D and speech generation and understanding, including world models and diffusion.",
    keywords: ["多模态", "multimodal", "视频生成", "video", "图像生成", "image generation", "扩散", "diffusion", "3d", "语音", "speech", "tts", "文生图", "文生视频", "世界模型", "world model", "音频"],
  },
  {
    slug: "agents",
    zh: "Agent 与工具",
    en: "Agents & Tools",
    zhDesc: "智能体、工具调用、MCP、RAG 与自动化流程——模型长出手脚的地方。",
    enDesc: "Agents, tool use, MCP, RAG and automation — where the model grows hands.",
    keywords: ["agent", "智能体", "工具调用", "tool use", "mcp", "rag", "检索增强", "工作流", "workflow", "browser", "computer use", "自动化", "编排", "multi-agent"],
  },
  {
    slug: "evaluation",
    zh: "评测与基准",
    en: "Evaluation & Benchmarks",
    zhDesc: "基准、榜单、评测方法与「到底谁更强」的可信证据。",
    enDesc: "Benchmarks, leaderboards and trustworthy evidence for who is actually better.",
    keywords: ["基准", "benchmark", "评测", "榜单", "leaderboard", "sota", "eval", "测试集", "得分", "准确率", "arena"],
  },
  {
    slug: "safety",
    zh: "安全与对齐",
    en: "Safety & Alignment",
    zhDesc: "对齐、越狱、红队、政策监管与隐私伦理。",
    enDesc: "Alignment, jailbreaks, red teaming, policy, regulation, privacy and ethics.",
    keywords: ["安全", "safety", "对齐", "align", "越狱", "jailbreak", "红队", "red team", "政策", "监管", "合规", "隐私", "privacy", "伦理", "风险", "滥用"],
  },
  {
    slug: "opensource",
    zh: "开源与生态",
    en: "Open Source & Ecosystem",
    zhDesc: "开源权重、许可证、框架与 SDK、微调与数据集。",
    enDesc: "Open weights, licenses, frameworks and SDKs, fine-tuning and datasets.",
    keywords: ["开源", "open source", "open-weight", "权重", "许可证", "license", "框架", "framework", "sdk", "微调", "fine-tun", "数据集", "dataset", "github", "hugging face"],
  },
  {
    slug: "industry",
    zh: "产业与产品",
    en: "Industry & Products",
    zhDesc: "发布、上线、融资、合作、定价与商业化。",
    enDesc: "Launches, shipping, funding, partnerships, pricing and commercialization.",
    keywords: ["上线", "发布", "融资", "合作", "收购", "商业化", "产品", "定价", "企业", "营收", "增长", "用户", "订阅", "ipo", "估值", "战略"],
  },
  {
    slug: "infra",
    zh: "算力与基建",
    en: "Compute & Infrastructure",
    zhDesc: "GPU、芯片、数据中心、智算集群与能源。",
    enDesc: "GPUs, chips, data centers, compute clusters and energy.",
    keywords: ["gpu", "芯片", "算力", "数据中心", "集群", "智算", "hbm", "cuda", "能源", "电力", "机架", "超算", "晶圆", "代工"],
  },
];

export const TOPIC_BY_SLUG = new Map(TOPICS.map((topic) => [topic.slug, topic]));

/** 主题优先级：关键词命中数相同时，先命中的主题胜出（列表顺序即优先级）。 */
export function classifyTopic(text: string): TopicSlug {
  const haystack = text.toLowerCase();
  let best: { slug: TopicSlug; hits: number } = { slug: "industry", hits: 0 };
  for (const topic of TOPICS) {
    const hits = topic.keywords.reduce((sum, keyword) => (haystack.includes(keyword) ? sum + 1 : sum), 0);
    if (hits > best.hits) best = { slug: topic.slug, hits };
  }
  return best.hits > 0 ? best.slug : "industry";
}

/** 来源分级：一手/学术 > 机构博客 > 个人博客 > 媒体。参考 AIHOT 的 T1/T2 门槛思路。 */
export const SOURCE_TIER: Record<string, number> = {
  arxiv: 85,
  "hf-daily": 82,
  "google-research": 82,
  deepmind: 80,
  "openai-blog": 80,
  anthropic: 80,
  "hf-blog": 72,
  lillog: 66,
  thegradient: 62,
  qbitai: 52,
};

const UTILITY_UP = ["开源", "代码", "github", "教程", "部署", "工具", "sdk", "框架", "实践", "复现", "benchmark", "数据集", "微调"];
const UTILITY_DOWN = ["融资", "估值", "股价", "裁员", "诉讼", "观点", "评论", "访谈", "倡议"];
const RIGOR_UP = ["论文", "实验", "消融", "ablation", "基准", "benchmark", "提出", "方法", "数据集", "对比"];
const RIGOR_DOWN = ["传闻", "爆料", "据称", "或将", "观点", "评论"];

const countHits = (text: string, words: string[]) => words.reduce((sum, w) => (text.toLowerCase().includes(w) ? sum + 1 : sum), 0);

export type Band = "must" | "worth" | "ref";
export type Score = { rigor: number; utility: number; score: number };

/**
 * 两轴评分（0–100）。第 1216 轮重做，起因是实测出来的两个数：
 *
 *   1. 旧公式里 `rigor = 来源分级 + 措辞`、`utility = 来源分级 - 8 + 措辞`，
 *      来源分级（52–85）直接决定分数，措辞最多拉 20 分 —— 于是"必读"实际是
 *      **来源白名单**：arxiv 1049/1049 全是必读、qbitai 0/610，必读占比 73.7%，
 *      label 内部没有任何区分度；
 *   2. 旧的固定阈值（≥70）随语料漂移，占比只涨不跌。
 *
 * 新口径：**措辞是主信号，来源只做有限偏移**。
 *   content = 50 + 研究性措辞×9 + 工程性措辞×8 − 负面措辞×8/9（0–100，中心 50）
 *   score   = content×0.85 + (来源分级−50)×0.45
 * 来源带来的极差被压到约 15 分（52→85），而措辞能拉开 50 分以上，所以一篇
 * 有代码+复现+基准的 qbitai 稿可以压过一篇没有任何方法/实验措辞的 arxiv 摘要。
 *
 * 标签不再由这里决定：`scoreThresholds()` 按语料分位给 cut，`bandOf()` 套用。
 */
export function scoreItem(input: { source: string; title: string; summary?: string }): Score {
  const text = `${input.title} ${input.summary ?? ""}`;
  const prior = SOURCE_TIER[input.source] ?? 58;
  const rigor = clamp(
    50 + countHits(text, RIGOR_UP) * 9 + countHits(text, UTILITY_UP) * 3 - countHits(text, RIGOR_DOWN) * 8,
  );
  const utility = clamp(
    50 + countHits(text, UTILITY_UP) * 8 + countHits(text, RIGOR_UP) * 2 - countHits(text, UTILITY_DOWN) * 9,
  );
  const content = (rigor + utility) / 2;
  const score = clamp(content * 0.85 + (prior - 50) * 0.45);
  return { rigor, utility, score };
}

/** 分位阈值：必须的分数下限（前 10%）与值得读的下限（前 40%）。 */
export type ScoreThresholds = { must: number; worth: number };

/** 低于这个样本量时分位没有意义，退回固定阈值（与旧口径一致，便于小语料测试）。 */
export const MIN_THRESHOLD_SAMPLES = 20;

/**
 * 纯函数：按语料自己的分数分布算 cut，而不是写死 70/55。
 * 语料变多、分数整体上移时，标签比例保持稳定（必读≈10%、值得读≈30%）。
 */
export function scoreThresholds(scores: number[]): ScoreThresholds {
  const sorted = scores.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (sorted.length < MIN_THRESHOLD_SAMPLES) return { must: 70, worth: 55 };
  const at = (q: number): number => {
    const index = (sorted.length - 1) * q;
    const low = Math.floor(index);
    const high = Math.ceil(index);
    return sorted[low] + (sorted[high] - sorted[low]) * (index - low);
  };
  return { must: Math.round(at(0.9) * 10) / 10, worth: Math.round(at(0.6) * 10) / 10 };
}

/** 每个来源自己的分位门限（第 1216 轮的最终口径）。 */
export type SourceCuts = Map<string, ScoreThresholds>;

/**
 * 纯函数：按**来源内部**的分位算门限。
 *
 * 为什么不用全局分位：score 的主信号是措辞（论文语言 vs 产品新闻语言），措辞本身
 * 就和来源类型高度相关，所以全局分位算出来的"前 10%"实测仍是 arxiv 的 96%。
 * 换成来源内分位后，标签回答的问题变成「**这一来源里今天最值得看的是哪几篇**」，
 * 跨来源的绝对优劣交给页面上的 score 数字表达 —— 这正是原来"来源白名单"想要的
 * 反面：qbitai 也有它自己的前 10%。
 *
 * 小来源（< MIN_COHORT_SAMPLES）不参与：不能让只有 1 篇的源"100% 必读"。
 */
export const MIN_COHORT_SAMPLES = 20;

export function sourceCuts<T extends { s: string; score: number }>(items: T[]): SourceCuts {
  const bySource = new Map<string, number[]>();
  for (const item of items) {
    const list = bySource.get(item.s);
    if (list) list.push(item.score);
    else bySource.set(item.s, [item.score]);
  }
  const cuts: SourceCuts = new Map();
  for (const [source, scores] of bySource) {
    if (scores.length < MIN_COHORT_SAMPLES) {
      // 小来源一律不给「必读」名额，避免一篇就 100%
      cuts.set(source, { must: Number.POSITIVE_INFINITY, worth: scoreThresholds(scores).worth });
      continue;
    }
    cuts.set(source, scoreThresholds(scores));
  }
  return cuts;
}

/** 纯函数：分数 → 标签。 */
export function bandOf(score: number, cuts: ScoreThresholds): Band {
  if (score >= cuts.must) return "must";
  if (score >= cuts.worth) return "worth";
  return "ref";
}

/** 近期必读时间窗：首选期内不足 3 个必读来源时才回退到更长窗口。 */
export function choosePicksFrom<T extends { d: string; s: string; band: Band }>(
  items: T[],
  primaryFrom: string,
  fallbackFrom: string,
): string {
  const sources = new Set(items.filter((item) => item.d >= primaryFrom && item.band === "must").map((item) => item.s));
  return sources.size >= 3 ? primaryFrom : fallbackFrom;
}

/**
 * 纯函数：挑「本周必读」，并强制来源多样性。
 *
 * 旧实现直接取分数前 6，实测 6/6 全是 arxiv（arxiv 的来源分级最高）。读者看到的是
 * "本周必读"其实等于"本周的 arxiv 列表"。现在：同一来源最多 `maxPerSource` 条，
 * 来源不足时宁可留白，也不能用超额条目补位，破坏页面公开的上限。
 */
export function selectPicks<T extends { s: string; score: number }>(
  candidates: T[],
  { limit = 6, maxPerSource = 2 }: { limit?: number; maxPerSource?: number } = {},
): T[] {
  const sorted = [...candidates].sort((a, b) => b.score - a.score);
  const picked: T[] = [];
  const perSource = new Map<string, number>();
  for (const item of sorted) {
    if (picked.length >= limit) break;
    const used = perSource.get(item.s) ?? 0;
    if (used >= maxPerSource) continue;
    perSource.set(item.s, used + 1);
    picked.push(item);
  }
  return picked;
}

const clamp = (value: number) => Math.max(0, Math.min(100, Math.round(value)));

/** 三条学习路径：入门 / 进阶 / 前沿。每步都指向一个主题，页面上锚到主题卡片。 */
export type LearnPath = { slug: "starter" | "builder" | "frontier"; zh: string; en: string; zhNote: string; enNote: string; steps: TopicSlug[] };

export const LEARN_PATHS: LearnPath[] = [
  {
    slug: "starter",
    zh: "入门线",
    en: "Starter",
    zhNote: "先建立地图：模型怎么来的、怎么被评价、别人在卖什么。",
    enNote: "Build the map first: how models are made, how they are judged, and what is being sold.",
    steps: ["foundation", "evaluation", "industry"],
  },
  {
    slug: "builder",
    zh: "工程线",
    en: "Builder",
    zhNote: "能跑起来才算学会：推理成本、多模态能力、Agent 工具链。",
    enNote: "It counts only when it runs: inference cost, multimodal capability, agent tooling.",
    steps: ["reasoning", "multimodal", "agents"],
  },
  {
    slug: "frontier",
    zh: "前沿线",
    en: "Frontier",
    zhNote: "看清水面之下：安全与对齐的约束、开源生态的边界、算力的天花板。",
    enNote: "See below the surface: safety constraints, open-source boundaries, compute ceilings.",
    steps: ["safety", "opensource", "infra"],
  },
];

/**
 * 话题线（实体）——第 1213 轮。
 *
 * 想做的其实是 AIHOT 那种「事件页」：把报道同一件事的多篇聚成一条线、配一段综述。
 * 但先量了数据，结论是**我们这个语料里规则聚不出来**：
 *   - 2066 个唯一 URL 里，被 ≥2 个不同来源引用的：**0 个**（都是"一稿一源"）
 *   - 按标题 Jaccard ≥0.6 聚，得到 42 簇，抽检几乎全是误聚
 *     （「Introducing Claude Opus 4.7 / 4.8 / 5」是三次不同发布；
 *      「@AIGC2026」那几篇只是同一个大会的不同演讲）
 * 真做"同一事件"要用 AIHOT 那套模型判断关系（SAME_OCCURRENCE / SAME_STORY，
 * 见它的 `industry/prompts/group-*.md`），那需要成对的模型调用和评测集。
 *
 * 所以这里退一步，做**能确定的那一半**：按实体（公司/模型/产品）拉时间线。
 * 这不是"事件"，是"这条线发生了什么"——对学习板块反而更有用，
 * 而且规则可测、零成本、不会把两次不同发布错并成一次。
 */
export type Entity = {
  slug: string;
  zh: string;
  en: string;
  zhNote: string;
  enNote: string;
  /** 拉丁别名按词边界匹配，中文别名按包含匹配 */
  aliases: string[];
};

export const ENTITIES: Entity[] = [
  { slug: "openai", zh: "OpenAI", en: "OpenAI", zhNote: "GPT / ChatGPT / Sora 这条线，含公司层面的融资与合作。", enNote: "The GPT / ChatGPT / Sora line, including funding and partnerships.", aliases: ["OpenAI", "ChatGPT", "GPT-4", "GPT-5", "GPT-6", "奥特曼", "Altman"] },
  { slug: "anthropic", zh: "Anthropic", en: "Anthropic", zhNote: "Claude 系列、安全对齐研究与 Claude Code。", enNote: "Claude, safety research and Claude Code.", aliases: ["Anthropic", "Claude", "克劳德"] },
  { slug: "deepmind", zh: "Google DeepMind", en: "Google DeepMind", zhNote: "Gemini 之外的 DeepMind 研究线：AlphaFold、科学计算、世界模型。", enNote: "DeepMind research beyond Gemini: AlphaFold, science, world models.", aliases: ["DeepMind", "AlphaFold", "AlphaGo"] },
  { slug: "gemini", zh: "Gemini", en: "Gemini", zhNote: "Google 的模型线：多模态、长上下文与版本迭代。", enNote: "Google's model line: multimodality, long context and releases.", aliases: ["Gemini"] },
  { slug: "huggingface", zh: "Hugging Face", en: "Hugging Face", zhNote: "开源模型与数据集的中枢，也是每日论文榜的来源。", enNote: "Hub for open models and datasets, and the daily papers source.", aliases: ["Hugging Face", "HuggingFace", "huggingface.co"] },
  { slug: "qwen", zh: "通义千问 Qwen", en: "Qwen", zhNote: "阿里开源模型线：尺寸齐全、社区改编多。", enNote: "Alibaba's open model line: many sizes, heavily forked.", aliases: ["Qwen", "通义", "千问", "阿里云", "Alibaba"] },
  { slug: "deepseek", zh: "DeepSeek", en: "DeepSeek", zhNote: "深度求索：开源权重与低成本推理的代表。", enNote: "Open weights and low-cost inference.", aliases: ["DeepSeek", "深度求索"] },
  { slug: "zhipu", zh: "智谱 GLM", en: "Zhipu GLM", zhNote: "清华系团队，GLM 系列与商用 API。", enNote: "The GLM family and commercial APIs.", aliases: ["智谱", "GLM-", "ChatGLM", "Zhipu"] },
  { slug: "moonshot", zh: "月之暗面 Kimi", en: "Moonshot Kimi", zhNote: "长上下文起家的国内模型公司。", enNote: "Long-context model company from China.", aliases: ["月之暗面", "Kimi", "Moonshot"] },
  { slug: "bytedance", zh: "字节跳动", en: "ByteDance", zhNote: "豆包、Seed 系列与视频生成。", enNote: "Doubao, Seed and video generation.", aliases: ["字节", "豆包", "Doubao", "Seedream", "Seedance", "ByteDance"] },
  { slug: "tencent", zh: "腾讯混元", en: "Tencent Hunyuan", zhNote: "混元模型与元宝等产品侧落地。", enNote: "Hunyuan models and product integrations.", aliases: ["腾讯", "混元", "Hunyuan", "元宝"] },
  { slug: "baidu", zh: "百度文心", en: "Baidu ERNIE", zhNote: "文心系列与国内搜索侧的落地。", enNote: "The ERNIE family and search-side deployment.", aliases: ["百度", "文心", "ERNIE"] },
  { slug: "nvidia", zh: "英伟达", en: "NVIDIA", zhNote: "GPU、CUDA 与整机柜方案，算力侧的定价权。", enNote: "GPUs, CUDA and rack-scale systems.", aliases: ["NVIDIA", "英伟达", "CUDA", "H100", "H200", "GB200", "Blackwell"] },
  { slug: "01ai", zh: "零一万物", en: "01.AI", zhNote: "Yi 系列，李开复团队。", enNote: "The Yi model family.", aliases: ["零一万物", "01.AI", "Yi-Lightning", "Yi-34B"] },
  { slug: "xai", zh: "xAI Grok", en: "xAI Grok", zhNote: "Grok 系列与马斯克系公司动态。", enNote: "Grok and Musk-affiliated moves.", aliases: ["xAI", "Grok", "马斯克", "Musk"] },
  { slug: "meta-ai", zh: "Meta AI", en: "Meta AI", zhNote: "Llama 开源权重线。", enNote: "The Llama open-weight line.", aliases: ["Meta AI", "Llama", "扎克伯格", "Meta 开源"] },
  { slug: "minimax", zh: "MiniMax", en: "MiniMax", zhNote: "国内多模态与语音模型。", enNote: "Multimodal and speech models from China.", aliases: ["MiniMax", "稀宇"] },
  { slug: "mistral", zh: "Mistral", en: "Mistral", zhNote: "欧洲开源模型公司。", enNote: "European open-model company.", aliases: ["Mistral"] },
  { slug: "perplexity", zh: "Perplexity", en: "Perplexity", zhNote: "AI 搜索产品线。", enNote: "AI search product line.", aliases: ["Perplexity"] },
  { slug: "stanford", zh: "斯坦福", en: "Stanford", zhNote: "高校研究侧的代表，含 HAI 报告。", enNote: "University research, including the HAI report.", aliases: ["斯坦福", "Stanford", "HAI"] },
];

/** 低于这个提及数的实体不建页：太少内容的页面对读者没有意义。 */
export const MIN_ENTITY_MENTIONS = 8;

/** 在标题+摘要里找实体。拉丁别名按词边界，避免 "Yi" 命中 "yield"。 */
export function matchEntities(text: string): string[] {
  const hits: string[] = [];
  for (const entity of ENTITIES) {
    for (const alias of entity.aliases) {
      const isLatin = /^[\x20-\x7e]+$/.test(alias);
      if (isLatin) {
        const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const re = new RegExp(`(^|[^A-Za-z0-9])${escaped}([^A-Za-z0-9]|$)`, "i");
        if (re.test(text)) {
          hits.push(entity.slug);
          break;
        }
      } else if (text.includes(alias)) {
        hits.push(entity.slug);
        break;
      }
    }
  }
  return hits;
}
