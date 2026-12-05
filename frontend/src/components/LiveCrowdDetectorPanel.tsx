import React, { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  BellOff,
  Camera as CameraIcon,
  Car,
  MapPin,
  Minus,
  Play,
  Plug,
  Plus,
  PowerOff,
  Radio,
  Smartphone,
  Square,
  Users,
  Video,
  Volume2,
  VolumeX,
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
import { ErrorState } from "./ErrorState";
import { useAuth } from "../contexts/AuthContext";
import { useToast } from "../contexts/ToastContext";
import { extractApiError, sentinelApi } from "../services/api";
import type { CameraDeviceInfo, LiveCameraStatus } from "../types";
import { alarmAudio } from "../utils/alarmAudio";
import {
  buildCrowdAlarmFocus,
  getCachedOperatorLocation,
  savePendingAlarmFocus,
  syncLiveCameraLocation,
} from "../utils/liveLocation";

interface LiveTimelineSample {
  time: string;
  person_count: number;
  vehicle_count: number;
}

const INITIAL_STATUS: LiveCameraStatus = {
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
  peak_person_count: 0,
  crowd_threshold: 5,
  enable_crowd: true,
  crowd_exceeded: false,
  crowd_density_level: "low",
  crowd_alert_seq: 0,
  last_crowd_alert: null,
  detections_by_class: {},
  active_tracking_ids: [],
  detections: [],
  recent_incidents: [],
  last_error: null,
  connected_at: null,
  last_frame_at: null,
  frame_seq: 0,
};

const QUICK_LIMITS = [3, 5, 10, 20, 50];

export const LiveCrowdDetectorPanel: React.FC = () => {
  const navigate = useNavigate();
  const { operator } = useAuth();
  const { notify } = useToast();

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
  const [scanningDevices, setScanningDevices] = useState<boolean>(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [confidenceThreshold, setConfidenceThreshold] = useState<number>(0.25);
  const [crowdThresholdInput, setCrowdThresholdInput] = useState<string>("5");
  const [liveStatus, setLiveStatus] = useState<LiveCameraStatus>(INITIAL_STATUS);
  const [timeline, setTimeline] = useState<LiveTimelineSample[]>([]);

  const [hasLiveFrame, setHasLiveFrame] = useState<boolean>(false);
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [alarmSoundEnabled, setAlarmSoundEnabled] = useState<boolean>(() => !alarmAudio.isMuted());
  const [activeCrowdAlarm, setActiveCrowdAlarm] = useState<boolean>(false);

  const wsRef = useRef<WebSocket | null>(null);
  const liveImgRef = useRef<HTMLImageElement | null>(null);
  const lastBlobUrlRef = useRef<string | null>(null);
  const hasLiveFrameRef = useRef<boolean>(false);
  const alarmSoundEnabledRef = useRef<boolean>(!alarmAudio.isMuted());
  const lastCrowdAlertSeqRef = useRef<number>(0);
  const prevExceededRef = useRef<boolean>(false);
  const silencedUntilRef = useRef<number>(0);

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

  const syncInitialStatus = useCallback(async () => {
    try {
      const st = await sentinelApi.getLiveCameraStatus();
      setLiveStatus(st);
      lastCrowdAlertSeqRef.current = st.crowd_alert_seq ?? 0;
      if (typeof st.crowd_threshold === "number" && st.crowd_threshold >= 1) {
        setCrowdThresholdInput(String(st.crowd_threshold));
      }
      if (st.device_index !== null) {
        setSelectedDeviceIndex(st.device_index);
      }
      if (st.crowd_exceeded) {
        setActiveCrowdAlarm(true);
      }
    } catch {
      // ignore if disconnected on first load
    }
  }, []);

  useEffect(() => {
    syncInitialStatus();
    refreshDevices();
  }, [syncInitialStatus, refreshDevices]);

  useEffect(() => {
    if (!operator?.name) return;
    const wsUrl = sentinelApi.buildLiveCameraWsUrl(operator.name);
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let retryCount = 0;
    let disposed = false;

    const connectWs = () => {
      if (disposed) return;
      try {
        const socket = new WebSocket(wsUrl);
        socket.binaryType = "blob";
        ws = socket;
        wsRef.current = socket;

        socket.onopen = () => {
          if (disposed) return;
          retryCount = 0;
          setWsConnected(true);
        };
        socket.onclose = (evt) => {
          if (disposed) return;
          setWsConnected(false);
          if (wsRef.current === socket) wsRef.current = null;
          if (evt.code === 1008 || evt.code === 1000 || retryCount >= 5) return;
          const delayMs = Math.min(15000, 1500 * Math.pow(2, retryCount));
          retryCount += 1;
          if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
          reconnectTimer = window.setTimeout(connectWs, delayMs);
        };
        socket.onerror = () => {
          if (!disposed) setWsConnected(false);
        };
        socket.onmessage = (evt) => {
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

              const monitoringNow = incoming.processing_status === "monitoring";
              const limitNow = Math.max(1, incoming.crowd_threshold ?? 5);
              const countNow = incoming.person_count ?? 0;

              if (monitoringNow) {
                const nowLabel = new Date().toLocaleTimeString([], {
                  hour12: false,
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                });
                setTimeline((prev) => [
                  ...prev.slice(-39),
                  {
                    time: nowLabel,
                    person_count: countNow,
                    vehicle_count: incoming.vehicle_count ?? 0,
                  },
                ]);
              }

              if (monitoringNow && countNow < limitNow) {
                silencedUntilRef.current = 0;
              }

              const wasExceeded = prevExceededRef.current;
              const exceededNow = Boolean(monitoringNow && (incoming.crowd_exceeded || countNow >= limitNow));
              const cSeq = incoming.crowd_alert_seq ?? 0;
              const seqIncreased = cSeq > lastCrowdAlertSeqRef.current;
              if (seqIncreased) {
                lastCrowdAlertSeqRef.current = cSeq;
              }
              const newlyExceeded = exceededNow && !wasExceeded;
              prevExceededRef.current = exceededNow;

              if ((seqIncreased || newlyExceeded) && Date.now() >= silencedUntilRef.current) {
                setActiveCrowdAlarm(true);
                if (alarmSoundEnabledRef.current) {
                  alarmAudio.start().catch(() => {});
                }
                const cAlert = incoming.last_crowd_alert;
                notify({
                  type: "error",
                  title: "CROWD LIMIT EXCEEDED",
                  message: cAlert
                    ? `${cAlert.person_count} people detected (limit ${cAlert.crowd_threshold}).`
                    : `${countNow} people detected on live feed (limit ${limitNow}).`,
                });
              } else if (wasExceeded && !exceededNow) {
                setActiveCrowdAlarm(false);
                alarmAudio.stop();
              }
            }
          } catch {
            // ignore non-json frames
          }
        };
      } catch {
        if (!disposed) {
          setWsConnected(false);
          if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
          reconnectTimer = window.setTimeout(connectWs, 1500);
        }
      }
    };

    connectWs();

    return () => {
      disposed = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      if (ws && ws.readyState < WebSocket.CLOSING) {
        ws.close();
      }
      wsRef.current = null;
      if (lastBlobUrlRef.current) {
        URL.revokeObjectURL(lastBlobUrlRef.current);
        lastBlobUrlRef.current = null;
      }
      alarmAudio.stop();
    };
  }, [operator?.name, notify]);

  const isConnected = liveStatus.connection_status === "connected";
  const isMonitoring = liveStatus.processing_status === "monitoring";
  const activeLimit = liveStatus.crowd_threshold ?? Math.max(1, Number(crowdThresholdInput) || 5);
  const crowdExceeded = Boolean(isMonitoring && (liveStatus.crowd_exceeded || liveStatus.person_count >= activeLimit));

  const parsedLimit = (): number => {
    const n = Math.round(Number(crowdThresholdInput));
    return Number.isFinite(n) ? Math.max(1, Math.min(500, n)) : 5;
  };

  const applyCrowdLimit = async (nextLimit: number) => {
    const clamped = Math.max(1, Math.min(500, Math.round(nextLimit)));
    setCrowdThresholdInput(String(clamped));
    alarmAudio.unlock().catch(() => {});
    if (!isMonitoring) return;
    try {
      const st = await sentinelApi.updateLiveCrowdSettings({ crowd_threshold: clamped });
      setLiveStatus(st);
      if (st.processing_status === "monitoring" && st.person_count >= clamped && Date.now() >= silencedUntilRef.current) {
        setActiveCrowdAlarm(true);
        prevExceededRef.current = true;
        if (alarmSoundEnabledRef.current) {
          alarmAudio.start().catch(() => {});
        }
      }
      notify({
        type: "info",
        title: "Crowd Limit Updated",
        message: `Live alarm limit set to ${clamped} person(s).`,
      });
    } catch (err) {
      notify({ type: "error", title: "Limit Update Failed", message: extractApiError(err) });
    }
  };

  const handleConfidenceChange = async (nextConf: number) => {
    setConfidenceThreshold(nextConf);
    if (!isMonitoring) return;
    try {
      const st = await sentinelApi.updateLiveCrowdSettings({ confidence_threshold: nextConf });
      setLiveStatus(st);
    } catch {
      // non-fatal slider update
    }
  };

  const handleConnect = async () => {
    if (connectSource === "ip") {
      const trimmed = phoneIpInput.trim();
      if (!trimmed) {
        notify({
          type: "warning",
          title: "Enter Phone DroidCam IP",
          message: "Type the Wi-Fi IP shown in the DroidCam app on your phone (e.g., 192.168.1.45).",
        });
        return;
      }
      try {
        localStorage.setItem("centrix_droidcam_last_ip", trimmed);
      } catch {
        // ignore storage restrictions
      }
    } else if (selectedDeviceIndex === "") {
      notify({ type: "warning", title: "Select a Webcam", message: "Choose a camera device first." });
      return;
    }

    alarmAudio.unlock().catch(() => {});
    setBusyAction("connect");
    const cachedLoc = getCachedOperatorLocation();
    void syncLiveCameraLocation();
    try {
      let st: LiveCameraStatus;
      if (connectSource === "ip") {
        st = await sentinelApi.connectLiveCamera({
          ip_address: phoneIpInput.trim(),
          port: Math.max(1, Number(phonePort) || 4747),
          latitude: cachedLoc?.latitude,
          longitude: cachedLoc?.longitude,
          location_accuracy_m: cachedLoc?.accuracy_m ?? null,
          location_label: cachedLoc?.label ?? null,
        });
      } else {
        const chosen = devices.find((d) => d.index === selectedDeviceIndex);
        st = await sentinelApi.connectLiveCamera({
          device_index: Number(selectedDeviceIndex),
          device_name: chosen?.name,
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
        title: `DroidCam Linked (${st.device_name})`,
        message: `Live feed ready at ${st.resolution}. Click Start Crowd Detection.`,
      });
    } catch (err) {
      notify({ type: "error", title: "Camera Connection Failed", message: extractApiError(err) });
    } finally {
      setBusyAction(null);
    }
  };

  const handleStartCrowdDetector = async () => {
    setBusyAction("start");
    alarmAudio.unlock().catch(() => {});
    prevExceededRef.current = false;
    silencedUntilRef.current = 0;
    setActiveCrowdAlarm(false);
    const limit = parsedLimit();
    setCrowdThresholdInput(String(limit));
    setTimeline([]);
    const cachedLoc = getCachedOperatorLocation();
    void syncLiveCameraLocation();
    try {
      const st = await sentinelApi.startLiveMonitoring({
        confidence_threshold: confidenceThreshold,
        crowd_threshold: limit,
        enable_crowd: true,
        enable_zones: true,
        enable_face_detection: false,
        latitude: cachedLoc?.latitude,
        longitude: cachedLoc?.longitude,
        location_accuracy_m: cachedLoc?.accuracy_m ?? null,
        location_label: cachedLoc?.label ?? null,
      });
      setLiveStatus(st);
      notify({
        type: "success",
        title: "Live Crowd Detector Active",
        message: `Counting people via Sentinel VisDrone YOLO11s (alarm at >= ${limit} persons).`,
      });
    } catch (err) {
      notify({ type: "error", title: "Failed to Start Crowd Detector", message: extractApiError(err) });
    } finally {
      setBusyAction(null);
    }
  };

  const handleStopCrowdDetector = async () => {
    const wasAlarmActive = Boolean(activeCrowdAlarm || crowdExceeded || liveStatus.last_crowd_alert);
    const cachedOrFreshFix =
      liveStatus.latitude == null ? await syncLiveCameraLocation({ timeoutMs: 1800 }) : getCachedOperatorLocation();
    const alarmFocus = wasAlarmActive
      ? buildCrowdAlarmFocus(liveStatus, cachedOrFreshFix, activeLimit)
      : null;

    setBusyAction("stop");
    prevExceededRef.current = false;
    silencedUntilRef.current = 0;
    setActiveCrowdAlarm(false);
    alarmAudio.stop();
    try {
      await sentinelApi.silenceLiveCrowdAlarm().catch(() => null);
      const st = await sentinelApi.stopLiveMonitoring();
      setLiveStatus(st);
      if (alarmFocus) {
        savePendingAlarmFocus(alarmFocus);
        navigate("/geospatial-intelligence?from=crowd-alarm", { state: { alarmFocus } });
        return;
      }
      notify({ type: "info", title: "Live Crowd Detection Stopped" });
    } catch (err) {
      notify({ type: "error", title: "Stop Failed", message: extractApiError(err) });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDisconnect = async () => {
    setBusyAction("disconnect");
    setActiveCrowdAlarm(false);
    alarmAudio.stop();
    try {
      const st = await sentinelApi.disconnectLiveCamera();
      setLiveStatus(st);
      hasLiveFrameRef.current = false;
      setHasLiveFrame(false);
      setTimeline([]);
      notify({ type: "info", title: "Camera Disconnected" });
    } catch (err) {
      notify({ type: "error", title: "Disconnect Failed", message: extractApiError(err) });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSeeLocation = async () => {
    const freshFix = await syncLiveCameraLocation({ timeoutMs: 2500 }).catch(() => null);
    const fix = freshFix || getCachedOperatorLocation();
    const lat = liveStatus.latitude ?? fix?.latitude ?? null;
    const lon = liveStatus.longitude ?? fix?.longitude ?? null;
    navigate("/geospatial-intelligence?from=live-crowd", {
      state: {
        liveCrowdFocus: {
          latitude: lat,
          longitude: lon,
          locationLabel: liveStatus.location_label || fix?.label || null,
          personCount: liveStatus.person_count ?? 0,
        },
      },
    });
  };

  const handleSilenceCrowdAlarm = async () => {
    const cachedOrFreshFix =
      liveStatus.latitude == null ? await syncLiveCameraLocation({ timeoutMs: 2200 }) : getCachedOperatorLocation();
    const alarmFocus = buildCrowdAlarmFocus(liveStatus, cachedOrFreshFix, activeLimit);

    silencedUntilRef.current = Date.now() + 20000;
    setActiveCrowdAlarm(false);
    alarmAudio.stop();
    try {
      const st = await sentinelApi.silenceLiveCrowdAlarm();
      setLiveStatus(st);
      window.dispatchEvent(new Event("centrix:incidents-updated"));
    } catch (err) {
      notify({ type: "error", title: "Silence Failed", message: extractApiError(err) });
    }
    savePendingAlarmFocus(alarmFocus);
    navigate("/geospatial-intelligence?from=crowd-alarm", { state: { alarmFocus } });
  };

  const toggleAlarmSound = () => {
    const next = !alarmSoundEnabled;
    alarmSoundEnabledRef.current = next;
    setAlarmSoundEnabled(next);
    alarmAudio.setMuted(!next);
    if (next) {
      alarmAudio.unlock().catch(() => {});
    }
  };

  return (
    <div className="space-y-5">
      {/* Hardware DroidCam Link & Crowd Threshold Control Card */}
      <div className="rounded-lg border border-sentinel-border bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sentinel-border pb-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-sentinel-navy">
              <Radio className="h-4 w-4 text-emerald-600" />
              Live Crowd Detector — DroidCam &amp; Webcam Feed
            </h2>
            <p className="mt-0.5 text-xs text-sentinel-muted">
              Link your phone via DroidCam to run real-time crowd headcount, adjust the warning threshold dynamically, and trigger an audible alarm when crowd density spikes.
            </p>
          </div>

          <button
            type="button"
            onClick={toggleAlarmSound}
            className={`inline-flex items-center gap-1.5 rounded border px-3 py-1.5 text-xs font-bold transition ${
              alarmSoundEnabled
                ? "border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                : "border-slate-300 bg-slate-100 text-slate-600 hover:bg-slate-200"
            }`}
          >
            {alarmSoundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            Alarm Sound: {alarmSoundEnabled ? "ON" : "MUTED"}
          </button>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left: DroidCam / Camera Link */}
          <div className="space-y-3 rounded-lg border border-sentinel-border bg-sentinel-bg p-4 lg:col-span-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-sentinel-navy">
                1. Link DroidCam / Camera
              </span>
              <div className="inline-flex overflow-hidden rounded border border-sentinel-border bg-white text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => setConnectSource("ip")}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 ${
                    connectSource === "ip" ? "bg-sentinel-navy text-white" : "text-sentinel-text"
                  }`}
                >
                  <Smartphone className="h-3 w-3" />
                  Phone IP (Wi-Fi)
                </button>
                <button
                  type="button"
                  onClick={() => setConnectSource("webcam")}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 ${
                    connectSource === "webcam" ? "bg-sentinel-navy text-white" : "text-sentinel-text"
                  }`}
                >
                  <CameraIcon className="h-3 w-3" />
                  Laptop Webcam
                </button>
              </div>
            </div>

            {connectSource === "ip" ? (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                <div className="sm:col-span-3">
                  <label className="block text-[11px] font-semibold text-sentinel-navy">
                    Phone DroidCam IP or URL
                  </label>
                  <input
                    type="text"
                    value={phoneIpInput}
                    disabled={isConnected}
                    onChange={(e) => setPhoneIpInput(e.target.value)}
                    placeholder="e.g. 192.168.1.45"
                    className="mt-1 w-full rounded border border-sentinel-border bg-white px-2.5 py-1.5 font-mono text-xs text-sentinel-navy disabled:opacity-60"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-sentinel-navy">Port</label>
                  <input
                    type="text"
                    value={phonePort}
                    disabled={isConnected}
                    onChange={(e) => setPhonePort(e.target.value)}
                    placeholder="4747"
                    className="mt-1 w-full rounded border border-sentinel-border bg-white px-2.5 py-1.5 font-mono text-xs text-sentinel-navy disabled:opacity-60"
                  />
                </div>
              </div>
            ) : (
              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <label className="block text-[11px] font-semibold text-sentinel-navy">
                    Detected Camera Device
                  </label>
                  <select
                    value={selectedDeviceIndex}
                    disabled={isConnected}
                    onChange={(e) =>
                      setSelectedDeviceIndex(e.target.value === "" ? "" : Number(e.target.value))
                    }
                    className="mt-1 w-full rounded border border-sentinel-border bg-white px-2.5 py-1.5 text-xs text-sentinel-navy disabled:opacity-60"
                  >
                    {devices.length === 0 && <option value="">No webcam detected</option>}
                    {devices.map((d) => (
                      <option key={d.index} value={d.index}>
                        [{d.index}] {d.name} ({d.backend}{d.is_droidcam ? " · DroidCam" : ""})
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  disabled={scanningDevices || isConnected}
                  onClick={refreshDevices}
                  className="rounded border border-sentinel-border bg-white px-2.5 py-1.5 text-xs font-semibold text-sentinel-navy hover:bg-slate-50 disabled:opacity-50"
                >
                  {scanningDevices ? "Scanning..." : "Scan"}
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {!isConnected ? (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={handleConnect}
                  className="inline-flex items-center gap-1.5 rounded bg-sentinel-navy px-3.5 py-2 text-xs font-bold text-white hover:bg-[#0D2B4E] disabled:opacity-60"
                >
                  <Plug className="h-3.5 w-3.5" />
                  {busyAction === "connect" ? "Connecting..." : "Connect DroidCam"}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={handleDisconnect}
                  className="inline-flex items-center gap-1.5 rounded border border-red-300 bg-red-50 px-3.5 py-2 text-xs font-bold text-red-700 hover:bg-red-100 disabled:opacity-60"
                >
                  <PowerOff className="h-3.5 w-3.5" />
                  Disconnect Camera
                </button>
              )}

              {!isMonitoring ? (
                <button
                  type="button"
                  disabled={!isConnected || busyAction !== null}
                  onClick={handleStartCrowdDetector}
                  className="inline-flex items-center gap-1.5 rounded bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" />
                  {busyAction === "start" ? "Starting..." : "Start Crowd Detection"}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={handleStopCrowdDetector}
                    className="inline-flex items-center gap-1.5 rounded bg-amber-500 px-3.5 py-2 text-xs font-bold text-white hover:bg-amber-600 disabled:opacity-50"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                    Stop Detection
                  </button>
                  <button
                    type="button"
                    onClick={handleSeeLocation}
                    className="inline-flex items-center gap-1.5 rounded bg-sentinel-blue px-3.5 py-2 text-xs font-bold text-white hover:bg-blue-700"
                  >
                    <MapPin className="h-3.5 w-3.5" />
                    See Location
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Right: Adjustable Crowd Count & Confidence Controls */}
          <div className="space-y-3 rounded-lg border border-sentinel-border bg-sentinel-bg p-4 lg:col-span-6">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-sentinel-navy">
                2. Adjust Crowd Warning Limit (Live)
              </span>
              <span className="font-mono text-[11px] font-semibold text-sentinel-blue">
                Active Limit: {activeLimit} people
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => applyCrowdLimit(parsedLimit() - 1)}
                className="rounded border border-sentinel-border bg-white p-2 text-sentinel-navy hover:bg-slate-100"
                title="Decrease crowd limit"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <input
                type="number"
                min={1}
                max={500}
                value={crowdThresholdInput}
                onChange={(e) => setCrowdThresholdInput(e.target.value)}
                onBlur={() => {
                  const next = parsedLimit();
                  setCrowdThresholdInput(String(next));
                  if (isMonitoring && next !== liveStatus.crowd_threshold) {
                    applyCrowdLimit(next);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") applyCrowdLimit(parsedLimit());
                }}
                className="w-24 rounded border border-sentinel-border bg-white px-2.5 py-1.5 text-center font-mono text-sm font-bold text-sentinel-navy"
              />
              <button
                type="button"
                onClick={() => applyCrowdLimit(parsedLimit() + 1)}
                className="rounded border border-sentinel-border bg-white p-2 text-sentinel-navy hover:bg-slate-100"
                title="Increase crowd limit"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => applyCrowdLimit(parsedLimit())}
                className="rounded bg-sentinel-blue px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-700"
              >
                {isMonitoring ? "Update Live Limit" : "Set Limit"}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-sentinel-muted">Quick presets:</span>
              {QUICK_LIMITS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => applyCrowdLimit(preset)}
                  className={`rounded border px-2 py-0.5 font-mono text-[11px] font-semibold ${
                    parsedLimit() === preset
                      ? "border-sentinel-navy bg-sentinel-navy text-white"
                      : "border-sentinel-border bg-white text-sentinel-navy hover:bg-slate-100"
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>

            <div>
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-sentinel-navy">Detection Confidence</span>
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
                onChange={(e) => handleConfidenceChange(Number(e.target.value))}
                className="mt-1 w-full accent-sentinel-blue"
              />
            </div>
          </div>
        </div>
      </div>

      {liveStatus.last_error && <ErrorState message={liveStatus.last_error} />}

      {/* LIVE CROWD EXCEEDED CRITICAL ALARM BANNER */}
      {(crowdExceeded || activeCrowdAlarm) && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border-2 border-red-500 bg-red-50 px-5 py-4 text-xs text-red-950 shadow-md"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 animate-pulse items-center justify-center rounded-lg bg-red-600 text-white">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div>
              <p className="font-bold uppercase tracking-wider text-red-700">
                WARNING: LIVE CROWD THRESHOLD EXCEEDED
              </p>
              <p className="mt-0.5 text-xs font-semibold text-red-900">
                Detected {liveStatus.person_count} person(s) on live stream (configured limit:{" "}
                {activeLimit}) · Density: {(liveStatus.crowd_density_level || "medium").toUpperCase()}
                {liveStatus.last_crowd_alert?.incident_code
                  ? ` · Logged ${liveStatus.last_crowd_alert.incident_code}`
                  : ""}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleSilenceCrowdAlarm}
              className="inline-flex items-center gap-1.5 rounded bg-red-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-red-700"
            >
              <BellOff className="h-3.5 w-3.5" />
              Stop Alarm &amp; View Location
            </button>
            <button
              type="button"
              onClick={() => navigate("/incidents")}
              className="rounded border border-red-300 bg-white px-3 py-2 text-xs font-semibold text-red-800 hover:bg-red-100"
            >
              Inspect Incidents
            </button>
          </div>
        </div>
      )}

      {/* Live Telemetry Metrics */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div
          className={`rounded-lg border p-3.5 shadow-sm ${
            crowdExceeded ? "border-red-500 bg-red-50" : "border-sentinel-border bg-white"
          }`}
        >
          <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-sentinel-muted">
            <Users className="h-3.5 w-3.5 text-sentinel-blue" />
            Live People Count
          </p>
          <p
            className={`mt-1 font-mono text-3xl font-extrabold ${
              crowdExceeded ? "text-red-700" : "text-sentinel-navy"
            }`}
          >
            {liveStatus.person_count}
          </p>
          <p className="text-[11px] text-sentinel-muted">
            {crowdExceeded ? "OVER LIMIT" : "Within safe threshold"}
          </p>
        </div>

        <div className="rounded-lg border border-sentinel-border bg-white p-3.5 shadow-sm">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-sentinel-muted">
            Crowd Alert Limit
          </p>
          <p className="mt-1 font-mono text-3xl font-extrabold text-sentinel-blue">{activeLimit}</p>
          <p className="text-[11px] text-sentinel-muted">Adjustable live threshold</p>
        </div>

        <div className="rounded-lg border border-sentinel-border bg-white p-3.5 shadow-sm">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-sentinel-muted">
            <Activity className="h-3.5 w-3.5 text-emerald-600" />
            Session Peak Crowd
          </p>
          <p className="mt-1 font-mono text-3xl font-extrabold text-sentinel-navy">
            {liveStatus.peak_person_count ?? liveStatus.person_count}
          </p>
          <p className="text-[11px] text-sentinel-muted">
            Density: {(liveStatus.crowd_density_level || "low").toUpperCase()}
          </p>
        </div>

        <div className="rounded-lg border border-sentinel-border bg-white p-3.5 shadow-sm">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-sentinel-muted">
            <Car className="h-3.5 w-3.5 text-amber-600" />
            Vehicles / Live FPS
          </p>
          <p className="mt-1 font-mono text-3xl font-extrabold text-sentinel-navy">
            {liveStatus.vehicle_count}
          </p>
          <p className="font-mono text-[11px] text-sentinel-muted">
            AI {liveStatus.processing_fps} FPS · {wsConnected ? "WS Live" : "WS Standby"}
          </p>
        </div>
      </div>

      {/* Live Stream Video + Rolling Crowd Count Chart */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="overflow-hidden rounded-lg border border-sentinel-border bg-white shadow-sm lg:col-span-7">
          <div className="flex items-center justify-between bg-[#0B223E] px-4 py-2.5 text-xs text-white">
            <span className="flex items-center gap-2 font-mono font-semibold">
              <Video className="h-4 w-4 text-sky-300" />
              {isConnected
                ? `${liveStatus.device_name || "DroidCam"} (${liveStatus.resolution})`
                : "NO CAMERA CONNECTED"}
            </span>
            <span
              className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                isMonitoring ? "bg-emerald-500/20 text-emerald-200" : "bg-slate-700 text-slate-300"
              }`}
            >
              {isMonitoring ? "LIVE CROWD COUNTING" : "STANDBY"}
            </span>
          </div>

          <div className="relative flex aspect-video items-center justify-center bg-slate-950">
            <img
              ref={liveImgRef}
              alt="Live Crowd Detector Stream"
              className={`h-full w-full object-contain ${hasLiveFrame ? "block" : "hidden"}`}
            />
            {!hasLiveFrame && (
              <div className="p-6 text-center text-xs text-slate-400">
                <Smartphone className="mx-auto mb-2 h-8 w-8 text-slate-500" />
                <p className="font-semibold text-slate-200">
                  {isConnected
                    ? "Waiting for live camera frames..."
                    : "Connect your DroidCam IP or laptop camera above, then click Start Crowd Detection."}
                </p>
              </div>
            )}
          </div>
        </div>

        <div className="rounded-lg border border-sentinel-border bg-white p-4 shadow-sm lg:col-span-5">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-sentinel-navy">
              Live Crowd Trend vs. Threshold ({activeLimit})
            </h3>
            <span className="font-mono text-[11px] text-sentinel-muted">
              {timeline.length} samples
            </span>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={timeline}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="time" tick={{ fontSize: 10 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
                <Tooltip />
                <ReferenceLine
                  y={activeLimit}
                  stroke="#DC2626"
                  strokeDasharray="4 4"
                  label={{ value: `Limit ${activeLimit}`, fill: "#DC2626", fontSize: 10 }}
                />
                <Area
                  type="monotone"
                  dataKey="person_count"
                  name="People Count"
                  stroke={crowdExceeded ? "#DC2626" : "#1E5AA8"}
                  fill={crowdExceeded ? "#FEE2E2" : "#DBEAFE"}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
};
