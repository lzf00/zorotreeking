"""US market fallback regression tests without importing the FastAPI application."""

import ast
import copy
import json
import os
from pathlib import Path
import tempfile
import types
import unittest
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple


BACKEND = Path(__file__).resolve().parents[1] / "ops" / "ai-agent" / "deepseek_chat_app.py"
NOW = 5_000
TARGET_FUNCTIONS = {
    "_finite_number",
    "_timestamp_seconds",
    "_load_us_macro_fallback",
    "_load_us_quote_fallback",
    "_get_us_macro_snapshot",
    "_get_us_quote_snapshot",
}


def load_backend_functions():
    """Extract only the target functions from the authoritative backend copy."""
    tree = ast.parse(BACKEND.read_text(encoding="utf-8"), filename=str(BACKEND))
    nodes = [
        node
        for node in tree.body
        if isinstance(node, ast.FunctionDef) and node.name in TARGET_FUNCTIONS
    ]
    namespace = {
        "__file__": str(BACKEND),
        "Any": Any,
        "Dict": Dict,
        "List": List,
        "Optional": Optional,
        "Tuple": Tuple,
        "datetime": datetime,
        "json": json,
        "os": os,
        "time": types.SimpleNamespace(time=lambda: NOW),
        "_US_ASSET_POOLS": {"indices": [("100.SPX", "S&P 500")], "sectors": [], "companies": []},
        "_US_BLS_SERIES": ["CPI", "CORE", "PAYROLL", "UNEMPLOYMENT"],
        "_US_MACRO_CACHE_TTL": 21_600,
        "_US_MACRO_FALLBACK_TTL": 600,
        "_US_QUOTE_CACHE_TTL": 30,
        "_market_cache": {},
    }
    module = ast.Module(body=nodes, type_ignores=[])
    ast.fix_missing_locations(module)
    exec(compile(module, str(BACKEND), "exec"), namespace)
    return namespace


def quote(quote_ts, fetched_at, price=100.0):
    return {
        "source": "eastmoney_delayed",
        "source_url": "https://quote.eastmoney.com/usstocklist.html",
        "fetched_at": fetched_at,
        "quote_ts": quote_ts,
        "requested": 1,
        "succeeded": 1,
        "partial": False,
        "indices": [{"symbol": "SPX", "price": price, "quote_ts": quote_ts}],
        "sectors": [],
        "companies": [],
    }


def macro(fetched_at, reference, verified_at=None):
    result = {
        "source": "bls",
        "source_url": "https://www.bls.gov/developers/api_signature_v2.htm",
        "fetched_at": fetched_at,
        "cpi": {"reference": reference, "actual": 3.0},
        "core_cpi": {"reference": reference, "actual": 2.0},
        "payroll": {"reference": reference, "actual": 100},
        "unemployment": {"reference": reference, "actual": 4.0},
        "trends": {"cpi": [], "core_cpi": [], "payroll": [], "unemployment": []},
        "consensus": None,
    }
    if verified_at is not None:
        result["verified_at"] = verified_at
    return result


