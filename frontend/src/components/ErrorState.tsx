import React from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";

export const ErrorState: React.FC<{ message: string; onRetry?: () => void }> = ({
  message,
  onRetry,
}) => (
  <div className="flex flex-col items-start justify-between gap-3 rounded border border-red-200 bg-red-50 p-4 sm:flex-row sm:items-center">
    <div className="flex items-start gap-2.5">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-sentinel-critical" />
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-sentinel-critical">
          Operational Data Error
        </p>
        <p className="mt-0.5 text-xs text-sentinel-text">{message}</p>
      </div>
    </div>
    {onRetry && (
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex items-center gap-1.5 rounded border border-sentinel-border bg-white px-3 py-1.5 text-xs font-medium text-sentinel-text hover:bg-slate-50"
      >
        <RefreshCw className="h-3.5 w-3.5" />
        Retry
      </button>
    )}
  </div>
);
