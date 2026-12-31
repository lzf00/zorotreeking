"""Task 2 public-chat limits, using only fake providers and fake search.

The test host has no FastAPI/Pydantic/requests installation.  Execute the real
backend functions from its AST with small framework fakes; never import the
application (which may load .env) and never perform network I/O.
"""

import ast
import asyncio
import contextlib
import io
import json
from pathlib import Path
import re
import threading
import types
import unittest
from typing import Any, Dict, List, Optional, Tuple, Union


BACKEND = Path(__file__).resolve().parents[1] / "ops" / "ai-agent" / "deepseek_chat_app.py"
SOURCE = BACKEND.read_text(encoding="utf-8")
TREE = ast.parse(SOURCE, filename=str(BACKEND))

FUNCTIONS = {
    "_attachment_size",
    "_check_provider_deadline",
    "_check_rate_limit",
    "_check_request_limits",
    "_check_token_budget",
    "_context_chars",
    "_daily_budget_retry_after",
    "_error_response",
    "_estimate_tokens",
    "_log_model_resolution",
    "_model_has_api_key",
    "_next_provider_chunk",
    "_provider_post",
    "_provider_timeouts",
    "_iter_provider_lines",
    "_public_provider_error",
    "_release_token_budget",
    "_request_id",
    "_reserve_token_budget",
    "_resolve_requested_model",
    "_retry_delay",
    "_retryable_provider_error",
    "_scan_citations",
    "_settle_token_budget",
    "_shutdown_provider_socket",
    "_stream_openai",
    "_validate_attachments",
    "_validate_history",
    "_visitor_ip",
    "append_assistant_message",
    "build_user_content",
    "can_access_session",
    "call_model_stream",
    "chat",
    "claim_session",
    "clear_session",
    "compute_cost_cny",
    "create_session",
    "get_session_history",
    "limit_public_request_body",
    "set_pending_session",
}
CLASSES = {"ProviderError"}
CONSTANTS = {
    "CHAT_ALLOWED_ORIGINS",
    "CHAT_IP_LIMIT",
    "CHAT_RATE_WINDOW_SECONDS",
    "CHAT_SESSION_LIMIT",
    "DAILY_TOKEN_BUDGET",
    "MAX_ATTACHMENT_BYTES",
    "MAX_ATTACHMENT_TEXT_CHARS",
    "MAX_ATTACHMENT_TOTAL_BYTES",
    "MAX_ATTACHMENTS",
    "MAX_CONTEXT_CHARS",
    "MAX_CONTEXT_TOKENS",
    "MAX_HISTORY_CHARS",
    "MAX_HISTORY_MESSAGES",
    "MAX_MESSAGE_CHARS",
    "MAX_REQUEST_BODY_BYTES",
    "MAX_SYSTEM_PROMPT_CHARS",
    "PROVIDER_CONNECT_TIMEOUT",
    "PROVIDER_MAX_ATTEMPTS",
    "PROVIDER_MAX_CONCURRENCY",
    "PROVIDER_OVERALL_TIMEOUT",
    "PROVIDER_READ_TIMEOUT",
    "PROVIDER_RETRY_BACKOFF",
    "TRUST_PROXY_IP_HEADERS",
    "_chat_rate_lock",
    "_chat_rate_windows",
    "_provider_semaphore",
    "_token_budget_day",
    "_token_budget_lock",
    "_token_budget_used",
}


class FakeJSONResponse:
    def __init__(self, status_code=200, content=None, headers=None):
        self.status_code = status_code
        self.content = content
        self.headers = headers or {}


class FakeStreamingResponse:
    def __init__(self, content, media_type=None, headers=None):
        self.content = content
        self.media_type = media_type
        self.headers = headers or {}
        self.status_code = 200


class FakeClock:
    def __init__(self):
        self.now = 1_000.0
        self.sleeps = []

    def time(self):
        return self.now

    def monotonic(self):
        return self.now

    def sleep(self, seconds):
        self.sleeps.append(seconds)
        self.now += seconds


class FakeRequest:
    def __init__(self, ip="203.0.113.10", request_id="req-test-123"):
        self.headers = {"x-real-ip": ip, "x-request-id": request_id}
        self.client = types.SimpleNamespace(host=ip)
        self.state = types.SimpleNamespace()


def fake_uuid4(counter=__import__("itertools").count(1)):
    return f"generated-{next(counter)}"


def payload(**overrides):
    value = {
        "session_id": "session-a",
        "message": "hello",
        "model": "fake",
        "system_prompt": "system",
        "attachments": [],
        "web_search": False,
        "yingji_enabled": False,
    }
    value.update(overrides)
    return types.SimpleNamespace(**value)


def attachment(data="text", kind="text", name="note.txt"):
    return types.SimpleNamespace(type=kind, name=name, data=data, mime="text/plain")


