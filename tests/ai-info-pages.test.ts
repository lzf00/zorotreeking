import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { stripComments } from "./lib/source-text";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

const components = [
  "src/components/AiAgentGuide.astro",
  "src/components/AiAboutContent.astro",
  "src/components/AiMoreLinks.astro",
] as const;

const pages = [
  ["src/pages/ai/agent.astro", "AiAgentGuide", "zh"],
  ["src/pages/ai/about.astro", "AiAboutContent", "zh"],
  ["src/pages/ai/more.astro", "AiMoreLinks", "zh"],
  ["src/pages/en/ai/agent.astro", "AiAgentGuide", "en"],
  ["src/pages/en/ai/about.astro", "AiAboutContent", "en"],
  ["src/pages/en/ai/more.astro", "AiMoreLinks", "en"],
] as const;

test("Agent 指南只列现有订阅、知识与公开只读接口，并给出 curl 示例", async () => {
  const source = await read("src/components/AiAgentGuide.astro");
  for (const endpoint of [
    "/rss.xml",
    "/atom.xml",
    "/site-knowledge.json",
    "/api/ai/events.json",
    "/api/ai/models.json",
    "/api/ai/offers.json",
    "/api/market/etf",
    "/api/market/indices",
    "/api/market/sentiment",
    "/api/market/sectors",
    "/api/market/us",
    "/api/market/funds?codes=510300",
    "/api/market/stocks?codes=1.600519,0.300750",
  ]) {
    assert.ok(source.includes(endpoint), `Agent 指南缺真实读取端点 ${endpoint}`);
  }
  assert.match(source, /curl\s+-fsS/);
  assert.match(source, /<pre\b[^>]*\btabindex="0"[^>]*>/, "横向滚动 pre 必须可通过键盘聚焦");
  assert.match(source, /最近 50 条/);
  assert.match(source, /latest 50/);
  assert.match(source, /访问频率/);
  assert.match(source, /request rate/);
});

test("Agent 指南明确否定独立公开 MCP、管理写接口和稳定公共 Agent 写 API", async () => {
  const source = await read("src/components/AiAgentGuide.astro");
  assert.match(source, /没有独立公开 MCP Server/);
  assert.match(source, /no independent public MCP Server/);
  assert.match(source, /管理写接口/);
  assert.match(source, /administrative write API/);
  assert.match(source, /稳定公共 Agent 写 API/);
  assert.match(source, /stable public Agent write API/);
  assert.match(source, /\/api\/chat/);
});

test("静态 AI JSON 使用链接，动态后端只读 API 仅展示代码文本", async () => {
  const source = await read("src/components/AiAgentGuide.astro");
  const readOnlySection = source.match(/<section class="mt-12" aria-labelledby="agent-read-apis">[\s\S]*?<\/section>/)?.[0];
  assert.ok(readOnlySection, "找不到只读 API 区域");
  for (const path of ["/api/ai/events.json", "/api/ai/models.json", "/api/ai/offers.json"]) {
    assert.match(source, new RegExp(`path: "${path.replaceAll(".", "\\.")}",\\s*static: true`), `${path} 必须标记为静态端点`);
  }
  assert.doesNotMatch(stripComments(source), /path: "\/api\/market\/[^"]+",\s*static: true/, "动态行情端点不得标记为静态");

  const branches = readOnlySection.match(/\{endpoint\.static \? \(([\s\S]*?)\) : \(([\s\S]*?)\)\}/);
  assert.ok(branches, "静态与动态端点必须分支渲染");
  const [, staticBranch, dynamicBranch] = branches;
  assert.match(staticBranch, /<a href=\{endpoint\.path\}[^>]*>\{endpoint\.path\}<\/a>/);
  assert.match(dynamicBranch, /<code[^>]*>\{endpoint\.path\}<\/code>/);
  assert.doesNotMatch(stripComments(dynamicBranch), /<a\b/, "动态后端 API 不得发布为站内锚点");
  assert.match(source, /<a href=\{feed\.path\}/, "RSS/Atom/site-knowledge 必须保留真实静态链接");
});

