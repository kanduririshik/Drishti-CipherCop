import uuid
from pathlib import Path
from typing import List, Optional, Tuple
import cv2
import numpy as np

from app.config import settings
from services.detection_service import DetectionItem
from utils.file_utils import resolve_safe_path


def save_evidence_frame(
    frame: np.ndarray,
    *,
    incident_code: str,
    detections: Optional[List[DetectionItem]] = None,
    zone_polygons: Optional[List[Tuple[str, List[Tuple[int, int]]]]] = None,
    banner_text: Optional[str] = None,
) -> str:
    """Annotate and persist a representative evidence snapshot inside backend/evidence/."""
    settings.ensure_directories()
    canvas = frame.copy()

    if zone_polygons:
        for label, pts in zone_polygons:
            if len(pts) >= 3:
                arr = np.array(pts, dtype=np.int32)
                cv2.polylines(canvas, [arr], isClosed=True, color=(45, 58, 200), thickness=2)
                cv2.putText(
                    canvas,
                    label,
                    (pts[0][0] + 4, max(20, pts[0][1] + 18)),
                    cv2.FONT_HERSHEY_SIMPLEX,
                    0.5,
                    (45, 58, 200),
                    1,
                    cv2.LINE_AA,
                )

    if detections:
        eh, ew = canvas.shape[:2]
        for det in detections:
            x1, y1, x2, y2 = [int(round(v)) for v in det.bbox]
            x1, y1 = max(0, x1), max(0, y1)
            x2, y2 = min(ew - 1, x2), min(eh - 1, y2)
            color = (235, 99, 37) if det.object_class == "person" else (0, 140, 255)
            cv2.rectangle(canvas, (x1, y1), (x2, y2), color, 2)

    if banner_text:
        cv2.rectangle(canvas, (0, 0), (canvas.shape[1], 28), (16, 36, 58), -1)
        cv2.putText(
            canvas,
            banner_text[:110],
            (10, 19),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.52,
            (255, 255, 255),
            1,
            cv2.LINE_AA,
        )

    filename = f"{incident_code}_{uuid.uuid4().hex[:8]}.jpg"
    dest = settings.evidence_path / filename
    cv2.imwrite(str(dest), canvas)
    return f"{settings.evidence_dir}/{filename}"


def resolve_evidence_file(evidence_path: str) -> Path:
    """Safely resolve an evidence file path inside backend/evidence/."""
    target = resolve_safe_path(settings.evidence_path, Path(evidence_path).name)
    if not target.exists() or not target.is_file():
        raise FileNotFoundError("Evidence snapshot not found on disk.")
    return target
