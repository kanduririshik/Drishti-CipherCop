import type { Camera, CameraCreateInput, Incident, VideoJob } from "../types";
import { apiClient } from "./client";

export const camerasService = {
  list: async (params?: { status?: string; search?: string }): Promise<Camera[]> => {
    const { data } = await apiClient.get<Camera[]>("/cameras", { params });
    return data;
  },

  create: async (payload: CameraCreateInput): Promise<Camera> => {
    const { data } = await apiClient.post<Camera>("/cameras", payload);
    return data;
  },

  update: async (id: number, payload: Partial<CameraCreateInput>): Promise<Camera> => {
    const { data } = await apiClient.patch<Camera>(`/cameras/${id}`, payload);
    return data;
  },

  remove: async (id: number): Promise<void> => {
    await apiClient.delete(`/cameras/${id}`);
  },

  listRecordings: async (cameraId: number): Promise<VideoJob[]> => {
    const { data } = await apiClient.get<VideoJob[]>(`/cameras/${cameraId}/recordings`);
    return data;
  },

  listIncidents: async (cameraId: number): Promise<Incident[]> => {
    const { data } = await apiClient.get<Incident[]>(`/cameras/${cameraId}/incidents`);
    return data;
  },
};
