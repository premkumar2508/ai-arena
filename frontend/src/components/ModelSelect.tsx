"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import {
  FALLBACK_GEMINI_MODELS,
  type GeminiModelOption,
} from "@/lib/models";

let cachedModels: GeminiModelOption[] | null = null;
let inflightPromise: Promise<GeminiModelOption[]> | null = null;

export function useGeminiModels() {
  const [models, setModels] = useState<GeminiModelOption[]>(
    cachedModels || FALLBACK_GEMINI_MODELS
  );

  useEffect(() => {
    if (cachedModels) {
      setModels(cachedModels);
      return;
    }
    if (!inflightPromise) {
      inflightPromise = api
        .listModels()
        .then((res) => {
          const list =
            res.models && res.models.length > 0
              ? res.models
              : FALLBACK_GEMINI_MODELS;
          cachedModels = list;
          return list;
        })
        .catch(() => FALLBACK_GEMINI_MODELS)
        .finally(() => {
          inflightPromise = null;
        });
    }
    inflightPromise.then(setModels);
  }, []);

  return models;
}

interface ModelSelectProps {
  value: string;
  onChange: (modelId: string) => void;
  className?: string;
  title?: string;
  /** Hide TTS-only models (use for agent conversation/brain selectors). */
  chatOnly?: boolean;
  /** Show only voice-capable models (TTS + Live API, use in Voice Settings). */
  voiceOnly?: boolean;
}

export function ModelSelect({
  value,
  onChange,
  className = "w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs outline-none focus:border-blue-500",
  title,
  chatOnly = false,
  voiceOnly = false,
}: ModelSelectProps) {
  const models = useGeminiModels();
  const [customMode, setCustomMode] = useState(false);

  const grouped: Record<string, GeminiModelOption[]> = voiceOnly
    ? {
        "Live API (Audio Models)": models.filter((m) => m.category === "live"),
        "Gemini TTS (Voice Synthesis)": models.filter(
          (m) => m.category === "tts"
        ),
      }
    : {
        "Gemini 4 (Chat)": models.filter((m) => m.category === "gemini-4"),
        "Live API (Voice & Chat)": models.filter((m) => m.category === "live"),
        "OpenRouter Free Models (:free)": models.filter(
          (m) => m.category === "openrouter-free"
        ),
        "OpenRouter (GPT / Claude / DeepSeek / Llama)": models.filter(
          (m) => m.category === "openrouter"
        ),
        "All Other Gemini Models": models.filter(
          (m) =>
            m.category !== "gemini-4" &&
            m.category !== "live" &&
            m.category !== "tts" &&
            m.category !== "openrouter-free" &&
            m.category !== "openrouter"
        ),
        ...(chatOnly
          ? {}
          : {
              "Voice / TTS Only (Use in Voice Settings)": models.filter(
                (m) => m.category === "tts"
              ),
            }),
      };

  const hasValue = models.some((m) => m.id === value);

  if (customMode) {
    return (
      <div className="flex gap-1.5 w-full">
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Enter any Gemini model ID..."
          className={className}
          autoFocus
        />
        <button
          type="button"
          onClick={() => setCustomMode(false)}
          className="shrink-0 rounded-lg border border-border bg-surface-2 px-2 text-[11px] text-muted hover:text-text"
        >
          List
        </button>
      </div>
    );
  }

  return (
    <select
      value={value}
      title={title}
      onChange={(e) => {
        if (e.target.value === "__custom__") {
          setCustomMode(true);
          return;
        }
        onChange(e.target.value);
      }}
      className={className}
    >
      {!hasValue && value && <option value={value}>{value}</option>}
      {Object.entries(grouped).map(([label, list]) =>
        list.length > 0 ? (
          <optgroup key={label} label={label}>
            {list.map((m) => (
              <option key={m.id} value={m.id}>
                {m.id} — {m.display_name}
              </option>
            ))}
          </optgroup>
        ) : null
      )}
      <optgroup label="Custom">
        <option value="__custom__">Type custom model ID...</option>
      </optgroup>
    </select>
  );
}
