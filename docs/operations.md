# 运维速查（当前状态，不是历史）

> 历史变更、踩坑过程都在 [architecture.md](./architecture.md)；这一页只回答三件事：
> **现在有什么在自动跑、红了去看哪里、哪些事需要人决定。**
> 内容由 `tests/operations-doc.test.ts` 对着仓库真实验证，改工作流忘了同步这页会红。

## 1. 自动跑的东西

时间是**北京时间**。注意：本仓库的 `schedule` 触发被 GitHub 排队，实测普遍延迟 **5–7.5 小时**
（见 architecture.md 第 96 轮），下面的"实际落地"是观测值，不是配置值。

| 工作流 | 配置时间 | 实际落地（观测） | 干什么 | 红了意味着 |
|---|---|---|---|---|
| `Daily digest` | 每天 02:17 | 05:00–08:00 | 抓外部源 → 豆包摘要 → 提交日报与市场复盘 | 内容流水线断了（多半是权限/语法 `startup_failure`） |
| `Content freshness watch` | 每天 04:23 + 日报跑完时 | 紧随日报 | 内容停更就开 issue、job 红 | 有板块停更；看 issue 正文的处理步骤 |
| `Build & Deploy` | push / 工作日 15:30 | 立即 | 门禁 → 构建 → 部署 → 线上验收 → 回滚兜底 | 发布失败，线上可能停在旧版本 |
| `Lighthouse CI` | 部署后 / 每天 03:00 | 排队 | 15 个 URL × 5 次的性能预算 | 性能预算被突破（记录用，不挡发布） |
| `Lighthouse Mobile` | 周一 10:00 | 17:00 前后 | 移动端跑分 | 移动端预算被突破 |
| `Accessibility & hydration audit` | 周二 04:30 | 10:00 前后 | 本地 dist 全站 1188 页 × 浅/深 + 60 页窄屏 + 岛水合 | 可访问性回归（模板级） |
| `Dead link check` | 周一 09:00 | 15:40 前后 | 全站外链存活 | 有外链死了（会留痕，不一定挡发布） |
| `Weekly roundup` | 周日 09:00 | 下午 | 周报 + 翻译 | 周报没产出 |
| `Full-site audit` | 周四 09:00 | 下午 | 站点整体巡检（SEO/内容/结构） | 有整体性退化 |
| `Bulk backfill (history meta + bulk translate)` | 手动 | — | 历史 meta + 批量翻译补跑 | 只在手动触发时相关 |
| `Refresh US market data` | 每天 22:20 | — | 从 BLS + 东方财富刷新美股宏观块与行情块，数字没变不提交 | 接口或解析坏了，页面会退回“陈旧”提示 |

`Build & Deploy` 也可以被 `Daily digest` / `Weekly roundup` / `Bulk backfill` 以
`workflow_call` 调用 —— 所以「内容提交也能发布」靠的是这条链，链上任何一环的权限缺口都会让
内容流水线直接 `startup_failure`（2026-11-19 就是这样静默了三天）。

## 徒步路线列表精确归组（2026-12-23）

- 栏目由 8 张同等级卡片改为 **6 张主卡 + 2 个关联入口**；只有拉萨取还当前版、绕证备用和 13 天原始版归组，其余五条路线保持独立。
- `travelGuides`、详情 URL、sitemap、首页最近更新、站点知识和地图 dataset 仍是完整 8 份。
- 目的地主卡数为全部 6 / 拉萨 1 / 兰州 2 / 成都 3；关联数为 2 / 2 / 0 / 0。
- 本地 dist 的首页、sitemap 和 8 个详情共 10 个非目标产物与基线逐字节一致；桌面、390px、三个真实 Tab + 焦点像素 + Enter 和 no-JS 8/8 点击均通过。
- 完整 gate exit 0：1287/1287 测试、1493 页构建；运行时抽查 21 页均无 JS/控制台错误。自动英文复盘仍有非阻断翻译告警，不属于本次路线范围。
- 当日自动复盘新增的 `Θ√❄` 已登记为系统字体回退；四份字体码点与二进制不变，仅更新生成清单。
- 绕证正文/执行表冲突与 G317 摘要漏“小金”属于另立内容修正任务，本次未隐式改写。

## AI 学习板块：构建期索引 + 跨期去重（第 1212 轮）

参考 AIHOT（`github.com/KKKKhazix/AIHOT`）的架构：worker 产出「公开读取层」，页面只读
已经算好的结果、不调模型。我们没有数据库和 worker，等价物是**构建期脚本 + 一份 JSON**。

| 位置 | 作用 |
|---|---|
| `scripts/lib/ai-topics.ts` | 9 个主题的关键词与两轴评分（严谨度 / 实用性）+ 3 条学习路径配置 |
| `scripts/build-ai-index.ts` | 扫 `src/content/ai/*.zh.mdx`（217 期 / 3650 条，2026-12-21 实测）→ `src/data/ai-index.json`（约 23 KB）与 `src/data/ai-archive.json` |
| `src/components/AiLearningPanel.astro` | 学习路径 / 主题矩阵 / 本周必读，zh 与 en 共用一份，靠 `lang` 切换文案 |
| `scripts/lib/digest-freshness.ts` | 跨期去重（最近 7 期已用 URL）+ 时效门槛（14 天） |

重新生成索引：

```bash
npm run build:ai-index     # 已挂在 npm run build 里，正常构建不用手动跑
```

数据口径：

- **主题**：`classifyTopic()` 按关键词命中数归到 9 个主题之一，一个都没命中归「产业与产品」；
  主题数刻意控制在 9，多了等于没有主题。
- **近期必读**：优先最近 7 期；若其中必读候选不足 3 个来源，扩至 14 期，避免稀疏周只剩 arxiv/qbitai。
  按 URL 去重后分数最高的 6 条，**同源最多 2 条**（第 1216 轮：
  以前直接取前 6，实测 6/6 全是 arxiv）。分数是规则算的（以研究性/工程性措辞为主，
  来源分级只做有限偏移），不是模型打分 —— 页面上也这么写，读者可以点原文核对。
- **必读/值得读标签**：不再用写死的 70/55，改成**每个来源内部的前 10% / 前 40%**
  （`scoreThresholds()` + `sourceCuts()`）。旧口径下 arxiv 1049/1049 全是"必读"、
  qbitai 0/610，标签等于来源白名单；现在媒体源也有自己的必读，跨来源的绝对优劣看
  `score` 数字。少于 20 条的来源不给必读名额（避免一篇就 100%）。
- **repeats（不渲染）**：跨期重复出现的链接，纯诊断数据。实测最高的
  `lilianweng.github.io/posts/2026-07-04-harness/` 出现了 **152 次**、anthropic
  `hard-questions` 46 次 —— 原因是博客源窗口开到 180 天、又只做当日去重。
  修复是从第 1212 轮起在 `digest-fetch.ts` 里加两道闸：
  「最近 7 期用过的 URL 不再收」（AIHOT 的 7 期规则）+「发布超过 14 天的不当今天」
  （AIHOT 是 48 小时，我们放宽到 14 天，否则低频博客源会被饿死）。
  HF Daily / arXiv 是当日榜，不做时效判断；新鲜条目不足 3 条时用"只是旧、不重复"的补齐。

### 主题页与话题线页（第 1213 轮）

| 路由 | 内容 | 数据 |
|---|---|---|
| `/ai/topic/<slug>/`（中英各 9 页） | 主题说明 + 数字（条目/跨度/必读/话题线）+ 先看这几条 + 相关话题线 + 全部条目（最近 60） | `src/data/ai-archive.json` 的 `topics` |
| `/ai/entity/<slug>/`（中英各 14 页） | 一条线（公司/模型）的时间线 + 它出现在哪些主题 | `entities` |

为什么是「话题线」而不是 AIHOT 那种「事件页」，是先量了数据才定的：

- 2066 个唯一 URL 里，被 **≥2 个不同来源**引用的：**0 个**（这份语料基本是"一稿一源"）；
- 按标题 Jaccard ≥0.6 聚类：42 簇，抽检几乎全是误聚（`Claude Opus 4.7/4.8/5` 是三次不同发布，
  `@AIGC2026` 那几篇只是同一个大会的不同演讲）；
- 真做事件归组要模型判断 `SAME_OCCURRENCE` / `SAME_STORY` + 标注评测（AIHOT 的 `group-*.md`），
  成本与风险都不小，本轮不做。

所以只做能确定性判断的那一半：`matchEntities()` 按别名在标题+摘要里找人/公司/模型，
提及数 **< 8** 的不建页（`MIN_ENTITY_MENTIONS`）。英文页面只用 `.en.mdx` 里的英文标题
（`tEn`），查不到就不显示那条 —— 不让中文标题漏到 `/en/`。

**宽屏自适应**：AI 板块的容器是 `max-w-3xl lg:max-w-5xl`，标题用 `clamp()`
（390px 时 h1 42px、1440px 时 70px），主题栅格 1 → 2（sm）→ 3 列（lg）；
实测 320–1920px 六档无横向滚动。

### 美股「今日判读」层（第 1215 轮，参考 investbuddy.io）

`/invest/us-market/` 原来只摊**事实**（点位、涨跌幅、CPI、行业排序），读者要自己数 11 个行业
的涨跌、比极差。这轮在事实之上加一层**确定性判读**：一句话结论 + 三张读数卡（市场情绪 /
板块分化 / 宏观背景），每张卡带「判断依据」折叠说明。

调研结论（动手前先摸清了参考站）：investbuddy.io 没有文章、也没有"美股观察"栏目，它是
单页实时仪表盘，内容单元就是「一句话 + 三张判读卡」，且 100% 规则生成、零 LLM、零人工 ——
**只说"是什么状态"，绝不说"为什么"**。我们照这条边界做，不跨到因果/预测。

| 项 | 口径 |
|---|---|
| 情绪档位 | 只看 11 个行业 ETF 的**中位涨跌幅**：≥ +1.0% 偏贪婪，≥ +0.3% 偏强，≥ −0.3% 中性，≥ −1.0% 偏弱，其余偏恐慌 |
| 板块分化 | 极差（最强 − 最弱）：≥ 2.5pp 分化明显，≥ 1.0pp 有分化，其余同涨同跌 |
| 宏观背景 | 复用已有的 `deriveUsMacroJudgement`（CPI / 非农 / 失业率 vs 预期与前值） |
| 数据边界 | **没有成交量数据，所以不编"资金面/流动性/相对量"** —— 参考站有逐标的量能接口，我们没有 |

实现：`src/lib/us-market-signal.ts`（纯函数，阈值集中在 `MOOD_THRESHOLDS` / `DISPERSION_THRESHOLDS`），
页面只渲染不判断；`tests/us-market-signal.test.ts` 守档位边界、样本不足强制中性、空数据不抛异常、
文案纯文本（不能漏 markdown 星号）。

已知限制：判读是**构建期**算的，页面挂载后仪表盘会拉更新数据，此时上方结论会比下面的数字旧一档
（仪表盘自己有数据陈旧提示）。要消掉这个缝，得让 `us-market-view` 的刷新回调重新算判读 —— 记入
`docs/known-debt.md` #18。

### 第 1215 轮：把审查查出的「静默错误」修掉

