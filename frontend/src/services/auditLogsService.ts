import type { AuditLog } from "../types";
import { apiClient } from "./client";

export const auditLogsService = {
  list: async (params?: {
    severity?: string;
    resource_type?: string;
    search?: string;
    limit?: number;
  }): Promise<AuditLog[]> => {
    const { data } = await apiClient.get<AuditLog[]>("/audit-logs", { params });
    return data;
  },
};
