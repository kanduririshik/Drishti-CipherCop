import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Download, FileSpreadsheet, FileText, RefreshCw } from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChartPanel } from "../components/ChartPanel";
import { EmptyState } from "../components/EmptyState";
import { ErrorState } from "../components/ErrorState";
import { LoadingSkeleton } from "../components/LoadingSkeleton";
import { PageHeader } from "../components/PageHeader";
import { useDemoMode } from "../contexts/DemoModeContext";
import { useToast } from "../contexts/ToastContext";
import { extractApiError, sentinelApi } from "../services/api";
import type {
  AnalyticsOverview,
  Camera,
  CrowdAnalyticsResponse,
  Incident,
  IncidentAnalyticsResponse,
  SystemMetrics,
  VehicleAnalyticsResponse,
} from "../types";

export const AnalyticsReportsPage: React.FC = () => {
  const { demoMode } = useDemoMode();
  const { notify } = useToast();

  const [overview, setOverview] = useState<AnalyticsOverview | null>(null);
  const [crowd, setCrowd] = useState<CrowdAnalyticsResponse | null>(null);
  const [vehicles, setVehicles] = useState<VehicleAnalyticsResponse | null>(null);
  const [incidentStats, setIncidentStats] = useState<IncidentAnalyticsResponse | null>(null);
  const [metrics, setMetrics] = useState<SystemMetrics | null>(null);
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);

  // Report Filters
  const [repDateFrom, setRepDateFrom] = useState("");
  const [repDateTo, setRepDateTo] = useState("");
  const [repSeverity, setRepSeverity] = useState("");
  const [repCameraId, setRepCameraId] = useState("");
  const [repCategory, setRepCategory] = useState("");
  const [exporting, setExporting] = useState<"csv" | "pdf" | null>(null);
  const [lastDownloadUrl, setLastDownloadUrl] = useState<{
    url: string;
    filename: string;
  } | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ov, cr, vh, incA, sysM, cams, incs] = await Promise.all([
        sentinelApi.getAnalyticsOverview(),
        sentinelApi.getCrowdAnalytics(),
        sentinelApi.getVehicleAnalytics(),
        sentinelApi.getIncidentAnalytics(),
        sentinelApi.getSystemMetrics(),
        sentinelApi.listCameras(),
        sentinelApi.listIncidents({ limit: 300 }),
      ]);
      setOverview(ov);
      setCrowd(cr);
      setVehicles(vh);
      setIncidentStats(incA);
      setMetrics(sysM);
      setCameras(cams);
      setIncidents(incs);
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  const visibleIncidents = useMemo(
    () => (demoMode ? incidents : incidents.filter((i) => !i.is_demo_data)),
    [incidents, demoMode]
  );

  const dailyTrend = useMemo(() => {
    const map: Record<string, number> = {};
    for (const inc of visibleIncidents) {
      if (repDateFrom && inc.detected_at.slice(0, 10) < repDateFrom) continue;
      if (repDateTo && inc.detected_at.slice(0, 10) > repDateTo) continue;
      const key = inc.detected_at.slice(0, 13) + ":00";
      map[key] = (map[key] || 0) + 1;
    }
    return Object.entries(map)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([bucket, count]) => ({ bucket: bucket.slice(5), count }));
  }, [visibleIncidents, repDateFrom, repDateTo]);

  const detectionAnalyticsData = useMemo(() => {
    const peopleTotal = crowd
      ? crowd.people_per_frame.reduce((acc, r) => acc + r.person_count, 0)
      : 0;
    const base = [{ label: "Person", count: peopleTotal }];
    if (vehicles) {
      for (const item of vehicles.by_category) {
        base.push({
          label: item.category.charAt(0).toUpperCase() + item.category.slice(1),
          count: item.count,
        });
      }
    }
    return base;
  }, [crowd, vehicles]);

  const handleExport = async (format: "csv" | "pdf") => {
    setExporting(format);
    try {
      const { blob, filename } = await sentinelApi.downloadReportBlob(format, {
        severity: repSeverity || undefined,
        category: repCategory || undefined,
        camera_id: repCameraId ? Number(repCameraId) : undefined,
        date_from: repDateFrom ? `${repDateFrom}T00:00:00Z` : undefined,
        date_to: repDateTo ? `${repDateTo}T23:59:59Z` : undefined,
      });
      const url = URL.createObjectURL(blob);
      setLastDownloadUrl({ url, filename });
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      notify({
        type: "success",
        title: `${format.toUpperCase()} Report Generated`,
        message: `Saved and downloaded ${filename}.`,
      });
    } catch (err) {
      notify({
        type: "error",
        title: `${format.toUpperCase()} Export Failed`,
        message: extractApiError(err),
      });
    } finally {
      setExporting(null);
    }
  };

  return (
    <div>
      <PageHeader
        title="Incident Analytics, Model Telemetry & Reports"
        subtitle="Backend SQLite aggregations, Sentinel VisDrone YOLO11s + ByteTrack performance metrics, and CSV/PDF command briefings."
        breadcrumbs={["Command Portal", "Analytics & Reports"]}
        actions={
          <button
            type="button"
            onClick={loadAnalytics}
            className="inline-flex items-center gap-1.5 rounded border border-sentinel-border bg-white px-3 py-1.5 text-xs font-medium text-sentinel-text hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh Analytics
          </button>
        }
      />

      {loading && <LoadingSkeleton rows={6} />}
      {!loading && error && <ErrorState message={error} onRetry={loadAnalytics} />}

      {!loading && !error && overview && incidentStats && metrics && (
        <div className="space-y-5">
          {/* Report Generation Panel */}
          <section className="rounded border border-sentinel-border bg-white p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-sentinel-border pb-2.5">
              <div>
                <h2 className="text-sm font-semibold text-sentinel-navy">
                  Operational Report Export (CSV & PDF)
                </h2>
                <p className="text-xs text-sentinel-muted">
                  Generated server-side via Pandas & ReportLab and persisted in backend/exports
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={exporting !== null}
                  onClick={() => handleExport("csv")}
                  className="inline-flex items-center gap-1.5 rounded border border-sentinel-border bg-white px-3 py-1.5 text-xs font-semibold text-sentinel-navy hover:bg-sentinel-bg disabled:opacity-50"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-sentinel-success" />
                  {exporting === "csv" ? "Generating CSV..." : "Export CSV"}
                </button>
                <button
                  type="button"
                  disabled={exporting !== null}
                  onClick={() => handleExport("pdf")}
                  className="inline-flex items-center gap-1.5 rounded bg-sentinel-navy px-3 py-1.5 text-xs font-semibold text-white hover:bg-sentinel-navy-secondary disabled:opacity-50"
                >
                  <FileText className="h-3.5 w-3.5" />
                  {exporting === "pdf" ? "Generating PDF..." : "Export PDF"}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-sentinel-muted">
                  Date From
                </label>
                <input
                  type="date"
                  value={repDateFrom}
                  onChange={(e) => setRepDateFrom(e.target.value)}
                  className="w-full rounded border border-sentinel-border px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-sentinel-muted">
                  Date To
                </label>
                <input
                  type="date"
                  value={repDateTo}
                  onChange={(e) => setRepDateTo(e.target.value)}
                  className="w-full rounded border border-sentinel-border px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-sentinel-muted">
                  Severity
                </label>
                <select
                  value={repSeverity}
                  onChange={(e) => setRepSeverity(e.target.value)}
                  className="w-full rounded border border-sentinel-border px-2 py-1.5 text-xs"
                >
                  <option value="">All Severities</option>
                  <option value="critical">Critical</option>
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-sentinel-muted">
                  Camera
                </label>
                <select
                  value={repCameraId}
                  onChange={(e) => setRepCameraId(e.target.value)}
                  className="w-full rounded border border-sentinel-border px-2 py-1.5 text-xs"
                >
                  <option value="">All Cameras</option>
                  {cameras.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-sentinel-muted">
                  Incident Category
                </label>
                <select
                  value={repCategory}
                  onChange={(e) => setRepCategory(e.target.value)}
                  className="w-full rounded border border-sentinel-border px-2 py-1.5 text-xs"
                >
                  <option value="">All Categories</option>
                  <option value="CROWD_THRESHOLD_EXCEEDED">Crowd Threshold Exceeded</option>
                  <option value="RESTRICTED_ZONE_ENTRY">Restricted Zone Entry</option>
                  <option value="HIGH_CROWD_DENSITY">High Crowd Density</option>
                  <option value="crowd_threshold">Crowd Threshold (Demo)</option>
                  <option value="restricted_zone">Restricted Zone (Demo)</option>
                </select>
              </div>
            </div>

            {lastDownloadUrl && (
              <div className="mt-3 flex items-center justify-between rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-sentinel-success">
                <span>Report ready: {lastDownloadUrl.filename}</span>
                <a
                  href={lastDownloadUrl.url}
                  download={lastDownloadUrl.filename}
                  className="inline-flex items-center gap-1 font-semibold underline"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download Again
                </a>
              </div>
            )}
          </section>

          {/* Charts Grid */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <ChartPanel
              title="A. Incident Trends"
              subtitle="Hourly / daily incident distribution"
            >
              <div className="h-60 w-full">
                {dailyTrend.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={dailyTrend}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#DCE3EB" />
                      <XAxis dataKey="bucket" tick={{ fontSize: 10, fill: "#667085" }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: "#667085" }} />
                      <Tooltip />
                      <Area
                        type="monotone"
                        dataKey="count"
                        stroke="#1E5AA8"
                        fill="#1E5AA8"
                        fillOpacity={0.2}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                ) : (
                  <EmptyState
                    title="No Trend Data"
                    description="No incident records match the selected date filters."
                  />
                )}
              </div>
            </ChartPanel>

            <ChartPanel
              title="B. Incident Categories"
              subtitle="Crowd alerts, restricted-zone entries, and other categories"
            >
              <div className="h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={incidentStats.by_category}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#DCE3EB" />
                    <XAxis dataKey="category" tick={{ fontSize: 10, fill: "#667085" }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: "#667085" }} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#1E5AA8" radius={[2, 2, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </ChartPanel>

            <ChartPanel
              title="C. Camera-Wise Incident Analysis"
              subtitle="Incidents distributed by registered aerial/mast sensor"
            >
              <div className="h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={incidentStats.by_camera}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#DCE3EB" />
                    <XAxis dataKey="camera_code" tick={{ fontSize: 10, fill: "#667085" }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: "#667085" }} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#173653" radius={[2, 2, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </ChartPanel>

            <ChartPanel
              title="D. Object Detection Analytics"
              subtitle="Actual persisted detections across people, cars, buses, trucks, bikes, motorcycles"
            >
              <div className="h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={detectionAnalyticsData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#DCE3EB" />
                    <XAxis dataKey="label" tick={{ fontSize: 10, fill: "#667085" }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: "#667085" }} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#16845B" radius={[2, 2, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </ChartPanel>
          </div>

          {/* E. Model Performance Monitoring */}
          <ChartPanel
            title={`E. Model Performance Monitoring (${metrics.model_status.model_name} + ByteTrack)`}
            subtitle={metrics.evaluation_note}
          >
            <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3 lg:grid-cols-6">
              <div className="rounded border border-sentinel-border bg-sentinel-bg p-3">
                <p className="text-[11px] text-sentinel-muted">Model Status</p>
                <p className="mt-1 font-semibold text-sentinel-navy">
                  {metrics.model_status.loaded ? "Loaded" : "Ready (On Demand)"}
                </p>
              </div>
              <div className="rounded border border-sentinel-border bg-sentinel-bg p-3">
                <p className="text-[11px] text-sentinel-muted">Avg Processing FPS</p>
                <p className="mt-1 font-mono text-lg font-bold text-sentinel-navy">
                  {metrics.average_processing_fps}
                </p>
              </div>
              <div className="rounded border border-sentinel-border bg-sentinel-bg p-3">
                <p className="text-[11px] text-sentinel-muted">Avg Inference Time</p>
                <p className="mt-1 font-mono text-lg font-bold text-sentinel-navy">
                  {metrics.average_frame_time_ms} ms
                </p>
              </div>
              <div className="rounded border border-sentinel-border bg-sentinel-bg p-3">
                <p className="text-[11px] text-sentinel-muted">Processed Frames</p>
                <p className="mt-1 font-mono text-lg font-bold text-sentinel-navy">
                  {metrics.processed_frames}
                </p>
              </div>
              <div className="rounded border border-sentinel-border bg-sentinel-bg p-3">
                <p className="text-[11px] text-sentinel-muted">Total Detections</p>
                <p className="mt-1 font-mono text-lg font-bold text-sentinel-navy">
                  {metrics.total_detections}
                </p>
              </div>
              <div className="rounded border border-sentinel-border bg-sentinel-bg p-3">
                <p className="text-[11px] text-sentinel-muted">Pipeline Errors</p>
                <p className="mt-1 font-mono text-lg font-bold text-sentinel-navy">
                  {metrics.error_count}
                </p>
              </div>
            </div>
          </ChartPanel>
        </div>
      )}
    </div>
  );
};
