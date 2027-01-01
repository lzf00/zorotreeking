/**
 * 测试不许"偷偷依赖构建产物"（第 181 轮）。
 *
 * 事故：我给 `/now` 写了条测试，直接 `readFile("../dist/now/index.html")`。
 * 本地 `npm run gate` 里 `dist/` 早就在（上一轮构建留下的），所以一直是绿的；
 * 而 CI 的 `deploy.yml` 是**先跑测试（第 5 步）再构建（第 11 步）** ——
 * 于是两次部署都挂在 "Unit and guard tests"，站点停在旧版本。
 *
 * 这类错误的可怕之处是**本地完全看不见**：门禁绿的，部署红着。
 * 所以这里把"CI 顺序"变成一条可以本地执行的规则：任何读 `../dist/` 的测试必须有兜底。
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const DIR = new URL("../tests/", import.meta.url);
const FALLBACKS = [/\.catch\(\s*\(\s*\)\s*=>\s*null\s*\)/, /existsSync\(/, /\.catch\(\(\) => null\)/];

test("读 dist/ 的测试必须自己兜底（CI 先跑测试、后构建）", () => {
  const offenders: string[] = [];
  for (const file of readdirSync(DIR).filter((f) => f.endsWith(".test.ts"))) {
    const text = readFileSync(new URL(file, DIR), "utf8");
    if (file === "test-order-guard.test.ts") continue; // 这条规则自己就写着 dist 两个字
    if (!/\.\.\/dist\//.test(text)) continue;
    if (FALLBACKS.some((re) => re.test(text))) continue;
    offenders.push(file);
  }
  assert.deepEqual(offenders, [], `这些测试读了 ../dist/ 却没有兜底，CI 里会因为没有构建产物而失败：${offenders.join(", ")}`);
});

test("前提仍成立：deploy.yml 的测试步骤排在构建之前", async () => {
  const yml = await readFile(new URL("../.github/workflows/deploy.yml", import.meta.url), "utf8");
  const tests = yml.indexOf("Unit and guard tests");
  const build = yml.indexOf("name: Build site");
  assert.ok(tests > 0 && build > 0, "找不到这两步");
  assert.ok(tests < build, "顺序变了的话，dist 依赖的测试就不再有风险 —— 这条守卫要跟着改");
});

/**
 * 「不许出现 X」的断言必须先剥注释（第 240 轮）。
 *
 * 这一课付了四次学费，第 239 轮是第二次在同一条规则上栽：
 * 我在 `chat-view.ts` 的注释里写了「不设 aria-modal」，于是「非模态浮层不许出现
 * aria-modal」的守卫扫红了自己写的注释。注释不是代码，写"不许 X"的说明不该触发
 * "不许 X" 的检查 —— 但靠人记得每处都手写 `stripComments()` 显然不成立，所以这里
 * 把「记得」变成一条机器规则：读 `src/` 源码做否定断言的，变量要么在赋值时剥过注释，
 * 要么在断言时剥一次。
 *
 * 判定范围刻意保守：只看 `assert.doesNotMatch(变量, …)`（含 `doesNotMatch` 的
 * `node:assert` 同义写法），且该变量的赋值语句里出现了 `src/`。读 `dist/` 产物的
 * 断言不在其列（产物本来就该按 HTML 注释单独处理）。
 */
function findUnstrippedAbsenceAssertions(file: string, text: string): Array<{ line: number; variable: string }> {
  const lines = text.split("\n");
  // 已经剥注释的读取助手（例如 `const read = async (p) => stripComments(await readFile(...))`）
  const helpers = new Set<string>();
  for (const line of lines) {
    const match = /const\s+(\w+)\s*=\s*(?:async\s*)?\(?[^=]*=>[\s\S]*stripComments\(/.exec(line);
    if (match) helpers.add(match[1]);
  }

  const found: Array<{ line: number; variable: string }> = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const usage = /doesNotMatch\(\s*([A-Za-z_$][\w$]*)\s*,/.exec(line);
    if (!usage) continue;
    if (line.includes("stripComments(")) continue;
    const variable = usage[1];

    let assignment = "";
    for (let back = index; back >= 0 && back > index - 40; back -= 1) {
      if (new RegExp(`\\bconst\\s+${variable}\\b\\s*=`).test(lines[back])) {
        const slice = lines.slice(back, index + 1).join("\n");
        assignment = slice.slice(0, slice.indexOf(";") + 1 || slice.length);
        break;
      }
    }
    if (!assignment || !assignment.includes("src/")) continue;
    if (assignment.includes("stripComments(")) continue;
    const call = /await\s+(\w+)\(/.exec(assignment);
    if (call && helpers.has(call[1])) continue;
    found.push({ line: index + 1, variable });
  }
  return found;
}

test("读源码做「不许出现」断言前必须先剥注释", async () => {
  const dir = new URL("../tests/", import.meta.url);
  const offenders: string[] = [];
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".test.ts"))) {
    if (file === "test-order-guard.test.ts") continue;
    const text = readFileSync(new URL(file, dir), "utf8");
    for (const hit of findUnstrippedAbsenceAssertions(file, text)) {
      offenders.push(`${file}:${hit.line}（${hit.variable}）`);
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `这些否定断言没有剥注释，注释里出现被禁字符串时会误报：${offenders.join(", ")}`,
  );
});

test("Node 测试运行器串行执行测试文件，避免子进程 IPC 帧竞争", async () => {
  const pkg = await readFile(new URL("../package.json", import.meta.url), "utf8");
  assert.match(pkg, /"test":\s*"node --import tsx --test --test-concurrency=1 tests\/\*\.test\.ts"/);
});

test("stripComments 的契约：剥注释，但别把 URL 当注释", async () => {
  const { stripComments } = await import("./lib/source-text");
  assert.equal(stripComments("const a = 1; // aria-modal"), "const a = 1; ");
  assert.equal(stripComments("<!-- client:idle -->\n<div />").trim(), "<div />");
  assert.equal(stripComments("/* recharts */\nimport x from 'y';").trim(), "import x from 'y';");
  // 协议相对 URL 与 https:// 都不是注释 —— 早先的版本会把 "//cdn… 后半行删掉
  assert.match(stripComments('<img src="//cdn.example.com/a.png">'), /\/\/cdn\.example\.com/);
  assert.match(stripComments('const u = "https://example.com/a";'), /https:\/\/example\.com/);
});

test("守卫自己能抓到反例（不是空转）", () => {
  const sample = [
    'const read = async (p: string) => readFile(new URL(`../${p}`, import.meta.url), "utf8");',
    'const src = await read("src/components/X.astro");',
    "assert.doesNotMatch(src, /aria-modal/);",
  ].join("\n");
  assert.equal(findUnstrippedAbsenceAssertions("sample.test.ts", sample).length, 1, "反例必须被判红");

  const fixed = sample.replace("doesNotMatch(src,", "doesNotMatch(stripComments(src),");
  assert.equal(findUnstrippedAbsenceAssertions("sample.test.ts", fixed).length, 0, "剥过注释就该放行");

  // 读 dist 产物不在规则范围内（产物按 HTML 注释单独处理）
  const distSample = 'const page = await read("dist/index.html");\nassert.doesNotMatch(page, /client:load/);';
  assert.equal(findUnstrippedAbsenceAssertions("sample.test.ts", distSample).length, 0);
});
