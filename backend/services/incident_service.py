import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.config import settings
from models.incident import Incident
from models.operator_review import OperatorReview
from services.audit_service import record_audit_log
from utils.schemas import IncidentCreate, IncidentReviewUpdate


def list_incidents(
    db: Session,
    *,
    status_filter: Optional[str] = None,
    priority_filter: Optional[str] = None,
    category_filter: Optional[str] = None,
    camera_id: Optional[int] = None,
    date_from: Optional[datetime] = None,
    date_to: Optional[datetime] = None,
    search: Optional[str] = None,
    limit: int = 100,
    offset: int = 0,
) -> List[Incident]:
    """Return incident records with chronological ordering, filters, and pagination."""
    query = db.query(Incident)
    if settings.public_demo_mode:
        query = query.filter(Incident.is_demo_data.is_(True))
    if status_filter:
        query = query.filter(Incident.status == status_filter.lower())
    if priority_filter:
        query = query.filter(Incident.priority == priority_filter.lower())
    if category_filter:
        query = query.filter(Incident.category == category_filter)
    if camera_id is not None:
        query = query.filter(Incident.camera_id == camera_id)
    if date_from is not None:
        query = query.filter(Incident.detected_at >= date_from)
    if date_to is not None:
        query = query.filter(Incident.detected_at <= date_to)
    if search:
        term = f"%{search.strip()}%"
        query = query.filter(
            Incident.incident_code.ilike(term)
            | Incident.title.ilike(term)
            | Incident.observable_condition.ilike(term)
        )
    return (
        query.order_by(Incident.detected_at.desc(), Incident.id.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )


def get_incident_timeline(
    db: Session,
    *,
    severity: Optional[str] = None,
    category: Optional[str] = None,
    camera_id: Optional[int] = None,
    date_from: Optional[datetime] = None,
    date_to: Optional[datetime] = None,
    search: Optional[str] = None,
    page: int = 1,
    page_size: int = 20,
) -> Dict[str, Any]:
    """Return paginated chronological incident timeline with video seek timestamps."""
    query = db.query(Incident)
    if settings.public_demo_mode:
        query = query.filter(Incident.is_demo_data.is_(True))
    if severity:
        query = query.filter(Incident.priority == severity.lower())
    if category:
        query = query.filter(Incident.category == category)
    if camera_id is not None:
        query = query.filter(Incident.camera_id == camera_id)
    if date_from is not None:
        query = query.filter(Incident.detected_at >= date_from)
    if date_to is not None:
        query = query.filter(Incident.detected_at <= date_to)
    if search:
        term = f"%{search.strip()}%"
        query = query.filter(
            Incident.incident_code.ilike(term)
            | Incident.title.ilike(term)
            | Incident.observable_condition.ilike(term)
        )

    total = query.count()
    offset = (max(1, page) - 1) * page_size
    items = (
        query.order_by(Incident.detected_at.desc(), Incident.id.desc())
        .offset(offset)
        .limit(page_size)
        .all()
    )

    timeline_items = [
        {
            "id": inc.id,
            "incident_code": inc.incident_code,
            "title": inc.title,
            "category": inc.category,
            "severity": inc.priority.upper(),
            "status": inc.status,
            "camera_id": inc.camera_id,
            "video_id": inc.video_job_id,
            "video_seek_timestamp_sec": inc.frame_timestamp_sec,
            "frame_number": inc.frame_number,
            "evidence_path": inc.evidence_path,
            "rule_triggered": inc.rule_triggered,
            "ai_summary": inc.ai_summary,
            "detected_at": inc.detected_at,
            "is_demo_data": inc.is_demo_data,
        }
        for inc in items
    ]
    return {
        "page": page,
        "page_size": page_size,
        "total": total,
        "items": timeline_items,
    }


def get_incident_or_404(db: Session, incident_id: int) -> Incident:
    query = db.query(Incident).filter(Incident.id == incident_id)
    if settings.public_demo_mode:
        query = query.filter(Incident.is_demo_data.is_(True))
    incident = query.first()
    if not incident:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Incident not found.")
    return incident


def create_incident(db: Session, payload: IncidentCreate, actor: str = "System Pipeline") -> Incident:
    code = f"INC-2026-{uuid.uuid4().hex[:6].upper()}"
    incident = Incident(
        incident_code=code,
        **payload.model_dump(),
        status="open",
        is_demo_data=False,
    )
    db.add(incident)
    db.commit()
    db.refresh(incident)

    record_audit_log(
        db,
        actor=actor,
        actor_role="Platform Service",
        action="INCIDENT_CREATED",
        resource_type="incident",
        resource_id=incident.incident_code,
        details=f"Recorded observable condition ({incident.priority}): {incident.title}",
        severity="warning" if incident.priority in ("high", "critical") else "info",
    )
    return incident


def review_incident(
    db: Session,
    incident_id: int,
    payload: IncidentReviewUpdate,
) -> Incident:
    """Apply human operator review decision, persist OperatorReview record, and write AuditLog."""
    incident = get_incident_or_404(db, incident_id)
    previous_status = incident.status
    now = datetime.now(timezone.utc)

    incident.status = payload.status
    incident.operator_notes = payload.operator_notes
    incident.reviewed_by = payload.reviewed_by
    incident.reviewed_at = now

    review_record = OperatorReview(
        incident_id=incident.id,
        review_status=payload.status,
        reviewer=payload.reviewed_by,
        remarks=payload.operator_notes,
        reviewed_at=now,
    )
    db.add(review_record)
    db.commit()
    db.refresh(incident)

    severity = "critical" if payload.status == "verified" and incident.priority == "critical" else "info"
    record_audit_log(
        db,
        actor=payload.reviewed_by,
        action=f"INCIDENT_{payload.status.upper()}",
        resource_type="incident",
        resource_id=incident.incident_code,
        details=(
            f"Human operator transitioned {incident.incident_code} from '{previous_status}' "
            f"to '{payload.status}'. Notes: {payload.operator_notes}"
        ),
        severity=severity,
        is_demo_data=incident.is_demo_data,
    )
    return incident


def list_incident_reviews(db: Session, incident_id: int) -> List[OperatorReview]:
    get_incident_or_404(db, incident_id)
    return (
        db.query(OperatorReview)
        .filter(OperatorReview.incident_id == incident_id)
        .order_by(OperatorReview.reviewed_at.desc())
        .all()
    )