一次三路只读审查（AI 板块 / 路线页与重量闸门 / 仓库卫生）查出 14 条 P1。这一轮先修其中
三条会直接让读者看到错内容的，每条都补了守门测试：

| 问题 | 症状 | 修法 | 守门 |
|---|---|---|---|
| en 标题混进中文 | qbitai 的 `.en.mdx` 有 52 条直接沿用中文标题，`/en/ai/entity/nvidia/` 实测 8 条中文标题；`check:i18n-leaks` 跳过 `#` 行抓不到 | 建 `tEn` 表时加 CJK 判断，中文标题**不进表**（en 页面跳过该条） | `tests/ai-index.test.ts`：任何 `tEn` 不含中日韩字符 |
| 归档层不去重 | `/ai/entity/anthropic/` 394 行只有 102 个唯一链接（重复 74%）、`/ai/topic/opensource/` 里同一篇出现 124 次 | 归档层按 `canonicalUrl` 去重（同篇留分最高、日期最新），计数也改去重口径 | 同一主题/话题线内 URL 唯一 |
| 生成物不写时间戳 | `generatedAt: new Date()` 没有读取方，却让 1.4 MB 的入库 JSON 每次 `npm run build` 都变 dirty | 删字段（archive + index + 类型） | 断言 `meta` 里没有 `generatedAt`；`meta.digests` 必须等于磁盘上的日报文件数 |

顺手补的：

- `/ai/` 卡片在 en 下改成显示 `countEn`（有英文标题的条数），不再和列表页「共 N 条」打架；
- `AiLearningPanel` 的 en 分支先过滤无英文标题的条目，不再渲染可访问名为空的链接；
- **CI 补 3 步静态质量闸**：`deploy.yml` 里加 `check:links` / `check:weight` / `check:images`。
  审查实测 gate 有 37 步、deploy.yml 只覆盖 7 步，站内断链这类"不会抛异常、只会慢慢烂"的
  检查从来没进过 CI；`tests/gate-covers-ci.test.ts` 加反向守卫（这三步必须在 build 之后跑）。

**路线页的样式外置：做过，然后回滚了（第 1214 轮做，第 1215 轮撤）**

8 个自驾路线页把地图/路书排版（约 55 KB 源码）用 `<style is:global>` 内联进每一页，内联 CSS
顶到 **122906 B**（预算 122880 B），只能靠 `page-weight-baseline.json` 登记放行。第 1214 轮把这些
样式抽成 `src/styles/travel-guide.css` 外链，闸门数字立刻变好看（内联回落 96.7–111 KB、白名单清空）。

第 1215 轮复核实测，真实账目是反的：

| 指标 | 内联 | 外链 |
|---|---|---|
| 单页 CSS 总量 | 122 906–132 192 B | 139.1–153.6 KB（+15~26 KB raw）|
| gzip 传输 | 单请求 51 549 B | 51 549 + 8 893 B（+3~5 KiB）|
| 渲染阻塞请求 | 0 | 1 |

根因：`scripts/check-page-weight.mjs` **只统计内联 `<style>`** —— 那不是"消灭了重量"，是"把重量
挪出了秤"。连带三个次生问题：8 个模板漏挂 `TravelGuideStyles` 就整页无样式但闸门更绿；
基线清空后 `--update-baseline` 的"只登记新页面"保护失效；文档"任何页面变重都会直接红"不成立。

回滚后：`src/styles/travel-guide.css` 与 `TravelGuideStyles.astro` 删除，样式回到组件内
`<style is:global>`；白名单 8 条恢复，理由改成诚实的"内联单请求确实比外链方案小"。
**路线页内联 CSS 余量仍是 0** —— 要再加样式只能删/拆 CSS（例如 `AliGrandLoopGuide` 的
`body @scope` 一整块），不能外链、不能调预算。

**宽屏自适应**：AI 板块的容器是 `max-w-3xl lg:max-w-5xl`，标题用 `clamp()`
（390px 时 h1 42px、1440px 时 70px），主题栅格 1 → 2（sm）→ 3 列（lg）；
实测 320–1920px 六档无横向滚动。

### 美股「今日判读」层（第 1215 轮，参考 investbuddy.io）

`/invest/us-market/` 原来只摊**事实**（点位、涨跌幅、CPI、行业排序），读者要自己数 11 个行业
的涨跌、比极差。这轮在事实之上加一层**确定性判读**：一句话结论 + 三张读数卡（市场情绪 /
板块分化 / 宏观背景），每张卡带「判断依据」折叠说明。

调研结论（动手前先摸清了参考站）：investbuddy.io 没有文章、也没有"美股观察"栏目，它是
单页实时仪表盘，内容单元就是「一句话 + 三张判读卡」，且 100% 规则生成、零 LLM、零人工 ——
**只说"是什么状态"，绝不说"为什么"**。我们照这条边界做，不跨到因果/预测。

| 项 | 口径 |
|---|---|
| 情绪档位 | 只看 11 个行业 ETF 的**中位涨跌幅**：≥ +1.0% 偏贪婪，≥ +0.3% 偏强，≥ −0.3% 中性，≥ −1.0% 偏弱，其余偏恐慌 |
| 板块分化 | 极差（最强 − 最弱）：≥ 2.5pp 分化明显，≥ 1.0pp 有分化，其余同涨同跌 |
| 宏观背景 | 复用已有的 `deriveUsMacroJudgement`（CPI / 非农 / 失业率 vs 预期与前值） |
| 数据边界 | **没有成交量数据，所以不编"资金面/流动性/相对量"** —— 参考站有逐标的量能接口，我们没有 |

实现：`src/lib/us-market-signal.ts`（纯函数，阈值集中在 `MOOD_THRESHOLDS` / `DISPERSION_THRESHOLDS`），
页面只渲染不判断；`tests/us-market-signal.test.ts` 守档位边界、样本不足强制中性、空数据不抛异常、
文案纯文本（不能漏 markdown 星号）。

已知限制：判读是**构建期**算的，页面挂载后仪表盘会拉更新数据，此时上方结论会比下面的数字旧一档
（仪表盘自己有数据陈旧提示）。要消掉这个缝，得让 `us-market-view` 的刷新回调重新算判读 —— 记入
`docs/known-debt.md` #18。

### 第 1215 轮：把审查查出的「静默错误」修掉

一次三路只读审查（AI 板块 / 路线页与重量闸门 / 仓库卫生）查出 14 条 P1。这一轮先修其中
三条会直接让读者看到错内容的，每条都补了守门测试：

| 问题 | 症状 | 修法 | 守门 |
|---|---|---|---|
| en 标题混进中文 | qbitai 的 `.en.mdx` 有 52 条直接沿用中文标题，`/en/ai/entity/nvidia/` 实测 8 条中文标题；`check:i18n-leaks` 跳过 `#` 行抓不到 | 建 `tEn` 表时加 CJK 判断，中文标题**不进表**（en 页面跳过该条） | `tests/ai-index.test.ts`：任何 `tEn` 不含中日韩字符 |
| 归档层不去重 | `/ai/entity/anthropic/` 394 行只有 102 个唯一链接（重复 74%）、`/ai/topic/opensource/` 里同一篇出现 124 次 | 归档层按 `canonicalUrl` 去重（同篇留分最高、日期最新），计数也改去重口径 | 同一主题/话题线内 URL 唯一 |
| 生成物不写时间戳 | `generatedAt: new Date()` 没有读取方，却让 1.4 MB 的入库 JSON 每次 `npm run build` 都变 dirty | 删字段（archive + index + 类型） | 断言 `meta` 里没有 `generatedAt`；`meta.digests` 必须等于磁盘上的日报文件数 |

顺手补的：

- `/ai/` 卡片在 en 下改成显示 `countEn`（有英文标题的条数），不再和列表页「共 N 条」打架；
- `AiLearningPanel` 的 en 分支先过滤无英文标题的条目，不再渲染可访问名为空的链接；
- **CI 补 3 步静态质量闸**：`deploy.yml` 里加 `check:links` / `check:weight` / `check:images`。
  审查实测 gate 有 37 步、deploy.yml 只覆盖 7 步，站内断链这类"不会抛异常、只会慢慢烂"的
  检查从来没进过 CI；`tests/gate-covers-ci.test.ts` 加反向守卫（这三步必须在 build 之后跑）。

**路线页的样式外置（第 1214 轮，已解决天花板问题）**：8 个自驾路线页原来把地图/路书排版
（约 55 KB 源码、26 KB 压缩后）用 `<style is:global>` 内联进每一页，内联 CSS 顶到
**122906 B**（预算 122880 B），上轮只能靠 `page-weight-baseline.json` 登记放行。

这一轮把那几块样式抽成 `src/styles/travel-guide.css`，用 `?url` 引入（Astro 产出带 hash 的
`/_astro/travel-guide.<hash>.css`，8 页共享缓存），并通过 `TravelGuideStyles.astro` 放在
`<head>`（放 body 会 FOUC + CLS）。结果：

| 页面 | 之前内联 CSS | 之后 |
|---|---|---|
| `ali-central-loop-lhasa-lanzhou-2026` | 122906 B 超 | 99062 B 通过 |
| `ali-grand-loop-2026` | 130947 B 超 | 113903 B 通过 |
| 其余 6 个路线页 | 103–130 KB | 96.7–111 KB 通过 |

- `scripts/page-weight-baseline.json` 因此**清空**（8 条 → 0 条）——所有页面现在都在绝对预算内，
  闸门不再靠白名单，未来任何页面变重都会直接红。
- 视觉等价性用 Playwright 比对：8 页 × 13 个选择器的 `font-size/color/background/display/
  grid-template-columns/padding/margin/border` 共 67 个组合，改动前后**差异 0**。
- 外链文件 43410 B（br 后约 9 KB），只在 8 个路线页加载。
- 顺手否掉了一个方案：把 `cssMinify` 换成 lightningcss 只省 80 B（esbuild 已经压满），不值得引入新压缩器。

**宽屏自适应**：AI 板块的容器是 `max-w-3xl lg:max-w-5xl`，标题用 `clamp()`
（390px 时 h1 42px、1440px 时 70px），主题栅格 1 → 2（sm）→ 3 列（lg）；
实测 320–1920px 六档无横向滚动。

**路线页的内联 CSS 已到天花板**：`/hike/travel/ali-central-loop-lhasa-lanzhou-2026/` 等 8 条路线页
的内联 CSS 在 **122906–132192 B**，全部超过 120 KB 预算，靠 `scripts/page-weight-baseline.json` 登记
放行。第 1214 轮试过外置来"消灭白名单"，第 1215 轮实测证明外置后总量更大、还多一个渲染阻塞请求，
已回滚。所以白名单不是欠债，是这 8 页的最优形态；真正的余量只能靠删样式换来。

**历史期刊改不了**：`digest-fetch.ts` 只支持生成当天，没有 `--date`，所以 152 次那种
重复只会在新一期消失，旧的 205 期保持原样。这一点在 `docs/known-debt.md` 里也记了。

## 2. 门禁（本地 `npm run gate`）

约 2 分 40 秒，425 条测试。顺序与含义：

