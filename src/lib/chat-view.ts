/**
 * AI 助手浮层的共享渲染器（第 239 轮：React 组件 → 原生模块）。
 *
 * 和搜索、投资看板同一套路：**markup 与样式都放在这里**，构建期（`ChatLauncher` 的静态图标）
 * 与运行期（`src/entrypoints/ai-chat.ts`）共用一份。第 239 轮把最后一个 React 组件
 * （`AIChatWidget.tsx`，679 行）换掉，全站从此没有 React 运行时。
 *
 * 样式为什么是 CSS 字符串而不是 Tailwind class：这层浮层原本是 300 多行内联 style，
 * 逐条换成 class 容易在深浅主题/浏览器默认值上漂移；原样搬成 `.zc-*` 规则，
 * 值与原来一一对应，diff 里能直接对数。注入一次，所有页面共用。
 *
 * 契约（第 142 轮，别改）：
 *  - 非模态浮层：**不声明为模态对话框**、不做焦点陷阱（要能一边聊一边读页面）
 *  - 打开时聚焦输入框，关闭时焦点回到悬浮按钮
 *  - 对话记录 `role="log"` + `aria-live="polite"`；回复状态 `role="status"`
 */

export type Source = {
  title?: string;
  url?: string;
  snippet?: string;
  site?: string;
};

export type Intent = {
  intent?: string;
  intent_label?: string;
  intent_emoji?: string;
};

export type Message = {
  role: "user" | "assistant";
  text: string;
  /** 已消毒的 HTML（助手回复走 marked + DOMPurify；用户消息不用它） */
  html?: string;
  reasoning?: string;
  sources?: Source[];
  intent?: Intent;
  error?: boolean;
};

export const SESSION_KEY = "zoro-chat-session";
export const HISTORY_KEY = "zoro-chat-history";
export const MODEL_KEY = "zoro-chat-model";

export const SUGGESTED = [
  "这个站是关于什么的？",
  "推荐一篇本周值得读的 AI 论文",
  "今日大盘 + 我的观察池怎么样？",
  "最近有哪些徒步路线或旅行攻略？",
  "用一句话总结本站的内容定位",
];

/**
 * Q 版索隆 SVG 图标。
 *   - 绿色立体短发（带几缕翘起的头发）
 *   - 左眼竖向疤痕 + 闭眼
 *   - 右眼睁开（黑色圆点）
 *   - 左耳三只金色耳环
 *   - 下巴右侧伸出一把刀的握柄（三刀流暗示）
 */
export function zoroChibiIcon(size = 56): string {
  return `<svg viewBox="0 0 64 64" width="${size}" height="${size}" aria-hidden="true">
  <ellipse cx="32" cy="36" rx="19" ry="20" fill="#fce0bd" stroke="#3a2010" stroke-width="1.2"/>
  <g fill="#39a35e" stroke="#1f6b39" stroke-width="1.2" stroke-linejoin="round">
    <path d="M 12,28 Q 12,18 18,14 Q 23,9 28,12 Q 32,7 36,12 Q 41,9 46,14 Q 52,18 52,28 Q 50,22 44,20 Q 38,18 32,20 Q 26,18 20,20 Q 14,22 12,28 Z"/>
    <path d="M 20,17 L 17,8 L 23,15 Z"/>
    <path d="M 28,13 L 27,5 L 32,12 Z"/>
    <path d="M 36,13 L 37,5 L 32,12 Z"/>
    <path d="M 44,17 L 47,8 L 41,15 Z"/>
  </g>
  <path d="M 17,28 Q 21,26 24,29" stroke="#3a2010" stroke-width="1.8" fill="none" stroke-linecap="round"/>
  <path d="M 40,29 Q 43,26 47,28" stroke="#3a2010" stroke-width="1.8" fill="none" stroke-linecap="round"/>
  <line x1="21" y1="25" x2="21" y2="42" stroke="#a55a32" stroke-width="2" stroke-linecap="round"/>
  <path d="M 17,34 Q 21,36 25,34" stroke="#3a2010" stroke-width="2.2" fill="none" stroke-linecap="round"/>
  <circle cx="41" cy="34" r="2.8" fill="#1a1a1a"/>
  <circle cx="42" cy="33" r="0.8" fill="#fff"/>
  <path d="M 27,46 Q 32,48 37,46" stroke="#3a2010" stroke-width="2" fill="none" stroke-linecap="round"/>
  <g fill="#ffcf3a" stroke="#8a6500" stroke-width="0.6">
    <circle cx="11" cy="36" r="1.8"/>
    <circle cx="10" cy="40" r="1.8"/>
    <circle cx="11" cy="44" r="1.8"/>
  </g>
  <g>
    <rect x="48" y="50" width="3.5" height="12" fill="#1a1a1a" transform="rotate(-30 49.75 56)"/>
    <rect x="46" y="48" width="8" height="3" fill="#666" rx="0.5" transform="rotate(-30 50 49.5)"/>
    <circle cx="51" cy="46" r="1.5" fill="#c9272d"/>
  </g>
</svg>`;
}

