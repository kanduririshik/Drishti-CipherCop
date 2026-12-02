import asyncio
import json
import time
import uuid
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

import cv2
import numpy as np
from fastapi import HTTPException, WebSocket, status
from sqlalchemy.orm import Session

from app.config import BACKEND_ROOT, settings
from database.session import SessionLocal
from models.camera import Camera
from models.detection import DetectionRecord
from models.processing_job import ProcessingJob
from models.video_job import VideoJob
from models.zone import Zone
from services.alert_service import AlertEngine
from services.audit_service import record_audit_log
from services.crowd_service import CrowdAnalyzer
from services.detection_service import DetectionItem, ModelLoadError, yolo_detector
from services.tracking_service import ByteTrackService, TrackStateManager
from services.zone_service import PolygonMonitor
from utils.logger import logger
from utils.schemas import ProcessStartRequest


class JobProgressManager:
    """Thread-safe WebSocket hub broadcasting live video processing job progress."""

    def __init__(self) -> None:
        self._connections: Dict[Optional[int], Set[WebSocket]] = {}
        self._loop: Optional[asyncio.AbstractEventLoop] = None

    def set_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    async def connect(self, websocket: WebSocket, video_id: Optional[int] = None) -> None:
        await websocket.accept()
        self._connections.setdefault(video_id, set()).add(websocket)
        self._loop = asyncio.get_running_loop()

    def disconnect(self, websocket: WebSocket, video_id: Optional[int] = None) -> None:
        if video_id in self._connections:
            self._connections[video_id].discard(websocket)

    async def _broadcast_async(self, video_id: int, payload: Dict[str, Any]) -> None:
        targets = list(self._connections.get(None, set())) + list(self._connections.get(video_id, set()))
        for ws in targets:
            try:
                await ws.send_json(payload)
            except Exception:
                pass

    def publish_from_thread(self, video_id: int, payload: Dict[str, Any]) -> None:
        if self._loop and not self._loop.is_closed():
            asyncio.run_coroutine_threadsafe(self._broadcast_async(video_id, payload), self._loop)


progress_manager = JobProgressManager()
_executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix="sentinel-cv")


def start_video_processing(
    db: Session,
    video_id: int,
    options: Optional[ProcessStartRequest] = None,
    *,
    actor: str = "Duty Operator",
    run_async: bool = True,
) -> ProcessingJob:
    """Create a ProcessingJob for an uploaded recording and dispatch YOLO11n + ByteTrack."""
    video = db.query(VideoJob).filter(VideoJob.id == video_id).first()
    if not video:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Video recording not found.")
    if video.is_demo_data:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Demo reference metadata record has no video file on disk. Upload a real video to process.",
        )

    source_path = BACKEND_ROOT / video.file_path
    if not source_path.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Original uploaded video file is missing from storage.",
        )

    if video.status == "processing":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Video is already being processed.",
        )

    if options:
        if options.confidence_threshold is not None:
            video.confidence_threshold = options.confidence_threshold
        if options.frame_sample_rate is not None:
            video.frame_sample_rate = options.frame_sample_rate
        if options.enable_tracking is not None:
            video.enable_tracking = options.enable_tracking
        if options.enable_crowd_density is not None:
            video.enable_crowd_density = options.enable_crowd_density
        if options.enable_zone_monitoring is not None:
            video.enable_zone_monitoring = options.enable_zone_monitoring

    job = ProcessingJob(
        job_code=f"PJOB-{uuid.uuid4().hex[:8].upper()}",
        video_id=video.id,
        status="queued",
        progress=0,
        current_frame=0,
        total_frames=video.frame_count or 0,
        processed_frames=0,
    )
    video.status = "queued"
    video.progress_pct = 0
    video.stage_label = "Queued for YOLO11n + ByteTrack Pipeline"
    video.error_message = None

    db.add(job)
    db.commit()
    db.refresh(job)

    record_audit_log(
        db,
        actor=actor,
        action="PROCESSING_STARTED",
        resource_type="processing_job",
        resource_id=job.job_code,
        details=f"Queued video {video.job_code} ({video.original_filename}) with sample_rate={video.frame_sample_rate}, conf={video.confidence_threshold}.",
    )

    crowd_override = options.crowd_threshold_override if options else None
    persistence_override = options.persistence_duration_sec if options else None

    if run_async:
        _executor.submit(_run_processing_pipeline, job.id, crowd_override, persistence_override)
    else:
        _run_processing_pipeline(job.id, crowd_override, persistence_override)
        db.refresh(job)

    return job


