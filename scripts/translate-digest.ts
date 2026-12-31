/**
 * 把 src/content/{ai,invest,photo,hike}/*.zh.mdx 翻译成对应 .en.mdx。
 *
 * 增量：sourceHash=sha256(zh + rel + prompt/glossary + 模型 + 后处理实现)，缺失或不同才翻译。
 * daily-digest cron 跑完后立即处理新增/修订的 zh 文章（包括人工写的非 digest 文章）。
 * 老文件用 --limit 分批回填；--all 仅为兼容保留，也不能绕过 sourceHash 全量重译。
 *
 * 并发：默认 1（避免触发豆包 QPS）；用 --concurrency=N 提高（建议 ≤ 3）。
 *
 * 失败处理：单篇翻译失败仍处理其他文章，但任何失败都会让最终退出码非零。
 * 缺 DOUBAO_API_KEY 通常跳过；指定 --expect 时必须非零退出，不能假装目标已完成。
 */
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chat } from "./lib/llm.ts";
import { localizeWeeklyEnglish } from "./lib/weekly-links.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const COLLECTIONS = ["ai", "invest", "photo", "hike"] as const;
const CONCURRENCY = (() => {
  const m = process.argv.find((a) => a.startsWith("--concurrency="));
  if (!m) return 1;
  const n = parseInt(m.split("=")[1], 10);
  return Number.isFinite(n) && n >= 1 && n <= 5 ? n : 1;
})();
// 一次最多翻多少篇（防止首次回填触发 Actions 90 分钟超时）
// --expect=<文件名片段>：跑完断言"这个名字的 zh 一定产出了 en"。
// 为什么需要（第 161 轮）：单篇翻译失败只打一行 ✗ 就 exit 0，而 Actions 日志接口
// 在这个仓库是 403 —— 调用方只能看到 exit 0，完全不知道失败原因。有了 --expect，
// 调用方就能拿到非零退出码并把原因写进 annotation。
const EXPECT = (() => {
  const m = process.argv.find((a) => a.startsWith("--expect="));
  return m ? m.split("=")[1] : null;
})();

const LIMIT = (() => {
  const m = process.argv.find((a) => a.startsWith("--limit="));
  if (!m) return Infinity;
  const n = parseInt(m.split("=")[1], 10);
  return Number.isFinite(n) && n > 0 ? n : Infinity;
})();

// 术语表（编辑 scripts/translation-glossary.json 即可改）
async function loadGlossary(): Promise<{ preserve: string[]; translations: Record<string, string> }> {
  try {
    const txt = await fs.readFile(path.join(ROOT, "scripts", "translation-glossary.json"), "utf-8");
    const g = JSON.parse(txt) as { preserve_english?: string[]; translations?: Record<string, string> };
    return { preserve: g.preserve_english || [], translations: g.translations || {} };
  } catch {
    return { preserve: [], translations: {} };
  }
}

let SYS_PROMPT = `You are a translator turning Chinese MDX articles into natural, fluent English.

Rules:
1) Preserve ALL markdown syntax exactly: headings (# ##), lists (- *), links [text](url), images ![](), code fences, blockquotes (>), <a> / <FeedbackButtons> / <details> / <summary> JSX tags. Do not change attribute values, URLs, slug strings.
2) In the frontmatter:
   - change \`lang: zh\` to \`lang: en\`
   - keep \`translationKey\` exactly the same
   - translate \`title\` and \`description\` to English (keep date / numeric strings)
   - keep all other frontmatter fields untouched (tags, category, date, draft, cover)
3) Paper titles, person names, technical jargon — keep original English.
4) Output ONLY the translated MDX, no explanations, no markdown fence wrapping the whole thing.`;

async function applyGlossary() {
  const g = await loadGlossary();
  if (g.preserve.length === 0 && Object.keys(g.translations).length === 0) return;
  const parts: string[] = [];
  if (g.preserve.length > 0) {
    parts.push(`Preserve these EXACTLY as English (do not translate): ${g.preserve.join(", ")}.`);
  }
  if (Object.keys(g.translations).length > 0) {
    const pairs = Object.entries(g.translations).slice(0, 30).map(([k, v]) => `"${k}" should stay as "${k}" or translate as "${v}"`).join("; ");
    parts.push(`Translation conventions (中→英 / 英→英): ${pairs}.`);
  }
  if (parts.length > 0) {
    SYS_PROMPT += `\n\nGLOSSARY:\n${parts.join("\n")}`;
  }
}

