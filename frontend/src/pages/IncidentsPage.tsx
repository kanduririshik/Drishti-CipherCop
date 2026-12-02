import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { DataTable, type ColumnDef } from "../components/DataTable";
import { DemoDataBadge } from "../components/DemoDataBadge";
import { ErrorState } from "../components/ErrorState";
import { FilterBar } from "../components/FilterBar";
import { IncidentDetailPanel } from "../components/IncidentDetailPanel";
import { LoadingSkeleton } from "../components/LoadingSkeleton";
import { PageHeader } from "../components/PageHeader";
import { SeverityBadge } from "../components/SeverityBadge";
import { StatusBadge } from "../components/StatusBadge";
import { useDemoMode } from "../contexts/DemoModeContext";
import { extractApiError, sentinelApi } from "../services/api";
import type { Camera, Incident } from "../types";
import { formatDateTime, labelize } from "../utils/formatters";

export const IncidentsPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const { demoMode } = useDemoMode();

  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [selected, setSelected] = useState<Incident | null>(null);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [severityFilter, setSeverityFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [cameraFilter, setCameraFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [incRes, camRes] = await Promise.all([
        sentinelApi.listIncidents({
          status: statusFilter || undefined,
          priority: severityFilter || undefined,
          category: categoryFilter || undefined,
          camera_id: cameraFilter ? Number(cameraFilter) : undefined,
          date_from: dateFrom ? `${dateFrom}T00:00:00Z` : undefined,
          date_to: dateTo ? `${dateTo}T23:59:59Z` : undefined,
          search: search.trim() || undefined,
          limit: 200,
        }),
        sentinelApi.listCameras(),
      ]);
      setIncidents(incRes);
      setCameras(camRes);

      const paramId = Number(searchParams.get("selected"));
      setSelected((prev) => {
        if (paramId) return incRes.find((i) => i.id === paramId) ?? incRes[0] ?? null;
        if (prev) return incRes.find((i) => i.id === prev.id) ?? incRes[0] ?? null;
        return incRes[0] ?? null;
      });
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setLoading(false);
    }
  }, [statusFilter, severityFilter, categoryFilter, cameraFilter, dateFrom, dateTo, search, searchParams]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const visibleIncidents = useMemo(
    () => (demoMode ? incidents : incidents.filter((i) => !i.is_demo_data)),
    [incidents, demoMode]
  );

  const columns: ColumnDef<Incident>[] = [
    {
      key: "code",
      header: "Incident ID",
      sortValue: (r) => r.incident_code,
      render: (r) => (
        <div>
          <span className="font-mono font-semibold text-sentinel-navy">{r.incident_code}</span>
          {r.is_demo_data && (
            <div className="mt-0.5">
              <DemoDataBadge />
            </div>
          )}
        </div>
      ),
    },
    {
      key: "category",
      header: "Category",
      sortValue: (r) => r.category,
      render: (r) => (
        <div>
          <p className="font-medium text-sentinel-text">{labelize(r.category)}</p>
          <p className="max-w-[200px] truncate text-[11px] text-sentinel-muted">{r.title}</p>
        </div>
      ),
    },
    {
      key: "severity",
      header: "Severity",
      sortValue: (r) => r.priority_score,
      render: (r) => <SeverityBadge severity={r.priority} />,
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
      key: "timestamp",
      header: "Timestamp",
      sortValue: (r) => r.detected_at,
      render: (r) => (
        <span className="font-mono text-[11px] text-sentinel-muted">
          {formatDateTime(r.detected_at)}
        </span>
      ),
    },
    {
      key: "rule",
      header: "Rule Triggered",
      render: (r) => (
        <span className="font-mono text-[11px] text-sentinel-navy">
          {r.rule_triggered || "—"}
        </span>
      ),
    },
    {
      key: "status",
      header: "Review Status",
      sortValue: (r) => r.status,
      render: (r) => <StatusBadge value={r.status} />,
    },
  ];

  return (
    <div>
      <PageHeader
        title="Incident Management & Evidence Review"
        subtitle="AI identifies observable conditions. Human operators review captured evidence and log accountable decisions."
        breadcrumbs={["Command Portal", "Incident Management"]}
      />

      <FilterBar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search incident ID, title, or condition..."
        onReset={() => {
          setSearch("");
          setStatusFilter("");
          setSeverityFilter("");
          setCategoryFilter("");
          setCameraFilter("");
          setDateFrom("");
          setDateTo("");
        }}
      >
        <input
          type="date"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          className="rounded border border-sentinel-border px-2 py-1.5 text-xs"
          aria-label="Date from"
        />
        <input
          type="date"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          className="rounded border border-sentinel-border px-2 py-1.5 text-xs"
          aria-label="Date to"
        />
        <select
          value={severityFilter}
          onChange={(e) => setSeverityFilter(e.target.value)}
          className="rounded border border-sentinel-border px-2 py-1.5 text-xs"
          aria-label="Filter by severity"
        >
          <option value="">All Severities</option>
          <option value="critical">Critical</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded border border-sentinel-border px-2 py-1.5 text-xs"
          aria-label="Filter by category"
        >
          <option value="">All Event Types</option>
          <option value="CROWD_THRESHOLD_EXCEEDED">Crowd Threshold Exceeded</option>
          <option value="RESTRICTED_ZONE_ENTRY">Restricted Zone Entry</option>
          <option value="HIGH_CROWD_DENSITY">High Crowd Density</option>
          <option value="crowd_threshold">Crowd Threshold (Demo)</option>
          <option value="restricted_zone">Restricted Zone (Demo)</option>
        </select>
        <select
          value={cameraFilter}
          onChange={(e) => setCameraFilter(e.target.value)}
          className="rounded border border-sentinel-border px-2 py-1.5 text-xs"
          aria-label="Filter by camera"
        >
          <option value="">All Cameras</option>
          {cameras.map((c) => (
            <option key={c.id} value={c.id}>
              {c.code}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded border border-sentinel-border px-2 py-1.5 text-xs"
          aria-label="Filter by review status"
        >
          <option value="">All Review States</option>
          <option value="open">Open</option>
          <option value="under_review">Under Review</option>
          <option value="verified">Verified</option>
          <option value="resolved">Resolved</option>
          <option value="dismissed">Dismissed</option>
        </select>
      </FilterBar>

      {loading && <LoadingSkeleton rows={6} />}
      {!loading && error && <ErrorState message={error} onRetry={loadData} />}

      {!loading && !error && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          <div className="xl:col-span-7">
            <DataTable
              rows={visibleIncidents}
              columns={columns}
              rowKey={(r) => r.id}
              selectedRowId={selected?.id}
              onRowClick={(r) => setSelected(r)}
              pageSize={8}
              emptyMessage="No incidents have been generated for the selected period."
            />
          </div>
          <div className="xl:col-span-5">
            <IncidentDetailPanel
              incident={selected}
              cameras={cameras}
              onUpdated={(updated) => {
                setSelected(updated);
                loadData();
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
};
