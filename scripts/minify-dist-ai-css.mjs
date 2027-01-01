#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import { transform } from "esbuild";

const file = new URL("../dist/styles/ai-workspace.css", import.meta.url);
const source = await readFile(file, "utf8");
const { code } = await transform(source, { loader: "css", minify: true });
await writeFile(file, code, "utf8");
console.log(`AI stylesheet minified: ${Buffer.byteLength(source)} → ${Buffer.byteLength(code)} bytes`);
