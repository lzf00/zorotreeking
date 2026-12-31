import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, utimes, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const TSX = path.join(ROOT, "node_modules", ".bin", "tsx");

type TranslationRequest = { model: string; system: string; user: string };

function zhMdx(
  key: string,
  body = "这是一段用于验证翻译镜像行为的中文正文，内容长度足以通过翻译结果检查。",
  date = "2026-12-31",
) {
  return `---\nlang: zh\ntranslationKey: ${key}\ntitle: "原始标题 ${key}"\ndescription: "中文摘要"\ndate: ${date}\n---\n\n${body}\n`;
}

function legacyEnMdx(key: string, body?: string) {
  return zhMdx(key, body).replace("lang: zh", "lang: en") + "\nExisting English translation without a source hash.\n";
}

function withSourceHash(mdx: string, sourceHash: string) {
  return mdx.replace("\n---\n\n", `\nsourceHash: "${sourceHash}"\n---\n\n`);
}

function sourceHashOf(mdx: string) {
  return mdx.match(/^sourceHash: "([a-f0-9]{64})"$/m)?.[1] ?? null;
}

async function createHarness(t: TestContext, options: { failRequests?: boolean } = {}) {
  const root = await mkdtemp(path.join(tmpdir(), "translate-digest-test-"));
  await mkdir(path.join(root, "scripts", "lib"), { recursive: true });
  await mkdir(path.join(root, "src", "content", "ai"), { recursive: true });
  await Promise.all([
    copyFile(path.join(ROOT, "scripts", "translate-digest.ts"), path.join(root, "scripts", "translate-digest.ts")),
    copyFile(path.join(ROOT, "scripts", "lib", "llm.ts"), path.join(root, "scripts", "lib", "llm.ts")),
    copyFile(path.join(ROOT, "scripts", "lib", "weekly-links.ts"), path.join(root, "scripts", "lib", "weekly-links.ts")),
    copyFile(path.join(ROOT, "scripts", "translation-glossary.json"), path.join(root, "scripts", "translation-glossary.json")),
  ]);

  const requests: TranslationRequest[] = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => { raw += chunk; });
    req.on("end", () => {
      const payload = JSON.parse(raw) as {
        model: string;
        messages: { role: string; content: string }[];
      };
      const system = payload.messages.find((message) => message.role === "system")?.content ?? "";
      const user = payload.messages.find((message) => message.role === "user")?.content ?? "";
      requests.push({ model: payload.model, system, user });
      if (options.failRequests) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "deterministic local fixture failure" }));
        return;
      }
      // 保留输入中的链接和标题，便于断言删除/修订后的真实 CLI 输出；不访问外部模型。
      const translated = user.replace("lang: zh", "lang: en") + "\nDeterministic local English translation.\n";
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: translated } }] }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;

  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await rm(root, { recursive: true, force: true });
  });

  async function run(args: string[] = [], withKey = true) {
    const child = spawn(TSX, [path.join(root, "scripts", "translate-digest.ts"), ...args], {
      cwd: root,
      env: {
        ...process.env,
        DOUBAO_API_KEY: withKey ? "local-test-key" : "",
        ARK_API_KEY: "",
        ARK_BASE_URL: `http://127.0.0.1:${port}/api/v3`,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    const timer = setTimeout(() => child.kill("SIGKILL"), 15_000);
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    }).finally(() => clearTimeout(timer));
    return { code, stdout, stderr };
  }

  async function runOk(args: string[] = []) {
    const result = await run(args);
    assert.equal(result.code, 0, `translate-digest 应成功：\n${result.stdout}\n${result.stderr}`);
    return result;
  }

  const contentDir = path.join(root, "src", "content", "ai");
  const paths = (key: string) => ({
    zh: path.join(contentDir, `${key}.zh.mdx`),
    en: path.join(contentDir, `${key}.en.mdx`),
  });
  return { root, contentDir, paths, requests, run, runOk };
}

test("旧镜像缺 sourceHash 才回填，重复运行及 --all 都是零模型调用", async (t) => {
  const h = await createHarness(t);
  const p = h.paths("digest-backfill");
  await Promise.all([
    writeFile(p.zh, zhMdx("digest-backfill")),
    writeFile(p.en, legacyEnMdx("digest-backfill")),
  ]);

  await h.runOk(["--limit=1"]);
  assert.equal(h.requests.length, 1, "缺 sourceHash 的旧 en 必须回填一次");
  const firstHash = sourceHashOf(await readFile(p.en, "utf8"));
  assert.match(firstHash ?? "", /^[a-f0-9]{64}$/);

  await h.runOk(["--limit=1"]);
  await h.runOk(["--all"]);
  assert.equal(h.requests.length, 1, "哈希相同就跳过，--all 也不能退化为全量重译");
  assert.equal(sourceHashOf(await readFile(p.en, "utf8")), firstHash);
});

