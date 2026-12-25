"use client";

import { useEffect, useState } from "react";
import { BarChart3, CheckCircle2, XCircle, Zap } from "lucide-react";
import { api } from "@/lib/api";
import type { APIUsage, DashboardStats } from "@/lib/types";

export default function AnalyticsPage() {
  const [summary, setSummary] = useState<DashboardStats | null>(null);
  const [usage, setUsage] = useState<APIUsage[]>([]);
  const [model, setModel] = useState("gemini-3.5-flash-lite");

  useEffect(() => {
    api
      .getAnalytics()
      .then((res) => {
        setSummary(res.summary);
        setUsage(res.recent_usage || []);
        setModel(res.model);
      })
      .catch(() => {});
  }, []);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h2 className="text-xl font-bold">API Usage & Analytics</h2>
        <p className="text-sm text-muted">
          Track Gemini API requests, token consumption, latency, and rate-limit
          events. Default model: <code>{model}</code>.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-border bg-surface p-5">
          <div className="flex items-center justify-between text-xs text-muted">
            Total Requests <Zap className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-3xl font-bold">
            {summary?.api_requests_used ?? 0}
          </div>
        </div>
        <div className="rounded-xl border border-border bg-surface p-5">
          <div className="flex items-center justify-between text-xs text-muted">
            Input Tokens <BarChart3 className="h-4 w-4 text-blue-400" />
          </div>
          <div className="mt-2 text-3xl font-bold">
            {summary?.total_input_tokens ?? 0}
          </div>
        </div>
        <div className="rounded-xl border border-border bg-surface p-5">
          <div className="flex items-center justify-between text-xs text-muted">
            Output Tokens <BarChart3 className="h-4 w-4 text-violet-400" />
          </div>
          <div className="mt-2 text-3xl font-bold">
            {summary?.total_output_tokens ?? 0}
          </div>
        </div>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-border bg-surface-2 text-muted">
            <tr>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium">Model</th>
              <th className="px-4 py-3 font-medium">Input / Output Tokens</th>
              <th className="px-4 py-3 font-medium">Latency</th>
              <th className="px-4 py-3 font-medium">Error</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {usage.length === 0 ? (
              <tr>
                <td
                  colSpan={5}
                  className="px-4 py-8 text-center text-muted"
                >
                  No API usage recorded yet.
                </td>
              </tr>
            ) : (
              usage.map((u) => (
                <tr key={u.id}>
                  <td className="px-4 py-3">
                    {u.status === "ok" ? (
                      <span className="inline-flex items-center gap-1 text-emerald-400">
                        <CheckCircle2 className="h-3.5 w-3.5" /> ok
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-rose-400">
                        <XCircle className="h-3.5 w-3.5" /> {u.status}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">{u.model}</td>
                  <td className="px-4 py-3">
                    {u.input_tokens} / {u.output_tokens}
                  </td>
                  <td className="px-4 py-3">{u.latency_ms}ms</td>
                  <td className="px-4 py-3 text-rose-300 truncate max-w-xs">
                    {u.error_message || "—"}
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
