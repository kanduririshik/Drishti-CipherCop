import React, { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import type { Incident } from "../types";
import { DemoDataBadge } from "./DemoDataBadge";
import { EmptyState } from "./EmptyState";
import { SeverityBadge } from "./SeverityBadge";
import { formatDateTime } from "../utils/formatters";

interface PriorityIncidentQueueCardProps {
  incidents: Incident[];
  onInspect: (incident: Incident) => void;
}

const STRIPE_STYLE: Record<string, string> = {
  critical: "border-l-sentinel-critical",
  high: "border-l-[#D97706]",
  medium: "border-l-sentinel-blue",
  low: "border-l-slate-400",
  informational: "border-l-sentinel-blue",
};

const PRIORITY_RANK: Record<string, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  informational: 4,
};

function formatShortTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export const PriorityIncidentQueueCard: React.FC<PriorityIncidentQueueCardProps> = ({
  incidents,
  onInspect,
}) => {
  const navigate = useNavigate();

  const sortedIncidents = useMemo(() => {
    return [...incidents]
      .sort((a, b) => {
        const aOpen = a.status === "open" || a.status === "under_review" ? 0 : 1;
        const bOpen = b.status === "open" || b.status === "under_review" ? 0 : 1;
        if (aOpen !== bOpen) return aOpen - bOpen;

        const aRank = PRIORITY_RANK[a.priority.toLowerCase()] ?? 5;
        const bRank = PRIORITY_RANK[b.priority.toLowerCase()] ?? 5;
        if (aRank !== bRank) return aRank - bRank;

        return b.detected_at.localeCompare(a.detected_at);
      })
      .slice(0, 6);
  }, [incidents]);

  return (
    <div className="flex flex-col overflow-hidden rounded-lg border border-sentinel-border bg-white shadow-sm">
      {/* Dark-Navy Header Matching Geospatial Operations Map */}
      <div className="flex items-center justify-between border-b border-white/10 bg-gradient-to-r from-[#07172A] via-[#091E36] to-[#0D2746] px-4 py-2.5 text-white">
        <h2 className="text-sm font-semibold text-white">Priority Incident Queue</h2>
        <button
          type="button"
          onClick={() => navigate("/incidents")}
          className="text-xs font-semibold text-slate-100 transition-colors hover:text-white hover:underline"
        >
          View All →
        </button>
      </div>

      {/* Divided Incident Queue Rows Using Centrix Sentinel Fonts */}
      <div className="h-[365px] divide-y divide-sentinel-border overflow-y-auto">
        {sortedIncidents.length === 0 ? (
          <div className="flex h-full items-center justify-center p-6">
            <EmptyState
              title="No Active Incidents"
              description="No rule-based incidents have been triggered in the selected mode."
            />
          </div>
        ) : (
          sortedIncidents.map((inc) => {
            const stripe =
              STRIPE_STYLE[inc.priority.toLowerCase()] || STRIPE_STYLE.low;
            return (
              <div
                key={inc.id}
                onClick={() => onInspect(inc)}
                className={`flex cursor-pointer items-center gap-3 border-l-[3.5px] ${stripe} px-4 py-3.5 transition-colors hover:bg-slate-50`}
              >
                <div className="w-[76px] shrink-0">
                  <SeverityBadge severity={inc.priority} />
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-xs font-bold text-sentinel-navy">
                      {inc.incident_code}
                    </span>
                    {inc.is_demo_data && <DemoDataBadge />}
                  </div>
                  <p className="mt-0.5 truncate text-xs font-semibold text-sentinel-navy">
                    {inc.title}
                  </p>
                  <p className="mt-0.5 truncate text-[11px] text-sentinel-muted">
                    {inc.observable_condition}
                  </p>
                </div>

                <span
                  className="shrink-0 font-mono text-[11px] text-sentinel-muted"
                  title={formatDateTime(inc.detected_at)}
                >
                  {formatShortTime(inc.detected_at)}
                </span>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onInspect(inc);
                  }}
                  className="shrink-0 rounded border border-sentinel-blue/75 bg-white px-3 py-1 text-xs font-semibold text-sentinel-blue transition-colors hover:bg-sentinel-blue hover:text-white"
                >
                  Review
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
