# 生产服务器 chou 开发权限与分级清理设计

- 日期：2026-12-23
- 状态：账号隔离、清理、朋友公钥安装及真实 SSH/隧道验收均已完成；临时验收凭证已撤销
- 服务器：`root@110.40.142.199`，OpenCloudOS 9.4，4 vCPU / 3.6GiB 内存 / 40GB 系统盘
- 范围：只读巡检、创建锁定普通账号、准备 `/root/chou` 与新手说明、验证隔离；清理由用户另行逐项确认

## 1. 已实测的服务器状态

巡检时间为 2026-12-23 17:52–17:55（北京时间），全程只读。

| 项目 | 实测 | 判断 |
|---|---|---|
| 负载 | load average 约 0.11；vmstat 大部分时间 CPU 91–99% idle | CPU 充足 |
| 内存 | 3.6GiB 总量，约 2.1GiB available | 当前可用内存足够 |
| Swap | 约 960MiB 已用；vmstat 和 sar 采样期间持续换页均为 0 | 有历史换页但无当前抖动，不执行 swapoff |
| 磁盘 | 27GB / 40GB，68%；剩余约 14GB；inode 使用 2% | 无紧急风险，有明确日志回收空间 |
| 核心服务 | nginx、docker、ai-agent、sshd 均 active/enabled，nginx -t 通过 | 不需要重启或修复 |
| 失败服务 | 仅 ipmi.service；腾讯云 VM 无对应硬件 | 与网站无关，不借清理名义修改 |
| Docker | 10 个运行中容器，1 个 Created 状态的 traillens-caddy | 不停容器、不动卷 |
| 当前账号 | 可登录 shell 仅 root 和 lighthouse；chou 不存在 | 可以新建 chou，无命名冲突 |
| 目标目录 | `/root/chou` 已存在、为空、root:root 755；`/root` 为 root:root 550 | 必须精细授权，不能给整个 `/root` 读权限 |

当前全局 SSH 允许 root 公钥和密码登录。本任务不修改 root 或其他已有用户的登录策略，避免误锁现有部署和运维链路。

## 2. 权限隔离方案选择

采用用户已批准的方案 A：普通用户 + 精细 ACL。

不采用 `/home/chou` 替代工作区，因为用户明确指定 `/root/chou`。不采用 Docker/虚拟机作为朋友开发环境，因为当前机器只有 3.6GiB 内存，新手场景不需要额外的容器编排和资源开销。

这是文件、权限和进程属主层面的基础隔离，不声称提供 CPU、内存或磁盘硬配额。朋友不能以 root 身份操作系统服务，但同机开发仍共享整机资源；若以后运行高负载任务，应另立资源限额或独立实例设计。

## 3. 账号与目录设计

### 3.1 普通账号

- 用户名：`chou`；home：`/home/chou`；shell：`/bin/bash`。
- 使用系统 `useradd` 创建 home，不手工伪造 `/etc/passwd`。
- 密码保持锁定，不生成或传播密码。
- 不加入 `wheel`、`docker` 或其他特权组。
- 不配置 sudo 规则；`sudo -n -l` 应失败，root 还必须通过 `sudo -l -U chou` 核对明确的拒绝输出，排除“仅因缺少交互认证而失败”。实测 sudo 1.9.15 即使打印拒绝也可能返回 0，因此只信明确文本，不依赖返回码。
- 用户先建但无 `authorized_keys`，因此不能 SSH 登录；朋友公钥后补时再单独验证真实登录。

### 3.2 工作区和 `/root` ACL

- `/home/chou`：owner `chou:chou`，mode 700。
- `/root/chou`：owner `chou:chou`，mode 700。
- `/root` 只对 `chou` 增加 execute-only ACL：`u:chou:--x`；不给 r，不修改 owner，不给 other 权限。
- `/root/chou` 的目录权限允许朋友读写执行自己的内容；`/root` 的 ACL 只允许路径穿越。
- 不修改 `/www`、`/opt`、`/etc`、Docker socket、数据库、nginx 或现有服务文件权限。

