import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { BarChart2, ChevronDown, TrendingUp } from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { CrowdAnalyticsResponse, HeatmapData } from "../types";
import { EmptyState } from "./EmptyState";

interface CrowdIntelligenceDashboardCardProps {
  crowd: CrowdAnalyticsResponse | null;
  heatmap: HeatmapData | null;
  crowdThreshold: number;
  demoMode: boolean;
}

type TimeRangeKey = "1h" | "6h" | "24h";

const TIME_RANGE_LABELS: Record<TimeRangeKey, string> = {
  "1h": "Last 1 Hour",
  "6h": "Last 6 Hours",
  "24h": "Last 24 Hours",
};

const DEMO_SERIES_BY_RANGE: Record<
  TimeRangeKey,
  { timeLabel: string; count: number; threshold: number }[]
> = {
  "1h": [
    { timeLabel: "20:45", count: 168, threshold: 300 },
    { timeLabel: "20:50", count: 184, threshold: 300 },
    { timeLabel: "20:55", count: 186, threshold: 300 },
    { timeLabel: "21:00", count: 215, threshold: 300 },
    { timeLabel: "21:05", count: 222, threshold: 300 },
    { timeLabel: "21:10", count: 226, threshold: 300 },
    { timeLabel: "21:15", count: 216, threshold: 300 },
    { timeLabel: "21:20", count: 278, threshold: 300 },
    { timeLabel: "21:25", count: 312, threshold: 300 },
    { timeLabel: "21:30", count: 304, threshold: 300 },
    { timeLabel: "21:35", count: 292, threshold: 300 },
    { timeLabel: "21:40", count: 280, threshold: 300 },
    { timeLabel: "21:45", count: 256, threshold: 300 },
    { timeLabel: "21:50", count: 241, threshold: 300 },
  ],
  "6h": [
    { timeLabel: "16:00", count: 95, threshold: 300 },
    { timeLabel: "17:00", count: 142, threshold: 300 },
    { timeLabel: "18:00", count: 218, threshold: 300 },
    { timeLabel: "19:00", count: 264, threshold: 300 },
    { timeLabel: "20:00", count: 289, threshold: 300 },
    { timeLabel: "21:00", count: 312, threshold: 300 },
    { timeLabel: "21:45", count: 241, threshold: 300 },
  ],
  "24h": [
    { timeLabel: "00:00", count: 38, threshold: 300 },
    { timeLabel: "04:00", count: 26, threshold: 300 },
    { timeLabel: "08:00", count: 145, threshold: 300 },
    { timeLabel: "12:00", count: 210, threshold: 300 },
    { timeLabel: "16:00", count: 184, threshold: 300 },
    { timeLabel: "20:00", count: 289, threshold: 300 },
    { timeLabel: "21:45", count: 241, threshold: 300 },
  ],
};

const DEMO_HEATMAP_MATRIX: number[][] = [
  [0.08, 0.14, 0.22, 0.18, 0.28, 0.48, 0.42, 0.18],
  [0.24, 0.88, 0.56, 0.34, 0.58, 0.96, 0.84, 0.36],
  [0.2, 0.52, 0.48, 0.72, 0.88, 0.74, 0.48, 0.22],
  [0.18, 0.44, 0.62, 0.92, 0.66, 0.36, 0.26, 0.16],
  [0.42, 0.82, 0.54, 0.42, 0.24, 0.2, 0.44, 0.32],
  [0.16, 0.32, 0.24, 0.14, 0.12, 0.22, 0.52, 0.38],
];

/** Maps a 0..1 intensity scalar onto a smooth green -> yellow -> red thermal color ramp. */
function colorizeAlphaMask(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;

  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3];
    if (alpha === 0) continue;
    const t = alpha / 255;

    let r = 0;
    let g = 0;
    let b = 0;
    if (t < 0.28) {
      // Blue-teal outer fringe -> Vivid Emerald Green (Low)
      const k = t / 0.28;
      r = Math.round(28 + k * 8);
      g = Math.round(130 + k * 75);
      b = Math.round(215 - k * 140);
    } else if (t < 0.58) {
      // Green -> Bright Amber/Yellow (Moderate)
      const k = (t - 0.28) / 0.3;
      r = Math.round(36 + k * 214);
      g = Math.round(205 - k * 15);
      b = Math.round(75 - k * 60);
    } else {
      // Amber -> Vivid Red Core (High)
      const k = (t - 0.58) / 0.42;
      r = Math.round(250 - k * 16);
      g = Math.round(190 - k * 162);
      b = Math.round(15 + k * 12);
    }

    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = Math.min(225, Math.round(t * 240));
  }

  ctx.putImageData(imageData, 0, 0);
}

