import importlib.metadata
import importlib.util
import shutil
import time
from datetime import datetime, timezone
from typing import Any, Dict, List
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.config import BACKEND_ROOT, settings
from models.detection import DetectionRecord
from models.processing_job import ProcessingJob
from services.detection_service import yolo_detector
from utils.schemas import DependencyStatus, SystemHealthRead

PROCESS_START_TIME = time.monotonic()


def _probe_module(module_name: str, package_name: str, display_name: str, detail: str) -> DependencyStatus:
    try:
        if importlib.util.find_spec(module_name) is None:
            return DependencyStatus(
                name=display_name,
                available=False,
                version=None,
                detail="Package not installed",
            )
        version = importlib.metadata.version(package_name)
        return DependencyStatus(name=display_name, available=True, version=str(version), detail=detail)
    except Exception as exc:
        return DependencyStatus(
            name=display_name,
            available=False,
            version=None,
            detail=f"Unavailable: {type(exc).__name__}",
        )


def get_system_health(db: Session) -> SystemHealthRead:
    """Check database connectivity, disk space, and AI/CV library readiness."""
    db_ok = False
    try:
        db.execute(text("SELECT 1"))
        db_ok = True
    except Exception:
        db_ok = False

    usage = shutil.disk_usage(BACKEND_ROOT)
    disk_free_gb = round(usage.free / (1024**3), 2)

    dependencies: List[DependencyStatus] = [
        _probe_module("cv2", "opencv-python", "OpenCV", "Video I/O & frame inspection"),
        _probe_module("ultralytics", "ultralytics", "Ultralytics YOLO11n", "Object detection & ByteTrack engine"),
        _probe_module("numpy", "numpy", "NumPy", "Array & density matrix computation"),
        _probe_module("pandas", "pandas", "Pandas", "Incident & telemetry tabular analytics"),
        _probe_module("sqlalchemy", "SQLAlchemy", "SQLAlchemy", "ORM & persistence layer"),
        _probe_module("shapely", "shapely", "Shapely", "Polygon zone geometry evaluation"),
        _probe_module("reportlab", "reportlab", "ReportLab", "PDF incident briefing export"),
    ]

    status_value = "healthy" if db_ok else "degraded"
    return SystemHealthRead(
        status=status_value,
        app_name=settings.app_name,
        environment=settings.app_environment,
        version=settings.app_version,
        database_connected=db_ok,
        uptime_seconds=round(time.monotonic() - PROCESS_START_TIME, 1),
        disk_free_gb=disk_free_gb,
        dependencies=dependencies,
        timestamp=datetime.now(timezone.utc),
    )


def get_system_metrics(db: Session) -> Dict[str, Any]:
    """Expose model performance monitoring and system job telemetry without fabricated accuracy."""
    jobs = db.query(ProcessingJob).all()
    completed = [j for j in jobs if j.status == "completed"]
    failed = [j for j in jobs if j.status == "failed"]

    total_frames = sum(j.total_frames for j in jobs)
    processed_frames = sum(j.processed_frames for j in jobs)
    avg_fps = round(sum(j.processing_fps for j in completed) / len(completed), 2) if completed else 0.0
    avg_frame_ms = round(sum(j.avg_frame_time_ms for j in completed) / len(completed), 2) if completed else 0.0
    durations = [
        (j.completed_at - j.started_at).total_seconds()
        for j in completed
        if j.completed_at and j.started_at
    ]
    avg_job_duration = round(sum(durations) / len(durations), 2) if durations else 0.0

    return {
        "model_status": yolo_detector.get_status(),
        "total_jobs": len(jobs),
        "completed_jobs": len(completed),
        "error_count": len(failed),
        "total_frames": total_frames,
        "processed_frames": processed_frames,
        "total_detections": db.query(DetectionRecord).count(),
        "average_processing_fps": avg_fps,
        "average_frame_time_ms": avg_frame_ms,
        "average_job_duration_sec": avg_job_duration,
        "ground_truth_metrics_available": False,
        "evaluation_note": (
            "Precision, recall, and false-positive percentages are not reported until a labelled "
            "ground-truth dataset is evaluated."
        ),
    }
