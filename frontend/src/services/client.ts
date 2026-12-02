import axios from "axios";

function normalizeApiBaseUrl(raw?: string): string {
  const val = (raw || "/api").trim().replace(/\/+$/, "");
  if (!val) return "/api";
  if (val.endsWith("/api") || val.endsWith("/api/v1")) return val;
  return `${val}/api`;
}

export const API_BASE_URL = normalizeApiBaseUrl(import.meta.env.VITE_API_BASE_URL);

export function resolveWebSocketBaseUrl(): string {
  if (import.meta.env.VITE_WS_BASE_URL) {
    return import.meta.env.VITE_WS_BASE_URL.replace(/\/+$/, "");
  }
  const rawApi = (import.meta.env.VITE_API_BASE_URL || "").trim();
  if (rawApi.startsWith("http://")) {
    return rawApi.replace("http://", "ws://").replace(/\/api(\/v1)?\/?$/, "");
  }
  if (rawApi.startsWith("https://")) {
    return rawApi.replace("https://", "wss://").replace(/\/api(\/v1)?\/?$/, "");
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
  timeout: 45000,
});

apiClient.interceptors.request.use((config) => {
  config.headers = config.headers || {};
  config.headers["X-Operator-Id"] = resolveOperatorHeader();
  return config;
});

export function extractApiError(error: unknown): string {
  if (axios.isAxiosError(error)) {
    if (error.code === "ERR_NETWORK" || !error.response) {
      return "Backend connection unavailable. Please check the server connection.";
    }
    const detail = error.response?.data?.detail;
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail) && detail[0]?.msg) return String(detail[0].msg);
    if (error.message) return error.message;
  }
  return "Unexpected communication error with Centrix Sentinel backend.";
}