const GaussianHeatmapCanvas: React.FC<{ matrix: number[][] }> = ({ matrix }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || matrix.length === 0 || matrix[0].length === 0) return;

    const width = 420;
    const height = 220;
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, width, height);

    const rows = matrix.length;
    const cols = matrix[0].length;
    const cellW = width / cols;
    const cellH = height / rows;
    const radius = Math.max(cellW, cellH) * 1.35;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const val = Math.max(0, Math.min(1, matrix[r][c] ?? 0));
        if (val <= 0.03) continue;

        const cx = (c + 0.5) * cellW;
        const cy = (r + 0.5) * cellH;
        const grad = ctx.createRadialGradient(cx, cy, radius * 0.08, cx, cy, radius);
        grad.addColorStop(0, `rgba(0, 0, 0, ${Math.min(0.95, val * 0.85)})`);
        grad.addColorStop(0.5, `rgba(0, 0, 0, ${Math.min(0.55, val * 0.42)})`);
        grad.addColorStop(1, "rgba(0, 0, 0, 0)");

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    colorizeAlphaMask(ctx, width, height);
  }, [matrix]);

  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none absolute inset-0 h-full w-full"
      aria-label="Crowd density thermal heatmap overlay"
    />
  );
};

export const CrowdIntelligenceDashboardCard: React.FC<CrowdIntelligenceDashboardCardProps> = ({
  crowd,
  heatmap,
  crowdThreshold,
  demoMode,
}) => {
  const navigate = useNavigate();
  const [range, setRange] = useState<TimeRangeKey>("1h");
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, []);

  const realPoints = useMemo(() => {
    if (!crowd || crowd.people_per_frame.length === 0) return [];
    const limit = range === "1h" ? 24 : range === "6h" ? 60 : 120;
    return crowd.people_per_frame.slice(-limit).map((p) => ({
      timeLabel: `${p.timestamp_sec}s`,
      count: p.person_count,
      threshold: crowdThreshold,
    }));
  }, [crowd, range, crowdThreshold]);

  const usingDemoChart = realPoints.length === 0 && demoMode;
  const chartData = usingDemoChart ? DEMO_SERIES_BY_RANGE[range] : realPoints;
  const activeThreshold = usingDemoChart ? 300 : crowdThreshold;

  const activeMatrix =
    heatmap && heatmap.normalized_heatmap_matrix.length > 0
      ? heatmap.normalized_heatmap_matrix
      : demoMode
        ? DEMO_HEATMAP_MATRIX
        : null;

  return (
    <div className="overflow-hidden rounded-lg border border-sentinel-border bg-white shadow-sm">
      {/* Dark-Navy Command Header Matching Map & Incident Queue */}
      <div className="flex items-center justify-between border-b border-white/10 bg-gradient-to-r from-[#07172A] via-[#091E36] to-[#0D2746] px-4 py-2.5 text-white">
        <div className="flex items-center gap-2.5">
          <div className="flex h-6 w-6 items-center justify-center rounded-md bg-blue-500/20 text-blue-300 ring-1 ring-blue-400/30">
            <BarChart2 className="h-3.5 w-3.5" />
          </div>
          <h2 className="text-sm font-semibold text-white">Crowd Intelligence</h2>
        </div>

        <div ref={menuRef} className="relative flex items-center gap-2">
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-md border border-white/15 bg-[#0F2A4D] px-2.5 py-1 text-xs font-medium text-slate-100 transition-colors hover:border-blue-400/40 hover:bg-[#163B6B]"
          >
            <span>{TIME_RANGE_LABELS[range]}</span>
            <ChevronDown
              className={`h-3.5 w-3.5 text-slate-300 transition-transform ${
                menuOpen ? "rotate-180" : ""
              }`}
            />
          </button>

          {menuOpen && (
            <div className="absolute right-0 top-full z-30 mt-1.5 w-48 rounded-lg border border-sentinel-border bg-white py-1 text-xs text-sentinel-text shadow-xl">
              {(Object.keys(TIME_RANGE_LABELS) as TimeRangeKey[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setRange(key);
                    setMenuOpen(false);
                  }}
                  className={`flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-sentinel-bg ${
                    range === key ? "font-semibold text-sentinel-blue" : ""
                  }`}
                >
                  <span>{TIME_RANGE_LABELS[key]}</span>
                  {range === key && <span className="h-1.5 w-1.5 rounded-full bg-sentinel-blue" />}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  navigate("/crowd-intelligence");
                }}
                className="mt-1 w-full border-t border-sentinel-border px-3 py-1.5 text-left font-semibold text-sentinel-blue hover:bg-sentinel-bg"
              >
                Open Full Analytics →
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Dual Sub-Panels: People Count Chart (Left) + Crowd Density Heatmap (Right) */}
      <div className="grid grid-cols-1 divide-y divide-sentinel-border lg:grid-cols-12 lg:divide-x lg:divide-y-0">
        {/* Left: People Count Line/Area Chart */}
        <div className="p-4 lg:col-span-6">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <TrendingUp className="h-3.5 w-3.5 text-sentinel-blue" />
              <h3 className="text-xs font-semibold text-sentinel-navy">People Count</h3>
            </div>

            {chartData.length > 0 && (
              <div className="flex items-center gap-3 rounded border border-sentinel-border bg-slate-50/80 px-2.5 py-1 text-[11px]">
                <span className="inline-flex items-center gap-1.5 font-medium text-sentinel-navy">
                  <span className="inline-block h-2 w-2 rounded-full bg-[#1D6FE8]" />
                  People Count
                </span>
                <span className="inline-flex items-center gap-1.5 font-semibold text-sentinel-navy">
                  <span className="inline-block w-3 border-t-2 border-dashed border-[#DC2626]" />
                  Threshold ({activeThreshold})
                </span>
              </div>
            )}
          </div>

          <div className="h-[205px] w-full">
            {chartData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData} margin={{ top: 10, right: 12, left: -12, bottom: 0 }}>
                  <defs>
                    <linearGradient id="peopleCountFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#1D6FE8" stopOpacity={0.22} />
                      <stop offset="95%" stopColor="#1D6FE8" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis
                    dataKey="timeLabel"
                    tick={{ fontSize: 10.5, fill: "#64748B" }}
                    axisLine={{ stroke: "#CBD5E1" }}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 10.5, fill: "#64748B" }}
                    axisLine={false}
                    tickLine={false}
                    domain={[0, (max: number) => Math.max(max + 40, activeThreshold + 60)]}
                  />
                  <Tooltip
                    contentStyle={{
                      fontSize: "11px",
                      borderRadius: "6px",
                      borderColor: "#DCE3EB",
                    }}
                  />
                  <ReferenceLine
                    y={activeThreshold}
                    stroke="#DC2626"
                    strokeDasharray="5 4"
                    strokeWidth={1.6}
                  />
                  <Area
                    type="monotone"
                    dataKey="count"
                    name="People Count"
                    stroke="#1D6FE8"
                    strokeWidth={2.2}
                    fill="url(#peopleCountFill)"
                    dot={{ r: 3.2, fill: "#FFFFFF", stroke: "#1D6FE8", strokeWidth: 2 }}
                    activeDot={{ r: 5, fill: "#1D6FE8", stroke: "#FFFFFF", strokeWidth: 2 }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex h-full items-center justify-center">
                <EmptyState
                  title="Awaiting Processed Video"
                  description="Process an uploaded video to plot actual per-frame person counts."
                />
              </div>
            )}
          </div>
        </div>

        {/* Right: Crowd Density Heatmap + Vertical Low/Moderate/High Legend */}
        <div className="p-4 lg:col-span-6">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <h3 className="text-xs font-semibold text-sentinel-navy">Crowd Density Heatmap</h3>
            </div>
            <button
              type="button"
              onClick={() => navigate("/crowd-intelligence")}
              className="text-[11px] font-semibold text-sentinel-blue hover:underline"
            >
              Inspect Grid →
            </button>
          </div>

          {activeMatrix ? (
            <div className="flex items-center gap-4">
              <div
                onClick={() => navigate("/crowd-intelligence")}
                title="Click to inspect full Crowd Intelligence density breakdown"
                className="relative h-[205px] flex-1 cursor-pointer overflow-hidden rounded-lg border border-sentinel-border bg-[#132C44] shadow-inner"
              >
                {/* Aerial Satellite Imagery Backdrop + Graceful Grid Fallback */}
                <div
                  className="absolute inset-0 opacity-75"
                  style={{
                    backgroundImage:
                      "linear-gradient(rgba(255,255,255,0.06) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.06) 1px, transparent 1px)",
                    backgroundSize: "28px 28px",
                  }}
                />
                <img
                  src="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/14/7588/11723"
                  alt=""
                  className="h-full w-full object-cover opacity-85 saturate-[0.85] contrast-[1.08]"
                  onError={(e) => {
                    e.currentTarget.style.display = "none";
                  }}
                />

                <GaussianHeatmapCanvas matrix={activeMatrix} />
              </div>

              {/* Vertical Thermal Scale Legend */}
              <div className="shrink-0 space-y-3 pr-1">
                <div className="flex items-center gap-2.5">
                  <span className="h-7 w-4 rounded bg-gradient-to-b from-[#22C55E] to-[#16A34A] shadow-sm" />
                  <div>
                    <p className="text-xs font-semibold text-sentinel-navy">Low</p>
                    <p className="font-mono text-[10px] text-sentinel-muted">0.00–0.33</p>
                  </div>
                </div>
                <div className="flex items-center gap-2.5">
                  <span className="h-7 w-4 rounded bg-gradient-to-b from-[#FACC15] to-[#F59E0B] shadow-sm" />
                  <div>
                    <p className="text-xs font-semibold text-sentinel-navy">Moderate</p>
                    <p className="font-mono text-[10px] text-sentinel-muted">0.33–0.66</p>
                  </div>
                </div>
                <div className="flex items-center gap-2.5">
                  <span className="h-7 w-4 rounded bg-gradient-to-b from-[#EF4444] to-[#DC2626] shadow-sm" />
                  <div>
                    <p className="text-xs font-semibold text-sentinel-navy">High</p>
                    <p className="font-mono text-[10px] text-sentinel-muted">0.66–1.00</p>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex h-[205px] items-center justify-center">
              <EmptyState
                title="No Crowd Density Heatmap Yet"
                description="Process an uploaded video or enable DEMO DATA mode to visualize spatial crowd intensity."
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
