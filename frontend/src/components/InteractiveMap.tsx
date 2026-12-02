import React, { useEffect, useRef } from "react";
import {
  Circle,
  CircleMarker,
  MapContainer,
  Polygon,
  Popup,
  TileLayer,
  useMap,
} from "react-leaflet";
import L from "leaflet";
import { Maximize2 } from "lucide-react";
import type { Camera, Incident, Zone } from "../types";
import { DemoDataBadge } from "./DemoDataBadge";
import { EmptyState } from "./EmptyState";
import { SeverityBadge } from "./SeverityBadge";
import { StatusBadge } from "./StatusBadge";

interface InteractiveMapProps {
  cameras: Camera[];
  zones: Zone[];
  incidents: Incident[];
  heightClass?: string;
  fitTrigger?: number;
  onSelectIncident?: (incident: Incident) => void;
  onSelectCamera?: (camera: Camera) => void;
}

const PRIORITY_COLOR: Record<string, string> = {
  critical: "#C83D45",
  high: "#D97706",
  medium: "#D99A23",
  low: "#667085",
  informational: "#1E5AA8",
};

const ZONE_COLOR: Record<string, string> = {
  restricted: "#C83D45",
  crowd_threshold: "#1E5AA8",
  corridor: "#16845B",
};

const FitBoundsHelper: React.FC<{
  points: [number, number][];
  trigger: number;
}> = ({ points, trigger }) => {
  const map = useMap();
  useEffect(() => {
    if (points.length === 0) return;
    if (points.length === 1) {
      map.setView(points[0], 15);
      return;
    }
    const bounds = L.latLngBounds(points);
    map.fitBounds(bounds, { padding: [36, 36], maxZoom: 16 });
  }, [map, trigger]);
  return null;
};

function tryParseGeoJsonPolygon(raw: string | null): [number, number][] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    const coords = parsed?.coordinates?.[0] || parsed;
    if (Array.isArray(coords) && coords.length >= 3) {
      return coords.map((p: number[]) => [Number(p[1]), Number(p[0])] as [number, number]);
    }
  } catch {
    return null;
  }
  return null;
}

export const InteractiveMap: React.FC<InteractiveMapProps> = ({
  cameras,
  zones,
  incidents,
  heightClass = "h-[460px]",
  fitTrigger = 0,
  onSelectIncident,
  onSelectCamera,
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  const allPoints: [number, number][] = [
    ...cameras.map((c) => [c.latitude, c.longitude] as [number, number]),
    ...zones.map((z) => [z.latitude, z.longitude] as [number, number]),
    ...incidents.map((i) => [i.latitude, i.longitude] as [number, number]),
  ];

  if (allPoints.length === 0) {
    return (
      <EmptyState
        title="Geographical Coordinates Unavailable"
        description="Geographical coordinates are not available for this camera or current filter. Register a camera with valid latitude/longitude or switch to Demo Mode."
      />
    );
  }

  const center = allPoints[0];

  return (
    <div
      ref={wrapperRef}
      className={`relative w-full overflow-hidden rounded border border-sentinel-border bg-white ${heightClass}`}
    >
      <button
        type="button"
        onClick={() => wrapperRef.current?.requestFullscreen?.().catch(() => {})}
        className="absolute right-2.5 top-2.5 z-[400] inline-flex items-center gap-1 rounded border border-sentinel-border bg-white px-2 py-1 text-[11px] font-medium text-sentinel-navy shadow hover:bg-sentinel-bg"
        title="Fullscreen map"
      >
        <Maximize2 className="h-3 w-3" />
        Fullscreen
      </button>

      <MapContainer center={center} zoom={14} scrollWheelZoom className="h-full w-full">
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <FitBoundsHelper points={allPoints} trigger={fitTrigger} />

        {zones
          .filter((z) => z.is_active)
          .map((zone) => {
            const geoPoly = tryParseGeoJsonPolygon(zone.polygon_geojson);
            const color = ZONE_COLOR[zone.zone_type] || "#1E5AA8";
            if (geoPoly) {
              return (
                <Polygon
                  key={`poly-${zone.id}`}
                  positions={geoPoly}
                  pathOptions={{ color, fillColor: color, fillOpacity: 0.16, weight: 2 }}
                >
                  <Popup>
                    <div className="min-w-[190px] space-y-1 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-sentinel-navy">{zone.code}</span>
                        {zone.is_demo_data && <DemoDataBadge />}
                      </div>
                      <p className="font-semibold">{zone.name}</p>
                      <p className="text-sentinel-muted">Geospatial Zone ({zone.zone_type})</p>
                    </div>
                  </Popup>
                </Polygon>
              );
            }
            return (
              <Circle
                key={`zone-${zone.id}`}
                center={[zone.latitude, zone.longitude]}
                radius={zone.radius_m}
                pathOptions={{ color, fillColor: color, fillOpacity: 0.14, weight: 2 }}
              >
                <Popup>
                  <div className="min-w-[190px] space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold text-sentinel-navy">{zone.code}</span>
                      {zone.is_demo_data && <DemoDataBadge />}
                    </div>
                    <p className="font-semibold">{zone.name}</p>
                    <p className="text-sentinel-muted">
                      Type: {zone.zone_type.replace("_", " ")} · Radius: {zone.radius_m}m
                    </p>
                  </div>
                </Popup>
              </Circle>
            );
          })}

        {cameras.map((cam) => (
          <CircleMarker
            key={`cam-${cam.id}`}
            center={[cam.latitude, cam.longitude]}
            radius={7}
            eventHandlers={onSelectCamera ? { click: () => onSelectCamera(cam) } : undefined}
            pathOptions={{
              color: "#10243A",
              fillColor: cam.status === "online" ? "#1E5AA8" : "#667085",
              fillOpacity: 0.95,
              weight: 2,
            }}
          >
            <Popup>
              <div className="min-w-[190px] space-y-1 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-bold text-sentinel-navy">{cam.code}</span>
                  <StatusBadge value={cam.status} />
                </div>
                <p className="font-semibold">{cam.name}</p>
                <p className="text-sentinel-muted">{cam.sector}</p>
                <p className="font-mono text-[11px] text-sentinel-muted">
                  {cam.latitude.toFixed(4)}, {cam.longitude.toFixed(4)}
                </p>
              </div>
            </Popup>
          </CircleMarker>
        ))}

        {incidents.map((inc) => (
          <CircleMarker
            key={`inc-${inc.id}`}
            center={[inc.latitude, inc.longitude]}
            radius={9}
            eventHandlers={onSelectIncident ? { click: () => onSelectIncident(inc) } : undefined}
            pathOptions={{
              color: "#FFFFFF",
              fillColor: PRIORITY_COLOR[inc.priority.toLowerCase()] || "#D99A23",
              fillOpacity: 0.92,
              weight: 2,
            }}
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
                  {inc.is_demo_data && <DemoDataBadge />}
                </div>
              </div>
            </Popup>
          </CircleMarker>
        ))}
      </MapContainer>
    </div>
  );
};
