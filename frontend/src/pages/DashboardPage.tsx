import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  Cctv,
  Film,
  Radar,
  RefreshCw,
  ShieldCheck,
  Siren,
  Upload,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChartPanel } from "../components/ChartPanel";
import { CrowdIntelligenceDashboardCard } from "../components/CrowdIntelligenceDashboardCard";
import { DataTable, type ColumnDef } from "../components/DataTable";
import { DemoDataBadge } from "../components/DemoDataBadge";
import { EmptyState } from "../components/EmptyState";
import { ErrorState } from "../components/ErrorState";
import { GeospatialOperationsMapCard } from "../components/GeospatialOperationsMapCard";
import { LoadingSkeleton } from "../components/LoadingSkeleton";
import { MetricCard } from "../components/MetricCard";
import { PageHeader } from "../components/PageHeader";
import { PriorityIncidentQueueCard } from "../components/PriorityIncidentQueueCard";
import { SeverityBadge } from "../components/SeverityBadge";
import { StatusBadge } from "../components/StatusBadge";
import { useDemoMode } from "../contexts/DemoModeContext";
import { extractApiError, sentinelApi } from "../services/api";
import type {
  AnalyticsOverview,
  Camera,
  CrowdAnalyticsResponse,
  HeatmapData,
  Incident,
  VideoJob,
  Zone,
} from "../types";
import { formatDateTime, labelize } from "../utils/formatters";

const SEVERITY_FILL: Record<string, string> = {
  critical: "#C83D45",
  high: "#D97706",
  medium: "#D99A23",
  low: "#667085",
};

