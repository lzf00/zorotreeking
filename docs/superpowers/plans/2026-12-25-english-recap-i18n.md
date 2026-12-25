# English Recap i18n Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 动态清理最新英文复盘、补齐双侧板块词典并修复生成器，通过可回滚服务器同步使下一期自动日报回填 0 diff。

**Architecture:** 保留 Python/TS 双词典、既有译法和领涨股中文原名；以真实 `build_report_en` fixture 锁定生成与 backfill 幂等。服务器仅同步四个 Python 文件，先备份和暂存验证，再无生成进程时原子替换。

**Tech Stack:** Python 3、TypeScript、Node `node:test`、Astro、Git/GitHub Actions、SSH/SCP、shell。

---
**范围与文件地图**
- 依据 `docs/superpowers/specs/2026-12-25-english-recap-i18n-design.md`；目录 `/Users/liuzf/Documents/Zoro_AI/zorotreeking-content-fixes`。
- 修改 `scripts/wind/finance_names.py`、`src/lib/market-i18n.ts`、`scripts/wind/fetcher.py`、`tests/market-sector-names.test.ts`。
- 新建 `tests/english-recap-generator.test.ts`、`tests/fixtures/english-recap-offline.py`；动态修改 `src/content/invest/market-recap-*.en.mdx`。
- 服务器仅 `/opt/wind-recap/{fetcher.py,publisher.py,backfill_en_names.py,finance_names.py}`。
- 不做 JSON 迁移，不统一既有 12 组译法，不提高 baseline/关闭检查；领涨股中文原名保留，不批量省略或猜代码。
- 不读 `.env`/密钥，不执行 `run_now.py`、`run_close.py`、publisher，不手动抓取/发布/推送。24/17/18 仅为历史证据，实施时重算。

### Task 0: 固定计划与最新基线
- [ ] **Step 1: 提交计划，rebase 后记录动态 RED 基线**
```bash
cd /Users/liuzf/Documents/Zoro_AI/zorotreeking-content-fixes
git add docs/superpowers/plans/2026-12-25-english-recap-i18n.md && git commit -m "docs: plan English recap i18n fixes"
git fetch origin main && git rebase origin/main && git status --short
node scripts/check-content-quality.mjs --json --non-blocking && node scripts/check-i18n-leaks.mjs --list && node scripts/check-sector-names.mjs
PYTHONDONTWRITEBYTECODE=1 python3 scripts/wind/backfill_en_names.py --dry-run --headlines
```
Expected: 计划单独提交，rebase 后干净；记录实际数量，冲突时停止且不运行写入回填。

### Task 1: TDD 补齐 Python 3 项、TS 18 项及双侧覆盖
**Files:** `tests/market-sector-names.test.ts`、`scripts/wind/finance_names.py`、`src/lib/market-i18n.ts`
- [ ] **Step 1: 写一个同时覆盖 18+3 的失败测试**
在测试顶部加 `import { execFileSync } from "node:child_process";`，再加入：
```ts
const REQUIRED = {
  "开发区": "Development Zones", "汽车制造": "Automobiles", "纺织机械": "Textile Machinery", "机械行业": "Machinery",
  "其它行业": "Other Industries", "仪器仪表": "Instruments", "发电设备": "Power Generation Equipment", "摩托车": "Motorcycles",
  "电子信息": "Electronic Information", "传媒娱乐": "Media & Entertainment", "酿酒行业": "Alcoholic Beverages", "食品行业": "Food",
  "酒店旅游": "Hotels & Travel", "家电行业": "Home Appliances", "农药化肥": "Pesticides & Fertilizers", "煤炭行业": "Coal",
  "石油行业": "Oil & Gas", "陶瓷行业": "Ceramics",
} as const;
test("当前 18 个板块在 Python 与 TS 同步覆盖且领涨股策略不变", () => {
  const names = Object.keys(REQUIRED);
  const out = execFileSync("python3", ["-c", `import json, sys
