import React from "react";
import { Info } from "lucide-react";

interface ChartPanelProps {
  title: string;
  subtitle?: string;
  tooltip?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export const ChartPanel: React.FC<ChartPanelProps> = ({
  title,
  subtitle,
  tooltip,
  actions,
  children,
  className = "",
}) => (
  <section className={`rounded-xl border border-slate-200/90 bg-white p-4 ${className}`}>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-1.5">
        <h2 className="text-sm font-medium text-[#0B223E]">{title}</h2>
        {(tooltip || subtitle) && (
          <span
            title={tooltip || subtitle}
            className="inline-flex cursor-help text-slate-400 hover:text-slate-600"
          >
            <Info className="h-3.5 w-3.5 stroke-[1.5]" />
          </span>
        )}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
    {children}
  </section>
);
