import hmac
from fastapi import Header, HTTPException, status

from app.config import settings


def get_operator_context(
    x_operator_id: str = Header(default="Duty Operator"),
    x_operator_token: str = Header(default=""),
) -> str:
    """Validate optional operator token for protected operator mutations."""
    expected = settings.operator_api_token.strip()
    if expected:
        if not hmac.compare_digest(x_operator_token.strip(), expected):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Valid X-Operator-Token header is required for this operation.",
            )
    cleaned = x_operator_id.strip()[:100]
    return cleaned or "Duty Operator"


def require_authorized_operator(
    x_operator_id: str = Header(default=""),
    x_operator_token: str = Header(default=""),
) -> str:
    """Enforce signed-in operator session (and optional API token) for live camera feeds."""
    expected = settings.operator_api_token.strip()
    if expected and not hmac.compare_digest(x_operator_token.strip(), expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Valid X-Operator-Token header is required for live camera access.",
        )
    cleaned = x_operator_id.strip()[:100]
    if not cleaned or cleaned.lower() == "unauthenticated":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authenticated operator session required to access live surveillance cameras.",
        )
    return cleaned


def is_authorized_ws_operator(operator_id: str, token: str = "") -> bool:
    """Validate WebSocket operator credentials cleanly before accepting live camera streams."""
    expected = settings.operator_api_token.strip()
    if expected and not hmac.compare_digest(token.strip(), expected):
        return False
    cleaned = operator_id.strip()
    return bool(cleaned and cleaned.lower() != "unauthenticated")


def ensure_not_public_demo(operation: str) -> None:
    """Block sensitive, hardware-bound, or privileged operations in public demo deployments."""
    if settings.public_demo_mode:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"{operation} is disabled in Public Demo Mode. Only synthetic sample data is enabled.",
        )
