from typing import List
from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.config import settings
from database.session import get_db
from models.operator import OperatorUser
from services.auth_service import authenticate_operator, register_operator
from utils.auth import ensure_not_public_demo
from utils.schemas import OperatorLoginRequest, OperatorRead, OperatorRegisterRequest

router = APIRouter(prefix="/auth", tags=["Operator Authentication"])


@router.post("/login", response_model=OperatorRead)
def login_operator(
    payload: OperatorLoginRequest,
    db: Session = Depends(get_db),
) -> OperatorRead:
    """Authenticate an existing operator account."""
    return authenticate_operator(db, payload)


@router.post("/register", response_model=OperatorRead, status_code=status.HTTP_201_CREATED)
def create_operator_account(
    payload: OperatorRegisterRequest,
    db: Session = Depends(get_db),
) -> OperatorRead:
    """Register a new operator account and start an authenticated session."""
    ensure_not_public_demo("Operator registration")
    return register_operator(db, payload)


@router.get("/operators", response_model=List[OperatorRead])
def list_operators(db: Session = Depends(get_db)) -> List[OperatorRead]:
    """Return non-sensitive operator directory (passwords are never exposed)."""
    query = db.query(OperatorUser)
    if settings.public_demo_mode:
        query = query.filter(OperatorUser.is_demo_data.is_(True))
    return query.order_by(OperatorUser.id.asc()).all()
