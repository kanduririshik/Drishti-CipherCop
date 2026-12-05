from pathlib import Path
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.config import settings
from database.session import get_db
from services.face_scan_service import face_scan_service
from utils.auth import ensure_not_public_demo, get_operator_context
from utils.file_utils import resolve_safe_path

router = APIRouter(prefix="/face-scan", tags=["Facial Scanning"])


@router.post("/analyze")
async def scan_faces_in_video(
    photo: UploadFile = File(...),
    video: Optional[UploadFile] = File(default=None),
    video_id: Optional[int] = Form(default=None),
    similarity_threshold: float = Form(default=0.363, ge=0.20, le=0.75),
    max_frames: int = Form(default=24, ge=6, le=60),
    actor: str = Depends(get_operator_context),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """Scan all faces across a video and match against the uploaded target photo using YuNet + SFace."""
    ensure_not_public_demo("Biometric facial scanning")
    return await face_scan_service.analyze_photo_against_video(
        db,
        photo=photo,
        video=video,
        video_id=video_id,
        similarity_threshold=similarity_threshold,
        max_frames=max_frames,
        actor=actor,
    )


@router.get("/artifacts/{scan_id}/{filename}")
def get_face_scan_artifact(scan_id: str, filename: str) -> FileResponse:
    """Safely serve generated face crop thumbnails, annotated evidence frames, and scan video."""
    ensure_not_public_demo("Facial scan artifacts")
    safe_scan_dir = resolve_safe_path(settings.face_scans_path, Path(scan_id).name)
    target = resolve_safe_path(safe_scan_dir, Path(filename).name)
    if not target.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Requested facial scan artifact was not found.",
        )

    ext = target.suffix.lower()
    if ext == ".mp4":
        media_type = "video/mp4"
    elif ext == ".webm":
        media_type = "video/webm"
    elif ext == ".mov":
        media_type = "video/quicktime"
    elif ext == ".png":
        media_type = "image/png"
    else:
        media_type = "image/jpeg"
    return FileResponse(path=str(target), media_type=media_type, filename=target.name)
