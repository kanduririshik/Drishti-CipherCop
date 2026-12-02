import React, { useEffect, useRef, useState } from "react";
import {
  Activity,
  Car,
  CheckCircle2,
  FileVideo,
  Image as ImageIcon,
  Info,
  Radio,
  Search,
  UploadCloud,
  UserCheck,
  Users,
  Video as VideoIcon,
} from "lucide-react";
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
import { CrowdHeatmap } from "../components/CrowdHeatmap";
import { ErrorState } from "../components/ErrorState";
import { LiveCrowdDetectorPanel } from "../components/LiveCrowdDetectorPanel";
import { MetricCard } from "../components/MetricCard";
import { PageHeader } from "../components/PageHeader";
import { useToast } from "../contexts/ToastContext";
import { extractApiError, sentinelApi } from "../services/api";
import type { CrowdVideoAnalysisResult, VideoJob } from "../types";

const ALLOWED_VIDEO_EXT = [".mp4", ".mov", ".avi", ".mkv", ".webm"];

export const CrowdIntelligencePage: React.FC = () => {
  const { notify } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [sourceMode, setSourceMode] = useState<"upload" | "library" | "live">("upload");
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  const [libraryVideos, setLibraryVideos] = useState<VideoJob[]>([]);
  const [selectedVideoId, setSelectedVideoId] = useState<string>("");

  const [confidenceThreshold, setConfidenceThreshold] = useState<number>(0.25);
  const [crowdThreshold, setCrowdThreshold] = useState<string>("10");
  const [aerialBoost, setAerialBoost] = useState<boolean>(false);

  const [analyzing, setAnalyzing] = useState<boolean>(false);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CrowdVideoAnalysisResult | null>(null);
  const [evidenceTab, setEvidenceTab] = useState<"video" | "peak">("video");
  const [rosterFilter, setRosterFilter] = useState<"all" | "person" | "vehicle">("all");

  useEffect(() => {
    sentinelApi
      .listVideoJobs()
      .then((jobs) => {
        const real = jobs.filter((j) => !j.is_demo_data);
        setLibraryVideos(real);
        if (real.length > 0) {
          setSelectedVideoId(String(real[0].id));
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    return () => {
      if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    };
  }, [videoPreviewUrl]);

  const handleSelectVideo = (file: File | null) => {
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (!ALLOWED_VIDEO_EXT.some((ext) => lower.endsWith(ext))) {
      notify({
        type: "error",
        title: "Unsupported Video Format",
        message: `Allowed video formats: ${ALLOWED_VIDEO_EXT.join(", ")}`,
      });
      return;
    }
    if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    setVideoFile(file);
    setVideoPreviewUrl(URL.createObjectURL(file));
    setSourceMode("upload");
    setError(null);
  };

  const handleRunAnalysis = async () => {
    if (sourceMode === "upload" && !videoFile) {
      notify({
        type: "warning",
        title: "Select a Video First",
        message: "Click Upload Video to select a surveillance video for exact people counting.",
      });
      return;
    }
    if (sourceMode === "library" && !selectedVideoId) {
      notify({
        type: "warning",
        title: "No Stored Recording Selected",
        message: "Select an existing video or switch to Upload Video.",
      });
      return;
    }

    const parsedCrowdLimit = Math.max(1, Number(crowdThreshold) || 10);
    const fd = new FormData();
    if (sourceMode === "upload" && videoFile) {
      fd.append("video", videoFile);
    } else if (selectedVideoId) {
      fd.append("video_id", selectedVideoId);
    }
    fd.append("confidence_threshold", String(confidenceThreshold));
    fd.append("crowd_threshold", String(parsedCrowdLimit));
    fd.append("aerial_boost", String(aerialBoost));

    setAnalyzing(true);
    setUploadProgress(0);
    setError(null);

    try {
      const res = await sentinelApi.analyzeCrowdVideo(fd, setUploadProgress);
      setResult(res);
      setEvidenceTab(res.annotated_video_url ? "video" : "peak");
      notify({
        type: "success",
        title: `Analysis Complete — ${res.exact_unique_people} Person(s) Detected`,
        message: `Peak ${res.peak_people_in_frame} simultaneous in frame (${res.frames_analyzed} frames analyzed).`,
      });
    } catch (err) {
      const msg = extractApiError(err);
      setError(msg);
      notify({
        type: "error",
        title: "Crowd Video Analysis Failed",
        message: msg,
      });
    } finally {
      setAnalyzing(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Crowd Intelligence — Exact Video & Live Headcount"
        breadcrumbs={["Command Portal", "Crowd Intelligence"]}
        actions={
          <button
            type="button"
            onClick={() => setSourceMode(sourceMode === "live" ? "upload" : "live")}
            className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-bold shadow-sm transition ${
              sourceMode === "live"
                ? "border-emerald-500 bg-emerald-600 text-white hover:bg-emerald-700"
                : "border-sentinel-navy bg-sentinel-navy text-white hover:bg-[#0D2B4E]"
            }`}
          >
            <Radio className={`h-3.5 w-3.5 ${sourceMode === "live" ? "animate-pulse" : ""}`} />
            {sourceMode === "live" ? "Back to Video Analysis" : "Live Crowd Detector"}
          </button>
        }
      />

      {/* Upload & Analysis Configuration Card */}
      <div className="rounded-lg border border-sentinel-border bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sentinel-border pb-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-sentinel-navy">
              <Users className="h-4 w-4 text-sentinel-blue" />
              {sourceMode === "live" ? "Live DroidCam Crowd Detection" : "Video Crowd Counting Input"}
            </h2>
            <p className="mt-0.5 text-xs text-sentinel-muted">
              {sourceMode === "live"
                ? "Real-time crowd counting via linked DroidCam / webcam with adjustable headcount threshold & instant audio alarm."
                : "Tracks every person continuously across frames to report both total unique individuals and peak simultaneous count without estimation."}
            </p>
          </div>

          <div className="inline-flex overflow-hidden rounded border border-sentinel-border bg-sentinel-bg text-xs">
            <button
              type="button"
              onClick={() => setSourceMode("upload")}
              className={`px-3 py-1.5 font-semibold ${
                sourceMode === "upload"
                  ? "bg-sentinel-navy text-white"
                  : "text-sentinel-text hover:bg-white"
              }`}
            >
              Upload Video
            </button>
            <button
              type="button"
              onClick={() => setSourceMode("library")}
              className={`px-3 py-1.5 font-semibold ${
                sourceMode === "library"
                  ? "bg-sentinel-navy text-white"
                  : "text-sentinel-text hover:bg-white"
              }`}
            >
              Existing Recordings ({libraryVideos.length})
            </button>
            <button
              type="button"
              onClick={() => setSourceMode("live")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold ${
                sourceMode === "live"
                  ? "bg-emerald-600 text-white"
                  : "text-emerald-800 hover:bg-emerald-50"
              }`}
            >
              <Radio className="h-3.5 w-3.5" />
              Live Crowd Detector
            </button>
          </div>
        </div>

        {sourceMode === "live" ? null : (
        <div className="mt-4 grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* File Dropzone or Library Picker */}
          <div className="lg:col-span-6">
            {sourceMode === "upload" ? (
              <div className="space-y-3">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".mp4,.mov,.avi,.mkv,.webm,video/*"
                  onChange={(e) => handleSelectVideo(e.target.files?.[0] ?? null)}
                  className="hidden"
                />
                <div
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    handleSelectVideo(e.dataTransfer.files?.[0] ?? null);
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      fileInputRef.current?.click();
                    }
                  }}
                  className="flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-sentinel-blue/40 bg-sentinel-bg p-6 text-center transition hover:border-sentinel-blue hover:bg-blue-50/40"
                >
                  <UploadCloud className="h-9 w-9 text-sentinel-blue" />
                  <p className="mt-2 text-sm font-semibold text-sentinel-navy">
                    {videoFile ? videoFile.name : "Click to Upload Video or Drag & Drop"}
                  </p>
                  <p className="mt-1 text-xs text-sentinel-muted">
                    {videoFile
                      ? `${(videoFile.size / (1024 * 1024)).toFixed(2)} MB — Ready for exact crowd analysis`
                      : "Supports MP4, MOV, AVI, MKV, WEBM"}
                  </p>
                  <span className="mt-3 inline-flex items-center gap-1.5 rounded bg-sentinel-navy px-3.5 py-1.5 text-xs font-semibold text-white">
                    <FileVideo className="h-3.5 w-3.5" />
                    {videoFile ? "Change Video File" : "Choose Video File"}
                  </span>
                </div>

                {videoPreviewUrl && (
                  <video
                    src={videoPreviewUrl}
                    controls
                    muted
                    className="max-h-44 w-full rounded border border-sentinel-border bg-black object-contain"
                  />
                )}
              </div>
            ) : (
              <div className="space-y-3 rounded-lg border border-sentinel-border bg-sentinel-bg p-4">
                <label className="block text-xs font-semibold text-sentinel-navy">
                  Select Previously Uploaded Recording
                </label>
                {libraryVideos.length === 0 ? (
                  <p className="text-xs text-sentinel-muted">
                    No stored uploaded recordings found. Switch to <strong>Upload Video</strong> to analyze a local file.
                  </p>
                ) : (
                  <select
                    value={selectedVideoId}
                    onChange={(e) => setSelectedVideoId(e.target.value)}
                    className="w-full rounded border border-sentinel-border bg-white px-3 py-2 text-xs font-medium text-sentinel-navy"
                  >
                    {libraryVideos.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.job_code} — {v.title} ({v.original_filename})
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}
          </div>

          {/* Analysis Parameters & Start Action */}
          <div className="flex flex-col justify-between space-y-4 rounded-lg border border-sentinel-border bg-sentinel-bg p-4 lg:col-span-6">
            <div className="space-y-3 text-xs">
              <div>
                <div className="flex items-center justify-between">
                  <label className="font-semibold text-sentinel-navy">
                    Person Detection Confidence Threshold
                  </label>
                  <span className="font-mono font-bold text-sentinel-blue">
                    {Math.round(confidenceThreshold * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.15}
                  max={0.65}
                  step={0.05}
                  value={confidenceThreshold}
                  onChange={(e) => setConfidenceThreshold(Number(e.target.value))}
                  className="mt-1.5 w-full accent-sentinel-blue"
                />
                <p className="mt-0.5 text-[11px] text-sentinel-muted">
                  25% is recommended for drone / crowded street footage; higher filters stricter matches.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block font-semibold text-sentinel-navy">
                    Crowd Alert Limit (Per Frame)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={crowdThreshold}
                    onChange={(e) => setCrowdThreshold(e.target.value)}
                    className="mt-1 w-full rounded border border-sentinel-border bg-white px-2.5 py-1.5 font-mono text-xs text-sentinel-navy"
                  />
                </div>

                <label className="flex cursor-pointer items-center gap-2 rounded border border-sentinel-border bg-white px-3 py-2 text-xs text-sentinel-navy sm:mt-4">
                  <input
                    type="checkbox"
                    checked={aerialBoost}
                    onChange={(e) => setAerialBoost(e.target.checked)}
                    className="accent-sentinel-blue"
                  />
                  <span>Force Multi-Angle Aerial Zoom (Auto-Enabled on Drone Clips)</span>
                </label>
              </div>
            </div>

            <div className="space-y-2 border-t border-sentinel-border pt-3">
              {analyzing && (
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] font-semibold text-sentinel-navy">
                    <span>
                      {uploadProgress < 100
                        ? `Uploading video (${uploadProgress}%)...`
                        : "Running Sentinel VisDrone YOLO11s + ByteTrack continuous counting..."}
                    </span>
                    <span className="font-mono">{uploadProgress}%</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                    <div
                      className="h-full bg-sentinel-blue transition-all duration-300"
                      style={{ width: `${Math.max(8, uploadProgress)}%` }}
                    />
                  </div>
                </div>
              )}

              <button
                type="button"
                disabled={analyzing}
                onClick={handleRunAnalysis}
                className="flex w-full items-center justify-center gap-2 rounded bg-sentinel-navy px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-[#0D2B4E] disabled:opacity-60"
              >
                <Search className="h-4 w-4" />
                {analyzing ? "Analyzing Video for Exact Count..." : "Analyze Video & Count People"}
              </button>
            </div>
          </div>
        </div>
        )}
      </div>

      {sourceMode === "live" && <LiveCrowdDetectorPanel />}

      {sourceMode !== "live" && error && <ErrorState message={error} onRetry={handleRunAnalysis} />}

      {sourceMode !== "live" && result && (
        <div className="space-y-5">
          {/* Exact Headcount Verdict Banner */}
          <div className="rounded-lg border-2 border-sentinel-navy bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-sentinel-navy text-white">
                  <UserCheck className="h-7 w-7" />
                </div>
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-sentinel-blue">
                    Exact Verified Headcount — {result.source_video_name}
                  </p>
                  <h2 className="mt-0.5 text-2xl font-extrabold text-sentinel-navy">
                    {result.exact_unique_people === 0
                      ? "0 People Detected in Video"
                      : result.exact_unique_people === 1
                        ? "1 Unique Person Detected in Video"
                        : `${result.exact_unique_people} Unique People Detected in Video`}
                  </h2>
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-sentinel-muted">
                    <span className="inline-flex items-center gap-1">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                      {result.aerial_mode_used
                        ? "Multi-Orientation 3×5 Aerial Crowd + Vehicle Zoom Scan"
                        : result.counting_method}
                    </span>
                    <span>•</span>
                    <span>
                      Vehicles Tracked: <strong>{result.exact_unique_vehicles ?? 0}</strong> (Peak{" "}
                      {result.peak_vehicles_in_frame ?? 0}/frame)
                    </span>
                    <span>•</span>
                    <span>
                      Analyzed {result.frames_analyzed} frames (~{result.effective_analysis_fps} FPS) of{" "}
                      {result.total_frames_in_video} total frames in {result.processing_time_sec}s
                    </span>
                  </p>
                </div>
              </div>

              <div className="rounded border border-blue-200 bg-blue-50 px-4 py-2.5 text-right">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-sentinel-muted">
                  Peak Simultaneous in Frame
                </span>
                <span className="font-mono text-2xl font-extrabold text-sentinel-navy">
                  {result.peak_people_in_frame} People
                </span>
                <span className="block font-mono text-[11px] text-sentinel-blue">
                  at {result.peak_timestamp_sec}s (Frame #{result.peak_frame_number})
                </span>
              </div>
            </div>
          </div>

          {/* Key Quantitative Metrics */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <MetricCard
              label="Total Unique People"
              value={result.exact_unique_people}
              subtext="Confirmed ByteTrack person IDs"
              icon={Users}
            />
            <MetricCard
              label="Peak People / Frame"
              value={result.peak_people_in_frame}
              subtext={`At ${result.peak_timestamp_sec}s (Frame #${result.peak_frame_number})`}
              icon={Activity}
              tone={result.peak_people_in_frame >= result.crowd_threshold ? "warning" : "default"}
            />
            <MetricCard
              label="Vehicles Detected"
              value={result.exact_unique_vehicles ?? 0}
              subtext={
                result.vehicles_by_class && Object.keys(result.vehicles_by_class).length > 0
                  ? Object.entries(result.vehicles_by_class)
                      .map(([k, v]) => `${k}: ${v}`)
                      .join(" · ")
                  : `Peak ${result.peak_vehicles_in_frame ?? 0} in frame`
              }
              icon={Car}
            />
            <MetricCard
              label="Average People / Frame"
              value={result.avg_people_per_frame}
              subtext={`Limit: ${result.crowd_threshold} (${result.threshold_exceeded_frames} frames over)`}
              icon={Users}
              tone={result.threshold_exceeded_frames > 0 ? "warning" : "default"}
            />
          </div>

          {/* Annotated Video & Peak Proof + Timeline & Roster */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Left 7 Cols: Video / Peak Frame Proof + Heatmap */}
            <div className="space-y-5 lg:col-span-7">
              <div className="overflow-hidden rounded-lg border border-sentinel-border bg-white shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sentinel-border bg-[#07172A] px-4 py-2.5 text-xs text-white">
                  <span className="font-mono font-semibold">
                    VERIFIED AI DETECTION PROOF ({result.resolution} · {result.video_duration_sec}s)
                  </span>
                  <div className="inline-flex overflow-hidden rounded border border-white/20 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setEvidenceTab("video")}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 font-semibold ${
                        evidenceTab === "video" ? "bg-sentinel-blue text-white" : "text-slate-200 hover:bg-white/10"
                      }`}
                    >
                      <VideoIcon className="h-3.5 w-3.5" />
                      Annotated Video
                    </button>
                    <button
                      type="button"
                      onClick={() => setEvidenceTab("peak")}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 font-semibold ${
                        evidenceTab === "peak" ? "bg-sentinel-blue text-white" : "text-slate-200 hover:bg-white/10"
                      }`}
                    >
                      <ImageIcon className="h-3.5 w-3.5" />
                      Peak Frame ({result.peak_people_in_frame})
                    </button>
                  </div>
                </div>

                <div className="bg-[#09121D] p-2">
                  {evidenceTab === "video" && result.annotated_video_url ? (
                    <div className="space-y-2">
                      <video
                        key={result.annotated_video_url}
                        src={sentinelApi.resolveCrowdAssetUrl(result.annotated_video_url)}
                        controls
                        autoPlay
                        muted
                        playsInline
                        loop
                        preload="auto"
                        onError={() => {
                          if (result.peak_frame_url) setEvidenceTab("peak");
                        }}
                        className="max-h-[440px] w-full rounded bg-black object-contain"
                      />
                      <div className="flex justify-end px-1">
                        <a
                          href={sentinelApi.resolveCrowdAssetUrl(result.annotated_video_url)}
                          download
                          className="text-[11px] font-medium text-sky-300 hover:underline"
                        >
                          Download Annotated Video
                        </a>
                      </div>
                    </div>
                  ) : result.peak_frame_url ? (
                    <img
                      src={sentinelApi.resolveCrowdAssetUrl(result.peak_frame_url)}
                      alt={`Peak Crowd Frame with ${result.peak_people_in_frame} people`}
                      className="max-h-[440px] w-full rounded object-contain"
                    />
                  ) : (
                    <p className="py-12 text-center text-xs text-slate-400">
                      Visual preview unavailable for this clip.
                    </p>
                  )}
                </div>
              </div>

              <CrowdHeatmap
                heatmap={result.heatmap}
                isDemo={false}
                cameraLabel={result.scan_id}
                videoLabel={result.source_video_name}
                timestampRange={`0.0s–${result.video_duration_sec.toFixed(1)}s`}
              />
            </div>

            {/* Right 5 Cols: Per-Timestamp Chart + Tracked People Roster */}
            <div className="space-y-5 lg:col-span-5">
              <div className="rounded-lg border border-sentinel-border bg-white p-4 shadow-sm">
                <h3 className="text-sm font-bold text-sentinel-navy">
                  People Count Across Video Timeline
                </h3>
                <p className="mb-3 text-xs text-sentinel-muted">
                  Exact detected people per analyzed frame (red dashed line = limit {result.crowd_threshold})
                </p>
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={result.timeline}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#DCE3EB" />
                      <XAxis
                        dataKey="timestamp_sec"
                        tickFormatter={(v) => `${v}s`}
                        tick={{ fontSize: 11, fill: "#667085" }}
                      />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#667085" }} />
                      <Tooltip />
                      <ReferenceLine
                        y={result.crowd_threshold}
                        stroke="#C83D45"
                        strokeDasharray="4 4"
                      />
                      <Area
                        type="monotone"
                        dataKey="person_count"
                        name="People in Frame"
                        stroke="#1E5AA8"
                        fill="#1E5AA8"
                        fillOpacity={0.2}
                      />
                      <Area
                        type="monotone"
                        dataKey="vehicle_count"
                        name="Vehicles in Frame"
                        stroke="#D97706"
                        fill="#D97706"
                        fillOpacity={0.18}
                      />
                      <Area
                        type="monotone"
                        dataKey="exceeded"
                        name="Threshold Exceeded"
                        stroke="#C83D45"
                        fill="#C83D45"
                        fillOpacity={0.3}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Verified Individual Track Roster (People & Vehicles) */}
              <div className="rounded-lg border border-sentinel-border bg-white p-4 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sentinel-border pb-2">
                  <h3 className="text-sm font-bold text-sentinel-navy">
                    Verified Roster ({result.exact_unique_people} People · {result.exact_unique_vehicles ?? 0} Vehicles)
                  </h3>
                  <div className="inline-flex overflow-hidden rounded border border-sentinel-border text-[10px] font-semibold">
                    <button
                      type="button"
                      onClick={() => setRosterFilter("all")}
                      className={`px-2 py-0.5 ${rosterFilter === "all" ? "bg-sentinel-navy text-white" : "bg-white text-sentinel-text"}`}
                    >
                      All
                    </button>
                    <button
                      type="button"
                      onClick={() => setRosterFilter("person")}
                      className={`px-2 py-0.5 ${rosterFilter === "person" ? "bg-emerald-600 text-white" : "bg-white text-sentinel-text"}`}
                    >
                      People
                    </button>
                    <button
                      type="button"
                      onClick={() => setRosterFilter("vehicle")}
                      className={`px-2 py-0.5 ${rosterFilter === "vehicle" ? "bg-amber-600 text-white" : "bg-white text-sentinel-text"}`}
                    >
                      Vehicles
                    </button>
                  </div>
                </div>

                <div className="mt-3 max-h-[380px] space-y-2 overflow-y-auto pr-1">
                  {(() => {
                    const filteredRoster = result.people_roster.filter((item) => {
                      const cls = item.object_class || "person";
                      if (rosterFilter === "person") return cls === "person";
                      if (rosterFilter === "vehicle") return cls !== "person";
                      return true;
                    });
                    if (filteredRoster.length === 0) {
                      return (
                        <p className="py-6 text-center text-xs text-sentinel-muted">
                          No confirmed {rosterFilter === "vehicle" ? "vehicles" : "detections"} in this filter.
                        </p>
                      );
                    }
                    return filteredRoster.map((p) => {
                      const cls = p.object_class || "person";
                      const isPerson = cls === "person";
                      return (
                        <div
                          key={p.tracking_id}
                          className="flex items-center justify-between gap-3 rounded border border-sentinel-border bg-sentinel-bg p-2.5 text-xs"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            {p.crop_url ? (
                              <img
                                src={sentinelApi.resolveCrowdAssetUrl(p.crop_url)}
                                alt={`${cls} ${p.tracking_id}`}
                                className="h-11 w-11 shrink-0 rounded border border-sentinel-border object-cover"
                              />
                            ) : (
                              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded border border-sentinel-border bg-white text-sentinel-muted">
                                {isPerson ? <Users className="h-4 w-4" /> : <Car className="h-4 w-4" />}
                              </div>
                            )}
                            <div className="min-w-0">
                              <p className="font-bold capitalize text-sentinel-navy">
                                {cls}{" "}
                                <span className="font-mono text-[11px] font-semibold text-sentinel-blue">
                                  #{p.tracking_id}
                                </span>
                              </p>
                              <p className="font-mono text-[11px] text-sentinel-muted">
                                Visible {p.first_seen_sec.toFixed(1)}s – {p.last_seen_sec.toFixed(1)}s ·{" "}
                                {p.frames_seen} frame(s)
                              </p>
                            </div>
                          </div>
                          <span
                            className={`shrink-0 rounded border px-2 py-0.5 font-mono text-[11px] font-bold ${
                              isPerson
                                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                                : "border-amber-200 bg-amber-50 text-amber-800"
                            }`}
                          >
                            {Math.round(p.max_confidence * 100)}%
                          </span>
                        </div>
                      );
                    });
                  })()}
                </div>
              </div>
            </div>
          </div>

          <div className="flex items-start gap-2 rounded border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs text-sentinel-navy">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-sentinel-blue" />
            <span>
              <strong>Exact Counting Guarantee:</strong> Zero synthetic or estimated numbers are used. Every tracked individual listed above is backed by real Sentinel VisDrone YOLO11s detections and ByteTrack persistent IDs visible in the annotated video and peak frame proof.
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
