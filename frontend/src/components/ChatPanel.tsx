"use client";
import { demo } from "@/lib/demo";

import Threads from "./bits/Threads";
import { memo, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
const Answer = dynamic(() => import("./Answer"), {
  loading: () => <span role="status">Formatting answer…</span>,
});
import {
  Bot,
  ChevronDown,
  ArrowUp,
  ArrowUpRight,
  Sparkles,
  Box,
  ChartSpline,
  BookOpen,
  Copy,
  User,
  Wrench,
} from "lucide-react";
import { ShinyText } from "@/components/ui/ShinyText";
import { StaggerItem, StaggerList } from "@/components/ui/StaggerList";
import type {
  AirfoilDetail,
  ChatMessage,
  LLMProviderPreference,
} from "@/lib/types";

const PRESET_PROMPTS = [
  "Design a 3D 3kg cargo aircraft with 200cm span at 14 m/s cruise & 8.5 m/s stall",
  "Compare S1223 vs E423 on my 3kg cargo lifter",
  "Explain static margin & tail volume sizing",
];

const PROVIDER_OPTIONS: {
  id: LLMProviderPreference;
  label: string;
  title: string;
}[] = [
  {
    id: "auto",
    label: "Auto · Groq",
    title: "Try Groq first, fall back to Gemini on error/limit",
  },
  { id: "groq", label: "Groq", title: "Route exclusively via Groq" },
  { id: "gemini", label: "Gemini", title: "Route exclusively via Gemini 3.5" },
];

function formatTotalLatency(ms: number): string {
  if (!Number.isFinite(ms)) return "0ms total";
  if (ms < 1000) return `${Math.round(ms)}ms total`;
  return `${(ms / 1000).toFixed(2)}s total`;
}

// Illustrative extrusion of the selected section, not a solved wing.
const SectionMesh = memo(function SectionMesh({
  profile,
}: {
  profile: AirfoilDetail;
}) {
  const points = profile.coordinates;
  const project = ([x, y]: number[], t: number) =>
    [
      28 + 162 * t + x * (180 - 56 * t),
      104 - 83 * t + 35 * x - y * (180 - 56 * t),
    ].join(",");
  return (
    <svg
      className="mesh"
      viewBox="0 0 340 160"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
    >
      {Array.from({ length: 21 }, (_, i) => 20 - i).map((i) => (
        <polygon
          key={i}
          points={points.map((pt) => project(pt, i / 20)).join(" ")}
          strokeOpacity={i === 0 ? 1 : 0.43}
          strokeWidth={i === 0 ? 1.6 : 0.65}
          fill="#42ceef"
          fillOpacity={i === 0 ? 0.14 : 0.025}
        />
      ))}
      {points
        .filter((_, i) => i % Math.ceil(points.length / 36) === 0)
        .map((pt, i) => (
          <polyline
            key={i}
            points={project(pt, 0) + " " + project(pt, 1)}
            strokeWidth=".6"
            opacity=".55"
          />
        ))}
    </svg>
  );
});
function CopyAnswer({ text }: { text: string }) {
  const [label, setLabel] = useState("Copy");
  return (
    <button
      className="copy"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setLabel("Copied");
        } catch {
          setLabel("Copy failed");
        }
        setTimeout(() => setLabel("Copy"), 2000);
      }}
    >
      <Copy size={13} />
      <span aria-live="polite">{label}</span>
    </button>
  );
}
interface ChatPanelProps {
  labDraft?: { text: string };
  context: string;
  profile?: AirfoilDetail;
  messages: ChatMessage[];
  isLoading: boolean;
  provider: LLMProviderPreference;
  onProviderChange: (provider: LLMProviderPreference) => void;
  onSendMessage: (text: string) => void;
}

