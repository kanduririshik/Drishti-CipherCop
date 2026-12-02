import os
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np

from app.config import settings
from utils.logger import logger

SUPPORTED_COCO_CLASSES: Dict[int, str] = {
    0: "person",
    1: "bicycle",
    2: "car",
    3: "motorcycle",
    5: "bus",
    7: "truck",
}

REVERSE_COCO_CLASSES: Dict[str, int] = {v: k for k, v in SUPPORTED_COCO_CLASSES.items()}

SUPPORTED_VISDRONE_CLASSES: Dict[int, str] = {
    0: "person",
    1: "bicycle",
    2: "motorcycle",
    3: "car",
    4: "truck",
    5: "bus",
}

CANONICAL_CLASS_ALIASES: Dict[str, str] = {
    "person": "person",
    "pedestrian": "person",
    "people": "person",
    "bicycle": "bicycle",
    "car": "car",
    "van": "car",
    "motorcycle": "motorcycle",
    "motorbike": "motorcycle",
    "bus": "bus",
    "truck": "truck",
}


class ModelLoadError(RuntimeError):
    """Raised explicitly when YOLO detection weights cannot be loaded."""


@dataclass
class DetectionItem:
    object_class: str
    class_id: int
    confidence: float
    bbox: List[float]  # [x1, y1, x2, y2]
    center: List[float]  # [cx, cy]
    tracking_id: Optional[int] = None


