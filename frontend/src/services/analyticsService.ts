import type {
  AnalyticsOverview,
  CrowdAnalyticsResponse,
  CrowdVideoAnalysisResult,
  IncidentAnalyticsResponse,
  VehicleAnalyticsResponse,
} from "../types";
import { API_BASE_URL, apiClient } from "./client";

export const analyticsService = {
  getOverview: async (): Promise<AnalyticsOverview> => {
    const { data } = await apiClient.get<AnalyticsOverview>("/analytics/overview");
    return data;
  },

  getCrowd: async (): Promise<CrowdAnalyticsResponse> => {
    const { data } = await apiClient.get<CrowdAnalyticsResponse>("/analytics/crowd");
    return data;
  },

  analyzeCrowdVideo: async (
    formData: FormData,
    onProgress?: (percent: number) => void
  ): Promise<CrowdVideoAnalysisResult> => {
    const { data } = await apiClient.post<CrowdVideoAnalysisResult>(
      "/analytics/crowd/analyze-video",
      formData,
      {
        headers: { "Content-Type": "multipart/form-data" },
        timeout: 300000,
        onUploadProgress: (evt) => {
          if (onProgress && evt.total) {
            onProgress(Math.round((evt.loaded * 100) / evt.total));
          }
        },
      }
    );
    return data;
  },

  resolveCrowdAssetUrl: (backendPath: string): string => {
    if (!backendPath) return "";
    if (backendPath.startsWith("http://") || backendPath.startsWith("https://")) {
      return backendPath;
    }
    if (API_BASE_URL.startsWith("http")) {
      const origin = API_BASE_URL.replace(/\/api(\/v1)?\/?$/, "");
      return `${origin}${backendPath}`;
    }
    return backendPath;
  },

  getVehicles: async (): Promise<VehicleAnalyticsResponse> => {
    const { data } = await apiClient.get<VehicleAnalyticsResponse>("/analytics/vehicles");
    return data;
  },

  getIncidents: async (): Promise<IncidentAnalyticsResponse> => {
    const { data } = await apiClient.get<IncidentAnalyticsResponse>("/analytics/incidents");
    return data;
  },
};
