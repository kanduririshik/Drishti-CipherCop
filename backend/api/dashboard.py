from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from database.session import get_db
from services.dashboard_service import get_dashboard_summary
from utils.schemas import DashboardSummaryRead

router = APIRouter(prefix="/dashboard", tags=["Command Dashboard"])


@router.get("/summary", response_model=DashboardSummaryRead)
def read_dashboard_summary(db: Session = Depends(get_db)) -> DashboardSummaryRead:
    """Return aggregated metrics, breakdowns, and recent activity for Command Dashboard."""
    return get_dashboard_summary(db)
