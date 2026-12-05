import json
from dataclasses import dataclass
from typing import Dict, List, Optional, Set, Tuple
from fastapi import HTTPException, status
from sqlalchemy.orm import Session

try:
    from shapely.geometry import Point, Polygon  # type: ignore
except ModuleNotFoundError:  # pragma: no cover - fallback when Shapely wheel is unavailable
    class Point:  # type: ignore[no-redef]
        def __init__(self, x: float, y: float) -> None:
            self.x = float(x)
            self.y = float(y)

    class _ExteriorRing:
        def __init__(self, coords: List[Tuple[float, float]]) -> None:
            self.coords = coords

    class Polygon:  # type: ignore[no-redef]
        def __init__(self, points: List[Tuple[float, float]]) -> None:
            ring = [(float(x), float(y)) for x, y in points]
            if ring and ring[0] != ring[-1]:
                ring.append(ring[0])
            self.exterior = _ExteriorRing(ring)
            self.is_valid = len(ring) >= 4

        def buffer(self, _dist: float) -> "Polygon":
            return self

        def covers(self, pt: Point) -> bool:
            coords = self.exterior.coords
            if len(coords) < 4:
                return False
            px, py = pt.x, pt.y
            inside = False
            for i in range(len(coords) - 1):
                x1, y1 = coords[i]
                x2, y2 = coords[i + 1]
                # Boundary check (handles segment edges and vertices cleanly matching Shapely covers)
                cross = (px - x1) * (y2 - y1) - (py - y1) * (x2 - x1)
                if abs(cross) <= 1e-9:
                    if min(x1, x2) - 1e-9 <= px <= max(x1, x2) + 1e-9 and min(y1, y2) - 1e-9 <= py <= max(y1, y2) + 1e-9:
                        return True
                if ((y1 > py) != (y2 > py)) and (px < (x2 - x1) * (py - y1) / (y2 - y1 + 1e-18) + x1):
                    inside = not inside
            return inside

from app.config import settings
from models.zone import Zone
from services.audit_service import record_audit_log
from services.detection_service import DetectionItem
from utils.schemas import ZoneCreate, ZoneUpdate


def list_zones(
    db: Session,
    *,
    zone_type: Optional[str] = None,
    active_only: Optional[bool] = None,
    camera_id: Optional[int] = None,
    search: Optional[str] = None,
) -> List[Zone]:
    """Return configured monitoring zones with optional filters."""
    query = db.query(Zone)
    if settings.public_demo_mode:
        query = query.filter(Zone.is_demo_data.is_(True))
    if zone_type:
        query = query.filter(Zone.zone_type == zone_type)
    if active_only is not None:
        query = query.filter(Zone.is_active == active_only)
    if camera_id is not None:
        query = query.filter(Zone.camera_id == camera_id)
    if search:
        term = f"%{search.strip()}%"
        query = query.filter(Zone.code.ilike(term) | Zone.name.ilike(term))
    return query.order_by(Zone.id.asc()).all()


def get_zone_or_404(db: Session, zone_id: int) -> Zone:
    query = db.query(Zone).filter(Zone.id == zone_id)
    if settings.public_demo_mode:
        query = query.filter(Zone.is_demo_data.is_(True))
    zone = query.first()
    if not zone:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Zone not found.")
    return zone


def create_zone(db: Session, payload: ZoneCreate, actor: str = "Duty Operator") -> Zone:
    existing = db.query(Zone).filter(Zone.code == payload.code).first()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Zone code '{payload.code}' already exists.",
        )
    zone = Zone(**payload.model_dump(), is_demo_data=False)
    db.add(zone)
    db.commit()
    db.refresh(zone)

    record_audit_log(
        db,
        actor=actor,
        action="ZONE_CREATED",
        resource_type="zone",
        resource_id=zone.code,
        details=f"Configured {zone.zone_type} zone '{zone.name}' (radius {zone.radius_m}m).",
    )
    return zone


def update_zone(
    db: Session, zone_id: int, payload: ZoneUpdate, actor: str = "Duty Operator"
) -> Zone:
    zone = get_zone_or_404(db, zone_id)
    updates = payload.model_dump(exclude_unset=True)
    for field, value in updates.items():
        setattr(zone, field, value)
    db.commit()
    db.refresh(zone)

    record_audit_log(
        db,
        actor=actor,
        action="ZONE_UPDATED",
        resource_type="zone",
        resource_id=zone.code,
        details=f"Updated zone '{zone.name}' ({', '.join(updates.keys()) or 'none'}).",
    )
    return zone


def delete_zone(db: Session, zone_id: int, actor: str = "Duty Operator") -> None:
    zone = get_zone_or_404(db, zone_id)
    code = zone.code
    name = zone.name
    db.delete(zone)
    db.commit()

    record_audit_log(
        db,
        actor=actor,
        action="ZONE_DELETED",
        resource_type="zone",
        resource_id=code,
        details=f"Deleted monitoring zone '{name}' ({code}).",
        severity="warning",
    )


