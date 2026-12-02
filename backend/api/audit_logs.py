from typing import List, Optional
from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from database.session import get_db
from services.audit_service import list_audit_logs
from utils.schemas import AuditLogRead

router = APIRouter(prefix="/audit-logs", tags=["Audit Logs"])


@router.get("", response_model=List[AuditLogRead])
def read_audit_logs(
    severity: Optional[str] = Query(default=None),
    resource_type: Optional[str] = Query(default=None),
    search: Optional[str] = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    db: Session = Depends(get_db),
) -> List[AuditLogRead]:
    return list_audit_logs(
        db,
        severity=severity,
        resource_type=resource_type,
        search=search,
        limit=limit,
    )
