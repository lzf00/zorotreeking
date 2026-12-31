# 已知欠账（Known Debt）

本页是债务状态的事实源，不再按轮次重复记录完成过程。**活跃表只收 `open` / `blocked` / `wontfix`**；
`closed` 单独归档，关闭依据与防回流守卫一并保留。轮次历史与方案取舍见
[architecture.md](./architecture.md)，当前操作步骤见 [operations.md](./operations.md)。

最近整理：2026-12-31。动态数字由 `scripts/sync-known-debt.mjs` 与 `tests/known-debt.test.ts` 对账；
标注“最后证据”的外部状态没有在本次文档任务中复测，不能读成今日实测。

## 1. 活跃债务

| # | 状态 | 债务与最后证据 | 影响 / 边界 | 下一步与检查 |
|---|---|---|---|---|
| 2 | **open** | 历史日报缺摘要：**38 期 / 205 条**（10 期整期全空，28 期部分缺） | 页面如实提示缺摘要；空正文不得拿标题让 LLM 补编，历史 feed 也不能按日期重抓 | 只回填有英文正文可依据的条目：`node scripts/check-digest-placeholders.mjs --all`；apply 规则见 operations |
| 7 | **open** | `/api/market/*` 源服务冷计算曾实测约 3.5 秒；nginx 30 秒短路缓存不等于源 TTL/持久缓存已调整 | 首次或缓存miss时行情慢；不能用已完成的 nginx 加固误关本源服务项 | 服务端决定是否延长 TTL/持久化；用冷/热两次请求和 `npm run check:api-freshness` 复核 |
| 8 | **open** | Lighthouse CI 历史统计为近 20 次 3 失败 / 17 跳过（第 249 轮）；跳过含上游失败导致 `due=false` | 桌面性能信号可能缺席；移动端与自建 vitals 只提供部分补偿 | 重新统计并区分 skip、基础设施失败和真实预算失败：`gh run list --workflow="Lighthouse CI"` |
| 9 | **wontfix** | 相册灯箱首开曾测 576 ms、后续 16 ms；归因于无 GPU headless 首帧光栅化，主线程 idle 88% | 没有证据证明是产品侧主线程回归，不为单次 headless 数字改产品 | 仅在真实用户指标恶化时重开评估：`npm run perf:inp` |
| 10 | **wontfix** | 外链体检存在反爬覆盖边界；历史记录为 1043 条无法由非浏览器请求确认，x.com/知乎/小红书/arxiv/eastmoney 等会回 403/429 | 403/429 不等于死链；报告只覆盖能访问的部分 | 维持“自动报告 + 人工/浏览器复核”：`npm run check:external-links` |
| 12 | **wontfix** | 2026-11-19、11-20 两天 AI/投资日报永久缺失；历史抓取窗口已消失 | 两天没有日报，复盘仍在；不能拿当前内容倒填历史 | 保留 freshness 的已知断档配置：`node scripts/check-freshness.mjs`；新内容断档不得借此放行 |
| 13 | **blocked** | 线上 `/api/market/us` 服务端宏观块最后证据为 2026-11-23 的 102 天；第 249 轮因主机不可达无法复测，后续文档没有关闭证据 | 页面按时间戳与仓库快照取新，读者侧有兜底；旧接口状态与仓库快照是两条链路 | 主机与权限可用后重测 `curl https://www.zorotreeking.online/api/market/us`，再决定修服务端存储或关闭 |
| 16 | **wontfix** | 历史日报内容层仍重复；第 1212 轮记录 316 个重复 URL，单篇最高 152 次。主题/话题线页面已按 canonical URL 去重 | 旧期刊保持原始档案，不改写历史；新期已有 7 期去重与 14 天时效门槛 | 仅监控新期与页面层：`npx tsx scripts/build-ai-index.ts` 查看 `repeats`，不回填旧刊制造新版本 |
| 23 | **open** | `/en/invest/` 仍有 **1 页 / 2 个中文界面属性**：净值曲线和持仓占比图的 `aria-label`；不计入 #1 的正文基线 | 英文读屏语境混入中文；当前 non-blocking 检查会警告但不拦发布 | 将两个图表标签接入英文文案，再决定是否把界面属性检查升为硬门禁：`npm run check:i18n-leaks -- --non-blocking` |
| 24 | **blocked** | `/opt/wind-recap` 是独立服务端副本；历史多轮记录其未同步英文名回填等仓库修复，部署端仍需 repair 兜底 | 新生复盘可能反复写回旧格式；每次 `fix:recap-names` 只修当批内容，不修生成端 | 服务端维护者同步并验证生成端；日常止损用 `npm run fix:recap-names`，关闭前观察新一批自动内容 |
| 25 | **blocked** | Giscus 最后证据为 discussions API 稳定 404，疑似 App 未安装或 repo/category 配置不匹配；没有后续恢复证据 | 仅“GitHub 登录留言”受影响，本站访客留言与邮件是独立可用路径 | 用户检查 App、Discussions 分类和两个公开变量后运行 `node scripts/check-giscus.mjs` |
| 26 | **open** | `src/entrypoints/guestbook.ts` 的 `formatTs()` 仍用运行环境本地时区的 `getFullYear()` 等 | 同一留言在不同时区读者处日期/时刻不同，与站内北京时间口径不一致 | 明确展示时区后统一格式，并用两种 TZ 验证；这不是 SSR 水合问题 |
| 27 | **blocked** | 原生搜索、聊天与地图改造后，历史记录仍缺整体视觉/真机确认；自动化已有 DOM、行为和对比度证据 | 间距、深浅主题观感、窄屏以及“地图少一条线”的视觉结果不能由 DOM 断言替代 | 在真实页面做人工桌面/移动/双主题验收；没有证据前不写“视觉已验收” |
| 28 | **blocked** | Decap 真机保存与媒体上传链路未完整复测；静态 media/public 路径和 schema 守卫已存在 | 本地静态检查不能证明 GitHub 登录后的保存、上传和字段保留都成功 | 有 GitHub 凭据后做一次新增/保存/上传/回读；同时验证 tags 不丢与媒体路径 |
| 29 | **open** | no-JS 主要内容空白已修，但搜索、主题、AI 助手、相册反馈等纯脚本控件仍可能可见而不可操作 | 不运行脚本时按钮没有结果；内容本身应仍可阅读 | 逐控件决定隐藏、改真实链接或提供表单降级，并用 `npm run check:nojs` 加浏览器人工复核 |
| 30 | **wontfix** | 聊天副标题、来源名、意图徽章保留 11–11.5px；对比度已达标，但字号偏小 | 属既定视觉规格，不为凑指标单独放大；与 #27 的整体视觉确认联动 | 若视觉验收否定该规格再重开；当前不以 AA 通过冒充字号体验已验证 |
| 31 | **open** | `check:market-age` 曾以统一 7 天阈值检查月度宏观数据，发布周期天然可能产生过旧告警 | 月度宏观与日频行情混用阈值会制造周期性噪声 | 决定宏观独立阈值/参考期口径：`npm run check:market-age` |
| 32 | **wontfix** | 市场一致预期没有持续可靠的数据源；超过 45 天的预期已整体作废，不继续展示旧预期 | 功能缺口被诚实降级为“暂缺”，不是当前数据错误 | 只有接入真实可刷新来源才恢复；不要把 BLS 实际值或前值改名成一致预期 |
| 33 | **wontfix** | 单一静态 404 首屏以中文 `lang` 输出，再由脚本按 `/en/` 路径切换；无 JS 的英文访客仍可能看到中文 | 当前选择是中英内容同页 + 客户端切换；彻底按请求语言分流需 nginx 规则 | 维持既定取舍；若未来改 nginx/error_page 或双语并列，再重新评估 |
| 34 | **wontfix** | `stripComments()` 不覆盖模板字符串/正则字面量中的所有 `//`，否定断言也只覆盖部分源码读取形态；当前记录未指出受影响现有断言 | 测试工具存在已知解析边界，不能当作完整 JS 解析器 | 遇到这类目标显式用原文或专用解析；不为假想输入扩成新框架 |

