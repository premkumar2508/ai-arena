"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  AudioLines,
  Bot,
  Loader2,
  Pause,
  Phone,
  PhoneOff,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Volume2,
  VolumeX,
} from "lucide-react";
import { api } from "@/lib/api";
import type { Agent, Conversation, Message } from "@/lib/types";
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
import { StatusBadge } from "@/components/StatusBadge";
import { ModelSelect } from "@/components/ModelSelect";

function VoiceCallStudioInner() {
  const searchParams = useSearchParams();
  const initialId = searchParams.get("id");

  const [agents, setAgents] = useState<Agent[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedConvId, setSelectedConvId] = useState<string>(initialId || "");

  // New call setup
  const [agentAId, setAgentAId] = useState("");
  const [agentBId, setAgentBId] = useState("");
  const [modelA, setModelA] = useState("");
  const [modelB, setModelB] = useState("");
  const [mode, setMode] = useState("natural_chat");
  const [topic, setTopic] = useState("");
  const [maxRounds, setMaxRounds] = useState(5);

  // Active call state
  const [activeConv, setActiveConv] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [thinking, setThinking] = useState<{
    agent_name: string;
    sender_role: string;
    round: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  // Voice synthesis state
  const [supported, setSupported] = useState(true);
  const [engine, setEngine] = useState<"gemini" | "browser">("gemini");
  const [geminiVoiceModel, setGeminiVoiceModel] = useState("gemini-4-live");
  const [geminiVoiceA, setGeminiVoiceA] = useState("Puck");
  const [geminiVoiceB, setGeminiVoiceB] = useState("Aoede");
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceA, setVoiceA] = useState("");
  const [voiceB, setVoiceB] = useState("");
  const [rate, setRate] = useState(1.0);
  const [muted, setMuted] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [speakingRole, setSpeakingRole] = useState<string | null>(null);
  const [playbackPaused, setPlaybackPaused] = useState(false);
  const [loadingAudio, setLoadingAudio] = useState(false);
  const [captionMsg, setCaptionMsg] = useState<Message | null>(null);
  const [ttsNotice, setTtsNotice] = useState<string | null>(null);

  const queueRef = useRef<Message[]>([]);
  const speakingRef = useRef(false);
  const mutedRef = useRef(muted);
  const engineRef = useRef(engine);
  const geminiVoiceModelRef = useRef(geminiVoiceModel);
  const geminiVoiceARef = useRef(geminiVoiceA);
  const geminiVoiceBRef = useRef(geminiVoiceB);
  const voicesRef = useRef(voices);
  const voiceARef = useRef(voiceA);
  const voiceBRef = useRef(voiceB);
  const rateRef = useRef(rate);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeConvIdRef = useRef<string>("");

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);
  useEffect(() => {
    engineRef.current = engine;
  }, [engine]);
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
    activeConvIdRef.current = selectedConvId;
  }, [selectedConvId]);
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
    rateRef.current = rate;
  }, [rate]);

  // Load browser voices
  useEffect(() => {
    if (!isSpeechSupported()) {
      setSupported(false);
      return;
    }
    const loadVoices = () => {
      const list = window.speechSynthesis.getVoices();
      if (list.length > 0) {
        setVoices(list);
        setVoiceA((prev) => prev || pickDefaultVoices(list).voiceA);
        setVoiceB((prev) => prev || pickDefaultVoices(list).voiceB);
      }
    };
    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;
    return () => {
      window.speechSynthesis.onvoiceschanged = null;
      stopSpeech();
    };
  }, []);

  // Load agents & existing conversations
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
      .catch(() => {});
    api
      .listConversations()
      .then((list) => setConversations(list))
      .catch(() => {});
  }, []);

  // Load selected conversation & connect WS
  useEffect(() => {
    if (!selectedConvId) return;
    stopSpeech();
    setError(null);
    setThinking(null);

    api
      .getConversation(selectedConvId)
      .then((data) => {
        setActiveConv(data.conversation);
        setMessages(data.messages || []);
        setCaptionMsg(
          data.messages?.length ? data.messages[data.messages.length - 1] : null
        );
      })
      .catch((err) =>
        setError(err instanceof Error ? err.message : "Failed to load call")
      );

    let ws: WebSocket | null = null;
    let cancelled = false;
    api.getWebSocketUrl(selectedConvId).then((wsUrl) => {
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
          setActiveConv((prev) =>
            prev
              ? {
                  ...prev,
                  current_round: Math.max(
                    prev.current_round,
                    created.round_number
                  ),
                  message_count: prev.message_count + 1,
                }
              : prev
          );
          if (!mutedRef.current) {
            enqueueSpeech(created);
          } else {
            setCaptionMsg(created);
          }
        } else if (msg.type === "conversation_status") {
          setThinking(null);
          setActiveConv((prev) =>
            prev ? { ...prev, status: msg.payload.status } : prev
          );
        } else if (msg.type === "conversation_error") {
          setThinking(null);
          setError(msg.payload.error);
          setActiveConv((prev) =>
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
      stopSpeech();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedConvId]);

  const stopSpeech = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    queueRef.current = [];
    speakingRef.current = false;
    setSpeakingRole(null);
    setPlaybackPaused(false);
    setLoadingAudio(false);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }
    if (isSpeechSupported()) {
      window.speechSynthesis.cancel();
    }
  };

  const togglePausePlayback = () => {
    if (!speakingRef.current) return;
    if (playbackPaused) {
      setPlaybackPaused(false);
      if (audioRef.current) {
        void audioRef.current.play();
      } else if (isSpeechSupported()) {
        window.speechSynthesis.resume();
      }
    } else {
      setPlaybackPaused(true);
      if (audioRef.current) {
        audioRef.current.pause();
      } else if (isSpeechSupported()) {
        window.speechSynthesis.pause();
      }
    }
  };

  const speakWithBrowser = (next: Message, cleaned: string, done: () => void) => {
    if (!isSpeechSupported()) {
      done();
      return;
    }
    const utter = new SpeechSynthesisUtterance(cleaned);
    const chosenName =
      next.sender_role === "agent_b" ? voiceBRef.current : voiceARef.current;
    const voice = findVoiceByName(voicesRef.current, chosenName);
    if (voice) utter.voice = voice;
    utter.rate = rateRef.current;

    const sameVoice =
      voiceARef.current && voiceARef.current === voiceBRef.current;
    if (next.sender_role === "agent_a") {
      utter.pitch = sameVoice ? 1.06 : 1.0;
    } else if (next.sender_role === "agent_b") {
      utter.pitch = sameVoice ? 0.9 : 1.0;
    } else {
      utter.pitch = 1.0;
    }

    utter.onend = done;
    utter.onerror = done;
    try {
      window.speechSynthesis.speak(utter);
    } catch {
      done();
    }
  };

  const processQueue = async () => {
    if (
      speakingRef.current ||
      mutedRef.current ||
      queueRef.current.length === 0
    ) {
      return;
    }

    const next = queueRef.current.shift()!;
    const cleaned = stripMarkdownForSpeech(next.content);
    if (!cleaned) {
      processQueue();
      return;
    }

    speakingRef.current = true;
    setSpeakingRole(next.sender_role);
    setCaptionMsg(next);

    const done = () => {
      speakingRef.current = false;
      setSpeakingRole(null);
      setLoadingAudio(false);
      if (queueRef.current.length > 0 && !mutedRef.current) {
        timerRef.current = setTimeout(processQueue, 280);
      }
    };

    if (engineRef.current === "gemini") {
      const gModel = geminiVoiceModelRef.current;
      const gVoice =
        next.sender_role === "agent_b"
          ? geminiVoiceBRef.current
          : geminiVoiceARef.current;
      const cacheKey = `${gModel}::${gVoice}`;
      try {
        setLoadingAudio(true);
        let url = getCachedAudioUrl(cacheKey, cleaned);
        if (!url) {
          const blob = await api.synthesizeSpeech(
            cleaned,
            gVoice,
            activeConvIdRef.current,
            gModel
          );
          url = URL.createObjectURL(blob);
          setCachedAudioUrl(cacheKey, cleaned, url);
        }
        setLoadingAudio(false);
        if (mutedRef.current || !speakingRef.current) {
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
        setLoadingAudio(false);
        setTtsNotice(
          `Gemini native voice unavailable (${err instanceof Error ? err.message : "error"}) — falling back to browser voice.`
        );
        speakWithBrowser(next, cleaned, done);
        return;
      }
    }

    speakWithBrowser(next, cleaned, done);
  };

  const enqueueSpeech = (m: Message) => {
    queueRef.current.push(m);
    processQueue();
  };

  const handleReplayAll = () => {
    if (!messages.length || !isSpeechSupported()) return;
    stopSpeech();
    setMuted(false);
    mutedRef.current = false;
    queueRef.current = [...messages];
    processQueue();
  };

  const handleStartNewCall = async () => {
    if (!agentAId || !agentBId) {
      setError("Please select both agents.");
      return;
    }
    setError(null);
    setStarting(true);
    setMuted(false);
    mutedRef.current = false;

    // Warm up speech synthesis on user gesture
    if (isSpeechSupported()) {
      window.speechSynthesis.resume();
    }

    try {
      const aObj = agents.find((x) => x.id === agentAId);
      const bObj = agents.find((x) => x.id === agentBId);
      if (aObj && modelA && modelA !== aObj.model) {
        await api.updateAgent(aObj.id, { ...aObj, model: modelA });
      }
      if (bObj && modelB && modelB !== bObj.model) {
        await api.updateAgent(bObj.id, { ...bObj, model: modelB });
      }
      const res = await api.createConversation({
        title:
          mode === "natural_chat"
            ? "Live Voice Call"
            : topic.trim().slice(0, 48) || "AI Voice Session",
        topic: topic.trim(),
        mode,
        agent_a_id: agentAId,
        agent_b_id: agentBId,
        max_rounds: maxRounds,
        max_output_tokens: 512,
        response_timeout_sec: 60,
        auto_continue: true,
        enable_summary: true,
        allow_human_intervene: true,
        max_requests: maxRounds === 0 ? 0 : maxRounds * 2 + 4,
        auto_start: true,
      });
      setSelectedConvId(res.id);
      api.listConversations().then(setConversations).catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start voice call");
    } finally {
      setStarting(false);
    }
  };

  const handleControl = async (action: "pause" | "resume" | "stop") => {
    if (!activeConv) return;
    try {
      if (action === "pause") {
        stopSpeech();
        await api.pauseConversation(activeConv.id);
      } else if (action === "resume") {
        if (isSpeechSupported()) window.speechSynthesis.resume();
        await api.resumeConversation(activeConv.id);
      } else if (action === "stop") {
        stopSpeech();
        await api.stopConversation(activeConv.id);
      }
      const data = await api.getConversation(activeConv.id);
      setActiveConv(data.conversation);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed");
    }
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    mutedRef.current = next;
    if (next) {
      stopSpeech();
    } else if (isSpeechSupported()) {
      window.speechSynthesis.resume();
    }
  };

  const isASpeaking = speakingRole === "agent_a";
  const isBSpeaking = speakingRole === "agent_b";
  const isAThinking = thinking?.sender_role === "agent_a";
  const isBThinking = thinking?.sender_role === "agent_b";

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full border border-violet-500/30 bg-violet-500/10 px-2.5 py-0.5 text-[11px] font-medium text-violet-400">
            <AudioLines className="h-3 w-3" /> Live Voice Mode
          </div>
          <h2 className="mt-1 text-xl font-bold">AI Voice Call Studio</h2>
          <p className="text-xs text-muted">
            Watch and hear two Gemini agents talk live like a real voice call,
            with separate voice models and animated waveforms.
          </p>
        </div>

        <button
          onClick={() => setShowSettings(!showSettings)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-2 text-xs font-medium text-muted hover:text-text"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" /> Voice Settings
        </button>
      </div>

      {!supported && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-200">
          Your browser does not support the Web Speech API. Please use Chrome,
          Edge, or Safari for voice-over playback.
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs text-rose-300">
          {error}
        </div>
      )}

      {ttsNotice && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-200">
          {ttsNotice}
        </div>
      )}

      {/* Voice Settings Drawer */}
      {showSettings && (
        <div className="rounded-2xl border border-border bg-surface p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
              Voice Engine & Model Selection
            </h3>
            <div className="inline-flex rounded-lg border border-border bg-surface-2 p-0.5 text-[11px]">
              <button
                onClick={() => setEngine("gemini")}
                className={`rounded-md px-3 py-1 font-medium transition ${
                  engine === "gemini"
                    ? "bg-gradient-to-r from-blue-600 to-violet-600 text-white"
                    : "text-muted hover:text-text"
                }`}
              >
                Gemini Native Voice
              </button>
              <button
                onClick={() => setEngine("browser")}
                className={`rounded-md px-3 py-1 font-medium transition ${
                  engine === "browser"
                    ? "bg-surface text-text shadow-sm"
                    : "text-muted hover:text-text"
                }`}
              >
                Browser Voice
              </button>
            </div>
          </div>
          <div
            className={`grid gap-4 ${
              engine === "gemini" ? "md:grid-cols-4" : "md:grid-cols-3"
            }`}
          >
            {engine === "gemini" ? (
              <>
                <div>
                  <label className="mb-1 block text-xs font-medium text-accent">
                    Gemini Voice Model
                  </label>
                  <ModelSelect
                    value={geminiVoiceModel}
                    onChange={setGeminiVoiceModel}
                    voiceOnly
                    className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-blue-400">
                    Agent A Gemini Voice
                  </label>
                  <select
                    value={geminiVoiceA}
                    onChange={(e) => setGeminiVoiceA(e.target.value)}
                    className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs outline-none"
                  >
                    {GEMINI_VOICES.map((v) => (
                      <option key={`ga-${v.name}`} value={v.name}>
                        {v.name} — {v.style}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-violet-400">
                    Agent B Gemini Voice
                  </label>
                  <select
                    value={geminiVoiceB}
                    onChange={(e) => setGeminiVoiceB(e.target.value)}
                    className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs outline-none"
                  >
                    {GEMINI_VOICES.map((v) => (
                      <option key={`gb-${v.name}`} value={v.name}>
                        {v.name} — {v.style}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            ) : (
              <>
                <div>
                  <label className="mb-1 block text-xs font-medium text-blue-400">
                    Agent A Browser Voice
                  </label>
                  <select
                    value={voiceA}
                    onChange={(e) => setVoiceA(e.target.value)}
                    className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs outline-none"
                  >
                    {voices.map((v) => (
                      <option key={`a-${v.name}`} value={v.name}>
                        {formatVoiceLabel(v)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-violet-400">
                    Agent B Browser Voice
                  </label>
                  <select
                    value={voiceB}
                    onChange={(e) => setVoiceB(e.target.value)}
                    className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs outline-none"
                  >
                    {voices.map((v) => (
                      <option key={`b-${v.name}`} value={v.name}>
                        {formatVoiceLabel(v)}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            )}
            <div>
              <label className="mb-1 block text-xs font-medium text-muted">
                Speech Speed: <strong>{rate.toFixed(2)}x</strong>
              </label>
              <input
                type="range"
                min={0.75}
                max={1.5}
                step={0.05}
                value={rate}
                onChange={(e) => setRate(Number(e.target.value))}
                className="mt-2 w-full"
              />
            </div>
          </div>
          {loadingAudio && (
            <p className="inline-flex items-center gap-1.5 text-[11px] text-accent">
              <Loader2 className="h-3 w-3 animate-spin" /> Synthesizing Gemini
              native audio...
            </p>
          )}
        </div>
      )}

      {/* Main Voice Call Stage */}
      <div className="relative overflow-hidden rounded-3xl border border-border bg-gradient-to-b from-[#0b1020] via-[#090d18] to-[#0b0e1a] p-6 sm:p-10 text-white shadow-2xl">
        {/* Ambient Glow */}
        <div
          className={`pointer-events-none absolute -left-24 top-1/2 h-72 w-72 -translate-y-1/2 rounded-full bg-blue-600/20 blur-3xl transition-opacity duration-500 ${
            isASpeaking || isAThinking ? "opacity-100" : "opacity-30"
          }`}
        />
        <div
          className={`pointer-events-none absolute -right-24 top-1/2 h-72 w-72 -translate-y-1/2 rounded-full bg-violet-600/20 blur-3xl transition-opacity duration-500 ${
            isBSpeaking || isBThinking ? "opacity-100" : "opacity-30"
          }`}
        />

        {/* Stage Header */}
        <div className="relative z-10 mb-8 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="text-sm font-semibold">
              {activeConv ? activeConv.title : "Ready to Start Voice Call"}
            </span>
            {activeConv && <StatusBadge status={activeConv.status} />}
          </div>
          {activeConv && (
            <span className="text-xs text-slate-400">
              Round {activeConv.current_round} /{" "}
              {activeConv.max_rounds === 0 ? "∞" : activeConv.max_rounds}
            </span>
          )}
        </div>

        {/* Dual Animated Voice Orbs */}
        <div className="relative z-10 grid grid-cols-1 items-center gap-10 sm:grid-cols-2">
          {/* Agent A Orb */}
          <div className="flex flex-col items-center gap-4">
            <div className="relative flex h-40 w-40 items-center justify-center">
              {isASpeaking && (
                <>
                  <motion.div
                    className="absolute inset-0 rounded-full border-2 border-blue-400/50"
                    animate={{ scale: [1, 1.38], opacity: [0.7, 0] }}
                    transition={{
                      duration: 1.4,
                      repeat: Infinity,
                      ease: "easeOut",
                    }}
                  />
                  <motion.div
                    className="absolute inset-2 rounded-full border border-cyan-300/40"
                    animate={{ scale: [1, 1.25], opacity: [0.8, 0] }}
                    transition={{
                      duration: 1.4,
                      delay: 0.35,
                      repeat: Infinity,
                      ease: "easeOut",
                    }}
                  />
                </>
              )}
              <motion.div
                animate={
                  isASpeaking
                    ? { scale: [1, 1.09, 0.98, 1.07, 1] }
                    : isAThinking
                      ? { scale: [1, 1.03, 1], opacity: [0.85, 1, 0.85] }
                      : { scale: 1 }
                }
                transition={{
                  duration: isASpeaking ? 1.1 : 1.8,
                  repeat: Infinity,
                  ease: "easeInOut",
                }}
                className={`flex h-28 w-28 items-center justify-center rounded-full bg-gradient-to-br from-blue-400 via-blue-600 to-cyan-500 shadow-[0_0_50px_rgba(59,130,246,0.55)] ${
                  isASpeaking ? "ring-4 ring-blue-300/40" : ""
                }`}
              >
                {isAThinking ? (
                  <Loader2 className="h-9 w-9 animate-spin text-white/90" />
                ) : (
                  <Bot className="h-10 w-10 text-white" />
                )}
              </motion.div>
            </div>
            <div className="text-center">
              <div className="text-base font-semibold text-blue-200">
                {activeConv?.agent_a?.name ||
                  agents.find((a) => a.id === agentAId)?.name ||
                  "Agent A"}
              </div>
              <div className="text-[11px] text-slate-400">
                {isASpeaking
                  ? loadingAudio
                    ? "Generating voice..."
                    : "Speaking..."
                  : isAThinking
                    ? "Thinking..."
                    : `Listening · ${engine === "gemini" ? geminiVoiceA : "Browser"}`}
              </div>
            </div>
          </div>

          {/* Agent B Orb */}
          <div className="flex flex-col items-center gap-4">
            <div className="relative flex h-40 w-40 items-center justify-center">
              {isBSpeaking && (
                <>
                  <motion.div
                    className="absolute inset-0 rounded-full border-2 border-violet-400/50"
                    animate={{ scale: [1, 1.38], opacity: [0.7, 0] }}
                    transition={{
                      duration: 1.4,
                      repeat: Infinity,
                      ease: "easeOut",
                    }}
                  />
                  <motion.div
                    className="absolute inset-2 rounded-full border border-fuchsia-300/40"
                    animate={{ scale: [1, 1.25], opacity: [0.8, 0] }}
                    transition={{
                      duration: 1.4,
                      delay: 0.35,
                      repeat: Infinity,
                      ease: "easeOut",
                    }}
                  />
                </>
              )}
              <motion.div
                animate={
                  isBSpeaking
                    ? { scale: [1, 1.09, 0.98, 1.07, 1] }
                    : isBThinking
                      ? { scale: [1, 1.03, 1], opacity: [0.85, 1, 0.85] }
                      : { scale: 1 }
                }
                transition={{
                  duration: isBSpeaking ? 1.1 : 1.8,
                  repeat: Infinity,
                  ease: "easeInOut",
                }}
                className={`flex h-28 w-28 items-center justify-center rounded-full bg-gradient-to-br from-violet-400 via-violet-600 to-fuchsia-500 shadow-[0_0_50px_rgba(139,92,246,0.55)] ${
                  isBSpeaking ? "ring-4 ring-violet-300/40" : ""
                }`}
              >
                {isBThinking ? (
                  <Loader2 className="h-9 w-9 animate-spin text-white/90" />
                ) : (
                  <Bot className="h-10 w-10 text-white" />
                )}
              </motion.div>
            </div>
            <div className="text-center">
              <div className="text-base font-semibold text-violet-200">
                {activeConv?.agent_b?.name ||
                  agents.find((a) => a.id === agentBId)?.name ||
                  "Agent B"}
              </div>
              <div className="text-[11px] text-slate-400">
                {isBSpeaking
                  ? loadingAudio
                    ? "Generating voice..."
                    : "Speaking..."
                  : isBThinking
                    ? "Thinking..."
                    : `Listening · ${engine === "gemini" ? geminiVoiceB : "Browser"}`}
              </div>
            </div>
          </div>
        </div>

        {/* Live Subtitle / Caption Box */}
        <div className="relative z-10 mx-auto mt-10 max-w-3xl rounded-2xl border border-white/10 bg-white/5 px-5 py-4 text-center backdrop-blur">
          {captionMsg ? (
            <>
              <div
                className={`mb-1 text-[11px] font-semibold uppercase tracking-wider ${
                  captionMsg.sender_role === "agent_a"
                    ? "text-blue-300"
                    : captionMsg.sender_role === "agent_b"
                      ? "text-violet-300"
                      : "text-emerald-300"
                }`}
              >
                {captionMsg.sender_name} · Round {captionMsg.round_number}
              </div>
              <p className="text-sm leading-relaxed text-slate-100">
                {stripMarkdownForSpeech(captionMsg.content)}
              </p>
            </>
          ) : (
            <p className="text-xs text-slate-400">
              Start a new voice call below or pick a previous conversation to
              replay it with alternating voice models.
            </p>
          )}
        </div>

        {/* Docked Call Controls */}
        <div className="relative z-10 mt-8 flex flex-wrap items-center justify-center gap-3">
          <button
            onClick={toggleMute}
            className={`inline-flex h-12 w-12 items-center justify-center rounded-full border transition ${
              muted
                ? "border-amber-500/40 bg-amber-500/20 text-amber-300"
                : "border-white/15 bg-white/10 text-white hover:bg-white/20"
            }`}
            title={muted ? "Unmute voice" : "Mute voice"}
          >
            {muted ? (
              <VolumeX className="h-5 w-5" />
            ) : (
              <Volume2 className="h-5 w-5" />
            )}
          </button>

          {activeConv && messages.length > 0 && (
            <button
              onClick={handleReplayAll}
              className="inline-flex h-12 items-center gap-2 rounded-full border border-white/15 bg-white/10 px-5 text-xs font-medium text-white hover:bg-white/20"
            >
              <RotateCcw className="h-4 w-4" /> Replay Call
            </button>
          )}

          {(speakingRole || loadingAudio || playbackPaused) && (
            <>
              <button
                onClick={togglePausePlayback}
                className="inline-flex h-12 items-center gap-2 rounded-full bg-amber-500/90 px-5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                title={playbackPaused ? "Resume voice playback" : "Pause voice playback"}
              >
                {playbackPaused ? (
                  <>
                    <Play className="h-4 w-4" /> Resume Voice
                  </>
                ) : (
                  <>
                    <Pause className="h-4 w-4" /> Pause Voice
                  </>
                )}
              </button>
              <button
                onClick={stopSpeech}
                className="inline-flex h-12 items-center gap-2 rounded-full bg-rose-600 px-5 text-xs font-semibold text-white shadow-lg shadow-rose-600/30 hover:bg-rose-500"
                title="Stop voice playback"
              >
                <Square className="h-3.5 w-3.5" /> Stop Voice
              </button>
            </>
          )}

          {activeConv?.status === "running" ? (
            <button
              onClick={() => handleControl("pause")}
              className="inline-flex h-12 items-center gap-2 rounded-full bg-amber-500/90 px-5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
            >
              <Pause className="h-4 w-4" /> Pause Call
            </button>
          ) : activeConv && activeConv.status !== "completed" ? (
            <button
              onClick={() => handleControl("resume")}
              className="inline-flex h-12 items-center gap-2 rounded-full bg-emerald-500 px-5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
            >
              <Play className="h-4 w-4" /> Resume Call
            </button>
          ) : null}

          {activeConv && activeConv.status !== "completed" && (
            <button
              onClick={() => handleControl("stop")}
              className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-rose-600 text-white shadow-lg shadow-rose-600/30 hover:bg-rose-500"
              title="End Call"
            >
              <PhoneOff className="h-5 w-5" />
            </button>
          )}
        </div>
      </div>

      {/* Start New Call / Load Existing */}
      <div className="grid gap-5 lg:grid-cols-3">
        {/* Launch Fresh Voice Call */}
        <div className="lg:col-span-2 rounded-2xl border border-border bg-surface p-5 space-y-4">
          <h3 className="text-sm font-semibold">Start a New Voice Call</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="block text-[11px] font-medium text-blue-400">
                Agent A
              </label>
              <select
                value={agentAId}
                onChange={(e) => {
                  setAgentAId(e.target.value);
                  const found = agents.find((x) => x.id === e.target.value);
                  if (found) setModelA(found.model);
                }}
                className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs outline-none"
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
                className="w-full rounded-lg border border-blue-500/30 bg-surface-2 px-2.5 py-1.5 text-[11px] outline-none"
              />
              <p className="text-[10px] text-muted">
                Chat brain model · pick TTS voice in Voice Settings
              </p>
            </div>
            <div className="space-y-1.5">
              <label className="block text-[11px] font-medium text-violet-400">
                Agent B
              </label>
              <select
                value={agentBId}
                onChange={(e) => {
                  setAgentBId(e.target.value);
                  const found = agents.find((x) => x.id === e.target.value);
                  if (found) setModelB(found.model);
                }}
                className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs outline-none"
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
                className="w-full rounded-lg border border-violet-500/30 bg-surface-2 px-2.5 py-1.5 text-[11px] outline-none"
              />
              <p className="text-[10px] text-muted">
                Chat brain model · pick TTS voice in Voice Settings
              </p>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-muted">
                Call Mode
              </label>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value)}
                className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs outline-none"
              >
                <option value="natural_chat">
                  Blind Natural Human Chat (No Topic)
                </option>
                <option value="debate">Debate</option>
                <option value="collaboration">Collaboration</option>
                <option value="brainstorming">Brainstorming</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-muted">
                Rounds
              </label>
              <select
                value={maxRounds}
                onChange={(e) => setMaxRounds(Number(e.target.value))}
                className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs outline-none"
              >
                {[3, 5, 10, 15].map((r) => (
                  <option key={r} value={r}>
                    {r} rounds
                  </option>
                ))}
                <option value={0}>∞ Unlimited</option>
              </select>
            </div>
          </div>

          <input
            type="text"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder={
              mode === "natural_chat"
                ? "Optional opening line (leave blank to start naturally with hi)..."
                : "Enter topic for the voice discussion..."
            }
            className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs outline-none focus:border-blue-500"
          />

          <button
            onClick={handleStartNewCall}
            disabled={starting}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 px-5 py-2.5 text-xs font-semibold text-white shadow-lg shadow-blue-500/20 hover:opacity-95 disabled:opacity-50"
          >
            <Phone className="h-4 w-4" />
            {starting ? "Connecting..." : "Start Live Voice Call"}
          </button>
        </div>

        {/* Replay Existing Conversation */}
        <div className="rounded-2xl border border-border bg-surface p-5 space-y-3">
          <h3 className="text-sm font-semibold">Open / Replay Existing</h3>
          <select
            value={selectedConvId}
            onChange={(e) => setSelectedConvId(e.target.value)}
            className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs outline-none"
          >
            <option value="">Choose a conversation...</option>
            {conversations.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title} ({c.message_count} msgs)
              </option>
            ))}
          </select>
          <p className="text-[11px] text-muted leading-relaxed">
            Pick any past chat and press <strong>Replay Call</strong> on the
            stage above to hear both agents speak back and forth.
          </p>
        </div>
      </div>

      {/* Live Transcript */}
      {messages.length > 0 && (
        <div className="rounded-2xl border border-border bg-surface p-5 space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
            Live Transcript
          </h3>
          <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
            {messages.map((m) => (
              <div
                key={m.id}
                onClick={() => {
                  stopSpeech();
                  setMuted(false);
                  mutedRef.current = false;
                  enqueueSpeech(m);
                }}
                className={`cursor-pointer rounded-xl border p-3 text-xs transition ${
                  captionMsg?.id === m.id && speakingRole
                    ? "border-accent bg-accent/10"
                    : "border-border bg-surface-2/60 hover:border-blue-500/30"
                }`}
              >
                <div className="mb-1 flex items-center justify-between">
                  <span
                    className={`font-semibold ${
                      m.sender_role === "agent_a"
                        ? "text-blue-400"
                        : m.sender_role === "agent_b"
                          ? "text-violet-400"
                          : "text-emerald-400"
                    }`}
                  >
                    {m.sender_name}
                  </span>
                  <span className="text-[10px] text-muted">
                    Round {m.round_number} · Click to speak
                  </span>
                </div>
                <p className="text-muted">
                  {stripMarkdownForSpeech(m.content)}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default function VoiceCallPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-64 items-center justify-center text-sm text-muted">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading Voice Call
          Studio...
        </div>
      }
    >
      <VoiceCallStudioInner />
    </Suspense>
  );
}