test("sourceHash 覆盖 zh、prompt、glossary 与实际翻译模型", async (t) => {
  const h = await createHarness(t);
  const p = h.paths("digest-hash-inputs");
  await Promise.all([
    writeFile(p.zh, zhMdx("digest-hash-inputs")),
    writeFile(p.en, withSourceHash(legacyEnMdx("digest-hash-inputs"), "0".repeat(64))),
  ]);

  await h.runOk();
  const hashes = new Set([sourceHashOf(await readFile(p.en, "utf8"))]);
  assert.equal(h.requests.length, 1, "不同 sourceHash 必须重译");

  const llmPath = path.join(h.root, "scripts", "lib", "llm.ts");
  const llm = await readFile(llmPath, "utf8");
  await writeFile(llmPath, llm.replace(/const MODEL_NAME = "[^"]+";/, 'const MODEL_NAME = "doubao-test-next";'));
  await h.runOk();
  assert.equal(h.requests.length, 2, "模型变化必须使旧哈希失效");
  assert.equal(h.requests[1].model, "doubao-test-next", "哈希输入必须是实际请求模型");
  hashes.add(sourceHashOf(await readFile(p.en, "utf8")));

  const glossaryPath = path.join(h.root, "scripts", "translation-glossary.json");
  const glossary = JSON.parse(await readFile(glossaryPath, "utf8")) as { preserve_english: string[] };
  glossary.preserve_english.push("HashSensitiveTerm");
  await writeFile(glossaryPath, JSON.stringify(glossary, null, 2));
  await h.runOk();
  assert.equal(h.requests.length, 3, "glossary 变化必须使旧哈希失效");
  hashes.add(sourceHashOf(await readFile(p.en, "utf8")));

  const scriptPath = path.join(h.root, "scripts", "translate-digest.ts");
  const script = await readFile(scriptPath, "utf8");
  await writeFile(scriptPath, script.replace("natural, fluent English", "natural, precise English"));
  await h.runOk();
  assert.equal(h.requests.length, 4, "prompt 变化必须使旧哈希失效");
  hashes.add(sourceHashOf(await readFile(p.en, "utf8")));
  assert.equal(hashes.size, 4, "每组源内容、prompt/glossary、模型都必须产生不同哈希");
});

test("无 API key 且指定 --expect 时非零退出且不调用模型", async (t) => {
  const h = await createHarness(t);
  const p = h.paths("digest-no-key");
  await writeFile(p.zh, zhMdx("digest-no-key"));

  const result = await h.run(["--expect=digest-no-key"], false);
  assert.equal(result.code, 2, `${result.stdout}\n${result.stderr}`);
  assert.equal(h.requests.length, 0);
});

test("未指定 --expect 时全部翻译失败也必须非零退出", async (t) => {
  const h = await createHarness(t, { failRequests: true });
  const p = h.paths("digest-total-failure");
  await writeFile(p.zh, zhMdx("digest-total-failure"));

  const result = await h.run();
  assert.equal(result.code, 1, `失败不能被 exit 0 吞掉：\n${result.stdout}\n${result.stderr}`);
  assert.equal(h.requests.length, 2, "真实 CLI 应保留现有的一次重试行为");
  assert.match(result.stdout, /成功 0 · 失败 1/);
  await assert.rejects(readFile(p.en, "utf8"), { code: "ENOENT" });
});

test("localizeWeeklyEnglish 实现指纹变化会使 weekly 镜像失效且重复运行零调用", async (t) => {
  const h = await createHarness(t);
  const p = h.paths("weekly-2026-W52");
  await writeFile(p.zh, zhMdx("weekly-2026-W52", "正文用于验证 weekly 链接后处理。\n[AI](/ai/)"));

  await h.runOk();
  const firstHash = sourceHashOf(await readFile(p.en, "utf8"));
  assert.match(await readFile(p.en, "utf8"), /\]\(\/en\/ai\/\)/);
  await h.runOk();
  assert.equal(h.requests.length, 1, "未改任何输入时必须保持幂等");

  const linksPath = path.join(h.root, "scripts", "lib", "weekly-links.ts");
  const links = await readFile(linksPath, "utf8");
  const changedLinks = links.replace("](/en/$1/", "](/en/$1/?v=2");
  assert.notEqual(changedLinks, links, "fixture 必须真实改变链接规则实现");
  await writeFile(linksPath, changedLinks);
  await h.runOk();
  assert.equal(h.requests.length, 2, "链接规则实现变化必须使旧 sourceHash 失效");
  const translated = await readFile(p.en, "utf8");
  assert.match(translated, /\]\(\/en\/ai\/\?v=2\)/);
  assert.notEqual(sourceHashOf(translated), firstHash);
  await h.runOk();
  assert.equal(h.requests.length, 2, "新链接规则下重复运行仍应零调用");
});

