import React from "react";

export const LoadingSkeleton: React.FC<{ rows?: number; label?: string }> = ({
  rows = 4,
  label = "Loading operational data...",
}) => (
  <div className="space-y-2.5 rounded border border-sentinel-border bg-white p-4" aria-busy="true">
    <p className="text-xs font-medium text-sentinel-muted">{label}</p>
    {Array.from({ length: rows }).map((_, idx) => (
      <div key={idx} className="h-7 w-full animate-pulse rounded bg-sentinel-bg" />
    ))}
  </div>
);
