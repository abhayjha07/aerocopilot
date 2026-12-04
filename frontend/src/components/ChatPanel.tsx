"use client";

import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Bot,
  ChevronDown,
  Send,
  Terminal,
  User,
  Wrench,
} from "lucide-react";
import { ShinyText } from "@/components/ui/ShinyText";
import { StaggerItem, StaggerList } from "@/components/ui/StaggerList";
import type { ChatMessage, LLMProviderPreference } from "@/lib/types";

const PRESET_PROMPTS = [
  "Compare GOE 506 vs S3021 at Re 250k",
  "Design a 3D 3kg cargo aircraft with 200cm span at 14 m/s cruise & 8.5 m/s stall",
  "Compare S1223 vs E423 on my 3kg cargo lifter",
  "Explain static margin & tail volume sizing",
];

const PROVIDER_OPTIONS: {
  id: LLMProviderPreference;
  label: string;
  title: string;
}[] = [
  { id: "auto", label: "Auto · Groq", title: "Try Groq first, fall back to Gemini on error/limit" },
  { id: "groq", label: "Groq", title: "Route exclusively via Groq" },
  { id: "gemini", label: "Gemini", title: "Route exclusively via Gemini 3.5" },
];

function formatTotalLatency(ms: number): string {
  if (!Number.isFinite(ms)) return "0ms total";
  if (ms < 1000) return `${Math.round(ms)}ms total`;
  return `${(ms / 1000).toFixed(2)}s total`;
}

interface ChatPanelProps {
  messages: ChatMessage[];
  isLoading: boolean;
  provider: LLMProviderPreference;
  onProviderChange: (provider: LLMProviderPreference) => void;
  onSendMessage: (text: string) => void;
}

