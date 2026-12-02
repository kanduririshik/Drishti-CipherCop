from datetime import datetime, timezone
from typing import Optional
from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from database.session import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class AlertRule(Base):
    """Configurable rule definitions driving observable incident generation."""

    __tablename__ = "alert_rules"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    rule_code: Mapped[str] = mapped_column(String(40), unique=True, nullable=False, index=True)
    rule_name: Mapped[str] = mapped_column(String(120), nullable=False)
    rule_type: Mapped[str] = mapped_column(String(60), nullable=False, index=True)
    threshold: Mapped[float] = mapped_column(Float, default=1.0, nullable=False)
    persistence_duration: Mapped[float] = mapped_column(Float, default=2.0, nullable=False)
    cooldown_duration: Mapped[float] = mapped_column(Float, default=20.0, nullable=False)
    severity: Mapped[str] = mapped_column(String(24), default="HIGH", nullable=False)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    camera_id: Mapped[Optional[int]] = mapped_column(Integer, ForeignKey("cameras.id"), nullable=True)
    zone_id: Mapped[Optional[int]] = mapped_column(Integer, ForeignKey("zones.id"), nullable=True)
    is_demo_data: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)

    camera = relationship("Camera")
    zone = relationship("Zone")