def _draw_annotations(
    frame: np.ndarray,
    detections: List[DetectionItem],
    zone_polygons: List[Tuple[str, List[Tuple[int, int]]]],
    *,
    frame_number: int,
    person_count: int,
    vehicle_count: Optional[int] = None,
    header_label: str = "CENTRIX SENTINEL",
) -> np.ndarray:
    canvas = frame.copy()
    for label, pts in zone_polygons:
        if len(pts) >= 3:
            arr = np.array(pts, dtype=np.int32)
            cv2.polylines(canvas, [arr], isClosed=True, color=(55, 65, 210), thickness=2)
            cv2.putText(
                canvas,
                label,
                (pts[0][0] + 4, max(22, pts[0][1] + 18)),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.5,
                (55, 65, 210),
                1,
                cv2.LINE_AA,
            )

    h, w = canvas.shape[:2]
    for det in detections:
        x1, y1, x2, y2 = [int(round(v)) for v in det.bbox]
        x1, y1 = max(0, x1), max(0, y1)
        x2, y2 = min(w - 1, x2), min(h - 1, y2)
        is_person = det.object_class == "person"
        color = (235, 99, 37) if is_person else (0, 140, 255)  # Blue for people, Orange for vehicles (BGR)
        is_small = is_person and (x2 - x1) < 44 and (y2 - y1) < 44
        cv2.rectangle(canvas, (x1, y1), (x2, y2), color, 1 if is_small else 2)

    cv2.rectangle(canvas, (0, 0), (canvas.shape[1], 28), (16, 36, 58), -1)
    hud = f"{header_label} | Frame {frame_number} | Persons: {person_count}"
    if vehicle_count is not None:
        hud += f" | Vehicles: {vehicle_count}"
    hud += f" | Detections: {len(detections)}"
    cv2.putText(
        canvas,
        hud,
        (10, 19),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.50,
        (255, 255, 255),
        1,
        cv2.LINE_AA,
    )
    return canvas


