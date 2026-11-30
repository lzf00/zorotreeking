/**
 * AI 助手的原生实现（第 239 轮）。
 *
 * 原来是 `AIChatWidget.tsx`（679 行 React 组件），由 `src/entrypoints/ai-chat.tsx`
 * 用 `createRoot` 挂载 —— 全站最后一块 React。这轮换成原生 DOM：
 * markup 与样式来自 `src/lib/chat-view.ts`（同一份也被 `ChatLauncher.astro` 用来
 * 渲染静态图标），这里只负责状态与行为。
 *
 * 懒加载契约没变：`ChatLauncher` 先渲染纯 HTML 按钮，点了才 import 这一块。
 * 行为契约（第 142 轮）也没变：非模态浮层（不声明模态）、不做焦点陷阱；打开时焦点进输入框，
 * 关闭时回到悬浮按钮；对话记录 `role="log"` 播报流式回复。
 */
import DOMPurify from "dompurify";
import { marked } from "marked";

import {
  CHAT_STYLES,
  HISTORY_KEY,
  MODEL_KEY,
  SESSION_KEY,
  chatEmptyMarkup,
  chatLauncherMarkup,
  chatPanelMarkup,
  createBubble,
  updateBubble,
  type Intent,
  type Message,
  type Source,
} from "@/lib/chat-view";

type ModelsInfo = { models: string[]; default: string };

class ChatStreamError extends Error {}

marked.setOptions({ breaks: true, gfm: true });

function renderMd(text: string): string {
  try {
    return DOMPurify.sanitize(marked.parse(text || "") as string, {
      USE_PROFILES: { html: true },
      FORBID_TAGS: ["form", "input", "button", "iframe", "object", "embed", "style"],
      FORBID_ATTR: ["style"],
    });
  } catch {
    return "";
  }
}

function safeSourceUrl(value?: string): string | undefined {
  const url = value?.trim();
  if (!url) return undefined;
  if (/^https?:\/\//i.test(url)) return url;
  if (/^\/(?!\/)/.test(url)) return url;
  return undefined;
}

function toSource(value: unknown): Source | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const source = value as Record<string, unknown>;
  return {
    title: typeof source.title === "string" ? source.title : undefined,
    url: safeSourceUrl(typeof source.url === "string" ? source.url : undefined),
    snippet: typeof source.snippet === "string" ? source.snippet : undefined,
    site: typeof source.site === "string" ? source.site : undefined,
  };
}

/** 样式只注入一次（多语言页面/多次挂载都不会重复） */
function ensureStyles(): void {
  if (document.getElementById("ai-chat-styles")) return;
  const style = document.createElement("style");
  style.id = "ai-chat-styles";
  style.textContent = CHAT_STYLES;
  document.head.append(style);
}

