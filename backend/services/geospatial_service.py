from typing import Any, Dict, List
from sqlalchemy.orm import Session

from models.camera import Camera
from models.incident import Incident
from models.zone import Zone

GEOSPATIAL_NOTE = (
    "Coordinates reflect registered camera positions; per-person or per-vehicle GPS "
    "localization is not calculated without calibrated drone telemetry."
)


def get_geospatial_cameras(db: Session) -> Dict[str, Any]:
    cameras = db.query(Camera).order_by(Camera.id.asc()).all()
    return {
        "coordinate_precision_note": GEOSPATIAL_NOTE,
        "count": len(cameras),
        "markers": [
            {
                "id": cam.id,
                "code": cam.code,
                "name": cam.name,
                "sector": cam.sector,
                "stream_type": cam.stream_type,
                "latitude": cam.latitude,
                "longitude": cam.longitude,
                "altitude_m": cam.altitude_m,
                "status": cam.status,
                "is_demo_data": cam.is_demo_data,
            }
            for cam in cameras
        ],
    }


def get_geospatial_incidents(db: Session) -> Dict[str, Any]:
    incidents = db.query(Incident).order_by(Incident.detected_at.desc()).all()
    return {
        "coordinate_precision_note": GEOSPATIAL_NOTE,
        "count": len(incidents),
        "markers": [
            {
                "id": inc.id,
                "incident_code": inc.incident_code,
                "title": inc.title,
                "category": inc.category,
                "severity": inc.priority.upper(),
                "status": inc.status,
                "camera_id": inc.camera_id,
                "video_job_id": inc.video_job_id,
                "latitude": inc.latitude,
                "longitude": inc.longitude,
                "frame_timestamp_sec": inc.frame_timestamp_sec,
                "detected_at": inc.detected_at,
                "is_demo_data": inc.is_demo_data,
            }
            for inc in incidents
        ],
    }


def get_geospatial_zones(db: Session) -> Dict[str, Any]:
    zones: List[Zone] = db.query(Zone).order_by(Zone.id.asc()).all()
    return {
        "count": len(zones),
        "zones": [
            {
                "id": z.id,
                "code": z.code,
                "name": z.name,
                "zone_type": z.zone_type,
                "camera_id": z.camera_id,
                "latitude": z.latitude,
                "longitude": z.longitude,
                "radius_m": z.radius_m,
                "polygon_coordinates": z.polygon_coordinates,
                "polygon_geojson": z.polygon_geojson,
                "is_active": z.is_active,
                "is_demo_data": z.is_demo_data,
            }
            for z in zones
        ],
    }
