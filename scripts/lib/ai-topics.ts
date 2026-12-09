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

export type Score = { rigor: number; utility: number; score: number; band: "must" | "worth" | "ref" };

/**
 * 两轴评分（0–100）：严谨度 = 来源分级 + 研究性措辞；实用性 = 工程/可复现措辞。
 * 平均值 ≥70 记为「必读」，55–69「值得读」，其余「参考」。
 */
export function scoreItem(input: { source: string; title: string; summary?: string }): Score {
  const text = `${input.title} ${input.summary ?? ""}`;
  const base = SOURCE_TIER[input.source] ?? 58;
  const rigor = clamp(base + countHits(text, RIGOR_UP) * 3 - countHits(text, RIGOR_DOWN) * 5);
  const utility = clamp(base - 8 + countHits(text, UTILITY_UP) * 5 - countHits(text, UTILITY_DOWN) * 6);
  const score = Math.round((rigor + utility) / 2);
  return { rigor, utility, score, band: score >= 70 ? "must" : score >= 55 ? "worth" : "ref" };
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
