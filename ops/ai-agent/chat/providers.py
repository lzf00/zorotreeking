"""Model configuration, protocol adapters, retries, and stream timeouts."""
import json
import os
import queue
import socket
import threading
import time
from typing import Any, Dict, List, Optional, Tuple, Union

try:
    import requests
except ImportError:  # The AST regression host injects its fake transport.
    requests = None

API_KEY = os.getenv("ARK_API_KEY", "")
DEFAULT_MODEL_TEMPERATURE = 0.6
DEFAULT_MODEL_MAX_TOKENS = 8192
PROVIDER_CONNECT_TIMEOUT = float(os.getenv("PROVIDER_CONNECT_TIMEOUT", "5"))
PROVIDER_READ_TIMEOUT = float(os.getenv("PROVIDER_READ_TIMEOUT", "45"))
PROVIDER_OVERALL_TIMEOUT = float(os.getenv("PROVIDER_OVERALL_TIMEOUT", "90"))
PROVIDER_MAX_ATTEMPTS = int(os.getenv("PROVIDER_MAX_ATTEMPTS", "2"))
PROVIDER_RETRY_BACKOFF = float(os.getenv("PROVIDER_RETRY_BACKOFF", "0.5"))
PROVIDER_MAX_CONCURRENCY = int(os.getenv("PROVIDER_MAX_CONCURRENCY", "4"))
_provider_semaphore = threading.BoundedSemaphore(PROVIDER_MAX_CONCURRENCY)

MODELS_YAML_PATH = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "models.yaml"
)
MODELS: Dict[str, Dict[str, Any]] = {}
DEFAULT_MODEL = ""

class ProviderError(RuntimeError):
    """Stable, deliberately sanitized error crossing the provider boundary."""

    PUBLIC_MESSAGES = {
        "unknown_model": "The requested model is not supported",
        "model_disabled": "The requested model is disabled",
        "provider_timeout": "The model provider timed out",
        "provider_rate_limited": "The model provider is rate limited",
        "provider_unavailable": "The model provider is temporarily unavailable",
        "provider_busy": "The model service is busy",
        "provider_error": "The model provider request failed",
        "daily_token_budget": "The daily model token budget is exhausted",
    }

    def __init__(self, code: str, retry_after: Optional[int] = None):
        self.code = code if code in self.PUBLIC_MESSAGES else "provider_error"
        self.retry_after = retry_after
        super().__init__(self.PUBLIC_MESSAGES[self.code])

def _load_models_config() -> Tuple[Dict[str, Dict[str, Any]], str]:
    import yaml  # 延迟导入，未安装时给出明确报错
    if not os.path.exists(MODELS_YAML_PATH):
        raise RuntimeError(f"models.yaml not found: {MODELS_YAML_PATH}")
    with open(MODELS_YAML_PATH, "r", encoding="utf-8") as f:
        raw = yaml.safe_load(f) or {}
    models_cfg: Dict[str, Dict[str, Any]] = raw.get("models") or {}
    for key, cfg in models_cfg.items():
        cfg.setdefault("protocol", "openai")
        cfg.setdefault("supports_reasoning", False)
        cfg.setdefault("supports_image", False)
        cfg.setdefault("temperature", DEFAULT_MODEL_TEMPERATURE)
        cfg.setdefault("max_tokens", DEFAULT_MODEL_MAX_TOKENS)
        cfg.setdefault("price_input", 0.0)
        cfg.setdefault("price_output", 0.0)
        # url_env 覆盖：让本地服务等场景的端点可由环境变量动态指定
        url_env = cfg.get("url_env")
        if url_env:
            override = os.getenv(url_env)
            if override:
                cfg["url"] = override
    default = raw.get("default") or (next(iter(models_cfg)) if models_cfg else "")
    if default and default not in models_cfg:
        raise RuntimeError(f"default model '{default}' missing in models.yaml")
    return models_cfg, default

def compute_cost_cny(model_key: str, prompt_tokens: int, completion_tokens: int) -> float:
    cfg = MODELS.get(model_key) or {}
    pi = float(cfg.get("price_input") or 0.0)
    po = float(cfg.get("price_output") or 0.0)
    return (prompt_tokens or 0) / 1_000_000 * pi + (completion_tokens or 0) / 1_000_000 * po

