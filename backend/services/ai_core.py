"""Core AI and design generation services for the AI Agent backend."""

import asyncio
from collections import OrderedDict
import hashlib
import html
import logging
import os
import re
import threading
from typing import Optional, Tuple
from urllib.parse import quote

from dotenv import load_dotenv
from google import genai

load_dotenv()

logger = logging.getLogger(__name__)

DEFAULT_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
FALLBACK_MODEL = os.getenv("GEMINI_FALLBACK_MODEL", "gemini-4-hydrogen")
MAX_CACHED_ITEMS = 500
PLACEHOLDER_KEYS = {"your_gemini_api_key_here", "your_api_key_here", ""}
CLIENT_HTTP_OPTIONS = {"retry_options": {"attempts": 2}, "timeout": 12000}

SYSTEM_INSTRUCTION = (
    "You are the AI Agent, a helpful, friendly, and concise assistant. "
    "Your primary goal is to help users with design, creative, and productivity tasks. "
    "Keep responses clear and actionable."
)

_DESIGN_TOPIC_PATTERN = re.compile(
    r"\b(?:design|create|make|generate)\s+(?:(?:an|a|the)\s+)?(.+)",
    re.IGNORECASE,
)

_lock = threading.Lock()
_session_interactions: OrderedDict[str, str] = OrderedDict()
_design_topics: OrderedDict[str, str] = OrderedDict()
_cached_api_key: Optional[str] = None
_client: Optional[genai.Client] = None


def _resolve_server_api_key() -> Optional[str]:
    for env_name in ("GEMINI_API_KEY", "GOOGLE_API_KEY"):
        candidate = os.getenv(env_name, "").strip()
        if candidate and candidate not in PLACEHOLDER_KEYS:
            return candidate
    return None


def get_gemini_client() -> Optional[genai.Client]:
    """Initialize and return the Gemini API client if a server API key is configured."""
    global _client, _cached_api_key
    api_key = _resolve_server_api_key()
    if not api_key:
        return None

    with _lock:
        if _client is not None and _cached_api_key == api_key:
            return _client
        try:
            _client = genai.Client(api_key=api_key, http_options=CLIENT_HTTP_OPTIONS)
            _cached_api_key = api_key
        except Exception as exc:
            logger.error("Failed to initialize Gemini client: %s", exc)
            _client = None
            _cached_api_key = None
        return _client


def _build_missing_key_message() -> str:
    if os.getenv("VERCEL"):
        return (
            "The server GEMINI_API_KEY is not configured yet. "
            "Add GEMINI_API_KEY in Vercel Project Settings -> Environment Variables and redeploy, "
            "or click 'API Key' in the header to enter your own Gemini API key for this session."
        )
    return (
        "The Gemini API key is not configured yet. "
        "Set GEMINI_API_KEY in backend/.env to enable live AI responses, "
        "or click 'API Key' in the header to use a key for this session."
    )


def _set_bounded(cache: OrderedDict[str, str], key: str, value: str) -> None:
    cache[key] = value
    cache.move_to_end(key)
    while len(cache) > MAX_CACHED_ITEMS:
        cache.popitem(last=False)


def clear_session(session_id: str) -> None:
    """Clear stored interaction state for a given session ID."""
    with _lock:
        _session_interactions.pop(session_id, None)


def extract_design_topic(prompt: str) -> str:
    """Extract a clean human-readable topic from a design prompt."""
    cleaned = " ".join(prompt.strip().split())
    match = _DESIGN_TOPIC_PATTERN.search(cleaned)
    if match:
        topic = match.group(1).strip(" .!?\"'")
        if topic:
            return topic[:80]
    return cleaned[:80] if cleaned else "creative graphic"


