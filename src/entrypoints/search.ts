/**
 * 搜索的挂载入口（第 238 轮：React → 原生）。
 *
 * 两种用法：
 *  - `mountSearch(host, { open })`：全站浮层。`SearchLauncher` 在用户点放大镜 / 按 `/`
 *    时才动态 import 这个模块，所以**普通页面仍然不下载搜索代码**。
 *  - `mountSearchPage(root)`：`/search/` 页面模式。外壳由 `SearchBox.astro` 在构建时
 *    渲染好（`search-page-markup`），这里只接管交互：`?q=` 双向同步、加载更多。
 *
 * markup 全部来自 `src/lib/search-view.ts`（构建时同一份），行为契约沿用旧实现：
 *  - 第 140 轮：焦点陷阱（Tab 绕回）、关闭后焦点还给打开它的按钮
 *  - 第 187 轮：`?q=` 可分享；浮层里有「在搜索页查看全部结果」
 *  - 第 219 轮：↑/↓ 高亮、Enter 打开；listbox 只放 option
 *  - 第 220 轮：页面模式 20 条 + 加载更多 + 「已显示 X / Y 条」
 */
import DOMPurify from "dompurify";

import { enterTarget, nextIndex } from "@/lib/search-keyboard";
import {
  MODAL_SIZE,
  PAGE_SIZE,
  searchBodyMarkup,
  searchCopy,
  searchInputAttributes,
  searchModalMarkup,
  searchPageMarkup,
  type SearchLang,
  type SearchMode,
  type SearchResult,
} from "@/lib/search-view";

type PagefindHandle = { id: string; data: () => Promise<Omit<SearchResult, "excerptHtml">> };

declare global {
  interface Window {
    pagefind?: {
      search: (query: string) => Promise<{ results: PagefindHandle[] }>;
      init?: () => Promise<void>;
    };
    __openSearch?: () => void;
  }
}

/** 结果摘录只允许这几个标签（pagefind 用 <mark> 标关键词）；属性一个都不许有 */
const SANITIZE = { ALLOWED_TAGS: ["mark", "strong", "em", "code", "span"], ALLOWED_ATTR: [] as string[] };

function sanitizeExcerpt(html: string | undefined): string {
  if (!html) return "";
  return String(DOMPurify.sanitize(html, SANITIZE));
}

function resolveLang(): SearchLang {
  return document.documentElement.lang === "en" ? "en" : "zh";
}

type Controller = {
  focusInput: () => void;
  setQuery: (value: string) => void;
  destroy: () => void;
};

