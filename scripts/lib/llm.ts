/**
 * 火山方舟豆包 LLM 调用（用于 digest 摘要、翻译等离线任务）
 *
 * 需要环境变量 ARK_API_KEY（GitHub Actions 加进 Secrets）
 */

// 豆包（Doubao-Seed-2.0-Pro）：reasoning model，适合 digest 这类离线任务。
const DEFAULT_BASE_URL = "https://ark.cn-beijing.volces.com/api/v3";
const MODEL_NAME = "doubao-seed-2-0-pro-260215";
const API_KEY_ENV = "DOUBAO_API_KEY";

/**
 * 第 1211 轮：GitHub Actions runner 到 `ark.cn-beijing.volces.com` 的 TCP 连接开始超时
 * （第 1210 轮的探针实测：13 个抓取源全通，唯独 LLM 主机 `fetch failed | code=ETIMEDOUT`），
 * 于是所有摘要失败 → `assertSummaryHealth` 抛错 → 日报停更。站点服务器在境内、到方舟正常，
 * 所以允许用 `ARK_BASE_URL` 指向一个反向代理（nginx `/llm-proxy/`）。
 * 不配这个变量时行为与以前完全一致（直连方舟）。
 */
export function baseUrl(): string {
  const raw = (process.env.ARK_BASE_URL || "").trim();
  return (raw || DEFAULT_BASE_URL).replace(/\/+$/, "");
}

export function chatUrl(): string {
  return `${baseUrl()}/chat/completions`;
}

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

export async function chat(
  messages: ChatMessage[],
  opts: { temperature?: number; maxTokens?: number; timeoutMs?: number } = {},
): Promise<string> {
  const apiKey = process.env[API_KEY_ENV] || process.env.ARK_API_KEY;
  if (!apiKey) throw new Error(`${API_KEY_ENV} (or ARK_API_KEY) not set`);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 90_000);

  try {
    const resp = await fetch(chatUrl(), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: MODEL_NAME,
        messages,
        temperature: opts.temperature ?? 0.3,
        max_tokens: opts.maxTokens ?? 1500,
        stream: false,
      }),
      signal: controller.signal,
    });
    if (!resp.ok) {
      const text = await resp.text();
      throw new Error(`Doubao API ${resp.status}: ${text.slice(0, 200)}`);
    }
    const data = (await resp.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    return data.choices?.[0]?.message?.content?.trim() ?? "";
  } finally {
    clearTimeout(timer);
  }
}

/** 简单包装：摘要一段长文 → 中文短摘要。空返回会重试一次。*/
export async function summarizeToChinese(
  source: string,
  options: { kind?: "paper" | "news"; lengthHint?: string } = {},
): Promise<string> {
  const kind = options.kind ?? "paper";
  const lenHint = options.lengthHint ?? "120 字左右";
  const sysPrompts = {
    paper:
      "你是 AI 领域的研究员。把英文论文摘要翻译并提炼成中文，简洁清晰，突出方法和结论，不复读原文。",
    news:
      "你是财经编辑。把这条资讯改写成中文短摘要，突出涉及的标的/事件/影响，避免营销语气。",
  };
  const messages: ChatMessage[] = [
    { role: "system", content: sysPrompts[kind] },
    { role: "user", content: `请用${lenHint}总结：\n\n${source}` },
  ];
  // reasoning 模型会消耗额外 token，加上正文输出需要预留足够空间。
  let out = await chat(messages, { temperature: 0.3, maxTokens: 2500 });
  if (!out) {
    await new Promise((r) => setTimeout(r, 800));
    out = await chat(messages, { temperature: 0.4, maxTokens: 3000 });
  }
  return out;
}

/**
 * 给整篇 digest 出 TL;DR：3 句话总结 + 5 个 emoji 标签。
 * 用于在 digest 文章顶部插一个超浓缩区，让读者 3 秒看完决定要不要往下翻。
 *
 * 返回 { summary: string[3], tags: string[5] }，失败时返回 null（不阻塞主流程）。
 */
export type DigestTLDR = { summary: string[]; tags: string[] };
export async function digestTLDR(
  kind: "ai" | "invest",
  itemsBrief: string,
): Promise<DigestTLDR | null> {
  const sysPrompt = kind === "ai"
    ? "你是 AI 领域的资深编辑，把今天的 AI 行业资讯快速浓缩。"
    : "你是财经栏目主编，把今天的市场资讯快速浓缩。";
  const userPrompt = `今日 ${kind === "ai" ? "AI" : "投资"}资讯条目（标题列表）：

${itemsBrief}

请输出严格 JSON（不要 markdown 代码块包裹，不要解释）：
{
  "summary": ["第1句话总结今日要点", "第2句话总结另一要点", "第3句话总结另一要点"],
  "tags": ["📈 emoji 短标签1", "🔥 emoji 短标签2", "🧠 emoji 短标签3", "💡 emoji 短标签4", "⚡ emoji 短标签5"]
}

要求：summary 每句 25-40 字、直击要点；tags 每个 emoji + 2-4 字主题。`;

  try {
    const raw = await chat(
      [
        { role: "system", content: sysPrompt },
        { role: "user", content: userPrompt },
      ],
      { temperature: 0.4, maxTokens: 1200, timeoutMs: 60_000 },
    );
    const m = raw.match(/\{[\s\S]*\}/);
    if (!m) return null;
    const obj = JSON.parse(m[0]) as DigestTLDR;
    if (!Array.isArray(obj.summary) || !Array.isArray(obj.tags)) return null;
    return {
      summary: obj.summary.slice(0, 3).map((s) => String(s).slice(0, 80)),
      tags: obj.tags.slice(0, 5).map((s) => String(s).slice(0, 20)),
    };
  } catch (e) {
    console.warn("[digestTLDR] failed:", (e as Error).message);
    return null;
  }
}

// generateDigestCoverUrl 已废弃：改从本站相册取图（pickCoverFromLibrary）
// 详见 scripts/lib/cover-picker.ts