def render_design_svg(design_id: str, topic: Optional[str] = None) -> str:
    """Render a deterministic SVG preview graphic for a generated design."""
    with _lock:
        resolved_topic = topic or _design_topics.get(design_id, "AI Design Concept")

    seed = int(design_id[:6], 16) if len(design_id) >= 6 else 0x4F46E5
    hue_primary = seed % 360
    hue_secondary = (hue_primary + 42) % 360
    safe_topic = html.escape(resolved_topic)
    safe_id = html.escape(design_id)

    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500" viewBox="0 0 800 500" role="img" '
        f'aria-label="Design preview for {safe_topic}">'
        "<defs>"
        f'<linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">'
        f'<stop offset="0%" stop-color="#070b18" />'
        f'<stop offset="55%" stop-color="hsl({hue_primary}, 72%, 20%)" />'
        f'<stop offset="100%" stop-color="hsl({hue_secondary}, 78%, 34%)" />'
        "</linearGradient>"
        f'<linearGradient id="cubeTop" x1="0%" y1="0%" x2="100%" y2="100%">'
        f'<stop offset="0%" stop-color="hsl({hue_primary}, 95%, 72%)" />'
        f'<stop offset="100%" stop-color="hsl({hue_secondary}, 90%, 60%)" />'
        "</linearGradient>"
        f'<linearGradient id="cubeLeft" x1="0%" y1="0%" x2="0%" y2="100%">'
        f'<stop offset="0%" stop-color="hsl({hue_primary}, 85%, 52%)" />'
        f'<stop offset="100%" stop-color="hsl({hue_primary}, 75%, 28%)" />'
        "</linearGradient>"
        f'<linearGradient id="cubeRight" x1="0%" y1="0%" x2="0%" y2="100%">'
        f'<stop offset="0%" stop-color="hsl({hue_secondary}, 85%, 45%)" />'
        f'<stop offset="100%" stop-color="hsl({hue_secondary}, 75%, 22%)" />'
        "</linearGradient>"
        "</defs>"
        '<rect width="800" height="500" rx="24" fill="url(#bg)" />'
        '<g opacity="0.14" stroke="#67e8f9" stroke-width="1">'
        '<line x1="0" y1="380" x2="800" y2="380" />'
        '<line x1="0" y1="425" x2="800" y2="425" />'
        '<line x1="0" y1="465" x2="800" y2="465" />'
        '<line x1="160" y1="340" x2="40" y2="500" />'
        '<line x1="320" y1="340" x2="260" y2="500" />'
        '<line x1="480" y1="340" x2="540" y2="500" />'
        '<line x1="640" y1="340" x2="760" y2="500" />'
        "</g>"
        f'<circle cx="640" cy="235" r="135" fill="hsla({hue_secondary}, 90%, 65%, 0.14)" />'
        f'<ellipse cx="640" cy="235" rx="145" ry="44" transform="rotate(-18 640 235)" '
        f'fill="none" stroke="hsla({hue_primary}, 95%, 72%, 0.5)" stroke-width="2" />'
        '<g transform="translate(640, 235)">'
        '<polygon points="0,-78 68,-39 0,0 -68,-39" fill="url(#cubeTop)" />'
        '<polygon points="-68,-39 0,0 0,78 -68,39" fill="url(#cubeLeft)" />'
        '<polygon points="68,-39 0,0 0,78 68,39" fill="url(#cubeRight)" />'
        "</g>"
        '<rect x="52" y="58" width="176" height="34" rx="17" fill="rgba(255,255,255,0.12)" '
        'stroke="rgba(255,255,255,0.2)" />'
        '<text x="140" y="80" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" '
        'font-size="12" font-weight="700" fill="#67e8f9" letter-spacing="1.4">3D DESIGN CONCEPT</text>'
        '<text x="52" y="218" font-family="system-ui, -apple-system, sans-serif" '
        'font-size="34" font-weight="700" fill="#FFFFFF">'
        f"{safe_topic}</text>"
        '<text x="52" y="264" font-family="system-ui, -apple-system, sans-serif" '
        'font-size="17" fill="rgba(226,232,240,0.85)">Isometric Holo Studio Render • Vector SVG</text>'
        '<rect x="52" y="330" width="214" height="50" rx="12" fill="rgba(15,23,42,0.7)" '
        'stroke="rgba(103,232,249,0.35)" />'
        '<text x="72" y="361" font-family="monospace" font-size="15" fill="#e0f2fe">'
        f"ID: {safe_id}</text>"
        "</svg>"
    )


