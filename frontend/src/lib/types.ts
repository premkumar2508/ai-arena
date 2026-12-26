export interface Agent {
  id: string;
  name: string;
  role: string;
  avatar: string;
  accent_color: string;
  provider: string;
  model: string;
  personality: string;
  system_instructions: string;
  response_style: string;
  temperature: number;
  max_tokens: number;
  is_preset: boolean;
  created_at: string;
  updated_at: string;
}

export interface ConversationSettings {
  conversation_id: string;
  max_rounds: number;
  max_output_tokens: number;
  response_timeout_sec: number;
  auto_continue: boolean;
  enable_summary: boolean;
  stop_on_agreement: boolean;
  allow_human_intervene: boolean;
  max_requests: number;
}

export interface Conversation {
  id: string;
  title: string;
  topic: string;
  mode: string;
  status: "running" | "paused" | "completed" | "failed" | "idle";
  agent_a_id: string;
  agent_b_id: string;
  agent_a?: Agent;
  agent_b?: Agent;
  current_round: number;
  max_rounds: number;
  current_turn: string;
  summary?: string;
  error_message?: string;
  auto_resume_enabled?: boolean;
  auto_resume_after?: string | null;
  message_count: number;
  input_tokens: number;
  output_tokens: number;
  api_requests: number;
  settings?: ConversationSettings;
  created_at: string;
  updated_at: string;
}

export interface Message {
  id: string;
  conversation_id: string;
  agent_id?: string;
  sender_role: "agent_a" | "agent_b" | "human" | "system";
  sender_name: string;
  model?: string;
  round_number: number;
  sequence_number: number;
  content: string;
  input_tokens: number;
  output_tokens: number;
  latency_ms: number;
  created_at: string;
}

export interface DashboardStats {
  total_conversations: number;
  running_count: number;
  active_agents: number;
  total_messages: number;
  api_requests_used: number;
  total_input_tokens: number;
  total_output_tokens: number;
}

export interface APIUsage {
  id: string;
  conversation_id?: string;
  agent_id?: string;
  provider: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  latency_ms: number;
  status: string;
  error_message?: string;
  created_at: string;
}

export interface SystemStatus {
  database_connected: boolean;
  gemini_configured: boolean;
  auth_enabled?: boolean;
  gemini_model: string;
  gemini_tts_model?: string;
  gemini_tts_models?: string[];
  available_models: string[];
  gemini_voices?: string[];
}
