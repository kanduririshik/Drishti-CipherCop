import React from "react";
import { Radio } from "lucide-react";
import type { Camera, CameraStatus } from "../types";
import { DemoDataBadge } from "./DemoDataBadge";
import { StatusBadge } from "./StatusBadge";

interface CameraCardProps {
  camera: Camera;
  onStatusChange?: (camera: Camera, status: CameraStatus) => void;
  selected?: boolean;
  onSelect?: (camera: Camera) => void;
}

export const CameraCard: React.FC<CameraCardProps> = ({
  camera,
  onStatusChange,
  selected,
  onSelect,
}) => (
  <div
    className={`rounded border bg-white p-3.5 transition-colors ${
      selected ? "border-sentinel-blue ring-1 ring-sentinel-blue" : "border-sentinel-border"
    }`}
  >
    <div className="flex items-start justify-between gap-2">
      <button
        type="button"
        onClick={onSelect ? () => onSelect(camera) : undefined}
        className="flex items-center gap-2 text-left"
      >
        <Radio
          className={`h-4 w-4 shrink-0 ${
            camera.status === "online" ? "text-sentinel-success" : "text-sentinel-muted"
          }`}
        />
        <div>
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-xs font-bold text-sentinel-navy">{camera.code}</span>
            {camera.is_demo_data && <DemoDataBadge />}
          </div>
          <p className="text-xs font-semibold text-sentinel-text">{camera.name}</p>
        </div>
      </button>
      <StatusBadge value={camera.status} />
    </div>

    <div className="mt-2.5 grid grid-cols-2 gap-1.5 text-[11px] text-sentinel-muted">
      <span className="truncate">{camera.sector}</span>
      <span className="text-right font-mono">
        {camera.resolution} @ {camera.fps}fps
      </span>
      <span className="font-mono">
        {camera.latitude.toFixed(4)}, {camera.longitude.toFixed(4)}
      </span>
      <span className="text-right">{camera.stream_type}</span>
    </div>

    {onStatusChange && (
      <div className="mt-3 flex flex-wrap gap-1 border-t border-sentinel-border pt-2">
        {(["online", "standby", "maintenance", "offline"] as CameraStatus[]).map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => onStatusChange(camera, st)}
            className={`rounded border px-2 py-0.5 text-[10px] font-medium capitalize ${
              camera.status === st
                ? "border-sentinel-blue bg-sentinel-blue text-white"
                : "border-sentinel-border bg-sentinel-bg text-sentinel-text hover:bg-slate-200/70"
            }`}
          >
            {st}
          </button>
        ))}
      </div>
    )}
  </div>
);
