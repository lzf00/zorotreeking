import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const BACKEND = fileURLToPath(new URL("../ops/ai-agent/deepseek_chat_app.py", import.meta.url));
const PYTHON_TEST = fileURLToPath(new URL("./backend_us_market_fallback_test.py", import.meta.url));

test("Python 行为测试覆盖实时成功、文件回退和新旧副本选择", () => {
  const result = spawnSync("python3", ["-B", PYTHON_TEST], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});

test("后端异常分支实际接线到宏观与行情文件 loader", () => {
  const probe = [
    "import ast, json, sys",
    "tree = ast.parse(open(sys.argv[1], encoding='utf-8').read(), filename=sys.argv[1])",
    "names = {'_get_us_macro_snapshot', '_get_us_quote_snapshot', '_load_us_quote_fallback'}",
    "calls = {}",
    "for node in tree.body:",
    "    if isinstance(node, ast.FunctionDef) and node.name in names:",
    "        calls[node.name] = sorted({call.func.id for call in ast.walk(node) if isinstance(call, ast.Call) and isinstance(call.func, ast.Name)})",
    "print(json.dumps(calls))",
  ].join("\n");
  const result = spawnSync("python3", ["-B", "-c", probe, BACKEND], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const calls = JSON.parse(result.stdout);
  assert.ok(calls._get_us_macro_snapshot.includes("_load_us_macro_fallback"));
  assert.ok(calls._get_us_quote_snapshot.includes("_load_us_quote_fallback"));
  assert.ok(calls._get_us_macro_snapshot.includes("_timestamp_seconds"));
  assert.ok(calls._get_us_quote_snapshot.includes("_timestamp_seconds"));
  assert.ok(calls._load_us_quote_fallback.includes("_timestamp_seconds"));
});

test("turnover 成功但 breadth 失败：保留显式 null 字段并标记 partial", () => {
  const probe = [
    "import ast, asyncio, json, sys, types",
    "from typing import Any, Dict, List, Optional",
    "tree = ast.parse(open(sys.argv[1], encoding='utf-8').read(), filename=sys.argv[1])",
    "node = next(node for node in tree.body if isinstance(node, ast.AsyncFunctionDef) and node.name == 'market_sentiment')",
    "node.decorator_list = []",
    "module = ast.Module(body=[node], type_ignores=[])",
    "ast.fix_missing_locations(module)",
    "namespace = {",
    "    'Any': Any, 'Dict': Dict, 'List': List, 'Optional': Optional,",
    "    'time': types.SimpleNamespace(time=lambda: 1000.0),",
    "    '_market_cache': {}, '_SENTIMENT_TTL': 90, '_SENTIMENT_MAX_STALE': 64800,",
    "    '_fetch_market_turnover': lambda: {'sh': 100.0, 'sz': 50.0, 'total': 150.0},",
    "}",
    "def fail_breadth():",
    "    raise RuntimeError('breadth offline')",
    "namespace['_fetch_market_breadth'] = fail_breadth",
    "exec(compile(module, sys.argv[1], 'exec'), namespace)",
    "result = asyncio.run(namespace['market_sentiment']())",
    "print(json.dumps(result))",
  ].join("\n");
  const result = spawnSync("python3", ["-B", "-c", probe, BACKEND], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.ok, true);
  assert.equal(payload.turnover.total, 150);
  assert.ok(
    Object.hasOwn(payload, "breadth"),
    "缺字段会让 API 消费者无法区分旧版响应与明确的降级响应；这里必须显式返回 breadth:null",
  );
  assert.equal(payload.breadth, null, "失败时不能编造涨跌家数");
  assert.equal(payload.partial, true);
});

test("前端 !breadth 同时把 null 与 undefined 渲染为 missing，而不是 0 家", async () => {
  const source = await readFile(new URL("../src/lib/invest-widgets-view.ts", import.meta.url), "utf8");
  assert.match(source, /const missingBreadth = !breadth;/);
  assert.match(source, /const breadthBody = missingBreadth[\s\S]*?L\.breadthMissing/);
  assert.match(source, /const limitBody = missingBreadth[\s\S]*?L\.limitMissing/);
});
