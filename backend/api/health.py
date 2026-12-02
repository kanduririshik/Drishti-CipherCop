from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from database.session import get_db
from services.health_service import get_system_health
from utils.schemas import SystemHealthRead

router = APIRouter(prefix="/health", tags=["System Health"])


@router.get("", response_model=SystemHealthRead)
def read_system_health(db: Session = Depends(get_db)) -> SystemHealthRead:
    """Return live backend, SQLite, disk, and AI library health status."""
    return get_system_health(db)
