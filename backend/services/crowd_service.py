import time
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np
from fastapi import HTTPException, UploadFile, status
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.orm import Session

from app.config import settings
from services.audit_service import record_audit_log
from services.detection_service import DetectionItem, ModelLoadError, yolo_detector
from services.tracking_service import ByteTrackService
from services.video_service import resolve_original_video_path
from utils.file_utils import (
    ALLOWED_VIDEO_EXTENSIONS,
    resolve_safe_path,
    validate_video_content_type,
    validate_video_extension,
)
from utils.logger import logger


@dataclass
class CrowdEvaluationResult:
    person_count: int
    threshold_exceeded: bool
    triggered_alert: bool
    persistence_elapsed_sec: float
    max_cell_density_norm: float
    density_level: str
    high_density_triggered: bool
    grid_counts: List[List[int]]
    grid_normalized: List[List[float]]


class CrowdAnalyzer:
    """Computes per-frame crowd counts, temporal persistence, and image-space density heatmaps.

    IMPORTANT: Density values represent image-space grid occupancy, NOT calibrated
    real-world persons-per-square-metre density.
    """

    def __init__(
        self,
        *,
        crowd_threshold: int = 10,
        persistence_duration_sec: float = 2.0,
        cooldown_duration_sec: float = 20.0,
        grid_rows: int = settings.heatmap_grid_rows,
        grid_cols: int = settings.heatmap_grid_cols,
        low_density_max: float = 0.33,
        medium_density_max: float = 0.66,
    ) -> None:
        self.crowd_threshold = max(1, crowd_threshold)
        self.persistence_duration_sec = max(0.0, persistence_duration_sec)
        self.cooldown_duration_sec = max(0.0, cooldown_duration_sec)
        self.grid_rows = max(2, grid_rows)
        self.grid_cols = max(2, grid_cols)
        self.low_density_max = low_density_max
        self.medium_density_max = medium_density_max

        self._exceed_start_ts: Optional[float] = None
        self._last_threshold_alert_ts: Optional[float] = None
        self._high_density_start_ts: Optional[float] = None
        self._last_density_alert_ts: Optional[float] = None
        self._accumulated_grid = np.zeros((self.grid_rows, self.grid_cols), dtype=np.float64)
        self._frames_analyzed = 0
        self._peak_person_count = 0

    def evaluate_frame(
        self,
        detections: List[DetectionItem],
        *,
        frame_width: int,
        frame_height: int,
        timestamp_sec: float,
    ) -> CrowdEvaluationResult:
        people = [d for d in detections if d.object_class == "person"]
        person_count = len(people)
        self._frames_analyzed += 1
        self._peak_person_count = max(self._peak_person_count, person_count)

        # Build image-space grid counts
        grid = np.zeros((self.grid_rows, self.grid_cols), dtype=np.int32)
        safe_w = max(1, frame_width)
        safe_h = max(1, frame_height)
        for person in people:
            cx, cy = person.center
            col = min(self.grid_cols - 1, max(0, int((cx / safe_w) * self.grid_cols)))
            row = min(self.grid_rows - 1, max(0, int((cy / safe_h) * self.grid_rows)))
            grid[row, col] += 1

        self._accumulated_grid += grid
        max_cell = int(grid.max()) if grid.size > 0 else 0
        # Normalize relative to local saturation reference (max(4, crowd_threshold / 2))
        norm_ref = max(4.0, self.crowd_threshold / 2.0)
        normalized = np.clip(grid.astype(np.float64) / norm_ref, 0.0, 1.0)
        max_norm = round(float(normalized.max()), 3) if normalized.size > 0 else 0.0

        if max_norm <= self.low_density_max:
            density_level = "low"
        elif max_norm <= self.medium_density_max:
            density_level = "medium"
        else:
            density_level = "high"

        # Temporal persistence for crowd threshold
        threshold_exceeded = person_count >= self.crowd_threshold
        persistence_elapsed = 0.0
        triggered_alert = False

        if threshold_exceeded:
            if self._exceed_start_ts is None:
                self._exceed_start_ts = timestamp_sec
            persistence_elapsed = round(timestamp_sec - self._exceed_start_ts, 2)
            cooldown_ok = (
                self._last_threshold_alert_ts is None
                or (timestamp_sec - self._last_threshold_alert_ts) >= self.cooldown_duration_sec
            )
            if persistence_elapsed >= self.persistence_duration_sec and cooldown_ok:
                triggered_alert = True
                self._last_threshold_alert_ts = timestamp_sec
        else:
            self._exceed_start_ts = None

        # Temporal persistence for high image-space crowd density cell
        high_density_triggered = False
        if density_level == "high" and max_cell >= 2:
            if self._high_density_start_ts is None:
                self._high_density_start_ts = timestamp_sec
            dens_elapsed = timestamp_sec - self._high_density_start_ts
            dens_cooldown_ok = (
                self._last_density_alert_ts is None
                or (timestamp_sec - self._last_density_alert_ts) >= self.cooldown_duration_sec
            )
            if dens_elapsed >= self.persistence_duration_sec and dens_cooldown_ok:
                high_density_triggered = True
                self._last_density_alert_ts = timestamp_sec
        else:
            self._high_density_start_ts = None

        return CrowdEvaluationResult(
            person_count=person_count,
            threshold_exceeded=threshold_exceeded,
            triggered_alert=triggered_alert,
            persistence_elapsed_sec=persistence_elapsed,
            max_cell_density_norm=max_norm,
            density_level=density_level,
            high_density_triggered=high_density_triggered,
            grid_counts=grid.tolist(),
            grid_normalized=np.round(normalized, 3).tolist(),
        )

    def build_heatmap_summary(self) -> Dict[str, Any]:
        """Return aggregated image-space crowd density matrix for frontend visualization."""
        avg_grid = (
            self._accumulated_grid / float(self._frames_analyzed)
            if self._frames_analyzed > 0
            else self._accumulated_grid
        )
        peak_val = float(avg_grid.max()) if avg_grid.size > 0 else 0.0
        norm_avg = (avg_grid / peak_val) if peak_val > 0 else avg_grid
        return {
            "density_type": "image_space_crowd_density_heatmap",
            "calibration_note": "Image-space grid occupancy only; not calibrated ground-plane persons-per-square-metre.",
            "grid_rows": self.grid_rows,
            "grid_cols": self.grid_cols,
            "frames_analyzed": self._frames_analyzed,
            "peak_person_count": self._peak_person_count,
            "density_ranges": {
                "low": [0.0, self.low_density_max],
                "medium": [self.low_density_max, self.medium_density_max],
                "high": [self.medium_density_max, 1.0],
            },
            "mean_occupancy_matrix": np.round(avg_grid, 3).tolist(),
            "normalized_heatmap_matrix": np.round(norm_avg, 3).tolist(),
        }


