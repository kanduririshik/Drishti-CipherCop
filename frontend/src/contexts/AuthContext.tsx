import React, { createContext, useContext, useEffect, useState } from "react";
import { authService } from "../services/authService";
import { setApiOperatorContext } from "../services/client";
import type { OperatorRegisterInput } from "../types";

export interface OperatorProfile {
  id?: number;
  username: string;
  name: string;
  role: string;
  badgeCode: string;
  isDemoUser?: boolean;
}

interface AuthContextValue {
  operator: OperatorProfile | null;
  login: (username: string, password: string) => Promise<void>;
  register: (payload: OperatorRegisterInput) => Promise<void>;
  signOut: () => void;
}

const STORAGE_KEY = "centrix_sentinel_operator_session";

function loadStoredOperator(): OperatorProfile | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OperatorProfile;
    if (parsed && parsed.username && parsed.name) return parsed;
  } catch {
    return null;
  }
  return null;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [operator, setOperator] = useState<OperatorProfile | null>(loadStoredOperator);

  useEffect(() => {
    setApiOperatorContext(operator?.name ?? "Unauthenticated");
    if (operator) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(operator));
    } else {
      localStorage.removeItem(STORAGE_KEY);
    }
  }, [operator]);

  const login = async (username: string, password: string) => {
    const acc = await authService.login(username, password);
    setOperator({
      id: acc.id,
      username: acc.username,
      name: acc.full_name,
      role: acc.role,
      badgeCode: acc.badge_code,
      isDemoUser: acc.is_demo_data,
    });
  };

  const register = async (payload: OperatorRegisterInput) => {
    const acc = await authService.register(payload);
    setOperator({
      id: acc.id,
      username: acc.username,
      name: acc.full_name,
      role: acc.role,
      badgeCode: acc.badge_code,
      isDemoUser: acc.is_demo_data,
    });
  };

  const signOut = () => setOperator(null);

  return (
    <AuthContext.Provider value={{ operator, login, register, signOut }}>
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
