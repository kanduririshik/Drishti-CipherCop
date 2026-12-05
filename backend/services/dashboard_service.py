from collections import Counter
from sqlalchemy.orm import Session

from app.config import settings
from models import AuditLog, Camera, Incident, VideoJob, Zone
from utils.schemas import DashboardSummaryRead


def get_dashboard_summary(db: Session) -> DashboardSummaryRead:
    """Compute real-time command dashboard metrics directly from SQLite records."""
    cam_q = db.query(Camera)
    zone_q = db.query(Zone)
    job_q = db.query(VideoJob)
    inc_q = db.query(Incident)
    audit_q = db.query(AuditLog)
    if settings.public_demo_mode:
        cam_q = cam_q.filter(Camera.is_demo_data.is_(True))
        zone_q = zone_q.filter(Zone.is_demo_data.is_(True))
        job_q = job_q.filter(VideoJob.is_demo_data.is_(True))
        inc_q = inc_q.filter(Incident.is_demo_data.is_(True))
        audit_q = audit_q.filter(AuditLog.is_demo_data.is_(True))

    cameras = cam_q.all()
    zones = zone_q.all()
    jobs = job_q.all()
    incidents = inc_q.order_by(Incident.detected_at.desc()).all()
    recent_audit = audit_q.order_by(AuditLog.created_at.desc(), AuditLog.id.desc()).limit(8).all()

    priority_counts = Counter(inc.priority for inc in incidents)
    category_counts = Counter(inc.category for inc in incidents)
    status_counts = Counter(inc.status for inc in incidents)

    has_demo = any(
        [
            any(c.is_demo_data for c in cameras),
            any(z.is_demo_data for z in zones),
            any(i.is_demo_data for i in incidents),
            any(j.is_demo_data for j in jobs),
        ]
    )

    return DashboardSummaryRead(
        total_cameras=len(cameras),
        online_cameras=sum(1 for c in cameras if c.status == "online"),
        active_zones=sum(1 for z in zones if z.is_active),
        total_video_jobs=len(jobs),
        open_incidents=sum(1 for i in incidents if i.status in ("open", "under_review")),
        critical_incidents=sum(
            1 for i in incidents if i.priority == "critical" and i.status not in ("resolved", "dismissed")
        ),
        verified_incidents=sum(1 for i in incidents if i.status == "verified"),
        total_incidents=len(incidents),
        has_demo_data=has_demo,
        incidents_by_priority=[
            {"name": level.capitalize(), "key": level, "count": priority_counts.get(level, 0)}
            for level in ("critical", "high", "medium", "low")
        ],
        incidents_by_category=[
            {"name": cat.replace("_", " ").title(), "key": cat, "count": count}
            for cat, count in category_counts.items()
        ],
        incidents_by_status=[
            {"name": st.replace("_", " ").title(), "key": st, "count": status_counts.get(st, 0)}
            for st in ("open", "under_review", "verified", "resolved", "dismissed")
        ],
        recent_incidents=incidents[:6],
        recent_audit_logs=recent_audit,
    )
