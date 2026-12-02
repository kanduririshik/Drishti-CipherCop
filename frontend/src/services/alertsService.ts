import type { AlertRule, Incident, IncidentStatus } from "../types";
import { apiClient } from "./client";

export const alertsService = {
  list: async (params?: {
    severity?: string;
    category?: string;
    status?: string;
    camera_id?: number;
    limit?: number;
  }): Promise<Incident[]> => {
    const { data } = await apiClient.get<Incident[]>("/alerts", { params });
    return data;
  },

  review: async (
    incidentId: number,
    payload: { status: IncidentStatus; operator_notes: string; reviewed_by: string }
  ): Promise<Incident> => {
    const { data } = await apiClient.patch<Incident>(`/alerts/${incidentId}/review`, payload);
    return data;
  },

  listRules: async (): Promise<AlertRule[]> => {
    const { data } = await apiClient.get<AlertRule[]>("/alerts/rules");
    return data;
  },

  updateRule: async (
    ruleId: number,
    payload: Partial<
      Pick<AlertRule, "threshold" | "persistence_duration" | "cooldown_duration" | "severity" | "enabled">
    >
  ): Promise<AlertRule> => {
    const { data } = await apiClient.patch<AlertRule>(`/alerts/rules/${ruleId}`, payload);
    return data;
  },
};
