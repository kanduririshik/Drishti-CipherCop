import os
import sys
from pathlib import Path
from unittest.mock import patch

import cv2
import numpy as np
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

TEST_DB_PATH = BACKEND_DIR / "database" / "test_crowd_video.db"
os.environ["DATABASE_URL"] = f"sqlite:///{TEST_DB_PATH.as_posix()}"

from database.session import Base, engine, init_db  # noqa: E402
from main import app  # noqa: E402
from services.detection_service import DetectionItem  # noqa: E402


def setup_module() -> None:
    if TEST_DB_PATH.exists():
        TEST_DB_PATH.unlink()
    Base.metadata.drop_all(bind=engine)
    init_db()


def teardown_module() -> None:
    engine.dispose()
    if TEST_DB_PATH.exists():
        TEST_DB_PATH.unlink()


def test_crowd_video_validation_and_blank_clip(tmp_path: Path) -> None:
    clip_path = tmp_path / "empty_scene.mp4"
    writer = cv2.VideoWriter(str(clip_path), cv2.VideoWriter_fourcc(*"mp4v"), 8.0, (320, 240))
    for _ in range(12):
        writer.write(np.full((240, 320, 3), 185, dtype=np.uint8))
    writer.release()

    with TestClient(app) as client:
        # Missing source rejected cleanly
        res_empty = client.post("/api/analytics/crowd/analyze-video")
        assert res_empty.status_code == 400

        # Missing artifact rejected with 404
        res_404 = client.get("/api/analytics/crowd/artifacts/CROWD-NONE/missing.jpg")
        assert res_404.status_code == 404

        # Blank clip analyzed end-to-end with real YOLO11n + ByteTrack
        with clip_path.open("rb") as vf:
            res = client.post(
                "/api/analytics/crowd/analyze-video",
                files={"video": ("empty_scene.mp4", vf, "video/mp4")},
                data={"confidence_threshold": "0.40", "crowd_threshold": "5"},
            )
        assert res.status_code == 200
        body = res.json()
        assert body["status"] == "completed"
        assert body["exact_unique_people"] == 0
        assert body["peak_people_in_frame"] == 0
        assert body["frames_analyzed"] >= 1
        assert body["peak_frame_url"]
        peak_res = client.get(body["peak_frame_url"])
        assert peak_res.status_code == 200


def test_crowd_video_counts_exact_confirmed_tracks_and_filters_glitch(tmp_path: Path) -> None:
    clip_path = tmp_path / "three_people.mp4"
    writer = cv2.VideoWriter(str(clip_path), cv2.VideoWriter_fourcc(*"mp4v"), 8.0, (400, 300))
    for _ in range(16):
        writer.write(np.full((300, 400, 3), 120, dtype=np.uint8))
    writer.release()

    confirmed_people = [
        DetectionItem("person", 0, 0.88, [20.0, 30.0, 80.0, 180.0], [50.0, 105.0], tracking_id=1),
        DetectionItem("person", 0, 0.84, [130.0, 30.0, 190.0, 180.0], [160.0, 105.0], tracking_id=2),
        DetectionItem("person", 0, 0.91, [240.0, 30.0, 300.0, 180.0], [270.0, 105.0], tracking_id=3),
        DetectionItem("car", 2, 0.86, [310.0, 150.0, 390.0, 230.0], [350.0, 190.0], tracking_id=4),
    ]
    transient_glitch = DetectionItem(
        "person", 0, 0.30, [330.0, 40.0, 370.0, 120.0], [350.0, 80.0], tracking_id=99
    )

    frame_counter = {"n": 0}

    def _mock_detect(*_args, **_kwargs):
        frame_counter["n"] += 1
        if frame_counter["n"] == 1:
            return (confirmed_people + [transient_glitch], False)
        return (confirmed_people, False)

    def _mock_track(_frame, raw_dets):
        return raw_dets

    with (
        patch("services.detection_service.yolo_detector.detect_crowd_and_vehicles_frame", side_effect=_mock_detect),
        patch("services.tracking_service.ByteTrackService.initialize_session", return_value=None),
        patch("services.tracking_service.ByteTrackService.track_detections", side_effect=_mock_track),
    ):
        with TestClient(app) as client, clip_path.open("rb") as vf:
            res = client.post(
                "/api/analytics/crowd/analyze-video",
                files={"video": ("three_people.mp4", vf, "video/mp4")},
                data={"confidence_threshold": "0.25", "crowd_threshold": "2"},
            )
            assert res.status_code == 200
            body = res.json()
            assert body["exact_unique_people"] == 3
            assert body["peak_people_in_frame"] == 3
            assert body["exact_unique_vehicles"] == 1
            assert body["peak_vehicles_in_frame"] == 1
            assert body["vehicles_by_class"].get("car") == 1
            assert len(body["people_roster"]) == 4
            assert body["threshold_exceeded_frames"] >= 1
            for item in body["people_roster"]:
                assert item["crop_url"]
                assert client.get(item["crop_url"]).status_code == 200
