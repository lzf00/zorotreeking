/**
 * Issue 发送链路（第 257 轮）。
 *
 * 第 256 轮把「内容停更」和「站点健康」两条报警线合并到 `scripts/lib/github-issues.mjs`，
 * 但只测了纯逻辑（文案、动作），**真正会出事的是发请求那一段**：第 178 轮踩过
 * "报警器自己坏了，把警报也一起吞了"。这里用子进程假服务把整条链路跑一遍。
 *
 * 踩过的坑：第一版把假服务起在测试进程里 —— `execFileSync("curl")` 是同步的，会堵死事件循环，
 * 同进程服务永远回不了响应，测试死锁。假服务必须另起进程（tests/lib/fake-github-api.mjs）。
 */
import assert from "node:assert/strict";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createServer } from "node:net";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { decide, pickIssue } from "../scripts/lib/freshness-issue.mjs";
import { apiBase, syncIssue } from "../scripts/lib/github-issues.mjs";

type Call = { method: string; path: string; body: unknown };

const FAKE = fileURLToPath(new URL("./lib/fake-github-api.mjs", import.meta.url));

/** 找一个空闲端口。 */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => resolve(typeof address === "object" && address ? address.port : 0));
    });
  });
}

/** 起假 API 子进程，等它打印 READY，收集它收到的请求。 */
async function startFake(scenario: string) {
  const port = await freePort();
  const child: ChildProcessWithoutNullStreams = spawn(process.execPath, [FAKE, String(port), scenario], { stdio: ["ignore", "pipe", "inherit"] });
  const calls: Call[] = [];
  let buffer = "";
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("假 API 10s 内没就绪")), 10_000);
    child.stdout.on("data", (chunk: Buffer) => {
      buffer += chunk.toString();
      let index;
      while ((index = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        if (line === "READY") {
          clearTimeout(timer);
          resolve();
        } else if (line.trim()) {
          calls.push(JSON.parse(line) as Call);
        }
      }
    });
    child.once("exit", (code) => reject(new Error(`假 API 提前退出（code=${code}）`)));
  });
  return {
    base: `http://127.0.0.1:${port}`,
    calls,
    async stop() {
      child.kill("SIGKILL");
      await new Promise<void>((resolve) => child.once("exit", () => resolve()));
    },
  };
}


/** 子进程的 stdout 是异步到达的：等它把请求行读出来再断言（最多 3s）。 */
async function waitForCalls(fake: { calls: Call[] }, predicate: (calls: Call[]) => boolean): Promise<void> {
  const deadline = Date.now() + 3000;
  while (!predicate(fake.calls)) {
    if (Date.now() > deadline) throw new Error(`等不到预期的请求，收到：${JSON.stringify(fake.calls)}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const desired = { action: "open" as const, title: "T", body: "B" };
const label = { name: "ops/test", color: "0e8a16", description: "test" };
const quiet = () => {};

async function withFake<T>(scenario: string, run: (fake: Awaited<ReturnType<typeof startFake>>) => Promise<T>): Promise<T> {
  const fake = await startFake(scenario);
  process.env.GITHUB_API_URL = fake.base;
  try {
    return await run(fake);
  } finally {
    delete process.env.GITHUB_API_URL;
    await fake.stop();
  }
}

test("没有同名 issue → POST 新建，带上 label", async () => {
  await withFake("create", async (fake) => {
    const plan = await syncIssue({ desired, label, token: "t", repo: "o/r", pickIssue, decide, log: quiet });
    assert.equal(plan.method, "POST");
    await waitForCalls(fake, (calls) => calls.some((call) => call.method === "POST"));
    const created = fake.calls.find((call) => call.method === "POST");
    assert.ok(created, "应该发 POST");
    assert.match(created!.path, /^\/repos\/o\/r\/issues$/);
    assert.deepEqual((created!.body as { labels: string[] }).labels, ["ops/test"]);
  });
});

test("label 不存在（422）→ 先建 label 再重试建 issue", async () => {
  await withFake("missing-label", async (fake) => {
    await syncIssue({ desired, label, token: "t", repo: "o/r", pickIssue, decide, log: quiet });
    await waitForCalls(fake, (calls) => calls.filter((call) => call.path === "/repos/o/r/issues" && call.method === "POST").length === 2);
    const paths = fake.calls.map((call) => `${call.method} ${call.path}`);
    assert.ok(paths.includes("POST /repos/o/r/labels"), `应该建过 label：${paths.join(" | ")}`);
    assert.equal(fake.calls.filter((call) => call.method === "POST" && call.path === "/repos/o/r/issues").length, 2, "带 label 一次 + 不带 label 重试一次");
  });
});

test("已有 open 的同名 issue + 目标仍是 open → PATCH 刷新正文，不乱开新的", async () => {
  await withFake("patch", async (fake) => {
    const plan = await syncIssue({ desired, label, token: "t", repo: "o/r", pickIssue, decide, log: quiet });
    assert.equal(plan.method, "PATCH");
    await waitForCalls(fake, (calls) => calls.some((call) => call.method === "PATCH"));
    const patchCall = fake.calls.find((call) => call.method === "PATCH");
    assert.ok(patchCall, "应该发 PATCH");
    assert.match(patchCall!.path, /\/issues\/3$/);
  });
});

test("恢复（close）+ 已关闭 → 什么都不发", async () => {
  await withFake("closed", async (fake) => {
    const plan = await syncIssue({
      desired: { action: "close", title: "T", body: "B" },
      label,
      token: "t",
      repo: "o/r",
      pickIssue,
      decide,
      log: quiet,
    });
    assert.equal(plan.method, "none");
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(fake.calls.filter((call) => call.method !== "GET").length, 0);
  });
});

test("列表接口 5xx → 不猜、不发请求（报警器坏了也不能乱写 issue）", async () => {
  await withFake("bad-gateway", async (fake) => {
    const plan = await syncIssue({ desired, label, token: "t", repo: "o/r", pickIssue, decide, log: quiet });
    assert.equal(plan.method, "none");
    assert.equal(fake.calls.filter((call) => call.method !== "GET").length, 0);
  });
});

test("apiBase 跟随 GITHUB_API_URL（GHES 与本地替身共用一条路径）", () => {
  process.env.GITHUB_API_URL = "http://example.test/";
  try {
    assert.equal(apiBase(), "http://example.test");
  } finally {
    delete process.env.GITHUB_API_URL;
  }
  assert.equal(apiBase(), "https://api.github.com");
});
