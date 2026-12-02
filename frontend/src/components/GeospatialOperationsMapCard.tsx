import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Circle,
  CircleMarker,
  MapContainer,
  Marker,
  Polygon,
  Popup,
  TileLayer,
  useMap,
} from "react-leaflet";
import L from "leaflet";
import {
  ChevronDown,
  Globe,
  Layers,
  LocateFixed,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
} from "lucide-react";
import type { Camera, Incident, Zone } from "../types";
import { DemoDataBadge } from "./DemoDataBadge";
import { SeverityBadge } from "./SeverityBadge";
import { StatusBadge } from "./StatusBadge";
import { labelize } from "../utils/formatters";

interface GeospatialOperationsMapCardProps {
  cameras: Camera[];
  zones: Zone[];
  incidents: Incident[];
  heightClass?: string;
}

type LayerKey = "cameras" | "incidents" | "alerts" | "zones";
type BaseMapStyle = "satellite" | "street";

function isValidCoordinate(lat: number, lon: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180 &&
    !(lat === 0 && lon === 0)
  );
}

function tryParseGeoJsonPolygon(raw: string | null): [number, number][] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    const coords = parsed?.coordinates?.[0] || parsed;
    if (Array.isArray(coords) && coords.length >= 3) {
      const points = coords
        .map((p: number[]) => [Number(p[1]), Number(p[0])] as [number, number])
        .filter(([lat, lon]) => isValidCoordinate(lat, lon));
      return points.length >= 3 ? points : null;
    }
  } catch {
    return null;
  }
  return null;
}

/** Synthesizes a rotated rectangle polygon around center when polygon_geojson is absent for restricted zones. */
function buildFallbackZonePolygon(lat: number, lon: number, radiusM: number): [number, number][] {
  const dLat = (Math.max(radiusM, 60) / 111320) * 0.9;
  const dLon = (Math.max(radiusM, 60) / (111320 * Math.cos((lat * Math.PI) / 180))) * 0.95;
  return [
    [lat + dLat, lon - dLon * 0.35],
    [lat + dLat * 0.35, lon + dLon],
    [lat - dLat, lon + dLon * 0.35],
    [lat - dLat * 0.35, lon - dLon],
  ];
}

const cameraMarkerIcon = (online: boolean) =>
  L.divIcon({
    className: "centrix-map-pin",
    iconSize: [30, 38],
    iconAnchor: [15, 36],
    popupAnchor: [0, -32],
    html: `<div style="filter:drop-shadow(0 3px 6px rgba(0,0,0,0.45));">
      <svg width="30" height="38" viewBox="0 0 30 38" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M15 1C7.82 1 2 6.82 2 14C2 23.5 15 36.5 15 36.5C15 36.5 28 23.5 28 14C28 6.82 22.18 1 15 1Z" fill="${
          online ? "#1D6FE8" : "#475569"
        }" stroke="#FFFFFF" stroke-width="1.8"/>
        <rect x="7.8" y="10.2" width="10.2" height="7.6" rx="1.6" fill="#FFFFFF"/>
        <path d="M18.6 12.2L22.2 10.2V17.8L18.6 15.8V12.2Z" fill="#FFFFFF"/>
      </svg>
    </div>`,
  });

const incidentMarkerIcon = (critical: boolean) =>
  L.divIcon({
    className: "centrix-map-pin",
    iconSize: [30, 38],
    iconAnchor: [15, 36],
    popupAnchor: [0, -32],
    html: `<div style="filter:drop-shadow(0 3px 6px rgba(0,0,0,0.48));">
      <svg width="30" height="38" viewBox="0 0 30 38" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M15 1C7.82 1 2 6.82 2 14C2 23.5 15 36.5 15 36.5C15 36.5 28 23.5 28 14C28 6.82 22.18 1 15 1Z" fill="${
          critical ? "#E11D48" : "#DC2626"
        }" stroke="#FFFFFF" stroke-width="1.8"/>
        <rect x="13.7" y="8" width="2.6" height="8.5" rx="1.3" fill="#FFFFFF"/>
        <circle cx="15" cy="19.5" r="1.5" fill="#FFFFFF"/>
      </svg>
    </div>`,
  });

