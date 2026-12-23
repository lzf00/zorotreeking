# chou 最小权限开发账号与新手说明 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在生产服务器上建立尚无登录凭证的 `chou` 普通账号和 `/root/chou` 独立工作区，限制 SSH 与开发端口，并交付可供新手直接执行的中文说明。

**Architecture:** 账号、文件 ACL 和单用户 SSH Match 块分别实施、分别验证；账号密码锁定且没有 authorized_keys，因此实施期间无外部登录入口。清理只输出候选，不在本计划执行。所有 root SSH 操作通过现有部署密钥完成，不修改 root 的登录策略。

**Tech Stack:** OpenCloudOS 9.4、OpenSSH、POSIX ACL、systemd、Python 3.11 临时 HTTP 服务、Bash 验证脚本。

---

### Task 1: 刷新现场并先写失败的服务器验收脚本

**Files:**
- Read remotely: `/etc/ssh/sshd_config`, `/etc/ssh/sshd_config.d/*`
- Create locally: `/tmp/chou_verify_remote.sh`
- Create locally: `/tmp/chou-root-sshd-before.txt`, `/tmp/chou-root-acl-before.txt`
- Verify remotely: `/root/chou`, `/home/chou`

- [ ] **Step 1: 再次确认账号、空目录和端口没有漂移**

Run locally:

```bash
SSH=(ssh -i "$HOME/.ssh/deploy_key" -o BatchMode=yes -o ConnectTimeout=10 root@110.40.142.199)
"${SSH[@]}" 'set -eu
  if getent passwd chou >/dev/null; then echo "ABORT: chou already exists"; exit 2; fi
  test -d /root/chou
  test "$(find /root/chou -mindepth 1 -maxdepth 1 | wc -l)" -eq 0
  test "$(stat -c %U:%G /root/chou)" = root:root
  if ss -lnt | awk '\''$4 ~ /:43000$/ {found=1} END{exit found?0:1}'\''; then echo "ABORT: 43000 already listening"; exit 2; fi
  command -v useradd; command -v setfacl; command -v runuser; command -v sshd
  stat -c "%n %U:%G %a" /root /root/chou
'
```

Expected: `chou` 不存在、`/root/chou` 为空、43000 未监听，所有必需命令存在。任何 ABORT 都停止，不覆盖现有内容。

- [ ] **Step 2: 保存 SSH 与 ACL 基线并读取 Include/Match 顺序**

Run:

```bash
"${SSH[@]}" 'sshd -T -C user=root,host=localhost,addr=127.0.0.1' > /tmp/chou-root-sshd-before.txt
"${SSH[@]}" 'getfacl -p /root' > /tmp/chou-root-acl-before.txt
"${SSH[@]}" 'for f in /etc/ssh/sshd_config /etc/ssh/sshd_config.d/*.conf; do
  test -f "$f" || continue
  echo "===== $f ====="
  awk 'NF && $1 !~ /^#/ {print FNR ":" $0}' "$f"
done'
```

Expected: 看清 Include 的位置以及现有 Match 块；若已有 chou 规则或 `99-chou.conf`，停止并审查，不覆盖。

- [ ] **Step 3: 写只读为主的验收脚本**

Create `/tmp/chou_verify_remote.sh`：