def _resolve_requested_model(requested: str) -> Tuple[Optional[str], Optional[str]]:
    if requested not in MODELS:
        return None, "unknown_model"
    if not _model_has_api_key(MODELS[requested]):
        return None, "model_disabled"
    return requested, None

def _log_model_resolution(
    requested: str,
    resolved: Optional[str],
    fallback_reason: Optional[str],
    request_id: str,
    rejected_reason: Optional[str] = None,
) -> None:
    print(json.dumps({
        "event": "model_resolution",
        "request_id": request_id,
        "requested_model": (requested or "")[:128],
        "resolved_model": resolved,
        "fallback_reason": fallback_reason,
        "rejected_reason": rejected_reason,
    }, ensure_ascii=False, sort_keys=True))

def _split_system(messages: List[dict]) -> Tuple[str, List[dict]]:
    """从 OpenAI 风格消息列表里抽出 system prompt，剩下的返回。"""
    system_parts: List[str] = []
    rest: List[dict] = []
    for m in messages:
        if m.get("role") == "system":
            c = m.get("content", "")
            if isinstance(c, str):
                system_parts.append(c)
            elif isinstance(c, list):
                system_parts.extend(p.get("text", "") for p in c if p.get("type") == "text")
        else:
            rest.append(m)
    return "\n\n".join(s for s in system_parts if s), rest

def _data_url_to_parts(url: str) -> Tuple[str, str]:
    """data:image/png;base64,xxx → (mime, base64_payload)。"""
    if not url.startswith("data:"):
        return "image/jpeg", ""
    head, _, payload = url.partition(",")
    mime = head[5:].split(";")[0] or "image/jpeg"
    return mime, payload

def _check_provider_deadline(deadline: Optional[float]) -> None:
    if deadline is not None and time.monotonic() >= deadline:
        raise ProviderError("provider_timeout")

def _provider_timeouts(deadline: Optional[float]) -> Tuple[float, float]:
    _check_provider_deadline(deadline)
    remaining = PROVIDER_OVERALL_TIMEOUT if deadline is None else max(0.001, deadline - time.monotonic())
    return (
        min(PROVIDER_CONNECT_TIMEOUT, remaining),
        min(PROVIDER_READ_TIMEOUT, remaining),
    )

def _provider_post(
    url: str,
    *,
    headers: Dict[str, str],
    json_body: Dict[str, Any],
    deadline: Optional[float],
):
    response = requests.post(
        url,
        headers=headers,
        json=json_body,
        stream=True,
        timeout=_provider_timeouts(deadline),
    )
    try:
        response.raise_for_status()
        return response
    except Exception:
        close = getattr(response, "close", None)
        if close:
            close()
        raise

def _shutdown_provider_socket(response: Any) -> None:
    """Interrupt a blocked raw read when Response.close() alone is insufficient."""
    raw = getattr(response, "raw", None)
    fp = getattr(raw, "_fp", None)
    socket_io = getattr(fp, "fp", None)
    candidates = (
        getattr(socket_io, "_sock", None),
        getattr(raw, "_sock", None),
        getattr(raw, "socket", None),
        socket_io,
        raw,
        fp,
    )
    seen = set()
    for candidate in candidates:
        if candidate is None or id(candidate) in seen:
            continue
        seen.add(id(candidate))
        shutdown = getattr(candidate, "shutdown", None)
        if not callable(shutdown):
            continue
        try:
            shutdown(socket.SHUT_RDWR)
        except Exception:
            pass
        close = getattr(candidate, "close", None)
        if callable(close):
            try:
                close()
            except Exception:
                pass
        return

def _next_provider_chunk(iterator: Any, deadline: Optional[float]) -> Tuple[bool, Any]:
    """Bound one blocking next(); never join a thread that outlives the deadline."""
    deadline = deadline if deadline is not None else time.monotonic() + PROVIDER_OVERALL_TIMEOUT
    _check_provider_deadline(deadline)
    result_queue = queue.Queue(maxsize=1)

    def read_next():
        try:
            result_queue.put(("chunk", next(iterator)))
        except StopIteration:
            result_queue.put(("done", None))
        except Exception as exc:
            result_queue.put(("error", exc))

    # Per-read queues provide backpressure without leaving an idle reader thread.
    threading.Thread(target=read_next, daemon=True).start()
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise ProviderError("provider_timeout")
    try:
        kind, value = result_queue.get(timeout=remaining)
    except queue.Empty:
        raise ProviderError("provider_timeout") from None
    if kind == "error":
        raise value
    return kind == "chunk", value

