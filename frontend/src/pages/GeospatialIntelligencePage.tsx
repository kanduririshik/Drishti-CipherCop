import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import {
  AlertTriangle,
  Building2,
  Bus,
  Camera as CameraIcon,
  Compass,
  Crosshair,
  Hospital,
  Hotel,
  Landmark,
  LocateFixed,
  MapPin,
  Maximize2,
  Navigation,
  Radio,
  RefreshCw,
  Search,
  ShieldAlert,
  ShoppingBag,
  Utensils,
  X,
} from "lucide-react";
import {
  Circle,
  CircleMarker,
  MapContainer,
  Marker,
  Popup,
  TileLayer,
  Tooltip,
  useMap,
  useMapEvents,
} from "react-leaflet";
import { useLocation, useNavigate } from "react-router-dom";
import { PageHeader } from "../components/PageHeader";
import { useAuth } from "../contexts/AuthContext";
import { useToast } from "../contexts/ToastContext";
import { sentinelApi } from "../services/api";
import type {
  AlarmGeospatialFocus,
  Camera,
  GeospatialIncidentsResponse,
  LiveCameraStatus,
  Zone,
} from "../types";
import {
  acquireApproxNetworkLocation,
  acquireBrowserLocation,
  clearPendingAlarmFocus,
  getCachedOperatorLocation,
  peekPendingAlarmFocus,
  reverseGeocodeCoords,
  saveCachedOperatorLocation,
  savePendingAlarmFocus,
  watchBrowserLocation,
  type LiveLocationFix,
} from "../utils/liveLocation";

// Verified coordinates for Cyber Towers, HITEC City, Hyderabad, Telangana, India (fallback reference hub)
const CYBER_TOWERS_CENTER: [number, number] = [17.4504, 78.3812];
const DEFAULT_DROIDCAM_FALLBACK: [number, number] = [12.9762, 77.5929];
const RADIUS_METERS = 5000;
const RADIUS_KM = 5;

const CACHE_KEY_PREFIX = "centrix_geo_5km_pois_v2_";
const CACHE_TTL_MS = 15 * 60 * 1000;

const DEFAULT_OVERPASS_ENDPOINTS = [
  import.meta.env.VITE_OVERPASS_API_URL as string | undefined,
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://lz4.overpass-api.de/api/interpreter",
].filter((u): u is string => Boolean(u && u.trim()));

const NOMINATIM_SEARCH_URL =
  (import.meta.env.VITE_NOMINATIM_API_URL as string | undefined)?.trim() ||
  "https://nominatim.openstreetmap.org/search";

type PoiCategory =
  | "mall_shop"
  | "food"
  | "hotel"
  | "health"
  | "finance"
  | "transport"
  | "office"
  | "landmark";

interface OsmPoi {
  id: string;
  name: string;
  category: PoiCategory;
  subType: string;
  latitude: number;
  longitude: number;
  distanceKm: number;
  address: string;
  road?: string;
  openingHours?: string;
  phone?: string;
  website?: string;
  source: "overpass" | "nominatim";
}

interface CachedPoiPayload {
  fetchedAt: number;
  pois: OsmPoi[];
}

type IncidentMarker = GeospatialIncidentsResponse["markers"][number];
type DirectoryTab = "incidents" | "cameras" | "pois";

const CATEGORY_META: Record<
  PoiCategory,
  { label: string; shortLabel: string; color: string; glyph: string }
> = {
  mall_shop: {
    label: "Malls & Retail Shops",
    shortLabel: "Shops",
    color: "#7C3AED",
    glyph: "S",
  },
  food: {
    label: "Restaurants & Cafes",
    shortLabel: "Dining",
    color: "#EA580C",
    glyph: "R",
  },
  hotel: {
    label: "Hotels & Stays",
    shortLabel: "Hotels",
    color: "#0284C7",
    glyph: "H",
  },
  health: {
    label: "Hospitals & Pharmacies",
    shortLabel: "Medical",
    color: "#DC2626",
    glyph: "+",
  },
  finance: {
    label: "Banks & ATMs",
    shortLabel: "Banks",
    color: "#0F766E",
    glyph: "₹",
  },
  transport: {
    label: "Metro, Bus & Transit",
    shortLabel: "Transit",
    color: "#2563EB",
    glyph: "M",
  },
  office: {
    label: "IT Companies & Offices",
    shortLabel: "IT / Offices",
    color: "#1E3A8A",
    glyph: "O",
  },
  landmark: {
    label: "Roads, Landmarks & Parks",
    shortLabel: "Landmarks",
    color: "#16A34A",
    glyph: "L",
  },
};

const ALL_CATEGORIES: PoiCategory[] = [
  "mall_shop",
  "food",
  "hotel",
  "health",
  "finance",
  "transport",
  "office",
  "landmark",
];

function isApproximatelyEqual(lat1: number, lon1: number, lat2: number, lon2: number): boolean {
  return Math.abs(lat1 - lat2) < 0.002 && Math.abs(lon1 - lon2) < 0.002;
}

function computeHaversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371.0088;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function getBoundsAround(lat: number, lon: number, radiusKm = RADIUS_KM): L.LatLngBounds {
  const dLat = radiusKm / 111.32;
  const dLon = radiusKm / Math.max(0.2, 111.32 * Math.cos((lat * Math.PI) / 180));
  return L.latLngBounds([
    [lat - dLat, lon - dLon],
    [lat + dLat, lon + dLon],
  ]);
}

function buildPoiIcon(category: PoiCategory, selected: boolean): L.DivIcon {
  const meta = CATEGORY_META[category];
  const size = selected ? 30 : 22;
  const ring = selected ? "3px solid #FACC15" : "2px solid #FFFFFF";
  const shadow = selected
    ? "0 0 0 3px rgba(30, 58, 138, 0.35), 0 3px 8px rgba(0,0,0,0.45)"
    : "0 2px 5px rgba(0,0,0,0.35)";

  return L.divIcon({
    className: "",
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -(size / 2)],
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${meta.color};border:${ring};box-shadow:${shadow};display:flex;align-items:center;justify-content:center;color:#ffffff;font-weight:700;font-size:${selected ? 13 : 10}px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;line-height:1;">${meta.glyph}</div>`,
  });
}

function buildAlarmBeaconIcon(): L.DivIcon {
  return L.divIcon({
    className: "",
    iconSize: [44, 44],
    iconAnchor: [22, 22],
    popupAnchor: [0, -22],
    html: `
      <div style="position:relative;width:44px;height:44px;display:flex;align-items:center;justify-content:center;">
        <span class="animate-ping" style="position:absolute;inset:0;border-radius:9999px;background:rgba(220,38,38,0.45);"></span>
        <div style="position:relative;width:30px;height:30px;border-radius:9999px;background:#DC2626;border:3px solid #FEF2F2;box-shadow:0 0 0 4px rgba(220,38,38,0.35),0 4px 12px rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;color:#FFFFFF;font-weight:900;font-size:15px;font-family:ui-sans-serif,system-ui,sans-serif;">!</div>
      </div>`,
  });
}

function buildLiveGpsIcon(): L.DivIcon {
  return L.divIcon({
    className: "",
    iconSize: [32, 32],
    iconAnchor: [16, 16],
    popupAnchor: [0, -16],
    html: `
      <div style="position:relative;width:32px;height:32px;display:flex;align-items:center;justify-content:center;">
        <span class="animate-ping" style="position:absolute;inset:2px;border-radius:9999px;background:rgba(14,165,233,0.4);"></span>
        <div style="position:relative;width:20px;height:20px;border-radius:9999px;background:#0284C7;border:3px solid #FFFFFF;box-shadow:0 2px 8px rgba(2,132,199,0.55);display:flex;align-items:center;justify-content:center;color:#fff;font-size:9px;font-weight:800;">●</div>
      </div>`,
  });
}

function buildIncidentIcon(severity: string, selected: boolean): L.DivIcon {
  const sev = (severity || "").toUpperCase();
  const bg =
    sev === "CRITICAL" ? "#B91C1C" : sev === "HIGH" ? "#EA580C" : "#D97706";
  const size = selected ? 32 : 24;
  return L.divIcon({
    className: "",
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -(size / 2)],
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${bg};border:${selected ? "3px solid #FDE047" : "2px solid #FFFFFF"};box-shadow:0 2px 8px rgba(0,0,0,0.4);display:flex;align-items:center;justify-content:center;color:#fff;font-weight:900;font-size:${selected ? 13 : 11}px;font-family:ui-sans-serif,system-ui,sans-serif;">▲</div>`,
  });
}

function buildCameraIcon(online: boolean, selected: boolean): L.DivIcon {
  const bg = online ? "#059669" : "#475569";
  const size = selected ? 30 : 24;
  return L.divIcon({
    className: "",
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -(size / 2)],
    html: `<div style="width:${size}px;height:${size}px;border-radius:6px;background:${bg};border:${selected ? "3px solid #FDE047" : "2px solid #FFFFFF"};box-shadow:0 2px 7px rgba(0,0,0,0.38);display:flex;align-items:center;justify-content:center;color:#fff;font-weight:800;font-size:10px;font-family:ui-monospace,monospace;">CAM</div>`,
  });
}

const ALARM_BEACON_ICON = buildAlarmBeaconIcon();
const LIVE_GPS_ICON = buildLiveGpsIcon();
const CYBER_TOWERS_ICON = L.divIcon({
  className: "",
  iconSize: [34, 34],
  iconAnchor: [17, 17],
  popupAnchor: [0, -17],
  html: `<div style="width:34px;height:34px;border-radius:9999px;background:#0B1E38;border:3px solid #F59E0B;box-shadow:0 0 0 4px rgba(245,158,11,0.25),0 3px 8px rgba(0,0,0,0.4);display:flex;align-items:center;justify-content:center;color:#FDE68A;font-weight:800;font-size:11px;font-family:ui-sans-serif,system-ui,sans-serif;">CT</div>`,
});

