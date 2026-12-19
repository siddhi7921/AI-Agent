import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  callAgentApi,
  checkBackendHealth,
  getSessionId,
  resetSession,
} from '../services/agentApi';
import { AgentMessage, AgentMode, ChatHistoryItem } from '../types/AgentTypes';
import { AgentAvatar3D, HoloCube3D } from './AgentAvatar3D';
import { DesignPreviewModal } from './DesignPreviewModal';
import type {
  AgentExecState,
  CameraPreset,
  ShaderIntensity,
} from './HolographicCanvas';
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

const QUICK_CHIPS: Array<{ label: string; prompt: string; mode: AgentMode }> = [
  { label: 'Neon Logo', prompt: 'Design a futuristic 3D neon gaming logo', mode: 'design' },
  { label: 'SaaS Banner', prompt: 'Create a sleek dark-mode SaaS launch banner', mode: 'design' },
  { label: 'AI News', prompt: 'What are the latest AI and technology news headlines today?', mode: 'chat' },
  { label: 'FastAPI Code', prompt: 'Write a clean FastAPI middleware example in Python', mode: 'chat' },
];

const EXEC_STATE_META: Record<
  AgentExecState,
  { label: string; dotClass: string; badgeClass: string }
> = {
  ready: {
    label: 'Ready',
    dotClass: 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]',
    badgeClass: 'border-emerald-400/25 bg-emerald-500/10 text-emerald-200',
  },
  thinking: {
    label: 'Thinking',
    dotClass: 'bg-cyan-400 animate-pulse shadow-[0_0_8px_rgba(34,211,238,0.85)]',
    badgeClass: 'border-cyan-400/35 bg-cyan-500/15 text-cyan-200',
  },
  tool_call: {
    label: 'Tool Call',
    dotClass: 'bg-amber-400 animate-pulse shadow-[0_0_8px_rgba(251,191,36,0.85)]',
    badgeClass: 'border-amber-400/35 bg-amber-500/15 text-amber-200',
  },
  rendering: {
    label: 'Rendering Hologram',
    dotClass: 'bg-fuchsia-400 animate-ping shadow-[0_0_8px_rgba(232,121,249,0.85)]',
    badgeClass: 'border-fuchsia-400/35 bg-fuchsia-500/15 text-fuchsia-200',
  },
  error: {
    label: 'Error — Retry',
    dotClass: 'bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.85)]',
    badgeClass: 'border-rose-400/35 bg-rose-500/15 text-rose-200',
  },
};

function playStudioChime(kind: 'send' | 'ready' | 'error') {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    const freq = kind === 'send' ? 520 : kind === 'ready' ? 740 : 240;
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(kind === 'error' ? 160 : freq * 1.18, ctx.currentTime + 0.11);
    gain.gain.setValueAtTime(0.035, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.14);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.15);
  } catch {
    // Ignore audio context failures
  }
}

interface ChatWindowProps {
  cameraPreset: CameraPreset;
  onCameraPresetChange: (preset: CameraPreset) => void;
  onResetView: () => void;
  shaderIntensity: ShaderIntensity;
  onShaderIntensityChange: (intensity: ShaderIntensity) => void;
  agentState: AgentExecState;
  onAgentStateChange: (state: AgentExecState) => void;
  onDesignModeChange: (isDesign: boolean) => void;
}

