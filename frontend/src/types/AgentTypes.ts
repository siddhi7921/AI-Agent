export type MessageRole = 'user' | 'agent' | 'system';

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
}

export interface BackendHealthStatus {
  online: boolean;
  geminiConfigured: boolean;
}
