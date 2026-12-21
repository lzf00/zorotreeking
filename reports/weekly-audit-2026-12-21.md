# 每周巡检 2026-12-21

触发方式：部署时补跑（cron 为什么不靠谱见 scripts/weekly-audit.mjs 顶部注释）。

| 检查 | 结果 | 耗时 |
|---|---|---|
| 行情/宏观快照年龄 | 有告警 | 0.0s |
| 内容更新节奏 | 通过 | 0.0s |
| 自动化体检（workflow 是否还在跑） | 有告警 | 6.2s |
| 站外链接体检（分批） | 有告警 | 96.1s |
| 全量巡检（每页都真加载） | 通过 | 173.8s |
| 无障碍（模板轮转第 4/7 份 · 明暗两套） | 有告警 | 360.8s |

## 体积趋势

全量巡检 1465 页：中位 113 KB · p95 149.2 KB（基线 p95 224 KB） ✅ 无异常

## 行情/宏观快照年龄

```
  "stale": [
    {
      "file": "us-market-latest.json",
      "label": "美国宏观（BLS）",
      "ageDays": 10,
      "maxAgeDays": 7,
      "stale": true,
      "severity": "fail"
    }
  ]
}
::error title=行情快照过旧::美国宏观（BLS）（10 天）
```

## 内容更新节奏

```
内容新鲜度（北京时间 2026-12-21）

| 流水线 | 最新一篇 | 落后 | 篇数 | 结论 |
| --- | --- | --- | --- | --- |
| AI 日报 | 2026-12-21 | 0 天 | 434 | ✅ |
| 投资日报 | 2026-12-21 | 0 天 | 434 | ✅ |
| 投资复盘 | 2026-12-21 | 0 天 | 276 | ✅ |

内容流水线正常
```

## 自动化体检（workflow 是否还在跑）

```
| bulk-backfill.yml | event | 事件驱动 | 2026-06-26 | 178 天 | ✅ 最近成功 2026-06-26（178 天前） |
| daily-digest.yml | cron | 每 1 天 | 2026-12-21 | 0 天 | ✅ 最近成功 2026-12-21（0 天前） |
| deadlink-check.yml | cron | 每 7 天 | 2026-12-21 | 0 天 | ✅ 最近成功 2026-12-21（0 天前） |
| deploy.yml | mixed | 每 7 天 | — | — 天 | ⚠️ 有 10 次运行记录但一次都没成功（上游 workflow_run 没触发？） |
| digest-probe.yml | event | 事件驱动 | 2026-12-09 | 12 天 | ✅ 最近成功 2026-12-09（12 天前） |
| freshness-watch.yml | mixed | 每 1 天 | — | — 天 | ❌ 最近 3 次全部失败：failure / failure / failure |
| lighthouse-mobile.yml | mixed | 每 7 天 | 2026-12-21 | 0 天 | ✅ 最近成功 2026-12-21（0 天前） |
| lighthouse.yml | mixed | 每 1 天 | — | — 天 | ⚠️ 有 10 次运行记录但一次都没成功（上游 workflow_run 没触发？） |
| refresh-us-macro.yml | cron | 每 1 天 | 2026-12-21 | 0 天 | ✅ 最近成功 2026-12-21（0 天前） |
| site-audit.yml | mixed | 每 7 天 | 2026-12-21 | 0 天 | ✅ 最近成功 2026-12-21（0 天前） |
| weekly-roundup.yml | cron | 每 7 天 | 2026-12-13 | 7 天 | ✅ 最近成功 2026-12-13（7 天前） |
::error title=自动化体检::freshness-watch.yml 连续 3 次失败（failure）
```

## 站外链接体检（分批）

```
  "total": 900
}
外链 900 条 · 缓存命中 0 · 待抓 900
  已抓 100/900
  已抓 200/900
  已抓 300/900
  已抓 400/900
  已抓 500/900
  已抓 600/900
  已抓 700/900
  已抓 800/900
  已抓 900/900
```

## 全量巡检（每页都真加载）

```
状态码分布：200×1465
下载量：中位 113 KB / p95 155 KB / 最重 260 KB
     260 KB (23 请求)  /photo/hudieren/
     260 KB (23 请求)  /en/photo/hudieren/
     259 KB (23 请求)  /photo/mac1/
     258 KB (23 请求)  /en/photo/mac1/
     229 KB (33 请求)  /ai/digest-2026-12-20/
     228 KB (33 请求)  /ai/digest-2026-12-13/
     228 KB (33 请求)  /ai/digest-2026-12-21/
     228 KB (33 请求)  /en/ai/digest-2026-12-21/

明细：reports/audit-site-2026-12-21.jsonl
```

## 无障碍（模板轮转第 4/7 份 · 明暗两套）

```
✓ light /en/hike/
✓ dark  /en/hike/
✓ light /en/photo/
✓ dark  /en/photo/
✓ light /en/invest/digest-2026-05-14/
✓ dark  /en/invest/digest-2026-05-14/
✓ light /en/photo/baokemeng/
✓ dark  /en/photo/baokemeng/
✓ light /en/tag/ai-papers/
✓ dark  /en/tag/ai-papers/

100 次检查：2 失败 / 0 警告（--fail-on=error）→ a11y-report.json
```
