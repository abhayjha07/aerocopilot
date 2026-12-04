"use client";

import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import type { GuardrailCheck, GuardrailSeverity, PolarData } from "@/lib/types";

const SEVERITY_STYLE: Record<
  GuardrailSeverity,
  {
    label: string;
    badgeCls: string;
    cardCls: string;
    metricCls: string;
    Icon: typeof CheckCircle2;
  }
> = {
  pass: {
    label: "PASS",
    badgeCls: "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]",
    cardCls: "border-[#222226] bg-[#141417]/75",
    metricCls: "text-[#E4E4E7]",
    Icon: CheckCircle2,
  },
  warn: {
    label: "WARN",
    badgeCls: "border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#F59E0B]",
    cardCls: "border-[#F59E0B]/30 bg-[#F59E0B]/[0.04]",
    metricCls: "text-[#F59E0B]",
    Icon: AlertTriangle,
  },
  fail: {
    label: "FAIL",
    badgeCls: "border-[#EF4444]/40 bg-[#EF4444]/10 text-[#EF4444]",
    cardCls: "border-[#EF4444]/35 bg-[#EF4444]/[0.05]",
    metricCls: "text-[#EF4444]",
    Icon: XCircle,
  },
};

export function GuardrailsDiagnosticPanel({
  checks,
}: {
  checks: GuardrailCheck[];
}) {
  if (!checks || checks.length === 0) return null;

  const counts = checks.reduce(
    (acc, item) => {
      acc[item.severity] += 1;
      return acc;
    },
    { pass: 0, warn: 0, fail: 0 } as Record<GuardrailSeverity, number>
  );

  const hasIssues = counts.fail > 0 || counts.warn > 0;

  return (
    <section
      aria-label="Flight-Readiness Aerodynamic Guardrails"
      className="rounded-md border border-[#222226] bg-[#09090B] p-3.5"
    >
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {counts.fail > 0 ? (
            <ShieldAlert className="h-4 w-4 text-[#EF4444]" aria-hidden="true" />
          ) : (
            <ShieldCheck
              className={`h-4 w-4 ${hasIssues ? "text-[#F59E0B]" : "text-[#10B981]"}`}
              aria-hidden="true"
            />
          )}
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#FAFAFA]">
            Flight-Readiness Guardrails
          </h3>
        </div>

        <div className="telemetry-num flex flex-wrap items-center gap-1.5 text-[10px]">
          <span className="rounded-[4px] border border-[#10B981]/30 bg-[#10B981]/10 px-2 py-0.5 font-semibold text-[#10B981]">
            {counts.pass} PASS
          </span>
          {counts.warn > 0 && (
            <span className="rounded-[4px] border border-[#F59E0B]/35 bg-[#F59E0B]/10 px-2 py-0.5 font-semibold text-[#F59E0B]">
              {counts.warn} WARN
            </span>
          )}
          {counts.fail > 0 && (
            <span className="rounded-[4px] border border-[#EF4444]/40 bg-[#EF4444]/10 px-2 py-0.5 font-semibold text-[#EF4444]">
              {counts.fail} FAIL
            </span>
          )}
        </div>
      </div>

      <div className="grid gap-2 lg:grid-cols-2">
        {checks.map((chk) => {
          const meta = SEVERITY_STYLE[chk.severity] ?? SEVERITY_STYLE.pass;
          const Icon = meta.Icon;
          return (
            <details
              key={chk.id}
              open={chk.severity !== "pass"}
              className={`group rounded-[4px] border px-3 py-2 text-xs transition ${meta.cardCls}`}
            >
              <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 select-none">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={`inline-flex shrink-0 items-center gap-1 rounded-[4px] border px-1.5 py-0.5 font-mono text-[10px] font-bold ${meta.badgeCls}`}
                  >
                    <Icon className="h-3 w-3" aria-hidden="true" />
                    {meta.label}
                  </span>
                  <span className="truncate font-medium text-[#FAFAFA]">
                    {chk.title}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <span className={`telemetry-num text-[11px] ${meta.metricCls}`}>
                    {chk.metric}
                  </span>
                  <ChevronDown
                    className="h-3.5 w-3.5 text-[#71717A] transition-transform group-open:rotate-180"
                    aria-hidden="true"
                  />
                </div>
              </summary>

              <div className="mt-2 space-y-1 border-t border-[#222226] pt-2 text-[11px] leading-relaxed text-[#A1A1AA]">
                <p>
                  <span className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                    [{chk.category}]
                  </span>{" "}
                  {chk.detail}
                </p>
                <p className="text-[#E4E4E7]">
                  <strong className="font-mono text-[10px] uppercase text-[#A1A1AA]">
                    Rec:
                  </strong>{" "}
                  {chk.recommendation}
                </p>
              </div>
            </details>
          );
        })}
      </div>
    </section>
  );
}

export function PolarGuardrailPills({ polars }: { polars: PolarData[] }) {
  const entries = polars.flatMap((p) =>
    (p.guardrails ?? []).map((chk) => ({
      airfoil: p.airfoil_name.toUpperCase(),
      chk,
    }))
  );
  if (entries.length === 0) return null;

  return (
    <div
      role="region"
      aria-label="2D polar aerodynamic sanity checks"
      className="rounded-md border border-[#222226] bg-[#09090B] p-3"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#FAFAFA]">
          2D Polar Sanity Guardrails
        </span>
        <span className="font-mono text-[10px] text-[#71717A]">
          Click any check for guidance
        </span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {entries.map(({ airfoil, chk }) => {
          const meta = SEVERITY_STYLE[chk.severity] ?? SEVERITY_STYLE.pass;
          const Icon = meta.Icon;
          return (
            <details
              key={`${airfoil}-${chk.id}`}
              className={`group rounded-[4px] border px-2 py-1 text-[11px] ${meta.cardCls}`}
              title={`${chk.detail} | Rec: ${chk.recommendation}`}
            >
              <summary className="flex cursor-pointer list-none items-center gap-1.5 font-mono select-none">
                <Icon
                  className={`h-3 w-3 shrink-0 ${meta.metricCls}`}
                  aria-hidden="true"
                />
                <span className="font-semibold text-[#FAFAFA]">{airfoil}</span>
                <span className={`font-bold ${meta.metricCls}`}>
                  {meta.label}
                </span>
                <span className="telemetry-num text-[#A1A1AA]">
                  {chk.metric}
                </span>
              </summary>
              <p className="mt-1.5 max-w-sm border-t border-[#222226] pt-1 text-[11px] text-[#A1A1AA]">
                {chk.detail}{" "}
                <span className="text-[#E4E4E7]">{chk.recommendation}</span>
              </p>
            </details>
          );
        })}
      </div>
    </div>
  );
}