```bash
#!/usr/bin/env bash
set -euo pipefail
fail() { echo "FAIL: $*" >&2; exit 1; }
expect_no() { if "$@" >/dev/null 2>&1; then fail "unexpected success: $*"; fi; }

getent passwd chou
passwd -S chou | awk '$2 == "LK" {ok=1} END{exit ok?0:1}'
test "$(stat -c %U:%G /home/chou)" = chou:chou
test "$(stat -c %a /home/chou)" = 700
test "$(stat -c %U:%G /root/chou)" = chou:chou
test "$(stat -c %a /root/chou)" = 700
test -s /root/chou/README_FIRST.md
getfacl -p /root | awk '$1 == "user:chou:--x" {ok=1} END{exit ok?0:1}'
getfacl -p /root | awk '$1 == "other::---" {ok=1} END{exit ok?0:1}'
id -nG chou | awk '{for(i=1;i<=NF;i++) if($i=="wheel" || $i=="docker") exit 1}'

runuser -u chou -- bash -c 'cd /root/chou && test "$(pwd)" = /root/chou'
test -d /root/.ssh
protected_paths=(/www /www/wwwroot/zorotreeking /www/wwwroot/zorotreeking/current /www/server/panel/vhost/nginx/zorotreeking.conf /opt /opt/ai-agent /opt/ai-agent/deepseek_chat_app.py /opt/wind-recap /opt/traillens /opt/law_firm_oa /etc /etc/ssh/sshd_config /etc/passwd /etc/sudoers /var/run/docker.sock)
for protected_path in "${protected_paths[@]}"; do test -e "$protected_path" || fail "missing protected test path: $protected_path"; done
expect_no runuser -u chou -- ls /root
expect_no runuser -u chou -- ls /root/.ssh
expect_no runuser -u chou -- test -w /www
expect_no runuser -u chou -- test -w /www/wwwroot/zorotreeking
expect_no runuser -u chou -- test -w /www/wwwroot/zorotreeking/current
expect_no runuser -u chou -- test -w /www/server/panel/vhost/nginx/zorotreeking.conf
expect_no runuser -u chou -- test -w /opt
expect_no runuser -u chou -- test -w /opt/ai-agent
expect_no runuser -u chou -- test -w /opt/ai-agent/deepseek_chat_app.py
expect_no runuser -u chou -- test -w /opt/wind-recap
expect_no runuser -u chou -- test -w /opt/traillens
expect_no runuser -u chou -- test -w /opt/law_firm_oa
expect_no runuser -u chou -- test -w /etc
expect_no runuser -u chou -- test -w /etc/ssh/sshd_config
expect_no runuser -u chou -- test -w /etc/passwd
expect_no runuser -u chou -- test -w /etc/sudoers
expect_no runuser -u chou -- test -w /var/run/docker.sock
expect_no runuser -u chou -- sudo -n -l
sudo_output=$(sudo -l -U chou 2>&1 || true)
printf '%s\n' "$sudo_output"
if ! printf '%s\n' "$sudo_output" | awk 'BEGIN{IGNORECASE=1} /not allowed|may not run|not permitted/{ok=1} END{exit ok?0:1}'; then fail 'sudo output did not explicitly deny chou'; fi

test ! -e /root/chou/.chou-permission-test
runuser -u chou -- touch /root/chou/.chou-permission-test
runuser -u chou -- bash -c 'printf "write-ok\n" > /root/chou/.chou-permission-test'
test "$(cat /root/chou/.chou-permission-test)" = write-ok
rm -f -- /root/chou/.chou-permission-test
test ! -e /root/chou/.chou-permission-test

check_sshd() {
  local option="$1" expected="$2" actual
  actual=$(sshd -T -C user=chou,host=localhost,addr=127.0.0.1 | awk -v key="$option" '$1 == key {$1=""; sub(/^ /,""); print}')
  test "$actual" = "$expected" || fail "$option expected=$expected actual=$actual"
}
check_sshd authenticationmethods publickey
check_sshd passwordauthentication no
check_sshd kbdinteractiveauthentication no
check_sshd allowagentforwarding no
check_sshd x11forwarding no
check_sshd allowtcpforwarding local
check_sshd allowstreamlocalforwarding no
check_sshd permitopen '127.0.0.1:43000'
check_sshd permitlisten none
sshd -t
echo 'PASS: chou account, ACL, negative permissions, guide and SSH policy'
```

The only deletion is the fixed file `/root/chou/.chou-permission-test`; the script first asserts that it did not exist. No business path is deleted.

- [ ] **Step 4: 观察预期 RED**

Run locally:

```bash
"${SSH[@]}" 'bash -s' < /tmp/chou_verify_remote.sh
```

Expected: FAIL，最早失败点是 `getent passwd chou`，因为账号尚未创建。失败发生在任何服务器修改之前。

### Task 2: 创建锁定普通账号与最小 ACL

**Files:**
- Create remotely: `/home/chou`, `/home/chou/.ssh`
- Modify remotely: `/root/chou` owner/mode
- Modify remotely: `/root` single-user ACL only

- [ ] **Step 1: 创建账号，但不创建任何登录凭证**

Run:

```bash
"${SSH[@]}" 'set -euo pipefail
  ! getent passwd chou >/dev/null
  test -d /root/chou
  test "$(find /root/chou -mindepth 1 -maxdepth 1 | wc -l)" -eq 0
  useradd --create-home --home-dir /home/chou --shell /bin/bash chou
  passwd -l chou
  chown chou:chou /home/chou
  chmod 700 /home/chou
  install -d -o chou -g chou -m 700 /home/chou/.ssh
  test ! -e /home/chou/.ssh/authorized_keys
'
```

