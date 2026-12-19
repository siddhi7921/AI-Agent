"""Core AI, real-time web grounding, and design generation services."""

import asyncio
from collections import OrderedDict
from datetime import datetime, timezone
import hashlib
import html
import logging
import os
import re
import threading
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote
import xml.etree.ElementTree as ET

from dotenv import load_dotenv
from google import genai
import httpx

load_dotenv()

logger = logging.getLogger(__name__)

DEFAULT_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
FALLBACK_MODEL = os.getenv("GEMINI_FALLBACK_MODEL", "gemini-4-hydrogen")
MAX_CACHED_ITEMS = 500
PLACEHOLDER_KEYS = {"your_gemini_api_key_here", "your_api_key_here", ""}
CLIENT_HTTP_OPTIONS = {"retry_options": {"attempts": 1}, "timeout": 8000}

_DESIGN_TOPIC_PATTERN = re.compile(
    r"\b(?:design|create|make|generate|draw|sketch|mockup)\s+(?:me\s+)?(?:(?:an|a|the|some)\s+)?(.+)",
    re.IGNORECASE,
)

_LIVE_QUERY_PATTERN = re.compile(
    r"\b("
    r"today|tomorrow|yesterday|now|currently|current|latest|recent|recently|newest|new|"
    r"news|headline|headlines|update|updates|price|prices|cost|stock|crypto|bitcoin|weather|"
    r"forecast|score|scores|match|winner|won|election|president|ceo|version|release|released|"
    r"2025|2026|2027|who is|what is|when is|when did|where is|how much|how many|"
    r"tell me about|information about|info about|search|find|lookup|biography|profile|about"
    r")\b",
    re.IGNORECASE,
)

_SMALLTALK_PATTERN = re.compile(
    r"^\s*(hi|hello|hey|thanks|thank you|ok|okay|bye|good morning|good evening|good night)[!.\s]*$",
    re.IGNORECASE,
)

_HTML_TAG_PATTERN = re.compile(r"<[^>]+>")

_lock = threading.Lock()
_session_interactions: OrderedDict[str, str] = OrderedDict()
_design_topics: OrderedDict[str, str] = OrderedDict()
_cached_api_key: Optional[str] = None
_client: Optional[genai.Client] = None


def build_system_instruction() -> str:
    """Build a dynamic system instruction anchored to the current UTC date and time."""
    now_str = datetime.now(timezone.utc).strftime("%A, %B %d, %Y at %H:%M UTC")
    return (
        f"You are AI-Agent, an intelligent, accurate, and helpful AI assistant. "
        f"The current date and time is {now_str}. "
        "Provide clear, thorough, well-structured answers similar in quality to ChatGPT "
        "(using headings, bullet points, or code blocks where helpful). "
        "When [Live Web Search Context] is provided with the user's message, prioritize those "
        "up-to-date facts, dates, and sources over older training memory, and mention dates or "
        "sources naturally. Never present outdated information as current; if live data for a "
        "specific real-time figure is unavailable in the context, state that clearly."
    )


