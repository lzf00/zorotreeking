/**
 * 用本地桩服务验证探针脚本本身（第 105 轮）。
 *
 * 探针跑在部署验收里、打的是线上，本机 IP 又被站点频控 —— 所以逻辑必须能在本地自证：
 * 起一个桩服务返回正常 JSON，脚本要全绿；把契约改坏（缺字段）脚本必须变红；
 * 只把数据源改坏（`ok:false`）则只降级告警、不阻塞发布（第 1207 轮的分档）。
 * 否则"探针脚本自己写错了"会变成"线上永远红"或者"线上永远绿"。
 */
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { spawn } from "node:child_process";
import { test } from "node:test";

const GOOD: Record<string, unknown> = {
  "/api/market/etf": { ok: true, items: [] },
  "/api/market/indices": { ok: true, indices: [] },
  "/api/market/sentiment": { ok: true, breadth: {} },
  "/api/market/sectors": { ok: true, top_up: [], top_down: [] },
  "/api/market/us": { ok: true, macro: {} },
  "/api/market/funds": { ok: true, funds: [] },
  "/api/market/stocks": { ok: true, stocks: [] },
  "/api/models": { models: ["x"], default: "x" },
  "/api/feedback": { likes: 0, dislikes: 0, my_vote: null },
  "/api/admin/stats": { error: "unauthorized" },
  "/api/admin/guestbook": { error: "invalid admin token" },
  "/api/admin/etf-ops": { error: "invalid admin token" },
};

type Behavior = (path: string, attempt: number) =>
  | { status?: number; body?: unknown; destroy?: boolean }
  | undefined;

async function withServer(
  routes: Record<string, unknown>,
  fn: (base: string, counts: Map<string, number>) => Promise<void>,
  behavior?: Behavior,
): Promise<void> {
  const counts = new Map<string, number>();
  const server: Server = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    const attempt = (counts.get(path) ?? 0) + 1;
    counts.set(path, attempt);
    const override = behavior?.(path, attempt);
    if (override?.destroy) {
      req.socket.destroy();
      return;
    }
    if (override) {
      res.writeHead(override.status ?? 200, { "Content-Type": "application/json" }).end(JSON.stringify(override.body ?? null));
      return;
    }
    const body = routes[path];
    if (body === undefined) {
      res.writeHead(404, { "Content-Type": "application/json" }).end('{"error":"not found"}');
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  try {
    await fn(`http://127.0.0.1:${port}`, counts);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function run(base: string): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["scripts/verify-api-surface.mjs", `--base=${base}`], {
      cwd: new URL("..", import.meta.url),
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

test("桩服务正常时脚本全绿", async () => {
  await withServer(GOOD, async (base) => {
    const { code, stdout } = await run(base);
    assert.equal(code, 0, `脚本对健康接口报错了：\n${stdout}`);
    assert.match(stdout, /12\/12 个接口应声正常/);
  });
});

test("main 接线：普通接口断连与守卫 503 都会重试，恢复后只汇总真实恢复数", async () => {
  await withServer(GOOD, async (base, counts) => {
    const { code, stdout, stderr } = await run(base);
    assert.equal(code, 0, `瞬断恢复后不该顶红发布：\n${stdout}\n${stderr}`);
    assert.equal(counts.get("/api/market/sentiment"), 2, "普通接口的网络异常没有进入 main 重试");
    assert.equal(counts.get("/api/admin/stats"), 2, "鉴权守卫的 HTTP 硬失败没有进入 main 重试");
    assert.match(stdout, /其中 2 个是重试后通过/);
  }, (path, attempt) => {
    if (path === "/api/market/sentiment" && attempt === 1) return { destroy: true };
    if (path === "/api/admin/stats" && attempt === 1) return { status: 503, body: { error: "unavailable" } };
    return undefined;
  });
});

test("上游数据源 ok:false：只降级告警，不阻塞发布", async () => {
  // 字段齐、契约好，只是这一路取不到数 —— 不能因此回滚整站发布（12-07 的事故）
  await withServer({ ...GOOD, "/api/market/sentiment": { ok: false, error: "upstream boom", breadth: {} } }, async (base, counts) => {
    const { code, stdout, stderr } = await run(base);
    assert.equal(code, 0, `上游降级不该顶红发布：\n${stdout}\n${stderr}`);
    assert.equal(counts.get("/api/market/sentiment"), 1, "软降级不能重复打同一个上游");
    assert.match(stderr, /market\/sentiment/);
    assert.match(stderr, /上游数据源降级/);
    assert.match(stderr, /upstream boom/);
    assert.match(stdout, /::warning title=接口数据源降级::/, "降级必须出现在 CI 注解里，不能被悄悄吞掉");
  });
});

test("契约坏了（缺字段）：三次后仍红，公开完整原因且不得汇总为恢复", async () => {
  await withServer({ ...GOOD, "/api/market/sentiment": { ok: true } }, async (base, counts) => {
    const { code, stdout, stderr } = await run(base);
    assert.equal(code, 1);
    assert.equal(counts.get("/api/market/sentiment"), 3, "持续硬失败必须在第三次停止");
    assert.match(stderr, /缺字段 breadth/);
    assert.match(stdout, /::error title=接口契约失败::market\/sentiment 缺字段 breadth（已请求 3 次）/);
    assert.doesNotMatch(stdout, /重试后通过/, "持续失败不能被汇总成重试恢复");
  });
});

test("后台接口持续暴露数据：明确鉴权异常立即失败且公开原因", async () => {
  await withServer({ ...GOOD, "/api/admin/stats": { users: 42 } }, async (base, counts) => {
    const { code, stdout, stderr } = await run(base);
    assert.equal(code, 1);
    assert.equal(counts.get("/api/admin/stats"), 1, "明确鉴权暴露不能靠后续重试洗绿");
    assert.match(stderr, /没有被拒绝/);
    assert.match(stdout, /::error title=接口契约失败::admin\/stats \/api\/admin\/stats · 没有被拒绝/);
    assert.match(stdout, /后台数据可能在裸奔（已请求 1 次）/);
    assert.doesNotMatch(stdout, /重试后通过/);
  });
});

test("后台接口先暴露、后恢复鉴权：第一次证据必须保留并立即顶红", async () => {
  await withServer(GOOD, async (base, counts) => {
    const { code, stdout, stderr } = await run(base);
    assert.equal(code, 1, `间歇性鉴权暴露不能被重试洗绿：\n${stdout}\n${stderr}`);
    assert.equal(counts.get("/api/admin/stats"), 1);
    assert.match(stdout, /::error title=接口契约失败::admin\/stats/);
    assert.match(stdout, /已请求 1 次/);
  }, (path, attempt) => {
    if (path === "/api/admin/stats" && attempt === 1) return { body: { users: 42 } };
    return undefined;
  });
});
