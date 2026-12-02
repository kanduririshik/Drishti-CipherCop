import threading
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np
from fastapi import HTTPException, UploadFile, status
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.orm import Session

from app.config import settings
from services.audit_service import record_audit_log
from services.tracking_service import compute_proximity_guidance
from services.video_service import resolve_original_video_path
from utils.file_utils import (
    ALLOWED_VIDEO_EXTENSIONS,
    resolve_safe_path,
    validate_video_content_type,
    validate_video_extension,
)
from utils.logger import logger

ALLOWED_IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}


class FaceScanService:
    """Thread-safe face detection (YuNet) & 128-D deep facial matching (SFace) service."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._infer_lock = threading.Lock()
        self._recognizer: Optional[Any] = None
        self._live_detector: Optional[Any] = None
        self._yunet_path: Optional[str] = None

    def _ensure_models(self) -> Tuple[str, Any]:
        yunet_path = settings.resolved_yunet_path
        sface_path = settings.resolved_sface_path
        if not yunet_path.exists() or not sface_path.exists():
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=(
                    "Face recognition ONNX models are not available on disk "
                    f"({yunet_path.name}, {sface_path.name})."
                ),
            )
        with self._lock:
            if self._recognizer is None:
                self._recognizer = cv2.FaceRecognizerSF.create(str(sface_path), "")
                self._yunet_path = str(yunet_path)
        return str(yunet_path), self._recognizer

    @staticmethod
    def _create_detector(yunet_path: str, width: int, height: int, score_threshold: float = 0.55) -> Any:
        return cv2.FaceDetectorYN.create(
            yunet_path,
            "",
            (width, height),
            score_threshold,
            0.3,
            5000,
        )

    @staticmethod
    def _crop_face(image: np.ndarray, bbox_xywh: List[float], pad_ratio: float = 0.22) -> np.ndarray:
        h, w = image.shape[:2]
        x, y, bw, bh = bbox_xywh
        pad_x = bw * pad_ratio
        pad_y = bh * pad_ratio
        x1 = max(0, int(round(x - pad_x)))
        y1 = max(0, int(round(y - pad_y)))
        x2 = min(w, int(round(x + bw + pad_x)))
        y2 = min(h, int(round(y + bh + pad_y)))
        crop = image[y1:y2, x1:x2]
        return crop if crop.size > 0 else image

    def _detect_faces_in_image(
        self,
        yunet_path: str,
        image: np.ndarray,
        *,
        score_threshold: float = 0.52,
        enable_tile_fallback: bool = False,
    ) -> np.ndarray:
        """Detect faces returning Nx15 YuNet matrix mapped cleanly to full-frame pixels."""
        h, w = image.shape[:2]

        # Scale up small photos cleanly so YuNet catches close/low-res portraits reliably
        scale = 1.0
        min_dim = min(h, w)
        max_dim = max(h, w)
        if min_dim < 320:
            scale = 320.0 / float(min_dim)
        elif max_dim > 1280:
            scale = 1280.0 / float(max_dim)

        if abs(scale - 1.0) > 1e-3:
            nw, nh = max(64, int(round(w * scale))), max(64, int(round(h * scale)))
            resized = cv2.resize(image, (nw, nh), interpolation=cv2.INTER_LINEAR)
        else:
            nw, nh = w, h
            resized = image

        detector = self._create_detector(yunet_path, nw, nh, score_threshold=score_threshold)
        _, raw = detector.detect(resized)
        rows: List[np.ndarray] = []

        if raw is not None and len(raw) > 0:
            mapped = raw.copy()
            if abs(scale - 1.0) > 1e-3:
                mapped[:, :14] = mapped[:, :14] / scale
            rows.append(mapped)

        # Run 2x2 overlapping tile scan when full-frame sees fewer than 2 faces so background faces are also scanned
        full_count = len(rows[0]) if rows else 0
        if enable_tile_fallback and full_count < 2 and w >= 480 and h >= 320:
            tile_rows: List[np.ndarray] = list(rows)
            pad_x = max(24, int(w * 0.06))
            pad_y = max(24, int(h * 0.06))
            for ry in range(2):
                for cx in range(2):
                    tx1 = max(0, (cx * w) // 2 - (pad_x if cx > 0 else 0))
                    tx2 = min(w, ((cx + 1) * w) // 2 + (pad_x if cx == 0 else 0))
                    ty1 = max(0, (ry * h) // 2 - (pad_y if ry > 0 else 0))
                    ty2 = min(h, ((ry + 1) * h) // 2 + (pad_y if ry == 0 else 0))
                    crop = image[ty1:ty2, tx1:tx2]
                    ch, cw = crop.shape[:2]
                    tdet = self._create_detector(yunet_path, cw, ch, score_threshold=0.50)
                    _, tr = tdet.detect(crop)
                    if tr is not None and len(tr) > 0:
                        tmap = tr.copy()
                        for idx in (0, 4, 6, 8, 10, 12):
                            tmap[:, idx] += tx1
                        for idx in (1, 5, 7, 9, 11, 13):
                            tmap[:, idx] += ty1
                        tile_rows.append(tmap)
            if tile_rows:
                combined = np.vstack(tile_rows)
                boxes = combined[:, :4].tolist()
                scores = combined[:, 14].tolist()
                keep = cv2.dnn.NMSBoxes(boxes, scores, score_threshold=0.45, nms_threshold=0.35)
                if len(keep) > 0:
                    flat = np.array(keep).flatten().tolist()
                    return combined[flat]
                return np.empty((0, 15), dtype=np.float32)

        if not rows:
            return np.empty((0, 15), dtype=np.float32)
        return np.vstack(rows)

    @staticmethod
    def _enhance_illumination_bgr(image: np.ndarray) -> np.ndarray:
        """Normalize uneven outdoor shadows and backlight via LAB-L CLAHE without distorting hues."""
        if image is None or image.size == 0:
            return image
        lab = cv2.cvtColor(image, cv2.COLOR_BGR2LAB)
        l_ch, a_ch, b_ch = cv2.split(lab)
        clahe = cv2.createCLAHE(clipLimit=2.2, tileGridSize=(4, 4))
        l_eq = clahe.apply(l_ch)
        merged = cv2.merge((l_eq, a_ch, b_ch))
        return cv2.cvtColor(merged, cv2.COLOR_LAB2BGR)

    @staticmethod
    def _fuse_features(feat_a: np.ndarray, feat_b: np.ndarray) -> np.ndarray:
        blended = (0.55 * feat_a.astype(np.float32) + 0.45 * feat_b.astype(np.float32)).reshape(1, -1)
        norm = float(np.linalg.norm(blended))
        return (blended / norm) if norm > 1e-8 else feat_a

    def _extract_robust_face_feature(
        self,
        recognizer: Any,
        frame: np.ndarray,
        face_row: np.ndarray,
        target_features: List[np.ndarray],
        similarity_threshold: float,
    ) -> Tuple[np.ndarray, float, float, int]:
        """Extract SFace embedding with selective CLAHE illumination retry for borderline lighting."""
        aligned = recognizer.alignCrop(frame, face_row)
        raw_feat = recognizer.feature(aligned).copy()

        def _score_feature(feat_vec: np.ndarray) -> Tuple[float, float, int]:
            sims = [
                float(recognizer.match(tf, feat_vec, cv2.FaceRecognizerSF_FR_COSINE))
                for tf in target_features
            ]
            if not sims:
                return 0.0, 0.0, -1
            best_idx = int(np.argmax(sims))
            sorted_sims = sorted(sims, reverse=True)
            runner_up = sorted_sims[1] if len(sorted_sims) > 1 else 0.0
            return sims[best_idx], runner_up, best_idx

        best_sim, runner_up, best_idx = _score_feature(raw_feat)
        chosen_feat = raw_feat

        if target_features and (similarity_threshold - 0.09) <= best_sim < (similarity_threshold + 0.04):
            clahe_crop = self._enhance_illumination_bgr(aligned)
            clahe_feat = recognizer.feature(clahe_crop).copy()
            fused_feat = self._fuse_features(raw_feat, clahe_feat)
            fused_sim, fused_runner, fused_idx = _score_feature(fused_feat)
            if fused_sim > best_sim:
                chosen_feat = fused_feat
                best_sim, runner_up, best_idx = fused_sim, fused_runner, fused_idx

        return chosen_feat, best_sim, runner_up, best_idx

    def _detect_faces_in_person_rois(
        self,
        yunet_path: str,
        image: np.ndarray,
        existing_faces: np.ndarray,
        person_detections: List[Any],
        *,
        score_threshold: float = 0.56,
        max_rois: int = 6,
    ) -> np.ndarray:
        """Scan upper-body ROIs of tracked persons without a full-frame face detection."""
        if not person_detections:
            return existing_faces

        h, w = image.shape[:2]
        existing_centers: List[Tuple[float, float]] = []
        if existing_faces is not None and len(existing_faces) > 0:
            for row in existing_faces:
                existing_centers.append((float(row[0] + row[2] * 0.5), float(row[1] + row[3] * 0.5)))

        candidate_rois: List[Tuple[float, int, int, int, int]] = []
        for det in person_detections:
            obj_cls = getattr(det, "object_class", None) or (det.get("object_class") if isinstance(det, dict) else None)
            if obj_cls != "person":
                continue
            bbox = getattr(det, "bbox", None) if not isinstance(det, dict) else det.get("bbox")
            if not bbox or len(bbox) < 4:
                continue
            px1, py1, px2, py2 = [float(v) for v in bbox]
            pw = px2 - px1
            ph = py2 - py1
            if pw < 28.0 or ph < 48.0:
                continue
            rx1 = max(0, int(round(px1 - pw * 0.18)))
            rx2 = min(w, int(round(px2 + pw * 0.18)))
            ry1 = max(0, int(round(py1 - ph * 0.08)))
            ry2 = min(h, int(round(py1 + ph * 0.56)))
            if (rx2 - rx1) < 28 or (ry2 - ry1) < 28:
                continue
            already_covered = any(
                rx1 <= cx <= rx2 and ry1 <= cy <= ry2
                for cx, cy in existing_centers
            )
            if not already_covered:
                candidate_rois.append((pw * ph, rx1, ry1, rx2, ry2))

        if not candidate_rois:
            return existing_faces

        candidate_rois.sort(key=lambda item: item[0], reverse=True)
        roi_rows: List[np.ndarray] = []
        if existing_faces is not None and len(existing_faces) > 0:
            roi_rows.append(existing_faces)

        for _, rx1, ry1, rx2, ry2 in candidate_rois[:max_rois]:
            crop = image[ry1:ry2, rx1:rx2]
            ch, cw = crop.shape[:2]
            min_side = min(ch, cw)
            scale = 1.0
            if min_side < 192:
                scale = min(4.0, 192.0 / float(max(1, min_side)))
            elif max(ch, cw) > 480:
                scale = 480.0 / float(max(ch, cw))

            if abs(scale - 1.0) > 1e-3:
                nw, nh = max(32, int(round(cw * scale))), max(32, int(round(ch * scale)))
                roi_img = cv2.resize(crop, (nw, nh), interpolation=cv2.INTER_CUBIC if scale > 1.0 else cv2.INTER_AREA)
            else:
                nw, nh = cw, ch
                roi_img = crop

            det = self._create_detector(yunet_path, nw, nh, score_threshold=score_threshold)
            _, rfaces = det.detect(roi_img)
            if rfaces is None or len(rfaces) == 0:
                gray = cv2.cvtColor(roi_img, cv2.COLOR_BGR2GRAY)
                if float(gray.mean()) < 95.0 or float(gray.std()) < 38.0:
                    _, rfaces = det.detect(self._enhance_illumination_bgr(roi_img))

            if rfaces is not None and len(rfaces) > 0:
                mapped = rfaces.copy()
                if abs(scale - 1.0) > 1e-3:
                    mapped[:, :14] /= scale
                for idx in (0, 4, 6, 8, 10, 12):
                    mapped[:, idx] = np.clip(mapped[:, idx] + rx1, 0, w - 1)
                for idx in (1, 5, 7, 9, 11, 13):
                    mapped[:, idx] = np.clip(mapped[:, idx] + ry1, 0, h - 1)
                roi_rows.append(mapped)

        if not roi_rows:
            return np.empty((0, 15), dtype=np.float32)
        combined = np.vstack(roi_rows)
        if len(combined) <= 1:
            return combined
        keep = cv2.dnn.NMSBoxes(combined[:, :4].tolist(), combined[:, 14].tolist(), score_threshold=0.45, nms_threshold=0.38)
        if len(keep) == 0:
            return np.empty((0, 15), dtype=np.float32)
        return combined[np.array(keep).flatten().tolist()]

    def _detect_reference_photo_faces(self, yunet_path: str, photo_bgr: np.ndarray) -> np.ndarray:
        """Detect faces in target portrait image, adding CLAHE and border-padding fallbacks."""
        faces = self._detect_faces_in_image(yunet_path, photo_bgr, score_threshold=0.52)
        if len(faces) > 0:
            return faces
        faces = self._detect_faces_in_image(yunet_path, photo_bgr, score_threshold=0.38)
        if len(faces) > 0:
            return faces
        faces = self._detect_faces_in_image(
            yunet_path, self._enhance_illumination_bgr(photo_bgr), score_threshold=0.40
        )
        if len(faces) > 0:
            return faces

        h, w = photo_bgr.shape[:2]
        pad_y, pad_x = max(40, int(h * 0.28)), max(40, int(w * 0.28))
        padded = cv2.copyMakeBorder(
            photo_bgr, pad_y, pad_y, pad_x, pad_x, cv2.BORDER_REPLICATE
        )
        padded_faces = self._detect_faces_in_image(yunet_path, padded, score_threshold=0.42)
        if len(padded_faces) > 0:
            mapped = padded_faces.copy()
            for idx in (0, 4, 6, 8, 10, 12):
                mapped[:, idx] = np.clip(mapped[:, idx] - pad_x, 0, w - 1)
            for idx in (1, 5, 7, 9, 11, 13):
                mapped[:, idx] = np.clip(mapped[:, idx] - pad_y, 0, h - 1)
            return mapped
        return np.empty((0, 15), dtype=np.float32)

    def _artifact_url(self, scan_id: str, filename: str) -> str:
        return f"/api/face-scan/artifacts/{scan_id}/{filename}"

    async def analyze_photo_against_video(
        self,
        db: Session,
        *,
        photo: UploadFile,
        video: Optional[UploadFile] = None,
        video_id: Optional[int] = None,
        similarity_threshold: float = 0.363,
        max_frames: int = 24,
        actor: str = "Duty Operator",
    ) -> Dict[str, Any]:
        """Extract 128-D SFace embedding from target photo and scan video keyframes for matches."""
        t0 = time.perf_counter()
        settings.ensure_directories()

        photo_name = photo.filename or "target.jpg"
        photo_ext = Path(photo_name).suffix.lower()
        if photo_ext not in ALLOWED_IMAGE_EXTENSIONS:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Unsupported photo format '{photo_ext}'. Allowed: {', '.join(sorted(ALLOWED_IMAGE_EXTENSIONS))}",
            )

        photo_bytes = await photo.read()
        if not photo_bytes:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Uploaded photo is empty.")

        scan_id = f"FSCAN-{uuid.uuid4().hex[:8].upper()}"
        scan_dir = resolve_safe_path(settings.face_scans_path, scan_id)
        scan_dir.mkdir(parents=True, exist_ok=True)

        # Resolve target video source (either newly uploaded file or existing VideoJob)
        video_playback_url: str
        source_video_name: str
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
            local_video_filename = f"source_video{ext}"
            video_path = scan_dir / local_video_filename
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
            video_playback_url = self._artifact_url(scan_id, local_video_filename)
            source_video_name = v_name
        elif video_id is not None:
            video_path = resolve_original_video_path(db, video_id)
            video_playback_url = f"/api/videos/{video_id}/original"
            source_video_name = video_path.name
        else:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Provide either a video file or an existing video_id to scan.",
            )

        scan_payload = await run_in_threadpool(
            self._run_opencv_scan,
            photo_bytes=photo_bytes,
            video_path=video_path,
            scan_id=scan_id,
            scan_dir=scan_dir,
            similarity_threshold=similarity_threshold,
            max_frames=max_frames,
        )

        elapsed_sec = round(time.perf_counter() - t0, 2)
        record_audit_log(
            db,
            actor=actor,
            action="FACIAL_SCAN_COMPLETED",
            resource_type="face_scan",
            resource_id=scan_id,
            details=(
                f"Scanned {scan_payload['frames_scanned']} frames in '{source_video_name}' "
                f"({scan_payload['total_faces_detected']} faces detected, "
                f"{scan_payload['match_count']} match(es) >= {similarity_threshold:.3f})."
            ),
        )
        logger.info(
            "Face scan %s finished in %.2fs: scanned=%d faces=%d matches=%d best=%.3f",
            scan_id,
            elapsed_sec,
            scan_payload["frames_scanned"],
            scan_payload["total_faces_detected"],
            scan_payload["match_count"],
            scan_payload["best_similarity"],
        )

        return {
            **scan_payload,
            "scan_id": scan_id,
            "status": "completed",
            "similarity_threshold": round(similarity_threshold, 3),
            "target_preview_url": self._artifact_url(scan_id, "target_face.jpg"),
            "video_playback_url": video_playback_url,
            "source_video_name": source_video_name,
            "processing_time_sec": elapsed_sec,
            "model_name": "OpenCV YuNet (2023) + SFace 128-D Cosine Recognition",
        }

    def _run_opencv_scan(
        self,
        *,
        photo_bytes: bytes,
        video_path: Path,
        scan_id: str,
        scan_dir: Path,
        similarity_threshold: float,
        max_frames: int,
    ) -> Dict[str, Any]:
        """Run CPU-bound YuNet + SFace inference cleanly inside a worker thread."""
        yunet_path, recognizer = self._ensure_models()

        arr = np.frombuffer(photo_bytes, dtype=np.uint8)
        photo_bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if photo_bgr is None or photo_bgr.size == 0:
            raise HTTPException(status_code=422, detail="Unable to decode uploaded reference photo.")

        photo_faces = self._detect_reference_photo_faces(yunet_path, photo_bgr)
        if len(photo_faces) == 0:
            raise HTTPException(
                status_code=422,
                detail="No detectable face found in the uploaded reference photo. Upload a clearer front or three-quarter face photo.",
            )

        best_photo_face = max(
            photo_faces,
            key=lambda row: float(row[2] * row[3]) * float(row[14]),
        )
        aligned_target = recognizer.alignCrop(photo_bgr, best_photo_face)
        target_feature = recognizer.feature(aligned_target).copy()

        target_crop = self._crop_face(photo_bgr, best_photo_face[:4].tolist(), pad_ratio=0.28)
        cv2.imwrite(str(scan_dir / "target_face.jpg"), target_crop)

        cap = cv2.VideoCapture(str(video_path))
        if not cap.isOpened():
            raise HTTPException(status_code=422, detail="Unable to open video stream with OpenCV.")

        try:
            fps = float(cap.get(cv2.CAP_PROP_FPS) or 25.0)
            if fps <= 0:
                fps = 25.0
            total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
            duration_sec = round(total_frames / fps, 2) if total_frames > 0 else 0.0

            target_samples = max(6, min(60, int(max_frames)))
            if total_frames > 0:
                step = max(1, total_frames // target_samples)
                sample_indices = list(range(0, total_frames, step))[:target_samples]
            else:
                sample_indices = list(range(0, target_samples * 5, 5))

            frames_scanned = 0
            total_faces_detected = 0
            best_similarity = 0.0
            matches: List[Dict[str, Any]] = []
            gallery_faces: List[Dict[str, Any]] = []
            gallery_features: List[np.ndarray] = []

            for frame_idx in sample_indices:
                cap.set(cv2.CAP_PROP_POS_FRAMES, frame_idx)
                ok, frame = cap.read()
                if not ok or frame is None:
                    continue

                frames_scanned += 1
                ts_sec = round(frame_idx / fps, 2)
                faces = self._detect_faces_in_image(
                    yunet_path,
                    frame,
                    score_threshold=0.52,
                    enable_tile_fallback=True,
                )
                if len(faces) == 0:
                    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
                    if float(gray.mean()) < 90.0 or float(gray.std()) < 36.0:
                        faces = self._detect_faces_in_image(
                            yunet_path,
                            self._enhance_illumination_bgr(frame),
                            score_threshold=0.48,
                            enable_tile_fallback=True,
                        )
                if len(faces) == 0:
                    continue

                annotated = frame.copy()
                frame_has_match = False
                best_frame_match: Optional[Dict[str, Any]] = None

                for f_idx, f_row in enumerate(faces):
                    total_faces_detected += 1
                    face_feature, similarity, _, _ = self._extract_robust_face_feature(
                        recognizer,
                        frame,
                        f_row,
                        [target_feature],
                        similarity_threshold,
                    )
                    best_similarity = max(best_similarity, similarity)

                    bx, by, bw, bh = [float(v) for v in f_row[:4]]
                    det_conf = float(f_row[14])
                    is_match = similarity >= similarity_threshold

                    x1, y1 = max(0, int(round(bx))), max(0, int(round(by)))
                    x2, y2 = min(frame.shape[1], int(round(bx + bw))), min(frame.shape[0], int(round(by + bh)))
                    color = (34, 197, 94) if is_match else (235, 130, 50)
                    label = (
                        f"MATCH ({similarity:.2f})"
                        if is_match
                        else f"Face ({similarity:.2f})"
                    )
                    cv2.rectangle(annotated, (x1, y1), (x2, y2), color, 2)
                    (tw, th), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.5, 1)
                    cv2.rectangle(annotated, (x1, max(0, y1 - th - 8)), (x1 + tw + 8, y1), color, -1)
                    cv2.putText(
                        annotated,
                        label,
                        (x1 + 4, max(12, y1 - 4)),
                        cv2.FONT_HERSHEY_SIMPLEX,
                        0.5,
                        (255, 255, 255),
                        1,
                        cv2.LINE_AA,
                    )

                    is_duplicate_gallery = any(
                        float(recognizer.match(gf, face_feature, cv2.FaceRecognizerSF_FR_COSINE)) >= 0.62
                        for gf in gallery_features
                    )
                    if (not is_duplicate_gallery or is_match) and len(gallery_faces) < 16:
                        crop_filename = f"face_f{frame_idx}_{f_idx}.jpg"
                        crop_img = self._crop_face(frame, [bx, by, bw, bh], pad_ratio=0.25)
                        cv2.imwrite(str(scan_dir / crop_filename), crop_img)
                        if not is_duplicate_gallery:
                            gallery_features.append(face_feature)
                            gallery_faces.append(
                                {
                                    "frame_number": frame_idx,
                                    "timestamp_sec": ts_sec,
                                    "similarity": round(similarity, 4),
                                    "confidence": round(det_conf, 3),
                                    "is_match": is_match,
                                    "crop_url": self._artifact_url(scan_id, crop_filename),
                                }
                            )

                    if is_match:
                        frame_has_match = True
                        match_crop_name = f"match_crop_f{frame_idx}_{f_idx}.jpg"
                        if not (scan_dir / match_crop_name).exists():
                            cv2.imwrite(
                                str(scan_dir / match_crop_name),
                                self._crop_face(frame, [bx, by, bw, bh], pad_ratio=0.28),
                            )
                        candidate = {
                            "frame_number": frame_idx,
                            "timestamp_sec": ts_sec,
                            "similarity": round(similarity, 4),
                            "confidence": round(det_conf, 3),
                            "bbox": [round(bx, 1), round(by, 1), round(bx + bw, 1), round(by + bh, 1)],
                            "crop_url": self._artifact_url(scan_id, match_crop_name),
                        }
                        if best_frame_match is None or candidate["similarity"] > best_frame_match["similarity"]:
                            best_frame_match = candidate

                if frame_has_match and best_frame_match is not None:
                    ev_frame_name = f"match_frame_f{frame_idx}.jpg"
                    cv2.imwrite(str(scan_dir / ev_frame_name), annotated)
                    best_frame_match["annotated_frame_url"] = self._artifact_url(scan_id, ev_frame_name)
                    matches.append(best_frame_match)
        finally:
            cap.release()

        matches.sort(key=lambda m: m["similarity"], reverse=True)
        gallery_faces.sort(key=lambda g: g["similarity"], reverse=True)
        return {
            "person_found": len(matches) > 0,
            "match_count": len(matches),
            "best_similarity": round(best_similarity, 4),
            "target_face_count_in_photo": int(len(photo_faces)),
            "video_duration_sec": duration_sec,
            "frames_scanned": frames_scanned,
            "total_faces_detected": total_faces_detected,
            "matches": matches,
            "all_scanned_faces": gallery_faces,
        }

    def extract_reference_face(
        self, photo_bytes: bytes, *, filename: str = "target.jpg"
    ) -> Tuple[np.ndarray, np.ndarray, float]:
        """Extract 128-D SFace embedding and cropped portrait from a single watchlist photo."""
        if not photo_bytes:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Uploaded photo '{filename}' is empty.",
            )
        yunet_path, recognizer = self._ensure_models()
        arr = np.frombuffer(photo_bytes, dtype=np.uint8)
        photo_bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if photo_bgr is None or photo_bgr.size == 0:
            raise HTTPException(
                status_code=422,
                detail=f"Unable to decode uploaded photo '{filename}'.",
            )

        photo_faces = self._detect_reference_photo_faces(yunet_path, photo_bgr)
        if len(photo_faces) == 0:
            raise HTTPException(
                status_code=422,
                detail=(
                    f"No detectable face found in '{filename}'. "
                    "Upload a clearer front or three-quarter face photo."
                ),
            )

        best_face = max(
            photo_faces,
            key=lambda row: float(row[2] * row[3]) * float(row[14]),
        )
        with self._infer_lock:
            aligned = recognizer.alignCrop(photo_bgr, best_face)
            feature = recognizer.feature(aligned).copy()

        crop = self._crop_face(photo_bgr, best_face[:4].tolist(), pad_ratio=0.28)
        ch, cw = crop.shape[:2]
        if max(ch, cw) > 256:
            scale = 256.0 / float(max(ch, cw))
            crop = cv2.resize(
                crop,
                (max(32, int(round(cw * scale))), max(32, int(round(ch * scale)))),
                interpolation=cv2.INTER_AREA,
            )
        return feature, crop, float(best_face[14])

    def match_frame_against_watchlist(
        self,
        frame: np.ndarray,
        watchlist: List[Dict[str, Any]],
        *,
        similarity_threshold: float = 0.50,
        detect_unlisted: bool = True,
        person_detections: Optional[List[Any]] = None,
        include_features: bool = False,
    ) -> List[Dict[str, Any]]:
        """Detect live faces (full-frame + tracked person ROIs) and match against watchlist."""
        if frame is None or frame.size == 0:
            return []
        if not watchlist and not detect_unlisted:
            return []

        yunet_path, recognizer = self._ensure_models()
        h, w = frame.shape[:2]
        if w < 32 or h < 32:
            return []

        scale = 1.0
        max_dim = max(h, w)
        if max_dim > 960:
            scale = 960.0 / float(max_dim)
            nw, nh = max(64, int(round(w * scale))), max(64, int(round(h * scale)))
            detect_img = cv2.resize(frame, (nw, nh), interpolation=cv2.INTER_AREA)
        else:
            nw, nh = w, h
            detect_img = frame

        results: List[Dict[str, Any]] = []
        with self._infer_lock:
            if self._live_detector is None:
                self._live_detector = self._create_detector(
                    yunet_path, nw, nh, score_threshold=0.58
                )
            else:
                try:
                    self._live_detector.setInputSize((nw, nh))
                except Exception:
                    self._live_detector = self._create_detector(
                        yunet_path, nw, nh, score_threshold=0.58
                    )
            _, raw_faces = self._live_detector.detect(detect_img)
            if (raw_faces is None or len(raw_faces) == 0) and not person_detections:
                gray = cv2.cvtColor(detect_img, cv2.COLOR_BGR2GRAY)
                if float(gray.mean()) < 90.0 or float(gray.std()) < 36.0:
                    _, raw_faces = self._live_detector.detect(self._enhance_illumination_bgr(detect_img))

            if raw_faces is not None and len(raw_faces) > 0:
                mapped_faces = raw_faces.copy()
                if abs(scale - 1.0) > 1e-3:
                    mapped_faces[:, :14] = mapped_faces[:, :14] / scale
            else:
                mapped_faces = np.empty((0, 15), dtype=np.float32)

            if person_detections:
                mapped_faces = self._detect_faces_in_person_rois(
                    yunet_path,
                    frame,
                    mapped_faces,
                    person_detections,
                    score_threshold=0.55,
                )

            if len(mapped_faces) == 0:
                return []

            target_features = [t["feature"] for t in watchlist]
            max_l2_allowed = (2.0 * max(0.0, 1.0 - float(similarity_threshold))) ** 0.5 + 0.02

            for f_row in mapped_faces:
                bx, by, bw, bh = [float(v) for v in f_row[:4]]
                det_conf = float(f_row[14])
                if det_conf < 0.55 or bw < 24.0 or bh < 24.0:
                    continue

                face_feature, best_sim, runner_up_sim, best_idx = self._extract_robust_face_feature(
                    recognizer,
                    frame,
                    f_row,
                    target_features,
                    similarity_threshold,
                )

                best_target: Optional[Dict[str, Any]] = (
                    watchlist[best_idx] if (0 <= best_idx < len(watchlist)) else None
                )
                best_l2 = (
                    float(
                        recognizer.match(
                            best_target["feature"],
                            face_feature,
                            cv2.FaceRecognizerSF_FR_NORM_L2,
                        )
                    )
                    if best_target is not None
                    else 999.0
                )

                is_match = bool(
                    best_target is not None
                    and best_sim >= similarity_threshold
                    and best_l2 <= max_l2_allowed
                )
                bbox_xyxy = [
                    round(max(0.0, bx), 1),
                    round(max(0.0, by), 1),
                    round(min(float(w), bx + bw), 1),
                    round(min(float(h), by + bh), 1),
                ]
                item: Dict[str, Any] = {
                    "bbox": bbox_xyxy,
                    "face_confidence": round(det_conf, 3),
                    "matched": is_match,
                    "target_id": best_target["target_id"] if is_match and best_target else None,
                    "target_label": best_target["label"] if is_match and best_target else None,
                    "preview_url": best_target["preview_url"] if is_match and best_target else None,
                    "similarity": round(max(0.0, best_sim), 4) if watchlist else 0.0,
                    "best_candidate_id": best_target["target_id"] if best_target else None,
                    "runner_up_similarity": round(max(0.0, runner_up_sim), 4) if watchlist else 0.0,
                    "proximity": compute_proximity_guidance(bbox_xyxy, w, h),
                }
                if include_features:
                    item["feature"] = face_feature
                results.append(item)

        results.sort(key=lambda r: (1 if r["matched"] else 0, r["similarity"]), reverse=True)
        return results


face_scan_service = FaceScanService()
