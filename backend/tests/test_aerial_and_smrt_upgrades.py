import sys
from pathlib import Path
from types import SimpleNamespace

import cv2
import numpy as np

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from services.detection_service import DetectionItem, YOLODetectorService  # noqa: E402
from services.face_scan_service import FaceScanService  # noqa: E402
from services.tracking_service import (  # noqa: E402
    ByteTrackService,
    SMRTTrackIdentityManager,
    compute_proximity_guidance,
)


def _unit_vec(seed: int, dim: int = 128) -> np.ndarray:
    rng = np.random.default_rng(seed)
    v = rng.standard_normal(dim).astype(np.float32)
    return v / float(np.linalg.norm(v))


def _blend_unit(a: np.ndarray, b: np.ndarray, alpha: float) -> np.ndarray:
    v = (1.0 - alpha) * a + alpha * b
    return (v / float(np.linalg.norm(v))).astype(np.float32)


def test_dynamic_visdrone_class_mapping_and_coco_parity() -> None:
    svc = YOLODetectorService()

    visdrone_model = SimpleNamespace(
        names={0: "person", 1: "bicycle", 2: "motorcycle", 3: "car", 4: "truck", 5: "bus"}
    )
    svc._sync_model_class_map(visdrone_model, "weights/sentinel_visdrone_yolo11s.pt")
    assert svc.is_aerial_specialist is True
    assert svc.class_name_for_id(2) == "motorcycle"
    assert svc.class_name_for_id(3) == "car"
    assert svc.class_name_for_id(4) == "truck"
    assert svc.class_name_for_id(5) == "bus"
    assert sorted(svc._resolve_target_ids(None)) == [0, 1, 2, 3, 4, 5]
    # COCO-style vehicle ID [7] ("truck") resolves cleanly to VisDrone ID 4 ("truck")
    assert svc._resolve_target_ids([7]) == [4]

    coco_names = {i: f"unused_{i}" for i in range(80)}
    coco_names.update({0: "person", 1: "bicycle", 2: "car", 3: "motorcycle", 5: "bus", 7: "truck"})
    svc._sync_model_class_map(SimpleNamespace(names=coco_names), "yolo11n.pt")
    assert svc.is_aerial_specialist is False
    assert svc.class_name_for_id(2) == "car"
    assert svc.class_name_for_id(7) == "truck"


def test_class_aware_nms_preserves_distinct_overlapping_classes() -> None:
    rider = DetectionItem("person", 0, 0.91, [100.0, 100.0, 180.0, 220.0], [140.0, 160.0])
    bike = DetectionItem("motorcycle", 2, 0.87, [102.0, 104.0, 184.0, 224.0], [143.0, 164.0])
    dup_rider = DetectionItem("person", 0, 0.65, [103.0, 103.0, 179.0, 218.0], [141.0, 160.5])

    kept = YOLODetectorService._nms_merge([rider, bike, dup_rider], iou_threshold=0.45)
    classes_kept = sorted(d.object_class for d in kept)
    assert classes_kept == ["motorcycle", "person"]
    assert len(kept) == 2


def test_bytetrack_preserves_visdrone_class_names() -> None:
    svc = ByteTrackService()
    # Stub internal BYTETracker.update to return raw [x1, y1, x2, y2, track_id, conf, cls_id]
    svc._tracker = SimpleNamespace(
        update=lambda _dets, _frame: np.array(
            [
                [10.0, 20.0, 70.0, 90.0, 11, 0.89, 4],  # VisDrone truck
                [80.0, 25.0, 140.0, 75.0, 12, 0.92, 2],  # VisDrone motorcycle
                [150.0, 30.0, 230.0, 95.0, 13, 0.95, 3],  # VisDrone car
            ],
            dtype=np.float32,
        )
    )
    frame = np.zeros((240, 320, 3), dtype=np.uint8)
    raw = [
        DetectionItem("truck", 4, 0.89, [10.0, 20.0, 70.0, 90.0], [40.0, 55.0]),
        DetectionItem("motorcycle", 2, 0.92, [80.0, 25.0, 140.0, 75.0], [110.0, 50.0]),
        DetectionItem("car", 3, 0.95, [150.0, 30.0, 230.0, 95.0], [190.0, 62.5]),
    ]
    tracked = svc.track_detections(frame, raw)
    assert [(d.tracking_id, d.object_class, d.class_id) for d in tracked] == [
        (11, "truck", 4),
        (12, "motorcycle", 2),
        (13, "car", 3),
    ]


