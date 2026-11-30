/**
 * 搜索界面（浮层 / `/search/` 页面）的共享渲染器（第 238 轮）。
 *
 * 和投资看板同一套路：**一份 markup，构建时与运行时共用**。
 * 这轮把 581 行的 React 岛换成「SSR 外壳 + 原生模块」：
 *  - 浮层仍然只在点了才加载（`SearchLauncher` 预取/懒加载不变）
 *  - `/search/` 页面把输入框和文案先渲染出来，模块挂上后只换结果区
 *  - 摘录 `excerpt` 由入口用 DOMPurify 消毒后传进来（本文件不依赖任何库）
 *
 * 文案表 `COPY` 是这一块的唯一事实来源：英文页/英文浮层的每个字都从这里取。
 * 历史结论（别丢）：
 *  - 第 140 轮：焦点陷阱、焦点归还 —— 行为在入口里，标记在这里
 *  - 第 187 轮：`/search/` 是页面模式（role=search，不是 dialog），`?q=` 双向同步
 *  - 第 219 轮：listbox 里只能放 option，状态文案必须留在 listbox 外面
 *  - 第 220 轮：页面模式一次 20 条 + 加载更多 + 「已显示 X / Y 条」
 */
import { searchEmptyState, type SearchLang } from "./search-empty";
import { describeResult } from "./search-result-meta";
import { escapeHtml as esc } from "./html";

export type SearchResult = {
  url: string;
  excerpt: string;
  /** 摘录里只允许 mark/strong/em/code/span（DOMPurify 在入口里消毒后放进来） */
  excerptHtml?: string;
  meta: { title?: string };
  filters?: Record<string, string[]>;
};

export type SearchMode = "modal" | "page";

/** 浮层只给 10 条；`/search/` 页首屏 20 条，之后可以「加载更多」。 */
export const MODAL_SIZE = 10;
export const PAGE_SIZE = 20;

export const RESULT_LIST_ID = "search-results";
export const PAGE_RESULT_LIST_ID = "search-page-results";

/**
 * listbox / option 的 id 必须按实例区分。
 *
 * 事故背景（第 243 轮）：`/search/` 页上已经有页面版搜索框，再按 `/` 会再挂一个浮层，
 * 两边都写 `id="search-results"` 与 `id="search-result-0"` —— 输入框的
 * `aria-controls` / `aria-activedescendant` 会按文档顺序解析到另一棵树里的节点，
 * 读屏念的是错误的结果。现在浮层用 `search-results`、页面用 `search-page-results`。
 */
export function listboxId(mode: SearchMode): string {
  return mode === "page" ? PAGE_RESULT_LIST_ID : RESULT_LIST_ID;
}

export function optionId(mode: SearchMode, index: number): string {
  return `${mode === "page" ? "search-page-result" : "search-result"}-${index}`;
}

export const COPY = {
  zh: {
    resultList: "搜索结果",
    dialog: "站内搜索",
    placeholder: "搜索文章、digest、笔记…",
    ariaInput: "输入搜索关键词",
    close: "关闭",
    searching: "搜索中…",
    idle: "输入关键词开始搜索（也可以按 / 唤起浮层）",
    idleModal: "输入关键词开始搜索 · 按 / 唤起 · Esc 关闭",
    results: (n: number) => `${n} 条结果`,
    shown: (shown: number, total: number) => `已显示 ${shown} / ${total} 条`,
    loadMore: "加载更多",
    more: (n: number) => `在搜索页查看全部 ${n} 条结果 →`,
  },
  en: {
    resultList: "Search results",
    dialog: "Search this site",
    placeholder: "Search posts, digests, notes…",
    ariaInput: "Enter search keywords",
    close: "Close",
    searching: "Searching…",
    idle: "Type to search (press / anywhere to open the overlay)",
    idleModal: "Type to search · press / to open · Esc to close",
    results: (n: number) => `${n} result${n === 1 ? "" : "s"}`,
    shown: (shown: number, total: number) => `Showing ${shown} of ${total}`,
    loadMore: "Show more",
    more: (n: number) => `See all ${n} results on the search page →`,
  },
} as const;

export type SearchCopy = (typeof COPY)[SearchLang];

export function searchCopy(lang: SearchLang): SearchCopy {
  return COPY[lang];
}

const SEARCH_ICON = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-[var(--text-tertiary)]" aria-hidden="true"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>`;

