import json
import os
import sys
from pathlib import Path
from types import SimpleNamespace

import cv2
import numpy as np
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

TEST_DB_PATH = BACKEND_DIR / "database" / "test_part2.db"
os.environ["DATABASE_URL"] = f"sqlite:///{TEST_DB_PATH.as_posix()}"

from app.config import settings  # noqa: E402
from database.session import Base, SessionLocal, engine, init_db  # noqa: E402
from main import app  # noqa: E402
from services.alert_service import AlertEngine  # noqa: E402
from services.crowd_service import CrowdAnalyzer  # noqa: E402
from services.detection_service import DetectionItem, ModelLoadError, YOLODetectorService, yolo_detector  # noqa: E402
from services.tracking_service import TrackStateManager  # noqa: E402
from services.zone_service import PolygonMonitor  # noqa: E402


def _create_sample_mp4(path: Path, frames: int = 12, width: int = 320, height: int = 240, fps: float = 10.0) -> None:
    fourcc = cv2.VideoWriter_fourcc(*"mp4v")
    writer = cv2.VideoWriter(str(path), fourcc, fps, (width, height))
    for i in range(frames):
        img = np.full((height, width, 3), 210, dtype=np.uint8)
        # Moving dark rectangle for visual motion across frames
        x = 20 + i * 12
        cv2.rectangle(img, (x, 80), (x + 40, 170), (30, 50, 120), -1)
        writer.write(img)
    writer.release()


def setup_module() -> None:
    if TEST_DB_PATH.exists():
        TEST_DB_PATH.unlink()
    Base.metadata.drop_all(bind=engine)
    init_db()


def teardown_module() -> None:
    engine.dispose()
    if TEST_DB_PATH.exists():
        TEST_DB_PATH.unlink()


def test_health_and_demo_endpoints() -> None:
    with TestClient(app) as client:
        res = client.get("/api/health")
        assert res.status_code == 200
        data = res.json()
        assert data["status"] == "healthy"
        assert data["database_connected"] is True

        demo = client.get("/api/demo/summary")
        assert demo.status_code == 200
        assert demo.json()["mode"] == "DEMO DATA"
        assert demo.json()["demo_cameras"] >= 4


def test_yolo_model_loads_and_errors_explicitly_when_missing() -> None:
    model = yolo_detector.load_model()
    assert model is not None
    status_info = yolo_detector.get_status()
    assert status_info["loaded"] is True
    assert "person" in status_info["supported_classes"]

    # Verify explicit ModelLoadError when model path is invalid
    broken = YOLODetectorService()
    orig = settings.yolo_model_path
    try:
        settings.yolo_model_path = "nonexistent_weights_file_12345.pt"
        try:
            broken.load_model()
            assert False, "Expected ModelLoadError for missing weights"
        except ModelLoadError:
            pass
    finally:
        settings.yolo_model_path = orig


def test_crowd_threshold_persistence_and_heatmap() -> None:
    analyzer = CrowdAnalyzer(
        crowd_threshold=3,
        persistence_duration_sec=1.0,
        cooldown_duration_sec=5.0,
        grid_rows=4,
        grid_cols=4,
    )
    people = [
        DetectionItem("person", 0, 0.9, [10, 10, 40, 80], [25, 80], tracking_id=1),
        DetectionItem("person", 0, 0.88, [50, 10, 80, 80], [65, 80], tracking_id=2),
        DetectionItem("person", 0, 0.85, [90, 10, 120, 80], [105, 80], tracking_id=3),
    ]

    r0 = analyzer.evaluate_frame(people, frame_width=400, frame_height=400, timestamp_sec=0.0)
    assert r0.person_count == 3
    assert r0.threshold_exceeded is True
    assert r0.triggered_alert is False  # persistence not reached yet

    r1 = analyzer.evaluate_frame(people, frame_width=400, frame_height=400, timestamp_sec=1.2)
    assert r1.triggered_alert is True

    # Cooldown suppresses immediate repeat alert
    r2 = analyzer.evaluate_frame(people, frame_width=400, frame_height=400, timestamp_sec=2.0)
    assert r2.triggered_alert is False

    heatmap = analyzer.build_heatmap_summary()
    assert heatmap["density_type"] == "image_space_crowd_density_heatmap"
    assert heatmap["peak_person_count"] == 3
    assert len(heatmap["normalized_heatmap_matrix"]) == 4


