/**
 * 站点不可达用 Issue 报（第 256 轮）。
 *
 * 为什么需要：2026-11-26 域名到期 → DNSPod 把 NS 换成停放页，站点从 11-28 起打不开，
 * 而**所有看门狗都是绿的**：内容新鲜度只看仓库、部署 freshness 只看 `deploy-meta.json`
 * （它读的是自己的仓库，不是线上）、Lighthouse 因为上游失败直接 skipped。
 * 20 轮之后才靠人肉分层探测查出来。这条报警线补的就是"没人告诉我站点打不开"。
 *
 * 判定与发送分开：这里只做纯逻辑（便签内容 + 动作），发送在 publish-site-health-issue.mjs。
 */

export const HEALTH_ISSUE_LABEL = { name: "ops/site-health", color: "0e8a16", description: "站点不可达 / 域名异常（自动维护）" };
export const HEALTH_ISSUE_TITLE = "站点不可达 / 域名异常（自动维护，请勿手动改名）";

/**
 * @param {{ ok: boolean, today: string, host: string, checks: { name: string, level: "ok"|"warn"|"fail", detail: string }[], verdict: string }} summary
 * @returns {{ action: "open"|"close", title: string, body: string }}
 */
export function buildHealthIssue(summary) {
  const action = summary.ok ? "close" : "open";
  const rows = summary.checks.map((check) => {
    const mark = check.level === "ok" ? "✅" : check.level === "warn" ? "⚠️" : "❌";
    return `| ${check.name} | ${mark} ${check.detail} |`;
  });

  if (action === "close") {
    return {
      action,
      title: HEALTH_ISSUE_TITLE,
      body: [
        `## ✓ 站点恢复（${summary.today}）`,
        "",
        `${summary.host} 的 DNS / 端口 / HTTP 都正常，这条 issue 由 \`freshness-watch\` 自动关闭。`,
        "",
        "| 检查 | 结果 |",
        "|---|---|",
        ...rows,
      ].join("\n"),
    };
  }

  return {
    action,
    title: HEALTH_ISSUE_TITLE,
    body: [
      `## ✗ ${summary.host} 打不开（检查于 ${summary.today}）`,
      "",
      `**结论**：${summary.verdict}`,
      "",
      "| 检查 | 结果 |",
      "|---|---|",
      ...rows,
      "",
      "### 怎么处理",
      "",
      "1. 先跑一遍分层诊断，别只看 `curl` 的 `000`（它把 DNS / TCP / TLS / HTTP 四层错误合并成一个数字）：",
      "   ```bash",
      "   node scripts/diag-prod.mjs",
      "   ```",
      "2. 按结论修：域名过期停放 → DNSPod 续费并把 NS 改回 `f1g1ns1/f1g1ns2.dnspod.net` + 核对 A 记录；",
      "   端口全闭 → 云控制台看实例状态与公网 IP（详见 `docs/operations.md` 的「站点不可达怎么查」）。",
      "3. 恢复后：`node scripts/check-prod-urls.mjs --limit=50` 抽查，然后重跑 `Build & Deploy`。",
      "4. 本 issue 会在下一次 `freshness-watch` 检测到恢复后自动关闭，无需手动操作。",
    ].join("\n"),
  };
}