function classifyOsmTags(tags: Record<string, string>): {
  category: PoiCategory;
  subType: string;
} {
  const shop = tags.shop || "";
  const amenity = tags.amenity || "";
  const tourism = tags.tourism || "";
  const office = tags.office || "";
  const railway = tags.railway || "";
  const highway = tags.highway || "";
  const building = tags.building || "";
  const leisure = tags.leisure || "";

  if (
    shop === "mall" ||
    shop === "department_store" ||
    shop === "supermarket" ||
    shop
  ) {
    return {
      category: "mall_shop",
      subType: shop.replace(/_/g, " "),
    };
  }
  if (["restaurant", "cafe", "fast_food", "food_court", "ice_cream", "bakery"].includes(amenity)) {
    return {
      category: "food",
      subType: amenity.replace(/_/g, " "),
    };
  }
  if (["hotel", "motel", "guest_house", "hostel"].includes(tourism) || building === "hotel") {
    return {
      category: "hotel",
      subType: (tourism || "hotel").replace(/_/g, " "),
    };
  }
  if (
    ["hospital", "clinic", "pharmacy", "doctors", "dentist"].includes(amenity) ||
    building === "hospital"
  ) {
    return {
      category: "health",
      subType: (amenity || "hospital").replace(/_/g, " "),
    };
  }
  if (["bank", "atm"].includes(amenity)) {
    return {
      category: "finance",
      subType: amenity.toUpperCase(),
    };
  }
  if (
    railway === "station" ||
    railway === "subway_entrance" ||
    tags.station === "subway" ||
    highway === "bus_stop" ||
    amenity === "bus_station" ||
    amenity === "fuel"
  ) {
    const tLabel =
      railway === "station" || tags.station === "subway"
        ? "Metro Station"
        : highway === "bus_stop"
          ? "Bus Stop"
          : amenity === "fuel"
            ? "Fuel Station"
            : "Transit Hub";
    return {
      category: "transport",
      subType: tLabel,
    };
  }
  if (office || building === "office" || building === "commercial") {
    return {
      category: "office",
      subType: (office || building || "office").replace(/_/g, " "),
    };
  }
  return {
    category: "landmark",
    subType: (
      leisure ||
      tourism ||
      amenity ||
      highway ||
      building ||
      "Landmark"
    ).replace(/_/g, " "),
  };
}

function buildAddressFromTags(tags: Record<string, string>, fallbackArea: string): {
  address: string;
  road?: string;
} {
  const parts: string[] = [];
  if (tags["addr:housenumber"]) parts.push(tags["addr:housenumber"]);
  const road = tags["addr:street"] || tags["addr:road"] || undefined;
  if (road) parts.push(road);
  if (tags["addr:suburb"]) parts.push(tags["addr:suburb"]);
  if (tags["addr:neighbourhood"]) parts.push(tags["addr:neighbourhood"]);
  if (tags["addr:city"]) parts.push(tags["addr:city"]);
  if (tags["addr:postcode"]) parts.push(tags["addr:postcode"]);
  if (tags["addr:full"] && parts.length === 0) parts.push(tags["addr:full"]);
  return {
    address: parts.length > 0 ? parts.join(", ") : fallbackArea,
    road,
  };
}

interface MapViewportControllerProps {
  flyTarget: { lat: number; lon: number; zoom: number; nonce: number } | null;
  pickMode: boolean;
  onMapPick: (lat: number, lon: number) => void;
  onZoomChange: (zoom: number) => void;
}

const MapViewportController: React.FC<MapViewportControllerProps> = ({
  flyTarget,
  pickMode,
  onMapPick,
  onZoomChange,
}) => {
  const map = useMap();

  useMapEvents({
    zoomend: () => {
      onZoomChange(map.getZoom());
    },
    click: (evt) => {
      if (pickMode) {
        onMapPick(Number(evt.latlng.lat.toFixed(6)), Number(evt.latlng.lng.toFixed(6)));
      }
    },
  });

  useEffect(() => {
    if (!flyTarget) return;
    map.flyTo([flyTarget.lat, flyTarget.lon], flyTarget.zoom, { duration: 0.7 });
  }, [map, flyTarget]);

  return null;
};

