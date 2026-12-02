import React from "react";

export type MetricCardTone = "default" | "critical" | "warning" | "success";
export type MetricCardAccent = "blue" | "indigo" | "amber" | "critical" | "teal" | "success";

interface MetricCardProps {
  label: string;
  value: string | number;
  subtext?: string;
  tooltip?: string;
  icon: React.ComponentType<{ className?: string }>;
  tone?: MetricCardTone;
  accent?: MetricCardAccent;
}

const TONE_STYLES: Record<
  MetricCardTone,
  { card: string; iconWrap: string; value: string; subtext: string }
> = {
  default: {
    card: "border-slate-200/90 bg-white",
    iconWrap: "bg-slate-100 text-slate-600",
    value: "text-[#0B223E]",
    subtext: "text-slate-500",
  },
  success: {
    card: "border-slate-200/90 bg-white",
    iconWrap: "bg-slate-100 text-slate-600",
    value: "text-[#0B223E]",
    subtext: "text-slate-500",
  },
  warning: {
    card: "border-amber-200 bg-amber-50/30",
    iconWrap: "bg-amber-100 text-amber-700",
    value: "text-amber-950",
    subtext: "text-amber-800/80",
  },
  critical: {
    card: "border-red-200 bg-red-50/40",
    iconWrap: "bg-red-100 text-red-700",
    value: "text-red-900",
    subtext: "text-red-700",
  },
};

export const MetricCard: React.FC<MetricCardProps> = ({
  label,
  value,
  subtext,
  tooltip,
  icon: Icon,
  tone = "default",
}) => {
  const style = TONE_STYLES[tone];

  return (
    <div
      title={tooltip}
      className={`rounded-xl border ${style.card} p-3.5 transition-colors`}
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="min-w-0">
          <span className="block truncate text-xs font-medium text-slate-500">
            {label}
          </span>
          <p className={`mt-1.5 text-2xl font-semibold leading-none tracking-tight tabular-nums ${style.value}`}>
            {value}
          </p>
        </div>

        <div
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${style.iconWrap}`}
        >
          <Icon className="h-4 w-4 stroke-[1.5]" />
        </div>
      </div>

      {subtext && (
        <p className={`mt-2.5 truncate text-xs font-medium tabular-nums ${style.subtext}`}>
          {subtext}
        </p>
      )}
    </div>
  );
};
