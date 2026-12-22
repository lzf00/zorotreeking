/**
 * 线上接口面探针（第 105 轮）。
 *
 * 为什么需要：这些 `/api/*` 接口都长在"前端静默降级"的后面 —— 接口挂了，页面照样能打开，
 * 只是那一块悄悄空了。第 104 轮就发现点赞接口的 GET 坏过很久没人察觉。页面正常 ≠ 接口正常，
 * 只有主动打一遍才知道。
 *
 * 另一个教训来自本轮自己：探 `/api/market/stocks` 时我按 `600519.SH` 传参，接口回
 * `ok:false, "tencent stock quotes empty"`，看着像后端坏了；其实它要的是 secid 格式
 * （`1.600519`），传对了立刻正常。**参数格式也是契约的一部分** —— 写进表里，别靠记忆。
 *
 * 用法：
 *   node scripts/verify-api-surface.mjs                                  # 打线上
 *   node scripts/verify-api-surface.mjs --base=http://127.0.0.1:8000     # 打本地后端
 *   node scripts/verify-api-surface.mjs --only=feedback                  # 只跑一条
 *   node scripts/verify-api-surface.mjs --json                           # 机器可读
 */

/** 接口契约表：路径 / 需要的返回字段 / 这条接口喂的是页面哪一块。 */
export const ENDPOINTS = [
  {
    name: "market/etf",
    path: "/api/market/etf",
    keys: ["items"],
    powers: "ETF 三因子页 / 盘中成交",
  },
  {
    name: "market/indices",
    path: "/api/market/indices",
    keys: ["indices"],
    powers: "投资看板 · 大盘指数格（首页/投资页）",
  },
  {
    name: "market/sentiment",
    path: "/api/market/sentiment",
    keys: ["breadth"],
    powers: "投资看板 · 市场情绪",
  },
  {
    name: "market/sectors",
    path: "/api/market/sectors",
    keys: ["top_up", "top_down"],
    powers: "投资看板 · 行业板块涨跌榜",
  },
  {
    name: "market/us",
    path: "/api/market/us",
    keys: ["macro"],
    powers: "投资看板 · 美股宏观",
  },
  {
    name: "market/funds",
    path: "/api/market/funds?codes=510300",
    keys: ["funds"],
    powers: "投资看板 · 持仓净值",
  },
  {
    name: "market/stocks",
    // 注意：这里必须是 secid（1.600519），不是 600519.SH —— 传错格式接口会回 ok:false
    path: "/api/market/stocks?codes=1.600519,0.300750",
    keys: ["stocks"],
    powers: "投资看板 · AI 科创 / 创业板实时行情",
  },
  {
    name: "models",
    path: "/api/models",
    keys: ["models", "default"],
    requireOk: false, // 这个接口不返回 ok 字段
    powers: "AI 聊天挂件 · 模型下拉与能力标记",
  },
  {
    name: "feedback",
    path: "/api/feedback?slug=item%3Adeploy-probe",
    // 点赞接口没有 ok 字段，直接校验业务字段（只读探针，不写任何投票）
    keys: ["likes", "dislikes", "my_vote"],
    requireOk: false,
    powers: "文章底部「N 人觉得有用」",
  },
];

/**
 * 鉴权守卫探针：这些是后台接口，**不带 token 打过去必须被拒**。
 * 它们既是"路由还在"的健康信号，也是"鉴权没被手滑删掉"的安全信号 ——
 * 如果哪天返回 200 + 数据，说明后台数据在公网裸奔，探针会立刻红。
 */
export const AUTH_GUARDS = [
  { name: "admin/stats", path: "/api/admin/stats", powers: "访问统计看板" },
  { name: "admin/guestbook", path: "/api/admin/guestbook", powers: "留言板管理" },
  { name: "admin/etf-ops", path: "/api/admin/etf-ops", powers: "ETF 数据运维" },
];

/** 未带凭证时的预期拒绝文案（后端目前的两种表述）。 */
export const AUTH_REJECTION = /unauthorized|invalid admin token|缺少|forbidden/i;

/**
 * 故意不探的接口：POST 写接口（探测会改数据或花钱），登记在这里而不是默默漏掉。
 * 它们是 `/api/models` 那套聊天服务的写侧：发消息、清历史。读侧（models）已经探了，
 * 写侧靠 `check:interactions` 的本地桩件覆盖。
 */
