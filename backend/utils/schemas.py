from datetime import datetime
from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, ConfigDict, Field


# ---------- Camera Schemas ----------
class CameraBase(BaseModel):
    code: str = Field(..., min_length=3, max_length=32, description="Unique camera identifier")
    name: str = Field(..., min_length=3, max_length=120)
    sector: str = Field(..., min_length=2, max_length=100)
    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)
    altitude_m: float = Field(default=120.0, ge=0.0, le=5000.0)
    stream_type: str = Field(default="UAV Aerial Feed", min_length=2, max_length=40)
    status: Literal["online", "standby", "maintenance", "offline"] = "online"
    resolution: str = Field(default="1920x1080", max_length=32)
    fps: float = Field(default=30.0, gt=0.0, le=120.0)


class CameraCreate(CameraBase):
    pass


class CameraUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=3, max_length=120)
    sector: Optional[str] = Field(default=None, min_length=2, max_length=100)
    latitude: Optional[float] = Field(default=None, ge=-90.0, le=90.0)
    longitude: Optional[float] = Field(default=None, ge=-180.0, le=180.0)
    altitude_m: Optional[float] = Field(default=None, ge=0.0, le=5000.0)
    stream_type: Optional[str] = Field(default=None, min_length=2, max_length=40)
    status: Optional[Literal["online", "standby", "maintenance", "offline"]] = None
    resolution: Optional[str] = Field(default=None, max_length=32)
    fps: Optional[float] = Field(default=None, gt=0.0, le=120.0)


class CameraRead(CameraBase):
    model_config = ConfigDict(from_attributes=True)

    id: int
    is_demo_data: bool
    created_at: datetime
    updated_at: datetime


# ---------- Zone Schemas ----------
class ZoneBase(BaseModel):
    code: str = Field(..., min_length=3, max_length=32)
    name: str = Field(..., min_length=3, max_length=120)
    zone_type: Literal["restricted", "crowd_threshold", "corridor"]
    camera_id: Optional[int] = None
    severity_default: Literal["critical", "high", "medium", "low"] = "medium"
    crowd_threshold: Optional[int] = Field(default=None, ge=1, le=10000)
    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)
    radius_m: float = Field(default=150.0, ge=10.0, le=5000.0)
    polygon_coordinates: Optional[str] = None
    polygon_geojson: Optional[str] = None
    monitored_classes: str = "person,car,truck,bus,motorcycle,bicycle"
    cooldown_seconds: float = Field(default=20.0, ge=1.0, le=3600.0)
    description: Optional[str] = None
    is_active: bool = True


class ZoneCreate(ZoneBase):
    pass


class ZoneUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=3, max_length=120)
    zone_type: Optional[Literal["restricted", "crowd_threshold", "corridor"]] = None
    camera_id: Optional[int] = None
    severity_default: Optional[Literal["critical", "high", "medium", "low"]] = None
    crowd_threshold: Optional[int] = Field(default=None, ge=1, le=10000)
    latitude: Optional[float] = Field(default=None, ge=-90.0, le=90.0)
    longitude: Optional[float] = Field(default=None, ge=-180.0, le=180.0)
    radius_m: Optional[float] = Field(default=None, ge=10.0, le=5000.0)
    polygon_coordinates: Optional[str] = None
    polygon_geojson: Optional[str] = None
    monitored_classes: Optional[str] = None
    cooldown_seconds: Optional[float] = Field(default=None, ge=1.0, le=3600.0)
    description: Optional[str] = None
    is_active: Optional[bool] = None


class ZoneRead(ZoneBase):
    model_config = ConfigDict(from_attributes=True)

    id: int
    is_demo_data: bool
    created_at: datetime
    updated_at: datetime


