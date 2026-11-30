import { chromium } from "playwright";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { chromePath, serveDist } from "./lib/serve-dist.mjs";

const server = await serveDist("dist");
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: chromePath() });

async function walk(dir, out = []) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) await walk(full, out);
    else if (e.name === "index.html") out.push("/" + path.relative("dist", full).replace(/index\.html$/, "").replace(/\\/g, "/"));
  }
  return out;
}
const all = (await walk("dist")).sort();
// 等距抽样 80 页
const step = Math.max(1, Math.floor(all.length / 80));
const sample = all.filter((_, i) => i % step === 0).slice(0, 80);

const problems = [];
for (const pagePath of sample) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  const failed = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 160)); });
  page.on("pageerror", (e) => errors.push("pageerror: " + String(e).slice(0, 160)));
  page.on("response", (r) => { if (r.status() >= 400) failed.push(`${r.status()} ${r.url().replace(base, "")}`); });
  try {
    await page.goto(base + pagePath, { waitUntil: "load", timeout: 30000 });
    await page.waitForTimeout(2500);
  } catch (e) {
    errors.push("goto: " + String(e).slice(0, 120));
  }
  if (errors.length || failed.length) problems.push({ pagePath, errors: [...new Set(errors)], failed: [...new Set(failed)] });
  await page.close();
}
console.log(`抽样 ${sample.length} 页，有问题的 ${problems.length} 页`);
for (const p of problems.slice(0, 20)) console.log(JSON.stringify(p));
await browser.close(); server.close();
