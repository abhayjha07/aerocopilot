import { demo, sample, mission, sizeWing } from "./demo";
import type {
  Aircraft3DData,
  AirfoilDetail,
  AirfoilSummary,
  ChatResponse,
  HealthResponse,
  IngestResponse,
  LLMProviderPreference,
  PolarData,
  Synthesize3DInput,
  TradeStudyRequest,
  TradeStudyResponse,
  WingSizingData,
} from "./types";

const API_BASE =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") ||
  "http://localhost:8000";

async function requestError(resp: Response) {
  const fallback =
    resp.status >= 500
      ? "Service unavailable. Check the API and provider configuration."
      : "Request failed (" + resp.status + ")";
  if (resp.status >= 500) return fallback;
  const json = await resp.json().catch(() => null);
  if (Array.isArray(json?.detail))
    return json.detail
      .map((e: { msg?: string; loc?: string[] }) =>
        [e.loc?.at(-1), e.msg].join(" · "),
      )
      .join(", ");
  return typeof json?.detail === "string" ? json.detail : fallback;
}

async function handleResponse<T>(resp: Response): Promise<T> {
  if (!resp.ok) {
    throw new Error(await requestError(resp));
  }
  return (await resp.json()) as T;
}

export async function fetchHealth(): Promise<HealthResponse> {
  if (demo)
    return {
      status: "ok",
      database: "demo",
      pgvector_enabled: false,
      airfoils_count: 8,
      aero_docs_count: 0,
    };
  const resp = await fetch(`${API_BASE}/health`, { cache: "no-store" });
  return handleResponse<HealthResponse>(resp);
}

export async function fetchAirfoilsList(
  limit = 3000,
): Promise<AirfoilSummary[]> {
  if (demo) return sample<AirfoilSummary[]>("catalog");
  const resp = await fetch(`${API_BASE}/api/airfoils?limit=${limit}`, {
    cache: "no-store",
  });
  return handleResponse<AirfoilSummary[]>(resp);
}

export async function fetchAirfoilDetail(name: string): Promise<AirfoilDetail> {
  if (demo) return sample<AirfoilDetail>(name);
  const resp = await fetch(
    `${API_BASE}/api/airfoils/${encodeURIComponent(name.trim())}`,
    { cache: "no-store" },
  );
  return handleResponse<AirfoilDetail>(resp);
}

export async function fetchAirfoilPolar(
  name: string,
  reynolds: number,
): Promise<PolarData> {
  if (demo) return sample<PolarData>(name + "-" + reynolds);
  const resp = await fetch(
    `${API_BASE}/api/polar/${encodeURIComponent(name.trim())}?reynolds=${encodeURIComponent(
      String(reynolds),
    )}`,
    { cache: "no-store" },
  );
  return handleResponse<PolarData>(resp);
}

export async function calculateWingSizingApi(params: {
  mtow_kg: number;
  wingspan_cm: number;
  chord_cm: number;
  cruise_speed_ms: number;
}): Promise<WingSizingData> {
  if (demo) return sizeWing(params);
  const resp = await fetch(`${API_BASE}/api/wing-sizing`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return handleResponse<WingSizingData>(resp);
}

export async function uploadAirfoilDat(
  file: File,
  name?: string,
  description?: string,
): Promise<AirfoilSummary> {
  const form = new FormData();
  form.append("file", file);
  if (name?.trim()) form.append("name", name.trim());
  if (description?.trim()) form.append("description", description.trim());

  if (demo) throw Error("This feature requires the local backend.");
  const resp = await fetch(`${API_BASE}/api/airfoils/upload`, {
    method: "POST",
    body: form,
  });
  return handleResponse<AirfoilSummary>(resp);
}

export async function ingestKnowledgeDoc(file: File): Promise<IngestResponse> {
  const form = new FormData();
  form.append("file", file);

  if (demo) throw Error("This feature requires the local backend.");
  const resp = await fetch(`${API_BASE}/api/ingest`, {
    method: "POST",
    body: form,
  });
  return handleResponse<IngestResponse>(resp);
}

export async function sendChatMessage(
  message: string,
  history: { role: "user" | "assistant"; content: string }[],
  provider: LLMProviderPreference = "auto",
): Promise<ChatResponse> {
  if (demo) throw Error("This feature requires the local backend.");
  const resp = await fetch(`${API_BASE}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message, history, provider }),
  });
  return handleResponse<ChatResponse>(resp);
}

export async function synthesize3DAircraft(
  params: Synthesize3DInput,
): Promise<Aircraft3DData> {
  if (demo) return mission(params);
  const resp = await fetch(`${API_BASE}/api/design/synthesize-3d`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return handleResponse<Aircraft3DData>(resp);
}

export async function runTradeStudy(
  payload: TradeStudyRequest,
): Promise<TradeStudyResponse> {
  if (demo) throw Error("This feature requires the local backend.");
  const resp = await fetch(`${API_BASE}/api/design/trade-study`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return handleResponse<TradeStudyResponse>(resp);
}

async function downloadBinaryPost(
  endpoint: string,
  payload: unknown,
  fallbackFilename: string,
): Promise<{ blob: Blob; filename: string }> {
  if (demo) throw Error("This feature requires the local backend.");
  const resp = await fetch(`${API_BASE}${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!resp.ok) {
    throw new Error(await requestError(resp));
  }
  const cdHeader = resp.headers.get("Content-Disposition") ?? "";
  const match = cdHeader.match(/filename="?([^"]+)"?/i);
  const filename = match?.[1] ?? fallbackFilename;
  const blob = await resp.blob();
  return { blob, filename };
}

export async function exportXflr5Bundle(
  params: Synthesize3DInput,
): Promise<{ blob: Blob; filename: string }> {
  return downloadBinaryPost(
    "/api/design/export-xflr5",
    params,
    `aerocopilot_${params.mission_type}_xflr5.zip`,
  );
}

export async function exportReportPdf(
  payload: Synthesize3DInput | Aircraft3DData,
): Promise<{ blob: Blob; filename: string }> {
  const mission = payload.mission_type || "aircraft";
  return downloadBinaryPost(
    "/api/design/export-report",
    payload,
    `AeroCopilot_${mission}_Report.pdf`,
  );
}

export function buildSeligDatContent(airfoil: AirfoilDetail): string {
  const header = `${airfoil.name.toUpperCase()} (Normalized by AeroCopilot)`;
  const rows = (airfoil.coordinates || []).map(
    ([x, y]) => `  ${Number(x).toFixed(6)}  ${Number(y).toFixed(6)}`,
  );
  return [header, ...rows, ""].join("\n");
}