| 步骤 | 查什么 |
|---|---|
| `check:workflows` | 触发方式 + **可复用工作流权限图**（被调用方声明的权限必须是调用方给得起的，否则 GitHub 在启动阶段就失败） |
| `check:workflows`（同上，第二条） | 每个 scheduled workflow 都必须有非 cron 的触发方式，或在 `scripts/workflow-coverage.json` 里声明靠什么跑到（这个仓库的 cron 会延迟甚至整天不触发，第 162 轮） |
| `validate:etf` | ETF 三因子数据自洽（份额/量能/方向） |
| `check:dates` | 内容日期与文件名/前置字段一致 |
| `check:digest-quality` | 最近 7 天的日报正文里不许有"摘要失败"占位符（历史遗留用 `--all` 盘点） |
| `check:content-quality` | 内容质量体检：英文日报中文残留、封面复用比例、缺摘要明细。**只警告不拦发布**（第 202 轮起步，第 227 轮在 gate 里改成 `--non-blocking`） |
| `check:content-quality -- --non-blocking` | 同上，门禁里用的就是这条带开关的形式（只打警告、退出码恒 0） |
| `check` | `astro check`（TS 类型 + 模板） |
| `npm test` | 单元/集成测试（node:test + tsx） |
| `build` | 静态构建（1194 个页面） |
| `check:weight` | 页面重量闸门：HTML > 220 KB / 内联 CSS > 120 KB 就红；已有超标页在 `scripts/page-weight-baseline.json`，比基线再长 10% 要重新登记理由 · 同时看 gzip 60 KB / 3000 标签 |
| `check:weight:runtime` | 手机视口真实加载 8 个代表页，总字节超过基线 15% 就红（第 222 轮）；基线 `scripts/page-weight-runtime-baseline.json`（KB），`--update-budget` 重登记 |
| `check:images` | 图片体积与格式预算 |
| `check:links` | 站内链接与锚点 |
| `check:orphans` | 零入链页面检查：读完 dist 的站内链接图，任何可索引页面若无人指向就报出来（错误页/后台页/跳转桩除外）。**本地硬失败、CI 只告警**（第 204 轮） |
| `check:home-featured` | 首页首屏第一张精选卡必须是人写的内容（digest / market-recap 不许占头条），读 dist 验证（第 206 轮） |
| `check:auto-disclosure` | `scripts/check-auto-disclosure.mjs` | 自动产出的日报/复盘/周报页面必须有「自动生成」声明与 JSON-LD contributor；人写页面不许有 | 第 210 轮 |
| `check:translation-notice` | `scripts/check-translation-notice.mjs` | 英文文章页必须有「机翻」声明与 JSON-LD `translationOfWork`；中文原文页不许有 | 第 211 轮 |
| `check:script-index` | 每个脚本要么接线、要么在 `docs/operations.md` 登记（手动工具与服务端副本），否则红（第 205 轮） |
| `check:sectors` | 板块名映射（中英一致） |
| `check:og` | 分享卡（OG 图存在且尺寸正确） |
| `check:ssr-clock` | SSR 时间戳不漂移（避免水合不一致） |
| `check:hydration` | 每个岛在浏览器里真的水合 |
| `check:hydration-drift` | 把浏览器时钟拨后 10 天、再换成纽约时区+英文，各扫一遍抽样页面；任何 pageerror 即失败（第 217 轮） |
| `check:degraded` | 把 `/api/**` 全拦成 500，6 个关键模板仍须可读（不许白屏 / undefined / 未捕获异常，第 166 轮） |
### 清理过期派生图：`clean:derived --stale`（第 256 轮）

照片删掉/改名后，它的派生变体（`.thumb.webp` / `.hero.webp` / `.og.jpg` / `.og.w960.jpg`）
会留在 `public/photos` 里，跟着每次部署一起发出去。老的 `clean:derived` 只删**未跟踪**文件，
对这些 git 已跟踪的过期件没用，所以会慢性膨胀。

```bash
npm run clean:derived -- --stale                    # 只列清单（默认不删）
npm run clean:derived -- --stale --write            # 真删未跟踪的过期件
npm run clean:derived -- --stale --write --include-tracked   # 连 git 已跟踪的一起删
```

判据**故意窄**：只有"同目录下原图已经不在了，而且没有任何 manifest / 页面引用它"才算过期。
宽判据会假阳性 —— `xxx.og.w960.jpg` 这类派生-of-派生在 HTML 里不出现，只被 `cover-variants.mjs`
的清单引用，误删会让日报列表页封面 404。

删已跟踪文件等于改动仓库，所以默认跳过，必须显式 `--include-tracked`。

### 旧地址跳转：`_redirects` 不是生效的那一份（第 259 轮）

仓库里有两处写「`/photography` → `/photo`」：

| 位置 | 谁会读它 |
|---|---|
| `public/_redirects` | Netlify / Cloudflare Pages 这类**平台级**跳转规则。**nginx 不读**，本站默认部署（rsync + nginx）下它不生效 |
| `src/pages/photography/index.astro`、`src/pages/en/photography/index.astro` | 真正生效的桩页：构建出 `noindex` + `<meta http-equiv="refresh" content="0;url=/photo/">` |

所以改跳转要**同时改两处**，只改 `_redirects` 等于没改；`tests/redirects.test.ts` 会红。
桩页是真 HTML（有 `<html lang>`、可被 a11y 审计），比 Astro 默认跳转页更完整。

想让旧地址返回**真 301**（而不是 200 + meta refresh），需要在服务器 nginx 里加（不改仓库也能做）：

```nginx
location = /photography  { return 301 /photo/; }
location = /photography/ { return 301 /photo/; }
location = /en/photography  { return 301 /en/photo/; }
location = /en/photography/ { return 301 /en/photo/; }
```

加完后桩页仍可保留（作为没配 nginx 的环境兜底），两者不冲突。

### 后端代码改完怎么上线：`npm run sync:server-api`（第 1208 轮）

`ops/ai-agent/deepseek_chat_app.py` 是权威副本，但上线一直靠"手工四步 + 记性"。现在一条命令：

```bash
npm run sync:server-api                 # 比对 sha → 备份 → 上传 → py_compile → 重启 → 自检 → 探针
npm run sync:server-api -- --check      # 只查仓库与线上是否漂移（不一致退出 1）
npm run sync:server-api -- --dry-run    # 只打印要做的事
npm run sync:server-api -- --force      # 内容一致也强制重推
```

脚本（`scripts/sync-server-api.mjs`）里写死的安全网：

| 步骤 | 作用 | 失败时 |
|---|---|---|
| sha256 比对 | 内容一致就不重启（避免无意义抖动） | 读不到线上 sha → 按需要同步处理 |
| 备份 | `<远程路径>.bak.YYYYmmdd_HHMMSS` | 备份失败直接中止，不冒险上传 |
| `py_compile` | 坏文件不能进生产 | 回滚 |
| `systemctl restart` + 等 active | 变更真正生效 | 回滚 |
| 打 `127.0.0.1:8800/api/market/indices` | 后端真的活着（不是 nginx 200 就完事） | 回滚 |
| `verify-api-surface`（12 条） | 接口面没退化 | 回滚 |

回滚 = 把备份 scp 回去再重启，退出码 1，并把备份路径打出来。

**CI 里的重复保护**：部署流程第 39 步 `Backend code drift (warn only)` 会用
`--check` 比对仓库与服务器（复用 `SSH_HOST` / `SSH_USER` / `~/.ssh/deploy_key`），
结果写进 step summary：一致 `✅`、不一致 `⚠️`（`::warning`）、读不到 `❔`。三种情况都
`exit 0` —— 漂移本身不让站点坏，但必须在流水线里留下证据。`--check` 的退出码：
`0` 一致 / `1` 不一致 / `2` 读不到（区分"不一致"和"ssh 不通"，避免 CI 误报）。

### nginx 加固落地（第 1209 轮，2026-12-08）

体检命令 `npm run check:server` 从「3 条必须修、3 条建议」变为「全部通过、0 条建议」（brotli 于第 1211 轮上线，见 `docs/nginx-hardening.md`）。
改动都在服务器 `/www/server/panel/vhost/nginx/zorotreeking.conf`，细节与踩坑见
`docs/nginx-hardening.md` 的「现状」段。三条要点：

- `index.html` 用 server 级 `$request_uri` 判定 301，**不能**写成 location 正则（会把 `/` 打到死循环）；
- 删掉 `expires`，每个 location 只留一条完整 `cache-control`（两行值不一致时中间层各取一行）；
- `/api/market/` 加 30 秒短路缓存时要同时 include 安全头（`add_header` 不继承）。

### 日报链路的两个诊断工作流（第 1211 轮）

| 工作流 | 触发 | 干什么 |
|---|---|---|
| `Digest source probe`（`digest-probe.yml`） | push 探针脚本 / 手动 | 在 runner 上逐源跑一遍，把 `reports/digest-probe.json` 提交到 `diag/digest-probe` 分支。加 `--digest` 时**额外真跑一次 `digest-fetch both --force`**，把退出码和「每条日报有多少条带中文摘要」一起写进同一份 JSON |

`--digest` 这一步是第 1211 轮加的：单独开一个 e2e workflow 跑完整日报时，
失败了我们看不到日志（非 admin 一律 403），也不知道卡在哪；把 digest-fetch 收进探针后，
结果落在 JSON 里、JSON 通过 diag 分支就能取 —— 等于自建了一条不要 admin 的观测通道。
一次性 workflow 于验证后删除，避免多一个长期要维护的入口。

为什么要提交到分支而不是只传 artifact：`gh run view --log` 与
`GET /actions/jobs/{id}/logs` 对非 admin 一律 403，而 `git fetch` 一个公开分支不需要任何权限。

### 历史日报补摘要：只回填「有英文正文」的那批（第 1211 轮）

`npx tsx scripts/backfill-digest-summaries.ts`（干跑）／加 `--apply` 才真写。
判据在脚本里，单一来源：条目正文**非空且没有中文** → 可回填；正文为空 → 跳过。

实测（2026-12-09）：

| 项 | 数 |
|---|---|
| 缺中文摘要 | 283 条（40 期） |
| 有英文正文、可回填 | 55 条 |
| 回填成功 | **55 条** → 其中 5 条是「元评论」（『当前您提供的材料仅显示…』）被还原，净 50 条 |
| 正文为空、故意不编 | 228 条（后复测 180 条，含被还原的 5 条中的英文残留） |

脚本现在有一道质量守卫 `looksLikeMetaCommentary()`：命中就重试一次、仍命中就不改。
历史日的源 feed 已经消失（`digest-fetch.ts` 只支持当天），所以只能就地补，不能重生成。

### 日报定时任务失败要能自证（第 1209 轮）

2026-12-08 两次定时 `Daily digest` 都在「Run digest fetcher」18 秒内失败，而
`gh run view --log` 对非管理员返回 403 —— 等于只知道红了、不知道为什么红。现在：

- fetcher 输出 `tee` 到 `/tmp/digest-fetch.log`；
- 失败时把日志尾部 + `reports/digest-sources-*.json`（逐源条数）写进 **step summary**；
- 同时上传 `digest-diagnostics` artifact（保留 14 天）。

