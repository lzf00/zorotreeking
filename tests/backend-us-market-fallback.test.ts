import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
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
