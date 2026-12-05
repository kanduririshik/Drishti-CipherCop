import json
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional
from fastapi import HTTPException, UploadFile, status
from sqlalchemy.orm import Session

from app.config import BACKEND_ROOT, settings
from models.detection import DetectionRecord
from models.processing_job import ProcessingJob
from models.video_job import VideoJob
from services.audit_service import record_audit_log
from utils.file_utils import (
    ALLOWED_VIDEO_EXTENSIONS,
    build_unique_filename,
    extract_video_metadata,
    resolve_safe_path,
    validate_video_content_type,
    validate_video_extension,
)


def list_video_jobs(db: Session, *, status_filter: Optional[str] = None) -> List[VideoJob]:
    """List uploaded surveillance video recordings newest-first."""
    query = db.query(VideoJob)
    if settings.public_demo_mode:
        query = query.filter(VideoJob.is_demo_data.is_(True))
    if status_filter:
        query = query.filter(VideoJob.status == status_filter)
    return query.order_by(VideoJob.created_at.desc(), VideoJob.id.desc()).all()


def get_video_job_or_404(db: Session, job_id: int) -> VideoJob:
    query = db.query(VideoJob).filter(VideoJob.id == job_id)
    if settings.public_demo_mode:
        query = query.filter(VideoJob.is_demo_data.is_(True))
    job = query.first()
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Video recording not found.")
    return job


def get_latest_processing_job(db: Session, video_id: int) -> Optional[ProcessingJob]:
    return (
        db.query(ProcessingJob)
        .filter(ProcessingJob.video_id == video_id)
        .order_by(ProcessingJob.id.desc())
        .first()
    )


def list_video_detections(
    db: Session,
    video_id: int,
    *,
    object_class: Optional[str] = None,
    tracking_id: Optional[int] = None,
    limit: int = 500,
    offset: int = 0,
) -> List[DetectionRecord]:
    get_video_job_or_404(db, video_id)
    query = db.query(DetectionRecord).filter(DetectionRecord.video_id == video_id)
    if object_class:
        query = query.filter(DetectionRecord.object_class == object_class)
    if tracking_id is not None:
        query = query.filter(DetectionRecord.tracking_id == tracking_id)
    return (
        query.order_by(DetectionRecord.frame_number.asc(), DetectionRecord.id.asc())
        .offset(offset)
        .limit(limit)
        .all()
    )


def get_video_tracks_and_heatmap(db: Session, video_id: int) -> Dict[str, Any]:
    video = get_video_job_or_404(db, video_id)
    summary = json.loads(video.detections_summary) if video.detections_summary else {}
    heatmap = json.loads(video.heatmap_data) if video.heatmap_data else None
    return {
        "video_id": video.id,
        "job_code": video.job_code,
        "status": video.status,
        "detections_by_class": summary.get("detections_by_class", {}),
        "unique_tracked_objects": summary.get("unique_tracked_objects", {}),
        "tracks": summary.get("tracks", []),
        "heatmap": heatmap,
    }


def resolve_original_video_path(db: Session, video_id: int) -> Path:
    video = get_video_job_or_404(db, video_id)
    if video.is_demo_data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Demo metadata record has no original video file on disk.",
        )
    target = resolve_safe_path(settings.upload_path, Path(video.stored_filename).name)
    if not target.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Original video file not found on disk.",
        )
    return target


def resolve_processed_video_path(db: Session, video_id: int) -> Path:
    video = get_video_job_or_404(db, video_id)
    if not video.processed_path:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Processed output video is not available yet for this recording.",
        )
    target = resolve_safe_path(settings.processed_path, Path(video.processed_path).name)
    if not target.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Processed output video file not found on disk.",
        )
    return target