这样下次看 run 页面就能直接区分「源连不上」和「摘要全失败」——这两类修法完全不同。
本次缺的 12-08 日报已用服务器 `/opt/ai-agent/.env` 里的 LLM key 在本地补生成并翻译（zh+en）。

### 部署探针的两档判定：什么该阻塞发布（第 1207 轮）

`node scripts/verify-api-surface.mjs --base=https://www.zorotreeking.online` 现在的退出码规则：

| 档位 | 判据 | 输出 | 退出码 |
|---|---|---|---|
| 硬失败 | 非 200 / 响应不是 JSON / 缺契约字段 / 后台接口没被鉴权拦下 / 请求发不出去 | `✗` | **1（阻塞发布）** |
| 软降级 | HTTP 200 + 字段齐，但 `ok:false`（上游数据源当前无数据） | `⚠` + `::warning::` 注解 | **0（不阻塞）** |

为什么改：12-07 当天东方财富按出口 IP 封禁 `/api/market/indices`，接口回 `ok:false`，
探针退出码 1 → 部署第 38 步失败 → 自动回滚，内容又停在 11-27。页面本身有静态快照兜底，
用户没白屏 —— 拿一个第三方数据源的状态去否决整站发布，代价和收益不成比例。

重试策略也跟着改了：只对硬失败重试一次（软降级不重试，免得为被上游封掉的 IP 反复打）。

验证方式（本地假接口即可跑，不用碰线上）：

```bash
# 起一个只回 ok:false 的假接口，探针应当退出 0 并打出一行 warning 注解
node scripts/verify-api-surface.mjs --base=http://127.0.0.1:8800 --only=market/indices
```

### 数据新鲜度：默认只观测，巡检用 `--strict`（第 1208 轮）

```bash
node scripts/check-api-freshness.mjs                 # 部署里跑这个：只发 warning，退出码 0
node scripts/check-api-freshness.mjs --strict        # 人工巡检/周报：有过旧数据就退出 1
```

为什么分两个开关：陈旧是上游或服务器抓取链路的问题，拿它挡发布只会让内容一起停更
（第 159/163/1207 轮同一原则）；但"只发 warning"又容易被忽略。所以默认保持观测，
需要认真对待时手动加 `--strict`。当前实测：美股宏观（BLS）117 天、美股行情时间戳读不出来 ——
都属上游长期问题，页面有静态快照兜底。

### release 保留数：20 → 6（第 1207 轮）

磁盘一度到 30G/40G（74%），`/www/wwwroot/zorotreeking/releases` 占 4.6GB（20 个 release × 约 273MB）。
回滚实际只需要 `current` + `previous` + 几个近邻，`.github/workflows/deploy.yml` 的
`Prune old releases` 步从 `keep=20` 改成 `keep=6`，并手工清了一次存量：

```bash
ssh root@110.40.142.199 'for d in /www/wwwroot/zorotreeking/releases/*/; do
  # 保留 current/previous + 最新 4 个，其余删除（只处理 40 位 sha 目录名）
  ...
done'
```

结果：releases 4.6GB → **1.5GB**，磁盘 74% → **66%**，release 数 20 → 6。

### 2026-12-07 下午：实例续费重启 + 行情接口被上游按 IP 封禁

**时间线**（一条链解释当天所有现象）：

| 时间 | 事件 |
|---|---|
| 11-28 09:14 | 云实例到期停机（`journalctl --list-boots` 上一段 boot 到此结束），站内容从此不再更新 |
| 12-07 11:48 | 续费后实例开机，nginx / docker / ai-agent 全自动拉起（都是 `enabled`，容器 `unless-stopped`） |
| 12-07 ~13:00 | DNSPod 的 DNS 服务器改回 `golf/train.dnspod.net`，TLD 委派生效，公网恢复 |
| 12-07 13:05 / 14:05 | 两次部署成功，线上构建从 11-27 的 `a535e5de` 前进到 `2f3fe661` |
| 12-07 15:14 | 手工 `systemctl reboot`（用户要求），约 40 秒恢复，服务/容器全部自启 |

重启后的验证清单（照着敲一遍即可）：

```bash
ssh root@110.40.142.199 'who -b; uptime;
  for s in nginx docker ai-agent; do printf "%-10s %s\n" $s "$(systemctl is-active $s)"; done;
  docker ps --format "{{.Names}}\t{{.Status}}" | head;
  readlink /www/wwwroot/zorotreeking/current'
curl -s -o /dev/null -w "%{http_code} %{time_total}s\n" https://www.zorotreeking.online/
node scripts/verify-api-surface.mjs --base=https://www.zorotreeking.online   # 12/12 才算过
```

**重启后暴露的真问题：`/api/market/indices` 挂了。**
接口返回 `{"ok":false,"error":"('Connection aborted.', RemoteDisconnected(...))"}`。

定位过程（关键是**换出口 IP 对照**）：

| 检查 | Mac（家用出口） | 服务器（110.40.142.199） |
|---|---|---|
| `curl https://push2delay.eastmoney.com/...` | **200 / 0.09 s** | **000 / 0.06 s** |
| `curl -v` 细节 | 正常返回 | TLS 握手成功、请求已发出，**对方直接断开** |
| `curl https://qt.gtimg.cn/q=sh000001`（腾讯） | — | **200** |

结论：不是 DNS、不是 IPv6、不是代码 bug，是 **eastmoney 对这台机器的出口 IP 整段拒服务**
（当天 14:24 还好好的，15:15 就开始了，属于按 IP 的限流/封禁，会随上游策略反复）。

**处置**（改动在服务器上，仓库里只有这份记录）：

- `/opt/ai-agent/deepseek_chat_app.py`：`_fetch_eastmoney_ulist` 失败后增加腾讯行情备用源
  `_fetch_tencent_indices()`，返回体带 `"source":"tencent"`，页面无需改动；
  同时把"最近一次成功"落盘到 `/opt/ai-agent/indices-last-good.json`，
  **重启后不再因为内存缓存清空而直接 `ok:false`**。
  改动前备份：`/opt/ai-agent/deepseek_chat_app.py.bak.20261207_152002`。
- 腾讯公开源没有纳斯达克100（`usNDX` 空返回），所以备用源只有 6 个指数，缺一格不影响页面。

验证：本机与公网 `/api/market/indices` 均 `ok:true`；`verify-api-surface` **12/12 通过**
（这条以前是部署的硬门禁，挂了会触发自动回滚）；`/invest/` 渲染出 6 个指数、无 NaN、无控制台报错。

### 2026-12-07 复查：域名续费了，但委派还停在停放 NS

现象：`https://www.zorotreeking.online` 从公网打不开，但**源站是活的**（下面有证据）。

诊断顺序（照着查一遍就能定位到该找谁）：

| 检查 | 命令 | 12-07 结果 | 含义 |
|---|---|---|---|
| 域名状态 | `whois zorotreeking.online` | `ok` + `autoRenewPeriod`，到期 2027-11-26 | 域名已续费，不在赎回期 |
| 公共解析 | `dig @223.5.5.5 www.zorotreeking.online` | **SERVFAIL** | 解析链断了，不是 HTTPS/服务器问题 |
| TLD 委派 | `dig @ns01.trs-dns.com zorotreeking.online NS +norec` | `expire01.dnspod.net` / `expire02.dnspod.net` | **注册局的委派仍指向「过期停放」NS** |
| 停放 NS 是否应答 | `dig @expire01.dnspod.net www.zorotreeking.online` | 无响应 | 所以公网只能拿到 SERVFAIL |
| 权威 NS（新） | `dig @golf.dnspod.net www.zorotreeking.online` | `110.40.142.199` ✅ | DNSPod 面板里的 zone 是好的（golf/train） |
| 权威 NS（旧） | `dig @f1g1ns1.dnspod.net …` | `110.40.142.199` ✅ | 老一对 NS 也在正常提供解析 |

结论与动作：**在 DNSPod 控制台把「DNS 服务器」从 `expire01/expire02.dnspod.net`
改回 `golf.dnspod.net` + `train.dnspod.net`（或原来的 `f1g1ns1/f1g1ns2`）**。
这一步只能由域名持有人操作；改完 TLD 委派生效通常几分钟到数小时。

源站实测（绕过 DNS，直接打 IP 并带 Host 头，作为对照证据）：

```bash
curl -sk --resolve www.zorotreeking.online:443:110.40.142.199 \
  -o /dev/null -w "%{http_code} %{size_download}\n" https://www.zorotreeking.online/
# → 200 145227
```

### 站点健康报警（第 256 轮）

`freshness-watch` 每个工作日跑一次，其中一步会执行
`node scripts/publish-site-health-issue.mjs`：把 DNS / 端口 / HTTP 的体检结果同步成一条
GitHub Issue（label `ops/site-health`）。打不开时自动开、恢复后自动关，不挂 commit status。

手动跑：

```bash
node scripts/check-site-health.mjs            # 体检并打印表格（不健康 exit 1）
node scripts/publish-site-health-issue.mjs --dry-run   # 看会开/关哪条 issue，不动 GitHub
```

为什么要有它：2026-11-26 域名到期那次，内容新鲜度和 deploy freshness 都是绿的（它们看仓库），
Lighthouse 因上游失败被 skip，站点打不开 **20 轮没人知道**。

| `check:nojs` | 扫产出物：有路书地图 / 相册地图 / 留言表单 / Giscus 的页面，必须有提到「需要 JavaScript」的 `<noscript>`（第 251 轮） |
| `check:search:dist` | 本地起服务跑 Pagefind 搜索探针；断言索引是最新的（最新日报排进前 3）、命中不是死链 |
| `check:i18n-leaks` | 英文内容里不许新增未翻译的中文正文（存量在 `scripts/i18n-leaks-baseline.json`）；第 227 轮起 gate 里带 `--non-blocking`（内容问题只警告） |
| `check:i18n-leaks -- --non-blocking` | 同上，门禁里用的带开关形式（打警告、退出码恒 0） |
| `check:a11y:sample` | 从 sitemap 分节抽样 12 页测 a11y（每周巡检，seed=ISO 周，补手写清单的盲区） |
| `check:a11y:fast` | 双主题 axe 快检（4 个模板 × 浅/深，约 32 秒）+ 三个浮层的键盘契约：搜索面板/照片灯箱/AI 助手（真按键，验焦点陷阱与焦点归还）；所有可见表单控件必须有可读名称（placeholder 不算） |
| `check:interactions` | 交互自检：搜索、灯箱、点赞、评分、主题切换、ETF/行情岛降级、SSR 直出，19 个场景（约 40 秒） |
| `check:runtime -- --vitals --cls=0.12 --lcp=8000` | 运行时自检：21 个代表页真实 Chromium，抓 pageerror / 控制台错误 / 同源 4xx；CLS > 0.12 或 LCP > 8 s 卡住（约 38 秒，参数与 `deploy.yml` 一致） |
| `check:font-fallback` | 字体回退的度量匹配（数字/日期/混排） |
| `check:feeds` | RSS/JSON Feed 结构与条数 |
| `check:seo` | canonical / 单一 h1 / JSON-LD |
| `check:admin` | Decap 后台的 `config.yml` schema（无头浏览器实测） |

