import os
import sys
from pathlib import Path

import cv2
import numpy as np
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

TEST_DB_PATH = BACKEND_DIR / "database" / "test_face_scan.db"
os.environ["DATABASE_URL"] = f"sqlite:///{TEST_DB_PATH.as_posix()}"

from database.session import Base, engine, init_db  # noqa: E402
from main import app  # noqa: E402


def setup_module() -> None:
    if TEST_DB_PATH.exists():
        TEST_DB_PATH.unlink()
    Base.metadata.drop_all(bind=engine)
    init_db()


def teardown_module() -> None:
    engine.dispose()
    if TEST_DB_PATH.exists():
        TEST_DB_PATH.unlink()


def test_face_scan_rejects_photo_with_no_face(tmp_path: Path) -> None:
    blank = np.full((240, 240, 3), 200, dtype=np.uint8)
    ok, photo_buf = cv2.imencode(".jpg", blank)
    assert ok

    vid_path = tmp_path / "clip.mp4"
    writer = cv2.VideoWriter(str(vid_path), cv2.VideoWriter_fourcc(*"mp4v"), 10.0, (320, 240))
    for _ in range(8):
        writer.write(np.full((240, 320, 3), 180, dtype=np.uint8))
    writer.release()

    with TestClient(app) as client, vid_path.open("rb") as vf:
        res = client.post(
            "/api/face-scan/analyze",
            files={
                "photo": ("blank.jpg", photo_buf.tobytes(), "image/jpeg"),
                "video": ("clip.mp4", vf, "video/mp4"),
            },
        )
    assert res.status_code == 422
    assert "No detectable face found" in res.json()["detail"]


def test_face_scan_models_loaded_and_artifact_404_handled() -> None:
    with TestClient(app) as client:
        res = client.get("/api/face-scan/artifacts/FSCAN-NONE/missing.jpg")
        assert res.status_code == 404
