import uuid
from typing import Dict, List, Optional, Tuple
import numpy as np
from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from models.alert_rule import AlertRule
from models.camera import Camera
from models.incident import Incident
from services.ai_summary_service import generate_incident_summary
from services.audit_service import record_audit_log
from services.detection_service import DetectionItem
from services.evidence_service import save_evidence_frame
from utils.schemas import AlertRuleCreate, AlertRuleUpdate

SEVERITY_SCORE_MAP: Dict[str, int] = {
    "CRITICAL": 92,
    "HIGH": 78,
    "MEDIUM": 58,
    "LOW": 35,
    "INFORMATIONAL": 15,
}


def list_alert_rules(db: Session, *, enabled_only: Optional[bool] = None) -> List[AlertRule]:
    query = db.query(AlertRule)
    if enabled_only is not None:
        query = query.filter(AlertRule.enabled == enabled_only)
    return query.order_by(AlertRule.id.asc()).all()


def get_alert_rule_or_404(db: Session, rule_id: int) -> AlertRule:
    rule = db.query(AlertRule).filter(AlertRule.id == rule_id).first()
    if not rule:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Alert rule not found.")
    return rule


def create_alert_rule(db: Session, payload: AlertRuleCreate, actor: str = "Duty Operator") -> AlertRule:
    existing = db.query(AlertRule).filter(AlertRule.rule_code == payload.rule_code).first()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Rule code '{payload.rule_code}' already exists.",
        )
    rule = AlertRule(**payload.model_dump(), is_demo_data=False)
    db.add(rule)
    db.commit()
    db.refresh(rule)
    record_audit_log(
        db,
        actor=actor,
        action="ALERT_RULE_CREATED",
        resource_type="alert_rule",
        resource_id=rule.rule_code,
        details=f"Created {rule.rule_type} rule '{rule.rule_name}' ({rule.severity}).",
    )
    return rule


def update_alert_rule(
    db: Session, rule_id: int, payload: AlertRuleUpdate, actor: str = "Duty Operator"
) -> AlertRule:
    rule = get_alert_rule_or_404(db, rule_id)
    updates = payload.model_dump(exclude_unset=True)
    for k, v in updates.items():
        setattr(rule, k, v)
    db.commit()
    db.refresh(rule)
    record_audit_log(
        db,
        actor=actor,
        action="ALERT_RULE_UPDATED",
        resource_type="alert_rule",
        resource_id=rule.rule_code,
        details=f"Updated alert rule '{rule.rule_name}' fields: {', '.join(updates.keys()) or 'none'}.",
    )
    return rule


class AlertEngine:
    """Rule-based alert generator with duplicate suppression and deterministic severity."""

    def __init__(self, db: Session) -> None:
        self.rules: Dict[str, AlertRule] = {}
        for rule in db.query(AlertRule).filter(AlertRule.enabled.is_(True)).all():
            # Keep first matching enabled rule per type
            if rule.rule_type not in self.rules:
                self.rules[rule.rule_type] = rule
        if (
            "FACE_WATCHLIST_MATCH" not in self.rules
            and db.query(AlertRule).filter(AlertRule.rule_type == "FACE_WATCHLIST_MATCH").first() is None
        ):
            face_rule = AlertRule(
                rule_code="RULE-FACE-01",
                rule_name="Live Watchlist Facial Match Alert",
                rule_type="FACE_WATCHLIST_MATCH",
                threshold=0.50,
                persistence_duration=0.0,
                cooldown_duration=20.0,
                severity="CRITICAL",
                enabled=True,
                is_demo_data=False,
            )
            db.add(face_rule)
            db.commit()
            db.refresh(face_rule)
            self.rules["FACE_WATCHLIST_MATCH"] = face_rule
        self._dedup_cache: Dict[Tuple[str, Optional[int], Optional[int], Optional[str]], float] = {}

    def get_rule(self, rule_type: str) -> Optional[AlertRule]:
        return self.rules.get(rule_type)

    def create_rule_incident(
        self,
        db: Session,
        *,
        rule_type: str,
        title: str,
        observable_condition: str,
        camera: Optional[Camera],
        video_job_id: Optional[int],
        zone_id: Optional[int] = None,
        zone_code: Optional[str] = None,
        tracking_id: Optional[int] = None,
        object_class: Optional[str] = None,
        object_count: int = 1,
        confidence_score: float = 0.0,
        frame_number: Optional[int] = None,
        frame_timestamp_sec: Optional[float] = None,
        frame: Optional[np.ndarray] = None,
        detections: Optional[List[DetectionItem]] = None,
        zone_polygons: Optional[List[Tuple[str, List[Tuple[int, int]]]]] = None,
        error_detail: Optional[str] = None,
        dedup_key_extra: Optional[str] = None,
    ) -> Optional[Incident]:
        rule = self.rules.get(rule_type)
        if rule is None:
            return None

        # Duplicate suppression check by (rule_type, zone_id, tracking_id, dedup_key_extra)
        dedup_key = (rule_type, zone_id, tracking_id, dedup_key_extra)
        ts_val = frame_timestamp_sec or 0.0
        last_ts = self._dedup_cache.get(dedup_key)
        if last_ts is not None and (ts_val - last_ts) < rule.cooldown_duration:
            return None
        self._dedup_cache[dedup_key] = ts_val

        incident_code = f"INC-2026-{uuid.uuid4().hex[:6].upper()}"
        severity_upper = rule.severity.upper()
        priority_lower = severity_upper.lower()
        priority_score = SEVERITY_SCORE_MAP.get(severity_upper, 50)

        cam_code = camera.code if camera else "CAM-UNASSIGNED"
        lat = camera.latitude if camera else 12.9762
        lng = camera.longitude if camera else 77.5929

        ai_summary = generate_incident_summary(
            camera_code=cam_code,
            event_type=rule_type,
            timestamp_sec=frame_timestamp_sec,
            object_count=object_count,
            threshold=rule.threshold,
            persistence_duration=rule.persistence_duration,
            zone_code=zone_code,
            object_class=object_class,
            tracking_id=tracking_id,
            error_detail=error_detail,
        )

        evidence_path: Optional[str] = None
        if frame is not None:
            evidence_path = save_evidence_frame(
                frame,
                incident_code=incident_code,
                detections=detections,
                zone_polygons=zone_polygons,
                banner_text=f"{incident_code} | {rule_type} | {severity_upper}",
            )

        incident = Incident(
            incident_code=incident_code,
            title=title,
            category=rule_type,
            priority=priority_lower,
            priority_score=priority_score,
            status="open",
            camera_id=camera.id if camera else None,
            zone_id=zone_id,
            video_job_id=video_job_id,
            rule_triggered=rule.rule_code,
            tracking_id=tracking_id,
            observable_condition=observable_condition,
            ai_summary=ai_summary,
            confidence_score=round(float(confidence_score), 4),
            object_count=object_count,
            latitude=lat,
            longitude=lng,
            frame_number=frame_number,
            frame_timestamp_sec=frame_timestamp_sec,
            evidence_path=evidence_path,
            is_demo_data=False,
        )
        db.add(incident)
        db.commit()
        db.refresh(incident)

        record_audit_log(
            db,
            actor="Alert Engine",
            actor_role="Rule Service",
            action="INCIDENT_GENERATED",
            resource_type="incident",
            resource_id=incident.incident_code,
            details=f"Rule {rule.rule_code} ({rule_type}) triggered {severity_upper} incident: {title}",
            severity="critical" if priority_lower == "critical" else ("warning" if priority_lower == "high" else "info"),
        )
        return incident