Expected: 普通账号存在、密码锁定、没有 authorized_keys。不设置密码、不加入 wheel/docker、不写 sudoers。

- [ ] **Step 2: 只授予工作区和 `/root` 穿越权限**

Run:

```bash
"${SSH[@]}" 'set -euo pipefail
  chown chou:chou /root/chou
  chmod 700 /root/chou
  setfacl -m u:chou:--x /root
  stat -c "%n %U:%G %a" /root /root/chou /home/chou
  getfacl -p /root
'
```

Expected: `/root` owner/mode 仍显示 root:root 550，唯一新增 ACL 为 `user:chou:--x`；`/root/chou` 为 chou:chou 700。

- [ ] **Step 3: 验证基础账号，暂不声称 SSH 已完成**

Run:

```bash
"${SSH[@]}" 'set -eu
  getent passwd chou
  passwd -S chou
  id chou
  runuser -u chou -- bash -c "cd /root/chou && pwd"
  if runuser -u chou -- ls /root >/dev/null 2>&1; then echo "FAIL: /root listing allowed"; exit 1; fi
  if runuser -u chou -- sudo -n -l >/dev/null 2>&1; then echo "FAIL: sudo allowed"; exit 1; fi
'
```

Expected: `/root/chou` 可进入，`/root` 列表和 sudo 失败。SSH Match 尚未配置，完整验收仍应保持 RED。

### Task 3: 写并安装新手开发说明

**Files:**
- Create locally: `/Users/liuzf/Documents/Zoro_AI/chou开发说明.md`
- Create remotely: `/root/chou/README_FIRST.md`

- [ ] **Step 1: 创建不含凭证的中文说明**

Create `/Users/liuzf/Documents/Zoro_AI/chou开发说明.md`：

````md
# 你的服务器开发说明（先读这一份）

## 现在能不能登录？

账号叫 `chou`，专用目录是 `/root/chou`。第一次交付时还没有安装你的 SSH 公钥，所以暂时不能登录，也没有密码。

不要向任何人发送私钥、密码或 API Key。你只需要把下面生成的 `.pub` 公钥发给管理员。

## 第一步：在自己的电脑上生成公钥

Windows 打开 PowerShell；macOS/Linux 打开“终端”。输入：

```bash
ssh-keygen -t ed25519 -C "chou"
```

询问保存位置时直接回车使用默认值。密码短语可以自行设置并妥善保存。

如果提示 `id_ed25519` 已存在，**不要覆盖，也不要换一把钥匙后继续照抄本说明**。你可以直接把已有的 `id_ed25519.pub` 公钥发给管理员；如果不想共用这把已有密钥，先联系管理员，再由管理员给你匹配自定义密钥路径的命令。

Windows 查看公钥：

```powershell
Get-Content "$env:USERPROFILE\.ssh\id_ed25519.pub"
```

macOS/Linux 查看公钥：

```bash
cat ~/.ssh/id_ed25519.pub
```

输出通常以 `ssh-ed25519` 开头。只复制这一整行发给管理员；没有 `.pub` 后缀的文件是私钥，绝对不能发送。

## 第二步：公钥安装后登录

管理员明确告诉你“公钥已安装”后，在自己的电脑执行：

```bash
ssh chou@110.40.142.199
```

第一次连接会显示服务器指纹，先和管理员核对，不要机械输入 yes。登录后进入你的目录：

```bash
cd /root/chou
pwd
```

`pwd` 应输出 `/root/chou`。

## 你能做什么、不能做什么

| 可以做 | 不可以做 |
|---|---|
| 在 `/root/chou` 新建和修改自己的项目 | 修改 `/www`、`/opt`、`/etc` 或 root 的其他文件 |
| 在自己的 home `/home/chou` 保存个人配置 | 使用 sudo、切换 root、修改其他用户 |
| 使用 Git、Python venv、项目自己的 Node 依赖 | 使用 Docker、nginx、systemctl、数据库或系统服务 |
| 在 127.0.0.1:43000 启动开发服务 | 直接开放公网端口或部署到现有网站 |

这些边界是为了防止两个项目互相覆盖。不要为了“解决权限报错”去 chmod 整个磁盘，也不要执行 `chmod -R 777`。

