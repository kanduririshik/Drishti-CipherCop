from typing import List, Optional
from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from database.session import get_db
from services.zone_service import create_zone, delete_zone, get_zone_or_404, list_zones, update_zone
from utils.auth import ensure_not_public_demo, get_operator_context
from utils.schemas import ZoneCreate, ZoneRead, ZoneUpdate

router = APIRouter(prefix="/zones", tags=["Zone Configuration"])


@router.get("", response_model=List[ZoneRead])
def read_zones(
    zone_type: Optional[str] = Query(default=None),
    active_only: Optional[bool] = Query(default=None),
    camera_id: Optional[int] = Query(default=None),
    search: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
) -> List[ZoneRead]:
    return list_zones(
        db, zone_type=zone_type, active_only=active_only, camera_id=camera_id, search=search
    )


@router.get("/{zone_id}", response_model=ZoneRead)
def read_zone(zone_id: int, db: Session = Depends(get_db)) -> ZoneRead:
    return get_zone_or_404(db, zone_id)


@router.post("", response_model=ZoneRead, status_code=status.HTTP_201_CREATED)
def add_zone(
    payload: ZoneCreate,
    actor: str = Depends(get_operator_context),
    db: Session = Depends(get_db),
) -> ZoneRead:
    ensure_not_public_demo("Zone creation")
    return create_zone(db, payload, actor=actor)


@router.patch("/{zone_id}", response_model=ZoneRead)
def patch_zone(
    zone_id: int,
    payload: ZoneUpdate,
    actor: str = Depends(get_operator_context),
    db: Session = Depends(get_db),
) -> ZoneRead:
    ensure_not_public_demo("Zone modification")
    return update_zone(db, zone_id, payload, actor=actor)


@router.delete("/{zone_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_zone(
    zone_id: int,
    actor: str = Depends(get_operator_context),
    db: Session = Depends(get_db),
) -> None:
    ensure_not_public_demo("Zone deletion")
    delete_zone(db, zone_id, actor=actor)
