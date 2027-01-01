# 运维速查（当前状态，不是历史）

> 本页只保留**当前工作流、门禁、runbook 和待决策**。轮次过程、事故时间线和方案取舍见
> [architecture.md](./architecture.md)；活跃与已关闭债务见 [known-debt.md](./known-debt.md)。
> `tests/operations-doc.test.ts` 会把本页与工作流、cron 和 `package.json` 的 gate 对账。

## 1. 当前工作流

时间均为**北京时间**；cron 是配置值，不是承诺落地时刻。本仓库的 GitHub `schedule` 实测普遍延迟
**5–7.5 小时**，也曾整天不触发，因此日报、部署后触发和新鲜度检查要一起看，不能只看 cron。

| 工作流 | 当前触发 | 职责 | 失败时先看 |
|---|---|---|---|
| `Daily digest` | 每天 **02:17、05:47**；手动 | 抓源与摘要、提交日报、重建 AI 索引、增量翻译与 embeddings；有提交时调用部署 | run 的 step summary、`digest-diagnostics` artifact、`Digest source probe` |
| `Content freshness watch` | 每天 **04:23**；`Daily digest` 完成后；手动 | 检查内容新鲜度、线上版本新鲜度，并同步内容停更与站点健康 issue | issue 正文、run summary 中内容与部署两段结果 |
| `Build & Deploy` | main push；工作日 **15:30**；手动；`workflow_call` | 门禁、构建、版本化发布、线上验收、失败回滚、内容/数据自愈 | 公开 annotations、`ci/failed-step`、step summary、`deploy-meta.json` |
| `Lighthouse CI` | 部署成功后按改动范围；每天 **03:00**；手动 | 15 个 URL × 5 次的桌面性能与质量预算；内容-only 部署可跳过 | `perf/audit-target` / `perf/audited` 和逐 URL commit status |
| `Lighthouse Mobile` | 周一 **10:00**；部署后按 7 天戳记；手动 | 移动端 Lighthouse 周检 | 公开断言注解、`lighthouse-mobile-reports` artifact |
| `Accessibility & hydration audit` | 周二 **04:30**；部署后按 7 天戳记；手动 | 本地 dist 全站浅/深主题 axe、60 页窄屏抽查与岛水合 | `a11y-report` artifact 与 run summary |
| `Dead link check` | 周一 **09:00**；手动 | 全站外链报告；手动可选择 dry-run 或摘链并提交 | run summary、`deadlink-report` artifact |
| `Weekly roundup` | 周日 **09:00**；手动 | 从本周真实日报与评分证据生成周报，重建索引；有提交时调用部署 | run summary、生成文件与索引是否同提交 |
| `Full-site audit` | 周四 **09:00**；部署后按 7 天完成戳；手动 | 线上全站 URL、搜索、INP、外链、内容新鲜度、抽样 a11y 与健康记录 | `site-audit-report` artifact、step summary；完成戳不等于零问题 |
| `Bulk backfill (history meta + bulk translate)` | 仅手动 | 分批回填历史 meta、翻译和 embeddings | 各批提交与 run summary；不要把批量任务塞进日常日报 |
| `Refresh US market data` | 每天 **06:20**（UTC 22:20）；手动 | 刷新 BLS 宏观与公开行情，校验快照，按 main SHA 补偿同步生产 fallback | summary 的 `refresh_status`、main/production SHA、真实 loader 验收 |
| `Digest source probe` | 探针脚本或本工作流 push；手动 | 在 runner 逐源探测并真跑一次日报，把报告发布到 `diag/digest-probe` 分支 | `reports/digest-probe.json`、run summary；不生成正式内容、不部署 |

### 当前链路约定

- `Daily digest`、`Weekly roundup`、`Bulk backfill (history meta + bulk translate)` 通过 `workflow_call`
  调用 `Build & Deploy`；调用方权限必须覆盖被调用方声明的权限。
- 日报与周报的提交清单必须同时包含变化后的 `ai-index.json`、`ai-archive.json` 和 `ai-events.json`，
  不能只提交 MDX 让部署在索引新鲜度检查上失败。
- `Refresh US market data` 的 `committed` 只描述 Git 事件。即使本轮无新 commit，也要比较 main 与生产
  fallback SHA 并做读回/loader 验收；上游失败保留旧好快照，`degraded`/`failed` 不得显示为完整成功。
