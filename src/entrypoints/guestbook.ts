/**
 * 访客留言板的原生实现（第 233 轮）。
 *
 * 原来是 296 行 React 岛（`client:visible`）。它的状态全是 DOM 本来就存着的东西：
 * 五个输入框的值、一次 fetch 的结果、两个"还有没有更多"的布尔。改成原生之后
 * 这两页不再下载 React 运行时，SSR 已经把表单画全（键盘和读屏用户不用等 JS）。
 *
 * DOM 由 `GuestbookBoard.astro` 在构建时 SSR 出来，这里只负责：
 *   · 进入视口后拉第一页留言（原来是 client:visible，等效）
 *   · 渲染列表项（clone `<template>`，只用 textContent，绝不 innerHTML）
 *   · 加载更多
 *   · 提交表单：校验 → POST → 播报结果（成功/429/后端错误/网络错误分档）
 *   · 正文实时计数 + 提交按钮禁用态
 *
 * 文案留在 `.astro` 里（`data-t-*`），这里不写死任何一句面向用户的话：
 * 中英文各一份的东西散在两个文件里迟早会对不上 —— 第 232 轮刚吃过这个亏
 * （React 组件改了、日报生成器模板没改，CI 红了三天）。
 */

type Entry = { id: number; ts: number; nickname: string; content: string };

const API = "/api/guestbook";
const PAGE = 20;

