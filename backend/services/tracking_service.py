from collections import defaultdict
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Set, Tuple
import numpy as np

from app.config import settings
from services.detection_service import (
    SUPPORTED_COCO_CLASSES,
    DetectionItem,
    ModelLoadError,
    yolo_detector,
)


@dataclass
class TrackTrajectory:
    tracking_id: int
    object_class: str
    first_frame: int
    last_frame: int
    first_seen_sec: float
    last_seen_sec: float
    points: List[Dict[str, float]] = field(default_factory=list)
    zones_entered: Set[str] = field(default_factory=set)


class TrackStateManager:
    """Maintains multi-frame object trajectories, unique IDs, and zone membership."""

    def __init__(self, max_trajectory_points: int = 200) -> None:
        self.trajectories: Dict[int, TrackTrajectory] = {}
        self.unique_ids_by_class: Dict[str, Set[int]] = defaultdict(set)
        self.max_trajectory_points = max_trajectory_points

    def update(
        self,
        detections: List[DetectionItem],
        *,
        frame_number: int,
        timestamp_sec: float,
    ) -> None:
        for det in detections:
            if det.tracking_id is None:
                continue
            tid = det.tracking_id
            self.unique_ids_by_class[det.object_class].add(tid)
            if tid not in self.trajectories:
                self.trajectories[tid] = TrackTrajectory(
                    tracking_id=tid,
                    object_class=det.object_class,
                    first_frame=frame_number,
                    last_frame=frame_number,
                    first_seen_sec=round(timestamp_sec, 3),
                    last_seen_sec=round(timestamp_sec, 3),
                )
            traj = self.trajectories[tid]
            traj.last_frame = frame_number
            traj.last_seen_sec = round(timestamp_sec, 3)
            if len(traj.points) < self.max_trajectory_points:
                traj.points.append(
                    {
                        "frame": frame_number,
                        "t": round(timestamp_sec, 3),
                        "cx": det.center[0],
                        "cy": det.center[1],
                    }
                )

    def mark_zone_entry(self, tracking_id: int, zone_code: str) -> None:
        if tracking_id in self.trajectories:
            self.trajectories[tracking_id].zones_entered.add(zone_code)

    def summary(self) -> Dict[str, Any]:
        unique_counts = {cls_name: len(ids) for cls_name, ids in self.unique_ids_by_class.items()}
        return {
            "total_unique_tracked_objects": sum(unique_counts.values()),
            "unique_by_class": unique_counts,
            "tracks": [
                {
                    "tracking_id": t.tracking_id,
                    "object_class": t.object_class,
                    "first_frame": t.first_frame,
                    "last_frame": t.last_frame,
                    "first_seen_sec": t.first_seen_sec,
                    "last_seen_sec": t.last_seen_sec,
                    "zones_entered": sorted(t.zones_entered),
                    "points": t.points,
                }
                for t in sorted(self.trajectories.values(), key=lambda x: x.tracking_id)
            ],
        }


class _DetectionsAdapter:
    """Minimal NumPy-backed adapter compatible with Ultralytics BYTETracker.update."""

    def __init__(self, xywh: np.ndarray, conf: np.ndarray, cls: np.ndarray) -> None:
        self.xywh = xywh
        self.conf = conf
        self.cls = cls

    def __len__(self) -> int:
        return len(self.conf)

    def __getitem__(self, idx: Any) -> "_DetectionsAdapter":
        return _DetectionsAdapter(self.xywh[idx], self.conf[idx], self.cls[idx])


