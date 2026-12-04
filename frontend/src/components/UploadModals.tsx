"use client";

import { useEffect, useId, useRef, useState } from "react";
import { X, Upload, CheckCircle2, AlertCircle } from "lucide-react";
import { ingestKnowledgeDoc, uploadAirfoilDat } from "@/lib/api";
import type { AirfoilSummary, IngestResponse } from "@/lib/types";

function useDialogLightDismiss(
  dialogRef: React.RefObject<HTMLDialogElement | null>,
  isOpen: boolean,
  onClose: () => void
) {
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen && !dialog.open) {
      dialog.showModal();
    } else if (!isOpen && dialog.open) {
      dialog.close();
    }
  }, [dialogRef, isOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => onClose();
    dialog.addEventListener("close", handleClose);

    // Fallback for browsers without <dialog closedby="any">
    let pointerDownOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };

    const supportsClosedBy = "closedBy" in HTMLDialogElement.prototype;
    const onPointerDown = (e: PointerEvent) => {
      pointerDownOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pointerDownOutside && isOutside(e)) {
        dialog.close();
      }
      pointerDownOutside = false;
    };

    if (!supportsClosedBy) {
      dialog.addEventListener("pointerdown", onPointerDown);
      dialog.addEventListener("pointerup", onPointerUp);
    }

    return () => {
      dialog.removeEventListener("close", handleClose);
      if (!supportsClosedBy) {
        dialog.removeEventListener("pointerdown", onPointerDown);
        dialog.removeEventListener("pointerup", onPointerUp);
      }
    };
  }, [dialogRef, onClose]);
}

interface UploadAirfoilModalProps {
  isOpen: boolean;
  onClose: () => void;
  onUploaded: (airfoil: AirfoilSummary) => void;
}

