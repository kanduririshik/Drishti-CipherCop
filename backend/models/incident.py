from datetime import datetime, timezone
from typing import Optional
from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from database.session import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Incident(Base):
    """Explainable observable-condition incident record requiring human operator review."""

    __tablename__ = "incidents"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    incident_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(180), nullable=False)
    category: Mapped[str] = mapped_column(String(48), nullable=False, index=True)
    priority: Mapped[str] = mapped_column(String(24), default="medium", nullable=False, index=True)
    priority_score: Mapped[int] = mapped_column(Integer, default=50, nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="open", nullable=False, index=True)

    camera_id: Mapped[Optional[int]] = mapped_column(Integer, ForeignKey("cameras.id"), nullable=True, index=True)
    zone_id: Mapped[Optional[int]] = mapped_column(Integer, ForeignKey("zones.id"), nullable=True, index=True)
    video_job_id: Mapped[Optional[int]] = mapped_column(Integer, ForeignKey("video_jobs.id"), nullable=True, index=True)

    rule_triggered: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    tracking_id: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    observable_condition: Mapped[str] = mapped_column(Text, nullable=False)
    ai_summary: Mapped[str] = mapped_column(Text, nullable=False)
    confidence_score: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    object_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    latitude: Mapped[float] = mapped_column(Float, nullable=False)
    longitude: Mapped[float] = mapped_column(Float, nullable=False)
    frame_number: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    frame_timestamp_sec: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    evidence_path: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)

    operator_notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    reviewed_by: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    reviewed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)

    is_demo_data: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    detected_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)

    camera = relationship("Camera", backref="incidents")
    zone = relationship("Zone", backref="incidents")
    video = relationship("VideoJob", backref="incidents")