class ByteTrackService:
    """Isolated per-job ByteTrack tracker fed by YOLO 11 Nano (including multi-tile aerial detections)."""

    def __init__(self, tracker_config: Optional[str] = None) -> None:
        self.tracker_config = tracker_config or settings.tracker_config
        self._tracker: Optional[Any] = None

    def initialize_session(
        self,
        *,
        track_high_thresh: float = 0.20,
        track_low_thresh: float = 0.05,
        new_track_thresh: float = 0.20,
        track_buffer: int = 30,
        match_thresh: float = 0.85,
    ) -> None:
        """Load shared YOLO weights and instantiate an isolated BYTETracker instance."""
        try:
            from ultralytics.trackers.byte_tracker import BYTETracker  # type: ignore
            from ultralytics.utils import IterableSimpleNamespace  # type: ignore

            yolo_detector.load_model()
            args = IterableSimpleNamespace(
                tracker_type="bytetrack",
                track_high_thresh=track_high_thresh,
                track_low_thresh=track_low_thresh,
                new_track_thresh=new_track_thresh,
                track_buffer=track_buffer,
                match_thresh=match_thresh,
                fuse_score=False,
            )
            self._tracker = BYTETracker(args)
        except ModelLoadError:
            raise
        except Exception as exc:
            raise ModelLoadError(f"Failed to initialize ByteTrack session: {exc}") from exc

    def track_frame(
        self,
        frame: np.ndarray,
        *,
        conf_threshold: float = 0.35,
        imgsz: int = 640,
        aerial_tiled_boost: bool = True,
        strict_conf: bool = False,
        classes: Optional[List[int]] = None,
        include_unconfirmed_persons: bool = False,
        hybrid_indoor_person_boost: bool = False,
    ) -> List[DetectionItem]:
        """Run YOLO adaptive detection + ByteTrack association preserving persistent IDs."""
        if self._tracker is None:
            self.initialize_session()

        raw_dets = yolo_detector.detect_frame(
            frame,
            conf_threshold=conf_threshold,
            imgsz=imgsz,
            aerial_tiled_boost=aerial_tiled_boost,
            strict_conf=strict_conf,
            classes=classes,
        )
        if hybrid_indoor_person_boost:
            person_so_far = sum(1 for d in raw_dets if d.object_class == "person")
            if person_so_far < 20:
                indoor_persons = yolo_detector.detect_indoor_coco_persons(
                    frame,
                    conf_threshold=conf_threshold,
                    imgsz=max(int(imgsz), 480),
                )
                if indoor_persons:
                    raw_dets = yolo_detector._nms_per_class_with_nesting(
                        raw_dets + indoor_persons,
                        iou_threshold=0.45,
                        nested_threshold=0.68,
                    )

        tracked = self.track_detections(frame, raw_dets)
        if include_unconfirmed_persons:
            tracked_persons = [d for d in tracked if d.object_class == "person"]
            for rd in raw_dets:
                if rd.object_class != "person":
                    continue
                rx1, ry1, rx2, ry2 = rd.bbox
                r_area = max(1.0, (rx2 - rx1) * (ry2 - ry1))
                covered = False
                for tp in tracked_persons:
                    tx1, ty1, tx2, ty2 = tp.bbox
                    ix1 = max(rx1, tx1)
                    iy1 = max(ry1, ty1)
                    ix2 = min(rx2, tx2)
                    iy2 = min(ry2, ty2)
                    if ix2 > ix1 and iy2 > iy1:
                        inter = (ix2 - ix1) * (iy2 - iy1)
                        t_area = max(1.0, (tx2 - tx1) * (ty2 - ty1))
                        iou = inter / max(1.0, r_area + t_area - inter)
                        if iou >= 0.35 or inter / min(r_area, t_area) >= 0.55:
                            covered = True
                            break
                if not covered:
                    tracked.append(rd)
        return tracked

    def track_detections(
        self,
        frame: np.ndarray,
        raw_dets: List[DetectionItem],
    ) -> List[DetectionItem]:
        """Run ByteTrack association on caller-provided detections."""
        if self._tracker is None:
            self.initialize_session()

        if not raw_dets:
            return []

        xywh = np.array(
            [
                [
                    (d.bbox[0] + d.bbox[2]) * 0.5,
                    (d.bbox[1] + d.bbox[3]) * 0.5,
                    max(1.0, d.bbox[2] - d.bbox[0]),
                    max(1.0, d.bbox[3] - d.bbox[1]),
                ]
                for d in raw_dets
            ],
            dtype=np.float32,
        )
        conf = np.array([d.confidence for d in raw_dets], dtype=np.float32)
        cls_arr = np.array([d.class_id for d in raw_dets], dtype=np.float32)

        tracked_rows = self._tracker.update(_DetectionsAdapter(xywh, conf, cls_arr), frame)  # type: ignore[union-attr]
        if tracked_rows is None or len(tracked_rows) == 0:
            return raw_dets

        tracked_items: List[DetectionItem] = []
        raw_class_names = {int(d.class_id): d.object_class for d in raw_dets}
        for row in tracked_rows:
            x1, y1, x2, y2, track_id, score, cls_id = row[:7]
            int_cls = int(cls_id)
            cls_name = raw_class_names.get(int_cls) or yolo_detector.class_name_for_id(int_cls)
            bx1, by1, bx2, by2 = round(float(x1), 2), round(float(y1), 2), round(float(x2), 2), round(float(y2), 2)
            tracked_items.append(
                DetectionItem(
                    object_class=cls_name,
                    class_id=int_cls,
                    confidence=round(float(score), 4),
                    bbox=[bx1, by1, bx2, by2],
                    center=[round((bx1 + bx2) / 2.0, 2), round((by1 + by2) / 2.0, 2)],
                    tracking_id=int(track_id),
                )
            )
        return tracked_items

    def release(self) -> None:
        """Release per-job tracker state cleanly."""
        self._tracker = None