function inputWrap(lang: SearchLang, variant: SearchMode, closeButton: boolean): string {
  const copy = searchCopy(lang);
  return `<div class="flex items-center gap-2.5 px-4 py-3.5 border-b border-[var(--border-soft)]">
      ${SEARCH_ICON}
      <input data-search-input type="${variant === "page" ? "search" : "text"}" placeholder="${esc(copy.placeholder)}" role="combobox" aria-expanded="false" aria-controls="${listboxId(variant)}" aria-autocomplete="list" aria-label="${esc(copy.ariaInput)}" class="flex-1 border-0 outline-none text-[15px] bg-transparent text-[var(--text)] font-[inherit]" autocomplete="off" spellcheck="false">
      ${closeButton ? `<button type="button" data-search-close aria-label="${esc(copy.close)}" class="px-2 py-0.5 text-[11px] border border-[var(--border)] rounded-md bg-[var(--bg-soft)] text-[var(--text-tertiary)] cursor-pointer font-[inherit]">Esc</button>` : ""}
    </div>`;
}

/** 结果区（含状态播报与 listbox）——运行时只重绘这一段 */
function listRegion(lang: SearchLang, initialBody: string): string {
  return `<div data-search-list class="flex-1 overflow-y-auto py-2">
      <div role="status" aria-live="polite" data-search-status class="sr-only"></div>
      <div data-search-body>${initialBody}</div>
    </div>`;
}

/** 首屏（还没输入关键词）的那段文案：构建时就渲染，关 JS 也看得见 */
export function searchInitialBody(lang: SearchLang, mode: SearchMode): string {
  return searchBodyMarkup({ lang, mode, query: "", loading: false, results: [], total: null, activeIndex: -1, pendingMore: false });
}

/** 返回整个浮层元素（overlay → dialog → 输入 + 结果区） */
export function searchModalMarkup(lang: SearchLang): string {
  const copy = searchCopy(lang);
  return `<div data-search-overlay class="fixed inset-0 z-[9999] bg-black/40 backdrop-blur-sm flex items-start justify-center pt-[10vh] px-4">
      <div data-search-dialog role="dialog" aria-modal="true" aria-label="${esc(copy.dialog)}" class="w-[min(640px,100%)] bg-[var(--bg)] border border-[var(--border)] rounded-2xl shadow-2xl flex flex-col max-h-[75vh] overflow-hidden">
        ${inputWrap(lang, "modal", true)}
        ${listRegion(lang, searchInitialBody(lang, "modal"))}
      </div>
    </div>`;
}

/** 返回 `/search/` 页面里的搜索块（landmark + 输入 + 结果区，没有 aria-modal） */
export function searchPageMarkup(lang: SearchLang): string {
  const copy = searchCopy(lang);
  return `<div data-search-page role="search" aria-label="${esc(copy.dialog)}" class="w-full bg-[var(--bg)] border border-[var(--border)] rounded-2xl flex flex-col overflow-hidden">
      ${inputWrap(lang, "page", false)}
      ${listRegion(lang, searchInitialBody(lang, "page"))}
    </div>`;
}

const RESULT_BASE = "block px-4 py-2.5 no-underline text-[var(--text)] border-b border-[var(--border-soft)]";
const RESULT_ACTIVE = "bg-[var(--bg-soft)] shadow-[inset_2px_0_0_var(--accent)]";

function resultMarkup(result: SearchResult, mode: SearchMode, index: number, active: boolean): string {
  const title = result.meta?.title || result.url;
  return `<a id="${optionId(mode, index)}" data-search-result="${index}" role="option" aria-selected="${active ? "true" : "false"}" href="${esc(result.url)}" class="${RESULT_BASE}${active ? ` ${RESULT_ACTIVE}` : ""}">
      ${index >= 0 ? `<div class="text-[10.5px] tracking-[0.08em] uppercase text-[var(--text-tertiary)] mb-0.5 font-mono">${esc(describeResult(result.url).label)}</div>` : ""}
      <div class="text-sm font-semibold mb-1">${esc(title)}</div>
      <div class="text-[12.5px] text-[var(--text-secondary)] leading-relaxed">${result.excerptHtml ?? ""}</div>
    </a>`;
}

/**
 * 搜不到时的内容（第 203 轮）。判定逻辑在 `search-empty.ts`（纯函数，有单测）。
 */