/** 悬浮按钮（含未读红点）。打开时换成 ×，关闭时是 Q 版索隆 */
export function chatLauncherMarkup({ open = false, unread = false, label = "AI 助手" }: { open?: boolean; unread?: boolean; label?: string } = {}): string {
  const glyph = open
    ? `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`
    : zoroChibiIcon(56);
  return `<button type="button" id="ai-chat-launcher" data-chat-launcher aria-label="${label}" aria-controls="ai-chat-panel" aria-expanded="${open ? "true" : "false"}" title="${label}" class="zc-launcher${open ? " zc-launcher--open" : ""}">${glyph}${unread && !open ? '<span class="zc-unread" aria-hidden="true"></span>' : ""}</button>`;
}

export type PanelOptions = {
  webSearch?: boolean;
  sending?: boolean;
};

/** 输入区（含联网开关、状态播报、textarea、发送按钮） */
function inputMarkup({ webSearch = false, sending = false }: PanelOptions): string {
  const disabled = sending ? " disabled" : "";
  return `<div class="zc-input-area">
      <div class="zc-input-meta">
        <label class="zc-websearch${webSearch ? " zc-websearch--on" : ""}">
          <input type="checkbox" data-chat-websearch${webSearch ? " checked" : ""}> 🌐 联网搜索
        </label>
        <span role="status" aria-live="polite" class="zc-status" data-chat-status>${sending ? "回复中…" : ""}</span>
      </div>
      <form class="zc-form" data-chat-form>
        <textarea data-chat-input aria-label="输入消息" placeholder="想问点啥？Enter 发送，Shift+Enter 换行" rows="1"${disabled}></textarea>
        <button type="submit" data-chat-send aria-label="发送" disabled>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 11l18-8-8 18-2-7-8-3z"/></svg>
        </button>
      </form>
    </div>`;
}

/** 空状态（欢迎语 + 预设问题） */
export function chatEmptyMarkup(): string {
  return `<div class="zc-empty" data-chat-empty>
      <div class="zc-empty-emoji">👋</div>
      <div class="zc-empty-title">嗨，我是 ZoroTreeking 的 AI 助手</div>
      <div class="zc-empty-desc">可以问我关于这个站的内容、推荐文章，<br>或开网搜查今日行情、最新 AI 资讯。</div>
      <div class="zc-suggested">
        ${SUGGESTED.map((text) => `<button type="button" data-chat-suggest class="zc-suggest">${text}</button>`).join("")}
      </div>
    </div>`;
}

/**
 * 整块面板：顶栏（图标/标题/模型切换/清空）+ 对话记录 + 输入区。
 *
 * 顶部副标题与 `<select>` 都由运行期用 `textContent`/DOM 填 —— 模型名来自
 * `/api/models`（外部数据），拼进 HTML 字符串就是给自己留 XSS 口子。
 */
export function chatPanelMarkup(options: PanelOptions = {}): string {
  return `<div id="ai-chat-panel" role="dialog" aria-label="AI 助手对话框" class="zc-panel">
      <header class="zc-header">
        <div class="zc-header-main">
          <div class="zc-avatar">${zoroChibiIcon(26)}</div>
          <div>
            <div class="zc-title">索隆 · AI 助手</div>
            <div class="zc-subtitle" data-chat-model-line></div>
          </div>
        </div>
        <div class="zc-header-actions">
          <button type="button" data-chat-clear title="清空" aria-label="清空当前会话" class="zc-clear">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg>
          </button>
        </div>
      </header>
      <div role="log" aria-live="polite" aria-label="对话记录" data-chat-log class="zc-log"></div>
      ${inputMarkup(options)}
    </div>`;
}

