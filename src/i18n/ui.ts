import { getAllAiItems } from "@/lib/ai-archive";
import translationRegistry from "@/data/translation-registry.json";
import {
  aiResourceAvailability,
  resourceForPath,
  type ResourceAvailability,
} from "@/lib/ai-section-items";
import { pageCount } from "@/lib/pagination";

const languages = { zh: "中文", en: "English" } as const;
export type Lang = keyof typeof languages;
export const defaultLang: Lang = "zh";

const ui = {
  zh: {
    "site.title": "ZoroTreeking",
    "site.tagline": "AI · 投资 · 摄影 · 徒步旅行",
    // 首页/无 description 页面的 meta description。tagline 只有 19 个字符，
    // 搜索引擎几乎一定会自己改写摘要 —— 换成一句完整的话，命中率更高。
    "site.description":
      "在代码与山林之间留一份缓慢的笔记：AI 学习笔记、个人投资复盘与公开数据、摄影相册，以及徒步旅行的路线与攻略。",
    "nav.home": "首页",
    "nav.ai": "AI 学习",
    "nav.invest": "个人投资",
    "nav.photo": "摄影",
    "nav.hike": "徒步旅行",
    "nav.about": "关于",
    "nav.guestbook": "留言板",
    "nav.admin": "管理后台（写新文章）",
    // 屏幕上看得见的"主导航"这几个字要留给读屏器
    "nav.primary": "主导航",
    "nav.toc": "本页目录",
    "lang.switch": "English",
    "section.ai.title": "AI 学习",
    "section.ai.desc": "笔记、论文、工具、思考",
    "section.invest.title": "个人投资",
    "section.invest.desc": "持仓、复盘、数据公开",
    "section.photo.title": "摄影",
    "section.photo.desc": "镜头里的生活与远方",
    "section.hike.title": "徒步旅行",
    "section.hike.desc": "徒步路线、旅行攻略与沿途风景",
    "home.sections": "内容板块",
    "home.latest": "最近更新",
    "home.viewAll": "查看全部 →",
    "post.readTime": "分钟阅读",
    "post.draft": "草稿",
    "footer.builtWith": "由 Astro 构建",
    "tag.title": "标签",
    "tag.allTags": "全部标签",
    "tag.postsWith": "带标签",
    "tag.count": "篇",
    "tag.countOne": "篇",
    "tag.empty": "暂无文章",
  },
  en: {
    "site.title": "ZoroTreeking",
    "site.tagline": "AI · Investment · Photography · Hiking & Travel",
    "site.description":
      "Slow notes between code and mountains: AI study notes, personal investing recaps with open data, photography albums, and hiking routes with travel guides.",
    "nav.home": "Home",
    "nav.ai": "AI Learning",
    "nav.invest": "Investment",
    "nav.photo": "Photography",
    "nav.hike": "Hiking & Travel",
    "nav.about": "About",
    "nav.guestbook": "Guestbook",
    "nav.admin": "Admin (write a new post)",
    "nav.primary": "Primary",
    "nav.toc": "On this page",
    "lang.switch": "中文",
    "section.ai.title": "AI Learning",
    "section.ai.desc": "Notes, papers, tools, thoughts",
    "section.invest.title": "Investment",
    "section.invest.desc": "Holdings, reviews, fully transparent",
    "section.photo.title": "Photography",
    "section.photo.desc": "Life and far places through a lens",
    "section.hike.title": "Hiking & Travel",
    "section.hike.desc": "Trail routes, travel guides and landscapes",
    "home.sections": "Sections",
    "home.latest": "Latest",
    "home.viewAll": "View all →",
    "post.readTime": "min read",
    "post.draft": "Draft",
    "footer.builtWith": "Built with Astro",
    "tag.title": "Tags",
    "tag.allTags": "All tags",
    "tag.postsWith": "Posts tagged",
    "tag.count": "posts",
    "tag.countOne": "post",
    "tag.empty": "No posts yet",
  },
} as const;

export type UIKey = keyof (typeof ui)["zh"];

export function useTranslations(lang: Lang) {
  return function t(key: UIKey): string {
    return ui[lang][key] ?? ui[defaultLang][key] ?? key;
  };
}

export function getLangFromUrl(url: URL): Lang {
  const [, seg] = url.pathname.split("/");
  return seg in languages ? (seg as Lang) : defaultLang;
}