- `Full-site audit` 区分 attempted/completed。达到覆盖范围才写完成戳；报告与未投递 payload 优先走
  artifact，不能用“跑过”冒充“通过”。

## 2. 门禁（本地 `npm run gate`）

先跑源码与内容检查，再构建 dist，最后检查构建产物和真实浏览器行为。下表与当前 `package.json`
的顺序一致；页数、测试数和耗时会随内容变化，不在这里写死。

| 步骤 | 查什么 |
|---|---|
| `check:workflows` | 工作流语法、权限图、cron 覆盖与触发兜底 |
| `validate:etf` | ETF 快照的份额、量能、方向与结构自洽 |
| `check:dates` | 内容日期、文件名和 frontmatter 一致 |
| `check:digest-quality` | 最近窗口内日报不得出现摘要失败占位符 |
| `check:content-quality -- --non-blocking` | 内容质量照查并警告，但不拿外部生成端的内容状态阻断代码发布 |
| `check` | Astro/TypeScript 与模板提示不得新增 |
| `npm test` | 单元、契约与文档事实测试；`pretest` 先同步 known-debt 动态数字并生成真实中英译文 registry |
| `build` | 先生成真实中英 `translationKey` registry（`scripts/build-translation-registry.ts`），再生成完整静态站与 Pagefind 索引 |
| `check:weight` | HTML、内联 CSS、gzip、标签数与登记基线 |
| `check:weight:runtime` | 手机视口真实资源重量不得超基线预算 |
| `check:home-featured` | 首页首屏精选必须来自人写内容 |
| `check:auto-disclosure` | 自动内容声明与 JSON-LD contributor |
| `check:translation-notice` | 英文机翻声明、原文链接与 `translationOfWork` |
| `check:images` | 图片体积、格式与实际下载分支 |
| `check:links` | 站内链接、锚点和大小写 |
| `check:orphans` | 可索引页面不得零入链；错误页、后台和跳转桩按规则排除 |
| `check:script-index` | 每个脚本必须已接线或登记在本页手动工具表 |
| `check:sectors` | 板块名与中英映射 |
| `check:og` | 分享图存在、URL 与尺寸正确 |
| `check:ssr-clock` | SSR 不写入随环境变化的时钟文案 |
| `check:hydration` | 岛在浏览器中实际水合且无未捕获异常 |
| `check:hydration-drift` | 跨时钟、时区和语言环境不得引入 pageerror |
| `check:degraded` | `/api/**` 失败时关键模板仍可读且不白屏 |
| `check:nojs` | 地图、留言、Giscus 等 no-JS 区域有说明，路书内容不被隐藏 |
| `check:search:dist` | Pagefind 新鲜度、相关性、命中目标有效 |
| `check:a11y:fast` | 代表模板双主题 axe 与浮层键盘契约 |
| `check:interactions` | 搜索、灯箱、反馈、主题、行情降级和 SSR 等交互 |
| `check:focus` | 真 Tab 的焦点移动与可见焦点环，明暗主题都测 |
| `check:text-zoom` | 200% 文字缩放不得横向溢出 |
| `check:legible` | 移动端可读文字比例不低于登记基线 |
| `check:runtime -- --vitals --cls=0.12 --lcp=8000` | 代表页真实 Chromium 的 pageerror、控制台、同源 4xx、CLS/LCP |
| `check:font-fallback` | 自托管字体与系统回退的度量匹配 |
| `check:feeds` | RSS/JSON Feed 结构与条数 |
| `check:i18n-leaks -- --non-blocking` | 英文内容中文残留照常报告；存量基线与新增界面问题分开看 |
| `check:lang-switch` | 中英对端存在、互链且 `<html lang>` 与路径一致 |
| `check:seo` | canonical、单一 h1、JSON-LD、hreflang、sitemap 与 lastmod |
| `check:admin` | Decap 配置 schema、字段和媒体路径 |

### 故意不在门禁里的检查

`check:deps`、`check:server`、`check:freshness`、`check:deploy-freshness`、`check:search`（默认打线上）、
`a11y:audit`（全站）、`check:a11y:sample`、`check:perf`、`check:market-age`、
`check:api-freshness`、`check:external-links`。它们由部署后工作流、周巡检或人工严格巡检覆盖；
“不在本地 gate”不等于“没有负责人”。

