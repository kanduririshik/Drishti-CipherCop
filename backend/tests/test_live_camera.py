import os
import sys
import time
from pathlib import Path
from unittest.mock import patch

import cv2
import numpy as np
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

TEST_DB_PATH = BACKEND_DIR / "database" / "test_live_camera.db"
os.environ["DATABASE_URL"] = f"sqlite:///{TEST_DB_PATH.as_posix()}"

from database.session import Base, engine, init_db  # noqa: E402
from main import app  # noqa: E402
from services.detection_service import DetectionItem  # noqa: E402
from services.live_camera_service import build_droidcam_candidate_urls  # noqa: E402


class _FakeVideoCapture:
    def __init__(self) -> None:
        self._open = True
        self._frame = np.full((240, 320, 3), 140, dtype=np.uint8)

    def isOpened(self) -> bool:
        return self._open

    def set(self, *_args, **_kwargs) -> bool:
        return True

    def read(self):
        if not self._open:
            return False, None
        return True, self._frame.copy()

    def release(self) -> None:
        self._open = False


def setup_module() -> None:
    if TEST_DB_PATH.exists():
        TEST_DB_PATH.unlink()
    Base.metadata.drop_all(bind=engine)
    init_db()


def teardown_module() -> None:
    engine.dispose()
    if TEST_DB_PATH.exists():
        TEST_DB_PATH.unlink()


def test_live_camera_endpoints_require_authorized_operator() -> None:
    with TestClient(app) as client:
        assert client.get("/api/live-camera/devices").status_code == 401
        assert (
            client.get(
                "/api/live-camera/status", headers={"X-Operator-Id": "Unauthenticated"}
            ).status_code
            == 401
        )
        assert (
            client.post(
                "/api/live-camera/connect",
                json={"device_index": 1},
                headers={"X-Operator-Id": "Unauthenticated"},
            ).status_code
            == 401
        )


def test_live_camera_connect_start_stop_disconnect_lifecycle() -> None:
    fake_cap = _FakeVideoCapture()
    fake_det = [
        DetectionItem(
            object_class="person",
            class_id=0,
            confidence=0.88,
            bbox=[40.0, 50.0, 120.0, 200.0],
            center=[80.0, 125.0],
            tracking_id=7,
        )
    ]

    with (
        patch(
            "services.live_camera_service._open_camera_capture",
            return_value=(fake_cap, "MSMF"),
        ),
        patch("services.tracking_service.ByteTrackService.initialize_session", return_value=None),
        patch("services.tracking_service.ByteTrackService.track_frame", return_value=fake_det),
    ):
        headers = {"X-Operator-Id": "Duty Officer Test"}
        with TestClient(app) as client:
            c_res = client.post(
                "/api/live-camera/connect",
                json={"device_index": 1, "device_name": "DroidCam Video"},
                headers=headers,
            )
            assert c_res.status_code == 200
            assert c_res.json()["connection_status"] == "connected"
            assert c_res.json()["resolution"] == "320x240"

            s_res = client.post(
                "/api/live-camera/start",
                json={"confidence_threshold": 0.35, "crowd_threshold": 5},
                headers=headers,
            )
            assert s_res.status_code == 200
            assert s_res.json()["processing_status"] == "monitoring"

            f_res = client.get("/api/live-camera/frame.jpg", headers=headers)
            assert f_res.status_code in (200, 204)

            stop_res = client.post("/api/live-camera/stop", headers=headers)
            assert stop_res.status_code == 200
            assert stop_res.json()["processing_status"] == "idle"

            disc_res = client.post("/api/live-camera/disconnect", headers=headers)
            assert disc_res.status_code == 200
            assert disc_res.json()["connection_status"] == "disconnected"
            assert not fake_cap.isOpened()


