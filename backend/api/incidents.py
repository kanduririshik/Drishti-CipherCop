from datetime import datetime
from typing import Any, Dict, List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from database.session import get_db
from services.evidence_service import resolve_evidence_file
from services.incident_service import (
    create_incident,
    get_incident_or_404,
    get_incident_timeline,
    list_incident_reviews,
    list_incidents,
    review_incident,
)
from utils.auth import ensure_not_public_demo, get_operator_context
from utils.schemas import IncidentCreate, IncidentRead, IncidentReviewUpdate, OperatorReviewRead

router = APIRouter(prefix="/incidents", tags=["Incident Management"])


@router.get("", response_model=List[IncidentRead])
def read_incidents(
    status_filter: Optional[str] = Query(default=None, alias="status"),
    priority: Optional[str] = Query(default=None),
    category: Optional[str] = Query(default=None),
    camera_id: Optional[int] = Query(default=None),
    date_from: Optional[datetime] = Query(default=None),
    date_to: Optional[datetime] = Query(default=None),
    search: Optional[str] = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> List[IncidentRead]:
    return list_incidents(
        db,
        status_filter=status_filter,
        priority_filter=priority,
        category_filter=category,
        camera_id=camera_id,
        date_from=date_from,
        date_to=date_to,
        search=search,
        limit=limit,
        offset=offset,
    )


@router.get("/timeline")
def read_incident_timeline(
    severity: Optional[str] = Query(default=None),
    category: Optional[str] = Query(default=None),
    camera_id: Optional[int] = Query(default=None),
    date_from: Optional[datetime] = Query(default=None),
    date_to: Optional[datetime] = Query(default=None),
    search: Optional[str] = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """Chronological paginated incident timeline including video seek timestamps."""
    return get_incident_timeline(
        db,
        severity=severity,
        category=category,
        camera_id=camera_id,
        date_from=date_from,
        date_to=date_to,
        search=search,
        page=page,
        page_size=page_size,
    )


@router.get("/{incident_id}", response_model=IncidentRead)
def read_incident(incident_id: int, db: Session = Depends(get_db)) -> IncidentRead:
    return get_incident_or_404(db, incident_id)


@router.get("/{incident_id}/reviews", response_model=List[OperatorReviewRead])
def read_incident_reviews(incident_id: int, db: Session = Depends(get_db)) -> List[OperatorReviewRead]:
    return list_incident_reviews(db, incident_id)


@router.get("/{incident_id}/evidence")
def read_incident_evidence(incident_id: int, db: Session = Depends(get_db)) -> FileResponse:
    incident = get_incident_or_404(db, incident_id)
    if not incident.evidence_path:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No captured evidence frame associated with this incident.",
        )
    try:
        path = resolve_evidence_file(incident.evidence_path)
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return FileResponse(path=str(path), media_type="image/jpeg", filename=path.name)


@router.post("", response_model=IncidentRead, status_code=status.HTTP_201_CREATED)
def add_incident(
    payload: IncidentCreate,
    actor: str = Depends(get_operator_context),
    db: Session = Depends(get_db),
) -> IncidentRead:
    ensure_not_public_demo("Manual incident creation")
    return create_incident(db, payload, actor=actor)


@router.patch("/{incident_id}/review", response_model=IncidentRead)
def submit_incident_review(
    incident_id: int,
    payload: IncidentReviewUpdate,
    _: str = Depends(get_operator_context),
    db: Session = Depends(get_db),
) -> IncidentRead:
    """Human-in-the-loop operator decision endpoint."""
    return review_incident(db, incident_id, payload)
