/**
 * AI 助手浮层的键盘/读屏契约（第 142 轮）。
 *
 * 实测修复前：懒加载换按钮后焦点掉到 <body>，面板打开后按 Tab 直接走到背后的页面链接；
 * Esc 关闭后焦点落到随机页面元素；对话记录没有 role=log（读屏不播报流式回复）；
 * 输入框只有 placeholder 没有标签。真正的判定在 scripts/check-a11y.mjs。
 *
 * 注意这层是**非模态**浮层：不设 aria-modal、不做焦点陷阱（要能一边聊一边读页面）。
 */
import assert from "node:assert/strict";
import { stripComments } from "./lib/source-text";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("打开时焦点进面板，关闭时回到悬浮按钮", async () => {
  // 第 239 轮：React 组件 → 原生模块，markup 在 chat-view、行为在 entrypoints/ai-chat
  const entry = await read("src/entrypoints/ai-chat.ts");
  assert.match(entry, /\[data-chat-input\]"?\)?\?\.focus\(\)/, "打开后要把焦点放进输入框");
  assert.match(entry, /\[data-chat-launcher\]"\)\?\.focus\(\)/, "关闭后要回到悬浮按钮");
  const view = await read("src/lib/chat-view.ts");
  assert.match(view, /data-chat-launcher/, "悬浮按钮要有稳定钩子");
  assert.match(view, /data-chat-input/, "输入框要有稳定钩子");
});

test("对话可播报：role=log + 回复状态 role=status", async () => {
  const widget = await read("src/lib/chat-view.ts");
  assert.match(widget, /role="log"/);
  assert.match(widget, /aria-live="polite"/);
  assert.match(widget, /role="status"/);
  assert.match(widget, /aria-label="输入消息"/);
});

test("这层是非模态：不能加 aria-modal，也不要焦点陷阱", async () => {
  const view = await read("src/lib/chat-view.ts");
  const entry = await read("src/entrypoints/ai-chat.ts");
  assert.doesNotMatch(stripComments(view), /aria-modal/, "非模态浮层设 aria-modal 会误导辅助技术");
  assert.doesNotMatch(stripComments(entry), /aria-modal/, "同上：行为层也不许加");
  assert.doesNotMatch(stripComments(entry), /handleKeyDown|trapTab/, "做出焦点陷阱会挡住读页面");
});

test("门禁里真的会验它", async () => {
  const check = await read("scripts/check-a11y.mjs");
  assert.match(check, /chat-panel-keyboard/);
  assert.match(check, /打开后焦点没有进入面板/);
  assert.match(check, /关闭后焦点没有回到悬浮按钮/);
});

test("模型列表到达时不重建面板（重建会清空正在输入的内容）", async () => {
  const entry = await read("src/entrypoints/ai-chat.ts");
  const start = entry.indexOf('"/api/models"');
  assert.ok(start > 0, "找不到 /api/models 的请求");
  const handler = entry.slice(start, start + 1600);
  assert.match(handler, /applyModels\(\)/, "模型到达后要增量更新头部");
  assert.doesNotMatch(
    stripComments(handler),
    /buildPanel\(\)/,
    "第 241 轮回归：模型列表到达时重建面板会把输入框里已打的字清空",
  );
});

test("外部数据（模型名/当前模型）不许拼进面板 HTML", async () => {
  const view = await read("src/lib/chat-view.ts");
  // 副标题留空，运行期用 textContent 填；模型名靠 DOM 造 option
  assert.match(view, /data-chat-model-line><\/div>/, "副标题应该是空容器，不能把模型名写死在 HTML 里");
  assert.doesNotMatch(stripComments(view), /\$\{model\}/, "不许把当前模型插值进 markup");
  assert.doesNotMatch(stripComments(view), /models\.map\(\s*\(name\)\s*=>\s*`<option/, "select 不能靠字符串拼");

  const entry = await read("src/entrypoints/ai-chat.ts");
  assert.match(entry, /option\.textContent = name/, "模型名要用 textContent 写入");
  assert.match(entry, /created\.className = "zc-model"/, "select 由 DOM 创建");
});
test("流式进行中清空会话：必须中止并作废这一路（第 244 轮）", async () => {
  const entry = await read("src/entrypoints/ai-chat.ts");
  assert.match(entry, /let streamToken = 0;/, "要有流式令牌");
  assert.match(entry, /inFlight\?\.abort\(\);/, "清空/销毁时要真的取消请求");

  const start = entry.indexOf("async function clearHistory");
  assert.ok(start > 0, "找不到 clearHistory");
  const block = entry.slice(start, start + 1000);
  assert.match(block, /streamToken \+= 1;/, "事故：清空后旧流继续跑，把答案写回已清空的会话，刷新后出现没有提问的回答");
  assert.match(block, /inFlight\?\.abort\(\);/, "清空要取消在途请求");

  assert.match(entry, /if \(token !== streamToken\) return;/, "过期的流不许再写状态");
  assert.match(entry, /AbortError/, "用户主动中止不该显示成「请求失败」");
});
test("聊天面板配色走主题 token（第 246 轮：暗色主题对比度）", async () => {
  const view = await read("src/lib/chat-view.ts");
  // 暗底上 #1d4ed8 只有 2.95:1；--focus-ring 在暗色主题里是 #93b4ff（9.6:1）
  assert.match(view, /\.zc-text a\{color:var\(--focus-ring/, "回复里的链接不能写死浅色主题的蓝");
  assert.match(view, /\.zc-intent\{[\s\S]{0,220}?color:var\(--focus-ring/, "意图徽章同理");
  // 序号底色是 var(--text)（暗色下变成近白），字色必须跟着反转成 var(--bg)，否则 1.09:1
  assert.match(view, /\.zc-source-num\{[\s\S]{0,220}?color:var\(--bg/, "来源序号的字色要跟底色一起反转");
  // 禁用态原来是白图标压 #d1d5db（1.47:1），虽然不受 WCAG 约束但不该看不见
  assert.match(view, /\.zc-form button:disabled\{background:var\(--bg-soft-2/, "禁用态要用主题 token");
});