内容质量与 i18n 的 `--non-blocking` 只降低退出码严格度，不删除报告。手动需要硬失败时，直接运行
`npm run check:content-quality` 或 `npm run check:i18n-leaks`，不要附加该开关。

## 3. Runbook

### 3.1 日报缺失、摘要失败或线上没更新

```bash
# 仓库内容与线上版本是否一起前进
npm run check:freshness
npm run check:deploy-freshness

# 本机补跑日常日报；both 可换 ai / invest
npx tsx scripts/digest-fetch.ts both

# 需要线上 runner 的逐源证据时，手动 dispatch Digest source probe
# 报告在 diag/digest-probe 分支的 reports/digest-probe.json
```

1. 先看 `Daily digest` 的 LLM preflight、fetcher summary 与 `digest-diagnostics`，区分源失败、摘要失败、
   翻译失败和提交失败。
2. 内容已进 main 但线上未更新，看 `Build & Deploy`，不要重复抓源。
3. 定时未落地可手动 dispatch `Daily digest`；备用 cron 要求幂等，若重复调用 LLM，应检查
   `digest-fetch` 的 plan/writer 接线，不要把重复调用当成正常行为。
4. 历史摘要只允许依据已有英文正文回填，空正文不得让模型补编：

```bash
npm run backfill:digest-summaries                 # dry-run
npm run backfill:digest-summaries -- --apply     # 真写
```

### 3.2 发布失败、回滚与线上验收

```bash
node scripts/verify-api-surface.mjs --base=https://www.zorotreeking.online
node scripts/check-api-freshness.mjs                  # 观测，过旧只警告
node scripts/check-api-freshness.mjs --strict         # 人工严格巡检
curl -s https://www.zorotreeking.online/deploy-meta.json
node scripts/check-prod-urls.mjs --limit=50
```

- 非 200、非 JSON、缺契约字段、鉴权异常和请求失败是硬失败；HTTP 200 且字段齐但 `ok:false`
  是上游软降级，不单独否决整站发布。
- 硬失败可按既有策略重试，软降级不反复打上游；最终硬失败仍应回滚。
- 发布结果以 Action 最终状态、生产 `deploy-meta.json` 和真实页面/API 交叉验收为准；`gh run watch`
  因限流退出不等于 Action 失败。
- release 保留当前/前序与少量近邻；不要为了清磁盘删除 `current` 或 `previous`。

### 3.3 后端同步与 drift

`ops/ai-agent/deepseek_chat_app.py` 是当前仓库权威副本，上线走既有同步安全网：

```bash
npm run sync:server-api                 # 比对、备份、上传、编译、重启、探针，失败回滚
npm run sync:server-api -- --check      # 0 一致 / 1 漂移 / 2 无法读取
npm run sync:server-api -- --dry-run
npm run sync:server-api -- --force
```

部署中的 backend drift 是警告而非站点发布硬门禁。漂移必须留证据；不要用前端构建成功替代后端
编译、进程 active、接口契约和真实 loader 验收。

### 3.4 站点不可达

```bash
node scripts/diag-prod.mjs
node scripts/check-site-health.mjs
node scripts/publish-site-health-issue.mjs --dry-run

# 分层手工复核
whois zorotreeking.online
dig +short CNAME www.zorotreeking.online
dig +short www.zorotreeking.online
curl -s -o /dev/null -m 20 -w '%{http_code}\n' https://www.zorotreeking.online/
```

按 DNS → TCP → TLS → HTTP 定位。`000` 不是根因；域名停放 NS、源站 IP、实例状态和证书要分别判断。
恢复后运行：

```bash
node scripts/diag-prod.mjs
node scripts/check-prod-urls.mjs --limit=50
curl -s https://www.zorotreeking.online/deploy-meta.json
node scripts/verify-api-surface.mjs --base=https://www.zorotreeking.online
```

### 3.5 页面重量、字体与派生图

```bash
npm run report:weight                              # 报表
npm run check:weight:runtime                       # 预算闸门
npm run check:weight:runtime -- --update-budget    # 复核后重登记
python3 scripts/subset-fonts.py --check
python3 scripts/subset-fonts.py                    # 确实需要重裁时
```

`report:weight` 与 `check:weight` 不是同一口径：前者看浏览器真实资源，后者看 dist 的 HTML/内联 CSS。
本地 `/api/**` 404 不纳入真实页面重量。重下载完整字体后必须重新裁剪并校验覆盖清单。

