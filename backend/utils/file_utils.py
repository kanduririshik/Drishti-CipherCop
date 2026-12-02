import re
import uuid
from pathlib import Path
from typing import Dict, Optional

ALLOWED_VIDEO_EXTENSIONS = {".mp4", ".avi", ".mov", ".mkv", ".webm"}
ALLOWED_VIDEO_MIME_PREFIXES = ("video/", "application/octet-stream")


def sanitize_filename(filename: str) -> str:
    """Return a filesystem-safe filename preserving extension."""
    cleaned = Path(filename).name
    stem = re.sub(r"[^A-Za-z0-9._-]+", "_", Path(cleaned).stem).strip("._") or "surveillance_clip"
    suffix = Path(cleaned).suffix.lower()
    return f"{stem}{suffix}"


def build_unique_filename(original_filename: str) -> str:
    """Create a unique stored filename using a short UUID prefix."""
    safe_name = sanitize_filename(original_filename)
    prefix = uuid.uuid4().hex[:10]
    return f"{prefix}_{safe_name}"


def validate_video_extension(filename: str) -> bool:
    """Check whether the uploaded file has a supported video extension."""
    return Path(filename).suffix.lower() in ALLOWED_VIDEO_EXTENSIONS


def validate_video_content_type(content_type: Optional[str]) -> bool:
    """Validate uploaded content type while allowing generic binary streams."""
    if not content_type:
        return True
    lowered = content_type.lower().split(";")[0].strip()
    return any(lowered.startswith(prefix) for prefix in ALLOWED_VIDEO_MIME_PREFIXES)


def resolve_safe_path(base_dir: Path, relative_or_name: str) -> Path:
    """Prevent directory traversal by asserting resolved path stays inside base_dir."""
    base_resolved = base_dir.resolve()
    target = (base_resolved / Path(relative_or_name).name).resolve()
    if base_resolved not in target.parents and target != base_resolved:
        raise ValueError("Unsafe file path outside permitted storage directory.")
    return target


def extract_video_metadata(file_path: Path) -> Dict[str, Optional[float | int]]:
    """Inspect video metadata using OpenCV and verify at least one readable frame."""
    metadata: Dict[str, Optional[float | int]] = {
        "duration_sec": None,
        "fps": None,
        "width": None,
        "height": None,
        "frame_count": None,
        "is_readable": False,
    }
    try:
        import cv2  # type: ignore

        capture = cv2.VideoCapture(str(file_path))
        if not capture.isOpened():
            capture.release()
            return metadata

        fps = float(capture.get(cv2.CAP_PROP_FPS) or 0.0)
        frame_count = int(capture.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        width = int(capture.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
        height = int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
        ok, _ = capture.read()
        capture.release()

        duration_sec = round(frame_count / fps, 2) if fps > 0 and frame_count > 0 else None
        metadata["fps"] = round(fps, 2) if fps > 0 else None
        metadata["frame_count"] = frame_count if frame_count > 0 else None
        metadata["width"] = width if width > 0 else None
        metadata["height"] = height if height > 0 else None
        metadata["duration_sec"] = duration_sec
        metadata["is_readable"] = bool(ok and width > 0 and height > 0)
    except Exception:
        return metadata

    return metadata