sys.path.insert(0, 'scripts/wind')
import finance_names as f
keys = json.loads(sys.argv[1]) + ["高新发展"]
print(json.dumps({k: f.en_name(k) for k in keys}, ensure_ascii=False))`, JSON.stringify(names)], {
    cwd: new URL("..", import.meta.url).pathname, encoding: "utf8", env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
  });
  const py = JSON.parse(out) as Record<string, string>;
  for (const [zh, en] of Object.entries(REQUIRED)) {
    assert.equal(py[zh], en, `Python ${zh}`); assert.equal(sectorName(zh, "en"), en, `TS ${zh}`);
  }
  assert.equal(py["高新发展"], "高新发展", "不得编造领涨股英文名");
});
```
该静态 fixture 不将动态行情纳入 `npm test` 硬门禁，也不统一其他译法。
- [ ] **Step 2: 验证 RED**
```bash
PYTHONDONTWRITEBYTECODE=1 node --import tsx --test --test-name-pattern="当前 18 个板块" tests/market-sector-names.test.ts
```
Expected: FAIL；`其它行业/发电设备/摩托车` Python 值及 `开发区` 等 TS 值仍为中文，`高新发展` 原名断言通过。
- [ ] **Step 3: 最小实现**
在 `finance_names.py` 的 `SECTOR_EN` 末尾加入：
```python
    "其它行业": "Other Industries", "发电设备": "Power Generation Equipment", "摩托车": "Motorcycles",
```
在 `market-i18n.ts` 的 `SECTOR_NAMES_EN` 末尾加入：
```ts
  "开发区": "Development Zones", "汽车制造": "Automobiles", "纺织机械": "Textile Machinery", "机械行业": "Machinery",
  "其它行业": "Other Industries", "仪器仪表": "Instruments", "发电设备": "Power Generation Equipment", "摩托车": "Motorcycles",
  "电子信息": "Electronic Information", "传媒娱乐": "Media & Entertainment", "酿酒行业": "Alcoholic Beverages", "食品行业": "Food",
  "酒店旅游": "Hotels & Travel", "家电行业": "Home Appliances", "农药化肥": "Pesticides & Fertilizers", "煤炭行业": "Coal",
  "石油行业": "Oil & Gas", "陶瓷行业": "Ceramics",
```
不得改动 `银行: "Banks"` 等既有值。
- [ ] **Step 4: 验证 GREEN 并提交**
```bash
PYTHONDONTWRITEBYTECODE=1 node --import tsx --test tests/market-sector-names.test.ts tests/finance-names.test.ts
node scripts/check-sector-names.mjs --strict
git add scripts/wind/finance_names.py src/lib/market-i18n.ts tests/market-sector-names.test.ts
git commit -m "fix(content): cover current Wind sector translations"
```
Expected: 全部通过。若出现 18 项外的新板块，停止并取得人工译名后同步补两侧及 fixture，不编造或忽略。

