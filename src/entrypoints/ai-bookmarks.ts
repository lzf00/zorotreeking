import { normalizeBookmarks, toggleBookmark } from "@/lib/ai-bookmark-store";
import type { Bookmark } from "@/lib/ai-bookmark-store";
import {
  MAX_IMPORT_BYTES,
  mergeImportedBookmarks,
  parseBookmarkImport,
  serializeBookmarks,
} from "@/lib/ai-bookmark-transfer";
import type { BookmarkImportResult } from "@/lib/ai-bookmark-transfer";
import { siteDateString } from "@/lib/site-date";
import { createFeedItem } from "@/lib/ai-feed-dom";
import { loadReadIds, markRead, normalizeReadIds, saveReadIds } from "@/lib/ai-read-store";
export { MAX_BOOKMARKS, normalizeBookmarks, toggleBookmark } from "@/lib/ai-bookmark-store";
export type { Bookmark } from "@/lib/ai-bookmark-store";

const STORAGE_KEY = "zoro:ai-bookmarks:v1";
let aiBookmarksMounted = false;
type CommitContext = { type: "remove"; index: number } | { type: "clear" };
type ImportSummary = { added: number; updated: number; unchanged: number; invalid: number; capDropped: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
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
        readCorrupted: "部分已读记录无法读取，已忽略损坏内容。",
        readSessionOnly: "浏览器存储不可用，已读状态仅本次会话有效。",
        imported: (counts: ImportSummary) => `导入完成：新增 ${counts.added}，更新 ${counts.updated}，未变更 ${counts.unchanged}，无效 ${counts.invalid}，容量未保存 ${counts.capDropped}。${counts.capDropped > 0 ? "有合法条目未保存：已达 200 条上限。" : ""}`,
        importMalformed: "导入失败：JSON 已损坏或文件格式不正确。",
        importWrongVersion: "导入失败：备份版本不受支持。",
        importTooLarge: "导入失败：文件超过 512 KiB 上限。",
        importEmpty: (invalid: number) => `导入失败：没有可导入的有效收藏；无效 ${invalid} 条。`,
        importReadError: "导入失败：无法读取所选文件。",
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
        readCorrupted: "Some read history was damaged and has been ignored.",
        readSessionOnly: "Browser storage is unavailable. Read history is valid for this session only.",
        imported: (counts: ImportSummary) => `Import complete: ${counts.added} added, ${counts.updated} updated, ${counts.unchanged} unchanged, ${counts.invalid} invalid, ${counts.capDropped} not saved (capacity).${counts.capDropped > 0 ? " Some valid items were not saved because the 200-item limit was reached." : ""}`,
        importMalformed: "Import failed: the JSON is malformed or the file structure is invalid.",
        importWrongVersion: "Import failed: this backup version is not supported.",
        importTooLarge: "Import failed: the file exceeds the 512 KiB limit.",
        importEmpty: (invalid: number) => `Import failed: no valid bookmarks to import; ${invalid} invalid.`,
        importReadError: "Import failed: the selected file could not be read.",
      };

  let bookmarks: Bookmark[] = [];
  let warning = "";
  let readWarning = "";
  let readStorage: Storage | null = null;
  let readIds = new Set<string>();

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

  try {
    readStorage = window.localStorage;
    const stored = loadReadIds(readStorage);
    readIds = new Set(stored.ids);
    if (stored.status === "corrupted") readWarning = copy.readCorrupted;
    if (stored.status === "unavailable") readWarning = copy.readSessionOnly;
  } catch {
    readWarning = copy.readSessionOnly;
  }

  const list = document.querySelector<HTMLUListElement>("[data-bookmark-list]");
  const count = document.querySelector<HTMLElement>("[data-bookmark-count]");
  const empty = document.querySelector<HTMLElement>("[data-bookmark-empty]");
  const clear = document.querySelector<HTMLButtonElement>("[data-bookmark-clear]");
  const allLink = document.querySelector<HTMLAnchorElement>("[data-bookmark-all]");
  const exportButton = document.querySelector<HTMLButtonElement>("[data-bookmark-export]");
  const importButton = document.querySelector<HTMLButtonElement>("[data-bookmark-import]");
  const fileInput = document.querySelector<HTMLInputElement>("[data-bookmark-import-file]");
  const importStatus = document.querySelector<HTMLElement>("[data-bookmark-import-status]");

  const showWarning = () => {
    for (const outlet of document.querySelectorAll<HTMLElement>("[data-bookmark-storage-warning]")) {
      const message = [warning, readWarning].filter(Boolean).join(" ");
      outlet.textContent = message;
      outlet.hidden = !message;
    }
  };

  const syncButtons = () => {
    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-ai-bookmark]"));
    for (const button of buttons) {
      const id = button.closest<HTMLLIElement>("li[data-id]")?.dataset.id;
      const saved = bookmarks.some((entry) => entry.id === id);
      button.hidden = false;
      button.setAttribute("aria-pressed", saved ? "true" : "false");
      button.textContent = saved ? copy.saved : copy.save;
    }
  };

  const syncReadState = () => {
    if (!list) return;
    for (const row of list.querySelectorAll<HTMLLIElement>("li[data-id][data-read]")) {
      row.dataset.read = readIds.has(row.dataset.id ?? "") ? "true" : "false";
    }
  };

  const renderPage = () => {
    if (exportButton) {
      exportButton.hidden = false;
      exportButton.disabled = bookmarks.length === 0;
    }
    if (importButton) importButton.hidden = false;
    if (!list) return;
    list.replaceChildren();

    for (const bookmark of bookmarks) {
      const row = createFeedItem({
        id: bookmark.id,
        title: bookmark.title,
        titleEn: bookmark.title,
        url: bookmark.url,
        source: bookmark.source,
        date: bookmark.date,
        topic: bookmark.topic ?? "",
        topics: bookmark.topic ? [bookmark.topic] : [],
        score: 0,
        band: "ref",
        digest: bookmark.date,
      }, { lang: zh ? "zh" : "en", topicLabel: bookmark.topic });
      row.classList.add("ai-bookmark-saved-item");
      row.querySelector("[data-ai-bookmark-slot]")?.remove();

      const removeButton = document.createElement("button");
      removeButton.type = "button";
      removeButton.setAttribute("data-bookmark-remove", bookmark.id);
      removeButton.className = "ai-bookmark-remove shrink-0 min-h-11 px-3 text-xs underline decoration-[var(--border)] hover:decoration-current";
      removeButton.textContent = copy.remove;
      row.querySelector(".ai-feed-card")?.append(removeButton);
      list.append(row);
    }

    if (count) count.textContent = copy.count(bookmarks.length);
    if (empty) {
      empty.textContent = copy.empty;
      empty.hidden = bookmarks.length > 0;
    }
    if (clear) clear.hidden = bookmarks.length === 0;
    syncReadState();
  };

  const sync = () => {
    renderPage();
    syncButtons();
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

  document.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest<HTMLButtonElement>("[data-ai-bookmark]");
    const row = button?.closest<HTMLLIElement>("li[data-id]");
    if (!row) return;
    const link = row.querySelector<HTMLAnchorElement>("a[href]");
    const id = row.dataset.id?.trim() ?? "";
    const title = link?.textContent?.trim() ?? "";
    const url = link?.href.trim() ?? "";
    const source = row.querySelector<HTMLElement>(".ai-item-source")?.textContent?.trim() ?? "";
    const date = row.querySelector<HTMLTimeElement>("time")?.dateTime.trim() ?? "";
    if (!id || !title || !url || !source || !date) return;
    const savedIndex = bookmarks.findIndex((entry) => entry.id === id);
    commit(toggleBookmark(bookmarks, {
      id,
      title,
      url,
      source,
      date,
      topic: row.dataset.topic?.trim() || undefined,
      savedAt: new Date().toISOString(),
    }), list?.contains(row) && savedIndex >= 0 ? { type: "remove", index: savedIndex } : undefined);
  });
  document.addEventListener("ai:feed-rendered", syncButtons);

  list?.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const titleLink = event.target.closest<HTMLAnchorElement>("a.ai-feed-title");
    const titleRow = titleLink?.closest<HTMLLIElement>("li[data-id]");
    if (titleLink && titleRow && list.contains(titleRow)) {
      const id = titleRow.dataset.id?.trim() ?? "";
      if (!id) return;
      if (readStorage) {
        const latest = loadReadIds(readStorage);
        readIds = new Set(normalizeReadIds({ version: 1, ids: [...readIds, ...latest.ids] }));
        if (latest.status === "corrupted") readWarning = copy.readCorrupted;
        if (latest.status === "unavailable") readWarning = copy.readSessionOnly;
      }
      const next = markRead([...readIds], id);
      readIds = new Set(next);
      if (readStorage && saveReadIds(readStorage, next)) readWarning = "";
      else readWarning = copy.readSessionOnly;
      syncReadState();
      showWarning();
      return;
    }
    const removeButton = event.target.closest<HTMLButtonElement>("[data-bookmark-remove]");
    if (!removeButton || !list.contains(removeButton)) return;
    const index = bookmarks.findIndex((entry) => entry.id === removeButton.dataset.bookmarkRemove);
    if (index < 0) return;
    commit(toggleBookmark(bookmarks, bookmarks[index]!), { type: "remove", index });
  });

  clear?.addEventListener("click", () => {
    if (bookmarks.length > 0 && window.confirm(copy.clearConfirm)) commit([], { type: "clear" });
  });

  exportButton?.addEventListener("click", () => {
    if (bookmarks.length === 0) return;
    const blob = new Blob([serializeBookmarks(bookmarks)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `zoro-ai-bookmarks-${siteDateString(new Date())}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  });

  const showImportError = (result: BookmarkImportResult) => {
    if (!importStatus) return;
    switch (result.status) {
      case "malformed":
        importStatus.textContent = copy.importMalformed;
        break;
      case "wrong-version":
        importStatus.textContent = copy.importWrongVersion;
        break;
      case "too-large":
        importStatus.textContent = copy.importTooLarge;
        break;
      case "empty":
        importStatus.textContent = copy.importEmpty(result.invalidCount);
        break;
      case "read-error":
        importStatus.textContent = copy.importReadError;
        break;
      case "ok":
        break;
    }
  };

  if (importButton && fileInput) {
    importButton.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", async () => {
      try {
        const file = fileInput.files?.[0];
        if (!file) return;
        if (file.size > MAX_IMPORT_BYTES) {
          showImportError(parseBookmarkImport("", file.size));
          return;
        }

        let parsed: BookmarkImportResult;
        try {
          parsed = parseBookmarkImport(await file.text(), file.size);
        } catch {
          parsed = { status: "read-error", validItems: [], invalidCount: 0, reasons: [] };
        }
        if (parsed.status !== "ok") {
          showImportError(parsed);
          return;
        }

        const result = mergeImportedBookmarks(bookmarks, parsed.validItems);
        commit(result.items);
        if (importStatus) {
          importStatus.textContent = copy.imported({ ...result.counts, invalid: parsed.invalidCount });
        }
      } catch {
        if (importStatus) importStatus.textContent = copy.importReadError;
      } finally {
        fileInput.value = "";
        importButton.focus();
      }
    });
  }

  sync();
}
