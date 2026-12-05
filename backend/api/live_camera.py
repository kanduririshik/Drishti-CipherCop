import json
from typing import Any, Dict, List, Optional, Tuple

from fastapi import APIRouter, Depends, File, Form, Response, UploadFile, status
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, model_validator
from sqlalchemy.orm import Session

from app.config import settings
from database.session import get_db
from services.live_camera_service import discover_camera_devices, live_camera_manager
from utils.auth import ensure_not_public_demo, require_authorized_operator

router = APIRouter(prefix="/live-camera", tags=["Live Camera Streaming"])


class LiveCameraConnectRequest(BaseModel):
    device_index: Optional[int] = Field(default=None, ge=0, le=32)
    device_name: Optional[str] = Field(default=None, max_length=120)
    stream_url: Optional[str] = Field(default=None, max_length=300)
    ip_address: Optional[str] = Field(default=None, max_length=120)
    port: int = Field(default=4747, ge=1, le=65535)
    linked_camera_id: Optional[int] = Field(default=None, ge=1)
    preferred_backend: str = Field(default="MSMF", max_length=16)
    latitude: Optional[float] = Field(default=None, ge=-90.0, le=90.0)
    longitude: Optional[float] = Field(default=None, ge=-180.0, le=180.0)
    location_accuracy_m: Optional[float] = Field(default=None, ge=0.0, le=100000.0)
    location_label: Optional[str] = Field(default=None, max_length=180)

    @model_validator(mode="after")
    def validate_source(self) -> "LiveCameraConnectRequest":
        has_ip = bool((self.stream_url and self.stream_url.strip()) or (self.ip_address and self.ip_address.strip()))
        if self.device_index is None and not has_ip:
            raise ValueError("Provide either device_index or ip_address / stream_url.")
        return self


class LiveCameraStartRequest(BaseModel):
    confidence_threshold: float = Field(default=0.35, ge=0.1, le=0.95)
    crowd_threshold: Optional[int] = Field(default=None, ge=1, le=500)
    enable_crowd: bool = True
    enable_zones: bool = True
    enable_face_detection: Optional[bool] = None
    linked_camera_id: Optional[int] = Field(default=None, ge=1)
    latitude: Optional[float] = Field(default=None, ge=-90.0, le=90.0)
    longitude: Optional[float] = Field(default=None, ge=-180.0, le=180.0)
    location_accuracy_m: Optional[float] = Field(default=None, ge=0.0, le=100000.0)
    location_label: Optional[str] = Field(default=None, max_length=180)


@router.get("/devices")
def list_available_camera_devices(
    _: str = Depends(require_authorized_operator),
) -> Dict[str, Any]:
    """Detect connected Windows camera devices including DroidCam Virtual Webcam."""
    if settings.public_demo_mode:
        return {
            "devices": [],
            "recommended_index": None,
            "public_demo_disabled": True,
            "message": "Live hardware camera discovery is disabled in Public Demo Mode.",
        }
    st = live_camera_manager.get_status()
    return discover_camera_devices(
        active_index=st["device_index"],
        active_name=st["device_name"],
    )


@router.get("/status")
def read_live_camera_status(
    _: str = Depends(require_authorized_operator),
) -> Dict[str, Any]:
    st = live_camera_manager.get_status()
    if settings.public_demo_mode:
        st["public_demo_disabled"] = True
        st["watchlist_targets"] = []
        st["active_face_matches"] = []
        st["watchlist_count"] = 0
    return st


