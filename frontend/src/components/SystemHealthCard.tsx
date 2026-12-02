import React from "react";
import { Server } from "lucide-react";
import type { SystemHealth, SystemMetrics } from "../types";
import { StatusBadge } from "./StatusBadge";

interface SystemHealthCardProps {
  health: SystemHealth | null;
  metrics?: SystemMetrics | null;
}

export const SystemHealthCard: React.FC<SystemHealthCardProps> = ({ health, metrics }) => {
  if (!health) return null;

  return (
    <div className="rounded border border-sentinel-border bg-white p-4">
      <div className="mb-3 flex items-center justify-between border-b border-sentinel-border pb-2.5">
        <div className="flex items-center gap-2">
          <Server className="h-4 w-4 text-sentinel-blue" />
          <h2 className="text-sm font-semibold text-sentinel-navy">
            System Health & AI Service Readiness
          </h2>
        </div>
        <StatusBadge value={health.status} />
      </div>

      <div className="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-3 lg:grid-cols-5">
        <div className="rounded border border-sentinel-border bg-sentinel-bg p-2.5">
          <p className="text-[11px] text-sentinel-muted">Backend API</p>
          <p className="mt-1 font-semibold text-sentinel-success">Connected ({health.version})</p>
        </div>
        <div className="rounded border border-sentinel-border bg-sentinel-bg p-2.5">
          <p className="text-[11px] text-sentinel-muted">SQLite Database</p>
          <p
            className={`mt-1 font-semibold ${
              health.database_connected ? "text-sentinel-success" : "text-sentinel-critical"
            }`}
          >
            {health.database_connected ? "Connected" : "Disconnected"}
          </p>
        </div>
        <div className="rounded border border-sentinel-border bg-sentinel-bg p-2.5">
          <p className="text-[11px] text-sentinel-muted">
            {metrics?.model_status.aerial_specialist ? "VisDrone YOLO11s Model" : "YOLO Detection Model"}
          </p>
          <p className="mt-1 font-semibold text-sentinel-navy">
            {metrics
              ? metrics.model_status.load_error
                ? "Object detection model is not initialized. Check model availability and configuration."
                : metrics.model_status.loaded
                  ? `Loaded (${metrics.model_status.model_name})`
                  : `Ready (${metrics.model_status.model_name})`
              : "Installed"}
          </p>
        </div>
        <div className="rounded border border-sentinel-border bg-sentinel-bg p-2.5">
          <p className="text-[11px] text-sentinel-muted">Processing Service</p>
          <p className="mt-1 font-mono font-semibold text-sentinel-navy">
            {metrics ? `${metrics.completed_jobs}/${metrics.total_jobs} jobs` : "Standby"}
          </p>
        </div>
        <div className="rounded border border-sentinel-border bg-sentinel-bg p-2.5">
          <p className="text-[11px] text-sentinel-muted">Uptime / Free Disk</p>
          <p className="mt-1 font-mono font-semibold text-sentinel-navy">
            {health.uptime_seconds}s · {health.disk_free_gb} GB
          </p>
        </div>
      </div>
    </div>
  );
};
