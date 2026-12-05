import asyncio
import base64
import os
from contextlib import asynccontextmanager
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from api import api_router
from app.config import settings
from database.session import init_db
from services.detection_service import yolo_detector
from services.live_camera_service import live_camera_manager
from services.processing_service import _executor, progress_manager
from utils.auth import is_authorized_ws_operator
from utils.logger import logger


def _warm_yolo_weights() -> None:
    try:
        import numpy as np

        model = yolo_detector.load_model()
        model.predict(np.zeros((64, 64, 3), dtype=np.uint8), imgsz=640, verbose=False)
        logger.info("YOLO11n model pre-warmed for low-latency video processing.")
    except Exception as exc:
        logger.warning("YOLO11n pre-warm skipped: %s", exc)


@asynccontextmanager
async def lifespan(_: FastAPI):
    """Initialize database schema, storage folders, and event loop progress manager."""
    logger.info("Starting %s (%s) v%s", settings.app_name, settings.app_environment, settings.app_version)
    progress_manager.set_loop(asyncio.get_running_loop())
    init_db()
    warm_future = None
    if (
        settings.prewarm_yolo
        and not settings.public_demo_mode
        and not os.getenv("PYTEST_CURRENT_TEST")
    ):
        warm_future = _executor.submit(_warm_yolo_weights)
    else:
        logger.info(
            "Skipping startup YOLO pre-warm (prewarm_yolo=%s, public_demo_mode=%s).",
            settings.prewarm_yolo,
            settings.public_demo_mode,
        )
    yield
    if warm_future is not None and not warm_future.done():
        warm_future.cancel()
    live_camera_manager.shutdown()
    logger.info("Shutting down %s", settings.app_name)


app = FastAPI(
    title=f"{settings.app_name} API",
    description=(
        "AI-assisted aerial surveillance and geospatial incident-awareness platform. "
        "AI identifies observable conditions. Human operators review the evidence and make decisions."
    ),
    version=settings.app_version,
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_origin_regex=settings.cors_origin_regex or None,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition"],
)

# Mount under both /api (Part 2 specification) and /api/v1 (Part 1 client compatibility)
app.include_router(api_router, prefix=settings.api_prefix)
app.include_router(api_router, prefix=settings.api_v1_prefix)


@app.get("/", tags=["Root"])
def read_root():
    return {
        "service": settings.app_name,
        "environment": settings.app_environment,
        "version": settings.app_version,
        "public_demo_mode": settings.public_demo_mode,
        "docs_url": "/docs",
        "health_url": f"{settings.api_prefix}/health",
    }


@app.get("/healthz", tags=["Root"])
@app.get("/api/healthz", tags=["Root"])
def read_liveness():
    """Ultra-lightweight liveness probe that avoids heavy imports or DB queries."""
    return {
        "status": "ok",
        "service": settings.app_name,
        "environment": settings.app_environment,
        "public_demo_mode": settings.public_demo_mode,
    }


@app.websocket("/ws/jobs")
async def jobs_progress_websocket(websocket: WebSocket):
    """Broadcast channel for all real-time video processing progress updates."""
    await progress_manager.connect(websocket, video_id=None)
    await websocket.send_json(
        {
            "type": "connection_ack",
            "message": "Connected to Centrix Sentinel real-time job progress channel.",
        }
    )
    try:
        while True:
            _ = await websocket.receive_text()
            await websocket.send_json({"type": "heartbeat", "status": "listening"})
    except WebSocketDisconnect:
        progress_manager.disconnect(websocket, video_id=None)
        logger.debug("WebSocket client disconnected from /ws/jobs")


@app.websocket("/ws/jobs/{video_id}")
async def video_job_progress_websocket(websocket: WebSocket, video_id: int):
    """Per-video real-time processing progress WebSocket stream."""
    await progress_manager.connect(websocket, video_id=video_id)
    await websocket.send_json(
        {
            "type": "connection_ack",
            "video_id": video_id,
            "message": f"Subscribed to real-time progress for video_id={video_id}.",
        }
    )
    try:
        while True:
            _ = await websocket.receive_text()
            await websocket.send_json({"type": "heartbeat", "video_id": video_id})
    except WebSocketDisconnect:
        progress_manager.disconnect(websocket, video_id=video_id)
        logger.debug("WebSocket client disconnected from /ws/jobs/%s", video_id)


@app.websocket("/ws/live-camera")
async def live_camera_stream_websocket(websocket: WebSocket):
    """Authenticated WebSocket streaming binary JPEG video frames + throttled telemetry."""
    if settings.public_demo_mode:
        await websocket.close(
            code=1008,
            reason="Live surveillance camera streaming is disabled in public demo mode.",
        )
        return
    operator = websocket.query_params.get("operator", "")
    token = websocket.query_params.get("token", "")
    if not is_authorized_ws_operator(operator, token):
        await websocket.close(code=1008, reason="Authorized operator session required.")
        return

    await websocket.accept()
    last_seq = -1
    last_status_push = 0.0
    last_alert_seq = -1
    try:
        while True:
            seq, jpg, status_payload = await asyncio.to_thread(
                live_camera_manager.get_latest_frame_packet,
                last_seq,
                0.20,
            )
            now = asyncio.get_running_loop().time()
            if jpg is not None and seq != last_seq:
                last_seq = seq
                await websocket.send_bytes(jpg)
            curr_alert_signal = (
                int(status_payload.get("face_alert_seq") or 0),
                int(status_payload.get("crowd_alert_seq") or 0),
                bool(status_payload.get("crowd_exceeded")),
                int(status_payload.get("person_count") or 0),
            )
            if (now - last_status_push >= 0.25) or (curr_alert_signal != last_alert_seq):
                last_status_push = now
                last_alert_seq = curr_alert_signal
                await websocket.send_json(
                    {
                        "type": "live_status",
                        "metadata": status_payload,
                    }
                )
    except WebSocketDisconnect:
        logger.debug("WebSocket client disconnected from /ws/live-camera")
    except Exception:
        logger.debug("Closed /ws/live-camera stream")
