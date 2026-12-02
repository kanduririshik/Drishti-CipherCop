import React from "react";
import type { Incident } from "../types";
import { formatDateTime } from "../utils/formatters";
import { DemoDataBadge } from "./DemoDataBadge";
import { SeverityBadge } from "./SeverityBadge";
import { StatusBadge } from "./StatusBadge";

interface AlertCardProps {
  incident: Incident;
  onInspect?: (incident: Incident) => void;
}

export const AlertCard: React.FC<AlertCardProps> = ({ incident, onInspect }) => (
  <div className="rounded border border-sentinel-border bg-white p-3 hover:bg-slate-50">
    <div className="flex items-start justify-between gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-mono text-xs font-bold text-sentinel-navy">
          {incident.incident_code}
        </span>
        <SeverityBadge severity={incident.priority} />
        <StatusBadge value={incident.status} />
        {incident.is_demo_data && <DemoDataBadge />}
      </div>
      <span className="font-mono text-[10px] text-sentinel-muted">
        {formatDateTime(incident.detected_at)}
      </span>
    </div>
    <p className="mt-1.5 text-xs font-semibold text-sentinel-text">{incident.title}</p>
    <p className="mt-0.5 text-[11px] text-sentinel-muted">{incident.observable_condition}</p>
    {onInspect && (
      <div className="mt-2 flex justify-end">
        <button
          type="button"
          onClick={() => onInspect(incident)}
          className="text-[11px] font-semibold text-sentinel-blue hover:underline"
        >
          Inspect Evidence & Review →
        </button>
      </div>
    )}
  </div>
);
