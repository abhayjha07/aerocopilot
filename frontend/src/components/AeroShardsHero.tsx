"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import { Pause, Play } from "lucide-react";

import type { AeroShardsProps } from "../../components/backgrounds/AeroShards";

const DynamicAeroShards = dynamic<AeroShardsProps>(
  () => import("../../components/backgrounds/AeroShards"),
  {
    ssr: false,
    loading: () => null,
  },
);

type NavigatorWithGpu = Navigator & {
  gpu?: {
    requestAdapter?: (options?: {
      powerPreference?: "low-power" | "high-performance";
    }) => Promise<unknown | null>;
  };
};

type GpuStatus = "checking" | "ready" | "fallback";

interface ViewportProfile {
  count: number;
  dpr: number;
}

const DESKTOP_PROFILE: ViewportProfile = { count: 750, dpr: 1.25 };
const TABLET_PROFILE: ViewportProfile = { count: 460, dpr: 1.0 };
const MOBILE_PROFILE: ViewportProfile = { count: 260, dpr: 1.0 };

function resolveViewportProfile(): ViewportProfile {
  if (typeof window === "undefined") return DESKTOP_PROFILE;
  if (window.matchMedia("(max-width: 639px)").matches) return MOBILE_PROFILE;
  if (window.matchMedia("(max-width: 1023px)").matches) return TABLET_PROFILE;
  return DESKTOP_PROFILE;
}

interface AeroShardsHeroProps {
  className?: string;
  onComparePolars: () => void;
  onDesignAircraft: () => void;
}

/**
 * Restrained dashboard welcome banner with client-only WebGPU AeroShards backdrop
 * and automatic static aerospace CSS fallback when WebGPU is unavailable or errors.
 */
export function AeroShardsHero({ className = "", onComparePolars, onDesignAircraft }: AeroShardsHeroProps) {
  const [gpuStatus, setGpuStatus] = useState<GpuStatus>("checking");
  const [viewport, setViewport] = useState<ViewportProfile>(DESKTOP_PROFILE);
  const [userPaused, setUserPaused] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const mobileMq = window.matchMedia("(max-width: 639px)");
    const tabletMq = window.matchMedia("(max-width: 1023px)");
    const updateViewport = () => setViewport(resolveViewportProfile());

    updateViewport();
    mobileMq.addEventListener("change", updateViewport);
    tabletMq.addEventListener("change", updateViewport);

    async function checkWebGpu() {
      const gpu =
        typeof navigator !== "undefined"
          ? (navigator as NavigatorWithGpu).gpu
          : undefined;
      if (!gpu || typeof gpu.requestAdapter !== "function") {
        if (!cancelled) setGpuStatus("fallback");
        return;
      }
      try {
        const adapter = await gpu.requestAdapter({
          powerPreference: "high-performance",
        });
        if (!cancelled) {
          setGpuStatus(adapter ? "ready" : "fallback");
        }
      } catch {
        if (!cancelled) setGpuStatus("fallback");
      }
    }

    void checkWebGpu();

    return () => {
      cancelled = true;
      mobileMq.removeEventListener("change", updateViewport);
      tabletMq.removeEventListener("change", updateViewport);
    };
  }, []);

  const handleShaderError = useCallback(() => {
    setGpuStatus("fallback");
  }, []);

  const showWebGpu = gpuStatus === "ready";

  return (
    <section
      aria-label="AeroCopilot engineering overview"
      data-gpu-mode={gpuStatus}
      className={`relative min-h-[108px] overflow-clip rounded-md border border-[#222226] bg-[#09090B] sm:min-h-[120px] ${className}`}
    >
      {/* Static aerospace CSS base + WebGPU unavailable fallback layer */}
      <div
        aria-hidden="true"
        className="aero-hero-fallback-bg pointer-events-none absolute inset-0 z-0 select-none"
      >
        <div
          className={`aero-hero-grid absolute inset-0 transition-opacity duration-500 ${
            showWebGpu ? "opacity-35" : "opacity-100"
          }`}
        />
      </div>

      {/* Subtle right-weighted interactive WebGPU AeroShards layer */}
      {showWebGpu && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-0 select-none opacity-85"
        >
          <DynamicAeroShards
            shardColor="#9FB6C8"
            accentColor="#38BDF8"
            backgroundColor="transparent"
            placement="right"
            material="chrome"
            markers="none"
            count={viewport.count}
            shardSize={0.85}
            spread={0.8}
            twist={0.45}
            billow={0.2}
            speed={0.22}
            scale={1}
            depthOfField={0.78}
            glow={0.18}
            grain={0.025}
            vignette={0.5}
            intro={true}
            mouseInteraction={true}
            mouseStrength={0.18}
            parallax={0.12}
            pulseOnClick={false}
            holdToGather={false}
            paused={userPaused}
            dpr={viewport.dpr}
            onError={handleShaderError}
          />
        </div>
      )}

      {/* Left-to-right readability scrim preserving >4.5:1 text contrast */}
      <div
        aria-hidden="true"
        className="aero-hero-scrim pointer-events-none absolute inset-0 z-[1]"
      />

      {/* Foreground heading & concise introductory copy */}
      <div className="relative z-10 flex flex-col justify-between gap-3 px-4 py-3.5 sm:flex-row sm:items-end sm:px-5 sm:py-4">
        <div className="max-w-xl">
          <div className="inline-flex items-center gap-2 font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[#9FB6C8]">
            <span
              className="inline-block h-1.5 w-1.5 rounded-full bg-[#38BDF8]"
              aria-hidden="true"
            />
            <span>Aerodynamics &amp; Mission Workbench</span>
          </div>

          <h2 className="mt-1 text-base font-semibold tracking-tight text-[#FAFAFA] sm:text-lg">
            Compare airfoils. Explore an aircraft design.
          </h2>

          <p className="mt-1 max-w-lg text-xs leading-relaxed text-[#A1A1AA] sm:text-[13px]">
            Choose an airfoil and Reynolds number to compare lift and drag, or
            enter a mission brief to size a 3D aircraft. No AI key needed for these workflows.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={onComparePolars} className="rounded-[4px] bg-white px-3 py-2 text-xs font-semibold text-black transition hover:bg-zinc-200">
              Compare 2D polars
            </button>
            <button type="button" onClick={onDesignAircraft} className="rounded-[4px] border border-[#3F3F46] bg-[#141417] px-3 py-2 text-xs font-medium text-[#FAFAFA] transition hover:bg-[#27272A]">
              Design a 3D aircraft
            </button>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-[#A1A1AA]">
            Solver predictions for conceptual design · not measured flight data.
          </p>
        </div>

        {showWebGpu && (
          <div className="flex shrink-0 items-center self-start sm:self-end">
            <button
              type="button"
              onClick={() => setUserPaused((prev) => !prev)}
              aria-label={
                userPaused
                  ? "Resume ambient background animation"
                  : "Pause ambient background animation"
              }
              className="inline-flex h-6 items-center gap-1.5 rounded-[4px] border border-[#27272A] bg-[#141417]/85 px-2 font-mono text-[10px] text-[#A1A1AA] backdrop-blur-xs transition hover:border-[#3F3F46] hover:text-[#FAFAFA]"
            >
              {userPaused ? (
                <>
                  <Play className="h-2.5 w-2.5 text-[#38BDF8]" aria-hidden="true" />
                  <span>Resume FX</span>
                </>
              ) : (
                <>
                  <Pause className="h-2.5 w-2.5 text-[#9FB6C8]" aria-hidden="true" />
                  <span>Pause FX</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
