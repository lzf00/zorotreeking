# Agent 与 AI 自动化优化实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 按审查报告完成安全、真实性、可恢复性和可维护性优化，不引入新的 Agent 平台。

**Architecture:** 保留 Astro 静态内容管线与现有 FastAPI 后端。先修 P0 安全与自动化真实性，再修内容生命周期、RAG/隐私和健康观测，最后进行可回滚的渐进模块化与行为测试升级。每项都先 RED、最小实现 GREEN、主会话复审。

**Tech Stack:** TypeScript/Astro、Python/FastAPI、Node test runner、Playwright、Python unittest、GitHub Actions、静态 JSON。

---

## 阶段 A：P0 安全与真实性

### Task 1: 聊天来源 XSS 与历史重放

**Files:**
- Modify: `src/lib/chat-view.ts`
- Modify: `src/entrypoints/ai-chat.ts`（仅必要的来源验证复用）
- Test: `tests/ai-chat-sources.test.ts`

- [ ] 先写恶意来源测试：`title='\"><img src=x onerror=alert(1)>'`、`url='https://example.com/?x=\" onmouseover=alert(1)'`，验证不创建 img、不执行 alert、链接文本保持原样；localStorage 重放同样安全。
- [ ] 将来源卡片改为 `createElement` + `textContent` + 验证后的 `a.href`，不得通过 `innerHTML` 拼接来源。保留 DOMPurify 处理回答正文。
- [ ] 跑真实 Chrome 测试和现有 chat 测试，确认回答 Markdown、流式更新与 sources 数量不变。

### Task 2: 公共模型调用保护

**Files:**
- Modify: `ops/ai-agent/deepseek_chat_app.py`
- Test: `tests/backend-chat-limits.test.ts`
- Test: `tests/backend_chat_limits_test.py`

- [ ] 先写失败测试：CORS 非 wildcard、超长 message/system_prompt、附件数量/大小、IP/session 429、上下文 token 上限、provider 超时、未知模型拒绝。
- [ ] 增加 IP+session 固定窗口限流与 `Retry-After`、provider 并发和每日 token 预算；限制请求体、附件、历史条数/总字符。
- [ ] 为 provider 增加连接/读/整体超时，429/部分 5xx 有界退避，正文输出后不重试；错误改为稳定 code+request ID。
- [ ] 未知/禁用模型直接 400，不再静默回退；记录 requested/resolved model 和 fallback_reason（若有合法降级）。
- [ ] 使用 fake provider/search 验证 SSE、usage、错误、历史、429/超时，禁止真实 API 调用。

### Task 3: 摘要证据约束

**Files:**
- Modify: `scripts/digest-fetch.ts`
- Modify: `scripts/digest-sources/ai-anthropic.ts`
- Modify: `scripts/build-ai-index.ts`
- Test: `tests/digest-evidence.test.ts`

- [ ] 先写 title-only、元评论、无法回溯数字、空输出和异常回退测试。
- [ ] abstract 缺失/等于标题时不调用摘要模型；复用元评论检查，数字/单位必须可回溯来源。
- [ ] 保存 `summaryKind` 和原始 excerpt；只有通过校验的证据参与评分/精选，失败统一走有标记原文摘录。
- [ ] 不新增第二个 LLM 审查器，不改变 canonical URL 规则。

### Task 4: `refresh-us-macro` 期望状态调和与 degraded

**Files:**
- Modify: `.github/workflows/refresh-us-macro.yml`
- Modify: `tests/us-macro-workflow.test.ts`
- Test: `tests/automation-health.test.ts`

- [ ] 先写“push 成功/SCP 失败/重跑无 commit”场景，要求仍补偿同步；两个上游同时失败不得显示完整成功。
- [ ] 同步比较 main 快照 SHA 与生产 fallback SHA，独立于 env.committed；同步后读回 SHA 并调用真实 loader。
- [ ] 失败恢复备份、重新验收；上游失败 run 标为 failed/degraded，但保留旧好快照，不提交半成品。
- [ ] 用 YAML 行为 fixture 验证顺序，不靠纯字符串假装覆盖故障矩阵。

## 阶段 B：内容生命周期与数据质量

### Task 5: 翻译 sourceHash 与 expect 失败语义

**Files:**
- Modify: `scripts/translate-digest.ts`
- Modify: `.github/workflows/daily-digest.yml`
- Test: `tests/translate-digest.test.ts`
- Test: `tests/weekly-roundup-catchup.test.ts`

- [ ] `sourceHash=hash(zh 内容 + prompt/glossary 版本 + 翻译模型)`，缺失或不同才翻译；老文件按 `--limit` 回填。
- [ ] 无 key + expect 非零退出；目标失败不能被 continue-on-error 吞掉；写盘临时文件 + rename。
- [ ] 中文删除条目使英文失效，重复运行零调用，中文修订触发重译。

### Task 6: 事件产物、零事件和 provenance

**Files:**
- Modify: `.github/workflows/daily-digest.yml`
- Modify: `.github/workflows/weekly-roundup.yml`
- Modify: `scripts/build-ai-index.ts`
- Modify: `scripts/lib/ai-events.ts`
- Modify: `src/pages/ai/events.astro` 与 availability/导航/sitemap
- Test: `tests/ai-events.test.ts`

- [ ] 三处提交清单加入 `src/data/ai-events.json`，产物与仓库一致。
- [ ] 零事件显示诚实空状态并隐藏入口，不抛构建错误、不制造占位事件；生产测试不依赖固定 ID/日期。
- [ ] 保存可选 `publishedAt`、来源时区和 `discoveredAt`，未知保持未知；`latestObservation` 与 `bestScore` 分开，周报先选本周原始观测再去重。
- [ ] 建立 30–50 个版本化事件难例并统计 pairwise precision/recall，hostname 不叫独立求证。

