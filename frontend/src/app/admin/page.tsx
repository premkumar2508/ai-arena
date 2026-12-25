"use client";

import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Clock,
  KeyRound,
  Loader2,
  Mail,
  RefreshCw,
  ShieldCheck,
  Users,
  XCircle,
  Zap,
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/components/AuthProvider";

interface AdminOverview {
  summary: {
    total_users: number;
    pending_users: number;
    approved_users: number;
    rejected_users: number;
    requests_today: number;
    tokens_today: number;
    daily_request_limit: number;
    email_alerts_enabled: boolean;
  };
  users: Array<{
    email: string;
    name: string;
    approval_status: "approved" | "pending" | "rejected";
    created_at: string;
    total_requests: number;
    requests_today: number;
    tokens_today: number;
    conversations: number;
    has_custom_key: boolean;
    is_admin: boolean;
  }>;
  today_by_model: Array<{
    user_label: string;
    model: string;
    requests: number;
    tokens: number;
    daily_limit: number;
    percent_used: number;
    remaining: number;
  }>;
}

export default function AdminPage() {
  const { isAdmin, loading: authLoading } = useAuth();
  const [data, setData] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyEmail, setBusyEmail] = useState<string | null>(null);
  const [sendingReport, setSendingReport] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getAdminOverview();
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Access denied");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!authLoading && isAdmin) {
      load();
    } else if (!authLoading && !isAdmin) {
      setLoading(false);
    }
  }, [authLoading, isAdmin]);

  const handleStatus = async (
    email: string,
    status: "approved" | "rejected" | "pending"
  ) => {
    setBusyEmail(email);
    setNotice(null);
    setError(null);
    try {
      await api.setAdminUserStatus(email, status);
      setNotice(`Updated ${email} → ${status}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update user");
    } finally {
      setBusyEmail(null);
    }
  };

  const handleSendReport = async () => {
    setSendingReport(true);
    setNotice(null);
    setError(null);
    try {
      const res = await api.sendDailyReport();
      setNotice(
        res.sent
          ? `Daily usage report sent to ${res.to}.`
          : "Email alerts are not configured yet (set RESEND_API_KEY on Render)."
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send report");
    } finally {
      setSendingReport(false);
    }
  };

  // Hide admin UI completely if a non-admin visits /admin directly
  if (!authLoading && !isAdmin) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center text-center">
        <div className="text-4xl font-bold text-muted">404</div>
        <p className="mt-2 text-sm text-muted">This page could not be found.</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-400">
            <ShieldCheck className="h-3 w-3" /> Private Admin Console
          </div>
          <h2 className="mt-1 text-xl font-bold">Users, Approvals & Quotas</h2>
          <p className="text-xs text-muted">
            Visible only to the administrator account. Approve/reject users and
            monitor daily model consumption live.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={load}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-2 text-xs font-medium text-muted hover:text-text"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
          <button
            onClick={handleSendReport}
            disabled={sendingReport}
            className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 px-4 py-2 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-50"
          >
            {sendingReport ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Mail className="h-3.5 w-3.5" />
            )}
            Send Daily Report Now
          </button>
        </div>
      </div>

      {notice && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs text-emerald-300">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs text-rose-300">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="flex h-48 items-center justify-center text-sm text-muted">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-accent" /> Loading
          admin overview...
        </div>
      ) : data ? (
        <>
          {/* Summary KPIs */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-border bg-surface p-5">
              <div className="flex items-center justify-between text-xs text-muted">
                Total Users <Users className="h-4 w-4 text-blue-400" />
              </div>
              <div className="mt-2 text-3xl font-bold">
                {data.summary.total_users}
              </div>
              <div className="mt-1 text-[11px] text-muted">
                {data.summary.approved_users} approved ·{" "}
                {data.summary.rejected_users} rejected
              </div>
            </div>
            <div className="rounded-xl border border-border bg-surface p-5">
              <div className="flex items-center justify-between text-xs text-muted">
                Pending Approval <Clock className="h-4 w-4 text-amber-400" />
              </div>
              <div className="mt-2 text-3xl font-bold text-amber-400">
                {data.summary.pending_users}
              </div>
            </div>
            <div className="rounded-xl border border-border bg-surface p-5">
              <div className="flex items-center justify-between text-xs text-muted">
                Requests Today <Zap className="h-4 w-4 text-emerald-400" />
              </div>
              <div className="mt-2 text-3xl font-bold">
                {data.summary.requests_today}
              </div>
              <div className="mt-1 text-[11px] text-muted">
                Limit: {data.summary.daily_request_limit} req/day/model
              </div>
            </div>
            <div className="rounded-xl border border-border bg-surface p-5">
              <div className="flex items-center justify-between text-xs text-muted">
                Tokens Today <ShieldCheck className="h-4 w-4 text-violet-400" />
              </div>
              <div className="mt-2 text-3xl font-bold text-violet-400">
                {data.summary.tokens_today.toLocaleString()}
              </div>
            </div>
          </div>

          {/* Users Management Table */}
          <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
            <div className="border-b border-border px-5 py-3.5 text-sm font-semibold">
              Registered Users
            </div>
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-surface-2 text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">User</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Key Source</th>
                  <th className="px-4 py-3 font-medium">Today</th>
                  <th className="px-4 py-3 font-medium">Total</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.users.map((u) => (
                  <tr key={u.email} className="hover:bg-surface-2/40">
                    <td className="px-4 py-3">
                      <div className="font-semibold">
                        {u.name || "—"}
                        {u.is_admin && (
                          <span className="ml-2 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400">
                            ADMIN
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-muted">{u.email}</div>
                    </td>
                    <td className="px-4 py-3">
                      {u.approval_status === "approved" ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-400">
                          <CheckCircle2 className="h-3 w-3" /> Approved
                        </span>
                      ) : u.approval_status === "pending" ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-400">
                          <Clock className="h-3 w-3" /> Pending
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/30 bg-rose-500/10 px-2.5 py-0.5 text-[11px] font-medium text-rose-400">
                          <XCircle className="h-3 w-3" /> Rejected
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-[11px] text-muted">
                      {u.has_custom_key ? (
                        <span className="inline-flex items-center gap-1 text-accent">
                          <KeyRound className="h-3 w-3" /> Custom Key
                        </span>
                      ) : (
                        "Platform Key"
                      )}
                    </td>
                    <td className="px-4 py-3 text-[11px]">
                      <div>{u.requests_today} req</div>
                      <div className="text-muted">
                        {u.tokens_today.toLocaleString()} tok
                      </div>
                    </td>
                    <td className="px-4 py-3 text-[11px] text-muted">
                      <div>{u.total_requests} req</div>
                      <div>{u.conversations} chats</div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {!u.is_admin && (
                        <div className="inline-flex items-center gap-1.5">
                          {u.approval_status !== "approved" && (
                            <button
                              disabled={busyEmail === u.email}
                              onClick={() => handleStatus(u.email, "approved")}
                              className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-400 hover:bg-emerald-500/20 disabled:opacity-40"
                            >
                              Approve
                            </button>
                          )}
                          {u.approval_status !== "rejected" && (
                            <button
                              disabled={busyEmail === u.email}
                              onClick={() => handleStatus(u.email, "rejected")}
                              className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-400 hover:bg-rose-500/20 disabled:opacity-40"
                            >
                              {u.approval_status === "approved"
                                ? "Revoke"
                                : "Reject"}
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Today's Per-User Per-Model Breakdown */}
          <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
            <div className="border-b border-border px-5 py-3.5 text-sm font-semibold">
              Today&apos;s Usage by User & Model (UTC)
            </div>
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-surface-2 text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">User</th>
                  <th className="px-4 py-3 font-medium">Model</th>
                  <th className="px-4 py-3 font-medium">Requests</th>
                  <th className="px-4 py-3 font-medium">Quota Used / Left</th>
                  <th className="px-4 py-3 font-medium text-right">Tokens</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.today_by_model.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-4 py-8 text-center text-muted"
                    >
                      No API usage recorded today yet.
                    </td>
                  </tr>
                ) : (
                  data.today_by_model.map((m, idx) => {
                    const barColor =
                      m.percent_used >= 85
                        ? "bg-rose-500"
                        : m.percent_used >= 60
                          ? "bg-amber-500"
                          : "bg-blue-500";
                    return (
                      <tr key={`${m.user_label}-${m.model}-${idx}`}>
                        <td className="px-4 py-3">{m.user_label}</td>
                        <td className="px-4 py-3 text-accent">{m.model}</td>
                        <td className="px-4 py-3">
                          {m.requests} / {m.daily_limit}
                        </td>
                        <td className="px-4 py-3 min-w-[160px]">
                          <div className="mb-1 text-[11px] text-muted">
                            {m.percent_used.toFixed(1)}% used · {m.remaining}{" "}
                            left
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
                            <div
                              className={`h-full rounded-full ${barColor}`}
                              style={{
                                width: `${Math.min(m.percent_used, 100)}%`,
                              }}
                            />
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-medium text-violet-400">
                          {m.tokens.toLocaleString()}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </div>
  );
}