def compute_proximity_guidance(
    bbox_xyxy: List[float],
    frame_width: int,
    frame_height: int,
) -> Dict[str, Any]:
    """Scale-normalized UAV proximity and yaw-centering telemetry (Section III-E of Herrera Ollachica et al., 2024)."""
    w = max(1, int(frame_width))
    h = max(1, int(frame_height))
    bw = max(1.0, float(bbox_xyxy[2]) - float(bbox_xyxy[0]))
    bh = max(1.0, float(bbox_xyxy[3]) - float(bbox_xyxy[1]))
    cx = (float(bbox_xyxy[0]) + float(bbox_xyxy[2])) * 0.5

    area_px = bw * bh
    scale_to_vga = (640.0 * 480.0) / float(w * h)
    area_vga = area_px * scale_to_vga

    if area_vga < 5000.0:
        zone = "too_far_approach"
    elif area_vga <= 29000.0:
        zone = "optimal_zone"
    else:
        zone = "too_close_back_up"

    rel_x = cx / float(w)
    if rel_x < 0.3125:
        yaw_guidance = "pan_left"
    elif rel_x > 0.625:
        yaw_guidance = "pan_right"
    else:
        yaw_guidance = "centered"

    return {
        "zone": zone,
        "area_px": round(area_px, 1),
        "area_vga_equiv": round(area_vga, 1),
        "yaw_guidance": yaw_guidance,
        "yaw_offset_norm": round((rel_x - 0.5) * 2.0, 3),
    }


@dataclass
class _SMRTTrackState:
    track_id: int
    last_bbox: List[float]
    scores: Dict[str, float] = field(default_factory=dict)
    hits: Dict[str, int] = field(default_factory=dict)
    meta: Dict[str, Dict[str, Any]] = field(default_factory=dict)
    ema_feature: Optional[np.ndarray] = None
    confirmed_target_id: Optional[str] = None
    mismatch_streak: int = 0
    missed_frames: int = 0
    frame_observations: int = 0