def test_polygon_intersection_and_duplicate_suppression() -> None:
    zone = SimpleNamespace(
        id=99,
        code="ZN-TEST-POLY",
        name="Test Restricted Area",
        zone_type="restricted",
        severity_default="critical",
        monitored_classes="person,car",
        cooldown_seconds=15.0,
        is_active=True,
        polygon_coordinates=json.dumps([[0.5, 0.5], [1.0, 0.5], [1.0, 1.0], [0.5, 1.0]]),
    )
    monitor = PolygonMonitor([zone])

    # Track 10 inside polygon (bottom-center at 300, 300 in 400x400 -> 0.75, 0.75)
    det_inside = [DetectionItem("person", 0, 0.92, [280, 220, 320, 300], [300, 260], tracking_id=10)]
    # Bicycle is excluded by monitored_classes
    det_bicycle = [DetectionItem("bicycle", 1, 0.85, [280, 220, 320, 300], [300, 260], tracking_id=11)]

    ev1 = monitor.evaluate_frame(det_inside + det_bicycle, frame_width=400, frame_height=400, frame_number=1, timestamp_sec=1.0)
    assert len(ev1) == 1
    assert ev1[0].tracking_id == 10
    assert ev1[0].zone_code == "ZN-TEST-POLY"

    # Continuous intersection on next frame is suppressed
    ev2 = monitor.evaluate_frame(det_inside, frame_width=400, frame_height=400, frame_number=2, timestamp_sec=2.0)
    assert len(ev2) == 0


def test_tracking_state_manager_unique_counts() -> None:
    mgr = TrackStateManager()
    d1 = [DetectionItem("car", 2, 0.9, [10, 10, 50, 50], [30, 30], tracking_id=7)]
    mgr.update(d1, frame_number=1, timestamp_sec=0.1)
    mgr.update(d1, frame_number=2, timestamp_sec=0.2)
    summary = mgr.summary()
    assert summary["unique_by_class"]["car"] == 1
    assert len(summary["tracks"][0]["points"]) == 2


def test_alert_engine_duplicate_suppression() -> None:
    with SessionLocal() as db:
        engine_svc = AlertEngine(db)
        inc1 = engine_svc.create_rule_incident(
            db,
            rule_type="RESTRICTED_ZONE_ENTRY",
            title="Test Zone Alert 1",
            observable_condition="Track #44 entered test zone.",
            camera=None,
            video_job_id=None,
            zone_id=1,
            tracking_id=44,
            frame_timestamp_sec=5.0,
        )
        inc2 = engine_svc.create_rule_incident(
            db,
            rule_type="RESTRICTED_ZONE_ENTRY",
            title="Test Zone Alert Duplicate",
            observable_condition="Track #44 still in test zone.",
            camera=None,
            video_job_id=None,
            zone_id=1,
            tracking_id=44,
            frame_timestamp_sec=8.0,
        )
        assert inc1 is not None
        assert inc2 is None