export function ChatPanel({
  messages,
  isLoading,
  provider,
  onProviderChange,
  onSendMessage,
}: ChatPanelProps) {
  const [input, setInput] = useState("");
  const [showPresets, setShowPresets] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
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
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submitText(input);
    }
  };

  return (
    <section
      aria-label="Engineering Co-pilot Chat"
      className="flex h-full min-h-0 min-w-0 flex-col border-b border-[#222226] bg-[#09090B] lg:border-b-0"
    >
      {/* Compact Monochrome Header + Provider Router */}
      <div className="flex min-h-[42px] shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#222226] bg-[#0C0C0E] px-3 py-1.5">
        <div className="flex items-center gap-2">
          <Terminal className="h-3.5 w-3.5 text-[#A1A1AA]" aria-hidden="true" />
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#FAFAFA]">
            Co-pilot
          </h2>
          {messages.length > 0 && (
            <button
              type="button"
              aria-expanded={showPresets}
              onClick={() => setShowPresets((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-[4px] border border-[#27272A] bg-[#141417] px-2 py-0.5 font-mono text-[10px] text-[#A1A1AA] transition hover:border-[#3F3F46] hover:bg-[#1E1E22] hover:text-[#FAFAFA]"
            >
              <span>Presets</span>
              <ChevronDown
                className={`h-3 w-3 transition-transform ${
                  showPresets ? "rotate-180" : ""
                }`}
                aria-hidden="true"
              />
            </button>
          )}
        </div>

        <div
          role="group"
          aria-label="LLM Provider Router"
          className="inline-flex items-center rounded-[4px] border border-[#27272A] bg-[#141417] p-0.5 font-mono text-[10px]"
        >
          {PROVIDER_OPTIONS.map((opt) => {
            const active = provider === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                disabled={isLoading}
                title={opt.title}
                onClick={() => onProviderChange(opt.id)}
                className={`rounded-[3px] px-2 py-0.5 transition disabled:opacity-60 ${
                  active
                    ? "bg-[#27272A] font-medium text-[#FFFFFF]"
                    : "text-[#A1A1AA] hover:text-[#FAFAFA]"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Collapsible preset drawer */}
      {messages.length > 0 && showPresets && (
        <div className="shrink-0 border-b border-[#222226] bg-[#0C0C0E] px-3.5 py-2">
          <div className="flex flex-wrap gap-1.5">
            {PRESET_PROMPTS.map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={isLoading}
                onClick={() => submitText(preset)}
                className="rounded-[4px] border border-[#27272A] bg-[#141417] px-2.5 py-1 text-left text-[11px] text-[#A1A1AA] transition hover:border-[#3F3F46] hover:bg-[#1E1E22] hover:text-[#FAFAFA] disabled:opacity-50"
              >
                {preset}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Flat Monochrome Message Feed (#09090B surface) */}
      <div className="min-h-0 flex-1 overflow-y-auto bg-[#09090B] px-3.5 py-3.5">
        <div className="space-y-3">
          {messages.length === 0 && (
            <div className="space-y-3">
              <div className="rounded-md border border-[#222226] bg-[#0C0C0E] p-3.5 text-xs leading-relaxed text-[#A1A1AA]">
                <p className="mb-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-[#FAFAFA]">
                  Deterministic Physics Co-pilot
                </p>
                <p>
                  Every C<sub>l</sub>, C<sub>d</sub>, C<sub>m</sub>, Reynolds
                  number, 3D VLM stability derivative, and flight envelope is
                  solved deterministically via{" "}
                  <code className="rounded-[4px] border border-[#27272A] bg-[#141417] px-1 py-0.5 font-mono text-[#FAFAFA]">
                    NeuralFoil
                  </code>{" "}
                  and{" "}
                  <code className="rounded-[4px] border border-[#27272A] bg-[#141417] px-1 py-0.5 font-mono text-[#FAFAFA]">
                    AeroSandbox
                  </code>
                  .
                </p>
              </div>

              <div className="space-y-1.5">
                <p className="px-0.5 font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                  Quick-start engineering prompts
                </p>
                <div className="grid gap-1.5">
                  {PRESET_PROMPTS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      disabled={isLoading}
                      onClick={() => submitText(preset)}
                      className="flex items-center justify-between gap-2 rounded-[4px] border border-[#27272A] bg-[#141417] px-3 py-2 text-left text-xs text-[#E4E4E7] transition hover:border-[#3F3F46] hover:bg-[#18181B] disabled:opacity-50"
                    >
                      <span>{preset}</span>
                      <span className="shrink-0 whitespace-nowrap font-mono text-[10px] text-[#71717A]">
                        RUN →
                      </span>
                    </button>
                  ))}
                </div>
              </div>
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
                    : "flex justify-start gap-2.5 border-b border-[#222226] pb-3.5 last:border-b-0"
                }
              >
                {!isUser && (
                  <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] border border-[#27272A] bg-[#141417] text-[#FAFAFA]">
                    <Bot className="h-3.5 w-3.5" aria-hidden="true" />
                  </div>
                )}

                <div
                  className={
                    isUser
                      ? "max-w-[88%] rounded-md border border-[#27272A] bg-[#141417] px-3.5 py-2.5 text-[#FAFAFA]"
                      : msg.error
                      ? "max-w-[92%] rounded-md border border-[#EF4444]/40 bg-[#EF4444]/10 px-3.5 py-2.5 text-red-200"
                      : "min-w-0 flex-1 bg-[#09090B] py-0.5 text-[#FAFAFA]"
                  }
                >
                  {msg.toolCalls && msg.toolCalls.length > 0 && (
                    <StaggerList
                      ariaLabel="Executed deterministic tools"
                      className="mb-2 flex flex-wrap gap-1.5"
                    >
                      {msg.toolCalls.map((tc, idx) => (
                        <StaggerItem key={`${tc.name}-${idx}`} index={idx}>
                          <details className="group rounded-[4px] border border-[#27272A] bg-[#141417] text-[11px]">
                            <summary className="flex cursor-pointer list-none items-center gap-1.5 px-2 py-0.5 font-mono text-[#A1A1AA] transition hover:text-[#FAFAFA] select-none">
                              <Wrench className="h-3 w-3 shrink-0 text-[#71717A]" aria-hidden="true" />
                              <span>{tc.name}</span>
                              <ChevronDown
                                className="h-3 w-3 transition-transform group-open:rotate-180"
                                aria-hidden="true"
                              />
                            </summary>
                            <pre className="max-w-xs overflow-x-auto border-t border-[#222226] px-2 py-1.5 font-mono text-[10px] text-[#A1A1AA]">
                              {JSON.stringify(tc.args, null, 2)}
                            </pre>
                          </details>
                        </StaggerItem>
                      ))}
                    </StaggerList>
                  )}

                  {isUser ? (
                    <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-[#FAFAFA]">
                      {msg.content}
                    </p>
                  ) : (
                    <>
                      <div className="aero-markdown">
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>
                          {msg.content}
                        </ReactMarkdown>
                      </div>

                      {!msg.error && msg.providerUsed && msg.latencyMs && (
                        <footer className="telemetry-num mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 border-t border-[#222226] pt-1.5 text-[10px] text-[#71717A]">
                          <span className="font-semibold uppercase text-[#A1A1AA]">
                            {msg.providerUsed.toUpperCase()}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{msg.modelUsed}</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatTotalLatency(msg.latencyMs.total_ms)}</span>
                          <span aria-hidden="true">·</span>
                          <span>{Math.round(msg.latencyMs.tool_ms)}ms tools</span>
                        </footer>
                      )}
                    </>
                  )}
                </div>

                {isUser && (
                  <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] border border-[#27272A] bg-[#141417] text-[#A1A1AA]">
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
              className="flex items-center gap-2.5 rounded-md border border-[#27272A] bg-[#141417] px-3 py-2 text-xs"
            >
              <span
                className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-[#FAFAFA] border-t-transparent"
                aria-hidden="true"
              />
              <ShinyText
                text={
                  provider === "gemini"
                    ? "Routing via Gemini 3.5 + Deterministic Solvers..."
                    : "Routing via Groq + Deterministic Solvers..."
                }
                className="text-[11px]"
              />
            </div>
          )}
          <div ref={endRef} />
        </div>
      </div>

      {/* Bottom Monochrome Composer */}
      <form
        onSubmit={handleSubmit}
        className="shrink-0 border-t border-[#222226] bg-[#0C0C0E] p-3"
      >
        <div className="flex items-end gap-2 rounded-md border border-[#27272A] bg-[#141417] p-2 transition-colors focus-within:border-[#3F3F46]">
          <label htmlFor="chat-prompt-input" className="sr-only">
            Ask AeroCopilot
          </label>
          <textarea
            id="chat-prompt-input"
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Compare airfoils, generate NACA codes, run 3D VLM sizing, or query aero theory..."
            className="max-h-28 min-h-[42px] flex-1 resize-none bg-transparent px-1.5 py-1 text-[13px] text-[#FAFAFA] placeholder:text-[#71717A] focus:outline-none"
          />
          <button
            type="submit"
            disabled={isLoading || !input.trim()}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[4px] bg-[#FFFFFF] px-3 text-xs font-medium text-[#000000] transition hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Send</span>
          </button>
        </div>
      </form>
    </section>
  );
}