## 服务器已有工具

- Git 2.43.7
- Node.js 18.20.8
- Python 3.11.6

如果项目要求 Node 20/22 或更高版本，不要升级系统 Node，也不要覆盖 `/usr/bin/node`；联系管理员配置你自己的用户级工具链。

## 创建第一个项目

下面命令只在你自己的目录执行：

```bash
cd /root/chou
test ! -e my-first-project && mkdir my-first-project
cd my-first-project
git init
test ! -e README.md && printf '# 我的第一个项目\n' > README.md
git config user.name "这里换成你的名字"
git config user.email "这里换成你的邮箱"
git status
```

如果 `my-first-project` 已存在，第一条命令会失败；**立即停止，不要继续粘贴后面的命令**，换用一个全新的项目目录。`test ! -e` 用来防止覆盖已有 README。

`README.md` 是第一个可提交文件。两条 `git config` 只修改当前项目，不影响服务器上的其他项目；请把中文占位文字换成自己的信息。

如果是已有 Python 项目，在项目目录创建独立虚拟环境：

```bash
python3 -m venv .venv
source .venv/bin/activate
python --version
```

如果是已有 Node 项目，先确认有 `package.json`，再在项目目录执行：

```bash
npm install
npm run
```

`npm run` 用来查看项目实际提供的脚本，不要盲目猜启动命令。

## 密钥和 .env

每个新项目都应有 `.gitignore`，至少包含：

```text
.env
.env.*
!.env.example
.venv/
node_modules/
*.log
```

`.env.example` 只写字段名和假示例，不写真实值。真实 `.env` 创建后执行：

```bash
chmod 600 .env
```

提交前执行 `git status`，确认 `.env`、私钥、日志、依赖目录没有被加入。不要把密钥发进群聊或写进 README。

## 启动开发服务

服务必须绑定 `127.0.0.1`，端口使用 `43000`。不要绑定 `0.0.0.0`，不要使用 80/443/8800 等现有端口。

一个用于熟悉流程的 Python 静态服务示例。**只允许发布专用 `public/` 子目录**：

```bash
cd /root/chou/my-first-project
mkdir -p public
test ! -e public/index.html && printf '<h1>我的第一个页面</h1>\n' > public/index.html
python3 -m http.server 43000 --bind 127.0.0.1 --directory public
```

如果 `public/index.html` 已存在，创建示例的命令会失败；保留原文件，直接编辑它或先学会备份，不要强制覆盖。

不要从包含 `.env`、私钥、`.git` 或其他项目文件的目录直接启动 `http.server`，否则这些文件可能被访问。即使绑定 `127.0.0.1`，服务器本机的其他用户也可能访问该端口，所以 `public/` 里只能放可以公开的静态文件。

看到服务启动后，保持这个终端运行。它只在服务器本机可访问，不会直接暴露公网。

## 在自己的电脑预览

在自己的电脑另开一个终端：

```bash
ssh -L 43000:127.0.0.1:43000 chou@110.40.142.199
```

保持这个 SSH 窗口不动，然后在自己电脑浏览器打开：

```text
http://localhost:43000
```

只允许这一条本地预览通道。如果失败，先确认服务器上的开发服务仍在运行，再联系管理员，不要尝试开放远程转发或修改防火墙。

## 怎么停止服务

在运行开发服务的终端按 **Ctrl+C**。这是首选方法。

查看自己的进程：

```bash
ps -u chou -o pid,cmd
```

如果确认某个 PID 是自己的残留项目进程，使用：

```bash
kill 这里换成你确认过的PID
```

不要使用 `killall`、不要杀 root 进程、不要把 `kill -9` 当第一步。

## Git 最基本流程

```bash
cd /root/chou/my-first-project
git status
git add .
git status
git commit -m "说明这次为什么修改"
```

第二个 `git status` 用来确认没有误加 `.env` 或大文件。不要使用 `git reset --hard`，除非你已明确知道它会丢弃什么；拿不准就先问管理员。

## 明确禁止的高危操作

- `rm -rf`、面向系统目录的 `chmod -R` 或 `chown -R`；
- sudo、su、useradd、passwd、修改 sudoers；
- docker、systemctl、nginx、MySQL/PostgreSQL/Redis 管理；
- 安装或替换系统级 Node/Python、修改防火墙；
- 读取、复制或传播其他用户和现有项目的密钥；
- 把自己的服务直接部署到现有网站。

