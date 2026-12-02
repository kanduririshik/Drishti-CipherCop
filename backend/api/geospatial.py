from typing import Any, Dict
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from database.session import get_db
from services.geospatial_service import (
    get_geospatial_cameras,
    get_geospatial_incidents,
    get_geospatial_zones,
)

router = APIRouter(prefix="/geospatial", tags=["Geospatial Intelligence"])


@router.get("/cameras")
def read_geospatial_cameras(db: Session = Depends(get_db)) -> Dict[str, Any]:
    return get_geospatial_cameras(db)


@router.get("/incidents")
def read_geospatial_incidents(db: Session = Depends(get_db)) -> Dict[str, Any]:
    return get_geospatial_incidents(db)


@router.get("/zones")
def read_geospatial_zones(db: Session = Depends(get_db)) -> Dict[str, Any]:
    return get_geospatial_zones(db)