async def handle_design_tool(
    prompt: str,
    base_url: str = "",
    route_prefix: str = "",
) -> Tuple[str, Optional[str]]:
    """Generate a design preview asset and return a descriptive message and SVG URL."""
    logger.info("Generating design preview for prompt: %r", prompt)

    design_topic = extract_design_topic(prompt)
    design_id = hashlib.md5(prompt.strip().lower().encode("utf-8")).hexdigest()[:12]

    with _lock:
        _set_bounded(_design_topics, design_id, design_topic)

    encoded_topic = quote(design_topic, safe="")
    prefix = base_url.rstrip("/")
    clean_route_prefix = f"/{route_prefix.strip('/')}" if route_prefix.strip("/") else ""
    path = f"{clean_route_prefix}/designs/{design_id}.svg?topic={encoded_topic}"
    design_url = f"{prefix}{path}" if prefix else path

    response_message = (
        f"Design complete! I've created a concept preview for '{design_topic}'. "
        "You can inspect the preview below or open the full SVG asset."
    )
    return response_message, design_url


def _is_transient_overload(exc: Exception) -> bool:
    text = str(exc).lower()
    return any(
        marker in text
        for marker in ("503", "service_unavailable", "high demand", "429", "timed out", "timeout")
    )


def _create_interaction_sync(
    active_client: genai.Client,
    user_input: str,
    previous_interaction_id: Optional[str],
    model_name: str = DEFAULT_MODEL,
) -> Tuple[Optional[str], Optional[str]]:
    kwargs = {
        "model": model_name,
        "input": user_input,
        "system_instruction": SYSTEM_INSTRUCTION,
        "timeout": 15.0,
    }
    if previous_interaction_id:
        kwargs["previous_interaction_id"] = previous_interaction_id

    interaction = active_client.interactions.create(**kwargs)
    return getattr(interaction, "output_text", None), getattr(interaction, "id", None)


def _resolve_active_client(api_key: Optional[str]) -> Tuple[Optional[genai.Client], Optional[str]]:
    override_key = api_key.strip() if api_key else ""
    if not override_key:
        active_client = get_gemini_client()
        if active_client is None:
            return None, _build_missing_key_message()
        return active_client, None

    try:
        return genai.Client(api_key=override_key, http_options=CLIENT_HTTP_OPTIONS), None
    except Exception as exc:
        logger.error("Failed to initialize Gemini client with session key: %s", exc)
        return None, "The provided Gemini API key is invalid. Please check it and try again."


def _candidate_models() -> Tuple[str, ...]:
    if FALLBACK_MODEL and FALLBACK_MODEL != DEFAULT_MODEL:
        return (DEFAULT_MODEL, FALLBACK_MODEL)
    return (DEFAULT_MODEL,)


def _format_gemini_error(exc: Optional[Exception]) -> str:
    err_text = str(exc).lower() if exc else ""
    if "api_key_invalid" in err_text or "api key not valid" in err_text or "401" in err_text:
        return "The Gemini API key was rejected by Google Gemini. Please verify your key and try again."
    return "I'm having trouble connecting to the AI service right now. Please try again later."


async def handle_llm_query(
    user_input: str,
    session_id: str,
    api_key: Optional[str] = None,
) -> str:
    """Handle general AI queries using the Gemini Interactions API with per-session memory."""
    active_client, client_error = _resolve_active_client(api_key)
    if active_client is None:
        return client_error or _build_missing_key_message()

    with _lock:
        previous_id = _session_interactions.get(session_id)

    models_to_try = _candidate_models()
    last_exc: Optional[Exception] = None
    for idx, model_name in enumerate(models_to_try):
        try:
            output_text, interaction_id = await asyncio.to_thread(
                _create_interaction_sync,
                active_client,
                user_input,
                previous_id,
                model_name,
            )
            if interaction_id:
                with _lock:
                    _set_bounded(_session_interactions, session_id, interaction_id)

            return output_text.strip() if output_text and output_text.strip() else (
                "I processed your request, but did not receive a text response. Please try rephrasing."
            )
        except Exception as exc:
            last_exc = exc
            if idx < len(models_to_try) - 1 and _is_transient_overload(exc):
                logger.warning(
                    "Model %s unavailable (%s); retrying with fallback model %s",
                    model_name,
                    exc,
                    models_to_try[idx + 1],
                )
                continue
            break

    logger.error("Gemini API error for session %s: %s", session_id, last_exc)
    return _format_gemini_error(last_exc)
