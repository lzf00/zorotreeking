#!/usr/bin/env node
/**
 * 线上不可达时的分级诊断（第 252 轮）。
 *
 * 背景：`www.zorotreeking.online` 从 2026-11-28 起一直返回 `000`，但"000"这一个数字
 * 说不出是哪一层坏：DNS？TCP？TLS 证书？nginx？还是 HTTP 层在 5xx？人在云控制台旁边
 * 排查时，最需要的是**一层一层排除**，而不是再猜一次。
 *
 * 这个脚本把链路拆成四段，逐段给出结论（DNS → TCP → TLS → HTTP），并打印一句"下一步该看哪"。
 * 它是手动工具（不进 gate）：线上正常时跑它没有意义，出事时它比 curl 多给三层信息。
 *
 * 用法：
 *   node scripts/diag-prod.mjs                    # 诊断 www.zorotreeking.online
 *   node scripts/diag-prod.mjs --host=example.com --ports=443,80,22
 *   node scripts/diag-prod.mjs --json             # 机器可读
 */
import net from "node:net";
import dns from "node:dns/promises";
import tls from "node:tls";
import { fileURLToPath } from "node:url";
import path from "node:path";

const DEFAULTS = { host: "www.zorotreeking.online", ports: [443, 80, 22, 2222, 8443], timeoutMs: 5000 };

/**
 * 纯函数：根据四段的探测结果给出人话结论。
 *
 * 第 252 轮的真实案例：域名 `zorotreeking.online` 在 2026-11-26 到期，DNSPod 把 NS 换成
 * `expire01/expire02.dnspod.net`、CNAME 指向 `domainexpired.domain-expired.com`（停放页）。
 * 于是 TCP/443 是**通的**、TLS 也能握手（停放页的证书），只有 HTTP 报证书域名不匹配 ——
 * 只盯着"000"永远看不出这是"域名过期"，所以 DNS 段必须把停车信号单独认出来。
 *
 * @param {{ dns: {ok: boolean, ips: string[], cname?: string[], ns?: string[]}, tcp: {port: number, ok: boolean}[], tls: {ok: boolean, detail?: string} | null, http: {ok: boolean, status?: number, detail?: string} | null }} probe
 * @returns {string}
 */
export function verdict({ dns: dnsResult, tcp, tls: tlsResult, http }) {
  const cname = (dnsResult.cname ?? []).join(" ");
  const ns = (dnsResult.ns ?? []).join(" ");
  if (/domainexpired/i.test(cname) || /(^|[\s.])expire\d*\./i.test(ns)) {
    return "域名处于**过期停放**状态（CNAME 指向 domainexpired / NS 是 expire*.dnspod.net）：去 DNSPod 看域名是否已续费，续费后把 NS 改回原来的 f1g1ns1/f1g1ns2.dnspod.net 并恢复 A 记录。";
  }
  if (!dnsResult.ok) return "DNS 解析失败：先去域名服务商核对 A 记录 / 是否欠费停解析。";
  const open = tcp.filter((item) => item.ok).map((item) => item.port);
  if (open.length === 0) {
    return "DNS 正常但所有端口都不通：这台机器大概率没在运行（关机 / 欠费 / 安全组或防火墙全闭 / IP 被换了）。去云控制台看实例状态与控制台登录。";
  }
  if (!open.includes(443) && !open.includes(80)) {
    return `只有 ${open.join("/")} 通、Web 端口不通：机器活着但 nginx 没起，或被安全组挡住 80/443。先 SSH 上去看 nginx 状态。`;
  }
  if (tlsResult && !tlsResult.ok) return `TLS 建立失败（${tlsResult.detail ?? "未知"}）：证书过期/域名不匹配，或 443 被别的服务占用。`;
  if (!http || !http.ok) {
    return `端口通但 HTTP 拿不到正常响应（${http?.status ?? "连接被重置/超时"}）：nginx 配置或后端服务的问题，看 nginx error.log。`;
  }
  return `链路正常（HTTP ${http.status}）。`;
}