@dataclass
class ZoneEntryEvent:
    zone_id: int
    zone_code: str
    zone_name: str
    zone_type: str
    severity_default: str
    tracking_id: Optional[int]
    object_class: str
    confidence: float
    timestamp_sec: float
    frame_number: int
    reference_point: Tuple[float, float]


@dataclass
class CompiledZone:
    zone_id: int
    code: str
    name: str
    zone_type: str
    severity_default: str
    monitored_classes: Set[str]
    cooldown_seconds: float
    polygon: Polygon
    is_normalized: bool


class PolygonMonitor:
    """Polygon-based zone intersection engine using bounding-box bottom-center reference point."""

    def __init__(self, zones: List[Zone]) -> None:
        self.compiled_zones: List[CompiledZone] = []
        self._active_intersections: Set[Tuple[int, int]] = set()
        self._last_alert_ts: Dict[Tuple[int, int], float] = {}

        for z in zones:
            if not z.is_active or not z.polygon_coordinates:
                continue
            try:
                pts = json.loads(z.polygon_coordinates)
                if not isinstance(pts, list) or len(pts) < 3:
                    continue
                is_norm = all(0.0 <= float(p[0]) <= 1.0 and 0.0 <= float(p[1]) <= 1.0 for p in pts)
                poly = Polygon([(float(p[0]), float(p[1])) for p in pts])
                if not poly.is_valid:
                    poly = poly.buffer(0)
                classes = {c.strip().lower() for c in z.monitored_classes.split(",") if c.strip()}
                self.compiled_zones.append(
                    CompiledZone(
                        zone_id=z.id,
                        code=z.code,
                        name=z.name,
                        zone_type=z.zone_type,
                        severity_default=z.severity_default,
                        monitored_classes=classes,
                        cooldown_seconds=z.cooldown_seconds,
                        polygon=poly,
                        is_normalized=is_norm,
                    )
                )
            except Exception:
                continue

    def get_pixel_polygons(self, frame_width: int, frame_height: int) -> List[Tuple[CompiledZone, List[Tuple[int, int]]]]:
        result: List[Tuple[CompiledZone, List[Tuple[int, int]]]] = []
        for cz in self.compiled_zones:
            coords = list(cz.polygon.exterior.coords)
            if cz.is_normalized:
                pts = [(int(x * frame_width), int(y * frame_height)) for x, y in coords]
            else:
                pts = [(int(x), int(y)) for x, y in coords]
            result.append((cz, pts))
        return result

    def evaluate_frame(
        self,
        detections: List[DetectionItem],
        *,
        frame_width: int,
        frame_height: int,
        frame_number: int,
        timestamp_sec: float,
    ) -> List[ZoneEntryEvent]:
        """Check whether tracked detections intersect any configured zone polygon.

        Uses the bounding-box bottom-center point `( (x1+x2)/2, y2 )` as the ground-contact
        reference point, suppresses continuous intersection repeats, and applies cooldown.
        """
        events: List[ZoneEntryEvent] = []
        safe_w = max(1, frame_width)
        safe_h = max(1, frame_height)
        seen_this_frame: Set[Tuple[int, int]] = set()

        for det in detections:
            x1, _, x2, y2 = det.bbox
            ref_x = (x1 + x2) / 2.0
            ref_y = y2
            track_key = det.tracking_id if det.tracking_id is not None else -1

            for cz in self.compiled_zones:
                if cz.zone_type != "restricted":
                    continue
                if cz.monitored_classes and det.object_class.lower() not in cz.monitored_classes:
                    continue

                px = ref_x / safe_w if cz.is_normalized else ref_x
                py = ref_y / safe_h if cz.is_normalized else ref_y
                if not cz.polygon.covers(Point(px, py)):
                    continue

                if track_key >= 0:
                    pair = (cz.zone_id, track_key)
                    seen_this_frame.add(pair)
                    if pair in self._active_intersections:
                        continue
                    last_ts = self._last_alert_ts.get(pair)
                    if last_ts is not None and (timestamp_sec - last_ts) < cz.cooldown_seconds:
                        self._active_intersections.add(pair)
                        continue
                    self._active_intersections.add(pair)
                    self._last_alert_ts[pair] = timestamp_sec
                else:
                    pair = (cz.zone_id, -1)
                    last_ts = self._last_alert_ts.get(pair)
                    if last_ts is not None and (timestamp_sec - last_ts) < cz.cooldown_seconds:
                        continue
                    self._last_alert_ts[pair] = timestamp_sec

                events.append(
                    ZoneEntryEvent(
                        zone_id=cz.zone_id,
                        zone_code=cz.code,
                        zone_name=cz.name,
                        zone_type=cz.zone_type,
                        severity_default=cz.severity_default,
                        tracking_id=det.tracking_id,
                        object_class=det.object_class,
                        confidence=det.confidence,
                        timestamp_sec=round(timestamp_sec, 2),
                        frame_number=frame_number,
                        reference_point=(round(ref_x, 2), round(ref_y, 2)),
                    )
                )

        # Clear tracks that exited the zone so re-entry after cooldown is detected
        self._active_intersections = {
            pair for pair in self._active_intersections if pair in seen_this_frame
        }
        return events