class CrowdVideoAnalysisService:
    """Exact YOLO 11 Nano + ByteTrack crowd video counting & verification service."""

    @staticmethod
    def _artifact_url(scan_id: str, filename: str) -> str:
        return f"/api/analytics/crowd/artifacts/{scan_id}/{filename}"

    @staticmethod
    def _draw_crowd_frame(
        frame: np.ndarray,
        detections: List[DetectionItem],
        *,
        frame_number: int,
        timestamp_sec: float,
        unique_people_so_far: int,
        unique_vehicles_so_far: int,
    ) -> np.ndarray:
        canvas = frame.copy()
        h, w = canvas.shape[:2]
        person_in_frame = 0
        vehicle_in_frame = 0

        for det in detections:
            x1, y1, x2, y2 = [int(round(v)) for v in det.bbox]
            x1, y1 = max(0, x1), max(0, y1)
            x2, y2 = min(w - 1, x2), min(h - 1, y2)
            bw, bh = x2 - x1, y2 - y1
            is_person = det.object_class == "person"
            if is_person:
                person_in_frame += 1
                color = (235, 99, 37)  # Crisp Blue BGR (#2563EB)
            else:
                vehicle_in_frame += 1
                color = (0, 140, 255)  # Crisp Orange BGR (#FF8C00)

            # Tight, crisp box: 1px for small/dense crowd individuals, 2px for larger people/vehicles
            is_small = bw < 44 and bh < 44
            cv2.rectangle(canvas, (x1, y1), (x2, y2), color, 1 if (is_person and is_small) else 2)

        cv2.rectangle(canvas, (0, 0), (w, 28), (16, 36, 58), -1)
        hud = (
            f"CENTRIX CROWD | {timestamp_sec:.1f}s | People: {person_in_frame} "
            f"(Unique: {unique_people_so_far}) | Vehicles: {vehicle_in_frame} (Unique: {unique_vehicles_so_far})"
        )
        cv2.putText(
            canvas,
            hud[:100],
            (10, 19),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.46,
            (255, 255, 255),
            1,
            cv2.LINE_AA,
        )
        return canvas

    async def analyze_video(
        self,
        db: Session,
        *,
        video: Optional[UploadFile] = None,
        video_id: Optional[int] = None,
        confidence_threshold: float = 0.40,
        crowd_threshold: int = 10,
        aerial_boost: bool = False,
        actor: str = "Duty Operator",
    ) -> Dict[str, Any]:
        t0 = time.perf_counter()
        settings.ensure_directories()

        scan_id = f"CROWD-{uuid.uuid4().hex[:8].upper()}"
        scan_dir = resolve_safe_path(settings.crowd_scans_path, scan_id)
        scan_dir.mkdir(parents=True, exist_ok=True)

        source_video_name: str
        source_video_url: str
        if video is not None and video.filename:
            v_name = video.filename
            if not validate_video_extension(v_name):
                allowed = ", ".join(sorted(ALLOWED_VIDEO_EXTENSIONS))
                raise HTTPException(
                    status_code=400,
                    detail=f"Unsupported video format. Allowed extensions: {allowed}",
                )
            if not validate_video_content_type(video.content_type):
                raise HTTPException(
                    status_code=400,
                    detail=f"Unsupported video content type '{video.content_type}'.",
                )
            ext = Path(v_name).suffix.lower() or ".mp4"
            local_name = f"source_video{ext}"
            video_path = scan_dir / local_name
            total_bytes = 0
            with video_path.open("wb") as out_f:
                while chunk := await video.read(1024 * 1024):
                    total_bytes += len(chunk)
                    if total_bytes > settings.max_upload_bytes:
                        raise HTTPException(
                            status_code=413,
                            detail=f"Video exceeds limit of {settings.max_upload_mb} MB.",
                        )
                    out_f.write(chunk)
            if total_bytes == 0:
                raise HTTPException(status_code=400, detail="Uploaded video file is empty.")
            source_video_name = v_name
            source_video_url = self._artifact_url(scan_id, local_name)
        elif video_id is not None:
            video_path = resolve_original_video_path(db, video_id)
            source_video_name = video_path.name
            source_video_url = f"/api/videos/{video_id}/original"
        else:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Upload a video file or select an existing video_id to analyze.",
            )

        payload = await run_in_threadpool(
            self._run_exact_crowd_count,
            video_path=video_path,
            scan_id=scan_id,
            scan_dir=scan_dir,
            confidence_threshold=confidence_threshold,
            crowd_threshold=crowd_threshold,
            aerial_boost=aerial_boost,
        )

        elapsed_sec = round(time.perf_counter() - t0, 2)
        record_audit_log(
            db,
            actor=actor,
            action="CROWD_VIDEO_ANALYZED",
            resource_type="crowd_scan",
            resource_id=scan_id,
            details=(
                f"Analyzed '{source_video_name}': {payload['exact_unique_people']} unique people tracked, "
                f"peak {payload['peak_people_in_frame']} in frame ({payload['frames_analyzed']} frames scanned)."
            ),
        )
        logger.info(
            "Crowd analysis %s finished in %.2fs: unique=%d peak=%d frames=%d",
            scan_id,
            elapsed_sec,
            payload["exact_unique_people"],
            payload["peak_people_in_frame"],
            payload["frames_analyzed"],
        )

        return {
            **payload,
            "scan_id": scan_id,
            "status": "completed",
            "source_video_name": source_video_name,
            "source_video_url": source_video_url,
            "processing_time_sec": elapsed_sec,
            "confidence_threshold": round(float(confidence_threshold), 3),
            "crowd_threshold": int(crowd_threshold),
            "aerial_boost": bool(aerial_boost),
            "counting_method": f"{yolo_detector.get_status()['model_name']} + ByteTrack continuous multi-frame ID tracking",
        }

    def _run_exact_crowd_count(
        self,
        *,
        video_path: Path,
        scan_id: str,
        scan_dir: Path,
        confidence_threshold: float,
        crowd_threshold: int,
        aerial_boost: bool,
    ) -> Dict[str, Any]:
        cap = cv2.VideoCapture(str(video_path))
        if not cap.isOpened():
            raise HTTPException(status_code=422, detail="Unable to open video stream with OpenCV.")

        writer: Optional[cv2.VideoWriter] = None
        tracker: Optional[ByteTrackService] = None

        try:
            fps = float(cap.get(cv2.CAP_PROP_FPS) or 25.0)
            if fps <= 0 or np.isnan(fps):
                fps = 25.0
            total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
            orig_w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 640)
            orig_h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 480)

            # Cap working width at 960 (keeping even dims) for fast crisp CPU inference & VideoWriter
            if orig_w > 960:
                scale = 960.0 / float(orig_w)
                proc_w = 960
                proc_h = max(2, int(round(orig_h * scale)) // 2 * 2)
            else:
                proc_w = max(2, orig_w // 2 * 2)
                proc_h = max(2, orig_h // 2 * 2)

            # Read Frame 0 first to auto-detect whether scene needs multi-orientation aerial zoom tiles
            ok0, raw0 = cap.read()
            if not ok0 or raw0 is None or raw0.size == 0:
                raise HTTPException(
                    status_code=422,
                    detail="Uploaded video contained no readable frames for crowd analysis.",
                )

            frame0 = (
                cv2.resize(raw0, (proc_w, proc_h), interpolation=cv2.INTER_AREA)
                if (raw0.shape[1] != proc_w or raw0.shape[0] != proc_h)
                else raw0
            )
            first_raw_dets, aerial_engaged = yolo_detector.detect_crowd_and_vehicles_frame(
                frame0,
                conf_threshold=confidence_threshold,
                force_aerial_tiling=aerial_boost,
                auto_aerial_tiling=True,
            )

            if aerial_engaged:
                target_samples = 12 if yolo_detector.is_aerial_specialist else 10
                sample_step = max(1, total_frames // target_samples) if total_frames > 0 else max(1, int(round(fps)))
                max_analyzed = 14 if yolo_detector.is_aerial_specialist else 12
                track_low = 0.05
                track_high = 0.14
                new_track = 0.14
                match_thresh = 0.92
                track_buf = 12
            else:
                dense_step = max(1, int(round(fps / 4.0)))
                cap_step = max(1, total_frames // 24) if total_frames > 0 else dense_step
                sample_step = max(dense_step, cap_step)
                max_analyzed = 24
                track_low = 0.10
                track_high = max(0.20, float(confidence_threshold) * 0.7)
                new_track = max(0.22, float(confidence_threshold) * 0.8)
                match_thresh = 0.85
                track_buf = 30

            out_fps = round(max(15.0, min(60.0, fps)), 2) if fps > 0 else 25.0
            effective_analysis_fps = round(fps / sample_step, 2)

            annotated_name = f"crowd_annotated_{scan_id}.webm"
            annotated_abs = scan_dir / annotated_name
            writer = cv2.VideoWriter(
                str(annotated_abs), cv2.VideoWriter_fourcc(*"VP80"), out_fps, (proc_w, proc_h)
            )
            if not writer.isOpened():
                writer.release()
                annotated_name = f"crowd_annotated_{scan_id}.mp4"
                annotated_abs = scan_dir / annotated_name
                writer = cv2.VideoWriter(
                    str(annotated_abs), cv2.VideoWriter_fourcc(*"mp4v"), out_fps, (proc_w, proc_h)
                )

            tracker = ByteTrackService()
            tracker.initialize_session(
                track_high_thresh=track_high,
                track_low_thresh=track_low,
                new_track_thresh=new_track,
                track_buffer=track_buf,
                match_thresh=match_thresh,
            )
            crowd_analyzer = CrowdAnalyzer(crowd_threshold=crowd_threshold)

            track_records: Dict[int, Dict[str, Any]] = {}
            frame_records: List[Dict[str, Any]] = []

            best_peak_frame: Optional[np.ndarray] = None
            best_peak_dets: List[DetectionItem] = []
            best_peak_num = 0
            best_peak_ts = 0.0
            best_peak_count = -1
            best_peak_conf_sum = -1.0

            frame_idx = 0
            analyzed_count = 0
            fallback_tid_counter = 100000
            last_dets: List[DetectionItem] = []
            max_written_frames = 900  # up to 30s at 30fps for fast, smooth playback

            while frame_idx < max_written_frames:
                is_sample_frame = frame_idx == 0 or (
                    analyzed_count < max_analyzed and frame_idx % sample_step == 0
                )
                if frame_idx == 0:
                    frame = frame0
                    ts_sec = 0.0
                else:
                    ok, raw_frame = cap.read()
                    if not ok or raw_frame is None or raw_frame.size == 0:
                        break
                    frame = (
                        cv2.resize(raw_frame, (proc_w, proc_h), interpolation=cv2.INTER_AREA)
                        if (raw_frame.shape[1] != proc_w or raw_frame.shape[0] != proc_h)
                        else raw_frame
                    )
                    ts_sec = round(frame_idx / fps, 2)

                if not is_sample_frame:
                    if writer is not None and writer.isOpened():
                        unique_p_now = sum(1 for r in track_records.values() if r["object_class"] == "person")
                        unique_v_now = len(track_records) - unique_p_now
                        annotated_frame = self._draw_crowd_frame(
                            frame,
                            last_dets,
                            frame_number=frame_idx,
                            timestamp_sec=ts_sec,
                            unique_people_so_far=unique_p_now,
                            unique_vehicles_so_far=unique_v_now,
                        )
                        writer.write(annotated_frame)
                    frame_idx += 1
                    continue

                if frame_idx == 0:
                    raw_dets = first_raw_dets
                else:
                    raw_dets, _ = yolo_detector.detect_crowd_and_vehicles_frame(
                        frame,
                        conf_threshold=confidence_threshold,
                        force_aerial_tiling=aerial_engaged,
                        auto_aerial_tiling=aerial_engaged,
                    )

                dets = tracker.track_detections(frame, raw_dets)
                if raw_dets:
                    # Keep every detected person/vehicle even if ByteTrack hasn't confirmed its track yet
                    merged_dets = list(dets)
                    for rd in raw_dets:
                        rx1, ry1, rx2, ry2 = rd.bbox
                        r_area = max(1.0, (rx2 - rx1) * (ry2 - ry1))
                        covered = False
                        for td in dets:
                            if td.object_class != rd.object_class:
                                continue
                            tx1, ty1, tx2, ty2 = td.bbox
                            ix1, iy1 = max(rx1, tx1), max(ry1, ty1)
                            ix2, iy2 = min(rx2, tx2), min(ry2, ty2)
                            if ix2 > ix1 and iy2 > iy1:
                                inter = (ix2 - ix1) * (iy2 - iy1)
                                t_area = max(1.0, (tx2 - tx1) * (ty2 - ty1))
                                iou = inter / max(1.0, r_area + t_area - inter)
                                if iou >= 0.35 or inter / min(r_area, t_area) >= 0.55:
                                    covered = True
                                    break
                        if not covered:
                            merged_dets.append(rd)
                    dets = merged_dets
                last_dets = list(dets)

                person_dets = [d for d in dets if d.object_class == "person"]
                vehicle_dets = [d for d in dets if d.object_class != "person"]

                frame_person_tids: List[int] = []
                frame_vehicle_tids: List[int] = []
                for d in dets:
                    tid = d.tracking_id
                    if tid is None:
                        fallback_tid_counter += 1
                        tid = fallback_tid_counter
                        d.tracking_id = tid
                    if d.object_class == "person":
                        frame_person_tids.append(tid)
                    else:
                        frame_vehicle_tids.append(tid)

                    rec = track_records.get(tid)
                    if rec is None:
                        rec = {
                            "tracking_id": tid,
                            "object_class": d.object_class,
                            "first_seen_sec": ts_sec,
                            "last_seen_sec": ts_sec,
                            "frames_seen": 0,
                            "conf_sum": 0.0,
                            "max_confidence": 0.0,
                            "best_crop": None,
                        }
                        track_records[tid] = rec
                    rec["last_seen_sec"] = ts_sec
                    rec["frames_seen"] += 1
                    rec["conf_sum"] += float(d.confidence)
                    if float(d.confidence) >= rec["max_confidence"]:
                        rec["max_confidence"] = float(d.confidence)
                        bx1, by1, bx2, by2 = [int(round(v)) for v in d.bbox]
                        bx1 = max(0, bx1 - 6)
                        by1 = max(0, by1 - 6)
                        bx2 = min(proc_w, bx2 + 6)
                        by2 = min(proc_h, by2 + 6)
                        if bx2 > bx1 + 4 and by2 > by1 + 4:
                            rec["best_crop"] = frame[by1:by2, bx1:bx2].copy()

                analyzed_count += 1
                crowd_analyzer.evaluate_frame(
                    person_dets,
                    frame_width=proc_w,
                    frame_height=proc_h,
                    timestamp_sec=ts_sec,
                )

                frame_records.append(
                    {
                        "frame": frame_idx,
                        "timestamp_sec": ts_sec,
                        "person_tids": frame_person_tids,
                        "vehicle_tids": frame_vehicle_tids,
                        "vehicle_count": len(vehicle_dets),
                    }
                )

                conf_sum = sum(d.confidence for d in person_dets)
                if len(person_dets) > best_peak_count or (
                    len(person_dets) == best_peak_count and conf_sum > best_peak_conf_sum
                ):
                    best_peak_count = len(person_dets)
                    best_peak_conf_sum = conf_sum
                    best_peak_frame = frame.copy()
                    best_peak_dets = list(dets)
                    best_peak_num = frame_idx
                    best_peak_ts = ts_sec

                if writer is not None and writer.isOpened():
                    unique_p_now = sum(1 for r in track_records.values() if r["object_class"] == "person")
                    unique_v_now = len(track_records) - unique_p_now
                    annotated_frame = self._draw_crowd_frame(
                        frame,
                        dets,
                        frame_number=frame_idx,
                        timestamp_sec=ts_sec,
                        unique_people_so_far=unique_p_now,
                        unique_vehicles_so_far=unique_v_now,
                    )
                    writer.write(annotated_frame)

                frame_idx += 1

            if analyzed_count == 0:
                raise HTTPException(
                    status_code=422,
                    detail="Uploaded video contained no readable frames for crowd analysis.",
                )

            # In sparse aerial mode (1 frame per ~1s) every confirmed frame detection is valid;
            # in high-FPS normal mode filter ultra-weak 1-frame flickers.
            min_single_conf = 0.15 if aerial_engaged else max(0.45, float(confidence_threshold))
            confirmed_ids = {
                tid
                for tid, rec in track_records.items()
                if aerial_engaged
                or analyzed_count < 4
                or rec["frames_seen"] >= 2
                or rec["max_confidence"] >= min_single_conf
            }
            if not confirmed_ids and track_records:
                confirmed_ids = set(track_records.keys())

            confirmed_person_ids = {
                tid for tid in confirmed_ids if track_records[tid]["object_class"] == "person"
            }
            confirmed_vehicle_ids = {
                tid for tid in confirmed_ids if track_records[tid]["object_class"] != "person"
            }
            vehicles_by_class: Dict[str, int] = {}
            for tid in confirmed_vehicle_ids:
                cls_n = track_records[tid]["object_class"]
                vehicles_by_class[cls_n] = vehicles_by_class.get(cls_n, 0) + 1

            timeline: List[Dict[str, Any]] = []
            for fr in frame_records:
                p_cnt = sum(1 for tid in fr["person_tids"] if tid in confirmed_person_ids)
                v_cnt = sum(1 for tid in fr["vehicle_tids"] if tid in confirmed_vehicle_ids)
                timeline.append(
                    {
                        "frame": fr["frame"],
                        "timestamp_sec": fr["timestamp_sec"],
                        "person_count": p_cnt,
                        "vehicle_count": v_cnt,
                        "exceeded": p_cnt if p_cnt >= crowd_threshold else 0,
                    }
                )

            counts = [pt["person_count"] for pt in timeline]
            veh_counts = [pt["vehicle_count"] for pt in timeline]
            peak_people = max(counts, default=0)
            min_people = min(counts, default=0)
            avg_people = round(sum(counts) / len(counts), 2) if counts else 0.0
            peak_vehicles = max(veh_counts, default=0)
            total_det = sum(counts)
            exceeded_frames = [pt for pt in timeline if pt["person_count"] >= crowd_threshold]

            # Save peak frame snapshot with crisp person & vehicle boxes
            peak_frame_url: Optional[str] = None
            if best_peak_frame is not None:
                filtered_peak_dets = [d for d in best_peak_dets if d.tracking_id in confirmed_ids]
                peak_canvas = self._draw_crowd_frame(
                    best_peak_frame,
                    filtered_peak_dets,
                    frame_number=best_peak_num,
                    timestamp_sec=best_peak_ts,
                    unique_people_so_far=len(confirmed_person_ids),
                    unique_vehicles_so_far=len(confirmed_vehicle_ids),
                )
                peak_name = f"peak_frame_{scan_id}.jpg"
                cv2.imwrite(str(scan_dir / peak_name), peak_canvas)
                peak_frame_url = self._artifact_url(scan_id, peak_name)

            # Build verified roster of tracked people & vehicles (highest frames/confidence first)
            sorted_people = sorted(
                (track_records[tid] for tid in confirmed_person_ids),
                key=lambda r: (-r["frames_seen"], -r["max_confidence"], r["tracking_id"]),
            )
            sorted_vehicles = sorted(
                (track_records[tid] for tid in confirmed_vehicle_ids),
                key=lambda r: (-r["frames_seen"], -r["max_confidence"], r["tracking_id"]),
            )
            people_roster: List[Dict[str, Any]] = []
            for idx, rec in enumerate((sorted_vehicles + sorted_people)[:90], start=1):
                crop_url: Optional[str] = None
                if rec["best_crop"] is not None:
                    crop_name = f"obj_{rec['tracking_id']}.jpg"
                    cv2.imwrite(str(scan_dir / crop_name), rec["best_crop"])
                    crop_url = self._artifact_url(scan_id, crop_name)
                people_roster.append(
                    {
                        "person_number": idx,
                        "object_class": rec["object_class"],
                        "tracking_id": rec["tracking_id"],
                        "first_seen_sec": rec["first_seen_sec"],
                        "last_seen_sec": rec["last_seen_sec"],
                        "frames_seen": rec["frames_seen"],
                        "max_confidence": round(rec["max_confidence"], 3),
                        "avg_confidence": round(rec["conf_sum"] / max(1, rec["frames_seen"]), 3),
                        "crop_url": crop_url,
                    }
                )

            if writer is not None:
                writer.release()
                writer = None

            actual_total_frames = total_frames if total_frames > 0 else frame_idx
            duration_sec = round(actual_total_frames / fps, 2) if fps > 0 else 0.0
            annotated_video_url = (
                self._artifact_url(scan_id, annotated_name)
                if (scan_dir / annotated_name).exists() and (scan_dir / annotated_name).stat().st_size > 0
                else None
            )

            return {
                "exact_unique_people": len(confirmed_person_ids),
                "peak_people_in_frame": peak_people,
                "min_people_in_frame": min_people,
                "avg_people_per_frame": avg_people,
                "exact_unique_vehicles": len(confirmed_vehicle_ids),
                "peak_vehicles_in_frame": peak_vehicles,
                "vehicles_by_class": vehicles_by_class,
                "aerial_mode_used": aerial_engaged,
                "total_person_detections": total_det,
                "peak_frame_number": best_peak_num,
                "peak_timestamp_sec": best_peak_ts,
                "peak_frame_url": peak_frame_url,
                "annotated_video_url": annotated_video_url,
                "resolution": f"{proc_w}x{proc_h}",
                "video_duration_sec": duration_sec,
                "total_frames_in_video": actual_total_frames,
                "frames_analyzed": analyzed_count,
                "effective_analysis_fps": effective_analysis_fps,
                "threshold_exceeded_frames": len(exceeded_frames),
                "max_threshold_excess": max((pt["person_count"] - crowd_threshold for pt in exceeded_frames), default=0),
                "timeline": timeline,
                "people_roster": people_roster,
                "heatmap": crowd_analyzer.build_heatmap_summary(),
            }
        except ModelLoadError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        finally:
            cap.release()
            if writer is not None:
                writer.release()
            if tracker is not None:
                tracker.release()


crowd_video_service = CrowdVideoAnalysisService()
