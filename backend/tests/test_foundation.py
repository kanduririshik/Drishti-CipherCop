import os
import sys
from pathlib import Path

from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

os.environ["DATABASE_URL"] = f"sqlite:///{(BACKEND_DIR / 'database' / 'test_sentinel.db').as_posix()}"

from database.session import Base, engine, init_db  # noqa: E402
from main import app  # noqa: E402


def setup_module() -> None:
    Base.metadata.drop_all(bind=engine)
    init_db()


def teardown_module() -> None:
    engine.dispose()
    test_db = BACKEND_DIR / "database" / "test_sentinel.db"
    if test_db.exists():
        test_db.unlink()


def test_health_endpoint() -> None:
    with TestClient(app) as client:
        response = client.get("/api/v1/health")
        assert response.status_code == 200
        body = response.json()
        assert body["status"] == "healthy"
        assert body["database_connected"] is True
        assert body["environment"] == "PROTOTYPE"


def test_dashboard_summary_endpoint() -> None:
    with TestClient(app) as client:
        response = client.get("/api/v1/dashboard/summary")
        assert response.status_code == 200
        body = response.json()
        assert body["total_cameras"] >= 4
        assert body["active_zones"] >= 3
        assert body["has_demo_data"] is True


def test_camera_create_and_list() -> None:
    with TestClient(app) as client:
        payload = {
            "code": "CAM-TEST-99",
            "name": "Test Aerial Node 99",
            "sector": "Sector T - Verification",
            "latitude": 12.975,
            "longitude": 77.595,
            "altitude_m": 105.0,
            "stream_type": "UAV Aerial Feed",
            "status": "online",
            "resolution": "1920x1080",
            "fps": 30.0,
        }
        create_res = client.post("/api/v1/cameras", json=payload)
        assert create_res.status_code == 201
        created = create_res.json()
        assert created["code"] == "CAM-TEST-99"
        assert created["is_demo_data"] is False

        list_res = client.get("/api/v1/cameras")
        assert list_res.status_code == 200
        assert any(cam["code"] == "CAM-TEST-99" for cam in list_res.json())


def test_incident_human_review_creates_audit_log() -> None:
    with TestClient(app) as client:
        incidents = client.get("/api/v1/incidents").json()
        assert len(incidents) > 0
        target_id = incidents[0]["id"]

        review_res = client.patch(
            f"/api/v1/incidents/{target_id}/review",
            json={
                "status": "verified",
                "operator_notes": "Confirmed via optical frame inspection.",
                "reviewed_by": "Inspector K. Verma",
            },
        )
        assert review_res.status_code == 200
        assert review_res.json()["status"] == "verified"

        audit_res = client.get("/api/v1/audit-logs")
        assert audit_res.status_code == 200
        assert any(log["action"] == "INCIDENT_VERIFIED" for log in audit_res.json())