def test_smrt_v2_confirmation_occlusion_bridging_and_outdoor_override() -> None:
    alice = _unit_vec(10)
    bob = _unit_vec(20)
    noise = _unit_vec(30)
    watchlist = [
        {"target_id": "alice", "label": "Alice", "feature": alice, "preview_url": "/a.jpg"},
        {"target_id": "bob", "label": "Bob", "feature": bob, "preview_url": "/b.jpg"},
    ]
    person_track = [
        DetectionItem("person", 0, 0.93, [180.0, 80.0, 300.0, 380.0], [240.0, 230.0], tracking_id=42)
    ]
    face_box = [215.0, 95.0, 275.0, 165.0]
    mgr = SMRTTrackIdentityManager(min_confirm_frames=2, override_streak=3)

    # Frame 1: Initial high-confidence Alice match stays pending until 2nd consistent observation
    out1 = mgr.update(
        frame_w=640,
        frame_h=480,
        face_detections=[
            {
                "bbox": face_box,
                "face_confidence": 0.91,
                "matched": True,
                "target_id": "alice",
                "target_label": "Alice",
                "preview_url": "/a.jpg",
                "similarity": 0.62,
                "best_candidate_id": "alice",
                "runner_up_similarity": 0.12,
                "feature": alice,
            }
        ],
        person_detections=person_track,
        similarity_threshold=0.45,
        watchlist=watchlist,
    )
    assert out1[0]["matched"] is False
    assert out1[0]["smrt_status"] == "pending"
    assert out1[0]["track_id"] == 42
    assert out1[0]["person_track_id"] == 42

    # Frame 2: Confirmed lock onto Alice on ByteTrack person #42
    out2 = mgr.update(
        frame_w=640,
        frame_h=480,
        face_detections=[
            {
                "bbox": face_box,
                "face_confidence": 0.93,
                "matched": True,
                "target_id": "alice",
                "target_label": "Alice",
                "preview_url": "/a.jpg",
                "similarity": 0.65,
                "best_candidate_id": "alice",
                "runner_up_similarity": 0.10,
                "feature": alice,
            }
        ],
        person_detections=person_track,
        similarity_threshold=0.45,
        watchlist=watchlist,
    )
    assert out2[0]["matched"] is True
    assert out2[0]["target_id"] == "alice"
    assert out2[0]["smrt_status"] == "confirmed"

    # Frame 3: Outdoor cloud shadow drops raw score below threshold (0.37 < 0.45) -> SMRT-v2 bridges via EMA
    out3 = mgr.update(
        frame_w=640,
        frame_h=480,
        face_detections=[
            {
                "bbox": face_box,
                "face_confidence": 0.78,
                "matched": False,
                "target_id": None,
                "target_label": None,
                "preview_url": None,
                "similarity": 0.37,
                "best_candidate_id": "alice",
                "runner_up_similarity": 0.08,
                "feature": _blend_unit(alice, noise, 0.35),
            }
        ],
        person_detections=person_track,
        similarity_threshold=0.45,
        watchlist=watchlist,
    )
    assert out3[0]["matched"] is True
    assert out3[0]["target_id"] == "alice"
    assert out3[0]["smrt_status"] == "bridged"

    # Frames 4-6: Simulate outdoor early misclassification scenario where true subject is Bob
    # Unlike IEEE PDF naive SMRT (which stayed permanently locked on wrong ID), SMRT-v2 recovers!
    for _ in range(3):
        out_switch = mgr.update(
            frame_w=640,
            frame_h=480,
            face_detections=[
                {
                    "bbox": face_box,
                    "face_confidence": 0.95,
                    "matched": True,
                    "target_id": "bob",
                    "target_label": "Bob",
                    "preview_url": "/b.jpg",
                    "similarity": 0.88,
                    "best_candidate_id": "bob",
                    "runner_up_similarity": 0.05,
                    "feature": bob,
                }
            ],
            person_detections=person_track,
            similarity_threshold=0.45,
            watchlist=watchlist,
        )
    assert out_switch[0]["matched"] is True
    assert out_switch[0]["target_id"] == "bob"
    assert out_switch[0]["target_label"] == "Bob"


def test_proximity_guidance_vga_normalization_and_yaw_zones() -> None:
    # Too far & left in 1280x720 -> normalized to 640x480 area < 5000
    g_far = compute_proximity_guidance([40.0, 100.0, 110.0, 180.0], 1280, 720)
    assert g_far["zone"] == "too_far_approach"
    assert g_far["yaw_guidance"] == "pan_left"

    # Optimal range & centered in 640x480 (100x120 = 12,000 px^2 in [5000, 29000])
    g_opt = compute_proximity_guidance([270.0, 160.0, 370.0, 280.0], 640, 480)
    assert g_opt["zone"] == "optimal_zone"
    assert g_opt["yaw_guidance"] == "centered"

    # Too close & right (> 29000 px^2 and cx > 400 in 640px frame)
    g_close = compute_proximity_guidance([380.0, 80.0, 580.0, 320.0], 640, 480)
    assert g_close["zone"] == "too_close_back_up"
    assert g_close["yaw_guidance"] == "pan_right"


def test_face_illumination_clahe_preserves_shape_and_dtype() -> None:
    dark_bgr = np.full((112, 112, 3), 24, dtype=np.uint8)
    cv2.circle(dark_bgr, (56, 56), 28, (60, 55, 50), -1)
    enhanced = FaceScanService._enhance_illumination_bgr(dark_bgr)
    assert enhanced.shape == dark_bgr.shape
    assert enhanced.dtype == np.uint8
    assert float(enhanced.std()) >= float(dark_bgr.std())


def test_face_scan_person_roi_guided_pipeline_executes_cleanly() -> None:
    svc = FaceScanService()
    frame = np.full((720, 1280, 3), 40, dtype=np.uint8)
    person_dets = [
        DetectionItem("person", 0, 0.92, [500.0, 200.0, 620.0, 520.0], [560.0, 360.0], tracking_id=5),
    ]
    watchlist = [
        {"target_id": "t1", "label": "Target 1", "feature": _unit_vec(1).reshape(1, -1), "preview_url": None}
    ]
    out = svc.match_frame_against_watchlist(
        frame,
        watchlist,
        similarity_threshold=0.50,
        detect_unlisted=True,
        person_detections=person_dets,
        include_features=True,
    )
    assert isinstance(out, list)

