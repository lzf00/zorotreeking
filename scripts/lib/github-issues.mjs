/**
 * GitHub Issue 的写通道（第 256 轮从 `publish-freshness-issue.mjs` 抽出来的）。
 *
 * 为什么抽：内容停更（第 97 轮）和站点不可达（第 256 轮）是两条独立的报警线，但**发送端
 * 应该只有一份**。第 178 轮的教训是"报警器自己坏了把警报也吞了"—— 那份容错逻辑（显式读状态码、
 * label 不存在就先建、出错只 warning 不红 job）现在只有一处实现，第二条报警线直接复用。
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * API 根地址。GitHub Actions 里本来就会注入 `GITHUB_API_URL`（GHES 是另一个域名），
 * 本地测试时指向 http://127.0.0.1:PORT 就能把整条发送链路跑一遍（第 257 轮）。
 */
export function apiBase() {
  return (process.env.GITHUB_API_URL ?? "https://api.github.com").replace(/\/$/, "");
}

/**
 * 一次 API 调用 → { status, body }。
 *
 * 用 curl 而不是 fetch：这个脚本要在「不装依赖」的 workflow 里跑（见 freshness-watch.yml）。
 */
export function api(method, url, body, token) {
  const args = [
    "-sS",
    "-w",
    "\n%{http_code}",
    "-X",
    method,
    "-H",
    `Authorization: Bearer ${token}`,
    "-H",
    "Accept: application/vnd.github+json",
  ];
  if (body) args.push("-H", "Content-Type: application/json", "-d", JSON.stringify(body));
  args.push(url);
  return splitCurlOutput(execFileSync("curl", args, { encoding: "utf8" }));
}

/** `-w "\n%{http_code}"` 的产物 → { status, body }。响应体里可能有换行，所以从**最后**一个换行切。 */
export function splitCurlOutput(out) {
  const cut = out.lastIndexOf("\n");
  const raw = cut === -1 ? "" : out.slice(0, cut);
  const status = Number((cut === -1 ? out : out.slice(cut + 1)).trim());
  let parsed = null;
  try {
    parsed = raw.trim() ? JSON.parse(raw) : null;
  } catch {
    parsed = { message: raw.trim().slice(0, 200) };
  }
  return { status, body: parsed };
}

/** 仓库里没有这个 label 时 POST /issues 会 422，且 errors 里提到 label。只认这个特征，与文案解耦。 */
export function isMissingLabel(response) {
  if (response?.status !== 422) return false;
  return /label/i.test(JSON.stringify(response.body ?? ""));
}

/** 读取并校验上一轮未投递 payload；跨 repo / 跨 label 的 artifact 不能混用。 */
function readPending(outboxFile, repo, label) {
  if (!outboxFile) return null;
  try {
    const document = JSON.parse(readFileSync(outboxFile, "utf8"));
    const pending = document?.pending;
    if (document?.schemaVersion !== 1 || !pending) return null;
    if (pending.repo !== repo || pending.label?.name !== label.name) return null;
    if (!["open", "close"].includes(pending.desired?.action)) return null;
    if (typeof pending.desired.title !== "string" || typeof pending.desired.body !== "string") return null;
    return pending;
  } catch {
    return null;
  }
}

function pendingPayload({ desired, label, repo, previous = null }) {
  const now = new Date().toISOString();
  return {
    repo,
    label,
    desired,
    attempts: (previous?.attempts ?? 0) + 1,
    firstAttemptedAt: previous?.firstAttemptedAt ?? now,
    lastAttemptedAt: now,
  };
}

/** outbox 只含可重放的业务 payload；token、Authorization 和响应头一律不落盘。 */
function writePending(outboxFile, pending) {
  if (!outboxFile) return;
  mkdirSync(path.dirname(outboxFile), { recursive: true });
  const temporary = `${outboxFile}.tmp`;
  writeFileSync(temporary, `${JSON.stringify({ schemaVersion: 1, updatedAt: new Date().toISOString(), pending }, null, 2)}\n`);
  renameSync(temporary, outboxFile);
}