export const UNPROBED = [
  { path: "/api/chat", reason: "POST 发消息，探测会消耗模型额度" },
  { path: "/api/chat/clear", reason: "POST 清历史，探测会改用户会话" },
  { path: "/api/rating", reason: "POST 写评分，探测会污染真实统计" },
  { path: "/api/track", reason: "POST 访问埋点（keepalive），探测会污染访问统计" },
  { path: "/api/admin/etf-ops/repair/cache", reason: "POST 触发后端修缓存，探测会真的改线上数据" },
  { path: "/api/data/me", reason: "按指纹返回「我的数据」，服务端 GET 可读（页面功能本身如此），不做健康探针" },
  { path: "/api/data/delete", reason: "POST 删除本人数据，探测会真的删数据" },
  { path: "/api/admin/guestbook/mod", reason: "POST 审核/删除留言，探测会真的改留言板数据" },
  { path: "/api/feedback", reason: "读侧已单独探（GET ?slug=）；POST 投票会写数据，不探" },
];

/** 鉴权守卫校验：必须被拒（不能被公开读到）。`endpoint.path` 只进诊断信息，方便定位是哪一条。 */
export function validateAuthGuard(endpoint, status, payload) {
  const path = endpoint?.path ?? "(未知接口)";
  const problems = [];
  if (status !== 200 && status !== 401 && status !== 403) {
    problems.push(`${path} · HTTP ${status}`);
    return problems;
  }
  const error = payload && typeof payload === "object" ? String(payload.error ?? "") : "";
  if (!error.match(AUTH_REJECTION)) {
    problems.push(`${path} · 没有被拒绝（返回了 ${JSON.stringify(payload).slice(0, 80)}）—— 后台数据可能在裸奔`);
  }
  return problems;
}

/**
 * 单条校验，分成「硬失败」和「软降级」两档（第 1207 轮）。
 *
 * 硬失败 = 接口契约 / 发布完整性坏了：非 200、不是 JSON、缺字段 —— 这类必须顶红部署。
 *
 * 软降级 = 接口应声正常（200 + 字段齐），只是数据源当前取不到数（`ok:false`）。
 * 页面本来就有静态快照兜底，用户看到的不是白屏。2026-12-07 的实操事故：
 * 东方财富按服务器出口 IP 封禁 → `ok:false` → 探针把整条部署顶红 → 自动回滚，
 * 内容又停在 11-27 那一版。**数据源归数据源，发布归发布，不该互相绑死。**
 */
export function classifyPayload(endpoint, status, payload) {
  const hard = [];
  const soft = [];
  if (status !== 200) {
    hard.push(`HTTP ${status}`);
    return { hard, soft };
  }
  if (!payload || typeof payload !== "object") {
    hard.push("响应不是 JSON 对象");
    return { hard, soft };
  }
  if (endpoint.requireOk !== false && payload.ok !== true) {
    soft.push(`ok=${JSON.stringify(payload.ok)}${payload.error ? `（${payload.error}）` : ""}`);
  }
  for (const key of endpoint.keys) {
    if (!(key in payload)) hard.push(`缺字段 ${key}`);
  }
  return { hard, soft };
}

/** 老调用方兼容：硬软合并成一个数组（语义同第 105 轮）。 */
export function validatePayload(endpoint, status, payload) {
  const { hard, soft } = classifyPayload(endpoint, status, payload);
  return [...hard, ...soft];
}

/** 纯逻辑：一批探针结果 → 发布判定。只有硬失败才算坏，软降级只告警。 */
export function summarizeProbe(results = []) {
  const hard = results.filter((r) => (r.problems ?? []).length > 0);
  const soft = results.filter((r) => (r.problems ?? []).length === 0 && (r.degraded ?? []).length > 0);
  return {
    total: results.length,
    healthy: results.length - hard.length - soft.length,
    hard: hard.length,
    soft: soft.length,
    ok: hard.length === 0,
    hardNames: hard.map((r) => r.name),
    softNames: soft.map((r) => r.name),
  };
}

async function hit(base, endpoint) {
  const url = `${base.replace(/\/$/, "")}${endpoint.path}`;
  const response = await fetch(url, {
    headers: { "Cache-Control": "no-cache", "User-Agent": "zorotreeking-api-probe/1.0" },
    signal: AbortSignal.timeout(20_000),
  });
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  const { hard, soft } = classifyPayload(endpoint, response.status, payload);
  return { url, status: response.status, payload, problems: hard, degraded: soft };
}

/**
 * 普通接口和鉴权守卫共用同一条有界重试路径。
 * 网络异常与 HTTP/契约硬失败最多请求三次；软降级不重试，最终硬失败仍由 summarizeProbe 顶红。
 */