# ---------- Video & Processing Job Schemas ----------
class VideoJobRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    job_code: str
    title: str
    camera_id: Optional[int]
    original_filename: str
    stored_filename: str
    file_path: str
    processed_path: Optional[str]
    file_size_bytes: int
    content_type: str
    duration_sec: Optional[float]
    fps: Optional[float]
    width: Optional[int]
    height: Optional[int]
    frame_count: Optional[int]
    status: str
    progress_pct: int
    stage_label: str
    confidence_threshold: float
    frame_sample_rate: int
    enable_tracking: bool
    enable_crowd_density: bool
    enable_zone_monitoring: bool
    detections_summary: Optional[str]
    heatmap_data: Optional[str]
    error_message: Optional[str]
    is_demo_data: bool
    created_at: datetime
    updated_at: datetime


class ProcessStartRequest(BaseModel):
    confidence_threshold: Optional[float] = Field(default=None, ge=0.1, le=0.95)
    frame_sample_rate: Optional[int] = Field(default=None, ge=1, le=30)
    enable_tracking: Optional[bool] = None
    enable_crowd_density: Optional[bool] = None
    enable_zone_monitoring: Optional[bool] = None
    crowd_threshold_override: Optional[int] = Field(default=None, ge=1, le=5000)
    persistence_duration_sec: Optional[float] = Field(default=None, ge=0.0, le=120.0)


class ProcessingJobRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    job_code: str
    video_id: int
    status: str
    progress: int
    current_frame: int
    total_frames: int
    processed_frames: int
    processing_fps: float
    avg_frame_time_ms: float
    detection_count: int
    error_message: Optional[str]
    started_at: Optional[datetime]
    completed_at: Optional[datetime]
    created_at: datetime


class DetectionRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    video_id: int
    job_id: Optional[int]
    frame_number: int
    timestamp_sec: float
    object_class: str
    confidence: float
    tracking_id: Optional[int]
    bounding_box: str
    center_point: Optional[str]
    created_at: datetime


# ---------- Alert Rule Schemas ----------
class AlertRuleCreate(BaseModel):
    rule_code: str = Field(..., min_length=3, max_length=40)
    rule_name: str = Field(..., min_length=3, max_length=120)
    rule_type: Literal[
        "CROWD_THRESHOLD_EXCEEDED",
        "RESTRICTED_ZONE_ENTRY",
        "HIGH_CROWD_DENSITY",
        "FACE_WATCHLIST_MATCH",
        "SYSTEM_PROCESSING_ERROR",
    ]
    threshold: float = Field(default=1.0, ge=0.0)
    persistence_duration: float = Field(default=2.0, ge=0.0)
    cooldown_duration: float = Field(default=20.0, ge=0.0)
    severity: Literal["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFORMATIONAL"] = "HIGH"
    enabled: bool = True
    camera_id: Optional[int] = None
    zone_id: Optional[int] = None


class AlertRuleUpdate(BaseModel):
    rule_name: Optional[str] = Field(default=None, min_length=3, max_length=120)
    threshold: Optional[float] = Field(default=None, ge=0.0)
    persistence_duration: Optional[float] = Field(default=None, ge=0.0)
    cooldown_duration: Optional[float] = Field(default=None, ge=0.0)
    severity: Optional[Literal["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFORMATIONAL"]] = None
    enabled: Optional[bool] = None
    camera_id: Optional[int] = None
    zone_id: Optional[int] = None


class AlertRuleRead(AlertRuleCreate):
    model_config = ConfigDict(from_attributes=True)

    id: int
    is_demo_data: bool
    created_at: datetime
    updated_at: datetime


# ---------- Incident & Review Schemas ----------
class IncidentCreate(BaseModel):
    title: str = Field(..., min_length=4, max_length=180)
    category: Literal[
        "crowd_threshold",
        "restricted_zone",
        "traffic_congestion",
        "perimeter_activity",
        "unattended_object",
        "CROWD_THRESHOLD_EXCEEDED",
        "RESTRICTED_ZONE_ENTRY",
        "HIGH_CROWD_DENSITY",
        "FACE_WATCHLIST_MATCH",
        "SYSTEM_PROCESSING_ERROR",
    ]
    priority: Literal["critical", "high", "medium", "low", "informational"] = "medium"
    priority_score: int = Field(default=50, ge=0, le=100)
    camera_id: Optional[int] = None
    zone_id: Optional[int] = None
    video_job_id: Optional[int] = None
    rule_triggered: Optional[str] = None
    tracking_id: Optional[int] = None
    observable_condition: str = Field(..., min_length=8)
    ai_summary: str = Field(..., min_length=8)
    confidence_score: float = Field(default=0.75, ge=0.0, le=1.0)
    object_count: int = Field(default=1, ge=0)
    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)
    frame_number: Optional[int] = Field(default=None, ge=0)
    frame_timestamp_sec: Optional[float] = Field(default=None, ge=0.0)