### 后台传图不上去？先看 `media_folder` 有没有前导斜杠（第 254 轮）

`public/admin/config.yml` 里的 `media_folder` 是**仓库相对路径**（`public/uploads`），
不是站点路径。写成 `/public/uploads` 时交给 GitHub contents API 的 path 会以 `/` 开头，
上传报错，看起来就像「后台坏了」。对应的 `public_folder` 才是站点绝对路径（`/uploads`），
两者必须指向同一棵子树：`public/uploads` ↔ `/uploads`、`public/photos/uploads/<编号>` ↔
`/photos/uploads/<编号>`。

`tests/admin-media-paths.test.ts` 钉住三条：media_folder 不带前导斜杠、public_folder 以 `/`
开头且与 media_folder 同源、落地目录在仓库里真实存在。
| `check:focus` | 键盘焦点可见性（真按 Tab，明暗两主题；axe 测不到这一项） |
| `check:text-zoom` | 200% 文字缩放下不得横向溢出（预算只许降不许升） |
| `check:legible` | 移动端（412×823）≥12px 的文字要占全页 60% 以上 —— Lighthouse `font-size` 的同口径本地版；基线只许升不许降 |
| `node scripts/check-workflows.mjs` 的 `if:` 引号配对 | 同一份门禁里跑（GitHub 判 Invalid workflow file 的那类语法） |
| `node scripts/check-automation-health.mjs` | 每个 workflow 上次成功 vs 自己的 cron 频率（每周巡检里跑，不进门禁） |
| `check:lang-switch` | 语言切换链接必须指向存在且互链的对端；`<html lang>` 必须与路径一致 |

**部署时的自愈步骤**（`catch-up-digest` 任务）：日报缺失 → 补跑；行情快照 > 2 天 → 重抓。
两者都会产出 commit 并 dispatch 一次部署，且都有"验不过就回滚"的闸门。判断内容/数据是否新鲜
**不要看 cron 有没有跑**（GitHub schedule 会延迟 5–7 小时甚至整天不触发），要看仓库里有没有当天内容。

**线上体检**（手动/周巡检，不在门禁里）：`node scripts/check-prod-urls.mjs`
——抓线上 sitemap 里的每条 URL 真去打一遍，4xx/5xx 判失败，3xx 报警（sitemap 里不该出现重定向）。
构建期检查看的是 `dist/`，nginx、缓存、证书都不在其中，这一层只有它覆盖。
2026-11-22 首跑：1194 条全部 2xx，p50 18ms / p95 262ms。

### 门禁只该被代码挡住（第 227 轮）

`npm run gate` 里 `check:content-quality` 现在带 `--non-blocking`：检查照跑、`::warning` 注解照发、
失败项照列，但**不返回非零**。

改的理由很具体：英文日报表格里的中文名是**服务器上的生成端**每天写回的，本地 `git pull` 下来
就是脏的。三轮里它三次把整条门禁卡红 —— 部署明明没事（CI 里有 repair 步骤），却要人去跑
`npm run fix:recap-names` 才能继续。用内容问题挡住代码发布，和「门禁失败必然是代码问题」
这条原则相反。

分工现在是：

| 位置 | 行为 |
|---|---|
| `npm run check:content-quality` | 默认仍然 `exit 1`（手动跑想看红） |
| `npm run gate` | 带 `--non-blocking`，只警告不拦 |
| `deploy.yml` | `continue-on-error: true` + annotation |

## `/invest/etf/` 成交表：SSR 外壳 + 原生模块（第 232 轮）

- 表格行由 `src/components/EtfLiveTurnover.astro` 用 `etf-registry.json` SSR 出来，
  数据由 `src/entrypoints/etf-turnover.ts` 按 `[data-etf-row="<code>"]` 回填。
- 新增/下线 ETF 只改 `src/data/etf-registry.json`（外壳与 `/api/market/etf` 同源）；
  接口多返回的代码会自动按模板追加到表尾，不会重排已有行。
- 修「格子不更新」时先看 `data-etf-*` 钩子还在不在：`data-cell="price|change|turnover|ratio"`、
  `data-ratio-bar`、`data-bar`、`data-ratio-text`、`data-summary-over`、`data-market-note`。
- **文案陷阱**：`check:ssr-clock` 的黑名单里包括「刷新中…」「（回退缓存）」「（未开盘）」
  「（已收盘）」等词，**不许**出现在 SSR HTML 里 —— 留空 span，运行时再写。

## 投资看板：六个区块一张表（第 237 轮补全）

- `WIDGETS` 表现在有 6 项：`indices` / `sentiment` / `sectors` / `spotlight` ×2 / `holdings`。
  每项只需声明 `pollMs`、`url(state)`、`createState(baseline)`、`apply(state, payload, lang)`、
  `paint(state, options)`、`hasData(state)`；可选 `showErrorWithData`（持仓：失败也提示）
  与 `windowOpen`（持仓：净值发布窗口，其他：A 股交易时段）。
- **加区块**：`src/lib/*-view.ts` 写 `renderXxx` → `WIDGETS` 加一项 → Astro 里
  `<Fragment set:html={widgetShell("xxx", html, baseline)} />`。轮询/可见性/重试/时钟一律不用重写。
- **图表不要再引图表库**：`NetValueChart.astro` / `HoldingsPie.astro` 都是构建时算坐标的 SVG，
  悬停用原生 `<title>`。要加图就照这个写 —— recharts 已经从依赖里删掉了。
- 排查「区块不更新」：先看 `data-invest-widget` 的值是否在 `WIDGETS` 里、outlet 是否存在；
  再看轮询窗口守卫（交易时段 vs 净值发布窗口）与 `document.hidden`。
- 排查「数字不对」：持仓的估值口径全在 `src/lib/portfolio-valuation.ts`，
  `src/lib/holdings-view.ts` 只负责排版折算，不要在渲染器里加业务判断。

## 投资看板实时区块：一份 mountWidget（第 236 轮）

- 结构：`src/lib/invest-widgets-view.ts`（四个渲染器）、`src/entrypoints/invest-widgets.ts`
  （`KINDS` 表：接口地址 / 轮询间隔 / 合并逻辑）、`InvestDashboardSections.astro`（SSR + JSON 基线）。
- **加一个新区块**：渲染器加一个 `renderXxx`，`KINDS` 加一行，Astro 里放
  `<Fragment set:html={widgetShell("xxx", html, baseline)} />` —— 轮询/可见性/重试不用再写。
- 快照基线在 `<script type="application/json" data-invest-baseline>` 里，改字段要同步
  `INDICES_STATE` / `SENTIMENT_STATE` / `SECTORS_STATE` / `SPOTLIGHT_STATE`。
- 轮询间隔：情绪 120s（接口冷启动 3.5s），其余 60s；只在 A 股交易时段轮询，标签页隐藏时暂停。
- 找不到 `[data-invest-outlet]` 或 `data-invest-widget` 取值未知时，挂载函数直接返回 ——
  新加区块忘写钩子会静默不工作，先看这两个属性。

## 美股温度计：共享渲染器 + 60 秒轮询（第 235 轮）

- 结构：`src/lib/us-market-view.ts`（纯函数 → HTML 字符串）、`src/pages/invest/us-market.astro`
  （SSR 用 `set:html` 灌快照）、`src/entrypoints/us-market.ts`（轮询 + 合并 + 重绘）。
- **改 markup 只改渲染器**：构建时和客户端用的是同一个函数，不存在两份模板。
- **时钟规则**：渲染器不许出现 `Date.now()` / `new Date(`（`tests/ssr-clock.test.ts` 会红）。
  构建传 `nowMs: null` → 绝对日期；客户端传 `Date.now()` → 相对时间。
- **合并策略别动**：`mergeUsMarketDashboardData` 是「哪个更新用哪个」。页面把快照 JSON 嵌在
  `<script type="application/json" data-us-initial>` 里当基线；去掉它，接口的旧数据会覆盖页面新数字
  （第 139 轮事故）。
- 刷新触发：60 秒定时（纽约常规交易时段且标签页可见）+ `visibilitychange`。
- 部署侧依赖：仓库里的 `src/data/us-market-latest.json` 由 `Refresh US market data` 工作流刷新，
  改渲染器不会影响那份数据。

## 徒步页地图：SSR 预览 + 点击才加载 Leaflet（第 234 轮）

- 结构：`src/components/GpxMap.astro`（轨迹预览 SVG、按钮、Leaflet 挂载点、attribution 样式）
  + `src/entrypoints/gpx-map.ts`（点击后 `import("leaflet")` → `loadStylesheet(leafletCssUrl)` → 建图）。
- **LCP 红线**：`import("leaflet")` 必须留在点击回调里。挪到模块顶层 = 一进页面就下载 Leaflet，
  `/hike/sample-route/` 会重回 LCP 3.8 s 时代。守卫在 `tests/gpx-map-lazy.test.ts`。
- 轨迹点通过 `<script type="application/json" data-gpx-points>` 交给客户端（超过 400 点自动抽稀）；
  改 GPX 后不需要动组件，重新 `npm run build` 即可。
- 海拔曲线 `src/components/ElevationChart.astro` 是**纯 SSR**：没有 `<script>`，改样式/下采样
  只改这个文件（`Math.min(...samples)` 那几行就是低/高点标签）。
- 英文页的地图按钮与起终点 tooltip 走英文；新加语言时改 `GpxMap.astro` 里的 `PREVIEW_LABEL`
  与 `gpx-map.ts` 里的 `startLabel` / `endLabel`。

## 留言板：Astro 外壳 + 原生模块（第 233 轮）

- 结构：`src/components/GuestbookBoard.astro`（表单与列表容器 SSR）+ `src/entrypoints/guestbook.ts`
  （拉列表、加载更多、提交、计数）。
- **改文案只改 `.astro`**：中英文都在那里的 `TX` 对象里，渲染成 `data-t-*` 属性；
  原生模块用 `text(root, "data-t-sent")` 读。**别在模块里写死面向用户的话**，也别用
  `dataset[`t${key}`]` 拼属性名（大小写一错就静默 undefined，表现为"提示语是空的"）。
- 列表项是 `<template data-gb-template>` 克隆出来的，只用 `textContent` 填 ——
  留言是陌生人写的内容，不许换回 `innerHTML`。
- 想本地验一次完整交互（没有后端也能测）：用 Playwright `page.route("**/api/guestbook*")`
  造 `{items, total}` 和 429/200 两种 POST 响应，然后检查 `[data-gb-notice]` 的文案与颜色类。
- 蜜罐字段 `data-gb-website` / `data-gb-homepage` 必须保留（tabindex=-1、aria-hidden、
  视觉隐藏），后端靠它丢机器人提交。

## 站点不可达怎么查（第 232 轮；第 252 轮补上「域名过期」这一层）

2026-11-28 起的一次完整事故复盘。**先把 `000` 拆开**——它把 DNS / TCP / TLS / HTTP 四层的
错误合并成了一个数字，只盯它会得出错误的结论（我们的结论就错了 20 轮）：

```bash
node scripts/diag-prod.mjs          # 一条命令跑完四层，并直接给下一步
```

它按 DNS → TCP(443/80/22/2222/8443) → TLS → HTTP 逐段探测，最后打印一句「该看哪」。
手动版等价命令：

