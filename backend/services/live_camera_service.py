import json
import subprocess
import sys
import threading
import time
import urllib.request
import uuid
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple
from urllib.parse import urlparse

import cv2
import numpy as np
from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.config import settings
from database.session import SessionLocal
from models.camera import Camera
from models.incident import Incident
from models.zone import Zone
from services.alert_service import AlertEngine
from services.audit_service import record_audit_log
from services.crowd_service import CrowdAnalyzer
from services.detection_service import DetectionItem, ModelLoadError, yolo_detector
from services.face_scan_service import face_scan_service
from services.processing_service import _draw_annotations
from services.tracking_service import ByteTrackService, SMRTTrackIdentityManager
from services.zone_service import PolygonMonitor
from utils.file_utils import resolve_safe_path
from utils.logger import logger

VEHICLE_CLASSES = {"car", "bus", "truck", "motorcycle", "bicycle"}


def _draw_live_face_overlays(
    canvas: np.ndarray,
    face_detections: List[Dict[str, Any]],
    matched_labels: List[str],
) -> np.ndarray:
    """Overlay facial watchlist bounding boxes and critical alert banner onto live frame."""
    h, w = canvas.shape[:2]
    for fd in face_detections:
        x1, y1, x2, y2 = [int(round(v)) for v in fd["bbox"]]
        x1, y1 = max(0, x1), max(0, y1)
        x2, y2 = min(w - 1, x2), min(h - 1, y2)
        is_match = bool(fd.get("matched"))
        sim = float(fd.get("similarity") or 0.0)
        tid_prefix = f"#{fd['track_id']} " if fd.get("track_id") is not None else ""
        if is_match:
            color = (38, 38, 225)  # High-visibility red BGR
            smrt_tag = " [SMRT]" if fd.get("smrt_status") == "bridged" else ""
            label = f"{tid_prefix}ALERT: {fd.get('target_label') or 'Target'} ({int(round(sim * 100))}%){smrt_tag}"
            cv2.rectangle(canvas, (x1, y1), (x2, y2), color, 3)
        else:
            color = (210, 165, 30)  # Subtle cyan/gold BGR for non-matching face
            label = f"{tid_prefix}Unmatched ({int(round(sim * 100))}%)" if sim > 0 else f"{tid_prefix}Face"
            cv2.rectangle(canvas, (x1, y1), (x2, y2), color, 1)

        (tw, th), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.5, 1)
        tag_y1 = max(28, y1 - th - 8) if y1 >= th + 36 else min(h - th - 10, y1)
        tag_y2 = tag_y1 + th + 8
        cv2.rectangle(canvas, (x1, tag_y1), (min(w - 1, x1 + tw + 10), tag_y2), color, -1)
        cv2.putText(
            canvas,
            label,
            (x1 + 5, tag_y2 - 5),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.5,
            (255, 255, 255),
            1,
            cv2.LINE_AA,
        )

    if matched_labels:
        strip_text = f"WARNING: WATCHLIST MATCH DETECTED - {', '.join(matched_labels[:3])}"
        cv2.rectangle(canvas, (0, 28), (w, 54), (32, 32, 210), -1)
        cv2.putText(
            canvas,
            strip_text[:95],
            (10, 46),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.52,
            (255, 255, 255),
            1,
            cv2.LINE_AA,
        )
    return canvas


def _enumerate_windows_mf_devices() -> List[Dict[str, Any]]:
    """Enumerate Windows Media Foundation VideoCapture devices in exact CAP_MSMF index order."""
    if not sys.platform.startswith("win"):
        return []
    ps = (
        "Add-Type -AssemblyName System.Runtime.WindowsRuntime; "
        "$null = [Windows.Devices.Enumeration.DeviceInformation,Windows.Devices.Enumeration,ContentType=WindowsRuntime]; "
        "$null = [Windows.Devices.Enumeration.DeviceClass,Windows.Devices.Enumeration,ContentType=WindowsRuntime]; "
        "$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { "
        "$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]; "
        "Function Await($WinRtTask, $ResultType) { "
        "$asTask = $asTaskGeneric.MakeGenericMethod($ResultType); "
        "$netTask = $asTask.Invoke($null, @($WinRtTask)); "
        "$netTask.Wait(-1) | Out-Null; $netTask.Result }; "
        "$op = [Windows.Devices.Enumeration.DeviceInformation]::FindAllAsync([Windows.Devices.Enumeration.DeviceClass]::VideoCapture); "
        "$res = Await $op ([Windows.Devices.Enumeration.DeviceInformationCollection]); "
        "$i = 0; "
        "$res | ForEach-Object { [PSCustomObject]@{ index = $i++; name = $_.Name; enabled = $_.IsEnabled } } | ConvertTo-Json -Compress"
    )
    try:
        out = subprocess.check_output(
            ["powershell", "-NoProfile", "-Command", ps],
            text=True,
            timeout=6,
            stderr=subprocess.DEVNULL,
        ).strip()
        if not out:
            return []
        parsed = json.loads(out)
        items = parsed if isinstance(parsed, list) else [parsed]
        devices: List[Dict[str, Any]] = []
        for item in items:
            name = str(item.get("name") or f"Camera #{item.get('index', 0)}")
            idx = int(item.get("index", 0))
            devices.append(
                {
                    "index": idx,
                    "name": name,
                    "is_droidcam": "droidcam" in name.lower(),
                    "backend": "MSMF",
                    "enabled": bool(item.get("enabled", True)),
                }
            )
        return devices
    except Exception:
        return []


def discover_camera_devices(active_index: Optional[int] = None, active_name: Optional[str] = None) -> Dict[str, Any]:
    """Discover available camera devices without hardcoding index 0."""
    devices = _enumerate_windows_mf_devices()

    if not devices:
        # Generic fallback: probe indices 0..4 avoiding reopening the active index
        probed: List[Dict[str, Any]] = []
        backend = cv2.CAP_MSMF if sys.platform.startswith("win") else cv2.CAP_ANY
        backend_label = "MSMF" if sys.platform.startswith("win") else "AUTO"
        for idx in range(5):
            if active_index is not None and idx == active_index:
                probed.append(
                    {
                        "index": idx,
                        "name": active_name or f"Connected Camera #{idx}",
                        "is_droidcam": bool(active_name and "droidcam" in active_name.lower()),
                        "backend": backend_label,
                        "enabled": True,
                    }
                )
                continue
            cap = cv2.VideoCapture(idx, backend)
            if cap.isOpened():
                ret, _ = cap.read()
                if ret:
                    probed.append(
                        {
                            "index": idx,
                            "name": f"Camera Device #{idx}",
                            "is_droidcam": False,
                            "backend": backend_label,
                            "enabled": True,
                        }
                    )
            cap.release()
        devices = probed

    recommended = next((d["index"] for d in devices if d.get("is_droidcam")), None)
    if recommended is None and devices:
        recommended = devices[0]["index"]

    return {
        "devices": devices,
        "recommended_index": recommended,
        "droidcam_detected": any(d.get("is_droidcam") for d in devices),
    }


class _HttpMjpegCapture:
    """Zero-backlog HTTP MJPEG reader that always exposes only the freshest decoded frame."""

    def __init__(self, url: str, timeout: float = 5.0) -> None:
        self.url = url
        self._resp = urllib.request.urlopen(url, timeout=timeout)
        self._open = True
        self._lock = threading.Lock()
        self._cond = threading.Condition(self._lock)
        self._latest_frame: Optional[np.ndarray] = None
        self._frame_seq = 0
        self._last_delivered = 0
        self._reader_thread = threading.Thread(
            target=self._drain_loop,
            name="sentinel-mjpeg-drain",
            daemon=True,
        )
        self._reader_thread.start()

    def _drain_loop(self) -> None:
        buf = bytearray()
        try:
            while self._open and self._resp is not None:
                chunk = self._resp.read(32768)
                if not chunk:
                    break
                buf.extend(chunk)
                # Extract ALL complete JPEGs in buffer and decode ONLY the newest one
                latest_jpg: Optional[bytes] = None
                while True:
                    start = buf.find(b"\xff\xd8")
                    if start == -1:
                        if len(buf) > 262144:
                            del buf[:-64]
                        break
                    end = buf.find(b"\xff\xd9", start + 2)
                    if end == -1:
                        if start > 0:
                            del buf[:start]
                        break
                    latest_jpg = bytes(buf[start : end + 2])
                    del buf[: end + 2]

                if latest_jpg is not None:
                    frame = cv2.imdecode(
                        np.frombuffer(latest_jpg, dtype=np.uint8),
                        cv2.IMREAD_COLOR,
                    )
                    if frame is not None and frame.size > 0:
                        with self._cond:
                            self._latest_frame = frame
                            self._frame_seq += 1
                            self._cond.notify_all()
        except Exception:
            pass
        finally:
            with self._cond:
                self._open = False
                self._cond.notify_all()

    def isOpened(self) -> bool:
        return self._open

    def set(self, *_args: Any, **_kwargs: Any) -> bool:
        return True

    def read(self) -> Tuple[bool, Optional[np.ndarray]]:
        with self._cond:
            if not self._open and self._frame_seq == self._last_delivered:
                return False, None
            if self._frame_seq == self._last_delivered:
                self._cond.wait(timeout=3.0)
            if self._frame_seq == self._last_delivered or self._latest_frame is None:
                return False, None
            self._last_delivered = self._frame_seq
            return True, self._latest_frame

    def release(self) -> None:
        with self._cond:
            self._open = False
            self._cond.notify_all()
        if self._resp is not None:
            try:
                self._resp.close()
            except Exception:
                pass
            self._resp = None


