#!/usr/bin/env node
/**
 * 站点健康体检（第 256 轮）：DNS / 端口 / HTTP 三层，产出结构化结论。
 *
 * 和 `diag-prod.mjs` 的分工：diag 是人肉排查用的**四层详细诊断**（含 TLS 证书天数、
 * 停车 NS 判定）；这里是给自动报警用的**体检**，只回答"能不能打开 + 哪一层不对"，
 * 结果交给 `publish-site-health-issue.mjs` 写成 GitHub Issue。
 *
 * 为什么不能只 curl：第 232–252 轮把「000」当成了"主机不可达"，实际是域名过期停放。
 * 体检必须把 DNS 停车信号（CNAME → domainexpired / NS → expire*.dnspod.net）单独判出来。
 *
 * 用法：
 *   node scripts/check-site-health.mjs                  # 体检并打印表格，不健康 exit 1
 *   node scripts/check-site-health.mjs --json           # 机器可读
 *   node scripts/check-site-health.mjs --host=example.com --timeout=5000
 */
import dns from "node:dns/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { probePort } from "./diag-prod.mjs";

const DEFAULT_HOST = "www.zorotreeking.online";

/**
 * 纯函数：把三层探测结果翻成 { ok, checks, verdict }。
 * @param {{ today: string, host: string, dns: { ips: string[], cname: string[], ns: string[] }, ports: { port: number, ok: boolean }[], http: { ok: boolean, status?: number, detail?: string } }} probe
 */
export function summarizeHealth({ today, host, dns: dnsResult, ports, http }) {
  const cname = (dnsResult.cname ?? []).join(" ");
  const ns = (dnsResult.ns ?? []).join(" ");
  const parked = /domainexpired/i.test(cname) || /(^|[\s.])expire\d*\./i.test(ns);

  const checks = [];
  checks.push(
    parked
      ? { name: "DNS", level: "fail", detail: `域名被停放（CNAME → ${cname || "?"}）` }
      : dnsResult.ips.length > 0
        ? { name: "DNS", level: "ok", detail: dnsResult.ips.join(", ") }
        : { name: "DNS", level: "fail", detail: "解析不到 A 记录" },
  );
  for (const { port, ok } of ports) {
    checks.push({ name: `TCP ${port}`, level: ok ? "ok" : "fail", detail: ok ? "可连" : "不通" });
  }
  checks.push(
    http?.ok
      ? { name: "HTTP", level: "ok", detail: `HTTP ${http.status}` }
      : { name: "HTTP", level: "fail", detail: http?.detail ?? `HTTP ${http?.status ?? "无响应"}` },
  );

  // 只有「DNS 正常 + 至少一个 Web 端口通 + HTTP 200」才算健康；
  // SSH(22) 不通是运维隐患（部署会失败），但站点还能看 —— 记 warn 不判死。
  const dnsOk = !parked && dnsResult.ips.length > 0;
  const webOpen = ports.some(({ port, ok }) => ok && (port === 443 || port === 80));
  const sshOk = ports.find(({ port }) => port === 22)?.ok ?? true;
  const ok = dnsOk && webOpen && Boolean(http?.ok);

  let verdict;
  if (parked) verdict = "域名处于过期停放状态：DNS 指向停放页，站点不可能打开。先去 DNSPod 续费并把 NS 改回 f1g1ns1/f1g1ns2.dnspod.net。";
  else if (!dnsOk) verdict = "域名解析不出 A 记录：先去 DNS 面板核对解析。";
  else if (!webOpen) verdict = "所有 Web 端口都不通：云主机可能关机/欠费/安全组闭着，去云控制台看实例。";
  else if (!http?.ok) verdict = "端口通但 HTTP 不正常：nginx 或后端的问题，看 nginx error.log。";
  else if (!sshOk) verdict = "站点可访问，但 22 端口不通 —— 部署会失败，检查安全组/防火墙。";
  else verdict = "链路正常。";

  // SSH 不通不影响访问，但会让下一次部署失败 —— 无论站点是否健康都要报出来
  if (!sshOk && !checks.some((check) => check.name === "SSH")) {
    checks.push({ name: "SSH", level: "warn", detail: "22 不通，部署会失败" });
  }
  return { ok, today, host, checks, verdict };
}

async function main() {
  const args = process.argv.slice(2);
  const arg = (name, fallback) => args.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=") ?? fallback;
  const host = arg("host", DEFAULT_HOST);
  const timeoutMs = Number(arg("timeout", "6000"));
  const today = new Date().toISOString().slice(0, 10);

  const cname = await dns.resolveCname(host).catch(() => []);
  const ns = await dns.resolveNs(host.replace(/^www\./, "")).catch(() => []);
  const ips = await dns.resolve4(host).catch(() => []);
  const dnsResult = { ips, cname, ns };
  const ports = await Promise.all([443, 80, 22].map((port) => probePort(host, port, timeoutMs)));
  let http = null;
  if (ports.some(({ port, ok }) => ok && (port === 443 || port === 80))) {
    http = await fetch(`https://${host}/`, { signal: AbortSignal.timeout(timeoutMs), redirect: "follow" })
      .then((res) => ({ ok: res.ok, status: res.status }))
      .catch((error) => ({ ok: false, detail: error.name === "TimeoutError" ? "超时" : (error.cause?.code ?? error.message) }));
  }

  const summary = summarizeHealth({ today, host, dns: dnsResult, ports, http });
  if (args.includes("--json")) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(`站点体检 ${host}（${today}）`);
    for (const check of summary.checks) console.log(`  ${check.level === "ok" ? "✅" : check.level === "warn" ? "⚠️" : "❌"} ${check.name}: ${check.detail}`);
    console.log(`结论：${summary.verdict}`);
  }
  process.exit(summary.ok ? 0 : 1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
