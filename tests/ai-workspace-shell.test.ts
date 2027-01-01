import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { stripComments } from "./lib/source-text";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("AI workspace owns light and dark tokens without a global body reset", async () => {
  const css = await read("public/styles/ai-workspace.css");
  assert.match(css, /\.ai-workspace\s*{/);
  for (const [token, value] of Object.entries({
    "--ai-bg": "#FAF9F6",
    "--ai-surface": "#FFFFFF",
    "--ai-sidebar": "#FDFDFB",
    "--ai-text": "#202A30",
    "--ai-muted": "#59656B",
    "--ai-border": "#DFE4E1",
    "--ai-accent": "#176B75",
    "--ai-event": "#B3402A",
  })) {
    assert.match(css, new RegExp(`${token}:\\s*${value}`, "i"));
  }
  assert.match(css, /\.dark \.ai-workspace\s*{/);
  for (const [token, value] of Object.entries({
    "--ai-bg": "#13191C",
    "--ai-surface": "#1A2226",
    "--ai-text": "#E7ECEB",
    "--ai-muted": "#A9B6B4",
    "--ai-border": "#2C393D",
    "--ai-accent": "#12CCD8",
    "--ai-event": "#E7846C",
  })) {
    assert.match(css, new RegExp(`${token}:\\s*${value}`, "i"));
  }
  assert.doesNotMatch(stripComments(css), /(^|\n)\s*body\s*{/);
  assert.match(css, /min-height:\s*44px/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
});

test("shell mounts real desktop, rail and mobile navigation at the specified breakpoints", async () => {
  const [shell, css, layout] = await Promise.all([
    read("src/components/AiSectionShell.astro"),
    read("public/styles/ai-workspace.css"),
    read("src/layouts/BaseLayout.astro"),
  ]);
  assert.match(layout, /isAiSection && <link rel="stylesheet" href="\/styles\/ai-workspace\.css" \/>/);
  assert.doesNotMatch(stripComments(shell), /import "@\/styles\/ai-workspace\.css"/);
  assert.match(shell, /class="ai-section-shell ai-workspace"/);
  assert.match(shell, /data-ai-desktop-nav/);
  assert.match(shell, /data-ai-rail-nav/);
  assert.match(shell, /data-ai-mobile-nav/);
  assert.match(shell, /data-ai-more-dialog/);
  assert.match(shell, /<AiSectionNav variant="desktop" \/>/);
  assert.match(shell, /data-ai-desktop-nav data-ai-rail-nav/);
  assert.match(shell, /<AiSectionNav variant="mobile" \/>/);
  assert.match(shell, /<details class="ai-section-mobile" open>/);
  assert.match(css, /@media \(min-width: 941px\)/);
  assert.match(css, /@media \(min-width: 700px\) and \(max-width: 940px\)/);
  assert.match(css, /@media \(max-width: 699px\)/);
  assert.match(css, /grid-template-columns:\s*180px minmax\(0, 1fr\)/);
  assert.match(css, /grid-template-columns:\s*64px minmax\(0, 1fr\)/);
  assert.match(css, /\.ai-section-mobile \.ai-section-sidebar\s*{\s*display:\s*block/);
  assert.match(css, /ai-section-sidebar--rail \.ai-section-nav--desktop/);
  assert.match(css, /@media \(min-width: 700px\) and \(max-width: 940px\) \{\n:is\(\.ai-section-nav--rail/);
  assert.match(css, /\.ai-mobile-dock\s*{[^}]*position:\s*fixed/s);
  assert.match(css, /\.ai-mobile-dock\s*{[^}]*min-height:\s*50px/s);
});

test("desktop, rail and overflow share one navigation instance", async () => {
  const shell = await read("src/components/AiSectionShell.astro");
  assert.equal((shell.match(/<aside class="ai-section-sidebar/g) ?? []).length, 1, "桌面与平板只能有一个导航 aside");
  assert.match(shell, /data-ai-more-content/);
  assert.match(shell, /dialogContent\.appendChild\(sidebarNav\)/);
  assert.match(shell, /sidebar\.appendChild\(sidebarNav\)/);
  assert.doesNotMatch(stripComments(shell), /variant="desktop" overflow/);
});

test("one availability-filtered registry drives all variants and the mobile overflow", async () => {
  const nav = await read("src/components/AiSectionNav.astro");
  assert.match(nav, /variant:\s*"desktop" \| "rail" \| "mobile"/);
  assert.match(nav, /availableAiSectionItems\(\)/);
  assert.match(nav, /const MOBILE_ITEM_IDS = \["featured", "all", "digest", "topics", "starred"\] as const/);
  assert.match(nav, /MOBILE_ITEM_IDS\.includes/);
  assert.match(nav, /overflow/);
  assert.match(nav, /aria-current=\{active\(path\) \? "page" : undefined\}/);
  assert.match(nav, /import AiIcon from "@\/components\/AiIcon\.astro"/);
  assert.match(await read("src/components/AiIcon.astro"), /aria-hidden="true"/);
  assert.doesNotMatch(stripComments(nav), /aria-label=\{label\}/);
  assert.doesNotMatch(stripComments(nav), /from ["'](?:lucide|@iconify|react-icons|heroicons)/);
});

test("mobile more dialog is progressive, accessible and restores focus", async () => {
  const shell = await read("src/components/AiSectionShell.astro");
  assert.match(shell, /<dialog[^>]*data-ai-more-dialog[^>]*aria-label=/s);
  assert.match(shell, /data-ai-more-open/);
  assert.match(shell, /data-ai-more-close/);
  assert.match(shell, /showModal\(\)/);
  assert.match(shell, /dialog\.close\(\)/);
  assert.match(shell, /event\.target === dialog/);
  assert.match(shell, /addEventListener\("close"/);
  assert.match(shell, /openButton\.focus\(\)/);
  assert.doesNotMatch(stripComments(shell), /let returnFocus|returnFocus\?\.focus\(\)/);
  assert.match(shell, /\.hidden = false/);
  assert.match(shell, /ai-workspace--enhanced/);
  assert.match(shell, /querySelectorAll<HTMLDetailsElement>\("\.ai-section-mobile"\)/);
  assert.match(shell, /mobileNavSummary\?\.focus\(\)/);
});

test("dialog capability is verified before mobile enhancement", async () => {
  const shell = await read("src/components/AiSectionShell.astro");
  const capabilityCheck = shell.indexOf('typeof dialog.showModal !== "function"');
  const enhanced = shell.indexOf('workspace.classList.add("ai-workspace--enhanced")');
  const showToolbar = shell.indexOf("mobileToolbar.hidden = false");
  const showDock = shell.indexOf("mobileDock.hidden = false");
  assert.ok(capabilityCheck >= 0, "缺少 showModal 能力检查");
  assert.ok(enhanced > capabilityCheck, "能力检查前不得添加 enhanced");
  assert.ok(showToolbar > enhanced && showDock > enhanced, "能力检查前不得显示手机工具栏或底栏");
});

test("AI mobile route keeps the launcher above the dock and compensates the external footer", async () => {
  const [layout, launcher, footer, css] = await Promise.all([
    read("src/layouts/BaseLayout.astro"),
    read("src/components/ChatLauncher.astro"),
    read("src/components/Footer.astro"),
    read("public/styles/ai-workspace.css"),
  ]);
  assert.match(layout, /isAiSection \? "ai-section-route" : undefined/);
  assert.match(launcher, /bottom:var\(--ai-chat-launcher-bottom,20px\)/);
  assert.match(footer, /class="site-footer /);
  assert.match(
    css,
    /\.ai-section-route #ai-chat-launcher\s*{[^}]*--ai-chat-launcher-bottom:\s*calc\(70px \+ env\(safe-area-inset-bottom\)\)/s,
  );
  assert.match(
    css,
    /\.ai-section-route \.site-footer\s*{[^}]*padding-bottom:\s*calc\(58px \+ env\(safe-area-inset-bottom\)\)/s,
  );
});

test("mobile dock has five links and more lives only in the enhanced top toolbar", async () => {
  const [nav, shell, css] = await Promise.all([
    read("src/components/AiSectionNav.astro"),
    read("src/components/AiSectionShell.astro"),
    read("public/styles/ai-workspace.css"),
  ]);
  const mobileStart = nav.indexOf('{variant === "mobile" ? (');
  const mobileEnd = nav.indexOf(") : (", mobileStart);
  assert.ok(mobileStart >= 0 && mobileEnd > mobileStart, "无法定位 AiSectionNav mobile 分支");
  const mobileBranch = nav.slice(mobileStart, mobileEnd);
  assert.doesNotMatch(mobileBranch, /data-ai-more-open|<button/, "手机底栏只能渲染五个注册表链接");
  assert.match(css, /\.ai-section-nav--mobile ul\s*{[^}]*grid-template-columns:\s*repeat\(5, minmax\(0, 1fr\)\)/s);

  assert.match(
    shell,
    /<div class="ai-mobile-toolbar" data-ai-mobile-toolbar hidden>[\s\S]*?\{summaryLabel\}[\s\S]*?<button[^>]*data-ai-more-open[^>]*>/,
    "更多按钮必须属于独立手机顶部工具栏",
  );
  assert.match(shell, /mobileToolbar\.hidden = false/);
  assert.match(css, /\.ai-workspace--enhanced \.ai-mobile-toolbar\s*{[^}]*display:\s*flex/s);
  assert.match(css, /\.ai-workspace--enhanced \.ai-section-mobile\s*{[^}]*display:\s*none/s);
});

test("AI mobile assistant stays in the toolbar or document flow instead of covering content", async () => {
  const launcher = await read("src/components/ChatLauncher.astro");
  assert.match(launcher, /ai-mobile-toolbar/);
  assert.match(launcher, /appendChild\(launcher\)/);
  assert.match(launcher, /position:\s*static\s*!important/);
  assert.match(launcher, /@media \(max-width: 699px\)/);
  assert.match(launcher, /ai-section-route/);
});

test("navigation icons stay lightweight without duplicated SVG markup", async () => {
  const [shell, nav, icon] = await Promise.all([
    read("src/components/AiSectionShell.astro"),
    read("src/components/AiSectionNav.astro"),
    read("src/components/AiIcon.astro"),
  ]);
  assert.doesNotMatch(stripComments(shell), /AiSectionIcons/);
  assert.match(nav, /import AiIcon from "@\/components\/AiIcon\.astro"/);
  assert.match(icon, /const glyphs/);
  assert.doesNotMatch(stripComments(icon), /<svg|<symbol/);
  assert.match(icon, /aria-hidden="true"/);
});

test("page header exposes title, description, stats and an optional primary action", async () => {
  const [header, css] = await Promise.all([
    read("src/components/AiPageHeader.astro"),
    read("public/styles/ai-workspace.css"),
  ]);
  for (const prop of ["title: string", "description?: string", "stats?: string", "actionHref?: string", "actionLabel?: string"]) {
    assert.ok(header.includes(prop), `AiPageHeader 缺少 ${prop}`);
  }
  assert.match(header, /<header class="ai-page-header">/);
  assert.match(header, /<h1>\{title\}<\/h1>/);
  assert.match(header, /\{description && <p>\{description\}<\/p>\}/);
  assert.match(header, /\{stats && <span/);
  assert.match(header, /actionHref && actionLabel && <a \{\.\.\.actionAttrs\} href=\{actionHref\}/);
  assert.match(css, /\.ai-page-header\s*{/);
  assert.match(css, /\.ai-page-header h1\s*{/);
});

test("feed module loads on demand and restores current controls after import", async () => {
  const source = await read("src/components/AiFilterBar.astro");
  assert.doesNotMatch(stripComments(source), /import\s*\{\s*mountAiFeed\s*\}\s*from\s*"@\/entrypoints\/ai-feed"/);
  assert.match(source, /import\("@\/entrypoints\/ai-feed"\)/);
  assert.match(source, /addEventListener\("focus"/);
  assert.match(source, /addEventListener\("keydown"/);
  assert.match(source, /hasFeedParams/);
  assert.match(source, /search\.value/);
  assert.match(source, /dispatchEvent\(new Event\("input"/);
});

test("build minifies the generated AI stylesheet without changing source CSS", async () => {
  const [pkg, minifier] = await Promise.all([
    read("package.json"),
    read("scripts/minify-dist-ai-css.mjs"),
  ]);
  assert.match(pkg, /minify-dist-ai-css\.mjs/);
  assert.match(minifier, /transform\(/);
  assert.match(minifier, /minify:\s*true/);
});

test("bookmark module loads on saved pages or first bookmark activation", async () => {
  const source = await read("src/components/AiSectionShell.astro");
  assert.doesNotMatch(stripComments(source), /import\s*\{\s*mountAiBookmarks\s*\}\s*from\s*"@\/entrypoints\/ai-bookmarks"/);
  assert.match(source, /import\("@\/entrypoints\/ai-bookmarks"\)/);
  assert.match(source, /data-bookmark-list/);
  assert.match(source, /data-ai-bookmark/);
  assert.match(source, /aiBookmarkPending/);
  assert.match(source, /bookmarksMounted/);
  assert.match(source, /loadBookmarks/);
  assert.match(source, /zoro:ai-bookmarks:v1/);
  assert.match(source, /hasSavedBookmarks/);
  assert.match(source, /showBookmarkButtons/);
  assert.match(source, /ai:feed-rendered/);
  assert.match(source, /button\.hidden = false/);
  assert.match(source, /bookmarkModulePromise = null/);
  assert.match(source, /if \(loaded\)/);
  assert.match(source, /data-bookmark-storage-warning/);
});
