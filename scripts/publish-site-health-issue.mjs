/**
 * 把站点健康体检同步成一条 GitHub Issue（第 256 轮）。
 *
 * 为什么是 issue 而不是 commit status：站点打不开不该给每个提交挂红叉（那就是第 97 轮
 * 记录的警报疲劳）。issue 持久、可评论、会自动发邮件，恢复后自动关闭。
 *
 * 用法：
 *   node scripts/publish-site-health-issue.mjs            # 有 token 就真的建/关
 *   node scripts/publish-site-health-issue.mjs --dry-run   # 只打印
 *   node scripts/publish-site-health-issue.mjs --json
 *
 * 退出码恒为 0：这是报告，不是判定。判定交给 `node scripts/check-site-health.mjs`。
 */
import dns from "node:dns/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { summarizeHealth } from "./check-site-health.mjs";
import { probePort } from "./diag-prod.mjs";
import { decide, pickIssue } from "./lib/freshness-issue.mjs";
import { syncIssue } from "./lib/github-issues.mjs";
import { HEALTH_ISSUE_LABEL, buildHealthIssue } from "./lib/site-health-issue.mjs";

const HOST = "www.zorotreeking.online";

export async function collectHealth() {
  const today = new Date().toISOString().slice(0, 10);
  const cname = await dns.resolveCname(HOST).catch(() => []);
  const ns = await dns.resolveNs(HOST.replace(/^www\./, "")).catch(() => []);
  const ips = await dns.resolve4(HOST).catch(() => []);
  const ports = await Promise.all([443, 80, 22].map((port) => probePort(HOST, port, 6000)));
  let http = null;
  if (ports.some(({ port, ok }) => ok && (port === 443 || port === 80))) {
    http = await fetch(`https://${HOST}/`, { signal: AbortSignal.timeout(6000), redirect: "follow" })
      .then((res) => ({ ok: res.ok, status: res.status }))
      .catch((error) => ({ ok: false, detail: error.name === "TimeoutError" ? "超时" : (error.cause?.code ?? error.message) }));
  }
  return summarizeHealth({ today, host: HOST, dns: { ips, cname, ns }, ports, http });
}

export async function main(argv = process.argv.slice(2)) {
  const summary = await collectHealth();
  const desired = buildHealthIssue(summary);

  if (argv.includes("--json")) {
    process.stdout.write(`${JSON.stringify({ summary, desired }, null, 2)}\n`);
    return;
  }
  console.log(`${desired.action === "close" ? "✓" : "✗"} 站点健康：${summary.ok ? "正常" : summary.verdict} → issue 应${desired.action === "close" ? "关闭" : "打开"}`);

  const token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (argv.includes("--dry-run") || !token || !repo) {
    console.log("（没有 token 或 --dry-run，只打印，不改 issue）");
    return;
  }
  await syncIssue({
    desired,
    label: HEALTH_ISSUE_LABEL,
    token,
    repo,
    pickIssue,
    decide,
    log: (message) => console.log(message),
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // 「报告」永远不该把 job 弄红
  try {
    await main();
  } catch (error) {
    console.log(`::warning::同步站点健康 issue 时出错，本轮跳过：${error instanceof Error ? error.message : error}`);
  }
}
