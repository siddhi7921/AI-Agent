export type MessageRole = 'user' | 'agent' | 'system';

export type AgentMode = 'auto' | 'chat' | 'design';

export interface ChatHistoryItem {
  role: 'user' | 'agent';
  content: string;
}

export interface AgentMessage {
  id: string;
  role: MessageRole;
  content: string;
  visualOutputUrl?: string;
  intent?: 'chat' | 'design';
  timestamp: string;
}

export interface AgentResponse {
  message: string;
  designResultUrl?: string;
  intent?: 'chat' | 'design';
  sessionId?: string;
}

export interface ChatRequestPayload {
  user_input: string;
  session_id: string;
  mode?: AgentMode;
  history?: ChatHistoryItem[];
}

export interface BackendHealthStatus {
  online: boolean;
  geminiConfigured: boolean;
}
