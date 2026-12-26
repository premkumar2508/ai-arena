"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  AudioLines,
  Bot,
  Clock,
  Download,
  Loader2,
  Pause,
  Play,
  Send,
  Sparkles,
  Square,
  User,
  Volume2,
  VolumeX,
} from "lucide-react";
import { api } from "@/lib/api";
import type { Conversation, Message } from "@/lib/types";
import { StatusBadge } from "@/components/StatusBadge";
import { MarkdownRenderer } from "@/components/MarkdownRenderer";
import { ModelSelect } from "@/components/ModelSelect";
import {
  findVoiceByName,
  formatVoiceLabel,
  GEMINI_VOICES,
  getCachedAudioUrl,
  isSpeechSupported,
  pickDefaultVoices,
  setCachedAudioUrl,
  stripMarkdownForSpeech,
} from "@/lib/speech";

export default function LiveConversationRoomPage() {
  const params = useParams();
  const id = String(params.id);

  const [conv, setConv] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [thinking, setThinking] = useState<{
    agent_name: string;
    sender_role: string;
    round: number;
    model: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [interveneText, setInterveneText] = useState("");
  const [sending, setSending] = useState(false);

  // Voice-over state
  const [autoVoice, setAutoVoice] = useState(false);
  const [voiceEngine, setVoiceEngine] = useState<"gemini" | "browser">("gemini");
  const [geminiVoiceModel, setGeminiVoiceModel] = useState("gemini-4-live");
  const [geminiVoiceA, setGeminiVoiceA] = useState("Puck");
  const [geminiVoiceB, setGeminiVoiceB] = useState("Aoede");
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceA, setVoiceA] = useState("");
  const [voiceB, setVoiceB] = useState("");
  const [speechRate, setSpeechRate] = useState(1.0);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [ttsNotice, setTtsNotice] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const [showScrollLatest, setShowScrollLatest] = useState(false);
  const speechQueueRef = useRef<Message[]>([]);
  const speakingRef = useRef(false);
  const autoVoiceRef = useRef(autoVoice);
  const voiceEngineRef = useRef(voiceEngine);
  const geminiVoiceModelRef = useRef(geminiVoiceModel);
  const geminiVoiceARef = useRef(geminiVoiceA);
  const geminiVoiceBRef = useRef(geminiVoiceB);
  const voicesRef = useRef(voices);
  const voiceARef = useRef(voiceA);
  const voiceBRef = useRef(voiceB);
  const rateRef = useRef(speechRate);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    autoVoiceRef.current = autoVoice;
  }, [autoVoice]);
  useEffect(() => {
    voiceEngineRef.current = voiceEngine;
  }, [voiceEngine]);
  useEffect(() => {
    geminiVoiceModelRef.current = geminiVoiceModel;
  }, [geminiVoiceModel]);
  useEffect(() => {
    geminiVoiceARef.current = geminiVoiceA;
  }, [geminiVoiceA]);
  useEffect(() => {
    geminiVoiceBRef.current = geminiVoiceB;
  }, [geminiVoiceB]);
  useEffect(() => {
    voicesRef.current = voices;
  }, [voices]);
  useEffect(() => {
    voiceARef.current = voiceA;
  }, [voiceA]);
  useEffect(() => {
    voiceBRef.current = voiceB;
  }, [voiceB]);
  useEffect(() => {
    rateRef.current = speechRate;
  }, [speechRate]);

  const stopSpeech = () => {
    speechQueueRef.current = [];
    speakingRef.current = false;
    setSpeakingMsgId(null);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }
    if (isSpeechSupported()) {
      window.speechSynthesis.cancel();
    }
  };

  const speakBrowser = (next: Message, cleaned: string, done: () => void) => {
    if (!isSpeechSupported()) {
      done();
      return;
    }
    const utter = new SpeechSynthesisUtterance(cleaned);
    const chosen =
      next.sender_role === "agent_b" ? voiceBRef.current : voiceARef.current;
    const v = findVoiceByName(voicesRef.current, chosen);
    if (v) utter.voice = v;
    utter.rate = rateRef.current;
    const same = voiceARef.current && voiceARef.current === voiceBRef.current;
    utter.pitch =
      next.sender_role === "agent_a"
        ? same
          ? 1.06
          : 1.0
        : next.sender_role === "agent_b"
          ? same
            ? 0.9
            : 1.0
          : 1.0;
    utter.onend = done;
    utter.onerror = done;
    try {
      window.speechSynthesis.speak(utter);
    } catch {
      done();
    }
  };

  const processSpeechQueue = async () => {
    if (speakingRef.current || speechQueueRef.current.length === 0) {
      return;
    }
    const next = speechQueueRef.current.shift()!;
    const cleaned = stripMarkdownForSpeech(next.content);
    if (!cleaned) {
      processSpeechQueue();
      return;
    }
    speakingRef.current = true;
    setSpeakingMsgId(next.id);

    const done = () => {
      speakingRef.current = false;
      setSpeakingMsgId(null);
      if (speechQueueRef.current.length > 0) {
        setTimeout(processSpeechQueue, 240);
      }
    };

    if (voiceEngineRef.current === "gemini") {
      const gModel = geminiVoiceModelRef.current;
      const gVoice =
        next.sender_role === "agent_b"
          ? geminiVoiceBRef.current
          : geminiVoiceARef.current;
      const cacheKey = `${gModel}::${gVoice}`;
      try {
        let url = getCachedAudioUrl(cacheKey, cleaned);
        if (!url) {
          const blob = await api.synthesizeSpeech(cleaned, gVoice, id, gModel);
          url = URL.createObjectURL(blob);
          setCachedAudioUrl(cacheKey, cleaned, url);
        }
        if (!speakingRef.current) {
          done();
          return;
        }
        const audio = new Audio(url);
        audio.playbackRate = rateRef.current;
        audioRef.current = audio;
        audio.onended = () => {
          audioRef.current = null;
          done();
        };
        audio.onerror = () => {
          audioRef.current = null;
          done();
        };
        await audio.play();
        setTtsNotice(null);
        return;
      } catch (err) {
        setTtsNotice(
          `Gemini voice fallback: ${err instanceof Error ? err.message : "error"}`
        );
        speakBrowser(next, cleaned, done);
        return;
      }
    }

    speakBrowser(next, cleaned, done);
  };

  const speakMessage = (m: Message) => {
    if (!isSpeechSupported()) return;
    if (speakingMsgId === m.id) {
      stopSpeech();
      return;
    }
    stopSpeech();
    speechQueueRef.current.push(m);
    processSpeechQueue();
  };

  const playAllMessages = () => {
    if (!isSpeechSupported() || messages.length === 0) return;
    stopSpeech();
    speechQueueRef.current = [...messages];
    processSpeechQueue();
  };

  useEffect(() => {
    if (!isSpeechSupported()) return;
    const loadVoices = () => {
      const list = window.speechSynthesis.getVoices();
      if (list.length > 0) {
        setVoices(list);
        const defaults = pickDefaultVoices(list);
        setVoiceA((prev) => prev || defaults.voiceA);
        setVoiceB((prev) => prev || defaults.voiceB);
      }
    };
    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;
    return () => {
      window.speechSynthesis.onvoiceschanged = null;
      stopSpeech();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const load = async () => {
    try {
      const data = await api.getConversation(id);
      setConv(data.conversation);
      setMessages(data.messages || []);
      if (data.conversation.error_message) {
        setError(data.conversation.error_message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load arena");
    }
  };

  useEffect(() => {
    load();
    let ws: WebSocket | null = null;
    let cancelled = false;

    api.getWebSocketUrl(id).then((wsUrl) => {
      if (cancelled) return;
      ws = new WebSocket(wsUrl);
      ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === "agent_thinking") {
          setThinking(msg.payload);
        } else if (msg.type === "message_created") {
          setThinking(null);
          const created = msg.payload as Message;
          setMessages((prev) =>
            prev.some((m) => m.id === created.id) ? prev : [...prev, created]
          );
          setConv((prev) =>
            prev
              ? {
                  ...prev,
                  current_round: Math.max(prev.current_round, created.round_number),
                  message_count: prev.message_count + 1,
                  input_tokens: prev.input_tokens + created.input_tokens,
                  output_tokens: prev.output_tokens + created.output_tokens,
                  api_requests:
                    created.sender_role === "human"
                      ? prev.api_requests
                      : prev.api_requests + 1,
                }
              : prev
          );
          if (autoVoiceRef.current && isSpeechSupported()) {
            speechQueueRef.current.push(created);
            processSpeechQueue();
          }
        } else if (msg.type === "conversation_status") {
          setThinking(null);
          setConv((prev) =>
            prev
              ? {
                  ...prev,
                  status: msg.payload.status,
                  summary: msg.payload.summary ?? prev.summary,
                }
              : prev
          );
        } else if (msg.type === "conversation_error") {
          setThinking(null);
          setError(msg.payload.error);
          setConv((prev) =>
            prev ? { ...prev, status: msg.payload.status } : prev
          );
        }
      } catch {
        // ignore malformed event
      }
      };
    });

    return () => {
      cancelled = true;
      ws?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // Track whether user is near the bottom so we never hijack scrolling when they scroll up
  useEffect(() => {
    const onScroll = () => {
      const distanceFromBottom =
        document.documentElement.scrollHeight -
        window.innerHeight -
        window.scrollY;
      const near = distanceFromBottom < 180;
      isNearBottomRef.current = near;
      if (near) setShowScrollLatest(false);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (isNearBottomRef.current) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    } else if (messages.length > 0) {
      setShowScrollLatest(true);
    }
  }, [messages.length, thinking]);

  const scrollToLatest = () => {
    isNearBottomRef.current = true;
    setShowScrollLatest(false);
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  const handleAction = async (action: "start" | "pause" | "resume" | "stop") => {
    setError(null);
    try {
      if (action === "start") await api.startConversation(id);
      if (action === "pause") await api.pauseConversation(id);
      if (action === "resume") await api.resumeConversation(id);
      if (action === "stop") await api.stopConversation(id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed");
    }
  };

  const handleIntervene = async (target: "both" | "agent_a" | "agent_b") => {
    if (!interveneText.trim()) return;
    setSending(true);
    try {
      await api.intervene(id, interveneText.trim(), target);
      setInterveneText("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send message");
    } finally {
      setSending(false);
    }
  };

  if (!conv) {
    return (
      <div className="flex h-64 items-center justify-center text-sm text-muted">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading arena...
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-5 lg:flex-row">
      {/* Main Conversation Timeline */}
      <div className="flex flex-1 flex-col min-w-0 space-y-4">
        {/* Room Header */}
        <div className="rounded-2xl border border-border bg-surface p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2.5">
                <h2 className="text-lg font-bold">{conv.title}</h2>
                <StatusBadge status={conv.status} />
              </div>
              <p className="mt-1 text-xs text-muted">
                {conv.topic ||
                  (conv.mode === "natural_chat"
                    ? "No topic — blind natural human-style chat"
                    : "")}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {conv.status === "running" ? (
                <button
                  onClick={() => handleAction("pause")}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-400 hover:bg-amber-500/20"
                >
                  <Pause className="h-3.5 w-3.5" /> Pause
                </button>
              ) : conv.status !== "completed" ? (
                <button
                  onClick={() =>
                    handleAction(conv.status === "paused" ? "resume" : "start")
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-400 hover:bg-emerald-500/20"
                >
                  <Play className="h-3.5 w-3.5" />{" "}
                  {conv.status === "paused" ? "Resume" : "Start"}
                </button>
              ) : null}

              {conv.status !== "completed" && (
                <button
                  onClick={() => handleAction("stop")}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-400 hover:bg-rose-500/20"
                >
                  <Square className="h-3.5 w-3.5" /> Stop
                </button>
              )}

              <button
                onClick={() => (speakingMsgId ? stopSpeech() : playAllMessages())}
                disabled={messages.length === 0 && !speakingMsgId}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition disabled:opacity-40 ${
                  speakingMsgId
                    ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-400"
                    : "border-emerald-500/30 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20"
                }`}
              >
                {speakingMsgId ? (
                  <>
                    <Square className="h-3 w-3" /> Stop Reading
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5" /> Read Aloud
                  </>
                )}
              </button>

              <button
                onClick={() => {
                  const next = !autoVoice;
                  setAutoVoice(next);
                  autoVoiceRef.current = next;
                  if (!next) stopSpeech();
                  else if (isSpeechSupported()) window.speechSynthesis.resume();
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                  autoVoice
                    ? "border-blue-500/40 bg-blue-500/15 text-blue-400"
                    : "border-border bg-surface-2 text-muted hover:text-text"
                }`}
              >
                {autoVoice ? (
                  <Volume2 className="h-3.5 w-3.5" />
                ) : (
                  <VolumeX className="h-3.5 w-3.5" />
                )}
                {autoVoice ? "Auto Voice On" : "Voice Off"}
              </button>

              <Link
                href={`/voice?id=${id}`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-violet-500/30 bg-violet-500/10 px-3 py-1.5 text-xs font-medium text-violet-400 hover:bg-violet-500/20"
              >
                <AudioLines className="h-3.5 w-3.5" /> Voice Call
              </Link>

              <a
                href={api.exportUrl(id)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface-2 px-3 py-1.5 text-xs font-medium text-muted hover:text-text"
              >
                <Download className="h-3.5 w-3.5" /> Export
              </a>
            </div>
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-200">
            {error}
          </div>
        )}

        {/* Messages */}
        <div className="space-y-4">
          {messages.length === 0 && !thinking && (
            <div className="rounded-2xl border border-dashed border-border bg-surface p-10 text-center text-xs text-muted">
              Waiting for the first agent to respond. Click{" "}
              <strong className="text-text">Start</strong> if not already running.
            </div>
          )}

          {messages.map((m) => {
            const isA = m.sender_role === "agent_a";
            const isB = m.sender_role === "agent_b";
            const cardBorder = isA
              ? "border-blue-500/30 bg-blue-950/10"
              : isB
                ? "border-violet-500/30 bg-violet-950/10"
                : "border-emerald-500/30 bg-emerald-950/10";
            const avatarBg = isA
              ? "bg-blue-600"
              : isB
                ? "bg-violet-600"
                : "bg-emerald-600";

            return (
              <div
                key={m.id}
                className={`rounded-2xl border p-5 ${cardBorder}`}
              >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div
                      className={`flex h-8 w-8 items-center justify-center rounded-lg text-white ${avatarBg}`}
                    >
                      {isA || isB ? (
                        <Bot className="h-4 w-4" />
                      ) : (
                        <User className="h-4 w-4" />
                      )}
                    </div>
                    <div>
                      <div className="text-sm font-semibold">{m.sender_name}</div>
                      <div className="text-[11px] text-muted">
                        Round {m.round_number}
                        {m.model ? ` · ${m.model}` : ""}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 text-[11px] text-muted">
                    <button
                      onClick={() => speakMessage(m)}
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 transition ${
                        speakingMsgId === m.id
                          ? "border-accent bg-accent/15 text-accent"
                          : "border-border bg-surface/60 text-muted hover:text-text"
                      }`}
                      title={
                        speakingMsgId === m.id ? "Stop voice" : "Play voice"
                      }
                    >
                      {speakingMsgId === m.id ? (
                        <>
                          <Square className="h-2.5 w-2.5" /> Stop
                        </>
                      ) : (
                        <>
                          <Volume2 className="h-3 w-3" /> Listen
                        </>
                      )}
                    </button>
                    {m.latency_ms > 0 && (
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" /> {m.latency_ms}ms
                      </span>
                    )}
                    {m.output_tokens > 0 && (
                      <span>{m.input_tokens + m.output_tokens} tok</span>
                    )}
                  </div>
                </div>
                <MarkdownRenderer content={m.content} />
              </div>
            );
          })}

          {thinking && (
            <div className="flex items-center gap-3 rounded-2xl border border-border bg-surface p-4 text-xs text-muted">
              <Loader2 className="h-4 w-4 animate-spin text-accent" />
              <span>
                <strong className="text-text">{thinking.agent_name}</strong>{" "}
                (Round {thinking.round}) — Gemini is thinking...
              </span>
            </div>
          )}

          {conv.summary && (
            <div className="rounded-2xl border border-blue-500/30 bg-gradient-to-br from-blue-950/20 to-violet-950/20 p-6">
              <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-accent">
                <Sparkles className="h-4 w-4" /> AI-Generated Final Summary
              </div>
              <MarkdownRenderer content={conv.summary} />
            </div>
          )}

          <div ref={bottomRef} />
        </div>

        {/* Floating Jump-to-Latest Button when user has scrolled up */}
        {showScrollLatest && (
          <div className="sticky bottom-32 z-20 flex justify-center pointer-events-none">
            <button
              onClick={scrollToLatest}
              className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-blue-500/40 bg-blue-600/95 px-4 py-1.5 text-xs font-medium text-white shadow-lg backdrop-blur hover:bg-blue-500"
            >
              ↓ New messages
            </button>
          </div>
        )}

        {/* Human Intervention Bar */}
        <div className="sticky bottom-4 rounded-2xl border border-border bg-surface/95 p-3 shadow-xl backdrop-blur">
          <textarea
            rows={2}
            value={interveneText}
            onChange={(e) => setInterveneText(e.target.value)}
            placeholder="Send a message to both agents or guide the discussion..."
            className="w-full resize-none bg-transparent px-2 py-1 text-sm outline-none placeholder:text-muted"
          />
          <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
            <button
              disabled={sending || !interveneText.trim()}
              onClick={() => handleIntervene("agent_a")}
              className="rounded-lg border border-blue-500/30 bg-blue-500/10 px-3 py-1.5 text-xs font-medium text-blue-400 hover:bg-blue-500/20 disabled:opacity-40"
            >
              Send to Agent A
            </button>
            <button
              disabled={sending || !interveneText.trim()}
              onClick={() => handleIntervene("agent_b")}
              className="rounded-lg border border-violet-500/30 bg-violet-500/10 px-3 py-1.5 text-xs font-medium text-violet-400 hover:bg-violet-500/20 disabled:opacity-40"
            >
              Send to Agent B
            </button>
            <button
              disabled={sending || !interveneText.trim()}
              onClick={() => handleIntervene("both")}
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 px-3.5 py-1.5 text-xs font-medium text-white disabled:opacity-40"
            >
              <Send className="h-3.5 w-3.5" /> Send to both
            </button>
          </div>
        </div>
      </div>

      {/* Right Insights Panel */}
      <aside className="w-full shrink-0 space-y-4 lg:w-72">
        <div className="sticky top-20 rounded-2xl border border-border bg-surface p-5 space-y-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
            Conversation Insights
          </h3>

          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-lg bg-surface-2 p-3">
              <div className="text-[11px] text-muted">Round</div>
              <div className="mt-1 text-lg font-bold">
                {conv.current_round} /{" "}
                {conv.max_rounds === 0 ? "∞" : conv.max_rounds}
              </div>
            </div>
            <div className="rounded-lg bg-surface-2 p-3">
              <div className="text-[11px] text-muted">Messages</div>
              <div className="mt-1 text-lg font-bold">{conv.message_count}</div>
            </div>
            <div className="rounded-lg bg-surface-2 p-3">
              <div className="text-[11px] text-muted">Input Tokens</div>
              <div className="mt-1 text-lg font-bold">{conv.input_tokens}</div>
            </div>
            <div className="rounded-lg bg-surface-2 p-3">
              <div className="text-[11px] text-muted">Output Tokens</div>
              <div className="mt-1 text-lg font-bold">{conv.output_tokens}</div>
            </div>
          </div>

          <div className="space-y-2 border-t border-border pt-3 text-xs">
            <div className="flex justify-between">
              <span className="text-muted">API Requests</span>
              <span className="font-medium">{conv.api_requests}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted">Mode</span>
              <span className="font-medium capitalize">
                {conv.mode.replace("_", " ")}
              </span>
            </div>
            {conv.max_rounds === 0 && (
              <div className="rounded-lg border border-blue-500/25 bg-blue-500/10 px-2.5 py-1.5 text-[11px] text-blue-300">
                {conv.auto_resume_after
                  ? `Auto-resumes after ${new Date(conv.auto_resume_after).toLocaleString()}`
                  : "∞ Unlimited · auto-resumes after quota reset"}
              </div>
            )}
          </div>

          <div className="space-y-2 border-t border-border pt-3">
            <div className="rounded-lg border border-blue-500/20 bg-blue-500/5 p-3">
              <div className="text-[11px] font-semibold text-blue-400">
                Agent A
              </div>
              <div className="text-sm font-medium">{conv.agent_a?.name}</div>
              <div className="text-[11px] text-muted">
                {conv.agent_a?.model}
              </div>
            </div>
            <div className="rounded-lg border border-violet-500/20 bg-violet-500/5 p-3">
              <div className="text-[11px] font-semibold text-violet-400">
                Agent B
              </div>
              <div className="text-sm font-medium">{conv.agent_b?.name}</div>
              <div className="text-[11px] text-muted">
                {conv.agent_b?.model}
              </div>
            </div>
          </div>

          {/* Voice Over Settings */}
          <div className="space-y-2.5 border-t border-border pt-3">
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold uppercase tracking-wider text-muted">
                Voice Over
              </div>
              <button
                onClick={() =>
                  setVoiceEngine((e) => (e === "gemini" ? "browser" : "gemini"))
                }
                className="rounded-md border border-border bg-surface-2 px-2 py-0.5 text-[10px] font-medium text-accent hover:bg-surface"
              >
                {voiceEngine === "gemini" ? "Gemini" : "Browser"}
              </button>
            </div>
            {ttsNotice && (
              <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-2 text-[10px] text-amber-200">
                {ttsNotice}
              </div>
            )}
            {voiceEngine === "gemini" ? (
              <>
                <div>
                  <label className="mb-1 block text-[11px] text-accent">
                    Voice Model
                  </label>
                  <ModelSelect
                    value={geminiVoiceModel}
                    onChange={setGeminiVoiceModel}
                    className="w-full rounded-lg border border-border bg-surface-2 px-2 py-1.5 text-[11px] outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-blue-400">
                    Agent A Gemini Voice
                  </label>
                  <select
                    value={geminiVoiceA}
                    onChange={(e) => setGeminiVoiceA(e.target.value)}
                    className="w-full rounded-lg border border-border bg-surface-2 px-2 py-1.5 text-[11px] outline-none"
                  >
                    {GEMINI_VOICES.map((v) => (
                      <option key={`gva-${v.name}`} value={v.name}>
                        {v.name} — {v.style}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-violet-400">
                    Agent B Gemini Voice
                  </label>
                  <select
                    value={geminiVoiceB}
                    onChange={(e) => setGeminiVoiceB(e.target.value)}
                    className="w-full rounded-lg border border-border bg-surface-2 px-2 py-1.5 text-[11px] outline-none"
                  >
                    {GEMINI_VOICES.map((v) => (
                      <option key={`gvb-${v.name}`} value={v.name}>
                        {v.name} — {v.style}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            ) : (
              <>
                <div>
                  <label className="mb-1 block text-[11px] text-blue-400">
                    Agent A Voice
                  </label>
                  <select
                    value={voiceA}
                    onChange={(e) => setVoiceA(e.target.value)}
                    className="w-full rounded-lg border border-border bg-surface-2 px-2 py-1.5 text-[11px] outline-none"
                  >
                    {voices.map((v) => (
                      <option key={`va-${v.name}`} value={v.name}>
                        {formatVoiceLabel(v)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-violet-400">
                    Agent B Voice
                  </label>
                  <select
                    value={voiceB}
                    onChange={(e) => setVoiceB(e.target.value)}
                    className="w-full rounded-lg border border-border bg-surface-2 px-2 py-1.5 text-[11px] outline-none"
                  >
                    {voices.map((v) => (
                      <option key={`vb-${v.name}`} value={v.name}>
                        {formatVoiceLabel(v)}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            )}
            <div>
              <label className="mb-1 flex justify-between text-[11px] text-muted">
                <span>Speed</span>
                <span>{speechRate.toFixed(2)}x</span>
              </label>
              <input
                type="range"
                min={0.75}
                max={1.5}
                step={0.05}
                value={speechRate}
                onChange={(e) => setSpeechRate(Number(e.target.value))}
                className="w-full"
              />
            </div>
            <div className="flex gap-2">
              <button
                onClick={playAllMessages}
                disabled={messages.length === 0}
                className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-blue-500 disabled:opacity-40"
              >
                <Play className="h-3 w-3" /> Play All
              </button>
              <button
                onClick={stopSpeech}
                className="inline-flex items-center justify-center gap-1 rounded-lg border border-border bg-surface-2 px-2.5 py-1.5 text-[11px] font-medium text-muted hover:text-text"
              >
                <Square className="h-3 w-3" /> Stop
              </button>
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