class BackendFallbackTest(unittest.TestCase):
    def setUp(self):
        self.backend = load_backend_functions()
        self.cache = self.backend["_market_cache"]

    def exercise_quote(self, *, memory=None, disk=None, live=None, upstream_error=None):
        fallback_calls = []

        def load_fallback():
            fallback_calls.append(True)
            if isinstance(disk, BaseException):
                raise disk
            return copy.deepcopy(disk)

        def build(rows, pools):
            if upstream_error:
                raise upstream_error
            return copy.deepcopy(live)

        self.backend["_load_us_quote_fallback"] = load_fallback
        self.backend["_fetch_eastmoney_ulist_float"] = lambda *args: {}
        self.backend["_build_us_quote_snapshot"] = build
        if memory is not None:
            self.cache["us_quotes_last_good"] = (NOW - 100, memory)
        result = self.backend["_get_us_quote_snapshot"]()
        return result, fallback_calls

    def exercise_macro(self, *, memory=None, disk=None, live=None, upstream_error=None):
        fallback_calls = []
        series_ids = self.backend["_US_BLS_SERIES"]

        def load_fallback():
            fallback_calls.append(True)
            if isinstance(disk, BaseException):
                raise disk
            return copy.deepcopy(disk)

        class Response:
            def raise_for_status(self):
                return None

            def json(self):
                return {
                    "status": "REQUEST_SUCCEEDED",
                    "Results": {
                        "series": [
                            {"seriesID": series_id, "data": [{"value": "1"}]}
                            for series_id in series_ids
                        ]
                    },
                }

        def post(*args, **kwargs):
            if upstream_error:
                raise upstream_error
            return Response()

        self.backend["requests"] = types.SimpleNamespace(post=post)
        self.backend["_load_us_macro_fallback"] = load_fallback
        self.backend["_load_us_consensus"] = lambda: {}
        self.backend["_build_us_macro_snapshot"] = lambda *args: copy.deepcopy(live)
        if memory is not None:
            self.cache["us_macro_last_good"] = (NOW - 100, memory)
        result = self.backend["_get_us_macro_snapshot"]()
        return result, fallback_calls

    def test_quote_live_success_does_not_read_fallback_file(self):
        live = quote(4_900, 4_800)
        result, calls = self.exercise_quote(live=live, disk=AssertionError("fallback read"))

        self.assertEqual(calls, [])
        self.assertEqual(result["quote_ts"], 4_900)
        self.assertNotIn("error", result)
        self.assertNotEqual(result.get("stale"), True)
        self.assertIs(self.cache["us_quotes_last_good"][1], result)

    def test_quote_file_fallback_marks_stale_and_preserves_error(self):
        disk = quote(4_000, 3_900)
        original = copy.deepcopy(disk)
        try:
            result, calls = self.exercise_quote(disk=disk, upstream_error=RuntimeError("quote upstream down"))
        except RuntimeError as exc:
            self.fail(f"quote file fallback was not used: {exc}")

        self.assertEqual(calls, [True])
        self.assertEqual(result["quote_ts"], 4_000)
        self.assertEqual(result["stale"], True)
        self.assertEqual(result["error"], "quote upstream down")
        self.assertEqual(self.cache["us_quotes"], (NOW, result))
        self.assertNotIn("us_quotes_last_good", self.cache)
        self.assertEqual(disk, original, "the input snapshot must not be mutated")

    def test_quote_newer_file_beats_older_memory_without_overwriting_last_good(self):
        memory = quote(1_000, 900, price=10)
        disk = quote(2_000, 1_900, price=20)
        result, calls = self.exercise_quote(
            memory=memory,
            disk=disk,
            upstream_error=RuntimeError("quote upstream down"),
        )

        self.assertEqual(calls, [True])
        self.assertEqual(result["indices"][0]["price"], 20)
        self.assertEqual(result["stale"], True)
        self.assertIs(self.cache["us_quotes_last_good"][1], memory)
        self.assertNotIn("stale", memory)
        self.assertNotIn("error", memory)

    def test_quote_newer_memory_beats_older_file(self):
        memory = quote(3_000, 2_900, price=30)
        disk = quote(2_000, 4_900, price=20)
        result, calls = self.exercise_quote(
            memory=memory,
            disk=disk,
            upstream_error=RuntimeError("quote upstream down"),
        )

        self.assertEqual(calls, [True], "both candidates must be considered")
        self.assertEqual(result["indices"][0]["price"], 30)
        self.assertEqual(self.cache["us_quotes"], (NOW, result))
        self.assertIs(self.cache["us_quotes_last_good"][1], memory)

    def test_quote_normalizes_milliseconds_before_comparing_candidates(self):
        memory = quote(1_800_000_000, 1_800_000_000, price=18)
        disk = quote(1_700_000_000_000, 1_700_000_000_000, price=17)
        result, _ = self.exercise_quote(
            memory=memory,
            disk=disk,
            upstream_error=RuntimeError("quote upstream down"),
        )

        self.assertEqual(result["indices"][0]["price"], 18)

    def test_quote_equal_quote_ts_uses_fetched_at_as_tiebreaker(self):
        memory = quote(3_000, 2_000, price=30)
        disk = quote(3_000, 2_100, price=21)
        result, _ = self.exercise_quote(
            memory=memory,
            disk=disk,
            upstream_error=RuntimeError("quote upstream down"),
        )

        self.assertEqual(result["indices"][0]["price"], 21)

    def test_quote_missing_file_and_memory_rethrows_original_error(self):
        error = RuntimeError("quote upstream down")
        with self.assertRaisesRegex(RuntimeError, "quote upstream down") as caught:
            self.exercise_quote(disk=None, upstream_error=error)
        self.assertIs(caught.exception, error)

    def test_macro_newer_content_file_beats_old_memory_even_with_smaller_verified_at(self):
        memory = macro(100, "2026-01", verified_at=99_999)
        disk = macro(200, "2026-02", verified_at=200)
        result, calls = self.exercise_macro(
            memory=memory,
            disk=disk,
            upstream_error=RuntimeError("BLS 403"),
        )

        self.assertEqual(calls, [True])
        self.assertEqual(result["cpi"]["reference"], "2026-02")
        self.assertEqual(result["fetched_at"], 200)
        self.assertEqual(result["error"], "BLS 403")
        self.assertEqual(result["stale"], True)
        self.assertIs(self.cache["us_macro_last_good"][1], memory)
        self.assertNotIn("stale", memory)

    def test_macro_newer_memory_beats_file_with_larger_verified_at(self):
        memory = macro(300, "2026-03", verified_at=300)
        disk = macro(200, "2026-02", verified_at=99_999)
        result, calls = self.exercise_macro(
            memory=memory,
            disk=disk,
            upstream_error=RuntimeError("BLS 403"),
        )

        self.assertEqual(calls, [True], "both candidates must be considered")
        self.assertEqual(result["cpi"]["reference"], "2026-03")
        self.assertEqual(result["fetched_at"], 300)
        self.assertIs(self.cache["us_macro_last_good"][1], memory)

    def test_macro_normalizes_milliseconds_before_comparing_content_versions(self):
        memory = macro(1_800_000_000, "2026-11")
        disk = macro(1_700_000_000_000, "2026-10")
        result, _ = self.exercise_macro(
            memory=memory,
            disk=disk,
            upstream_error=RuntimeError("BLS 403"),
        )

        self.assertEqual(result["cpi"]["reference"], "2026-11")

    def test_macro_live_success_does_not_read_fallback_file(self):
        result, calls = self.exercise_macro(live=macro(1, "2026-04"), disk=AssertionError("unused"))

        self.assertEqual(calls, [])
        self.assertEqual(result["fetched_at"], NOW)
        self.assertNotIn("error", result)

    def test_quote_fallback_loader_validates_market_snapshot(self):
        self.assertIn(
            "_load_us_quote_fallback",
            self.backend.keys(),
            "the quote file loader is missing from the authoritative backend copy",
        )
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "snapshot.json"
            os.environ["US_MACRO_FALLBACK_PATH"] = str(path)
            self.addCleanup(os.environ.pop, "US_MACRO_FALLBACK_PATH", None)
            valid = quote(4_000, 3_900)
            valid["sectors"] = [{"symbol": "XLK", "price": 50, "quote_ts": 4_000}]
            valid["companies"] = [{"symbol": "AAPL", "price": 200, "quote_ts": 4_000}]
            path.write_text(json.dumps({"market": valid}), encoding="utf-8")
            self.assertEqual(self.backend["_load_us_quote_fallback"](), valid)

            milliseconds = quote(1_700_000_000_000, 1_700_000_000_000)
            path.write_text(json.dumps({"market": milliseconds}), encoding="utf-8")
            self.assertIsNotNone(self.backend["_load_us_quote_fallback"]())

            invalid_snapshots = [
                {"market": {**valid, "source": "unknown"}},
                {"market": {key: value for key, value in valid.items() if key != "sectors"}},
                {"market": {**valid, "indices": {}, "sectors": [], "companies": []}},
                {"market": {**valid, "quote_ts": 0}},
                {"market": {**valid, "indices": [{"price": None}], "sectors": [], "companies": []}},
                {"market": {**valid, "indices": [], "sectors": [], "companies": []}},
            ]
            for payload in invalid_snapshots:
                with self.subTest(payload=payload):
                    path.write_text(json.dumps(payload), encoding="utf-8")
                    self.assertIsNone(self.backend["_load_us_quote_fallback"]())

            invalid_rows = [
                ("indices", 0, {**valid["indices"][0], "symbol": "  "}),
                ("indices", 0, {key: value for key, value in valid["indices"][0].items() if key != "quote_ts"}),
                ("sectors", 0, "not an object"),
                ("sectors", 0, {**valid["sectors"][0], "price": 0}),
                ("companies", 0, {**valid["companies"][0], "price": float("inf")}),
                ("companies", 0, {**valid["companies"][0], "quote_ts": -1}),
            ]
            for group, index, invalid_row in invalid_rows:
                with self.subTest(group=group, invalid_row=invalid_row):
                    payload = copy.deepcopy(valid)
                    payload[group][index] = invalid_row
                    path.write_text(json.dumps({"market": payload}), encoding="utf-8")
                    self.assertIsNone(
                        self.backend["_load_us_quote_fallback"](),
                        "one valid row must not hide a corrupt row elsewhere in the snapshot",
                    )

            path.write_text("{bad json", encoding="utf-8")
            self.assertIsNone(self.backend["_load_us_quote_fallback"]())
            path.unlink()
            self.assertIsNone(self.backend["_load_us_quote_fallback"]())


if __name__ == "__main__":
    unittest.main(verbosity=2)
