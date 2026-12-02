import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { EmptyState } from "../components/EmptyState";
import { ErrorState } from "../components/ErrorState";
import { FilterBar } from "../components/FilterBar";
import { IncidentDetailPanel } from "../components/IncidentDetailPanel";
import { LoadingSkeleton } from "../components/LoadingSkeleton";
import { PageHeader } from "../components/PageHeader";
import { TimelineEvent } from "../components/TimelineEvent";
import { useDemoMode } from "../contexts/DemoModeContext";
import { extractApiError, sentinelApi } from "../services/api";
import type { Camera, Incident, TimelineItem, TimelineResponse } from "../types";

export const IncidentTimelinePage: React.FC = () => {
  const navigate = useNavigate();
  const { demoMode } = useDemoMode();

  const [timeline, setTimeline] = useState<TimelineResponse | null>(null);
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [allIncidents, setAllIncidents] = useState<Incident[]>([]);
  const [selectedIncident, setSelectedIncident] = useState<Incident | null>(null);

  const [cameraFilter, setCameraFilter] = useState("");
  const [severityFilter, setSeverityFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [dateFilter, setDateFilter] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadTimeline = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [tlRes, camRes, incRes] = await Promise.all([
        sentinelApi.getIncidentTimeline({
          camera_id: cameraFilter ? Number(cameraFilter) : undefined,
          severity: severityFilter || undefined,
          category: categoryFilter || undefined,
          date_from: dateFilter ? `${dateFilter}T00:00:00Z` : undefined,
          date_to: dateFilter ? `${dateFilter}T23:59:59Z` : undefined,
          search: search.trim() || undefined,
          page,
          page_size: 10,
        }),
        sentinelApi.listCameras(),
        sentinelApi.listIncidents({ limit: 200 }),
      ]);
      setTimeline(tlRes);
      setCameras(camRes);
      setAllIncidents(incRes);
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setLoading(false);
    }
  }, [cameraFilter, severityFilter, categoryFilter, dateFilter, search, page]);

  useEffect(() => {
    loadTimeline();
  }, [loadTimeline]);

  const visibleItems = useMemo(() => {
    if (!timeline) return [];
    return demoMode ? timeline.items : timeline.items.filter((i) => !i.is_demo_data);
  }, [timeline, demoMode]);

  const handleSelectTimelineItem = (item: TimelineItem) => {
    const full = allIncidents.find((i) => i.id === item.id) ?? null;
    setSelectedIncident(full);
  };

  const handleJumpToVideo = (item: TimelineItem) => {
    if (!item.video_id) return;
    navigate(
      `/video-surveillance?video=${item.video_id}${
        item.video_seek_timestamp_sec != null ? `&t=${item.video_seek_timestamp_sec}` : ""
      }`
    );
  };

  const totalPages = timeline ? Math.max(1, Math.ceil(timeline.total / timeline.page_size)) : 1;

  return (
    <div>
      <PageHeader
        title="Chronological Incident Investigation Timeline"
        subtitle="Sequential timeline of backend-recorded incidents with direct evidence inspection and video timestamp seeking."
        breadcrumbs={["Command Portal", "Incident Timeline"]}
        actions={
          <button
            type="button"
            onClick={loadTimeline}
            className="inline-flex items-center gap-1.5 rounded border border-sentinel-border bg-white px-3 py-1.5 text-xs font-medium text-sentinel-text hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh Timeline
          </button>
        }
      />

      <FilterBar
        search={search}
        onSearchChange={(v) => {
          setSearch(v);
          setPage(1);
        }}
        searchPlaceholder="Search incident ID or title..."
        onReset={() => {
          setCameraFilter("");
          setSeverityFilter("");
          setCategoryFilter("");
          setDateFilter("");
          setSearch("");
          setPage(1);
        }}
      >
        <input
          type="date"
          value={dateFilter}
          onChange={(e) => {
            setDateFilter(e.target.value);
            setPage(1);
          }}
          className="rounded border border-sentinel-border px-2 py-1.5 text-xs"
          aria-label="Filter by date"
        />
        <select
          value={cameraFilter}
          onChange={(e) => {
            setCameraFilter(e.target.value);
            setPage(1);
          }}
          className="rounded border border-sentinel-border px-2 py-1.5 text-xs"
        >
          <option value="">All Cameras</option>
          {cameras.map((c) => (
            <option key={c.id} value={c.id}>
              {c.code}
            </option>
          ))}
        </select>
        <select
          value={severityFilter}
          onChange={(e) => {
            setSeverityFilter(e.target.value);
            setPage(1);
          }}
          className="rounded border border-sentinel-border px-2 py-1.5 text-xs"
        >
          <option value="">All Severities</option>
          <option value="critical">Critical</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
        <select
          value={categoryFilter}
          onChange={(e) => {
            setCategoryFilter(e.target.value);
            setPage(1);
          }}
          className="rounded border border-sentinel-border px-2 py-1.5 text-xs"
        >
          <option value="">All Categories</option>
          <option value="CROWD_THRESHOLD_EXCEEDED">Crowd Threshold Exceeded</option>
          <option value="RESTRICTED_ZONE_ENTRY">Restricted Zone Entry</option>
          <option value="HIGH_CROWD_DENSITY">High Crowd Density</option>
          <option value="crowd_threshold">Crowd Threshold (Demo)</option>
          <option value="restricted_zone">Restricted Zone (Demo)</option>
        </select>
      </FilterBar>

      {loading && <LoadingSkeleton rows={5} />}
      {!loading && error && <ErrorState message={error} onRetry={loadTimeline} />}

      {!loading && !error && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          <div className="space-y-4 xl:col-span-7">
            <div className="rounded border border-sentinel-border bg-sentinel-bg p-4">
              {visibleItems.length === 0 ? (
                <EmptyState
                  title="No Timeline Events"
                  description="No incidents match the selected chronological filters."
                />
              ) : (
                <ol className="relative space-y-4 border-l-2 border-sentinel-border pl-5">
                  {visibleItems.map((item) => {
                    const cam = cameras.find((c) => c.id === item.camera_id);
                    return (
                      <TimelineEvent
                        key={item.id}
                        item={item}
                        cameraLabel={cam ? `${cam.code} (${cam.name})` : undefined}
                        onSelect={handleSelectTimelineItem}
                        onJumpToVideo={handleJumpToVideo}
                      />
                    );
                  })}
                </ol>
              )}
            </div>

            {timeline && timeline.total > timeline.page_size && (
              <div className="flex items-center justify-between rounded border border-sentinel-border bg-white px-4 py-2 text-xs">
                <span className="text-sentinel-muted">
                  Page {timeline.page} of {totalPages} ({timeline.total} total)
                </span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 rounded border border-sentinel-border px-2.5 py-1 disabled:opacity-40"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => p + 1)}
                    className="inline-flex items-center gap-1 rounded border border-sentinel-border px-2.5 py-1 disabled:opacity-40"
                  >
                    Next
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="xl:col-span-5">
            <IncidentDetailPanel
              incident={selectedIncident}
              cameras={cameras}
              onUpdated={(upd) => {
                setSelectedIncident(upd);
                loadTimeline();
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
};