## 常见报错怎么处理

- `Permission denied`：先 `pwd`，确认你在 `/root/chou` 或自己的项目里；不要用 root 权限绕过。
- `Address already in use`：执行 `ps -u chou -o pid,cmd` 和 `ss -lnt`，只处理自己的残留进程；如果端口属于别人，联系管理员。
- `SSH Permission denied`：通常是公钥尚未安装或使用了错误私钥，联系管理员核对公钥指纹；不要索要密码。
- Node 版本太低：不要升级系统 Node，把项目要求的版本告诉管理员。
- 浏览器公网打不开：这是预期的本地开发隔离，使用上面的 SSH 本地预览。

## 需要管理员帮忙时发什么

发这四项即可：你执行的命令、完整报错、项目所在目录、你原本想实现什么。报错如果包含 token、密码、私钥或真实 `.env`，先遮盖再发送。
````

- [ ] **Step 2: 安装到工作区并验证内容可读**

Run locally:

```bash
SSH=(ssh -i "$HOME/.ssh/deploy_key" -o BatchMode=yes root@110.40.142.199)
scp -i "$HOME/.ssh/deploy_key" -o BatchMode=yes /Users/liuzf/Documents/Zoro_AI/chou开发说明.md root@110.40.142.199:/tmp/chou-README_FIRST.md
"${SSH[@]}" 'set -euo pipefail
  install -o chou -g chou -m 600 /tmp/chou-README_FIRST.md /root/chou/README_FIRST.md
  rm -f -- /tmp/chou-README_FIRST.md
  test -s /root/chou/README_FIRST.md
  runuser -u chou -- test -r /root/chou/README_FIRST.md
'
cmp /Users/liuzf/Documents/Zoro_AI/chou开发说明.md <( "${SSH[@]}" 'cat /root/chou/README_FIRST.md' )
```

Expected: 本地与服务器说明逐字节一致，chou 可读。`/tmp/chou-README_FIRST.md` 是本次刚创建的固定临时文件，安装后才删除。

### Task 4: 安全配置 chou SSH 规则并完成验收

**Files:**
- Create locally: `/tmp/chou-sshd-dropin.conf`
- Create remotely: `/etc/ssh/sshd_config.d/99-chou.conf`
- Verify remotely: `/root/chou/README_FIRST.md`

- [ ] **Step 1: 创建 SSH drop-in**

Create `/tmp/chou-sshd-dropin.conf`：

```text
# chou: public-key-only development; no privilege or remote forwarding.
Match User chou
    AuthenticationMethods publickey
    PasswordAuthentication no
    KbdInteractiveAuthentication no
    AllowAgentForwarding no
    X11Forwarding no
    AllowTcpForwarding local
    AllowStreamLocalForwarding no
    PermitOpen 127.0.0.1:43000
    PermitListen none
Match all
```

Run:

```bash
scp -i "$HOME/.ssh/deploy_key" -o BatchMode=yes /tmp/chou-sshd-dropin.conf root@110.40.142.199:/tmp/99-chou.conf
SSH=(ssh -i "$HOME/.ssh/deploy_key" -o BatchMode=yes root@110.40.142.199)
"${SSH[@]}" 'set -euo pipefail
  test ! -e /etc/ssh/sshd_config.d/99-chou.conf
  install -o root -g root -m 600 /tmp/99-chou.conf /etc/ssh/sshd_config.d/99-chou.conf
  rm -f -- /tmp/99-chou.conf
'
```

Expected: 新 drop-in 为 root:root 600；尚不 reload。若文件已存在，停止而不是覆盖。

- [ ] **Step 2: 验证语法与 effective config，通过后才 reload**

Run:

```bash
"${SSH[@]}" 'sshd -t && sshd -T -C user=chou,host=localhost,addr=127.0.0.1' > /tmp/chou-sshd-effective.txt
"${SSH[@]}" 'sshd -T -C user=root,host=localhost,addr=127.0.0.1' > /tmp/chou-root-sshd-after.txt
diff -u /tmp/chou-root-sshd-before.txt /tmp/chou-root-sshd-after.txt
```

Expected: `sshd -t` 成功，root effective config 与基线完全相同。随后检查 chou 文件必须含：

```text
authenticationmethods publickey
passwordauthentication no
kbdinteractiveauthentication no
allowagentforwarding no
x11forwarding no
allowtcpforwarding local
allowstreamlocalforwarding no
permitopen 127.0.0.1:43000
permitlisten none
```

