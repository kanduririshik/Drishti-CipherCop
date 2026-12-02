from datetime import datetime
from typing import Optional
from fastapi import APIRouter, Depends, Query
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from database.session import get_db
from services.reporting_service import generate_csv_report, generate_pdf_report
from utils.auth import get_operator_context

router = APIRouter(prefix="/reports", tags=["Report Generation"])


@router.get("/csv")
def export_csv_report(
    severity: Optional[str] = Query(default=None),
    category: Optional[str] = Query(default=None),
    camera_id: Optional[int] = Query(default=None),
    date_from: Optional[datetime] = Query(default=None),
    date_to: Optional[datetime] = Query(default=None),
    actor: str = Depends(get_operator_context),
    db: Session = Depends(get_db),
) -> FileResponse:
    path = generate_csv_report(
        db,
        severity=severity,
        category=category,
        camera_id=camera_id,
        date_from=date_from,
        date_to=date_to,
        actor=actor,
    )
    return FileResponse(path=str(path), media_type="text/csv", filename=path.name)


@router.get("/pdf")
def export_pdf_report(
    severity: Optional[str] = Query(default=None),
    category: Optional[str] = Query(default=None),
    camera_id: Optional[int] = Query(default=None),
    date_from: Optional[datetime] = Query(default=None),
    date_to: Optional[datetime] = Query(default=None),
    actor: str = Depends(get_operator_context),
    db: Session = Depends(get_db),
) -> FileResponse:
    path = generate_pdf_report(
        db,
        severity=severity,
        category=category,
        camera_id=camera_id,
        date_from=date_from,
        date_to=date_to,
        actor=actor,
    )
    return FileResponse(path=str(path), media_type="application/pdf", filename=path.name)
