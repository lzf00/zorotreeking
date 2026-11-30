#!/usr/bin/env node
/**
 * 假的 GitHub API（只给 tests/github-issues-sync.test.ts 用，第 257 轮）。
 *
 * 为什么必须另起进程：`scripts/lib/github-issues.mjs` 用 `execFileSync("curl", …)` 发请求 ——
 * 同步调用，**会把 Node 的事件循环整个堵住**。同进程里的假服务因此永远回不了响应，curl 等到超时，
 * 测试死锁（第 257 轮第一版就是这么挂住的）。放到子进程后，阻塞的是测试进程，服务照常应答。
 *
 * 用法：node tests/lib/fake-github-api.mjs <port> <scenario>
 * 场景：create / missing-label / patch / closed / bad-gateway
 * 应答约定见 README 注释；收到的请求会以 JSON 行打到 stdout，测试据此断言。
 */
import { createServer } from "node:http";

const [, , port, scenario] = process.argv;

const ISSUE = { number: 3, state: "open", title: "T" };
let issuePosts = 0;

const routes = {
  create: (call) => {
    if (call.method === "GET") return { status: 200, body: [] };
    return { status: 201, body: { number: 7 } };
  },
  "missing-label": (call) => {
    if (call.method === "GET") return { status: 200, body: [] };
    if (call.path.includes("/labels")) return { status: 201, body: { name: "ops/test" } };
    issuePosts += 1;
    return issuePosts === 1
      ? { status: 422, body: { message: "Validation Failed", errors: [{ field: "labels", code: "invalid" }] } }
      : { status: 201, body: { number: 9 } };
  },
  patch: (call) => (call.method === "GET" ? { status: 200, body: [ISSUE] } : { status: 200, body: ISSUE }),
  closed: () => ({ status: 200, body: [{ ...ISSUE, state: "closed" }] }),
  "bad-gateway": () => ({ status: 502, body: { message: "Bad Gateway" } }),
};

const server = createServer((req, res) => {
  let raw = "";
  req.on("data", (chunk) => (raw += chunk));
  req.on("end", () => {
    const call = { method: req.method ?? "GET", path: req.url ?? "/", body: raw ? JSON.parse(raw) : null };
    process.stdout.write(`${JSON.stringify(call)}\n`);
    const { status, body } = (routes[scenario] ?? routes.create)(call);
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  });
});

server.listen(Number(port), "127.0.0.1", () => process.stdout.write("READY\n"));
