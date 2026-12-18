import {
  AgentMode,
  AgentResponse,
  BackendHealthStatus,
  ChatHistoryItem,
  ChatRequestPayload,
} from '../types/AgentTypes';

const DEFAULT_API_BASE = import.meta.env.PROD ? '/api' : 'http://localhost:8000';
const SESSION_STORAGE_KEY = 'ai_agent_session_id';
const API_KEY_STORAGE_KEY = 'ai_agent_gemini_api_key';

function resolveEndpoints(): { chatUrl: string; baseUrl: string } {
  const configured = (import.meta.env.VITE_API_URL || DEFAULT_API_BASE).trim().replace(/\/+$/, '');
  if (configured.endsWith('/chat') || configured.endsWith('/api/v1/chat')) {
    const baseUrl = configured.replace(/(\/api\/v1)?\/chat$/, '');
    return { chatUrl: configured, baseUrl };
  }
  return { chatUrl: `${configured}/chat`, baseUrl: configured };
}

function generateSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `session-${crypto.randomUUID()}`;
  }
  return `session-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function getSessionId(): string {
  try {
    const existing = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (existing) return existing;
    const created = generateSessionId();
    sessionStorage.setItem(SESSION_STORAGE_KEY, created);
    return created;
  } catch {
    return generateSessionId();
  }
}

export function getStoredApiKey(): string {
  try {
    return localStorage.getItem(API_KEY_STORAGE_KEY) || sessionStorage.getItem(API_KEY_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function setStoredApiKey(apiKey: string): void {
  try {
    const trimmed = apiKey.trim();
    if (trimmed) {
      localStorage.setItem(API_KEY_STORAGE_KEY, trimmed);
      sessionStorage.removeItem(API_KEY_STORAGE_KEY);
    } else {
      localStorage.removeItem(API_KEY_STORAGE_KEY);
      sessionStorage.removeItem(API_KEY_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

export async function resetSession(currentSessionId: string): Promise<string> {
  const { baseUrl } = resolveEndpoints();
  try {
    await fetch(`${baseUrl}/sessions/${encodeURIComponent(currentSessionId)}`, {
      method: 'DELETE',
    });
  } catch {
    // Ignore backend cleanup errors when resetting the local session
  }

  const nextId = generateSessionId();
  try {
    sessionStorage.setItem(SESSION_STORAGE_KEY, nextId);
  } catch {
    // Ignore storage errors in restricted contexts
  }
  return nextId;
}

export async function checkBackendHealth(): Promise<BackendHealthStatus> {
  const { baseUrl } = resolveEndpoints();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 5000);

  try {
    const response = await fetch(`${baseUrl}/health`, { signal: controller.signal });
    if (!response.ok) {
      return { online: false, geminiConfigured: false };
    }
    const data = await response.json();
    return {
      online: true,
      geminiConfigured: Boolean(data?.gemini_configured),
    };
  } catch {
    return { online: false, geminiConfigured: false };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function callAgentApi(
  userInput: string,
  sessionId: string,
  options?: {
    apiKey?: string;
    mode?: AgentMode;
    history?: ChatHistoryItem[];
    timeoutMs?: number;
  }
): Promise<AgentResponse> {
  const { chatUrl } = resolveEndpoints();
  const controller = new AbortController();
  const timeoutMs = options?.timeoutMs ?? 30000;
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  const payload: ChatRequestPayload = {
    user_input: userInput,
    session_id: sessionId,
    mode: options?.mode ?? 'auto',
    history: options?.history ?? [],
  };

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const trimmedKey = options?.apiKey?.trim();
  if (trimmedKey) {
    headers['X-Gemini-Api-Key'] = trimmedKey;
  }

  try {
    const response = await fetch(chatUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!response.ok) {
      let detail = `HTTP error ${response.status}`;
      try {
        const errBody = await response.json();
        if (typeof errBody?.detail === 'string') {
          detail = errBody.detail;
        }
      } catch {
        // Keep status message if response body is not JSON
      }
      throw new Error(detail);
    }

    const data = await response.json();
    return {
      message: data.message,
      designResultUrl: data.design_result_url ?? undefined,
      intent: data.intent,
      sessionId: data.session_id,
    };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error('Request timed out while waiting for the AI agent.');
    }
    throw error instanceof Error
      ? error
      : new Error('Failed to communicate with the AI agent.');
  } finally {
    window.clearTimeout(timer);
  }
}