def _mask_stream_label(raw: str) -> str:
    parsed = urlparse(raw if "://" in raw else f"http://{raw}")
    host = parsed.hostname or raw
    port = f":{parsed.port}" if parsed.port else ""
    return f"DroidCam Wi-Fi ({host}{port})"


def build_droidcam_candidate_urls(raw_input: str, port: int = 4747) -> Tuple[List[str], str]:
    """Validate and expand phone IP / stream URL into standard DroidCam stream endpoints."""
    cleaned = raw_input.strip()
    if not cleaned:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Provide the Android DroidCam IP address or stream URL.",
        )

    if "://" in cleaned:
        parsed = urlparse(cleaned)
        scheme = parsed.scheme.lower()
        if scheme not in {"http", "https", "rtsp"}:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Only http://, https://, or rtsp:// camera streams are permitted.",
            )
        if not parsed.hostname:
            raise HTTPException(status_code=400, detail="Invalid stream host in URL.")
        label = _mask_stream_label(cleaned)
        if scheme == "rtsp":
            return [cleaned], f"RTSP Feed ({parsed.hostname})"

        origin = f"{scheme}://{parsed.netloc}"
        candidates = [cleaned]
        if parsed.path in ("", "/"):
            candidates = [
                f"{origin}/video",
                f"{origin}/mjpegfeed?640x480",
                f"{origin}/mjpegfeed",
            ]
        else:
            for suffix in ("/video", "/mjpegfeed?640x480", "/mjpegfeed"):
                alt = f"{origin}{suffix}"
                if alt not in candidates:
                    candidates.append(alt)
        return candidates, label

    # Plain IP / host or host:port entered directly (e.g., 192.168.1.45 or 192.168.1.45:4747)
    parsed = urlparse(f"http://{cleaned}")
    if not parsed.hostname:
        raise HTTPException(status_code=400, detail="Invalid IP address format.")
    resolved_port = parsed.port or port
    if resolved_port < 1 or resolved_port > 65535:
        raise HTTPException(status_code=400, detail="Port must be between 1 and 65535.")
    origin = f"http://{parsed.hostname}:{resolved_port}"
    return [
        f"{origin}/video",
        f"{origin}/mjpegfeed?640x480",
        f"{origin}/mjpegfeed",
    ], f"DroidCam Wi-Fi ({parsed.hostname}:{resolved_port})"


def _open_stream_url_capture(stream_input: str, port: int = 4747) -> Tuple[Any, str, str, str]:
    """Open live phone DroidCam HTTP MJPEG or RTSP stream and verify real frames arrive."""
    candidates, safe_label = build_droidcam_candidate_urls(stream_input, port=port)

    for url in candidates:
        if url.lower().startswith("rtsp://"):
            cap = cv2.VideoCapture(url, cv2.CAP_FFMPEG)
            if cap.isOpened():
                cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
                for _ in range(10):
                    ret, frame = cap.read()
                    if ret and frame is not None and frame.size > 0:
                        return cap, "RTSP_FFMPEG", url, safe_label
                    time.sleep(0.05)
            cap.release()
            continue

        # Try pure HTTP MJPEG reader first (fast, immune to FFMPEG header timeouts on DroidCam)
        try:
            mjpeg_cap = _HttpMjpegCapture(url, timeout=4.0)
            ret, frame = mjpeg_cap.read()
            if ret and frame is not None and frame.size > 0:
                return mjpeg_cap, "HTTP_MJPEG", url, safe_label
            mjpeg_cap.release()
        except Exception:
            pass

        # Fallback to OpenCV FFMPEG capture for non-MJPEG HTTP streams
        cap = cv2.VideoCapture(url, cv2.CAP_FFMPEG)
        if cap.isOpened():
            cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
            for _ in range(8):
                ret, frame = cap.read()
                if ret and frame is not None and frame.size > 0:
                    return cap, "HTTP_FFMPEG", url, safe_label
                time.sleep(0.05)
        cap.release()

    raise HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail=(
            f"Unable to connect to {safe_label}. Ensure DroidCam is open on your phone, "
            "both phone and laptop are on the same Wi-Fi/hotspot, and no firewall blocks port "
            f"{port}."
        ),
    )


def _open_camera_capture(device_index: int, preferred_backend: str = "MSMF") -> Tuple[cv2.VideoCapture, str]:
    """Open VideoCapture with appropriate Windows backend (MSMF -> DSHOW -> default) and low buffer."""
    if sys.platform.startswith("win"):
        candidates = (
            [("MSMF", cv2.CAP_MSMF), ("DSHOW", cv2.CAP_DSHOW), ("AUTO", cv2.CAP_ANY)]
            if preferred_backend.upper() != "DSHOW"
            else [("DSHOW", cv2.CAP_DSHOW), ("MSMF", cv2.CAP_MSMF), ("AUTO", cv2.CAP_ANY)]
        )
    else:
        candidates = [("AUTO", cv2.CAP_ANY)]

    for label, api_pref in candidates:
        cap = cv2.VideoCapture(device_index, api_pref)
        if not cap.isOpened():
            cap.release()
            continue
        cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        # Verify real frames arrive from the device
        for _ in range(10):
            ret, frame = cap.read()
            if ret and frame is not None and frame.size > 0:
                return cap, label
            time.sleep(0.05)
        cap.release()

    raise HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail=(
            f"Unable to read live frames from camera device #{device_index}. "
            "Ensure DroidCam Client is running on Windows and connected to the Android phone."
        ),
    )


