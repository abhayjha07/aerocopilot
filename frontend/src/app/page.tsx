"use client";
import { demo, base } from "@/lib/demo";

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

  const [collapsed, setCollapsed] = useState(false);
  const lab = useRef<HTMLDialogElement>(null);
  const labFrame = useRef<HTMLIFrameElement>(null);
  const [labLoaded, setLabLoaded] = useState(false);
  const [labDraft, setLabDraft] = useState<{ text: string }>();
  function openLab() {
    palette.current?.close();
    setLabLoaded(true);
    lab.current?.showModal();
  }
  useEffect(() => {
    function receive(e: MessageEvent) {
      if (
        !lab.current?.open ||
        e.origin !== location.origin ||
        e.source !== labFrame.current?.contentWindow
      )
        return;
      if (e.data?.type === "lab-close") lab.current.close();
      if (e.data?.type === "lab-draft" && typeof e.data.text === "string") {
        lab.current.close();
        setCollapsed(false);
        setChatOpen(true);
        setLabDraft({ text: e.data.text });
      }
    }
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, []);
  const palette = useRef<HTMLDialogElement>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [ingestOpen, setIngestOpen] = useState(false);

  // Resizable split-pane state (default 30% chat / 70% canvas)
  const [chatWidthPct, setChatWidthPct] = useState<number>(DEFAULT_CHAT_PCT);
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);

  useEffect(() => {
    try {
      const width = Number(localStorage.getItem("aero-width"));
      if (width >= 20 && width <= 48) setChatWidthPct(width);
      setCollapsed(localStorage.getItem("aero-closed") === "true");
    } catch {}
    const key = (e: globalThis.KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        palette.current?.showModal();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  function togglePanel() {
    try {
      localStorage.setItem("aero-closed", String(!collapsed));
    } catch {}
    setCollapsed(!collapsed);
  }
  function rememberWidth(value: number) {
    try {
      localStorage.setItem("aero-width", String(value));
    } catch {}
  }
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

  const generation = useRef(0);
  const invalidate = useCallback(() => {
    if (reDebounceRef.current) clearTimeout(reDebounceRef.current);
    setIsSolving(false);
    return ++generation.current;
  }, []);
  const loadInitialComparison = useCallback(async () => {
    const request = invalidate();
    setIsSolving(true);
    setSolverError(null);
    try {
      const [goeDetail, s3021Detail, goePolar, s3021Polar] = await Promise.all([
        fetchAirfoilDetail("goe506"),
        fetchAirfoilDetail("s3021"),
        fetchAirfoilPolar("goe506", 250000),
        fetchAirfoilPolar("s3021", 250000),
      ]);
      if (request !== generation.current) return;
      setActiveAirfoils([goeDetail, s3021Detail]);
      setActivePolars([goePolar, s3021Polar]);
    } catch (err) {
      if (request !== generation.current) return;
      setSolverError(
        err instanceof Error && err.message !== "Failed to fetch"
          ? err.message
          : "Could not load airfoils. Check the API connection and refresh the database status above.",
      );
    } finally {
      if (request === generation.current) setIsSolving(false);
    }
  }, [invalidate]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void refreshBackendMetadata();
      void loadInitialComparison();
    }, 0);
    return () => {
      clearTimeout(timer);
      generation.current++;
      if (reDebounceRef.current) clearTimeout(reDebounceRef.current);
    };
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
    rememberWidth(chatWidthPct);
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
    const request = invalidate();
    setIsSolving(true);
    setSolverError(null);
    try {
      const [detail, polar] = await Promise.all([
        fetchAirfoilDetail(clean),
        fetchAirfoilPolar(clean, reynolds),
      ]);
      if (request !== generation.current) return;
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
      if (request !== generation.current) return;
      setSolverError(
        err instanceof Error ? err.message : `Failed to solve '${clean}'.`,
      );
    } finally {
      if (request === generation.current) setIsSolving(false);
    }
  };

  const handleRemoveAirfoil = (name: string) => {
    if (isSolving) return;
    invalidate();
    setActiveAirfoils((prev) => prev.filter((a) => a.name !== name));
    setActivePolars((prev) => prev.filter((p) => p.airfoil_name !== name));
  };

  const handleClearActive = () => {
    invalidate();
    setSolverError(null);
    setActiveAirfoils([]);
    setActivePolars([]);
  };

  const handleReynoldsChange = (nextRe: number) => {
    const request = invalidate();
    setReynolds(nextRe);
    setActivePolars([]);
    if (!activeAirfoils.length) return;
    setIsSolving(true);
    reDebounceRef.current = setTimeout(async () => {
      if (activeAirfoils.length === 0) return;

      setSolverError(null);
      try {
        const updatedPolars = await Promise.all(
          activeAirfoils.map((af) => fetchAirfoilPolar(af.name, nextRe)),
        );
        if (request !== generation.current) return;
        setActivePolars(updatedPolars);
      } catch (err) {
        if (request !== generation.current) return;
        setSolverError(
          err instanceof Error
            ? err.message
            : "Failed to recompute polars at updated Reynolds number.",
        );
      } finally {
        if (request === generation.current) setIsSolving(false);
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
    setTradeStudyData(null);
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
    const selectionAtSend = generation.current;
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
      if (
        generation.current === selectionAtSend &&
        (vp.airfoils?.length || vp.polars?.length)
      ) {
        invalidate();
        setSolverError(null);
        if (!vp.polars?.length) setActivePolars([]);
        if (vp.airfoils && vp.airfoils.length > 0) {
          setActiveAirfoils(vp.airfoils);
        }
        if (vp.polars && vp.polars.length > 0) {
          setActivePolars(vp.polars);
          setReynolds(Math.round(vp.polars[0].reynolds));
        }
      }
      if (vp.sizing) {
        setSizingData(vp.sizing);
      }
      if (vp.trade_study) {
        setTradeStudyData(vp.trade_study);
        setAircraft3dData(vp.trade_study.config_b);
        setActiveTab("studio3d");
      } else if (vp.aircraft_3d) {
        setTradeStudyData(null);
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
    <div
      data-pages={demo}
      style={
        { "--horizon": "url(" + base + "/lab/horizon.svg)" } as CSSProperties
      }
      className="flex h-dvh flex-col overflow-hidden bg-canvas text-primary"
    >
      <dialog ref={lab} className="lab-window" aria-label="Flight Lab">
        {labLoaded && (
          <iframe
            title="Flight Lab"
            ref={labFrame}
            src={base + "/lab/index.html?embedded" + (demo ? "&pages" : "")}
          />
        )}
      </dialog>
      <dialog ref={palette} className="commands">
        <h2>Workspace commands</h2>
        <button onClick={openLab}>Flight Lab · Optimize a wing</button>
        {(["geometry", "polars", "sizing", "studio3d"] as const).map((t, i) => (
          <button
            key={t}
            onClick={() => {
              setActiveTab(t);
              setChatOpen(false);
              palette.current?.close();
            }}
          >
            {
              [
                "Section analysis",
                "Aerodynamic polars",
                "Wing sizing",
                "Aircraft studio",
              ][i]
            }
          </button>
        ))}
        <button
          onClick={() => {
            setCollapsed(false);
            setChatWidthPct(DEFAULT_CHAT_PCT);
            try {
              ["aero-width", "aero-closed", "aero-intro"].forEach((k) =>
                localStorage.removeItem(k),
              );
            } catch {}
            palette.current?.close();
          }}
        >
          Reset layout and restore welcome on reload
        </button>
        <button onClick={() => palette.current?.close()}>Close</button>
      </dialog>
      <TopNav
        openLab={openLab}
        onCommands={() => palette.current?.showModal()}
        collapsed={collapsed}
        onToggle={togglePanel}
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
          {demo ? "Guide" : "Copilot"} {chatLoading && "…"}
        </button>
      </nav>
      <main
        data-collapsed={collapsed}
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
            labDraft={labDraft}
            context={
              activeTab === "studio3d" && tradeStudyData
                ? "Explain the trade-offs in this study: " +
                  tradeStudyData.trade_summary
                : activeTab === "studio3d" && aircraft3dData
                  ? "Explain these conceptual aircraft inputs: " +
                    JSON.stringify(aircraft3dData.inputs)
                  : activeTab === "sizing" && sizingData
                    ? "Explain this wing sizing: " + JSON.stringify(sizingData)
                    : "Explain the " +
                      (activeTab === "polars" ? "drag polars" : "geometry") +
                      " of " +
                      activeAirfoils.map((a) => a.name).join(" and ") +
                      " at Re " +
                      reynolds
            }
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
          onDoubleClick={() => {
            rememberWidth(DEFAULT_CHAT_PCT);
            setChatWidthPct(DEFAULT_CHAT_PCT);
          }}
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
