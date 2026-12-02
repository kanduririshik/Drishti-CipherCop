import type { FaceScanResult } from "../types";
import { API_BASE_URL, apiClient } from "./client";

export const faceScanService = {
  analyze: async (
    formData: FormData,
    onProgress?: (percent: number) => void
  ): Promise<FaceScanResult> => {
    const { data } = await apiClient.post<FaceScanResult>("/face-scan/analyze", formData, {
      headers: { "Content-Type": "multipart/form-data" },
      timeout: 180000,
      onUploadProgress: (evt) => {
        if (onProgress && evt.total) {
          onProgress(Math.round((evt.loaded * 100) / evt.total));
        }
      },
    });
    return data;
  },

  resolveAssetUrl: (backendPath: string): string => {
    if (!backendPath) return "";
    if (backendPath.startsWith("http://") || backendPath.startsWith("https://")) {
      return backendPath;
    }
    // backendPath already begins with "/api/..."
    if (API_BASE_URL.startsWith("http")) {
      const origin = API_BASE_URL.replace(/\/api(\/v1)?\/?$/, "");
      return `${origin}${backendPath}`;
    }
    return backendPath;
  },
};