def _iter_provider_lines(response, deadline: Optional[float]):
    buffered = bytearray()
    try:
        iterator = response.iter_content(chunk_size=8192)
        while True:
            _check_provider_deadline(deadline)
            has_chunk, chunk = _next_provider_chunk(iterator, deadline)
            if not has_chunk:
                break
            if not chunk:
                continue
            buffered.extend(chunk)
            # Do not wait for a newline: a slow drip is still bounded overall.
            _check_provider_deadline(deadline)
            while True:
                newline = buffered.find(b"\n")
                if newline < 0:
                    break
                line = bytes(buffered[:newline]).rstrip(b"\r")
                del buffered[:newline + 1]
                yield line
        _check_provider_deadline(deadline)
        if buffered:
            yield bytes(buffered).rstrip(b"\r")
    except ProviderError as exc:
        if exc.code == "provider_timeout":
            _shutdown_provider_socket(response)
        raise
    finally:
        close = getattr(response, "close", None)
        if close:
            close()

def _public_provider_error(exc: Exception) -> ProviderError:
    if isinstance(exc, ProviderError):
        return exc
    class_name = exc.__class__.__name__.lower()
    if "timeout" in class_name:
        return ProviderError("provider_timeout")
    response = getattr(exc, "response", None)
    try:
        status = int(getattr(response, "status_code", 0) or 0)
    except (TypeError, ValueError):
        status = 0
    if status == 429:
        return ProviderError("provider_rate_limited")
    if status in {500, 502, 503, 504}:
        return ProviderError("provider_unavailable")
    return ProviderError("provider_error")

def _retryable_provider_error(exc: Exception) -> bool:
    public = _public_provider_error(exc)
    if public.code == "provider_timeout":
        return True
    response = getattr(exc, "response", None)
    return getattr(response, "status_code", None) in {429, 500, 502, 503, 504}

def _retry_delay(attempt: int, exc: Exception) -> float:
    delay = min(5.0, PROVIDER_RETRY_BACKOFF * (2 ** max(0, attempt - 1)))
    response = getattr(exc, "response", None)
    retry_after = getattr(response, "headers", {}).get("Retry-After", "")
    try:
        delay = max(delay, min(5.0, float(retry_after)))
    except (TypeError, ValueError):
        pass
    return delay

def _stream_openai(
    cfg: Dict[str, Any],
    api_key: str,
    messages: List[dict],
    deadline: Optional[float] = None,
):
    deadline = deadline if deadline is not None else time.monotonic() + PROVIDER_OVERALL_TIMEOUT
    headers = {"Content-Type": "application/json"}
    if not cfg.get("no_auth"):
        headers["Authorization"] = f"Bearer {api_key}"
    resp = _provider_post(
        cfg["url"],
        headers=headers,
        json_body={
            "model": cfg["model"],
            "messages": messages,
            "temperature": cfg.get("temperature", DEFAULT_MODEL_TEMPERATURE),
            "max_tokens": cfg.get("max_tokens", DEFAULT_MODEL_MAX_TOKENS),
            "stream": True,
            "stream_options": {"include_usage": True},
        },
        deadline=deadline,
    )
    resp.raise_for_status()
    for line in _iter_provider_lines(resp, deadline):
        if not line:
            continue
        text = line.decode("utf-8")
        if not text.startswith("data: "):
            continue
        data_str = text[6:]
        if data_str.strip() == "[DONE]":
            break
        try:
            chunk = json.loads(data_str)
            usage = chunk.get("usage")
            if usage:
                yield ("usage", usage)
            choices = chunk.get("choices") or []
            if choices:
                delta = choices[0].get("delta", {}) or {}
                reasoning = delta.get("reasoning_content", "")
                content = delta.get("content", "")
                if reasoning:
                    yield ("reasoning", reasoning)
                if content:
                    yield ("content", content)
        except (json.JSONDecodeError, KeyError, IndexError):
            continue