预期结果：朋友可以 `cd /root/chou` 并创建项目，但 `ls /root`、读取 `/root/.ssh`、写入其他业务目录均失败。已知且本身为 world-readable 的 root 配置文件仍可能被按路径读取，本方案承诺的是最小写权限和非特权开发，不是对整机所有信息的保密沙箱。

## 4. SSH 限制与安全应用

为 `chou` 配置独立的 Match User 规则：

```text
AuthenticationMethods publickey
PasswordAuthentication no
KbdInteractiveAuthentication no
AllowAgentForwarding no
X11Forwarding no
AllowTcpForwarding local
AllowStreamLocalForwarding no
PermitOpen 127.0.0.1:43000
PermitListen none
```

含义：

- 只允许公钥，禁止密码和键盘交互密码；
- 禁止把本地 SSH agent 转发到服务器，禁止 X11；
- 禁止 Unix socket 转发和远程监听转发；本地 TCP 转发只允许目标 `127.0.0.1:43000`；
- 不提供 root、Docker、系统服务或公网部署能力。

实施前必须读取 `/etc/ssh/sshd_config` 和现有 drop-in 的 Include/Match 顺序。若使用 `/etc/ssh/sshd_config.d/99-chou.conf`，在 Match User 块后以 `Match all` 正确终止，避免把后续全局配置误吸入 chou 块。

应用顺序：

1. 备份本次新增或修改的 SSH 配置；
2. 写规则后先执行 `sshd -t`；
3. 用 `sshd -T -C user=chou,host=localhost,addr=127.0.0.1` 验证 chou 的 effective config；
4. 同时验证 root 的 effective config 未被本次 Match 块改变；
5. 只有全部通过才 `systemctl reload sshd`；任何错误都不 reload。

不使用 `systemctl restart sshd`，不关闭当前 root 会话，不修改防火墙和云安全组。

## 5. 新手开发说明

说明文件最终写入 `/root/chou/README_FIRST.md`，并在本地保存 `/Users/liuzf/Documents/Zoro_AI/chou开发说明.md` 供用户直接转发。内容使用中文，至少包含：

1. 当前状态：公钥未安装前无法登录，不需要也不要索要密码；
2. 朋友在自己的 Windows PowerShell / macOS / Linux 终端生成 Ed25519 密钥，只发送 `.pub` 文件；
3. 公钥安装后使用 `ssh chou@110.40.142.199`，工作区命令 `cd /root/chou`；
4. 已实测工具版本：Git 2.43.7、Node 18.20.8、Python 3.11.6；若项目要求更高版本，不升级系统 Node，联系管理员使用用户级工具链；
5. 新项目放置、Git 初始化/提交、Python venv 或现有 Node 项目依赖安装的基本命令；
6. 开发服务只绑定 `127.0.0.1:43000`；本地使用 `ssh -L 43000:127.0.0.1:43000 chou@110.40.142.199` 后访问 `http://localhost:43000`；
7. Ctrl+C 停止前台服务，只查看和终止自己的 PID，不使用 `killall`、不操作系统进程；
8. `.env` 权限 600、不提交密钥、不把密码写进 README；
9. 禁止 sudo、Docker、nginx、systemctl、数据库和其他目录操作；不使用 `rm -rf`、`git reset --hard` 等高危命令；
10. 需要公网端口、安装系统包、使用更高 Node、部署上线或排查他人服务时联系管理员。

说明中不写任何现有私钥、密码、API Key、部署路径密钥或其他用户凭证。

## 6. 验证与回滚

### 6.1 账号和 ACL

- `getent passwd chou` 返回预期 home 和 bash；
- `passwd -S chou` 显示锁定；没有 wheel/docker/sudo 权限；
- `/home/chou` 与 `/root/chou` owner/mode 符合设计；
- `getfacl /root` 只新增 `user:chou:--x`，other 仍无权限；
- 以 chou 身份在工作区创建、读取、修改和删除一个测试文件；
- chou 能进入工作区，但不能列出 `/root`、读取 `/root/.ssh`、写 `/www`、`/opt`、`/etc` 或访问 Docker socket；
- 负权限测试必须覆盖实际站点目录/current、AI 后端及源码、wind/traillens/law_firm 工作目录、nginx 站点配置、sshd 配置、passwd、sudoers 和 Docker socket；先确认测试目标存在，避免路径不存在造成假绿；
- 测试结束后只删除本次创建的临时测试文件，保留说明文件。

