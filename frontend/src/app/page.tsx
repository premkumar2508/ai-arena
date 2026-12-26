"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  Activity,
  ArrowRight,
  Bot,
  MessageSquare,
  Plus,
  Sparkles,
  Zap,
} from "lucide-react";
import { api } from "@/lib/api";
import type { Conversation, DashboardStats, SystemStatus } from "@/lib/types";
import { StatusBadge } from "@/components/StatusBadge";

export default function DashboardPage() {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      api.getStats(),
      api.listConversations(),
      api.getStatus(),
    ])
      .then(([s, c, st]) => {
        setStats(s);
        setConversations(c);
        setStatus(st);
      })
      .catch((err) => setError(err.message));
  }, []);

  const statCards = [
    {
      label: "Total Conversations",
      value: stats?.total_conversations ?? "—",
      icon: MessageSquare,
      accent: "from-blue-500/20 to-blue-600/5 text-blue-400",
    },
    {
      label: "Active Agents",
      value: stats?.active_agents ?? "—",
      icon: Bot,
      accent: "from-violet-500/20 to-violet-600/5 text-violet-400",
    },
    {
      label: "Total Messages",
      value: stats?.total_messages ?? "—",
      icon: Activity,
      accent: "from-cyan-500/20 to-cyan-600/5 text-cyan-400",
    },
    {
      label: "API Requests Used",
      value: stats?.api_requests_used ?? "—",
      icon: Zap,
      accent: "from-emerald-500/20 to-emerald-600/5 text-emerald-400",
    },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* Hero Header */}
      <div className="flex flex-col gap-4 rounded-2xl border border-border bg-gradient-to-br from-surface via-surface to-blue-950/20 p-6 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="mb-1 inline-flex items-center gap-1.5 rounded-full border border-blue-500/20 bg-blue-500/10 px-2.5 py-0.5 text-[11px] font-medium text-accent">
            <Sparkles className="h-3 w-3" /> Autonomous Multi-Agent Platform
          </div>
          <h2 className="text-2xl font-bold tracking-tight">
            Welcome to AI Arena
          </h2>
          <p className="mt-1 text-sm text-muted">
            Observe intelligence interact, challenge and collaborate.
          </p>
        </div>
        <Link
          href="/conversations/new"
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 px-5 py-2.5 text-sm font-medium text-white shadow-lg shadow-blue-500/20 transition hover:opacity-95"
        >
          <Plus className="h-4 w-4" /> Start New Conversation
        </Link>
      </div>

      {/* Config Notice if Gemini key not set */}
      {status && !status.gemini_configured && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
          <strong className="font-semibold">Gemini API key not configured.</strong>{" "}
          Add your free key to <code>backend/.env</code> as{" "}
          <code>GEMINI_API_KEY=...</code> and restart the Go backend to run live
          autonomous debates.
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-300">
          Unable to reach backend API: {error}. Start PostgreSQL and the Go
          backend on port 8080.
        </div>
      )}

      {/* Stats Grid */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {statCards.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              className="rounded-xl border border-border bg-surface p-5 transition hover:border-blue-500/30"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-muted">
                  {card.label}
                </span>
                <div
                  className={`flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br ${card.accent}`}
                >
                  <Icon className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-3 text-3xl font-bold tracking-tight">
                {card.value}
              </div>
            </div>
          );
        })}
      </div>

      {/* Recent & Live Conversations */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold">Live & Recent Conversations</h3>
          <Link
            href="/history"
            className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
          >
            View all <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        {conversations.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border bg-surface p-10 text-center">
            <Bot className="mx-auto h-10 w-10 text-muted/60" />
            <h4 className="mt-3 text-sm font-semibold">No conversations yet</h4>
            <p className="mt-1 text-xs text-muted">
              Create your first two-agent debate or collaboration session to
              watch Gemini agents reason autonomously.
            </p>
            <Link
              href="/conversations/new"
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-500"
            >
              <Plus className="h-3.5 w-3.5" /> Launch First Arena
            </Link>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {conversations.slice(0, 6).map((c) => (
              <div
                key={c.id}
                className="flex flex-col justify-between rounded-xl border border-border bg-surface p-5 transition hover:border-blue-500/30"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h4 className="font-semibold leading-snug">{c.title}</h4>
                    <StatusBadge status={c.status} />
                  </div>
                  <p className="mt-1.5 line-clamp-2 text-xs text-muted">
                    {c.topic}
                  </p>

                  <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
                    <span className="rounded-md border border-blue-500/30 bg-blue-500/10 px-2 py-0.5 text-blue-400">
                      {c.agent_a?.name || "Agent A"}
                    </span>
                    <span className="text-muted">vs</span>
                    <span className="rounded-md border border-violet-500/30 bg-violet-500/10 px-2 py-0.5 text-violet-400">
                      {c.agent_b?.name || "Agent B"}
                    </span>
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-border pt-3 text-xs text-muted">
                  <span>
                    Round {c.current_round} /{" "}
                    {c.max_rounds === 0 ? "∞" : c.max_rounds} · {c.message_count}{" "}
                    msgs
                  </span>
                  <Link
                    href={`/conversations/${c.id}`}
                    className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
                  >
                    View conversation <ArrowRight className="h-3 w-3" />
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
