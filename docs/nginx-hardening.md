# nginx 侧加固（需要登录服务器操作）

站点的另一半在这些配置里，仓库里的门禁看不到，所以配套了一个**从外部探测**的体检脚本：

```bash
npm run check:server            # 探线上，逐项给结论 + 直接可抄的修法
npm run check:server -- --strict  # 有 fail 时退出码 1（给 CI 用）
```

2026-03 实测线上现状（`f048b5d6`）：**3 条必须修、3 条建议**。

| 项 | 现状 | 级别 |
|---|---|---|
| `/index.html` | 200（应 301 到 `/`） | 必须修 |
| `/_astro/*.js` 的 `cache-control` | 两行（`max-age=31536000` + `public, immutable`） | 必须修 |
| `/photos/**` 的 `cache-control` | 两行（`max-age=2592000` + `public, max-age=2592000`） | 必须修 |
| `/en/index.html` 等子目录 | 200 | 建议 |
| brotli | **已开**（`brotli on` / `comp_level 6`） | 已落地 |
| `/api/market/*` | 没有 `cache-control`，每次回源 | 建议 |

## 为什么值得改

- **两行 `cache-control`**：nginx 的 `expires` 指令会自己发一条 `Cache-Control: max-age=…`，
  再叠一条 `add_header Cache-Control` 就变成两行、值还不一样。浏览器大多会合并，但
  CDN / 抓取工具 / 审计工具会各取第一行 —— 最坏情况是「按 30 天缓存」的那条被丢掉。
- **`/index.html` 200**：同一份内容两个 URL。canonical 已经指向正式地址所以不致命，
  但缓存键、外链统计、Search Console 都会各算一遍。
- **brotli**：实测首页 146810 B → gzip 29300 B → **br 26159 B**（比 gzip 再小 10.7%）。
  站点 1194 个页面全是 HTML，国内链路带宽最贵，静态字典对「大量重复的模板 HTML」效果最好。
- **`/api/market/*` 没有缓存**：开盘时每次进 ETF 页都回源打 FastAPI，是后端最容易被打满的时刻。

## 改法（整段贴进 `server { }`）

### 1. `index.html` 一律 301 到正式地址

```nginx
# /index.html → /；/en/index.html → /en/；/photo/x/index.html → /photo/x/
# 用命名捕获前缀，一条规则覆盖所有目录层级。不要用 `location = /index.html`，
# 那样只修根目录。
location ~ ^(?<prefix>.*/)index\.html$ {
    return 301 $prefix;
}
```

`/404.html` 不在规则内（它不叫 `index.html`），软 404 检查不受影响。

### 2. 指纹资源：删掉 `expires`，只留一条 `add_header`

```nginx
location /_astro/ {
    # 不要写 expires 1y; —— 它会再发一条 Cache-Control，和下面这条冲突
    add_header Cache-Control "public, max-age=31536000, immutable" always;
    try_files $uri =404;
}

location /photos/ {
    # 相册图不是内容哈希命名，别用 immutable；30 天足够
    add_header Cache-Control "public, max-age=2592000" always;
    try_files $uri =404;
}
```

⚠️ nginx 的 `add_header` 是**按层级继承**的：子级 `location` 里一旦出现 `add_header`，
父级的 `add_header`（CSP、HSTS 等安全头）就不再继承。所以要么在每个 `location` 里重复
安全头，要么把安全头放进一个 `include security-headers.conf` 并在需要的地方都 include 一次。
改完用下面两条确认：

```bash
curl -sI https://www.zorotreeking.online/_astro/$(curl -s https://www.zorotreeking.online \
  | grep -o '_astro/[^"]*\.js' | head -1) | grep -ci '^cache-control'   # 期望输出 1
curl -sI https://www.zorotreeking.online/ | grep -ci 'strict-transport-security'  # 期望 1
```

### 3. brotli（`ngx_brotli`）—— 2026-12-09 已上线（第 1211 轮）

这台机器是 **OpenCloudOS + 宝塔**，`nginx -V` 里既没有 `--with-compat` 也没有 brotli，
系统源也没有 `libnginx-mod-brotli`。所以走「按原参数重编一个动态模块」这条路，
**不重装、不替换正在跑的 nginx 主程序**（`make modules` 只产 `.so`）。

关键点：动态模块必须和主程序的**编译参数签名一致**，参数只能从 `nginx -V` 原样抄。

```bash
# 0. 抄参数（唯一可信来源）
nginx -V 2>&1 | grep -o "configure arguments:.*" | cut -c22-

# 1. 取模块源码 + brotli 头/库。服务器拉 GitHub 不稳时，也可以把 deps/brotli
#    换成系统库：brotli-devel 已装，按 ngx_brotli 的目录约定做两个软链即可。
git clone --depth 1 https://github.com/google/ngx_brotli.git /root/ngx_brotli
mkdir -p /root/ngx_brotli/deps/brotli/c
ln -sfn /usr/include /root/ngx_brotli/deps/brotli/c/include   # -> include/brotli/encode.h
ln -sfn /usr/lib64   /root/ngx_brotli/deps/brotli/out         # -> -L 找到 libbrotlienc.so

# 2. 用**运行中的参数** + --add-dynamic-module 重新 configure，只编模块
cd /www/server/nginx/src
LUAJIT_LIB=/usr/local/lib LUAJIT_INC=/usr/local/include/luajit-2.1 \
  ./configure $(nginx -V 2>&1 | grep -o "configure arguments:.*" | cut -c22-) \
             --add-dynamic-module=/root/ngx_brotli
make modules        # 产出 objs/ngx_http_brotli_{filter,static}_module.so

# 3. 装模块 + 在 nginx.conf 顶部 load_module，-t 通过再 reload
cp objs/ngx_http_brotli_*_module.so /www/server/nginx/modules/
# nginx.conf 里（main 上下文，必须在最前面）：
#   load_module /www/server/nginx/modules/ngx_http_brotli_filter_module.so;
#   load_module /www/server/nginx/modules/ngx_http_brotli_static_module.so;
nginx -t && systemctl reload nginx
```