async function deliverIssue({ desired, label, token, repo, pickIssue, decide, log, request }) {
  const base = apiBase();
  const listed = await Promise.resolve(
    request("GET", `${base}/repos/${repo}/issues?state=all&labels=${encodeURIComponent(label.name)}&per_page=20`, null, token),
  ).catch((error) => ({ status: 0, body: { message: error instanceof Error ? error.message : String(error) } }));
  if (!listed || listed.status !== 200) {
    log(`::warning::读取 issue 列表失败（HTTP ${listed?.status ?? 0}）：${listed?.body?.message ?? ""}`);
    return { method: "none", delivered: false, fingerprint: desired.fingerprint ?? null };
  }
  const existing = pickIssue(Array.isArray(listed?.body) ? listed.body : [], desired.title);
  const plan = decide(desired, existing);
  log(`已有 issue：${existing ? `#${existing.number}（${existing.state}）` : "无"} → ${plan.method}${plan.reason ? ` (${plan.reason})` : ""}`);
  if (plan.method === "none") return { ...plan, delivered: true, fingerprint: desired.fingerprint ?? null };

  const payload = { title: desired.title, body: desired.body, labels: [label.name] };
  if (plan.method === "POST") {
    try {
      let created = await Promise.resolve(request("POST", `${base}/repos/${repo}/issues`, payload, token));
      if (isMissingLabel(created)) {
        log(`label「${label.name}」不存在，先创建它`);
        const made = await Promise.resolve(request("POST", `${base}/repos/${repo}/labels`, label, token));
        if (made.status >= 300) {
          log(`::warning::创建 label 失败（HTTP ${made.status}）：${made.body?.message ?? ""}，改为不带 label 建 issue`);
          const { labels: _labels, ...noLabel } = payload;
          created = await Promise.resolve(request("POST", `${base}/repos/${repo}/issues`, noLabel, token));
        } else {
          created = await Promise.resolve(request("POST", `${base}/repos/${repo}/issues`, payload, token));
        }
      }
      if (created.status >= 300) {
        log(`::warning::新建 issue 失败（HTTP ${created.status}）：${created.body?.message ?? ""}`);
        return { ...plan, delivered: false, fingerprint: desired.fingerprint ?? null };
      }
      log(`已新建 issue #${created.body?.number}`);
      return { ...plan, delivered: true, issueNumber: created.body?.number ?? null, fingerprint: desired.fingerprint ?? null };
    } catch (error) {
      log(`::warning::新建 issue 时网络失败：${error instanceof Error ? error.message : error}`);
      return { ...plan, delivered: false, fingerprint: desired.fingerprint ?? null };
    }
  }
  try {
    const patched = await Promise.resolve(request(
      "PATCH",
      `${base}/repos/${repo}/issues/${existing.number}`,
      desired.action === "close" ? { state: "closed", state_reason: "completed" } : { ...payload, state: "open" },
      token,
    ));
    if (patched.status >= 300) {
      log(`::warning::更新 issue #${existing.number} 失败（HTTP ${patched.status}）：${patched.body?.message ?? ""}`);
      return { ...plan, delivered: false, fingerprint: desired.fingerprint ?? null };
    }
    log(`已${desired.action === "close" ? "关闭" : "更新/重开"} issue #${existing.number}`);
    return { ...plan, delivered: true, issueNumber: existing.number, fingerprint: desired.fingerprint ?? null };
  } catch (error) {
    log(`::warning::更新 issue 时网络失败：${error instanceof Error ? error.message : error}`);
    return { ...plan, delivered: false, fingerprint: desired.fingerprint ?? null };
  }
}

/**
 * 调和当前 payload，并优先重放上次未投递的 payload。
 * `outboxFile` 应位于 upload-artifact 的目录；下一轮先恢复 artifact 再调用本函数。
 * request 可注入离线替身；生产默认仍走 curl API。
 */
export async function syncIssue({
  desired, label, token, repo, pickIssue, decide, log = console.log,
  request = api, outboxFile = process.env.AUTOMATION_ISSUE_OUTBOX ?? null,
}) {
  const previous = readPending(outboxFile, repo, label);
  if (previous) {
    log(`发现未投递 payload（${previous.attempts} 次尝试），本轮先重试`);
    const replayed = await deliverIssue({ desired: previous.desired, label, token, repo, pickIssue, decide, log, request });
    if (!replayed.delivered) {
      const pending = pendingPayload({ desired: previous.desired, label, repo, previous });
      writePending(outboxFile, pending);
      return { ...replayed, replayed: true, pendingPayload: pending };
    }
    writePending(outboxFile, null);
    const same = previous.desired.fingerprint
      ? previous.desired.fingerprint === desired.fingerprint && previous.desired.action === desired.action
      : previous.desired.title === desired.title && previous.desired.body === desired.body && previous.desired.action === desired.action;
    if (same) {
      return { ...replayed, method: "none", replayMethod: replayed.method, replayed: true, pendingPayload: null };
    }
  }

  const receipt = await deliverIssue({ desired, label, token, repo, pickIssue, decide, log, request });
  if (!receipt.delivered) {
    const pending = pendingPayload({ desired, label, repo });
    writePending(outboxFile, pending);
    return { ...receipt, replayed: false, pendingPayload: pending };
  }
  writePending(outboxFile, null);
  return { ...receipt, replayed: false, pendingPayload: null };
}
