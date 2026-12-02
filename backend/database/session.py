import json
from collections.abc import Generator
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import settings

connect_args = {"check_same_thread": False} if settings.database_url.startswith("sqlite") else {}

engine = create_engine(
    settings.database_url,
    connect_args=connect_args,
    echo=False,
)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


class Base(DeclarativeBase):
    """Base SQLAlchemy declarative class for all Centrix Sentinel ORM models."""


def get_db() -> Generator[Session, None, None]:
    """FastAPI dependency yielding a scoped SQLAlchemy database session."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _apply_sqlite_column_migrations() -> None:
    """Safely add Part 2 columns when upgrading an existing Part 1 SQLite database."""
    if not settings.database_url.startswith("sqlite"):
        return
    inspector = inspect(engine)
    migrations = {
        "zones": [
            ("polygon_coordinates", "TEXT"),
            ("monitored_classes", "VARCHAR(200) NOT NULL DEFAULT 'person,car,truck,bus,motorcycle,bicycle'"),
            ("cooldown_seconds", "FLOAT NOT NULL DEFAULT 20.0"),
        ],
        "video_jobs": [
            ("processed_path", "VARCHAR(500)"),
            ("frame_sample_rate", "INTEGER NOT NULL DEFAULT 2"),
            ("heatmap_data", "TEXT"),
        ],
        "incidents": [
            ("rule_triggered", "VARCHAR(120)"),
            ("tracking_id", "INTEGER"),
            ("frame_number", "INTEGER"),
        ],
    }
    with engine.begin() as conn:
        for table_name, columns in migrations.items():
            if not inspector.has_table(table_name):
                continue
            existing = {col["name"] for col in inspector.get_columns(table_name)}
            for col_name, col_def in columns:
                if col_name not in existing:
                    conn.execute(text(f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_def}"))


def init_db() -> None:
    """Create database tables, apply lightweight migrations, and seed initial data."""
    settings.ensure_directories()
    import models  # noqa: F401

    Base.metadata.create_all(bind=engine)
    _apply_sqlite_column_migrations()
    with SessionLocal() as db:
        seed_default_alert_rules(db)
        if settings.seed_demo_data:
            seed_default_operator(db)
            seed_demo_data(db)


def seed_default_operator(db: Session) -> None:
    """Seed one explicitly labelled demo operator account if no operators exist yet."""
    from models import OperatorUser
    from services.auth_service import hash_password

    if db.query(OperatorUser).count() > 0:
        return

    demo_op = OperatorUser(
        username="operator",
        full_name="Duty Officer R. Nair",
        badge_code="OP-CS-014",
        role="Command Operations Analyst",
        password_hash=hash_password("sentinel2026"),
        is_active=True,
        is_demo_data=True,
    )
    db.add(demo_op)
    db.commit()


def seed_default_alert_rules(db: Session) -> None:
    """Ensure baseline configurable alert rules exist in the database."""
    from models import AlertRule

    if db.query(AlertRule).count() == 0:
        rules = [
            AlertRule(
                rule_code="RULE-CROWD-01",
                rule_name="Sustained Crowd Threshold Exceeded",
                rule_type="CROWD_THRESHOLD_EXCEEDED",
                threshold=10.0,
                persistence_duration=2.0,
                cooldown_duration=20.0,
                severity="HIGH",
                enabled=True,
                is_demo_data=False,
            ),
            AlertRule(
                rule_code="RULE-ZONE-01",
                rule_name="Restricted Zone Boundary Entry",
                rule_type="RESTRICTED_ZONE_ENTRY",
                threshold=1.0,
                persistence_duration=0.0,
                cooldown_duration=20.0,
                severity="CRITICAL",
                enabled=True,
                is_demo_data=False,
            ),
            AlertRule(
                rule_code="RULE-DENS-01",
                rule_name="High Image-Space Crowd Density Cell",
                rule_type="HIGH_CROWD_DENSITY",
                threshold=0.75,
                persistence_duration=2.0,
                cooldown_duration=25.0,
                severity="MEDIUM",
                enabled=True,
                is_demo_data=False,
            ),
            AlertRule(
                rule_code="RULE-SYS-01",
                rule_name="Video Processing Pipeline Error",
                rule_type="SYSTEM_PROCESSING_ERROR",
                threshold=1.0,
                persistence_duration=0.0,
                cooldown_duration=5.0,
                severity="HIGH",
                enabled=True,
                is_demo_data=False,
            ),
        ]
        db.add_all(rules)
        db.commit()

    if db.query(AlertRule).filter(AlertRule.rule_type == "FACE_WATCHLIST_MATCH").first() is None:
        db.add(
            AlertRule(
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
        )
        db.commit()


def seed_demo_data(db: Session) -> None:
    """Seed initial demonstration records if the database has no cameras yet.

    All seeded records have is_demo_data=True so callers can distinguish them
    explicitly from real operator-created or AI-generated records.
    """
    from datetime import datetime, timedelta, timezone
    from models import AuditLog, Camera, Incident, OperatorReview, VideoJob, Zone

    if db.query(Camera).count() > 0:
        return

    now = datetime.now(timezone.utc)

    cameras = [
        Camera(
            code="CAM-UAV-01",
            name="Central Transit Plaza UAV-01",
            sector="Sector A - Civic Transit Hub",
            latitude=12.9762,
            longitude=77.5929,
            altitude_m=110.0,
            stream_type="UAV Aerial Feed",
            status="online",
            resolution="1920x1080",
            fps=30.0,
            is_demo_data=True,
        ),
        Camera(
            code="CAM-UAV-02",
            name="North Perimeter Corridor UAV-02",
            sector="Sector B - Infrastructure Perimeter",
            latitude=12.9815,
            longitude=77.5988,
            altitude_m=135.0,
            stream_type="UAV Aerial Feed",
            status="online",
            resolution="3840x2160",
            fps=25.0,
            is_demo_data=True,
        ),
        Camera(
            code="CAM-MAST-03",
            name="East Stadium Concourse Mast-03",
            sector="Sector C - Public Assembly Precinct",
            latitude=12.9718,
            longitude=77.6002,
            altitude_m=42.0,
            stream_type="Elevated Mast PTZ",
            status="online",
            resolution="1920x1080",
            fps=30.0,
            is_demo_data=True,
        ),
        Camera(
            code="CAM-UAV-04",
            name="West Freight Yard UAV-04",
            sector="Sector D - Logistics & Rail Yard",
            latitude=12.9740,
            longitude=77.5855,
            altitude_m=125.0,
            stream_type="UAV Aerial Feed",
            status="standby",
            resolution="1920x1080",
            fps=30.0,
            is_demo_data=True,
        ),
    ]
    db.add_all(cameras)
    db.flush()

    zones = [
        Zone(
            code="ZN-CTH-01",
            name="Main Concourse Crowd Threshold Zone",
            zone_type="crowd_threshold",
            camera_id=cameras[0].id,
            severity_default="high",
            crowd_threshold=65,
            latitude=12.9764,
            longitude=77.5931,
            radius_m=120.0,
            polygon_coordinates=json.dumps([[0.15, 0.2], [0.85, 0.2], [0.85, 0.85], [0.15, 0.85]]),
            monitored_classes="person",
            cooldown_seconds=20.0,
            description="Monitors pedestrian assembly density near primary transit gates.",
            is_active=True,
            is_demo_data=True,
        ),
        Zone(
            code="ZN-SUB-02",
            name="Substation Restricted Buffer Zone",
            zone_type="restricted",
            camera_id=cameras[1].id,
            severity_default="critical",
            crowd_threshold=None,
            latitude=12.9818,
            longitude=77.5986,
            radius_m=95.0,
            polygon_coordinates=json.dumps([[0.55, 0.2], [0.92, 0.2], [0.92, 0.82], [0.55, 0.82]]),
            monitored_classes="person,car,truck,bus,motorcycle,bicycle",
            cooldown_seconds=20.0,
            description="Restricted utility perimeter; alerts on person or vehicle entry.",
            is_active=True,
            is_demo_data=True,
        ),
        Zone(
            code="ZN-STG-03",
            name="East Gate Emergency Egress Corridor",
            zone_type="corridor",
            camera_id=cameras[2].id,
            severity_default="medium",
            crowd_threshold=40,
            latitude=12.9720,
            longitude=77.6004,
            radius_m=80.0,
            polygon_coordinates=json.dumps([[0.1, 0.35], [0.9, 0.35], [0.9, 0.7], [0.1, 0.7]]),
            monitored_classes="person,car,truck,bus",
            cooldown_seconds=25.0,
            description="Maintains unobstructed emergency vehicle and pedestrian egress lane.",
            is_active=True,
            is_demo_data=True,
        ),
    ]
    db.add_all(zones)
    db.flush()

    demo_job = VideoJob(
        job_code="JOB-DEMO-001",
        title="Civic Plaza Morning Patrol Sample (Metadata Reference)",
        camera_id=cameras[0].id,
        original_filename="demo_plaza_patrol_reference.mp4",
        stored_filename="demo_plaza_patrol_reference.mp4",
        file_path="uploads/demo_plaza_patrol_reference.mp4",
        file_size_bytes=0,
        content_type="video/mp4",
        duration_sec=120.0,
        fps=30.0,
        width=1920,
        height=1080,
        frame_count=3600,
        status="completed",
        progress_pct=100,
        stage_label="DEMO DATA - Sample Reference Record",
        confidence_threshold=0.35,
        frame_sample_rate=2,
        enable_tracking=True,
        enable_crowd_density=True,
        enable_zone_monitoring=True,
        detections_summary='{"note": "DEMO DATA reference record. Upload and process a real video for live YOLO11n + ByteTrack analysis."}',
        is_demo_data=True,
    )
    db.add(demo_job)
    db.flush()

    incidents = [
        Incident(
            incident_code="INC-2026-0101",
            title="Elevated Crowd Density Observed in Main Concourse",
            category="crowd_threshold",
            priority="high",
            priority_score=84,
            status="open",
            camera_id=cameras[0].id,
            zone_id=zones[0].id,
            video_job_id=demo_job.id,
            rule_triggered="RULE-CROWD-01",
            observable_condition="Tracked pedestrian count (78) exceeded configured zone threshold (65) for 42 seconds.",
            ai_summary="DEMO DATA: Camera CAM-UAV-01 reported a crowd threshold event at 00:00:34.5. The observed count (78) exceeded the configured threshold (65) for the required persistence duration. The event is awaiting operator review.",
            confidence_score=0.89,
            object_count=78,
            latitude=12.9764,
            longitude=77.5931,
            frame_number=1035,
            frame_timestamp_sec=34.5,
            is_demo_data=True,
            detected_at=now - timedelta(minutes=18),
        ),
        Incident(
            incident_code="INC-2026-0102",
            title="Vehicle Entry Detected Inside Substation Restricted Buffer",
            category="restricted_zone",
            priority="critical",
            priority_score=93,
            status="under_review",
            camera_id=cameras[1].id,
            zone_id=zones[1].id,
            video_job_id=demo_job.id,
            rule_triggered="RULE-ZONE-01",
            tracking_id=14,
            observable_condition="One light utility vehicle trajectory crossed into ZN-SUB-02 restricted polygon boundary.",
            ai_summary="DEMO DATA: Camera CAM-UAV-02 reported a restricted zone entry event at 00:01:08.0 for tracking ID #14 in ZN-SUB-02. The event is awaiting operator review.",
            confidence_score=0.92,
            object_count=1,
            latitude=12.9818,
            longitude=77.5986,
            frame_number=1700,
            frame_timestamp_sec=68.0,
            operator_notes="Checking maintenance dispatch schedule for Sector B.",
            reviewed_by="Duty Officer R. Nair",
            reviewed_at=now - timedelta(minutes=8),
            is_demo_data=True,
            detected_at=now - timedelta(minutes=35),
        ),
        Incident(
            incident_code="INC-2026-0103",
            title="Egress Corridor Congestion Near East Gate",
            category="traffic_congestion",
            priority="medium",
            priority_score=62,
            status="verified",
            camera_id=cameras[2].id,
            zone_id=zones[2].id,
            video_job_id=demo_job.id,
            rule_triggered="RULE-CROWD-01",
            observable_condition="Stationary crowd and 4 service vehicles detected in designated emergency egress lane.",
            ai_summary="DEMO DATA: Camera CAM-MAST-03 reported elevated occupancy (46) in East Gate egress corridor at 00:01:35.2. Human operator verified condition.",
            confidence_score=0.84,
            object_count=46,
            latitude=12.9720,
            longitude=77.6004,
            frame_number=2856,
            frame_timestamp_sec=95.2,
            operator_notes="Verified via Mast-03 optical feed; ground traffic stewarding requested.",
            reviewed_by="Supervisor A. Deshmukh",
            reviewed_at=now - timedelta(hours=1, minutes=10),
            is_demo_data=True,
            detected_at=now - timedelta(hours=1, minutes=45),
        ),
        Incident(
            incident_code="INC-2026-0104",
            title="Brief Perimeter Boundary Crossing at West Freight Yard",
            category="perimeter_activity",
            priority="low",
            priority_score=34,
            status="resolved",
            camera_id=cameras[3].id,
            zone_id=None,
            video_job_id=None,
            rule_triggered="RULE-ZONE-01",
            tracking_id=3,
            observable_condition="Single person track observed along west rail fence line for 9 seconds.",
            ai_summary="DEMO DATA: Camera CAM-UAV-04 reported brief perimeter crossing at 00:00:12.0; resolved as routine yard sweep.",
            confidence_score=0.77,
            object_count=1,
            latitude=12.9740,
            longitude=77.5855,
            frame_number=360,
            frame_timestamp_sec=12.0,
            operator_notes="Confirmed authorized yard patrol personnel.",
            reviewed_by="Duty Officer R. Nair",
            reviewed_at=now - timedelta(hours=3),
            is_demo_data=True,
            detected_at=now - timedelta(hours=3, minutes=20),
        ),
    ]
    db.add_all(incidents)
    db.flush()

    db.add_all(
        [
            OperatorReview(
                incident_id=incidents[1].id,
                review_status="under_review",
                reviewer="Duty Officer R. Nair",
                remarks="Checking maintenance dispatch schedule for Sector B.",
                reviewed_at=now - timedelta(minutes=8),
            ),
            OperatorReview(
                incident_id=incidents[2].id,
                review_status="verified",
                reviewer="Supervisor A. Deshmukh",
                remarks="Verified via Mast-03 optical feed; ground traffic stewarding requested.",
                reviewed_at=now - timedelta(hours=1, minutes=10),
            ),
        ]
    )

    audit_entries = [
        AuditLog(
            actor="System Initializer",
            actor_role="Platform Service",
            action="DEMO_DATA_SEEDED",
            resource_type="database",
            resource_id="initial_seed",
            details="DEMO DATA: Initialized 4 aerial/mast cameras, 3 configured zones, 1 reference job, and 4 reviewable incidents.",
            severity="info",
            is_demo_data=True,
            created_at=now - timedelta(hours=4),
        ),
        AuditLog(
            actor="Supervisor A. Deshmukh",
            actor_role="Shift Commander",
            action="INCIDENT_VERIFIED",
            resource_type="incident",
            resource_id="INC-2026-0103",
            details="DEMO DATA: Human operator verified egress corridor congestion and documented marshal notification.",
            severity="warning",
            is_demo_data=True,
            created_at=now - timedelta(hours=1, minutes=10),
        ),
        AuditLog(
            actor="Duty Officer R. Nair",
            actor_role="Command Operator",
            action="INCIDENT_UNDER_REVIEW",
            resource_type="incident",
            resource_id="INC-2026-0102",
            details="DEMO DATA: Operator opened review on Substation Restricted Buffer vehicle entry alert.",
            severity="critical",
            is_demo_data=True,
            created_at=now - timedelta(minutes=8),
        ),
    ]
    db.add_all(audit_entries)
    db.commit()