def _resolve_server_api_key() -> Optional[str]:
    for env_name in (
        "GEMINI_API_KEY",
        "GOOGLE_API_KEY",
        "GOOGLE_GEMINI_API_KEY",
        "GEMINI_KEY",
        "VITE_GEMINI_API_KEY",
    ):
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
            "Add GEMINI_API_KEY in Vercel Project Settings -> Environment Variables and redeploy."
        )
    return (
        "The Gemini API key is not configured yet. "
        "Set GEMINI_API_KEY in backend/.env to enable live AI responses."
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


def needs_live_web_context(query: str) -> bool:
    """Return True if the query asks for current, factual, or time-sensitive data."""
    stripped = query.strip()
    if not stripped or _SMALLTALK_PATTERN.match(stripped):
        return False
    return bool(_LIVE_QUERY_PATTERN.search(stripped) or "?" in stripped)


async def _fetch_google_news(client: httpx.AsyncClient, query: str) -> List[str]:
    try:
        resp = await client.get(
            "https://news.google.com/rss/search",
            params={"q": query, "hl": "en-US", "gl": "US", "ceid": "US:en"},
        )
        if resp.status_code != 200 or not resp.text:
            return []
        root = ET.fromstring(resp.text)
        items: List[str] = []
        for item in root.findall(".//item")[:5]:
            title = (item.findtext("title") or "").strip()
            pub_date = (item.findtext("pubDate") or "").strip()
            if title:
                items.append(f"- [News | {pub_date}] {title}" if pub_date else f"- [News] {title}")
        return items
    except Exception as exc:
        logger.debug("Google News RSS lookup skipped: %s", exc)
        return []


async def _fetch_wikipedia_summaries(client: httpx.AsyncClient, query: str) -> List[str]:
    try:
        resp = await client.get(
            "https://en.wikipedia.org/w/api.php",
            params={
                "action": "query",
                "generator": "search",
                "gsrsearch": query,
                "gsrlimit": 2,
                "prop": "extracts",
                "exintro": 1,
                "explaintext": 1,
                "exchars": 450,
                "format": "json",
            },
            headers={"User-Agent": "AIAgentStudio/1.0 (https://github.com/siddhi7921/AI-Agent)"},
        )
        if resp.status_code != 200:
            return []
        pages = resp.json().get("query", {}).get("pages", {})
        results: List[str] = []
        for page in pages.values():
            title = (page.get("title") or "").strip()
            extract = _HTML_TAG_PATTERN.sub("", (page.get("extract") or "")).strip()
            extract = " ".join(extract.split())
            if title and extract:
                results.append(f"- [Wikipedia: {title}] {extract}")
        return results
    except Exception as exc:
        logger.debug("Wikipedia lookup skipped: %s", exc)
        return []


async def fetch_live_web_context(query: str) -> str:
    """Fetch recent news and reference snippets concurrently for real-time grounding."""
    if not needs_live_web_context(query):
        return ""

    clean_query = " ".join(query.strip().split())[:200]
    try:
        async with httpx.AsyncClient(timeout=2.5, follow_redirects=True) as http_client:
            news_items, wiki_items = await asyncio.gather(
                _fetch_google_news(http_client, clean_query),
                _fetch_wikipedia_summaries(http_client, clean_query),
            )
    except Exception as exc:
        logger.debug("Live web context lookup failed: %s", exc)
        return ""

    combined = news_items + wiki_items
    if not combined:
        return ""
    now_str = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    return f"[Live Web Search Context retrieved at {now_str}]\n" + "\n".join(combined)


def format_prompt_with_context(
    user_input: str,
    history: Optional[List[Dict[str, str]]] = None,
    live_context: str = "",
) -> str:
    """Assemble conversation history, live web grounding, and the current user message."""
    sections: List[str] = []
    if history:
        turns = []
        for msg in history[-10:]:
            role_label = "User" if msg.get("role") == "user" else "Assistant"
            text = (msg.get("content") or "").strip()
            if text:
                turns.append(f"{role_label}: {text}")
        if turns:
            sections.append("[Conversation History]\n" + "\n".join(turns))

    if live_context:
        sections.append(live_context)

    if not sections:
        return user_input

    sections.append(f"[Current User Message]\n{user_input}")
    return "\n\n".join(sections)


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
        f"Design complete! I've created a 3D concept preview for '{design_topic}'. "
        "You can inspect or expand the preview below, or open the full SVG asset."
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
    prompt_input: str,
    previous_interaction_id: Optional[str],
    model_name: str = DEFAULT_MODEL,
    use_google_search: bool = True,
) -> Tuple[Optional[str], Optional[str]]:
    kwargs: Dict[str, Any] = {
        "model": model_name,
        "input": prompt_input,
        "system_instruction": build_system_instruction(),
        "timeout": 9.0,
    }
    if use_google_search:
        kwargs["tools"] = [{"type": "google_search"}]
    if previous_interaction_id:
        kwargs["previous_interaction_id"] = previous_interaction_id

    try:
        interaction = active_client.interactions.create(**kwargs)
    except Exception as exc:
        if use_google_search:
            logger.info("Retrying %s without google_search tool: %s", model_name, exc)
            kwargs.pop("tools", None)
            interaction = active_client.interactions.create(**kwargs)
        else:
            raise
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
    raw = str(exc) if exc else ""
    err_text = raw.lower()
    if "api_key_invalid" in err_text or "api key not valid" in err_text or "401" in err_text:
        return "The Gemini API key was rejected by Google Gemini. Please verify GEMINI_API_KEY in Vercel and redeploy."
    if "429" in err_text or "quota" in err_text or "resource_exhausted" in err_text:
        return f"Google Gemini API quota or rate limit was reached (HTTP 429) for {DEFAULT_MODEL} / {FALLBACK_MODEL}. Please try again shortly or check your API quota."
    if "403" in err_text or "permission_denied" in err_text:
        return "Permission denied by Google Gemini API (HTTP 403). Check that your GEMINI_API_KEY has access to the configured model."
    if "404" in err_text or "not found" in err_text:
        return f"Configured Gemini model was not found (HTTP 404). Current model: {DEFAULT_MODEL} / fallback: {FALLBACK_MODEL}."
    if "timeout" in err_text or "timed out" in err_text:
        return "Google Gemini API timed out before responding. Please try again."
    short = raw[:180].strip()
    return f"Unable to connect to Google Gemini right now. Details: {short}" if short else (
        "I'm having trouble connecting to the AI service right now. Please try again later."
    )


async def handle_llm_query(
    user_input: str,
    session_id: str,
    api_key: Optional[str] = None,
    history: Optional[List[Dict[str, str]]] = None,
) -> str:
    """Handle AI queries using Gemini with live web grounding and conversation continuity."""
    active_client, client_error = _resolve_active_client(api_key)
    if active_client is None:
        return client_error or _build_missing_key_message()

    live_context = await fetch_live_web_context(user_input)
    prompt_input = format_prompt_with_context(user_input, history=history, live_context=live_context)

    previous_id: Optional[str] = None
    if not history:
        with _lock:
            previous_id = _session_interactions.get(session_id)

    models_to_try = _candidate_models()
    last_exc: Optional[Exception] = None
    for idx, model_name in enumerate(models_to_try):
        try:
            output_text, interaction_id = await asyncio.to_thread(
                _create_interaction_sync,
                active_client,
                prompt_input,
                previous_id,
                model_name,
            )
            if interaction_id and not history:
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
