# 日报索引发布链实施计划

> **执行要求：** 使用 subagent-driven-development（推荐）或 executing-plans，按任务逐项实施；步骤用复选框跟踪。

**目标：** 消除日报 MDX 已入库但 AI 索引未入库造成的部署停摆，并让日报工作流以后自动保持索引新鲜。

**架构：** 保留现有“索引必须入库、测试先检查新鲜度”的契约，不把修复移到部署时悄悄生成。日报工作流在首次提交前重建索引，翻译后再次重建并随后续提交保存。

**技术栈：** TypeScript、Node test runner、GitHub Actions YAML、既有 `build-ai-index.ts`。

> **完成状态（2026-12-22 复核）：** 全部步骤完成。恢复提交 `a815dbc9a42b060b7751b1694678b8dcf763e024` 已由 Action `50811731593` 成功激活；217 期 AI 日报、3650 条索引通过新鲜度检查。周巡检提交 `7507634f293279e6fa3caa2a0a7dcc2d1778982b` 证明 900 条缓存游标前进，0 新增、0 删除，最大 `at=2026-12-21T13:48:16.005Z`。后续六项功能与修复经变基后由 `4062f7f4…` 发布。

---

## 文件边界

- 新建 `tests/daily-digest-workflow.test.ts`：只检查工作流是否两次重建索引、是否正确暂存索引。
- 修改 `.github/workflows/daily-digest.yml`：把索引生成放到两个提交点之前。
- 重新生成 `src/data/ai-index.json`、`src/data/ai-archive.json`：只由既有生成器写入，不手改。

### 任务 1：先让工作流契约测试失败

**文件：** 新建 `tests/daily-digest-workflow.test.ts`

- [x] **步骤 1：写失败测试**

```ts
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const workflow = await readFile(new URL("../.github/workflows/daily-digest.yml", import.meta.url), "utf8");

test("日报首次提交前重建并暂存 AI 索引", () => {
  const commitAt = workflow.indexOf("- name: Commit digest mdx first");
  assert.ok(commitAt > 0);
  assert.match(workflow.slice(0, commitAt), /npm run build:ai-index/);
  const commitBlock = workflow.slice(commitAt, workflow.indexOf("- name: Translate posts", commitAt));
  assert.match(commitBlock, /src\/data\/ai-index\.json/);
  assert.match(commitBlock, /src\/data\/ai-archive\.json/);
});

test("翻译后再次重建索引，后续提交也保存索引", () => {
  const followupAt = workflow.indexOf("- name: Commit embeddings.json + en translations if changed");
  assert.ok(followupAt > 0);
  const block = workflow.slice(followupAt);
  assert.match(block, /npm run build:ai-index/);
  assert.match(block, /src\/data\/ai-index\.json/);
  assert.match(block, /src\/data\/ai-archive\.json/);
});
```

- [x] **步骤 2：确认测试按预期失败**

运行：`node --import tsx --test tests/daily-digest-workflow.test.ts`
预期：FAIL，首次提交前没有 `npm run build:ai-index`。

### 任务 2：修复两个提交点

**文件：** 修改 `.github/workflows/daily-digest.yml`

- [x] **步骤 1：首次提交前增加生成步骤**

在 `Commit digest mdx first` 前加入：

```yaml
      - name: Refresh AI index before committing digests
        run: npm run build:ai-index
```

把首次提交的暂存命令改为：

```yaml
          git add src/content/ai/digest-*.mdx src/content/invest/digest-*.mdx \
                  src/data/ai-index.json src/data/ai-archive.json
```

- [x] **步骤 2：翻译后的后续提交先重建，再暂存**

在 `Commit embeddings.json + en translations if changed` 的 `run` 块开头、`git add` 前加入：

```yaml
          npm run build:ai-index
```

在现有 `git add` 列表加入：

```yaml
                  src/data/ai-index.json src/data/ai-archive.json \
```

- [x] **步骤 3：确认契约测试转绿**

运行：`node --import tsx --test tests/daily-digest-workflow.test.ts`
预期：2 pass / 0 fail。

### 任务 3：重建当前索引并回归

**文件：** 生成 `src/data/ai-index.json`、`src/data/ai-archive.json`

- [x] **步骤 1：运行既有生成器**

运行：`npm run build:ai-index`
预期：退出码 0；`ai-index.json` 的 `meta.digests` 等于磁盘 `digest-*.zh.mdx` 数量，当前为 217。

- [x] **步骤 2：跑相关测试**

运行：`node --import tsx --test tests/daily-digest-workflow.test.ts tests/ai-index.test.ts`
预期：全部通过，不再出现 `214 !== 217`。

- [x] **步骤 3：跑完整单测**

运行：`npm test`
预期：0 fail。若新内容造成独立失败，先记录并单独判断，不能删掉新鲜度测试。

- [x] **步骤 4：提交**

```bash
git add .github/workflows/daily-digest.yml tests/daily-digest-workflow.test.ts src/data/ai-index.json src/data/ai-archive.json
git commit -m "fix(ci): 日报提交时同步更新 AI 索引"
```

### 任务 4：发布并验证缓存真的解冻

- [x] **步骤 1：推送前同步自动提交并跑完整门禁**

运行：`git pull --rebase origin main && npm run gate && git push origin HEAD:main`
预期：门禁 0 fail；若 rebase 引入新日报，重新运行 `npm run build:ai-index` 和相关测试后再推。

- [x] **步骤 2：以线上版本为准验收**

轮询 `https://www.zorotreeking.online/deploy-meta.json`，直到 `sha` 是目标提交；随后检查首页和最新日报为 200。GitHub Actions 绿色但 meta 未更新时，不能宣布发布完成。

- [x] **步骤 3：观察周巡检提交**

部署成功后读取 `src/data/weekly-audit.json` 与外链缓存的最新提交；只有缓存文件出现新提交、且至少一条 `at` 晚于 2026-11-25，才能标记“缓存已解冻”。若部署成功但巡检未运行，记录原因并保持事项打开，不手工伪造缓存时间。
