"use client";
import { demo, base } from "@/lib/demo";

import { BookPlus, FileUp, RefreshCw } from "lucide-react";

import type { HealthResponse } from "@/lib/types";

interface TopNavProps {
  openLab: () => void;
  onCommands: () => void;
  collapsed: boolean;
  onToggle: () => void;
  health: HealthResponse | null;
  healthError: string | null;
  onRefreshHealth: () => void;
  onOpenUploadModal: () => void;
  onOpenIngestModal: () => void;
}

export function TopNav({
  openLab,
  onCommands,
  collapsed,
  onToggle,
  health,
  healthError,
  onRefreshHealth,
  onOpenUploadModal,
  onOpenIngestModal,
}: TopNavProps) {
  return (
    <header className="topbar">
      <h1>
        <svg width="34" height="34" viewBox="0 0 40 40" aria-hidden="true">
          <path fill="currentColor" d="M1 29 32 4l-7 31-6-10 7-13L12 29Z" />
          <path fill="#e7faff" d="m13 35 6-9 3 5Z" />
        </svg>
        AeroCopilot
      </h1>
      <a
        onClick={(e) => {
          if (!e.metaKey && !e.ctrlKey && !e.shiftKey) {
            e.preventDefault();
            openLab();
          }
        }}
        href={base + "/lab/index.html"}
        className="flight-link"
        aria-label="Flight Lab"
      >
        <span>Flight </span>Lab <span>· Optimize</span> ↗
      </a>
      {demo ? (
        <a
          className="demo-source"
          href="https://github.com/abhayjha07/aerocopilot#getting-started"
        >
          Demo · GitHub ↗
        </a>
      ) : (
        <>
          {" "}
          <button
            className="health"
            onClick={onRefreshHealth}
            aria-label="Refresh database status"
            title={
              health
                ? health.aero_docs_count +
                  " knowledge chunks · Refresh database status"
                : (healthError ?? "Connecting")
            }
          >
            <i
              data-state={
                health ? "online" : healthError ? "offline" : "loading"
              }
            />
            <span>
              {health
                ? health.airfoils_count.toLocaleString() + " airfoils"
                : healthError
                  ? "API offline"
                  : "Connecting…"}
            </span>
            <RefreshCw size={13} />
          </button>
          <button
            className="action"
            onClick={onOpenUploadModal}
            aria-label="Upload airfoil"
          >
            <FileUp size={16} />
            <span>Upload .dat</span>
          </button>
          <button
            className="action"
            onClick={onOpenIngestModal}
            aria-label="Add reference document"
          >
            <BookPlus size={16} />
            <span>Add reference</span>
          </button>
        </>
      )}{" "}
      <button
        className="action"
        onClick={onCommands}
        aria-label="Workspace commands"
      >
        ⌘K
      </button>
      <button
        className="action panel-toggle"
        aria-pressed={!collapsed}
        onClick={onToggle}
      >
        {collapsed ? "Open" : "Hide"} {demo ? "guide" : "Copilot"}
      </button>
    </header>
  );
}
