import React from "react";
import { RotateCcw, Search } from "lucide-react";

interface FilterBarProps {
  search?: string;
  onSearchChange?: (val: string) => void;
  searchPlaceholder?: string;
  children?: React.ReactNode;
  onReset?: () => void;
}

export const FilterBar: React.FC<FilterBarProps> = ({
  search,
  onSearchChange,
  searchPlaceholder = "Search records...",
  children,
  onReset,
}) => (
  <div className="mb-4 flex flex-wrap items-center gap-2.5 rounded border border-sentinel-border bg-white p-3">
    {onSearchChange && (
      <div className="relative min-w-[210px] flex-1">
        <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-sentinel-muted" />
        <input
          type="text"
          value={search ?? ""}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={searchPlaceholder}
          aria-label={searchPlaceholder}
          className="w-full rounded border border-sentinel-border py-1.5 pl-8 pr-3 text-xs focus:border-sentinel-blue focus:outline-none"
        />
      </div>
    )}
    {children}
    {onReset && (
      <button
        type="button"
        onClick={onReset}
        className="inline-flex items-center gap-1 rounded border border-sentinel-border bg-sentinel-bg px-2.5 py-1.5 text-xs font-medium text-sentinel-text hover:bg-slate-200/70"
      >
        <RotateCcw className="h-3 w-3" />
        Reset
      </button>
    )}
  </div>
);