```bash
npm run clean:derived -- --stale
npm run clean:derived -- --stale --write
npm run clean:derived -- --stale --write --include-tracked
```

只有原图已不存在且没有 manifest/页面引用的派生图才算过期。默认只列清单；`--include-tracked`
会修改已跟踪文件，必须先审清单。

### 3.6 跳转、后台媒体与外链

`public/_redirects` 只被支持该格式的平台读取，默认 rsync + nginx 不读。当前真正生效的是
`src/pages/photography/index.astro` 与中英对应桩页的 **meta refresh**；改跳转必须同步两处并由 `tests/redirects.test.ts`
验证。若需要真 301，在 nginx 同时配置 `/photography` 与 `/en/photography`，桩页保留作其他环境兜底。

Decap 的 `media_folder` 是仓库相对路径（如 `public/uploads`），`public_folder` 才是站点路径
（如 `/uploads`）。二者必须指向同一棵子树，落地目录必须存在。

```bash
npm run check:external-links -- --hosts arxiv.org,openai.com
npm run check:external-links -- --limit 300
# 确认死链后，在 scripts/external-links-baseline.json 写明原因和日期
```

`Dead link check` 手动 `delink=dry-run` 只预览；`apply` 会改内容并提交。反爬 403/429 不应直接判死链。

### 3.7 手动工具与服务端副本索引

| 脚本 | 何时使用 |
|---|---|
| `scripts/measure-font-metrics.mjs` | 更换字体或调整 `size-adjust` 时量字体度量 |
| `scripts/render-ali-loop-film.py` | 手工生成阿里大环线配图/胶片效果 |
| `scripts/smoke-weekly-watch.mjs` | 周报、每日判读归档和 60 秒动态判读的 Chromium 验收 |
| `scripts/verify-ai-workspace.mjs` | AI 工作台三宽度、双主题、检索、已读收藏、no-JS、键盘与截图验收 |
| `scripts/wind/run_now.py` | 服务端手动触发收盘流程，优先 `--dry-run` |
| `scripts/wind/run_open.py` | 服务端开盘抓数与推送，不归档 |
| `scripts/wind/test_fetcher.py` | Wind 抓取纯函数离线测试 |
| `scripts/wind/test_quality.py` | Wind 质量纯函数离线测试 |
| `scripts/wind/rebuild_broken_recaps.py` | 审慎重建有问题的历史复盘 |

服务端 `/opt/wind-recap` 是独立副本，不随仓库自动更新。出现英文复盘中文名时先运行
`npm run fix:recap-names` 恢复内容，再跟踪 known-debt 中的生成端同步项；回填不是根因修复。

本地归档验收：

```bash
npm run build
# 另一个终端启动静态预览后：
node scripts/smoke-weekly-watch.mjs --base=http://127.0.0.1:4321 --refresh
```

### 3.8 AI 工作台验收

检索索引 `public/ai/feed-index.json` 由 `npm run build:ai-index` 与完整构建确定性生成，
不包含 `generatedAt`；浏览器只在首次检索/筛选或恢复带参数的 URL 时请求 `/ai/feed-index.json`，
首屏不预加载。已读只存 canonical ID，key 为 `zoro:ai-read:v1`，最多 2000 条；收藏继续使用
`zoro:ai-bookmarks:v1`。损坏或禁用存储不阻断阅读，降级与失败状态必须保持可见说明。

```bash
npm run build
npm run preview -- --host 127.0.0.1
# 另一个终端；BASE_URL 默认可省略
BASE_URL=http://127.0.0.1:4321 node scripts/verify-ai-workspace.mjs
# 生产复核
BASE_URL=https://www.zorotreeking.online node scripts/verify-ai-workspace.mjs
```

脚本使用仓库现有 Playwright 和系统 Chrome，可用 `CHROME_PATH` 指定浏览器。
覆盖 1280/768/390、深浅主题、中英、no-JS、200% 文字缩放、搜索与组合筛选、加载更多、URL 恢复、
失败回退、动态收藏、已读持久化、移动导航与 dialog 焦点。截图和逐项 JSON 写入
`/tmp/ai-workspace-after/`，结果为 `results.json`；任一检查失败时脚本退出码为 1，不能用截图存在代替通过。

## 4. 哪里看结果