def test_droidcam_ip_url_builder_and_connect_via_ip() -> None:
    urls, label = build_droidcam_candidate_urls("192.168.1.45", port=4747)
    assert urls[0] == "http://192.168.1.45:4747/video"
    assert "192.168.1.45:4747" in label

    headers = {"X-Operator-Id": "Duty Officer Test"}
    with TestClient(app) as client:
        bad = client.post(
            "/api/live-camera/connect",
            json={"stream_url": "file:///etc/passwd"},
            headers=headers,
        )
        assert bad.status_code == 400

    fake_cap = _FakeVideoCapture()
    with patch(
        "services.live_camera_service._open_stream_url_capture",
        return_value=(fake_cap, "HTTP_MJPEG", "http://192.168.1.45:4747/video", label),
    ):
        with TestClient(app) as client:
            res = client.post(
                "/api/live-camera/connect",
                json={"ip_address": "192.168.1.45", "port": 4747},
                headers=headers,
            )
            assert res.status_code == 200
            assert res.json()["connection_status"] == "connected"
            assert res.json()["source_type"] == "ip_stream"

            client.post("/api/live-camera/disconnect", headers=headers)


def test_live_camera_multi_person_face_watchlist_and_alarm_flow() -> None:
    headers = {"X-Operator-Id": "Duty Officer Test"}
    blank = np.full((120, 120, 3), 190, dtype=np.uint8)
    ok_jpg, jpg_buf = cv2.imencode(".jpg", blank)
    assert ok_jpg
    raw_jpg = jpg_buf.tobytes()

    with TestClient(app) as client:
        # Unauthenticated upload blocked
        assert (
            client.post(
                "/api/live-camera/watchlist",
                files=[("photos", ("p1.jpg", raw_jpg, "image/jpeg"))],
                headers={"X-Operator-Id": "Unauthenticated"},
            ).status_code
            == 401
        )

        # Clear any existing targets first
        clr = client.delete("/api/live-camera/watchlist", headers=headers)
        assert clr.status_code == 200
        assert clr.json()["watchlist_count"] == 0

        # Real YuNet validation rejects blank image with 422
        no_face = client.post(
            "/api/live-camera/watchlist",
            files=[("photos", ("blank.jpg", raw_jpg, "image/jpeg"))],
            headers=headers,
        )
        assert no_face.status_code == 422

    fake_feat = np.ones((1, 128), dtype=np.float32)
    fake_crop = np.full((96, 96, 3), 120, dtype=np.uint8)
    with patch(
        "services.face_scan_service.face_scan_service.extract_reference_face",
        return_value=(fake_feat, fake_crop, 0.94),
    ):
        with TestClient(app) as client:
            # Upload 3 persons at once with labels
            add_res = client.post(
                "/api/live-camera/watchlist",
                files=[
                    ("photos", ("person1.jpg", raw_jpg, "image/jpeg")),
                    ("photos", ("person2.jpg", raw_jpg, "image/jpeg")),
                    ("photos", ("person3.jpg", raw_jpg, "image/jpeg")),
                ],
                data={"labels_json": '["Alpha", "Bravo", "Charlie"]', "similarity_threshold": "0.40"},
                headers=headers,
            )
            assert add_res.status_code == 200
            body = add_res.json()
            assert len(body["added"]) == 3
            assert body["status"]["watchlist_count"] == 3
            assert [t["label"] for t in body["status"]["watchlist_targets"]] == ["Alpha", "Bravo", "Charlie"]

            # Settings update
            set_res = client.patch(
                "/api/live-camera/watchlist/settings",
                json={"face_detection_enabled": False, "similarity_threshold": 0.45},
                headers=headers,
            )
            assert set_res.status_code == 200
            assert set_res.json()["face_detection_enabled"] is False
            assert set_res.json()["face_similarity_threshold"] == 0.45

            # Re-enable and verify live frame match triggers alert_seq + incident
            client.patch(
                "/api/live-camera/watchlist/settings",
                json={"face_detection_enabled": True, "similarity_threshold": 0.38},
                headers=headers,
            )
            target_id = body["added"][0]["target_id"]
            fake_match = [
                {
                    "bbox": [40.0, 30.0, 140.0, 160.0],
                    "face_confidence": 0.95,
                    "matched": True,
                    "target_id": target_id,
                    "target_label": "Alpha",
                    "preview_url": body["added"][0]["preview_url"],
                    "similarity": 0.64,
                }
            ]
            fake_cap = _FakeVideoCapture()
            with (
                patch(
                    "services.live_camera_service._open_camera_capture",
                    return_value=(fake_cap, "MSMF"),
                ),
                patch("services.tracking_service.ByteTrackService.initialize_session", return_value=None),
                patch("services.tracking_service.ByteTrackService.track_frame", return_value=[]),
                patch(
                    "services.face_scan_service.face_scan_service.match_frame_against_watchlist",
                    return_value=fake_match,
                ),
            ):
                client.post(
                    "/api/live-camera/connect",
                    json={"device_index": 1, "device_name": "DroidCam Video"},
                    headers=headers,
                )
                client.post(
                    "/api/live-camera/start",
                    json={"confidence_threshold": 0.35},
                    headers=headers,
                )
                status_data = {}
                for _ in range(30):
                    time.sleep(0.08)
                    status_data = client.get("/api/live-camera/status", headers=headers).json()
                    if (status_data.get("face_alert_seq") or 0) > 0:
                        break
                assert (status_data.get("face_alert_seq") or 0) >= 1
                assert len(status_data.get("active_face_matches") or []) == 1
                assert status_data["active_face_matches"][0]["label"] == "Alpha"
                inc_code = status_data.get("last_face_alert", {}).get("incident_code", "")
                assert inc_code.startswith("INC-")

                # Test silencing stops alarm and moves open incident to under_review
                sil_res = client.post("/api/live-camera/watchlist/silence", headers=headers)
                assert sil_res.status_code == 200
                assert sil_res.json()["active_face_matches"] == []
                assert sil_res.json()["last_face_alert"] is None
                open_face_inc = [
                    i
                    for i in client.get("/api/incidents?status=open", headers=headers).json()
                    if i["incident_code"] == inc_code
                ]
                assert open_face_inc == []

                client.post("/api/live-camera/disconnect", headers=headers)

            # Verify a single transient frame glitch does NOT trigger face_alert_seq
            transient_match = [
                {
                    "bbox": [40.0, 30.0, 140.0, 160.0],
                    "face_confidence": 0.92,
                    "matched": True,
                    "target_id": target_id,
                    "target_label": "Alpha",
                    "preview_url": body["added"][0]["preview_url"],
                    "similarity": 0.61,
                }
            ]
            non_match = [
                {
                    "bbox": [40.0, 30.0, 140.0, 160.0],
                    "face_confidence": 0.92,
                    "matched": False,
                    "target_id": None,
                    "target_label": None,
                    "preview_url": None,
                    "similarity": 0.39,
                }
            ]
            call_counter = {"n": 0}

            def _single_glitch(*_args, **_kwargs):
                call_counter["n"] += 1
                return transient_match if call_counter["n"] == 1 else non_match

            fake_cap2 = _FakeVideoCapture()
            with (
                patch(
                    "services.live_camera_service._open_camera_capture",
                    return_value=(fake_cap2, "MSMF"),
                ),
                patch("services.tracking_service.ByteTrackService.initialize_session", return_value=None),
                patch("services.tracking_service.ByteTrackService.track_frame", return_value=[]),
                patch(
                    "services.face_scan_service.face_scan_service.match_frame_against_watchlist",
                    side_effect=_single_glitch,
                ),
            ):
                before_seq = client.get("/api/live-camera/status", headers=headers).json()["face_alert_seq"]
                client.post(
                    "/api/live-camera/connect",
                    json={"device_index": 1, "device_name": "DroidCam Video"},
                    headers=headers,
                )
                client.post("/api/live-camera/start", json={"confidence_threshold": 0.35}, headers=headers)
                time.sleep(0.35)
                after_st = client.get("/api/live-camera/status", headers=headers).json()
                assert after_st["face_alert_seq"] == before_seq
                assert after_st["active_face_matches"] == []
                client.post("/api/live-camera/disconnect", headers=headers)

            # Remove one and clear remaining
            del_res = client.delete(f"/api/live-camera/watchlist/{target_id}", headers=headers)
            assert del_res.status_code == 200
            assert del_res.json()["watchlist_count"] == 2
            clr_res = client.delete("/api/live-camera/watchlist", headers=headers)
            assert clr_res.status_code == 200
            assert clr_res.json()["watchlist_count"] == 0


