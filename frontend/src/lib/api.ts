import type {
  Agent,
  APIUsage,
  Conversation,
  DashboardStats,
  Message,
  SystemStatus,
} from "./types";
import { getAuthToken } from "./auth";

export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:8080";
export const WS_BASE =
  process.env.NEXT_PUBLIC_WS_URL || "ws://localhost:8080";

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const token = path === "/api/status" ? null : await getAuthToken();
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers || {}),
    },
    cache: "no-store",
  });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data.error) msg = data.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.json();
}

export const api = {
  getStatus: () => req<SystemStatus>("/api/status"),
  getMe: () =>
    req<{
      auth_enabled: boolean;
      user: { id: string; email: string; name?: string } | null;
      approval_status: "approved" | "pending" | "rejected";
    }>("/api/me"),
  listModels: () =>
    req<{
      models: Array<{
        id: string;
        display_name: string;
        category: string;
        methods?: string[];
      }>;
      default_model: string;
      default_tts_model: string;
    }>("/api/models"),
  validateProvider: () =>
    req<{ valid: boolean; model: string }>("/api/provider/validate", {
      method: "POST",
    }),
  getSettings: () =>
    req<{
      has_custom_key: boolean;
      key_preview: string;
      preferred_model: string;
      preferred_tts_model: string;
      platform_configured: boolean;
      email_alerts_ready: boolean;
    }>("/api/settings"),
  saveAPIKey: (apiKey: string) =>
    req<{ has_custom_key: boolean; key_preview: string }>(
      "/api/settings/api-key",
      {
        method: "PUT",
        body: JSON.stringify({ api_key: apiKey }),
      }
    ),
  deleteAPIKey: () =>
    req<{ has_custom_key: boolean; key_preview: string }>(
      "/api/settings/api-key",
      { method: "DELETE" }
    ),
  notifyAuthEvent: (event: "signed up" | "signed in") =>
    req<{ sent: boolean; is_new?: boolean }>("/api/auth/notify", {
      method: "POST",
      body: JSON.stringify({ event }),
    }).catch(() => ({ sent: false })),
  getStats: () => req<DashboardStats>("/api/dashboard/stats"),
  getAnalytics: () =>
    req<{ summary: DashboardStats; recent_usage: APIUsage[]; model: string }>(
      "/api/analytics"
    ),

  listAgents: () => req<Agent[]>("/api/agents"),
  createAgent: (data: Partial<Agent>) =>
    req<Agent>("/api/agents", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  updateAgent: (id: string, data: Partial<Agent>) =>
    req<Agent>(`/api/agents/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  deleteAgent: (id: string) =>
    req<{ deleted: boolean }>(`/api/agents/${id}`, { method: "DELETE" }),

  listConversations: (status?: string) =>
    req<Conversation[]>(
      `/api/conversations${status && status !== "all" ? `?status=${status}` : ""}`
    ),
  createConversation: (payload: Record<string, unknown>) =>
    req<{ id: string }>("/api/conversations", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getConversation: (id: string) =>
    req<{ conversation: Conversation; messages: Message[] }>(
      `/api/conversations/${id}`
    ),
  deleteConversation: (id: string) =>
    req<{ deleted: boolean }>(`/api/conversations/${id}`, {
      method: "DELETE",
    }),
  startConversation: (id: string) =>
    req<{ status: string }>(`/api/conversations/${id}/start`, {
      method: "POST",
    }),
  pauseConversation: (id: string) =>
    req<{ status: string }>(`/api/conversations/${id}/pause`, {
      method: "POST",
    }),
  resumeConversation: (id: string) =>
    req<{ status: string }>(`/api/conversations/${id}/resume`, {
      method: "POST",
    }),
  stopConversation: (id: string) =>
    req<{ status: string }>(`/api/conversations/${id}/stop`, {
      method: "POST",
    }),
  intervene: (id: string, content: string, target: "both" | "agent_a" | "agent_b") =>
    req<Message>(`/api/conversations/${id}/intervene`, {
      method: "POST",
      body: JSON.stringify({ content, target }),
    }),
  exportUrl: (id: string) => `${API_BASE}/api/conversations/${id}/export`,
  getWebSocketUrl: async (conversationId: string): Promise<string> => {
    const token = await getAuthToken();
    const q = new URLSearchParams({ conversation_id: conversationId });
    if (token) q.set("token", token);
    return `${WS_BASE}/ws?${q.toString()}`;
  },
  synthesizeSpeech: async (
    text: string,
    voice: string,
    conversationId?: string,
    model?: string
  ): Promise<Blob> => {
    const token = await getAuthToken();
    const res = await fetch(`${API_BASE}/api/tts`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        text,
        voice,
        model: model || "",
        conversation_id: conversationId || "",
      }),
    });
    if (!res.ok) {
      let msg = `TTS failed (${res.status})`;
      try {
        const data = await res.json();
        if (data.error) msg = data.error;
      } catch {
        // ignore
      }
      throw new Error(msg);
    }
    return res.blob();
  },
};
