"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, KeyRound, Loader2, Shield } from "lucide-react";
import { api } from "@/lib/api";
import type { SystemStatus } from "@/lib/types";
import { useTheme } from "@/components/ThemeProvider";

export default function SettingsPage() {
  const { theme, toggleTheme } = useTheme();
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkMsg, setCheckMsg] = useState<string | null>(null);

  useEffect(() => {
    api.getStatus().then(setStatus).catch(() => setStatus(null));
  }, []);

  const handleTest = async () => {
    setChecking(true);
    setCheckMsg(null);
    try {
      const res = await api.validateProvider();
      setCheckMsg(`Connection verified successfully using ${res.model}.`);
    } catch (err) {
      setCheckMsg(err instanceof Error ? err.message : "Validation failed");
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h2 className="text-xl font-bold">Settings</h2>
        <p className="text-sm text-muted">
          Manage appearance, Gemini API connectivity, and security status.
        </p>
      </div>

      <div className="rounded-2xl border border-border bg-surface p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold">Appearance</h3>
            <p className="text-xs text-muted">
              Switch between dark (default) and light themes.
            </p>
          </div>
          <button
            onClick={toggleTheme}
            className="rounded-lg border border-border bg-surface-2 px-4 py-2 text-xs font-medium capitalize"
          >
            Current: {theme} (Switch)
          </button>
        </div>
      </div>

      <div className="rounded-2xl border border-border bg-surface p-6 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <KeyRound className="h-4 w-4 text-accent" /> AI Provider Status (Google
          Gemini)
        </div>
        <div className="grid gap-3 text-xs sm:grid-cols-2">
          <div className="rounded-lg bg-surface-2 p-3">
            <div className="text-muted">API Key Status</div>
            <div className="mt-1 font-semibold">
              {status?.gemini_configured
                ? "Configured in backend/.env"
                : "Missing — add to backend/.env"}
            </div>
          </div>
          <div className="rounded-lg bg-surface-2 p-3">
            <div className="text-muted">Default Model</div>
            <div className="mt-1 font-semibold">
              {status?.gemini_model || "gemini-3.5-flash-lite"}
            </div>
          </div>
        </div>
        <button
          onClick={handleTest}
          disabled={checking}
          className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50"
        >
          {checking ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5" />
          )}
          Test Gemini Connection
        </button>
        {checkMsg && <p className="text-xs text-muted">{checkMsg}</p>}
      </div>

      <div className="rounded-2xl border border-border bg-surface p-6 space-y-2">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Shield className="h-4 w-4 text-emerald-400" /> Security
        </div>
        <p className="text-xs text-muted">
          Your <code>GEMINI_API_KEY</code> is read exclusively on the Go backend
          from <code>backend/.env</code>. It is never exposed in frontend code,
          API responses, or git commits (listed in <code>.gitignore</code>).
        </p>
      </div>
    </div>
  );
}