export function UploadAirfoilModal({
  isOpen,
  onClose,
  onUploaded,
}: UploadAirfoilModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AirfoilSummary | null>(null);

  useDialogLightDismiss(dialogRef, isOpen, onClose);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      setError("Please select a Selig or Lednicer .dat airfoil file.");
      return;
    }
    setSubmitting(true);
    setError(null);
    setResult(null);
    try {
      const saved = await uploadAirfoilDat(file, name, description);
      setResult(saved);
      onUploaded(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: "any" } as Record<string, string>)}
      className="m-auto w-full max-w-md rounded-md border border-[#27272A] bg-[#09090B] p-0 text-[#FAFAFA]"
    >
      <div className="flex items-center justify-between border-b border-[#222226] bg-[#0C0C0E] px-5 py-3.5">
        <h2 id={titleId} className="text-sm font-semibold text-[#FAFAFA]">
          Upload Custom .dat Airfoil
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-7 w-7 items-center justify-center rounded-[4px] text-[#71717A] transition hover:bg-[#1E1E22] hover:text-[#FAFAFA]"
          aria-label="Close upload airfoil dialog"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4 p-5">
        <p className="text-xs leading-relaxed text-[#A1A1AA]">
          Upload any Selig or Lednicer{" "}
          <code className="rounded-[4px] border border-[#27272A] bg-[#141417] px-1 py-0.5 font-mono text-[#FAFAFA]">
            .dat
          </code>{" "}
          coordinate file exported from XFLR5 or UIUC. AeroCopilot normalizes
          coordinates to unit chord, extracts thickness &amp; camber, and indexes
          it in PostgreSQL.
        </p>

        <div>
          <label
            htmlFor="airfoil-file-input"
            className="mb-1.5 block text-xs font-medium text-[#A1A1AA]"
          >
            Airfoil Coordinate File (.dat)
          </label>
          <input
            id="airfoil-file-input"
            type="file"
            accept=".dat,.txt"
            autoFocus
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="block w-full rounded-[4px] border border-[#27272A] bg-[#141417] px-3 py-2 text-xs text-[#E4E4E7] file:mr-3 file:rounded-[4px] file:border file:border-[#32323A] file:bg-[#1E1E22] file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-[#FAFAFA] hover:file:bg-[#27272A]"
          />
        </div>

        <div>
          <label
            htmlFor="airfoil-name-input"
            className="mb-1.5 block text-xs font-medium text-[#A1A1AA]"
          >
            Canonical Airfoil Name (optional)
          </label>
          <input
            id="airfoil-name-input"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g., custom_glider_v2 (defaults to filename)"
            className="w-full rounded-[4px] border border-[#27272A] bg-[#141417] px-3 py-2 font-mono text-xs text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#3F3F46] focus:outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="airfoil-desc-input"
            className="mb-1.5 block text-xs font-medium text-[#A1A1AA]"
          >
            Notes / Description (optional)
          </label>
          <input
            id="airfoil-desc-input"
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="e.g., Modified thermal section with 2.8% camber"
            className="w-full rounded-[4px] border border-[#27272A] bg-[#141417] px-3 py-2 text-xs text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#3F3F46] focus:outline-none"
          />
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-[4px] border border-[#EF4444]/40 bg-[#EF4444]/10 p-2.5 text-xs text-red-300">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {result && (
          <div className="flex items-start gap-2 rounded-[4px] border border-[#10B981]/40 bg-[#10B981]/10 p-2.5 text-xs text-emerald-200">
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#10B981]" aria-hidden="true" />
            <div className="tabular-nums">
              Stored <strong className="font-mono">{result.name}</strong> (
              {(result.max_thickness * 100).toFixed(2)}% thickness,{" "}
              {(result.max_camber * 100).toFixed(2)}% camber,{" "}
              {result.point_count} points).
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="rounded-[4px] border border-[#27272A] bg-[#141417] px-3 py-1.5 text-xs font-medium text-[#E4E4E7] transition hover:border-[#3F3F46] hover:bg-[#1E1E22]"
          >
            Close
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-1.5 rounded-[4px] bg-[#FFFFFF] px-3.5 py-1.5 text-xs font-medium text-[#000000] transition hover:bg-zinc-200 disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            {submitting ? "Uploading..." : "Upload & Normalize"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

interface IngestKnowledgeModalProps {
  isOpen: boolean;
  onClose: () => void;
  onIngested: (res: IngestResponse) => void;
}

export function IngestKnowledgeModal({
  isOpen,
  onClose,
  onIngested,
}: IngestKnowledgeModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const [file, setFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<IngestResponse | null>(null);

  useDialogLightDismiss(dialogRef, isOpen, onClose);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      setError("Please select a .pdf, .md, or .txt aerodynamics document.");
      return;
    }
    setSubmitting(true);
    setError(null);
    setResult(null);
    try {
      const res = await ingestKnowledgeDoc(file);
      setResult(res);
      onIngested(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ingestion failed.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: "any" } as Record<string, string>)}
      className="m-auto w-full max-w-md rounded-md border border-[#27272A] bg-[#09090B] p-0 text-[#FAFAFA]"
    >
      <div className="flex items-center justify-between border-b border-[#222226] bg-[#0C0C0E] px-5 py-3.5">
        <h2 id={titleId} className="text-sm font-semibold text-[#FAFAFA]">
          Ingest Aerodynamics Knowledge Doc
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-7 w-7 items-center justify-center rounded-[4px] text-[#71717A] transition hover:bg-[#1E1E22] hover:text-[#FAFAFA]"
          aria-label="Close ingest knowledge dialog"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4 p-5">
        <p className="text-xs leading-relaxed text-[#A1A1AA]">
          Upload{" "}
          <code className="rounded-[4px] border border-[#27272A] bg-[#141417] px-1 py-0.5 font-mono text-[#FAFAFA]">
            .pdf
          </code>
          ,{" "}
          <code className="rounded-[4px] border border-[#27272A] bg-[#141417] px-1 py-0.5 font-mono text-[#FAFAFA]">
            .md
          </code>
          , or{" "}
          <code className="rounded-[4px] border border-[#27272A] bg-[#141417] px-1 py-0.5 font-mono text-[#FAFAFA]">
            .txt
          </code>{" "}
          textbooks, papers, or design notes. Documents are chunked, embedded
          locally with{" "}
          <span className="font-mono text-[#FAFAFA]">BAAI/bge-base-en-v1.5</span>,
          and indexed for Hybrid RAG search.
        </p>

        <div>
          <label
            htmlFor="knowledge-file-input"
            className="mb-1.5 block text-xs font-medium text-[#A1A1AA]"
          >
            Document (.pdf, .md, .txt)
          </label>
          <input
            id="knowledge-file-input"
            type="file"
            accept=".pdf,.md,.txt"
            autoFocus
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="block w-full rounded-[4px] border border-[#27272A] bg-[#141417] px-3 py-2 text-xs text-[#E4E4E7] file:mr-3 file:rounded-[4px] file:border file:border-[#32323A] file:bg-[#1E1E22] file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-[#FAFAFA] hover:file:bg-[#27272A]"
          />
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-[4px] border border-[#EF4444]/40 bg-[#EF4444]/10 p-2.5 text-xs text-red-300">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {result && (
          <div className="flex items-start gap-2 rounded-[4px] border border-[#10B981]/40 bg-[#10B981]/10 p-2.5 text-xs text-emerald-200">
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#10B981]" aria-hidden="true" />
            <div className="tabular-nums">
              Ingested <strong className="font-mono">{result.source_file}</strong>{" "}
              ({result.chunks_stored} chunks,{" "}
              {result.characters_processed.toLocaleString()} chars).
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="rounded-[4px] border border-[#27272A] bg-[#141417] px-3 py-1.5 text-xs font-medium text-[#E4E4E7] transition hover:border-[#3F3F46] hover:bg-[#1E1E22]"
          >
            Close
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-1.5 rounded-[4px] bg-[#FFFFFF] px-3.5 py-1.5 text-xs font-medium text-[#000000] transition hover:bg-zinc-200 disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            {submitting ? "Embedding..." : "Embed & Store"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