async function translateOne(srcText: string): Promise<string> {
  // AI digest 单篇 ~12-15KB，翻译产出 token 数会更大（英文比中文 token 多 ~1.5x），
  // maxTokens 必须给足 32K，否则输出被截断导致 sanity check 失败。
  // timeout 也给足 5 min（大文件 + reasoning model 思考耗时长）。
  return chat(
    [
      { role: "system", content: SYS_PROMPT },
      { role: "user", content: srcText },
    ],
    { temperature: 0.2, maxTokens: 32000, timeoutMs: 300_000 },
  );
}

function postprocessEnglish(out: string, rel: string): string {
  // 英文页的按钮 aria-label 不能是中文（第 168 轮）：翻译产物统一补 lang="en"。
  // 放在 JSX 守门之前，保证豆包不管怎么改写属性都不会把语言弄丢。
  const withLang = out
    .replace(/<FeedbackButtons\s+(?!lang=)/g, '<FeedbackButtons lang="en" ')
    .replace(/<StarRating\s+(?!lang=)/g, '<StarRating lang="en" ');
  // 损坏 JSX 守门：豆包偶尔产出 <FeedbackButtons ... client:visiblevisible}}
  // 这种垃圾，MDX 编译期才报错；这里提前 reject 让重试或跳过
  const damagedMatch = out.match(/<\w[^>]*(?:visiblevisible|client:visible[^/>][^>]{0,40}[}{]{2}|<\w[^>]*\}\})/);
  if (damagedMatch) {
    throw new Error(`损坏 JSX 片段：${damagedMatch[0].slice(0, 80)}`);
  }
  // 兜底：mdx 里出现连续 `}}` 几乎都是 jsx attr 被搞坏（合法 mdx 里很少见连续大括号）
  if (/[^\\\\]\}\}/.test(out) && !/^\s*\{\{/m.test(out)) {
    const m = out.match(/.{0,40}\}\}.{0,20}/);
    throw new Error(`可疑 }} 输出：${m?.[0]?.replace(/\n/g, " ")}`);
  }
  // 自动修：正文引号内的 <XXX> 被 MDX 当 JSX 标签（如 "《破局》"→"<Breaking>"）
  //   - 只在段落中间（非 <a>/<FeedbackButtons> 白名单）出现的 `<Capitalized...>` 转成 &lt;&gt;
  //   - 白名单：a/FeedbackButtons/div/span/ul/li/img/code/strong/em/br/hr
  const JSX_WHITELIST = /^(a|div|span|ul|li|img|code|strong|em|br|hr|p|Fragment|FeedbackButtons)(\s|>|\/)/;
  // 兜底：模型会把 arXiv 作者名里的 LaTeX 原样抄回来（`Rafa{\l} Stachowiak`）。
  // MDX 会把 `{...}` 当 JS 表达式编译，`\l` 不是合法 JS → **整个站构建失败**
  // （第 1216 轮真实事故：12-17 的 en 日报把全站构建卡了两天）。
  // 只转义"花括号里带反斜杠命令"这种 LaTeX 形态，不动正常的 JSX/MDX 表达式。
  const latexSafe = withLang.replace(/\{([^{}\n]*\\[a-zA-Z'^_][^{}\n]*)\}/g, "\\{$1\\}");
  const sanitized = latexSafe.replace(/<([A-Z][a-zA-Z0-9]*)(\s[^>\n]{0,200})?(>|\/>)/g, (m, tag, attrs, close) => {
    if (JSX_WHITELIST.test(tag + (close === ">" ? ">" : "/"))) return m;
    // 未闭合且是段落中间的（引号包着的书名/剧名之类），转 &lt;
    return `&lt;${tag}${attrs || ""}&gt;`;
  });
  const residual = sanitized.match(/(?<!\\)\{[^{}\n]*\\[a-zA-Z'^_][^{}\n]*(?<!\\)\}/);
  if (residual) {
    throw new Error(`残留 LaTeX 花括号（会让 MDX 全站构建失败）：${residual[0].slice(0, 60)}`);
  }
  const localized = rel.startsWith("ai/weekly-") ? localizeWeeklyEnglish(sanitized) : sanitized;
  return localized;
}

/** llm.ts 尚未导出模型名；从同一运行副本读取，避免哈希记录与实际请求模型漂移。 */
async function translationModel(): Promise<string> {
  const source = await fs.readFile(path.join(ROOT, "scripts", "lib", "llm.ts"), "utf-8");
  const model = source.match(/const MODEL_NAME = "([^"]+)";/)?.[1];
  if (!model) throw new Error("无法从 scripts/lib/llm.ts 确定翻译模型");
  return model;
}

function computeSourceHash(srcText: string, model: string, rel: string): string {
  return createHash("sha256")
    .update(JSON.stringify({
      version: 3,
      zh: srcText,
      rel,
      prompt: SYS_PROMPT,
      model,
      postprocessEnglish: postprocessEnglish.toString(),
      ...(rel.startsWith("ai/weekly-") ? { localizeWeeklyEnglish: localizeWeeklyEnglish.toString() } : {}),
    }))
    .digest("hex");
}

function readSourceHash(mdx: string): string | null {
  return mdx.match(/^sourceHash:\s*["']?([a-f0-9]{64})["']?\s*$/m)?.[1] ?? null;
}

function upsertSourceHash(mdx: string, sourceHash: string): string {
  const match = mdx.match(/^(---\r?\n)([\s\S]*?)(\r?\n---)(?=\r?\n|$)/);
  if (!match) throw new Error("翻译结果缺完整 frontmatter，无法写入 sourceHash");
  const newline = match[1].includes("\r\n") ? "\r\n" : "\n";
  const body = match[2].replace(/^sourceHash:[^\r\n]*(?:\r?\n|$)/gm, "").trimEnd();
  return `${match[1]}${body}${newline}sourceHash: "${sourceHash}"${match[3]}${mdx.slice(match[0].length)}`;
}

async function atomicWriteFile(dstPath: string, content: string): Promise<void> {
  const tempPath = `${dstPath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(tempPath, content, "utf-8");
    await fs.rename(tempPath, dstPath);
  } catch (error) {
    await fs.rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

/** --expect 的断言：返回 true 表示期望文件的 en 镜像与当前源哈希一致。 */
async function expectSatisfied(model: string): Promise<boolean> {
  if (!EXPECT) return true;
  for (const col of COLLECTIONS) {
    let files: string[] = [];
    try {
      files = await fs.readdir(path.join(ROOT, "src", "content", col));
    } catch {
      continue;
    }
    for (const f of files) {
      if (!f.endsWith(".zh.mdx") || !f.includes(EXPECT)) continue;
      try {
        const src = await fs.readFile(path.join(ROOT, "src", "content", col, f), "utf-8");
        const dst = await fs.readFile(path.join(ROOT, "src", "content", col, f.replace(/\.zh\.mdx$/, ".en.mdx")), "utf-8");
        if (readSourceHash(dst) === computeSourceHash(src, model, `${col}/${f}`)) return true;
        console.log(`[translate] --expect=${EXPECT}：en 镜像缺失 sourceHash 或已过期`);
        return false;
      } catch {
        return false;
      }
    }
  }
  console.log(`[translate] --expect=${EXPECT}：没找到匹配的 zh 文件`);
  return false;
}

type TranslationTarget = {
  srcPath: string;
  dstPath: string;
  rel: string;
  src: string;
  sourceHash: string;
  contentDate: string;
};

async function findZhToTranslate(model: string): Promise<TranslationTarget[]> {
  const targets: TranslationTarget[] = [];
  for (const col of COLLECTIONS) {
    const dir = path.join(ROOT, "src", "content", col);
    let files: string[] = [];
    try {
      files = await fs.readdir(dir);
    } catch {
      continue;
    }
    for (const f of files) {
      if (!f.endsWith(".zh.mdx")) continue;
      const dstName = f.replace(/\.zh\.mdx$/, ".en.mdx");
      const srcPath = path.join(dir, f);
      const dstPath = path.join(dir, dstName);
      const src = await fs.readFile(srcPath, "utf-8");
      const contentDate = src.match(/^date:\s*["']?(\d{4}-\d{2}-\d{2})/m)?.[1] ?? "";
      const rel = `${col}/${f}`;
      const sourceHash = computeSourceHash(src, model, rel);
      let currentHash: string | null = null;
      try {
        currentHash = readSourceHash(await fs.readFile(dstPath, "utf-8"));
      } catch {
        // en 不存在或不可读都需要重建。
      }
      if (currentHash === sourceHash) continue;
      targets.push({ srcPath, dstPath, rel, src, sourceHash, contentDate });
    }
  }
  // 内容日期决定新旧的业务顺序；mtime 会被 checkout、触摸文件等无关操作改变。
  targets.sort((a, b) => {
    if (a.contentDate !== b.contentDate) return a.contentDate > b.contentDate ? -1 : 1;
    return a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0;
  });
  return Number.isFinite(LIMIT) ? targets.slice(0, LIMIT) : targets;
}

async function main() {
  const apiKey = process.env.DOUBAO_API_KEY || process.env.ARK_API_KEY;
  if (!apiKey) {
    console.log("[translate] DOUBAO_API_KEY 未设置，跳过翻译");
    if (EXPECT) {
      console.error(`[translate] --expect=${EXPECT}：无 API key，不能保证目标英文镜像已更新`);
      process.exit(2);
    }
    return;
  }
  await applyGlossary();
  const model = await translationModel();

  const todo = await findZhToTranslate(model);
  console.log(`[translate] 待翻译 ${todo.length} 篇（sourceHash 缺失或变化） · 并发 ${CONCURRENCY}`);
  if (todo.length === 0) {
    if (!(await expectSatisfied(model))) process.exit(2);
    return;
  }

  let ok = 0, failed = 0, done = 0;
  // 简易并发池
  async function worker(i: number) {
    const { dstPath, rel, src, sourceHash } = todo[i];
    // 翻译产出至少要是原文 30%（豆包偶尔输出空或半截）
    const minOut = Math.max(src.length < 500 ? 100 : 200, Math.floor(src.length * 0.3));
    console.log(`  [${++done}/${todo.length}] 翻译 ${rel} (in=${src.length}B)`);
    let lastErr = "";
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const out = await translateOne(src);
        if (!out) throw new Error(`空输出 (尝试${attempt})`);
        if (out.length < minOut) throw new Error(`输出太短 ${out.length}<${minOut} (尝试${attempt})`);
        if (!out.trimStart().startsWith("---")) {
          // 打印前 200 字符方便诊断
          throw new Error(`缺 frontmatter，前 200B: ${out.slice(0, 200).replace(/\n/g, " ")}`);
        }
        const localized = postprocessEnglish(out, rel);
        const withHash = upsertSourceHash(localized, sourceHash);
        await atomicWriteFile(dstPath, withHash + (withHash.endsWith("\n") ? "" : "\n"));
        ok++;
        if (attempt > 1) console.log(`    ✓ 重试 #${attempt} 成功，out=${out.length}B`);
        return;
      } catch (e: any) {
        lastErr = e?.message?.slice(0, 300) || String(e);
        if (attempt < 2) {
          console.warn(`    ⚠ ${rel} 尝试 ${attempt} 失败：${lastErr.slice(0, 120)}，重试…`);
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
    }
    failed++;
    console.warn(`  ✗ ${rel}: ${lastErr}`);
  }
  let idx = 0;
  async function spawn() {
    while (idx < todo.length) {
      const cur = idx++;
      await worker(cur);
      // 节流 600ms 避豆包 QPS
      await new Promise((r) => setTimeout(r, 600));
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, () => spawn()));
  console.log(`\n[translate] 成功 ${ok} · 失败 ${failed}`);
  if (!(await expectSatisfied(model))) process.exit(2);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