若任何检查失败：不 reload；移除刚新增的 `/etc/ssh/sshd_config.d/99-chou.conf` 后再执行 `sshd -t`，保持原 SSH 服务不变。

只有全部通过才执行：

```bash
"${SSH[@]}" 'systemctl reload sshd && systemctl is-active sshd'
```

Expected: `active`。不 restart、不关闭当前会话。

- [ ] **Step 3: 运行完整验收脚本并观察 GREEN**

Run:

```bash
"${SSH[@]}" 'bash -s' < /tmp/chou_verify_remote.sh
```

Expected: `PASS: chou account, ACL, negative permissions, guide and SSH policy`。没有安装公钥，因此不声称真实 SSH 登录已测试。

- [ ] **Step 4: 验证 127.0.0.1:43000 可用且服务自动清理**

Run:

```bash
"${SSH[@]}" 'set -euo pipefail
  runuser -u chou -- timeout 15s python3 -m http.server 43000 --bind 127.0.0.1 --directory /root/chou >/tmp/chou-http-test-20261223.log 2>&1 &
  server_pid=$!
  ready=0
  for attempt in {1..10}; do
    if curl -fsS http://127.0.0.1:43000/README_FIRST.md >/dev/null; then ready=1; break; fi
    sleep 0.5
  done
  test "$ready" = 1
  ss -lnt | awk '\''$4 == "127.0.0.1:43000" {ok=1} END{exit ok?0:1}'\''
  wait "$server_pid" || true
  if ss -lnt | awk '\''$4 ~ /:43000$/ {found=1} END{exit found?0:1}'\''; then echo "FAIL: test server remains"; exit 1; fi
  rm -f -- /tmp/chou-http-test-20261223.log
  echo "PASS: chou bound 127.0.0.1:43000; timed test server exited"
'
```

Expected: root 本机能读取说明，监听地址仅 127.0.0.1:43000；`timeout` 在最多 15 秒内自动结束，端口无残留。删除的只有本次固定测试日志。

- [ ] **Step 5: 复核核心服务和磁盘，不做清理**

Run:

```bash
"${SSH[@]}" 'set -eu
  systemctl is-active nginx docker ai-agent sshd rsyslog
  nginx -t
  df -h /
  free -h
  stat -c "%n %U:%G %a" /root /root/chou /root/chou/README_FIRST.md
  getfacl -p /root
'
```

Expected: 核心服务 active，nginx 配置正常；磁盘仍为约 27GB/40GB，因为本计划没有执行清理。账号保持锁定，公钥和清理均等待用户下一步。

### Task 5: 交付清理候选与使用边界

**Files:**
- Read: `/tmp/zoro-server-audit-20261223.txt`
- Read: `/tmp/zoro-server-audit-detail-20261223.txt`
- Deliver: `/Users/liuzf/Documents/Zoro_AI/chou开发说明.md`

- [ ] **Step 1: 提交分级清理清单而非执行清理**

向用户报告：

1. 高置信度候选：journal 约 3GB、messages/secure/cron 约 3.5–4GB、面板日志约 1GB、Docker 未使用 build cache 约 500MB、pip/npm/dnf 缓存约 200MB；估计合计 7–9GB，以实际前后 df 为准。
2. 需逐项确认：Docker 未使用镜像约 948MB、面板每日 zip 备份、wind-aifinmarket 缓存 431MB。
3. 不动：6 个站点 release、所有容器和卷、数据库、内核、swap、IPMI、防火墙、root SSH 策略、业务备份。
4. 若用户选择清理，另开执行步骤：先备份日志轮转配置，配置大小上限和保留策略，再轮转/压缩，最后复核 nginx、rsyslog、Docker、AI Agent 与生产 URL；不得直接 rm 活跃日志或 blanket `docker system prune -a`。

- [ ] **Step 2: 交付账号状态与说明文件**

明确告诉用户：

- `chou` 已创建但密码锁定且无 authorized_keys，朋友暂时不能登录；
- 工作区 `/root/chou`，本地端口 43000，无 sudo/Docker/系统服务权限；
- 本地说明文件可立即转发，服务器文件为 `/root/chou/README_FIRST.md`；
- 用户下一步只需提供朋友的 `.pub` 公钥；安装后再做真实 SSH、隧道和吊销流程验收。