export function safeSourceUrl(value?: string): string | undefined {
  const raw = value?.trim();
  if (!raw) return undefined;
  if (/^https?:\/\//i.test(raw)) return raw;
  if (!raw.startsWith("/")) return undefined;
  try {
    const parsed = new URL(raw, window.location.origin);
    return parsed.origin === window.location.origin ? raw : undefined;
  } catch {
    return undefined;
  }
}

function createSourceElement(source: Source, index: number): HTMLAnchorElement {
  const link = document.createElement("a");
  link.className = "zc-source";
  link.href = safeSourceUrl(source.url) ?? "#";
  link.target = "_blank";
  link.rel = "noopener noreferrer";

  const number = document.createElement("span");
  number.className = "zc-source-num";
  number.textContent = String(index + 1);
  const label = document.createElement("span");
  label.className = "zc-source-name";
  label.textContent = source.title || source.site || source.url || "";
  link.append(number, label);
  return link;
}

function renderSources(wrap: HTMLElement, sources?: Source[]): void {
  const list = wrap.querySelector<HTMLElement>(".zc-source-list");
  if (list && sources) list.replaceChildren(...sources.map(createSourceElement));
}

/** 一条消息的内部标记（不含外层气泡容器） */
export function bubbleInnerMarkup(msg: Message): string {
  if (msg.role === "user") {
    return `<div class="zc-bubble-user"></div>`;
  }
  const parts: string[] = [];
  if (msg.intent?.intent) {
    parts.push(`<div class="zc-intent">${msg.intent.intent_emoji ?? ""} ${msg.intent.intent_label ?? ""}</div>`);
  }
  if (msg.reasoning) {
    parts.push(`<details class="zc-reasoning"><summary>💡 思考过程</summary><div class="zc-reasoning-body"></div></details>`);
  }
  parts.push(`<div class="zc-text${msg.error ? " zc-text--error" : ""}"></div>`);
  if (msg.sources && msg.sources.length > 0) {
    parts.push(
      `<div class="zc-sources"><div class="zc-sources-title">参考来源 · ${msg.sources.length}</div><div class="zc-source-list"></div></div>`,
    );
  }
  return parts.join("");
}

/**
 * 气泡。文本用 textContent 填（用户消息里可能有 HTML 字符），
 * 助手消息的 HTML 由入口用 DOMPurify 消过毒。
 */
export function createBubble(msg: Message): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = msg.role === "user" ? "zc-msg zc-msg--user" : "zc-msg zc-msg--assistant";
  wrap.innerHTML = bubbleInnerMarkup(msg);
  if (msg.role === "user") {
    const bubble = wrap.querySelector(".zc-bubble-user");
    if (bubble) bubble.textContent = msg.text;
  } else {
    const text = wrap.querySelector<HTMLElement>(".zc-text");
    // 流式过程中会频繁重绘，这里只填一次；更新走 updateBubble
    if (text) {
      if (msg.error) text.textContent = msg.text;
      else text.innerHTML = msg.html ?? "";
    }
    const reasoningBody = wrap.querySelector<HTMLElement>(".zc-reasoning-body");
    if (reasoningBody) reasoningBody.textContent = msg.reasoning ?? "";
    renderSources(wrap, msg.sources);
    if (!msg.text && !msg.error) wrap.classList.add("zc-msg--pending");
  }
  return wrap;
}