def test_live_crowd_detector_threshold_adjust_and_silence_flow() -> None:
    headers = {"X-Operator-Id": "Crowd Commander"}
    fake_crowd = [
        DetectionItem("person", 0, 0.90, [20.0, 20.0, 70.0, 140.0], [45.0, 80.0], tracking_id=1),
        DetectionItem("person", 0, 0.88, [80.0, 20.0, 130.0, 140.0], [105.0, 80.0], tracking_id=2),
        DetectionItem("person", 0, 0.86, [140.0, 20.0, 190.0, 140.0], [165.0, 80.0], tracking_id=3),
        DetectionItem("person", 0, 0.84, [200.0, 20.0, 250.0, 140.0], [225.0, 80.0], tracking_id=4),
    ]
    fake_cap = _FakeVideoCapture()

    with TestClient(app) as client:
        with (
            patch(
                "services.live_camera_service._open_camera_capture",
                return_value=(fake_cap, "MSMF"),
            ),
            patch("services.tracking_service.ByteTrackService.initialize_session", return_value=None),
            patch("services.tracking_service.ByteTrackService.track_frame", return_value=fake_crowd),
        ):
            before_seq = client.get("/api/live-camera/status", headers=headers).json().get("crowd_alert_seq", 0)
            c_res = client.post(
                "/api/live-camera/connect",
                json={"device_index": 1, "device_name": "DroidCam Crowd"},
                headers=headers,
            )
            assert c_res.status_code == 200

            s_res = client.post(
                "/api/live-camera/start",
                json={
                    "confidence_threshold": 0.25,
                    "crowd_threshold": 3,
                    "enable_crowd": True,
                    "enable_zones": True,
                    "enable_face_detection": False,
                },
                headers=headers,
            )
            assert s_res.status_code == 200
            assert s_res.json()["face_detection_enabled"] is False
            assert s_res.json()["crowd_threshold"] == 3

            st = {}
            for _ in range(35):
                time.sleep(0.08)
                st = client.get("/api/live-camera/status", headers=headers).json()
                if (st.get("crowd_alert_seq") or 0) > before_seq and st.get("crowd_exceeded"):
                    break

            assert (st.get("crowd_alert_seq") or 0) > before_seq
            assert st.get("crowd_exceeded") is True
            assert st.get("person_count") == 4
            assert st.get("peak_person_count", 0) >= 4

            # Adjust threshold above current count live without stopping feed
            up_res = client.patch(
                "/api/live-camera/crowd/settings",
                json={"crowd_threshold": 10},
                headers=headers,
            )
            assert up_res.status_code == 200
            assert up_res.json()["crowd_threshold"] == 10
            assert up_res.json()["crowd_exceeded"] is False

            # Silence alarm endpoint clears active crowd alert state cleanly
            sil_res = client.post("/api/live-camera/crowd/silence", headers=headers)
            assert sil_res.status_code == 200
            assert sil_res.json()["crowd_exceeded"] is False
            assert sil_res.json()["last_crowd_alert"] is None

            d_res = client.post("/api/live-camera/disconnect", headers=headers)
            assert d_res.status_code == 200