## 2. closed 归档（不得回流到活跃表）

| # | 关闭事项 | 关闭依据与防回流守卫 |
|---|---|---|
| 1 | 英文页成段中文正文 | **0 个文件 / 0 处**；英文日报“今日要闻”不再整段搬中文，`scripts/i18n-leaks-baseline.json` 与 `npm run check:i18n-leaks` 盯住。#23 的界面属性是独立项 |
| 3 | BLS 宏观快照因部署链中断而过旧 | 第 1214 轮恢复后宏观/港股/美股/ETF 快照均为 1 天；动态事实为参考期 CPI `2026-11` / 非农 `2026-11`。`Refresh US market data`、`check:market-age` 与快照校验负责防止半成品回流 |
| 4 | 美股兜底快照陈旧 | 第 137 轮起 BLS 宏观与公开行情由 Actions 刷新；后续又补 main/生产 fallback SHA、真实 loader 和 degraded/failed 状态，不能用单次 Git commit 冒充同步成功 |
| 5 | 本机 Node 低于依赖要求 | 当前 `package.json` 为 `engines.node >=22.23.4`，本次整理实测本机 `v24.24.0`；旧 22.23.2 数字不再保留为活跃债 |
| 6 | nginx 三项加固未做 | 2026-12-08 已落地 `/index.html` 301、cache-control 去重和 `/api/market/*` 30 秒缓存；brotli 于 2026-12-09 上线。现状与升级注意见 `docs/nginx-hardening.md` |
| 11 | 列表页 HTML 超过预算 | 归档、标签和 changelog 已分页/瘦身；第 249 轮记录 `/archive/` 190 KB、`/tag/auto/` 182 KB、`/changelog/` 187 KB，均在 220 KB 内。`check:weight` 防回流 |
| 14 | 相册 alt 是文件名 | 第 152 轮改为相册名、地点、月份和序号，英文使用 `altEn`；`npx tsx --test tests/photo-alt.test.ts` |
| 15 | 日报索引页越过解析预算 | 第 189 轮分页落地，48 期/页；第 247 轮实测 `/invest/digest/` 157.9 KB raw / 28.5 KB gzip。内联 CSS 是另行实测后保留的架构取舍，不重开分页债 |
| 17 | AI 板块没有多来源事件页 | 当前已有中英 `/ai/events/`、`src/data/ai-events.json` 与统一空态/availability；40 个版本化难例检查 pairwise precision/recall，hostname 不算独立求证。零事件隐藏入口，不能制造占位事件 |
| 18 | 美股判读只在构建期计算 | 第 1216 轮挪入共享 `renderMarketWatch()`，SSR 与客户端 60 秒刷新共用；`npx tsx --test tests/us-market.test.ts` |
| 19 | 未转义 LaTeX 花括号使 MDX 构建失败 | 内容转义、翻译写盘守卫和全库测试已落地：`npx tsx --test tests/mdx-content-safety.test.ts` |
| 20 | “必读”标签等于来源白名单 | 评分改为措辞主信号、来源内分位标签、本周必读同源最多 2 条；`npx tsx --test tests/ai-index.test.ts` |
| 21 | 搜索新鲜度把第 2 名误判为未索引 | 探针改用当期自身快讯标题，只要求进入前 10，旧标题排名仅警告：`npm run check:search -- --dist` |
| 22 | 美股判读没有可索引的每日页面 | 2026-12-21 已完成生产验收；真实记录驱动归档、单日页和 sitemap，无证据历史日期不补建。`node scripts/smoke-weekly-watch.mjs --base=https://www.zorotreeking.online --refresh` |

