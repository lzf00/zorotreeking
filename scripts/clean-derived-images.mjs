/**
 * 清掉所有派生图片（缩略图 / hero / og），让 build 重新生成。
 *
 * 什么时候需要：
 *  - 改了 `scripts/build-photo-manifests.ts` 里的质量常量（mtime 守卫不会重生成旧质量的图）；
 *  - 怀疑某张派生图坏了、想强制重来。
 *
 * 只删派生文件，原图（.jpeg/.jpg/.png/.webp 原片）一律不动。
 *
 * 第 256 轮加 `--stale`：只找**过期**派生件 —— 原图已经不在了，而且没有任何 manifest /
 * 页面引用它。原来的模式（全删）对「照片被删掉、变体留在仓库里」这种慢性膨胀没用：
 * 那些文件是 git 已跟踪的，脚本按设计跳过，于是一直跟着每次部署发布出去（实测 74 个 / 2.24 MB）。
 *
 *   npm run clean:derived -- --stale              # 只列清单，不删（默认就是 dry-run）
 *   npm run clean:derived -- --stale --write      # 真删「未被跟踪」的过期件
 *   npm run clean:derived -- --stale --write --include-tracked   # 连 git 已跟踪的也删
 *
 * 默认不删已跟踪文件：删它们等于改动仓库，应该有意识地做（`git rm`），不该被顺手带走。
 */
import { execFileSync } from "node:child_process";
import { readdir, readFile, stat, unlink } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const DERIVED = [
  /\.thumb\d*\.webp$/i,
  /\.hero\.webp$/i,
  /\.mid\.webp$/i,
  /\.og\.jpg$/i,
  /(\.og)?\.w640\.(?:jpg|webp)$/i,
  /(\.og)?\.w960\.(?:jpg|webp)$/i,
  // 派生变体的派生（历史遗留）：.og.w640.webp 之类
  /\.(?:og|thumb|hero)\.w(?:640|960)\.webp$/i,
];
const ROOT = path.resolve(import.meta.dirname, "..", "public", "photos");

/** 派生文件名识别（与 build-photo-manifests.ts 的跳过滤镜保持一致） */
export function isDerivedName(name) {
  return DERIVED.some((re) => re.test(name));
}

/**
 * 去掉派生后缀，得到原图的主干名（不含扩展名）：
 * `a.hero.webp` → `a`；`a.og.w960.jpg` → `a`；`a.jpg` → `a`。
 *
 * 第 256 轮第一版只剥「派生后缀+扩展名」，于是 `a.jpg` 被当成主干 `a.jpg`、和 `a` 对不上，
 * 把所有「有原图但没被引用」的变体全判成过期（110 个里大部分是误报）。先剥扩展名再剥派生的派生。
 */
export function originalStem(name) {
  let stem = name.replace(/\.(?:webp|jpe?g|png|avif)$/i, "");
  let changed = true;
  while (changed) {
    changed = false;
    const next = stem.replace(/\.(?:thumb\d*|thumb|hero|mid|og|w640|w960)$/i, "");
    if (next !== stem) {
      stem = next;
      changed = true;
    }
  }
  return stem;
}

/**
 * 过期派生件：原图已不存在，且没有任何语料引用它。
 *
 * 判据故意窄 —— 只认「同一目录下没有对应原图」这一种情况。宽判据（只看有没有被引用）
 * 会假阳性：`xxx.og.w960.jpg` 这种派生-of-派生在 HTML 里不出现、只在 cover-variants 的
 * 生成清单里，第 260 轮第一版就差点把入库的日报封面变体判成垃圾。
 *
 * @param {{ files: string[], corpus: string }} input files 是相对 public/photos 的路径（POSIX 分隔）
 * @returns {{ file: string, stem: string }[]}
 */
export function staleDerivedFiles({ files, corpus }) {
  const byDir = new Map();
  for (const file of files) {
    const dir = path.posix.dirname(file);
    if (!byDir.has(dir)) byDir.set(dir, []);
    byDir.get(dir).push(path.posix.basename(file));
  }
  const stale = [];
  for (const file of files) {
    const base = path.posix.basename(file);
    if (!isDerivedName(base)) continue;
    const stem = originalStem(base);
    if (!stem || stem === base) continue;
    const dir = path.posix.dirname(file);
    const siblings = byDir.get(dir) ?? [];
    // 同目录还有不是派生的同名文件 → 原图在，这个变体是活的
    const hasOriginal = siblings.some((name) => !isDerivedName(name) && originalStem(name) === stem);
    if (hasOriginal) continue;
    if (corpus.includes("/photos/" + file)) continue;
    stale.push({ file, stem });
  }
  return stale;
}

