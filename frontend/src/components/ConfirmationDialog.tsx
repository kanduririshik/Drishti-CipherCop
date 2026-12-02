import React from "react";
import { AlertTriangle, X } from "lucide-react";

interface ConfirmationDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmationDialog: React.FC<ConfirmationDialogProps> = ({
  open,
  title,
  message,
  confirmLabel = "Confirm",
  destructive = true,
  onConfirm,
  onCancel,
}) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-sentinel-navy/60 p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md rounded border border-sentinel-border bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-sentinel-border px-4 py-3">
          <div className="flex items-center gap-2">
            <AlertTriangle
              className={`h-4 w-4 ${destructive ? "text-sentinel-critical" : "text-sentinel-warning"}`}
            />
            <h3 className="text-sm font-semibold text-sentinel-navy">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="text-sentinel-muted hover:text-sentinel-text"
            aria-label="Close dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-4 text-xs leading-relaxed text-sentinel-text">{message}</div>
        <div className="flex justify-end gap-2 border-t border-sentinel-border bg-sentinel-bg px-4 py-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="rounded border border-sentinel-border bg-white px-3 py-1.5 text-xs font-medium text-sentinel-text hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`rounded px-3 py-1.5 text-xs font-semibold text-white ${
              destructive
                ? "bg-sentinel-critical hover:bg-red-700"
                : "bg-sentinel-navy hover:bg-sentinel-navy-secondary"
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