def sse_events(response):
    raw = "".join(response.content)
    events = []
    for line in raw.splitlines():
        if not line.startswith("data: ") or line == "data: [DONE]":
            continue
        events.append(json.loads(line[6:]))
    return raw, events


def load_backend(*, provider_handler=None, provider_failures=None):
    """Load actual selected definitions without importing application side effects."""
    nodes = []
    for node in TREE.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name in FUNCTIONS:
            node = ast.copy_location(node, node)
            node.decorator_list = []
            nodes.append(node)
        elif isinstance(node, ast.ClassDef) and node.name in CLASSES:
            nodes.append(node)
        elif isinstance(node, (ast.Assign, ast.AnnAssign)):
            targets = node.targets if isinstance(node, ast.Assign) else [node.target]
            if any(isinstance(target, ast.Name) and target.id in CONSTANTS for target in targets):
                nodes.append(node)
    clock = FakeClock()
    namespace = {
        "__file__": str(BACKEND),
        "Any": Any,
        "Dict": Dict,
        "List": List,
        "Optional": Optional,
        "Tuple": Tuple,
        "Union": Union,
        "asyncio": asyncio,
        "base64": __import__("base64"),
        "hmac": __import__("hmac"),
        "queue": __import__("queue"),
        "socket": __import__("socket"),
        "json": json,
        "os": types.SimpleNamespace(getenv=lambda key, default="": {"FAKE_KEY": "fake-key"}.get(key, default)),
        "re": re,
        "threading": threading,
        "time": clock,
        "uuid": types.SimpleNamespace(uuid4=fake_uuid4),
        "JSONResponse": FakeJSONResponse,
        "StreamingResponse": FakeStreamingResponse,
        "MODELS": {
            "fake": {
                "model": "fake-upstream",
                "protocol": "openai",
                "url": "https://provider.invalid/v1/chat",
                "api_key_env": "FAKE_KEY",
                "max_tokens": 10,
                "temperature": 0.1,
                "price_input": 0,
                "price_output": 0,
            },
            "disabled": {
                "model": "disabled-upstream",
                "protocol": "openai",
                "url": "https://provider.invalid/v1/chat",
                "enabled_env": "DISABLED_FOR_TEST",
                "max_tokens": 10,
            },
        },
        "DEFAULT_MODEL": "fake",
        "DEFAULT_MODEL_TEMPERATURE": 0.6,
        "DEFAULT_MODEL_MAX_TOKENS": 8192,
        "API_KEY": "fake-key",
        "sessions": {},
        "session_owners": {},
        "SENSITIVE_WORDS": set(),
        "check_sensitive": lambda text: [],
        "record_filtered_chat": lambda **kwargs: None,
        "record_llm_call": lambda **kwargs: None,
        "_build_system_prompt": lambda prompt=None: prompt or "system",
        "_normalize_sources": lambda sources: [
            {**source, "source_id": source.get("source_id", f"src-test{index}")}
            for index, source in enumerate(sources, 1)
        ],
        "_citation_metadata": lambda source: source,
        "validate_citations": lambda text, sources: (text, []),
        "_visitor_fingerprint": lambda request: "visitor",
        "gather_context": lambda query, session_id: ("", [], {}),
        "YingjiPlugin": None,
        "_yingji_plugin_ok": False,
    }
    module = ast.Module(body=nodes, type_ignores=[])
    ast.fix_missing_locations(module)
    exec(compile(module, str(BACKEND), "exec"), namespace)
    # Apply test-sized limits after real top-level constants have been evaluated.
    namespace.update({
        "MAX_MESSAGE_CHARS": 100,
        "MAX_SYSTEM_PROMPT_CHARS": 100,
        "MAX_ATTACHMENTS": 2,
        "MAX_ATTACHMENT_BYTES": 100,
        "MAX_ATTACHMENT_TOTAL_BYTES": 180,
        "MAX_ATTACHMENT_TEXT_CHARS": 100,
        "MAX_HISTORY_MESSAGES": 4,
        "MAX_HISTORY_CHARS": 500,
        "MAX_CONTEXT_CHARS": 500,
        "MAX_CONTEXT_TOKENS": 500,
        "MAX_REQUEST_BODY_BYTES": 100,
        "CHAT_RATE_WINDOW_SECONDS": 60,
        "CHAT_IP_LIMIT": 100,
        "CHAT_SESSION_LIMIT": 100,
        "PROVIDER_CONNECT_TIMEOUT": 2,
        "PROVIDER_READ_TIMEOUT": 5,
        "PROVIDER_OVERALL_TIMEOUT": 20,
        "PROVIDER_MAX_ATTEMPTS": 2,
        "PROVIDER_RETRY_BACKOFF": 0.25,
        "PROVIDER_MAX_CONCURRENCY": 2,
        "DAILY_TOKEN_BUDGET": 10_000,
    })

    calls = []

    def default_provider(messages, model_key):
        calls.append((messages, model_key))
        yield "content", "fake answer"
        yield "usage", {"prompt_tokens": 3, "completion_tokens": 2, "total_tokens": 5}

    namespace["_provider_calls"] = calls
    if provider_failures is not None:
        namespace["_PROTOCOL_DISPATCH"] = {"openai": provider_failures}
    else:
        namespace["call_model_stream"] = provider_handler or default_provider
    return namespace