class SMRTTrackIdentityManager:
    """SMRT-v2 track-to-identity associator with reversible hysteresis lock.

    Extends SMRT (Herrera Ollachica et al., IEEE Access 2024) by associating faces with
    persistent ByteTrack person/face IDs using exponentially decayed quality-weighted votes,
    EMA embedding denoising across motion/lighting blur, and reversible mismatch overrides
    to prevent the outdoor premature false-locking failure reported in the original SMRT study.
    """

    def __init__(
        self,
        *,
        min_confirm_frames: int = 2,
        decay: float = 0.82,
        ema_alpha: float = 0.35,
        lock_margin: float = 0.35,
        override_streak: int = 3,
        max_missed_frames: int = 18,
    ) -> None:
        self.min_confirm_frames = max(1, int(min_confirm_frames))
        self.decay = float(decay)
        self.ema_alpha = float(ema_alpha)
        self.lock_margin = float(lock_margin)
        self.override_streak = max(2, int(override_streak))
        self.max_missed_frames = max(3, int(max_missed_frames))
        self._tracks: Dict[int, _SMRTTrackState] = {}
        self._next_fallback_id: int = 100000

    @staticmethod
    def _bbox_iou(a: List[float], b: List[float]) -> float:
        ix1 = max(a[0], b[0])
        iy1 = max(a[1], b[1])
        ix2 = min(a[2], b[2])
        iy2 = min(a[3], b[3])
        if ix2 <= ix1 or iy2 <= iy1:
            return 0.0
        inter = (ix2 - ix1) * (iy2 - iy1)
        area_a = max(1.0, (a[2] - a[0]) * (a[3] - a[1]))
        area_b = max(1.0, (b[2] - b[0]) * (b[3] - b[1]))
        return inter / max(1.0, area_a + area_b - inter)

    @staticmethod
    def _match_person_track_id(
        face_bbox: List[float],
        person_detections: List[DetectionItem],
    ) -> Optional[int]:
        fcx = (face_bbox[0] + face_bbox[2]) * 0.5
        fcy = (face_bbox[1] + face_bbox[3]) * 0.5
        best_tid: Optional[int] = None
        best_score = 0.0
        for det in person_detections:
            if det.object_class != "person" or det.tracking_id is None:
                continue
            px1, py1, px2, py2 = det.bbox
            pw = max(1.0, px2 - px1)
            ph = max(1.0, py2 - py1)
            if (px1 - pw * 0.12) <= fcx <= (px2 + pw * 0.12) and (py1 - ph * 0.10) <= fcy <= (py1 + ph * 0.60):
                dist_norm = abs(fcx - (px1 + px2) * 0.5) / pw
                score = max(0.01, 1.5 - dist_norm)
                if score > best_score:
                    best_score = score
                    best_tid = int(det.tracking_id)
        return best_tid

    def _match_or_create_track(
        self,
        face_bbox: List[float],
        person_detections: List[DetectionItem],
        used_track_ids: Set[int],
    ) -> Tuple[int, Optional[int]]:
        person_tid = self._match_person_track_id(face_bbox, person_detections)
        if person_tid is not None and person_tid not in used_track_ids:
            used_track_ids.add(person_tid)
            return person_tid, person_tid

        # Fallback IoU/center association across unlinked or face-only tracks
        best_tid: Optional[int] = None
        best_iou = 0.20
        for tid, st in self._tracks.items():
            if tid in used_track_ids or tid < 100000:
                continue
            iou = self._bbox_iou(face_bbox, st.last_bbox)
            if iou > best_iou:
                best_iou = iou
                best_tid = tid
        if best_tid is not None:
            used_track_ids.add(best_tid)
            return best_tid, None

        tid = self._next_fallback_id
        self._next_fallback_id += 1
        used_track_ids.add(tid)
        return tid, None

    @staticmethod
    def _l2_normalize(vec: np.ndarray) -> np.ndarray:
        flat = vec.astype(np.float32).reshape(-1)
        norm = float(np.linalg.norm(flat))
        return flat / norm if norm > 1e-8 else flat

    @staticmethod
    def _cosine_sim(a: np.ndarray, b: np.ndarray) -> float:
        va = SMRTTrackIdentityManager._l2_normalize(a)
        vb = SMRTTrackIdentityManager._l2_normalize(b)
        return float(np.dot(va, vb))

    def update(
        self,
        *,
        frame_w: int,
        frame_h: int,
        face_detections: List[Dict[str, Any]],
        person_detections: List[DetectionItem],
        similarity_threshold: float,
        watchlist: List[Dict[str, Any]],
    ) -> List[Dict[str, Any]]:
        """Update track identity memory and return stabilized, annotated face detections."""
        for st in self._tracks.values():
            st.missed_frames += 1

        watchlist_by_id = {str(w["target_id"]): w for w in watchlist}
        used_track_ids: Set[int] = set()
        results: List[Dict[str, Any]] = []

        for raw_fd in face_detections:
            fd = dict(raw_fd)
            feat = fd.pop("feature", None)
            bbox = [float(v) for v in fd["bbox"]]
            det_conf = float(fd.get("face_confidence", 0.0))
            area = max(1.0, (bbox[2] - bbox[0]) * (bbox[3] - bbox[1]))
            proximity = compute_proximity_guidance(bbox, frame_w, frame_h)

            tid, person_tid = self._match_or_create_track(bbox, person_detections, used_track_ids)
            state = self._tracks.get(tid)
            if state is None:
                state = _SMRTTrackState(track_id=tid, last_bbox=bbox)
                self._tracks[tid] = state
            else:
                state.last_bbox = bbox
                state.missed_frames = 0

            state.frame_observations += 1

            raw_matched = bool(fd.get("matched") and fd.get("target_id"))
            raw_tid = str(fd["target_id"]) if raw_matched else None
            raw_sim = float(fd.get("similarity", 0.0))
            best_cand_id = str(fd.get("best_candidate_id") or "") or raw_tid
            runner_up_sim = float(fd.get("runner_up_similarity", 0.0))

            # Confidence-gated EMA embedding update so blurred/occluded frames do not corrupt track memory
            feat_vec: Optional[np.ndarray] = None
            if feat is not None:
                feat_vec = self._l2_normalize(np.asarray(feat, dtype=np.float32))
                if state.ema_feature is None:
                    state.ema_feature = feat_vec.copy()
                else:
                    if raw_matched:
                        eff_alpha = self.ema_alpha
                    elif raw_sim < (similarity_threshold - 0.20):
                        eff_alpha = 0.22
                    else:
                        eff_alpha = min(0.08, self.ema_alpha * 0.25)
                    blended = (1.0 - eff_alpha) * state.ema_feature + eff_alpha * feat_vec
                    state.ema_feature = self._l2_normalize(blended)

            # Decay prior candidate weights; prune non-consecutive stale hits when unconfirmed
            step_decay = self.decay if (raw_matched or raw_sim >= (similarity_threshold - 0.15)) else (self.decay * 0.80)
            for key in list(state.scores.keys()):
                state.scores[key] *= step_decay
                if key != raw_tid and state.scores[key] < 0.45:
                    state.hits[key] = 0

            quality = (0.60 + 0.40 * min(1.0, det_conf)) * min(1.30, max(0.55, (area / 2500.0) ** 0.5))

            if raw_matched and raw_tid is not None:
                margin = max(0.0, raw_sim - runner_up_sim)
                vote_weight = quality * max(0.35, 1.0 + (raw_sim - similarity_threshold) * 2.5 + margin * 1.5)
                state.scores[raw_tid] = state.scores.get(raw_tid, 0.0) + vote_weight
                state.hits[raw_tid] = state.hits.get(raw_tid, 0) + 1
                state.meta[raw_tid] = {
                    "target_id": raw_tid,
                    "label": fd.get("target_label") or watchlist_by_id.get(raw_tid, {}).get("label"),
                    "preview_url": fd.get("preview_url") or watchlist_by_id.get(raw_tid, {}).get("preview_url"),
                }
                if state.confirmed_target_id == raw_tid:
                    state.mismatch_streak = 0
                elif state.confirmed_target_id is not None:
                    state.mismatch_streak += 1
            elif state.confirmed_target_id is not None:
                if best_cand_id != state.confirmed_target_id and raw_sim < (similarity_threshold - 0.12) and area >= 2200.0:
                    state.mismatch_streak += 1
                else:
                    state.mismatch_streak = max(0, state.mismatch_streak - 1)

            # Prune candidates no longer on the active watchlist
            for k in list(state.scores.keys()):
                if k not in watchlist_by_id:
                    state.scores.pop(k, None)
                    state.hits.pop(k, None)
                    state.meta.pop(k, None)
                    if state.confirmed_target_id == k:
                        state.confirmed_target_id = None

            ranked = sorted(state.scores.items(), key=lambda kv: kv[1], reverse=True)
            leader_id, leader_score = ranked[0] if ranked else (None, 0.0)
            runner_score = ranked[1][1] if len(ranked) > 1 else 0.0

            # Reversible hysteresis confirmation & outdoor false-lock override
            if state.confirmed_target_id is not None and state.mismatch_streak >= self.override_streak:
                old_confirmed = state.confirmed_target_id
                state.scores.pop(old_confirmed, None)
                state.hits.pop(old_confirmed, None)
                state.meta.pop(old_confirmed, None)
                if feat_vec is not None:
                    state.ema_feature = feat_vec.copy()
                ranked = sorted(state.scores.items(), key=lambda kv: kv[1], reverse=True)
                leader_id, leader_score = ranked[0] if ranked else (None, 0.0)
                runner_score = ranked[1][1] if len(ranked) > 1 else 0.0
                if leader_id and leader_id != old_confirmed and leader_score >= self.lock_margin:
                    state.confirmed_target_id = leader_id
                else:
                    state.confirmed_target_id = None
                state.mismatch_streak = 0

            if state.confirmed_target_id is None and leader_id is not None:
                if state.hits.get(leader_id, 0) >= self.min_confirm_frames and (leader_score - runner_score) >= self.lock_margin:
                    leader_entry = watchlist_by_id.get(leader_id)
                    confirm_ema_ok = True
                    if state.ema_feature is not None and leader_entry is not None and leader_entry.get("feature") is not None:
                        confirm_ema_ok = (
                            self._cosine_sim(state.ema_feature, np.asarray(leader_entry["feature"], dtype=np.float32))
                            >= (similarity_threshold - 0.03)
                        )
                    if confirm_ema_ok:
                        state.confirmed_target_id = leader_id
                        state.mismatch_streak = 0
            elif state.confirmed_target_id is not None and leader_id and leader_id != state.confirmed_target_id:
                conf_score = state.scores.get(state.confirmed_target_id, 0.0)
                if leader_score >= conf_score + self.lock_margin * 1.4 and state.hits.get(leader_id, 0) >= self.min_confirm_frames:
                    state.confirmed_target_id = leader_id
                    state.mismatch_streak = 0

            # Resolve final identity state for this frame
            smrt_status = "unlisted"
            out_matched = False
            out_tid: Optional[str] = None
            out_label: Optional[str] = None
            out_preview: Optional[str] = None
            out_sim = round(max(0.0, raw_sim), 4)

            if state.confirmed_target_id is not None and state.confirmed_target_id in watchlist_by_id:
                target_entry = watchlist_by_id[state.confirmed_target_id]
                ema_ok = True
                if not raw_matched and raw_sim < (similarity_threshold - 0.20) and area >= 1600.0:
                    ema_ok = False
                elif state.ema_feature is not None and target_entry.get("feature") is not None:
                    ema_sim = self._cosine_sim(state.ema_feature, np.asarray(target_entry["feature"], dtype=np.float32))
                    if ema_sim < (similarity_threshold - 0.04):
                        ema_ok = False
                    else:
                        out_sim = round(max(raw_sim, min(1.0, ema_sim)), 4)

                if ema_ok:
                    out_matched = True
                    out_tid = state.confirmed_target_id
                    out_label = str(target_entry["label"])
                    out_preview = target_entry.get("preview_url")
                    smrt_status = "confirmed" if (raw_matched and raw_tid == out_tid) else "bridged"
            elif raw_matched:
                smrt_status = "pending"

            fd["matched"] = out_matched
            fd["target_id"] = out_tid
            fd["target_label"] = out_label
            fd["preview_url"] = out_preview
            fd["similarity"] = out_sim
            fd["track_id"] = tid
            if person_tid is not None:
                fd["person_track_id"] = person_tid
            fd["smrt_status"] = smrt_status
            fd["smrt_votes"] = state.hits.get(out_tid or raw_tid or "", 0)
            fd["proximity"] = proximity
            results.append(fd)

        stale_ids = [tid for tid, st in self._tracks.items() if st.missed_frames > self.max_missed_frames]
        for tid in stale_ids:
            self._tracks.pop(tid, None)

        results.sort(key=lambda r: (1 if r["matched"] else 0, r["similarity"]), reverse=True)
        return results
