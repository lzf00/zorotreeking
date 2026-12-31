import { appendFileSync } from "node:fs";

const scenario = process.env.TASK10_FAKE_SCENARIO ?? "";

function record(operation) {
  if (process.env.TASK10_FAKE_LOG) {
    appendFileSync(process.env.TASK10_FAKE_LOG, `${JSON.stringify({ operation })}\n`);
  }
}

function source(name, items = []) {
  return async () => {
    record(`source:${name}`);
    if (scenario === "sources-fail") throw new Error(`fake ${name} unavailable`);
    return items;
  };
}

const papers = Array.from({ length: 3 }, (_, index) => ({
  url: `https://example.test/papers/${index + 1}`,
  title: `Fake paper ${index + 1}`,
  abstract: `A complete fake abstract for paper ${index + 1}, with enough evidence to attempt summarization.`,
  source: "hf-daily",
  authors: [],
  publishedAt: "2026-12-31T00:00:00Z",
}));

export const fetchHFDailyPapers = source("hf", papers);
export const fetchArxivRSS = source("arxiv");
export const fetchOpenAIBlog = source("openai");
export const fetchLilLog = source("lillog");
export const fetchTheGradient = source("gradient");
export const fetchGoogleResearch = source("google");
export const fetchDeepMind = source("deepmind");
export const fetchHFBlog = source("hf-blog");
export const fetchAnthropicNews = source("anthropic");
export const fetchQbitAI = source("qbitai");
export const fetchTongHuaShunNews = source("10jqka");
export const fetchEastmoneyNews = source("eastmoney");
export const fetchYahooFinance = source("yahoo");

export async function summarizeToChinese() {
  record("summarize");
  if (scenario === "summaries-fail") throw new Error("fake summarizer unavailable");
  return " fake summary ";
}

export async function digestTLDR() {
  record("tldr");
  return null;
}

export async function chat(messages) {
  record("chat");
  if (scenario === "translate-fail") throw new Error("fake translator unavailable");
  const source = messages.at(-1)?.content ?? "";
  return `${source
    .replace(/^lang:\s*zh\s*$/m, "lang: en")
    .replace(/^title:.*$/m, 'title: "Fake English weekly"')
    .replace(/^description:.*$/m, 'description: "A deterministic fake translation"')}\n\nDeterministic English translation suffix.`;
}