/**
 * 站内页面一律带尾斜杠：站点是 `build.format: "directory"`，canonical 与 nginx 都是
 * `/about/` 形式，而 `/about` 会 301 一次。导航、页脚、卡片全都走这个函数，所以在这里
 * 统一补斜杠，一次改动消掉全站数万处多余的跳转。
 * 带扩展名的静态文件（`/rss.xml`、`/photos/x.jpg`）保持原样，不能加斜杠。
 */
/** 需要保持原样的静态文件后缀（页面路由不会以这些结尾）。 */
const ASSET_EXTENSIONS = new Set([
  "xml", "json", "txt", "html", "css", "js", "mjs", "map",
  "png", "jpg", "jpeg", "webp", "avif", "gif", "svg", "ico",
  "pdf", "webmanifest", "mp4", "webm", "gpx", "zip",
]);

export function pathWithLang(path: string, lang: Lang): string {
  const clean = path.startsWith("/") ? path.slice(1) : path;
  const joined = (lang === defaultLang ? `/${clean}` : `/${lang}/${clean}`).replace(/\/{2,}/g, "/");
  if (joined.endsWith("/")) return joined;
  // 只有真正的静态文件才不加斜杠。不能简单地「含点就不加」：
  // 个股页是 /invest/stock/688981.SH 这种形式，代码里本身就带点。
  const lastSegment = joined.slice(joined.lastIndexOf("/") + 1);
  const ext = lastSegment.includes(".") ? lastSegment.slice(lastSegment.lastIndexOf(".") + 1).toLowerCase() : "";
  if (ASSET_EXTENSIONS.has(ext)) return joined;
  return `${joined}/`;
}

const TRANSLATED_STATIC_PATHS = new Set([
  "/",
  "/about",
  "/ai",
  "/ai/all",
  "/ai/topics",
  "/ai/starred",
  "/ai/agent",
  "/ai/about",
  "/ai/more",
  "/ai/digest",
  "/invest",
  "/invest/digest",
  "/invest/market",
  "/invest/hk-market",
  "/photo",
  "/hike",
  "/tag",
  "/topics",
  "/archive",
  "/guestbook",
  "/subscribe",
  "/privacy",
  "/terms",
  "/data",
  "/contact",
]);

// 构建期从 frontmatter 生成；运行时不按 slug 猜译文，也不读取 content 文件系统。
const TRANSLATED_CONTENT_KEYS = {
  ai: new Set(translationRegistry.ai),
  invest: new Set(translationRegistry.invest),
};

/**
 * Returns whether this route has a real counterpart in the other language.
 * Chinese-only utilities should not send visitors to a generated 404 page.
 */
export function hasAlternateLanguagePath(
  pathname: string,
  availability: ResourceAvailability = aiResourceAvailability,
): boolean {
  const normalized = pathname
    .replace(/^\/(zh|en)(\/|$)/, "/")
    .replace(/\/+/g, "/")
    .replace(/\/$/, "") || "/";

  const resource = resourceForPath(normalized);
  if (resource) return availability[resource];
  if (TRANSLATED_STATIC_PATHS.has(normalized)) return true;
  const aiAllPage = /^\/ai\/all\/([1-9]\d*)$/.exec(normalized);
  if (aiAllPage) {
    const lastCommonPage = Math.min(
      pageCount(getAllAiItems("zh").length, 48),
      pageCount(getAllAiItems("en").length, 48),
    );
    return Number(aiAllPage[1]) <= lastCommonPage;
  }
  const contentPath = /^\/(ai|invest)\/([^/]+)$/.exec(normalized);
  if (contentPath) {
    if (normalized === "/invest/etf" || normalized === "/invest/us-market") return false;
    return TRANSLATED_CONTENT_KEYS[contentPath[1] as "ai" | "invest"].has(contentPath[2]);
  }
  if (/^\/(photo|hike|tag)\/[^/]+$/.test(normalized)) return true;
  // 第 1213 轮：主题页 / 话题线页是 `/ai/<kind>/<slug>` 三段，中英各一套
  if (/^\/ai\/(topic|entity)\/[^/]+$/.test(normalized)) return true;
  if (/^\/invest\/stock\/[^/]+$/.test(normalized)) return true;
  return false;
}
