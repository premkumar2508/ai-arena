export interface GeminiModelOption {
  id: string;
  display_name: string;
  category: "gemini-4" | "live" | "tts" | "gemini" | string;
  methods?: string[];
}

export const FALLBACK_GEMINI_MODELS: GeminiModelOption[] = [
  { id: "gemini-4-hydrogen", display_name: "Gemini 4 Hydrogen (Fast & Smart)", category: "gemini-4" },
  { id: "gemini-4-neon", display_name: "Gemini 4 Neon (Fast Reasoning)", category: "gemini-4" },
  { id: "gemini-4-carbon", display_name: "Gemini 4 Carbon (Frontier)", category: "gemini-4" },
  { id: "gemini-4-argon", display_name: "Gemini 4 Argon (Deep Research)", category: "gemini-4" },
  { id: "gemini-4-live", display_name: "Gemini 4 Live (Live API Voice & Chat)", category: "live" },
  { id: "gemini-3.8-flash-tts", display_name: "Gemini 3.8 Flash TTS (Voice)", category: "tts" },
  { id: "gemini-3.5-flash-lite", display_name: "Gemini 3.5 Flash-Lite", category: "gemini" },
];
