import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { chromium } from "playwright";

const require = createRequire(import.meta.url);
// SVGO 是 Astro 的直接依赖；从 Astro 的上下文解析，不能依赖它被提升到仓库顶层。
const astroRequire = createRequire(require.resolve("astro/package.json"));
const { optimize } = await import(astroRequire.resolve("svgo"));
const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const chromeCandidates = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  chromium.executablePath(),
].filter((path): path is string => typeof path === "string" && path.length > 0);
const chromePath = chromeCandidates.find((path) => existsSync(path));
const browserTestOptions = { skip: chromePath ? false : "需要本机 Chrome 或 Chromium" };

test("DOMPurify 安全回归", browserTestOptions, async (t) => {
  const browser = await chromium.launch({ executablePath: chromePath, headless: true });
  try {
    const page = await browser.newPage();
    await page.addScriptTag({ path: require.resolve("dompurify/dist/purify.js") });

    await t.test("恶意标签、事件处理器和危险 URL 不得进入消毒输出", async () => {
      const result = await page.evaluate(() => {
        const purify = (window as any).DOMPurify;
        const clean = purify.sanitize(
          '<div><strong>safe</strong><img src="x" onerror="alert(1)">' +
            '<a href="javascript:alert(2)">link</a>' +
            '<svg onload="alert(3)"><script>alert(4)</script></svg></div>',
          { SAFE_FOR_TEMPLATES: true },
        );
        const template = document.createElement("template");
        template.innerHTML = clean;
        const attributes = [...template.content.querySelectorAll("*")].flatMap((element) =>
          [...element.attributes].map((attribute) => ({
            name: attribute.name,
            value: attribute.value,
          })),
        );
        return {
          clean,
          hasSafeMarkup: Boolean(template.content.querySelector("strong")),
          scriptCount: template.content.querySelectorAll("script").length,
          dangerousAttributes: attributes.filter(
            ({ name, value }) => /^on/i.test(name) || /javascript:/i.test(value),
          ),
        };
      });

      assert.equal(result.hasSafeMarkup, true, result.clean);
      assert.equal(result.scriptCount, 0, result.clean);
      assert.deepEqual(result.dangerousAttributes, [], result.clean);
    });

    await t.test("嵌套 form 重解析后不得重组模板表达式", async () => {
      const result = await page.evaluate(() => {
        const purify = (window as any).DOMPurify;
        const host = document.createElement("div");
        const outer = document.createElement("form");
        const expression = document.createElement("form");
        const closeOne = document.createElement("form");
        const closeTwo = document.createElement("form");

        // HTML 字符串解析会立即丢弃内层 form；必须用 DOM API 保留嵌套结构。
        // 开始和结束标记都拆开，确保二次解析丢标签后才会组成 {{alert(1)}}。
        outer.append(document.createTextNode("{"));
        expression.append(document.createTextNode("{alert(1)"));
        closeOne.append(document.createTextNode("}"));
        closeTwo.append(document.createTextNode("}"));
        expression.append(closeOne);
        closeOne.append(closeTwo);
        outer.append(expression);
        host.append(outer);

        const clean = purify.sanitize(host, { SAFE_FOR_TEMPLATES: true });
        const reparsed = document.createElement("template");
        reparsed.innerHTML = clean;
        return { clean, text: reparsed.content.textContent ?? "" };
      });

      assert.doesNotMatch(result.text, /\{\{|\}\}|\$\{|<%|%>/, result.clean);
    });
  } finally {
    await browser.close();
  }
});

test("fast-xml-parser 保持 RSS 2.0 与 Atom 正常解析", () => {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    cdataPropName: "__cdata",
    processEntities: false,
  });
  const rss = parser.parse(
    '<rss version="2.0"><channel><title>News</title><item>' +
      '<title><![CDATA[Paper <One>]]></title><link>https://example.com/one</link>' +
      '<description><![CDATA[<p>Summary</p>]]></description></item></channel></rss>',
  );
  assert.equal(rss.rss.channel.item.title.__cdata, "Paper <One>");
  assert.equal(rss.rss.channel.item.link, "https://example.com/one");
  assert.equal(rss.rss.channel.item.description.__cdata, "<p>Summary</p>");

  const atom = parser.parse(
    '<feed xmlns="http://www.w3.org/2005/Atom"><title>Research</title><entry>' +
      '<title>Atom item</title><link rel="self" href="https://example.com/feed/1"/>' +
      '<link rel="alternate" href="https://example.com/items/1"/>' +
      '<author><name>Alice</name></author><summary>Atom summary</summary></entry></feed>',
  );
  assert.equal(atom.feed.entry.title, "Atom item");
  assert.equal(atom.feed.entry.link[1]["@_href"], "https://example.com/items/1");
  assert.equal(atom.feed.entry.author.name, "Alice");
  assert.equal(atom.feed.entry.summary, "Atom summary");
});

test("fast-xml-validator 拒绝未闭合标签、未闭合引号和不匹配结束标签", () => {
  const malformedInputs = [
    "<rss><channel><title>broken</rss>",
    '<rss><channel item="open></channel></rss>',
    "<rss><channel></rss></channel>",
  ];

  for (const input of malformedInputs) {
    const result = XMLValidator.validate(input);
    assert.notEqual(result, true, input);
    assert.equal(typeof result.err.code, "string");
  }
});

test("fast-xml-validator 对长属性空白不做二次复杂度回溯", () => {
  const source = `
    import { XMLValidator } from "fast-xml-parser";
    const malformed = '<rss ' + ' '.repeat(200000) + '>';
    const result = XMLValidator.validate(malformed);
    if (result === true) throw new Error("未闭合 XML 不应通过校验");
    process.stdout.write(result.err.code);
  `;
  const result = spawnSync(process.execPath, ["--input-type=module", "--eval", source], {
    cwd: projectRoot,
    encoding: "utf8",
    timeout: 5000,
  });

  assert.equal(result.error, undefined, "畸形输入扫描超过 5 秒或子进程启动失败");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "InvalidTag");
});

test("SVGO 在 css-what/domutils overrides 下仍输出正确的内联样式", () => {
  const input =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">' +
    '<style>.active { fill: #ff0000; }</style>' +
    '<rect class="active" width="10" height="10"/></svg>';
  const result = optimize(input, { plugins: ["preset-default", "inlineStyles"] });

  assert.ok("data" in result, "error" in result ? result.error : undefined);
  assert.match(result.data, /<svg[^>]*viewBox="0 0 10 10"/);
  assert.match(result.data, /style="fill:red"/);
  assert.doesNotMatch(result.data, /<style|class="active"/);
});