### Task 7: RAG 与隐私边界

**Files:**
- Modify: `ops/ai-agent/deepseek_chat_app.py`
- Modify: `src/pages/site-knowledge.json.ts`
- Test: `tests/backend-chat-limits.test.ts`
- Test: `tests/site-utils.test.ts`

- [ ] 安全策略只能服务端固定；外部网页/附件/检索内容按不可信数据逐项限长。
- [ ] 会话保存原始问题和引用元数据，不保存整段 enriched prompt；返回稳定 source_id 并校验引用。
- [ ] 默认不存原查询，保存意图、长度、轮换盐哈希与保留期；删除覆盖 search/LLM 记录。
- [ ] 公共错误改稳定 code+request ID；静态知识增加 schema_version、内容日期、语言、许可。

## 阶段 C：自动化健康与渐进模块化

### Task 8: 健康记录、告警回执与写入协议

**Files:**
- Modify: `scripts/check-automation-health.mjs`
- Modify: `scripts/lib/freshness-issue.mjs`
- Modify: `scripts/lib/github-issues.mjs`
- Modify: `.github/workflows/site-audit.yml`
- Modify: `scripts/check-api-freshness.mjs`
- Test: `tests/automation-health.test.ts`
- Test: `tests/freshness-issue.test.ts`

- [ ] 记录 run_id/run_attempt、关键步骤 outcome、连续 degraded、产物版本和 fallback SHA；工作日 cron 按每天而非每周。
- [ ] 按来源+参考期+错误类别生成 fingerprint，内容不变不更新；未投递 payload 留 artifact 下轮重试。
- [ ] 审计分离 attemptedAt/completedAt，达到覆盖范围才写完成戳；API 陈旧走独立严格巡检，不与网站发布失败混用。
- [ ] 共用写入器协议：base SHA → 写锁 → fetch/rebase → 冲突失败 → 新基线重算 → 有界 push；报告/戳记优先 artifact 化。

### Task 9: 后端目录包同步与渐进拆分

**Files:**
- Modify: `scripts/sync-server-api.mjs`
- Create: `ops/ai-agent/chat/`（providers、retrieval、knowledge、attachments、session_store、service、routes）
- Modify: `ops/ai-agent/deepseek_chat_app.py`
- Test: `tests/sync-server-api.test.ts`
- Test: `tests/backend-chat-limits.test.ts`

- [ ] 先实现版本化目录包、manifest SHA、整包备份/上传/回滚，保留 `deepseek_chat_app:app` 和 systemd。
- [ ] 第一批抽 providers/retrieval/knowledge/attachments；第二批抽 session_store/service/routes；最后 market/community/admin/usage 和 HTML templates。
- [ ] 统一行情 SnapshotMeta/CacheEntry 和原子 last-good，各端点保留自己的 TTL/重试策略，不造全局框架。
- [ ] 每步保持 SSE、usage、错误、历史、引用、429/超时契约及现有同步安全网。

### Task 10: 行为测试、幂等与文档

**Files:**
- Modify: `scripts/digest-fetch.ts`
- Modify: `scripts/translate-digest.ts`
- Modify: `scripts/build-ai-index.ts`
- Modify: `scripts/wind/publisher.py`
- Modify: `tests/digest-idempotency.test.ts`
- Modify: `tests/sync-server-api.test.ts`
- Modify: `docs/operations.md`
- Modify: `docs/known-debt.md`
- Test: `tests/digest-collect.test.ts`
- Test: `tests/weekly-roundup-catchup.test.ts`
- Test: `tests/server-api-copy.test.ts`

- [ ] `planDigestRuns()` 只执行缺失项，force 传到 writer；force 真覆盖、普通模式零重复 LLM、both 只跑缺失一路。
- [ ] 一次运行一个 as_of，翻译按内容日期/路径；同输入生成两次及乱序一次字节一致，内容未变不写盘。
- [ ] fake sources/chat/SSH/provider 取代关键源码正则；将 Wind 离线 test_fetcher/test_quality 通过 node:test 接入 gate。
- [ ] operations 只留当前事实/runbook/待决策，历史移入 architecture；known-debt 活跃与 closed 分离。

### Task 11: 静态只读数据契约

**Files:**
- Modify: `src/pages/site-knowledge.json.ts`
- Create: `src/pages/api/ai/events.json.ts`
- Create: `src/pages/api/ai/models.json.ts`
- Create: `src/pages/api/ai/offers.json.ts`
- Modify: `src/components/AiAgentGuide.astro`
- Test: `tests/ai-resource-pages.test.ts`

- [ ] 只提供 `schema_version`、内容日期、语言、许可、来源 URL 和缓存/降级语义；无公共写 API、MCP、shell 或 Agent 编排。
- [ ] `/api/chat` 继续保持非稳定公共 Agent API；静态知识可复用构建期公开索引，不新增向量数据库。

## 阶段 D：最终验收

### Task 12: 全量门禁、部署与生产验收

- [ ] `git diff --check && npm run gate` 全绿，含行为测试、全站构建、SEO、重量、交互、无障碍和依赖审计。
- [ ] 后端使用目录包同步与整包回滚；12 接口、fallback SHA、drift、生产 API 新鲜度通过。
- [ ] 生产浏览器验证聊天 XSS/限流/错误、收藏、事件、模型、公开规则和 no-JS；检查控制台与错误码。
- [ ] 受控验证 refresh-us-macro 正常、幂等、SCP 失败补偿、冲突和上游矩阵；保存 run/SHA/loader 证据。
- [ ] pre-push、Build & Deploy 成功，生产 deploy-meta 与目标提交一致；不宣称未执行的工作流或实时上游已恢复。