/** 流式更新：保留 <details> 的展开状态，只换内容 */
export function updateBubble(wrap: HTMLElement, msg: Message): void {
  const details = wrap.querySelector<HTMLDetailsElement>("details.zc-reasoning");
  const wasOpen = details?.open ?? false;

  const keepReasoning = Boolean(details);
  wrap.innerHTML = bubbleInnerMarkup(msg);
  if (keepReasoning) {
    const next = wrap.querySelector<HTMLDetailsElement>("details.zc-reasoning");
    if (next) {
      next.open = wasOpen;
      const body = next.querySelector<HTMLElement>(".zc-reasoning-body");
      if (body) body.textContent = msg.reasoning ?? "";
    }
  }
  const text = wrap.querySelector<HTMLElement>(".zc-text");
  if (text) {
    if (msg.error) text.textContent = msg.text;
    else text.innerHTML = msg.html ?? "";
  }
  renderSources(wrap, msg.sources);
  wrap.classList.toggle("zc-msg--pending", !msg.text && !msg.error);
}

/** 全部样式，入口注入一次（`<style>` 只加一个，避免每条气泡重复） */
export const CHAT_STYLES = `
.zc-launcher{position:fixed;right:20px;bottom:20px;z-index:9998;width:64px;height:64px;border-radius:50%;
  background:linear-gradient(135deg,#2d8a4e,#1e6b39);color:#fff;border:3px solid #fff;cursor:pointer;
  box-shadow:0 6px 20px rgba(0,0,0,.25),0 2px 6px rgba(0,0,0,.1);display:grid;place-items:center;padding:0;
  overflow:hidden;transition:transform .15s ease,box-shadow .15s ease,background .2s}
.zc-launcher:hover{transform:translateY(-2px) scale(1.05)}
.zc-launcher--open{background:linear-gradient(135deg,#111827,#1f2937)}
.zc-unread{position:absolute;top:4px;right:4px;width:12px;height:12px;border-radius:50%;background:#ef4444;border:2px solid #fff}
.zc-panel{position:fixed;right:20px;bottom:88px;z-index:9998;width:min(400px,calc(100vw - 40px));
  height:min(600px,calc(100vh - 120px));background:var(--bg,#fff);border:1px solid var(--border,#e5e7eb);
  border-radius:16px;box-shadow:0 20px 50px rgba(0,0,0,.18),0 4px 10px rgba(0,0,0,.06);display:flex;
  flex-direction:column;overflow:hidden;color:var(--text,#111827)}
.zc-header{padding:12px 14px;border-bottom:1px solid var(--border-soft,#f0f1f3);display:flex;align-items:center;
  justify-content:space-between;background:var(--bg-soft,#f7f8fa)}
.zc-header-main{display:flex;align-items:center;gap:8px}
.zc-avatar{width:32px;height:32px;border-radius:50%;background:linear-gradient(135deg,#2d8a4e,#1e6b39);display:grid;
  place-items:center;border:2px solid #fff;overflow:hidden;flex-shrink:0}
.zc-title{font-size:13.5px;font-weight:600}
.zc-subtitle{font-size:11px;color:var(--text-tertiary,#9ca3af)}
.zc-header-actions{display:flex;gap:4px;align-items:center}
.zc-model{font-size:11.5px;padding:4px 6px;border:1px solid var(--border,#e5e7eb);border-radius:6px;
  background:var(--bg,#fff);color:var(--text,#111827);cursor:pointer;max-width:120px;font-family:inherit;outline:none}
.zc-clear{width:28px;height:28px;border:none;background:transparent;border-radius:6px;cursor:pointer;
  color:var(--text-secondary,#6b7280);display:grid;place-items:center}
.zc-clear:hover{background:rgba(0,0,0,.06)}
.zc-log{flex:1;overflow-y:auto;padding:16px 14px;display:flex;flex-direction:column;gap:14px}
.zc-msg{display:flex;flex-direction:column;word-break:break-word}
.zc-msg--user{align-self:flex-end;max-width:85%}
.zc-msg--assistant{align-self:flex-start;max-width:92%}
.zc-bubble-user{background:var(--bg-soft,#f7f8fa);color:var(--text,#111827);padding:8px 12px;border-radius:14px;
  font-size:13.5px;line-height:1.55;white-space:pre-wrap}
.zc-text{font-size:13.5px;line-height:1.65;color:var(--text,#111827);word-break:break-word}
.zc-text--error{color:var(--market-up)}
.zc-text:empty{display:none}
.zc-text p{margin:.4em 0}
.zc-text pre{overflow-x:auto;padding:8px 10px;border-radius:8px;background:var(--bg-soft,#f7f8fa);font-size:12px}
.zc-text code{font-family:var(--font-mono,ui-monospace,monospace);font-size:12.5px}
.zc-text ul,.zc-text ol{margin:.4em 0;padding-left:1.3em}
.zc-text a{color:var(--focus-ring,#1d4ed8);text-decoration:underline}
.zc-intent{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;background:rgba(37,99,235,.08);
  border:1px solid rgba(37,99,235,.2);color:var(--focus-ring,#1d4ed8);border-radius:10px;font-size:11px;font-weight:500;
  margin-bottom:6px;align-self:flex-start}
.zc-reasoning{margin-bottom:6px;font-size:12px;color:var(--text-tertiary,#9ca3af);
  border-left:2px solid var(--border,#e5e7eb);padding-left:8px}
.zc-reasoning summary{cursor:pointer;user-select:none;color:var(--text-secondary,#6b7280)}
.zc-reasoning-body{white-space:pre-wrap;margin-top:4px;line-height:1.5}
.zc-sources{margin-top:10px;display:flex;flex-direction:column;gap:4px}
.zc-sources-title{font-size:11px;color:var(--text-tertiary,#9ca3af)}
.zc-source-list{display:flex;flex-wrap:wrap;gap:4px}
.zc-source{display:inline-flex;align-items:center;gap:5px;padding:4px 9px;border:1px solid var(--border,#e5e7eb);
  border-radius:8px;font-size:11.5px;color:var(--text-secondary,#6b7280);text-decoration:none;max-width:240px}
.zc-source-num{display:inline-grid;place-items:center;width:16px;height:16px;border-radius:50%;
  background:var(--text,#111827);color:var(--bg,#fff);font-size:10px;font-weight:600}
.zc-source-name{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:180px}
.zc-msg--pending .zc-text::after{content:"";display:inline-block;width:6px;height:6px;border-radius:50%;
  background:var(--text-tertiary,#9ca3af);animation:zc-pulse 1.4s ease-in-out infinite}
@keyframes zc-pulse{0%,60%,100%{transform:scale(1);opacity:.5}30%{transform:scale(1.5);opacity:1}}
.zc-empty{text-align:center;color:var(--text-tertiary,#9ca3af);font-size:13px;padding-top:20px}
.zc-empty-emoji{font-size:28px;margin-bottom:8px}
.zc-empty-title{color:var(--text,#111827);font-weight:500}
.zc-empty-desc{margin-top:6px;font-size:12px;line-height:1.5}
.zc-suggested{margin-top:16px;display:flex;flex-direction:column;gap:6px}
.zc-suggest{padding:8px 12px;border:1px solid var(--border,#e5e7eb);background:var(--bg,#fff);
  color:var(--text,#111827);border-radius:10px;font-size:12.5px;cursor:pointer;text-align:left;font-family:inherit}
.zc-suggest:hover{border-color:var(--accent,#1d4ed8)}
.zc-input-area{border-top:1px solid var(--border-soft,#f0f1f3);padding:10px 12px 12px;background:var(--bg,#fff)}
.zc-input-meta{display:flex;align-items:center;gap:8px;margin-bottom:8px;font-size:12px}
.zc-websearch{display:inline-flex;align-items:center;gap:6px;cursor:pointer;color:var(--text-secondary,#6b7280)}
.zc-websearch--on{color:#2563eb}
.zc-websearch input{accent-color:#2563eb}
.zc-status{margin-left:auto;color:var(--text-tertiary,#9ca3af)}
.zc-form{display:flex;gap:6px}
.zc-form textarea{flex:1;resize:none;padding:8px 10px;border:1px solid var(--border,#e5e7eb);border-radius:8px;
  font-size:13.5px;font-family:inherit;background:var(--bg,#fff);color:var(--text,#111827);outline:none;
  max-height:120px;line-height:1.5}
.zc-form button{width:38px;height:38px;border-radius:8px;background:#111827;color:#fff;border:none;cursor:pointer;
  display:grid;place-items:center;flex-shrink:0}
.zc-form button:disabled{background:var(--bg-soft-2,#e5e7eb);color:var(--text-tertiary,#6b7280);cursor:not-allowed}
`;