export async function probeWithRetry(endpoint, hitOnce, options = {}) {
  const pause = options.pause ?? (() => new Promise((resolve) => setTimeout(resolve, 2_000)));
  const shouldRetry = options.shouldRetry ?? (() => true);
  let retried = false;

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    let result;
    try {
      result = await hitOnce();
    } catch (error) {
      result = {
        url: endpoint.path,
        status: 0,
        payload: null,
        problems: [`请求失败：${error?.message ?? error}`],
        degraded: [],
      };
    }
    if (result.problems.length === 0 || attempt === 3 || !shouldRetry(result)) {
      return { ...result, retried, attempts: attempt };
    }
    retried = true;
    await pause(attempt);
  }
  throw new Error("unreachable");
}

async function main() {
  const args = process.argv.slice(2);
  const valueOf = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");
  const base = valueOf("base") ?? "https://www.zorotreeking.online";
  const only = valueOf("only");
  const json = args.includes("--json");
  const targets = only ? ENDPOINTS.filter((e) => e.name === only) : ENDPOINTS;

  if (targets.length === 0) {
    console.error(`✗ 没有匹配 --only=${only} 的接口（可选：${ENDPOINTS.map((e) => e.name).join(", ")}）`);
    process.exit(2);
  }

  const results = [];
  for (const endpoint of targets) {
    // problems 只含硬失败；ok:false 仍走 degraded，不因上游封禁反复打同一个 IP。
    const result = await probeWithRetry(endpoint, () => hit(base, endpoint));
    results.push({ name: endpoint.name, ...result, powers: endpoint.powers });
  }

  for (const guard of AUTH_GUARDS) {
    const url = `${base.replace(/\/$/, "")}${guard.path}`;
    const result = await probeWithRetry(guard, async () => {
      const response = await fetch(url, {
        headers: { "Cache-Control": "no-cache", "User-Agent": "zorotreeking-api-probe/1.0" },
        signal: AbortSignal.timeout(20_000),
      });
      const payload = await response.json().catch(() => null);
      return {
        url,
        status: response.status,
        payload,
        problems: validateAuthGuard(guard, response.status, payload),
        degraded: [],
      };
    }, {
      // 鉴权暴露/契约错误必须保留第一次证据；只有断连和 5xx 才可能是部署窗口抖动。
      shouldRetry: (result) => result.status === 0 || result.status >= 500,
    });
    results.push({ name: guard.name, ...result, powers: `${guard.powers}（鉴权守卫）` });
  }

  const verdict = summarizeProbe(results);
  if (json) {
    console.log(JSON.stringify({ base, results, failed: verdict.hard, degraded: verdict.soft, verdict }, null, 2));
  } else {
    for (const r of results) {
      if (r.problems.length > 0) {
        console.error(`✗ ${r.name.padEnd(17)} ${r.problems.join("；")}  ← ${r.powers}`);
        const detail = r.problems.join("；").replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
        console.log(`::error title=接口契约失败::${r.name} ${detail}（已请求 ${r.attempts ?? 1} 次）`);
      } else if ((r.degraded ?? []).length > 0) {
        // 接口活着、只是数据源这会儿没数：写成警告，别让它顶红发布
        console.warn(`⚠ ${r.name.padEnd(17)} ${r.status}  ${r.powers}  ← 上游数据源降级：${r.degraded.join("；")}（页面走静态快照兜底）`);
        console.log(`::warning title=接口数据源降级::${r.name} ${r.degraded.join("；")}（接口契约正常，页面有静态快照兜底，不阻塞发布）`);
      } else {
        // 重试才通过的接口要标出来：那是上游在抖，不是我们的胜利
        const note = r.retried ? `  （重试通过 —— 上游抖动；共 ${r.attempts ?? 1} 次请求）` : "";
        console.log(`✓ ${r.name.padEnd(17)} ${r.status}  ${r.powers}${note}`);
      }
    }
    const recoveredCount = results.filter((r) => r.retried && r.problems.length === 0).length;
    const retryNote = recoveredCount > 0 ? `（其中 ${recoveredCount} 个是重试后通过）` : "";
    const softNote = verdict.soft > 0 ? `；${verdict.soft} 个上游数据源降级（不阻塞发布）` : "";
    console.log(`\n${verdict.healthy + verdict.soft}/${verdict.total} 个接口应声正常${retryNote}${softNote}（base=${base}）`);
  }
  process.exit(verdict.ok ? 0 : 1);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
