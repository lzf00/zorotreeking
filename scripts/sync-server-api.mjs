#!/usr/bin/env node
/**
 * 后端副本 → 服务器的一键同步（第 1208 轮）。
 *
 * 为什么要有它：第 1207 轮把 `/opt/ai-agent/deepseek_chat_app.py` 镜像进了
 * `ops/ai-agent/`，但上线还是"手工 scp + 记得 py_compile + 记得 restart + 记得跑探针"。
 * 这种四步全靠记性的流程，出错的形态很固定：**忘了重启**（改了文件、行为没变）、
 * **没备份**（出问题只能靠猜回滚）、**探针没跑**（接口半死不活也算"部署成功"）。
 *
 * 所以把它固化成一条命令，顺序与安全网都写死在这里：
 *
 *   1. 比对 sha（一致就退出，除非 --force）—— 避免无意义重启
 *   2. 备份线上文件（带时间戳）
 *   3. 上传 → `py_compile` 语法检查 → `systemctl restart` → 等它 active
 *   4. 打本机 `/api/market/indices`（后端真正活着的证据）
 *   5. 跑 `verify-api-surface`（12 条接口面，退出码 0 才算过）
 *   6. 任何一步失败：**自动回滚**到第 2 步的备份并重启
 *
 * 用法：
 *   npm run sync:server-api                 # 同步 + 自检（失败自动回滚）
 *   npm run sync:server-api -- --check      # 只查漂移，不改线上（漂移则退出 1）
 *   npm run sync:server-api -- --dry-run    # 只打印要做的事
 *   npm run sync:server-api -- --force      # 内容一致也重推
 *   npm run sync:server-api -- --host=1.2.3.4 --user=root --key=~/.ssh/deploy_key
 *
 * 部署流程（CI）里只用 `--check`：漂移只发 warning，不阻塞发布。
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** 仓库里的权威副本（相对仓库根）。 */
export const LOCAL_FILE = "ops/ai-agent/deepseek_chat_app.py";
/** 服务器上的部署目标。 */
export const DEFAULT_REMOTE = "/opt/ai-agent/deepseek_chat_app.py";
export const DEFAULT_HOST = process.env.SERVER_HOST ?? "110.40.142.199";
export const DEFAULT_USER = process.env.SERVER_USER ?? "root";
/** systemd 服务名与后端自检地址（nginx 反代背后的真实端口）。 */
export const SERVICE = "ai-agent";
export const LOCAL_HEALTH_URL = "http://127.0.0.1:8800/api/market/indices";
export const VERIFY_BASE = process.env.VERIFY_BASE ?? "https://www.zorotreeking.online";

/** 解析命令行参数（纯函数，方便测试）。 */
export function parseArgs(argv = []) {
  const valueOf = (name) => argv.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");
  return {
    check: argv.includes("--check"),
    dryRun: argv.includes("--dry-run"),
    force: argv.includes("--force"),
    help: argv.includes("--help") || argv.includes("-h"),
    host: valueOf("host") ?? DEFAULT_HOST,
    user: valueOf("user") ?? DEFAULT_USER,
    remote: valueOf("remote") ?? DEFAULT_REMOTE,
    // CI 用的密钥在临时路径（~/.ssh/deploy_key），所以支持显式指定
    key: valueOf("key") ?? process.env.SSH_KEY ?? "",
  };
}

export function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

/**
 * 纯判定：本地 / 线上 sha → 该同步还是该跳过。
 * 读不到线上 sha（文件不存在、没权限、ssh 不通）一律当成"需要同步"，让后续步骤去报真错。
 */
export function decide({ localSha, remoteSha, force = false }) {
  if (!remoteSha) return { action: "sync", reason: "读不到服务器上的这份文件（或 sha 为空）" };
  if (localSha === remoteSha) {
    return force
      ? { action: "sync", reason: "内容一致，但 --force 要求强制重推" }
      : { action: "skip", reason: "仓库与服务器内容一致，无需同步" };
  }
  return { action: "sync", reason: `内容不一致（本地 ${localSha.slice(0, 12)} / 线上 ${remoteSha.slice(0, 12)}）` };
}

/** 备份时间戳：`20261207_152002`（备份名 = `<远程路径>.bak.<时间戳>`，与第 1207 轮手工约定一致）。 */
export function backupStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function run(command, args, { capture = false, cwd = ROOT } = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit" });
    let stdout = "";
    let stderr = "";
    if (capture) {
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
    }
    child.on("close", (code) => resolve({ code: code ?? 1, stdout: stdout.trim(), stderr: stderr.trim() }));
  });
}

/** ssh/scp 的公共参数：非交互 + 可选私钥（CI 里密钥在临时路径）。 */
function commonOptions(args) {
  const options = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "StrictHostKeyChecking=accept-new"];
  if (args.key) options.push("-i", args.key);
  return options;
}

function sshTarget(args, extra = []) {
  // 注意 StrictHostKeyChecking=accept-new：首次连接不卡在交互式确认上
  return [...commonOptions(args), `${args.user}@${args.host}`, ...extra];
}