/** 全部文件（不过滤派生）—— 判断「原图还在不在」必须看全集 */
async function walkAll(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walkAll(full)));
    else out.push(full);
  }
  return out;
}

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full)));
    else if (DERIVED.some((re) => re.test(entry.name))) out.push(full);
  }
  return out;
}

/**
 * 有些派生变体是**入库**的（`tests/cover-variants.test.ts` 要求日报封面的 w640/w960 变体在仓库里，
 * 否则构建前的那一步没跑就会缺图）。所以这里必须跳过 git 已跟踪的文件，只清本地产生的垃圾。
 */
function trackedFiles() {
  try {
    const out = execFileSync("git", ["ls-files", "-z", "public/photos"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    return new Set(out.split("\0").filter(Boolean).map((p) => path.resolve(import.meta.dirname, "..", p)));
  } catch {
    return new Set();
  }
}

/**
 * 顶层不做任何删除动作 —— **import 即执行** 在这类脚本上是灾难级的（第 256 轮实测）：
 * 调试时 `import("./scripts/clean-derived-images.mjs")` 直接跑了删除分支，
 * 一口气删掉 267 个派生图片（5.9 MB，幸好都是可重建的未跟踪文件）。
 * 和第 251 轮 `check-nojs-hints` 的教训同一条：可被 import 的脚本必须有 main guard。
 */
async function main() {
const argv = process.argv.slice(2);
const dryRun = argv.includes("--dry-run");

/** 语料：src 里的 manifest / data / astro 源码，用来判断某个派生件还有没有人引用 */
async function readCorpus() {
  const roots = [path.resolve(import.meta.dirname, "..", "src"), path.resolve(import.meta.dirname, "..", "dist")];
  const out = [];
  const visit = async (dir) => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await visit(full);
      else if (/\.(html|json|mdx?|astro|ts|mjs|ya?ml)$/i.test(entry.name)) {
        try {
          const info = await stat(full);
          if (info.size < 2_000_000) out.push(await readFile(full, "utf8"));
        } catch {
          /* 读不到就跳过 */
        }
      }
    }
  };
  for (const root of roots) await visit(root);
  return out.join("\n");
}

if (argv.includes("--stale")) {
  const tracked = trackedFiles();
  // ⚠️ 不能用 `walk()`：它只返回派生文件，拿它当「全部文件」会让每个派生件都找不到原图，
  // 于是全部被判成过期（第 256 轮实测：110 个里绝大多数是误报）。
  const all = await walkAll(ROOT).catch(() => []);
  const rel = all.map((file) => path.relative(ROOT, file).split(path.sep).join("/"));
  const corpus = await readCorpus();
  const stale = staleDerivedFiles({ files: rel, corpus });
  let bytes = 0;
  const removable = [];
  for (const { file } of stale) {
    const full = path.join(ROOT, file);
    let info;
    try {
      info = await stat(full);
    } catch {
      continue;
    }
    bytes += info.size;
    const isTracked = tracked.has(full);
    if (!isTracked || argv.includes("--include-tracked")) removable.push({ full, isTracked });
  }
  const write = argv.includes("--write");
  console.log(
    `过期派生件 ${stale.length} 个 / ${(bytes / 1024 / 1024).toFixed(2)} MB（原图已不存在、也没被引用）`,
  );
  for (const { file } of stale.sort((a, b) => a.file.localeCompare(b.file)).slice(0, 12)) console.log(`  ${file}`);
  if (stale.length > 12) console.log(`  …还有 ${stale.length - 12} 个`);
  const skippedTracked = removable.length < stale.length ? stale.length - removable.length : 0;
  if (skippedTracked) console.log(`跳过 ${skippedTracked} 个 git 已跟踪的过期件（要一起删加 --include-tracked）`);
  if (!write) {
    console.log(`
这只是清单。确认无误后加 --write 才会真删${skippedTracked ? "（已跟踪的仍需 --include-tracked）" : ""}。`);
    process.exit(0);
  }
  for (const { full } of removable) await unlink(full);
  console.log(`
已删除 ${removable.length} 个过期派生件（${(bytes / 1024 / 1024).toFixed(2)} MB 里属于可删的那部分）`);
  process.exit(0);
}

const tracked = trackedFiles();
const all = await walk(ROOT).catch(() => []);
const files = all.filter((f) => !tracked.has(f));
const skipped = all.length - files.length;
let bytes = 0;
for (const file of files) {
  bytes += (await stat(file)).size;
  if (!dryRun) await unlink(file);
}
console.log(
  `${dryRun ? "将删除" : "已删除"} ${files.length} 个派生图片（${(bytes / 1024 / 1024).toFixed(1)} MB）` +
    (dryRun ? "，去掉 --dry-run 再执行一次才会真删" : "，下次 build 会重新生成"),
);
if (skipped) console.log(`跳过 ${skipped} 个 git 已跟踪的衍生件（日报封面变体是入库的）`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
