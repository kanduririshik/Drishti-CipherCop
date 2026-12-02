import type { OperatorAccount, OperatorRegisterInput } from "../types";
import { apiClient } from "./client";

export const authService = {
  login: async (username: string, password: string): Promise<OperatorAccount> => {
    const { data } = await apiClient.post<OperatorAccount>("/auth/login", {
      username,
      password,
    });
    return data;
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