站点 `server { }` 里：

```nginx
brotli on;
brotli_comp_level 6;
brotli_min_length 1024;
brotli_types text/plain text/css text/yaml application/json application/javascript
             text/xml application/xml application/xml+rss text/javascript
             application/wasm image/svg+xml;
```

验收：

```bash
curl -s -o /dev/null -w '%{size_download}B\n' -H 'Accept-Encoding: br' https://www.zorotreeking.online/
curl -sI -H 'Accept-Encoding: br' https://www.zorotreeking.online/ | grep -i content-encoding   # br
```

实测：identity 146810 B → gzip 29300 B → **br 26159 B**；`check-server.mjs` 从「1 条建议」变为
**0 条**。

**两个坑**：

1. `configure` 不做任何清理就重跑会把 `objs/` 覆盖成新参数，**与运行中的二进制无关**
   （主程序没动），但会污染宝塔以后自己重编时的目录状态 —— 所以参数必须逐字照抄。
2. 裸机器上第一次 `./configure` 会因为找不到 LuaJIT 报
   `unsupported LuaJIT version`：它不在默认搜索路径，得显式给
   `LUAJIT_LIB=/usr/local/lib LUAJIT_INC=/usr/local/include/luajit-2.1`。

**风险**：宝塔「修复/升级 nginx」会重装主程序，`load_module` 那两行和 `modules/*.so`
可能被冲掉（届时 `nginx -t` 会直接报错，不会悄悄降级）。升级后要按上面重做一次，
或者接受回落到 gzip。

```nginx
# 只有 `nginx -V` 里能看到 brotli 模块时才加这两行，否则 nginx -t 会报 unknown directive
brotli on;
brotli_comp_level 6;
brotli_static on;
brotli_types text/html text/css application/javascript application/json application/manifest+json image/svg+xml text/plain text/xml;
```

`brotli_static on` 会让 nginx 优先用磁盘上的 `.br` 预压缩文件（构建脚本没有生成也不影响，
只是回落到动态压缩）。

### 4. `/api/market/*` 给短路缓存

```nginx
location /api/market/ {
    add_header Cache-Control "public, max-age=30, stale-while-revalidate=60" always;
    proxy_pass http://127.0.0.1:8000;   # 按实际后端地址改
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    # 后端自己已经发了 Cache-Control 的话，这里会被重复一条——先用
    #   curl -sI https://www.zorotreeking.online/api/market/indices
    # 确认后端没发，再决定加不加
}
```

行情 30 秒够用（前端本身也有轮询），`stale-while-revalidate` 让回源时用户不等。

## 生效与验证

```bash
sudo nginx -t && sudo systemctl reload nginx
npm run check:server              # 期望：3 条 fail 全部转 ok
```

## 现状（2026-12-08 已落地）

`npm run check:server` 从「3 条必须修、3 条建议」变成「**全部通过、1 条建议**」：

| 项 | 改法 | 验证 |
|---|---|---|
| `/index.html` 200 | server 级 `if ($request_uri ~ ^/(?<dir>.*/)?index\.html$) { return 301 /$dir; }` | `/index.html` → 301 `/`；`/en/index.html` → 301 `/en/`；`/photo/index.html` → 301 `/photo/` |
| 指纹资源两行 cache-control | 删 `expires 1y;`，只留 `add_header Cache-Control "public, max-age=31536000, immutable" always;` | 只剩 1 行 |
| 图片两行 cache-control | 删 `expires 30d;`，留 `public, max-age=2592000` | 只剩 1 行；pagefind / rss / sitemap / admin 里的 `expires` 一并清掉（同样会叠第二行） |
| `/api/market/*` 无缓存 | 加 `public, max-age=30, stale-while-revalidate=60`，**并显式 include 安全头** | 行情接口现在同时有 cache-control + HSTS/nosniff/referrer |
| brotli | **仍然没有**：`nginx -V` 里没有 `ngx_brotli`，服务器上也没有可 `load_module` 的 `.so`（只有 `brotli`/`brotli-devel` 库） | 退而把 `gzip_comp_level` 从默认 1 提到 6：首页 gzip 29680 → 29304 B（-1.3%）；brotli 本可到约 24KB（-19%），要换带模块的 nginx 构建才值得 |

两个踩过的坑，写在这里省得下次再踩：

1. **`index` 指令会做内部重定向**：写成 `location ~ ^/(?<dir>.*/)?index\.html$ { return 301 /$dir; }`
   之后，访问 `/` 会被 index 模块内部重定向到 `/index.html`，再命中这条正则 → `/` 自己 301
   到自己 → 首页死循环（实测线上 301 环）。必须用 `$request_uri`（客户端原始请求行，
   内部重定向不会改它）判定，放在 server 级 `if` 里。
2. **`add_header` 不继承**：在 `/api/market/` 加 `add_header Cache-Control` 会顺手把服务级的
   安全头全部取消继承，所以必须同时 `include .../zorotreeking_security_headers.conf`。

运维操作留痕：改前备份在 `/www/server/panel/vhost/nginx/zorotreeking.conf.bak.20261208_161829`，
`nginx -t` 通过后 `systemctl reload nginx`（不是 restart，避免断连）。