def test_live_crowd_detector_limit_2_warns_for_3_people() -> None:
    """Verify crowd limit = 2 reliably warns & triggers alarm when 3 people appear live."""
    headers = {"X-Operator-Id": "Crowd Limit Guard"}
    observed_flags = []

    def fake_three_people_track(
        frame,
        conf_threshold=0.35,
        imgsz=384,
        aerial_tiled_boost=False,
        include_unconfirmed_persons=False,
        hybrid_indoor_person_boost=False,
    ):
        observed_flags.append((include_unconfirmed_persons, hybrid_indoor_person_boost))
        return [
            DetectionItem(
                object_class="person",
                class_id=0,
                confidence=0.88,
                bbox=[20.0 + i * 110.0, 40.0, 100.0 + i * 110.0, 220.0],
                center=[60.0 + i * 110.0, 130.0],
                tracking_id=i + 1,
            )
            for i in range(3)
        ]

    fake_cap = _FakeVideoCapture()
    with TestClient(app) as client:
        with (
            patch("services.live_camera_service._open_camera_capture", return_value=(fake_cap, "MSMF")),
            patch("services.tracking_service.ByteTrackService.initialize_session", return_value=None),
            patch("services.tracking_service.ByteTrackService.track_frame", side_effect=fake_three_people_track),
        ):
            before_seq = int(client.get("/api/live-camera/status", headers=headers).json().get("crowd_alert_seq") or 0)
            c_res = client.post(
                "/api/live-camera/connect",
                json={"device_index": 0, "device_name": "DroidCam Source 2"},
                headers=headers,
            )
            assert c_res.status_code == 200

            s_res = client.post(
                "/api/live-camera/start",
                json={
                    "confidence_threshold": 0.25,
                    "crowd_threshold": 2,
                    "enable_crowd": True,
                    "enable_zones": False,
                    "enable_face_detection": False,
                },
                headers=headers,
            )
            assert s_res.status_code == 200
            assert s_res.json()["crowd_threshold"] == 2

            st = {}
            for _ in range(35):
                time.sleep(0.06)
                st = client.get("/api/live-camera/status", headers=headers).json()
                if (st.get("crowd_alert_seq") or 0) > before_seq and st.get("crowd_exceeded"):
                    break

            assert observed_flags, "Expected live crowd loop to invoke ByteTrackService.track_frame"
            assert all(f == (True, True) for f in observed_flags)
            assert st.get("person_count") == 3
            assert st.get("crowd_threshold") == 2
            assert st.get("crowd_exceeded") is True
            assert (st.get("crowd_alert_seq") or 0) > before_seq
            assert st.get("last_crowd_alert", {}).get("person_count") == 3
            assert st.get("last_crowd_alert", {}).get("crowd_threshold") == 2

            d_res = client.post("/api/live-camera/disconnect", headers=headers)
            assert d_res.status_code == 200


