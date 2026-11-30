/**
 * `astro check` 的「零提示」守门（第 247 轮）。
 *
 * 之前这个仓库是 0 错误 / 0 警告 / **33 条提示**：一堆没用的 import、没用上的解构、
 * 对同步函数白 await 一次。提示不拦构建，所以一直堆着 —— 结果是每次看 `npm run check`
 * 都要在一屏噪音里找真问题，且「变量没人用」这种信号彻底失效（33 条里躺着的是真没用的东西）。
 *
 * 现在把 check 包一层：照原样打印 astro check 的输出，但**提示不为 0 就退出非零**。
 * 只包一层、不额外跑一遍，所以全站检查耗时不变。
 *
 * 为什么连提示也管：代码可读性靠的就是「新增的无用代码立刻变红」，
 * 而不是等某次大扫除。想加提示就必须同时删掉一条旧的，成本可见。
 */
import { spawnSync } from "node:child_process";

const result = spawnSync("npx", ["astro", "check"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
process.stdout.write(output);

if (result.status !== 0) process.exit(result.status ?? 1);

const plain = output.replace(/\x1b\[[0-9;]*m/g, "");
const hints = Number(plain.match(/- (\d+) hints?/)?.[1] ?? 0);
const warnings = Number(plain.match(/- (\d+) warnings?/)?.[1] ?? 0);
const errors = Number(plain.match(/- (\d+) errors?/)?.[1] ?? 0);

if (errors > 0 || warnings > 0 || hints > 0) {
  console.error(
    `\n[check] astro check 有 ${errors} 错误 / ${warnings} 警告 / ${hints} 提示：errors 与 warnings 本来就是红的，` +
      `hints 从第 247 轮起也算红（ts(6133) 未使用、ts(80007) 白 await 之类会积累成噪音）。`,
  );
  if (hints > 0) {
    const lines = plain
      .split("\n")
      .filter((line) => /warning ts\(\d+\)/.test(line))
      .slice(0, 10)
      .map((line) => line.trim());
    console.error(lines.join("\n"));
  }
  process.exit(1);
}
