import React, { createContext, useCallback, useContext, useState } from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";

type ToastType = "success" | "error" | "info" | "warning";

interface ToastItem {
  id: number;
  type: ToastType;
  title: string;
  message?: string;
}

interface ToastContextValue {
  notify: (toast: Omit<ToastItem, "id">) => void;
}

const ToastContext = createContext<ToastContextValue | undefined>(undefined);

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: number) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const notify = useCallback(
    (toast: Omit<ToastItem, "id">) => {
      const id = Date.now() + Math.floor(Math.random() * 1000);
      setToasts((prev) => [...prev, { ...toast, id }]);
      setTimeout(() => dismiss(id), 4500);
    },
    [dismiss]
  );

  const borderByType: Record<ToastType, string> = {
    success: "border-l-4 border-l-sentinel-success",
    error: "border-l-4 border-l-sentinel-critical",
    warning: "border-l-4 border-l-sentinel-warning",
    info: "border-l-4 border-l-sentinel-blue",
  };

  return (
    <ToastContext.Provider value={{ notify }}>
      {children}
      <div className="fixed bottom-4 right-4 z-50 flex w-80 flex-col gap-2">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`flex items-start gap-2.5 rounded border border-sentinel-border bg-white p-3 shadow-md ${borderByType[toast.type]}`}
          >
            <div className="mt-0.5 shrink-0">
              {toast.type === "success" && (
                <CheckCircle2 className="h-4 w-4 text-sentinel-success" />
              )}
              {toast.type === "error" && (
                <AlertCircle className="h-4 w-4 text-sentinel-critical" />
              )}
              {toast.type === "warning" && (
                <AlertCircle className="h-4 w-4 text-sentinel-warning" />
              )}
              {toast.type === "info" && <Info className="h-4 w-4 text-sentinel-blue" />}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-sentinel-text">{toast.title}</p>
              {toast.message && (
                <p className="mt-0.5 text-xs text-sentinel-muted">{toast.message}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismiss(toast.id)}
              className="text-sentinel-muted hover:text-sentinel-text"
              aria-label="Close notification"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
};

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used inside ToastProvider");
  return ctx;
}