const alertTriangleIcon = L.divIcon({
  className: "centrix-map-pin",
  iconSize: [30, 30],
  iconAnchor: [15, 26],
  popupAnchor: [0, -24],
  html: `<div style="filter:drop-shadow(0 3px 6px rgba(0,0,0,0.48));">
    <svg width="30" height="30" viewBox="0 0 30 30" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M13.3 4.2C14.06 2.85 15.94 2.85 16.7 4.2L27.1 22.8C27.85 24.13 26.89 25.8 25.37 25.8H4.63C3.11 25.8 2.15 24.13 2.9 22.8L13.3 4.2Z" fill="#F59E0B" stroke="#FFFFFF" stroke-width="1.8"/>
      <rect x="13.85" y="10.2" width="2.3" height="7" rx="1.15" fill="#FFFFFF"/>
      <circle cx="15" cy="20.4" r="1.35" fill="#FFFFFF"/>
    </svg>
  </div>`,
});

const MapController: React.FC<{
  points: [number, number][];
  fitSignal: number;
  zoomDeltaSignal: { seq: number; delta: number };
}> = ({ points, fitSignal, zoomDeltaSignal }) => {
  const map = useMap();

  useEffect(() => {
    if (points.length === 0) return;
    if (points.length === 1) {
      map.setView(points[0], 15, { animate: true });
      return;
    }
    const bounds = L.latLngBounds(points);
    map.fitBounds(bounds, { padding: [42, 42], maxZoom: 16 });
  }, [map, fitSignal]);

  useEffect(() => {
    if (zoomDeltaSignal.seq === 0) return;
    if (zoomDeltaSignal.delta > 0) {
      map.zoomIn();
    } else {
      map.zoomOut();
    }
  }, [map, zoomDeltaSignal]);

  return null;
};