/** 逐个端口试 TCP 连接（不握手应用层，只看能不能连上）。导出给部署前置检查复用。 */
export function probePort(host, port, timeoutMs) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (ok) => {
      socket.destroy();
      resolve({ port, ok });
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

function probeTls(host, timeoutMs) {
  return new Promise((resolve) => {
    const socket = tls.connect({ host, port: 443, servername: host, rejectUnauthorized: false });
    const finish = (result) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(timeoutMs);
    socket.once("secureConnect", () => {
      const cert = socket.getPeerCertificate() ?? {};
      const daysLeft = cert.valid_to ? Math.floor((Date.parse(cert.valid_to) - Date.now()) / 86_400_000) : null;
      finish({ ok: true, detail: `证书剩余 ${daysLeft ?? "?"} 天` });
    });
    socket.once("timeout", () => finish({ ok: false, detail: "TLS 握手超时" }));
    socket.once("error", (error) => finish({ ok: false, detail: error.code ?? error.message }));
  });
}

async function probeHttp(host, timeoutMs) {
  try {
    const res = await fetch(`https://${host}/`, { signal: AbortSignal.timeout(timeoutMs), redirect: "follow" });
    return { ok: res.ok, status: res.status };
  } catch (error) {
    return { ok: false, detail: error.name === "TimeoutError" ? "超时" : (error.cause?.code ?? error.message) };
  }
}

async function main() {
  const args = process.argv.slice(2);
  const arg = (name, fallback) => args.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=") ?? fallback;
  const host = arg("host", DEFAULTS.host);
  const ports = arg("ports", DEFAULTS.ports.join(",")).split(",").map(Number).filter(Number.isFinite);
  const timeoutMs = Number(arg("timeout", String(DEFAULTS.timeoutMs)));

  let ips = [];
  let dnsOk = true;
  const cname = await dns.resolveCname(host).catch(() => []);
  const ns = await dns.resolveNs(host.replace(/^www\./, "")).catch(() => []);
  try {
    ips = await dns.resolve4(host);
  } catch {
    dnsOk = false;
  }
  const tcp = await Promise.all(ports.map((port) => probePort(host, port, timeoutMs)));
  const tlsResult = tcp.find((item) => item.port === 443)?.ok ? await probeTls(host, timeoutMs) : null;
  const http = tcp.find((item) => item.port === 443 || item.port === 80)?.ok ? await probeHttp(host, timeoutMs) : null;

  // 注意：域名一旦被停放，连 NS 查询都会被 CNAME 吞掉（resolveNs 返回 ENODATA），
  // 所以判定主信号用「CNAME 指向 domainexpired」，NS 那行只是辅助信息。
  const result = { host, dns: { ok: dnsOk && ips.length > 0 && cname.length === 0, ips, cname, ns }, tcp, tls: tlsResult, http };
  const summary = verdict(result);

  if (args.includes("--json")) {
    console.log(JSON.stringify({ ...result, verdict: summary }, null, 2));
    return;
  }

  console.log(`诊断 ${host}（超时 ${timeoutMs}ms）\n`);
  console.log(`| 层 | 结果 |`);
  console.log(`| --- | --- |`);
  console.log(`| DNS | ${dnsOk && ips.length ? `${ips.join(", ")}` : "❌ 解析失败"} |`);
  if (cname.length) console.log(`| DNS CNAME | ${cname.join(" → ")} |`);
  if (ns.length) console.log(`| DNS NS | ${ns.join(", ")} |`);
  for (const item of tcp) console.log(`| TCP ${item.port} | ${item.ok ? "✅ 可连" : "❌ 不通"} |`);
  if (tlsResult) console.log(`| TLS | ${tlsResult.ok ? `✅ ${tlsResult.detail}` : `❌ ${tlsResult.detail}`} |`);
  if (http) console.log(`| HTTP | ${http.ok ? `✅ ${http.status}` : `❌ ${http.detail ?? http.status}`} |`);
  console.log(`\n结论：${summary}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
