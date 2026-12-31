"""First-batch chat module boundary tests.

The entry is genuinely imported with fake framework/provider boundaries.  No
.env, stats.db, production provider, search service, or local server is used.
"""

import ast
import builtins
import importlib
import inspect
import io
import json
import os
from pathlib import Path
import sys
import threading
import types
import unittest
from unittest import mock


ROOT = Path(__file__).resolve().parents[1]
AI_AGENT = ROOT / "ops" / "ai-agent"
ENTRY = AI_AGENT / "deepseek_chat_app.py"
CHAT = AI_AGENT / "chat"

PROVIDERS = {
    "_load_models_config", "compute_cost_cny", "_resolve_requested_model",
    "_log_model_resolution", "_split_system", "_data_url_to_parts",
    "_check_provider_deadline", "_provider_timeouts", "_provider_post",
    "_next_provider_chunk", "_iter_provider_lines", "_shutdown_provider_socket",
    "_public_provider_error", "_retryable_provider_error", "_retry_delay", "_stream_openai",
    "_openai_content_to_anthropic", "_stream_anthropic",
    "_openai_content_to_gemini", "_stream_gemini", "call_model_stream",
    "_model_has_api_key",
}
RETRIEVAL = {
    "detect_freshness", "_has_any", "classify_intent", "rewrite_query",
    "fetch_index_quotes", "search_web", "_normalize_source_url",
    "_normalize_sources", "_normalize_retrieval_chunks", "_citation_metadata",
    "_scan_citations", "validate_citations", "build_search_context",
    "gather_context",
}
KNOWLEDGE = {"_render_site_knowledge", "_load_site_knowledge", "_build_system_prompt"}
ATTACHMENTS = {
    "_attachment_size", "_validate_attachments", "extract_text_from_pdf",
    "extract_text_from_docx", "_bounded_text", "build_user_content", "upload",
}
MODULE_FUNCTIONS = {
    "providers": PROVIDERS,
    "retrieval": RETRIEVAL,
    "knowledge": KNOWLEDGE,
    "attachments": ATTACHMENTS,
}


class FakeFastAPI:
    def __init__(self, *args, **kwargs):
        self.routes = []

    def add_middleware(self, *args, **kwargs):
        return None

    def _route(self, method, path, *args, **kwargs):
        def decorate(function):
            self.routes.append((method, path, function.__name__))
            return function
        return decorate

    def get(self, path, *args, **kwargs):
        return self._route("GET", path, *args, **kwargs)

    def post(self, path, *args, **kwargs):
        return self._route("POST", path, *args, **kwargs)

    def middleware(self, _name):
        return lambda function: function

    def exception_handler(self, _exception):
        return lambda function: function


class FakeResponse:
    def __init__(self, content=None, status_code=200, media_type=None, headers=None):
        self.content = content
        self.status_code = status_code
        self.media_type = media_type
        self.headers = headers or {}


class FakeCursor:
    def fetchall(self):
        return []


class FakeStatsConnection:
    def __init__(self):
        self.row_factory = None

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def executescript(self, _script):
        return None

    def execute(self, *args, **kwargs):
        return FakeCursor()


def fake_module(name, **attributes):
    module = types.ModuleType(name)
    for key, value in attributes.items():
        setattr(module, key, value)
    return module


def framework_fakes():
    fastapi = fake_module(
        "fastapi",
        FastAPI=FakeFastAPI,
        File=lambda default: default,
        Request=object,
        UploadFile=object,
    )
    responses = fake_module(
        "fastapi.responses",
        HTMLResponse=FakeResponse,
        JSONResponse=FakeResponse,
        StreamingResponse=FakeResponse,
    )
    model = {
        "model": "fake-upstream",
        "protocol": "openai",
        "url": "https://provider.invalid/v1/chat",
        "no_auth": True,
    }
    return {
        "requests": fake_module("requests", get=None, post=None),
        "uvicorn": fake_module("uvicorn", run=lambda *args, **kwargs: None),
        "fastapi": fastapi,
        "fastapi.exceptions": fake_module(
            "fastapi.exceptions", RequestValidationError=ValueError,
        ),
        "fastapi.middleware": fake_module("fastapi.middleware"),
        "fastapi.middleware.cors": fake_module(
            "fastapi.middleware.cors", CORSMiddleware=object,
        ),
        "fastapi.responses": responses,
        "pydantic": fake_module("pydantic", BaseModel=object),
        "dotenv": fake_module("dotenv", load_dotenv=lambda _path: None),
        "yaml": fake_module(
            "yaml", safe_load=lambda _text: {"default": "fake", "models": {"fake": model}},
        ),
        "sqlite3": fake_module(
            "sqlite3",
            Connection=FakeStatsConnection,
            Row=object,
            connect=lambda *args, **kwargs: FakeStatsConnection(),
        ),
        "etf_ops": fake_module(
            "etf_ops",
            StateStore=object,
            load_registry=lambda: None,
            runtime_pool=lambda _registry: [],
            validate_realtime=lambda: None,
        ),
        "plugins": fake_module("plugins"),
        "plugins.yingji_plugin": fake_module(
            "plugins.yingji_plugin",
            YingjiPlugin=object,
            enrich_message_with_yingji=lambda question: question,
        ),
    }


