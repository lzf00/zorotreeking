# 每周巡检 2026-12-14

触发方式：部署时补跑（cron 为什么不靠谱见 scripts/weekly-audit.mjs 顶部注释）。

| 检查 | 结果 | 耗时 |
|---|---|---|
| 行情/宏观快照年龄 | 通过 | 0.0s |
| 内容更新节奏 | 通过 | 0.0s |
| 自动化体检（workflow 是否还在跑） | 通过 | 6.9s |
| 站外链接体检（分批） | 有告警 | 80.0s |
| 全量巡检（每页都真加载） | 通过 | 213.3s |
| 无障碍（模板轮转第 3/7 份 · 明暗两套） | 有告警 | 370.4s |

## 体积趋势

全量巡检 1416 页：中位 114 KB · p95 123.5 KB（基线 p95 224 KB） ✅ 无异常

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
内容新鲜度（北京时间 2026-12-14）

| 流水线 | 最新一篇 | 落后 | 篇数 | 结论 |
| --- | --- | --- | --- | --- |
| AI 日报 | 2026-12-13 | 1 天 | 418 | ✅ |
| 投资日报 | 2026-12-13 | 1 天 | 418 | ✅ |
| 投资复盘 | 2026-12-14 | 0 天 | 266 | ✅ |

内容流水线正常
```

## 自动化体检（workflow 是否还在跑）

```
| daily-digest.yml | cron | 每 1 天 | 2026-12-13 | 0 天 | ✅ 最近成功 2026-12-13（0 天前） |
| deadlink-check.yml | cron | 每 7 天 | 2026-12-07 | 6 天 | ✅ 最近成功 2026-12-07（6 天前） |
| deploy.yml | mixed | 每 7 天 | 2026-12-14 | 0 天 | ✅ 最近成功 2026-12-14（0 天前） |
| digest-probe.yml | event | 事件驱动 | 2026-12-09 | 5 天 | ✅ 最近成功 2026-12-09（5 天前） |
| freshness-watch.yml | mixed | 每 1 天 | 2026-12-13 | 0 天 | ✅ 最近成功 2026-12-13（0 天前） |
| lighthouse-mobile.yml | mixed | 每 7 天 | 2026-12-14 | 0 天 | ✅ 最近成功 2026-12-14（0 天前） |
| lighthouse.yml | mixed | 每 1 天 | 2026-12-14 | 0 天 | ✅ 最近成功 2026-12-14（0 天前） |
| refresh-us-macro.yml | cron | 每 1 天 | 2026-12-13 | 0 天 | ✅ 最近成功 2026-12-13（0 天前） |
| site-audit.yml | mixed | 每 7 天 | 2026-12-14 | 0 天 | ✅ 最近成功 2026-12-14（0 天前） |
| weekly-roundup.yml | cron | 每 7 天 | 2026-12-13 | 0 天 | ✅ 最近成功 2026-12-13（0 天前） |

✓ 自动化体检通过：每个 workflow 的最近成功都在自己的周期内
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
状态码分布：200×1416
下载量：中位 114 KB / p95 128 KB / 最重 260 KB
     260 KB (23 请求)  /photo/hudieren/
     260 KB (23 请求)  /en/photo/hudieren/
     259 KB (23 请求)  /photo/mac1/
     258 KB (23 请求)  /en/photo/mac1/
     228 KB (33 请求)  /ai/digest-2026-12-13/
     226 KB (32 请求)  /ai/weekly-2026-W25/
     226 KB (32 请求)  /ai/weekly-2026-W28/
     226 KB (32 请求)  /ai/weekly-2026-W29/

明细：reports/audit-site-2026-12-14.jsonl
```

## 无障碍（模板轮转第 3/7 份 · 明暗两套）

```
✓ light /en/hike/sample-route/
✓ dark  /en/hike/sample-route/
✓ light /en/privacy/
✓ dark  /en/privacy/
✓ light /invest/market-recap-2026-12-14/
✓ dark  /invest/market-recap-2026-12-14/
✓ light /photo/mac1/
✓ dark  /photo/mac1/
✓ light /tag/digest/5/
✓ dark  /tag/digest/5/

98 次检查：2 失败 / 0 警告（--fail-on=error）→ a11y-report.json
```
