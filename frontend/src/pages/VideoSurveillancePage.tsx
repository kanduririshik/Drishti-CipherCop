import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  Car,
  CheckCircle2,
  Cpu,
  Eye,
  Film,
  Gauge,
  Layers,
  Play,
  Route,
  Trash2,
  Users,
} from "lucide-react";
import { ConfirmationDialog } from "../components/ConfirmationDialog";
import { DataTable, type ColumnDef } from "../components/DataTable";
import { DemoDataBadge } from "../components/DemoDataBadge";
import { EmptyState } from "../components/EmptyState";
import { ErrorState } from "../components/ErrorState";
import { FilterBar } from "../components/FilterBar";
import { LoadingSkeleton } from "../components/LoadingSkeleton";
import { PageHeader } from "../components/PageHeader";
import { StatusBadge } from "../components/StatusBadge";
import { VideoPlayer } from "../components/VideoPlayer";
import { VideoUpload } from "../components/VideoUpload";
import { useDemoMode } from "../contexts/DemoModeContext";
import { useToast } from "../contexts/ToastContext";
import { useJobProgressSocket } from "../hooks/useJobProgressSocket";
import { extractApiError, sentinelApi } from "../services/api";
import type {
  Camera,
  DetectionRecord,
  Incident,
  TrackSummary,
  VideoJob,
  VideoStatusResponse,
} from "../types";
import { formatBytes, formatDateTime, formatDuration } from "../utils/formatters";