class YOLODetectorService:
    """Thread-safe wrapper around Ultralytics YOLO supporting VisDrone-6 and COCO-80 schemas."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._model: Optional[Any] = None
        self._indoor_person_model: Optional[Any] = None
        self._load_error: Optional[str] = None
        self._loaded_path: Optional[str] = None
        self._active_class_map: Dict[int, str] = dict(SUPPORTED_COCO_CLASSES)
        self._reverse_class_map: Dict[str, int] = dict(REVERSE_COCO_CLASSES)
        self._is_aerial_specialist: bool = False

    @property
    def is_aerial_specialist(self) -> bool:
        return self._is_aerial_specialist

    @property
    def active_class_map(self) -> Dict[int, str]:
        return dict(self._active_class_map)

    def class_name_for_id(self, class_id: int, fallback: str = "person") -> str:
        return self._active_class_map.get(int(class_id), SUPPORTED_COCO_CLASSES.get(int(class_id), fallback))

    def _sync_model_class_map(self, model: Any, weight_arg: str) -> None:
        """Infer class index -> canonical name mapping directly from loaded model metadata."""
        names_obj = getattr(model, "names", None)
        resolved_map: Dict[int, str] = {}
        total_names = 0
        if isinstance(names_obj, dict):
            total_names = len(names_obj)
            items = names_obj.items()
        elif isinstance(names_obj, (list, tuple)):
            total_names = len(names_obj)
            items = enumerate(names_obj)
        else:
            items = []

        for raw_idx, raw_name in items:
            norm = CANONICAL_CLASS_ALIASES.get(str(raw_name).strip().lower())
            if norm is not None:
                resolved_map[int(raw_idx)] = norm

        if resolved_map:
            self._active_class_map = resolved_map
            self._reverse_class_map = {name: idx for idx, name in resolved_map.items()}
            lower_w = weight_arg.lower()
            self._is_aerial_specialist = (
                total_names <= 12
                or "visdrone" in lower_w
                or "sentinel" in lower_w
            )
        else:
            self._active_class_map = dict(SUPPORTED_COCO_CLASSES)
            self._reverse_class_map = dict(REVERSE_COCO_CLASSES)
            self._is_aerial_specialist = False

    def _resolve_target_ids(self, classes: Optional[List[int]]) -> List[int]:
        if classes is None:
            return sorted(self._active_class_map.keys())
        if not self._is_aerial_specialist:
            return [int(c) for c in classes]
        mapped: List[int] = []
        raw_ints = [int(c) for c in classes]
        if set(raw_ints).issubset(self._active_class_map.keys()) and 7 not in raw_ints:
            return raw_ints
        for cid in raw_ints:
            coco_name = SUPPORTED_COCO_CLASSES.get(cid)
            if coco_name and coco_name in self._reverse_class_map:
                mapped.append(self._reverse_class_map[coco_name])
            elif cid in self._active_class_map:
                mapped.append(cid)
        return mapped or sorted(self._active_class_map.keys())

    def get_status(self) -> Dict[str, Any]:
        return {
            "model_name": Path(self._loaded_path or settings.yolo_model_path).name,
            "loaded": self._model is not None,
            "aerial_specialist": self._is_aerial_specialist,
            "load_error": self._load_error,
            "supported_classes": list(self._active_class_map.values()),
        }

    @staticmethod
    def resolve_safe_yolo_arg() -> str:
        """Return configured weight path cleanly, falling back to bundled nano weights if absent."""
        resolved = settings.resolved_yolo_path
        if resolved.exists():
            try:
                return os.path.relpath(resolved, Path.cwd())
            except ValueError:
                return str(resolved)
        if "sentinel_visdrone" in settings.yolo_model_path:
            fallback = Path(settings.resolved_yolo_path).parents[1] / "yolo11n.pt"
            if fallback.exists():
                try:
                    return os.path.relpath(fallback, Path.cwd())
                except ValueError:
                    return str(fallback)
        return settings.yolo_model_path

    def load_model(self) -> Any:
        """Load YOLO weights safely in a lock without fabricating results on failure."""
        with self._lock:
            if self._model is not None:
                return self._model
            try:
                from ultralytics import YOLO  # type: ignore

                model_arg = self.resolve_safe_yolo_arg()
                logger.info("Loading Ultralytics YOLO weights from %s", model_arg)
                model = YOLO(model_arg)
                self._sync_model_class_map(model, model_arg)
                self._model = model
                self._loaded_path = model_arg
                self._load_error = None
                logger.info(
                    "YOLO model loaded (%s, aerial_specialist=%s, classes=%s)",
                    Path(model_arg).name,
                    self._is_aerial_specialist,
                    self._active_class_map,
                )
                return self._model
            except Exception as exc:
                self._load_error = f"{type(exc).__name__}: {exc}"
                logger.error("Failed to load YOLO model: %s", self._load_error)
                raise ModelLoadError(
                    f"Unable to load YOLO weights ({settings.yolo_model_path}): {self._load_error}"
                ) from exc

    def detect_frame(
        self,
        frame: np.ndarray,
        *,
        conf_threshold: float = 0.35,
        imgsz: int = 640,
        aerial_tiled_boost: bool = True,
        strict_conf: bool = False,
        classes: Optional[List[int]] = None,
    ) -> List[DetectionItem]:
        """Run YOLO detection with VisDrone high-res specialist fast-path or COCO 2x3 tiling."""
        model = self.load_model()
        target_ids = self._resolve_target_ids(classes)
        effective_conf = conf_threshold if strict_conf else min(conf_threshold, 0.25)
        h, w = frame.shape[:2]

        infer_imgsz = max(int(imgsz), 960) if (self._is_aerial_specialist and aerial_tiled_boost) else int(imgsz)

        full_results = model.predict(
            source=frame,
            conf=effective_conf,
            classes=target_ids,
            imgsz=infer_imgsz,
            verbose=False,
        )
        detections = self._parse_results(full_results)

        should_tile = False
        if aerial_tiled_boost and w >= 320 and h >= 240:
            if not self._is_aerial_specialist:
                should_tile = len(detections) < 3
            elif len(detections) < 3 or (
                w >= 1200
                and h >= 700
                and sorted((d.bbox[3] - d.bbox[1]) for d in detections)[len(detections) // 2] < 18.0
            ):
                should_tile = True

        if should_tile:
            tile_conf = max(conf_threshold * 0.85, 0.22) if strict_conf else min(conf_threshold, 0.20)
            tiles: List[np.ndarray] = []
            offsets: List[Tuple[int, int]] = []
            rows, cols = (2, 2) if self._is_aerial_specialist else (2, 3)
            pad_x = max(12, int(w * 0.03))
            pad_y = max(12, int(h * 0.03))

            for r in range(rows):
                for c in range(cols):
                    x1 = max(0, (c * w) // cols - (pad_x if c > 0 else 0))
                    x2 = min(w, ((c + 1) * w) // cols + (pad_x if c < cols - 1 else 0))
                    y1 = max(0, (r * h) // rows - (pad_y if r > 0 else 0))
                    y2 = min(h, ((r + 1) * h) // rows + (pad_y if r < rows - 1 else 0))
                    tiles.append(frame[y1:y2, x1:x2])
                    offsets.append((x1, y1))

            tile_results = model.predict(
                source=tiles,
                conf=tile_conf,
                classes=target_ids,
                imgsz=640,
                verbose=False,
            )

            merged: List[DetectionItem] = list(detections)
            for res, (ox, oy) in zip(tile_results, offsets):
                for item in self._parse_results([res]):
                    bx1, by1, bx2, by2 = item.bbox
                    gx1 = round(bx1 + ox, 2)
                    gy1 = round(by1 + oy, 2)
                    gx2 = round(bx2 + ox, 2)
                    gy2 = round(by2 + oy, 2)
                    merged.append(
                        DetectionItem(
                            object_class=item.object_class,
                            class_id=item.class_id,
                            confidence=item.confidence,
                            bbox=[gx1, gy1, gx2, gy2],
                            center=[round((gx1 + gx2) / 2.0, 2), round((gy1 + gy2) / 2.0, 2)],
                            tracking_id=None,
                        )
                    )
            detections = self._nms_merge(merged, iou_threshold=0.45)

        if strict_conf:
            detections = [d for d in detections if d.confidence >= conf_threshold]
        return self._suppress_person_vehicle_conflicts(detections)

    def detect_indoor_coco_persons(
        self,
        frame: np.ndarray,
        *,
        conf_threshold: float = 0.25,
        imgsz: int = 384,
    ) -> List[DetectionItem]:
        """Run lightweight bundled COCO nano person detector to catch close-up indoor subjects."""
        if not self._is_aerial_specialist:
            return []
        nano_path = Path(settings.resolved_yolo_path).parents[1] / "yolo11n.pt"
        if not nano_path.exists():
            return []
        with self._lock:
            if self._indoor_person_model is None:
                from ultralytics import YOLO  # type: ignore

                try:
                    arg = os.path.relpath(nano_path, Path.cwd())
                except ValueError:
                    arg = str(nano_path)
                self._indoor_person_model = YOLO(arg)
            coco_model = self._indoor_person_model

        res = coco_model.predict(
            source=frame,
            conf=min(max(0.20, float(conf_threshold)), 0.30),
            classes=[0],
            imgsz=int(imgsz),
            verbose=False,
        )
        person_cls_id = self._reverse_class_map.get("person", 0)
        out: List[DetectionItem] = []
        if not res:
            return out
        boxes = getattr(res[0], "boxes", None)
        if boxes is None or len(boxes) == 0:
            return out
        for xyxy, conf in zip(boxes.xyxy.cpu().tolist(), boxes.conf.cpu().tolist()):
            x1, y1, x2, y2 = [round(float(v), 2) for v in xyxy]
            out.append(
                DetectionItem(
                    object_class="person",
                    class_id=person_cls_id,
                    confidence=round(float(conf), 4),
                    bbox=[x1, y1, x2, y2],
                    center=[round((x1 + x2) * 0.5, 2), round((y1 + y2) * 0.5, 2)],
                    tracking_id=None,
                )
            )
        return out

    @staticmethod
    def _nms_per_class_with_nesting(
        detections: List[DetectionItem],
        *,
        iou_threshold: float = 0.38,
        nested_threshold: float = 0.65,
    ) -> List[DetectionItem]:
        """Deduplicate overlapping or nested same-class boxes keeping highest confidence."""
        if len(detections) <= 1:
            return detections
        ordered = sorted(detections, key=lambda d: d.confidence, reverse=True)
        kept: List[DetectionItem] = []
        for cand in ordered:
            x1, y1, x2, y2 = cand.bbox
            area1 = max(1.0, (x2 - x1) * (y2 - y1))
            is_dup = False
            for ref in kept:
                if ref.object_class != cand.object_class:
                    continue
                rx1, ry1, rx2, ry2 = ref.bbox
                ix1 = max(x1, rx1)
                iy1 = max(y1, ry1)
                ix2 = min(x2, rx2)
                iy2 = min(y2, ry2)
                if ix2 > ix1 and iy2 > iy1:
                    inter = (ix2 - ix1) * (iy2 - iy1)
                    area2 = max(1.0, (rx2 - rx1) * (ry2 - ry1))
                    iou = inter / max(1.0, area1 + area2 - inter)
                    iom = inter / max(1.0, min(area1, area2))
                    if iou >= iou_threshold or iom >= nested_threshold:
                        is_dup = True
                        break
            if not is_dup:
                kept.append(cand)
        return kept

    def detect_crowd_and_vehicles_frame(
        self,
        frame: np.ndarray,
        *,
        conf_threshold: float = 0.25,
        force_aerial_tiling: bool = False,
        auto_aerial_tiling: bool = True,
    ) -> Tuple[List[DetectionItem], bool]:
        """Detect people and vehicles across normal and top-down aerial crowd scenes.

        Uses native 960px VisDrone specialist inference (+ fast 2x2 zoom tiles when needed),
        or multi-orientation (0, 90 CW, 90 CCW) zoomed 3x5 tiles when falling back to COCO weights.
        """
        model = self.load_model()
        h, w = frame.shape[:2]
        target_ids = self._resolve_target_ids(None)

        full_conf = min(max(0.18, float(conf_threshold)), 0.30)
        full_imgsz = 960
        full_res = model.predict(
            source=frame,
            conf=full_conf,
            classes=target_ids,
            imgsz=full_imgsz,
            verbose=False,
        )
        frame_area = max(1.0, float(w * h))
        full_dets = [
            d
            for d in self._parse_results(full_res)
            if (d.bbox[2] - d.bbox[0]) >= 4.0
            and (d.bbox[3] - d.bbox[1]) >= 6.0
            and (((d.bbox[2] - d.bbox[0]) * (d.bbox[3] - d.bbox[1])) <= 0.88 * frame_area or d.confidence >= 0.60)
        ]

        use_aerial = force_aerial_tiling
        if not use_aerial and auto_aerial_tiling and w >= 320 and h >= 240:
            if len(full_dets) < 4:
                use_aerial = True
            else:
                heights = sorted((d.bbox[3] - d.bbox[1]) for d in full_dets)
                median_h = heights[len(heights) // 2]
                if median_h < max(28.0, h * 0.10):
                    use_aerial = True

        if not use_aerial:
            merged_full = list(full_dets)
            if self._is_aerial_specialist and sum(1 for d in merged_full if d.object_class == "person") < 20:
                indoor_persons = self.detect_indoor_coco_persons(
                    frame,
                    conf_threshold=conf_threshold,
                    imgsz=640,
                )
                if indoor_persons:
                    merged_full.extend(indoor_persons)
            kept_full = self._nms_per_class_with_nesting(
                [
                    d
                    for d in merged_full
                    if (d.object_class == "person" and d.confidence >= min(conf_threshold, 0.24))
                    or (d.object_class != "person" and d.confidence >= max(0.45, float(conf_threshold)))
                ],
                iou_threshold=0.42,
                nested_threshold=0.68,
            )
            return self._suppress_person_vehicle_conflicts(kept_full), False

        person_conf = min(max(0.16, float(conf_threshold) * 0.65), 0.24)
        vehicle_conf = max(0.45, float(conf_threshold))
        base_tile_conf = min(person_conf, vehicle_conf)

        rows, cols = (2, 2) if self._is_aerial_specialist else (3, 5)
        pad_x = max(16, int(w * 0.05))
        pad_y = max(16, int(h * 0.05))
        tiles: List[np.ndarray] = []
        meta: List[Tuple[int, int, int, int, int]] = []

        for r in range(rows):
            for c in range(cols):
                tx1 = max(0, (c * w) // cols - (pad_x if c > 0 else 0))
                tx2 = min(w, ((c + 1) * w) // cols + (pad_x if c < cols - 1 else 0))
                ty1 = max(0, (r * h) // rows - (pad_y if r > 0 else 0))
                ty2 = min(h, ((r + 1) * h) // rows + (pad_y if r < rows - 1 else 0))
                crop = frame[ty1:ty2, tx1:tx2]
                ch, cw = crop.shape[:2]
                if cw < 24 or ch < 24:
                    continue
                tiles.append(crop)
                meta.append((tx1, ty1, cw, ch, 0))
                if not self._is_aerial_specialist:
                    tiles.append(cv2.rotate(crop, cv2.ROTATE_90_CLOCKWISE))
                    meta.append((tx1, ty1, cw, ch, 90))
                    tiles.append(cv2.rotate(crop, cv2.ROTATE_90_COUNTERCLOCKWISE))
                    meta.append((tx1, ty1, cw, ch, 270))

        merged: List[DetectionItem] = [
            d
            for d in full_dets
            if (d.object_class == "person" and d.confidence >= person_conf)
            or (d.object_class != "person" and d.confidence >= vehicle_conf)
        ]

        if tiles:
            tile_imgsz = 640 if self._is_aerial_specialist else 480
            tile_results = model.predict(
                source=tiles,
                conf=base_tile_conf,
                classes=target_ids,
                imgsz=tile_imgsz,
                verbose=False,
            )
            for res_item, (ox, oy, cw, ch, rot) in zip(tile_results, meta):
                for item in self._parse_results([res_item]):
                    if item.object_class == "person":
                        if item.confidence < person_conf:
                            continue
                    elif item.confidence < vehicle_conf:
                        continue

                    bx1, by1, bx2, by2 = item.bbox
                    if rot == 90:
                        bx1, by1, bx2, by2 = (
                            min(by1, by2),
                            min(ch - bx1, ch - bx2),
                            max(by1, by2),
                            max(ch - bx1, ch - bx2),
                        )
                    elif rot == 270:
                        bx1, by1, bx2, by2 = (
                            min(cw - by1, cw - by2),
                            min(bx1, bx2),
                            max(cw - by1, cw - by2),
                            max(bx1, bx2),
                        )

                    bw = bx2 - bx1
                    bh = by2 - by1
                    if bw <= 3 or bh <= 3 or bw > w * 0.48 or bh > h * 0.48:
                        continue

                    gx1 = round(max(0.0, min(float(w), bx1 + ox)), 2)
                    gy1 = round(max(0.0, min(float(h), by1 + oy)), 2)
                    gx2 = round(max(0.0, min(float(w), bx2 + ox)), 2)
                    gy2 = round(max(0.0, min(float(h), by2 + oy)), 2)
                    if gx2 <= gx1 or gy2 <= gy1:
                        continue
                    merged.append(
                        DetectionItem(
                            object_class=item.object_class,
                            class_id=item.class_id,
                            confidence=item.confidence,
                            bbox=[gx1, gy1, gx2, gy2],
                            center=[round((gx1 + gx2) * 0.5, 2), round((gy1 + gy2) * 0.5, 2)],
                            tracking_id=None,
                        )
                    )

        deduped = self._nms_per_class_with_nesting(
            merged, iou_threshold=0.38, nested_threshold=0.65
        )
        return self._suppress_person_vehicle_conflicts(deduped), True

    @staticmethod
    def _suppress_person_vehicle_conflicts(detections: List[DetectionItem]) -> List[DetectionItem]:
        """Prevent people from being misclassified as overlapping bicycles/motorcycles or low-conf vehicles."""
        persons = [d for d in detections if d.object_class == "person"]
        if not persons:
            return detections
        kept: List[DetectionItem] = []
        for d in detections:
            if d.object_class == "person":
                kept.append(d)
                continue
            bx1, by1, bx2, by2 = d.bbox
            bw = max(1.0, bx2 - bx1)
            bh = max(1.0, by2 - by1)
            b_area = bw * bh
            is_two_wheeler = d.object_class in {"bicycle", "motorcycle"}
            # Reject tall narrow human-shaped low-confidence vehicle guesses
            if bh > bw * 1.65 and bw < 28.0 and d.confidence < 0.62:
                continue
            overlaps_person = False
            for p in persons:
                px1, py1, px2, py2 = p.bbox
                ix1, iy1 = max(bx1, px1), max(by1, py1)
                ix2, iy2 = min(bx2, px2), min(by2, py2)
                if ix2 > ix1 and iy2 > iy1:
                    inter = (ix2 - ix1) * (iy2 - iy1)
                    p_area = max(1.0, (px2 - px1) * (py2 - py1))
                    iou = inter / max(1.0, b_area + p_area - inter)
                    iom = inter / max(1.0, min(b_area, p_area))
                    if is_two_wheeler and (iou >= 0.30 or iom >= 0.55):
                        if d.confidence < 0.62 or d.confidence <= p.confidence:
                            overlaps_person = True
                            break
                    elif d.confidence < 0.52 and iom >= 0.65:
                        overlaps_person = True
                        break
            if not overlaps_person:
                kept.append(d)
        return kept

    @classmethod
    def _nms_merge(cls, detections: List[DetectionItem], *, iou_threshold: float = 0.45) -> List[DetectionItem]:
        """Deduplicate overlapping multi-tile detections cleanly per class."""
        return cls._nms_per_class_with_nesting(
            detections, iou_threshold=iou_threshold, nested_threshold=0.75
        )

    def _parse_results(self, results: Any) -> List[DetectionItem]:
        detections: List[DetectionItem] = []
        if not results:
            return detections
        result = results[0]
        boxes = getattr(result, "boxes", None)
        if boxes is None or len(boxes) == 0:
            return detections

        xyxy_list = boxes.xyxy.cpu().tolist()
        conf_list = boxes.conf.cpu().tolist()
        cls_list = boxes.cls.cpu().tolist()
        id_list = (
            boxes.id.int().cpu().tolist()
            if getattr(boxes, "id", None) is not None
            else [None] * len(xyxy_list)
        )

        class_map = self._active_class_map or SUPPORTED_COCO_CLASSES
        for xyxy, conf, cls_id, track_id in zip(xyxy_list, conf_list, cls_list, id_list):
            int_cls = int(cls_id)
            if int_cls not in class_map:
                continue
            x1, y1, x2, y2 = [round(float(v), 2) for v in xyxy]
            cx = round((x1 + x2) / 2.0, 2)
            cy = round((y1 + y2) / 2.0, 2)
            detections.append(
                DetectionItem(
                    object_class=class_map[int_cls],
                    class_id=int_cls,
                    confidence=round(float(conf), 4),
                    bbox=[x1, y1, x2, y2],
                    center=[cx, cy],
                    tracking_id=int(track_id) if track_id is not None else None,
                )
            )
        return detections


yolo_detector = YOLODetectorService()
