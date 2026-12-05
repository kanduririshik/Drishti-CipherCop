import os
import sys
from pathlib import Path

from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

TEST_DB_PATH = BACKEND_DIR / "database" / "test_production_deployment.db"
os.environ["DATABASE_URL"] = f"sqlite:///{TEST_DB_PATH.as_posix()}"

from app.config import settings  # noqa: E402
from database.session import Base, engine, init_db  # noqa: E402
from main import app  # noqa: E402
from models import Camera, Incident, OperatorUser  # noqa: E402
from database.session import SessionLocal  # noqa: E402
from services.auth_service import hash_password  # noqa: E402


def setup_module() -> None:
    if TEST_DB_PATH.exists():
        TEST_DB_PATH.unlink()
    Base.metadata.drop_all(bind=engine)
    init_db()
    with SessionLocal() as db:
        db.add(
            Camera(
                code="CAM-REAL-PRIVATE",
                name="Private Field Node",
                sector="Restricted Internal",
                latitude=12.9,
                longitude=77.6,
                is_demo_data=False,
            )
        )
        db.add(
            Incident(
                incident_code="INC-REAL-PRIVATE",
                title="Private Unlisted Incident",
                category="restricted_zone",
                priority="critical",
                priority_score=95,
                status="open",
                observable_condition="Private non-demo test condition",
                ai_summary="Private test summary",
                confidence_score=0.9,
                object_count=1,
                latitude=12.9,
                longitude=77.6,
                is_demo_data=False,
            )
        )
        db.add(
            OperatorUser(
                username="private_admin",
                full_name="Private Commander",
                badge_code="OP-PRIV-01",
                role="Shift Commander",
                password_hash=hash_password("secret123"),
                is_active=True,
                is_demo_data=False,
            )
        )
        db.commit()


def teardown_module() -> None:
    engine.dispose()
    if TEST_DB_PATH.exists():
        TEST_DB_PATH.unlink()


def test_liveness_and_cors_headers_for_vercel_and_github_pages() -> None:
    with TestClient(app) as client:
        for path in ("/healthz", "/api/healthz", "/api/health"):
            res = client.get(path)
            assert res.status_code == 200

        for origin in (
            "https://drishti-portal.vercel.app",
            "https://drishti-portal-git-main-user.vercel.app",
            "https://kanduririshik.github.io",
        ):
            preflight = client.options(
                "/api/auth/login",
                headers={
                    "Origin": origin,
                    "Access-Control-Request-Method": "POST",
                    "Access-Control-Request-Headers": "content-type,x-operator-id",
                },
            )
            assert preflight.status_code == 200
            assert preflight.headers.get("access-control-allow-origin") == origin


def test_demo_login_succeeds_and_public_demo_mode_enforces_boundaries() -> None:
    prev_public_demo = settings.public_demo_mode
    settings.public_demo_mode = True
    try:
        with TestClient(app) as client:
            login_res = client.post(
                "/api/auth/login",
                json={"username": "operator", "password": "sentinel2026"},
            )
            assert login_res.status_code == 200
            body = login_res.json()
            assert body["username"] == "operator"
            assert body["is_demo_data"] is True

            # Non-demo personal records must not be exposed in public demo mode
            cams = client.get("/api/cameras").json()
            assert all(c["is_demo_data"] is True for c in cams)
            assert not any(c["code"] == "CAM-REAL-PRIVATE" for c in cams)

            incidents = client.get("/api/incidents").json()
            assert all(i["is_demo_data"] is True for i in incidents)
            assert not any(i["incident_code"] == "INC-REAL-PRIVATE" for i in incidents)

            ops = client.get("/api/auth/operators").json()
            assert all(o["is_demo_data"] is True for o in ops)
            assert not any(o["username"] == "private_admin" for o in ops)

            # Real surveillance feeds, facial matching, uploads & privileged mutations blocked
            headers = {"X-Operator-Id": body["full_name"]}
            assert client.get("/api/live-camera/devices", headers=headers).json()["public_demo_disabled"] is True
            assert client.post("/api/live-camera/connect", json={"device_index": 0}, headers=headers).status_code == 403
            assert client.post("/api/live-camera/start", json={}, headers=headers).status_code == 403
            assert (
                client.post(
                    "/api/live-camera/watchlist",
                    files={"photos": ("target.jpg", b"fakejpg", "image/jpeg")},
                    headers=headers,
                ).status_code
                == 403
            )
            assert (
                client.post(
                    "/api/face-scan/analyze",
                    files={"photo": ("target.jpg", b"fakejpg", "image/jpeg")},
                    headers=headers,
                ).status_code
                == 403
            )
            assert client.post("/api/videos/1/process", headers=headers).status_code == 403
            assert client.post("/api/analytics/crowd/analyze-video", headers=headers).status_code == 403
            assert (
                client.post(
                    "/api/auth/register",
                    json={
                        "username": "new_user",
                        "full_name": "New User",
                        "password": "password123",
                    },
                ).status_code
                == 403
            )
            assert (
                client.post(
                    "/api/cameras",
                    json={
                        "code": "CAM-BLOCKED",
                        "name": "Blocked Cam",
                        "sector": "Sector X",
                        "latitude": 12.9,
                        "longitude": 77.5,
                    },
                    headers=headers,
                ).status_code
                == 403
            )
    finally:
        settings.public_demo_mode = prev_public_demo
