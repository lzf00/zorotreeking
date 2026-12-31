/**
 * 站点后端（`/opt/ai-agent/deepseek_chat_app.py`）的仓库副本守卫（第 1207 轮）。
 *
 * 背景：这段代码长期只活在服务器上，改了什么、为什么改，仓库里查不到。
 * 2026-12-07 排查「部署一直回滚」时，只能 ssh 上去读文件、凭印象修，
 * 修完也没有任何东西保证下次同步的方向是对的。
 *
 * 所以把它纳入版本管理，并用几条机械检查防止退化：
 *   1) 副本必须还在、而且真是那份应用（不能是不小心提交的空文件/占位）；
 *   2) 副本里不能出现密钥（密钥只在 `/opt/ai-agent/.env`）；
 *   3) systemd unit 的启动命令必须是 127.0.0.1:8800，别被人改到公网或别的端口；
 *   4) README 必须写清"改完怎么上线"，否则下一个人只能猜。
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const ROOT = new URL("../ops/ai-agent/", import.meta.url);

const read = (name) => readFile(new URL(name, ROOT), "utf8");

test("后端副本还在，而且真是那个 FastAPI 应用", async () => {
  const source = await read("deepseek_chat_app.py");
  assert.ok(source.split("\n").length > 5000, "文件太短：不像是完整的后端应用，可能是空文件或占位");
  assert.match(source, /@app\.get\("\/api\/market\/indices"\)/, "缺少大盘指数接口 —— 副本和线上不是同一份代码");
  assert.match(source, /@app\.get\("\/api\/market\/etf"\)/, "缺少 ETF 接口");
  assert.match(source, /uvicorn|FastAPI/, "没看到 FastAPI/uvicorn 痕迹");
});

test("行情备用源真实函数契约：腾讯 + 新浪补齐 NDX，重启后从 last-good 文件降级", () => {
  const backend = fileURLToPath(new URL("deepseek_chat_app.py", ROOT));
  const probe = fileURLToPath(new URL("./lib/task10_indices_fallback_probe.py", import.meta.url));
  const result = spawnSync("python3", ["-B", probe, backend], {
    encoding: "utf8",
    timeout: 30_000,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
  });
  const output = `${result.stdout}\n${result.stderr}\n${result.error?.message ?? ""}`;
  assert.equal(result.status, 0, output);
  assert.deepEqual(JSON.parse(result.stdout), { live_source: "tencent+sina", indices: 7, disk_fallback: true });
});

test("副本里不能有密钥（密钥只在服务器的 .env）", async () => {
  const source = await read("deepseek_chat_app.py");
  const patterns = [
    [/sk-[A-Za-z0-9]{16,}/, "疑似 OpenAI/DeepSeek 风格密钥"],
    [/AKIA[0-9A-Z]{16}/, "疑似 AWS AccessKey"],
    [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "私钥"],
    [/(api[_-]?key|secret|password|token)\s*=\s*["'][^"']{16,}["']/i, "硬编码的密钥/口令"],
  ];
  for (const [pattern, hint] of patterns) {
    assert.doesNotMatch(source, pattern, `副本里有${hint}：挪到 /opt/ai-agent/.env`);
  }
});

test("systemd unit 的启动命令仍是本机 8800 端口 + .env", async () => {
  const unit = await read("systemd/ai-agent.service");
  assert.match(unit, /ExecStart=.*deepseek_chat_app:app/, "启动命令不是这个应用");
  assert.match(unit, /--host 127\.0\.0\.1 --port 8800/, "后端必须只监听 127.0.0.1:8800（对外由 nginx 反代）");
  assert.match(unit, /EnvironmentFile=\/opt\/ai-agent\/\.env/, "环境变量文件路径变了");
  assert.match(unit, /WorkingDirectory=\/opt\/ai-agent/, "工作目录变了，相对路径会全错");
  assert.match(unit, /WantedBy=multi-user\.target/, "没有开机自启：机器重启后整个 /api 都会 502");
});

test("drop-in 里的 ETF 运维路径仍有文档", async () => {
  const dropin = await read("systemd/ai-agent.service.d/etf-ops.conf");
  assert.match(dropin, /ETF_OPS_DIR=\/opt\/zoro-etf-ops/);
  assert.match(dropin, /ETF_STATE_DB=\/var\/lib\/zoro-etf-ops\/state\.db/);
});

test("README 写清了运行位置与上线步骤（否则下一个人只能 ssh 上去猜）", async () => {
  const readme = await read("README.md");
  for (const required of ["/opt/ai-agent", "127.0.0.1:8800", "systemctl restart ai-agent", "py_compile", "scp", "verify-api-surface.mjs"]) {
    assert.ok(readme.includes(required), `README 缺少关键信息：${required}`);
  }
  assert.match(readme, /\.env/, "README 要说清密钥放在 .env 而不是仓库里");
});
