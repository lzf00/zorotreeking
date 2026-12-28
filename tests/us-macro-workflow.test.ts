/**
 * 宏观刷新工作流的约束（第 136 轮）。
 *
 * 数据陈旧 102 天的根因不是"抓不到"（BLS 公开 API 一直是通的），而是**没有定时任务**。
 * 这个工作流每天跑一次、只在数字变化时提交；这里锁住几件容易改坏的事。
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("美股数据刷新工作流：每天定时 + 手动触发 + 只在有变化时提交", async () => {
  const workflow = await read(".github/workflows/refresh-us-macro.yml");
  assert.match(workflow, /cron: "20 22 \* \* \*"/, "要有每日常规刷新");
  assert.match(workflow, /workflow_dispatch:/, "要能手动补跑");
  assert.match(workflow, /node scripts\/fetch-us-macro\.mjs/, "调用宏观抓取脚本");
  assert.match(workflow, /node scripts\/fetch-us-quotes\.mjs/, "调用行情抓取脚本（第 137 轮）");
  // 两个脚本各自 try：宏观挂了不该让行情也刷不了（反之亦然）
  assert.equal((workflow.match(/continue-on-error: true/g) ?? []).length, 2);
  assert.match(workflow, /git status --porcelain -- src\/data\/us-market-latest\.json src\/data\/us-market-watch\//, "没变化就不提交，未跟踪的每日记录也要算变化");
  assert.match(workflow, /contents: write/, "需要写权限才能提交");
});

test("美股数据刷新工作流：提交后安全同步已验证快照到生产 fallback", async () => {
  const workflow = await read(".github/workflows/refresh-us-macro.yml");
  const commitStart = workflow.indexOf("      - name: Commit if the numbers moved");
  const syncStart = workflow.indexOf("      - name: Sync verified snapshot to production fallback");
  assert.ok(commitStart >= 0, "保留提交步骤");
  assert.ok(syncStart > commitStart, "缺少提交后的生产 fallback 同步步骤");

  const commitStep = workflow.slice(commitStart, syncStart);
  const syncStep = workflow.slice(syncStart);
  assert.match(commitStep, /id: commit/, "同步只在本次实际提交后运行");
  assert.ok(commitStep.indexOf("git commit") < commitStep.indexOf("git push"), "先提交再推送");
  assert.ok(commitStep.indexOf("git push") < commitStep.indexOf('committed=true'), "推送成功后才标记已提交");
  assert.match(syncStep, /if: steps\.commit\.outputs\.committed == 'true'/, "无变化或快照不合格时不同步");
  assert.doesNotMatch(syncStep, /continue-on-error:/, "同步失败必须让工作流可见地失败");

  for (const secret of ["SSH_HOST", "SSH_USER", "SSH_DEPLOY_KEY"]) {
    assert.match(syncStep, new RegExp(`${secret}: \\$\\{\\{ secrets\\.${secret} \\}\\}`), `沿用 ${secret}`);
  }
  assert.match(syncStep, /echo "\$SSH_DEPLOY_KEY" \| base64 -d > ~\/\.ssh\/deploy_key/, "复用 base64 私钥解码写法");
  assert.match(syncStep, /chmod 700 ~\/\.ssh/, "SSH 目录仅本人可访问");
  assert.match(syncStep, /chmod 600 ~\/\.ssh\/deploy_key/, "私钥仅本人可读写");
  assert.match(syncStep, /ssh-keygen -y -f ~\/\.ssh\/deploy_key >\/dev\/null/, "静默校验私钥，不输出密钥");

  const localVerify = syncStep.indexOf("node scripts/verify-us-market-snapshot.mjs");
  const upload = syncStep.indexOf("scp -i ~/.ssh/deploy_key");
  const remoteValidate = syncStep.indexOf('python3 -m json.tool "$remote_tmp"');
  const atomicMove = syncStep.indexOf('mv "$remote_tmp" "$target"');
  assert.ok(localVerify >= 0 && localVerify < upload, "上传前重新验证已提交快照");
  assert.ok(upload >= 0, "使用 scp 上传临时文件");
  assert.match(syncStep, /src\/data\/us-market-latest\.json "\$SSH_USER@\$SSH_HOST:\$remote_tmp"/, "上传已验证的仓库快照");
  assert.match(syncStep, /remote_tmp=\/opt\/ai-agent\/\.us-market-latest\..*\.tmp/, "临时文件与目标同目录，保证 mv 原子性");
  assert.match(syncStep, /target=\/opt\/ai-agent\/us-market-latest\.json/, "生产 fallback 目标路径");
  assert.match(syncStep, /backup="\$\{target\}\.bak\.\$\(date -u \+%Y%m%dT%H%M%SZ\)"/, "替换前保留 UTC 时间戳备份");
  assert.match(syncStep, /cp -p "\$target" "\$backup"/, "已有 fallback 先备份");
  assert.ok(remoteValidate > upload, "上传后在服务器校验 JSON");
  assert.ok(atomicMove > remoteValidate, "JSON 校验通过后才原子替换");
  assert.match(syncStep, /chmod 0644 "\$remote_tmp"/, "替换前设置快照可读权限");
});

test("刷新脚本只碰宏观块，不动行情块", async () => {
  const script = await read("scripts/fetch-us-macro.mjs");
  assert.match(script, /macro: result\.macro/);
  // 行情块（东方财富）不在本仓库的采集范围：整份 JSON 里只允许覆盖 macro/ts/stale
  assert.doesNotMatch(script, /market:\s*\{/, "不要在宏观脚本里伪造行情数据");
  assert.match(script, /--dry-run/, "要能空跑检查");
});

test("页面用到的宏观字段都必须被写入（含 unemployment.reference）", async () => {
  const { computeUsMacro } = await import("../scripts/lib/us-macro-compute.mjs");
  const row = (year: string, month: number, value: number) => ({
    year, period: `M${String(month).padStart(2, "0")}`, value: String(value), footnotes: [{}],
  });
  const flat = (base: number) => Array.from({ length: 26 }, (_, index) => row(String(2024 + Math.floor(index / 12)), (index % 12) + 1, base + index));
  const result = computeUsMacro({
    cpi: flat(100), core_cpi: flat(100), payroll: flat(159_000), unemployment: flat(4),
  }, { fetchedAt: 1_800_000_000 });
  assert.equal(result.ok, true);
  for (const key of ["cpi", "core_cpi", "payroll", "unemployment"]) {
    const metric = result.macro[key];
    assert.equal(typeof metric.reference, "string", `${key}.reference 必须是字符串（页面拿它显示参考期）`);
    assert.equal(typeof metric.actual, "number", `${key}.actual 必须是数字`);
  }
});
