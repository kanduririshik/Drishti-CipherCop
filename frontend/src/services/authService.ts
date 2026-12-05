import axios from "axios";
import type { OperatorAccount, OperatorRegisterInput } from "../types";
import { apiClient } from "./client";

function isColdStartTransientError(err: unknown): boolean {
  if (!axios.isAxiosError(err)) return false;
  if (!err.response) return true;
  const st = err.response.status;
  return st === 502 || st === 503 || st === 504;
}

export const authService = {
  login: async (username: string, password: string): Promise<OperatorAccount> => {
    try {
      const { data } = await apiClient.post<OperatorAccount>(
        "/auth/login",
        { username, password },
        { timeout: 95000 }
      );
      return data;
    } catch (err) {
      if (!isColdStartTransientError(err)) throw err;
      await new Promise((r) => setTimeout(r, 1500));
      const { data } = await apiClient.post<OperatorAccount>(
        "/auth/login",
        { username, password },
        { timeout: 95000 }
      );
      return data;
    }
  },

  register: async (payload: OperatorRegisterInput): Promise<OperatorAccount> => {
    const { data } = await apiClient.post<OperatorAccount>("/auth/register", payload);
    return data;
  },

  listOperators: async (): Promise<OperatorAccount[]> => {
    const { data } = await apiClient.get<OperatorAccount[]>("/auth/operators");
    return data;
  },
};