export const GeospatialOperationsMapCard: React.FC<GeospatialOperationsMapCardProps> = ({
  cameras,
  zones,
  incidents,
  heightClass = "h-[365px]",
}) => {
  const navigate = useNavigate();
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const layersMenuRef = useRef<HTMLDivElement | null>(null);

  const [layersOpen, setLayersOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [baseStyle, setBaseStyle] = useState<BaseMapStyle>("satellite");
  const [visibleLayers, setVisibleLayers] = useState<Record<LayerKey, boolean>>({
    cameras: true,
    incidents: true,
    alerts: true,
    zones: true,
  });
  const [fitSignal, setFitSignal] = useState(0);
  const [zoomDeltaSignal, setZoomDeltaSignal] = useState({ seq: 0, delta: 0 });

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    const onOutsideClick = (e: MouseEvent) => {
      if (layersMenuRef.current && !layersMenuRef.current.contains(e.target as Node)) {
        setLayersOpen(false);
      }
    };
    document.addEventListener("fullscreenchange", onFsChange);
    document.addEventListener("mousedown", onOutsideClick);
    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      document.removeEventListener("mousedown", onOutsideClick);
    };
  }, []);

  const validCameras = useMemo(
    () => cameras.filter((c) => isValidCoordinate(c.latitude, c.longitude)),
    [cameras]
  );

  const validZones = useMemo(
    () => zones.filter((z) => z.is_active && isValidCoordinate(z.latitude, z.longitude)),
    [zones]
  );

  const validIncidents = useMemo(
    () => incidents.filter((i) => isValidCoordinate(i.latitude, i.longitude)),
    [incidents]
  );

  // Split high-severity Incidents vs lower/threshold Alerts so both pin styles appear distinctly
  const criticalOrHighIncidents = useMemo(
    () =>
      validIncidents.filter((i) => {
        const p = i.priority.toLowerCase();
        return p === "critical" || p === "high";
      }),
    [validIncidents]
  );

  const warningAlerts = useMemo(
    () =>
      validIncidents.filter((i) => {
        const p = i.priority.toLowerCase();
        return p !== "critical" && p !== "high";
      }),
    [validIncidents]
  );

  const allPoints: [number, number][] = useMemo(
    () => [
      ...validCameras.map((c) => [c.latitude, c.longitude] as [number, number]),
      ...validZones.map((z) => [z.latitude, z.longitude] as [number, number]),
      ...validIncidents.map((i) => [i.latitude, i.longitude] as [number, number]),
    ],
    [validCameras, validZones, validIncidents]
  );

  useEffect(() => {
    if (allPoints.length > 0) {
      setFitSignal((s) => s + 1);
    }
  }, [allPoints.length]);

  const toggleLayer = (key: LayerKey) => {
    setVisibleLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleToggleFullscreen = () => {
    if (!document.fullscreenElement) {
      wrapperRef.current?.requestFullscreen?.().catch(() => {
        navigate("/geospatial-intelligence");
      });
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  };

  const tileUrl =
    baseStyle === "satellite"
      ? "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
      : "https://{s}.tile.openstreetmap.org/{z}/{y}/{x}.png";

  const tileAttribution =
    baseStyle === "satellite"
      ? "Imagery &copy; Esri"
      : "&copy; OpenStreetMap contributors";

  const initialCenter: [number, number] = allPoints[0] ?? [12.9716, 77.5946];

  return (
    <div
      ref={wrapperRef}
      className="flex flex-col overflow-hidden rounded-lg border border-sentinel-border bg-white shadow-sm"
    >
      {/* Top Dark Navy Header Matching Sidebar & Top Header */}
      <div className="relative z-[500] flex items-center justify-between border-b border-white/10 bg-gradient-to-r from-[#07172A] via-[#091E36] to-[#0D2746] px-4 py-2.5 text-white">
        <div className="flex items-center gap-2.5">
          <div className="flex h-6 w-6 items-center justify-center rounded-full bg-blue-500/20 text-blue-300 ring-1 ring-blue-400/30">
            <Globe className="h-3.5 w-3.5" />
          </div>
          <h2 className="text-[13.5px] font-semibold tracking-wide text-white">
            Geospatial Operations Map
          </h2>
        </div>

        <div className="flex items-center gap-2">
          {/* Interactive Layers Dropdown */}
          <div ref={layersMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setLayersOpen((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-md border border-white/15 bg-[#0F2A4D] px-2.5 py-1 text-xs font-medium text-slate-100 transition-colors hover:border-blue-400/40 hover:bg-[#163B6B]"
            >
              <Layers className="h-3.5 w-3.5 text-blue-300" />
              <span>Layers</span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-slate-300 transition-transform ${
                  layersOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            {layersOpen && (
              <div className="absolute right-0 mt-2 w-52 rounded-lg border border-sentinel-border bg-white p-2.5 text-xs text-sentinel-text shadow-xl">
                <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-sentinel-muted">
                  Map Layers
                </p>
                <div className="space-y-1">
                  {[
                    { key: "cameras" as const, label: `Cameras (${validCameras.length})`, dot: "bg-[#1D6FE8]" },
                    {
                      key: "incidents" as const,
                      label: `Incidents (${criticalOrHighIncidents.length})`,
                      dot: "bg-[#DC2626]",
                    },
                    {
                      key: "alerts" as const,
                      label: `Alerts (${warningAlerts.length})`,
                      dot: "bg-[#F59E0B]",
                    },
                    { key: "zones" as const, label: `Zones (${validZones.length})`, dot: "bg-[#1E5AA8]" },
                  ].map((item) => (
                    <label
                      key={item.key}
                      className="flex cursor-pointer items-center justify-between rounded px-2 py-1 hover:bg-sentinel-bg"
                    >
                      <span className="flex items-center gap-2 font-medium">
                        <span className={`h-2.5 w-2.5 rounded-full ${item.dot}`} />
                        {item.label}
                      </span>
                      <input
                        type="checkbox"
                        checked={visibleLayers[item.key]}
                        onChange={() => toggleLayer(item.key)}
                        className="h-3.5 w-3.5 accent-sentinel-blue"
                      />
                    </label>
                  ))}
                </div>

                <div className="my-2 border-t border-sentinel-border" />
                <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-sentinel-muted">
                  Base Map
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setBaseStyle("satellite")}
                    className={`rounded border px-2 py-1 text-[11px] font-semibold ${
                      baseStyle === "satellite"
                        ? "border-sentinel-blue bg-sentinel-blue text-white"
                        : "border-sentinel-border bg-slate-50 text-sentinel-text hover:bg-slate-100"
                    }`}
                  >
                    Satellite
                  </button>
                  <button
                    type="button"
                    onClick={() => setBaseStyle("street")}
                    className={`rounded border px-2 py-1 text-[11px] font-semibold ${
                      baseStyle === "street"
                        ? "border-sentinel-blue bg-sentinel-blue text-white"
                        : "border-sentinel-border bg-slate-50 text-sentinel-text hover:bg-slate-100"
                    }`}
                  >
                    Street Map
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setLayersOpen(false);
                    navigate("/geospatial-intelligence");
                  }}
                  className="mt-2.5 w-full rounded border border-sentinel-border bg-sentinel-bg px-2 py-1.5 text-[11px] font-semibold text-sentinel-blue hover:bg-slate-200/60"
                >
                  Open Full Geospatial View →
                </button>
              </div>
            )}
          </div>

          {/* Fullscreen Expand Button */}
          <button
            type="button"
            onClick={handleToggleFullscreen}
            title={isFullscreen ? "Exit fullscreen" : "Expand map fullscreen"}
            aria-label={isFullscreen ? "Exit fullscreen" : "Expand map fullscreen"}
            className="flex h-7 w-7 items-center justify-center rounded-md border border-white/15 bg-[#0F2A4D] text-slate-200 transition-colors hover:border-blue-400/40 hover:bg-[#163B6B] hover:text-white"
          >
            {isFullscreen ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Interactive Map Canvas */}
      <div className={`relative w-full bg-[#0A1E36] ${isFullscreen ? "flex-1" : heightClass}`}>
        {allPoints.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center p-6 text-center text-slate-200">
            <Globe className="h-9 w-9 text-blue-400" />
            <p className="mt-2 text-sm font-semibold">No Geospatial Coordinates Available</p>
            <p className="mt-1 max-w-sm text-xs text-slate-400">
              Register a camera with valid latitude &amp; longitude or enable DEMO DATA mode to
              display operational markers and monitored zones.
            </p>
            <button
              type="button"
              onClick={() => navigate("/live-monitoring")}
              className="mt-3 rounded bg-sentinel-blue px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
            >
              Open Live Monitoring
            </button>
          </div>
        ) : (
          <>
            {/* Top-Left Floating Zoom & Recenter Controls */}
            <div className="absolute left-3 top-3 z-[450] flex flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-md">
              <button
                type="button"
                onClick={() => setZoomDeltaSignal((s) => ({ seq: s.seq + 1, delta: 1 }))}
                className="flex h-8 w-8 items-center justify-center border-b border-slate-200 text-sentinel-navy transition-colors hover:bg-slate-100"
                title="Zoom in"
                aria-label="Zoom in"
              >
                <Plus className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setZoomDeltaSignal((s) => ({ seq: s.seq + 1, delta: -1 }))}
                className="flex h-8 w-8 items-center justify-center border-b border-slate-200 text-sentinel-navy transition-colors hover:bg-slate-100"
                title="Zoom out"
                aria-label="Zoom out"
              >
                <Minus className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setFitSignal((s) => s + 1)}
                className="flex h-8 w-8 items-center justify-center text-sentinel-navy transition-colors hover:bg-slate-100"
                title="Fit all operational markers"
                aria-label="Fit all operational markers"
              >
                <LocateFixed className="h-4 w-4" />
              </button>
            </div>

            <MapContainer
              center={initialCenter}
              zoom={14}
              zoomControl={false}
              scrollWheelZoom
              className="h-full w-full"
            >
              <TileLayer attribution={tileAttribution} url={tileUrl} />
              <MapController
                points={allPoints}
                fitSignal={fitSignal}
                zoomDeltaSignal={zoomDeltaSignal}
              />

              {/* Monitored Zones Layer */}
              {visibleLayers.zones &&
                validZones.map((zone) => {
                  const geoPoly = tryParseGeoJsonPolygon(zone.polygon_geojson);
                  const polyPoints =
                    geoPoly ||
                    (zone.zone_type === "restricted"
                      ? buildFallbackZonePolygon(zone.latitude, zone.longitude, zone.radius_m)
                      : null);

                  const color =
                    zone.zone_type === "restricted"
                      ? "#E11D48"
                      : zone.zone_type === "corridor"
                        ? "#16845B"
                        : "#1D6FE8";

                  if (polyPoints) {
                    return (
                      <React.Fragment key={`zone-poly-${zone.id}`}>
                        <Polygon
                          positions={polyPoints}
                          pathOptions={{
                            color,
                            fillColor: color,
                            fillOpacity: 0.28,
                            weight: 2.2,
                          }}
                        >
                          <Popup>
                            <div className="min-w-[190px] space-y-1 text-xs">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-mono font-bold text-sentinel-navy">
                                  {zone.code}
                                </span>
                                {zone.is_demo_data && <DemoDataBadge />}
                              </div>
                              <p className="font-semibold">{zone.name}</p>
                              <p className="text-sentinel-muted">
                                {labelize(zone.zone_type)} · Radius {zone.radius_m}m
                              </p>
                            </div>
                          </Popup>
                        </Polygon>
                        {polyPoints.map((pt, idx) => (
                          <CircleMarker
                            key={`zv-${zone.id}-${idx}`}
                            center={pt}
                            radius={3}
                            pathOptions={{
                              color,
                              fillColor: "#FFFFFF",
                              fillOpacity: 1,
                              weight: 1.5,
                            }}
                          />
                        ))}
                      </React.Fragment>
                    );
                  }

                  return (
                    <Circle
                      key={`zone-circle-${zone.id}`}
                      center={[zone.latitude, zone.longitude]}
                      radius={zone.radius_m}
                      pathOptions={{ color, fillColor: color, fillOpacity: 0.22, weight: 2 }}
                    >
                      <Popup>
                        <div className="min-w-[190px] space-y-1 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-bold text-sentinel-navy">
                              {zone.code}
                            </span>
                            {zone.is_demo_data && <DemoDataBadge />}
                          </div>
                          <p className="font-semibold">{zone.name}</p>
                          <p className="text-sentinel-muted">
                            {labelize(zone.zone_type)} · Radius {zone.radius_m}m
                          </p>
                        </div>
                      </Popup>
                    </Circle>
                  );
                })}

              {/* Cameras Layer */}
              {visibleLayers.cameras &&
                validCameras.map((cam) => (
                  <Marker
                    key={`cam-${cam.id}`}
                    position={[cam.latitude, cam.longitude]}
                    icon={cameraMarkerIcon(cam.status === "online")}
                  >
                    <Popup>
                      <div className="min-w-[200px] space-y-1.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-bold text-sentinel-navy">{cam.code}</span>
                          <StatusBadge value={cam.status} />
                        </div>
                        <p className="font-semibold text-sentinel-text">{cam.name}</p>
                        <p className="text-[11px] text-sentinel-muted">{cam.sector}</p>
                        <p className="font-mono text-[10px] text-sentinel-muted">
                          {cam.latitude.toFixed(4)}, {cam.longitude.toFixed(4)}
                        </p>
                        <button
                          type="button"
                          onClick={() => navigate("/live-monitoring")}
                          className="text-[11px] font-semibold text-sentinel-blue hover:underline"
                        >
                          Open Live Monitoring →
                        </button>
                      </div>
                    </Popup>
                  </Marker>
                ))}

              {/* Critical / High Incidents Layer */}
              {visibleLayers.incidents &&
                criticalOrHighIncidents.map((inc) => (
                  <Marker
                    key={`inc-${inc.id}`}
                    position={[inc.latitude, inc.longitude]}
                    icon={incidentMarkerIcon(inc.priority.toLowerCase() === "critical")}
                  >
                    <Popup>
                      <div className="min-w-[210px] space-y-1.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-bold text-sentinel-navy">
                            {inc.incident_code}
                          </span>
                          <SeverityBadge severity={inc.priority} />
                        </div>
                        <p className="font-semibold">{inc.title}</p>
                        <p className="text-[11px] text-sentinel-muted">{inc.observable_condition}</p>
                        <div className="flex items-center justify-between pt-1">
                          <StatusBadge value={inc.status} />
                          <button
                            type="button"
                            onClick={() => navigate(`/incidents?selected=${inc.id}`)}
                            className="text-[11px] font-semibold text-sentinel-blue hover:underline"
                          >
                            Investigate →
                          </button>
                        </div>
                      </div>
                    </Popup>
                  </Marker>
                ))}

              {/* Warning / Medium / Crowd Alerts Layer */}
              {visibleLayers.alerts &&
                warningAlerts.map((inc) => (
                  <Marker
                    key={`alt-${inc.id}`}
                    position={[inc.latitude, inc.longitude]}
                    icon={alertTriangleIcon}
                  >
                    <Popup>
                      <div className="min-w-[210px] space-y-1.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-bold text-sentinel-navy">
                            {inc.incident_code}
                          </span>
                          <SeverityBadge severity={inc.priority} />
                        </div>
                        <p className="font-semibold">{inc.title}</p>
                        <p className="text-[11px] text-sentinel-muted">{inc.observable_condition}</p>
                        <div className="flex items-center justify-between pt-1">
                          <StatusBadge value={inc.status} />
                          <button
                            type="button"
                            onClick={() => navigate(`/incidents?selected=${inc.id}`)}
                            className="text-[11px] font-semibold text-sentinel-blue hover:underline"
                          >
                            Review Alert →
                          </button>
                        </div>
                      </div>
                    </Popup>
                  </Marker>
                ))}
            </MapContainer>

            {/* Bottom-Left Floating Interactive Legend Pill Bar */}
            <div className="absolute bottom-3 left-3 z-[450] flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white/95 px-2.5 py-1.5 text-[11px] font-semibold text-sentinel-navy shadow-md backdrop-blur-sm">
              <button
                type="button"
                onClick={() => toggleLayer("cameras")}
                className={`inline-flex items-center gap-1.5 transition-opacity ${
                  visibleLayers.cameras ? "opacity-100" : "opacity-40 line-through"
                }`}
                title="Toggle Cameras layer"
              >
                <span className="h-3 w-3 rounded-full bg-[#1D6FE8] ring-2 ring-blue-200" />
                <span>Cameras</span>
              </button>

              <button
                type="button"
                onClick={() => toggleLayer("incidents")}
                className={`inline-flex items-center gap-1.5 transition-opacity ${
                  visibleLayers.incidents ? "opacity-100" : "opacity-40 line-through"
                }`}
                title="Toggle Incidents layer"
              >
                <span className="h-3 w-3 rounded-full bg-[#DC2626] ring-2 ring-red-200" />
                <span>Incidents</span>
              </button>

              <button
                type="button"
                onClick={() => toggleLayer("alerts")}
                className={`inline-flex items-center gap-1.5 transition-opacity ${
                  visibleLayers.alerts ? "opacity-100" : "opacity-40 line-through"
                }`}
                title="Toggle Alerts layer"
              >
                <svg viewBox="0 0 14 14" className="h-3.5 w-3.5" aria-hidden="true">
                  <path d="M7 1L13 12.5H1L7 1Z" fill="#F59E0B" />
                </svg>
                <span>Alerts</span>
              </button>

              <button
                type="button"
                onClick={() => toggleLayer("zones")}
                className={`inline-flex items-center gap-1.5 transition-opacity ${
                  visibleLayers.zones ? "opacity-100" : "opacity-40 line-through"
                }`}
                title="Toggle Zones layer"
              >
                <span className="h-3 w-3 rounded-[2px] border border-[#1D6FE8] bg-blue-500/25" />
                <span>Zones</span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