def _openai_content_to_anthropic(content: Union[str, List[Dict[str, Any]]]) -> List[Dict[str, Any]]:
    if isinstance(content, str):
        return [{"type": "text", "text": content}] if content else []
    out: List[Dict[str, Any]] = []
    for part in content or []:
        t = part.get("type")
        if t == "text":
            out.append({"type": "text", "text": part.get("text", "")})
        elif t == "image_url":
            url = (part.get("image_url") or {}).get("url", "")
            mime, payload = _data_url_to_parts(url)
            out.append({
                "type": "image",
                "source": {"type": "base64", "media_type": mime, "data": payload},
            })
    return out

def _stream_anthropic(
    cfg: Dict[str, Any],
    api_key: str,
    messages: List[dict],
    deadline: Optional[float] = None,
):
    deadline = deadline if deadline is not None else time.monotonic() + PROVIDER_OVERALL_TIMEOUT
    system, rest = _split_system(messages)
    anthro_messages = [
        {"role": m["role"], "content": _openai_content_to_anthropic(m.get("content", ""))}
        for m in rest
    ]
    body: Dict[str, Any] = {
        "model": cfg["model"],
        "messages": anthro_messages,
        "max_tokens": cfg.get("max_tokens", DEFAULT_MODEL_MAX_TOKENS),
        "temperature": cfg.get("temperature", DEFAULT_MODEL_TEMPERATURE),
        "stream": True,
    }
    if system:
        body["system"] = system
    if cfg.get("supports_reasoning"):
        body["thinking"] = {"type": "enabled", "budget_tokens": 4096}
        # Claude 启用 thinking 时 temperature 必须为 1
        body["temperature"] = 1.0
    resp = _provider_post(
        cfg["url"],
        headers={
            "x-api-key": api_key,
            "anthropic-version": "2023-06-01",
            "Content-Type": "application/json",
        },
        json_body=body,
        deadline=deadline,
    )
    resp.raise_for_status()
    prompt_tokens = 0
    completion_tokens = 0
    for line in _iter_provider_lines(resp, deadline):
        if not line:
            continue
        text = line.decode("utf-8")
        if not text.startswith("data: "):
            continue
        data_str = text[6:]
        if not data_str or data_str.strip() == "[DONE]":
            continue
        try:
            chunk = json.loads(data_str)
        except json.JSONDecodeError:
            continue
        etype = chunk.get("type")
        if etype == "message_start":
            usage = (chunk.get("message") or {}).get("usage") or {}
            prompt_tokens = usage.get("input_tokens", 0) or 0
        elif etype == "content_block_delta":
            delta = chunk.get("delta") or {}
            dtype = delta.get("type")
            if dtype == "thinking_delta":
                yield ("reasoning", delta.get("thinking", ""))
            elif dtype == "text_delta":
                yield ("content", delta.get("text", ""))
        elif etype == "message_delta":
            usage = chunk.get("usage") or {}
            completion_tokens = usage.get("output_tokens", completion_tokens) or completion_tokens
        elif etype == "message_stop":
            yield ("usage", {
                "prompt_tokens": prompt_tokens,
                "completion_tokens": completion_tokens,
                "total_tokens": prompt_tokens + completion_tokens,
            })
            break

def _openai_content_to_gemini(content: Union[str, List[Dict[str, Any]]]) -> List[Dict[str, Any]]:
    if isinstance(content, str):
        return [{"text": content}] if content else []
    out: List[Dict[str, Any]] = []
    for part in content or []:
        t = part.get("type")
        if t == "text":
            out.append({"text": part.get("text", "")})
        elif t == "image_url":
            url = (part.get("image_url") or {}).get("url", "")
            mime, payload = _data_url_to_parts(url)
            out.append({"inlineData": {"mimeType": mime, "data": payload}})
    return out