export const GeospatialIntelligencePage: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { operator } = useAuth();
  const { notify } = useToast();

  const mapWrapperRef = useRef<HTMLDivElement | null>(null);
  const markerRefs = useRef<Record<string, L.Marker>>({});
  const alarmMarkerRef = useRef<L.Marker | null>(null);

  // Incoming alarm incident hand-off state (from Live Monitoring or Crowd Intelligence)
  const [alarmFocus, setAlarmFocus] = useState<AlarmGeospatialFocus | null>(() => {
    const navState = (location.state as { alarmFocus?: AlarmGeospatialFocus } | null)?.alarmFocus;
    return navState || peekPendingAlarmFocus();
  });

  // Live Browser / Device GPS state
  const [liveGpsFix, setLiveGpsFix] = useState<LiveLocationFix | null>(() => getCachedOperatorLocation());
  const [liveCamStatus, setLiveCamStatus] = useState<LiveCameraStatus | null>(null);
  const [gpsStatus, setGpsStatus] = useState<"acquiring" | "live" | "denied" | "unavailable">(
    () => (getCachedOperatorLocation() ? "live" : "acquiring")
  );
  const [gpsNote, setGpsNote] = useState<string | null>(null);
  const [pickLocationMode, setPickLocationMode] = useState<boolean>(false);

  // Backend Geospatial Layers
  const [dbCameras, setDbCameras] = useState<Camera[]>([]);
  const [dbIncidents, setDbIncidents] = useState<IncidentMarker[]>([]);
  const [dbZones, setDbZones] = useState<Zone[]>([]);
  const [selectedIncident, setSelectedIncident] = useState<IncidentMarker | null>(null);
  const [selectedCamera, setSelectedCamera] = useState<Camera | null>(null);
  const [showCamerasLayer, setShowCamerasLayer] = useState<boolean>(true);
  const [showIncidentsLayer, setShowIncidentsLayer] = useState<boolean>(true);
  const [showZonesLayer, setShowZonesLayer] = useState<boolean>(true);

  // Live OSM POI state around active anchor
  const [anchorCenter, setAnchorCenter] = useState<[number, number]>(() => {
    const navState = (location.state as { alarmFocus?: AlarmGeospatialFocus } | null)?.alarmFocus;
    const initialAlarm = navState || peekPendingAlarmFocus();
    const cached = getCachedOperatorLocation();
    if (initialAlarm?.latitude != null && initialAlarm?.longitude != null) {
      return [initialAlarm.latitude, initialAlarm.longitude];
    }
    if (cached) {
      return [cached.latitude, cached.longitude];
    }
    return CYBER_TOWERS_CENTER;
  });
  const [pois, setPois] = useState<OsmPoi[]>([]);
  const [poiStatus, setPoiStatus] = useState<"loading" | "live" | "cached" | "error">("loading");
  const [poiError, setPoiError] = useState<string | null>(null);

  // Map viewport & directory controls
  const [mapZoom, setMapZoom] = useState<number>(15);
  const [flyTarget, setFlyTarget] = useState<{
    lat: number;
    lon: number;
    zoom: number;
    nonce: number;
  } | null>(null);
  const [directoryTab, setDirectoryTab] = useState<DirectoryTab>(() =>
    alarmFocus ? "incidents" : "incidents"
  );

  // Filters, search & selection
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [searchingNominatim, setSearchingNominatim] = useState<boolean>(false);
  const [nominatimNote, setNominatimNote] = useState<string | null>(null);
  const [activeCategories, setActiveCategories] = useState<Set<PoiCategory>>(
    () => new Set(ALL_CATEGORIES)
  );
  const [selectedPoi, setSelectedPoi] = useState<OsmPoi | null>(null);

  const iconCacheRef = useRef<Record<string, L.DivIcon>>({});
  const getCachedIcon = useCallback((cat: PoiCategory, selected: boolean) => {
    const key = `${cat}-${selected ? "1" : "0"}`;
    if (!iconCacheRef.current[key]) {
      iconCacheRef.current[key] = buildPoiIcon(cat, selected);
    }
    return iconCacheRef.current[key];
  }, []);

  const syncCoordsToLiveCamera = useCallback(
    async (lat: number, lon: number, accuracy_m: number | null, label: string | null) => {
      if (!operator?.name) return;
      try {
        await sentinelApi.updateLiveCameraLocation({
          latitude: lat,
          longitude: lon,
          accuracy_m,
          location_label: label,
        });
      } catch {
        // Non-fatal if camera endpoints are offline
      }
    },
    [operator?.name]
  );

  const refreshBackendGeospatial = useCallback(async () => {
    try {
      const [camsRes, incsRes, zonesRes] = await Promise.all([
        sentinelApi.getGeospatialCameras(),
        sentinelApi.getGeospatialIncidents(),
        sentinelApi.getGeospatialZones(),
      ]);
      setDbCameras(camsRes.markers || []);
      setDbIncidents(incsRes.markers || []);
      setDbZones(zonesRes.zones || []);

      // Check backend's latest acknowledged live alarm if nothing came in router state yet
      if (operator?.name) {
        try {
          const liveSt = await sentinelApi.getLiveCameraStatus();
          if (liveSt.last_acknowledged_alarm && !alarmFocus) {
            const ack = liveSt.last_acknowledged_alarm;
            const derived: AlarmGeospatialFocus = {
              source:
                ack.source === "live-monitoring" ? "live-monitoring" : "crowd-intelligence",
              alarmType:
                ack.alarm_type === "FACE_WATCHLIST_MATCH"
                  ? "FACE_WATCHLIST_MATCH"
                  : "CROWD_THRESHOLD_EXCEEDED",
              title:
                ack.alarm_type === "FACE_WATCHLIST_MATCH"
                  ? `Face Match Alarm${ack.matched_label ? `: ${ack.matched_label}` : ""}`
                  : `Crowd Limit Exceeded (${ack.person_count ?? "?"} / ${ack.crowd_threshold ?? "?"})`,
              summary:
                ack.alarm_type === "FACE_WATCHLIST_MATCH"
                  ? `Watchlist match triggered on ${ack.camera_code || "CAM-DROID-01"}.`
                  : `Crowd threshold exceeded on ${ack.camera_code || "CAM-DROID-01"}.`,
              incidentCode: ack.incident_code,
              cameraCode: ack.camera_code,
              latitude: ack.latitude ?? liveSt.latitude ?? null,
              longitude: ack.longitude ?? liveSt.longitude ?? null,
              accuracy_m: ack.location_accuracy_m ?? liveSt.location_accuracy_m ?? null,
              locationLabel: ack.location_label ?? liveSt.location_label ?? null,
              personCount: ack.person_count ?? undefined,
              crowdThreshold: ack.crowd_threshold ?? undefined,
              densityLevel: ack.density_level ?? undefined,
              matchedLabel: ack.matched_label ?? undefined,
              matchedSimilarity: ack.matched_similarity ?? undefined,
              triggeredAt: ack.acknowledged_at,
            };
            setAlarmFocus(derived);
          }
        } catch {
          // ignore
        }
      }
    } catch {
      // Backend optional; map tiles & live GPS continue working
    }
  }, [operator?.name, alarmFocus]);

  const requestLiveDeviceLocation = useCallback(
    async (flyOnAcquire = true) => {
      setGpsStatus("acquiring");
      const res = await acquireBrowserLocation({ timeoutMs: 8500, withAddress: true });
      if (res.fix) {
        const fix = res.fix;
        setLiveGpsFix(fix);
        setGpsStatus(fix.source === "browser_gps" || fix.source === "manual_pin" ? "live" : "unavailable");
        setGpsNote(
          fix.accuracy_m != null
            ? `Verified GPS fix (±${fix.accuracy_m}m)${fix.label ? ` · ${fix.label}` : ""}`
            : fix.label || `${fix.latitude.toFixed(5)}, ${fix.longitude.toFixed(5)}`
        );
        await syncCoordsToLiveCamera(fix.latitude, fix.longitude, fix.accuracy_m, fix.label);

        // Refresh incidents so any recent CAM-DROID-01 incident picks up the real coordinates
        void sentinelApi
          .getGeospatialIncidents()
          .then((r) => setDbIncidents(r.markers || []))
          .catch(() => {});

        // Upgrade pending alarm location if it was unset or still using fallback (12.9762, 77.5929)
        setAlarmFocus((prev) => {
          if (!prev) return prev;
          const hadFallback =
            prev.latitude == null ||
            prev.longitude == null ||
            isApproximatelyEqual(
              prev.latitude,
              prev.longitude,
              DEFAULT_DROIDCAM_FALLBACK[0],
              DEFAULT_DROIDCAM_FALLBACK[1]
            );
          if (!hadFallback) return prev;
          const updated: AlarmGeospatialFocus = {
            ...prev,
            latitude: fix.latitude,
            longitude: fix.longitude,
            accuracy_m: fix.accuracy_m,
            locationLabel: fix.label || prev.locationLabel,
          };
          savePendingAlarmFocus(updated);
          return updated;
        });

        if (flyOnAcquire) {
          setAnchorCenter([fix.latitude, fix.longitude]);
          setFlyTarget({
            lat: fix.latitude,
            lon: fix.longitude,
            zoom: 16,
            nonce: Date.now(),
          });
        }
      } else {
        const netFix = res.errorCode !== "permission_denied" ? await acquireApproxNetworkLocation() : null;
        if (netFix) {
          setLiveGpsFix(netFix);
          setGpsStatus("live");
          setGpsNote(`Approximate network fix (~1.5 km) · ${netFix.label || `${netFix.latitude.toFixed(4)}, ${netFix.longitude.toFixed(4)}`}`);
          await syncCoordsToLiveCamera(netFix.latitude, netFix.longitude, netFix.accuracy_m, netFix.label);
          if (flyOnAcquire) {
            setAnchorCenter([netFix.latitude, netFix.longitude]);
            setFlyTarget({
              lat: netFix.latitude,
              lon: netFix.longitude,
              zoom: 14,
              nonce: Date.now(),
            });
          }
          return;
        }
        setGpsStatus(res.errorCode === "permission_denied" ? "denied" : "unavailable");
        setGpsNote(
          res.errorCode === "permission_denied"
            ? "Location permission denied in browser. Allow Location access or click 'Pin on Map' to set your live camera coordinates."
            : "Device GPS signal unavailable on this PC. Click 'Pin on Map' or search your area below to mark your live camera location."
        );
      }
    },
    [syncCoordsToLiveCamera]
  );

  // Sync router navigation state if user triggers a fresh alarm redirect or See Location from Live Crowd Detector
  useEffect(() => {
    const stateObj = location.state as {
      alarmFocus?: AlarmGeospatialFocus;
      liveCrowdFocus?: {
        latitude: number | null;
        longitude: number | null;
        locationLabel?: string | null;
        personCount?: number;
      };
    } | null;
    const navFocus = stateObj?.alarmFocus;
    if (navFocus) {
      setAlarmFocus(navFocus);
      savePendingAlarmFocus(navFocus);
      setDirectoryTab("incidents");
      if (navFocus.latitude != null && navFocus.longitude != null) {
        setAnchorCenter([navFocus.latitude, navFocus.longitude]);
        setFlyTarget({
          lat: navFocus.latitude,
          lon: navFocus.longitude,
          zoom: 16,
          nonce: Date.now(),
        });
      }
    }
    const crowdFocus = stateObj?.liveCrowdFocus;
    if (crowdFocus && crowdFocus.latitude != null && crowdFocus.longitude != null) {
      setAnchorCenter([crowdFocus.latitude, crowdFocus.longitude]);
      setFlyTarget({
        lat: crowdFocus.latitude,
        lon: crowdFocus.longitude,
        zoom: 18,
        nonce: Date.now(),
      });
    }
  }, [location.state]);

  // Poll live camera status so live crowd person red dots update in real time on the map
  useEffect(() => {
    let active = true;
    const fetchLiveStatus = () => {
      sentinelApi
        .getLiveCameraStatus()
        .then((st) => {
          if (active) setLiveCamStatus(st);
        })
        .catch(() => {});
    };
    fetchLiveStatus();
    const timer = window.setInterval(fetchLiveStatus, 1500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  // Initial load + continuous live GPS watch while Geospatial Intelligence is open
  useEffect(() => {
    void refreshBackendGeospatial();
    const hasExplicitAlarm =
      alarmFocus?.latitude != null &&
      alarmFocus?.longitude != null &&
      !isApproximatelyEqual(
        alarmFocus.latitude,
        alarmFocus.longitude,
        DEFAULT_DROIDCAM_FALLBACK[0],
        DEFAULT_DROIDCAM_FALLBACK[1]
      );
    void requestLiveDeviceLocation(!hasExplicitAlarm);

    let lastSyncedLat = 0;
    let lastSyncedLon = 0;
    const stopWatch = watchBrowserLocation((fix) => {
      setLiveGpsFix(fix);
      setGpsStatus("live");
      setGpsNote(
        fix.accuracy_m != null
          ? `Live GPS fix (±${fix.accuracy_m}m)${fix.label ? ` · ${fix.label}` : ""}`
          : fix.label || `${fix.latitude.toFixed(5)}, ${fix.longitude.toFixed(5)}`
      );
      const moved =
        Math.abs(fix.latitude - lastSyncedLat) > 0.00015 ||
        Math.abs(fix.longitude - lastSyncedLon) > 0.00015;
      if (moved) {
        lastSyncedLat = fix.latitude;
        lastSyncedLon = fix.longitude;
        void syncCoordsToLiveCamera(fix.latitude, fix.longitude, fix.accuracy_m, fix.label);
      }
    });
    return () => stopWatch();
  }, [refreshBackendGeospatial, requestLiveDeviceLocation, syncCoordsToLiveCamera]);

  // Live Crowd Detector: map each detected person onto red map dots around the live location
  const livePersonDots = useMemo(() => {
    if (!liveCamStatus || liveCamStatus.processing_status !== "monitoring") return [];
    const count = Math.max(0, liveCamStatus.person_count ?? 0);
    if (count === 0) return [];

    const baseLat =
      liveCamStatus.latitude != null
        ? liveCamStatus.latitude
        : liveGpsFix?.latitude ?? anchorCenter[0];
    const baseLon =
      liveCamStatus.longitude != null
        ? liveCamStatus.longitude
        : liveGpsFix?.longitude ?? anchorCenter[1];

    const fw = Math.max(1, liveCamStatus.width || 640);
    const fh = Math.max(1, liveCamStatus.height || 480);
    const personDets = (liveCamStatus.detections || []).filter(
      (d) => d.object_class === "person"
    );

    // ~35m x 25m camera field-of-view spread around the live GPS coordinate
    const latSpan = 0.00024;
    const lonSpan = 0.00032;
    const dots: { id: string; lat: number; lon: number; trackId: number | null }[] = [];

    for (let i = 0; i < count; i += 1) {
      const det = personDets[i];
      if (det && Array.isArray(det.bbox) && det.bbox.length >= 4) {
        const cx = (det.bbox[0] + det.bbox[2]) * 0.5;
        const cy = (det.bbox[1] + det.bbox[3]) * 0.5;
        const nx = cx / fw - 0.5;
        const ny = 0.5 - cy / fh;
        dots.push({
          id: `live-person-${i}`,
          lat: baseLat + ny * latSpan,
          lon: baseLon + nx * lonSpan,
          trackId: det.tracking_id ?? null,
        });
      } else {
        const angle = (i * 2.39996) % (Math.PI * 2);
        const radius = 0.00004 + (i % 5) * 0.000025;
        dots.push({
          id: `live-person-${i}`,
          lat: baseLat + Math.sin(angle) * radius,
          lon: baseLon + Math.cos(angle) * radius,
          trackId: null,
        });
      }
    }
    return dots;
  }, [liveCamStatus, liveGpsFix, anchorCenter]);

  // Ensure alarm marker popup opens automatically whenever an alarm focus is active & centered
  const resolvedAlarmCoords = useMemo<[number, number] | null>(() => {
    if (!alarmFocus) return null;
    if (alarmFocus.latitude != null && alarmFocus.longitude != null) {
      const isDefaultFallback = isApproximatelyEqual(
        alarmFocus.latitude,
        alarmFocus.longitude,
        DEFAULT_DROIDCAM_FALLBACK[0],
        DEFAULT_DROIDCAM_FALLBACK[1]
      );
      if (isDefaultFallback && liveGpsFix) {
        return [liveGpsFix.latitude, liveGpsFix.longitude];
      }
      return [alarmFocus.latitude, alarmFocus.longitude];
    }
    if (alarmFocus.incidentCode) {
      const match = dbIncidents.find((i) => i.incident_code === alarmFocus.incidentCode);
      if (match) return [match.latitude, match.longitude];
    }
    if (liveGpsFix) return [liveGpsFix.latitude, liveGpsFix.longitude];
    const camMatch = dbCameras.find((c) => c.code === alarmFocus.cameraCode || c.code === "CAM-DROID-01");
    if (camMatch) return [camMatch.latitude, camMatch.longitude];
    return null;
  }, [alarmFocus, dbIncidents, dbCameras, liveGpsFix]);

  // Automatically resolve street/area address for alarm coordinates if missing
  useEffect(() => {
    if (!alarmFocus || alarmFocus.locationLabel || !resolvedAlarmCoords) return;
    let cancelled = false;
    reverseGeocodeCoords(resolvedAlarmCoords[0], resolvedAlarmCoords[1]).then((addr) => {
      if (cancelled || !addr) return;
      setAlarmFocus((prev) => (prev ? { ...prev, locationLabel: addr } : prev));
    });
    return () => {
      cancelled = true;
    };
  }, [alarmFocus, resolvedAlarmCoords]);

  useEffect(() => {
    if (!resolvedAlarmCoords) return;
    setAnchorCenter(resolvedAlarmCoords);
    setFlyTarget({
      lat: resolvedAlarmCoords[0],
      lon: resolvedAlarmCoords[1],
      zoom: 16,
      nonce: Date.now(),
    });
    const t = window.setTimeout(() => {
      alarmMarkerRef.current?.openPopup();
    }, 550);
    return () => window.clearTimeout(t);
  }, [resolvedAlarmCoords?.[0], resolvedAlarmCoords?.[1], alarmFocus?.triggeredAt]);

  const loadLivePois = useCallback(
    async (centerLat: number, centerLon: number, forceRefresh = false) => {
      setPoiError(null);
      const cacheKey = `${CACHE_KEY_PREFIX}${centerLat.toFixed(2)}_${centerLon.toFixed(2)}`;

      if (!forceRefresh) {
        try {
          const raw = localStorage.getItem(cacheKey);
          if (raw) {
            const cached = JSON.parse(raw) as CachedPoiPayload;
            if (cached?.pois?.length > 0 && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
              setPois(cached.pois);
              setPoiStatus("cached");
              return;
            }
          }
        } catch {
          // Ignore corrupted cache
        }
      }

      setPoiStatus("loading");
      const fallbackArea = `${centerLat.toFixed(4)}, ${centerLon.toFixed(4)} Vicinity`;
      const overpassQuery = `[out:json][timeout:22];
(
  nwr(around:${RADIUS_METERS},${centerLat},${centerLon})[name]["shop"];
  nwr(around:${RADIUS_METERS},${centerLat},${centerLon})[name]["amenity"~"restaurant|cafe|fast_food|hospital|clinic|pharmacy|bank|atm|bus_station|fuel|police"];
  nwr(around:${RADIUS_METERS},${centerLat},${centerLon})[name]["tourism"~"hotel|attraction|museum"];
  nwr(around:${RADIUS_METERS},${centerLat},${centerLon})[name]["office"];
  nwr(around:${RADIUS_METERS},${centerLat},${centerLon})[name]["building"~"commercial|office|retail|hotel|hospital"];
  node(around:${RADIUS_METERS},${centerLat},${centerLon})[name]["railway"~"station|subway_entrance"];
  node(around:${RADIUS_METERS},${centerLat},${centerLon})[name]["highway"="bus_stop"];
  nwr(around:${RADIUS_METERS},${centerLat},${centerLon})[name]["leisure"~"park|garden"];
);
out center 350;`;

      let lastErrMsg = "Unable to reach OpenStreetMap Overpass servers.";
      for (const endpoint of DEFAULT_OVERPASS_ENDPOINTS) {
        const controller = new AbortController();
        const timeoutId = window.setTimeout(() => controller.abort(), 16000);
        try {
          const resp = await fetch(endpoint, {
            method: "POST",
            headers: {
              "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
            },
            body: new URLSearchParams({ data: overpassQuery }).toString(),
            signal: controller.signal,
          });
          window.clearTimeout(timeoutId);
          if (!resp.ok) {
            lastErrMsg = `Overpass HTTP ${resp.status} from ${new URL(endpoint).hostname}`;
            continue;
          }
          const json = (await resp.json()) as {
            elements?: Array<{
              id: number;
              type: string;
              lat?: number;
              lon?: number;
              center?: { lat: number; lon: number };
              tags?: Record<string, string>;
            }>;
          };
          const elements = json.elements ?? [];
          const dedupMap = new Map<string, OsmPoi>();

          for (const el of elements) {
            const tags = el.tags || {};
            const rawName = (tags.name || tags["name:en"] || "").trim();
            if (!rawName) continue;

            const elLat = el.lat ?? el.center?.lat;
            const elLon = el.lon ?? el.center?.lon;
            if (typeof elLat !== "number" || typeof elLon !== "number") continue;

            const dist = computeHaversineKm(centerLat, centerLon, elLat, elLon);
            if (dist > RADIUS_KM) continue;

            const { category, subType } = classifyOsmTags(tags);
            const { address, road } = buildAddressFromTags(tags, fallbackArea);
            const dedupKey = `${rawName.toLowerCase()}|${category}|${elLat.toFixed(3)}|${elLon.toFixed(3)}`;
            if (dedupMap.has(dedupKey)) continue;

            dedupMap.set(dedupKey, {
              id: `${el.type}-${el.id}`,
              name: rawName,
              category,
              subType,
              latitude: elLat,
              longitude: elLon,
              distanceKm: Number(dist.toFixed(2)),
              address,
              road,
              openingHours: tags.opening_hours,
              phone: tags.phone || tags["contact:phone"],
              website: tags.website || tags["contact:website"],
              source: "overpass",
            });
          }

          const sortedPois = Array.from(dedupMap.values()).sort(
            (a, b) => a.distanceKm - b.distanceKm
          );
          setPois(sortedPois);
          setPoiStatus("live");

          try {
            const toCache: CachedPoiPayload = {
              fetchedAt: Date.now(),
              pois: sortedPois,
            };
            localStorage.setItem(cacheKey, JSON.stringify(toCache));
          } catch {
            // ignore storage quota
          }
          return;
        } catch (err) {
          window.clearTimeout(timeoutId);
          lastErrMsg =
            err instanceof Error && err.name === "AbortError"
              ? `Timeout contacting ${new URL(endpoint).hostname}`
              : `Network error contacting ${new URL(endpoint).hostname}`;
        }
      }

      setPoiStatus("error");
      setPoiError(lastErrMsg);
    },
    []
  );

  useEffect(() => {
    void loadLivePois(anchorCenter[0], anchorCenter[1], false);
  }, [anchorCenter[0], anchorCenter[1], loadLivePois]);

  const handleManualPinLocation = async (lat: number, lon: number) => {
    setPickLocationMode(false);
    const label = await reverseGeocodeCoords(lat, lon);
    const manualFix: LiveLocationFix = {
      latitude: lat,
      longitude: lon,
      accuracy_m: 15,
      label,
      timestamp: Date.now(),
      source: "manual_pin",
    };
    saveCachedOperatorLocation(manualFix);
    setLiveGpsFix(manualFix);
    setGpsStatus("live");
    setGpsNote(`Pinned live location: ${label}`);
    await syncCoordsToLiveCamera(lat, lon, 15, label);
    void refreshBackendGeospatial();

    setAlarmFocus((prev) => {
      if (!prev) return prev;
      const updated = { ...prev, latitude: lat, longitude: lon, locationLabel: label, accuracy_m: 15 };
      savePendingAlarmFocus(updated);
      return updated;
    });
    setAnchorCenter([lat, lon]);
    setFlyTarget({ lat, lon, zoom: 16, nonce: Date.now() });
    notify({
      type: "success",
      title: "Live Location Updated",
      message: `Camera & alarm location pinned to ${label} (${lat.toFixed(4)}, ${lon.toFixed(4)}).`,
    });
  };

  const handleNominatimSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;

    setSearchingNominatim(true);
    setNominatimNote(null);
    const [cLat, cLon] = anchorCenter;
    const bounds = getBoundsAround(cLat, cLon, RADIUS_KM);
    const viewbox = [
      bounds.getWest().toFixed(5),
      bounds.getNorth().toFixed(5),
      bounds.getEast().toFixed(5),
      bounds.getSouth().toFixed(5),
    ].join(",");

    try {
      // Search near active location first; fall back to global search if user is locating another city/address
      let resp = await fetch(
        `${NOMINATIM_SEARCH_URL}?q=${encodeURIComponent(
          q
        )}&format=jsonv2&addressdetails=1&extratags=1&limit=10&bounded=1&viewbox=${viewbox}`,
        { headers: { Accept: "application/json" } }
      );
      let rows = (resp.ok ? await resp.json() : []) as Array<{
        place_id: number;
        lat: string;
        lon: string;
        display_name: string;
        name?: string;
        class?: string;
        type?: string;
        address?: Record<string, string>;
      }>;

      let boundedLocal = true;
      if (rows.length === 0) {
        boundedLocal = false;
        resp = await fetch(
          `${NOMINATIM_SEARCH_URL}?q=${encodeURIComponent(
            q
          )}&format=jsonv2&addressdetails=1&extratags=1&limit=8`,
          { headers: { Accept: "application/json" } }
        );
        rows = resp.ok ? await resp.json() : [];
      }

      const validFound: OsmPoi[] = [];
      for (const r of rows) {
        const pLat = Number(r.lat);
        const pLon = Number(r.lon);
        if (!Number.isFinite(pLat) || !Number.isFinite(pLon)) continue;
        const dist = computeHaversineKm(cLat, cLon, pLat, pLon);
        if (boundedLocal && dist > RADIUS_KM) continue;
        const rawName = (r.name || r.display_name.split(",")[0] || q).trim();
        const tagSim: Record<string, string> = {};
        if (r.class && r.type) tagSim[r.class] = r.type;
        const { category, subType } = classifyOsmTags(tagSim);
        validFound.push({
          id: `nom-${r.place_id}`,
          name: rawName,
          category,
          subType: subType || (r.type || "place").replace(/_/g, " "),
          latitude: pLat,
          longitude: pLon,
          distanceKm: Number(dist.toFixed(2)),
          address: r.display_name,
          road: r.address?.road,
          source: "nominatim",
        });
      }

      if (validFound.length === 0) {
        setNominatimNote(`No verified OpenStreetMap location matched "${q}".`);
        return;
      }

      setPois((prev) => {
        const existingKeys = new Set(
          prev.map((p) => `${p.name.toLowerCase()}|${p.latitude.toFixed(3)}|${p.longitude.toFixed(3)}`)
        );
        const additions = validFound.filter(
          (v) =>
            !existingKeys.has(
              `${v.name.toLowerCase()}|${v.latitude.toFixed(3)}|${v.longitude.toFixed(3)}`
            )
        );
        return [...additions, ...prev];
      });

      const top = validFound[0];
      setActiveCategories((prev) => {
        if (prev.has(top.category)) return prev;
        const next = new Set(prev);
        next.add(top.category);
        return next;
      });
      setDirectoryTab("pois");
      handleFocusPoi(top);
      setNominatimNote(
        `Located "${top.name}" (${top.latitude.toFixed(4)}, ${top.longitude.toFixed(4)}).`
      );
    } catch {
      setNominatimNote("Unable to contact OpenStreetMap Nominatim search right now.");
    } finally {
      setSearchingNominatim(false);
    }
  };

  const handleFocusPoi = (poi: OsmPoi) => {
    setSelectedIncident(null);
    setSelectedCamera(null);
    setSelectedPoi(poi);
    setFlyTarget({
      lat: poi.latitude,
      lon: poi.longitude,
      zoom: 16,
      nonce: Date.now(),
    });
    window.setTimeout(() => {
      const m = markerRefs.current[poi.id];
      if (m) m.openPopup();
    }, 350);
  };

  const handleFocusIncident = (inc: IncidentMarker) => {
    setSelectedPoi(null);
    setSelectedCamera(null);
    setSelectedIncident(inc);
    setAnchorCenter([inc.latitude, inc.longitude]);
    setFlyTarget({
      lat: inc.latitude,
      lon: inc.longitude,
      zoom: 17,
      nonce: Date.now(),
    });
    window.setTimeout(() => {
      markerRefs.current[`inc-${inc.id}`]?.openPopup();
    }, 380);
  };

  const handleFocusCamera = (cam: Camera) => {
    setSelectedPoi(null);
    setSelectedIncident(null);
    setSelectedCamera(cam);
    setAnchorCenter([cam.latitude, cam.longitude]);
    setFlyTarget({
      lat: cam.latitude,
      lon: cam.longitude,
      zoom: 16,
      nonce: Date.now(),
    });
    window.setTimeout(() => {
      markerRefs.current[`cam-${cam.id}`]?.openPopup();
    }, 380);
  };

  const handleToggleCategory = (cat: PoiCategory) => {
    setActiveCategories((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) {
        next.delete(cat);
      } else {
        next.add(cat);
      }
      return next;
    });
  };

  const categoryCounts = useMemo(() => {
    const counts: Record<PoiCategory, number> = {
      mall_shop: 0,
      food: 0,
      hotel: 0,
      health: 0,
      finance: 0,
      transport: 0,
      office: 0,
      landmark: 0,
    };
    for (const p of pois) {
      counts[p.category] += 1;
    }
    return counts;
  }, [pois]);

  const filteredPois = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return pois.filter((p) => {
      if (!activeCategories.has(p.category)) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.subType.toLowerCase().includes(q) ||
        p.address.toLowerCase().includes(q) ||
        CATEGORY_META[p.category].label.toLowerCase().includes(q)
      );
    });
  }, [pois, activeCategories, searchQuery]);

  const getCategoryIconComponent = (cat: PoiCategory) => {
    switch (cat) {
      case "mall_shop":
        return <ShoppingBag className="h-3.5 w-3.5" />;
      case "food":
        return <Utensils className="h-3.5 w-3.5" />;
      case "hotel":
        return <Hotel className="h-3.5 w-3.5" />;
      case "health":
        return <Hospital className="h-3.5 w-3.5" />;
      case "finance":
        return <Landmark className="h-3.5 w-3.5" />;
      case "transport":
        return <Bus className="h-3.5 w-3.5" />;
      case "office":
        return <Building2 className="h-3.5 w-3.5" />;
      default:
        return <Compass className="h-3.5 w-3.5" />;
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Geospatial Intelligence & Live Incident Map"
        breadcrumbs={["Command Portal", "Geospatial Intelligence"]}
      />

      {/* ACTIVE ALARM ORIGIN BANNER (When coming from Live Monitoring or Crowd Intelligence) */}
      {alarmFocus && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-4 rounded-xl border-2 border-red-500 bg-red-50 px-5 py-4 text-xs text-red-950 shadow-md"
        >
          <div className="flex items-start gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-red-600 text-white shadow">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-red-600 px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-white">
                  {alarmFocus.alarmType === "FACE_WATCHLIST_MATCH"
                    ? "FACE WATCHLIST ALARM"
                    : "CROWD LIMIT ALARM"}
                </span>
                <span className="rounded border border-red-300 bg-white px-2 py-0.5 font-mono text-[10px] font-bold text-red-800">
                  Source:{" "}
                  {alarmFocus.source === "live-monitoring"
                    ? "Live Monitoring"
                    : "Crowd Intelligence"}
                </span>
                {alarmFocus.incidentCode && (
                  <span className="font-mono text-[11px] font-bold text-red-900">
                    Incident: {alarmFocus.incidentCode}
                  </span>
                )}
              </div>
              <p className="text-sm font-extrabold text-red-900">{alarmFocus.title}</p>
              <p className="font-medium text-red-900">{alarmFocus.summary}</p>
              <div className="flex flex-wrap items-center gap-3 pt-0.5 text-[11px] font-semibold text-red-950">
                <span className="inline-flex items-center gap-1">
                  <MapPin className="h-3.5 w-3.5 text-red-600" />
                  Location:{" "}
                  {alarmFocus.locationLabel ||
                    (resolvedAlarmCoords
                      ? `${resolvedAlarmCoords[0].toFixed(5)}, ${resolvedAlarmCoords[1].toFixed(5)}`
                      : "Waiting for live GPS fix...")}
                </span>
                {resolvedAlarmCoords && (
                  <span className="font-mono text-[10px] text-red-800">
                    GPS: {resolvedAlarmCoords[0].toFixed(5)}, {resolvedAlarmCoords[1].toFixed(5)}
                    {alarmFocus.accuracy_m != null ? ` (±${alarmFocus.accuracy_m}m)` : ""}
                  </span>
                )}
                {alarmFocus.cameraCode && (
                  <span className="font-mono text-[10px] text-red-800">
                    Camera: {alarmFocus.cameraCode}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {resolvedAlarmCoords && (
              <button
                type="button"
                onClick={() => {
                  setAnchorCenter(resolvedAlarmCoords);
                  setFlyTarget({
                    lat: resolvedAlarmCoords[0],
                    lon: resolvedAlarmCoords[1],
                    zoom: 17,
                    nonce: Date.now(),
                  });
                  window.setTimeout(() => alarmMarkerRef.current?.openPopup(), 350);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-2 text-xs font-bold text-white hover:bg-red-700"
              >
                <Crosshair className="h-3.5 w-3.5" />
                Focus Alarm Point
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate("/incidents")}
              className="rounded-lg border border-red-300 bg-white px-3 py-2 text-xs font-semibold text-red-900 hover:bg-red-100"
            >
              Review Incidents
            </button>
            <button
              type="button"
              onClick={() => {
                clearPendingAlarmFocus();
                setAlarmFocus(null);
              }}
              className="rounded-lg border border-red-200 bg-white/70 p-2 text-red-700 hover:bg-white"
              title="Dismiss alarm highlight"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* LIVE DEVICE GPS & GEOSPATIAL CONTROLS BAR */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-sentinel-border bg-white px-4 py-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-3">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-bold ${
              gpsStatus === "live"
                ? "bg-emerald-50 text-emerald-800 border border-emerald-300"
                : gpsStatus === "acquiring"
                  ? "bg-sky-50 text-sky-800 border border-sky-300"
                  : "bg-amber-50 text-amber-800 border border-amber-300"
            }`}
          >
            <Radio
              className={`h-3.5 w-3.5 ${gpsStatus === "live" ? "text-emerald-600" : "text-amber-600"}`}
            />
            {gpsStatus === "live"
              ? "LIVE DEVICE GPS ACTIVE"
              : gpsStatus === "acquiring"
                ? "REQUESTING LIVE GPS..."
                : "GPS PERMISSION / FALLBACK"}
          </span>

          <div className="text-xs text-sentinel-navy">
            {liveGpsFix ? (
              <span className="font-medium">
                {liveGpsFix.label || `${liveGpsFix.latitude.toFixed(5)}, ${liveGpsFix.longitude.toFixed(5)}`}
                <span className="ml-2 font-mono text-[11px] text-sentinel-muted">
                  ({liveGpsFix.latitude.toFixed(5)}, {liveGpsFix.longitude.toFixed(5)}
                  {liveGpsFix.accuracy_m != null ? ` · ±${liveGpsFix.accuracy_m}m` : ""})
                </span>
              </span>
            ) : (
              <span className="text-sentinel-muted">
                {gpsNote || "Enable browser Location Services to lock live coordinates automatically."}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void requestLiveDeviceLocation(true)}
            className="inline-flex items-center gap-1.5 rounded border border-sentinel-blue bg-sentinel-blue px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-700"
          >
            <LocateFixed className="h-3.5 w-3.5" />
            {gpsStatus === "acquiring" ? "Locating..." : "Locate My Live GPS"}
          </button>

          <button
            type="button"
            onClick={() => {
              setPickLocationMode((v) => !v);
              notify({
                type: "info",
                title: pickLocationMode ? "Map Pin Mode Cancelled" : "Click Map to Set Live Location",
                message: pickLocationMode
                  ? "Normal map browsing restored."
                  : "Click anywhere on the map to set your live camera/alarm coordinates.",
              });
            }}
            className={`inline-flex items-center gap-1.5 rounded border px-3 py-1.5 text-xs font-semibold ${
              pickLocationMode
                ? "border-amber-500 bg-amber-100 text-amber-900"
                : "border-sentinel-border bg-white text-sentinel-navy hover:bg-sentinel-bg"
            }`}
          >
            <MapPin className="h-3.5 w-3.5" />
            {pickLocationMode ? "Click Map Now..." : "Pin Location on Map"}
          </button>

          <button
            type="button"
            onClick={() => {
              setAnchorCenter(CYBER_TOWERS_CENTER);
              setFlyTarget({
                lat: CYBER_TOWERS_CENTER[0],
                lon: CYBER_TOWERS_CENTER[1],
                zoom: 13,
                nonce: Date.now(),
              });
            }}
            className="inline-flex items-center gap-1 rounded border border-sentinel-border bg-sentinel-bg px-2.5 py-1.5 text-[11px] font-semibold text-sentinel-navy hover:bg-slate-200"
          >
            <Compass className="h-3.5 w-3.5 text-amber-600" />
            Cyber Towers Hub
          </button>

          <button
            type="button"
            onClick={() => void refreshBackendGeospatial()}
            className="inline-flex items-center gap-1 rounded border border-sentinel-border bg-white px-2.5 py-1.5 text-[11px] font-semibold text-sentinel-navy hover:bg-sentinel-bg"
            title="Refresh incidents & cameras from backend"
          >
            <RefreshCw className="h-3 w-3" />
            Refresh
          </button>
        </div>
      </div>

      {poiError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-red-300 bg-red-50 px-3.5 py-2 text-xs text-red-900">
          <span>
            <strong>OSM Overpass Notice:</strong> {poiError}. Map tiles, Live GPS, Incidents, and Cameras remain active.
          </span>
          <button
            type="button"
            onClick={() => void loadLivePois(anchorCenter[0], anchorCenter[1], true)}
            className="rounded border border-red-300 bg-white px-2.5 py-1 font-semibold text-red-700 hover:bg-red-100"
          >
            Retry Nearby Places
          </button>
        </div>
      )}

      {/* Search Bar, Layer Toggles & Category Filters */}
      <div className="rounded-lg border border-sentinel-border bg-white p-3.5 shadow-sm">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <form onSubmit={handleNominatimSearch} className="flex flex-1 items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-sentinel-muted" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setNominatimNote(null);
                }}
                placeholder="Search any address, landmark, hospital, transit stop, or city..."
                className="w-full rounded border border-sentinel-border bg-sentinel-bg py-1.5 pl-8 pr-8 text-xs text-sentinel-navy focus:border-sentinel-blue focus:bg-white focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setNominatimNote(null);
                  }}
                  className="absolute right-2 top-1.5 rounded p-0.5 text-sentinel-muted hover:text-sentinel-navy"
                  title="Clear search"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <button
              type="submit"
              disabled={searchingNominatim || !searchQuery.trim()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded bg-sentinel-blue px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              <Navigation className="h-3.5 w-3.5" />
              {searchingNominatim ? "Locating..." : "Locate"}
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-2 text-[11px] text-sentinel-muted">
            <label className="inline-flex cursor-pointer items-center gap-1 font-semibold text-red-700">
              <input
                type="checkbox"
                checked={showIncidentsLayer}
                onChange={(e) => setShowIncidentsLayer(e.target.checked)}
                className="accent-red-600"
              />
              Incidents ({dbIncidents.length})
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1 font-semibold text-emerald-700">
              <input
                type="checkbox"
                checked={showCamerasLayer}
                onChange={(e) => setShowCamerasLayer(e.target.checked)}
                className="accent-emerald-600"
              />
              Cameras ({dbCameras.length})
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1 font-semibold text-amber-700">
              <input
                type="checkbox"
                checked={showZonesLayer}
                onChange={(e) => setShowZonesLayer(e.target.checked)}
                className="accent-amber-600"
              />
              Zones ({dbZones.length})
            </label>
            <span>·</span>
            <button
              type="button"
              onClick={() => setActiveCategories(new Set(ALL_CATEGORIES))}
              className="font-semibold text-sentinel-blue hover:underline"
            >
              All POIs
            </button>
            <button
              type="button"
              onClick={() => setActiveCategories(new Set())}
              className="font-semibold text-sentinel-muted hover:underline"
            >
              Hide POIs
            </button>
          </div>
        </div>

        {nominatimNote && (
          <p className="mt-2 rounded border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] text-sentinel-navy">
            {nominatimNote}
          </p>
        )}

        {/* POI Category Filter Pills */}
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {ALL_CATEGORIES.map((cat) => {
            const meta = CATEGORY_META[cat];
            const active = activeCategories.has(cat);
            return (
              <button
                key={cat}
                type="button"
                onClick={() => handleToggleCategory(cat)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                  active
                    ? "border-sentinel-navy bg-sentinel-navy/5 text-sentinel-navy"
                    : "border-sentinel-border bg-white text-sentinel-muted opacity-60 hover:opacity-100"
                }`}
              >
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: meta.color }} />
                {getCategoryIconComponent(cat)}
                <span>{meta.shortLabel}</span>
                <span className="font-mono text-[10px] opacity-80">({categoryCounts[cat]})</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Primary Map (Left 8 cols) + Incident/Camera/POI Inspector & Directory (Right 4 cols) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <div
            ref={mapWrapperRef}
            className={`relative h-[600px] w-full overflow-hidden rounded-lg border bg-white shadow-sm ${
              pickLocationMode ? "border-2 border-amber-500 cursor-crosshair" : "border-sentinel-border"
            }`}
          >
            <button
              type="button"
              onClick={() => mapWrapperRef.current?.requestFullscreen?.().catch(() => {})}
              className="absolute right-2.5 top-2.5 z-[400] inline-flex items-center gap-1 rounded border border-sentinel-border bg-white px-2.5 py-1 text-[11px] font-semibold text-sentinel-navy shadow hover:bg-sentinel-bg"
              title="Toggle fullscreen map"
            >
              <Maximize2 className="h-3 w-3" />
              Fullscreen
            </button>

            <div className="pointer-events-none absolute bottom-2.5 left-2.5 z-[400] rounded border border-sentinel-border bg-white/95 px-2.5 py-1 text-[10px] text-sentinel-navy shadow">
              Zoom: <strong className="font-mono">{mapZoom}</strong> · Center:{" "}
              <strong className="font-mono">
                {anchorCenter[0].toFixed(4)}, {anchorCenter[1].toFixed(4)}
              </strong>
            </div>

            <MapContainer
              center={anchorCenter}
              zoom={15}
              minZoom={3}
              maxZoom={19}
              scrollWheelZoom
              className="h-full w-full"
            >
              <TileLayer
                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              />

              <MapViewportController
                flyTarget={flyTarget}
                pickMode={pickLocationMode}
                onMapPick={(lat, lon) => void handleManualPinLocation(lat, lon)}
                onZoomChange={setMapZoom}
              />

              {/* Active 5 KM Perimeter Circle around current anchor */}
              <Circle
                center={anchorCenter}
                radius={RADIUS_METERS}
                pathOptions={{
                  color: "#1E3A8A",
                  weight: 2,
                  dashArray: "8 6",
                  fillColor: "#1E5AA8",
                  fillOpacity: 0.04,
                }}
              />

              {/* Live Device / DroidCam GPS Location Marker & Accuracy Circle */}
              {liveGpsFix && (
                <>
                  {liveGpsFix.accuracy_m != null && liveGpsFix.accuracy_m > 0 && (
                    <Circle
                      center={[liveGpsFix.latitude, liveGpsFix.longitude]}
                      radius={Math.min(1200, liveGpsFix.accuracy_m)}
                      pathOptions={{
                        color: "#0284C7",
                        weight: 1.5,
                        fillColor: "#38BDF8",
                        fillOpacity: 0.14,
                      }}
                    />
                  )}
                  <Marker
                    position={[liveGpsFix.latitude, liveGpsFix.longitude]}
                    icon={LIVE_GPS_ICON}
                    zIndexOffset={1100}
                  >
                    <Tooltip direction="bottom" offset={[0, 12]}>
                      <span className="font-bold text-sky-900">Your Live Device GPS</span>
                    </Tooltip>
                    <Popup>
                      <div className="min-w-[210px] space-y-1 text-xs">
                        <span className="inline-block rounded bg-sky-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-sky-900">
                          LIVE OPERATOR / DROIDCAM GPS
                        </span>
                        <p className="text-sm font-bold text-sentinel-navy">
                          {liveGpsFix.label || "Live Device Position"}
                        </p>
                        <p className="font-mono text-[11px] text-sentinel-blue">
                          {liveGpsFix.latitude.toFixed(5)}, {liveGpsFix.longitude.toFixed(5)}
                          {liveGpsFix.accuracy_m != null ? ` (±${liveGpsFix.accuracy_m}m)` : ""}
                        </p>
                      </div>
                    </Popup>
                  </Marker>
                </>
              )}

              {/* Active Stopped/Incoming Alarm Incident Beacon */}
              {alarmFocus && resolvedAlarmCoords && (
                <>
                  <Circle
                    center={resolvedAlarmCoords}
                    radius={220}
                    pathOptions={{
                      color: "#DC2626",
                      weight: 2.5,
                      fillColor: "#EF4444",
                      fillOpacity: 0.18,
                    }}
                  />
                  <Marker
                    position={resolvedAlarmCoords}
                    icon={ALARM_BEACON_ICON}
                    zIndexOffset={1500}
                    ref={(el) => {
                      alarmMarkerRef.current = el;
                    }}
                  >
                    <Tooltip direction="top" offset={[0, -20]} permanent>
                      <span className="font-extrabold text-red-700">
                        ALARM ORIGIN ·{" "}
                        {alarmFocus.alarmType === "FACE_WATCHLIST_MATCH"
                          ? alarmFocus.matchedLabel || "Face Match"
                          : `Crowd ${alarmFocus.personCount ?? ""}/${alarmFocus.crowdThreshold ?? ""}`}
                      </span>
                    </Tooltip>
                    <Popup>
                      <div className="min-w-[230px] space-y-1.5 text-xs">
                        <span className="inline-block rounded bg-red-600 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                          {alarmFocus.alarmType === "FACE_WATCHLIST_MATCH"
                            ? "FACE WATCHLIST ALARM"
                            : "CROWD LIMIT ALARM"}
                        </span>
                        <p className="text-sm font-extrabold text-red-900">{alarmFocus.title}</p>
                        <p className="text-[11px] text-sentinel-text">{alarmFocus.summary}</p>
                        <p className="text-[11px] font-semibold text-sentinel-navy">
                          Area: {alarmFocus.locationLabel || "Resolved GPS Coordinate"}
                        </p>
                        <p className="font-mono text-[10px] text-red-700">
                          GPS: {resolvedAlarmCoords[0].toFixed(5)}, {resolvedAlarmCoords[1].toFixed(5)}
                          {alarmFocus.incidentCode ? ` · ${alarmFocus.incidentCode}` : ""}
                        </p>
                      </div>
                    </Popup>
                  </Marker>
                </>
              )}

              {/* Live Crowd Detector: Exact Red Dots for Detected People */}
              {livePersonDots.map((dot, idx) => (
                <CircleMarker
                  key={dot.id}
                  center={[dot.lat, dot.lon]}
                  radius={6}
                  pathOptions={{
                    color: "#991B1B",
                    weight: 1.5,
                    fillColor: "#EF4444",
                    fillOpacity: 0.95,
                  }}
                >
                  <Tooltip direction="top" offset={[0, -6]}>
                    <span className="font-mono text-[11px] font-semibold text-red-700">
                      Live Person #{dot.trackId ?? idx + 1}
                    </span>
                  </Tooltip>
                </CircleMarker>
              ))}

              {/* Cyber Towers Reference Hub Marker */}
              <Marker position={CYBER_TOWERS_CENTER} icon={CYBER_TOWERS_ICON} zIndexOffset={400}>
                <Tooltip direction="top" offset={[0, -16]}>
                  <span className="font-bold text-sentinel-navy">Cyber Towers · HITEC City</span>
                </Tooltip>
                <Popup>
                  <div className="min-w-[200px] space-y-1 text-xs">
                    <span className="inline-block rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-900">
                      DEFAULT REFERENCE HUB
                    </span>
                    <p className="text-sm font-bold text-sentinel-navy">Cyber Towers, HITEC City</p>
                    <p className="font-mono text-[11px] text-sentinel-blue">17.4504° N, 78.3812° E</p>
                  </div>
                </Popup>
              </Marker>

              {/* Backend Registered Zones */}
              {showZonesLayer &&
                dbZones
                  .filter((z) => typeof z.latitude === "number" && typeof z.longitude === "number")
                  .map((z) => (
                    <Circle
                      key={`zone-${z.id}`}
                      center={[z.latitude as number, z.longitude as number]}
                      radius={z.radius_m || 180}
                      pathOptions={{
                        color: z.zone_type === "restricted" ? "#DC2626" : "#D97706",
                        weight: 2,
                        dashArray: "4 4",
                        fillColor: z.zone_type === "restricted" ? "#FCA5A5" : "#FDE68A",
                        fillOpacity: 0.16,
                      }}
                    >
                      <Popup>
                        <div className="space-y-1 text-xs">
                          <span className="font-mono text-[10px] font-bold text-amber-800">
                            ZONE {z.code} · {z.zone_type.toUpperCase()}
                          </span>
                          <p className="font-bold text-sentinel-navy">{z.name}</p>
                        </div>
                      </Popup>
                    </Circle>
                  ))}

              {/* Backend Cameras */}
              {showCamerasLayer &&
                dbCameras.map((cam) => {
                  const isSel = selectedCamera?.id === cam.id;
                  return (
                    <Marker
                      key={`cam-${cam.id}`}
                      position={[cam.latitude, cam.longitude]}
                      icon={buildCameraIcon(cam.status === "online", isSel)}
                      zIndexOffset={isSel ? 950 : 600}
                      ref={(el) => {
                        if (el) markerRefs.current[`cam-${cam.id}`] = el;
                        else delete markerRefs.current[`cam-${cam.id}`];
                      }}
                      eventHandlers={{
                        click: () => {
                          setSelectedPoi(null);
                          setSelectedIncident(null);
                          setSelectedCamera(cam);
                        },
                      }}
                    >
                      <Tooltip direction="right" offset={[10, 0]}>
                        <span className="text-[11px] font-bold text-emerald-900">
                          {cam.code} · {cam.name}
                        </span>
                      </Tooltip>
                      <Popup>
                        <div className="min-w-[200px] space-y-1 text-xs">
                          <span className="inline-block rounded bg-emerald-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-900">
                            CAMERA {cam.code} · {cam.status.toUpperCase()}
                          </span>
                          <p className="font-bold text-sentinel-navy">{cam.name}</p>
                          <p className="text-[11px] text-sentinel-muted">
                            {cam.sector} · {cam.stream_type}
                          </p>
                          <p className="font-mono text-[10px] text-sentinel-blue">
                            {cam.latitude.toFixed(5)}, {cam.longitude.toFixed(5)}
                          </p>
                        </div>
                      </Popup>
                    </Marker>
                  );
                })}

              {/* Backend Geospatial Incidents */}
              {showIncidentsLayer &&
                dbIncidents.map((inc) => {
                  const isSel = selectedIncident?.id === inc.id;
                  return (
                    <Marker
                      key={`inc-${inc.id}`}
                      position={[inc.latitude, inc.longitude]}
                      icon={buildIncidentIcon(inc.severity, isSel)}
                      zIndexOffset={isSel ? 1200 : 800}
                      ref={(el) => {
                        if (el) markerRefs.current[`inc-${inc.id}`] = el;
                        else delete markerRefs.current[`inc-${inc.id}`];
                      }}
                      eventHandlers={{
                        click: () => {
                          setSelectedPoi(null);
                          setSelectedCamera(null);
                          setSelectedIncident(inc);
                        },
                      }}
                    >
                      <Popup>
                        <div className="min-w-[215px] space-y-1 text-xs">
                          <span className="inline-block rounded bg-red-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-red-900">
                            {inc.incident_code} · {inc.severity} · {inc.status.toUpperCase()}
                          </span>
                          <p className="font-bold text-sentinel-navy">{inc.title}</p>
                          <p className="text-[11px] text-sentinel-muted">{inc.category}</p>
                          <p className="font-mono text-[10px] text-sentinel-blue">
                            {inc.latitude.toFixed(5)}, {inc.longitude.toFixed(5)}
                          </p>
                          <button
                            type="button"
                            onClick={() => navigate(`/incidents?selected=${inc.id}`)}
                            className="mt-1 rounded bg-sentinel-navy px-2 py-1 text-[10px] font-bold text-white hover:bg-blue-900"
                          >
                            Open Incident Review
                          </button>
                        </div>
                      </Popup>
                    </Marker>
                  );
                })}

              {/* Verified OSM Shops, Malls, Hospitals, Transit, Offices, Hotels & Landmarks */}
              {filteredPois.map((poi) => {
                const isSelected = selectedPoi?.id === poi.id;
                const meta = CATEGORY_META[poi.category];
                const showInlineLabel = isSelected || mapZoom >= 16;
                return (
                  <Marker
                    key={poi.id}
                    position={[poi.latitude, poi.longitude]}
                    icon={getCachedIcon(poi.category, isSelected)}
                    zIndexOffset={isSelected ? 900 : 100}
                    ref={(el) => {
                      if (el) markerRefs.current[poi.id] = el;
                      else delete markerRefs.current[poi.id];
                    }}
                    eventHandlers={{
                      click: () => {
                        setSelectedIncident(null);
                        setSelectedCamera(null);
                        setSelectedPoi(poi);
                      },
                    }}
                  >
                    {showInlineLabel && (
                      <Tooltip direction="right" offset={[10, 0]} permanent={isSelected}>
                        <span className="text-[11px] font-semibold text-sentinel-navy">
                          {poi.name}
                        </span>
                      </Tooltip>
                    )}
                    <Popup>
                      <div className="min-w-[215px] space-y-1 text-xs">
                        <span
                          className="inline-block rounded px-1.5 py-0.5 text-[10px] font-bold uppercase text-white"
                          style={{ backgroundColor: meta.color }}
                        >
                          {meta.shortLabel} · {poi.subType}
                        </span>
                        <p className="text-sm font-bold text-sentinel-navy">{poi.name}</p>
                        <p className="text-[11px] text-sentinel-muted">{poi.address}</p>
                        <p className="font-mono text-[10px] text-sentinel-blue">
                          {poi.distanceKm.toFixed(2)} km from focus · {poi.latitude.toFixed(4)},{" "}
                          {poi.longitude.toFixed(4)}
                        </p>
                      </div>
                    </Popup>
                  </Marker>
                );
              })}
            </MapContainer>
          </div>
        </div>

        {/* Right Side Panel: Selected Alarm / Incident / Camera Inspector + Directory Tabs */}
        <div className="flex h-[600px] flex-col gap-3 lg:col-span-4">
          <div className="rounded-lg border border-sentinel-border bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between border-b border-sentinel-border pb-2">
              <h2 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-sentinel-navy">
                <Crosshair className="h-4 w-4 text-sentinel-blue" />
                Location Inspector
              </h2>
              {(selectedPoi || selectedIncident || selectedCamera) && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedPoi(null);
                    setSelectedIncident(null);
                    setSelectedCamera(null);
                  }}
                  className="text-[11px] font-semibold text-sentinel-muted hover:text-sentinel-navy"
                >
                  Reset
                </button>
              )}
            </div>

            {selectedIncident ? (
              <div className="mt-2.5 space-y-1.5 text-xs">
                <span className="inline-block rounded bg-red-600 px-2 py-0.5 font-mono text-[10px] font-bold text-white">
                  {selectedIncident.incident_code} · {selectedIncident.severity}
                </span>
                <h3 className="text-sm font-bold text-sentinel-navy">{selectedIncident.title}</h3>
                <p className="text-[11px] text-sentinel-muted">
                  Category: {selectedIncident.category} · Status: {selectedIncident.status.toUpperCase()}
                </p>
                <p className="font-mono text-[10px] text-sentinel-blue">
                  GPS: {selectedIncident.latitude.toFixed(5)}, {selectedIncident.longitude.toFixed(5)}
                </p>
                <button
                  type="button"
                  onClick={() => navigate(`/incidents?selected=${selectedIncident.id}`)}
                  className="mt-1 rounded bg-sentinel-navy px-2.5 py-1 text-[11px] font-bold text-white hover:bg-blue-900"
                >
                  Open Incident Evidence
                </button>
              </div>
            ) : selectedCamera ? (
              <div className="mt-2.5 space-y-1.5 text-xs">
                <span className="inline-block rounded bg-emerald-600 px-2 py-0.5 font-mono text-[10px] font-bold text-white">
                  CAMERA {selectedCamera.code}
                </span>
                <h3 className="text-sm font-bold text-sentinel-navy">{selectedCamera.name}</h3>
                <p className="text-[11px] text-sentinel-muted">
                  Sector: {selectedCamera.sector} · {selectedCamera.stream_type}
                </p>
                <p className="font-mono text-[10px] text-sentinel-blue">
                  GPS: {selectedCamera.latitude.toFixed(5)}, {selectedCamera.longitude.toFixed(5)}
                </p>
              </div>
            ) : selectedPoi ? (
              <div className="mt-2.5 space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-bold uppercase text-white"
                    style={{ backgroundColor: CATEGORY_META[selectedPoi.category].color }}
                  >
                    {getCategoryIconComponent(selectedPoi.category)}
                    {CATEGORY_META[selectedPoi.category].shortLabel}
                  </span>
                  <span className="font-mono text-[11px] font-bold text-sentinel-blue">
                    {selectedPoi.distanceKm.toFixed(2)} km away
                  </span>
                </div>
                <h3 className="text-sm font-bold text-sentinel-navy">{selectedPoi.name}</h3>
                <p className="text-[11px] text-sentinel-muted">{selectedPoi.address}</p>
                <p className="font-mono text-[10px] text-sentinel-blue">
                  GPS: {selectedPoi.latitude.toFixed(5)}, {selectedPoi.longitude.toFixed(5)}
                </p>
              </div>
            ) : alarmFocus && resolvedAlarmCoords ? (
              <div className="mt-2.5 space-y-1.5 text-xs">
                <span className="inline-block rounded bg-red-100 px-2 py-0.5 font-mono text-[10px] font-bold text-red-900">
                  ACTIVE ALARM ORIGIN
                </span>
                <p className="font-bold text-red-900">{alarmFocus.title}</p>
                <p className="text-[11px] text-sentinel-text">
                  {alarmFocus.locationLabel || "Resolved live location"}
                </p>
                <p className="font-mono text-[10px] text-red-700">
                  GPS: {resolvedAlarmCoords[0].toFixed(5)}, {resolvedAlarmCoords[1].toFixed(5)}
                </p>
              </div>
            ) : (
              <div className="mt-2.5 space-y-1 text-xs text-sentinel-muted">
                <p className="font-semibold text-sentinel-navy">
                  {liveGpsFix ? liveGpsFix.label || "Live Device Coordinates" : "Geospatial Overview"}
                </p>
                <p className="text-[11px]">
                  Click any alarm beacon, incident, camera, or landmark below to inspect its exact GPS coordinates.
                </p>
              </div>
            )}
          </div>

          {/* Tabbed Directory: Incidents | Cameras | 5 KM Places */}
          <div className="flex min-h-0 flex-1 flex-col rounded-lg border border-sentinel-border bg-white p-4 shadow-sm">
            <div className="flex items-center gap-1 border-b border-sentinel-border pb-2">
              <button
                type="button"
                onClick={() => setDirectoryTab("incidents")}
                className={`rounded px-2.5 py-1 text-[11px] font-bold transition ${
                  directoryTab === "incidents"
                    ? "bg-red-600 text-white"
                    : "bg-sentinel-bg text-sentinel-navy hover:bg-slate-200"
                }`}
              >
                <ShieldAlert className="mr-1 inline h-3 w-3" />
                Incidents ({dbIncidents.length})
              </button>
              <button
                type="button"
                onClick={() => setDirectoryTab("cameras")}
                className={`rounded px-2.5 py-1 text-[11px] font-bold transition ${
                  directoryTab === "cameras"
                    ? "bg-emerald-600 text-white"
                    : "bg-sentinel-bg text-sentinel-navy hover:bg-slate-200"
                }`}
              >
                <CameraIcon className="mr-1 inline h-3 w-3" />
                Cameras ({dbCameras.length})
              </button>
              <button
                type="button"
                onClick={() => setDirectoryTab("pois")}
                className={`rounded px-2.5 py-1 text-[11px] font-bold transition ${
                  directoryTab === "pois"
                    ? "bg-sentinel-navy text-white"
                    : "bg-sentinel-bg text-sentinel-navy hover:bg-slate-200"
                }`}
              >
                Places ({filteredPois.length})
              </button>
            </div>

            <div className="mt-2.5 min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
              {directoryTab === "incidents" && (
                <>
                  {dbIncidents.length === 0 ? (
                    <p className="py-8 text-center text-xs text-sentinel-muted">
                      No geospatial incidents logged yet.
                    </p>
                  ) : (
                    dbIncidents.map((inc) => {
                      const isSel = selectedIncident?.id === inc.id;
                      const isAlarmMatch = alarmFocus?.incidentCode === inc.incident_code;
                      return (
                        <button
                          key={`list-inc-${inc.id}`}
                          type="button"
                          onClick={() => handleFocusIncident(inc)}
                          className={`flex w-full items-start justify-between gap-2 rounded border p-2 text-left text-xs transition ${
                            isAlarmMatch
                              ? "border-red-500 bg-red-50"
                              : isSel
                                ? "border-sentinel-blue bg-blue-50"
                                : "border-sentinel-border bg-sentinel-bg hover:bg-slate-200/60"
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="rounded bg-red-600 px-1.5 py-0.5 font-mono text-[9px] font-bold text-white">
                                {inc.severity}
                              </span>
                              <span className="truncate font-bold text-sentinel-navy">
                                {inc.title}
                              </span>
                            </div>
                            <p className="mt-0.5 truncate font-mono text-[10px] text-sentinel-muted">
                              {inc.incident_code} · {inc.latitude.toFixed(4)},{" "}
                              {inc.longitude.toFixed(4)}
                            </p>
                          </div>
                        </button>
                      );
                    })
                  )}
                </>
              )}

              {directoryTab === "cameras" && (
                <>
                  {dbCameras.map((cam) => {
                    const isSel = selectedCamera?.id === cam.id;
                    return (
                      <button
                        key={`list-cam-${cam.id}`}
                        type="button"
                        onClick={() => handleFocusCamera(cam)}
                        className={`flex w-full items-start justify-between gap-2 rounded border p-2 text-left text-xs transition ${
                          isSel
                            ? "border-sentinel-blue bg-blue-50"
                            : "border-sentinel-border bg-sentinel-bg hover:bg-slate-200/60"
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`h-2 w-2 shrink-0 rounded-full ${
                                cam.status === "online" ? "bg-emerald-600" : "bg-slate-400"
                              }`}
                            />
                            <span className="truncate font-bold text-sentinel-navy">{cam.name}</span>
                          </div>
                          <p className="mt-0.5 truncate pl-3.5 text-[11px] text-sentinel-muted">
                            {cam.code} · {cam.sector}
                          </p>
                        </div>
                        <span className="shrink-0 font-mono text-[10px] text-sentinel-blue">
                          {cam.latitude.toFixed(3)}, {cam.longitude.toFixed(3)}
                        </span>
                      </button>
                    );
                  })}
                </>
              )}

              {directoryTab === "pois" && (
                <>
                  {poiStatus === "loading" && (
                    <p className="py-8 text-center text-xs text-sentinel-muted">
                      Loading nearby OpenStreetMap landmarks within 5 KM...
                    </p>
                  )}
                  {poiStatus !== "loading" && filteredPois.length === 0 && (
                    <p className="py-8 text-center text-xs text-sentinel-muted">
                      No places match current search/filters.
                    </p>
                  )}
                  {filteredPois.slice(0, 180).map((poi) => {
                    const isSelected = selectedPoi?.id === poi.id;
                    const meta = CATEGORY_META[poi.category];
                    return (
                      <button
                        key={poi.id}
                        type="button"
                        onClick={() => handleFocusPoi(poi)}
                        className={`flex w-full items-start justify-between gap-2 rounded border p-2 text-left text-xs transition ${
                          isSelected
                            ? "border-sentinel-blue bg-blue-50"
                            : "border-sentinel-border bg-sentinel-bg hover:bg-slate-200/60"
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="inline-block h-2 w-2 shrink-0 rounded-full"
                              style={{ backgroundColor: meta.color }}
                            />
                            <span className="truncate font-bold text-sentinel-navy">{poi.name}</span>
                          </div>
                          <p className="mt-0.5 truncate pl-3.5 text-[11px] capitalize text-sentinel-muted">
                            {poi.subType} · {poi.road || poi.address}
                          </p>
                        </div>
                        <span className="shrink-0 font-mono text-[10px] font-semibold text-sentinel-blue">
                          {poi.distanceKm.toFixed(1)} km
                        </span>
                      </button>
                    );
                  })}
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
