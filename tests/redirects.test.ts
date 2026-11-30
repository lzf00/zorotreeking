/**
 * 旧地址跳转的契约（第 259 轮）。
 *
 * 仓库里同时存在两套「/photography → /photo」：
 *
 * | 文件 | 谁会读它 |
 * |---|---|
 * | `public/_redirects` | Netlify / Cloudflare Pages 这类**平台级**跳转；nginx **不读** |
 * | `src/pages/photography/index.astro` | 真正生效的那个：构建出 noindex + `<meta refresh>` 的桩页 |
 *
 * 也就是说 `_redirects` 在本站是「意图登记」，真正兜住旧链接的是桩页。这层关系不写下来，
 * 下一次有人只改 `_redirects` 会以为跳转已经生效（实际线上还是 404 / 旧桩）。
 * 所以这里把两者的目标钉在一起：规则怎么改，桩页必须跟着改到同一个目标。
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

type Rule = { from: string; to: string; status: number };

function parseRules(text: string): Rule[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => {
      const [from, to, status] = line.split(/\s+/);
      return { from, to, status: Number(status) };
    });
}

/** 桩页源码路径：/photography/ 与 /photography 都指向 src/pages/photography/index.astro */
function stubPath(from: string): string {
  const clean = from.replace(/\/+$/, "");
  return `src/pages${clean}/index.astro`;
}

const rules = parseRules(await read("public/_redirects"));

test("_redirects 里每条规则都有对应的桩页，且桩页 meta refresh 指向同一个目标", async () => {
  assert.ok(rules.length > 0, "_redirects 不应为空");
  for (const rule of rules) {
    const source = await read(stubPath(rule.from)).catch(() => null);
    assert.ok(source, `${rule.from} 在 _redirects 里有规则，但没有桩页 ${stubPath(rule.from)}`);
    // 尾斜杠不敏感：_redirects 写 /photo，桩页写 url=/photo/，这是同一件事
    const refresh = /http-equiv="refresh" content="0;url=([^"]+)"/.exec(source!)?.[1]?.replace(/\/+$/, "");
    assert.equal(refresh, rule.to.replace(/\/+$/, ""), `${rule.from} 的桩页没有跳到 ${rule.to}（_redirects 与桩页已经不一致）`);
  }
});

test("跳转目标必须真实存在（别把旧地址跳到另一个 404）", async () => {
  for (const rule of rules) {
    const target = rule.to.replace(/\/+$/, "");
    const page = await read(`src/pages${target}/index.astro`).catch(() => null);
    assert.ok(page, `${rule.from} → ${rule.to}：目标页 src/pages${target}/index.astro 不存在`);
  }
});

test("桩页必须 noindex，否则两个地址在搜索引擎里互相竞争", async () => {
  for (const rule of rules) {
    const source = await read(stubPath(rule.from));
    assert.match(source!, /noindex/, `${rule.from} 的桩页没有 noindex`);
  }
});

test("_redirects 的平台属性要写在运维文档里（nginx 不读它）", async () => {
  const operations = await read("docs/operations.md");
  assert.match(operations, /_redirects/, "docs/operations.md 必须说明 _redirects 只对平台宿主生效");
  assert.match(operations, /meta refresh|meta-refresh/i, "文档要指出真正生效的是桩页的 meta refresh");
});