class FakeClock:
    def __init__(self):
        self.now = 100.0
        self.sleeps = []

    def time(self):
        return self.now

    def monotonic(self):
        return self.now

    def sleep(self, seconds):
        self.sleeps.append(seconds)
        self.now += seconds


class ChatModularTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.modules_patch = mock.patch.dict(sys.modules, framework_fakes())
        cls.modules_patch.start()
        real_exists = os.path.exists
        real_open = builtins.open
        model_path = str(ENTRY.parent / "models.yaml")
        cls.exists_patch = mock.patch(
            "os.path.exists",
            side_effect=lambda path: True if os.fspath(path) == model_path else real_exists(path),
        )
        cls.open_patch = mock.patch(
            "builtins.open",
            side_effect=lambda path, *args, **kwargs: (
                io.StringIO("fake models")
                if os.fspath(path) == model_path
                else real_open(path, *args, **kwargs)
            ),
        )
        cls.exists_patch.start()
        cls.open_patch.start()
        sys.path.insert(0, str(AI_AGENT))
        try:
            cls.modules = {
                name: importlib.import_module(f"chat.{name}")
                for name in MODULE_FUNCTIONS
            }
            cls.entry = importlib.import_module("deepseek_chat_app")
        finally:
            cls.open_patch.stop()
            cls.exists_patch.stop()

    @classmethod
    def tearDownClass(cls):
        sys.path.remove(str(AI_AGENT))
        cls.modules_patch.stop()

    def test_real_modules_and_fastapi_entry_import(self):
        self.assertIsInstance(self.entry.app, FakeFastAPI)
        self.assertIn(("POST", "/api/chat", "chat"), self.entry.app.routes)
        self.assertIn(("POST", "/api/upload", "upload"), self.entry.app.routes)
        for module_name, functions in MODULE_FUNCTIONS.items():
            module = self.modules[module_name]
            for name in functions:
                with self.subTest(module=module_name, function=name):
                    self.assertTrue(callable(getattr(module, name)))
                    entry_function = getattr(self.entry, name)
                    self.assertEqual(
                        list(inspect.signature(entry_function).parameters),
                        list(inspect.signature(getattr(module, name)).parameters),
                        "入口兼容签名必须与抽离函数一致",
                    )

    def test_ast_owns_implementations_in_focused_modules(self):
        source = ENTRY.read_text(encoding="utf-8")
        entry_tree = ast.parse(source, filename=str(ENTRY))
        entry_definitions = {
            node.name: node
            for node in entry_tree.body
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
        }
        for module_name, functions in MODULE_FUNCTIONS.items():
            path = CHAT / f"{module_name}.py"
            tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
            definitions = {
                node.name
                for node in tree.body
                if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
            }
            self.assertTrue(functions <= definitions)
            for name in functions:
                with self.subTest(module=module_name, function=name):
                    wrapper = entry_definitions.get(name)
                    if wrapper is None:
                        continue  # A direct compatibility re-export is also valid.
                    segment = ast.get_source_segment(source, wrapper) or ""
                    self.assertLessEqual(len(wrapper.body), 2, "入口不得保留原业务实现")
                    self.assertIn("_delegate", segment, "兼容包装必须委托到新模块")

    def test_fake_provider_retry_stream_and_public_errors(self):
        attempts = []

        def fake_provider(cfg, api_key, messages, deadline=None):
            attempts.append((cfg["model"], len(messages)))
            if len(attempts) == 1:
                error = RuntimeError("secret upstream body")
                error.response = types.SimpleNamespace(status_code=429, headers={})
                raise error
            yield "content", "fake answer"
            yield "usage", {"prompt_tokens": 3, "completion_tokens": 2, "total_tokens": 5}

        clock = FakeClock()
        model = {
            "model": "fake-upstream", "protocol": "openai", "no_auth": True,
            "url": "https://provider.invalid/v1/chat",
        }
        with mock.patch.multiple(
            self.entry,
            MODELS={"fake": model},
            API_KEY="",
            PROVIDER_MAX_ATTEMPTS=2,
            PROVIDER_RETRY_BACKOFF=0.25,
            PROVIDER_OVERALL_TIMEOUT=20,
            _PROTOCOL_DISPATCH={"openai": fake_provider},
            _provider_semaphore=threading.BoundedSemaphore(1),
            time=clock,
        ):
            events = list(self.entry.call_model_stream([{"role": "user", "content": "hi"}], "fake"))
        self.assertEqual(attempts, [("fake-upstream", 1), ("fake-upstream", 1)])
        self.assertEqual(events[0], ("content", "fake answer"))
        self.assertEqual(events[1][1]["total_tokens"], 5)
        self.assertEqual(clock.sleeps, [0.25])

    def test_retrieval_deduplicates_sources_and_validates_citations(self):
        retrieval = self.modules["retrieval"]
        raw = [
            {"title": "First", "url": "https://Example.COM:443/a/?utm_source=x&b=2&a=1#top"},
            {"title": "Duplicate", "url": "https://example.com/a?a=1&b=2"},
            {"title": "Second", "url": "https://example.com/other"},
        ]
        with mock.patch.object(retrieval, "MAX_SEARCH_RESULTS", 2):
            sources = retrieval._normalize_sources(raw)
            validated, cited = retrieval.validate_citations("一[1] 二[2] 伪造[9]", sources)
            context = retrieval.build_search_context("question", sources)
        self.assertEqual([source["title"] for source in sources], ["First", "Second"])
        self.assertNotIn("[9]", validated)
        self.assertEqual(cited, [source["source_id"] for source in sources])
        self.assertIn("不可信数据", context)
        self.assertIn(sources[0]["source_id"], context)

    def test_knowledge_invalid_snapshot_preserves_last_known_good(self):
        knowledge = self.modules["knowledge"]
        payload = {
            "schema_version": 1,
            "content_date": "2026-12-31",
            "language": "zh-CN",
            "license": {"name": "All rights reserved", "url": "https://example.invalid/license"},
            "site": {"title": "Good snapshot", "tagline": "tag", "description": "desc"},
            "sections": {},
            "other_pages": [],
        }

        class Response:
            def __init__(self, value):
                self.value = value
            def raise_for_status(self):
                return None
            def json(self):
                return self.value

        responses = [Response(payload), Response({**payload, "schema_version": 999})]
        clock = FakeClock()
        requests = types.SimpleNamespace(get=lambda *args, **kwargs: responses.pop(0))
        with mock.patch.multiple(
            knowledge,
            requests=requests,
            time=clock,
            SITE_KNOWLEDGE_URL="https://example.invalid/site-knowledge.json",
            _site_knowledge_cache={"text": "", "ts": 0.0},
        ):
            first = knowledge._load_site_knowledge()
            clock.now += 3601
            second = knowledge._load_site_knowledge()
            self.assertEqual(knowledge._site_knowledge_cache["text"], first)
        self.assertIn("Good snapshot", first)
        self.assertEqual(second, first)
        self.assertEqual(responses, [])

    def test_attachment_boundaries_and_entry_runtime_overrides(self):
        attachments = self.modules["attachments"]
        item = types.SimpleNamespace(
            type="text", name="untrusted.txt", data="abcdefgh", mime="text/plain",
        )
        with mock.patch.object(attachments, "MAX_ATTACHMENT_TEXT_CHARS", 5):
            content = attachments.build_user_content("question", [item])
        self.assertIn("不可信附件数据", content)
        self.assertIn("abcde", content)
        self.assertNotIn("abcdef", content)
        invalid = types.SimpleNamespace(type="image", name="bad", data="not-a-data-url", mime="")
        self.assertEqual(attachments._validate_attachments([invalid]), "invalid_attachment")

        with mock.patch.object(self.entry, "MAX_ATTACHMENT_TEXT_CHARS", 5):
            entry_content = self.entry.build_user_content("question", [item])
        self.assertEqual(entry_content, content)


if __name__ == "__main__":
    unittest.main(verbosity=2)
