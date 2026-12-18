import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  callAgentApi,
  checkBackendHealth,
  getSessionId,
  getStoredApiKey,
  resetSession,
  setStoredApiKey,
} from '../services/agentApi';
import { AgentMessage, AgentMode, ChatHistoryItem } from '../types/AgentTypes';
import { AgentAvatar3D, HoloCube3D } from './AgentAvatar3D';
import { DesignPreviewModal } from './DesignPreviewModal';
import { MessageContent } from './MessageContent';

interface PromptCard {
  category: string;
  title: string;
  prompt: string;
  mode: AgentMode;
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionResultEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface SpeechRecognitionResultEventLike {
  results: ArrayLike<ArrayLike<{ transcript: string }>>;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

const PROMPT_DECK: PromptCard[] = [
  {
    category: 'Design Studio',
    title: '3D Neon Brand Logo',
    prompt: 'Design a futuristic 3D neon gaming logo',
    mode: 'design',
  },
  {
    category: 'Design Studio',
    title: 'SaaS Hero Banner',
    prompt: 'Create a sleek dark-mode SaaS launch banner',
    mode: 'design',
  },
  {
    category: 'Live Data',
    title: 'Latest AI & Tech News',
    prompt: 'What are the latest AI and technology news headlines today?',
    mode: 'chat',
  },
  {
    category: 'Code Helper',
    title: 'FastAPI Rate Limiter',
    prompt: 'Write a clean FastAPI middleware example in Python',
    mode: 'chat',
  },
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

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

const ChatWindow: React.FC = () => {
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [input, setInput] = useState('');
  const [mode, setMode] = useState<AgentMode>('auto');
  const [isLoading, setIsLoading] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [sessionId, setSessionId] = useState<string>(() => getSessionId());
  const [backendOnline, setBackendOnline] = useState<boolean | null>(null);
  const [serverGeminiConfigured, setServerGeminiConfigured] = useState<boolean>(true);
  const [userApiKey, setUserApiKey] = useState<string>(() => getStoredApiKey());
  const [apiKeyDraft, setApiKeyDraft] = useState<string>(() => getStoredApiKey());
  const [showKeyPanel, setShowKeyPanel] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedImage, setExpandedImage] = useState<string | null>(null);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);

  const speechSupported = useMemo(() => getSpeechRecognitionCtor() !== null, []);

  useEffect(() => {
    let active = true;
    checkBackendHealth().then((status) => {
      if (!active) return;
      setBackendOnline(status.online);
      setServerGeminiConfigured(status.geminiConfigured);
    });
    return () => {
      active = false;
      recognitionRef.current?.stop();
    };
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [input]);

  const hasLiveGemini = serverGeminiConfigured || Boolean(userApiKey.trim());

  const sendPrompt = useCallback(
    async (rawText: string, explicitMode?: AgentMode) => {
      const trimmed = rawText.trim();
      if (!trimmed || isLoading) return;

      const activeMode = explicitMode ?? mode;
      const history: ChatHistoryItem[] = messages
        .filter((m): m is AgentMessage & { role: 'user' | 'agent' } =>
          m.role === 'user' || m.role === 'agent'
        )
        .slice(-10)
        .map((m) => ({ role: m.role, content: m.content }));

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
        const response = await callAgentApi(trimmed, sessionId, {
          apiKey: userApiKey,
          mode: activeMode,
          history,
        });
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
    [isLoading, messages, mode, sessionId, userApiKey]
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
    setExpandedImage(null);
  }, [isLoading, sessionId]);

  const handleCopyMessage = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleToggleVoice = () => {
    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;

    const recognition = new Ctor();
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.lang = 'en-US';
    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript || '';
      if (transcript.trim()) {
        setInput((prev) => (prev.trim() ? `${prev.trim()} ${transcript.trim()}` : transcript.trim()));
      }
    };
    recognition.onerror = () => setIsListening(false);
    recognition.onend = () => setIsListening(false);

    recognitionRef.current = recognition;
    setIsListening(true);
    recognition.start();
  };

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

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  return (
    <>
      <section className="flex flex-col h-[calc(100vh-1.5rem)] sm:h-[calc(100vh-2.5rem)] max-h-[860px] w-full max-w-4xl mx-auto rounded-3xl border border-white/15 bg-slate-900/75 backdrop-blur-2xl shadow-[0_30px_100px_rgba(6,182,212,0.16)] overflow-hidden">
        {/* Top Holo Studio Header */}
        <header className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-white/10 bg-slate-950/60">
          <div className="flex items-center gap-3.5">
            <AgentAvatar3D compact isThinking={isLoading} />
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold tracking-tight bg-gradient-to-r from-white via-cyan-200 to-indigo-200 bg-clip-text text-transparent">
                  AI-Agent Holo Studio
                </h1>
                <HoloCube3D fast={isLoading} sizeClass="w-4 h-4 hidden sm:block" />
              </div>
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <span
                  className={`inline-block h-2 w-2 rounded-full ${
                    backendOnline === false
                      ? 'bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.8)]'
                      : backendOnline === true && hasLiveGemini
                        ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]'
                        : 'bg-amber-300 shadow-[0_0_8px_rgba(252,211,77,0.8)]'
                  }`}
                />
                <span>
                  {backendOnline === false
                    ? 'Backend offline'
                    : backendOnline === true
                      ? hasLiveGemini
                        ? isLoading
                          ? 'Thinking in 3D core...'
                          : 'Neural core online'
                        : 'API key needed for chat'
                      : 'Connecting...'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowKeyPanel((prev) => !prev)}
              className={`px-3 py-1.5 text-xs font-medium rounded-xl border transition-all ${
                userApiKey
                  ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                  : 'border-white/15 bg-white/5 text-slate-200 hover:bg-white/10'
              }`}
            >
              {userApiKey ? 'API Key Active' : 'API Key'}
            </button>

            <button
              type="button"
              onClick={() => void handleResetChat()}
              disabled={isLoading || messages.length === 0}
              className="px-3 py-1.5 text-xs font-medium rounded-xl border border-white/15 bg-white/5 text-slate-200 hover:bg-white/10 disabled:opacity-35 disabled:cursor-not-allowed transition-all"
            >
              New Session
            </button>
          </div>
        </header>

        {/* Session API Key Drawer */}
        {showKeyPanel && (
          <form
            onSubmit={handleSaveApiKey}
            className="px-5 py-3 bg-slate-950/85 border-b border-cyan-500/20 flex flex-col sm:flex-row gap-2 items-stretch sm:items-center"
          >
            <input
              type="password"
              value={apiKeyDraft}
              onChange={(e) => setApiKeyDraft(e.target.value)}
              placeholder="Paste your Gemini API key (kept only in this browser tab)..."
              aria-label="Gemini API key"
              className="flex-1 px-3.5 py-2 text-xs bg-slate-900 border border-white/15 rounded-xl text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-cyan-400/70"
            />
            <div className="flex gap-2">
              <button
                type="submit"
                className="px-3.5 py-2 text-xs font-semibold rounded-xl bg-gradient-to-r from-cyan-500 to-indigo-500 hover:from-cyan-400 hover:to-indigo-400 text-white transition-all"
              >
                Save Key
              </button>
              {userApiKey && (
                <button
                  type="button"
                  onClick={handleClearApiKey}
                  className="px-3.5 py-2 text-xs font-medium rounded-xl border border-white/15 hover:bg-white/10 text-slate-200 transition-colors"
                >
                  Clear
                </button>
              )}
            </div>
          </form>
        )}

        {/* Missing Server Key Notice */}
        {backendOnline === true && !hasLiveGemini && (
          <div className="px-5 py-2.5 bg-amber-500/10 border-b border-amber-400/20 text-amber-200 text-xs flex items-center justify-between gap-3">
            <span>
              Server <code className="px-1 py-0.5 rounded bg-black/30">GEMINI_API_KEY</code> is not set yet.
              Design Studio works immediately; add a session key for live Gemini chat.
            </span>
            <button
              type="button"
              onClick={() => setShowKeyPanel(true)}
              className="shrink-0 font-semibold text-amber-300 underline hover:text-amber-100"
            >
              Add Key
            </button>
          </div>
        )}

        {/* Messages / 3D Showcase Area */}
        <div className="chat-scroll flex-1 px-4 sm:px-6 py-5 overflow-y-auto space-y-5">
          {messages.length === 0 && !isLoading && (
            <div className="min-h-full flex flex-col items-center justify-center text-center py-4">
              {/* Interactive 3D AI Agent Portrait Stage */}
              <AgentAvatar3D isThinking={isLoading} isDesignMode={mode === 'design'} />

              <h2 className="mt-3 text-xl sm:text-2xl font-bold tracking-tight text-white">
                Meet Your 3D AI Agent
              </h2>
              <p className="mt-1.5 text-sm text-slate-400 max-w-lg">
                Hover the 3D hologram above, switch between <span className="text-cyan-300">Neural Chat</span> and{' '}
                <span className="text-fuchsia-300">Design Studio</span>, or launch a prompt below.
              </p>

              {/* 3D Tilt Command Deck */}
              <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-3 w-full max-w-2xl perspective-1000">
                {PROMPT_DECK.map((card) => (
                  <button
                    key={card.title}
                    type="button"
                    onClick={() => {
                      setMode(card.mode);
                      void sendPrompt(card.prompt, card.mode);
                    }}
                    className="group text-left p-3.5 rounded-2xl border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] hover:border-cyan-400/45 transition-all duration-200 hover:-translate-y-1 hover:shadow-[0_14px_30px_rgba(6,182,212,0.16)]"
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span
                        className={`text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full ${
                          card.mode === 'design'
                            ? 'bg-fuchsia-500/20 text-fuchsia-300 border border-fuchsia-400/30'
                            : 'bg-cyan-500/15 text-cyan-300 border border-cyan-400/30'
                        }`}
                      >
                        {card.category}
                      </span>
                      <span className="text-xs text-slate-500 group-hover:text-cyan-300 transition-colors">
                        Run →
                      </span>
                    </div>
                    <p className="text-sm font-semibold text-white">{card.title}</p>
                    <p className="text-xs text-slate-400 mt-0.5 line-clamp-1">{card.prompt}</p>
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
                className={`animate-msg-3d flex items-end gap-2.5 ${
                  isUser ? 'justify-end' : 'justify-start'
                }`}
              >
                {!isUser && !isSystem && (
                  <img
                    src="/agent-avatar.jpg"
                    alt="AI Agent"
                    className="h-8 w-8 rounded-xl object-cover border border-cyan-400/40 shadow-[0_0_12px_rgba(34,211,238,0.25)] shrink-0 mb-1"
                  />
                )}

                <div
                  className={`group relative max-w-[85%] md:max-w-[75%] px-4 py-3 rounded-2xl border transition-transform ${
                    isUser
                      ? 'bg-gradient-to-br from-cyan-500/90 via-indigo-600/95 to-indigo-700/95 text-white border-cyan-300/30 rounded-br-sm shadow-[0_10px_28px_rgba(6,182,212,0.22)]'
                      : isSystem
                        ? 'bg-rose-500/15 text-rose-200 border-rose-400/35 rounded-bl-sm'
                        : 'bg-slate-800/75 text-slate-100 border-white/10 rounded-bl-sm shadow-[0_10px_30px_rgba(2,6,23,0.4)]'
                  }`}
                >
                  {!isUser && !isSystem && (
                    <div className="flex items-center justify-between gap-4 mb-1.5 pb-1.5 border-b border-white/10">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-cyan-300">
                        {msg.intent === 'design' ? 'Design Studio' : 'AI Agent'}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopyMessage(msg.id, msg.content)}
                        className="text-[11px] text-slate-400 hover:text-cyan-300 transition-colors"
                      >
                        {copiedId === msg.id ? 'Copied!' : 'Copy'}
                      </button>
                    </div>
                  )}

                  {isUser ? (
                    <p className="text-sm whitespace-pre-wrap break-words">{msg.content}</p>
                  ) : (
                    <MessageContent content={msg.content} />
                  )}

                  {msg.visualOutputUrl && (
                    <div className="mt-3 pt-3 border-t border-white/10">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-[11px] font-semibold text-fuchsia-300 uppercase tracking-wider">
                          3D Concept Render
                        </span>
                        <button
                          type="button"
                          onClick={() => setExpandedImage(msg.visualOutputUrl || null)}
                          className="text-[11px] font-medium text-cyan-300 hover:text-cyan-200 underline"
                        >
                          Expand View
                        </button>
                      </div>

                      {!failedImages[msg.id] ? (
                        <button
                          type="button"
                          onClick={() => setExpandedImage(msg.visualOutputUrl || null)}
                          className="block w-full overflow-hidden rounded-xl border border-white/15 bg-slate-950/80 hover:border-cyan-400/50 transition-all hover:scale-[1.01]"
                        >
                          <img
                            src={msg.visualOutputUrl}
                            alt="Generated design preview"
                            onError={() =>
                              setFailedImages((prev) => ({ ...prev, [msg.id]: true }))
                            }
                            className="w-full h-auto"
                          />
                        </button>
                      ) : (
                        <div className="p-3 rounded-xl bg-slate-950/60 text-xs text-slate-400">
                          Preview image could not be loaded directly.
                        </div>
                      )}

                      <a
                        href={msg.visualOutputUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs font-medium text-cyan-300 hover:underline mt-2 inline-block"
                      >
                        Open Full SVG Asset →
                      </a>
                    </div>
                  )}

                  <div
                    className={`mt-1.5 text-[10px] ${
                      isUser
                        ? 'text-cyan-100/80 text-right'
                        : isSystem
                          ? 'text-rose-300/80'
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
            <div className="animate-msg-3d flex items-center gap-3 justify-start">
              <img
                src="/agent-avatar.jpg"
                alt="AI Agent"
                className="h-8 w-8 rounded-xl object-cover border border-cyan-400/50 shrink-0"
              />
              <div className="flex items-center gap-3 bg-slate-800/80 border border-cyan-400/25 text-cyan-200 px-4 py-3 rounded-2xl rounded-bl-sm">
                <HoloCube3D fast sizeClass="w-4 h-4" />
                <span className="text-sm animate-pulse">Processing in 3D neural core...</span>
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Upgraded Holographic Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSendMessage();
          }}
          className="px-4 sm:px-5 py-3.5 border-t border-white/10 bg-slate-950/75"
        >
          {/* Mode Switcher Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-white/5 border border-white/10">
              {(['auto', 'chat', 'design'] as AgentMode[]).map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => setMode(item)}
                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-lg capitalize transition-all ${
                    mode === item
                      ? item === 'design'
                        ? 'bg-fuchsia-500/25 text-fuchsia-200 border border-fuchsia-400/40'
                        : 'bg-cyan-500/25 text-cyan-200 border border-cyan-400/40'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {item === 'design' ? 'Design Studio' : item === 'chat' ? 'Neural Chat' : 'Auto'}
                </button>
              ))}
            </div>

            <span className="text-[11px] text-slate-500">
              {input.length}/8000 • Enter to send, Shift+Enter for newline
            </span>
          </div>

          <div className="flex items-end gap-2">
            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              maxLength={8000}
              placeholder={
                mode === 'design'
                  ? 'Describe a logo, poster, banner, or UI concept to generate...'
                  : 'Ask anything or type "Design a ..." to generate a 3D concept preview...'
              }
              aria-label="Message input"
              className="flex-1 resize-none px-4 py-2.5 text-sm bg-slate-900/90 text-white placeholder-slate-400 border border-white/15 rounded-2xl focus:outline-none focus:ring-2 focus:ring-cyan-400/70 focus:border-transparent disabled:opacity-50"
              disabled={isLoading}
            />

            {speechSupported && (
              <button
                type="button"
                onClick={handleToggleVoice}
                disabled={isLoading}
                title={isListening ? 'Stop voice input' : 'Speak prompt'}
                aria-label={isListening ? 'Stop voice input' : 'Start voice input'}
                className={`px-3 py-2.5 rounded-2xl border text-xs font-medium transition-all shrink-0 ${
                  isListening
                    ? 'border-rose-400/60 bg-rose-500/20 text-rose-200 animate-pulse'
                    : 'border-white/15 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white'
                }`}
              >
                {isListening ? 'Listening...' : 'Mic'}
              </button>
            )}

            <button
              type="submit"
              disabled={isLoading || !input.trim()}
              className="px-5 py-2.5 text-sm font-semibold rounded-2xl bg-gradient-to-r from-cyan-500 to-indigo-600 text-white hover:from-cyan-400 hover:to-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed shadow-[0_6px_22px_rgba(6,182,212,0.3)] transition-all shrink-0"
            >
              Send
            </button>
          </div>
        </form>
      </section>

      <DesignPreviewModal
        imageUrl={expandedImage}
        onClose={() => setExpandedImage(null)}
      />
    </>
  );
};

export default ChatWindow;
