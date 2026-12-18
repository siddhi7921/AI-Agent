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

DEFAULT_MODEL = os.getenv("GEMINI_MODEL", "gemini-4-hydrogen")
MAX_CACHED_ITEMS = 500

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
_client: Optional[genai.Client] = None
_client_initialized = False


def get_gemini_client() -> Optional[genai.Client]:
    """Lazily initialize and return the Gemini API client if an API key is configured."""
    global _client, _client_initialized
    with _lock:
        if _client_initialized:
            return _client

        api_key = os.getenv("GEMINI_API_KEY", "").strip()
        _client_initialized = True
        if not api_key or api_key == "your_gemini_api_key_here":
            logger.warning("GEMINI_API_KEY is not configured; LLM responses will use fallback messaging.")
            _client = None
            return None

        try:
            _client = genai.Client(api_key=api_key)
        except Exception as exc:
            logger.error("Failed to initialize Gemini client: %s", exc)
            _client = None
        return _client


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

    # Derive accent colors deterministically from the design_id hex digest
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
        f'<stop offset="0%" stop-color="hsl({hue_primary}, 75%, 24%)" />'
        f'<stop offset="100%" stop-color="hsl({hue_secondary}, 78%, 42%)" />'
        "</linearGradient>"
        "</defs>"
        '<rect width="800" height="500" rx="24" fill="url(#bg)" />'
        f'<circle cx="670" cy="110" r="95" fill="hsla({hue_secondary}, 90%, 72%, 0.18)" />'
        f'<circle cx="130" cy="410" r="120" fill="hsla({hue_primary}, 90%, 75%, 0.14)" />'
        '<rect x="56" y="64" width="156" height="34" rx="17" fill="rgba(255,255,255,0.16)" />'
        '<text x="134" y="86" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" '
        'font-size="13" font-weight="600" fill="#FFFFFF" letter-spacing="1.2">DESIGN PREVIEW</text>'
        '<text x="56" y="235" font-family="system-ui, -apple-system, sans-serif" '
        'font-size="36" font-weight="700" fill="#FFFFFF">'
        f"{safe_topic}</text>"
        '<text x="56" y="282" font-family="system-ui, -apple-system, sans-serif" '
        'font-size="18" fill="rgba(255,255,255,0.82)">Generated layout concept • Ready for refinement</text>'
        '<rect x="56" y="340" width="210" height="54" rx="12" fill="rgba(255,255,255,0.14)" />'
        '<text x="76" y="373" font-family="monospace" font-size="15" fill="rgba(255,255,255,0.92)">'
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


def _create_interaction_sync(
    active_client: genai.Client,
    user_input: str,
    previous_interaction_id: Optional[str],
) -> Tuple[Optional[str], Optional[str]]:
    kwargs = {
        "model": DEFAULT_MODEL,
        "input": user_input,
        "system_instruction": SYSTEM_INSTRUCTION,
    }
    if previous_interaction_id:
        kwargs["previous_interaction_id"] = previous_interaction_id

    interaction = active_client.interactions.create(**kwargs)
    return getattr(interaction, "output_text", None), getattr(interaction, "id", None)


async def handle_llm_query(user_input: str, session_id: str) -> str:
    """Handle general AI queries using the Gemini Interactions API with per-session memory."""
    active_client = get_gemini_client()
    if active_client is None:
        return (
            "The Gemini API key is not configured yet. "
            "Set GEMINI_API_KEY in backend/.env to enable live AI responses."
        )

    with _lock:
        previous_id = _session_interactions.get(session_id)

    try:
        output_text, interaction_id = await asyncio.to_thread(
            _create_interaction_sync,
            active_client,
            user_input,
            previous_id,
        )
        if interaction_id:
            with _lock:
                _set_bounded(_session_interactions, session_id, interaction_id)

        if output_text and output_text.strip():
            return output_text.strip()
        return "I processed your request, but did not receive a text response. Please try rephrasing."
    except Exception as exc:
        logger.error("Gemini API error for session %s: %s", session_id, exc)
        return "I'm having trouble connecting to the AI service right now. Please try again later."