export function mountAiChat(container: HTMLElement): { destroy: () => void } {
  ensureStyles();

  let open = true;
  let messages: Message[] = [];
  let sending = false;
  let webSearch = false;
  let unread = false;
  let models: string[] = [];
  let currentModel = "Kimi-K2.5";
  let sessionId = "";
  // 流式回复的令牌：清空会话 / 组件卸载时自增，让还在跑的那一路立刻作废
  let streamToken = 0;
  let inFlight: AbortController | null = null;

  // ── 读本地历史（坏数据就当作没有，别让整个挂件崩掉）
  try {
    sessionId = localStorage.getItem(SESSION_KEY) || "";
    const hist = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]") as Message[];
    if (Array.isArray(hist)) {
      messages = hist
        .filter((message) => message && (message.role === "user" || message.role === "assistant") && typeof message.text === "string")
        .map((message) => ({ ...message, html: message.role === "assistant" ? renderMd(message.text) : undefined }));
    }
    const saved = localStorage.getItem(MODEL_KEY) || "";
    if (saved) currentModel = saved;
  } catch {}

  // ── DOM 骨架
  container.innerHTML = `<div data-chat-launcher-host></div><div data-chat-panel-host></div>`;
  const launcherHost = container.querySelector<HTMLElement>("[data-chat-launcher-host]")!;
  const panelHost = container.querySelector<HTMLElement>("[data-chat-panel-host]")!;

  function paintLauncher(): void {
    launcherHost.innerHTML = chatLauncherMarkup({ open, unread });
  }

  paintLauncher();

  function buildPanel(): void {
    panelHost.innerHTML = chatPanelMarkup({ webSearch });
    const log = panelHost.querySelector<HTMLElement>("[data-chat-log]")!;
    refreshEmpty();
    for (const message of messages) log.append(createBubble(message));
    bindPanel();
    applyModels();
    scrollToBottom();
  }

  function destroyPanel(): void {
    panelHost.innerHTML = "";
  }

  function refreshEmpty(): void {
    const log = panelHost.querySelector<HTMLElement>("[data-chat-log]");
    if (!log) return;
    const existing = log.querySelector("[data-chat-empty]");
    if (messages.length === 0 && !existing) log.innerHTML = chatEmptyMarkup();
    else if (messages.length > 0 && existing) existing.remove();
  }

  function scrollToBottom(): void {
    const log = panelHost.querySelector<HTMLElement>("[data-chat-log]");
    if (log) log.scrollTop = log.scrollHeight;
  }

  function refreshComposer(): void {
    const textarea = panelHost.querySelector<HTMLTextAreaElement>("[data-chat-input]");
    const sendButton = panelHost.querySelector<HTMLButtonElement>("[data-chat-send]");
    const status = panelHost.querySelector<HTMLElement>("[data-chat-status]");
    if (textarea) textarea.disabled = sending;
    if (sendButton) sendButton.disabled = sending || !(textarea?.value ?? "").trim();
    if (status) status.textContent = sending ? "回复中…" : "";
  }

  /**
   * 模型列表到达后的增量更新。
   *
   * 早先这里直接 `buildPanel()` —— 面板会整块重建，**正在输入框里打的字会被清空**。
   * React 版不会（状态在组件里，重新渲染不碰 DOM 之外的 input value），
   * 所以这是第 239 轮改写的回归，本轮修掉：只往头部插 `<select>`、更新副标题。
   */
  function applyModels(): void {
    refreshModelLine();
    if (models.length <= 1) return;
    const actions = panelHost.querySelector<HTMLElement>(".zc-header-actions");
    if (!actions) return;
    let select = panelHost.querySelector<HTMLSelectElement>("[data-chat-model]");
    if (!select) {
      const created = document.createElement("select");
      created.className = "zc-model";
      created.dataset.chatModel = "";
      created.title = "切换模型";
      created.setAttribute("aria-label", "切换模型");
      created.addEventListener("change", () => {
        currentModel = created.value;
        try {
          localStorage.setItem(MODEL_KEY, currentModel);
        } catch {}
        refreshModelLine();
      });
      actions.prepend(created);
      select = created;
    }
    // 选项用 DOM 造，别拼字符串：模型名是外部数据，不给自己找 XSS 的口子
    select.replaceChildren(
      ...models.map((name) => {
        const option = document.createElement("option");
        option.value = name;
        option.textContent = name;
        return option;
      }),
    );
    select.value = currentModel;
  }

  function refreshModelLine(): void {
    const line = panelHost.querySelector<HTMLElement>("[data-chat-model-line]");
    if (line) line.textContent = `${currentModel} · 联网搜索可选`;
  }

  function lastAssistantElement(): HTMLElement | null {
    const log = panelHost.querySelector<HTMLElement>("[data-chat-log]");
    const nodes = log?.querySelectorAll<HTMLElement>(".zc-msg--assistant");
    return nodes && nodes.length ? nodes[nodes.length - 1] : null;
  }

  // ── 打开 / 关闭（焦点契约：进输入框 / 回悬浮按钮）
  function setOpen(next: boolean): void {
    if (next === open) return;
    open = next;
    unread = false;
    paintLauncher();
    if (open) {
      buildPanel();
      window.setTimeout(() => panelHost.querySelector<HTMLTextAreaElement>("[data-chat-input]")?.focus(), 60);
    } else {
      destroyPanel();
      launcherHost.querySelector<HTMLButtonElement>("[data-chat-launcher]")?.focus();
    }
  }

  function toggle(): void {
    setOpen(!open);
  }

  launcherHost.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement | null)?.closest("[data-chat-launcher]");
    if (button) toggle();
  });

  function onDocumentKeyDown(event: KeyboardEvent): void {
    if (event.key === "Escape" && open) setOpen(false);
  }
  document.addEventListener("keydown", onDocumentKeyDown);

  // ── 发送与流式回复
  function pushMessage(message: Message): HTMLElement {
    messages = [...messages, message];
    refreshEmpty();
    const log = panelHost.querySelector<HTMLElement>("[data-chat-log]");
    const node = createBubble(message);
    log?.append(node);
    scrollToBottom();
    return node;
  }

  function replaceLast(message: Message, token?: number): void {
    // 清空会话后旧流还在跑：它既不该改状态，也不该往已清空的 DOM 里追加
    if (token !== undefined && token !== streamToken) return;
    messages = [...messages.slice(0, -1), message];
    const node = lastAssistantElement();
    if (node) updateBubble(node, message);
    scrollToBottom();
  }

  function persist(): void {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(messages.slice(-50)));
    } catch {}
  }

  async function send(raw: string): Promise<void> {
    const text = raw.trim();
    if (!text || sending) return;
    const token = ++streamToken;
    const controller = new AbortController();
    inFlight = controller;
    sending = true;
    pushMessage({ role: "user", text });
    const assistantMessage: Message = { role: "assistant", text: "" };
    pushMessage(assistantMessage);
    const textarea = panelHost.querySelector<HTMLTextAreaElement>("[data-chat-input]");
    if (textarea) textarea.value = "";
    refreshComposer();
    persist();

    try {
      const resp = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ session_id: sessionId, message: text, model: currentModel, web_search: webSearch }),
      });
      if (resp.status === 429) {
        replaceLast({ role: "assistant", text: "请慢一点，每分钟最多 20 次。", error: true, html: "请慢一点，每分钟最多 20 次。" });
        persist();
        return;
      }
      if (!resp.ok) throw new Error(`服务器返回 HTTP ${resp.status}`);
      if (!resp.body) throw new Error("no body");

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let contentBuf = "";
      let reasoningBuf = "";
      let sources: Source[] | undefined;
      let intent: Intent | undefined;

      const handleSseLine = (rawLine: string): void => {
        if (token !== streamToken) return;
        const line = rawLine.replace(/\r$/, "");
        if (!line.startsWith("data:")) return;
        const data = line.slice(5).trimStart();
        if (!data || data === "[DONE]") return;

        let obj: Record<string, unknown>;
        try {
          const parsed = JSON.parse(data) as unknown;
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
          obj = parsed as Record<string, unknown>;
        } catch (error) {
          console.error("[chat] invalid SSE JSON:", error);
          return;
        }

        if (typeof obj.session_id === "string" && obj.session_id) {
          sessionId = obj.session_id;
          try {
            localStorage.setItem(SESSION_KEY, sessionId);
          } catch {}
        }
        if (obj.type === "sources") {
          sources = Array.isArray(obj.sources)
            ? obj.sources.map(toSource).filter((source): source is Source => Boolean(source))
            : [];
          if (typeof obj.intent === "string") {
            intent = {
              intent: obj.intent,
              intent_label: typeof obj.intent_label === "string" ? obj.intent_label : undefined,
              intent_emoji: typeof obj.intent_emoji === "string" ? obj.intent_emoji : undefined,
            };
          }
        } else if (obj.type === "reasoning" && typeof obj.text === "string") {
          reasoningBuf += obj.text;
        } else if (obj.type === "content" && typeof obj.text === "string") {
          contentBuf += obj.text;
        } else if (obj.type === "error") {
          throw new ChatStreamError(typeof obj.text === "string" && obj.text ? obj.text : "服务器错误");
        }

        replaceLast({
          role: "assistant",
          text: contentBuf,
          html: renderMd(contentBuf),
          reasoning: reasoningBuf || undefined,
          sources,
          intent,
        });
      };

      for (;;) {
        if (token !== streamToken) {
          await reader.cancel().catch(() => {});
          return;
        }
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        lines.forEach(handleSseLine);
      }
      buffer += decoder.decode();
      if (buffer) buffer.split("\n").forEach(handleSseLine);
      if (token !== streamToken) return;
      if (!open) {
        unread = true;
        paintLauncher();
      }
    } catch (error) {
      // 用户主动清空/关闭导致的 abort 不是错误，别往气泡里写「请求失败」
      if (token !== streamToken || (error instanceof DOMException && error.name === "AbortError")) return;
      const message = error instanceof Error ? error.message : String(error);
      replaceLast({ role: "assistant", text: `请求失败：${message}`, error: true, html: `请求失败：${message}` });
    } finally {
      if (inFlight === controller) inFlight = null;
      if (token === streamToken) {
        sending = false;
        refreshComposer();
        persist();
      }
    }
  }

  async function clearHistory(): Promise<void> {
    if (!confirm("清空当前会话？\n（同时通知服务器删除内存里的对话历史）")) return;
    // 有流在跑就先作废：否则它会把答案写回已清空的会话（刷新后出现没有提问的回答）
    streamToken += 1;
    inFlight?.abort();
    inFlight = null;
    sending = false;
    const oldSession = sessionId;
    sessionId = "";
    try {
      localStorage.removeItem(SESSION_KEY);
      localStorage.removeItem(HISTORY_KEY);
    } catch {}
    messages = [];
    const log = panelHost.querySelector<HTMLElement>("[data-chat-log]");
    if (log) log.innerHTML = chatEmptyMarkup();
    refreshComposer();
    // 同步通知服务器清除内存里的 session 历史（隐私政策第 7 条）
    if (oldSession) {
      fetch("/api/chat/clear", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: oldSession }),
        keepalive: true,
      }).catch(() => {});
    }
  }

  function bindPanel(): void {
    const log = panelHost.querySelector<HTMLElement>("[data-chat-log]");
    log?.addEventListener("click", (event) => {
      const suggest = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-chat-suggest]");
      if (suggest) void send(suggest.textContent ?? "");
    });

    panelHost.querySelector<HTMLButtonElement>("[data-chat-clear]")?.addEventListener("click", () => void clearHistory());

    const webSearchInput = panelHost.querySelector<HTMLInputElement>("[data-chat-websearch]");
    webSearchInput?.addEventListener("change", () => {
      webSearch = webSearchInput.checked;
      webSearchInput.closest(".zc-websearch")?.classList.toggle("zc-websearch--on", webSearch);
    });

    const textarea = panelHost.querySelector<HTMLTextAreaElement>("[data-chat-input]");
    textarea?.addEventListener("input", () => refreshComposer());
    textarea?.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        void send(textarea.value);
      }
    });

    panelHost.querySelector<HTMLFormElement>("[data-chat-form]")?.addEventListener("submit", (event) => {
      event.preventDefault();
      void send(textarea?.value ?? "");
    });

    refreshComposer();
  }

  // 首屏：面板直接展开（用户已经点过一次悬浮按钮）
  buildPanel();
  paintLauncher();
  window.setTimeout(() => panelHost.querySelector<HTMLTextAreaElement>("[data-chat-input]")?.focus(), 60);

  // 模型列表（失败就保持默认，不影响聊天）
  fetch("/api/models")
    .then((resp) => {
      if (!resp.ok) throw new Error(`models HTTP ${resp.status}`);
      return resp.json() as Promise<ModelsInfo>;
    })
    .then((info) => {
      const available = Array.isArray(info.models)
        ? info.models.filter((name): name is string => typeof name === "string" && name.length > 0)
        : [];
      if (!available.length) return;
      models = available;
      const saved = localStorage.getItem(MODEL_KEY) || "";
      if (saved && available.includes(saved)) currentModel = saved;
      else if (typeof info.default === "string" && available.includes(info.default)) currentModel = info.default;
      else currentModel = available[0];
      if (open) applyModels();
    })
    .catch(() => {});

  return {
    destroy: () => {
      streamToken += 1;
      inFlight?.abort();
      document.removeEventListener("keydown", onDocumentKeyDown);
      container.innerHTML = "";
    },
  };
}

/** 兼容旧调用点：`mountAiChat(host)` 直接打开面板 */
export default mountAiChat;
