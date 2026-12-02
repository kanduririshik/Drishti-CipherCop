import type {
  DetectionRecord,
  ProcessingJob,
  VideoJob,
  VideoStatusResponse,
  VideoTracksResponse,
} from "../types";
import { API_BASE_URL, apiClient } from "./client";

export const videosService = {
  list: async (params?: { status?: string }): Promise<VideoJob[]> => {
    const { data } = await apiClient.get<VideoJob[]>("/videos", { params });
    return data;
  },

  getById: async (videoId: number): Promise<VideoJob> => {
    const { data } = await apiClient.get<VideoJob>(`/videos/${videoId}`);
    return data;
  },

  upload: async (
    formData: FormData,
    onProgress?: (percent: number) => void
  ): Promise<VideoJob> => {
    const { data } = await apiClient.post<VideoJob>("/videos/upload", formData, {
      headers: { "Content-Type": "multipart/form-data" },
      onUploadProgress: (evt) => {
        if (onProgress && evt.total) {
          onProgress(Math.round((evt.loaded * 100) / evt.total));
        }
      },
    });
    return data;
  },

  startProcessing: async (
    videoId: number,
    options?: {
      confidence_threshold?: number;
      frame_sample_rate?: number;
      enable_tracking?: boolean;
      enable_crowd_density?: boolean;
      enable_zone_monitoring?: boolean;
    }
  ): Promise<ProcessingJob> => {
    const { data } = await apiClient.post<ProcessingJob>(
      `/videos/${videoId}/process`,
      options ?? null
    );
    return data;
  },

  getStatus: async (videoId: number): Promise<VideoStatusResponse> => {
    const { data } = await apiClient.get<VideoStatusResponse>(`/videos/${videoId}/status`);
    return data;
  },

  listDetections: async (
    videoId: number,
    params?: { object_class?: string; tracking_id?: number; limit?: number; offset?: number }
  ): Promise<DetectionRecord[]> => {
    const { data } = await apiClient.get<DetectionRecord[]>(`/videos/${videoId}/detections`, {
      params,
    });
    return data;
  },

  getTracksAndHeatmap: async (videoId: number): Promise<VideoTracksResponse> => {
    const { data } = await apiClient.get<VideoTracksResponse>(`/videos/${videoId}/tracks`);
    return data;
  },

  getOriginalStreamUrl: (videoId: number): string => `${API_BASE_URL}/videos/${videoId}/original`,
  getProcessedStreamUrl: (videoId: number): string => `${API_BASE_URL}/videos/${videoId}/processed`,

  remove: async (videoId: number): Promise<void> => {
    await apiClient.delete(`/videos/${videoId}`);
  },
};
