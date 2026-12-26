"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Activity, ArrowRight, Plus } from "lucide-react";
import { api } from "@/lib/api";
import type { Conversation } from "@/lib/types";
import { StatusBadge } from "@/components/StatusBadge";

export default function LiveConversationsPage() {
  const [conversations, setConversations] = useState<Conversation[]>([]);

  useEffect(() => {
    api
      .listConversations("running")
      .then(setConversations)
      .catch(() => setConversations([]));
  }, []);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold">Live Conversations</h2>
          <p className="text-sm text-muted">
            Monitor autonomous multi-agent sessions currently running.
          </p>
        </div>
        <Link
          href="/conversations/new"
          className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 px-4 py-2 text-xs font-medium text-white"
        >
          <Plus className="h-4 w-4" /> New Arena
        </Link>
      </div>

      {conversations.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-surface p-12 text-center">
          <Activity className="mx-auto h-10 w-10 text-muted/60" />
          <h3 className="mt-3 text-sm font-semibold">No running arenas</h3>
          <p className="mt-1 text-xs text-muted">
            Start a new conversation to watch two Gemini agents communicate live.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {conversations.map((c) => (
            <div
              key={c.id}
              className="rounded-xl border border-border bg-surface p-5"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-semibold">{c.title}</h3>
                <StatusBadge status={c.status} />
              </div>
              <p className="mt-2 line-clamp-2 text-xs text-muted">{c.topic}</p>
              <div className="mt-4 flex items-center justify-between text-xs text-muted">
                <span>
                  Round {c.current_round}/
                  {c.max_rounds === 0 ? "∞" : c.max_rounds}
                </span>
                <Link
                  href={`/conversations/${c.id}`}
                  className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
                >
                  Open Live Room <ArrowRight className="h-3 w-3" />
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
