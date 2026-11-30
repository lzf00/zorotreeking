/**
 * 把内容新鲜度同步成一条 GitHub Issue（第 97 轮）。
 *
 * 取代第 85 轮的 `content/freshness` commit status —— 那条状态让每个提交都挂红叉，
 * 导致警报疲劳（详见 scripts/lib/freshness-issue.mjs 的说明）。
 *
 * 用法：
 *   node scripts/publish-freshness-issue.mjs            # 有 token 就真的建/关 issue
 *   node scripts/publish-freshness-issue.mjs --dry-run   # 只打印将要做什么
 *   node scripts/publish-freshness-issue.mjs --json      # 机器可读
 *
 * 退出码恒为 0：这是「报告」不是「判定」。要不要红由 workflow 里的 check-freshness 决定，
 * 免得报告失败本身被误当成内容停更。
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

import { summarizeFreshness } from "./check-freshness.mjs";
import { api } from "./lib/github-issues.mjs";
import { ISSUE_LABEL, ISSUE_TITLE, buildIssue, decide, pickIssue } from "./lib/freshness-issue.mjs";

// 第 256 轮：这两个函数挪到 scripts/lib/github-issues.mjs 共享给「站点健康」那条报警线；
// 这里保留再导出，避免既有测试/调用方改 import 路径。
export { isMissingLabel, splitCurlOutput } from "./lib/github-issues.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");


export async function main(argv = process.argv.slice(2)) {
  const summary = summarizeFreshness({ root: ROOT });
  const desired = buildIssue(summary);
  const dryRun = argv.includes("--dry-run");

  if (argv.includes("--json")) {
    process.stdout.write(`${JSON.stringify({ summary, desired }, null, 2)}\n`);
    return;
  }
  console.log(`${desired.action === "close" ? "✓" : "✗"} 内容新鲜度：${summary.ok ? "全部在阈值内" : "存在停更"} → issue 应${desired.action === "close" ? "关闭" : "打开"}`);

  const token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (dryRun || !token || !repo) {
    console.log("（没有 token 或 --dry-run，只打印，不改 issue）");
    return;
  }

  const listed = await api("GET", `https://api.github.com/repos/${repo}/issues?state=all&labels=${encodeURIComponent(ISSUE_LABEL)}&per_page=20`, null, token).catch(() => null);
  if (listed && listed.status !== 200) {
    console.log(`::warning::读取 issue 列表失败（HTTP ${listed.status}）：${listed.body?.message ?? ""}`);
    return;
  }
  const existing = pickIssue(Array.isArray(listed?.body) ? listed.body : [], ISSUE_TITLE);
  const plan = decide(desired, existing);
  console.log(`已有 issue：${existing ? `#${existing.number}（${existing.state}）` : "无"} → ${plan.method}${plan.reason ? ` (${plan.reason})` : ""}`);

  if (plan.method === "none") return;

  const payload = { title: desired.title, body: desired.body, labels: [ISSUE_LABEL] };
  if (plan.method === "POST") {
    let created = api("POST", `https://api.github.com/repos/${repo}/issues`, payload, token);
    // 仓库里从没建过 `content/freshness` 这个 label 时，GitHub 会直接 422 拒掉，
    // 而不是"自动带上一个新 label"。第 178 轮实测：仓库里 issue 数为 0、label 也没有，
    // 于是第一次真要报警时根本发不出去 —— 报警器只在最需要的时刻坏了。
    if (isMissingLabel(created)) {
      console.log(`label「${ISSUE_LABEL}」不存在，先创建它`);
      const label = api("POST", `https://api.github.com/repos/${repo}/labels`, {
        name: ISSUE_LABEL,
        color: "d93f0b",
        description: "内容流水线停更（freshness-watch 自动维护）",
      }, token);
      if (label.status >= 300) {
        console.log(`::warning::创建 label 失败（HTTP ${label.status}）：${label.body?.message ?? ""}，改为不带 label 建 issue`);
        const { labels: _labels, ...noLabel } = payload;
        created = api("POST", `https://api.github.com/repos/${repo}/issues`, noLabel, token);
      } else {
        created = api("POST", `https://api.github.com/repos/${repo}/issues`, payload, token);
      }
    }
    if (created.status >= 300) {
      console.log(`::warning::新建 issue 失败（HTTP ${created.status}）：${created.body?.message ?? ""}`);
      return;
    }
    console.log(`已新建 issue #${created.body?.number}`);
    return;
  }
  const patched = api(
    "PATCH",
    `https://api.github.com/repos/${repo}/issues/${existing.number}`,
    desired.action === "close"
      ? { state: "closed", state_reason: "completed" }
      : { ...payload, state: "open" },
    token,
  );
  if (patched.status >= 300) {
    console.log(`::warning::更新 issue #${existing.number} 失败（HTTP ${patched.status}）：${patched.body?.message ?? ""}`);
    return;
  }
  console.log(`已${desired.action === "close" ? "关闭" : "更新/重开"} issue #${existing.number}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  // 「报告」永远不该把 job 弄红：红了只会遮住下一步真正的内容判定。
  try {
    await main();
  } catch (error) {
    console.log(`::warning::同步 issue 时出错，本轮跳过（内容判定照常进行）：${error instanceof Error ? error.message : error}`);
  }
}