### Task 2: 修复热股生成并验证代码降级、要闻和幂等
**Files:** `tests/fixtures/english-recap-offline.py`、`tests/english-recap-generator.test.ts`、`scripts/wind/fetcher.py:1275`
- [ ] **Step 1: 创建纯内存 fixture**
创建 `tests/fixtures/english-recap-offline.py`：
```python
#!/usr/bin/env python3
import datetime, json, sys
from pathlib import Path
sys.path.insert(0, str(Path(sys.argv[1]).resolve()))
from fetcher import build_report_en
from backfill_en_names import fix_headlines, fix_markdown
date, title = "2026-12-25", "测试财经要闻标题不应进入英文版"
snippet = "测试财经要闻摘要不应进入英文版，" * 3
data = {
  "source": "eastmoney_fallback", "indices": [], "sentiment": {}, "watchlist": [],
  "hot_stocks": [{"name": "新易盛", "code": "300502.SZ", "price": 161.8, "change_pct": -1.01},
                 {"name": "铭利达", "code": "301268.SZ", "price": 11.04, "change_pct": 20.0, "is_limit_up": True}],
  "sectors": [{"emoji": "🔴", "name": "开发区", "change_pct": 3.38, "lead_stock": "高新发展"},
              {"emoji": "🔴", "name": "其它行业", "change_pct": 1.36, "lead_stock": "田中精机"}],
  "news": [{"title": title, "snippet": snippet, "date": date}],
}
_, generated = build_report_en([], prefetched=data, as_of=datetime.datetime(2026, 12, 25, 16, 30))
first, first_n = fix_markdown(generated); headline, headline_changed = fix_headlines(first, date)
second, second_n = fix_markdown(headline)
assert "Eoptolink Technology `300502.SZ`" in generated, "known hot stock not translated by build_report_en"
assert "Development Zones" in generated and "Other Industries" in generated
assert "Headlines come from Chinese financial feeds" in generated and title not in generated and snippet not in generated
assert "铭利达" not in first and "`301268.SZ`" in first, "unknown coded stock must use code"
assert "高新发展" in first and "田中精机" in first, "lead_stock Chinese names must remain"
assert first_n == 1 and headline_changed is False and second_n == 0 and second == headline
print(json.dumps({"ok": True, "first": first_n, "second": second_n, "headline_changed": headline_changed}))
```
- [ ] **Step 2: 创建 Node 行为测试并验证 RED**
创建 `tests/english-recap-generator.test.ts`：
```ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
test("英文生成字段、领涨股策略和回填幂等", () => {
  const out = execFileSync("python3", ["tests/fixtures/english-recap-offline.py", "scripts/wind"], {
    cwd: new URL("..", import.meta.url).pathname, encoding: "utf8", env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
  });
  assert.deepEqual(JSON.parse(out), { ok: true, first: 1, second: 0, headline_changed: false });
});
```
Run: `PYTHONDONTWRITEBYTECODE=1 node --import tsx --test tests/english-recap-generator.test.ts`
Expected: FAIL，`known hot stock not translated by build_report_en`，不是旧正则误匹配中文生成器。
- [ ] **Step 3: 将 `build_report_en` 的热股表达式改为 `_en_name`**
```python
f"| {i} | {_en_name(h['name'])} `{h['code']}` "
```
不改中文 `build_report`、领涨股渲染或 publisher 的 `fix_markdown(en_mdx)`。
- [ ] **Step 4: 验证 GREEN 并提交**
```bash
PYTHONDONTWRITEBYTECODE=1 node --import tsx --test tests/english-recap-generator.test.ts tests/finance-names.test.ts tests/market-sector-names.test.ts
PYTHONDONTWRITEBYTECODE=1 python3 scripts/wind/test_fetcher.py && PYTHONDONTWRITEBYTECODE=1 python3 scripts/wind/test_quality.py
git add scripts/wind/fetcher.py tests/english-recap-generator.test.ts tests/fixtures/english-recap-offline.py && git commit -m "fix(wind): translate known hot stocks in English recaps"
```
Expected: 全 PASS；首次仅未知热股用代码，第二次 0 diff，领涨股中文名保留。

### Task 3: 动态清理最新全部存量
**Files:** `src/content/invest/market-recap-*.en.mdx`
- [ ] **Step 1: 记录 RED，执行既有写入回填**
```bash
node scripts/check-content-quality.mjs --json --non-blocking && node scripts/check-i18n-leaks.mjs --list
PYTHONDONTWRITEBYTECODE=1 python3 scripts/wind/backfill_en_names.py --dry-run --headlines
PYTHONDONTWRITEBYTECODE=1 python3 scripts/wind/backfill_en_names.py --headlines
```
Expected: dry-run 列出实际待改项；写入只改英文复盘。格数含代码降级，不全部称为翻译。
- [ ] **Step 2: 验证第二次 0 diff 和三项检查**
```bash
PYTHONDONTWRITEBYTECODE=1 python3 scripts/wind/backfill_en_names.py --dry-run --headlines
node scripts/check-content-quality.mjs --json --non-blocking && node scripts/check-i18n-leaks.mjs --list
node scripts/check-sector-names.mjs --strict && git diff --check && git diff -- src/content/invest
```
Expected: `可改 0 个单元格，涉及 0/[0-9]+ 个文件`且无要闻替换行；`en-recap-chinese=ok`、i18n `0 个，共 0 处`、strict 通过。
- [ ] **Step 3: 审查并提交**
```bash
git add src/content/invest/market-recap-*.en.mdx && git commit -m "fix(content): clean generated English recap translations"
```
Expected: 不含领涨股批量省略、baseline 或 workflow 改动。

