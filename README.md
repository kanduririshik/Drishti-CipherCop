<div align="center">

<img src="frontend/public/drishti-logo.png" alt="Drishti Portal Logo" width="96" />

# DRISHTI PORTAL

### AI-Assisted Aerial Surveillance, Crowd Intelligence & Geospatial Incident-Awareness Platform

**`"SEE THE SIGNAL. REVIEW THE CONTEXT. ACT WITH CONFIDENCE."`**

**🏆 3rd Prize Winner — CipherCop Hackathon 2026 | Track 1: AI for Smart Public Safety**

[![CipherCop 2026](https://img.shields.io/badge/CipherCop%20Hackathon%202026-3rd%20Prize%20Winner-F59E0B?style=for-the-badge)](https://github.com/kanduririshik/Drishti-CipherCop)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.165-009688?style=for-the-badge&logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![React](https://img.shields.io/badge/React-18.3-61DAFB?style=for-the-badge&logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.6-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Ultralytics YOLO](https://img.shields.io/badge/YOLO11s-VisDrone%20%2B%20ByteTrack-111827?style=for-the-badge)](https://docs.ultralytics.com/)
[![OpenCV](https://img.shields.io/badge/OpenCV-YuNet%20%2B%20SFace-5C3EE8?style=for-the-badge&logo=opencv&logoColor=white)](https://opencv.org/)
[![SQLite](https://img.shields.io/badge/SQLAlchemy-SQLite-003B57?style=for-the-badge&logo=sqlite&logoColor=white)](https://www.sqlalchemy.org/)

</div>

---

## Overview

**Drishti Portal** is a full-stack, government-grade public-safety command-and-control prototype for analyzing authorized aerial UAV feeds, elevated mast recordings, and live camera streams. It combines **VisDrone-tuned YOLO11s** object detection, **ByteTrack** multi-object tracking, **YuNet + SFace** facial watchlist matching, **image-space crowd density estimation**, **Shapely restricted-zone polygon monitoring**, **Leaflet geospatial mapping**, and **human-in-the-loop incident review** within a unified operational dashboard.

> **Core Responsible AI Principle:**
> *"AI identifies observable conditions. Human operators review the evidence and make decisions."*

---

## Problem Statement & Solution

Public-safety and civic operations teams monitoring UAV footage and multi-camera networks routinely face:
- **Fragmented tooling** across video playback, GIS mapping, and incident reporting.
- **Noisy, uncalibrated alerts** triggered on transient single-frame detections without persistence or cooldown logic.
- **Limited accountability** when automated detections lack captured visual evidence, rule provenance, and operator sign-off.

**Drishti Portal** resolves these gaps by unifying real-time and recorded computer-vision pipelines with deterministic rule evaluation, persisted JPEG evidence frames, geospatial coordinates, operator alarm acknowledgment, PBKDF2-authenticated operator sessions, immutable-style audit logs, and CSV/PDF intelligence briefings.

---

## Key Capabilities

| Capability | Implementation Details |
| :--- | :--- |
| **Aerial Object Detection & Tracking** | `sentinel_visdrone_yolo11s.pt` (VisDrone-6 aerial specialist with COCO-80 fallback via `yolo11n.pt`) across `person`, `bicycle`, `car`, `motorcycle`, `bus`, and `truck`, paired with isolated per-job **ByteTrack** (`bytetrack.yaml` + `lap`) tracking IDs and movement trails. |
| **Live Camera & DroidCam Streaming** | Connects to local USB webcams, virtual cameras (e.g., DroidCam), or IP/MJPEG stream URLs; streams binary JPEG frames and live telemetry over WebSocket (`/ws/live-camera`) with MJPEG fallback (`/api/live-camera/stream`) and live operator GPS sync. |
| **Facial Scanning & Live Watchlist** | Uses OpenCV **YuNet** (`face_detection_yunet_2023mar.onnx`) for face detection and **SFace** (`face_recognition_sface_2021dec.onnx`) for 128-D cosine-similarity matching against uploaded videos (`POST /api/face-scan/analyze`) or live camera feeds (`/api/live-camera/watchlist`). |
| **Crowd Intelligence & Heatmaps** | Computes per-frame person counts, peak occupancy, temporal persistence + cooldown alerts, and normalized `8x12` image-space crowd-density heatmaps (`low`, `medium`, `high`) for uploaded videos, library recordings, or live feeds. |
| **Restricted-Zone Polygon Monitoring** | Evaluates normalized video-frame polygon boundaries using **Shapely** against bounding-box reference points with per-class filters and configurable cooldown suppression. |
| **Geospatial Intelligence** | Interactive **Leaflet** map rendering camera nodes, monitored zones, and incident markers with severity badges and live location updates. |
| **Human-in-the-Loop Incident Review** | High-frequency alert alarm modal, captured JPEG evidence frames, deterministic factual summaries, status workflow (`open` -> `under_review` -> `verified` / `resolved` / `dismissed`), and audit logging. |
| **Analytics & Briefing Exports** | Recharts operational visualizations with filtered server-side **Pandas CSV** and **ReportLab PDF** briefing exports. |
| **Strict Demo vs. Actual Isolation** | Global header toggle (`DEMO DATA: ON` / `ACTUAL ONLY`) cleanly separates seeded demonstration records from real model inference outputs. |

---

## System Architecture

```mermaid
flowchart LR
    subgraph Client["Frontend SPA (React 18 + TypeScript + Vite)"]
        UI["9 Operational Portal Modules"]
        WSClient["WebSocket Clients (/ws/jobs, /ws/live-camera)"]
        Map["Leaflet GIS & Recharts Analytics"]
    end

    subgraph API["FastAPI Backend (/api & /api/v1)"]
        Routers["16 Modular REST Routers + WebSockets"]
        Auth["PBKDF2-HMAC-SHA256 Auth & Operator Header Context"]
        Worker["ThreadPoolExecutor Background Pipeline"]
    end

    subgraph CV["Computer Vision & Rules Engine"]
        YOLO["YOLO11s VisDrone / YOLO11n + ByteTrack"]
        Face["OpenCV YuNet + SFace (ONNX)"]
        Rules["CrowdAnalyzer, Shapely Zones & Alert Engine"]
    end

    subgraph Storage["Persistence & Artifacts"]
        DB["SQLite (SQLAlchemy ORM - 10 Tables)"]
        Media["uploads/ | processed/ | evidence/ | exports/"]
    end

    UI <-->|Axios REST| Routers
    WSClient <-->|Live Frames & Job Progress| Routers
    Routers --> Auth
    Routers --> Worker
    Worker --> YOLO
    Worker --> Face
    YOLO --> Rules
    Face --> Rules
    Rules --> DB
    Rules --> Media
```

---

## Portal Modules

The primary sidebar exposes **9 operational modules** (backed by React Router in `frontend/src/App.tsx`):

1. **Overview Dashboard** (`/`) — Command KPIs, active camera/zone summaries, open incident queue, and system health telemetry.
2. **Video Surveillance** (`/video-surveillance`) — Upload `.mp4`, `.mov`, `.avi`, `.mkv`, or `.webm` recordings, configure confidence/sample rate, launch background YOLO + ByteTrack inference, and inspect annotated playback with frame-level detections and tracks.
3. **Facial Scanning** (`/facial-scanning`) — Upload a target reference photo and scan uploaded or library surveillance videos using YuNet + SFace with adjustable similarity threshold and max frame budget.
4. **Live Monitoring** (`/live-monitoring`) — Connect USB/DroidCam/IP feeds, monitor live person/vehicle counts, manage live facial watchlists, adjust crowd thresholds on the fly, silence alarms, and sync GPS coordinates.
5. **Crowd Intelligence** (`/crowd-intelligence`) — Analyze crowd counts across uploaded videos, library videos, or live streams with time-series occupancy charts, peak evidence frames, and `8x12` density heatmaps.
6. **Geospatial Intelligence** (`/geospatial-intelligence`) — Interactive Leaflet command map plotting cameras, polygon zones, and geolocated incidents.
7. **Incident Management** (`/incidents`) — Review rule-triggered alerts, inspect captured JPEG evidence, record operator remarks, and transition incident states.
8. **Incident Timeline** (`/incident-timeline`) — Chronological operational feed of alerts and review events.
9. **Analytics & Reports** (`/analytics-reports`) — Crowd, vehicle, and incident analytics plus one-click CSV and PDF report generation.

Additional supporting views (`CamerasPage`, `ZonesPage`, `AuditLogsPage`, `SettingsPage`, and `LoginPage`) are included in `frontend/src/pages/`.

---

## Technology Stack

### Backend
- **Framework**: Python, FastAPI (`0.165.0`), Uvicorn (`0.54.0`), Pydantic v2 & Pydantic Settings
- **Database**: SQLAlchemy (`2.1.9`), SQLite (`centrix_sentinel.db`) with automatic schema initialization and lightweight migrations
- **Computer Vision & AI**: Ultralytics (`8.4.220`), OpenCV (`5.1.0.95`), `lap` (`0.5.14` for ByteTrack), NumPy (`2.5.5`), Shapely (`2.2.0`)
- **Reporting & Testing**: Pandas (`3.1.1`), ReportLab (`5.1.2`), Pytest (`9.2.0`), HTTPX (`0.29.0`)

### Frontend
- **Core**: React (`18.3.1`), TypeScript (`5.6.3`), Vite (`5.4.11`), React Router DOM (`6.28.0`)
- **UI & Visualization**: Tailwind CSS (`3.4.15`), Lucide React (`0.460.0`), Recharts (`2.13.3`), Leaflet (`1.9.4`) & React Leaflet (`4.2.1`)
- **Networking**: Axios (`1.7.7`) + native WebSockets for real-time job progress and live camera telemetry

---

## Project Structure

```text
Drishti-CipherCop/
├── backend/
│   ├── api/                        # 16 FastAPI routers mounted at /api and /api/v1
│   ├── app/
│   │   └── config.py               # Pydantic Settings & runtime path resolution
│   ├── database/
│   │   └── session.py              # SQLAlchemy engine, migrations & demo seeding
│   ├── models/                     # 10 ORM models (Camera, Zone, VideoJob, Incident, etc.)
│   ├── services/                   # YOLO11, ByteTrack, YuNet/SFace, LiveCamera, Crowd, Zone, Reports
│   ├── tests/                      # Pytest suite (foundation, pipeline, crowd, face scan, live camera)
│   ├── utils/                      # Auth context, schemas, logging & path-safe file utilities
│   ├── weights/
│   │   ├── sentinel_visdrone_yolo11s.pt
│   │   ├── face_detection_yunet_2023mar.onnx
│   │   └── face_recognition_sface_2021dec.onnx
│   ├── yolo11n.pt                  # Fallback COCO-80 YOLO11 Nano weights
│   ├── main.py                     # FastAPI entrypoint & WebSocket endpoints
│   ├── requirements.txt
│   └── .env.example
├── frontend/
│   ├── public/
│   │   ├── demo_surveillance_sample.webm
│   │   └── drishti-logo.png
│   ├── src/
│   │   ├── components/             # Reusable command-center UI components
│   │   ├── contexts/               # AuthContext, DemoModeContext, ToastContext
│   │   ├── hooks/                  # useClock, useJobProgressSocket
│   │   ├── layouts/                # PortalLayout (header, sidebar, alarm modal)
│   │   ├── pages/                  # Portal pages & LoginPage
│   │   ├── services/               # Modular Axios API clients
│   │   ├── styles/                 # Tailwind & Leaflet styles
│   │   ├── types/                  # Shared TypeScript interfaces
│   │   └── utils/                  # Alarm audio, live GPS helpers & formatters
│   ├── package.json
│   ├── vite.config.ts
│   └── .env.example
├── CENTRIX_SENTINEL_AUDIT_REPORT.pdf
├── .gitignore
└── README.md
```

---

## Database Schema

Managed via SQLAlchemy ORM in `backend/models/` (persisted to `backend/database/centrix_sentinel.db`):

1. `cameras` — Registered aerial/mast camera metadata, resolution, FPS, and GPS coordinates.
2. `zones` — Normalized video-frame polygon coordinates, monitored object classes, geospatial bounds, and cooldown durations.
3. `video_jobs` — Uploaded video metadata, sampling parameters, processed video path, and accumulated heatmap matrix.
4. `processing_jobs` — Background execution state (`current_frame`, `total_frames`, `processing_fps`, `avg_frame_time_ms`).
5. `detections` — Persisted frame-level detections & ByteTrack IDs indexed by `(video_id, frame_number)` and `(video_id, tracking_id)`.
6. `alert_rules` — Configurable thresholds, persistence durations, cooldowns, and severities (`RULE-CROWD-01`, `RULE-ZONE-01`, `RULE-DENS-01`, `RULE-SYS-01`).
7. `incidents` — Observable-condition alerts linked to camera, zone, video, rule, tracking ID, and JPEG evidence path.
8. `operator_users` — Operator credentials hashed with PBKDF2-HMAC-SHA256 (`200,000` iterations), badge codes, and roles.
9. `operator_reviews` — Human verification remarks and status transition records.
10. `audit_logs` — Operational audit trail covering logins, uploads, processing, live-camera sessions, reviews, and report exports.

---

## API Reference

Interactive OpenAPI documentation is served at `http://127.0.0.1:8000/docs` when the backend is running. All REST routes are mounted under both `/api` and `/api/v1`:

| Domain | Endpoints |
| :--- | :--- |
| **Authentication** | `POST /api/auth/login`, `POST /api/auth/register`, `GET /api/auth/operators` |
| **System & Health** | `GET /api/health`, `GET /api/dashboard/summary`, `GET /api/system/metrics`, `GET /api/demo/summary`, `GET /api/settings` |
| **Videos & AI Pipeline** | `GET/POST /api/videos`, `/upload`, `GET/DELETE /api/videos/{video_id}`, `POST /api/videos/{video_id}/process`, `GET /api/videos/{video_id}/status`, `/detections`, `/tracks`, `/original`, `/processed` |
| **Facial Scanning** | `POST /api/face-scan/analyze`, `GET /api/face-scan/artifacts/{scan_id}/{filename}` |
| **Live Camera & Watchlist** | `GET /api/live-camera/devices`, `/status`, `/frame.jpg`, `/stream`, `POST /api/live-camera/connect`, `/start`, `/stop`, `/disconnect`, `GET/POST/DELETE /api/live-camera/watchlist`, `PATCH /api/live-camera/watchlist/settings`, `/crowd/settings`, `/location`, `POST /api/live-camera/watchlist/silence`, `/crowd/silence` |
| **Cameras & Zones** | `GET/POST /api/cameras`, `GET/PATCH/DELETE /api/cameras/{camera_id}`, `GET /api/cameras/{camera_id}/recordings`, `/incidents`, `GET/POST /api/zones`, `GET/PATCH/DELETE /api/zones/{zone_id}` |
| **Alerts & Incidents** | `GET /api/alerts`, `GET/POST /api/alerts/rules`, `PATCH /api/alerts/rules/{rule_id}`, `GET/POST /api/incidents`, `GET /api/incidents/timeline`, `GET /api/incidents/{incident_id}/evidence`, `/reviews`, `PATCH /api/incidents/{incident_id}/review` |
| **Geospatial & Analytics** | `GET /api/geospatial/cameras`, `/incidents`, `/zones`, `GET /api/analytics/overview`, `/crowd`, `/vehicles`, `/incidents`, `POST /api/analytics/crowd/analyze-video`, `GET /api/analytics/crowd/artifacts/{scan_id}/{filename}` |
| **Reports & Audit** | `GET /api/reports/csv`, `GET /api/reports/pdf`, `GET /api/audit-logs` |
| **WebSockets** | `WS /ws/jobs`, `WS /ws/jobs/{video_id}`, `WS /ws/live-camera` |

---

## Getting Started

### Prerequisites
- **Python 3.11+** (with `pip` and `venv`)
- **Node.js 18+** and **npm**
- Pre-bundled model weights are already included in `backend/weights/` and `backend/yolo11n.pt`.

### 1. Backend Setup

```powershell
cd backend
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
copy .env.example .env
```

> On Linux/macOS, activate with `source .venv/bin/activate` and copy `.env.example` using `cp .env.example .env`.

### 2. Frontend Setup

```powershell
cd frontend
npm install
copy .env.example .env
```

### 3. Running the Application

Start the backend and frontend in two separate terminals:

**Terminal 1 — FastAPI Backend (`http://127.0.0.1:8000`)**
```powershell
cd backend
.venv\Scripts\activate
uvicorn main:app --reload --host 127.0.0.1 --port 8000
```

**Terminal 2 — Vite React Frontend (`http://localhost:5173`)**
```powershell
cd frontend
npm run dev
```

Open **`http://localhost:5173`** in your browser.

### 4. Default Demo Operator Credentials

When `SEED_DEMO_DATA=true` (enabled by default), first-boot initialization seeds an explicitly labeled demo operator account alongside sample cameras, zones, and incidents:

| Field | Value |
| :--- | :--- |
| **Username** | `operator` |
| **Password** | `sentinel2026` |
| **Badge / Role** | `OP-CS-014` — Command Operations Analyst |

You can also register new operator accounts directly from the login portal (`/api/auth/register`).

---

## Testing & Verification

Run the automated backend test suite and frontend production type-check/build:

```powershell
# Backend test suite (foundation, pipeline, crowd analysis, face scan, live camera)
cd backend
.venv\Scripts\pytest.exe tests -v

# Frontend TypeScript compilation & Vite production bundle
cd frontend
npm run build
```

---

## Current Limitations & Future Roadmap

### Current Limitations
- **Prototype Status**: Built for authorized recording analysis and demonstration; not certified for production government deployment.
- **Camera-Level Geolocation**: Geospatial markers reflect registered camera or synced operator GPS coordinates; per-object ground-plane GPS requires calibrated drone gimbal/DEM telemetry.
- **Image-Space Crowd Density**: Heatmap values measure normalized pixel-grid occupancy rather than calibrated persons-per-square-metre.

### Planned Enhancements
- Authorized **RTSP / WebRTC UAV telemetry ingestion** (MAVLink gimbal metadata for ground-plane GPS projection).
- **PostgreSQL + PostGIS** spatial storage and enterprise **SSO / OAuth2** role-based access control.
- **Calibrated homography projection** and a labeled aerial validation benchmark suite for quantitative precision/recall reporting.
