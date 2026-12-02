import type { DemoSummary, SystemHealth, SystemMetrics, SystemSettingsInfo } from "../types";
import { apiClient } from "./client";

export const systemService = {
  getHealth: async (): Promise<SystemHealth> => {
    const { data } = await apiClient.get<SystemHealth>("/health");
    return data;
  },

  getMetrics: async (): Promise<SystemMetrics> => {
    const { data } = await apiClient.get<SystemMetrics>("/system/metrics");
    return data;
  },

  getDemoSummary: async (): Promise<DemoSummary> => {
    const { data } = await apiClient.get<DemoSummary>("/demo/summary");
    return data;
  },

  getSettings: async (): Promise<SystemSettingsInfo> => {
    const { data } = await apiClient.get<SystemSettingsInfo>("/settings");
    return data;
  },
};
