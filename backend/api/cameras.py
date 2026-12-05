from typing import List, Optional
from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.config import settings
from database.session import get_db
from models.incident import Incident
from models.video_job import VideoJob
from services.camera_service import create_camera, delete_camera, get_camera_or_404, list_cameras, update_camera
from utils.auth import ensure_not_public_demo, get_operator_context
from utils.schemas import CameraCreate, CameraRead, CameraUpdate, IncidentRead, VideoJobRead

router = APIRouter(prefix="/cameras", tags=["Camera Management"])


@router.get("", response_model=List[CameraRead])
def read_cameras(
    status_filter: Optional[str] = Query(default=None, alias="status"),
    search: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
) -> List[CameraRead]:
    return list_cameras(db, status_filter=status_filter, search=search)


@router.get("/{camera_id}", response_model=CameraRead)
def read_camera(camera_id: int, db: Session = Depends(get_db)) -> CameraRead:
    return get_camera_or_404(db, camera_id)


@router.get("/{camera_id}/recordings", response_model=List[VideoJobRead])
def read_camera_recordings(camera_id: int, db: Session = Depends(get_db)) -> List[VideoJobRead]:
    get_camera_or_404(db, camera_id)
    query = db.query(VideoJob).filter(VideoJob.camera_id == camera_id)
    if settings.public_demo_mode:
        query = query.filter(VideoJob.is_demo_data.is_(True))
    return query.order_by(VideoJob.created_at.desc()).all()


@router.get("/{camera_id}/incidents", response_model=List[IncidentRead])
def read_camera_incidents(camera_id: int, db: Session = Depends(get_db)) -> List[IncidentRead]:
    get_camera_or_404(db, camera_id)
    query = db.query(Incident).filter(Incident.camera_id == camera_id)
    if settings.public_demo_mode:
        query = query.filter(Incident.is_demo_data.is_(True))
    return query.order_by(Incident.detected_at.desc()).all()


@router.post("", response_model=CameraRead, status_code=status.HTTP_201_CREATED)
def register_camera(
    payload: CameraCreate,
    actor: str = Depends(get_operator_context),
    db: Session = Depends(get_db),
) -> CameraRead:
    ensure_not_public_demo("Camera registration")
    return create_camera(db, payload, actor=actor)


@router.patch("/{camera_id}", response_model=CameraRead)
def patch_camera(
    camera_id: int,
    payload: CameraUpdate,
    actor: str = Depends(get_operator_context),
    db: Session = Depends(get_db),
) -> CameraRead:
    ensure_not_public_demo("Camera configuration update")
    return update_camera(db, camera_id, payload, actor=actor)


@router.delete("/{camera_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_camera(
    camera_id: int,
    actor: str = Depends(get_operator_context),
    db: Session = Depends(get_db),
) -> None:
    ensure_not_public_demo("Camera deletion")
    delete_camera(db, camera_id, actor=actor)
