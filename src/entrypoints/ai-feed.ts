import { createFeedItem } from "@/lib/ai-feed-dom";
import {
  FEED_PAGE_SIZE,
  feedQueryString,
  filterFeedItems,
  normalizeFeedQuery,
  parseFeedIndex,
  type FeedQuery,
  type FeedRecord,
} from "@/lib/ai-feed-search";

const FEED_PARAMS = ["q", "topic", "source", "unread"] as const;
const EMPTY_QUERY: FeedQuery = { q: "", topic: "", source: "", unreadOnly: false };

function hasFeedParams(params: URLSearchParams): boolean {
  return FEED_PARAMS.some((key) => params.has(key));
}

/** Mount only the empty result outlets; existing SSR timelines are left untouched. */
export function mountAiFeed(): void {
  for (const resultRoot of document.querySelectorAll<HTMLElement>("[data-ai-feed][data-ai-feed-results]")) {
    if (resultRoot.dataset.aiFeedMounted === "true") continue;
    const filter = resultRoot.closest<HTMLElement>("[data-ai-filter]");
    const workspace = filter?.parentElement;
    const defaultContent = workspace?.querySelector<HTMLElement>(":scope > [data-ai-feed-default]");
    const form = filter?.querySelector<HTMLFormElement>("[data-ai-filter-form]");
    const search = filter?.querySelector<HTMLInputElement>("[data-ai-feed-search]");
    const topicSelect = filter?.querySelector<HTMLSelectElement>("[data-ai-feed-topic]");
    const sourceSelect = filter?.querySelector<HTMLSelectElement>("[data-ai-feed-source]");
    const unread = filter?.querySelector<HTMLInputElement>("[data-ai-feed-unread]");
    const status = filter?.querySelector<HTMLElement>("[data-ai-feed-status]");
    const moreButton = filter?.querySelector<HTMLButtonElement>("[data-ai-feed-more]");
    const dialog = filter?.querySelector<HTMLDialogElement>("[data-ai-filter-dialog]");
    const openButton = filter?.querySelector<HTMLButtonElement>("[data-ai-filter-open]");
    const closeButton = filter?.querySelector<HTMLButtonElement>("[data-ai-filter-close]");
    if (!filter || !defaultContent || !form || !search || !topicSelect || !sourceSelect || !unread || !status || !moreButton || !dialog || !openButton) {
      continue;
    }

    resultRoot.dataset.aiFeedMounted = "true";
    const lang = filter.dataset.lang === "en" ? "en" : "zh";
    const zh = lang === "zh";
    const fixedTopic = filter.dataset.topic ?? "";
    const entity = filter.dataset.entity ?? "";
    const mobile = window.matchMedia("(max-width: 699px)");
    const copy = zh
      ? {
          loading: "正在加载检索索引…",
          error: "检索暂时不可用，已保留原始列表。请重试。",
          empty: "没有找到匹配的动态，请调整关键词或筛选条件。",
          results: (total: number, shown: number) => `找到 ${total} 条结果，当前显示 ${shown} 条。`,
          more: (remaining: number) => `加载更多（剩余 ${remaining} 条）`,
        }
      : {
          loading: "Loading the search index…",
          error: "Search is unavailable. The original server-rendered list is preserved; please retry.",
          empty: "No matching updates. Try another keyword or filter.",
          results: (total: number, shown: number) => `${total} results; showing ${shown}.`,
          more: (remaining: number) => `Load more (${remaining} remaining)`,
        };

    let indexPromise: Promise<FeedRecord[]> | null = null;
    let currentResults: FeedRecord[] = [];
    let visibleCount = FEED_PAGE_SIZE;
    let runId = 0;

    async function loadFeedItems(): Promise<FeedRecord[]> {
      const response = await fetch("/ai/feed-index.json");
      if (!response.ok) throw new Error(`Feed index request failed: ${response.status}`);
      return parseFeedIndex(await response.json());
    }

    const getFeedItems = () => {
      if (!indexPromise) {
        indexPromise = loadFeedItems().catch((error: unknown) => {
          indexPromise = null;
          throw error;
        });
      }
      return indexPromise;
    };

    const queryFromControls = (): FeedQuery => {
      const params = new URLSearchParams();
      if (search.value) params.set("q", search.value);
      if (topicSelect.value) params.set("topic", topicSelect.value);
      if (sourceSelect.value) params.set("source", sourceSelect.value);
      if (unread.checked) params.set("unread", "1");
      const query = normalizeFeedQuery(params);
      if (fixedTopic) query.topic = fixedTopic;
      return query;
    };

    const syncControls = (query: FeedQuery) => {
      search.value = query.q;
      topicSelect.value = query.topic;
      sourceSelect.value = query.source;
      unread.checked = query.unreadOnly;
      if (fixedTopic) topicSelect.value = fixedTopic;
    };

    const writeUrl = (query: FeedQuery) => {
      const params = new URLSearchParams(window.location.search);
      for (const key of FEED_PARAMS) params.delete(key);
      for (const [key, value] of new URLSearchParams(feedQueryString(query))) params.set(key, value);
      const serialized = params.toString();
      history.replaceState(null, "", `${window.location.pathname}${serialized ? `?${serialized}` : ""}${window.location.hash}`);
    };

    const syncDialogLayout = () => {
      filter.classList.remove("ai-filter-bar--modal", "ai-filter-bar--inline");
      if (mobile.matches) {
        if (dialog.open) dialog.close();
        dialog.removeAttribute("open");
        if (typeof dialog.showModal !== "function") {
          filter.classList.add("ai-filter-bar--inline");
          dialog.setAttribute("open", "");
        }
      } else {
        if (dialog.open) dialog.close();
        dialog.setAttribute("open", "");
      }
    };

    const openFilters = () => {
      if (!mobile.matches) {
        dialog.setAttribute("open", "");
        return;
      }
      if (typeof dialog.showModal === "function") {
        if (!dialog.open) {
          filter.classList.add("ai-filter-bar--modal");
          dialog.showModal();
        }
      } else {
        filter.classList.add("ai-filter-bar--inline");
        dialog.setAttribute("open", "");
      }
    };

    const renderResults = () => {
      resultRoot.replaceChildren();
      const visible = currentResults.slice(0, visibleCount);
      const topicLabels = new Map(Array.from(topicSelect.options, (option) => [option.value, option.textContent ?? ""]));
      const byDate = new Map<string, FeedRecord[]>();
      for (const item of visible) {
        const group = byDate.get(item.date) ?? [];
        group.push(item);
        byDate.set(item.date, group);
      }
      for (const [date, entries] of byDate) {
        const section = document.createElement("section");
        section.className = "ai-feed-day";
        const heading = document.createElement("h2");
        heading.className = "ai-feed-day__title";
        const time = document.createElement("time");
        time.dateTime = date;
        time.textContent = date;
        heading.append(time);
        const list = document.createElement("ol");
        list.className = "ai-feed-day__items";
        for (const item of entries) {
          list.append(createFeedItem(item, { lang, topicLabel: topicLabels.get(item.topic) }));
        }
        section.append(heading, list);
        resultRoot.append(section);
      }

      const shown = Math.min(visibleCount, currentResults.length);
      status.textContent = currentResults.length === 0 ? copy.empty : copy.results(currentResults.length, shown);
      const remaining = Math.max(0, currentResults.length - shown);
      moreButton.hidden = remaining === 0;
      moreButton.textContent = copy.more(remaining);
      document.dispatchEvent(new CustomEvent("ai:feed-rendered"));
    };

    const activate = async (updateUrl: boolean) => {
      const thisRun = ++runId;
      const query = queryFromControls();
      if (updateUrl) writeUrl(query);
      visibleCount = FEED_PAGE_SIZE;
      status.textContent = copy.loading;
      try {
        const indexItems = await getFeedItems();
        if (thisRun !== runId) return;
        const languageItems = lang === "en"
          ? indexItems.filter((item) => Boolean(item.titleEn?.trim()))
          : indexItems;
        // Task 5 supplies persisted read IDs. This task deliberately owns no read store.
        currentResults = filterFeedItems(languageItems, query, new Set(), { entity: entity || undefined });
        defaultContent.hidden = true;
        resultRoot.hidden = false;
        renderResults();
      } catch {
        if (thisRun !== runId) return;
        currentResults = [];
        defaultContent.hidden = false;
        resultRoot.hidden = true;
        moreButton.hidden = true;
        status.textContent = copy.error;
      }
    };

    const restoreDefault = (clearUrl: boolean) => {
      runId += 1;
      currentResults = [];
      defaultContent.hidden = false;
      resultRoot.hidden = true;
      moreButton.hidden = true;
      status.textContent = "";
      if (clearUrl) writeUrl(EMPTY_QUERY);
    };

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void activate(true);
    });
    search.addEventListener("input", () => void activate(true));
    topicSelect.addEventListener("change", () => void activate(true));
    sourceSelect.addEventListener("change", () => void activate(true));
    unread.addEventListener("change", () => void activate(true));
    form.addEventListener("reset", () => {
      queueMicrotask(() => restoreDefault(true));
    });
    moreButton.addEventListener("click", () => {
      visibleCount += FEED_PAGE_SIZE;
      renderResults();
    });

    openButton.addEventListener("click", openFilters);
    closeButton?.addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", (event) => {
      if (mobile.matches && event.target === dialog) dialog.close();
    });
    dialog.addEventListener("close", () => {
      filter.classList.remove("ai-filter-bar--modal");
      if (mobile.matches) openButton.focus();
    });
    mobile.addEventListener("change", syncDialogLayout);
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && mobile.matches && dialog.open) {
        event.preventDefault();
        dialog.close();
        openButton.focus();
        return;
      }
      if (event.key === "/") {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        const target = event.target;
        if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
        event.preventDefault();
        openFilters();
        search.focus();
      }
    });

    window.addEventListener("popstate", () => {
      const params = new URLSearchParams(window.location.search);
      if (!hasFeedParams(params)) {
        syncControls({ ...EMPTY_QUERY, topic: fixedTopic });
        restoreDefault(false);
        return;
      }
      const query = normalizeFeedQuery(params);
      if (fixedTopic) query.topic = fixedTopic;
      syncControls(query);
      void activate(false);
    });

    form.hidden = false;
    openButton.hidden = false;
    syncDialogLayout();
    const initialParams = new URLSearchParams(window.location.search);
    if (hasFeedParams(initialParams)) {
      const initialQuery = normalizeFeedQuery(initialParams);
      if (fixedTopic) initialQuery.topic = fixedTopic;
      syncControls(initialQuery);
      void activate(false);
    }
  }
}
