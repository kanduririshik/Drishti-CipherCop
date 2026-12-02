import type { Incident, IncidentStatus, OperatorReview, TimelineResponse } from "../types";
import { API_BASE_URL, apiClient } from "./client";

export const incidentsService = {
  list: async (params?: {
    status?: string;
    priority?: string;
    category?: string;
    camera_id?: number;
    date_from?: string;
    date_to?: string;
    search?: string;
    limit?: number;
  }): Promise<Incident[]> => {
    const { data } = await apiClient.get<Incident[]>("/incidents", { params });
    return data;
  },

  getTimeline: async (params?: {
    severity?: string;
    category?: string;
    camera_id?: number;
    date_from?: string;
    date_to?: string;
    search?: string;
    page?: number;
    page_size?: number;
  }): Promise<TimelineResponse> => {
    const { data } = await apiClient.get<TimelineResponse>("/incidents/timeline", { params });
    return data;
  },

  getReviews: async (incidentId: number): Promise<OperatorReview[]> => {
    const { data } = await apiClient.get<OperatorReview[]>(`/incidents/${incidentId}/reviews`);
    return data;
  },

  getEvidenceUrl: (incidentId: number): string =>
    `${API_BASE_URL}/incidents/${incidentId}/evidence`,

  review: async (
    id: number,
    payload: { status: IncidentStatus; operator_notes: string; reviewed_by: string }
  ): Promise<Incident> => {
    const { data } = await apiClient.patch<Incident>(`/incidents/${id}/review`, payload);
    return data;
  },
};