| 问题 | 当前事实源 |
|---|---|
| 代码与浏览器行为是否通过 | 提交上的 `smoke/*` 状态和 `Build & Deploy` annotations |
| 线上运行哪一版 | `https://www.zorotreeking.online/deploy-meta.json` 的 `sha` |
| 内容是否停更 | `Content freshness watch` issue、run summary 与仓库实际内容日期 |
| 站点是否可访问 | `ops/site-health` issue、`diag-prod.mjs`、线上 URL 检查 |
| 发布失败在哪一步 | `ci/failed-step`、公开 annotations、step summary；完整日志可能需要权限 |
| 性能审的是哪版、结果如何 | `perf/audit-target` / `perf/audited` 与 `lhci/url/*` commit status |
| 审计是否完整完成 | 对应 artifact 的 attempted/completed、覆盖数、run_id/run_attempt，而非只有完成戳 |
| 美股 fallback 是否一致 | `Refresh US market data` summary 的 main/production SHA 与 loader 结果 |

```bash
# 匿名 API 有额度限制，失败时改用公开运行页，不要把空响应当成无运行
curl -s "https://api.github.com/repos/lzf00/zorotreeking/actions/runs?per_page=5"
curl -s "https://api.github.com/repos/lzf00/zorotreeking/check-runs/<id>/annotations"
```

## 5. 需要人决定的事

| 事项 | 当前事实与边界 | 下一步 |
|---|---|---|
| `/api/market/*` 源服务缓存 | nginx 三项加固与 30 秒短路缓存已落地；源服务冷计算与更长 TTL/持久缓存是另一层 | 服务端决定是否调整源 TTL；不要重复列已完成的 nginx 三项 |
| `gh` / Actions 日志权限与共享出口限流 | 公开 annotations 可读，完整日志仍可能要求 admin；匿名 API 也会限流 | 如需稳定排障，由用户调整 token/权限；否则沿用公开证据链 |
| `/opt/wind-recap` 生成端副本 | 部署回填可兜底，但生成端仍可能持续写回旧格式 | 用户或服务端维护者同步生成端，详见 known-debt |
| Giscus 评论方式 | 本站留言板可独立使用；Giscus 依赖 App、Discussions 分类与公开变量 | 用户确认是否安装/配置；未复核前不宣称已恢复 |
| 宏观数据的新鲜度阈值 | 月度宏观与日频行情共用阈值会产生周期性噪声 | 决定宏观是否按发布周期单独设阈值 |
| `reports/digest-sources-*.json` 是否入库 | 当前 failure summary/artifact 与 diag 分支已能提供证据，入库会加入源站噪声 | 决定继续 artifact 化还是纳入版本库；默认不重复保存 |
| no-JS 下纯脚本按钮 | 主要内容空白已有兜底，但搜索、主题、AI 等按钮无脚本时仍可能不可操作 | 决定隐藏、降级为链接，或维持现状 |
| `/now` 等人写内容 | 自动披露不能替代真实近况 | 由作者补内容；不由自动生成流程编造 |
| 未引用但原图仍存在的派生图 | 过期派生件有安全清理判据；“原图仍在但未引用”不等于可删 | 先定义照片下架语义，再决定是否清理 |

运行环境基线以 `package.json` 为准：Node `>=22.23.4`；本次文档整理实测本机为 24.24.0。
nginx 的当前配置与 brotli 升级后重编注意事项见 [nginx-hardening.md](./nginx-hardening.md)。

## 6. 已修复的历史问题（仅索引）

完成过程不再保留在本页。日报权限、Lighthouse 触发接管、Node 版本、nginx 三项、路线页 CSS
外置后回滚、每日判读与索引修复等历史，统一见
[architecture.md 的近期迁移与事实源索引](./architecture.md#运维事实源收敛与近期历史2026-12-31)。
债条是否仍活跃只以 [known-debt.md](./known-debt.md) 的状态表为准，避免已完成事项重新变成待办。

## 7. 变更本页的规则

- 改工作流名称、触发或 cron：同步第 1 节；不要只改 workflow 注释。
- 改 `gate`：同步第 2 节的每个命令与严格度。
- 新增手动脚本：接线到 package/workflow/test，或在第 3.7 节登记。
- 完成待决策：从第 5 节移除，把决策理由写入 architecture；需要持续跟踪的限制转入 known-debt。
- 不往本页追加轮次日志、历史测试总数、页数或事故时间线。
