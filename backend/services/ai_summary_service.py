from typing import Optional


def _fmt_video_ts(seconds: Optional[float]) -> str:
    if seconds is None:
        return "00:00:00"
    total_ms = int(round(seconds * 1000))
    hrs, rem = divmod(total_ms, 3600_000)
    mins, rem = divmod(rem, 60_000)
    secs = rem / 1000.0
    return f"{hrs:02d}:{mins:02d}:{secs:05.2f}"


def generate_incident_summary(
    *,
    camera_code: str,
    event_type: str,
    timestamp_sec: Optional[float],
    object_count: int = 0,
    threshold: Optional[float] = None,
    persistence_duration: Optional[float] = None,
    zone_code: Optional[str] = None,
    object_class: Optional[str] = None,
    tracking_id: Optional[int] = None,
    error_detail: Optional[str] = None,
) -> str:
    """Deterministic template-based factual incident summary (no LLM claims)."""
    ts_str = _fmt_video_ts(timestamp_sec)

    if event_type == "CROWD_THRESHOLD_EXCEEDED":
        thresh_str = str(int(threshold)) if threshold is not None else "configured limit"
        pers_str = f"{persistence_duration:.1f}s" if persistence_duration is not None else "the required persistence duration"
        return (
            f"Camera {camera_code} reported a crowd threshold event at video timestamp {ts_str}. "
            f"The observed person count ({object_count}) exceeded the configured threshold ({thresh_str}) "
            f"for {pers_str}. The event is awaiting operator review."
        )

    if event_type == "HIGH_CROWD_DENSITY":
        return (
            f"Camera {camera_code} reported an image-space high crowd-density condition at video timestamp {ts_str}. "
            f"Observed peak cell occupancy reached normalized high-density range with {object_count} tracked persons. "
            f"The event is awaiting operator review."
        )

    if event_type == "RESTRICTED_ZONE_ENTRY":
        entity = object_class or "object"
        track_ref = f" (tracking ID #{tracking_id})" if tracking_id is not None else ""
        zone_ref = f" in zone {zone_code}" if zone_code else ""
        return (
            f"Camera {camera_code} reported a monitored zone intersection{zone_ref} at video timestamp {ts_str}. "
            f"A detected {entity}{track_ref} entered the configured polygon boundary. "
            f"The event is awaiting operator review."
        )

    if event_type == "FACE_WATCHLIST_MATCH":
        return (
            f"Camera {camera_code} detected a live facial watchlist match at timestamp {ts_str}. "
            f"Operator verification is required before taking any operational action."
        )

    if event_type == "SYSTEM_PROCESSING_ERROR":
        return (
            f"Camera {camera_code} encountered a video processing error"
            f"{f': {error_detail}' if error_detail else '.'} Operator inspection is required."
        )

    return (
        f"Camera {camera_code} recorded an observable condition ({event_type}) at {ts_str}. "
        f"The event is awaiting operator review."
    )
