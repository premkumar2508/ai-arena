export function isSpeechSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

export function stripMarkdownForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/(\*\*|__|\*|_)/g, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+\.\s+/gm, "")
    .replace(/^>\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function pickDefaultVoices(voices: SpeechSynthesisVoice[]): {
  voiceA: string;
  voiceB: string;
} {
  if (!voices.length) return { voiceA: "", voiceB: "" };

  const english = voices.filter((v) => v.lang.toLowerCase().startsWith("en"));
  const pool = english.length >= 2 ? english : voices;

  // Prefer natural/neural/Google/Microsoft voices when available
  const ranked = [...pool].sort((a, b) => {
    const score = (name: string) => {
      const n = name.toLowerCase();
      if (n.includes("natural") || n.includes("neural")) return 3;
      if (n.includes("google") || n.includes("aria") || n.includes("guy")) return 2;
      if (n.includes("microsoft") || n.includes("samantha") || n.includes("daniel")) return 1;
      return 0;
    };
    return score(b.name) - score(a.name);
  });

  const first = ranked[0]?.name || "";
  const second = ranked.find((v) => v.name !== first)?.name || first;
  return { voiceA: first, voiceB: second };
}

export function findVoiceByName(
  voices: SpeechSynthesisVoice[],
  name: string
): SpeechSynthesisVoice | null {
  if (!voices.length) return null;
  if (!name) return voices[0] || null;
  return voices.find((v) => v.name === name) || voices[0] || null;
}

export function formatVoiceLabel(v: SpeechSynthesisVoice): string {
  return `${v.name.replace(/Microsoft |Google /g, "").trim()} (${v.lang})`;
}

export interface GeminiVoiceOption {
  name: string;
  style: string;
}

export const GEMINI_VOICES: GeminiVoiceOption[] = [
  { name: "Puck", style: "Upbeat" },
  { name: "Aoede", style: "Breezy" },
  { name: "Kore", style: "Firm" },
  { name: "Zephyr", style: "Bright" },
  { name: "Charon", style: "Informative" },
  { name: "Fenrir", style: "Excitable" },
  { name: "Leda", style: "Youthful" },
  { name: "Orus", style: "Firm" },
  { name: "Callirrhoe", style: "Easy-going" },
  { name: "Autonoe", style: "Bright" },
  { name: "Achird", style: "Friendly" },
  { name: "Sulafat", style: "Warm" },
  { name: "Enceladus", style: "Breathy" },
  { name: "Iapetus", style: "Clear" },
  { name: "Umbriel", style: "Easy-going" },
  { name: "Algieba", style: "Smooth" },
  { name: "Despina", style: "Smooth" },
  { name: "Gacrux", style: "Mature" },
];

const audioUrlCache = new Map<string, string>();

export function getCachedAudioUrl(voice: string, text: string): string | null {
  return audioUrlCache.get(`${voice}::${text}`) || null;
}

export function setCachedAudioUrl(voice: string, text: string, url: string) {
  audioUrlCache.set(`${voice}::${text}`, url);
}
