import hashlib
import hmac
import secrets
import uuid
from datetime import datetime, timezone
from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from models.operator import OperatorUser
from services.audit_service import record_audit_log
from utils.schemas import OperatorLoginRequest, OperatorRegisterRequest


def hash_password(password: str) -> str:
    """Hash password with PBKDF2-HMAC-SHA256 and a 16-byte random salt."""
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 200_000)
    return f"pbkdf2_sha256${salt}${dk.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    """Constant-time PBKDF2-HMAC-SHA256 password verification."""
    try:
        scheme, salt, hex_digest = stored_hash.split("$", 2)
        if scheme != "pbkdf2_sha256":
            return False
        candidate = hashlib.pbkdf2_hmac(
            "sha256", password.encode("utf-8"), salt.encode("utf-8"), 200_000
        ).hex()
        return hmac.compare_digest(candidate, hex_digest)
    except Exception:
        return False


def register_operator(db: Session, payload: OperatorRegisterRequest) -> OperatorUser:
    """Create a new operator user record in SQLite and record an audit log."""
    username_clean = payload.username.strip().lower()
    if db.query(OperatorUser).filter(OperatorUser.username == username_clean).first():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Username '{username_clean}' is already registered. Please sign in instead.",
        )

    badge_clean = (
        payload.badge_code.strip().upper()
        if payload.badge_code and payload.badge_code.strip()
        else f"OP-{uuid.uuid4().hex[:6].upper()}"
    )
    if db.query(OperatorUser).filter(OperatorUser.badge_code == badge_clean).first():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Badge code '{badge_clean}' is already assigned to an existing operator.",
        )

    user = OperatorUser(
        username=username_clean,
        full_name=payload.full_name.strip(),
        badge_code=badge_clean,
        role=payload.role,
        password_hash=hash_password(payload.password),
        is_active=True,
        is_demo_data=False,
        last_login_at=datetime.now(timezone.utc),
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    record_audit_log(
        db,
        actor=user.full_name,
        actor_role=user.role,
        action="OPERATOR_REGISTERED",
        resource_type="operator",
        resource_id=user.badge_code,
        details=f"New operator account '{user.username}' ({user.role}) registered and signed in.",
    )
    return user


def authenticate_operator(db: Session, payload: OperatorLoginRequest) -> OperatorUser:
    """Authenticate an existing operator by username and password."""
    username_clean = payload.username.strip().lower()
    user = db.query(OperatorUser).filter(OperatorUser.username == username_clean).first()
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password.",
        )
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Operator account is currently inactive.",
        )

    user.last_login_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(user)

    record_audit_log(
        db,
        actor=user.full_name,
        actor_role=user.role,
        action="OPERATOR_LOGIN",
        resource_type="operator",
        resource_id=user.badge_code,
        details=f"Operator '{user.username}' authenticated into Centrix Sentinel portal.",
    )
    return user
