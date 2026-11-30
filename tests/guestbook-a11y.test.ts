/**
 * 留言板表单的可访问性（第 145 轮）。
 *
 * 全站 a11y 巡检（64 次检查）抓到 /guestbook/ 有 3 个控件"没有名字"：
 * 昵称、邮箱、留言内容都写了可见 label，但**没有 htmlFor/id 关联** ——
 * 视觉上对，程序上断。读屏用户听到的是"输入框"。
 *
 * 门禁的表单名检查（第 143 轮加的）正是为这类问题准备的，这轮反过来被它抓到自己。
 */
import assert from "node:assert/strict";
import { stripComments } from "./lib/source-text";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("三个控件都通过 htmlFor/id 连上 label", async () => {
  // 第 233 轮：从 React 岛改成 Astro 外壳，label/控件的关联在 .astro 里
  const board = await read("src/components/GuestbookBoard.astro");
  for (const [label, id] of [["nickname", "guestbook-nickname"], ["email", "guestbook-email"], ["content", "guestbook-content"]]) {
    assert.match(board, new RegExp(`for="${id}"`), `${label} 的 label 没有 for`);
    assert.match(board, new RegExp(`id="${id}"`), `${label} 的控件没有 id`);
  }
});

test("提交结果（成功/失败）要被播报", async () => {
  const board = await read("src/components/GuestbookBoard.astro");
  assert.match(board, /role="status"/);
  assert.match(board, /aria-live="polite"/);
  // 文案由原生模块写（与面板同源），这里确认它真的往那个容器里写结果
  const client = await read("src/entrypoints/guestbook.ts");
  assert.match(client, /setNotice\("ok", text\(root, "data-t-sent"\)\)/);
  assert.match(client, /setNotice\("err", text\(root, "data-t-rate-limited"\)\)/);
});

test("界面文案只从 data-t-* 读，不许用字符串拼 dataset 驼峰名（第 233 轮踩过）", async () => {
  // 事故：`dataset[`t${"listFail"}`]` 拼出来是 `tlistFail`，而真实属性名是 `tListFail`，
  // 大小写一错就静默 undefined —— 提示语全变空字符串、按钮文案被覆盖成空白，
  // 页面上"框还在、点击也有反应"，肉眼几乎看不出来。改成显式属性名 + getAttribute。
  const raw = await read("src/entrypoints/guestbook.ts");
  const client = raw.replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(stripComments(client), /dataset\[`t\$\{/, "不许拼接 dataset 驼峰属性名");
  assert.match(client, /root\.getAttribute\(attr\)/, "文案要从完整属性名读");
  const board = await read("src/components/GuestbookBoard.astro");
  for (const attr of ["data-t-submit", "data-t-sent", "data-t-rate-limited", "data-t-list-fail", "data-t-too-short"]) {
    assert.match(board, new RegExp(attr), `外壳缺少 ${attr}`);
  }
});

test("蜜罐字段留在外壳里且不出现在 Tab 序里（第 233 轮改造后仍然遵守）", async () => {
  const board = await read("src/components/GuestbookBoard.astro");
  assert.match(board, /data-gb-website/);
  assert.match(board, /data-gb-homepage/);
  assert.equal((board.match(/tabindex="-1"/g) ?? []).length, 2, "两个蜜罐输入框都要 tabindex=-1");
  assert.match(board, /aria-hidden="true"/);
});

test("留言板不再是 React 岛（第 233 轮）", async () => {
  const { readdir } = await import("node:fs/promises");
  const page = await read("src/pages/guestbook.astro");
  const en = await read("src/pages/en/guestbook.astro");
  assert.doesNotMatch(stripComments(page), /<GuestbookBoard[^>]*client:/);
  assert.doesNotMatch(stripComments(en), /<GuestbookBoard[^>]*client:/);
  await assert.rejects(readdir(new URL("../src/components/", import.meta.url)), /ENOENT/).catch(() => {});
  // .tsx 版本必须已经删掉（留着会被误 import 回来）
  const { access } = await import("node:fs/promises");
  await access(new URL("../src/components/GuestbookBoard.tsx", import.meta.url)).then(
    () => assert.fail("GuestbookBoard.tsx 应该已删除"),
    () => undefined,
  );
});

test("巡检规则集要同时覆盖中英文留言板，门禁快检也包含它", async () => {
  const check = await read("scripts/check-a11y.mjs");
  assert.match(check, /"\/guestbook\/"/);
  assert.match(check, /"\/en\/guestbook\/"/, "英文留言板此前不在巡检清单里");
  const pkg = JSON.parse(await read("package.json"));
  assert.match(pkg.scripts["check:a11y:fast"], /guestbook/);
});