### 6.2 开发端口

以 chou 身份临时启动绑定 `127.0.0.1:43000` 的只读测试 HTTP 服务，root 从本机 curl 验证后由 `timeout 15s` 自动终止并确认端口无残留。确认不能通过 `PermitListen` 开放远程转发；公钥未安装前不声称真实 SSH 登录已验收。

### 6.3 回滚

- SSH 检查失败：不 reload；已 reload 后发现异常则移除本次 drop-in、重新 `sshd -t` 并 reload。
- ACL 异常：只撤销 `chou` 在 `/root` 的 ACL，不递归修改 `/root`。
- 不自动 `userdel -r`，不删除 `/root/chou`，避免误删朋友后续数据。
- 账号未安装公钥前始终无外部登录能力。

## 7. 分级清理候选（原始设计阶段；后续明确授权及结果见第 9 节）

### 7.1 高置信度、可形成持续策略

| 对象 | 当前占用 | 推荐方式 | 预计净回收 |
|---|---:|---|---:|
| systemd journal | 4.0GB | `journalctl --vacuum-size=1G`，并设置 SystemMaxUse=1G | 约 3GB |
| messages / secure / cron | 2.16GB / 1.98GB / 149MB | 用 logrotate 正确轮转、压缩、限制单文件和保留份数；不能直接 rm 活跃文件 | 约 3.5–4GB |
| BT 面板 error.log / task.log | 1.05GB / 81MB | copytruncate 轮转，限制 100MB、保留 3 份并压缩 | 约 1GB |
| Docker 未使用 build cache | 约 500MB 可回收 | 仅 `docker builder prune` 的未使用缓存；不动镜像、容器和卷 | 约 500MB |
| pip / npm / dnf 缓存 | 113MB / 29MB / 67MB | 使用各自缓存清理命令，不删除项目依赖 | 约 200MB |

合计估计约 7–9GB，实际以执行前后 `df` 和工具输出为准。轮转前保留配置备份，验证 rsyslog、面板、nginx 和业务服务仍正常。

### 7.2 需逐项确认，不做 blanket prune

- Docker 未使用镜像约 948MB：主要是 law_firm_oa_demo 的历史版本；先保留当前和最近回滚版本，再按精确 image ID 选择。
- 面板每日 zip 备份约 15 份，每份 8.9MB：可制定保留 7–14 天策略，但收益小，不优先。
- `/root/.cache/wind-aifinmarket` 431MB：可能服务每日行情任务，未确认读写前不清。
- `/www/backup/nginxBak` 13.3MB：是回滚资料，不按“旧文件”删除。

### 7.3 明确不动

- 站点 6 个 release（约 1.6GB）：现有 keep=6 是有意的回滚策略；
- 当前 10 个运行容器、Created 的 traillens-caddy、全部 Docker volume 和数据库；
- 当前内核 + 上一内核；
- swap、防火墙、云安全组、sshd 全局策略；
- `/opt/ai-agent` 的历史代码备份和 `/opt/wind-recap` 业务文件；
- ipmi.service；它是 VM 无硬件导致的失败，不是垃圾文件。

## 8. 非目标与完成边界

- 不自动清理任何文件，不停止业务服务，不重装系统，不升级 Node/Python。
- 不授予 root、sudo、Docker、数据库或公网部署权限，不主动提供或复制其他用户凭证；world-readable 文件的保密边界按第 3.2 节如实说明。
- 公钥未补前，完成标准是“锁定账号 + 隔离目录 + 说明文件 + 本地身份权限验证通过”，不是“朋友已能登录”。
- 真实 SSH 登录和公钥吊销流程仍待朋友公钥；清理已在用户后续明确授权高置信度范围后执行，结果见第 9 节。

## 9. 2026-12-24 实施结果

### 9.1 账号与说明

