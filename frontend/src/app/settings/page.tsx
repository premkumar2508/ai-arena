"use client";

import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Shield,
  Trash2,
} from "lucide-react";
import { api } from "@/lib/api";
import type { SystemStatus } from "@/lib/types";
import { useTheme } from "@/components/ThemeProvider";

export default function SettingsPage() {
  const { theme, toggleTheme } = useTheme();
  const [status, setStatus] = useState<SystemStatus | null>(null);

  // Gemini BYOK
  const [hasCustomKey, setHasCustomKey] = useState(false);
  const [keyPreview, setKeyPreview] = useState("");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [savingKey, setSavingKey] = useState(false);
  const [keyMsg, setKeyMsg] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  // OpenRouter BYOK
  const [hasCustomORKey, setHasCustomORKey] = useState(false);
  const [orKeyPreview, setORKeyPreview] = useState("");
  const [orPlatformReady, setORPlatformReady] = useState(false);
  const [orKeyInput, setORKeyInput] = useState("");
  const [showORKey, setShowORKey] = useState(false);
  const [savingORKey, setSavingORKey] = useState(false);
  const [orKeyMsg, setORKeyMsg] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);
  const [testingOR, setTestingOR] = useState(false);
  const [orTestMsg, setORTestMsg] = useState<string | null>(null);

  const [checking, setChecking] = useState(false);
  const [checkMsg, setCheckMsg] = useState<string | null>(null);

  const loadSettings = () => {
    api.getStatus().then(setStatus).catch(() => setStatus(null));
    api
      .getSettings()
      .then((s) => {
        setHasCustomKey(s.has_custom_key);
        setKeyPreview(s.key_preview);
        setHasCustomORKey(Boolean(s.has_custom_openrouter_key));
        setORKeyPreview(s.openrouter_key_preview || "");
        setORPlatformReady(Boolean(s.openrouter_platform_ready));
      })
      .catch(() => {});
  };

  useEffect(() => {
    loadSettings();
  }, []);

  const handleSaveKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiKeyInput.trim()) return;
    setSavingKey(true);
    setKeyMsg(null);
    try {
      const res = await api.saveAPIKey(apiKeyInput.trim());
      setHasCustomKey(res.has_custom_key);
      setKeyPreview(res.key_preview);
      setApiKeyInput("");
      setKeyMsg({
        type: "ok",
        text: `Custom Gemini API key saved & encrypted (${res.key_preview}). All your Gemini chats and voice calls will now use your key.`,
      });
    } catch (err) {
      setKeyMsg({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to save key",
      });
    } finally {
      setSavingKey(false);
    }
  };

  const handleRemoveKey = async () => {
    if (!confirm("Remove your custom Gemini API key and use the platform default?")) {
      return;
    }
    setSavingKey(true);
    setKeyMsg(null);
    try {
      await api.deleteAPIKey();
      setHasCustomKey(false);
      setKeyPreview("");
      setKeyMsg({
        type: "ok",
        text: "Custom Gemini key removed. Switched back to platform default key.",
      });
    } catch (err) {
      setKeyMsg({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to remove key",
      });
    } finally {
      setSavingKey(false);
    }
  };

  const handleSaveORKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orKeyInput.trim()) return;
    setSavingORKey(true);
    setORKeyMsg(null);
    try {
      const res = await api.saveOpenRouterKey(orKeyInput.trim());
      setHasCustomORKey(res.has_custom_openrouter_key);
      setORKeyPreview(res.openrouter_key_preview);
      setORKeyInput("");
      setORKeyMsg({
        type: "ok",
        text: `OpenRouter API key saved & encrypted (${res.openrouter_key_preview}). Pick any OpenRouter model (e.g., Llama, DeepSeek, Claude, GPT) in Agent Studio or Create Conversation!`,
      });
    } catch (err) {
      setORKeyMsg({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to save OpenRouter key",
      });
    } finally {
      setSavingORKey(false);
    }
  };

  const handleRemoveORKey = async () => {
    if (!confirm("Remove your custom OpenRouter API key?")) return;
    setSavingORKey(true);
    setORKeyMsg(null);
    try {
      await api.deleteOpenRouterKey();
      setHasCustomORKey(false);
      setORKeyPreview("");
      setORKeyMsg({ type: "ok", text: "Custom OpenRouter key removed." });
    } catch (err) {
      setORKeyMsg({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to remove OpenRouter key",
      });
    } finally {
      setSavingORKey(false);
    }
  };

  const handleTest = async () => {
    setChecking(true);
    setCheckMsg(null);
    try {
      const res = await api.validateProvider();
      setCheckMsg(
        `Gemini connection verified using ${res.model} (${
          hasCustomKey ? "your custom key" : "platform default key"
        }).`
      );
    } catch (err) {
      setCheckMsg(err instanceof Error ? err.message : "Validation failed");
    } finally {
      setChecking(false);
    }
  };

  const handleTestOR = async () => {
    setTestingOR(true);
    setORTestMsg(null);
    try {
      await api.validateOpenRouter();
      setORTestMsg(
        `OpenRouter key verified successfully (${
          hasCustomORKey ? "your custom key" : "platform default key"
        }).`
      );
    } catch (err) {
      setORTestMsg(err instanceof Error ? err.message : "Validation failed");
    } finally {
      setTestingOR(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h2 className="text-xl font-bold">Settings</h2>
        <p className="text-sm text-muted">
          Manage appearance, your own Gemini & OpenRouter API keys, and security
          status.
        </p>
      </div>

      {/* Appearance */}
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

      {/* Custom Per-User Gemini API Key */}
      <div className="rounded-2xl border border-border bg-surface p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <KeyRound className="h-4 w-4 text-accent" /> Your Custom Gemini API
            Key
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
              hasCustomKey
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                : "border-border bg-surface-2 text-muted"
            }`}
          >
            <Lock className="h-3 w-3" />
            {hasCustomKey
              ? `Active: ${keyPreview}`
              : "Using platform default key"}
          </span>
        </div>

        <p className="text-xs text-muted">
          Optional: Paste your own free Gemini API key from{" "}
          <a
            href="https://aistudio.google.com/apikey"
            target="_blank"
            rel="noreferrer"
            className="text-accent hover:underline"
          >
            Google AI Studio
          </a>{" "}
          for Gemini chat models and <strong>Gemini 4 Live</strong> voice calls.
          Encrypted with <strong>AES-256-GCM</strong>.
        </p>

        <form onSubmit={handleSaveKey} className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <input
              type={showKey ? "text" : "password"}
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder={
                hasCustomKey
                  ? "Enter a new key to replace your saved key..."
                  : "AIzaSy..."
              }
              autoComplete="off"
              className="w-full rounded-lg border border-border bg-surface-2 px-3.5 py-2.5 pr-10 text-sm outline-none focus:border-blue-500"
            />
            <button
              type="button"
              onClick={() => setShowKey((s) => !s)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-text"
              aria-label="Toggle visibility"
            >
              {showKey ? (
                <EyeOff className="h-4 w-4" />
              ) : (
                <Eye className="h-4 w-4" />
              )}
            </button>
          </div>
          <button
            type="submit"
            disabled={savingKey || !apiKeyInput.trim()}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 px-4 py-2.5 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-40"
          >
            {savingKey && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Save Gemini Key
          </button>
          {hasCustomKey && (
            <button
              type="button"
              onClick={handleRemoveKey}
              disabled={savingKey}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium text-rose-400 hover:bg-rose-500/20 disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" /> Remove
            </button>
          )}
        </form>

        {keyMsg && (
          <div
            className={`rounded-lg border p-3 text-xs ${
              keyMsg.type === "ok"
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                : "border-rose-500/30 bg-rose-500/10 text-rose-300"
            }`}
          >
            {keyMsg.text}
          </div>
        )}
      </div>

      {/* Custom Per-User OpenRouter API Key */}
      <div className="rounded-2xl border border-border bg-surface p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <KeyRound className="h-4 w-4 text-violet-400" /> OpenRouter API Key
            (GPT · Claude · DeepSeek · Llama · Free Models)
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
              hasCustomORKey
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                : orPlatformReady
                  ? "border-blue-500/30 bg-blue-500/10 text-blue-400"
                  : "border-border bg-surface-2 text-muted"
            }`}
          >
            <Lock className="h-3 w-3" />
            {hasCustomORKey
              ? `Active: ${orKeyPreview}`
              : orPlatformReady
                ? "Platform key active"
                : "Not configured"}
          </span>
        </div>

        <p className="text-xs text-muted">
          Get a free key from{" "}
          <a
            href="https://openrouter.ai/keys"
            target="_blank"
            rel="noreferrer"
            className="text-accent hover:underline"
          >
            openrouter.ai/keys
          </a>{" "}
          to unlock <strong>:free</strong> models (Llama 3.3, DeepSeek R1, Qwen
          3, Gemma 3) plus GPT-4o and Claude 3.5. Any model ID with a{" "}
          <code>/</code> automatically routes through OpenRouter!
        </p>

        <form onSubmit={handleSaveORKey} className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <input
              type={showORKey ? "text" : "password"}
              value={orKeyInput}
              onChange={(e) => setORKeyInput(e.target.value)}
              placeholder={
                hasCustomORKey
                  ? "Enter a new key to replace your OpenRouter key..."
                  : "sk-or-v1-..."
              }
              autoComplete="off"
              className="w-full rounded-lg border border-border bg-surface-2 px-3.5 py-2.5 pr-10 text-sm outline-none focus:border-violet-500"
            />
            <button
              type="button"
              onClick={() => setShowORKey((s) => !s)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-text"
              aria-label="Toggle visibility"
            >
              {showORKey ? (
                <EyeOff className="h-4 w-4" />
              ) : (
                <Eye className="h-4 w-4" />
              )}
            </button>
          </div>
          <button
            type="submit"
            disabled={savingORKey || !orKeyInput.trim()}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-violet-600 to-fuchsia-600 px-4 py-2.5 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-40"
          >
            {savingORKey && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Save OpenRouter Key
          </button>
          {hasCustomORKey && (
            <button
              type="button"
              onClick={handleRemoveORKey}
              disabled={savingORKey}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium text-rose-400 hover:bg-rose-500/20 disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" /> Remove
            </button>
          )}
        </form>

        {orKeyMsg && (
          <div
            className={`rounded-lg border p-3 text-xs ${
              orKeyMsg.type === "ok"
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                : "border-rose-500/30 bg-rose-500/10 text-rose-300"
            }`}
          >
            {orKeyMsg.text}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            onClick={handleTestOR}
            disabled={testingOR}
            className="inline-flex items-center gap-2 rounded-lg border border-violet-500/30 bg-violet-500/10 px-4 py-2 text-xs font-medium text-violet-300 hover:bg-violet-500/20 disabled:opacity-50"
          >
            {testingOR ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <CheckCircle2 className="h-3.5 w-3.5" />
            )}
            Test OpenRouter Key
          </button>
          {orTestMsg && <span className="text-xs text-muted">{orTestMsg}</span>}
        </div>
      </div>

      {/* Gemini Connection Check */}
      <div className="rounded-2xl border border-border bg-surface p-6 space-y-4">
        <div className="text-sm font-semibold">
          Connection Check (Google Gemini)
        </div>
        <div className="grid gap-3 text-xs sm:grid-cols-2">
          <div className="rounded-lg bg-surface-2 p-3">
            <div className="text-muted">Active Key Source</div>
            <div className="mt-1 font-semibold">
              {hasCustomKey
                ? `Custom Key (${keyPreview})`
                : status?.gemini_configured
                  ? "Platform default (backend/.env)"
                  : "Not configured — add your key above"}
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

      {/* Security */}
      <div className="rounded-2xl border border-border bg-surface p-6 space-y-2">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Shield className="h-4 w-4 text-emerald-400" /> Security
        </div>
        <p className="text-xs text-muted">
          All Gemini and OpenRouter API keys are used exclusively on the Go
          backend. Custom keys are encrypted at rest with{" "}
          <strong>AES-256-GCM</strong> and are never returned in API responses.
        </p>
      </div>
    </div>
  );
}
