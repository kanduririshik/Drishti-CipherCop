import React from "react";

interface StatusBadgeProps {
  value: string;
}

const STYLE_MAP: Record<string, string> = {
  online: "bg-emerald-50 text-sentinel-success border-emerald-200",
  healthy: "bg-emerald-50 text-sentinel-success border-emerald-200",
  verified: "bg-emerald-50 text-sentinel-success border-emerald-200",
  resolved: "bg-slate-100 text-sentinel-muted border-sentinel-border",
  completed: "bg-emerald-50 text-sentinel-success border-emerald-200",
  active: "bg-emerald-50 text-sentinel-success border-emerald-200",

  standby: "bg-amber-50 text-amber-800 border-amber-200",
  medium: "bg-amber-50 text-amber-800 border-amber-200",
  warning: "bg-amber-50 text-amber-800 border-amber-200",
  under_review: "bg-blue-50 text-sentinel-blue border-blue-200",
  uploaded: "bg-blue-50 text-sentinel-blue border-blue-200",
  processing: "bg-blue-50 text-sentinel-blue border-blue-200",

  high: "bg-orange-50 text-orange-800 border-orange-200",
  open: "bg-orange-50 text-orange-800 border-orange-200",
  maintenance: "bg-amber-50 text-amber-800 border-amber-200",

  critical: "bg-red-50 text-sentinel-critical border-red-200",
  offline: "bg-red-50 text-sentinel-critical border-red-200",
  failed: "bg-red-50 text-sentinel-critical border-red-200",
  degraded: "bg-red-50 text-sentinel-critical border-red-200",

  low: "bg-slate-100 text-sentinel-muted border-sentinel-border",
  dismissed: "bg-slate-100 text-sentinel-muted border-sentinel-border",
  info: "bg-slate-100 text-sentinel-text border-sentinel-border",
  inactive: "bg-slate-100 text-sentinel-muted border-sentinel-border",
};

export const StatusBadge: React.FC<StatusBadgeProps> = ({ value }) => {
  const normalized = value.toLowerCase();
  const classes =
    STYLE_MAP[normalized] || "bg-slate-100 text-sentinel-text border-sentinel-border";
  return (
    <span
      className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${classes}`}
    >
      {value.replace(/_/g, " ")}
    </span>
  );
};
