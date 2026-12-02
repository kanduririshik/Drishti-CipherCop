import { liveCameraService } from "../services/liveCameraService";
import type { AlarmGeospatialFocus, LiveCameraStatus } from "../types";

export interface LiveLocationFix {
  latitude: number;
  longitude: number;
  accuracy_m: number | null;
  label: string | null;
  timestamp: number;
  source: "browser_gps" | "manual_pin" | "cached";
}

export interface BrowserLocationResult {
  fix: LiveLocationFix | null;
  errorCode: "permission_denied" | "unavailable" | "timeout" | "unsupported" | null;
  errorMessage: string | null;
}

const LOCATION_CACHE_KEY = "centrix_operator_live_location_v1";
const ALARM_HANDOFF_KEY = "centrix_pending_alarm_geo_focus_v1";

const NOMINATIM_REVERSE_URL =
  (import.meta.env.VITE_NOMINATIM_REVERSE_API_URL as string | undefined)?.trim() ||
  "https://nominatim.openstreetmap.org/reverse";

const reverseCache = new Map<string, string>();

export function getCachedOperatorLocation(): LiveLocationFix | null {
  try {
    const raw = localStorage.getItem(LOCATION_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LiveLocationFix;
    if (
      typeof parsed?.latitude === "number" &&
      typeof parsed?.longitude === "number" &&
      Number.isFinite(parsed.latitude) &&
      Number.isFinite(parsed.longitude)
    ) {
      return { ...parsed, source: parsed.source || "cached" };
    }
  } catch {
    // ignore corrupted storage
  }
  return null;
}

export function saveCachedOperatorLocation(fix: LiveLocationFix): void {
  try {
    localStorage.setItem(LOCATION_CACHE_KEY, JSON.stringify(fix));
  } catch {
    // ignore storage quota
  }
}

export async function reverseGeocodeCoords(lat: number, lon: number): Promise<string> {
  const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  const cached = reverseCache.get(key);
  if (cached) return cached;

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 4500);
  try {
    const url = `${NOMINATIM_REVERSE_URL}?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}&format=jsonv2&zoom=17&addressdetails=1`;
    const resp = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    window.clearTimeout(timer);
    if (!resp.ok) {
      return `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
    }
    const data = (await resp.json()) as {
      display_name?: string;
      name?: string;
      address?: Record<string, string>;
    };
    const addr = data.address || {};
    const compactParts = [
      data.name,
      addr.road || addr.pedestrian || addr.residential,
      addr.neighbourhood || addr.suburb || addr.quarter,
      addr.city || addr.town || addr.village || addr.state_district,
      addr.state,
    ]
      .filter((v): v is string => Boolean(v && v.trim()))
      .filter((v, idx, arr) => arr.indexOf(v) === idx);

    const resolved =
      compactParts.length > 0
        ? compactParts.slice(0, 4).join(", ")
        : data.display_name || `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
    reverseCache.set(key, resolved);
    return resolved;
  } catch {
    window.clearTimeout(timer);
    return `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
  }
}

export async function acquireBrowserLocation(options?: {
  timeoutMs?: number;
  withAddress?: boolean;
}): Promise<BrowserLocationResult> {
  if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
    return {
      fix: getCachedOperatorLocation(),
      errorCode: "unsupported",
      errorMessage: "Browser Geolocation API is unavailable in this environment.",
    };
  }

  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lon = Number(pos.coords.longitude.toFixed(6));
        const acc = Number.isFinite(pos.coords.accuracy)
          ? Math.round(pos.coords.accuracy)
          : null;
        let label: string | null = null;
        if (options?.withAddress !== false) {
          label = await reverseGeocodeCoords(lat, lon);
        }
        const fix: LiveLocationFix = {
          latitude: lat,
          longitude: lon,
          accuracy_m: acc,
          label,
          timestamp: Date.now(),
          source: "browser_gps",
        };
        saveCachedOperatorLocation(fix);
        resolve({ fix, errorCode: null, errorMessage: null });
      },
      (err) => {
        const cached = getCachedOperatorLocation();
        let errorCode: BrowserLocationResult["errorCode"] = "unavailable";
        if (err.code === err.PERMISSION_DENIED) errorCode = "permission_denied";
        else if (err.code === err.TIMEOUT) errorCode = "timeout";
        resolve({
          fix: cached,
          errorCode,
          errorMessage: err.message || "Unable to read live device GPS.",
        });
      },
      {
        enableHighAccuracy: true,
        timeout: options?.timeoutMs ?? 10000,
        maximumAge: 0,
      }
    );
  });
}

export function watchBrowserLocation(
  onFix: (fix: LiveLocationFix) => void,
  onError?: (code: BrowserLocationResult["errorCode"]) => void
): () => void {
  if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
    onError?.("unsupported");
    return () => {};
  }

  let disposed = false;
  let lastLat = 0;
  let lastLon = 0;
  let lastLabel: string | null = null;

  const watchId = navigator.geolocation.watchPosition(
    async (pos) => {
      if (disposed) return;
      const lat = Number(pos.coords.latitude.toFixed(6));
      const lon = Number(pos.coords.longitude.toFixed(6));
      const acc = Number.isFinite(pos.coords.accuracy)
        ? Math.round(pos.coords.accuracy)
        : null;

      const movedSignificantly =
        Math.abs(lat - lastLat) > 0.00015 || Math.abs(lon - lastLon) > 0.00015;
      let label = lastLabel;
      if (movedSignificantly || !label) {
        lastLat = lat;
        lastLon = lon;
        label = await reverseGeocodeCoords(lat, lon);
        lastLabel = label;
      }
      if (disposed) return;

      const fix: LiveLocationFix = {
        latitude: lat,
        longitude: lon,
        accuracy_m: acc,
        label,
        timestamp: Date.now(),
        source: "browser_gps",
      };
      saveCachedOperatorLocation(fix);
      onFix(fix);
    },
    (err) => {
      if (disposed) return;
      if (err.code === err.PERMISSION_DENIED) onError?.("permission_denied");
      else if (err.code === err.TIMEOUT) onError?.("timeout");
      else onError?.("unavailable");
    },
    {
      enableHighAccuracy: true,
      timeout: 12000,
      maximumAge: 0,
    }
  );

  return () => {
    disposed = true;
    navigator.geolocation.clearWatch(watchId);
  };
}

export async function acquireApproxNetworkLocation(): Promise<LiveLocationFix | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 4500);
  try {
    const resp = await fetch("https://ipwho.is/", { signal: controller.signal });
    window.clearTimeout(timer);
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      success?: boolean;
      latitude?: number;
      longitude?: number;
      city?: string;
      region?: string;
      country?: string;
    };
    if (
      data.success === false ||
      typeof data.latitude !== "number" ||
      typeof data.longitude !== "number"
    ) {
      return null;
    }
    const label = [data.city, data.region, data.country].filter(Boolean).join(", ") || null;
    return {
      latitude: Number(data.latitude.toFixed(6)),
      longitude: Number(data.longitude.toFixed(6)),
      accuracy_m: 1500,
      label: label ? `${label} (Network approx)` : "Network approximate fix",
      timestamp: Date.now(),
      source: "cached",
    };
  } catch {
    window.clearTimeout(timer);
    return null;
  }
}

export function savePendingAlarmFocus(focus: AlarmGeospatialFocus): void {
  try {
    sessionStorage.setItem(ALARM_HANDOFF_KEY, JSON.stringify(focus));
  } catch {
    // ignore storage limits
  }
}

export function peekPendingAlarmFocus(): AlarmGeospatialFocus | null {
  try {
    const raw = sessionStorage.getItem(ALARM_HANDOFF_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AlarmGeospatialFocus;
    return parsed && parsed.alarmType ? parsed : null;
  } catch {
    return null;
  }
}

export function clearPendingAlarmFocus(): void {
  try {
    sessionStorage.removeItem(ALARM_HANDOFF_KEY);
  } catch {
    // ignore
  }
}

export async function syncLiveCameraLocation(options?: {
  timeoutMs?: number;
  withAddress?: boolean;
}): Promise<LiveLocationFix | null> {
  const res = await acquireBrowserLocation(options);
  if (!res.fix) return null;
  try {
    await liveCameraService.updateLocation({
      latitude: res.fix.latitude,
      longitude: res.fix.longitude,
      accuracy_m: res.fix.accuracy_m,
      location_label: res.fix.label,
    });
  } catch {
    // Offline/unauthenticated callers still keep cached browser fix locally
  }
  return res.fix;
}

export function buildFaceAlarmFocus(
  status: LiveCameraStatus,
  fallbackFix?: LiveLocationFix | null
): AlarmGeospatialFocus {
  const activeMatch =
    status.active_face_matches && status.active_face_matches.length > 0
      ? status.active_face_matches[0]
      : null;
  const alert = status.last_face_alert;
  const lat = alert?.latitude ?? status.latitude ?? fallbackFix?.latitude ?? null;
  const lon = alert?.longitude ?? status.longitude ?? fallbackFix?.longitude ?? null;
  const label = alert?.location_label ?? status.location_label ?? fallbackFix?.label ?? null;
  const accuracy = alert?.location_accuracy_m ?? status.location_accuracy_m ?? fallbackFix?.accuracy_m ?? null;
  const personName = alert?.label || activeMatch?.label || "Watchlist Person";
  const sim = alert?.similarity ?? activeMatch?.similarity;

  return {
    source: "live-monitoring",
    alarmType: "FACE_WATCHLIST_MATCH",
    title: `Face Match Alarm: ${personName}`,
    summary:
      sim != null
        ? `Matched "${personName}" (${Math.round(sim * 100)}% similarity) on ${status.device_name || "Live Camera"}.`
        : `Watchlist match detected on ${status.device_name || "Live Camera"}.`,
    incidentCode: alert?.incident_code || status.recent_incidents?.[0]?.incident_code || null,
    cameraCode: alert?.camera_code || status.linked_camera_code || "CAM-DROID-01",
    latitude: lat,
    longitude: lon,
    accuracy_m: accuracy,
    locationLabel: label,
    matchedLabel: personName,
    matchedSimilarity: sim,
    triggeredAt: alert?.matched_at || new Date().toISOString(),
  };
}

export function buildCrowdAlarmFocus(
  status: LiveCameraStatus,
  fallbackFix?: LiveLocationFix | null,
  activeLimitOverride?: number
): AlarmGeospatialFocus {
  const alert = status.last_crowd_alert;
  const lat = alert?.latitude ?? status.latitude ?? fallbackFix?.latitude ?? null;
  const lon = alert?.longitude ?? status.longitude ?? fallbackFix?.longitude ?? null;
  const label = alert?.location_label ?? status.location_label ?? fallbackFix?.label ?? null;
  const accuracy = alert?.location_accuracy_m ?? status.location_accuracy_m ?? fallbackFix?.accuracy_m ?? null;
  const count = alert?.person_count ?? status.person_count ?? 0;
  const limit = alert?.crowd_threshold ?? status.crowd_threshold ?? activeLimitOverride ?? 5;
  const density = (alert?.density_level ?? status.crowd_density_level ?? "high").toUpperCase();

  return {
    source: "crowd-intelligence",
    alarmType: "CROWD_THRESHOLD_EXCEEDED",
    title: `Crowd Threshold Exceeded (${count} / ${limit} People)`,
    summary: `Detected ${count} people against configured limit of ${limit} (${density} density) on ${status.device_name || "DroidCam Live Feed"}.`,
    incidentCode: alert?.incident_code || status.recent_incidents?.[0]?.incident_code || null,
    cameraCode: alert?.camera_code || status.linked_camera_code || "CAM-DROID-01",
    latitude: lat,
    longitude: lon,
    accuracy_m: accuracy,
    locationLabel: label,
    personCount: count,
    crowdThreshold: limit,
    densityLevel: density,
    triggeredAt: alert?.triggered_at || new Date().toISOString(),
  };
}

