from fastapi import APIRouter

from api import (
    alerts,
    analytics,
    audit_logs,
    auth,
    cameras,
    dashboard,
    face_scan,
    geospatial,
    health,
    incidents,
    live_camera,
    reports,
    settings,
    system,
    videos,
    zones,
)

api_router = APIRouter()
api_router.include_router(auth.router)
api_router.include_router(health.router)
api_router.include_router(dashboard.router)
api_router.include_router(videos.router)
api_router.include_router(face_scan.router)
api_router.include_router(live_camera.router)
api_router.include_router(cameras.router)
api_router.include_router(zones.router)
api_router.include_router(alerts.router)
api_router.include_router(incidents.router)
api_router.include_router(geospatial.router)
api_router.include_router(analytics.router)
api_router.include_router(reports.router)
api_router.include_router(audit_logs.router)
api_router.include_router(settings.router)
api_router.include_router(system.router)
