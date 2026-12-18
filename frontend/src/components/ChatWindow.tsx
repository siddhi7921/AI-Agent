import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  callAgentApi,
  checkBackendHealth,
  getSessionId,
  resetSession,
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
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    checkBackendHealth().then((ok) => {
      if (active) setBackendOnline(ok);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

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
        const response = await callAgentApi(trimmed, sessionId);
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
    [isLoading, sessionId]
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
                  backendOnline === true
                    ? 'bg-emerald-400'
                    : backendOnline === false
                      ? 'bg-rose-400'
                      : 'bg-amber-300'
                }`}
              />
              <span>
                {backendOnline === true
                  ? 'Backend connected'
                  : backendOnline === false
                    ? 'Backend offline'
                    : 'Checking backend...'}
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void handleResetChat()}
          disabled={isLoading || messages.length === 0}
          className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-600 text-slate-200 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          New Chat
        </button>
      </header>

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