@router.post("/connect")
def connect_live_camera(
    payload: LiveCameraConnectRequest,
    actor: str = Depends(require_authorized_operator),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    ensure_not_public_demo("Live surveillance camera connection")
    raw_url = payload.stream_url or payload.ip_address
    return live_camera_manager.connect(
        db,
        device_index=payload.device_index,
        device_name=payload.device_name,
        stream_url=raw_url,
        port=payload.port,
        linked_camera_id=payload.linked_camera_id,
        preferred_backend=payload.preferred_backend,
        latitude=payload.latitude,
        longitude=payload.longitude,
        location_accuracy_m=payload.location_accuracy_m,
        location_label=payload.location_label,
        actor=actor,
    )


@router.post("/start")
def start_live_camera_monitoring(
    payload: LiveCameraStartRequest,
    actor: str = Depends(require_authorized_operator),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    ensure_not_public_demo("Live surveillance monitoring")
    return live_camera_manager.start_monitoring(
        db,
        confidence_threshold=payload.confidence_threshold,
        crowd_threshold=payload.crowd_threshold,
        enable_crowd=payload.enable_crowd,
        enable_zones=payload.enable_zones,
        enable_face_detection=payload.enable_face_detection,
        linked_camera_id=payload.linked_camera_id,
        latitude=payload.latitude,
        longitude=payload.longitude,
        location_accuracy_m=payload.location_accuracy_m,
        location_label=payload.location_label,
        actor=actor,
    )


@router.post("/stop")
def stop_live_camera_monitoring(
    actor: str = Depends(require_authorized_operator),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    return live_camera_manager.stop_monitoring(db, actor=actor)


@router.post("/disconnect")
def disconnect_live_camera(
    actor: str = Depends(require_authorized_operator),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    return live_camera_manager.disconnect(db, actor=actor)


class LiveFaceSettingsRequest(BaseModel):
    face_detection_enabled: Optional[bool] = None
    similarity_threshold: Optional[float] = Field(default=None, ge=0.20, le=0.75)


@router.get("/watchlist")
def get_live_face_watchlist(
    _: str = Depends(require_authorized_operator),
) -> Dict[str, Any]:
    st = live_camera_manager.get_status()
    return {
        "face_detection_enabled": st["face_detection_enabled"],
        "face_similarity_threshold": st["face_similarity_threshold"],
        "watchlist_count": st["watchlist_count"],
        "watchlist_targets": st["watchlist_targets"],
        "active_face_matches": st["active_face_matches"],
    }


@router.post("/watchlist")
async def add_live_face_watchlist_photos(
    photos: List[UploadFile] = File(...),
    labels_json: Optional[str] = Form(default=None),
    similarity_threshold: Optional[float] = Form(default=None, ge=0.20, le=0.75),
    actor: str = Depends(require_authorized_operator),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """Upload one or more person photos to match against live surveillance frames."""
    ensure_not_public_demo("Facial watchlist matching")
    parsed_labels: List[Optional[str]] = []
    if labels_json:
        try:
            raw_labels = json.loads(labels_json)
            if isinstance(raw_labels, list):
                parsed_labels = [str(item) if item is not None else None for item in raw_labels]
        except Exception:
            parsed_labels = [labels_json]

    items: List[Tuple[str, bytes, Optional[str]]] = []
    for idx, photo in enumerate(photos):
        raw_bytes = await photo.read()
        lbl = parsed_labels[idx] if idx < len(parsed_labels) else None
        items.append((photo.filename or f"person_{idx + 1}.jpg", raw_bytes, lbl))

    return await run_in_threadpool(
        live_camera_manager.add_watchlist_targets,
        db,
        items,
        similarity_threshold=similarity_threshold,
        actor=actor,
    )


@router.patch("/watchlist/settings")
def update_live_face_watchlist_settings(
    payload: LiveFaceSettingsRequest,
    _: str = Depends(require_authorized_operator),
) -> Dict[str, Any]:
    ensure_not_public_demo("Facial watchlist matching")
    return live_camera_manager.update_face_settings(
        face_detection_enabled=payload.face_detection_enabled,
        similarity_threshold=payload.similarity_threshold,
    )


@router.delete("/watchlist/{target_id}")
def remove_live_face_watchlist_photo(
    target_id: str,
    actor: str = Depends(require_authorized_operator),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    return live_camera_manager.remove_watchlist_target(db, target_id, actor=actor)


@router.delete("/watchlist")
def clear_live_face_watchlist(
    actor: str = Depends(require_authorized_operator),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    return live_camera_manager.clear_watchlist(db, actor=actor)


@router.post("/watchlist/silence")
def silence_live_face_alarm(
    actor: str = Depends(require_authorized_operator),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """Silence active facial watchlist alarm and move open live face incidents to under_review."""
    return live_camera_manager.silence_face_alarm(db, actor=actor)


class LiveCrowdSettingsRequest(BaseModel):
    crowd_threshold: Optional[int] = Field(default=None, ge=1, le=500)
    enable_crowd: Optional[bool] = None
    confidence_threshold: Optional[float] = Field(default=None, ge=0.1, le=0.95)


@router.patch("/crowd/settings")
def update_live_crowd_settings(
    payload: LiveCrowdSettingsRequest,
    _: str = Depends(require_authorized_operator),
) -> Dict[str, Any]:
    """Adjust live crowd count limit and detection sensitivity while streaming."""
    return live_camera_manager.update_crowd_settings(
        crowd_threshold=payload.crowd_threshold,
        enable_crowd=payload.enable_crowd,
        confidence_threshold=payload.confidence_threshold,
    )


class LiveCameraLocationRequest(BaseModel):
    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)
    accuracy_m: Optional[float] = Field(default=None, ge=0.0, le=100000.0)
    location_label: Optional[str] = Field(default=None, max_length=180)


@router.patch("/location")
def update_live_camera_location(
    payload: LiveCameraLocationRequest,
    actor: str = Depends(require_authorized_operator),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """Sync operator/device live GPS coordinates to the live camera and active geospatial incidents."""
    ensure_not_public_demo("Live GPS location tracking")
    return live_camera_manager.update_live_location(
        db,
        latitude=payload.latitude,
        longitude=payload.longitude,
        accuracy_m=payload.accuracy_m,
        location_label=payload.location_label,
        actor=actor,
    )


@router.post("/crowd/silence")
def silence_live_crowd_alarm(
    actor: str = Depends(require_authorized_operator),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """Silence active live crowd threshold alarm and move open crowd incidents to under_review."""
    return live_camera_manager.silence_crowd_alarm(db, actor=actor)


@router.get("/frame.jpg")
def read_latest_live_frame(
    _: str = Depends(require_authorized_operator),
) -> Response:
    _, jpg, _ = live_camera_manager.get_latest_frame_packet(timeout_sec=0.05)
    if jpg is None:
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    return Response(content=jpg, media_type="image/jpeg")


def _mjpeg_generator():
    last_seq = -1
    while True:
        st = live_camera_manager.get_status()
        if st["connection_status"] != "connected":
            break
        seq, jpg, _ = live_camera_manager.get_latest_frame_packet(last_seen_seq=last_seq, timeout_sec=0.4)
        if jpg is not None and seq != last_seq:
            last_seq = seq
            yield (
                b"--frame\r\n"
                b"Content-Type: image/jpeg\r\n\r\n" + jpg + b"\r\n"
            )


@router.get("/stream")
def stream_live_mjpeg(
    _: str = Depends(require_authorized_operator),
) -> StreamingResponse:
    """Authorized MJPEG backup stream for live processed frames."""
    ensure_not_public_demo("Live surveillance camera stream")
    return StreamingResponse(
        _mjpeg_generator(),
        media_type="multipart/x-mixed-replace; boundary=frame",
    )
