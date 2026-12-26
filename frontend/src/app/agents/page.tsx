"use client";

import { useEffect, useState } from "react";
import { Bot, Plus, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { ModelSelect } from "@/components/ModelSelect";
import type { Agent } from "@/lib/types";

export default function AgentStudioPage() {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [role, setRole] = useState("Custom");
  const [model, setModel] = useState("gemini-4-hydrogen");
  const [accentColor, setAccentColor] = useState("blue");
  const [personality, setPersonality] = useState("");
  const [instructions, setInstructions] = useState("");
  const [temperature, setTemperature] = useState(0.7);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    api
      .listAgents()
      .then(setAgents)
      .catch((err) => setError(err.message));
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.createAgent({
        name,
        role,
        model,
        accent_color: accentColor,
        personality,
        system_instructions: instructions,
        temperature,
        max_tokens: 1024,
        provider: "gemini",
        response_style: "analytical",
      });
      setName("");
      setPersonality("");
      setInstructions("");
      setShowForm(false);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create agent");
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.deleteAgent(id);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete agent");
    }
  };

  const handleModelChange = async (agent: Agent, newModel: string) => {
    try {
      await api.updateAgent(agent.id, { ...agent, model: newModel });
      setAgents((prev) =>
        prev.map((a) => (a.id === agent.id ? { ...a, model: newModel } : a))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update model");
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Agent Studio</h2>
          <p className="text-sm text-muted">
            Configure independent Gemini agent identities, system instructions,
            and reasoning styles.
          </p>
        </div>
        <button
          onClick={() => setShowForm(!showForm)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 px-4 py-2 text-xs font-medium text-white"
        >
          <Plus className="h-4 w-4" /> Create Custom Agent
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
          {error}
        </div>
      )}

      {showForm && (
        <form
          onSubmit={handleCreate}
          className="rounded-2xl border border-border bg-surface p-6 space-y-4"
        >
          <h3 className="text-sm font-semibold">New Custom Agent</h3>
          <div className="grid gap-4 sm:grid-cols-3">
            <input
              required
              placeholder="Agent Name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm outline-none focus:border-blue-500"
            />
            <input
              placeholder="Role (e.g., Strategist)"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className="rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm outline-none focus:border-blue-500"
            />
            <div>
              <ModelSelect
                value={model}
                onChange={setModel}
                chatOnly
                className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <input
            placeholder="Short personality summary"
            value={personality}
            onChange={(e) => setPersonality(e.target.value)}
            className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm outline-none focus:border-blue-500"
          />

          <textarea
            required
            rows={4}
            placeholder="System instructions defining how this agent thinks, argues, and responds..."
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm outline-none focus:border-blue-500"
          />

          <div className="flex flex-wrap items-center gap-4 text-xs">
            <label className="flex items-center gap-2">
              Temperature: <strong>{temperature}</strong>
              <input
                type="range"
                min={0}
                max={1.5}
                step={0.1}
                value={temperature}
                onChange={(e) => setTemperature(Number(e.target.value))}
              />
            </label>
            <select
              value={accentColor}
              onChange={(e) => setAccentColor(e.target.value)}
              className="rounded-lg border border-border bg-surface-2 px-2.5 py-1.5 text-xs"
            >
              <option value="blue">Blue</option>
              <option value="violet">Violet</option>
              <option value="cyan">Cyan</option>
              <option value="indigo">Indigo</option>
            </select>
            <button
              type="submit"
              className="ml-auto rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-500"
            >
              Save Agent
            </button>
          </div>
        </form>
      )}

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {agents.map((a) => (
          <div
            key={a.id}
            className="flex flex-col justify-between rounded-xl border border-border bg-surface p-5"
          >
            <div>
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500/20 to-violet-500/20 text-accent">
                    <Bot className="h-5 w-5" />
                  </div>
                  <div>
                    <h4 className="text-sm font-semibold">{a.name}</h4>
                    <span className="text-[11px] text-muted">{a.role}</span>
                  </div>
                </div>
                {!a.is_preset && (
                  <button
                    onClick={() => handleDelete(a.id)}
                    className="rounded-md p-1.5 text-muted hover:bg-rose-500/10 hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <p className="mt-3 text-xs text-muted line-clamp-3">
                {a.personality || a.system_instructions}
              </p>
            </div>

            <div className="mt-4 flex items-center justify-between gap-2 border-t border-border pt-3 text-[11px] text-muted">
              <ModelSelect
                value={a.model}
                onChange={(newModel) => handleModelChange(a, newModel)}
                chatOnly
                className="min-w-0 flex-1 rounded-md border border-border bg-surface-2 px-2 py-1 text-[11px] text-text outline-none focus:border-blue-500"
                title="Change agent Gemini model"
              />
              <span className="shrink-0">temp {a.temperature}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
