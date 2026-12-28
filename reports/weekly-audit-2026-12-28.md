# 每周巡检 2026-12-28

触发方式：部署时补跑（cron 为什么不靠谱见 scripts/weekly-audit.mjs 顶部注释）。

| 检查 | 结果 | 耗时 |
|---|---|---|
| 行情/宏观快照年龄 | 通过 | 0.0s |
| 内容更新节奏 | 通过 | 0.0s |
| 自动化体检（workflow 是否还在跑） | 有告警 | 4.9s |
| 站外链接体检（分批） | 有告警 | 67.1s |
| 全量巡检（每页都真加载） | 有告警 | 260.7s |
| 无障碍（模板轮转第 5/7 份 · 明暗两套） | 有告警 | 393.4s |

## 体积趋势

全量巡检 1622 页：中位 114 KB · p95 127 KB（基线 p95 224 KB） ⚠️ 1 页加载失败

## 行情/宏观快照年龄

```
    },
    {
      "file": "etf-three-factor-latest.json",
      "label": "ETF 三因子分析",
      "ageDays": 3,
      "maxAgeDays": 5,
      "stale": false,
      "severity": "fail"
    }
  ],
  "stale": []
}
```

## 内容更新节奏

```
内容新鲜度（北京时间 2026-12-28）

| 流水线 | 最新一篇 | 落后 | 篇数 | 结论 |
| --- | --- | --- | --- | --- |
| AI 日报 | 2026-12-28 | 0 天 | 448 | ✅ |
| 投资日报 | 2026-12-28 | 0 天 | 448 | ✅ |
| 投资复盘 | 2026-12-28 | 0 天 | 286 | ✅ |

内容流水线正常
```

## 自动化体检（workflow 是否还在跑）

```
| daily-digest.yml | cron | 每 1 天 | 2026-12-28 | 0 天 | ✅ 最近成功 2026-12-28（0 天前） |
| deadlink-check.yml | cron | 每 7 天 | 2026-12-28 | 0 天 | ✅ 最近成功 2026-12-28（0 天前） |
| deploy.yml | mixed | 每 7 天 | 2026-12-28 | 0 天 | ✅ 最近成功 2026-12-28（0 天前） |
| digest-probe.yml | event | 事件驱动 | 2026-12-09 | 19 天 | ✅ 最近成功 2026-12-09（19 天前） |
| freshness-watch.yml | mixed | 每 1 天 | — | — 天 | ❌ 最近 3 次全部失败：failure / failure / failure |
| lighthouse-mobile.yml | mixed | 每 7 天 | 2026-12-28 | 0 天 | ✅ 最近成功 2026-12-28（0 天前） |
| lighthouse.yml | mixed | 每 1 天 | 2026-12-28 | 0 天 | ✅ 最近成功 2026-12-28（0 天前） |
| refresh-us-macro.yml | cron | 每 1 天 | 2026-12-28 | 0 天 | ✅ 最近成功 2026-12-28（0 天前） |
| site-audit.yml | mixed | 每 7 天 | 2026-12-28 | 0 天 | ✅ 最近成功 2026-12-28（0 天前） |
| weekly-roundup.yml | cron | 每 7 天 | 2026-12-13 | 15 天 | ❌ 逾期：期望每 7 天一次，实际 15 天没有成功 |
::error title=自动化体检::freshness-watch.yml 连续 3 次失败（failure）
::error title=自动化体检::weekly-roundup.yml 逾期 15 天没有成功运行（期望每 7 天）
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
     235 KB (35 请求)  /ai/digest-2026-12-28/
     234 KB (35 请求)  /ai/digest-2026-12-21/
     232 KB (35 请求)  /ai/digest-2026-12-13/

失败页（前 20）：
  /ai/digest-2026-07-20/
    导航失败: page.goto: Timeout 25000ms exceeded.
Call log:
  - navigating to "http://127.0.0.1:38973/ai/digest-2026-07-20/", waiting until "load"


明细：reports/audit-site-2026-12-28.jsonl
```

## 无障碍（模板轮转第 5/7 份 · 明暗两套）

```
      #main-content — Document has more than one main landmark
      #main-content — The landmark must have a unique aria-label, aria-labelledby, or title to make landmarks distinguishable
✗ dark  /invest/us-market/watch/2026-12-18/  landmark-main-is-top-level×1 landmark-no-duplicate-main×1 landmark-unique×1
      .max-w-4xl — The main landmark is contained in another landmark.
      #main-content — Document has more than one main landmark
      #main-content — The landmark must have a unique aria-label, aria-labelledby, or title to make landmarks distinguishable
✓ light /en/photo/baokemeng/
✓ dark  /en/photo/baokemeng/
✓ light /en/tag/ai-papers/
✓ dark  /en/tag/ai-papers/

102 次检查：2 失败 / 2 警告（--fail-on=error）→ a11y-report.json
```
