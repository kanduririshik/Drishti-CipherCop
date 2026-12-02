import React, { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Clock,
  Film,
  ImagePlus,
  Layers,
  Play,
  ScanFace,
  Search,
  ShieldCheck,
  Sliders,
  Sparkles,
  UploadCloud,
  UserCheck,
  UserX,
  Video as VideoIcon,
} from "lucide-react";
import { ErrorState } from "../components/ErrorState";
import { PageHeader } from "../components/PageHeader";
import { useToast } from "../contexts/ToastContext";
import { extractApiError, sentinelApi } from "../services/api";
import type { FaceScanMatch, FaceScanResult, VideoJob } from "../types";
import { formatDuration } from "../utils/formatters";

const ALLOWED_PHOTO_EXT = [".jpg", ".jpeg", ".png", ".webp", ".bmp"];
const ALLOWED_VIDEO_EXT = [".mp4", ".mov", ".avi", ".mkv", ".webm"];

export const FacialScanningPage: React.FC = () => {
  const { notify } = useToast();
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);

  const [videoSourceMode, setVideoSourceMode] = useState<"upload" | "library">("upload");
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  const [libraryVideos, setLibraryVideos] = useState<VideoJob[]>([]);
  const [selectedVideoId, setSelectedVideoId] = useState<string>("");

  const [similarityThreshold, setSimilarityThreshold] = useState<number>(0.36);
  const [maxFrames, setMaxFrames] = useState<number>(24);

  const [scanning, setScanning] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<FaceScanResult | null>(null);
  const [activeMatch, setActiveMatch] = useState<FaceScanMatch | null>(null);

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
      if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
      if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    };
  }, [photoPreviewUrl, videoPreviewUrl]);

  const handleSelectPhoto = (file: File | null) => {
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (!ALLOWED_PHOTO_EXT.some((ext) => lower.endsWith(ext))) {
      notify({
        type: "error",
        title: "Unsupported Photo Format",
        message: `Allowed formats: ${ALLOWED_PHOTO_EXT.join(", ")}`,
      });
      return;
    }
    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    setPhotoFile(file);
    setPhotoPreviewUrl(URL.createObjectURL(file));
    setError(null);
  };

  const handleSelectVideo = (file: File | null) => {
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (!ALLOWED_VIDEO_EXT.some((ext) => lower.endsWith(ext))) {
      notify({
        type: "error",
        title: "Unsupported Video Format",
        message: `Allowed formats: ${ALLOWED_VIDEO_EXT.join(", ")}`,
      });
      return;
    }
    if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    setVideoFile(file);
    setVideoPreviewUrl(URL.createObjectURL(file));
    setError(null);
  };

  const handleRunScan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!photoFile) {
      notify({
        type: "warning",
        title: "Reference Photo Required",
        message: "Upload a clear photo of the person to verify.",
      });
      return;
    }
    if (videoSourceMode === "upload" && !videoFile) {
      notify({
        type: "warning",
        title: "Target Video Required",
        message: "Upload a video file or switch to an existing Video Surveillance recording.",
      });
      return;
    }
    if (videoSourceMode === "library" && !selectedVideoId) {
      notify({
        type: "warning",
        title: "Select Existing Recording",
        message: "Choose a recording from the library or upload a new video file.",
      });
      return;
    }

    const formData = new FormData();
    formData.append("photo", photoFile);
    if (videoSourceMode === "upload" && videoFile) {
      formData.append("video", videoFile);
    } else if (selectedVideoId) {
      formData.append("video_id", selectedVideoId);
    }
    formData.append("similarity_threshold", String(similarityThreshold));
    formData.append("max_frames", String(maxFrames));

    setScanning(true);
    setUploadProgress(0);
    setError(null);
    try {
      const scanRes = await sentinelApi.scanFacesInVideo(formData, setUploadProgress);
      setResult(scanRes);
      setActiveMatch(scanRes.matches[0] ?? null);
      notify({
        type: scanRes.person_found ? "success" : "info",
        title: scanRes.person_found
          ? `Person Matched (${scanRes.match_count} Frame Hits)`
          : "Scan Complete — No Match",
        message: scanRes.person_found
          ? `Best SFace cosine similarity: ${(scanRes.best_similarity * 100).toFixed(1)}%`
          : `Scanned ${scanRes.total_faces_detected} faces across ${scanRes.frames_scanned} frames.`,
      });
    } catch (err) {
      const msg = extractApiError(err);
      setError(msg);
      notify({ type: "error", title: "Facial Scan Failed", message: msg });
    } finally {
      setScanning(false);
    }
  };

  const jumpToTimestamp = (sec: number, matchItem?: FaceScanMatch) => {
    if (matchItem) setActiveMatch(matchItem);
    const el = videoRef.current;
    if (!el) return;
    try {
      el.currentTime = Math.max(0, sec);
      el.play().catch(() => {});
    } catch {
      // ignore seek error before metadata ready
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Facial Scanning & Identity Verification"
        breadcrumbs={["Command Portal", "Facial Scanning"]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-2 rounded-xl border border-slate-200/90 bg-white px-3 py-1.5 text-xs font-semibold text-[#0B223E] shadow-sm">
              <Film className="h-3.5 w-3.5 text-blue-600" />
              <span>{libraryVideos.length} Library Videos</span>
            </div>
            {result && (
              <div
                className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold shadow-sm ${
                  result.person_found
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                    : "border-slate-200 bg-white text-slate-700"
                }`}
              >
                {result.person_found ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <UserX className="h-3.5 w-3.5 text-slate-500" />
                )}
                <span>{result.person_found ? "Match Confirmed" : "No Match"}</span>
              </div>
            )}
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Input Controls */}
        <form
          onSubmit={handleRunScan}
          className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_10px_32px_rgba(11,34,62,0.06)] lg:col-span-4"
        >
          {/* Premium Navy Header Strip */}
          <div className="flex items-center justify-between bg-gradient-to-r from-[#0A2240] via-[#0F2E56] to-[#143B6D] px-5 py-3.5 text-white">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 ring-1 ring-white/15">
                <ScanFace className="h-4 w-4 text-amber-300" />
              </div>
              <h2 className="text-sm font-semibold tracking-tight">Target Person &amp; Video Input</h2>
            </div>
            <span className="rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-blue-100">
              128-D MATCH
            </span>
          </div>

          <div className="space-y-4 p-5">
            {/* 1. Reference Person Photo */}
            <div>
              <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                1. Target Reference Portrait *
              </label>
              <label
                className={`group flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-4 text-center transition-all ${
                  photoPreviewUrl
                    ? "border-emerald-300 bg-emerald-50/40"
                    : "border-slate-200 bg-slate-50/70 hover:border-blue-400 hover:bg-blue-50/30"
                }`}
              >
                {photoPreviewUrl ? (
                  <div className="flex w-full items-center gap-3 text-left">
                    <img
                      src={photoPreviewUrl}
                      alt="Target person preview"
                      className="h-16 w-16 shrink-0 rounded-xl border-2 border-white object-cover shadow-md ring-2 ring-emerald-400/50"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-bold text-[#0B223E]">
                        {photoFile?.name}
                      </p>
                      <p className="mt-0.5 text-[11px] font-medium text-emerald-700">
                        Reference portrait loaded · Click to replace
                      </p>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex h-11 w-11 items-center justify-center rounded-full bg-blue-100/80 text-blue-700 transition-colors group-hover:bg-blue-600 group-hover:text-white">
                      <ImagePlus className="h-5 w-5" />
                    </div>
                    <p className="mt-2 text-xs font-semibold text-[#0B223E]">
                      Select target photo (JPG, PNG, WEBP)
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      Clear frontal or three-quarter portrait recommended
                    </p>
                  </>
                )}
                <input
                  type="file"
                  accept=".jpg,.jpeg,.png,.webp,.bmp,image/*"
                  onChange={(e) => handleSelectPhoto(e.target.files?.[0] ?? null)}
                  className="hidden"
                />
              </label>
            </div>

            {/* 2. Target Video Source */}
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                  2. Surveillance Video *
                </label>
                <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setVideoSourceMode("upload")}
                    className={`rounded-md px-2.5 py-1 font-semibold transition-all ${
                      videoSourceMode === "upload"
                        ? "bg-[#0B223E] text-white shadow-sm"
                        : "text-slate-600 hover:text-[#0B223E]"
                    }`}
                  >
                    Upload Video
                  </button>
                  <button
                    type="button"
                    onClick={() => setVideoSourceMode("library")}
                    className={`rounded-md px-2.5 py-1 font-semibold transition-all ${
                      videoSourceMode === "library"
                        ? "bg-[#0B223E] text-white shadow-sm"
                        : "text-slate-600 hover:text-[#0B223E]"
                    }`}
                  >
                    Existing ({libraryVideos.length})
                  </button>
                </div>
              </div>

              {videoSourceMode === "upload" ? (
                <label
                  className={`group flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-5 text-center transition-all ${
                    videoFile
                      ? "border-blue-300 bg-blue-50/40"
                      : "border-slate-200 bg-slate-50/70 hover:border-blue-400 hover:bg-blue-50/30"
                  }`}
                >
                  <div
                    className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors ${
                      videoFile
                        ? "bg-blue-600 text-white"
                        : "bg-blue-100/80 text-blue-700 group-hover:bg-blue-600 group-hover:text-white"
                    }`}
                  >
                    <UploadCloud className="h-5 w-5" />
                  </div>
                  <p className="mt-2 max-w-full truncate text-xs font-semibold text-[#0B223E]">
                    {videoFile ? videoFile.name : "Select video to scan (MP4, MOV, AVI, WEBM)"}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    {videoFile
                      ? `${(videoFile.size / (1024 * 1024)).toFixed(2)} MB ready`
                      : "All visible faces will be extracted & verified"}
                  </p>
                  <input
                    type="file"
                    accept=".mp4,.mov,.avi,.mkv,.webm,video/*"
                    onChange={(e) => handleSelectVideo(e.target.files?.[0] ?? null)}
                    className="hidden"
                  />
                </label>
              ) : (
                <select
                  value={selectedVideoId}
                  onChange={(e) => setSelectedVideoId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-medium text-slate-800 shadow-sm focus:border-green-600 focus:outline-none focus:ring-4 focus:ring-green-600/10"
                >
                  {libraryVideos.length === 0 ? (
                    <option value="">No uploaded recordings yet</option>
                  ) : (
                    libraryVideos.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.job_code} — {v.title} ({formatDuration(v.duration_sec)})
                      </option>
                    ))
                  )}
                </select>
              )}
            </div>

            {/* 3. Matching Sensitivity & Keyframe Density */}
            <div className="space-y-3.5 rounded-xl border border-slate-200/80 bg-slate-50/70 p-4 text-xs">
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[#0B223E]">
                    <Sliders className="h-3.5 w-3.5 text-blue-600" />
                    Match Cosine Threshold
                  </span>
                  <span className="rounded-md bg-white px-2 py-0.5 font-mono text-[11px] font-bold text-[#0B223E] shadow-sm ring-1 ring-slate-200">
                    {similarityThreshold.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0.25}
                  max={0.60}
                  step={0.01}
                  value={similarityThreshold}
                  onChange={(e) => setSimilarityThreshold(Number(e.target.value))}
                  className="w-full cursor-pointer accent-blue-600"
                />
                <p className="mt-1 text-[10px] text-slate-500">
                  0.36 balanced default · Lower = wider recall, Higher = stricter match
                </p>
              </div>

              <div>
                <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                  Keyframe Scan Depth
                </label>
                <select
                  value={maxFrames}
                  onChange={(e) => setMaxFrames(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 shadow-sm focus:border-green-600 focus:outline-none focus:ring-4 focus:ring-green-600/10"
                >
                  <option value={18}>Fast Scan (18 evenly spaced frames)</option>
                  <option value={24}>Balanced Scan (24 evenly spaced frames)</option>
                  <option value={40}>Deep Scan (40 evenly spaced frames)</option>
                </select>
              </div>
            </div>

            {scanning && (
              <div className="space-y-1.5 rounded-xl border border-blue-200 bg-blue-50/80 p-3.5 text-xs shadow-sm">
                <div className="flex justify-between font-semibold text-[#0B223E]">
                  <span className="inline-flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5 animate-pulse text-blue-600" />
                    Running biometric verification scan...
                  </span>
                  <span className="font-mono">{uploadProgress}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-white">
                  <div
                    className="h-full animate-pulse rounded-full bg-gradient-to-r from-blue-600 to-indigo-600 transition-all"
                    style={{ width: `${Math.max(25, uploadProgress)}%` }}
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={scanning}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#0A2240] via-[#10325E] to-[#174680] py-3 text-xs font-semibold text-white shadow-[0_8px_20px_rgba(11,34,62,0.22)] transition-all hover:brightness-110 active:scale-[0.99] disabled:opacity-60"
            >
              <Search className="h-4 w-4 text-amber-300" />
              {scanning ? "Scanning All Faces in Video..." : "Scan Faces & Identify Person"}
            </button>
          </div>
        </form>

        {/* Right Verification & Match Results */}
        <div className="space-y-5 lg:col-span-8">
          {error && <ErrorState message={error} />}

          {!result && !scanning && !error && (
            <div className="flex h-full min-h-[460px] flex-col items-center justify-center overflow-hidden rounded-2xl border border-slate-200/90 bg-gradient-to-b from-white to-slate-50/80 p-8 text-center shadow-[0_10px_32px_rgba(11,34,62,0.06)]">
              <div className="relative mb-5 flex h-20 w-20 items-center justify-center rounded-2xl bg-gradient-to-br from-[#0A2240] to-[#174680] text-white shadow-[0_12px_28px_rgba(11,34,62,0.25)]">
                <ScanFace className="h-9 w-9 text-amber-300" />
                <span className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500 ring-2 ring-white" />
              </div>

              <span className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-[11px] font-semibold text-[#0B223E]">
                <ShieldCheck className="h-3.5 w-3.5 text-blue-600" />
                BIOMETRIC VERIFICATION READY
              </span>

              <h3 className="text-lg font-bold tracking-tight text-[#0B223E]">
                Ready for Facial Identity Verification
              </h3>
              <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500">
                Load a target reference portrait and select or upload surveillance footage on the
                left to locate matching frames and extract every detected face snapshot.
              </p>

              <div className="mt-6 grid w-full max-w-lg grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-slate-200/80 bg-white p-3 text-left shadow-sm">
                  <span className="font-mono text-[10px] font-bold text-blue-600">STEP 01</span>
                  <p className="mt-1 text-xs font-semibold text-[#0B223E]">Target Portrait</p>
                  <p className="mt-0.5 text-[11px] text-slate-500">Frontal face embedding</p>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-white p-3 text-left shadow-sm">
                  <span className="font-mono text-[10px] font-bold text-blue-600">STEP 02</span>
                  <p className="mt-1 text-xs font-semibold text-[#0B223E]">Video Stream</p>
                  <p className="mt-0.5 text-[11px] text-slate-500">Upload or pick queue item</p>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-white p-3 text-left shadow-sm">
                  <span className="font-mono text-[10px] font-bold text-blue-600">STEP 03</span>
                  <p className="mt-1 text-xs font-semibold text-[#0B223E]">Match Evidence</p>
                  <p className="mt-0.5 text-[11px] text-slate-500">Seek directly to timestamp</p>
                </div>
              </div>
            </div>
          )}

          {result && (
            <>
              {/* Verdict Banner */}
              <div
                className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-5 py-4 shadow-sm ${
                  result.person_found
                    ? "border-emerald-300/90 bg-gradient-to-r from-emerald-50 to-teal-50/70 text-emerald-950"
                    : "border-slate-200 bg-white text-[#0B223E]"
                }`}
              >
                <div className="flex items-center gap-3.5">
                  <div
                    className={`flex h-11 w-11 items-center justify-center rounded-xl text-white shadow-md ${
                      result.person_found
                        ? "bg-gradient-to-br from-emerald-500 to-emerald-700"
                        : "bg-gradient-to-br from-slate-600 to-slate-800"
                    }`}
                  >
                    {result.person_found ? (
                      <UserCheck className="h-5 w-5" />
                    ) : (
                      <UserX className="h-5 w-5" />
                    )}
                  </div>
                  <div>
                    <h2 className="text-sm font-bold tracking-wide">
                      {result.person_found
                        ? `PERSON IDENTIFIED IN VIDEO (${result.match_count} Frame Hit${
                            result.match_count > 1 ? "s" : ""
                          })`
                        : "NO MATCH FOUND IN VIDEO"}
                    </h2>
                    <p className="mt-0.5 text-xs opacity-85">
                      {result.person_found
                        ? `Highest cosine similarity ${(result.best_similarity * 100).toFixed(
                            1
                          )}% (${result.best_similarity.toFixed(3)}) — threshold ${
                            result.similarity_threshold
                          }`
                        : `Scanned ${result.total_faces_detected} face detection(s) across ${result.frames_scanned} frames. Highest similarity observed: ${(
                            result.best_similarity * 100
                          ).toFixed(1)}%.`}
                    </p>
                  </div>
                </div>

                <span className="rounded-lg border border-current/20 bg-white/80 px-3 py-1 font-mono text-[11px] font-bold shadow-sm">
                  {result.scan_id}
                </span>
              </div>

              {/* 4 Premium KPI Cards */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <div
                  className={`rounded-xl border border-slate-200/90 border-t-4 bg-white p-4 shadow-sm ${
                    result.person_found ? "border-t-emerald-600" : "border-t-slate-500"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Match Verdict
                    </p>
                    {result.person_found ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    ) : (
                      <UserX className="h-4 w-4 text-slate-500" />
                    )}
                  </div>
                  <p
                    className={`mt-2 font-mono text-2xl font-extrabold ${
                      result.person_found ? "text-emerald-700" : "text-[#0B223E]"
                    }`}
                  >
                    {result.person_found ? "MATCH" : "NO MATCH"}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Best score: {result.best_similarity.toFixed(3)}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200/90 border-t-4 border-t-blue-600 bg-white p-4 shadow-sm">
                  <div className="flex items-center justify-between">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Matched Frame Hits
                    </p>
                    <UserCheck className="h-4 w-4 text-blue-600" />
                  </div>
                  <p className="mt-2 font-mono text-2xl font-extrabold text-[#0B223E]">
                    {result.match_count}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Across {result.frames_scanned} scanned frames
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200/90 border-t-4 border-t-teal-600 bg-white p-4 shadow-sm">
                  <div className="flex items-center justify-between">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Total Faces Scanned
                    </p>
                    <ScanFace className="h-4 w-4 text-teal-600" />
                  </div>
                  <p className="mt-2 font-mono text-2xl font-extrabold text-[#0B223E]">
                    {result.total_faces_detected}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    {result.all_scanned_faces.length} distinct snapshots
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200/90 border-t-4 border-t-indigo-600 bg-white p-4 shadow-sm">
                  <div className="flex items-center justify-between">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Scan Runtime
                    </p>
                    <Clock className="h-4 w-4 text-indigo-600" />
                  </div>
                  <p className="mt-2 font-mono text-2xl font-extrabold text-[#0B223E]">
                    {result.processing_time_sec}s
                  </p>
                  <p className="mt-1 truncate text-[11px] text-slate-500">{result.model_name}</p>
                </div>
              </div>

              {/* Video Player & Evidence Comparison */}
              <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_12px_36px_rgba(11,34,62,0.07)]">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/80 px-5 py-3">
                  <span className="flex items-center gap-2 text-xs font-bold text-[#0B223E]">
                    <VideoIcon className="h-4 w-4 text-blue-600" />
                    Source Video &amp; Identity Comparison
                  </span>
                  <span className="rounded-md border border-slate-200 bg-white px-2.5 py-0.5 font-mono text-[11px] font-medium text-slate-600">
                    {result.source_video_name}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-5 p-5 xl:grid-cols-12">
                  <div className="xl:col-span-7">
                    <div className="overflow-hidden rounded-xl border border-slate-200 bg-black shadow-inner">
                      <video
                        ref={videoRef}
                        src={sentinelApi.resolveFaceScanAssetUrl(result.video_playback_url)}
                        controls
                        className="max-h-[320px] w-full"
                      />
                    </div>
                  </div>

                  {/* Target vs Matched Face Comparison + Evidence Snapshot */}
                  <div className="space-y-3.5 xl:col-span-5">
                    <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200/80 bg-slate-50/80 p-3.5 text-center text-[11px]">
                      <div>
                        <img
                          src={sentinelApi.resolveFaceScanAssetUrl(result.target_preview_url)}
                          alt="Reference portrait face"
                          className="mx-auto h-24 w-24 rounded-xl border-2 border-white object-cover shadow-md"
                        />
                        <p className="mt-2 font-semibold text-[#0B223E]">Uploaded Photo</p>
                      </div>
                      <div>
                        {activeMatch ? (
                          <>
                            <img
                              src={sentinelApi.resolveFaceScanAssetUrl(activeMatch.crop_url)}
                              alt="Matched video face crop"
                              className="mx-auto h-24 w-24 rounded-xl border-2 border-emerald-500 object-cover shadow-md ring-2 ring-emerald-500/20"
                            />
                            <p className="mt-2 font-bold text-emerald-700">
                              Match ({(activeMatch.similarity * 100).toFixed(1)}%)
                            </p>
                          </>
                        ) : (
                          <div className="mx-auto flex h-24 w-24 items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white text-slate-400">
                            No Match
                          </div>
                        )}
                      </div>
                    </div>

                    {activeMatch?.annotated_frame_url && (
                      <div className="space-y-1.5 rounded-xl border border-slate-200/80 bg-slate-50/60 p-3">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-semibold text-[#0B223E]">
                            Evidence Frame @ {activeMatch.timestamp_sec}s
                          </span>
                          <button
                            type="button"
                            onClick={() => jumpToTimestamp(activeMatch.timestamp_sec, activeMatch)}
                            className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1 text-[10px] font-semibold text-white shadow-sm hover:bg-blue-700"
                          >
                            <Play className="h-3 w-3" />
                            Play Timestamp
                          </button>
                        </div>
                        <img
                          src={sentinelApi.resolveFaceScanAssetUrl(activeMatch.annotated_frame_url)}
                          alt="Annotated face match frame"
                          className="max-h-40 w-full rounded-lg border border-slate-200 object-cover"
                        />
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Matched Appearances Timeline */}
              {result.matches.length > 0 && (
                <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm">
                  <div className="mb-3.5 flex items-center justify-between">
                    <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#0B223E]">
                      <UserCheck className="h-4 w-4 text-emerald-600" />
                      Matched Appearances in Video
                    </h3>
                    <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-mono text-[11px] font-bold text-emerald-700 ring-1 ring-emerald-200">
                      {result.matches.length} hit{result.matches.length === 1 ? "" : "s"}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
                    {result.matches.map((m) => (
                      <button
                        key={`${m.frame_number}-${m.timestamp_sec}`}
                        type="button"
                        onClick={() => jumpToTimestamp(m.timestamp_sec, m)}
                        className={`flex items-center gap-3 rounded-xl border p-3 text-left transition-all hover:-translate-y-0.5 hover:shadow-md ${
                          activeMatch?.frame_number === m.frame_number
                            ? "border-blue-500 bg-blue-50/50 ring-2 ring-blue-500/15"
                            : "border-slate-200 bg-white hover:border-slate-300"
                        }`}
                      >
                        <img
                          src={sentinelApi.resolveFaceScanAssetUrl(m.crop_url)}
                          alt={`Match at ${m.timestamp_sec}s`}
                          className="h-12 w-12 shrink-0 rounded-lg border-2 border-emerald-400 object-cover shadow-sm"
                        />
                        <div className="min-w-0 flex-1 text-xs">
                          <p className="font-mono font-bold text-[#0B223E]">
                            @ {m.timestamp_sec}s · Frame {m.frame_number}
                          </p>
                          <p className="mt-0.5 text-[11px] font-semibold text-emerald-700">
                            {(m.similarity * 100).toFixed(1)}% ({m.similarity.toFixed(3)})
                          </p>
                          <p className="mt-0.5 text-[10px] font-medium text-blue-600">
                            Click to seek video →
                          </p>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* All Scanned Distinct Faces Gallery */}
              {result.all_scanned_faces.length > 0 && (
                <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm">
                  <div className="mb-3.5 flex items-center justify-between">
                    <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#0B223E]">
                      <Layers className="h-4 w-4 text-blue-600" />
                      All Detected Face Snapshots
                    </h3>
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-slate-600">
                      {result.all_scanned_faces.length} distinct
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-6">
                    {result.all_scanned_faces.map((face, idx) => (
                      <button
                        key={`${face.frame_number}-${idx}`}
                        type="button"
                        onClick={() => jumpToTimestamp(face.timestamp_sec)}
                        className={`overflow-hidden rounded-xl border p-2 text-left text-[11px] transition-all hover:-translate-y-0.5 hover:shadow-md ${
                          face.is_match
                            ? "border-emerald-500 bg-emerald-50/40 ring-2 ring-emerald-500/15"
                            : "border-slate-200 bg-white hover:border-slate-300"
                        }`}
                      >
                        <img
                          src={sentinelApi.resolveFaceScanAssetUrl(face.crop_url)}
                          alt={`Detected face at ${face.timestamp_sec}s`}
                          className="h-20 w-full rounded-lg object-cover"
                        />
                        <div className="mt-1.5 flex items-center justify-between font-mono text-[10px]">
                          <span className="text-slate-500">{face.timestamp_sec}s</span>
                          <span
                            className={`rounded px-1.5 py-0.5 font-bold ${
                              face.is_match
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-slate-100 text-[#0B223E]"
                            }`}
                          >
                            {(face.similarity * 100).toFixed(0)}%
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
