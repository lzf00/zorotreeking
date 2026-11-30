/**
 * 站点健康报警（第 256 轮）。
 *
 * 事故：域名 2026-11-26 到期停放，站点从此打不开，而所有看门狗都是绿的（内容在仓库里、
 * deploy-meta 读得通、Lighthouse 因上游失败被 skip）。20 轮后才靠人肉分层探测发现。
 * 这里守两件事：体检的判读口径（停车信号 / 端口 / SSH 只 warn），以及 issue 文案的动作。
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { summarizeHealth } from "../scripts/check-site-health.mjs";
import { HEALTH_ISSUE_LABEL, HEALTH_ISSUE_TITLE, buildHealthIssue } from "../scripts/lib/site-health-issue.mjs";

const healthy = {
  today: "2026-11-30",
  host: "www.example.com",
  dns: { ips: ["1.2.3.4"], cname: [], ns: [] },
  ports: [
    { port: 443, ok: true },
    { port: 80, ok: true },
    { port: 22, ok: true },
  ],
  http: { ok: true, status: 200 },
};

test("全绿 → ok，结论是链路正常", () => {
  const summary = summarizeHealth(healthy);
  assert.equal(summary.ok, true);
  assert.match(summary.verdict, /链路正常/);
});

test("CNAME 指向 domainexpired → 判为域名停放，且说清怎么修", () => {
  const summary = summarizeHealth({
    ...healthy,
    dns: { ips: ["43.153.249.96"], cname: ["domainexpired.domain-expired.com"], ns: [] },
    http: { ok: false, detail: "ERR_TLS_CERT_ALTNAME_INVALID" },
  });
  assert.equal(summary.ok, false);
  assert.match(summary.verdict, /过期停放/);
  assert.match(summary.verdict, /f1g1ns1/);
});

test("NS 是 expire*.dnspod.net 也算停放（CNAME 可能被缓存挡住）", () => {
  const summary = summarizeHealth({
    ...healthy,
    dns: { ips: ["1.2.3.4"], cname: [], ns: ["expire01.dnspod.net", "expire02.dnspod.net"] },
  });
  assert.equal(summary.ok, false);
});

test("Web 端口全闭 → 指向云控制台；SSH 通不代表站点活着", () => {
  const summary = summarizeHealth({
    ...healthy,
    ports: [
      { port: 443, ok: false },
      { port: 80, ok: false },
      { port: 22, ok: true },
    ],
    http: null,
  });
  assert.equal(summary.ok, false);
  assert.match(summary.verdict, /云控制台/);
});

test("站点可访问但 22 不通 → ok 但带 warn（部署会失败）", () => {
  const summary = summarizeHealth({
    ...healthy,
    ports: [
      { port: 443, ok: true },
      { port: 80, ok: true },
      { port: 22, ok: false },
    ],
  });
  assert.equal(summary.ok, true);
  assert.match(summary.verdict, /22 端口不通/);
  assert.ok(summary.checks.some((check) => check.name === "SSH" && check.level === "warn"));
});

test("不健康 → 开 issue，正文含结论与修复步骤；健康 → 关 issue", () => {
  const down = buildHealthIssue(
    summarizeHealth({
      ...healthy,
      dns: { ips: ["43.153.249.96"], cname: ["domainexpired.domain-expired.com"], ns: [] },
      http: { ok: false, detail: "ERR_TLS_CERT_ALTNAME_INVALID" },
    }),
  );
  assert.equal(down.action, "open");
  assert.equal(down.title, HEALTH_ISSUE_TITLE);
  assert.match(down.body, /diag-prod\.mjs/);
  assert.match(down.body, /DNSPod/);

  const up = buildHealthIssue(summarizeHealth(healthy));
  assert.equal(up.action, "close");
  assert.match(up.body, /站点恢复/);
});

test("label 名符合 GitHub 规范（不含空格，小写前缀）", () => {
  assert.match(HEALTH_ISSUE_LABEL.name, /^[a-z0-9][a-z0-9/_-]*$/);
  assert.match(HEALTH_ISSUE_LABEL.color, /^[0-9a-f]{6}$/);
});