export function searchEmptyMarkup(query: string, lang: SearchLang, mode: SearchMode): string {
  const state = searchEmptyState(query, lang);
  return `<div data-search-empty class="px-4 ${mode === "page" ? "py-7" : "py-5"} text-[13px] leading-[1.7] text-[var(--text-secondary)] text-left">
      <p class="m-0 font-medium text-[var(--text-primary)]">${esc(state.headline)}</p>
      <ul class="mt-2 pl-[18px] list-disc">${state.tips.map((tip) => `<li>${esc(tip)}</li>`).join("")}</ul>
      <nav aria-label="${esc(lang === "en" ? "Places to browse" : "可以去看看")}" class="mt-3 flex flex-wrap gap-2.5">
        ${state.stops.map((stop) => `<a href="${esc(stop.href)}" class="underline underline-offset-[3px] text-[var(--text-primary)]">${esc(stop.label)}</a>`).join("")}
      </nav>
    </div>`;
}

export type SearchBodyState = {
  lang: SearchLang;
  mode: SearchMode;
  query: string;
  loading: boolean;
  results: SearchResult[];
  total: number | null;
  activeIndex: number;
  pendingMore: boolean;
};

/** 结果区内容（loading / 空 / 条数 / idle / listbox / 加载更多 / 全部结果入口） */
export function searchBodyMarkup(state: SearchBodyState): string {
  const copy = searchCopy(state.lang);
  const { loading, query, results, total, mode } = state;
  const trimmed = query.trim();
  const parts: string[] = [];

  if (loading) parts.push(`<div class="px-4 py-8 text-center text-[13px] text-[var(--text-tertiary)]">${esc(copy.searching)}</div>`);
  if (!loading && query && results.length === 0) parts.push(searchEmptyMarkup(query, state.lang, mode));
  if (!loading && query && results.length > 0 && total !== null && mode === "page") {
    parts.push(
      `<div class="px-4 pb-1 text-[11.5px] text-[var(--text-tertiary)] font-mono">${esc(copy.shown(results.length, total))}</div>`,
    );
  }
  if (!loading && !query) {
    parts.push(
      `<div class="px-4 py-8 text-center text-[13px] text-[var(--text-tertiary)]">${esc(mode === "page" ? copy.idle : copy.idleModal)}</div>`,
    );
  }

  // 第 219 轮：listbox 里只能放 option（axe 的 aria-required-children），状态文案留在外面
  parts.push(
    `<div role="listbox" id="${listboxId(mode)}" aria-label="${esc(copy.resultList)}" data-search-listbox style="display:${results.length ? "block" : "none"}">${results
      .map((result, index) => resultMarkup(result, state.mode, index, index === state.activeIndex))
      .join("")}</div>`,
  );

  if (mode === "modal" && !loading && trimmed) {
    parts.push(
      `<a data-search-more href="/search/?q=${encodeURIComponent(trimmed)}" class="block px-3.5 py-2.5 mt-1 rounded-lg text-[13px] text-[var(--text-secondary)] no-underline border-t border-[var(--border)]">${esc(copy.more(total ?? results.length))}</a>`,
    );
  }
  if (mode === "page" && !loading && query && total !== null && results.length < total) {
    parts.push(
      `<div class="px-4 py-2.5"><button type="button" data-search-load-more class="w-full px-3 py-2.5 rounded-[10px] cursor-pointer font-[inherit] text-[13px] border border-[var(--border-soft)] bg-[var(--bg-soft)] text-[var(--text)]"${state.pendingMore ? " disabled" : ""}>${esc(
        state.pendingMore ? copy.searching : `${copy.loadMore}（${Math.min(PAGE_SIZE, total - results.length)}）`,
      )}</button></div>`,
    );
  }

  return parts.join("");
}

/** aria-activedescendant / aria-expanded 这类随状态变的属性，入口负责同步 */
export function searchInputAttributes(state: {
  mode: SearchMode;
  results: SearchResult[];
  activeIndex: number;
}): Record<string, string> {
  const attributes: Record<string, string> = {
    "aria-expanded": state.results.length > 0 ? "true" : "false",
  };
  if (state.activeIndex >= 0) attributes["aria-activedescendant"] = optionId(state.mode, state.activeIndex);
  return attributes;
}

export type { SearchLang };
