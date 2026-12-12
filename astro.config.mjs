import { defineConfig } from "astro/config";
import mdx from "@astrojs/mdx";
import { unified } from "@astrojs/markdown-remark";
import rehypeSlug from "rehype-slug";
import rehypeAutolinkHeadings from "rehype-autolink-headings";
import rehypeNormalizeContentHeadings from "./src/lib/rehype-normalize-headings.mjs";
import rehypeTrailingSlash from "./src/lib/rehype-trailing-slash.mjs";
import rehypeCjkLang from "./src/lib/rehype-cjk-lang.mjs";

const SITE = "https://www.zorotreeking.online";

// 静态输出。子域名 rewrite 由 functions/_middleware.ts 在 Cloudflare Pages 边缘处理，
// 不依赖 Astro 的 cloudflare adapter（adapter 仅 SSR 模式需要）。
export default defineConfig({
  site: SITE,
  output: "static",
  build: {
    // 内联样式表。2026-11 实测对比（Lighthouse 各 3 次取中位数，preset=desktop）：
    //   内联  : / 0.95  /about 0.95  /ai 0.95  /explore 0.96
    //   外链  : / 0.86  /about 0.83  /ai 0.83  /explore 0.88
    // 站点在国内、Lighthouse 跑在美国 runner，外链样式表多出的一个往返（约 240ms）
    // 比 83KB CSS（gzip 14KB）的内联开销更贵，所以保持内联。
    inlineStylesheets: "always",
    // 第 1214 轮：CSS 换成 lightningcss 压缩。esbuild 的 CSS 压缩器对简写/
    // 颜色/重复声明的合并比 lightningcss 保守，路线页内联 CSS 卡在 122.9 KB
    // （预算 122.88 KB）就是因为这点余量。lightningcss 在语义上等价，
    // 但会做属性合并与更激进的简写，实测能省几个百分点。
    // 有风险的地方是它可能重排 @layer / 兼容前缀，本站 CSS 由 Tailwind + 手写组成，
    // 视觉回归用 check:legible / check:a11y / 截图对比兜底。
    // 第 1214 轮试过 lightningcss 压缩：只省 80 B（esbuild 已经压得很干），
    // 对 122.9 KB 的路线页没有意义，故退回默认（esbuild）。
  },
  integrations: [mdx()],
  i18n: {
    defaultLocale: "zh",
    locales: ["zh", "en"],
    routing: { prefixDefaultLocale: false },
  },
  // 只声明不带尾斜杠的形式：build.format=directory 下 /photography 和 /photography/
  // 是同一个路由，两条都写会触发 Astro 的 duplicate route 警告（未来版本会变硬错误）。
  // 旧地址 /photography/ → /photo/：不用 Astro 的 redirects，改成自己的跳转桩页面
  // （src/pages/photography/index.astro）。Astro 生成的桩没有 <html lang>，
  // 无障碍审计会报 html-has-lang，而桩会立刻跳走、脚本注不进去只能跳过。
  markdown: {
    processor: unified({
      rehypePlugins: [
        // 日报正文整体降一级、复盘正文去掉重复标题 —— 模板已经有 h1 了，
        // 再让正文出 h1 会让 718 个页面各自有 2～10 个主标题。
        rehypeNormalizeContentHeadings,
        // 正文里的站内链接补尾斜杠，避免每次点击都吃一次 301
        // （站点是 directory 格式，canonical 一律带斜杠）
        rehypeTrailingSlash,
        // 英文正文里引用的中文原文要标 lang="zh-CN"：读屏器才会换中文语音，
        // 否则整段中文用英语音素读出来是乱码（WCAG 3.1.2）
        rehypeCjkLang,
        rehypeSlug,
        [rehypeAutolinkHeadings, {
          behavior: "append",
          properties: {
            className: ["heading-anchor"],
            ariaHidden: "true",
            tabIndex: -1,
          },
        }],
      ],
    }),
    shikiConfig: {
      themes: { light: "github-light", dark: "github-dark" },
      wrap: true,
    },
  },
  // 站内链接在 hover 时预取。站点在跨境线路上 TTFB 45–986ms，用户点到链接才开始
  // 下载 HTML 的话，这一个 RTT 是能省就省的；hover 预取把这段时间藏起来。
  // 只预取同源 GET，鼠标不落上去就不会有额外请求。
  prefetch: {
    prefetchAll: true,
    defaultStrategy: "hover",
  },
  // 开发期把 /api/* 代理到生产 AI Agent。
  // 备案已下来，直接用 HTTPS 域名，不用再 IP + Host header 绕路。
  // 若想用本机的 ai-agent 跑，把 target 换成 http://127.0.0.1:8800 即可。
  vite: {
    server: {
      proxy: (() => {
        const target = "https://www.zorotreeking.online";
        const common = { target, changeOrigin: true, secure: true };
        return {
          "/api/chat":        common,
          "/api/upload":      common,
          "/api/models":      common,
          "/api/new_session": common,
          "/api/feedback":    common,
          "/api/track":       common,
          // 投资页 React islands 走 /api/market/{indices,funds,sentiment,sectors,quote}
          "/api/market":      common,
          // 数据主体权利页（合规栈）走 /api/data/{me,delete}
          "/api/data":        common,
        };
      })(),
    },
  },
});
