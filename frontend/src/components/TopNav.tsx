"use client";

import { BookPlus, FileUp, Plane, RefreshCw } from "lucide-react";
import { DecryptedText } from "@/components/ui/DecryptedText";
import type { HealthResponse } from "@/lib/types";

interface TopNavProps {
  health: HealthResponse | null;
  healthError: string | null;
  onRefreshHealth: () => void;
  onOpenUploadModal: () => void;
  onOpenIngestModal: () => void;
}

export function TopNav({
  health,
  healthError,
  onRefreshHealth,
  onOpenUploadModal,
  onOpenIngestModal,
}: TopNavProps) {
  const isOnline = Boolean(health);

  return (
    <header className="flex min-h-[50px] shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#222226] bg-[#09090B] px-4 py-1.5 lg:min-h-[50px] lg:flex-nowrap lg:py-0">
      <div className="flex min-w-0 items-center gap-2.5">
        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[4px] border border-[#27272A] bg-[#141417] text-[#FAFAFA]">
          <Plane className="h-3.5 w-3.5" aria-hidden="true" />
        </div>
        <div className="flex min-w-0 items-center gap-2.5">
          <h1 className="truncate text-sm font-semibold tracking-tight text-[#FAFAFA]">
            <DecryptedText text="AeroCopilot" durationMs={460} />
          </h1>
          <span className="hidden shrink-0 rounded-[4px] border border-[#222226] bg-[#141417] px-2 py-0.5 font-mono text-[10px] font-medium tracking-wider text-[#71717A] xl:inline-flex xl:items-center">
            AIRFOIL COMPARISON & AIRCRAFT SIZING
          </span>
        </div>
      </div>

      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <div
          className="inline-flex h-7 items-center gap-2 rounded-[4px] border border-[#27272A] bg-[#141417] px-2.5 text-[11px]"
          title={
            health
              ? `Database: ${health.database} | pgvector: ${health.pgvector_enabled}`
              : healthError ?? "Checking backend health"
          }
        >
          <span
            className={`inline-flex h-1.5 w-1.5 rounded-full ${
              isOnline ? "bg-[#10B981]" : "bg-[#EF4444]"
            }`}
            aria-hidden="true"
          />

          {health ? (
            <span className="font-mono tabular-nums text-[#A1A1AA]">
              <strong className="font-semibold text-[#FAFAFA]">
                {health.airfoils_count.toLocaleString()} Airfoils
              </strong>
              <span className="mx-1.5 text-[#3F3F46]">/</span>
              <span className="text-[#71717A]">
                {health.aero_docs_count} KB Chunks
              </span>
            </span>
          ) : (
            <span className="font-mono text-[#A1A1AA]">{healthError ? "Backend unavailable" : "Connecting…"}</span>
          )}

          <button
            type="button"
            onClick={onRefreshHealth}
            className="ml-0.5 inline-flex h-5 w-5 items-center justify-center rounded-[4px] text-[#71717A] transition hover:bg-[#1E1E22] hover:text-[#FAFAFA]"
            aria-label="Refresh database status"
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenUploadModal}
          className="inline-flex h-7 shrink-0 whitespace-nowrap items-center gap-1.5 rounded-[4px] border border-[#27272A] bg-[#141417] px-2.5 text-xs font-medium text-[#E4E4E7] transition hover:border-[#3F3F46] hover:bg-[#1E1E22]"
        >
          <FileUp className="h-3.5 w-3.5 text-[#A1A1AA]" aria-hidden="true" />
          <span>Upload airfoil (.dat)</span>
        </button>

        <button
          type="button"
          onClick={onOpenIngestModal}
          className="inline-flex h-7 shrink-0 whitespace-nowrap items-center gap-1.5 rounded-[4px] border border-[#27272A] bg-[#141417] px-2.5 text-xs font-medium text-[#E4E4E7] transition hover:border-[#3F3F46] hover:bg-[#1E1E22]"
        >
          <BookPlus className="h-3.5 w-3.5 text-[#A1A1AA]" aria-hidden="true" />
          <span>Add reference document</span>
        </button>
      </div>
    </header>
  );
}
