import React from "react";
import { Clock, ExternalLink } from "lucide-react";
import type { TimelineItem } from "../types";
import { formatDateTime, labelize } from "../utils/formatters";
import { DemoDataBadge } from "./DemoDataBadge";
import { SeverityBadge } from "./SeverityBadge";
import { StatusBadge } from "./StatusBadge";

interface TimelineEventProps {
  item: TimelineItem;
  cameraLabel?: string;
  onSelect: (item: TimelineItem) => void;
  onJumpToVideo?: (item: TimelineItem) => void;
}

export const TimelineEvent: React.FC<TimelineEventProps> = ({
  item,
  cameraLabel,
  onSelect,
  onJumpToVideo,
}) => (
  <li className="relative">
    <span className="absolute -left-[27px] top-2 flex h-3.5 w-3.5 items-center justify-center rounded-full border-2 border-sentinel-blue bg-white">
      <Clock className="h-2 w-2 text-sentinel-blue" />
    </span>
    <div className="rounded border border-sentinel-border bg-white p-3.5 hover:border-sentinel-blue/60">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-xs font-bold text-sentinel-navy">
            {item.incident_code}
          </span>
          <SeverityBadge severity={item.severity} />
          <StatusBadge value={item.status} />
          {item.is_demo_data && <DemoDataBadge />}
        </div>
        <span className="font-mono text-[11px] text-sentinel-muted">
          {formatDateTime(item.detected_at)}
        </span>
      </div>

      <h3 className="mt-1.5 text-sm font-semibold text-sentinel-text">{item.title}</h3>
      <p className="mt-1 text-xs text-sentinel-muted">{item.ai_summary}</p>

      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-sentinel-border pt-2 text-[11px]">
        <div className="flex flex-wrap gap-3 text-sentinel-muted">
          <span>Category: {labelize(item.category)}</span>
          {cameraLabel && <span>Sensor: {cameraLabel}</span>}
          {item.video_seek_timestamp_sec != null && (
            <span className="font-mono text-sentinel-navy">
              Video Offset: {item.video_seek_timestamp_sec.toFixed(1)}s
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {item.video_id != null && onJumpToVideo && (
            <button
              type="button"
              onClick={() => onJumpToVideo(item)}
              className="inline-flex items-center gap-1 rounded border border-sentinel-border bg-sentinel-bg px-2 py-1 font-medium text-sentinel-navy hover:bg-slate-200/70"
            >
              <ExternalLink className="h-3 w-3" />
              Jump to Video
            </button>
          )}
          <button
            type="button"
            onClick={() => onSelect(item)}
            className="rounded bg-sentinel-blue px-2.5 py-1 font-semibold text-white hover:bg-blue-700"
          >
            Inspect Details
          </button>
        </div>
      </div>
    </div>
  </li>
);
