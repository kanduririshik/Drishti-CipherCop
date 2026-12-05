from typing import List, Optional
from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.config import settings
from models.camera import Camera
from services.audit_service import record_audit_log
from utils.schemas import CameraCreate, CameraUpdate


def list_cameras(
    db: Session,
    *,
    status_filter: Optional[str] = None,
    search: Optional[str] = None,
) -> List[Camera]:
    """Return configured cameras with optional status and text filters."""
    query = db.query(Camera)
    if settings.public_demo_mode:
        query = query.filter(Camera.is_demo_data.is_(True))
    if status_filter:
        query = query.filter(Camera.status == status_filter)
    if search:
        term = f"%{search.strip()}%"
        query = query.filter(
            Camera.code.ilike(term) | Camera.name.ilike(term) | Camera.sector.ilike(term)
        )
    return query.order_by(Camera.id.asc()).all()


def get_camera_or_404(db: Session, camera_id: int) -> Camera:
    query = db.query(Camera).filter(Camera.id == camera_id)
    if settings.public_demo_mode:
        query = query.filter(Camera.is_demo_data.is_(True))
    camera = query.first()
    if not camera:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Camera not found.")
    return camera


def create_camera(db: Session, payload: CameraCreate, actor: str = "Duty Operator") -> Camera:
    existing = db.query(Camera).filter(Camera.code == payload.code).first()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Camera code '{payload.code}' already exists.",
        )
    camera = Camera(**payload.model_dump(), is_demo_data=False)
    db.add(camera)
    db.commit()
    db.refresh(camera)

    record_audit_log(
        db,
        actor=actor,
        action="CAMERA_REGISTERED",
        resource_type="camera",
        resource_id=camera.code,
        details=f"Registered camera '{camera.name}' in {camera.sector} ({camera.latitude:.4f}, {camera.longitude:.4f}).",
    )
    return camera


def update_camera(
    db: Session, camera_id: int, payload: CameraUpdate, actor: str = "Duty Operator"
) -> Camera:
    camera = get_camera_or_404(db, camera_id)
    updates = payload.model_dump(exclude_unset=True)
    for field, value in updates.items():
        setattr(camera, field, value)
    db.commit()
    db.refresh(camera)

    record_audit_log(
        db,
        actor=actor,
        action="CAMERA_UPDATED",
        resource_type="camera",
        resource_id=camera.code,
        details=f"Updated camera '{camera.name}' fields: {', '.join(updates.keys()) or 'none'}.",
    )
    return camera


def delete_camera(db: Session, camera_id: int, actor: str = "Duty Operator") -> None:
    camera = get_camera_or_404(db, camera_id)
    code = camera.code
    name = camera.name
    db.delete(camera)
    db.commit()

    record_audit_log(
        db,
        actor=actor,
        action="CAMERA_REMOVED",
        resource_type="camera",
        resource_id=code,
        details=f"Removed camera '{name}' ({code}) from registry.",
        severity="warning",
    )
