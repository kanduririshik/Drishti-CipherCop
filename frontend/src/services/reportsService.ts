import { apiClient } from "./client";

export const reportsService = {
  downloadReport: async (
    format: "csv" | "pdf",
    params?: {
      severity?: string;
      category?: string;
      camera_id?: number;
      date_from?: string;
      date_to?: string;
    }
  ): Promise<{ blob: Blob; filename: string }> => {
    const response = await apiClient.get<Blob>(`/reports/${format}`, {
      params,
      responseType: "blob",
    });
    const disposition = response.headers["content-disposition"] || "";
    const match = /filename="?([^"]+)"?/i.exec(disposition);
    const filename = match?.[1] || `centrix-sentinel-report.${format}`;
    return { blob: response.data, filename };
  },
};