- 已创建 `chou`（UID 1003），密码状态 LK，仅属于 `chou` 组；无 sudo、Docker 或系统服务权限。
- `/home/chou` 与 `/root/chou` 均为 `chou:chou` 700；`/root` 仅新增 `user:chou:--x`，other 仍为 `---`。
- 说明已写入 `/root/chou/README_FIRST.md`，为 `chou:chou` 600；本地副本为 `/Users/liuzf/Documents/Zoro_AI/chou开发说明.md`，两者安装时逐字节一致。
- 已应用 `/etc/ssh/sshd_config.d/99-chou.conf`，root effective config 前后完全一致；额外补上 `AllowStreamLocalForwarding no`。
- 完整正负权限脚本和 127.0.0.1:43000 临时 HTTP 测试通过；临时服务已退出。无公钥登录实测为 Permission denied (publickey)。

### 9.2 用户随后明确授权的高置信度清理

| 项目 | 结果 |
|---|---|
| 系统盘 | 27GB / 40GB、67% → 18GB / 40GB、45%；可用空间约 14GB → 23GB |
| `/var/log` | 8.3GB → 1.4GB |
| BT 面板日志目录 | 约 1.3GB → 109MB |
| journal | 应用 1GB 上限后自动缩减到 972.4MB；后续显式 vacuum 无需再删除归档 |
| syslog | messages、secure、cron 通过独立 logrotate 配置 copytruncate + 压缩，保留 7 份，maxsize 100M |
| BT 面板日志 | error.log、task.log 通过独立 logrotate 配置 copytruncate + 压缩，保留 3 份，maxsize 100M |
| Docker | 仅清理 500MB 未使用 build cache；镜像仍为 35，容器 11（运行 10），卷 6 |
| pip / npm / dnf | 缓存分别降至约 36KB / 1.9MB / 4.6MB |

新增持久配置：`/etc/systemd/journald.conf.d/99-zoro-cleanup.conf`、`/etc/logrotate.d/zoro-syslog`、`/etc/logrotate.d/zoro-bt-panel`。

清理后 rsyslog 和 journal 实际写入测试通过，nginx、Docker、AI Agent、SSH、rsyslog、BT 面板均 active，nginx -t 通过。生产首页和 deploy-meta 为 HTTP 200，market/sentiment HTTP 200 且包含 breadth。chou 完整验收再次通过。

清理期间既有自动部署将 current 从 37c617b1 切到后续自动提交 a3434271；最终 current 与生产 meta 均为 a3434271，previous 为 37c617b1，Git 祖先关系已核实，不是清理步骤改写 release。

未触碰未使用 Docker 镜像、站点 release、业务备份、数据库、卷、swap、防火墙、root SSH 策略和 wind 缓存。

## 10. 2026-12-24 朋友公钥安装与真实登录验收

- 朋友公钥指纹：`SHA256:0mV/cNWyGNmgl782CSthflVdUa3bX87AkiOZqhmLFeU`，算法 ED25519。
- 最终 `/home/chou/.ssh/authorized_keys` 仅一行，为上述朋友公钥；owner `chou:chou`，mode 600，父目录 `.ssh` 为 700。
- 为不接触朋友私钥，验收时临时加入一把本机生成的 ED25519 测试钥匙，完成验证后恢复为朋友公钥唯一授权，并实测临时钥匙登录失败；本机临时私钥已删除。
- 真实 SSH 登录确认用户为 chou、home 为 `/home/chou`，可进入 `/root/chou` 并读取说明；不能列出 `/root`、修改站点/AI 源码或使用 sudo。
- 真实 `ssh -L 43000:127.0.0.1:43000` 返回 HTTP 200，内容与说明逐字节一致；尝试转发到 8800 时客户端连接被重置，SSH 日志明确为 `administratively prohibited`。
- 测试结束后本机和服务器的 43000/43001 监听均关闭，无测试服务残留。
- 本地及服务器说明均更新为“公钥已安装”，并记录公钥指纹；两份文件再次逐字节一致。
- 最终 SSH、nginx、Docker、AI Agent、rsyslog 均 active，sshd -t 通过，root 登录未改变。生产首页 200；行情接口曾短暂出现既有 `partial` 降级，复查已恢复 `breadth`，未借公钥任务修改业务逻辑。