```bash
dig +short CNAME www.zorotreeking.online     # 1. 是否被指向停放页
dig +short www.zorotreeking.online           # 2. 解析出哪些 IP
whois zorotreeking.online | grep -iE 'status|expiry'   # 3. 域名状态/到期
curl -s -o /dev/null -m 20 -w '%{http_code}\n' https://www.zorotreeking.online/
for p in 22 80 443; do timeout 6 bash -c "</dev/tcp/<IP>/$p" && echo "$p 通" || echo "$p 不通"; done
```

判读：

| 现象 | 含义 | 谁来修 |
|---|---|---|
| **CNAME 指向 `domainexpired.domain-expired.com` / NS 是 `expire*.dnspod.net`** | **域名到期停放（本次真实原因）** | DNSPod：确认已续费 → 把 NS 改回 `f1g1ns1.dnspod.net` / `f1g1ns2.dnspod.net` → 恢复 A 记录 |
| DNS 无记录 | 域名解析丢了 | 域名/DNS 面板 |
| IP 能 ping、80/443 通但 5xx | nginx/后端挂了 | 服务器面板（重启 nginx、看站点日志） |
| IP 解析正常但 **22 也一起不通** | 整台机器不可达（关机/欠费/换 IP） | 云控制台（开机、看实例状态、核对公网 IP 是否变了） |
| 站点不通同时 `Content freshness watch` 红、`Daily digest` 的 deploy job 红 | 不是内容问题，是基础设施 | 先修机器，再重跑 deploy |

### 本次事故的实测结论（2026-11-30）

| 层 | 实测 | 结论 |
|---|---|---|
| 域名 | 2026-11-26 到期 → 停放；**2026-11-30 已自动续费**（新到期 2027-11-26） | 续费成功，但 NS 仍在 `expire01/expire02.dnspod.net` |
| DNS | CNAME → `domainexpired.domain-expired.com`，A 记录是停放页 IP（43.153.x / 101.33.x / 124.156.x） | 与实际服务器无关 |
| TCP 443/80 | 通（通的是停放页） | **不能据此判断"服务器活着"** |
| TLS | 可握手，证书剩 35 天，但域名不匹配 → `ERR_TLS_CERT_ALTNAME_INVALID` | 停放页证书 |
| 旧服务器 `110.40.142.199` | 22/80/443 全闭，直连超时 | 实例很可能已关机/释放，需云控制台确认 |

**因此恢复要分两步，缺一不可**：① DNSPod 把 NS 改回 `f1g1ns1/f1g1ns2.dnspod.net` 并核对 A 记录；
② 云控制台确认实例在运行、公网 IP 与 A 记录一致（IP 变了就改 A 记录）。

### 恢复后的验收清单

```bash
node scripts/diag-prod.mjs                     # 期望「链路正常（HTTP 200）」
node scripts/check-prod-urls.mjs --limit=50    # 抽样 50 条线上 URL，全 200
curl -s https://www.zorotreeking.online/deploy-meta.json   # commit 与本地 HEAD 对齐
```

然后重跑 `Build & Deploy`（第 30 步 `Reconcile AMap CSP allowlist` 就是第一个真 SSH 动作），
再依次确认：行情快照自愈（债条 #3 会自动刷新）、`Lighthouse Mobile` 不再 skipped、
nginx 三项加固（`docs/nginx-hardening.md`）。

部署流水线的第一道门是 `scripts/preflight-deploy.mjs`（第 253 轮，手动工具，不进 gate）：
它先连一下 `SSH_HOST:22`，连不上就直接失败并说清原因，**省掉每次白烧的 ~8 分钟构建**；
域名被停放时只告警不拦（rsync 走 IP 仍能部署，修好 NS 就上线）。

配套事实：`deploy-meta.json` 是判断「线上跑到哪个 commit」的唯一可靠信号（GitHub Actions
API 未认证只有 60 次/小时，实测很容易被限流打成空列表）；`scripts/check-deploy-freshness.mjs`
读的就是它。

## 交互后才用的 CSS：`src/lib/lazy-css.ts`（第 231 轮）

判据很简单：**这段样式在用户没有交互之前有没有用？** 没有就不要静态 import。

```ts
import leafletCssUrl from "leaflet/dist/leaflet.css?url";
import { loadStylesheet } from "@/lib/lazy-css";

await loadStylesheet(leafletCssUrl);   // 再去 new L.map() / 建灯箱
```

- 必须写在 `<script>` / 客户端模块里，**不能写在 .astro 的 frontmatter**：那边的变量进不了
  浏览器，构建和 `tsc` 都不报错，只有真机点开时才炸（第 231 轮踩过）。
- 门禁：`tests/lazy-css.test.ts` 会拦「静态 import Leaflet/PhotoSwipe 样式」和「先建实例后加载样式」。
- 排查线上是否生效：页面 HTML 里搜不到 `.leaflet-pane` / `.pswp__`，`dist/_astro/` 下多出
  独立的 `leaflet.<hash>.css`、`photoswipe.<hash>.css`。

## 路书地图数据：`/data/ali-route/<slug>.json`（第 229 轮）

8 个路书页的地图几何不进 HTML 了，改成构建期由 `src/pages/data/ali-route/[key].json.ts`
吐出的静态 JSON，数据源在 `src/data/route-datasets.ts`（key = 页面 slug）。

```bash
ls dist/data/ali-route/            # 构建后应有 8 个 .json
```

- 地图外壳是 Astro（`AliRouteMap.astro`），绘制逻辑在 `src/entrypoints/route-map.ts`，
  由 `IntersectionObserver` 在**滚进可视区**时动态 import；不滚到地图的读者不下载
  React（已无）、Leaflet、也不下载这份 JSON。
- 新增线路要同时改三处：数据模块、`route-datasets.ts` 的 key、对应 Overview 的 `dataKey`。
- 排障：地图空白先看外壳的 `data-map-provider`（`loading` / `amap` / `osm`）；
  再确认 `/data/ali-route/<key>.json` 是否 200 —— 数据文件名就是页面 slug。
- 改完量一下 `gzip` 体积而不是原始 HTML：`[0,[...]]` 这种外壳压得下去，
  真正占字节的是坐标数字（第 229 轮踩过：原始 84→50 KB，gzip 只省 1 KB）。

## 字体是自托管的，也是要裁的：`scripts/subset-fonts.py`（第 227 轮）

站点自托管三份 woff2（衬线、正文 Inter、等宽 JetBrains Mono），日报页实测 101.5 KB ——
比整页脚本 + 分享栏加起来还大。Google 给的 `latin` 子集带 230 / 229 个字形，而站点真正用到的
只有 126–131 个。

```bash
python3 scripts/subset-fonts.py           # 裁剪 + 生成 scripts/font-coverage.json
python3 scripts/subset-fonts.py --check   # 只校验：语料里的字符是否都被清单覆盖
```

| 文件 | 裁前 | 裁后 |
|---|---|---|
| `instrument-serif-400-latin.woff2` | 14.7 KB | 10.9 KB |
| `instrument-serif-italic-…woff2` | 15.3 KB | 11.5 KB |
| `inter-300-700-latin.woff2` | 47.3 KB | 29.1 KB |
| `jetbrains-mono-400-700-latin.woff2` | 39.5 KB | 24.7 KB |

三条注意：

1. 可变轴只保留**元素上真的出现过**的区间：Inter 300–700、等宽 400–700。依据是扫
   `dist` 里元素 class 得到的字重（400 / 500 / 550 / 600 / 300），不是 CSS 里有没有
   `.font-black` 这类工具类规则。
2. 度量表（hmtx / OS2 / ascent / descent）原样保留，所以第 75 / 148 轮标定的
   `size-adjust` 兜底数值继续有效 —— 裁完 `check:font-fallback` 仍然全绿。
3. 重新跑 `scripts/fetch-fonts.ts` 会把完整字体下载回来，而且会**整份重写**
   `src/styles/fonts.css`（兜底段是手工标定的）。下载后必须再跑一次裁剪；
   `tests/font-subset.test.ts` 用体积上限兜住这个回归。

覆盖清单 `scripts/font-coverage.json` 记着「哪些码点被 webfont 覆盖」「哪些字符只能落到系统字体」
（中文 3187 个 + 78 个符号/emoji）。内容里出现新符号时 `npm test` 会红，提示重跑脚本 ——
宁可红一次，也不要线上出现豆腐块。

## 手机视口下的真实重量：`npm run report:weight`（第 222 轮）

`check:weight` 是**闸门**（看构建产物里 HTML + 内联 CSS 的 gzip 体积，逐页预算）；
`npm run report:weight` 是**报表**（在浏览器里按手机视口真实加载一次，统计文档/脚本/字体/图片/fetch
全部资源），用来回答"这次改动让首屏多了多少 KB"。

`--budget` 是**闸门模式**：实测超过基线 15% 就红（`npm run check:weight:runtime`，已在 `gate` 里）。
基线存在 `scripts/page-weight-runtime-baseline.json`（单位 KB），复核后用 `--update-budget` 重登记；
没登记的页面只报不判 —— 新页面不该让闸门红，但也不该悄悄逃过登记。

2026-11-26 的基线（本地构建、未压缩、390×844@2x）：

| 页面 | 总量 | 重在哪 |
|---|---|---|
| `/` | 252 KB | 文档 142 / 字体 102 |
| `/ai/` | 257 KB | 文档 147 / 字体 102 |
| `/ai/digest-2026-11-26/` | 307 KB | 文档 192 / 字体 102（第 224 轮分享栏、第 226 轮反馈按钮与星标去 React 后，**React 运行时完全不加载**） |
| `/photo/` | 351 KB | 文档 129 / 图片 114 / 字体 102 |
| `/photo/baokemeng/` | 799 KB | 脚本 343 / 文档 242 / 图片 112 |
| `/invest/` | 548 KB | 脚本 262 / 文档 183 / 字体 102（复盘详情页的岛仍是 client:idle，见 known-debt） |
| `/archive/` | 298 KB | 文档 189 / 字体 102 |

线上 nginx 会 gzip，HTML/JS 大约压到 1/3，所以真实首屏在 100–350 KB 量级；
固定成本是「3 个 woff2 = 102 KB」和「React client 202 KB raw / 62 KB gz」，两者都有缓存。

**一个坑**：本地 `serveDist` 没有后端，`/api/**` 一律 404，而 404 的响应体就是整页 404 页面
（约 130 KB）。第一次测的时候 `/invest/` 四个接口把它虚增到 1069 KB，我差点把
"本地没有后端"当成"线上页面很重"。报表脚本默认剔除 `/api/**` 并在输出里注明剔除了几条 ——
**测量口径本身也要被检查**，否则报表会稳定地骗人。

### 每天都会再犯一次的错，报错里要带修法（第 218 轮）

英文日报里的中文股票名（紫金矿业、新易盛…）来自服务器上 `/opt/wind-recap` 的生成端副本，
**那层修复还没同步过去**，所以每天新生成的复盘都会再写一遍中文名。表现是：

```
✗ 英文日报表格里的中文名：5 处（例：market-recap-2026-11-26.en.mdx: 紫金矿业…）
```

