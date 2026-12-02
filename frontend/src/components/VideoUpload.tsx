import React, { useState } from "react";
import { CheckCircle2, Film, Sliders, UploadCloud } from "lucide-react";
import { useToast } from "../contexts/ToastContext";
import { extractApiError, sentinelApi } from "../services/api";
import type { Camera, VideoJob } from "../types";

interface VideoUploadProps {
  cameras: Camera[];
  onUploaded: (job: VideoJob, localPreviewUrl: string) => void;
}

const ALLOWED_EXT = [".mp4", ".mov", ".avi", ".mkv", ".webm"];
const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;

export const VideoUpload: React.FC<VideoUploadProps> = ({ cameras, onUploaded }) => {
  const { notify } = useToast();
  const [dragActive, setDragActive] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [cameraId, setCameraId] = useState("");
  const [confidence, setConfidence] = useState(0.35);
  const [sampleRate, setSampleRate] = useState(4);
  const [enableTracking, setEnableTracking] = useState(true);
  const [enableCrowd, setEnableCrowd] = useState(true);
  const [enableZone, setEnableZone] = useState(true);
  const [autoAnalyze, setAutoAnalyze] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);

  const selectFile = (candidate: File | null) => {
    if (!candidate) return;
    const lower = candidate.name.toLowerCase();
    if (!ALLOWED_EXT.some((ext) => lower.endsWith(ext))) {
      notify({
        type: "error",
        title: "Unsupported Format",
        message: `Supported formats: ${ALLOWED_EXT.join(", ")}`,
      });
      return;
    }
    if (candidate.size <= 0 || candidate.size > MAX_UPLOAD_BYTES) {
      notify({
        type: "error",
        title: "Invalid File Size",
        message: "Video size must be greater than 0 bytes and at most 500 MB.",
      });
      return;
    }
    setFile(candidate);
    if (!title) {
      setTitle(candidate.name.replace(/\.[^/.]+$/, ""));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      notify({ type: "warning", title: "Select Video", message: "Choose or drop a video file." });
      return;
    }
    if (title.trim().length < 3) {
      notify({ type: "warning", title: "Title Required", message: "Enter at least 3 characters." });
      return;
    }

    const formData = new FormData();
    formData.append("file", file);
    formData.append("title", title.trim());
    if (cameraId) formData.append("camera_id", cameraId);
    formData.append("confidence_threshold", String(confidence));
    formData.append("frame_sample_rate", String(sampleRate));
    formData.append("enable_tracking", String(enableTracking));
    formData.append("enable_crowd_density", String(enableCrowd));
    formData.append("enable_zone_monitoring", String(enableZone));

    setUploading(true);
    setProgress(0);
    try {
      const localUrl = URL.createObjectURL(file);
      const created = await sentinelApi.uploadVideo(formData, setProgress);
      let finalJob = created;
      if (autoAnalyze) {
        try {
          await sentinelApi.startVideoProcessing(created.id);
          finalJob = {
            ...created,
            status: "queued",
            stage_label: "Queued for fast Sentinel YOLO11s + ByteTrack analysis",
          };
          notify({
            type: "success",
            title: `Uploaded & Analyzing (${created.job_code})`,
            message: "Sentinel VisDrone YOLO11s + ByteTrack started automatically.",
          });
        } catch (procErr) {
          notify({
            type: "warning",
            title: `Uploaded ${created.job_code} (Auto-Start Delayed)`,
            message: extractApiError(procErr),
          });
        }
      } else {
        notify({
          type: "success",
          title: `Uploaded ${created.job_code}`,
          message: "OpenCV metadata verified. Ready to start AI processing.",
        });
      }
      onUploaded(finalJob, localUrl);
      setFile(null);
      setTitle("");
    } catch (err) {
      notify({ type: "error", title: "Upload Rejected", message: extractApiError(err) });
    } finally {
      setUploading(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_10px_32px_rgba(11,34,62,0.06)]"
    >
      {/* Premium Header */}
      <div className="flex items-center justify-between bg-gradient-to-r from-[#0A2240] via-[#0F2E56] to-[#143B6D] px-5 py-3.5 text-white">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 ring-1 ring-white/15">
            <Film className="h-4 w-4 text-amber-300" />
          </div>
          <div>
            <h2 className="text-sm font-semibold tracking-tight">Upload Surveillance Video</h2>
            <p className="text-[11px] text-blue-200/85">MP4 · MOV · AVI · MKV · WEBM</p>
          </div>
        </div>
        <span className="rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-blue-100">
          MAX 500 MB
        </span>
      </div>

      <div className="space-y-4 p-5">
        {/* Drag & Drop Zone */}
        <label
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            selectFile(e.dataTransfer.files?.[0] ?? null);
          }}
          className={`group flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-6 text-center transition-all ${
            dragActive
              ? "border-blue-500 bg-blue-50/90 shadow-inner"
              : file
                ? "border-emerald-300 bg-emerald-50/40"
                : "border-slate-200 bg-slate-50/70 hover:border-blue-400 hover:bg-blue-50/30"
          }`}
        >
          <div
            className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors ${
              file
                ? "bg-emerald-100 text-emerald-700"
                : "bg-blue-100/80 text-blue-700 group-hover:bg-blue-600 group-hover:text-white"
            }`}
          >
            {file ? <CheckCircle2 className="h-5 w-5" /> : <UploadCloud className="h-5 w-5" />}
          </div>
          <p className="mt-2.5 text-xs font-semibold text-[#0B223E]">
            {file ? file.name : "Drag & drop aerial video here, or click to browse"}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            {file
              ? `${(file.size / (1024 * 1024)).toFixed(2)} MB ready for ingestion`
              : "Preserved untouched in secure storage"}
          </p>
          <input
            type="file"
            accept=".mp4,.mov,.avi,.mkv,.webm,video/*"
            onChange={(e) => selectFile(e.target.files?.[0] ?? null)}
            className="hidden"
          />
        </label>

        {/* Title */}
        <div>
          <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-slate-600">
            Recording Title *
          </label>
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Sector A Aerial Patrol Clip"
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 shadow-sm transition-all placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-4 focus:ring-blue-600/10"
          />
        </div>

        {/* Camera & Sample Rate */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-slate-600">
              Associated Camera
            </label>
            <select
              value={cameraId}
              onChange={(e) => setCameraId(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 shadow-sm focus:border-blue-600 focus:outline-none focus:ring-4 focus:ring-blue-600/10"
            >
              <option value="">Unassigned Sensor</option>
              {cameras.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} — {c.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-slate-600">
              Sample Rate (every {sampleRate}f)
            </label>
            <input
              type="number"
              min={1}
              max={30}
              value={sampleRate}
              onChange={(e) => setSampleRate(Number(e.target.value))}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs font-medium text-slate-800 shadow-sm focus:border-blue-600 focus:outline-none focus:ring-4 focus:ring-blue-600/10"
            />
          </div>
        </div>

        {/* Confidence Threshold */}
        <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5">
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
              <Sliders className="h-3.5 w-3.5 text-blue-600" />
              Confidence Threshold
            </span>
            <span className="rounded-md bg-white px-2 py-0.5 font-mono text-[11px] font-bold text-[#0B223E] shadow-sm ring-1 ring-slate-200">
              {confidence.toFixed(2)}
            </span>
          </div>
          <input
            type="range"
            min={0.1}
            max={0.9}
            step={0.05}
            value={confidence}
            onChange={(e) => setConfidence(Number(e.target.value))}
            className="w-full cursor-pointer accent-blue-600"
          />
        </div>

        {/* Pipeline Toggles */}
        <div className="space-y-2 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 text-xs">
          <label className="flex cursor-pointer items-center gap-2.5 font-semibold text-[#0B223E]">
            <input
              type="checkbox"
              checked={autoAnalyze}
              onChange={(e) => setAutoAnalyze(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-blue-600"
            />
            <span>Auto-analyze immediately after upload</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2.5 text-slate-700">
            <input
              type="checkbox"
              checked={enableTracking}
              onChange={(e) => setEnableTracking(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-blue-600"
            />
            <span>ByteTrack Object Tracking</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2.5 text-slate-700">
            <input
              type="checkbox"
              checked={enableCrowd}
              onChange={(e) => setEnableCrowd(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-blue-600"
            />
            <span>Crowd Threshold &amp; Image-Space Heatmap</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2.5 text-slate-700">
            <input
              type="checkbox"
              checked={enableZone}
              onChange={(e) => setEnableZone(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-blue-600"
            />
            <span>Polygon Zone Intersection Monitoring</span>
          </label>
        </div>

        {uploading && (
          <div className="space-y-1.5 rounded-xl border border-blue-200 bg-blue-50/70 p-3">
            <div className="flex justify-between text-[11px] font-semibold text-[#0B223E]">
              <span>Uploading &amp; inspecting stream...</span>
              <span className="font-mono">{progress}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-white">
              <div
                className="h-full rounded-full bg-gradient-to-r from-blue-600 to-indigo-600 transition-all"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>
        )}

        <button
          type="submit"
          disabled={uploading}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#0A2240] via-[#10325E] to-[#174680] py-2.5 text-xs font-semibold text-white shadow-[0_8px_20px_rgba(11,34,62,0.22)] transition-all hover:brightness-110 active:scale-[0.99] disabled:opacity-60"
        >
          <UploadCloud className="h-4 w-4 text-amber-300" />
          {uploading
            ? "Uploading Video..."
            : autoAnalyze
              ? "Upload & Analyze Video"
              : "Upload Video"}
        </button>
      </div>
    </form>
  );
};