export function ChatPanel({
  labDraft,
  context,
  profile,
  messages,
  isLoading,
  provider,
  onProviderChange,
  onSendMessage,
}: ChatPanelProps) {
  const [input, setInput] = useState("");
  const composer = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (labDraft) {
      setInput((old) => (old ? old + "\n" + labDraft.text : labDraft.text));
      composer.current?.focus();
    }
  }, [labDraft]);
  const [showPresets, setShowPresets] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "instant", block: "end" });
  }, [messages, isLoading]);

  const submitText = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || isLoading) return;
    setInput("");
    setShowPresets(false);
    onSendMessage(trimmed);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitText(input);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!e.nativeEvent.isComposing && e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submitText(input);
    }
  };

  return (
    <section
      aria-label="Engineering Co-pilot Chat"
      className="flex h-full min-h-0 min-w-0 flex-col border-b border-hairline bg-panel lg:border-b-0"
    >
      <div className="chat-head">
        <Sparkles size={18} />
        <h2>{demo ? "Workbench guide" : "Copilot"}</h2>
        <select
          aria-label="AI provider"
          value={provider}
          onChange={(e) =>
            onProviderChange(e.target.value as LLMProviderPreference)
          }
        >
          {PROVIDER_OPTIONS.map((opt) => (
            <option key={opt.id} value={opt.id} title={opt.title}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>
      <div className="feed min-h-0 flex-1 overflow-y-auto">
        <div className="space-y-3">
          {messages.length === 0 && (
            <div className="welcome">
              {profile && (
                <figure
                  title={
                    profile.name.toUpperCase() +
                    " · illustrative section extrusion"
                  }
                >
                  <div aria-hidden="true" className="streamlines">
                    <Threads
                      color="#b59afe"
                      accentColor="#ffa773"
                      enableMouseInteraction
                      lineCount={18}
                      speed={0.4}
                    />
                  </div>
                  <SectionMesh profile={profile} />
                </figure>
              )}
              <h3>
                {demo ? "From section to aircraft" : "What are you designing?"}
              </h3>
              <p>
                Compare airfoils, size a wing or turn a mission brief into a 3D
                aircraft model.
              </p>
            </div>
          )}
          {demo && (
            <div className="demo-guide">
              <h4>Try the demo</h4>
              <p>
                Explore eight airfoils across 96 Reynolds numbers using saved
                NeuralFoil results.
              </p>
              <p>
                Wing sizing and Flight Lab run in your browser. The 3D Studio
                includes seven solved mission presets.
              </p>
              {input && <p>{input}</p>}
              <a href="https://github.com/abhayjha07/aerocopilot#getting-started">
                Set up live AI chat, uploads and custom solves ↗
              </a>
            </div>
          )}
          {!demo && (messages.length === 0 || showPresets) && (
            <div className="examples">
              <h4>Suggested requests</h4>
              {[context, ...PRESET_PROMPTS].map((prompt, i) => {
                const Icon = [ChartSpline, Box, ChartSpline, BookOpen][i];
                return (
                  <button
                    disabled={isLoading}
                    key={prompt}
                    title={prompt}
                    onClick={() => {
                      setInput(prompt);
                      document
                        .querySelector<HTMLTextAreaElement>(
                          ".composer textarea",
                        )
                        ?.focus();
                    }}
                  >
                    <Icon size={16} />
                    <span>
                      {
                        [
                          "Explain current analysis",
                          "Design a 3 kg cargo aircraft",
                          "Compare high-lift airfoils",
                          "Explain static margin",
                        ][i]
                      }
                    </span>
                    <ArrowUpRight size={15} />
                  </button>
                );
              })}
            </div>
          )}
          {messages.map((msg) => {
            const isUser = msg.role === "user";
            return (
              <article
                key={msg.id}
                className={
                  isUser
                    ? "flex justify-end gap-2.5"
                    : "flex justify-start gap-2.5 border-b border-hairline pb-3.5 last:border-b-0"
                }
              >
                {!isUser && (
                  <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] border border-line bg-elevated text-primary">
                    <Bot className="h-3.5 w-3.5" aria-hidden="true" />
                  </div>
                )}

                <div
                  className={
                    isUser
                      ? "max-w-[88%] rounded-md border border-line bg-elevated px-3.5 py-2.5 text-primary"
                      : msg.error
                        ? "max-w-[92%] rounded-md border border-[#EF4444]/40 bg-[#EF4444]/10 px-3.5 py-2.5 text-red-200"
                        : "min-w-0 flex-1 bg-panel py-0.5 text-primary"
                  }
                >
                  {msg.toolCalls && msg.toolCalls.length > 0 && (
                    <StaggerList
                      ariaLabel="Executed deterministic tools"
                      className="mb-2 flex flex-wrap gap-1.5"
                    >
                      {msg.toolCalls.map((tc, idx) => (
                        <StaggerItem key={`${tc.name}-${idx}`} index={idx}>
                          <details className="group rounded-[4px] border border-line bg-elevated text-[11px]">
                            <summary className="flex cursor-pointer list-none items-center gap-1.5 px-2 py-0.5 font-mono text-secondary transition hover:text-primary select-none">
                              <Wrench
                                className="h-3 w-3 shrink-0 text-muted"
                                aria-hidden="true"
                              />
                              <span>{tc.name}</span>
                              <ChevronDown
                                className="h-3 w-3 transition-transform group-open:rotate-180"
                                aria-hidden="true"
                              />
                            </summary>
                            <pre className="max-w-xs overflow-x-auto border-t border-hairline px-2 py-1.5 font-mono text-[10px] text-secondary">
                              {JSON.stringify(tc.args, null, 2)}
                            </pre>
                          </details>
                        </StaggerItem>
                      ))}
                    </StaggerList>
                  )}

                  {isUser ? (
                    <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-primary">
                      {msg.content}
                    </p>
                  ) : (
                    <>
                      <div className="aero-markdown">
                        <strong className="caption">
                          {msg.error ? "Service status" : "AI interpretation"}
                        </strong>
                        <Answer text={msg.content} />
                      </div>

                      {msg.error && (
                        <button
                          className="action"
                          disabled={isLoading}
                          onClick={() => {
                            const previous =
                              messages[messages.indexOf(msg) - 1];
                            if (previous?.role === "user")
                              setInput(previous.content);
                          }}
                        >
                          Edit request
                        </button>
                      )}
                      {!msg.error && <CopyAnswer text={msg.content} />}
                      {!msg.error && msg.providerUsed && msg.latencyMs && (
                        <footer className="telemetry-num mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 border-t border-hairline pt-1.5 text-[10px] text-muted">
                          <span className="font-semibold uppercase text-secondary">
                            {msg.providerUsed.toUpperCase()}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{msg.modelUsed}</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {formatTotalLatency(msg.latencyMs.total_ms)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {Math.round(msg.latencyMs.tool_ms)}ms tools
                          </span>
                        </footer>
                      )}
                    </>
                  )}
                </div>

                {isUser && (
                  <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] border border-line bg-elevated text-secondary">
                    <User className="h-3.5 w-3.5" aria-hidden="true" />
                  </div>
                )}
              </article>
            );
          })}

          {isLoading && (
            <div
              role="status"
              aria-live="polite"
              className="flex items-center gap-2.5 rounded-md border border-line bg-elevated px-3 py-2 text-xs"
            >
              <span
                className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-primary border-t-transparent"
                aria-hidden="true"
              />
              <ShinyText
                text={
                  provider === "gemini"
                    ? "Analyzing with Gemini…"
                    : "Analyzing your request…"
                }
                className="text-[11px]"
              />
            </div>
          )}
          <div ref={endRef} />
        </div>
      </div>

      <form className="composer" onSubmit={handleSubmit}>
        <div>
          <textarea
            ref={composer}
            aria-label="Ask AeroCopilot"
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Ask about a design or airfoil…"
          />
          <div>
            {messages.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setShowPresets(!showPresets);
                  if (!showPresets)
                    endRef.current?.closest(".feed")?.scrollTo(0, 0);
                }}
                aria-expanded={showPresets}
              >
                {showPresets ? "Hide" : "Show"} suggestions
              </button>
            ) : (
              <span>Shift + Enter for a new line</span>
            )}
            <button
              className="primary"
              aria-label="Send message"
              disabled={isLoading || !input.trim()}
            >
              <ArrowUp size={18} />
            </button>
          </div>
        </div>
        <p>Chat requires a configured AI provider. Check results.</p>
      </form>
    </section>
  );
}