def _stream_gemini(
    cfg: Dict[str, Any],
    api_key: str,
    messages: List[dict],
    deadline: Optional[float] = None,
):
    deadline = deadline if deadline is not None else time.monotonic() + PROVIDER_OVERALL_TIMEOUT
    system, rest = _split_system(messages)
    contents = [
        {
            "role": "model" if m["role"] == "assistant" else "user",
            "parts": _openai_content_to_gemini(m.get("content", "")),
        }
        for m in rest
    ]
    body: Dict[str, Any] = {
        "contents": contents,
        "generationConfig": {
            "temperature": cfg.get("temperature", DEFAULT_MODEL_TEMPERATURE),
            "maxOutputTokens": cfg.get("max_tokens", DEFAULT_MODEL_MAX_TOKENS),
        },
    }
    if system:
        body["systemInstruction"] = {"parts": [{"text": system}]}
    if cfg.get("supports_reasoning"):
        body["generationConfig"]["thinkingConfig"] = {"includeThoughts": True}
    url = cfg["url"].replace("{model}", cfg["model"])
    resp = _provider_post(
        url,
        headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
        json_body=body,
        deadline=deadline,
    )
    resp.raise_for_status()
    final_usage: Dict[str, int] = {}
    for line in _iter_provider_lines(resp, deadline):
        if not line:
            continue
        text = line.decode("utf-8")
        if not text.startswith("data: "):
            continue
        data_str = text[6:]
        if not data_str or data_str.strip() == "[DONE]":
            continue
        try:
            chunk = json.loads(data_str)
        except json.JSONDecodeError:
            continue
        for cand in chunk.get("candidates") or []:
            for part in ((cand.get("content") or {}).get("parts") or []):
                txt = part.get("text", "")
                if not txt:
                    continue
                if part.get("thought"):
                    yield ("reasoning", txt)
                else:
                    yield ("content", txt)
        usage = chunk.get("usageMetadata") or {}
        if usage:
            final_usage = {
                "prompt_tokens": usage.get("promptTokenCount", 0) or 0,
                "completion_tokens": usage.get("candidatesTokenCount", 0) or 0,
                "total_tokens": usage.get("totalTokenCount", 0) or 0,
            }
    if final_usage:
        yield ("usage", final_usage)

_PROTOCOL_DISPATCH = {
    "openai": _stream_openai,
    "anthropic": _stream_anthropic,
    "gemini": _stream_gemini,
}

def call_model_stream(messages: List[dict], model_key: str):
    """流式调用指定模型，逐 token 返回 (chunk_type, payload) 元组。
    chunk_type 取值 'reasoning' / 'content' / 'usage'（payload 为 dict）。"""
    if model_key not in MODELS:
        raise ProviderError("unknown_model")
    cfg = MODELS[model_key]
    if not _model_has_api_key(cfg):
        raise ProviderError("model_disabled")
    api_key = os.getenv(cfg["api_key_env"], "") if cfg.get("api_key_env") else API_KEY
    if not api_key and not cfg.get("no_auth"):
        raise ProviderError("model_disabled")
    protocol = cfg.get("protocol", "openai")
    handler = _PROTOCOL_DISPATCH.get(protocol)
    if not handler:
        raise ProviderError("provider_error")

    if not _provider_semaphore.acquire(blocking=False):
        raise ProviderError("provider_busy", retry_after=1)
    deadline = time.monotonic() + PROVIDER_OVERALL_TIMEOUT
    body_started = False
    try:
        for attempt in range(1, PROVIDER_MAX_ATTEMPTS + 1):
            try:
                for chunk_type, payload in handler(cfg, api_key, messages, deadline=deadline):
                    if chunk_type in {"content", "reasoning"}:
                        body_started = True
                    yield chunk_type, payload
                return
            except Exception as exc:
                public = _public_provider_error(exc)
                if (
                    body_started
                    or attempt >= PROVIDER_MAX_ATTEMPTS
                    or not _retryable_provider_error(exc)
                ):
                    raise public from None
                delay = _retry_delay(attempt, exc)
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise ProviderError("provider_timeout") from None
                time.sleep(min(delay, remaining))
    finally:
        _provider_semaphore.release()

def _model_has_api_key(cfg: Dict[str, Any]) -> bool:
    """判定模型是否可用：
    - 优先看 enabled_env（布尔环境变量，例如本地服务用 YINGJI_ENABLED）
    - 否则看 api_key_env 对应的 key；未指定 api_key_env 则回退 ARK_API_KEY
    - no_auth=true 的模型即使没 key 也算可用
    """
    enabled_env = cfg.get("enabled_env")
    if enabled_env:
        return (os.getenv(enabled_env, "") or "").strip().lower() in {"1", "true", "yes", "on"}
    if cfg.get("no_auth"):
        return True
    env = cfg.get("api_key_env")
    return bool(os.getenv(env) if env else API_KEY)
