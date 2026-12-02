import type { DashboardSummary } from "../types";
import { apiClient } from "./client";

export const dashboardService = {
  getSummary: async (): Promise<DashboardSummary> => {
    const { data } = await apiClient.get<DashboardSummary>("/dashboard/summary");
    return data;
  },
};
