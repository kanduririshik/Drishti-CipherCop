import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from sqlalchemy.orm import Session

from app.config import settings
from models.camera import Camera
from services.audit_service import record_audit_log
from services.incident_service import list_incidents


def _query_report_data(
    db: Session,
    *,
    severity: Optional[str] = None,
    category: Optional[str] = None,
    camera_id: Optional[int] = None,
    date_from: Optional[datetime] = None,
    date_to: Optional[datetime] = None,
):
    incidents = list_incidents(
        db,
        priority_filter=severity,
        category_filter=category,
        camera_id=camera_id,
        date_from=date_from,
        date_to=date_to,
        limit=500,
    )
    cam_q = db.query(Camera)
    if settings.public_demo_mode:
        cam_q = cam_q.filter(Camera.is_demo_data.is_(True))
    cameras = {c.id: c for c in cam_q.all()}
    return incidents, cameras


def generate_csv_report(
    db: Session,
    *,
    severity: Optional[str] = None,
    category: Optional[str] = None,
    camera_id: Optional[int] = None,
    date_from: Optional[datetime] = None,
    date_to: Optional[datetime] = None,
    actor: str = "Duty Operator",
) -> Path:
    """Export filtered incidents into a Pandas-generated CSV file inside backend/exports/."""
    settings.ensure_directories()
    incidents, cameras = _query_report_data(
        db,
        severity=severity,
        category=category,
        camera_id=camera_id,
        date_from=date_from,
        date_to=date_to,
    )

    generated_at = datetime.now(timezone.utc).isoformat()
    rows = []
    for inc in incidents:
        cam = cameras.get(inc.camera_id)
        rows.append(
            {
                "report_title": "CENTRIX SENTINEL Operational Incident Report",
                "generated_at_utc": generated_at,
                "incident_id": inc.incident_code,
                "category": inc.category,
                "severity": inc.priority.upper(),
                "camera_code": cam.code if cam else "UNASSIGNED",
                "camera_name": cam.name if cam else "Unassigned Sensor",
                "detected_at_utc": inc.detected_at.isoformat() if inc.detected_at else "",
                "video_timestamp_sec": inc.frame_timestamp_sec,
                "description": inc.observable_condition,
                "review_status": inc.status,
                "reviewed_by": inc.reviewed_by or "",
                "rule_triggered": inc.rule_triggered or "",
                "demo_data": inc.is_demo_data,
            }
        )

    columns = [
        "report_title",
        "generated_at_utc",
        "incident_id",
        "category",
        "severity",
        "camera_code",
        "camera_name",
        "detected_at_utc",
        "video_timestamp_sec",
        "description",
        "review_status",
        "reviewed_by",
        "rule_triggered",
        "demo_data",
    ]
    import pandas as pd

    df = pd.DataFrame(rows, columns=columns)
    filename = f"centrix_sentinel_report_{uuid.uuid4().hex[:8]}.csv"
    output_path = settings.exports_path / filename
    df.to_csv(output_path, index=False)

    record_audit_log(
        db,
        actor=actor,
        action="REPORT_EXPORTED",
        resource_type="report_csv",
        resource_id=filename,
        details=f"Exported CSV report with {len(rows)} incident records.",
    )
    return output_path


def generate_pdf_report(
    db: Session,
    *,
    severity: Optional[str] = None,
    category: Optional[str] = None,
    camera_id: Optional[int] = None,
    date_from: Optional[datetime] = None,
    date_to: Optional[datetime] = None,
    actor: str = "Duty Operator",
) -> Path:
    """Export filtered incidents into a formatted PDF briefing inside backend/exports/."""
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    settings.ensure_directories()
    incidents, cameras = _query_report_data(
        db,
        severity=severity,
        category=category,
        camera_id=camera_id,
        date_from=date_from,
        date_to=date_to,
    )

    filename = f"centrix_sentinel_briefing_{uuid.uuid4().hex[:8]}.pdf"
    output_path = settings.exports_path / filename
    doc = SimpleDocTemplate(str(output_path), pagesize=landscape(A4), topMargin=28, bottomMargin=28)
    styles = getSampleStyleSheet()
    elements = []

    generated_str = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
    date_range_str = f"{date_from.isoformat() if date_from else 'All'} to {date_to.isoformat() if date_to else 'Present'}"

    elements.append(Paragraph("<b>CENTRIX SENTINEL — Public Safety Incident Report (PROTOTYPE)</b>", styles["Title"]))
    elements.append(Paragraph(f"Generated: {generated_str} | Date Range: {date_range_str}", styles["Normal"]))
    elements.append(Paragraph(
        f"Filters — Severity: {severity or 'ALL'} | Category: {category or 'ALL'} | Total Records: {len(incidents)}",
        styles["Normal"],
    ))
    elements.append(Spacer(1, 12))

    table_data = [
        ["Incident ID", "Category", "Severity", "Camera", "Timestamp (UTC)", "Description", "Review Status"]
    ]
    for inc in incidents:
        cam = cameras.get(inc.camera_id)
        cam_label = f"{cam.code}" if cam else "UNASSIGNED"
        desc_short = (inc.observable_condition[:110] + "...") if len(inc.observable_condition) > 110 else inc.observable_condition
        ts_str = inc.detected_at.strftime("%Y-%m-%d %H:%M:%S") if inc.detected_at else ""
        table_data.append([
            inc.incident_code,
            inc.category,
            inc.priority.upper(),
            cam_label,
            ts_str,
            Paragraph(desc_short, styles["BodyText"]),
            inc.status.upper(),
        ])

    if len(table_data) == 1:
        table_data.append(["—", "—", "—", "—", "—", "No matching incident records found.", "—"])

    table = Table(table_data, colWidths=[95, 115, 70, 85, 110, 220, 85])
    table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#10243A")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 8),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#DCE3EB")),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F3F6FA")]),
            ]
        )
    )
    elements.append(table)
    doc.build(elements)

    record_audit_log(
        db,
        actor=actor,
        action="REPORT_EXPORTED",
        resource_type="report_pdf",
        resource_id=filename,
        details=f"Exported PDF briefing with {len(incidents)} incident records.",
    )
    return output_path
