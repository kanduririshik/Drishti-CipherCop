import React, { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  BellOff,
  Camera as CameraIcon,
  Car,
  Film,
  Layers,
  Play,
  Plug,
  PowerOff,
  ScanFace,
  ShieldAlert,
  Smartphone,
  Square,
  Trash2,
  Upload,
  UserCheck,
  Users,
  Video,
  Volume2,
  VolumeX,
} from "lucide-react";
import { EmptyState } from "../components/EmptyState";
import { ErrorState } from "../components/ErrorState";
import { LoadingSkeleton } from "../components/LoadingSkeleton";
import { PageHeader } from "../components/PageHeader";
import { SeverityBadge } from "../components/SeverityBadge";
import { VideoPlayer } from "../components/VideoPlayer";
import { useAuth } from "../contexts/AuthContext";
import { useToast } from "../contexts/ToastContext";
import { extractApiError, sentinelApi } from "../services/api";
import { alarmAudio } from "../utils/alarmAudio";
import {
  buildFaceAlarmFocus,
  getCachedOperatorLocation,
  savePendingAlarmFocus,
  syncLiveCameraLocation,
} from "../utils/liveLocation";
import type {
  Camera,
  CameraDeviceInfo,
  DetectionRecord,
  LiveCameraStatus,
  TrackSummary,
  VideoJob,
} from "../types";

type MonitoringMode = "live_droidcam" | "actual";

const EMPTY_LIVE_STATUS: LiveCameraStatus = {
  connection_status: "disconnected",
  processing_status: "idle",
  device_index: null,
  device_name: null,
  backend: null,
  linked_camera_id: null,
  linked_camera_code: null,
  width: 0,
  height: 0,
  resolution: "—",
  capture_fps: 0,
  processing_fps: 0,
  frames_captured: 0,
  frames_processed: 0,
  person_count: 0,
  vehicle_count: 0,
  detections_by_class: {},
  active_tracking_ids: [],
  detections: [],
  recent_incidents: [],
  last_error: null,
  connected_at: null,
  last_frame_at: null,
  frame_seq: 0,
  face_detection_enabled: true,
  face_similarity_threshold: 0.50,
  watchlist_count: 0,
  watchlist_targets: [],
  face_detections: [],
  active_face_matches: [],
  last_face_alert: null,
  face_alert_seq: 0,
};

