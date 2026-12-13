"use client";

import type { CSSProperties, KeyboardEvent, PointerEvent } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { TopNav } from "@/components/TopNav";
import { ChatPanel } from "@/components/ChatPanel";
import { AeroCanvas } from "@/components/AeroCanvas";
import {
  IngestKnowledgeModal,
  UploadAirfoilModal,
} from "@/components/UploadModals";
import {
  calculateWingSizingApi,
  exportReportPdf,
  exportXflr5Bundle,
  fetchAirfoilDetail,
  fetchAirfoilPolar,
  fetchAirfoilsList,
  fetchHealth,
  runTradeStudy,
  sendChatMessage,
  synthesize3DAircraft,
} from "@/lib/api";
import type {
  Aircraft3DData,
  AirfoilDetail,
  AirfoilSummary,
  ChatMessage,
  HealthResponse,
  LLMProviderPreference,
  PolarData,
  Synthesize3DInput,
  TradeStudyRequest,
  TradeStudyResponse,
  WingSizingData,
} from "@/lib/types";

const DEFAULT_CHAT_PCT = 30;
const MIN_CHAT_PX = 320;
const MAX_CHAT_PCT = 48;

function clampPct(pct: number, containerWidthPx?: number): number {
  const minPct =
    containerWidthPx && containerWidthPx > 0
      ? Math.min(MAX_CHAT_PCT, (MIN_CHAT_PX / containerWidthPx) * 100)
      : 25;
  return Math.min(MAX_CHAT_PCT, Math.max(minPct, pct));
}

function triggerBrowserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export default function AeroCopilotWorkbench() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<AirfoilSummary[]>([]);

  const [activeAirfoils, setActiveAirfoils] = useState<AirfoilDetail[]>([]);
  const [activePolars, setActivePolars] = useState<PolarData[]>([]);
  const [sizingData, setSizingData] = useState<WingSizingData | null>(null);
  const [aircraft3dData, setAircraft3dData] = useState<Aircraft3DData | null>(
    null,
  );
  const [tradeStudyData, setTradeStudyData] =
    useState<TradeStudyResponse | null>(null);
  const [activeTab, setActiveTab] = useState<
    "geometry" | "polars" | "sizing" | "studio3d"
  >("geometry");
  const [reynolds, setReynolds] = useState<number>(250000);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [provider, setProvider] = useState<LLMProviderPreference>("auto");
  const [chatLoading, setChatLoading] = useState(false);
  const [isSolving, setIsSolving] = useState(false);
  const [solverError, setSolverError] = useState<string | null>(null);

  const [chatOpen, setChatOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [ingestOpen, setIngestOpen] = useState(false);

  // Resizable split-pane state (default 30% chat / 70% canvas)
  const [chatWidthPct, setChatWidthPct] = useState<number>(DEFAULT_CHAT_PCT);
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);

  const mainRef = useRef<HTMLElement | null>(null);
  const rightPaneRef = useRef<HTMLDivElement | null>(null);
  const reDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refreshBackendMetadata = useCallback(async () => {
    try {
      const [h, list] = await Promise.all([
        fetchHealth(),
        fetchAirfoilsList(3000),
      ]);
      setHealth(h);
      setHealthError(null);
      setCatalog(list);
    } catch (err) {
      setHealth(null);
      setHealthError(
        err instanceof Error ? err.message : "Unable to reach backend API",
      );
    }
  }, []);

  const loadInitialComparison = useCallback(async () => {
    setIsSolving(true);
    setSolverError(null);
    try {
      const [goeDetail, s3021Detail, goePolar, s3021Polar] = await Promise.all([
        fetchAirfoilDetail("goe506"),
        fetchAirfoilDetail("s3021"),
        fetchAirfoilPolar("goe506", 250000),
        fetchAirfoilPolar("s3021", 250000),
      ]);
      setActiveAirfoils([goeDetail, s3021Detail]);
      setActivePolars([goePolar, s3021Polar]);
    } catch (err) {
      setSolverError(
        err instanceof Error && err.message !== "Failed to fetch"
          ? err.message
          : "Could not load airfoils. Check the API connection and refresh the database status above.",
      );
    } finally {
      setIsSolving(false);
    }
  }, []);

  useEffect(() => {
    void refreshBackendMetadata();
    void loadInitialComparison();
  }, [refreshBackendMetadata, loadInitialComparison]);

  // Debounced ResizeObserver on the right canvas pane to keep Plotly 2D/3D plots in sync
  useEffect(() => {
    const el = rightPaneRef.current;
    if (!el) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const observer = new ResizeObserver(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        window.dispatchEvent(new Event("resize"));
      }, 60);
    });
    observer.observe(el);
    return () => {
      if (timer) clearTimeout(timer);
      observer.disconnect();
    };
  }, []);

  const handleSplitterPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDraggingSplit(true);
  };

  const handleSplitterPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!isDraggingSplit || !mainRef.current) return;
    const rect = mainRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const rawPct = ((rect.right - e.clientX) / rect.width) * 100;
    setChatWidthPct(clampPct(rawPct, rect.width));
  };

  const handleSplitterPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setIsDraggingSplit(false);
  };

  const handleSplitterKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const containerW = mainRef.current?.getBoundingClientRect().width;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      setChatWidthPct((prev) => clampPct(prev + 2, containerW));
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      setChatWidthPct((prev) => clampPct(prev - 2, containerW));
    } else if (e.key === "Home") {
      e.preventDefault();
      setChatWidthPct(clampPct(0, containerW));
    } else if (e.key === "End") {
      e.preventDefault();
      setChatWidthPct(MAX_CHAT_PCT);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setChatWidthPct(DEFAULT_CHAT_PCT);
    }
  };

  const handleSelectAirfoil = async (name: string, replaceAll: boolean) => {
    const clean = name.trim();
    if (!clean) return;
    setIsSolving(true);
    setSolverError(null);
    try {
      const [detail, polar] = await Promise.all([
        fetchAirfoilDetail(clean),
        fetchAirfoilPolar(clean, reynolds),
      ]);
      if (replaceAll) {
        setActiveAirfoils([detail]);
        setActivePolars([polar]);
      } else {
        setActiveAirfoils((prev) => {
          const rest = prev.filter((a) => a.name !== detail.name);
          return [...rest, detail];
        });
        setActivePolars((prev) => {
          const rest = prev.filter(
            (p) => p.airfoil_name !== polar.airfoil_name,
          );
          return [...rest, polar];
        });
      }
      // Refresh metadata in case a dynamic NACA code was newly persisted
      void refreshBackendMetadata();
    } catch (err) {
      setSolverError(
        err instanceof Error ? err.message : `Failed to solve '${clean}'.`,
      );
    } finally {
      setIsSolving(false);
    }
  };

  const handleRemoveAirfoil = (name: string) => {
    setActiveAirfoils((prev) => prev.filter((a) => a.name !== name));
    setActivePolars((prev) => prev.filter((p) => p.airfoil_name !== name));
  };

  const handleClearActive = () => {
    setActiveAirfoils([]);
    setActivePolars([]);
  };

  const handleReynoldsChange = (nextRe: number) => {
    setReynolds(nextRe);
    if (reDebounceRef.current) clearTimeout(reDebounceRef.current);
    reDebounceRef.current = setTimeout(async () => {
      if (activeAirfoils.length === 0) return;
      setIsSolving(true);
      setSolverError(null);
      try {
        const updatedPolars = await Promise.all(
          activeAirfoils.map((af) => fetchAirfoilPolar(af.name, nextRe)),
        );
        setActivePolars(updatedPolars);
      } catch (err) {
        setSolverError(
          err instanceof Error
            ? err.message
            : "Failed to recompute polars at updated Reynolds number.",
        );
      } finally {
        setIsSolving(false);
      }
    }, 180);
  };

  const handleComputeWingSizing = async (params: {
    mtow_kg: number;
    wingspan_cm: number;
    chord_cm: number;
    cruise_speed_ms: number;
  }) => {
    setSolverError(null);
    try {
      setSizingData(await calculateWingSizingApi(params));
    } catch (error) {
      setSolverError(
        error instanceof Error
          ? error.message
          : "Sizing failed. Check your inputs.",
      );
    }
  };

  const handleSynthesize3D = async (params: Synthesize3DInput) => {
    setSolverError(null);
    const result = await synthesize3DAircraft(params);
    setAircraft3dData(result);
    void refreshBackendMetadata();
  };

  const handleRunTradeStudy = async (
    payload: TradeStudyRequest,
  ): Promise<TradeStudyResponse> => {
    setSolverError(null);
    const result = await runTradeStudy(payload);
    setTradeStudyData(result);
    setAircraft3dData(result.config_b);
    void refreshBackendMetadata();
    return result;
  };

  const handleExportXflr5 = async (params: Synthesize3DInput) => {
    setSolverError(null);
    const { blob, filename } = await exportXflr5Bundle(params);
    triggerBrowserDownload(blob, filename);
  };

  const handleExportReport = async (
    payload: Synthesize3DInput | Aircraft3DData,
  ) => {
    setSolverError(null);
    const { blob, filename } = await exportReportPdf(payload);
    triggerBrowserDownload(blob, filename);
  };

  const handleSendMessage = async (text: string) => {
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      content: text,
    };
    const historyPayload = messages
      .filter((m) => !m.error)
      .map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => [...prev, userMsg]);
    setChatLoading(true);

    try {
      const resp = await sendChatMessage(text, historyPayload, provider);
      const assistantMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: "assistant",
        content: resp.reply,
        toolCalls: resp.tool_calls_used,
        providerUsed: resp.provider_used,
        modelUsed: resp.model_used,
        latencyMs: resp.latency_ms,
      };
      setMessages((prev) => [...prev, assistantMsg]);

      const vp = resp.visual_payload;
      if (vp.airfoils && vp.airfoils.length > 0) {
        setActiveAirfoils(vp.airfoils);
      }
      if (vp.polars && vp.polars.length > 0) {
        setActivePolars(vp.polars);
        setReynolds(Math.round(vp.polars[0].reynolds));
      }
      if (vp.sizing) {
        setSizingData(vp.sizing);
      }
      if (vp.trade_study) {
        setTradeStudyData(vp.trade_study);
        setAircraft3dData(vp.trade_study.config_b);
        setActiveTab("studio3d");
      } else if (vp.aircraft_3d) {
        setAircraft3dData(vp.aircraft_3d);
        setActiveTab("studio3d");
      }
      void refreshBackendMetadata();
    } catch (err) {
      const errText =
        err instanceof Error && err.message !== "Failed to fetch"
          ? err.message
          : "Chat is unavailable. Check the API connection and AI provider configuration.";
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: "assistant",
          content: `**Chat unavailable**\n\n${errText}`,
          error: true,
        },
      ]);
    } finally {
      setChatLoading(false);
    }
  };

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-canvas text-primary">
      <TopNav
        health={health}
        healthError={healthError}
        onRefreshHealth={() => {
          void refreshBackendMetadata();
          if (healthError && !activeAirfoils.length && !isSolving) {
            void loadInitialComparison();
          }
        }}
        onOpenUploadModal={() => setUploadOpen(true)}
        onOpenIngestModal={() => setIngestOpen(true)}
      />

      <nav className="mobile-switch lg:hidden" aria-label="Workspace">
        <button aria-pressed={!chatOpen} onClick={() => setChatOpen(false)}>
          Workbench
        </button>
        <button aria-pressed={chatOpen} onClick={() => setChatOpen(true)}>
          Copilot {chatLoading && "…"}
        </button>
      </nav>
      <main
        data-chat={chatOpen}
        ref={mainRef}
        style={
          {
            "--chat-pane-width": `${chatWidthPct.toFixed(2)}%`,
          } as CSSProperties
        }
        className={`flex min-h-0 flex-1 flex-col lg:flex-row-reverse ${
          isDraggingSplit ? "select-none cursor-col-resize" : ""
        }`}
      >
        <div className="assistant-pane order-2 h-full min-h-[200px] w-full min-w-0 shrink-0 lg:order-none lg:h-full lg:w-[var(--chat-pane-width)] lg:min-w-[320px] lg:max-w-[48%]">
          <ChatPanel
            profile={activeAirfoils[0]}
            messages={messages}
            isLoading={chatLoading}
            provider={provider}
            onProviderChange={setProvider}
            onSendMessage={(text) => void handleSendMessage(text)}
          />
        </div>

        {/* Desktop draggable vertical workbench divider (min 320px left / max 48% left, double-click resets to 30/70) */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize chat and aerodynamics workbench panes (double-click to reset)"
          aria-valuemin={Math.min(25, Math.floor(chatWidthPct))}
          aria-valuemax={MAX_CHAT_PCT}
          aria-valuenow={Math.round(chatWidthPct)}
          tabIndex={0}
          title="Drag to resize · Double-click to reset (30/70)"
          onPointerDown={handleSplitterPointerDown}
          onPointerMove={handleSplitterPointerMove}
          onPointerUp={handleSplitterPointerUp}
          onPointerCancel={handleSplitterPointerUp}
          onDoubleClick={() => setChatWidthPct(DEFAULT_CHAT_PCT)}
          onKeyDown={handleSplitterKeyDown}
          className={`group relative hidden w-1.5 shrink-0 cursor-col-resize items-center justify-center border-x border-hairline bg-canvas transition-colors lg:flex ${
            isDraggingSplit
              ? "bg-[#18181B] border-[#405367]"
              : "hover:bg-elevated"
          }`}
        >
          <span
            aria-hidden="true"
            className={`h-10 w-0.5 transition-colors ${
              isDraggingSplit
                ? "bg-primary"
                : "bg-line group-hover:bg-secondary"
            }`}
          />
        </div>

        <div
          ref={rightPaneRef}
          className="canvas-pane relative order-1 min-h-0 min-w-0 flex-1 lg:order-none "
        >
          {isDraggingSplit && (
            <div
              aria-hidden="true"
              className="absolute inset-0 z-50 cursor-col-resize bg-transparent select-none"
            />
          )}
          <AeroCanvas
            airfoilsCatalog={catalog}
            activeAirfoils={activeAirfoils}
            activePolars={activePolars}
            sizingData={sizingData}
            aircraft3dData={aircraft3dData}
            tradeStudyData={tradeStudyData}
            activeTab={activeTab}
            reynolds={reynolds}
            isSolving={isSolving}
            solverError={solverError}
            onTabChange={setActiveTab}
            onReynoldsChange={handleReynoldsChange}
            onSelectAirfoil={(name, replaceAll) =>
              void handleSelectAirfoil(name, replaceAll)
            }
            onRemoveAirfoil={handleRemoveAirfoil}
            onClearActive={handleClearActive}
            onComputeWingSizing={handleComputeWingSizing}
            onSynthesize3D={handleSynthesize3D}
            onRunTradeStudy={handleRunTradeStudy}
            onExportXflr5={handleExportXflr5}
            onExportReport={handleExportReport}
            onSwitchToStudioAirfoil={(name) => {
              setActiveTab("geometry");
              void handleSelectAirfoil(name, false);
            }}
          />
        </div>
      </main>

      <UploadAirfoilModal
        isOpen={uploadOpen}
        onClose={() => setUploadOpen(false)}
        onUploaded={(af) => {
          void refreshBackendMetadata();
          void handleSelectAirfoil(af.name, false);
        }}
      />

      <IngestKnowledgeModal
        isOpen={ingestOpen}
        onClose={() => setIngestOpen(false)}
        onIngested={() => {
          void refreshBackendMetadata();
        }}
      />
    </div>
  );
}