export const VideoSurveillancePage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const { demoMode } = useDemoMode();
  const { notify } = useToast();

  const [jobs, setJobs] = useState<VideoJob[]>([]);
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [selectedJob, setSelectedJob] = useState<VideoJob | null>(null);
  const [localPreviews, setLocalPreviews] = useState<Record<number, string>>({});
  const [detections, setDetections] = useState<DetectionRecord[]>([]);
  const [tracks, setTracks] = useState<TrackSummary[]>([]);
  const [associatedIncidents, setAssociatedIncidents] = useState<Incident[]>([]);
  const [jobStatusDetail, setJobStatusDetail] = useState<VideoStatusResponse | null>(null);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [showOverlay, setShowOverlay] = useState(false);
  const [showTrails, setShowTrails] = useState(true);
  const [deleteTarget, setDeleteTarget] = useState<VideoJob | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const seekParam = searchParams.get("t");
  const initialSeekSec = seekParam ? Number(seekParam) : null;

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [vidRes, camRes] = await Promise.all([
        sentinelApi.listVideoJobs(),
        sentinelApi.listCameras(),
      ]);
      setJobs(vidRes);
      setCameras(camRes);

      const paramId = Number(searchParams.get("video"));
      setSelectedJob((prev) => {
        if (paramId) {
          return vidRes.find((v) => v.id === paramId) ?? vidRes[0] ?? null;
        }
        if (prev) return vidRes.find((v) => v.id === prev.id) ?? vidRes[0] ?? null;
        return vidRes[0] ?? null;
      });
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setLoading(false);
    }
  }, [searchParams]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const loadJobDetails = useCallback(async (job: VideoJob) => {
    try {
      const [statusRes, detRes, trackRes, incRes] = await Promise.all([
        sentinelApi.getVideoStatus(job.id),
        sentinelApi.listVideoDetections(job.id, { limit: 1500 }),
        sentinelApi.getVideoTracksAndHeatmap(job.id),
        sentinelApi.listIncidents({ limit: 100 }),
      ]);
      setJobStatusDetail(statusRes);
      setDetections(detRes);
      setTracks(trackRes.tracks || []);
      setAssociatedIncidents(incRes.filter((i) => i.video_job_id === job.id));
    } catch {
      // keep existing state cleanly
    }
  }, []);

  useEffect(() => {
    if (selectedJob) {
      loadJobDetails(selectedJob);
    } else {
      setDetections([]);
      setTracks([]);
      setAssociatedIncidents([]);
      setJobStatusDetail(null);
    }
  }, [selectedJob, loadJobDetails]);

  useJobProgressSocket(selectedJob?.id ?? null, async (evt) => {
    if (evt.type === "job_completed" || evt.type === "job_failed") {
      await loadData();
      if (selectedJob) {
        try {
          const fresh = await sentinelApi.getVideoJob(selectedJob.id);
          setSelectedJob(fresh);
          await loadJobDetails(fresh);
        } catch {
          await loadJobDetails(selectedJob);
        }
      }
    } else if (evt.type === "job_progress" && selectedJob && evt.video_id === selectedJob.id) {
      setSelectedJob((prev) =>
        prev
          ? {
              ...prev,
              status: evt.status || "processing",
              progress_pct: evt.progress ?? prev.progress_pct,
              stage_label: `Frame ${evt.current_frame ?? 0}/${evt.total_frames ?? 0} (${
                evt.processing_fps ?? 0
              } FPS)`,
            }
          : prev
      );
    }
  });

  // Reliable polling while selected job is queued/processing
  useEffect(() => {
    if (!selectedJob || !["queued", "processing"].includes(selectedJob.status)) return;
    const jobId = selectedJob.id;
    const timer = setInterval(async () => {
      try {
        const st = await sentinelApi.getVideoStatus(jobId);
        setJobStatusDetail(st);
        if (st.video_status === "completed" || st.video_status === "failed") {
          const fresh = await sentinelApi.getVideoJob(jobId);
          setSelectedJob(fresh);
          await loadData();
          await loadJobDetails(fresh);
        } else {
          setSelectedJob((prev) =>
            prev && prev.id === jobId
              ? {
                  ...prev,
                  status: st.video_status,
                  progress_pct: st.progress_pct,
                  stage_label: st.stage_label,
                  processed_path: st.processed_path,
                  error_message: st.error_message,
                }
              : prev
          );
        }
      } catch {
        // ignore transient poll error
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [selectedJob?.id, selectedJob?.status, loadData, loadJobDetails]);

  const handleStartProcessing = async (job: VideoJob) => {
    try {
      await sentinelApi.startVideoProcessing(job.id);
      notify({
        type: "info",
        title: `Processing Started (${job.job_code})`,
        message: "Sentinel VisDrone YOLO11s + ByteTrack running in background.",
      });
      await loadData();
      setSelectedJob((prev) => (prev?.id === job.id ? { ...prev, status: "queued" } : prev));
    } catch (err) {
      notify({ type: "error", title: "Processing Failed", message: extractApiError(err) });
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await sentinelApi.deleteVideoJob(deleteTarget.id);
      notify({ type: "info", title: `Deleted ${deleteTarget.job_code}` });
      setDeleteTarget(null);
      await loadData();
    } catch (err) {
      notify({ type: "error", title: "Delete Failed", message: extractApiError(err) });
    }
  };

  const visibleJobs = useMemo(() => {
    return jobs.filter((j) => {
      if (!demoMode && j.is_demo_data) return false;
      if (statusFilter && j.status !== statusFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        if (
          !j.title.toLowerCase().includes(q) &&
          !j.original_filename.toLowerCase().includes(q) &&
          !j.job_code.toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [jobs, demoMode, statusFilter, search]);

  const completedCount = useMemo(
    () => visibleJobs.filter((j) => j.status === "completed").length,
    [visibleJobs]
  );

  const activeCount = useMemo(
    () => visibleJobs.filter((j) => j.status === "processing" || j.status === "queued").length,
    [visibleJobs]
  );

  const columns: ColumnDef<VideoJob>[] = [
    {
      key: "filename",
      header: "Recording",
      sortValue: (r) => r.original_filename,
      render: (r) => (
        <div>
          <div className="flex items-center gap-1.5 font-mono font-semibold text-sentinel-navy">
            <span>{r.job_code}</span>
            {r.is_demo_data && <DemoDataBadge />}
          </div>
          <p className="font-medium text-sentinel-text">{r.title}</p>
          <p className="text-[11px] text-sentinel-muted">
            {r.original_filename} · {formatBytes(r.file_size_bytes)}
          </p>
        </div>
      ),
    },
    {
      key: "metadata",
      header: "Duration / Resolution",
      render: (r) => (
        <div className="font-mono text-[11px]">
          <p>{formatDuration(r.duration_sec)}</p>
          <p className="text-sentinel-muted">
            {r.width && r.height ? `${r.width}×${r.height}` : "—"} @ {r.fps ?? "—"}fps
          </p>
        </div>
      ),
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
      key: "uploaded",
      header: "Upload Date",
      sortValue: (r) => r.created_at,
      render: (r) => (
        <span className="text-[11px] text-sentinel-muted">{formatDateTime(r.created_at)}</span>
      ),
    },
    {
      key: "status",
      header: "Status",
      sortValue: (r) => r.status,
      render: (r) => (
        <div>
          <StatusBadge value={r.status} />
          {(r.status === "processing" || r.status === "queued") && (
            <p className="mt-1 font-mono text-[10px] text-sentinel-blue">{r.progress_pct}%</p>
          )}
        </div>
      ),
    },
    {
      key: "actions",
      header: "Actions",
      render: (r) => (
        <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
          {!r.is_demo_data && (
            <button
              type="button"
              disabled={r.status === "processing" || r.status === "queued"}
              onClick={() => handleStartProcessing(r)}
              className="inline-flex items-center gap-1 rounded-lg bg-[#0B223E] px-2.5 py-1.5 text-[11px] font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 disabled:opacity-40"
              title="Run Sentinel VisDrone YOLO11s + ByteTrack analysis"
            >
              <Play className="h-3 w-3" />
              {r.status === "completed" ? "REPROCESS" : "PROCESS VIDEO"}
            </button>
          )}
          <button
            type="button"
            onClick={() => setDeleteTarget(r)}
            className="rounded-lg border border-slate-200 p-1.5 text-sentinel-critical transition-colors hover:bg-red-50"
            title="Delete recording"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      ),
    },
  ];

  const parsedSummary = useMemo(() => {
    if (!selectedJob?.detections_summary) return null;
    try {
      return JSON.parse(selectedJob.detections_summary);
    } catch {
      return null;
    }
  }, [selectedJob]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Video Surveillance & AI Analysis"
        breadcrumbs={["Command Portal", "Video Surveillance"]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-2 rounded-xl border border-slate-200/90 bg-white px-3 py-1.5 text-xs font-semibold text-[#0B223E] shadow-sm">
              <Film className="h-3.5 w-3.5 text-blue-600" />
              <span>{visibleJobs.length} Recordings</span>
            </div>
            <div className="inline-flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/80 px-3 py-1.5 text-xs font-semibold text-emerald-800 shadow-sm">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
              <span>{completedCount} Analyzed</span>
            </div>
            {activeCount > 0 && (
              <div className="inline-flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800 shadow-sm">
                <Activity className="h-3.5 w-3.5 animate-pulse text-blue-600" />
                <span>{activeCount} Processing</span>
              </div>
            )}
          </div>
        }
      />

      {/* Top Upload & Queue Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Upload Column */}
        <div className="lg:col-span-4">
          <VideoUpload
            cameras={cameras}
            onUploaded={(job, localUrl) => {
              setLocalPreviews((prev) => ({ ...prev, [job.id]: localUrl }));
              setSelectedJob(job);
              loadData();
            }}
          />
        </div>

        {/* Video Queue & Filter Column */}
        <div className="lg:col-span-8">
          <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_10px_32px_rgba(11,34,62,0.06)]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-5 py-3.5">
              <div className="flex items-center gap-2">
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#0B223E]/10 text-[#0B223E]">
                  <Layers className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-[#0B223E]">
                    Surveillance Recording Queue
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Select any recording below to inspect dual comparison streams
                  </p>
                </div>
              </div>
              <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 font-mono text-[11px] font-semibold text-slate-600">
                {visibleJobs.length} item{visibleJobs.length === 1 ? "" : "s"}
              </span>
            </div>

            <div className="space-y-4 p-4 sm:p-5">
              <FilterBar
                search={search}
                onSearchChange={setSearch}
                searchPlaceholder="Search by job code, title, or filename..."
                onReset={() => {
                  setSearch("");
                  setStatusFilter("");
                }}
              >
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 focus:border-green-600 focus:outline-none"
                  aria-label="Filter by processing status"
                >
                  <option value="">All Statuses</option>
                  <option value="uploaded">Uploaded</option>
                  <option value="queued">Queued</option>
                  <option value="processing">Processing</option>
                  <option value="completed">Completed</option>
                  <option value="failed">Failed</option>
                </select>
              </FilterBar>

              {loading && <LoadingSkeleton rows={5} />}
              {!loading && error && <ErrorState message={error} onRetry={loadData} />}
              {!loading && !error && (
                <DataTable
                  rows={visibleJobs}
                  columns={columns}
                  rowKey={(r) => r.id}
                  selectedRowId={selectedJob?.id}
                  onRowClick={(r) => setSelectedJob(r)}
                  pageSize={5}
                  emptyMessage="Upload an authorized surveillance recording to begin video analysis."
                />
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Premium Video Detail & Dual Comparison Studio */}
      {selectedJob && (
        <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_14px_40px_rgba(11,34,62,0.08)]">
          {/* Executive Header Strip */}
          <div className="flex flex-wrap items-center justify-between gap-4 bg-gradient-to-r from-[#091D36] via-[#0F2C52] to-[#14396B] px-6 py-4 text-white">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-md bg-white/15 px-2.5 py-0.5 font-mono text-xs font-bold tracking-wider text-amber-300 ring-1 ring-white/15">
                  {selectedJob.job_code}
                </span>
                <StatusBadge value={selectedJob.status} />
                {selectedJob.status === "completed" && !selectedJob.is_demo_data && (
                  <span className="rounded-full border border-emerald-400/40 bg-emerald-500/20 px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-emerald-200">
                    ACTUAL MODEL INFERENCE
                  </span>
                )}
                {selectedJob.is_demo_data && <DemoDataBadge />}
              </div>
              <h2 className="mt-1.5 text-base font-bold tracking-tight text-white">
                {selectedJob.title}
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-white/15 bg-white/10 px-3 py-1.5 font-medium text-blue-100 transition-colors hover:bg-white/15">
                <input
                  type="checkbox"
                  checked={showOverlay}
                  onChange={(e) => setShowOverlay(e.target.checked)}
                  className="h-3.5 w-3.5 accent-amber-400"
                />
                <Eye className="h-3.5 w-3.5 text-amber-300" />
                <span>Detection Boxes ({detections.length})</span>
              </label>

              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-white/15 bg-white/10 px-3 py-1.5 font-medium text-blue-100 transition-colors hover:bg-white/15">
                <input
                  type="checkbox"
                  checked={showTrails}
                  onChange={(e) => setShowTrails(e.target.checked)}
                  className="h-3.5 w-3.5 accent-amber-400"
                />
                <Route className="h-3.5 w-3.5 text-sky-300" />
                <span>Movement Trails ({tracks.length})</span>
              </label>

              {!selectedJob.is_demo_data && selectedJob.status !== "processing" && (
                <button
                  type="button"
                  onClick={() => handleStartProcessing(selectedJob)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-400 to-amber-500 px-3.5 py-2 text-xs font-bold text-[#091D36] shadow-md transition-all hover:brightness-105 active:scale-[0.98]"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  {selectedJob.status === "completed"
                    ? "RE-RUN SENTINEL YOLO11S + BYTETRACK"
                    : "PROCESS VIDEO"}
                </button>
              )}
            </div>
          </div>

          <div className="space-y-5 p-5 sm:p-6">
            {/* Live Processing Bar */}
            {(selectedJob.status === "processing" || selectedJob.status === "queued") && (
              <div className="rounded-xl border border-blue-200 bg-gradient-to-r from-blue-50 to-indigo-50/70 p-4 text-xs shadow-sm">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 font-semibold text-[#0B223E]">
                  <span className="inline-flex items-center gap-2">
                    <Cpu className="h-4 w-4 animate-spin text-blue-600" />
                    {selectedJob.status.toUpperCase()} — {selectedJob.stage_label}
                  </span>
                  <span className="rounded-md bg-white px-2.5 py-0.5 font-mono text-[11px] font-bold text-blue-700 shadow-sm">
                    {selectedJob.progress_pct}% · Frames:{" "}
                    {jobStatusDetail?.latest_processing_job?.processed_frames ?? 0}/
                    {jobStatusDetail?.latest_processing_job?.total_frames ??
                      selectedJob.frame_count ??
                      0}{" "}
                    · {jobStatusDetail?.latest_processing_job?.processing_fps ?? 0} FPS
                  </span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-white shadow-inner">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-blue-600 to-indigo-600 transition-all duration-300"
                    style={{ width: `${selectedJob.progress_pct}%` }}
                  />
                </div>
              </div>
            )}

            {selectedJob.error_message && <ErrorState message={selectedJob.error_message} />}

            {/* Dual Comparison Players */}
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <div className="space-y-2.5 rounded-2xl border border-slate-200/90 bg-slate-50/80 p-4 shadow-sm">
                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <span className="rounded-md bg-slate-200/80 px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-slate-700">
                      RAW FEED
                    </span>
                    <span className="font-semibold text-[#0B223E]">
                      Original Uploaded Recording
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-slate-500">
                    {selectedJob.width && selectedJob.height
                      ? `${selectedJob.width}×${selectedJob.height}`
                      : "Source"}
                  </span>
                </div>
                {!selectedJob.is_demo_data ? (
                  <VideoPlayer
                    src={
                      localPreviews[selectedJob.id] ||
                      sentinelApi.getOriginalVideoUrl(selectedJob.id)
                    }
                    title={`ORIGINAL: ${selectedJob.original_filename}`}
                    seekTimestampSec={initialSeekSec}
                    detections={detections}
                    tracks={tracks}
                    sourceWidth={selectedJob.width}
                    sourceHeight={selectedJob.height}
                    showDetectionOverlay={showOverlay}
                    showTrails={showTrails}
                  />
                ) : (
                  <div className="flex h-48 flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white p-4 text-center text-xs text-slate-500">
                    <p className="font-semibold text-[#0B223E]">{selectedJob.original_filename}</p>
                    <p className="mt-1">
                      DEMO DATA metadata reference record ({selectedJob.width ?? "—"}×
                      {selectedJob.height ?? "—"} @ {selectedJob.fps ?? "—"} FPS). Upload a real
                      video to stream and process.
                    </p>
                  </div>
                )}
              </div>

              <div className="space-y-2.5 rounded-2xl border border-blue-200/80 bg-gradient-to-b from-blue-50/40 to-slate-50/80 p-4 shadow-sm">
                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <span className="rounded-md bg-blue-600 px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-white">
                      AI ANNOTATED
                    </span>
                    <span className="font-semibold text-[#0B223E]">
                      Processed Output (Sentinel YOLO11s + ByteTrack)
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-blue-700">Annotated Stream</span>
                </div>
                {selectedJob.processed_path && !selectedJob.is_demo_data ? (
                  <VideoPlayer
                    src={sentinelApi.getProcessedVideoUrl(selectedJob.id)}
                    title={`PROCESSED: ${selectedJob.job_code}`}
                    badgeText="ACTUAL MODEL INFERENCE"
                    seekTimestampSec={initialSeekSec}
                    detections={detections}
                    tracks={tracks}
                    sourceWidth={selectedJob.width}
                    sourceHeight={selectedJob.height}
                    showDetectionOverlay={showOverlay}
                    showTrails={showTrails}
                  />
                ) : (
                  <EmptyState
                    title="Processed Video Not Yet Generated"
                    description={
                      selectedJob.is_demo_data
                        ? "DEMO DATA metadata record has no processed WebM/MP4 on disk."
                        : "Click 'PROCESS VIDEO' to run Sentinel VisDrone YOLO11s + ByteTrack and generate the annotated recording."
                    }
                  />
                )}
              </div>
            </div>

            {/* Sleek Legend Bar */}
            <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-slate-200/80 bg-slate-50/90 px-4 py-2.5 text-[11px] text-slate-600">
              <span className="mr-1 font-semibold uppercase tracking-wider text-[#0B223E]">
                Tracking Legend:
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 font-medium">
                <span className="h-2 w-2 rounded-full bg-[#1E5AA8]" /> People
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 font-medium">
                <span className="h-2 w-2 rounded-full bg-[#16845B]" /> Cars
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 font-medium">
                <span className="h-2 w-2 rounded-full bg-[#D99A23]" /> Buses
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 font-medium">
                <span className="h-2 w-2 rounded-full bg-[#C83D45]" /> Trucks
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 font-medium">
                <span className="h-2 w-2 rounded-full bg-[#0F766E]" /> Bikes
              </span>
              <span className="ml-auto font-mono font-semibold text-[#0B223E]">
                #ID = ByteTrack Persistent ID · Dashed = Trail
              </span>
            </div>

            {/* Premium KPI Telemetry Cards */}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
              <div className="rounded-xl border border-slate-200/90 border-t-4 border-t-blue-600 bg-white p-4 shadow-sm">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Total People Tracked
                  </p>
                  <Users className="h-4 w-4 text-blue-600" />
                </div>
                <p className="mt-2 font-mono text-3xl font-extrabold text-[#0B223E]">
                  {parsedSummary?.unique_tracked_objects?.person ??
                    tracks.filter((t) => t.object_class === "person").length}
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  Peak in frame: {parsedSummary?.peak_people_in_frame ?? 0} · Frame detections:{" "}
                  {parsedSummary?.detections_by_class?.person ??
                    detections.filter((d) => d.object_class === "person").length}
                </p>
              </div>

              <div className="rounded-xl border border-slate-200/90 border-t-4 border-t-emerald-600 bg-white p-4 shadow-sm">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Vehicle Breakdown
                  </p>
                  <Car className="h-4 w-4 text-emerald-600" />
                </div>
                <p className="mt-2 font-mono text-3xl font-extrabold text-[#0B223E]">
                  {(["car", "bus", "truck", "bicycle", "motorcycle"] as const).reduce(
                    (acc, cls) => acc + (parsedSummary?.unique_tracked_objects?.[cls] ?? 0),
                    0
                  )}{" "}
                  <span className="text-xs font-semibold text-slate-500">tracked</span>
                </p>
                <p className="mt-1 truncate text-[11px] text-slate-500">
                  {parsedSummary?.unique_tracked_objects
                    ? Object.entries(parsedSummary.unique_tracked_objects)
                        .map(([k, v]) => `${k}: ${v}`)
                        .join(" · ") || "No tracked classes yet"
                    : "Awaiting analysis"}
                </p>
              </div>

              <div className="rounded-xl border border-slate-200/90 border-t-4 border-t-indigo-600 bg-white p-4 shadow-sm">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Inference Throughput
                  </p>
                  <Gauge className="h-4 w-4 text-indigo-600" />
                </div>
                <p className="mt-2 font-mono text-3xl font-extrabold text-[#0B223E]">
                  {jobStatusDetail?.latest_processing_job?.processing_fps ?? 0}{" "}
                  <span className="text-xs font-semibold text-slate-500">FPS</span>
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  Avg {jobStatusDetail?.latest_processing_job?.avg_frame_time_ms ?? 0} ms/frame ·{" "}
                  {jobStatusDetail?.latest_processing_job?.detection_count ?? detections.length}{" "}
                  detections
                </p>
              </div>

              <div className="rounded-xl border border-slate-200/90 border-t-4 border-t-amber-500 bg-white p-4 shadow-sm">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Associated Incidents
                  </p>
                  <AlertTriangle className="h-4 w-4 text-amber-500" />
                </div>
                <p className="mt-2 font-mono text-3xl font-extrabold text-[#0B223E]">
                  {associatedIncidents.length}
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  Generated from configured alert rules
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmationDialog
        open={deleteTarget !== null}
        title="Delete Surveillance Recording"
        message={`Remove ${deleteTarget?.job_code} (${deleteTarget?.original_filename}) and its processed output from storage? Existing incidents remain in the audit log.`}
        confirmLabel="Delete Video"
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
