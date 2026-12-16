/**
 * 本地门禁必须覆盖 CI 会用到的运行时检查（第 143 轮）。
 *
 * 真实事故：`check:interactions` 只在 `deploy.yml` 里跑，本地 `npm run gate` 不含它。
 * 第 143 轮把主题按钮的 aria-label 本地化后，本地全绿、推送后 CI 红在
 * 「Interaction smoke」→ 部署被回滚，生产停在上一版 17 分钟才发现。
 *
 * 这条不是"把所有 CI 步骤搬进本地"（那样门禁要跑半小时），而是钉住那些
 * **只在 CI 里跑、坏了会让部署回滚**的交互类检查。
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("本地门禁包含交互自检与双主题可访问性快检", async () => {
  const pkg = JSON.parse(await read("package.json"));
  const gate: string = pkg.scripts.gate;
  assert.match(gate, /check:interactions/, "交互自检不在门禁里，推送后才发现就晚了（会回滚部署）");
  assert.match(gate, /check:a11y:fast/);
  // 顺序：必须在 build 之后（这些检查读 dist）
  assert.ok(gate.indexOf("npm run build") < gate.indexOf("check:interactions"), "必须先 build 再跑交互自检");
});

test("本地门禁包含运行时自检，且参数与 CI 一致", async () => {
  const pkg = JSON.parse(await read("package.json"));
  const gate: string = pkg.scripts.gate;
  assert.match(gate, /check:runtime/, "运行时自检（JS 报错/控制台错误/CLS）不在门禁里");
  // CI 用 --cls=0.12 --lcp=8000（runner 环境噪声大）；本地必须同一口径，
  // 否则本地 0.1 绿、CI 0.12 红的情况又会出现
  assert.match(gate, /--cls=0\.12/);
  assert.match(gate, /--lcp=8000/);
});

test("deploy.yml 的运行命令都能在 package.json 里找到", async () => {
  const pkg = JSON.parse(await read("package.json"));
  const workflow = await read(".github/workflows/deploy.yml");
  const commands = [...workflow.matchAll(/npm run ([a-z0-9:.-]+)([^\n>]*)/g)]
    .map((m) => `${m[1]}${m[2]}`)
    .filter((cmd) => !cmd.includes("--context")); // report-ci-status 不是检查项
  const names = commands.map((cmd) => cmd.split(/\s+/)[0]);
  for (const name of new Set(names)) {
    assert.ok(pkg.scripts[name], `deploy.yml 用到了 package.json 里不存在的脚本：npm run ${name}`);
  }
});

test("deploy.yml 里的交互烟测步骤确实存在（两边对得上）", async () => {
  const workflow = await read(".github/workflows/deploy.yml");
  assert.match(workflow, /Interaction smoke/);
  assert.match(workflow, /npm run check:interactions/);
});

test("交互自检里的选择器不能绑在会翻译的文案上", async () => {
  const script = await read("scripts/check-interactions.mjs");
  const themeScenario = script.slice(script.indexOf("深色模式切换"), script.indexOf("async function main"));
  assert.match(themeScenario, /#theme-toggle/, "主题按钮要用稳定 id 选择");
  assert.doesNotMatch(themeScenario, /aria-label="toggle theme"/, "绑英文字面量，本地化后必红");
});

/**
 * 反向守卫（第 1215 轮）：不只要求「CI 跑的东西本地也能跑」，还要求
 * 「本地门禁里的关键静态检查 CI 必须跑」。
 *
 * 真实缺口：2026-12 审查实测 gate 有 37 步，`deploy.yml` 只覆盖 7 步 ——
 * 站内断链（check:links）、页面重量（check:weight）、图片预算（check:images）
 * 从来没有在 CI 里跑过，漂移只能靠人手跑 gate 才发现。
 */
test("部署链必须跑站内断链 / 页面重量 / 图片预算", async () => {
  const workflow = await read(".github/workflows/deploy.yml");
  for (const [name, why] of [
    ["check:links", "站内断链不会抛异常，只会让读者点到 404"],
    ["check:weight", "页面重量漂移没有 CI 兜底就会一个月涨 30 KB 才被发现"],
    ["check:images", "图片预算超了只影响首屏速度，本地不跑就没人管"],
  ] as const) {
    assert.match(workflow, new RegExp(`npm run ${name}\\b`), `deploy.yml 没有跑 npm run ${name}：${why}`);
  }
  // 顺序：都在 build 之后（这些脚本读 dist）
  const buildAt = workflow.indexOf("npm run build");
  for (const name of ["check:links", "check:weight", "check:images"]) {
    assert.ok(buildAt < workflow.indexOf(`npm run ${name}`), `${name} 必须在 build 之后跑（要读 dist）`);
  }
});
