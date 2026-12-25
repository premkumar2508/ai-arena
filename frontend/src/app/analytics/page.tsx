"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  BarChart3,
  CheckCircle2,
  Clock,
  XCircle,
  Zap,
} from "lucide-react";
import { api } from "@/lib/api";
import type { APIUsage, DashboardStats } from "@/lib/types";

export default function AnalyticsPage() {
  const [summary, setSummary] = useState<DashboardStats | null>(null);
  const [usage, setUsage] = useState<APIUsage[]>([]);
  const [model, setModel] = useState("gemini-3.5-flash-lite");
  const [hovered, setHovered] = useState<APIUsage | null>(null);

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

  // Chronological chart bars (last 24 requests with oldest on the left)
  const chartData = useMemo(() => {
    return [...usage].slice(0, 24).reverse();
  }, [usage]);

  const maxTotalTokens = useMemo(() => {
    const peak = chartData.reduce(
      (max, u) => Math.max(max, u.input_tokens + u.output_tokens),
      0
    );
    return peak > 0 ? peak : 100;
  }, [chartData]);

  // Aggregate tokens & requests per model
  const byModel = useMemo(() => {
    const map = new Map<
      string,
      { model: string; input: number; output: number; count: number }
    >();
    for (const u of usage) {
      const key = u.model || "unknown";
      const cur = map.get(key) || { model: key, input: 0, output: 0, count: 0 };
      cur.input += u.input_tokens;
      cur.output += u.output_tokens;
      cur.count += 1;
      map.set(key, cur);
    }
    return [...map.values()].sort(
      (a, b) => b.input + b.output - (a.input + a.output)
    );
  }, [usage]);

  const maxModelTokens = useMemo(() => {
    const peak = byModel.reduce(
      (max, m) => Math.max(max, m.input + m.output),
      0
    );
    return peak > 0 ? peak : 1;
  }, [byModel]);

  const totalInput = summary?.total_input_tokens ?? 0;
  const totalOutput = summary?.total_output_tokens ?? 0;
  const totalCombined = totalInput + totalOutput;
  const inputPct =
    totalCombined > 0 ? Math.round((totalInput / totalCombined) * 100) : 50;
  const outputPct = totalCombined > 0 ? 100 - inputPct : 50;

  const avgLatency = useMemo(() => {
    const valid = usage.filter((u) => u.latency_ms > 0);
    if (!valid.length) return 0;
    return Math.round(
      valid.reduce((sum, u) => sum + u.latency_ms, 0) / valid.length
    );
  }, [usage]);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h2 className="text-xl font-bold">API Usage & Analytics</h2>
        <p className="text-sm text-muted">
          Track Gemini API requests, token consumption, latency, and rate-limit
          events. Default model: <code>{model}</code>.
        </p>
      </div>

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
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
          <div className="mt-2 text-3xl font-bold text-blue-400">
            {totalInput.toLocaleString()}
          </div>
        </div>
        <div className="rounded-xl border border-border bg-surface p-5">
          <div className="flex items-center justify-between text-xs text-muted">
            Output Tokens <BarChart3 className="h-4 w-4 text-violet-400" />
          </div>
          <div className="mt-2 text-3xl font-bold text-violet-400">
            {totalOutput.toLocaleString()}
          </div>
        </div>
        <div className="rounded-xl border border-border bg-surface p-5">
          <div className="flex items-center justify-between text-xs text-muted">
            Avg Latency <Clock className="h-4 w-4 text-cyan-400" />
          </div>
          <div className="mt-2 text-3xl font-bold">
            {avgLatency > 0 ? `${avgLatency}ms` : "—"}
          </div>
        </div>
      </div>

      {/* Input vs Output Consumption Split Bar */}
      <div className="rounded-2xl border border-border bg-surface p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Activity className="h-4 w-4 text-accent" /> Token Consumption Split
          </div>
          <div className="text-xs text-muted">
            Total:{" "}
            <strong className="text-text">
              {totalCombined.toLocaleString()} tokens
            </strong>
          </div>
        </div>

        <div className="flex h-4 w-full overflow-hidden rounded-full bg-surface-2">
          <div
            className="h-full bg-gradient-to-r from-blue-600 to-blue-400 transition-all duration-500"
            style={{ width: `${totalCombined > 0 ? inputPct : 0}%` }}
            title={`Input: ${totalInput.toLocaleString()} (${inputPct}%)`}
          />
          <div
            className="h-full bg-gradient-to-r from-violet-500 to-fuchsia-500 transition-all duration-500"
            style={{ width: `${totalCombined > 0 ? outputPct : 0}%` }}
            title={`Output: ${totalOutput.toLocaleString()} (${outputPct}%)`}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted">
          <span className="inline-flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-sm bg-blue-500" />
            Input (Prompt):{" "}
            <strong className="text-text">
              {totalInput.toLocaleString()} ({inputPct}%)
            </strong>
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-sm bg-violet-500" />
            Output (Response):{" "}
            <strong className="text-text">
              {totalOutput.toLocaleString()} ({outputPct}%)
            </strong>
          </span>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid gap-5 lg:grid-cols-3">
        {/* Stacked Token Bar Chart (Recent Requests) */}
        <div className="lg:col-span-2 rounded-2xl border border-border bg-surface p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold">
                Token Consumption per Request
              </h3>
              <p className="text-[11px] text-muted">
                Last {chartData.length} requests (oldest → newest). Hover any
                bar for details.
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-muted">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-blue-500" /> Input
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-violet-500" /> Output
              </span>
            </div>
          </div>

          {chartData.length === 0 ? (
            <div className="flex h-56 items-center justify-center rounded-xl border border-dashed border-border text-xs text-muted">
              Run a conversation to see your token consumption bar chart here.
            </div>
          ) : (
            <div className="relative">
              {/* Hover Tooltip */}
              <div className="mb-2 flex min-h-[28px] items-center justify-between rounded-lg bg-surface-2 px-3 py-1.5 text-[11px]">
                {hovered ? (
                  <>
                    <span className="font-medium text-text truncate max-w-[45%]">
                      {hovered.model}
                    </span>
                    <span className="text-muted">
                      In:{" "}
                      <strong className="text-blue-400">
                        {hovered.input_tokens}
                      </strong>{" "}
                      · Out:{" "}
                      <strong className="text-violet-400">
                        {hovered.output_tokens}
                      </strong>{" "}
                      · Total:{" "}
                      <strong className="text-text">
                        {hovered.input_tokens + hovered.output_tokens}
                      </strong>
                      {hovered.latency_ms > 0
                        ? ` · ${hovered.latency_ms}ms`
                        : ""}
                    </span>
                  </>
                ) : (
                  <span className="text-muted">
                    Hover over a bar to inspect exact token usage &amp; latency
                  </span>
                )}
              </div>

              {/* Chart Plot */}
              <div className="flex h-56 items-end gap-1.5 border-b border-l border-border px-2 pb-1 pt-4">
                {chartData.map((u, idx) => {
                  const total = u.input_tokens + u.output_tokens;
                  const totalHeightPct =
                    total > 0 ? Math.max((total / maxTotalTokens) * 100, 3) : 2;
                  const inShare = total > 0 ? (u.input_tokens / total) * 100 : 0;
                  const outShare =
                    total > 0 ? (u.output_tokens / total) * 100 : 0;
                  const isError = u.status !== "ok";

                  return (
                    <div
                      key={u.id}
                      onMouseEnter={() => setHovered(u)}
                      onMouseLeave={() => setHovered(null)}
                      className="group relative flex h-full flex-1 flex-col items-center justify-end cursor-pointer"
                    >
                      <div
                        className={`flex w-full max-w-[28px] flex-col justify-end overflow-hidden rounded-t-md transition-opacity ${
                          hovered && hovered.id !== u.id
                            ? "opacity-45"
                            : "opacity-100"
                        } ${isError ? "bg-rose-500/70" : ""}`}
                        style={{ height: `${totalHeightPct}%` }}
                      >
                        {!isError && (
                          <>
                            <div
                              className="w-full bg-gradient-to-t from-violet-600 to-violet-400"
                              style={{ height: `${outShare}%` }}
                            />
                            <div
                              className="w-full bg-gradient-to-t from-blue-600 to-blue-400"
                              style={{ height: `${inShare}%` }}
                            />
                          </>
                        )}
                      </div>
                      <span className="sr-only">Request {idx + 1}</span>
                    </div>
                  );
                })}
              </div>
              <div className="mt-1.5 flex justify-between text-[10px] text-muted">
                <span>Oldest</span>
                <span>Peak: {maxTotalTokens.toLocaleString()} tok</span>
                <span>Latest</span>
              </div>
            </div>
          )}
        </div>

        {/* Model Breakdown Horizontal Bars */}
        <div className="rounded-2xl border border-border bg-surface p-5 space-y-4">
          <div>
            <h3 className="text-sm font-semibold">Tokens by Model</h3>
            <p className="text-[11px] text-muted">
              Breakdown from your recent {usage.length} requests.
            </p>
          </div>

          {byModel.length === 0 ? (
            <div className="flex h-48 items-center justify-center rounded-xl border border-dashed border-border text-xs text-muted">
              No model data yet.
            </div>
          ) : (
            <div className="space-y-4">
              {byModel.map((m) => {
                const tot = m.input + m.output;
                const widthPct =
                  tot > 0 ? Math.max((tot / maxModelTokens) * 100, 4) : 2;
                const inShare = tot > 0 ? (m.input / tot) * 100 : 0;
                const outShare = tot > 0 ? (m.output / tot) * 100 : 0;

                return (
                  <div key={m.model} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate font-medium" title={m.model}>
                        {m.model}
                      </span>
                      <span className="shrink-0 text-[11px] text-muted">
                        {tot.toLocaleString()} tok · {m.count} req
                      </span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-surface-2">
                      <div
                        className="flex h-full overflow-hidden rounded-full transition-all duration-500"
                        style={{ width: `${widthPct}%` }}
                      >
                        <div
                          className="h-full bg-blue-500"
                          style={{ width: `${inShare}%` }}
                        />
                        <div
                          className="h-full bg-violet-500"
                          style={{ width: `${outShare}%` }}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Detailed Table */}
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
                <td colSpan={5} className="px-4 py-8 text-center text-muted">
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
