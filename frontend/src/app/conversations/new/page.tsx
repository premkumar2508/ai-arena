"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Bot, Rocket, Sparkles } from "lucide-react";
import { api } from "@/lib/api";
import { ModelSelect } from "@/components/ModelSelect";
import type { Agent } from "@/lib/types";

const MODES = [
  { id: "natural_chat", label: "Natural Human Chat (Blind — No Topic)" },
  { id: "debate", label: "Debate" },
  { id: "collaboration", label: "Collaboration" },
  { id: "problem_solving", label: "Problem Solving" },
  { id: "brainstorming", label: "Brainstorming" },
  { id: "research", label: "Research Discussion" },
];

export default function NewConversationPage() {
  const router = useRouter();
  const [agents, setAgents] = useState<Agent[]>([]);
  const [title, setTitle] = useState("");
  const [topic, setTopic] = useState("");
  const [agentAId, setAgentAId] = useState("");
  const [agentBId, setAgentBId] = useState("");
  const [modelA, setModelA] = useState("");
  const [modelB, setModelB] = useState("");
  const [mode, setMode] = useState("natural_chat");
  const [maxRounds, setMaxRounds] = useState(5);
  const [maxTokens, setMaxTokens] = useState(512);
  const [autoContinue, setAutoContinue] = useState(true);
  const [enableSummary, setEnableSummary] = useState(true);
  const [allowHuman, setAllowHuman] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .listAgents()
      .then((list) => {
        setAgents(list);
        if (list.length >= 2) {
          setAgentAId(list[0].id);
          setAgentBId(list[1].id);
          setModelA(list[0].model);
          setModelB(list[1].model);
        }
      })
      .catch((err) => setError(err.message));
  }, []);

  const agentA = agents.find((a) => a.id === agentAId);
  const agentB = agents.find((a) => a.id === agentBId);

  const isNatural = mode === "natural_chat";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if ((!isNatural && !title.trim()) || (!isNatural && !topic.trim()) || !agentAId || !agentBId) {
      setError(
        isNatural
          ? "Please select both agents."
          : "Please fill in title, topic, and select both agents."
      );
      return;
    }
    setSubmitting(true);
    try {
      if (agentA && modelA && modelA !== agentA.model) {
        await api.updateAgent(agentA.id, { ...agentA, model: modelA });
      }
      if (agentB && modelB && modelB !== agentB.model) {
        await api.updateAgent(agentB.id, { ...agentB, model: modelB });
      }
      const res = await api.createConversation({
        title: title.trim() || "Blind Human Chat",
        topic: topic.trim(),
        mode,
        agent_a_id: agentAId,
        agent_b_id: agentBId,
        max_rounds: Number(maxRounds),
        max_output_tokens: Number(maxTokens),
        response_timeout_sec: 60,
        auto_continue: autoContinue,
        enable_summary: enableSummary,
        allow_human_intervene: allowHuman,
        max_requests: Number(maxRounds) === 0 ? 0 : Number(maxRounds) * 2 + 4,
        auto_start: true,
      });
      router.push(`/conversations/${res.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create conversation");
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h2 className="text-xl font-bold">Create Conversation</h2>
        <p className="text-sm text-muted">
          Configure two independent Gemini agents and launch an autonomous
          discussion.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-sm text-rose-300">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        <div className="rounded-2xl border border-border bg-surface p-6 space-y-5">
          {isNatural && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs text-emerald-300">
              <strong>Blind mode enabled:</strong> Neither participant knows
              they are talking to an AI, sees the other&apos;s name, or gets an
              arena prompt. They will chat casually in short 1–3 sentence
              replies like two real people.
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-medium text-muted">
              Conversation Title {isNatural && "(optional)"}
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={
                isNatural
                  ? "Blind Human Chat"
                  : "e.g., Future of Software Engineering"
              }
              className="w-full rounded-lg border border-border bg-surface-2 px-3.5 py-2.5 text-sm outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-muted">
              {isNatural
                ? "Optional Opening Nudge (leave blank for pure small talk)"
                : "Topic / Prompt"}
            </label>
            <textarea
              rows={isNatural ? 2 : 4}
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder={
                isNatural
                  ? "Leave blank to let them start naturally with \"hi\"..."
                  : "Will artificial intelligence replace software developers?"
              }
              className="w-full rounded-lg border border-border bg-surface-2 px-3.5 py-2.5 text-sm outline-none focus:border-blue-500"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <label className="block text-xs font-medium text-blue-400">
                Agent A (Blue Identity)
              </label>
              <select
                value={agentAId}
                onChange={(e) => {
                  setAgentAId(e.target.value);
                  const found = agents.find((x) => x.id === e.target.value);
                  if (found) setModelA(found.model);
                }}
                className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2.5 text-sm outline-none focus:border-blue-500"
              >
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              <ModelSelect
                value={modelA}
                onChange={setModelA}
                chatOnly
                className="w-full rounded-lg border border-blue-500/30 bg-surface-2 px-3 py-2 text-xs outline-none focus:border-blue-500"
              />
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-medium text-violet-400">
                Agent B (Violet Identity)
              </label>
              <select
                value={agentBId}
                onChange={(e) => {
                  setAgentBId(e.target.value);
                  const found = agents.find((x) => x.id === e.target.value);
                  if (found) setModelB(found.model);
                }}
                className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2.5 text-sm outline-none focus:border-violet-500"
              >
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              <ModelSelect
                value={modelB}
                onChange={setModelB}
                chatOnly
                className="w-full rounded-lg border border-violet-500/30 bg-surface-2 px-3 py-2 text-xs outline-none focus:border-violet-500"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-muted">
                Conversation Mode
              </label>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value)}
                className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2.5 text-sm outline-none focus:border-blue-500"
              >
                {MODES.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-muted">
                Max Rounds
              </label>
              <select
                value={maxRounds}
                onChange={(e) => setMaxRounds(Number(e.target.value))}
                className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2.5 text-sm outline-none focus:border-blue-500"
              >
                {[3, 5, 10, 15, 20].map((r) => (
                  <option key={r} value={r}>
                    {r} rounds
                  </option>
                ))}
                <option value={0}>∞ Unlimited (auto-resumes after reset)</option>
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-muted">
                Max Output Tokens
              </label>
              <input
                type="number"
                min={256}
                max={4096}
                value={maxTokens}
                onChange={(e) => setMaxTokens(Number(e.target.value))}
                className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2.5 text-sm outline-none focus:border-blue-500"
              />
            </div>
          </div>

          {maxRounds === 0 && (
            <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 p-3.5 text-xs text-blue-300">
              <strong>∞ Unlimited mode:</strong> Keeps talking continuously
              until a model hits its quota. When quota runs out, it pauses
              safely, emails you, and <strong>automatically resumes</strong>{" "}
              after the daily quota reset (sending you an email right before it
              restarts).
            </div>
          )}

          <div className="flex flex-wrap gap-5 pt-2 text-xs">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={autoContinue}
                onChange={(e) => setAutoContinue(e.target.checked)}
                className="rounded border-border"
              />
              Enable automatic continuation
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={enableSummary}
                onChange={(e) => setEnableSummary(e.target.checked)}
                className="rounded border-border"
              />
              Generate final AI summary
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={allowHuman}
                onChange={(e) => setAllowHuman(e.target.checked)}
                className="rounded border-border"
              />
              Allow human intervention
            </label>
          </div>
        </div>

        {/* Preview Card */}
        <div className="rounded-2xl border border-border bg-surface-2/60 p-5">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-muted">
            <Sparkles className="h-3.5 w-3.5 text-accent" /> Arena Preview
          </div>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-blue-500/30 bg-blue-500/10 px-3 py-1 font-medium text-blue-400">
              <Bot className="h-4 w-4" /> {agentA?.name || "Agent A"}
            </span>
            <span className="text-xs font-bold uppercase text-muted">vs</span>
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-violet-500/30 bg-violet-500/10 px-3 py-1 font-medium text-violet-400">
              <Bot className="h-4 w-4" /> {agentB?.name || "Agent B"}
            </span>
            <span className="ml-auto text-xs text-muted capitalize">
              {mode.replace("_", " ")} ·{" "}
              {maxRounds === 0 ? "∞ Unlimited" : `${maxRounds} rounds`}
            </span>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-blue-500/20 transition hover:opacity-95 disabled:opacity-50"
          >
            <Rocket className="h-4 w-4" />
            {submitting ? "Launching Arena..." : "Launch AI Conversation"}
          </button>
        </div>
      </form>
    </div>
  );
}