test("关于页从 aiIndex.meta 取当前计数并说明完整方法与更正边界", async () => {
  const source = await read("src/components/AiAboutContent.astro");
  assert.match(source, /import\s+aiIndex\s+from\s+"@\/data\/ai-index\.json"/);
  for (const key of ["digests", "items", "itemsEn", "topics"]) {
    assert.match(source, new RegExp(`aiIndex\\.meta\\.${key}`), `关于页未读取 meta.${key}`);
  }
  for (const pattern of [
    /分类/,
    /来源内分位/,
    /canonical/,
    /翻译/,
    /更正/,
    /classification/,
    /within each source/,
    /translation/,
    /correction/i,
  ]) {
    assert.match(source, pattern);
  }
  assert.match(source, /github\.com\/lzf00\/zorotreeking\/issues/);
});

test("关于页说明少于 20 条的来源不分配必读", async () => {
  const source = await read("src/components/AiAboutContent.astro");
  assert.match(source, /少于 20 条/);
  assert.match(source, /不分配“必读”/);
  assert.match(source, /fewer than 20 items/);
  assert.match(source, /not assigned must-read picks/);
});

test("更多页复用收藏、Agent、Feed、关于、更新日志和 GitHub，不维护第二套主题状态", async () => {
  const source = await read("src/components/AiMoreLinks.astro");
  for (const target of [
    "/ai/starred",
    "/ai/agent",
    "/rss.xml",
    "/atom.xml",
    "/ai/about",
    "/changelog",
    "https://github.com/lzf00/zorotreeking",
  ]) {
    assert.ok(source.includes(target), `更多页缺链接 ${target}`);
  }
  assert.match(source, /pathWithLang/);
  assert.doesNotMatch(stripComments(source), /<script|localStorage|data-theme|document\.documentElement/);
});