class IncidentReviewUpdate(BaseModel):
    status: Literal["open", "under_review", "verified", "dismissed", "resolved"]
    operator_notes: str = Field(..., min_length=3, max_length=2000)
    reviewed_by: str = Field(default="Duty Operator", min_length=2, max_length=100)


class OperatorReviewRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    incident_id: int
    review_status: str
    reviewer: str
    remarks: Optional[str]
    reviewed_at: datetime


class IncidentRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    incident_code: str
    title: str
    category: str
    priority: str
    priority_score: int
    status: str
    camera_id: Optional[int]
    zone_id: Optional[int]
    video_job_id: Optional[int]
    rule_triggered: Optional[str]
    tracking_id: Optional[int]
    observable_condition: str
    ai_summary: str
    confidence_score: float
    object_count: int
    latitude: float
    longitude: float
    frame_number: Optional[int]
    frame_timestamp_sec: Optional[float]
    evidence_path: Optional[str]
    operator_notes: Optional[str]
    reviewed_by: Optional[str]
    reviewed_at: Optional[datetime]
    is_demo_data: bool
    detected_at: datetime
    created_at: datetime
    updated_at: datetime


# ---------- Audit Log Schemas ----------
class AuditLogRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    actor: str
    actor_role: str
    action: str
    resource_type: str
    resource_id: Optional[str]
    details: str
    severity: str
    is_demo_data: bool
    created_at: datetime


# ---------- Health & Dashboard Schemas ----------
class DependencyStatus(BaseModel):
    name: str
    available: bool
    version: Optional[str] = None
    detail: Optional[str] = None


class SystemHealthRead(BaseModel):
    status: Literal["healthy", "degraded"]
    app_name: str
    environment: str
    version: str
    database_connected: bool
    uptime_seconds: float
    disk_free_gb: float
    dependencies: List[DependencyStatus]
    timestamp: datetime


class DashboardSummaryRead(BaseModel):
    total_cameras: int
    online_cameras: int
    active_zones: int
    total_video_jobs: int
    open_incidents: int
    critical_incidents: int
    verified_incidents: int
    total_incidents: int
    has_demo_data: bool
    incidents_by_priority: List[Dict[str, Any]]
    incidents_by_category: List[Dict[str, Any]]
    incidents_by_status: List[Dict[str, Any]]
    recent_incidents: List[IncidentRead]
    recent_audit_logs: List[AuditLogRead]


# ---------- Operator Auth Schemas ----------
class OperatorRegisterRequest(BaseModel):
    username: str = Field(..., min_length=3, max_length=64, pattern=r"^[A-Za-z0-9._-]+$")
    full_name: str = Field(..., min_length=3, max_length=120)
    role: Literal[
        "Command Operations Analyst",
        "Shift Commander",
        "Geospatial Intelligence Officer",
        "Surveillance Reviewer",
    ] = "Command Operations Analyst"
    badge_code: Optional[str] = Field(default=None, max_length=32)
    password: str = Field(..., min_length=6, max_length=128)


class OperatorLoginRequest(BaseModel):
    username: str = Field(..., min_length=2, max_length=64)
    password: str = Field(..., min_length=1, max_length=128)


class OperatorRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    username: str
    full_name: str
    badge_code: str
    role: str
    is_active: bool
    is_demo_data: bool
    last_login_at: Optional[datetime]
    created_at: datetime
