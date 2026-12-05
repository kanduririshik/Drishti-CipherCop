from typing import List, Optional
from sqlalchemy.orm import Session

from app.config import settings
from models.audit_log import AuditLog


def record_audit_log(
    db: Session,
    *,
    actor: str,
    action: str,
    resource_type: str,
    details: str,
    actor_role: str = "Command Operator",
    resource_id: Optional[str] = None,
    severity: str = "info",
    is_demo_data: bool = False,
) -> AuditLog:
    """Persist an operational audit log entry."""
    entry = AuditLog(
        actor=actor,
        actor_role=actor_role,
        action=action,
        resource_type=resource_type,
        resource_id=resource_id,
        details=details,
        severity=severity,
        is_demo_data=is_demo_data,
    )
    db.add(entry)
    db.commit()
    db.refresh(entry)
    return entry


def list_audit_logs(
    db: Session,
    *,
    severity: Optional[str] = None,
    resource_type: Optional[str] = None,
    search: Optional[str] = None,
    limit: int = 100,
) -> List[AuditLog]:
    """Query audit log records ordered newest-first with optional filters."""
    query = db.query(AuditLog)
    if settings.public_demo_mode:
        query = query.filter(AuditLog.is_demo_data.is_(True))
    if severity:
        query = query.filter(AuditLog.severity == severity)
    if resource_type:
        query = query.filter(AuditLog.resource_type == resource_type)
    if search:
        like_term = f"%{search.strip()}%"
        query = query.filter(
            AuditLog.action.ilike(like_term)
            | AuditLog.details.ilike(like_term)
            | AuditLog.actor.ilike(like_term)
        )
    return query.order_by(AuditLog.created_at.desc(), AuditLog.id.desc()).limit(limit).all()
