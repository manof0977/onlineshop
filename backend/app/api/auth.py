from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import models
from app.api.schemas import LoginRequest, PasswordChange, UserCreate
from app.api.serializers import user_dict
from app.core.security import create_access_token, get_current_user, hash_password, require_role, verify_password
from app.db import get_db
from app.services.audit import audit

router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.post("/login")
def login(body: LoginRequest, request: Request, db: Session = Depends(get_db)):
    user = db.execute(select(models.User).where(models.User.email == body.email.lower())).scalar_one_or_none()
    if user is None or not verify_password(body.password, user.password_hash):
        audit(db, None, "auth.login_failed", detail={"email": body.email}, ip=request.client.host if request.client else "")
        raise HTTPException(401, "Invalid email or password")
    if not user.is_active:
        raise HTTPException(403, "Account is disabled")
    token = create_access_token(user.id, user.role.name)
    audit(db, user.id, "auth.login", ip=request.client.host if request.client else "")
    return {"access_token": token, "token_type": "bearer", "user": user_dict(user)}


@router.get("/me")
def me(user=Depends(get_current_user)):
    return user_dict(user)


@router.post("/change-password")
def change_password(body: PasswordChange, user=Depends(get_current_user), db: Session = Depends(get_db)):
    if not verify_password(body.current_password, user.password_hash):
        raise HTTPException(400, "Current password is incorrect")
    user.password_hash = hash_password(body.new_password)
    db.commit()
    audit(db, user.id, "auth.password_changed")
    return {"ok": True}


@router.get("/users")
def list_users(admin=Depends(require_role("admin")), db: Session = Depends(get_db)):
    users = db.execute(select(models.User).order_by(models.User.id)).scalars().all()
    return {"items": [user_dict(u) for u in users]}


@router.post("/users")
def create_user(body: UserCreate, admin=Depends(require_role("admin")), db: Session = Depends(get_db)):
    if db.execute(select(models.User).where(models.User.email == body.email.lower())).scalar_one_or_none():
        raise HTTPException(409, "Email already registered")
    role = db.execute(select(models.Role).where(models.Role.name == body.role)).scalar_one()
    user = models.User(email=body.email.lower(), password_hash=hash_password(body.password),
                       full_name=body.full_name, role_id=role.id)
    db.add(user)
    db.flush()
    db.add(models.UserSettings(user_id=user.id))
    db.commit()
    audit(db, admin.id, "user.created", entity="user", entity_id=user.id)
    return user_dict(user)
