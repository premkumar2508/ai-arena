"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  BarChart3,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Pencil,
  X,
  XCircle,
  Zap,
} from "lucide-react";
import { api } from "@/lib/api";
import type { APIUsage, DashboardStats } from "@/lib/types";

interface RateLimitRow {
  model: string;
  display_name: string;
  category: string;
  rpm_limit: number;
  tpm_limit: number;
  rpd_limit: number;
  peak_rpm: number;
  peak_tpm: number;
  rpd_used: number;
  total_used: number;
}

function fmtCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n % 1000 === 0 ? 0 : 2).replace(/\.?0+$/, "")}K`;
  return String(n);
}

function LimitMeter({ used, limit, compact }: { used: number; limit: number; compact?: boolean }) {
  if (limit < 0) {
    return (
      <div className="flex items-center gap-2.5 min-w-[130px]">
        <div className="h-1.5 w-16 overflow-hidden rounded-full bg-surface-2">
          <div
            className="h-full rounded-full bg-emerald-400/80 transition-all"
            style={{ width: used > 0 ? "22%" : "0%" }}
          />
        </div>
        <span className="text-[11px] font-medium tabular-nums text-emerald-400">
          {compact ? fmtCompact(used) : used} / Unlimited
        </span>
      </div>
    );
  }
  const over = limit > 0 ? used > limit : used > 0;
  const pct = limit > 0 ? Math.min((used / limit) * 100, 100) : used > 0 ? 100 : 0;
  const barColor = over
    ? "bg-rose-500"
    : pct >= 80
      ? "bg-amber-400"
      : "bg-slate-300 dark:bg-slate-400";

  return (
    <div className="flex items-center gap-2.5 min-w-[130px]">
      <div className="h-1.5 w-16 overflow-hidden rounded-full bg-surface-2">
        <div
          className={`h-full rounded-full transition-all ${barColor}`}
          style={{ width: `${Math.max(pct, used > 0 ? 8 : 0)}%` }}
        />
      </div>
      <span className={`text-[11px] font-medium tabular-nums ${over ? "text-rose-400" : "text-muted"}`}>
        {compact ? fmtCompact(used) : used} / {compact ? fmtCompact(limit) : limit}
      </span>
    </div>
  );
}

export default function AnalyticsPage() {
  const [summary, setSummary] = useState<DashboardStats | null>(null);
  const [usage, setUsage] = useState<APIUsage[]>([]);
  const [model, setModel] = useState("gemini-3.5-flash-lite");
  const [hovered, setHovered] = useState<APIUsage | null>(null);

  const [days, setDays] = useState<1 | 7 | 28>(28);
  const [rateRows, setRateRows] = useState<RateLimitRow[]>([]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [editingModel, setEditingModel] = useState<string | null>(null);
  const [editRPM, setEditRPM] = useState(0);
  const [editTPM, setEditTPM] = useState(0);
  const [editRPD, setEditRPD] = useState(0);

  const loadRateLimits = (windowDays: 1 | 7 | 28) => {
    api
      .getRateLimits(windowDays)
      .then((res) => {
        setRateRows(res.models || []);
        setIsAdmin(Boolean(res.is_admin));
      })
      .catch(() => {});
  };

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

  useEffect(() => {
    loadRateLimits(days);
  }, [days]);

  const startEdit = (row: RateLimitRow) => {
    setEditingModel(row.model);
    setEditRPM(row.rpm_limit);
    setEditTPM(row.tpm_limit);
    setEditRPD(row.rpd_limit);
  };

  const saveEdit = async (modelId: string) => {
    await api.updateModelLimit({
      model: modelId,
      rpm_limit: Number(editRPM),
      tpm_limit: Number(editTPM),
      rpd_limit: Number(editRPD),
    });
    setEditingModel(null);
    loadRateLimits(days);
  };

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
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">API Usage & Analytics</h2>
          <p className="text-sm text-muted">
            Track real Free-tier RPM / TPM / RPD limits, token consumption, and
            latency. Default model: <code>{model}</code>.
          </p>
        </div>

        <a
          href="https://aistudio.google.com/rate-limit?timeRange=last-28-days&project=gen-lang-client-0217471671"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-2 text-xs font-medium text-muted hover:text-text"
        >
          Google AI Studio <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>

      {/* Google AI Studio–Style Rate Limits Table */}
      <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div>
            <h3 className="text-sm font-semibold">Rate limits by model</h3>
            <p className="text-[11px] text-muted">
              Peak usage compared to your real Google AI Studio Free-tier limits
              over the last {days === 1 ? "day" : `${days} days`}.
            </p>
          </div>
          <div className="inline-flex rounded-lg border border-border bg-surface-2 p-0.5 text-[11px]">
            {([1, 7, 28] as const).map((d) => (
              <button
                key={d}
                onClick={() => setDays(d)}
                className={`rounded-md px-3 py-1 font-medium transition ${
                  days === d
                    ? "bg-surface text-text shadow-sm"
                    : "text-muted hover:text-text"
                }`}
              >
                {d === 1 ? "Today" : `${d} Days`}
              </button>
            ))}
          </div>
        </div>

        <table className="w-full text-left text-xs">
          <thead className="border-b border-border bg-surface-2/60 text-muted">
            <tr>
              <th className="px-5 py-3 font-medium">Model</th>
              <th className="px-4 py-3 font-medium">Category</th>
              <th className="px-4 py-3 font-medium">RPM</th>
              <th className="px-4 py-3 font-medium">TPM</th>
              <th className="px-4 py-3 font-medium">RPD (Today)</th>
              {isAdmin && (
                <th className="px-4 py-3 font-medium text-right">Edit</th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rateRows.map((row) => {
              const isEditing = editingModel === row.model;
              return (
                <tr key={row.model} className="hover:bg-surface-2/30">
                  <td className="px-5 py-3">
                    <div className="font-medium text-text">
                      {row.display_name || row.model}
                    </div>
                    <div className="text-[10px] text-muted">{row.model}</div>
                  </td>
                  <td className="px-4 py-3 text-muted">{row.category}</td>
                  <td className="px-4 py-3">
                    {isEditing ? (
                      <input
                        type="number"
                        value={editRPM}
                        onChange={(e) => setEditRPM(Number(e.target.value))}
                        className="w-20 rounded border border-border bg-surface-2 px-2 py-1 text-xs"
                      />
                    ) : (
                      <LimitMeter used={row.peak_rpm} limit={row.rpm_limit} />
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {isEditing ? (
                      <input
                        type="number"
                        value={editTPM}
                        onChange={(e) => setEditTPM(Number(e.target.value))}
                        className="w-24 rounded border border-border bg-surface-2 px-2 py-1 text-xs"
                      />
                    ) : (
                      <LimitMeter
                        used={row.peak_tpm}
                        limit={row.tpm_limit}
                        compact
                      />
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {isEditing ? (
                      <input
                        type="number"
                        value={editRPD}
                        onChange={(e) => setEditRPD(Number(e.target.value))}
                        className="w-20 rounded border border-border bg-surface-2 px-2 py-1 text-xs"
                      />
                    ) : (
                      <LimitMeter used={row.rpd_used} limit={row.rpd_limit} />
                    )}
                  </td>
                  {isAdmin && (
                    <td className="px-4 py-3 text-right">
                      {isEditing ? (
                        <div className="inline-flex gap-1.5">
                          <button
                            onClick={() => saveEdit(row.model)}
                            className="rounded p-1 text-emerald-400 hover:bg-emerald-500/10"
                            title="Save limits"
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => setEditingModel(null)}
                            className="rounded p-1 text-muted hover:bg-surface-2"
                            title="Cancel"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : (
                        <button
                          onClick={() => startEdit(row)}
                          className="rounded p-1 text-muted hover:bg-surface-2 hover:text-text"
                          title="Edit model limits"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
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