function createController(root: HTMLElement, { mode, lang }: { mode: SearchMode; lang: SearchLang }): Controller {
  const copy = searchCopy(lang);
  const input = root.querySelector<HTMLInputElement>("[data-search-input]");
  const body = root.querySelector<HTMLElement>("[data-search-body]");
  const status = root.querySelector<HTMLElement>("[data-search-status]");
  const dialog = root.querySelector<HTMLElement>(mode === "modal" ? "[data-search-dialog]" : "[data-search-page]");
  if (!input || !body || !status || !dialog) {
    console.warn("[search] 外壳节点缺失，挂载中止");
    return { focusInput: () => {}, setQuery: () => {}, destroy: () => {} };
  }

  let query = "";
  let results: SearchResult[] = [];
  let handles: PagefindHandle[] = [];
  let total: number | null = null;
  let loading = false;
  let pendingMore = false;
  let activeIndex = -1;
  let seq = 0;
  let destroyed = false;

  const bodyState = () => ({ lang, mode, query, loading, results, total, activeIndex, pendingMore });

  function paint(): void {
    if (destroyed) return;
    body!.innerHTML = searchBodyMarkup(bodyState());
    const attributes = searchInputAttributes({ mode, results, activeIndex });
    for (const [name, value] of Object.entries(attributes)) input!.setAttribute(name, value);
    if (activeIndex < 0) input!.removeAttribute("aria-activedescendant");
    // 结果变化要让屏幕阅读器知道（视觉上不占位，下面还有可见状态文案）
    status!.textContent = loading ? copy.searching : query ? copy.results(total ?? results.length) : "";
  }

  async function loadPagefind(): Promise<NonNullable<Window["pagefind"]>> {
    if (window.pagefind) return window.pagefind;
    // 必须运行时拼字符串，避免打包器把 /pagefind/pagefind.js 当静态依赖
    const url = "/" + "pagefind/pagefind.js";
    // @ts-ignore —— pagefind 的 ESM 入口没有类型
    const mod = await import(/* @vite-ignore */ url);
    // pagefind 的 ESM 入口通常直接 export，但部分构建只挂 window.pagefind —— 两者都认
    window.pagefind = window.pagefind ?? (mod as NonNullable<Window["pagefind"]>);
    await window.pagefind!.init?.();
    return window.pagefind!;
  }

  async function run(): Promise<void> {
    const trimmed = query.trim();
    const token = ++seq;
    if (!trimmed) {
      results = [];
      handles = [];
      total = null;
      activeIndex = -1;
      loading = false;
      paint();
      return;
    }
    loading = true;
    pendingMore = false;
    paint();
    try {
      const pagefind = await loadPagefind();
      const search = await pagefind.search(trimmed);
      if (token !== seq || destroyed) return;
      handles = search.results;
      const take = mode === "page" ? PAGE_SIZE : MODAL_SIZE;
      const items = await Promise.all(handles.slice(0, take).map((handle) => handle.data()));
      if (token !== seq || destroyed) return;
      results = items.map((item) => ({ ...item, excerptHtml: sanitizeExcerpt(item.excerpt) }));
      total = handles.length;
      activeIndex = -1;
    } catch (error) {
      console.warn("[search] failed", error);
      if (token === seq) {
        results = [];
        total = null;
      }
    } finally {
      if (token === seq && !destroyed) {
        loading = false;
        paint();
      }
    }
  }

  async function loadMore(): Promise<void> {
    if (pendingMore) return;
    const token = seq;
    const next = handles.slice(results.length, results.length + PAGE_SIZE);
    if (next.length === 0) return;
    pendingMore = true;
    paint();
    try {
      const items = await Promise.all(next.map((handle) => handle.data()));
      // 中途改了关键词：这批属于上一个查询，追加进去会把两种结果混在一页里
      if (token !== seq || destroyed) return;
      results = [...results, ...items.map((item) => ({ ...item, excerptHtml: sanitizeExcerpt(item.excerpt) }))];
    } catch (error) {
      console.warn("[search] load more failed", error);
    } finally {
      if (token === seq && !destroyed) {
        pendingMore = false;
        paint();
      }
    }
  }

  function setActive(next: number): void {
    if (next === activeIndex) return;
    activeIndex = next;
    paint();
  }

  function syncUrl(): void {
    if (mode !== "page") return;
    const params = new URLSearchParams(window.location.search);
    if (query.trim()) params.set("q", query);
    else params.delete("q");
    const next = `${window.location.pathname}${params.toString() ? `?${params}` : ""}`;
    window.history.replaceState(null, "", next);
  }

  function setQuery(value: string, { rerun = true }: { rerun?: boolean } = {}): void {
    query = value;
    input!.value = value;
    syncUrl();
    if (rerun) void run();
  }

  /** 焦点陷阱（第 140 轮）：到边界时把焦点绕回另一端 */
  function trapTab(event: KeyboardEvent): void {
    const nodes = dialog!.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), textarea, select, [tabindex]:not([tabindex="-1"])',
    );
    const focusable = Array.from(nodes).filter((node) => node.offsetParent !== null || node === document.activeElement);
    // 只有一个可聚焦元素时**不能**做焦点陷阱：Tab 会被绕回自己，焦点永远出不去
    if (focusable.length < 2) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !dialog!.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !dialog!.contains(active))) {
      event.preventDefault();
      first.focus();
    }
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (results.length === 0) return;
      // 输入框里上下键默认会挪光标，必须拦掉
      event.preventDefault();
      setActive(nextIndex(activeIndex, event.key === "ArrowDown" ? 1 : -1, results.length));
      return;
    }
    if (event.key === "Enter") {
      const target = enterTarget(results, activeIndex);
      if (!target) return;
      event.preventDefault();
      window.location.assign(target);
      return;
    }
    if (event.key === "Tab" && mode === "modal") trapTab(event);
  }

  input.addEventListener("input", () => setQuery(input.value));

  // 点击「加载更多」/ 结果链接（结果链接交给浏览器，只负责让浮层先关掉）
  body.addEventListener("click", (event) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest("[data-search-load-more]")) {
      event.preventDefault();
      void loadMore();
    }
  });

  root.addEventListener("keydown", onKeyDown as EventListener);

  paint();

  return {
    focusInput: () => input.focus(),
    setQuery: (value) => setQuery(value),
    destroy: () => {
      destroyed = true;
      root.removeEventListener("keydown", onKeyDown as EventListener);
    },
  };
}