export const LiveMonitoringPage: React.FC = () => {
  const navigate = useNavigate();
  const { operator } = useAuth();
  const { notify } = useToast();

  const [mode, setMode] = useState<MonitoringMode>("live_droidcam");

  // Live DroidCam Hardware & IP Stream State
  const [connectSource, setConnectSource] = useState<"ip" | "webcam">("ip");
  const [phoneIpInput, setPhoneIpInput] = useState<string>(() => {
    try {
      return localStorage.getItem("centrix_droidcam_last_ip") || "";
    } catch {
      return "";
    }
  });
  const [phonePort, setPhonePort] = useState<string>("4747");
  const [devices, setDevices] = useState<CameraDeviceInfo[]>([]);
  const [selectedDeviceIndex, setSelectedDeviceIndex] = useState<number | "">("");
  const [linkedCameraId, setLinkedCameraId] = useState<string>("");
  const [confidenceThreshold] = useState<number>(0.35);
  const [crowdThreshold, setCrowdThreshold] = useState<string>("5");
  const [enableCrowdAlerts, setEnableCrowdAlerts] = useState<boolean>(true);
  const [enableZoneAlerts, setEnableZoneAlerts] = useState<boolean>(true);

  const [liveStatus, setLiveStatus] = useState<LiveCameraStatus>(EMPTY_LIVE_STATUS);
  const [hasLiveFrame, setHasLiveFrame] = useState<boolean>(false);
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [scanningDevices, setScanningDevices] = useState<boolean>(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const liveImgRef = useRef<HTMLImageElement | null>(null);
  const lastBlobUrlRef = useRef<string | null>(null);
  const hasLiveFrameRef = useRef<boolean>(false);

  // Live Multi-Person Facial Watchlist & Alarm State
  const [faceLabelInput, setFaceLabelInput] = useState<string>("");
  const [uploadingFaces, setUploadingFaces] = useState<boolean>(false);
  const [alarmSoundEnabled, setAlarmSoundEnabled] = useState<boolean>(() => !alarmAudio.isMuted());
  const [activeLiveAlarm, setActiveLiveAlarm] = useState<boolean>(false);
  const alarmSoundEnabledRef = useRef<boolean>(!alarmAudio.isMuted());
  const lastHandledAlertSeqRef = useRef<number>(0);
  const faceFileInputRef = useRef<HTMLInputElement | null>(null);

  // Existing Processed Recording State
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [videos, setVideos] = useState<VideoJob[]>([]);
  const [selectedVideo, setSelectedVideo] = useState<VideoJob | null>(null);
  const [detections, setDetections] = useState<DetectionRecord[]>([]);
  const [tracks, setTracks] = useState<TrackSummary[]>([]);
  const [showOverlay, setShowOverlay] = useState(true);
  const [showTrails, setShowTrails] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refreshDevices = useCallback(async () => {
    setScanningDevices(true);
    try {
      const res = await sentinelApi.discoverLiveCameras();
      setDevices(res.devices);
      setSelectedDeviceIndex((prev) => {
        if (prev !== "" && res.devices.some((d) => d.index === prev)) return prev;
        return res.recommended_index !== null ? res.recommended_index : "";
      });
    } catch (err) {
      notify({
        type: "warning",
        title: "Device Scan Failed",
        message: extractApiError(err),
      });
    } finally {
      setScanningDevices(false);
    }
  }, [notify]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [camRes, vidRes, liveSt] = await Promise.all([
        sentinelApi.listCameras(),
        sentinelApi.listVideoJobs(),
        sentinelApi.getLiveCameraStatus().catch(() => EMPTY_LIVE_STATUS),
      ]);
      setCameras(camRes);
      const realCompleted = vidRes.filter((v) => !v.is_demo_data && v.processed_path);
      setVideos(realCompleted);
      setSelectedVideo((prev) => prev ?? realCompleted[0] ?? null);
      lastHandledAlertSeqRef.current = liveSt.face_alert_seq ?? 0;
      setLiveStatus(liveSt);
      if (liveSt.device_index !== null) {
        setSelectedDeviceIndex(liveSt.device_index);
      }
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
    refreshDevices();
  }, [loadData, refreshDevices]);

  // Authenticated WebSocket subscription delivering real-time processed frames & telemetry
  useEffect(() => {
    if (mode !== "live_droidcam" || !operator?.name) return;

    const wsUrl = sentinelApi.buildLiveCameraWsUrl(operator.name);
    let ws: WebSocket | null = null;
    let disposed = false;

    try {
      ws = new WebSocket(wsUrl);
      ws.binaryType = "blob";
      wsRef.current = ws;
      ws.onopen = () => {
        if (!disposed) setWsConnected(true);
      };
      ws.onclose = () => {
        if (!disposed) setWsConnected(false);
      };
      ws.onerror = () => {
        if (!disposed) setWsConnected(false);
      };
      ws.onmessage = (evt) => {
        if (disposed) return;
        if (evt.data instanceof Blob) {
          const nextUrl = URL.createObjectURL(evt.data);
          const img = liveImgRef.current;
          const prevUrl = lastBlobUrlRef.current;
          lastBlobUrlRef.current = nextUrl;
          if (img) {
            img.onload = () => {
              if (prevUrl) URL.revokeObjectURL(prevUrl);
            };
            img.src = nextUrl;
          } else if (prevUrl) {
            URL.revokeObjectURL(prevUrl);
          }
          if (!hasLiveFrameRef.current) {
            hasLiveFrameRef.current = true;
            setHasLiveFrame(true);
          }
          return;
        }
        try {
          const msg = JSON.parse(evt.data as string) as {
            type: string;
            metadata?: LiveCameraStatus;
          };
          if (msg.metadata) {
            const incoming = msg.metadata;
            setLiveStatus(incoming);
            const seq = incoming.face_alert_seq ?? 0;
            if (seq > lastHandledAlertSeqRef.current) {
              lastHandledAlertSeqRef.current = seq;
              setActiveLiveAlarm(true);
              if (alarmSoundEnabledRef.current) {
                alarmAudio.start().catch(() => {});
              }
              const alertInfo = incoming.last_face_alert;
              if (alertInfo) {
                notify({
                  type: "error",
                  title: `FACE MATCH ALERT: ${alertInfo.label}`,
                  message: `Live feed matched ${alertInfo.label} (${Math.round(alertInfo.similarity * 100)}% similarity).`,
                });
              }
            }
            if (incoming.connection_status !== "connected") {
              hasLiveFrameRef.current = false;
              setHasLiveFrame(false);
            }
          }
        } catch {
          // ignore malformed telemetry
        }
      };
    } catch {
      setWsConnected(false);
    }

    return () => {
      disposed = true;
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        ws.close();
      }
      wsRef.current = null;
      if (lastBlobUrlRef.current) {
        URL.revokeObjectURL(lastBlobUrlRef.current);
        lastBlobUrlRef.current = null;
      }
    };
  }, [mode, operator?.name]);

  useEffect(() => {
    if (!selectedVideo) {
      setDetections([]);
      setTracks([]);
      return;
    }
    Promise.all([
      sentinelApi.listVideoDetections(selectedVideo.id, { limit: 1500 }),
      sentinelApi.getVideoTracksAndHeatmap(selectedVideo.id),
    ])
      .then(([detRes, trackRes]) => {
        setDetections(detRes);
        setTracks(trackRes.tracks || []);
      })
      .catch(() => {
        setDetections([]);
        setTracks([]);
      });
  }, [selectedVideo]);

  const handleConnectDroidCam = async () => {
    setBusyAction("connect");
    const cachedLoc = getCachedOperatorLocation();
    void syncLiveCameraLocation();
    try {
      let st: LiveCameraStatus;
      if (connectSource === "ip") {
        const cleaned = phoneIpInput.trim();
        if (!cleaned) {
          notify({
            type: "warning",
            title: "Phone DroidCam IP Required",
            message: "Paste the Wi-Fi IP shown in your phone's DroidCam app (e.g. 192.168.1.45).",
          });
          setBusyAction(null);
          return;
        }
        try {
          localStorage.setItem("centrix_droidcam_last_ip", cleaned);
        } catch {
          // ignore storage errors
        }
        st = await sentinelApi.connectLiveCamera({
          ip_address: cleaned,
          port: Number(phonePort) || 4747,
          linked_camera_id: linkedCameraId ? Number(linkedCameraId) : null,
          latitude: cachedLoc?.latitude,
          longitude: cachedLoc?.longitude,
          location_accuracy_m: cachedLoc?.accuracy_m ?? null,
          location_label: cachedLoc?.label ?? null,
        });
      } else {
        if (selectedDeviceIndex === "") {
          notify({
            type: "warning",
            title: "No Camera Device Selected",
            message: "Click Scan Devices with DroidCam Client running on Windows.",
          });
          setBusyAction(null);
          return;
        }
        const chosen = devices.find((d) => d.index === selectedDeviceIndex);
        st = await sentinelApi.connectLiveCamera({
          device_index: Number(selectedDeviceIndex),
          device_name: chosen?.name,
          linked_camera_id: linkedCameraId ? Number(linkedCameraId) : null,
          preferred_backend: chosen?.backend || "MSMF",
          latitude: cachedLoc?.latitude,
          longitude: cachedLoc?.longitude,
          location_accuracy_m: cachedLoc?.accuracy_m ?? null,
          location_label: cachedLoc?.label ?? null,
        });
      }
      setLiveStatus(st);
      notify({
        type: "success",
        title: `Connected: ${st.device_name}`,
        message: `Live feed verified at ${st.resolution}. Click Start Monitoring for Sentinel YOLO11s + ByteTrack + SMRT-v2.`,
      });
    } catch (err) {
      notify({ type: "error", title: "Camera Connection Failed", message: extractApiError(err) });
    } finally {
      setBusyAction(null);
    }
  };

  const handleStartMonitoring = async () => {
    setBusyAction("start");
    alarmAudio.unlock().catch(() => {});
    const cachedLoc = getCachedOperatorLocation();
    void syncLiveCameraLocation();
    try {
      const parsedCrowd = Number(crowdThreshold);
      const st = await sentinelApi.startLiveMonitoring({
        confidence_threshold: confidenceThreshold,
        crowd_threshold: Number.isFinite(parsedCrowd) && parsedCrowd >= 1 ? parsedCrowd : null,
        enable_crowd: enableCrowdAlerts,
        enable_zones: enableZoneAlerts,
        enable_face_detection: true,
        linked_camera_id: linkedCameraId ? Number(linkedCameraId) : null,
        latitude: cachedLoc?.latitude,
        longitude: cachedLoc?.longitude,
        location_accuracy_m: cachedLoc?.accuracy_m ?? null,
        location_label: cachedLoc?.label ?? null,
      });
      setActiveLiveAlarm(false);
      alarmAudio.stop();
      lastHandledAlertSeqRef.current = st.face_alert_seq ?? lastHandledAlertSeqRef.current;
      setLiveStatus(st);
      notify({
        type: "success",
        title: "AI Monitoring Active",
        message: "Sentinel VisDrone YOLO11s + ByteTrack + SMRT-v2 processing live frames.",
      });
    } catch (err) {
      notify({ type: "error", title: "Failed to Start AI", message: extractApiError(err) });
    } finally {
      setBusyAction(null);
    }
  };

  const handleStopMonitoring = async () => {
    setBusyAction("stop");
    setActiveLiveAlarm(false);
    alarmAudio.stop();
    try {
      await sentinelApi.silenceLiveFaceAlarm().catch(() => null);
      const st = await sentinelApi.stopLiveMonitoring();
      lastHandledAlertSeqRef.current = st.face_alert_seq ?? lastHandledAlertSeqRef.current;
      setLiveStatus(st);
      window.dispatchEvent(new Event("centrix:incidents-updated"));
      notify({
        type: "info",
        title: "AI Monitoring Stopped",
        message: "Camera preview remains connected. You can update watchlist targets and start again.",
      });
    } catch (err) {
      notify({ type: "error", title: "Stop Failed", message: extractApiError(err) });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDisconnectCamera = async () => {
    setBusyAction("disconnect");
    setActiveLiveAlarm(false);
    alarmAudio.stop();
    try {
      await sentinelApi.silenceLiveFaceAlarm().catch(() => null);
      const st = await sentinelApi.disconnectLiveCamera();
      setLiveStatus(st);
      window.dispatchEvent(new Event("centrix:incidents-updated"));
      hasLiveFrameRef.current = false;
      setHasLiveFrame(false);
      if (liveImgRef.current) {
        liveImgRef.current.removeAttribute("src");
      }
      notify({
        type: "info",
        title: "Camera Disconnected",
        message: "Capture stopped and Windows camera handle released.",
      });
    } catch (err) {
      notify({ type: "error", title: "Disconnect Failed", message: extractApiError(err) });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSilenceFaceAlarm = async () => {
    setActiveLiveAlarm(false);
    alarmAudio.stop();
    try {
      const st = await sentinelApi.silenceLiveFaceAlarm();
      lastHandledAlertSeqRef.current = st.face_alert_seq ?? lastHandledAlertSeqRef.current;
      setLiveStatus(st);
      window.dispatchEvent(new Event("centrix:incidents-updated"));
      notify({
        type: "info",
        title: "Alarm Silenced",
        message: "Live alarm stopped. You can continue monitoring or update watchlist targets.",
      });
    } catch {
      // Audio is already stopped locally
    }
  };

  const handleViewAlarmLocation = async () => {
    const cachedOrFreshFix =
      liveStatus.latitude == null ? await syncLiveCameraLocation({ timeoutMs: 2200 }) : getCachedOperatorLocation();
    const alarmFocus = buildFaceAlarmFocus(liveStatus, cachedOrFreshFix);

    setActiveLiveAlarm(false);
    alarmAudio.stop();
    try {
      const st = await sentinelApi.silenceLiveFaceAlarm();
      setLiveStatus(st);
      window.dispatchEvent(new Event("centrix:incidents-updated"));
    } catch {
      // Audio is already stopped locally
    }
    savePendingAlarmFocus(alarmFocus);
    navigate("/geospatial-intelligence?from=live-alarm", { state: { alarmFocus } });
  };

  const handleToggleAlarmSound = async () => {
    const next = !alarmSoundEnabled;
    setAlarmSoundEnabled(next);
    alarmSoundEnabledRef.current = next;
    alarmAudio.setMuted(!next);
    if (next) {
      alarmAudio.unlock().catch(() => {});
      if (activeLiveAlarm) {
        alarmAudio.start().catch(() => {});
      }
    } else {
      setActiveLiveAlarm(false);
      alarmAudio.stop();
      try {
        const st = await sentinelApi.silenceLiveFaceAlarm();
        setLiveStatus(st);
        window.dispatchEvent(new Event("centrix:incidents-updated"));
      } catch {
        // Muted globally
      }
    }
  };

  const handleUploadWatchlistPhotos = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    alarmAudio.unlock().catch(() => {});
    const selected = Array.from(files);
    const rawLabels = faceLabelInput
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const mappedLabels = selected.map((_, idx) => rawLabels[idx] || "");

    setUploadingFaces(true);
    try {
      const res = await sentinelApi.uploadLiveWatchlistPhotos(
        selected,
        mappedLabels.some(Boolean) ? mappedLabels : undefined,
        liveStatus.face_similarity_threshold ?? 0.50
      );
      setLiveStatus(res.status);
      setFaceLabelInput("");
      if (faceFileInputRef.current) {
        faceFileInputRef.current.value = "";
      }
      if (res.added.length > 0) {
        notify({
          type: "success",
          title: `Added ${res.added.length} Face Target(s)`,
          message: `Scanning live feed for: ${res.added.map((a) => a.label).join(", ")}`,
        });
      }
      if (res.errors.length > 0) {
        notify({
          type: "warning",
          title: "Some Photos Skipped",
          message: res.errors.join(" | "),
        });
      }
    } catch (err) {
      notify({
        type: "error",
        title: "Face Upload Failed",
        message: extractApiError(err),
      });
    } finally {
      setUploadingFaces(false);
      if (faceFileInputRef.current) {
        faceFileInputRef.current.value = "";
      }
    }
  };

  const handleRemoveWatchlistTarget = async (targetId: string) => {
    try {
      const st = await sentinelApi.removeLiveWatchlistTarget(targetId);
      setLiveStatus(st);
      if ((st.active_face_matches?.length ?? 0) === 0) {
        setActiveLiveAlarm(false);
        alarmAudio.stop();
      }
    } catch (err) {
      notify({ type: "error", title: "Remove Failed", message: extractApiError(err) });
    }
  };

  const handleClearWatchlist = async () => {
    try {
      await sentinelApi.silenceLiveFaceAlarm().catch(() => null);
      const st = await sentinelApi.clearLiveWatchlist();
      setLiveStatus(st);
      setActiveLiveAlarm(false);
      alarmAudio.stop();
      window.dispatchEvent(new Event("centrix:incidents-updated"));
      notify({ type: "info", title: "Watchlist Cleared", message: "All facial targets removed." });
    } catch (err) {
      notify({ type: "error", title: "Clear Failed", message: extractApiError(err) });
    }
  };

  const handleToggleFaceDetection = async (enabled: boolean) => {
    alarmAudio.unlock().catch(() => {});
    try {
      if (!enabled) {
        await sentinelApi.silenceLiveFaceAlarm().catch(() => null);
      }
      const st = await sentinelApi.updateLiveFaceSettings({ face_detection_enabled: enabled });
      setLiveStatus(st);
      if (!enabled) {
        setActiveLiveAlarm(false);
        alarmAudio.stop();
        window.dispatchEvent(new Event("centrix:incidents-updated"));
      }
    } catch (err) {
      notify({ type: "error", title: "Settings Update Failed", message: extractApiError(err) });
    }
  };

  const handleThresholdChange = async (value: number) => {
    try {
      const st = await sentinelApi.updateLiveFaceSettings({ similarity_threshold: value });
      setLiveStatus(st);
    } catch (err) {
      notify({ type: "error", title: "Threshold Update Failed", message: extractApiError(err) });
    }
  };

  const isConnected = liveStatus.connection_status === "connected";
  const isMonitoring = liveStatus.processing_status === "monitoring";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Live Surveillance & Mobile Feed Console"
        breadcrumbs={["Command Portal", "Live Monitoring"]}
        actions={
          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1 text-xs shadow-sm">
            <button
              type="button"
              onClick={() => setMode("live_droidcam")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 font-semibold transition-all ${
                mode === "live_droidcam"
                  ? "bg-[#0B223E] text-white shadow-sm"
                  : "text-slate-600 hover:text-[#0B223E]"
              }`}
            >
              <Smartphone className="h-3.5 w-3.5" />
              LIVE DROIDCAM
            </button>
            <button
              type="button"
              onClick={() => setMode("actual")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 font-semibold transition-all ${
                mode === "actual"
                  ? "bg-blue-600 text-white shadow-sm"
                  : "text-slate-600 hover:text-[#0B223E]"
              }`}
            >
              <Film className="h-3.5 w-3.5" />
              PROCESSED VIDEOS
            </button>
          </div>
        }
      />

      {loading && <LoadingSkeleton rows={4} />}
      {!loading && error && <ErrorState message={error} onRetry={loadData} />}

      {/* LIVE DROIDCAM REAL-TIME MODE */}
      {!loading && !error && mode === "live_droidcam" && (
        <div className="space-y-5">
          {/* Premium Hardware & Connection Controller */}
          <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_10px_32px_rgba(11,34,62,0.06)]">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-[#0A2240] via-[#0F2E56] to-[#143B6D] px-5 py-3.5 text-white">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/15">
                  <Smartphone className="h-4.5 w-4.5 text-amber-300" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold tracking-tight">
                    DroidCam Phone Virtual Camera Controller
                  </h2>
                  <p className="text-[11px] text-blue-200/85">
                    Stream via Android Wi-Fi IP or Windows DroidCam Virtual Webcam
                  </p>
                </div>
              </div>

              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-[11px] font-bold ${
                  isConnected
                    ? "border-emerald-400/50 bg-emerald-500/20 text-emerald-200"
                    : liveStatus.connection_status === "error"
                      ? "border-red-400/50 bg-red-500/20 text-red-200"
                      : "border-white/20 bg-white/10 text-slate-200"
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    isConnected
                      ? "animate-pulse bg-emerald-400"
                      : liveStatus.connection_status === "error"
                        ? "bg-red-400"
                        : "bg-slate-400"
                  }`}
                />
                CAMERA: {liveStatus.connection_status.toUpperCase()}
              </span>
            </div>

            <div className="space-y-4 p-5">
              {/* Source Switcher Strip */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/80 px-3.5 py-2.5">
                <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs shadow-sm">
                  <button
                    type="button"
                    disabled={isConnected}
                    onClick={() => setConnectSource("ip")}
                    className={`rounded-md px-3 py-1.5 font-semibold transition-all ${
                      connectSource === "ip"
                        ? "bg-blue-600 text-white shadow-sm"
                        : "text-slate-600 hover:text-[#0B223E]"
                    } disabled:opacity-65`}
                  >
                    Phone DroidCam IP (Wi-Fi)
                  </button>
                  <button
                    type="button"
                    disabled={isConnected}
                    onClick={() => setConnectSource("webcam")}
                    className={`rounded-md px-3 py-1.5 font-semibold transition-all ${
                      connectSource === "webcam"
                        ? "bg-blue-600 text-white shadow-sm"
                        : "text-slate-600 hover:text-[#0B223E]"
                    } disabled:opacity-65`}
                  >
                    Laptop Virtual Webcam
                  </button>
                </div>
                <span className="text-[11px] font-medium text-slate-500">
                  {connectSource === "ip"
                    ? "Open DroidCam on Android and enter the Wi-Fi IP shown (default port 4747)."
                    : "Uses the local DroidCam Client virtual webcam installed on Windows."}
                </span>
              </div>

              {/* Connection & Controls Grid */}
              <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-12">
                {connectSource === "ip" ? (
                  <div className="lg:col-span-4">
                    <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                      Phone DroidCam IP / Stream URL
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        disabled={isConnected}
                        value={phoneIpInput}
                        onChange={(e) => setPhoneIpInput(e.target.value)}
                        placeholder="192.168.1.45 or http://...:4747/video"
                        className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-800 shadow-sm focus:border-green-600 focus:outline-none focus:ring-4 focus:ring-green-600/10 disabled:bg-slate-50"
                      />
                      <input
                        type="number"
                        min={1}
                        max={65535}
                        disabled={isConnected}
                        value={phonePort}
                        onChange={(e) => setPhonePort(e.target.value)}
                        title="DroidCam Port (default 4747)"
                        className="w-20 rounded-xl border border-slate-200 bg-white px-2.5 py-2 font-mono text-xs text-slate-800 shadow-sm focus:border-green-600 focus:outline-none disabled:bg-slate-50"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="lg:col-span-4">
                    <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                      Camera Device Selector
                    </label>
                    <div className="flex gap-2">
                      <select
                        value={selectedDeviceIndex}
                        disabled={isConnected}
                        onChange={(e) =>
                          setSelectedDeviceIndex(
                            e.target.value === "" ? "" : Number(e.target.value)
                          )
                        }
                        className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 shadow-sm focus:border-green-600 focus:outline-none disabled:bg-slate-50"
                      >
                        {devices.length === 0 ? (
                          <option value="">No camera devices found</option>
                        ) : (
                          devices.map((d) => (
                            <option key={`${d.backend}-${d.index}`} value={d.index}>
                              #{d.index} — {d.name} {d.is_droidcam ? "(DroidCam)" : ""} [{d.backend}]
                            </option>
                          ))
                        )}
                      </select>
                      <button
                        type="button"
                        disabled={scanningDevices || isConnected}
                        onClick={refreshDevices}
                        title="Re-scan Windows camera devices"
                        className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-[#0B223E] shadow-sm transition-colors hover:bg-slate-100 disabled:opacity-50"
                      >
                        {scanningDevices ? "..." : "Scan"}
                      </button>
                    </div>
                  </div>
                )}

                <div className="lg:col-span-3">
                  <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                    Assign Camera / Zone Profile
                  </label>
                  <select
                    value={linkedCameraId}
                    onChange={(e) => setLinkedCameraId(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 shadow-sm focus:border-green-600 focus:outline-none focus:ring-4 focus:ring-green-600/10"
                  >
                    <option value="">Default Mobile Unit (CAM-DROID-01)</option>
                    {cameras.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code} — {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-wrap items-end gap-2 lg:col-span-5 lg:justify-end">
                  <button
                    type="button"
                    disabled={
                      isConnected ||
                      busyAction !== null ||
                      (connectSource === "webcam" && selectedDeviceIndex === "") ||
                      (connectSource === "ip" && !phoneIpInput.trim())
                    }
                    onClick={handleConnectDroidCam}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#0A2240] via-[#10325E] to-[#174680] px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition-all hover:brightness-110 disabled:opacity-45"
                  >
                    <Plug className="h-3.5 w-3.5 text-amber-300" />
                    {busyAction === "connect"
                      ? "Connecting..."
                      : connectSource === "ip"
                        ? "Connect Phone IP"
                        : "Connect DroidCam"}
                  </button>

                  <button
                    type="button"
                    disabled={!isConnected || isMonitoring || busyAction !== null}
                    onClick={handleStartMonitoring}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-700 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition-all hover:brightness-110 disabled:opacity-45"
                  >
                    <Play className="h-3.5 w-3.5" />
                    {busyAction === "start" ? "Starting AI..." : "Start Monitoring"}
                  </button>

                  <button
                    type="button"
                    disabled={!isMonitoring || busyAction !== null}
                    onClick={handleStopMonitoring}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-900 shadow-sm transition-colors hover:bg-amber-100 disabled:opacity-45"
                  >
                    <Square className="h-3.5 w-3.5" />
                    Stop Monitoring
                  </button>

                  <button
                    type="button"
                    disabled={!isConnected || busyAction !== null}
                    onClick={handleDisconnectCamera}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-700 shadow-sm transition-colors hover:bg-red-100 disabled:opacity-45"
                  >
                    <PowerOff className="h-3.5 w-3.5" />
                    Disconnect
                  </button>
                </div>
              </div>

              {/* Alert Rule Controls (without YOLO Confidence slider) */}
              <div className="flex flex-wrap items-center gap-5 border-t border-slate-100 pt-3 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-[#0B223E]">Crowd Alert Limit:</span>
                  <input
                    type="number"
                    min={1}
                    max={200}
                    value={crowdThreshold}
                    onChange={(e) => setCrowdThreshold(e.target.value)}
                    className="w-16 rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-mono text-xs font-semibold text-slate-800 shadow-sm focus:border-green-600 focus:outline-none"
                  />
                </div>

                <label className="flex cursor-pointer items-center gap-2 font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={enableCrowdAlerts}
                    onChange={(e) => setEnableCrowdAlerts(e.target.checked)}
                    className="h-3.5 w-3.5 rounded accent-blue-600"
                  />
                  <span>Crowd Threshold Alerts</span>
                </label>

                <label className="flex cursor-pointer items-center gap-2 font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={enableZoneAlerts}
                    onChange={(e) => setEnableZoneAlerts(e.target.checked)}
                    className="h-3.5 w-3.5 rounded accent-blue-600"
                  />
                  <span>Restricted-Zone Alerts</span>
                </label>
              </div>
            </div>
          </div>

          {liveStatus.last_error && <ErrorState message={liveStatus.last_error} />}

          {/* LIVE FACIAL MATCH CRITICAL WARNING & ALARM BANNER */}
          {((liveStatus.active_face_matches?.length ?? 0) > 0 || activeLiveAlarm) && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-red-500 bg-gradient-to-r from-red-50 via-rose-50 to-red-50 px-5 py-4 text-xs text-red-950 shadow-md"
            >
              <div className="flex items-center gap-3.5">
                <div className="flex h-10 w-10 shrink-0 animate-pulse items-center justify-center rounded-xl bg-red-600 text-white shadow-md">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div>
                  <p className="font-bold uppercase tracking-wider text-red-700">
                    WARNING: WATCHLIST FACE MATCH DETECTED IN LIVE VIDEO
                  </p>
                  <p className="mt-0.5 text-xs font-medium text-red-900">
                    {(liveStatus.active_face_matches && liveStatus.active_face_matches.length > 0
                      ? liveStatus.active_face_matches
                      : liveStatus.last_face_alert
                        ? [liveStatus.last_face_alert]
                        : []
                    )
                      .map((m) => {
                        const tid =
                          "person_track_id" in m && m.person_track_id != null
                            ? m.person_track_id
                            : "track_id" in m && m.track_id != null
                              ? m.track_id
                              : null;
                        const smrtTag = "smrt_status" in m && m.smrt_status === "bridged" ? " · SMRT" : "";
                        return `${m.label} (${Math.round(m.similarity * 100)}% match${tid != null ? ` · #${tid}` : ""}${smrtTag})`;
                      })
                      .join(" · ")}
                    {liveStatus.last_face_alert?.incident_code
                      ? ` — Logged as ${liveStatus.last_face_alert.incident_code}`
                      : ""}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {(activeLiveAlarm || (liveStatus.active_face_matches?.length ?? 0) > 0) && (
                  <button
                    type="button"
                    onClick={handleSilenceFaceAlarm}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-3.5 py-2 text-xs font-bold text-white shadow-sm hover:bg-red-700"
                  >
                    <BellOff className="h-3.5 w-3.5" />
                    Stop Alarm
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleViewAlarmLocation}
                  className="inline-flex items-center gap-1 rounded-xl border border-red-300 bg-white px-3 py-2 text-xs font-semibold text-red-800 shadow-sm hover:bg-red-100"
                >
                  View Location
                </button>
                {liveStatus.last_face_alert?.incident_code && (
                  <button
                    type="button"
                    onClick={() => navigate("/incidents")}
                    className="inline-flex items-center gap-1 rounded-xl border border-red-300 bg-white px-3 py-2 text-xs font-semibold text-red-800 shadow-sm hover:bg-red-100"
                  >
                    Inspect Alert
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Primary Video Stage (Left 8 cols) + Live Intelligence Stack (Right 4 cols) */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Primary Video Display */}
            <div className="space-y-4 lg:col-span-8">
              <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_14px_40px_rgba(11,34,62,0.08)]">
                <div className="flex flex-wrap items-center justify-between gap-2 bg-gradient-to-r from-[#07172A] via-[#0C2442] to-[#113058] px-5 py-3 text-xs text-white">
                  <div className="flex items-center gap-2.5">
                    <Video className="h-4 w-4 text-sky-300" />
                    <span className="font-mono font-semibold">
                      {liveStatus.device_name
                        ? `${liveStatus.linked_camera_code ?? "CAM-DROID-01"} — ${liveStatus.device_name}`
                        : "NO LIVE CAMERA CONNECTED"}
                    </span>
                    {isMonitoring && (
                      <span className="rounded-full border border-emerald-400/40 bg-emerald-500/20 px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase text-emerald-200">
                        LIVE INFERENCE
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 font-mono text-[11px] text-slate-300">
                    <span>{liveStatus.resolution}</span>
                    <span>
                      {isMonitoring
                        ? `${liveStatus.processing_fps} AI FPS`
                        : isConnected
                          ? `${liveStatus.capture_fps} CAM FPS`
                          : "STANDBY"}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        wsConnected
                          ? "bg-emerald-500/20 text-emerald-300"
                          : "bg-amber-500/20 text-amber-300"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          wsConnected ? "bg-emerald-400" : "bg-amber-400"
                        }`}
                      />
                      WS: {wsConnected ? "LIVE" : "WAIT"}
                    </span>
                  </div>
                </div>

                <div className="relative flex min-h-[400px] items-center justify-center bg-[#060F1A] p-3">
                  <img
                    ref={liveImgRef}
                    alt="Live DroidCam Surveillance Feed"
                    className={
                      hasLiveFrame && isConnected
                        ? "max-h-[500px] w-full rounded-xl object-contain"
                        : "hidden"
                    }
                  />
                  {(!hasLiveFrame || !isConnected) && (
                    <div className="max-w-md rounded-2xl border border-white/10 bg-white/[0.03] p-7 text-center text-slate-300 backdrop-blur-sm">
                      <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-500/15 text-blue-400 ring-1 ring-blue-400/25">
                        <CameraIcon className="h-7 w-7" />
                      </div>
                      <p className="text-sm font-bold text-white">
                        {isConnected ? "Awaiting Camera Frame..." : "DroidCam Feed Disconnected"}
                      </p>
                      <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                        Ensure DroidCam is active on your Android phone, enter its IP or select your
                        virtual webcam above, and click{" "}
                        <strong className="text-slate-200">Connect Phone IP</strong>.
                      </p>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-slate-200/80 bg-white px-4 py-2.5 text-[11px] text-slate-600 shadow-sm">
                <span className="mr-1 font-semibold uppercase tracking-wider text-[#0B223E]">
                  Overlay Legend:
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-medium">
                  <span className="h-2 w-2 rounded-full bg-[#1E5AA8]" /> People
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-medium">
                  <span className="h-2 w-2 rounded-full bg-[#16845B]" /> Vehicles
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 font-semibold text-red-700">
                  <span className="h-2 w-2 rounded-full bg-[#DC2626]" /> Face Match Alert
                </span>
                <span className="ml-auto font-mono font-semibold text-[#0B223E]">
                  #ID = ByteTrack Persistent ID · Confidence Shown Per Box
                </span>
              </div>
            </div>

            {/* Side Panel: Facial Watchlist + Live Statistics + Active Tracking IDs + Alerts */}
            <div className="space-y-4 lg:col-span-4">
              {/* Multi-Person Live Facial Detection Watchlist */}
              <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_10px_30px_rgba(11,34,62,0.06)]">
                <div className="flex items-center justify-between bg-gradient-to-r from-[#0A2240] to-[#143B6D] px-4 py-3 text-white">
                  <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider">
                    <ScanFace className="h-4 w-4 text-amber-300" />
                    Facial Watchlist ({liveStatus.watchlist_count ?? 0})
                  </h3>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleToggleAlarmSound}
                      title={alarmSoundEnabled ? "Mute Alarm Audio" : "Enable Alarm Audio"}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                        alarmSoundEnabled
                          ? "border-blue-300/40 bg-white/15 text-white"
                          : "border-white/20 bg-white/5 text-slate-300"
                      }`}
                    >
                      {alarmSoundEnabled ? (
                        <>
                          <Volume2 className="h-3 w-3 text-amber-300" /> Alarm ON
                        </>
                      ) : (
                        <>
                          <VolumeX className="h-3 w-3" /> Muted
                        </>
                      )}
                    </button>
                    <label className="inline-flex cursor-pointer items-center gap-1 text-[10px] font-semibold text-blue-100">
                      <input
                        type="checkbox"
                        checked={liveStatus.face_detection_enabled ?? true}
                        onChange={(e) => handleToggleFaceDetection(e.target.checked)}
                        className="accent-amber-400"
                      />
                      Active
                    </label>
                  </div>
                </div>

                <div className="space-y-3 p-4 text-xs">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={faceLabelInput}
                      onChange={(e) => setFaceLabelInput(e.target.value)}
                      placeholder="Optional name(s) e.g. Person 1, Person 2"
                      className="min-w-0 flex-1 rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-800 shadow-sm focus:border-green-600 focus:outline-none"
                    />
                    <input
                      ref={faceFileInputRef}
                      type="file"
                      multiple
                      accept="image/jpeg,image/png,image/webp,image/bmp"
                      onChange={(e) => handleUploadWatchlistPhotos(e.target.files)}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={uploadingFaces}
                      onClick={() => faceFileInputRef.current?.click()}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#0A2240] to-[#174680] px-3 py-2 text-xs font-semibold text-white shadow-sm hover:brightness-110 disabled:opacity-60"
                    >
                      <Upload className="h-3.5 w-3.5 text-amber-300" />
                      {uploadingFaces ? "Adding..." : "Upload Face(s)"}
                    </button>
                  </div>

                  <p className="text-[11px] leading-relaxed text-slate-500">
                    Upload 1 or more target reference photos while surveillance runs. Exact matches
                    trigger a red frame box, warning banner, and alarm.
                  </p>

                  <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-2.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-[#0B223E]">
                        Match Sensitivity Threshold
                      </span>
                      <span className="rounded bg-white px-2 py-0.5 font-mono font-bold text-[#0B223E] ring-1 ring-slate-200">
                        {Math.round((liveStatus.face_similarity_threshold ?? 0.50) * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.35}
                      max={0.75}
                      step={0.01}
                      value={liveStatus.face_similarity_threshold ?? 0.50}
                      onChange={(e) => handleThresholdChange(Number(e.target.value))}
                      className="mt-1.5 w-full cursor-pointer accent-blue-600"
                    />
                  </div>

                  {(liveStatus.watchlist_targets?.length ?? 0) > 0 ? (
                    <div className="space-y-2 border-t border-slate-100 pt-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold text-[#0B223E]">
                          Active Targets ({liveStatus.watchlist_targets?.length})
                        </span>
                        <button
                          type="button"
                          onClick={handleClearWatchlist}
                          className="text-[11px] font-semibold text-red-600 hover:underline"
                        >
                          Clear All
                        </button>
                      </div>
                      <div className="max-h-52 space-y-2 overflow-y-auto pr-0.5">
                        {liveStatus.watchlist_targets?.map((target) => {
                          const liveHit = liveStatus.active_face_matches?.find(
                            (m) => m.target_id === target.target_id
                          );
                          return (
                            <div
                              key={target.target_id}
                              className={`flex items-center justify-between gap-2 rounded-xl border p-2.5 transition-all ${
                                liveHit
                                  ? "border-red-500 bg-red-50 shadow-sm ring-2 ring-red-500/20"
                                  : "border-slate-200 bg-slate-50/60"
                              }`}
                            >
                              <div className="flex min-w-0 items-center gap-2.5">
                                <img
                                  src={sentinelApi.resolveFaceScanAssetUrl(target.preview_url)}
                                  alt={target.label}
                                  className={`h-10 w-10 shrink-0 rounded-lg border object-cover ${
                                    liveHit ? "border-red-600" : "border-slate-200"
                                  }`}
                                />
                                <div className="min-w-0">
                                  <p className="truncate text-xs font-bold text-[#0B223E]">
                                    {target.label}
                                  </p>
                                  {liveHit ? (
                                    <div className="space-y-0.5">
                                      <p className="flex items-center gap-1 font-mono text-[10px] font-bold text-red-700">
                                        <UserCheck className="h-3 w-3" />
                                        MATCHED {Math.round(liveHit.similarity * 100)}%
                                        {(liveHit.person_track_id ?? liveHit.track_id) != null
                                          ? ` · #${liveHit.person_track_id ?? liveHit.track_id}`
                                          : ""}
                                        {liveHit.smrt_status === "bridged" ? " · SMRT" : ""}
                                      </p>
                                      {liveHit.proximity && (
                                        <p className="font-mono text-[9px] text-red-800/80">
                                          {liveHit.proximity.zone.replace(/_/g, " ")} · {liveHit.proximity.yaw_guidance.replace(/_/g, " ")}
                                        </p>
                                      )}
                                    </div>
                                  ) : (
                                    <p className="font-mono text-[10px] text-slate-500">
                                      {target.match_count > 0
                                        ? `Hits: ${target.match_count} · Best ${Math.round(target.last_similarity * 100)}%`
                                        : isMonitoring
                                          ? "Scanning live stream..."
                                          : "Ready for monitoring"}
                                    </p>
                                  )}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleRemoveWatchlistTarget(target.target_id)}
                                title="Remove person from watchlist"
                                className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-red-100 hover:text-red-700"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-3 py-3 text-center text-[11px] text-slate-500">
                      No person faces uploaded yet. Upload reference photos to enable live alarms.
                    </div>
                  )}
                </div>
              </div>

              {/* Real-Time Detection Counters */}
              <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-[0_10px_30px_rgba(11,34,62,0.06)]">
                <h3 className="flex items-center gap-2 border-b border-slate-100 pb-2.5 text-xs font-bold uppercase tracking-wider text-[#0B223E]">
                  <Layers className="h-4 w-4 text-blue-600" />
                  Live Frame Statistics
                </h3>
                <div className="mt-3 grid grid-cols-2 gap-2.5 text-xs">
                  <div className="rounded-xl border border-slate-200/80 border-t-4 border-t-blue-600 bg-slate-50/60 p-3">
                    <div className="flex items-center justify-between text-slate-500">
                      <span className="text-[10px] font-bold uppercase">People</span>
                      <Users className="h-3.5 w-3.5 text-blue-600" />
                    </div>
                    <p className="mt-1 font-mono text-2xl font-extrabold text-[#0B223E]">
                      {liveStatus.person_count}
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-200/80 border-t-4 border-t-emerald-600 bg-slate-50/60 p-3">
                    <div className="flex items-center justify-between text-slate-500">
                      <span className="text-[10px] font-bold uppercase">Vehicles</span>
                      <Car className="h-3.5 w-3.5 text-emerald-600" />
                    </div>
                    <p className="mt-1 font-mono text-2xl font-extrabold text-[#0B223E]">
                      {liveStatus.vehicle_count}
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-200/80 bg-white p-3">
                    <span className="block text-[10px] font-bold uppercase text-slate-500">
                      Processing FPS
                    </span>
                    <p className="mt-1 font-mono text-lg font-extrabold text-[#0B223E]">
                      {liveStatus.processing_fps} FPS
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-200/80 bg-white p-3">
                    <span className="block text-[10px] font-bold uppercase text-slate-500">
                      Resolution
                    </span>
                    <p className="mt-1 font-mono text-lg font-extrabold text-[#0B223E]">
                      {liveStatus.resolution}
                    </p>
                  </div>
                </div>

                {/* Active Tracking IDs */}
                <div className="mt-3 border-t border-slate-100 pt-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#0B223E]">
                      Active ByteTrack IDs ({liveStatus.active_tracking_ids.length})
                    </span>
                    <span className="font-mono text-[10px] text-slate-500">
                      Frames: {liveStatus.frames_processed}
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {liveStatus.active_tracking_ids.length === 0 ? (
                      <span className="text-[11px] text-slate-500">No active tracked objects</span>
                    ) : (
                      liveStatus.active_tracking_ids.slice(0, 20).map((tid) => (
                        <span
                          key={tid}
                          className="rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 font-mono text-[10px] font-bold text-blue-700"
                        >
                          #{tid}
                        </span>
                      ))
                    )}
                  </div>
                </div>

                {/* Current Detections Breakdown */}
                <div className="mt-3 border-t border-slate-100 pt-3">
                  <p className="mb-1.5 text-xs font-semibold text-[#0B223E]">
                    Current Frame Detections ({liveStatus.detections.length})
                  </p>
                  <div className="max-h-36 divide-y divide-slate-100 overflow-y-auto text-xs">
                    {liveStatus.detections.length === 0 ? (
                      <p className="py-3 text-center text-[11px] text-slate-500">
                        {isMonitoring
                          ? "No objects detected in current frame"
                          : "Start AI monitoring to detect objects"}
                      </p>
                    ) : (
                      liveStatus.detections.map((d, idx) => (
                        <div
                          key={`${d.tracking_id ?? idx}-${idx}`}
                          className="flex justify-between py-1.5"
                        >
                          <span>
                            <span className="font-semibold capitalize">{d.object_class}</span>{" "}
                            <span className="font-mono text-blue-600">
                              {d.tracking_id != null ? `#${d.tracking_id}` : ""}
                            </span>
                          </span>
                          <span className="font-mono font-bold text-[#0B223E]">
                            {Math.round(d.confidence * 100)}%
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>

              {/* Active Surveillance Alerts Generated from Live Feed */}
              <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-[0_10px_30px_rgba(11,34,62,0.06)]">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                  <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#0B223E]">
                    <ShieldAlert className="h-4 w-4 text-red-600" />
                    Live Generated Alerts ({liveStatus.recent_incidents.length})
                  </h3>
                  <button
                    type="button"
                    onClick={() => navigate("/incidents")}
                    className="text-[11px] font-semibold text-blue-600 hover:underline"
                  >
                    Review Queue →
                  </button>
                </div>

                <div className="mt-2 max-h-48 divide-y divide-slate-100 overflow-y-auto text-xs">
                  {liveStatus.recent_incidents.length === 0 ? (
                    <p className="py-4 text-center text-[11px] text-slate-500">
                      No crowd threshold or restricted-zone incidents triggered yet.
                    </p>
                  ) : (
                    liveStatus.recent_incidents.map((inc) => (
                      <button
                        key={inc.id}
                        type="button"
                        onClick={() => navigate(`/incidents?selected=${inc.id}`)}
                        className="block w-full rounded-lg px-2 py-2 text-left transition-colors hover:bg-slate-50"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[11px] font-bold text-[#0B223E]">
                            {inc.incident_code}
                          </span>
                          <SeverityBadge severity={inc.priority} />
                        </div>
                        <p className="mt-0.5 truncate text-xs font-medium text-slate-700">
                          {inc.title}
                        </p>
                      </button>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* PROCESSED VIDEOS PLAYBACK MODE */}
      {!loading && !error && mode === "actual" && (
        <div className="space-y-5">
          {videos.length === 0 ? (
            <div className="rounded-2xl border border-slate-200/90 bg-white p-8 shadow-sm">
              <EmptyState
                title="No Processed Surveillance Recordings"
                description="Upload an authorized surveillance recording in Video Surveillance to inspect processed playback here."
              />
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="space-y-4 lg:col-span-8">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/90 bg-white p-4 text-xs shadow-sm">
                  <div className="flex flex-1 items-center gap-2.5">
                    <label className="font-bold uppercase tracking-wider text-[#0B223E]">
                      Recording:
                    </label>
                    <select
                      value={selectedVideo?.id ?? ""}
                      onChange={(e) =>
                        setSelectedVideo(
                          videos.find((v) => v.id === Number(e.target.value)) ?? null
                        )
                      }
                      className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 shadow-sm focus:border-green-600 focus:outline-none"
                    >
                      {videos.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.job_code} — {v.title} ({v.original_filename})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex items-center gap-3">
                    <label className="flex cursor-pointer items-center gap-1.5 font-medium text-slate-700">
                      <input
                        type="checkbox"
                        checked={showOverlay}
                        onChange={(e) => setShowOverlay(e.target.checked)}
                        className="accent-blue-600"
                      />
                      <span>Boxes</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5 font-medium text-slate-700">
                      <input
                        type="checkbox"
                        checked={showTrails}
                        onChange={(e) => setShowTrails(e.target.checked)}
                        className="accent-blue-600"
                      />
                      <span>Trails ({tracks.length})</span>
                    </label>
                  </div>
                </div>

                {selectedVideo && (
                  <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white p-4 shadow-[0_12px_36px_rgba(11,34,62,0.07)]">
                    <VideoPlayer
                      src={sentinelApi.getProcessedVideoUrl(selectedVideo.id)}
                      title={`PROCESSED RECORDING: ${selectedVideo.job_code}`}
                      badgeText="ACTUAL MODEL INFERENCE"
                      detections={detections}
                      tracks={tracks}
                      sourceWidth={selectedVideo.width}
                      sourceHeight={selectedVideo.height}
                      showDetectionOverlay={showOverlay}
                      showTrails={showTrails}
                    />
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-slate-200/80 bg-white px-4 py-2.5 text-[11px] text-slate-600 shadow-sm">
                  <span className="mr-1 font-semibold uppercase tracking-wider text-[#0B223E]">
                    Legend:
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-medium">
                    <span className="h-2 w-2 rounded-full bg-[#1E5AA8]" /> People
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-medium">
                    <span className="h-2 w-2 rounded-full bg-[#16845B]" /> Cars
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-medium">
                    <span className="h-2 w-2 rounded-full bg-[#D99A23]" /> Buses
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-medium">
                    <span className="h-2 w-2 rounded-full bg-[#C83D45]" /> Trucks
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-medium">
                    <span className="h-2 w-2 rounded-full bg-[#0F766E]" /> Bikes
                  </span>
                  <span className="ml-auto font-mono font-semibold text-[#0B223E]">
                    #ID = ByteTrack Persistent ID
                  </span>
                </div>
              </div>

              <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-sm lg:col-span-4">
                <div className="bg-gradient-to-r from-[#0A2240] to-[#143B6D] px-4 py-3 text-white">
                  <h3 className="text-xs font-bold uppercase tracking-wider">
                    Persisted Detections ({detections.length}) · Tracks ({tracks.length})
                  </h3>
                </div>
                <div className="max-h-[420px] divide-y divide-slate-100 overflow-y-auto p-4 text-xs">
                  {detections.slice(0, 80).map((d) => (
                    <div key={d.id} className="flex items-center justify-between py-2">
                      <div>
                        <span className="font-semibold capitalize text-slate-800">
                          {d.object_class}
                        </span>{" "}
                        <span className="font-mono text-blue-600">
                          {d.tracking_id != null ? `#${d.tracking_id}` : "(untracked)"}
                        </span>
                        <p className="font-mono text-[10px] text-slate-500">
                          Frame {d.frame_number} · {d.timestamp_sec.toFixed(2)}s
                        </p>
                      </div>
                      <span className="font-mono font-bold text-[#0B223E]">
                        {Math.round(d.confidence * 100)}%
                      </span>
                    </div>
                  ))}
                  {detections.length === 0 && (
                    <p className="py-6 text-center text-slate-500">
                      No objects detected in this recording at the configured threshold.
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
