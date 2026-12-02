import React from "react";
import type { HeatmapData } from "../types";
import { DemoDataBadge } from "./DemoDataBadge";

interface CrowdHeatmapProps {
  heatmap: HeatmapData;
  isDemo?: boolean;
  cameraLabel?: string;
  videoLabel?: string;
  timestampRange?: string;
}

export const CrowdHeatmap: React.FC<CrowdHeatmapProps> = ({
  heatmap,
  isDemo = false,
  cameraLabel,
  videoLabel,
  timestampRange,
}) => {
  const { normalized_heatmap_matrix, mean_occupancy_matrix, density_ranges } = heatmap;

  const cellColor = (normVal: number): string => {
    if (normVal >= density_ranges.high[0]) return "bg-red-500/80 text-white";
    if (normVal >= density_ranges.medium[0]) return "bg-amber-400/80 text-sentinel-navy";
    if (normVal > 0) return "bg-emerald-500/70 text-white";
    return "bg-emerald-50 text-sentinel-muted";
  };

  return (
    <div className="space-y-3 rounded border border-sentinel-border bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold text-sentinel-navy">
              Image-Space Crowd-Density Heatmap ({heatmap.grid_rows}×{heatmap.grid_cols} Grid)
            </h3>
            {isDemo && <DemoDataBadge />}
          </div>
          <p className="text-[11px] text-sentinel-muted">{heatmap.calibration_note}</p>
          {(cameraLabel || videoLabel || timestampRange) && (
            <p className="mt-0.5 font-mono text-[10px] text-sentinel-navy">
              {cameraLabel ? `Camera: ${cameraLabel}` : ""}
              {videoLabel ? ` · Video: ${videoLabel}` : ""}
              {timestampRange ? ` · Window: ${timestampRange}` : ""}
            </p>
          )}
        </div>

        <div className="flex items-center gap-3 text-[11px]">
          <span className="inline-flex items-center gap-1">
            <span className="h-3 w-3 rounded-sm bg-emerald-500/80" />
            Low (0–{density_ranges.low[1]})
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-3 w-3 rounded-sm bg-amber-400/80" />
            Medium ({density_ranges.medium[0]}–{density_ranges.medium[1]})
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-3 w-3 rounded-sm bg-red-500/80" />
            High ({density_ranges.high[0]}–1.0)
          </span>
        </div>
      </div>

      <div className="overflow-x-auto rounded border border-sentinel-border bg-slate-900 p-2">
        <div
          className="grid gap-1"
          style={{
            gridTemplateColumns: `repeat(${heatmap.grid_cols}, minmax(34px, 1fr))`,
          }}
        >
          {normalized_heatmap_matrix.map((row, rIdx) =>
            row.map((val, cIdx) => {
              const meanOcc = mean_occupancy_matrix?.[rIdx]?.[cIdx] ?? val;
              return (
                <div
                  key={`${rIdx}-${cIdx}`}
                  title={`Cell (${rIdx + 1},${cIdx + 1}) | Norm: ${val.toFixed(2)} | Mean Count: ${meanOcc.toFixed(2)}`}
                  className={`flex h-8 items-center justify-center rounded-sm font-mono text-[10px] font-semibold ${cellColor(
                    val
                  )}`}
                >
                  {val > 0 ? val.toFixed(2) : "0"}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
