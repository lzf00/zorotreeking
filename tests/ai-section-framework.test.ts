import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { stripComments } from "./lib/source-text";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("BaseLayout 只在 AI 路由挂载共享外壳", async () => {
  const layout = await read("src/layouts/BaseLayout.astro");
  assert.match(layout, /AiSectionShell/);
  assert.ok(layout.includes('^\\/(en\\/)?ai(\\/|$)'));
  assert.match(
    layout,
    /isAiSection\s*\?\s*<AiSectionShell><slot \/><\/AiSectionShell>\s*:\s*<slot \/>/,
  );
});

test("板块导航分组、当前页状态和交互目标可访问", async () => {
  const [nav, registry, css] = await Promise.all([
    read("src/components/AiSectionNav.astro"),
    read("src/lib/ai-section-items.ts"),
    read("public/styles/ai-workspace.css"),
  ]);
  assert.match(nav, /Astro\.url\.pathname/);
  assert.match(nav, /aria-current=\{active\(path\) \? "page" : undefined\}/);
  assert.equal((nav.match(/<strong>/g) ?? []).length, 2);
  for (const label of ["精选", "全部 AI 动态", "AI 日报", "主题", "收藏", "Agent 接入", "关于", "更多"]) {
    assert.ok(registry.includes(label), `导航注册表缺少 ${label}`);
  }
  assert.ok(nav.includes("更新日志"), "独立中文更新日志链接缺失");
  assert.match(css, /\.ai-section-nav a\s*\{[^}]*min-height:\s*44px/s);
  assert.match(css, /:focus-visible/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
});

test("侧栏更新日志只链接真实中文路由并标明语言", async () => {
  const [nav, changelogPage] = await Promise.all([
    read("src/components/AiSectionNav.astro"),
    read("src/pages/changelog/[...page].astro"),
  ]);
  assert.match(changelogPage, /\/changelog 站点更新日志/);
  assert.match(nav, /<a href="\/changelog\/">/);
  assert.ok(nav.includes('"全站更新日志（中文）"'));
  assert.ok(nav.includes('"Sitewide changelog (Chinese)"'));
  assert.doesNotMatch(stripComments(nav), /pathWithLang\(\s*["']\/changelog["']/, "英文不得生成 /en/changelog/");
  assert.doesNotMatch(stripComments(nav), /["']\/en\/changelog\/?["']/);
});

test("共享外壳使用桌面侧栏、平板图标轨、原生手机折叠和动态 summary", async () => {
  const [shell, nav, css] = await Promise.all([
    read("src/components/AiSectionShell.astro"),
    read("src/components/AiSectionNav.astro"),
    read("public/styles/ai-workspace.css"),
  ]);
  assert.match(shell, /<details class="ai-section-mobile" open>/);
  assert.match(shell, /<summary>\{summaryLabel\}<\/summary>/);
  assert.match(shell, /const summaryLabel =/);
  assert.match(shell, /Astro\.url\.pathname/);
  assert.match(shell, /data-ai-desktop-nav/);
  assert.match(shell, /data-ai-rail-nav/);
  assert.match(css, /grid-template-columns:\s*180px minmax\(0, 1fr\)/);
  assert.match(css, /grid-template-columns:\s*64px minmax\(0, 1fr\)/);
  assert.match(css, /\.ai-section-content\s*\{[^}]*min-width:\s*0/s);
  assert.match(css, /\.ai-section-mobile summary\s*\{[^}]*min-height:\s*44px/s);
  assert.match(css, /@media \(min-width:\s*941px\)/);
  assert.match(css, /@media \(min-width:\s*700px\) and \(max-width:\s*940px\)/);
  assert.doesNotMatch(shell + nav, /<[a-z][^>]*\sid="[^"]+"/, "两套导航不能生成重复的静态 DOM ID");
});

test("手机折叠只增强自身并支持 Escape、外部点击和 reduced motion", async () => {
  const [shell, css] = await Promise.all([
    read("src/components/AiSectionShell.astro"),
    read("public/styles/ai-workspace.css"),
  ]);
  assert.match(shell, /querySelectorAll<HTMLDetailsElement>\("\.ai-section-mobile"\)/);
  assert.match(shell, /addEventListener\("toggle", syncMobileNav\)/);
  assert.match(shell, /event\.key === "Escape"/);
  assert.match(shell, /addEventListener\("pointerdown"/);
  assert.match(shell, /mobileNav\.contains\(event\.target\)/);
  assert.match(shell, /mobileNavSummary\?\.focus\(\)/);
  assert.match(shell, /aria-expanded/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
});

test("主题目录与精选页不重复渲染，学习路径链接到独立目录", async () => {
  const directory = await read("src/components/AiTopicDirectory.astro");
  const panel = await read("src/components/AiLearningPanel.astro");
  const topics = await read("src/pages/ai/topics.astro");
  assert.match(directory, /id="ai-storylines"/);
  assert.match(directory, /id=\{`topic-\$\{topic\.slug\}`\}/);
  assert.match(directory, /TOPIC_EMOJI/);
  assert.match(directory, /const entities = aiIndex\.entities/);
  assert.doesNotMatch(stripComments(panel), /AiTopicDirectory|id="ai-storylines"|TOPIC_EMOJI|const entities =/);
  assert.ok(panel.includes('pathWithLang(`/ai/topics`, lang) + `#topic-${step}`'));
  assert.doesNotMatch(stripComments(panel), /href=\{`#topic-\$\{step\}`\}/);
  assert.match(topics, /AiTopicDirectory/);
});

test("中英主题目录页面复用同一组件", async () => {
  for (const path of ["src/pages/ai/topics.astro", "src/pages/en/ai/topics.astro"]) {
    const page = await read(path);
    assert.match(page, /BaseLayout/);
    assert.match(page, /title=/);
    assert.match(page, /description=/);
    assert.match(page, /<AiTopicDirectory lang=\{lang\} \/>/);
  }
});
