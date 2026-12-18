"""FastAPI application entrypoint for the AI Agent backend."""

import logging
import os
import re
from typing import List, Literal, Optional

from fastapi import FastAPI, Header, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, field_validator

try:
    from .services.ai_core import (
        clear_session,
        get_gemini_client,
        handle_design_tool,
        handle_llm_query,
        render_design_svg,
    )
except ImportError:
    from services.ai_core import (
        clear_session,
        get_gemini_client,
        handle_design_tool,
        handle_llm_query,
        render_design_svg,
    )

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger(__name__)

DESIGN_INTENT_PATTERN = re.compile(
    r"^\s*design\b|"
    r"\b(?:design|create|generate|make|draw|sketch|mockup)\s+"
    r"(?:me\s+)?(?:(?:a|an|the|some)\s+)?(?:[\w-]+\s+){0,4}?"
    r"(?:logo|poster|banner|thumbnail|ui|ux|graphic|illustration|icon|flyer|card|mockup|design)\b",
    re.IGNORECASE,
)
DESIGN_ID_PATTERN = re.compile(r"^[a-f0-9]{12,32}$")


def _parse_allowed_origins() -> list[str]:
    raw = os.getenv("ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173")
    origins = [origin.strip() for origin in raw.split(",") if origin.strip()]
    return origins or ["*"]


allowed_origins = _parse_allowed_origins()

app = FastAPI(title="AI Agent Backend", version="1.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials="*" not in allowed_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)


class ChatHistoryItem(BaseModel):
    """A single prior turn in the conversation."""

    role: Literal["user", "agent"]
    content: str = Field(..., min_length=1, max_length=8000)


class ChatRequest(BaseModel):
    """Incoming chat payload from the frontend client."""

    user_input: str = Field(..., min_length=1, max_length=8000)
    session_id: str = Field(default="default-session", min_length=1, max_length=128)
    mode: Literal["auto", "chat", "design"] = "auto"
    history: List[ChatHistoryItem] = Field(default_factory=list, max_length=20)

    @field_validator("user_input")
    @classmethod
    def validate_user_input(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("user_input must not be empty or whitespace only.")
        return stripped

    @field_validator("session_id")
    @classmethod
    def validate_session_id(cls, value: str) -> str:
        stripped = value.strip()
        return stripped or "default-session"


class AgentResponse(BaseModel):
    """Structured response returned by the AI Agent."""

    message: str
    design_result_url: Optional[str] = None
    intent: str = "chat"
    session_id: str = "default-session"


def detect_intent(text: str, mode: str = "auto") -> str:
    """Detect whether a request asks for visual design or general AI chat."""
    if mode == "chat":
        return "chat"
    if mode == "design":
        return "design"
    if DESIGN_INTENT_PATTERN.search(text):
        return "design"
    return "chat"


@app.get("/")
async def root():
    """Root health/status endpoint."""
    return {"status": "ok", "message": "AI Agent Backend is operational."}


@app.get("/health")
@app.get("/api/health")
async def health():
    """Dedicated health-check endpoint."""
    return {
        "status": "healthy",
        "gemini_configured": get_gemini_client() is not None,
    }


@app.post("/chat", response_model=AgentResponse)
@app.post("/api/chat", response_model=AgentResponse)
@app.post("/api/v1/chat", response_model=AgentResponse)
async def chat_text(
    payload: ChatRequest,
    request: Request,
    x_gemini_api_key: Optional[str] = Header(default=None, alias="X-Gemini-Api-Key"),
) -> AgentResponse:
    """Process a user chat message and route between design and LLM handlers."""
    logger.info("[SESSION %s] Incoming message (mode=%s): %s", payload.session_id, payload.mode, payload.user_input)

    intent = detect_intent(payload.user_input, mode=payload.mode)
    logger.info("Detected intent: %s", intent)

    response_message = ""
    design_url: Optional[str] = None

    if intent == "design":
        try:
            forwarded_proto = request.headers.get("x-forwarded-proto", "").split(",")[0].strip()
            scheme = forwarded_proto or request.url.scheme
            host = request.headers.get("x-forwarded-host") or request.headers.get("host")
            base_url = f"{scheme}://{host}" if host else str(request.base_url).rstrip("/")
            route_prefix = "/api" if request.url.path.startswith("/api/") else ""
            response_message, design_url = await handle_design_tool(
                payload.user_input,
                base_url=base_url,
                route_prefix=route_prefix,
            )
        except Exception as exc:
            logger.error("Design tool error: %s", exc)
            response_message = (
                "The design tool is currently unavailable. Please try again later."
            )
    else:
        try:
            history_dicts = [{"role": item.role, "content": item.content} for item in payload.history]
            response_message = await handle_llm_query(
                payload.user_input,
                payload.session_id,
                api_key=x_gemini_api_key,
                history=history_dicts,
            )
        except Exception as exc:
            logger.error("LLM processing error: %s", exc)
            response_message = (
                "I'm sorry, I'm having trouble processing your request at the moment."
            )

    return AgentResponse(
        message=response_message,
        design_result_url=design_url,
        intent=intent,
        session_id=payload.session_id,
    )


@app.delete("/sessions/{session_id}")
@app.delete("/api/sessions/{session_id}")
async def reset_session(session_id: str):
    """Clear conversation context for a given session."""
    clear_session(session_id)
    return {"status": "cleared", "session_id": session_id}


@app.get("/designs/{design_id}.svg")
@app.get("/api/designs/{design_id}.svg")
async def get_design_svg(design_id: str, topic: Optional[str] = None) -> Response:
    """Serve a generated SVG design preview."""
    if not DESIGN_ID_PATTERN.match(design_id):
        raise HTTPException(status_code=404, detail="Design not found")

    clean_topic = topic.strip()[:80] if topic and topic.strip() else None
    svg_content = render_design_svg(design_id, topic=clean_topic)
    return Response(content=svg_content, media_type="image/svg+xml")