def test_bytetrack_include_unconfirmed_persons_and_hybrid_indoor_fallback() -> None:
    """Verify live crowd flags retain unconfirmed tracks and merge indoor COCO persons."""
    import numpy as np
    from services.tracking_service import ByteTrackService

    dummy_frame = np.zeros((360, 640, 3), dtype=np.uint8)
    visdrone_dets = [
        DetectionItem(
            object_class="person",
            class_id=0,
            confidence=0.82,
            bbox=[20.0, 40.0, 90.0, 220.0],
            center=[55.0, 130.0],
        ),
        DetectionItem(
            object_class="person",
            class_id=0,
            confidence=0.61,
            bbox=[140.0, 45.0, 210.0, 225.0],
            center=[175.0, 135.0],
        ),
    ]
    indoor_coco_dets = [
        DetectionItem(
            object_class="person",
            class_id=0,
            confidence=0.79,
            bbox=[22.0, 42.0, 92.0, 222.0],
            center=[57.0, 132.0],
        ),
        DetectionItem(
            object_class="person",
            class_id=0,
            confidence=0.76,
            bbox=[300.0, 50.0, 420.0, 310.0],
            center=[360.0, 180.0],
        ),
    ]

    tracker = ByteTrackService()
    tracker.initialize_session()

    class _StubByteTracker:
        def update(self, det_adapter, frame):
            if len(det_adapter.xywh) == 0:
                return np.empty((0, 7))
            cx, cy, w, h = det_adapter.xywh[0]
            x1, y1, x2, y2 = cx - w * 0.5, cy - h * 0.5, cx + w * 0.5, cy + h * 0.5
            return np.array([[x1, y1, x2, y2, 101.0, det_adapter.conf[0], det_adapter.cls[0]]], dtype=float)

    tracker._tracker = _StubByteTracker()

    with (
        patch("services.tracking_service.yolo_detector.detect_frame", return_value=list(visdrone_dets)),
        patch("services.tracking_service.yolo_detector.detect_indoor_coco_persons", return_value=list(indoor_coco_dets)),
    ):
        default_res = tracker.track_frame(
            dummy_frame,
            conf_threshold=0.25,
            include_unconfirmed_persons=False,
            hybrid_indoor_person_boost=False,
        )
        assert len([d for d in default_res if d.object_class == "person"]) == 1

        crowd_res = tracker.track_frame(
            dummy_frame,
            conf_threshold=0.25,
            include_unconfirmed_persons=True,
            hybrid_indoor_person_boost=True,
        )
        persons = [d for d in crowd_res if d.object_class == "person"]
        assert len(persons) == 3


