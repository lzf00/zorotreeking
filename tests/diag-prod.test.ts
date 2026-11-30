/**
 * 线上不可达的分级诊断（第 252 轮）。
 *
 * 事故：连续 20 轮的「线上 000」一直被记成「主机不可达 / SSL host 层」。第 252 轮用分级探测
 * 才看清是**域名到期停放**：TCP 443 通、TLS 能握手（停放页的证书）、只有 HTTP 报
 * ERR_TLS_CERT_ALTNAME_INVALID。这一课的价值在于「000 是一个合并了的错误码」——
 * DNS / TCP / TLS / HTTP 四层必须分开看，否则会去修一个并不存在的问题。
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { verdict } from "../scripts/diag-prod.mjs";
import { preflightVerdict } from "../scripts/preflight-deploy.mjs";

const tcp = (...open: number[]) =>
  [443, 80, 22].map((port) => ({ port, ok: open.includes(port) }));
const base = { dns: { ok: true, ips: ["1.2.3.4"] }, tls: { ok: true }, http: { ok: true, status: 200 } };

test("CNAME 指向 domainexpired / NS 是 expire*：判为域名过期停放", () => {
  const parked = verdict({
    ...base,
    dns: { ok: true, ips: ["43.153.249.96"], cname: ["domainexpired.domain-expired.com"], ns: [] },
    tcp: tcp(443, 80),
    tls: { ok: true },
    http: { ok: false, detail: "ERR_TLS_CERT_ALTNAME_INVALID" },
  });
  assert.match(parked, /过期停放/);
  assert.match(parked, /DNSPod/);
});

test("NS 里出现 expire*.dnspod.net 也算停放（CNAME 可能被缓存挡住）", () => {
  const parked = verdict({
    ...base,
    dns: { ok: true, ips: ["1.2.3.4"], cname: [], ns: ["expire01.dnspod.net", "expire02.dnspod.net"] },
  });
  assert.match(parked, /过期停放/);
});

test("DNS 解析失败：先去域名服务商", () => {
  assert.match(verdict({ ...base, dns: { ok: false, ips: [] }, tcp: tcp() }), /DNS 解析失败/);
});

test("DNS 正常但端口全闭：机器没在跑", () => {
  const text = verdict({ ...base, tcp: tcp(), tls: null, http: null });
  assert.match(text, /所有端口都不通/);
  assert.match(text, /云控制台/);
});

test("只有 SSH 通、80/443 不通：机器活着，看 nginx 或安全组", () => {
  const text = verdict({ ...base, tcp: tcp(22), tls: null, http: null });
  assert.match(text, /Web 端口不通/);
});

test("TLS 握手失败与 HTTP 失败要分开说", () => {
  assert.match(verdict({ ...base, tcp: tcp(443, 80), tls: { ok: false, detail: "CERT_HAS_EXPIRED" } }), /TLS 建立失败/);
  assert.match(
    verdict({ ...base, tcp: tcp(443, 80), tls: { ok: true }, http: { ok: false, status: 502 } }),
    /nginx/,
  );
});

test("全绿时明确说正常", () => {
  assert.match(verdict({ ...base, tcp: tcp(443, 80, 22) }), /链路正常/);
});

test("部署前置：SSH 连不上 → 直接拦（后面的 rsync 必然全挂）", () => {
  const { block, lines } = preflightVerdict({ ssh: { ok: false, host: "1.2.3.4", port: 22 }, dns: null });
  assert.equal(block, true);
  assert.match(lines.join(" "), /连不上/);
  assert.match(lines.join(" "), /diag-prod/);
});

test("部署前置：SSH 通 + 域名停放 → 不拦只告警（rsync 走 IP 仍能部署）", () => {
  const { block, lines } = preflightVerdict({
    ssh: { ok: true, host: "1.2.3.4", port: 22 },
    dns: { parked: true, ips: ["43.153.249.96"], cname: ["domainexpired.domain-expired.com"] },
  });
  assert.equal(block, false);
  assert.match(lines.join(" "), /过期停放/);
  assert.match(lines.join(" "), /f1g1ns1/);
});

test("部署前置：--fail-on=none 时连不上也不拦（手动调试用）", () => {
  const { block } = preflightVerdict(
    { ssh: { ok: false, host: "1.2.3.4", port: 22 }, dns: null },
    "none",
  );
  assert.equal(block, false);
});

test("部署前置：解析不到 A 记录也要说一句", () => {
  const { lines } = preflightVerdict({
    ssh: { ok: true, host: "1.2.3.4", port: 22 },
    dns: { parked: false, ips: [], cname: [] },
  });
  assert.match(lines.join(" "), /解析不到 A 记录/);
});