/**
 * 全站浮层。`open` 默认 true（用户点了搜索入口）；意图预取会以 `open: false` 静默挂载。
 */
export function mountSearch(host: HTMLElement, { open = true }: { open?: boolean } = {}): { open: () => void; close: () => void; destroy: () => void } {
  // 参数名 `open` 会被下面的 openModal 遮蔽风险：内部只用 openModal/closeModal
  const initiallyOpen = open;
  const lang = resolveLang();
  let controller: Controller | null = null;
  let opened = false;
  let restoreTarget: HTMLElement | null = null;

  function closeModal(): void {
    if (!opened) return;
    opened = false;
    controller?.destroy();
    controller = null;
    host.innerHTML = "";
    // 关闭后把焦点还给打开它的按钮（第 140 轮：否则焦点掉到 <body>，键盘用户要从头 Tab）
    const target = restoreTarget;
    restoreTarget = null;
    if (target && document.contains(target)) target.focus();
  }

  function openModal(): void {
    if (opened) {
      controller?.focusInput();
      return;
    }
    opened = true;
    restoreTarget = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    host.innerHTML = searchModalMarkup(lang);
    const overlay = host.querySelector<HTMLElement>("[data-search-overlay]");
    overlay?.addEventListener("click", (event) => {
      if (event.target === overlay) closeModal();
    });
    host.querySelector("[data-search-close]")?.addEventListener("click", closeModal);
    // 点结果或「查看全部」时先收起浮层（导航由浏览器完成）
    host.addEventListener(
      "click",
      (event) => {
        const node = event.target as HTMLElement | null;
        if (node?.closest("[data-search-result], [data-search-more]")) closeModal();
      },
      { capture: true },
    );
    controller = createController(host, { mode: "modal", lang });
    // 打开时聚焦输入框（等一帧，让浏览器先完成布局）
    window.setTimeout(() => controller?.focusInput(), 50);
  }

  function onDocumentKeyDown(event: KeyboardEvent): void {
    if (event.key === "Escape" && opened) {
      closeModal();
      return;
    }
    if (event.key !== "/" || opened || event.metaKey || event.ctrlKey || event.altKey) return;
    const element = document.activeElement as HTMLElement | null;
    const tag = (element?.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || element?.isContentEditable) return;
    event.preventDefault();
    openModal();
  }

  // 组件挂载后接管 window.__openSearch 与 `/`、Esc（SearchLauncher 在这一步让出快捷键）
  window.__openSearch = openModal;
  document.addEventListener("keydown", onDocumentKeyDown);

  if (initiallyOpen) openModal();

  return {
    open: openModal,
    close: closeModal,
    destroy: () => {
      document.removeEventListener("keydown", onDocumentKeyDown);
      closeModal();
    },
  };
}

/**
 * `/search/` 页面模式：外壳是构建时渲染的，这里只接管交互。
 * `?q=` 是唯一事实来源 —— 进来读一次，之后每次输入 replaceState 写回（不产生历史垃圾）。
 */
export function mountSearchPage(root: HTMLElement): { destroy: () => void } {
  const lang = root.dataset.lang === "en" ? "en" : resolveLang();
  const controller = createController(root, { mode: "page", lang });
  const params = new URLSearchParams(window.location.search);
  const fromUrl = params.get("q");
  if (fromUrl) controller.setQuery(fromUrl);
  return { destroy: () => controller.destroy() };
}

/** 供 Astro 在构建时复用页面外壳（`SearchBox.astro` 直接调 lib，不经过这里） */
export { searchPageMarkup };
