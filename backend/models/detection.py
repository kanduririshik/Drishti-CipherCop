from datetime import datetime, timezone
from typing import Optional
from sqlalchemy import DateTime, Float, ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, backref, mapped_column, relationship

from database.session import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class DetectionRecord(Base):
    """Persisted YOLO11n + ByteTrack object detection and track record."""

    __tablename__ = "detections"
    __table_args__ = (
        Index("ix_detections_video_frame", "video_id", "frame_number"),
        Index("ix_detections_video_track", "video_id", "tracking_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    video_id: Mapped[int] = mapped_column(Integer, ForeignKey("video_jobs.id", ondelete="CASCADE"), nullable=False, index=True)
    job_id: Mapped[Optional[int]] = mapped_column(Integer, ForeignKey("processing_jobs.id", ondelete="CASCADE"), nullable=True, index=True)
    frame_number: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    timestamp_sec: Mapped[float] = mapped_column(Float, nullable=False)
    object_class: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    confidence: Mapped[float] = mapped_column(Float, nullable=False)
    tracking_id: Mapped[Optional[int]] = mapped_column(Integer, nullable=True, index=True)
    bounding_box: Mapped[str] = mapped_column(Text, nullable=False)  # JSON [x1, y1, x2, y2]
    center_point: Mapped[Optional[str]] = mapped_column(String(80), nullable=True)  # JSON [cx, cy]
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    video = relationship(
        "VideoJob",
        backref=backref("detections", cascade="all, delete-orphan"),
    )