def test_live_location_sync_propagates_to_geospatial_and_silenced_alarm() -> None:
    """Verify browser GPS sync updates CAM-DROID-01, alerts, incidents, and acknowledged alarm metadata."""
    headers = {"X-Operator-Id": "Geo Commander"}
    fake_three = [
        DetectionItem("person", 0, 0.90, [20.0 + i * 90.0, 20.0, 80.0 + i * 90.0, 180.0], [50.0 + i * 90.0, 100.0], tracking_id=i + 1)
        for i in range(3)
    ]
    fake_cap = _FakeVideoCapture()

    with TestClient(app) as client:
        with (
            patch("services.live_camera_service._open_camera_capture", return_value=(fake_cap, "MSMF")),
            patch("services.tracking_service.ByteTrackService.initialize_session", return_value=None),
            patch("services.tracking_service.ByteTrackService.track_frame", return_value=fake_three),
        ):
            c_res = client.post(
                "/api/live-camera/connect",
                json={
                    "device_index": 0,
                    "device_name": "DroidCam GPS Test",
                    "latitude": 16.5062,
                    "longitude": 80.6480,
                    "location_accuracy_m": 18.0,
                    "location_label": "MG Road Test Sector",
                },
                headers=headers,
            )
            assert c_res.status_code == 200
            assert abs(c_res.json()["latitude"] - 16.5062) < 1e-4
            assert abs(c_res.json()["longitude"] - 80.6480) < 1e-4

            cams = client.get("/api/geospatial/cameras").json()["markers"]
            droid_cam = next((c for c in cams if c["code"] == "CAM-DROID-01"), None)
            assert droid_cam is not None
            assert abs(droid_cam["latitude"] - 16.5062) < 1e-4
            assert abs(droid_cam["longitude"] - 80.6480) < 1e-4

            s_res = client.post(
                "/api/live-camera/start",
                json={
                    "confidence_threshold": 0.25,
                    "crowd_threshold": 2,
                    "enable_crowd": True,
                    "enable_zones": False,
                    "enable_face_detection": False,
                },
                headers=headers,
            )
            assert s_res.status_code == 200

            st = {}
            for _ in range(35):
                time.sleep(0.06)
                st = client.get("/api/live-camera/status", headers=headers).json()
                if st.get("crowd_exceeded") and st.get("last_crowd_alert"):
                    break

            assert st.get("crowd_exceeded") is True
            assert abs(st["last_crowd_alert"]["latitude"] - 16.5062) < 1e-4

            loc_res = client.patch(
                "/api/live-camera/location",
                json={
                    "latitude": 16.5123,
                    "longitude": 80.6543,
                    "accuracy_m": 12.0,
                    "location_label": "Benz Circle Junction",
                },
                headers=headers,
            )
            assert loc_res.status_code == 200
            assert abs(loc_res.json()["latitude"] - 16.5123) < 1e-4
            assert loc_res.json()["location_label"] == "Benz Circle Junction"

            sil_res = client.post("/api/live-camera/crowd/silence", headers=headers)
            assert sil_res.status_code == 200
            assert sil_res.json()["last_crowd_alert"] is None
            ack = sil_res.json().get("last_acknowledged_alarm")
            assert ack is not None
            assert ack["alarm_type"] == "CROWD_THRESHOLD_EXCEEDED"
            assert abs(ack["latitude"] - 16.5123) < 1e-4
            assert abs(ack["longitude"] - 80.6543) < 1e-4
            assert ack["location_label"] == "Benz Circle Junction"

            client.post("/api/live-camera/disconnect", headers=headers)