test("更多页更新日志只链接真实中文路由并标明语言", async () => {
  const [source, changelogPage] = await Promise.all([
    read("src/components/AiMoreLinks.astro"),
    read("src/pages/changelog/[...page].astro"),
  ]);
  assert.match(changelogPage, /\/changelog 站点更新日志/);
  assert.match(source, /href:\s*"\/changelog\/"/);
  assert.ok(source.includes('"全站更新日志（中文）"'));
  assert.ok(source.includes('"Sitewide changelog (Chinese)"'));
  assert.doesNotMatch(stripComments(source), /pathWithLang\(\s*["']\/changelog["']/, "英文不得生成 /en/changelog/");
  assert.doesNotMatch(stripComments(source), /["']\/en\/changelog\/?["']/);
});

test("六个 wrapper 只负责页面元信息和对应语言的内容组件", async () => {
  for (const [path, component, lang] of pages) {
    const source = await read(path);
    assert.match(source, /BaseLayout/, `${path} 缺 BaseLayout`);
    assert.match(source, new RegExp(`import\\s+${component}\\s+from\\s+"@\\/components\\/${component}\\.astro"`), `${path} 缺共享组件`);
    assert.match(source, new RegExp(`<${component}\\s+lang=\\{lang\\}`), `${path} 未传语言`);
    assert.match(source, new RegExp(`const\\s+lang\\s*=\\s*"${lang}"\\s+as\\s+const`), `${path} 语言错误`);
    assert.match(source, /title=/);
    assert.match(source, /description=/);
    assert.doesNotMatch(source, path.includes("/about.astro") ? /<script/ : /@\/data\/|<script/, `${path} 不应承担无关数据或客户端逻辑`);
  }
});

test("信息页不使用第三方品牌、品牌图片或 API 镜像端点", async () => {
  for (const path of [...components, ...pages.map(([page]) => page)]) {
    const source = await read(path);
    assert.doesNotMatch(source, /AIHOT|aihot/, `${path} 出现第三方品牌`);
    assert.doesNotMatch(source, /<img\b|\b(?:logo|brand)[-\w/]*\.(?:png|jpe?g|webp|svg|gif)\b/i, `${path} 出现品牌图片`);
    assert.doesNotMatch(source, /\/api\/v1\/items\b/, `${path} 出现 API 镜像端点`);
  }
});

test("共享说明组件不再输出与 AiPageHeader 重复的 h1", async () => {
  for (const path of components) {
    const source = await read(path);
    assert.doesNotMatch(source, /<h1\b/, `${path} 仍输出重复 h1`);
  }
});

test("六个信息 wrapper 使用统一页头和文档外壳，正文仍交给原共享组件", async () => {
  for (const [path, component] of pages) {
    const source = await read(path);
    assert.match(source, /import AiPageHeader from "@\/components\/AiPageHeader\.astro"/, path);
    assert.match(source, /<AiPageHeader/, path);
    assert.match(source, /<div class="ai-document">/, path);
    assert.match(source, new RegExp(`<${component}\\s+lang=\\{lang\\}`), path);
    assert.doesNotMatch(source, /text-5xl sm:text-6xl/, path);
  }
});

test("中英文章只统一外壳和元信息，MDX 与文章工具保持原路径", async () => {
  const pageHeader = await read("src/components/AiPageHeader.astro");
  assert.match(pageHeader, /date\?: string/);
  assert.match(pageHeader, /<time datetime=\{date\}>\{date\}<\/time>/);
  for (const path of ["src/pages/ai/[slug].astro", "src/pages/en/ai/[slug].astro"]) {
    const source = await read(path);
    assert.match(source, /import AiPageHeader from "@\/components\/AiPageHeader\.astro"/, path);
    assert.match(source, /<AiPageHeader/, path);
    assert.match(source, /ai-document/, path);
    assert.match(source, /render\(entry\)/);
    assert.match(source, /<Content \/>/);
    assert.match(source, /<TOC headings=\{headings\}/);
    assert.match(source, /PostFooter/);
    assert.match(source, /Giscus/);
    assert.match(source, /FeedbackIcons/);
    assert.match(source, /date=\{siteDateString\(entry\.data\.date\)\}/);
    assert.match(source, /stats=\{`\$\{readMins\} \$\{t\("post\.readTime"\)\}`\}/);
    assert.doesNotMatch(source, /<header class="mb-14 sm:mb-20">/);
    if (path.includes("/en/")) assert.match(source, /TranslationNotice/);
  }
});

test("全部动态、收藏、主题和实体也统一使用 AiPageHeader", async () => {
  for (const path of [
    "src/pages/ai/all/[...page].astro",
    "src/pages/en/ai/all/[...page].astro",
    "src/pages/ai/starred.astro",
    "src/pages/en/ai/starred.astro",
    "src/pages/ai/topic/[slug].astro",
    "src/pages/en/ai/topic/[slug].astro",
    "src/pages/ai/entity/[slug].astro",
    "src/pages/en/ai/entity/[slug].astro",
  ]) {
    const source = await read(path);
    assert.match(source, /import AiPageHeader from "@\/components\/AiPageHeader\.astro"/, path);
    assert.match(source, /<AiPageHeader/, path);
    assert.doesNotMatch(source, /text-5xl sm:text-6xl/, path);
  }
});

test("中英 about 页头直接展示当前 aiIndex.meta 三组真实计数", async () => {
  for (const [path, visibleCopy] of [
    ["src/pages/ai/about.astro", "统计直接读取当前索引"],
    ["src/pages/en/ai/about.astro", "Counts read directly from the current index"],
  ] as const) {
    const source = await read(path);
    assert.match(source, /import aiIndex from "@\/data\/ai-index\.json"/);
    for (const key of ["digests", "items", "itemsEn"]) {
      assert.match(source, new RegExp(`aiIndex\\.meta\\.${key}`), `${path} 页头缺少 ${key}`);
    }
    assert.match(source, /const aboutDescription =/);
    assert.ok(source.includes(visibleCopy), `${path} 缺可见文案 ${visibleCopy}`);
    assert.match(source, /<AiPageHeader title=.* description=\{aboutDescription\} \/>/);
  }
});
