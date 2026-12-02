import React from "react";

export const DemoDataBadge: React.FC<{ label?: string }> = ({ label = "DEMO DATA" }) => (
  <span
    title="Seeded demonstration record for prototype evaluation"
    className="inline-flex items-center rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-amber-800"
  >
    {label}
  </span>
);
