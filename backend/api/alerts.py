from typing import List, Optional
from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from database.session import get_db
from services.alert_service import create_alert_rule, list_alert_rules, update_alert_rule
from services.incident_service import get_incident_or_404, list_incidents, review_incident
from utils.auth import ensure_not_public_demo, get_operator_context
from utils.schemas import (
    AlertRuleCreate,
    AlertRuleRead,
    AlertRuleUpdate,
    IncidentRead,
    IncidentReviewUpdate,
)

router = APIRouter(prefix="/alerts", tags=["Intelligent Alert Engine"])


@router.get("", response_model=List[IncidentRead])
def read_alerts(
    severity: Optional[str] = Query(default=None),
    category: Optional[str] = Query(default=None),
    status_filter: Optional[str] = Query(default=None, alias="status"),
    camera_id: Optional[int] = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    db: Session = Depends(get_db),
) -> List[IncidentRead]:
    """List alert incidents with rule-based severity and category filtering."""
    return list_incidents(
        db,
        status_filter=status_filter,
        priority_filter=severity,
        category_filter=category,
        camera_id=camera_id,
        limit=limit,
    )


@router.get("/rules", response_model=List[AlertRuleRead])
def read_alert_rules(
    enabled_only: Optional[bool] = Query(default=None),
    db: Session = Depends(get_db),
) -> List[AlertRuleRead]:
    return list_alert_rules(db, enabled_only=enabled_only)


@router.post("/rules", response_model=AlertRuleRead, status_code=status.HTTP_201_CREATED)
def add_alert_rule(
    payload: AlertRuleCreate,
    actor: str = Depends(get_operator_context),
    db: Session = Depends(get_db),
) -> AlertRuleRead:
    ensure_not_public_demo("Alert rule creation")
    return create_alert_rule(db, payload, actor=actor)


@router.patch("/rules/{rule_id}", response_model=AlertRuleRead)
def patch_alert_rule(
    rule_id: int,
    payload: AlertRuleUpdate,
    actor: str = Depends(get_operator_context),
    db: Session = Depends(get_db),
) -> AlertRuleRead:
    ensure_not_public_demo("Alert rule modification")
    return update_alert_rule(db, rule_id, payload, actor=actor)


@router.get("/{incident_id}", response_model=IncidentRead)
def read_alert_detail(incident_id: int, db: Session = Depends(get_db)) -> IncidentRead:
    return get_incident_or_404(db, incident_id)


@router.patch("/{incident_id}/review", response_model=IncidentRead)
def review_alert(
    incident_id: int,
    payload: IncidentReviewUpdate,
    _: str = Depends(get_operator_context),
    db: Session = Depends(get_db),
) -> IncidentRead:
    return review_incident(db, incident_id, payload)