class LiveCameraSessionManager:
    """Thread-safe manager for live DroidCam capture and background YOLO11n + ByteTrack monitoring."""

    def __init__(self) -> None:
        self._state_lock = threading.Lock()
        self._frame_cond = threading.Condition()

        self._capture: Optional[Any] = None
        self._capture_thread: Optional[threading.Thread] = None
        self._ai_thread: Optional[threading.Thread] = None
        self._capture_stop = threading.Event()
        self._ai_stop = threading.Event()

        self._connection_status: str = "disconnected"
        self._processing_status: str = "idle"
        self._source_type: str = "webcam"
        self._stream_url: Optional[str] = None
        self._device_index: Optional[int] = None
        self._device_name: Optional[str] = None
        self._backend_name: Optional[str] = None
        self._linked_camera_id: Optional[int] = None
        self._linked_camera_code: Optional[str] = None

        self._width: int = 0
        self._height: int = 0
        self._capture_fps: float = 0.0
        self._processing_fps: float = 0.0
        self._frames_captured: int = 0
        self._frames_processed: int = 0
        self._last_error: Optional[str] = None
        self._connected_at: Optional[str] = None
        self._last_frame_at: Optional[str] = None

        self._latest_raw_frame: Optional[np.ndarray] = None
        self._latest_raw_seq: int = 0
        self._latest_jpeg: Optional[bytes] = None
        self._latest_jpeg_seq: int = 0

        self._confidence_threshold: float = 0.35
        self._crowd_threshold_override: Optional[int] = None
        self._active_crowd_threshold: int = 10
        self._enable_crowd: bool = True
        self._enable_zones: bool = True

        self._person_count: int = 0
        self._vehicle_count: int = 0
        self._peak_person_count: int = 0
        self._crowd_exceeded: bool = False
        self._crowd_density_level: str = "low"
        self._crowd_alert_seq: int = 0
        self._last_crowd_alert: Optional[Dict[str, Any]] = None
        self._crowd_alarm_cooldown_until: float = 0.0
        self._crowd_incident_code: Optional[str] = None
        self._detections_by_class: Dict[str, int] = {}
        self._active_tracking_ids: List[int] = []
        self._latest_detections: List[Dict[str, Any]] = []
        self._overlay_detections: List[DetectionItem] = []
        self._overlay_polys: List[Tuple[str, List[Tuple[int, int]]]] = []
        self._recent_incidents: List[Dict[str, Any]] = []

        self._face_detection_enabled: bool = True
        self._face_similarity_threshold: float = 0.50
        self._face_watchlist: List[Dict[str, Any]] = []
        self._latest_face_detections: List[Dict[str, Any]] = []
        self._overlay_face_detections: List[Dict[str, Any]] = []
        self._active_face_matches: List[Dict[str, Any]] = []
        self._last_face_alert: Optional[Dict[str, Any]] = None
        self._face_alert_seq: int = 0
        self._face_incident_cooldowns: Dict[str, float] = {}
        self._face_incident_codes: Dict[str, str] = {}
        self._face_alarm_silenced_until: Dict[str, float] = {}

        self._live_latitude: Optional[float] = None
        self._live_longitude: Optional[float] = None
        self._location_accuracy_m: Optional[float] = None
        self._location_label: Optional[str] = None
        self._location_updated_at: Optional[str] = None
        self._last_acknowledged_alarm: Optional[Dict[str, Any]] = None

    def _serialize_watchlist(self) -> List[Dict[str, Any]]:
        return [
            {
                "target_id": t["target_id"],
                "label": t["label"],
                "preview_url": t["preview_url"],
                "det_confidence": t["det_confidence"],
                "added_at": t["added_at"],
                "match_count": t["match_count"],
                "last_matched_at": t["last_matched_at"],
                "last_similarity": t["last_similarity"],
            }
            for t in self._face_watchlist
        ]

    def get_status(self) -> Dict[str, Any]:
        with self._state_lock:
            return {
                "connection_status": self._connection_status,
                "processing_status": self._processing_status,
                "source_type": self._source_type,
                "device_index": self._device_index,
                "device_name": self._device_name,
                "backend": self._backend_name,
                "linked_camera_id": self._linked_camera_id,
                "linked_camera_code": self._linked_camera_code,
                "width": self._width,
                "height": self._height,
                "resolution": f"{self._width}x{self._height}" if self._width and self._height else "—",
                "capture_fps": self._capture_fps,
                "processing_fps": self._processing_fps,
                "frames_captured": self._frames_captured,
                "frames_processed": self._frames_processed,
                "person_count": self._person_count,
                "vehicle_count": self._vehicle_count,
                "peak_person_count": self._peak_person_count,
                "crowd_threshold": self._crowd_threshold_override or self._active_crowd_threshold,
                "enable_crowd": self._enable_crowd,
                "crowd_exceeded": self._crowd_exceeded,
                "crowd_density_level": self._crowd_density_level,
                "crowd_alert_seq": self._crowd_alert_seq,
                "last_crowd_alert": dict(self._last_crowd_alert) if self._last_crowd_alert else None,
                "detections_by_class": dict(self._detections_by_class),
                "active_tracking_ids": list(self._active_tracking_ids),
                "detections": list(self._latest_detections),
                "recent_incidents": list(self._recent_incidents[:10]),
                "last_error": self._last_error,
                "connected_at": self._connected_at,
                "last_frame_at": self._last_frame_at,
                "frame_seq": self._latest_jpeg_seq,
                "face_detection_enabled": self._face_detection_enabled,
                "face_similarity_threshold": round(self._face_similarity_threshold, 3),
                "watchlist_count": len(self._face_watchlist),
                "watchlist_targets": self._serialize_watchlist(),
                "face_detections": list(self._latest_face_detections),
                "active_face_matches": list(self._active_face_matches),
                "last_face_alert": dict(self._last_face_alert) if self._last_face_alert else None,
                "face_alert_seq": self._face_alert_seq,
                "latitude": self._live_latitude,
                "longitude": self._live_longitude,
                "location_accuracy_m": self._location_accuracy_m,
                "location_label": self._location_label,
                "location_updated_at": self._location_updated_at,
                "last_acknowledged_alarm": (
                    dict(self._last_acknowledged_alarm) if self._last_acknowledged_alarm else None
                ),
            }

    def add_watchlist_targets(
        self,
        db: Session,
        items: List[Tuple[str, bytes, Optional[str]]],
        *,
        similarity_threshold: Optional[float] = None,
        actor: str = "Duty Operator",
    ) -> Dict[str, Any]:
        """Extract 128-D SFace embeddings for one or more uploaded face photos and add to watchlist."""
        if not items:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Upload at least one person photo to add to the live facial watchlist.",
            )

        settings.ensure_directories()
        wl_dir = resolve_safe_path(settings.face_scans_path, "live_watchlist")
        wl_dir.mkdir(parents=True, exist_ok=True)

        added: List[Dict[str, Any]] = []
        errors: List[str] = []

        with self._state_lock:
            existing_count = len(self._face_watchlist)

        for idx, (filename, photo_bytes, custom_label) in enumerate(items):
            try:
                feat, crop_bgr, det_conf = face_scan_service.extract_reference_face(
                    photo_bytes, filename=filename
                )
            except HTTPException as exc:
                errors.append(f"{filename}: {exc.detail}")
                continue
            except Exception as exc:
                errors.append(f"{filename}: {exc}")
                continue

            target_id = f"WLF-{uuid.uuid4().hex[:8].upper()}"
            crop_name = f"{target_id}.jpg"
            cv2.imwrite(str(wl_dir / crop_name), crop_bgr)
            preview_url = f"/api/face-scan/artifacts/live_watchlist/{crop_name}"

            clean_custom = (custom_label or "").strip()
            stem = Path(filename or "").stem.replace("_", " ").replace("-", " ").strip()
            resolved_label = (
                clean_custom[:40]
                if clean_custom
                else (stem[:40] if stem and len(stem) <= 32 else f"Person #{existing_count + len(added) + 1}")
            )
            entry = {
                "target_id": target_id,
                "label": resolved_label,
                "feature": feat,
                "preview_url": preview_url,
                "det_confidence": round(det_conf, 3),
                "added_at": datetime.now(timezone.utc).isoformat(),
                "match_count": 0,
                "last_matched_at": None,
                "last_similarity": 0.0,
            }
            with self._state_lock:
                self._face_watchlist.append(entry)
                self._face_detection_enabled = True
                if similarity_threshold is not None:
                    self._face_similarity_threshold = float(similarity_threshold)
            added.append(
                {
                    "target_id": target_id,
                    "label": resolved_label,
                    "preview_url": preview_url,
                    "det_confidence": entry["det_confidence"],
                }
            )

        if not added:
            raise HTTPException(
                status_code=422,
                detail=errors[0] if errors else "No detectable face found in uploaded photos.",
            )

        record_audit_log(
            db,
            actor=actor,
            action="LIVE_WATCHLIST_ADDED",
            resource_type="face_watchlist",
            resource_id=",".join(a["target_id"] for a in added),
            details=f"Added {len(added)} facial watchlist target(s) to live monitoring ({', '.join(a['label'] for a in added)}).",
        )
        return {
            "added": added,
            "errors": errors,
            "status": self.get_status(),
        }

    def remove_watchlist_target(
        self, db: Session, target_id: str, *, actor: str = "Duty Operator"
    ) -> Dict[str, Any]:
        removed_label: Optional[str] = None
        with self._state_lock:
            kept: List[Dict[str, Any]] = []
            for t in self._face_watchlist:
                if t["target_id"] == target_id:
                    removed_label = t["label"]
                else:
                    kept.append(t)
            if removed_label is None:
                raise HTTPException(status_code=404, detail="Watchlist person not found.")
            self._face_watchlist = kept
            self._active_face_matches = [
                m for m in self._active_face_matches if m.get("target_id") != target_id
            ]
            self._face_incident_cooldowns.pop(target_id, None)
            self._face_incident_codes.pop(target_id, None)
            self._face_alarm_silenced_until.pop(target_id, None)
            if self._last_face_alert and self._last_face_alert.get("target_id") == target_id:
                self._last_face_alert = None
            if not self._face_watchlist:
                self._latest_face_detections = []
                self._overlay_face_detections = []
                self._last_face_alert = None

        record_audit_log(
            db,
            actor=actor,
            action="LIVE_WATCHLIST_REMOVED",
            resource_type="face_watchlist",
            resource_id=target_id,
            details=f"Removed watchlist target '{removed_label}'.",
        )
        return self.get_status()

    def clear_watchlist(self, db: Session, *, actor: str = "Duty Operator") -> Dict[str, Any]:
        with self._state_lock:
            count = len(self._face_watchlist)
            self._face_watchlist = []
            self._latest_face_detections = []
            self._overlay_face_detections = []
            self._active_face_matches = []
            self._last_face_alert = None
            self._face_incident_cooldowns.clear()
            self._face_incident_codes.clear()
            self._face_alarm_silenced_until.clear()
        if count > 0:
            record_audit_log(
                db,
                actor=actor,
                action="LIVE_WATCHLIST_CLEARED",
                resource_type="face_watchlist",
                resource_id="ALL",
                details=f"Cleared {count} facial watchlist target(s) from live monitoring.",
            )
        return self.get_status()

    def update_face_settings(
        self,
        *,
        face_detection_enabled: Optional[bool] = None,
        similarity_threshold: Optional[float] = None,
    ) -> Dict[str, Any]:
        with self._state_lock:
            if face_detection_enabled is not None:
                self._face_detection_enabled = bool(face_detection_enabled)
                if not self._face_detection_enabled:
                    self._latest_face_detections = []
                    self._overlay_face_detections = []
                    self._active_face_matches = []
            if similarity_threshold is not None:
                self._face_similarity_threshold = max(0.20, min(0.75, float(similarity_threshold)))
        return self.get_status()

    def silence_face_alarm(self, db: Session, *, actor: str = "Duty Operator") -> Dict[str, Any]:
        """Silence active facial match warning & acknowledge open live watchlist incidents."""
        now_utc = datetime.now(timezone.utc)
        now_mono = time.perf_counter()

        open_face_incidents = (
            db.query(Incident)
            .filter(
                Incident.is_demo_data.is_(False),
                Incident.status == "open",
                Incident.category == "FACE_WATCHLIST_MATCH",
            )
            .all()
        )
        ack_ids: Set[int] = set()
        for inc in open_face_incidents:
            inc.status = "under_review"
            inc.reviewed_by = actor
            inc.reviewed_at = now_utc
            inc.operator_notes = "Alarm silenced & acknowledged from Live Monitoring console."
            ack_ids.add(inc.id)
        if ack_ids:
            db.commit()
            record_audit_log(
                db,
                actor=actor,
                action="LIVE_FACE_ALARM_SILENCED",
                resource_type="face_watchlist",
                resource_id=",".join(str(i) for i in sorted(ack_ids)),
                details=f"Silenced & moved {len(ack_ids)} live facial match incident(s) to under_review.",
            )

        with self._state_lock:
            for t in self._face_watchlist:
                self._face_incident_cooldowns[t["target_id"]] = now_mono
                self._face_alarm_silenced_until[t["target_id"]] = now_mono + 20.0
            prev_alert = dict(self._last_face_alert) if self._last_face_alert else None
            ack_incident_code = next(
                (item.get("incident_code") for item in self._recent_incidents if item.get("id") in ack_ids),
                prev_alert.get("incident_code") if prev_alert else None,
            )
            self._last_acknowledged_alarm = {
                "alarm_type": "FACE_WATCHLIST_MATCH",
                "source": "live-monitoring",
                "incident_code": ack_incident_code,
                "camera_code": self._linked_camera_code or "CAM-DROID-01",
                "latitude": (prev_alert or {}).get("latitude") or self._live_latitude,
                "longitude": (prev_alert or {}).get("longitude") or self._live_longitude,
                "location_label": (prev_alert or {}).get("location_label") or self._location_label,
                "location_accuracy_m": self._location_accuracy_m,
                "matched_label": (prev_alert or {}).get("label"),
                "matched_similarity": (prev_alert or {}).get("similarity"),
                "acknowledged_at": now_utc.isoformat(),
            }
            self._active_face_matches = []
            self._last_face_alert = None
            self._overlay_face_detections = [
                {**fd, "matched": False, "target_id": None, "target_label": None}
                for fd in self._overlay_face_detections
            ]
            for item in self._recent_incidents:
                if item.get("id") in ack_ids:
                    item["status"] = "under_review"
        return self.get_status()

    def update_crowd_settings(
        self,
        *,
        crowd_threshold: Optional[int] = None,
        enable_crowd: Optional[bool] = None,
        confidence_threshold: Optional[float] = None,
    ) -> Dict[str, Any]:
        """Adjust live crowd warning limit and detector settings dynamically without restarting stream."""
        with self._state_lock:
            if crowd_threshold is not None:
                clamped = max(1, min(500, int(crowd_threshold)))
                self._crowd_threshold_override = clamped
                self._active_crowd_threshold = clamped
                self._crowd_alarm_cooldown_until = 0.0
                if self._processing_status == "monitoring" and self._enable_crowd:
                    self._crowd_exceeded = self._person_count >= clamped
            if enable_crowd is not None:
                self._enable_crowd = bool(enable_crowd)
                if not self._enable_crowd:
                    self._crowd_exceeded = False
                    self._last_crowd_alert = None
            if confidence_threshold is not None:
                self._confidence_threshold = max(0.10, min(0.95, float(confidence_threshold)))
        return self.get_status()

    def silence_crowd_alarm(self, db: Session, *, actor: str = "Duty Operator") -> Dict[str, Any]:
        """Silence active live crowd threshold alarm and move open crowd incidents to under_review."""
        now_utc = datetime.now(timezone.utc)
        now_mono = time.perf_counter()

        open_crowd_incidents = (
            db.query(Incident)
            .filter(
                Incident.is_demo_data.is_(False),
                Incident.status == "open",
                Incident.category == "CROWD_THRESHOLD_EXCEEDED",
            )
            .all()
        )
        ack_ids: Set[int] = set()
        for inc in open_crowd_incidents:
            inc.status = "under_review"
            inc.reviewed_by = actor
            inc.reviewed_at = now_utc
            inc.operator_notes = "Crowd alarm silenced & acknowledged from Crowd Intelligence Live Detector."
            ack_ids.add(inc.id)
        if ack_ids:
            db.commit()
            record_audit_log(
                db,
                actor=actor,
                action="LIVE_CROWD_ALARM_SILENCED",
                resource_type="crowd_monitor",
                resource_id=",".join(str(i) for i in sorted(ack_ids)),
                details=f"Silenced & moved {len(ack_ids)} live crowd threshold incident(s) to under_review.",
            )

        with self._state_lock:
            self._crowd_alarm_cooldown_until = now_mono + 15.0
            prev_crowd = dict(self._last_crowd_alert) if self._last_crowd_alert else None
            ack_incident_code = next(
                (item.get("incident_code") for item in self._recent_incidents if item.get("id") in ack_ids),
                (prev_crowd or {}).get("incident_code") or self._crowd_incident_code,
            )
            self._last_acknowledged_alarm = {
                "alarm_type": "CROWD_THRESHOLD_EXCEEDED",
                "source": "crowd-intelligence",
                "incident_code": ack_incident_code,
                "camera_code": self._linked_camera_code or "CAM-DROID-01",
                "latitude": (prev_crowd or {}).get("latitude") or self._live_latitude,
                "longitude": (prev_crowd or {}).get("longitude") or self._live_longitude,
                "location_label": (prev_crowd or {}).get("location_label") or self._location_label,
                "location_accuracy_m": self._location_accuracy_m,
                "person_count": (prev_crowd or {}).get("person_count", self._person_count),
                "crowd_threshold": (prev_crowd or {}).get(
                    "crowd_threshold", self._crowd_threshold_override or self._active_crowd_threshold
                ),
                "density_level": (prev_crowd or {}).get("density_level", self._crowd_density_level),
                "acknowledged_at": now_utc.isoformat(),
            }
            self._crowd_exceeded = False
            self._last_crowd_alert = None
            for item in self._recent_incidents:
                if item.get("id") in ack_ids:
                    item["status"] = "under_review"
        return self.get_status()

    def update_live_location(
        self,
        db: Session,
        *,
        latitude: float,
        longitude: float,
        accuracy_m: Optional[float] = None,
        location_label: Optional[str] = None,
        actor: str = "Duty Operator",
    ) -> Dict[str, Any]:
        """Store operator/device live GPS coordinates on CAM-DROID-01 and active session incidents."""
        lat = round(float(latitude), 6)
        lon = round(float(longitude), 6)
        acc = round(float(accuracy_m), 1) if accuracy_m is not None else None
        clean_label = location_label.strip()[:180] if location_label and location_label.strip() else None
        now_utc = datetime.now(timezone.utc)

        with self._state_lock:
            linked_id = self._linked_camera_id
            self._live_latitude = lat
            self._live_longitude = lon
            if acc is not None:
                self._location_accuracy_m = acc
            if clean_label:
                self._location_label = clean_label
            self._location_updated_at = now_utc.isoformat()
            if self._last_crowd_alert is not None:
                self._last_crowd_alert["latitude"] = lat
                self._last_crowd_alert["longitude"] = lon
                if clean_label:
                    self._last_crowd_alert["location_label"] = clean_label
            if self._last_face_alert is not None:
                self._last_face_alert["latitude"] = lat
                self._last_face_alert["longitude"] = lon
                if clean_label:
                    self._last_face_alert["location_label"] = clean_label
            if self._last_acknowledged_alarm is not None:
                self._last_acknowledged_alarm["latitude"] = lat
                self._last_acknowledged_alarm["longitude"] = lon
                if clean_label:
                    self._last_acknowledged_alarm["location_label"] = clean_label

        cam: Optional[Camera] = None
        if linked_id is not None:
            cam = db.query(Camera).filter(Camera.id == linked_id).first()
        if cam is None:
            cam = db.query(Camera).filter(Camera.code == "CAM-DROID-01").first()
        if cam is not None:
            cam.latitude = lat
            cam.longitude = lon
            if clean_label and cam.code == "CAM-DROID-01":
                cam.sector = clean_label[:120]

            # Update recent non-demo live incidents on this camera so geospatial view matches live GPS
            now_naive = now_utc.replace(tzinfo=None)
            recent_cam_incidents = (
                db.query(Incident)
                .filter(
                    Incident.camera_id == cam.id,
                    Incident.is_demo_data.is_(False),
                    Incident.status.in_(["open", "under_review"]),
                )
                .order_by(Incident.detected_at.desc())
                .limit(20)
                .all()
            )
            for inc in recent_cam_incidents:
                if inc.detected_at is None or (now_naive - inc.detected_at.replace(tzinfo=None)) <= timedelta(minutes=15):
                    inc.latitude = lat
                    inc.longitude = lon
            db.commit()

        logger.info("Live camera GPS synced by %s -> %.6f, %.6f", actor, lat, lon)
        return self.get_status()

    def get_latest_frame_packet(self, last_seen_seq: int = -1, timeout_sec: float = 0.25) -> Tuple[int, Optional[bytes], Dict[str, Any]]:
        """Wait briefly for a fresher JPEG frame without busy-spinning."""
        with self._frame_cond:
            if self._latest_jpeg_seq == last_seen_seq:
                self._frame_cond.wait(timeout=timeout_sec)
            seq = self._latest_jpeg_seq
            jpg = self._latest_jpeg
        return seq, jpg, self.get_status()

    def connect(
        self,
        db: Session,
        *,
        device_index: Optional[int] = None,
        device_name: Optional[str] = None,
        stream_url: Optional[str] = None,
        port: int = 4747,
        linked_camera_id: Optional[int] = None,
        preferred_backend: str = "MSMF",
        latitude: Optional[float] = None,
        longitude: Optional[float] = None,
        location_accuracy_m: Optional[float] = None,
        location_label: Optional[str] = None,
        actor: str = "Duty Operator",
    ) -> Dict[str, Any]:
        """Connect to a DroidCam Wi-Fi IP stream OR Windows virtual webcam device."""
        self.disconnect(db, actor=actor, record_audit=False)

        active_stream_url: Optional[str] = None
        if stream_url and stream_url.strip():
            cap, used_backend, active_stream_url, safe_label = _open_stream_url_capture(
                stream_url, port=port
            )
            resolved_name = device_name or safe_label
            source_type = "ip_stream"
        elif device_index is not None:
            resolved_name = device_name
            if not resolved_name:
                disc = discover_camera_devices()
                match = next((d for d in disc["devices"] if d["index"] == device_index), None)
                resolved_name = match["name"] if match else f"Camera Device #{device_index}"
            cap, used_backend = _open_camera_capture(device_index, preferred_backend=preferred_backend)
            source_type = "webcam"
        else:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Specify either a DroidCam IP address/URL or a camera device index.",
            )

        # Resolve or provision linked Camera row for incidents & geospatial identity
        eff_lat: Optional[float] = round(float(latitude), 6) if (latitude is not None and longitude is not None) else None
        eff_lon: Optional[float] = round(float(longitude), 6) if (latitude is not None and longitude is not None) else None
        eff_acc: Optional[float] = round(float(location_accuracy_m), 1) if location_accuracy_m is not None else None
        eff_label: Optional[str] = (
            location_label.strip()[:180] if location_label and location_label.strip() else None
        )
        with self._state_lock:
            if eff_lat is not None and eff_lon is not None:
                self._live_latitude = eff_lat
                self._live_longitude = eff_lon
                self._location_updated_at = datetime.now(timezone.utc).isoformat()
                if eff_acc is not None:
                    self._location_accuracy_m = eff_acc
                if eff_label:
                    self._location_label = eff_label
            elif self._live_latitude is not None and self._live_longitude is not None:
                eff_lat = self._live_latitude
                eff_lon = self._live_longitude
                eff_label = self._location_label

        camera: Optional[Camera] = None
        if linked_camera_id is not None:
            camera = db.query(Camera).filter(Camera.id == linked_camera_id).first()
        if camera is None:
            camera = db.query(Camera).filter(Camera.code == "CAM-DROID-01").first()
        if camera is None:
            camera = Camera(
                code="CAM-DROID-01",
                name=f"Mobile DroidCam Feed ({resolved_name})",
                sector=(eff_label[:120] if eff_label else "Mobile Patrol Sector"),
                latitude=eff_lat if eff_lat is not None else 12.9762,
                longitude=eff_lon if eff_lon is not None else 77.5929,
                altitude_m=15.0,
                stream_type="DroidCam Live Feed",
                status="online",
                resolution="640x480",
                fps=30,
                is_demo_data=False,
            )
            db.add(camera)
            db.commit()
            db.refresh(camera)
        else:
            camera.status = "online"
            if eff_lat is not None and eff_lon is not None:
                camera.latitude = eff_lat
                camera.longitude = eff_lon
                if eff_label and camera.code == "CAM-DROID-01":
                    camera.sector = eff_label[:120]
            db.commit()

        ret, first_frame = cap.read()
        if not ret or first_frame is None or first_frame.size == 0:
            cap.release()
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Camera opened but stopped delivering video frames.",
            )

        h, w = first_frame.shape[:2]
        ok_jpg, jpg_buf = cv2.imencode(".jpg", first_frame, [cv2.IMWRITE_JPEG_QUALITY, 80])
        initial_jpg = jpg_buf.tobytes() if ok_jpg else None

        camera.resolution = f"{w}x{h}"
        db.commit()

        self._capture_stop.clear()
        with self._state_lock:
            self._capture = cap
            self._connection_status = "connected"
            self._processing_status = "idle"
            self._source_type = source_type
            self._stream_url = active_stream_url
            self._device_index = device_index
            self._device_name = resolved_name
            self._backend_name = used_backend
            self._linked_camera_id = camera.id
            self._linked_camera_code = camera.code
            self._width = w
            self._height = h
            self._capture_fps = 0.0
            self._processing_fps = 0.0
            self._frames_captured = 1
            self._frames_processed = 0
            self._last_error = None
            self._connected_at = datetime.now(timezone.utc).isoformat()
            self._last_frame_at = self._connected_at
            self._latest_raw_frame = first_frame
            self._latest_raw_seq = 1
            self._person_count = 0
            self._vehicle_count = 0
            self._peak_person_count = 0
            self._crowd_exceeded = False
            self._crowd_density_level = "low"
            self._last_crowd_alert = None
            self._detections_by_class = {}
            self._active_tracking_ids = []
            self._latest_detections = []
            self._recent_incidents = []

        with self._frame_cond:
            if initial_jpg is not None:
                self._latest_jpeg = initial_jpg
                self._latest_jpeg_seq += 1
            self._frame_cond.notify_all()

        self._capture_thread = threading.Thread(
            target=self._capture_loop,
            name="sentinel-live-capture",
            daemon=True,
        )
        self._capture_thread.start()

        record_audit_log(
            db,
            actor=actor,
            action="LIVE_CAMERA_CONNECTED",
            resource_type="camera",
            resource_id=camera.code,
            details=f"Connected live webcam '{resolved_name}' (index={device_index}, backend={used_backend}, {w}x{h}).",
        )
        logger.info("Live camera connected: %s (index=%s, %dx%d)", resolved_name, device_index, w, h)
        return self.get_status()

    def start_monitoring(
        self,
        db: Session,
        *,
        confidence_threshold: float = 0.35,
        crowd_threshold: Optional[int] = None,
        enable_crowd: bool = True,
        enable_zones: bool = True,
        enable_face_detection: Optional[bool] = None,
        linked_camera_id: Optional[int] = None,
        latitude: Optional[float] = None,
        longitude: Optional[float] = None,
        location_accuracy_m: Optional[float] = None,
        location_label: Optional[str] = None,
        actor: str = "Duty Operator",
    ) -> Dict[str, Any]:
        """Start Sentinel YOLO + ByteTrack live inference thread on the connected camera."""
        if latitude is not None and longitude is not None:
            self.update_live_location(
                db,
                latitude=latitude,
                longitude=longitude,
                accuracy_m=location_accuracy_m,
                location_label=location_label,
                actor=actor,
            )
        with self._state_lock:
            if self._connection_status != "connected" or self._capture is None:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Connect DroidCam / camera device before starting live AI monitoring.",
                )
            if linked_camera_id is not None:
                cam = db.query(Camera).filter(Camera.id == linked_camera_id).first()
                if cam:
                    self._linked_camera_id = cam.id
                    self._linked_camera_code = cam.code
            self._confidence_threshold = float(confidence_threshold)
            self._crowd_threshold_override = crowd_threshold
            if crowd_threshold is not None:
                self._active_crowd_threshold = int(crowd_threshold)
            self._enable_crowd = enable_crowd
            self._enable_zones = enable_zones
            if enable_face_detection is not None:
                self._face_detection_enabled = bool(enable_face_detection)
                if not self._face_detection_enabled:
                    self._latest_face_detections = []
                    self._overlay_face_detections = []
                    self._active_face_matches = []
            if self._processing_status == "monitoring" and self._ai_thread and self._ai_thread.is_alive():
                return self.get_status()
            self._processing_status = "monitoring"
            self._peak_person_count = 0
            self._crowd_exceeded = False
            self._last_crowd_alert = None
            self._crowd_alarm_cooldown_until = 0.0
            self._last_face_alert = None
            self._face_alarm_silenced_until.clear()
            self._last_error = None
            cam_code = self._linked_camera_code or "CAM-DROID-01"

        self._ai_stop.clear()
        self._ai_thread = threading.Thread(
            target=self._ai_processing_loop,
            name="sentinel-live-yolo",
            daemon=True,
        )
        self._ai_thread.start()

        record_audit_log(
            db,
            actor=actor,
            action="LIVE_MONITORING_STARTED",
            resource_type="camera",
            resource_id=cam_code,
            details=f"Started YOLO11n + ByteTrack live monitoring (conf={confidence_threshold:.2f}).",
        )
        return self.get_status()

    def stop_monitoring(self, db: Optional[Session] = None, *, actor: str = "Duty Operator") -> Dict[str, Any]:
        """Stop background AI processing while keeping camera preview connected."""
        self._ai_stop.set()
        if self._ai_thread and self._ai_thread.is_alive():
            self._ai_thread.join(timeout=2.5)
        self._ai_thread = None

        with self._state_lock:
            was_monitoring = self._processing_status == "monitoring"
            self._processing_status = "idle"
            self._processing_fps = 0.0
            self._person_count = 0
            self._vehicle_count = 0
            self._peak_person_count = 0
            self._crowd_exceeded = False
            self._crowd_density_level = "low"
            self._last_crowd_alert = None
            self._detections_by_class = {}
            self._active_tracking_ids = []
            self._latest_detections = []
            self._overlay_detections = []
            self._overlay_polys = []
            self._latest_face_detections = []
            self._overlay_face_detections = []
            self._active_face_matches = []
            self._last_face_alert = None
            cam_code = self._linked_camera_code or "CAM-DROID-01"

        if db is not None and was_monitoring:
            record_audit_log(
                db,
                actor=actor,
                action="LIVE_MONITORING_STOPPED",
                resource_type="camera",
                resource_id=cam_code,
                details="Stopped live YOLO11n + ByteTrack processing.",
            )
        return self.get_status()

    def disconnect(
        self,
        db: Optional[Session] = None,
        *,
        actor: str = "Duty Operator",
        record_audit: bool = True,
    ) -> Dict[str, Any]:
        """Stop AI monitoring + capture loop, release OpenCV camera handle, and clear buffers."""
        self.stop_monitoring(db=None, actor=actor)
        self._capture_stop.set()
        if self._capture_thread and self._capture_thread.is_alive():
            self._capture_thread.join(timeout=2.5)
        self._capture_thread = None

        with self._state_lock:
            cap = self._capture
            self._capture = None
            prev_status = self._connection_status
            cam_code = self._linked_camera_code or "CAM-DROID-01"
            cam_id = self._linked_camera_id
            dev_name = self._device_name
            self._connection_status = "disconnected"
            self._processing_status = "idle"
            self._source_type = "webcam"
            self._stream_url = None
            self._device_index = None
            self._device_name = None
            self._backend_name = None
            self._width = 0
            self._height = 0
            self._capture_fps = 0.0
            self._processing_fps = 0.0
            self._latest_raw_frame = None
            self._person_count = 0
            self._vehicle_count = 0
            self._peak_person_count = 0
            self._crowd_exceeded = False
            self._crowd_density_level = "low"
            self._last_crowd_alert = None
            self._detections_by_class = {}
            self._active_tracking_ids = []
            self._latest_detections = []

        if cap is not None:
            try:
                cap.release()
            except Exception:
                pass

        with self._frame_cond:
            self._latest_jpeg = None
            self._latest_jpeg_seq += 1
            self._frame_cond.notify_all()

        if db is not None and cam_id is not None:
            cam = db.query(Camera).filter(Camera.id == cam_id).first()
            if cam:
                cam.status = "standby"
                db.commit()

        if db is not None and record_audit and prev_status == "connected":
            record_audit_log(
                db,
                actor=actor,
                action="LIVE_CAMERA_DISCONNECTED",
                resource_type="camera",
                resource_id=cam_code,
                details=f"Disconnected live camera '{dev_name or cam_code}' and released resources.",
            )
        return self.get_status()

    def shutdown(self) -> None:
        self.disconnect(db=None, record_audit=False)

    def _capture_loop(self) -> None:
        """Continuously grab newest frame from VideoCapture with reconnection resilience."""
        fps_count = 0
        fps_t0 = time.perf_counter()
        consecutive_failures = 0

        while not self._capture_stop.is_set():
            with self._state_lock:
                cap = self._capture
                monitoring = self._processing_status == "monitoring"
                dev_idx = self._device_index
                stream_url = self._stream_url
                pref_be = self._backend_name or "MSMF"

            if cap is None:
                break

            ret, frame = cap.read()
            if not ret or frame is None or frame.size == 0:
                consecutive_failures += 1
                if consecutive_failures >= 15 and (stream_url is not None or dev_idx is not None):
                    try:
                        cap.release()
                        if stream_url is not None:
                            new_cap, used_be, _, _ = _open_stream_url_capture(stream_url)
                        else:
                            new_cap, used_be = _open_camera_capture(dev_idx, preferred_backend=pref_be)  # type: ignore[arg-type]
                        with self._state_lock:
                            self._capture = new_cap
                            self._backend_name = used_be
                            self._last_error = None
                        consecutive_failures = 0
                        continue
                    except Exception:
                        with self._state_lock:
                            self._connection_status = "error"
                            self._processing_status = "idle"
                            self._last_error = "Camera stream interrupted or DroidCam disconnected."
                        self._ai_stop.set()
                        break
                time.sleep(0.04)
                continue

            consecutive_failures = 0
            fps_count += 1
            now = time.perf_counter()
            if now - fps_t0 >= 1.0:
                measured_fps = round(fps_count / (now - fps_t0), 1)
                fps_count = 0
                fps_t0 = now
            else:
                measured_fps = None

            h, w = frame.shape[:2]
            if w > 854:
                scale = 854.0 / float(w)
                frame = cv2.resize(frame, (854, max(2, int(round(h * scale)))), interpolation=cv2.INTER_AREA)
                h, w = frame.shape[:2]

            with self._state_lock:
                self._latest_raw_frame = frame
                self._latest_raw_seq += 1
                self._width = w
                self._height = h
                self._frames_captured += 1
                self._last_frame_at = datetime.now(timezone.utc).isoformat()
                if measured_fps is not None:
                    self._capture_fps = measured_fps
                overlay_dets = list(self._overlay_detections) if monitoring else []
                overlay_polys = list(self._overlay_polys) if monitoring else []
                overlay_faces = (
                    list(self._overlay_face_detections)
                    if (monitoring and self._face_detection_enabled)
                    else []
                )
                matched_labels = [
                    str(m.get("label") or m.get("target_id"))
                    for m in self._active_face_matches
                ] if (monitoring and self._face_detection_enabled) else []
                p_cnt = self._person_count
                v_cnt = self._vehicle_count
                f_idx = self._frames_captured
                crowd_warn = bool(monitoring and self._enable_crowd and self._crowd_exceeded)
                crowd_limit = self._crowd_threshold_override or self._active_crowd_threshold

            # Render at full camera FPS during BOTH standby & AI monitoring using latest overlays
            if monitoring:
                display_frame = _draw_annotations(
                    frame,
                    overlay_dets,
                    overlay_polys,
                    frame_number=f_idx,
                    person_count=p_cnt,
                    vehicle_count=v_cnt,
                    header_label="CENTRIX LIVE",
                )
                if overlay_faces or matched_labels:
                    _draw_live_face_overlays(display_frame, overlay_faces, matched_labels)
                if crowd_warn:
                    bar_y = 54 if matched_labels else 28
                    cv2.rectangle(display_frame, (0, bar_y), (w, bar_y + 26), (32, 32, 210), -1)
                    cv2.putText(
                        display_frame,
                        f"WARNING: CROWD LIMIT EXCEEDED ({p_cnt} / {crowd_limit} PERSONS)",
                        (10, bar_y + 18),
                        cv2.FONT_HERSHEY_SIMPLEX,
                        0.52,
                        (255, 255, 255),
                        1,
                        cv2.LINE_AA,
                    )
            else:
                display_frame = frame
            ok_jpg, buf = cv2.imencode(".jpg", display_frame, [cv2.IMWRITE_JPEG_QUALITY, 72])
            if ok_jpg:
                with self._frame_cond:
                    self._latest_jpeg = buf.tobytes()
                    self._latest_jpeg_seq += 1
                    self._frame_cond.notify_all()

    def _ai_processing_loop(self) -> None:
        """Consume latest frame, run existing ByteTrackService + Crowd + Zone + AlertEngine."""
        db = SessionLocal()
        tracker_service: Optional[ByteTrackService] = None
        last_processed_raw_seq = -1
        proc_count = 0
        proc_t0 = time.perf_counter()
        session_start = time.perf_counter()

        try:
            with self._state_lock:
                cam_id = self._linked_camera_id
                crowd_override = self._crowd_threshold_override

            camera = db.query(Camera).filter(Camera.id == cam_id).first() if cam_id else None
            zone_q = db.query(Zone).filter(Zone.is_active.is_(True))
            if cam_id is not None:
                cam_zones = zone_q.filter((Zone.camera_id == cam_id) | (Zone.camera_id.is_(None))).all()
            else:
                cam_zones = zone_q.all()

            alert_engine = AlertEngine(db)
            crowd_rule = alert_engine.get_rule("CROWD_THRESHOLD_EXCEEDED")
            zone_thresh = next(
                (z.crowd_threshold for z in cam_zones if z.zone_type == "crowd_threshold" and z.crowd_threshold),
                None,
            )
            effective_crowd_thresh = crowd_override or zone_thresh or (int(crowd_rule.threshold) if crowd_rule else 10)
            with self._state_lock:
                self._active_crowd_threshold = effective_crowd_thresh
            crowd_analyzer = CrowdAnalyzer(
                crowd_threshold=effective_crowd_thresh,
                persistence_duration_sec=(crowd_rule.persistence_duration if crowd_rule else 2.0),
                cooldown_duration_sec=(crowd_rule.cooldown_duration if crowd_rule else 20.0),
            )
            polygon_monitor = PolygonMonitor(cam_zones)

            tracker_service = ByteTrackService()
            tracker_service.initialize_session()
            prev_matched_target_ids: Set[str] = set()
            prev_crowd_exceeded = False
            crowd_exceed_streak = 0
            below_limit_streak = 0
            smrt_manager = SMRTTrackIdentityManager(min_confirm_frames=2)

            while not self._ai_stop.is_set() and not self._capture_stop.is_set():
                with self._state_lock:
                    if self._connection_status != "connected" or self._latest_raw_frame is None:
                        frame = None
                        raw_seq = -1
                    else:
                        frame = self._latest_raw_frame
                        raw_seq = self._latest_raw_seq
                    conf = self._confidence_threshold
                    en_crowd = self._enable_crowd
                    en_zones = self._enable_zones
                    dynamic_crowd_thresh = self._crowd_threshold_override or effective_crowd_thresh
                    self._active_crowd_threshold = dynamic_crowd_thresh
                    crowd_cooldown_until = self._crowd_alarm_cooldown_until
                    live_lat = self._live_latitude
                    live_lon = self._live_longitude
                    live_acc = self._location_accuracy_m
                    live_loc_label = self._location_label
                    face_enabled = self._face_detection_enabled
                    face_thresh = self._face_similarity_threshold
                    watchlist_snap = [
                        {
                            "target_id": t["target_id"],
                            "label": t["label"],
                            "feature": t["feature"],
                            "preview_url": t["preview_url"],
                        }
                        for t in self._face_watchlist
                    ]

                if frame is None or raw_seq == last_processed_raw_seq:
                    time.sleep(0.008)
                    continue

                last_processed_raw_seq = raw_seq
                h, w = frame.shape[:2]
                elapsed_sec = round(time.perf_counter() - session_start, 2)
                crowd_analyzer.crowd_threshold = max(1, int(dynamic_crowd_thresh))
                if camera is not None and live_lat is not None and live_lon is not None:
                    camera.latitude = live_lat
                    camera.longitude = live_lon
                incident_lat = live_lat if live_lat is not None else (camera.latitude if camera else None)
                incident_lon = live_lon if live_lon is not None else (camera.longitude if camera else None)

                live_crowd_mode = bool(en_crowd)
                infer_imgsz = 640 if live_crowd_mode else 480
                try:
                    detections: List[DetectionItem] = tracker_service.track_frame(
                        frame,
                        conf_threshold=conf,
                        imgsz=infer_imgsz,
                        aerial_tiled_boost=False,
                        include_unconfirmed_persons=live_crowd_mode,
                        hybrid_indoor_person_boost=live_crowd_mode,
                    )
                except TypeError:
                    # Preserve compatibility with test mocks that mock the legacy 4-arg signature
                    detections = tracker_service.track_frame(
                        frame,
                        conf_threshold=conf,
                        imgsz=infer_imgsz,
                        aerial_tiled_boost=False,
                    )

                class_counts = Counter(d.object_class for d in detections)
                person_count = int(class_counts.get("person", 0))
                vehicle_count = sum(int(class_counts.get(c, 0)) for c in VEHICLE_CLASSES)
                active_ids = sorted({int(d.tracking_id) for d in detections if d.tracking_id is not None})

                pixel_polys = [
                    (cz.code, pts) for cz, pts in polygon_monitor.get_pixel_polygons(w, h)
                ]

                new_incidents: List[Dict[str, Any]] = []
                crowd_density_level = "low"
                crowd_exceeded_now = False
                crowd_alert_payload: Optional[Dict[str, Any]] = None
                should_bump_crowd_alarm = False

                clear_crowd_cooldown = False
                if en_crowd:
                    crowd_res = crowd_analyzer.evaluate_frame(
                        detections, frame_width=w, frame_height=h, timestamp_sec=elapsed_sec
                    )
                    crowd_density_level = crowd_res.density_level
                    now_mono_crowd = time.perf_counter()
                    cooldown_active = now_mono_crowd < crowd_cooldown_until

                    if person_count >= crowd_analyzer.crowd_threshold:
                        crowd_exceed_streak += 1
                        below_limit_streak = 0
                    else:
                        crowd_exceed_streak = 0
                        below_limit_streak += 1
                        if below_limit_streak >= 4 and crowd_cooldown_until > 0.0:
                            clear_crowd_cooldown = True

                    if crowd_res.triggered_alert:
                        inc = alert_engine.create_rule_incident(
                            db,
                            rule_type="CROWD_THRESHOLD_EXCEEDED",
                            title=f"Live Crowd Threshold Exceeded ({crowd_res.person_count} persons)",
                            observable_condition=(
                                f"Live camera detected {crowd_res.person_count} persons (>= limit "
                                f"{crowd_analyzer.crowd_threshold}) for {crowd_res.persistence_elapsed_sec:.1f}s."
                            ),
                            camera=camera,
                            video_job_id=None,
                            object_class="person",
                            object_count=crowd_res.person_count,
                            confidence_score=max((d.confidence for d in detections if d.object_class == "person"), default=0.0),
                            frame_number=proc_count + 1,
                            frame_timestamp_sec=elapsed_sec,
                            frame=frame,
                            detections=detections,
                            zone_polygons=pixel_polys,
                        )
                        if inc:
                            self._crowd_incident_code = inc.incident_code
                            new_incidents.append(
                                {
                                    "id": inc.id,
                                    "incident_code": inc.incident_code,
                                    "title": inc.title,
                                    "priority": inc.priority,
                                    "status": inc.status,
                                    "detected_at": inc.detected_at.isoformat() if inc.detected_at else "",
                                }
                            )

                    sustained_breach = person_count >= crowd_analyzer.crowd_threshold and (
                        crowd_exceed_streak >= 2 or crowd_res.triggered_alert
                    )
                    if sustained_breach and not cooldown_active:
                        crowd_exceeded_now = True
                        if crowd_res.triggered_alert or not prev_crowd_exceeded:
                            should_bump_crowd_alarm = True
                        crowd_alert_payload = {
                            "person_count": person_count,
                            "crowd_threshold": crowd_analyzer.crowd_threshold,
                            "density_level": crowd_density_level,
                            "triggered_at": datetime.now(timezone.utc).isoformat(),
                            "incident_code": self._crowd_incident_code,
                            "camera_code": camera.code if camera else self._linked_camera_code,
                            "latitude": incident_lat,
                            "longitude": incident_lon,
                            "location_accuracy_m": live_acc,
                            "location_label": live_loc_label or (camera.sector if camera else None),
                        }
                else:
                    crowd_exceed_streak = 0
                    below_limit_streak = 0
                prev_crowd_exceeded = crowd_exceeded_now

                if en_zones and polygon_monitor.compiled_zones:
                    zone_events = polygon_monitor.evaluate_frame(
                        detections,
                        frame_width=w,
                        frame_height=h,
                        frame_number=proc_count + 1,
                        timestamp_sec=elapsed_sec,
                    )
                    for ze in zone_events:
                        inc_z = alert_engine.create_rule_incident(
                            db,
                            rule_type="RESTRICTED_ZONE_ENTRY",
                            title=f"Live Zone Entry: {ze.zone_name} ({ze.object_class})",
                            observable_condition=(
                                f"Tracked {ze.object_class} "
                                f"{f'#{ze.tracking_id} ' if ze.tracking_id is not None else ''}"
                                f"crossed live zone {ze.zone_code}."
                            ),
                            camera=camera,
                            video_job_id=None,
                            zone_id=ze.zone_id,
                            zone_code=ze.zone_code,
                            tracking_id=ze.tracking_id,
                            object_class=ze.object_class,
                            object_count=1,
                            confidence_score=ze.confidence,
                            frame_number=proc_count + 1,
                            frame_timestamp_sec=elapsed_sec,
                            frame=frame,
                            detections=detections,
                            zone_polygons=pixel_polys,
                        )
                        if inc_z:
                            new_incidents.append(
                                {
                                    "id": inc_z.id,
                                    "incident_code": inc_z.incident_code,
                                    "title": inc_z.title,
                                    "priority": inc_z.priority,
                                    "status": inc_z.status,
                                    "detected_at": inc_z.detected_at.isoformat() if inc_z.detected_at else "",
                                }
                            )

                # Multi-person live facial watchlist scanning & alarm trigger
                face_detections: List[Dict[str, Any]] = []
                active_face_matches: List[Dict[str, Any]] = []
                matched_by_target: Dict[str, Dict[str, Any]] = {}
                face_alert_payload: Optional[Dict[str, Any]] = None
                face_incident_created = False

                if face_enabled and watchlist_snap:
                    try:
                        raw_face_detections = face_scan_service.match_frame_against_watchlist(
                            frame,
                            watchlist_snap,
                            similarity_threshold=face_thresh,
                            detect_unlisted=True,
                            person_detections=detections,
                            include_features=True,
                        )
                    except Exception as face_exc:
                        logger.warning("Live face watchlist scan skipped on frame: %s", face_exc)
                        raw_face_detections = []

                    # SMRT-v2 track-identity stabilization + occlusion bridging + proximity guidance
                    face_detections = smrt_manager.update(
                        frame_w=w,
                        frame_h=h,
                        face_detections=raw_face_detections,
                        person_detections=detections,
                        similarity_threshold=face_thresh,
                        watchlist=watchlist_snap,
                    )

                    for fd in face_detections:
                        if fd.get("matched") and fd.get("target_id"):
                            tid = str(fd["target_id"])
                            prev = matched_by_target.get(tid)
                            if prev is None or float(fd["similarity"]) > float(prev["similarity"]):
                                matched_by_target[tid] = fd

                    if matched_by_target:
                        now_iso = datetime.now(timezone.utc).isoformat()
                        now_mono = time.perf_counter()
                        face_rule = alert_engine.get_rule("FACE_WATCHLIST_MATCH")
                        cooldown_sec = face_rule.cooldown_duration if face_rule else 20.0
                        matched_labels = [
                            str(fd.get("target_label") or tid)
                            for tid, fd in matched_by_target.items()
                        ]

                        for tid, fd in matched_by_target.items():
                            sim_val = float(fd["similarity"])
                            target_label = str(fd.get("target_label") or tid)
                            active_face_matches.append(
                                {
                                    "target_id": tid,
                                    "label": target_label,
                                    "preview_url": fd.get("preview_url"),
                                    "similarity": sim_val,
                                    "face_confidence": float(fd.get("face_confidence") or 0.0),
                                    "bbox": fd["bbox"],
                                    "matched_at": now_iso,
                                    "track_id": fd.get("track_id"),
                                    "person_track_id": fd.get("person_track_id"),
                                    "smrt_status": fd.get("smrt_status"),
                                    "proximity": fd.get("proximity"),
                                }
                            )

                            inc_code: Optional[str] = self._face_incident_codes.get(tid)
                            last_mono = self._face_incident_cooldowns.get(tid)
                            if last_mono is None or (now_mono - last_mono) >= cooldown_sec:
                                self._face_incident_cooldowns[tid] = now_mono
                                ev_canvas = _draw_live_face_overlays(
                                    frame.copy(),
                                    face_detections,
                                    matched_labels,
                                )
                                inc_f = alert_engine.create_rule_incident(
                                    db,
                                    rule_type="FACE_WATCHLIST_MATCH",
                                    title=f"Live Facial Watchlist Match: {target_label} ({int(round(sim_val * 100))}%)",
                                    observable_condition=(
                                        f"Live camera matched uploaded watchlist person '{target_label}' "
                                        f"(cosine similarity {sim_val:.3f} >= threshold {face_thresh:.3f})."
                                    ),
                                    camera=camera,
                                    video_job_id=None,
                                    object_class="person",
                                    object_count=len(matched_by_target),
                                    confidence_score=min(1.0, max(0.0, sim_val)),
                                    frame_number=proc_count + 1,
                                    frame_timestamp_sec=elapsed_sec,
                                    frame=ev_canvas,
                                    detections=detections,
                                    zone_polygons=pixel_polys,
                                    dedup_key_extra=tid,
                                )
                                if inc_f:
                                    face_incident_created = True
                                    inc_code = inc_f.incident_code
                                    self._face_incident_codes[tid] = inc_f.incident_code
                                    new_incidents.append(
                                        {
                                            "id": inc_f.id,
                                            "incident_code": inc_f.incident_code,
                                            "title": inc_f.title,
                                            "priority": inc_f.priority,
                                            "status": inc_f.status,
                                            "detected_at": inc_f.detected_at.isoformat() if inc_f.detected_at else now_iso,
                                        }
                                    )

                            if face_alert_payload is None or sim_val > float(face_alert_payload["similarity"]):
                                face_alert_payload = {
                                    "target_id": tid,
                                    "label": target_label,
                                    "preview_url": fd.get("preview_url"),
                                    "similarity": sim_val,
                                    "matched_at": now_iso,
                                    "incident_code": inc_code,
                                    "matched_count": len(matched_by_target),
                                    "camera_code": camera.code if camera else self._linked_camera_code,
                                    "latitude": incident_lat,
                                    "longitude": incident_lon,
                                    "location_accuracy_m": live_acc,
                                    "location_label": live_loc_label or (camera.sector if camera else None),
                                }

                curr_matched_ids = set(matched_by_target.keys())
                newly_matched_ids = curr_matched_ids - prev_matched_target_ids
                prev_matched_target_ids = curr_matched_ids

                proc_count += 1
                now = time.perf_counter()
                if now - proc_t0 >= 0.8:
                    proc_fps = round(proc_count / (now - proc_t0), 1)
                    proc_count = 0
                    proc_t0 = now
                else:
                    proc_fps = None

                det_dicts = [
                    {
                        "object_class": d.object_class,
                        "confidence": d.confidence,
                        "tracking_id": d.tracking_id,
                        "bbox": d.bbox,
                    }
                    for d in detections[:40]
                ]

                with self._state_lock:
                    self._frames_processed += 1
                    if proc_fps is not None:
                        self._processing_fps = proc_fps
                    self._person_count = person_count
                    self._vehicle_count = vehicle_count
                    self._peak_person_count = max(self._peak_person_count, person_count)
                    self._crowd_density_level = crowd_density_level
                    self._crowd_exceeded = crowd_exceeded_now
                    if clear_crowd_cooldown:
                        self._crowd_alarm_cooldown_until = 0.0
                    if crowd_alert_payload is not None:
                        self._last_crowd_alert = crowd_alert_payload
                        if should_bump_crowd_alarm:
                            self._crowd_alert_seq += 1
                    elif not crowd_exceeded_now and person_count < crowd_analyzer.crowd_threshold:
                        self._last_crowd_alert = None
                    self._detections_by_class = {k: int(v) for k, v in class_counts.items()}
                    self._active_tracking_ids = active_ids
                    self._latest_detections = det_dicts
                    self._overlay_detections = list(detections)
                    self._overlay_polys = list(pixel_polys)
                    self._latest_face_detections = face_detections
                    self._overlay_face_detections = list(face_detections)
                    unsilenced_ids = {
                        tid
                        for tid in curr_matched_ids
                        if now_mono >= self._face_alarm_silenced_until.get(tid, 0.0)
                    }
                    self._active_face_matches = [
                        m for m in active_face_matches if m.get("target_id") in unsilenced_ids
                    ]
                    if matched_by_target:
                        now_match_iso = datetime.now(timezone.utc).isoformat()
                        for target in self._face_watchlist:
                            fd_match = matched_by_target.get(target["target_id"])
                            if fd_match:
                                target["match_count"] = int(target.get("match_count", 0)) + 1
                                target["last_matched_at"] = now_match_iso
                                target["last_similarity"] = float(fd_match["similarity"])
                    should_bump_alarm = bool(
                        unsilenced_ids and ((newly_matched_ids & unsilenced_ids) or face_incident_created)
                    )
                    if face_alert_payload is not None and face_alert_payload.get("target_id") in unsilenced_ids:
                        self._last_face_alert = face_alert_payload
                        if should_bump_alarm:
                            self._face_alert_seq += 1
                    if new_incidents:
                        self._recent_incidents = (new_incidents + self._recent_incidents)[:12]

        except (ModelLoadError, Exception) as exc:
            logger.exception("Live camera AI processing error: %s", exc)
            with self._state_lock:
                self._processing_status = "error"
                self._last_error = str(exc)
        finally:
            if tracker_service is not None:
                tracker_service.release()
            db.close()


live_camera_manager = LiveCameraSessionManager()