### Task 4: 全量门禁并关闭新自动内容窗口
- [ ] **Step 1: 全量验证**
```bash
PYTHONDONTWRITEBYTECODE=1 python3 scripts/wind/test_fetcher.py && PYTHONDONTWRITEBYTECODE=1 python3 scripts/wind/test_quality.py
npm test && npm run gate
git status --short && git diff --check
```
Expected: 全退出 0，无未审查 tracked diff，不靠降级检查取得绿色。
- [ ] **Step 2: 再取最新 main 并复核**
```bash
git fetch origin main && git rebase origin/main
PYTHONDONTWRITEBYTECODE=1 python3 scripts/wind/backfill_en_names.py --dry-run --headlines
node scripts/check-content-quality.mjs --json --non-blocking && node scripts/check-i18n-leaks.mjs --list && node scripts/check-sector-names.mjs --strict
```
Expected: 全为 0；若新内容非零，重复 Task 3、提交 `fix(content): clean latest English recaps` 并重跑门禁；新板块无批准译名时停止。

### Task 5: 服务器只读核对、备份、暂存、原子替换与回滚
**Files:** 本地四文件及离线 fixture；服务器 `/opt/wind-recap` 同名四文件。
- [ ] **Step 1: 只读核对哈希、权限和关键函数**
```bash
cd /Users/liuzf/Documents/Zoro_AI/zorotreeking-content-fixes
export R=root@110.40.142.199 D=/opt/wind-recap F="fetcher.py publisher.py backfill_en_names.py finance_names.py"
export TS=$(date -u +%Y%m%dT%H%M%SZ)
export FIX=/tmp/english-recap-$TS.py
shasum -a 256 scripts/wind/fetcher.py scripts/wind/publisher.py scripts/wind/backfill_en_names.py scripts/wind/finance_names.py
ssh "$R" "cd '$D' && sha256sum $F && stat -c '%a %U %G %n' $F"
ssh "$R" python3 - <<'PY'
from pathlib import Path
r = Path('/opt/wind-recap')
for f in ('fetcher.py', 'publisher.py', 'backfill_en_names.py', 'finance_names.py'):
    s = (r/f).read_text(encoding='utf-8'); compile(s, f, 'exec')
    if f == 'fetcher.py': en = s.split('def build_report_en', 1)[1]; checks = ("_en_name(h['name'])" in en, 'Headlines come from Chinese financial feeds' in en)
    elif f == 'publisher.py': checks = ('fix_markdown(en_mdx)' in s,)
    elif f == 'backfill_en_names.py': checks = ('def fix_headlines(' in s,)
    else: checks = tuple(f'"{k}"' in s for k in ('其它行业', '发电设备', '摩托车'))
    print(f, checks)
PY
```
Expected: 记录真实版本且不读 `.env`。若四哈希均已一致，只执行 `scp tests/fixtures/english-recap-offline.py "$R:$FIX"`、`ssh "$R" "PYTHONDONTWRITEBYTECODE=1 python3 '$FIX' '$D'"` 和 Step 4 的哈希比较，再删除 `$FIX`；不得重复覆盖，也不执行 Step 2/4 的备份与替换。
- [ ] **Step 2: 创建不可覆盖备份和回滚脚本**
```bash
export B=/opt/wind-recap-backups/$TS S=$D/.stage-$TS
ssh "$R" "set -eu; mkdir -p /opt/wind-recap-backups; mkdir '$B' '$S'; cd '$D'; cp -a $F '$B'/; stat -c '%a %U %G %n' $F > '$B'/permissions.txt; sha256sum $F > '$B'/SHA256SUMS"
ssh "$R" "cat > '$B'/ROLLBACK.sh && chmod 700 '$B'/ROLLBACK.sh" <<'SH'
#!/bin/sh
set -eu
B=$(dirname "$0"); D=/opt/wind-recap; S="$D/.rollback-$(basename "$B")"
if ps -C python3 -o args= | awk '$2 ~ /(^|\/)run_now\.py$/ {f=1} END{exit !f}'; then exit 1; fi
test "$(readlink -f "$D")" = "/opt/wind-recap"
test "$(readlink -f "$S")" = "$S"
mkdir "$S"
for f in fetcher.py publisher.py backfill_en_names.py finance_names.py; do cp -a "$B/$f" "$S/$f" && mv -f "$S/$f" "$D/$f"; done
rmdir "$S"
SH
```
Expected: 备份含原文件、权限、哈希和可执行回滚脚本；目录碰撞即失败，不覆盖、不复制 `.env`。
- [ ] **Step 3: 暂存上传、编译和离线 fixture**
```bash
scp scripts/wind/{fetcher.py,publisher.py,backfill_en_names.py,finance_names.py} "$R:$S/"
scp tests/fixtures/english-recap-offline.py "$R:$FIX"
ssh "$R" python3 - "$S" <<'PY'
from pathlib import Path
import sys
for f in ('fetcher.py', 'publisher.py', 'backfill_en_names.py', 'finance_names.py'):
    p = Path(sys.argv[1])/f; compile(p.read_text(encoding='utf-8'), f, 'exec'); print('compile OK', f)
PY
ssh "$R" "PYTHONDONTWRITEBYTECODE=1 python3 '$FIX' '$S'"
```
Expected: 编译 OK；fixture `ok:true, first:1, second:0`，领涨股中文名保留；仅 `prefetched`，不联网、不发布、不读密钥。
- [ ] **Step 4: 无生成进程时原子替换并复验**
```bash
ssh "$R" 'if ps -C python3 -o args= | awk '\''$2 ~ /(^|\/)run_now\.py$/ {f=1} END{exit !f}'\''; then echo "run_now active" >&2; exit 1; fi'
ssh "$R" B="$B" S="$S" D="$D" sh -s <<'SH'
set -eu
test "$(readlink -f "$D")" = "/opt/wind-recap"
test "$(readlink -f "$S")" = "$S"
for f in fetcher.py publisher.py backfill_en_names.py finance_names.py; do chmod --reference="$B/$f" "$S/$f" && chown --reference="$B/$f" "$S/$f" && mv -f "$S/$f" "$D/$f"; done
rmdir "$S"
SH
ssh "$R" "PYTHONDONTWRITEBYTECODE=1 python3 '$FIX' '$D'"
for f in $F; do test "$(shasum -a 256 scripts/wind/$f | awk '{print $1}')" = "$(ssh "$R" "sha256sum '$D/$f'" | awk '{print $1}')" || exit 1; done
ssh "$R" "test \"\$(readlink -f '$FIX')\" = '/tmp/english-recap-$TS.py' && rm -- '$FIX'"
```
Expected: 有 `run_now.py` 则拒绝且不杀进程；同文件系统 rename 保留权限，fixture 再 PASS、四哈希一致。失败则停止 push，执行 `ssh "$R" "$B/ROLLBACK.sh"` 和 `ssh "$R" "cd '$D' && sha256sum -c '$B/SHA256SUMS'"`，恢复哈希后才继续。