def test_video_upload_rejection_and_sync_processing_pipeline(tmp_path: Path) -> None:
    sample_mp4 = tmp_path / "sample_aerial.mp4"
    _create_sample_mp4(sample_mp4, frames=8, width=320, height=240, fps=8.0)

    corrupt_mp4 = tmp_path / "corrupt.mp4"
    corrupt_mp4.write_bytes(b"not-a-valid-mp4-stream")

    with TestClient(app) as client:
        # 1. Invalid extension rejected
        bad_ext = client.post(
            "/api/videos/upload",
            files={"file": ("notes.txt", b"hello", "text/plain")},
            data={"title": "Invalid"},
        )
        assert bad_ext.status_code == 400

        # 2. Corrupted video rejected
        bad_video = client.post(
            "/api/videos/upload",
            files={"file": ("corrupt.mp4", corrupt_mp4.read_bytes(), "video/mp4")},
            data={"title": "Corrupted"},
        )
        assert bad_video.status_code == 422

        # 3. Valid upload + metadata extraction
        up_res = client.post(
            "/api/videos/upload",
            files={"file": ("sample_aerial.mp4", sample_mp4.read_bytes(), "video/mp4")},
            data={"title": "Sample Aerial Test", "camera_id": "1", "frame_sample_rate": "2"},
        )
        assert up_res.status_code == 201
        video_obj = up_res.json()
        video_id = video_obj["id"]
        assert video_obj["width"] == 320
        assert video_obj["height"] == 240
        assert video_obj["frame_count"] == 8

        # 4. Run full YOLO11n + ByteTrack processing pipeline synchronously
        proc_res = client.post(f"/api/videos/{video_id}/process?sync=true")
        assert proc_res.status_code == 202
        proc_job = proc_res.json()
        assert proc_job["status"] == "completed"
        assert proc_job["processed_frames"] == 4

        status_res = client.get(f"/api/videos/{video_id}/status")
        assert status_res.status_code == 200
        status_data = status_res.json()
        assert status_data["video_status"] == "completed"
        assert status_data["processed_path"] is not None
        assert (BACKEND_DIR / status_data["processed_path"]).exists()

        det_res = client.get(f"/api/videos/{video_id}/detections")
        assert det_res.status_code == 200
        assert isinstance(det_res.json(), list)

        tracks_res = client.get(f"/api/videos/{video_id}/tracks")
        assert tracks_res.status_code == 200
        assert tracks_res.json()["heatmap"]["density_type"] == "image_space_crowd_density_heatmap"

        # Cleanup uploaded & processed test video
        del_res = client.delete(f"/api/videos/{video_id}")
        assert del_res.status_code == 204


def test_analytics_geospatial_timeline_and_reports() -> None:
    with TestClient(app) as client:
        assert client.get("/api/incidents/timeline?page=1&page_size=2").status_code == 200
        assert client.get("/api/geospatial/cameras").status_code == 200
        assert client.get("/api/geospatial/incidents").status_code == 200
        assert client.get("/api/geospatial/zones").status_code == 200
        assert client.get("/api/analytics/overview").status_code == 200
        assert client.get("/api/analytics/crowd").status_code == 200
        assert client.get("/api/analytics/vehicles").status_code == 200
        assert client.get("/api/analytics/incidents").status_code == 200
        assert client.get("/api/system/metrics").status_code == 200

        csv_res = client.get("/api/reports/csv")
        assert csv_res.status_code == 200
        assert "incident_id" in csv_res.text

        pdf_res = client.get("/api/reports/pdf")
        assert pdf_res.status_code == 200
        assert pdf_res.content.startswith(b"%PDF")

        # Missing incident returns 404
        assert client.get("/api/incidents/999999").status_code == 404


def test_operator_register_and_login_flow() -> None:
    with TestClient(app) as client:
        # 1. Seeded demo operator login works
        demo_login = client.post(
            "/api/auth/login",
            json={"username": "operator", "password": "sentinel2026"},
        )
        assert demo_login.status_code == 200
        assert demo_login.json()["badge_code"] == "OP-CS-014"

        # 2. Invalid password rejected
        bad_login = client.post(
            "/api/auth/login",
            json={"username": "operator", "password": "wrongpassword"},
        )
        assert bad_login.status_code == 401

        # 3. Register a new operator
        reg_res = client.post(
            "/api/auth/register",
            json={
                "username": "new.analyst",
                "full_name": "Analyst K. Rao",
                "role": "Geospatial Intelligence Officer",
                "password": "securePass99",
            },
        )
        assert reg_res.status_code == 201
        created = reg_res.json()
        assert created["username"] == "new.analyst"
        assert "password_hash" not in created

        # 4. Duplicate registration returns 409
        dup_res = client.post(
            "/api/auth/register",
            json={
                "username": "new.analyst",
                "full_name": "Duplicate",
                "role": "Command Operations Analyst",
                "password": "securePass99",
            },
        )
        assert dup_res.status_code == 409

        # 5. Returning login with new account succeeds
        new_login = client.post(
            "/api/auth/login",
            json={"username": "new.analyst", "password": "securePass99"},
        )
        assert new_login.status_code == 200
        assert new_login.json()["full_name"] == "Analyst K. Rao"