function formatTs(ts: number, lang: string): string {
  const d = new Date(ts * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return lang === "en" ? `${y}-${m}-${dd} ${hh}:${mm}` : `${y}年${m}月${dd}日 ${hh}:${mm}`;
}

/**
 * 读一条界面文案。
 *
 * 参数是**完整属性名**（`data-t-sent`），不是驼峰 key —— `dataset` 的属性名是驼峰
 * （`data-t-list-fail` → `dataset.tListFail`），用 `dataset[`t${key}`]` 拼会得到
 * `tlistFail`，大小写一错就静默拿到 undefined。第 233 轮第一次写就是这么错的：
 * 提示语全变成空字符串、按钮文案被覆盖成空白，页面上看不出来（框还在、点击也有反应），
 * 只有"文案是空的"这一条能发现问题。所以改成显式属性名，拼错就是 null 一眼能看见。
 */
function text(root: HTMLElement, attr: string): string {
  return root.getAttribute(attr) ?? "";
}

export function mountGuestbook(root: HTMLElement): () => void {
  const lang = root.dataset.lang || "zh";
  const form = root.querySelector<HTMLFormElement>("[data-gb-form]");
  const nickname = root.querySelector<HTMLInputElement>("[data-gb-nickname]");
  const email = root.querySelector<HTMLInputElement>("[data-gb-email]");
  const content = root.querySelector<HTMLTextAreaElement>("[data-gb-content]");
  const website = root.querySelector<HTMLInputElement>("[data-gb-website]");
  const homepage = root.querySelector<HTMLInputElement>("[data-gb-homepage]");
  const count = root.querySelector<HTMLElement>("[data-gb-count]");
  const submitBtn = root.querySelector<HTMLButtonElement>("[data-gb-submit]");
  const notice = root.querySelector<HTMLElement>("[data-gb-notice]");
  const totalEl = root.querySelector<HTMLElement>("[data-gb-total]");
  const loadingEl = root.querySelector<HTMLElement>("[data-gb-loading]");
  const emptyEl = root.querySelector<HTMLElement>("[data-gb-empty]");
  const listEl = root.querySelector<HTMLUListElement>("[data-gb-items]");
  const moreEl = root.querySelector<HTMLElement>("[data-gb-more]");
  const moreBtn = root.querySelector<HTMLButtonElement>("[data-gb-loadmore]");
  const template = root.querySelector<HTMLTemplateElement>("[data-gb-template]");
  if (!form || !content || !submitBtn || !notice || !listEl || !template) return () => {};

  const items: Entry[] = [];
  let hasMore = false;
  let loadingMore = false;
  let submitting = false;
  let loaded = false;

  const OK_CLASSES = ["bg-green-50", "dark:bg-green-950/30", "text-green-800", "dark:text-green-300", "border", "border-green-200", "dark:border-green-800"];
  const ERR_CLASSES = ["bg-red-50", "dark:bg-red-950/30", "text-red-800", "dark:text-red-300", "border", "border-red-200", "dark:border-red-800"];

  function setNotice(kind: "ok" | "err" | null, msg = ""): void {
    if (!kind) {
      notice!.hidden = true;
      notice!.textContent = "";
      notice!.classList.remove(...OK_CLASSES, ...ERR_CLASSES);
      return;
    }
    notice!.hidden = false;
    notice!.textContent = msg;
    notice!.classList.remove(...OK_CLASSES, ...ERR_CLASSES);
    notice!.classList.add(...(kind === "ok" ? OK_CLASSES : ERR_CLASSES));
  }

  function renderOne(item: Entry): void {
    const frag = template!.content.cloneNode(true) as DocumentFragment;
    const li = frag.querySelector("li");
    if (!li) return;
    li.dataset.gbId = String(item.id);
    const name = frag.querySelector("[data-gb-name]");
    const time = frag.querySelector("[data-gb-time]");
    const body = frag.querySelector("[data-gb-text]");
    if (name) name.textContent = item.nickname;
    if (time) time.textContent = formatTs(item.ts, lang);
    if (body) body.textContent = item.content;
    listEl!.appendChild(frag);
  }

  function showList(): void {
    if (loadingEl) loadingEl.hidden = true;
    listEl!.hidden = items.length === 0;
    if (emptyEl) emptyEl.hidden = items.length > 0;
    if (moreEl) moreEl.hidden = !hasMore;
  }

  function appendItems(next: Entry[]): void {
    for (const item of next) {
      // 后端按 ts 倒序返回，同一页内不会重复；跨页边界可能重叠一条
      if (items.some((existing) => existing.id === item.id)) continue;
      items.push(item);
      renderOne(item);
    }
  }

  function setCountText(total: number): void {
    if (!totalEl) return;
    totalEl.dataset.gbTotal = String(total);
    totalEl.textContent = String(total);
  }

  async function loadFirst(): Promise<void> {
    if (loaded) return;
    loaded = true;
    try {
      const response = await fetch(`${API}?limit=${PAGE}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = (await response.json()) as { items?: Entry[]; total?: number };
      const list = Array.isArray(data.items) ? data.items : [];
      appendItems(list);
      setCountText(typeof data.total === "number" ? data.total : list.length);
      hasMore = list.length >= PAGE;
    } catch {
      setNotice("err", text(root, "data-t-list-fail"));
    } finally {
      if (loadingEl) loadingEl.hidden = true;
      showList();
    }
  }

  async function loadMore(): Promise<void> {
    const last = items[items.length - 1];
    if (!last || loadingMore) return;
    loadingMore = true;
    if (moreBtn) {
      moreBtn.disabled = true;
      moreBtn.textContent = text(root, "data-t-loading-more");
    }
    try {
      const response = await fetch(`${API}?limit=${PAGE}&before=${last.ts}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = (await response.json()) as { items?: Entry[] };
      const next = Array.isArray(data.items) ? data.items : [];
      appendItems(next);
      hasMore = next.length >= PAGE;
    } catch {
      setNotice("err", text(root, "data-t-list-fail"));
    } finally {
      loadingMore = false;
      if (moreBtn) {
        moreBtn.disabled = false;
        moreBtn.textContent = text(root, "data-t-load-more");
      }
      showList();
    }
  }

  function syncSubmitState(): void {
    const trimmed = content!.value.trim();
    if (count) count.textContent = String(content!.value.length);
    // 正文不足 5 字就别让人点（原来 React 里是 disabled={content.trim().length < 5}）
    submitBtn!.disabled = submitting || trimmed.length < 5;
    submitBtn!.textContent = submitting ? text(root, "data-t-submitting") : text(root, "data-t-submit");
  }

  async function submit(): Promise<void> {
    if (submitting) return;
    setNotice(null);
    const trimmed = content!.value.trim();
    if (trimmed.length < 5) {
      setNotice("err", text(root, "data-t-too-short"));
      return;
    }
    if (trimmed.length > 2000) {
      setNotice("err", text(root, "data-t-too-long"));
      return;
    }
    const emailValue = (email?.value ?? "").trim();
    if (emailValue && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailValue)) {
      setNotice("err", text(root, "data-t-invalid-email"));
      return;
    }
    submitting = true;
    syncSubmitState();
    try {
      const response = await fetch(API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nickname: (nickname?.value ?? "").trim() || null,
          content: trimmed,
          email: emailValue || null,
          website: website?.value || null,
          homepage: homepage?.value || null,
        }),
      });
      if (response.status === 429) {
        setNotice("err", text(root, "data-t-rate-limited"));
        return;
      }
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setNotice("err", text(root, "data-t-submit-fail") + (data.error || `HTTP ${response.status}`));
        return;
      }
      setNotice("ok", text(root, "data-t-sent"));
      content!.value = "";
      if (email) email.value = "";
    } catch (error) {
      const message = error instanceof Error ? error.message : "network";
      setNotice("err", text(root, "data-t-submit-fail") + message);
    } finally {
      submitting = false;
      syncSubmitState();
    }
  }

  const onSubmit = (event: Event): void => {
    event.preventDefault();
    void submit();
  };
  const onInput = (): void => syncSubmitState();
  const onMore = (): void => void loadMore();

  form.addEventListener("submit", onSubmit);
  content.addEventListener("input", onInput);
  moreBtn?.addEventListener("click", onMore);
  syncSubmitState();

  // 第一页只在进入视口后才拉（原来是 client:visible）。没有 IntersectionObserver
  // 的环境（老浏览器、测试里的 jsdom 替代品）直接拉，别让留言墙永远空着。
  let observer: IntersectionObserver | null = null;
  if (typeof IntersectionObserver === "function") {
    observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer?.disconnect();
          observer = null;
          void loadFirst();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(form);
  } else {
    void loadFirst();
  }

  return () => {
    observer?.disconnect();
    form.removeEventListener("submit", onSubmit);
    content.removeEventListener("input", onInput);
    moreBtn?.removeEventListener("click", onMore);
  };
}
