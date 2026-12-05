from pathlib import Path
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.config import settings
from database.session import get_db
from services.analytics_service import (
    get_analytics_overview,
    get_crowd_analytics,
    get_incident_analytics,
    get_vehicle_analytics,
)
from services.crowd_service import crowd_video_service
from utils.auth import ensure_not_public_demo, get_operator_context
from utils.file_utils import resolve_safe_path

router = APIRouter(prefix="/analytics", tags=["Incident & Detection Analytics"])


@router.get("/overview")
def read_analytics_overview(db: Session = Depends(get_db)) -> Dict[str, Any]:
    return get_analytics_overview(db)


@router.get("/crowd")
def read_crowd_analytics(db: Session = Depends(get_db)) -> Dict[str, Any]:
    return get_crowd_analytics(db)


@router.post("/crowd/analyze-video")
async def analyze_crowd_video(
    video: Optional[UploadFile] = File(default=None),
    video_id: Optional[int] = Form(default=None),
    confidence_threshold: float = Form(default=0.25, ge=0.15, le=0.80),
    crowd_threshold: int = Form(default=10, ge=1, le=500),
    aerial_boost: bool = Form(default=False),
    actor: str = Depends(get_operator_context),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """Upload or select a video to compute exact YOLO11n + ByteTrack person counts."""
    ensure_not_public_demo("Crowd video inference")
    return await crowd_video_service.analyze_video(
        db,
        video=video,
        video_id=video_id,
        confidence_threshold=confidence_threshold,
        crowd_threshold=crowd_threshold,
        aerial_boost=aerial_boost,
        actor=actor,
    )


@router.get("/crowd/artifacts/{scan_id}/{filename}")
def get_crowd_scan_artifact(scan_id: str, filename: str) -> FileResponse:
    """Safely serve annotated crowd video, peak frame snapshot, and tracked person crops."""
    safe_scan_dir = resolve_safe_path(settings.crowd_scans_path, Path(scan_id).name)
    target = resolve_safe_path(safe_scan_dir, Path(filename).name)
    if not target.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Requested crowd analysis artifact was not found.",
        )
    ext = target.suffix.lower()
    if ext == ".webm":
        media_type = "video/webm"
    elif ext == ".mp4":
        media_type = "video/mp4"
    elif ext == ".mov":
        media_type = "video/quicktime"
    else:
        media_type = "image/jpeg"
    return FileResponse(path=str(target), media_type=media_type, filename=target.name)


@router.get("/vehicles")
def read_vehicle_analytics(db: Session = Depends(get_db)) -> Dict[str, Any]:
    return get_vehicle_analytics(db)


@router.get("/incidents")
def read_incident_analytics(db: Session = Depends(get_db)) -> Dict[str, Any]:
    return get_incident_analytics(db)
