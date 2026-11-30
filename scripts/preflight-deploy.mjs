#!/usr/bin/env node
/**
 * 部署前置检查：先确认「目标还在不在」，再花 8 分钟构建（第 253 轮）。
 *
 * 第 249–252 轮的教训：`Build & Deploy` 连续几十次都是「前 29 步全绿、第 30 步 SSH 失败」，
 * 而真正的原因（域名过期停放 / 实例关机）在第 30 步之前一句都不会说 —— 每次都要烧掉
 * 完整一轮构建时间，才知道又白跑了。
 *
 * 这里把"目标可达性"提到构建之前：
 *   1. **SSH 端口不通 → 直接失败**（后面的 rsync/ssh 必然全挂，早失败早看原因）；
 *   2. **域名被停放/过期 → 只告警不拦**（rsync 走 IP 仍然能部署，修好 NS 就能上线，
 *      没必要因为 DNS 暂时坏着就挡住"把文件送上去"这件事）。
 *
 * 用法：
 *   node scripts/preflight-deploy.mjs --host=<SSH_HOST> [--domain=www.zorotreeking.online]
 *                                    [--port=22] [--timeout=6000] [--fail-on=ssh|none]
 */
import dns from "node:dns/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { probePort } from "./diag-prod.mjs";

/**
 * 纯函数：把两条探测结果翻译成「该不该拦」+ 该说的话。
 * @param {{ ssh: {ok: boolean, host: string, port: number}, dns: {parked: boolean, ips: string[], cname: string[]} | null }} probe
 * @param {"ssh" | "none"} failOn
 * @returns {{ block: boolean, lines: string[] }}
 */
export function preflightVerdict({ ssh, dns: dnsResult }, failOn = "ssh") {
  const lines = [];
  let block = false;

  if (dnsResult?.parked) {
    lines.push(
      "⚠️ 域名处于过期停放状态（CNAME → domainexpired / NS 是 expire*.dnspod.net）：rsync 仍可继续，但上线前必须去 DNSPod 续费并把 NS 改回 f1g1ns1/f1g1ns2.dnspod.net。",
    );
  } else if (dnsResult && dnsResult.ips.length === 0) {
    lines.push("⚠️ 域名解析不到 A 记录：检查 DNSPod 解析是否被停用。");
  }

  if (!ssh.ok) {
    const message = `❌ 部署目标 ${ssh.host}:${ssh.port} 连不上：后面的 ssh / rsync / 上线验证一定全挂。先确认云主机在运行、安全组放行 ${ssh.port}、公网 IP 没变（跑 node scripts/diag-prod.mjs 看四层）。`;
    lines.push(message);
    if (failOn === "ssh") block = true;
  } else {
    lines.push(`✅ 部署目标 ${ssh.host}:${ssh.port} 可连`);
  }

  return { block, lines };
}

async function inspectDomain(domain) {
  if (!domain) return null;
  const cname = await dns.resolveCname(domain).catch(() => []);
  const ns = await dns.resolveNs(domain.replace(/^www\./, "")).catch(() => []);
  const ips = await dns.resolve4(domain).catch(() => []);
  const parked = /domainexpired/i.test(cname.join(" ")) || /(^|[\s.])expire\d*\./i.test(ns.join(" "));
  return { parked, ips, cname, ns };
}

async function main() {
  const args = process.argv.slice(2);
  const arg = (name, fallback) => args.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=") ?? fallback;
  const host = arg("host", "");
  if (!host) {
    console.error("缺 --host（通常是 SSH_HOST）");
    process.exit(2);
  }
  const port = Number(arg("port", "22"));
  const timeoutMs = Number(arg("timeout", "6000"));
  const domain = arg("domain", "");
  const failOn = arg("fail-on", "ssh");

  const ssh = { host, port, ...(await probePort(host, port, timeoutMs)) };
  const dnsResult = await inspectDomain(domain);
  const { block, lines } = preflightVerdict({ ssh, dns: dnsResult }, failOn);

  for (const line of lines) console.log(line);
  if (block) {
    console.error("::error title=部署目标不可达::ssh 端口连不上，已提前失败，避免再烧一轮构建时间。");
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