def run_chat(backend, request_payload=None, request=None):
    return asyncio.run(backend["chat"](request_payload or payload(), request or FakeRequest()))


def consume(response):
    if isinstance(response, FakeStreamingResponse):
        return sse_events(response)
    return "", []


class ChatValidationTest(unittest.TestCase):
    def setUp(self):
        self.backend = load_backend()

    def assert_public_error(self, response, status, code):
        self.assertIsInstance(response, FakeJSONResponse)
        self.assertEqual(response.status_code, status)
        self.assertEqual(response.content["code"], code)
        self.assertRegex(response.content["request_id"], r"^req-test-123$")
        self.assertEqual(response.headers.get("X-Request-ID"), "req-test-123")

    def test_cors_is_an_explicit_origin_allowlist(self):
        middleware = next(
            node.value for node in TREE.body
            if isinstance(node, ast.Expr) and isinstance(node.value, ast.Call)
            and isinstance(node.value.func, ast.Attribute) and node.value.func.attr == "add_middleware"
        )
        origin_node = next(keyword.value for keyword in middleware.keywords if keyword.arg == "allow_origins")
        origins = (
            self.backend[origin_node.id]
            if isinstance(origin_node, ast.Name)
            else ast.literal_eval(origin_node)
        )
        self.assertNotIn("*", origins)
        self.assertTrue(origins)

    def test_message_and_system_prompt_limits(self):
        self.backend["MAX_MESSAGE_CHARS"] = 3
        response = run_chat(self.backend, payload(message="four"))
        self.assert_public_error(response, 400, "message_too_long")
        self.assertEqual(self.backend["_provider_calls"], [])

        self.backend = load_backend()
        self.backend["MAX_SYSTEM_PROMPT_CHARS"] = 3
        response = run_chat(self.backend, payload(system_prompt="four"))
        self.assert_public_error(response, 400, "system_prompt_too_long")

    def test_attachment_count_size_and_total_limits(self):
        self.backend["MAX_ATTACHMENTS"] = 1
        response = run_chat(self.backend, payload(attachments=[attachment(), attachment()]))
        self.assert_public_error(response, 400, "attachment_limit")

        self.backend = load_backend()
        self.backend["MAX_ATTACHMENT_BYTES"] = 3
        response = run_chat(self.backend, payload(attachments=[attachment("four")]))
        self.assert_public_error(response, 400, "attachment_too_large")

        self.backend = load_backend()
        self.backend["MAX_ATTACHMENT_TOTAL_BYTES"] = 5
        response = run_chat(self.backend, payload(attachments=[attachment("abc"), attachment("def")]))
        self.assert_public_error(response, 400, "attachment_too_large")

    def test_request_body_middleware_rejects_before_route(self):
        function = self.backend.get("limit_public_request_body")
        if function is None:
            self.fail("missing request-body limiting middleware")

        class BodyRequest:
            def __init__(self):
                self.url = types.SimpleNamespace(path="/api/chat")
                self.headers = {"content-length": "101", "x-request-id": "req-body"}
                self._receive = None

            async def stream(self):
                raise AssertionError("declared oversized body must be rejected without reading it")
                yield b""

        async def call_next(request):
            self.fail("oversized body reached route")

        response = asyncio.run(function(BodyRequest(), call_next))
        self.assertEqual(response.status_code, 413)
        self.assertEqual(response.content["code"], "request_too_large")
        self.assertEqual(response.content["request_id"], "req-body")

    def test_ip_and_session_fixed_windows_return_retry_after(self):
        self.backend["CHAT_IP_LIMIT"] = 1
        first = run_chat(self.backend, payload(session_id="one"))
        consume(first)
        second = run_chat(self.backend, payload(session_id="two"))
        self.assert_public_error(second, 429, "rate_limit_ip")
        self.assertGreaterEqual(int(second.headers["Retry-After"]), 1)

        self.backend = load_backend()
        self.backend["CHAT_SESSION_LIMIT"] = 1
        consume(run_chat(self.backend))
        response = run_chat(self.backend)
        self.assert_public_error(response, 429, "rate_limit_session")
        self.assertIn("Retry-After", response.headers)

    def test_context_token_and_character_limits(self):
        self.backend["MAX_CONTEXT_TOKENS"] = 2
        response = run_chat(self.backend, payload(message="你好"))
        self.assert_public_error(response, 400, "context_token_limit")

        self.backend = load_backend()
        self.backend["MAX_CONTEXT_CHARS"] = 8
        response = run_chat(self.backend, payload(message="123456789"))
        self.assert_public_error(response, 400, "context_char_limit")

    def test_history_count_and_total_character_limits(self):
        sid = "session-a"
        self.backend["MAX_HISTORY_MESSAGES"] = 1
        self.backend["sessions"][sid] = [
            {"role": "system", "content": "system"},
            {"role": "user", "content": "old"},
        ]
        self.backend["session_owners"][sid] = "visitor"
        response = run_chat(self.backend)
        self.assert_public_error(response, 400, "history_limit")

        self.backend = load_backend()
        self.backend["MAX_HISTORY_CHARS"] = 8
        self.backend["sessions"][sid] = [
            {"role": "system", "content": "system"},
            {"role": "assistant", "content": "12345678"},
        ]
        self.backend["session_owners"][sid] = "visitor"
        response = run_chat(self.backend)
        self.assert_public_error(response, 400, "history_limit")

    def test_daily_token_budget_is_enforced_before_second_provider_call(self):
        self.backend["DAILY_TOKEN_BUDGET"] = 100

        def expensive_provider(messages, model_key):
            self.backend["_provider_calls"].append((messages, model_key))
            yield "content", "ok"
            yield "usage", {"prompt_tokens": 70, "completion_tokens": 30, "total_tokens": 100}

        self.backend["call_model_stream"] = expensive_provider
        consume(run_chat(self.backend))
        response = run_chat(self.backend)
        self.assert_public_error(response, 429, "daily_token_budget")
        self.assertIn("Retry-After", response.headers)
        self.assertEqual(len(self.backend["_provider_calls"]), 1)

    def test_unknown_and_disabled_models_do_not_fallback(self):
        response = run_chat(self.backend, payload(model="unknown"))
        self.assert_public_error(response, 400, "unknown_model")
        self.assertEqual(self.backend["_provider_calls"], [])

        response = run_chat(self.backend, payload(model="disabled"))
        self.assert_public_error(response, 400, "model_disabled")
        self.assertEqual(self.backend["_provider_calls"], [])

    def test_unknown_model_requests_count_against_ip_rate_limit(self):
        self.backend["CHAT_IP_LIMIT"] = 1
        first = run_chat(self.backend, payload(model="unknown"))
        self.assert_public_error(first, 400, "unknown_model")
        second = run_chat(self.backend, payload(model="unknown"))
        self.assert_public_error(second, 429, "rate_limit_ip")

    def test_spoofed_real_ip_header_does_not_bypass_default_client_ip_limit(self):
        self.backend["CHAT_IP_LIMIT"] = 1
        first_request = FakeRequest(ip="198.51.100.1")
        first_request.client.host = "203.0.113.10"
        consume(run_chat(self.backend, request=first_request))

        second_request = FakeRequest(ip="198.51.100.2")
        second_request.client.host = "203.0.113.10"
        response = run_chat(self.backend, request=second_request)
        self.assert_public_error(response, 429, "rate_limit_ip")

    def test_real_ip_header_is_used_with_explicit_proxy_trust(self):
        self.backend["CHAT_IP_LIMIT"] = 1
        self.backend["TRUST_PROXY_IP_HEADERS"] = True
        first_request = FakeRequest(ip="198.51.100.1")
        first_request.client.host = "127.0.0.1"
        consume(run_chat(self.backend, request=first_request))
        second_request = FakeRequest(ip="198.51.100.2")
        second_request.client.host = "127.0.0.1"
        response = run_chat(self.backend, request=second_request)
        self.assertIsInstance(response, FakeStreamingResponse)
        consume(response)

    def test_model_resolution_log_has_requested_resolved_and_fallback_reason(self):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            consume(run_chat(self.backend))
        rows = [json.loads(line) for line in output.getvalue().splitlines() if line.startswith("{")]
        resolution = next((row for row in rows if row.get("event") == "model_resolution"), None)
        self.assertIsNotNone(resolution)
        self.assertEqual(resolution["requested_model"], "fake")
        self.assertEqual(resolution["resolved_model"], "fake")
        self.assertIsNone(resolution["fallback_reason"])

    def test_generated_request_id_is_shared_by_log_and_public_error(self):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            response = run_chat(
                self.backend,
                payload(model="unknown"),
                FakeRequest(request_id=""),
            )
        resolution = json.loads(output.getvalue().splitlines()[0])
        self.assertEqual(response.content["request_id"], resolution["request_id"])
        self.assertEqual(response.headers["X-Request-ID"], resolution["request_id"])

    def test_raw_provider_exception_is_redacted_and_has_stable_sse_identity(self):
        def broken_provider(messages, model_key):
            raise RuntimeError("Bearer sk-secret and https://user:pass@internal.invalid")
            yield

        self.backend["call_model_stream"] = broken_provider
        response = run_chat(self.backend)
        raw, events = consume(response)
        error = next(event for event in events if event.get("type") == "error")
        self.assertEqual(error.get("code"), "provider_error")
        self.assertEqual(error.get("request_id"), "req-test-123")
        self.assertEqual(response.headers["X-Request-ID"], "req-test-123")
        self.assertNotIn("sk-secret", raw)
        self.assertNotIn("internal.invalid", raw)
        self.assertNotIn("Bearer", raw)

    def test_valid_sse_usage_history_and_fake_search_are_preserved(self):
        self.backend["gather_context"] = lambda query, session_id: (
            "fake context",
            [{"title": "Fake", "url": "https://example.invalid"}],
            {"intent": "general", "intent_label": "通用", "intent_emoji": "🌐", "panels": []},
        )
        records = []
        self.backend["record_llm_call"] = lambda **kwargs: records.append(kwargs)
        response = run_chat(self.backend, payload(web_search=True))
        raw, events = consume(response)
        self.assertEqual(events[0]["session_id"], "session-a")
        self.assertTrue(any(event.get("type") == "sources" for event in events))
        self.assertTrue(any(event == {"type": "content", "text": "fake answer"} for event in events))
        self.assertIn("data: [DONE]", raw)
        self.assertEqual(records[0]["total_tokens"], 5)
        history = self.backend["sessions"]["session-a"]
        self.assertEqual(history[-1], {"role": "assistant", "content": "fake answer"})
        self.assertEqual(history[-2], {"role": "user", "content": "hello"})
        provider_messages = self.backend["_provider_calls"][0][0]
        self.assertIn("fake context", provider_messages[-1]["content"])
        self.assertNotIn("fake context", json.dumps(history))

    def test_final_citation_flush_uses_real_signature(self):
        raw, events = consume(run_chat(self.backend, payload(message="hello")))
        self.assertFalse(any(event.get("type") == "error" for event in events), raw)
        self.assertIn("fake answer", raw)

    def test_long_citation_candidate_stays_pending_across_chunks(self):
        sources = [{"source_id": "src-valid"}]
        first = "before [src-" + "a" * 90
        visible, pending, cited = self.backend["_scan_citations"](first, sources)
        self.assertEqual(visible, "before ")
        self.assertEqual(pending, "[src-" + "a" * 90)
        self.assertEqual(cited, [])

        visible, pending, cited = self.backend["_scan_citations"](pending + "bbbb]after", sources)
        self.assertEqual(visible, "after")
        self.assertEqual(pending, "")
        self.assertEqual(cited, [])
        final_visible, final_pending, _ = self.backend["_scan_citations"](first + "bbbb]after", sources, final=True)
        self.assertEqual(final_visible, "before after")
        self.assertEqual(final_pending, "")

        ordinary = "ordinary [" + "x" * 100 + " tail"
        visible, pending, _ = self.backend["_scan_citations"](ordinary, sources)
        self.assertEqual(visible, ordinary)
        self.assertEqual(pending, "")

    def test_retry_usage_is_accumulated_in_stats_and_budget(self):
        attempts = []
        backend = None

        def handler(cfg, key, messages, **kwargs):
            attempts.append(True)
            if len(attempts) == 1:
                yield "usage", {"prompt_tokens": 3, "completion_tokens": 2, "total_tokens": 5}
                error = RuntimeError("retry with secret")
                error.response = types.SimpleNamespace(status_code=429)
                raise error
            yield "content", "recovered"
            yield "usage", {"prompt_tokens": 4, "completion_tokens": 3, "total_tokens": 7}

        backend = load_backend(provider_failures=handler)
        records = []
        backend["record_llm_call"] = lambda **kwargs: records.append(kwargs)
        consume(run_chat(backend))
        self.assertEqual(len(attempts), 2)
        self.assertEqual(records[0]["prompt_tokens"], 7)
        self.assertEqual(records[0]["completion_tokens"], 5)
        self.assertEqual(records[0]["total_tokens"], 12)
        self.assertEqual(backend["_token_budget_used"], 12)

    def test_missing_usage_settles_full_reservation(self):
        backend = load_backend()
        captured = []

        def no_usage(messages, model_key):
            captured.append(messages)
            yield "content", "answer without usage"

        backend["call_model_stream"] = no_usage
        response = run_chat(backend)
        consume(response)
        provider_messages = captured[0]
        expected = sum(backend["_estimate_tokens"](message) + 4 for message in provider_messages) + 10
        self.assertEqual(backend["_token_budget_used"], expected)

    def test_closing_before_first_iteration_never_reserves_budget(self):
        backend = load_backend()
        response = run_chat(backend)
        response.content.close()
        self.assertEqual(backend["_token_budget_used"], 0)

    def test_cancel_after_session_id_does_not_reserve_or_store_empty_assistant(self):
        backend = load_backend()
        response = run_chat(backend)
        first = next(response.content)
        self.assertEqual(json.loads(first[6:])["session_id"], "session-a")
        response.content.close()
        self.assertEqual(backend["_token_budget_used"], 0)
        self.assertEqual(backend["_provider_calls"], [])
        self.assertEqual(
            [message["role"] for message in backend["sessions"]["session-a"]],
            ["user"],
        )

    def test_clear_race_uses_pending_messages_and_still_settles_usage(self):
        backend = load_backend()
        records = []
        backend["record_llm_call"] = lambda **kwargs: records.append(kwargs)
        response = run_chat(backend)
        backend["sessions"].pop("session-a")
        try:
            raw, events = consume(response)
        except Exception as exc:
            self.fail(f"clear during streaming escaped: {type(exc).__name__}: {exc}")
        self.assertTrue(any(event == {"type": "content", "text": "fake answer"} for event in events))
        self.assertNotIn("session-a", backend["sessions"])
        self.assertEqual(len(records), 1)
        self.assertEqual(records[0]["total_tokens"], 5)
        self.assertEqual(backend["_token_budget_used"], 5)

    def test_settle_nonpositive_usage_keeps_whole_reservation(self):
        backend = load_backend()
        reservation = backend["_reserve_token_budget"](25)
        backend["_settle_token_budget"](reservation, 0)
        self.assertEqual(backend["_token_budget_used"], 25)

    def test_provider_busy_releases_reservation_without_calling_handler(self):
        handler_calls = []

        def handler(cfg, key, messages, **kwargs):
            handler_calls.append(True)
            yield "content", "must not run"

        backend = load_backend(provider_failures=handler)
        semaphore = threading.BoundedSemaphore(1)
        semaphore.acquire()
        backend["_provider_semaphore"] = semaphore
        self.addCleanup(semaphore.release)
        raw, events = consume(run_chat(backend))
        error = next(event for event in events if event.get("type") == "error")
        self.assertEqual(error["code"], "provider_busy")
        self.assertEqual(handler_calls, [])
        self.assertEqual(backend["_token_budget_used"], 0)
        self.assertEqual(
            [message["role"] for message in backend["sessions"]["session-a"]],
            ["user"],
        )