async def ingest_uploaded_video(
    db: Session,
    *,
    file: UploadFile,
    title: str,
    camera_id: Optional[int],
    confidence_threshold: float,
    frame_sample_rate: int = 2,
    enable_tracking: bool = True,
    enable_crowd_density: bool = True,
    enable_zone_monitoring: bool = True,
    actor: str = "Duty Operator",
) -> VideoJob:
    """Validate, store securely, inspect metadata via OpenCV, and register VideoJob."""
    original_filename = file.filename or "recording.mp4"
    if not validate_video_extension(original_filename):
        allowed = ", ".join(sorted(ALLOWED_VIDEO_EXTENSIONS))
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported video format. Allowed extensions: {allowed}",
        )
    if not validate_video_content_type(file.content_type):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported content type '{file.content_type}'.",
        )

    settings.ensure_directories()
    stored_filename = build_unique_filename(original_filename)
    destination = resolve_safe_path(settings.upload_path, stored_filename)

    total_bytes = 0
    with destination.open("wb") as out_file:
        while chunk := await file.read(1024 * 1024):
            total_bytes += len(chunk)
            if total_bytes > settings.max_upload_bytes:
                out_file.close()
                destination.unlink(missing_ok=True)
                raise HTTPException(
                    status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                    detail=f"Uploaded video exceeds configured limit of {settings.max_upload_mb} MB.",
                )
            out_file.write(chunk)

    if total_bytes == 0:
        destination.unlink(missing_ok=True)
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file is empty.",
        )

    meta = extract_video_metadata(destination)
    if not meta.get("is_readable"):
        destination.unlink(missing_ok=True)
        raise HTTPException(
            status_code=422,
            detail="Uploaded video file is corrupted or unreadable by OpenCV.",
        )

    job_code = f"JOB-{uuid.uuid4().hex[:6].upper()}"
    summary_payload = {
        "pipeline_stage": "ingested_ready",
        "note": "Video stored and metadata extracted via OpenCV. Start processing to run YOLO11n + ByteTrack.",
        "metadata_extracted": meta,
    }

    job = VideoJob(
        job_code=job_code,
        title=title.strip() or original_filename,
        camera_id=camera_id,
        original_filename=original_filename,
        stored_filename=stored_filename,
        file_path=str(Path(settings.upload_dir) / stored_filename),
        file_size_bytes=total_bytes,
        content_type=file.content_type or "video/mp4",
        duration_sec=meta["duration_sec"],
        fps=meta["fps"],
        width=meta["width"],
        height=meta["height"],
        frame_count=meta["frame_count"],
        status="uploaded",
        progress_pct=0,
        stage_label="Uploaded & Metadata Verified (Ready to Process)",
        confidence_threshold=confidence_threshold,
        frame_sample_rate=frame_sample_rate,
        enable_tracking=enable_tracking,
        enable_crowd_density=enable_crowd_density,
        enable_zone_monitoring=enable_zone_monitoring,
        detections_summary=json.dumps(summary_payload),
        is_demo_data=False,
    )
    db.add(job)
    db.commit()
    db.refresh(job)

    record_audit_log(
        db,
        actor=actor,
        action="VIDEO_UPLOADED",
        resource_type="video_job",
        resource_id=job.job_code,
        details=f"Uploaded '{original_filename}' ({round(total_bytes / (1024 * 1024), 2)} MB) for job {job.job_code}.",
    )
    return job


def delete_video_job(db: Session, job_id: int, actor: str = "Duty Operator") -> None:
    from models.incident import Incident

    job = get_video_job_or_404(db, job_id)
    if not job.is_demo_data:
        disk_path = settings.upload_path / Path(job.stored_filename).name
        disk_path.unlink(missing_ok=True)
        if job.processed_path:
            proc_path = BACKEND_ROOT / job.processed_path
            proc_path.unlink(missing_ok=True)
    code = job.job_code
    # Preserve incidents for operational accountability while detaching deleted video FK
    db.query(Incident).filter(Incident.video_job_id == job.id).update({"video_job_id": None})
    db.query(DetectionRecord).filter(DetectionRecord.video_id == job.id).delete()
    db.query(ProcessingJob).filter(ProcessingJob.video_id == job.id).delete()
    db.delete(job)
    db.commit()

    record_audit_log(
        db,
        actor=actor,
        action="VIDEO_JOB_DELETED",
        resource_type="video_job",
        resource_id=code,
        details=f"Removed video job {code} and associated uploaded/processed media.",
        severity="warning",
    )
