"""Unit and API tests for the AI Agent backend."""

import sys
from pathlib import Path
from types import SimpleNamespace

from fastapi.testclient import TestClient

# Allow running pytest from either repo root or backend/
BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app import app, detect_intent  # noqa: E402
from services import ai_core  # noqa: E402


client = TestClient(app)


def test_root_and_health(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    monkeypatch.setattr(ai_core, "_client", None)
    monkeypatch.setattr(ai_core, "_cached_api_key", None)

    root_res = client.get("/")
    assert root_res.status_code == 200
    assert root_res.json()["status"] == "ok"

    health_res = client.get("/health")
    assert health_res.status_code == 200
    assert health_res.json() == {"status": "healthy", "gemini_configured": False}


def test_detect_intent_word_boundaries():
    assert detect_intent("Design a modern logo") == "design"
    assert detect_intent("Please create a UI banner") == "design"
    assert detect_intent("Make a YouTube thumbnail") == "design"
    assert detect_intent("Any prompt", mode="design") == "design"
    assert detect_intent("Design a modern logo", mode="chat") == "chat"

    # Questions mentioning design/ui/graphic should stay in chat intent
    assert detect_intent("What is UI/UX design?") == "chat"
    assert detect_intent("Explain system design interview patterns") == "chat"
    assert detect_intent("Nvidia graphic card price today") == "chat"
    assert detect_intent("How do I build a quick Python guide?") == "chat"
    assert detect_intent("Recommend luxury travel destinations") == "chat"


def test_extract_design_topic_case_insensitive():
    assert ai_core.extract_design_topic("Design a minimalist coffee logo") == "minimalist coffee logo"
    assert ai_core.extract_design_topic("CREATE AN event poster!") == "event poster"
    assert ai_core.extract_design_topic("Create android app icon") == "android app icon"


def test_chat_design_intent_and_svg_serving():
    res = client.post(
        "/chat",
        json={"user_input": "Design a tech conference poster", "session_id": "test-s1"},
    )
    assert res.status_code == 200
    data = res.json()
    assert data["intent"] == "design"
    assert data["design_result_url"] is not None
    assert ".svg" in data["design_result_url"]

    svg_path = "/" + data["design_result_url"].split("://", 1)[1].split("/", 1)[1]
    svg_res = client.get(svg_path)
    assert svg_res.status_code == 200
    assert "image/svg+xml" in svg_res.headers["content-type"]
    assert "<svg" in svg_res.text
    assert "tech conference poster" in svg_res.text


def test_api_prefix_routes_and_stateless_svg_topic(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)

    health_res = client.get("/api/health")
    assert health_res.status_code == 200
    assert health_res.json() == {"status": "healthy", "gemini_configured": False}

    res = client.post(
        "/api/chat",
        json={"user_input": "Design a dark SaaS banner", "session_id": "test-api"},
    )
    assert res.status_code == 200
    design_url = res.json()["design_result_url"]
    assert "/api/designs/" in design_url

    # Verify SVG renders the topic statelessly even if in-memory cache is cleared
    ai_core._design_topics.clear()
    svg_path = "/" + design_url.split("://", 1)[1].split("/", 1)[1]
    svg_res = client.get(svg_path)
    assert svg_res.status_code == 200
    assert "dark SaaS banner" in svg_res.text


def test_invalid_design_id_returns_404():
    res = client.get("/designs/not-a-valid-id.svg")
    assert res.status_code == 404


def test_chat_rejects_whitespace_only_input():
    res = client.post("/chat", json={"user_input": "   ", "session_id": "s1"})
    assert res.status_code == 422


def test_chat_fallback_when_api_key_missing_local_and_vercel(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    monkeypatch.delenv("VERCEL", raising=False)
    monkeypatch.setattr(ai_core, "_client", None)
    monkeypatch.setattr(ai_core, "_cached_api_key", None)

    res = client.post(
        "/api/v1/chat",
        json={"user_input": "Hello there!", "session_id": "s-missing-key"},
    )
    assert res.status_code == 200
    data = res.json()
    assert data["intent"] == "chat"
    assert "GEMINI_API_KEY" in data["message"]
    assert "backend/.env" in data["message"]

    monkeypatch.setenv("VERCEL", "1")
    res_vercel = client.post(
        "/api/chat",
        json={"user_input": "Hello there!", "session_id": "s-missing-key"},
    )
    assert res_vercel.status_code == 200
    assert "Vercel Project Settings" in res_vercel.json()["message"]


def test_google_api_key_fallback_resolution(monkeypatch):
    for var in ("GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_GEMINI_API_KEY", "GEMINI_KEY", "VITE_GEMINI_API_KEY"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setenv("GOOGLE_API_KEY", "test-google-key")
    assert ai_core._resolve_server_api_key() == "test-google-key"

    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    monkeypatch.setenv("GEMINI_KEY", "test-gemini-alias")
    assert ai_core._resolve_server_api_key() == "test-gemini-alias"


def test_per_request_header_api_key(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    captured_keys = []

    class FakeInteractions:
        def create(self, **kwargs):
            return SimpleNamespace(id="int-hdr-1", output_text="Header key works!")

    def fake_client_ctor(api_key=None, **_kwargs):
        captured_keys.append(api_key)
        return SimpleNamespace(interactions=FakeInteractions())

    monkeypatch.setattr(ai_core.genai, "Client", fake_client_ctor)
    ai_core.clear_session("sess-header")

    res = client.post(
        "/api/chat",
        headers={"X-Gemini-Api-Key": "user-session-key"},
        json={"user_input": "Hi there", "session_id": "sess-header"},
    )
    assert res.status_code == 200
    assert res.json()["message"] == "Header key works!"
    assert captured_keys == ["user-session-key"]


def test_chat_session_continuity_and_reset(monkeypatch):
    recorded_calls = []

    class FakeInteractions:
        def create(self, **kwargs):
            recorded_calls.append(kwargs)
            idx = len(recorded_calls)
            return SimpleNamespace(id=f"int-{idx}", output_text=f"Reply {idx}")

    fake_client = SimpleNamespace(interactions=FakeInteractions())
    monkeypatch.setattr(ai_core, "get_gemini_client", lambda: fake_client)
    ai_core.clear_session("sess-42")

    res1 = client.post("/chat", json={"user_input": "Hi, I am Sam", "session_id": "sess-42"})
    assert res1.status_code == 200
    assert res1.json()["message"] == "Reply 1"
    assert "previous_interaction_id" not in recorded_calls[0]

    res2 = client.post("/chat", json={"user_input": "What is my name?", "session_id": "sess-42"})
    assert res2.status_code == 200
    assert res2.json()["message"] == "Reply 2"
    assert recorded_calls[1]["previous_interaction_id"] == "int-1"

    del_res = client.delete("/sessions/sess-42")
    assert del_res.status_code == 200

    res3 = client.post("/chat", json={"user_input": "Start fresh", "session_id": "sess-42"})
    assert res3.status_code == 200
    assert "previous_interaction_id" not in recorded_calls[2]


def test_transient_overload_falls_back_to_secondary_model(monkeypatch):
    attempted_models = []

    class FakeInteractions:
        def create(self, **kwargs):
            attempted_models.append(kwargs["model"])
            if len(attempted_models) == 1:
                raise RuntimeError("Error code: 503 - service_unavailable")
            return SimpleNamespace(id="int-fb-1", output_text="Fallback succeeded")

    fake_client = SimpleNamespace(interactions=FakeInteractions())
    monkeypatch.setattr(ai_core, "get_gemini_client", lambda: fake_client)
    ai_core.clear_session("sess-fb")

    res = client.post("/chat", json={"user_input": "Hello", "session_id": "sess-fb"})
    assert res.status_code == 200
    assert res.json()["message"] == "Fallback succeeded"
    assert attempted_models == [ai_core.DEFAULT_MODEL, ai_core.FALLBACK_MODEL]


def test_live_web_context_and_stateless_history_injection(monkeypatch):
    captured = {}

    async def fake_fetch_live_web_context(query: str) -> str:
        return "[Live Web Search Context retrieved at 2026-12-18 15:25 UTC]\n- [News] Latest release test"

    class FakeInteractions:
        def create(self, **kwargs):
            captured.update(kwargs)
            return SimpleNamespace(id="int-live-1", output_text="Current grounded answer")

    fake_client = SimpleNamespace(interactions=FakeInteractions())
    monkeypatch.setattr(ai_core, "get_gemini_client", lambda: fake_client)
    monkeypatch.setattr(ai_core, "fetch_live_web_context", fake_fetch_live_web_context)

    assert ai_core.needs_live_web_context("What is the latest news today?") is True
    assert ai_core.needs_live_web_context("Hi!") is False

    res = client.post(
        "/api/chat",
        json={
            "user_input": "What is the latest news today?",
            "session_id": "sess-live",
            "mode": "chat",
            "history": [
                {"role": "user", "content": "My name is Alex"},
                {"role": "agent", "content": "Nice to meet you, Alex!"},
            ],
        },
    )
    assert res.status_code == 200
    assert res.json()["message"] == "Current grounded answer"
    assert "[Conversation History]" in captured["input"]
    assert "My name is Alex" in captured["input"]
    assert "[Live Web Search Context" in captured["input"]
    assert "Latest release test" in captured["input"]
    assert "previous_interaction_id" not in captured
    assert "UTC" in captured["system_instruction"]