这句话只说了"有几处"，没说"怎么办" —— 得去翻 `deploy.yml` 才知道有个回填脚本。
于是每轮都有人（包括我）先卡一次，再去找命令。改法很小：

- 加一条 npm 脚本 `npm run fix:recap-names`（= 部署里那条 `backfill_en_names.py --headlines`）；
- 报错文案直接写成 `—— 改法：npm run fix:recap-names`；
- 测试锁住"报错里的命令真的存在、且和 CI 跑的是同一条"。

原则：**如果一个问题注定会再犯，就别只报症状，把修法写在症状旁边**。
真正的根因（服务器副本）仍然需要人处理，在那之前这条提示能省掉每次的摸索。

### 用脚本改文档时，锚点必须 assert（第 213 轮自伤）

第 207–212 轮我每轮都用 `python` 把新小节插进 `docs/architecture.md` 的某个已有标题**前面**：

```python
s.replace("### 上一轮的标题（第 210 轮）", 新小节 + "### 上一轮的标题（第 210 轮）")
```

可第 210 轮的标题其实从没写进去（那一轮也用了同一招）—— 锚点不存在，`str.replace` 返回原文，
**脚本照样打印"已补"、照样 commit**。六轮说明全部静默丢失，直到第 213 轮 grep 才发现。

规矩：用脚本改文档/配置时，锚点必须先校验，找不到就报错退出：

```python
if anchor not in s:
    sys.exit("锚点缺失，停止（不许静默 no-op）")
```

同理，`s.replace(old, new)` 之后可以顺手 `assert new in s`。**静默 no-op 比报错危险**：
报错你会修，no-op 你会以为已经改好了。

### 写测试名/文案时的引号约定

中文里要强调一个短语，**用「」而不是 ASCII 双引号**：

```ts
test("筛选面板的「按需加载」是可见触发", ...)   // ✓
test("筛选面板的"按需加载"是可见触发", ...)     // ✗ esbuild: Expected ")" but found "按需加载"
```

原因：`test("…")` 的外层已经是双引号，里面的 ASCII `"` 会提前收尾，后面那截变成非法语法。
这个坑已经踩过三次（第 203、207、208 轮），每次代价是整轮门禁跑一半才失败。

### 手动工具与服务端副本（不在门禁里，但必须有索引）

`scripts/` 下有 100 多个文件，分两类：**接线脚本**（`package.json` / workflow / 测试引用，
跑得起来也红得起来）和**手动工具**（需要时人跑一次）。手动工具的危险不是跑不起来，而是
**没人知道它存在**——写它的那一轮记得，几个月后就没人知道了。所以 `check:script-index`
要求每个脚本要么被接线，要么在本页登记（第 205 轮起，门禁会红）。

| 脚本 | 什么时候用 |
|---|---|
| `scripts/measure-font-metrics.mjs` | 量网页字体与兜底字体的宽度差，结果手写进 `src/styles/fonts.css` 的 metric-matched fallback。只在换字体/改 `size-adjust` 时需要重跑 |
| `scripts/render-ali-loop-film.py` | 给阿里大环线那篇生成配图/胶片效果，手工跑一次 |
| `scripts/check-script-index.mjs` | 本页这张表自己的守卫：有脚本没登记就红 |
| `scripts/smoke-weekly-watch.mjs` | 真实 Chromium 验收 W51 中英 `details`、美股每日判读归档与 60 秒动态判读；先 `npm run build` 并启动静态服务，再传 `--base=http://127.0.0.1:4321`，需要验证刷新时加 `--refresh`；线上只读验收使用正式域名 |

**服务端生成端副本**（在 `/opt/wind-recap` 上运行，本仓库只是副本，CI 不跑）：

| 脚本 | 用途 |
|---|---|
| `scripts/wind/run_now.py` | 手动触发收盘流程（调试用，`--dry-run` 最常用） |
| `scripts/wind/run_open.py` | 开盘版（10:30 BJT）：只抓数 + 微信推送，不归档 |
| `scripts/wind/test_fetcher.py` / `test_quality.py` | 纯函数单元测试（无 Wind / 无网络） |
| `scripts/wind/rebuild_broken_recaps.py` | 重建有问题的旧日报 |

**注意**：这些副本和服务器上的实际版本**可能不同步**（已知欠账）。部署时那一步
`Repair English recap names` 就是为了兜住"服务器副本还没有回填逻辑"的情况。

**不在门禁里**（故意的）：`check:deps`、`check:server`、`check:freshness`、`check:search`
（默认打线上）、`check:a11y`（全站，2.5 分钟）、`check:a11y:sample`（每周）、
`check:perf`（弱网首屏，只记录不挡发布）、`check:market-age`（数据时效，另有定时任务看）、
`check:external-links`（5508 条外链，全量 10–15 分钟，且依赖外部站点）。
它们由 CI 或周巡检负责。

**运行时自检与交互自检必须留在门禁里**（第 143–144 轮的教训）：它们曾经只在 CI 跑，
结果本地全绿、推送后部署红并回滚。`tests/gate-covers-ci.test.ts` 钉住了这条，
并检查 `deploy.yml` 里出现的每个 `npm run` 脚本都真实存在。

```bash
# 外链体检（每周巡检自动跑；想手动看某几个站）
node scripts/check-external-links.mjs --hosts arxiv.org,openai.com
node scripts/check-external-links.mjs --limit 300          # 抽样
node scripts/check-external-links.mjs --json | jq '.byHost' # 死链按域名聚合

# 确认一条死链后，登记进基线（附理由），下次不再报
#   编辑 scripts/external-links-baseline.json：
#   { "https://example.com/gone": { "reason": "已下线，正文已换存档链接", "at": "2026-11-21" } }
```

## 3. 哪里看结果（没有 GitHub token 也能看）

| 想知道 | 看哪里 |
|---|---|
| 代码有没有坏 | 提交上的 `smoke/*` 状态（`smoke/runtime`、`smoke/runtime-mobile`、`smoke/interactions`） |
| 线上跑的是哪一版 | `https://www.zorotreeking.online/deploy-meta.json` 的 `sha` |
| 内容停更了没 | `Content freshness watch` 的 issue（有就说明停更，标题带处理步骤） |
| 发布失败原因 | 该次 `Build & Deploy` 的**注解**（`annotations` 接口；日志要登录） |
| 性能预算 | `perf/audited` 状态描述里的分数摘要 |

```bash
# 最近几次运行（匿名额度 60 次/小时，省着用）
curl -s "https://api.github.com/repos/lzf00/zorotreeking/actions/runs?per_page=5" \
  | python3 -c 'import json,sys; [print(r["name"], r["status"], r["conclusion"], r["head_sha"][:8]) for r in json.load(sys.stdin)["workflow_runs"]]'

# 失败原因（注解，不需要登录）
curl -s "https://api.github.com/repos/lzf00/zorotreeking/check-runs/<id>/annotations"
```

## 4. 需要人决定的事

| 事项 | 现状 | 影响 | 需要谁 |
|---|---|---|---|
| Node 升到 ≥22.23.4 | 本机 22.23.2 被审计拦住；Astro 7.4.13 能清掉两条 advisory | 依赖审计告警常驻 | 用户（改本机/CI 版本） |
| nginx 三条配置 | 文档已写好（`docs/nginx-hardening.md`） | `index.html` 301、`cache-control` 重复、brotli 未开 | 用户（服务器权限） |
| `/api/market/*` 缓存 TTL | 服务端没设 TTL | 冷启动 3.5 秒会拖 LCP | 用户（服务端） |
| GitHub API 共享出口限流 / 日志权限 | `gh` 可查询运行，但同一出口会返回 403 rate limit；Actions 日志接口仍可能无权限 | 排障需结合公开运行页、step summary、`deploy-meta.json`，不能把监控工具退出码当成 Action 结论 | 用户（如需稳定高额度与日志权限，调整 token/权限） |
| 生产直连被站点频控 | 本机 IP 拿 `000` | 无法直接 curl 验证线上 | 等冷却 |
| 缺 11-19 ~ 11-21 的日报 | 内容流水线静默停更三天 | 读者看到旧内容 | 已修权限，等下一次定时运行验证 |

## 5. 已修复的历史问题（别重复排查）

| 问题 | 结论 |
|---|---|
| **12-17～12-18 连续两天部署全红、线上静默停在 12-16 的构建（第 1216 轮）** | 两个互不相关的 `Unit and guard tests` / `Build` 失败叠在一起：① 新日报引入 `₁`（下标 1），不在字体覆盖清单里；② 自动翻译把 arXiv 作者名里的 LaTeX 原样抄进 en 日报（`Rafa{\l} Stachowiak`），MDX 把 `{...}` 当 JS 表达式编译 → `Could not parse expression with acorn`。已修：字形进 `known_uncovered`、内容转义 + `translate-digest.ts` 自动转义并在写盘前守卫、`tests/mdx-content-safety.test.ts` 扫全库。**教训**：部署失败只体现在"线上不更新"，没有告警——巡检看 `Build & Deploy` 最近状态比看页面更早发现问题 |


| 问题 | 结论 |
|---|---|
| `/api/feedback` GET 长期 422 | 第 104 轮复查已正常（合法 slug 返回 `{"likes":0,"dislikes":0,"my_vote":null}`）；`slug` 缺失时仍会 422，那是 FastAPI 的参数校验，正常。现在部署验收会打一次探针，再坏就会在部署阶段红 |
| 首页精选是 5 个月前的旧闻 | 第 101 轮改成「最近 20 篇里挑最长」，已上线 |
| 边缘可能缓存旧 HTML | 第 102 轮加了 `<meta name="build">` + 验收断言 |

### 第 1216 轮：数据口径与"看不见的失败"