def _run_processing_pipeline(
    job_id: int,
    crowd_threshold_override: Optional[int] = None,
    persistence_override: Optional[float] = None,
) -> None:
    """Execute full YOLO11n + ByteTrack + Crowd + Zone + Alert processing for a job."""
    db = SessionLocal()
    capture: Optional[cv2.VideoCapture] = None
    writer: Optional[cv2.VideoWriter] = None
    tracker_service: Optional[ByteTrackService] = None

    try:
        job = db.query(ProcessingJob).filter(ProcessingJob.id == job_id).first()
        if not job:
            return
        video = db.query(VideoJob).filter(VideoJob.id == job.video_id).first()
        if not video:
            return

        camera = db.query(Camera).filter(Camera.id == video.camera_id).first() if video.camera_id else None
        zone_query = db.query(Zone).filter(Zone.is_active.is_(True))
        if video.camera_id is not None:
            cam_zones = zone_query.filter((Zone.camera_id == video.camera_id) | (Zone.camera_id.is_(None))).all()
        else:
            cam_zones = zone_query.all()

        job.status = "processing"
        job.started_at = datetime.now(timezone.utc)
        video.status = "processing"
        video.stage_label = "Initializing YOLO 11 Nano & ByteTrack"
        db.commit()

        # Clear prior detections if re-processing the same video
        db.query(DetectionRecord).filter(DetectionRecord.video_id == video.id).delete()
        db.commit()

        source_path = BACKEND_ROOT / video.file_path
        capture = cv2.VideoCapture(str(source_path))
        if not capture.isOpened():
            raise RuntimeError(f"OpenCV cannot open video file: {video.original_filename}")

        fps = float(capture.get(cv2.CAP_PROP_FPS) or 25.0)
        if fps <= 0:
            fps = 25.0
        width = int(capture.get(cv2.CAP_PROP_FRAME_WIDTH) or 640)
        height = int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT) or 480)
        total_frames = int(capture.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        job.total_frames = total_frames
        db.commit()

        base_sample_rate = max(1, int(video.frame_sample_rate or 1))
        # Analyze ~15 evenly spaced keyframes on longer recordings so YOLO11n + aerial tiling completes fast
        sample_rate = (
            max(base_sample_rate, total_frames // 15)
            if total_frames > 0
            else base_sample_rate
        )
        out_fps = round(max(15.0, min(60.0, fps)), 2) if fps > 0 else 25.0

        settings.ensure_directories()
        processed_name = f"proc_{video.job_code}_{uuid.uuid4().hex[:6]}.webm"
        processed_abs = settings.processed_path / processed_name
        fourcc = cv2.VideoWriter_fourcc(*"VP80")
        writer = cv2.VideoWriter(str(processed_abs), fourcc, out_fps, (width, height))
        if not writer.isOpened():
            writer.release()
            processed_name = f"proc_{video.job_code}_{uuid.uuid4().hex[:6]}.mp4"
            processed_abs = settings.processed_path / processed_name
            fourcc = cv2.VideoWriter_fourcc(*"mp4v")
            writer = cv2.VideoWriter(str(processed_abs), fourcc, out_fps, (width, height))

        alert_engine = AlertEngine(db)
        crowd_rule = alert_engine.get_rule("CROWD_THRESHOLD_EXCEEDED")
        zone_crowd_thresh = next(
            (z.crowd_threshold for z in cam_zones if z.zone_type == "crowd_threshold" and z.crowd_threshold),
            None,
        )
        effective_crowd_threshold = (
            crowd_threshold_override
            or zone_crowd_thresh
            or (int(crowd_rule.threshold) if crowd_rule else 10)
        )
        effective_persistence = (
            persistence_override
            if persistence_override is not None
            else (crowd_rule.persistence_duration if crowd_rule else 2.0)
        )
        effective_cooldown = crowd_rule.cooldown_duration if crowd_rule else 20.0

        crowd_analyzer = CrowdAnalyzer(
            crowd_threshold=effective_crowd_threshold,
            persistence_duration_sec=effective_persistence,
            cooldown_duration_sec=effective_cooldown,
        )
        polygon_monitor = PolygonMonitor(cam_zones)
        pixel_polys = [
            (cz.code, pts) for cz, pts in polygon_monitor.get_pixel_polygons(width, height)
        ]
        track_state = TrackStateManager()

        if video.enable_tracking:
            tracker_service = ByteTrackService()
            tracker_service.initialize_session()
        else:
            yolo_detector.load_model()

        class_counts: Counter = Counter()
        per_frame_people: List[Dict[str, Any]] = []
        detection_batch: List[DetectionRecord] = []
        incidents_created: List[str] = []

        frame_idx = 0
        processed_count = 0
        total_det_count = 0
        last_detections: List[DetectionItem] = []
        last_person_count = 0
        t_start = time.perf_counter()

        while True:
            ok, frame = capture.read()
            if not ok:
                break

            timestamp_sec = round(frame_idx / fps, 3)
            if frame_idx % sample_rate == 0:
                if video.enable_tracking and tracker_service is not None:
                    detections = tracker_service.track_frame(
                        frame, conf_threshold=video.confidence_threshold
                    )
                else:
                    detections = yolo_detector.detect_frame(
                        frame, conf_threshold=video.confidence_threshold
                    )
                last_detections = list(detections)

                processed_count += 1
                total_det_count += len(detections)
                track_state.update(detections, frame_number=frame_idx, timestamp_sec=timestamp_sec)

                for det in detections:
                    class_counts[det.object_class] += 1
                    detection_batch.append(
                        DetectionRecord(
                            video_id=video.id,
                            job_id=job.id,
                            frame_number=frame_idx,
                            timestamp_sec=timestamp_sec,
                            object_class=det.object_class,
                            confidence=det.confidence,
                            tracking_id=det.tracking_id,
                            bounding_box=json.dumps(det.bbox),
                            center_point=json.dumps(det.center),
                        )
                    )

                person_count = sum(1 for d in detections if d.object_class == "person")
                last_person_count = person_count
                per_frame_people.append(
                    {"frame": frame_idx, "timestamp_sec": timestamp_sec, "person_count": person_count}
                )

                # Crowd intelligence evaluation
                if video.enable_crowd_density:
                    crowd_res = crowd_analyzer.evaluate_frame(
                        detections, frame_width=width, frame_height=height, timestamp_sec=timestamp_sec
                    )
                    if crowd_res.triggered_alert:
                        inc = alert_engine.create_rule_incident(
                            db,
                            rule_type="CROWD_THRESHOLD_EXCEEDED",
                            title=f"Crowd Threshold Exceeded ({crowd_res.person_count} persons observed)",
                            observable_condition=(
                                f"Detected person count ({crowd_res.person_count}) remained >= threshold "
                                f"({crowd_analyzer.crowd_threshold}) for {crowd_res.persistence_elapsed_sec:.2f}s."
                            ),
                            camera=camera,
                            video_job_id=video.id,
                            object_class="person",
                            object_count=crowd_res.person_count,
                            confidence_score=max((d.confidence for d in detections if d.object_class == "person"), default=0.0),
                            frame_number=frame_idx,
                            frame_timestamp_sec=timestamp_sec,
                            frame=frame,
                            detections=detections,
                            zone_polygons=pixel_polys,
                        )
                        if inc:
                            incidents_created.append(inc.incident_code)

                    if crowd_res.high_density_triggered:
                        inc_d = alert_engine.create_rule_incident(
                            db,
                            rule_type="HIGH_CROWD_DENSITY",
                            title="High Image-Space Crowd Density Observed",
                            observable_condition=(
                                f"Normalized image-space grid occupancy reached {crowd_res.max_cell_density_norm:.2f} "
                                f"({crowd_res.density_level} range) with {crowd_res.person_count} persons."
                            ),
                            camera=camera,
                            video_job_id=video.id,
                            object_class="person",
                            object_count=crowd_res.person_count,
                            confidence_score=max((d.confidence for d in detections if d.object_class == "person"), default=0.0),
                            frame_number=frame_idx,
                            frame_timestamp_sec=timestamp_sec,
                            frame=frame,
                            detections=detections,
                            zone_polygons=pixel_polys,
                        )
                        if inc_d:
                            incidents_created.append(inc_d.incident_code)

                # Restricted-zone polygon monitoring
                if video.enable_zone_monitoring and polygon_monitor.compiled_zones:
                    zone_events = polygon_monitor.evaluate_frame(
                        detections,
                        frame_width=width,
                        frame_height=height,
                        frame_number=frame_idx,
                        timestamp_sec=timestamp_sec,
                    )
                    for ze in zone_events:
                        if ze.tracking_id is not None:
                            track_state.mark_zone_entry(ze.tracking_id, ze.zone_code)
                        inc_z = alert_engine.create_rule_incident(
                            db,
                            rule_type="RESTRICTED_ZONE_ENTRY",
                            title=f"Zone Boundary Entry in {ze.zone_name} ({ze.object_class})",
                            observable_condition=(
                                f"Tracked {ze.object_class} "
                                f"{f'#{ze.tracking_id} ' if ze.tracking_id is not None else ''}"
                                f"intersected zone {ze.zone_code} polygon at reference point {ze.reference_point}."
                            ),
                            camera=camera,
                            video_job_id=video.id,
                            zone_id=ze.zone_id,
                            zone_code=ze.zone_code,
                            tracking_id=ze.tracking_id,
                            object_class=ze.object_class,
                            object_count=1,
                            confidence_score=ze.confidence,
                            frame_number=frame_idx,
                            frame_timestamp_sec=timestamp_sec,
                            frame=frame,
                            detections=detections,
                            zone_polygons=pixel_polys,
                        )
                        if inc_z:
                            incidents_created.append(inc_z.incident_code)

                if len(detection_batch) >= 200:
                    db.bulk_save_objects(detection_batch)
                    db.commit()
                    detection_batch.clear()

                if total_frames > 0:
                    elapsed = max(0.001, time.perf_counter() - t_start)
                    pct = min(99, max(1, int(((frame_idx + 1) / total_frames) * 100)))
                    proc_fps = round(processed_count / elapsed, 2)
                    job.current_frame = frame_idx + 1
                    job.processed_frames = processed_count
                    job.progress = pct
                    job.processing_fps = proc_fps
                    job.detection_count = total_det_count
                    video.progress_pct = pct
                    video.stage_label = f"Analyzing frame {frame_idx + 1}/{total_frames}"
                    db.commit()
                    progress_manager.publish_from_thread(
                        video.id,
                        {
                            "type": "job_progress",
                            "video_id": video.id,
                            "job_code": job.job_code,
                            "status": "processing",
                            "progress": pct,
                            "current_frame": frame_idx + 1,
                            "total_frames": total_frames,
                            "processing_fps": proc_fps,
                        },
                    )

            annotated = _draw_annotations(
                frame,
                last_detections,
                pixel_polys,
                frame_number=frame_idx,
                person_count=last_person_count,
            )
            writer.write(annotated)

            frame_idx += 1

        if detection_batch:
            db.bulk_save_objects(detection_batch)
            db.commit()
            detection_batch.clear()

        if processed_count == 0 and frame_idx == 0:
            raise RuntimeError("Video contains zero readable frames.")

        total_elapsed = max(0.001, time.perf_counter() - t_start)
        final_fps = round(processed_count / total_elapsed, 2)
        avg_frame_ms = round((total_elapsed / max(1, processed_count)) * 1000.0, 2)

        track_summary = track_state.summary()
        heatmap_summary = crowd_analyzer.build_heatmap_summary()

        summary_payload = {
            "pipeline_stage": "completed",
            "model": yolo_detector.get_status()["model_name"],
            "tracker": settings.tracker_config if video.enable_tracking else "disabled",
            "total_frames_read": frame_idx,
            "processed_frames": processed_count,
            "processing_fps": final_fps,
            "avg_frame_time_ms": avg_frame_ms,
            "total_detections": total_det_count,
            "detections_by_class": dict(class_counts),
            "unique_tracked_objects": track_summary["unique_by_class"],
            "total_unique_tracked_objects": track_summary["total_unique_tracked_objects"],
            "peak_people_in_frame": max((p["person_count"] for p in per_frame_people), default=0),
            "per_frame_people_series": per_frame_people[:500],
            "tracks": track_summary["tracks"][:200],
            "incidents_generated": incidents_created,
        }

        job.status = "completed"
        job.progress = 100
        job.current_frame = frame_idx
        job.total_frames = max(job.total_frames, frame_idx)
        job.processed_frames = processed_count
        job.processing_fps = final_fps
        job.avg_frame_time_ms = avg_frame_ms
        job.detection_count = total_det_count
        job.completed_at = datetime.now(timezone.utc)

        video.status = "completed"
        video.progress_pct = 100
        video.processed_path = f"{settings.processed_dir}/{processed_name}"
        video.stage_label = "Analysis Completed (YOLO11n + ByteTrack)"
        video.detections_summary = json.dumps(summary_payload)
        video.heatmap_data = json.dumps(heatmap_summary)
        db.commit()

        record_audit_log(
            db,
            actor="Processing Pipeline",
            actor_role="AI Vision Engine",
            action="PROCESSING_COMPLETED",
            resource_type="processing_job",
            resource_id=job.job_code,
            details=(
                f"Completed {video.job_code}: {processed_count} frames analyzed at {final_fps} FPS, "
                f"{total_det_count} detections, {len(incidents_created)} incidents generated."
            ),
        )
        progress_manager.publish_from_thread(
            video.id,
            {
                "type": "job_completed",
                "video_id": video.id,
                "job_code": job.job_code,
                "status": "completed",
                "progress": 100,
                "processing_fps": final_fps,
                "detection_count": total_det_count,
            },
        )
    except (ModelLoadError, Exception) as exc:
        logger.exception("Video processing failed for job_id=%s: %s", job_id, exc)
        err_msg = str(exc)
        job = db.query(ProcessingJob).filter(ProcessingJob.id == job_id).first()
        if job:
            job.status = "failed"
            job.error_message = err_msg
            job.completed_at = datetime.now(timezone.utc)
            video = db.query(VideoJob).filter(VideoJob.id == job.video_id).first()
            if video:
                video.status = "failed"
                video.error_message = err_msg
                video.stage_label = "Processing Failed"
                camera = db.query(Camera).filter(Camera.id == video.camera_id).first() if video.camera_id else None
                AlertEngine(db).create_rule_incident(
                    db,
                    rule_type="SYSTEM_PROCESSING_ERROR",
                    title=f"Processing Failure on {video.job_code}",
                    observable_condition=f"Pipeline failed with error: {err_msg}",
                    camera=camera,
                    video_job_id=video.id,
                    object_count=0,
                    confidence_score=1.0,
                    error_detail=err_msg,
                )
            db.commit()
            record_audit_log(
                db,
                actor="Processing Pipeline",
                actor_role="AI Vision Engine",
                action="PROCESSING_FAILED",
                resource_type="processing_job",
                resource_id=job.job_code,
                details=f"Processing failed: {err_msg}",
                severity="critical",
            )
            progress_manager.publish_from_thread(
                job.video_id,
                {
                    "type": "job_failed",
                    "video_id": job.video_id,
                    "job_code": job.job_code,
                    "status": "failed",
                    "error": err_msg,
                },
            )
    finally:
        if capture is not None:
            capture.release()
        if writer is not None:
            writer.release()
        if tracker_service is not None:
            tracker_service.release()
        db.close()
