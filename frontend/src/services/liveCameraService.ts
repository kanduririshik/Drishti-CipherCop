import type { CameraDevicesResponse, LiveCameraStatus } from "../types";
import { apiClient, resolveWebSocketBaseUrl } from "./client";

export const liveCameraService = {
  discoverDevices: async (): Promise<CameraDevicesResponse> => {
    const { data } = await apiClient.get<CameraDevicesResponse>("/live-camera/devices");
    return data;
  },

  getStatus: async (): Promise<LiveCameraStatus> => {
    const { data } = await apiClient.get<LiveCameraStatus>("/live-camera/status");
    return data;
  },

  connect: async (payload: {
    device_index?: number;
    device_name?: string;
    ip_address?: string;
    stream_url?: string;
    port?: number;
    linked_camera_id?: number | null;
    preferred_backend?: string;
    latitude?: number;
    longitude?: number;
    location_accuracy_m?: number | null;
    location_label?: string | null;
  }): Promise<LiveCameraStatus> => {
    const { data } = await apiClient.post<LiveCameraStatus>("/live-camera/connect", payload);
    return data;
  },

  startMonitoring: async (payload?: {
    confidence_threshold?: number;
    crowd_threshold?: number | null;
    enable_crowd?: boolean;
    enable_zones?: boolean;
    enable_face_detection?: boolean;
    linked_camera_id?: number | null;
    latitude?: number;
    longitude?: number;
    location_accuracy_m?: number | null;
    location_label?: string | null;
  }): Promise<LiveCameraStatus> => {
    const { data } = await apiClient.post<LiveCameraStatus>(
      "/live-camera/start",
      payload ?? {}
    );
    return data;
  },

  stopMonitoring: async (): Promise<LiveCameraStatus> => {
    const { data } = await apiClient.post<LiveCameraStatus>("/live-camera/stop");
    return data;
  },

  disconnect: async (): Promise<LiveCameraStatus> => {
    const { data } = await apiClient.post<LiveCameraStatus>("/live-camera/disconnect");
    return data;
  },

  uploadWatchlistPhotos: async (
    photos: File[],
    labels?: string[],
    similarityThreshold?: number
  ): Promise<{
    added: { target_id: string; label: string; preview_url: string; det_confidence: number }[];
    errors: string[];
    status: LiveCameraStatus;
  }> => {
    const fd = new FormData();
    photos.forEach((file) => {
      fd.append("photos", file);
    });
    if (labels && labels.length > 0) {
      fd.append("labels_json", JSON.stringify(labels));
    }
    if (typeof similarityThreshold === "number") {
      fd.append("similarity_threshold", String(similarityThreshold));
    }
    const { data } = await apiClient.post("/live-camera/watchlist", fd, {
      headers: { "Content-Type": "multipart/form-data" },
      timeout: 60000,
    });
    return data;
  },

  updateFaceSettings: async (payload: {
    face_detection_enabled?: boolean;
    similarity_threshold?: number;
  }): Promise<LiveCameraStatus> => {
    const { data } = await apiClient.patch<LiveCameraStatus>(
      "/live-camera/watchlist/settings",
      payload
    );
    return data;
  },

  removeWatchlistTarget: async (targetId: string): Promise<LiveCameraStatus> => {
    const { data } = await apiClient.delete<LiveCameraStatus>(
      `/live-camera/watchlist/${encodeURIComponent(targetId)}`
    );
    return data;
  },

  clearWatchlist: async (): Promise<LiveCameraStatus> => {
    const { data } = await apiClient.delete<LiveCameraStatus>("/live-camera/watchlist");
    return data;
  },

  silenceWatchlistAlarm: async (): Promise<LiveCameraStatus> => {
    const { data } = await apiClient.post<LiveCameraStatus>("/live-camera/watchlist/silence");
    return data;
  },

  updateCrowdSettings: async (payload: {
    crowd_threshold?: number;
    enable_crowd?: boolean;
    confidence_threshold?: number;
  }): Promise<LiveCameraStatus> => {
    const { data } = await apiClient.patch<LiveCameraStatus>(
      "/live-camera/crowd/settings",
      payload
    );
    return data;
  },

  silenceCrowdAlarm: async (): Promise<LiveCameraStatus> => {
    const { data } = await apiClient.post<LiveCameraStatus>("/live-camera/crowd/silence");
    return data;
  },

  updateLocation: async (payload: {
    latitude: number;
    longitude: number;
    accuracy_m?: number | null;
    location_label?: string | null;
  }): Promise<LiveCameraStatus> => {
    const { data } = await apiClient.patch<LiveCameraStatus>("/live-camera/location", payload);
    return data;
  },

  buildStreamWsUrl: (operatorName: string): string => {
    const baseWs = resolveWebSocketBaseUrl();
    const qs = new URLSearchParams({ operator: operatorName });
    return `${baseWs}/ws/live-camera?${qs.toString()}`;
  },
};
