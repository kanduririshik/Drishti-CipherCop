from typing import Any, Dict
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from database.session import get_db
from models import Camera, Incident, VideoJob, Zone
from services.health_service import get_system_metrics

router = APIRouter(tags=["System & Demo"])


@router.get("/system/metrics")
def read_system_metrics(db: Session = Depends(get_db)) -> Dict[str, Any]:
    """Expose model performance monitoring and processing job metrics."""
    return get_system_metrics(db)


@router.get("/demo/summary")
def read_demo_summary(db: Session = Depends(get_db)) -> Dict[str, Any]:
    """Explicitly return seeded DEMO DATA counts separated from real operator/AI records."""
    return {
        "mode": "DEMO DATA",
        "notice": "Records returned here are synthetic demonstration data for prototype evaluation, separated from live YOLO11n + ByteTrack detections.",
        "demo_cameras": db.query(Camera).filter(Camera.is_demo_data.is_(True)).count(),
        "demo_zones": db.query(Zone).filter(Zone.is_demo_data.is_(True)).count(),
        "demo_video_jobs": db.query(VideoJob).filter(VideoJob.is_demo_data.is_(True)).count(),
        "demo_incidents": db.query(Incident).filter(Incident.is_demo_data.is_(True)).count(),
    }