### Task 6: 推送 main 并等待下一期自动日报验收
- [ ] **Step 1: 审查推送并等待自然提交**
```bash
git log --oneline origin/main..HEAD
git fetch origin main && git rebase origin/main && git push origin HEAD:main
# main 已包含本任务后，仅等待自然发生的自动提交：
git fetch origin main && git log origin/main --format='%H %ad %s' --date=iso-strict --grep='^auto: market recap'
```
Expected: 不含 `chou` 或无关英文页；使用同步后的下一自动提交，不手动 run/workflow 伪造验收。
- [ ] **Step 2: 验证下一期 deploy 0 diff**

先在最新自动提交上直接证明回填幂等，再用公开 Checks 验证部署，不依赖已失效的 `gh` 凭证：

```bash
git fetch origin main && git rebase origin/main
export AUTO_SHA=$(git log origin/main -1 --format='%H' --grep='^auto: market recap')
PYTHONDONTWRITEBYTECODE=1 python3 scripts/wind/backfill_en_names.py --dry-run --headlines | tee /tmp/english-recap-next-auto-dry-run.log
python3 - <<'PY'
from pathlib import Path
s = Path('/tmp/english-recap-next-auto-dry-run.log').read_text(encoding='utf-8')
assert '可改 0 个单元格，涉及 0/' in s and '今日要闻改为指向中文版' not in s
print('PASS: latest automatic content needs no repair')
PY
AUTO_SHA="$AUTO_SHA" node --input-type=module - <<'NODE'
import assert from 'node:assert/strict';
const sha = process.env.AUTO_SHA;
const checksUrl = `https://github.com/lzf00/zorotreeking/commit/${sha}/checks`;
const get = async (url) => {
  const response = await fetch(url, { headers: { 'user-agent': 'english-recap-public-checks' } });
  assert.equal(response.status, 200, url);
  return response.text();
};
const checks = await get(checksUrl);
const runId = checks.match(/href="\/lzf00\/zorotreeking\/actions\/runs\/(\d+)"[^>]*>\s*<span>Build &amp; Deploy<\/span>/)?.[1];
assert.ok(runId, 'public checks must identify Build & Deploy');
const actionUrl = `https://github.com/lzf00/zorotreeking/actions/runs/${runId}`;
let status = 'Unknown';
for (let attempt = 0; attempt < 60; attempt += 1) {
  const html = await get(actionUrl);
  status = html.match(/<span class="h4 color-fg-default">([^<]+)<\/span>/)?.[1]?.trim() ?? 'Unknown';
  if (!['In progress', 'Waiting', 'Queued', 'Pending', 'Unknown'].includes(status)) break;
  await new Promise((resolve) => setTimeout(resolve, 30_000));
}
assert.equal(status, 'Success', `${actionUrl} ended as ${status}`);
const finalChecks = await get(checksUrl);
assert.ok(!finalChecks.includes('已在构建前回填'), 'deploy must not emit the repair warning');
console.log(JSON.stringify({ sha, runId, status, repairDiff: 0 }));
NODE
```
Expected: 最新提交 dry-run 为 0 格、0 要闻段，公开 Action 为 Success，公开 Checks 无“已在构建前回填”。若该 Action 被更新提交取消，记录取消状态并改验包含同一修复的下一成功自动提交，不把 Cancelled 当 Failure。
- [ ] **Step 3: 生产只读复核**
```bash
python3 - <<'PY'
from urllib.request import urlopen
with urlopen('https://www.zorotreeking.online/en/invest/market-recap-2026-12-24/', timeout=30) as r: html = r.read().decode()
for s in ('Development Zones', 'Other Industries', 'Headlines come from Chinese financial feeds', '高新发展', '田中精机'): assert s in html, s
print('PASS: production translations, headline pointer, Chinese lead_stock policy')
PY
node scripts/check-sector-names.mjs --strict
```
Expected: 生产复盘板块英文、要闻指针和领涨股中文策略正确；`/en/invest/` 与 strict 快照一致。当前清零、下一期 0 diff 和生产复核都通过才报告完成。
