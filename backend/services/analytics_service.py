from collections import Counter
from typing import Any, Dict, List
from sqlalchemy import func
from sqlalchemy.orm import Session

from models.camera import Camera
from models.detection import DetectionRecord
from models.incident import Incident
from models.processing_job import ProcessingJob
from models.video_job import VideoJob

VEHICLE_CLASSES = ("car", "truck", "bus", "motorcycle", "bicycle")


def get_analytics_overview(db: Session) -> Dict[str, Any]:
    """Compute real database aggregations across videos, detections, jobs, and incidents."""
    total_processed_videos = (
        db.query(VideoJob).filter(VideoJob.status == "completed", VideoJob.is_demo_data.is_(False)).count()
    )
    total_detections = db.query(DetectionRecord).count()
    total_incidents = db.query(Incident).count()
    crowd_events = (
        db.query(Incident)
        .filter(Incident.category.in_(["crowd_threshold", "CROWD_THRESHOLD_EXCEEDED", "HIGH_CROWD_DENSITY"]))
        .count()
    )
    zone_events = (
        db.query(Incident)
        .filter(Incident.category.in_(["restricted_zone", "RESTRICTED_ZONE_ENTRY"]))
        .count()
    )

    completed_jobs = db.query(ProcessingJob).filter(ProcessingJob.status == "completed").all()
    avg_fps = (
        round(sum(j.processing_fps for j in completed_jobs) / len(completed_jobs), 2)
        if completed_jobs
        else 0.0
    )
    durations = [
        (j.completed_at - j.started_at).total_seconds()
        for j in completed_jobs
        if j.completed_at and j.started_at
    ]
    avg_proc_time_sec = round(sum(durations) / len(durations), 2) if durations else 0.0

    return {
        "total_processed_videos": total_processed_videos,
        "total_detections": total_detections,
        "total_incidents": total_incidents,
        "crowd_threshold_events": crowd_events,
        "zone_entry_events": zone_events,
        "average_processing_fps": avg_fps,
        "average_processing_time_sec": avg_proc_time_sec,
        "precision_recall_note": (
            "Precision, recall, and false-positive rates are omitted until a labelled ground-truth "
            "validation dataset is evaluated."
        ),
    }


def get_crowd_analytics(db: Session) -> Dict[str, Any]:
    """Return people-per-frame detection counts and crowd-threshold event counts."""
    rows = (
        db.query(
            DetectionRecord.video_id,
            DetectionRecord.frame_number,
            DetectionRecord.timestamp_sec,
            func.count(DetectionRecord.id).label("person_count"),
        )
        .filter(DetectionRecord.object_class == "person")
        .group_by(DetectionRecord.video_id, DetectionRecord.frame_number, DetectionRecord.timestamp_sec)
        .order_by(DetectionRecord.video_id.asc(), DetectionRecord.frame_number.asc())
        .limit(1000)
        .all()
    )
    per_frame: List[Dict[str, Any]] = [
        {
            "video_id": r.video_id,
            "frame_number": r.frame_number,
            "timestamp_sec": r.timestamp_sec,
            "person_count": r.person_count,
        }
        for r in rows
    ]
    crowd_incidents = (
        db.query(Incident)
        .filter(Incident.category.in_(["crowd_threshold", "CROWD_THRESHOLD_EXCEEDED", "HIGH_CROWD_DENSITY"]))
        .count()
    )
    return {
        "crowd_threshold_events": crowd_incidents,
        "frames_with_people": len(per_frame),
        "people_per_frame": per_frame,
    }


def get_vehicle_analytics(db: Session) -> Dict[str, Any]:
    """Return vehicle detections grouped by COCO vehicle class."""
    rows = (
        db.query(DetectionRecord.object_class, func.count(DetectionRecord.id))
        .filter(DetectionRecord.object_class.in_(VEHICLE_CLASSES))
        .group_by(DetectionRecord.object_class)
        .all()
    )
    counts = {cls_name: 0 for cls_name in VEHICLE_CLASSES}
    for cls_name, cnt in rows:
        counts[cls_name] = cnt

    return {
        "total_vehicle_detections": sum(counts.values()),
        "by_category": [{"category": k, "count": v} for k, v in counts.items()],
    }


def get_incident_analytics(db: Session) -> Dict[str, Any]:
    """Return incidents aggregated by severity, category, status, and camera."""
    incidents = db.query(Incident).all()
    cameras = {c.id: c.code for c in db.query(Camera).all()}

    by_sev = Counter(i.priority.upper() for i in incidents)
    by_cat = Counter(i.category for i in incidents)
    by_status = Counter(i.status for i in incidents)
    by_cam = Counter(cameras.get(i.camera_id, "UNASSIGNED") for i in incidents)

    return {
        "total_incidents": len(incidents),
        "by_severity": [{"severity": k, "count": v} for k, v in by_sev.items()],
        "by_category": [{"category": k, "count": v} for k, v in by_cat.items()],
        "by_status": [{"status": k, "count": v} for k, v in by_status.items()],
        "by_camera": [{"camera_code": k, "count": v} for k, v in by_cam.items()],
    }
