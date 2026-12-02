import React from "react";

const SEVERITY_MAP: Record<string, string> = {
  critical: "bg-red-50 text-sentinel-critical border-red-200",
  high: "bg-orange-50 text-orange-800 border-orange-200",
  medium: "bg-amber-50 text-amber-800 border-amber-200",
  low: "bg-slate-100 text-sentinel-muted border-sentinel-border",
  informational: "bg-blue-50 text-sentinel-blue border-blue-200",
};

export const SeverityBadge: React.FC<{ severity: string }> = ({ severity }) => {
  const key = severity.toLowerCase();
  const style = SEVERITY_MAP[key] || SEVERITY_MAP.low;
  return (
    <span
      className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${style}`}
    >
      {severity}
    </span>
  );
};