test("英文后处理函数实现指纹变化会使镜像失效且重复运行零调用", async (t) => {
  const h = await createHarness(t);
  const p = h.paths("digest-postprocess-hash");
  await writeFile(p.zh, zhMdx("digest-postprocess-hash"));

  await h.runOk();
  const firstHash = sourceHashOf(await readFile(p.en, "utf8"));
  await h.runOk();
  assert.equal(h.requests.length, 1, "未改后处理时必须保持幂等");

  const scriptPath = path.join(h.root, "scripts", "translate-digest.ts");
  const script = await readFile(scriptPath, "utf8");
  const changedScript = script.replace(
    "const withLang = out\n",
    'const withLang = out.replace("lang: en", "lang: en")\n',
  );
  assert.notEqual(changedScript, script, "fixture 必须真实改变后处理函数实现");
  await writeFile(scriptPath, changedScript);
  await h.runOk();
  assert.equal(h.requests.length, 2, "后处理实现变化必须使旧 sourceHash 失效");
  assert.notEqual(sourceHashOf(await readFile(p.en, "utf8")), firstHash);
  await h.runOk();
  assert.equal(h.requests.length, 2, "新后处理实现下重复运行仍应零调用");
});

test("rel 纳入哈希：digest 重命名为 weekly 必须重译并应用链接本地化", async (t) => {
  const h = await createHarness(t);
  const digest = h.paths("digest-rename-to-weekly");
  const weekly = h.paths("weekly-2026-W52");
  await writeFile(digest.zh, zhMdx("digest-rename-to-weekly", "正文用于验证双向路径重命名。\n[AI](/ai/)"));
  await h.runOk();
  const firstHash = sourceHashOf(await readFile(digest.en, "utf8"));
  assert.match(await readFile(digest.en, "utf8"), /\]\(\/ai\/\)/);

  await rename(digest.zh, weekly.zh);
  await rename(digest.en, weekly.en);
  await h.runOk();
  assert.equal(h.requests.length, 2, "digest → weekly 的 rel 变化必须使旧哈希失效");
  const translated = await readFile(weekly.en, "utf8");
  assert.match(translated, /\]\(\/en\/ai\/\)/);
  assert.notEqual(sourceHashOf(translated), firstHash);
});

test("rel 纳入哈希：weekly 重命名为 digest 必须重译并移除链接本地化", async (t) => {
  const h = await createHarness(t);
  const weekly = h.paths("weekly-2026-W52");
  const digest = h.paths("digest-rename-from-weekly");
  await writeFile(weekly.zh, zhMdx("weekly-2026-W52", "正文用于验证双向路径重命名。\n[AI](/ai/)"));
  await h.runOk();
  const firstHash = sourceHashOf(await readFile(weekly.en, "utf8"));
  assert.match(await readFile(weekly.en, "utf8"), /\]\(\/en\/ai\/\)/);

  await rename(weekly.zh, digest.zh);
  await rename(weekly.en, digest.en);
  await h.runOk();
  assert.equal(h.requests.length, 2, "weekly → digest 的 rel 变化必须使旧哈希失效");
  const translated = await readFile(digest.en, "utf8");
  assert.match(translated, /\]\(\/ai\/\)/);
  assert.doesNotMatch(translated, /\]\(\/en\/ai\/\)/);
  assert.notEqual(sourceHashOf(translated), firstHash);
});

test("localizeWeeklyEnglish 指纹只作用于 weekly，规则变化不重译 digest", async (t) => {
  const h = await createHarness(t);
  const digest = h.paths("digest-weekly-fingerprint-scope");
  const weekly = h.paths("weekly-2026-W52");
  await Promise.all([
    writeFile(digest.zh, zhMdx("digest-weekly-fingerprint-scope", "正文用于验证指纹作用域。\n[AI](/ai/)")),
    writeFile(weekly.zh, zhMdx("weekly-2026-W52", "正文用于验证指纹作用域。\n[AI](/ai/)")),
  ]);
  await h.runOk();
  assert.equal(h.requests.length, 2);
  const digestBefore = await readFile(digest.en, "utf8");

  const linksPath = path.join(h.root, "scripts", "lib", "weekly-links.ts");
  const links = await readFile(linksPath, "utf8");
  const changedLinks = links.replace("](/en/$1/", "](/en/$1/?v=2");
  assert.notEqual(changedLinks, links);
  await writeFile(linksPath, changedLinks);
  await h.runOk();
  assert.equal(h.requests.length, 3, "只允许 weekly 因链接规则变化而重译");
  assert.match(h.requests[2].user, /translationKey: weekly-2026-W52/);
  assert.equal(await readFile(digest.en, "utf8"), digestBefore, "digest 内容和 sourceHash 都必须保持不变");
  assert.match(await readFile(weekly.en, "utf8"), /\]\(\/en\/ai\/\?v=2\)/);
  await h.runOk();
  assert.equal(h.requests.length, 3, "新规则下再次运行必须全部幂等");
});

