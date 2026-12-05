import axios from "axios";

const DEFAULT_RENDER_ORIGIN = "https://drishti-ciphercop.onrender.com";

function readConfiguredApiUrl(): string | undefined {
  const env = import.meta.env as Record<string, string | undefined>;
  const raw = env.VITE_API_BASE_URL ?? env.VITE_API_URL;
  return raw?.trim() || undefined;
}

function readConfiguredWsUrl(): string | undefined {
  const env = import.meta.env as Record<string, string | undefined>;
  const raw = env.VITE_WS_BASE_URL ?? env.VITE_WS_URL;
  return raw?.trim() || undefined;
}

function isGitHubPagesHost(): boolean {
  return typeof window !== "undefined" && window.location.hostname.endsWith(".github.io");
}

function isStaticCloudHost(): boolean {
  if (typeof window === "undefined") return false;
  const host = window.location.hostname;
  return host.endsWith(".github.io") || host.endsWith(".vercel.app");
}

function normalizeApiBaseUrl(raw?: string): string {
  const fallback =
    import.meta.env.PROD && isGitHubPagesHost()
      ? `${DEFAULT_RENDER_ORIGIN}/api`
      : "/api";

  const val = (raw || fallback).trim().replace(/\/+$/, "");
  if (!val) return fallback;
  if (val.endsWith("/api") || val.endsWith("/api/v1")) return val;
  return `${val}/api`;
}

export const API_BASE_URL = normalizeApiBaseUrl(readConfiguredApiUrl());

export function resolveWebSocketBaseUrl(): string {
  const configuredWs = readConfiguredWsUrl();
  if (configuredWs) {
    return configuredWs
      .replace(/\/+$/, "")
      .replace(/\/api(\/v1)?$/i, "")
      .replace(/\/ws$/i, "");
  }

  const rawApi = readConfiguredApiUrl() || "";
  if (rawApi.startsWith("http://")) {
    return rawApi.replace("http://", "ws://").replace(/\/api(\/v1)?\/?$/i, "").replace(/\/+$/, "");
  }
  if (rawApi.startsWith("https://")) {
    return rawApi.replace("https://", "wss://").replace(/\/api(\/v1)?\/?$/i, "").replace(/\/+$/, "");
  }

  if (import.meta.env.PROD && isStaticCloudHost()) {
    return DEFAULT_RENDER_ORIGIN.replace("https://", "wss://");
  }

  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}`;
}

let activeOperatorName = "";

function resolveOperatorHeader(): string {
  if (activeOperatorName && activeOperatorName !== "Unauthenticated") {
    return activeOperatorName;
  }
  try {
    const raw = localStorage.getItem("centrix_sentinel_operator_session");
    if (raw) {
      const parsed = JSON.parse(raw) as { name?: string };
      if (parsed?.name) return parsed.name;
    }
  } catch {
    // ignore storage errors
  }
  return activeOperatorName || "Duty Officer R. Nair";
}

export function setApiOperatorContext(operatorName: string): void {
  activeOperatorName = operatorName || "Duty Officer R. Nair";
}

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 95000,
});

export async function wakeBackend(): Promise<boolean> {
  try {
    await apiClient.get("/healthz", { timeout: 95000 });
    return true;
  } catch {
    return false;
  }
}

apiClient.interceptors.request.use((config) => {
  config.headers = config.headers || {};
  config.headers["X-Operator-Id"] = resolveOperatorHeader();
  return config;
});

export function extractApiError(error: unknown): string {
  if (axios.isAxiosError(error)) {
    if (error.code === "ERR_NETWORK" || !error.response) {
      return "Backend connection unavailable. Render free instances may take up to 50 seconds to wake up—please retry shortly.";
    }
    const detail = error.response?.data?.detail;
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail) && detail[0]?.msg) return String(detail[0].msg);
    if (error.message) return error.message;
  }
  return "Unexpected communication error with Drishti Portal backend.";
}