async function remoteSha(args) {
  const { code, stdout } = await run("ssh", sshTarget(args, [`sha256sum ${args.remote} 2>/dev/null | cut -d' ' -f1`]), { capture: true });
  return code === 0 && stdout ? stdout.split("\n").pop().trim() : "";
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(
      [
        "用法：node scripts/sync-server-api.mjs [--check|--dry-run|--force] [--host=…] [--user=…] [--remote=…]",
        "",
        "  --check     只比对仓库与服务器的内容是否一致（不一致退出 1）",
        "  --dry-run   只打印将要执行的步骤",
        "  --force     内容一致也强制重推",
      ].join("\n"),
    );
    return 0;
  }

  const localText = await readFile(new URL(`../${LOCAL_FILE}`, import.meta.url), "utf8");
  const localSha = sha256(localText);
  const remote = await remoteSha(args);
  const plan = decide({ localSha, remoteSha: remote, force: args.force });

  console.log(`仓库副本：${LOCAL_FILE}  sha=${localSha.slice(0, 12)}`);
  console.log(`服务器：  ${args.user}@${args.host}:${args.remote}  sha=${remote ? remote.slice(0, 12) : "(读不到)"}`);
  console.log(`判定：${plan.reason}`);

  if (args.check) {
    // 读不到 ≠ 漂移：ssh 不通/没权限时不能冤枉线上（CI 里这类误报会天天响）
    if (!remote) {
      console.log("⚠ 读不到服务器上的这份文件（ssh 不可用 / 没权限），无法判断是否漂移");
      return 2;
    }
    console.log(plan.action === "skip" ? "✓ 没有漂移" : "✗ 有漂移：跑 npm run sync:server-api 同步");
    return plan.action === "skip" ? 0 : 1;
  }
  if (plan.action === "skip") return 0;
  if (args.dryRun) {
    console.log("--dry-run：将执行 备份 → scp → py_compile → restart → 本机自检 → verify-api-surface（失败自动回滚）");
    return 0;
  }

  const backup = `${args.remote}.bak.${backupStamp()}`;
  console.log(`\n[1/5] 备份线上文件 → ${backup}`);
  const backupResult = await run(
    "ssh",
    sshTarget(args, [`set -eu; [ -f ${args.remote} ] && cp ${args.remote} ${backup} || echo "(首次部署，没有可备份的文件)"; ls -1t ${args.remote}.bak.* 2>/dev/null | head -1`]),
    { capture: true },
  );
  if (backupResult.code !== 0) {
    console.error(`✗ 备份失败：${backupResult.stderr || backupResult.stdout}`);
    return 1;
  }

  const rollback = async (why) => {
    console.error(`\n✗ ${why} —— 开始回滚`);
    const restored = await run("scp", [...commonOptions(args), `${args.user}@${args.host}:${backup}`, args.remote], { capture: true });
    const restarted = await run("ssh", sshTarget(args, [`systemctl restart ${SERVICE} && sleep 5 && systemctl is-active ${SERVICE}`]), { capture: true });
    console.error(`  回滚文件：${restored.code === 0 ? "完成" : `失败（${restored.stderr}）`}`);
    console.error(`  重启服务：${restarted.stdout || restarted.stderr}`);
    return 1;
  };

  console.log("[2/5] 上传");
  const localPath = fileURLToPath(new URL(`../${LOCAL_FILE}`, import.meta.url));
  const uploaded = await run("scp", [...commonOptions(args), localPath, `${args.user}@${args.host}:${args.remote}`], { capture: true });
  if (uploaded.code !== 0) return rollback(`上传失败：${uploaded.stderr}`);

  console.log("[3/5] 语法检查 + 重启服务");
  const restarted = await run(
    "ssh",
    sshTarget(args, [`set -eu; /opt/ai-agent/venv/bin/python -m py_compile ${args.remote}; systemctl restart ${SERVICE}; sleep 5; systemctl is-active ${SERVICE}`]),
    { capture: true },
  );
  if (restarted.code !== 0 || !/active/.test(restarted.stdout)) {
    return rollback(`服务没起来（${restarted.stdout || restarted.stderr}）`);
  }
  console.log(`  服务状态：${restarted.stdout.split("\n").pop()}`);

  console.log("[4/5] 本机接口自检");
  const health = await run("ssh", sshTarget(args, [`curl -s -m 10 ${LOCAL_HEALTH_URL}`]), { capture: true });
  if (health.code !== 0 || !/"ok":\s*true/.test(health.stdout)) {
    return rollback(`本机接口自检没过：${health.stdout.slice(0, 200) || health.stderr}`);
  }
  console.log("  /api/market/indices → ok:true");

  console.log("[5/5] 接口面探针（12 条）");
  const probe = await run(process.execPath, ["scripts/verify-api-surface.mjs", `--base=${VERIFY_BASE}`]);
  if (probe.code !== 0) return rollback("接口面探针没过");

  console.log(`\n✓ 同步完成：${localSha.slice(0, 12)} 已上线，接口面自检通过`);
  console.log(`  回滚用的备份还留在服务器上：${backup}`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const code = await main();
  process.exit(code);
}
