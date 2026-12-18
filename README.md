# AI-Agent

A conversational AI assistant with a FastAPI + Gemini backend and a React + TypeScript + Vite + Tailwind CSS frontend.

## Repository Structure

```text
AI-Agent/
├── .github/workflows/python-package.yml   # CI for backend lint/tests and frontend build
├── backend/                               # FastAPI backend & Gemini integration
│   ├── services/ai_core.py                # Gemini Interactions API & SVG design generator
│   ├── tests/test_app.py                  # Pytest unit & API test suite
│   ├── app.py                             # FastAPI routes, intent detection, CORS
│   ├── requirements.txt                   # Python dependencies
│   └── .env.example                       # Backend environment variable template
├── frontend/                              # React + Vite + TypeScript chat UI
│   ├── src/components/ChatWindow.tsx      # Chat interface component
│   ├── src/services/agentApi.ts           # Typed API client & session helpers
│   ├── src/types/AgentTypes.ts            # Shared TypeScript interfaces
│   ├── package.json
│   └── vite.config.ts
├── vercel.json                            # Vercel frontend build & SPA rewrite config
├── LICENSE                                # MIT License
└── README.md
```

## Quickstart

### 1. Backend (FastAPI)

```bash
cd backend
python -m venv .venv
source .venv/bin/activate       # macOS / Linux
# .venv\Scripts\activate       # Windows
pip install -r requirements.txt
cp .env.example .env           # Add your GEMINI_API_KEY
uvicorn app:app --reload --port 8000
```

API endpoints:
- `GET /` and `GET /health` — Backend status checks
- `POST /chat` (and `/api/v1/chat`) — Send a message (`{ "user_input": "...", "session_id": "..." }`)
- `GET /designs/{design_id}.svg` — Generated SVG design preview
- `DELETE /sessions/{session_id}` — Reset conversation context for a session

### 2. Frontend (React + Vite)

```bash
cd frontend
npm install
cp .env.example .env           # Optional: set VITE_API_URL (defaults to http://localhost:8000)
npm run dev
```

Open `http://localhost:5173` in your browser.

## Testing & Verification

### Backend
```bash
cd backend
pip install flake8 pytest
flake8 . --count --select=E9,F63,F7,F82 --show-source --statistics
pytest -v
```

### Frontend
```bash
cd frontend
npm run typecheck
npm run build
```

## License

This project is licensed under the MIT License — see [LICENSE](LICENSE).