| 修的东西 | 之前 | 现在 | 验证 |
|---|---|---|---|
| 行情缺字段被写成 0 | `Number(null)` = 0，上游某天不给 `f169/f170` 时 NDX 显示 `0.00%`（价格却是对的） | `parseQuote` 显式区分 `null`/`undefined`/`""`/`"-"`，缺了就用前收 `f60` 推算，推不出给 `null`（页面显示「—」） | `tests/us-quotes-compute.test.ts` 新增 2 条 |
| 秒/毫秒混用 → 1970 | 不同生产方给过两种单位；毫秒当秒会渲染成 **1970-01-21**，不报错 | `toSeconds()`（>1e11 视为毫秒）在 `absoluteStamp`/`describeSnapshot`/数据合并比较里统一归一化 | `tests/snapshot-age.test.ts` 新增 2 条 |
| 判读层只在构建期算（债 #18） | 页面挂载后每 60 秒换一遍数字，上方结论不动 | 判读挪进 `renderMarketWatch()`，由 `renderUsMarketDashboard()` 输出，SSR 与刷新共用 | `tests/us-market.test.ts` 两份数据重渲染断言结论跟着变 |
| 外链缓存从不进仓库 | `weekly-audit` 带 `--cache` 跑，但 commit 步骤没有它 → 六周轮换永远查同一批旧链接（停在 11-26） | `deploy.yml` 的巡检提交步骤补 `git add -f src/data/external-links-cache.json` | 下次巡检后看 `git log -- src/data/external-links-cache.json` |
| `engines.node` 虚报 | 写 `>=22.12.0`，实际本机/CI 都是 22.23.2 及以上；依赖 `@astrojs/prism` 还要 22.23.4 | 改成 `>=22.23.2`（= 实际验证下限）；22.23.4 的依赖要求仍记在 `known-debt` #5 | `node -v` + `npm install` 无 EBADENGINE（自身） |
| `functions/` 幽灵引用 | `tsconfig.json` include 与 `astro.config.mjs` 注释还指向 Cloudflare Pages 时代的 `functions/_middleware.ts`（目录不存在，站点早已是 rsync + nginx） | 删 include、改注释 | `npx tsc --noEmit` |
| `known-debt.md` 表结构损坏 | 10–18 号行被误插进"冻住的防线"表，18 号那行还多一列，n 号乱序 | 重排为 1–19 顺序、6 列对齐，防线表回到 5 条；`sync-known-debt.mjs` 复跑后 0 行改动 | `npx tsx scripts/sync-known-debt.mjs` |
| 「必读」变成来源白名单 | 旧公式 `rigor/utility` 都以来源分级为基数，标签 100% 由来源决定：arxiv 1049/1049 必读、qbitai 0/610，必读占 73.7%、本周必读 6/6 arxiv | 评分改以措辞为主信号（来源只做 ±15 偏移）；标签改成**每个来源内部前 10%**；本周必读**同源最多 2 条**。实测必读 14.1%、覆盖 6 个来源，picks 为 arxiv×2 + hf-blog + openai + qbitai×2 | `npx tsx --test tests/ai-index.test.ts` |
| 搜索新鲜度探针误判 | 判据是「最新日报必须排第 1 且压过旧期」，但 `2026-12-18` 与 `2026-09-18` 共享 `2026`/`18`，旧期正文更长就能把新期压到第 2 → 门禁红而索引其实是新的 | 改用这一期自己的一条快讯标题当探针，只看「在不在前 10」；标题探针降级为警告 | `npm run check:search -- --dist` |

## 6. 变更这一页的规矩

- 改工作流 → 同步第 1 节（`tests/operations-doc.test.ts` 会检查每个工作流都被提到）
- 改 `gate` → 同步第 2 节（测试会检查每个 gate 步骤都出现在表里）
- 已解决的决策从第 4 节删掉，不要留成"历史包袱"

## 8. 内容停更的自愈（第 113–114 轮）

`deploy.yml` 末尾有独立 job `catch-up-digest`：部署验收通过后，用
`check-freshness --max-age=2` 判断内容是否停更，停更就自动跑
`digest-fetch` + `translate-digest`，过两道质量闸（无占位符 / 中英成对）才 commit 并 push。

- **为什么要有**：本仓库 `schedule` 实测延迟 5–7.5 小时，还出现过整天不触发。
- **怎么判断它工作**：`git log origin/main` 里看有没有 `content: catch up a missed digest run`。
- **怎么读失败原因**：本仓库 Actions 日志接口 403，只能看 annotations 与 step summary ——
  所以每一步结论都打了 `::warning::` / `::notice::`。查 `try { gh api ... }`：
  `curl -s "https://api.github.com/repos/lzf00/zorotreeking/actions/runs/<id>/jobs"` 拿 steps，
  再看 run 页面的 annotations。
- **不需要人做的事**：正常情况下不用点 "Run workflow"；手动跑仍然可用（`Daily digest`）。

## 2026-12-21：部署停摆、证据周报与每日判读归档

### 症状、根因与修复

- **症状**：日报提交继续增加，但线上 `/deploy-meta.json` 停在 `1522afc5…`（2026-12-18），用户看不到新内容。
- **根因**：日报/翻译提交没有同时带上重建后的 `ai-index.json` / `ai-archive.json`，部署的索引新鲜度测试在构建前失败；单看定时任务是否产生提交，无法证明部署链活着。
- **修复**：日报和周报 workflow 都在提交前重建并暂存两份索引；周报改为只从实际日报日期和已评分条目生成可回源精选；英文写盘统一修正内部 `/en` 链接。首页人写头条排除 weekly，AI 中英页将周报独立分区。
- **美股写端防线**：`verifySnapshot()` 与 `buildWatchRecord()` 统一拒绝 `partial` / `stale`；workflow 只在归档确有变化时暂存目录，提交失败不得再打印「刷新成功」或额外触发部署。

### 已验证的恢复结果

| 层 | 结果 |
|---|---|
| 本地完整门禁（第一阶段提交） | 退出码 0；**1252/1252** 测试通过；唯一非阻塞警告是 `/en/invest/` 两个中文 `aria-label`，已记入 `known-debt` #23 |
| 第一阶段生产版本 | `a815dbc9a42b060b7751b1694678b8dcf763e024`，`built_at=2026-12-21T13:37:02.426990+00:00` |
| Action `50811731593` | **最终 Success**；rsync、原子切换、API、生产验收、生产搜索及末尾周巡检全部完成，回滚步骤 skipped。rsync 用时约 8 分钟，不能把监控工具中途退出误判成部署失败 |
| 真实线上 W51 | 中英均 200；19 期（AI 7 / 投资 12 / 徒步 0）+ 6 条精选；英文内部内容链接为 `/en`，没有混入 `digest-2026-12-21` |
| 第二阶段生产版本 | `4062f7f43b1e33ea323f86d776e2cf0be44473a6`，`built_at=2026-12-21T14:43:29.550046+00:00`；Action `50821367300` 最终 **Success** |
| 第二阶段验收 | 完整门禁 **1264/1264**、1479 页；首页人写头条 `/ai/hello-world/`，AI 中英独立周报区、W51 中英、归档索引/日期页及 sitemap 均 200；生产 Chromium 在 61 秒后完成第二次 API 请求并同步刷新数字和结论 |

生产 `4062f7f4` 的实际响应复测（`html.length` / 解码字节 / gzip 传输字节 / 开始标签）：

| 页面 | html.length | 解码字节 | gzip 传输 | 开始标签 |
|---|---:|---:|---:|---:|
| W51 中文 | 155827 | 159658 | 34199 | 413 |
| W51 英文 | 158472 | 160356 | 34163 | 406 |
| 判读归档索引 | 124716 | 126931 | 26094 | 185 |
| 2026-12-18 单日页 | 130722 | 133568 | 27322 | 249 |

这些是线上实际传输测量，不把原始字节变化称作 gzip 优化，也不把 `details` 折叠当作重量下降。

`gh run watch` 曾因共享出口 API rate limit 以 1 退出，而最后一次有效状态仍是进行中。实际排障改用公开运行页的
`check-step` 结论和线上 `deploy-meta.json` 交叉核验；**监控工具自己的失败不等于 Action 失败**。

### 外链缓存验收口径

本轮基线为 5536 条，最新 `at=2026-11-25T22:23:56.436Z`；周巡检基线为
`2026-12-14T05:19:44.307Z`。部署成功不自动等于缓存前进：必须等末尾周巡检及其提交步骤结束，分别核对
`origin/main` 的提交、`weekly-audit.json.ranAt` 和缓存最大 `at`。若巡检没有运行或没有提交，保持未恢复结论，
不能拿 HTML 或 Action 的局部绿灯代替。

**本轮实测已恢复**：Action 最终为 Success，远端最终巡检提交为 `7507634f293279e6fa3caa2a0a7dcc2d1778982b`
（早期提交因远端 ETF 提交变基，SHA 发生变化）。缓存仍为 5536 条，其中 **900 条 `at` 前进、0 新增、0 删除**；
最大 `at` 从 `2026-11-25T22:23:56.436Z` 前进到 **`2026-12-21T13:48:16.005Z`**，
`weekly-audit.json.ranAt` 为 `2026-12-21T13:46:33.716Z`。这证明轮换游标已持久化，不是只生成了报告。

### 本地归档验收命令

```bash
npm run build
# 另一个终端先启动静态预览，再运行：
node scripts/smoke-weekly-watch.mjs --base=http://127.0.0.1:4321 --refresh
```

`--refresh` 只拦截测试浏览器里的 `/api/market/us`，同时断言 `-2.00% + 偏恐慌` 和 60 秒后的
`+2.00% + 偏贪婪`；不会修改服务器或生产数据。

## 2026-12-22：自动内容分类与真实原创计数

- 中文 AI 共 246 条：218 条日报、27 条周报、1 条人写笔记。首页 AI 卡现在只给最后一类计数，
  从错误的「28 原创」改为「1 原创」；最近更新仍保留周报和行情复盘，不用收紧信息流来凑数字。
- `contentKindOfPost()` 是中英 AI 页和首页共享的显式分类；`autoKindOfPost()` 仍保留宽泛 `auto`
  的历史披露兜底。公开边界测试同时扫描 Astro frontmatter 和可执行客户端 script，阻止
  `src → scripts` 构建期反向依赖与局部依赖环；全内联类型导入按 `verbatimModuleSyntax`
  的真实转译语义保留运行时边，只有声明级 `import/export type` 跳过。
- 最新 rebase 主干完整单元测试 **1275/1275**，聚焦契约 **44/44**，pre-push 判定 full 并通过。
  同内容 dist 对比证明首页唯一 HTML 变化是计数，两个 AI 列表页和 sitemap 逐字节不变；真实
  Chrome 的桌面、390px 手机、键盘 Enter、W51/W50/W49 中英分区、横向溢出和控制台检查通过。
- 两次部署提交 `216c2c444993a3e1c3eb2b7dd4d29b8ce07b62b8`（Action `50988813365`）和
  `ce309451ab3dabbdb8d5d7b83fc48edc3c988319`（Action `50992862176`）都在同一步
  **API surface probe** 失败；两次 **Roll back failed release 均成功**，生产保持
  `9258b0645af34ec9e85f9d36cf8c1aca4d6770e0`，没有留下半发布版本。第二次失败后不再盲目重试。
- 失败后的完整线上复测为 **12/12 接口正常**，其中 `market/sentiment` 第一次失败、既有重试后通过，
  证明当时存在上游抖动；历史失败步骤的详细 `✗` 行因 GitHub 日志 403/404 不可读，不能据此断言
  两次失败一定也是 sentiment。`gh run watch/rerun` 还遇共享出口 API rate limit，浏览器无 GitHub
  登录态；改用公开 Actions HTML 与认证 `gh api` 交叉核验，不把监控工具失败当成 Action 失败。
- 探针窄修由 `probeWithRetry()` 统一重试入口：网络异常与硬失败最多三次、软降级不重试、最终硬失败
  仍退出 1；守卫仅对断连/5xx 重试，明确鉴权异常立即失败，避免“先暴露、后 401”被重试洗绿。公开
  annotation 增加具体端点、原因和请求次数，事故汇总只统计真正恢复的接口。首轮 RED 为 10 过 4 失败、
  GREEN **14/14**；独立复核后补真实 main 本地桩，覆盖普通断连、守卫 503、持续失败退出码/完整
  annotation、软降级单次请求及间歇性鉴权暴露，最终聚焦 **20/20**，真实线上主流程 **12/12**。
  最终发布结果仍以新 Action、生产 `/deploy-meta.json` 和真实浏览器为准，不用本地通过或重试机制代替验收。
