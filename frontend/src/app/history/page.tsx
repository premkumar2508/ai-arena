"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Download, Trash2, Volume2 } from "lucide-react";
import { api } from "@/lib/api";
import type { Conversation } from "@/lib/types";
import { StatusBadge } from "@/components/StatusBadge";

const FILTERS = ["all", "running", "paused", "completed", "failed"];

export default function HistoryPage() {
  const [filter, setFilter] = useState("all");
  const [conversations, setConversations] = useState<Conversation[]>([]);

  const load = (status: string) => {
    api
      .listConversations(status)
      .then(setConversations)
      .catch(() => setConversations([]));
  };

  useEffect(() => {
    load(filter);
  }, [filter]);

  const handleDelete = async (id: string) => {
    if (!confirm("Delete this conversation and its messages?")) return;
    await api.deleteConversation(id);
    load(filter);
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Conversation History</h2>
          <p className="text-sm text-muted">
            Browse, export, resume, or delete past multi-agent discussions.
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium capitalize transition ${
                filter === f
                  ? "bg-blue-600 text-white"
                  : "border border-border bg-surface text-muted hover:text-text"
              }`}
            >
              {f}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-border bg-surface-2 text-xs text-muted">
            <tr>
              <th className="px-4 py-3 font-medium">Title</th>
              <th className="px-4 py-3 font-medium">Agents</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium">Rounds</th>
              <th className="px-4 py-3 font-medium text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {conversations.length === 0 ? (
              <tr>
                <td
                  colSpan={5}
                  className="px-4 py-10 text-center text-xs text-muted"
                >
                  No conversations match this filter.
                </td>
              </tr>
            ) : (
              conversations.map((c) => (
                <tr key={c.id} className="hover:bg-surface-2/50">
                  <td className="px-4 py-3">
                    <Link
                      href={`/conversations/${c.id}`}
                      className="font-medium hover:text-accent"
                    >
                      {c.title}
                    </Link>
                    <div className="line-clamp-1 text-xs text-muted">
                      {c.topic}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs text-muted">
                    {c.agent_a?.name} vs {c.agent_b?.name}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={c.status} />
                  </td>
                  <td className="px-4 py-3 text-xs text-muted">
                    {c.current_round}/{c.max_rounds === 0 ? "∞" : c.max_rounds}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-2">
                      <Link
                        href={`/voice?id=${c.id}`}
                        className="rounded-md p-1.5 text-violet-400 hover:bg-violet-500/10"
                        title="Read Aloud in Voice Call"
                      >
                        <Volume2 className="h-4 w-4" />
                      </Link>
                      <a
                        href={api.exportUrl(c.id)}
                        className="rounded-md p-1.5 text-muted hover:bg-surface-2 hover:text-text"
                        title="Export Markdown"
                      >
                        <Download className="h-4 w-4" />
                      </a>
                      <button
                        onClick={() => handleDelete(c.id)}
                        className="rounded-md p-1.5 text-muted hover:bg-rose-500/10 hover:text-rose-400"
                        title="Delete"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
