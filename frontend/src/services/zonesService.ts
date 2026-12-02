import type { Zone, ZoneCreateInput } from "../types";
import { apiClient } from "./client";

export const zonesService = {
  list: async (params?: {
    zone_type?: string;
    active_only?: boolean;
    camera_id?: number;
    search?: string;
  }): Promise<Zone[]> => {
    const { data } = await apiClient.get<Zone[]>("/zones", { params });
    return data;
  },

  create: async (payload: ZoneCreateInput): Promise<Zone> => {
    const { data } = await apiClient.post<Zone>("/zones", payload);
    return data;
  },

  update: async (id: number, payload: Partial<ZoneCreateInput>): Promise<Zone> => {
    const { data } = await apiClient.patch<Zone>(`/zones/${id}`, payload);
    return data;
  },

  remove: async (id: number): Promise<void> => {
    await apiClient.delete(`/zones/${id}`);
  },
};
