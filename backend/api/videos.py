from typing import Any, Dict, List, Optional
from fastapi import APIRouter, Body, Depends, File, Form, Query, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from database.session import get_db
from services.processing_service import start_video_processing
from services.video_service import (
    delete_video_job,
    get_latest_processing_job,
    get_video_job_or_404,
    get_video_tracks_and_heatmap,
    ingest_uploaded_video,
    list_video_detections,
    list_video_jobs,
    resolve_original_video_path,
    resolve_processed_video_path,
)
from utils.auth import ensure_not_public_demo, get_operator_context
from utils.schemas import DetectionRead, ProcessStartRequest, ProcessingJobRead, VideoJobRead

router = APIRouter(prefix="/videos", tags=["Video Surveillance"])


@router.get("", response_model=List[VideoJobRead])
def read_video_jobs(
    status_filter: Optional[str] = Query(default=None, alias="status"),
    db: Session = Depends(get_db),
) -> List[VideoJobRead]:
    return list_video_jobs(db, status_filter=status_filter)


@router.post("/upload", response_model=VideoJobRead, status_code=status.HTTP_201_CREATED)
async def upload_video(
    file: UploadFile = File(...),
    title: str = Form(default=""),
    camera_id: Optional[int] = Form(default=None),
    confidence_threshold: float = Form(default=0.35, ge=0.1, le=0.95),
    frame_sample_rate: int = Form(default=2, ge=1, le=30),
    enable_tracking: bool = Form(default=True),
    enable_crowd_density: bool = Form(default=True),
    enable_zone_monitoring: bool = Form(default=True),
    actor: str = Depends(get_operator_context),
    db: Session = Depends(get_db),
) -> VideoJobRead:
    """Upload an aerial surveillance recording, inspect metadata via OpenCV, and register job."""
    ensure_not_public_demo("Surveillance video upload")
    resolved_title = title.strip() or (file.filename or "Surveillance Recording")
    return await ingest_uploaded_video(
        db,
        file=file,
        title=resolved_title,
        camera_id=camera_id,
        confidence_threshold=confidence_threshold,
        frame_sample_rate=frame_sample_rate,
        enable_tracking=enable_tracking,
        enable_crowd_density=enable_crowd_density,
        enable_zone_monitoring=enable_zone_monitoring,
        actor=actor,
    )


@router.get("/{video_id}", response_model=VideoJobRead)
def read_video_job(video_id: int, db: Session = Depends(get_db)) -> VideoJobRead:
    return get_video_job_or_404(db, video_id)


@router.post("/{video_id}/process", response_model=ProcessingJobRead, status_code=status.HTTP_202_ACCEPTED)
def trigger_video_processing(
    video_id: int,
    options: Optional[ProcessStartRequest] = Body(default=None),
    sync: bool = Query(default=False, description="Run synchronously when true (useful for testing)."),
    actor: str = Depends(get_operator_context),
    db: Session = Depends(get_db),
) -> ProcessingJobRead:
    """Start YOLO 11 Nano + ByteTrack processing on an uploaded video."""
    ensure_not_public_demo("Surveillance video processing")
    return start_video_processing(db, video_id, options, actor=actor, run_async=not sync)


@router.get("/{video_id}/status")
def read_video_processing_status(video_id: int, db: Session = Depends(get_db)) -> Dict[str, Any]:
    video = get_video_job_or_404(db, video_id)
    latest_job = get_latest_processing_job(db, video_id)
    return {
        "video_id": video.id,
        "job_code": video.job_code,
        "video_status": video.status,
        "progress_pct": video.progress_pct,
        "stage_label": video.stage_label,
        "error_message": video.error_message,
        "processed_path": video.processed_path,
        "latest_processing_job": ProcessingJobRead.model_validate(latest_job).model_dump() if latest_job else None,
    }


@router.get("/{video_id}/detections", response_model=List[DetectionRead])
def read_video_detections(
    video_id: int,
    object_class: Optional[str] = Query(default=None),
    tracking_id: Optional[int] = Query(default=None),
    limit: int = Query(default=500, ge=1, le=2000),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> List[DetectionRead]:
    return list_video_detections(
        db,
        video_id,
        object_class=object_class,
        tracking_id=tracking_id,
        limit=limit,
        offset=offset,
    )


@router.get("/{video_id}/tracks")
def read_video_tracks_and_heatmap(video_id: int, db: Session = Depends(get_db)) -> Dict[str, Any]:
    """Return ByteTrack object trajectories and image-space crowd-density heatmap."""
    return get_video_tracks_and_heatmap(db, video_id)


@router.get("/{video_id}/original")
def stream_original_video(video_id: int, db: Session = Depends(get_db)) -> FileResponse:
    path = resolve_original_video_path(db, video_id)
    ext = path.suffix.lower()
    media_type = "video/webm" if ext == ".webm" else ("video/quicktime" if ext == ".mov" else "video/mp4")
    return FileResponse(path=str(path), media_type=media_type, filename=path.name)


@router.get("/{video_id}/processed")
def download_processed_video(video_id: int, db: Session = Depends(get_db)) -> FileResponse:
    path = resolve_processed_video_path(db, video_id)
    media_type = "video/webm" if path.suffix.lower() == ".webm" else "video/mp4"
    return FileResponse(path=str(path), media_type=media_type, filename=path.name)


@router.delete("/{video_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_video_job(
    video_id: int,
    actor: str = Depends(get_operator_context),
    db: Session = Depends(get_db),
) -> None:
    ensure_not_public_demo("Video record deletion")
    delete_video_job(db, video_id, actor=actor)
