# 每周巡检 2026-12-07

触发方式：部署时补跑（cron 为什么不靠谱见 scripts/weekly-audit.mjs 顶部注释）。

| 检查 | 结果 | 耗时 |
|---|---|---|
| 行情/宏观快照年龄 | 有告警 | 0.0s |
| 内容更新节奏 | 通过 | 0.0s |
| 自动化体检（workflow 是否还在跑） | 有告警 | 5.1s |
| 站外链接体检（分批） | 有告警 | 58.8s |
| 全量巡检（每页都真加载） | 通过 | 167.9s |
| 无障碍（模板轮转第 2/7 份 · 明暗两套） | 有告警 | 294.7s |

## 体积趋势

全量巡检 1334 页：中位 114 KB · p95 125.3 KB（基线 p95 224 KB） ✅ 无异常

## 行情/宏观快照年龄

```
  "stale": [
    {
      "file": "etf-three-factor-latest.json",
      "label": "ETF 三因子分析",
      "ageDays": 10,
      "maxAgeDays": 5,
      "stale": true,
      "severity": "fail"
    }
  ]
}
::error title=行情快照过旧::ETF 三因子分析（10 天）
```

## 内容更新节奏

```
| 投资复盘 | 2026-12-07 | 0 天 | 256 | ✅ |

内部断档（这些日期该有产出但没有）：
- 投资复盘 2026-12-04（已错过良久，仅记录）
- AI 日报 2026-12-03（已错过良久，仅记录）
- 投资日报 2026-12-03（已错过良久，仅记录）
- 投资复盘 2026-12-03（已错过良久，仅记录）
- 投资复盘 2026-12-02（已错过良久，仅记录）
- 投资复盘 2026-12-01（已错过良久，仅记录）
- 投资复盘 2026-11-30（已错过良久，仅记录）

内容流水线正常
```

## 自动化体检（workflow 是否还在跑）

```
| bulk-backfill.yml | event | 事件驱动 | 2026-06-26 | 163 天 | ✅ 最近成功 2026-06-26（163 天前） |
| daily-digest.yml | cron | 每 1 天 | 2026-12-07 | 0 天 | ✅ 最近成功 2026-12-07（0 天前） |
| deadlink-check.yml | cron | 每 7 天 | 2026-11-30 | 6 天 | ✅ 最近成功 2026-11-30（6 天前） |
| deploy.yml | mixed | 每 7 天 | — | — 天 | ⚠️ 有 10 次运行记录但一次都没成功（上游 workflow_run 没触发？） |
| freshness-watch.yml | mixed | 每 1 天 | — | — 天 | ❌ 最近 3 次全部失败：failure / failure / failure |
| lighthouse-mobile.yml | mixed | 每 7 天 | 2026-12-07 | 0 天 | ✅ 最近成功 2026-12-07（0 天前） |
| lighthouse.yml | mixed | 每 1 天 | — | — 天 | ⚠️ 有 10 次运行记录但一次都没成功（上游 workflow_run 没触发？） |
| refresh-us-macro.yml | cron | 每 1 天 | 2026-12-07 | 0 天 | ✅ 最近成功 2026-12-07（0 天前） |
| site-audit.yml | mixed | 每 7 天 | 2026-12-07 | 0 天 | ✅ 最近成功 2026-12-07（0 天前） |
| weekly-roundup.yml | cron | 每 7 天 | 2026-11-08 | 28 天 | ❌ 最近 3 次全部失败：failure / failure / startup_failure |
::error title=自动化体检::freshness-watch.yml 连续 3 次失败（failure）
::error title=自动化体检::weekly-roundup.yml 连续 3 次失败（failure）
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
状态码分布：200×1334
下载量：中位 114 KB / p95 126 KB / 最重 261 KB
     261 KB (23 请求)  /photo/hudieren/
     260 KB (23 请求)  /en/photo/hudieren/
     259 KB (23 请求)  /photo/mac1/
     259 KB (23 请求)  /en/photo/mac1/
     224 KB (32 请求)  /ai/weekly-2026-W25/
     224 KB (32 请求)  /ai/weekly-2026-W26/
     224 KB (32 请求)  /ai/weekly-2026-W27/
     224 KB (32 请求)  /ai/hello-world/

明细：reports/audit-site-2026-12-07.jsonl
```

## 无障碍（模板轮转第 2/7 份 · 明暗两套）

```
✓ light /en/contact/
✓ dark  /en/contact/
✓ light /en/invest/digest/5/
✓ dark  /en/invest/digest/5/
✓ light /en/tag/
✓ dark  /en/tag/
✓ light /hike/travel/ali-central-loop-lhasa-lanzhou-2026/
✓ dark  /hike/travel/ali-central-loop-lhasa-lanzhou-2026/
✓ light /uses/
✓ dark  /uses/

82 次检查：2 失败 / 0 警告（--fail-on=error）→ a11y-report.json
```