const ChatWindow: React.FC<ChatWindowProps> = ({
  cameraPreset,
  onCameraPresetChange,
  onResetView,
  shaderIntensity,
  onShaderIntensityChange,
  agentState,
  onAgentStateChange,
  onDesignModeChange,
}) => {
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [input, setInput] = useState('');
  const [mode, setMode] = useState<AgentMode>('auto');
  const [isLoading, setIsLoading] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [audioEnabled, setAudioEnabled] = useState(false);
  const [lastPrompt, setLastPrompt] = useState<{ text: string; mode: AgentMode } | null>(null);
  const [sessionId, setSessionId] = useState<string>(() => getSessionId());
  const [backendOnline, setBackendOnline] = useState<boolean | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedImage, setExpandedImage] = useState<string | null>(null);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);

  useEffect(() => {
    onDesignModeChange(mode === 'design');
  }, [mode, onDesignModeChange]);

  const speechSupported = useMemo(() => getSpeechRecognitionCtor() !== null, []);

  useEffect(() => {
    let active = true;
    checkBackendHealth().then((status) => {
      if (!active) return;
      setBackendOnline(status.online);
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
      setLastPrompt({ text: trimmed, mode: activeMode });
      setIsLoading(true);
      onAgentStateChange('thinking');
      if (audioEnabled) playStudioChime('send');

      const toolTimer = window.setTimeout(() => {
        onAgentStateChange(activeMode === 'design' ? 'rendering' : 'tool_call');
      }, 450);

      try {
        const response = await callAgentApi(trimmed, sessionId, {
          mode: activeMode,
          history,
        });
        window.clearTimeout(toolTimer);
        setBackendOnline(true);

        if (response.designResultUrl) {
          onAgentStateChange('rendering');
          await new Promise((r) => window.setTimeout(r, 250));
        }

        const agentMessage: AgentMessage = {
          id: createMessageId('a'),
          role: 'agent',
          content: response.message,
          visualOutputUrl: response.designResultUrl,
          intent: response.intent,
          timestamp: formatTime(),
        };

        setMessages((prev) => [...prev, agentMessage]);
        onAgentStateChange('ready');
        if (audioEnabled) playStudioChime('ready');
      } catch (error) {
        window.clearTimeout(toolTimer);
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
        onAgentStateChange('error');
        if (audioEnabled) playStudioChime('error');
      } finally {
        setIsLoading(false);
      }
    },
    [audioEnabled, isLoading, messages, mode, onAgentStateChange, sessionId]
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

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  return (
    <>
      <section className="flex flex-col h-[calc(100vh-1.25rem)] sm:h-[calc(100vh-2rem)] max-h-[880px] w-full max-w-4xl mx-auto rounded-3xl border border-white/15 bg-slate-900/55 backdrop-blur-xl shadow-[0_30px_100px_rgba(6,182,212,0.16)] overflow-hidden">
        {/* Top Holo Studio Header */}
        <header className="flex flex-wrap items-center justify-between gap-2.5 px-4 sm:px-5 py-3 border-b border-white/10 bg-slate-950/55">
          <div className="flex items-center gap-3">
            <AgentAvatar3D compact isThinking={isLoading} />
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm sm:text-base font-bold tracking-tight bg-gradient-to-r from-white via-cyan-200 to-indigo-200 bg-clip-text text-transparent">
                  AI-Agent Holo Studio
                </h1>
                <HoloCube3D fast={isLoading} sizeClass="w-4 h-4 hidden sm:block" />
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-300 mt-0.5">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-medium ${EXEC_STATE_META[agentState].badgeClass}`}
                >
                  <span className={`inline-block h-1.5 w-1.5 rounded-full ${EXEC_STATE_META[agentState].dotClass}`} />
                  {EXEC_STATE_META[agentState].label}
                </span>
                <span className="text-slate-400 hidden sm:inline">
                  {backendOnline === false
                    ? 'Backend offline'
                    : backendOnline === true
                      ? 'API online'
                      : 'Connecting...'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {/* Shader Intensity Toggle */}
            <button
              type="button"
              onClick={() => {
                const next: ShaderIntensity =
                  shaderIntensity === 'low'
                    ? 'normal'
                    : shaderIntensity === 'normal'
                      ? 'high'
                      : 'low';
                onShaderIntensityChange(next);
              }}
              title="Cycle hologram shader intensity"
              className="px-2.5 py-1 text-[11px] font-medium rounded-xl border border-white/15 bg-white/5 text-slate-200 hover:bg-white/10 transition-all capitalize"
            >
              FX: {shaderIntensity}
            </button>

            {/* Audio Toggle */}
            <button
              type="button"
              onClick={() => setAudioEnabled((prev) => !prev)}
              title="Toggle subtle HUD audio chimes"
              className={`px-2.5 py-1 text-[11px] font-medium rounded-xl border transition-all ${
                audioEnabled
                  ? 'border-cyan-400/40 bg-cyan-500/20 text-cyan-200'
                  : 'border-white/15 bg-white/5 text-slate-300 hover:bg-white/10'
              }`}
            >
              {audioEnabled ? 'Audio On' : 'Audio Off'}
            </button>

            <button
              type="button"
              onClick={() => void handleResetChat()}
              disabled={isLoading || messages.length === 0}
              className="px-3 py-1 text-[11px] font-medium rounded-xl border border-white/15 bg-white/5 text-slate-200 hover:bg-white/10 disabled:opacity-35 disabled:cursor-not-allowed transition-all"
            >
              New Session
            </button>
          </div>
        </header>

        {/* Camera Preset Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-2 border-b border-white/5 bg-slate-950/35 text-[11px]">
          <div className="flex items-center gap-1" role="group" aria-label="Camera presets">
            <span className="text-slate-400 mr-1 hidden sm:inline">Camera:</span>
            {([
              { id: 'front', label: 'Front' },
              { id: 'isometric', label: 'Isometric' },
              { id: 'orbit', label: 'Free Orbit' },
            ] as Array<{ id: CameraPreset; label: string }>).map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => onCameraPresetChange(preset.id)}
                className={`px-2.5 py-1 rounded-lg font-medium transition-all ${
                  cameraPreset === preset.id
                    ? 'bg-cyan-500/25 text-cyan-200 border border-cyan-400/40'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-white/5 border border-transparent'
                }`}
              >
                {preset.label}
              </button>
            ))}
            <button
              type="button"
              onClick={onResetView}
              className="px-2.5 py-1 rounded-lg font-medium text-slate-300 hover:text-white hover:bg-white/10 border border-white/10 transition-all"
            >
              Reset View
            </button>
          </div>
          {cameraPreset === 'orbit' && (
            <span className="text-cyan-300/80 hidden md:inline">
              Auto-orbiting • Drag backdrop to inspect
            </span>
          )}
        </div>

        {/* Messages / 3D Showcase Area */}
        <div className="chat-scroll flex-1 flex flex-col px-4 sm:px-6 py-4 overflow-y-auto space-y-4">
          {messages.length === 0 && !isLoading && (
            <div className="my-auto flex flex-col items-center text-center py-2">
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
                    className={`mt-1.5 flex items-center justify-between gap-3 text-[10px] ${
                      isUser
                        ? 'text-cyan-100/80 justify-end'
                        : isSystem
                          ? 'text-rose-300/90'
                          : 'text-slate-400'
                    }`}
                  >
                    <span>{msg.timestamp}</span>
                    {isSystem && lastPrompt && (
                      <button
                        type="button"
                        onClick={() => void sendPrompt(lastPrompt.text, lastPrompt.mode)}
                        disabled={isLoading}
                        className="rounded-md border border-rose-300/40 bg-rose-500/20 px-2 py-0.5 font-semibold text-rose-100 hover:bg-rose-500/35 disabled:opacity-40 transition-colors"
                      >
                        Retry
                      </button>
                    )}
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
                <span className="text-sm animate-pulse">
                  {EXEC_STATE_META[agentState].label}...
                </span>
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
          className="px-4 sm:px-5 py-3 border-t border-white/10 bg-slate-950/65"
        >
          {/* Quick-Action Prompt Chips */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-2 mb-1">
            {QUICK_CHIPS.map((chip) => (
              <button
                key={chip.label}
                type="button"
                disabled={isLoading}
                onClick={() => {
                  setMode(chip.mode);
                  void sendPrompt(chip.prompt, chip.mode);
                }}
                className="shrink-0 px-2.5 py-1 text-[11px] font-medium rounded-full border border-white/10 bg-white/5 text-slate-300 hover:border-cyan-400/45 hover:text-cyan-200 hover:bg-cyan-500/10 disabled:opacity-40 transition-all"
              >
                {chip.label}
              </button>
            ))}
          </div>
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
