import os
from pathlib import Path
from typing import List

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_ROOT = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    """Application settings loaded from environment variables or .env file."""

    app_name: str = "Centrix Sentinel"
    app_environment: str = "PROTOTYPE"
    app_version: str = "0.2.0"
    api_prefix: str = "/api"
    api_v1_prefix: str = "/api/v1"

    host: str = "127.0.0.1"
    port: int = 8000
    cors_origins: str = (
        "http://localhost:5173,http://127.0.0.1:5173,"
        "http://localhost:5174,http://127.0.0.1:5174,"
        "http://localhost:4173,http://127.0.0.1:4173,"
        "https://drishti-portal.vercel.app,"
        "https://kanduririshik.github.io"
    )
    cors_origin_regex: str = r"^https://drishti-portal(-[a-z0-9-]+)?\.vercel\.app$"

    database_url: str = f"sqlite:///{(BACKEND_ROOT / 'database' / 'centrix_sentinel.db').as_posix()}"

    upload_dir: str = "uploads"
    processed_dir: str = "processed"
    evidence_dir: str = "evidence"
    exports_dir: str = "exports"

    max_upload_mb: int = 500
    operator_api_token: str = ""

    yolo_model_path: str = "weights/sentinel_visdrone_yolo11s.pt"
    yunet_model_path: str = "weights/face_detection_yunet_2023mar.onnx"
    sface_model_path: str = "weights/face_recognition_sface_2021dec.onnx"
    tracker_config: str = "bytetrack.yaml"
    default_confidence_threshold: float = 0.35
    default_frame_sample_rate: int = 2
    heatmap_grid_rows: int = 8
    heatmap_grid_cols: int = 12

    seed_demo_data: bool = True
    prewarm_yolo: bool = False
    public_demo_mode: bool = Field(
        default_factory=lambda: os.getenv("RENDER", "").strip().lower() in ("1", "true", "yes")
    )

    model_config = SettingsConfigDict(
        env_file=str(BACKEND_ROOT / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def cors_origin_list(self) -> List[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def max_upload_bytes(self) -> int:
        return self.max_upload_mb * 1024 * 1024

    @property
    def upload_path(self) -> Path:
        return BACKEND_ROOT / self.upload_dir

    @property
    def processed_path(self) -> Path:
        return BACKEND_ROOT / self.processed_dir

    @property
    def evidence_path(self) -> Path:
        return BACKEND_ROOT / self.evidence_dir

    @property
    def exports_path(self) -> Path:
        return BACKEND_ROOT / self.exports_dir

    @property
    def resolved_yolo_path(self) -> Path:
        candidate = Path(self.yolo_model_path)
        return candidate if candidate.is_absolute() else BACKEND_ROOT / candidate

    @property
    def resolved_yunet_path(self) -> Path:
        candidate = Path(self.yunet_model_path)
        return candidate if candidate.is_absolute() else BACKEND_ROOT / candidate

    @property
    def resolved_sface_path(self) -> Path:
        candidate = Path(self.sface_model_path)
        return candidate if candidate.is_absolute() else BACKEND_ROOT / candidate

    @property
    def face_scans_path(self) -> Path:
        return self.evidence_path / "face_scans"

    @property
    def crowd_scans_path(self) -> Path:
        return self.evidence_path / "crowd_scans"

    def ensure_directories(self) -> None:
        """Create required runtime storage directories if missing."""
        for path in (
            BACKEND_ROOT / "database",
            self.upload_path,
            self.processed_path,
            self.evidence_path,
            self.face_scans_path,
            self.crowd_scans_path,
            self.exports_path,
        ):
            path.mkdir(parents=True, exist_ok=True)


settings = Settings()