test("中文删除条目会使英文失效，重译后移除失效链接", async (t) => {
  const h = await createHarness(t);
  const p = h.paths("digest-delete-item");
  const original = zhMdx(
    "digest-delete-item",
    "正文内容用于验证删除条目后的镜像更新。\n- [保留条目](/ai/keep/)\n- [删除条目](/ai/remove/)",
  );
  await writeFile(p.zh, original);
  await h.runOk();
  assert.match(await readFile(p.en, "utf8"), /\/ai\/remove\//);

  await writeFile(p.zh, original.replace("- [删除条目](/ai/remove/)\n", ""));
  await h.runOk();
  assert.equal(h.requests.length, 2, "删除中文条目后必须重译，不能因为 en 存在而跳过");
  const translated = await readFile(p.en, "utf8");
  assert.match(translated, /\/ai\/keep\//);
  assert.doesNotMatch(translated, /\/ai\/remove\//);
});

test("中文修订会触发重译并更新英文标题", async (t) => {
  const h = await createHarness(t);
  const p = h.paths("digest-revise");
  const original = zhMdx("digest-revise");
  await writeFile(p.zh, original);
  await h.runOk();
  const firstHash = sourceHashOf(await readFile(p.en, "utf8"));

  await writeFile(p.zh, original.replace("原始标题", "修订后的标题"));
  await h.runOk();
  assert.equal(h.requests.length, 2, "中文修订必须触发第二次翻译");
  const translated = await readFile(p.en, "utf8");
  assert.match(translated, /修订后的标题/);
  assert.notEqual(sourceHashOf(translated), firstHash);
});

test("--limit 按内容日期倒序、相对路径决胜，不受 mtime 影响", async (t) => {
  const h = await createHarness(t);
  const entries = [
    { key: "digest-old", date: "2026-12-30", mtime: "2027-01-04T00:00:00Z" },
    { key: "digest-new-b", date: "2026-12-31", mtime: "2027-01-02T00:00:00Z" },
    { key: "digest-new-a", date: "2026-12-31", mtime: "2027-01-03T00:00:00Z" },
  ];
  for (const { key, date, mtime } of entries) {
    const p = h.paths(key);
    await Promise.all([
      writeFile(p.zh, zhMdx(key, undefined, date)),
      writeFile(p.en, legacyEnMdx(key)),
    ]);
    const timestamp = new Date(mtime);
    await utimes(p.zh, timestamp, timestamp);
  }

  await h.runOk(["--limit=1"]);
  assert.equal(h.requests.length, 1);
  assert.match(h.requests[0].user, /translationKey: digest-new-a/, "内容日期相同时必须按路径排序");

  await h.runOk(["--limit=1"]);
  assert.equal(h.requests.length, 2);
  assert.match(h.requests[1].user, /translationKey: digest-new-b/, "较新内容必须先于 mtime 更新的旧内容");

  await h.runOk(["--limit=1"]);
  assert.equal(h.requests.length, 3);
  assert.match(h.requests[2].user, /translationKey: digest-old/);
});

test("英文写盘使用同目录临时文件加 rename，成功目录不残留临时文件", async (t) => {
  const h = await createHarness(t);
  const p = h.paths("digest-atomic");
  await writeFile(p.zh, zhMdx("digest-atomic"));
  await h.runOk();

  const script = await readFile(path.join(ROOT, "scripts", "translate-digest.ts"), "utf8");
  assert.match(script, /await fs\.writeFile\(tempPath, content, "utf-8"\)/);
  assert.match(script, /await fs\.rename\(tempPath, dstPath\)/, "最终替换必须是原子 rename");
  assert.doesNotMatch(script, /await fs\.writeFile\(dstPath/);
  const temporaryFiles = (await readdir(h.contentDir)).filter((name) => name.includes(".tmp"));
  assert.deepEqual(temporaryFiles, []);
});