class ProviderPolicyTest(unittest.TestCase):
    def exercise_provider(self, handler, *, model="fake"):
        backend = load_backend(provider_failures=handler)
        try:
            events = list(backend["call_model_stream"]([{"role": "user", "content": "hi"}], model))
            return backend, events, None
        except Exception as exc:
            return backend, [], exc

    def test_openai_uses_connect_and_read_timeouts(self):
        captured = {}

        class Response:
            def raise_for_status(self):
                return None

            def iter_lines(self):
                return iter([])

            def iter_content(self, chunk_size=8192):
                return iter([])

        def post(*args, **kwargs):
            captured.update(kwargs)
            return Response()

        backend = load_backend()
        backend["requests"] = types.SimpleNamespace(post=post)
        list(backend["_stream_openai"](backend["MODELS"]["fake"], "fake-key", []))
        self.assertEqual(captured.get("timeout"), (2, 5))

    def test_iter_content_preserves_sse_split_across_chunks(self):
        class Response:
            def raise_for_status(self):
                return None

            def iter_content(self, chunk_size=8192):
                yield b'data: {"choices":[{"delta":{"content":"hel'
                yield b'lo"}}]}\n\n'
                yield b'data: {"usage":{"prompt_tokens":1,"completion_tokens":1,"total_tokens":2}}\n\n'
                yield b"data: [DONE]\n\n"

            def close(self):
                return None

        backend = load_backend()
        backend["requests"] = types.SimpleNamespace(post=lambda *args, **kwargs: Response())
        events = list(backend["_stream_openai"](backend["MODELS"]["fake"], "fake-key", []))
        self.assertEqual(events[0], ("content", "hello"))
        self.assertEqual(events[1], ("usage", {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2}))

    def test_provider_response_closes_when_status_rejects_stream(self):
        class Response:
            status_code = 429
            closed = False

            def raise_for_status(self):
                error = RuntimeError("secret upstream response")
                error.response = self
                raise error

            def close(self):
                self.closed = True

        response = Response()
        backend = load_backend()
        backend["requests"] = types.SimpleNamespace(post=lambda *args, **kwargs: response)
        try:
            list(backend["_stream_openai"](backend["MODELS"]["fake"], "fake-key", []))
        except RuntimeError:
            pass
        self.assertTrue(response.closed)

    def test_overall_timeout_is_sanitized(self):
        backend = load_backend()

        class Response:
            def raise_for_status(self):
                return None

            def iter_lines(inner):
                backend["time"].now += 21
                yield b'data: {"choices":[{"delta":{"content":"late"}}]}'

            def iter_content(inner, chunk_size=8192):
                backend["time"].now += 21
                yield b'data: {"choices":[{"delta":{"content":"late"}}]}\n\n'

        backend["requests"] = types.SimpleNamespace(post=lambda *args, **kwargs: Response())
        backend["PROVIDER_OVERALL_TIMEOUT"] = 20
        try:
            list(backend["_stream_openai"](backend["MODELS"]["fake"], "fake-key", [], deadline=backend["time"].monotonic() + 20))
            self.fail("overall timeout did not stop the fake provider")
        except Exception as exc:
            self.assertEqual(getattr(exc, "code", None), "provider_timeout")
            self.assertNotIn("late", str(exc))

    def test_slow_drip_without_newline_stops_at_overall_deadline(self):
        backend = load_backend()

        class SlowResponse:
            def __init__(self):
                self.consumed = 0
                self.closed = False

            def iter_content(self, chunk_size=8192):
                for _ in range(3):
                    self.consumed += 1
                    backend["time"].now += 10
                    yield b'data: {"choices":[]'

            def iter_lines(self):
                buffered = b"".join(self.iter_content())
                if buffered:
                    yield buffered

            def close(self):
                self.closed = True

        response = SlowResponse()
        try:
            list(backend["_iter_provider_lines"](response, backend["time"].monotonic() + 20))
            self.fail("slow drip was not stopped by the overall deadline")
        except Exception as exc:
            self.assertEqual(getattr(exc, "code", None), "provider_timeout")
        self.assertEqual(response.consumed, 2)
        self.assertTrue(response.closed)

    def test_permanently_blocked_next_times_out_and_releases_semaphore(self):
        backend = load_backend(provider_failures=lambda *args, **kwargs: iter(()))
        real_time = __import__("time")
        backend["time"] = real_time
        backend["PROVIDER_OVERALL_TIMEOUT"] = 0.05
        backend["PROVIDER_MAX_ATTEMPTS"] = 1

        class BlockingResponse:
            def __init__(self):
                self.closed = threading.Event()

            def iter_content(self, chunk_size=8192):
                self.closed.wait()
                if False:
                    yield b""

            def close(self):
                self.closed.set()

        response = BlockingResponse()

        def blocking_handler(cfg, key, messages, **kwargs):
            yield from backend["_iter_provider_lines"](response, kwargs["deadline"])

        backend["_PROTOCOL_DISPATCH"] = {"openai": blocking_handler}
        errors = []

        def invoke():
            try:
                list(backend["call_model_stream"]([], "fake"))
            except Exception as exc:
                errors.append(exc)

        caller = threading.Thread(target=invoke, daemon=True)
        started = real_time.monotonic()
        caller.start()
        caller.join(1)
        self.assertFalse(caller.is_alive(), "permanently blocked next outlived the overall deadline")
        self.assertLess(real_time.monotonic() - started, 0.75)
        self.assertEqual(len(errors), 1)
        self.assertEqual(getattr(errors[0], "code", None), "provider_timeout")
        self.assertTrue(response.closed.is_set())

        def released(cfg, key, messages, **kwargs):
            yield "content", "released"

        backend["_PROTOCOL_DISPATCH"] = {"openai": released}
        self.assertEqual(
            list(backend["call_model_stream"]([], "fake")),
            [("content", "released")],
        )

    def test_timeout_shuts_down_raw_socket_when_response_close_cannot_unblock(self):
        backend = load_backend(provider_failures=lambda *args, **kwargs: iter(()))
        real_time = __import__("time")
        backend["time"] = real_time
        backend["PROVIDER_OVERALL_TIMEOUT"] = 0.05
        backend["PROVIDER_MAX_ATTEMPTS"] = 1
        release_reader = threading.Event()
        reader_stopped = threading.Event()
        reader_alive = threading.Event()
        self.addCleanup(release_reader.set)

        class RawSocket:
            shutdown_called = False
            close_called = False

            def shutdown(self, how):
                self.shutdown_called = how == backend["socket"].SHUT_RDWR
                release_reader.set()

            def close(self):
                self.close_called = True

        raw_socket = RawSocket()

        class BlockingResponse:
            close_called = False

            def __init__(self):
                self.raw = types.SimpleNamespace(
                    _fp=types.SimpleNamespace(fp=types.SimpleNamespace(_sock=raw_socket)),
                )

            def iter_content(self, chunk_size=8192):
                reader_alive.set()
                try:
                    release_reader.wait()
                    if False:
                        yield b""
                finally:
                    reader_alive.clear()
                    reader_stopped.set()

            def close(self):
                self.close_called = True

        response = BlockingResponse()

        def blocking_handler(cfg, key, messages, **kwargs):
            yield from backend["_iter_provider_lines"](response, kwargs["deadline"])

        backend["_PROTOCOL_DISPATCH"] = {"openai": blocking_handler}
        errors = []

        def invoke():
            try:
                list(backend["call_model_stream"]([], "fake"))
            except Exception as exc:
                errors.append(exc)

        caller = threading.Thread(target=invoke, daemon=True)
        caller.start()
        caller.join(1)
        self.assertFalse(caller.is_alive())
        self.assertEqual(len(errors), 1)
        self.assertEqual(getattr(errors[0], "code", None), "provider_timeout")
        self.assertTrue(response.close_called)
        self.assertTrue(reader_stopped.wait(0.5))
        self.assertFalse(reader_alive.is_set())
        self.assertTrue(raw_socket.shutdown_called)
        self.assertTrue(raw_socket.close_called)

        def released(cfg, key, messages, **kwargs):
            yield "content", "released"

        backend["_PROTOCOL_DISPATCH"] = {"openai": released}
        self.assertEqual(list(backend["call_model_stream"]([], "fake")), [("content", "released")])

    def test_429_and_selected_5xx_retry_with_bounded_backoff(self):
        for status in (429, 500, 502, 503, 504):
            attempts = []

            def handler(cfg, key, messages, **kwargs):
                attempts.append(status)
                if len(attempts) == 1:
                    error = RuntimeError("upstream secret")
                    error.response = types.SimpleNamespace(status_code=status)
                    raise error
                yield "content", "recovered"

            with self.subTest(status=status):
                backend, events, error = self.exercise_provider(handler)
                if error:
                    self.fail(f"status {status} was not retried: {error}")
                self.assertEqual(len(attempts), 2)
                self.assertEqual(events, [("content", "recovered")])
                self.assertEqual(backend["time"].sleeps, [0.25])

    def test_nonretryable_501_and_retry_limit_are_bounded(self):
        for status, expected_attempts in ((501, 1), (429, 2)):
            attempts = []

            def handler(cfg, key, messages, **kwargs):
                attempts.append(status)
                error = RuntimeError("upstream secret")
                error.response = types.SimpleNamespace(status_code=status)
                raise error
                yield

            with self.subTest(status=status):
                backend, events, error = self.exercise_provider(handler)
                self.assertEqual(len(attempts), expected_attempts)
                self.assertEqual(len(backend["time"].sleeps), expected_attempts - 1)
                self.assertIsNotNone(error)
                self.assertNotIn("upstream secret", str(error))

    def test_no_retry_after_response_body_has_started(self):
        attempts = []

        def handler(cfg, key, messages, **kwargs):
            attempts.append(True)
            yield "content", "partial"
            error = RuntimeError("upstream secret")
            error.response = types.SimpleNamespace(status_code=429)
            raise error

        backend = load_backend(provider_failures=handler)
        events = []
        try:
            for event in backend["call_model_stream"]([], "fake"):
                events.append(event)
            self.fail("post-body provider failure must surface")
        except Exception as exc:
            self.assertEqual(getattr(exc, "code", None), "provider_rate_limited")
        self.assertEqual(events, [("content", "partial")])
        self.assertEqual(len(attempts), 1)
        self.assertEqual(backend["time"].sleeps, [])

    def test_unknown_model_is_rejected_by_provider_boundary(self):
        backend, events, error = self.exercise_provider(lambda *args, **kwargs: iter([]), model="unknown")
        self.assertEqual(getattr(error, "code", None), "unknown_model")
        self.assertEqual(events, [])

    def test_provider_concurrency_limit_rejects_second_caller(self):
        entered = threading.Event()
        release = threading.Event()

        def handler(cfg, key, messages, **kwargs):
            entered.set()
            release.wait(2)
            yield "content", "done"

        backend = load_backend(provider_failures=handler)
        backend["_provider_semaphore"] = threading.BoundedSemaphore(1)
        first_result = []
        first = threading.Thread(target=lambda: first_result.append(list(backend["call_model_stream"]([], "fake"))))
        first.start()
        self.assertTrue(entered.wait(1))
        second_result = []

        def second_call():
            try:
                list(backend["call_model_stream"]([], "fake"))
            except Exception as exc:
                second_result.append(exc)

        second = threading.Thread(target=second_call)
        second.start()
        second.join(1)
        release.set()
        first.join(2)
        self.assertFalse(first.is_alive())
        self.assertFalse(second.is_alive())
        self.assertEqual(len(second_result), 1)
        self.assertEqual(getattr(second_result[0], "code", None), "provider_busy")
        self.assertEqual(first_result, [[("content", "done")]])


if __name__ == "__main__":
    unittest.main(verbosity=2)