### 已关闭的历史待办，不再另设债条

- 内联 CSS 全局外置、路线页样式外置：均已实测并作出决定；路线页外置方案已回滚，不能拿旧的“白名单清空”段落重新宣称完成。
- `Lighthouse Mobile`、全站审计和 a11y 的纯 cron 接管：已有部署后触发与戳记/手动兜底，不再保留“尚未接管”待办。
- 实例续费、DNS 委派恢复、`/api/feedback` 422、早期权限图导致日报停更：属于已关闭事故，时间线只留 architecture。
- `site-knowledge.json` 构建时间戳、分页、搜索页、React 岛清理、字体子集化、过期派生图安全清理：已有实现与守卫，不再逐轮复制“仍待做”。

## 3. 状态与维护规则

- **open**：问题仍存在，下一步可直接执行；每次复核更新证据日期，不把旧数字写成今日实测。
- **blocked**：真实事项未关闭，但依赖服务器、凭据、上游或人工视觉验收；阻塞解除后先复测再关闭。
- **wontfix**：接受限制、保留历史或等待明确触发条件；它不是 closed，也不是下轮默认待办。
- **closed**：只有完成证据和防回流守卫才可进入归档；若真实回归，应显式 reopen，而不是复制一个新编号。

动态防线的当前分工：

| 防线 | 手段 | 什么时候跑 |
|---|---|---|
| 英文正文中文残留不再变多 | `scripts/i18n-leaks-baseline.json` + `check-i18n-leaks.mjs` | 门禁 + 每周巡检 |
| 最近日报不出现摘要失败占位符 | `check-digest-placeholders.mjs --days=7` | 门禁 |
| 快照过旧被发现 | `check-market-data-age.mjs` / `check-api-freshness.mjs` | 每周或人工严格巡检，不与代码发布失败混用 |
| 内容或部署停更被发现 | `check-freshness.mjs` / `check-deploy-freshness.mjs` | 日报收尾 + freshness watch |
| 搜索索引不新或命中死链 | `check-search.mjs` | 门禁使用 `--dist`，线上另有巡检 |

## 4. 历史上下文

第 156–260 轮及第 1207–1216 轮的完成过程已与 architecture 的同轮次条目合并；本页不再保存第二份
逐轮流水账。迁移映射、路线页 CSS 矛盾段落的取舍、近期事故与验收证据见
[architecture.md 的“运维事实源收敛与近期历史”](./architecture.md#运维事实源收敛与近期历史2026-12-31)。
