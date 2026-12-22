/**
 * 接口面探针的契约表不许漏（第 105 轮）。
 *
 * 这些 `/api/*` 都藏在"前端静默降级"后面：接口挂了，页面照样打开，只是那一块悄悄空了。
 * 第 104 轮发现点赞接口的 GET 坏过很久没人察觉；本轮又用错参数格式（`600519.SH` 而不是
 * secid `1.600519`）误判"后端坏了"。所以参数格式和返回字段都得写进表里，由测试盯着。
 */
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";

import { AUTH_GUARDS, ENDPOINTS, UNPROBED, classifyPayload, summarizeProbe, validateAuthGuard, validatePayload } from "../scripts/verify-api-surface.mjs";

const root = new URL("../", import.meta.url);
const { probeWithRetry } = await import("../scripts/verify-api-surface.mjs");

async function walk(dir: string, out: string[] = []): Promise<string[]> {
  for (const entry of await readdir(new URL(dir, root), { withFileTypes: true })) {
    const rel = `${dir}${entry.name}`;
    if (entry.isDirectory()) await walk(`${rel}/`, out);
    else if (/\.(tsx?|astro|mjs)$/.test(entry.name)) out.push(rel);
  }
  return out;
}

test("源码里 fetch 的每个 /api 接口都在探针表里", async () => {
  const files = await walk("src/");
  const used = new Set<string>();
  for (const file of files) {
    const text = await readFile(new URL(file, root), "utf8");
    for (const match of text.matchAll(/fetch\(`?"?(\/api\/[a-z/-]+)/g)) used.add(match[1]);
  }
  assert.ok(used.size >= 5, `只找到 ${used.size} 个接口，扫描逻辑可能失效了`);
  const probed = new Set(ENDPOINTS.map((e) => e.path.split("?")[0]));
  for (const guard of AUTH_GUARDS) probed.add(guard.path);
  const exempt = new Map(UNPROBED.map((e) => [e.path, e.reason]));
  for (const path of used) {
    if (exempt.has(path)) {
      assert.ok(exempt.get(path).length > 4, `${path} 被豁免了但没写理由`);
      continue;
    }
    assert.ok(probed.has(path), `接口 ${path} 有代码在用，但探针表里没有 —— 它挂了没人会发现`);
  }
});

test("个股行情必须用 secid 格式（本轮踩过的坑）", () => {
  const stocks = ENDPOINTS.find((e) => e.name === "market/stocks");
  assert.ok(stocks, "探针表里没有 market/stocks");
  assert.match(stocks.path, /codes=1\.\d{6}/, "又写成 600519.SH 了：那样接口会回 ok:false，看着像后端坏了");
  assert.doesNotMatch(stocks.path, /codes=\d{6}\.(SH|SZ)/);
});

test("校验逻辑：ok:false、缺字段、非 200 都要报错", () => {
  const etf = ENDPOINTS.find((e) => e.name === "market/etf");
  assert.deepEqual(validatePayload(etf, 200, { ok: true, items: [] }), []);
  assert.match(validatePayload(etf, 200, { ok: false, error: "boom" }).join(), /ok=false.*boom/);
  assert.match(validatePayload(etf, 200, { ok: true }).join(), /缺字段 items/);
  assert.match(validatePayload(etf, 502, null).join(), /HTTP 502/);
  const feedback = ENDPOINTS.find((e) => e.name === "feedback");
  assert.deepEqual(validatePayload(feedback, 200, { likes: 0, dislikes: 0, my_vote: null }), []);
  assert.match(validatePayload(feedback, 200, { ok: true }).join(), /缺字段 likes/);
});

test("每条接口都写了它喂页面哪一块（修的时候才知道影响面）", () => {
  for (const endpoint of ENDPOINTS) {
    assert.ok(endpoint.powers && endpoint.powers.length > 2, `${endpoint.name} 没写影响面`);
    assert.ok(endpoint.keys.length > 0, `${endpoint.name} 没有校验字段`);
  }
});

test("后台接口必须被鉴权拦下（谁手滑删了鉴权，探针立刻红）", () => {
  const guard = AUTH_GUARDS[0];
  assert.deepEqual(validateAuthGuard(guard, 200, { error: "unauthorized" }), []);
  assert.deepEqual(validateAuthGuard(guard, 200, { error: "invalid admin token" }), []);
  assert.match(validateAuthGuard(guard, 200, { users: 3 }).join(), /没有被拒绝/);
  assert.match(validateAuthGuard(guard, 500, null).join(), /HTTP 500/);
  assert.ok(AUTH_GUARDS.length >= 3, "守卫探针太少：至少要有统计/留言板/ETF 运维三条");
});

test("上游抖动不该顶红整条部署：有界重试且保留可见标记", async () => {
  const source = await readFile(new URL("../scripts/verify-api-surface.mjs", import.meta.url), "utf8");
  // 一次 502 曾把部署顶红；重试必须有上限，不能把持续故障藏成永久等待。
  assert.match(source, /retried = true/, "没有重试标记");
  assert.match(source, /setTimeout\(resolve, 2_000\)/, "重试前要等一拍，别立刻打同一个上游");
  assert.match(source, /重试通过 —— 上游抖动/, "重试通过必须写在输出里，否则等于悄悄吞掉异常");
});

test("网络异常和 HTTP 硬失败都进入同一有界重试，第三次恢复则通过", async () => {
  assert.equal(typeof probeWithRetry, "function", "缺少可测试的统一重试入口");
  const endpoint = { name: "market/test", path: "/api/test", powers: "测试接口" };
  const ok = { url: endpoint.path, status: 200, payload: { ok: true }, problems: [], degraded: [] };
  let calls = 0;
  const pauses: number[] = [];
  const result = await probeWithRetry(endpoint, async () => {
    calls += 1;
    if (calls === 1) throw new Error("socket reset");
    if (calls === 2) return { ...ok, status: 502, payload: null, problems: ["HTTP 502"] };
    return ok;
  }, { pause: async () => { pauses.push(calls); } });

  assert.equal(calls, 3, "网络异常不能被 catch 后直接判死");
  assert.equal(pauses.length, 2, "第三次成功前应等待两次");
  assert.equal(result.attempts, 3);
  assert.equal(result.retried, true);
  assert.equal(result.status, 200);
  assert.deepEqual(result.problems, []);
});

test("连续硬失败最多请求三次，耗尽后仍返回失败而不是放宽门禁", async () => {
  assert.equal(typeof probeWithRetry, "function");
  let calls = 0;
  let pauses = 0;
  const result = await probeWithRetry(
    { name: "market/test", path: "/api/test" },
    async () => {
      calls += 1;
      return { url: "/api/test", status: 503, payload: null, problems: [`HTTP ${503}`], degraded: [] };
    },
    { pause: async () => { pauses += 1; } },
  );
  assert.equal(calls, 3);
  assert.equal(pauses, 2);
  assert.equal(result.attempts, 3);
  assert.deepEqual(result.problems, ["HTTP 503"]);
});

test("第一次成功就不额外请求或等待", async () => {
  assert.equal(typeof probeWithRetry, "function");
  let calls = 0;
  let pauses = 0;
  const result = await probeWithRetry(
    { name: "market/test", path: "/api/test" },
    async () => {
      calls += 1;
      return { url: "/api/test", status: 200, payload: { ok: true }, problems: [], degraded: [] };
    },
    { pause: async () => { pauses += 1; } },
  );
  assert.equal(calls, 1);
  assert.equal(pauses, 0);
  assert.equal(result.attempts, 1);
  assert.equal(result.retried, false);
});

/**
 * 硬失败 / 软降级分开（第 1207 轮）。
 *
 * 2026-12-07 实操事故：东方财富按服务器出口 IP 封禁 → `/api/market/indices` 回
 * `ok:false` → 探针退出码 1 → 部署第 38 步失败 → **自动回滚**，内容又停在 11-27。
 * 页面其实有静态快照兜底，用户没白屏，但整站发布被一个第三方数据源卡死。
 * 所以：契约坏了（非 200 / 非 JSON / 缺字段）才顶红，`ok:false` 只告警。
 */
test("ok:false 只算软降级，不再顶红发布", () => {
  const indices = ENDPOINTS.find((e) => e.name === "market/indices");
  const { hard, soft } = classifyPayload(indices, 200, { ok: false, error: "RemoteDisconnected", indices: [] });
  assert.deepEqual(hard, [], "上游取不到数不是契约问题，不能算硬失败");
  assert.match(soft.join(), /ok=false.*RemoteDisconnected/);
});

test("契约坏了仍然是硬失败：非 200 / 非 JSON / 缺字段", () => {
  const indices = ENDPOINTS.find((e) => e.name === "market/indices");
  assert.match(classifyPayload(indices, 502, null).hard.join(), /HTTP 502/);
  assert.match(classifyPayload(indices, 200, "html").hard.join(), /不是 JSON/);
  assert.match(classifyPayload(indices, 200, { ok: true }).hard.join(), /缺字段 indices/);
});

test("软降级不影响退出码，硬失败才退出 1", () => {
  const softOnly = summarizeProbe([
    { name: "market/indices", problems: [], degraded: ["ok=false（RemoteDisconnected）"] },
    { name: "market/etf", problems: [], degraded: [] },
  ]);
  assert.equal(softOnly.ok, true, "只有上游降级时不能阻塞发布");
  assert.equal(softOnly.soft, 1);
  assert.equal(softOnly.healthy, 1);

  const hard = summarizeProbe([{ name: "market/etf", problems: ["HTTP 502"], degraded: [] }]);
  assert.equal(hard.ok, false);
  assert.deepEqual(hard.hardNames, ["market/etf"]);
});

test("降级要写进 CI 注解，不能被悄悄吞掉", async () => {
  const source = await readFile(new URL("../scripts/verify-api-surface.mjs", import.meta.url), "utf8");
  assert.match(source, /::warning title=接口数据源降级::/, "降级必须出现在 GitHub 注解里");
  assert.match(source, /页面走静态快照兜底/, "输出里要说明为什么降级不影响用户");
});

test("最终硬失败要把具体端点和原因写进公开 CI 注解", async () => {
  const source = await readFile(new URL("../scripts/verify-api-surface.mjs", import.meta.url), "utf8");
  assert.match(
    source,
    /::error title=接口契约失败::\$\{r\.name\}/,
    "只有泛化的“接口面失败”注解，会在无日志权限时丢失真正端点",
  );
});
