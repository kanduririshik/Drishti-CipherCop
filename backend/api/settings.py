from typing import Any, Dict
from fastapi import APIRouter

from app.config import settings

router = APIRouter(prefix="/settings", tags=["System Settings"])


@router.get("")
def read_system_settings() -> Dict[str, Any]:
    """Return non-sensitive runtime configuration for operator visibility."""
    return {
        "app_name": settings.app_name,
        "environment": settings.app_environment,
        "version": settings.app_version,
        "yolo_model_path": settings.yolo_model_path,
        "tracker_config": settings.tracker_config,
        "default_confidence_threshold": settings.default_confidence_threshold,
        "seed_demo_data": settings.seed_demo_data,
        "prewarm_yolo": settings.prewarm_yolo,
        "public_demo_mode": settings.public_demo_mode,
        "human_in_the_loop_policy": "AI identifies observable conditions. Human operators review the evidence and make decisions.",
        "storage_directories": {
            "uploads": settings.upload_dir,
            "processed": settings.processed_dir,
            "evidence": settings.evidence_dir,
            "exports": settings.exports_dir,
        },
    }
