"""Exercise the authoritative indices providers and last-good fallback without network."""
import ast
import asyncio
import json
from pathlib import Path
import sys
import tempfile
import types
from typing import Any, Dict, List, Optional


BACKEND = Path(sys.argv[1])
TREE = ast.parse(BACKEND.read_text(encoding="utf-8"), filename=str(BACKEND))
FUNCTIONS = {"_fetch_sina_indices", "_fetch_tencent_indices", "_d100", "market_indices"}
CONSTANTS = {"INDICES", "TENCENT_INDEX_SYMBOLS", "SINA_INDEX_SYMBOLS", "INDICES_LAST_GOOD_FILE"}
NODES = []
for node in TREE.body:
    if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name in FUNCTIONS:
        node.decorator_list = []
        NODES.append(node)
    elif isinstance(node, ast.Assign) and any(isinstance(target, ast.Name) and target.id in CONSTANTS for target in node.targets):
        NODES.append(node)

namespace = {
    "Any": Any,
    "Dict": Dict,
    "List": List,
    "Optional": Optional,
    "json": json,
    "time": types.SimpleNamespace(time=lambda: 1_700_000_000),
}
exec(compile(ast.fix_missing_locations(ast.Module(body=NODES, type_ignores=[])), str(BACKEND), "exec"), namespace)


def tencent_row(symbol, price):
    parts = ["0"] * 33
    parts[1] = symbol
    parts[3] = str(price)
    parts[31] = "1.25"
    parts[32] = "0.5"
    return f'v_{symbol}="{"~".join(parts)}";'


class Response:
    def __init__(self, content):
        self.content = content


class FakeRequests:
    def __init__(self):
        self.urls = []

    def get(self, url, **kwargs):
        self.urls.append(url)
        if url.startswith("https://qt.gtimg.cn/q="):
            symbols = ["sh000001", "sz399001", "sh000300", "sz399006", "sh000688", "hkHSI"]
            body = "\n".join(tencent_row(symbol, 100 + index) for index, symbol in enumerate(symbols))
            return Response(body.encode("gbk"))
        if url == "https://hq.sinajs.cn/list=gb_$ndx":
            return Response('var hq_str_gb_$ndx="纳斯达克100,26895.3871,-2.59,time,-715.6057";'.encode("gbk"))
        raise AssertionError(f"unexpected network request: {url}")


fake_requests = FakeRequests()
namespace["requests"] = fake_requests
namespace["_market_cache"] = {}
namespace["_market_cache_get"] = lambda _key: None
namespace["_market_cache_put"] = lambda _key, _value: None
namespace["_fetch_eastmoney_ulist"] = lambda _secids: (_ for _ in ()).throw(RuntimeError("eastmoney blocked"))

with tempfile.TemporaryDirectory(prefix="task10-indices-") as directory:
    snapshot_file = Path(directory) / "indices-last-good.json"
    namespace["INDICES_LAST_GOOD_FILE"] = str(snapshot_file)

    live = asyncio.run(namespace["market_indices"]())
    assert live["ok"] is True
    assert live["source"] == "tencent+sina"
    assert len(live["indices"]) == 7
    ndx = next(row for row in live["indices"] if row["code"] == "NDX")
    assert ndx["price"] == 26895.3871
    assert ndx["change_pct"] == -2.59
    assert snapshot_file.exists(), "successful fallback must persist a last-good snapshot"
    assert any(url.startswith("https://qt.gtimg.cn/") for url in fake_requests.urls)
    assert "https://hq.sinajs.cn/list=gb_$ndx" in fake_requests.urls

    # Simulate a process restart: memory is empty, both public providers fail, and
    # the real endpoint must recover the file written by the preceding call.
    namespace["_market_cache"] = {}
    namespace["_fetch_tencent_indices"] = lambda: (_ for _ in ()).throw(RuntimeError("tencent offline"))
    namespace["_fetch_sina_indices"] = lambda _secids: (_ for _ in ()).throw(RuntimeError("sina offline"))
    stale = asyncio.run(namespace["market_indices"]())
    assert stale["stale"] is True
    assert stale["error"] == "eastmoney blocked"
    assert stale["indices"] == live["indices"]

print(json.dumps({"live_source": live["source"], "indices": len(live["indices"]), "disk_fallback": stale["stale"]}))