export const DashboardPage: React.FC = () => {
  const navigate = useNavigate();
  const { demoMode } = useDemoMode();

  const [cameras, setCameras] = useState<Camera[]>([]);
  const [zones, setZones] = useState<Zone[]>([]);
  const [videos, setVideos] = useState<VideoJob[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [overview, setOverview] = useState<AnalyticsOverview | null>(null);
  const [crowd, setCrowd] = useState<CrowdAnalyticsResponse | null>(null);
  const [latestHeatmap, setLatestHeatmap] = useState<HeatmapData | null>(null);
  const [lastSynced, setLastSynced] = useState<string>("");

  const [trendSeverity, setTrendSeverity] = useState<string>("");
  const [trendDate, setTrendDate] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [camR, zoneR, vidR, incR, ovR, crowdR] = await Promise.all([
        sentinelApi.listCameras(),
        sentinelApi.listZones(),
        sentinelApi.listVideoJobs(),
        sentinelApi.listIncidents({ limit: 200 }),
        sentinelApi.getAnalyticsOverview(),
        sentinelApi.getCrowdAnalytics(),
      ]);
      setCameras(camR);
      setZones(zoneR);
      setVideos(vidR);
      setIncidents(incR);
      setOverview(ovR);
      setCrowd(crowdR);
      setLastSynced(new Date().toLocaleTimeString("en-GB"));

      const completedReal = vidR.find((v) => !v.is_demo_data && v.status === "completed");
      if (completedReal) {
        sentinelApi
          .getVideoTracksAndHeatmap(completedReal.id)
          .then((res) => setLatestHeatmap(res.heatmap))
          .catch(() => setLatestHeatmap(null));
      } else {
        setLatestHeatmap(null);
      }
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const visibleCameras = useMemo(
    () => (demoMode ? cameras : cameras.filter((c) => !c.is_demo_data)),
    [cameras, demoMode]
  );
  const visibleVideos = useMemo(
    () => (demoMode ? videos : videos.filter((v) => !v.is_demo_data)),
    [videos, demoMode]
  );
  const visibleIncidents = useMemo(
    () => (demoMode ? incidents : incidents.filter((i) => !i.is_demo_data)),
    [incidents, demoMode]
  );

  const activeAlerts = useMemo(
    () => visibleIncidents.filter((i) => i.status === "open" || i.status === "under_review"),
    [visibleIncidents]
  );
  const criticalIncidents = useMemo(
    () => activeAlerts.filter((i) => i.priority === "critical"),
    [activeAlerts]
  );

  const visibleZones = useMemo(
    () => (demoMode ? zones : zones.filter((z) => !z.is_demo_data)),
    [zones, demoMode]
  );
  const activeZones = useMemo(
    () => visibleZones.filter((z) => z.is_active),
    [visibleZones]
  );
  const restrictedZonesCount = useMemo(
    () => activeZones.filter((z) => z.zone_type === "restricted").length,
    [activeZones]
  );
  const resolvedIncidentsCount = useMemo(
    () => visibleIncidents.filter((i) => i.status === "resolved").length,
    [visibleIncidents]
  );
  const verifiedOrDismissedCount = useMemo(
    () =>
      visibleIncidents.filter(
        (i) => i.status === "verified" || i.status === "resolved" || i.status === "dismissed"
      ).length,
    [visibleIncidents]
  );

  const crowdThreshold = useMemo(() => {
    const z = zones.find((item) => item.crowd_threshold != null && item.is_active);
    return z?.crowd_threshold ?? 10;
  }, [zones]);

  const trendSeries = useMemo(() => {
    const filtered = visibleIncidents.filter((inc) => {
      if (trendSeverity && inc.priority.toLowerCase() !== trendSeverity) return false;
      if (trendDate && !inc.detected_at.startsWith(trendDate)) return false;
      return true;
    });
    const buckets: Record<string, number> = {};
    for (const inc of filtered) {
      const dayHour = inc.detected_at.slice(0, 13) + ":00";
      buckets[dayHour] = (buckets[dayHour] || 0) + 1;
    }
    return Object.entries(buckets)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([time, count]) => ({ time: time.slice(5), count }));
  }, [visibleIncidents, trendSeverity, trendDate]);

  const distributionData = useMemo(() => {
    const counts: Record<string, number> = {
      "Crowd Threshold": 0,
      "Restricted Zone": 0,
      "Other Events": 0,
    };
    for (const inc of visibleIncidents) {
      if (inc.category.includes("crowd") || inc.category.includes("CROWD")) {
        counts["Crowd Threshold"] += 1;
      } else if (inc.category.includes("zone") || inc.category.includes("ZONE")) {
        counts["Restricted Zone"] += 1;
      } else {
        counts["Other Events"] += 1;
      }
    }
    return Object.entries(counts).map(([name, count]) => ({ name, count }));
  }, [visibleIncidents]);

  const incidentColumns: ColumnDef<Incident>[] = [
    {
      key: "code",
      header: "Incident ID",
      sortValue: (r) => r.incident_code,
      render: (r) => (
        <div className="flex items-center gap-1.5 font-mono font-semibold text-sentinel-navy">
          <span>{r.incident_code}</span>
          {r.is_demo_data && <DemoDataBadge />}
        </div>
      ),
    },
    {
      key: "type",
      header: "Event Type",
      sortValue: (r) => r.category,
      render: (r) => <span className="font-medium text-sentinel-text">{labelize(r.category)}</span>,
    },
    {
      key: "camera",
      header: "Camera",
      render: (r) => {
        const cam = cameras.find((c) => c.id === r.camera_id);
        return <span className="font-mono text-[11px]">{cam ? cam.code : "Unassigned"}</span>;
      },
    },
    {
      key: "severity",
      header: "Severity",
      sortValue: (r) => r.priority_score,
      render: (r) => <SeverityBadge severity={r.priority} />,
    },
    {
      key: "detected_at",
      header: "Timestamp",
      sortValue: (r) => r.detected_at,
      render: (r) => (
        <span className="font-mono text-[11px] text-sentinel-muted">
          {formatDateTime(r.detected_at)}
        </span>
      ),
    },
    {
      key: "status",
      header: "Review Status",
      sortValue: (r) => r.status,
      render: (r) => <StatusBadge value={r.status} />,
    },
    {
      key: "action",
      header: "Action",
      render: (r) => (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            navigate(`/incidents?selected=${r.id}`);
          }}
          className="text-xs font-semibold text-sentinel-blue hover:underline"
        >
          View
        </button>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Public Safety Operations"
        breadcrumbs={["Command Portal", "Overview"]}
        actions={
          <>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 tabular-nums">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              Updated {lastSynced ? lastSynced.slice(0, 5) : "—"}
            </span>
            <button
              type="button"
              onClick={loadAll}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5 stroke-[1.5]" />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => navigate("/video-surveillance")}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#3E63DD] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#3355C4]"
            >
              <Upload className="h-3.5 w-3.5 stroke-[1.5]" />
              Upload Video
            </button>
          </>
        }
      />

      {loading && <LoadingSkeleton rows={6} label="Synchronizing command telemetry..." />}
      {!loading && error && <ErrorState message={error} onRetry={loadAll} />}

      {!loading && !error && (
        <div className="space-y-5">
          {/* 6 Top Metric Cards */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            <MetricCard
              label="Cameras"
              value={visibleCameras.length}
              subtext={`${visibleCameras.filter((c) => c.status === "online").length} online`}
              icon={Cctv}
            />
            <MetricCard
              label="Videos Processed"
              value={
                demoMode
                  ? visibleVideos.filter((v) => v.status === "completed").length
                  : overview?.total_processed_videos ?? 0
              }
              subtext={`${visibleVideos.length} total`}
              icon={Film}
            />
            <MetricCard
              label="Incidents"
              value={visibleIncidents.length}
              subtext={visibleIncidents.length > 0 ? `${resolvedIncidentsCount} resolved` : "—"}
              tooltip="Observable rule-triggered detections"
              icon={AlertTriangle}
            />
            <MetricCard
              label="Active Alerts"
              value={activeAlerts.length}
              subtext={criticalIncidents.length > 0 ? `${criticalIncidents.length} critical` : "No critical"}
              icon={Siren}
              tone={criticalIncidents.length > 0 ? "critical" : activeAlerts.length > 0 ? "warning" : "default"}
            />
            <MetricCard
              label="Zones"
              value={activeZones.length}
              subtext={`${restrictedZonesCount} restricted`}
              icon={Radar}
            />
            <MetricCard
              label="Resolved"
              value={resolvedIncidentsCount}
              subtext={`${verifiedOrDismissedCount} reviewed`}
              icon={ShieldCheck}
            />
          </div>

          {/* Prominent Central Monitoring Section */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Left Side: Interactive Geospatial Operations Map */}
            <div className="lg:col-span-6">
              <GeospatialOperationsMapCard
                cameras={visibleCameras}
                zones={visibleZones}
                incidents={visibleIncidents}
              />
            </div>

            {/* Right Side: Priority Incident Queue */}
            <div className="lg:col-span-6">
              <PriorityIncidentQueueCard
                incidents={visibleIncidents}
                onInspect={(item) => navigate(`/incidents?selected=${item.id}`)}
              />
            </div>
          </div>

          {/* Crowd Intelligence Dual Panel (People Count + Crowd Density Heatmap) */}
          <CrowdIntelligenceDashboardCard
            crowd={crowd}
            heatmap={latestHeatmap}
            crowdThreshold={crowdThreshold}
            demoMode={demoMode}
          />

          {/* Lower Charts Row */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <ChartPanel
              title="Incident Trend"
              tooltip="Incidents over time filtered by date and severity"
              className="lg:col-span-6"
              actions={
                <div className="flex gap-1.5">
                  <input
                    type="date"
                    value={trendDate}
                    onChange={(e) => setTrendDate(e.target.value)}
                    className="rounded-lg border border-slate-200 px-2 py-1 text-xs text-slate-600"
                    aria-label="Filter trend by date"
                  />
                  <select
                    value={trendSeverity}
                    onChange={(e) => setTrendSeverity(e.target.value)}
                    className="rounded-lg border border-slate-200 px-2 py-1 text-xs text-slate-600"
                    aria-label="Filter trend by severity"
                  >
                    <option value="">All severities</option>
                    <option value="critical">Critical</option>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                </div>
              }
            >
              <div className="h-52 w-full">
                {trendSeries.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={trendSeries}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                      <XAxis dataKey="time" tick={{ fontSize: 11, fill: "#64748B" }} axisLine={false} tickLine={false} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#64748B" }} axisLine={false} tickLine={false} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "#0F172A",
                          border: "none",
                          borderRadius: "8px",
                          color: "#F8FAFC",
                          fontSize: "12px",
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="count"
                        stroke="#3E63DD"
                        strokeWidth={1.5}
                        fill="#3E63DD"
                        fillOpacity={0.14}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                ) : (
                  <EmptyState
                    title="No Trend Data"
                    description="No incidents match the selected trend filters."
                  />
                )}
              </div>
            </ChartPanel>

            <ChartPanel
              title="Incident Distribution"
              tooltip="Breakdown across crowd threshold, restricted-zone, and other events"
              className="lg:col-span-6"
            >
              <div className="h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={distributionData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: "#64748B" }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#64748B" }} axisLine={false} tickLine={false} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "#0F172A",
                        border: "none",
                        borderRadius: "8px",
                        color: "#F8FAFC",
                        fontSize: "12px",
                      }}
                    />
                    <Bar dataKey="count" radius={[4, 4, 0, 0]}>
                      {distributionData.map((entry) => (
                        <Cell
                          key={entry.name}
                          fill={
                            entry.name === "Restricted Zone" && entry.count > 0
                              ? SEVERITY_FILL.critical
                              : "#3E63DD"
                          }
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </ChartPanel>
          </div>

          {/* Recent Incident Table */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-sm font-medium text-[#0B223E]">Recent Incidents</h2>
              <button
                type="button"
                onClick={() => navigate("/incidents")}
                className="text-xs font-medium text-[#3E63DD] hover:underline"
              >
                View all →
              </button>
            </div>
            <DataTable
              rows={visibleIncidents}
              columns={incidentColumns}
              rowKey={(r) => r.id}
              onRowClick={(r) => navigate(`/incidents?selected=${r.id}`)}
              pageSize={6}
              emptyMessage="No incidents recorded in current view mode."
            />
          </div>
        </div>
      )}
    </div>
  );
};
