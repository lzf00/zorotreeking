# ops/ai-agent — 站点后端（所有 `/api/*`）

`https://www.zorotreeking.online/api/*` 全部由这台机器上的一个 FastAPI 应用提供：

```
nginx  ──/api/…──▶  127.0.0.1:8800  ──▶  uvicorn deepseek_chat_app:app
```

它包括：行情（ETF 三因子 / 大盘指数 / 板块 / 情绪 / 美股宏观 / 基金净值 / 个股）、
AI 聊天挂件、文章反馈、留言板、访问统计、后台运维接口。

## 目录内容

| 文件 | 作用 |
|---|---|
| `deepseek_chat_app.py` | 整个后端应用（仓库里这份是**权威副本**） |
| `systemd/ai-agent.service` | 线上 `/etc/systemd/system/ai-agent.service` 的副本 |
| `systemd/ai-agent.service.d/etf-ops.conf` | 线上 drop-in，注入 ETF 运维目录等环境变量 |

镜像这一份的原因：2026-12 之前这段代码只活在那台机器的 `/opt/ai-agent/` 里，改了什么、
为什么改，仓库里查不到 —— 12-07 那次「东方财富按出口 IP 封禁」就是改完当场才有人知道。

## 目录与运行（服务器）

| 项目 | 值 |
|---|---|
| 代码目录 | `/opt/ai-agent` |
| Python | `/opt/ai-agent/venv/bin/python`（uvicorn） |
| 监听 | `127.0.0.1:8800`（不对外，经 nginx 反代） |
| 服务名 | `ai-agent.service`（`enabled`，机器重启自动拉起） |
| 环境变量 | `/opt/ai-agent/.env`（`EnvironmentFile`，**不进仓库**） |
| 日志 | `journalctl -u ai-agent -n 200 --no-pager` |

环境变量（只列名字，值在 `/opt/ai-agent/.env`）：
`ADMIN_TOKEN`、`ARK_API_KEY`、`DOUBAO_API_KEY`、`BOCHA_API_KEY`、
`US_MACRO_CONSENSUS_JSON`、`US_MACRO_FALLBACK_PATH`、`YINGJI_ENABLED`，
以及 drop-in 里的 `ETF_OPS_DIR` / `ETF_REGISTRY_PATH` / `ETF_STATUS_PATH` / `ETF_STATE_DB`。

## 改完怎么上线

一键同步（推荐）：`npm run sync:server-api` —— 比对 sha → 备份 → 上传 → `py_compile` →
重启 → 本机自检 → 12 条接口面探针，任何一步失败**自动回滚**到备份。
`npm run sync:server-api -- --check` 只查漂移（不一致退出 1）。

手工命令（脚本坏了时的退路）：

```bash
# 1. 在仓库里改 ops/ai-agent/deepseek_chat_app.py
# 2. 先备份线上那份（备份名带时间戳，出问题直接 mv 回去）
ssh root@110.40.142.199 'cp /opt/ai-agent/deepseek_chat_app.py \
  /opt/ai-agent/deepseek_chat_app.py.bak.$(date +%Y%m%d_%H%M%S)'

# 3. 同步 + 语法检查 + 重启
scp ops/ai-agent/deepseek_chat_app.py root@110.40.142.199:/opt/ai-agent/deepseek_chat_app.py
ssh root@110.40.142.199 '/opt/ai-agent/venv/bin/python -m py_compile /opt/ai-agent/deepseek_chat_app.py \
  && systemctl restart ai-agent && sleep 5 && systemctl is-active ai-agent'

# 4. 验一遍接口面（12 条，退出码 0 才算过）
node scripts/verify-api-surface.mjs --base=https://www.zorotreeking.online
```

**不要** 只改服务器不回收仓库 —— 下一个人看到的就是两份不一样的代码。
反向也一样：如果线上临时排障改过，记得把改动补回这份副本。

## 已知坑

| 坑 | 表现 | 现有解法 |
|---|---|---|
| 东方财富按出口 IP 封禁 | `/api/market/indices` 回 `ok:false` + `RemoteDisconnected`，同一 URL 换个出口 IP 正常 | 代码里有腾讯行情备用源 `_fetch_tencent_indices()`，返回体带 `"source":"tencent"` |
| 重启后内存缓存清空 | 重启瞬间上游又抽风时，接口没有任何可回退数据 | `_market_cache` 之外还把"最近一次成功"落盘到 `/opt/ai-agent/indices-last-good.json` |
| 腾讯源没有纳斯达克100 | 腾讯 `usNDX` 空返回 | 用新浪 `gb_$ndx` 补上（`_fetch_sina_indices`），现在 7/7 |
