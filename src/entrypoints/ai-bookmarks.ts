export type Bookmark = {
  id: string;
  title: string;
  url: string;
  source: string;
  date: string;
  savedAt: string;
  topic?: string;
};

export const MAX_BOOKMARKS = 200;
const STORAGE_KEY = "zoro:ai-bookmarks:v1";
let aiBookmarksMounted = false;
type CommitContext = { type: "remove"; index: number } | { type: "clear" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function validHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

/** Validate untrusted storage, keep the newest copy of each id, and cap the list. */
export function normalizeBookmarks(raw: unknown): Bookmark[] {
  if (!isRecord(raw) || raw.version !== 1 || !Array.isArray(raw.items)) return [];

  const valid: Bookmark[] = [];
  for (const entry of raw.items) {
    if (!isRecord(entry)) continue;
    const id = typeof entry.id === "string" ? entry.id.trim() : "";
    const title = typeof entry.title === "string" ? entry.title.trim() : "";
    const url = typeof entry.url === "string" ? entry.url.trim() : "";
    const source = typeof entry.source === "string" ? entry.source.trim() : "";
    const date = typeof entry.date === "string" ? entry.date.trim() : "";
    const savedAt = typeof entry.savedAt === "string" ? entry.savedAt.trim() : "";
    const topic = typeof entry.topic === "string" ? entry.topic.trim() : "";
    if (!id || !title || !url || !source || !date || !savedAt || !validHttpUrl(url)) continue;
    const timestamp = Date.parse(savedAt);
    if (!Number.isFinite(timestamp)) continue;

    const bookmark: Bookmark = {
      id,
      title,
      url,
      source,
      date,
      savedAt: new Date(timestamp).toISOString(),
    };
    if (topic) bookmark.topic = topic;
    valid.push(bookmark);
  }

  valid.sort((a, b) => b.savedAt.localeCompare(a.savedAt) || a.id.localeCompare(b.id));
  const byId = new Map<string, Bookmark>();
  for (const bookmark of valid) {
    if (!byId.has(bookmark.id)) byId.set(bookmark.id, bookmark);
  }
  return [...byId.values()].slice(0, MAX_BOOKMARKS);
}

/** Toggle by canonical id without mutating the caller's array. */
export function toggleBookmark(items: readonly Bookmark[], item: Bookmark): Bookmark[] {
  const current = normalizeBookmarks({ version: 1, items });
  if (current.some((entry) => entry.id === item.id)) {
    return current.filter((entry) => entry.id !== item.id);
  }
  return normalizeBookmarks({ version: 1, items: [...current, item] });
}

/** Mount the shared AI-section enhancement. Storage failure never blocks reading. */
export function mountAiBookmarks(): void {
  if (aiBookmarksMounted) return;
  aiBookmarksMounted = true;

  const zh = !document.documentElement.lang.toLowerCase().startsWith("en");
  const copy = zh
    ? {
        save: "收藏",
        saved: "已收藏",
        remove: "移除",
        empty: "还没有收藏。去全部动态里挑几篇稍后读。",
        count: (count: number) => `${count} 条收藏 · 仅保存在当前浏览器`,
        clearConfirm: "确定清空当前浏览器里的全部收藏吗？此操作无法撤销。",
        corrupted: "部分收藏数据无法读取，已忽略损坏内容；其他收藏仍可使用。",
        sessionOnly: "浏览器存储不可用，收藏仅本次会话有效。",
      }
    : {
        save: "Save",
        saved: "Saved",
        remove: "Remove",
        empty: "No saved items yet. Pick a few from all AI updates to read later.",
        count: (count: number) => `${count} saved ${count === 1 ? "item" : "items"} · this browser only`,
        clearConfirm: "Clear every bookmark saved in this browser? This cannot be undone.",
        corrupted: "Some saved data could not be read. Damaged entries were ignored; other bookmarks still work.",
        sessionOnly: "Browser storage is unavailable. Bookmarks are valid for this session only.",
      };

  let bookmarks: Bookmark[] = [];
  let warning = "";

  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored !== null) {
      try {
        const parsed: unknown = JSON.parse(stored);
        if (!isRecord(parsed) || parsed.version !== 1 || !Array.isArray(parsed.items)) {
          warning = copy.corrupted;
        } else {
          bookmarks = normalizeBookmarks(parsed);
          if (bookmarks.length !== parsed.items.length) warning = copy.corrupted;
        }
      } catch {
        warning = copy.corrupted;
      }
    }
  } catch {
    warning = copy.sessionOnly;
  }

  const list = document.querySelector<HTMLUListElement>("[data-bookmark-list]");
  const count = document.querySelector<HTMLElement>("[data-bookmark-count]");
  const empty = document.querySelector<HTMLElement>("[data-bookmark-empty]");
  const clear = document.querySelector<HTMLButtonElement>("[data-bookmark-clear]");
  const allLink = document.querySelector<HTMLAnchorElement>("[data-bookmark-all]");
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-ai-bookmark]"));

  const showWarning = () => {
    for (const outlet of document.querySelectorAll<HTMLElement>("[data-bookmark-storage-warning]")) {
      outlet.textContent = warning;
      outlet.hidden = !warning;
    }
  };

  const syncButtons = () => {
    for (const button of buttons) {
      const id = button.closest<HTMLLIElement>("li[data-id]")?.dataset.id;
      const saved = bookmarks.some((entry) => entry.id === id);
      button.hidden = false;
      button.setAttribute("aria-pressed", saved ? "true" : "false");
      button.textContent = saved ? copy.saved : copy.save;
    }
  };

  const renderPage = () => {
    if (!list) return;
    list.replaceChildren();

    for (const bookmark of bookmarks) {
      const row = document.createElement("li");
      row.className = "py-4 flex items-start justify-between gap-4";
      row.dataset.id = bookmark.id;

      const content = document.createElement("div");
      content.className = "min-w-0 flex-1";
      const link = document.createElement("a");
      link.href = bookmark.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.className = "text-sm font-medium leading-snug break-words hover:text-section-ai transition-colors";
      link.textContent = bookmark.title;
      const meta = document.createElement("p");
      meta.className = "mt-1 font-mono text-[11px] text-[var(--text-tertiary)]";
      meta.textContent = [bookmark.date, bookmark.source, bookmark.topic].filter(Boolean).join(" · ");
      content.append(link, meta);

      const removeButton = document.createElement("button");
      removeButton.type = "button";
      removeButton.setAttribute("data-bookmark-remove", bookmark.id);
      removeButton.className = "shrink-0 min-h-11 px-3 text-xs underline decoration-[var(--border)] hover:decoration-current";
      removeButton.textContent = copy.remove;
      row.append(content, removeButton);
      list.append(row);
    }

    if (count) count.textContent = copy.count(bookmarks.length);
    if (empty) {
      empty.textContent = copy.empty;
      empty.hidden = bookmarks.length > 0;
    }
    if (clear) clear.hidden = bookmarks.length === 0;
  };

  const sync = () => {
    syncButtons();
    renderPage();
    showWarning();
  };

  const restoreFocus = (context?: CommitContext) => {
    if (!context) return;
    if (context.type === "clear") {
      allLink?.focus();
      return;
    }
    const removeButtons = list
      ? Array.from(list.querySelectorAll<HTMLButtonElement>("[data-bookmark-remove]"))
      : [];
    const nextButton = removeButtons[Math.min(context.index, removeButtons.length - 1)];
    if (nextButton) nextButton.focus();
    else allLink?.focus();
  };

  const commit = (next: Bookmark[], context?: CommitContext) => {
    bookmarks = next;
    warning = "";
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, items: bookmarks }));
    } catch {
      // Keep the in-memory state so a blocked/quota-limited store does not lose the action.
      warning = copy.sessionOnly;
    }
    sync();
    restoreFocus(context);
  };

  for (const button of buttons) {
    button.addEventListener("click", () => {
      const row = button.closest<HTMLLIElement>("li[data-id]");
      if (!row) return;
      const link = row.querySelector<HTMLAnchorElement>("a[href]");
      const id = row.dataset.id?.trim() ?? "";
      const title = link?.textContent?.trim() ?? "";
      const url = link?.href.trim() ?? "";
      const source = row.querySelector<HTMLElement>(".ai-item-source")?.textContent?.trim() ?? "";
      const date = row.querySelector<HTMLTimeElement>("time")?.dateTime.trim() ?? "";
      if (!id || !title || !url || !source || !date) return;
      commit(toggleBookmark(bookmarks, {
        id,
        title,
        url,
        source,
        date,
        topic: row.dataset.topic?.trim() || undefined,
        savedAt: new Date().toISOString(),
      }));
    });
  }

  list?.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const removeButton = event.target.closest<HTMLButtonElement>("[data-bookmark-remove]");
    if (!removeButton || !list.contains(removeButton)) return;
    const index = bookmarks.findIndex((entry) => entry.id === removeButton.dataset.bookmarkRemove);
    if (index < 0) return;
    commit(toggleBookmark(bookmarks, bookmarks[index]!), { type: "remove", index });
  });

  clear?.addEventListener("click", () => {
    if (bookmarks.length > 0 && window.confirm(copy.clearConfirm)) commit([], { type: "clear" });
  });

  sync();
}
