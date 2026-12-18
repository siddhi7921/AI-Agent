import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  callAgentApi,
  checkBackendHealth,
  getSessionId,
  getStoredApiKey,
  resetSession,
  setStoredApiKey,
} from '../services/agentApi';
import { AgentMessage } from '../types/AgentTypes';

const SUGGESTED_PROMPTS = [
  'Design a modern minimalist tech startup logo',
  'Create a summer music festival poster',
  'Help me plan a productive morning routine',
];

function createMessageId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function formatTime(): string {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

const ChatWindow: React.FC = () => {
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [sessionId, setSessionId] = useState<string>(() => getSessionId());
  const [backendOnline, setBackendOnline] = useState<boolean | null>(null);
  const [serverGeminiConfigured, setServerGeminiConfigured] = useState<boolean>(true);
  const [userApiKey, setUserApiKey] = useState<string>(() => getStoredApiKey());
  const [apiKeyDraft, setApiKeyDraft] = useState<string>(() => getStoredApiKey());
  const [showKeyPanel, setShowKeyPanel] = useState(false);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    checkBackendHealth().then((status) => {
      if (!active) return;
      setBackendOnline(status.online);
      setServerGeminiConfigured(status.geminiConfigured);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  const hasLiveGemini = serverGeminiConfigured || Boolean(userApiKey.trim());

  const sendPrompt = useCallback(
    async (rawText: string) => {
      const trimmed = rawText.trim();
      if (!trimmed || isLoading) return;

      const userMessage: AgentMessage = {
        id: createMessageId('u'),
        role: 'user',
        content: trimmed,
        timestamp: formatTime(),
      };

      setMessages((prev) => [...prev, userMessage]);
      setInput('');
      setIsLoading(true);

      try {
        const response = await callAgentApi(trimmed, sessionId, userApiKey);
        setBackendOnline(true);

        const agentMessage: AgentMessage = {
          id: createMessageId('a'),
          role: 'agent',
          content: response.message,
          visualOutputUrl: response.designResultUrl,
          intent: response.intent,
          timestamp: formatTime(),
        };

        setMessages((prev) => [...prev, agentMessage]);
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : 'Sorry, the agent encountered an unexpected error.';

        const errorMessage: AgentMessage = {
          id: createMessageId('e'),
          role: 'system',
          content: `Error: ${message}`,
          timestamp: formatTime(),
        };
        setMessages((prev) => [...prev, errorMessage]);
      } finally {
        setIsLoading(false);
      }
    },
    [isLoading, sessionId, userApiKey]
  );

  const handleSendMessage = useCallback(() => {
    void sendPrompt(input);
  }, [input, sendPrompt]);

  const handleResetChat = useCallback(async () => {
    if (isLoading) return;
    const nextId = await resetSession(sessionId);
    setSessionId(nextId);
    setMessages([]);
    setFailedImages({});
  }, [isLoading, sessionId]);

  const handleSaveApiKey = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = apiKeyDraft.trim();
    setStoredApiKey(cleaned);
    setUserApiKey(cleaned);
    setShowKeyPanel(false);
  };

  const handleClearApiKey = () => {
    setStoredApiKey('');
    setUserApiKey('');
    setApiKeyDraft('');
    setShowKeyPanel(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  return (
    <div className="flex flex-col h-[calc(100vh-2rem)] max-h-[820px] w-full max-w-3xl mx-auto bg-white border border-slate-200 rounded-2xl shadow-lg overflow-hidden">
      {/* Header */}
      <header className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-slate-900 text-white">
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 rounded-xl bg-indigo-500 flex items-center justify-center font-bold text-sm">
            AI
          </div>
          <div>
            <h1 className="text-base font-semibold leading-tight">AI-Agent Assistant</h1>
            <div className="flex items-center gap-1.5 text-xs text-slate-300">
              <span
                className={`inline-block h-2 w-2 rounded-full ${
                  backendOnline === false
                    ? 'bg-rose-400'
                    : backendOnline === true && hasLiveGemini
                      ? 'bg-emerald-400'
                      : 'bg-amber-300'
                }`}
              />
              <span>
                {backendOnline === false
                  ? 'Backend offline'
                  : backendOnline === true
                    ? hasLiveGemini
                      ? 'Connected'
                      : 'API key needed for chat'
                    : 'Checking backend...'}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowKeyPanel((prev) => !prev)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
              userApiKey
                ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                : 'border-slate-600 text-slate-200 hover:bg-slate-800'
            }`}
          >
            {userApiKey ? 'API Key Set' : 'API Key'}
          </button>

          <button
            type="button"
            onClick={() => void handleResetChat()}
            disabled={isLoading || messages.length === 0}
            className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-600 text-slate-200 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            New Chat
          </button>
        </div>
      </header>

      {/* Optional Session API Key Panel */}
      {showKeyPanel && (
        <form
          onSubmit={handleSaveApiKey}
          className="px-5 py-3 bg-slate-800 text-slate-100 border-b border-slate-700 flex flex-col sm:flex-row gap-2 items-stretch sm:items-center"
        >
          <input
            type="password"
            value={apiKeyDraft}
            onChange={(e) => setApiKeyDraft(e.target.value)}
            placeholder="Paste your Gemini API key (stored only in this browser tab)..."
            aria-label="Gemini API key"
            className="flex-1 px-3 py-1.5 text-xs bg-slate-900 border border-slate-600 rounded-lg text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <div className="flex gap-2">
            <button
              type="submit"
              className="px-3 py-1.5 text-xs font-medium rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white transition-colors"
            >
              Save
            </button>
            {userApiKey && (
              <button
                type="button"
                onClick={handleClearApiKey}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-600 hover:bg-slate-700 text-slate-200 transition-colors"
              >
                Clear
              </button>
            )}
          </div>
        </form>
      )}

      {/* Missing Server Key Notice */}
      {backendOnline === true && !hasLiveGemini && (
        <div className="px-5 py-2.5 bg-amber-50 border-b border-amber-200 text-amber-900 text-xs flex items-center justify-between gap-3">
          <span>
            Server <code>GEMINI_API_KEY</code> is not set yet. Design previews work out of the box; add{' '}
            <code>GEMINI_API_KEY</code> in Vercel Environment Variables or enter a session key for live Gemini chat.
          </span>
          <button
            type="button"
            onClick={() => setShowKeyPanel(true)}
            className="shrink-0 font-semibold underline hover:text-amber-700"
          >
            Add Key
          </button>
        </div>
      )}

      {/* Messages Area */}
      <div className="flex-1 p-5 overflow-y-auto space-y-4 bg-slate-50">
        {messages.length === 0 && !isLoading && (
          <div className="h-full flex flex-col items-center justify-center text-center px-4 py-8">
            <h2 className="text-lg font-semibold text-slate-800 mb-2">
              How can I help you today?
            </h2>
            <p className="text-sm text-slate-500 max-w-md mb-6">
              Ask a question for Gemini chat, or ask me to design a logo, poster, banner, or UI concept.
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              {SUGGESTED_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void sendPrompt(prompt)}
                  className="px-3 py-2 text-xs font-medium bg-white border border-slate-200 rounded-full text-slate-700 hover:border-indigo-400 hover:text-indigo-600 transition-colors shadow-xs"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((msg) => {
          const isUser = msg.role === 'user';
          const isSystem = msg.role === 'system';

          return (
            <div
              key={msg.id}
              className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`max-w-[85%] md:max-w-md px-4 py-3 rounded-2xl shadow-xs ${
                  isUser
                    ? 'bg-indigo-600 text-white rounded-br-sm'
                    : isSystem
                      ? 'bg-rose-50 text-rose-800 border border-rose-200 rounded-bl-sm'
                      : 'bg-white text-slate-800 border border-slate-200 rounded-bl-sm'
                }`}
              >
                <p className="text-sm whitespace-pre-wrap break-words">{msg.content}</p>

                {msg.visualOutputUrl && (
                  <div className="mt-3 pt-3 border-t border-slate-100">
                    <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">
                      Design Preview
                    </p>
                    {!failedImages[msg.id] ? (
                      <img
                        src={msg.visualOutputUrl}
                        alt="Generated design preview"
                        onError={() =>
                          setFailedImages((prev) => ({ ...prev, [msg.id]: true }))
                        }
                        className="w-full h-auto rounded-lg border border-slate-200 bg-slate-100"
                      />
                    ) : (
                      <div className="p-3 rounded-lg bg-slate-100 text-xs text-slate-600">
                        Preview image could not be loaded directly.
                      </div>
                    )}
                    <a
                      href={msg.visualOutputUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs font-medium text-indigo-600 hover:underline mt-2 inline-block"
                    >
                      View Full Design →
                    </a>
                  </div>
                )}

                <div
                  className={`mt-1.5 text-[10px] ${
                    isUser
                      ? 'text-indigo-200 text-right'
                      : isSystem
                        ? 'text-rose-500'
                        : 'text-slate-400'
                  }`}
                >
                  {msg.timestamp}
                </div>
              </div>
            </div>
          );
        })}

        {isLoading && (
          <div className="flex justify-start">
            <div className="bg-white border border-slate-200 text-slate-600 px-4 py-3 rounded-2xl rounded-bl-sm shadow-xs">
              <span className="text-sm animate-pulse">Agent is thinking...</span>
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Input Area */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSendMessage();
        }}
        className="p-4 border-t border-slate-200 bg-white"
      >
        <div className="flex gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Ask the AI Agent a question or to design something..."
            aria-label="Message input"
            className="flex-1 px-4 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent disabled:bg-slate-100"
            disabled={isLoading}
          />
          <button
            type="submit"
            disabled={isLoading || !input.trim()}
            className="px-5 py-2.5 text-sm font-medium bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 disabled:bg-indigo-300 disabled:cursor-not-allowed transition-colors"
          >
            Send
          </button>
        </div>
      </form>
    </div>
  );
};

export default ChatWindow;
